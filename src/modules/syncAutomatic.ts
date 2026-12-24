import { runSupabaseSyncTransactionV2 } from "./supabaseSyncTransactionV2";
import { citationHistoryRecoveryPending } from "./citationState";
import {
  classifySyncFailure,
  nextAutomaticSyncWakeAt,
  parseSyncRecoveryState,
  recordSyncFailure,
  serializeSyncRecoveryState,
  type SyncFailureKind,
  type SyncRecoveryStateV2,
  type SyncRecoveryStatus,
} from "./syncRecovery";
import { getPref, setPref } from "../utils/prefs";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import {
  hostedSyncIsConfigured,
  captureHostedSyncSessionGuard,
} from "./supabaseRuntime";
import { notifySyncStatusListeners } from "./syncStatusListeners";
import { subscribeLocalSyncStateChanges } from "./syncInvalidation";
import { currentSyncDeviceId } from "./syncIdentity";
import {
  SyncOperationBusyError,
  SyncOperationCancelledError,
} from "./syncOperation";

const STARTUP_DELAY_MS = 10_000;
const DEFAULT_INTERVAL_MINUTES = 15;
export const REALTIME_SYNC_INTERVAL_VALUE = 0;
const ALLOWED_INTERVAL_MINUTES = new Set([1, 5, 10, 15]);

let automaticSyncTimer: ReturnType<typeof setTimeout> | undefined;
let automaticSyncRunning = false;
let automaticSyncRequested = false;
let automaticSyncLifecycleVersion = 0;
let unsubscribeLocalChanges: (() => void) | undefined;
const statusListeners = new Set<() => void>();

function automaticSyncEnabled(): boolean {
  // Under the tracker store switch hosted v2 sync is not started.
  if (trackerStoreEnabled()) return false;
  return (
    getPref("syncMode") === "automatic" && !citationHistoryRecoveryPending()
  );
}

export interface AutomaticSyncHealth {
  syncing: boolean;
  status?: SyncRecoveryStatus;
  failureKind?: SyncFailureKind;
  attemptCount?: number;
  nextAttemptAt?: string;
}

export function getAutomaticSyncIntervalMs(minutes: number): number {
  const safeMinutes = ALLOWED_INTERVAL_MINUTES.has(minutes)
    ? minutes
    : DEFAULT_INTERVAL_MINUTES;
  return safeMinutes * 60 * 1000;
}

export function automaticSyncIntervalUsesRealtime(minutes: number): boolean {
  return minutes === REALTIME_SYNC_INTERVAL_VALUE;
}

export function automaticSyncUsesRealtime(): boolean {
  return automaticSyncIntervalUsesRealtime(
    getPref("automaticSyncIntervalMinutes"),
  );
}

function currentIntervalMinutes(): number {
  const minutes = getPref("automaticSyncIntervalMinutes");
  return ALLOWED_INTERVAL_MINUTES.has(minutes)
    ? minutes
    : DEFAULT_INTERVAL_MINUTES;
}

function currentIntervalMs(): number {
  return getAutomaticSyncIntervalMs(currentIntervalMinutes());
}

function notifyStatusListeners(): void {
  notifySyncStatusListeners(statusListeners);
}

function recoveryState(): SyncRecoveryStateV2 | undefined {
  try {
    return parseSyncRecoveryState(getPref("automaticSyncRecoveryState"));
  } catch (error) {
    Zotero.logError(error as Error);
    setPref("automaticSyncRecoveryState", "");
    return undefined;
  }
}

function saveRecoveryState(state: SyncRecoveryStateV2 | undefined): void {
  setPref("automaticSyncRecoveryState", serializeSyncRecoveryState(state));
  notifyStatusListeners();
}

function schedule(
  delay: number,
  version = automaticSyncLifecycleVersion,
): void {
  if (automaticSyncTimer) clearTimeout(automaticSyncTimer);
  automaticSyncTimer = setTimeout(
    () => {
      automaticSyncTimer = undefined;
      if (version !== automaticSyncLifecycleVersion) return;
      void runAutomaticStateSync(version);
    },
    Math.max(0, delay),
  );
}

function scheduleNext(
  recovery: SyncRecoveryStateV2 | undefined,
  startup = false,
  runSoon = false,
): void {
  if (!automaticSyncEnabled()) return;
  const now = Date.now();
  const normalAt = runSoon ? now + 250 : now + currentIntervalMs();
  const wakeAt = nextAutomaticSyncWakeAt(normalAt, recovery, true);
  if (wakeAt === undefined) return;
  const delay = startup && wakeAt <= now ? STARTUP_DELAY_MS : wakeAt - now;
  schedule(delay);
}

async function runAutomaticStateSync(version: number): Promise<void> {
  if (version !== automaticSyncLifecycleVersion || !automaticSyncEnabled()) {
    return;
  }
  if (automaticSyncRunning) {
    automaticSyncRequested = true;
    return;
  }
  if (!hostedSyncIsConfigured()) {
    scheduleNext(recoveryState());
    return;
  }

  const sessionGuard = captureHostedSyncSessionGuard();
  const ownsResult = () => {
    if (version !== automaticSyncLifecycleVersion) return false;
    try {
      sessionGuard.throwIfCancelled();
      return true;
    } catch {
      return false;
    }
  };
  automaticSyncRunning = true;
  automaticSyncRequested = false;
  let nextRecovery: SyncRecoveryStateV2 | undefined;
  try {
    notifyStatusListeners();
    if (!ownsResult()) return;
    await runSupabaseSyncTransactionV2(new Date(), undefined, {
      trigger: "automatic",
    });
    if (!ownsResult()) return;
    setPref("syncLastSuccessAt", new Date().toISOString());
    saveRecoveryState(undefined);
  } catch (error) {
    if (!ownsResult()) return;
    if (error instanceof SyncOperationCancelledError) {
      nextRecovery = recoveryState();
    } else if (error instanceof SyncOperationBusyError) {
      automaticSyncRequested = true;
      nextRecovery = recoveryState();
    } else {
      Zotero.logError(error as Error);
      nextRecovery = recordSyncFailure(
        recoveryState(),
        classifySyncFailure(error),
        Date.now(),
        currentIntervalMinutes(),
        currentSyncDeviceId(),
      );
      saveRecoveryState(nextRecovery);
    }
  } finally {
    automaticSyncRunning = false;
    notifyStatusListeners();
    if (automaticSyncEnabled()) {
      if (version === automaticSyncLifecycleVersion) {
        scheduleNext(
          ownsResult() ? nextRecovery : recoveryState(),
          false,
          automaticSyncRequested,
        );
      } else if (automaticSyncRequested) {
        // A newer lifecycle already owns its timer. Only replace it when that
        // timer fired while this older transaction was still finishing.
        scheduleNext(recoveryState(), false, true);
      }
    }
  }
}

export function requestAutomaticStateSync(): void {
  if (
    !automaticSyncEnabled() ||
    !automaticSyncUsesRealtime() ||
    !hostedSyncIsConfigured()
  ) {
    return;
  }
  automaticSyncRequested = true;
  if (!automaticSyncRunning) scheduleNext(recoveryState(), false, true);
}

export function getAutomaticSyncHealth(): AutomaticSyncHealth {
  const recovery = recoveryState();
  return {
    syncing: automaticSyncRunning,
    ...(recovery
      ? {
          status: recovery.status,
          failureKind: recovery.failureKind,
          attemptCount: recovery.attemptCount,
          ...(recovery.nextAttemptAt
            ? { nextAttemptAt: recovery.nextAttemptAt }
            : {}),
        }
      : {}),
  };
}

export function subscribeAutomaticSyncStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function clearAutomaticSyncRecovery(): void {
  saveRecoveryState(undefined);
}

export function startAutomaticStateSync(): void {
  stopAutomaticStateSync();
  if (!automaticSyncEnabled()) return;
  if (automaticSyncUsesRealtime()) {
    unsubscribeLocalChanges = subscribeLocalSyncStateChanges(
      requestAutomaticStateSync,
    );
  }
  const recovery = recoveryState();
  if (!recovery) {
    schedule(STARTUP_DELAY_MS);
    return;
  }
  scheduleNext(recovery, true);
}

export function restartAutomaticStateSync(runSoon = false): void {
  stopAutomaticStateSync();
  if (automaticSyncEnabled()) {
    if (automaticSyncUsesRealtime()) {
      unsubscribeLocalChanges = subscribeLocalSyncStateChanges(
        requestAutomaticStateSync,
      );
    }
    scheduleNext(recoveryState(), false, runSoon);
  }
}

export function stopAutomaticStateSync(): void {
  automaticSyncLifecycleVersion += 1;
  if (automaticSyncTimer) clearTimeout(automaticSyncTimer);
  automaticSyncTimer = undefined;
  automaticSyncRequested = false;
  unsubscribeLocalChanges?.();
  unsubscribeLocalChanges = undefined;
}
