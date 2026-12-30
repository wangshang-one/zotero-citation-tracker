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

function fixture(store, overrides = {}, paperEnd = Promise.resolve()) {
  const events = [];
  const paperEvents = [];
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
    "./modules/runtimeLifecycle": load("../src/modules/runtimeLifecycle.ts"),
    "./modules/zoteroRuntime": {
      createZoteroAbortController: () => new globalThis.AbortController(),
    },
    "./modules/trackerStore/runtime": store,
    "./modules/paperData/paperPlugin": {
      startPapers: () => paperEvents.push("start"),
      async stopPapers() {
        paperEvents.push("stop");
        await paperEnd;
        paperEvents.push("closed");
      },
    },
    ...overrides,
  };
  const data = {
    alive: true,
    config: { addonInstance: "ZoteroCraft" },
    ztoolkit: { unregisterAll: () => events.push("unregister") },
  };
  const hooks = load("../src/hooks.ts", (id) => modules[id] || fallback, {
    __env__: "production",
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
  return { hooks, data, events, paperEvents };
}

function storeFixture(paperEnd) {
  const environment = {};
  const started = deferred();
  const released = deferred();
  const calls = [];
  const f = fixture(
    {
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
    },
    {},
    paperEnd,
  );
  return { ...f, calls, environment, started, released };
}

test("production starts the store with its own environment", async () => {
  const f = storeFixture();
  f.started.resolve({ kind: "running" });
  await f.hooks.onStartup();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0], "environment");
  assert.equal(f.calls[1], f.environment);
  assert.deepEqual(
    f.events.filter((event) => /LocalState/.test(event)),
    [],
  );
  assert.ok(f.events.includes("startTrackerReadRuntime"));
  // The start gives the matching with the library and the notices, in any order: each
  // notice waits for the matching itself.
  for (const event of [
    "initializeSavedWorks",
    "initializeCitationNotifications",
  ])
    assert.ok(f.events.includes(event), f.events.join(", "));
  assert.ok(!f.events.includes("logged-error"));
  assert.equal(f.data.initialized, true);
  f.released.resolve();
  await f.hooks.onShutdown();
});

// What a start does before the store. The texts may be there at any time before it.
const preparation = ["cleanupObsoleteRuntimePreferences"];
function assertPrepared(events) {
  assert.equal(events.filter((event) => event === "initLocale").length, 1);
  assert.deepEqual(
    events.filter((event) => event !== "initLocale"),
    preparation,
  );
}

test("an inert production citation start releases its environment and leaves papers running", async () => {
  const f = storeFixture();
  f.started.resolve({ kind: "inert", reason: "already-started" });
  f.released.resolve();
  const startup = f.hooks.onStartup();
  assert.deepEqual(f.paperEvents, ["start"]);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.events, []);
  await startup;
  assertPrepared(f.events);
  assert.ok(!f.data.initialized);
  assert.deepEqual(f.calls, [
    "environment",
    f.environment,
    "stop",
    "closed",
    "dispose",
  ]);
  assert.deepEqual(f.paperEvents, ["start"]);
  await f.hooks.onShutdown();
  assert.deepEqual(f.paperEvents, ["start", "stop", "closed"]);
});

// A key that is just being saved goes on after it by itself, and would start again what
// the stop has ended already. So the settings end first, before anything can wait.
test("a shutdown ends the settings before it stops or waits for anything", async () => {
  const paperEnd = deferred();
  const f = storeFixture(paperEnd.promise);
  f.started.resolve({ kind: "running" });
  f.released.resolve();
  await f.hooks.onStartup();
  f.events.length = 0;
  let stopped = false;
  const shutdown = f.hooks.onShutdown().then(() => (stopped = true));
  try {
    assert.equal(f.events[0], "endOpenSettings");
    assert.deepEqual(f.paperEvents, ["start", "stop"]);
    await setImmediate();
    assert.ok(f.events.includes("stopOpenAlexHealthMonitoring"));
    assert.ok(f.events.includes("disposeSavedWorks"));
    assert.ok(f.events.includes("unregister"));
    assert.equal(stopped, false, "shutdown still waits for papers");
  } finally {
    paperEnd.resolve();
    await shutdown;
  }
  assert.deepEqual(f.paperEvents, ["start", "stop", "closed"]);
});

test("shutdown joins pending production store startup and release", async () => {
  const paperEnd = deferred();
  const f = storeFixture(paperEnd.promise);
  const startup = f.hooks.onStartup().catch((error) => error);
  await setImmediate();
  assert.deepEqual(f.calls, ["environment", f.environment]);
  let stopped = false;
  const shutdown = f.hooks.onShutdown().then(() => (stopped = true));
  await setImmediate();
  assert.deepEqual(f.calls, ["environment", f.environment, "stop"]);
  assert.deepEqual(f.paperEvents, ["start", "stop"]);
  paperEnd.resolve();
  await setImmediate();
  assert.deepEqual(f.paperEvents, ["start", "stop", "closed"]);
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
    "endOpenSettings",
    "releaseAllWindowMaterial",
    "stopSyncOperationRuntime",
    "stopHostedSyncSessionRuntime",
    "unregister",
  ];
  assertPrepared(f.events.filter((event) => !cleanup.includes(event)));
  assert.equal(f.events.at(-1), "unregister");
});

// Whatever reads a setting comes after the clean-up of the settings, and whatever needs the
// store after its start.
test("a start cleans the settings up, then starts the store, and goes on only when it runs", async () => {
  const f = fixture({
    productionRuntimeEnvironment() {
      f.events.push("environment");
      return { environment: {}, dispose() {} };
    },
    async startTrackerRuntime() {
      f.events.push("store");
      await setImmediate();
      f.events.push("store runs");
      return { kind: "running" };
    },
    stopTrackerRuntime: async () => {},
    trackerRuntime: () => undefined,
  });
  await f.hooks.onStartup();
  const events = f.events.filter((event) => event !== "initLocale");
  assert.deepEqual(events.slice(0, 5), [
    ...preparation,
    ...["environment", "store", "store runs"],
    ...["initializeOpenAlexCredential"],
  ]);
  for (const once of preparation)
    assert.equal(events.filter((event) => event === once).length, 1, once);
  await f.hooks.onShutdown();
});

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
