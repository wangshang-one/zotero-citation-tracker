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
/** A connection that breaks earlier counts as a failure. */
const LASTS_AFTER_MS = 60_000;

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

function zoteroWebSocketTransport(onUnload: () => void) {
  const mainWindow = Zotero.getMainWindow() as
    (Window & { WebSocket?: WebSocketLikeConstructor }) | undefined;
  if (
    !mainWindow ||
    mainWindow.closed ||
    typeof mainWindow.WebSocket !== "function"
  )
    throw new TransportUnavailableError();
  mainWindow.addEventListener("unload", onUnload, { once: true });
  return {
    WebSocket: mainWindow.WebSocket,
    release: () => mainWindow.removeEventListener("unload", onUnload),
  };
}

/** In place of the connection that the library still wants to make for one that was
 * given up: nobody would listen to it, and no stop would reach it. */
const closedSocket = () => ({ readyState: 3, send() {}, close() {} });

const logged = (error: unknown) => Zotero.logError(error as Error);

export function createRealtimeChannel(
  options: RealtimeChannelOptions,
): RealtimeChannelHandle {
  /** Of the present connection. What an earlier one still does counts no more. */
  let version = 0;
  let client: RealtimeClient | undefined;
  let channel: RealtimeChannel | undefined;
  let transport: ReturnType<typeof zoteroWebSocketTransport> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  /** Runs while the present connection has not lasted yet. */
  let youngTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;

  function clearReconnectTimer(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }

  function clearYoungTimer(): void {
    if (youngTimer) clearTimeout(youngTimer);
    youngTimer = undefined;
  }

  function disposeConnection(): void {
    clearYoungTimer();
    transport?.release();
    transport = undefined;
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
      // Zotero can destroy a window's socket without a close event. Retire
      // the client too, so the next attempt borrows from a surviving window.
      transport = zoteroWebSocketTransport(() => {
        if (mine !== version) return;
        const next = ++version;
        clearReconnectTimer();
        disposeConnection();
        options.status?.("disconnected");
        scheduleReconnect(next);
      });
      const opened = new RealtimeClient(
        `${connection.projectUrl.replace(/\/$/, "")}/realtime/v1`,
        {
          params: { apikey: connection.publishableKey },
          // Bundled modules execute in Zotero's privileged sandbox, where the
          // SDK cannot reliably discover a DOM WebSocket from globalThis.
          transport: function (address: string, protocols?: string[]) {
            return mine === version && transport
              ? new transport.WebSocket(address, protocols)
              : closedSocket();
          } as unknown as WebSocketLikeConstructor,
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
      channel = opened
        .channel(options.name(), {
          // Else "subscribed" can come before the server listens to the table, and
          // what `connected` reads would not cover the changes in between.
          config: { postgres_changes_options: { wait: true } },
        })
        .on(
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
          clearYoungTimer();
          youngTimer = setTimeout(() => {
            youngTimer = undefined;
            attempt = 0;
          }, LASTS_AFTER_MS);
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
        if (mine !== version) return;
        if (youngTimer) {
          // The library would join again after a second, each time anew.
          version++;
          disposeConnection();
        }
        scheduleReconnect(version);
      });
    } catch (error) {
      if (mine !== version) return;
      const next = ++version;
      disposeConnection();
      const noTransport = error instanceof TransportUnavailableError;
      options.status?.(
        "error",
        noTransport ? "transport-unavailable" : "connection-failed",
      );
      logged(error);
      if (!noTransport && shouldRetryRealtimeConnection(error))
        scheduleReconnect(next);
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
