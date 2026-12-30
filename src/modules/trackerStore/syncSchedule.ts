/**
 * When a cycle of the synchronization runs (scheduleContract.ts). One place sets the
 * next regular cycle or retry, by what the client tells of the operation that ended,
 * whoever asked for it. Whatever is missed here, the regular cycle brings.
 */
import { realtimeReconnectDelayMs } from "../realtimeChannel";
import { yieldThread } from "./database";
import type { SyncSchedule, SyncScheduleEnvironment } from "./scheduleContract";

const FIRST_CYCLE_MS = 10_000;
const REST_MS = 15 * 60_000;
const AFTER_LAST_CHANGE_MS = 300;
const AFTER_FIRST_CHANGE_MS = 2_000;
/** A pass of the checks takes a success as recent as this for the present state. */
const FRESH_MS = 60_000;

export function createSyncSchedule(
  environment: SyncScheduleEnvironment,
): SyncSchedule {
  const { sync, settings, timers, now } = environment;
  let stopped = false;

  /** The regular cycle or the retry. */
  let next: { timer: unknown } | undefined;
  /** How many failures in a row. */
  let failures = 0;
  /** The operations of the client that are accounted for. */
  let ended = sync.status.ended;
  /** Changes made here that no cycle was asked for yet. */
  let changes: { timer: unknown; first: number } | undefined;
  /** A change or a notice came during an operation that began after a failure, and
   * that may have looked before it. */
  let late = false;
  let notices: { handle?: { stop(): void } } | undefined;
  let automatic = settings.automatic();
  let signedIn = settings.signedIn();
  /** Ends the waits of the passes of the checks. */
  const waits = new Set<() => void>();

  const on = () => !stopped && automatic && sync.status.linked !== false;

  function clearNext(): void {
    if (next) timers.clear(next.timer);
    next = undefined;
  }

  function clearChanges(): void {
    if (changes) timers.clear(changes.timer);
    changes = undefined;
  }

  function ask(revision?: number): void {
    void sync.syncNow(revision);
  }

  function askIn(ms: number): void {
    clearNext();
    next = {
      timer: timers.set(() => {
        next = undefined;
        ask();
      }, ms),
    };
  }

  /** While a problem lasts only the retry asks: it sends and fetches everything. */
  function askUnlessFailing(revision?: number): void {
    const { problem, running } = sync.status;
    if (!problem) ask(revision);
    else late ||= running;
  }

  function changed(): void {
    if (!on() || sync.status.linked !== true) return;
    const first = changes?.first ?? now();
    clearChanges();
    const ms = Math.min(
      AFTER_LAST_CHANGE_MS,
      first + AFTER_FIRST_CHANGE_MS - now(),
    );
    changes = {
      first,
      timer: timers.set(
        () => {
          changes = undefined;
          askUnlessFailing();
        },
        Math.max(0, ms),
      ),
    };
  }

  function openNotices(): void {
    const mine: typeof notices = {};
    notices = mine;
    mine.handle = environment.notices({
      connected: () => {
        if (notices === mine) ask();
      },
      unavailable: () => {
        if (notices === mine) closeNotices();
      },
      changed: (revision) => {
        if (notices === mine) askUnlessFailing(revision ?? undefined);
      },
    });
  }

  function closeNotices(): void {
    const closed = notices;
    notices = undefined;
    closed?.handle?.stop();
  }

  /** After every change of the settings, of the session and of the status. */
  function look(): void {
    if (stopped) return;
    const { status } = sync;
    const turnedOn = !automatic && settings.automatic();
    const arrived = !signedIn && settings.signedIn();
    automatic = settings.automatic();
    signedIn = settings.signedIn();

    if (!on()) {
      clearNext();
      clearChanges();
      failures = 0;
    }
    if (!status.running && status.ended !== ended) {
      ended = status.ended;
      if (!status.problem) failures = 0;
      if (on())
        askIn(status.problem ? realtimeReconnectDelayMs(failures++) : REST_MS);
      if (on() && late && !status.problem) ask();
      late = false;
    }
    if (on() && signedIn && status.linked === true) {
      if (!notices) openNotices();
    } else closeNotices();
    // A session that a running operation restores itself needs no other one.
    if (on() && (turnedOn || (arrived && status.problem && !status.running)))
      ask();
  }

  /** Until the client tells the end of an operation, or nobody waits any more. */
  function operationEnded(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        unsubscribe();
        waits.delete(end);
        signal.removeEventListener("abort", end);
        resolve();
      };
      const unsubscribe = sync.subscribe(({ running }) => {
        if (!running) end();
      });
      waits.add(end);
      signal.addEventListener("abort", end);
    });
  }

  const subscriptions = [
    sync.subscribe(look),
    settings.subscribe(look),
    environment.changes(changed),
  ];
  if (on()) askIn(FIRST_CYCLE_MS);

  return {
    syncNow() {
      if (stopped) return Promise.resolve();
      failures = 0;
      clearNext();
      return sync.syncNow();
    },

    async beforeChecks(signal) {
      // An operation that was just asked for tells of itself only in a moment, as does
      // the one after an operation that ends.
      await yieldThread();
      const over = () => stopped || signal.aborted;
      if (over()) return;
      const { running, linked, problem, lastSuccess } = sync.status;
      if (!running) {
        const fresh =
          lastSuccess !== null && Math.abs(now() - lastSuccess) < FRESH_MS;
        if (!on() || linked !== true || problem || fresh) return;
        ask();
      }
      do {
        await operationEnded(signal);
        await yieldThread();
      } while (!over() && sync.status.running);
    },

    stop() {
      if (stopped) return;
      stopped = true;
      clearNext();
      clearChanges();
      closeNotices();
      for (const end of subscriptions) end();
      for (const end of [...waits]) end();
      sync.stop();
    },
  };
}
