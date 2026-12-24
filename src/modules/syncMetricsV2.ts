import {
  type CitationTrackerSyncBundleV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import {
  measureSyncDeviceSnapshotBytesV2,
  type CitationTrackerDeviceSnapshotV2,
} from "./syncDeviceSnapshotV2";
import {
  serializeSyncCitationChunkV2,
  serializeSyncDocumentV2,
} from "./syncDocumentV2";
import { MAX_SYNC_DOCUMENT_BYTES } from "./syncPrimitives";
import {
  classifySyncSize,
  utf8ByteLength,
  type SyncDeviceSnapshotMetrics,
  type SyncSizeMeasurement,
} from "./syncMetrics";

export interface SyncDeviceSnapshotMetricsV2 extends SyncDeviceSnapshotMetrics {
  chunks: SyncSizeMeasurement;
  chunkCount: number;
}

export interface SyncStorageOverviewV2 {
  envelope: SyncSizeMeasurement;
  works: number;
}

export function measureSyncStorageOverviewV2(
  value: CitationTrackerSyncBundleV2,
  snapshot: CitationTrackerDeviceSnapshotV2,
): SyncStorageOverviewV2 {
  return {
    envelope: classifySyncSize(
      measureSyncDeviceSnapshotBytesV2(snapshot),
      MAX_SYNC_DOCUMENT_BYTES,
    ),
    works: Object.values(value.document.citationManifests).reduce(
      (total, manifest) => total + manifest.knownWorkCount,
      0,
    ),
  };
}

export function measureSyncBundleV2(
  value: CitationTrackerSyncBundleV2,
  snapshot: CitationTrackerDeviceSnapshotV2,
): SyncDeviceSnapshotMetricsV2 {
  const bundle = validateSyncBundleV2(value);
  const chunkSizes = new Map(
    Object.entries(bundle.chunks).map(([hash, chunk]) => [
      hash,
      utf8ByteLength(serializeSyncCitationChunkV2(chunk)),
    ]),
  );
  const manifests = Object.entries(bundle.document.citationManifests);
  const overview = measureSyncStorageOverviewV2(bundle, snapshot);
  const largestPapers = manifests
    .map(([path, manifest]) => ({
      path,
      bytes: manifest.chunks.reduce(
        (total, reference) => total + (chunkSizes.get(reference.hash) ?? 0),
        0,
      ),
      works: manifest.knownWorkCount,
    }))
    .sort(
      (left, right) =>
        right.bytes - left.bytes || left.path.localeCompare(right.path),
    )
    .slice(0, 5);
  return {
    document: classifySyncSize(
      utf8ByteLength(serializeSyncDocumentV2(bundle.document)),
      MAX_SYNC_DOCUMENT_BYTES,
    ),
    envelope: overview.envelope,
    chunks: classifySyncSize(
      [...chunkSizes.values()].reduce((total, bytes) => total + bytes, 0),
      MAX_SYNC_DOCUMENT_BYTES,
    ),
    chunkCount: Object.keys(bundle.chunks).length,
    targets: Object.keys(bundle.document.targets).length,
    papers: manifests.length,
    works: overview.works,
    largestPapers,
  };
}
