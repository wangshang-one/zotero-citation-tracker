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
  type ImportBatch,
  type ImportEnvironment,
  type ImportOutcome,
  type ImportRefusal,
  type ImportStep,
  type LeftOut,
  type LeftOutNotice,
  type LegacyState,
} from "../src/modules/trackerStore/legacyImportContract";
import { assertRejects } from "./assertRejects";
import {
  BOTH,
  COVERED_PAPER,
  DIFFERENT,
  DIRECT,
  EMPTY,
  ERASED_BUT_SYNCHRONIZED,
  GONE_PAPER,
  GONE_LIBRARY,
  GROUP_PAPER,
  LEFT_OUT_CASES,
  LOCAL_ONLY,
  NEW_PAPER,
  NOT_IN_GROUP,
  SETTING_BACKUPS,
  TWO_ENTRIES,
  TWO_WORKS,
  WITH_LEFT_OUT,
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
  leftOutOf,
  oldState,
  onePathForTwo,
  pendingRecovery,
  realWorker,
  recordIn,
  sortedEntries,
  storedOf,
  untitled,
  whileUnreadable,
  withoutLocalHistories,
  type Example,
  type ImportTest,
} from "./legacyImportFixtures";
import {
  COLLECTION_A,
  PAPER_A,
  PAPER_B,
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

/** The import or the next call, with something that the user has to be told. */
async function expectNotice(
  outcome: Promise<ImportOutcome>,
  kind: "imported" | "present",
): Promise<LeftOutNotice> {
  const result = await outcome;
  if (result.kind !== kind) throw new Error(`The outcome is ${result.kind}`);
  assert.exists(result.leftOut, "what the user has to be told");
  return result.leftOut!;
}

/** Every row in a batch of its own, so that a kill falls between two rows. */
async function* oneByOne(state: LegacyState): AsyncIterable<ImportBatch> {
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
  "unknown-library": [
    () => ({ ...BOTH.state, libraries: { "5": "groups/42" } }),
    onePathForTwo,
  ],
};

describe("import of the old state", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  it("brings everything of both sources into a whole store with its copy, and only reads the old state", async function () {
    for (const example of [
      BOTH,
      DIFFERENT,
      LOCAL_ONLY,
      ERASED_BUT_SYNCHRONIZED,
    ]) {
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

  // Faults: a list that is made of what the conversion gave, whatever that is; an import
  // that drops the list on its way.
  for (const [what, change] of [
    ["lost", () => []],
    [
      "doubled",
      (entries: LeftOut[]) => entries.flatMap((entry) => [entry, entry]),
    ],
  ] as [string, (entries: LeftOut[]) => LeftOut[]][])
    it(`puts no store in place when the conversion ${what} what is left out`, async function () {
      const env = await importTest();
      env.worker = {
        ...DIRECT,
        async *convert(state) {
          for await (const { leftOut, ...batch } of DIRECT.convert(state))
            yield { ...batch, ...(leftOut && { leftOut: change(leftOut) }) };
        },
      };
      const outcome = await importLegacyState(env, TWO_WORKS.state);
      assert.equal(outcome.kind, "different");
      await assertNothingInPlace(env, `a list with entries ${what}`);
      assert.isFalse(await IOUtils.exists(importingFolder(env)));
    });

  for (const [name, example] of LEFT_OUT_CASES)
    // Faults: a list in one of the two files only, without the title or with one that
    // only the old state has; a note in the record of the store, or before the message;
    // a second message.
    it(`imports the rest, lists what is left out in both files, and tells it once: ${name}`, async function () {
      const before = structuredClone(example.state);
      const env = await importTest();
      const notice = await expectNotice(
        importLegacyState(env, example.state),
        "imported",
      );
      assert.deepEqual(example.state, before, "the old state");
      await assertImported(env, example);
      assert.deepEqual<unknown>(
        notice.record,
        JSON.parse(await IOUtils.readUTF8(recordIn(env.directory))),
      );
      assert.deepEqual(
        sortedEntries(notice.record.leftOut),
        sortedEntries(example.leftOut!),
      );
      assert.equal(notice.path, env.receipt);

      env.worker = UNUSED;
      const store = await filesOf(env.directory);
      await assertWritesNothing(env, async () => {
        const again = await expectNotice(
          importLegacyState(env, example.state),
          "present",
        );
        assert.deepEqual(again.record, notice.record);
        assert.equal(again.path, env.receipt);
      });

      const importedAt = env.time;
      env.time += 60_000;
      const shownAt = env.time;
      await notice.shown();
      await assertUnchanged(env.directory, store);
      await assertWritesNothing(env, () =>
        expectOutcome(importLegacyState(env, example.state), "present"),
      );
      env.time = importedAt;
      await assertImported(env, example, shownAt);
    });

  it("ends with one import and one message after a kill between the record, the rename, the receipt and the note", async function () {
    const env = await importTest();
    const shots = new Map<ImportStep, ImportTest>();
    env.onImportStep = async (step) => {
      assert.isFalse(shots.has(step), `${step} is passed once`);
      shots.set(step, await killedNow(env));
    };
    const { shown } = await expectNotice(
      importLegacyState(env, TWO_WORKS.state),
      "imported",
    );
    assert.isFalse(shots.has("before-note"), "nobody has been told yet");
    await shown();
    assert.deepEqual(
      [...shots.keys()],
      [
        "before-compare",
        "before-record",
        "before-rename",
        "before-receipt",
        "before-note",
      ],
    );
    for (const [step, killed] of shots) {
      const placed = step === "before-receipt" || step === "before-note";
      if (placed) killed.worker = UNUSED;
      const notice = await expectNotice(
        importLegacyState(killed, TWO_WORKS.state),
        placed ? "present" : "imported",
      );
      assert.equal(notice.path, killed.receipt);
      await assertImported(killed, TWO_WORKS);
      await notice.shown();
      await assertImported(killed, TWO_WORKS, killed.time);
      await expectOutcome(
        importLegacyState(killed, TWO_WORKS.state),
        "present",
      );
    }
  });

  it("tells it again when the note could not be made", async function () {
    const env = await importTest();
    const { shown } = await expectNotice(
      importLegacyState(env, GONE_LIBRARY.state),
      "imported",
    );
    env.onImportStep = async (step) => {
      if (step === "before-note") throw new Error("The disk is full.");
    };
    await assertWritesNothing(env, async () => {
      await assertRejects(shown);
    });
    env.onImportStep = undefined;
    const again = await expectNotice(
      importLegacyState(env, GONE_LIBRARY.state),
      "present",
    );
    await again.shown();
    await assertImported(env, GONE_LIBRARY, env.time);
  });

  // Fault: an import that fails, and with it every later start, for the sake of a title.
  for (const [what, titleOf] of [
    ["there is nobody to ask for a title", undefined],
    [
      "Zotero fails to give a title",
      async () => {
        throw new Error("The items are not loaded.");
      },
    ],
  ] as [string, ImportEnvironment["titleOf"]][])
    it(`imports and lists without titles when ${what}`, async function () {
      const env = await importTest();
      env.titleOf = titleOf;
      await expectNotice(importLegacyState(env, TWO_WORKS.state), "imported");
      await assertImported(env, {
        ...TWO_WORKS,
        leftOut: untitled(TWO_WORKS.leftOut),
      });
    });

  it("asks for the title of a paper by its path, and of none that Zotero cannot have", async function () {
    const asked = new Set<string>();
    for (const { state } of [
      TWO_WORKS,
      TWO_ENTRIES,
      GONE_LIBRARY,
      NOT_IN_GROUP,
      SETTING_BACKUPS,
    ]) {
      const env = await importTest();
      env.titleOf = async (path) => void asked.add(path);
      await expectNotice(importLegacyState(env, state), "imported");
    }
    assert.sameMembers(
      [...asked],
      [
        PAPER_A,
        PAPER_B,
        COVERED_PAPER,
        // Of the backups: a paper of the group too.
        NEW_PAPER,
        GROUP_PAPER,
      ],
    );
  });

  // 0.22.0 can be killed between its rename and its receipt, and then be updated.
  it("takes the record of 0.22.0, which has no list, for a whole store, and tells nothing", async function () {
    const env = await imported(BOTH);
    const old = `${JSON.stringify({
      format: "citation-tracker-import",
      version: 1,
      generationId: BOTH.state.generationId,
      revision: BOTH.state.revision,
      importedAt: iso(env.time),
    })}\n`;
    await IOUtils.writeUTF8(recordIn(env.directory), old);
    await IOUtils.remove(env.receipt);
    env.worker = UNUSED;
    const again = () =>
      expectOutcome(importLegacyState(env, BOTH.state), "present");
    await again();
    assert.equal(await IOUtils.readUTF8(env.receipt), old);
    assert.equal(await IOUtils.readUTF8(recordIn(env.directory)), old);
    await assertWritesNothing(env, again);
    await IOUtils.writeUTF8(env.receipt, "{");
    await assertWritesNothing(env, again);
    // Its receipt says enough without the record too.
    await IOUtils.writeUTF8(env.receipt, old);
    await IOUtils.remove(recordIn(env.directory));
    await assertWritesNothing(env, again);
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

  // Fault: a list that is empty, or one that nobody can read, taken for something to tell.
  it("imports nothing a second time, also when the store is gone or the receipt is unreadable", async function () {
    const env = await imported(BOTH);
    env.worker = UNUSED;
    const again = () =>
      expectOutcome(importLegacyState(env, BOTH.state), "present");
    await assertWritesNothing(env, again);
    await assertWritesNothing(env, () => whileUnreadable(env.receipt, again));
    const receipt = await IOUtils.readUTF8(env.receipt);
    await IOUtils.writeUTF8(env.receipt, "{");
    await assertWritesNothing(env, again);

    await IOUtils.remove(env.directory, { recursive: true });
    await assertWritesNothing(env, again);
    await IOUtils.writeUTF8(env.receipt, receipt);
    await assertWritesNothing(env, again);
  });

  // Faults: a notice that is dropped with the receipt, although the store has the list; a
  // second import; a new receipt before the user was told; a message about a file that
  // nobody can read.
  for (const [what, damage] of [
    ["is cut", (text: string) => text.slice(0, -9)],
    ["is empty", () => ""],
    ["is something else", () => "{}"],
    [
      "has lost its list",
      (text: string) =>
        JSON.stringify({ ...(JSON.parse(text) as object), leftOut: undefined }),
    ],
    ["cannot be read for once", undefined],
  ] as [string, ((text: string) => string) | undefined][])
    it(`tells what the store's record lists when the receipt ${what}, and puts a whole one in place`, async function () {
      const env = await importTest();
      const { shown } = await expectNotice(
        importLegacyState(env, TWO_WORKS.state),
        "imported",
      );
      // Whether the user has been told is what the receipt does not say then.
      if (!damage) await shown();
      else
        await IOUtils.writeUTF8(
          env.receipt,
          damage(await IOUtils.readUTF8(env.receipt)),
        );
      env.worker = UNUSED;
      const store = await filesOf(env.directory);
      const start = () => importLegacyState(env, TWO_WORKS.state);
      let notice: LeftOutNotice | undefined;
      await assertWritesNothing(env, async () => {
        const outcome = damage ? start() : whileUnreadable(env.receipt, start);
        notice = await expectNotice(outcome, "present");
      });
      assert.equal(notice!.path, recordIn(env.directory));
      assert.deepEqual<unknown>(
        notice!.record,
        JSON.parse(await IOUtils.readUTF8(notice!.path)),
      );
      const importedAt = env.time;
      env.time += 60_000;
      const shownAt = env.time;
      await notice!.shown();
      await assertUnchanged(env.directory, store);
      await assertWritesNothing(env, () => expectOutcome(start(), "present"));
      env.time = importedAt;
      await assertImported(env, TWO_WORKS, shownAt);
    });

  const CUT = (text: string) => text.slice(0, -9);

  // Faults: a start that knows nothing and says nothing; a new receipt, which hides for good
  // what a record that can be read again would tell; a second import; a doubt that stays
  // although the receipt is whole.
  for (const [receiptIs, cutReceipt] of [
    ["is cut", true],
    ["cannot be read for once", false],
  ] as const)
    for (const recordIs of [
      "is missing",
      "is cut",
      "cannot be read for once",
    ] as const)
      it(`says that nobody knows what was left out when the receipt ${receiptIs} and the store's record ${recordIs}`, async function () {
        const env = await importTest();
        await expectNotice(importLegacyState(env, TWO_WORKS.state), "imported");
        env.worker = UNUSED;
        const record = recordIn(env.directory);
        const whole = await IOUtils.readUTF8(env.receipt);
        assert.equal(await IOUtils.readUTF8(record), whole);
        const start = () => importLegacyState(env, TWO_WORKS.state);
        const startWithoutRecord =
          recordIs === "cannot be read for once"
            ? () => whileUnreadable(record, start)
            : start;
        const startWithoutBoth = cutReceipt
          ? startWithoutRecord
          : () => whileUnreadable(env.receipt, startWithoutRecord);
        if (cutReceipt) await IOUtils.writeUTF8(env.receipt, CUT(whole));
        if (recordIs === "is missing") await IOUtils.remove(record);
        if (recordIs === "is cut") await IOUtils.writeUTF8(record, CUT(whole));

        for (const call of ["this start", "the next one"])
          await assertWritesNothing(env, async () =>
            assert.deepEqual<unknown>(
              await startWithoutBoth(),
              { kind: "present", unknown: true },
              call,
            ),
          );

        await IOUtils.writeUTF8(env.receipt, whole);
        const notice = await expectNotice(startWithoutRecord(), "present");
        assert.equal(notice.path, env.receipt);
        assert.deepEqual<unknown>(notice.record, JSON.parse(whole));
        await notice.shown();
        await assertWritesNothing(env, () =>
          expectOutcome(startWithoutRecord(), "present"),
        );
        await IOUtils.writeUTF8(record, whole);
        await assertImported(env, TWO_WORKS, env.time);
      });

  it("tells nothing when the receipt cannot be read and the store's folder is gone", async function () {
    const env = await importTest();
    await expectNotice(importLegacyState(env, TWO_WORKS.state), "imported");
    env.worker = UNUSED;
    await IOUtils.remove(env.directory, { recursive: true });
    const again = () =>
      expectOutcome(importLegacyState(env, TWO_WORKS.state), "present");
    await assertWritesNothing(env, () => whileUnreadable(env.receipt, again));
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
      "a record without the list of what was left out": async (env) => {
        await (await openStore(env)).close();
        await IOUtils.writeUTF8(
          recordIn(env.directory),
          JSON.stringify({
            format: "citation-tracker-import",
            version: 2,
            generationId: BOTH.state.generationId,
            revision: 17,
            importedAt: iso(env.time),
          }),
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
        assert.deepEqual(await worker.compare(state, storedOf(rows), []), []);

        const lossy = storedOf({
          ...rows,
          relationships: rows.relationships.filter((row) => !row.alert),
        });
        const differences = await worker.compare(state, lossy, []);
        assert.isNotEmpty(differences);
        assert.deepEqual(differences, compareWithLegacyState(state, lossy, []));
      }
    });

    // Fault: a part of the state or of the list that does not reach the worker.
    it("converts and compares what is left out as the two functions do", async function () {
      for (const { state, rows, leftOut } of Object.values(WITH_LEFT_OUT)) {
        const batches: ImportBatch[] = [];
        for await (const batch of worker.convert(state)) batches.push(batch);
        assertSame(batches, [...convertLegacyState(state)], "batches");
        const list = untitled(leftOut);
        assert.deepEqual(leftOutOf(batches), list);
        const stored = storedOf(rows);
        assert.deepEqual(await worker.compare(state, stored, list), []);
        for (const wrong of [[], list.slice(1), [...list, list[0]]]) {
          const differences = await worker.compare(state, stored, wrong);
          assert.isNotEmpty(differences);
          assert.deepEqual(
            differences,
            compareWithLegacyState(state, stored, wrong),
          );
        }
      }
    });

    // The state goes to the worker in parts, and the conversion and the comparison get the
    // same ones. Fault: a key beyond the first part, which both take for one that Zotero
    // has, so that a record of an old group gets the path of the one with its number.
    it("lists every record of a group when more are not in Zotero than one part has", async function () {
      const keys = Array.from({ length: 2100 }, (_, index) =>
        `GRPP${2000 + index}`.replace(/[01]/g, (digit) => "XY"[Number(digit)]),
      );
      const entries = keys.map((key) => ({
        libraryID: 5,
        key,
        addedAt: day(3),
      }));
      const numbered = keys.map((key) => `5:${key}`);
      const state = oldState({
        papers: entries,
        collections: entries,
        notInZotero: { items: numbered, collections: numbered },
      });
      const batches: ImportBatch[] = [];
      for await (const batch of worker.convert(state)) batches.push(batch);
      const { leftOut: _, ...rows } = Object.assign(
        {},
        ...batches,
      ) as ImportBatch;
      assert.isEmpty(rows, "nothing is certain");
      const list = leftOutOf(batches);
      const expected = numbered.flatMap((key): LeftOut[] => [
        {
          source: "monitoredPapers",
          record: "paper",
          key,
          reason: "not-found",
        },
        {
          source: "monitoredCollections",
          record: "collection",
          key,
          reason: "not-found",
        },
      ]);
      assert.isTrue(
        JSON.stringify(list) === JSON.stringify(sortedEntries(expected)),
        `${list.length} entries`,
      );
      assert.isEmpty(await worker.compare(state, storedOf({}), list));
    });

    it("imports a state with an older setting, and lists what is left out", async function () {
      const env = await importTest();
      env.worker = worker;
      await expectNotice(
        importLegacyState(env, SETTING_BACKUPS.state),
        "imported",
      );
      await assertImported(env, SETTING_BACKUPS);
    });

    it("imports a history that spans batches, and passes a refusal on", async function () {
      const env = await importTest();
      env.worker = worker;
      const refused = await importLegacyState(env, pendingRecovery());
      if (refused.kind !== "refused")
        throw new Error(`The outcome is ${refused.kind}`);
      assert.equal(refused.reason, "recovery-pending");
      assert.instanceOf(refused.error, LegacyStateError);
      await assertNothingInPlace(env, "a refusal in the worker");

      const example = largeExample();
      await expectOutcome(importLegacyState(env, example.state), "imported");
      await assertImported(env, example);
    });
  });
});
