import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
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

function fixture(fail) {
  const entered = deferred();
  const acquisition = deferred();
  const closing = deferred();
  const cleanupEntered = deferred();
  const events = [];
  let active = false;
  const fallback = new Proxy(
    {},
    { get: (_, name) => () => events.push(String(name)) },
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
  const hooks = load("../src/hooks.ts", (id) => modules[id] || fallback, {
    __env__: "production",
    addon: {
      data: {
        alive: true,
        config: { addonInstance: "CitationTracker" },
        ztoolkit: { unregisterAll: () => events.push("unregister") },
      },
    },
    Zotero: {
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
    entered,
    acquisition,
    closing,
    cleanupEntered,
    events,
    isActive: () => active,
  };
}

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
