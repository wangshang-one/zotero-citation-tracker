import { getPref } from "../utils/prefs";
import type {
  LocalStateComponentKey,
  LocalStatePayload,
} from "./localStateFiles";
import type { LocalStateRuntime } from "./localStateRuntime";
import type {
  LocalStateSnapshot,
  LocalStateTransactionResult,
} from "./localStateStore";

let activeRuntime: LocalStateRuntime | undefined;
let runtimeEpoch = 0;
export function localStateRuntimeEpoch(): number {
  return runtimeEpoch;
}
let mutationQueue: Promise<void> = Promise.resolve();
let acceptingMutations = true;
const stateObservers = new Set<() => void>();
const runtimeObservers = new Set<() => void>();

/** Lifecycle invalidation is separate from successful/no-op transaction notifications. */
export function subscribeLocalStateRuntimeChanges(
  observer: () => void,
): () => void {
  runtimeObservers.add(observer);
  return () => runtimeObservers.delete(observer);
}

export function subscribeLocalStateCommits(observer: () => void): () => void {
  stateObservers.add(observer);
  return () => stateObservers.delete(observer);
}

function notifyStateObservers(observers = stateObservers): void {
  for (const observer of [...observers]) {
    try {
      observer();
    } catch (error) {
      try {
        Zotero.logError(error as Error);
      } catch {
        /* Keep commit outcome. */
      }
    }
  }
}

export function installLocalStateRuntime(runtime: LocalStateRuntime): void {
  if (activeRuntime && activeRuntime !== runtime) {
    throw new Error("The local state runtime is already installed.");
  }
  activeRuntime = runtime;
  runtimeEpoch++;
  acceptingMutations = true;
  notifyStateObservers(runtimeObservers);
}

export function uninstallLocalStateRuntime(runtime: LocalStateRuntime): void {
  if (activeRuntime === runtime) {
    activeRuntime = undefined;
    runtimeEpoch++;
    notifyStateObservers(runtimeObservers);
  }
}

export function readLocalStateSnapshot(): LocalStateSnapshot | undefined {
  return activeRuntime?.readSnapshot();
}

export function hasLocalStateRuntime(): boolean {
  return Boolean(activeRuntime);
}

export function readLocalStateComponent(key: LocalStateComponentKey): string {
  if (activeRuntime) return activeRuntime.readSnapshot().payload[key];
  if (typeof __env__ === "undefined" || __env__ === "test") {
    return String(getPref(key) ?? "");
  }
  throw new Error("The local state runtime is not initialized.");
}

export function transactLocalState(
  mutator: (
    current: LocalStateSnapshot,
  ) => LocalStatePayload | Promise<LocalStatePayload>,
  expectedRevision?: number,
): Promise<LocalStateTransactionResult> | undefined {
  const runtime = activeRuntime;
  return runtime?.transact(mutator, expectedRevision).finally(() => {
    // Wake only; consumers reread the authoritative snapshot outside both queues.
    // Also cover no-op retries and errors after a confirmed publication.
    if (activeRuntime === runtime) notifyStateObservers();
  });
}

export function runSerializedLocalStateMutation<T>(
  operation: () => T | Promise<T>,
): Promise<T> {
  if (!acceptingMutations) {
    return Promise.reject(new Error("The local state runtime is closing."));
  }
  const accepted = mutationQueue.then(operation);
  mutationQueue = accepted.then(
    () => undefined,
    () => undefined,
  );
  return accepted;
}

export async function stopAcceptingLocalStateMutations(): Promise<void> {
  acceptingMutations = false;
  await mutationQueue;
}
