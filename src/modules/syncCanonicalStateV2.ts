import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  parseSyncBundleV2,
  serializeSyncBundleV2,
  type CitationTrackerSyncBundleV2,
  type SyncMaterializedCitationV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import {
  createZoteroObjectPath,
  normalizeSyncOpenAlexWorkId,
  type SyncTargetKind,
} from "./syncPrimitives";
import type { MutationStampV2 } from "./syncDocumentV2";
import { currentSyncDeviceId } from "./syncIdentity";
import { prepareNextSyncLogicalSequence } from "./syncLogicalClock";

export interface PreparedCanonicalStateUpdateV2 {
  apply(
    canonicalContent: string,
    logicalClockContent: string,
  ): { canonicalContent: string; logicalClockContent: string } | undefined;
}

interface CanonicalCitationSeed {
  seenWorkIds: string[];
  unreadWorkIds?: string[];
  initializedAt: string;
  lastCheckedAt: string;
  totalCount?: number;
  zoteroItem?: { libraryID: number; key: string };
}

function prepareCanonicalStateUpdate(
  mutate: (
    bundle: CitationTrackerSyncBundleV2,
    stamp: MutationStampV2,
    citations: Record<string, SyncMaterializedCitationV2>,
  ) => void,
): PreparedCanonicalStateUpdateV2 | undefined {
  return {
    apply(canonicalContent, logicalClockContent) {
      if (!canonicalContent) return undefined;
      const bundle = parseSyncBundleV2(canonicalContent);
      const deviceId = currentSyncDeviceId();
      const preparedClock = prepareNextSyncLogicalSequence(
        logicalClockContent,
        bundle.document.maxSequence,
      );
      const sequence = preparedClock.sequence;
      const stamp = { sequence, deviceId };
      const citations = materializeSyncCitationsV2(bundle);
      mutate(bundle, stamp, citations);
      const chunked = chunkSyncCitationsV2(
        bundle.document.documentId,
        citations,
      );
      bundle.document.citationManifests = chunked.citationManifests;
      bundle.chunks = chunked.chunks;
      bundle.document.maxSequence = sequence;
      bundle.document.updatedAt = new Date().toISOString();
      bundle.document.updatedBy = deviceId;
      return {
        canonicalContent: serializeSyncBundleV2(validateSyncBundleV2(bundle)),
        logicalClockContent: preparedClock.content,
      };
    },
  };
}

function portableTargetPath(
  kind: SyncTargetKind,
  object: Pick<Zotero.Item | Zotero.Collection, "libraryID" | "key">,
): string | undefined {
  try {
    return createZoteroObjectPath(
      Zotero.URI.getLibraryPath(object.libraryID),
      kind,
      object.key,
    );
  } catch (error) {
    Zotero.logError(error as Error);
    return undefined;
  }
}

type CanonicalTargetReference = Pick<
  Zotero.Item | Zotero.Collection,
  "libraryID" | "key"
>;

export function prepareCanonicalTargetMutationsV2(
  kind: SyncTargetKind,
  references: CanonicalTargetReference[],
  monitored: boolean,
): PreparedCanonicalStateUpdateV2 | undefined {
  const paths = new Set(
    references
      .map((reference) => portableTargetPath(kind, reference))
      .filter((path): path is string => Boolean(path)),
  );
  if (!paths.size) return undefined;
  return prepareCanonicalStateUpdate((bundle, stamp) => {
    for (const path of paths) {
      bundle.document.targets[path] = { kind, monitored, stamp };
    }
  });
}

export function prepareCanonicalTargetMutationByReferenceV2(
  kind: SyncTargetKind,
  reference: CanonicalTargetReference,
  monitored: boolean,
): PreparedCanonicalStateUpdateV2 | undefined {
  return prepareCanonicalTargetMutationsV2(kind, [reference], monitored);
}

export function prepareCanonicalCitationStatesV2(
  entries: [string, CanonicalCitationSeed][],
): PreparedCanonicalStateUpdateV2 | undefined {
  const portableEntries = entries.flatMap(([seedOpenAlexId, seed]) => {
    if (!seed.zoteroItem) return [];
    const item = Zotero.Items.getByLibraryAndKey(
      seed.zoteroItem.libraryID,
      seed.zoteroItem.key,
    );
    if (!item) return [];
    const path = portableTargetPath("paper", item);
    return path
      ? [
          {
            path,
            seedOpenAlexId: normalizeSyncOpenAlexWorkId(seedOpenAlexId),
            seed,
          },
        ]
      : [];
  });
  if (!portableEntries.length) return undefined;

  return prepareCanonicalStateUpdate((_bundle, stamp, citations) => {
    for (const { path, seedOpenAlexId, seed } of portableEntries) {
      const previous = citations[path];
      if (previous && previous.seedOpenAlexId !== seedOpenAlexId) {
        throw new Error(`Conflicting OpenAlex seed ID for ${path}.`);
      }
      const unreadIds = new Set(
        (seed.unreadWorkIds || []).map(normalizeSyncOpenAlexWorkId),
      );
      const works = { ...(previous?.works || {}) };
      for (const rawWorkId of seed.seenWorkIds) {
        const workId = normalizeSyncOpenAlexWorkId(rawWorkId);
        const readValue = !unreadIds.has(workId);
        const existing = works[workId];
        works[workId] = {
          firstSeenAt: existing?.firstSeenAt || seed.initializedAt,
          read:
            existing?.read.value === readValue
              ? existing.read
              : { value: readValue, stamp: { ...stamp } },
        };
      }
      citations[path] = {
        seedOpenAlexId,
        initializedAt:
          previous && previous.initializedAt < seed.initializedAt
            ? previous.initializedAt
            : seed.initializedAt,
        lastCheckedAt:
          previous && previous.lastCheckedAt > seed.lastCheckedAt
            ? previous.lastCheckedAt
            : seed.lastCheckedAt,
        totalCount:
          seed.totalCount ?? previous?.totalCount ?? Object.keys(works).length,
        works,
      };
    }
  });
}

export function prepareCanonicalCitationStateV2(
  seedOpenAlexId: string,
  seed: CanonicalCitationSeed,
): PreparedCanonicalStateUpdateV2 | undefined {
  return prepareCanonicalCitationStatesV2([[seedOpenAlexId, seed]]);
}

export interface CanonicalCoverageRecordV2 {
  item: CanonicalTargetReference;
  source: "openalex";
  identifier: string | null;
  status: "supported" | "temporarily-unavailable" | "unsupported";
  reason?:
    | "missing-doi"
    | "invalid-doi"
    | "openalex-not-found"
    | "source-excludes-item-type";
  assessedAt: string;
  nextRecheckAt?: string;
  seedOpenAlexId?: string;
}

export function prepareCanonicalCoverageRecordV2(
  record: CanonicalCoverageRecordV2,
): PreparedCanonicalStateUpdateV2 | undefined {
  const path = portableTargetPath("paper", record.item);
  if (!path) return undefined;
  return prepareCanonicalStateUpdate((bundle, stamp) => {
    bundle.document.coverageRecords[path] = {
      source: record.source,
      identifier: record.identifier,
      status: record.status,
      ...(record.reason ? { reason: record.reason } : {}),
      assessedAt: record.assessedAt,
      ...(record.nextRecheckAt ? { nextRecheckAt: record.nextRecheckAt } : {}),
      ...(record.seedOpenAlexId
        ? { seedOpenAlexId: normalizeSyncOpenAlexWorkId(record.seedOpenAlexId) }
        : {}),
      stamp,
    };
  });
}
