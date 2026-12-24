/** The present synchronization over Realtime, through the real library: what stays as
 * it is when its body becomes the shared `realtimeChannel.ts`. */
import { assert } from "chai";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import { signOutHostedSync } from "../src/modules/supabaseRuntime";
import { SupabaseSyncClient } from "../src/modules/supabaseSyncClient";
import {
  startAutomaticStateSync,
  stopAutomaticStateSync,
} from "../src/modules/syncAutomatic";
import { currentSyncDeviceId } from "../src/modules/syncIdentity";
import {
  getRealtimeSyncStatus,
  startRealtimeStateSync,
  stopRealtimeStateSync,
} from "../src/modules/syncRealtime";
import { getPref, setPref } from "../src/utils/prefs";
import { RealtimeServer } from "./realtimeServer";
import { Clock } from "./testClock";

const prefs = {
  supabaseProjectUrl: "https://project.test",
  supabasePublishableKey: "sb_publishable_for_the_tests_only",
  supabaseEmail: "user@example.com",
  syncMode: "automatic",
  automaticSyncIntervalMinutes: 0,
  automaticSyncRecoveryState: "",
} as const;
const keys = Object.keys(prefs) as (keyof typeof prefs)[];

const { refreshSession } = SupabaseSyncClient.prototype;
const { load, save, remove } = ZoteroSupabaseRefreshTokenStore.prototype;
const { request } = Zotero.HTTP;

describe("the present synchronization over Realtime", function () {
  let previous: Record<string, unknown>;
  let clock: Clock;
  let server: RealtimeServer;
  let requests: number;

  beforeEach(async function () {
    previous = Object.fromEntries(keys.map((key) => [key, getPref(key)]));
    SupabaseSyncClient.prototype.refreshSession = async () => ({
      accessToken: "access",
      refreshToken: "refresh",
      userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      expiresAt: 9_000_000_000,
    });
    Object.assign(ZoteroSupabaseRefreshTokenStore.prototype, {
      load: async () => "saved",
      save: async () => {},
      remove: async () => {},
    });
    await signOutHostedSync();
    for (const key of keys) setPref(key, prefs[key] as never);
    requests = 0;
    Zotero.HTTP.request = (async () => {
      requests++;
      throw new Error("No connection");
    }) as never;
    clock = new Clock();
    clock.install(100);
    server = new RealtimeServer(clock);
  });

  afterEach(async function () {
    stopRealtimeStateSync();
    stopAutomaticStateSync();
    await clock.settle();
    clock.restore();
    server.remove();
    Zotero.HTTP.request = request;
    await signOutHostedSync();
    SupabaseSyncClient.prototype.refreshSession = refreshSession;
    Object.assign(ZoteroSupabaseRefreshTokenStore.prototype, {
      load,
      save,
      remove,
    });
    for (const key of keys) setPref(key, previous[key] as never);
  });

  // Faults: another table or event for the present users; their own changes taken for
  // news, so that a computer synchronizes for ever; the 300 ms of waiting lost; a
  // broken connection that is never made again.
  it("asks for the snapshots, and synchronizes for another device's change", async function () {
    startAutomaticStateSync();
    startRealtimeStateSync();
    await clock.settle();
    assert.equal(getRealtimeSyncStatus(), "connected");
    const device = currentSyncDeviceId();
    assert.deepEqual(
      server.last.joined.map(({ topic, changes }) => ({ topic, changes })),
      [
        {
          topic: `realtime:citation-tracker-snapshots-${device}`,
          changes: [
            {
              event: "*",
              schema: "public",
              table: "citation_tracker_snapshots",
            },
          ],
        },
      ],
    );
    await clock.pass(1000);
    assert.isAbove(requests, 0, "at the connection");

    /** The requests that a change of this device's or another one's row brings. */
    const change = async (device_id: string) => {
      setPref("automaticSyncRecoveryState", "");
      requests = 0;
      server.last.change({ device_id }, { device_id: "uuid" });
      await clock.pass(299);
      assert.equal(requests, 0, "it waits for more");
      await clock.pass(1000);
      return requests;
    };
    assert.equal(await change(device), 0, "this device's own change");
    assert.isAbove(await change("22222222-2222-4222-8222-222222222222"), 0);

    server.last.lose();
    assert.notEqual(getRealtimeSyncStatus(), "connected");
    await clock.pass(20_000);
    assert.equal(getRealtimeSyncStatus(), "connected", "back");

    stopRealtimeStateSync();
    assert.equal(getRealtimeSyncStatus(), "disabled");
  });
});
