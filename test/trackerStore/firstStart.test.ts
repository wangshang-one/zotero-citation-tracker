/**
 * How the plugin starts without the import (doc/design/ONE_STATE_DESIGN.md, step 3): an
 * empty store never stands where the user's data belong. The numbers F1 to F9 are those of
 * the points that the tests were ordered by.
 *
 * Files, stores, preferences and refusals are real. The one seam is `firstStart.step`, which
 * says where a start stands: a kill is a copy of all files at that moment, because a process
 * cannot be killed in a test.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import {
  productionRuntimeEnvironment,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import {
  activeTrackerRuntime,
  subscribeTrackerAvailability,
} from "../../src/modules/trackerStoreAccess";
import { pluginInstance } from "../pluginInstance";
import {
  assertUnchanged,
  damageLine,
  filesOf,
  openStore,
  pathOf,
  withConnection,
} from "../trackerStoreFixtures";
import {
  addOldFiles,
  addStore,
  answerPrompts,
  assertKept,
  assertNewReceipt,
  assertSameTree,
  begin,
  change,
  closingFails,
  endAll,
  heldIn,
  holdAt,
  inert,
  killedNow,
  LOOK_FAILED,
  lookAt,
  OLD_DATA,
  OLD_FILES,
  OLD_PREFERENCES,
  onceAt,
  ownFolders,
  place,
  productionPlace,
  RECEIPT_FAILED,
  refuseCreating,
  refuseListing,
  refuseLooking,
  refuseLooksAt,
  refuseReading,
  restorePreferences,
  RUNNING,
  setOldPreference,
  Start,
  treeOf,
  userPreferences,
  writeFile,
  type Outcome,
  type Place,
  type Step,
} from "./firstStartFixtures";
import type {
  RuntimeEnvironment as FirstStartEnvironment,
  FirstStartStep,
} from "../../src/modules/trackerStore/runtimeContract";
import type { Prompts } from "./prompts";

const join = PathUtils.join;
const exists = (path: string) => IOUtils.exists(path);
const importing = (at: Place) => `${at.store.directory}.importing`;

const record = {
  format: "citation-tracker-import",
  generationId: "11111111-1111-4111-8111-111111111111",
  revision: 42,
  importedAt: "2026-12-25T10:20:30.000Z",
};
const leftOut = [
  {
    source: "local",
    record: "paper",
    key: "9:MMMM3333",
    reason: "not-found",
  },
  {
    source: "local",
    record: "history",
    key: "1:AAAA1111",
    work: "W5",
    title: "A title",
    reason: "other-work",
  },
];
const text = (value: object) => JSON.stringify(value) + "\n";
/** As the versions up to 0.25.0 write them (`legacyImport.ts` at their tags), and as those
 * since do, under the other name. */
const WHOLE_RECEIPTS: Record<string, string> = {
  "of version 1, from 0.22.0 or 0.23.0": text({ ...record, version: 1 }),
  "of version 2 without entries": text({ ...record, version: 2, leftOut: [] }),
  "of version 2 with entries that the user was told of": text({
    ...record,
    version: 2,
    leftOut,
    shownAt: "2026-12-25T10:21:00.000Z",
  }),
  "of version 2 with entries that the user was not told of": text({
    ...record,
    version: 2,
    leftOut,
  }),
  "of 0.26.0, whose format has the name of now": text({
    format: "zotero-craft-import",
    version: 2,
    generationId: null,
    revision: 0,
    importedAt: record.importedAt,
    leftOut: [],
  }),
};
const USUAL = WHOLE_RECEIPTS["of version 2 without entries"];
const DAMAGED_RECEIPTS: Record<string, string> = {
  "that is empty": "",
  "that is cut": USUAL.slice(0, 60),
  "that is no JSON": "\0\0\0\0",
  "of a later version": text({ ...record, version: 3 }),
};

const cancelled = (problem = "missing"): Outcome => ({
  ...inert("cancelled"),
  questions: [problem],
});

/** Nothing was opened: no store runs, and the start did not go on after its look. */
function assertOnlyLooked(start: Start): void {
  assert.include(start.steps, "before-look", "the start looked");
  for (const step of ["before-open", "before-receipt"] as const)
    assert.notInclude(start.steps, step);
  assertNothingRuns();
}

function assertNothingRuns(): void {
  assert.isUndefined(trackerRuntime(), "no runtime");
  assert.isUndefined(activeTrackerRuntime(true), "none for the interface");
}

/** The next start of this computer finds its store without a question or a message. */
async function assertRunsAgain(
  at: Place,
  held?: Awaited<ReturnType<typeof heldIn>>,
): Promise<void> {
  await stopTrackerRuntime();
  at.time += 3_600_000;
  assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
  if (held) assert.deepEqual(await heldIn(at), held, "the same store");
  await stopTrackerRuntime();
}

/** Computers without a trace of the plugin. */
const NEW: Record<string, (at: Place) => Promise<void>> = {
  "without any folder of the plugin": async (at) => {
    assert.isFalse(await exists(PathUtils.parent(at.oldFolder)!));
    assert.isFalse(await exists(at.store.directory));
  },
  "with an empty local-state-v1, which is no trace": (at) =>
    IOUtils.makeDirectory(at.oldFolder, { createAncestors: true }),
};

/** The three ways to a store. */
const WAYS: Record<
  string,
  { make(): Promise<Place>; steps: FirstStartStep[]; data: boolean }
> = {
  "a new installation": {
    make: () => place(),
    steps: ["before-look", "before-open", "before-receipt", "after-receipt"],
    data: false,
  },
  "a store without a receipt": {
    make: async () => {
      const at = await place();
      await addStore(at);
      await addOldFiles(at);
      return at;
    },
    steps: ["before-look", "before-open", "before-receipt", "after-receipt"],
    data: true,
  },
  "a store with its receipt": {
    make: async () => {
      const at = await place();
      await addStore(at);
      await addOldFiles(at);
      await writeFile(at.receipt, USUAL);
      return at;
    },
    steps: ["before-look", "before-open"],
    data: true,
  },
};

/** Of the gate, while it opens a store. */
const OPENING: Step[] = ["before-copy", "before-copy-placed", "before-new-log"];

/** How a store can be gone. */
const GONE: Record<string, (at: Place) => Promise<void>> = {
  "the folder is missing": (at) =>
    IOUtils.remove(at.store.directory, { recursive: true }),
  "the folder is empty": async (at) => {
    await IOUtils.remove(at.store.directory, { recursive: true });
    await IOUtils.makeDirectory(at.store.directory);
  },
  "the database is missing": (at) =>
    IOUtils.remove(pathOf(at.store, "database")),
};

/** What lies around a store that has no receipt. */
const AROUND: Record<string, (at: Place) => Promise<void>> = {
  "nothing else": async () => undefined,
  "all that old versions left": async (at) => {
    await addOldFiles(at);
    await writeFile(join(importing(at), "tracker.sqlite"), "half");
    for (const name of OLD_PREFERENCES) setOldPreference(name, "old");
  },
};

/** Each trace of old data by itself. */
const TRACES: Record<string, (at: Place) => Promise<void>> = {
  ...Object.fromEntries(
    Object.entries(OLD_FILES).map(([name, content]) => [
      `local-state-v1/${name.replace(/\b[0-9a-f-]{36,64}\b/, "<id>")}`,
      (at: Place) => writeFile(join(at.oldFolder, ...name.split("/")), content),
    ]),
  ),
  "a file in local-state-v1 that nobody knows": (at) =>
    writeFile(join(at.oldFolder, "unknown.txt"), ""),
  "an empty folder in local-state-v1": (at) =>
    IOUtils.makeDirectory(join(at.oldFolder, "generations"), {
      createAncestors: true,
    }),
  ...Object.fromEntries(
    OLD_PREFERENCES.map((name) => [
      `the preference ${name}`,
      async () => setOldPreference(name, "made up"),
    ]),
  ),
  "a preference whose value is empty": async () =>
    setOldPreference("citationState", ""),
  "the folder .importing with a half store": (at) =>
    writeFile(join(importing(at), "tracker.sqlite"), "half"),
  "the folder .importing, empty": (at) => IOUtils.makeDirectory(importing(at)),
};

interface Refused {
  make(at: Place): Promise<void>;
  /** Where the start looks before, and finds nothing: only this look is refused. */
  earlier(at: Place): string[];
  /** What the system refuses, and how it is taken back. */
  refuse(at: Place): Promise<() => Promise<void>>;
  /** What the next start is, when the look succeeds. */
  then: Outcome;
}

const parent = (path: string) => PathUtils.parent(path)!;

// Without a look at the errors each of them is a computer without old data.
const REFUSED: Record<string, Refused> = {
  "for the receipt, and the store is there": {
    make: async (at) => {
      await addStore(at);
      await writeFile(at.receipt, USUAL);
    },
    earlier: () => [],
    refuse: (at) => refuseLooking(at.oldFolder, at.receipt),
    then: RUNNING,
  },
  "for the receipt, and the store is gone": {
    make: (at) => writeFile(at.receipt, USUAL),
    earlier: () => [],
    refuse: (at) => refuseLooking(parent(at.oldFolder), at.receipt),
    then: cancelled(),
  },
  "for the store's folder, which has data and no receipt": {
    make: (at) => addStore(at),
    earlier: (at) => [at.receipt],
    refuse: (at) =>
      refuseLooking(parent(at.store.directory), at.store.directory),
    then: RUNNING,
  },
  "for the list of the old files": {
    make: addOldFiles,
    earlier: (at) => [at.receipt, at.store.directory],
    refuse: (at) => refuseListing(at.oldFolder),
    then: OLD_DATA,
  },
  "for the folder .importing": {
    make: (at) => writeFile(join(importing(at), "tracker.sqlite"), "half"),
    earlier: (at) => [at.receipt, at.store.directory, at.oldFolder],
    refuse: (at) => refuseLooksAt([importing(at)]),
    then: OLD_DATA,
  },
};

/** Files of a store, of which the system refuses exactly the look at these. */
const PARTS: Record<string, (at: Place) => string[]> = {
  "the database": (at) => [pathOf(at.store, "database")],
  "the copy": (at) => [pathOf(at.store, "copy")],
  "the log": (at) => [pathOf(at.store, "log")],
  "the database, the copy and the log": (at) => [
    pathOf(at.store, "database"),
    pathOf(at.store, "copy"),
    pathOf(at.store, "log"),
  ],
};
/** A file that SQLite left and has done with: it is there, and there is nothing in it to
 * bring back. */
const BESIDE = "\0".repeat(512);
/** The files that SQLite may have beside a database. */
const COMPANIONS: { of: "database" | "copy"; suffix: string; gone: boolean }[] =
  [
    ...(["database", "copy"] as const).flatMap((of) =>
      ["-wal", "-shm", "-journal"].map((suffix) => ({
        of,
        suffix,
        gone: false,
      })),
    ),
    { of: "database", suffix: "-wal", gone: true },
    { of: "database", suffix: "-journal", gone: true },
  ];

/** A folder of the store in which no store is, without a receipt. */
const EMPTY_FOLDERS: Record<string, (at: Place) => Promise<void>> = {
  "with nothing in it": async () => undefined,
  "with nothing in it, beside all that old versions left": (at) =>
    AROUND["all that old versions left"](at),
  "with nothing but a file that nobody knows": (at) =>
    writeFile(join(at.store.directory, "unknown.txt"), "unknown"),
};

const CASES: [way: string, step: Step][] = Object.entries(WAYS).flatMap(
  ([way, { steps }]) =>
    [...steps, "before-copy" as const].map((step): [string, Step] => [
      way,
      step,
    ]),
);

/** The rows of the tables, because a describe block calls no function. */
const NEW_CASES = Object.entries(NEW);
const WAY_CASES = Object.entries(WAYS);
const KILLS = WAY_CASES.flatMap(([way, { steps, data }]) =>
  [...steps, ...OPENING].map((step): [string, Step, string] => [
    way,
    step,
    data || !OPENING.includes(step)
      ? "has the store"
      : "asks for the store, and starts an empty one only by the answer",
  ]),
);
const RECEIPT_CASES = Object.entries({
  ...WHOLE_RECEIPTS,
  ...DAMAGED_RECEIPTS,
});
const GONE_CASES = Object.keys(GONE).flatMap((gone) => [
  { gone, what: "", receipt: USUAL },
  {
    gone,
    what: ", and the receipt is damaged",
    receipt: DAMAGED_RECEIPTS["that is cut"],
  },
]);
const AROUND_CASES = Object.entries(AROUND);
const TRACE_CASES = Object.entries(TRACES);
const HOOKS_CASES = TRACE_CASES.map(([trace, make]) => ({ trace, make }));
const REFUSED_CASES = Object.entries(REFUSED);
const PART_CASES = Object.entries(PARTS).flatMap(([what, files]) => [
  { what, files, receipt: true },
  { what, files, receipt: false },
]);
const EMPTY_FOLDER_CASES = Object.entries(EMPTY_FOLDERS);
const UNWRITTEN_CASES = [
  { way: "a new installation", data: false },
  { way: "a store without a receipt", data: true },
].flatMap((one) => [
  { ...one, missing: false, folder: "takes no file" },
  { ...one, missing: true, folder: "cannot be made" },
]);

/** The two ways to a store that was recovered. */
const RECOVERED_CASES = [
  { how: "by itself", linked: true, answers: [], questions: [] },
  {
    how: "by the user's answer",
    linked: false,
    answers: ["restore" as const],
    questions: ["missing"],
  },
];
/** Which connections fail to close, and whether the store is certainly closed then. */
const CLOSING_CASES = [
  { what: "the wrapped connection fails", fails: ["wrapped"], closed: true },
  { what: "the native connection fails", fails: ["native"], closed: false },
  { what: "both fail", fails: ["native", "wrapped"], closed: false },
] as const;

/** Starts that end with the database open, before a store is handed over. */
const UNOPENED: Record<
  string,
  {
    make(at: Place): Promise<void>;
    /** The step at which the opening fails. */
    at?: Step;
    answers?: ("cancel" | "empty")[];
    /** What the start says when its connections close. */
    first: Outcome;
  }
> = {
  "the opening fails": {
    make: async () => undefined,
    at: "before-copy",
    first: inert("opening-failed", { kind: "store-stopped", reason: "failed" }),
  },
  "the opening fails after the database was rebuilt": {
    make: (at) => IOUtils.remove(pathOf(at.store, "database")),
    at: "before-copy",
    first: inert("opening-failed", { kind: "store-stopped", reason: "failed" }),
  },
  "the question about a damaged log is cancelled": {
    make: (at) => damageLine(at.store, 0),
    answers: ["cancel"],
    first: cancelled("incomplete-log"),
  },
  "the question about a damaged log is answered with an empty start": {
    make: (at) => damageLine(at.store, 0),
    answers: ["empty"],
    first: { ...RUNNING, questions: ["incomplete-log"] },
  },
  "the start stops at a copy of a newer version": {
    make: (at) =>
      withConnection(pathOf(at.store, "copy"), async (db) => {
        await db.execute("PRAGMA user_version = 999");
      }),
    first: inert("newer-schema", {
      kind: "store-stopped",
      reason: "newer-schema",
    }),
  },
};
const UNOPENED_CASES = Object.entries(UNOPENED);
const FAILED_CASES = UNOPENED_CASES.filter(([, { at }]) => at);

describe("the start without the import", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  const globals = globalThis as unknown as Record<string, unknown>;
  let addonBefore: unknown;
  let toolkitBefore: unknown;
  let prompts: Prompts;
  let preferences: Map<string, unknown>;

  beforeEach(function () {
    [addonBefore, toolkitBefore] = [globals.addon, globals.ztoolkit];
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()!.data.ztoolkit;
    prompts = answerPrompts();
    preferences = userPreferences();
    for (const name of OLD_PREFERENCES)
      assert.isFalse(preferences.has(name), `${name} has no value yet`);
  });

  afterEach(async function () {
    try {
      await endAll.call(this);
    } finally {
      restorePreferences(preferences);
      [globals.addon, globals.ztoolkit] = [addonBefore, toolkitBefore];
    }
  });

  describe("F1: a new installation", function () {
    for (const [how, make] of NEW_CASES)
      it(`F1: opens a store ${how}, writes a whole receipt, and finds the same store with what was written in between`, async function () {
        const at = await place();
        await make(at);
        const first = begin(at);
        assert.deepEqual(await first.outcome(), RUNNING);
        assert.isTrue(await exists(pathOf(at.store, "database")));
        await assertNewReceipt(at);
        assert.deepEqual(
          (await IOUtils.getChildren(at.oldFolder)).map(PathUtils.filename),
          ["imported.json"],
          "nothing else lies beside the receipt",
        );
        const empty = await heldIn(at);
        await change(at, await first.runtime());
        const held = await heldIn(at);
        assert.equal(held.id, empty.id);
        assert.lengthOf(held.state.records.relationships ?? [], 2);
        // As after a quit, and as after a kill in the middle of the work.
        const killed = await killedNow(at);
        await stopTrackerRuntime();
        const receipt = await treeOf(at.oldFolder);
        await assertRunsAgain(at, held);
        await assertSameTree(at.oldFolder, receipt, "the receipt stays");
        await assertRunsAgain(killed, held);
      });

    it("F1: tells of a store that cannot be opened, writes no receipt for it, and opens it at the next start", async function () {
      const at = await place();
      // A file where the store's folder has to be: the system refuses the folder.
      const blocked = onceAt("before-open", () =>
        IOUtils.writeUTF8(at.store.directory, "in the way"),
      );
      const start = begin(at, blocked);
      const outcome = await start.outcome();
      blocked.assertDone();
      assert.equal(outcome.kind, "inert");
      assert.notInclude(
        ["old-data", "look-failed", "receipt-failed"],
        (outcome as { reason?: string }).reason,
      );
      assert.deepEqual(
        start.notices.map(({ kind }) => kind),
        ["store-stopped"],
      );
      assertNothingRuns();
      assert.isFalse(await exists(at.receipt), "no receipt without a store");
      await IOUtils.remove(at.store.directory);
      await assertRunsAgain(at);
      await assertNewReceipt(at);
    });

    it("F1: leaves a store that another load of the plugin holds alone, without a word and without a receipt", async function () {
      const at = await place();
      const other = await openStore(at.store);
      const start = begin(at);
      assert.deepEqual(await start.outcome(), inert("already-open"));
      assert.isFalse(await exists(at.receipt), "the receipt is the other's");
      await other.close();
      await assertRunsAgain(at);
      await assertNewReceipt(at);
    });
  });

  /**
   * The store's folder is there, so a store was here: the start asks, also when a first
   * opening was killed there. Closing the question changes nothing, the next start asks the
   * same, and only the answer gives an empty store.
   */
  async function assertAsks(
    at: Place,
    problem: "missing" | "incomplete-log",
  ): Promise<void> {
    const before = await treeOf(at.root);
    for (const time of ["the first start", "the second start"]) {
      assert.deepEqual(await begin(at).outcome(), cancelled(problem), time);
      assertNothingRuns();
      await assertSameTree(at.root, before, time);
    }
    assert.isFalse(await exists(at.receipt), "nothing was opened");
    assert.deepEqual(await begin(at, { answers: ["empty"] }).outcome(), {
      ...RUNNING,
      questions: [problem],
    });
    await assertNewReceipt(at);
    const held = await heldIn(at);
    assert.deepEqual(held.state.records, {}, "empty, as the user said");
    await assertRunsAgain(at, held);
  }

  describe("F2: killed on the way", function () {
    for (const [way, step, then] of KILLS)
      it(`F2: ${way}, killed at ${step}: the next start ${then}`, async function () {
        const { make, data } = WAYS[way];
        const at = await make();
        const held = data ? await heldIn(at) : undefined;
        const old = await treeOf(at.oldFolder);
        let shot!: Place;
        const kill = onceAt(step, async () => {
          shot = await killedNow(at);
        });
        await begin(at, kill).result;
        kill.assertDone();
        await stopTrackerRuntime();
        await assertKept(at.oldFolder, old, "the start that was killed");

        const left = await treeOf(shot.oldFolder);
        const receipt = way === "a store with its receipt";
        assert.equal(
          await exists(shot.receipt),
          receipt || step === "after-receipt",
          "the receipt comes after the opening",
        );
        if (step === "before-receipt" || step === "after-receipt")
          assert.isTrue(await exists(pathOf(shot.store, "database")));
        // Without a complete copy and log the files may be those of a loss.
        if (OPENING.includes(step) && !data)
          return await assertAsks(shot, "incomplete-log");
        assert.deepEqual(await begin(shot).outcome(), RUNNING);
        if (held) assert.deepEqual(await heldIn(shot), held);
        else assert.deepEqual((await heldIn(shot)).state.records, {}, "empty");
        assert.isTrue(await exists(shot.receipt), "the receipt stands now");
        await assertRunsAgain(shot, await heldIn(shot));
        await assertKept(shot.oldFolder, left, "the next starts");
      });

    it("F2: a new installation, killed when its folder was made and nothing in it", async function () {
      const at = await place();
      await IOUtils.makeDirectory(at.store.directory);
      await assertAsks(at, "missing");
    });

    // The writing of the receipt itself cannot be cut in a test; these are what it leaves.
    it("F2: killed in the writing of the receipt, with a part of it under another name: the next start writes a whole one", async function () {
      const at = await place();
      await addStore(at);
      const held = await heldIn(at);
      await writeFile(`${at.receipt}.tmp`, USUAL.slice(0, 60));
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await assertNewReceipt(at);
      assert.deepEqual(await heldIn(at), held);
      const receipt = (await treeOf(at.oldFolder)).get("imported.json")!;
      await assertRunsAgain(at, held);
      await assertKept(
        at.oldFolder,
        new Map([["imported.json", receipt]]),
        "the next start",
      );
    });

    it("F2: with a part of a receipt in its place: the next start opens the store and leaves the part as it is", async function () {
      const at = await place();
      await addStore(at);
      const held = await heldIn(at);
      await writeFile(at.receipt, USUAL.slice(0, 60));
      const before = await treeOf(at.oldFolder);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      assert.deepEqual(await heldIn(at), held);
      await assertRunsAgain(at, held);
      await assertSameTree(at.oldFolder, before, "the part");
    });

    for (const way of ["a new installation", "a store without a receipt"])
      it(`F2: ${way}: the receipt stands before anything can write to the store`, async function () {
        const at = await WAYS[way].make();
        const seen: Record<string, unknown> = {};
        const published: boolean[] = [];
        const unsubscribe = subscribeTrackerAvailability(() => {
          if (!activeTrackerRuntime(true)) return;
          const file = Cc["@mozilla.org/file/local;1"].createInstance(
            Ci.nsIFile,
          );
          file.initWithPath(at.receipt);
          published.push(file.exists());
        });
        try {
          const start: Start = begin(at, {
            onStep: async (step) => {
              if (step !== "before-receipt" && step !== "after-receipt") return;
              seen[step] = {
                database: await exists(pathOf(at.store, "database")),
                receipt: await exists(at.receipt),
                runtime: !!trackerRuntime(),
                gateway: !!activeTrackerRuntime(true),
                synchronized: start.synchronized.length,
              };
            },
          });
          assert.deepEqual(await start.outcome(), RUNNING);
          const closed = {
            database: true,
            runtime: false,
            gateway: false,
            synchronized: 0,
          };
          assert.deepEqual(seen, {
            "before-receipt": { ...closed, receipt: false },
            "after-receipt": { ...closed, receipt: true },
          });
          assert.isNotEmpty(published, "the runtime was published");
          assert.notInclude(published, false, "never without the receipt");
          await assertNewReceipt(at);
        } finally {
          unsubscribe();
        }
      });
  });

  describe("F3: receipt and store", function () {
    for (const [what, content] of RECEIPT_CASES)
      it(`F3: opens the store beside a receipt ${what}, and writes nothing beside it`, async function () {
        const at = await place();
        await addStore(at);
        await addOldFiles(at);
        await writeFile(at.receipt, content);
        const held = await heldIn(at);
        const before = await treeOf(at.oldFolder);
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        assert.deepEqual(await heldIn(at), held);
        await assertSameTree(at.oldFolder, before, "the first start");
        await assertRunsAgain(at, held);
        await assertSameTree(at.oldFolder, before, "the second start");
      });

    it("F3: opens the store beside a receipt that cannot be read", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(at.receipt, USUAL);
      const held = await heldIn(at);
      const before = await treeOf(at.oldFolder);
      const allow = await refuseReading(at.receipt);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await allow();
      assert.deepEqual(await heldIn(at), held);
      await assertSameTree(at.oldFolder, before, "the receipt");
    });

    it("F3: opens the store with a folder in the place of the receipt, and leaves it there", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(join(at.receipt, "something"), "else");
      const held = await heldIn(at);
      const before = await treeOf(at.oldFolder);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      assert.deepEqual(await heldIn(at), held);
      await assertSameTree(at.oldFolder, before, "the folder");
    });
  });

  describe("F4: a receipt, and the store is gone", function () {
    async function lost(gone: string, receipt = USUAL): Promise<Place> {
      const at = await place();
      // Without an account: a linked store is restored without a question.
      await addStore(at, false);
      await addOldFiles(at);
      await writeFile(at.receipt, receipt);
      await GONE[gone](at);
      assert.isFalse(await exists(pathOf(at.store, "database")));
      return at;
    }

    for (const { gone, what, receipt } of GONE_CASES)
      it(`F4: ${gone}${what}: asks at each start, and starts no empty store when the user closes the question`, async function () {
        const at = await lost(gone, receipt);
        const old = await treeOf(at.oldFolder);
        const files = await filesOf(at.store.directory);
        for (const time of ["first", "second"]) {
          const start = begin(at);
          assert.deepEqual(await start.outcome(), cancelled(), time);
          assertNothingRuns();
          await assertUnchanged(at.store.directory, files);
          await assertSameTree(at.oldFolder, old, time);
        }
      });

    it("F4: asks with the window of production, whose closing starts nothing", async function () {
      const at = await lost("the folder is missing");
      const { environment, dispose } = productionRuntimeEnvironment();
      try {
        const start = begin(at, {
          answers: [(opening) => environment.choose(opening)],
        });
        assert.deepEqual(await start.outcome(), cancelled());
        assert.lengthOf(prompts.questions, 1, "one window");
        assert.isFalse(await exists(pathOf(at.store, "database")));
      } finally {
        dispose();
      }
    });

    it("F4: takes a store that the system does not show for no loss: says so and asks nothing", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(at.receipt, USUAL);
      const held = await heldIn(at);
      const before = await treeOf(at.root);
      const allow = await refuseLooking(
        parent(at.store.directory),
        at.store.directory,
      );
      const start = begin(at);
      assert.deepEqual(
        await start.outcome(),
        inert("no-access", { kind: "store-stopped", reason: "no-access" }),
      );
      await allow();
      await assertSameTree(at.root, before, "the refused store");
      await assertRunsAgain(at, held);
    });

    it("F4: takes a question that fails for no answer", async function () {
      const at = await lost("the folder is missing");
      const start = begin(at, {
        answers: [() => Promise.reject(new Error("no window"))],
      });
      assert.deepEqual(await start.outcome(), cancelled());
      assert.isFalse(await exists(pathOf(at.store, "database")));
    });

    it("F4: starts empty, or restores, only when the user says so, and asks no more then", async function () {
      for (const answer of ["empty", "restore"] as const) {
        const at = await lost("the database is missing");
        const old = await treeOf(at.oldFolder);
        assert.deepEqual(await begin(at, { answers: [answer] }).outcome(), {
          ...RUNNING,
          notices: answer === "restore" ? [{ kind: "recovered" }] : [],
          questions: ["missing"],
        });
        const held = await heldIn(at);
        assert.equal(
          held.state.records.papers?.length ?? 0,
          answer === "restore" ? 1 : 0,
          answer,
        );
        await assertRunsAgain(at, held);
        await assertSameTree(at.oldFolder, old, answer);
      }
    });
  });

  describe("F5: a store without a receipt", function () {
    for (const [what, make] of AROUND_CASES)
      it(`F5: opens it with its data beside ${what}, and writes the receipt after`, async function () {
        const at = await place();
        await addStore(at);
        await make(at);
        const held = await heldIn(at);
        const before = await treeOf(at.root);
        const values = userPreferences();
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        await assertNewReceipt(at);
        assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, held);
        await assertNewReceipt(at, at.time - 3_600_000);
        // The store's own files change when it is opened; everything else stays.
        for (const name of [...before.keys()])
          if (name.startsWith("data/citation-tracker/")) before.delete(name);
        await assertKept(at.root, before, "all that old versions left");
        assert.deepEqual(userPreferences(), values);
      });

    it("F5: asks when the folder has no database, and writes no receipt until a store is open", async function () {
      const at = await place();
      await addStore(at, false);
      await IOUtils.remove(pathOf(at.store, "database"));
      for (const time of ["first", "second"]) {
        assert.deepEqual(await begin(at).outcome(), cancelled(), time);
        assert.isFalse(await exists(at.receipt), time);
        assert.isFalse(await exists(pathOf(at.store, "database")), time);
      }
      assert.deepEqual(await begin(at, { answers: ["restore"] }).outcome(), {
        ...RUNNING,
        notices: [{ kind: "recovered" }],
        questions: ["missing"],
      });
      await assertNewReceipt(at);
      assert.lengthOf((await heldIn(at)).state.records.papers ?? [], 1);
    });

    for (const [what, make] of EMPTY_FOLDER_CASES)
      it(`F5: asks for the store when its folder is there ${what}, and starts an empty one only by the answer`, async function () {
        const at = await place();
        await IOUtils.makeDirectory(at.store.directory);
        await make(at);
        await assertAsks(at, "missing");
      });

    it("F5: writes no receipt for a store of a newer version, which it does not open", async function () {
      const at = await place();
      await addStore(at);
      for (const file of ["database", "copy"] as const)
        await withConnection(pathOf(at.store, file), async (db) => {
          await db.execute("PRAGMA user_version = 999");
        });
      const files = await filesOf(at.store.directory);
      assert.deepEqual(
        await begin(at).outcome(),
        inert("newer-schema", {
          kind: "store-stopped",
          reason: "newer-schema",
        }),
      );
      assert.isFalse(await exists(at.receipt));
      await assertUnchanged(at.store.directory, files);
    });
  });

  describe("F6: old data and no store", function () {
    for (const [trace, make] of TRACE_CASES)
      it(`F6: ${trace}: stays off, says so once at each start, and changes nothing`, async function () {
        const at = await place();
        await make(at);
        const before = await treeOf(at.root);
        const values = userPreferences();
        for (const time of ["the first start", "the second start"]) {
          const start = begin(at);
          assert.deepEqual(await start.outcome(), OLD_DATA, time);
          assertOnlyLooked(start);
          await assertSameTree(at.root, before, time);
          assert.deepEqual(userPreferences(), values, time);
        }
      });

    for (const { trace, make } of HOOKS_CASES)
      it(`F6: ${trace}: through the real hooks.ts, after its clean-up of preferences: stays off, says so once at each start, and changes nothing`, async function () {
        const hooks = await import("../../src/hooks");
        const at = await productionPlace();
        await make(at);
        const old = userPreferences();
        // All steps of the clean-up run, as in the first start after an old version.
        Zotero.Prefs.clear(`${config.prefsPrefix}.runtimeCleanupVersion`, true);
        const obsolete = `${config.prefsPrefix}.centerRecentPapers`;
        Zotero.Prefs.set(obsolete, "[]", true);
        const there = await Promise.all(ownFolders(at).map(lookAt));
        const before = await Promise.all(ownFolders(at).map(treeOf));
        const instance = pluginInstance()!;
        const data = { ...instance.data, alive: true, initialized: false };
        globals.addon = { ...instance, data };
        for (const time of ["the first start", "the second start"]) {
          const start = new Start(at);
          const ended = await hooks
            .startRuntime(start.environment)
            .then(() => "ended", String);
          assert.isFalse(
            Services.prefs.prefHasUserValue(obsolete),
            "the clean-up ran",
          );
          assert.deepEqual(start.notices, [{ kind: "old-data" }], time);
          assert.deepEqual(start.questions, [], time);
          assert.deepEqual(start.synchronized, [], time);
          assert.equal(ended, "ended", time);
          assertOnlyLooked(start);
          assert.isFalse(data.initialized, "nothing else was started");
          assert.deepEqual(
            await Promise.all(ownFolders(at).map(lookAt)),
            there,
            time,
          );
          for (const [index, folder] of ownFolders(at).entries())
            await assertSameTree(folder, before[index], time);
          const now = userPreferences();
          for (const name of OLD_PREFERENCES)
            assert.equal(now.get(name), old.get(name), `${time}: ${name}`);
        }
      });
  });

  describe("F7: a look that fails", function () {
    for (const [what, { make, earlier, refuse, then }] of REFUSED_CASES)
      it(`F7: ${what}: stays off with the message, writes nothing, and looks again at the next start`, async function () {
        const at = await place();
        await make(at);
        const held =
          then === RUNNING && (await exists(at.store.directory))
            ? await heldIn(at)
            : undefined;
        const before = await treeOf(at.root);
        const allow = await refuse(at);
        for (const path of earlier(at))
          assert.equal(await lookAt(path), "NotFoundError", `before: ${path}`);
        for (const time of ["the first start", "the second start"]) {
          const start = begin(at);
          assert.deepEqual(await start.outcome(), LOOK_FAILED, time);
          assertOnlyLooked(start);
        }
        await allow();
        await assertSameTree(at.root, before, "after both starts");
        assert.deepEqual(await begin(at).outcome(), then, "the next start");
        if (held) assert.deepEqual(await heldIn(at), held);
      });

    it("F7: because local-state-v1 is a file: stays off with the message, writes nothing, and looks again at the next start", async function () {
      const at = await place();
      await writeFile(at.oldFolder, "in the way");
      const before = await treeOf(at.root);
      const start = begin(at);
      assert.deepEqual(await start.outcome(), LOOK_FAILED);
      assertOnlyLooked(start);
      await assertSameTree(at.root, before, "the first start");
      await IOUtils.remove(at.oldFolder);
      assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
      await assertNewReceipt(at);
    });
  });

  describe("F7: a file in the store's folder that the system does not let anyone look at", function () {
    /** Two starts end before the store is touched, and say so without a question. */
    async function assertStops(at: Place, refused: string[]): Promise<void> {
      const receipt = await exists(at.receipt);
      const before = await treeOf(at.root);
      const bytes = await Promise.all(
        refused.map((path) => IOUtils.read(path)),
      );
      const allow = await refuseLooksAt(refused);
      // The time of a folder changes with each file that is made, moved or removed in it,
      // also when nothing of that is left.
      const folder = async () =>
        (await IOUtils.stat(at.store.directory)).lastModified;
      const touched = await folder();
      for (const time of ["the first start", "the second start"]) {
        const start = begin(at);
        const outcome = await start.outcome();
        const { reason } = outcome;
        assert.include(
          ["no-access", "locked", "io-error"],
          reason,
          `${time}: ${JSON.stringify(outcome)}`,
        );
        assert.deepEqual(
          outcome,
          inert(reason!, {
            kind: "store-stopped",
            reason: reason as "no-access" | "locked" | "io-error",
          }),
          time,
        );
        assertNothingRuns();
        assert.equal(
          await folder(),
          touched,
          `${time}: nothing was made there`,
        );
        assert.equal(await exists(at.receipt), receipt, `${time}: the receipt`);
      }
      await allow();
      await assertSameTree(at.root, before, "after both starts");
      for (const [index, path] of refused.entries())
        assert.deepEqual(await IOUtils.read(path), bytes[index], path);
    }

    for (const { what, files, receipt } of PART_CASES)
      it(`F7: ${what}, ${receipt ? "with" : "without"} a receipt: stops without a question, touches nothing, and opens the same data at the next start`, async function () {
        // A store with an account would be restored from its copy without a question, and
        // one without an account after it.
        for (const linked of [true, false]) {
          const at = await place();
          await addStore(at, linked);
          if (receipt) await writeFile(at.receipt, USUAL);
          const held = await heldIn(at);
          await assertStops(at, files(at));
          assert.deepEqual(
            await begin(at).outcome(),
            RUNNING,
            "the next start",
          );
          assert.deepEqual(await heldIn(at), held);
          await stopTrackerRuntime();
        }
      });

    for (const { of, suffix, gone } of COMPANIONS)
      it(`F7: ${suffix} beside ${gone ? "a missing database" : `the ${of}`}: stops without a question, touches nothing, and opens the same data at the next start`, async function () {
        const at = await place();
        await addStore(at);
        await writeFile(at.receipt, USUAL);
        const held = await heldIn(at);
        const file = pathOf(at.store, of);
        if (gone) await IOUtils.remove(file);
        await writeFile(file + suffix, BESIDE);
        await assertStops(at, [file + suffix]);
        assert.deepEqual(
          await begin(at).outcome(),
          // The store has an account: what its copy and log hold needs no question.
          gone ? { ...RUNNING, notices: [{ kind: "recovered" }] } : RUNNING,
          "the next start",
        );
        assert.deepEqual((await heldIn(at)).state.records, held.state.records);
      });

    for (const suffix of ["-wal", "-shm", "-journal"])
      it(`F7: ${suffix} beside the copy, refused only when the new copy is placed: stops, does not replace the copy, and goes on with everything at the next start`, async function () {
        const at = await place();
        await addStore(at);
        await writeFile(at.receipt, USUAL);
        const held = await heldIn(at);
        const copy = pathOf(at.store, "copy");
        const old = await treeOf(at.root);
        const kept = new Map(
          [...old].filter(([name]) => !name.includes("/state.sqlite")),
        );
        assert.isTrue(kept.has("data/citation-tracker/previous.sqlite"));
        let allow!: () => Promise<void>;
        const refused = onceAt("before-copy-placed", async () => {
          // It comes only now and alone: SQLite would make a -shm of its own for an
          // earlier -wal, and a file that can be seen shows the start what to do.
          for (const other of ["-wal", "-shm", "-journal"])
            assert.equal(await lookAt(copy + other), "NotFoundError", other);
          await writeFile(copy + suffix, BESIDE);
          allow = await refuseLooksAt([copy + suffix]);
        });
        const outcome = await begin(at, refused).outcome();
        refused.assertDone();
        await allow();
        await assertKept(at.root, kept, "the copy, the log and the receipt");
        assert.equal(await IOUtils.readUTF8(copy + suffix), BESIDE);
        assert.equal(outcome.kind, "inert", JSON.stringify(outcome));
        assert.deepEqual(outcome.questions, []);
        assert.deepEqual(
          outcome.notices.map(({ kind }) => kind),
          ["store-stopped"],
        );
        assertNothingRuns();
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        assert.deepEqual(await heldIn(at), held);
      });

    for (const file of ["copy", "log"] as const)
      it(`F7: the ${file}, refused only after the question about a lost store: "start empty" moves no file`, async function () {
        const at = await place();
        await addStore(at, false);
        await writeFile(at.receipt, USUAL);
        const held = await heldIn(at);
        await IOUtils.remove(pathOf(at.store, "database"));
        const before = await treeOf(at.root);
        let allow!: () => Promise<void>;
        const start = begin(at, {
          answers: [
            async () => {
              allow = await refuseLooksAt([pathOf(at.store, file)]);
              return "empty";
            },
          ],
        });
        const outcome = await start.outcome();
        assert.equal(outcome.kind, "inert", JSON.stringify(outcome));
        assert.deepEqual(outcome.questions, ["missing"]);
        assert.deepEqual(
          outcome.notices.map(({ kind }) => kind),
          ["store-stopped"],
        );
        assertNothingRuns();
        await allow();
        await assertKept(at.root, before, "the refused answer");
        assert.isFalse(await exists(pathOf(at.store, "database")));
        assert.deepEqual(await begin(at, { answers: ["restore"] }).outcome(), {
          ...RUNNING,
          notices: [{ kind: "recovered" }],
          questions: ["missing"],
        });
        assert.deepEqual((await heldIn(at)).state.records, held.state.records);
      });
  });

  describe("F7: a receipt that cannot be written", function () {
    for (const { way, data, missing, folder: refusal } of UNWRITTEN_CASES)
      it(`F7: ${way}, whose local-state-v1 ${refusal}: closes the store and stays off, until the receipt can be written`, async function () {
        const at = await place();
        if (data) await addStore(at);
        const folder = missing ? PathUtils.parent(at.oldFolder)! : at.oldFolder;
        await IOUtils.makeDirectory(folder, { createAncestors: true });
        let held = data ? await heldIn(at) : undefined;
        const before = await treeOf(join(at.root, "profile"));
        const allow = await refuseCreating(folder);
        // The second start goes the way of a store without a receipt in any case.
        for (const time of ["the first start", "the second start"]) {
          const start = begin(at);
          assert.deepEqual(await start.outcome(), RECEIPT_FAILED, time);
          assert.include(start.steps, "before-receipt", time);
          assert.notInclude(start.steps, "after-receipt", time);
          assertNothingRuns();
          // Closed, its claim released, and with all that it held.
          const store = await openStore(at.store, { expectExisting: true });
          await store.close();
          held ??= await heldIn(at);
          assert.deepEqual(await heldIn(at), held, time);
        }
        await allow();
        await assertSameTree(join(at.root, "profile"), before, "no receipt");
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        await assertNewReceipt(at);
        assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, held);
      });
  });

  describe("F7: a receipt that cannot be written, after more than an opening", function () {
    /** Refuses every new file beside the receipt. */
    async function refuseReceipt(at: Place): Promise<() => Promise<void>> {
      await IOUtils.makeDirectory(at.oldFolder, { createAncestors: true });
      return refuseCreating(at.oldFolder);
    }

    for (const { how, linked, answers, questions } of RECOVERED_CASES)
      it(`F7: a store that was recovered ${how}: tells of the recovery and of the failure, and the next start opens it`, async function () {
        const at = await place();
        await addStore(at, linked);
        const held = await heldIn(at);
        await IOUtils.remove(pathOf(at.store, "database"));
        const allow = await refuseReceipt(at);
        const start = begin(at, { answers });
        const outcome = await start.outcome();
        assert.include(start.steps, "before-receipt");
        // The next start finds a whole store: what is not said now is never said.
        assert.deepEqual(
          {
            ...outcome,
            notices: [...outcome.notices].sort((one, other) =>
              one.kind.localeCompare(other.kind),
            ),
          },
          {
            ...RECEIPT_FAILED,
            notices: [{ kind: "recovered" }, ...RECEIPT_FAILED.notices],
            questions,
          },
        );
        assertNothingRuns();
        assert.isFalse(await exists(at.receipt));
        await allow();
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        await assertNewReceipt(at);
        assert.deepEqual((await heldIn(at)).state.records, held.state.records);
      });

    for (const { what, fails, closed } of CLOSING_CASES)
      it(`F7: ${what} to close too: ${closed ? "the store is closed, and the next start in the same Zotero opens it" : "the store may be open, and no other start in the same Zotero gets it"}`, async function () {
        const at = await place();
        await addStore(at);
        const held = await heldIn(at);
        const allow = await refuseReceipt(at);
        const closing = closingFails(fails);
        try {
          const refused = onceAt("before-receipt", async () => {
            assert.isAbove(closing.open(), 0, "the store is open");
            closing.refuse();
          });
          assert.deepEqual(await begin(at, refused).outcome(), RECEIPT_FAILED);
          refused.assertDone();
          closing.allow();
          await allow();
          assert.deepEqual(closing.failed(), [...fails], "failed to close");
          assert.equal(closing.open() === 0, closed, "the native connections");
          assertNothingRuns();
          const next = await begin(at).outcome();
          if (closed) {
            assert.deepEqual(next, RUNNING, "the next start");
            await assertNewReceipt(at);
            assert.deepEqual(await heldIn(at), held);
            await stopTrackerRuntime();
          } else {
            assert.deepEqual(next, inert("already-open"), "the next start");
            assert.isFalse(await exists(at.receipt));
          }
        } finally {
          await closing.end();
        }
      });
  });

  describe("F7: a start that opens no store, and its connection to the database", function () {
    /** A start of `how`, with a store that was there. */
    async function unopened(how: string) {
      const { make, at: failing, answers, first } = UNOPENED[how];
      const at = await place();
      await addStore(at);
      await writeFile(at.receipt, USUAL);
      const held = await heldIn(at);
      await make(at);
      const run = () =>
        begin(at, {
          answers,
          onStep: async (step) => {
            if (step === failing) throw new Error("A failure of the test");
          },
        }).outcome();
      return { at, held, run, first };
    }

    for (const [how] of UNOPENED_CASES)
      it(`F7: ${how}, and the native connection fails to close: the database may be open, and no other start in the same Zotero gets it`, async function () {
        const { at, run, first } = await unopened(how);
        const database = pathOf(at.store, "database");
        const closing = closingFails(["native"]);
        try {
          closing.refuse(database);
          const outcome = await run();
          closing.allow();
          assert.equal(outcome.kind, "inert", JSON.stringify(outcome));
          assert.deepEqual(outcome.questions, first.questions);
          assert.deepEqual(closing.failed(), ["native"]);
          assert.isAbove(closing.open(database), 0, "it is open");
          assertNothingRuns();
          assert.deepEqual(
            await begin(at).outcome(),
            inert("already-open"),
            "the next start",
          );
        } finally {
          await closing.end();
        }
      });

    for (const [how] of FAILED_CASES)
      it(`F7: ${how}, and every connection closes: the next start in the same Zotero opens the store`, async function () {
        const { at, held, run, first } = await unopened(how);
        const closing = closingFails([]);
        try {
          assert.deepEqual(await run(), first);
          assert.equal(closing.open(), 0, "nothing is open");
          assertNothingRuns();
          assert.deepEqual(await begin(at).outcome(), RUNNING);
          assert.deepEqual(
            (await heldIn(at)).state.records,
            held.state.records,
          );
          await stopTrackerRuntime();
        } finally {
          await closing.end();
        }
      });
  });

  describe("F9: a shutdown while the start waits", function () {
    for (const [way, step] of CASES)
      it(`F9: ${way}, at ${step}: ends without a word, and the next start has the store`, async function () {
        const { make, data } = WAYS[way];
        const at = await make();
        const held = data ? await heldIn(at) : undefined;
        const old = await treeOf(at.oldFolder);
        const start = await stoppedAt(at, step);
        assert.deepEqual(await start.outcome(), inert("stopping"));
        assertNothingRuns();
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        if (held) assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, await heldIn(at));
        await assertKept(at.oldFolder, old, "the shutdown and the next starts");
      });

    /** Stops the plugin while a start is held at `step`; the stop waits for it. */
    async function stoppedAt(at: Place, step: Step): Promise<Start> {
      const hold = holdAt(step);
      const start = begin(at, hold);
      let stopped = false;
      let stopping: Promise<void> | undefined;
      try {
        await hold.reached(start);
        stopping = stopTrackerRuntime().then(() => {
          stopped = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.isFalse(stopped, "the stop waits for the start");
      } finally {
        hold.release();
      }
      await stopping;
      return start;
    }

    it("F9: old data, at before-look: ends without a word, and the next start says it", async function () {
      const at = await place();
      await addOldFiles(at);
      const before = await treeOf(at.root);
      const start = await stoppedAt(at, "before-look");
      assert.deepEqual(await start.outcome(), inert("stopping"));
      await assertSameTree(at.root, before, "the shutdown");
      assert.deepEqual(await begin(at).outcome(), OLD_DATA);
    });

    it("F9: at the question about a lost store: ends as closed, and the next start asks again", async function () {
      const at = await place();
      await writeFile(at.receipt, USUAL);
      let asked!: () => void;
      const question = new Promise<void>((resolve) => (asked = resolve));
      const start = begin(at, {
        answers: [
          () => {
            asked();
            return new Promise(() => undefined);
          },
        ],
      });
      await Promise.race([question, start.result]);
      assert.deepEqual(start.questions, ["missing"]);
      await stopTrackerRuntime();
      assert.deepEqual(await start.outcome(), {
        ...inert("stopping"),
        questions: ["missing"],
      });
      assert.isFalse(await exists(pathOf(at.store, "database")));
      assert.deepEqual(await begin(at).outcome(), cancelled());
    });
  });

  describe("the start of production", function () {
    let production: ReturnType<typeof productionRuntimeEnvironment>;

    beforeEach(function () {
      production = productionRuntimeEnvironment();
    });

    afterEach(function () {
      production.dispose();
    });

    // The versions up to 0.21.0 have their files in the profile and not in the data
    // folder, and so have the receipts of 0.22.0 to 0.25.0. Looked for anywhere else, both
    // are missing on every computer that has them. The names that the folders had until
    // 0.25.0 are in folderNames.test.ts.
    it("looks for the old files and the receipt in the profile, and for the store in the data folder", function () {
      const { firstStart, store } =
        production.environment as unknown as Partial<FirstStartEnvironment>;
      assert.isOk(firstStart, "production says where the start looks");
      const oldFolder = join(
        PathUtils.profileDir,
        "zotero-craft",
        "local-state-v1",
      );
      assert.equal(firstStart!.oldFolder, oldFolder);
      assert.equal(firstStart!.receipt, join(oldFolder, "imported.json"));
      assert.isUndefined(firstStart!.step, "tests only");
      assert.closeTo(firstStart!.now(), Date.now(), 60_000);
      assert.equal(
        store!.directory,
        join(Zotero.DataDirectory.dir, "zotero-craft"),
      );
    });

    it("says the agreed message about old data in a window, word for word", function () {
      const { notify } =
        production.environment as unknown as FirstStartEnvironment;
      notify({ kind: "old-data" });
      // The other language is in scripts/test-startup-shutdown.mjs.
      assert.equal(Zotero.locale, "en-US");
      assert.deepEqual(prompts.alerts.splice(0), [
        "Install version 0.25.0 of Zotero Citation Tracker if you need your earlier data: this computer still has data of version 0.21.0 or older, and 0.25.0 is the last version that can take it over. Incomplete data may not be usable. Until then the plugin stays off. Your data was not changed.",
      ]);
    });
  });
});
