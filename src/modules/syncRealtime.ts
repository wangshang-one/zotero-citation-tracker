import { citationHistoryRecoveryPending } from "./citationState";
import {
  REALTIME_SUBSCRIBE_STATES,
  RealtimeClient,
  type RealtimeChannel,
  type RealtimePostgresChangesPayload,
  type WebSocketLikeConstructor,
} from "@supabase/realtime-js";
import { getPref } from "../utils/prefs";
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
import { SupabaseSyncError } from "./supabaseSyncClient";

const REALTIME_DEBOUNCE_MS = 300;
const REALTIME_RECONNECT_DELAYS_MS = [5_000, 15_000, 60_000, 300_000];
const SNAPSHOT_TABLE = "citation_tracker_snapshots";

interface SnapshotChangeRow {
  device_id?: unknown;
}

let lifecycleVersion = 0;
let realtimeClient: RealtimeClient | undefined;
let realtimeChannel: RealtimeChannel | undefined;
let realtimeDebounceTimer: ReturnType<typeof setTimeout> | undefined;
let realtimeReconnectTimer: ReturnType<typeof setTimeout> | undefined;
let realtimeReconnectAttempt = 0;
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

export function realtimeReconnectDelayMs(attempt: number): number {
  const index = Math.max(0, Math.floor(attempt));
  return REALTIME_RECONNECT_DELAYS_MS[
    Math.min(index, REALTIME_RECONNECT_DELAYS_MS.length - 1)
  ];
}

export function shouldRetryRealtimeConnection(error: unknown): boolean {
  if (!(error instanceof SupabaseSyncError)) return true;
  return error.kind === "network" || error.kind === "server";
}

function scheduleRealtimeCatchUp(): void {
  if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
  realtimeDebounceTimer = setTimeout(() => {
    realtimeDebounceTimer = undefined;
    requestAutomaticStateSync();
  }, REALTIME_DEBOUNCE_MS);
}

function disposeRealtimeResources(): void {
  if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
  realtimeDebounceTimer = undefined;
  const channel = realtimeChannel;
  const client = realtimeClient;
  realtimeChannel = undefined;
  realtimeClient = undefined;
  if (channel) {
    void channel
      .unsubscribe()
      .catch((error: unknown) => Zotero.logError(error as Error));
  }
  if (client) {
    void client
      .disconnect()
      .catch((error: unknown) => Zotero.logError(error as Error));
  }
}

function clearRealtimeReconnectTimer(): void {
  if (realtimeReconnectTimer) clearTimeout(realtimeReconnectTimer);
  realtimeReconnectTimer = undefined;
}

function scheduleRealtimeReconnect(version: number): void {
  if (
    realtimeReconnectTimer ||
    version !== lifecycleVersion ||
    getPref("syncMode") !== "automatic" ||
    !automaticSyncUsesRealtime() ||
    !hostedSyncIsConfigured()
  ) {
    return;
  }
  const delay = realtimeReconnectDelayMs(realtimeReconnectAttempt);
  realtimeReconnectAttempt += 1;
  realtimeReconnectTimer = setTimeout(() => {
    realtimeReconnectTimer = undefined;
    if (version !== lifecycleVersion) return;
    const nextVersion = ++lifecycleVersion;
    disposeRealtimeResources();
    setRealtimeStatus("connecting");
    void connectRealtime(nextVersion, true);
  }, delay);
}

function zoteroWebSocketTransport(): WebSocketLikeConstructor {
  const mainWindow = Zotero.getMainWindow() as
    (Window & { WebSocket?: WebSocketLikeConstructor }) | undefined;
  const transport = mainWindow?.WebSocket;
  if (typeof transport === "function") return transport;
  throw new Error("Zotero WebSocket constructor is unavailable.");
}

async function connectRealtime(
  version: number,
  forceRefresh = false,
): Promise<void> {
  try {
    const connection = await hostedRealtimeConnection(forceRefresh);
    if (version !== lifecycleVersion) return;

    const client = new RealtimeClient(
      `${connection.projectUrl.replace(/\/$/, "")}/realtime/v1`,
      {
        params: { apikey: connection.publishableKey },
        // Bundled modules execute in Zotero's privileged sandbox, where the
        // SDK cannot reliably discover a DOM WebSocket from globalThis.
        transport: zoteroWebSocketTransport(),
        worker: false,
        accessToken: async () => {
          try {
            return (await hostedRealtimeConnection()).accessToken;
          } catch (error) {
            Zotero.logError(error as Error);
            return null;
          }
        },
      },
    );
    await client.setAuth(connection.accessToken);
    if (version !== lifecycleVersion) {
      await client.disconnect();
      return;
    }

    const localDeviceId = currentSyncDeviceId();
    const channel = client
      .channel(`citation-tracker-snapshots-${localDeviceId || "pending"}`)
      .on<SnapshotChangeRow>(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: SNAPSHOT_TABLE,
        },
        (payload: RealtimePostgresChangesPayload<SnapshotChangeRow>) => {
          const currentDeviceId = currentSyncDeviceId();
          if (shouldTriggerRealtimeCatchUp(payload, currentDeviceId)) {
            scheduleRealtimeCatchUp();
          }
        },
      );

    realtimeClient = client;
    realtimeChannel = channel;
    channel.subscribe((status, error) => {
      if (version !== lifecycleVersion) return;
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
        clearRealtimeReconnectTimer();
        realtimeReconnectAttempt = 0;
        setRealtimeStatus("connected");
        requestAutomaticStateSync();
        return;
      }
      if (status === REALTIME_SUBSCRIBE_STATES.CLOSED) {
        setRealtimeStatus("disconnected");
        scheduleRealtimeReconnect(version);
        return;
      }
      if (
        status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR ||
        status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT
      ) {
        setRealtimeStatus(
          "error",
          status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT
            ? "connection-timeout"
            : "subscription-rejected",
        );
        Zotero.logError(
          error || new Error(`Supabase Realtime subscription ${status}.`),
        );
        scheduleRealtimeReconnect(version);
      }
    });
  } catch (error) {
    if (version === lifecycleVersion) {
      setRealtimeStatus(
        "error",
        error instanceof Error &&
          error.message.includes("WebSocket constructor is unavailable")
          ? "transport-unavailable"
          : "connection-failed",
      );
      Zotero.logError(error as Error);
      if (
        realtimeFailure !== "transport-unavailable" &&
        shouldRetryRealtimeConnection(error)
      ) {
        scheduleRealtimeReconnect(version);
      }
    }
  }
}

export function startRealtimeStateSync(): void {
  if (citationHistoryRecoveryPending()) return;
  const version = ++lifecycleVersion;
  clearRealtimeReconnectTimer();
  realtimeReconnectAttempt = 0;
  disposeRealtimeResources();
  if (
    getPref("syncMode") !== "automatic" ||
    !automaticSyncUsesRealtime() ||
    !hostedSyncIsConfigured()
  ) {
    setRealtimeStatus("disabled");
    return;
  }
  setRealtimeStatus("connecting");
  void connectRealtime(version);
}

export function stopRealtimeStateSync(): void {
  lifecycleVersion += 1;
  clearRealtimeReconnectTimer();
  realtimeReconnectAttempt = 0;
  disposeRealtimeResources();
  setRealtimeStatus("disabled");
}
