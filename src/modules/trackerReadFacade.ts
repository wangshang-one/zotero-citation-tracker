export interface TrackerReadRevision {
  runtimeEpoch: string;
  stateRevision: number;
  monitoringRevision: number;
  cacheRevision: number;
}
export interface TrackerReadItem {
  libraryID: number;
  key: string;
}
export type TrackerReadHistory =
  | { state: "uninitialized" }
  | {
      state: "ready";
      knownCitations: number;
      unreadCitations: number;
      reportedTotal: number | null;
      initializedAt: string;
      lastCheckedAt: string;
    };
export type TrackerReadMonitoring =
  "none" | "direct" | "collection" | "both" | "unknown";
export interface TrackerReadRow {
  item: TrackerReadItem;
  seedWorkId: string | null;
  monitoring: TrackerReadMonitoring;
  history: TrackerReadHistory;
}
/** The producer must replace this immutable snapshot and increase revision on
 * effective membership changes, including changes caused by collection edits. */
export interface TrackerReadMonitoringSnapshot {
  revision: number;
  /** False while the business-owned effective index is invalidated. */
  complete?: boolean;
  entries: readonly { item: TrackerReadItem; source: TrackerReadMonitoring }[];
}
type ReadCode =
  | "INVALID_INPUT"
  | "PROVIDER_UNAVAILABLE"
  | "STATE_CHANGED"
  | "CANCELLED"
  | "RESULT_TOO_LARGE";
export class TrackerReadError extends Error {
  constructor(public readonly code: ReadCode) {
    super(code);
  }
}
export type TrackerReadCacheResult = { state: "unavailable" };
