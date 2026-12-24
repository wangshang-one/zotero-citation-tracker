import type { CitationCheckResult } from "./citationState";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";

export type CitationTemporalStatus = "baseline" | "new" | "unread" | "known";

/** One snapshot per render: normalize each stored ID once, not per card. */
export function createCitationTemporalClassifier(
  citationCheck: CitationCheckResult,
): (workId: string) => CitationTemporalStatus {
  if (citationCheck.baselineCreated) return () => "baseline";
  const newlyDiscovered = new Set(
    citationCheck.newWorkIds.map(normalizeOpenAlexWorkId),
  );
  const unread = new Set(
    citationCheck.unreadWorkIds.map(normalizeOpenAlexWorkId),
  );
  return (workId) => {
    const id = normalizeOpenAlexWorkId(workId);
    if (newlyDiscovered.has(id)) return "new";
    return unread.has(id) ? "unread" : "known";
  };
}
