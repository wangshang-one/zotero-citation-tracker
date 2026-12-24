import { assert } from "chai";
import {
  listHostedSyncDevices,
  maintainHostedSyncStorage,
  renameHostedSyncDevice,
  retireHostedSyncDevice,
  type SyncDeviceManagementDependencies,
} from "../src/modules/syncDeviceManagement";
import {
  SupabaseSyncError,
  type SupabaseSyncDevice,
  type SupabaseSyncMaintenanceResult,
} from "../src/modules/supabaseSyncClient";

const CURRENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

function device(deviceId = OTHER_ID): SupabaseSyncDevice {
  return {
    userId: "33333333-3333-4333-8333-333333333333",
    deviceId,
    displayName: "Test device",
    platform: "WINNT",
    appVersion: "0.16.43",
    lastSeenAt: "2026-08-31T00:00:00.000Z",
    createdAt: "2026-08-31T00:00:00.000Z",
    retiredAt: null,
    retiredByDeviceId: null,
  };
}

function dependencies(
  overrides: {
    signedIn?: boolean;
    list?: () => Promise<SupabaseSyncDevice[]>;
    rename?: (deviceId: string, name: string) => Promise<SupabaseSyncDevice>;
    retire?: (actor: string, deviceId: string) => Promise<SupabaseSyncDevice>;
    maintain?: (deviceId: string) => Promise<SupabaseSyncMaintenanceResult>;
    onConnect?: (forceRefresh: boolean) => void;
  } = {},
): SyncDeviceManagementDependencies {
  return {
    signedIn: () => overrides.signedIn ?? true,
    currentDeviceId: () => CURRENT_ID,
    connect: async (forceRefresh = false) => {
      overrides.onConnect?.(forceRefresh);
      return {
        accessToken: forceRefresh ? "refreshed" : "initial",
        client: {
          listDevices: async () => overrides.list?.() ?? [device()],
          renameDevice: async (_token, id, name) =>
            overrides.rename?.(id, name) ?? {
              ...device(id),
              displayName: name,
            },
          retireDevice: async (_token, actor, id) =>
            overrides.retire?.(actor, id) ?? {
              ...device(id),
              retiredAt: "2026-08-31T01:00:00.000Z",
              retiredByDeviceId: actor,
            },
          maintainStorage: async (_token, id) =>
            overrides.maintain?.(id) ?? {
              retiredSnapshotsDeleted: 0,
              retiredSnapshotsRetained: 0,
              citationChunksDeleted: 0,
            },
        },
      };
    },
  };
}

describe("hosted device management", function () {
  it("does not connect while signed out", async function () {
    let connected = false;
    const result = await listHostedSyncDevices(
      dependencies({
        signedIn: false,
        onConnect: () => {
          connected = true;
        },
      }),
    );
    assert.deepEqual(result, []);
    assert.isFalse(connected);
  });

  it("trims device names before guarded rename", async function () {
    let received: [string, string] | undefined;
    const renamed = await renameHostedSyncDevice(
      OTHER_ID,
      "  Office PC  ",
      dependencies({
        rename: async (id, name) => {
          received = [id, name];
          return { ...device(id), displayName: name };
        },
      }),
    );
    assert.deepEqual(received, [OTHER_ID, "Office PC"]);
    assert.equal(renamed.displayName, "Office PC");
  });

  it("rejects a blank device name before connecting", async function () {
    let connected = false;
    let caught: unknown;
    try {
      await renameHostedSyncDevice(
        OTHER_ID,
        "   ",
        dependencies({ onConnect: () => (connected = true) }),
      );
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "configuration");
    assert.isFalse(connected);
  });

  it("never allows the current installation to retire itself", async function () {
    let caught: unknown;
    try {
      await retireHostedSyncDevice(CURRENT_ID, dependencies());
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "configuration");
  });

  it("retires another device with the current device as actor", async function () {
    let received: [string, string] | undefined;
    await retireHostedSyncDevice(
      OTHER_ID,
      dependencies({
        retire: async (actor, id) => {
          received = [actor, id];
          return device(id);
        },
      }),
    );
    assert.deepEqual(received, [CURRENT_ID, OTHER_ID]);
  });

  it("runs storage maintenance as the current device", async function () {
    let received: string | undefined;
    const result = await maintainHostedSyncStorage(
      dependencies({
        maintain: async (deviceId) => {
          received = deviceId;
          return {
            retiredSnapshotsDeleted: 2,
            retiredSnapshotsRetained: 1,
            citationChunksDeleted: 3,
          };
        },
      }),
    );
    assert.equal(received, CURRENT_ID);
    assert.deepEqual(result, {
      retiredSnapshotsDeleted: 2,
      retiredSnapshotsRetained: 1,
      citationChunksDeleted: 3,
    });
  });

  it("forces one token refresh after authentication rejection", async function () {
    const connections: boolean[] = [];
    let attempts = 0;
    const deps = dependencies({
      onConnect: (forceRefresh) => connections.push(forceRefresh),
      list: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new SupabaseSyncError("authentication", "expired");
        }
        return [device()];
      },
    });
    assert.lengthOf(await listHostedSyncDevices(deps), 1);
    assert.deepEqual(connections, [false, true]);
  });
});
