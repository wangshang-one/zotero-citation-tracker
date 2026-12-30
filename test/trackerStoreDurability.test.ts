/**
 * Promises of the local store that its public contract does not show: the
 * durable order of its writes, a failed append, commit or new copy, a full disk
 * and an unreadable file at the startup gate, its temporary files, the moves into
 * the folder aside, the shutdown blocker and the repair of stored unread counts.
 *
 * The expected results come from the plan and the contract. To see them, these
 * tests rely on six facts about the code, and fail loudly when one changes:
 * - it opens every connection with `Services.storage.openAsyncDatabase`;
 * - it reads, writes, copies, moves and removes its files with `IOUtils`;
 * - it checks a new copy through a connection to that file;
 * - it registers its blockers at `Sqlite.shutdown`, and their names begin with
 *   "Zotero Craft";
 * - it stores a paper's count in the column `unread` of the table `papers`;
 * - it stores a mark as JSON with its stamp in the column `mark` of `works`.
 */
import { assert } from "chai";
import {
  STORE_FILES,
  type LogEntry,
  type RecordBatch,
  type StoreStep,
  type TrackerStore,
} from "../src/modules/trackerStore/contract";
import { assertRejects } from "./assertRejects";
import {
  ACCOUNT,
  COLLECTION_A,
  COLLECTION_B,
  committedWal,
  DATABASE_DAMAGE,
  JOURNAL,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  LOW_WRITER,
  MINUTE,
  OTHER_ACCOUNT,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  START,
  PAGE_FAULTS,
  addSharedMemory,
  answerOfRestore,
  asideOf,
  assertCounts,
  assertKept,
  assertNothingLeftOver,
  assertUnchanged,
  assertUndecided,
  canMakeUnreadable,
  cancel,
  check,
  cleanUp,
  closeIntoOneFile,
  connect,
  contentOf,
  copyOf,
  damageLine,
  damagePages,
  disconnect,
  environment,
  expectChoice,
  expectOpen,
  expectStopped,
  failAt,
  filesOf,
  findAlerts,
  iso,
  journalOf,
  killsDuring,
  makeUnreadable,
  mergedBatches,
  normalized,
  offered,
  open,
  openOrRestore,
  openStore,
  pathOf,
  putDatabaseBack,
  readDatabase,
  readLog,
  assertSound,
  recordsOf,
  restore,
  sameBytes,
  startEmpty,
  stateOf,
  temporaryFiles,
  temporaryFolder,
  walOf,
  watched,
  withConnection,
  writeFiles,
  type TestEnvironment,
} from "./trackerStoreFixtures";

/* ----------------------------------------------------------- observation --- */

type Callable = (...values: unknown[]) => unknown;
/** What the code registered: a function that waits, or a promise. */
type Blocker = unknown;

interface FileEvent {
  /** The file that has new content now, or will have it when `ended` is set. */
  target: string;
  /** The file that was copied or moved. */
  source?: string;
  action: "write" | "append" | "copy" | "move";
  /** The whole content of `target` was flushed when the call ended. */
  durable: boolean;
  /** Places in one common order of all begun and ended calls. */
  begun: number;
  ended?: number;
}

/** A call of `IOUtils` that the store is about to make. */
interface FileCall {
  name: string;
  path: string;
  /** Where a copy or a move goes. */
  target?: string;
  values: unknown[];
}

interface OpenedDatabase {
  path: string;
  writable: boolean;
  native: mozIStorageAsyncConnection;
}

interface Observed {
  events: FileEvent[];
  /** Every path that a call or a connection named. */
  paths: Set<string>;
  /** The file whose content this one has as a copy, or the file itself. */
  origin(path: string): string;
  /** The last change of this file was flushed, and it covered all of it. */
  durable(path: string): boolean;
  /** The store's connections that are open now, to one file or to any. */
  connections(path?: string): OpenedDatabase[];
  /** The plugin's shutdown blockers that were registered and not removed. */
  blockers(): Blocker[];
  /** Runs after a file call has ended, before the store is told so. */
  onEnded?: (event: FileEvent) => Promise<void>;
  /** Runs before each file call; what it throws is what the store gets. Calls that
   * it makes itself do not come back to it. */
  onCall?: (call: FileCall) => Promise<void>;
  /** Asked at each look of the store at a file: whether it is there, what it is and
   * what Windows says of it. An error that it returns is what the system says instead. */
  onLook?: (path: string, name: string) => unknown;
  /** Runs before a connection is opened; a status it returns is the failure that
   * the store gets, and nothing is opened. */
  onOpening?: (path: string) => Promise<number | undefined>;
  /** Runs on each new connection, before the store gets it. */
  onConnection?: (opened: OpenedDatabase) => Promise<void>;
}

const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
) as unknown as {
  Sqlite: { shutdown: Record<"addBlocker" | "removeBlocker", Callable> };
};

/** The first column of every row that a connection of the store answers. */
function ask(
  native: mozIStorageAsyncConnection,
  sql: string,
): Promise<unknown[]> {
  const statement = native.createAsyncStatement(sql);
  return new Promise<unknown[]>((resolve, reject) => {
    const values: unknown[] = [];
    let failure: mozIStorageError | undefined;
    statement.executeAsync({
      handleResult(result) {
        for (let row = result.getNextRow(); row; row = result.getNextRow())
          values.push(row.getResultByIndex(0));
      },
      handleError(error) {
        failure = error;
      },
      handleCompletion() {
        if (failure) reject(new Error(`${sql}: ${failure.message}`));
        else resolve(values);
      },
    });
  }).finally(() => statement.finalize());
}

/** A closed connection refuses a new statement. */
function isOpen(native: mozIStorageAsyncConnection): boolean {
  try {
    native.createAsyncStatement("SELECT 1").finalize();
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `action` while the real calls of the store are recorded. Every call still
 * does its work. The connections of the tests themselves are not recorded,
 * because `Sqlite.sys.mjs` opens them in a scope of its own.
 */
async function observing<T>(
  action: (seen: Observed) => Promise<T>,
): Promise<T> {
  const opened: OpenedDatabase[] = [];
  const blockers = new Set<Blocker>();
  const flushed = new Map<string, boolean>();
  const failures: unknown[] = [];
  const copiedFrom = new Map<string, string>();
  let place = 0;
  /** A hook of the test has its turn: the calls now are its own. */
  let asking = false;
  const seen: Observed = {
    events: [],
    paths: new Set(),
    origin: (path) => {
      let origin = path;
      for (let next = copiedFrom.get(path); next; next = copiedFrom.get(next))
        origin = next;
      return origin;
    },
    durable: (path) => flushed.get(path) === true,
    connections: (path) =>
      opened.filter(
        (one) =>
          (path === undefined || one.path === path) && isOpen(one.native),
      ),
    blockers: () => [...blockers],
  };
  /** An error of a test's own look must not become a failure of the store. */
  const look = async (call: () => Promise<void> | undefined) => {
    const asked = asking;
    asking = true;
    try {
      await call();
    } catch (error) {
      failures.push(error);
    } finally {
      asking = asked;
    }
  };
  const undo: (() => void)[] = [];
  const replace = (owner: object, name: string, replacement: unknown) => {
    const members = owner as Record<string, unknown>;
    const original = members[name];
    members[name] = replacement;
    undo.push(() => (members[name] = original));
    if (members[name] !== replacement)
      throw new Error(`${name} cannot be observed on this platform.`);
  };
  const wrap = (
    owner: object,
    name: string,
    make: (call: Callable) => Callable,
  ) => {
    const original = (owner as Record<string, Callable>)[name];
    replace(
      owner,
      name,
      make((...values) => Reflect.apply(original, owner, values)),
    );
  };

  /** Gives the test its turn before a call that the store makes. */
  const announced = async (call: FileCall) => {
    if (asking) return;
    const { tmpPath } = (call.values[2] ?? {}) as { tmpPath?: string };
    for (const path of [call.path, call.target, tmpPath])
      if (path) seen.paths.add(path);
    asking = true;
    try {
      await seen.onCall?.(call);
    } finally {
      asking = false;
    }
  };
  const recorded = async (
    target: string,
    kind: FileEvent["action"],
    durable: boolean,
    call: () => unknown,
    source?: string,
  ): Promise<unknown> => {
    const event: FileEvent = {
      target,
      source,
      action: kind,
      durable,
      begun: ++place,
    };
    seen.events.push(event);
    flushed.delete(target);
    const result = await call();
    flushed.set(target, durable);
    copiedFrom.delete(target);
    if (kind === "copy") copiedFrom.set(target, source!);
    event.ended = ++place;
    await look(() => seen.onEnded?.(event));
    return result;
  };
  // `flush` writes the whole file through, also what was appended before.
  const writing =
    (name: string) =>
    (call: Callable): Callable =>
    (...values) => {
      const path = values[0] as string;
      const options = values[2] as { flush?: boolean; mode?: string };
      return recorded(
        path,
        options?.mode?.startsWith("append") ? "append" : "write",
        options?.flush === true,
        async () => {
          await announced({ name, path, values });
          return call(...values);
        },
      );
    };

  try {
    for (const name of ["write", "writeUTF8", "writeJSON"])
      wrap(IOUtils, name, writing(name));
    for (const name of ["read", "readUTF8", "stat", "remove"])
      wrap(IOUtils, name, (call) => async (...values) => {
        await announced({ name, path: values[0] as string, values });
        return call(...values);
      });
    for (const name of ["stat", "exists", "getWindowsAttributes"]) {
      // Only Windows has the last one.
      if (!(name in IOUtils)) continue;
      wrap(IOUtils, name, (call) => async (...values) => {
        const refusal = asking
          ? undefined
          : seen.onLook?.(values[0] as string, name);
        if (!refusal) return call(...values);
        // A refused look is a missing file for `exists`, which never says why.
        if (name === "exists") return false;
        throw refusal;
      });
    }
    wrap(IOUtils, "copy", (call) => (...values) => {
      const [path, target] = values as string[];
      return recorded(
        target,
        "copy",
        false,
        async () => {
          await announced({ name: "copy", path, target, values });
          return call(...values);
        },
        path,
      );
    });
    // A moved file is as durable as it was under its old name.
    wrap(IOUtils, "move", (call) => (...values) => {
      const [path, target] = values as string[];
      const durable = flushed.get(path) === true;
      return recorded(
        target,
        "move",
        durable,
        async () => {
          await announced({ name: "move", path, target, values });
          flushed.delete(path);
          return call(...values);
        },
        path,
      );
    });

    wrap(Sqlite.shutdown, "addBlocker", (call) => (...values) => {
      const result = call(...values);
      // Modules of Zotero register theirs here too, at their first use.
      if (String(values[0]).startsWith("Zotero Craft")) blockers.add(values[1]);
      return result;
    });
    wrap(Sqlite.shutdown, "removeBlocker", (call) => (blocker) => {
      const result = call(blocker);
      blockers.delete(blocker);
      return result;
    });

    const storage = Services.storage;
    const openDatabase = (...values: unknown[]) => {
      const [file, flags] = values as [nsIFile, number];
      // Zotero's own databases, such as formhistory.sqlite, lie in the profile.
      // No store of a test does.
      if (file.path.startsWith(PathUtils.profileDir))
        return (storage.openAsyncDatabase as Callable)(...values);
      const answer = values.at(-1) as (status: number, value: unknown) => void;
      const receive = async (status: number, value: unknown) => {
        if (Components.isSuccessCode(status) && value) {
          const one: OpenedDatabase = {
            path: file.path,
            writable: !(flags & Ci.mozIStorageService.OPEN_READONLY!),
            native: (value as nsISupports).QueryInterface!(
              Ci.mozIStorageAsyncConnection,
            ),
          };
          opened.push(one);
          // It may change the file after an earlier flush.
          if (one.writable) flushed.delete(one.path);
          await look(() => seen.onConnection?.(one));
        }
        answer(status, value);
      };
      const begin = async () => {
        let refusal: number | undefined;
        await look(async () => {
          refusal = await seen.onOpening?.(file.path);
        });
        if (refusal !== undefined) return answer(refusal, null);
        (storage.openAsyncDatabase as Callable)(
          ...values.slice(0, -1),
          (status: number, value: unknown) => void receive(status, value),
        );
      };
      seen.paths.add(file.path);
      // An error that the platform throws at once reaches the store as a status.
      begin().catch(() => answer(Cr.NS_ERROR_FAILURE, null));
    };
    replace(Services, "storage", { openAsyncDatabase: openDatabase });

    const result = await action(seen);
    if (failures.length) throw failures[0];
    return result;
  } finally {
    for (const restoreOne of undo.reverse()) restoreOne();
  }
}

/** Some turns of real work in which a call that does not wait would go on. */
async function letOthersWork(env: TestEnvironment): Promise<void> {
  for (let round = 0; round < 5; round++)
    await readDatabase(pathOf(env, "database"), true);
}

/** Stops the store at `step` until it is released. */
function holdAt(env: TestEnvironment, step: StoreStep) {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  env.onStep = async (passed) => {
    if (passed !== step) return;
    env.onStep = undefined;
    reach();
    await released;
  };
  return { reached, release };
}

const manyCollections = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    path: `users/7/collections/${index.toString(36).toUpperCase().padStart(8, "0")}`,
    monitored: true,
  }));

/* ------------------------------------------------------ 1. durable order --- */

/** Every connection to the database that can write it, open at this moment. */
async function assertFullWal(
  seen: Observed,
  env: TestEnvironment,
  moment: string,
): Promise<void> {
  const writers = seen
    .connections(pathOf(env, "database"))
    .filter((one) => one.writable);
  assert.isNotEmpty(writers, `${moment}: the store's connection is observed`);
  for (const { native } of writers)
    assert.deepEqual(
      {
        synchronous: await ask(native, "PRAGMA synchronous"),
        journal: await ask(native, "PRAGMA journal_mode"),
      },
      // 2 is FULL; 1 would be NORMAL.
      { synchronous: [2], journal: ["wal"] },
      moment,
    );
}

/** Each copy is durable when it is placed, and only then a new log begins. */
function assertCopyThenLog(
  events: FileEvent[],
  env: TestEnvironment,
  expected: number,
): void {
  const copies = events.filter(
    (event) => event.target === pathOf(env, "copy") && event.action !== "copy",
  );
  const logs = events.filter(
    (event) => event.target === pathOf(env, "log") && event.action !== "append",
  );
  assert.lengthOf(copies, expected, "new copies");
  assert.lengthOf(logs, expected, "new logs");
  for (const [index, copy] of copies.entries()) {
    assert.isTrue(copy.durable, "the copy is flushed before it is placed");
    assert.isDefined(copy.ended, "the copy is placed");
    assert.isBelow(
      copy.ended!,
      logs[index].begun,
      "the copy is in place before the new log begins",
    );
  }
}

/** A closed store with three alerts, whose copy and log were made by its last
 * session. */
async function closedStore(linked = false): Promise<TestEnvironment> {
  const env = await environment();
  const first = await openStore(env);
  if (linked) await first.setAccount(ACCOUNT);
  await findAlerts(first, env, PAPER_A, ["W1", "W2", "W3"]);
  await first.close();
  const store = await openStore(env);
  await store.mark({ paper: PAPER_A, work: "W1", read: true });
  await closeIntoOneFile(env, store);
  return env;
}

/** The files that a process leaves when it is killed at `step` of `action`. */
async function killedAt(
  env: TestEnvironment,
  step: StoreStep,
  action: () => Promise<unknown>,
): Promise<TestEnvironment> {
  const { shots } = await killsDuring(env, action);
  const shot = shots.find((one) => one.step === step);
  assert.isDefined(shot, `${step} was passed`);
  return shot!.env;
}

/** Every way to an open store, each with a connection of its own. */
const WAYS_TO_OPEN: {
  name: string;
  /** The database that is opened was rebuilt in a file of its own. */
  rebuilt?: boolean;
  /** It is a new one, which gets its final name when it is complete. */
  created?: boolean;
  prepare(): Promise<TestEnvironment>;
  run(env: TestEnvironment): Promise<TrackerStore>;
}[] = [
  {
    name: "a first start",
    created: true,
    prepare: () => environment(),
    run: openStore,
  },
  {
    name: "a first start that a kill had interrupted",
    prepare: async () => {
      const env = await environment();
      return killedAt(env, "before-copy", () => openStore(env));
    },
    run: openStore,
  },
  { name: "a restart", prepare: () => closedStore(), run: openStore },
  {
    name: "a restart that applies the log",
    prepare: async () => {
      const env = await closedStore();
      const store = await openStore(env);
      return killedAt(env, "before-commit", () =>
        store.mark({ paper: PAPER_A, work: "W2", read: true }),
      );
    },
    run: openStore,
  },
  {
    name: "a recovery that runs by itself",
    rebuilt: true,
    prepare: async () => {
      const env = await closedStore(true);
      await damagePages(pathOf(env, "database"));
      return env;
    },
    run: async (env) => {
      const { store, recovered } = expectOpen(await open(env));
      assert.isDefined(recovered, "the database was rebuilt");
      return store;
    },
  },
  {
    name: "a recovery that the user chose",
    rebuilt: true,
    prepare: async () => {
      const env = await closedStore();
      await damagePages(pathOf(env, "database"));
      return env;
    },
    run: async (env) =>
      (await restore(expectChoice(await open(env), "damaged"))).store,
  },
  {
    name: "going on with the database beside a damaged log",
    prepare: async () => {
      const env = await closedStore();
      await damageLine(env, 0);
      return env;
    },
    run: async (env) =>
      (await restore(expectChoice(await open(env), "incomplete-log"))).store,
  },
  {
    name: "an empty start",
    created: true,
    prepare: async () => {
      const env = await closedStore();
      await damagePages(pathOf(env, "database"));
      return env;
    },
    run: async (env) => startEmpty(expectChoice(await open(env), "damaged")),
  },
];

/** Every kind of change that gets an entry in the log. */
const LOGGED_CHANGES: {
  name: string;
  run(store: TrackerStore, env: TestEnvironment): Promise<unknown>;
}[] = [
  {
    name: "a write",
    run: (store) =>
      store.write({ collections: [{ path: COLLECTION_A, monitored: true }] }),
  },
  {
    // Its entry has several hundred kilobytes, so that writing it in parts counts.
    name: "a large write",
    run: (store) => store.write({ collections: manyCollections(4000) }),
  },
  {
    name: "a check",
    run: (store, env) =>
      store.recordCheck(check(env, PAPER_A, ["W1", "W2", "W3", "W4"])),
  },
  {
    name: "a mark",
    run: (store) => store.mark({ paper: PAPER_A, work: "W1", read: true }),
  },
  { name: "linking an account", run: (store) => store.setAccount(ACCOUNT) },
  {
    name: "moving a library",
    run: (store) => store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
  },
];

/** What makes a new copy in an open store. */
const NEW_COPIES: {
  name: string;
  run(store: TrackerStore): Promise<unknown>;
}[] = [
  { name: "renewing the copy", run: (store) => store.renewCopy() },
  {
    name: "leaving an account",
    run: (store) => store.setAccount(null),
  },
  {
    name: "moving a library",
    run: (store) => store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
  },
];
/* --------------------------------------------------------- 2. full disk --- */

/** SQLite's own number for a full database or disk. */
const SQLITE_FULL = 13;

/**
 * No connection can make its file larger. SQLite raises 1 to the present size. A
 * damaged file refuses the limit like every statement, so nothing grows it either.
 */
async function forbidGrowth({ native }: OpenedDatabase): Promise<void> {
  await ask(native, "PRAGMA max_page_count = 1").catch(() => {});
}

/**
 * The error of `IOUtils` for a failure that the system could not be made to
 * produce here. A real failure of `IOUtils` names its `nsresult` at the end of its
 * message, so this takes a real message, of a write through a temporary file whose
 * path is a folder, and replaces that name. The name of the exception is the one
 * part that no run here has shown.
 */
async function errorOfIOUtils(code: string, name: string): Promise<unknown> {
  const folder = await temporaryFolder();
  const failure = (await assertRejects(() =>
    IOUtils.writeUTF8(PathUtils.join(folder, "file"), "text", {
      tmpPath: folder,
    }),
  )) as DOMException;
  const real = /\(NS_ERROR_[A-Z_]+\)$/;
  assert.match(failure.message, real, "the form of a real failure");
  // The folder has a random name, which must not say anything by chance.
  const said = failure.message.replace(real, "").replaceAll(folder, "file");
  // Only the code may tell what happened: no other word names a reason.
  assert.notMatch(
    `${name}: ${said}`,
    /space|full|quota|lock|busy|sharing|permission|access|denied|allowed|read.?only|unable|sqlite/i,
    "the words around the code",
  );
  return new DOMException(`${said}(${code})`, name);
}

const fullDiskOfIOUtils = () =>
  errorOfIOUtils("NS_ERROR_FILE_NO_DEVICE_SPACE", "NotReadableError");

/** The platform's name for an error of the device: neither a lock, nor a missing
 * permission, nor a full disk, and it says nothing about the file. */
const deviceErrorOfIOUtils = () =>
  errorOfIOUtils("NS_ERROR_FILE_DEVICE_FAILURE", "UnknownError");

/**
 * Really does a part of a copy or a write, as a call that fails half-way leaves
 * it. `kept` says how much of `size` characters or bytes that is.
 */
async function doPartOf(
  { name, path, target, values }: FileCall,
  kept = (size: number) => size >> 1,
): Promise<void> {
  if (name === "copy") {
    const bytes = await IOUtils.read(path);
    await IOUtils.write(target!, bytes.slice(0, kept(bytes.length)));
  }
  if (!name.startsWith("write")) return;
  const { mode, tmpPath } = (values[2] ?? {}) as {
    mode?: "overwrite" | "append" | "appendOrCreate" | "create";
    tmpPath?: string;
  };
  const content = values[1];
  const bytes =
    content instanceof Uint8Array
      ? content
      : new TextEncoder().encode(
          name === "writeJSON" ? JSON.stringify(content) : (content as string),
        );
  await IOUtils.write(tmpPath ?? path, bytes.slice(0, kept(bytes.length)), {
    mode: mode ?? "overwrite",
  });
}

/** Enough rows that no database of these tests has free pages for them. */
const LARGE = manyCollections(4000);

/**
 * Starts at which the gate has to write more than fits, before it changes any
 * file of the store. `finish` opens the store when there is room again.
 */
const FULL_DISK: {
  name: string;
  /** Goes on from a closed store whose small database is in `small`. */
  prepare(
    env: TestEnvironment,
    small: Map<string, Uint8Array>,
  ): Promise<unknown>;
  finish(env: TestEnvironment): Promise<TrackerStore>;
}[] = [
  {
    name: "while it applies the log to an older database",
    prepare: async (env, small) => {
      const store = await openStore(env);
      await store.write({ collections: LARGE });
      const records = await recordsOf(store);
      await closeIntoOneFile(env, store);
      await putDatabaseBack(env, small);
      return records;
    },
    finish: openStore,
  },
  {
    // Other statements than above run out of room, in another table.
    name: "while it applies a large check to an older database",
    prepare: async (env, small) => {
      const store = await openStore(env);
      await store.recordCheck(
        check(
          env,
          PAPER_A,
          Array.from({ length: 6000 }, (_, index) => `W${1_000_000 + index}`),
        ),
      );
      const records = await recordsOf(store);
      await closeIntoOneFile(env, store);
      await putDatabaseBack(env, small);
      return records;
    },
    finish: openStore,
  },
  {
    name: "while it rebuilds a damaged database",
    prepare: async (env) => {
      const store = await openStore(env);
      await store.write({ collections: LARGE });
      const records = await recordsOf(store);
      await closeIntoOneFile(env, store);
      await damagePages(pathOf(env, "database"));
      return records;
    },
    finish: async (env) => {
      const choice = expectChoice(await open(env), "damaged");
      assert.isTrue(offered(choice).complete);
      return (await restore(choice)).store;
    },
  },
];

/* --------------------------------------- 3. a failed append or commit --- */

/** One way in which the call that a change waits for fails. */
interface FailedChange {
  name: string;
  /** The entry is whole and flushed, so the next opening has the change. */
  kept?: boolean;
  /** Lets the next append or commit fail. It calls `met` when that is certain. */
  arrange(env: TestEnvironment, seen: Observed, met: () => void): Promise<void>;
  assertLog(before: string, after: string): void;
}

const WRITABLE = 0o644;
const READ_ONLY = 0o444;

/** Runs `action` once, when the store passes `step`. */
function onceAt(
  env: TestEnvironment,
  step: StoreStep,
  action: () => Promise<void>,
): void {
  env.onStep = async (passed) => {
    if (passed !== step) return;
    env.onStep = undefined;
    await action();
  };
}

/**
 * A substitute: no limit of the system stops an append at a chosen place. The
 * part of the entry is really in the log, and the call rejects with the error of
 * a device that failed.
 */
const partOfTheEntry = (
  name: string,
  kept: (size: number) => number,
): FailedChange => ({
  name,
  arrange: async (env, seen, met) => {
    const failure = await deviceErrorOfIOUtils();
    seen.onCall = async (call) => {
      const { flush } = (call.values[2] ?? {}) as { flush?: boolean };
      // The flushed append is the last one of an entry.
      if (call.path !== pathOf(env, "log") || !flush) return;
      seen.onCall = undefined;
      await doPartOf(call, kept);
      met();
      throw failure;
    };
  },
  assertLog: (before, after) => {
    assert.isTrue(after.startsWith(before), "the earlier entries");
    assert.isAbove(after.length, before.length, "a part of the entry");
    assert.isFalse(after.endsWith("\n"), "the entry is incomplete");
  },
});

const FAILED_CHANGES: FailedChange[] = [
  {
    // Real: the system refuses to open a read-only file for the append.
    name: "the append is refused before it writes anything",
    arrange: async (env, _seen, met) =>
      onceAt(env, "before-log", async () => {
        await IOUtils.setPermissions(pathOf(env, "log"), READ_ONLY);
        met();
      }),
    assertLog: (before, after) => assert.equal(after, before, "the log"),
  },
  partOfTheEntry(
    "the append fails after half of the entry is on disk",
    (size) => size >> 1,
  ),
  partOfTheEntry(
    "the append fails after all but the line feed is on disk",
    (size) => size - 1,
  ),
  {
    // Real: SQLite refuses the COMMIT for a deferred foreign key, and nothing
    // before it. The rows of the test are in the transaction and end with it.
    name: "SQLite refuses the commit after the entry is flushed",
    kept: true,
    arrange: async (env, seen, met) => {
      const [{ native }] = seen
        .connections(pathOf(env, "database"))
        .filter((one) => one.writable);
      await ask(native, "PRAGMA foreign_keys = ON");
      onceAt(env, "before-commit", async () => {
        if (!native.transactionInProgress) return;
        for (const sql of [
          "CREATE TABLE test_parent(id INTEGER PRIMARY KEY)",
          "CREATE TABLE test_child(parent REFERENCES test_parent(id) DEFERRABLE INITIALLY DEFERRED)",
          "INSERT INTO test_child VALUES (1)",
        ])
          await ask(native, sql);
        if ((await ask(native, "PRAGMA foreign_keys"))[0] === 1) met();
      });
    },
    assertLog: (before, after) => {
      assert.isTrue(after.startsWith(before), "the earlier entries");
      assert.isAbove(after.length, before.length, "the entry is written");
      assert.isTrue(after.endsWith("\n"), "the entry is whole");
    },
  },
];

/** Every call that changes something. Each would be accepted in an open store. */
const MUTATIONS: [
  name: string,
  run: (store: TrackerStore, env: TestEnvironment) => Promise<unknown>,
][] = [
  [
    "write",
    (store) =>
      store.write({ collections: [{ path: COLLECTION_B, monitored: true }] }),
  ],
  [
    "recordCheck",
    (store, env) => store.recordCheck(check(env, PAPER_A, ["W1", "W8"])),
  ],
  ["mark", (store) => store.mark({ paper: PAPER_A, work: "W2", read: true })],
  ["apply", (store) => store.apply({}, "cursor-9")],
  ["renewCopy", (store) => store.renewCopy()],
  [
    "moveLibrary",
    (store) => store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/8" }),
  ],
  ["setAccount", (store) => store.setAccount(OTHER_ACCOUNT)],
  ["leaving the account", (store) => store.setAccount(null)],
  ["acknowledge", (store) => store.acknowledge([ACCOUNT.id])],
  ["recountUnread", (store) => store.recountUnread()],
];

type State = Awaited<ReturnType<typeof stateOf>>;
type Opening = Awaited<ReturnType<typeof open>>;

async function assertStoppedError(
  action: () => Promise<unknown>,
  what: string,
): Promise<void> {
  const error = (await assertRejects(action)) as Error;
  assert.equal(error.name, "StoreStoppedError", what);
}

/** The store takes no change and changes no file, and every read still works. */
async function assertOnlyReads(
  env: TestEnvironment,
  store: TrackerStore,
  state: State,
): Promise<void> {
  assert.isTrue(store.stopped, "the store is stopped");
  const files = await filesOf(env.directory);
  for (const [name, run] of MUTATIONS)
    await assertStoppedError(() => run(store, env), name);
  await assertUnchanged(env.directory, files);
  assert.deepEqual(await stateOf(store), state, "what is read");
  const summaries = await store.summaries();
  assert.isNotEmpty(summaries);
  for (const summary of summaries) {
    assert.deepEqual(await store.paper(summary.path), summary);
    assert.lengthOf(await store.citations(summary.path), summary.knownCount);
  }
  assert.lengthOf(
    await store.collections(),
    state.records.collections?.length ?? 0,
  );
}

/** The records after an entry, by what the contract says about its parts. */
function withEntry(records: RecordBatch, entry: LogEntry): RecordBatch {
  let after = records;
  // No row of these tests exists at both places.
  if (entry.move)
    after = JSON.parse(
      JSON.stringify(after).replaceAll(
        `"${entry.move.from}/`,
        `"${entry.move.to}/`,
      ),
    );
  if (entry.batch) after = mergedBatches([after, entry.batch]);
  return normalized(after);
}

/* ------------------------------------------------- 4. a bad new copy --- */

const NEW_COPY_DAMAGE = ["overwritten pages", ...PAGE_FAULTS, "no store ID"];

/** Damages the new copy after it is made and before the store looks at it. */
function damageNewCopy(
  env: TestEnvironment,
  seen: Observed,
  damage: string,
): { done: boolean } {
  const state = { done: false };
  seen.onOpening = async (path) => {
    if (
      !state.done &&
      env.steps.at(-1) === "before-copy" &&
      path !== pathOf(env, "database")
    ) {
      // First: the damage may open a connection of its own.
      state.done = true;
      if (PAGE_FAULTS.some((kind) => kind === damage))
        await committedWal(path, damage);
      else await DATABASE_DAMAGE[damage](path);
    }
    return undefined;
  };
  return state;
}

/**
 * A store that was killed before it committed the mark on W2: the flushed log has
 * the mark, and neither the database nor the copy has it.
 */
async function killedBeforeCommit(linked: boolean) {
  const source = await closedStore(linked);
  const store = await openStore(source);
  const without = await stateOf(store);
  const env = await killedAt(source, "before-commit", () =>
    store.mark({ paper: PAPER_A, work: "W2", read: true }),
  );
  const all = await stateOf(store);
  await store.close();
  assert.notDeepEqual(all, without);
  return { env, all, without };
}

/** Every way of a start to its question or to the open store, each with looks of its
 * own at the files. */
const LOOKED_AT: {
  name: string;
  prepare(): Promise<{ env: TestEnvironment; all: State }>;
}[] = [
  {
    name: "a store that opens with an entry of its log",
    prepare: () => killedBeforeCommit(true),
  },
  {
    name: "a store that is recovered by itself",
    prepare: async () => {
      const scene = await killedBeforeCommit(true);
      await damagePages(pathOf(scene.env, "database"));
      return scene;
    },
  },
  {
    name: "a store whose database is gone, with its WAL file left",
    prepare: async () => {
      const scene = await killedBeforeCommit(true);
      assert.isTrue(await IOUtils.exists(walOf(scene.env)));
      await IOUtils.remove(pathOf(scene.env, "database"));
      return scene;
    },
  },
  {
    name: "a damaged store about which the user decides",
    prepare: async () => {
      const scene = await killedBeforeCommit(false);
      await damagePages(pathOf(scene.env, "database"));
      return scene;
    },
  },
];

/** The database, the copy and the log, each with the files that SQLite has beside one. */
const lookedAt = (env: TestEnvironment): string[] =>
  (["database", "copy", "log"] as const).flatMap((file) =>
    ["", "-wal", "-shm", "-journal"].map(
      (suffix) => pathOf(env, file) + suffix,
    ),
  );

/** The old copy and the old log have their bytes, and bring everything back. */
async function assertOldCopyCounts(
  env: TestEnvironment,
  before: Map<string, Uint8Array>,
  all: State,
): Promise<void> {
  const files = await filesOf(env.directory);
  for (const name of [STORE_FILES.copy, STORE_FILES.log])
    assert.isTrue(
      files.has(name) && sameBytes(files.get(name)!, before.get(name)!),
      `${name} is the old one`,
    );
  await assertNothingLeftOver(env.directory, new Map(), "after the failure");
  await damagePages(pathOf(env, "database"));
  await IOUtils.remove(walOf(env), { ignoreAbsent: true });
  const { header, entries } = await readLog(env);
  const counter = header.base + entries.length;
  const opening = await open(env);
  const recover = async () => {
    const choice = expectChoice(opening, "damaged");
    assert.isTrue(offered(choice).complete, "everything can be restored");
    return (await restore(choice)).store;
  };
  const store = all.account ? expectOpen(opening).store : await recover();
  assert.deepEqual(await stateOf(store), all);
  await store.close();
  await assertSound(env, counter);
  const reopened = await openStore(env);
  assert.deepEqual(await stateOf(reopened), all);
  await reopened.close();
  await assertSound(env, counter);
}

/** A linked store with a library to move. Its log has the marks on W1 and W2,
 * which its copy has not. */
async function markedStore() {
  const env = await environment();
  const first = await openStore(env);
  await first.setAccount(ACCOUNT);
  await findAlerts(first, env, PAPER_A, ["W1", "W2"]);
  await findAlerts(first, env, LOCAL_PAPER, ["W3"]);
  await first.apply({}, "cursor-1");
  await first.close();
  const store = await openStore(env);
  for (const work of ["W1", "W2"]) {
    env.time += MINUTE;
    assert.isTrue(await store.mark({ paper: PAPER_A, work, read: true }));
  }
  env.time += MINUTE;
  return { env, store };
}

/* ------------------------------------------------ 5. unreadable files --- */

type ExaminedFile = "database" | "copy" | "log";

/** A file that the store cannot read for now, although nothing is wrong with it. */
interface Fault {
  /** How often the store met it. */
  met: number;
  /** Ends it, for the store and for the test. */
  end(): void;
}

interface UnreadableFile {
  name: string;
  files: ExaminedFile[];
  /** Windows only, see `makeUnreadable`. */
  real?: boolean;
  /** Each call that looks at the file can be the first one to fail. */
  everyCall?: boolean;
  /** From the call with the number `from` on, every one fails. */
  begin(
    env: TestEnvironment,
    seen: Observed,
    file: ExaminedFile,
    from: number,
  ): Promise<Fault>;
}

/**
 * Counts the calls for the file that stands under its name when the store opens.
 * A fault begins before the first step, and is over when that file is moved away.
 */
function faultOf(env: TestEnvironment, from: number, release?: () => void) {
  let over = false;
  let calls = 0;
  const fault: Fault = {
    met: 0,
    end: () => {
      over = true;
      release?.();
    },
  };
  return {
    fault,
    moved: () => (over = true),
    fails: () => {
      if (over || (env.steps.length && !fault.met)) return false;
      if (calls++ < from) return false;
      fault.met++;
      return true;
    },
  };
}

const UNREADABLE: UnreadableFile[] = [
  {
    // A substitute: nothing here makes the system report a failed device.
    name: "a system error of a file call",
    files: ["database", "copy", "log"],
    everyCall: true,
    begin: async (env, seen, file, from) => {
      const path = pathOf(env, file);
      const failure = await deviceErrorOfIOUtils();
      const { fault, fails, moved } = faultOf(env, from);
      seen.onCall = async (call) => {
        if (call.path !== path) return;
        if (call.name === "move") moved();
        // A refused look is another case: it stops the start.
        if (!["read", "readUTF8", "copy"].includes(call.name)) return;
        if (!fails()) return;
        await doPartOf(call);
        throw failure;
      };
      return fault;
    },
  },
  {
    // Real: SQLite's own SQLITE_IOERR_READ. The pages are locked only when the
    // store opens what it examines: a copy of locked bytes fails as a lock does.
    name: "a real SQLITE_IOERR of its connection",
    files: ["database", "copy"],
    real: true,
    begin: async (env, seen, file, from) => {
      const releases: (() => void)[] = [];
      const { fault, fails, moved } = faultOf(env, from, () => {
        for (const release of releases.splice(0)) release();
      });
      seen.onCall = async ({ name, path }) => {
        if (name === "move" && path === pathOf(env, file)) moved();
      };
      seen.onConnection = async ({ path }) => {
        if (seen.origin(path) === pathOf(env, file) && fails())
          releases.push(await makeUnreadable(path));
      };
      return fault;
    },
  },
  {
    // A substitute: the status that the platform has for SQLITE_IOERR.
    name: "a connection that fails with SQLITE_IOERR",
    files: ["database", "copy"],
    begin: async (env, seen, file, from) => {
      const { fault, fails, moved } = faultOf(env, from);
      seen.onCall = async ({ name, path }) => {
        if (name === "move" && path === pathOf(env, file)) moved();
      };
      seen.onOpening = async (path) =>
        seen.origin(path) === pathOf(env, file) && fails()
          ? Cr.NS_ERROR_STORAGE_IOERR
          : undefined;
      return fault;
    },
  },
];

/**
 * Opens a copy of `source` again and again, with each call that can meet the
 * fault as the first one to fail, until a start meets none.
 */
async function withEachFault(
  source: TestEnvironment,
  way: UnreadableFile,
  file: ExaminedFile,
  look: (
    env: TestEnvironment,
    opening: Opening,
    fault: Fault,
    label: string,
  ) => Promise<void>,
): Promise<void> {
  for (let from = 0; ; from++) {
    const env = await copyOf(source);
    await addSharedMemory(env.directory);
    const label = `${way.name}, ${file}, call ${from + 1}`;
    const met = await observing(async (seen) => {
      const fault = await way.begin(env, seen, file, from);
      const opening = await open(env);
      const reached = fault.met > 0;
      if (reached) {
        assert.isEmpty(env.steps, `${label}: nothing was changed`);
        await look(env, opening, fault, label);
      } else {
        assert.isAbove(from, 0, `${label}: the store meets the fault`);
        if (opening.kind === "choice") await cancel(opening);
      }
      fault.end();
      return reached;
    });
    if (!met || !way.everyCall) return;
  }
}

/** The ways in which each file can be unreadable. */
const [DATABASE_UNREADABLE, COPY_UNREADABLE, LOG_UNREADABLE] = (
  ["database", "copy", "log"] as const
).map((file) =>
  UNREADABLE.filter((way) => way.files.includes(file)).map((way) => ({
    file,
    way,
    how: way.name,
  })),
);
const UNREADABLE_FILES = [
  ...DATABASE_UNREADABLE,
  ...COPY_UNREADABLE,
  ...LOG_UNREADABLE,
];

/**
 * A closed store with an older database beside the copy that has the mark on W2.
 * The log begins with that copy, so nothing but the copy tells of the mark.
 */
async function copyWithNewerMark(linked: boolean) {
  const env = await closedStore(linked);
  const older = await filesOf(env.directory);
  const store = await openStore(env);
  const without = await stateOf(store);
  await store.mark({ paper: PAPER_A, work: "W2", read: true });
  await store.renewCopy();
  const all = await stateOf(store);
  assert.notDeepEqual(all, without);
  await closeIntoOneFile(env, store);
  await putDatabaseBack(env, older);
  return { env, all, without };
}

/* ------------------------------------------------ 6. temporary files --- */

/** What makes temporary files. */
const WITH_TEMPORARY_FILES: {
  name: string;
  /** Nothing was stored before, so a later start is a first start again. */
  first?: boolean;
  prepare(): Promise<{ env: TestEnvironment; all: unknown }>;
  /** Gets ready; the returned call ends with an answer or rejects. */
  ready(env: TestEnvironment): Promise<() => Promise<unknown>>;
}[] = [
  {
    name: "a first start",
    first: true,
    prepare: async () => ({ env: await environment(), all: {} }),
    ready: async (env) => () => open(env),
  },
  {
    name: "a restart that applies the log",
    prepare: () => killedBeforeCommit(false),
    ready: async (env) => () => open(env),
  },
  {
    name: "a recovery that runs by itself",
    prepare: async () => {
      const { env, all } = await killedBeforeCommit(true);
      await damagePages(pathOf(env, "database"));
      await IOUtils.remove(walOf(env), { ignoreAbsent: true });
      return { env, all };
    },
    ready: async (env) => () => open(env),
  },
  {
    name: "renewCopy",
    prepare: () => killedBeforeCommit(false),
    ready: async (env) => {
      const store = await openStore(env);
      return async () => {
        const error = await store.renewCopy().catch((reason: Error) => reason);
        assert.equal(store.stopped, error instanceof Error, "stopped");
        await store.close();
        if (error instanceof Error) throw error;
      };
    },
  },
];

const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
const SIDE_FILES = ["-wal", "-shm", "-journal"];

/**
 * The names that the store gives its temporary files, from its own calls, with
 * `<id>` in place of the random ID: the copy's, and those of all the others
 * without SQLite's side files.
 */
async function temporaryNames(): Promise<{ copy: string; others: string[] }> {
  const known = Object.values(STORE_FILES).flatMap((name) =>
    ["", ...SIDE_FILES].map((suffix) => name + suffix),
  );
  const copies = new Set<string>();
  const names = new Set<string>();
  const form = (path: string) => {
    const name = PathUtils.filename(path);
    assert.match(name, ID, "a temporary name has a random ID");
    return name.replace(ID, "<id>");
  };
  const collect = (env: TestEnvironment, run: () => Promise<unknown>) =>
    observing(async (seen) => {
      await run();
      for (const path of seen.paths)
        if (
          PathUtils.parent(path) === env.directory &&
          !known.includes(PathUtils.filename(path))
        )
          names.add(form(path));
      for (const { action, source, target } of seen.events)
        if (action === "move" && target === pathOf(env, "copy"))
          copies.add(form(source!));
    });
  for (const { prepare, ready } of WITH_TEMPORARY_FILES) {
    const { env } = await prepare();
    await collect(env, await ready(env));
  }
  // Without a valid copy, the entries are applied to an empty database.
  const env = await closedStore();
  for (const file of ["database", "copy"] as const)
    await damagePages(pathOf(env, file));
  await collect(env, async () =>
    restore(expectChoice(await open(env), "damaged")),
  );

  assert.lengthOf([...copies], 1, "a new copy has one temporary name");
  const [copy] = copies;
  const isSideFile = (name: string) =>
    SIDE_FILES.some(
      (suffix) =>
        name.endsWith(suffix) && names.has(name.slice(0, -suffix.length)),
    );
  return {
    copy,
    others: [...names].filter((name) => name !== copy && !isSideFile(name)),
  };
}

/* -------------------------------------------- 7. the folder set aside --- */

/** What sets a damaged database aside when the user has decided. */
interface SettingAside {
  name: string;
  /** Nothing is restored. */
  empty?: boolean;
  answer(choice: ReturnType<typeof expectChoice>): Promise<TrackerStore>;
}
const SETTING_ASIDE: SettingAside[] = [
  {
    name: "a recovery",
    answer: async (choice) => (await restore(choice)).store,
  },
  { name: "an empty start", empty: true, answer: startEmpty },
];

type Pair = Record<"database" | "side", Uint8Array>;

/**
 * A store with a damaged database beside its real WAL file, or beside a real
 * rollback journal. Copy and log hold everything, as `all` says.
 */
async function damagedBeside(suffix: "-wal" | "-journal") {
  const source = await closedStore();
  const store = await openStore(source);
  await store.mark({ paper: PAPER_A, work: "W2", read: true });
  const all = await stateOf(store);
  const env = await copyOf(source);
  await store.close();
  const path = pathOf(env, "database");
  if (suffix === "-journal") {
    const journal = await journalOf(await filesOf(env.directory));
    await IOUtils.write(path + suffix, journal);
    await IOUtils.remove(walOf(env));
  }
  await damagePages(path);
  const files = await filesOf(env.directory);
  const side = files.get(STORE_FILES.database + suffix);
  assert.isAbove(side?.length ?? 0, 0, `the ${suffix} file has content`);
  const pair: Pair = {
    database: files.get(STORE_FILES.database)!,
    side: side!,
  };
  return { env, all, pair };
}

/** Both files lie in one folder, under names by which SQLite joins them. */
function assertTogether(
  files: Map<string, Uint8Array>,
  { database, side }: Pair,
  suffix: string,
  label: string,
): void {
  assert.isTrue(
    [...files].some(([name, bytes]) => {
      const beside = files.get(name + suffix);
      return sameBytes(bytes, database) && !!beside && sameBytes(beside, side);
    }),
    `${label}: one folder holds the database and its ${suffix} file`,
  );
}

/**
 * The folder as a kill leaves it before each call with which the store copies,
 * moves or removes the database, a file beside it or a file set aside, from now
 * on. The contract has no step between these calls.
 */
function killsAtFileCalls(
  env: TestEnvironment,
  seen: Observed,
  {
    readable = (copy) => copy(),
    then,
  }: {
    /** Lets the test read every file while `copy` runs. */
    readable?: (copy: () => Promise<void>) => Promise<void>;
    then?: (call: FileCall) => Promise<void>;
  } = {},
): [label: string, env: TestEnvironment][] {
  const killed: [label: string, env: TestEnvironment][] = [];
  const places = [pathOf(env, "database"), pathOf(env, "aside")];
  seen.onCall = async (call) => {
    const concerned = [call.path, call.target].some((path) =>
      places.some((place) => path?.startsWith(place)),
    );
    if (concerned && ["copy", "move", "remove"].includes(call.name))
      await readable(async () => {
        const what = `${call.name} ${PathUtils.filename(call.path)}`;
        const label = `killed at call ${killed.length + 1} (${what})`;
        killed.push([label, await copyOf(env)]);
      });
    await then?.(call);
  };
  return killed;
}

/** The next start after a kill, with the same decision if it asks for one. */
async function assertDecidedAgain(
  env: TestEnvironment,
  { answer, empty }: Omit<SettingAside, "name">,
  all: State,
  label: string,
): Promise<void> {
  const opening = await open(env, { expectExisting: true });
  const store =
    opening.kind === "choice"
      ? await answer(opening)
      : expectOpen(opening).store;
  if (empty) assert.deepEqual(await recordsOf(store), {}, label);
  else assert.deepEqual(await stateOf(store), all, label);
  await store.close();
}

/* ---------------------------------------------------------- 8. shutdown --- */

/** What the platform does with a blocker when Zotero quits. */
async function atShutdown(blocker: Blocker): Promise<void> {
  await (typeof blocker === "function" ? blocker() : blocker);
}

/** The one blocker that is registered now. */
function onlyBlocker(seen: Observed, what: string): Blocker {
  const blockers = seen.blockers();
  assert.lengthOf(blockers, 1, what);
  return blockers[0];
}

/** Some row of the database names this path. */
async function isStored(env: TestEnvironment, path: string): Promise<boolean> {
  const content = await readDatabase(pathOf(env, "database"), true);
  return Object.values(content)
    .flat()
    .some((row) => row.includes(path));
}

/** A store without its database, for which the user has to decide. */
async function missingDatabase(): Promise<TestEnvironment> {
  const env = await closedStore();
  await IOUtils.remove(pathOf(env, "database"));
  return env;
}

/** A full disk during a first start: the gate stops, or the opening rejects because
 * files were already created. The contract allows both. */
function assertFullDisk(outcome: Opening | Error, label: string): void {
  if (outcome instanceof Error)
    assert.equal(outcome.name, "StoreStoppedError", label);
  else expectStopped(outcome, "disk-full");
}

/**
 * Under its final name a database is complete, so it has the store's ID.
 * Otherwise no file says that a database was here. An empty file holds nothing.
 */
async function assertCompleteOrAbsent(
  env: TestEnvironment,
  label: string,
): Promise<boolean> {
  const files = await filesOf(env.directory);
  const { database, copy, log } = STORE_FILES;
  if (files.get(database)?.length) {
    const content = await contentOf(files).catch(() => undefined);
    assert.isTrue(
      content?.meta.some((row) => row.includes("'store'")),
      `${label}: the database is complete`,
    );
    return true;
  }
  assert.isEmpty(
    [`${database}-wal`, `${database}-journal`, copy, log].filter(
      (name) => files.get(name)?.length,
    ),
    `${label}: nothing says that a database was here`,
  );
  return false;
}

describe("tracker store durability", function () {
  this.timeout(180_000);

  afterEach(cleanUp);

  describe("durable order", function () {
    for (const { name, rebuilt, created, prepare, run } of WAYS_TO_OPEN)
      it(`${name}: writes with synchronous=FULL and WAL, and places only flushed files`, async function () {
        const env = await prepare();
        env.steps.length = 0;
        await observing(async (seen) => {
          const atCopy = await watched(
            env,
            async () => {
              if (env.steps.at(-1) === "before-copy")
                await assertFullWal(seen, env, "before the new copy");
            },
            async () => {
              const store = await run(env);
              await assertFullWal(seen, env, "in the open store");
              assertCopyThenLog(seen.events, env, 1);
              await store.close();
            },
          );
          assert.isTrue(atCopy.has("before-copy"), "the step was passed");
          const placed = seen.events.filter(
            (event) => event.target === pathOf(env, "database"),
          );
          if (!created)
            assert.lengthOf(placed, rebuilt ? 1 : 0, "a database put in place");
          for (const event of placed) {
            assert.equal(event.action, "move", "it is put in place as a whole");
            // A new one holds nothing yet that a crash could take away.
            assert.isTrue(
              event.durable || created,
              "the rebuilt database is flushed before it is put in place",
            );
          }
        });

        // The settings of the writing connection in the middle of its work.
        await observing(async (seen) => {
          const store = await openStore(env, { expectExisting: true });
          const during = await watched(
            env,
            async () => {
              await assertFullWal(seen, env, "during a transaction");
              return seen
                .connections(pathOf(env, "database"))
                .some(({ native }) => native.transactionInProgress);
            },
            async () => {
              await store.write({
                collections: [{ path: COLLECTION_B, monitored: true }],
              });
              await store.apply({}, "cursor-1");
            },
          );
          assert.isTrue(
            during.get("before-commit"),
            "the transaction runs on an observed connection",
          );
          await store.close();
        });
      });

    for (const { name, run } of LOGGED_CHANGES)
      it(`${name}: commits only after the flush of its log entry has ended`, async function () {
        const env = await environment();
        const store = await openStore(env);
        await findAlerts(store, env, PAPER_A, ["W1", "W2", "W3"]);
        await store.write({ papers: [{ path: LOCAL_PAPER, monitored: true }] });
        const log = pathOf(env, "log");
        const content = () => readDatabase(pathOf(env, "database"), true);
        const before = await content();
        env.steps.length = 0;
        await observing(async (seen) => {
          // The entry is on disk, but the store does not know it yet.
          let appends = 0;
          seen.onEnded = async (event) => {
            if (event.target !== log || event.action !== "append") return;
            appends++;
            await letOthersWork(env);
            assert.deepEqual(await content(), before, "nothing is committed");
            assert.notInclude(env.steps, "before-commit", "the store waits");
          };
          const at = await watched(
            env,
            async () => ({
              durable: seen.durable(log),
              log: await IOUtils.readUTF8(log),
              content: await content(),
            }),
            () => run(store, env),
          );
          assert.isAbove(appends, 0, "the append to the log is observed");
          const commit = at.get("before-commit")!;
          const committed = at.get("after-commit")!;
          assert.isTrue(commit.durable, "the whole log is flushed");
          assert.deepEqual(commit.content, before, "nothing is committed yet");
          assert.notDeepEqual(committed.content, before, "committed");
          assert.isTrue(committed.durable, "nothing unflushed was added");
          assert.equal(committed.log, commit.log, "the entry was whole");
        });
      });

    for (const { name, run } of NEW_COPIES)
      it(`${name}: flushes the copy before it is placed, and places it before the new log begins`, async function () {
        const env = await environment();
        const store = await openStore(env);
        await store.setAccount(ACCOUNT);
        await store.write({ papers: [{ path: LOCAL_PAPER, monitored: true }] });
        await observing(async (seen) => {
          await run(store);
          assertCopyThenLog(seen.events, env, 1);
        });
      });
  });

  describe("a failed append or commit", function () {
    for (const { name: how, kept, arrange, assertLog } of FAILED_CHANGES)
      for (const { name, run } of LOGGED_CHANGES)
        it(`${name}: when ${how}, the store stops and still reads, and the next opening has ${kept ? "the change" : "everything but the change"}`, async function () {
          const env = await environment();
          const first = await openStore(env);
          await findAlerts(first, env, PAPER_A, ["W1", "W2", "W3"]);
          await first.write({
            papers: [{ path: LOCAL_PAPER, monitored: true }],
          });
          await closeIntoOneFile(env, first);
          const log = pathOf(env, "log");
          await observing(async (seen) => {
            const store = await openStore(env);
            const state = await stateOf(store);
            const logBefore = await IOUtils.readUTF8(log);
            let met = false;
            await arrange(env, seen, () => (met = true));
            env.steps.length = 0;
            seen.events.length = 0;
            try {
              await assertStoppedError(() => run(store, env), "the change");
            } finally {
              // What follows could succeed if the store tried it.
              env.onStep = undefined;
              seen.onCall = undefined;
              await IOUtils.setPermissions(log, WRITABLE);
            }
            assert.isTrue(met, "the failure was arranged");
            assert.deepEqual(
              env.steps,
              kept ? ["before-log", "before-commit"] : ["before-log"],
              "the steps before the failure",
            );
            assert.lengthOf(
              seen.events.filter(
                (event) => event.target === log && event.ended === undefined,
              ),
              kept ? 0 : 1,
              "appends that failed",
            );
            const logAfter = await IOUtils.readUTF8(log);
            assertLog(logBefore, logAfter);

            await assertOnlyReads(env, store, state);
            assert.equal(await IOUtils.readUTF8(log), logAfter, "the log");
            const entry = kept ? (await readLog(env)).entries.at(-1)! : null;
            await store.close();

            const again = await openStore(env, { expectExisting: true });
            const opened = await stateOf(again);
            if (!entry) assert.deepEqual(opened, state);
            else {
              const { records, account } = opened;
              assert.notDeepEqual(
                { records, account },
                {
                  records: state.records,
                  account: state.account,
                },
              );
              assert.deepEqual(records, withEntry(state.records, entry));
              assert.deepEqual(
                account,
                entry.account === undefined ? state.account : entry.account,
              );
            }
            await assertCounts(again);
            // The next entry stands on a line of its own.
            await again.write({
              collections: [{ path: COLLECTION_B, monitored: true }],
            });
            assert.lengthOf((await readLog(env)).entries, 1);
          });
        });

    it("a large write whose second part the system refuses leaves an incomplete entry that nothing follows and no opening counts", async function () {
      const env = await closedStore();
      const log = pathOf(env, "log");
      await observing(async (seen) => {
        const store = await openStore(env);
        const state = await stateOf(store);
        const logBefore = await IOUtils.readUTF8(log);
        // Real: the first append succeeds, and then the file is read-only.
        let parts = 0;
        seen.onEnded = async (event) => {
          if (event.target !== log || event.action !== "append") return;
          parts++;
          await IOUtils.setPermissions(log, READ_ONLY);
        };
        try {
          await assertStoppedError(
            () => store.write({ collections: LARGE }),
            "the write",
          );
        } finally {
          seen.onEnded = undefined;
          await IOUtils.setPermissions(log, WRITABLE);
        }
        assert.equal(parts, 1, "a large entry is appended in parts");
        const logAfter = await IOUtils.readUTF8(log);
        assert.isTrue(logAfter.startsWith(logBefore), "the earlier entries");
        assert.isAbove(logAfter.length, logBefore.length, "the first part");
        assert.isFalse(logAfter.endsWith("\n"), "the entry is incomplete");
        await assertOnlyReads(env, store, state);
        assert.equal(await IOUtils.readUTF8(log), logAfter, "the log");
        await store.close();
        const again = await openStore(env, { expectExisting: true });
        assert.deepEqual(await stateOf(again), state);
      });
    });
  });

  describe("a bad new copy", function () {
    for (const damage of NEW_COPY_DAMAGE) {
      it(`with ${damage} never replaces the old one in renewCopy`, async function () {
        const env = await closedStore(PAGE_FAULTS.some((k) => k === damage));
        const store = await openStore(env);
        await store.mark({ paper: PAPER_A, work: "W2", read: true });
        const all = await stateOf(store);
        const before = await filesOf(env.directory);
        await observing(async (seen) => {
          const damaged = damageNewCopy(env, seen, damage);
          env.steps.length = 0;
          await assertStoppedError(() => store.renewCopy(), "renewCopy");
          assert.isTrue(damaged.done, "the store looked at the damaged copy");
          assert.deepEqual(env.steps, ["before-copy"], "it was not accepted");
        });
        await assertOnlyReads(env, store, all);
        await store.close();
        await assertOldCopyCounts(env, before, all);
      });

      it(`with ${damage} never replaces the old one during an opening`, async function () {
        const { env, all } = await killedBeforeCommit(
          PAGE_FAULTS.some((k) => k === damage),
        );
        const before = await filesOf(env.directory);
        await observing(async (seen) => {
          const damaged = damageNewCopy(env, seen, damage);
          await assertStoppedError(() => open(env), "the opening");
          assert.isTrue(damaged.done, "the store looked at the damaged copy");
          assert.deepEqual(env.steps, ["before-copy"], "it was not accepted");
          assert.isEmpty(seen.connections(), "every connection is closed");
          assert.isEmpty(seen.blockers(), "nothing waits for a shutdown");
        });
        await assertOldCopyCounts(env, before, all);
      });
    }
  });

  describe("a new copy in an open store", function () {
    it("replaces the old one when later marks and pulled rows have won over logged ones", async function () {
      for (const { name, run } of NEW_COPIES) {
        const { env, store } = await markedStore();
        assert.isTrue(
          await store.mark({ paper: PAPER_A, work: "W1", read: false }),
        );
        const mark = {
          value: false,
          stamp: { sequence: env.time + MINUTE, writer: LOW_WRITER },
        };
        await store.apply(
          {
            relationships: [
              {
                paper: PAPER_A,
                work: "W2",
                firstSeen: iso(START - MINUTE),
                alert: false,
              },
            ],
            works: [{ id: "W2", mark }],
          },
          "cursor-2",
        );
        const old = (await filesOf(env.directory)).get(STORE_FILES.copy)!;
        await run(store);
        assert.isFalse(store.stopped, name);
        const copy = (await filesOf(env.directory)).get(STORE_FILES.copy)!;
        assert.isFalse(sameBytes(copy, old), `${name}: a new copy`);
        assert.isEmpty([...(await asideOf(env.directory)).keys()], name);
        const state = await stateOf(store);
        assert.deepEqual(
          state.records.works?.find(({ id }) => id === "W2")?.mark,
          mark,
        );
        await store.close();
        const again = await openStore(env, { expectExisting: true });
        assert.deepEqual(await stateOf(again), state, name);
        await again.close();
      }
    });
  });

  describe("a file that the system cannot look at for now", function () {
    // A substitute: nothing here makes the system report a failed device.
    for (const file of ["database", "copy", "log"] as const)
      it(`(${file}) stops the start without a question, and the next start has everything`, async function () {
        const { env: source, all } = await killedBeforeCommit(true);
        const before = await filesOf(source.directory);
        // The look before anything else, and the one before the file is read.
        for (const from of [0, 1]) {
          const env = await copyOf(source);
          const failure = await deviceErrorOfIOUtils();
          let looks = 0;
          await observing(async (seen) => {
            seen.onCall = async ({ name, path }) => {
              if (name === "stat" && path === pathOf(env, file))
                if (looks++ >= from) throw failure;
            };
            expectStopped(await open(env), "io-error");
          });
          assert.isAbove(looks, from, `look ${from + 1} was refused`);
          assert.isEmpty(env.steps, "nothing was changed");
          await assertUndecided(env.directory, before);
          const store = await openStore(env);
          assert.deepEqual(await stateOf(store), all, `look ${from + 1}`);
          await store.close();
        }
      });

    // The looks are counted and not named, so that a new one is refused here too.
    for (const { name, prepare } of LOOKED_AT)
      it(`${name}: whichever look is refused, once or from then on, stops the start without a question, and the next start has everything`, async function () {
        const { env: source, all } = await prepare();
        const before = await filesOf(source.directory);
        const failure = await deviceErrorOfIOUtils();
        const refusals = new Map<string, number>();
        const wrong: string[] = [];

        /** One start whose look `number` is refused; false when it has fewer looks. */
        const refusedAt = async (number: number, lasting: boolean) => {
          const env = await copyOf(source);
          const files = lookedAt(env);
          let label = "";
          let refused: string | undefined;
          try {
            await observing(async (seen) => {
              let looks = 0;
              seen.onLook = (path, call) => {
                if (!files.includes(path)) return undefined;
                if (looks++ !== number)
                  return lasting && path === refused ? failure : undefined;
                refused = path;
                const file = PathUtils.filename(path);
                refusals.set(file, (refusals.get(file) ?? 0) + 1);
                label = `look ${number + 1}${lasting ? " and later ones" : ""} (${call} ${file})`;
                return failure;
              };
              const outcome = await open(env).catch((error: Error) => error);
              seen.onLook = undefined;
              if (refused === undefined) {
                if (!(outcome instanceof Error) && outcome.kind === "choice")
                  await cancel(outcome);
                else await expectOpen(outcome as Opening).store.close();
                return;
              }
              // The database is only opened or set aside after these steps.
              const untouched = env.steps.every(
                (step) => step === "before-set-aside",
              );
              if (outcome instanceof Error) {
                assert.equal(outcome.name, "StoreStoppedError");
                assert.isNotEmpty(env.steps, "a stop of its own");
              } else expectStopped(outcome, "io-error");
              assert.isEmpty(seen.connections(), "every connection is closed");
              assert.isEmpty(seen.blockers(), "nothing waits for a shutdown");
              if (untouched) await assertUnchanged(env.directory, before);
              const left = await filesOf(env.directory);
              for (const file of [STORE_FILES.copy, STORE_FILES.log])
                assert.isTrue(
                  sameBytes(left.get(file)!, before.get(file)!),
                  `${file} is the old one`,
                );
            });
            if (refused === undefined) return false;
            const store = await openOrRestore(env);
            assert.deepEqual(await stateOf(store), all, "the next start");
            await store.close();
          } catch (error) {
            wrong.push(`${label}: ${(error as Error).message}`);
          }
          return refused !== undefined;
        };

        for (const lasting of [false, true])
          for (let number = 0; await refusedAt(number, lasting); number++);
        assert.deepEqual(wrong, []);
        // Before anything else, and before it is read, each time in both ways.
        for (const file of ["database", "copy", "log"] as const)
          assert.isAtLeast(refusals.get(STORE_FILES[file]) ?? 0, 2, file);
      });
  });

  describe("a file that cannot be read for now", function () {
    for (const { file, way, how } of UNREADABLE_FILES) {
      it(`(${file}, ${how}) is no damage: the user decides, and after cancel() the next start has everything`, async function () {
        if (way.real && !canMakeUnreadable()) this.skip();
        // With an account, a damaged database would be rebuilt unasked.
        const { env: source, all } = await killedBeforeCommit(true);
        const before = await filesOf(source.directory);
        await withEachFault(
          source,
          way,
          file,
          async (env, opening, fault, label) => {
            fault.end();
            const choice = expectChoice(opening, "unreadable");
            assert.equal(offered(choice).complete, file === "database", label);
            await assertUndecided(env.directory, before);
            await cancel(choice);
            await assertUnchanged(env.directory, before);
            const store = await openStore(env);
            assert.deepEqual(await stateOf(store), all, label);
          },
        );
      });

      it(`(${file}, ${how}) goes to the folder aside when restore goes on with the readable files`, async function () {
        if (way.real && !canMakeUnreadable()) this.skip();
        const { env: source, all, without } = await killedBeforeCommit(true);
        const before = await filesOf(source.directory);
        // The database has all but the last entry of the log.
        const expected = file === "log" ? without : all;
        await withEachFault(
          source,
          way,
          file,
          async (env, opening, fault, label) => {
            const choice = expectChoice(opening, "unreadable");
            const restorable = offered(choice);
            assert.equal(restorable.complete, file === "database", label);
            const { store, recovered } = await restore(choice);
            fault.end();
            // Only an unreadable database is rebuilt.
            const rebuilt = file === "database" ? restorable : undefined;
            assert.deepEqual(recovered, rebuilt, label);
            await assertKept(
              env.directory,
              before.get(STORE_FILES[file])!,
              `${label}: the unreadable file`,
            );
            assert.deepEqual(await stateOf(store), expected, label);
            await store.close();
            const again = await openStore(env, { expectExisting: true });
            assert.deepEqual(await stateOf(again), expected, label);
          },
        );
      });

      it(`(${file}, ${how}) stops the store when the readable files give nothing to restore`, async function () {
        if (way.real && !canMakeUnreadable()) this.skip();
        const { env } = await killedBeforeCommit(true);
        const { database, copy } = STORE_FILES;
        const only = async (...names: string[]) =>
          new Map(
            [...(await filesOf(env.directory))].filter(([name]) =>
              names.includes(name),
            ),
          );
        const later = file === "database" ? "incomplete-log" : "missing";
        const cases = [await only(STORE_FILES[file])];
        if (file === "database") {
          await damagePages(pathOf(env, "copy"));
          cases.push(await only(database, copy));
        }
        for (const content of cases) {
          const source = await environment();
          await writeFiles(source.directory, content);
          await withEachFault(
            source,
            way,
            file,
            async (left, opening, fault) => {
              fault.end();
              expectStopped(opening, "io-error");
              await assertUnchanged(left.directory, content);
              // When it can be read again, the user decides as before.
              await cancel(expectChoice(await open(left), later));
              await assertUnchanged(left.directory, content);
            },
          );
        }
      });
    }

    for (const { way, how } of COPY_UNREADABLE)
      it(`(copy, ${how}) is never replaced unasked when the database is older, and the mark that it alone has comes back`, async function () {
        if (way.real && !canMakeUnreadable()) this.skip();
        for (const linked of [false, true]) {
          const scene = await copyWithNewerMark(linked);
          const before = await filesOf(scene.env.directory);
          for (const decision of ["cancel", "restore"])
            await withEachFault(
              scene.env,
              way,
              "copy",
              async (env, opening, fault, label) => {
                const choice = expectChoice(opening, "unreadable");
                assert.isFalse(offered(choice).complete, label);
                if (decision === "cancel") {
                  fault.end();
                  await assertUndecided(env.directory, before);
                  await cancel(choice);
                  await assertUnchanged(env.directory, before);
                  const store = await openOrRestore(env);
                  assert.deepEqual(await stateOf(store), scene.all, label);
                  return;
                }
                const { store, recovered } = await restore(choice);
                fault.end();
                assert.isUndefined(recovered, `${label}: not rebuilt`);
                assert.deepEqual(await stateOf(store), scene.without, label);
                await assertKept(
                  env.directory,
                  before.get(STORE_FILES.copy)!,
                  `${label}: the copy with the mark`,
                );
              },
            );
        }
      });

    for (const { way, how } of LOG_UNREADABLE)
      it(`(log, ${how}) does not let the store go on with a database that is older than the readable copy`, async function () {
        for (const linked of [false, true]) {
          const scene = await copyWithNewerMark(linked);
          const before = await filesOf(scene.env.directory);
          await withEachFault(
            scene.env,
            way,
            "log",
            async (env, opening, fault, label) => {
              const choice = expectChoice(opening, "unreadable");
              assert.isFalse(offered(choice).complete, label);
              const { store, recovered } = await restore(choice);
              fault.end();
              assert.isFalse(recovered!.complete, label);
              assert.deepEqual(await stateOf(store), scene.all, label);
              for (const name of [STORE_FILES.log, STORE_FILES.database])
                await assertKept(
                  env.directory,
                  before.get(name)!,
                  `${label}: ${name}`,
                );
            },
          );
        }
      });

    it("is not what SQLite finds in a malformed file or in one that is no database", async function () {
      for (const damage of ["overwritten pages", "an overwritten header"]) {
        const { env, all } = await killedBeforeCommit(false);
        const other = await copyOf(env);
        await DATABASE_DAMAGE[damage](pathOf(env, "database"));
        await IOUtils.remove(walOf(env), { ignoreAbsent: true });
        const choice = expectChoice(await open(env), "damaged");
        assert.isTrue(offered(choice).complete, damage);
        await cancel(choice);
        // The database and its log are enough to go on without the copy.
        await DATABASE_DAMAGE[damage](pathOf(other, "copy"));
        assert.deepEqual(await stateOf(await openStore(other)), all, damage);
      }
    });
  });

  describe("a full disk at the startup gate", function () {
    for (const { name, prepare, finish } of FULL_DISK)
      it(`stops and changes nothing ${name}, and a later start succeeds`, async function () {
        const env = await environment();
        const first = await openStore(env);
        await first.write({
          collections: [{ path: COLLECTION_A, monitored: true }],
        });
        await closeIntoOneFile(env, first);
        const small = await filesOf(env.directory);
        const records = await prepare(env, small);
        const before = await filesOf(env.directory);

        // The store's own statements get a real SQLITE_FULL here.
        await observing(async (seen) => {
          seen.onConnection = forbidGrowth;
          for (const attempt of ["first", "second"]) {
            env.steps.length = 0;
            expectStopped(await open(env), "disk-full");
            assert.isEmpty(env.steps, `${attempt} start: nothing was changed`);
            assert.isEmpty(seen.connections(), "every connection is closed");
            assert.isEmpty(seen.blockers(), "nothing waits for a shutdown");
            await assertUnchanged(env.directory, before);
          }
        });

        const store = await finish(env);
        assert.deepEqual(await recordsOf(store), records);
        await assertCounts(store);
      });

    it("is reported by SQLite itself as the error these tests produce", async function () {
      const path = PathUtils.join(await temporaryFolder(), "full.sqlite");
      await withConnection(path, async (connection) => {
        await connection.execute("CREATE TABLE filler(value BLOB)");
        await connection.execute("PRAGMA max_page_count = 1");
        const failure = (await assertRejects(() =>
          connection.execute("INSERT INTO filler VALUES (zeroblob(1000000))"),
        )) as Error & { errors: mozIStorageError[] };
        assert.deepEqual(
          failure.errors.map((error) => error.result),
          [SQLITE_FULL],
        );
      });
    });

    // The system could not be made to fail here for a full disk, so the calls get
    // the error that it reports for one (see `fullDiskOfIOUtils`); a connection
    // that cannot be opened gets the `nsresult` of the platform for it.
    for (const call of ["copies a file", "opens a connection"] as const)
      it(`stops and changes nothing wherever the gate ${call}, and a later start succeeds`, async function () {
        const env = await closedStore();
        const running = await openStore(env);
        // The log has an entry that the database lacks; the WAL file has content.
        const killed = await killedAt(env, "before-commit", () =>
          running.mark({ paper: PAPER_A, work: "W2", read: true }),
        );
        const expected = await stateOf(running);
        await addSharedMemory(killed.directory);
        const before = await filesOf(killed.directory);
        const failure = await fullDiskOfIOUtils();

        await observing(async (seen) => {
          let failures = 0;
          let calls = 0;
          let failed = false;
          /** One call fails at each start: the first, then the second, and so on,
           * until the gate has passed, which the first step shows. */
          const failsNow = () => {
            if (killed.steps.length || calls++ !== failures) return false;
            return (failed = true);
          };
          if (call === "copies a file")
            seen.onCall = async (call) => {
              if (call.name !== "copy" || !failsNow()) return;
              // A part of the file was written before there was no more room.
              await doPartOf(call);
              throw failure;
            };
          else
            seen.onOpening = async () =>
              failsNow() ? Cr.NS_ERROR_FILE_NO_DEVICE_SPACE : undefined;

          const start = async () => {
            killed.steps.length = 0;
            calls = 0;
            failed = false;
            return open(killed);
          };
          let opening = await start();
          while (failed) {
            failures++;
            expectStopped(opening, "disk-full");
            assert.isEmpty(killed.steps, "nothing was changed");
            assert.isEmpty(seen.connections(), "every connection is closed");
            await assertUnchanged(killed.directory, before);
            opening = await start();
          }
          assert.isAbove(failures, 1, `the gate ${call} where it is observed`);
          const { store, recovered } = expectOpen(opening);
          assert.isUndefined(recovered, "a full disk is no damage");
          assert.deepEqual(await stateOf(store), expected);
          await store.close();
        });
      });

    it("during a first start leaves no database before it is complete, and the next start is a first start again", async function () {
      const beforeAnyStep: number[] = [];
      for (let pages = 1, opened = false; !opened; pages++) {
        const label = `room for ${pages} pages`;
        const env = await environment();
        opened = await observing(async (seen) => {
          // Real: the statements that need one page more get SQLITE_FULL.
          seen.onConnection = async ({ native }) => {
            await ask(native, `PRAGMA max_page_count = ${pages}`);
          };
          const outcome = await open(env).catch((error: Error) => error);
          if (!(outcome instanceof Error) && outcome.kind === "open") {
            await outcome.store.close();
            return true;
          }
          assertFullDisk(outcome, label);
          assert.isEmpty(seen.connections(), "every connection is closed");
          return false;
        });
        if (opened) break;
        const complete = await assertCompleteOrAbsent(env, label);
        if (!env.steps.length) {
          beforeAnyStep.push(pages);
          assert.isFalse(complete, `${label}: no step was passed`);
        }
        if (await IOUtils.exists(env.directory))
          await assertNothingLeftOver(env.directory, new Map(), label);
        // Only who knows of a database takes this for a loss.
        const known = await copyOf(env);
        const choice = expectChoice(
          await open(known, { expectExisting: true }),
          complete ? "incomplete-log" : "missing",
        );
        await cancel(choice);
        const store = await openStore(env);
        assert.deepEqual(await recordsOf(store), {}, label);
        await store.close();
      }
      assert.isNotEmpty(beforeAnyStep, "the disk was full before any step");
    });

    for (const pages of [undefined, 3])
      it(`a kill at any file call or connection of a first start${pages ? " that a full disk stops" : ""} leaves a complete database or none, and the next start is a first start again`, async function () {
        const env = await environment();
        const killed: [label: string, env: TestEnvironment][] = [];
        /** The name of the database was used for a file that was not complete. */
        const early: string[] = [];
        await observing(async (seen) => {
          const shoot = async (label: string) => {
            const left = await copyOf(env);
            killed.push([`${killed.length + 1}: ${label}`, left]);
            return left;
          };
          seen.onCall = async ({ name, path }) => {
            await shoot(`${name} ${PathUtils.filename(path)}`);
          };
          seen.onOpening = async (path) => {
            const label = `connection to ${PathUtils.filename(path)}`;
            const { directory } = await shoot(label);
            // A connection creates its file, empty, when there is none.
            if (
              path === pathOf(env, "database") &&
              !(await filesOf(directory)).get(STORE_FILES.database)?.length
            )
              early.push(label);
            return undefined;
          };
          if (pages)
            seen.onConnection = async ({ native }) => {
              await ask(native, `PRAGMA max_page_count = ${pages}`);
            };
          const outcome = await open(env).catch((error: Error) => error);
          seen.onCall = undefined;
          if (pages) assertFullDisk(outcome, "a full disk");
          else expectOpen(outcome as Opening);
          assert.equal(env.steps.length > 0, !pages, "passed the first step");
        });
        assert.isNotEmpty(killed);
        assert.isEmpty(early, "the final name is given to a complete file");
        for (const [label, left] of killed) {
          await assertCompleteOrAbsent(left, label);
          const store = await openStore(left);
          assert.deepEqual(await recordsOf(store), {}, label);
          await store.close();
        }
      });
  });

  describe("temporary files", function () {
    for (const { name, first, prepare, ready } of WITH_TEMPORARY_FILES)
      it(`${name}: whichever file call or connection fails, none of its own is left, and nothing is lost`, async function () {
        const failure = await deviceErrorOfIOUtils();
        const { env: source, all } = await prepare();
        for (let number = 0, failed = true; failed; number++) {
          failed = false;
          const env = await copyOf(source);
          const run = await ready(env);
          let label = `call ${number + 1}`;
          await observing(async (seen) => {
            let calls = 0;
            const failsNow = (what: string) => {
              if (calls++ !== number) return false;
              label += ` (${what})`;
              return (failed = true);
            };
            // Substitutes: one call fails as on a failed device, half-way where
            // it writes. A removal that fails has a test of its own.
            seen.onCall = async (call) => {
              if (call.name === "remove") return;
              const file = PathUtils.filename(call.path);
              if (!failsNow(`${call.name} ${file}`)) return;
              await doPartOf(call);
              throw failure;
            };
            seen.onOpening = async (path) =>
              failsNow(`connection to ${PathUtils.filename(path)}`)
                ? Cr.NS_ERROR_STORAGE_IOERR
                : undefined;
            const outcome = (await run().catch((error: Error) => error)) as
              Opening | Error | undefined;
            seen.onCall = undefined;
            seen.onOpening = undefined;
            if (outcome instanceof Error) {
              assert.isTrue(failed, `${label}: ${outcome}`);
              assert.equal(outcome.name, "StoreStoppedError", label);
            } else if (!outcome) assert.isFalse(failed, `${label}: no answer`);
            else if (outcome.kind === "choice") await cancel(outcome);
            else if (outcome.kind === "open") await outcome.store.close();
            assert.isEmpty(seen.connections(), `${label}: connections`);
          });
          if (!first || (await IOUtils.exists(env.directory)))
            await assertNothingLeftOver(env.directory, new Map(), label);
          const store = first ? await openStore(env) : await openOrRestore(env);
          assert.deepEqual(
            first ? await recordsOf(store) : await stateOf(store),
            all,
            label,
          );
          await store.close();
        }
      });

    it("that cannot be removed do not keep a failed opening from removing the others", async function () {
      const { env: source } = await killedBeforeCommit(false);
      const failure = await deviceErrorOfIOUtils();
      for (let number = 0, held = true; held; number++) {
        const env = await copyOf(source);
        const tried: string[] = [];
        await observing(async (seen) => {
          // A substitute. Without the file there is nothing that could fail.
          seen.onCall = async ({ name, path }) => {
            if (name !== "remove" || !(await IOUtils.exists(path))) return;
            if (!tried.includes(path)) tried.push(path);
            if (path === tried[number]) throw failure;
          };
          failAt(env, "before-copy-placed", new Error("A failure of the test"));
          await assertStoppedError(() => open(env), "the opening");
        });
        held = number < tried.length;
        // `temporaryFiles` leaves out `-shm` files, which can be the one held.
        const left = new Set(
          (await temporaryFiles(env.directory, new Map())).keys(),
        );
        for (const path of tried)
          if (await IOUtils.exists(path)) left.add(PathUtils.filename(path));
        assert.deepEqual(
          [...left],
          held ? [PathUtils.filename(tried[number])] : [],
          `only the file that cannot be removed is left (${number + 1})`,
        );
        assert.isNotEmpty(tried, "it removes files");
      }
    });

    for (const what of ["removed", "set aside"])
      it(`that cannot be ${what} do not keep the store from opening, and a later start tidies them`, async function () {
        const { env: source, all } = await killedBeforeCommit(false);
        const { shots } = await killsDuring(source, () => openStore(source));
        const { env } = shots.find((one) => one.step === "before-copy-placed")!;
        const left = [
          ...(await temporaryFiles(env.directory, new Map())).keys(),
        ];
        assert.isNotEmpty(left, "the kill left files");
        const failure = await deviceErrorOfIOUtils();
        let refused = 0;
        await observing(async (seen) => {
          // A substitute. What does not exist needs neither of them.
          seen.onCall = async ({ name, path }) => {
            const concerned =
              what === "removed"
                ? name === "remove"
                : name === "move" && left.includes(PathUtils.filename(path));
            if (!concerned || !(await IOUtils.exists(path))) return;
            refused++;
            throw failure;
          };
          const store = await openStore(env);
          seen.onCall = undefined;
          assert.isAbove(refused, 0, `a file could not be ${what}`);
          assert.deepEqual(await stateOf(store), all);
          await store.write({
            collections: [{ path: COLLECTION_B, monitored: true }],
          });
          await store.close();
        });
        const store = await openStore(env, { expectExisting: true });
        assert.deepInclude(await store.collections(), {
          path: COLLECTION_B,
          monitored: true,
        });
        await assertNothingLeftOver(env.directory, new Map(), "later");
      });

    it("under every name that the store gives are tidied after a kill, a copy with its side files into the folder aside, and similar names stay", async function () {
      const { copy, others } = await temporaryNames();
      assert.isNotEmpty(others);
      const { env, all } = await killedBeforeCommit(false);
      const text = (value: string) => new TextEncoder().encode(value);
      const named = (form: string) => form.replace("<id>", env.randomId());
      const copyName = named(copy);
      const copyBytes = await IOUtils.read(pathOf(env, "copy"));
      const sideFiles = new Map(
        ["-wal", "-journal"].map((suffix) => [
          suffix,
          text(`The ${suffix} of the copy`),
        ]),
      );
      const removed = new Map<string, Uint8Array>();
      const similar = new Map<string, Uint8Array>();
      const isDatabase = (form: string) => form.endsWith(".sqlite");
      assert.isTrue(others.some(isDatabase), "a database has such a name");
      assert.isFalse(others.every(isDatabase), "and so has the log");
      for (const form of others) {
        const name = named(form);
        removed.set(name, text(`Left as ${form}`));
        // SQLite's files lie beside databases only. Such a name beside the log
        // is not the store's. It fails when the clean-up takes them as well.
        const sides = isDatabase(form) ? removed : similar;
        for (const suffix of SIDE_FILES) {
          sides.set(name + suffix, text(`Beside ${form}${suffix}`));
          // A kill between two removals leaves a side file alone.
          sides.set(named(form) + suffix, text(`By itself ${form}${suffix}`));
        }
      }
      for (const form of [copy, ...others])
        for (const name of [
          `x${named(form)}`,
          `${named(form)}.txt`,
          form.replace("<id>", "notes"),
          form.replace("<id>", env.randomId().slice(1)),
          form.replace("<id>", env.randomId().toUpperCase()),
        ])
          similar.set(name, text(`Not the store's: ${name}`));
      await writeFiles(
        env.directory,
        new Map([
          [copyName, copyBytes],
          ...[...sideFiles].map(
            ([suffix, bytes]) => [copyName + suffix, bytes] as const,
          ),
          ...removed,
          ...similar,
        ]),
      );

      const store = await openStore(env);
      assert.deepEqual(await stateOf(store), all);
      await assertNothingLeftOver(env.directory, similar, "after a kill");
      const aside = await asideOf(env.directory);
      const places = (bytes: Uint8Array) =>
        [...aside.keys()].filter((name) => sameBytes(aside.get(name)!, bytes));
      const [place] = places(copyBytes);
      assert.isDefined(place, "the copy is in the folder aside");
      for (const [suffix, bytes] of sideFiles)
        assert.include(places(bytes), place + suffix, "beside the copy");
      for (const [name, bytes] of removed)
        assert.isEmpty(places(bytes), `${name} is removed`);
    });
  });

  describe("a damaged database that is set aside", function () {
    // Fails when the files are moved one by one: between two moves they lie in
    // two folders, and the next recovery gives the second one a third.
    for (const { name: way, answer, empty } of SETTING_ASIDE)
      for (const suffix of ["-wal", "-journal"] as const)
        it(`${way}: a kill between any two moves leaves it and its ${suffix} file in one folder, also after the next recovery`, async function () {
          const { env, all, pair } = await damagedBeside(suffix);
          const killed = await observing(async (seen) => {
            const choice = expectChoice(await open(env), "damaged");
            const kills = killsAtFileCalls(env, seen);
            const store = await answer(choice);
            seen.onCall = undefined;
            await store.close();
            return kills;
          });
          const aside = await asideOf(env.directory);
          assertTogether(aside, pair, suffix, "not killed");
          assert.isAbove(killed.length, 1, "kills between the moves");
          for (const [label, left] of killed) {
            const { directory } = left;
            assertTogether(await filesOf(directory), pair, suffix, label);
            await assertDecidedAgain(left, { answer, empty }, all, label);
            assertTogether(
              await asideOf(directory),
              pair,
              suffix,
              `${label}, after the next start`,
            );
          }
        });

    for (const { name: way, answer, empty } of SETTING_ASIDE)
      for (const real of [true, false])
        it(`${way}: goes on when the WAL file cannot be copied (${real ? "a real lock" : "a full disk"}), and a kill then keeps both files`, async function () {
          if (real && !canMakeUnreadable()) this.skip();
          const { env, all, pair } = await damagedBeside("-wal");
          const wal = walOf(env);
          // A substitute: no disk can be filled here. Half of the file is really
          // written, and the call gets the error of a full disk.
          const failure = await fullDiskOfIOUtils();
          let tried = 0;
          const parts: Uint8Array[] = [];
          const { killed, copies } = await observing(async (seen) => {
            const choice = expectChoice(await open(env), "damaged");
            const earlier = seen.events.length;
            let release = () => {};
            const lock = async () => {
              if (real && (await IOUtils.exists(wal)))
                release = await makeUnreadable(wal, 0);
            };
            await lock();
            const kills = killsAtFileCalls(env, seen, {
              readable: async (copy) => {
                release();
                await copy();
                await lock();
              },
              then: async (call) => {
                if (call.name !== "copy" || call.path !== wal) return;
                tried++;
                if (real) return;
                await doPartOf(call);
                parts.push(await IOUtils.read(call.target!));
                throw failure;
              },
            });
            try {
              const store = await answer(choice);
              await store.close();
            } finally {
              seen.onCall = undefined;
              release();
            }
            const copies = seen.events
              .slice(earlier)
              .filter(
                ({ action, source }) => action === "copy" && source === wal,
              );
            return { killed: kills, copies };
          });
          const aside = await asideOf(env.directory);
          assertTogether(aside, pair, "-wal", "not killed");
          for (const [name, bytes] of aside)
            if (name.endsWith(`/${STORE_FILES.database}-wal`))
              assert.isTrue(sameBytes(bytes, pair.side), `${name} is whole`);
          for (const [label, left] of killed) {
            const assertBoth = async (inAside: boolean) => {
              for (const [what, bytes] of Object.entries(pair))
                await assertKept(
                  left.directory,
                  bytes,
                  `${label}: the ${what} file`,
                  inAside,
                );
            };
            await assertBoth(false);
            await assertDecidedAgain(left, { answer, empty }, all, label);
            await assertBoth(true);
          }
          assert.isAbove(tried, 0, "the WAL file was to be copied first");
          // A call that was rejected has no end.
          assert.deepEqual(
            copies.map(({ ended }) => ended),
            Array(tried).fill(undefined),
            "every copy of the WAL file failed",
          );
          assert.lengthOf(parts, real ? 0 : tried, "unfinished copies");
          for (const part of parts) {
            assert.isAbove(part.length, 0);
            assert.isBelow(part.length, pair.side.length);
            assert.isTrue(sameBytes(part, pair.side.slice(0, part.length)));
          }
        });
  });

  describe("shutdown", function () {
    for (const step of ["before-log", "before-commit"] as const)
      it(`waits for a running write (held at ${step}), closes the store and leaves no blocker`, async function () {
        const env = await environment();
        await observing(async (seen) => {
          const store = await openStore(env);
          const blocker = onlyBlocker(seen, "an open store has one blocker");
          const hold = holdAt(env, step);
          const writing = store.write({
            collections: [{ path: COLLECTION_A, monitored: true }],
          });
          const answered = Promise.allSettled([writing]);
          try {
            await hold.reached;
            let ended = false;
            const shutdown = atShutdown(blocker).finally(() => (ended = true));
            await letOthersWork(env);
            assert.isFalse(ended, "the shutdown waits for the write");
            hold.release();
            await shutdown;
          } finally {
            hold.release();
          }
          assert.isEmpty(seen.connections(), "every connection is closed");
          assert.isTrue(await isStored(env, COLLECTION_A), "it is committed");
          assert.equal((await answered)[0].status, "fulfilled");
          assert.isEmpty(seen.blockers(), "the blocker is removed");
        });
        const again = await openStore(env, { expectExisting: true });
        assert.deepEqual(await again.collections(), [
          { path: COLLECTION_A, monitored: true },
        ]);
      });

    it("still waits for a write while close() does, and for nothing after it", async function () {
      const env = await environment();
      await observing(async (seen) => {
        const store = await openStore(env);
        const blocker = onlyBlocker(seen, "an open store has one blocker");
        const hold = holdAt(env, "before-commit");
        const writing = store.write({
          collections: [{ path: COLLECTION_A, monitored: true }],
        });
        try {
          await hold.reached;
          const closing = store.close();
          assert.deepEqual(seen.blockers(), [blocker], "while it closes");
          hold.release();
          await Promise.all([writing, closing]);
        } finally {
          hold.release();
        }
        assert.isEmpty(seen.blockers(), "after close()");
        await store.close();
        assert.isEmpty(seen.blockers(), "after a second close()");
      });
    });

    it("ends a pending choice without changing a file", async function () {
      const env = await missingDatabase();
      const before = await filesOf(env.directory);
      await observing(async (seen) => {
        expectChoice(await open(env), "missing");
        await atShutdown(onlyBlocker(seen, "a pending choice has one blocker"));
        assert.isEmpty(seen.connections(), "every connection is closed");
        assert.isEmpty(seen.blockers(), "the blocker is removed");
        await assertUnchanged(env.directory, before);
      });
      // The claim is free again, and nothing was decided.
      await cancel(expectChoice(await open(env), "missing"));
    });

    for (const [decision, decide] of [
      ["restore", async (choice) => (await restore(choice)).store],
      ["startEmpty", startEmpty],
    ] as [
      string,
      (choice: ReturnType<typeof expectChoice>) => Promise<TrackerStore>,
    ][])
      it(`after ${decision} waits for the open store and no longer for the choice`, async function () {
        const env = await missingDatabase();
        await observing(async (seen) => {
          const choice = expectChoice(await open(env), "missing");
          onlyBlocker(seen, "a pending choice has one blocker");
          const store = await decide(choice);
          const blocker = onlyBlocker(seen, "the store has the only blocker");
          await store.write({
            collections: [{ path: COLLECTION_A, monitored: true }],
          });
          await atShutdown(blocker);
          assert.isEmpty(seen.connections(), "every connection is closed");
          assert.isEmpty(seen.blockers(), "the blocker is removed");
          await assertRejects(() => store.renewCopy());
        });
      });

    it("waits for nothing after a choice was cancelled or its recovery failed", async function () {
      const env = await missingDatabase();
      await observing(async (seen) => {
        const cancelled = expectChoice(await open(env), "missing");
        onlyBlocker(seen, "a pending choice has one blocker");
        await cancel(cancelled);
        assert.isEmpty(seen.blockers(), "after cancel()");

        const failing = expectChoice(await open(env), "missing");
        env.onStep = async () => {
          throw new Error("A failure of the test");
        };
        await assertRejects(() => answerOfRestore(failing));
        env.onStep = undefined;
        assert.isEmpty(seen.blockers(), "after a failed recovery");
        assert.isEmpty(seen.connections(), "every connection is closed");
      });
    });
  });

  describe("stored unread counts", function () {
    it("are repaired by recountUnread, which names exactly the wrong ones, and stay right after a restart", async function () {
      const env = await environment();
      const store = await openStore(env);
      // W1 and W3 are versions of each other, so the mark on W1 covers W3.
      await findAlerts(store, env, PAPER_A, [
        { id: "W1", facts: PREPRINT },
        "W2",
      ]);
      await findAlerts(store, env, PAPER_B, [{ id: "W3", facts: JOURNAL }]);
      await findAlerts(store, env, LOCAL_PAPER, ["W4", "W5"]);
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      const right = { [PAPER_A]: 1, [PAPER_B]: 0, [LOCAL_PAPER]: 2 };
      const shown = async (from: TrackerStore) =>
        Object.fromEntries(
          (await from.summaries()).map((row) => [row.path, row.unreadCount]),
        );
      const stored = async () => {
        const counts: Record<string, unknown> = {};
        await withConnection(
          pathOf(env, "database"),
          async (connection) => {
            for (const row of await connection.execute(
              "SELECT path, unread FROM papers",
            ))
              counts[row.getResultByIndex(0) as string] =
                row.getResultByIndex(1);
          },
          true,
        );
        return counts;
      };
      const falsify = async (counts: Record<string, number>) => {
        const other = await connect(pathOf(env, "database"));
        for (const [path, count] of Object.entries(counts))
          await other.execute("UPDATE papers SET unread = ? WHERE path = ?", [
            count,
            path,
          ]);
        await disconnect(other);
      };
      assert.deepEqual(await shown(store), right);
      const state = await stateOf(store);
      const log = await readLog(env);

      for (const wrong of [
        { [PAPER_B]: 1 },
        { [PAPER_B]: 1, [LOCAL_PAPER]: 0 },
        { [PAPER_A]: 0 },
        { [PAPER_A]: 7, [PAPER_B]: 3, [LOCAL_PAPER]: 1 },
      ] as Record<string, number>[]) {
        await falsify(wrong);
        assert.deepEqual(
          await stored(),
          { ...right, ...wrong },
          "the wrong counts are stored",
        );
        assert.sameMembers(await store.recountUnread(), Object.keys(wrong));
        assert.deepEqual(await stored(), right, "the stored counts");
        assert.deepEqual(await shown(store), right, "the shown counts");
        assert.deepEqual(await store.recountUnread(), [], "the next recount");
      }
      assert.deepEqual(await stateOf(store), state, "nothing else changed");
      assert.deepEqual(await readLog(env), log, "a count is no logged change");

      await falsify({ [PAPER_A]: 5 });
      assert.deepEqual(await store.recountUnread(), [PAPER_A]);
      await store.close();
      assert.deepEqual(await stored(), right, "in the closed database");
      const again = await openStore(env, { expectExisting: true });
      assert.deepEqual(await shown(again), right, "after a restart");
      assert.deepEqual(await again.recountUnread(), [], "after a restart");
      await assertCounts(again);
    });
  });
});
