import { assert } from "chai";
import {
  getHostedSyncStorageSummary,
  type SyncStorageDependencies,
} from "../src/modules/syncStorage";
import { SupabaseSyncError } from "../src/modules/supabaseSyncClient";

const SUMMARY = {
  retainedDeviceSnapshots: 2,
  activeDeviceSnapshots: 1,
  retiredDeviceSnapshots: 1,
  eligibleRetiredSnapshots: 1,
  eligibleRetiredSnapshotPayloadBytes: 400,
  snapshotPayloadBytes: 1000,
  citationChunks: 4,
  citationChunkPayloadBytes: 2000,
  totalPayloadBytes: 3000,
};

describe("hosted sync storage summary", function () {
  it("does not connect while signed out", async function () {
    let connections = 0;
    const dependencies: SyncStorageDependencies = {
      signedIn: () => false,
      deviceId: () => "22222222-2222-4222-8222-222222222222",
      connect: async () => {
        connections += 1;
        throw new Error("unexpected connection");
      },
    };

    assert.isUndefined(await getHostedSyncStorageSummary(dependencies));
    assert.equal(connections, 0);
  });

  it("forces one token refresh after authentication rejection", async function () {
    const refreshes: boolean[] = [];
    const dependencies: SyncStorageDependencies = {
      signedIn: () => true,
      deviceId: () => "22222222-2222-4222-8222-222222222222",
      connect: async (forceRefresh = false) => {
        refreshes.push(forceRefresh);
        return {
          accessToken: forceRefresh ? "fresh" : "stale",
          client: {
            getStorageSummary: async (accessToken, deviceId) => {
              assert.equal(deviceId, "22222222-2222-4222-8222-222222222222");
              if (accessToken === "stale") {
                throw new SupabaseSyncError("authentication", "expired token");
              }
              return SUMMARY;
            },
          },
        };
      },
    };

    assert.deepEqual(await getHostedSyncStorageSummary(dependencies), SUMMARY);
    assert.deepEqual(refreshes, [false, true]);
  });
});
