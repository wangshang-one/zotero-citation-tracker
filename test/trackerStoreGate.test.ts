/**
 * The opening of the local tracker store, as an enumeration: every database
 * state with every copy state and every log state. An oracle, written from the
 * contract, gives the outcome of each combination from its abstract state alone,
 * and a small reducer puts the expected records together from the literal changes
 * of the sources. Nothing of either comes from the code under test.
 *
 * All files are written by real stores and real SQLite. Parts of one history are
 * put together as a kill, or an older or a newer file put back, leaves them.
 * Substitutes: a page that SQLite cannot read is a real lock in `REAL_LOCKS` and
 * elsewhere the same error, recorded from a real lock and raised at the store's
 * connection; a failing device behind a file call is made up.
 *
 * Not shown here: a whole log that lost complete lines at its end looks like a
 * shorter one; power loss; systems other than Windows have no real lock.
 */
import { assert } from "chai";
import {
  STORE_FILES,
  type LogEntry,
  type OpenOptions,
  type OutboxEntry,
  type RecordBatch,
  type Stamp,
  type Stamped,
  type StoreAccount,
  type StoreOpening,
  type StoreStep,
  type TrackerStore,
} from "../src/modules/trackerStore/contract";
import { assertRejects } from "./assertRejects";
import {
  ACCOUNT,
  COLLECTION_A,
  DATABASE_DAMAGE,
  FAILURES,
  LOCAL_COLLECTION,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  LOW_WRITER,
  MINUTE,
  OTHER_ACCOUNT,
  PAPER_A,
  PAPER_B,
  START,
  answerOfRestore,
  answerOfStartEmpty,
  asideOf,
  assertDisplaced,
  assertHeld,
  assertKept,
  assertLasts,
  assertNothingLeftOver,
  assertSame,
  assertSound,
  assertUnchanged,
  assertUndecided,
  canMakeUnreadable,
  cancel,
  check,
  cleanUp,
  contentOf,
  copyOf,
  copyWithWalBeside,
  damageLine,
  damagePages,
  editLog,
  environment,
  expectChoice,
  expectOpen,
  expectStopped,
  failAt,
  filesOf,
  findAlerts,
  integrityOf,
  iso,
  killsDuring,
  leftCopy,
  lockReading,
  normalized,
  offered,
  open,
  openStore,
  pathOf,
  pendingOf,
  pushable,
  readLog,
  realIoError,
  refuseReading,
  restore,
  sameBytes,
  stampsIn,
  stateOf,
  stepsOf,
  temporaryFiles,
  viewsByDefinition,
  walOf,
  watched,
  writeBack,
  writeFiles,
  type Held,
  type Obstacle,
  type TestEnvironment,
} from "./trackerStoreFixtures";

const DATABASE = STORE_FILES.database;
const WAL = `${DATABASE}-wal`;
const COPY = STORE_FILES.copy;
const LOG = STORE_FILES.log;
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

/* ------------------------------------------------------- abstract state --- */

type FileFact = "absent" | "valid" | "damaged" | "unreadable";
/** This store, and another one. */
type StoreName = "own" | "other";

interface DatabaseFacts {
  file: FileFact;
  store?: StoreName;
  counter?: number;
  /** No change and no record. */
  empty?: boolean;
  /** A WAL file lies where the database is missing. */
  orphan?: boolean;
}
interface CopyFacts {
  file: FileFact;
  store?: StoreName;
  counter?: number;
}
interface LogFacts {
  file: "absent" | "readable" | "unreadable";
  /** Of the header; both are unknown when it is damaged. */
  store?: StoreName;
  base?: number;
  /** The number in each whole line, null for a damaged one. */
  lines: (number | null)[];
}
interface Call {
  /** An account is linked in the files, after the entries of the log too. */
  linked: boolean;
  expectExisting: boolean;
}

/** Change counters of the history in `historyOf`. */
const OLDER = 4;
const COPIED = 5;
const WRITTEN_BACK = 6;
const CURRENT = 7;
const OTHER_COPIED = 4;
const OTHER_CURRENT = 5;

const DATABASES = {
  absent: { file: "absent" },
  "absent beside a WAL file": { file: "absent", orphan: true },
  /** Its last commit is in its WAL file only. */
  current: { file: "valid", store: "own", counter: CURRENT },
  older: { file: "valid", store: "own", counter: OLDER },
  "of another store": {
    file: "valid",
    store: "other",
    counter: OTHER_CURRENT,
  },
  empty: { file: "valid", store: "own", counter: 0, empty: true },
  malformed: { file: "damaged" },
  "without a store ID": { file: "damaged" },
  "unreadable for SQLite": { file: "unreadable" },
  "unreadable for a file call": { file: "unreadable" },
} satisfies Record<string, DatabaseFacts>;
type DatabaseName = keyof typeof DATABASES;

const COPIES = {
  valid: { file: "valid", store: "own", counter: COPIED },
  absent: { file: "absent" },
  damaged: { file: "damaged" },
  "of another store": { file: "valid", store: "other", counter: OTHER_COPIED },
  unreadable: { file: "unreadable" },
} satisfies Record<string, CopyFacts>;
type CopyName = keyof typeof COPIES;

const own = { file: "readable", store: "own", base: COPIED } as const;
const LOGS = {
  /** Its last entry was flushed and never committed. */
  complete: { ...own, lines: [6, 7, 8, 9] },
  "with a torn last line": { ...own, lines: [6, 7, 8, 9] },
  "damaged above the database's counter": { ...own, lines: [6, 7, null, 9] },
  "damaged between both counters": { ...own, lines: [null, 7, 8, 9] },
  "with a damaged header": { file: "readable", lines: [6, 7, 8, 9] },
  "beginning above the database's counter": {
    ...own,
    base: CURRENT + 1,
    lines: [9, 10],
  },
  "beginning above the copy's counter": {
    ...own,
    base: COPIED + 1,
    lines: [7, 8, 9],
  },
  "ending below the database's counter": { ...own, lines: [6] },
  "of the time before the copy": { ...own, base: 0, lines: [1, 2, 3, 4, 5] },
  /** What an older database had beside it, put back beside a newer copy. */
  "ending below the copy's counter": { ...own, base: 0, lines: [1, 2, 3, 4] },
  /** As an opening leaves it: its base is its last number. */
  "without any entry": { ...own, lines: [] },
  "without one number": { ...own, lines: [6, 7, 9] },
  /** Fails when a readable entry is numbered by its place in the file: 8 would
   * then count as 7, which the database has. */
  "without an entry that the database has": { ...own, lines: [7, 8, 9] },
  "with a damaged line after a missing one": { ...own, lines: [7, null, 9] },
  /** Fails when a damaged line is numbered by its place: it would count as 7.
   * No later entry shows here that 8 is missing. */
  "ending with a damaged line after a missing one": {
    ...own,
    lines: [7, null],
  },
  "with two exchanged lines": { ...own, lines: [6, 7, 9, 8] },
  "of another store": {
    file: "readable",
    store: "other",
    base: OTHER_COPIED,
    lines: [5, 6],
  },
  absent: { file: "absent", lines: [] },
  unreadable: { file: "unreadable", lines: [] },
} satisfies Record<string, LogFacts>;
type LogName = keyof typeof LOGS;

const DATABASE_NAMES = Object.keys(DATABASES) as DatabaseName[];
const COPY_NAMES = Object.keys(COPIES) as CopyName[];
const LOG_NAMES = Object.keys(LOGS) as LogName[];

/* --------------------------------------------------------------- oracle --- */

interface Source {
  base: "database" | "copy" | "nothing";
  /** Numbers of the entries that are applied to it. */
  apply: number[];
  complete: boolean;
}
type Problem = Extract<StoreOpening, { kind: "choice" }>["problem"];
type Outcome =
  /** Without a source it is a first start. `rebuilt` is told to the caller. */
  | { kind: "open"; source?: Source; rebuilt: boolean }
  | { kind: "stopped" }
  /** Without a source there is nothing to restore. */
  | { kind: "choice"; problem: Problem; source?: Source };

interface Facts {
  database: DatabaseFacts;
  copy: CopyFacts;
  log: LogFacts;
}
interface Counted {
  store?: StoreName;
  counter?: number;
}

/**
 * The numbers of the lines: a readable entry is known by its own number, a
 * damaged one by the entry before it, or by the base at the start.
 */
function numbered({ base, lines }: LogFacts) {
  let last = base!;
  return lines.map((line) => {
    last = line ?? last + 1;
    return { number: last, readable: line !== null };
  });
}

/** The entries above the counter of `file` up to the first that is not there. */
function connecting(log: LogFacts, file: Counted): number[] {
  if (log.file !== "readable" || log.base === undefined) return [];
  if (log.store !== file.store || log.base > file.counter!) return [];
  const there = new Set(lineNumbers(log));
  const found: number[] = [];
  for (let number = file.counter! + 1; there.has(number); number++)
    found.push(number);
  return found;
}

/** No entry above the counter of `file` is missing or damaged. */
function isComplete(log: LogFacts, file: Counted): boolean {
  if (log.file !== "readable" || log.base === undefined) return false;
  const found = connecting(log, file);
  return (
    log.store === file.store &&
    log.base <= file.counter! &&
    numbered(log).every(
      ({ number, readable }) =>
        number <= file.counter! || (readable && found.includes(number)),
    )
  );
}

/** A valid database is older than the valid copy. */
const isOlder = ({ database, copy }: Facts): boolean =>
  database.file === "valid" &&
  copy.file === "valid" &&
  (database.store !== copy.store || database.counter! < copy.counter!);

/** The startup gate of the contract, in its order. */
function oracle(facts: Facts, call: Call): Outcome {
  const { database, copy, log } = facts;
  const valid = database.file === "valid";
  const copied = copy.file === "valid";
  const older = isOlder(facts);
  const readable = lineNumbers(log);
  const unreadable = [database, copy, log].some(
    ({ file }) => file === "unreadable",
  );

  let source: Source | undefined;
  if (valid && !older)
    source = {
      base: "database",
      apply: connecting(log, database),
      // Without the copy or the log nobody can say that nothing is missing.
      complete: !unreadable && isComplete(log, database),
    };
  else if (copied)
    source = {
      base: "copy",
      apply: connecting(log, copy),
      complete: isComplete(log, copy),
    };
  else if (readable.length)
    source = { base: "nothing", apply: readable, complete: false };

  // 1. An error that keeps the gate from examining a file.
  if (unreadable)
    return source
      ? { kind: "choice", problem: "unreadable", source }
      : { kind: "stopped" };
  // 2. A first start, or one that was interrupted.
  const alone = copy.file === "absent" && log.file === "absent";
  if (alone && !call.expectExisting) {
    if (database.file === "absent" && !database.orphan)
      return { kind: "open", rebuilt: false };
    if (database.empty) return { kind: "open", source, rebuilt: false };
  }
  // 3. Recovery.
  if (!valid || older) {
    const problem =
      database.file === "damaged" ? "damaged" : valid ? "older" : "missing";
    return source?.base === "copy" && source.complete && call.linked
      ? { kind: "open", source, rebuilt: true }
      : { kind: "choice", problem, source };
  }
  // 4. and 5. The database goes on.
  if (source!.complete) return { kind: "open", source, rebuilt: false };
  const above = log.store === database.store && log.base! > database.counter!;
  return {
    kind: "choice",
    problem: above ? "older" : "incomplete-log",
    source,
  };
}

const lineNumbers = (log: LogFacts): number[] =>
  log.lines
    .filter((number): number is number => number !== null)
    .sort((first, second) => first - second);

/* ------------------------------------------------------------- the runs --- */

/** A second step after the outcome, which is taken in some runs only. */
const SECOND_STEPS = ["repeat", "empty", "restart"] as const;
type SecondStep = (typeof SECOND_STEPS)[number];
interface Run {
  database: DatabaseName;
  copy: CopyName;
  log: LogName;
  call: Call;
  expected: Outcome;
  steps: Set<SecondStep>;
}

const PLUGIN_CALL: Call = { linked: true, expectExisting: true };
const OTHER_CALLS: Call[] = [
  { linked: false, expectExisting: true },
  { linked: true, expectExisting: false },
  { linked: false, expectExisting: false },
];

/** Why a combination has no run. */
function excluded(copy: CopyName, log: LogName): string | undefined {
  if (copy === "valid") return undefined;
  if (log === "beginning above the copy's counter")
    return "covered by another specimen: only that copy tells it from the complete log";
  return undefined;
}

const factsOf = (run: Pick<Run, "database" | "copy" | "log">): Facts => ({
  database: DATABASES[run.database],
  copy: COPIES[run.copy],
  log: LOGS[run.log],
});

/** Whether a second step says something about an outcome. */
function applies(step: SecondStep, expected: Outcome): boolean {
  if (step === "repeat") return expected.kind !== "open";
  // Without a source, starting empty is the only way and always taken.
  if (step === "empty") return expected.kind === "choice" && !!expected.source;
  return expected.kind !== "stopped";
}

/** Every pair of database and copy takes a step; starting empty, with and
 * without a log, because it moves what is there. */
const pairOf = (step: SecondStep, { database, copy, log }: Run): string =>
  `${database} / ${copy}` +
  (step === "empty" && log === "absent" ? " without a log" : "");
const logOf = (_step: SecondStep, { log }: Run): string => `log ${log}`;

/**
 * Every combination with the call the plugin makes, and again with another call
 * where the oracle gives another outcome.
 */
function enumerate() {
  const runs: Run[] = [];
  const without: string[] = [];
  /** Combinations whose outcome another call does not change. */
  let alike = 0;
  for (const database of DATABASE_NAMES)
    for (const copy of COPY_NAMES)
      for (const log of LOG_NAMES) {
        const reason = excluded(copy, log);
        if (reason) {
          without.push(`${database} / ${copy} / ${log}: ${reason}`);
          continue;
        }
        const seen = new Set<string>();
        for (const call of [PLUGIN_CALL, ...OTHER_CALLS]) {
          const expected = oracle(factsOf({ database, copy, log }), call);
          const key = JSON.stringify(expected);
          if (seen.has(key)) alike++;
          else
            runs.push({
              database,
              copy,
              log,
              call,
              expected,
              steps: new Set(),
            });
          seen.add(key);
        }
      }
  return { runs, without, alike };
}
const { runs: RUNS, without: EXCLUDED, alike: ALIKE } = enumerate();

/** One test for every database state with every copy state it can have. */
const GROUPS = DATABASE_NAMES.flatMap((database) =>
  COPY_NAMES.map((copy) => ({
    name: `database ${database}, copy ${copy}`,
    runs: RUNS.filter((run) => run.database === database && run.copy === copy),
  })),
).filter(({ runs }) => runs.length);

/**
 * Every pair takes each step that it can have, each pair beginning at another
 * log state; then every log state that has not met the step takes it.
 */
function spreadSteps(): void {
  for (const step of SECOND_STEPS) {
    const met = new Set<string>();
    const take = (runs: Run[], place: typeof pairOf) => {
      for (const run of runs) {
        if (!applies(step, run.expected) || met.has(place(step, run))) continue;
        for (const each of [pairOf, logOf]) met.add(each(step, run));
        run.steps.add(step);
      }
    };
    for (const [index, { runs }] of GROUPS.entries()) {
      const at = index % runs.length;
      take([...runs.slice(at), ...runs.slice(0, at)], pairOf);
    }
    take(RUNS, logOf);
  }
}
spreadSteps();

/** Here Windows itself refuses the pages; each costs SQLite's own retries. */
const REAL_LOCKS: [DatabaseName, CopyName, LogName][] = [
  ["unreadable for SQLite", "valid", "complete"],
  ["unreadable for SQLite", "absent", "complete"],
  ["unreadable for SQLite", "damaged", "damaged above the database's counter"],
  ["unreadable for SQLite", "of another store", "absent"],
  ["unreadable for SQLite", "absent", "absent"],
  ["current", "unreadable", "complete"],
  ["malformed", "unreadable", "complete"],
  ["older", "unreadable", "with a damaged header"],
];

const nameOf = ({ database, copy, log, call }: Run): string =>
  `[database ${database} | copy ${copy} | log ${log} | ` +
  `${call.linked ? "linked" : "unlinked"}` +
  `${call.expectExisting ? "" : ", not expected to exist"}]`;

/* -------------------------------------------------------------- reducer --- */

/** A state with the number of its last logged change. */
interface Counting extends Held {
  counter: number;
  /** Time of that change, or of the creation of the store. Never of a pull. */
  changedAt?: string;
}

const NOTHING: Counting = {
  counter: 0,
  records: {},
  account: null,
  cursor: null,
  waiting: [],
};

function newer<T>(
  first: Stamped<T> | undefined,
  second: Stamped<T> | undefined,
): Stamped<T> | undefined {
  if (!first || !second) return first ?? second;
  const [one, two] = [first.stamp, second.stamp];
  return two.sequence > one.sequence ||
    (two.sequence === one.sequence && two.writer > one.writer)
    ? second
    : first;
}

const earlier = (first?: string, second?: string): string | undefined =>
  first && second ? (first < second ? first : second) : (first ?? second);

function unite<T>(
  first: T[] | undefined,
  second: T[] | undefined,
  key: (row: T) => string,
  merge: (one: T, two: T) => T,
): T[] {
  const rows = new Map((first ?? []).map((row) => [key(row), row]));
  for (const row of second ?? []) {
    const old = rows.get(key(row));
    rows.set(key(row), old ? merge(old, row) : row);
  }
  return [...rows.values()];
}

/** The merge, as far as the changes of this file need it. */
function added(first: RecordBatch, second: RecordBatch): RecordBatch {
  return normalized({
    collections: unite(
      first.collections,
      second.collections,
      (row) => row.path,
      (one, two) => ({
        path: one.path,
        monitored: newer(one.monitored, two.monitored)!,
      }),
    ),
    papers: unite(
      first.papers,
      second.papers,
      (row) => row.path,
      (one, two) => ({
        path: one.path,
        seed: one.seed ?? two.seed,
        startedAt: earlier(one.startedAt, two.startedAt),
        monitored: newer(one.monitored, two.monitored),
        lastCheck: newer(one.lastCheck, two.lastCheck),
      }),
    ),
    relationships: unite(
      first.relationships,
      second.relationships,
      (row) => `${row.paper} ${row.work}`,
      (one, two) => ({
        paper: one.paper,
        work: one.work,
        firstSeen: earlier(one.firstSeen, two.firstSeen)!,
        alert: one.alert || two.alert,
      }),
    ),
    works: unite(
      first.works,
      second.works,
      (row) => row.id,
      (one, two) => ({ id: one.id, mark: newer(one.mark, two.mark) }),
    ),
  });
}

const sameRecords = (first: RecordBatch, second: RecordBatch): boolean =>
  JSON.stringify(normalized(first)) === JSON.stringify(normalized(second));

/** The state after one logged change of records, or after the first link. */
function changed(state: Counting, entry: LogEntry): Counting {
  const { n, at, operationId, batch = {}, account: linked } = entry;
  if (entry.move || linked === null || (linked && state.account))
    throw new Error("This reducer neither moves nor leaves an account.");
  const records = added(state.records, batch);
  const account = linked ?? state.account;
  // Linking pushes all that is there, page by page.
  const pushed: OutboxEntry = linked
    ? { operationId, whole: true }
    : { operationId, batch: pushable(batch) };
  return {
    ...state,
    counter: n,
    records,
    account,
    waiting: account ? [...state.waiting, pushed] : state.waiting,
    changedAt: at,
  };
}

/* ---------------------------------------------------------- real sources --- */

type Files = Map<string, Uint8Array>;
interface FileSource {
  /** By their names in the store's folder. */
  files: Files;
  /** What a store holds that has nothing but this file. */
  state?: Counting;
}
interface LogSource {
  files: Files;
  /** Its readable entries by their numbers. */
  entries: Map<number, LogEntry>;
}
interface History {
  databases: Record<DatabaseName, FileSource>;
  /** The main file of `current` without its WAL file. */
  writtenBack: FileSource;
  copies: Record<CopyName, FileSource>;
  logs: Record<LogName, LogSource>;
  /** The WAL file of an earlier time of the current database. */
  olderWal: Uint8Array;
  /** Every writer ID that these stores have used. */
  writers: Set<string>;
  /** A file that an earlier recovery has set aside. */
  earlier: Uint8Array;
}

const COLLECTION_C = "users/7/collections/GGGG7777";
const COLLECTION_D = "users/7/collections/HHHH8888";

/**
 * Makes real changes in a real store and keeps beside them what they are in
 * words. Only the IDs are read from the log: the writer and the operation ID are
 * random. Everything else of an entry is compared with the literal change.
 */
class Scribe {
  state: Counting = NOTHING;
  store!: TrackerStore;
  readonly entries = new Map<number, LogEntry>();

  constructor(
    readonly env: TestEnvironment,
    readonly writers: Set<string>,
  ) {}

  async open(): Promise<void> {
    this.env.time += MINUTE;
    this.store = await openStore(this.env);
    // The first opening creates the store.
    this.state = { changedAt: iso(this.env.time), ...this.state };
  }

  /** Links an account and acknowledges what that put into the outbox. */
  async link(account: StoreAccount): Promise<void> {
    this.env.time += MINUTE;
    await this.store.setAccount(account);
    const entry = (await readLog(this.env)).entries.at(-1)!;
    const n = this.state.counter + 1;
    assert.deepInclude(entry, { n, at: iso(this.env.time), account });
    this.entries.set(n, entry);
    const ids = (await pendingOf(this.store)).map((each) => each.operationId);
    await this.store.acknowledge(ids);
    this.state = { ...changed(this.state, entry), waiting: [] };
  }

  /** The oldest entries reached the server. */
  async acknowledge(count: number): Promise<void> {
    const ids = (await pendingOf(this.store)).slice(0, count);
    await this.store.acknowledge(ids.map((entry) => entry.operationId));
    this.state = { ...this.state, waiting: this.state.waiting.slice(count) };
  }

  async change(
    run: () => Promise<unknown>,
    literal: (stamp: Stamp, at: string) => RecordBatch,
  ): Promise<void> {
    this.env.time += MINUTE;
    const at = iso(this.env.time);
    assert.isNotFalse(await run(), "the change was made");
    const entry = (await readLog(this.env)).entries.at(-1)!;
    const writer = stampsIn(entry.batch!)[0].split(" ")[1];
    this.writers.add(writer);
    const batch = normalized(literal({ sequence: this.env.time, writer }, at));
    const { operationId } = entry;
    const n = this.state.counter + 1;
    assertSame(
      { ...entry, batch: this.withoutRepeats(entry.batch!) },
      { n, at, operationId, batch },
      `change ${n} in the log`,
    );
    const logged = { n, at, operationId, batch: normalized(entry.batch!) };
    this.entries.set(n, logged);
    this.state = changed(this.state, logged);
  }

  /** A check may repeat the seed and the start that the paper has. */
  private withoutRepeats(batch: RecordBatch): RecordBatch {
    const known = new Map(
      (this.state.records.papers ?? []).map((row) => [row.path, row]),
    );
    return normalized({
      ...batch,
      papers: batch.papers?.map((row) => {
        const { seed, startedAt, ...rest } = row;
        const old = known.get(row.path);
        return {
          ...rest,
          ...(seed === old?.seed ? {} : { seed }),
          ...(startedAt === old?.startedAt ? {} : { startedAt }),
        };
      }),
    });
  }

  /** The first check finds nothing, the second one these works. */
  async monitor(paper: string, seed: string, works: string[]): Promise<void> {
    await this.change(
      () => this.store.recordCheck(check(this.env, paper, [])),
      (stamp, at) => ({
        papers: [
          {
            path: paper,
            seed,
            startedAt: at,
            lastCheck: { value: { at, totalCount: 0, missing: [] }, stamp },
          },
        ],
      }),
    );
    await this.change(
      () => this.store.recordCheck(check(this.env, paper, works)),
      (stamp, at) => ({
        papers: [
          {
            path: paper,
            lastCheck: {
              value: { at, totalCount: works.length, missing: [] },
              stamp,
            },
          },
        ],
        relationships: works.map((work) => ({
          paper,
          work,
          firstSeen: at,
          alert: false,
        })),
      }),
    );
  }

  mark(paper: string, work: string, read: boolean): Promise<void> {
    return this.change(
      () => this.store.mark({ paper, work, read }),
      (stamp) => ({ works: [{ id: work, mark: { value: read, stamp } }] }),
    );
  }

  collect(...paths: string[]): Promise<void> {
    return this.change(
      () =>
        this.store.write({
          collections: paths.map((path) => ({ path, monitored: true })),
        }),
      (stamp) => ({
        collections: paths.map((path) => ({
          path,
          monitored: { value: true, stamp },
        })),
      }),
    );
  }

  watch(paper: string): Promise<void> {
    return this.change(
      () => this.store.write({ papers: [{ path: paper, monitored: true }] }),
      (stamp) => ({
        papers: [{ path: paper, monitored: { value: true, stamp } }],
      }),
    );
  }

  /** A page of another computer, with its cursor when an account is linked. */
  async pull(paper: string, work: string, cursor: string): Promise<void> {
    this.env.time += MINUTE;
    const at = iso(this.env.time);
    const stamp = { sequence: this.env.time, writer: LOW_WRITER };
    const page: RecordBatch = {
      relationships: [{ paper, work, firstSeen: at, alert: true }],
      works: [{ id: work, mark: { value: true, stamp } }],
    };
    const next = this.state.account ? cursor : null;
    await this.store.apply(page, next ?? undefined);
    this.state = {
      ...this.state,
      records: added(this.state.records, page),
      cursor: next,
    };
  }

  /** The real store holds what the words say. */
  async verify(): Promise<void> {
    await assertHeld(this.store, this.state);
  }

  /** The database in one file, with everything that was committed. */
  async whole(): Promise<FileSource> {
    await this.verify();
    await writeBack(this.env);
    const files = await filesOf(this.env.directory);
    return {
      files: new Map([[DATABASE, files.get(DATABASE)!]]),
      state: this.state,
    };
  }

  async file(name: string): Promise<Uint8Array> {
    return (await filesOf(this.env.directory)).get(name)!;
  }

  /** The log as it is, with the entries that these numbers name. */
  async logSource(name: LogName, env = this.env): Promise<LogSource> {
    const { header, entries } = await readLog(env);
    const facts: LogFacts = LOGS[name];
    assert.equal(header.base, facts.base, `${name}: base`);
    assert.deepEqual(
      entries.map((entry) => entry.n),
      facts.lines,
      `${name}: numbers`,
    );
    return this.asLog(name, (await filesOf(env.directory)).get(LOG)!);
  }

  asLog(name: LogName, bytes: Uint8Array): LogSource {
    const entries = new Map<number, LogEntry>();
    for (const number of lineNumbers(LOGS[name])) {
      const entry = this.entries.get(number);
      if (!entry) throw new Error(`${name}: no literal entry ${number}`);
      entries.set(number, entry);
    }
    return { files: new Map([[LOG, bytes]]), entries };
  }
}

/** A log after a change of its lines; line 0 is the header. */
async function editedLog(
  bytes: Uint8Array,
  edit: (env: TestEnvironment) => Promise<void>,
): Promise<Uint8Array> {
  const env = await environment();
  await writeFiles(env.directory, new Map([[LOG, bytes]]));
  await edit(env);
  return (await filesOf(env.directory)).get(LOG)!;
}

/** The header of the log that the next session would begin with these files. */
async function nextHeader(env: TestEnvironment): Promise<string> {
  const next = await copyOf(env);
  const store = await openStore(next);
  const [header] = (await IOUtils.readUTF8(pathOf(next, "log"))).split("\n");
  await store.close();
  return header;
}

/** One file after one of the kinds of damage of the fixtures. */
async function damagedFile(
  files: Files,
  name: string,
  damage: (path: string) => Promise<void>,
): Promise<Files> {
  const env = await environment();
  await writeFiles(env.directory, files);
  await damage(PathUtils.join(env.directory, name));
  return filesOf(env.directory);
}

/** The database whose `store` row was deleted; its WAL file holds that. */
async function withoutStoreId(files: Files): Promise<Files> {
  const env = await environment();
  await writeFiles(env.directory, files);
  const changedFiles = await copyWithWalBeside(
    env,
    DATABASE,
    "DELETE FROM meta WHERE key = 'store'",
  );
  return filesOf(changedFiles.directory);
}

/**
 * One store with all the sources, and another one. The numbers are those of the
 * change counter. Every database and copy holds something that no other one
 * holds, and W1 has another mark in each.
 */
async function writeHistory(linked: boolean): Promise<History> {
  const writers = new Set<string>([LOW_WRITER]);
  const none: FileSource = { files: new Map() };

  // The first session, changes 1 to 5.
  const scribe = new Scribe(await environment(), writers);
  await scribe.open();
  const empty = await scribe.whole();
  if (linked) await scribe.link(ACCOUNT);
  else await scribe.collect(COLLECTION_D);
  await scribe.monitor(PAPER_A, "W9001", ["W1", "W2", "W3"]);
  if (linked) await scribe.acknowledge(2);
  await scribe.mark(PAPER_A, "W1", true);
  const older = await scribe.whole();
  const logOfOlder = await scribe.logSource("ending below the copy's counter");
  await scribe.mark(PAPER_A, "W1", false);
  await scribe.pull(PAPER_A, "W10", "cursor-1");
  await scribe.verify();
  await scribe.store.close();

  // The second session. A kill before its new log leaves the old one.
  const { shots } = await killsDuring(scribe.env, () => scribe.open());
  const { env: killed } = shots.find(({ step }) => step === "before-new-log")!;
  const logBefore = await scribe.logSource(
    "of the time before the copy",
    killed,
  );
  const copy: FileSource = {
    files: new Map([[COPY, await scribe.file(COPY)]]),
    state: scribe.state,
  };
  assert.equal(scribe.state.counter, COPIED);
  const logOfNone = await scribe.logSource("without any entry");
  await scribe.collect(COLLECTION_A, LOCAL_COLLECTION);
  const logBelow = await scribe.logSource(
    "ending below the database's counter",
  );
  const olderWal = await scribe.file(WAL);
  const headerAboveCopy = await nextHeader(scribe.env);
  // The copy does not know that the server has this one.
  if (linked) await scribe.acknowledge(1);
  await scribe.pull(PAPER_A, "W11", "cursor-2");
  const writtenBack = await scribe.whole();
  await scribe.mark(PAPER_A, "W1", true);
  await scribe.verify();
  const all = await filesOf(scribe.env.directory);
  const files: Files = new Map([
    [DATABASE, all.get(DATABASE)!],
    [WAL, all.get(WAL)!],
  ]);
  const current: FileSource = { files, state: scribe.state };
  assert.isTrue(
    sameBytes(files.get(DATABASE)!, writtenBack.files.get(DATABASE)!),
    "the last commit is in the WAL file alone",
  );
  assert.notDeepEqual(
    await contentOf(files),
    await contentOf(writtenBack.files),
    "the WAL file holds a commit",
  );

  // Change 8 is committed, change 9 is flushed and never committed.
  await scribe.watch(PAPER_B);
  const headerAbove = await nextHeader(scribe.env);
  const last = await killsDuring(scribe.env, () =>
    scribe.mark(PAPER_A, "W1", false),
  );
  const uncommitted = last.shots.find(({ step }) => step === "before-commit")!;
  const bytes = (await filesOf(uncommitted.env.directory)).get(LOG)!;
  assert.lengthOf((await readLog(uncommitted.env)).entries, 4);
  await scribe.collect(COLLECTION_C);
  const longer = await scribe.file(LOG);
  assert.isTrue(sameBytes(longer.slice(0, bytes.length), bytes));
  const torn = longer.slice(0, Math.floor((bytes.length + longer.length) / 2));
  await scribe.store.close();

  // The same changes, when the session that logged them began later.
  const beginningLater = async (
    name: LogName,
    header: string,
    first: number,
    last: number,
  ) => {
    const env = await environment();
    await writeFiles(env.directory, new Map([[LOG, longer]]));
    await editLog(env, (lines) => [
      header,
      ...lines.slice(first - COPIED, last - COPIED + 1),
    ]);
    return scribe.logSource(name, env);
  };
  const logAboveCopy = await beginningLater(
    "beginning above the copy's counter",
    headerAboveCopy,
    7,
    9,
  );
  const logAbove = await beginningLater(
    "beginning above the database's counter",
    headerAbove,
    9,
    10,
  );

  // Another store, whose copy and log fit its own database. It is younger, so
  // an entry of it that were merged into the first one would win there.
  const other = new Scribe(await environment(), writers);
  other.env.time = scribe.env.time;
  await other.open();
  const aside = await other.whole();
  if (linked) await other.link(OTHER_ACCOUNT);
  else await other.collect(COLLECTION_D);
  await other.monitor(PAPER_B, "W9002", ["W1", "W50"]);
  if (linked) await other.acknowledge(2);
  await other.mark(PAPER_B, "W1", true);
  await other.pull(PAPER_B, "W51", "cursor-of-the-other");
  await other.store.close();
  await other.open();
  assert.equal(other.state.counter, OTHER_COPIED);
  const otherCopy: FileSource = {
    files: new Map([[COPY, await other.file(COPY)]]),
    state: other.state,
  };
  await other.collect(COLLECTION_C);
  const otherDatabase = await other.whole();
  await other.mark(PAPER_B, "W1", false);
  const otherLog = await other.logSource("of another store");
  await other.store.close();

  const edited = async (
    name: LogName,
    edit: (env: TestEnvironment) => Promise<void>,
  ) => scribe.asLog(name, await editedLog(bytes, edit));
  return {
    databases: {
      absent: none,
      "absent beside a WAL file": { files: new Map([[WAL, files.get(WAL)!]]) },
      current,
      older,
      "of another store": otherDatabase,
      empty,
      malformed: { files: await damagedFile(files, DATABASE, damagePages) },
      "without a store ID": { files: await withoutStoreId(files) },
      "unreadable for SQLite": { files },
      "unreadable for a file call": { files },
    },
    writtenBack,
    copies: {
      valid: copy,
      absent: none,
      damaged: { files: await damagedFile(copy.files, COPY, damagePages) },
      "of another store": otherCopy,
      unreadable: { files: copy.files },
    },
    logs: {
      complete: scribe.asLog("complete", bytes),
      "with a torn last line": scribe.asLog("with a torn last line", torn),
      "damaged above the database's counter": await edited(
        "damaged above the database's counter",
        (env) => damageLine(env, 3),
      ),
      "damaged between both counters": await edited(
        "damaged between both counters",
        (env) => damageLine(env, 1),
      ),
      "with a damaged header": await edited("with a damaged header", (env) =>
        damageLine(env, 0),
      ),
      "beginning above the database's counter": logAbove,
      "beginning above the copy's counter": logAboveCopy,
      "ending below the database's counter": logBelow,
      "of the time before the copy": logBefore,
      "ending below the copy's counter": logOfOlder,
      "without any entry": logOfNone,
      "without one number": await edited("without one number", (env) =>
        editLog(env, (lines) => lines.toSpliced(3, 1)),
      ),
      "without an entry that the database has": await edited(
        "without an entry that the database has",
        (env) => editLog(env, (lines) => lines.toSpliced(1, 1)),
      ),
      "with a damaged line after a missing one": await edited(
        "with a damaged line after a missing one",
        async (env) => {
          await editLog(env, (lines) => lines.toSpliced(1, 1));
          await damageLine(env, 2);
        },
      ),
      "ending with a damaged line after a missing one": await edited(
        "ending with a damaged line after a missing one",
        async (env) => {
          await editLog(env, (lines) => [lines[0], lines[2], lines[3]]);
          await damageLine(env, 2);
        },
      ),
      "with two exchanged lines": await edited(
        "with two exchanged lines",
        (env) =>
          editLog(env, (lines) => [...lines.slice(0, 3), lines[4], lines[3]]),
      ),
      "of another store": otherLog,
      absent: { files: new Map(), entries: new Map() },
      unreadable: { files: new Map([[LOG, bytes]]), entries: new Map() },
    },
    olderWal,
    writers,
    earlier: aside.files.get(DATABASE)!,
  };
}

const histories = new Map<boolean, Promise<History>>();
/** The bytes are written once and used by every test of this file. */
function historyOf(linked: boolean): Promise<History> {
  let history = histories.get(linked);
  if (!history) {
    history = writeHistory(linked);
    histories.set(linked, history);
  }
  return history;
}

/* ------------------------------------------------------ following a run --- */

/** The files of one opening, with what they stand for. */
interface Scene {
  facts: Facts;
  database: FileSource;
  copy: FileSource;
  log: LogSource;
}

const sceneOf = (
  history: History,
  run: Pick<Run, "database" | "copy" | "log">,
): Scene => ({
  facts: factsOf(run),
  database: history.databases[run.database],
  copy: history.copies[run.copy],
  log: history.logs[run.log],
});

/** The expected state: a base and the entries that are applied to it. */
function stateAfter(scene: Scene, source: Source | undefined): Counting {
  if (!source) return NOTHING;
  const base = source.base === "nothing" ? NOTHING : scene[source.base].state!;
  return source.apply
    .map((number) => scene.log.entries.get(number)!)
    .reduce(changed, base);
}

const EARLIER = `${STORE_FILES.aside}/${DATABASE}`;
const NOTE = new Map([
  ["notes.txt", new TextEncoder().encode("Not a file of the store.")],
]);

/**
 * A folder with the files of a scene, with a file of an earlier recovery under
 * a name that invites a collision, and with somebody else's file. The clock
 * shows a time before every change, so that only the rule of the stamps, and no
 * later time, puts the next one above them.
 */
async function placed(
  scene: Scene,
  earlierFile: Uint8Array,
  foreign: Files,
): Promise<TestEnvironment> {
  const env = await environment();
  await writeFiles(
    env.directory,
    new Map([
      ...scene.database.files,
      ...scene.copy.files,
      ...scene.log.files,
      ...foreign,
      [EARLIER, earlierFile],
    ]),
  );
  env.time = START;
  return env;
}

/** Makes the files unreadable that the run names so. */
async function obstruct(
  env: TestEnvironment,
  run: Run,
  mayLock = true,
): Promise<Obstacle[]> {
  const obstacles: Obstacle[] = [];
  const real =
    mayLock &&
    canMakeUnreadable() &&
    REAL_LOCKS.some(
      ([database, copy, log]) =>
        database === run.database && copy === run.copy && log === run.log,
    );
  const obstructPages = async (file: "database" | "copy") => {
    const path = pathOf(env, file);
    if (real) return lockReading(path);
    const { copies } = await historyOf(run.call.linked);
    const bytes = copies.valid.files.get(COPY)!;
    return refuseReading(path, await realIoError(bytes));
  };
  if (run.database === "unreadable for SQLite")
    obstacles.push(await obstructPages("database"));
  if (run.database === "unreadable for a file call")
    obstacles.push(refuseReading(pathOf(env, "database")));
  if (run.copy === "unreadable") obstacles.push(await obstructPages("copy"));
  if (run.log === "unreadable")
    obstacles.push(refuseReading(pathOf(env, "log")));
  return obstacles;
}

/** The opening is the one the oracle gives, with its offer. */
function assertOutcome(
  opening: StoreOpening,
  expected: Outcome,
  state: Counting,
): void {
  const problem = opening.kind === "choice" ? ` (${opening.problem})` : "";
  const reason = opening.kind === "stopped" ? ` (${opening.reason})` : "";
  const got = `${opening.kind}${problem}${reason}`;
  if (expected.kind === "stopped") {
    assert.equal(got, "stopped (io-error)", "outcome");
    return;
  }
  if (expected.kind === "open") {
    assert.equal(got, "open", "outcome");
    const { recovered } = expectOpen(opening);
    if (expected.rebuilt) assertOffer(recovered, expected.source!, state);
    else assert.isUndefined(recovered, "nothing was rebuilt");
    return;
  }
  assert.equal(got, `choice (${expected.problem})`, "outcome");
  if (opening.kind !== "choice") return;
  if (expected.source) assertOffer(offered(opening), expected.source, state);
  else {
    assert.isUndefined(opening.restorable, "nothing is offered");
    assert.isUndefined(opening.restore, "nothing can be restored");
  }
}

function assertOffer(
  offer: ReturnType<typeof offered> | undefined,
  source: Source,
  state: Counting,
): void {
  // The date fails when a pulled row, the opening or an entry that is not
  // applied gives it.
  assertSame(
    offer,
    {
      date: state.changedAt,
      papers: normalized(state.records).papers?.length ?? 0,
      changes: source.apply.length,
      account: state.account,
      complete: source.complete,
    },
    "the offer",
  );
}

/** What was taken out of use is kept, and what was kept before still is. */
async function assertAside(
  env: TestEnvironment,
  scene: Scene,
  source: Source | undefined,
  earlierFile: Uint8Array,
): Promise<void> {
  const { directory } = env;
  const { facts, database, copy, log } = scene;
  const old = (await filesOf(directory)).get(EARLIER);
  assert.isTrue(
    !!old && sameBytes(old, earlierFile),
    "a file that was set aside earlier is unchanged",
  );
  const main = database.files.get(DATABASE);
  const wal = database.files.get(WAL);
  if (source?.base !== "database") {
    if (main) await assertDisplaced(directory, main, wal);
    else if (wal) await assertKept(directory, wal, "the WAL file");
  }
  const copyBytes = copy.files.get(COPY);
  if (copyBytes && (!source || facts.copy.file !== "valid"))
    await assertKept(directory, copyBytes, "the old copy");
  const logBytes = log.files.get(LOG);
  const base = source && source.base !== "nothing" && facts[source.base];
  if (logBytes && !(base && isComplete(facts.log, base)))
    await assertKept(directory, logBytes, "the old log");
}

/** Opens the scene, checks every property and takes the second steps. */
async function follow(
  run: Pick<Run, "call" | "expected" | "steps">,
  scene: Scene,
  history: History,
  obstacle: (env: TestEnvironment) => Promise<Obstacle[]>,
  startEmpty = false,
): Promise<void> {
  const { expected, steps } = run;
  const source = expected.kind === "stopped" ? undefined : expected.source;
  const chosen = startEmpty ? undefined : source;
  // Starting empty sets every file aside, so nobody else's lie there.
  const asks = expected.kind === "choice";
  const foreign: Files = asks && !chosen ? new Map() : NOTE;
  const env = await placed(scene, history.earlier, foreign);
  const { directory } = env;
  const before = await filesOf(directory);
  const options: OpenOptions = { expectExisting: run.call.expectExisting };
  const obstacles = await obstacle(env);
  /** Lets the test read the files, while the store could not. */
  const seen = async (look: () => Promise<void>) => {
    for (const each of obstacles) each.lift();
    await look();
    for (const each of obstacles) await each.put();
  };
  try {
    let opening = await open(env, options);
    for (const each of obstacles)
      assert.isTrue(each.met(), "the store has met the unreadable file");
    const offer = stateAfter(scene, source);
    const locked = obstacles.some((each) => each.real);
    if (locked && opening.kind === "stopped" && opening.reason === "locked") {
      // The store met the lock as a lock: the contract stops, whatever the
      // other files could give. The combinations without a real lock go on.
      await seen(() => assertUnchanged(directory, before));
      return;
    }
    assertOutcome(opening, expected, offer);
    if (opening.kind === "choice") {
      expectStopped(await open(env, options), "already-open");
      await seen(() => assertUndecided(directory, before));
    } else if (opening.kind === "stopped")
      await seen(() => assertUnchanged(directory, before));
    if (steps.has("repeat") && !startEmpty && opening.kind !== "open") {
      const first = opening;
      if (first.kind === "choice") {
        await cancel(first);
        await seen(() => assertUnchanged(directory, before));
      }
      opening = await open(env, options);
      assertOutcome(opening, expected, offer);
      if (first.kind === "choice" && opening.kind === "choice")
        assertSame(opening.restorable, first.restorable, "the offer again");
    }
    if (opening.kind === "stopped") return;
    if (opening.kind === "choice") {
      const { restorable } = opening;
      const opened = expectOpen(
        await (chosen ? answerOfRestore(opening) : answerOfStartEmpty(opening)),
      );
      // It is set exactly when the database was rebuilt.
      const rebuilt = chosen && chosen.base !== "database";
      assertSame(opened.recovered, rebuilt ? restorable : undefined, "result");
      opening = opened;
    }
    for (const each of obstacles) each.lift();

    const state = chosen ? offer : NOTHING;
    const { store } = expectOpen(opening);
    await assertHeld(store, state);
    await assertAside(env, scene, chosen, history.earlier);
    await assertNothingLeftOver(directory, foreign, "opened");
    const counted = chosen && chosen.base !== "nothing";
    const counter = counted ? state.counter : undefined;
    await assertSound(env, counter);
    // First the loss of the database: a restart would replace the first copy.
    const last = await assertLasts(env, store, history.writers);
    if (steps.has("restart")) {
      await assertSound(env);
      const again = await openStore(env, { expectExisting: true });
      assertSame(await stateOf(again), last, "after a restart");
      await again.close();
    }
  } finally {
    for (const each of obstacles) each.end();
  }
}

/** Runs all and reports every failure with the name of its combination. */
async function collect<T>(
  cases: T[],
  name: (each: T) => string,
  action: (each: T) => Promise<void>,
): Promise<void> {
  const failures: string[] = [];
  for (const each of cases)
    try {
      await action(each);
    } catch (error) {
      failures.push(`${name(each)} ${String(error)}`);
    }
  if (failures.length)
    throw new Error(
      `${failures.length} of ${cases.length} failed:\n${failures.join("\n")}`,
    );
}

async function followRun(run: Run): Promise<void> {
  const history = await historyOf(run.call.linked);
  const scene = sceneOf(history, run);
  await follow(run, scene, history, (env) => obstruct(env, run));
  // A real lock may stop the store, so an empty start never meets one.
  if (run.steps.has("empty"))
    await follow(run, scene, history, (env) => obstruct(env, run, false), true);
}

/* ------------------------------------------------- during an opening --- */

/** A database that is replaced by the copy and the log while it is linked. */
const REPLACED: DatabaseName[] = [
  "malformed",
  "without a store ID",
  "older",
  "of another store",
  "absent",
  "absent beside a WAL file",
];
const ALL_STEPS = [...RECOVERY_STEPS, ...COPY_STEPS];
/** An ordinary opening, a recovery by itself and one that the user chooses. */
const OPENINGS: {
  database: DatabaseName;
  linked: boolean;
  steps: StoreStep[];
}[] = [
  { database: "current", linked: true, steps: COPY_STEPS },
  { database: "malformed", linked: true, steps: ALL_STEPS },
  { database: "malformed", linked: false, steps: ALL_STEPS },
];

/** The database after a file of it was moved, beside what can remain. */
const REMAINS: [copy: CopyName, log: LogName][] = [
  ["valid", "complete"],
  ["valid", "absent"],
  ["absent", "complete"],
  ["absent", "absent"],
];

/**
 * Temporary files that two killed openings left: a finished copy, with a WAL
 * file beside it, and a rebuilt database that was not put in its place.
 */
async function filesOfKills(
  history: History,
): Promise<{ files: Files; copy: string }> {
  const shotsOf = async (database: DatabaseName) => {
    const scene = sceneOf(history, {
      database,
      copy: "valid",
      log: "complete",
    });
    const env = await placed(scene, history.earlier, NOTE);
    const { shots, result } = await killsDuring(env, async () =>
      expectOpen(await open(env)),
    );
    await result.store.close();
    return shots;
  };
  const { env, copy } = await leftCopy(await shotsOf("current"), NOTE);
  const { directory } = await copyWithWalBeside(env, copy);
  const recovering = (await shotsOf("malformed")).find(
    ({ step }) => step === "before-set-aside",
  )!;
  const rebuilt = await temporaryFiles(recovering.env.directory, NOTE);
  assert.isAbove(rebuilt.size, 0, "a rebuilt database has a temporary name");
  const copied = await temporaryFiles(directory, NOTE);
  return { files: new Map([...rebuilt, ...copied]), copy };
}

async function assertInherited(
  env: TestEnvironment,
  files: Files,
  when: string,
): Promise<void> {
  const found = await filesOf(env.directory);
  for (const [name, bytes] of files) {
    const now = found.get(name);
    assert.isTrue(!!now && sameBytes(now, bytes), `${name} is there ${when}`);
  }
}

/** The database lies in the folder itself or is set aside, as a whole. */
async function assertSomewhere(
  directory: string,
  scene: Scene,
  when: string,
): Promise<void> {
  for (const [name, bytes] of scene.database.files)
    await assertKept(directory, bytes, `${name} ${when}`, false);
}

describe("tracker store gate", function () {
  this.timeout(300_000);

  afterEach(cleanUp);

  describe("the enumeration", function () {
    it("has every combination of the full product, as a run, as excluded with its reason, or as one that another call does not change", function () {
      const calls = 1 + OTHER_CALLS.length;
      assert.equal(
        RUNS.length + ALIKE + EXCLUDED.length * calls,
        DATABASE_NAMES.length * COPY_NAMES.length * LOG_NAMES.length * calls,
      );
      assert.equal(new Set(RUNS.map(nameOf)).size, RUNS.length);
      for (const [, copy, log] of REAL_LOCKS)
        assert.isUndefined(excluded(copy, log), "a real lock has a run");
    });

    it("takes every second step with every pair of database and copy and with every log that can have it", function () {
      for (const step of SECOND_STEPS)
        for (const place of [pairOf, logOf]) {
          const met = (runs: Run[]) => [
            ...new Set(runs.map((run) => place(step, run))),
          ];
          assert.sameMembers(
            met(RUNS.filter((run) => run.steps.has(step))),
            met(RUNS.filter((run) => applies(step, run.expected))),
            step,
          );
        }
    });

    it("uses sources that differ in what they hold", async function () {
      for (const linked of [true, false]) {
        const history = await historyOf(linked);
        const { databases, copies } = history;
        const copied = copies.valid.state!;
        for (const name of ["current", "older", "empty"] as const) {
          const { records } = databases[name].state!;
          assert.equal(
            sameRecords(added(records, copied.records), records),
            name === "current",
            `whether the database ${name} has every record of the copy`,
          );
        }
        for (const [files, name] of [
          [databases.malformed.files, DATABASE],
          [copies.damaged.files, COPY],
        ] as const) {
          const bytes = files.get(name)!;
          const answer = await integrityOf(new Map([[DATABASE, bytes]])).catch(
            (error: unknown) => [String(error)],
          );
          assert.notDeepEqual(answer, ["ok"], `SQLite finds ${name} damaged`);
        }
        // W1 is unread in the copy and read in the older and current ones.
        const unread = (state: Counting) =>
          viewsByDefinition(state.records).get(PAPER_A)!.summary.unreadCount;
        assert.equal(unread(databases.older.state!), 2);
        assert.equal(unread(copied), 3);
        assert.equal(unread(databases.current.state!), 2);
        if (!linked) continue;
        const ids = ({ waiting }: Held) =>
          waiting.map((entry) => entry.operationId);
        const [acknowledged] = ids(copied);
        assert.notInclude(ids(databases.current.state!), acknowledged);
        assert.notEqual(databases.current.state!.cursor, copied.cursor);
      }
    });
  });

  describe("every state of database, copy and log", function () {
    for (const { name, runs } of GROUPS)
      it(`${name}: every log gives the outcome of the contract and loses nothing silently`, async function () {
        await collect(runs, nameOf, followRun);
      });

    it("a database without the WAL file it had gets its last change from the log", async function () {
      const facts: DatabaseFacts = {
        file: "valid",
        store: "own",
        counter: WRITTEN_BACK,
      };
      const logs: LogName[] = [
        "complete",
        "damaged above the database's counter",
        "without an entry that the database has",
        "with a damaged line after a missing one",
        "absent",
      ];
      const cases = (["valid", "absent", "damaged"] as const).flatMap((copy) =>
        logs.flatMap((log) =>
          [true, false].map((linked) => ({ copy, log, linked })),
        ),
      );
      await collect(
        cases,
        (each) => JSON.stringify(each),
        async ({ copy, log, linked }) => {
          const history = await historyOf(linked);
          const scene: Scene = {
            ...sceneOf(history, { database: "current", copy, log }),
            facts: { database: facts, copy: COPIES[copy], log: LOGS[log] },
            database: history.writtenBack,
          };
          const call = { linked, expectExisting: true };
          const expected = oracle(scene.facts, call);
          const steps = new Set<SecondStep>();
          await follow(
            { call, expected, steps },
            scene,
            history,
            async () => [],
          );
        },
      );
    });

    it("a damaged database whose WAL file is gone already, as while an empty start moves the files one by one, is judged by what is left", async function () {
      await collect(
        REMAINS.flatMap(([copy, log]) =>
          [true, false].map((linked) => ({ copy, log, linked })),
        ),
        (each) => JSON.stringify(each),
        async ({ copy, log, linked }) => {
          const history = await historyOf(linked);
          const scene = sceneOf(history, { database: "malformed", copy, log });
          const main = scene.database.files.get(DATABASE)!;
          scene.database = { files: new Map([[DATABASE, main]]) };
          const call = { linked, expectExisting: true };
          const expected = oracle(scene.facts, call);
          const steps = new Set<SecondStep>(["repeat"]);
          await follow(
            { call, expected, steps },
            scene,
            history,
            async () => [],
          );
        },
      );
    });

    it("a database beside a WAL file of an earlier time or of another store loses none of its own logged changes", async function () {
      const history = await historyOf(true);
      const other = await environment();
      const strange = await openStore(other);
      await strange.setAccount(OTHER_ACCOUNT);
      await findAlerts(strange, other, PAPER_B, ["W70"]);
      const foreignWal = (await filesOf(other.directory)).get(WAL)!;
      await strange.close();

      const scene = sceneOf(history, {
        database: "current",
        copy: "valid",
        log: "complete",
      });
      const main = scene.database.files.get(DATABASE)!;
      // What SQLite makes of the two files is its own matter. Whatever it is,
      // the copy and the log hold every logged change of this store.
      const least = stateAfter(scene, {
        base: "copy",
        apply: [6, 7, 8, 9],
        complete: true,
      });
      await collect(
        [
          { name: "of an earlier time", wal: history.olderWal },
          { name: "of another store", wal: foreignWal },
        ],
        ({ name }) => `${name}:`,
        async ({ wal }) => {
          assert.isAbove(wal.length, 0, "the WAL file has content");
          const database: Files = new Map([
            [DATABASE, main],
            [WAL, wal],
          ]);
          const env = await placed(
            { ...scene, database: { files: database } },
            history.earlier,
            NOTE,
          );
          const opening = await open(env, { expectExisting: true });
          const { store } =
            opening.kind === "choice"
              ? await restore(opening)
              : expectOpen(opening);
          const state = await stateOf(store);
          const { records } = state;
          assertSame(
            added(records, least.records),
            records,
            "nothing of the copy and the log is missing",
          );
          assertSame(state.account, ACCOUNT, "account");
          assert.include(["cursor-1", "cursor-2"], state.cursor);
          if (state.cursor === "cursor-2")
            assert.include(
              records.relationships!.map((row) => row.work),
              "W11",
              "no pulled row below the cursor is missing",
            );
          const strangers = records.relationships!.filter(
            (row) => row.work === "W70",
          );
          assert.isEmpty(strangers, "nothing of another store appears");
          // The first one reached the server; the main file may know that.
          assert.includeMembers(
            state.operationIds,
            least.waiting.slice(1).map((entry) => entry.operationId),
          );
          assert.equal(
            new Set(state.operationIds).size,
            state.operationIds.length,
          );
          await assertSound(env);
          await assertLasts(env, store, history.writers);
        },
      );
    });
  });

  describe("during an opening", function () {
    for (const { database, linked, steps } of OPENINGS)
      it(`temporary files that a kill left stay untouched until the new log has begun, also when the opening fails (database ${database}, ${linked ? "linked" : "unlinked"})`, async function () {
        const history = await historyOf(linked);
        const { files, copy } = await filesOfKills(await historyOf(true));
        const scene = sceneOf(history, {
          database,
          copy: "valid",
          log: "complete",
        });
        const start = async () => {
          const env = await placed(scene, history.earlier, NOTE);
          await writeFiles(env.directory, files);
          return env;
        };
        const openIt = async (env: TestEnvironment) => {
          const opening = await open(env);
          if (opening.kind === "choice") await restore(opening);
          else expectOpen(opening);
        };
        /** The copy is set aside with its WAL file and the rest is gone. */
        const assertTidy = async ({ directory }: TestEnvironment) => {
          const wal = files.get(`${copy}-wal`)!;
          await assertDisplaced(directory, files.get(copy)!, wal);
          await assertNothingLeftOver(directory, NOTE, "opened");
        };
        const env = await start();
        const seen = await watched(
          env,
          () => assertInherited(env, files, `at ${env.steps.at(-1)}`),
          () => openIt(env),
        );
        assert.includeMembers([...seen.keys()], steps);
        await assertTidy(env);

        const failures = Object.values(FAILURES);
        await collect(
          [...steps.entries()],
          ([, step]) => `failed at ${step}:`,
          async ([index, step]) => {
            const failing = await start();
            failAt(failing, step, await failures[index % failures.length]());
            const error = await assertRejects(() => openIt(failing));
            assert.equal((error as Error).name, "StoreStoppedError");
            await assertInherited(failing, files, "after the failure");
            // Its own files are gone: nothing is left but the inherited ones.
            await assertNothingLeftOver(
              failing.directory,
              new Map([...NOTE, ...files]),
              "after the failure",
            );
            await openIt(failing);
            await assertTidy(failing);
          },
        );
      });

    for (const database of [...REPLACED, "current"] as const)
      it(`database ${database}: a kill at any step of its opening loses nothing, and the next opening ends it`, async function () {
        const history = await historyOf(true);
        const scene = sceneOf(history, {
          database,
          copy: "valid",
          log: "complete",
        });
        const expected = oracle(scene.facts, PLUGIN_CALL);
        assert.equal(expected.kind, "open");
        const source = expected.kind === "open" ? expected.source! : undefined;
        const replaced = source?.base === "copy";
        assert.equal(replaced, database !== "current");
        const state = stateAfter(scene, source);
        const env = await placed(scene, history.earlier, NOTE);
        const { shots, result } = await killsDuring(env, async () =>
          expectOpen(await open(env)),
        );
        await result.store.close();
        assert.includeMembers(stepsOf(shots), COPY_STEPS);
        if (replaced && scene.database.files.has(DATABASE))
          assert.includeMembers(stepsOf(shots), RECOVERY_STEPS);
        await collect(
          shots,
          ({ step }) => `killed at ${step}:`,
          async ({ step, env: killed }) => {
            if (replaced)
              await assertSomewhere(killed.directory, scene, `at ${step}`);
            const opening = await open(killed, { expectExisting: true });
            const { store } = expectOpen(opening);
            await assertHeld(store, state);
            await assertAside(killed, scene, source, history.earlier);
            await assertNothingLeftOver(killed.directory, NOTE, step);
            await assertSound(killed, state.counter);
            await assertLasts(killed, store, history.writers);
          },
        );
      });

    for (const database of ["malformed", "older"] as const)
      it(`database ${database}: a failure at any step of its recovery loses nothing, and the next opening ends it`, async function () {
        const history = await historyOf(true);
        const scene = sceneOf(history, {
          database,
          copy: "valid",
          log: "complete",
        });
        const source: Source = {
          base: "copy",
          apply: [6, 7, 8, 9],
          complete: true,
        };
        const state = stateAfter(scene, source);
        const failures = Object.values(FAILURES);
        await collect(
          [...ALL_STEPS.entries()],
          ([, step]) => `failed at ${step}:`,
          async ([index, step]) => {
            const env = await placed(scene, history.earlier, NOTE);
            failAt(env, step, await failures[index % failures.length]());
            const error = await assertRejects(() => open(env));
            assert.equal((error as Error).name, "StoreStoppedError");
            await assertSomewhere(env.directory, scene, `after ${step}`);
            await assertNothingLeftOver(env.directory, NOTE, step);
            const { store } = expectOpen(
              await open(env, { expectExisting: true }),
            );
            await assertHeld(store, state);
            await assertAside(env, scene, source, history.earlier);
            await assertSound(env, state.counter);
            await assertLasts(env, store, history.writers);
          },
        );
      });
  });

  describe("changes of the account and moves in the log", function () {
    /** A linked or unlinked store with one logged mark after its copy. */
    async function prepared(account: StoreAccount | null) {
      const env = await environment();
      let store = await openStore(env);
      if (account) await store.setAccount(account);
      await findAlerts(store, env, PAPER_A, ["W1", "W2"]);
      await findAlerts(store, env, LOCAL_PAPER, ["W1", "W3"]);
      if (account) await store.apply({}, "cursor-1");
      await store.close();
      store = await openStore(env);
      await store.mark({ paper: PAPER_A, work: "W2", read: true });
      env.time += MINUTE;
      return { env, store };
    }
    for (const [name, from, to] of [
      ["linking", null, ACCOUNT],
      ["leaving", ACCOUNT, null],
      ["changing", ACCOUNT, OTHER_ACCOUNT],
    ] as const)
      it(`${name} an account: it counts from its log entry on, and what waits keeps the logged ID`, async function () {
        const { env, store } = await prepared(from);
        const { shots } = await killsDuring(env, () => store.setAccount(to));
        const after = await stateOf(store);
        await store.close();
        const kills = shots.filter(({ step }) =>
          ["before-commit", "after-commit"].includes(step),
        );
        assert.lengthOf(kills, 2);
        await collect(
          kills.flatMap(({ step, env: killed }) =>
            (["left", "malformed", "absent"] as const).map((database) => ({
              step,
              killed,
              database,
            })),
          ),
          ({ step, database }) => `killed at ${step}, database ${database}:`,
          async ({ killed, database }) => {
            const left = await copyOf(killed);
            const path = pathOf(left, "database");
            if (database === "malformed") await damagePages(path);
            if (database === "absent") await IOUtils.remove(path);
            if (database !== "left")
              await IOUtils.remove(walOf(left), { ignoreAbsent: true });
            const entry = (await readLog(left)).entries.at(-1)!;
            assert.deepEqual(entry.account, to, "the last entry of the log");

            const opening = await open(left, { expectExisting: true });
            // Only a linked account lets a recovery run by itself.
            const opened =
              database === "left" || to
                ? expectOpen(opening)
                : await restore(
                    expectChoice(
                      opening,
                      database === "absent" ? "missing" : "damaged",
                    ),
                  );
            if (database === "left") assert.isUndefined(opened.recovered);
            else assert.isTrue(opened.recovered?.complete);
            const state = await stateOf(opened.store);
            assertSame(state.account, to, "account");
            assert.isNull(state.cursor, "no cursor of an earlier account");
            assertSame(state.records, after.records, "records");
            if (to) {
              const whole = [{ operationId: entry.operationId, whole: true }];
              assertSame(after.outbox, whole, "the logged operation waits");
              assertSame(state.outbox, whole, "and waits after the recovery");
            } else assert.isEmpty(state.outbox, "nothing waits");
            await assertSound(left);
            await assertLasts(left, opened.store);
          },
        );
      });

    it("an ordinary restart does not leave and link an account again that the database has changed already", async function () {
      const { env, store } = await prepared(ACCOUNT);
      await store.setAccount(null);
      env.time += MINUTE;
      await store.setAccount(OTHER_ACCOUNT);
      const pending = await pendingOf(store);
      await store.acknowledge(pending.map((entry) => entry.operationId));
      env.time += MINUTE;
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      await store.apply({}, "cursor-2");
      const state = await stateOf(store);
      assert.lengthOf(state.outbox, 1, "one mark waits");
      const { entries } = await readLog(env);
      assertSame(
        entries.map((entry) => entry.account ?? null).slice(0, 2),
        [null, OTHER_ACCOUNT],
        "the log leaves one account and links another",
      );
      assert.isNull(entries[0].account);
      const running = await copyOf(env);
      await store.close();
      for (const from of [env, running]) {
        const { shots, result } = await killsDuring(from, () =>
          openStore(from, { expectExisting: true }),
        );
        await collect(
          shots,
          ({ step }) => `killed at ${step}:`,
          async ({ env: killed }) => {
            const again = await openStore(killed, { expectExisting: true });
            assertSame(await stateOf(again), state, "state");
            await again.close();
          },
        );
        assertSame(await stateOf(result), state, "state");
        await assertSound(from);
        await result.close();
      }
    });

    const isLocal = (batch: RecordBatch): boolean =>
      JSON.stringify(batch).includes(LOCAL_LIBRARY);

    it("no row comes back under its old path when the entry of a move is damaged after the new copy was placed", async function () {
      const { env, store } = await prepared(ACCOUNT);
      const { shots } = await killsDuring(env, () =>
        store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
      );
      const moved = await stateOf(store);
      assert.isFalse(isLocal(moved.records));
      await store.close();
      const shot = shots.find(({ step }) => step === "before-new-log")!;
      const { entries } = await readLog(shot.env);
      assert.isDefined(entries.at(-1)!.move);
      await damageLine(shot.env, entries.length);
      for (const database of ["left", "malformed", "absent"]) {
        const left = await copyOf(shot.env);
        const path = pathOf(left, "database");
        if (database === "malformed") await damagePages(path);
        if (database === "absent") await IOUtils.remove(path);
        if (database !== "left")
          await IOUtils.remove(walOf(left), { ignoreAbsent: true });
        const opened = expectOpen(await open(left, { expectExisting: true }));
        assert.equal(!!opened.recovered, database !== "left", database);
        assertSame(await stateOf(opened.store), moved, database);
        await assertSound(left);
        await opened.store.close();
      }
    });

    for (const account of [ACCOUNT, null])
      it(`a committed move of a path that only the log knows makes no database older, ${account ? "with" : "without"} an account`, async function () {
        const { env, store } = await prepared(account);
        const key = "JJJJ9999";
        const paper = `${LOCAL_LIBRARY}/items/${key}`;
        await findAlerts(store, env, paper, ["W1", "W8"]);
        assert.isTrue(await store.mark({ paper, work: "W8", read: true }));
        env.time += MINUTE;
        const { shots } = await killsDuring(env, () =>
          store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
        );
        const moved = await stateOf(store);
        assert.isFalse(isLocal(moved.records));
        const summary = await store.paper(`users/7/items/${key}`);
        assert.include(summary, { knownCount: 2, unreadCount: 1 });
        await store.close();
        for (const step of ["after-commit", "before-copy"] as const) {
          const { env: left } = shots.find((shot) => shot.step === step)!;
          const copy = (await filesOf(left.directory)).get(COPY)!;
          const copied = JSON.stringify(
            await contentOf(new Map([[DATABASE, copy]])),
          );
          assert.include(copied, LOCAL_PAPER.split("/").at(-1)!);
          assert.notInclude(copied, key, "the copy does not know the paper");
          const { entries } = await readLog(left);
          assert.include(JSON.stringify(entries), paper, "the log does");
          assert.isDefined(entries.at(-1)!.move);

          // Nothing is rebuilt, and nothing is set aside.
          const again = await openStore(left, { expectExisting: true });
          assertSame(await stateOf(again), moved, step);
          assert.isEmpty([...(await asideOf(left.directory)).keys()], step);
          await assertSound(left);
          await assertLasts(left, again);
        }
      });

    it("a committed move whose entry is damaged before the new copy exists stays in the database, and the damaged log is kept", async function () {
      const { env, store } = await prepared(ACCOUNT);
      const { shots } = await killsDuring(env, () =>
        store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
      );
      const moved = await stateOf(store);
      await store.close();
      for (const step of ["after-commit", "before-copy"] as const) {
        const { env: left } = shots.find((shot) => shot.step === step)!;
        const { entries } = await readLog(left);
        assert.isDefined(entries.at(-1)!.move);
        await damageLine(left, entries.length);
        const damaged = (await filesOf(left.directory)).get(LOG)!;
        const opened = expectOpen(await open(left, { expectExisting: true }));
        assert.isUndefined(opened.recovered, "nothing was rebuilt");
        assertSame(await stateOf(opened.store), moved, step);
        await assertKept(left.directory, damaged, "the damaged log");
        await assertSound(left);
        await opened.store.close();
      }
    });
  });

  it("does not depend on the kind of damage: other kinds of a database and a copy give the same outcome", async function () {
    const history = await historyOf(true);
    const scenes = Object.entries(DATABASE_DAMAGE).flatMap(([kind, damage]) =>
      (["database", "copy"] as const).map((file) => ({ kind, damage, file })),
    );
    await collect(
      scenes,
      ({ kind, file }) => `${kind} in the ${file}:`,
      async ({ damage, file }) => {
        const scene = sceneOf(history, {
          database: file === "database" ? "malformed" : "current",
          copy: file === "copy" ? "damaged" : "valid",
          log: "complete",
        });
        const sound = {
          database: history.writtenBack.files,
          copy: history.copies.valid.files,
        }[file];
        const name = file === "database" ? DATABASE : COPY;
        const files = await damagedFile(sound, name, damage);
        scene[file] = { files: new Map([[name, files.get(name)!]]) };
        const expected = oracle(scene.facts, PLUGIN_CALL);
        const steps = new Set<SecondStep>();
        await follow(
          { call: PLUGIN_CALL, expected, steps },
          scene,
          history,
          async () => [],
        );
      },
    );
  });
});
