import type { RecentPaperRecord } from "./recentPapers";

/**
 * The unified left list of the Citations & References Center
 * (doc/archive/CENTER_MERGE_PLAN.md). One entry describes a paper whether it is a
 * monitored local item, an unmonitored local item that was viewed, or a
 * remote work with only an OpenAlex identity. The controller merges the
 * monitored candidates with the viewing history through `buildCenterEntries`;
 * the Recent / Monitored / Unread filters live in citationCenterModel.ts.
 */
export interface CenterEntry {
  /** `${libraryID}:${itemKey}` for a local item, the remote source key for
   * a work with no local copy (`remote:id:W…` / `remote:doi:…`). */
  readonly key: string;
  readonly title: string;
  readonly local?: { readonly libraryID: number; readonly itemKey: string };
  readonly remote?: { readonly id: string; readonly doi: string };
  readonly monitored: boolean;
  readonly unreadCount: number;
  readonly lastCheckedAt: string;
}

export interface MonitoredCandidate {
  readonly key: string;
  readonly title: string;
  readonly local: { readonly libraryID: number; readonly itemKey: string };
  readonly unreadCount: number;
  readonly lastCheckedAt: string;
  readonly monitored: boolean;
}

/** One entry per key: a monitored candidate wins over a history record with
 * the same key (it carries status); history-only papers are unmonitored. */
export function buildCenterEntries(
  monitored: readonly MonitoredCandidate[],
  history: readonly RecentPaperRecord[],
): CenterEntry[] {
  const entries = new Map<string, CenterEntry>();
  for (const candidate of monitored) {
    const previous = entries.get(candidate.key);
    if (previous && previous.lastCheckedAt > candidate.lastCheckedAt) continue;
    entries.set(candidate.key, {
      key: candidate.key,
      title: candidate.title,
      local: candidate.local,
      monitored: candidate.monitored,
      unreadCount: candidate.unreadCount,
      lastCheckedAt: candidate.lastCheckedAt,
    });
  }
  for (const record of history) {
    if (entries.has(record.key)) continue;
    if (!record.local && !record.remote) continue;
    entries.set(record.key, {
      key: record.key,
      title: record.title || record.key,
      local: record.local,
      remote: record.remote,
      monitored: false,
      unreadCount: 0,
      lastCheckedAt: "",
    });
  }
  return [...entries.values()];
}
