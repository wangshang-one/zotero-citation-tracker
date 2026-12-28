/**
 * The plugin's one tracker store runtime (stage 1, package 3 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md). `runtimeContract.ts` fixes the
 * names and the order; this module carries them out.
 */
import { config } from "../../../package.json";
import type { FluentMessageId } from "../../../typings/i10n";
import { getLocaleID, getString } from "../../utils/locale";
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
  StoreAccount,
  StoreChange,
  StoreOpening,
  StoreSummary,
  TrackerStore,
} from "./contract";
import { StoreStoppedError } from "./contract";
import { claimKey } from "./claimKey";
import { formerFolders, settleNames } from "./folderNames";
import { look } from "./look";
import { localChanges } from "./localTrackerStore";
import { openTrackerStore } from "./openTrackerStore";
import { readDeviceId } from "./deviceMarker";
import { askUser } from "./question";
import { watchRailSyncState } from "./railSyncState";
import type { TrackerSync } from "./scheduleContract";
import { storeClaimed } from "./startupGate";
import { defaultStoreEnvironment } from "./storeEnvironment";
import { synchronizeTracker } from "./syncProduction";
import type {
  CheckStep,
  RuntimeEnvironment,
  RuntimeNotice,
  RuntimeStart,
  StoreChangeStep,
  TrackerProjection,
  TrackerRead,
  TrackerRuntime,
} from "./runtimeContract";
import { publicationTicket, publishIf } from "../../utils/publication";
import {
  setActiveTrackerRuntime,
  setTrackerGatewayIdle,
  setTrackerSyncWatch,
  trackerStoreRevision,
  trackerWriteSettled,
  trackerWriteSubmitted,
  TrackerStoreUnavailableError,
  unreadAvailability,
} from "../trackerStoreAccess";
import { stopAutomaticCitationChecks } from "../automaticCheck";
import { takeFormerLogins } from "../formerNames";

type Listener = (paths: readonly ObjectPath[] | "all") => void;

type MonitoredCollection = { path: ObjectPath; monitored: boolean };

class Projection implements TrackerProjection {
  ready = false;
  /** The store generation at which the shown summaries were read. */
  revision = -1;
  private byPath = new Map<ObjectPath, PaperSummary>();
  private list: PaperSummary[] | undefined;
  /** Kept with a generation of their own: a collection's monitoring does not
   * derive from the summaries, so it stays known where only these failed. */
  private rules?: { revision: number; list: MonitoredCollection[] };
  private failure?: { revision: number; error: unknown };
  private readonly listeners = new Set<Listener>();

  summary(path: ObjectPath): TrackerRead<PaperSummary | undefined> {
    return this.read(
      this.ready
        ? { revision: this.revision, value: this.byPath.get(path) }
        : undefined,
    );
  }

  summaries(): TrackerRead<readonly PaperSummary[]> {
    if (!this.ready) return this.read(undefined);
    this.list ??= [...this.byPath.values()];
    return this.read({ revision: this.revision, value: this.list });
  }

  collections(): TrackerRead<readonly MonitoredCollection[]> {
    return this.read(
      this.rules && { revision: this.rules.revision, value: this.rules.list },
    );
  }

  /** A value is current only at the generation it was read at. Behind it, a
   * write or its reread is under way, unless that reread failed. */
  private read<T>(
    known: { revision: number; value: T } | undefined,
  ): TrackerRead<T> {
    const current = (store: number) =>
      unreadAvailability({ store }) === "current";
    if (known && current(known.revision))
      return { kind: "value", value: known.value };
    if (this.failure && current(this.failure.revision))
      return { kind: "failed", error: this.failure.error as Error };
    return known
      ? { kind: "pending", previous: known.value }
      : { kind: "pending" };
  }

  /** Whether the values read last show the paper or the collection as monitored. */
  shows(path: ObjectPath): boolean {
    return Boolean(
      this.byPath.get(path)?.monitored ||
      this.rules?.list.some((rule) => rule.monitored && rule.path === path),
    );
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  replace(
    summaries: PaperSummary[],
    collections: MonitoredCollection[],
    revision: number,
  ): void {
    this.byPath = new Map(summaries.map((summary) => [summary.path, summary]));
    this.list = undefined;
    this.rules = { revision, list: collections };
    this.failure = undefined;
    this.revision = revision;
    this.ready = true;
  }

  /** A reread whose summaries or collections failed: the collections it
   * read stay known; failed ones are not. */
  fail(
    error: unknown,
    collections: MonitoredCollection[] | undefined,
    revision: number,
  ): void {
    this.rules = collections && { revision, list: collections };
    this.failure = { revision, error };
    this.ready = false;
  }

  /** The generation advanced without a write since the values were read. */
  restamp(revision: number): void {
    this.revision = revision;
    if (this.rules) this.rules.revision = revision;
  }

  publish(paths: readonly ObjectPath[] | "all"): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(paths);
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  }
}

/**
 * The gateway's store handle (design R2). Every writing method of the store
 * contract except `acknowledge` goes through `submit`: the generation advances
 * at submission, the store call runs in the one queue, the generation advances
 * again when it settles (resolved or rejected), and then the summaries and
 * collections are read again in full before the promise settles. Card reads wait
 * in the same queue, so a read never returns cards committed ahead of the reread.
 */
class Runtime implements TrackerRuntime {
  readonly projection = new Projection();
  private queue: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private admission = true;
  private writesStopped = false;
  /** Writes submitted whose step has not started yet. */
  private writesWaiting = 0;
  private readonly changeListeners = new Set<() => void>();
  /** The rules that pages turned on, with the arrival of the page: those that no
   * published reread holds yet, and those that one does. */
  private rulesArrived = new Map<ObjectPath, number>();
  private rulesShown = new Map<ObjectPath, number>();
  /** The card reads in flight, by paper, with the generation they belong to. */
  private readonly cardReads = new Map<
    ObjectPath,
    { generation: number; read: Promise<CitationView[]> }
  >();
  /** The reread that settled writes wait for while a later write is queued:
   * that write's reread covers them all (design R2, coalesced refreshes). */
  private coalesced?: {
    promise: Promise<void>;
    resolve(): void;
    reject(error: unknown): void;
  };

  constructor(
    private readonly store: TrackerStore,
    private readonly notify: (notice: RuntimeNotice) => void,
  ) {}

  get stopped(): boolean {
    return this.writesStopped || this.store.stopped;
  }

  /** A promise for the queued steps, or undefined when none is queued. */
  busy(): Promise<unknown> | undefined {
    return this.queued ? this.queue : undefined;
  }

  async load(): Promise<void> {
    const revision = trackerStoreRevision();
    this.projection.replace(
      await this.store.summaries(),
      await this.store.collections(),
      revision,
    );
  }

  /** After the runtime became the active one: nothing was written since the
   * projection was read, so it is current at the new generation. */
  restamp(): void {
    this.projection.restamp(trackerStoreRevision());
  }

  write(change: StoreChange | StoreChangeStep): Promise<void> {
    return this.submitLocal(async () =>
      this.store.write(
        "decide" in change ? await this.decided(change) : change,
      ),
    );
  }

  private async decided(step: StoreChangeStep): Promise<StoreChange> {
    const papers = new Set<ObjectPath>();
    for (const path of step.papers)
      if ((await this.store.paper(path))?.monitored) papers.add(path);
    const collections = (await this.store.collections()).filter(
      (rule) => rule.monitored,
    );
    return step.decide({
      papers,
      collections: new Set(collections.map((rule) => rule.path)),
    });
  }

  recordCheck(check: CheckResult, step?: CheckStep): Promise<CheckOutcome> {
    return this.submitLocal(async () => {
      if (!step) return this.store.recordCheck(check);
      const outcome = await this.store.recordCheck({
        ...check,
        ...step.admit(await this.store.paper(check.paper)),
      });
      step.recorded(await this.store.citations(check.paper));
      return outcome;
    });
  }

  mark(request: MarkRequest): Promise<boolean> {
    return this.submitLocal(() => this.store.mark(request));
  }

  apply(batch: RecordBatch, cursor?: string): Promise<void> {
    return this.submit(async () => {
      const turnedOn = await this.turnedOn(batch);
      await this.store.apply(batch, cursor);
      for (const path of turnedOn)
        if (!this.rulesArrived.has(path))
          this.rulesArrived.set(path, Date.now());
    });
  }

  /** The rules of a page that the store does not hold as monitored yet. The
   * projection says it, except while a committed write waits for its reread. */
  private async turnedOn(batch: RecordBatch): Promise<ObjectPath[]> {
    const paths = [...(batch.papers ?? []), ...(batch.collections ?? [])]
      .filter((row) => row.monitored?.value)
      .map((row) => row.path);
    if (!paths.length || !this.coalesced)
      return paths.filter((path) => !this.projection.shows(path));
    const present = [
      ...(await this.store.summaries()),
      ...(await this.store.collections()),
    ].filter((row) => row.monitored);
    const monitored = new Set(present.map((row) => row.path));
    return paths.filter((path) => !monitored.has(path));
  }

  takeRulesTurnedOn(): ReadonlyMap<ObjectPath, number> {
    const taken = this.rulesShown;
    this.rulesShown = new Map();
    return taken;
  }

  renewCopy(): Promise<void> {
    return this.submit(() => this.store.renewCopy());
  }

  moveLibrary(move: LibraryMove): Promise<void> {
    return this.submitLocal(() => this.store.moveLibrary(move));
  }

  recountUnread(): Promise<ObjectPath[]> {
    return this.submit(() => this.store.recountUnread());
  }

  setAccount(account: StoreAccount | null): Promise<void> {
    return this.submit(() => this.store.setAccount(account));
  }

  rejoin(): Promise<void> {
    return this.submit(() => this.store.rejoin());
  }

  /** Nothing a view shows depends on the outbox or the cursor, so the values read
   * before it stay current. */
  acknowledge(operationIds: string[], advance?: CursorAdvance): Promise<void> {
    const refusal = this.refusal();
    if (refusal) return Promise.reject(refusal);
    return this.enqueue(async () => {
      try {
        if (this.stopped) throw stoppedError();
        await this.store.acknowledge(operationIds, advance);
      } catch (error) {
        if (this.stoppedBy(error)) await this.stopWrites();
        throw error;
      }
    });
  }

  account(): Promise<StoreAccount | null> {
    return this.enqueue(() => this.store.account());
  }

  cursor(): Promise<string | null> {
    return this.enqueue(() => this.store.cursor());
  }

  outbox(rows: number): Promise<OutboxEntry[]> {
    return this.enqueue(() => this.store.outbox(rows));
  }

  page(after: string | null, limit: number): Promise<RecordPage> {
    return this.enqueue(() => this.store.page(after, limit));
  }

  summary(): Promise<StoreSummary> {
    return this.enqueue(() => this.store.summary());
  }

  /**
   * Queued with the writes, so that a later step waits for the read. Cards
   * that a write overtook, before or during the read, are not given out: the
   * write's settlement publishes, and the caller reads again then. Calls for
   * the same paper under one generation share the read in flight, and its
   * failure.
   */
  async citations(path: ObjectPath): Promise<TrackerRead<CitationView[]>> {
    if (this.projection.summaries().kind === "pending")
      return { kind: "pending" };
    const generation = trackerStoreRevision();
    let read: TrackerRead<CitationView[]>;
    try {
      read = { kind: "value", value: await this.cards(path, generation) };
    } catch (error) {
      read = { kind: "failed", error: error as Error };
    }
    return generation === trackerStoreRevision() ? read : { kind: "pending" };
  }

  private cards(path: ObjectPath, generation: number): Promise<CitationView[]> {
    const shared = this.cardReads.get(path);
    if (shared?.generation === generation) return shared.read;
    const read = this.enqueue(() => this.store.citations(path));
    const entry = { generation, read };
    this.cardReads.set(path, entry);
    const settled = () => {
      if (this.cardReads.get(path) === entry) this.cardReads.delete(path);
    };
    read.then(settled, settled);
    return read;
  }

  /** No new write is taken from now on; queued ones still finish. */
  closeAdmission(): void {
    this.admission = false;
  }

  async close(): Promise<void> {
    this.admission = false;
    await this.queue;
    await this.store.close();
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    this.queued++;
    const run = this.queue.then(operation);
    this.queue = run
      .catch(() => undefined)
      .then(() => {
        this.queued--;
      });
    return run;
  }

  /** Why no write is admitted now, or undefined. */
  private refusal(): Error | undefined {
    if (!this.admission) return new TrackerStoreUnavailableError();
    return this.stopped ? stoppedError() : undefined;
  }

  private stoppedBy(failure: unknown): boolean {
    return failure instanceof StoreStoppedError || this.store.stopped;
  }

  onLocalChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => void this.changeListeners.delete(listener);
  }

  /** A change made here: tells the listeners as soon as it is committed. */
  private submitLocal<T>(operation: () => Promise<T>): Promise<T> {
    return this.submit(async () => {
      const before = localChanges(this.store);
      try {
        return await operation();
      } finally {
        if (localChanges(this.store) !== before)
          for (const listener of [...this.changeListeners])
            try {
              listener();
            } catch (error) {
              Zotero.logError(error as Error);
            }
      }
    });
  }

  private submit<T>(operation: () => Promise<T>): Promise<T> {
    const refusal = this.refusal();
    if (refusal) return Promise.reject(refusal);
    this.writesWaiting++;
    trackerWriteSubmitted();
    const step = this.enqueue(
      async (): Promise<{ settled: Promise<void>; finish(): T }> => {
        this.writesWaiting--;
        let result: T | undefined;
        let failure: unknown;
        let failed = false;
        try {
          if (this.stopped) throw stoppedError();
          // A failed reread suspended the projection: read it again first.
          if (!this.projection.ready) await this.reloadAll();
          result = await operation();
        } catch (error) {
          failed = true;
          failure = error;
        }
        trackerWriteSettled();
        const finish = () => {
          if (failed) throw failure;
          return result as T;
        };
        if (failed && this.stoppedBy(failure)) {
          await this.stopWrites();
          throw failure;
        }
        // A failure after commit keeps the change: read again in any case,
        // once for all settled writes when a later write is already queued.
        if (this.writesWaiting > 0)
          return { settled: this.joinCoalesced().promise, finish };
        const { settled } = await this.reloadAll();
        return { settled, finish };
      },
    );
    // The step leaves the queue at once; the caller waits for the reread
    // that covers its write.
    return step.then(async ({ settled, finish }) => {
      await settled;
      return finish();
    });
  }

  /** The reread that the queued write will run, for writes it covers. */
  private joinCoalesced(): NonNullable<Runtime["coalesced"]> {
    if (!this.coalesced) {
      let resolve!: () => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<void>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      this.coalesced = { promise, resolve, reject };
    }
    return this.coalesced;
  }

  /**
   * Reads the projection again and publishes it. A reread that a write
   * submitted meanwhile overtook was read under an older generation: it
   * publishes nothing, and the writes it covered wait for the reread of that
   * later write (design R2). Settles once their covering reread published.
   */
  private async reloadAll(): Promise<{ settled: Promise<void> }> {
    const waiting = this.coalesced;
    this.coalesced = undefined;
    const revision = trackerStoreRevision();
    const ticket = publicationTicket(trackerStoreRevision);
    let summaries: PaperSummary[] | undefined;
    let collections: MonitoredCollection[] | undefined;
    let failure: { error: unknown } | undefined;
    try {
      summaries = await this.store.summaries();
    } catch (error) {
      failure = { error };
    }
    try {
      collections = await this.store.collections();
    } catch (error) {
      failure ??= { error };
    }
    const published = publishIf(ticket, () => {
      if (summaries && collections) {
        this.projection.replace(summaries, collections, revision);
        this.rulesShown = new Map([...this.rulesArrived, ...this.rulesShown]);
        this.rulesArrived.clear();
        this.projection.publish("all");
      } else this.suspend(failure?.error, collections, revision);
    });
    if (!published) {
      if (failure) Zotero.logError(failure.error as Error);
      const later = this.joinCoalesced();
      if (waiting) later.promise.then(waiting.resolve, waiting.reject);
      return { settled: later.promise };
    }
    if (failure) {
      waiting?.reject(failure.error);
      throw failure.error;
    }
    waiting?.resolve();
    return { settled: Promise.resolve() };
  }

  /**
   * A reread failed: the projection may no longer equal the store, so the
   * readers answer "failed" and the views that show its state are
   * unavailable until a later reread succeeds (before the next write).
   */
  private suspend(
    error: unknown,
    collections: MonitoredCollection[] | undefined,
    revision: number,
  ): void {
    Zotero.logError(error as Error);
    const wasReady = this.projection.ready;
    this.projection.fail(error, collections, revision);
    this.projection.publish("all");
    // A stopped store already told the user to restart Zotero.
    if (wasReady && !this.stopped)
      this.notify({
        kind: "refresh-failed",
        reason: error instanceof Error ? error.message : String(error),
      });
  }

  /** After a failure that stopped the store: one notice, then the projection
   * is read again, because a failure after commit keeps the change. If that
   * reread fails, the projection stays suspended. */
  private async stopWrites(): Promise<void> {
    if (!this.writesStopped) {
      this.writesStopped = true;
      try {
        this.notify({ kind: "writes-stopped" });
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
    try {
      await this.reloadAll();
    } catch {
      // suspend() logged it and suspended the projection.
    }
  }
}

function stoppedError(): StoreStoppedError {
  return new StoreStoppedError(
    "The tracker store stopped accepting changes. Restart Zotero.",
  );
}

interface Session {
  stopping: boolean;
  stop: Promise<"stop">;
  resolveStop(): void;
  started: Promise<RuntimeStart>;
  store?: TrackerStore;
  runtime?: Runtime;
  synchronization?: { stop(): void };
  closed?: Promise<void>;
}

let session: Session | undefined;

/** The running runtime of this load of the plugin, or undefined. */
export function trackerRuntime(): TrackerRuntime | undefined {
  return session?.runtime;
}

/** The synchronization of the active runtime. In production `synchronizeTracker`
 * answers it, so it is the whole `TrackerSync`. */
export function trackerSync(): TrackerSync | undefined {
  return session?.synchronization as TrackerSync | undefined;
}

export function startTrackerRuntime(
  environment: RuntimeEnvironment,
): Promise<RuntimeStart> {
  const previous = session;
  if (previous && !previous.stopping)
    return Promise.resolve({ kind: "inert", reason: "already-started" });
  let resolveStop!: () => void;
  const current: Session = {
    stopping: false,
    stop: new Promise<"stop">((resolve) => {
      resolveStop = () => resolve("stop");
    }),
    resolveStop: () => resolveStop(),
    started: Promise.resolve({ kind: "inert", reason: "starting" }),
  };
  // Registered before the first await: a shutdown during the start waits for
  // it and closes what it opened.
  session = current;
  current.started = (async () => {
    try {
      await previous?.closed;
      const result = await start(current, environment);
      if (result.kind === "inert" && session === current && !current.stopping)
        session = undefined;
      return result;
    } catch (error) {
      if (session === current && !current.stopping) session = undefined;
      throw error;
    }
  })();
  return current.started;
}

const inertStart = (reason: string): RuntimeStart => ({
  kind: "inert",
  reason,
});

const oldKeys = [
  "monitoredPapers",
  "monitoredCollections",
  "citationState",
  "citationCoverageState",
  "syncCanonicalState",
  "syncDocumentId",
  "syncLogicalClockState",
];

async function previousState({
  firstStart,
  store,
  former,
}: RuntimeEnvironment) {
  if (await look(firstStart.receipt)) return "receipt";
  if (await look(store.directory)) return "store";
  if (await look(firstStart.oldFolder)) {
    if ((await IOUtils.getChildren(firstStart.oldFolder)).length)
      return "old-data";
  }
  if (
    oldKeys.some((key) =>
      Services.prefs.prefHasUserValue(config.prefsPrefix + "." + key),
    ) ||
    (await look(store.directory + ".importing")) ||
    (former && (await look(former.store + ".importing")))
  )
    return "old-data";
  return "new";
}

/** Keep the record readable by 0.25.0. An interrupted write leaves only a
 * temporary file, beside a store which already proves it was opened. */
async function writeReceipt({ firstStart, store }: RuntimeEnvironment) {
  const record = {
    format: "zotero-craft-import",
    version: 2,
    generationId: null,
    revision: 0,
    importedAt: new Date(firstStart.now()).toISOString(),
    leftOut: [],
  };
  await IOUtils.makeDirectory(firstStart.oldFolder, {
    createAncestors: true,
    ignoreExisting: true,
  });
  const temporary = firstStart.receipt + "." + store.randomId() + ".tmp";
  await IOUtils.writeUTF8(temporary, JSON.stringify(record) + "\n", {
    flush: true,
  });
  await IOUtils.move(temporary, firstStart.receipt, { noOverwrite: true });
}

async function start(
  current: Session,
  environment: RuntimeEnvironment,
): Promise<RuntimeStart> {
  // Settling the names changes the paths of this start, not those of the caller.
  if (environment.former)
    environment = {
      ...environment,
      store: { ...environment.store },
      firstStart: { ...environment.firstStart },
    };
  const notify = (notice: RuntimeNotice) => {
    try {
      environment.notify(notice);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  };

  const tell = (reason: StoppedReason) => {
    if (!current.stopping)
      notify({
        kind: "store-stopped",
        reason,
        folder: environment.store.directory,
      });
  };
  const { firstStart } = environment;
  let previous: Awaited<ReturnType<typeof previousState>>;
  try {
    await settleNames(environment, () => current.stopping);
    if (current.stopping) return inertStart("stopping");
    if (storeClaimed(claimKey(environment.store.directory)))
      return inertStart("already-open");
    await firstStart.step?.("before-look");
    if (current.stopping) return inertStart("stopping");
    previous = await previousState(environment);
  } catch (error) {
    Zotero.logError(error as Error);
    tell("failed");
    return inertStart(current.stopping ? "stopping" : "look-failed");
  }
  if (current.stopping) return inertStart("stopping");
  if (previous === "old-data") {
    notify({ kind: "old-data" });
    return inertStart("old-data");
  }
  let opening: StoreOpening;
  try {
    if (environment.former) await takeFormerLogins();
    await firstStart.step?.("before-open");
    if (current.stopping) return inertStart("stopping");
    opening =
      previous === "new"
        ? await openTrackerStore(environment.store)
        : await openTrackerStore(environment.store, { expectExisting: true });
    while (opening.kind === "choice") {
      const choice: Extract<StoreOpening, { kind: "choice" }> = opening;
      const answer = current.stopping
        ? "stop"
        : await Promise.race([
            environment.choose(choice).catch((error: unknown) => {
              Zotero.logError(error as Error);
              return "cancel" as const;
            }),
            current.stop,
          ]);
      if (answer === "restore" && choice.restore)
        opening = await choice.restore();
      else if (answer === "empty") opening = await choice.startEmpty();
      else {
        await choice.cancel();
        return inertStart(answer === "stop" ? "stopping" : "cancelled");
      }
    }
  } catch (error) {
    Zotero.logError(error as Error);
    const cause = firstCause(error);
    if (cause !== error) Zotero.logError(cause as Error);
    tell("failed");
    return inertStart("opening-failed");
  }
  if (opening.kind === "stopped") {
    if (opening.error) Zotero.logError(opening.error as Error);
    if (opening.reason !== "already-open") {
      Zotero.logError(new Error(`Tracker store not opened: ${opening.reason}`));
      tell(opening.reason);
    }
    return inertStart(opening.reason);
  }
  const store = opening.store;
  current.store = store;
  if (opening.recovered) notify({ kind: "recovered" });
  if (current.stopping) return inertStart("stopping");
  if (previous !== "receipt") {
    try {
      await firstStart.step?.("before-receipt");
      if (current.stopping) return inertStart("stopping");
      await writeReceipt(environment);
      await firstStart.step?.("after-receipt");
    } catch (error) {
      Zotero.logError(error as Error);
      current.store = undefined;
      await store
        .close()
        .catch((closeError: unknown) => Zotero.logError(closeError as Error));
      tell("failed");
      return inertStart(current.stopping ? "stopping" : "receipt-failed");
    }
  }
  if (current.stopping) return inertStart("stopping");

  // 3. The library move, then the projection. A failure closes the
  // store again, so that the next start can open it.
  const runtime = new Runtime(store, notify);
  try {
    environment.onStoreOpened?.(store);
    const move = await libraryMove(store);
    if (move) await runtime.moveLibrary(move);
    await runtime.load();
    // Nothing is lost without this message, so it never ends the start.
    if (move && !current.stopping)
      await tellTwoLists(store, move).catch((error: unknown) =>
        Zotero.logError(error as Error),
      );
  } catch (error) {
    Zotero.logError(error as Error);
    current.store = undefined;
    try {
      await runtime.close();
    } catch (closeError) {
      Zotero.logError(closeError as Error);
    }
    tell("failed");
    return inertStart("projection-failed");
  }
  const synchronize = environment.synchronize?.bind(environment);
  const deviceId =
    synchronize && !current.stopping
      ? await readDeviceId(environment.store).catch((error: unknown) => {
          Zotero.logError(error as Error);
          return undefined;
        })
      : undefined;
  if (current.stopping) return inertStart("stopping");
  current.runtime = runtime;
  setActiveTrackerRuntime(runtime, () => runtime.restamp());
  setTrackerGatewayIdle(() => runtime.busy());

  // 4. The synchronization, without which the runtime runs as well.
  if (synchronize && deviceId !== undefined)
    try {
      current.synchronization = synchronize(runtime, deviceId);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  setTrackerSyncWatch((show) => watchRailSyncState(trackerSync()?.sync, show));
  return { kind: "running", runtime };
}

/** What went wrong first: the errors around it only say where. */
function firstCause(error: unknown): unknown {
  let first = error;
  while (first instanceof Error && first.cause) first = first.cause;
  return first;
}

/**
 * The move of the rows of the local user library to the account's path, when
 * Zotero now reports a signed-in user library and rows still carry the local
 * path.
 */
async function libraryMove(
  store: TrackerStore,
): Promise<LibraryMove | undefined> {
  let from: string;
  let to: string;
  try {
    from = `users/local/${Zotero.Users.getLocalUserKey()}`;
    to = Zotero.URI.getLibraryPath(Zotero.Libraries.userLibraryID);
  } catch {
    return undefined;
  }
  if (!to || to === from || to.startsWith("users/local/")) return undefined;
  const prefix = from + "/";
  const rows = [
    ...(await store.summaries()).map((summary) => summary.path),
    ...(await store.collections()).map((collection) => collection.path),
  ];
  return rows.some((path) => path.startsWith(prefix))
    ? { from, to }
    : undefined;
}

/**
 * After a sign-in: the papers that have a list under the local path of the own library
 * and one of another work under the account's path, which is the one in use. The user is
 * told once of each pair, which is noted after the message; the error console names
 * each with both works.
 */
async function tellTwoLists(
  store: TrackerStore,
  move: LibraryMove,
): Promise<void> {
  const seeds = new Map(
    (await store.summaries()).map(({ path, seed }) => [path, seed]),
  );
  const pairs: [name: string, path: ObjectPath][] = [];
  for (const [path, here] of seeds) {
    if (!path.startsWith(move.from + "/")) continue;
    const other = move.to + path.slice(move.from.length);
    const account = seeds.get(other);
    if (here && account && here !== account)
      pairs.push([`${other} ${here} ${account}`, other]);
  }
  const name = `${config.prefsPrefix}.trackerTwoListsTold`;
  let told: unknown;
  try {
    told = JSON.parse((Zotero.Prefs.get(name, true) as string) || "[]");
  } catch (error) {
    // A note that cannot be read says nothing: the user is told once more.
    Zotero.logError(error as Error);
  }
  const known = new Set(Array.isArray(told) ? told : []);
  const fresh = pairs.filter(([pair]) => !known.has(pair));
  if (!fresh.length) return;
  for (const [pair] of fresh)
    Zotero.logError(
      new Error(`Two citation lists, the account's is in use: ${pair}`),
    );
  const titles: string[] = [];
  for (const [, path] of fresh) {
    if (titles.length === 5) break;
    const title = await titleInZotero(path).catch(() => undefined);
    if (title && !titles.includes(shortTitle(title)))
      titles.push(shortTitle(title));
  }
  const lines: MessageLine[] = [
    ["rest", { papers: String(fresh.length) }],
    ["kept"],
  ];
  if (titles.length) lines.push(["titles", { titles: titles.join("; ") }]);
  if (showLines("tracker-store-two-lists-", lines))
    Zotero.Prefs.set(name, JSON.stringify(pairs.map(([pair]) => pair)), true);
}

export function stopTrackerRuntime(): Promise<void> {
  const current = session;
  if (!current) return Promise.resolve();
  if (current.closed) return current.closed;
  current.stopping = true;
  current.resolveStop();
  const { synchronization } = current;
  current.synchronization = undefined;
  try {
    synchronization?.stop();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  current.runtime?.closeAdmission();
  // Aborts the active pass at once; awaited below.
  const checks = stopAutomaticCitationChecks();
  current.closed = (async () => {
    try {
      await checks.catch((error: unknown) => Zotero.logError(error as Error));
      await current.started.catch(() => undefined);
      if (current.runtime) await current.runtime.close();
      else await current.store?.close();
    } finally {
      if (session === current) session = undefined;
      if (current.runtime) {
        setActiveTrackerRuntime(undefined);
        setTrackerGatewayIdle(undefined);
        setTrackerSyncWatch(undefined);
      }
    }
  })();
  return current.closed;
}

async function titleInZotero(path: ObjectPath): Promise<string | undefined> {
  const [, library, key] = /^(.+)\/items\/([^/]+)$/.exec(path) ?? [];
  const number = Object.entries(libraryPaths()).find(
    ([, known]) => known === library,
  )?.[0];
  if (number === undefined) return undefined;
  const item = await Zotero.Items.getByLibraryAndKeyAsync(Number(number), key);
  if (!item) return undefined;
  await item.loadDataType("itemData");
  return item.getField("title") || undefined;
}

function libraryPaths(): Record<string, string> {
  const libraries: Record<string, string> = {};
  for (const library of Zotero.Libraries.getAll()) {
    if (library.libraryType === "feed") continue;
    libraries[String(library.libraryID)] = Zotero.URI.getLibraryPath(
      library.libraryID,
    );
  }
  return libraries;
}

export function productionRuntimeEnvironment(): {
  environment: RuntimeEnvironment;
  dispose(): void;
} {
  const store = defaultStoreEnvironment();
  const root = PathUtils.join(
    PathUtils.profileDir,
    "zotero-craft",
    "local-state-v1",
  );
  return {
    environment: {
      store,
      former: formerFolders(store.directory, store.deviceMarker),
      firstStart: {
        oldFolder: root,
        receipt: PathUtils.join(root, "imported.json"),
        now: Date.now,
      },
      choose: async (opening) => chooseRecovery(opening),
      notify: showNotice,
      synchronize: synchronizeTracker,
    },
    dispose: () => {},
  };
}

function chooseRecovery(
  opening: Extract<StoreOpening, { kind: "choice" }>,
): "restore" | "empty" | "cancel" {
  const restorable = opening.restorable;
  const lines = [
    getString("tracker-store-choice-problem", {
      args: { problem: opening.problem },
    }),
  ];
  if (restorable) {
    lines.push(
      getString("tracker-store-choice-restorable", {
        args: {
          date: restorable.date,
          papers: restorable.papers,
          changes: restorable.changes,
          account: restorable.account ? restorable.account.id : "-",
        },
      }),
    );
    if (!restorable.complete)
      lines.push(getString("tracker-store-choice-incomplete"));
  }
  lines.push(getString("tracker-store-choice-empty-warning"));
  const index = askUser(lines.join("\n\n"), [
    restorable ? getString("tracker-store-choice-restore") : "",
    getString("action-cancel"),
    getString("tracker-store-choice-empty"),
  ]);
  return index === 0 && restorable
    ? "restore"
    : index === 2
      ? "empty"
      : "cancel";
}

type MessageLine = [name: string, args?: Record<string, string>];

/** Five titles of this length still fit the window of a message. */
const shortTitle = (title: string): string => {
  const letters = [...title];
  return letters.length > 100
    ? letters.slice(0, 99).join("") + "\u2026"
    : title;
};

/** One alert of these messages, with an empty line between them. False when it was
 * not shown; the error console says why. */
function showLines(prefix: string, lines: MessageLine[]): boolean {
  try {
    const texts = lines.map(([name, args]) => {
      const id = (prefix + name) as FluentMessageId;
      const text = getString(id, { args });
      if (text === getLocaleID(id)) throw new Error(`No text for ${id}.`);
      return text;
    });
    Services.prompt.alert(
      Zotero.getMainWindow() as unknown as mozIDOMWindowProxy,
      config.addonName,
      texts.join("\n\n"),
    );
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

type StoppedReason = Extract<
  RuntimeNotice,
  { kind: "store-stopped" }
>["reason"];

const STOPPED_TEXTS: Record<StoppedReason, FluentMessageId> = {
  "newer-schema": "tracker-store-stopped-newer",
  "already-open": "tracker-store-stopped-in-use",
  locked: "tracker-store-stopped-in-use",
  "no-access": "tracker-store-stopped-no-access",
  "disk-full": "tracker-store-stopped-disk-full",
  "io-error": "tracker-store-stopped-unreadable",
  failed: "tracker-store-stopped-failed",
};

function showNotice(notice: RuntimeNotice): void {
  const text =
    notice.kind === "old-data"
      ? getString("tracker-store-old-data")
      : notice.kind === "store-stopped"
        ? getString(STOPPED_TEXTS[notice.reason], {
            args: { folder: notice.folder },
          })
        : notice.kind === "recovered"
          ? getString("tracker-store-recovered")
          : notice.kind === "refresh-failed"
            ? getString("tracker-store-refresh-failed", {
                args: { reason: notice.reason },
              })
            : getString("tracker-store-writes-stopped");
  Services.prompt.alert(
    Zotero.getMainWindow() as unknown as mozIDOMWindowProxy,
    config.addonName,
    text,
  );
}
