import { readFileSync } from "node:fs";
import vm from "node:vm";
import console from "node:console";
import ts from "typescript";
const source = readFileSync("src/modules/syncAutomatic.ts", "utf8");
const notifier = source.slice(
  source.indexOf("function notifyStatusListeners"),
  source.indexOf("function recoveryState"),
);
const run = source.slice(
  source.indexOf("async function runAutomaticStateSync"),
  source.indexOf("export function requestAutomaticStateSync"),
);
const js = ts.transpileModule(notifier + "\n" + run, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
async function probe(kind) {
  let resolve, reject;
  const writes = [];
  let calls = 0;
  const pending = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  class Cancel extends Error {}
  class Busy extends Error {}
  const ctx = {
    automaticSyncLifecycleVersion: 1,
    automaticSyncRunning: false,
    automaticSyncRequested: false,
    statusListeners: new Set(),
    automaticSyncEnabled: () => true,
    hostedSyncIsConfigured: () => true,
    runSupabaseSyncTransactionV2: () => {
      calls++;
      return pending;
    },
    setPref: (...args) => writes.push(["pref", ...args]),
    saveRecoveryState: (v) => writes.push(["recovery", v]),
    recoveryState: () => undefined,
    recordSyncFailure: () => ({
      status: "action-required",
      failureKind: "authentication",
    }),
    classifySyncFailure: () => "authentication",
    currentIntervalMinutes: () => 15,
    currentSyncDeviceId: () => "fixture",
    scheduleNext: () => writes.push(["schedule"]),
    SyncOperationCancelledError: Cancel,
    SyncOperationBusyError: Busy,
    Zotero: { logError: () => {} },
    Date,
  };
  if (kind === "listener-throws")
    ctx.statusListeners.add(() => {
      throw new Error("fixture listener");
    });
  vm.createContext(ctx);
  vm.runInContext(js, ctx);
  const task = ctx.runAutomaticStateSync(1);
  if (kind === "old-failure") {
    ctx.automaticSyncLifecycleVersion = 2;
    reject(new Error("old rejection"));
  }
  if (kind === "old-success") {
    ctx.automaticSyncLifecycleVersion = 2;
    resolve({});
  }
  let error;
  try {
    await task;
  } catch (e) {
    error = e.message;
  }
  console.log(
    JSON.stringify({
      kind,
      calls,
      running: ctx.automaticSyncRunning,
      error,
      writes,
    }),
  );
}
await probe("listener-throws");
await probe("old-failure");
await probe("old-success");
