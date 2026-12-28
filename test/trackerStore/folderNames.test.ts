/**
 * The names of the plugin's three folders (doc/design/ONE_STATE_DESIGN.md, "The names of
 * the folders"): a start gives each the name of the plugin, and no file of the user is
 * parted from the others, replaced or left behind on the way.
 *
 * Files, stores, links, refusals, the program that holds a file and the process that is
 * killed between two renamings are real. The seams are `firstStart.step`, as in
 * firstStart.test.ts, and the moment at which the start asks for the claim of the store.
 */
import { assert } from "chai";
import {
  persistCitationResultCacheWrites,
  readCitationResultCache,
} from "../../src/modules/citationResultCache";
import { createCitationResultCacheEntry } from "../../src/modules/citationResultCacheData";
import { claimKey } from "../../src/modules/trackerStore/claimKey";
import { profileFolderInUse } from "../../src/modules/trackerStore/folderNames";
import {
  productionRuntimeEnvironment,
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { activeTrackerRuntime } from "../../src/modules/trackerStoreAccess";
import { pluginInstance } from "../pluginInstance";
import { watchForSecrets } from "../settingsPage";
import {
  COLLECTION_B,
  filesOf,
  openStore,
  pathOf,
  walOf,
  writeFiles,
} from "../trackerStoreFixtures";
import {
  addOldFiles,
  addStore,
  answerPrompts,
  assertKept,
  assertNewReceipt,
  assertSameTree,
  begin,
  endAll,
  FAILED,
  fileAt,
  FOLDERS,
  foldersNow,
  heldIn,
  holdAt,
  inert,
  isLink,
  killedNow,
  LOOK_FAILED,
  lookAt,
  makeLink,
  OLD_DATA,
  onceAt,
  place,
  refuseLooksAt,
  refuseRenaming,
  renameAndDie,
  renamedProductionPlace,
  RUNNING,
  Start,
  treeOf,
  underFormer,
  writeFile,
  type Folder,
  type Layout,
  type Options,
  type Outcome,
  type Place,
  type Tree,
} from "./firstStartFixtures";
import type { Prompts } from "./prompts";

const join = PathUtils.join;

/** Before any start of this load of the code. */
const BEFORE_ANY_START = profileFolderInUse();

const receiptOf = (format: string) =>
  JSON.stringify({
    format,
    version: 2,
    generationId: "11111111-1111-4111-8111-111111111111",
    revision: 42,
    importedAt: "2026-12-25T10:20:30.000Z",
    leftOut: [],
  }) + "\n";
/** As the versions up to 0.25.0 wrote it. */
const RECEIPT = receiptOf("citation-tracker-import");
const DEVICE_ID = "5d0c2f6e-1b7a-4c3d-8e9f-0a1b2c3d4e5f";
const OTHER_ID = "6e1d3a7f-2c8b-4d4e-9fa0-1b2c3d4e5f60";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const SEED = "W999";
const cached = (itemKey: string) => ({
  checkedAt: "2026-12-26T12:00:00.000Z",
  seedOpenAlexId: SEED,
  totalCount: 0,
  libraryID: 1,
  itemKey,
  itemTitle: `The paper ${itemKey}`,
  doi: "10.1000/tracked",
  works: [],
});
const cacheIn = (profile: string, itemKey: string) =>
  join(profile, "openalex-results-v1", `L1-${itemKey}-${SEED}.json`);
const addCache = (profile: string) =>
  writeFile(
    cacheIn(profile, "ABC123"),
    JSON.stringify(createCitationResultCacheEntry(cached("ABC123"))) + "\n",
  );

/* ----------------------------------------------------------- the computer --- */

/** Under which of its names a folder is there. */
type State = "none" | "former" | "now";
type States = Record<Folder, State>;
const all = (state: State): States => ({
  store: state,
  profile: state,
  device: state,
});
const formerIn = (states: States): Folder[] =>
  FOLDERS.filter((folder) => states[folder] === "former");

interface Computer {
  at: Place;
  states: States;
  /** All files and folders. */
  before: Tree;
  /** What the store holds, where there is one. */
  held?: Awaited<ReturnType<typeof heldIn>>;
}

/**
 * A computer with these folders, each with all that can be in it: as a Zotero leaves it
 * that was killed, so that the last change is in the WAL of the database.
 */
async function computer(
  states: States = all("former"),
  {
    layout = "renamed",
    receipt = RECEIPT,
  }: { layout?: Layout; receipt?: string | false } = {},
): Promise<Computer> {
  const source = await place(undefined, layout);
  const used = underFormer(source, formerIn(states));
  const folders = foldersNow(used);
  if (states.profile !== "none") {
    if (receipt) await writeFile(used.receipt, receipt);
    await addCache(folders.profile);
    await writeFile(join(folders.profile, "nobody knows it.txt"), "unknown");
  }
  if (states.device !== "none") {
    await writeFile(used.store.deviceMarker, DEVICE_ID);
    await writeFile(join(folders.device, "nobody knows it.txt"), "unknown");
  }
  let store: Awaited<ReturnType<typeof openStore>> | undefined;
  if (states.store !== "none") {
    await addStore(used);
    const inside = (...names: string[]) => join(folders.store, ...names);
    await writeFile(inside("set-aside", "state.sqlite"), "an old database");
    await writeFile(inside("nobody knows it.bin"), "\0\u0001 unknown");
    await writeFile(inside("a folder", "in it", "a file.txt"), "unknown");
    await IOUtils.makeDirectory(inside("an empty folder"));
    store = await openStore(used.store, { expectExisting: true });
    await store.write({
      collections: [{ path: COLLECTION_B, monitored: true }],
    });
  }
  const at = await killedNow(source);
  await store?.close();
  const found = underFormer(at, formerIn(states));
  if (store) {
    const { size } = await IOUtils.stat(walOf(found.store));
    assert.isAbove(size!, 0, "the last change is in the WAL");
  }
  return {
    at,
    states,
    before: await treeOf(at.root),
    held: store && (await heldIn(found)),
  };
}

/** The place of a file below the computer, as the trees name it. */
const nameIn = (at: Place, path: string): string =>
  path.slice(at.root.length + 1).replaceAll("\\", "/");

/** The same files, and these folders with their names of now. */
function renamed(at: Place, before: Tree, folders: readonly Folder[]): Tree {
  let tree = before;
  const now = foldersNow(at);
  for (const folder of folders) {
    const from = nameIn(at, at.former![folder]);
    const to = nameIn(at, now[folder]);
    tree = new Map(
      [...tree].map(([name, entry]) => [
        name === from || name.startsWith(`${from}/`)
          ? to + name.slice(from.length)
          : name,
        entry,
      ]),
    );
  }
  return tree;
}

/** Without the files that a store changes when it is opened. */
function atRest(tree: Tree): Tree {
  const own = /(^|\/)(state\.sqlite|previous\.sqlite|changes\.log)[^/]*$/;
  return new Map(
    [...tree].filter(
      ([name]) => !own.test(name) || name.includes("/set-aside/"),
    ),
  );
}

const absent = async (path: string): Promise<boolean> =>
  (await lookAt(path)) === "NotFoundError";

/** The folders that still have their former name. */
async function stillFormer(at: Place): Promise<Folder[]> {
  const found: Folder[] = [];
  for (const folder of FOLDERS)
    if (!(await absent(at.former![folder]))) found.push(folder);
  return found;
}

/** Begins a start, and looks at everything on the computer as soon as the folders have
 * their names. */
async function beginAndLook(
  at: Place,
  expected: Tree,
  options: Options = {},
): Promise<Start> {
  const look = onceAt("names-settled", () =>
    assertSameTree(at.root, expected, "after the renaming"),
  );
  const start = begin(at, { ...options, onStep: look.onStep });
  await start.result;
  look.assertDone();
  return start;
}

/**
 * The plugin runs with all that the computer had, and these folders have their former names;
 * nothing has the other name. What was not there before is new and has the new name.
 */
async function assertRunsWith(
  start: Start,
  { at, states, before, held }: Computer,
  former: readonly Folder[] = [],
): Promise<void> {
  assert.deepEqual(await start.outcome(), RUNNING);
  const used = underFormer(at, former);
  const now = foldersNow(at);
  for (const folder of FOLDERS) {
    const other = former.includes(folder) ? now[folder] : at.former![folder];
    assert.isTrue(await absent(other), `nothing is at ${other}`);
  }
  const running = await heldIn(used);
  if (held) assert.deepEqual(running, held, "the data");
  else assert.deepEqual(running.state.records, {}, "a new store");
  await assertKept(
    at.root,
    atRest(
      renamed(
        at,
        before,
        FOLDERS.filter((folder) => !former.includes(folder)),
      ),
    ),
    "the files beside the store",
  );
  const [id] = start.deviceIds;
  assert.lengthOf(start.deviceIds, 1);
  if (states.device === "none") assert.match(id, UUID);
  else assert.equal(id, DEVICE_ID, "the same computer");
  assert.equal(await IOUtils.readUTF8(used.store.deviceMarker), id);
  // One that was there is among the files that were kept.
  if (before.has(nameIn(at, underFormer(at, formerIn(states)).receipt)))
    assert.equal(await lookAt(used.receipt), "there");
  else await assertNewReceipt(used);
  assert.equal(profileFolderInUse(), foldersNow(used).profile);
}

/** The next start of this computer renames all, and runs with the same data. */
async function assertNextRenames(seen: Computer): Promise<void> {
  await stopTrackerRuntime();
  const { at } = seen;
  const before = await treeOf(at.root);
  const start = await beginAndLook(at, renamed(at, before, FOLDERS));
  await assertRunsWith(start, seen);
}

/** Nothing runs, and nobody was asked. */
function assertNothingRuns(start: Start): void {
  assert.isUndefined(trackerRuntime(), "no runtime");
  assert.isUndefined(activeTrackerRuntime(true), "none for the interface");
  assert.notInclude(start.steps, "before-open", "no store was opened");
}

/** The start stops with the message of a failed opening. Its reason is for the log. */
async function assertStops(start: Start): Promise<void> {
  const outcome = await start.outcome();
  assert.deepEqual(outcome, inert(outcome.reason!, FAILED));
  assertNothingRuns(start);
}

/** The caches are read from this folder and written into it. */
async function assertCachesIn(profile: string): Promise<void> {
  assert.equal(profileFolderInUse(), profile);
  const read = (key: string) =>
    readCitationResultCache(SEED, { libraryID: 1, key });
  assert.equal(
    (await read("ABC123"))?.target.itemTitle,
    "The paper ABC123",
    "what the version before left",
  );
  await persistCitationResultCacheWrites([cached("OTHER123")]);
  const written = cacheIn(profile, "OTHER123");
  assert.equal(await lookAt(written), "there", "a new one is beside it");
  assert.equal(
    (await read("OTHER123"))?.target.itemTitle,
    "The paper OTHER123",
  );
}

/** What another program can hold of each folder. */
const heldFile = (at: Place, folder: Folder): string => {
  const { store, receipt } = underFormer(at, FOLDERS);
  return {
    store: pathOf(store, "database"),
    profile: receipt,
    device: store.deviceMarker,
  }[folder];
};
const refuseNames = (at: Place, folders: readonly Folder[]) =>
  refuseRenaming(
    folders.map((folder) => ({
      folder: at.former![folder],
      file: heldFile(at, folder),
    })),
  );

const asks: Outcome = { ...inert("cancelled"), questions: ["missing"] };

/* --------------------------------------------- the claims of open stores --- */

/** Where a load of the plugin claims the stores that it has open: a set on `Zotero`, with
 * another name since 0.26.0. */
const REGISTRIES = {
  "0.25.0": "citationTrackerStoreClaims",
  "this version": "zoteroCraftStoreClaims",
};
type Version = keyof typeof REGISTRIES;
const VERSIONS = Object.keys(REGISTRIES) as Version[];

/** Put back at the end of each case. */
const undoClaims = new Set<() => void>();

/** The registry of this version. Without a load of 0.25.0 there is none of it, and then the
 * case makes one. */
function claimsOf(version: Version): Set<string> {
  const all = Zotero as unknown as Record<string, Set<string> | undefined>;
  const name = REGISTRIES[version];
  if (!all[name]) {
    all[name] = new Set();
    undoClaims.add(() => delete all[name]);
  }
  return all[name];
}

/** A load of this version claims the store of the computer under its former name, which
 * then stands in its registry alone. The function that it gives takes the claim back. */
function claim(at: Place, version: Version): () => void {
  const key = claimKey(at.former!.store);
  const claims = claimsOf(version);
  claims.add(key);
  const release = () => {
    claims.delete(key);
    undoClaims.delete(release);
  };
  undoClaims.add(release);
  return release;
}

/** How a store in use looks to another load. Each gives the end of it. */
const IN_USE = {
  /** The database is really open, by the code of now: that of 0.25.0 claims the same key. */
  "is open": async (at: Place, version: Version) => {
    const { store: files } = underFormer(at, ["store"]);
    const store = await openStore(
      { ...files, step: undefined }, // What it does is no step of the start.
      { expectExisting: true },
    );
    assert.isTrue(
      claimsOf("this version").delete(claimKey(files.directory)),
      "an open store has its claim",
    );
    const release = claim(at, version);
    return async () => {
      assert.isFalse(store.stopped);
      await store.close();
      release();
    };
  },
  /** Nothing but the claim tells of it: the system would allow the renaming. */
  "has only its claim left, as after a connection that did not close": async (
    at: Place,
    version: Version,
  ) => {
    const release = claim(at, version);
    // Only the end of that Zotero gives it back.
    return async () => release();
  },
};
const IN_USE_CASES = VERSIONS.flatMap((version) =>
  Object.entries(IN_USE).flatMap(([how, use]) => [
    { version, how, use, layout: "renamed" as const, where: "" },
    {
      ...{ version, how, use, layout: "together" as const },
      where: " in the one folder for the data and the profile",
    },
  ]),
);

/** Runs `action` each time that somebody asks for the claim of the store in `directory`, in
 * either registry and in whatever way, before the answer comes. */
function atQuestion(directory: string, action: () => void): () => number {
  const key = claimKey(directory);
  let asked = 0;
  for (const version of VERSIONS) {
    const claims = claimsOf(version) as unknown as Record<PropertyKey, unknown>;
    const ways = ["has", "keys", "values", "entries", "forEach"];
    for (const way of [...ways, Symbol.iterator]) {
      const real = (claims[way] as (...values: unknown[]) => unknown).bind(
        claims,
      );
      Object.defineProperty(claims, way, {
        configurable: true,
        value: (...values: unknown[]) => {
          const answer = real(...values);
          if (way !== "has" || values[0] === key) {
            asked++;
            action();
          }
          return answer;
        },
      });
      undoClaims.add(() => Reflect.deleteProperty(claims, way));
    }
  }
  return () => asked;
}

function endClaims(): void {
  for (const undo of [...undoClaims]) undo();
  undoClaims.clear();
}

/* --------------------------------------------------------------- the cases --- */

const STATES: State[] = ["none", "former", "now"];
const STATE_CASES = STATES.flatMap((store) =>
  STATES.flatMap((profile) =>
    STATES.map((device) => ({
      states: { store, profile, device },
      what: `store ${store}, profile ${profile}, device ${device}`,
    })),
  ),
);

/** What of 0.21.0 lies on a computer without a store, under the names of then. */
const OLD_CASES = [
  { what: "in the former folder", make: addOldFiles },
  {
    what: "beside the store",
    make: (at: Place) =>
      writeFile(join(`${at.store.directory}.importing`, "a file"), "half"),
  },
];

const REFUSED_NAMES: { what: string; refused: Folder[]; layout: Layout }[] = [
  { what: "the store", refused: ["store"], layout: "renamed" },
  { what: "the profile folder", refused: ["profile"], layout: "renamed" },
  { what: "the id's folder", refused: ["device"], layout: "renamed" },
  { what: "all three", refused: FOLDERS, layout: "renamed" },
  {
    what: "the one folder for the data and the profile",
    refused: ["store", "profile"],
    layout: "together",
  },
];

/** The folders that have their new name at each step. */
const KILLED_AT = [
  { step: "before-names", done: [] },
  { step: "store-named", done: ["store"] },
  { step: "profile-named", done: ["store", "profile"] },
  { step: "names-settled", done: FOLDERS },
] as const;
const KILL_CASES = KILLED_AT.flatMap(({ step, done }) => [
  {
    step,
    done,
    what: "a computer with all",
    make: () => computer(),
  },
  {
    step,
    done,
    what: "one folder for the data and the profile",
    make: () => computer(all("former"), { layout: "together" }),
  },
  {
    step,
    done,
    what: "a new installation",
    make: () => computer(all("none")),
  },
]);

/** What a process has renamed when it is killed. */
const DIED_AFTER: { what: string; layout: Layout; done: Folder[] }[] = [
  { what: "the folder of the store", layout: "renamed", done: ["store"] },
  {
    what: "the folders of the store and in the profile",
    layout: "renamed",
    done: ["store", "profile"],
  },
  {
    what: "the one folder for the data and the profile",
    layout: "together",
    done: ["store", "profile"],
  },
];

/** Two folders of stores: the one with the former name, the one with the name of now. */
const TWO_STORES: {
  what: string;
  layout: Layout;
  make(at: Place): Promise<void>;
}[] = [
  {
    what: "two stores with data",
    layout: "renamed",
    make: (at) => addStore(at),
  },
  {
    what: "two stores with data, and one folder for the data and the profile",
    layout: "together",
    make: (at) => addStore(at),
  },
  {
    what: "a store and an empty folder",
    layout: "renamed",
    make: (at) => IOUtils.makeDirectory(at.store.directory),
  },
];

/** Which of two folders has the file that counts, and so is used. Where neither has it,
 * cases of their own say what comes into being. */
const BOTH: { where: string; has: State[]; used: "former" | "now" }[] = [
  { where: "the former one", has: ["former"], used: "former" },
  { where: "the new one", has: ["now"], used: "now" },
  { where: "both", has: ["former", "now"], used: "now" },
];
const BOTH_CASES = BOTH.flatMap((one) => [
  { ...one, store: "former" as const, then: "runs with the store" },
  { ...one, store: "none" as const, then: "asks for the store that is gone" },
]);

/** The look that is refused, and where the other folder is there too. */
const LOOKS = FOLDERS.flatMap((folder) => [
  { folder, name: "former" as const, both: false },
  { folder, name: "former" as const, both: true },
  { folder, name: "now" as const, both: true },
]);

describe("the names of the plugin's folders", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  const globals = globalThis as unknown as Record<string, unknown>;
  let addonBefore: unknown;
  let toolkitBefore: unknown;
  let prompts: Prompts;

  beforeEach(function () {
    [addonBefore, toolkitBefore] = [globals.addon, globals.ztoolkit];
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()!.data.ztoolkit;
    prompts = answerPrompts();
  });

  afterEach(async function () {
    endClaims();
    try {
      await endAll.call(this);
    } finally {
      [globals.addon, globals.ztoolkit] = [addonBefore, toolkitBefore];
    }
  });

  describe("N1: each folder has one of its names", function () {
    for (const { what, states } of STATE_CASES)
      it(`N1: ${what}: every file is there under the new names, and the start goes on as it would have`, async function () {
        const seen = await computer(states);
        const { at, before } = seen;
        const created = new Map<Folder, number | undefined>();
        for (const folder of formerIn(states))
          created.set(
            folder,
            (await IOUtils.stat(at.former![folder])).creationTime,
          );
        const expected = renamed(at, before, FOLDERS);
        const start = await beginAndLook(at, expected);
        // It is the same folder and no copy. Not every system tells it.
        for (const [folder, time] of created)
          assert.equal(
            (await IOUtils.stat(foldersNow(at)[folder])).creationTime,
            time,
            `${folder}: the folder itself`,
          );
        const lost = states.store === "none" && states.profile !== "none";
        if (lost) {
          assert.deepEqual(await start.outcome(), asks, "asks for the store");
          await assertKept(at.root, expected, "the question");
          assert.isTrue(await absent(pathOf(at.store, "database")));
          assert.deepEqual(await begin(at).outcome(), asks, "the next start");
          return;
        }
        await assertRunsWith(start, seen);
        const held = await heldIn(at);
        const [id] = start.deviceIds;
        await stopTrackerRuntime();
        const next = begin(at);
        assert.deepEqual(await next.outcome(), RUNNING, "the next start");
        assert.deepEqual(await heldIn(at), held);
        assert.deepEqual(next.deviceIds, [id]);
      });

    for (const state of ["former", "now"] as const)
      it(`N1: the data folder of Zotero is its profile, and the folder has its ${state} name: the store and the receipt stay together`, async function () {
        const seen = await computer(all(state), { layout: "together" });
        const expected = renamed(seen.at, seen.before, FOLDERS);
        await assertRunsWith(await beginAndLook(seen.at, expected), seen);
        await assertNextRenames(seen);
      });

    it("N1: a store without a receipt, beside a profile folder with only caches: writes the receipt under the new name", async function () {
      const seen = await computer(all("former"), { receipt: false });
      const expected = renamed(seen.at, seen.before, FOLDERS);
      await assertRunsWith(await beginAndLook(seen.at, expected), seen);
      await assertCachesIn(foldersNow(seen.at).profile);
    });

    for (const state of ["former", "now"] as const)
      it(`N1: a receipt whose format has the name of now, in the folder with its ${state} name: stays byte for byte, as one with the former name does`, async function () {
        const receipt = receiptOf("zotero-craft-import");
        const seen = await computer(all(state), { receipt });
        const expected = renamed(seen.at, seen.before, FOLDERS);
        await assertRunsWith(await beginAndLook(seen.at, expected), seen);
        await assertNextRenames(seen);
        assert.equal(await IOUtils.readUTF8(seen.at.receipt), receipt);
      });

    for (const receipt of [true, false])
      it(`N1: a former folder of the store without a database, ${receipt ? "with" : "without"} a receipt: asks for the store and starts none`, async function () {
        const { at } = await computer({ ...all("former"), store: "none" });
        const former = underFormer(at, FOLDERS);
        await writeFile(join(at.former!.store, "unknown.txt"), "unknown");
        if (!receipt) await IOUtils.remove(former.receipt);
        const expected = renamed(at, await treeOf(at.root), FOLDERS);
        const start = await beginAndLook(at, expected);
        assert.deepEqual(await start.outcome(), asks);
        await assertSameTree(at.root, expected, "the question");
      });

    // The place for files being imported has a name of its own, which stays.
    for (const { what, make } of OLD_CASES)
      it(`N1: data of 0.21.0 ${what} and no store: says so and stays off, and every file is there under the new name of its folder`, async function () {
        const at = await place(undefined, "renamed");
        await make(underFormer(at, FOLDERS));
        const expected = renamed(at, await treeOf(at.root), FOLDERS);
        for (const time of ["the first start", "the second start"]) {
          const start = await beginAndLook(at, expected);
          assert.deepEqual(await start.outcome(), OLD_DATA, time);
          assertNothingRuns(start);
          await assertSameTree(at.root, expected, time);
        }
      });

    it("N1: a start that is given no former names looks at none and leaves such folders alone", async function () {
      const { at, before } = await computer();
      const former = Object.values(at.former!).map((path) => nameIn(at, path));
      const start = new Start({ ...at, former: undefined });
      assert.notProperty(start.environment, "former");
      start.result = startTrackerRuntime(start.environment);
      assert.deepEqual(await start.outcome(), RUNNING, "a new installation");
      assert.deepEqual((await heldIn(at)).state.records, {});
      await assertKept(at.root, before, "the former folders");
      for (const name of former) assert.isTrue(before.has(name), name);
      assert.equal(profileFolderInUse(), foldersNow(at).profile);
    });
  });

  describe("N2: the system refuses a renaming", function () {
    for (const { what, refused, layout } of REFUSED_NAMES)
      it(`N2: of ${what}: runs with the former folder and all in it, and the next start renames`, async function () {
        const seen = await computer(all("former"), { layout });
        const { at, before } = seen;
        const allow = await refuseNames(at, refused);
        const others = FOLDERS.filter((folder) => !refused.includes(folder));
        for (const time of ["the first start", "the second start"]) {
          const start = await beginAndLook(
            at,
            time === "the first start"
              ? renamed(at, before, others)
              : await treeOf(at.root),
          );
          await assertRunsWith(start, seen, refused);
          await stopTrackerRuntime();
        }
        await assertCachesIn(foldersNow(underFormer(at, refused)).profile);
        for (const folder of refused)
          assert.isTrue(await absent(foldersNow(at)[folder]), folder);
        await allow();
        await assertNextRenames(seen);
      });

    it("N2: of a profile folder without a receipt: writes the receipt into the former folder, and the next start brings it along", async function () {
      const seen = await computer(all("former"), { receipt: false });
      const { at } = seen;
      const cache = cacheIn(at.former!.profile, "ABC123");
      const allow = await refuseRenaming([
        { folder: at.former!.profile, file: cache },
      ]);
      await assertRunsWith(begin(at), seen, ["profile"]);
      await stopTrackerRuntime();
      await allow();
      const expected = renamed(at, await treeOf(at.root), FOLDERS);
      const next = await beginAndLook(at, expected);
      assert.deepEqual(await next.outcome(), RUNNING);
      await assertNewReceipt(at);
      assert.deepEqual(await heldIn(at), seen.held);
    });

    // A virus scanner lets go at any moment.
    it("N2: of the one folder for the data and the profile, released right after the store was settled: the store is not lost from sight", async function () {
      const seen = await computer(all("former"), { layout: "together" });
      const { at } = seen;
      const allow = await refuseNames(at, ["store"]);
      const released = onceAt("store-named", allow);
      const start = begin(at, released);
      const outcome = await start.outcome();
      released.assertDone();
      assert.deepEqual(outcome, RUNNING);
      const left = await stillFormer(at);
      assert.equal(left.includes("store"), left.includes("profile"));
      await assertRunsWith(start, seen, left);
      await assertNextRenames(seen);
    });
  });

  describe("N3: a start that ends on the way", function () {
    for (const { step, done, what, make } of KILL_CASES)
      it(`N3: ${what}, killed at ${step}: each folder has one of its names with every file in it, and the next start has all`, async function () {
        const seen = await make();
        const { at, before } = seen;
        let shot!: Place;
        const kill = onceAt(step, async () => {
          await assertSameTree(at.root, renamed(at, before, done), step);
          shot = await killedNow(at);
        });
        await begin(at, kill).result;
        kill.assertDone();
        await stopTrackerRuntime();
        await assertNextRenames({ ...seen, at: shot });
      });

    for (const { what, layout, done } of DIED_AFTER)
      it(`N3: a process really killed when it had renamed ${what}: a start in these same folders goes on, and has all`, async function () {
        const seen = await computer(all("former"), { layout });
        const { at, before } = seen;
        const now = foldersNow(at);
        await renameAndDie(
          new Map(done.map((folder) => [at.former![folder], now[folder]])),
        );
        await assertSameTree(at.root, renamed(at, before, done), "the kill");
        const start = await beginAndLook(at, renamed(at, before, FOLDERS));
        await assertRunsWith(start, seen);
        await assertNextRenames(seen);
      });

    for (const { step } of KILLED_AT)
      it(`N3: the plugin is stopped at ${step}: ends without a word, and the next start has all`, async function () {
        const seen = await computer();
        const hold = holdAt(step);
        const start = begin(seen.at, hold);
        let stopping: Promise<void> | undefined;
        try {
          await hold.reached(start);
          stopping = stopTrackerRuntime();
        } finally {
          hold.release();
        }
        await stopping;
        assert.deepEqual(await start.outcome(), inert("stopping"));
        await assertNextRenames(seen);
      });
  });

  describe("N4: another load of the plugin still has the store", function () {
    /** The start ends without a word, opens nothing and touches nothing; when the store is
     * free, the next one renames. */
    async function assertLeavesAlone(
      seen: Computer,
      start: Start,
      version: Version,
      release: () => void | Promise<void>,
      before: Tree,
    ): Promise<void> {
      const { at } = seen;
      assert.deepEqual(await start.outcome(), inert("already-open"));
      assert.isUndefined(trackerRuntime());
      assert.notInclude(start.steps, "before-copy", "no second opening");
      await assertSameTree(at.root, before, "the start");
      assert.equal(profileFolderInUse(), at.former!.profile);
      for (const one of VERSIONS)
        assert.equal(
          claimsOf(one).has(claimKey(at.former!.store)),
          one === version,
          `the claim of ${one} is as it was`,
        );
      await release();
      await assertNextRenames(seen);
    }

    for (const { version, how, use, layout, where } of IN_USE_CASES)
      it(`N4: a store of ${version}${where} ${how}: renames nothing, says nothing, and the start after it renames`, async function () {
        const seen = await computer(all("former"), { layout });
        const release = await use(seen.at, version);
        const before = await treeOf(seen.at.root);
        const start = begin(seen.at);
        await assertLeavesAlone(seen, start, version, release, before);
      });

    for (const version of VERSIONS)
      it(`N4: ${version} opens the store when the start has begun: renames nothing either`, async function () {
        const seen = await computer();
        let release!: () => Promise<void>;
        let before!: Tree;
        const opened = onceAt("before-names", async () => {
          release = await IN_USE["is open"](seen.at, version);
          before = await treeOf(seen.at.root);
        });
        const start = begin(seen.at, opened);
        await start.result;
        opened.assertDone();
        await assertLeavesAlone(seen, start, version, release, before);
      });

    for (const version of VERSIONS)
      it(`N4: ${version} takes the store as soon as the start waits for anything after its question: it comes too late, or the store is left to it`, async function () {
        const seen = await computer();
        const { at, before } = seen;
        const taken: { release?: () => void } = {};
        const asked = atQuestion(at.former!.store, () => {
          void Promise.resolve().then(() => {
            if (!taken.release && fileAt(at.former!.store).exists())
              taken.release = claim(at, version);
          });
        });
        const start = begin(at);
        await start.result;
        assert.isAbove(asked(), 0, "the other load had its moment");
        const { release } = taken;
        if (release)
          await assertLeavesAlone(seen, start, version, release, before);
        else await assertRunsWith(start, seen);
      });

    for (const version of VERSIONS)
      it(`N4: ${version} has a store of another folder: that is no reason to wait`, async function () {
        const other = await place(undefined, "renamed");
        await addStore(underFormer(other, ["store"]));
        const release = await IN_USE["is open"](other, version);
        await assertNextRenames(await computer());
        await release();
      });
  });

  describe("N5: both names are there", function () {
    for (const { what, layout, make } of TWO_STORES)
      it(`N5: ${what}: stops at each start, changes nothing anywhere, and the error log names both`, async function () {
        const seen = await computer(all("former"), { layout });
        const { at } = seen;
        await make(at);
        const before = await treeOf(at.root);
        const paths = [at.former!.store, at.store.directory];
        for (const time of ["the first start", "the second start"]) {
          const log = watchForSecrets();
          const start = begin(at);
          try {
            await assertStops(start);
            const errors = log.errors().join("\n");
            for (const path of paths) assert.include(errors, path, time);
          } finally {
            log.end();
          }
          await assertSameTree(at.root, before, time);
        }
        // The act by hand: the user takes one of them away.
        fileAt(at.store.directory).renameTo(null as never, "taken away");
        const start = begin(at);
        await assertRunsWith(start, seen);
      });

    it("N5: an empty folder with the former name beside the store: stops too, and guesses nothing", async function () {
      const { at } = await computer({ ...all("former"), store: "now" });
      await IOUtils.makeDirectory(at.former!.store);
      const before = await treeOf(at.root);
      await assertStops(begin(at));
      await assertSameTree(at.root, before, "the start");
    });

    it("N5: another folder of the store comes at the very moment of the renaming: replaces nothing and stops", async function () {
      const seen = await computer();
      const { at, before } = seen;
      const now = at.store.directory;
      const asked = atQuestion(at.former!.store, () => {
        if (fileAt(now).exists()) return;
        fileAt(now).create(Ci.nsIFile.DIRECTORY_TYPE!, 0o755);
        fileAt(join(now, "new.txt")).create(
          Ci.nsIFile.NORMAL_FILE_TYPE!,
          0o644,
        );
      });
      await assertStops(begin(at));
      assert.isAbove(asked(), 0);
      endClaims();
      await assertKept(at.root, before, "the former folders");
      assert.deepEqual(
        [...(await filesOf(now)).keys()],
        ["new.txt"],
        "the folder that came",
      );
      await IOUtils.remove(now, { recursive: true });
      await assertNextRenames(seen);
    });

    it("N5: the store is gone at the very moment of the renaming: stops, and starts no empty one", async function () {
      const seen = await computer();
      const { at } = seen;
      const { store } = at.former!;
      const away = join(PathUtils.parent(store)!, "away");
      const asked = atQuestion(store, () => {
        if (fileAt(store).exists())
          fileAt(store).renameTo(null as never, "away");
      });
      await assertStops(begin(at));
      assert.isAbove(asked(), 0);
      endClaims();
      for (const path of [store, at.store.directory])
        assert.isTrue(await absent(path), path);
      fileAt(away).renameTo(null as never, PathUtils.filename(store));
      await assertNextRenames(seen);
    });

    for (const { where, has, used, store, then } of BOTH_CASES)
      it(`N5: two folders in the profile, the receipt in ${where}: ${then}, and leaves both folders as they are`, async function () {
        const seen = await computer(
          { ...all("former"), store },
          { receipt: false },
        );
        const { at } = seen;
        const former = underFormer(at, ["profile"]);
        const now = foldersNow(at).profile;
        await addCache(now);
        if (has.includes("former")) await writeFile(former.receipt, RECEIPT);
        if (has.includes("now"))
          await writeFile(at.receipt, RECEIPT.replace("42", "43"));
        const folders = [at.former!.profile, now];
        const before = await Promise.all(folders.map(treeOf));
        const expected = renamed(at, await treeOf(at.root), [
          "store",
          "device",
        ]);
        const start = await beginAndLook(at, expected);
        assert.deepEqual(
          await start.outcome(),
          store === "none" ? asks : RUNNING,
        );
        if (seen.held) assert.deepEqual(await heldIn(at), seen.held);
        for (const [index, folder] of folders.entries())
          await assertSameTree(folder, before[index], folder);
        await assertCachesIn(used === "former" ? at.former!.profile : now);
      });

    for (const store of ["former", "none"] as const)
      it(`N5: two folders in the profile, the receipt in neither, ${store === "none" ? "and no store" : "and a store"}: uses the new one, and every file in both stays`, async function () {
        const seen = await computer(
          { ...all("former"), store },
          { receipt: false },
        );
        const { at } = seen;
        const former = at.former!.profile;
        const now = foldersNow(at).profile;
        await addCache(now);
        await writeFile(join(now, "nobody knows it.txt"), "another unknown");
        const [inFormer, inNow] = [await treeOf(former), await treeOf(now)];
        const expected = renamed(at, await treeOf(at.root), [
          "store",
          "device",
        ]);
        const start = await beginAndLook(at, expected);
        assert.deepEqual(await start.outcome(), RUNNING);
        const held = await heldIn(at);
        if (seen.held) assert.deepEqual(held, seen.held);
        else assert.deepEqual(held.state.records, {}, "a new store");
        await assertNewReceipt(at);
        await assertCachesIn(now);
        await stopTrackerRuntime();
        const receipt = await treeOf(at.oldFolder);
        assert.deepEqual(await begin(at).outcome(), RUNNING, "the next start");
        assert.deepEqual(await heldIn(at), held);
        assert.equal(profileFolderInUse(), now);
        await assertSameTree(at.oldFolder, receipt, "the receipt");
        await assertSameTree(former, inFormer, "the former folder");
        await assertKept(now, inNow, "the new folder");
      });

    it("N5: two folders for the id of the computer, the id in neither: makes one in the new folder, and every file in both stays", async function () {
      const seen = await computer({ ...all("former"), device: "none" });
      const { at } = seen;
      const former = at.former!.device;
      const now = foldersNow(at).device;
      for (const folder of [former, now])
        await writeFile(join(folder, "a.tmp"), `half, in ${folder}`);
      const [inFormer, inNow] = [await treeOf(former), await treeOf(now)];
      const start = begin(at);
      assert.deepEqual(await start.outcome(), RUNNING);
      const [id] = start.deviceIds;
      assert.match(id, UUID);
      assert.equal(await IOUtils.readUTF8(at.store.deviceMarker), id);
      await stopTrackerRuntime();
      const next = begin(at);
      assert.deepEqual(await next.outcome(), RUNNING, "the next start");
      assert.deepEqual(next.deviceIds, [id], "the same computer");
      await assertSameTree(former, inFormer, "the former folder");
      await assertKept(now, inNow, "the new folder");
      assert.deepEqual(await heldIn(at), seen.held);
    });

    for (const { where, has, used } of BOTH)
      it(`N5: two folders for the id of the computer, the id in ${where}: keeps the ${used} one and makes none`, async function () {
        const seen = await computer({ ...all("former"), device: "none" });
        const { at } = seen;
        const former = underFormer(at, ["device"]).store.deviceMarker;
        const now = at.store.deviceMarker;
        for (const marker of [former, now])
          await writeFile(join(PathUtils.parent(marker)!, "a.tmp"), "half");
        if (has.includes("former")) await writeFile(former, OTHER_ID);
        if (has.includes("now")) await writeFile(now, DEVICE_ID);
        const device = join(at.root, "device");
        const before = await treeOf(device);
        const start = begin(at);
        assert.deepEqual(await start.outcome(), RUNNING);
        assert.deepEqual(start.deviceIds, [
          used === "former" ? OTHER_ID : DEVICE_ID,
        ]);
        await assertSameTree(device, before, "both folders");
        assert.deepEqual(await heldIn(at), seen.held);
      });
  });

  describe("N6: a look that is refused", function () {
    /** The other folder, with what counts in it: it is the one to use, or a second store. */
    async function addOther(at: Place, folder: Folder): Promise<void> {
      if (folder === "store") await addStore(at);
      else if (folder === "profile") {
        await writeFile(at.receipt, RECEIPT.replace("42", "43"));
        await addCache(foldersNow(at).profile);
      } else await writeFile(at.store.deviceMarker, OTHER_ID);
    }

    /** Two starts stop with the message; then every file is there, and the next start runs. */
    async function assertLooksAgain(at: Place, refused: string): Promise<void> {
      const before = await treeOf(at.root);
      const allow = await refuseLooksAt([refused]);
      for (const time of ["the first start", "the second start"]) {
        const start = begin(at);
        assert.deepEqual(await start.outcome(), LOOK_FAILED, time);
        assertNothingRuns(start);
      }
      await allow();
      const left = await stillFormer(at);
      await assertSameTree(
        at.root,
        renamed(
          at,
          before,
          FOLDERS.filter((folder) => !left.includes(folder)),
        ),
        "after both starts",
      );
    }

    for (const { folder, name, both } of LOOKS)
      it(`N6: at the ${name} name of ${folder}${both ? ", and both are there" : ""}: stops with the message, makes nothing new, and the next start looks again`, async function () {
        const seen = await computer();
        const { at } = seen;
        if (both) await addOther(at, folder);
        await assertLooksAgain(
          at,
          name === "former" ? at.former![folder] : foldersNow(at)[folder],
        );
        if (!both) return await assertNextRenames(seen);
        const next = begin(at);
        if (folder === "store") return await assertStops(next);
        assert.deepEqual(await next.outcome(), RUNNING, "the next start");
        assert.deepEqual(await heldIn(at), seen.held);
        assert.deepEqual(next.deviceIds, [
          folder === "device" ? OTHER_ID : DEVICE_ID,
        ]);
        assert.equal(profileFolderInUse(), foldersNow(at).profile);
      });

    it("N6: at the store under its new name alone: stops with a message and without a question, and the next start has all", async function () {
      const seen = await computer({ ...all("former"), store: "now" });
      const { at } = seen;
      const allow = await refuseLooksAt([at.store.directory]);
      const start = begin(at);
      const { kind, notices, questions } = await start.outcome();
      assert.equal(kind, "inert");
      assert.deepEqual(
        notices.map((notice) => notice.kind),
        ["store-stopped"],
      );
      assert.deepEqual(questions, []);
      assert.isUndefined(trackerRuntime());
      await allow();
      await assertNextRenames(seen);
    });

    it("N6: at the receipt in one of two folders: does not take the other for the right one", async function () {
      const seen = await computer();
      const { at } = seen;
      await addCache(foldersNow(at).profile);
      const { receipt } = underFormer(at, FOLDERS);
      await assertLooksAgain(at, receipt);
      const start = begin(at);
      assert.deepEqual(await start.outcome(), RUNNING);
      assert.equal(profileFolderInUse(), at.former!.profile);
      assert.deepEqual(await heldIn(at), seen.held);
    });

    it("N6: at the id in one of two folders: makes no new one", async function () {
      const seen = await computer();
      const { at } = seen;
      await writeFile(join(foldersNow(at).device, "a.tmp"), "half");
      const { store } = underFormer(at, FOLDERS);
      await assertLooksAgain(at, store.deviceMarker);
      const start = begin(at);
      assert.deepEqual(await start.outcome(), RUNNING);
      assert.deepEqual(start.deviceIds, [DEVICE_ID]);
    });
  });

  describe("N7: a folder that is a link", function () {
    const target = (at: Place, folder: Folder) =>
      join(at.root, "elsewhere", folder);

    /** Puts these folders elsewhere, and a link in the place of each. */
    async function link(at: Place, folders: Folder[]): Promise<void> {
      const elsewhere = join(at.root, "elsewhere");
      await IOUtils.makeDirectory(elsewhere);
      for (const folder of folders) {
        fileAt(at.former![folder]).moveTo(fileAt(elsewhere), folder);
        await makeLink(
          at.former![folder],
          target(at, folder),
          foldersNow(at)[folder],
        );
        assert.isTrue(await isLink(at.former![folder]), "it is a link");
      }
    }

    it("N7: the link gets the new name, and all stays where it is and works", async function () {
      const seen = await computer();
      const { at } = seen;
      await link(at, FOLDERS);
      const before = await treeOf(at.root);
      const start = await beginAndLook(at, renamed(at, before, FOLDERS));
      await assertRunsWith(start, seen);
      await stopTrackerRuntime();
      for (const folder of FOLDERS) {
        const now = foldersNow(at)[folder];
        assert.isTrue(await isLink(now), `${folder}: still a link`);
        await assertSameTree(target(at, folder), await treeOf(now), folder);
      }
      await assertRunsWith(begin(at), seen);
    });

    // Windows does not say "not found" of a junction that leads nowhere, so it counts as a
    // look that is refused. Elsewhere such a link is absent.
    for (const receipt of [true, false])
      it(`N7: a link of the store that leads nowhere, ${receipt ? "with" : "without"} a receipt: the link and the data that it led to are never touched`, async function () {
        const seen = await computer(
          all("former"),
          receipt ? {} : { receipt: false },
        );
        const { at } = seen;
        await link(at, ["store"]);
        const { store } = at.former!;
        const elsewhere = target(at, "store");
        const data = await treeOf(elsewhere);
        fileAt(elsewhere).renameTo(null as never, "disk away");
        const start = begin(at);
        const absentHere = receipt ? asks : RUNNING;
        assert.deepEqual(
          await start.outcome(),
          Zotero.isWin ? LOOK_FAILED : absentHere,
        );
        await stopTrackerRuntime();
        assert.isTrue(await isLink(store), "the link is as it was");
        const away = join(at.root, "elsewhere", "disk away");
        await assertSameTree(away, data, "the data on the disk");
        fileAt(away).renameTo(null as never, "store");
        if (Zotero.isWin) return await assertNextRenames(seen);
        if (receipt) return;
        // Two stores now: neither is guessed to be the right one.
        const before = await treeOf(at.root);
        await assertStops(begin(at));
        await assertSameTree(at.root, before, "two stores");
      });
  });

  describe("N8: the folder that the rest of the plugin uses", function () {
    let production: ReturnType<typeof productionRuntimeEnvironment>;

    beforeEach(function () {
      production = productionRuntimeEnvironment();
    });

    afterEach(function () {
      production.dispose();
    });

    it("N8: production gives the real places of all three folders, by both names", function () {
      const { store, firstStart, former } = production.environment;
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
      assert.deepEqual(former, {
        store: join(Zotero.DataDirectory.dir, "citation-tracker"),
        profile: join(PathUtils.profileDir, "citation-tracker"),
        device: join(local, "Citation Tracker"),
      });
      const profile = join(PathUtils.profileDir, "zotero-craft");
      assert.deepEqual(
        [
          store.directory,
          store.deviceMarker,
          firstStart.oldFolder,
          firstStart.receipt,
        ],
        [
          join(Zotero.DataDirectory.dir, "zotero-craft"),
          join(local, "Zotero Craft", "device-id"),
          join(profile, "local-state-v1"),
          join(profile, "local-state-v1", "imported.json"),
        ],
      );
      assert.equal(BEFORE_ANY_START, profile, "before any start");
    });

    it("N8: a start at the real places of the data folder and the profile renames them there, and the caches come along", async function () {
      const seen = await computer();
      const real = await renamedProductionPlace();
      for (const folder of ["store", "profile"] as const)
        await writeFiles(
          real.former![folder],
          await filesOf(seen.at.former![folder]),
        );
      const marker = underFormer(real, ["device"]).store.deviceMarker;
      await writeFile(marker, DEVICE_ID);
      const start = new Start(real);
      const { store, firstStart, former } = production.environment;
      // The real folder of the id is the user's own, and no test goes there.
      const { deviceMarker } = real.store;
      const { step } = start.environment.firstStart;
      for (const path of [deviceMarker, real.former!.device])
        assert.isTrue(path.startsWith(real.root), path);
      Object.assign(start.environment, {
        store: { ...store, deviceMarker },
        firstStart: { ...firstStart, step },
        former: { ...former!, device: real.former!.device },
      });
      start.result = startTrackerRuntime(start.environment);
      assert.deepEqual(await start.outcome(), RUNNING);
      assert.deepEqual(await heldIn(real), seen.held);
      assert.equal(await IOUtils.readUTF8(real.receipt), RECEIPT);
      assert.deepEqual(start.deviceIds, [DEVICE_ID]);
      assert.deepEqual(await stillFormer(real), []);
      await assertCachesIn(join(PathUtils.profileDir, "zotero-craft"));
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

    for (const name of ["former", "now"] as const)
      it(`N8: a message about a file that nobody may look at names the folder in use, here the ${name} one`, async function () {
        const { at } = await computer({ ...all("former"), store: name });
        const former = underFormer(at, FOLDERS).store;
        const allowName =
          name === "former" &&
          (await refuseRenaming([
            { folder: former.directory, file: pathOf(former, "log") },
          ]));
        const used = name === "former" ? former : at.store;
        const allow = await refuseLooksAt([pathOf(used, "database")]);
        const start = begin(at);
        const outcome = await start.outcome();
        assert.deepEqual(
          outcome,
          inert("no-access", { kind: "store-stopped", reason: "no-access" }),
        );
        assert.deepEqual(start.folders, [used.directory]);
        const text = await messageOf(start);
        assert.include(text, used.directory);
        const other = name === "former" ? at.store : former;
        assert.notInclude(text, other.directory);
        await allow();
        if (allowName) await allowName();
      });

    it("N8: an opening that fails right after the renaming names the new folder", async function () {
      const { at } = await computer();
      const start = begin(at, {
        onStep: async (step) => {
          if (step === "before-copy") throw new Error("A failure of the test");
        },
      });
      assert.deepEqual(await start.outcome(), inert("opening-failed", FAILED));
      assert.deepEqual(start.folders, [at.store.directory]);
    });
  });
});
