import type { SyncDiagnosticTrace } from "./syncDiagnostics";
import { cancelHostedMergeWorker } from "./syncMergeWorkerClient";
let syncOperationRunning = false;
let syncRuntimeActive = true;
let syncRuntimeGeneration = 0;
let activeOperation: Promise<unknown> | undefined;

/** Serializes every Citation Tracker synchronization in this Zotero process. */
export class SyncOperationBusyError extends Error {
  constructor() {
    super("A Citation Tracker sync is already running.");
    this.name = "SyncOperationBusyError";
  }
}

export class SyncOperationCancelledError extends Error {
  constructor() {
    super("The Citation Tracker sync operation was cancelled.");
    this.name = "SyncOperationCancelledError";
  }
}

export interface SyncOperationGuard {
  trace?: SyncDiagnosticTrace;
  throwIfCancelled(): void;
}

export function startSyncOperationRuntime(): void {
  if (syncRuntimeActive) return;
  syncRuntimeActive = true;
  syncRuntimeGeneration += 1;
}

/** Cancel captured contexts without disabling future operations in this runtime. */
export function invalidateSyncOperationSession(): void {
  syncRuntimeGeneration += 1;
  cancelHostedMergeWorker(new SyncOperationCancelledError());
}

export async function stopSyncOperationRuntime(): Promise<void> {
  if (syncRuntimeActive) {
    syncRuntimeActive = false;
    syncRuntimeGeneration += 1;
  }
  cancelHostedMergeWorker(new SyncOperationCancelledError());
  try {
    await activeOperation;
  } catch {
    // The operation owner reports its own error. Shutdown only joins it.
  }
}

export async function runExclusiveSyncOperation<T>(
  callback: (guard: SyncOperationGuard) => Promise<T>,
): Promise<T> {
  if (!syncRuntimeActive) throw new SyncOperationCancelledError();
  if (syncOperationRunning) throw new SyncOperationBusyError();
  syncOperationRunning = true;
  const generation = syncRuntimeGeneration;
  const guard: SyncOperationGuard = {
    throwIfCancelled() {
      if (!syncRuntimeActive || generation !== syncRuntimeGeneration) {
        throw new SyncOperationCancelledError();
      }
    },
  };
  const operation = Promise.resolve().then(() => {
    guard.throwIfCancelled();
    return callback(guard);
  });
  activeOperation = operation;
  try {
    const result = await operation;
    guard.throwIfCancelled();
    return result;
  } finally {
    if (activeOperation === operation) activeOperation = undefined;
    syncOperationRunning = false;
  }
}
