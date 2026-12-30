/**
 * The synchronization as the plugin runs it (scheduleContract.ts): the client and its
 * schedule on the user's account, preferences and Realtime connection.
 */
import { config } from "../../../package.json";
import { getPref, setPref } from "../../utils/prefs";
import { setAutomaticCheckCoordination } from "../automaticCheck";
import { createRealtimeChannel, noticedRevision } from "../realtimeChannel";
import {
  getHostedSyncSessionState,
  hostedRealtimeConnection,
  restoreHostedSyncSession,
  subscribeHostedSyncSessionState,
} from "../supabaseRuntime";
import { defaultHttpRequest } from "../supabaseSyncTransport";
import { SupabaseSyncError } from "../supabaseSyncTypes";
import { SyncOperationCancelledError } from "../syncOperation";
import type { TrackerRuntime } from "./runtimeContract";
import type { NoticeHandlers, TrackerSync } from "./scheduleContract";
import { createStoreSync } from "./sync";
import type { SyncConnection, SyncMemory } from "./syncContract";
import { createSyncSchedule } from "./syncSchedule";

/** The longest time that a paper which falls due leaves to the other computers. */
const LONGEST_CHECK_DELAY_MS = 10 * 60_000;

const automatic = () => getPref("syncMode") === "automatic";

/** Null when nobody is signed in, or while somebody signs in or out. */
async function connection(renew?: boolean): Promise<SyncConnection | null> {
  try {
    return await hostedRealtimeConnection(renew);
  } catch (error) {
    if (
      error instanceof SyncOperationCancelledError ||
      (error instanceof SupabaseSyncError &&
        (error.kind === "authentication" || error.kind === "configuration"))
    )
      return null;
    throw error;
  }
}

const kept = {
  load(): SyncMemory | null {
    try {
      const memory = JSON.parse(
        getPref("trackerSyncMemory"),
      ) as SyncMemory | null;
      return typeof memory?.account?.id === "string" &&
        typeof memory.account.documentId === "string" &&
        Array.isArray(memory.conflicts) &&
        (memory.comparison === null ||
          typeof memory.comparison?.result === "string")
        ? memory
        : null;
    } catch {
      return null;
    }
  },
  save: (memory: SyncMemory) =>
    void setPref("trackerSyncMemory", JSON.stringify(memory)),
};

function subscribeSettings(listener: () => void): () => void {
  const observer = Zotero.Prefs.registerObserver(
    `${config.prefsPrefix}.syncMode`,
    listener,
    true,
  );
  const endSession = subscribeHostedSyncSessionState(listener);
  return () => {
    Zotero.Prefs.unregisterObserver(observer);
    endSession();
  };
}

function notices(handlers: NoticeHandlers): { stop(): void } {
  const channel = createRealtimeChannel({
    table: "zotero_craft_sync_accounts",
    // Row-level security does not hold for the message of a deletion, and an
    // insertion concerns nobody who is linked.
    event: "UPDATE",
    name: () => "zotero-craft-sync-accounts",
    connection: hostedRealtimeConnection,
    message: (payload) => handlers.changed(noticedRevision(payload)),
    connected: handlers.connected,
    status: (_, failure) => {
      if (failure === "transport-unavailable") handlers.unavailable();
    },
    wanted: automatic,
  });
  channel.start();
  return channel;
}

export function synchronizeTracker(
  runtime: TrackerRuntime,
  deviceId: string,
): TrackerSync {
  const now = () => Date.now();
  const sync = createStoreSync({
    store: runtime,
    connection,
    request: defaultHttpRequest,
    deviceId,
    kept,
    now,
  });
  const schedule = createSyncSchedule({
    sync,
    changes: (listener) => runtime.onLocalChange(listener),
    notices,
    settings: {
      automatic,
      signedIn: () => getHostedSyncSessionState() === "signed-in",
      subscribe: subscribeSettings,
    },
    timers: {
      set: (action, ms) => setTimeout(action, ms),
      clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    },
    now,
  });
  setAutomaticCheckCoordination({
    active: () => automatic() && sync.status.linked === true,
    beforeChecks: schedule.beforeChecks,
    delayMs: Math.random() * LONGEST_CHECK_DELAY_MS,
  });
  return {
    sync,
    schedule,
    async restoreSession() {
      await restoreHostedSyncSession();
    },
    stop() {
      setAutomaticCheckCoordination(undefined);
      schedule.stop();
    },
  };
}
