/**
 * The contract of the import of the old JSON state (stage 1, package 2 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md, "Migration without loss"). The plan
 * owns the reasons; this file fixes the names and the points it leaves to the
 * code. The start of the runtime calls the import (`startTrackerRuntime` in
 * `runtime.ts`).
 *
 * Entry points, each in its own module beside this one:
 * - `importLegacyState(environment, state)` in `legacyImport.ts`
 * - `convertLegacyState(state): Iterable<ImportBatch>` in `legacyConversion.ts`
 * - `compareWithLegacyState(state, stored, leftOut): string[]` in
 *   `legacyComparison.ts`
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
  /**
   * The text of each backup that 0.21.0 made of the synced setting
   * `citationTrackerMonitoring` of the versions before the local folder, by the path of
   * the file in the old folder: `migration/legacy-synced-monitoring/<hash>/source.json`.
   * The reader of the state gives them while the preference `monitoringMigrationVersion`
   * is below 1 or missing, because the last of them may not have been merged. Otherwise,
   * and where there is none, the field is missing. A folder without `source.json`, empty or
   * with the unfinished `source.json.tmp`, is no backup and is passed over: 0.21.0 was
   * stopped before it touched the setting. A `source.json` that is there and cannot be read
   * rejects the read of the state.
   */
  settingBackups?: Record<string, string>;
  /**
   * What the components of this computer (the lists, the histories and the coverage) name
   * in a group, and Zotero does not have there now. A number is given again after a group
   * was left, so that a record can be one of another group.
   */
  notInZotero: NotInZotero;
}

/**
 * Keys as `<library number>:<Zotero key>`, each once. The reader of the state looks up, in
 * the Zotero that runs, every key that the components of this computer name in a library
 * of `libraries` that is not the user's own; one in the trash is there. The user's own
 * library keeps its number and is not looked up, and neither is a number that `libraries`
 * does not have, a backup or the synchronized document. A look that fails rejects the read
 * of the state: it is no answer.
 *
 * It loads nothing for the look: before Zotero starts a plugin, it has the keys of all
 * items and the collections of all groups (`Zotero.Items.init`,
 * `Zotero.Collections.loadAll`). The items themselves can be not loaded then, so the look
 * asks for their keys only (`getIDFromLibraryAndKey`; `getByLibraryAndKey` throws).
 */
export interface NotInZotero {
  /** Of papers: from the list of papers, the histories (in both formats) and the
   * coverage. */
  items: string[];
  /** From the list of collections. */
  collections: string[];
}

/** Why one record of the old state is left out. The first that applies. */
export type LeftOutReason =
  /** A record of this computer whose group is not certain: `libraries` has no path for its
   * number, or its key is in `notInZotero` and the synchronized document does not have
   * the same path (as a target, a coverage record or a history). */
  | "not-found"
  /** A decision of a backup, on or off, in whichever library, that what is taken over does
   * not have with the same value for the same paper or collection. */
  | "not-confirmed"
  /** A history that names no Zotero item. */
  | "no-item"
  /** The paper has histories of two OpenAlex works, or more, here and in the
   * synchronized document or both here. All of them are left out, and every coverage
   * record of the paper. A coverage that names another work than the only history is no
   * such case: both are kept, and the check of that paper reports it. */
  | "other-work";

/**
 * One record of the old state that the import leaves out. A field that has no value is
 * missing.
 */
export interface LeftOut {
  /** Where the record is: the component of the old state by its name in
   * `LocalStatePayload`, or a backup by its path as in `LegacyState.settingBackups`. */
  source: string;
  /** What it is: the monitoring of a paper or of a collection (in a backup also a
   * decision against it), a history or a coverage record. Two records of one paper can
   * have all other fields in common. */
  record: "paper" | "collection" | "history" | "coverage";
  /** Its key there: `<library number>:<Zotero key>` in a component of this computer, also
   * where the first format files a history under its work, and in a backup; the object
   * path in the synchronized document; the OpenAlex work of a history without an item. */
  key: string;
  /** The OpenAlex work of a history, and of a coverage record that names one. */
  work?: WorkId;
  /** The title that Zotero shows for the item, where it has it. Never one that only the
   * old state holds, and none for a collection. The import adds it
   * (`ImportEnvironment.titleOf`). */
  title?: string;
  reason: LeftOutReason;
}

/** What `convertLegacyState` gives: rows of the new store, and records of the old state
 * that have none. The list is for the import record and not for the store. */
export interface ImportBatch extends RecordBatch {
  leftOut?: LeftOut[];
}

/** Content of the import record in the store's folder. */
export interface ImportRecord {
  format: "citation-tracker-import";
  /** Version 1 is what 0.22.0 wrote: without `leftOut`, because it refused each state
   * that would have had an entry. Such a record still certifies a store, and there is
   * nothing to tell about it. */
  version: 2;
  /** The generation that the store and the entries come from. */
  generationId: string | null;
  revision: number;
  /** When the import ended, canonical UTC. */
  importedAt: string;
  /** Every record that was left out, once; empty in the ordinary case. */
  leftOut: LeftOut[];
}

/** Content of the receipt: the import record, and whether the user has been told. */
export interface ImportReceipt extends ImportRecord {
  /** When the message about `leftOut` had been shown, canonical UTC. Missing before that,
   * and for good where the list is empty. The import record never has it. */
  shownAt?: string;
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
  /** The old state fails its own validation, or a backup in `settingBackups` is not what
   * 0.21.0 writes: another envelope, or a folder whose name is not the SHA-256 of the
   * text (`sha256Hex`), however valid the text is. The one failure that is no refusal: two
   * histories of one item in the first format, which the old upgrade could not join
   * (`other-work`). */
  | "invalid-state"
  /** `recoveryPending`, or local histories that are missing or in the first format
   * beside a canonical state, which the old upgrade marks so: a manual sync has to
   * restore the history first. Also, from whoever reads the state and before it reads
   * anything of it: a library other than a feed still has a value in the synced
   * setting `citationTrackerMonitoring` of the versions before the local folder,
   * and the preference `monitoringMigrationVersion` is below 1 or missing. 0.21.0
   * has not taken these decisions over and has to be started once more. This holds
   * also for a computer with nothing else of the old version. */
  | "recovery-pending"
  /** `libraries` has no library of the user (`users/...`), whatever the state holds, or
   * one path for two. A single group that is missing is no refusal (`not-found`). */
  | "unknown-library";

/** The old state cannot be imported as it is. `convertLegacyState` throws it, and
 * so may the reader of the state that `importLegacyState` is given. */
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
  | "before-receipt"
  /** The user has seen the message, the receipt does not say so yet
   * (`LeftOutNotice.shown`). */
  | "before-note";

export interface ImportEnvironment extends StoreEnvironment {
  /** File beside the old generations that says the import is done. */
  receipt: string;
  /** The two pure functions, in production run by the local state worker. */
  worker: {
    convert(state: LegacyState): AsyncIterable<ImportBatch>;
    compare(
      state: LegacyState,
      stored: StoredState,
      leftOut: readonly LeftOut[],
    ): Promise<string[]>;
  };
  /** The title that Zotero shows for the item with this path, or undefined when it does
   * not have it. Asked for the entries of papers with the reason `other-work`, and with
   * `not-confirmed` where `libraries` has the number. Without this function, and where it
   * rejects, an entry has no title: that fails no import, and the other entries keep theirs.
   *
   * After Zotero's own start the items of a group are not loaded yet, and the title must be
   * there all the same. So this function loads the one item that it is asked for, and never
   * the library: `Zotero.Items.getByLibraryAndKeyAsync` gives the item with its primary data
   * only, and its title needs `loadDataType("itemData")` as well. */
  titleOf?(path: ObjectPath): Promise<string | undefined>;
  /** Rejecting here is a failure at that point. */
  importStep?(step: ImportStep): Promise<void>;
}

/** What the user has to be told, once. */
export interface LeftOutNotice {
  /** As in the store's folder; its list is not empty. */
  record: ImportRecord;
  /** The full path of the file that the list was read from, for the message: the receipt,
   * or the import record in the store's folder when the receipt could not be read. */
  path: string;
  /** To be called when the message has been shown: puts a whole receipt in place, `record`
   * with `shownAt`. When it rejects, the message is shown again at the next start, and
   * this start goes on. */
  shown(): Promise<void>;
}

export type ImportOutcome =
  /** The store is in place and was filled now. `leftOut` is there when the list is not
   * empty. */
  | { kind: "imported"; leftOut?: LeftOutNotice }
  /** It was imported before, or the receipt says so; nothing was imported. `leftOut` is
   * there when the receipt has a list that is not empty, and no `shownAt`; and when the
   * receipt cannot be read and the import record in the store's folder has such a list.
   * `unknown` is there instead, and only then, when the receipt and the store's folder are
   * there and neither record can be read: nobody knows then whether something was left out
   * and whether the user was told. There is nothing to note about it, so it has no
   * `shown`. */
  | { kind: "present"; leftOut?: LeftOutNotice; unknown?: true }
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
 * 2. The receipt exists, readable or not: `present`, and nothing is imported again. It is
 *    read only for what the user has not been told yet. Nothing is changed, also when the
 *    store's folder is missing: that is a loss, which the opening with `expectExisting`
 *    handles. A receipt that cannot be read (the read fails, or the content is not a whole
 *    receipt of version 2 or of version 1) does not say that the user was told. Then the
 *    import record in the store's folder counts: with a list that is not empty there is a
 *    notice, and its `shown` writes a new receipt. With an empty list or of version 1:
 *    `present`, and the receipt stays. When the folder is there, empty or not, and its
 *    record is missing, is not whole or its reading fails: `present` with `unknown`.
 *    Nothing is written, so that a record that can be read again later gives its exact
 *    list; until then each call says `unknown`. Without the folder: `present` alone.
 * 3. The store's folder exists and holds an import record, of this version or of
 *    version 1: the receipt is written with the content of that record, then `present`.
 *    It exists, empty or not, without a valid record: `unrecorded-store`, and it is left
 *    untouched.
 * 4. A folder under the temporary name is removed: nobody but the import has used
 *    it, and all it holds comes from the old state.
 * 5. The state is read and converted; what has no row in the store comes as `leftOut`
 *    and is not applied. A `LegacyStateError` of either is `refused`;
 *    the reader throws `recovery-pending` while an older setting waits (see there).
 *    Steps 2 and 3 come first, so a receipt or a store that is in place is not
 *    asked about again.
 * 6. A new store is opened in the folder with the temporary name, filled with
 *    `apply`, batch by batch, without an account and without a mark, and read back.
 *    The comparison gets the whole list as well, still without titles.
 *    Differences: the store is closed, the temporary folder removed, `different`.
 *    The stored unread counts are read before anything recounts them.
 * 7. `renewCopy`, then `close`. The entries get their titles.
 * 8. The record is written into the folder and flushed, the folder gets its final
 *    name without overwriting anything, and the receipt is written and flushed. A
 *    folder that has appeared in the final place meanwhile rejects the call and is
 *    left untouched; the new store must not end up inside it.
 *
 * The receipt, with or without `shownAt`, gets its place in one step (written beside it,
 * flushed and renamed): a kill leaves the whole old one or the whole new one, because a
 * cut one would say that all is done and hide what the user has not been told.
 *
 * Whoever opens the store afterwards passes `expectExisting`.
 */

/*
 * The message about `leftOut` or `unknown` of `ImportOutcome`. `startTrackerRuntime`
 * shows it after the import and before anything else: before it opens the store, so before
 * every check too. It waits until the user has closed it, and then calls `shown`; for
 * `unknown` it notes nothing, and the message comes at each start until a record can be
 * read. It is one `Services.prompt.alert`, as for each notice: no question and no choice. A
 * start that is stopped before it shows none, and the next start does.
 *
 * When the message cannot be shown (`alert` throws, or its text cannot be made), the start
 * ends there: `inert` with the reason `left-out-not-shown`. The store is not opened,
 * nothing is checked, `shown` is not called and no other message is tried; the next start
 * tries again. When only `shown` rejects, the user has read it: the start goes on.
 * `getString` does not throw for a message that it does not find: it gives back the name of
 * the message (`getLocaleID`). One such line is a text that cannot be made, and `alert` is
 * not called.
 *
 * The words are in the locale files, `tracker-store-left-out-<name>`, each a message of its
 * own. For `unknown` the text is `unknown` alone, and its `$path` is the folder of the old
 * state, in which the receipt is. For `leftOut` it is these, in this order, with an empty
 * line between two of them:
 *
 * - `rest`, always;
 * - `not-found`, `not-confirmed`, `no-item`, `other-work`: each when the list has the
 *   reason. `$papers` is how many papers it has for the reason, however many entries a
 *   paper has and whether they name it by number or by path; for `no-item` the number of
 *   histories. `$collections` is how many collections, also 0. The counts are given as
 *   text, so that no language puts a separator into them;
 * - `new-beginning`, after `other-work`;
 * - `titles`, when an entry has a title: `$titles` is up to five different ones, with "; "
 *   between two of them;
 * - `kept`, always: `$path` is `LeftOutNotice.path`.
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
 * What is not certain is left out, with one entry for each record, and all else is taken
 * over:
 * - `not-found`: each entry of the local lists, each local history and each local coverage
 *   record, by itself, whose library `libraries` does not name, or whose key `notInZotero`
 *   has. In the second case it is no such record when the canonical state has the path that
 *   the record has now, as a target, as a coverage record or as a history: then it is
 *   placed by the rules above, as if Zotero had it. What the canonical state has under any
 *   path is taken over all the same, and what stands under the path of a group that was
 *   left does not change what is said of the local entries.
 * - `not-confirmed`: of the backups in `settingBackups`, each entry in `papers` and in
 *   `collections`, on or off, whose library `libraries` does not name, or whose path does
 *   not have the same value in the rows: on and monitored, or off and expressly not
 *   monitored. A paper without a flag confirms nothing. Two backups are two sources. A
 *   value that 0.21.0 takes for empty has no entries.
 * - `no-item`: each of `unboundLegacySeeds`, and in the first format each history without
 *   `zoteroItem`.
 * - `other-work`: of what is left then, all histories of a paper that has them of more
 *   than one work, local and canonical, and all its coverage records, local and canonical.
 *   Its monitoring stays, by the rules above; without one the paper has no row. The
 *   entries of the first format are looked at before anything joins them, and with them the
 *   state is validated as if each paper had one history: any other failure is
 *   `invalid-state`.
 *
 * A batch holds at most a few thousand rows. The relationships of one paper may
 * span batches; its row with seed and start comes before them. The batches come
 * from the worker one after the other, not as one message; so do the entries, which may
 * come in any of them. The same state gives the same batches.
 */

/*
 * `compareWithLegacyState`: reads the old state on its own, without the code of
 * `convertLegacyState`, and names every difference in both directions (the first
 * 20, without titles): relationships, first seen, unread cards, stored unread
 * counts, seeds, starts, last checks with their counts, coverage, targets with their flags, a mark or
 * facts where none may be, and a card that is not listed. The parsers of the old
 * format may be shared. The store takes U+0000 and half surrogate pairs out of every
 * text, so the comparison takes them out of the expected ones, by lines of its own.
 *
 * It derives by itself, from the state alone, which records have to be on the list, and
 * names by its key each entry that is missing, that is there twice or without a reason in
 * the state, and that has another source, kind, work or reason. The order means nothing.
 * It neither expects a title nor names one.
 */
