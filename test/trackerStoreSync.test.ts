/**
 * What the synchronization needs from the store: the entry `whole`, the pages of
 * the whole state, an acknowledgement that moves the cursor, joining again, the
 * sums that both computers' sides compare, and what a push may hold.
 */
import { assert } from "chai";
import { KINDS, summarize } from "../scripts/sync-server/summarize";
import {
  StoreInputError,
  type Coverage,
  type OutboxEntry,
  type RecordBatch,
  type RecordPage,
  type StoreChange,
  type TrackerStore,
  type WorkFacts,
} from "../src/modules/trackerStore/contract";
import { importLegacyState } from "../src/modules/trackerStore/legacyImport";
import { validateBatch } from "../src/modules/trackerStore/validation";
import { assertRejects } from "./assertRejects";
import mergeCases from "./fixtures/syncMergeCases.json";
import { importTest, oldState } from "./legacyImportFixtures";
import { day, supported } from "./trackerStore/records";
import {
  ACCOUNT,
  COLLECTION_A,
  COLLECTION_B,
  LOCAL_COLLECTION,
  LOCAL_PAPER,
  LOW_WRITER,
  MINUTE,
  OTHER_ACCOUNT,
  PAPER_A,
  PAPER_B,
  START,
  assertBound,
  assertCounts,
  check,
  cleanUp,
  closeIntoOneFile,
  damagePages,
  environment,
  expectOpen,
  iso,
  linkAcknowledged,
  mergedBatches,
  normalized,
  open,
  openStore,
  pagesOf,
  pathOf,
  pendingOf,
  pushable,
  readDatabase,
  readLog,
  recordsOf,
  stateOf,
  withConnection,
} from "./trackerStoreFixtures";

const everyForm = (mergeCases.batches as { name: string; a: unknown }[]).find(
  ({ name }) => name.startsWith("every form of a row"),
)!.a as Required<RecordBatch>;
const stamp = { sequence: 7, writer: LOW_WRITER };
const relationship = (paper: string, work: string) => ({
  paper,
  work,
  firstSeen: iso(START),
  alert: true,
});

/**
 * Rows of every form, with a local library, a paper of which the store knows only
 * the path and the seed, and a work of which it knows only the ID.
 */
const ALL: RecordBatch = {
  collections: [
    ...everyForm.collections.map(({ path, monitored: { value, stamp } }) => {
      // Behind the largest stamp there is, no later change could be stamped.
      const sequence = Math.min(stamp.sequence, Number.MAX_SAFE_INTEGER - 1e6);
      return { path, monitored: { value, stamp: { ...stamp, sequence } } };
    }),
    { path: LOCAL_COLLECTION, monitored: { value: true, stamp } },
  ],
  papers: [
    ...everyForm.papers,
    { path: LOCAL_PAPER, seed: "W9003", monitored: { value: true, stamp } },
    { path: "users/7/items/ZZZZ9999", seed: "W9009" },
  ],
  relationships: [
    ...everyForm.relationships,
    relationship(LOCAL_PAPER, "W10"),
    relationship("users/7/items/ZZZZ9999", "W5000"),
  ],
  works: everyForm.works,
};

/** The rows as they are, by their kind and key; none is left out or merged. */
const rowsOf = (batch: RecordBatch): [key: string, row: unknown][] =>
  KINDS.flatMap((kind) =>
    (batch[kind] ?? []).map((row): [string, unknown] => {
      const { path, paper, work, id } = row as unknown as Record<
        string,
        string
      >;
      return [`${kind} ${path ?? id ?? `${paper} ${work}`}`, row];
    }),
  );
/**
 * The keys of each page's own rows. A page also holds the papers of its
 * relationships, which other pages have as well; on a page with relationships such a
 * paper counts as an own row only when no page before has it.
 */
function ownKeys(pages: RecordPage[]): string[][] {
  const seen = new Set<string>();
  return pages.map(({ batch }) => {
    const named = new Set(batch.relationships?.map((row) => row.paper));
    const keys = rowsOf({
      ...batch,
      papers: batch.papers?.filter(
        ({ path }) => !(named.has(path) && seen.has(path)),
      ),
    }).map(([key]) => key);
    for (const { path } of batch.papers ?? []) seen.add(path);
    return keys;
  });
}

/** The rows of the outbox, those of an entry `whole` from `pages`. */
const sent = (outbox: OutboxEntry[], pages: RecordPage[]): RecordBatch =>
  mergedBatches(
    outbox.flatMap((entry) =>
      entry.whole ? pages.map(({ batch }) => batch) : [entry.batch],
    ),
  );

const collections = (...paths: string[]): StoreChange => ({
  collections: paths.map((path) => ({ path, monitored: true })),
});

async function newStore() {
  const env = await environment();
  return { env, store: await openStore(env) };
}

/** Three waiting entries of 1, 4 and 2 rows, and nothing else. */
async function threeWaiting() {
  const { env, store } = await newStore();
  await linkAcknowledged(store);
  await store.write(collections(COLLECTION_A));
  await store.recordCheck(
    check(env, PAPER_A, [{ id: "W1", facts: FACTS }, "W2"]),
  );
  await store.write({
    ...collections(COLLECTION_B),
    papers: [{ path: PAPER_B, monitored: true }],
  });
  const entries = await pendingOf(store);
  assert.deepEqual(
    entries.map((entry) => rowsOf(entry.batch!).length),
    [1, 4, 2],
  );
  return { env, store, entries, ids: entries.map((each) => each.operationId) };
}

const FACTS: WorkFacts = {
  title: "A title",
  firstAuthor: null,
  publicationDate: null,
  sourceId: null,
  sourceName: null,
  doi: null,
};

// U+0000, both halves of a pair alone and in the wrong order, a whole pair.
const REFUSED = "a\u0000b\ud800c\udc00d\udc00\ud800e\u{1f600}\ud83d";
const CLEAN = "abcde\u{1f600}";
const factsOf = (text: string) =>
  Object.fromEntries(
    Object.keys(FACTS).map((key) => [key, `${key} ${text}`]),
  ) as unknown as WorkFacts;
const coverageOf = (identifier: string): Coverage => ({
  source: "openalex",
  identifier,
  status: "supported",
  assessedAt: iso(START),
});

describe("tracker store for the synchronization", function () {
  this.timeout(120_000);

  afterEach(cleanUp);

  it("gives the oldest entries up to a number of rows, and at least one", async function () {
    const { store, entries, ids } = await threeWaiting();
    for (const [rows, count] of [
      [1, 1],
      [4, 1],
      [5, 2],
      [6, 2],
      [7, 3],
    ])
      assert.deepEqual(
        await store.outbox(rows),
        entries.slice(0, count),
        `${rows} rows`,
      );
    await store.acknowledge(ids.slice(0, 1));
    assert.deepEqual(await store.outbox(1), entries.slice(1, 2), "a large one");
  });

  it("counts the entry `whole` as no row, so that a small entry behind it comes along", async function () {
    const { env, store } = await newStore();
    await store.setAccount(ACCOUNT);
    await store.write(collections(COLLECTION_A));
    await store.recordCheck(check(env, PAPER_A, ["W1", "W2"]));
    const entries = await pendingOf(store);
    assert.deepEqual(
      entries.map((entry) => entry.whole ?? rowsOf(entry.batch!).length),
      [true, 1, 3],
    );
    for (const [rows, count] of [
      [1, 2],
      [3, 2],
      [4, 3],
    ])
      assert.deepEqual(
        await store.outbox(rows),
        entries.slice(0, count),
        `${rows} rows`,
      );
    await store.acknowledge([entries[1].operationId]);
    assert.deepEqual(await store.outbox(1), entries.slice(0, 1), "alone");
  });

  for (const full of [false, true])
    it(`links ${full ? "a full" : "an empty"} store with one entry without rows, and the pages hold the state`, async function () {
      const { env, store } = await newStore();
      if (full) await store.apply(ALL);
      await store.setAccount(ACCOUNT);
      const { operationId } = (await readLog(env)).entries.at(-1)!;
      assert.deepEqual(await store.outbox(1), [{ operationId, whole: true }]);
      assert.deepEqual(
        mergedBatches((await pagesOf(store, 5)).map(({ batch }) => batch)),
        full ? pushable(ALL) : {},
      );
    });

  it("joins again: no cursor, one entry without rows for all that waited, and the same after a recovery from copy and log", async function () {
    const { env, store: first } = await newStore();
    await linkAcknowledged(first);
    await first.apply(ALL, "5");
    await first.write({ papers: [{ path: PAPER_A, monitored: false }] });
    await first.close();
    // The copy of this opening has the cursor and the waiting entry.
    const store = await openStore(env);
    await store.write(collections(COLLECTION_B));
    const before = await stateOf(store);
    assert.lengthOf(before.outbox, 2);
    await store.rejoin();
    const joined = (await readLog(env)).entries.at(-1)!;
    assert.deepEqual(joined.account, ACCOUNT);
    assert.notInclude(before.operationIds, joined.operationId);
    const whole: OutboxEntry = {
      operationId: joined.operationId,
      whole: true,
    };
    assert.deepEqual(await pendingOf(store), [whole]);
    assert.isNull(await store.cursor());
    assert.deepEqual(await recordsOf(store), before.records);
    const state = sent(await pendingOf(store), await pagesOf(store, 5));
    assert.deepEqual(state, pushable(before.records));
    assert.deepEqual(
      mergedBatches([state, before.pending]),
      state,
      "what waited is in the pages",
    );

    await store.write({ papers: [{ path: PAPER_B, monitored: true }] });
    const after = await stateOf(store);
    assert.deepEqual(after.outbox[0], whole);
    assert.lengthOf(after.outbox, 2, "a later change has an entry of its own");
    await closeIntoOneFile(env, store);
    await damagePages(pathOf(env, "database"));
    const opened = expectOpen(await open(env));
    assert.isTrue(opened.recovered?.complete);
    // The rows that only `apply` brought are in the copy as well.
    assert.deepEqual(await stateOf(opened.store), after);
  });

  it("refuses to join again without a linked account, and changes nothing", async function () {
    for (const left of [false, true]) {
      const { env, store } = await newStore();
      await store.apply(ALL);
      if (left) {
        await store.setAccount(ACCOUNT);
        await store.setAccount(null);
      }
      const label = left ? "the account was left" : "never linked";
      const before = [await stateOf(store), await readLog(env)];
      env.steps.length = 0;
      const error = await assertRejects(() => store.rejoin());
      assert.instanceOf(error, StoreInputError, label);
      assert.deepEqual([await stateOf(store), await readLog(env)], before);
      assert.deepEqual(env.steps, [], label);
      assert.isFalse(store.stopped, label);
      await store.close();
    }
  });

  it("moves the cursor with an acknowledgement only from where it stands", async function () {
    for (const [cursor, advance, moved] of [
      [undefined, { from: "0", to: "7" }, "7"],
      [undefined, { from: "3", to: "7" }, null],
      ["5", { from: "5", to: "7" }, "7"],
      ["5", { from: "4", to: "7" }, "5"],
      ["5", { from: "0", to: "7" }, "5"],
      ["5", undefined, "5"],
    ] as const) {
      const label = `${cursor}, ${JSON.stringify(advance)}`;
      const { env, store, entries, ids } = await threeWaiting();
      if (cursor) await store.apply({}, cursor);
      const records = await recordsOf(store);
      env.steps.length = 0;
      await store.acknowledge(ids.slice(0, 2), advance);
      assert.equal(await store.cursor(), moved, label);
      assert.deepEqual(await pendingOf(store), entries.slice(2), label);
      assert.deepEqual(await recordsOf(store), records, label);
      assert.deepEqual(env.steps, [], label);
      await store.close();
    }
  });

  it("keeps the cursor when an entry acknowledged with it is no longer in the outbox", async function () {
    for (const [name, begin] of [
      ["joined again", (store) => store.rejoin()],
      ["another account", (store) => store.setAccount(OTHER_ACCOUNT)],
      [
        "another document",
        (store) =>
          store.setAccount({
            ...ACCOUNT,
            documentId: OTHER_ACCOUNT.documentId,
          }),
      ],
    ] as [string, (store: TrackerStore) => Promise<void>][]) {
      const { store } = await newStore();
      await store.setAccount(ACCOUNT);
      await store.write(collections(COLLECTION_A));
      const { operationIds: old, cursor } = await stateOf(store);
      assert.lengthOf(old, 2, name);
      assert.isNull(cursor, name);
      // This answer of the server comes after the new beginning.
      await begin(store);
      const begun = await stateOf(store);
      assert.deepEqual(
        begun.outbox,
        [{ operationId: begun.operationIds[0], whole: true }],
        name,
      );
      assert.isNull(begun.cursor, name);
      await store.acknowledge(old, { from: "0", to: "7" });
      assert.isNull(await store.cursor(), `${name}: all are gone`);
      assert.deepEqual(await stateOf(store), begun, name);

      await store.write(collections(COLLECTION_B));
      const [whole, later] = (await stateOf(store)).operationIds;
      await store.acknowledge([whole, old[0]], { from: "0", to: "7" });
      assert.isNull(await store.cursor(), `${name}: one is gone`);
      assert.deepEqual((await stateOf(store)).operationIds, [later], name);
      await store.acknowledge([later], { from: "0", to: "7" });
      assert.equal(await store.cursor(), "7", `${name}: none is gone`);
      await store.close();
    }
  });

  it("moves nothing with an acknowledgement of no entry", async function () {
    for (const cursor of [undefined, "5"]) {
      const { store } = await threeWaiting();
      if (cursor) await store.apply({}, cursor);
      const before = await stateOf(store);
      await store.acknowledge([], { from: cursor ?? "0", to: "7" });
      assert.deepEqual(await stateOf(store), before, `from ${cursor}`);
      await store.close();
    }
  });

  it("moves the cursor when an acknowledgement names one entry twice", async function () {
    const { store, entries, ids } = await threeWaiting();
    await store.acknowledge([ids[0], ids[0]], { from: "0", to: "7" });
    assert.equal(await store.cursor(), "7");
    assert.deepEqual(await pendingOf(store), entries.slice(1));
  });

  /** Each call is refused as wrong input, and the store goes on as it was. */
  async function assertRefused(
    calls: (ids: string[]) => Parameters<TrackerStore["acknowledge"]>[],
  ) {
    const { store, entries, ids } = await threeWaiting();
    for (const args of calls(ids)) {
      const label = JSON.stringify(args);
      const before = await stateOf(store);
      const error = await assertRejects(() => store.acknowledge(...args));
      assert.instanceOf(error, StoreInputError, label);
      assert.isFalse(store.stopped, label);
      assert.deepEqual(await stateOf(store), before, label);
    }
    await store.acknowledge(ids.slice(0, 1), { from: "0", to: "7" });
    assert.equal(await store.cursor(), "7");
    assert.deepEqual(await pendingOf(store), entries.slice(1));
  }

  it("refuses to move the cursor from or to what is no text", async function () {
    await assertRefused((ids) =>
      [{ from: 0, to: "7" }, { from: "0", to: 7 }, { from: "0" }].map(
        (advance) => [ids, advance as never],
      ),
    );
  });

  it("refuses operation IDs that are no array of texts", async function () {
    await assertRefused((ids) =>
      // Of these only a number alone cannot be read as a list.
      [7, null, ids[0], [ids[0], 7]].map((wrong) => [
        wrong as never,
        { from: "0", to: "7" },
      ]),
    );
  });

  it("goes back to the cursor and the entries of the copy when the database is lost after the cursor moved", async function () {
    const { env, store: first } = await threeWaiting();
    await first.apply({}, "5");
    await first.close();
    const store = await openStore(env);
    await store.write(collections("users/7/collections/GGGG7777"));
    const before = await stateOf(store);
    assert.lengthOf(before.outbox, 4);
    await store.acknowledge(before.operationIds, { from: "5", to: "9" });
    assert.equal(await store.cursor(), "9");
    assert.isEmpty(await pendingOf(store));
    await closeIntoOneFile(env, store);
    await damagePages(pathOf(env, "database"));
    const opened = expectOpen(await open(env));
    assert.isTrue(opened.recovered?.complete);
    assert.deepEqual(await stateOf(opened.store), before);
  });

  it("deletes the entries and moves the cursor together or not at all, whatever part of it fails", async function () {
    const failed: string[] = [];
    const { env: any } = await threeWaiting();
    const tables = Object.keys(await readDatabase(pathOf(any, "database")));
    for (const table of tables.filter((name) => !name.startsWith("sqlite_")))
      for (const change of ["INSERT", "UPDATE", "DELETE"]) {
        const label = `${change} ${table}`;
        const { env, store, ids } = await threeWaiting();
        await store.apply({}, "5");
        const before = await stateOf(store);
        const acknowledge = (to: TrackerStore) =>
          to.acknowledge(ids, { from: "5", to: "7" });
        // SQLite itself refuses this change of this table.
        await withConnection(pathOf(env, "database"), async (connection) => {
          await connection.execute(
            `CREATE TRIGGER refused BEFORE ${change} ON "${table}"
             BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`,
          );
        });
        let error: unknown;
        try {
          await acknowledge(store);
        } catch (caught) {
          error = caught;
        }
        if (error) {
          failed.push(label);
          assert.equal((error as Error).name, "StoreStoppedError", label);
          assert.isTrue(store.stopped, label);
          assert.deepEqual(await stateOf(store), before, label);
          const again = await assertRejects(() => store.rejoin());
          assert.equal((again as Error).name, "StoreStoppedError", label);
        }
        await store.close();
        await withConnection(pathOf(env, "database"), async (connection) => {
          await connection.execute("DROP TRIGGER refused");
        });
        const reopened = await openStore(env);
        if (error) {
          assert.deepEqual(await stateOf(reopened), before, label);
          await acknowledge(reopened);
        }
        assert.equal(await reopened.cursor(), "7", label);
        assert.isEmpty(await pendingOf(reopened), label);
        await reopened.close();
      }
    assert.isAtLeast(
      failed.length,
      2,
      `the entries and the cursor were refused: ${failed.join(", ")}`,
    );
  });

  describe("the pages of the whole state", function () {
    it("have every row that may be pushed once, and with every relationship its paper, whatever their size", async function () {
      const { store } = await newStore();
      await store.apply(ALL);
      const expected = rowsOf(pushable(ALL));
      for (let limit = 1; limit <= expected.length + 1; limit++) {
        const pages = await pagesOf(store, limit);
        for (const [i, { batch }] of pages.entries()) {
          assertBound(batch, `limit ${limit}, page ${i + 1}`);
          validateBatch(batch);
        }
        const own = ownKeys(pages);
        assert.deepEqual(
          own.slice(0, -1).map((keys) => keys.length),
          Array(pages.length - 1).fill(limit),
          `limit ${limit}: the papers of relationships take no place`,
        );
        assert.isAtMost(own.at(-1)!.length, limit, `limit ${limit}`);
        // Counted as they come: `normalized` would hide a mere path or ID.
        assert.deepEqual(
          own.flat().sort(),
          expected.map(([key]) => key).sort(),
          `limit ${limit}`,
        );
        assert.deepEqual(
          mergedBatches(pages.map(({ batch }) => batch)),
          pushable(ALL),
          `limit ${limit}`,
        );
      }
    });

    it("have at least one row: a limit of 0 is refused", async function () {
      const { store } = await newStore();
      await store.apply(ALL);
      const error = await assertRejects(() => store.page(null, 0));
      assert.instanceOf(error, StoreInputError);
      assert.isFalse(store.stopped);
    });

    it("miss nothing with the later entries when rows change before and behind the page just read", async function () {
      for (const limit of [1, 2, 3]) {
        const { env, store } = await newStore();
        await store.apply(ALL);
        await store.setAccount(ACCOUNT);
        const initial = rowsOf(pushable(ALL)).map(([key]) => key);
        const pages: RecordPage[] = [];
        let after: string | null = null;
        do {
          const page: RecordPage = await store.page(after, limit);
          pages.push(page);
          after = page.next;
          assert.isBelow(pages.length, 200, "the pages come to an end");
          const n = pages.length;
          if (n > 9) continue;
          env.time += MINUTE;
          // New rows at both ends of every kind, and changes of old ones.
          await store.write({
            collections: [
              `groups/1/collections/AAAA000${n}`,
              `users/9/collections/ZZZZ000${n}`,
              COLLECTION_A,
            ].map((path) => ({ path, monitored: n % 2 === 0 })),
            papers: [
              `groups/1/items/AAAA000${n}`,
              `users/9/items/ZZZZ000${n}`,
              "groups/8/items/CCCC3333",
              PAPER_B,
            ].map((path) => ({ path, monitored: n % 2 === 0 })),
          });
          for (const paper of ["groups/1/items/AAAA0001", PAPER_B])
            await store.recordCheck({
              ...check(env, paper, []),
              seed: "W9002",
              works: [`W1${n}`, "W10", `W99${n}`].map((id) => ({
                id,
                facts: { ...FACTS, title: `Title ${n}` },
              })),
            });
        } while (after !== null);
        const keys = ownKeys(pages).flat();
        assert.equal(new Set(keys).size, keys.length, "no row twice");
        assert.includeMembers(keys, initial, "every row of the beginning");
        for (const [i, { batch }] of pages.entries())
          assertBound(batch, `limit ${limit}, page ${i + 1}`);
        const { outbox, records } = await stateOf(store);
        assert.isTrue(outbox[0].whole);
        assert.deepEqual(sent(outbox, pages), pushable(records), `${limit}`);
      }
    });
  });

  it("takes a relationship only when its paper has a seed, from the same batch or an earlier one, and else leaves the cursor", async function () {
    const { env, store } = await newStore();
    await linkAcknowledged(store);
    const bound = { path: PAPER_A, seed: "W9001" };
    await store.apply({ papers: [bound] }, "5");
    const relationships = [relationship(PAPER_B, "W1")];
    const monitored = { value: true, stamp };
    const refusals = async (when: string) => {
      const before = await stateOf(store);
      const batches: Record<string, RecordBatch> = {
        "no row of the paper": { relationships },
        "a row without a seed": {
          papers: [{ path: PAPER_B, monitored }],
          relationships,
        },
        "behind many rows that are taken": {
          collections: [{ path: COLLECTION_A, monitored }],
          relationships: [
            ...Array.from({ length: 1200 }, (_, n) =>
              relationship(PAPER_A, `W${100 + n}`),
            ),
            ...relationships,
          ],
        },
      };
      for (const [what, batch] of Object.entries(batches)) {
        const label = `${when}, ${what}`;
        const error = await assertRejects(() => store.apply(batch, "6"));
        assert.instanceOf(error, StoreInputError, label);
        assert.isFalse(store.stopped, label);
        assert.deepEqual(await stateOf(store), before, label);
      }
    };
    await refusals("an unknown paper");
    await store.write({ papers: [{ path: PAPER_B, monitored: true }] });
    await refusals("a known paper without a seed");
    await store.apply({ papers: [{ path: PAPER_B, seed: "W9002" }] }, "6");
    await store.apply({ relationships }, "7");
    assert.equal(await store.cursor(), "7");
    const state = await stateOf(store);
    assert.deepEqual(state.records.relationships, relationships);
    await assertCounts(store);
    await store.close();
    assert.deepEqual(await stateOf(await openStore(env)), state);
  });

  it("names the paper's seed in every batch with its row or its relationships", async function () {
    const { env, store } = await newStore();
    await linkAcknowledged(store);
    for (const [name, works, complete] of [
      ["the first check", ["W1"], true],
      ["a complete check with nothing new", ["W1"], true],
      ["a complete check with a new work", ["W1", "W2"], true],
      ["an incomplete check with a new work", ["W3"], false],
    ] as const) {
      env.time += MINUTE;
      await store.recordCheck(check(env, PAPER_A, [...works], { complete }));
      const logged = (await readLog(env)).entries.at(-1)!.batch!;
      const waiting = (await pendingOf(store)).at(-1)!.batch!;
      for (const batch of [logged, waiting])
        assert.deepEqual(
          batch.papers?.map(({ path, seed }) => ({ path, seed })),
          [{ path: PAPER_A, seed: "W9001" }],
          name,
        );
    }
  });

  it("takes characters that the server refuses out of every text it is given", async function () {
    const { env, store } = await newStore();
    await linkAcknowledged(store);
    const write = () =>
      store.write({
        papers: [{ path: PAPER_A, coverage: coverageOf(REFUSED) }],
      });
    const incomplete = () =>
      store.recordCheck(
        check(env, PAPER_A, [{ id: "W1", facts: factsOf(REFUSED) }], {
          complete: false,
        }),
      );
    await write();
    await store.recordCheck(
      check(env, PAPER_A, [{ id: "W1", facts: factsOf(REFUSED) }]),
    );
    const state = await stateOf(store);
    const { papers, works } = state.records;
    assert.equal(papers![0].coverage!.value.identifier, CLEAN);
    assert.deepEqual(works![0].facts!.value, factsOf(CLEAN));
    const { entries } = await readLog(env);
    const logged = mergedBatches(entries.map((entry) => entry.batch ?? {}));
    assert.deepEqual(logged, state.records, "the log");
    assert.deepEqual(state.pending, state.records, "the outbox");

    // Compared after the cleaning, the same texts are no change.
    env.time += MINUTE;
    await write();
    await incomplete();
    assert.deepEqual(await stateOf(store), state, "nothing new");
  });

  it("keeps of a coverage and of facts only the fields that the server knows", async function () {
    const other = { other: 1 };
    const { env, store } = await newStore();
    await linkAcknowledged(store);
    await store.write({
      papers: [{ path: PAPER_A, coverage: { ...coverageOf(CLEAN), ...other } }],
    });
    await store.recordCheck(
      check(env, PAPER_A, [
        { id: "W1", facts: { ...factsOf(CLEAN), ...other } },
      ]),
    );
    const { records, pending } = await stateOf(store);
    const { store: applied } = await newStore();
    await applied.apply({
      papers: [
        {
          path: PAPER_A,
          seed: "W9001",
          coverage: { value: { ...coverageOf(CLEAN), ...other }, stamp },
        },
      ],
      works: [
        { id: "W1", facts: { value: { ...factsOf(CLEAN), ...other }, stamp } },
      ],
    });
    for (const { papers, works } of [
      records,
      pending,
      await recordsOf(applied),
    ]) {
      assert.deepEqual(papers![0].coverage!.value, coverageOf(CLEAN));
      assert.deepEqual(works![0].facts!.value, factsOf(CLEAN));
    }
  });

  it("takes the same characters out of the rows that it applies", async function () {
    const batchOf = (text: string): RecordBatch => ({
      papers: [
        {
          path: PAPER_A,
          seed: "W9001",
          coverage: { value: coverageOf(text), stamp },
        },
      ],
      works: [{ id: "W1", facts: { value: factsOf(text), stamp } }],
    });
    const { store: cleaned } = await newStore();
    await cleaned.apply(batchOf(CLEAN));
    const expected = await recordsOf(cleaned);
    // The same stamp decides by the text, so the order must not matter either.
    for (const texts of [[REFUSED], [CLEAN, REFUSED], [REFUSED, CLEAN]]) {
      const { store } = await newStore();
      for (const text of texts) await store.apply(batchOf(text));
      const label = JSON.stringify(texts);
      assert.deepEqual(await recordsOf(store), expected, label);
      assert.deepEqual(
        await store.summary(),
        { ...summarize(batchOf(CLEAN)), cursor: null, pending: 0 },
        label,
      );
    }
  });

  it("imports an old state with such characters without them", async function () {
    const env = await importTest();
    const state = oldState({
      coverage: [
        {
          libraryID: 1,
          key: "AAAA1111",
          ...supported(`10.1000/${REFUSED}`, "W9001", day(8)),
        },
      ],
    });
    const outcome = await importLegacyState(env, state);
    assert.deepEqual<unknown>(outcome, { kind: "imported" });
    const store = await openStore(env, { expectExisting: true });
    const [paper] = (await recordsOf(store)).papers!;
    assert.equal(paper.path, PAPER_A);
    assert.equal(paper.coverage!.value.identifier, `10.1000/${CLEAN}`);
  });

  it("sums its rows as the server does, with the cursor and the outbox", async function () {
    const { store } = await newStore();
    const empty = { ...summarize({}), cursor: null, pending: 0 };
    assert.deepEqual(await store.summary(), empty, "an empty store");
    await linkAcknowledged(store);
    await store.apply(ALL, "7");
    await store.write({ papers: [{ path: PAPER_A, monitored: false }] });
    await store.write(collections(LOCAL_COLLECTION, COLLECTION_B));
    const records = await store.records();
    const local = normalized(records).papers!.map((row) => row.path);
    assert.include(local, LOCAL_PAPER, "a local library is there");
    assert.deepEqual(await store.summary(), {
      ...summarize(records),
      cursor: "7",
      pending: 2,
    });
  });
});
