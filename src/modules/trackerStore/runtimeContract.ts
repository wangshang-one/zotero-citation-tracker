/**
 * The contract of stage 1, package 3 of doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md:
 * the plugin working on the local store, behind a build switch that is on in
 * every build the user gets. The plan owns the reasons; this file fixes the
 * names and the points the plan leaves to the code.
 *
 * Entry points:
 * - `trackerStoreEnabled()` in `src/utils/trackerStoreSwitch.ts`. It reads the
 *   esbuild define `__trackerStore__`, which is false only for the tests of the
 *   old state that `zotero-plugin.config.ts` names;
 *   `scripts/check-production-bundle.mjs` refuses a packed build without the
 *   store. The tests with it are in `test/trackerStore/`.
 * - `startTrackerRuntime(environment)`, `stopTrackerRuntime()` and
 *   `trackerRuntime()` in `runtime.ts` beside this file.
 *
 * With the switch off nothing here runs and no store file is created. With it
 * on, the JSON local-state service, hosted v2 sync with its session restore,
 * Realtime, and the v2 import and export commands are not started or offered;
 * the existing module functions below answer from the runtime instead of the
 * JSON state:
 * - synchronous readers, from `TrackerRuntime.projection`:
 *   `getCitationStatusForItem`, `isPaperDirectlyMonitored`,
 *   `isCollectionDirectlyMonitored`, `getMonitoredPaperRefs`,
 *   `getMonitoredCollectionRefs`, `getCitationCoverageRecord`,
 *   `shouldSkipAutomaticCitationCheck`, the collection badges and the column;
 * - asynchronous readers, from `TrackerRuntime.citations`: the results dialog,
 *   the map pane, the latest-unread entries of the menu and the read API;
 * - writers, through `TrackerRuntime`: `setPapersMonitored`,
 *   `setCollectionsMonitored`, `removeMonitoredPaperRef`,
 *   `removeMonitoredCollectionRefs`, `recordCitationCoverageSuccess`,
 *   `recordCitationCoverageUnavailable` (`write`), `recordCitationChecks`
 *   (`recordCheck`, one per paper), `markCitationRead`, `markCitationUnread`
 *   (`mark`). Session undo (`canUndoCitationRead`) is gone under the switch:
 *   Mark as Unread is offered on every listed alert that counts as read.
 */
import type {
  CheckOutcome,
  CheckResult,
  CitationView,
  CursorAdvance,
  LibraryMove,
  MarkRequest,
  ObjectPath,
  OutboxEntry,
  PaperSummary,
  RecordBatch,
  RecordPage,
  StopReason,
  StoreAccount,
  StoreChange,
  StoreEnvironment,
  StoreOpening,
  StoreSummary,
  TrackerStore,
} from "./contract";
import type {
  ImportEnvironment,
  ImportOutcome,
  LegacyState,
} from "./legacyImportContract";
import type { ChooseImport } from "./settingsContract";

/** What the runtime needs from outside. Tests replace all of it. */
export interface RuntimeEnvironment {
  /** For `openTrackerStore`; the same directory as `importer`. */
  store: StoreEnvironment;
  /** For `importLegacyState`. */
  importer: ImportEnvironment;
  /**
   * The old state, read only when an import actually converts (after the
   * receipt and the folder record were checked), through the read-only worker
   * path, never through the JSON local-state service, which writes. Library
   * paths come from `Zotero.URI.getLibraryPath`.
   */
  loadLegacyState(): Promise<LegacyState>;
  /**
   * Asks the user about a `choice` opening and resolves to the answer. The
   * runtime then calls the matching function of the opening; at shutdown it
   * calls `cancel` instead and ignores a later answer.
   */
  choose(
    opening: Extract<StoreOpening, { kind: "choice" }>,
  ): Promise<"restore" | "empty" | "cancel">;
  /**
   * Asks the user about an import that is `refused` or `different`, or whose old
   * state cannot be read. A question that rejects counts as `cancel`; at shutdown
   * a later answer is ignored. Without this function only `notify` tells of it.
   */
  chooseImport?: ChooseImport;
  /** One message to the user. */
  notify(message: RuntimeNotice): void;
  /**
   * Called with the acquired store before the library move and the first
   * projection read, inside the start's cleanup: when the start fails after
   * this point, the store is closed again. Tests use it to inject failures;
   * the production environment leaves it out.
   */
  onStoreOpened?(store: TrackerStore): void;
  /**
   * Begins the synchronization, last in a start, with the active runtime and the
   * answer of `readDeviceId`. `stopTrackerRuntime` calls `stop` first, while writes
   * are still admitted. When it throws, the runtime runs without it.
   */
  synchronize?(runtime: TrackerRuntime, deviceId: string): { stop(): void };
}

export type RuntimeNotice =
  /** `failed`: `importLegacyState` rejected; the next start tries again. */
  | {
      kind: "import-failed";
      outcome: ImportOutcome | { kind: "failed"; error: unknown };
    }
  /** `failed`: the opening, or the first read after it, was rejected. The error itself, or
   * the reason of a `stopped`, is in Zotero's log; the message names neither. */
  | { kind: "store-stopped"; reason: StopReason | "failed" }
  | { kind: "recovered" }
  | { kind: "writes-stopped" }
  /** A projection refresh failed while the store still takes writes: the
   * projection is suspended until a later reread succeeds. */
  | { kind: "refresh-failed"; reason: string };

/**
 * `startTrackerRuntime`, in this order:
 * 1. `importLegacyState(importer, ...)` with the old state handed over lazily.
 *    `refused`, `different` or an old state that cannot be read: `chooseImport`,
 *    then the import again (`retry`), the import of the empty old state
 *    (`without`) or `inert` with nothing opened or written (`cancel`).
 *    `unrecorded-store` and any other rejection: `inert`, nothing opened or
 *    written, `notify(import-failed)`. `already-running`: `inert`, quiet
 *    (another load of the plugin is starting).
 *    For `imported` or `present` with `leftOut` or `unknown`: the message about it
 *    (`legacyImportContract.ts`), before anything is opened. When it cannot be
 *    shown: `inert` with the reason `left-out-not-shown`, quiet.
 * 2. For `imported` or `present`: `openTrackerStore(store, { expectExisting:
 *    true })`. `stopped: already-open`: `inert`, quiet. Other `stopped`
 *    and a rejection: `inert` with `notify(store-stopped)`. `choice`: `choose`, then the
 *    matching function, and step 2 continues with its result; `cancel`:
 *    `inert`. `open` with `recovered`: `notify(recovered)`.
 * 3. A confirmed move of a local library to an account path
 *    (`TrackerStore.moveLibrary`) before the projection is exposed. Papers that it
 *    leaves under the local path call for it at every start; it writes nothing then.
 * 4. The projection is filled from `summaries()` and `collections()`; then
 *    `running`. Never a fallback to the JSON state.
 *    Before `running`, while Zotero is signed in: the message about the papers that have a
 *    history under the local path of the own library too, by `Services.prompt.alert` with
 *    the texts `tracker-store-two-lists-*` (`rest`, `kept`, and `titles` when a paper has
 *    a title; an empty line between them). The error console names all of them with both
 *    works. The preference `trackerTwoListsTold` holds the ones that the user was told
 *    of, each by its path and both works, and is set after the message; its form is the
 *    code's own, and without a value nobody was told. The message is only about the
 *    others, and there is none without them. When it cannot be shown (the alert throws,
 *    or a line of it has no text), the error console says why, for such a line with the
 *    name of its text; the preference stays, and the start goes on.
 * 5. `synchronize`, where the environment has it.
 * The cleanup is registered before the first await, so a shutdown during the
 * start waits for it and closes what was opened.
 */
export type RuntimeStart =
  | { kind: "running"; runtime: TrackerRuntime }
  | { kind: "inert"; reason: string };

/**
 * What a reader of the gateway answers (design P1). A caller that needs the
 * current value takes it from `value` alone, so "not ready" is never read as
 * zero, as an empty list or as "not monitored".
 */
export type TrackerRead<T> = Pending<T> | Failed | Value<T>;

/** A write, a reread or a build is under way. `previous` is the last value
 * read before it, where there is one: never current, and shown only marked as
 * updating (design R1). */
export interface Pending<T> {
  readonly kind: "pending";
  readonly previous?: T;
}

/** The latest read failed; nothing is known until a later one succeeds. */
export interface Failed {
  readonly kind: "failed";
  readonly error: Error;
}

export interface Value<T> {
  readonly kind: "value";
  readonly value: T;
}

/**
 * The summaries and collections of the store, for the synchronous readers.
 */
export interface TrackerProjection {
  /** False once a reread failed, until a later one succeeds. */
  readonly ready: boolean;
  /** The store generation (`trackerStoreRevision`) at which the summaries
   * were read; they are current only while no later generation exists. */
  readonly revision: number;
  /** The value is undefined for a paper the store does not hold. */
  summary(path: ObjectPath): TrackerRead<PaperSummary | undefined>;
  summaries(): TrackerRead<readonly PaperSummary[]>;
  /** Known also where only the summaries of the latest reread failed. */
  collections(): TrackerRead<
    readonly { path: ObjectPath; monitored: boolean }[]
  >;
  /** Called after each publication with the paths whose summary or listed
   * cards may have changed, or "all" after a full reload. */
  subscribe(
    listener: (paths: readonly ObjectPath[] | "all") => void,
  ): () => void;
}

/** What a caller of `recordCheck` does inside its serialized step, where no
 * other write can come between (design P3). */
export interface CheckStep {
  /** Runs directly before the store call, with the paper as the store holds
   * it then, and gives the part of the check that depends on it. When it
   * throws, nothing is written and the promise rejects with its error: the
   * paper no longer has the identity the result was fetched for. */
  admit(stored: PaperSummary | undefined): Pick<CheckResult, "quiet">;
  /** Runs after the store call, with the paper's cards as it left them. */
  recorded(cards: readonly CitationView[]): void;
}

/** A command's change, decided from the stored rules when its turn comes: the
 * projection can be behind the writes queued ahead of it. */
export interface StoreChangeStep {
  /** The papers whose own rules it needs. */
  papers: Iterable<ObjectPath>;
  decide(rules: {
    /** Those of `papers` that are monitored directly. */
    papers: ReadonlySet<ObjectPath>;
    /** The monitored collections. */
    collections: ReadonlySet<ObjectPath>;
  }): StoreChange;
}

/**
 * The plugin's one open store. Every write runs as one serialized step with its
 * projection refresh: it resolves only after the store acknowledged it and the
 * projection published the affected paths (from `TrackerStore.onCommitted`).
 * The interface shows a change as done only then.
 *
 * After a `StoreStoppedError` writes reject; `stopped` is true and
 * `notify(writes-stopped)` was called once; reads go on, but the projection is
 * read again first, because a failure after commit can leave the database
 * changed despite the rejection. A view whose refresh fails is suspended.
 *
 * When a refresh or that reread fails, the projection is no longer `ready`
 * (the readers answer "failed" and one notification with "all" goes out)
 * until a later reread succeeds; the runtime tries that reread before the
 * next write it admits. The interface admits no write while the projection is
 * not ready, so for the user recovery is a restart of Zotero, and the notice
 * says so.
 */
export interface TrackerRuntime {
  readonly projection: TrackerProjection;
  readonly stopped: boolean;
  write(change: StoreChange | StoreChangeStep): Promise<void>;
  recordCheck(check: CheckResult, step?: CheckStep): Promise<CheckOutcome>;
  mark(request: MarkRequest): Promise<boolean>;
  moveLibrary(move: LibraryMove): Promise<void>;
  /** Calls the listener after the commit of a `write`, `recordCheck`, `mark` or
   * `moveLibrary` that changed a row, also when the reread after it fails, until the
   * function it returns is called. */
  onLocalChange(listener: () => void): () => void;
  /** The rules that `apply` turned on and the projection shows by now, with the time
   * at which their page came. They are given out once. */
  takeRulesTurnedOn(): ReadonlyMap<ObjectPath, number>;
  /** The remaining writing methods of the store contract, admitted the same
   * way (design R2): the generation advances at submission and settlement. */
  apply(batch: RecordBatch, cursor?: string): Promise<void>;
  renewCopy(): Promise<void>;
  recountUnread(): Promise<ObjectPath[]>;
  setAccount(account: StoreAccount | null): Promise<void>;
  rejoin(): Promise<void>;
  /**
   * Admitted in the same queue, but it changes nothing the user sees: the
   * generation stays, nothing is read again and nobody is notified. A failure
   * stops the writes like that of any other method.
   */
  acknowledge(operationIds: string[], advance?: CursorAdvance): Promise<void>;
  /** For the synchronization: what the store answers, read in the same queue and
   * so after every write submitted before. The generation stays. */
  account(): Promise<StoreAccount | null>;
  cursor(): Promise<string | null>;
  outbox(rows: number): Promise<OutboxEntry[]>;
  page(after: string | null, limit: number): Promise<RecordPage>;
  summary(): Promise<StoreSummary>;
  /** The cards of one paper, read when a list or map node needs them. While
   * a write is unsettled, or when one was submitted during the read, the
   * answer is pending: a publication follows, and the caller reads again
   * then. A failed store read is an answer too, not a rejection. */
  citations(path: ObjectPath): Promise<TrackerRead<CitationView[]>>;
}

/**
 * `stopTrackerRuntime`: ends the synchronization, stops admission and timers, aborts and awaits the
 * active check pass, resolves a pending choice with `cancel`, awaits the
 * writes in flight, then `TrackerStore.close()`. Idempotent.
 */
export type StopTrackerRuntime = () => Promise<void>;

/**
 * The automatic pass under the switch: one question (`nextAskAt` in
 * `automaticCheck.ts`) gives the time of a paper, from its coverage, its retry
 * state (the machine-local recovery preference) and its last complete check.
 * The order is drawn, so that two computers seldom ask for the same paper; the
 * next wake is the earliest of the times. No pass cursor: after a quit, finished
 * papers are no longer due. A failure of the whole service (credentials, rate
 * limit, no answer) holds up all papers and is recorded only at the one that was
 * asked. Notifications count new unread cards, not `CheckOutcome.newWorks`.
 */
