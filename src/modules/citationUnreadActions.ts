import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { isCitationCoverageAvailable } from "./citationCoverageState";
import { normalizePublicHttpUrl } from "./externalUrl";
import type { OpenAlexCitingWork } from "./openalex";
import type { CitationView } from "./trackerStore/contract";
import { publicationTicket, publishIf } from "../utils/publication";
import {
  registerUnreadView,
  trackerCitations,
  trackerItemPath,
  trackerProjectionAvailability,
  trackerStoreRevision,
  trackerSummaryState,
  trackUnreadViewWork,
  unreadAvailability,
  unreadReadPublishable,
  unreadReadStamp,
  type UnreadAvailability,
  type UnreadReadStamp,
} from "./trackerStoreAccess";

/** The item menu's unread view (design R1): the count from the paper's
 * summary, the most recent unread citation from the paper's cards, read when
 * the menu shows it (design item 4). */
export const latestUnreadMenuUnreadView = registerUnreadView({
  id: "latest-unread-menu",
  fields: [
    { id: "unread-count", kind: "count", inputs: ["summary"] },
    {
      id: "latest-unread",
      kind: "latest-unread",
      inputs: ["summaries", "citations"],
    },
  ],
  filters: [],
});

export interface LatestUnreadCitationAction {
  title: string;
  officialUrl: string | null;
  openAlexUrl: string;
}

export interface PaperUnreadCitationAction {
  unreadCount: number;
  latest: LatestUnreadCitationAction | null;
  /** Tracker store: whether the count, and the latest unread citation, are
   * current, retained while a write is pending, or unavailable (R1). */
  countAvailability?: UnreadAvailability;
  latestAvailability?: UnreadAvailability;
}

function publicationTime(work: OpenAlexCitingWork): number {
  if (!work.publication_date) return Number.NEGATIVE_INFINITY;
  const time = Date.parse(work.publication_date);
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

export function selectLatestUnreadWork(
  works: readonly OpenAlexCitingWork[],
  unreadWorkIds: readonly string[],
): OpenAlexCitingWork | null {
  const unread = new Set(unreadWorkIds.map(normalizeOpenAlexWorkId));
  return (
    works
      .filter((work) => unread.has(normalizeOpenAlexWorkId(work.id)))
      .sort(
        (a, b) =>
          publicationTime(b) - publicationTime(a) ||
          (a.title || "").localeCompare(b.title || ""),
      )[0] || null
  );
}

export function rebuildUnreadCitationActionIndex(): Promise<void> {
  // An explicit rebuild keeps nothing of an earlier read; the item menu
  // reads the cards it shows again when it opens.
  storeLatest = new Map();
  storeReads = new Map();
  return Promise.resolve();
}
/** The unread entries of a paper's item menu. An entry about the
 * cards passes `arrived`: the paper's cards are
 * then read unless its summary counts no unread citation or a read of them was
 * made under this generation, and `arrived` runs once when that read has
 * finished, unless a write or a rebuild overtook it. */
export function getPaperUnreadCitationAction(
  item: Zotero.Item,
  arrived?: () => void,
): PaperUnreadCitationAction | null {
  if (arrived) readStoreLatest(item, arrived);
  return storeUnreadCitationAction(item);
}
export function clearUnreadCitationActionIndex(): void {
  storeLatest = new Map();
  storeReads = new Map();
}
// The newest unread card of a paper, read when
// the item menu shows it (design item 4). A write makes the read behind; until
// the menu reads the paper again, its value is retained or unavailable (design
// R1, R2).

let storeLatest = new Map<
  string,
  {
    latest: LatestUnreadCitationAction | null;
    /** A failed read is not repeated under the same generation. */
    failed?: true;
    stamp: UnreadReadStamp;
  }
>();
/** The latest card read of a paper that has not published, with the openings
 * of the menu that wait for it. An overtaken one stays until it is replaced. */
let storeReads = new Map<
  string,
  { stamp: UnreadReadStamp; arrived: Set<() => void> }
>();

function readStoreLatest(item: Zotero.Item, arrived: () => void): void {
  const path = trackerItemPath(item.libraryID, item.key);
  // While the summaries are behind, the gateway gives out no cards; a paper
  // without an unread citation needs none.
  if (!path || trackerProjectionAvailability() !== "current") return;
  const { availability, summary } = trackerSummaryState(item);
  if (
    availability === "current" &&
    (!summary?.unreadCount || !isCitationCoverageAvailable(item))
  )
    return;
  if (unreadAvailability(storeLatest.get(path)?.stamp) === "current") return;
  const running = storeReads.get(path);
  if (running && unreadReadPublishable(running.stamp)) {
    running.arrived.add(arrived);
    return;
  }
  const request = { stamp: unreadReadStamp({}), arrived: new Set([arrived]) };
  storeReads.set(path, request);
  const ticket = publicationTicket(
    () => storeReads.get(path),
    trackerStoreRevision,
  );
  const work = trackerCitations(path).then((read) => {
    publishIf(ticket, () => {
      storeReads.delete(path);
      if (read.kind === "value")
        storeLatest.set(path, {
          latest: latestCardAction(read.value),
          stamp: request.stamp,
        });
      else {
        // A failed read leaves the latest citation unavailable (design R1).
        storeLatest.set(path, {
          latest: null,
          failed: true,
          stamp: request.stamp,
        });
        if (read.kind === "failed") Zotero.logError(read.error);
      }
      for (const show of request.arrived) {
        try {
          show();
        } catch (error) {
          Zotero.logError(error as Error);
        }
      }
    });
  });
  void trackUnreadViewWork(undefined, "latest-unread-menu", work);
}

function latestCardAction(
  cards: readonly CitationView[],
): LatestUnreadCitationAction | null {
  const date = (card: CitationView) => card.facts?.publicationDate || "";
  const card = cards
    .filter((card) => card.unread)
    .sort(
      (a, b) =>
        date(b).localeCompare(date(a)) ||
        (a.facts?.title || "").localeCompare(b.facts?.title || ""),
    )[0];
  if (!card) return null;
  return {
    title: card.facts?.title?.trim() || card.work,
    officialUrl: normalizePublicHttpUrl(
      card.facts?.doi ? `https://doi.org/${card.facts.doi}` : null,
    ),
    openAlexUrl: `https://openalex.org/${card.work}`,
  };
}

function storeUnreadCitationAction(
  item: Zotero.Item,
): PaperUnreadCitationAction {
  const { availability, summary } = trackerSummaryState(item);
  const path = trackerItemPath(item.libraryID, item.key);
  const entry = path ? storeLatest.get(path) : undefined;
  const running = path ? storeReads.get(path) : undefined;
  // While the summaries are unavailable the menu cannot read the cards again,
  // so its old cards are not shown (design R2; item 5).
  const readable = trackerProjectionAvailability() !== "unavailable";
  const entryAvailability =
    readable && !entry?.failed
      ? unreadAvailability(entry?.stamp)
      : "unavailable";
  // A first read under way is pending, with nothing to retain.
  const reading =
    readable && running !== undefined && unreadReadPublishable(running.stamp);
  // Without a summary nobody knows whether the window lists the paper.
  const unlisted = summary !== undefined && !isCitationCoverageAvailable(item);
  return {
    // The count follows the summary, for a paper that the window lists; the
    // cards say only which citation is the most recent one (design F2).
    unreadCount: unlisted ? 0 : (summary?.unreadCount ?? 0),
    latest:
      unlisted || entryAvailability === "unavailable"
        ? null
        : (entry?.latest ?? null),
    countAvailability: availability,
    // A retained zero says that there was no citation to name.
    latestAvailability:
      entryAvailability === "unavailable" &&
      (reading || (availability === "updating" && !summary?.unreadCount))
        ? "updating"
        : entryAvailability,
  };
}
