/**
 * The contract of the import of the old JSON state (stage 1, package 2 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md, "Migration without loss"). The plan
 * owns the reasons; this file fixes the names and the points it leaves to the
 * code. Nothing in the plugin calls the import yet.
 *
 * Entry points, each in its own module beside this one:
 * - `importLegacyState(environment, state)` in `legacyImport.ts`
 * - `convertLegacyState(state): Iterable<RecordBatch>` in `legacyConversion.ts`
 * - `compareWithLegacyState(state, stored): string[]` in `legacyComparison.ts`
 *
 * The last two are pure and run in the local state worker:
 * `LocalStateWorkerClient.legacyImport()` gives them as `ImportEnvironment.worker`
 * and does not pass the whole state or all rows in one message.
 */
import type { LocalStatePayload } from "../localStateFiles";
import type {
  ObjectPath,
  RecordBatch,
  StoreEnvironment,
  WorkId,
} from "./contract";

/** Added to the name of `StoreEnvironment.directory`: the folder beside it in
 * which the new store is built. Only the import uses it. */
export const IMPORT_FOLDER_SUFFIX = ".importing";

/** The import record inside the store's folder. It is written before the folder
 * gets its final name, so a folder with that name and this file is complete. */
export const IMPORT_RECORD_FILE = "import.json";

/** Writer of every stamp the old state does not hold. It is fixed, so that two
 * computers that import the same state write the same rows. */
export const IMPORT_WRITER = "00000000-0000-4000-8000-00000000c17e";

/** One verified generation of the old state. */
export interface LegacyState {
  payload: LocalStatePayload;
  generationId: string | null;
  revision: number;
  /** Library part of the object paths by library ID, as
   * `Zotero.URI.getLibraryPath` gives it: `users/<id>`, `groups/<id>` or
   * `users/local/<key>`. */
  libraries: Record<string, string>;
}

/** Content of the import record and of the receipt. */
export interface ImportRecord {
  format: "citation-tracker-import";
  version: 1;
  generationId: string | null;
  revision: number;
  /** When the import ended, canonical UTC. */
  importedAt: string;
}

/** What the new store holds, read back through its interface. */
export interface StoredState {
  /** `TrackerStore.records()` */
  records: RecordBatch;
  /** Per paper, from `TrackerStore.citations()`: the cards that are unread and
   * the ones that are not listed. Papers without either may be left out. */
  cards: { paper: ObjectPath; unread: WorkId[]; unlisted: WorkId[] }[];
  /** `unreadCount` of every paper, from `TrackerStore.summaries()`. */
  unreadCounts: Record<ObjectPath, number>;
}

/** Why nothing was imported. */
export type ImportRefusal =
  /** The old state fails its own validation. */
  | "invalid-state"
  /** `recoveryPending`, or local histories that are missing or in the first format
   * beside a canonical state, which the old upgrade marks so: a manual sync has to
   * restore the history first. */
  | "recovery-pending"
  /** Histories without a Zotero item. */
  | "unbound-history"
  /** `libraries` has no path for a library the state names, or one path for two. */
  | "unknown-library"
  /** The local and the canonical history of one item have different OpenAlex works.
   * A coverage that names another work than the history is no conflict here: both
   * are kept, and the check of that paper reports it, as in the old plugin. */
  | "seed-conflict";

/** The old state cannot be imported as it is. `convertLegacyState` throws it. */
export class LegacyStateError extends Error {
  constructor(
    public readonly reason: ImportRefusal,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LegacyStateError";
  }
}

/**
 * Points at which a process can die or an operation can fail. The import awaits
 * `ImportEnvironment.importStep` at each with no file operation in flight.
 * Opening, filling and copying the store pass its own steps as well.
 */
export type ImportStep =
  /** Every row is applied, nothing is compared yet. */
  | "before-compare"
  /** The store is closed and complete, without its import record. */
  | "before-record"
  /** The record is flushed, the folder still has its temporary name. */
  | "before-rename"
  /** The folder has its final name, the receipt does not exist yet. */
  | "before-receipt";

export interface ImportEnvironment extends StoreEnvironment {
  /** File beside the old generations that says the import is done. */
  receipt: string;
  /** The two pure functions, in production run by the local state worker. */
  worker: {
    convert(state: LegacyState): AsyncIterable<RecordBatch>;
    compare(state: LegacyState, stored: StoredState): Promise<string[]>;
  };
  /** Rejecting here is a failure at that point. */
  importStep?(step: ImportStep): Promise<void>;
}

export type ImportOutcome =
  /** The store is in place and was filled now. */
  | { kind: "imported" }
  /** It was imported before, or the receipt says so; nothing was imported. */
  | { kind: "present" }
  /** Nothing is in the final place that was not there before. */
  | { kind: "refused"; reason: ImportRefusal; error: LegacyStateError }
  /** The new store differs from the old state. `differences` is not empty. */
  | { kind: "different"; differences: string[] }
  /** A folder without a valid import record is in the final place. It stays. */
  | { kind: "unrecorded-store" }
  /** An import for this folder is running in this Zotero. */
  | { kind: "already-running" };

/*
 * `importLegacyState`, in this order. Any other failure rejects the call, and the
 * next call starts again. The old state is only read.
 *
 * 1. It takes a claim per process and folder, as the store's gate does, and keeps
 *    it until it settles. With the claim taken: `already-running`.
 * 2. The receipt exists, readable or not: `present`. Nothing else is looked at or
 *    changed, also when the store's folder is missing: that is a loss, which the
 *    opening with `expectExisting` handles.
 * 3. The store's folder exists and holds an import record: the receipt is written
 *    with the content of that record, then `present`. It exists, empty or not,
 *    without a valid record: `unrecorded-store`, and it is left untouched.
 * 4. A folder under the temporary name is removed: nobody but the import has used
 *    it, and all it holds comes from the old state.
 * 5. The state is converted. A `LegacyStateError` is `refused`.
 * 6. A new store is opened in the folder with the temporary name, filled with
 *    `apply`, batch by batch, without an account and without a mark, and read back.
 *    Differences: the store is closed, the temporary folder removed, `different`.
 *    The stored unread counts are read before anything recounts them.
 * 7. `renewCopy`, then `close`.
 * 8. The record is written into the folder and flushed, the folder gets its final
 *    name without overwriting anything, and the receipt is written and flushed. A
 *    folder that has appeared in the final place meanwhile rejects the call and is
 *    left untouched; the new store must not end up inside it.
 *
 * Whoever opens the store afterwards passes `expectExisting`.
 */

/*
 * `convertLegacyState`: the rows of both sources, by object path. The canonical
 * state is the source with stamps and can hold papers the local components lack;
 * the local components can hold papers the canonical state lacks, all of them
 * when it is empty.
 *
 * - Histories: the union of the known works, the earliest start, the latest check
 *   with its count (at the same time the canonical one). A missing count is the
 *   number of known works after the union.
 * - Each relationship takes the paper's start as first seen. `alert` is set when
 *   either source holds the work as unread for this paper, and only then.
 * - `lastCheck.value.missing` is empty. No mark and no facts are written.
 * - Targets: every canonical one with its flag, also false ones; a paper or
 *   collection of the local lists is monitored. When they differ, monitored wins,
 *   with the stamp of the local entry. A canonical path stays also when `libraries`
 *   does not name its library.
 * - Coverage: the one assessed later; at the same time the canonical one.
 * - Stamps: a canonical value keeps its own, with `deviceId` as the writer. Every
 *   other value has `IMPORT_WRITER` and the milliseconds of its own time:
 *   `addedAt`, `assessedAt`, the last check.
 * - Titles, names and `addedAt` are not taken over: Zotero holds the first two, and
 *   nothing shows the third.
 *
 * A batch holds at most a few thousand rows. The relationships of one paper may
 * span batches; its row with seed and start comes before them. The batches come
 * from the worker one after the other, not as one message. The same state gives
 * the same batches.
 */

/*
 * `compareWithLegacyState`: reads the old state on its own, without the code of
 * `convertLegacyState`, and names every difference in both directions (the first
 * 20, without titles): relationships, first seen, unread cards, stored unread
 * counts, seeds, starts, last checks with their counts, coverage, targets with their flags, a mark or
 * facts where none may be, and a card that is not listed. The parsers of the old
 * format may be shared. The store takes U+0000 and half surrogate pairs out of every
 * text, so the comparison takes them out of the expected ones, by lines of its own.
 */
