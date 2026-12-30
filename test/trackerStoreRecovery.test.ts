import {
  placeRebuilt,
  scratchCopy,
} from "../src/modules/trackerStore/recovery";
import {
  connect as examine,
  validateDatabase,
  InvalidDatabaseError,
  scalar,
} from "../src/modules/trackerStore/database";
import { DatabaseStatementError } from "../src/modules/trackerStore/boundedConnection";
import { assert } from "chai";
import {
  STORE_FILES,
  type OutboxEntry,
  type RecordBatch,
  type StoreOpening,
  type StoreStep,
  type TrackerStore,
} from "../src/modules/trackerStore/contract";
import { readDeviceId } from "../src/modules/trackerStore/deviceMarker";
import { assertRejects } from "./assertRejects";
import {
  ACCOUNT,
  COLLECTION_A,
  COLLECTION_B,
  DATABASE_DAMAGE,
  FAILURES,
  HIGH_WRITER,
  JOURNAL,
  LOCAL_COLLECTION,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  LOW_WRITER,
  MINUTE,
  OTHER_ACCOUNT,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  START,
  UNRELATED,
  UUID,
  damageFreeList,
  committedWal,
  PAGE_FAULTS,
  addSharedMemory,
  answerOfRestore,
  answerOfStartEmpty,
  asideOf,
  assertCounts,
  assertDisplaced,
  assertKept,
  assertNothingLeftOver,
  assertSound,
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
  copyWithWalBeside,
  leftCopy,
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
  foreignFiles,
  integrityOf,
  iso,
  journalOf,
  killsDuring,
  makeUnreadable,
  mergedBatches,
  nameLog,
  normalized,
  offered,
  open,
  openStore,
  openOrRestore,
  openerOfAnotherLoad,
  pathOf,
  putDatabaseBack,
  readDatabase,
  readLog,
  readableEntries,
  recordsOf,
  restore,
  rewrite,
  sameBytes,
  stampsIn,
  startEmpty,
  stateOf,
  stepsOf,
  temporaryFiles,
  unreadOf,
  walOf,
  watched,
  withConnection,
  writeFiles,
  type LogFile,
  type StoreState,
  type TestEnvironment,
} from "./trackerStoreFixtures";

const WRITE_STEPS: StoreStep[] = [
  "before-log",
  "before-commit",
  "after-commit",
];
const COPY_STEPS: StoreStep[] = [
  "before-copy",
  "before-copy-placed",
  "before-new-log",
];
const RECOVERY_STEPS: StoreStep[] = [
  "before-set-aside",
  "before-rebuilt-placed",
  "after-rebuilt-placed",
];

const DATABASE = STORE_FILES.database;
const COPY = STORE_FILES.copy;
const LOG = STORE_FILES.log;

interface History {
  env: TestEnvironment;
  /** The closed files before the second session. */
  closed: Map<string, Uint8Array>;
  /** The files of the running second session after 0 to 3 of its changes. */
  files: Map<string, Uint8Array>[];
  /** What a caller saw at these moments. */
  states: StoreState[];
  log: LogFile;
}

/**
 * Two sessions, closed. The copy was made when the second one began, and the log
 * holds its three acknowledged changes: a mark, a check and another mark.
 */
async function history(linked: boolean): Promise<History> {
  const env = await environment();
  const first = await openStore(env);
  if (linked) await first.setAccount(ACCOUNT);
  await first.write({
    collections: [{ path: COLLECTION_A, monitored: true }],
    papers: [{ path: PAPER_A, monitored: true }],
  });
  await findAlerts(first, env, PAPER_A, ["W1", "W2", "W3"]);
  if (linked) await first.apply({}, "cursor-1");
  await closeIntoOneFile(env, first);
  const closed = await filesOf(env.directory);

  const store = await openStore(env);
  const files = [await filesOf(env.directory)];
  const states = [await stateOf(store)];
  for (const change of [
    () => store.mark({ paper: PAPER_A, work: "W1", read: true }),
    () =>
      store.recordCheck(
        check(env, PAPER_A, ["W1", "W2", { id: "W4", facts: PREPRINT }]),
      ),
    () => store.mark({ paper: PAPER_A, work: "W2", read: true }),
  ]) {
    env.time += MINUTE;
    await change();
    files.push(await filesOf(env.directory));
    states.push(await stateOf(store));
  }
  const log = await readLog(env);
  assert.lengthOf(log.entries, 3);
  await closeIntoOneFile(env, store);
  env.time += MINUTE;
  return { env, closed, files, states, log };
}

/** Damage that leaves the first page readable, where SQLite's header is. */
const DAMAGE_BELOW_THE_HEADER: [
  what: string,
  damage: (path: string) => Promise<void>,
][] = [
  ...PAGE_FAULTS.map((kind): [string, typeof damagePages] => [
    kind,
    DATABASE_DAMAGE[kind],
  ]),
  ["no store ID", DATABASE_DAMAGE["no store ID"]],
  [
    "every page overwritten behind the first 64 KiB",
    (path) =>
      rewrite(path, (bytes) => {
        // The largest page that SQLite can have.
        assert.isAbove(bytes.length, 65536);
        return bytes.fill(0xa5, 65536);
      }),
  ],
];

/** A third session with one more change: copy and log are newer than before. */
async function continued(scene: History): Promise<StoreState> {
  const store = await openStore(scene.env);
  await store.write({ collections: [{ path: COLLECTION_B, monitored: true }] });
  const state = await stateOf(store);
  await closeIntoOneFile(scene.env, store);
  scene.env.time += MINUTE;
  return state;
}

/** The store shows `expected`, its counts are right, and both survive a restart. */
async function assertSettled(
  env: TestEnvironment,
  store: TrackerStore,
  expected: StoreState | RecordBatch,
): Promise<void> {
  const full = "records" in expected;
  const seen = async (from: TrackerStore) =>
    full ? stateOf(from) : recordsOf(from);
  assert.deepEqual(await seen(store), expected);
  await assertCounts(store);
  await store.close();
  const again = await openStore(env, { expectExisting: true });
  assert.deepEqual(await seen(again), expected, "after a restart");
  await again.write({
    collections: [{ path: COLLECTION_B, monitored: false }],
  });
  const changed = await recordsOf(again);
  await again.close();
  const last = await openStore(env, { expectExisting: true });
  assert.deepEqual(await recordsOf(last), changed, "new changes are kept");
  await last.close();
  await assertSound(env);
}

/**
 * An injected failure at a step of an opening rejects the call itself, as the
 * contract says of `StoreStep`, and is not answered with a `StoreOpening`.
 */
async function assertOpeningFails(
  env: TestEnvironment,
  step: StoreStep,
  failure: unknown,
  call: () => Promise<StoreOpening>,
  label: string,
): Promise<void> {
  env.steps.length = 0;
  failAt(env, step, failure);
  const error = await assertRejects(call);
  assert.equal((error as Error).name, "StoreStoppedError", label);
  assert.equal(env.steps.at(-1), step, `${label}: the step was reached`);
}

/** The WAL file of another, running store, with rows that no other store has. */
async function walOfAnotherStore(): Promise<Uint8Array> {
  const env = await environment();
  const store = await openStore(env);
  await store.write({
    collections: [{ path: COLLECTION_B, monitored: true }],
    papers: [{ path: PAPER_B, monitored: true }],
  });
  const wal = (await filesOf(env.directory)).get(`${DATABASE}-wal`);
  assert.isAbove(wal?.length ?? 0, 0, "the WAL file has content");
  await store.close();
  return wal!;
}

interface Operation {
  name: string;
  linked: boolean;
  steps: StoreStep[];
  /** The step from which on the change counts. */
  counts: StoreStep;
  /** The outbox entries keep their IDs in a recovery from the log. */
  sameIds?: boolean;
  run(store: TrackerStore, env: TestEnvironment): Promise<unknown>;
}
const OPERATIONS: Operation[] = [
  {
    name: "a write",
    linked: true,
    steps: WRITE_STEPS,
    counts: "before-commit",
    sameIds: true,
    run: (store) =>
      store.write({
        collections: [{ path: COLLECTION_A, monitored: false }],
        papers: [
          { path: PAPER_A, monitored: true },
          { path: PAPER_B, monitored: true },
        ],
      }),
  },
  {
    name: "a check",
    linked: true,
    steps: WRITE_STEPS,
    counts: "before-commit",
    sameIds: true,
    run: (store, env) =>
      store.recordCheck(
        check(env, PAPER_A, ["W2", "W4", { id: "W5", facts: JOURNAL }]),
      ),
  },
  {
    name: "a mark without an account",
    linked: false,
    steps: WRITE_STEPS,
    counts: "before-commit",
    sameIds: true,
    run: (store) => store.mark({ paper: PAPER_A, work: "W1", read: true }),
  },
  ...[true, false].map((linked) => ({
    name: `Mark as Unread ${linked ? "with" : "without"} an account`,
    linked,
    steps: WRITE_STEPS,
    counts: "before-commit" as const,
    sameIds: true,
    run: (store: TrackerStore) =>
      store.mark({ paper: PAPER_A, work: "W2", read: false }),
  })),
  {
    name: "a page of foreign rows",
    linked: true,
    steps: ["before-commit", "after-commit"],
    counts: "after-commit",
    sameIds: true,
    run: (store) =>
      store.apply(
        {
          relationships: [
            {
              paper: PAPER_A,
              work: "W6",
              firstSeen: iso(START + MINUTE),
              alert: true,
            },
          ],
          works: [
            {
              id: "W1",
              mark: {
                value: true,
                stamp: { sequence: START * 2, writer: LOW_WRITER },
              },
            },
          ],
        },
        "cursor-2",
      ),
  },
  {
    name: "linking an account",
    linked: false,
    steps: WRITE_STEPS,
    counts: "before-commit",
    sameIds: true,
    run: (store) => store.setAccount(ACCOUNT),
  },
  {
    name: "joining the account again",
    linked: true,
    steps: WRITE_STEPS,
    counts: "before-commit",
    sameIds: true,
    run: (store) => store.rejoin(),
  },
  {
    name: "leaving an account",
    linked: true,
    steps: [...COPY_STEPS, ...WRITE_STEPS],
    counts: "before-commit",
    run: (store) => store.setAccount(null),
  },
  {
    name: "changing the account",
    linked: true,
    steps: [...COPY_STEPS, ...WRITE_STEPS],
    counts: "before-commit",
    sameIds: true,
    run: (store) => store.setAccount(OTHER_ACCOUNT),
  },
  {
    name: "moving a library",
    linked: true,
    steps: [...WRITE_STEPS, ...COPY_STEPS],
    counts: "before-commit",
    run: (store) => store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
  },
  {
    name: "renewing the copy",
    linked: true,
    steps: COPY_STEPS,
    counts: "before-copy",
    sameIds: true,
    run: (store) => store.renewCopy(),
  },
];

/** The operations with a transaction; foreign rows enter no log. */
const TRANSACTIONS = OPERATIONS.filter(({ steps }) =>
  steps.includes("before-commit"),
).map((operation) => ({
  ...operation,
  logged: operation.steps.includes("before-log"),
}));
/** The operations that may enter a whole state or library into the outbox. */
const TRANSITIONS = OPERATIONS.filter(({ name }) =>
  [
    "linking an account",
    "joining the account again",
    "changing the account",
    "moving a library",
  ].includes(name),
);
/** All that makes a new copy. An opening is no operation of an open store. */
const COPYING: (Pick<Operation, "name" | "linked"> & Partial<Operation>)[] = [
  ...OPERATIONS.filter(({ steps }) => steps.includes("before-copy")),
  { name: "an opening", linked: true },
];

/** What can be killed at a step, and what it needs before. */
interface Interrupted {
  name: string;
  /** Starting empty sets every file aside, so nobody else's files lie there. */
  foreign: boolean;
  /** Steps that it passes, each of which can fail. */
  steps: StoreStep[];
  /** Prepares the folder; `place` puts the foreign files into it. */
  prepare(place: (env: TestEnvironment) => Promise<void>): Promise<{
    env: TestEnvironment;
    run(): Promise<TrackerStore>;
  }>;
}
/** A closed store whose database is damaged, with somebody else's files. */
async function damagedHistory(
  linked: boolean,
  place: (env: TestEnvironment) => Promise<void>,
): Promise<TestEnvironment> {
  const { env } = await history(linked);
  await damagePages(pathOf(env, "database"));
  await place(env);
  return env;
}
const INTERRUPTED: Interrupted[] = [
  {
    name: "a first start",
    foreign: true,
    steps: COPY_STEPS,
    prepare: async (place) => {
      const env = await environment();
      await place(env);
      return { env, run: () => openStore(env) };
    },
  },
  {
    name: "an opening",
    foreign: true,
    steps: COPY_STEPS,
    prepare: async (place) => {
      const { env } = await history(false);
      await place(env);
      return { env, run: () => openStore(env) };
    },
  },
  {
    name: "a recovery that runs by itself",
    foreign: true,
    steps: [...RECOVERY_STEPS, ...COPY_STEPS],
    prepare: async (place) => {
      const env = await damagedHistory(true, place);
      return { env, run: async () => expectOpen(await open(env)).store };
    },
  },
  {
    name: "a recovery that the user chose",
    foreign: true,
    steps: [...RECOVERY_STEPS, ...COPY_STEPS],
    prepare: async (place) => {
      const env = await damagedHistory(false, place);
      const choice = expectChoice(await open(env), "damaged");
      return { env, run: async () => (await restore(choice)).store };
    },
  },
  {
    name: "an empty start",
    foreign: false,
    steps: COPY_STEPS,
    prepare: async (place) => {
      const env = await damagedHistory(false, place);
      const choice = expectChoice(await open(env), "damaged");
      return { env, run: () => startEmpty(choice) };
    },
  },
  {
    name: "renewing the copy",
    foreign: true,
    steps: COPY_STEPS,
    prepare: async (place) => {
      const { env } = await history(true);
      await place(env);
      const store = await openStore(env);
      return {
        env,
        run: async () => {
          await store.renewCopy();
          return store;
        },
      };
    },
  },
];

/** Every problem that leaves a decision to the user without an account. */
const UNDECIDED: [
  problem: "damaged" | "missing" | "older" | "incomplete-log",
  cause: (scene: History) => Promise<unknown>,
][] = [
  ["damaged", ({ env }) => damagePages(pathOf(env, "database"))],
  ["missing", ({ env }) => IOUtils.remove(pathOf(env, "database"))],
  [
    "older",
    async (scene) => {
      await continued(scene);
      await putDatabaseBack(scene.env, scene.closed);
    },
  ],
  ["incomplete-log", ({ env }) => damageLine(env, 0)],
];

interface StoreFiles {
  database: Uint8Array;
  copy: Uint8Array;
  log: Uint8Array;
}

/** Puts these files, and no others, into a folder of their own. */
async function folderWith(
  files: Partial<StoreFiles>,
): Promise<TestEnvironment> {
  const env = await environment();
  await IOUtils.makeDirectory(env.directory, { createAncestors: true });
  for (const name of ["database", "copy", "log"] as const)
    if (files[name]) await IOUtils.write(pathOf(env, name), files[name]);
  return env;
}

/** Opens a store on `files`, changes it, and returns the closed files. */
async function filesAfter(
  files: Partial<StoreFiles>,
  change?: (store: TrackerStore) => Promise<unknown>,
): Promise<StoreFiles> {
  const env = await folderWith(files);
  const store = await openStore(env);
  await change?.(store);
  await closeIntoOneFile(env, store);
  const after = await filesOf(env.directory);
  return {
    database: after.get(DATABASE)!,
    copy: after.get(COPY)!,
    log: after.get(LOG)!,
  };
}

/** Real files of one store after its first start and after one change more. */
async function earlyFiles() {
  const empty = await filesAfter({});
  const written = await filesAfter(empty, (store) =>
    store.write({ collections: [{ path: COLLECTION_A, monitored: true }] }),
  );
  return {
    empty,
    /** One logged change, which the copy does not have. */
    written,
    /** The same after another opening, which renewed the copy. */
    copied: await filesAfter(written),
    /** Rows that no log entry names; the copy has them too. */
    pulled: await filesAfter(empty, async (store) => {
      await store.apply({
        papers: [{ path: PAPER_A, seed: "W9001" }],
        relationships: [
          { paper: PAPER_A, work: "W1", firstSeen: iso(START), alert: true },
        ],
      });
      await store.renewCopy();
    }),
    /** A logged change that is no record. */
    linked: await filesAfter(empty, (store) => store.setAccount(ACCOUNT)),
    /** Another store after its own first start. */
    other: await filesAfter({}),
  };
}

/** Files of SQLite that can lie beside the place of a missing database. */
const LEFT_BESIDE: [suffix: string, left: () => Promise<Uint8Array>][] = [
  ["-wal", walOfAnotherStore],
  ["-journal", async () => journalOf((await history(false)).closed)],
];

const DATABASE_DAMAGES = Object.entries(DATABASE_DAMAGE);

describe("tracker store recovery", function () {
  this.timeout(180_000);

  afterEach(cleanUp);

  for (const kind of PAGE_FAULTS) {
    it(
      "refuses " + kind + " in the rebuilt file before setting anything aside",
      async function () {
        const { env, states } = await history(true);
        const db = pathOf(env, "database");
        const old = await filesOf(env.directory);
        const { header, entries } = await readLog(env);
        const counter = header.base + entries.length;
        const scratch = await scratchCopy(env, db);
        try {
          const sound = await examine(scratch);
          let info;
          try {
            info = await validateDatabase(sound);
          } finally {
            await sound.close();
          }
          await committedWal(scratch, kind);
          const rebuilt = await examine(scratch);
          const failed = await placeRebuilt(env, {
            path: scratch,
            db: rebuilt,
            info,
          }).then(
            async (placed) => {
              await placed.close();
              return undefined;
            },
            (error: unknown) => error,
          );
          assert.instanceOf(failed, InvalidDatabaseError);
          await IOUtils.remove(scratch, { ignoreAbsent: true });
          await IOUtils.remove(scratch + "-wal", { ignoreAbsent: true });
          await IOUtils.remove(scratch + "-shm", { ignoreAbsent: true });
          await assertUndecided(env.directory, old);
          const live = await openStore(env);
          assert.deepEqual(await stateOf(live), states[3]);
          await live.close();
          await assertSound(env, counter);
          await assertSettled(env, await openStore(env), states[3]);
        } finally {
          await IOUtils.remove(scratch, { ignoreAbsent: true });
          await IOUtils.remove(scratch + "-wal", { ignoreAbsent: true });
          await IOUtils.remove(scratch + "-shm", { ignoreAbsent: true });
        }
      },
    );
    for (const linked of [false, true])
      for (const file of ["database", "copy", "both"] as const)
        it(
          "rejects " +
            kind +
            " in " +
            file +
            " beside committed WAL rows, linked=" +
            linked,
          async function () {
            const { env, states } = await history(linked);
            const db = pathOf(env, "database");
            const copy = pathOf(env, "copy");
            // Consolidate first so that the log cannot supply a missing WAL.
            const source = await openStore(env);
            await closeIntoOneFile(env, source);
            const original = await filesOf(env.directory);
            const counter = (await readLog(env)).header.base;
            // Retain a real log entry even when neither file is usable. This
            // collection change cannot recreate any decision or earlier outbox row.
            if (file === "both") {
              const later = await openStore(env);
              await later.write({
                collections: [{ path: COLLECTION_B, monitored: true }],
              });
              await closeIntoOneFile(env, later);
              await IOUtils.write(db, original.get(DATABASE)!);
            }
            for (const path of [db, copy])
              await committedWal(
                path,
                file === "both" || path === pathOf(env, file) ? kind : "",
              );
            const settled = async (store: TrackerStore) => {
              assert.deepEqual(await stateOf(store), states[3]);
              await store.close();
              await assertSound(env, counter);
              const again = await openStore(env, { expectExisting: true });
              await assertSettled(env, again, states[3]);
            };
            const evidence = await filesOf(env.directory);
            const opening = await open(env, { expectExisting: true });
            if (file === "copy") {
              const live = expectOpen(opening).store;
              await assertKept(env.directory, evidence.get(COPY)!, "bad copy");
              await assertKept(
                env.directory,
                evidence.get(COPY + "-wal")!,
                "bad copy WAL",
              );
              await settled(live);
              return;
            }
            if (linked && file === "database") {
              const live = expectOpen(opening).store;
              await assertDisplaced(
                env.directory,
                evidence.get(DATABASE)!,
                evidence.get(DATABASE + "-wal"),
              );
              await settled(live);
              return;
            }
            const choice = expectChoice(opening, "damaged");
            assert.equal(offered(choice).complete, file !== "both");
            await assertUndecided(env.directory, evidence);
            if (file === "both") {
              await cancel(choice);
              await assertUndecided(env.directory, evidence);
              await cancel(
                expectChoice(
                  await open(env, { expectExisting: true }),
                  "damaged",
                ),
              );
              await assertUndecided(env.directory, evidence);
            } else {
              const result = await restore(choice);
              await assertKept(
                env.directory,
                evidence.get(DATABASE)!,
                "database",
              );
              await assertKept(
                env.directory,
                evidence.get(DATABASE + "-wal")!,
                "displaced WAL",
              );
              assert.isEmpty((await readLog(env)).entries);
              await settled(result.store);
            }
          },
        );
  }

  it("linked opening treats a failed rollback after damage as unreadable and retains the damage report", async function () {
    await checkOpeningFault("rollback");
  });

  it("corruption during DROP VIEW is damage and leaves the originals intact", async function () {
    await checkOpeningFault("corruption");
  });

  it("I/O during DROP VIEW is unreadable and leaves the originals intact", async function () {
    await checkOpeningFault("drop I/O");
  });

  async function checkOpeningFault(
    fault: "rollback" | "corruption" | "drop I/O",
  ) {
    const { env, states } = await history(fault === "rollback");
    if (fault === "rollback")
      await damageFreeList(pathOf(env, "database"), PAGE_FAULTS[0]);
    const before = await filesOf(env.directory);
    const services = Services as unknown as {
      storage: typeof Services.storage;
    };
    const storage = services.storage;
    const log = Zotero.logError;
    const reports: string[] = [];
    let checked = false,
      failed = false;
    const attach = (native: mozIStorageAsyncConnection) =>
      // An empty target: the host's own members cannot be replaced on a proxy.
      new Proxy({} as mozIStorageAsyncConnection, {
        get(_target, name) {
          if (name === "createAsyncStatement")
            return (sql: string) => {
              if (fault !== "rollback" && !failed && /DROP\s+VIEW/i.test(sql)) {
                checked = failed = true;
                if (fault === "drop I/O")
                  throw new DatabaseStatementError("disk I/O error", 10);
                throw new DatabaseStatementError(
                  "database disk image is malformed",
                  11,
                );
              }
              if (/integrity_check/i.test(sql)) checked = true;
              if (checked && !failed && /^ROLLBACK/i.test(sql)) {
                failed = true;
                throw new DatabaseStatementError("fixture rollback I/O", 10);
              }
              return native.createAsyncStatement(sql);
            };
          const member = Reflect.get(native, name, native);
          return typeof member === "function" ? member.bind(native) : member;
        },
      });
    // Only the first examination gets the device failure. The integrity
    // result is SQLite's own, from the damaged database on disk.
    // Sqlite.sys.mjs requires a native connection at the wrapping boundary.
    // Keep the proxy for the bounded statements, including ROLLBACK.
    const nativeOf = new WeakMap<
      mozIStorageAsyncConnection,
      mozIStorageAsyncConnection
    >();
    const { Sqlite } = ChromeUtils.importESModule(
      "resource://gre/modules/Sqlite.sys.mjs",
    ) as unknown as {
      Sqlite: {
        wrapStorageConnection(options: {
          connection: mozIStorageAsyncConnection;
        }): Promise<unknown>;
      };
    };
    const wrap = Sqlite.wrapStorageConnection;
    Sqlite.wrapStorageConnection = ({ connection }) =>
      wrap.call(Sqlite, {
        connection: nativeOf.get(connection) ?? connection,
      });
    const openNative = storage.openAsyncDatabase.bind(storage);
    services.storage = {
      openAsyncDatabase: (...args: Parameters<typeof openNative>) => {
        const callback = args[3] as (status: number, value: unknown) => void;
        if (
          (args[0] as unknown as nsIFile).path.startsWith(env.directory) &&
          !checked
        ) {
          args[3] = ((status: number, value: nsISupports) => {
            if (!Components.isSuccessCode(status))
              return callback(status, value);
            const native = value.QueryInterface!(Ci.mozIStorageAsyncConnection);
            const proxy = attach(native);
            nativeOf.set(proxy, native);
            callback(status, { QueryInterface: () => proxy });
          }) as (typeof args)[3];
        }
        return openNative(...args);
      },
    } as typeof storage;
    Zotero.logError = (error) => {
      let reason: unknown = error;
      const visited = new Set<unknown>();
      while (reason && !visited.has(reason)) {
        visited.add(reason);
        reports.push(String(reason));
        reason = (reason as Error).cause;
      }
    };
    try {
      const choice = expectChoice(
        await open(env, { expectExisting: true }),
        fault === "corruption" ? "damaged" : "unreadable",
      );
      await cancel(choice);
    } finally {
      Sqlite.wrapStorageConnection = wrap;
      services.storage = storage;
      Zotero.logError = log;
    }
    assert.isTrue(failed);
    if (fault !== "rollback") {
      await assertUndecided(env.directory, before);
      await assertSettled(env, await openStore(env), states[3]);
      return;
    }
    assert.match(
      reports.join(" "),
      /freelist|free list|free pages|InvalidDatabaseError|Invalid tracker database/i,
      "the integrity error, not only the failure to roll back",
    );
    await assertUndecided(env.directory, before);
    const reopened = expectOpen(await open(env, { expectExisting: true }));
    assert.include(reopened.recovered, { changes: 3, complete: true });
    await assertDisplaced(
      env.directory,
      before.get(DATABASE)!,
      before.get(DATABASE + "-wal"),
    );
    await assertSettled(env, reopened.store, states[3]);
  }

  for (const fault of [
    "empty",
    "free",
    "drop",
    "quoted view",
    "check",
    "rollback",
    "check and rollback",
    "cancel",
    "damage",
  ]) {
    it("validation restores the same connection: " + fault, async function () {
      const env = await environment();
      const store = await openStore(env);
      await closeIntoOneFile(env, store);
      const path = pathOf(env, "database");
      if (fault === "damage") await DATABASE_DAMAGE[PAGE_FAULTS[2]](path);
      const db = await examine(path);
      try {
        if (fault === "free") {
          await db.execute("CREATE TABLE unused(data)");
          await db.execute("INSERT INTO unused VALUES(zeroblob(131072))");
          await db.execute("DROP TABLE unused");
          assert.isAbove(await scalar<number>(db, "PRAGMA freelist_count"), 0);
        }
        const views = async () =>
          (
            await db.execute(
              "SELECT name,sql FROM sqlite_schema WHERE type='view' ORDER BY name",
            )
          ).map((row) => [row.getResultByIndex(0), row.getResultByIndex(1)]);
        if (fault === "quoted view")
          await db.execute('CREATE VIEW "a ""quoted"" view" AS SELECT 1');
        const before = await views();
        assert.lengthOf(before, fault === "quoted view" ? 5 : 4);
        const execute = db.execute.bind(db);
        let transaction = false;
        let dropped = 0,
          checked = false,
          rolled = false;
        const io = new DatabaseStatementError("disk I/O error", 10);
        const interrupted = new DatabaseStatementError("interrupted", 9);
        const rollback = new DatabaseStatementError("rollback I/O", 10);
        // A real connection. Inject errors at statement boundaries because the
        // sandbox cannot pull a disk at a chosen instant.
        db.execute = async (sql, ...args) => {
          if (/BEGIN\s+IMMEDIATE/i.test(sql)) transaction = true;
          if (/DROP\s+VIEW/i.test(sql))
            assert.isTrue(
              transaction,
              "the check and schema changes share one writer",
            );
          if (/DROP\s+VIEW/i.test(sql) && ++dropped === 2 && fault === "drop")
            throw io;
          if (/integrity_check/i.test(sql)) {
            checked = true;
            assert.isTrue(transaction);
            assert.isEmpty(await views());
            if (fault.includes("check")) throw io;
            if (fault === "cancel") throw interrupted;
          }
          if (/^ROLLBACK/i.test(sql)) {
            rolled = true;
            if (fault.includes("rollback")) throw rollback;
          }
          return execute(sql, ...args);
        };
        const result = await validateDatabase(db).catch((e: unknown) => e);
        assert.isTrue(rolled, "explicit rollback before close");
        if (fault !== "drop") assert.isTrue(checked);
        if (fault === "damage") assert.instanceOf(result, InvalidDatabaseError);
        else if (["empty", "free", "quoted view"].includes(fault))
          assert.equal((result as { counter: number }).counter, 0);
        else
          assert.strictEqual(
            result,
            fault === "cancel"
              ? interrupted
              : fault === "rollback"
                ? rollback
                : io,
          );
        if (!fault.includes("rollback")) {
          assert.deepEqual(await views(), before);
          await execute("BEGIN IMMEDIATE");
          await execute("ROLLBACK");
        }
      } finally {
        await db.close();
      }
      await withConnection(path, async (c) => {
        assert.lengthOf(
          await c.execute("SELECT name FROM sqlite_schema WHERE type='view'"),
          fault === "quoted view" ? 5 : 4,
        );
      });
    });
  }

  describe("a kill or a failure at every step of a change", function () {
    /** A store with rows in the copy and one acknowledged change in the log. */
    async function prepared(linked: boolean) {
      const env = await environment();
      const first = await openStore(env);
      if (linked) {
        await first.setAccount(ACCOUNT);
        await first.apply({}, "cursor-1");
      }
      await first.write({
        collections: [
          { path: COLLECTION_A, monitored: true },
          { path: LOCAL_COLLECTION, monitored: true },
        ],
      });
      await findAlerts(first, env, PAPER_A, [
        { id: "W1", facts: PREPRINT },
        "W2",
      ]);
      await findAlerts(first, env, LOCAL_PAPER, ["W2", "W3"]);
      await first.close();
      const store = await openStore(env);
      await store.mark({ paper: PAPER_A, work: "W2", read: true });
      env.time += MINUTE;
      return { env, store, before: await stateOf(store) };
    }

    const visible = (
      state: StoreState,
      operation: Pick<Operation, "sameIds">,
    ) =>
      operation.sameIds
        ? state
        : { ...state, operationIds: undefined, outbox: undefined };

    for (const { name, ...operation } of OPERATIONS) {
      it(`${name}: a kill keeps all that was acknowledged and no part of a change`, async function () {
        const { env, store, before } = await prepared(operation.linked);
        const { shots } = await killsDuring(env, () =>
          operation.run(store, env),
        );
        const after = await stateOf(store);
        assert.deepEqual(stepsOf(shots), operation.steps);
        const from = operation.steps.indexOf(operation.counts);
        for (const [index, shot] of shots.entries()) {
          const expected = index < from ? before : after;
          const reopened = await openStore(shot.env, { expectExisting: true });
          const state = await stateOf(reopened);
          assert.deepEqual(
            visible(state, operation),
            visible(expected, operation),
            `killed at ${shot.step}`,
          );
          assert.equal(
            new Set(state.operationIds).size,
            state.operationIds.length,
            "no outbox entry twice",
          );
          await assertSettled(shot.env, reopened, state);
        }
      });

      it(`${name}: a failure stops the store, and the next opening decides alike`, async function () {
        const failures = Object.entries(FAILURES);
        for (const [index, step] of operation.steps.entries()) {
          const [what, failure] = failures[index % failures.length];
          const label = `${what} at ${step}`;
          const { env, store, before } = await prepared(operation.linked);
          const twin = await copyOf(env);
          assert.isFalse(store.stopped);
          failAt(env, step, await failure());
          const error = await assertRejects(() => operation.run(store, env));
          assert.equal((error as Error).name, "StoreStoppedError", label);
          assert.isTrue(store.stopped, label);

          // Reads go on; no write does, although the cause is gone.
          assert.isDefined(await store.paper(PAPER_A), label);
          assert.isNotEmpty(await store.citations(PAPER_A), label);
          const failed = await stateOf(store);
          const files = await filesOf(env.directory);
          const [pendingId] = failed.operationIds;
          if (!pendingId)
            assert.isTrue(
              !operation.linked || failed.account === null,
              `${label}: only without an account nothing is pending`,
            );
          const hasLocalRows = failed.records.papers!.some((row) =>
            row.path.startsWith(`${LOCAL_LIBRARY}/`),
          );
          for (const write of [
            () =>
              store.write({
                collections: [{ path: COLLECTION_B, monitored: true }],
              }),
            () => store.recordCheck(check(env, PAPER_B, ["W7"])),
            () => store.mark({ paper: PAPER_A, work: "W1", read: true }),
            () => store.apply({}, "cursor-9"),
            () => store.renewCopy(),
            () => store.setAccount(OTHER_ACCOUNT),
            ...(hasLocalRows
              ? [
                  () =>
                    store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
                ]
              : []),
            ...(pendingId ? [() => store.acknowledge([pendingId])] : []),
          ])
            assert.equal(
              ((await assertRejects(write)) as Error).name,
              "StoreStoppedError",
              label,
            );
          assert.deepEqual(await stateOf(store), failed, `${label}: state`);
          await assertUnchanged(env.directory, files);
          await store.close();

          // The same change on a twin without a failure gives the comparison.
          const other = await openStore(twin);
          await operation.run(other, twin);
          const after = await stateOf(other);
          const kept = index >= operation.steps.indexOf(operation.counts);
          const reopened = await openStore(env, { expectExisting: true });
          assert.isFalse(reopened.stopped);
          const state = await stateOf(reopened);
          const values = (from: StoreState) =>
            JSON.parse(
              JSON.stringify({
                ...from,
                operationIds: undefined,
                outbox: operation.sameIds
                  ? from.outbox.map((entry) => entry.batch ?? "whole")
                  : undefined,
              }).replace(/"writer":"[^"]*"/g, '"writer":""'),
            );
          if (kept) assert.deepEqual(values(state), values(after), label);
          else assert.deepEqual(state, before, label);
          await assertSettled(env, reopened, state);
          await other.close();
        }
      });
    }

    for (const { name, linked, steps, counts, run } of TRANSITIONS)
      it(`${name}: a recovery from the log keeps the operation ID that the log names, and what it stands for`, async function () {
        const { env, store } = await prepared(linked);
        const { shots } = await killsDuring(env, () => run(store, env));
        const after = await stateOf(store);
        const under = (entries: OutboxEntry[], id: string) =>
          entries.filter((entry) => entry.operationId === id);
        assert.deepEqual(stepsOf(shots), steps);
        for (const { step, env: killed } of shots.slice(
          steps.indexOf(counts),
        )) {
          const { operationId, move, account } = (
            await readLog(killed)
          ).entries.at(-1)!;
          assert.isTrue(
            move !== undefined || account !== undefined,
            `${step}: the last entry of the log is this change`,
          );
          const [expected, ...others] = under(after.outbox, operationId);
          assert.isDefined(expected, `${step}: the logged operation waits`);
          assert.isEmpty(others, step);
          if (move) assert.isNotEmpty(expected.batch, step);
          else assert.deepEqual(after.outbox, [{ operationId, whole: true }]);
          for (const damaged of [false, true]) {
            const label = `${step}, ${damaged ? "rebuilt" : "applied to the database"}`;
            const left = await copyOf(killed);
            if (damaged) {
              await damagePages(pathOf(left, "database"));
              await IOUtils.remove(walOf(left), { ignoreAbsent: true });
            }
            const opened = expectOpen(await open(left));
            assert.equal(!!opened.recovered, damaged, label);
            const { outbox, operationIds, pending, records } = await stateOf(
              opened.store,
            );
            assert.deepEqual(records, after.records, label);
            // Nothing was acknowledged, so every row waits under its new path.
            if (move) assert.deepEqual(pending, records, label);
            const again = under(outbox, operationId);
            assert.lengthOf(again, 1, `${label}: it waits under its logged ID`);
            // The rows of a move may be divided in another way, but nothing new
            // may hide behind an ID the server knows.
            if (move)
              assert.deepEqual(
                mergedBatches([expected.batch!, again[0].batch!]),
                expected.batch,
                label,
              );
            else assert.deepEqual(outbox, after.outbox, label);
            assert.equal(
              new Set(operationIds).size,
              operationIds.length,
              `${label}: no ID twice`,
            );
            await opened.store.close();
          }
        }
      });

    for (const { name, linked, steps, run, logged } of TRANSACTIONS)
      it(`${name}: another connection sees nothing of it before the commit, ${logged ? "when its whole log entry is on disk" : "and no log entry is written"}`, async function () {
        const { env, store } = await prepared(linked);
        const look = async () => ({
          log: await readLog(env),
          content: await readDatabase(pathOf(env, "database"), true),
        });
        const start = await look();
        const seen = await watched(env, look, () => run(store, env));
        const commit = seen.get("before-commit")!;
        const committed = seen.get("after-commit")!;
        assert.notDeepEqual(committed.content, commit.content, "committed");
        assert.deepEqual(committed.log, commit.log, "the log was whole");
        if (!logged) {
          assert.deepEqual(commit, start, "nothing is committed or logged");
          assert.deepEqual(await readLog(env), start.log);
          return;
        }
        const before = seen.get("before-log")!;
        // Leaving an account begins a new log before its own change.
        if (steps[0] === "before-log") assert.deepEqual(before, start);
        else assert.deepEqual(before.log.entries, []);
        assert.deepEqual(commit.log.header, before.log.header);
        assert.lengthOf(commit.log.entries, before.log.entries.length + 1);
        assert.deepEqual(
          commit.log.entries.slice(0, -1),
          before.log.entries,
          "the earlier entries",
        );
        assert.deepEqual(commit.content, before.content, "not committed yet");
      });

    for (const { name, linked, run } of COPYING)
      it(`${name}: the new copy is whole before it replaces the old one, and the old log stays until then`, async function () {
        const { env, store } = await prepared(linked);
        if (!run) await store.close();
        let records: RecordBatch = {};
        const seen = await watched(
          env,
          () => filesOf(env.directory),
          async () => {
            if (run) await run(store, env);
            records = await recordsOf(run ? store : await openStore(env));
          },
        );
        const [start, made, placed] = COPY_STEPS.map((step) => seen.get(step)!);
        const same = (files: Map<string, Uint8Array>, file: string) =>
          sameBytes(files.get(file)!, start.get(file)!);

        /** The file holds the whole state: as the only one, it restores it. */
        const assertWhole = async (copy: Uint8Array, what: string) => {
          const alone = await environment();
          await writeFiles(alone.directory, new Map([[COPY, copy]]));
          const choice = expectChoice(await open(alone), "missing");
          const restored = (await restore(choice)).store;
          assert.deepEqual(await recordsOf(restored), records, what);
          await restored.close();
        };
        assert.isTrue(same(made, COPY), "the old copy is still in place");
        assert.isTrue(same(made, LOG), "the old log goes on");
        const temporary = [...made.keys()].filter(
          (file) => !start.has(file) && !/-(?:wal|journal)$/.test(file),
        );
        assert.lengthOf(temporary, 1, "the new copy has a temporary name");
        await assertWhole(made.get(temporary[0])!, "under its temporary name");

        assert.isFalse(same(placed, COPY), "the new copy is in place");
        assert.isTrue(same(placed, LOG), "the old log still exists");
        await assertWhole(placed.get(COPY)!, "in its place");

        const old = new TextDecoder().decode(start.get(LOG)!).split("\n");
        const { header } = await readLog(env);
        assert.equal(
          header.base,
          JSON.parse(old[0].slice(65)).base + old.length - 2,
          "the new log follows the new copy",
        );
      });

    it("loses nothing to a kill or a failure while a store is opened", async function () {
      // The change that was not committed exists in the log alone.
      const { env, store } = await prepared(true);
      const { shots } = await killsDuring(env, () =>
        store.mark({ paper: PAPER_A, work: "W1", read: true }),
      );
      const expected = await stateOf(store);
      const killed = shots.find((shot) => shot.step === "before-commit")!.env;
      const files = await filesOf(killed.directory);

      const opened = await killsDuring(killed, () => openStore(killed));
      assert.deepEqual(stepsOf(opened.shots), COPY_STEPS);
      for (const shot of opened.shots)
        await assertSettled(
          shot.env,
          await openStore(shot.env, { expectExisting: true }),
          expected,
        );

      for (const step of COPY_STEPS)
        for (const [what, failure] of Object.entries(FAILURES)) {
          const again = await environment();
          again.time = killed.time;
          await writeFiles(again.directory, files);
          await assertOpeningFails(
            again,
            step,
            await failure(),
            () => open(again),
            `${what} at ${step}`,
          );
          await assertSettled(
            again,
            await openStore(again, { expectExisting: true }),
            expected,
          );
        }
    });

    it("finishes the running change when it is closed, and keeps or refuses each waiting one as a whole", async function () {
      const { env, store } = await prepared(true);
      let reached!: () => void;
      let release!: () => void;
      const running = new Promise<void>((resolve) => (reached = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      env.onStep = async (step) => {
        if (step !== "before-log") return;
        env.onStep = undefined;
        reached();
        await released;
      };
      const paths = Array.from({ length: 5 }, (_, index) => ({
        collection: `users/7/collections/AAAA000${index}`,
        paper: `users/7/items/AAAA000${index}`,
      }));
      const writes = Promise.allSettled(
        paths.map(({ collection, paper }) =>
          store.write({
            collections: [{ path: collection, monitored: true }],
            papers: [{ path: paper, monitored: true }],
          }),
        ),
      );
      await running;
      const closing = [store.close(), store.close()];
      release();
      const results = await writes;
      await Promise.all(closing);
      await store.close();
      assert.equal(results[0].status, "fulfilled", "the running change");
      await assertRejects(() =>
        store.write({ collections: [{ path: COLLECTION_B, monitored: true }] }),
      );

      const again = await openStore(env, { expectExisting: true });
      const records = await recordsOf(again);
      for (const [index, { collection, paper }] of paths.entries()) {
        const kept = results[index].status === "fulfilled";
        assert.equal(
          records.collections!.some((row) => row.path === collection),
          kept,
          collection,
        );
        assert.equal(
          records.papers!.some((row) => row.path === paper),
          kept,
          paper,
        );
      }
    });
  });

  describe("the claim and what is not damage", function () {
    it("stops a second opening of one directory until the first store is closed", async function () {
      const env = await environment();
      const both = await Promise.all([open(env), open(env)]);
      const [winner] = both.filter((opening) => opening.kind === "open");
      const [loser] = both.filter((opening) => opening.kind !== "open");
      expectStopped(loser, "already-open");
      const store = expectOpen(winner).store;
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      expectStopped(await open(env, { expectExisting: true }), "already-open");
      await store.write({
        collections: [{ path: COLLECTION_B, monitored: true }],
      });
      const state = await stateOf(store);
      const files = await filesOf(env.directory);
      expectStopped(await open(env), "already-open");
      await assertUnchanged(env.directory, files);
      await store.close();
      assert.deepEqual(await stateOf(await openStore(env)), state);
    });

    it("stops a second opening also from another load of the plugin's code", async function () {
      const opener = openerOfAnotherLoad();
      // Without a second load the promise is not tested, and that is a failure.
      if (!opener)
        throw new Error(
          "No other load of the store: run trackerStore.test.ts in this window.",
        );
      const env = await environment();
      const store = await openStore(env);
      expectStopped(await open(env, undefined, opener), "already-open");
      await store.close();
      const other = expectOpen(await open(env, undefined, opener)).store;
      expectStopped(await open(env), "already-open");
      await other.close();
      await openStore(env);
    });

    it("holds the claim while the user decides", async function () {
      const { env, states } = await history(false);
      await damagePages(pathOf(env, "database"));
      const choice = expectChoice(await open(env), "damaged");
      expectStopped(await open(env), "already-open");
      await cancel(choice);
      const again = expectChoice(await open(env), "damaged");
      const { store } = await restore(again);
      expectStopped(await open(env), "already-open");
      await assertSettled(env, store, states[3]);
    });

    for (const [name, exclusive] of [
      ["an exclusive transaction", false],
      ["an exclusive lock on the whole file", true],
    ] as const)
      it(`stops for ${name} of another connection and changes nothing`, async function () {
        const { env, states } = await history(false);
        const before = await filesOf(env.directory);
        const other = await connect(pathOf(env, "database"));
        if (exclusive) await other.execute("PRAGMA locking_mode = EXCLUSIVE");
        await other.execute("BEGIN EXCLUSIVE");
        if (exclusive) await other.execute("SELECT count(*) FROM meta");
        const started = Date.now();
        expectStopped(await open(env, { expectExisting: true }), "locked");
        // The limit of every other wait would take 15 s and more. The check at the
        // start has a shorter one; the rest is time for a busy computer.
        assert.isBelow(Date.now() - started, 15_000, "the user is told soon");
        await other.execute("ROLLBACK");
        await disconnect(other);
        await assertUnchanged(env.directory, before);
        await assertSettled(env, await openStore(env), states[3]);
      });

    it("stops without the permission to write and changes nothing", async function () {
      const { env, states } = await history(false);
      const before = await filesOf(env.directory);
      const database = pathOf(env, "database");
      await IOUtils.setPermissions(database, 0o444);
      try {
        expectStopped(await open(env, { expectExisting: true }), "no-access");
        await assertUnchanged(env.directory, before);
      } finally {
        await IOUtils.setPermissions(database, 0o644);
      }
      await assertSettled(env, await openStore(env), states[3]);
    });

    for (const file of ["database", "copy"] as const)
      for (const decision of ["cancel", "restore"] as const)
        it(`does not take a real I/O error of SQLite in the ${file} for damage (${decision})`, async function () {
          if (!canMakeUnreadable()) this.skip();
          // With an account, a damaged database would be rebuilt unasked.
          const { env, states } = await history(true);
          const before = await filesOf(env.directory);
          const release = await makeUnreadable(pathOf(env, file));
          const error = await assertRejects(() =>
            readDatabase(pathOf(env, file)),
          );
          assert.equal(
            (error as { result?: number }).result,
            Cr.NS_ERROR_STORAGE_IOERR,
          );
          const opening = await open(env, { expectExisting: true });
          if (opening.kind === "stopped") {
            // A store that reads the file itself first meets Windows' lock.
            expectStopped(opening, "locked");
            release();
            await assertUnchanged(env.directory, before);
            await assertSettled(env, await openStore(env), states[3]);
            return;
          }
          const choice = expectChoice(opening, "unreadable");
          assert.equal(offered(choice).complete, file === "database");
          if (decision === "cancel") {
            release();
            await assertUndecided(env.directory, before);
            await cancel(choice);
            await assertUnchanged(env.directory, before);
            await assertSettled(env, await openStore(env), states[3]);
            return;
          }
          const { store } = await restore(choice);
          release();
          await assertKept(
            env.directory,
            before.get(STORE_FILES[file])!,
            "the unreadable file",
          );
          await assertSettled(env, store, states[3]);
        });

    it("stops for a real I/O error of SQLite when no other file gives something to restore, and changes nothing", async function () {
      if (!canMakeUnreadable()) this.skip();
      const { env } = await history(true);
      for (const file of ["copy", "log"] as const)
        await IOUtils.remove(pathOf(env, file));
      const before = await filesOf(env.directory);
      const release = await makeUnreadable(pathOf(env, "database"));
      for (const options of [undefined, { expectExisting: true }]) {
        const opening = await open(env, options);
        assert.include(
          ["io-error", "locked"],
          opening.kind === "stopped" ? opening.reason : opening.kind,
        );
      }
      release();
      await assertUnchanged(env.directory, before);
      await cancel(expectChoice(await open(env), "incomplete-log"));
    });

    it("stops for a newer schema of the database, or of the copy beside an older database, and changes nothing", async function () {
      for (const file of ["database", "copy"] as const) {
        const { env } = await history(true);
        await withConnection(pathOf(env, file), async (connection) => {
          await connection.execute("PRAGMA user_version = 1000000");
        });
        const before = await filesOf(env.directory);
        for (const options of [undefined, { expectExisting: true }])
          expectStopped(await open(env, options), "newer-schema");
        await assertUnchanged(env.directory, before);
      }
    });

    /** A file of a newer version of the plugin that was damaged afterwards. */
    async function makeNewerAndDamaged(
      env: TestEnvironment,
      file: "database" | "copy",
      damage: (path: string) => Promise<void>,
    ): Promise<void> {
      const path = pathOf(env, file);
      await withConnection(path, async (connection) => {
        await connection.execute("PRAGMA user_version = 1000000");
      });
      await damage(path);
      await withConnection(
        pathOf(await copyOf(env), file),
        async (connection) => {
          const [row] = await connection.execute("PRAGMA user_version");
          assert.equal(row.getResultByIndex(0), 1000000, "it is readable");
        },
      );
    }

    // Fails when the damage is found first: with an account, copy and log would
    // then replace a database that a newer version of the plugin has written.
    for (const [what, damage] of DAMAGE_BELOW_THE_HEADER)
      it(`stops for a newer schema of a database with other damage (${what}), with and without a valid copy, and changes nothing`, async function () {
        for (const copied of [true, false]) {
          const { env } = await history(true);
          await makeNewerAndDamaged(env, "database", damage);
          if (!copied) await IOUtils.remove(pathOf(env, "copy"));
          const before = await filesOf(env.directory);
          for (const options of [undefined, { expectExisting: true }])
            expectStopped(await open(env, options), "newer-schema");
          await assertUnchanged(env.directory, before);
        }
      });

    // Fails when the damage of the copy is found first: the sound database and
    // its complete log would go on, and a new copy would take its place.
    for (const [what, damage] of DAMAGE_BELOW_THE_HEADER)
      it(`stops for a newer schema of a copy with other damage (${what}) beside a sound older database, and changes nothing`, async function () {
        const { env } = await history(true);
        await makeNewerAndDamaged(env, "copy", damage);
        const before = await filesOf(env.directory);
        for (const options of [undefined, { expectExisting: true }])
          expectStopped(await open(env, options), "newer-schema");
        await assertUnchanged(env.directory, before);
      });
  });

  describe("the first start", function () {
    it("creates database, copy and log, also in a folder that does not exist", async function () {
      const env = await environment();
      assert.isFalse(await IOUtils.exists(env.directory));
      const store = await openStore(env);
      assert.deepEqual(env.steps, COPY_STEPS);
      assert.deepEqual(await recordsOf(store), {});
      assert.deepEqual((await readLog(env)).entries, []);
      const files = await filesOf(env.directory);
      assert.includeMembers([...files.keys()], [DATABASE, COPY, LOG]);
      await store.close();
      await assertSettled(env, await openStore(env), {});
    });

    it("is finished or begun again after a kill at any step and never becomes a question, but is no first start when a database is known to have existed", async function () {
      const env = await environment();
      const { shots } = await killsDuring(env, () => openStore(env));
      assert.deepEqual(stepsOf(shots), COPY_STEPS);
      for (const { step, env: killed } of shots) {
        const known = await copyOf(killed);
        const files = await filesOf(known.directory);
        const placed = files.has(DATABASE);
        if (placed)
          // Under its final name it is complete: the store ID is there.
          assert.isTrue(
            (await contentOf(files)).meta.some((row) =>
              row.includes("'store'"),
            ),
            step,
          );
        else
          assert.isEmpty(
            [`${DATABASE}-wal`, COPY, LOG].filter((name) => files.has(name)),
            `${step}: nothing says that a database existed`,
          );
        const wal = { walMayBeWrittenBack: placed };
        const choice = expectChoice(
          await open(known, { expectExisting: true }),
          placed ? "incomplete-log" : "missing",
        );
        assert.isNotTrue(choice.restorable?.complete, step);
        await assertUndecided(known.directory, files, wal);
        await cancel(choice);
        await assertUnchanged(known.directory, files, wal);

        // The start that follows can be killed at every step as well.
        const { shots: again, result: store } = await killsDuring(killed, () =>
          openStore(killed),
        );
        assert.deepEqual(stepsOf(again), COPY_STEPS);
        for (const { env: twice } of again)
          await assertSettled(twice, await openStore(twice), {});
        await store.write({
          collections: [{ path: COLLECTION_A, monitored: true }],
        });
        await assertSettled(killed, store, await recordsOf(store));
      }
    });

    it("is finished or begun again after a failure at any step", async function () {
      for (const step of COPY_STEPS) {
        const failing = await environment();
        await assertOpeningFails(
          failing,
          step,
          await FAILURES["a file error (DOMException)"](),
          () => open(failing),
          step,
        );
        await assertSettled(failing, await openStore(failing), {});
      }
    });

    it("is what an empty folder, an empty database, and one with an equally empty copy mean, unless a database is known to have existed", async function () {
      const { empty } = await earlyFiles();
      const { database, copy } = empty;
      for (const files of [{}, { database }, { database, copy }]) {
        const label = `with ${Object.keys(files).join(" and ") || "no file"}`;
        const known = await folderWith(files);
        const before = await filesOf(known.directory);
        const choice = expectChoice(
          await open(known, { expectExisting: true }),
          "database" in files ? "incomplete-log" : "missing",
        );
        await assertUndecided(known.directory, before);
        await cancel(choice);
        await assertUnchanged(known.directory, before);

        const env = await folderWith(files);
        const store = await openStore(env);
        assert.deepEqual(await recordsOf(store), {}, label);
        assert.deepEqual((await readLog(env)).entries, [], label);
        assert.isTrue(await IOUtils.exists(pathOf(env, "copy")), label);
        await assertSettled(env, store, {});
      }
    });

    it("is not what a record, a change, another copy or a log mean", async function () {
      const { empty, written, copied, pulled, linked, other } =
        await earlyFiles();
      const { database, copy, log } = empty;
      const cases: [
        what: string,
        problem: "incomplete-log" | "older" | "missing",
        files: Partial<StoreFiles>,
      ][] = [
        ["a record", "incomplete-log", { database: written.database }],
        [
          "a record and an empty copy",
          "incomplete-log",
          { database: written.database, copy },
        ],
        ["a pulled row", "incomplete-log", { database: pulled.database }],
        [
          "a change without a record",
          "incomplete-log",
          { database: linked.database },
        ],
        ["a copy with a record", "older", { database, copy: copied.copy }],
        [
          "a copy with a pulled row",
          "incomplete-log",
          { database, copy: pulled.copy },
        ],
        ["another store's empty copy", "older", { database, copy: other.copy }],
        ["an empty copy alone", "missing", { copy }],
        ["an empty log alone", "missing", { log }],
      ];
      for (const [what, problem, files] of cases) {
        const env = await folderWith(files);
        const before = await filesOf(env.directory);
        const opening = await open(env);
        assert.equal(
          opening.kind === "choice" ? opening.problem : opening.kind,
          problem,
          what,
        );
        const choice = expectChoice(opening, problem);
        await assertUndecided(env.directory, before);
        await cancel(choice);
        await assertUnchanged(env.directory, before);
      }

      // A whole log is applied, and a damaged one is a question.
      const env = await folderWith({ database, log: written.log });
      const damaged = await copyOf(env);
      const store = await openStore(env);
      assert.deepEqual(
        (await store.collections()).map((row) => row.path),
        [COLLECTION_A],
        "the change of the log",
      );
      await assertSettled(env, store, await recordsOf(store));
      await damageLine(damaged, 0);
      await cancel(expectChoice(await open(damaged), "incomplete-log"));
    });

    it("is not what a new database beside the copy of another one means", async function () {
      const scene = await history(false);
      const { database } = (await earlyFiles()).empty;
      const env = await folderWith({
        database,
        copy: scene.files[3].get(COPY)!,
      });
      const before = await filesOf(env.directory);
      const choice = expectChoice(await open(env), "older");
      assert.isFalse(offered(choice).complete, "there is no log");
      await assertUndecided(env.directory, before);
      const { store } = await restore(choice);
      assert.deepEqual(await recordsOf(store), scene.states[0].records);
    });
  });

  describe("a missing database", function () {
    it("is a loss when a database is known to have existed, and nothing starts by itself", async function () {
      const env = await environment();
      const choice = expectChoice(
        await open(env, { expectExisting: true }),
        "missing",
      );
      assert.isUndefined(choice.restorable);
      assert.isUndefined(choice.restore);
      await assertUndecided(env.directory, new Map());
      await cancel(choice);
      await assertUnchanged(env.directory, new Map());
      const again = expectChoice(
        await open(env, { expectExisting: true }),
        "missing",
      );
      await assertSettled(env, await startEmpty(again), {});
    });

    for (const linked of [false, true])
      it(`is rebuilt from copy and log ${linked ? "by itself with" : "on the user's decision without"} an account, also beside the old WAL file`, async function () {
        for (const wal of [false, true]) {
          const { env, files, states } = await history(linked);
          for (const name of await IOUtils.getChildren(env.directory))
            await IOUtils.remove(name, { recursive: true });
          const left = new Map(files[3]);
          left.delete(DATABASE);
          if (!wal) left.delete(`${DATABASE}-wal`);
          await writeFiles(env.directory, left);
          // Copy and log say that a database existed.
          const opening = await open(env);
          if (!linked) await assertUndecided(env.directory, left);
          const opened = linked
            ? expectOpen(opening)
            : await restore(expectChoice(opening, "missing"));
          assert.deepEqual(opened.recovered, {
            date: iso(env.time - MINUTE),
            papers: 1,
            changes: 3,
            account: linked ? ACCOUNT : null,
            complete: true,
          });
          if (wal)
            await assertKept(
              env.directory,
              left.get(`${DATABASE}-wal`)!,
              "the old WAL file",
            );
          await assertSettled(env, opened.store, states[3]);
        }
      });

    for (const [suffix, left] of LEFT_BESIDE)
      it(`is what a ${suffix} file alone means: nothing of it reaches a new database, and it is kept, also when killed`, async function () {
        const env = await environment();
        const name = DATABASE + suffix;
        const bytes = await left();
        await writeFiles(env.directory, new Map([[name, bytes]]));
        const before = await filesOf(env.directory);
        const refused = expectChoice(await open(env), "missing");
        assert.isUndefined(refused.restorable, "nothing can be restored");
        await assertUndecided(env.directory, before);
        await cancel(refused);
        await assertUnchanged(env.directory, before);

        const choice = expectChoice(await open(env), "missing");
        const { shots, result: store } = await killsDuring(env, () =>
          startEmpty(choice),
        );
        assert.includeMembers(stepsOf(shots), COPY_STEPS);
        for (const { step, env: killed } of shots) {
          const { directory } = killed;
          await assertKept(directory, bytes, `${name} at ${step}`, false);
          const opening = await open(killed);
          const next =
            opening.kind === "choice"
              ? await startEmpty(expectChoice(opening, "missing"))
              : expectOpen(opening).store;
          await assertKept(directory, bytes, `${name} after ${step}`);
          await assertSettled(killed, next, {});
        }
        await assertKept(env.directory, bytes, name);
        await assertSettled(env, store, {});
      });

    for (const linked of [false, true])
      it(`takes nothing from the WAL file of another database beside copy and log, also when killed, ${linked ? "with" : "without"} an account`, async function () {
        const { env, states } = await history(linked);
        await IOUtils.remove(pathOf(env, "database"));
        const bytes = await walOfAnotherStore();
        await IOUtils.write(walOf(env), bytes);
        const choice = linked
          ? undefined
          : expectChoice(await open(env), "missing");
        const { shots, result } = await killsDuring(env, async () =>
          choice ? restore(choice) : expectOpen(await open(env)),
        );
        assert.includeMembers(stepsOf(shots), COPY_STEPS);
        assert.isTrue(result.recovered?.complete);
        for (const { step, env: killed } of shots) {
          const { directory } = killed;
          await assertKept(directory, bytes, `the file at ${step}`, false);
          const store = await openOrRestore(killed);
          await assertKept(directory, bytes, `the file after ${step}`);
          await assertSettled(killed, store, states[3]);
        }
        await assertKept(env.directory, bytes, "the WAL file");
        await assertSettled(env, result.store, states[3]);
      });

    it("is a decision of the user when the copy or the log is missing too", async function () {
      for (const linked of [false, true])
        for (const missing of ["copy", "log"] as const) {
          const { env, log, states } = await history(linked);
          await IOUtils.remove(pathOf(env, "database"));
          await IOUtils.remove(pathOf(env, missing));
          const before = await filesOf(env.directory);
          const refused = expectChoice(await open(env), "missing");
          await assertUndecided(env.directory, before);
          await cancel(refused);
          await assertUnchanged(env.directory, before);
          const choice = expectChoice(await open(env), "missing");
          assert.include(offered(choice), {
            changes: missing === "log" ? 0 : 3,
            complete: false,
          });
          const { store } = await restore(choice);
          await assertSettled(
            env,
            store,
            missing === "log"
              ? states[0].records
              : mergedBatches(log.entries.map((entry) => entry.batch ?? {})),
          );
        }
    });
  });

  describe("damage", function () {
    for (const [kind, damage] of DATABASE_DAMAGES) {
      it(`of the database is recognized by ${kind}`, async function () {
        const { env, states } = await history(false);
        await damage(pathOf(env, "database"));
        const before = await filesOf(env.directory);
        const choice = expectChoice(await open(env), "damaged");
        assert.include(offered(choice), { changes: 3, complete: true });
        await assertUndecided(env.directory, before);
        const { store } = await restore(choice);
        await assertKept(env.directory, before.get(DATABASE)!, "the database");
        await assertSettled(env, store, states[3]);
      });

      it(`of the copy is recognized by ${kind}`, async function () {
        const { env, states } = await history(true);
        await damage(pathOf(env, "copy"));
        const both = await copyOf(env);
        await assertSettled(env, await openStore(env), states[3]);
        await damagePages(pathOf(both, "database"));
        const choice = expectChoice(await open(both), "damaged");
        assert.isFalse(offered(choice).complete);
      });
    }

    it("sets a damaged database aside together with its WAL file", async function () {
      const { env, files, states } = await history(false);
      await putDatabaseBack(env, files[3], {
        // A real WAL file, cut inside its first frame.
        wal: files[3].get(`${DATABASE}-wal`)!.slice(0, 1000),
      });
      await DATABASE_DAMAGE["an overwritten header"](pathOf(env, "database"));
      const before = await filesOf(env.directory);
      const choice = expectChoice(await open(env), "damaged");
      await assertUndecided(env.directory, before);
      const { store } = await restore(choice);
      await assertDisplaced(
        env.directory,
        before.get(DATABASE)!,
        before.get(`${DATABASE}-wal`)!,
      );
      await assertSettled(env, store, states[3]);
    });

    it("of the log is a decision only where it concerns changes the database lacks", async function () {
      const cases: [
        what: string,
        damage: (env: TestEnvironment) => Promise<unknown>,
        choice: boolean,
        state: number,
      ][] = [
        ["nothing", async () => undefined, false, 3],
        ["an entry it has", (env) => damageLine(env, 1), false, 3],
        ["the first it lacks", (env) => damageLine(env, 2), true, 1],
        ["the second it lacks", (env) => damageLine(env, 3), true, 2],
        [
          "an incomplete last entry",
          (env) => rewrite(pathOf(env, "log"), (bytes) => bytes.slice(0, -9)),
          false,
          2,
        ],
        [
          "a last entry without its line feed",
          (env) => rewrite(pathOf(env, "log"), (bytes) => bytes.slice(0, -1)),
          false,
          2,
        ],
      ];
      for (const linked of [false, true])
        for (const [what, damage, asks, state] of cases) {
          const { env, files, states } = await history(linked);
          // The database of the same session after its first change.
          await putDatabaseBack(env, files[1]);
          await damage(env);
          const before = await filesOf(env.directory);
          const opening = await open(env);
          let store;
          if (asks) {
            const choice = expectChoice(opening, "incomplete-log");
            await assertUndecided(env.directory, before, {
              walMayBeWrittenBack: true,
            });
            assert.include(
              offered(choice),
              { changes: state - 1, complete: false },
              what,
            );
            store = (await restore(choice)).store;
          } else store = expectOpen(opening).store;
          await assertSettled(env, store, states[state]);
        }
    });

    it("takes no log whose format it does not know, also with a right checksum, for its own: the user decides, and the log is kept", async function () {
      for (const linked of [false, true]) {
        const { env, files, states } = await history(linked);
        // The database of the same session after its first change.
        await putDatabaseBack(env, files[1]);
        await nameLog(env, "another-program-changes");
        const log = await IOUtils.read(pathOf(env, "log"));
        const before = await filesOf(env.directory);
        const choice = expectChoice(
          await open(env, { expectExisting: true }),
          "incomplete-log",
        );
        await assertUndecided(env.directory, before, {
          walMayBeWrittenBack: true,
        });
        assert.include(offered(choice), { changes: 0, complete: false });
        await cancel(choice);
        assert.isTrue(sameBytes(await IOUtils.read(pathOf(env, "log")), log));

        const again = expectChoice(await open(env), "incomplete-log");
        const { store } = await restore(again);
        assert.deepEqual(await stateOf(store), states[1], "without the log");
        const kept = [...(await asideOf(env.directory))].filter(([name]) =>
          name.endsWith("changes.log"),
        );
        assert.lengthOf(kept, 1, "the log is set aside");
        assert.isTrue(sameBytes(kept[0][1], log));
        await store.close();
      }
    });

    it("recovers with exactly the pending entries of the copy and the log, each with its own ID, rows and stamps, and the cursor of the copy", async function () {
      const { env, states } = await history(true);
      const store = await openStore(env);
      const copied = states[3].outbox;
      assert.isAtLeast(copied.length, 3);
      // The copy still holds this entry, and no log entry says that it was
      // acknowledged: it is pushed once more, which has no effect.
      await store.acknowledge([copied[0].operationId]);
      const clicks = [
        { paper: PAPER_A, work: "W4", read: true },
        { paper: PAPER_A, work: "W1", read: false },
      ];
      for (const click of clicks) assert.isTrue(await store.mark(click));
      await store.apply(
        {
          relationships: [
            {
              paper: PAPER_A,
              work: "W6",
              firstSeen: iso(START + MINUTE),
              alert: true,
            },
          ],
        },
        "cursor-2",
      );
      const before = await stateOf(store);
      const { entries } = await readLog(env);
      await closeIntoOneFile(env, store);

      const added = before.outbox.slice(-2);
      assert.deepEqual(before.outbox, [...copied.slice(1), ...added]);
      for (const [index, { work, read }] of clicks.entries()) {
        const { operationId, batch } = added[index];
        assert.equal(operationId, entries[index].operationId);
        assert.hasAllKeys(batch, ["works"]);
        assert.lengthOf(batch!.works!, 1);
        assert.equal(batch!.works![0].id, work);
        assert.equal(batch!.works![0].mark!.value, read);
        assert.deepEqual(
          batch!.works![0].mark,
          before.records.works!.find((row) => row.id === work)!.mark,
        );
      }

      await damagePages(pathOf(env, "database"));
      const opened = expectOpen(await open(env));
      assert.isTrue(opened.recovered?.complete);
      const after = await stateOf(opened.store);
      assert.deepEqual(after.outbox, [...copied, ...added]);
      assert.deepEqual(after.account, ACCOUNT);
      assert.equal(
        after.cursor,
        "cursor-1",
        "the pulled page is not there, so it is pulled again",
      );
      assert.isFalse(
        after.records.relationships!.some((row) => row.work === "W6"),
      );
      await assertSettled(env, opened.store, after);
    });

    for (const damaged of [true, false])
      it(`pushes a baseline, a later complete check and a partial one with exactly their rows, also after a recovery that ${damaged ? "rebuilds the database" : "applies the log to an earlier one"}`, async function () {
        const env = await environment();
        const first = await openStore(env);
        await first.setAccount(ACCOUNT);
        await closeIntoOneFile(env, first);
        const closed = await filesOf(env.directory);
        const store = await openStore(env);
        const earlier = (await stateOf(store)).outbox;

        const at: string[] = [];
        const checked = async (
          works: Parameters<typeof check>[2],
          changes?: Parameters<typeof check>[3],
        ) => {
          env.time += MINUTE;
          at.push(iso(env.time));
          return store.recordCheck(check(env, PAPER_A, works, changes));
        };
        await checked([{ id: "W1", facts: PREPRINT }, "W2"]);
        const outcome = await checked([
          { id: "W1", facts: JOURNAL },
          { id: "W3", facts: UNRELATED },
          "W4",
        ]);
        assert.sameMembers(outcome.newWorks, ["W3", "W4"]);
        await checked(
          [
            { id: "W1", facts: JOURNAL },
            { id: "W5", facts: PREPRINT },
          ],
          { complete: false, totalCount: 9 },
        );

        // What the three checks found, written by hand from their results.
        const { entries } = await readLog(env);
        assert.lengthOf(entries, 3);
        const { writer } = entries[0].batch!.papers![0].lastCheck!.stamp;
        assert.match(writer, UUID);
        const own = <T>(index: number, value: T) => ({
          value,
          stamp: { sequence: Date.parse(at[index]), writer },
        });
        const found = (index: number, work: string) => ({
          paper: PAPER_A,
          work,
          firstSeen: at[index],
          alert: false,
        });
        const monitoring = { seed: "W9001", startedAt: at[0] };
        const last = own(1, { at: at[1], totalCount: 3, missing: ["W2"] });
        const expected: RecordBatch[] = [
          {
            papers: [
              {
                path: PAPER_A,
                ...monitoring,
                lastCheck: own(0, { at: at[0], totalCount: 2, missing: [] }),
              },
            ],
            relationships: [found(0, "W1"), found(0, "W2")],
            works: [{ id: "W1", facts: own(0, PREPRINT) }],
          },
          {
            papers: [{ path: PAPER_A, seed: "W9001", lastCheck: last }],
            relationships: [found(1, "W3"), found(1, "W4")],
            works: [
              { id: "W1", facts: own(1, JOURNAL) },
              { id: "W3", facts: own(1, UNRELATED) },
            ],
          },
          {
            papers: [{ path: PAPER_A, seed: "W9001" }],
            relationships: [found(2, "W5")],
            works: [{ id: "W5", facts: own(2, PREPRINT) }],
          },
        ];
        const records: RecordBatch = {
          papers: [{ path: PAPER_A, ...monitoring, lastCheck: last }],
          relationships: expected.flatMap((batch) => batch.relationships!),
          works: [
            { id: "W1", facts: own(1, JOURNAL) },
            { id: "W3", facts: own(1, UNRELATED) },
            { id: "W5", facts: own(2, PREPRINT) },
          ],
        };

        /** A later check may repeat the start, but not change it. */
        const payload = (batch: RecordBatch, index: number) =>
          normalized({
            ...batch,
            papers: batch.papers?.map((row) => {
              if (index === 0) return row;
              const { startedAt, ...rest } = row;
              assert.include([undefined, monitoring.startedAt], startedAt);
              return rest;
            }),
          });
        const assertPayloads = (batches: RecordBatch[], where: string) =>
          assert.deepEqual(
            batches.map(payload),
            expected.map(normalized),
            where,
          );
        const ids = entries.map((entry) => entry.operationId);
        assert.equal(new Set(ids).size, 3);
        const assertPending = (state: StoreState, when: string) => {
          assert.deepEqual(state.outbox.slice(0, -3), earlier, when);
          const added = state.outbox.slice(-3);
          assert.deepEqual(
            added.map((entry) => entry.operationId),
            ids,
            when,
          );
          assertPayloads(
            added.map((entry) => entry.batch!),
            `the outbox ${when}`,
          );
          assert.deepEqual(state.records, normalized(records), when);
        };
        assertPayloads(
          entries.map((entry) => entry.batch ?? {}),
          "the log",
        );
        const before = await stateOf(store);
        assertPending(before, "before");
        await closeIntoOneFile(env, store);

        if (damaged) await damagePages(pathOf(env, "database"));
        else await putDatabaseBack(env, closed);
        const opened = expectOpen(await open(env));
        if (damaged)
          assert.include(opened.recovered, { changes: 3, complete: true });
        else assert.isUndefined(opened.recovered);
        const after = await stateOf(opened.store);
        assertPending(after, "after the recovery");
        assert.deepEqual(after, before);
        await assertSettled(env, opened.store, before);
      });

    for (const linked of [true, false])
      it(`never takes back Mark as Unread of a work that the copy holds as read, killed at any step, ${linked ? "with" : "without"} an account`, async function () {
        const env = await environment();
        const first = await openStore(env);
        if (linked) await first.setAccount(ACCOUNT);
        await findAlerts(first, env, PAPER_A, ["W1", "W2"]);
        await first.mark({ paper: PAPER_A, work: "W1", read: true });
        await first.close();
        env.time += MINUTE;

        const store = await openStore(env);
        const before = await stateOf(store);
        const read = before.records.works![0].mark!;
        assert.isTrue(read.value);
        const { shots } = await killsDuring(env, () =>
          store.mark({ paper: PAPER_A, work: "W1", read: false }),
        );
        assert.deepEqual(stepsOf(shots), WRITE_STEPS);
        const after = await stateOf(store);
        const unread = after.records.works![0].mark!;
        assert.isFalse(unread.value, "a mark of its own, not a missing one");
        assert.equal(unread.stamp.sequence, env.time);
        assert.isAbove(unread.stamp.sequence, read.stamp.sequence);
        const batch = { works: [{ id: "W1", mark: unread }] };
        const { entries } = await readLog(env);
        assert.lengthOf(entries, 1);
        assert.deepEqual(normalized(entries[0].batch!), normalized(batch));
        assert.deepEqual(
          after.outbox,
          linked
            ? [...before.outbox, { operationId: entries[0].operationId, batch }]
            : [],
        );

        for (const { step, env: killed } of shots) {
          await damagePages(pathOf(killed, "database"));
          await IOUtils.remove(walOf(killed), { ignoreAbsent: true });
          const opening = await open(killed);
          const opened = linked
            ? expectOpen(opening)
            : await restore(expectChoice(opening, "damaged"));
          const counts = step !== "before-log";
          assert.include(
            opened.recovered,
            { changes: counts ? 1 : 0, complete: true },
            step,
          );
          const cards = counts ? ["W1", "W2"] : ["W2"];
          assert.deepEqual(await unreadOf(opened.store, PAPER_A), cards, step);
          assert.equal(
            (await opened.store.paper(PAPER_A))!.unreadCount,
            cards.length,
            step,
          );
          await assertSettled(killed, opened.store, counts ? after : before);
        }
      });

    for (const linked of [true, false])
      it(`keeps a mark on a citation that arrived after the copy was made, ${linked ? "with" : "without"} an account`, async function () {
        for (const clicks of [[true], [true, false]]) {
          const env = await environment();
          const store = await openStore(env);
          if (linked) await store.setAccount(ACCOUNT);
          await findAlerts(store, env, PAPER_A, ["W1"]);
          if (linked) await store.apply({}, "cursor-1");
          await store.renewCopy();
          const page: RecordBatch = {
            relationships: [
              {
                paper: PAPER_A,
                work: "W6",
                firstSeen: iso(env.time),
                alert: true,
              },
            ],
            works: [
              {
                id: "W6",
                facts: {
                  value: UNRELATED,
                  stamp: { sequence: START, writer: LOW_WRITER },
                },
              },
            ],
          };
          const arrive = (at: TrackerStore) =>
            at.apply(page, linked ? "cursor-2" : undefined);
          await arrive(store);
          env.time += MINUTE;
          for (const read of clicks)
            assert.isTrue(
              await store.mark({ paper: PAPER_A, work: "W6", read }),
            );
          const before = await stateOf(store);
          const markOf = (state: StoreState) =>
            state.records.works!.find((row) => row.id === "W6")?.mark;
          assert.equal(markOf(before)!.value, clicks.at(-1));
          const { entries } = await readLog(env);
          assert.lengthOf(entries, clicks.length);
          if (linked)
            assert.deepEqual(
              before.operationIds.slice(-clicks.length),
              entries.map((entry) => entry.operationId),
            );
          await closeIntoOneFile(env, store);

          await damagePages(pathOf(env, "database"));
          const opening = await open(env);
          const opened = linked
            ? expectOpen(opening)
            : await restore(expectChoice(opening, "damaged"));
          assert.include(opened.recovered, {
            changes: clicks.length,
            complete: true,
          });
          const after = await stateOf(opened.store);
          assert.isFalse(
            after.records.relationships!.some((row) => row.work === "W6"),
            "the relationship comes with the next pull",
          );
          assert.deepEqual(markOf(after), markOf(before), "the mark is there");
          assert.deepEqual(after.outbox, before.outbox, "and is pushed");
          assert.deepEqual(after.account, before.account);
          assert.equal(after.cursor, linked ? "cursor-1" : null);
          assert.deepEqual(await unreadOf(opened.store, PAPER_A), ["W1"]);
          await assertCounts(opened.store);

          await arrive(opened.store);
          const cards = clicks.at(-1) ? ["W1"] : ["W1", "W6"];
          assert.deepEqual(await unreadOf(opened.store, PAPER_A), cards);
          assert.equal(
            (await opened.store.paper(PAPER_A))!.unreadCount,
            cards.length,
          );
          await assertSettled(env, opened.store, before);
        }
      });

    // Fails when the recovery asks the copy which papers cite the work: it knows
    // only the one of the local library.
    it("pushes the mark on a work that the copy knows from a paper of a local library only", async function () {
      const env = await environment();
      const store = await openStore(env);
      await store.setAccount(ACCOUNT);
      await findAlerts(store, env, LOCAL_PAPER, [
        { id: "W6", facts: UNRELATED },
      ]);
      await store.apply({}, "cursor-1");
      await store.renewCopy();
      await store.apply({
        papers: [{ path: PAPER_A, seed: "W9001" }],
        relationships: [
          {
            paper: PAPER_A,
            work: "W6",
            firstSeen: iso(env.time),
            alert: true,
          },
        ],
      });
      env.time += MINUTE;
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W6", read: true }),
      );
      const before = await stateOf(store);
      const [{ operationId }] = (await readLog(env)).entries;
      const { mark } = before.records.works![0];
      const marked = { operationId, batch: { works: [{ id: "W6", mark }] } };
      assert.deepEqual(before.outbox.at(-1), marked);
      await closeIntoOneFile(env, store);

      await damagePages(pathOf(env, "database"));
      const opened = expectOpen(await open(env));
      assert.include(opened.recovered, { changes: 1, complete: true });
      const after = await stateOf(opened.store);
      assert.deepEqual(after.records.works, before.records.works);
      assert.deepEqual(after.outbox, before.outbox);
      assert.notInclude(JSON.stringify(after.outbox), LOCAL_LIBRARY);
    });

    for (const kind of [...PAGE_FAULTS, "no store ID"])
      it(`of a database that still answers every query (${kind}) brings none of its unproven rows back`, async function () {
        for (const linked of [false, true]) {
          const { env } = await history(linked);
          const store = await openStore(env);
          await store.mark({ paper: PAPER_A, work: "W4", read: true });
          const expected = await stateOf(store);
          const proven = await readDatabase(pathOf(env, "database"), true);
          // Foreign rows enter neither the log nor the copy.
          await store.apply({
            relationships: [
              {
                paper: PAPER_A,
                work: "W6",
                firstSeen: iso(START + MINUTE),
                alert: true,
              },
            ],
            works: [
              {
                id: "W1",
                mark: {
                  value: false,
                  stamp: { sequence: START * 2, writer: HIGH_WRITER },
                },
              },
            ],
          });
          assert.deepEqual(await unreadOf(store, PAPER_A), ["W1", "W6"]);
          await closeIntoOneFile(env, store);

          const sound = await filesOf(env.directory);
          assert.deepEqual(await integrityOf(sound), ["ok"]);
          const content = await contentOf(sound);
          assert.notDeepEqual(content, proven, "the rows are in the database");
          await DATABASE_DAMAGE[kind](pathOf(env, "database"));
          const damaged = await filesOf(env.directory);
          const answered = await contentOf(damaged);
          if (kind !== "no store ID") {
            assert.notDeepEqual(await integrityOf(damaged), ["ok"]);
            assert.deepEqual(answered, content, "every row can be read");
          } else
            assert.deepEqual(
              { ...answered, meta: [] },
              { ...content, meta: [] },
              "every other row can be read",
            );

          const opening = await open(env);
          const opened = linked
            ? expectOpen(opening)
            : await restore(expectChoice(opening, "damaged"));
          assert.include(opened.recovered, { changes: 1, complete: true });
          const state = await stateOf(opened.store);
          assert.isFalse(
            state.records.relationships!.some((row) => row.work === "W6"),
            "a relationship that neither copy nor log holds",
          );
          assert.deepEqual(state, expected, "nor its mark or a pending entry");
          await assertKept(
            env.directory,
            damaged.get(DATABASE)!,
            "the damaged database",
          );
          await assertSettled(env, opened.store, expected);
        }
      });

    it("keeps an import for good once the copy is renewed", async function () {
      const { env, states } = await history(false);
      const store = await openStore(env);
      await store.apply({
        relationships: [
          {
            paper: PAPER_A,
            work: "W6",
            firstSeen: iso(START + MINUTE),
            alert: true,
          },
        ],
      });
      await store.renewCopy();
      const expected = await stateOf(store);
      assert.notDeepEqual(expected.records, states[3].records);
      await closeIntoOneFile(env, store);
      await damagePages(pathOf(env, "database"));
      const choice = expectChoice(await open(env), "damaged");
      assert.isTrue(offered(choice).complete);
      await assertSettled(env, (await restore(choice)).store, expected);
    });

    it("never brings a left account back, and recovers by itself with one linked since the copy", async function () {
      const left = await history(true);
      let store = await openStore(left.env);
      await store.setAccount(null);
      await store.mark({ paper: PAPER_A, work: "W4", read: true });
      const without = await stateOf(store);
      await closeIntoOneFile(left.env, store);
      await damagePages(pathOf(left.env, "database"));
      const choice = expectChoice(await open(left.env), "damaged");
      assert.isTrue(offered(choice).complete);
      const restored = (await restore(choice)).store;
      assert.isNull(await restored.account());
      await assertSettled(left.env, restored, without);

      const joined = await history(false);
      store = await openStore(joined.env);
      await store.setAccount(ACCOUNT);
      await store.mark({ paper: PAPER_A, work: "W4", read: true });
      const { records, account, outbox } = await stateOf(store);
      const linked = (await readLog(joined.env)).entries[0];
      assert.deepEqual(outbox[0], {
        operationId: linked.operationId,
        whole: true,
      });
      await closeIntoOneFile(joined.env, store);
      await damagePages(pathOf(joined.env, "database"));
      const opened = expectOpen(await open(joined.env));
      assert.isTrue(opened.recovered?.complete);
      const state = await stateOf(opened.store);
      assert.deepEqual(state.account, account);
      assert.deepEqual(state.records, records);
      assert.lengthOf(outbox, 2, "the later mark is an entry of its own");
      assert.deepEqual(state.outbox, outbox, "each under its own ID");
      await assertSettled(joined.env, opened.store, state);
    });

    // The copy has a paper's start and one find, the log another find. With the
    // start pulled after the copy, nothing on this computer holds it.
    for (const copied of [true, false])
      it(`keeps the finds of checks with a clock behind the start, which was pulled ${copied ? "before the copy" : "after it and has to be pulled again"}`, async function () {
        const env = await environment();
        const store = await openStore(env);
        const start = {
          papers: [{ path: PAPER_A, seed: "W9001", startedAt: iso(START) }],
        };
        env.time = START - 6 * MINUTE;
        if (copied) {
          await store.apply(start);
          await store.recordCheck(check(env, PAPER_A, ["W1"]));
        }
        await store.renewCopy();
        if (!copied) {
          await store.apply(start);
          await store.recordCheck(check(env, PAPER_A, ["W1"]));
        }
        env.time += MINUTE;
        await store.recordCheck(check(env, PAPER_A, ["W1", "W2"]));
        assert.lengthOf((await readLog(env)).entries, copied ? 1 : 2);
        const before = await recordsOf(store);
        assert.deepEqual(
          before.relationships,
          ["W1", "W2"].map((work) => ({
            paper: PAPER_A,
            work,
            firstSeen: iso(START + 1),
            alert: false,
          })),
        );
        assert.deepEqual(await unreadOf(store, PAPER_A), ["W1", "W2"]);
        await closeIntoOneFile(env, store);
        await damagePages(pathOf(env, "database"));
        const choice = expectChoice(await open(env), "damaged");
        assert.isTrue(offered(choice).complete);
        const rebuilt = (await restore(choice)).store;
        if (!copied) await rebuilt.apply(start);
        assert.deepEqual(await unreadOf(rebuilt, PAPER_A), ["W1", "W2"]);
        await assertSettled(env, rebuilt, before);
      });

    it("right after the move of a library recovers the new paths", async function () {
      const env = await environment();
      const store = await openStore(env);
      await findAlerts(store, env, LOCAL_PAPER, ["W1", "W2"]);
      await store.renewCopy();
      const { shots } = await killsDuring(env, () =>
        store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
      );
      const moved = await recordsOf(store);
      for (const { step, env: killed } of shots.slice(1)) {
        await damagePages(pathOf(killed, "database"));
        await IOUtils.remove(walOf(killed), { ignoreAbsent: true });
        const choice = expectChoice(await open(killed), "damaged");
        assert.isTrue(offered(choice).complete, step);
        await assertSettled(killed, (await restore(choice)).store, moved);
      }
    });
  });

  describe("a kill or a failure during a recovery", function () {
    for (const linked of [false, true])
      it(`loses nothing at any step ${linked ? "with" : "without"} an account`, async function () {
        for (const missing of [false, true]) {
          const { env, states } = await history(linked);
          if (missing) await IOUtils.remove(pathOf(env, "database"));
          else await damagePages(pathOf(env, "database"));
          const damaged = (await filesOf(env.directory)).get(DATABASE);
          const opening = linked ? undefined : await open(env);
          const { shots, result } = await killsDuring(env, async () =>
            linked
              ? expectOpen(await open(env))
              : restore(
                  expectChoice(opening!, missing ? "missing" : "damaged"),
                ),
          );
          if (!missing) assert.includeMembers(stepsOf(shots), RECOVERY_STEPS);
          assert.includeMembers(stepsOf(shots), [
            "before-rebuilt-placed",
            "after-rebuilt-placed",
            ...COPY_STEPS,
          ]);
          for (const { env: killed } of shots) {
            if (damaged)
              await assertKept(
                killed.directory,
                damaged,
                "the damaged database",
                false,
              );
            const store = linked
              ? expectOpen(await open(killed, { expectExisting: true })).store
              : await openOrRestore(killed);
            await assertSettled(killed, store, states[3]);
          }
          await assertSettled(env, result.store, states[3]);
        }
      });

    it("offers the same again after a recovery that failed", async function () {
      const failures = Object.entries(FAILURES);
      for (const linked of [false, true])
        for (const [index, step] of [
          ...RECOVERY_STEPS,
          ...COPY_STEPS,
        ].entries()) {
          const [what, failure] = failures[index % failures.length];
          const { env, states } = await history(linked);
          await damagePages(pathOf(env, "database"));
          // With an account the recovery runs by itself, inside the opening.
          const choice = linked
            ? undefined
            : expectChoice(await open(env), "damaged");
          await assertOpeningFails(
            env,
            step,
            await failure(),
            () => (choice ? answerOfRestore(choice) : open(env)),
            `${what} at ${step}`,
          );
          await assertSettled(env, await openOrRestore(env), states[3]);
        }
    });

    it("keeps every old file when an empty start fails", async function () {
      for (const step of COPY_STEPS) {
        const { env } = await history(false);
        await damagePages(pathOf(env, "database"));
        const before = await filesOf(env.directory);
        const choice = expectChoice(await open(env), "damaged");
        await assertOpeningFails(
          env,
          step,
          await FAILURES["a file error (DOMException)"](),
          () => answerOfStartEmpty(choice),
          step,
        );
        for (const [name, bytes] of before)
          await assertKept(env.directory, bytes, `${name} at ${step}`, false);
      }
    });

    for (const linked of [false, true])
      it(`keeps every file it ever set aside through a second recovery and an empty start, ${linked ? "with" : "without"} an account`, async function () {
        const { env, states } = await history(linked);
        const database = pathOf(env, "database");
        const assertAllKept = async (
          directory: string,
          files: Map<string, Uint8Array>,
          when: string,
        ) => {
          assert.isAbove(files.size, 0, when);
          for (const [name, bytes] of files)
            await assertKept(directory, bytes, `${name} ${when}`);
        };
        /** The database and the log, which a recovery has to set aside. */
        const damagedFiles = async () => {
          const files = await filesOf(env.directory);
          return new Map(
            [DATABASE, LOG].map((name) => [name, files.get(name)!]),
          );
        };

        await damagePages(database);
        await damageLine(env, 2);
        const first = await damagedFiles();
        // Behind the damaged entry, this log alone still holds a mark.
        assert.deepEqual(
          readableEntries(first.get(LOG)!)
            .at(-1)!
            .batch!.works!.map((row) => [row.id, row.mark?.value]),
          [["W2", true]],
        );
        let { store } = await restore(expectChoice(await open(env), "damaged"));
        assert.deepEqual(await recordsOf(store), states[1].records);
        await assertAllKept(env.directory, first, "after the first recovery");
        const aside = await asideOf(env.directory);

        await store.mark({ paper: PAPER_A, work: "W3", read: true });
        await closeIntoOneFile(env, store);
        await rewrite(database, (bytes) => bytes.fill(0x3c, 4096));
        await damageLine(env, 1);
        const second = await damagedFiles();
        for (const [name, bytes] of second)
          assert.isFalse(sameBytes(bytes, first.get(name)!), `another ${name}`);
        const choice = expectChoice(await open(env), "damaged");
        const { shots, result } = await killsDuring(env, () => restore(choice));
        assert.includeMembers(stepsOf(shots), RECOVERY_STEPS);
        for (const { step, env: killed } of shots)
          await assertAllKept(killed.directory, aside, `killed at ${step}`);
        ({ store } = result);
        assert.deepEqual(await recordsOf(store), states[1].records);
        await assertAllKept(env.directory, aside, "after the second recovery");
        await assertAllKept(env.directory, second, "after its own recovery");
        const both = await asideOf(env.directory);
        await store.close();
        await closeIntoOneFile(env, await openStore(env));
        await assertAllKept(env.directory, both, "after a restart");

        await damagePages(database);
        await damageLine(env, 0);
        const all = await filesOf(env.directory);
        store = await startEmpty(expectChoice(await open(env), "damaged"));
        await assertAllKept(env.directory, all, "after an empty start");
        await assertSettled(env, store, {});
        await assertAllKept(env.directory, all, "after more restarts");
      });

    it("keeps what an incomplete recovery could not use", async function () {
      const { env, states } = await history(false);
      await damagePages(pathOf(env, "database"));
      await damageLine(env, 2);
      const log = (await filesOf(env.directory)).get(LOG)!;
      const choice = expectChoice(await open(env), "damaged");
      const { shots } = await killsDuring(env, () => restore(choice));
      assert.includeMembers(stepsOf(shots), [...RECOVERY_STEPS, ...COPY_STEPS]);
      for (const { step, env: killed } of shots) {
        await assertKept(killed.directory, log, `the log at ${step}`, false);
        const opening = await open(killed, { expectExisting: true });
        const store =
          opening.kind === "choice"
            ? (await restore(opening)).store
            : expectOpen(opening).store;
        assert.deepEqual(await recordsOf(store), states[1].records, step);
        await assertKept(killed.directory, log, `the log after ${step}`);
      }
    });

    it("starts empty only on the user's choice and keeps every old file, also when killed", async function () {
      const { env } = await history(true);
      await damagePages(pathOf(env, "database"));
      await damageLine(env, 2);
      const before = await filesOf(env.directory);
      const choice = expectChoice(await open(env), "damaged");
      const { shots, result: store } = await killsDuring(env, () =>
        startEmpty(choice),
      );
      assert.includeMembers(stepsOf(shots), COPY_STEPS);
      for (const { step, env: killed } of shots) {
        for (const [name, bytes] of before)
          await assertKept(
            killed.directory,
            bytes,
            `${name} at ${step}`,
            false,
          );
        const opening = await open(killed);
        if (opening.kind !== "choice")
          assert.deepEqual(await recordsOf(expectOpen(opening).store), {});
      }
      for (const [name, bytes] of before)
        await assertKept(env.directory, bytes, name);
      assert.isNull(await store.account());
      await assertSettled(env, store, {});
    });
  });

  describe("temporary files do not pile up", function () {
    /**
     * The next opening that ends with an open store has tidied the folder: the
     * file `copy`, a copy that a kill left under its temporary name, is set
     * aside with SQLite's files beside it, and every other temporary file is
     * gone. `foreign` stays.
     */
    async function assertTidied(
      env: TestEnvironment,
      foreign: Map<string, Uint8Array>,
      label: string,
      { copy, decide }: { copy?: string; decide?: typeof startEmpty } = {},
    ): Promise<void> {
      const temporary = await temporaryFiles(env.directory, foreign);
      const lasting = [...(await filesOf(env.directory))]
        .filter(([name]) => !temporary.has(name))
        .map(([, bytes]) => bytes);
      await addSharedMemory(env.directory);
      const opening = await open(env);
      if (decide) assert.equal(opening.kind, "choice", label);
      let store: TrackerStore;
      if (opening.kind !== "choice") ({ store } = expectOpen(opening));
      else if (decide || !opening.restore)
        store = await (decide ?? startEmpty)(opening);
      else ({ store } = await restore(opening));
      await assertNothingLeftOver(env.directory, foreign, label);

      const aside = await asideOf(env.directory);
      const holding = (bytes: Uint8Array) =>
        [...aside.keys()].filter((name) => sameBytes(bytes, aside.get(name)!));
      const places = copy ? holding(temporary.get(copy)!) : [];
      if (copy) assert.isNotEmpty(places, `${label}: ${copy} is set aside`);
      for (const [name, bytes] of temporary) {
        if (name === copy || !bytes.length) continue;
        if (copy && name.startsWith(`${copy}-`)) {
          const beside = places.map((place) => place + name.slice(copy.length));
          assert.isTrue(
            holding(bytes).some((place) => beside.includes(place)),
            `${label}: ${name} is set aside beside its copy`,
          );
        } else if (!lasting.some((other) => sameBytes(bytes, other)))
          assert.isEmpty(holding(bytes), `${label}: ${name} is removed`);
      }
      await store.close();
      await assertNothingLeftOver(env.directory, foreign, `${label}, closed`);
    }

    for (const { name, foreign: withForeign, prepare } of INTERRUPTED)
      it(`${name}: after a kill at any step the next opening sets a finished copy aside and leaves only files the contract names${withForeign ? " and files that are not the store's" : ""}`, async function () {
        const foreign = withForeign
          ? await foreignFiles()
          : new Map<string, Uint8Array>();
        const { env, run } = await prepare((to) =>
          writeFiles(to.directory, foreign),
        );
        const { shots, result } = await killsDuring(env, run);
        assert.includeMembers(stepsOf(shots), COPY_STEPS);
        const { env: left, copy } = await leftCopy(shots, foreign);
        // Names that only resemble the one the store gave are not the store's.
        const similar = new Map(foreign);
        if (withForeign)
          for (const other of [`${copy}.txt`, `x${copy}`])
            similar.set(other, foreign.get("notes.txt")!);
        const changed = await copyWithWalBeside(left, copy);
        await writeFiles(changed.directory, similar);
        await assertTidied(changed, similar, "killed with a WAL file", {
          copy,
        });
        for (const { step, env: killed } of shots)
          await assertTidied(killed, foreign, `killed at ${step}`, {
            copy: killed === left ? copy : undefined,
          });
        await result.close();
        await assertTidied(env, foreign, "not killed");
      });

    for (const { name, foreign: withForeign, steps, prepare } of INTERRUPTED)
      it(`${name}: a failure at any step leaves none of its temporary files`, async function () {
        const failures = Object.entries(FAILURES);
        for (const [index, step] of steps.entries()) {
          const [what, failure] = failures[index % failures.length];
          const foreign = withForeign
            ? await foreignFiles()
            : new Map<string, Uint8Array>();
          const { env, run } = await prepare((to) =>
            writeFiles(to.directory, foreign),
          );
          const label = `${what} at ${step}`;
          failAt(env, step, await failure());
          const error = await assertRejects(run);
          assert.equal((error as Error).name, "StoreStoppedError", label);
          await assertNothingLeftOver(env.directory, foreign, label);
        }
      });

    it("a copy under its temporary name stays while the user decides and after a cancelled choice, and is set aside when the store goes on", async function () {
      const { env } = await history(false);
      const none = new Map<string, Uint8Array>();
      const { shots } = await killsDuring(env, () => openStore(env));
      const { env: killed, copy } = await leftCopy(shots, none);
      await damagePages(pathOf(killed, "database"));
      await IOUtils.remove(walOf(killed), { ignoreAbsent: true });
      const before = await filesOf(killed.directory);
      const choice = expectChoice(await open(killed), "damaged");
      await assertUndecided(killed.directory, before);
      await cancel(choice);
      await assertUnchanged(killed.directory, before);
      await assertTidied(killed, none, "restored", { copy });
    });

    it("a file of a killed opening that cannot be moved yet does not keep the store from opening, and a later start tidies it", async function () {
      const { env, states } = await history(false);
      const none = new Map<string, Uint8Array>();
      const { shots } = await killsDuring(env, () => openStore(env));
      const { env: killed, copy } = await leftCopy(shots, none);
      const bytes = (await filesOf(killed.directory)).get(copy)!;
      // Windows neither moves nor removes a file that SQLite has open.
      const path = PathUtils.join(killed.directory, copy);
      const other = await connect(path);
      const store = await openStore(killed);
      assert.deepEqual(await stateOf(store), states[3]);
      if (Services.appinfo.OS === "WINNT")
        assert.isTrue(await IOUtils.exists(path), "it was held");
      await store.close();
      await disconnect(other);
      await assertSettled(killed, await openStore(killed), states[3]);
      await assertNothingLeftOver(killed.directory, none, "later");
      await assertKept(killed.directory, bytes, "the copy of the kill");
    });

    for (const [problem, cause] of UNDECIDED)
      it(`a kill while the user decides (${problem}) leaves nothing behind after the next opening, nor does a cancelled choice`, async function () {
        const scene = await history(false);
        const { env } = scene;
        await cause(scene);
        const foreign = await foreignFiles();
        const none = new Map<string, Uint8Array>();
        const before = await filesOf(env.directory);
        await writeFiles(env.directory, foreign);
        const choice = expectChoice(await open(env), problem);
        await assertUndecided(env.directory, new Map([...before, ...foreign]));
        const killed = await copyOf(env);
        const emptied = await copyOf(env);
        await cancel(choice);
        await assertUnchanged(env.directory, new Map([...before, ...foreign]));

        await assertTidied(killed, foreign, "then restored");
        // Starting empty sets every file aside; nobody else's lie there then.
        for (const name of foreign.keys())
          await IOUtils.remove(PathUtils.join(emptied.directory, name));
        await assertTidied(emptied, none, "then started empty", {
          decide: startEmpty,
        });
      });
  });

  describe("an older or other database put back", function () {
    it("from the same session gets the later changes from the log and issues no stamp twice", async function () {
      for (const linked of [false, true])
        for (const wal of [undefined, null]) {
          const { env, files, states } = await history(linked);
          const device = await readDeviceId(env);
          await putDatabaseBack(env, files[1], { wal });
          const store = await openOrRestore(env);
          assert.deepEqual(await stateOf(store), states[3]);
          assert.equal(await readDeviceId(env), device);

          // The clock shows the time of the second change again.
          env.time = START + 4 * MINUTE;
          const issued = new Set(
            states.flatMap((state) => stampsIn(state.records)),
          );
          await store.write({
            collections: [{ path: COLLECTION_B, monitored: true }],
          });
          const fresh = stampsIn(await recordsOf(store)).filter(
            (stamp) => !issued.has(stamp),
          );
          assert.lengthOf(fresh, 1, "the new change has a stamp of its own");
        }
    });

    for (const linked of [false, true])
      it(`never replaces a newer copy ${linked ? "with" : "without"} an account`, async function () {
        for (const [what, older] of [
          ["closed", (scene: History) => scene.closed],
          ["with its WAL file", (scene: History) => scene.files[1]],
        ] as const) {
          const scene = await history(linked);
          const { env } = scene;
          const newest = await continued(scene);
          await putDatabaseBack(env, older(scene));
          const before = await filesOf(env.directory);
          const opening = await open(env);
          let opened;
          if (linked) opened = expectOpen(opening);
          else {
            const choice = expectChoice(opening, "older");
            assert.include(offered(choice), { changes: 1, complete: true });
            await assertUndecided(env.directory, before, {
              walMayBeWrittenBack: what !== "closed",
            });
            opened = await restore(choice);
          }
          assert.include(opened.recovered, { changes: 1, complete: true });
          if (what === "closed")
            await assertKept(
              env.directory,
              scene.closed.get(DATABASE)!,
              "the older database",
            );
          await assertSettled(env, opened.store, newest);
        }
      });

    it("without its WAL file loses nothing", async function () {
      for (const linked of [false, true]) {
        const scene = await history(linked);
        const newest = await continued(scene);
        await putDatabaseBack(scene.env, scene.files[2], { wal: null });
        await assertSettled(scene.env, await openOrRestore(scene.env), newest);
      }
    });

    it("does not bring back an account that was left, although no record differs", async function () {
      const scene = await history(true);
      const { env } = scene;
      let store = await openStore(env);
      await store.setAccount(null);
      await store.close();
      store = await openStore(env);
      const expected = await stateOf(store);
      await store.close();
      await putDatabaseBack(env, scene.files[3]);
      const choice = expectChoice(await open(env), "older");
      assert.include(offered(choice), { changes: 0, complete: true });
      const { store: restored } = await restore(choice);
      assert.isNull(await restored.account());
      await assertSettled(env, restored, expected);
    });

    it("of another store is not taken for this one", async function () {
      for (const linked of [false, true]) {
        const { env, states } = await history(linked);
        const other = await environment();
        const strange = await openStore(other);
        // It holds every record, so its store ID alone tells it apart.
        await strange.apply(states[3].records);
        for (let count = 0; count < 9; count++)
          await strange.write({
            collections: [{ path: COLLECTION_B, monitored: count % 2 === 0 }],
          });
        await closeIntoOneFile(other, strange);
        const foreign = await filesOf(other.directory);
        await putDatabaseBack(env, foreign);
        const opening = await open(env);
        const { store, recovered } = linked
          ? expectOpen(opening)
          : await restore(expectChoice(opening, "older"));
        assert.include(recovered, { changes: 3, complete: true });
        await assertKept(env.directory, foreign.get(DATABASE)!, "the database");
        await assertSettled(env, store, states[3]);
      }
    });

    it("of another store's copy changes nothing by itself", async function () {
      const { env } = await history(false);
      const foreign = await history(false);
      await IOUtils.write(pathOf(env, "copy"), foreign.files[3].get(COPY)!);
      const before = await filesOf(env.directory);
      const choice = expectChoice(await open(env), "older");
      assert.isFalse(offered(choice).complete);
      await cancel(choice);
      await assertUnchanged(env.directory, before);
    });

    it("with its whole folder issues no stamp twice", async function () {
      const { files, states } = await history(false);
      const env = await environment();
      await writeFiles(env.directory, files[1]);
      // The time of the second change, which this folder does not know.
      env.time = START + 4 * MINUTE;
      const store = await openStore(env);
      assert.deepEqual(await stateOf(store), states[1]);
      await store.mark({ paper: PAPER_A, work: "W2", read: true });
      const known = new Set(stampsIn(states[1].records));
      const [fresh] = stampsIn(await recordsOf(store)).filter(
        (stamp) => !known.has(stamp),
      );
      assert.isDefined(fresh);
      for (const state of states)
        assert.notInclude(stampsIn(state.records), fresh);
    });

    it("as a copied folder on another computer has its own device and stamps, and both converge", async function () {
      const { env } = await history(false);
      const twin = await copyOf(env);
      assert.notEqual(await readDeviceId(twin), await readDeviceId(env));
      const stores = [await openStore(env), await openStore(twin)];
      await stores[0].mark({ paper: PAPER_A, work: "W4", read: true });
      await stores[1].write({
        collections: [{ path: COLLECTION_A, monitored: false }],
      });
      // One record is changed on both, at one time.
      for (const [index, store] of stores.entries())
        await store.write({
          collections: [{ path: COLLECTION_B, monitored: index === 0 }],
        });
      const rows = [await recordsOf(stores[0]), await recordsOf(stores[1])];
      const stampOf = (records: RecordBatch) =>
        records.collections!.find((row) => row.path === COLLECTION_B)!.monitored
          .stamp;
      assert.equal(stampOf(rows[0]).sequence, stampOf(rows[1]).sequence);
      assert.notEqual(stampOf(rows[0]).writer, stampOf(rows[1]).writer);
      await stores[0].apply(rows[1]);
      await stores[1].apply(rows[0]);
      assert.deepEqual(await recordsOf(stores[0]), await recordsOf(stores[1]));
      const merged = await recordsOf(stores[0]);
      assert.deepEqual(merged, mergedBatches(rows));
      const monitoredOf = (path: string) =>
        merged.collections!.find((row) => row.path === path)!.monitored;
      // The same sequence: the larger writer wins, whatever its value is.
      const [one, two] = rows.map(stampOf);
      const winner = one.writer > two.writer ? 0 : 1;
      assert.deepEqual(monitoredOf(COLLECTION_B), {
        value: winner === 0,
        stamp: [one, two][winner],
      });
      assert.isFalse(monitoredOf(COLLECTION_A).value);
      assert.isTrue(merged.works!.find((row) => row.id === "W4")!.mark!.value);
      for (const store of stores) await assertCounts(store);
    });
  });
});
