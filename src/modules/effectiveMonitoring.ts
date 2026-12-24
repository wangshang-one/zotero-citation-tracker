import {
  getMonitoredCollectionRefs,
  getMonitoredPaperRefs,
  getMonitoringStateRevision,
  type MonitoredCollectionRef,
  type MonitoredPaperRef,
} from "./monitoringState";
import {
  localStateRuntimeEpoch,
  readLocalStateSnapshot,
} from "./localStateAccess";
import { PassiveTrackerMonitoring } from "./trackerReadMonitoring";
import {
  activeTrackerRuntime,
  trackerMonitoringRevision,
  trackerRuntimeEpoch,
  trackerStoreEnabled,
} from "./trackerStoreAccess";
import { MAX_SYNC_PAPERS } from "./syncPrimitives";
type TrackerMonitoringKey = {
  epoch: number;
  papers: string;
  collections: string;
};
const trackerMonitoring = new PassiveTrackerMonitoring<TrackerMonitoringKey>(
  (a, b) =>
    a?.epoch === b?.epoch &&
    a?.papers === b?.papers &&
    a?.collections === b?.collections,
);
function trackerMonitoringFingerprint(): TrackerMonitoringKey | undefined {
  // Under the tracker store switch membership changes with the store's
  // monitoring revision, for the runtime that published it.
  if (trackerStoreEnabled())
    return activeTrackerRuntime()
      ? {
          epoch: trackerRuntimeEpoch(),
          papers: String(trackerMonitoringRevision()),
          collections: "",
        }
      : undefined;
  const snapshot = readLocalStateSnapshot();
  return snapshot
    ? {
        epoch: localStateRuntimeEpoch(),
        papers: snapshot.payload.monitoredPapers,
        collections: snapshot.payload.monitoredCollections,
      }
    : undefined;
}
/** Memory-only peek. It never calls currentSnapshot or loads item data. */
export function peekTrackerMonitoring() {
  return trackerMonitoring.peek(trackerMonitoringFingerprint());
}
function publishTrackerMonitoring(snapshot: EffectiveMonitoringSnapshot): void {
  try {
    const fingerprint = trackerMonitoringFingerprint();
    if (!fingerprint || snapshot.items.length > MAX_SYNC_PAPERS) {
      trackerMonitoring.invalidate();
      return;
    }
    trackerMonitoring.publish(
      fingerprint,
      snapshot.items.map((item) => ({
        item: { libraryID: item.libraryID, key: item.key },
        source: paperMonitoringSourceFromSnapshot(item, snapshot),
      })),
    );
  } catch {
    trackerMonitoring.invalidate();
  }
}

export interface EffectiveMonitoringAdapter {
  item(libraryID: number, key: string): Zotero.Item | false;
  collection(libraryID: number, key: string): Zotero.Collection | false;
  descendants(collection: Zotero.Collection): Zotero.Collection[];
  childItems(collection: Zotero.Collection): Zotero.Item[];
}

/** The set is not known yet (`monitoringReady`): there is no other answer. */
export interface PendingMonitoring {
  pending: true;
}

export interface EffectiveMonitoringSnapshot {
  pending?: undefined;
  /** Rules whose paper or collection Zotero does not have. They are left out
   * of the set and stay in the store. */
  unresolvedIdentities?: ReadonlySet<string>;
  items: Zotero.Item[];
  itemIdentities: ReadonlySet<string>;
  directPaperIdentities: ReadonlySet<string>;
  directCollectionRowIDs: ReadonlySet<string>;
  collectionScopeIDs: ReadonlySet<number>;
}

const PENDING_MONITORING: PendingMonitoring = { pending: true };

export type PaperMonitoringSource = "none" | "direct" | "collection" | "both";

/** Whether a paper is monitored; unknown while the set is pending. */
export type PaperMonitored = boolean | "unknown";

const zoteroAdapter: EffectiveMonitoringAdapter = {
  item: (libraryID, key) => Zotero.Items.getByLibraryAndKey(libraryID, key),
  collection: (libraryID, key) =>
    Zotero.Collections.getByLibraryAndKey(libraryID, key),
  descendants: (collection) =>
    Zotero.Collections.getByParent(collection.id, true),
  childItems: (collection) => collection.getChildItems(),
};

let cachedMonitoringStateRevision = -1;
let cachedSnapshot: EffectiveMonitoringSnapshot | PendingMonitoring | undefined;
let libraryEpoch = 0;
let cachedLibraryEpoch = -1;

export function invalidateEffectiveMonitoringIndex(): void {
  libraryEpoch++;
  trackerMonitoring.invalidate();
}

/** Zotero's loads the plugin asked for. A failed one stays: Zotero's own
 * promise for it never settles, so it is not asked for again. */
const itemLoads = new WeakMap<object, Promise<void>>();
/** The libraries whose load the monitored set already waits for. */
const awaitedLibraries = new WeakSet<object>();

/**
 * Asks Zotero to load the items of a library, which it otherwise does only
 * when the library is opened: until then asking for one of them throws.
 * Undefined when they are loaded or the library is not here.
 */
export function loadLibraryItems(libraryID: number): Promise<void> | undefined {
  const library = Zotero.Libraries.get(libraryID);
  if (!library || library.getDataLoaded("item")) return undefined;
  let load = itemLoads.get(library);
  if (!load) {
    load = library.waitForDataLoad("item");
    itemLoads.set(library, load);
    load.then(
      () => itemLoads.delete(library),
      (error: unknown) => Zotero.logError(error as Error),
    );
  }
  return load;
}

/**
 * The one readiness question of the monitored set: the rules are readable and
 * every library a rule names, if Zotero has it, has its items loaded. With
 * `again`, missing loads are asked for and `again` runs after each of them.
 */
export function monitoringReady(again?: () => void): boolean {
  if (trackerStoreEnabled() && !activeTrackerRuntime()) return false;
  let ready = true;
  const libraryIDs = new Set(
    [...getMonitoredPaperRefs(), ...getMonitoredCollectionRefs()].map(
      ({ libraryID }) => libraryID,
    ),
  );
  for (const libraryID of libraryIDs) {
    const library = Zotero.Libraries.get(libraryID);
    if (!library || library.getDataLoaded("item")) continue;
    ready = false;
    if (!again || awaitedLibraries.has(library)) continue;
    awaitedLibraries.add(library);
    loadLibraryItems(libraryID)?.then(
      () => {
        awaitedLibraries.delete(library);
        again();
      },
      () => undefined,
    );
  }
  return ready;
}

export function effectiveMonitoringIdentity(
  libraryID: number,
  key: string,
): string {
  return `${libraryID}:${key}`;
}

export function buildEffectiveMonitoringSnapshot(
  papers: readonly Pick<MonitoredPaperRef, "libraryID" | "key">[],
  collections: readonly Pick<MonitoredCollectionRef, "libraryID" | "key">[],
  adapter: EffectiveMonitoringAdapter = zoteroAdapter,
): EffectiveMonitoringSnapshot {
  const items = new Map<string, Zotero.Item>();
  const directPaperIdentities = new Set<string>();
  const directCollectionRowIDs = new Set<string>();
  const collectionScopeIDs = new Set<number>();
  const unresolvedIdentities = new Set<string>();

  for (const reference of papers) {
    const identity = effectiveMonitoringIdentity(
      reference.libraryID,
      reference.key,
    );
    directPaperIdentities.add(identity);
    const item = adapter.item(reference.libraryID, reference.key);
    if (!item) unresolvedIdentities.add(identity);
    // Under the tracker store switch a paper in the trash is not monitored
    // until it is restored, as one that only a collection rule covers.
    if (
      item &&
      item.isRegularItem() &&
      !(trackerStoreEnabled() && item.deleted)
    )
      items.set(identity, item);
  }

  for (const reference of collections) {
    const root = adapter.collection(reference.libraryID, reference.key);
    if (!root)
      unresolvedIdentities.add(
        `collection:${reference.libraryID}:${reference.key}`,
      );
    if (!root || root.deleted) continue;
    directCollectionRowIDs.add(`C${root.id}`);
    const scope = [root, ...adapter.descendants(root)];
    for (const collection of scope) {
      if (collection.libraryID !== root.libraryID || collection.deleted) {
        continue;
      }
      collectionScopeIDs.add(collection.id);
      for (const item of adapter.childItems(collection)) {
        if (!item.isRegularItem()) continue;
        items.set(effectiveMonitoringIdentity(item.libraryID, item.key), item);
      }
    }
  }

  return {
    unresolvedIdentities,
    items: [...items.values()],
    itemIdentities: new Set(items.keys()),
    directPaperIdentities,
    directCollectionRowIDs,
    collectionScopeIDs,
  };
}

function currentSnapshot(): EffectiveMonitoringSnapshot | PendingMonitoring {
  const stateRevision = getMonitoringStateRevision();
  if (
    cachedSnapshot &&
    cachedLibraryEpoch === libraryEpoch &&
    cachedMonitoringStateRevision === stateRevision
  ) {
    return cachedSnapshot;
  }
  const candidate = monitoringReady()
    ? buildEffectiveMonitoringSnapshot(
        getMonitoredPaperRefs(),
        getMonitoredCollectionRefs(),
      )
    : PENDING_MONITORING;
  cachedSnapshot = candidate;
  cachedMonitoringStateRevision = stateRevision;
  cachedLibraryEpoch = libraryEpoch;
  if (candidate.pending) trackerMonitoring.invalidate();
  else publishTrackerMonitoring(candidate);
  return candidate;
}

/** The monitored set, or that it is not known. */
export function getEffectiveMonitoringSnapshot():
  EffectiveMonitoringSnapshot | PendingMonitoring {
  return currentSnapshot();
}

/** The papers of a set that is known; a pending one has none to give. */
export function getEffectiveMonitoredItems(): Zotero.Item[] {
  const snapshot = currentSnapshot();
  if (snapshot.pending) throw new Error("The monitored set is not known yet.");
  return snapshot.items;
}

export const EFFECTIVE_MONITORING_ITEM_DATA_TYPES = [
  "itemData",
  "collections",
] as const;

type LoadEffectiveMonitoringItemData = (
  items: Zotero.Item[],
  dataTypes: string[],
) => Promise<unknown>;

/**
 * Ensures fields and collection memberships are available before startup
 * services inspect monitored items. Zotero can expose identified item objects
 * before these data types have been loaded during application startup. While
 * the set is pending there is nothing to load: it is made from loaded items.
 */
export async function hydrateEffectiveMonitoredItems(
  given?: readonly Zotero.Item[],
  loadItemData: LoadEffectiveMonitoringItemData = (objects, dataTypes) =>
    Zotero.Items.loadDataTypes(objects, dataTypes),
): Promise<void> {
  const snapshot = given ? undefined : currentSnapshot();
  const items = given ?? (snapshot?.pending ? undefined : snapshot?.items);
  if (!items) return;
  const uniqueItems = new Map<number, Zotero.Item>();
  for (const item of items) {
    if (Number.isSafeInteger(item.id) && item.id > 0) {
      uniqueItems.set(item.id, item);
    }
  }
  if (!uniqueItems.size) return;
  await loadItemData(
    [...uniqueItems.values()],
    [...EFFECTIVE_MONITORING_ITEM_DATA_TYPES],
  );
  if (
    cachedSnapshot &&
    !cachedSnapshot.pending &&
    cachedLibraryEpoch === libraryEpoch
  ) {
    // Hydration awaited native I/O. Never stamp the previous membership with
    // the current persisted monitoring configuration after that wait.
    try {
      if (cachedMonitoringStateRevision === getMonitoringStateRevision())
        publishTrackerMonitoring(cachedSnapshot);
      else trackerMonitoring.invalidate();
    } catch {
      trackerMonitoring.invalidate();
    }
  }
}

export function isPaperEffectivelyMonitored(item: Zotero.Item): PaperMonitored {
  const snapshot = currentSnapshot();
  return snapshot.pending
    ? "unknown"
    : snapshot.itemIdentities.has(
        effectiveMonitoringIdentity(item.libraryID, item.key),
      );
}

export function paperMonitoringSource(
  item: Zotero.Item,
): PaperMonitoringSource | "unknown" {
  const snapshot = currentSnapshot();
  return snapshot.pending
    ? "unknown"
    : paperMonitoringSourceFromSnapshot(item, snapshot);
}

export function paperMonitoringSourceFromSnapshot(
  item: Zotero.Item,
  snapshot: EffectiveMonitoringSnapshot,
): PaperMonitoringSource {
  const identity = effectiveMonitoringIdentity(item.libraryID, item.key);
  const direct = snapshot.directPaperIdentities.has(identity);
  const effective = snapshot.itemIdentities.has(identity);
  if (direct) {
    return effective && itemInMonitoredCollection(item, snapshot)
      ? "both"
      : "direct";
  }
  return effective ? "collection" : "none";
}

function itemInMonitoredCollection(
  item: Zotero.Item,
  snapshot: EffectiveMonitoringSnapshot,
): boolean {
  return item
    .getCollections()
    .some((collectionID) => snapshot.collectionScopeIDs.has(collectionID));
}
