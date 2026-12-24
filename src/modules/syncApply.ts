import {
  parseItemCitationState,
  citationStateItemIdentity,
  type ItemCitationState,
  type ItemCitationRecord,
} from "./itemCitationState";
import {
  normalizeZoteroObjectPath,
  type SyncTargetKind,
} from "./syncPrimitives";
import { parseLocalMonitoringPreference } from "./localStateValidation";

interface LocalPaperEntry {
  libraryID: number;
  key: string;
  title: string;
  addedAt: string;
}

interface LocalCollectionEntry {
  libraryID: number;
  key: string;
  name: string;
  addedAt: string;
}

export interface SyncApplyResolver {
  paper(path: string):
    | {
        libraryID: number;
        key: string;
        title: string;
        doi: string;
      }
    | undefined;
  collection(path: string):
    | {
        libraryID: number;
        key: string;
        name: string;
      }
    | undefined;
}

export type SyncApplyPreferenceKey =
  | "syncCanonicalState"
  | "syncDocumentId"
  | "monitoredPapers"
  | "monitoredCollections"
  | "citationState";

export type SyncApplyPreferences = Record<SyncApplyPreferenceKey, string>;

export interface SyncApplyChangeSummary {
  papers: { added: number; removed: number; unchanged: number };
  collections: { added: number; removed: number; unchanged: number };
  citations: { updated: number; unchanged: number };
}

export interface SyncApplyPlan {
  preferences: SyncApplyPreferences;
  applied: {
    papers: number;
    collections: number;
    citations: number;
  };
  changes: SyncApplyChangeSummary;
  retainedMissing: {
    targets: number;
    citations: number;
  };
}

/** Schema-neutral state consumed by the local preference transaction. */
export interface SyncApplyState {
  canonicalContent: string;
  documentId: string;
  targets: Record<
    string,
    { kind: SyncTargetKind; monitored: boolean; addedAt: string }
  >;
  citations: Record<
    string,
    {
      seedOpenAlexId: string;
      initializedAt: string;
      lastCheckedAt: string;
      totalCount: number;
      works: Record<string, { read: { value: boolean } }>;
    }
  >;
}

export class SyncApplyError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SyncApplyError";
  }
}

export class SyncApplyLocalStateChangedError extends SyncApplyError {
  constructor() {
    super(
      "Local Citation Tracker state changed before synchronized state could be applied.",
    );
    this.name = "SyncApplyLocalStateChangedError";
  }
}

function parseEntryArray<T>(
  content: string,
  property: "papers" | "collections",
): T[] {
  if (!content) return [];
  try {
    return (
      property === "papers"
        ? parseLocalMonitoringPreference(content, "papers")
        : parseLocalMonitoringPreference(content, "collections")
    ) as T[];
  } catch {
    throw new SyncApplyError(`Invalid local ${property} preference.`);
  }
}

function parseCitationState(content: string): ItemCitationState {
  try {
    return parseItemCitationState(content);
  } catch {
    throw new SyncApplyError("Invalid local citation state preference.");
  }
}

function localObjectKey(libraryID: number, key: string): string {
  return `${libraryID}:${key}`;
}

export function buildSyncApplyStatePlan(
  state: SyncApplyState,
  current: SyncApplyPreferences,
  resolver: SyncApplyResolver,
): SyncApplyPlan {
  const paperEntries = parseEntryArray<LocalPaperEntry>(
    current.monitoredPapers,
    "papers",
  );
  const collectionEntries = parseEntryArray<LocalCollectionEntry>(
    current.monitoredCollections,
    "collections",
  );
  const citationState = parseCitationState(current.citationState);
  const papers = new Map(
    paperEntries.map((entry) => [
      localObjectKey(entry.libraryID, entry.key),
      entry,
    ]),
  );
  const collections = new Map(
    collectionEntries.map((entry) => [
      localObjectKey(entry.libraryID, entry.key),
      entry,
    ]),
  );
  let appliedPapers = 0;
  let appliedCollections = 0;
  let appliedCitations = 0;
  const changes: SyncApplyChangeSummary = {
    papers: { added: 0, removed: 0, unchanged: 0 },
    collections: { added: 0, removed: 0, unchanged: 0 },
    citations: { updated: 0, unchanged: 0 },
  };
  let missingTargets = 0;
  let missingCitations = 0;
  const pathsByItem = new Map<string, string>();

  for (const [path, target] of Object.entries(state.targets)) {
    if (target.kind === "paper") {
      const paper = resolver.paper(path);
      if (!paper) {
        missingTargets += 1;
        continue;
      }
      const key = localObjectKey(paper.libraryID, paper.key);
      const wasMonitored = papers.has(key);
      if (target.monitored) {
        papers.set(key, {
          libraryID: paper.libraryID,
          key: paper.key,
          title: paper.title,
          addedAt: papers.get(key)?.addedAt || target.addedAt,
        });
      } else {
        papers.delete(key);
      }
      if (target.monitored && !wasMonitored) changes.papers.added += 1;
      else if (!target.monitored && wasMonitored) changes.papers.removed += 1;
      else changes.papers.unchanged += 1;
      appliedPapers += 1;
    } else {
      const collection = resolver.collection(path);
      if (!collection) {
        missingTargets += 1;
        continue;
      }
      const key = localObjectKey(collection.libraryID, collection.key);
      const wasMonitored = collections.has(key);
      if (target.monitored) {
        collections.set(key, {
          libraryID: collection.libraryID,
          key: collection.key,
          name: collection.name,
          addedAt: collections.get(key)?.addedAt || target.addedAt,
        });
      } else {
        collections.delete(key);
      }
      if (target.monitored && !wasMonitored) changes.collections.added += 1;
      else if (!target.monitored && wasMonitored) {
        changes.collections.removed += 1;
      } else changes.collections.unchanged += 1;
      appliedCollections += 1;
    }
  }

  for (const [path, citation] of Object.entries(state.citations)) {
    const paper = resolver.paper(path);
    if (!paper) {
      missingCitations += 1;
      continue;
    }

    const identity = citationStateItemIdentity(paper.libraryID, paper.key);
    const previousPath = pathsByItem.get(identity);
    if (previousPath && previousPath !== path)
      throw new SyncApplyError(
        "Distinct synchronized paths resolved to the same Zotero item.",
      );
    pathsByItem.set(identity, path);

    const workEntries = Object.entries(citation.works).sort(
      ([first], [second]) => first.localeCompare(second),
    );
    const nextCitationSeed: ItemCitationRecord = {
      seedOpenAlexId: citation.seedOpenAlexId,
      seenWorkIds: workEntries.map(([workId]) => workId),
      unreadWorkIds: workEntries
        .filter(([, work]) => !work.read.value)
        .map(([workId]) => workId),
      initializedAt: citation.initializedAt,
      lastCheckedAt: citation.lastCheckedAt,
      totalCount: citation.totalCount,
      zoteroItem: paper,
    };
    const previousCitationSeed = citationState.items[identity];
    if (
      previousCitationSeed &&
      JSON.stringify(previousCitationSeed) === JSON.stringify(nextCitationSeed)
    ) {
      changes.citations.unchanged += 1;
    } else {
      changes.citations.updated += 1;
    }
    citationState.items[identity] = nextCitationSeed;
    appliedCitations += 1;
  }

  const sortedPapers = [...papers.values()].sort(
    (first, second) =>
      first.libraryID - second.libraryID || first.key.localeCompare(second.key),
  );
  const sortedCollections = [...collections.values()].sort(
    (first, second) =>
      first.libraryID - second.libraryID || first.key.localeCompare(second.key),
  );

  return {
    preferences: {
      syncCanonicalState: state.canonicalContent,
      syncDocumentId: state.documentId,
      monitoredPapers: JSON.stringify({ papers: sortedPapers }),
      monitoredCollections: JSON.stringify({ collections: sortedCollections }),
      citationState: JSON.stringify(citationState),
    },
    applied: {
      papers: appliedPapers,
      collections: appliedCollections,
      citations: appliedCitations,
    },
    changes,
    retainedMissing: {
      targets: missingTargets,
      citations: missingCitations,
    },
  };
}

function localLibraryKey(
  path: string,
  kind: SyncTargetKind,
): { libraryID: number; key: string } | undefined {
  const normalized = normalizeZoteroObjectPath(path, kind);
  const segments = normalized.split("/");
  const libraryPath = `${segments[0]}/${segments[1]}`;
  const library = Zotero.Libraries.getAll().find((candidate) => {
    if (candidate.libraryType === "feed") return false;
    try {
      return Zotero.URI.getLibraryPath(candidate.libraryID) === libraryPath;
    } catch {
      return false;
    }
  });
  if (!library) return undefined;
  return { libraryID: library.libraryID, key: segments[3] };
}

export const zoteroSyncApplyResolver: SyncApplyResolver = {
  paper(path) {
    try {
      const reference = localLibraryKey(path, "paper");
      if (!reference) return undefined;
      const item = Zotero.Items.getByLibraryAndKey(
        reference.libraryID,
        reference.key,
      );
      if (!item) return undefined;
      return {
        libraryID: item.libraryID,
        key: item.key,
        title: item.getDisplayTitle(),
        doi: String(item.getField("DOI") || ""),
      };
    } catch (error) {
      Zotero.logError(error as Error);
      return undefined;
    }
  },
  collection(path) {
    try {
      const reference = localLibraryKey(path, "collection");
      if (!reference) return undefined;
      const collection = Zotero.Collections.getByLibraryAndKey(
        reference.libraryID,
        reference.key,
      );
      if (!collection) return undefined;
      return {
        libraryID: collection.libraryID,
        key: collection.key,
        name: collection.name,
      };
    } catch (error) {
      Zotero.logError(error as Error);
      return undefined;
    }
  },
};
