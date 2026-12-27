import { assert } from "chai";
import {
  configureAndSignInHostedSync,
  hostedRealtimeConnection,
  hostedSyncUser,
  signOutHostedSync,
  stopHostedSyncSessionRuntime,
} from "../src/modules/supabaseRuntime";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import { SupabaseSyncClient } from "../src/modules/supabaseSyncClient";
import { SyncOperationCancelledError } from "../src/modules/syncOperation";
import { getPref, setPref } from "../src/utils/prefs";

const config = {
  supabaseProjectUrl: "https://runtime-test.supabase.co",
  supabasePublishableKey: "sb_publishable_runtime_test_fixture",
  supabaseEmail: "fixture@example.com",
};
const keys = Object.keys(config) as (keyof typeof config)[];
const session = {
  accessToken: "fixture-access",
  refreshToken: "fixture-refresh",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  expiresAt: 9_000_000_000,
};

const authPrototype = SupabaseSyncClient.prototype;
const tokenPrototype = ZoteroSupabaseRefreshTokenStore.prototype;
const originals = {
  signIn: authPrototype.signInWithPassword,
  refresh: authPrototype.refreshSession,
  load: tokenPrototype.load,
  save: tokenPrototype.save,
  remove: tokenPrototype.remove,
};

describe("hosted runtime identity boundaries", function () {
  let previous: typeof config;
  let tokens: Map<string, string>;
  const signIn = () =>
    configureAndSignInHostedSync(
      config.supabaseProjectUrl,
      config.supabasePublishableKey,
      config.supabaseEmail,
      "fixture-password",
    );

  beforeEach(async function () {
    previous = Object.fromEntries(
      keys.map((key) => [key, getPref(key)]),
    ) as typeof config;
    tokens = new Map();
    authPrototype.signInWithPassword = async () => ({ ...session });
    authPrototype.refreshSession = async () => ({ ...session });
    tokenPrototype.load = async (project, email) =>
      tokens.get(`${project}|${email}`) ?? null;
    tokenPrototype.save = async (project, email, token) => {
      tokens.set(`${project}|${email}`, token);
    };
    tokenPrototype.remove = async (project, email) => {
      tokens.delete(`${project}|${email}`);
    };
    await signOutHostedSync();
    for (const key of keys) setPref(key, config[key]);
  });

  afterEach(async function () {
    await signOutHostedSync();
    authPrototype.signInWithPassword = originals.signIn;
    authPrototype.refreshSession = originals.refresh;
    tokenPrototype.load = originals.load;
    tokenPrototype.save = originals.save;
    tokenPrototype.remove = originals.remove;
    for (const key of keys) setPref(key, previous[key]);
  });

  it("rejects a captured configuration after preferences change", async function () {
    await signIn();
    const connecting = hostedRealtimeConnection();
    setPref("supabaseEmail", "replacement@example.com");
    assert.instanceOf(
      await connecting.catch((error: unknown) => error),
      SyncOperationCancelledError,
    );
  });

  // Fault: the user of one project, named with the e-mail or beside the project of another,
  // on the page that puts the data of this computer into an account for good.
  it("names who is signed in only while the preferences are those of the session", async function () {
    assert.isNull(hostedSyncUser());
    await signIn();
    const user = { id: session.userId, email: config.supabaseEmail };
    assert.deepEqual(hostedSyncUser(), user);
    for (const [key, other] of [
      ["supabaseProjectUrl", "https://another-project.supabase.co"],
      ["supabasePublishableKey", "sb_publishable_of_another_project"],
      ["supabaseEmail", "replacement@example.com"],
    ] as const) {
      setPref(key, other);
      assert.isNull(hostedSyncUser(), key);
      setPref(key, config[key]);
      assert.deepEqual(hostedSyncUser(), user, key);
    }
    await signOutHostedSync();
    assert.isNull(hostedSyncUser());
  });

  it("invalidates at sign-out request time, before credential removal finishes", async function () {
    await signIn();
    const connecting = hostedRealtimeConnection().catch(
      (error: unknown) => error,
    );
    let release!: () => void;
    tokenPrototype.remove = async () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const signingOut = signOutHostedSync();
    assert.isNull(hostedSyncUser());
    while (!release) await Promise.resolve();
    const rejected = await connecting;
    release();
    await signingOut;
    assert.instanceOf(rejected, SyncOperationCancelledError);
    tokenPrototype.remove = async () => {
      tokens.clear();
    };
  });

  for (const ending of ["sign-out", "shutdown"] as const) {
    it(`does not install a late sign-in after ${ending}`, async function () {
      let release!: () => void;
      authPrototype.signInWithPassword = () =>
        new Promise((resolve) => {
          release = () => resolve({ ...session });
        });
      const signingIn = signIn().catch((error: unknown) => error);
      while (!release) await Promise.resolve();
      const stopping =
        ending === "shutdown"
          ? stopHostedSyncSessionRuntime()
          : signOutHostedSync();
      release();
      assert.instanceOf(await signingIn, SyncOperationCancelledError);
      await stopping;
      assert.isNull(hostedSyncUser());
      assert.equal(tokens.size, 0);
      authPrototype.signInWithPassword = async () => ({ ...session });
      await signIn();
      assert.isNotNull(hostedSyncUser());
    });
  }

  it("does not return a connection from a late startup restore", async function () {
    tokens.set(`${config.supabaseProjectUrl}|${config.supabaseEmail}`, "saved");
    let release!: () => void;
    authPrototype.refreshSession = () =>
      new Promise((resolve) => {
        release = () => resolve({ ...session });
      });
    const connecting = hostedRealtimeConnection().catch(
      (error: unknown) => error,
    );
    while (!release) await Promise.resolve();
    const signingOut = signOutHostedSync();
    // Let sign-out clear the manager before delivering its pending refresh.
    await signingOut;
    release();
    assert.instanceOf(await connecting, Error);
    assert.isNull(hostedSyncUser());
    assert.equal(tokens.size, 0);
  });

  it("does not discard a requested sign-out when shutdown follows immediately", async function () {
    await signIn();
    const signingOut = signOutHostedSync();
    const stopping = stopHostedSyncSessionRuntime();
    await Promise.all([signingOut, stopping]);
    assert.isNull(hostedSyncUser());
    assert.equal(tokens.size, 0);
  });
});
