import { createZoteroAbortController } from "./zoteroRuntime";
import {
  TrackerReadError,
  type TrackerReadFacade,
  type TrackerReadItem,
  type TrackerReadRevision,
} from "./trackerReadFacade";
export const TRACKER_READ_CONTRACT = "tracker.read.api.v1";
export const TRACKER_READ_TOPIC = "zotero-citation-tracker-read-lifecycle";
export const TRACKER_READ_CAPABILITIES = Object.freeze([
  "tracker.records.read",
  "tracker.details.read",
  "tracker.relations.read",
] as const);
export type TrackerReadQuery =
  | { kind: "records"; offset: number; limit: number }
  | { kind: "detail"; item: TrackerReadItem }
  | {
      kind: "relations";
      item: TrackerReadItem;
      direction: "citations" | "references";
      offset: number;
      limit: number;
    };
/** What the handle reads from: the facade over the JSON state, or under the
 * tracker store switch the one over the store (`trackerReadStore.ts`). */
export type TrackerReadSource = Pick<
  TrackerReadFacade,
  "stamp" | "rows" | "detail" | "relations" | "monitoringCoverage" | "dispose"
>;

/** Source-owned handle. Local cooperative API, not an authentication boundary. */
export function createTrackerReadAPI(
  facade: TrackerReadSource,
  runtimeEpoch: string,
) {
  if (!/^[a-f0-9]{32}$/.test(runtimeEpoch))
    throw new TrackerReadError("INVALID_INPUT");
  let disposed = false;
  const abort = createZoteroAbortController();
  const listeners = new Set<() => void>();
  function stamp() {
    if (disposed) throw new TrackerReadError("PROVIDER_UNAVAILABLE");
    const stamp = facade.stamp();
    if (stamp.state !== "ready")
      throw new TrackerReadError(
        stamp.state === "corrupt"
          ? "SOURCE_CORRUPT"
          : stamp.state === "recovery-required"
            ? "SOURCE_RECOVERY_REQUIRED"
            : "PROVIDER_UNAVAILABLE",
      );
    if (stamp.revision.runtimeEpoch !== runtimeEpoch)
      throw new TrackerReadError("STATE_CHANGED");
    return Object.freeze({ ...stamp.revision });
  }
  return Object.freeze({
    contract: TRACKER_READ_CONTRACT,
    capabilities: TRACKER_READ_CAPABILITIES,
    runtimeEpoch,
    get disposed() {
      return disposed;
    },
    stamp,
    onDispose(listener: () => void) {
      if (disposed) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async read(
      query: TrackerReadQuery,
      revision: TrackerReadRevision,
      signal: AbortSignal,
      maxBytes: number,
      assertAuthorized: () => void,
    ) {
      if (typeof assertAuthorized !== "function")
        throw new TrackerReadError("INVALID_INPUT");
      // Keep the source API usable across Tracker's existing host range.
      const readAbort = createZoteroAbortController();
      const forwardAbort = () => readAbort.abort();
      signal.addEventListener("abort", forwardAbort, { once: true });
      abort.signal.addEventListener("abort", forwardAbort, { once: true });
      if (signal.aborted || abort.signal.aborted) forwardAbort();
      const combined = readAbort.signal;
      const check = () => {
        assertAuthorized();
        if (combined.aborted)
          throw new TrackerReadError(
            disposed ? "PROVIDER_UNAVAILABLE" : "CANCELLED",
          );
        if (JSON.stringify(stamp()) !== JSON.stringify(revision))
          throw new TrackerReadError("STATE_CHANGED");
      };
      try {
        check();
        let result;
        if (query.kind === "records")
          result = await facade.rows(query.offset, query.limit, combined);
        else if (query.kind === "detail")
          result = await facade.detail(query.item, combined, maxBytes);
        else if (query.kind === "relations")
          result = await facade.relations(
            query.item,
            query.direction,
            query.offset,
            query.limit,
            combined,
          );
        else throw new TrackerReadError("INVALID_INPUT");
        check();
        const monitoring = facade.monitoringCoverage();
        check();
        return { revision: { ...revision }, monitoring, result };
      } finally {
        signal.removeEventListener("abort", forwardAbort);
        abort.signal.removeEventListener("abort", forwardAbort);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      facade.dispose();
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          /* Invalidate every consumer. */
        }
      }
      listeners.clear();
    },
  });
}
export type TrackerReadAPI = ReturnType<typeof createTrackerReadAPI>;
export function publishTrackerReadAPI(
  instance: { api: object },
  api: TrackerReadAPI,
  notify: (kind: "ready" | "invalidating", api: TrackerReadAPI) => void,
  own?: (dispose: () => void) => void,
): () => void {
  const target = instance.api as { trackerRead?: TrackerReadAPI };
  if (target.trackerRead || api.disposed)
    throw new TrackerReadError("INVALID_INPUT");
  target.trackerRead = api;
  let live = true;
  const dispose = () => {
    if (!live) return;
    live = false;
    if (target.trackerRead === api) delete target.trackerRead;
    api.dispose();
    try {
      notify("invalidating", api);
    } catch {
      /* Already removed and invalidated; never block Tracker shutdown. */
    }
  };
  try {
    own?.(dispose);
    if (!api.disposed) notify("ready", api);
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
