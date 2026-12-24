import {
  isCollectionDirectlyMonitored,
  setCollectionsMonitored,
} from "./monitoringState";

export function isCollectionMonitored(collection: Zotero.Collection): boolean {
  return isCollectionDirectlyMonitored(collection);
}

export async function monitorCollections(
  collections: Zotero.Collection[],
  report?: (changed: Zotero.Collection[]) => void,
): Promise<number> {
  return setCollectionsMonitored(collections, true, report);
}

export async function unmonitorCollections(
  collections: Zotero.Collection[],
  report?: (changed: Zotero.Collection[]) => void,
): Promise<number> {
  return setCollectionsMonitored(collections, false, report);
}
