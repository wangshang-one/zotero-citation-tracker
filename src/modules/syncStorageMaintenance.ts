import { maintainHostedSyncStorage } from "./syncDeviceManagement";
import type { SupabaseSyncMaintenanceResult } from "./supabaseSyncClient";
import { runSupabaseSyncTransactionWithMetricsV2 } from "./supabaseSyncTransactionV2";
import type { SyncStorageOverviewV2 } from "./syncMetricsV2";

export interface SyncStorageMaintenanceDependencies {
  sync(): Promise<{ snapshotMetrics: SyncStorageOverviewV2 }>;
  maintain(): Promise<SupabaseSyncMaintenanceResult>;
}

const defaultDependencies: SyncStorageMaintenanceDependencies = {
  sync: runSupabaseSyncTransactionWithMetricsV2,
  maintain: maintainHostedSyncStorage,
};

export interface SyncStorageMaintenanceResult {
  snapshotMetrics: SyncStorageOverviewV2;
  maintenance: SupabaseSyncMaintenanceResult;
}

export class SyncStorageMaintenanceError extends Error {
  constructor(
    readonly stage: "sync" | "maintenance",
    cause: unknown,
  ) {
    super(
      stage === "sync"
        ? "Synchronization before storage maintenance failed."
        : "Hosted storage maintenance failed.",
      { cause },
    );
    this.name = "SyncStorageMaintenanceError";
  }
}

export async function runSyncStorageMaintenance(
  dependencies = defaultDependencies,
): Promise<SyncStorageMaintenanceResult> {
  let snapshotMetrics: SyncStorageOverviewV2;
  try {
    snapshotMetrics = (await dependencies.sync()).snapshotMetrics;
  } catch (error) {
    throw new SyncStorageMaintenanceError("sync", error);
  }

  try {
    return {
      snapshotMetrics,
      maintenance: await dependencies.maintain(),
    };
  } catch (error) {
    throw new SyncStorageMaintenanceError("maintenance", error);
  }
}
