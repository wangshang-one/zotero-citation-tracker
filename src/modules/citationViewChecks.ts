import {
  OpenAlexRequestCancelledError,
  type OpenAlexPagingProgress,
} from "./openalex";
import type { ItemCitationCheckResult } from "./doi";
import { subscribeToCitationUiChanges } from "./citationUiInvalidation";
import {
  subscribeTrackerAvailability,
  trackerMonitoringSnapshot,
  trackerPaperMonitored,
} from "./trackerStoreAccess";

export interface CitationViewCheckProgress extends OpenAlexPagingProgress {
  phase?: "waiting" | "running";
}
type Progress = (value: CitationViewCheckProgress) => void;
interface SharedCheck<T> {
  controller: AbortController;
  consumers: Set<Progress>;
  lastProgress?: CitationViewCheckProgress;
  promise: Promise<T>;
}

/** Shares equivalent UI refreshes, while each view owns only its subscription. */
export class CitationViewChecks<T> {
  private active = new Map<string, SharedCheck<T>>();
  constructor(private createController: () => AbortController) {}
  run(
    key: string,
    execute: (progress: Progress, signal: AbortSignal) => Promise<T>,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<T> {
    if (signal.aborted)
      return Promise.reject(new OpenAlexRequestCancelledError());
    let entry = this.active.get(key);
    if (!entry) {
      entry = {
        controller: this.createController(),
        consumers: new Set(),
        promise: undefined as unknown as Promise<T>,
      };
      const current = entry;
      this.active.set(key, current);
      current.promise = Promise.resolve()
        .then(() => {
          if (current.controller.signal.aborted)
            throw new OpenAlexRequestCancelledError();
          return execute((value) => {
            current.lastProgress = value;
            for (const listener of current.consumers) {
              try {
                listener(value);
              } catch {
                /* Display failure cannot fail a check. */
              }
            }
          }, current.controller.signal);
        })
        .finally(() => {
          if (this.active.get(key) === current) this.active.delete(key);
        });
    }
    const current = entry;
    const listener: Progress = (value) => progress(value);
    current.consumers.add(listener);
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (success: boolean, value: unknown) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", cancel);
        current.consumers.delete(listener);
        if (success) resolve(value as T);
        else reject(value);
      };
      const cancel = () => {
        finish(false, new OpenAlexRequestCancelledError());
        if (!current.consumers.size) {
          current.controller.abort();
          if (this.active.get(key) === current) this.active.delete(key);
        }
      };
      signal.addEventListener("abort", cancel, { once: true });
      current.promise.then(
        (value) => finish(true, value),
        (error) => finish(false, error),
      );
      if (current.lastProgress) {
        try {
          listener(current.lastProgress);
        } catch {
          /* Isolated view. */
        }
      }
      if (signal.aborted) cancel();
    });
  }
}

/** Settles once it is known which papers are monitored. Both notices tell the
 views through the store gateway. */
async function monitoredSetKnown(signal: AbortSignal): Promise<void> {
  const known = () => !trackerMonitoringSnapshot().pending;
  if (known()) return;
  await new Promise<void>((resolve, reject) => {
    const end = (settle: () => void) => {
      signal.removeEventListener("abort", cancel);
      for (const stop of stops) stop();
      settle();
    };
    const cancel = () => end(() => reject(new OpenAlexRequestCancelledError()));
    const noticed = () => {
      if (known()) end(resolve);
    };
    const stops = [
      subscribeTrackerAvailability(noticed),
      subscribeToCitationUiChanges(noticed),
    ];
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
}

const shared = new CitationViewChecks<ItemCitationCheckResult | undefined>(
  () => {
    const Constructor = ztoolkit.getGlobal(
      "AbortController",
    ) as typeof AbortController;
    return new Constructor();
  },
);
/** Checks a monitored paper on request, rechecking the DOI if it names a
 * different work. Whether it is monitored is asked when its turn
 * has come (design S2): until that is known the check waits, and a paper that
 * is not monitored any more has no result. */
export function refreshCitationFromView(
  item: Zotero.Item,
  progress: Progress,
  signal: AbortSignal,
): Promise<ItemCitationCheckResult | undefined> {
  return shared.run(
    `${item.libraryID}:${item.key}`,
    async (onProgress, sharedSignal) => {
      const { fetchItemCitationCheck } = await import("./doi");
      const phase = (name: "waiting" | "running") =>
        onProgress({ page: 0, loaded: 0, total: 0, phase: name });
      for (;;) {
        await monitoredSetKnown(sharedSignal);
        let unknown = false as boolean;
        const result = await fetchItemCitationCheck(
          item,
          onProgress,
          sharedSignal,
          () => {
            const monitored = trackerPaperMonitored(item);
            unknown = monitored === "unknown";
            if (monitored === true) phase("running");
            return monitored === true;
          },
          true,
        );
        if (result || !unknown) return result;
        phase("waiting");
      }
    },
    progress,
    signal,
  );
}
