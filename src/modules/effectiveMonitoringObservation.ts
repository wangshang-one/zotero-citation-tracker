import type { CitationUiChangeTarget } from "./citationUiInvalidation";
import {
  effectiveMonitoringIdentity,
  type EffectiveMonitoringSnapshot,
} from "./effectiveMonitoring";
import type { MonitoredCollectionRef } from "./monitoringState";

/** What Zotero says about an erased item or collection. */
export interface DeletedCollectionNotifierData {
  libraryID?: unknown;
  key?: unknown;
}

export interface EffectiveMonitoringObservation {
  itemsByIdentity: ReadonlyMap<string, Zotero.Item>;
  targetsByIdentity: ReadonlyMap<string, CitationUiChangeTarget>;
  identityByItemID: ReadonlyMap<number, string>;
  doiByIdentity: ReadonlyMap<string, string>;
  /** The papers with a rule of their own, also those Zotero does not have. */
  directPaperIdentities: ReadonlySet<string>;
  collectionScopeIDs: ReadonlySet<number>;
  directCollectionRowIDs: ReadonlySet<string>;
}

export interface EffectiveMonitoringObservationDiff {
  added: Zotero.Item[];
  removed: CitationUiChangeTarget[];
  doiChanged: Zotero.Item[];
  directCollectionRowsChanged: boolean;
}

function setsEqual<T>(first: ReadonlySet<T>, second: ReadonlySet<T>): boolean {
  if (first.size !== second.size) return false;
  for (const value of first) {
    if (!second.has(value)) return false;
  }
  return true;
}

export function observeEffectiveMonitoring(
  snapshot: EffectiveMonitoringSnapshot,
  getDoi: (item: Zotero.Item) => string,
): EffectiveMonitoringObservation {
  const itemsByIdentity = new Map<string, Zotero.Item>();
  const targetsByIdentity = new Map<string, CitationUiChangeTarget>();
  const identityByItemID = new Map<number, string>();
  const doiByIdentity = new Map<string, string>();
  for (const item of snapshot.items) {
    const identity = effectiveMonitoringIdentity(item.libraryID, item.key);
    itemsByIdentity.set(identity, item);
    targetsByIdentity.set(identity, {
      libraryID: item.libraryID,
      key: item.key,
    });
    if (Number.isInteger(item.id)) identityByItemID.set(item.id, identity);
    doiByIdentity.set(identity, getDoi(item));
  }
  return {
    itemsByIdentity,
    targetsByIdentity,
    identityByItemID,
    doiByIdentity,
    directPaperIdentities: snapshot.directPaperIdentities,
    collectionScopeIDs: new Set(snapshot.collectionScopeIDs),
    directCollectionRowIDs: new Set(snapshot.directCollectionRowIDs),
  };
}

export function diffEffectiveMonitoringObservations(
  previous: EffectiveMonitoringObservation,
  next: EffectiveMonitoringObservation,
): EffectiveMonitoringObservationDiff {
  const added = [...next.itemsByIdentity]
    .filter(([identity]) => !previous.itemsByIdentity.has(identity))
    .map(([, item]) => item);
  const removed = [...previous.targetsByIdentity]
    .filter(([identity]) => !next.targetsByIdentity.has(identity))
    .map(([, target]) => target);
  const doiChanged = [...next.itemsByIdentity]
    .filter(([identity]) => {
      const nextDoi = next.doiByIdentity.get(identity) || "";
      return (
        Boolean(nextDoi) && previous.doiByIdentity.get(identity) !== nextDoi
      );
    })
    .map(([, item]) => item);
  return {
    added,
    removed,
    doiChanged,
    directCollectionRowsChanged: !setsEqual(
      previous.directCollectionRowIDs,
      next.directCollectionRowIDs,
    ),
  };
}

export function collectionItemCollectionID(
  value: number | string,
): number | undefined {
  const match = /^(\d+)-\d+$/.exec(String(value));
  if (!match) return undefined;
  const collectionID = Number(match[1]);
  return Number.isInteger(collectionID) ? collectionID : undefined;
}

export function itemEventAffectsEffectiveMonitoring(
  observation: EffectiveMonitoringObservation,
  ids: readonly (number | string)[],
  resolveItem: (itemID: number) => Zotero.Item | false,
  extraData?: Record<string, DeletedCollectionNotifierData>,
): boolean {
  const named = (libraryID: number, key: string) => {
    const identity = effectiveMonitoringIdentity(libraryID, key);
    return (
      observation.itemsByIdentity.has(identity) ||
      observation.directPaperIdentities.has(identity)
    );
  };
  for (const value of ids) {
    const itemID = Number(value);
    if (!Number.isInteger(itemID)) return true;
    if (observation.identityByItemID.has(itemID)) return true;
    const erased = extraData?.[String(value)];
    if (erased?.key && named(Number(erased.libraryID), String(erased.key)))
      return true;
    let item: Zotero.Item | false;
    try {
      item = resolveItem(itemID);
    } catch {
      // Not loaded: no rule names its library, or the set would be pending.
      continue;
    }
    if (!item) continue;
    if (named(item.libraryID, item.key)) return true;
    if (!observation.collectionScopeIDs.size || !item.isRegularItem()) continue;
    // A paper that arrives or is restored is compared by its collections.
    let collectionIDs: number[];
    try {
      collectionIDs = item.getCollections();
    } catch {
      return true;
    }
    if (collectionIDs.some((id) => observation.collectionScopeIDs.has(id)))
      return true;
  }
  return false;
}

export function collectionItemEventAffectsEffectiveMonitoring(
  observation: EffectiveMonitoringObservation,
  ids: readonly (number | string)[],
): boolean {
  for (const value of ids) {
    const collectionID = collectionItemCollectionID(value);
    // Preserve correctness if Zotero changes the compound notifier ID format.
    if (collectionID === undefined) return true;
    if (observation.collectionScopeIDs.has(collectionID)) return true;
  }
  return false;
}

export function collectionEventAffectsEffectiveMonitoring(
  observation: EffectiveMonitoringObservation,
  ids: readonly (number | string)[],
  monitoredRefs: readonly MonitoredCollectionRef[],
  resolveCollection: (collectionID: number) => Zotero.Collection | false,
): boolean {
  const directlyMonitored = new Set(
    monitoredRefs.map((reference) => `${reference.libraryID}:${reference.key}`),
  );
  for (const value of ids) {
    const collectionID = Number(value);
    if (!Number.isInteger(collectionID)) return true;
    if (observation.collectionScopeIDs.has(collectionID)) return true;
    let collection = resolveCollection(collectionID);
    const visited = new Set<number>();
    while (collection && !visited.has(collection.id)) {
      visited.add(collection.id);
      if (
        directlyMonitored.has(
          effectiveMonitoringIdentity(collection.libraryID, collection.key),
        ) ||
        observation.collectionScopeIDs.has(collection.id)
      ) {
        return true;
      }
      collection = collection.parentID
        ? resolveCollection(collection.parentID)
        : false;
    }
  }
  return false;
}

/** Whether a notice of Zotero concerns the monitored set or its rules. */
export function monitoringNoticeApplies(
  observation: EffectiveMonitoringObservation,
  type: string,
  ids: readonly (number | string)[],
  extraData: Record<string, DeletedCollectionNotifierData> | undefined,
  monitoredRefs: readonly MonitoredCollectionRef[],
): boolean {
  if (type === "item")
    return itemEventAffectsEffectiveMonitoring(
      observation,
      ids,
      (itemID) => Zotero.Items.get(itemID),
      extraData,
    );
  if (type === "collection-item")
    return collectionItemEventAffectsEffectiveMonitoring(observation, ids);
  return (
    type === "collection" &&
    collectionEventAffectsEffectiveMonitoring(
      observation,
      ids,
      monitoredRefs,
      (collectionID) => Zotero.Collections.get(collectionID),
    )
  );
}

export function deletedMonitoredCollectionRefs(
  ids: readonly (number | string)[],
  extraData: Record<string, DeletedCollectionNotifierData> | undefined,
  monitoredRefs: readonly MonitoredCollectionRef[],
): Array<{ libraryID: number; key: string }> {
  if (!extraData) return [];
  const monitored = new Set(
    monitoredRefs.map((reference) => `${reference.libraryID}:${reference.key}`),
  );
  const deleted = new Map<string, { libraryID: number; key: string }>();
  for (const id of ids) {
    const data = extraData[String(id)];
    if (
      !data ||
      !Number.isInteger(data.libraryID) ||
      typeof data.key !== "string"
    ) {
      continue;
    }
    const reference = { libraryID: Number(data.libraryID), key: data.key };
    const identity = `${reference.libraryID}:${reference.key}`;
    if (monitored.has(identity)) deleted.set(identity, reference);
  }
  return [...deleted.values()];
}
