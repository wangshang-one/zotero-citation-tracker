import { hostedSyncConnection, hostedSyncIsSignedIn } from "./supabaseRuntime";
import {
  SupabaseSyncError,
  type SupabaseSyncDevice,
  type SupabaseSyncMaintenanceResult,
} from "./supabaseSyncClient";
import { currentSyncDeviceId } from "./syncIdentity";

export interface SyncDeviceManagementConnection {
  client: {
    listDevices(accessToken: string): Promise<SupabaseSyncDevice[]>;
    renameDevice(
      accessToken: string,
      deviceId: string,
      displayName: string,
    ): Promise<SupabaseSyncDevice>;
    retireDevice(
      accessToken: string,
      retiringDeviceId: string,
      deviceId: string,
    ): Promise<SupabaseSyncDevice>;
    maintainStorage(
      accessToken: string,
      deviceId: string,
    ): Promise<SupabaseSyncMaintenanceResult>;
  };
  accessToken: string;
}

export interface SyncDeviceManagementDependencies {
  connect(forceRefresh?: boolean): Promise<SyncDeviceManagementConnection>;
  currentDeviceId(): string;
  signedIn(): boolean;
}

const defaultDependencies: SyncDeviceManagementDependencies = {
  connect: hostedSyncConnection,
  currentDeviceId: currentSyncDeviceId,
  signedIn: hostedSyncIsSignedIn,
};

async function withAuthenticatedRetry<T>(
  operation: (connection: SyncDeviceManagementConnection) => Promise<T>,
  dependencies: SyncDeviceManagementDependencies,
): Promise<T> {
  try {
    return await operation(await dependencies.connect());
  } catch (error) {
    if (
      !(error instanceof SupabaseSyncError) ||
      error.kind !== "authentication"
    ) {
      throw error;
    }
    return operation(await dependencies.connect(true));
  }
}

export async function listHostedSyncDevices(
  dependencies = defaultDependencies,
): Promise<SupabaseSyncDevice[]> {
  if (!dependencies.signedIn()) return [];
  return withAuthenticatedRetry(
    ({ client, accessToken }) => client.listDevices(accessToken),
    dependencies,
  );
}

export async function renameHostedSyncDevice(
  deviceId: string,
  displayName: string,
  dependencies = defaultDependencies,
): Promise<SupabaseSyncDevice> {
  const normalizedName = displayName.trim();
  if (!normalizedName) {
    throw new SupabaseSyncError(
      "configuration",
      "The device name cannot be empty.",
    );
  }
  return withAuthenticatedRetry(
    ({ client, accessToken }) =>
      client.renameDevice(accessToken, deviceId, normalizedName),
    dependencies,
  );
}

export async function retireHostedSyncDevice(
  deviceId: string,
  dependencies = defaultDependencies,
): Promise<SupabaseSyncDevice> {
  const currentDeviceId = dependencies.currentDeviceId();
  if (deviceId === currentDeviceId) {
    throw new SupabaseSyncError(
      "configuration",
      "The current device cannot retire itself.",
    );
  }
  return withAuthenticatedRetry(
    ({ client, accessToken }) =>
      client.retireDevice(accessToken, currentDeviceId, deviceId),
    dependencies,
  );
}

export async function maintainHostedSyncStorage(
  dependencies = defaultDependencies,
): Promise<SupabaseSyncMaintenanceResult> {
  const currentDeviceId = dependencies.currentDeviceId();
  return withAuthenticatedRetry(
    ({ client, accessToken }) =>
      client.maintainStorage(accessToken, currentDeviceId),
    dependencies,
  );
}
