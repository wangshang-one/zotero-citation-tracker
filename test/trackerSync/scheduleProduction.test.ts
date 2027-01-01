/**
 * The synchronization as the plugin runs it (`syncProduction.ts`): on the user's
 * preferences, session and Realtime connection, against the real server functions. Made
 * up are Supabase's sign-in and its Realtime service, which cannot run here.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import {
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../../src/modules/openAlexCredentialStore";
import { fixtureExchange } from "../logins";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";
import {
  configureAndSignInHostedSync,
  getHostedSyncSessionState,
  hostedAccountIsConfigured,
  hostedRealtimeConnection,
  signOutHostedSync,
} from "../../src/modules/supabaseRuntime";
import { SupabaseSyncClient } from "../../src/modules/supabaseSyncClient";
import { SupabaseSyncError } from "../../src/modules/supabaseSyncTypes";
import type { TrackerStore } from "../../src/modules/trackerStore/contract";
import { readDeviceId } from "../../src/modules/trackerStore/deviceMarker";
import {
  productionRuntimeEnvironment,
  stopTrackerRuntime,
  trackerRuntime,
  trackerSync,
} from "../../src/modules/trackerStore/runtime";
import type { TrackerSync } from "../../src/modules/trackerStore/scheduleContract";
import type { SyncMemory } from "../../src/modules/trackerStore/syncContract";
import { RealtimeServer } from "../realtimeServer";
import { Clock } from "../testClock";
import {
  citingWork,
  cleanupRuntime,
  emptyFixture,
  fakeItem,
  fakeLibrary,
  type Fixture,
  running,
} from "../trackerStore/fixtures";
import { PAPER_A } from "../trackerStoreFixtures";
import { checked, DAY, doi, paper, seed } from "./checksFixtures";
import { Account, cleanUpSync, foreign } from "./fixtures";
import { arrived, MINUTES, own, SECOND } from "./scheduleFixtures";

const PROJECT = "https://project.test";
const prefs: Record<string, string> = {
  supabaseProjectUrl: PROJECT,
  supabasePublishableKey: "sb_publishable_for_the_tests_only",
  supabaseEmail: "user@example.com",
  syncMode: "manual",
  trackerSyncMemory: "",
};
const OTHER = "other@example.com";
const nameOf = (key: string) => `${config.prefsPrefix}.${key}`;
const set = (key: string, value: string) =>
  Zotero.Prefs.set(nameOf(key), value, true);
const get = (key: string) =>
  Zotero.Prefs.get(nameOf(key), true) as string | undefined;

const { refreshSession, signInWithPassword } = SupabaseSyncClient.prototype;
const { load, save, remove, exchange } =
  ZoteroSupabaseRefreshTokenStore.prototype;
const { request } = Zotero.HTTP;
const { sync: port } = (
  JSON.parse(Services.env.get("SYNC_TEST_SERVICES") || "{}") as {
    hosts: Record<string, number>;
  }
).hosts;

describe("C11 the synchronization as the plugin runs it", function () {
  this.timeout(120_000);

  const previous = new Map<string, string | undefined>();
  let account: Account;
  let other: Account;
  let f: Fixture;
  let store: TrackerStore;
  let clock: Clock;
  let server: RealtimeServer;
  /** The names of the functions that were asked. */
  let requests: string[];
  /** The computers that the pushes named. */
  let devices: Set<string>;
  /** How often the saved session was used, and what that ends in. */
  let restored: number;
  let failure: Error | undefined;
  let saved: string | null;

  beforeEach(async function () {
    account = await Account.create();
    other = await Account.create();
    for (const [key, value] of Object.entries(prefs)) {
      previous.set(key, get(key));
      set(key, value);
    }
    [requests, restored, failure, saved] = [[], 0, undefined, "saved"];
    devices = new Set();
    const session = async (user: Account) => ({
      accessToken: await user.token(),
      refreshToken: "refresh",
      userId: user.id,
      expiresAt: 9_000_000_000,
    });
    SupabaseSyncClient.prototype.refreshSession = async () => {
      restored++;
      if (failure) throw failure;
      return session(account);
    };
    SupabaseSyncClient.prototype.signInWithPassword = async (email) =>
      session(email === OTHER ? other : account);
    Object.assign(ZoteroSupabaseRefreshTokenStore.prototype, {
      exchange: fixtureExchange,
      load: async () => saved,
      // Without it a second refresh finds another token and ends the session.
      save: async (_: string, __: string, token: string) => {
        saved = token;
      },
      remove: async () => {},
    });
    await signOutHostedSync();

    clock = new Clock();
    let underWay = 0;
    clock.busy.push(
      () => underWay > 0,
      () => !!(trackerRuntime() as { busy?(): unknown } | undefined)?.busy?.(),
    );
    Zotero.HTTP.request = (async (
      ...[method, url, options]: Parameters<typeof request>
    ) => {
      const address = String(url);
      if (address.startsWith(PROJECT)) {
        requests.push(address.split("_").at(-1)!);
        const { p_device: device } = JSON.parse(String(options?.body ?? "{}"));
        if (device) devices.add(device);
      }
      underWay++;
      try {
        return await request.call(
          Zotero.HTTP,
          method,
          address.replace(`${PROJECT}/rest/v1`, `http://127.0.0.1:${port}`),
          options,
        );
      } finally {
        underWay--;
      }
    }) as typeof request;
    clock.install(100);
    server = new RealtimeServer(clock);
    f = await emptyFixture();
    f.environment.onStoreOpened = (opened) => (store = opened);
    // The plugin's own wire; its store is not touched.
    const { environment, dispose } = productionRuntimeEnvironment();
    f.environment.synchronize = environment.synchronize;
    dispose();
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
      await clock.settle();
    } finally {
      clock.restore();
      server.remove();
      Zotero.HTTP.request = request;
      await signOutHostedSync();
      Object.assign(SupabaseSyncClient.prototype, {
        refreshSession,
        signInWithPassword,
      });
      Object.assign(ZoteroSupabaseRefreshTokenStore.prototype, {
        exchange,
        load,
        save,
        remove,
      });
      for (const [key, value] of previous)
        if (value === undefined) Zotero.Prefs.clear(nameOf(key), true);
        else set(key, value);
      await cleanUpSync();
    }
  });

  /** Somebody signs in on the settings page. */
  const signIn = async (email: string) => {
    const { supabasePublishableKey: key } = prefs;
    await configureAndSignInHostedSync(PROJECT, key, email, "password");
    await clock.settle();
  };

  /** Zotero starts. */
  const start = async (): Promise<TrackerSync> => {
    await running(f);
    const tracker = trackerSync();
    if (!tracker) throw new Error("The runtime has no synchronization");
    return tracker;
  };

  /** A store that is linked, on "automatic", in a Zotero that starts. */
  const startLinked = async (): Promise<TrackerSync> => {
    const first = await start();
    await first.restoreSession();
    await first.sync.link();
    assert.isNull(first.sync.status.problem);
    await stopTrackerRuntime();
    assert.isUndefined(trackerSync());
    await signOutHostedSync();
    [requests, restored] = [[], 0];
    set("syncMode", "automatic");
    return start();
  };

  const monitor = (n: number) =>
    trackerRuntime()!.write({ papers: [{ path: own(n), monitored: true }] });
  const holds = async (n: number) =>
    !!(await store.paper(foreign(n).papers![0].path));

  // Faults: a new user who cannot link, because nobody restores the session on
  // manual; one whose session is used, or whose store is sent, before the user asked;
  // a computer that the server cannot tell from the others.
  it("restores the saved session before the first link, and sends nothing for it", async function () {
    assert.isTrue(hostedAccountIsConfigured());
    const tracker = await start();
    await monitor(1);
    await clock.pass(60 * MINUTES);
    assert.equal(restored, 0, "nobody has asked");
    await tracker.restoreSession();
    assert.equal(getHostedSyncSessionState(), "signed-in");
    assert.isEmpty(requests);
    assert.deepEqual(await arrived(account), []);

    await tracker.sync.link();
    assert.deepEqual(await arrived(account), [own(1)]);
    assert.isEmpty(server.sockets, "manual: no notices");
    assert.deepEqual([...devices], [await readDeviceId(f.files)]);

    set("supabaseEmail", "");
    assert.isFalse(hostedAccountIsConfigured());
  });

  // Fault: without a saved session an error in place of "nobody is signed in".
  it("stays signed out without a saved session", async function () {
    saved = null;
    const tracker = await start();
    await tracker.restoreSession();
    assert.equal(getHostedSyncSessionState(), "signed-out");
    await tracker.sync.link().then(
      () => assert.fail("Nobody can be linked"),
      () => {},
    );
    assert.equal(tracker.sync.status.problem, "signed-out");
    assert.isEmpty(requests);
  });

  // Faults: any wire that is not connected: the time after the start, the table and
  // event of the notices, the revision of a message, the signal of a write, the
  // switch in the settings, the sign-out, the end.
  it("subscribes on the next sync after the socket owner closes with no other window", async function () {
    const tracker = await startLinked();
    const { getMainWindow } = Zotero;
    const main = Zotero.getMainWindow();
    // A disposable event target borrows the fixture socket without unloading the runner.
    const owner = main.document.createDocumentFragment();
    Object.assign(owner, {
      WebSocket: (main as unknown as typeof globalThis).WebSocket,
    });
    try {
      Zotero.getMainWindow = (() => owner) as unknown as typeof getMainWindow;
      await clock.pass(10 * SECOND);
      const first = server.last;
      assert.lengthOf(first.joined, 1);
      Zotero.getMainWindow = (() => null) as unknown as typeof getMainWindow;
      owner.dispatchEvent(new main.Event("unload"));
      await clock.pass(30 * SECOND);
      assert.equal(first.readyState, 3);
      assert.lengthOf(server.sockets, 1);
      Zotero.getMainWindow = getMainWindow;
      await account.push(foreign(1));
      await tracker.schedule.syncNow();
      await clock.settle();
      assert.isTrue(await holds(1));
      assert.notStrictEqual(server.last, first);
      assert.lengthOf(server.last.joined, 1);
      const { revision } = await account.push(foreign(2));
      server.last.change(
        { revision: String(revision), user_id: account.id },
        { revision: "int8", user_id: "uuid" },
      );
      await clock.settle();
      assert.isTrue(await holds(2), "the new subscription receives changes");
    } finally {
      Zotero.getMainWindow = getMainWindow;
    }
  });

  it("runs by itself, by its notices, by the user's writes and by the settings", async function () {
    await startLinked();
    await account.push(foreign(1));
    await clock.pass(10 * SECOND - 1);
    assert.equal(restored, 0, "no session before the first cycle");
    await clock.pass(1);
    assert.isTrue(await holds(1), "after 10 s");
    assert.deepEqual(
      server.last.joined.map(({ changes }) => changes),
      [
        [
          {
            event: "UPDATE",
            schema: "public",
            table: "zotero_craft_sync_accounts",
          },
        ],
      ],
    );

    const { revision } = await account.push(foreign(2));
    // Made up: the message of Supabase's Realtime for the row of the account.
    const row = { revision: String(revision), user_id: account.id };
    const types = { revision: "int8", user_id: "uuid" };
    server.last.change(row, types);
    await clock.settle();
    assert.isTrue(await holds(2), "at the notice");
    requests = [];
    server.last.change(row, types);
    await clock.settle();
    assert.isEmpty(requests, "a notice without news");

    await monitor(1);
    await clock.pass(300);
    assert.include(await arrived(account), own(1), "a click");

    set("syncMode", "manual");
    await clock.settle();
    assert.equal(server.last.readyState, 3, "manual: the notices end");
    requests = [];
    await account.push(foreign(3));
    await monitor(2);
    await clock.pass(60 * MINUTES);
    assert.isEmpty(requests, "manual");
    set("syncMode", "automatic");
    await clock.settle();
    assert.isTrue(await holds(3), "automatic again");
    assert.include(await arrived(account), own(2));
    assert.equal(server.last.readyState, 1);

    saved = null;
    await signOutHostedSync();
    await clock.settle();
    assert.equal(server.last.readyState, 3, "signed out: the notices end");
    requests = [];
    await monitor(3);
    await clock.pass(60 * MINUTES);
    assert.isEmpty(requests, "signed out");

    // The session has already established that no token remains. Only a
    // new sign-in can supply credentials after an explicit sign-out.
    await signIn(prefs.supabaseEmail);
    assert.include(await arrived(account), own(3), "signed in again");

    await stopTrackerRuntime();
    [requests, restored] = [[], 0];
    await clock.pass(60 * MINUTES);
    assert.isEmpty(requests, "stopped");
    assert.equal(restored, 0);
    assert.isTrue(server.sockets.every(({ readyState }) => readyState === 3));
  });

  // Faults: a change of the linked user sent as the user who is signed in now, or
  // dropped; one that stays when the first user is back.
  it("sends nothing for another user who signs in, and keeps the change", async function () {
    await startLinked();
    await clock.pass(10 * SECOND);
    await monitor(1);
    const waiting = await store.outbox(1000);
    assert.lengthOf(waiting, 1);
    requests = [];
    const before = await other.digest();

    const first = server.last;
    await signIn(OTHER);
    assert.equal(first.readyState, 3);
    const replacement = server.last;
    assert.notEqual(replacement, first);
    assert.deepEqual(
      replacement.joined.map(({ accessToken }) => accessToken),
      [(await hostedRealtimeConnection()).accessToken],
    );
    await clock.pass(60 * MINUTES);
    assert.equal(trackerSync()!.sync.status.problem, "other-account");
    assert.isEmpty(requests);
    assert.deepEqual(await other.digest(), before);
    assert.deepEqual(await store.outbox(1000), waiting);

    const otherChannel = server.last;
    await signIn(prefs.supabaseEmail);
    assert.equal(otherChannel.readyState, 3);
    assert.notEqual(server.last, otherChannel);
    assert.deepEqual(
      server.last.joined.map(({ accessToken }) => accessToken),
      [(await hostedRealtimeConnection()).accessToken],
    );
    assert.deepEqual(await arrived(account), [own(1)]);
    assert.isEmpty(await store.outbox(1000));
  });

  // Fault: a computer that starts without a connection tells its user to sign in, or
  // the other way round; a session that cannot be restored ends the retries.
  for (const [kind, problem, status] of [
    ["network", "offline", undefined],
    ["authentication", "signed-out", 400],
  ] as const)
    it(`tells "${problem}" when the session cannot be restored, and goes on`, async function () {
      const tracker = await startLinked();
      failure = new SupabaseSyncError(kind, "No session", status);
      await clock.pass(10 * SECOND);
      assert.equal(tracker.sync.status.problem, problem);
      failure = undefined;
      if (kind === "authentication") {
        const attempts = restored;
        await clock.pass(5 * SECOND);
        assert.equal(restored, attempts, "the rejected token stays spent");
        await signIn(prefs.supabaseEmail);
      }
      await monitor(1);
      await clock.pass(5 * SECOND);
      assert.isNull(tracker.sync.status.problem);
      assert.deepEqual(await arrived(account), [own(1)]);
    });

  /** Zotero with two papers that are due, both monitored by the account, and an OpenAlex
   * that answers. `run` gets the works it was asked for. Half of the 10 minutes is
   * drawn. */
  const withChecks = async (run: (asked: string[]) => Promise<void>) => {
    const { random } = Math;
    const wrapped = Zotero.HTTP.request;
    await account.push(checked(0, 2, () => clock.now() - 2 * DAY));
    const library = fakeLibrary();
    try {
      Math.random = () => 0.5;
      for (const [key, value] of Object.entries(prefs))
        library.prefs.set(nameOf(key), value);
      library.prefs.set(nameOf("checkMode"), "automatic");
      library.prefs.set(nameOf("autoCheckIntervalHours"), 24);
      for (const n of [0, 1]) {
        const key = paper(n).split("/").at(-1)!;
        const item = { libraryID: 1, key, title: "P", doi: doi(n) };
        library.items.push(Object.assign(fakeItem(item), { id: 1000 + n }));
      }
      const asked: string[] = [];
      Zotero.HTTP.request = (async (...values: Parameters<typeof wrapped>) => {
        const url = decodeURIComponent(String(values[1]));
        if (!url.startsWith("https://api.openalex.org/"))
          return wrapped.apply(Zotero.HTTP, values);
        asked.push(url.match(/cites:(W\d+)/)![1]);
        return {
          response: {
            meta: { count: 1, next_cursor: null },
            results: [citingWork("W1")],
          },
        } as XMLHttpRequest;
      }) as typeof wrapped;
      await initializeOpenAlexCredential(
        {
          load: async () => "test-only",
          save: async () => {},
          remove: async () => {},
        },
        "",
      );
      clearOpenAlexRequestAdmission();
      await run(asked);
    } finally {
      Math.random = random;
      const stopping = stopAutomaticCitationChecks();
      await clock.pass(1 * SECOND);
      await stopping;
      clearOpenAlexCredentialCache();
      clearOpenAlexRequestAdmission();
      library.restore();
      Zotero.HTTP.request = wrapped;
    }
  };

  // Faults: checks that know nothing of the other computers, because nobody gives them
  // the schedule; a time that is not drawn.
  it("lets the checks wait for the drawn time and for the pull", async function () {
    await withChecks(async (asked) => {
      await startLinked();
      invalidateEffectiveMonitoringIndex();
      startAutomaticCitationChecks();
      await clock.pass(4 * MINUTES);
      // Another computer checks one of the two; no notice tells of it.
      await account.push(checked(0, 1, () => clock.now()));
      assert.isEmpty(asked, "the drawn time has not gone by");
      await clock.pass(2 * MINUTES);
      assert.deepEqual(asked, [seed(1)]);
    });
  });

  // Fault: checks that wait for other computers of which nothing comes by itself.
  it("does not let the checks wait for the drawn time on manual", async function () {
    await withChecks(async (asked) => {
      const tracker = await start();
      await tracker.restoreSession();
      await tracker.sync.link();
      assert.isTrue(tracker.sync.status.linked);
      invalidateEffectiveMonitoringIndex();
      startAutomaticCitationChecks();
      await clock.pass(1 * MINUTES, () => asked.length >= 2);
      assert.sameMembers(asked, [seed(0), seed(1)]);
    });
  });

  // Faults: a damaged preference that stops the synchronization; a memory that is not
  // kept, so that a refused paper is sent at every start.
  it("keeps what the client remembers, and starts anew when it is damaged", async function () {
    await startLinked();
    const kept = JSON.parse(get("trackerSyncMemory")!) as SyncMemory;
    assert.deepEqual(kept.account, account.linked);
    await stopTrackerRuntime();

    const memory: SyncMemory = { ...kept, conflicts: [PAPER_A] };
    set("trackerSyncMemory", JSON.stringify(memory));
    let tracker = await start();
    await clock.pass(10 * SECOND);
    assert.deepEqual(tracker.sync.status.conflicts, [PAPER_A]);
    await stopTrackerRuntime();

    const damaged = ["{", "[]", "7", '{"account":null}'];
    for (const [n, value] of damaged.entries()) {
      set("trackerSyncMemory", value);
      tracker = await start();
      await account.push(foreign(n));
      await clock.pass(10 * SECOND);
      assert.isNull(tracker.sync.status.problem, value);
      assert.isTrue(await holds(n), value);
      assert.isEmpty(tracker.sync.status.conflicts);
      await stopTrackerRuntime();
    }
  });
});
