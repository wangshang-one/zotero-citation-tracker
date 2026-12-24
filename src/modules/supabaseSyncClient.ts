import type { CitationTrackerDeviceSnapshotV2 } from "./syncDeviceSnapshotV2";
import type { SyncCitationChunkV2 } from "./syncDocumentV2";
import { SupabaseAccountClient } from "./supabaseAccountClient";
import { SupabaseDeviceClient } from "./supabaseDeviceClient";
import { SupabaseStateClient } from "./supabaseStateClient";
import { SupabaseStorageClient } from "./supabaseStorageClient";
import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import type {
  SupabaseSyncAccountV2,
  SupabaseSyncCitationChunkV2,
  SupabaseSyncClientOptions,
  SupabaseSyncConfig,
  SupabaseSyncContractStatus,
  SupabaseSyncDevice,
  SupabaseSyncMaintenanceResult,
  SupabaseSyncSession,
  SupabaseSyncSnapshotV2,
  SupabaseSyncStorageSummary,
} from "./supabaseSyncTypes";

export * from "./supabaseSyncTypes";

export class SupabaseSyncClient {
  private readonly account: SupabaseAccountClient;
  private readonly devices: SupabaseDeviceClient;
  private readonly storage: SupabaseStorageClient;
  private readonly state: SupabaseStateClient;

  constructor(
    config: SupabaseSyncConfig,
    options: SupabaseSyncClientOptions = {},
  ) {
    const transport = new SupabaseSyncTransport(config, options.request);
    this.account = new SupabaseAccountClient(
      transport,
      options.now ?? Date.now,
    );
    this.devices = new SupabaseDeviceClient(transport);
    this.storage = new SupabaseStorageClient(transport);
    this.state = new SupabaseStateClient(transport);
  }

  signInWithPassword(
    email: string,
    password: string,
  ): Promise<SupabaseSyncSession> {
    return this.account.signInWithPassword(email, password);
  }

  refreshSession(refreshToken: string): Promise<SupabaseSyncSession> {
    return this.account.refreshSession(refreshToken);
  }

  registerDevice(
    accessToken: string,
    device: {
      deviceId: string;
      displayName: string;
      platform: string;
      appVersion: string;
    },
  ): Promise<SupabaseSyncDevice> {
    return this.devices.registerDevice(accessToken, device);
  }

  listDevices(accessToken: string): Promise<SupabaseSyncDevice[]> {
    return this.devices.listDevices(accessToken);
  }

  checkContract(accessToken: string): Promise<SupabaseSyncContractStatus> {
    return this.account.checkContract(accessToken);
  }

  renameDevice(
    accessToken: string,
    deviceId: string,
    displayName: string,
  ): Promise<SupabaseSyncDevice> {
    return this.devices.renameDevice(accessToken, deviceId, displayName);
  }

  retireDevice(
    accessToken: string,
    retiringDeviceId: string,
    deviceId: string,
  ): Promise<SupabaseSyncDevice> {
    return this.devices.retireDevice(accessToken, retiringDeviceId, deviceId);
  }

  maintainStorage(
    accessToken: string,
    deviceId: string,
  ): Promise<SupabaseSyncMaintenanceResult> {
    return this.storage.maintainStorage(accessToken, deviceId);
  }

  getStorageSummary(
    accessToken: string,
    deviceId: string,
  ): Promise<SupabaseSyncStorageSummary> {
    return this.storage.getStorageSummary(accessToken, deviceId);
  }

  getAccountV2(accessToken: string): Promise<SupabaseSyncAccountV2> {
    return this.account.getAccountV2(accessToken);
  }

  listCitationChunksV2(
    accessToken: string,
    documentId: string,
    hashes: readonly string[],
  ): Promise<SupabaseSyncCitationChunkV2[]> {
    return this.state.listCitationChunksV2(accessToken, documentId, hashes);
  }

  putCitationChunkV2(
    accessToken: string,
    deviceId: string,
    chunk: SyncCitationChunkV2,
  ): Promise<SupabaseSyncCitationChunkV2> {
    return this.state.putCitationChunkV2(accessToken, deviceId, chunk);
  }

  listSnapshotsV2(accessToken: string): Promise<SupabaseSyncSnapshotV2[]> {
    return this.state.listSnapshotsV2(accessToken);
  }

  putSnapshotV2(
    accessToken: string,
    snapshot: CitationTrackerDeviceSnapshotV2,
    expectedRevision: number | null,
    appVersion: string,
  ): Promise<SupabaseSyncSnapshotV2> {
    return this.state.putSnapshotV2(
      accessToken,
      snapshot,
      expectedRevision,
      appVersion,
    );
  }
}
