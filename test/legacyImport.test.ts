/**
 * The import of the old state into a new store, on real files: nothing of the old
 * state is missing afterwards, a partial or empty store never counts as whole, and
 * the old state is only read. The contract is
 * `src/modules/trackerStore/legacyImportContract.ts`.
 *
 * Two tests rely on facts about the store's code and fail loudly when one changes:
 * it wraps its connections with `Sqlite.wrapStorageConnection`, and it keeps a
 * paper's unread count in the column `unread` of the table `papers`.
 */
import { assert } from "chai";
import {
  STORE_FILES,
  type RecordBatch,
} from "../src/modules/trackerStore/contract";
import { compareWithLegacyState } from "../src/modules/trackerStore/legacyComparison";
import { convertLegacyState } from "../src/modules/trackerStore/legacyConversion";
import { importLegacyState } from "../src/modules/trackerStore/legacyImport";
import {
  LegacyStateError,
  type ImportEnvironment,
  type ImportOutcome,
  type ImportRefusal,
  type ImportStep,
  type LegacyState,
} from "../src/modules/trackerStore/legacyImportContract";
import { assertRejects } from "./assertRejects";
import {
  BOTH,
  DIFFERENT,
  DIRECT,
  EMPTY,
  GONE_PAPER,
  LOCAL_ONLY,
  assertImported,
  assertNothingInPlace,
  assertOldFiles,
  assertRecord,
  assertWritesNothing,
  beforeUpgrade,
  day,
  importTest,
  importerOfAnotherLoad,
  importingFolder,
  killedNow,
  largeExample,
  oldState,
  onePathForTwo,
  pendingRecovery,
  realWorker,
  recordIn,
  storedOf,
  withoutLocalHistories,
  type Example,
  type ImportTest,
} from "./legacyImportFixtures";
import {
  COLLECTION_A,
  PAPER_A,
  assertCounts,
  assertSame,
  assertUnchanged,
  check,
  cleanUp,
  closeIntoOneFile,
  connect,
  disconnect,
  environment,
  filesOf,
  iso,
  normalized,
  openOrRestore,
  openStore,
  pathOf,
  putDatabaseBack,
  recordsOf,
  unreadOf,
  withConnection,
} from "./trackerStoreFixtures";

/** A worker for calls that must not convert or compare anything. */
const UNUSED: ImportEnvironment["worker"] = {
  convert: () => {
    throw new Error("The old state was converted.");
  },
  compare: async () => {
    throw new Error("The old state was compared.");
  },
};

async function expectOutcome(
  outcome: Promise<ImportOutcome>,
  kind: ImportOutcome["kind"],
): Promise<void> {
  assert.deepEqual<unknown>(await outcome, { kind });
}

async function imported(example: Example): Promise<ImportTest> {
  const env = await importTest();
  await expectOutcome(importLegacyState(env, example.state), "imported");
  return env;
}

/** Every row in a batch of its own, so that a kill falls between two rows. */
async function* oneByOne(state: LegacyState): AsyncIterable<RecordBatch> {
  for await (const batch of DIRECT.convert(state))
    for (const [kind, rows] of Object.entries(batch))
      for (const row of rows) yield { [kind]: [row] };
}

/* --------------------------------------------------------------- kills --- */

const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
) as unknown as {
  Sqlite: {
    wrapStorageConnection(options: object): Promise<{
      execute(...values: unknown[]): Promise<unknown>;
      close(): Promise<void>;
    }>;
  };
};

/** Awaits `onClose` whenever the store begins to close a connection. */
async function whileClosing<T>(
  onClose: () => Promise<void>,
  action: () => Promise<T>,
): Promise<T> {
  const original = Sqlite.wrapStorageConnection;
  Sqlite.wrapStorageConnection = async (options) => {
    const connection = await original.call(Sqlite, options);
    return {
      execute: (...values) => connection.execute(...values),
      close: async () => {
        await onClose();
        await connection.close();
      },
    };
  };
  try {
    return await action();
  } finally {
    Sqlite.wrapStorageConnection = original;
  }
}

/** The points of a kill, in the order in which an import passes them. */
const POINTS = [
  "opening: before-copy",
  "opening: before-copy-placed",
  "opening: before-new-log",
  // In and after the third transaction, when most rows are missing.
  "filling: before-commit",
  "filling: after-commit",
  "before-compare",
  "new copy: before-copy",
  "new copy: before-copy-placed",
  "new copy: before-new-log",
  "closing",
  "before-record",
  "before-rename",
  "before-receipt",
];

/** Imports `BOTH` and keeps what a kill at each point leaves on disk. */
async function killsOfImport(): Promise<Map<string, ImportTest>> {
  const env = await importTest();
  env.worker = { ...DIRECT, convert: oneByOne };
  const shots = new Map<string, ImportTest>();
  const take = async (point: string) => {
    assert.isFalse(shots.has(point), `${point} is passed once`);
    shots.set(point, await killedNow(env));
  };
  let part = "opening";
  let transactions = 0;
  let last: string | undefined;
  env.onStep = async (step) => {
    last = step;
    if (step === "before-commit") transactions++;
    if (!step.endsWith("-commit")) await take(`${part}: ${step}`);
    else if (transactions === 3) await take(`filling: ${step}`);
  };
  env.onImportStep = async (step) => {
    last = step;
    part = "new copy";
    await take(step);
  };
  await whileClosing(
    async () => {
      // After the new copy, only the store's own connection is left to close.
      if (part === "new copy" && last === "before-new-log")
        await take("closing");
    },
    () => expectOutcome(importLegacyState(env, BOTH.state), "imported"),
  );
  return shots;
}

/* --------------------------------------------------------------- tests --- */

/** Two works for one item. */
function seedConflict(): LegacyState {
  const history = {
    start: day(1),
    check: day(2),
    count: 1,
    read: [],
    unread: ["W1"],
  };
  return oldState({
    histories: [{ libraryID: 1, key: "AAAA1111", seed: "W9001", ...history }],
    canonical: { histories: { [PAPER_A]: { seed: "W9009", ...history } } },
  });
}

/** Old states for each reason to refuse one. */
const REFUSED: Record<ImportRefusal, (() => LegacyState)[]> = {
  "invalid-state": [
    () => ({
      ...BOTH.state,
      payload: {
        ...BOTH.state.payload,
        citationState: BOTH.state.payload.citationState.slice(0, -1),
      },
    }),
  ],
  "recovery-pending": [pendingRecovery, beforeUpgrade, withoutLocalHistories],
  "unbound-history": [
    () =>
      oldState({
        unbound: { W9002: { start: day(1), check: day(2), read: ["W1"] } },
      }),
  ],
  "unknown-library": [
    () => ({ ...BOTH.state, libraries: { "1": "users/7" } }),
    onePathForTwo,
  ],
  "seed-conflict": [seedConflict],
};

describe("import of the old state", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  it("brings everything of both sources into a whole store with its copy, and only reads the old state", async function () {
    for (const example of [BOTH, DIFFERENT, LOCAL_ONLY]) {
      const before = structuredClone(example.state);
      const env = await imported(example);
      assert.deepEqual(example.state, before, "the old state");
      await assertImported(env, example);
    }
  });

  it("imports an old state with nothing in it, and asks no question at the next start", async function () {
    await assertImported(await imported(EMPTY), EMPTY);
  });

  it("keeps a work that is unread for one paper and read for another unread for the first only", async function () {
    const env = await imported(BOTH);
    const store = await openStore(env, { expectExisting: true });
    const look = async () => ({
      unread: [
        await unreadOf(store, PAPER_A),
        await unreadOf(store, GONE_PAPER),
      ],
      counts: [
        (await store.paper(PAPER_A))!.unreadCount,
        (await store.paper(GONE_PAPER))!.unreadCount,
      ],
      listed: [
        ...(await store.citations(PAPER_A)),
        ...(await store.citations(GONE_PAPER)),
      ].filter((card) => card.listed).length,
      works: (await recordsOf(store)).works,
    });
    // W3 is unread for A and read for the other paper.
    const expected = {
      unread: [["W3"], ["W4"]],
      counts: [1, 1],
      listed: 5,
      works: undefined,
    };
    assert.deepEqual(await look(), expected);
    assert.deepEqual(await store.recountUnread(), []);
    assert.deepEqual(await look(), expected, "after a full recount");
  });

  it("lets a later write, check and mark of the store win over the imported values", async function () {
    const env = await imported(BOTH);
    let store = await openStore(env, { expectExisting: true });
    await store.write({
      papers: [{ path: PAPER_A, monitored: false }],
      collections: [{ path: COLLECTION_A, monitored: false }],
    });
    await store.recordCheck(check(env, PAPER_A, ["W1", "W2", "W3", "W8"]));
    assert.isTrue(await store.mark({ paper: PAPER_A, work: "W3", read: true }));
    // The same state, imported on another computer, arrives afterwards.
    for (const batch of convertLegacyState(BOTH.state))
      await store.apply(batch);
    await store.close();

    store = await openStore(env, { expectExisting: true });
    const paper = (await store.paper(PAPER_A))!;
    assert.isFalse(paper.monitored);
    assert.deepEqual(paper.lastCheck, { at: iso(env.time), totalCount: 4 });
    assert.deepInclude(await store.collections(), {
      path: COLLECTION_A,
      monitored: false,
    });
    assert.deepEqual(await unreadOf(store, PAPER_A), ["W8"]);
    assert.deepEqual(await unreadOf(store, GONE_PAPER), ["W4"]);
    await assertCounts(store);
  });

  it("refuses an old state that it cannot import as it is, and puts nothing in place", async function () {
    for (const [reason, states] of Object.entries(REFUSED))
      for (const [index, make] of states.entries()) {
        const name = `${reason}, state ${index + 1}`;
        const env = await importTest();
        const state = make();
        const before = structuredClone(state);
        const outcome = await importLegacyState(env, state);
        if (outcome.kind !== "refused")
          throw new Error(`${name}: the outcome is ${outcome.kind}`);
        assert.equal(outcome.reason, reason, name);
        assert.instanceOf(outcome.error, LegacyStateError);
        assert.deepEqual(state, before, `${name}: the old state`);
        await assertNothingInPlace(env, name);
      }
  });

  it("puts no store in place when the conversion lost an unread work", async function () {
    const env = await importTest();
    env.worker = {
      ...DIRECT,
      async *convert(state) {
        for await (const batch of DIRECT.convert(state))
          yield {
            ...batch,
            relationships: (batch.relationships ?? []).filter(
              (row) => row.paper !== PAPER_A || row.work !== "W3",
            ),
          };
      },
    };
    const outcome = await importLegacyState(env, BOTH.state);
    if (outcome.kind !== "different")
      throw new Error(`The outcome is ${outcome.kind}`);
    assert.isNotEmpty(outcome.differences);
    await assertNothingInPlace(env, "a lost work");
    assert.isFalse(await IOUtils.exists(importingFolder(env)));

    env.worker = DIRECT;
    await expectOutcome(importLegacyState(env, BOTH.state), "imported");
    await assertImported(env, BOTH);
  });

  it("compares what the store holds on disk, its stored unread counts included", async function () {
    for (const damage of [
      `UPDATE papers SET unread = 0 WHERE path = '${PAPER_A}'`,
      "DELETE FROM relationships WHERE alert = 0",
    ]) {
      const env = await importTest();
      const file = PathUtils.join(importingFolder(env), STORE_FILES.database);
      env.onImportStep = async (step) => {
        if (step !== "before-compare") return;
        await withConnection(file, async (connection) => {
          await connection.execute(damage);
        });
      };
      const outcome = await importLegacyState(env, BOTH.state);
      assert.equal(outcome.kind, "different", damage);
      await assertNothingInPlace(env, damage);
    }
  });

  it("ends with a whole store after a kill at any point, and never has a part of one in place", async function () {
    this.timeout(120_000);
    const shots = await killsOfImport();
    assert.deepEqual([...shots.keys()], POINTS);
    for (const [point, env] of shots) {
      await assertOldFiles(env, `at ${point}`);
      const placed = point === "before-receipt";
      const recorded = placed || point === "before-rename";
      const folder = placed ? env.directory : importingFolder(env);
      assert.equal(
        await IOUtils.exists(recordIn(folder)),
        recorded,
        `${point}: only a closed, whole store has an import record`,
      );
      if (recorded) await assertRecord(env, recordIn(folder), BOTH);
      if (!placed) await assertNothingInPlace(env, point);
      assert.isFalse(await IOUtils.exists(env.receipt), `${point}: no receipt`);

      const { kind } = await importLegacyState(env, BOTH.state);
      assert.equal(kind, placed ? "present" : "imported", point);
      try {
        await assertImported(env, BOTH);
      } catch (error) {
        throw new Error(`After a kill at ${point}: ${String(error)}`, {
          cause: error,
        });
      }
    }
  });

  it("leaves the final place empty when the folder cannot be renamed", async function () {
    // Only Windows refuses to rename a folder with an open file in it.
    if (!Zotero.isWin) this.skip();
    const env = await importTest();
    const file = PathUtils.join(importingFolder(env), STORE_FILES.database);
    let handle: Awaited<ReturnType<typeof connect>> | undefined;
    env.onImportStep = async (step) => {
      if (step === "before-rename") handle = await connect(file);
    };
    await assertRejects(() => importLegacyState(env, BOTH.state));
    assert.isDefined(handle, "the import came to the rename");
    await assertNothingInPlace(env, "a failed rename");

    await disconnect(handle!);
    env.onImportStep = undefined;
    await expectOutcome(importLegacyState(env, BOTH.state), "imported");
    await assertImported(env, BOTH);
  });

  it("neither replaces nor fills a folder that appears in the final place meanwhile", async function () {
    const env = await importTest();
    env.onImportStep = async (step) => {
      if (step === "before-rename") await IOUtils.makeDirectory(env.directory);
    };
    await assertRejects(() => importLegacyState(env, BOTH.state));
    assert.isEmpty(await IOUtils.getChildren(env.directory));
    await assertOldFiles(env);
    assert.isFalse(await IOUtils.exists(env.receipt), "no receipt");
  });

  it("imports nothing a second time, also when the store is gone or the receipt is unreadable", async function () {
    const env = await imported(BOTH);
    env.worker = UNUSED;
    const again = () =>
      expectOutcome(importLegacyState(env, BOTH.state), "present");
    await assertWritesNothing(env, again);

    await IOUtils.remove(env.directory, { recursive: true });
    await assertWritesNothing(env, again);

    await IOUtils.writeUTF8(env.receipt, "{");
    await assertWritesNothing(env, again);
  });

  it("writes a missing receipt from the record in the store's folder, and changes nothing else", async function () {
    const env = await imported(BOTH);
    await IOUtils.remove(env.receipt);
    const before = await filesOf(env.directory);
    env.worker = UNUSED;
    // The receipt tells of the import that was made, not of this call.
    const then = env.time;
    env.time += 86_400_000;
    const later = { ...BOTH.state, generationId: null, revision: 18 };
    await expectOutcome(importLegacyState(env, later), "present");
    await assertUnchanged(env.directory, before);
    env.time = then;
    await assertImported(env, BOTH);
  });

  it("leaves a folder without a valid import record untouched", async function () {
    const folders: Record<string, (env: ImportTest) => Promise<void>> = {
      "an empty folder": async (env) => {
        await IOUtils.makeDirectory(env.directory);
      },
      "a store without a record": async (env) => {
        await (await openStore(env)).close();
      },
      "a store with a cut record": async (env) => {
        await (await openStore(env)).close();
        await IOUtils.writeUTF8(
          recordIn(env.directory),
          '{"format":"citation-tracker-import","version":1,',
        );
      },
      "a record of something else": async (env) => {
        await IOUtils.makeDirectory(env.directory);
        await IOUtils.writeUTF8(recordIn(env.directory), "{}");
      },
    };
    for (const [name, prepare] of Object.entries(folders)) {
      const env = await importTest();
      await prepare(env);
      env.worker = UNUSED;
      await assertWritesNothing(env, async () => {
        const { kind } = await importLegacyState(env, BOTH.state);
        assert.equal(kind, "unrecorded-store", name);
      });
    }
  });

  it("refuses a second import while one runs, also from another load of the plugin's code, and does not disturb the first", async function () {
    const importers = [importLegacyState, importerOfAnotherLoad()];
    const env = await importTest();
    const refusedAt: ImportStep[] = [];
    env.onImportStep = async (step) => {
      for (const importer of importers)
        await assertWritesNothing(env, () =>
          expectOutcome(
            importer({ ...env, worker: UNUSED }, BOTH.state),
            "already-running",
          ),
        );
      refusedAt.push(step);
    };
    await expectOutcome(importLegacyState(env, BOTH.state), "imported");
    assert.deepEqual(refusedAt, [
      "before-compare",
      "before-record",
      "before-rename",
      "before-receipt",
    ]);
    await assertImported(env, BOTH);
  });

  it("can bring every imported row back when the database is removed or replaced by an empty one", async function () {
    const other = await environment();
    await closeIntoOneFile(other, await openStore(other));
    const empty = await filesOf(other.directory);
    const losses: Record<string, (env: ImportTest) => Promise<void>> = {
      "a removed database": async (env) => {
        for (const suffix of ["", "-wal", "-shm"])
          await IOUtils.remove(pathOf(env, "database") + suffix, {
            ignoreAbsent: true,
          });
      },
      "an empty database of another store": (env) =>
        putDatabaseBack(env, empty),
    };
    for (const [name, lose] of Object.entries(losses)) {
      const env = await imported(BOTH);
      await lose(env);
      const store = await openOrRestore(env);
      assertSame(await recordsOf(store), normalized(BOTH.rows), name);
      await assertCounts(store);
      await store.close();
      await assertRecord(env, recordIn(env.directory), BOTH);
    }
  });

  describe("in the real worker", function () {
    let client: Awaited<ReturnType<typeof realWorker>> | undefined;
    let worker: ImportEnvironment["worker"];

    before(async function () {
      client = await realWorker();
      worker = client.legacyImport();
    });

    after(function () {
      client?.close();
    });

    it("converts and compares as the two functions do", async function () {
      for (const { state, rows } of [BOTH, DIFFERENT, largeExample()]) {
        const batches: RecordBatch[] = [];
        for await (const batch of worker.convert(state)) batches.push(batch);
        assertSame(
          batches,
          [...convertLegacyState(state)],
          "batches from the worker",
        );
        assert.deepEqual(await worker.compare(state, storedOf(rows)), []);

        const lossy = storedOf({
          ...rows,
          relationships: rows.relationships.filter((row) => !row.alert),
        });
        const differences = await worker.compare(state, lossy);
        assert.isNotEmpty(differences);
        assert.deepEqual(differences, compareWithLegacyState(state, lossy));
      }
    });

    it("imports a history that spans batches, and passes a refusal on", async function () {
      const env = await importTest();
      env.worker = worker;
      const refused = await importLegacyState(env, seedConflict());
      if (refused.kind !== "refused")
        throw new Error(`The outcome is ${refused.kind}`);
      assert.equal(refused.reason, "seed-conflict");
      assert.instanceOf(refused.error, LegacyStateError);
      await assertNothingInPlace(env, "a refusal in the worker");

      const example = largeExample();
      await expectOutcome(importLegacyState(env, example.state), "imported");
      await assertImported(env, example);
    });
  });
});
