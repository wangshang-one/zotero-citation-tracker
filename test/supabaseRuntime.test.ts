import {
  setOpenAlexApiKey,
  getOpenAlexApiKey,
  clearOpenAlexCredentialCache,
} from "../src/modules/openAlexCredentialStore";
import { assert } from "chai";
import { createSyncSchedule } from "../src/modules/trackerStore/syncSchedule";
import {
  configureAndSignInHostedSync,
  getHostedSyncSessionState,
  hostedRealtimeConnection,
  hostedSyncUser,
  hostedSyncPreviousLoginLeft,
  restoreHostedSyncSession,
  subscribeHostedSyncSessionState,
  signOutHostedSync,
  stopHostedSyncSessionRuntime,
} from "../src/modules/supabaseRuntime";
import { gate, fixtureExchange } from "./logins";
import { SavedLoginError } from "../src/modules/loginStore";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import { config as plugin } from "../package.json";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
} from "../src/modules/supabaseSyncClient";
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
        await signingIn;
        server.release();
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

  const emailB = "second@example.com";
  const savedB = () => config.supabaseProjectUrl + "|" + emailB;

  for (const failure of ["password", "network", "save", "unclear"] as const) {
    it(`keeps A and its concurrent rotation when B's ${failure} fails`, async function () {
      await signIn();
      const attempt = gate();
      const save = tokenPrototype.save;
      const load = tokenPrototype.load;
      authPrototype.signInWithPassword = async () => {
        await attempt.hold();
        if (failure === "password" || failure === "network")
          throw new SupabaseSyncError(
            failure === "password" ? "authentication" : "network",
            "fixture refusal",
          );
        return { ...session, refreshToken: "new-B" };
      };
      tokenPrototype.save = async (project, email, token) => {
        if (email === emailB) throw new SavedLoginError("failed", true);
        await save(project, email, token);
      };
      tokenPrototype.load = async (project, email) => {
        if (email === emailB && failure === "unclear")
          throw new SavedLoginError("unreadable");
        return load(project, email);
      };
      authPrototype.refreshSession = async () => ({
        ...session,
        accessToken: "rotated-access",
        refreshToken: "rotated-A",
      });
      const signingIn = signIn(emailB).catch((error: unknown) => error);
      try {
        await attempt.entered;
        assert.equal(getHostedSyncSessionState(), "signed-in");
        assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
        assert.equal(
          (await hostedRealtimeConnection(true)).accessToken,
          "rotated-access",
        );
        attempt.release();
        assert.instanceOf(await signingIn, Error);
        assert.equal(getPref("supabaseEmail"), config.supabaseEmail);
        assert.equal(
          (await hostedRealtimeConnection()).accessToken,
          "rotated-access",
        );
        assert.deepEqual([...tokens], [[savedA(), "rotated-A"]]);
      } finally {
        attempt.release();
        await signingIn;
      }
    });
  }

  for (const sameAccount of [true, false]) {
    it(`reopens synchronization notices after replacing ${sameAccount ? "the same account" : "another account"}`, async function () {
      const notices: string[] = [];
      const cycles: string[] = [];
      const connections: Promise<void>[] = [];
      const restoreAttempts: Promise<unknown>[] = [];
      const stopListening = subscribeHostedSyncSessionState((state) => {
        if (state === "signed-out")
          restoreAttempts.push(
            restoreHostedSyncSession().catch((error: unknown) => error),
          );
      });
      const schedule = createSyncSchedule({
        sync: {
          status: {
            linked: true,
            running: false,
            problem: "other-account",
            differs: false,
            conflicts: [],
            pending: true,
            lastSuccess: null,
            ended: 1,
          },
          async syncNow() {
            cycles.push(hostedSyncUser()!.email);
          },
          async link() {},
          async unlink() {},
          subscribe: () => () => {},
          stop() {},
        },
        settings: {
          automatic: () => true,
          signedIn: () => getHostedSyncSessionState() === "signed-in",
          subscribe: subscribeHostedSyncSessionState,
        },
        changes: () => () => {},
        notices: () => {
          const email = hostedSyncUser()!.email;
          connections.push(
            hostedRealtimeConnection().then(({ accessToken }) => {
              notices.push(`opened ${email} with ${accessToken}`);
            }),
          );
          return { stop: () => notices.push(`closed ${email}`) };
        },
        timers: { set: () => null, clear: () => {} },
        now: () => 0,
      });
      try {
        await signIn();
        await Promise.all(connections);
        await Promise.all(restoreAttempts);
        restoreAttempts.length = 0;
        cycles.length = 0;
        const email = sameAccount ? config.supabaseEmail : emailB;
        authPrototype.signInWithPassword = async () => ({
          ...session,
          accessToken: "replacement-access",
          refreshToken: "replacement",
        });
        await signIn(email);
        await Promise.all(connections);
        assert.deepEqual(notices, [
          `opened ${config.supabaseEmail} with ${session.accessToken}`,
          `closed ${config.supabaseEmail}`,
          `opened ${email} with replacement-access`,
        ]);
        assert.deepEqual(cycles, [email]);
        assert.lengthOf(restoreAttempts, 1);
        assert.instanceOf(
          await restoreAttempts[0],
          SyncOperationCancelledError,
        );
      } finally {
        schedule.stop();
        stopListening();
        await Promise.allSettled([...connections, ...restoreAttempts]);
      }
    });
  }

  it("checks a locked change before asking the server", async function () {
    await signIn();
    const name = `${plugin.prefsPrefix}.supabaseEmail`;
    let asked = false;
    authPrototype.signInWithPassword = async () => {
      asked = true;
      return session;
    };
    const defaults = Services.prefs.getDefaultBranch("");
    const previousDefault = defaults.getStringPref(name);
    defaults.setStringPref(name, config.supabaseEmail);
    Services.prefs.lockPref(name);
    try {
      assert.instanceOf(
        await signIn(emailB).catch((error: unknown) => error),
        Error,
      );
      assert.isFalse(asked);
      assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
      assert.deepEqual([...tokens], [[savedA(), session.refreshToken]]);
      await signIn();
      assert.isTrue(asked, "a locked preference can keep its current value");
    } finally {
      Services.prefs.unlockPref(name);
      defaults.setStringPref(name, previousDefault);
    }
  });

  // Fault: B's session under A's address, and A's saved login removed.
  it("keeps A when its address is locked while B's login is being saved", async function () {
    await signIn();
    const name = `${plugin.prefsPrefix}.supabaseEmail`;
    const defaults = Services.prefs.getDefaultBranch("");
    const previousDefault = defaults.getStringPref(name);
    const save = tokenPrototype.save;
    tokenPrototype.save = async (...values) => {
      await save(...values);
      defaults.setStringPref(name, config.supabaseEmail);
      Services.prefs.lockPref(name);
    };
    authPrototype.signInWithPassword = async () => ({
      ...session,
      userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      refreshToken: "refresh-B",
    });
    try {
      assert.instanceOf(
        await signIn(emailB).catch((error: unknown) => error),
        Error,
      );
      assert.deepEqual(hostedSyncUser(), {
        id: session.userId,
        email: config.supabaseEmail,
      });
      assert.equal(tokens.get(savedA()), session.refreshToken);
    } finally {
      Services.prefs.unlockPref(name);
      defaults.setStringPref(name, previousDefault);
    }
  });

  it("never removes the login on a successful sign-in to the same account", async function () {
    await signIn();
    const remove = tokenPrototype.remove;
    const removed: string[] = [];
    tokenPrototype.remove = async (project, email) => {
      removed.push(email);
      await remove(project, email);
    };
    authPrototype.signInWithPassword = async () => ({
      ...session,
      refreshToken: "new-A",
    });
    await configureAndSignInHostedSync(
      config.supabaseProjectUrl + "/",
      config.supabasePublishableKey,
      " Fixture@Example.com ",
      "fixture-password",
    );
    assert.isEmpty(removed);
    assert.deepEqual([...tokens], [[savedA(), "new-A"]]);
  });

  it("removes the old project's login when the address stays the same", async function () {
    await signIn();
    const project = "https://other-test.supabase.co";
    await configureAndSignInHostedSync(
      project,
      config.supabasePublishableKey,
      config.supabaseEmail,
      "fixture-password",
    );
    assert.equal(getPref("supabaseProjectUrl"), project);
    assert.deepEqual(
      [...tokens],
      [[project + "|" + config.supabaseEmail, session.refreshToken]],
    );
  });

  for (const [reason, writing] of [
    ["failed", true],
    ["left", false],
    ["failed", false],
  ] as const) {
    it(`publishes B with a warning when removing A reports ${reason}, writing: ${writing}`, async function () {
      await signIn();
      const remove = tokenPrototype.remove;
      const removals: unknown[] = [];
      tokenPrototype.remove = async (url, email) => {
        removals.push([email, hostedSyncUser()?.email, tokens.get(savedB())]);
        if (reason === "left") await remove(url, email);
        throw new SavedLoginError(reason, writing);
      };
      authPrototype.signInWithPassword = async () => ({
        ...session,
        refreshToken: "replacement",
      });
      try {
        await signIn(emailB);
        assert.isTrue(hostedSyncPreviousLoginLeft());
        assert.deepEqual(removals, [
          [config.supabaseEmail, emailB, "replacement"],
        ]);
        assert.equal(hostedSyncUser()?.email, emailB);
        assert.equal(
          tokens.get(savedA()),
          reason === "left" ? undefined : session.refreshToken,
        );
      } finally {
        tokenPrototype.remove = remove;
      }
    });
  }

  it("accepts a reported write failure when the new sign-in is already saved", async function () {
    await signIn();
    const save = tokenPrototype.save;
    tokenPrototype.save = async (...args) => {
      await save(...args);
      throw new SavedLoginError("failed", true);
    };
    authPrototype.signInWithPassword = async () => ({
      ...session,
      refreshToken: "new-A",
    });
    await signIn();
    assert.equal(tokens.get(savedA()), "new-A");
    assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
  });

  it("checks storage before refreshing A after an unclear replacement write", async function () {
    await signIn();
    const save = tokenPrototype.save;
    const load = tokenPrototype.load;
    let hidden = false;
    tokenPrototype.save = async (...args) => {
      await save(...args);
      hidden = true;
      throw new SavedLoginError("failed", true);
    };
    tokenPrototype.load = async (...args) => {
      if (hidden) throw new SavedLoginError("unreadable");
      return load(...args);
    };
    authPrototype.signInWithPassword = async () => ({
      ...session,
      refreshToken: "new-A",
    });
    assert.instanceOf(
      await signIn().catch((error: unknown) => error),
      SavedLoginError,
    );
    assert.equal(
      (await hostedRealtimeConnection()).accessToken,
      session.accessToken,
    );
    hidden = false;
    const used: string[] = [];
    authPrototype.refreshSession = async (token) => {
      used.push(token);
      return session;
    };
    assert.instanceOf(
      await hostedRealtimeConnection(true).catch((error: unknown) => error),
      Error,
    );
    assert.isEmpty(used);
    assert.equal(tokens.get(savedA()), "new-A");
  });

  for (const pending of [false, true]) {
    it(`refreshes through an unclear verification ${pending ? "with an unsaved rotation" : "after an unclear password sign-in"}`, async function () {
      await signIn();
      const save = tokenPrototype.save;
      const load = tokenPrototype.load;
      const used: string[] = [];
      let reads = 0;
      const readsAtRequest: number[] = [];
      authPrototype.refreshSession = async (token) => {
        readsAtRequest.push(reads);
        used.push(token);
        return { ...session, refreshToken: "rotated-" + used.length };
      };
      tokenPrototype.save = async () => {
        throw new SavedLoginError("failed", true);
      };
      if (pending) await hostedRealtimeConnection(true);
      tokenPrototype.load = async () => {
        reads++;
        throw new SavedLoginError("unreadable");
      };
      authPrototype.signInWithPassword = async () => ({
        ...session,
        refreshToken: "replacement",
      });
      assert.instanceOf(
        await signIn().catch((error: unknown) => error),
        SavedLoginError,
      );
      reads = 0;
      await hostedRealtimeConnection(true);
      assert.equal(
        readsAtRequest.at(-1),
        1,
        "one preflight read when storage is unclear",
      );
      assert.deepEqual(
        used,
        pending ? [session.refreshToken, "rotated-1"] : [session.refreshToken],
      );
      assert.equal(hostedSyncUser()?.email, config.supabaseEmail);

      // Verification is still due. A certain mismatch ends the session before another request.
      tokenPrototype.load = load;
      tokenPrototype.save = save;
      tokens.set(savedA(), "unrelated");
      const requests = used.length;
      assert.instanceOf(
        await hostedRealtimeConnection(true).catch((error: unknown) => error),
        SupabaseSyncError,
      );
      assert.lengthOf(used, requests);
      assert.equal(tokens.get(savedA()), "unrelated");
    });
  }

  for (const otherAddress of [false, true]) {
    it(`does not verify A before refresh after an unclear sign-in to another ${otherAddress ? "address" : "origin"}`, async function () {
      await signIn();
      const save = tokenPrototype.save;
      const load = tokenPrototype.load;
      const project = otherAddress
        ? config.supabaseProjectUrl
        : "https://other-test.supabase.co";
      const email = otherAddress ? emailB : config.supabaseEmail;
      const candidate = project + "|" + email;
      const events: string[] = [];
      tokenPrototype.save = async (...args) => {
        if (args[0] + "|" + args[1] === candidate)
          throw new SavedLoginError("failed", true);
        return save(...args);
      };
      tokenPrototype.load = async (...args) => {
        if (args[0] + "|" + args[1] === candidate)
          throw new SavedLoginError("unreadable");
        events.push("compared A");
        return load(...args);
      };
      authPrototype.refreshSession = async () => {
        events.push("refreshed A");
        return { ...session, refreshToken: "rotated-A" };
      };
      const result = await configureAndSignInHostedSync(
        project,
        config.supabasePublishableKey,
        email,
        "fixture-password",
      ).catch((error: unknown) => error);
      assert.instanceOf(result, SavedLoginError);
      await hostedRealtimeConnection(true);
      assert.deepEqual(events, ["refreshed A", "compared A"]);
      assert.equal(tokens.get(savedA()), "rotated-A");
    });
  }

  for (const clearWithSignOut of [false, true]) {
    it(`keeps the cleanup warning in the runtime until ${clearWithSignOut ? "Sign Out" : "the next clean sign-in"}`, async function () {
      await signIn();
      const remove = tokenPrototype.remove;
      tokenPrototype.remove = async (project, email) => {
        if (email === config.supabaseEmail)
          throw new SavedLoginError("failed", true);
        await remove(project, email);
      };
      await signIn(emailB);
      assert.isTrue(hostedSyncPreviousLoginLeft());
      tokenPrototype.remove = remove;
      if (clearWithSignOut) await signOutHostedSync();
      else await signIn(emailB);
      assert.isFalse(hostedSyncPreviousLoginLeft());
    });
  }

  it("keeps an unsaved rotation usable until another sign-in for A succeeds", async function () {
    await signIn();
    const save = tokenPrototype.save;
    tokenPrototype.save = async () => {
      throw new SavedLoginError("failed", true);
    };
    authPrototype.refreshSession = async () => ({
      ...session,
      accessToken: "rotated-access",
      refreshToken: "rotated-A",
    });
    assert.equal(
      (await hostedRealtimeConnection(true)).accessToken,
      "rotated-access",
    );
    tokenPrototype.save = save;
    const server = gate();
    authPrototype.signInWithPassword = async () => {
      await server.hold();
      return { ...session, accessToken: "new-access", refreshToken: "new-A" };
    };
    const signingIn = signIn();
    try {
      await server.entered;
      assert.equal(
        (await hostedRealtimeConnection()).accessToken,
        "rotated-access",
      );
      assert.deepEqual([...tokens], [[savedA(), session.refreshToken]]);
    } finally {
      server.release();
      await signingIn;
    }
    assert.equal((await hostedRealtimeConnection()).accessToken, "new-access");
    assert.deepEqual([...tokens], [[savedA(), "new-A"]]);
  });

  it("lets the later sign-in finish while the earlier server reply is held", async function () {
    await signIn();
    const earlier = gate();
    const later = gate();
    authPrototype.signInWithPassword = async (email) => {
      await (email === emailB ? earlier : later).hold();
      return { ...session, refreshToken: email };
    };
    const first = signIn(emailB).catch((error: unknown) => error);
    let second: Promise<unknown> | undefined;
    try {
      await earlier.entered;
      second = signIn().catch((error: unknown) => error);
      await later.entered;
      later.release();
      assert.isUndefined(await second);
      earlier.release();
      assert.instanceOf(await first, SyncOperationCancelledError);
      assert.deepEqual([...tokens], [[savedA(), config.supabaseEmail]]);
    } finally {
      earlier.release();
      later.release();
      await Promise.all([first, second]);
    }
  });

  it("signs out both the current account and a replacement whose save was in progress", async function () {
    await signIn();
    const writing = gate();
    const save = tokenPrototype.save;
    tokenPrototype.save = async (...args) => {
      if (args[1] === emailB) await writing.hold();
      await save(...args);
    };
    const signingIn = signIn(emailB).catch((error: unknown) => error);
    try {
      await writing.entered;
      assert.equal(hostedSyncUser()?.email, config.supabaseEmail);
      const signingOut = signOutHostedSync();
      assert.isNull(hostedSyncUser());
      writing.release();
      await signingOut;
      assert.instanceOf(await signingIn, SyncOperationCancelledError);
      assert.equal(getPref("supabaseEmail"), config.supabaseEmail);
      assert.isEmpty(tokens);
    } finally {
      writing.release();
      await signingIn;
    }
  });

  it("saves an unsaved rotation at stop before the next restore", async function () {
    await signIn();
    const save = tokenPrototype.save;
    tokenPrototype.save = async () => {
      throw new SavedLoginError("failed", true);
    };
    const used: string[] = [];
    authPrototype.refreshSession = async (token) => {
      used.push(token);
      return { ...session, refreshToken: token + "-next" };
    };
    assert.equal(
      (await hostedRealtimeConnection(true)).accessToken,
      session.accessToken,
    );
    assert.equal(tokens.get(savedA()), session.refreshToken);
    tokenPrototype.save = save;
    await stopHostedSyncSessionRuntime();
    assert.equal(tokens.get(savedA()), session.refreshToken + "-next");
    await hostedRealtimeConnection();
    assert.deepEqual(used, [
      session.refreshToken,
      session.refreshToken + "-next",
    ]);
  });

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
          assert.deepEqual(
            [...tokens],
            restoring
              ? [
                  [savedA(), "saved-A"],
                  [savedB(), "saved-B"],
                ]
              : [[savedB(), "new-B"]],
          );
          const stopped = stopHostedSyncSessionRuntime().then(() =>
            events.push("stopped"),
          );
          await Zotero.Promise.delay(35);
          assert.notInclude(events, "stopped");
          server.release();
          await stopped;
          assert.instanceOf(await pending, SyncOperationCancelledError);
          assert.deepEqual(
            events,
            restoring
              ? [
                  emailB,
                  "reply",
                  "exchange",
                  "late save",
                  "discarded",
                  "stopped",
                ]
              : [emailB, "reply", "discarded", "stopped"],
          );
          assert.deepEqual(
            [...tokens],
            restoring
              ? [
                  [savedA(), "late-A"],
                  [savedB(), "saved-B"],
                ]
              : [[savedB(), "new-B"]],
          );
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
      await signIn();
      let release!: () => void;
      authPrototype.signInWithPassword = () =>
        new Promise((resolve) => {
          release = () => resolve({ ...session, refreshToken: "late-B" });
        });
      const signingIn = signIn(emailB).catch((error: unknown) => error);
      while (!release) await Promise.resolve();
      const stopping =
        ending === "shutdown"
          ? stopHostedSyncSessionRuntime()
          : signOutHostedSync();
      release();
      assert.instanceOf(await signingIn, SyncOperationCancelledError);
      await stopping;
      assert.isNull(hostedSyncUser());
      assert.deepEqual(
        [...tokens],
        ending === "shutdown" ? [[savedA(), session.refreshToken]] : [],
      );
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
