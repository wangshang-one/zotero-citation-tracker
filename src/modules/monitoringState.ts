import type { ObjectPath } from "./trackerStore/contract";

import {
  activeTrackerRuntime,
  requireTrackerRuntime,
  TrackerStoreUnresolvedTargetsError,
  trackerCollectionPath,
  trackerItemPath,
  trackerKnown,
  trackerMonitoringRevision,
  trackerPathTarget,
  trackerSummary,
} from "./trackerStoreAccess";

export { refreshMonitoringIndicators } from "./monitoringRefresh";

export interface MonitoredPaperRecord {
  key: string;
  title: string;
  monitored: boolean;
  modifiedAt: string;
}

export interface MonitoredCollectionRecord {
  key: string;
  name: string;
  monitored: boolean;
  modifiedAt: string;
}

export interface MonitoredPaperRef extends MonitoredPaperRecord {
  libraryID: number;
}

export interface MonitoredCollectionRef extends MonitoredCollectionRecord {
  libraryID: number;
}

export function getMonitoringStateRevision(): number {
  return trackerMonitoringRevision();
}

export function isPaperDirectlyMonitored(item: Zotero.Item): boolean {
  return Boolean(trackerSummary(item)?.monitored);
}

export function isCollectionDirectlyMonitored(
  collection: Zotero.Collection,
): boolean {
  const path = trackerCollectionPath(collection.libraryID, collection.key);
  return Boolean(
    path &&
    trackerKnown(activeTrackerRuntime()?.projection.collections())?.some(
      (entry) => entry.path === path && entry.monitored,
    ),
  );
}

/** Told what a command changed, unless that is nothing, once it is stored;
 * `covered` are the changed papers that a collection rule covers as well. */
export type ReportPaperChange = (
  changed: Zotero.Item[],
  covered: ReadonlySet<Zotero.Item>,
) => void;

/**
 * The papers of a command's selection whose own rule it changes, by the rules
 * found when its turn comes. Of several papers to monitor, those a collection
 * rule covers already stay as they are; a single one is monitored
 * independently. `isCollectionRule` is undefined when there is no such rule.
 */
function paperChange(
  items: readonly Zotero.Item[],
  monitored: boolean,
  isDirect: (item: Zotero.Item) => boolean,
  isCollectionRule: ((libraryID: number, key: string) => boolean) | undefined,
): { changed: Zotero.Item[]; covered: Set<Zotero.Item> } {
  const covered = new Set<Zotero.Item>();
  const changed = items.filter((item) => {
    if (isDirect(item) === monitored) return false;
    if (!isCollectionRule || !coveredByCollection(item, isCollectionRule))
      return true;
    if (monitored && items.length > 1) return false;
    covered.add(item);
    return true;
  });
  return { changed, covered };
}

function coveredByCollection(
  item: Zotero.Item,
  isCollectionRule: (libraryID: number, key: string) => boolean,
): boolean {
  return item.getCollections().some((collectionID) => {
    let collection = Zotero.Collections.get(collectionID);
    while (collection && !collection.deleted) {
      if (isCollectionRule(collection.libraryID, collection.key)) return true;
      if (!collection.parentID) return false;
      collection = Zotero.Collections.get(collection.parentID);
    }
    return false;
  });
}

export async function setPapersMonitored(
  items: Zotero.Item[],
  monitored: boolean,
  report?: ReportPaperChange,
): Promise<number> {
  const papers = items.filter(
    (item) => typeof item.isRegularItem !== "function" || item.isRegularItem(),
  );
  const { changed, covered } = await setStorePapersMonitored(papers, monitored);
  if (changed.length) report?.(changed, covered);
  return changed.length;
}

export async function setCollectionsMonitored(
  collections: Zotero.Collection[],
  monitored: boolean,
  report?: (changed: Zotero.Collection[]) => void,
): Promise<number> {
  const changed = await setStoreCollectionsMonitored(collections, monitored);
  if (changed.length) report?.(changed);
  return changed.length;
}

export function getMonitoredPaperRefs(): MonitoredPaperRef[] {
  return storePaperRefs();
}
export function getMonitoredCollectionRefs(): MonitoredCollectionRef[] {
  return storeCollectionRefs();
}
/** Drops a monitored paper's reference. Nothing calls this: the collection
 * observer tombstones a permanently deleted monitored collection, but no
 * observer watches for a permanently deleted monitored paper, so a paper's
 * reference outlives its item. Kept because it is the mechanism such an
 * observer would use, not because a caller was lost. */
export async function removeMonitoredPaperRef(
  libraryID: number,
  key: string,
): Promise<void> {
  const path = trackerItemPath(libraryID, key);
  if (!path) return;
  await requireTrackerRuntime().write({
    papers: [{ path, monitored: false }],
  });
}
export async function removeMonitoredCollectionRefs(
  references: ReadonlyArray<{ libraryID: number; key: string }>,
): Promise<number> {
  return (await setStoreCollectionsMonitored(references, false, true)).length;
}
function storePaperRefs(): MonitoredPaperRef[] {
  const runtime = activeTrackerRuntime();
  if (!runtime) return [];
  const papers: MonitoredPaperRef[] = [];
  for (const summary of trackerKnown(runtime.projection.summaries()) ?? []) {
    if (!summary.monitored) continue;
    const target = trackerPathTarget(summary.path);
    if (!target || target.kind !== "items") continue;
    // The rules are read before the items of their library are loaded, so
    // the title is not looked up here.
    papers.push({
      libraryID: target.libraryID,
      key: target.key,
      title: "",
      monitored: true,
      modifiedAt: summary.startedAt ?? "",
    });
  }
  return papers;
}

function storeCollectionRefs(): MonitoredCollectionRef[] {
  const runtime = activeTrackerRuntime();
  if (!runtime) return [];
  const collections: MonitoredCollectionRef[] = [];
  for (const entry of trackerKnown(runtime.projection.collections()) ?? []) {
    if (!entry.monitored) continue;
    const target = trackerPathTarget(entry.path);
    if (!target || target.kind !== "collections") continue;
    const collection = Zotero.Collections.getByLibraryAndKey(
      target.libraryID,
      target.key,
    );
    collections.push({
      libraryID: target.libraryID,
      key: target.key,
      name: collection ? collection.name : "",
      monitored: true,
      modifiedAt: "",
    });
  }
  return collections;
}

// The commands carry the whole selection to the serialized step (design P3):
// what is so already is left out there, by the stored rules. The projection can
// be behind and never decides what is written.
async function setStorePapersMonitored(
  items: Zotero.Item[],
  monitored: boolean,
): Promise<ReturnType<typeof paperChange>> {
  const targets = storeTargets(items, trackerItemPath);
  const selected = [...targets.values()];
  let change: ReturnType<typeof paperChange> = {
    changed: [],
    covered: new Set(),
  };
  if (!selected.length) return change;
  await requireTrackerRuntime().write({
    papers: targets.keys(),
    decide: ({ papers, collections }) => {
      const isRule = (
        path: ObjectPath | undefined,
        rules: ReadonlySet<ObjectPath>,
      ) => path !== undefined && rules.has(path);
      change = paperChange(
        selected.filter(({ libraryID, key }) => {
          // An erased item can still report deleted=false on the menu's object.
          const item = Zotero.Items.getByLibraryAndKey(libraryID, key);
          return item && !item.deleted;
        }),
        monitored,
        (item) => isRule(trackerItemPath(item.libraryID, item.key), papers),
        collections.size
          ? (libraryID, key) =>
              isRule(trackerCollectionPath(libraryID, key), collections)
          : undefined,
      );
      const changed = new Set(change.changed);
      return {
        papers: [...targets]
          .filter(([, item]) => changed.has(item))
          .map(([path]) => ({ path, monitored })),
      };
    },
  });
  return change;
}

async function setStoreCollectionsMonitored<
  T extends { libraryID: number; key: string },
>(
  collections: readonly T[],
  monitored: boolean,
  removingReferences = false,
): Promise<T[]> {
  const targets = storeTargets(
    collections,
    trackerCollectionPath,
    removingReferences,
  );
  let changed: T[] = [];
  if (!targets.size) return changed;
  await requireTrackerRuntime().write({
    papers: [],
    decide: ({ collections: rules }) => {
      const change = [...targets].filter(([path, { libraryID, key }]) => {
        if (rules.has(path) === monitored) return false;
        if (removingReferences) return true;
        const collection = Zotero.Collections.getByLibraryAndKey(
          libraryID,
          key,
        );
        return collection && !collection.deleted;
      });
      changed = change.map(([, collection]) => collection);
      return { collections: change.map(([path]) => ({ path, monitored })) };
    },
  });
  return changed;
}

/** The targets by path. A target whose library has no path cannot be stored:
 * the command changes nothing and says so, rather than report the rest of the
 * selection as done. Removing references to collections that are gone (the
 * observer's tombstones) skips the ones without a path instead. */
function storeTargets<T extends { libraryID: number; key: string }>(
  selection: readonly T[],
  pathOf: (libraryID: number, key: string) => ObjectPath | undefined,
  skipUnresolved = false,
): Map<ObjectPath, T> {
  requireTrackerRuntime();
  const targets = new Map<ObjectPath, T>();
  let unresolved = 0;
  for (const target of selection) {
    const path = pathOf(target.libraryID, target.key);
    if (!path) unresolved++;
    else if (!targets.has(path)) targets.set(path, target);
  }
  if (unresolved && !skipUnresolved)
    throw new TrackerStoreUnresolvedTargetsError(unresolved);
  return targets;
}
