import { SupabaseSyncClient } from "../../src/modules/supabaseSyncClient";
import {
  restoreHostedSyncSession,
  stopHostedSyncSessionRuntime,
} from "../../src/modules/supabaseRuntime";
import { contentOf, PAPER_A, damagePages } from "../trackerStoreFixtures";
import { KeptPrefs } from "../settingsPage";
import {
  addLogins,
  loginsOf,
  removeLogins,
  sorted,
  type Login,
} from "../logins";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";

/**
 * How the plugin starts (doc/design/ONE_STATE_DESIGN.md): an empty store never stands where
 * the user's data belong. The numbers F1 to F9 are those of the points that the tests were
 * ordered by.
 *
 * Files, stores, preferences and refusals are real. The one seam is `firstStart.step`, which
 * says where a start stands: a kill is a copy of all files at that moment, because a process
 * cannot be killed in a test.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import { PAPER_FILES } from "../../src/modules/paperData/contract";
import { openPaperStore } from "../../src/modules/paperData/openPaperStore";
import {
  persistCitationResultCacheWrites,
  readCitationResultCache,
} from "../../src/modules/citationResultCache";
import { createCitationResultCacheEntry } from "../../src/modules/citationResultCacheData";
import {
  productionRuntimeEnvironment,
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import {
  activeTrackerRuntime,
  subscribeTrackerAvailability,
} from "../../src/modules/trackerStoreAccess";
import { pluginInstance } from "../pluginInstance";
import { DATASET, uuid } from "../paperDataFixtures";
import {
  assertSame,
  assertUnchanged,
  COLLECTION_B,
  damageLine,
  filesOf,
  normalized,
  openStore,
  pathOf,
  UUID,
  withConnection,
  writeFiles,
} from "../trackerStoreFixtures";
import {
  addOldFiles,
  addStore,
  answerPrompts,
  assertKept,
  assertNewReceipt,
  assertOldStays,
  assertSameTree,
  begin,
  change,
  closingFails,
  endAll,
  FAILED,
  fileAt,
  heldIn,
  holdAt,
  inert,
  killedNow,
  LOOK_FAILED,
  lookAt,
  makeLink,
  OLD_FILES,
  oldOf,
  onceAt,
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
  Start,
  treeOf,
  userPreferences,
  writeFile,
  type Outcome,
  type Place,
  type Step,
} from "./firstStartFixtures";
import type { FirstStartStep } from "../../src/modules/trackerStore/runtimeContract";
import type { Prompts } from "./prompts";
import { published } from "./publishedStore";

const join = PathUtils.join;
const exists = (path: string) => IOUtils.exists(path);
const importing = (at: Place) => `${at.store.directory}.importing`;

const parent = (path: string) => PathUtils.parent(path)!;

const record = {
  format: "zotero-craft-store",
  version: 1,
  openedAt: "2026-12-29T10:20:30.000Z",
};
const text = (value: object) => JSON.stringify(value) + "\n";
const USUAL = text(record);
const DAMAGED_RECEIPTS: Record<string, string> = {
  "that is empty": "",
  "that is cut": USUAL.slice(0, 40),
  "that is no JSON": "\0\0\0\0",
  "of a later version": text({ ...record, version: 2 }),
};

/** The set on `Zotero` in which 0.26.0 claims each store that it has open. An update runs in
 * the Zotero in which 0.26.0 ran, and a connection that did not close keeps its claim there.
 * So the name of the set, and the key below, are written out here and not taken from `src`. */
function claimsOf0260(): Set<string> {
  const all = Zotero as unknown as { zoteroCraftStoreClaims?: Set<string> };
  return (all.zoteroCraftStoreClaims ??= new Set());
}
const keyOf0260 = (directory: string): string =>
  Zotero.isWin ? directory.replaceAll("\\", "/").toLowerCase() : directory;

/** The store that the published 0.26.0 left, with its receipt in `local-state-v1`. */
async function placeOf0260(together = false): Promise<Place> {
  const at = await place(undefined, together);
  const { files, expected } = await published();
  await writeFiles(at.store.directory, files);
  await addOldReceipt(at);
  at.store.time = expected.time + 60_000;
  return at;
}
const addOldReceipt = (at: Place) =>
  writeFile(join(at.oldFolder, "imported.json"), OLD_FILES["imported.json"]);

/** Every folder of the plugin is lost: one where the profile is the data folder too. */
async function loseFolders(at: Place): Promise<void> {
  for (const folder of new Set([at.store.directory, parent(at.oldFolder)])) {
    await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
    assert.equal(await lookAt(folder), "NotFoundError");
  }
}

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

/** The receipt as it is now, for `assertKept`. */
async function receiptOf(
  at: Place,
): Promise<Awaited<ReturnType<typeof treeOf>>> {
  const name = PathUtils.filename(at.receipt);
  return new Map([[name, (await treeOf(parent(at.receipt))).get(name)!]]);
}

/** Computers without a trace of the plugin. */
const NEW: Record<
  string,
  { together?: boolean; make(at: Place): Promise<void> }
> = {
  "without any folder of the plugin": {
    make: async (at) => {
      assert.isFalse(await exists(PathUtils.parent(at.oldFolder)!));
      assert.isFalse(await exists(at.store.directory));
    },
  },
  "with an empty local-state-v1, which is no trace": {
    make: (at) =>
      IOUtils.makeDirectory(at.oldFolder, { createAncestors: true }),
  },
  "whose data folder of Zotero is its profile": {
    together: true,
    make: async (at) =>
      assert.equal(at.store.directory, PathUtils.parent(at.oldFolder)),
  },
};

/** The three ways to a store. The one without a receipt has what an update from 0.26.0 finds. */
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
  },
};

/** What can lie in `local-state-v1`: each says by itself that a store or the data of a
 * version before 0.22.0 were here, and none is the receipt of now. */
const TRACES: Record<string, (at: Place) => Promise<void>> = {
  ...Object.fromEntries(
    Object.entries(OLD_FILES).map(([name, content]) => [
      name.replace(/\b[0-9a-f-]{36,64}\b/, "<id>"),
      (at: Place) => writeFile(join(at.oldFolder, ...name.split("/")), content),
    ]),
  ),
  "a part of the receipt of 0.26.0 under another name": (at) =>
    writeFile(
      join(
        at.oldFolder,
        "imported.json.11111111-1111-4111-8111-111111111111.tmp",
      ),
      OLD_FILES["imported.json"].slice(0, 60),
    ),
  "an empty file that nobody knows": (at) =>
    writeFile(join(at.oldFolder, "unknown.txt"), ""),
  "an empty folder": (at) =>
    IOUtils.makeDirectory(join(at.oldFolder, "generations"), {
      createAncestors: true,
    }),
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

// Without a look at the errors each of them is a new installation.
const REFUSED: Record<string, Refused> = {
  "for the receipt, and the store is there": {
    make: async (at) => {
      await addStore(at);
      await writeFile(at.receipt, USUAL);
    },
    earlier: () => [],
    refuse: (at) => refuseLooking(parent(at.receipt), at.receipt),
    then: RUNNING,
  },
  "for the receipt, and the store is gone": {
    make: (at) => writeFile(at.receipt, USUAL),
    earlier: () => [],
    refuse: (at) => refuseLooksAt([at.receipt]),
    then: cancelled(),
  },
  "for the store's folder, which has data and no receipt": {
    make: (at) => addStore(at),
    earlier: (at) => [at.receipt],
    refuse: (at) =>
      refuseLooking(parent(at.store.directory), at.store.directory),
    then: RUNNING,
  },
  "for the list of the files in the shared directory": {
    make: (at) => IOUtils.makeDirectory(at.store.directory),
    earlier: (at) => [at.receipt],
    refuse: (at) => refuseListing(at.store.directory),
    then: RUNNING,
  },
  "for the list of the files in local-state-v1": {
    make: addOldFiles,
    earlier: (at) => [at.receipt, at.store.directory],
    refuse: (at) => refuseListing(at.oldFolder),
    then: cancelled(),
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
  "with nothing in it, beside all that old versions left": (at) =>
    AROUND["all that old versions left"](at),
  "with nothing but a file that nobody knows": (at) =>
    writeFile(join(at.store.directory, "papers.sqlite.notes"), "unknown"),
  "with nothing but the tracker set-aside directory": (at) =>
    IOUtils.makeDirectory(pathOf(at.store, "aside")),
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
  "as this version writes it": USUAL,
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
const DAMAGED_CASES = Object.entries(DAMAGED_RECEIPTS);
const LOST_CASES = [false, true].flatMap((together) => [
  {
    from: "a new installation",
    make: (one: boolean) => place(undefined, one),
    together,
  },
  { from: "an update from 0.26.0", make: placeOf0260, together },
]);
const AROUND_CASES = Object.entries(AROUND);
const TRACE_CASES = Object.entries(TRACES);
const HOOKS_CASES = Object.entries({
  "at the places of production": productionPlace,
  "where the profile is the data folder too": () => place(undefined, true),
});
const REFUSED_CASES = Object.entries(REFUSED);
const PART_CASES = Object.entries(PARTS).flatMap(([what, files]) => [
  { what, files, receipt: true },
  { what, files, receipt: false },
]);
const EMPTY_FOLDER_CASES = Object.entries(EMPTY_FOLDERS);
const UNWRITTEN_CASES = [
  { way: "a new installation", data: false },
  { way: "a store without a receipt", data: true },
];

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

describe("the start", function () {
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
    for (const papersFirst of [true, false])
      it(`F1: the shared directory works with the ${papersFirst ? "paper" : "tracker"} store opening first`, async function () {
        const at = await place();
        const startPapers = () =>
          openPaperStore({
            directory: at.store.directory,
            now: () => at.time,
            randomId: uuid,
          });
        const startTracker = async () => {
          assert.deepEqual(await begin(at).outcome(), RUNNING);
          await assertNewReceipt(at);
        };
        if (!papersFirst) await startTracker();
        const papers = await startPapers();
        try {
          await papers.saveDataset(null, DATASET);
          if (papersFirst) await startTracker();
          assert.lengthOf(await papers.datasets(), 1);
          assert.isTrue(await exists(pathOf(at.store, "database")));
        } finally {
          await papers.close();
        }
      });

    for (const [how, { together, make }] of NEW_CASES)
      it(`F1: opens a store ${how}, writes a whole receipt, and finds the same store with what was written in between`, async function () {
        const at = await place(undefined, together);
        await make(at);
        const old = await oldOf(at);
        const first = begin(at);
        assert.deepEqual(await first.outcome(), RUNNING);
        const [id] = first.deviceIds;
        assert.match(id, UUID);
        assert.equal(await IOUtils.readUTF8(at.store.deviceMarker), id);
        assert.isTrue(await exists(pathOf(at.store, "database")));
        await assertNewReceipt(at);
        assert.deepEqual(
          (await IOUtils.getChildren(parent(at.receipt)))
            .map(PathUtils.filename)
            .filter((name) => name.startsWith("zotero-craft-store")),
          ["zotero-craft-store.json"],
          "no part of the receipt is left",
        );
        const empty = await heldIn(at);
        await change(at, await first.runtime());
        const held = await heldIn(at);
        assert.equal(held.id, empty.id);
        assert.lengthOf(held.state.records.relationships ?? [], 2);
        // As after a quit, and as after a kill in the middle of the work.
        const killed = await killedNow(at);
        await stopTrackerRuntime();
        const receipt = await receiptOf(at);
        await assertRunsAgain(at, held);
        await assertKept(parent(at.receipt), receipt, "the receipt stays");
        await assertOldStays(at, old, "both starts");
        await assertRunsAgain(killed, held);
        const next = begin(at);
        assert.deepEqual(await next.outcome(), RUNNING);
        assert.deepEqual(next.deviceIds, [id], "the same computer");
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
        ["look-failed", "receipt-failed"],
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

    for (const step of ["before-look", "before-open"] as const)
      it(`F1: does not open a store that a load of 0.26.0 still claims, seen at ${step}, changes no file, and opens it when the claim is given back`, async function () {
        const at = await placeOf0260();
        const before = await treeOf(at.root);
        const claims = claimsOf0260();
        const key = keyOf0260(at.store.directory);
        try {
          const claimed = onceAt(step, async () => claims.add(key));
          const start = begin(at, claimed);
          assert.deepEqual(await start.outcome(), inert("already-open"));
          claimed.assertDone();
          assertNothingRuns();
          await assertSameTree(at.root, before, "the first start");
          assert.deepEqual(
            await begin(at).outcome(),
            inert("already-open"),
            "the second start",
          );
          assertNothingRuns();
          await assertSameTree(at.root, before, "the second start");
          assert.isTrue(claims.has(key), "the claim is the other's");
        } finally {
          claims.delete(key);
        }
        const start = begin(at);
        assert.deepEqual(await start.outcome(), RUNNING);
        const { expected } = await published();
        assert.deepEqual(
          (await (await start.runtime()).outbox(1_000_000)).map(
            ({ operationId }) => operationId,
          ),
          expected.waiting.map(({ operationId }) => operationId),
        );
      });

    it("F1: claims an open store where a load of 0.26.0 looks, until it is closed", async function () {
      const at = await placeOf0260();
      const key = keyOf0260(at.store.directory);
      assert.isFalse(claimsOf0260().has(key));
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      assert.isTrue(claimsOf0260().has(key), "while it is open");
      await stopTrackerRuntime();
      assert.isFalse(claimsOf0260().has(key), "when it is closed");
    });
  });

  /**
   * A store was here, but no whole one is: the start asks, also when a first opening was
   * killed there. Closing the question changes nothing, the next start asks the same, and
   * only the answer gives an empty store.
   */
  async function assertAsks(
    at: Place,
    problem: "missing" | "incomplete-log",
  ): Promise<void> {
    const before = await treeOf(at.root);
    const folder = at.store.directory
      .slice(at.root.length + 1)
      .replaceAll("\\", "/");
    for (const time of ["the first start", "the second start"]) {
      assert.deepEqual(await begin(at).outcome(), cancelled(problem), time);
      assertNothingRuns();
      // Before the question the opening may make the store's folder, with nothing in it.
      if (await exists(at.store.directory))
        before.set(folder, before.get(folder) ?? "folder");
      await assertSameTree(at.root, before, time);
    }
    await assertStartsEmpty(at, problem);
  }

  /** The user answers the next question with an empty start, and is not asked again. */
  async function assertStartsEmpty(
    at: Place,
    problem: "missing" | "incomplete-log" = "missing",
  ): Promise<void> {
    const receipt = (await exists(at.receipt)) && (await receiptOf(at));
    const old = await oldOf(at);
    assert.deepEqual(await begin(at, { answers: ["empty"] }).outcome(), {
      ...RUNNING,
      questions: [problem],
    });
    if (receipt)
      await assertKept(parent(at.receipt), receipt, "the receipt stays");
    else await assertNewReceipt(at);
    const held = await heldIn(at);
    assert.deepEqual(held.state.records, {}, "empty, as the user said");
    await assertRunsAgain(at, held);
    await assertOldStays(at, old, "the empty start");
  }

  /** Two starts through the real `hooks.ts`: each asks, and nothing is started or written
   * when the user closes the question. */
  async function assertAsksThroughHooks(at: Place): Promise<void> {
    const hooks = await import("../../src/hooks");
    // All steps of the clean-up run, as in the first start after an old version.
    Zotero.Prefs.clear(`${config.prefsPrefix}.runtimeCleanupVersion`, true);
    const obsolete = `${config.prefsPrefix}.centerRecentPapers`;
    Zotero.Prefs.set(obsolete, "[]", true);
    const old = await oldOf(at);
    const receipt =
      (await exists(at.receipt)) && (await IOUtils.readUTF8(at.receipt));
    const instance = pluginInstance()!;
    const data = { ...instance.data, alive: true, initialized: false };
    globals.addon = { ...instance, data };
    for (const time of ["the first start", "the second start"]) {
      const start = new Start(at);
      // A start that goes on where it must not can also fail later on.
      const failure = await hooks.startRuntime(start.environment).then(
        () => undefined,
        (error: unknown) => String(error),
      );
      assert.isFalse(
        Services.prefs.prefHasUserValue(obsolete),
        "the clean-up ran",
      );
      assert.deepEqual(start.questions, ["missing"], time);
      assert.isUndefined(failure, time);
      assert.deepEqual(start.notices, [], time);
      assert.deepEqual(prompts.alerts, [], time);
      assert.deepEqual(start.synchronized, [], time);
      assert.notInclude(start.steps, "before-receipt", time);
      assertNothingRuns();
      assert.isFalse(data.initialized, "nothing else was started");
      await assertOldStays(at, old, time);
      assert.equal(
        (await exists(at.receipt)) && (await IOUtils.readUTF8(at.receipt)),
        receipt,
        `${time}: the receipt`,
      );
      // `local-state-v1` lies in the same folder where the profile is the data folder too.
      assert.deepEqual(
        [...(await treeOf(at.store.directory)).keys()].filter(
          (name) => !name.startsWith("local-state-v1"),
        ),
        [],
        `${time}: no store`,
      );
    }
  }

  describe("F2: killed on the way", function () {
    for (const [way, step, then] of KILLS)
      it(`F2: ${way}, killed at ${step}: the next start ${then}`, async function () {
        const { make, data } = WAYS[way];
        const at = await make();
        const held = data ? await heldIn(at) : undefined;
        const old = await oldOf(at);
        let shot!: Place;
        const kill = onceAt(step, async () => {
          shot = await killedNow(at);
        });
        await begin(at, kill).result;
        kill.assertDone();
        await stopTrackerRuntime();
        await assertOldStays(at, old, "the start that was killed");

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
        await assertOldStays(shot, old, "the next starts");
      });

    it("F2: starts without a question after a first start left only the shared directory", async function () {
      const at = await place();
      await IOUtils.makeDirectory(at.store.directory);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await assertNewReceipt(at);
    });

    it("F2: starts without a question with only paper SQLite sidecars and an unfinished paper database in the shared directory", async function () {
      const at = await place();
      const paperFiles = [
        `${PAPER_FILES.database}-wal`,
        `${PAPER_FILES.database}-shm`,
        `${PAPER_FILES.database}.${uuid()}.new`,
      ];
      for (const name of paperFiles)
        await writeFile(join(at.store.directory, name), "paper store");
      const before = await treeOf(at.store.directory);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await assertNewReceipt(at);
      await assertKept(at.store.directory, before, "the paper store files");
      assert.equal(
        await IOUtils.readUTF8(join(at.store.directory, paperFiles[1])),
        "paper store",
        "the shared memory file stays too",
      );
    });

    // The writing of the receipt itself cannot be cut in a test; these are what it leaves.
    it("F2: killed in the writing of the receipt, with a part of it under another name: the next start writes a whole one", async function () {
      const at = await place();
      await addStore(at);
      const held = await heldIn(at);
      await writeFile(`${at.receipt}.tmp`, USUAL.slice(0, 40));
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await assertNewReceipt(at);
      assert.deepEqual(await heldIn(at), held);
      const receipt = await receiptOf(at);
      await assertRunsAgain(at, held);
      await assertKept(parent(at.receipt), receipt, "the next start");
    });

    it("F2: with a part of a receipt in its place: the next start opens the store and leaves the part as it is", async function () {
      const at = await place();
      await addStore(at);
      const held = await heldIn(at);
      await writeFile(at.receipt, USUAL.slice(0, 40));
      const before = await treeOf(parent(at.receipt));
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      assert.deepEqual(await heldIn(at), held);
      await assertRunsAgain(at, held);
      await assertSameTree(parent(at.receipt), before, "the part");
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

  it("0.27 profile: the receipt, writer, account, records, queue and protected logins agree after reopening", async function () {
    this.timeout(30000);
    const root = PathUtils.join(
      (Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile).parent!.parent!
        .parent!.path,
      "test",
      "fixtures",
      "store-0.27.0",
    );
    const json = PathUtils.join(root, "expected.json");
    assert.isTrue(
      await IOUtils.exists(json),
      "Freeze test/fixtures/store-0.27.0 with make-store-0.27.0 on v0.27.0 and Zotero 10 before running this upgrade.",
    );
    const expected = JSON.parse(await IOUtils.readUTF8(json)) as {
      files: string[];
      tables: Awaited<ReturnType<typeof contentOf>>;
      meta: Record<string, string>;
      decisions: [string, string, boolean][];
      queue: Record<string, unknown>[];

      prefs: Record<string, string>;
      logins: [Login, Login];
    };
    const at = await place();
    for (const name of expected.files) {
      assert.isFalse(
        name
          .split("/")
          .some(
            (part) =>
              !part || part === "." || part === ".." || /[\\:]/.test(part),
          ),
        "fixture paths are relative",
      );
      const parts = name.split("/");
      const destination = join(at.root, ...parts);
      await IOUtils.makeDirectory(parent(destination), {
        createAncestors: true,
        ignoreExisting: true,
      });
      await IOUtils.copy(join(root, ...parts), destination);
    }
    const marker = await IOUtils.readUTF8(at.store.deviceMarker);
    assert.match(marker, UUID);
    const receipt = await receiptOf(at);
    assert.equal(receipt.size, 1);
    assert.isDefined([...receipt.values()][0], "0.27 wrote the receipt");
    const [alex, sync] = expected.logins;
    const changed = {
      ...at,
      store: {
        ...at.store,
        directory: join((await place()).root, "elsewhere", "zotero-craft"),
      },
    };
    await IOUtils.makeDirectory(parent(changed.store.directory));
    for (let run = 0; run < 2; run++) {
      assert.deepEqual(await begin(changed).outcome(), cancelled());
      assert.isFalse(await exists(pathOf(changed.store, "database")));
      await assertKept(
        parent(changed.receipt),
        receipt,
        "receipt after cancellation",
      );
    }
    assert.deepEqual(
      await contentOf(await filesOf(at.store.directory)),
      expected.tables,
      "before candidate startup",
    );
    for (const what of ["missing", "damaged"]) {
      const sibling = await place(await treeOf(at.root));
      if (what === "missing")
        await IOUtils.remove(sibling.store.directory, { recursive: true });
      else {
        // A linked store and a good copy would recover automatically.
        for (const name of ["database", "copy"] as const)
          await damagePages(pathOf(sibling.store, name));
      }
      const frozen = await treeOf(sibling.root);
      for (let run = 0; run < 2; run++) {
        const outcome = await begin(sibling).outcome();
        assert.deepEqual(outcome, cancelled(what));
        await assertKept(sibling.root, frozen, what);
      }
    }
    const sites = [alex[0], sync[0]];
    assert.deepEqual(await loginsOf(...sites), []);
    const settings = new KeptPrefs(expected.prefs);
    const http = Zotero.HTTP.request;
    Zotero.HTTP.request = (async () => {
      throw new Error("offline upgrade fixture");
    }) as typeof http;
    const client = SupabaseSyncClient.prototype;
    const refresh = client.refreshSession;
    const used: string[] = [];
    client.refreshSession = async (token) => {
      used.push(token);
      return {
        accessToken: "fixture-access",
        refreshToken: "fixture-next",
        userId: JSON.parse(expected.meta.account).id,
        expiresAt: 4000000000,
      };
    };
    try {
      await addLogins(alex, sync);
      for (let run = 0; run < 2; run++) {
        const next = begin(at);
        assert.deepEqual(await next.outcome(), RUNNING);
        const live = await next.runtime();
        assert.deepEqual(
          next.deviceIds,
          [marker],
          "startup used the frozen writer",
        );
        assert.deepEqual(
          await live.account(),
          JSON.parse(expected.meta.account),
        );
        assert.equal(await live.cursor(), JSON.parse(expected.meta.cursor));
        assert.deepEqual(
          JSON.parse(JSON.stringify(await live.outbox(1000000))),
          expected.queue,
        );
        const cards = await live.citations(PAPER_A);
        if (cards.kind !== "value") throw new Error(cards.kind);
        assert.deepEqual(
          cards.value.map((c) => [c.work, c.firstSeen, !c.unread]).sort(),
          expected.decisions,
        );
        assert.deepEqual(cards.value.map((c) => [c.work, c.setAside]).sort(), [
          ["W1", null],
          ["W2", "saved"],
          ["W3", null],
        ]);
        await stopTrackerRuntime();
        assert.deepEqual(
          await contentOf(await filesOf(at.store.directory)),
          expected.tables,
        );
        assert.equal(await IOUtils.readUTF8(at.store.deviceMarker), marker);
        await assertKept(parent(at.receipt), receipt, "0.27 receipt");
      }
      assert.equal(settings.get("centerWindowSize"), "80");
      const { openingSize, centerWindowGeometry } =
        await import("../../src/modules/featureWindowGeometry");
      const screen = Zotero.getMainWindow().screen;
      const effective = centerWindowGeometry();
      assert.deepEqual(effective, openingSize("80", "", screen));
      assert.notDeepEqual(effective, openingSize("automatic", "", screen));
      assert.equal(settings.get("supabaseEmail"), sync[2]);
      assert.equal(settings.get("supabaseProjectUrl"), sync[0]);
      assert.equal(
        settings.get("supabasePublishableKey"),
        "sb_publishable_fixture_upgrade",
      );
      assert.equal(await new ZoteroOpenAlexCredentialStore().load(), alex[3]);
      assert.equal(
        await new ZoteroSupabaseRefreshTokenStore().load(sync[0], sync[2]),
        sync[3],
      );
      assert.deepEqual(await loginsOf(...sites), sorted([alex, sync]));
      assert.isTrue(await restoreHostedSyncSession());
      assert.deepEqual(used, [sync[3]]);
      assert.deepEqual(
        await loginsOf(...sites),
        sorted([alex, [sync[0], sync[1], sync[2], "fixture-next"]]),
      );
    } finally {
      client.refreshSession = refresh;
      Zotero.HTTP.request = http;
      await stopHostedSyncSessionRuntime();
      settings.restore();
      await removeLogins(...sites);
    }
  });

  describe("F3: receipt and store", function () {
    for (const [what, content] of RECEIPT_CASES)
      it(`F3: opens the store beside a receipt ${what}, and writes nothing beside it`, async function () {
        const at = await place();
        await addStore(at);
        await addOldFiles(at);
        await writeFile(at.receipt, content);
        const held = await heldIn(at);
        const profile = parent(at.receipt);
        const before = await treeOf(profile);
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        assert.deepEqual(await heldIn(at), held);
        await assertSameTree(profile, before, "the first start");
        await assertRunsAgain(at, held);
        await assertSameTree(profile, before, "the second start");
      });

    it("F3: opens the store that the published 0.26.0 left, with its account and every waiting change under its own number, and gives the next change a writer of its own", async function () {
      const at = await placeOf0260();
      const { expected } = await published();
      const old = await oldOf(at);
      const start = begin(at);
      assert.deepEqual(await start.outcome(), RUNNING);
      await assertNewReceipt(at);
      const runtime = await start.runtime();
      assert.deepEqual(await runtime.account(), expected.account);
      assert.equal(await runtime.cursor(), String(expected.revision));
      const waiting = async () =>
        (await runtime.outbox(1_000_000)).map(({ operationId, batch }) => ({
          operationId,
          batch,
        }));
      assert.deepEqual(await waiting(), expected.waiting);
      assertSame(
        (await heldIn(at)).state.records,
        normalized(expected.records),
        "every row with its stamps",
      );

      await runtime.write({
        collections: [{ path: COLLECTION_B, monitored: true }],
      });
      const later = await waiting();
      assert.deepEqual(later.slice(0, -1), expected.waiting);
      const [row] = later.at(-1)!.batch!.collections!;
      assert.equal(row.path, COLLECTION_B);
      const { writer } = row.monitored!.stamp;
      assert.match(writer, UUID);
      assert.notInclude(JSON.stringify(expected), writer);
      await assertRunsAgain(at, await heldIn(at));
      await assertOldStays(at, old, "the update");
    });

    it("F3: opens the store beside a receipt that cannot be read", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(at.receipt, USUAL);
      const held = await heldIn(at);
      const before = await treeOf(parent(at.receipt));
      const allow = await refuseReading(at.receipt);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await allow();
      assert.deepEqual(await heldIn(at), held);
      await assertSameTree(parent(at.receipt), before, "the receipt");
    });

    it("F3: opens the store with a folder in the place of the receipt, and leaves it there", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(join(at.receipt, "something"), "else");
      const held = await heldIn(at);
      const before = await treeOf(parent(at.receipt));
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      assert.deepEqual(await heldIn(at), held);
      await assertSameTree(parent(at.receipt), before, "the folder");
    });
  });

  describe("F4: a receipt, and the store is gone", function () {
    it("F4: a receipt still requires recovery when only the paper store is present", async function () {
      const at = await place();
      await writeFile(at.receipt, USUAL);
      await writeFile(join(at.store.directory, PAPER_FILES.database), "papers");
      await assertAsks(at, "missing");
    });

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
        const before = await treeOf(parent(at.receipt));
        const files = await filesOf(at.store.directory);
        for (const time of ["first", "second"]) {
          const start = begin(at);
          assert.deepEqual(await start.outcome(), cancelled(), time);
          assertNothingRuns();
          await assertUnchanged(at.store.directory, files);
          await assertSameTree(parent(at.receipt), before, time);
        }
      });

    // The receipt is what the program itself wrote, and all that is left of the plugin.
    for (const { from, make, together } of LOST_CASES)
      it(`F4: every folder of the plugin is gone after ${from}, ${together ? "where the profile is the data folder too" : "with a data folder of its own"}: asks at each start, and starts an empty one only by the answer, at the first question too`, async function () {
        for (const assertAnswered of [assertAsks, assertStartsEmpty]) {
          const at = await make(together);
          const old = await oldOf(at);
          assert.deepEqual(await begin(at).outcome(), RUNNING, "it was in use");
          await stopTrackerRuntime();
          await assertOldStays(at, old, "the start before the loss");
          at.time += 3_600_000;
          await loseFolders(at);
          await assertAnswered(at, "missing");
        }
      });

    for (const [what, receipt] of DAMAGED_CASES)
      it(`F4: a receipt ${what} is all that is left: asks at each start`, async function () {
        const at = await place();
        await writeFile(at.receipt, receipt);
        for (const time of ["first", "second"]) {
          assert.deepEqual(await begin(at).outcome(), cancelled(), time);
          assertNothingRuns();
        }
      });

    it("F4: in a data folder that is the profile too: asks at each start, and restores only when the user says so", async function () {
      const at = await place(undefined, true);
      await addStore(at, false);
      await writeFile(at.receipt, USUAL);
      const { records } = (await heldIn(at)).state;
      await IOUtils.remove(pathOf(at.store, "database"));
      const before = await treeOf(at.root);
      for (const time of ["first", "second"]) {
        assert.deepEqual(await begin(at).outcome(), cancelled(), time);
        await assertSameTree(at.root, before, time);
      }
      assert.deepEqual(await begin(at, { answers: ["restore"] }).outcome(), {
        ...RUNNING,
        notices: [{ kind: "recovered" }],
        questions: ["missing"],
      });
      const held = await heldIn(at);
      assert.deepEqual(held.state.records, records);
      await assertRunsAgain(at, held);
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
        const before = await treeOf(parent(at.receipt));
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
        await assertSameTree(parent(at.receipt), before, answer);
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
        const old = await oldOf(at);
        const values = userPreferences();
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        await assertNewReceipt(at);
        assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, held);
        await assertNewReceipt(at, at.time - 3_600_000);
        // The store's own files change when it is opened; everything else stays.
        for (const name of [...before.keys()])
          if (name.startsWith("data/zotero-craft/")) before.delete(name);
        await assertKept(at.root, before, "all that old versions left");
        await assertOldStays(at, old, "both starts");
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

  describe("F6: something in local-state-v1, and neither receipt nor store", function () {
    for (const [trace, make] of TRACE_CASES)
      it(`F6: ${trace}: asks for the store at each start, changes nothing when the user closes the question, and starts an empty one only by the answer`, async function () {
        for (const assertAnswered of [assertAsks, assertStartsEmpty]) {
          const at = await place();
          await make(at);
          assert.isAbove((await oldOf(at)).size, 1);
          await assertAnswered(at, "missing");
        }
      });

    for (const [trace, make] of TRACE_CASES)
      it(`F6: ${trace}: through the real hooks.ts, after its clean-up of preferences: asks at each start, and starts nothing when the user closes the question`, async function () {
        const at = await productionPlace();
        await make(at);
        await assertAsksThroughHooks(at);
      });

    for (const [where, make] of HOOKS_CASES)
      it(`F6: the receipt alone, ${where}: through the real hooks.ts: asks at each start, and starts nothing when the user closes the question`, async function () {
        const at = await make();
        await writeFile(at.receipt, USUAL);
        await assertAsksThroughHooks(at);
      });

    // Of a version before 0.22.0 nothing but this folder says that data were here: it always
    // had files in it.
    it("F6: a setting of before 0.22.0 and a half store of the import are no trace: a new installation, which leaves both alone", async function () {
      const at = await place();
      const half = join(importing(at), "tracker.sqlite");
      await writeFile(half, "half");
      const name = `${config.prefsPrefix}.citationState`;
      assert.isFalse(Services.prefs.prefHasUserValue(name));
      Services.prefs.setStringPref(name, "made up");
      const before = await treeOf(at.root);
      assert.deepEqual(await begin(at).outcome(), RUNNING);
      await assertNewReceipt(at);
      await assertKept(at.root, before, "what the import left");
      assert.equal(Services.prefs.getStringPref(name), "made up");
      await assertRunsAgain(at, await heldIn(at));
    });
  });

  describe("F7: a look that fails", function () {
    for (const [what, { make, earlier, refuse, then }] of REFUSED_CASES)
      it(`F7: ${what}: stays off with the message, writes nothing, and looks again at the next start`, async function () {
        const at = await place();
        await make(at);
        const held =
          then === RUNNING && (await exists(pathOf(at.store, "database")))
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

    // Windows: the receipt says that a store was here, so the user is asked. Without one the
    // folder itself is looked at, and Windows does not say "not found" of a junction that
    // leads nowhere, so it counts as a look that is refused. Elsewhere the folder cannot be
    // made where such a link stands, so the opening fails before any question.
    for (const receipt of [true, false])
      it(`F7: at a store whose folder is a link to a disk that is away, ${receipt ? "with" : "without"} a receipt: starts no store in its place, and has all when the disk is back`, async function () {
        const at = await place();
        await addStore(at);
        if (receipt) await writeFile(at.receipt, USUAL);
        const failed = inert("opening-failed", FAILED);
        const held = await heldIn(at);
        const elsewhere = join(at.root, "elsewhere");
        await IOUtils.makeDirectory(elsewhere);
        fileAt(at.store.directory).moveTo(fileAt(elsewhere), "store");
        await makeLink(at.store.directory, join(elsewhere, "store"));
        const data = await treeOf(elsewhere);
        fileAt(join(elsewhere, "store")).renameTo(null as never, "away");
        assert.deepEqual(
          await begin(at).outcome(),
          !Zotero.isWin ? failed : receipt ? cancelled() : LOOK_FAILED,
        );
        assertNothingRuns();
        if (receipt) {
          const empty = begin(at, { answers: ["empty"] });
          assert.deepEqual(await empty.outcome(), {
            ...failed,
            questions: Zotero.isWin ? ["missing"] : [],
          });
          assertNothingRuns();
        }
        fileAt(join(elsewhere, "away")).renameTo(null as never, "store");
        await assertSameTree(elsewhere, data, "the data on the disk");
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        assert.deepEqual(await heldIn(at), held);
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
        // Without a receipt, Windows refuses the initial directory listing.
        if (Zotero.isWin && !receipt) {
          assert.deepEqual(outcome, LOOK_FAILED, time);
          assertOnlyLooked(start);
        } else {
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
        }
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
        assert.isTrue(kept.has("data/zotero-craft/previous.sqlite"));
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
    for (const { way, data } of UNWRITTEN_CASES)
      it(`F7: ${way}, whose profile takes no file: closes the store and stays off, until the receipt can be written`, async function () {
        const at = await place();
        if (data) await addStore(at);
        const profile = parent(at.receipt);
        let held = data ? await heldIn(at) : undefined;
        const before = await treeOf(profile);
        const allow = await refuseCreating(profile);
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
        await assertSameTree(profile, before, "no receipt");
        assert.deepEqual(await begin(at).outcome(), RUNNING);
        await assertNewReceipt(at);
        assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, held);
      });
  });

  describe("F7: a receipt that cannot be written, after more than an opening", function () {
    /** Refuses every new file beside the receipt. */
    const refuseReceipt = (at: Place) => refuseCreating(parent(at.receipt));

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
        const old = await oldOf(at);
        const start = await stoppedAt(at, step);
        assert.deepEqual(await start.outcome(), inert("stopping"));
        assertNothingRuns();
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        if (held) assert.deepEqual(await heldIn(at), held);
        await assertRunsAgain(at, await heldIn(at));
        await assertOldStays(at, old, "the shutdown and the next starts");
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

    it("F9: files in local-state-v1 and no store, at before-look: ends without a word, and the next start asks", async function () {
      const at = await place();
      await addOldFiles(at);
      const before = await treeOf(at.root);
      const start = await stoppedAt(at, "before-look");
      assert.deepEqual(await start.outcome(), inert("stopping"));
      await assertSameTree(at.root, before, "the shutdown");
      assert.deepEqual(await begin(at).outcome(), cancelled());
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

    // The receipt is outside the folders of the plugin, whose loss it has to show. It and
    // the files of the versions before are in the profile and not in the data folder.
    it("has its real places: the receipt in the profile, the store in the data folder, the id of the computer outside both", function () {
      const { firstStart, store } = production.environment;
      const oldFolder = join(
        PathUtils.profileDir,
        "zotero-craft",
        "local-state-v1",
      );
      const local = Zotero.isWin
        ? Services.dirsvc.get("LocalAppData", Ci.nsIFile).path
        : Zotero.isMac
          ? join(
              Services.dirsvc.get("ULibDir", Ci.nsIFile).path,
              "Application Support",
            )
          : join(
              Services.dirsvc.get("Home", Ci.nsIFile).path,
              ".local",
              "share",
            );
      assert.deepEqual(
        [
          firstStart.oldFolder,
          firstStart.receipt,
          store.directory,
          store.deviceMarker,
        ],
        [
          oldFolder,
          join(PathUtils.profileDir, "zotero-craft-store.json"),
          join(Zotero.DataDirectory.dir, "zotero-craft"),
          join(local, "Zotero Craft", "device-id"),
        ],
      );
      assert.isUndefined(firstStart.step, "tests only");
      assert.closeTo(firstStart.now(), Date.now(), 60_000);
    });

    /** One start with the environment of production. Only the id of the computer is in the
     * folder of the test: its real folder is the user's own, and no test goes there. */
    function beginThere(at: Place): Start {
      const start = new Start(at);
      const { store, firstStart } = production.environment;
      const { deviceMarker } = at.store;
      assert.isTrue(deviceMarker.startsWith(at.root), deviceMarker);
      Object.assign(start.environment, {
        store: { ...store, deviceMarker },
        firstStart,
      });
      start.result = startTrackerRuntime(start.environment);
      return start;
    }

    it("asks at its real places when every folder of the plugin is gone", async function () {
      const at = await productionPlace();
      assert.deepEqual(await beginThere(at).outcome(), RUNNING);
      await stopTrackerRuntime();
      await loseFolders(at);
      for (const time of ["the first start", "the second start"]) {
        assert.deepEqual(await beginThere(at).outcome(), cancelled(), time);
        assertNothingRuns();
      }
    });

    it("opens at its real places what 0.26.0 left there, as the same computer, and reads and writes the cached results there", async function () {
      const DEVICE_ID = "5d0c2f6e-1b7a-4c3d-8e9f-0a1b2c3d4e5f";
      const at = await productionPlace();
      const { files, expected } = await published();
      await writeFiles(at.store.directory, files);
      at.store.time = expected.time;
      await addOldReceipt(at);
      const cached = (itemKey: string) => ({
        checkedAt: "2026-12-26T12:00:00.000Z",
        seedOpenAlexId: "W999",
        totalCount: 0,
        libraryID: 1,
        itemKey,
        itemTitle: `The paper ${itemKey}`,
        doi: "10.1000/tracked",
        works: [],
      });
      const cacheOf = (itemKey: string) =>
        join(
          PathUtils.profileDir,
          "zotero-craft",
          "openalex-results-v1",
          `L1-${itemKey}-W999.json`,
        );
      await writeFile(
        cacheOf("ABC123"),
        JSON.stringify(createCitationResultCacheEntry(cached("ABC123"))) + "\n",
      );
      const old = await oldOf(at);
      await writeFile(at.store.deviceMarker, DEVICE_ID);

      const start = beginThere(at);
      assert.deepEqual(await start.outcome(), RUNNING);
      assert.deepEqual(start.deviceIds, [DEVICE_ID]);
      const held = await heldIn(at);
      assertSame(
        held.state.records,
        normalized(expected.records),
        "every row with its stamps",
      );
      assert.equal(await lookAt(at.receipt), "there", "the receipt of now");
      await assertOldStays(at, old, "the update");

      const titleOf = async (key: string) =>
        (await readCitationResultCache("W999", { libraryID: 1, key }))?.target
          .itemTitle;
      assert.equal(await titleOf("ABC123"), "The paper ABC123");
      await persistCitationResultCacheWrites([cached("OTHER123")]);
      assert.equal(await lookAt(cacheOf("OTHER123")), "there");
      assert.equal(await titleOf("OTHER123"), "The paper OTHER123");
    });

    /** The one alert that production shows for the notice of this start. */
    async function messageOf(start: Start): Promise<string> {
      const { notices } = await start.outcome();
      assert.lengthOf(notices, 1);
      assert.lengthOf(start.folders, 1);
      production.environment.notify({
        ...notices[0],
        folder: start.folders[0],
      } as Parameters<typeof production.environment.notify>[0]);
      const alerts = prompts.alerts.splice(0);
      assert.lengthOf(alerts, 1);
      return alerts[0];
    }

    it("names the folder of the store in the message about a file that nobody may look at", async function () {
      const at = await place();
      await addStore(at);
      await writeFile(at.receipt, USUAL);
      const allow = await refuseLooksAt([pathOf(at.store, "database")]);
      const refused = begin(at);
      assert.deepEqual(
        await refused.outcome(),
        inert("no-access", { kind: "store-stopped", reason: "no-access" }),
      );
      assert.include(await messageOf(refused), at.store.directory);
      await allow();
    });
  });
});
