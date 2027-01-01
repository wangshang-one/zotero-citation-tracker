/**
 * When a cycle of the synchronization runs, stage 2 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md. What a cycle does is syncContract.ts's.
 *
 * Entry points:
 * - `createSyncSchedule(environment: SyncScheduleEnvironment): SyncSchedule` in
 *   `syncSchedule.ts` beside this file. It keeps nothing global.
 * - `synchronizeTracker(runtime: TrackerRuntime, deviceId: string): TrackerSync` in
 *   `syncProduction.ts` beside this file: the client and the schedule on the user's
 *   account, preferences and Realtime connection. The production environment hands it
 *   to the runtime as `RuntimeEnvironment.synchronize`.
 * - `trackerSync(): TrackerSync | undefined` in `runtime.ts`: what `synchronize` of the
 *   active runtime answered.
 * - `createRealtimeChannel(options: RealtimeChannelOptions): RealtimeChannelHandle` in
 *   `src/modules/realtimeChannel.ts`, and there
 *   `noticedRevision(payload: { new?: unknown }): number | null`: the revision of a
 *   changed account, a safe integer above 0; null for anything else.
 * - `setAutomaticCheckCoordination(coordination: CheckCoordination | undefined): void`
 *   in the scheduler.
 *   `synchronizeTracker` calls it, and its `stop` takes the coordination away again.
 *
 * The order of a pass of the checks: drawn with `Math.random` from the due papers, the
 * oldest last check first, by exchanging from the end (Fisher-Yates), so that a test can
 * give it.
 *
 * When a paper is asked for (`automaticCheck.ts`), one question gives
 * its time or never, and the wake, the list of a pass and the look before each request
 * all use it. Never without a usable DOI, and not before the recheck date of one that
 * OpenAlex does not know. Within that the first that applies: a DOI changed here, at
 * once; a kept failure later than the last check, or of the kind `authentication`, at
 * its retry, or never while it needs the user; no complete check, at once; the last
 * check + interval. While `CheckCoordination.active`, `delayMs` comes on top of all but
 * the first, except for a paper that became new here other than by a page (`apply`).
 *
 * Events make no paper due. A paper that is new in the monitored set, also by a page, or
 * has another DOI, loses its kept failure and wakes a pass in 3 s. "DOI changed" ends
 * when an attempt that began after it has ended, with any result or a recorded failure.
 * `restartAutomaticCitationChecks` keeps what the events have left,
 * `stopAutomaticCitationChecks` ends it. Only a forced pass, the user's Check Now, asks
 * for papers that are not due; one that cannot run at once waits as one request, with
 * its papers and its force, until it can.
 *
 * Any other failure that is not later than the last check is over: it decides nothing
 * any more, and the next reconciliation of the monitored set or the next pass that
 * begins deletes it and sets the wake anew.
 *
 * What holds for OpenAlex as a whole. A request for a paper that ends with `network`,
 * `server` or `rate-limit` and stops the pass sets one wait, a lower bound of every time
 * above, "3 s" included: 5, 15, 30, 60, 180, then 360 min, by the number of such failures
 * since the citation list of a paper last came, complete or not. For a rate limit its own
 * pause holds as well. A failure during the wait changes nothing. It ends at its time,
 * with a successful response or a 404 to any request made here with the present key, which
 * wakes a pass in 3 s, and with `restartAutomaticCitationChecks` or
 * `stopAutomaticCitationChecks`; not with the notice that the monitored set is known
 * again. The probe of the health and Check Now do not wait for it. The settings page
 * names no retry before its end. The pause after a refused key ends with a successful
 * response to the present key or when another key is stored; the failures of the kind
 * `authentication` go with it, also while checks are by hand, and a pass wakes in 3 s.
 *
 * A pass that finds nothing due does not write `autoCheckLastAttempt`.
 *
 * A timer is set for at most 2^31 - 1 ms, then again: a longer one would be due at once.
 *
 * A lookup for the present DOI records its work in coverage. If coverage already
 * confirms that DOI for the list's `seed`, a lookup that finds a different work
 * fails and preserves the coverage and visible list. Otherwise a mismatch between
 * the present DOI's coverage and the list's `seed` excludes the paper from checking
 * and automatic lookups until the DOI changes or the user rechecks it.
 * At write admission the lookup checks the item's current DOI and the stored binding.
 * A fetched citation result is refused if matching coverage names another work
 * when its check write is admitted. New-citation notices omit such papers.
 *
 * Members of present interfaces:
 * - `SyncStatus.ended: number`: how many operations have ended that asked the server or
 *   failed. Any other operation leaves it. `lastSuccess` is null after the link has
 *   changed; linking the account that is linked already keeps it.
 * - `TrackerRuntime.onLocalChange(listener: () => void): () => void`: called after the
 *   commit of a `write`, `recordCheck`, `mark` or `moveLibrary` that changed a row, also
 *   when the reread after it fails and the method rejects. No other method calls it.
 * - `RuntimeEnvironment.synchronize?(runtime: TrackerRuntime, deviceId: string):
 *   { stop(): void }`: called last in a start, with the active runtime and the answer of
 *   `readDeviceId` for the environment's `store`, which the start reads before, because
 *   `synchronize` cannot wait. `stopTrackerRuntime` calls `stop` before it closes the
 *   admission. When `synchronize` throws, the runtime runs without it and the error is
 *   logged.
 * - `hostedAccountIsConfigured(): boolean` in `src/modules/supabaseRuntime.ts`.
 */
import type { SupabaseSyncSession } from "../supabaseSyncTypes";
import type { StoreSync } from "./syncContract";

/** What the open notices of the signed-in user tell. */
export interface NoticeHandlers {
  /** The subscription stands, for the first time or again. */
  connected(): void;
  /** No window can supply a socket. The channel has stopped retrying. */
  unavailable(): void;
  /** The account has this revision now. Null: a message without a usable one. */
  changed(revision: number | null): void;
}

/** What the schedule needs from outside. Tests replace all of it. */
export interface SyncScheduleEnvironment {
  sync: StoreSync;
  /** `TrackerRuntime.onLocalChange`. Returns the end of the subscription. */
  changes(listener: () => void): () => void;
  /** Opens the notices for the user who is signed in now. */
  notices(handlers: NoticeHandlers): { stop(): void };
  settings: {
    /** `syncMode` is "automatic". */
    automatic(): boolean;
    signedIn(): boolean;
    /** Called after every change of the two. Returns the end of the subscription. */
    subscribe(listener: () => void): () => void;
  };
  timers: {
    set(action: () => void, ms: number): unknown;
    clear(handle: unknown): void;
  };
  /** Current time in milliseconds. */
  now(): number;
}

export interface SyncSchedule {
  /** The user's button: begins the steps after failures anew and runs one cycle. It
   * resolves as `StoreSync.syncNow` does. */
  syncNow(): Promise<void>;
  /**
   * Before an automatic pass of the checks: resolves when the synchronization stands
   * still. It waits for the end of a running operation, whoever asked for it, also when
   * `syncMode` is "manual" and however long it takes; `signal` and `stop` end the wait.
   * With nothing running it begins a cycle and waits for it, except when the
   * synchronization is off, while a step waits after a failure, or when the last cycle
   * that asked the server for this link ended without a problem less than 60 s ago:
   * then it resolves at once. It never rejects.
   */
  beforeChecks(signal: AbortSignal): Promise<void>;
  /** Ends the timers, the notices and the subscriptions, then `sync`. Every later
   * call does nothing. */
  stop(): void;
}

/** What the settings page and the runtime get. */
export interface TrackerSync {
  readonly sync: StoreSync;
  readonly schedule: SyncSchedule;
  /** Restores the saved session, also for a store that is manual or not linked.
   * Without one it resolves and nobody is signed in. It asks neither the store nor the
   * functions of the synchronization. */
  restoreSession(): Promise<void>;
  /** Ends the schedule, and with it the client. */
  stop(): void;
}

/** What the automatic checks need to share the work with other computers. */
export interface CheckCoordination {
  /** The store is linked and `syncMode` is "automatic". False until the first cycle
   * has found the link. */
  active(): boolean;
  /** `SyncSchedule.beforeChecks`, for every automatic pass, whatever `active` says. The
   * pass reads all it decides on afterwards, once the reconciliation of what came has
   * run or has failed. A Check Now does not wait: it gives up a pass that does. */
  beforeChecks(signal: AbortSignal): Promise<void>;
  /** How long a paper that falls due waits while `active`: from its due time, the start
   * of the plugin or, when a page turned it on, the arrival of that page, whichever is
   * latest. The arrival is not kept over a start. Drawn once per start, evenly from 0 to
   * 10 min. */
  delayMs: number;
}

export type RealtimeSyncStatus =
  "disabled" | "connecting" | "connected" | "disconnected" | "error";
export type RealtimeSyncFailure =
  | "transport-unavailable"
  | "connection-timeout"
  | "subscription-rejected"
  | "connection-failed";

/** One table over Supabase Realtime. */
export interface RealtimeChannelOptions {
  table: string;
  event: "*" | "INSERT" | "UPDATE" | "DELETE";
  /** The name of the channel, asked for at every connection. */
  name(): string;
  /** Whom to connect as. `renew` asks for a new token. */
  connection(renew?: boolean): Promise<{
    projectUrl: string;
    publishableKey: string;
    accessToken: string;
    userId?: SupabaseSyncSession["userId"];
  }>;
  /** A change of the table: the rows as the library gives them. */
  message(payload: { new?: unknown; old?: unknown }): void;
  /** The subscription stands, for the first time or again. */
  connected(): void;
  /** Whether a lost connection is to be made again. */
  wanted(): boolean;
  status?(status: RealtimeSyncStatus, failure?: RealtimeSyncFailure): void;
}

export interface RealtimeChannelHandle {
  /** Connects. Called again, it replaces the connection there is. */
  start(): void;
  /** Ends the connection and its timers. Nothing of `options` is called afterwards,
   * except `status` with "disabled" during the call. */
  stop(): void;
}
