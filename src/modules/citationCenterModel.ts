import type { PaperMonitored } from "./effectiveMonitoring";

export type CitationCenterMode = "all-monitored" | "focused-paper";
/** Recent (viewing history, newest first), Monitoring (every monitored
 * paper; the element id still reads filter-all) or Unread (monitored papers
 * with unread citations; withdrawn with the Map merge and restored the same
 * day at the user's decision). */
export type CitationCenterSidebarFilter = "recent" | "monitored" | "unread";

export interface ReusableCitationCenterWindow {
  readonly closed: boolean;
  readonly windowState: number;
  readonly STATE_MINIMIZED: number;
  focus(): void;
  restore?: () => void;
}

/**
 * Sends a request to an existing Citation Center and brings it forward. A
 * closed or not-yet-created window is never reused.
 */
export function activateReusableCitationCenterWindow<T>(
  window: ReusableCitationCenterWindow | undefined,
  request: T,
  dispatch: (request: T) => void,
): boolean {
  if (!window || window.closed) return false;
  dispatch(request);
  if (window.windowState === window.STATE_MINIMIZED) window.restore?.();
  window.focus();
  return true;
}

/** Opening/reset default only; user splits have no 320px floor. */
export const CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH = 320;
export const CITATION_CENTER_SPLITTER_WIDTH = 8;
/** The sidebar column while collapsed to its toggle strip (2026-09-23). */
export const CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH = 36;
export const CITATION_CENTER_COLLAPSE_PREVIEW_WIDTH = 60;
export const CITATION_CENTER_EXPAND_PREVIEW_WIDTH = 84;
const CITATION_CENTER_SIDEBAR_DEFAULT_MAX_WIDTH = 480;
export const CITATION_CENTER_DETAIL_MIN_WIDTH = 620;
export const CITATION_CENTER_MIN_WIDTH =
  CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH +
  CITATION_CENTER_SPLITTER_WIDTH +
  CITATION_CENTER_DETAIL_MIN_WIDTH;

export function citationCenterSidebarRatio(value: string): number | undefined {
  const ratio = Number(value);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 1 ? ratio : undefined;
}

export function citationCenterSidebarWidthFromRatio(
  ratio: number,
  layoutWidth: number,
  minimum = 0,
): number {
  return clampCitationCenterSidebarWidth(
    ratio * (layoutWidth - CITATION_CENTER_SPLITTER_WIDTH),
    layoutWidth,
    minimum,
  );
}

export function citationCenterRatioFromSidebarWidth(
  width: number,
  layoutWidth: number,
): number {
  return (
    clampCitationCenterSidebarWidth(width, layoutWidth) /
    Math.max(1, layoutWidth - CITATION_CENTER_SPLITTER_WIDTH)
  );
}

/** Window size is never remembered (2026-09-22 user decision): every feature
 * window opens at this shared screen-ratio default with a small-screen floor. */
export function citationCenterWindowDimension(
  available: number,
  minimum: number,
  ratio: number,
): number {
  return Math.min(available, Math.max(minimum, Math.round(available * ratio)));
}

/** The default width: a share of the layout, capped, never below the
 * minimum — which the window raises to its header row's natural width so
 * the row is never clipped at rest (user review 2026-09-23). */
export function defaultCitationCenterSidebarWidth(
  layoutWidth: number,
  minimum = CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH,
): number {
  const responsiveWidth = Math.min(
    CITATION_CENTER_SIDEBAR_DEFAULT_MAX_WIDTH,
    Math.round(layoutWidth * 0.24),
  );
  return clampCitationCenterSidebarWidth(responsiveWidth, layoutWidth, minimum);
}

export function maximumCitationCenterSidebarWidth(layoutWidth: number): number {
  return Math.max(
    0,
    layoutWidth -
      CITATION_CENTER_DETAIL_MIN_WIDTH -
      CITATION_CENTER_SPLITTER_WIDTH,
  );
}

export function clampCitationCenterSidebarWidth(
  width: number,
  layoutWidth: number,
  minimum = 0,
): number {
  return Math.max(
    minimum,
    Math.min(maximumCitationCenterSidebarWidth(layoutWidth), Math.round(width)),
  );
}

export interface CitationCenterCandidate<T> {
  identity: string;
  title: string;
  item: T;
  unreadCount: number;
  lastCheckedAt: string;
  monitored: PaperMonitored;
  /** The paper's publication date as a sortable `YYYY-MM-DD` prefix
   * (Zotero's multipart date; unknown parts read `00`), "" when unknown. */
  publishedAt: string;
}

/** Monitoring and Unread show monitored papers only, in the candidates'
 * order; Recent follows the history and may show unmonitored local items
 * and remote works. The selected paper is not added to a list it does not
 * belong to (user decision 2026-09-23): switching to Monitoring with an
 * unmonitored paper selected shows the full list and a brief notice. */
export function filterCitationCenterCandidates<
  T extends { unreadCount: number; monitored: PaperMonitored },
>(
  candidates: readonly T[],
  filter: CitationCenterSidebarFilter,
  recent?: { keys: readonly string[]; keyOf: (candidate: T) => string },
  /** A monitored paper Unread keeps although its unread count reached
   * zero: the selected paper whose last unread citation the user marked
   * read stays in place until the user navigates (decision 2026-09-24). */
  retained?: (candidate: T) => boolean,
): T[] {
  if (filter === "unread")
    return candidates.filter(
      (candidate) =>
        candidate.monitored === true &&
        (candidate.unreadCount > 0 || Boolean(retained?.(candidate))),
    );
  if (filter === "recent") {
    // The history's order wins over the sidebar's own ranking.
    if (!recent) return [];
    const byKey = new Map(
      candidates.map((candidate) => [recent.keyOf(candidate), candidate]),
    );
    return recent.keys
      .map((key) => byKey.get(key))
      .filter((candidate): candidate is T => candidate !== undefined);
  }
  return candidates.filter((candidate) => candidate.monitored === true);
}

export function citationCenterBatchProgress(
  completedPapers: number,
  totalPapers: number,
  loadedCitations = 0,
  totalCitations = 0,
): number {
  const completed = Math.max(0, Math.min(completedPapers, totalPapers));
  if (totalPapers <= 0 || totalCitations <= 0) return completed;
  const fraction = Math.max(0, Math.min(loadedCitations / totalCitations, 1));
  return Math.min(completed + fraction, totalPapers);
}

/**
 * Builds the navigation list from all currently monitored papers, newest
 * publication first (user decision 2026-09-23: a fixed, predictable order
 * for a long Monitoring list; papers without a date last, ties by title;
 * unread state and check times no longer order the list, so nothing moves
 * while the window is open). A paper-specific entry keeps the exact focused
 * paper in the list, in its place, even if it is not currently monitored.
 */
export function selectCitationCenterCandidates<T>(
  mode: CitationCenterMode,
  candidates: CitationCenterCandidate<T>[],
  focusedCandidate?: CitationCenterCandidate<T>,
): CitationCenterCandidate<T>[] {
  const unique = new Map<string, CitationCenterCandidate<T>>();
  for (const candidate of candidates) {
    if (candidate.monitored !== true) continue;
    const previous = unique.get(candidate.identity);
    if (!previous || candidate.lastCheckedAt > previous.lastCheckedAt) {
      unique.set(candidate.identity, candidate);
    }
  }
  if (mode === "focused-paper" && focusedCandidate) {
    unique.set(focusedCandidate.identity, focusedCandidate);
  }
  // The focused paper keeps its place in the order like any other (user
  // decision 2026-09-23: the list shows where the paper stands, it is never
  // moved to the top); the controller scrolls its row into view instead.
  return [...unique.values()].sort(
    (a, b) =>
      // Newest first; an unknown date sorts after every known one.
      Number(b.publishedAt !== "") - Number(a.publishedAt !== "") ||
      b.publishedAt.localeCompare(a.publishedAt) ||
      a.title.localeCompare(b.title),
  );
}

/** The sortable prefix of a Zotero item's date: the multipart form's
 * `YYYY-MM-DD` head (unknown month or day read `00`), "" without a date. */
export function sortablePublicationDate(raw: string | undefined): string {
  const head = (raw ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(head) ? head : "";
}
