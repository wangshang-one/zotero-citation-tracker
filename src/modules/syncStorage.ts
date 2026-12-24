import { hostedSyncConnection, hostedSyncIsSignedIn } from "./supabaseRuntime";
import {
  SupabaseSyncError,
  type SupabaseSyncStorageSummary,
} from "./supabaseSyncClient";
import { currentSyncDeviceId } from "./syncIdentity";

export interface SyncStorageConnection {
  client: {
    getStorageSummary(
      accessToken: string,
      deviceId: string,
    ): Promise<SupabaseSyncStorageSummary>;
  };
  accessToken: string;
}

export interface SyncStorageDependencies {
  connect(forceRefresh?: boolean): Promise<SyncStorageConnection>;
  deviceId(): string;
  signedIn(): boolean;
}

const defaultDependencies: SyncStorageDependencies = {
  connect: hostedSyncConnection,
  deviceId: currentSyncDeviceId,
  signedIn: hostedSyncIsSignedIn,
};

export async function getHostedSyncStorageSummary(
  dependencies = defaultDependencies,
): Promise<SupabaseSyncStorageSummary | undefined> {
  if (!dependencies.signedIn()) return undefined;
  const deviceId = dependencies.deviceId();
  try {
    const { client, accessToken } = await dependencies.connect();
    return await client.getStorageSummary(accessToken, deviceId);
  } catch (error) {
    if (
      !(error instanceof SupabaseSyncError) ||
      error.kind !== "authentication"
    ) {
      throw error;
    }
    const { client, accessToken } = await dependencies.connect(true);
    return client.getStorageSummary(accessToken, deviceId);
  }
}
