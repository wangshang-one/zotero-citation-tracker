import type { CitationTrackerSyncBundleV2 } from "./syncBundleV2";
import type { CitationTrackerDeviceSnapshotV2 } from "./syncDeviceSnapshotV2";
import type { SyncCitationChunkV2 } from "./syncDocumentV2";
import { assertSyncImportClockIsSafeV2 } from "./syncClockValidationV2";
import {
  assembleHostedSyncBundleV2,
  retargetSyncBundleV2,
} from "./syncHostedBundleV2";
import { mergeSyncBundlesV2 } from "./syncMergeV2";

export interface HostedMergeInputV2 {
  local: CitationTrackerSyncBundleV2;
  lineage: string | undefined;
  snapshots: CitationTrackerDeviceSnapshotV2[];
  chunks: [string, SyncCitationChunkV2][];
  deviceId: string;
  now: number;
}

export interface HostedMergeResultV2 {
  localBundle: CitationTrackerSyncBundleV2;
  merged: CitationTrackerSyncBundleV2;
  ownBundle: CitationTrackerSyncBundleV2 | undefined;
}

// Pure computation: no profile, network, preferences, or Zotero API access.
export function computeHostedMergeV2(
  input: HostedMergeInputV2,
): HostedMergeResultV2 {
  const localBundle = input.lineage
    ? retargetSyncBundleV2(input.local, input.lineage)
    : input.local;
  assertSyncImportClockIsSafeV2(localBundle, input.now);
  const chunks = new Map(input.chunks);
  let merged = localBundle;
  let ownBundle: CitationTrackerSyncBundleV2 | undefined;
  for (const snapshot of input.snapshots) {
    const remote = assembleHostedSyncBundleV2(snapshot, chunks);
    assertSyncImportClockIsSafeV2(remote, input.now);
    if (snapshot.deviceId === input.deviceId) ownBundle = remote;
    merged = mergeSyncBundlesV2(merged, remote);
  }
  return { localBundle, merged, ownBundle };
}
