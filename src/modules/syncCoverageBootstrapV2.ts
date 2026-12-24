import { getPref, setPref } from "../utils/prefs";
import {
  getCitationCoverageRecord,
  getCitationCoverageRecords,
  type CitationCoverageRecord,
} from "./citationCoverageState";
import {
  validateSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "./syncBundleV2";
import type { SyncCoverageRecordV2 } from "./syncDocumentV2";
import { createZoteroObjectPath } from "./syncPrimitives";

export const SYNC_COVERAGE_BOOTSTRAP_VERSION = 1;

export interface SyncCoverageBootstrapCandidateV2 {
  path: string;
  record: Omit<SyncCoverageRecordV2, "stamp">;
}

export interface SyncCoverageBootstrapV2 {
  pending: boolean;
  candidates: readonly SyncCoverageBootstrapCandidateV2[];
}

export interface SyncCoverageBootstrapResultV2 {
  bundle: CitationTrackerSyncBundleV2;
  added: number;
}

export interface SyncCoverageBootstrapResolutionV2 {
  path: string;
  current: CitationCoverageRecord;
}

function candidateRecord(
  record: CitationCoverageRecord,
): Omit<SyncCoverageRecordV2, "stamp"> {
  return {
    source: record.source,
    identifier: record.identifier,
    status: record.status,
    ...(record.reason ? { reason: record.reason } : {}),
    assessedAt: record.assessedAt,
    ...(record.nextRecheckAt ? { nextRecheckAt: record.nextRecheckAt } : {}),
    ...(record.seedOpenAlexId ? { seedOpenAlexId: record.seedOpenAlexId } : {}),
  };
}

function sameCoverageRecord(
  first: CitationCoverageRecord,
  second: CitationCoverageRecord,
): boolean {
  return (
    first.libraryID === second.libraryID &&
    first.key === second.key &&
    first.source === second.source &&
    first.identifier === second.identifier &&
    first.status === second.status &&
    first.reason === second.reason &&
    first.assessedAt === second.assessedAt &&
    first.nextRecheckAt === second.nextRecheckAt &&
    first.seedOpenAlexId === second.seedOpenAlexId
  );
}

export function selectSyncCoverageBootstrapCandidatesV2(
  records: readonly CitationCoverageRecord[],
  resolve: (
    record: CitationCoverageRecord,
  ) => SyncCoverageBootstrapResolutionV2 | undefined,
): SyncCoverageBootstrapCandidateV2[] {
  return records.flatMap((record) => {
    const resolved = resolve(record);
    return resolved && sameCoverageRecord(record, resolved.current)
      ? [{ path: resolved.path, record: candidateRecord(record) }]
      : [];
  });
}

export function currentSyncCoverageBootstrapV2(): SyncCoverageBootstrapV2 {
  if (
    getPref("syncCoverageBootstrapVersion") >= SYNC_COVERAGE_BOOTSTRAP_VERSION
  ) {
    return { pending: false, candidates: [] };
  }

  const candidates = selectSyncCoverageBootstrapCandidatesV2(
    getCitationCoverageRecords(),
    (record) => {
      const item = Zotero.Items.getByLibraryAndKey(
        record.libraryID,
        record.key,
      );
      if (!item) return undefined;
      const current = getCitationCoverageRecord(item);
      if (!current) return undefined;
      try {
        return {
          path: createZoteroObjectPath(
            Zotero.URI.getLibraryPath(item.libraryID),
            "paper",
            item.key,
          ),
          current,
        };
      } catch (error) {
        Zotero.logError(error as Error);
        return undefined;
      }
    },
  );
  return { pending: true, candidates };
}

export function addMissingCoverageToCanonicalV2(
  bundle: CitationTrackerSyncBundleV2,
  bootstrap: SyncCoverageBootstrapV2,
  deviceId: string,
): SyncCoverageBootstrapResultV2 {
  if (!bootstrap.pending || !bootstrap.candidates.length) {
    return { bundle, added: 0 };
  }

  const missing = [...bootstrap.candidates]
    .sort((first, second) => first.path.localeCompare(second.path))
    .filter(
      (candidate, index, candidates) =>
        !(candidate.path in bundle.document.coverageRecords) &&
        (index === 0 || candidate.path !== candidates[index - 1].path),
    );
  if (!missing.length) return { bundle, added: 0 };

  const sequence = bundle.document.maxSequence + 1;
  if (!Number.isSafeInteger(sequence)) {
    throw new RangeError(
      "The synchronized coverage bootstrap sequence cannot be advanced safely.",
    );
  }
  const coverageRecords = { ...bundle.document.coverageRecords };
  for (const candidate of missing) {
    coverageRecords[candidate.path] = {
      ...candidate.record,
      stamp: { sequence, deviceId },
    };
  }
  return {
    bundle: validateSyncBundleV2({
      ...bundle,
      document: {
        ...bundle.document,
        maxSequence: sequence,
        coverageRecords,
      },
    }),
    added: missing.length,
  };
}

export function completeSyncCoverageBootstrapV2(): void {
  setPref("syncCoverageBootstrapVersion", SYNC_COVERAGE_BOOTSTRAP_VERSION);
  if (
    getPref("syncCoverageBootstrapVersion") !== SYNC_COVERAGE_BOOTSTRAP_VERSION
  ) {
    throw new Error(
      "Could not verify the synchronized coverage bootstrap version.",
    );
  }
}
