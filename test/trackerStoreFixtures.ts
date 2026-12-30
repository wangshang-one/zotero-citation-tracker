/**
 * Shared helpers of the tracker store tests. They know the contract of
 * `src/modules/trackerStore/contract.ts` and nothing about the code behind it:
 * of the files on disk they use the names, the log's line format, `PRAGMA
 * user_version` and the rows `store` and `counter` of the table `meta`.
 */
import { assert } from "chai";
import { sha256Hex } from "../src/modules/syncHash";
import { sortedJson } from "../src/modules/syncPrimitives";
import {
  STORE_FILES,
  type CheckResult,
  type CitationView,
  type LogEntry,
  type LogHeader,
  type ObjectPath,
  type OpenOptions,
  type OutboxEntry,
  type PaperSummary,
  type RecordBatch,
  type RecordPage,
  type Restorable,
  type Stamp,
  type StoreAccount,
  type StoreEnvironment,
  type StoreOpening,
  type StoreStep,
  type TrackerStore,
  type WorkFacts,
  type WorkId,
} from "../src/modules/trackerStore/contract";
import { mergeRecords } from "../src/modules/trackerStore/mergeRecords";
import { openTrackerStore } from "../src/modules/trackerStore/openTrackerStore";
import { areVersions } from "../src/modules/trackerStore/workVersions";

export const MINUTE = 60_000;
export const START = Date.parse("2026-12-20T12:00:00.000Z");

export const PAPER_A = "users/7/items/AAAA1111";
export const PAPER_B = "users/7/items/BBBB2222";
export const COLLECTION_A = "users/7/collections/CCCC3333";
export const COLLECTION_B = "users/7/collections/DDDD4444";
export const LOCAL_LIBRARY = "users/local/ab12CD34";
export const LOCAL_PAPER = `${LOCAL_LIBRARY}/items/EEEE5555`;
export const LOCAL_COLLECTION = `${LOCAL_LIBRARY}/collections/FFFF6666`;

const SEEDS: Record<ObjectPath, WorkId> = {
  [PAPER_A]: "W9001",
  [PAPER_B]: "W9002",
  [LOCAL_PAPER]: "W9003",
  [`${LOCAL_LIBRARY}/items/JJJJ9999`]: "W9004",
};

export const ACCOUNT: StoreAccount = {
  id: "a0000000-0000-4000-8000-000000000001",
  documentId: "d0000000-0000-4000-8000-000000000001",
};
export const OTHER_ACCOUNT: StoreAccount = {
  id: "a0000000-0000-4000-8000-000000000002",
  documentId: "d0000000-0000-4000-8000-000000000002",
};

/** Writers of foreign rows, below and above every random one in most cases. */
export const LOW_WRITER = "00000000-0000-4000-8000-000000000001";
export const HIGH_WRITER = "ffffffff-ffff-4fff-bfff-ffffffffffff";
/** Of the mark that the program sets for a work in the library: below every stamp of
 * the user. Written out here, because the rows of all computers and of the server
 * have it: the contract's constant may never become another one. */
export const AUTOMATIC: Stamp = {
  sequence: 1,
  writer: "00000000-0000-1000-8000-000000000000",
};
export const SAVED = { value: true, stamp: AUTOMATIC };

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const iso = (time: number): string => new Date(time).toISOString();

/** A small seeded generator (mulberry32), so that a failure can be repeated. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const idRandom = seededRandom(20261220);

function randomId(): string {
  const digits = Array.from({ length: 32 }, () =>
    Math.floor(idRandom() * 16).toString(16),
  );
  digits[12] = "4";
  digits[16] = "89ab"[Math.floor(idRandom() * 4)];
  const text = digits.join("");
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    text.slice(12, 16),
    text.slice(16, 20),
    text.slice(20),
  ].join("-");
}

/* ---------------------------------------------------------------- data --- */

/** A title, author and source that satisfy the version rule with each other. Both
 * are of a year to come: some cases find them at the time of the real clock, and a
 * work that is old when it is found would not remind. */
export const PREPRINT: WorkFacts = {
  title: "Broadband squeezed light in silicon nitride waveguides",
  firstAuthor: "Jane Smith",
  publicationDate: "2096-03-01",
  sourceId: "S101",
  sourceName: "arXiv",
  doi: null,
};
export const JOURNAL: WorkFacts = {
  ...PREPRINT,
  publicationDate: "2096-12-01",
  sourceId: "S102",
  sourceName: "Optica",
  doi: "10.1000/journal",
};
/**
 * One work in 2096, 2098 and 2100, never old. Only neighbours are versions of
 * each other: the first and the last one are more than three years apart.
 */
export const CHAIN: [first: WorkFacts, middle: WorkFacts, last: WorkFacts] = [
  { ...PREPRINT, publicationDate: "2096-06-01" },
  { ...JOURNAL, publicationDate: "2098-06-01" },
  {
    ...JOURNAL,
    publicationDate: "2100-06-01",
    sourceId: "S103",
    sourceName: "Physical Review A",
  },
];
/** The journal paper after a correction that makes it another work. */
export const UNRELATED: WorkFacts = {
  ...JOURNAL,
  title: "Thermal noise of mechanical oscillators at low temperature",
};

export function check(
  env: TestEnvironment,
  paper: ObjectPath,
  works: (WorkId | { id: WorkId; facts: WorkFacts })[],
  changes: Partial<CheckResult> = {},
): CheckResult {
  return {
    paper,
    seed: SEEDS[paper],
    at: iso(env.time),
    totalCount: works.length,
    complete: true,
    works: works.map((work) =>
      typeof work === "string" ? { id: work } : work,
    ),
    ...changes,
  };
}

/** A paper whose monitoring began without citations and then found `works`. */
export async function findAlerts(
  store: TrackerStore,
  env: TestEnvironment,
  paper: ObjectPath,
  works: (WorkId | { id: WorkId; facts: WorkFacts })[],
): Promise<void> {
  await store.recordCheck(check(env, paper, []));
  env.time += MINUTE;
  await store.recordCheck(check(env, paper, works));
  env.time += MINUTE;
}

function sortedRows<T>(
  rows: T[] | undefined,
  key: (row: T) => string,
): T[] | undefined {
  if (!rows?.length) return undefined;
  return [...rows].sort((first, second) =>
    key(first) < key(second) ? -1 : key(first) > key(second) ? 1 : 0,
  );
}

/**
 * One form for every comparison: rows and keys sorted, absent values and empty
 * lists left out, and no rows that hold nothing but their own key.
 */
export function normalized(batch: RecordBatch): RecordBatch {
  return JSON.parse(
    JSON.stringify(
      sortedJson({
        collections: sortedRows(batch.collections, (row) => row.path),
        papers: sortedRows(
          batch.papers?.filter((row) =>
            Object.entries(row).some(
              ([key, value]) => key !== "path" && value !== undefined,
            ),
          ),
          (row) => row.path,
        ),
        relationships: sortedRows(
          batch.relationships,
          (row) => `${row.paper} ${row.work}`,
        ),
        works: sortedRows(
          batch.works?.filter((row) => row.mark || row.facts),
          (row) => row.id,
        ),
      }),
    ),
  );
}

export async function recordsOf(store: TrackerStore): Promise<RecordBatch> {
  return normalized(await store.records());
}

export function mergedBatches(batches: RecordBatch[]): RecordBatch {
  return normalized(
    batches.reduce<RecordBatch>(
      (all, batch) => mergeRecords(all, batch) as RecordBatch,
      {},
    ),
  );
}

/**
 * Rows of a library without a Zotero account never wait. A work has no path, so
 * its mark always waits.
 */
export function pushable(batch: RecordBatch): RecordBatch {
  const moved = (path: string) => !path.startsWith("users/local/");
  return normalized({
    ...batch,
    collections: batch.collections?.filter((row) => moved(row.path)),
    papers: batch.papers?.filter((row) => moved(row.path)),
    relationships: batch.relationships?.filter((row) => moved(row.paper)),
  });
}

/** All pages of the store, each read after the one before it. */
export async function pagesOf(
  store: TrackerStore,
  limit: number,
): Promise<RecordPage[]> {
  const pages: RecordPage[] = [];
  let after: string | null = null;
  do {
    assert.isBelow(pages.length, 1000, "the pages come to an end");
    const page: RecordPage = await store.page(after, limit);
    pages.push(page);
    after = page.next;
  } while (after !== null);
  return pages;
}

/** Whoever gets a batch with relationships knows the seeds of their papers from it. */
export function assertBound(batch: RecordBatch, label: string): void {
  const papers = (batch.papers ?? []).map((row) => row.path);
  assert.equal(new Set(papers).size, papers.length, `${label}: a paper once`);
  const bound = new Set(
    batch.papers?.filter((row) => row.seed).map((row) => row.path),
  );
  assert.deepEqual(
    [...new Set(batch.relationships?.map((row) => row.paper))].filter(
      (paper) => !bound.has(paper),
    ),
    [],
    `${label}: papers with relationships and without their seed`,
  );
}

export function pendingOf(store: TrackerStore): Promise<OutboxEntry[]> {
  return store.outbox(100_000);
}

/** Links the account; the server has the state, so that nothing waits. */
export async function linkAcknowledged(
  store: TrackerStore,
  account = ACCOUNT,
): Promise<void> {
  await store.setAccount(account);
  const pending = await pendingOf(store);
  await store.acknowledge(pending.map((entry) => entry.operationId));
}

/** All a caller can see, in a form that two stores can be compared by. */
export async function stateOf(store: TrackerStore) {
  const pending = await pendingOf(store);
  const records = await recordsOf(store);
  return {
    records,
    account: await store.account(),
    cursor: await store.cursor(),
    /** An entry `whole` stands for every row that may be pushed. */
    pending: mergedBatches(
      pending.map((entry) => (entry.whole ? pushable(records) : entry.batch)),
    ),
    operationIds: pending.map((entry) => entry.operationId),
    /** Each pending entry by itself, so that none can lose or swap its rows. */
    outbox: pending.map(normalizedEntry),
  };
}
export type StoreState = Awaited<ReturnType<typeof stateOf>>;

/** An outbox entry in the form of every comparison. */
export function normalizedEntry(entry: OutboxEntry): OutboxEntry {
  const { operationId } = entry;
  // As it is, so that a row beside `whole` shows.
  if (entry.whole) return { ...entry };
  return { operationId, batch: normalized(entry.batch) };
}

/** The rows of a batch by their kind and key. */
function rowsByKey(batch: RecordBatch): Map<string, Record<string, unknown>> {
  const { collections, papers, relationships, works } = normalized(batch);
  return new Map<string, Record<string, unknown>>([
    ...(collections ?? []).map((row) => [row.path, { ...row }] as const),
    ...(papers ?? []).map((row) => [row.path, { ...row }] as const),
    ...(relationships ?? []).map(
      (row) => [`${row.paper} ${row.work}`, { ...row }] as const,
    ),
    ...(works ?? []).map((row) => [row.id, { ...row }] as const),
  ]);
}

/**
 * The entries, none of them `whole`, carry every value of `records` under its own stamp and no other
 * value. It says nothing about how the rows are divided among the entries, and
 * it does not use the merge of the store.
 */
export function assertPushesAll(
  entries: OutboxEntry[],
  records: RecordBatch,
): void {
  const ids = entries.map((entry) => entry.operationId);
  assert.equal(new Set(ids).size, ids.length, "an operation ID of its own");
  for (const id of ids) assert.match(id, UUID);
  const expected = rowsByKey(records);
  const pushed = new Map<string, Record<string, unknown>>();
  for (const entry of entries)
    for (const [key, row] of rowsByKey(entry.batch!)) {
      for (const [field, value] of Object.entries(row))
        assert.deepEqual(value, expected.get(key)?.[field], `${key}: ${field}`);
      pushed.set(key, { ...pushed.get(key), ...row });
    }
  assert.deepEqual(
    Object.fromEntries(pushed),
    Object.fromEntries(expected),
    "the whole state is pushed",
  );
}

/** Every stamp in a batch, as text. */
export function stampsIn(batch: RecordBatch): string[] {
  const stamps: (Stamp | undefined)[] = [
    ...(batch.collections ?? []).map((row) => row.monitored.stamp),
    ...(batch.papers ?? []).flatMap((row) => [
      row.monitored?.stamp,
      row.lastCheck?.stamp,
      row.coverage?.stamp,
    ]),
    ...(batch.works ?? []).flatMap((row) => [
      row.mark?.stamp,
      row.facts?.stamp,
    ]),
  ];
  return [
    ...new Set(
      stamps.flatMap((stamp) =>
        stamp ? [`${stamp.sequence} ${stamp.writer}`] : [],
      ),
    ),
  ];
}

/* -------------------------------------------------------------- counts --- */

function isNewer(first: Stamp, second: Stamp): boolean {
  return (
    first.sequence > second.sequence ||
    (first.sequence === second.sequence && first.writer > second.writer)
  );
}

const DAY = 86_400_000;

/**
 * Published more than one calendar year before it was first seen, in days of UTC. From
 * the words of the rule and with the calendar of `Date`, not the one of SQLite.
 */
export function isOld(
  publicationDate: string | null | undefined,
  firstSeen: string,
): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(publicationDate ?? "");
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return false;
  // OpenAlex writes 1 January when it knows the year only.
  const yearAlone = month === 1 && day === 1;
  // 29 February has its anniversary on 1 March, as `Date` counts on.
  const anniversary = yearAlone
    ? Date.UTC(year + 1, 11, 31)
    : Date.UTC(year + 1, month - 1, day);
  return Math.floor(Date.parse(firstSeen) / DAY) * DAY > anniversary;
}

interface PaperView {
  summary: PaperSummary;
  /** Sorted by work. Versions have their own tests. */
  cards: Omit<CitationView, "versions">[];
}

/** What every paper shows, derived from the records by the plan's definition. */
export function viewsByDefinition(
  batch: RecordBatch,
): Map<ObjectPath, PaperView> {
  const { papers = [], relationships = [], works = [] } = normalized(batch);
  const facts = new Map(works.map((row) => [row.id, row.facts?.value]));
  const newestMark = (id: WorkId) => {
    const own = facts.get(id);
    let newest: { value: boolean; stamp: Stamp } | undefined;
    for (const work of works) {
      if (!work.mark) continue;
      const other = work.facts?.value;
      if (work.id !== id && !(own && other && areVersions(own, other)))
        continue;
      if (!newest || isNewer(work.mark.stamp, newest.stamp)) newest = work.mark;
      else if (!isNewer(newest.stamp, work.mark.stamp) && !work.mark.value)
        newest = work.mark;
    }
    return newest;
  };
  const rows = new Map(papers.map((row) => [row.path, row]));
  const paths = [...rows.keys(), ...relationships.map((row) => row.paper)];
  return new Map(
    [...new Set(paths)].map((path) => {
      const row = rows.get(path);
      const last = row?.lastCheck?.value;
      const own = relationships.filter(({ paper }) => paper === path);
      const cards = own.map(({ work, firstSeen, alert: flag }) => {
        const later = !!row?.startedAt && firstSeen > row.startedAt;
        const alert = flag || later;
        const listed = !last?.missing.includes(work);
        const known = facts.get(work) ?? null;
        const mark = newestMark(work);
        const old = !mark && isOld(known?.publicationDate, firstSeen);
        const saved =
          mark?.value &&
          mark.stamp.sequence === AUTOMATIC.sequence &&
          mark.stamp.writer === AUTOMATIC.writer;
        // Of all other works of the store, as the marks go by them.
        const versionDois = works
          .filter((other) => other.id !== work)
          .map((other) => other.facts?.value)
          .flatMap((other) =>
            known && other?.doi && areVersions(known, other) ? [other.doi] : [],
          )
          .sort();
        return {
          ...(alert && saved && versionDois.length ? { versionDois } : {}),
          ...{ work, firstSeen, facts: known, alert, listed },
          unread: alert && listed && !(mark ? mark.value : old),
          setAside: alert
            ? saved
              ? ("saved" as const)
              : old
                ? ("old" as const)
                : null
            : null,
        };
      });
      const summary: PaperSummary = {
        path,
        monitored: row?.monitored?.value ?? false,
        seed: row?.seed ?? null,
        startedAt: row?.startedAt ?? null,
        lastCheck: last ? { at: last.at, totalCount: last.totalCount } : null,
        coverage: row?.coverage?.value ?? null,
        knownCount: cards.length,
        unreadCount: cards.filter((card) => card.unread).length,
      };
      return [path, { summary, cards }];
    }),
  );
}

/**
 * Every paper of the records has one summary, and nothing else has one. The
 * contract leaves open whether a path that only relationships name so far has a
 * summary, so such a path may have one.
 */
function assertSummarizes(paths: ObjectPath[], records: RecordBatch): void {
  assert.equal(new Set(paths).size, paths.length, "one summary for a paper");
  assert.includeMembers(
    paths,
    (normalized(records).papers ?? []).map((row) => row.path),
    "every paper has a summary",
  );
  assert.includeMembers(
    [
      ...(records.papers ?? []).map((row) => row.path),
      ...(records.relationships ?? []).map((row) => row.paper),
    ],
    paths,
    "only papers have a summary",
  );
}

/** Summaries, cards and a full recount are what the records say. */
export async function assertCounts(store: TrackerStore): Promise<void> {
  const records = await store.records();
  const expected = viewsByDefinition(records);
  const summaries = await store.summaries();
  assertSummarizes(
    summaries.map((summary) => summary.path),
    records,
  );
  for (const summary of summaries) {
    const { path } = summary;
    const view = expected.get(path)!;
    assertSame(summary, view.summary, `summary of ${path}`);
    assertSame(await store.paper(path), summary, `${path} by itself`);
    const cards = (await store.citations(path))
      .map(({ versions: _versions, ...card }) => card)
      .sort((first, second) => (first.work < second.work ? -1 : 1));
    assertSame(cards, view.cards, `cards of ${path}`);
  }
  assert.deepEqual(await store.recountUnread(), [], "wrong stored counts");
}

export async function unreadOf(
  store: TrackerStore,
  paper: ObjectPath,
): Promise<WorkId[]> {
  return (await store.citations(paper))
    .filter((card) => card.unread)
    .map((card) => card.work)
    .sort();
}

/* --------------------------------------------------- stores and folders --- */

export interface TestEnvironment extends StoreEnvironment {
  /** The clock. It stands still unless a test moves it. */
  time: number;
  /** Every step that was passed, in order. */
  steps: StoreStep[];
  onStep?: (step: StoreStep) => Promise<void>;
}

type Opener = (
  environment: StoreEnvironment,
  options?: OpenOptions,
) => Promise<StoreOpening>;
type Choice = Extract<StoreOpening, { kind: "choice" }>;
type Opened = Extract<StoreOpening, { kind: "open" }>;

/*
 * The scaffold bundles every test file separately, and all of them run in one
 * window. Two test files therefore hold two loads of the store's code, as two
 * loads of the plugin do.
 */
const loads: Opener[] = ((
  globalThis as unknown as { trackerStoreTestLoads?: Opener[] }
).trackerStoreTestLoads ??= []);
loads.push(openTrackerStore);

/** `openTrackerStore` of another load, when another test file is loaded. */
export function openerOfAnotherLoad(): Opener | undefined {
  return loads.find((opener) => opener !== openTrackerStore);
}

const folders = new Set<string>();
const stores = new Set<TrackerStore>();
const undecided = new Set<Choice>();
const connections = new Set<Connection>();
/** Each makes a file readable again that `makeUnreadable` has locked. */
const releases = new Set<() => void>();

/** Closes every store and connection and removes every folder of a test. */
export async function cleanUp(): Promise<void> {
  const failures: unknown[] = [];
  const attempt = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      failures.push(error);
    }
  };
  for (const release of releases) await attempt(async () => release());
  for (const connection of connections) await attempt(() => connection.close());
  for (const choice of undecided) await attempt(() => choice.cancel());
  for (const store of stores) await attempt(() => store.close());
  for (const folder of folders)
    await attempt(() =>
      IOUtils.remove(folder, {
        recursive: true,
        ignoreAbsent: true,
        retryReadonly: true,
      }),
    );
  connections.clear();
  undecided.clear();
  stores.clear();
  folders.clear();
  if (failures.length) throw failures[0];
}

/** A new folder of this test only, below the system's temporary folder. */
export async function temporaryFolder(): Promise<string> {
  const folder = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "zotero-craft-store-test-",
  );
  folders.add(folder);
  return folder;
}

/** The surroundings of one store in `directory`, or in a new folder. */
export async function environment(
  directory?: string,
): Promise<TestEnvironment> {
  const folder = await temporaryFolder();
  const env: TestEnvironment = {
    directory: directory ?? PathUtils.join(folder, "zotero-craft"),
    deviceMarker: PathUtils.join(folder, "device-marker"),
    time: START,
    steps: [],
    now: () => env.time,
    randomId,
    step: async (step) => {
      env.steps.push(step);
      await env.onStep?.(step);
    },
  };
  return env;
}

function tracked(opening: StoreOpening): StoreOpening {
  if (opening.kind === "open") stores.add(opening.store);
  if (opening.kind === "choice") undecided.add(opening);
  return opening;
}

export async function open(
  env: StoreEnvironment,
  options?: OpenOptions,
  opener: Opener = openTrackerStore,
): Promise<StoreOpening> {
  return tracked(await opener(env, options));
}

function described(opening: StoreOpening): string {
  if (opening.kind === "open")
    return `opened${opening.recovered ? ` from ${JSON.stringify(opening.recovered)}` : ""}`;
  if (opening.kind === "stopped")
    return `stopped: ${opening.reason} (${String(opening.error)})`;
  return `choice: ${opening.problem} ${JSON.stringify(opening.restorable)}`;
}

export function expectOpen(opening: StoreOpening): Opened {
  if (opening.kind !== "open")
    throw new Error(`Expected an open store, got ${described(opening)}`);
  return opening;
}

/** Opens a store that needs neither a recovery nor a decision. */
export async function openStore(
  env: StoreEnvironment,
  options?: OpenOptions,
): Promise<TrackerStore> {
  const opening = expectOpen(await open(env, options));
  assert.isUndefined(opening.recovered, "the database needed no recovery");
  return opening.store;
}

export function expectStopped(
  opening: StoreOpening,
  reason: Extract<StoreOpening, { kind: "stopped" }>["reason"],
): void {
  assert.equal(described(opening).split(" (")[0], `stopped: ${reason}`);
}

export function expectChoice(
  opening: StoreOpening,
  problem: Choice["problem"],
): Choice {
  if (opening.kind !== "choice" || opening.problem !== problem)
    throw new Error(`Expected ${problem}, got ${described(opening)}`);
  return opening;
}

/** What a choice offers to restore; it goes together with `restore`. */
export function offered(choice: Choice): Restorable {
  assert.isDefined(choice.restorable, "something can be restored");
  assert.isFunction(choice.restore);
  return choice.restorable!;
}

/** What `restore` answers, whatever it is. It fails only if the call fails. */
export async function answerOfRestore(choice: Choice): Promise<StoreOpening> {
  const call = choice.restore!;
  undecided.delete(choice);
  return tracked(await call());
}

/** What `startEmpty` answers, whatever it is. */
export async function answerOfStartEmpty(
  choice: Choice,
): Promise<StoreOpening> {
  undecided.delete(choice);
  return tracked(await choice.startEmpty());
}

export async function restore(choice: Choice): Promise<Opened> {
  return expectOpen(await answerOfRestore(choice));
}

export async function startEmpty(choice: Choice): Promise<TrackerStore> {
  return expectOpen(await answerOfStartEmpty(choice)).store;
}

export async function cancel(choice: Choice): Promise<void> {
  undecided.delete(choice);
  await choice.cancel();
}

/**
 * Opens whatever a kill left. Where the user has to decide, everything
 * acknowledged can be restored, and the restored store is returned.
 */
export async function openOrRestore(
  env: StoreEnvironment,
): Promise<TrackerStore> {
  const opening = await open(env, { expectExisting: true });
  if (opening.kind !== "choice") return expectOpen(opening).store;
  assert.isTrue(
    offered(opening).complete,
    `everything can be restored: ${described(opening)}`,
  );
  return (await restore(opening)).store;
}

/* --------------------------------------------------------------- files --- */

export const pathOf = (
  env: StoreEnvironment,
  file: keyof typeof STORE_FILES,
): string => PathUtils.join(env.directory, STORE_FILES[file]);

export const walOf = (env: StoreEnvironment): string =>
  `${pathOf(env, "database")}-wal`;

async function filesBelow(directory: string, prefix = ""): Promise<string[]> {
  if (!(await IOUtils.exists(directory))) return [];
  const found: string[] = [];
  for (const child of await IOUtils.getChildren(directory)) {
    const name = prefix + PathUtils.filename(child);
    if ((await IOUtils.stat(child)).type === "directory")
      found.push(...(await filesBelow(child, `${name}/`)));
    else if (!name.endsWith("-shm")) found.push(name);
  }
  return found;
}

const inside = (directory: string, name: string): string =>
  PathUtils.join(directory, ...name.split("/"));

/** Every file of a store's folder by its relative name, without `-shm`. */
export async function filesOf(
  directory: string,
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const name of await filesBelow(directory))
    files.set(name, await IOUtils.read(inside(directory, name)));
  return files;
}

/** Writes files into a folder that has none of them. */
export async function writeFiles(
  directory: string,
  files: Map<string, Uint8Array>,
): Promise<void> {
  for (const [name, bytes] of files) {
    const path = inside(directory, name);
    await IOUtils.makeDirectory(PathUtils.parent(path)!, {
      createAncestors: true,
      ignoreExisting: true,
    });
    await IOUtils.write(path, bytes);
  }
}

/** The store's folder as another computer, or a killed process, has it. */
export async function copyOf(env: TestEnvironment): Promise<TestEnvironment> {
  const copy = await environment();
  copy.time = env.time;
  await writeFiles(copy.directory, await filesOf(env.directory));
  return copy;
}

export function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++)
    if (first[index] !== second[index]) return false;
  return true;
}

/** The database and its WAL file. */
const DATABASE_FILES: string[] = [
  STORE_FILES.database,
  `${STORE_FILES.database}-wal`,
];

const databaseIn = (files: Map<string, Uint8Array>): Map<string, Uint8Array> =>
  new Map([...files].filter(([name]) => DATABASE_FILES.includes(name)));

/** A place of its own for the database in a set of files, with its WAL file. */
async function databaseAside(files: Map<string, Uint8Array>): Promise<string> {
  const folder = await temporaryFolder();
  await writeFiles(folder, databaseIn(files));
  return PathUtils.join(folder, STORE_FILES.database);
}

/** Every row of the database in a set of files; the files stay untouched. */
export async function contentOf(
  files: Map<string, Uint8Array>,
): Promise<DatabaseContent> {
  return readDatabase(await databaseAside(files));
}

/** What `PRAGMA integrity_check` answers for the database in a set of files. */
export async function integrityOf(
  files: Map<string, Uint8Array>,
): Promise<string[]> {
  const answer: string[] = [];
  await withConnection(await databaseAside(files), async (connection) => {
    await connection.execute("BEGIN IMMEDIATE");
    // Independent oracle on a disposable copy. SQLite 11 skips pages with views.
    for (const row of await connection.execute(
      "SELECT name FROM sqlite_schema WHERE type='view'",
    )) {
      const name = String(row.getResultByIndex(0)).replaceAll('"', '""');
      await connection.execute('DROP VIEW "' + name + '"');
    }
    for (const row of await connection.execute("PRAGMA integrity_check"))
      answer.push(String(row.getResultByIndex(0)));
    await connection.execute("ROLLBACK");
  });
  return answer;
}

/**
 * What the database in a set of files holds by itself, with its change counter.
 * Without a copy and a log beside it, the store finds it valid and goes on with
 * it when the user says so: nothing in the file shows that a change is missing.
 */
export async function heldAlone(
  files: Map<string, Uint8Array>,
): Promise<{ state: StoreState; counter: number }> {
  assert.deepEqual(await integrityOf(files), ["ok"], "sound for SQLite");
  const env = await environment();
  await writeFiles(env.directory, databaseIn(files));
  const { store } = await restore(
    expectChoice(await open(env, { expectExisting: true }), "incomplete-log"),
  );
  const state = await stateOf(store);
  // The new log follows the counter of the database.
  const counter = (await readLog(env)).header.base;
  await store.close();
  return { state, counter };
}

interface FileComparison {
  /**
   * The database has a WAL file of its own, which SQLite writes back into it
   * when it closes the file: these two are compared by every row they hold.
   */
  walMayBeWrittenBack?: boolean;
}

/**
 * The files that count in a comparison of two inventories: an empty WAL file
 * beside the database or the copy is no file. SQLite creates one, like `-shm`,
 * when any connection opens a database in WAL mode, also a connection of the
 * test, and removes it again. Without a byte it holds no page, so nothing that
 * can be read or recovered depends on it. A WAL file with content counts, also
 * when it has become empty or is gone.
 */
function countedFiles(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const wals = [STORE_FILES.database, STORE_FILES.copy].map(
    (name) => `${name}-wal`,
  );
  return new Map(
    [...files].filter(([name, bytes]) => bytes.length || !wals.includes(name)),
  );
}

interface NewFile {
  name: string;
  /** In bytes, so that a failure says whether the file holds anything. */
  size: number;
}

const sizeIn = (files: Map<string, Uint8Array>, name: string): string =>
  files.has(name) ? `has ${files.get(name)!.length} now` : "is gone";

/** Names every file with its size in the message, which chai would shorten. */
function assertNoFiles(files: NewFile[], what: string): void {
  const list = files.map(({ name, size }) => `${name} (${size} bytes)`);
  assert.isEmpty(list, `${what}: ${list.join(", ")}`);
}

/** Every file that existed keeps its bytes. Returns the new files. */
async function newFilesBeside(
  directory: string,
  before: Map<string, Uint8Array>,
  { walMayBeWrittenBack }: FileComparison,
): Promise<NewFile[]> {
  const found = await filesOf(directory);
  const after = countedFiles(found);
  const old = countedFiles(before);
  const apart = walMayBeWrittenBack ? DATABASE_FILES : [];
  for (const [name, bytes] of old) {
    if (apart.includes(name)) continue;
    const now = after.get(name);
    assert.isTrue(
      !!now && sameBytes(bytes, now),
      `${name} is unchanged: it had ${bytes.length} bytes and ${sizeIn(found, name)}`,
    );
  }
  if (walMayBeWrittenBack) {
    assert.isTrue(after.has(STORE_FILES.database), "the database is there");
    assert.deepEqual(
      await contentOf(after),
      await contentOf(before),
      "every row of the database",
    );
  }
  return [...after]
    .filter(([name]) => !old.has(name) && !apart.includes(name))
    .map(([name, bytes]) => ({ name, size: bytes.length }));
}

/**
 * Nothing happened, as after `stopped` and after `cancel`: the folder holds
 * exactly the files it held, with the same bytes. `filesOf` leaves out SQLite's
 * shared-memory file, and `countedFiles` an empty WAL file.
 */
export async function assertUnchanged(
  directory: string,
  before: Map<string, Uint8Array>,
  options: FileComparison = {},
): Promise<void> {
  assertNoFiles(await newFilesBeside(directory, before, options), "new files");
}

/** The database, the copy and the log, each with SQLite's files beside it. */
const namedFiles = (suffixes: string[]): string[] =>
  [STORE_FILES.database, STORE_FILES.copy, STORE_FILES.log].flatMap((name) =>
    suffixes.map((suffix) => name + suffix),
  );

/**
 * The user has not decided yet, so every file that existed keeps its bytes and
 * no file appears under a name the contract gives a meaning: no empty log or
 * database, and nothing set aside. Only at this moment, the store may have
 * temporary files of its own beside them.
 */
export async function assertUndecided(
  directory: string,
  before: Map<string, Uint8Array>,
  options: FileComparison = {},
): Promise<void> {
  const meaningful = namedFiles(["", "-wal", "-journal"]);
  assertNoFiles(
    (await newFilesBeside(directory, before, options)).filter(
      ({ name }) =>
        meaningful.includes(name) || name.startsWith(`${STORE_FILES.aside}/`),
    ),
    "new files of the store before the user decides",
  );
}

/**
 * The files in the store's folder under names that neither the contract nor
 * somebody else gave them: the temporary files of the store. `filesOf` leaves
 * out `-shm` files.
 */
export async function temporaryFiles(
  directory: string,
  foreign: Map<string, Uint8Array>,
): Promise<Map<string, Uint8Array>> {
  const known = [...namedFiles(["", "-wal", "-journal"]), ...foreign.keys()];
  return new Map(
    [...(await filesOf(directory))].filter(
      ([name]) => !name.includes("/") && !known.includes(name),
    ),
  );
}

/**
 * The store's folder holds nothing but what the contract names and the files of
 * somebody else, which keep their bytes. Here `-shm` files count as well.
 */
export async function assertNothingLeftOver(
  directory: string,
  foreign: Map<string, Uint8Array>,
  label: string,
): Promise<void> {
  const known = [
    ...namedFiles(["", "-wal", "-journal", "-shm"]),
    STORE_FILES.aside,
    ...foreign.keys(),
  ];
  assert.deepEqual(
    (await IOUtils.getChildren(directory))
      .map((path) => PathUtils.filename(path))
      .filter((name) => !known.includes(name)),
    [],
    `${label}: no temporary file is left`,
  );
  for (const [name, bytes] of foreign) {
    // Not from `filesOf`, which leaves out `-shm` files.
    const path = inside(directory, name);
    const now = (await IOUtils.exists(path)) && (await IOUtils.read(path));
    assert.isTrue(
      !!now && sameBytes(bytes, now),
      `${label}: ${name} is not the store's and stays`,
    );
  }
}

/** Files that the store did not create; one of them is a real database. */
export async function foreignFiles(): Promise<Map<string, Uint8Array>> {
  const database = PathUtils.join(await temporaryFolder(), "foreign.sqlite");
  await withConnection(database, async (connection) => {
    await connection.execute("CREATE TABLE notes(text)");
  });
  return new Map([
    ["notes.txt", new TextEncoder().encode("Not a file of the store.")],
    ["examine-me.sqlite", await IOUtils.read(database)],
  ]);
}

/**
 * Puts a shared-memory file beside every WAL file, as a killed process leaves
 * them. `copyOf` cannot read them, because SQLite holds locks on them; their
 * content does not matter, since SQLite builds it again.
 */
export async function addSharedMemory(directory: string): Promise<void> {
  for (const name of (await filesOf(directory)).keys())
    if (name.endsWith("-wal") && !name.includes("/"))
      await IOUtils.write(
        inside(directory, name.replace(/-wal$/, "-shm")),
        new Uint8Array(32768),
      );
}

/** The bytes still exist in some file; `aside` asks for the folder set aside. */
export async function assertKept(
  directory: string,
  bytes: Uint8Array,
  what: string,
  aside = true,
): Promise<void> {
  const kept = [...(await filesOf(directory))].some(
    ([name, found]) =>
      (!aside || name.startsWith(`${STORE_FILES.aside}/`)) &&
      sameBytes(bytes, found),
  );
  assert.isTrue(kept, `${what} is kept${aside ? " in the folder aside" : ""}`);
}

/** The files in the folder set aside, by their names in the store's folder. */
export async function asideOf(
  directory: string,
): Promise<Map<string, Uint8Array>> {
  return new Map(
    [...(await filesOf(directory))].filter(([name]) =>
      name.startsWith(`${STORE_FILES.aside}/`),
    ),
  );
}

/**
 * Another connection writes the WAL file back into the database and empties it,
 * also beside an open store: SQLite allows both at once.
 */
export async function writeBack(env: StoreEnvironment): Promise<void> {
  await withConnection(pathOf(env, "database"), async (connection) => {
    const [row] = await connection.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.equal(row.getResultByIndex(0), 0, "nothing blocks the checkpoint");
  });
}

/**
 * Closes a store and leaves its whole state in the database file. The contract
 * does not say whether a closed store has a WAL file, so a test that goes on to
 * damage, replace or compare the file makes this starting point itself.
 */
export async function closeIntoOneFile(
  env: StoreEnvironment,
  store: TrackerStore,
): Promise<void> {
  await store.close();
  await writeBack(env);
  const wal = (await filesOf(env.directory)).get(`${STORE_FILES.database}-wal`);
  if (!wal) return;
  assert.lengthOf(wal, 0, "the WAL file is written back");
  await IOUtils.remove(walOf(env));
}

/** Puts the database of an earlier time back, with its WAL file if it had one. */
export async function putDatabaseBack(
  env: TestEnvironment,
  earlier: Map<string, Uint8Array>,
  options: { wal?: Uint8Array | null } = {},
): Promise<void> {
  const database = pathOf(env, "database");
  for (const suffix of ["", "-wal", "-shm"])
    await IOUtils.remove(database + suffix, { ignoreAbsent: true });
  await IOUtils.write(database, earlier.get(STORE_FILES.database)!);
  const wal =
    options.wal === undefined
      ? earlier.get(`${STORE_FILES.database}-wal`)
      : options.wal;
  if (wal) await IOUtils.write(walOf(env), wal);
}

/* ---------------------------------------------------------- properties --- */

/** What a store holds, as far as a caller can see it. */
export interface Held {
  records: RecordBatch;
  account: StoreAccount | null;
  cursor: string | null;
  /** The pending entries in their order. */
  waiting: OutboxEntry[];
}

/** Like `deepEqual`, with the place of the first difference in the message. */
export function assertSame(
  actual: unknown,
  expected: unknown,
  what: string,
): void {
  const [is, should] = [actual, expected].map(
    (value) => JSON.stringify(sortedJson(value ?? null)) ?? "undefined",
  );
  if (is === should) return;
  let at = 0;
  while (is[at] === should[at]) at++;
  const excerpt = (text: string) => text.slice(Math.max(0, at - 90), at + 130);
  throw new Error(
    `${what}: got …${excerpt(is)}… instead of …${excerpt(should)}…`,
  );
}

/**
 * Records, views, counts, account and cursor are the expected ones, and exactly
 * the expected operations wait, in order, under their IDs and with their rows,
 * or as `whole`. One with neither pushes nothing: the contract leaves open
 * whether it waits.
 */
export async function assertHeld(
  store: TrackerStore,
  expected: Held,
): Promise<void> {
  const { records, account, cursor, outbox, operationIds } =
    await stateOf(store);
  assertSame(records, normalized(expected.records), "records");
  assertSame(account, expected.account, "account");
  assertSame(cursor, expected.cursor, "cursor");
  assert.equal(new Set(operationIds).size, operationIds.length, "no ID twice");
  if (!expected.account)
    assert.deepEqual(operationIds, [], "nothing waits without an account");
  const [waits, should] = [outbox, expected.waiting].map((entries) =>
    entries
      .map(normalizedEntry)
      .filter(({ batch, whole }) => whole || Object.keys(batch).length),
  );
  assertSame(waits, should, "waiting operations");
  await assertCounts(store);
}

/**
 * A database that was taken out of use is in the folder aside byte for byte,
 * with its WAL file beside it under the matching name, where SQLite finds it.
 */
export async function assertDisplaced(
  directory: string,
  database: Uint8Array,
  wal?: Uint8Array,
): Promise<void> {
  const aside = await asideOf(directory);
  const places = [...aside.keys()].filter((name) =>
    sameBytes(aside.get(name)!, database),
  );
  assert.isNotEmpty(places, "the old database is in the folder aside");
  if (wal?.length)
    assert.isTrue(
      places.some((name) => {
        const beside = aside.get(`${name}-wal`);
        return !!beside && sameBytes(beside, wal);
      }),
      "the WAL file of the old database lies beside it",
    );
}

/**
 * Right after an opening, or after the close that followed it: an independent
 * connection finds a sound database and a sound copy with the same rows and one
 * store ID, and the log is a new one that follows them. Other rows of `meta` are
 * private: `assertLasts` shows that counter, account and cursor are right.
 */
export async function assertSound(
  env: StoreEnvironment,
  counter?: number,
): Promise<void> {
  const found: DatabaseContent[] = [];
  const ids: string[] = [];
  for (const file of ["database", "copy"] as const)
    await withConnection(pathOf(env, file), async (connection) => {
      const answer = await connection.execute("PRAGMA integrity_check");
      assert.deepEqual(
        answer.map((row) => row.getResultByIndex(0)),
        ["ok"],
        `the ${file} is sound`,
      );
      const id = await connection.execute(
        "SELECT value FROM meta WHERE key = 'store'",
      );
      ids.push(String(id[0]?.getResultByIndex(0)));
      if (counter !== undefined) {
        const rows = await connection.execute(
          "SELECT value FROM meta WHERE key='counter'",
        );
        assert.equal(
          Number(rows[0]?.getResultByIndex(0)),
          counter,
          file + " counter",
        );
      }
      found.push(await tablesOf(connection));
    });
  const { header, entries } = await readLog(env);
  assert.match(header.store, UUID);
  assert.deepEqual(ids, [header.store, header.store], "one store ID");
  assert.deepEqual(entries, [], "the new log has no entry yet");
  if (counter !== undefined)
    assert.equal(header.base, counter, "the log follows the last change");
  const own = (content: DatabaseContent) =>
    Object.keys(content).filter((name) => !/^(?:meta|sqlite_.*)$/.test(name));
  assert.deepEqual(own(found[1]), own(found[0]), "tables of the copy");
  for (const table of own(found[0]))
    assertSame(found[1][table], found[0][table], `${table} in the copy`);
}

const allStamps = (batch: RecordBatch): [sequence: number, writer: string][] =>
  stampsIn(batch).map((text) => {
    const [sequence, writer] = text.split(" ");
    return [Number(sequence), writer];
  });

/**
 * The next change has a stamp above all that are held and a new writer. Then the
 * database is lost, and copy and log bring everything back with that change, as
 * they do only when the copy has the right counter, account and cursor. Closes
 * the store and returns what it held at last.
 */
export async function assertLasts(
  env: StoreEnvironment,
  store: TrackerStore,
  writers: Iterable<string> = [],
): Promise<Awaited<ReturnType<typeof stateOf>>> {
  const { records, operationIds } = await stateOf(store);
  const held = allStamps(records);
  await store.write({ collections: [{ path: COLLECTION_B, monitored: true }] });
  const last = await stateOf(store);
  const row = last.records.collections?.find(
    ({ path }) => path === COLLECTION_B,
  );
  assert.isTrue(row?.monitored.value, "the next change is there");
  const { sequence, writer } = row!.monitored.stamp;
  for (const [other] of held)
    assert.isAbove(sequence, other, "the next stamp is above all held ones");
  assert.notInclude(
    [...writers, ...held.map(([, other]) => other)],
    writer,
    "the writer ID was never used before",
  );
  const pushed = operationIds.length + (last.account ? 1 : 0);
  assert.lengthOf(last.operationIds, pushed, "the next change waits");
  await store.close();

  for (const suffix of ["", "-wal", "-shm"])
    await IOUtils.remove(pathOf(env, "database") + suffix, {
      ignoreAbsent: true,
    });
  const opening = await open(env, { expectExisting: true });
  const opened = last.account
    ? expectOpen(opening)
    : await restore(expectChoice(opening, "missing"));
  assert.include(opened.recovered, { changes: 1, complete: true });
  assertSame(await stateOf(opened.store), last, "without the database");
  await opened.store.close();
  return last;
}

/* -------------------------------------------------------------- damage --- */

/**
 * Damage that only `PRAGMA integrity_check` reports: the header counts seven free
 * pages too many (its bytes 36 to 39). Every query still answers.
 */
export const WRONG_FREE_PAGES = "a wrong count of free pages";

export const PAGE_FAULTS = [
  WRONG_FREE_PAGES,
  "one too few free pages",
  "an unowned page",
  "a trunk on the schema page",
] as const;
// Make a real free list even on the smallest copy. The fixture connection
// closes before we edit bytes so it cannot repair or obscure our change.
export async function damageFreeList(
  path: string,
  kind: string,
  prepare = true,
) {
  if (prepare)
    await withConnection(path, async (db) => {
      await db.execute("CREATE TABLE spare(data BLOB)");
      await db.execute("INSERT INTO spare VALUES(zeroblob(131072))");
      await db.execute("DROP TABLE spare");
      await db.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    });
  if (!kind) return;
  await rewrite(path, (bytes) => {
    const header = new DataView(bytes.buffer, bytes.byteOffset);
    const free = header.getUint32(36);
    assert.isAbove(free, 0);
    if (kind === PAGE_FAULTS[3]) header.setUint32(32, 1);
    else if (kind === PAGE_FAULTS[2]) {
      header.setUint32(32, 0);
      header.setUint32(36, 0);
    } else header.setUint32(36, free + (kind === WRONG_FREE_PAGES ? 7 : -1));
    return bytes;
  });
}

/** Keep a real, committed decision, its count and the pending operation
 * exclusively in WAL frames. Save the main file before restoring the rows
 * so SQLite never sees the damaged free list while building the fixture. */
export async function committedWal(path: string, fault: string) {
  const twin = PathUtils.join(await temporaryFolder(), "twin.sqlite");
  await IOUtils.copy(path, twin);
  await damageFreeList(twin, "");
  await withConnection(twin, async (c) => {
    const run = (sql: string) => c.execute(sql);
    await run("PRAGMA journal_mode=WAL");
    await run("PRAGMA wal_autocheckpoint=0");
    await run(
      "CREATE TEMP TABLE pending AS SELECT * FROM outbox ORDER BY id DESC LIMIT 1",
    );
    await run(
      "CREATE TEMP TABLE decision AS SELECT id,mark FROM works WHERE json_extract(mark,'$.value')=1 ORDER BY id DESC LIMIT 1",
    );
    await run(
      "CREATE TEMP TABLE saved AS SELECT key,value FROM meta WHERE key='counter'",
    );
    for (const table of ["decision", "saved"])
      assert.lengthOf(await run("SELECT * FROM " + table), 1, table);
    if (
      (
        await run("SELECT value FROM meta WHERE key='account'")
      )[0].getResultByIndex(0) !== "null"
    )
      assert.lengthOf(await run("SELECT * FROM pending"), 1);
    await run("BEGIN IMMEDIATE");
    // A deletion could rebalance the b-tree and introduce a new page-one
    // frame, masking the fault. Change the payload in place instead.
    await run(
      "UPDATE outbox SET payload='{}' WHERE id IN (SELECT id FROM pending)",
    );
    await run(
      "UPDATE works SET mark=NULL WHERE id IN (SELECT id FROM decision)",
    );
    await run(
      "UPDATE papers SET unread=unread+1 WHERE id IN (SELECT paper FROM relationships JOIN decision ON work=decision.id WHERE alert=1)",
    );
    await run(
      "UPDATE meta SET value=CAST(value-1 AS TEXT) WHERE key='counter'",
    );
    await run("COMMIT");
    const checkpoint = await run("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.equal(
      checkpoint[0].getResultByIndex(0),
      0,
      "the baseline is fully checkpointed",
    );
    await IOUtils.write(path, await IOUtils.read(twin));
    await IOUtils.remove(path + "-wal", { ignoreAbsent: true });
    await IOUtils.remove(path + "-shm", { ignoreAbsent: true });
    if (fault) await damageFreeList(path, fault, false);
    await run("BEGIN IMMEDIATE");
    await run(
      "UPDATE outbox SET payload=(SELECT payload FROM pending) WHERE id IN (SELECT id FROM pending)",
    );
    await run(
      "UPDATE works SET mark=(SELECT mark FROM decision) WHERE id IN (SELECT id FROM decision)",
    );
    await run(
      "UPDATE papers SET unread=unread-1 WHERE id IN (SELECT paper FROM relationships JOIN decision ON work=decision.id WHERE alert=1)",
    );
    await run(
      "UPDATE meta SET value=(SELECT value FROM saved) WHERE key='counter'",
    );
    await run("COMMIT");
    const wal = await IOUtils.read(twin + "-wal");
    const header = new DataView(wal.buffer, wal.byteOffset);
    assert.isAbove(wal.length, 32);
    for (let i = 32; i < wal.length; i += 24 + header.getUint32(8))
      assert.notEqual(header.getUint32(i), 1, "header damage remains visible");
    await IOUtils.write(path + "-wal", wal);
  });
}

/** Ways to damage a closed database, or the copy. */
export const DATABASE_DAMAGE: Record<string, (path: string) => Promise<void>> =
  {
    "an overwritten header": (path) =>
      rewrite(path, (bytes) => bytes.fill(0x5a, 0, 100)),
    "overwritten pages": (path) =>
      rewrite(path, (bytes) => bytes.fill(0xa5, 4096)),
    "a cut file": (path) =>
      rewrite(path, (bytes) => bytes.slice(0, Math.floor(bytes.length / 2))),
    "no content": (path) => rewrite(path, () => new Uint8Array(0)),
    ...Object.fromEntries(
      PAGE_FAULTS.map((kind) => [
        kind,
        (path: string) => damageFreeList(path, kind),
      ]),
    ),
    "no store ID": (path) =>
      withConnection(path, async (connection) => {
        await connection.execute("DELETE FROM meta WHERE key = 'store'");
      }),
    "a store ID that is no UUID": (path) =>
      withConnection(path, async (connection) => {
        await connection.execute(
          "UPDATE meta SET value = 'unknown' WHERE key = 'store'",
        );
      }),
  };

export async function rewrite(
  path: string,
  change: (bytes: Uint8Array) => Uint8Array,
): Promise<void> {
  const changed = change(await IOUtils.read(path));
  await IOUtils.write(path, new Uint8Array(changed));
}

export const damagePages = DATABASE_DAMAGE["overwritten pages"];

export interface LogFile {
  header: LogHeader;
  entries: LogEntry[];
}

/** Reads a log and checks every part of the format the contract fixes. */
export async function readLog(env: StoreEnvironment): Promise<LogFile> {
  const text = await IOUtils.readUTF8(pathOf(env, "log"));
  assert.isTrue(text.endsWith("\n"), "the last line has its line feed");
  const [header, ...entries] = text
    .slice(0, -1)
    .split("\n")
    .map((line) => {
      assert.match(line, /^[0-9a-f]{64} \{/);
      assert.equal(line.slice(0, 64), sha256Hex(line.slice(65)));
      return JSON.parse(line.slice(65));
    });
  entries.forEach((entry, index) =>
    assert.equal(entry.n, header.base + 1 + index, "entry number"),
  );
  return { header, entries };
}

/** The entries of a log with a right checksum, whatever lies between them. */
export function readableEntries(bytes: Uint8Array): LogEntry[] {
  return new TextDecoder()
    .decode(bytes)
    .split("\n")
    .slice(1, -1)
    .filter((line) => line.slice(0, 64) === sha256Hex(line.slice(65)))
    .map((line) => JSON.parse(line.slice(65)) as LogEntry);
}

/** Changes the lines of a log, without their line feeds. Line 0 is the header. */
export async function editLog(
  env: StoreEnvironment,
  change: (lines: string[]) => string[],
): Promise<void> {
  const path = pathOf(env, "log");
  const lines = (await IOUtils.readUTF8(path)).split("\n").slice(0, -1);
  await IOUtils.writeUTF8(
    path,
    change(lines)
      .map((line) => `${line}\n`)
      .join(""),
  );
}

/** The header gets another name of the format, with its checksum. */
export const nameLog = (env: StoreEnvironment, format: string): Promise<void> =>
  editLog(env, ([first, ...lines]) => {
    const header = JSON.parse(first.slice(65)) as { format: string };
    const json = JSON.stringify({ ...header, format });
    return [`${sha256Hex(json)} ${json}`, ...lines];
  });

/** Changes one byte in the JSON text of one line. Line 0 is the header. */
export function damageLine(
  env: StoreEnvironment,
  number: number,
): Promise<void> {
  return editLog(env, (lines) => {
    assert.isDefined(lines[number], `the log has line ${number}`);
    const line = lines[number];
    const at = 65 + Math.floor((line.length - 65) / 2);
    const other = line[at] === "0" ? "1" : "0";
    return lines.with(number, line.slice(0, at) + other + line.slice(at + 1));
  });
}

/* ------------------------------------------------------------- SQLite --- */

interface Connection {
  execute(
    sql: string,
    parameters?: unknown[],
  ): Promise<{ getResultByIndex(index: number): unknown }[]>;
  close(): Promise<void>;
}

/**
 * A second, real connection to a file, which shares neither its cache nor its
 * locks with the store, like another program's. `cleanUp` closes it if a test
 * fails.
 */
export async function connect(
  path: string,
  readOnly = false,
): Promise<Connection> {
  const { Sqlite } = ChromeUtils.importESModule(
    "resource://gre/modules/Sqlite.sys.mjs",
  ) as unknown as {
    Sqlite: { openConnection(options: object): Promise<Connection> };
  };
  const connection = await Sqlite.openConnection({
    path,
    sharedMemoryCache: false,
    openNotExclusive: true,
    readOnly,
  });
  connections.add(connection);
  return connection;
}

export async function disconnect(connection: Connection): Promise<void> {
  connections.delete(connection);
  await connection.close();
}

export async function withConnection(
  path: string,
  action: (connection: Connection) => Promise<void>,
  readOnly = false,
): Promise<void> {
  const connection = await connect(path, readOnly);
  try {
    await action(connection);
  } finally {
    await disconnect(connection);
  }
}

/** Every row of every table as text, by table. */
export type DatabaseContent = Record<string, string[]>;

/** Reads every table of a database without knowing any of them. */
export async function readDatabase(
  path: string,
  readOnly = false,
): Promise<DatabaseContent> {
  let content: DatabaseContent = {};
  await withConnection(
    path,
    async (connection) => {
      content = await tablesOf(connection);
    },
    readOnly,
  );
  return content;
}

async function tablesOf(connection: Connection): Promise<DatabaseContent> {
  const content: DatabaseContent = {};
  const column = async (sql: string, index: number) =>
    (await connection.execute(sql)).map((row) =>
      String(row.getResultByIndex(index)),
    );
  const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
  const tables = await column(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    0,
  );
  for (const table of tables) {
    const names = await column(`PRAGMA table_info(${quoted(table)})`, 1);
    const values = names.map((name) => `quote(${quoted(name)})`);
    content[table] = (
      await column(
        `SELECT ${values.join(" || ', ' || ")} FROM ${quoted(table)}`,
        0,
      )
    ).sort();
  }
  assert.property(content, "meta", "the tables were read");
  return content;
}

/** The rollback journal that SQLite writes while it changes a database. */
export async function journalOf(
  files: Map<string, Uint8Array>,
): Promise<Uint8Array> {
  const database = await databaseAside(files);
  let journal = new Uint8Array();
  await withConnection(database, async (connection) => {
    await connection.execute("PRAGMA journal_mode = DELETE");
    await connection.execute("BEGIN IMMEDIATE");
    await connection.execute("CREATE TABLE left_by_a_kill(value)");
    journal = new Uint8Array(await IOUtils.read(`${database}-journal`));
    await connection.execute("ROLLBACK");
  });
  assert.isAbove(journal.length, 0, "the journal has content");
  return journal;
}

/**
 * The store's folder as a kill leaves it while `file`, a database in it, is
 * changed in WAL mode: the last change is in its WAL file alone.
 */
export async function copyWithWalBeside(
  env: TestEnvironment,
  file: string,
  statement = "CREATE TABLE left_by_a_kill(value)",
): Promise<TestEnvironment> {
  const source = await copyOf(env);
  let copy = source;
  await withConnection(
    PathUtils.join(source.directory, file),
    async (connection) => {
      await connection.execute("PRAGMA journal_mode = WAL");
      await connection.execute(statement);
      copy = await copyOf(source);
    },
  );
  const wal = (await filesOf(copy.directory)).get(`${file}-wal`);
  assert.isAbove(wal?.length ?? 0, 0, "the WAL file has content");
  return copy;
}

/* --------------------------------------------------- kills and failures --- */

type NativeFunction = (...values: unknown[]) => unknown;
interface Ctypes {
  winapi_abi: unknown;
  int32_t: unknown;
  intptr_t: unknown;
  uint32_t: unknown;
  voidptr_t: unknown;
  char16_t: { ptr: unknown };
  open(library: string): {
    declare(name: string, ...types: unknown[]): NativeFunction;
    close(): void;
  };
}

/** Only on Windows does a lock on a part of a file make reading it fail. */
export const canMakeUnreadable = (): boolean => Services.appinfo.OS === "WINNT";

/**
 * Makes every page of a database but the first one unreadable, until the
 * returned function is called. Windows refuses each read of the locked bytes,
 * and SQLite, which takes no lock there itself, reports its own
 * `SQLITE_IOERR_READ`. The file is undamaged and can still be renamed. Of a file
 * that is no database, `from` names the first byte to lock.
 */
export async function makeUnreadable(
  path: string,
  from?: number,
): Promise<() => void> {
  const { ctypes } = ChromeUtils.importESModule(
    "resource://gre/modules/ctypes.sys.mjs",
  ) as unknown as { ctypes: Ctypes };
  const bytes = await IOUtils.read(path);
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint16(16);
  const start = from ?? (size === 1 ? 65536 : size);
  assert.isAbove(bytes.length, start, "there is something to lock");

  const kernel = ctypes.open("kernel32.dll");
  const abi = ctypes.winapi_abi;
  // BOOL, HANDLE, DWORD, a pointer and a UTF-16 text.
  const { int32_t: bool, intptr_t: handle, uint32_t: number } = ctypes;
  const { voidptr_t: pointer, char16_t: text } = ctypes;
  const createFile = kernel.declare(
    "CreateFileW",
    abi,
    handle,
    text.ptr,
    number,
    number,
    pointer,
    number,
    number,
    pointer,
  );
  const range = [handle, number, number, number, number];
  const lockFile = kernel.declare("LockFile", abi, bool, ...range);
  const unlockFile = kernel.declare("UnlockFile", abi, bool, ...range);
  const closeHandle = kernel.declare("CloseHandle", abi, bool, handle);

  // GENERIC_READ; share reading, writing and deleting; OPEN_EXISTING.
  const file = createFile(path, 0x80000000, 7, null, 3, 0, null);
  const locked = [file, start, 0, bytes.length - start, 0];
  const release = () => {
    if (!releases.delete(release)) return;
    unlockFile(...locked);
    closeHandle(file);
    kernel.close();
  };
  assert.notEqual(String(file), "-1", "the file was opened");
  releases.add(release);
  assert.notEqual(lockFile(...locked), 0, "the pages are locked");
  return release;
}

/** The files a process leaves when it is killed at `step`. */
export interface Shot {
  step: StoreStep;
  env: TestEnvironment;
}

/** Keeps a file from being read, while a test lets it. */
export interface Obstacle {
  /** A lock of the system, not a substitute. */
  real: boolean;
  /** The test itself can read the file until `put` is called. */
  lift(): void;
  put(): Promise<void>;
  /** The store has met it. A lock cannot tell, and says yes. */
  met(): boolean;
  /** Removes it for good; `cleanUp` does so too. */
  end(): void;
}

/** A real lock of Windows, see `makeUnreadable`. */
export async function lockReading(path: string): Promise<Obstacle> {
  let release = await makeUnreadable(path);
  return {
    real: true,
    lift: () => release(),
    put: async () => {
      release = await makeUnreadable(path);
    },
    met: () => true,
    end: () => release(),
  };
}

let recordedError: unknown;
/**
 * SQLite's own error for a page it cannot read, recorded from a real lock. Where
 * the system has no such lock, an error with the same result code stands in.
 */
export async function realIoError(database: Uint8Array): Promise<unknown> {
  if (!canMakeUnreadable())
    recordedError ??= Object.assign(new Error("disk I/O error"), {
      result: Cr.NS_ERROR_STORAGE_IOERR,
    });
  if (recordedError) return recordedError;
  const path = PathUtils.join(await temporaryFolder(), "locked.sqlite");
  await IOUtils.write(path, database);
  const release = await makeUnreadable(path);
  try {
    await readDatabase(path);
  } catch (error) {
    recordedError = error;
  } finally {
    release();
  }
  assert.equal(
    (recordedError as { result?: number } | undefined)?.result,
    Cr.NS_ERROR_STORAGE_IOERR,
    "SQLite reports an I/O error",
  );
  return recordedError;
}

interface Refusal {
  active: boolean;
  met: boolean;
  /** Every statement on the open file fails with it, not the opening. */
  statement?: unknown;
}
type AnyCall = (...values: unknown[]) => unknown;
const refusals = new Map<string, Refusal>();
let uninstall: (() => void) | undefined;

/** Made up: a failing device cannot be had in a test. */
const deviceError = (path: unknown): DOMException =>
  new DOMException(
    `Could not read \`${String(path)}': the device reported an error`,
    "OperationError",
  );

function failingConnection(connection: object, refusal: Refusal): object {
  return new Proxy(
    {},
    {
      get: (_, name) => {
        const target = connection;
        const value = Reflect.get(target, name) as unknown;
        if (typeof value !== "function") return value;
        if (/^execute/.test(String(name)))
          return async () => {
            refusal.met = true;
            throw refusal.statement;
          };
        return (value as AnyCall).bind(target);
      },
    },
  );
}

/** Puts the refusals between the store and Zotero's two ways to a file. */
function installRefusals(): () => void {
  const undo: (() => void)[] = [];
  const replace = (
    target: Record<string, AnyCall>,
    name: string,
    by: (original: AnyCall) => AnyCall,
  ) => {
    const original = target[name];
    if (typeof original !== "function") return;
    target[name] = by((...values) => original.apply(target, values));
    undo.push(() => {
      target[name] = original;
    });
  };
  const refusalOf = (path: unknown) => {
    const refusal = refusals.get(String(path));
    return refusal?.active ? refusal : undefined;
  };
  const files = IOUtils as unknown as Record<string, AnyCall>;
  for (const name of [
    "read",
    "readUTF8",
    "readJSON",
    "copy",
    "computeHexDigest",
  ])
    replace(files, name, (original) => async (...values) => {
      const refusal = refusalOf(values[0]);
      if (!refusal) return original(...values);
      refusal.met = true;
      throw deviceError(values[0]);
    });
  // A file that was moved away or replaced is another one at this path.
  for (const name of ["move", "remove", "write", "writeUTF8", "writeJSON"])
    replace(files, name, (original) => async (...values) => {
      const answer = await original(...values);
      const options = values[2] as { mode?: string } | undefined;
      if (name === "move") refusals.delete(String(values[1]));
      if (!/append/i.test(options?.mode ?? ""))
        refusals.delete(String(values[0]));
      return answer;
    });
  const { Sqlite } = ChromeUtils.importESModule(
    "resource://gre/modules/Sqlite.sys.mjs",
  ) as unknown as { Sqlite: Record<string, AnyCall> };
  replace(Sqlite, "openConnection", (original) => async (...values) => {
    const { path } = values[0] as { path: string };
    const refusal = refusalOf(path);
    if (refusal && !refusal.statement) {
      refusal.met = true;
      throw deviceError(path);
    }
    const connection = (await original(...values)) as object;
    return refusal ? failingConnection(connection, refusal) : connection;
  });
  return () => {
    for (const action of undo.reverse()) action();
  };
}

/**
 * A SUBSTITUTE for a file that the system cannot read: every way of Zotero to
 * its content (`IOUtils` and `Sqlite.openConnection`) rejects, until the file is
 * moved, removed or replaced. Moving and looking for the file work. With
 * `statement`, SQLite opens the file and every statement fails with that error.
 */
export function refuseReading(path: string, statement?: unknown): Obstacle {
  const refusal: Refusal = { active: true, met: false, statement };
  refusals.set(path, refusal);
  uninstall ??= installRefusals();
  const end = () => {
    releases.delete(end);
    if (refusals.get(path) === refusal) refusals.delete(path);
    if (refusals.size) return;
    uninstall?.();
    uninstall = undefined;
  };
  releases.add(end);
  return {
    real: false,
    lift: () => {
      refusal.active = false;
    },
    put: async () => {
      refusal.active = true;
    },
    met: () => refusal.met,
    end,
  };
}

/**
 * Runs `action` to its end and copies the store's folder at every step it
 * passes. Each copy is what a process killed at that step leaves behind.
 */
export async function killsDuring<T>(
  env: TestEnvironment,
  action: () => Promise<T>,
): Promise<{ shots: Shot[]; result: T }> {
  const shots: Shot[] = [];
  env.onStep = async (step) => {
    shots.push({ step, env: await copyOf(env) });
  };
  try {
    return { shots, result: await action() };
  } finally {
    env.onStep = undefined;
  }
}

/** The files of a kill at `before-copy-placed` and its copy's temporary name. */
export async function leftCopy(
  shots: Shot[],
  foreign: Map<string, Uint8Array>,
): Promise<{ env: TestEnvironment; copy: string }> {
  const at = shots.findIndex((shot) => shot.step === "before-copy-placed");
  const [earlier, names] = await Promise.all(
    [shots[at - 1], shots[at]].map(async ({ env }) =>
      [...(await temporaryFiles(env.directory, foreign)).keys()].filter(
        (name) => !/-(?:wal|journal)$/.test(name),
      ),
    ),
  );
  const added = names.filter((name) => !earlier.includes(name));
  assert.lengthOf(added, 1, "the new copy has a temporary name");
  return { env: shots[at].env, copy: added[0] };
}

/** Runs `action` and keeps what `look` finds on disk at every step it passes. */
export async function watched<T>(
  env: TestEnvironment,
  look: () => Promise<T>,
  action: () => Promise<unknown>,
): Promise<Map<StoreStep, T>> {
  const seen = new Map<StoreStep, T>();
  // An error of `look` belongs to the test. Passed on, it would fail the store.
  const failures: unknown[] = [];
  env.onStep = async (step) => {
    try {
      seen.set(step, await look());
    } catch (error) {
      failures.push(error);
    }
  };
  try {
    await action();
  } finally {
    env.onStep = undefined;
  }
  if (failures.length) throw failures[0];
  return seen;
}

export const stepsOf = (shots: Shot[]): StoreStep[] =>
  shots.map((shot) => shot.step);

/** Makes the store's next pass of `step` fail once. */
export function failAt(
  env: TestEnvironment,
  step: StoreStep,
  failure: unknown,
): void {
  env.onStep = async (passed) => {
    if (passed !== step) return;
    env.onStep = undefined;
    throw failure;
  };
}

/**
 * Real errors of the platform. A full disk cannot be produced in a test, so the
 * step rejects with the error that Zotero's platform reports for one.
 */
export const FAILURES: Record<string, () => Promise<unknown>> = {
  "a full disk (NS_ERROR)": async () =>
    Components.Exception(
      "No space left on the device",
      Cr.NS_ERROR_FILE_NO_DEVICE_SPACE,
    ),
  "a file error (DOMException)": async () => {
    const absent = PathUtils.join(await temporaryFolder(), "absent", "file");
    try {
      await IOUtils.read(absent);
    } catch (error) {
      return error;
    }
    throw new Error("Expected a missing file to be reported.");
  },
};
