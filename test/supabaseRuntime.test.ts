import {
  setOpenAlexApiKey,
  getOpenAlexApiKey,
  clearOpenAlexCredentialCache,
} from "../src/modules/openAlexCredentialStore";
import { assert } from "chai";
import {
  configureAndSignInHostedSync,
  hostedRealtimeConnection,
  hostedSyncUser,
  signOutHostedSync,
  stopHostedSyncSessionRuntime,
} from "../src/modules/supabaseRuntime";
import { gate, fixtureExchange } from "./logins";
import { SavedLoginError } from "../src/modules/loginStore";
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
  exchange: tokenPrototype.exchange,
  load: tokenPrototype.load,
  save: tokenPrototype.save,
  remove: tokenPrototype.remove,
};

describe("hosted runtime identity boundaries", function () {
  let previous: typeof config;
  let tokens: Map<string, string>;
  const signIn = (email = config.supabaseEmail) =>
    configureAndSignInHostedSync(
      config.supabaseProjectUrl,
      config.supabasePublishableKey,
      email,
      "fixture-password",
    );

  beforeEach(async function () {
    previous = Object.fromEntries(
      keys.map((key) => [key, getPref(key)]),
    ) as typeof config;
    tokens = new Map();
    authPrototype.signInWithPassword = async () => ({ ...session });
    authPrototype.refreshSession = async () => ({ ...session });
    tokenPrototype.exchange = fixtureExchange;
    tokenPrototype.load = async (project, email) =>
      tokens.get(`${project}|${email}`) ?? null;
    tokenPrototype.save = async (project, email, token) => {
      tokens.set(`${project}|${email}`, token);
    };
    tokenPrototype.remove = async (project, email) => {
      tokens.delete(`${project}|${email}`);
    };
    for (const key of keys) setPref(key, config[key]);
    await signOutHostedSync();
  });

  afterEach(async function () {
    await signOutHostedSync();
    authPrototype.signInWithPassword = originals.signIn;
    authPrototype.refreshSession = originals.refresh;
    tokenPrototype.exchange = originals.exchange;
    tokenPrototype.load = originals.load;
    tokenPrototype.save = originals.save;
    tokenPrototype.remove = originals.remove;
    for (const key of keys) setPref(key, previous[key]);
  });

  it("signs out the configured account before its first restore and reports a failed removal", async function () {
    await stopHostedSyncSessionRuntime();
    const key = config.supabaseProjectUrl + "|" + config.supabaseEmail;
    tokens.set(key, "fixture-token");
    const remove = tokenPrototype.remove;
    tokenPrototype.remove = async () => {
      throw new Error("profile locked");
    };
    try {
      assert.instanceOf(
        await signOutHostedSync().catch((e: unknown) => e),
        Error,
      );
      assert.equal(tokens.get(key), "fixture-token");
    } finally {
      tokenPrototype.remove = remove;
    }
    await signOutHostedSync();
    assert.isEmpty(tokens);
  });

  const savedA = () => config.supabaseProjectUrl + "|" + config.supabaseEmail;
  for (const phase of ["before restore", "during restore"]) {
    it(`replaces A's saved login with B's ${phase}`, async function () {
      await stopHostedSyncSessionRuntime();
      tokens.set(savedA(), "saved-A");
      const server = gate();
      const email = "second@example.com";
      const second = {
        ...session,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        refreshToken: "saved-B",
      };
      authPrototype.signInWithPassword = async () => ({ ...second });
      authPrototype.refreshSession = async () => {
        await server.hold();
        return { ...session, refreshToken: "rotated-A" };
      };
      const restore =
        phase === "during restore"
          ? hostedRealtimeConnection().catch(() => null)
          : undefined;
      try {
        if (restore) await server.entered;
        const signingIn = configureAndSignInHostedSync(
          config.supabaseProjectUrl,
          config.supabasePublishableKey,
          email,
          "fixture-password",
        );
        // Let the replacement take its turn in the session queue.
        await Promise.resolve();
        server.release();
        await signingIn;
        if (restore) assert.isNull(await restore);
        assert.deepEqual(hostedSyncUser(), { id: second.userId, email });
        assert.deepEqual(
          [...tokens],
          [[config.supabaseProjectUrl + "|" + email, second.refreshToken]],
        );
      } finally {
        server.release();
        await restore;
      }
    });
  }

  it("can sign in again as A after the rotated token could not be saved", async function () {
    await signIn();
    tokenPrototype.exchange = async function (
      ...args: Parameters<typeof fixtureExchange>
    ) {
      if (args[3] !== null) throw new Error("cannot save rotation");
      return fixtureExchange.apply(this, args);
    };
    authPrototype.refreshSession = async () => ({
      ...session,
      refreshToken: "rotated-A",
    });
    assert.instanceOf(
      await hostedRealtimeConnection(true).catch((e: unknown) => e),
      Error,
    );
    assert.isNull(hostedSyncUser());
    tokenPrototype.exchange = fixtureExchange;
    authPrototype.signInWithPassword = async () => ({
      ...session,
      refreshToken: "new-A",
    });
    await signIn();
    assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
    assert.equal(tokens.get(savedA()), "new-A");
  });

  const emailB = "second@example.com";
  const savedB = () => config.supabaseProjectUrl + "|" + emailB;
  for (const [reason, writing] of [
    ["failed", true],
    ["left", false],
    // The search itself failed: what is saved is not known, so nobody replaces it.
    ["failed", false],
  ] as const) {
    for (const same of [true, false])
      it(`after removal reports ${reason}, writing: ${writing}, a sign-in for ${same ? "A" : "B"}`, async function () {
        const goesOn = same && (writing || reason === "left");
        const email = same ? config.supabaseEmail : emailB;
        const error = new SavedLoginError(reason, writing);
        await signIn();
        tokens.set(savedB(), "saved-B");
        const remove = tokenPrototype.remove;
        const asked: string[] = [];
        const removals: string[] = [];
        tokenPrototype.remove = async (url, email) => {
          removals.push(url + "|" + email);
          if (error.reason === "left") await remove(url, email);
          throw error;
        };
        authPrototype.signInWithPassword = async (email) => {
          asked.push(email);
          return { ...session, refreshToken: "replacement" };
        };
        try {
          const result = await signIn(email).catch((e: unknown) => e);
          assert.include(removals, savedA());
          assert.notInclude(removals, savedB());
          if (goesOn) {
            assert.isUndefined(result);
            assert.deepEqual(asked, [config.supabaseEmail]);
            assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
            assert.equal(tokens.get(savedA()), "replacement");
          } else {
            assert.instanceOf(result, Error);
            assert.isEmpty(asked, "the server is not asked");
            assert.isNull(hostedSyncUser());
            assert.equal(
              tokens.get(savedA()),
              error.reason === "left" ? undefined : session.refreshToken,
            );
          }
          assert.equal(tokens.get(savedB()), "saved-B");
        } finally {
          tokenPrototype.remove = remove;
        }
      });
  }

  for (const restoring of [true, false])
    it(
      restoring
        ? "drains A's restore after B's password is refused"
        : "drains A's ordinary refresh after B replaces A",
      async function () {
        if (restoring) {
          await stopHostedSyncSessionRuntime();
          tokens.set(savedA(), "saved-A");
        } else await signIn();
        tokens.set(savedB(), "saved-B");
        const server = gate();
        const events: string[] = [];
        const { load, save, remove, exchange } = tokenPrototype;
        tokenPrototype.load = async (...args) => {
          if (events.includes("stopped")) events.push("late read");
          return load(...args);
        };
        tokenPrototype.save = async (...args) => {
          if (events.includes("reply") || events.includes("stopped"))
            events.push("late save");
          return save(...args);
        };
        tokenPrototype.remove = async (...args) => {
          if (events.includes("stopped")) events.push("late removal");
          return remove(...args);
        };
        tokenPrototype.exchange = async function (
          ...args: Parameters<typeof exchange>
        ) {
          if (args[3] !== null || events.includes("stopped"))
            events.push("exchange");
          return exchange.apply(this, args);
        };
        authPrototype.refreshSession = async () => {
          await server.hold();
          events.push("reply");
          return { ...session, refreshToken: "late-A" };
        };
        const refusal = new Error("password refused");
        authPrototype.signInWithPassword = async (email) => {
          events.push(email);
          if (restoring) throw refusal;
          return {
            ...session,
            userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            refreshToken: "new-B",
          };
        };
        const pending = hostedRealtimeConnection(!restoring).catch(
          (e: unknown) => {
            events.push("discarded");
            return e;
          },
        );
        try {
          await server.entered;
          const result = await signIn(emailB).catch((e: unknown) => e);
          if (restoring) assert.instanceOf(result, Error);
          else assert.isUndefined(result);
          if (restoring) assert.isNull(hostedSyncUser());
          else assert.equal(hostedSyncUser()?.email, emailB);
          const expected = [[savedB(), restoring ? "saved-B" : "new-B"]];
          assert.deepEqual([...tokens], expected);
          const stopped = stopHostedSyncSessionRuntime().then(() =>
            events.push("stopped"),
          );
          await Zotero.Promise.delay(35);
          assert.notInclude(events, "stopped");
          server.release();
          await stopped;
          assert.instanceOf(await pending, Error);
          assert.deepEqual(events, [emailB, "reply", "discarded", "stopped"]);
          assert.deepEqual([...tokens], expected);
          assert.isNull(hostedSyncUser());
        } finally {
          server.release();
          await pending;
        }
      },
    );

  it("shutdown drains a first save accepted while no hosted session exists", async function () {
    const lock = gate();
    let done = false;
    const saving = setOpenAlexApiKey("shut-down-fixture", {
      load: async () => null,
      save: () => lock.hold(),
      remove: async () => {},
    });
    try {
      await lock.entered;
      const stopped = stopHostedSyncSessionRuntime().then(() => {
        done = true;
      });
      await Zotero.Promise.delay(35);
      assert.isFalse(done);
      lock.release();
      await stopped;
      assert.equal(getOpenAlexApiKey(), "shut-down-fixture");
    } finally {
      lock.release();
      await saving;
      clearOpenAlexCredentialCache();
    }
  });

  it("shutdown waits for the rotating request and the credential write before the next restore", async function () {
    const server = gate(),
      write = gate();
    const inputs: string[] = [];
    const save = tokenPrototype.save;
    authPrototype.refreshSession = async (token) => {
      inputs.push(token);
      await server.hold();
      return { ...session, refreshToken: token + "-new" };
    };
    try {
      await signIn();
      tokenPrototype.save = async (...args) => {
        await write.hold();
        await save(...args);
      };
      const pending = hostedRealtimeConnection(true).catch(() => null);
      await server.entered;
      let done = false;
      const stopping = stopHostedSyncSessionRuntime().then(() => {
        done = true;
      });
      await Zotero.Promise.delay(40);
      assert.isFalse(done);
      server.release();
      await write.entered;
      assert.isFalse(done);
      write.release();
      await stopping;
      await pending;
      assert.isNull(hostedSyncUser());
      assert.deepEqual([...tokens.values()], [session.refreshToken + "-new"]);
      await hostedRealtimeConnection();
      assert.deepEqual(inputs, [
        session.refreshToken,
        session.refreshToken + "-new",
      ]);
    } finally {
      server.release();
      write.release();
      tokenPrototype.save = save;
      await stopHostedSyncSessionRuntime();
    }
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
