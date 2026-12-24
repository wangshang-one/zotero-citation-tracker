import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
  type SyncMaterializedCitationV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import {
  type MutationStampV2,
  type SyncCitingWorkRecordV2,
  type SyncCoverageRecordV2,
  type SyncReadStateV2,
  type SyncTargetRecordV2,
  validateSyncDocumentV2,
} from "./syncDocumentV2";

export type SyncDocumentV2ConflictKind =
  "document-id" | "seed-openalex-id" | "duplicate-mutation";

export class SyncDocumentV2ConflictError extends Error {
  constructor(
    public readonly kind: SyncDocumentV2ConflictKind,
    public readonly path: string,
  ) {
    super(`Citation Tracker v2 sync conflict (${kind}) at ${path}.`);
    this.name = "SyncDocumentV2ConflictError";
  }
}

function compareStrings(first: string, second: string): number {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

export function compareMutationStampsV2(
  first: MutationStampV2,
  second: MutationStampV2,
): number {
  return (
    first.sequence - second.sequence ||
    compareStrings(first.deviceId, second.deviceId)
  );
}

function cloneTarget(record: SyncTargetRecordV2): SyncTargetRecordV2 {
  return { ...record, stamp: { ...record.stamp } };
}

function cloneCoverage(record: SyncCoverageRecordV2): SyncCoverageRecordV2 {
  return { ...record, stamp: { ...record.stamp } };
}

function mergeCoverage(
  first: SyncCoverageRecordV2,
  second: SyncCoverageRecordV2,
  path: string,
): SyncCoverageRecordV2 {
  const comparison = compareMutationStampsV2(first.stamp, second.stamp);
  if (comparison > 0) return cloneCoverage(first);
  if (comparison < 0) return cloneCoverage(second);
  if (JSON.stringify(first) !== JSON.stringify(second)) {
    throw new SyncDocumentV2ConflictError("duplicate-mutation", path);
  }
  return cloneCoverage(first);
}

function cloneReadState(record: SyncReadStateV2): SyncReadStateV2 {
  return { value: record.value, stamp: { ...record.stamp } };
}

function cloneWork(record: SyncCitingWorkRecordV2): SyncCitingWorkRecordV2 {
  return {
    firstSeenAt: record.firstSeenAt,
    read: cloneReadState(record.read),
  };
}

function cloneCitation(
  record: SyncMaterializedCitationV2,
): SyncMaterializedCitationV2 {
  return {
    ...record,
    works: Object.fromEntries(
      Object.entries(record.works).map(([workId, work]) => [
        workId,
        cloneWork(work),
      ]),
    ),
  };
}

function mergeTarget(
  first: SyncTargetRecordV2,
  second: SyncTargetRecordV2,
  path: string,
): SyncTargetRecordV2 {
  const comparison = compareMutationStampsV2(first.stamp, second.stamp);
  if (comparison > 0) return cloneTarget(first);
  if (comparison < 0) return cloneTarget(second);
  if (first.kind !== second.kind || first.monitored !== second.monitored) {
    throw new SyncDocumentV2ConflictError("duplicate-mutation", path);
  }
  return cloneTarget(first);
}

function mergeReadState(
  first: SyncReadStateV2,
  second: SyncReadStateV2,
  path: string,
): SyncReadStateV2 {
  const comparison = compareMutationStampsV2(first.stamp, second.stamp);
  if (comparison > 0) return cloneReadState(first);
  if (comparison < 0) return cloneReadState(second);
  if (first.value !== second.value) {
    throw new SyncDocumentV2ConflictError("duplicate-mutation", path);
  }
  return cloneReadState(first);
}

function mergeCitation(
  first: SyncMaterializedCitationV2,
  second: SyncMaterializedCitationV2,
  path: string,
): SyncMaterializedCitationV2 {
  if (first.seedOpenAlexId !== second.seedOpenAlexId) {
    throw new SyncDocumentV2ConflictError("seed-openalex-id", path);
  }
  const works: Record<string, SyncCitingWorkRecordV2> = {};
  for (const workId of new Set([
    ...Object.keys(first.works),
    ...Object.keys(second.works),
  ])) {
    const firstWork = first.works[workId];
    const secondWork = second.works[workId];
    works[workId] = firstWork
      ? secondWork
        ? {
            firstSeenAt:
              firstWork.firstSeenAt <= secondWork.firstSeenAt
                ? firstWork.firstSeenAt
                : secondWork.firstSeenAt,
            read: mergeReadState(
              firstWork.read,
              secondWork.read,
              `${path}.works.${workId}.read`,
            ),
          }
        : cloneWork(firstWork)
      : cloneWork(secondWork);
  }

  const firstIsLater = first.lastCheckedAt > second.lastCheckedAt;
  const secondIsLater = second.lastCheckedAt > first.lastCheckedAt;
  return {
    seedOpenAlexId: first.seedOpenAlexId,
    initializedAt:
      first.initializedAt <= second.initializedAt
        ? first.initializedAt
        : second.initializedAt,
    lastCheckedAt: firstIsLater
      ? first.lastCheckedAt
      : secondIsLater
        ? second.lastCheckedAt
        : first.lastCheckedAt,
    totalCount: firstIsLater
      ? first.totalCount
      : secondIsLater
        ? second.totalCount
        : Math.max(first.totalCount, second.totalCount),
    works,
  };
}

function mergeCitationChunks(
  first: CitationTrackerSyncBundleV2,
  second: CitationTrackerSyncBundleV2,
): ReturnType<typeof chunkSyncCitationsV2> {
  // Both inputs have already passed full integrity validation. Equal manifests
  // include every chunk hash and all citation metadata, so no citation merge
  // or rechunking is needed for monitoring-only changes.
  if (
    JSON.stringify(first.document.citationManifests) ===
    JSON.stringify(second.document.citationManifests)
  ) {
    return {
      citationManifests: first.document.citationManifests,
      chunks: first.chunks,
    };
  }
  const firstCitations = materializeSyncCitationsV2(first);
  const secondCitations = materializeSyncCitationsV2(second);
  const citations: Record<string, SyncMaterializedCitationV2> = {};
  for (const path of new Set([
    ...Object.keys(firstCitations),
    ...Object.keys(secondCitations),
  ])) {
    const firstCitation = firstCitations[path];
    const secondCitation = secondCitations[path];
    citations[path] = firstCitation
      ? secondCitation
        ? mergeCitation(firstCitation, secondCitation, `citations.${path}`)
        : cloneCitation(firstCitation)
      : cloneCitation(secondCitation);
  }

  return chunkSyncCitationsV2(first.document.documentId, citations);
}

export function mergeSyncBundlesV2(
  firstValue: unknown,
  secondValue: unknown,
): CitationTrackerSyncBundleV2 {
  const first = validateSyncBundleV2(firstValue);
  const second = validateSyncBundleV2(secondValue);
  if (first.document.documentId !== second.document.documentId) {
    throw new SyncDocumentV2ConflictError("document-id", "documentId");
  }

  const targets: typeof first.document.targets = {};
  for (const path of new Set([
    ...Object.keys(first.document.targets),
    ...Object.keys(second.document.targets),
  ])) {
    const firstTarget = first.document.targets[path];
    const secondTarget = second.document.targets[path];
    targets[path] = firstTarget
      ? secondTarget
        ? mergeTarget(firstTarget, secondTarget, `targets.${path}`)
        : cloneTarget(firstTarget)
      : cloneTarget(secondTarget);
  }

  const coverageRecords: typeof first.document.coverageRecords = {};
  for (const path of new Set([
    ...Object.keys(first.document.coverageRecords),
    ...Object.keys(second.document.coverageRecords),
  ])) {
    const firstCoverage = first.document.coverageRecords[path];
    const secondCoverage = second.document.coverageRecords[path];
    coverageRecords[path] = firstCoverage
      ? secondCoverage
        ? mergeCoverage(
            firstCoverage,
            secondCoverage,
            `coverageRecords.${path}`,
          )
        : cloneCoverage(firstCoverage)
      : cloneCoverage(secondCoverage);
  }

  const chunks = mergeCitationChunks(first, second);
  const updateComparison =
    compareStrings(first.document.updatedAt, second.document.updatedAt) ||
    compareStrings(first.document.updatedBy, second.document.updatedBy);
  const later = updateComparison >= 0 ? first.document : second.document;
  const document = validateSyncDocumentV2({
    format: "citation-tracker-sync",
    schemaVersion: 2,
    documentId: first.document.documentId,
    updatedAt: later.updatedAt,
    updatedBy: later.updatedBy,
    maxSequence: Math.max(
      first.document.maxSequence,
      second.document.maxSequence,
    ),
    targets,
    coverageRecords,
    citationManifests: chunks.citationManifests,
  });
  return validateSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document,
    chunks: chunks.chunks,
  });
}
