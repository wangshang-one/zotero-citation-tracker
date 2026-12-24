import { citationHistoryRecoveryPending } from "./citationState";
import { getPref } from "../utils/prefs";
import { createRealtimeChannel } from "./realtimeChannel";
import { notifySyncStatusListeners } from "./syncStatusListeners";
import {
  automaticSyncUsesRealtime,
  requestAutomaticStateSync,
} from "./syncAutomatic";
import {
  hostedRealtimeConnection,
  hostedSyncIsConfigured,
} from "./supabaseRuntime";
import { currentSyncDeviceId, normalizeSyncDeviceId } from "./syncIdentity";

export {
  realtimeReconnectDelayMs,
  shouldRetryRealtimeConnection,
} from "./realtimeChannel";

const REALTIME_DEBOUNCE_MS = 300;
const SNAPSHOT_TABLE = "citation_tracker_snapshots";

interface SnapshotChangeRow {
  device_id?: unknown;
}

let realtimeDebounceTimer: ReturnType<typeof setTimeout> | undefined;
export type RealtimeSyncStatus =
  "disabled" | "connecting" | "connected" | "disconnected" | "error";
export type RealtimeSyncFailure =
  | "transport-unavailable"
  | "connection-timeout"
  | "subscription-rejected"
  | "connection-failed";
let realtimeStatus: RealtimeSyncStatus = "disabled";
let realtimeFailure: RealtimeSyncFailure | undefined;
const statusListeners = new Set<() => void>();

function setRealtimeStatus(
  status: RealtimeSyncStatus,
  failure?: RealtimeSyncFailure,
): void {
  if (realtimeStatus === status && realtimeFailure === failure) return;
  realtimeStatus = status;
  realtimeFailure = failure;
  notifySyncStatusListeners(statusListeners);
}

export function getRealtimeSyncStatus(): RealtimeSyncStatus {
  return realtimeStatus;
}

export function getRealtimeSyncFailure(): RealtimeSyncFailure | undefined {
  return realtimeFailure;
}

export function subscribeRealtimeSyncStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function rowDeviceId(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const deviceId = (value as SnapshotChangeRow).device_id;
  return typeof deviceId === "string"
    ? normalizeSyncDeviceId(deviceId)
    : undefined;
}

export function shouldTriggerRealtimeCatchUp(
  payload: { new?: unknown; old?: unknown },
  localDeviceId: string,
): boolean {
  const changedDeviceId = rowDeviceId(payload.new) ?? rowDeviceId(payload.old);
  const normalizedLocalDeviceId = normalizeSyncDeviceId(localDeviceId);
  return !changedDeviceId || changedDeviceId !== normalizedLocalDeviceId;
}

function clearRealtimeDebounceTimer(): void {
  if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
  realtimeDebounceTimer = undefined;
}

function scheduleRealtimeCatchUp(): void {
  clearRealtimeDebounceTimer();
  realtimeDebounceTimer = setTimeout(() => {
    realtimeDebounceTimer = undefined;
    requestAutomaticStateSync();
  }, REALTIME_DEBOUNCE_MS);
}

function realtimeWanted(): boolean {
  return (
    getPref("syncMode") === "automatic" &&
    automaticSyncUsesRealtime() &&
    hostedSyncIsConfigured()
  );
}

const channel = createRealtimeChannel({
  table: SNAPSHOT_TABLE,
  event: "*",
  name: () =>
    `citation-tracker-snapshots-${currentSyncDeviceId() || "pending"}`,
  connection: hostedRealtimeConnection,
  message(payload) {
    if (shouldTriggerRealtimeCatchUp(payload, currentSyncDeviceId()))
      scheduleRealtimeCatchUp();
  },
  connected: requestAutomaticStateSync,
  wanted: realtimeWanted,
  status: setRealtimeStatus,
});

export function startRealtimeStateSync(): void {
  if (citationHistoryRecoveryPending()) return;
  if (!realtimeWanted()) {
    stopRealtimeStateSync();
    return;
  }
  clearRealtimeDebounceTimer();
  channel.start();
}

export function stopRealtimeStateSync(): void {
  clearRealtimeDebounceTimer();
  channel.stop();
}
