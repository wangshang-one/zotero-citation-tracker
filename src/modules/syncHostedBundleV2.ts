import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import type { CitationTrackerDeviceSnapshotV2 } from "./syncDeviceSnapshotV2";
import type { SyncCitationChunkV2 } from "./syncDocumentV2";

export class SyncHostedBundleV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncHostedBundleV2Error";
  }
}

export function assembleHostedSyncBundleV2(
  snapshot: CitationTrackerDeviceSnapshotV2,
  availableChunks: ReadonlyMap<string, SyncCitationChunkV2>,
): CitationTrackerSyncBundleV2 {
  const chunks: Record<string, SyncCitationChunkV2> = {};
  for (const [paperPath, manifest] of Object.entries(
    snapshot.document.citationManifests,
  )) {
    for (const reference of manifest.chunks) {
      const chunk = availableChunks.get(reference.hash);
      if (!chunk) {
        throw new SyncHostedBundleV2Error(
          `Hosted snapshot is missing citation chunk ${reference.hash}.`,
        );
      }
      if (
        chunk.documentId !== snapshot.document.documentId ||
        chunk.paperPath !== paperPath ||
        Object.keys(chunk.works).length !== reference.workCount
      ) {
        throw new SyncHostedBundleV2Error(
          `Hosted citation chunk ${reference.hash} does not match its manifest.`,
        );
      }
      chunks[reference.hash] = chunk;
    }
  }
  return validateSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: snapshot.document,
    chunks,
  });
}

export function retargetSyncBundleV2(
  value: unknown,
  documentId: string,
): CitationTrackerSyncBundleV2 {
  const current = validateSyncBundleV2(value);
  if (current.document.documentId === documentId) return current;
  const chunked = chunkSyncCitationsV2(
    documentId,
    materializeSyncCitationsV2(current),
  );
  return validateSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      ...current.document,
      documentId,
      citationManifests: chunked.citationManifests,
    },
    chunks: chunked.chunks,
  });
}
