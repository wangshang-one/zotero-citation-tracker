import type { PaperMonitored } from "./effectiveMonitoring";

export type CitationCenterMode = "all-monitored" | "focused-paper";
/** The two parts of the list: All, every monitored paper, and Unread, those
 * of them with unread citations. */
export type CitationCenterSidebarFilter = "monitored" | "unread";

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

/** The rail beside the list; with enlarged type it is as wide as its longest
 * label (citationCenter.css). */
export const CITATION_CENTER_RAIL_WIDTH = 64;
/** The floor of the list, whichever way its width is set. */
export const CITATION_CENTER_SIDEBAR_MIN_WIDTH = 320;
export const CITATION_CENTER_SPLITTER_WIDTH = 8;
const CITATION_CENTER_SIDEBAR_DEFAULT_MAX_WIDTH = 480;
/** The content keeps this width while the list can still give way, and has the
 * least width once the list stands at its floor. */
export const CITATION_CENTER_DETAIL_WIDTH = 620;
export const CITATION_CENTER_DETAIL_MIN_WIDTH = 480;
export const CITATION_CENTER_MIN_WIDTH =
  CITATION_CENTER_SIDEBAR_MIN_WIDTH +
  CITATION_CENTER_SPLITTER_WIDTH +
  CITATION_CENTER_DETAIL_MIN_WIDTH;

export function citationCenterSidebarRatio(value: string): number | undefined {
  const ratio = Number(value);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 1 ? ratio : undefined;
}

export function citationCenterSidebarWidthFromRatio(
  ratio: number,
  layoutWidth: number,
): number {
  return clampCitationCenterSidebarWidth(
    ratio * (layoutWidth - CITATION_CENTER_SPLITTER_WIDTH),
    layoutWidth,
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

/** The default width: a share of the layout, capped, and wide enough for the
 * head of the list where the window has the room. */
export function defaultCitationCenterSidebarWidth(
  layoutWidth: number,
  headWidth = 0,
): number {
  return clampCitationCenterSidebarWidth(
    Math.max(
      headWidth,
      Math.min(
        CITATION_CENTER_SIDEBAR_DEFAULT_MAX_WIDTH,
        Math.round(layoutWidth * 0.24),
      ),
    ),
    layoutWidth,
  );
}

/** Never below the floor: a narrower window scrolls sideways. */
export function maximumCitationCenterSidebarWidth(layoutWidth: number): number {
  return Math.max(
    CITATION_CENTER_SIDEBAR_MIN_WIDTH,
    layoutWidth - CITATION_CENTER_DETAIL_WIDTH - CITATION_CENTER_SPLITTER_WIDTH,
  );
}

export function clampCitationCenterSidebarWidth(
  width: number,
  layoutWidth: number,
): number {
  return Math.max(
    CITATION_CENTER_SIDEBAR_MIN_WIDTH,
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

/** Both parts show monitored papers only, in the candidates' order. The open
 * work is not added to a part it does not belong to: the footer of the list
 * names it then. */
export function filterCitationCenterCandidates<
  T extends { unreadCount: number; monitored: PaperMonitored },
>(
  candidates: readonly T[],
  filter: CitationCenterSidebarFilter,
  /** A monitored paper Unread keeps although its unread count reached
   * zero: the selected paper whose last unread citation the user marked
   * read stays in place until the user navigates (decision 2026-09-24). */
  retained?: (candidate: T) => boolean,
): T[] {
  return candidates.filter(
    (candidate) =>
      candidate.monitored === true &&
      (filter !== "unread" ||
        candidate.unreadCount > 0 ||
        Boolean(retained?.(candidate))),
  );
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
 * for a long list; papers without a date last, ties by title;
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
