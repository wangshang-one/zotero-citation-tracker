import { assert } from "chai";
import {
  checkHostedSyncConfiguration,
  type SyncConfigurationCheckDependencies,
} from "../src/modules/syncConfigurationCheck";
import {
  SupabaseSyncError,
  type SupabaseSyncContractStatus,
} from "../src/modules/supabaseSyncClient";

const READY: SupabaseSyncContractStatus = {
  contractVersion: 2,
  schemaVersion: 2,
  schemaReady: true,
  rlsReady: true,
  guardedWritesReady: true,
  realtimeReady: true,
  deviceManagementReady: true,
  storageMaintenanceReady: true,
  storageSummaryReady: true,
  ready: true,
};

function dependencies(
  options: {
    signedIn?: boolean;
    check?: (token: string) => Promise<SupabaseSyncContractStatus>;
    connections?: boolean[];
  } = {},
): SyncConfigurationCheckDependencies {
  return {
    signedIn: () => options.signedIn ?? true,
    connect: async (forceRefresh = false) => {
      options.connections?.push(forceRefresh);
      return {
        accessToken: forceRefresh ? "refreshed" : "initial",
        client: {
          checkContract: async (token) => options.check?.(token) ?? READY,
        },
      };
    },
  };
}

describe("hosted configuration check", function () {
  it("requires a signed-in hosted account", async function () {
    let caught: unknown;
    try {
      await checkHostedSyncConfiguration(dependencies({ signedIn: false }));
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "authentication");
  });

  it("returns the guarded v2 contract status", async function () {
    assert.deepEqual(await checkHostedSyncConfiguration(dependencies()), READY);
  });

  it("refreshes authentication once before retrying", async function () {
    const connections: boolean[] = [];
    const result = await checkHostedSyncConfiguration(
      dependencies({
        connections,
        check: async (token) => {
          if (token === "initial") {
            throw new SupabaseSyncError("authentication", "expired");
          }
          return READY;
        },
      }),
    );
    assert.isTrue(result.ready);
    assert.deepEqual(connections, [false, true]);
  });
});
