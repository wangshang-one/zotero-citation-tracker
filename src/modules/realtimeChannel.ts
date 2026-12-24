/**
 * One table over Supabase Realtime: connects, connects again after a break, and hands
 * on what changes. What for is the caller's (`RealtimeChannelOptions`).
 */
import {
  REALTIME_SUBSCRIBE_STATES,
  RealtimeClient,
  type RealtimeChannel,
  type WebSocketLikeConstructor,
} from "@supabase/realtime-js";
import { SupabaseSyncError } from "./supabaseSyncTypes";
import type {
  RealtimeChannelHandle,
  RealtimeChannelOptions,
} from "./trackerStore/scheduleContract";

const RECONNECT_DELAYS_MS = [5_000, 15_000, 60_000, 300_000];

/** The steps after failures, here and between the cycles of the synchronization. */
export function realtimeReconnectDelayMs(attempt: number): number {
  const index = Math.max(0, Math.floor(attempt));
  return RECONNECT_DELAYS_MS[Math.min(index, RECONNECT_DELAYS_MS.length - 1)];
}

export function shouldRetryRealtimeConnection(error: unknown): boolean {
  if (!(error instanceof SupabaseSyncError)) return true;
  return error.kind === "network" || error.kind === "server";
}

/** The revision of a changed account; null when the message has no usable one. */
export function noticedRevision(payload: { new?: unknown }): number | null {
  const { revision } = (payload.new ?? {}) as { revision?: unknown };
  return Number.isSafeInteger(revision) && (revision as number) > 0
    ? (revision as number)
    : null;
}

class TransportUnavailableError extends Error {
  constructor() {
    super("Zotero WebSocket constructor is unavailable.");
    this.name = "TransportUnavailableError";
  }
}

function zoteroWebSocketTransport(): WebSocketLikeConstructor {
  const mainWindow = Zotero.getMainWindow() as
    (Window & { WebSocket?: WebSocketLikeConstructor }) | undefined;
  const transport = mainWindow?.WebSocket;
  if (typeof transport === "function") return transport;
  throw new TransportUnavailableError();
}

const logged = (error: unknown) => Zotero.logError(error as Error);

export function createRealtimeChannel(
  options: RealtimeChannelOptions,
): RealtimeChannelHandle {
  /** Of the present connection. What an earlier one still does counts no more. */
  let version = 0;
  let client: RealtimeClient | undefined;
  let channel: RealtimeChannel | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;

  function clearReconnectTimer(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }

  function disposeConnection(): void {
    const [oldChannel, oldClient] = [channel, client];
    channel = undefined;
    client = undefined;
    void oldChannel?.unsubscribe().catch(logged);
    void oldClient?.disconnect().catch(logged);
  }

  function open(renew: boolean): void {
    const mine = ++version;
    disposeConnection();
    options.status?.("connecting");
    void connect(mine, renew);
  }

  function scheduleReconnect(mine: number): void {
    if (reconnectTimer || mine !== version || !options.wanted()) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (mine === version) open(true);
    }, realtimeReconnectDelayMs(attempt++));
  }

  async function connect(mine: number, renew: boolean): Promise<void> {
    try {
      const connection = await options.connection(renew);
      if (mine !== version) return;
      const opened = new RealtimeClient(
        `${connection.projectUrl.replace(/\/$/, "")}/realtime/v1`,
        {
          params: { apikey: connection.publishableKey },
          // Bundled modules execute in Zotero's privileged sandbox, where the
          // SDK cannot reliably discover a DOM WebSocket from globalThis.
          transport: zoteroWebSocketTransport(),
          worker: false,
          accessToken: async () => {
            if (mine !== version) return null;
            try {
              return (await options.connection()).accessToken;
            } catch (error) {
              logged(error);
              return null;
            }
          },
        },
      );
      await opened.setAuth(connection.accessToken);
      if (mine !== version) {
        await opened.disconnect();
        return;
      }
      client = opened;
      channel = opened.channel(options.name()).on(
        "postgres_changes",
        {
          event: options.event as "*",
          schema: "public",
          table: options.table,
        },
        (payload) => {
          if (mine === version) options.message(payload);
        },
      );
      channel.subscribe((status, error) => {
        if (mine !== version) return;
        if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
          clearReconnectTimer();
          attempt = 0;
          options.status?.("connected");
          options.connected();
          return;
        }
        if (status === REALTIME_SUBSCRIBE_STATES.CLOSED)
          options.status?.("disconnected");
        else {
          options.status?.(
            "error",
            status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT
              ? "connection-timeout"
              : "subscription-rejected",
          );
          logged(
            error || new Error(`Supabase Realtime subscription ${status}.`),
          );
        }
        scheduleReconnect(mine);
      });
    } catch (error) {
      if (mine !== version) return;
      const noTransport = error instanceof TransportUnavailableError;
      options.status?.(
        "error",
        noTransport ? "transport-unavailable" : "connection-failed",
      );
      logged(error);
      if (!noTransport && shouldRetryRealtimeConnection(error))
        scheduleReconnect(mine);
    }
  }

  function end(): void {
    version++;
    clearReconnectTimer();
    attempt = 0;
    disposeConnection();
  }

  return {
    start() {
      end();
      open(false);
    },
    stop() {
      end();
      options.status?.("disabled");
    },
  };
}
