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

function fixture(fail, store) {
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
