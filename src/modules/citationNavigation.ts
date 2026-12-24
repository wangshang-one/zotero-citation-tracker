import {
  zoteroItemLibraryLocationDetails,
  type LocalCitationItemMatch,
  type ZoteroItemCollectionLocation,
} from "./citationLibrary";

export interface ZoteroNavigationSource {
  itemID: number;
  libraryID: number;
  libraryName: string;
  collections: readonly ZoteroItemCollectionLocation[];
}

export interface ZoteroNavigationDestination {
  libraryID: number;
  libraryName: string;
  collectionID?: number;
  collectionPath?: string;
  itemIDs: number[];
  label: string;
}

export type ZoteroNavigationMenuKind =
  "direct-library" | "direct-collection" | "collections" | "locations";

function destinationKey(libraryID: number, collectionID?: number): string {
  return `${libraryID}:${collectionID ?? "root"}`;
}

export function buildZoteroNavigationDestinations(
  sources: readonly ZoteroNavigationSource[],
  preferredLibraryID?: number,
): ZoteroNavigationDestination[] {
  const grouped = new Map<string, ZoteroNavigationDestination>();
  for (const source of sources) {
    const locations = source.collections.length
      ? source.collections
      : [undefined];
    for (const collection of locations) {
      const key = destinationKey(source.libraryID, collection?.collectionID);
      let destination = grouped.get(key);
      if (!destination) {
        destination = {
          libraryID: source.libraryID,
          libraryName: source.libraryName,
          collectionID: collection?.collectionID,
          collectionPath: collection?.path,
          itemIDs: [],
          label: collection?.path
            ? `${source.libraryName} / ${collection.path}`
            : source.libraryName,
        };
        grouped.set(key, destination);
      }
      if (!destination.itemIDs.includes(source.itemID)) {
        destination.itemIDs.push(source.itemID);
      }
    }
  }

  return [...grouped.values()]
    .map((destination) => ({
      ...destination,
      itemIDs: [...destination.itemIDs].sort((a, b) => a - b),
    }))
    .sort((a, b) => {
      const preferredDifference =
        Number(b.libraryID === preferredLibraryID) -
        Number(a.libraryID === preferredLibraryID);
      return (
        preferredDifference ||
        a.libraryName.localeCompare(b.libraryName) ||
        Number(a.collectionID !== undefined) -
          Number(b.collectionID !== undefined) ||
        (a.collectionPath || "").localeCompare(b.collectionPath || "") ||
        (a.collectionID || 0) - (b.collectionID || 0)
      );
    });
}

export function zoteroNavigationMenuKind(
  destinations: readonly ZoteroNavigationDestination[],
): ZoteroNavigationMenuKind {
  if (!destinations.length) return "locations";
  if (destinations.length === 1 && destinations[0].collectionID === undefined) {
    return "direct-library";
  }
  if (destinations.length === 1) return "direct-collection";
  return destinations.every(
    (destination) => destination.collectionID !== undefined,
  )
    ? "collections"
    : "locations";
}

export function zoteroNavigationSourcesForItems(
  items: readonly Zotero.Item[],
): ZoteroNavigationSource[] {
  return items
    .filter((item) => !item.deleted)
    .map((item) => {
      const location = zoteroItemLibraryLocationDetails(item);
      return {
        itemID: item.id,
        libraryID: location.libraryID,
        libraryName: location.libraryName,
        collections: location.collections,
      };
    });
}

export function zoteroNavigationDestinationsForItems(
  items: readonly Zotero.Item[],
  preferredLibraryID?: number,
): ZoteroNavigationDestination[] {
  return buildZoteroNavigationDestinations(
    zoteroNavigationSourcesForItems(items),
    preferredLibraryID,
  );
}

export function zoteroNavigationDestinationsForMatches(
  matches: readonly LocalCitationItemMatch[],
  preferredLibraryID?: number,
): ZoteroNavigationDestination[] {
  const items: Zotero.Item[] = [];
  const seen = new Set<number>();
  for (const match of matches) {
    if (seen.has(match.itemID)) continue;
    seen.add(match.itemID);
    const item = Zotero.Items.get(match.itemID);
    if (item && !item.deleted) items.push(item);
  }
  return zoteroNavigationDestinationsForItems(items, preferredLibraryID);
}
