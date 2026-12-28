/**
 * What the tests of the start without the import share: a computer of their own with
 * real files, what is on its disk, and one start on it with everything that the start says
 * and asks. They know the interface (runtimeContract.ts) and no implementation.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import {
  startTrackerRuntime,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type {
  StoreOpening,
  StoreStep,
} from "../../src/modules/trackerStore/contract";
import type {
  RuntimeStart,
  TrackerRuntime,
} from "../../src/modules/trackerStore/runtimeContract";
import {
  ACCOUNT,
  check,
  cleanUp,
  COLLECTION_A,
  contentOf,
  copyOf,
  environment,
  filesOf,
  findAlerts,
  iso,
  makeUnreadable,
  openStore,
  PAPER_A,
  sameBytes,
  stateOf,
  temporaryFolder,
  type TestEnvironment,
} from "../trackerStoreFixtures";
import type {
  RuntimeEnvironment as FirstStartEnvironment,
  RuntimeNotice as FirstStartNotice,
  FirstStartStep,
} from "../../src/modules/trackerStore/runtimeContract";
import { Prompts } from "./prompts";

const join = PathUtils.join;

/* ---------------------------------------------------------- the computer --- */

/** One computer: the data folder and the profile of Zotero, and the device's own. */
export interface Place {
  root: string;
  /** The store is in the data folder, as in production. */
  store: TestEnvironment;
  /** `local-state-v1` of the versions up to 0.21.0, in the profile. */
  oldFolder: string;
  receipt: string;
  /** The clock of the receipt, not that of the store. */
  time: number;
  layout: Layout;
  /** The folders under the names that they had before, where the start is told of them. */
  former?: Folders;
}

/**
 * Where a computer has its folders, and what the start is told of their names:
 * - `plain`: every folder has its one name, and no former one is given;
 * - `renamed`: the names of 0.26.0, with the former ones;
 * - `together`: these too, and the data folder of Zotero is its profile.
 */
export type Layout = "plain" | "renamed" | "together";

/** The three folders that have a former name (ONE_STATE_DESIGN.md). */
export type Folders = NonNullable<FirstStartEnvironment["former"]>;
export type Folder = "store" | "profile" | "device";
export const FOLDERS: Folder[] = ["store", "profile", "device"];

/** A file with its bytes and the time of its last change, or a folder. */
type Entry = { bytes: Uint8Array; modified: number } | "folder";
export type Tree = Map<string, Entry>;

let places = 0;

/** A new computer without any file of the plugin, or with the files of `tree`. */
export async function place(
  tree?: Tree,
  layout: Layout = "plain",
): Promise<Place> {
  // The system may give a name again. A store that a case left open would then stand in the
  // way of the next cases too.
  const root = join(await temporaryFolder(), String(++places));
  const data = join(root, layout === "together" ? "zotero" : "data");
  const profile = join(root, layout === "together" ? "zotero" : "profile");
  const device = join(root, "device");
  const plain = layout === "plain";
  for (const folder of new Set([data, profile, ...(plain ? [] : [device])]))
    await IOUtils.makeDirectory(folder);
  const name = plain ? "citation-tracker" : "zotero-craft";
  const store = await environment(join(data, name));
  store.deviceMarker = plain
    ? join(device, "device-id")
    : join(device, "Zotero Craft", "device-id");
  const oldFolder = join(profile, name, "local-state-v1");
  for (const [name, entry] of tree ?? []) {
    const path = join(root, ...name.split("/"));
    await IOUtils.makeDirectory(
      entry === "folder" ? path : PathUtils.parent(path)!,
      { createAncestors: true, ignoreExisting: true },
    );
    if (entry === "folder") continue;
    await IOUtils.write(path, entry.bytes);
    await IOUtils.setModificationTime(path, entry.modified);
  }
  return {
    root,
    store,
    oldFolder,
    receipt: join(oldFolder, "imported.json"),
    time: Date.parse("2026-12-28T09:00:00.000Z"),
    layout,
    ...(!plain && {
      former: {
        store: join(data, "citation-tracker"),
        profile: join(profile, "citation-tracker"),
        device: join(device, "Citation Tracker"),
      },
    }),
  };
}

/** The folders under the names that they have now. */
export const foldersNow = (at: Place): Folders => ({
  store: at.store.directory,
  profile: PathUtils.parent(at.oldFolder)!,
  device: PathUtils.parent(at.store.deviceMarker)!,
});

/** The same computer as one sees it when these folders have their former names. */
export function underFormer(at: Place, folders: readonly Folder[]): Place {
  const now = foldersNow(at);
  const of = (folder: Folder) =>
    folders.includes(folder) ? at.former![folder] : now[folder];
  const oldFolder = join(of("profile"), "local-state-v1");
  const store = {
    ...at.store,
    directory: of("store"),
    deviceMarker: join(of("device"), "device-id"),
  };
  // One clock, whichever of the two a test moves.
  Object.defineProperty(store, "time", {
    enumerable: true,
    get: () => at.store.time,
    set: (time: number) => (at.store.time = time),
  });
  return {
    ...at,
    store,
    oldFolder,
    receipt: join(oldFolder, "imported.json"),
  };
}

/** Everything below a folder, empty folders too. SQLite's shared memory is no content. */
export async function treeOf(folder: string): Promise<Tree> {
  const tree: Tree = new Map();
  const walk = async (path: string, prefix: string) => {
    for (const child of await IOUtils.getChildren(path)) {
      const name = prefix + PathUtils.filename(child);
      const { type, lastModified } = await IOUtils.stat(child);
      if (type === "directory") {
        tree.set(name, "folder");
        await walk(child, `${name}/`);
      } else if (!name.endsWith("-shm"))
        tree.set(name, {
          bytes: await IOUtils.read(child),
          modified: lastModified!,
        });
    }
  };
  if (await IOUtils.exists(folder)) await walk(folder, "");
  return tree;
}

/** Exactly what a process that is killed now leaves, as a computer of its own. */
export async function killedNow(at: Place): Promise<Place> {
  const copy = await place(await treeOf(at.root), at.layout);
  copy.time = at.time;
  copy.store.time = at.store.time;
  return copy;
}

/** All that was there is there with the same bytes, and no file was written again with what
 * it held. Other files may be new. */
export async function assertKept(
  folder: string,
  before: Tree,
  what: string,
): Promise<void> {
  const after = await treeOf(folder);
  for (const [name, entry] of before) {
    const now = after.get(name);
    if (!now || entry === "folder" || now === "folder") {
      assert.equal(now, entry, `${what}: ${name}`);
      continue;
    }
    assert.isTrue(
      sameBytes(now.bytes, entry.bytes),
      `${what}: the bytes of ${name}`,
    );
    assert.equal(
      now.modified,
      entry.modified,
      `${what}: ${name} was not written again`,
    );
  }
}

/** Nothing was written, created, moved or removed. */
export async function assertSameTree(
  folder: string,
  before: Tree,
  what: string,
): Promise<void> {
  assert.deepEqual(
    [...(await treeOf(folder)).keys()].sort(),
    [...before.keys()].sort(),
    `${what}: the files and folders`,
  );
  await assertKept(folder, before, what);
}

/** Long before any test, so that a file that is written again shows it. */
const LONG_AGO = Date.parse("2026-11-01T00:00:00.000Z");

export async function writeFile(path: string, text: string): Promise<void> {
  await IOUtils.makeDirectory(PathUtils.parent(path)!, {
    createAncestors: true,
    ignoreExisting: true,
  });
  await IOUtils.writeUTF8(path, text);
  await IOUtils.setModificationTime(path, LONG_AGO);
}

/** What 0.21.0 left in `local-state-v1`, by its real names. The contents are made up: the
 * start looks at what is there and never into it. The name of a backup is a hash of 64
 * characters, here shorter, because Windows takes no path above 260. */
export const OLD_FILES: Record<string, string> = {
  "current.json":
    '{"format":"citation-tracker-local-state-pointer","storageVersion":1}',
  "generations/11111111-1111-4111-8111-111111111111/manifest.json":
    '{"format":"citation-tracker-local-state-manifest","storageVersion":1}',
  "generations/11111111-1111-4111-8111-111111111111/citation-state.json":
    '{"items":{}}',
  [`migration/${"a".repeat(40)}/monitored-papers.json`]: '{"papers":[]}',
};

export async function addOldFiles(at: Place): Promise<void> {
  for (const [name, text] of Object.entries(OLD_FILES))
    await writeFile(join(at.oldFolder, ...name.split("/")), text);
}

/**
 * A computer with the folders of production, by the names that they had until 0.25.0 and
 * that data of 0.21.0 have: what `hooks.ts` does before the start knows no others. Zotero
 * runs in a profile and a data folder of the test run; nothing of the plugin may be there
 * yet, and `endAll` removes what the test leaves.
 */
export async function productionPlace(): Promise<Place> {
  const at = await place();
  at.oldFolder = join(
    PathUtils.profileDir,
    "citation-tracker",
    "local-state-v1",
  );
  at.receipt = join(at.oldFolder, "imported.json");
  at.store.directory = join(Zotero.DataDirectory.dir, "citation-tracker");
  await reserve(ownFolders(at));
  return at;
}

/**
 * A computer with the real places of production in the data folder and the profile of the
 * test run, by both names. The id of the computer stays in the folder of the test: its real
 * place is the user's own.
 */
export async function renamedProductionPlace(): Promise<Place> {
  const at = await place(undefined, "renamed");
  const now = join(PathUtils.profileDir, "zotero-craft");
  at.oldFolder = join(now, "local-state-v1");
  at.receipt = join(at.oldFolder, "imported.json");
  at.store.directory = join(Zotero.DataDirectory.dir, "zotero-craft");
  at.former!.store = join(Zotero.DataDirectory.dir, "citation-tracker");
  at.former!.profile = join(PathUtils.profileDir, "citation-tracker");
  await reserve([
    at.store.directory,
    now,
    at.former!.store,
    at.former!.profile,
  ]);
  return at;
}

const production = new Set<string>();

/** Folders of production that this test makes, and `endAll` removes. */
async function reserve(paths: string[]): Promise<void> {
  for (const path of paths) {
    assert.equal(await lookAt(path), "NotFoundError", `${path} is free`);
    production.add(path);
  }
}

/** Where the start looks, and what it may touch. */
export const ownFolders = (at: Place): string[] => [
  at.oldFolder,
  at.store.directory,
  `${at.store.directory}.importing`,
];

/* ------------------------------------------------------------- the store --- */

/**
 * A store with papers, citations, a mark and a monitored collection, closed. `linked`: to an
 * account, with changes that are not sent yet; they are what nobody can give back.
 */
export async function addStore(at: Place, linked = true): Promise<void> {
  const store = await openStore(at.store);
  if (linked) await store.setAccount(ACCOUNT);
  await findAlerts(store, at.store, PAPER_A, ["W1", "W2"]);
  await store.write({ collections: [{ path: COLLECTION_A, monitored: true }] });
  await store.close();
}

/** The identity of the store and all that it holds, read from a copy of its files. */
export async function heldIn(at: Place) {
  const copy = await copyOf(at.store);
  const store = await openStore(copy, { expectExisting: true });
  const state = await stateOf(store);
  await store.close();
  const { meta } = await contentOf(await filesOf(at.store.directory));
  const id = meta.filter((row) => /^'store'/.test(row));
  assert.lengthOf(id, 1, "the store has one identity");
  return { id: id[0], state };
}

/** The user's change that only this computer has: one more paper with its citations. */
export async function change(
  at: Place,
  runtime: TrackerRuntime,
): Promise<void> {
  await runtime.recordCheck(check(at.store, PAPER_A, ["W1"]));
  at.store.time += 60_000;
  await runtime.recordCheck(check(at.store, PAPER_A, ["W1", "W7"]));
  await runtime.write({
    collections: [{ path: COLLECTION_A, monitored: true }],
  });
}

/* ----------------------------------------------------------- the receipt --- */

/** The receipt of a new start: these names and no other, and the format as it is called
 * since 0.26.0 (NEW_NAMES_DESIGN.md). */
export async function assertNewReceipt(at: Place, time = at.time) {
  assert.isTrue(await IOUtils.exists(at.receipt), "a receipt was written");
  assert.deepEqual(JSON.parse(await IOUtils.readUTF8(at.receipt)) as unknown, {
    format: "zotero-craft-import",
    version: 2,
    generationId: null,
    revision: 0,
    importedAt: iso(time),
    leftOut: [],
  });
}

/** The file or folder for the moments in which a test cannot wait. */
export function fileAt(path: string): nsIFile {
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  return file;
}

/** Under either name of its folder. */
const receiptThere = (at: Place): boolean =>
  fileAt(at.receipt).exists() ||
  (!!at.former && fileAt(underFormer(at, ["profile"]).receipt).exists());

/* ------------------------------------------------------------- the start --- */

type Choice = Extract<StoreOpening, { kind: "choice" }>;
type Answer = "restore" | "empty" | "cancel";
export type Step = FirstStartStep | StoreStep;

export interface Options {
  /** The answers to the questions, one after the other; then the window is closed. */
  answers?: (Answer | ((opening: Choice) => Promise<Answer>))[];
  onStep?(step: Step): Promise<void>;
}

/** A notice without the folder that it names, which `Start.folders` keeps. */
type Told = FirstStartNotice extends infer Notice
  ? Notice extends unknown
    ? Omit<Notice, "folder">
    : never
  : never;

/** Everything of a start that a user or a caller sees, for one comparison. */
export interface Outcome {
  kind: RuntimeStart["kind"];
  /** Of a start that opened nothing. */
  reason?: string;
  notices: Told[];
  /** The messages that the user saw beside the notices. */
  messages: string[];
  questions: string[];
  synchronized: boolean[];
}

let prompts: Prompts | undefined;

/** Stands in for the windows of Zotero until `endAll`, whose closing it answers. */
export function answerPrompts(): Prompts {
  prompts = new Prompts(() => 1);
  return prompts;
}

export class Start {
  readonly notices: Told[] = [];
  /** The folder of the store that each message about it names. */
  readonly folders: string[] = [];
  /** The id of the computer, each time the synchronization began. */
  readonly deviceIds: string[] = [];
  /** The problem that each question named. */
  readonly questions: string[] = [];
  readonly steps: Step[] = [];
  /** Whether the receipt stood there, each time the synchronization began. */
  readonly synchronized: boolean[] = [];
  readonly environment: FirstStartEnvironment;
  result!: Promise<RuntimeStart>;
  private readonly alertsBefore = prompts!.alerts.length;

  constructor(
    private readonly at: Place,
    { answers = [], onStep }: Options = {},
  ) {
    const left = [...answers];
    const step = async (name: Step) => {
      this.steps.push(name);
      await onStep?.(name);
    };
    at.store.onStep = step;
    this.environment = {
      // Copies: the test goes on with the paths that it knows, whatever the start does.
      store: { ...at.store },
      ...(at.former && { former: { ...at.former } }),
      firstStart: {
        oldFolder: at.oldFolder,
        receipt: at.receipt,
        now: () => at.time,
        step,
      },
      choose: async (opening) => {
        this.questions.push(opening.problem);
        const answer = left.shift() ?? "cancel";
        return typeof answer === "function" ? answer(opening) : answer;
      },
      notify: (notice) => {
        if (notice.kind === "store-stopped") {
          const { kind, reason, folder } = notice;
          this.folders.push(folder);
          this.notices.push({ kind, reason });
        } else this.notices.push(notice);
      },
      synchronize: (_, deviceId) => {
        this.synchronized.push(receiptThere(at));
        this.deviceIds.push(deviceId);
        return { stop() {} };
      },
    };
  }

  async outcome(): Promise<Outcome> {
    const result = await this.result;
    // Which of two names it is, folderNames.test.ts says.
    const { store, former } = this.at;
    for (const folder of this.folders)
      assert.include(
        [store.directory, ...(former ? [former.store] : [])],
        folder,
        "the message names the store's folder",
      );
    return {
      ...(result.kind === "inert" ? result : { kind: result.kind }),
      notices: this.notices,
      messages: prompts!.alerts.slice(this.alertsBefore),
      questions: this.questions,
      synchronized: this.synchronized,
    };
  }

  async runtime(): Promise<TrackerRuntime> {
    const result = await this.result;
    if (result.kind !== "running")
      throw new Error(`Expected a running store: ${result.reason}`);
    return result.runtime;
  }
}

export function begin(at: Place, options?: Options): Start {
  const start = new Start(at, options);
  start.result = startTrackerRuntime(start.environment);
  return start;
}

/** The store runs, nobody was asked or told anything, and the receipt stood there before
 * the synchronization began. */
export const RUNNING: Outcome = {
  kind: "running",
  notices: [],
  messages: [],
  questions: [],
  synchronized: [true],
};
export const inert = (reason: string, ...notices: Told[]): Outcome => ({
  kind: "inert",
  reason,
  notices,
  messages: [],
  questions: [],
  synchronized: [],
});
export const OLD_DATA = inert("old-data", { kind: "old-data" });
export const FAILED: Told = { kind: "store-stopped", reason: "failed" };
export const LOOK_FAILED = inert("look-failed", FAILED);
export const RECEIPT_FAILED = inert("receipt-failed", FAILED);

/** Holds a start at a step. `reached` rejects when the start ends without it. */
export function holdAt(step: Step) {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = false;
  return {
    onStep: async (name: Step) => {
      if (name !== step || held) return;
      held = true;
      enter();
      await released;
    },
    reached: (start: Start) =>
      Promise.race([
        entered,
        start.outcome().then((outcome) => {
          throw new Error(
            `The start never came to ${step}: ${JSON.stringify(outcome)}`,
          );
        }),
      ]),
    release,
  };
}

/** Runs `action` at the first pass of a step. An error of it belongs to the test: passed on,
 * it would be a failure of the start. */
export function onceAt(step: Step, action: () => Promise<unknown>) {
  let passed = false;
  let failure: unknown;
  return {
    onStep: async (name: Step) => {
      if (name !== step || passed) return;
      passed = true;
      try {
        await action();
      } catch (error) {
        failure = error ?? new Error("The action failed.");
      }
    },
    /** The step was passed, and the action did what it had to do. */
    assertDone(): void {
      if (failure) throw failure;
      assert.isTrue(passed, `the start came to ${step}`);
    },
  };
}

/* -------------------------------------------------- refusals of the system --- */

const refusals = new Set<() => Promise<void>>();

interface Program {
  stdin: { close(): Promise<void> };
  stdout: { readString(): Promise<string> };
  wait(): Promise<{ exitCode: number }>;
  /** At once on Windows; elsewhere it asks first, and waits so long for the end. */
  kill(milliseconds: number): Promise<{ exitCode: number }>;
}
interface Subprocess {
  call(options: { command: string; arguments: string[] }): Promise<Program>;
}

/** Starts a program of the system. Mozilla's `Subprocess` does it without a window:
 * `nsIProcess`, and so Zotero's own `exec`, opens a terminal on the user's desktop for each
 * console program, also when Zotero is headless. */
function program(command: string, ...args: string[]): Promise<Program> {
  const { Subprocess } = ChromeUtils.importESModule(
    "resource://gre/modules/Subprocess.sys.mjs",
  ) as unknown as { Subprocess: Subprocess };
  return Subprocess.call({ command, arguments: args });
}

async function exitCodeOf(command: string, ...args: string[]): Promise<number> {
  const process = await program(command, ...args);
  // A pipe that nobody reads could hold the program.
  while (await process.stdout.readString());
  return (await process.wait()).exitCode;
}

async function run(command: string, ...args: string[]): Promise<void> {
  assert.equal(
    await exitCodeOf(command, ...args),
    0,
    `${command} ${args.join(" ")}`,
  );
}

const system32 = (...names: string[]): string =>
  join(Services.env.get("SystemRoot"), "System32", ...names);

/** A program with a PowerShell script that ends at its first error. */
const powerShell = (script: string): Promise<Program> =>
  program(
    system32("WindowsPowerShell", "v1.0", "powershell.exe"),
    ...["-NoProfile", "-NonInteractive", "-Command"],
    `$ErrorActionPreference = 'Stop'\n${script}`,
  );
const inPowerShell = (path: string) => `'${path.replaceAll("'", "''")}'`;

/** Waits until the program says that it `did` what it was started for. */
async function says(other: Program, did: string, what: string): Promise<void> {
  let said = "";
  while (!said.includes(did)) {
    const more = await other.stdout.readString();
    assert.isNotEmpty(more, `the other program ${what}: ${said}`);
    said += more;
  }
}

/**
 * Another process gives each of these folders its other name, by one call of the system for
 * each, and is killed when it has done the last: the files are what a Zotero leaves that is
 * killed there.
 */
export async function renameAndDie(
  names: ReadonlyMap<string, string>,
): Promise<void> {
  const other = Zotero.isWin
    ? await powerShell(
        `${[...names].map((pair) => `[IO.Directory]::Move(${pair.map(inPowerShell).join(", ")})`).join("\n")}
         [Console]::Out.WriteLine('renamed')
         [void][Console]::In.ReadLine()`,
      )
    : await program(
        "/bin/sh",
        "-c",
        'set -e; while [ $# -gt 0 ]; do mv "$1" "$2"; shift 2; done; echo renamed; read -r line',
        "sh",
        ...[...names].flat(),
      );
  try {
    await says(other, "renamed", `renames ${[...names.keys()].join(", ")}`);
  } finally {
    const { exitCode } = await other.kill(0);
    assert.notEqual(exitCode, 0, "the other program was killed");
  }
}

const accessRule = (...args: string[]): Promise<void> =>
  run(system32("icacls.exe"), ...args);

const EVERYONE = "*S-1-1-0";

/** Remembers how a refusal is taken back, by the test or at its end. */
function refusal(takeBack: () => Promise<void>): () => Promise<void> {
  const allow = async () => {
    if (refusals.delete(allow)) await takeBack();
  };
  refusals.add(allow);
  return allow;
}

/** A real rule of the file system, until the function it gives is called. */
async function refuse(
  folder: string,
  windows: string,
  mode: number,
): Promise<() => Promise<void>> {
  const allow = refusal(() =>
    Zotero.isWin
      ? accessRule(folder, "/remove:d", EVERYONE)
      : IOUtils.setPermissions(folder, 0o755, false),
  );
  if (Zotero.isWin) await accessRule(folder, "/deny", EVERYONE + windows);
  else await IOUtils.setPermissions(folder, mode, false);
  return allow;
}

const nameOf = (error: unknown): string => (error as Error).name;

/** What the system answers to a look: "there", or the name of its error. */
export const lookAt = (path: string): Promise<string> =>
  IOUtils.stat(path).then(() => "there", nameOf);

/** Refused, and so that Zotero's `IOUtils.exists` says that it is not there: only
 * `IOUtils.stat` tells the refusal from a missing file. */
async function assertRefused(path: string): Promise<void> {
  assert.equal(await lookAt(path), "NotAllowedError", `a look at ${path}`);
  assert.isFalse(await IOUtils.exists(path), "as if it was not there");
}

/** Nobody may look at anything in `folder`, `inside` for one. */
export async function refuseLooking(
  folder: string,
  inside: string,
): Promise<() => Promise<void>> {
  assert.equal(await lookAt(inside), "there");
  const allow = await refuse(folder, ":(OI)(CI)(RD,RA,REA)", 0);
  await assertRefused(inside);
  return allow;
}

/** Nobody may list `folder`. It can be seen itself, and so can a thing in it whose name
 * is known. */
export async function refuseListing(
  folder: string,
): Promise<() => Promise<void>> {
  const allow = await refuse(folder, ":(RD)", 0o300);
  assert.equal(await lookAt(folder), "there");
  assert.equal(
    await IOUtils.getChildren(folder).then(() => "listed", nameOf),
    "NotAllowedError",
    `the system refuses the list of ${folder}`,
  );
  return allow;
}

/**
 * Nobody may look at exactly these files or folders, while all that is beside them can be
 * seen. Windows has a rule for one file (it asks the folder when the file refuses, so the
 * list of the folder is refused too). Elsewhere the right to look belongs to the folder:
 * each of them becomes a link into a folder that nobody may enter, and comes back after.
 */
export async function refuseLooksAt(
  paths: string[],
): Promise<() => Promise<void>> {
  for (const path of paths) assert.equal(await lookAt(path), "there");
  const folders = [...new Set(paths.map((path) => PathUtils.parent(path)!))];
  let allow: () => Promise<void>;
  if (Zotero.isWin) {
    allow = refusal(async () => {
      for (const folder of folders)
        await accessRule(folder, "/remove:d", EVERYONE);
      for (const path of paths) await accessRule(path, "/remove:d", EVERYONE);
    });
    for (const path of paths)
      await accessRule(path, "/deny", `${EVERYONE}:(RA,REA)`);
    for (const folder of folders)
      await accessRule(folder, "/deny", `${EVERYONE}:(RD)`);
  } else {
    const locked = await temporaryFolder();
    const away = (path: string) => join(locked, PathUtils.filename(path));
    allow = refusal(async () => {
      await IOUtils.setPermissions(locked, 0o755, false);
      for (const path of paths) {
        // `mv` would put it over whatever a start has placed there meanwhile.
        const link = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        link.initWithPath(path);
        assert.isTrue(link.isSymlink(), `${path} was not moved or replaced`);
        await run("/bin/rm", path);
        await run("/bin/mv", away(path), path);
      }
    });
    for (const path of paths) {
      await run("/bin/mv", path, away(path));
      await run("/bin/ln", "-s", away(path), path);
    }
    await IOUtils.setPermissions(locked, 0, false);
  }
  for (const path of paths) await assertRefused(path);
  for (const folder of folders)
    assert.equal(await lookAt(folder), "there", `${folder} can be seen`);
  return allow;
}

/** Nobody may read this file, which can be seen: another program holds it on Windows, and
 * elsewhere it has no right to be read. */
export async function refuseReading(
  path: string,
): Promise<() => Promise<void>> {
  let allow: () => Promise<void>;
  if (Zotero.isWin) {
    const release = await makeUnreadable(path, 0);
    allow = refusal(async () => release());
  } else allow = await refuse(path, "", 0);
  assert.equal(await lookAt(path), "there");
  assert.equal(
    await IOUtils.readUTF8(path).then(
      () => "read",
      () => "refused",
    ),
    "refused",
  );
  return allow;
}

/** Nobody may create a file or a folder in `folder`; all that is there can be read. */
export async function refuseCreating(
  folder: string,
): Promise<() => Promise<void>> {
  const allow = await refuse(folder, ":(WD,AD)", 0o555);
  assert.equal(
    await IOUtils.writeUTF8(join(folder, "test"), "x").then(
      () => "written",
      nameOf,
    ),
    "NotAllowedError",
    `the system refuses a new file in ${folder}`,
  );
  await IOUtils.getChildren(folder);
  return allow;
}

/** Whether the system gives this folder another name beside its old one. */
function canRename(folder: string): boolean {
  const name = `${PathUtils.filename(folder)} tried`;
  try {
    fileAt(folder).renameTo(null as never, name);
  } catch {
    return false;
  }
  fileAt(join(PathUtils.parent(folder)!, name)).renameTo(
    null as never,
    PathUtils.filename(folder),
  );
  return true;
}

/** Another program has this file open, and lets others read and write it but not remove
 * or rename it, as a virus scanner or a backup does. Windows only. */
async function heldByAnother(path: string): Promise<() => Promise<void>> {
  const other = await powerShell(
    `$file = [IO.File]::Open(${inPowerShell(path)}, 'Open', 'Read', 'ReadWrite')
     [Console]::Out.WriteLine('held')
     [void][Console]::In.ReadLine()
     $file.Dispose()`,
  );
  // The end of its input ends it, also when this Zotero is killed.
  const allow = refusal(async () => {
    await other.stdin.close();
    assert.equal((await other.wait()).exitCode, 0, "the other program ended");
  });
  await says(other, "held", `holds ${path}`);
  return allow;
}

/**
 * The system refuses another name for each of these folders, while all in them can be read
 * and written: on Windows another program holds a file of it, elsewhere the folder around
 * it takes no change.
 */
export async function refuseRenaming(
  folders: { folder: string; file: string }[],
): Promise<() => Promise<void>> {
  const allows: (() => Promise<void>)[] = [];
  if (Zotero.isWin)
    for (const { file } of folders) allows.push(await heldByAnother(file));
  else
    for (const around of new Set(
      folders.map(({ folder }) => PathUtils.parent(folder)!),
    ))
      allows.push(await refuse(around, "", 0o555));
  for (const { folder } of folders)
    assert.isFalse(canRename(folder), `the system refuses to rename ${folder}`);
  return async () => {
    for (const allow of allows) await allow();
    for (const { folder } of folders)
      if (await IOUtils.exists(folder))
        assert.isTrue(canRename(folder), `${folder} can be renamed again`);
  };
}

/** A link to a folder: a junction on Windows, which needs no right of its own, and a
 * symbolic link elsewhere. `endAll` removes the link by either name, not what it leads to. */
export async function makeLink(
  link: string,
  target: string,
  otherName: string,
): Promise<void> {
  if (Zotero.isWin)
    await run(system32("cmd.exe"), "/d", "/c", "mklink", "/J", link, target);
  else await run("/bin/ln", "-s", target, link);
  refusal(async () => {
    for (const path of [link, otherName])
      if (await isLink(path))
        if (Zotero.isWin)
          await run(system32("cmd.exe"), "/d", "/c", "rmdir", path);
        else await run("/bin/rm", path);
  });
}

/** Whether a link has this name, also one that leads nowhere. `nsIFile` does not take a
 * junction for a link. */
export async function isLink(path: string): Promise<boolean> {
  if (Zotero.isWin)
    return !(await exitCodeOf(
      system32("fsutil.exe"),
      "reparsepoint",
      "query",
      path,
    ));
  try {
    return fileAt(path).isSymlink();
  } catch {
    return false;
  }
}

/* --------------------------------------------- connections that do not close --- */

type Closing = "wrapped" | "native";
type Wrapped = { close(): Promise<void> };
type Blocker = () => Promise<void>;
const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
) as unknown as {
  Sqlite: {
    wrapStorageConnection(options: {
      connection: mozIStorageAsyncConnection;
    }): Promise<Wrapped>;
    shutdown: {
      addBlocker(name: string, blocker: Blocker): void;
      removeBlocker(blocker: Blocker): void;
    };
  };
};

function isOpen(native: mozIStorageAsyncConnection): boolean {
  try {
    native.createAsyncStatement("SELECT 1").finalize();
    return true;
  } catch {
    return false;
  }
}

/**
 * Between `refuse` and `allow` the connections of the store, or only those to the file
 * that `refuse` names, fail to close: the one that
 * `Sqlite.sys.mjs` wraps, the native one of the system below it, or both. A substitute,
 * because nothing here makes a real one fail: the wrapped one closes and then reports an
 * error, the native one reports an error and stays open. All else is the real connection.
 */
export function closingFails(what: readonly Closing[]) {
  let refusing = false;
  let only: string | undefined;
  const failed = new Set<Closing>();
  /** Each native connection with the path of its file. */
  const natives = new Map<mozIStorageAsyncConnection, string>();
  const realOf = new Map<unknown, mozIStorageAsyncConnection>();
  const blockers = new Set<Blocker>();
  const fails = (one: Closing, path?: string) => {
    if (!refusing || !what.includes(one)) return false;
    if (only !== undefined && path !== only) return false;
    failed.add(one);
    return true;
  };

  /** What the store gets for a native connection. */
  const standIn = (
    native: mozIStorageAsyncConnection,
    path: string,
  ): object => {
    natives.set(native, path);
    const own: Record<PropertyKey, unknown> = {
      QueryInterface: () => proxy,
      asyncClose: (callback: (status: number) => void) => {
        if (fails("native", path)) callback(Cr.NS_ERROR_FAILURE!);
        else native.asyncClose(callback as never);
      },
    };
    const proxy: object = new Proxy(own, {
      get(_, name) {
        if (name in own) return own[name];
        const value = (native as unknown as typeof own)[name];
        return typeof value === "function" ? value.bind(native) : value;
      },
    });
    realOf.set(proxy, native);
    return proxy;
  };

  // `Prompts` stands in for all of `Services` already, and takes no new member.
  const services = Services;
  const own = Object.getOwnPropertyDescriptor(globalThis, "Services")!;
  const { wrapStorageConnection } = Sqlite;
  const { addBlocker } = Sqlite.shutdown;
  const undo = () => {
    Object.defineProperty(globalThis, "Services", own);
    Sqlite.wrapStorageConnection = wrapStorageConnection;
    Sqlite.shutdown.addBlocker = addBlocker;
  };
  const storage = {
    openAsyncDatabase(...values: unknown[]) {
      const answer = values.pop() as (status: number, value: unknown) => void;
      const { path } = values[0] as nsIFile;
      const real = services.storage as unknown as {
        openAsyncDatabase(...values: unknown[]): void;
      };
      real.openAsyncDatabase(
        ...values,
        (status: number, value: nsISupports | null) =>
          answer(
            status,
            Components.isSuccessCode(status) && value
              ? standIn(
                  value.QueryInterface!(Ci.mozIStorageAsyncConnection),
                  path,
                )
              : value,
          ),
      );
    },
  };
  Object.defineProperty(globalThis, "Services", {
    configurable: true,
    value: new Proxy({} as typeof services, {
      get: (_, name) =>
        name === "storage"
          ? storage
          : (Reflect.get(services, name, services) as unknown),
    }),
  });
  Sqlite.wrapStorageConnection = async ({ connection }) => {
    const native = realOf.get(connection) ?? connection;
    const wrapped = await wrapStorageConnection.call(Sqlite, {
      connection: native,
    });
    return Object.create(wrapped, {
      close: {
        value: async () => {
          await wrapped.close();
          if (fails("wrapped", natives.get(native)))
            throw new Error("A failure of the test");
        },
      },
    }) as Wrapped;
  };
  Sqlite.shutdown.addBlocker = (name, blocker) => {
    addBlocker.call(Sqlite.shutdown, name, blocker);
    blockers.add(blocker);
  };

  const allow = () => (refusing = false);
  return {
    refuse: (path?: string) => {
      refusing = true;
      only = path;
    },
    allow,
    /** Those that were to close and failed. */
    failed: () => [...failed].sort(),
    /** How many of the native connections are open, to one file or to any. */
    open: (path?: string) =>
      [...natives].filter(
        ([native, file]) =>
          (path === undefined || file === path) && isOpen(native),
      ).length,
    /** Nothing of the store that did not close is left for the next cases. */
    async end(): Promise<void> {
      allow();
      undo();
      for (const blocker of blockers) Sqlite.shutdown.removeBlocker(blocker);
      for (const native of natives.keys())
        if (isOpen(native))
          await new Promise<void>((resolve) =>
            native.asyncClose((() => resolve()) as never),
          );
    },
  };
}

/* -------------------------------------------------- Zotero's preferences --- */

/** The seven parts of the old state, by the names of 0.21.0. */
export const OLD_PREFERENCES = [
  "monitoredPapers",
  "monitoredCollections",
  "citationState",
  "citationCoverageState",
  "syncCanonicalState",
  "syncDocumentId",
  "syncLogicalClockState",
];
const branch = () => Services.prefs.getBranch(`${config.prefsPrefix}.`);

/** The preferences of the plugin with a value of the user, as Zotero has them. The real
 * ones: Zotero runs in a profile of the test run. */
export function userPreferences(): Map<string, unknown> {
  const own = branch();
  return new Map(
    own
      .getChildList("")
      .filter((name) => own.prefHasUserValue(name))
      .sort()
      .map((name) => [
        name,
        Zotero.Prefs.get(`${config.prefsPrefix}.${name}`, true),
      ]),
  );
}

export function setOldPreference(name: string, value: string): void {
  branch().setStringPref(name, value);
  assert.isTrue(branch().prefHasUserValue(name), `${name} has a value`);
}

/** Gives the preferences the values that they had. */
export function restorePreferences(before: Map<string, unknown>): void {
  for (const name of userPreferences().keys())
    if (!before.has(name)) branch().clearUserPref(name);
  for (const [name, value] of before)
    Zotero.Prefs.set(
      `${config.prefsPrefix}.${name}`,
      value as string | number | boolean,
      true,
    );
}

/* --------------------------------------------------------------- the end --- */

/**
 * Stops the runtime, takes back what the system refuses, and removes every file. What
 * cannot be ended fails the case. After a case that failed already it is only told: a start
 * at fault can leave a store open, which holds its files, and a hook that fails would end
 * the suite and hide every later case. The test runner removes what is left.
 */
export async function endAll(this: Mocha.Context): Promise<void> {
  try {
    await endEverything();
  } catch (error) {
    if (this.currentTest?.state !== "failed") throw error;
    Zotero.debug(`Not ended after a failed case: ${String(error)}`);
  }
}

async function endEverything(): Promise<void> {
  try {
    await stopTrackerRuntime();
  } finally {
    try {
      for (const allow of [...refusals]) await allow();
    } finally {
      prompts?.end();
      prompts = undefined;
      for (const path of production)
        await IOUtils.remove(path, { recursive: true, ignoreAbsent: true });
      production.clear();
      await cleanUp();
    }
  }
}
