import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { URL } from "node:url";
import ts from "typescript";

// Execute production hooks with isolated host/storage dependencies. Never load
// Zotero, a profile, credentials or native storage in this regression runner.
function load(relative, require = () => undefined, globals = {}) {
  const exports = {};
  const source = readFileSync(new URL(relative, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  vm.runInNewContext(outputText, { exports, require, ...globals });
  return exports;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

function fixture(fail, store, overrides = {}) {
  const entered = deferred();
  const acquisition = deferred();
  const closing = deferred();
  const cleanupEntered = deferred();
  const events = [];
  let active = false;
  const fallback = new Proxy(
    {},
    {
      get(_, name) {
        if (name === "CENTER_VIEW_CHOICES") return [];
        if (name === "RelationshipService")
          return class {
            dispose() {}
          };
        if (name === "citationImportOperations")
          return { restart: () => events.push("restart"), stop() {} };
        return () => {
          events.push(String(name));
          if (name === "subscribeToReliableCitationUiChanges") return () => {};
        };
      },
    },
  );
  const modules = {
    ...overrides,
    "./modules/runtimeLifecycle": load("../src/modules/runtimeLifecycle.ts"),
    "./modules/localStateStartup": load("../src/modules/localStateStartup.ts"),
    "./modules/zoteroRuntime": {
      createZoteroAbortController: () => new globalThis.AbortController(),
    },
    "./modules/localStateService": {
      async startLocalStateService() {
        events.push("acquire");
        entered.resolve();
        await acquisition.promise;
        if (fail) throw new Error("storage failed");
        active = true;
      },
      async stopLocalStateService() {
        events.push("close");
        cleanupEntered.resolve();
        await closing.promise;
        active = false;
      },
    },
  };
  if (store) modules["./modules/trackerStore/runtime"] = store;
  const data = {
    alive: true,
    config: { addonInstance: "CitationTracker" },
    ztoolkit: { unregisterAll: () => events.push("unregister") },
  };
  const hooks = load("../src/hooks.ts", (id) => modules[id] || fallback, {
    __env__: "production",
    ...(store && { __trackerStore__: true }),
    addon: { data },
    rootURI: "test/",
    Zotero: {
      debug() {},
      PreferencePanes: {
        register: () => events.push("preferences"),
        unregister() {},
      },
      MenuManager: {
        registerMenu: () => events.push("menu"),
        unregisterMenu() {},
      },
      initializationPromise: Promise.resolve(),
      unlockPromise: Promise.resolve(),
      uiReadyPromise: Promise.resolve(),
      logError: () => events.push("logged-error"),
      getMainWindow: () => {
        throw new Error("Unexpected recovery prompt after shutdown");
      },
    },
  }).default;
  return {
    hooks,
    data,
    entered,
    acquisition,
    closing,
    cleanupEntered,
    events,
    isActive: () => active,
  };
}

function storeFixture() {
  const environment = {};
  const started = deferred();
  const released = deferred();
  const calls = [];
  const f = fixture(false, {
    productionRuntimeEnvironment() {
      calls.push("environment");
      return { environment, dispose: () => calls.push("dispose") };
    },
    startTrackerRuntime(input) {
      calls.push(input);
      return started.promise;
    },
    async stopTrackerRuntime() {
      // The real stop joins the pending start before closing the store.
      calls.push("stop");
      await started.promise;
      await released.promise;
      calls.push("closed");
    },
    trackerRuntime: () => undefined,
  });
  return { ...f, calls, environment, started, released };
}

test("production starts the store with its own environment and skips the old service", async () => {
  const f = storeFixture();
  f.started.resolve({ kind: "running" });
  await f.hooks.onStartup();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0], "environment");
  assert.equal(f.calls[1], f.environment);
  assert.equal(f.events.includes("acquire"), false);
  assert.ok(f.events.includes("startTrackerReadRuntime"));
  assert.ok(!f.events.includes("logged-error"));
  assert.equal(f.data.initialized, true);
  f.released.resolve();
  await f.hooks.onShutdown();
});

const preparation = ["initLocale", "cleanupObsoleteRuntimePreferences"];

test("an inert production start releases the environment and starts nothing else", async () => {
  const f = storeFixture();
  f.started.resolve({ kind: "inert", reason: "already-started" });
  f.released.resolve();
  await f.hooks.onStartup();
  assert.deepEqual(f.events, preparation);
  assert.ok(!f.data.initialized);
  assert.deepEqual(f.calls, [
    "environment",
    f.environment,
    "stop",
    "closed",
    "dispose",
  ]);
});

test("shutdown joins pending production store startup and release", async () => {
  const f = storeFixture();
  const startup = f.hooks.onStartup().catch((error) => error);
  await setImmediate();
  assert.deepEqual(f.calls, ["environment", f.environment]);
  let stopped = false;
  const shutdown = f.hooks.onShutdown().then(() => (stopped = true));
  await setImmediate();
  assert.deepEqual(f.calls, ["environment", f.environment, "stop"]);
  assert.equal(stopped, false);
  f.started.resolve({ kind: "running" });
  await setImmediate();
  assert.equal(stopped, false);
  assert.ok(!f.calls.includes("dispose"));
  f.released.resolve();
  await shutdown;
  assert.equal((await startup).name, "RuntimeLifecycleInactiveError");
  assert.deepEqual(f.calls, [
    "environment",
    f.environment,
    "stop",
    "closed",
    "dispose",
  ]);
  // Both shutdown and the interrupted startup stop the sync services.
  const cleanup = [
    "releaseAllWindowMaterial",
    "stopSyncOperationRuntime",
    "stopHostedSyncSessionRuntime",
    "unregister",
  ];
  assert.deepEqual(
    f.events.filter((event) => !cleanup.includes(event)),
    preparation,
  );
  assert.equal(f.events.at(-1), "unregister");
});

for (const fail of [false, true]) {
  test(`shutdown joins ${fail ? "failed" : "successful"} pending storage startup and cleanup`, async () => {
    const f = fixture(fail);
    const startup = f.hooks.onStartup().catch((error) => error);
    await f.entered.promise;
    let stopped = false;
    const shutdown = f.hooks.onShutdown().then(() => (stopped = true));
    await Promise.resolve();
    assert.equal(stopped, false);
    f.acquisition.resolve();
    await f.cleanupEntered.promise;
    assert.equal(stopped, false, "shutdown must also join storage close");
    f.closing.resolve();
    await shutdown;
    const error = await startup;
    assert.equal(error.name, "RuntimeLifecycleInactiveError");
    assert.equal(f.isActive(), false);
    assert.equal(f.events.filter((e) => e === "acquire").length, 1);
    assert.equal(f.events.filter((e) => e === "close").length, 1);
    assert.equal(f.events.includes("initializeOpenAlexCredential"), false);
    assert.equal(f.events.includes("logged-error"), false);
    assert.ok(f.events.indexOf("close") < f.events.indexOf("unregister"));
  });
}

// Run the real automatic cycle in a store that was never linked. Opening
// settings restores the session afterwards and only then may contact Auth.
for (const saved of [true, false]) {
  test(`production starts with old automatic settings and ${saved ? "a saved session" : "no saved session"} without linking`, async () => {
    const legacy = {
      syncMode: "automatic",
      supabaseProjectUrl: "https://example.test",
      supabasePublishableKey: "sb_publishable_for_the_tests_only",
      supabaseEmail: "reader@example.test",
      syncDeviceId: "00000001-0000-4000-8000-000000000000",
      automaticSyncRecoveryState: '{"attempts":2}',
      syncDeviceIdentityVersion: 0,
      supabaseTransportInitialized: false,
      automaticSyncIntervalMinutes: 0,
      syncLastSuccessAt: "2026-12-25T01:00:00.000Z",
    };
    const prefs = { ...legacy, checkMode: "manual", runtimeCleanupVersion: 5 };
    const requests = [],
      errors = [],
      timers = [],
      writes = [],
      notices = [];
    let token = saved ? "saved" : null;
    const globals = {
      URL,
      Zotero: {
        Prefs: { registerObserver() {}, unregisterObserver() {} },
        logError: (e) => errors.push(e),
        HTTP: {
          async request(method, url) {
            requests.push([method, url]);
            return {
              status: 200,
              response: {
                access_token: "access",
                refresh_token: "rotated",
                expires_in: 3600,
                user: { id: "11111111-1111-4111-8111-111111111111" },
              },
            };
          },
        },
      },
      setTimeout(action) {
        timers.push(action);
        return action;
      },
      clearTimeout() {},
    };
    // The database and merge code are never reached on an unlinked store.
    const dependencies = {
      prefs: {
        getPref: (key) => prefs[key],
        setPref: (key, value) => {
          prefs[key] = value;
        },
        clearPref: (key) => {
          delete prefs[key];
        },
      },
      supabaseCredentialStore: {
        ZoteroSupabaseRefreshTokenStore: class {
          async load() {
            return token;
          }
          async save(_url, _email, next) {
            token = next;
          }
          async remove() {
            token = null;
          }
        },
      },
      realtimeChannel: {
        createRealtimeChannel() {
          notices.push("channel");
          return { start() {}, stop() {} };
        },
      },
      automaticCheck: { setAutomaticCheckCoordination() {} },
      database: {},
      contract: {},
      syncBatches: {},
      mergeRecords: { canonicalJson: JSON.stringify },
      "package.json": { config: { prefsPrefix: "fixture" } },
      question: { askUser: () => 1 },
      locale: { getString: (k) => k },
    };
    function requireModule(id) {
      const name = id.split("/").at(-1);
      if (!dependencies[name]) {
        const directory =
          id.includes("trackerStore/") ||
          ["sync", "syncSchedule"].includes(name)
            ? "trackerStore/"
            : "";
        dependencies[name] = load(
          `../src/modules/${directory}${name}.ts`,
          requireModule,
          globals,
        );
      }
      return dependencies[name];
    }
    const session = requireModule("supabaseRuntime");
    const { synchronizeTracker } = requireModule("trackerStore/syncProduction");
    const runtime = {
      async account() {
        return null;
      },
      async setAccount(value) {
        writes.push(value);
      },
      onLocalChange: () => () => {},
    };
    let tracker;
    const f = fixture(
      false,
      {
        productionRuntimeEnvironment: () => ({
          environment: { synchronize: synchronizeTracker },
          dispose() {},
        }),
        startTrackerRuntime({ synchronize }) {
          tracker = synchronize(runtime, "new-store-device");
          return { kind: "running", runtime };
        },
        trackerRuntime: () => runtime,
        stopTrackerRuntime() {
          tracker.stop();
        },
      },
      {
        "./modules/runtimePreferenceCleanup": requireModule(
          "runtimePreferenceCleanup",
        ),
        "./modules/supabaseRuntime": session,
        "./modules/syncOperation": requireModule("syncOperation"),
        "./modules/trackerStore/syncNotice": requireModule(
          "trackerStore/syncNotice",
        ),
      },
    );
    await f.hooks.onStartup();
    try {
      await setImmediate();
      assert.ok(f.data.initialized);
      assert.ok(!f.events.includes("logged-error"));
      assert.ok(!f.events.some((name) => /Sync|Realtime|Session/.test(name)));
      assert.equal(timers.length, 1);
      timers[0]();
      await setImmediate();
      assert.equal(tracker.sync.status.linked, false);
      assert.equal(tracker.sync.status.problem, null);
      assert.equal(tracker.sync.status.running, false);
      assert.deepEqual(requests, []);
      await tracker.restoreSession();
      assert.equal(
        session.getHostedSyncSessionState(),
        saved ? "signed-in" : "signed-out",
      );
      assert.equal(token, saved ? "rotated" : null);
      assert.deepEqual(
        requests,
        saved
          ? [
              [
                "POST",
                legacy.supabaseProjectUrl +
                  "/auth/v1/token?grant_type=refresh_token",
              ],
            ]
          : [],
      );
      assert.deepEqual(writes, []);
      assert.deepEqual(notices, []);
      assert.deepEqual(errors, []);
      for (const [key, value] of Object.entries(legacy))
        assert.equal(prefs[key], value, key);
    } finally {
      await f.hooks.onShutdown();
    }
    assert.equal(token, saved ? "rotated" : null);
  });
}
