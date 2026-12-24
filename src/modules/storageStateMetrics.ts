import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStatePayload,
  type LocalStateComponentKey,
} from "./localStateFiles";
import { LOCAL_STATE_MAX_PREPARED_BYTES } from "./localStateGenerationStore";
import {
  classifySyncSize,
  utf8ByteLength,
  type SyncSizeMeasurement,
} from "./syncMetrics";
import { parseSyncBundleV2 } from "./syncBundleV2";
import {
  measureSyncStorageOverviewV2,
  type SyncStorageOverviewV2,
} from "./syncMetricsV2";

export interface StorageStateMetrics {
  saved: SyncSizeMeasurement;
  overview?: SyncStorageOverviewV2;
}

/** Runs only on a dedicated statistics worker. Input is an immutable committed snapshot. */
export function measureStorageState(
  payload: LocalStatePayload,
): StorageStateMetrics {
  const components = Object.fromEntries(
    LOCAL_STATE_COMPONENT_KEYS.map((key) => [
      key,
      utf8ByteLength(payload[key]),
    ]),
  ) as Record<LocalStateComponentKey, number>;
  const result: StorageStateMetrics = {
    saved: classifySyncSize(
      Object.values(components).reduce((a, b) => a + b, 0),
      LOCAL_STATE_MAX_PREPARED_BYTES,
    ),
  };
  if (!payload.syncCanonicalState) return result;
  const bundle = parseSyncBundleV2(payload.syncCanonicalState);
  result.overview = measureSyncStorageOverviewV2(bundle, {
    format: "citation-tracker-device-snapshot",
    schemaVersion: 2,
    deviceId: bundle.document.updatedBy,
    generation: 1,
    writtenAt: bundle.document.updatedAt,
    document: bundle.document,
  });
  return result;
}
