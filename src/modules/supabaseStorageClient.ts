import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import type {
  SupabaseSyncMaintenanceResult,
  SupabaseSyncStorageSummary,
} from "./supabaseSyncTypes";
import {
  asRecord,
  assertUuid,
  readNonNegativeInteger,
  unwrapRpcRow,
} from "./supabaseSyncRows";

export class SupabaseStorageClient {
  constructor(private readonly transport: SupabaseSyncTransport) {}

  async maintainStorage(
    accessToken: string,
    deviceId: string,
  ): Promise<SupabaseSyncMaintenanceResult> {
    assertUuid(deviceId, "device ID");
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_maintain_storage",
      { p_device_id: deviceId },
      true,
      accessToken,
    );
    const row = asRecord(unwrapRpcRow(payload));
    return {
      retiredSnapshotsDeleted: readNonNegativeInteger(
        row,
        "retired_snapshots_deleted",
      ),
      retiredSnapshotsRetained: readNonNegativeInteger(
        row,
        "retired_snapshots_retained",
      ),
      citationChunksDeleted: readNonNegativeInteger(
        row,
        "citation_chunks_deleted",
      ),
    };
  }

  async getStorageSummary(
    accessToken: string,
    deviceId: string,
  ): Promise<SupabaseSyncStorageSummary> {
    assertUuid(deviceId, "device ID");
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_storage_summary",
      { p_device_id: deviceId },
      true,
      accessToken,
    );
    const row = asRecord(unwrapRpcRow(payload));
    return {
      retainedDeviceSnapshots: readNonNegativeInteger(
        row,
        "retained_device_snapshots",
      ),
      activeDeviceSnapshots: readNonNegativeInteger(
        row,
        "active_device_snapshots",
      ),
      retiredDeviceSnapshots: readNonNegativeInteger(
        row,
        "retired_device_snapshots",
      ),
      eligibleRetiredSnapshots: readNonNegativeInteger(
        row,
        "eligible_retired_snapshots",
      ),
      eligibleRetiredSnapshotPayloadBytes: readNonNegativeInteger(
        row,
        "eligible_retired_snapshot_payload_bytes",
      ),
      snapshotPayloadBytes: readNonNegativeInteger(
        row,
        "snapshot_payload_bytes",
      ),
      citationChunks: readNonNegativeInteger(row, "citation_chunks"),
      citationChunkPayloadBytes: readNonNegativeInteger(
        row,
        "citation_chunk_payload_bytes",
      ),
      totalPayloadBytes: readNonNegativeInteger(row, "total_payload_bytes"),
    };
  }
}
