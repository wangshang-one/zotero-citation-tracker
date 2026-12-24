import {
  getCitationStateSyncSnapshots,
  type CitationStateSyncSnapshot,
} from "./citationState";
import {
  getMonitoredCollectionRefs,
  getMonitoredPaperRefs,
} from "./monitoringState";
import {
  chunkSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
  type SyncMaterializedCitationV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import {
  createZoteroObjectPath,
  normalizeSyncOpenAlexWorkId,
  normalizeZoteroObjectPath,
  type SyncTargetKind,
} from "./syncPrimitives";
import { getCitationCoverageRecords } from "./citationCoverageState";

export interface LocalMonitoredTargetSnapshotV2 {
  libraryID: number;
  key: string;
  modifiedAt: string;
}

export interface LocalSyncStateSnapshotV2 {
  papers: LocalMonitoredTargetSnapshotV2[];
  collections: LocalMonitoredTargetSnapshotV2[];
  citations: CitationStateSyncSnapshot[];
  coverage?: ReturnType<typeof getCitationCoverageRecords>;
}

export interface SyncConversionV2Options {
  documentId: string;
  deviceId: string;
  generatedAt: string;
  sequence: number;
}

export interface SyncPathResolverV2 {
  paperPath(libraryID: number, key: string): string | undefined;
  collectionPath(libraryID: number, key: string): string | undefined;
}

export type SyncConversionV2DiagnosticCode =
  | "missing-object"
  | "non-portable-path"
  | "invalid-record"
  | "duplicate-citation";

export interface SyncConversionV2Diagnostic {
  code: SyncConversionV2DiagnosticCode;
  source: "paper" | "collection" | "citation";
  reference: string;
  libraryID?: number;
  key?: string;
  detail: string;
}

export interface LocalSyncPreviewV2 {
  bundle: CitationTrackerSyncBundleV2;
  diagnostics: SyncConversionV2Diagnostic[];
  converted: { papers: number; collections: number; citations: number };
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown conversion error.";
}

function resolveTargetPath(
  kind: SyncTargetKind,
  target: LocalMonitoredTargetSnapshotV2,
  resolver: SyncPathResolverV2,
): string | undefined {
  return kind === "paper"
    ? resolver.paperPath(target.libraryID, target.key)
    : resolver.collectionPath(target.libraryID, target.key);
}

export function convertLocalStateToSyncPreviewV2(
  localState: LocalSyncStateSnapshotV2,
  options: SyncConversionV2Options,
  resolver: SyncPathResolverV2,
): LocalSyncPreviewV2 {
  if (!Number.isSafeInteger(options.sequence) || options.sequence < 1) {
    throw new RangeError("The v2 bootstrap sequence must be positive.");
  }
  const diagnostics: SyncConversionV2Diagnostic[] = [];
  const targets: CitationTrackerSyncBundleV2["document"]["targets"] = {};
  const citations: Record<string, SyncMaterializedCitationV2> = {};
  const coverageRecords: CitationTrackerSyncBundleV2["document"]["coverageRecords"] =
    {};
  const converted = { papers: 0, collections: 0, citations: 0 };

  for (const [kind, entries] of [
    ["paper", localState.papers],
    ["collection", localState.collections],
  ] as const) {
    for (const target of entries) {
      const rawPath = resolveTargetPath(kind, target, resolver);
      if (!rawPath) {
        diagnostics.push({
          code: "missing-object",
          source: kind,
          reference: target.key,
          libraryID: target.libraryID,
          key: target.key,
          detail: "The Zotero object could not be resolved on this device.",
        });
        continue;
      }
      try {
        const path = normalizeZoteroObjectPath(rawPath, kind);
        targets[path] = {
          kind,
          monitored: true,
          stamp: { sequence: options.sequence, deviceId: options.deviceId },
        };
        if (kind === "paper") converted.papers += 1;
        else converted.collections += 1;
      } catch (error) {
        diagnostics.push({
          code: "non-portable-path",
          source: kind,
          reference: target.key,
          libraryID: target.libraryID,
          key: target.key,
          detail: errorDetail(error),
        });
      }
    }
  }

  for (const citation of localState.citations) {
    if (!citation.zoteroItem) {
      diagnostics.push({
        code: "missing-object",
        source: "citation",
        reference: citation.seedOpenAlexId,
        detail: "The local citation state has no Zotero item reference.",
      });
      continue;
    }
    const { libraryID, key } = citation.zoteroItem;
    const rawPath = resolver.paperPath(libraryID, key);
    if (!rawPath) {
      diagnostics.push({
        code: "missing-object",
        source: "citation",
        reference: key,
        libraryID,
        key,
        detail: "The citation seed item could not be resolved on this device.",
      });
      continue;
    }
    try {
      const path = normalizeZoteroObjectPath(rawPath, "paper");
      if (path in citations) {
        diagnostics.push({
          code: "duplicate-citation",
          source: "citation",
          reference: key,
          libraryID,
          key,
          detail: "Multiple local citation records resolve to one Zotero item.",
        });
        continue;
      }
      const unreadIds = new Set(
        citation.unreadWorkIds.map(normalizeSyncOpenAlexWorkId),
      );
      const workIds = new Set([
        ...citation.seenWorkIds.map(normalizeSyncOpenAlexWorkId),
        ...unreadIds,
      ]);
      citations[path] = {
        seedOpenAlexId: normalizeSyncOpenAlexWorkId(citation.seedOpenAlexId),
        initializedAt: citation.initializedAt,
        lastCheckedAt: citation.lastCheckedAt,
        totalCount: citation.totalCount ?? workIds.size,
        works: Object.fromEntries(
          [...workIds].map((workId) => [
            workId,
            {
              firstSeenAt: citation.initializedAt,
              read: {
                value: !unreadIds.has(workId),
                stamp: {
                  sequence: options.sequence,
                  deviceId: options.deviceId,
                },
              },
            },
          ]),
        ),
      };
      converted.citations += 1;
    } catch (error) {
      diagnostics.push({
        code: "invalid-record",
        source: "citation",
        reference: key,
        libraryID,
        key,
        detail: errorDetail(error),
      });
    }
  }

  for (const coverage of localState.coverage || []) {
    const rawPath = resolver.paperPath(coverage.libraryID, coverage.key);
    if (!rawPath) continue;
    try {
      const path = normalizeZoteroObjectPath(rawPath, "paper");
      coverageRecords[path] = {
        source: coverage.source,
        identifier: coverage.identifier,
        status: coverage.status,
        ...(coverage.reason ? { reason: coverage.reason } : {}),
        assessedAt: coverage.assessedAt,
        ...(coverage.nextRecheckAt
          ? { nextRecheckAt: coverage.nextRecheckAt }
          : {}),
        ...(coverage.seedOpenAlexId
          ? {
              seedOpenAlexId: normalizeSyncOpenAlexWorkId(
                coverage.seedOpenAlexId,
              ),
            }
          : {}),
        stamp: { sequence: options.sequence, deviceId: options.deviceId },
      };
    } catch (error) {
      diagnostics.push({
        code: "invalid-record",
        source: "paper",
        reference: coverage.key,
        libraryID: coverage.libraryID,
        key: coverage.key,
        detail: errorDetail(error),
      });
    }
  }

  const chunked = chunkSyncCitationsV2(options.documentId, citations);
  return {
    bundle: validateSyncBundleV2({
      format: "citation-tracker-canonical-bundle",
      schemaVersion: 2,
      document: {
        format: "citation-tracker-sync",
        schemaVersion: 2,
        documentId: options.documentId,
        updatedAt: options.generatedAt,
        updatedBy: options.deviceId,
        maxSequence: options.sequence,
        targets,
        coverageRecords,
        citationManifests: chunked.citationManifests,
      },
      chunks: chunked.chunks,
    }),
    diagnostics,
    converted,
  };
}

export function createCurrentLocalSyncPreviewV2(
  options: SyncConversionV2Options,
): LocalSyncPreviewV2 {
  return convertLocalStateToSyncPreviewV2(
    {
      papers: getMonitoredPaperRefs().map(({ libraryID, key, modifiedAt }) => ({
        libraryID,
        key,
        modifiedAt,
      })),
      collections: getMonitoredCollectionRefs().map(
        ({ libraryID, key, modifiedAt }) => ({ libraryID, key, modifiedAt }),
      ),
      citations: getCitationStateSyncSnapshots(),
      coverage: getCitationCoverageRecords(),
    },
    options,
    {
      paperPath(libraryID, key) {
        const item = Zotero.Items.getByLibraryAndKey(libraryID, key);
        return item
          ? createZoteroObjectPath(
              Zotero.URI.getLibraryPath(item.libraryID),
              "paper",
              item.key,
            )
          : undefined;
      },
      collectionPath(libraryID, key) {
        const collection = Zotero.Collections.getByLibraryAndKey(
          libraryID,
          key,
        );
        return collection
          ? createZoteroObjectPath(
              Zotero.URI.getLibraryPath(collection.libraryID),
              "collection",
              collection.key,
            )
          : undefined;
      },
    },
  );
}
