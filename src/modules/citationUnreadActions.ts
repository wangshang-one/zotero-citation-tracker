import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { normalizePublicHttpUrl } from "./externalUrl";
import type { OpenAlexCitingWork } from "./openalex";
import { readCurrentCitationResultCache } from "./citationResultCache";
import {
  citationStateItemIdentity,
  getCitationUnreadStateIndex,
  type CitationUnreadStateEntry,
} from "./citationState";
import type { CitationUiChangeTarget } from "./citationUiInvalidation";
import type { CitationView } from "./trackerStore/contract";
import { publicationTicket, publishIf } from "../utils/publication";
import {
  registerUnreadView,
  trackerCitations,
  trackerItemPath,
  trackerProjectionAvailability,
  trackerStoreEnabled,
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

interface CachedPaperAction extends PaperUnreadCitationAction {
  lastCheckedAt: string;
}

let actionIndex = new Map<string, CachedPaperAction>();
let actionIndexGeneration = 0;
let actionIndexQueue = Promise.resolve();
let paperRevisions = new Map<string, number>();

function paperIdentity(libraryID: number, key: string): string {
  return citationStateItemIdentity(libraryID, key);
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

function workAction(work: OpenAlexCitingWork): LatestUnreadCitationAction {
  return {
    title: work.title?.trim() || normalizeOpenAlexWorkId(work.id),
    officialUrl: normalizePublicHttpUrl(
      work.primary_location?.landing_page_url || work.doi,
    ),
    openAlexUrl:
      normalizePublicHttpUrl(work.id) ||
      `https://openalex.org/${normalizeOpenAlexWorkId(work.id)}`,
  };
}

function unreadCountOf(state: CitationUnreadStateEntry): number {
  return state.unreadCount ?? state.unreadWorkIds.length;
}

function logActionIndexError(error: unknown): void {
  if (typeof Zotero !== "undefined") Zotero.logError(error as Error);
}

function enqueueActionIndexUpdate(task: () => Promise<void>): Promise<void> {
  const queued = actionIndexQueue.then(task, task).catch(logActionIndexError);
  actionIndexQueue = queued;
  return queued;
}

async function resolveLatestAction(
  identity: string,
  state: CitationUnreadStateEntry,
  generation: number,
  revision: number,
): Promise<void> {
  const cache = await readCurrentCitationResultCache(
    state.seedOpenAlexId,
    state.lastCheckedAt,
    state.zoteroItem,
  );
  if (
    generation !== actionIndexGeneration ||
    paperRevisions.get(identity) !== revision
  ) {
    return;
  }
  const current = actionIndex.get(identity);
  if (
    !current ||
    current.lastCheckedAt !== state.lastCheckedAt ||
    current.unreadCount !== state.unreadWorkIds.length
  ) {
    return;
  }
  let latest: LatestUnreadCitationAction | null = null;
  if (
    cache?.target.libraryID === state.zoteroItem.libraryID &&
    cache.target.itemKey === state.zoteroItem.key
  ) {
    const work = selectLatestUnreadWork(cache.works, state.unreadWorkIds);
    if (work) latest = workAction(work);
  }
  actionIndex.set(identity, { ...current, latest });
}

function applyUnreadStates(
  targets: readonly CitationUiChangeTarget[] | undefined,
): Array<{
  identity: string;
  state: CitationUnreadStateEntry;
  revision: number;
}> {
  const states = getCitationUnreadStateIndex(targets);
  const identities = targets?.length
    ? Array.from(
        new Set(
          targets.map((target) => paperIdentity(target.libraryID, target.key)),
        ),
      )
    : [...states.keys()];
  const pending: Array<{
    identity: string;
    state: CitationUnreadStateEntry;
    revision: number;
  }> = [];
  for (const identity of identities) {
    const revision = (paperRevisions.get(identity) || 0) + 1;
    paperRevisions.set(identity, revision);
    const state = states.get(identity);
    if (!state || !unreadCountOf(state)) {
      actionIndex.delete(identity);
      continue;
    }
    actionIndex.set(identity, {
      unreadCount: unreadCountOf(state),
      lastCheckedAt: state.lastCheckedAt,
      latest: null,
    });
    pending.push({ identity, state, revision });
  }
  return pending;
}

export function rebuildUnreadCitationActionIndex(): Promise<void> {
  if (trackerStoreEnabled()) {
    // An explicit rebuild keeps nothing of an earlier read; the item menu
    // reads the cards it shows again when it opens.
    storeLatest = new Map();
    storeReads = new Map();
    return Promise.resolve();
  }
  const generation = ++actionIndexGeneration;
  actionIndex = new Map();
  paperRevisions = new Map();
  const pending = applyUnreadStates(undefined);
  return enqueueActionIndexUpdate(async () => {
    for (const entry of pending) {
      if (generation !== actionIndexGeneration) return;
      await resolveLatestAction(
        entry.identity,
        entry.state,
        generation,
        entry.revision,
      );
    }
  });
}

export function updateUnreadCitationActionIndex(
  targets: readonly CitationUiChangeTarget[] | undefined,
  resolveLatest = true,
): Promise<void> {
  // Under the tracker store switch the gateway's generation decides whether
  // the cards read are current (design R2), and only the item menu reads them.
  if (trackerStoreEnabled()) return Promise.resolve();
  if (!targets?.length) {
    if (resolveLatest) return rebuildUnreadCitationActionIndex();
    actionIndexGeneration += 1;
    actionIndex = new Map();
    paperRevisions = new Map();
  }
  const generation = actionIndexGeneration;
  const pending = applyUnreadStates(targets);
  if (!resolveLatest || !pending.length) return Promise.resolve();
  return enqueueActionIndexUpdate(async () => {
    for (const entry of pending) {
      if (generation !== actionIndexGeneration) return;
      await resolveLatestAction(
        entry.identity,
        entry.state,
        generation,
        entry.revision,
      );
    }
  });
}

/** The unread entries of a paper's item menu. An entry about the
 * cards passes `arrived`: under the tracker store switch the paper's cards are
 * then read unless its summary counts no unread citation or a read of them was
 * made under this generation, and `arrived` runs once when that read has
 * finished, unless a write or a rebuild overtook it. */
export function getPaperUnreadCitationAction(
  item: Zotero.Item,
  arrived?: () => void,
): PaperUnreadCitationAction | null {
  if (trackerStoreEnabled()) {
    if (arrived) readStoreLatest(item, arrived);
    return storeUnreadCitationAction(item);
  }
  const cached = actionIndex.get(paperIdentity(item.libraryID, item.key));
  return cached
    ? { unreadCount: cached.unreadCount, latest: cached.latest }
    : null;
}

export function clearUnreadCitationActionIndex(): void {
  storeLatest = new Map();
  storeReads = new Map();
  actionIndexGeneration += 1;
  actionIndex = new Map();
  paperRevisions = new Map();
  actionIndexQueue = Promise.resolve();
}

// Under the tracker store switch: the newest unread card of a paper, read when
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
  if (availability === "current" && !summary?.unreadCount) return;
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
  return {
    // The count follows the summary alone; the cards say only which citation
    // is the most recent one (design F2).
    unreadCount: summary?.unreadCount ?? 0,
    latest:
      entryAvailability === "unavailable" ? null : (entry?.latest ?? null),
    countAvailability: availability,
    // A retained zero says that there was no citation to name.
    latestAvailability:
      entryAvailability === "unavailable" &&
      (reading || (availability === "updating" && !summary?.unreadCount))
        ? "updating"
        : entryAvailability,
  };
}
