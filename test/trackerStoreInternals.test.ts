import { assert } from "chai";
import type {
  RecordBatch,
  Stamped,
} from "../src/modules/trackerStore/contract";
import {
  COLLECTION_A,
  JOURNAL,
  LOW_WRITER,
  PAPER_A,
  PREPRINT,
  START,
  assertCounts,
  cleanUp,
  connect,
  disconnect,
  environment,
  expectChoice,
  expectOpen,
  findAlerts,
  iso,
  mergedBatches,
  open,
  openStore,
  pathOf,
  recordsOf,
  restore,
  unreadOf,
  withConnection,
} from "./trackerStoreFixtures";
import { assertRejects } from "./assertRejects";

const stamped = <T>(value: T): Stamped<T> => ({
  value,
  stamp: { sequence: 5, writer: LOW_WRITER },
});

/** Longer than the check at the start waits, far shorter than the other limit. */
const HELD_MS = 3000;

/**
 * Another connection takes the writer lock of a database, really, and gives it back
 * after `HELD_MS`.
 * `released` says whether it has, `ended` is over when it is closed.
 */
async function lockForAWhile(path: string) {
  const other = await connect(path);
  await other.execute("BEGIN IMMEDIATE");
  const lock = { released: false, ended: Promise.resolve() };
  lock.ended = (async () => {
    await Zotero.Promise.delay(HELD_MS);
    lock.released = true;
    await other.execute("ROLLBACK");
    await disconnect(other);
  })();
  return lock;
}

describe("tracker store SQL merge parity", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  it("uses the TypeScript tie rules in both arrival orders", async function () {
    const early = iso(START);
    const late = iso(START + 1);
    const a: RecordBatch = {
      collections: [{ path: COLLECTION_A, monitored: stamped(true) }],
      papers: [
        {
          path: PAPER_A,
          monitored: stamped(false),
          startedAt: early,
          seed: "W9",
          lastCheck: stamped({
            at: late,
            totalCount: 2,
            missing: ["W1", "W2"],
          }),
          coverage: stamped({
            source: "openalex",
            identifier: "10.1/a",
            status: "supported",
            assessedAt: early,
          }),
        },
      ],
      relationships: [
        { paper: PAPER_A, work: "W1", firstSeen: late, alert: true },
      ],
      works: [
        {
          id: "W1",
          mark: stamped(true),
          facts: stamped({ ...PREPRINT, title: "\uff5e" }),
        },
      ],
    };
    const b: RecordBatch = {
      collections: [{ path: COLLECTION_A, monitored: stamped(false) }],
      papers: [
        {
          path: PAPER_A,
          monitored: stamped(true),
          startedAt: late,
          seed: "W9",
          lastCheck: stamped({ at: early, totalCount: 1, missing: ["W2"] }),
          coverage: stamped({
            source: "openalex",
            identifier: "10.1/a",
            status: "unsupported",
            assessedAt: early,
          }),
        },
      ],
      relationships: [
        { paper: PAPER_A, work: "W1", firstSeen: early, alert: false },
      ],
      works: [
        {
          id: "W1",
          mark: stamped(false),
          facts: stamped({ ...PREPRINT, title: "\u{1f600}" }),
        },
      ],
    };
    const expected = mergedBatches([a, b]);
    for (const [first, second] of [
      [a, b],
      [b, a],
    ]) {
      const env = await environment();
      const store = await openStore(env);
      await store.apply(first);
      await store.apply(second);
      await store.apply(first);
      assert.deepEqual(await recordsOf(store), expected);
      await assertCounts(store);
      await store.close();
      const reopened = await openStore(env);
      assert.deepEqual(await recordsOf(reopened), expected);
      await assertCounts(reopened);
    }
  });

  // Fails when an opening keeps titles and counts of an older rule, or takes a
  // database with such ones for an older or damaged one.
  it("brings titles and counts of an older version rule up to date, and nothing else", async function () {
    const env = await environment();
    const store = await openStore(env);
    await findAlerts(store, env, PAPER_A, [
      { id: "W1", facts: PREPRINT },
      { id: "W2", facts: JOURNAL },
      "W3",
    ]);
    await store.mark({ paper: PAPER_A, work: "W1", read: true });
    const before = await recordsOf(store);
    assert.deepEqual(await unreadOf(store, PAPER_A), ["W3"]);
    await store.close();
    await withConnection(pathOf(env, "database"), async (connection) => {
      await connection.execute("UPDATE works SET title_key='older ' || id");
      await connection.execute("UPDATE papers SET unread=2");
      await connection.execute(
        "UPDATE meta SET value='0' WHERE key='versionRule'",
      );
    });
    const opened = expectOpen(await open(env));
    assert.isUndefined(opened.recovered);
    assert.deepEqual(await recordsOf(opened.store), before);
    assert.deepEqual(await unreadOf(opened.store, PAPER_A), ["W3"]);
    await assertCounts(opened.store);
    await opened.store.close();
  });

  // While the user decides, the check at the start is over, its connection stays
  // open and nothing is written: the lock comes after the check, every time. A
  // database in WAL mode is read beside it, so the first to wait is the first write;
  // one in the mode in which SQLite makes files waits at the switch to WAL.
  for (const [mode, where] of [
    ["DELETE", "the switch to WAL"],
    ["WAL", "the first write"],
  ])
    it(`opens when ${where} has to wait longer than the check at the start may`, async function () {
      const env = await environment();
      const store = await openStore(env);
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      const before = await recordsOf(store);
      await store.close();
      await IOUtils.remove(pathOf(env, "log"));
      await withConnection(pathOf(env, "database"), async (connection) => {
        const [row] = await connection.execute(`PRAGMA journal_mode = ${mode}`);
        assert.equal(row.getResultByIndex(0), mode.toLowerCase());
      });
      const choice = expectChoice(await open(env), "incomplete-log");
      const lock = await lockForAWhile(pathOf(env, "database"));
      try {
        const opened = await restore(choice);
        assert.isTrue(lock.released, "the opening has met the lock");
        assert.deepEqual(await recordsOf(opened.store), before);
      } finally {
        await lock.ended;
      }
    });

  it("goes on when a live write has to wait longer than the check at the start may", async function () {
    const env = await environment();
    const store = await openStore(env);
    const lock = await lockForAWhile(pathOf(env, "database"));
    try {
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      assert.isTrue(lock.released, "the write has met the lock");
      assert.isFalse(store.stopped);
    } finally {
      await lock.ended;
    }
    await store.write({
      collections: [{ path: COLLECTION_A, monitored: false }],
    });
    assert.deepEqual(await store.collections(), [
      { path: COLLECTION_A, monitored: false },
    ]);
  });

  it("stops a live write when another connection never releases the writer lock", async function () {
    const env = await environment();
    const store = await openStore(env);
    await store.write({
      collections: [{ path: COLLECTION_A, monitored: true }],
    });
    const before = await recordsOf(store);
    const other = await connect(pathOf(env, "database"));
    try {
      await other.execute("BEGIN EXCLUSIVE");
      const started = Date.now();
      const failure = await assertRejects(() =>
        store.write({
          collections: [{ path: COLLECTION_A, monitored: false }],
        }),
      );
      assert.equal((failure as Error).name, "StoreStoppedError");
      assert.isBelow(Date.now() - started, 45_000, "the lock wait is bounded");
      assert.isTrue(store.stopped);
    } finally {
      await other.execute("ROLLBACK");
      await disconnect(other);
    }
    assert.deepEqual(await recordsOf(store), before);
    await store.close();
    const reopened = await openStore(env);
    assert.deepEqual(await recordsOf(reopened), before);
    await reopened.write({
      collections: [{ path: COLLECTION_A, monitored: false }],
    });
    assert.deepEqual(await reopened.collections(), [
      { path: COLLECTION_A, monitored: false },
    ]);
  });
});
