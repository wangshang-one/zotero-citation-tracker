import { assert } from "chai";
import {
  runSyncStorageMaintenance,
  SyncStorageMaintenanceError,
} from "../src/modules/syncStorageMaintenance";
import type { SyncStorageOverviewV2 } from "../src/modules/syncMetricsV2";

const snapshotMetrics = {
  envelope: { bytes: 2, maxBytes: 100, ratio: 0.02, pressure: "normal" },
  works: 1,
} satisfies SyncStorageOverviewV2;

describe("sync storage maintenance orchestration", function () {
  it("synchronizes before running conservative hosted maintenance", async function () {
    const calls: string[] = [];
    const result = await runSyncStorageMaintenance({
      sync: async () => {
        calls.push("sync");
        return { snapshotMetrics };
      },
      maintain: async () => {
        calls.push("maintain");
        return {
          retiredSnapshotsDeleted: 2,
          retiredSnapshotsRetained: 1,
          citationChunksDeleted: 3,
        };
      },
    });

    assert.deepEqual(calls, ["sync", "maintain"]);
    assert.equal(result.snapshotMetrics, snapshotMetrics);
    assert.equal(result.maintenance.retiredSnapshotsRetained, 1);
  });

  it("never runs maintenance when synchronization fails", async function () {
    const cause = new Error("sync failed");
    let maintenanceCalls = 0;
    let caught: unknown;
    try {
      await runSyncStorageMaintenance({
        sync: async () => {
          throw cause;
        },
        maintain: async () => {
          maintenanceCalls += 1;
          return {
            retiredSnapshotsDeleted: 0,
            retiredSnapshotsRetained: 0,
            citationChunksDeleted: 0,
          };
        },
      });
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SyncStorageMaintenanceError);
    const error = caught as SyncStorageMaintenanceError;
    assert.equal(error.stage, "sync");
    assert.equal(error.cause, cause);
    assert.equal(maintenanceCalls, 0);
  });

  it("preserves the original error when hosted maintenance fails", async function () {
    const cause = new Error("maintenance failed");
    let caught: unknown;
    try {
      await runSyncStorageMaintenance({
        sync: async () => ({ snapshotMetrics }),
        maintain: async () => {
          throw cause;
        },
      });
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SyncStorageMaintenanceError);
    const error = caught as SyncStorageMaintenanceError;
    assert.equal(error.stage, "maintenance");
    assert.equal(error.cause, cause);
  });
});
