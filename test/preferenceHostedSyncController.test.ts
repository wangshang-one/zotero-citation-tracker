import { assert } from "chai";
import {
  SYNC_DEVICE_LIST_AUTO_REFRESH_MS,
  hostedSignInButtonState,
  syncDeviceListRefreshIsDue,
  syncStorageMaintenanceFailureMessage,
  syncStorageMaintenanceSuccessMessage,
} from "../src/modules/preferenceHostedSyncController";
import type { SyncPreferenceLocalizer } from "../src/modules/preferenceSyncPresentation";
import { SupabaseSyncError } from "../src/modules/supabaseSyncClient";
import { SyncOperationBusyError } from "../src/modules/syncOperation";
import { SyncStorageMaintenanceError } from "../src/modules/syncStorageMaintenance";

const localize: SyncPreferenceLocalizer = (id, options) =>
  options?.args ? `${id}:${JSON.stringify(options.args)}` : id;

describe("hosted sync preference policy", function () {
  describe("sign-in button state", function () {
    it("changes from an enabled command to a disabled signed-in indicator", function () {
      assert.deepEqual(hostedSignInButtonState("signed-out", false), {
        labelId: "pref-supabase-sign-in",
        disabled: false,
      });
      assert.deepEqual(hostedSignInButtonState("signed-in", false), {
        labelId: "pref-supabase-sign-in-complete",
        disabled: true,
      });
    });

    it("cannot be activated during sign-in or protected-session restoration", function () {
      assert.isTrue(hostedSignInButtonState("signed-out", true).disabled);
      assert.isTrue(hostedSignInButtonState("restoring", false).disabled);
    });
  });

  describe("device-list refresh", function () {
    it("loads initially and refreshes only after the low-frequency interval", function () {
      const now = Date.parse("2026-09-01T00:00:00.000Z");

      assert.isTrue(syncDeviceListRefreshIsDue(undefined, now));
      assert.isFalse(syncDeviceListRefreshIsDue(now, now + 59_999));
      assert.isTrue(
        syncDeviceListRefreshIsDue(now, now + SYNC_DEVICE_LIST_AUTO_REFRESH_MS),
      );
    });

    it("recovers safely when the local clock moves backwards", function () {
      assert.isTrue(syncDeviceListRefreshIsDue(2_000, 1_000));
    });
  });

  describe("storage maintenance status", function () {
    it("reports a concurrent sync as the cause of the synchronization failure", function () {
      const error = new SyncStorageMaintenanceError(
        "sync",
        new SyncOperationBusyError(),
      );

      assert.equal(
        syncStorageMaintenanceFailureMessage(error, localize),
        localize("pref-sync-maintenance-sync-failed", {
          args: { reason: "pref-sync-maintenance-sync-busy" },
        }),
      );
    });

    it("uses the existing sync recovery wording for authentication failures", function () {
      const error = new SyncStorageMaintenanceError(
        "sync",
        new SupabaseSyncError("authentication", "Sign-in required"),
      );

      assert.equal(
        syncStorageMaintenanceFailureMessage(error, localize),
        localize("pref-sync-maintenance-sync-failed", {
          args: { reason: "sync-recovery-reason-authentication" },
        }),
      );
    });

    it("shows migration guidance only when the maintenance RPC is missing", function () {
      const cause = new SupabaseSyncError(
        "configuration",
        "Missing RPC",
        404,
        "PGRST202",
      );

      assert.equal(
        syncStorageMaintenanceFailureMessage(
          new SyncStorageMaintenanceError("maintenance", cause),
          localize,
        ),
        "pref-sync-maintenance-rpc-missing",
      );
      assert.equal(
        syncStorageMaintenanceFailureMessage(
          new SyncStorageMaintenanceError("sync", cause),
          localize,
        ),
        localize("pref-sync-maintenance-sync-failed", {
          args: { reason: "sync-recovery-reason-configuration" },
        }),
      );
    });

    it("reports a failed maintenance request separately from a missing RPC", function () {
      const error = new SyncStorageMaintenanceError(
        "maintenance",
        new SupabaseSyncError("network", "Request failed"),
      );

      assert.equal(
        syncStorageMaintenanceFailureMessage(error, localize),
        localize("pref-sync-maintenance-rpc-failed", {
          args: { reason: "sync-recovery-reason-network" },
        }),
      );
    });

    it("reports the existing success message with all three counts", function () {
      assert.equal(
        syncStorageMaintenanceSuccessMessage(
          {
            retiredSnapshotsDeleted: 2,
            retiredSnapshotsRetained: 1,
            citationChunksDeleted: 3,
          },
          localize,
        ),
        localize("pref-sync-maintenance-success", {
          args: { snapshots: 2, retained: 1, chunks: 3 },
        }),
      );
    });
  });
});
