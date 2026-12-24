import { getPref, setPref } from "../utils/prefs";

/**
 * Machine-local viewing history for the Citation Center sidebar's Recent
 * filter and the Reference Center navigator (user decision 2026-09-23). It
 * is a UI convenience like the sidebar split ratio: kept in a preference,
 * never synchronized, never written to Zotero metadata. Bounded twice — a
 * newest-N cap and an age limit, whichever prunes more — so neither a
 * years-old paper nor an unbounded list survives.
 */
export interface RecentPaperRecord {
  /** The window's own identity for the paper: `${libraryID}:${itemKey}` for
   * a local item, the source key for a remote work. */
  readonly key: string;
  readonly viewedAt: string;
  readonly title: string;
  readonly local?: { readonly libraryID: number; readonly itemKey: string };
  readonly remote?: { readonly id: string; readonly doi: string };
}

/** The one history since the Center merge (stage 1); the two legacy keys
 * exist only to be merged into it once. */
export const CENTER_RECENT_PREF = "centerRecentPapers";
export type RecentPapersPref =
  | "centerRecentPapers"
  | "citationCenterRecentPapers"
  | "referenceCenterRecentPapers";

export const RECENT_PAPERS_LIMIT_DEFAULT = 50;
export const RECENT_PAPERS_DAYS_DEFAULT = 90;

/** The user's limits, falling back to the defaults for anything unusable.
 * A limit of 0 switches the history off (nothing is kept, so the Recent
 * filter is empty and windows open on All). */
export function recentPaperLimits(): { limit: number; days: number } {
  const limit = Number(getPref("recentPapersLimit"));
  const days = Number(getPref("recentPapersDays"));
  return {
    limit:
      Number.isSafeInteger(limit) && limit >= 0
        ? limit
        : RECENT_PAPERS_LIMIT_DEFAULT,
    days: Number.isFinite(days) && days > 0 ? days : RECENT_PAPERS_DAYS_DEFAULT,
  };
}

export function parseRecentPapers(json: string): RecentPaperRecord[] {
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records: RecentPaperRecord[] = [];
  for (const value of parsed) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    if (typeof record.key !== "string" || !record.key) continue;
    if (typeof record.viewedAt !== "string" || !record.viewedAt) continue;
    const local =
      record.local && typeof record.local === "object"
        ? (record.local as Record<string, unknown>)
        : undefined;
    const remote =
      record.remote && typeof record.remote === "object"
        ? (record.remote as Record<string, unknown>)
        : undefined;
    records.push({
      key: record.key,
      viewedAt: record.viewedAt,
      title: typeof record.title === "string" ? record.title : "",
      local:
        local &&
        typeof local.libraryID === "number" &&
        typeof local.itemKey === "string"
          ? { libraryID: local.libraryID, itemKey: local.itemKey }
          : undefined,
      remote:
        remote && typeof remote.id === "string"
          ? {
              id: remote.id,
              doi: typeof remote.doi === "string" ? remote.doi : "",
            }
          : undefined,
    });
  }
  return records;
}

/** Newest first, one entry per key, nothing older than `days`, at most
 * `limit` entries. */
export function pruneRecentPapers(
  records: readonly RecentPaperRecord[],
  now: Date,
  limit: number,
  days: number,
): RecentPaperRecord[] {
  const cutoff = now.getTime() - days * 86_400_000;
  const seen = new Set<string>();
  const kept: RecentPaperRecord[] = [];
  if (limit <= 0) return kept;
  for (const record of [...records].sort((a, b) =>
    b.viewedAt.localeCompare(a.viewedAt),
  )) {
    if (seen.has(record.key)) continue;
    const viewed = Date.parse(record.viewedAt);
    if (!Number.isFinite(viewed) || viewed < cutoff) continue;
    seen.add(record.key);
    kept.push(record);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Merges the two pre-merge histories into the one Center history, once:
 * only while the merged key is still empty and a legacy key has content.
 * Idempotent and safe to call on every read. */
export function migrateRecentHistories(now = new Date()): void {
  if (String(getPref(CENTER_RECENT_PREF) ?? "")) return;
  const legacy = [
    String(getPref("citationCenterRecentPapers") ?? ""),
    String(getPref("referenceCenterRecentPapers") ?? ""),
  ];
  if (!legacy.some(Boolean)) return;
  const { limit, days } = recentPaperLimits();
  setPref(
    CENTER_RECENT_PREF,
    JSON.stringify(
      pruneRecentPapers(legacy.flatMap(parseRecentPapers), now, limit, days),
    ),
  );
  setPref("citationCenterRecentPapers", "");
  setPref("referenceCenterRecentPapers", "");
}

export function readRecentPapers(
  pref: RecentPapersPref,
  now = new Date(),
): RecentPaperRecord[] {
  if (pref === CENTER_RECENT_PREF) migrateRecentHistories(now);
  const { limit, days } = recentPaperLimits();
  return pruneRecentPapers(
    parseRecentPapers(String(getPref(pref) ?? "")),
    now,
    limit,
    days,
  );
}

function writeRecentPapers(
  pref: RecentPapersPref,
  records: readonly RecentPaperRecord[],
): void {
  setPref(pref, JSON.stringify(records));
}

/** Moves (or adds) the paper to the front with the current time. */
export function recordRecentPaper(
  pref: RecentPapersPref,
  record: Omit<RecentPaperRecord, "viewedAt">,
  now = new Date(),
): RecentPaperRecord[] {
  const { limit, days } = recentPaperLimits();
  const records = pruneRecentPapers(
    [
      { ...record, viewedAt: now.toISOString() },
      ...parseRecentPapers(String(getPref(pref) ?? "")).filter(
        (existing) => existing.key !== record.key,
      ),
    ],
    now,
    limit,
    days,
  );
  writeRecentPapers(pref, records);
  return records;
}
