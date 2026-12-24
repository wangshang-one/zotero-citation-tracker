export interface CollectionTreeCitationSource {
  libraryID: number;
  key: string;
  collectionIDs: number[];
  unreadCitations: number;
}

export interface CollectionTreeCollectionSource {
  id: number;
  libraryID: number;
  parentID?: number;
}

export interface CollectionTreeCitationStats {
  monitoredPapers: number;
  unreadCitations: number;
}

export type CollectionTreeCitationIndex = Map<
  string,
  CollectionTreeCitationStats
>;

export interface CollectionTreeCitationContribution {
  identity: string;
  rowIDs: string[];
  unreadCitations: number;
}

export function collectionTreeCitationIdentity(
  libraryID: number,
  key: string,
): string {
  return `${libraryID}:${key}`;
}

function buildCollectionTreeCitationContributionFromMap(
  paper: CollectionTreeCitationSource,
  collectionByID: ReadonlyMap<number, CollectionTreeCollectionSource>,
): CollectionTreeCitationContribution {
  const rowIDs = new Set<string>([`L${paper.libraryID}`]);

  for (const collectionID of paper.collectionIDs) {
    let currentID: number | undefined = collectionID;
    const visited = new Set<number>();
    while (currentID && !visited.has(currentID)) {
      visited.add(currentID);
      const collection = collectionByID.get(currentID);
      if (!collection || collection.libraryID !== paper.libraryID) break;
      rowIDs.add(`C${collection.id}`);
      currentID = collection.parentID;
    }
  }

  return {
    identity: collectionTreeCitationIdentity(paper.libraryID, paper.key),
    rowIDs: [...rowIDs],
    unreadCitations: Math.max(0, paper.unreadCitations),
  };
}

export function buildCollectionTreeCitationContribution(
  paper: CollectionTreeCitationSource,
  collections: readonly CollectionTreeCollectionSource[],
): CollectionTreeCitationContribution {
  return buildCollectionTreeCitationContributionFromMap(
    paper,
    new Map(collections.map((collection) => [collection.id, collection])),
  );
}

export function buildCollectionTreeCitationContributions(
  papers: readonly CollectionTreeCitationSource[],
  collections: readonly CollectionTreeCollectionSource[],
): CollectionTreeCitationContribution[] {
  const collectionByID = new Map(
    collections.map((collection) => [collection.id, collection]),
  );
  return papers.map((paper) =>
    buildCollectionTreeCitationContributionFromMap(paper, collectionByID),
  );
}

export function applyCollectionTreeCitationContribution(
  index: CollectionTreeCitationIndex,
  contribution: CollectionTreeCitationContribution,
  direction: 1 | -1,
): void {
  for (const rowID of contribution.rowIDs) {
    const current = index.get(rowID) ?? {
      monitoredPapers: 0,
      unreadCitations: 0,
    };
    const next = {
      monitoredPapers: current.monitoredPapers + direction,
      unreadCitations:
        current.unreadCitations + direction * contribution.unreadCitations,
    };
    if (next.monitoredPapers <= 0) {
      index.delete(rowID);
    } else {
      index.set(rowID, {
        monitoredPapers: next.monitoredPapers,
        unreadCitations: Math.max(0, next.unreadCitations),
      });
    }
  }
}
