/**
 * The contract of the local tracker store (stage 1, package 1 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md). The plan owns the reasons and the
 * rules; this file fixes the names and the points the plan leaves to the code.
 * Nothing in the plugin uses the store yet.
 *
 * Entry points, each in its own module beside this one:
 * - `openTrackerStore(environment, options?)` in `openTrackerStore.ts`
 * - `defaultStoreEnvironment()` in `storeEnvironment.ts`
 * - `readDeviceId(environment)` in `deviceMarker.ts`
 * - `areVersions(first, second)` in `workVersions.ts`
 * - `mergeRecords(first, second)` in `mergeRecords.ts`
 */

/** Fixed file names inside `StoreEnvironment.directory`. */
export const STORE_FILES = {
  database: "state.sqlite",
  /** The previous copy, written by SQLite itself (`VACUUM INTO`). */
  copy: "previous.sqlite",
  /** The change log since that copy. */
  log: "changes.log",
  /** Folder of files taken out of use. The store never deletes anything in it. */
  aside: "set-aside",
} as const;

/**
 * The change log: UTF-8 lines, each `<SHA-256 of the JSON text in lower-case
 * hex> <JSON text>` and a line feed. The first line is the `LogHeader`, every
 * other one a `LogEntry`. Entry numbers rise by one from `base + 1`. A
 * readable entry is known by its own number, an unreadable one by the entry before
 * it, or by `base` at the start. A last line without its line
 * feed is an incomplete entry, which nobody was told about.
 */
export interface LogHeader {
  format: "zotero-craft-changes";
  version: 1;
  /** The store this log belongs to; database and copy carry the same ID. */
  store: string;
  /** Change counter of the copy this log follows. */
  base: number;
}

/** One change made on this computer, with all it needs to be applied again. */
export interface LogEntry {
  n: number;
  /** Time of the change. */
  at: Timestamp;
  /** ID of its outbox entry, so that a recovery pushes it under the same one. */
  operationId: string;
  batch?: RecordBatch;
  /** The account was linked, left (null) or changed, or joined again: then it
   * names the one that was linked already. */
  account?: StoreAccount | null;
  move?: LoggedMove;
}

/**
 * Points at which a process can die or an operation can fail. The store awaits
 * `StoreEnvironment.step` at each of them with none of its own file operations
 * in flight, so the files on disk are then exactly what a kill would leave.
 *
 * `write`, `recordCheck`, `mark`, `moveLibrary`, `setAccount` and `rejoin` pass
 * the first three, `apply` the second and third, `acknowledge` none. `renewCopy`,
 * `moveLibrary` after its commit, a `setAccount` that leaves an account before
 * its own, creating a database and every opening pass the copy steps. A failure at any of them in an open store rejects the call
 * with a `StoreStoppedError` and stops the store; at `after-commit` the change is
 * kept all the same, and at a copy step of `setAccount` the account is unchanged.
 * A failure during an opening rejects the opening with that error. The next
 * opening starts from the files as they are.
 */
export type StoreStep =
  /** The transaction's rows are written, its log entry is not. */
  | "before-log"
  /** The log entry is flushed, the transaction is not committed. */
  | "before-commit"
  /** Committed, the caller has no answer yet. */
  | "after-commit"
  /** The gate passed and the log is applied; no new copy exists yet. */
  | "before-copy"
  /** The new copy is complete and checked, under a temporary name. */
  | "before-copy-placed"
  /** The new copy is flushed in its final place; the old log still exists. */
  | "before-new-log"
  /** Recovery: the rebuilt database is complete and checked, not in place. */
  | "before-set-aside"
  /** Recovery: the old database and its WAL are set aside. */
  | "before-rebuilt-placed"
  /** Recovery: the rebuilt database is in place. */
  | "after-rebuilt-placed";

/** What the store needs from outside. Tests replace all of it. */
export interface StoreEnvironment {
  /** `<Zotero data directory>/zotero-craft`. Created when missing. */
  directory: string;
  /** File of the machine-local device marker, outside `directory`. */
  deviceMarker: string;
  /** Current time in milliseconds. */
  now(): number;
  /** A new random lower-case UUID. */
  randomId(): string;
  /** Rejecting here is a failure at that point, never a successful step. */
  step?(step: StoreStep): Promise<void>;
}

/** Order: sequence, then writer by code unit. */
export interface Stamp {
  /** A positive safe integer. */
  sequence: number;
  /** The random ID one opening of a database drew at its first write. */
  writer: string;
}

/**
 * Canonical path of a Zotero object: `users/<id>/items/<KEY>`,
 * `groups/<id>/collections/<KEY>` and so on. Without a Zotero account the
 * library part is `users/local/<local key>`; such records are stored like any
 * other and never enter the outbox until `moveLibrary` has moved them. A work has
 * no path: its mark and facts always enter the outbox, also when only papers of a
 * local library cite it, because the mark holds for every paper it cites.
 */
export type ObjectPath = string;

/** Short upper-case OpenAlex ID such as `W123`: at most 18 digits, without a leading
 * zero. */
export type WorkId = string;

/** Canonical UTC timestamp, as `Date.prototype.toISOString` writes it, of a year from
 * 0001 to 9999. */
export type Timestamp = string;

/** A stamped value. The larger stamp wins; on a full tie see the field. */
export interface Stamped<T> {
  value: T;
  stamp: Stamp;
}

export interface Coverage {
  source: "openalex";
  identifier: string | null;
  status: "supported" | "temporarily-unavailable" | "unsupported";
  reason?:
    | "missing-doi"
    | "invalid-doi"
    | "openalex-not-found"
    | "source-excludes-item-type";
  assessedAt: Timestamp;
  nextRecheckAt?: Timestamp;
  seedOpenAlexId?: WorkId;
}

/** The last complete check of a paper. */
export interface CompleteCheck {
  at: Timestamp;
  totalCount: number;
  /** Known works the check did not return, sorted, without duplicates. */
  missing: WorkId[];
}

/** Facts a list shows and the version rule compares. `null` is unknown. */
export interface WorkFacts {
  title: string | null;
  /** Display name of the first author, as OpenAlex gives it. */
  firstAuthor: string | null;
  /** `YYYY-MM-DD`. */
  publicationDate: string | null;
  sourceId: string | null;
  sourceName: string | null;
  doi: string | null;
}

export interface CollectionRecord {
  path: ObjectPath;
  /** Full tie: monitored wins. */
  monitored: Stamped<boolean>;
}

export interface PaperRecord {
  path: ObjectPath;
  /** Full tie: monitored wins. */
  monitored?: Stamped<boolean>;
  /** Two different seeds for one path are a `StoreSeedConflictError`. */
  seed?: WorkId;
  /** Start of monitoring. The earliest wins. */
  startedAt?: Timestamp;
  /** Full tie: the shorter `missing`, then the larger canonical JSON. */
  lastCheck?: Stamped<CompleteCheck>;
  /** Full tie: the larger canonical JSON. */
  coverage?: Stamped<Coverage>;
}

export interface RelationshipRecord {
  paper: ObjectPath;
  work: WorkId;
  /** The earliest wins. */
  firstSeen: Timestamp;
  /** Unread at the import, whose first seen is the start of monitoring. Only the
   * import sets it: a check stores when it saw the work, because the baseline may
   * come later and could not take a flag back. Merged by OR. */
  alert: boolean;
}

export interface WorkRecord {
  id: WorkId;
  /** `value` is true for read. Full tie: unread wins. */
  mark?: Stamped<boolean>;
  /** Full tie: the larger canonical JSON. */
  facts?: Stamped<WorkFacts>;
}

/**
 * Rows in their merged form: what a log entry, an outbox entry, a pulled page
 * and the import all carry. Canonical JSON is `sortedJson` of syncPrimitives,
 * stringified; "larger" compares its UTF-8 bytes. Marks and facts may arrive
 * before their relationship. A relationship arrives with the seed of its paper or
 * after it: the merge refuses one whose paper has none once the papers of the batch
 * are merged, because nobody could say for which OpenAlex work it was found.
 */
export interface RecordBatch {
  collections?: CollectionRecord[];
  papers?: PaperRecord[];
  relationships?: RelationshipRecord[];
  works?: WorkRecord[];
}

/** What one user action or check changes. The store adds the stamp. */
export interface StoreChange {
  collections?: { path: ObjectPath; monitored: boolean }[];
  papers?: { path: ObjectPath; monitored?: boolean; coverage?: Coverage }[];
}

/** The linked account and the hosted document its cursor belongs to. */
export interface StoreAccount {
  id: string;
  documentId: string;
}

/** Library parts of object paths, such as `users/local/ab12CD34`. */
export interface LibraryMove {
  from: string;
  to: string;
}

/** A move as the log holds it. */
export interface LoggedMove extends LibraryMove {
  /**
   * The papers that stay under `from`, by their paths there, because each path has a
   * history of another work (`TrackerStore.moveLibrary`). A replay leaves exactly these
   * where they are and moves every other row, whatever the store holds that it begins
   * from: the row under `to` may have come with a pull, which is in no log. Without
   * names, as in every entry of 0.23.0 and before, it moves every row.
   */
  kept?: ObjectPath[];
}

/** The result of one finished OpenAlex citation check. */
export interface CheckResult {
  paper: ObjectPath;
  seed: WorkId;
  at: Timestamp;
  totalCount: number;
  /** False when the list of works is known to be partial. */
  complete: boolean;
  works: { id: WorkId; facts?: WorkFacts }[];
}

export interface CheckOutcome {
  /** This check set the start of monitoring. */
  baselineCreated: boolean;
  /** Works that had no relationship with the paper before. */
  newWorks: WorkId[];
  unreadCount: number;
}

/** Reserved for automatic Read at the lowest possible stamp. */
export const AUTOMATIC_WRITER = "00000000-0000-1000-8000-000000000000";

export interface SavedWork {
  work: WorkId;
  doi: string;
}

export interface MarkRequest {
  paper: ObjectPath;
  work: WorkId;
  read: boolean;
}

/** One card of a paper's citation list. */
export interface CitationView {
  work: WorkId;
  firstSeen: Timestamp;
  facts: WorkFacts | null;
  /** The flag is set, or first seen is later than the start of monitoring. */
  alert: boolean;
  /** The last complete check does not name the work as missing. */
  listed: boolean;
  /** Listed alert with an unread mark, or unmarked and not old. */
  unread: boolean;
  setAside: "saved" | "old" | null;
  /** Versions of this work that are listed for the same paper, sorted. */
  versions: WorkId[];
  /** A saved work's other DOIs, including versions outside this list. */
  versionDois?: string[];
}

export interface PaperSummary {
  path: ObjectPath;
  monitored: boolean;
  seed: WorkId | null;
  startedAt: Timestamp | null;
  lastCheck: { at: Timestamp; totalCount: number } | null;
  coverage: Coverage | null;
  /** Relationships of the paper, listed or not. */
  knownCount: number;
  /** Unread cards. */
  unreadCount: number;
}

/** What waits to be pushed, in the order in which it was made. A batch may hold an
 * empty array for a kind without rows. */
export type OutboxEntry = {
  /** The ID of the log entry that made it. */
  operationId: string;
} & (
  | { batch: RecordBatch; whole?: undefined }
  /**
   * The whole state, from linking and from `rejoin`. It holds no rows: the
   * caller reads them with `page` and acknowledges the entry after the last
   * page. It is always the oldest entry; whatever changes meanwhile has an entry
   * of its own behind it.
   */
  | { whole: true; batch?: undefined }
);

/**
 * How far an accepted push may move the cursor: `from` is the revision of the
 * account before it, `to` the one after it, both as `cursor` holds them.
 */
export interface CursorAdvance {
  from: string;
  to: string;
}

/** One page of the whole state. */
export interface RecordPage {
  batch: RecordBatch;
  /** Where the next page begins, for `page` alone to read. Null when nothing
   * follows. */
  next: string | null;
}

/**
 * The sums over the rows that can enter the outbox, equal to those of the
 * server's `summary` for the same rows: every value is reduced modulo
 * 2,147,483,647 by itself and the sums are not, an empty sum is 0, and a time
 * (in milliseconds) before 1970 keeps its negative remainder. Rows of a library
 * without a Zotero account do not count, nor do papers and works of which only
 * the path or the ID is known.
 */
export interface RecordSums {
  collections: { rows: number; monitored: number; monitoredSequence: number };
  papers: {
    rows: number;
    monitored: number;
    monitoredSequence: number;
    lastCheckSequence: number;
    coverageSequence: number;
    /** Of the numbers behind the `W`. */
    seed: number;
    startedAt: number;
  };
  relationships: {
    rows: number;
    alerts: number;
    firstSeen: number;
    work: number;
  };
  works: {
    rows: number;
    read: number;
    markSequence: number;
    factsSequence: number;
    work: number;
  };
}

/** The sums with the cursor and the outbox of the same snapshot. */
export interface StoreSummary extends RecordSums {
  cursor: string | null;
  /** Number of entries in the outbox. */
  pending: number;
}

/**
 * An open store. Every method is serialized: one transaction at a time, in
 * call order. A write that resolves is in the database and in the log, both
 * flushed. One that rejects has changed no visible state, except after a
 * `StoreStoppedError`, when the next opening decides.
 *
 * `write`, `recordCheck` and `apply` remove from every text what the server
 * cannot hold, U+0000 and half surrogate pairs, before they compare it with the
 * stored one. Of a coverage and of facts they keep only the fields named here.
 */
export interface TrackerStore {
  /** One transaction, one stamp. Values equal to the stored ones are left out;
   * with nothing left, nothing is written and no stamp is used. */
  write(change: StoreChange): Promise<void>;
  /**
   * A paper without `startedAt` gets its baseline from its first complete check:
   * its seed, start and first seen come from that check. A later find is first
   * seen at that check or 1 ms after the start if this clock is behind. The
   * time alone makes it an alert: if the baseline for that start arrives later
   * and includes the work, its earlier first seen wins.
   * Only a complete check replaces the last complete check. An incomplete check of
   * a paper without a baseline is a `StoreInputError`. Facts are written only where
   * they differ from the stored ones. The log and the outbox name the seed with
   * the paper in every batch that holds its row or relationships of it, also
   * when the store knows the seed: relationships carry none, and the server has
   * to see for which work they were found.
   */
  recordCheck(check: CheckResult): Promise<CheckOutcome>;
  /**
   * Marks the clicked work, with a new stamp also when it already holds that
   * value, because the mark of a version may be newer. Resolves to false and
   * writes nothing unless the card is an unread one (`read: true`) or a listed
   * alert that counts as read (`read: false`) at that moment: a delayed click
   * takes effect only while the card is in the state it was shown in.
   */
  mark(request: MarkRequest): Promise<boolean>;
  /** Every work with a DOI and no mark of its own, even when unlisted. */
  unmarkedWorks(): Promise<SavedWork[]>;
  /** One logged change for the matches that still have this DOI and no mark. */
  markSaved(works: SavedWork[]): Promise<void>;
  /**
   * Merges foreign rows with their own stamps: a pulled page or an import.
   * They enter neither the log nor the outbox, because a later pull brings them
   * again. An import has no such source: it is finished only after `renewCopy`.
   * `cursor` is stored in the same transaction. Later stamps of this store are
   * larger than every stamp merged.
   */
  apply(batch: RecordBatch, cursor?: string): Promise<void>;
  /** Makes a new copy, checks that it is a valid database, puts it in place of
   * the old one and begins a new log. If the check fails, the call fails, the old
   * copy and the log stay as they are and the store stops; the next opening
   * decides. The same holds for `moveLibrary` and for a `setAccount` that leaves
   * an account. */
  renewCopy(): Promise<void>;
  /**
   * Moves every path of a library, for a user who signed in to Zotero. Rows
   * that exist at both paths are merged. The moved rows enter the outbox. It
   * ends with a new copy, so that the copy's paths match again.
   *
   * A paper that has a history under both paths, of different works, is not moved: its
   * row and its relationships stay under `from`, and those under `to` stay as they are.
   * Only its monitoring is merged into the row under `to`, by the stamps, and enters the
   * outbox with it. The log entry names these papers (`LoggedMove`). Only the rows of the
   * store decide, so the same holds for a later move.
   *
   * A move that has nothing to change writes nothing: no log entry, no new copy. The kept
   * rows call for one at every start.
   */
  moveLibrary(move: LibraryMove): Promise<void>;

  paper(path: ObjectPath): Promise<PaperSummary | undefined>;
  summaries(): Promise<PaperSummary[]>;
  citations(path: ObjectPath): Promise<CitationView[]>;
  collections(): Promise<{ path: ObjectPath; monitored: boolean }[]>;
  /** Everything, each array sorted by its key: for comparison and export. */
  records(): Promise<RecordBatch>;
  /** Counts every unread card again, corrects the stored counts and returns
   * the paths whose stored count was wrong. */
  recountUnread(): Promise<ObjectPath[]>;

  /** The linked account, or null. Without one no outbox is kept. */
  account(): Promise<StoreAccount | null>;
  cursor(): Promise<string | null>;
  /**
   * A logged change, so that a recovery never brings an earlier link back by
   * itself.
   * Linking puts one entry `whole` into the outbox, also when the store is
   * empty. Leaving an account, also for another one or another document ID, makes
   * a new copy first, then empties outbox and cursor; the state stays. The
   * account that is linked already changes nothing.
   */
  setAccount(account: StoreAccount | null): Promise<void>;
  /**
   * Joins the linked account again: a logged change that names it once more, with
   * no cursor and one new entry `whole` in place of the outbox, whose rows are
   * all in the pages. It makes no new copy, because no account is left. Without a
   * linked account it is a `StoreInputError`.
   */
  rejoin(): Promise<void>;
  /**
   * The oldest pending entries, in order, as long as they hold at most `rows`
   * rows of all kinds together, and at least one entry when any is pending. An
   * entry `whole` counts as no row.
   */
  outbox(rows: number): Promise<OutboxEntry[]>;
  /**
   * At most `limit` rows of the state by their keys, papers before relationships,
   * by the rule of the outbox: nothing of a library without a Zotero account, and
   * no paper or work of which only the path or the ID is known. `after` is null
   * for the first page and then the `next` of the page before. Every row that
   * exists from the first page to the last is in exactly one of them. A page
   * holds the rows as they are when it is read. On top of these it has the rows of
   * the papers of its relationships, each paper once: they count neither towards
   * `limit` nor for `next`. A limit of 0 is a `StoreInputError`.
   */
  page(after: string | null, limit: number): Promise<RecordPage>;
  /**
   * Removes entries that the server has accepted. With `advance`, the same
   * transaction moves the cursor to `advance.to`, but only if it stands at
   * `advance.from`, where no cursor counts as "0", and every one of
   * `operationIds` was still in the outbox: after `rejoin` or a new link, "0"
   * alone would not tell the old answer from a new one. Otherwise, and without
   * any ID, the cursor stays, the entries found go all the same, and the next
   * pull brings everything. IDs that are no array of texts, and an `advance`
   * whose two ends are no texts, are a `StoreInputError` and change nothing.
   */
  acknowledge(operationIds: string[], advance?: CursorAdvance): Promise<void>;
  summary(): Promise<StoreSummary>;

  /** Set once an append, a commit or a copy step has failed. Reads still work,
   * writes reject with a `StoreStoppedError` until the store is closed and
   * opened again. */
  readonly stopped: boolean;
  /** Finishes the running transaction, closes the database and releases the
   * claim. The store also registers this as a shutdown blocker. Idempotent. */
  close(): Promise<void>;
}

/** What can be brought back from the copy and the log. */
export interface Restorable {
  /** Time of the newest logged change that can be restored, or of the creation of
   * the store. Pulled rows do not count: they come back with the next pull. */
  date: Timestamp;
  papers: number;
  /** Changes of the log that would be applied to the copy. */
  changes: number;
  /** The link the restored store would have, to be shown before the user
   * confirms: records alone do not show that an account was left. */
  account: StoreAccount | null;
  /** False when something that was acknowledged may be missing. */
  complete: boolean;
}

export type StopReason = Extract<StoreOpening, { kind: "stopped" }>["reason"];

export type StoreOpening =
  | {
      kind: "open";
      store: TrackerStore;
      /** Set when the database was rebuilt: a pull has to follow. */
      recovered?: Restorable;
    }
  /** Not damage: nothing was changed. */
  | {
      kind: "stopped";
      reason:
        | "already-open"
        | "locked"
        | "no-access"
        | "disk-full"
        | "io-error"
        | "newer-schema";
      error?: unknown;
    }
  /** The user decides. Nothing was changed yet. The claim is held until one of
   * the functions has been called. */
  | {
      kind: "choice";
      problem:
        "damaged" | "missing" | "older" | "incomplete-log" | "unreadable";
      restorable?: Restorable;
      /** Present with `restorable`. */
      restore?(): Promise<StoreOpening>;
      /** Sets every existing file aside and creates an empty database. */
      startEmpty(): Promise<StoreOpening>;
      /** Releases the claim and changes nothing. */
      cancel(): Promise<void>;
    };

export interface OpenOptions {
  /** The caller knows that a database was created here before (the receipt or the directory exists), so a missing one is a loss and not a first start. A copy or a
   * log beside a missing database says the same. */
  expectExisting?: boolean;
}

/*
 * The startup gate, in this order. It examines everything before it changes
 * anything. The claim is per process and directory and holds across separate
 * loads of the plugin in one Zotero; a second opening is
 * `stopped: already-open`.
 *
 * The log is complete for a file (database or copy) when it belongs to the same
 * store and no entry above that file's change counter is missing or damaged. A
 * missing log is not complete. An incomplete last entry does not count. Entries
 * connect to a file when the log belongs to the same store, they are above the
 * file's change counter and none between is missing or damaged. Only those are
 * applied to it: it holds the others already, and an account change or a move must
 * not happen twice.
 *
 * 1. A lock, a missing permission, a full disk or a newer schema (a readable
 *    `PRAGMA user_version` above this one, whatever else the file shows):
 *    `stopped`. Any other error of the system or of SQLite's
 *    file access (`SQLITE_IOERR`) that keeps the gate from examining a file says
 *    nothing about the file: it is no damage, and no recovery runs by itself.
 *    When the readable files give something to restore, it is a `choice` with the
 *    problem "unreadable"; otherwise `stopped` ("io-error"). If the database is
 *    the unreadable file, `restore` rebuilds as in step 3. If the copy or the log
 *    is, it goes on with a valid database that is not older than a readable copy,
 *    and the entries that connect, with `complete: false`. When the database is
 *    then itself damaged, missing or older, `restore` rebuilds as in step 3 from
 *    the files that can be read. The unreadable file is set aside, never deleted.
 *    `cancel` leaves everything for the next start.
 *    SQLite's own finding that a file is malformed or no database is damage.
 * 2. A missing database without a copy, a log or `expectExisting`: a first
 *    start. Database, copy and log are created. Without `expectExisting`, a
 *    database without changes or records is a first start that was interrupted,
 *    and is finished, when there is no log and either no copy or an equally
 *    empty one of the same store. A new database gets its final name only when
 *    it is complete, so a first start that fails or is killed before that leaves
 *    no database, and the next start is a first start again. A WAL or journal
 *    file without its database counts like a copy or a log: the database is
 *    missing.
 * 3. Recovery, when the database
 *    - fails `PRAGMA integrity_check` or the strict validation ("damaged"),
 *    - is missing ("missing"), or
 *    - is older than the valid copy ("older"): its change counter is lower, or it
 *      belongs to another store. The counter alone decides; the contents of two
 *      valid files are not compared.
 *    With a valid copy, a log complete for it, and an account linked after the
 *    log's entries, it runs by itself. Otherwise: `choice`.
 *    It rebuilds a new file from the copy and the entries that connect, through
 *    the normal merge; without a valid copy, `restore` applies the readable
 *    entries to an empty database, with `complete: false`. It sets the old
 *    database aside together with its WAL file, in one folder also when a kill
 *    falls between the moves (unless that file could not be copied there first),
 *    and puts the new file in place
 *    last. No WAL file of another database may
 *    lie beside it. No row is taken from the old database.
 * 4. A valid database that is not older, with a log that is complete for it: the
 *    entries above its counter are applied through the merge and the start goes
 *    on, also when the copy is missing or damaged.
 * 5. A valid database that is not older, with a log that is not: `choice` with
 *    "incomplete-log", or with "older" when a log of the same store begins above
 *    the database's counter. `restore` goes on with this database and the entries
 *    that connect; nothing was rebuilt, so `recovered` is not set.
 * 6. A new copy is made and checked, replaces the old one, and then a new log
 *    begins.
 *
 * The strict validation covers at least the table `meta(key, value)`: a database
 * whose row `store`, the store's ID, is missing or no UUID is damaged.
 *
 * While an account is linked, entries above the counter of the file they are
 * applied to also enter the outbox, and a rebuilt file keeps the outbox of the
 * copy. An entry that names an account replaces that outbox by the one entry
 * `whole`, one that leaves the account by none, and both take the cursor away, as
 * the change itself did. Damaged databases and copies, and replaced logs that were
 * not complete for the file they were applied to, go to the folder set aside.
 *
 * An opening or a call that fails removes its own temporary files as far as it
 * can. Of those that a kill left, the next opening that ends with an open store
 * moves a copy under its temporary name, together with its side files, to the
 * folder set aside, because it may hold a change that the other files lack, and
 * removes the others, after step 6. They are recognised by the exact form of the
 * names the store gives them, including SQLite's side files of those names that are databases;
 * every other file stays. A failure of this clean-up does not fail the opening.
 */

/*
 * `readDeviceId`: a missing or unreadable marker is replaced by a new random ID.
 * If it cannot be written, the call rejects.
 */

/** Input that breaks this contract. Nothing was written. */
export class StoreInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreInputError";
  }
}

/** One item path with two different OpenAlex works. Nothing was written. */
export class StoreSeedConflictError extends Error {
  constructor(public readonly paper: ObjectPath) {
    super(`Conflicting OpenAlex seed IDs for ${paper}.`);
    this.name = "StoreSeedConflictError";
  }
}

/** The store accepts no more writes until it is closed and opened again. */
export class StoreStoppedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StoreStoppedError";
  }
}

/*
 * Version rule (`areVersions(first: WorkFacts, second: WorkFacts): boolean`,
 * symmetric), where the plan leaves room:
 *
 * - Titles: markup tags and entities removed, NFKD without combining marks,
 *   lower case, every run of other characters than letters and digits is one
 *   space. "Not generic" counts the words and the letters of that form; a
 *   script without spaces (Han, Hiragana, Katakana, Thai) needs eight of its
 *   characters instead.
 * - Authors: the same normalization, word by word. With a comma the family name
 *   is the part before it, otherwise the last word. Given names agree when both
 *   have equally many words and each pair is equal or one is the single-letter
 *   initial of the other, or when one of them is nothing but a single initial
 *   and the other's first word begins with it. No given name: no pair.
 * - Dates: the later one is at most the same day three years after the earlier
 *   one. Anything but a real `YYYY-MM-DD` is unknown.
 * - Source: two known IDs decide; otherwise two known names, normalized like
 *   titles. Where neither can be compared, a source is missing.
 */
