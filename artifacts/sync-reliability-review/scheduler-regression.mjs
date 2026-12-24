import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import process from "node:process";
import { setImmediate } from "node:timers";
import ts from "typescript";

// Execute complete production modules; substitute only external boundaries.
// No user preferences, profile, timers or network are touched.
function load(file, dependencies, globals) {
  const exports = {};
  const source = readFileSync(`src/modules/${file}.ts`, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  vm.runInNewContext(
    compiled,
    {
      exports,
      require: (name) => {
        if (!(name in dependencies))
          throw new Error(`Unmocked dependency ${name}`);
        return dependencies[name];
      },
      ...globals,
    },
    { filename: file },
  );
  return exports;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
class Cancel extends Error {}
class Busy extends Error {}
function setup() {
  const prefs = {
    syncMode: "automatic",
    automaticSyncIntervalMinutes: 0,
    automaticSyncRecoveryState: "",
    syncLastSuccessAt: "",
  };
  const timers = new Map();
  let nextTimer = 0,
    session = 0;
  const transactions = [];
  const scheduled = [];
  const globals = {
    Date,
    setTimeout: (fn, delay) => {
      timers.set(++nextTimer, fn);
      scheduled.push(delay);
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id),
    Zotero: {
      logError: () => {
        throw new Error("logger");
      },
    },
  };
  const observers = load("syncStatusListeners", {}, globals);
  const deps = {
    "./citationState": { citationHistoryRecoveryPending: () => false },
    "./syncStatusListeners": observers,
    "../utils/prefs": {
      getPref: (key) => prefs[key],
      setPref: (key, value) => {
        prefs[key] = value;
      },
    },
    "./supabaseRuntime": {
      hostedSyncIsConfigured: () => true,
      captureHostedSyncSessionGuard: () => {
        const captured = session;
        return {
          throwIfCancelled: () => {
            if (captured !== session) throw new Cancel();
          },
        };
      },
    },
    "./supabaseSyncTransactionV2": {
      runSupabaseSyncTransactionV2: () => {
        const task = deferred();
        transactions.push(task);
        return task.promise;
      },
    },
    "./syncInvalidation": { subscribeLocalSyncStateChanges: () => () => {} },
    "./syncIdentity": { currentSyncDeviceId: () => "fixture" },
    "./syncOperation": {
      SyncOperationCancelledError: Cancel,
      SyncOperationBusyError: Busy,
    },
    "./syncRecovery": {
      parseSyncRecoveryState: (s) => (s ? JSON.parse(s) : undefined),
      serializeSyncRecoveryState: (s) => (s ? JSON.stringify(s) : ""),
      nextAutomaticSyncWakeAt: (normal, recovery) =>
        recovery?.status === "action-required" ? undefined : normal,
      classifySyncFailure: () => "network",
      recordSyncFailure: () => ({
        status: "retry-pending",
        failureKind: "network",
      }),
    },
  };
  const api = load("syncAutomatic", deps, globals);
  const fire = async () => {
    const [id, fn] = timers.entries().next().value;
    timers.delete(id);
    fn();
    await flush();
  };
  return {
    api,
    prefs,
    timers,
    transactions,
    fire,
    globals,
    deps,
    scheduled,
    changeSession: () => {
      session++;
    },
  };
}

let passed = 0;
async function check(name, body) {
  await body();
  passed++;
  process.stdout.write(`PASS ${name}\n`);
}
await check(
  "throwing start/end observer cannot wedge scheduler or hide other observers",
  async () => {
    const s = setup();
    let observed = 0;
    s.api.subscribeAutomaticSyncStatus(() => {
      throw new Error("observer");
    });
    s.api.subscribeAutomaticSyncStatus(() => {
      observed++;
    });
    s.api.startAutomaticStateSync();
    await s.fire();
    assert.equal(s.transactions.length, 1);
    s.transactions[0].resolve();
    await flush();
    assert.equal(s.api.getAutomaticSyncHealth().syncing, false);
    assert.ok(observed >= 3);
    assert.equal(s.timers.size, 1);
    await s.fire();
    assert.equal(s.transactions.length, 2);
    s.transactions[1].resolve();
    await flush();
    s.api.stopAutomaticStateSync();
  },
);
for (const outcome of ["resolve", "reject"])
  for (const boundary of ["restart", "session"]) {
    await check(
      `stale ${boundary} ${outcome} cannot publish recovery or success`,
      async () => {
        const s = setup();
        s.api.startAutomaticStateSync();
        await s.fire();
        if (boundary === "restart") s.api.restartAutomaticStateSync(true);
        else s.changeSession();
        const marker = JSON.stringify({
          status: "action-required",
          failureKind: "authentication",
        });
        s.prefs.automaticSyncRecoveryState = marker;
        s.transactions[0][outcome](new Error("old outcome"));
        await flush();
        assert.equal(s.prefs.automaticSyncRecoveryState, marker);
        assert.equal(s.prefs.syncLastSuccessAt, "");
        assert.equal(s.api.getAutomaticSyncHealth().syncing, false);
        s.api.stopAutomaticStateSync();
      },
    );
  }
await check(
  "new lifecycle timer firing during old work resumes without overlap",
  async () => {
    const s = setup();
    s.api.startAutomaticStateSync();
    await s.fire();
    s.api.restartAutomaticStateSync(true);
    await s.fire();
    assert.equal(s.transactions.length, 1);
    assert.equal(s.timers.size, 0);
    s.transactions[0].resolve();
    await flush();
    assert.equal(s.timers.size, 1);
    await s.fire();
    assert.equal(s.transactions.length, 2);
    s.transactions[1].resolve();
    await flush();
    s.api.stopAutomaticStateSync();
  },
);
await check(
  "old completion preserves an unfired new lifecycle timer",
  async () => {
    const s = setup();
    s.api.startAutomaticStateSync();
    await s.fire();
    s.api.restartAutomaticStateSync(true);
    const id = [...s.timers.keys()][0];
    s.transactions[0].resolve();
    await flush();
    assert.deepEqual([...s.timers.keys()], [id]);
    s.api.stopAutomaticStateSync();
  },
);
await check(
  "stop during work prevents result publication and rescheduling",
  async () => {
    const s = setup();
    s.api.startAutomaticStateSync();
    await s.fire();
    s.api.stopAutomaticStateSync();
    s.transactions[0].resolve();
    await flush();
    assert.equal(s.timers.size, 0);
    assert.equal(s.prefs.syncLastSuccessAt, "");
  },
);
await check("reentrant observer restart cannot start old work", async () => {
  const s = setup();
  let once = true;
  s.api.subscribeAutomaticSyncStatus(() => {
    if (once) {
      once = false;
      s.api.restartAutomaticStateSync(true);
    }
  });
  s.api.startAutomaticStateSync();
  await s.fire();
  assert.equal(s.transactions.length, 0);
  await s.fire();
  assert.equal(s.transactions.length, 1);
  s.transactions[0].resolve();
  await flush();
  s.api.stopAutomaticStateSync();
});
await check(
  "realtime observers cannot interrupt catch-up or reconnect",
  async () => {
    const s = setup();
    let onStatus,
      catchups = 0;
    class Client {
      async setAuth() {}
      channel() {
        return {
          on() {
            return this;
          },
          subscribe(callback) {
            onStatus = callback;
          },
          unsubscribe: async () => {},
        };
      }
      async disconnect() {}
    }
    const states = {
      SUBSCRIBED: "SUBSCRIBED",
      CLOSED: "CLOSED",
      CHANNEL_ERROR: "ERROR",
      TIMED_OUT: "TIMEOUT",
    };
    const api = load(
      "syncRealtime",
      {
        ...s.deps,
        "@supabase/realtime-js": {
          RealtimeClient: Client,
          REALTIME_SUBSCRIBE_STATES: states,
        },
        "./syncAutomatic": {
          automaticSyncUsesRealtime: () => true,
          citationHistoryRecoveryPending: () => false,
          requestAutomaticStateSync: () => {
            catchups++;
          },
        },
        "./supabaseRuntime": {
          hostedSyncIsConfigured: () => true,
          hostedRealtimeConnection: async () => ({
            projectUrl: "https://fixture.invalid",
            publishableKey: "fixture",
            accessToken: "fixture",
          }),
        },
        "./supabaseSyncClient": { SupabaseSyncError: Error },
      },
      {
        ...s.globals,
        Zotero: {
          ...s.globals.Zotero,
          getMainWindow: () => ({ WebSocket: class {} }),
        },
      },
    );
    let observed = 0;
    api.subscribeRealtimeSyncStatus(() => {
      throw new Error("observer");
    });
    api.subscribeRealtimeSyncStatus(() => {
      observed++;
    });
    api.startRealtimeStateSync();
    await flush();
    onStatus(states.SUBSCRIBED);
    assert.equal(catchups, 1);
    onStatus(states.CLOSED);
    assert.equal(s.timers.size, 1);
    assert.ok(observed >= 3);
    api.stopRealtimeStateSync();
  },
);
await check(
  "current failure remains visible despite bad observers",
  async () => {
    const s = setup();
    s.globals.Zotero.logError = () => {};
    s.api.subscribeAutomaticSyncStatus(() => {
      throw new Error("observer");
    });
    s.api.startAutomaticStateSync();
    await s.fire();
    s.transactions[0].reject(new Error("network"));
    await flush();
    assert.equal(s.api.getAutomaticSyncHealth().syncing, false);
    assert.equal(s.api.getAutomaticSyncHealth().failureKind, "network");
    assert.equal(s.prefs.syncLastSuccessAt, "");
    assert.equal(s.timers.size, 1);
    s.api.stopAutomaticStateSync();
  },
);
await check("a local request during upload survives completion", async () => {
  const s = setup();
  s.api.startAutomaticStateSync();
  await s.fire();
  s.api.requestAutomaticStateSync();
  assert.equal(s.transactions.length, 1);
  s.transactions[0].resolve();
  await flush();
  assert.equal(s.scheduled.at(-1), 250);
  await s.fire();
  assert.equal(s.transactions.length, 2);
  s.transactions[1].resolve();
  await flush();
  s.api.stopAutomaticStateSync();
});
await check(
  "failed upload with a newer request retries and clears recovery only on success",
  async () => {
    const s = setup();
    s.globals.Zotero.logError = () => {};
    s.api.startAutomaticStateSync();
    await s.fire();
    s.api.requestAutomaticStateSync();
    s.transactions[0].reject(new Error("response lost"));
    await flush();
    assert.equal(s.prefs.syncLastSuccessAt, "");
    assert.equal(s.api.getAutomaticSyncHealth().failureKind, "network");
    assert.equal(s.timers.size, 1);
    await s.fire();
    assert.equal(s.transactions.length, 2);
    s.transactions[1].resolve();
    await flush();
    assert.equal(s.prefs.automaticSyncRecoveryState, "");
    assert.notEqual(s.prefs.syncLastSuccessAt, "");
    assert.equal(s.api.getAutomaticSyncHealth().syncing, false);
    s.api.stopAutomaticStateSync();
  },
);
process.stdout.write(`${passed} scheduler regression scenarios passed\n`);
