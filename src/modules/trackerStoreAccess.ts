/**
 * What the plugin's modules use of the tracker store runtime (stage 1,
 * package 3 of doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md; the contract is
 * `trackerStore/runtimeContract.ts`). It holds the running runtime, forwards
 * its publications to the existing views and maps Zotero items to object
 * paths. It contains no store code: only `hooks.ts` loads the runtime, and only
 * in a build with the switch on. Every build for users is one; the tests of the
 * old state use a build that carries no store.
 */
import type {
  CitationView,
  ObjectPath,
  PaperSummary,
} from "./trackerStore/contract";
import type {
  TrackerRead,
  TrackerRuntime,
} from "./trackerStore/runtimeContract";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import { normalizeCitationDoi } from "./citationIdentifiers";
import {
  getEffectiveMonitoringSnapshot,
  isPaperEffectivelyMonitored,
  loadLibraryItems,
  monitoringReady,
  paperMonitoringSource,
  peekTrackerMonitoring,
  type EffectiveMonitoringSnapshot,
} from "./effectiveMonitoring";
import {
  monitoringNoticeApplies,
  observeEffectiveMonitoring,
  type DeletedCollectionNotifierData,
  type EffectiveMonitoringObservation,
} from "./effectiveMonitoringObservation";
import { getMonitoredCollectionRefs } from "./monitoringState";
import {
  getLocalCitationLibraryIndex,
  resolveZoteroCollectionLocation,
  type LocalCitationLibraryIndex,
} from "./citationLibrary";
import { CenterLibraryIndex } from "./centerLibraryIndex";
import type { RailSyncState } from "./centerRail";
import { getString } from "../utils/locale";
import {
  publicationTicket,
  publishIf,
  ticketCurrent,
  type PublicationTicket,
} from "../utils/publication";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";

export { trackerStoreEnabled };

type Listener = (paths: readonly ObjectPath[] | "all") => void;

let active: TrackerRuntime | undefined;
let stopListening: (() => void) | undefined;
let runtimeEpoch = 0;
const listeners = new Set<Listener>();
let libraries:
  { byId: Map<number, string>; byPath: Map<string, number> } | undefined;

/** The store is not open, still starting or inert: nothing was changed. */
export class TrackerStoreUnavailableError extends Error {
  constructor() {
    super(unavailableMessage());
    this.name = "TrackerStoreUnavailableError";
  }
}

/** Some targets of a command have no library path, so the store cannot hold
 * them: nothing was changed. */
export class TrackerStoreUnresolvedTargetsError extends Error {
  constructor(readonly count: number) {
    super(localized("tracker-store-unresolved-targets", count));
    this.name = "TrackerStoreUnresolvedTargetsError";
  }
}

function localized(id: "tracker-store-unresolved-targets", count: number) {
  try {
    return getString(id, { args: { count } });
  } catch {
    // A test bundle without the plugin's locale.
    return `${count} selected target(s) have no library path, so nothing was changed.`;
  }
}

function unavailableMessage(): string {
  try {
    return getString("tracker-store-unavailable");
  } catch {
    // A test bundle without the plugin's locale.
    return "The citation tracker store is not open, so nothing was changed.";
  }
}

/** Called by the runtime when it runs and when it has stopped. `opened` runs
 * once the generation of the opening is set, before anything reads under it. */
export function setActiveTrackerRuntime(
  runtime?: TrackerRuntime,
  opened?: () => void,
): void {
  stopListening?.();
  stopListening = undefined;
  stopObserving?.();
  stopObserving = undefined;
  active = runtime;
  runtimeEpoch++;
  libraries = undefined;
  monitoringRules = undefined;
  // Nothing read before another runtime started stays current or may be
  // retained. A stop alone changes no data: reads of the store taken before
  // it stay current until a write or the next start.
  if (runtime) generation++;
  pendingWrites = 0;
  retainFrom = generation;
  // Zotero's changes are observed before the first monitored set and the
  // first library index are made, so that none falls between.
  if (runtime) stopObserving = observeZotero();
  opened?.();
  if (runtime) stopListening = runtime.projection.subscribe(published);
  // The readers answered "not ready" until now, or answer it from now on.
  published("all");
  // A runtime start builds the library index the unread views declare.
  if (runtime) refreshLibraryIndex();
}

/** The running runtime with a filled projection, or undefined. With
 * `suspended`, also a running runtime whose projection a failed reread
 * suspended (for what its projection still knows, such as the collections). */
export function activeTrackerRuntime(
  suspended = false,
): TrackerRuntime | undefined {
  return suspended || active?.projection.ready ? active : undefined;
}

/** A runtime runs but its projection is not ready: a refresh failed. The
 * interface admits no write meanwhile, so for the user only a restart of
 * Zotero makes the projection authoritative again. */
export function trackerStoreSuspended(): boolean {
  return Boolean(active && !active.projection.ready);
}

export function requireTrackerRuntime(): TrackerRuntime {
  const runtime = activeTrackerRuntime();
  if (!runtime) throw new TrackerStoreUnavailableError();
  return runtime;
}

/** True while a runtime with a filled projection takes writes: not inert,
 * not suspended after a failed refresh, and not stopped. */
export function trackerStoreWritable(): boolean {
  const runtime = activeTrackerRuntime();
  return Boolean(runtime && !runtime.stopped);
}

/** Changes whenever the active runtime is set or cleared. */
export function trackerRuntimeEpoch(): number {
  return runtimeEpoch;
}

/**
 * The store generation (design R2): it advances when a writing method is
 * submitted, again when that call settles, and when a runtime starts or stops.
 * A read started under an older generation does not publish.
 */
export function trackerStoreRevision(): number {
  return generation;
}

/** Each publication of the projection, also of a later runtime. A listener
 * that reads lists drops a result that a later publication overtook. */
export function subscribeTrackerStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Design F1: what the monitored set is made from, and Zotero's changes to it.

let monitoringRevision = 0;
/** The monitored papers and collections of the last comparison. */
let monitoringRules: ReadonlySet<ObjectPath> | undefined;
let monitoringWasReady = false;
/** The set Zotero's notices are compared with. */
let observedSet:
  | {
      snapshot: EffectiveMonitoringSnapshot;
      observation: EffectiveMonitoringObservation;
    }
  | undefined;
let stopObserving: (() => void) | undefined;
/** The groups of the last group notice, with library ID, path and name. */
let knownGroups = "";

/** Changes only when the monitored set has to be made anew: another rule, a
 * change in Zotero that concerns it, its readiness, or another runtime. */
export function trackerMonitoringRevision(): number {
  return monitoringRevision;
}

function monitoringChanged(): void {
  monitoringRevision++;
  availabilityChanged();
}

/** Compares the rules and the readiness with those of the last comparison;
 * also called after each load of a library and each group notice. */
function trackMonitoring(): void {
  const projection = activeTrackerRuntime()?.projection;
  const rules = new Set<ObjectPath>();
  for (const entry of [
    ...(trackerKnown(projection?.summaries()) ?? []),
    ...(trackerKnown(projection?.collections()) ?? []),
  ])
    if (entry.monitored) rules.add(entry.path);
  const known = monitoringRules;
  const ready = monitoringReady(trackMonitoring);
  if (
    ready === monitoringWasReady &&
    known?.size === rules.size &&
    [...rules].every((path) => known.has(path))
  )
    return;
  monitoringRules = rules;
  monitoringWasReady = ready;
  monitoringChanged();
}

function observeZotero(): () => void {
  knownGroups = groupsKey();
  const id = Zotero.Notifier.registerObserver(
    {
      notify(event, type, ids, extraData) {
        if (event === "refresh") return;
        if (type === "group") {
          groupsNoticed();
          return;
        }
        if (type === "collection") indexedCollectionsNoticed(ids.map(Number));
        else
          indexedItemsNoticed(
            ids.map((value) => Number(String(value).split("-").pop())),
          );
        monitoredSetNoticed(
          type,
          ids,
          extraData as
            Record<string, DeletedCollectionNotifierData> | undefined,
        );
      },
    },
    ["item", "collection", "collection-item", "group"],
    "citation-tracker-store",
  );
  return () => Zotero.Notifier.unregisterObserver(id);
}

function monitoredSetNoticed(
  type: string,
  ids: readonly (number | string)[],
  extraData: Record<string, DeletedCollectionNotifierData> | undefined,
): void {
  const snapshot = getEffectiveMonitoringSnapshot();
  // A pending set is made from Zotero's objects of the moment it is ready.
  if (snapshot.pending) return;
  if (observedSet?.snapshot !== snapshot)
    observedSet = {
      snapshot,
      observation: observeEffectiveMonitoring(snapshot, () => ""),
    };
  if (
    monitoringNoticeApplies(
      observedSet.observation,
      type,
      ids,
      extraData,
      getMonitoredCollectionRefs(),
    )
  )
    monitoringChanged();
}

function groupsKey(): string {
  const groups: string[] = [];
  for (const library of Zotero.Libraries.getAll()) {
    if (library.libraryType !== "group") continue;
    let path = "";
    try {
      path = Zotero.URI.getLibraryPath(library.libraryID);
    } catch {
      // The group is just being created; its own notice follows.
    }
    groups.push(JSON.stringify([library.libraryID, path, library.name]));
  }
  return groups.sort().join("\n");
}

/** Zotero also sends a group notice for the time of the last sync: only a
 * group that arrived, left or changed renews what is kept of the groups. */
function groupsNoticed(): void {
  const groups = groupsKey();
  if (groups === knownGroups) {
    trackMonitoring();
    return;
  }
  knownGroups = groups;
  const maps = libraryPaths();
  for (const [id, path] of [...maps.byId])
    if (path.startsWith("groups/")) {
      maps.byId.delete(id);
      maps.byPath.delete(path);
    }
  registerLibraryPaths();
  monitoringRules = undefined;
  trackMonitoring();
  refreshLibraryIndex();
}

/** Asks the views that read cards to read these papers again, without a
 * change of the store (a click that changed nothing). */
export function trackerStoreReread(paths: readonly ObjectPath[]): void {
  for (const listener of [...listeners]) {
    try {
      listener(paths);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

function published(paths: readonly ObjectPath[] | "all"): void {
  trackMonitoring();
  availabilityChanged();
  for (const listener of [...listeners]) {
    try {
      listener(paths);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

/**
 * Library parts of the paths, as `Zotero.URI.getLibraryPath` gave them when
 * the runtime started. That of the user library stays for the runtime's life,
 * so that a library that becomes synced meanwhile keeps the paths its rows
 * have; the next start moves them (`TrackerStore.moveLibrary`). Those of the
 * groups follow the groups (`groupsNoticed`).
 */
function libraryPaths() {
  if (!libraries) {
    libraries = { byId: new Map(), byPath: new Map() };
    registerLibraryPaths();
  }
  return libraries;
}

function registerLibraryPaths(): void {
  try {
    for (const library of Zotero.Libraries.getAll())
      libraryPath(library.libraryID);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function libraryPath(libraryID: number): string | undefined {
  const maps = libraries ?? libraryPaths();
  const known = maps.byId.get(libraryID);
  if (known !== undefined) return known;
  try {
    const path = Zotero.URI.getLibraryPath(libraryID);
    if (typeof path !== "string" || !path) return undefined;
    maps.byId.set(libraryID, path);
    if (!maps.byPath.has(path)) maps.byPath.set(path, libraryID);
    return path;
  } catch {
    return undefined;
  }
}

export function trackerItemPath(
  libraryID: number,
  key: string,
): ObjectPath | undefined {
  const library = libraryPath(libraryID);
  return library ? `${library}/items/${key}` : undefined;
}

export function trackerCollectionPath(
  libraryID: number,
  key: string,
): ObjectPath | undefined {
  const library = libraryPath(libraryID);
  return library ? `${library}/collections/${key}` : undefined;
}

/** The Zotero item or collection of a path, when its library is here. */
export function trackerPathTarget(
  path: ObjectPath,
):
  | { libraryID: number; key: string; kind: "items" | "collections" }
  | undefined {
  const match = /^(.+)\/(items|collections)\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  const libraryID = libraryPaths().byPath.get(match[1]);
  return libraryID === undefined
    ? undefined
    : {
        libraryID,
        key: match[3],
        kind: match[2] as "items" | "collections",
      };
}

/**
 * The last value read, also while a write is pending: for the monitoring set,
 * the coverage and the schedule, which stay as they are until the write's
 * reread. What shows an unread state uses `trackerReadState` instead.
 */
export function trackerKnown<T>(read: TrackerRead<T> | undefined) {
  if (read?.kind === "value") return read.value;
  return read?.kind === "pending" ? read.previous : undefined;
}

/** The last known summary of an item; undefined while there is none. */
export function trackerSummary(target: {
  libraryID: number;
  key: string;
}): PaperSummary | undefined {
  const path = trackerItemPath(target.libraryID, target.key);
  return path
    ? trackerKnown(activeTrackerRuntime()?.projection.summary(path))
    : undefined;
}

/** The cards of a paper, with an answer also while no store is open. */
export async function trackerCitations(
  path: ObjectPath,
): Promise<TrackerRead<CitationView[]>> {
  const runtime = activeTrackerRuntime();
  if (!runtime) return { kind: "pending" };
  try {
    return await runtime.citations(path);
  } catch (error) {
    return { kind: "failed", error: error as Error };
  }
}

// ---------------------------------------------------------------------------
// Design R1 and R2: one generation, availability and the unread views.

let generation = 0;
let pendingWrites = 0;
/** The generation at which the present runtime was opened, or the last one
 * stopped: what was read before it is not kept. */
let retainFrom = 0;
const availabilityListeners = new Set<() => void>();
let availabilityQueued = false;
let announcedMonitoring = 0;

/** Something an unread view derives its fields from changed state: a write
 * was submitted, the library index, the monitored set or a projection
 * changed. The listeners are called once per turn of the
 * event loop. */
export function subscribeTrackerAvailability(listener: () => void): () => void {
  availabilityListeners.add(listener);
  return () => availabilityListeners.delete(listener);
}

function availabilityChanged(): void {
  if (availabilityQueued) return;
  availabilityQueued = true;
  Promise.resolve().then(() => {
    availabilityQueued = false;
    for (const listener of [...availabilityListeners]) {
      try {
        listener();
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
    // One notice for the views without a subscription of their own, such as
    // the native column.
    const kind =
      announcedMonitoring === monitoringRevision ? "citations" : "monitoring";
    announcedMonitoring = monitoringRevision;
    notifyCitationUiChanged({ kind });
  });
}

/** The runtime calls this synchronously when it accepts a writing method,
 * before the store call is queued: every view is behind from now on. */
export function trackerWriteSubmitted(): void {
  pendingWrites++;
  generation++;
  availabilityChanged();
}

/** The runtime calls this when the store call of a writing method settled,
 * resolved or rejected, before it reads the projection again. A value that
 * was behind stays so until that read replaces it, so nothing is announced. */
export function trackerWriteSettled(): void {
  if (pendingWrites > 0) pendingWrites--;
  generation++;
}

export type UnreadAvailability = "current" | "updating" | "unavailable";

/** What a successful read was taken under. */
export interface UnreadReadStamp {
  store: number;
  /** The library index generation, for a view that declares the index. */
  index?: number;
  /** The selection the read was for, for a view that declares one. */
  selection?: string;
}

/** The stamp a read started now carries. */
export function unreadReadStamp(options: {
  index?: boolean;
  selection?: string;
}): UnreadReadStamp {
  return {
    store: generation,
    ...(options.index ? { index: libraryIndex.generation } : {}),
    ...(options.selection !== undefined
      ? { selection: options.selection }
      : {}),
  };
}

/** True while a read that started with this stamp may still publish. */
export function unreadReadPublishable(stamp: UnreadReadStamp): boolean {
  return (
    stamp.store === generation &&
    (stamp.index === undefined || stamp.index === libraryIndex.generation)
  );
}

/**
 * Design R1: the fields derived from a read are current only while that read
 * is the latest and no write is pending (a store that stopped taking writes
 * still reads, and its settlement read is current). A write leaves them
 * updating, whatever number of writes overlaps, until a later read replaces
 * them. They are unavailable without a successful read for this selection,
 * without the library index they need, and once the runtime they were read
 * under has ended. There is no default value.
 */
export function unreadAvailability(
  stamp: UnreadReadStamp | undefined,
  selection?: string,
): UnreadAvailability {
  if (!stamp) return "unavailable";
  if (stamp.selection !== undefined && stamp.selection !== selection)
    return "unavailable";
  if (
    stamp.index !== undefined &&
    (stamp.index !== libraryIndex.generation ||
      libraryIndex.read.kind !== "value")
  )
    return "unavailable";
  if (!pendingWrites && stamp.store === generation) return "current";
  return stamp.store >= retainFrom ? "updating" : "unavailable";
}

/** An input of an unread view as it may be shown (design R1): current, the
 * value a write made behind, marked as updating, or unavailable. */
export function trackerReadState<T>(
  read: TrackerRead<T> | undefined,
):
  | { availability: "current" | "updating"; value: T }
  | { availability: "unavailable"; value?: undefined } {
  if (read?.kind === "value")
    return { availability: "current", value: read.value };
  if (
    read?.kind === "pending" &&
    "previous" in read &&
    active &&
    unreadAvailability({ store: active.projection.revision }) === "updating"
  )
    return { availability: "updating", value: read.previous as T };
  return { availability: "unavailable" };
}

/** The availability of the projection's summaries. */
export function trackerProjectionAvailability(): UnreadAvailability {
  return trackerReadState(active?.projection.summaries()).availability;
}

/** The unread state of one item as a view draws it: the projected summary
 * with its availability. */
export function trackerSummaryState(target: {
  libraryID: number;
  key: string;
}): { availability: UnreadAvailability; summary?: PaperSummary } {
  const path = trackerItemPath(target.libraryID, target.key);
  // The store holds no paper of a library without a path.
  if (!path) return { availability: trackerProjectionAvailability() };
  const { availability, value } = trackerReadState(
    active?.projection.summary(path),
  );
  return { availability, summary: value };
}

// The unread view registry. Each view module registers its fields once; the
// architecture check compares this registry with the views that exist.

export type UnreadInput =
  | "summary"
  | "summaries"
  | "collections"
  | "citations"
  | "library-index"
  | "selection";

export interface UnreadViewField {
  id: string;
  kind:
    | "count"
    | "cards"
    | "relations"
    | "unread-works"
    | "unread-work-count"
    | "latest-unread";
  inputs: readonly UnreadInput[];
}

export interface UnreadViewDescriptor {
  id: string;
  fields: readonly UnreadViewField[];
  filters: readonly string[];
}

/** The registered unread views. Declared with `var` and no initializer, so
 * that a view module that is initialized first can still register. */
// eslint-disable-next-line no-var
var registeredUnreadViews: UnreadViewDescriptor[] | undefined;

export function registerUnreadView(
  descriptor: UnreadViewDescriptor,
): UnreadViewDescriptor {
  registeredUnreadViews ??= [];
  if (!registeredUnreadViews.some((view) => view.id === descriptor.id))
    registeredUnreadViews.push(descriptor);
  return descriptor;
}

/** The production registry of unread views (T1). */
export const unreadViews: readonly UnreadViewDescriptor[] = new Proxy(
  [] as UnreadViewDescriptor[],
  {
    get(_target, property) {
      const views = (registeredUnreadViews ??= []);
      const value = Reflect.get(views, property, views);
      return typeof value === "function" ? value.bind(views) : value;
    },
    has(_target, property) {
      return Reflect.has((registeredUnreadViews ??= []), property);
    },
    ownKeys() {
      return Reflect.ownKeys((registeredUnreadViews ??= []));
    },
    getOwnPropertyDescriptor(_target, property) {
      return Reflect.getOwnPropertyDescriptor(
        (registeredUnreadViews ??= []),
        property,
      );
    },
  },
);

// Asynchronous work of the views, so that a caller can wait until the work
// already requested for an opened view has finished (it starts nothing).

const viewWork = new WeakMap<object, Map<string, Set<Promise<unknown>>>>();
const globalViewWork = {};
let gatewayBusy: (() => Promise<unknown> | undefined) | undefined;

/** The runtime registers how to wait for its queued steps: the function
 * returns a promise while steps are queued, undefined when it is idle. */
export function setTrackerGatewayIdle(
  busy?: () => Promise<unknown> | undefined,
): void {
  gatewayBusy = busy;
}

type SyncWatch = (show: (state: RailSyncState) => void) => () => void;
let syncWatch: SyncWatch | undefined;

/** The runtime registers how to follow the state of its synchronization. */
export function setTrackerSyncWatch(watch?: SyncWatch): void {
  syncWatch = watch;
}

/** Tells the state now and after each change until the answered function is called;
 * without a running store it tells nothing and answers nothing. */
export const watchTrackerSync = (
  show: (state: RailSyncState) => void,
): (() => void) | undefined => syncWatch?.(show);

/** Records work of a view in a window (or of a window-less view). */
export function trackUnreadViewWork<T>(
  window: object | undefined,
  view: string,
  work: Promise<T>,
): Promise<T> {
  const owner = window ?? globalViewWork;
  let views = viewWork.get(owner);
  if (!views) viewWork.set(owner, (views = new Map()));
  let set = views.get(view);
  if (!set) views.set(view, (set = new Set()));
  const entries = set;
  const entry = work.then(
    () => undefined,
    () => undefined,
  );
  entries.add(entry);
  void entry.then(() => entries.delete(entry));
  return work;
}

// Design G-1: a publication with many rows is painted in batches that yield;
// each batch rechecks that its read is still current and stops when behind.

/** One yield of a batched publication, with the rows still to paint. */
export interface UnreadPublicationBatch {
  view: "center-sidebar" | "center-detail";
  remaining: number;
}

let publicationBatchHook:
  ((batch: UnreadPublicationBatch) => Promise<void>) | undefined;

/** An observation seam at the batch boundary (tests hold a yield here). */
export function setUnreadPublicationBatchHook(
  hook: ((batch: UnreadPublicationBatch) => Promise<void>) | undefined,
): void {
  publicationBatchHook = hook;
}

/**
 * The yield between two batches of a publication. A publication that fell
 * behind during the yield does not enter the next batch.
 */
export async function unreadPublicationBatch(
  batch: UnreadPublicationBatch,
  ticket: PublicationTicket,
): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  if (ticketCurrent(ticket)) await publicationBatchHook?.(batch);
}

/** Waits until the work already requested for an opened view finished: the
 * gateway's queued steps, a library index build and the view's own reads and
 * renders. It neither refreshes nor sends a notice. */
export async function whenUnreadViewSettled(
  window: Window | undefined,
  view: string,
): Promise<void> {
  for (;;) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const pending: Promise<unknown>[] = [
      ...(viewWork.get(window ?? globalViewWork)?.get(view) ?? []),
      ...(window ? (viewWork.get(globalViewWork)?.get(view) ?? []) : []),
    ];
    if (libraryIndex.build) pending.push(libraryIndex.build);
    const steps = gatewayBusy?.();
    if (steps) pending.push(steps);
    if (!pending.length && !availabilityQueued) return;
    await Promise.allSettled(pending);
  }
}

// The library index the unread views use (design R1): which papers each
// collection holds and which local items carry a DOI. Built through the
// gateway; a build that a later one superseded never publishes. Under the
// switch it is the only library index the views read (design R2).

export interface TrackerLibraryIndex {
  /** Paper paths by collection ID, including the papers of subcollections. */
  collections: Map<number, Set<ObjectPath>>;
  /** Local items by normalized DOI, in the form the Center classifies the
   * works it lists by. */
  dois: LocalCitationLibraryIndex;
}

const libraryIndex: {
  /** 0 until the first build starts. */
  generation: number;
  read: TrackerRead<TrackerLibraryIndex>;
  build?: Promise<void>;
  /** Settles the build under way when a later one begins. */
  overtake?: () => void;
  /** What the built index holds for each item (`indexEntry`). */
  entries?: ReadonlyMap<number, string>;
  /** What the built index rests on for each collection in it. */
  states?: ReadonlyMap<number, IndexedCollection>;
  /** The items Zotero sent a notice of since the scan under way began. */
  noticed: Set<number>;
} = { generation: 0, read: { kind: "pending" }, noticed: new Set() };

/** The library index: pending also before its first build. */
export function trackerLibraryIndex(): TrackerRead<TrackerLibraryIndex> {
  return libraryIndex.read;
}

/** What the index in use rests on, for the tests that compare it with a scan. */
export function trackerLibraryIndexBasis(): Partial<
  Pick<IndexParts, "entries" | "states">
> {
  const { entries, states } = libraryIndex;
  return { entries, states };
}

/** Builds the index once if it was never built. */
export function ensureTrackerLibraryIndex(): void {
  if (!libraryIndex.generation) refreshLibraryIndex();
}

function refreshLibraryIndex(): void {
  void rebuildTrackerLibraryIndex().catch((error: unknown) =>
    Zotero.logError(error as Error),
  );
}

/** The production library membership rebuild. Views that declare the index
 * are unavailable until it completes; a failure leaves them unavailable. A
 * build settles at once when a later one overtakes it. */
export function rebuildTrackerLibraryIndex(): Promise<void> {
  libraryIndex.generation++;
  const ticket = publicationTicket(() => libraryIndex.generation);
  const publish = (
    read: TrackerRead<TrackerLibraryIndex>,
    entries?: ReadonlyMap<number, string>,
    states?: ReadonlyMap<number, IndexedCollection>,
  ) =>
    publishIf(ticket, () => {
      libraryIndex.read = read;
      libraryIndex.entries = entries;
      libraryIndex.states = states;
      if (read.kind !== "pending") libraryIndex.build = undefined;
      availabilityChanged();
    });
  publish({ kind: "pending" });
  libraryIndex.overtake?.();
  const overtaken = new Promise<void>((resolve) => {
    libraryIndex.overtake = resolve;
  });
  const build = async () => {
    let scan: Awaited<ReturnType<typeof scanLibraries>>;
    do {
      libraryIndex.noticed.clear();
      scan = await scanLibraries(ticket);
      // A change during the scan that the scan does not hold: scan again.
    } while (scan && indexDiffers(scan.entries, libraryIndex.noticed));
    if (scan)
      publish({ kind: "value", value: scan.index }, scan.entries, scan.states);
  };
  const work = Promise.race([build(), overtaken]).then(
    () => undefined,
    (error: unknown) => {
      if (publish({ kind: "failed", error: error as Error })) throw error;
    },
  );
  libraryIndex.build = work.catch(() => undefined);
  return work;
}

function indexedLibrary({ libraryType }: { libraryType: string }): boolean {
  return libraryType === "user" || libraryType === "group";
}

/** What the index holds for an item: its path, DOI and collections, or
 * nothing when it does not belong in the index. */
function indexEntry(item: Zotero.Item | false): string {
  if (!item || item.deleted || !item.isRegularItem() || !item.isTopLevelItem())
    return "";
  // A feed has a path of its own, but a scan passes it over.
  const library = Zotero.Libraries.get(item.libraryID);
  if (library && !indexedLibrary(library)) return "";
  const path = trackerItemPath(item.libraryID, item.key);
  return path
    ? JSON.stringify([
        path,
        normalizeCitationDoi(String(item.getField("DOI") || "")),
        ...[...item.getCollections()].sort((a, b) => a - b),
      ])
    : "";
}

function indexDiffers(
  entries: ReadonlyMap<number, string>,
  itemIDs: Iterable<number>,
): boolean {
  try {
    for (const itemID of itemIDs)
      if (indexEntry(Zotero.Items.get(itemID)) !== (entries.get(itemID) ?? ""))
        return true;
    return false;
  } catch {
    // An item that cannot be looked up is not known to be absent.
    return true;
  }
}

function indexedItemsNoticed(itemIDs: readonly number[]): void {
  const { read, noticed } = libraryIndex;
  if (read.kind === "pending") for (const id of itemIDs) noticed.add(id);
  else if (!updateLibraryIndex(itemIDs)) refreshLibraryIndex();
}

/**
 * Brings these items up to date in the built index, before any view hears of
 * them. The generation of the index stays, because what the views have read
 * of the store does not rest on it: the DOIs whose lists of local items are
 * other objects than before are the ones that changed. False when something
 * could not be read, so that only a scan can tell.
 */
function updateLibraryIndex(itemIDs: readonly number[]): boolean {
  const { read, entries, states } = libraryIndex;
  if (read.kind !== "value" || !entries || !states) return false;
  try {
    const draft = new IndexDraft({ index: read.value, entries, states });
    let changed = false;
    for (const itemID of itemIDs)
      if (draft.take(itemID, Zotero.Items.get(itemID))) changed = true;
    if (!changed) return true;
    const { parts } = draft;
    libraryIndex.read = { kind: "value", value: parts.index };
    libraryIndex.entries = parts.entries;
    libraryIndex.states = parts.states;
    availabilityChanged();
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/** What the index rests on for a collection in it (design S6). */
interface IndexedCollection {
  deleted: boolean;
  parentID: number | undefined;
  /** The location, for a collection of papers with a DOI, and how many. */
  location?: { path: string | undefined; papers: number };
}

interface IndexParts {
  index: TrackerLibraryIndex;
  entries: ReadonlyMap<number, string>;
  states: ReadonlyMap<number, IndexedCollection>;
}

/**
 * An index being made, by a scan from nothing or from the index in use with
 * the items that changed. What it started from is not altered: a map, a set or
 * a list is copied before its first change, and shared as long as it has none.
 */
class IndexDraft {
  private readonly own = new WeakSet<object>();
  private readonly libraries = Zotero.Libraries.getAll();

  constructor(
    readonly parts: IndexParts = {
      index: { collections: new Map(), dois: new Map() },
      entries: new Map(),
      states: new Map(),
    },
  ) {
    this.parts = { ...parts, index: { ...parts.index } };
  }

  /** Puts in what the index holds for an item now, in place of what it held;
   * false when both are the same. */
  take(itemID: number, item: Zotero.Item | false): boolean {
    const { parts } = this;
    const before = parts.entries.get(itemID) ?? "";
    const now = indexEntry(item);
    if (now === before) return false;
    const [oldPath, oldDoi, old] = entryParts(before);
    const [path, doi, collectionIDs] = entryParts(now);
    // Where the item was, by the ancestry it was put in with.
    const left = new Set(old.flatMap((id) => this.ancestors(id)));
    const joined = new Set(collectionIDs.flatMap((id) => this.ancestors(id)));
    if (oldDoi) this.leaveDoi(itemID, oldDoi, old);
    for (const id of joined)
      if (!left.has(id) || path !== oldPath) this.join(id, path);
    if (item && doi) this.joinDoi(item, doi);
    for (const id of left)
      if (!joined.has(id) || path !== oldPath) this.leave(id, oldPath);
    parts.entries = this.owned(parts.entries, copyMap);
    if (now) (parts.entries as Map<number, string>).set(itemID, now);
    else (parts.entries as Map<number, string>).delete(itemID);
    return true;
  }

  /** The value itself when this draft made it, otherwise a copy of it. */
  private owned<T extends object>(value: T, copy: (value: T) => T): T {
    if (this.own.has(value)) return value;
    const made = copy(value);
    this.own.add(made);
    return made;
  }

  private get states(): Map<number, IndexedCollection> {
    this.parts.states = this.owned(this.parts.states, copyMap);
    return this.parts.states as Map<number, IndexedCollection>;
  }

  private stateOf(id: number): IndexedCollection {
    let state = this.parts.states.get(id);
    if (!state) this.states.set(id, (state = collectionState(id)));
    return state;
  }

  /** The collection and those above it. */
  private ancestors(id: number): number[] {
    const result: number[] = [];
    let current: number | undefined = id;
    while (current && !result.includes(current)) {
      result.push(current);
      current = this.stateOf(current).parentID;
    }
    return result;
  }

  private join(id: number, path: ObjectPath): void {
    const collections = this.collections();
    const paths = this.owned(collections.get(id) ?? NO_PATHS, copySet);
    collections.set(id, paths.add(path));
  }

  /** The state of a collection goes with the last paper in or below it. */
  private leave(id: number, path: ObjectPath): void {
    const collections = this.collections();
    const paths = this.owned(collections.get(id) ?? NO_PATHS, copySet);
    paths.delete(path);
    if (paths.size) {
      collections.set(id, paths);
      return;
    }
    collections.delete(id);
    this.states.delete(id);
  }

  private collections(): TrackerLibraryIndex["collections"] {
    const { index } = this.parts;
    return (index.collections = this.owned(index.collections, copyMap));
  }

  private dois(): LocalCitationLibraryIndex {
    const { index } = this.parts;
    return (index.dois = this.owned(index.dois, copyMap));
  }

  private joinDoi(item: Zotero.Item, doi: string): void {
    const collectionIDs = item.getCollections();
    const position = this.position(item.libraryID);
    const dois = this.dois();
    const matches = this.owned(dois.get(doi) ?? [], copyList);
    const match = {
      itemID: item.id,
      itemKey: item.key,
      doi,
      collectionIDs,
      collectionPaths: collectionIDs.flatMap((id) => {
        const path = this.located(id);
        return path ? [path] : [];
      }),
      libraryID: item.libraryID,
      libraryName: this.libraries[position]?.name ?? "",
    };
    // The order of a scan: that of the libraries, then that of the keys, in
    // which Zotero gives the items of one.
    const behind = matches.findIndex(({ libraryID, itemKey }) =>
      libraryID === item.libraryID
        ? itemKey > item.key
        : this.position(libraryID) > position,
    );
    matches.splice(behind < 0 ? matches.length : behind, 0, match);
    dois.set(doi, matches);
  }

  /** The location of a collection that one more paper with a DOI is in. */
  private located(id: number): string | undefined {
    const state = this.stateOf(id);
    const { path, papers } = state.location ?? {
      path: resolveZoteroCollectionLocation(id)?.path,
      papers: 0,
    };
    this.states.set(id, { ...state, location: { path, papers: papers + 1 } });
    return path;
  }

  private leaveDoi(
    itemID: number,
    doi: string,
    collectionIDs: readonly number[],
  ): void {
    const dois = this.dois();
    const matches = (dois.get(doi) ?? []).filter(
      (match) => match.itemID !== itemID,
    );
    if (matches.length) dois.set(doi, matches);
    else dois.delete(doi);
    for (const id of collectionIDs) {
      const { location, ...state } = this.stateOf(id);
      if (location && location.papers > 1)
        this.states.set(id, {
          ...state,
          location: { ...location, papers: location.papers - 1 },
        });
      else this.states.set(id, state);
    }
  }

  private position(libraryID: number): number {
    return this.libraries.findIndex(
      (library) => library.libraryID === libraryID,
    );
  }
}

const NO_PATHS = new Set<ObjectPath>();
const copySet = (paths: Set<ObjectPath>) => new Set(paths);
const copyList = <T>(list: readonly T[]) => [...list];
const copyMap = <K, V>(map: ReadonlyMap<K, V>) => new Map(map);

/** The parts of what `indexEntry` gives for an item. */
function entryParts(
  entry: string,
): [path: ObjectPath, doi: string, collectionIDs: number[]] {
  if (!entry) return ["", "", []];
  const [path, doi, ...collectionIDs] = JSON.parse(entry) as [
    string,
    string,
    ...number[],
  ];
  return [path, doi, collectionIDs];
}

function collectionState(id: number): IndexedCollection {
  const collection = Zotero.Collections.get(id);
  return {
    deleted: !collection || collection.deleted,
    parentID:
      (collection && (collection.parentID as number | false)) || undefined,
  };
}

/** A notice of collections builds the index anew only when what it rests on
 * changed (design S6), or while it is not built. */
function indexedCollectionsNoticed(collectionIDs: readonly number[]): void {
  const { read, entries, states } = libraryIndex;
  if (
    read.kind !== "value" ||
    !entries ||
    !states ||
    collectionsDiffer(states, entries, collectionIDs)
  )
    refreshLibraryIndex();
}

function collectionsDiffer(
  states: ReadonlyMap<number, IndexedCollection>,
  entries: ReadonlyMap<number, string>,
  noticedIDs: readonly number[],
): boolean {
  try {
    for (const [id, { deleted, parentID, location }] of states) {
      const now = collectionState(id);
      if (
        now.deleted !== deleted ||
        now.parentID !== parentID ||
        (location &&
          resolveZoteroCollectionLocation(id)?.path !== location.path)
      )
        return true;
    }
    return noticedIDs.some((id) => {
      if (states.has(id)) return false;
      const collection = Zotero.Collections.get(id);
      return (
        collection &&
        !collection.deleted &&
        [collection, ...Zotero.Collections.getByParent(id, true)].some((one) =>
          one.getChildItems(true).some((itemID) => entries.has(itemID)),
        )
      );
    });
  } catch {
    return true;
  }
}

/** The gateway's DOI index for a command that cannot go on without one: waits
 * for the build under way, and builds again after a failed one. */
export async function settledTrackerCitationIndex(): Promise<LocalCitationLibraryIndex> {
  for (;;) {
    const { read, build } = libraryIndex;
    if (read.kind === "value") return read.value.dois;
    if (build) {
      await build;
      continue;
    }
    await rebuildTrackerLibraryIndex();
  }
}

/** One scan of the libraries; undefined once a later build overtook it. */
async function scanLibraries(
  ticket: PublicationTicket,
): Promise<IndexParts | undefined> {
  const draft = new IndexDraft();
  for (const library of Zotero.Libraries.getAll()) {
    if (!indexedLibrary(library)) continue;
    // A group being created: its own notice builds the index again.
    if (!libraryPath(library.libraryID)) continue;
    try {
      await loadLibraryItems(library.libraryID);
    } catch {
      // Zotero cannot load this library: the index stays pending until the
      // group is left or the next start.
      await new Promise<never>(() => undefined);
    }
    if (!ticketCurrent(ticket)) return undefined;
    const ids = (await Zotero.Items.getAll(
      library.libraryID,
      true,
      false,
      true,
    )) as unknown as number[];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const items = (await Zotero.Items.getAsync(
        ids.slice(offset, offset + 500),
      )) as Zotero.Item[];
      for (const item of items) draft.take(item.id, item);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (!ticketCurrent(ticket)) return undefined;
    }
  }
  return draft.parts;
}

/** Whether a paper counts as monitored for the views: directly, from the
 * projection, or through a monitored collection (the effective set); unknown
 * while the set is pending. */
export function trackerPaperMonitored(
  item: Zotero.Item,
): ReturnType<typeof isPaperEffectivelyMonitored> {
  return isPaperEffectivelyMonitored(item);
}

// The library reads the views use, all through this module (design R2: no
// view reads the library index or the monitoring set directly).

/** The effectively monitored papers; undefined while the set is pending. */
export function trackerMonitoredItems(): Zotero.Item[] | undefined {
  const snapshot = getEffectiveMonitoringSnapshot();
  return snapshot.pending ? undefined : snapshot.items;
}

/** The effective monitoring set with its identities, or that it is pending. */
export function trackerMonitoringSnapshot(): ReturnType<
  typeof getEffectiveMonitoringSnapshot
> {
  return getEffectiveMonitoringSnapshot();
}

/** How a paper is monitored: directly, through a collection, both or not;
 * unknown while the set is pending. */
export function trackerPaperMonitoringSource(
  item: Zotero.Item,
): ReturnType<typeof paperMonitoringSource> {
  return paperMonitoringSource(item);
}

/** The monitoring set the read API reports, when it is established. */
export function trackerMonitoringPeek(): ReturnType<
  typeof peekTrackerMonitoring
> {
  return peekTrackerMonitoring();
}

/** The local citation library index of the Center's own lists, without the
 * tracker store switch. With it every view reads trackerLibraryIndex. */
export function trackerCitationLibraryIndex(): ReturnType<
  typeof getLocalCitationLibraryIndex
> {
  if (trackerStoreEnabled())
    throw new Error("The old library index is not read with the tracker store");
  return getLocalCitationLibraryIndex();
}

/** What a Center window reads of its library index. */
export type CenterLibraryIndexReader = Pick<
  CenterLibraryIndex,
  "current" | "failed" | "loading" | "refresh" | "dispose"
>;

/**
 * A Center window's library index: its own scan, or under the tracker store
 * switch the gateway's index, so that the map, the selected list and the
 * References view follow its pending, failed and built states (design R2: no
 * view reads a library index other than the gateway's). The window's host
 * hears of a build's start and end as it hears of its own scan's.
 */
export function createCenterLibraryIndex(
  ...options: ConstructorParameters<typeof CenterLibraryIndex>
): CenterLibraryIndexReader {
  if (!trackerStoreEnabled()) return new CenterLibraryIndex(...options);
  const [host] = options;
  let seen = libraryIndex.read;
  const stop = subscribeTrackerAvailability(() => {
    const { read } = libraryIndex;
    if (host.closed || read === seen) return;
    const before = seen;
    seen = read;
    if (read.kind === "value" && before.kind === "value") {
      // An update in place: nothing is pending, but what the lists of local
      // items say may be another thing.
      if (read.value.dois === before.value.dois) return;
      host.beginning();
    }
    if (read.kind === "pending") host.beginning();
    else host.settled();
  });
  return {
    get current() {
      const { read } = libraryIndex;
      return read.kind === "value" ? read.value.dois : undefined;
    },
    get failed() {
      return libraryIndex.read.kind === "failed";
    },
    get loading() {
      return Boolean(libraryIndex.build);
    },
    refresh: () => rebuildTrackerLibraryIndex(),
    dispose: () => {
      stop();
    },
  };
}
