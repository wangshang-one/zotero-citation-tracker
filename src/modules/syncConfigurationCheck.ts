import { hostedSyncConnection, hostedSyncIsSignedIn } from "./supabaseRuntime";
import {
  SupabaseSyncError,
  type SupabaseSyncClient,
  type SupabaseSyncContractStatus,
} from "./supabaseSyncClient";

export interface SyncConfigurationCheckDependencies {
  signedIn: () => boolean;
  connect: (forceRefresh?: boolean) => Promise<{
    client: Pick<SupabaseSyncClient, "checkContract">;
    accessToken: string;
  }>;
}

const defaultDependencies: SyncConfigurationCheckDependencies = {
  signedIn: hostedSyncIsSignedIn,
  connect: hostedSyncConnection,
};

export async function checkHostedSyncConfiguration(
  dependencies: SyncConfigurationCheckDependencies = defaultDependencies,
): Promise<SupabaseSyncContractStatus> {
  if (!dependencies.signedIn()) {
    throw new SupabaseSyncError(
      "authentication",
      "Sign in before checking the hosted-sync configuration.",
    );
  }
  try {
    const connection = await dependencies.connect();
    return await connection.client.checkContract(connection.accessToken);
  } catch (error) {
    if (
      !(error instanceof SupabaseSyncError) ||
      error.kind !== "authentication"
    ) {
      throw error;
    }
    const connection = await dependencies.connect(true);
    return connection.client.checkContract(connection.accessToken);
  }
}
