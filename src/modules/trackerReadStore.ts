/**
 * The read API's source under the tracker store switch (stage 1, package 3 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md, design item 4): records from the
 * runtime's projection, citation relations from `TrackerRuntime.citations`
 * read on demand. The JSON whole-state facade and the native result cache are
 * not used. Like the facade, it answers only for one runtime and fails with
 * STATE_CHANGED when a publication overtook a read. It contains no store code.
 */
import {
  TrackerReadError,
  type TrackerReadCacheResult,
  type TrackerReadItem,
  type TrackerReadMonitoring,
  type TrackerReadMonitoringSnapshot,
  type TrackerReadRevision,
  type TrackerReadRow,
} from "./trackerReadFacade";
import type { TrackerReadSource } from "./trackerReadAPI";
import {
  activeTrackerRuntime,
  registerUnreadView,
  trackerCitations,
  trackerPathTarget,
  trackerRuntimeEpoch,
  trackerStoreRevision,
} from "./trackerStoreAccess";
import { MAX_SYNC_PAPERS } from "./syncPrimitives";

const MAX_PAGE_SIZE = 50;

/** The read API as an unread view (design R1): records from the summaries,
 * relations from the paper's cards. It answers only from a current read.
 * Relations also depend on the summaries: an item resolves to its path, and
 * so to a relations entry at all, only through a current summary. */
export const readApiUnreadView = registerUnreadView({
  id: "read-api",
  fields: [
    { id: "unread-count", kind: "count", inputs: ["summaries"] },
    { id: "relations", kind: "relations", inputs: ["summaries", "citations"] },
  ],
  filters: [],
});

type ReadCode = ConstructorParameters<typeof TrackerReadError>[0];

function fail(code: ReadCode): never {
  throw new TrackerReadError(code);
}

const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;

function identity(item: TrackerReadItem): string {
  if (
    !item ||
    !integer(item.libraryID) ||
    item.libraryID < 1 ||
    typeof item.key !== "string" ||
    !/^[A-Z0-9]{8}$/.test(item.key)
  )
    return fail("INVALID_INPUT");
  return `ct-item:${item.libraryID}:${item.key}`;
}

function copyRow(row: TrackerReadRow): TrackerReadRow {
  return { ...row, item: { ...row.item }, history: { ...row.history } };
}

const sameRevision = (a: TrackerReadRevision, b: TrackerReadRevision) =>
  a.runtimeEpoch === b.runtimeEpoch &&
  a.stateRevision === b.stateRevision &&
  a.monitoringRevision === b.monitoringRevision &&
  a.cacheRevision === b.cacheRevision;

interface View {
  revision: TrackerReadRevision;
  monitoring: TrackerReadMonitoringSnapshot;
  rows: TrackerReadRow[];
  byId: Map<string, { row: TrackerReadRow; path?: string }>;
}

export class StoreTrackerReadSource implements TrackerReadSource {
  private disposed = false;
  private previous?: TrackerReadRevision;
  private view?: View;
  /** The runtime this source answers for; a later one is another source. */
  private readonly sourceEpoch = trackerRuntimeEpoch();

  constructor(
    private readonly runtimeEpoch: string,
    private readonly monitoring: () => TrackerReadMonitoringSnapshot,
  ) {}

  /** Whether the store opening this source answers for has ended, or the
   * source itself (design 6c). It is asked before anything else, so an ended
   * source never reports its state as changed or its read as cancelled. */
  private ended(): boolean {
    return this.disposed || trackerRuntimeEpoch() !== this.sourceEpoch;
  }

  private current(): View {
    const runtime = activeTrackerRuntime();
    if (this.ended() || !runtime) return fail("PROVIDER_UNAVAILABLE");
    // A pending write or a settlement read not yet done: the summaries are
    // not current, and the API has no retained form (design R1).
    const summaries = runtime.projection.summaries();
    if (summaries.kind !== "value") return fail("PROVIDER_UNAVAILABLE");
    let monitoring: TrackerReadMonitoringSnapshot;
    try {
      monitoring = this.monitoring();
    } catch {
      return fail("PROVIDER_UNAVAILABLE");
    }
    if (!monitoring || !integer(monitoring.revision))
      return fail("PROVIDER_UNAVAILABLE");
    const revision: TrackerReadRevision = {
      runtimeEpoch: this.runtimeEpoch,
      stateRevision: trackerStoreRevision(),
      monitoringRevision: monitoring.revision,
      cacheRevision: 0,
    };
    const prior = this.previous;
    if (
      prior &&
      (prior.stateRevision > revision.stateRevision ||
        prior.monitoringRevision > revision.monitoringRevision)
    )
      return fail("STATE_CHANGED");
    if (
      this.view &&
      sameRevision(this.view.revision, revision) &&
      this.view.monitoring !== monitoring
    )
      return fail("STATE_CHANGED");
    if (!this.view || !sameRevision(this.view.revision, revision)) {
      if (
        !Array.isArray(monitoring.entries) ||
        monitoring.entries.length > MAX_SYNC_PAPERS
      )
        return fail("RESULT_TOO_LARGE");
      const sources = new Map<string, TrackerReadMonitoring>();
      for (const entry of monitoring.entries) {
        const id = identity(entry.item);
        if (sources.has(id)) return fail("INVALID_INPUT");
        sources.set(id, entry.source);
      }
      const byId: View["byId"] = new Map();
      for (const summary of summaries.value) {
        const target = trackerPathTarget(summary.path);
        if (target?.kind !== "items") continue;
        const item = { libraryID: target.libraryID, key: target.key };
        let id: string;
        try {
          id = identity(item);
        } catch {
          continue;
        }
        byId.set(id, {
          path: summary.path,
          row: {
            item,
            seedWorkId: summary.seed,
            monitoring:
              sources.get(id) ??
              (monitoring.complete === false ? "unknown" : "none"),
            history: summary.startedAt
              ? {
                  state: "ready",
                  knownCitations: summary.knownCount,
                  unreadCitations: summary.unreadCount,
                  reportedTotal: summary.lastCheck?.totalCount ?? null,
                  initializedAt: summary.startedAt,
                  lastCheckedAt: summary.lastCheck?.at ?? summary.startedAt,
                }
              : { state: "uninitialized" },
          },
        });
      }
      for (const entry of monitoring.entries) {
        const id = identity(entry.item);
        if (!byId.has(id))
          byId.set(id, {
            row: {
              item: { ...entry.item },
              seedWorkId: null,
              monitoring: entry.source,
              history: { state: "uninitialized" },
            },
          });
      }
      if (byId.size > MAX_SYNC_PAPERS) return fail("RESULT_TOO_LARGE");
      const rows = [...byId]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, value]) => value.row);
      this.view = { revision, monitoring, rows, byId };
    }
    this.previous = revision;
    return this.view;
  }

  private check(signal: AbortSignal, expected?: TrackerReadRevision): View {
    if (this.ended()) return fail("PROVIDER_UNAVAILABLE");
    if (signal.aborted) return fail("CANCELLED");
    // A write admitted since the stamp overtook the read, whatever else holds.
    if (expected && expected.stateRevision !== trackerStoreRevision())
      return fail("STATE_CHANGED");
    const view = this.current();
    if (expected && !sameRevision(view.revision, expected))
      return fail("STATE_CHANGED");
    return view;
  }

  stamp():
    | { state: "ready"; revision: TrackerReadRevision }
    | { state: "corrupt" | "recovery-required" | "unavailable" } {
    try {
      return { state: "ready", revision: { ...this.current().revision } };
    } catch {
      return { state: "unavailable" };
    }
  }

  monitoringCoverage(): "current" | "unavailable" {
    return this.current().monitoring.complete === false
      ? "unavailable"
      : "current";
  }

  async rows(
    offset: number,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ rows: TrackerReadRow[]; hasMore: boolean }> {
    if (
      !integer(offset) ||
      !integer(limit) ||
      limit < 1 ||
      limit > MAX_PAGE_SIZE ||
      !Number.isSafeInteger(offset + limit)
    )
      return fail("INVALID_INPUT");
    const view = this.check(signal);
    return {
      rows: view.rows.slice(offset, offset + limit).map(copyRow),
      hasMore: offset + limit < view.rows.length,
    };
  }

  async detail(
    item: TrackerReadItem,
    signal: AbortSignal,
    maxBytes: number,
  ): Promise<
    | { state: "not-found" }
    | {
        state: "present";
        record: TrackerReadRow;
        metadata: TrackerReadCacheResult;
      }
  > {
    if (!integer(maxBytes) || maxBytes < 1) return fail("INVALID_INPUT");
    const entry = this.check(signal).byId.get(identity(item));
    if (!entry) return { state: "not-found" };
    // The native result cache is not used under the switch.
    return {
      state: "present",
      record: copyRow(entry.row),
      metadata: { state: "unavailable" },
    };
  }

  async relations(
    item: TrackerReadItem,
    direction: "citations" | "references",
    offset: number,
    limit: number,
    signal: AbortSignal,
  ) {
    if (
      !integer(offset) ||
      !integer(limit) ||
      limit < 1 ||
      limit > MAX_PAGE_SIZE ||
      !Number.isSafeInteger(offset + limit) ||
      !["citations", "references"].includes(direction)
    )
      fail("INVALID_INPUT");
    const view = this.check(signal);
    const entry = view.byId.get(identity(item));
    if (!entry) return { state: "not-found" as const };
    const row = entry.row;
    // References are transient RelationshipService data and are never
    // reconstructed over the network.
    if (
      direction === "references" ||
      row.history.state === "uninitialized" ||
      !entry.path
    )
      return {
        state: "unavailable" as const,
        reason:
          direction === "references"
            ? ("not-persisted" as const)
            : ("uninitialized" as const),
      };
    const read = await trackerCitations(entry.path);
    // An ended or overtaken read reports that, whatever it returned.
    this.check(signal, view.revision);
    if (read.kind !== "value") return fail("PROVIDER_UNAVAILABLE");
    const cards = [...read.value].sort((a, b) =>
      a.work < b.work ? -1 : a.work > b.work ? 1 : 0,
    );
    return {
      state: "present" as const,
      basis: "persisted-citation-history" as const,
      completeNetwork: false as const,
      totalCollected: cards.length,
      hasMore: offset + limit < cards.length,
      edges: cards.slice(offset, offset + limit).map((card) => ({
        citingWorkId: card.work,
        citedWorkId: row.seedWorkId!,
        trackedItem: { libraryID: item.libraryID, key: item.key },
        unread: card.unread,
        discoveredAt: null,
      })),
    };
  }

  dispose(): void {
    this.disposed = true;
    this.view = undefined;
    this.previous = undefined;
  }
}
