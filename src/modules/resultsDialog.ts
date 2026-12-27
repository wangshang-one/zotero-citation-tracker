import {
  getMonitoringProjectionHealth,
  retryMonitoringProjection,
  subscribeMonitoringProjectionStatus,
} from "./monitoringProjection";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import { CitationCenterHost } from "./citationCenterHost";
import { CenterLayout } from "./centerLayout";
import { CardImports } from "./cardImports";
import { CenterMapView } from "./centerMapView";
import { mapLines, mapLinesValue } from "./citationGraphFlow";
import { mapLayoutChoice } from "./citationGraphLayout";
import { mapYearsChoice } from "./mapPane";
import { CenterRail } from "./centerRail";
import { CenterSidebar } from "./centerSidebar";
import { CenterReferenceView } from "./centerReferenceView";
import { CenterRequestQueue } from "./centerRequestQueue";
import { CenterCleanup } from "./centerCleanup";
import { sharedWindowGeometry } from "./featureWindowGeometry";
import {
  relationshipDoi,
  relationshipWorkId,
  type RelationshipIdentity,
  type RelationshipWork,
} from "./relationshipData";
import { PaneFooter, paneFooterFor } from "./paneFooter";
import {
  isOpenAlexRequestCancelled,
  openAlexErrorMessage,
  type OpenAlexCitingWork,
  type OpenAlexPagingProgress,
} from "./openalex";
import type { ItemCitationCheckResult } from "./doi";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
  type CitationCheckResult,
  type CitationStateItemIndex,
} from "./citationState";
import {
  readCitationResultCache,
  readCurrentCitationResultCache,
} from "./citationResultCache";
import type { CitationView } from "./trackerStore/contract";
import type { TrackerRead } from "./trackerStore/runtimeContract";
import {
  type PublicationTicket,
  publicationTicket,
  publishIf,
  ticketCurrent,
} from "../utils/publication";
import {
  activeTrackerRuntime,
  registerUnreadView,
  trackerLibraryIndex,
  subscribeTrackerAvailability,
  trackerItemPath,
  trackerMonitoringRevision,
  trackerProjectionAvailability,
  trackerReadState,
  trackerStoreRevision,
  trackUnreadViewWork,
  unreadAvailability,
  unreadPublicationBatch,
  unreadReadPublishable,
  unreadReadStamp,
  type UnreadReadStamp,
  trackerStoreEnabled,
  trackerStoreSuspended,
  trackerStoreWritable,
  watchTrackerSync,
} from "./trackerStoreAccess";
import type { PaperMonitored } from "./effectiveMonitoring";
import { getString } from "../utils/locale";
import { htmlElement, markUnreadAvailability } from "./windowDom";
import { getPref, setPref } from "../utils/prefs";
import { createCitationTemporalClassifier } from "./citationClassification";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import {
  classifyCitingWorkInLibraries,
  classifyCitingWorksInLibraries,
  type CitationLibraryStatus,
  type LocalCitationLibraryIndex,
} from "./citationLibrary";
import {
  currentReferenceItem,
  localReferenceSource,
  remoteReferenceSource,
  type ReferenceSource,
} from "./referenceCenterModel";
import { type ZoteroNavigationDestination } from "./citationNavigation";
import {
  listedWorkCard,
  monitoringDates,
  PaperInfoCard,
} from "./paperInfoCard";
import { showItemInZotero } from "./zoteroItemNavigator";
import {
  bindCitationResultList,
  citationResultFilterLabel,
  CitationResultListModel,
  type CitationResultFilter,
  type CitationResultListEntry,
} from "./citationResultList";
import {
  createCenterLibraryIndex,
  trackerCitationLibraryIndex,
  trackerCitations,
  trackerMonitoredItems as getEffectiveMonitoredItems,
  trackerMonitoringSnapshot,
  trackerPaperMonitored,
} from "./trackerStoreAccess";
import {
  CITATION_CENTER_RAIL_WIDTH,
  citationCenterSidebarRatio,
  citationCenterSidebarWidthFromRatio,
  citationCenterBatchProgress,
  defaultCitationCenterSidebarWidth,
  activateReusableCitationCenterWindow,
  selectCitationCenterCandidates,
  sortablePublicationDate,
  type CitationCenterCandidate,
  type CitationCenterMode,
  type CitationCenterSidebarFilter,
} from "./citationCenterModel";
import {
  buildCitationCenterDetailToolbar,
  citationCenterButton,
  citationCenterPaperDetail,
  workPublishedLine,
  MAP_FILTER_CHOICES,
  isMapView,
  mapFilterLabel,
  mapKind,
  MAP_FILTER_PREFIX,
  REFERENCE_FILTER_CHOICES,
  REFERENCE_FILTER_PREFIX,
  referenceFilterLabel,
  type CenterViewChoice,
  type MapFilter,
  type MapScope,
  type ReferenceFilterChoice,
  citationCenterShell,
  citationCenterWorkCard,
  citationCenterWorkRead,
  type StoreCitationCardState,
} from "./citationCenterView";
import { markResultRow } from "./resultRow";
import {
  CitationCoverageUnavailableError,
  citationCoverageUnavailableMessage,
  immediateCoverageReason,
  citationCoverageDoiChanged,
  citationCoverageMissingMessage,
  getCitationAvailability,
  getCitationCoverageRecord,
  isCitationCoverageAvailable,
} from "./citationCoverageState";
import {
  reportCitationWindowError,
  reportCitationWindowNotice,
} from "./citationWindowFeedback";
import {
  refreshCitationFromView,
  type CitationViewCheckProgress,
} from "./citationViewChecks";
import {
  captureCitationReadingPosition,
  focusReader,
  followReader,
  restoreCitationReadingPosition,
  returnReader,
  takeReader,
  type CitationReadingPosition,
  type ReaderPlace,
} from "./citationReadingPosition";
import {
  citationUiChangeReloadsCenterDetail,
  citationUiChangeUpdatesCenter,
  subscribeToReliableCitationUiChanges,
  retryFailedCitationUiConsumers,
  subscribeCitationUiStatus,
  type CitationUiChange,
} from "./citationUiInvalidation";

interface CitationCenterOpenRequest {
  initialData?: CitationPaperResults;
  focusedItem?: Zotero.Item;
  refreshFocused: boolean;
  intent: "activate" | "unread" | "refresh";
  /** The window's view to show; unset keeps the current one. */
  view?: CenterViewChoice;
  /** A remote work (no local item) to select, from the References entry
   * points (stage 4); its key is the sidebar's identity for it. */
  focusedRemote?: { key: string; id: string; doi: string; title: string };
}

interface ActiveCitationCenter {
  dialog: CitationCenterHost;
  phase: "opening" | "open" | "closing";
  /** Ends all that the window does; its closing may still take a moment. */
  end(): void;
  covers(target: {
    libraryID: number;
    key: string;
    workIds: readonly string[];
  }): boolean;
  dispatch(request: CitationCenterOpenRequest): void;
}

/** The Center's paper list under the tracker store switch: each row's
 * emphasis and the Unread filter count come from the summaries (design
 * package 3, T5). */
export const centerSidebarUnreadView = registerUnreadView({
  id: "center-sidebar",
  fields: [
    { id: "paper-unread", kind: "count", inputs: ["summaries"] },
    { id: "unread-filter", kind: "count", inputs: ["summaries"] },
  ],
  filters: ["monitored", "unread"],
});
/** The selected paper's cards under the tracker store switch. */
export const centerDetailUnreadView = registerUnreadView({
  id: "center-detail",
  fields: [
    {
      id: "cards",
      kind: "cards",
      inputs: ["citations", "library-index", "selection"],
    },
  ],
  filters: ["all", "new", "in-library", "not-in-library"],
});

const activeCitationCenters = new Map<string, ActiveCitationCenter>();
let independentWindowSequence = 0;
/** How often the windows have ended: an opening that waited meanwhile is off. */
let centerEnds = 0;
export function isCitationNotificationCovered(target: {
  libraryID: number;
  key: string;
  workIds: readonly string[];
}): boolean {
  return [...activeCitationCenters.values()].some((session) => {
    try {
      return session.phase === "open" && session.covers(target);
    } catch {
      return false;
    }
  });
}

/** The windows end with this call: what follows it takes the plugin away, and
 * `unload` comes later, after changes of the style that a window still hears. */
export function disposeCitationCenter(): void {
  centerEnds++;
  const sessions = [...activeCitationCenters.values()];
  activeCitationCenters.clear();
  for (const session of sessions) {
    const window = session.dialog.window;
    try {
      session.end();
    } catch (error) {
      Zotero.logError(error as Error);
    }
    try {
      if (window && !window.closed) window.close();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

export interface CitationPaperResults {
  libraryID: number;
  itemKey?: string;
  seedTitle: string;
  /** "date · venue" of a remote paper read on demand (stage 3c). */
  seedPublished?: string;
  doi: string;
  seedOpenAlexId: string;
  totalCount: number;
  works: OpenAlexCitingWork[];
  citationCheck: CitationCheckResult;
  initialFilter?: CitationResultFilter;
  /** Read through the relationship service for an unmonitored paper: no
   * baseline, no unread state, nothing recorded (stage 3c). */
  readOnly?: boolean;
  /** Of a read-only list: the DOI of the item it was read for, and how often
   * OpenAlex's record of the work says that it is cited. */
  readFor?: string;
  recordedCount?: number | null;
  /** Under the tracker store switch: each listed card's state by work ID,
   * from `TrackerRuntime.citations`. */
  storeCards?: Record<string, StoreCitationCardState>;
}

function citationPaperResultsFromCheck(
  result: ItemCitationCheckResult,
): CitationPaperResults {
  return {
    libraryID: result.libraryID,
    itemKey: result.itemKey,
    seedTitle: result.itemTitle,
    doi: result.doi,
    seedOpenAlexId: result.seedOpenAlexId,
    totalCount: result.totalCount,
    works: result.works,
    citationCheck: result.citationCheck,
    initialFilter: result.citationCheck.unreadWorkIds.length ? "new" : "all",
  };
}

/** One sidebar entry (stage 3c of doc/archive/CENTER_MERGE_PLAN.md): a monitored
 * or viewed local item, or a remote work known only by its OpenAlex identity
 * from the References history. `key` is the window's identity for it. */
interface CitationCenterPaper {
  key: string;
  title: string;
  item?: Zotero.Item;
  remote?: { id: string; doi: string };
  monitored: PaperMonitored;
  unreadCount: number;
  lastCheckedAt: string;
}

/** A relationship-service work in the shape the citing cards render. */
function citingWorkFromRelationship(
  work: RelationshipWork,
): OpenAlexCitingWork {
  const location =
    work.landingPageUrl || work.pdfUrl || work.venue
      ? {
          landing_page_url: work.landingPageUrl,
          pdf_url: work.pdfUrl,
          source: work.venue ? { display_name: work.venue } : null,
        }
      : null;
  return {
    id: `https://openalex.org/${relationshipWorkId(work.id)}`,
    title: work.title,
    publication_date: work.publicationDate,
    doi: work.doi ? `https://doi.org/${work.doi}` : null,
    primary_location: location,
    best_oa_location: null,
    authorships: work.authors.map((display_name) => ({
      author: { display_name },
    })),
    cited_by_count: work.citedByCount ?? null,
  };
}

/** Pages of citing works a read-only list reads before it stops and says
 * the list is partial; the Map's Citations mode has its own budget. */
const READ_ONLY_CITATION_PAGE_LIMIT = 10;
/** Cards painted between two yields of a batched store publication. */
const DETAIL_PUBLICATION_BATCH = 20;
/** Entries of the list's model built between two yields: they paint nothing,
 * so many more of them fit into one step than cards do. */
const DETAIL_MODEL_BATCH = 500;

function paperIdentity(item: Zotero.Item): string {
  return citationStateItemIdentity(item.libraryID, item.key);
}

/** The window's own `AbortController`: the chrome document's global, not the
 * plugin scope's, so a cancelled read aborts in the window that owns it. */
function centerAbortController(): AbortController {
  const constructor = ztoolkit.getGlobal(
    "AbortController",
  ) as typeof AbortController;
  return new constructor();
}

/** The unformatted date field is Zotero's multipart form, `YYYY-MM-DD` first. */
function publicationDateOf(item: Zotero.Item): string {
  try {
    return sortablePublicationDate(String(item.getField("date", true, true)));
  } catch {
    return "";
  }
}

/** The monitored papers with the focused one, in the window's order. */
function centerListedPapers(
  mode: CitationCenterMode,
  focusedItem: Zotero.Item | undefined,
  citationState: CitationStateItemIndex,
  monitoredItems: readonly Zotero.Item[],
): CitationCenterPaper[] {
  const papers: CitationCenterCandidate<Zotero.Item>[] = [];
  for (const item of monitoredItems) {
    if (!isCitationCoverageAvailable(item)) continue;
    const status = citationState.get(paperIdentity(item))?.status;
    papers.push({
      identity: paperIdentity(item),
      title: item.getDisplayTitle(),
      item,
      unreadCount: status?.unreadCount || 0,
      lastCheckedAt: status?.lastCheckedAt || "",
      monitored: true,
      publishedAt: publicationDateOf(item),
    });
  }
  const focusedStatus = focusedItem
    ? citationState.get(paperIdentity(focusedItem))?.status
    : undefined;
  const focusedMonitored = focusedItem
    ? trackerPaperMonitored(focusedItem)
    : false;
  // A monitored paper needs known coverage; an unmonitored one reads its
  // citations on demand (stage 3c), so a DOI is all it needs. So it is while
  // it is not known which of them the paper is.
  const focusedCandidate =
    focusedItem &&
    (focusedMonitored === true
      ? isCitationCoverageAvailable(focusedItem)
      : !immediateCoverageReason(focusedItem))
      ? {
          identity: paperIdentity(focusedItem),
          title: focusedItem.getDisplayTitle(),
          item: focusedItem,
          unreadCount: focusedStatus?.unreadCount || 0,
          lastCheckedAt: focusedStatus?.lastCheckedAt || "",
          monitored: focusedMonitored,
          publishedAt: publicationDateOf(focusedItem),
        }
      : undefined;
  return selectCitationCenterCandidates(mode, papers, focusedCandidate).map(
    ({ identity, title, item, unreadCount, lastCheckedAt, monitored }) => ({
      key: identity,
      title,
      item,
      monitored,
      unreadCount,
      lastCheckedAt,
    }),
  );
}

/** A card's work in the shape the cards render: the store's facts, with the
 * display cache filling what the facts lack. The cache never decides unread
 * or listed. */
function storeCitingWork(
  card: CitationView,
  cached: OpenAlexCitingWork | undefined,
): OpenAlexCitingWork {
  const facts = card.facts;
  const source = facts?.sourceName
    ? { display_name: facts.sourceName }
    : (cached?.primary_location?.source ?? null);
  return {
    id: `https://openalex.org/${card.work}`,
    title: facts?.title ?? cached?.title ?? null,
    publication_date:
      facts?.publicationDate ?? cached?.publication_date ?? null,
    doi: facts?.doi ? `https://doi.org/${facts.doi}` : (cached?.doi ?? null),
    primary_location:
      source || cached?.primary_location
        ? {
            landing_page_url:
              cached?.primary_location?.landing_page_url ?? null,
            pdf_url: cached?.primary_location?.pdf_url ?? null,
            source,
          }
        : null,
    best_oa_location: cached?.best_oa_location ?? null,
    authorships: cached?.authorships ?? null,
    cited_by_count: cached?.cited_by_count ?? null,
  };
}

const PENDING = { kind: "pending" } as const;

const itemDoi = (item: Zotero.Item): string =>
  String(item.getField("DOI") || "").trim();

/** Runs a step for each item in batches that yield; false once the ticket is
 * behind, and then no further step runs (design G-1, F7). */
async function inDetailBatches<T>(
  items: readonly T[],
  ticket: PublicationTicket,
  step: (item: T, index: number) => void,
): Promise<boolean> {
  for (let index = 0; index < items.length; index++) {
    if (index && index % DETAIL_MODEL_BATCH === 0)
      await unreadPublicationBatch(
        { view: "center-detail", remaining: items.length - index },
        ticket,
      );
    if (!ticketCurrent(ticket)) return false;
    step(items[index], index);
  }
  return true;
}

/** The listed cards of a monitored paper under the tracker store switch;
 * null when the store holds no history of it, or is not open. Pending also
 * when the ticket fell behind while the cards were prepared; `arrived` runs
 * once they are read, before that. */
async function storePaperResults(
  item: Zotero.Item,
  ticket: PublicationTicket = publicationTicket(trackerStoreRevision),
  arrived?: () => void,
): Promise<TrackerRead<CitationPaperResults | null>> {
  const path = trackerItemPath(item.libraryID, item.key);
  const paper = path
    ? activeTrackerRuntime()?.projection.summary(path)
    : undefined;
  if (!path || !paper) return { kind: "value", value: null };
  if (paper.kind !== "value") return paper.kind === "failed" ? paper : PENDING;
  const summary = paper.value;
  if (!summary?.seed) return { kind: "value", value: null };
  const read = await trackerCitations(path);
  if (read.kind !== "value") return read.kind === "failed" ? read : PENDING;
  publishIf(ticket, () => arrived?.());
  const cards = read.value.filter((card) => card.listed);
  const cached = await readCitationResultCache(summary.seed, item);
  const cachedWorks = new Map(
    (cached?.works ?? []).map((work) => [
      normalizeOpenAlexWorkId(work.id),
      work,
    ]),
  );
  const works: OpenAlexCitingWork[] = [];
  const titles = new Map<string, OpenAlexCitingWork>();
  const storeCards: Record<string, StoreCitationCardState> = {};
  const prepareWork = (card: CitationView) => {
    const work = storeCitingWork(card, cachedWorks.get(card.work));
    works.push(work);
    titles.set(card.work, work);
  };
  // The label of a version names another card's work, so it needs all works.
  const prepareCard = (card: CitationView) => {
    storeCards[card.work] = {
      unread: card.unread,
      canMarkUnread: card.alert && card.listed && !card.unread,
      paper: path,
      versions: card.versions.map((work) => {
        const other = titles.get(work);
        return {
          work,
          label: getString("result-version-label", {
            args: {
              work: [other?.title, other?.publication_date, work]
                .filter(Boolean)
                .join(" · "),
            },
          }),
        };
      }),
    };
  };
  if (
    !(await inDetailBatches(cards, ticket, prepareWork)) ||
    !(await inDetailBatches(cards, ticket, prepareCard))
  )
    return PENDING;
  const unreadWorkIds = cards
    .filter((card) => card.unread)
    .map((card) => card.work);
  const value: CitationPaperResults = {
    libraryID: item.libraryID,
    itemKey: item.key,
    seedTitle: item.getDisplayTitle(),
    doi: String(item.getField("DOI") || "").trim(),
    seedOpenAlexId: summary.seed,
    totalCount: summary.lastCheck?.totalCount ?? summary.knownCount,
    works,
    citationCheck: {
      baselineCreated: false,
      newWorkIds: [],
      unreadWorkIds,
      initializedAt: summary.startedAt ?? "",
      lastCheckedAt: summary.lastCheck?.at ?? summary.startedAt ?? "",
    },
    initialFilter: unreadWorkIds.length ? "new" : "all",
    storeCards,
  };
  return { kind: "value", value };
}

async function cachedPaperResults(
  item: Zotero.Item,
  citationState: CitationStateItemIndex = getCitationStateItemIndex(),
): Promise<CitationPaperResults | null> {
  if (trackerStoreEnabled()) {
    const read = await storePaperResults(item);
    return read.kind === "value" ? read.value : null;
  }
  const stateEntry = citationState.get(paperIdentity(item));
  if (!stateEntry) return null;
  const { status, snapshot } = stateEntry;
  const cached = await readCurrentCitationResultCache(
    status.seedOpenAlexId,
    status.lastCheckedAt,
    item,
  );
  if (
    !cached ||
    cached.target.libraryID !== item.libraryID ||
    cached.target.itemKey !== item.key
  ) {
    return null;
  }
  return {
    libraryID: item.libraryID,
    itemKey: item.key,
    seedTitle: item.getDisplayTitle(),
    doi: cached.target.doi,
    seedOpenAlexId: status.seedOpenAlexId,
    totalCount: status.totalCount,
    works: cached.works,
    citationCheck: {
      baselineCreated: false,
      newWorkIds: [],
      unreadWorkIds: [...snapshot.unreadWorkIds],
      initializedAt: status.initializedAt,
      lastCheckedAt: status.lastCheckedAt,
    },
    initialFilter: status.unreadCount ? "new" : "all",
  };
}

/**
 * What the window hands back to the parts that were built before it.
 *
 * The shell and the session registry are constructed before the window
 * document exists and must hand out callables at once, while the
 * implementations only exist once `initialize` has run. That gap is why the
 * closure grew seventeen `let name = () => {}` placeholders: a call arriving
 * early hit a function that did nothing and said nothing. One optional
 * bridge replaces the ones that cross the boundary, so "the window is not
 * ready yet" is a state that can be seen instead of a silent success.
 */
interface CenterBridge {
  chooseSidebarFilter(filter: CitationCenterSidebarFilter): void;
  refreshAll(): void;
  dispatch(request: CitationCenterOpenRequest): void;
}

/**
 * A placeholder that records the call it cannot serve.
 *
 * Inside the window's own scope the same gap exists in miniature, between
 * the first line of `initialize` and the line that assigns each function.
 * These keep their `let`, because turning them into `const` would make a
 * call in that window throw where it used to be absorbed, and that is a
 * behaviour change a move must not carry. They report instead.
 */
function notReady(name: string): () => void {
  return () => {
    Zotero.logError(
      new Error(`Citation Center: ${name} ran before the window was ready`),
    );
  };
}

function notReadyAsync(name: string): () => Promise<void> {
  const report = notReady(name);
  return () => {
    report();
    return Promise.resolve();
  };
}

async function openCitationCenterDialog(
  initialData?: CitationPaperResults,
  focusedItem?: Zotero.Item,
  requestedSidebarFilter?: CitationCenterSidebarFilter,
  refreshFocused = false,
  newWindow = false,
  view?: CenterViewChoice,
  focusedRemote?: CitationCenterOpenRequest["focusedRemote"],
  unread = false,
): Promise<void> {
  // An unread entry opens the left Unread list alongside the right Unread
  // Citations filter, including when it names a paper; every other one opens
  // on All.
  const initialSidebarFilter: CitationCenterSidebarFilter =
    requestedSidebarFilter ?? (unread ? "unread" : "monitored");
  const openRequest: CitationCenterOpenRequest = {
    initialData,
    focusedItem,
    refreshFocused,
    view: view ?? (unread ? "citations" : undefined),
    focusedRemote,
    intent: refreshFocused ? "refresh" : unread ? "unread" : "activate",
  };
  const registryKey = focusedItem
    ? `paper:${paperIdentity(focusedItem)}${newWindow ? `:window:${++independentWindowSequence}` : ""}`
    : focusedRemote && newWindow
      ? `paper:${focusedRemote.key}:window:${++independentWindowSequence}`
      : "overview";
  const paperWindow = Boolean(focusedItem);
  const activeCitationCenter = activeCitationCenters.get(registryKey);
  if (activeCitationCenter) {
    if (!activeCitationCenter.dialog.window) {
      activeCitationCenter.dispatch(openRequest);
      return;
    }
    if (
      activateReusableCitationCenterWindow(
        activeCitationCenter.dialog.window,
        openRequest,
        activeCitationCenter.dispatch,
      )
    ) {
      return;
    }
  }
  activeCitationCenters.delete(registryKey);

  const mode: CitationCenterMode = focusedItem
    ? "focused-paper"
    : "all-monitored";
  let citationState = getCitationStateItemIndex();
  let retainedPaper: CitationCenterPaper | undefined;
  let selectedUnavailable = false;
  // Every step of the window (a click, a change notice) asks for the paper
  // list many times. The listed papers are built once, and again as soon as
  // the monitored set or the state they are built from is another.
  let listed:
    | {
        items: readonly Zotero.Item[];
        state: CitationStateItemIndex;
        coverage: CitationStateItemIndex | undefined;
        papers: CitationCenterPaper[];
      }
    | undefined;
  /** The papers of the last list whose set was known, and the same papers
   * while it is not known which of them are monitored. */
  let lastListed: readonly CitationCenterPaper[] | undefined;
  let unknownListed: CitationCenterPaper[] | undefined;
  const listedPapers = () => {
    // Any change of a monitored item gives a new monitored set.
    const items = getEffectiveMonitoredItems();
    if (!items) {
      unknownListed ??= (
        lastListed ?? centerListedPapers(mode, focusedItem, citationState, [])
      ).map((paper) => ({ ...paper, monitored: "unknown" }));
      return unknownListed;
    }
    unknownListed = undefined;
    // Coverage is read from the store as it is now; the window's own state
    // can still be the one before.
    const coverage = trackerStoreEnabled()
      ? getCitationStateItemIndex()
      : undefined;
    if (
      listed?.items !== items ||
      listed.state !== citationState ||
      listed.coverage !== coverage
    ) {
      const built = {
        items,
        state: citationState,
        coverage,
        papers: centerListedPapers(mode, focusedItem, citationState, items),
      };
      listed = built;
      lastListed = built.papers;
      // Nothing announces a change of the legacy coverage state or of a
      // focused paper that is not monitored: such a list lasts one turn of
      // the event loop.
      if (
        !coverage ||
        (focusedItem && trackerPaperMonitored(focusedItem) !== true)
      )
        setTimeout(() => {
          if (listed === built) listed = undefined;
        }, 0);
    }
    return listed.papers;
  };
  const currentCenterPapers = () => {
    const papers = [...listedPapers()];
    // Keep only the current reading target; this never enables monitoring.
    if (retainedPaper && !papers.some((p) => p.key === selectedKey)) {
      if (!retainedPaper.item) papers.push(retainedPaper);
      else {
        const item = Zotero.Items.getByLibraryAndKey(
          retainedPaper.item.libraryID,
          retainedPaper.item.key,
        );
        const monitored = item && trackerPaperMonitored(item);
        if (
          item &&
          !item.deleted &&
          (monitored !== true || isCitationCoverageAvailable(item))
        ) {
          const status = citationState.get(selectedKey)?.status;
          papers.push({
            ...retainedPaper,
            monitored,
            item,
            title: item.getDisplayTitle(),
            unreadCount: status?.unreadCount || 0,
            lastCheckedAt: status?.lastCheckedAt || "",
          });
        }
      }
    }
    return papers;
  };
  const detailCache = new Map<string, CitationPaperResults>();
  // Under the tracker store switch every read of the selected paper's cards
  // counts; only the latest may render, so an older read that returns after
  // a change notice is dropped.
  let storeReads = 0;
  // Design R1/R2: the read the shown list comes from, with the gateway's
  // generation and the selection it was started under. The list is current
  // only while that read is; otherwise it is updating or unavailable. The
  // stamp goes with the cards: a newer read's becomes the list's when its
  // cards are shown, and until then the list is updating.
  // The list's library classification comes from the gateway's library
  // index (design R2), so its stamp carries the index generation as well:
  // while that index is pending, failed or newer, the list is unavailable.
  let detailStamp: UnreadReadStamp | undefined;
  const readStamps = new WeakMap<CitationPaperResults, UnreadReadStamp>();
  /** The latest read that arrived for the selection, shown yet or not. */
  let arrivedStamp: UnreadReadStamp | undefined;
  let detailReadGeneration = -1;
  // The library index generation the latest started read was taken under,
  // undefined when that read found no built index: once an index newer than
  // it is built, the list is read again (design R2).
  let detailReadIndex: number | undefined;
  const readStoreDetail = async (
    item: Zotero.Item,
  ): Promise<CitationPaperResults | null | "stale"> => {
    storeReads++;
    for (;;) {
      // Any async result publishes only while it is the latest request and
      // the store and library index generations still match (design R2, P2).
      const stamp = unreadReadStamp({
        index: true,
        selection: paperIdentity(item),
      });
      const ticket = publicationTicket(
        () => storeReads,
        () => unreadReadPublishable(stamp),
      );
      detailReadGeneration = stamp.store;
      detailReadIndex = stamp.index;
      const request = storeReads;
      const read = await trackUnreadViewWork(
        dialog.window,
        "center-detail",
        // The shown list stays, as updating, while the new cards are prepared.
        storePaperResults(item, ticket, () => {
          arrivedStamp = stamp;
        }).catch((error: unknown) => ({
          kind: "failed" as const,
          error,
        })),
      );
      if (request !== storeReads) return "stale";
      if (read.kind === "pending") {
        // The write that overtook the read publishes once it is settled, and
        // the list is read then; or it did already.
        if (trackerProjectionAvailability() === "current") continue;
        detailReadGeneration = -1;
        return "stale";
      }
      // A read started under an older generation never publishes: the
      // latest read is taken again under the current one.
      if (
        !publishIf(ticket, () => {
          arrivedStamp = read.kind === "value" ? stamp : undefined;
        })
      )
        continue;
      if (read.kind === "failed") {
        detailStamp = undefined;
        throw read.error;
      }
      if (!read.value) return null;
      readStamps.set(read.value, stamp);
      // Without a built index the list cannot be classified: it stays
      // unavailable, and is read again once the index is built.
      if (trackerLibraryIndex().kind !== "value") {
        detailReadIndex = undefined;
        return "stale";
      }
      return read.value;
    }
  };
  // A displayed load failure the user has not resolved. A background update
  // must not replace it with the stale results it failed to refresh.
  let unresolvedLoadFailure: string | undefined;
  /** The selection whose load from the network failed: only the user, not
   * the next write of the store, asks for it again. */
  let failedLoadSelection: number | undefined;
  const cacheDetail = (key: string, data: CitationPaperResults) => {
    if (unresolvedLoadFailure === key) unresolvedLoadFailure = undefined;
    detailCache.delete(key);
    detailCache.set(key, data);
    while (detailCache.size > 8)
      detailCache.delete(detailCache.keys().next().value!);
  };
  if (initialData && focusedItem) {
    cacheDetail(paperIdentity(focusedItem), initialData);
  }
  let selectedKey = focusedItem ? paperIdentity(focusedItem) : "";
  let selectionVersion = 0;
  let navigationRevision = 0;
  let requestedResultFilter:
    { selection: number; filter: CitationResultFilter } | undefined;
  let activeLoadController: AbortController | undefined;
  let activeBatchController: AbortController | undefined;
  let dialogClosed = false;
  const cancelUiWaits = new Set<() => void>();
  const signalViewAvailability = () => {
    for (const resolve of [...cancelUiWaits]) resolve();
  };
  // The window's view (doc/archive/MAP_MERGE_PLAN.md): global, chosen in the left
  // pane; switching the view keeps the paper and selecting a paper keeps the
  // view. An entry naming a view sets it.
  let currentView: CenterViewChoice = view ?? "citations";
  const pendingOpenRequests: CitationCenterOpenRequest[] = [];
  /** Requests that arrive before the window is ready wait here; the window
   * drains them the moment it has something to answer with. This one is not
   * a placeholder — the queue is the answer while there is no window. */
  const queueOpenRequest = (request: CitationCenterOpenRequest) => {
    if (
      (request.intent !== "activate" || request.focusedRemote) &&
      !pendingOpenRequests.some(
        (pending) => pending.intent === request.intent,
      ) &&
      !(refreshFocused && request.intent === "refresh")
    )
      pendingOpenRequests.push(request);
  };
  let bridge: CenterBridge | undefined;
  const cleanup = new CenterCleanup((error) => Zotero.logError(error as Error));
  /** The bridge, or a record that something reached the window too early. */
  const ready = (): CenterBridge | undefined => {
    if (!bridge)
      Zotero.logError(
        new Error("Citation Center: the window answered before it existed"),
      );
    return bridge;
  };
  // Since the 2026-09-22 user decision, window size is never remembered:
  // every window opens at the shared computed default.
  const { width: defaultWidth } = sharedWindowGeometry();
  const preferredSidebarRatio = citationCenterSidebarRatio(
    getPref("citationCenterSidebarRatio"),
  );
  const initialLayoutWidth = defaultWidth - CITATION_CENTER_RAIL_WIDTH;
  const sidebarWidth =
    preferredSidebarRatio === undefined
      ? defaultCitationCenterSidebarWidth(initialLayoutWidth)
      : citationCenterSidebarWidthFromRatio(
          preferredSidebarRatio,
          initialLayoutWidth,
        );

  const dialog = new CitationCenterHost(
    citationCenterShell(sidebarWidth, {
      setSidebarFilter: (filter) => {
        navigationRevision++;
        ready()?.chooseSidebarFilter(filter);
      },
      refreshAll: () => ready()?.refreshAll(),
    }),
  );
  const session: ActiveCitationCenter = {
    dialog,
    phase: "opening",
    end: () => {
      if (dialogClosed) return;
      dialogClosed = true;
      selectionVersion++;
      navigationRevision++;
      // A read of the list from the store stops at its next step.
      storeReads++;
      session.phase = "closing";
      dialog.window?.removeEventListener(
        "sizemodechange",
        signalViewAvailability,
      );
      dialog.window?.removeEventListener("activate", signalViewAvailability);
      activeLoadController?.abort();
      activeBatchController?.abort();
      cleanup.stopSubscriptions();
      for (const cancel of [...cancelUiWaits]) cancel();
      cleanup.dispose();
      if (activeCitationCenters.get(registryKey) === session)
        activeCitationCenters.delete(registryKey);
    },
    covers: () => false,
    // Before the window exists the queue is the answer, so this one asks
    // for no report.
    dispatch: (request) =>
      bridge ? bridge.dispatch(request) : queueOpenRequest(request),
  };

  const guardWindowLoad = (initialize: () => void) => () => {
    try {
      initialize();
    } catch (error) {
      session.end();
      try {
        dialog.window?.close();
      } finally {
        Zotero.logError(error as Error);
      }
    }
  };
  dialog.setDialogData({
    loadCallback: guardWindowLoad(() => {
      const window = dialog.window;
      if (!window) return;
      if (
        activeCitationCenters.get(registryKey) !== session ||
        session.phase === "closing"
      ) {
        window.close();
        return;
      }
      const document = window.document;
      followReader(document);
      const rail = new CenterRail(document);
      document.getElementById("citation-center-host")!.prepend(rail.element);
      // The rail that cannot listen claims nothing; the window opens all the same.
      try {
        const end = watchTrackerSync((state) => rail.showSync(state));
        if (end) cleanup.register("rail", end);
      } catch (error) {
        Zotero.logError(error as Error);
      }
      // The window's own functions. Each is assigned once below, and until
      // then reports a call rather than absorbing it. They are declared
      // together so the order of assignment stays visible while the regions
      // below move out one at a time (doc/plans/CENTER_DECOMPOSITION_PLAN.md).
      let switchView: (view: CenterViewChoice) => void = notReady("switchView");
      let renderDetail: (
        data: CitationPaperResults | null,
        expectedSelectionVersion?: number,
      ) => Promise<void> = notReadyAsync("renderDetail");
      let selectPaper: (
        paper: CitationCenterPaper,
        refreshImmediately?: boolean,
        rerenderSidebar?: boolean,
        filter?: CitationResultFilter,
        view?: CenterViewChoice,
      ) => Promise<void> = notReadyAsync("selectPaper");
      /** Not a placeholder: the selected paper's refresh is reassigned as
       * the selection changes, and is a no-op while nothing can be
       * refreshed. */
      let refreshSelectedPaper = () => {};
      let refreshAllPapers: () => Promise<void> =
        notReadyAsync("refreshAllPapers");
      let dispatchOpenRequest: (request: CitationCenterOpenRequest) => void =
        notReady("dispatchOpenRequest");
      // The left pane: the filters, the list and the marks on each row
      // (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 4).
      const sidebar = new CenterSidebar<CitationCenterPaper>(
        {
          document,
          get closed() {
            return dialogClosed;
          },
          papers: () => currentCenterPapers(),
          selectedKey: () => selectedKey,
          openWork: () => {
            const paper = currentCenterPapers().find(
              ({ key }) => key === selectedKey,
            );
            if (paper) return { paper };
            if (retainedPaper?.key !== selectedKey) return undefined;
            // Not one of the papers that the list can hold: monitored without
            // confirmed citations, in the bin, or gone.
            const { item } = retainedPaper;
            const monitored = item ? trackerPaperMonitored(item) : false;
            return {
              paper: { ...retainedPaper, monitored },
              unconfirmed:
                item && monitored === true && citationCoverageDoiChanged(item)
                  ? "doi-changed"
                  : "other",
            };
          },
          monitoredCount: () => getEffectiveMonitoredItems()?.length,
          select: (paper) => {
            navigationRevision++;
            void selectPaper(paper).catch((error) =>
              reportCitationWindowError(sidebarFeedback(), error),
            );
          },
          openInNewWindow: (paper, filter) => {
            const failed = (error: unknown) =>
              reportCitationWindowError(sidebarFeedback(), error);
            void showCitationCenter({
              focusedItem: paper.item,
              sidebarFilter: filter,
              newWindow: true,
              view: currentView,
            }).catch(failed);
          },
          openDestination: (destination) => openDestination(destination),
          nameOpenWork: (content) =>
            sidebarFooter.setStatus("open-work", content),
          refreshActionsChanged: () => updateRefreshActionState(),
          ensureFits: () => centerLayout?.ensureSidebarFits(),
          unreadAvailability: () =>
            trackerMonitoringSnapshot().pending
              ? "unavailable"
              : trackerStoreEnabled()
                ? trackerProjectionAvailability()
                : "current",
        },
        initialSidebarFilter,
      );
      cleanup.register("sidebar", () => sidebar.dispose());
      // Each pane's transient information lives in its footer (user
      // decision 2026-09-23): the sidebar's Refresh All progress and
      // list-level messages, the detail pane's refresh/restore progress with
      // its Cancel, load failures and card-action outcomes.
      const sidebarFooter = new PaneFooter(document, {
        scope:
          document.querySelector('[data-feedback-scope="sidebar"]') ??
          undefined,
        ids: {
          progress: "citation-center-batch-progress",
          bar: "citation-center-batch-progress-bar",
          text: "citation-center-batch-progress-text",
        },
        next: () => [refreshAllButton()],
      });
      document
        .getElementById("citation-center-sidebar-footer")
        ?.append(sidebarFooter.element);
      const detailFooter = new PaneFooter(document, {
        scope:
          document.querySelector('[data-feedback-scope="detail"]') ?? undefined,
        ids: {
          progress: "citation-center-detail-progress",
          bar: "citation-center-detail-progress-bar",
          text: "citation-center-detail-progress-text",
          control: "citation-center-detail-progress-cancel",
        },
        next: () => [
          document.querySelector<HTMLButtonElement>(
            "#citation-center-detail .cc-detail-message button",
          ),
          toolbar.refresh,
        ],
      });
      // Each view has its own footer; the host of the inactive view's
      // footer is hidden with that view.
      const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
        document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          tag,
        ) as HTMLElementTagNameMap[K];
      const citationsFooterHost = html("div");
      citationsFooterHost.id = "citation-center-citations-footer";
      citationsFooterHost.append(detailFooter.element);
      const referencesFooterHost = html("div");
      referencesFooterHost.id = "citation-center-references-footer";
      referencesFooterHost.hidden = true;
      document
        .getElementById("citation-center-detail-footer")
        ?.append(citationsFooterHost, referencesFooterHost);
      window.addEventListener("sizemodechange", signalViewAvailability);
      window.addEventListener("activate", signalViewAvailability);
      document.documentElement?.setAttribute(
        "data-citation-window-key",
        registryKey,
      );
      type DetailValue = {
        work: OpenAlexCitingWork;
        libraryStatus: CitationLibraryStatus;
      };
      type DetailEntry = CitationResultListEntry<DetailValue>;
      let detailView:
        | {
            key: string;
            signature: string;
            model: CitationResultListModel<DetailValue>;
            render: (options?: { resetReadingPosition?: boolean }) => void;
            /** A long list of the store is painted in batches. */
            batched: boolean;
            /** The model its entries were last built for (`detailModel`). */
            built: string;
            /** Its entries, and the index of local items that classified
             * them. */
            entries: DetailEntry[];
            index: LocalCitationLibraryIndex;
          }
        | undefined;
      /** The entries with those classified anew whose DOI has another list of
       * local items than in `from`; the same array when there is none. */
      const reclassified = (
        entries: DetailEntry[],
        data: CitationPaperResults,
        from: LocalCitationLibraryIndex,
        now: LocalCitationLibraryIndex,
      ): DetailEntry[] => {
        const moved = ({ value }: DetailEntry) => {
          const { normalizedDoi } = value.libraryStatus;
          return from.get(normalizedDoi) !== now.get(normalizedDoi);
        };
        if (from === now || !entries.some(moved)) return entries;
        return entries.map((entry) => {
          if (!moved(entry)) return entry;
          const libraryStatus = classifyCitingWorkInLibraries(
            entry.value.work,
            data.libraryID,
            now,
          );
          return {
            ...entry,
            value: { ...entry.value, libraryStatus },
            libraryStatus: libraryStatus.kind,
          };
        });
      };
      /** A change of single items, which the index of local items took in
       * without a scan: the shown list stays as it is, but for the works whose
       * local items changed. After a scan the list is read again instead. */
      const reclassifyDetail = () => {
        const data = detailCache.get(selectedKey);
        const now = trackerReadState(trackerLibraryIndex()).value?.dois;
        if (
          !detailView ||
          detailView.key !== selectedKey ||
          !data ||
          !now ||
          (!data.readOnly &&
            unreadAvailability(detailStamp, selectedKey) === "unavailable")
        )
          return;
        const { entries, index } = detailView;
        detailView.index = now;
        detailView.entries = reclassified(entries, data, index, now);
        if (detailView.entries === entries) return;
        detailView.model.replaceEntries(detailView.entries);
        detailView.render();
      };
      /** What a list and its cards' actions belong to: another one is built
       * anew, the same one changes only where it differs. */
      const detailSignature = (key: string, data: CitationPaperResults) =>
        JSON.stringify([
          key,
          data.seedOpenAlexId,
          Boolean(data.readOnly),
          Boolean(data.storeCards),
        ]);
      const addPaperDetail = (container: Element) =>
        ztoolkit.UI.appendElement(citationCenterPaperDetail(), container);
      let renderVersion = 0;
      // Under the store switch the list's actions come back only once the
      // repaint of the current model has completed (design R1, R2, G-1): the
      // model is identified by its read (store and index generations,
      // selection), the latest request for a read and the render that built
      // it. A repaint of an older model, a filter's included, restores
      // nothing.
      const detailModel = () =>
        JSON.stringify([
          detailStamp?.store,
          detailStamp?.index,
          detailStamp?.selection,
          storeReads,
          renderVersion,
        ]);
      let paintedModel: string | undefined;
      /** The store state the paper list was last painted from. */
      let paintedSidebar: string | undefined;
      const sidebarState = () =>
        [
          trackerStoreRevision(),
          trackerMonitoringRevision(),
          trackerProjectionAvailability(),
        ].join(" ");
      /** What each asynchronous paint of the list depends on (design P2). */
      const detailTicket = (stamp = detailStamp) =>
        publicationTicket(
          detailModel,
          () => unreadAvailability(stamp, selectedKey),
          () => selectionVersion,
          () => dialogClosed,
        );
      /** Starts the read; the shown list is behind it from now on. */
      const startStoreDetail = (item: Zotero.Item) => {
        const read = readStoreDetail(item);
        paintDetailAvailability();
        return read;
      };
      /** What the card of the open work says, in every view: the star of the
       * shown Map, or what Zotero and a list have of the work. */
      const openWorkCard = () => {
        const paper = openWork()!;
        const star = isMapView(currentView) ? mapView.starCard() : undefined;
        if (star) return star;
        const item = paper.item && currentItem(paper.item);
        const checked = confirmedCheck(paper);
        const cached = detailCache.get(paper.key);
        // A list that was read on demand is of the DOI that its item had then.
        const read =
          cached?.readOnly && (!item || cached.readFor === itemDoi(item))
            ? cached
            : undefined;
        const work = referenceView.remoteWorkFor(paper.key);
        return listedWorkCard({
          title: paper.title,
          item,
          work,
          doi: item ? itemDoi(item) : paper.remote?.doi || read?.doi || "",
          openAlexId:
            checked?.seedOpenAlexId ||
            read?.seedOpenAlexId ||
            paper.remote?.id ||
            "",
          published: read?.seedPublished || "",
          citedBy: read?.recordedCount ?? checked?.entry?.snapshot.totalCount,
          monitored: paper.monitored,
          dates: openWorkDates(paper),
          index: libraryIndex.current,
          feedback: contentScroller,
          // Your own item can have another DOI than the work.
          add: work && !item ? cardImports.adding(work) : undefined,
        });
      };
      /** The work that the present DOI of a local paper is confirmed to name, with
       * what the checks recorded of that work. A paper whose DOI has changed has
       * none until a lookup confirms it: what is stored is of the old work. */
      const confirmedCheck = ({ key, item }: CitationCenterPaper) => {
        const current = item && currentItem(item);
        if (!current) return undefined;
        const availability = getCitationAvailability(current);
        if (availability.kind !== "available") return undefined;
        const { seedOpenAlexId } = availability;
        // The checks of the paper can be of another work than its lookup found:
        // a merge brings those that another computer made before the DOI changed.
        if (
          getCitationCoverageRecord(current)?.seedOpenAlexId !== seedOpenAlexId
        )
          return undefined;
        const entry = citationState.get(key);
        return {
          seedOpenAlexId,
          entry:
            entry?.status.seedOpenAlexId === seedOpenAlexId ? entry : undefined,
        };
      };
      /** The open work, also while the list cannot hold it: then whether it is
       * monitored is asked again. */
      const openWork = (): CitationCenterPaper | undefined => {
        const paper = selectedPaperEntry();
        if (paper || retainedPaper?.key !== selectedKey) return paper;
        const item = retainedPaper.item && currentItem(retainedPaper.item);
        return {
          ...retainedPaper,
          monitored: item ? trackerPaperMonitored(item) : false,
        };
      };
      const currentItem = ({ libraryID, key }: Zotero.Item) =>
        Zotero.Items.getByLibraryAndKey(libraryID, key) || undefined;
      const openWorkDates = (paper: CitationCenterPaper | undefined) =>
        paper?.monitored === true
          ? monitoringDates(confirmedCheck(paper)?.entry?.status)
          : [];
      const contentScroller = (): Element | null =>
        isMapView(currentView)
          ? mapView.main
          : currentView === "references"
            ? referenceView.main
            : document.getElementById("citation-center-detail");
      const selectedPaperEntry = () =>
        selectedKey
          ? currentCenterPapers().find((paper) => paper.key === selectedKey)
          : undefined;
      let mapScope: MapScope =
        getPref("mapScope") === "library" ? "library" : "all";
      const setMapScope = (scope: MapScope) => {
        mapScope = scope;
        setPref("mapScope", scope);
        mapView.setScope(scope);
      };
      const toolbar = buildCitationCenterDetailToolbar(document, {
        setView: (choice) => switchView(choice),
        setFilter: (value) => {
          if (value.startsWith(MAP_FILTER_PREFIX)) {
            mapView.setFilter(
              value.slice(MAP_FILTER_PREFIX.length) as MapFilter,
            );
            return;
          }
          if (value.startsWith(REFERENCE_FILTER_PREFIX)) {
            referenceView.setFilter(
              value.slice(
                REFERENCE_FILTER_PREFIX.length,
              ) as ReferenceFilterChoice,
            );
            return;
          }
          if (!detailView) {
            // A store list still being read keeps the choice for its render.
            if (trackerStoreEnabled())
              requestedResultFilter = {
                selection: selectionVersion,
                filter: value as CitationResultFilter,
              };
            return;
          }
          detailView.model.setFilter(value as CitationResultFilter);
          detailView.render({ resetReadingPosition: true });
        },
        setYear: (value) =>
          mapView.setYear(
            value === "all" ? "all" : (Number(value) as 3 | 5 | 10),
          ),
        setLevel: (value) => mapView.setLevel(Number(value) as 1 | 2 | 3),
        refresh: () => {
          if (isMapView(currentView)) {
            if (mapView.toolbar?.canContinue) mapView.continueShown();
            else mapView.refreshShown();
            return;
          }
          if (currentView === "references") referenceView.read();
          else refreshSelectedPaper();
        },
        refreshAgain: () => {
          if (isMapView(currentView)) mapView.refreshShown();
          else referenceView.refresh();
        },
      });
      const toolbarHost = document.getElementById(
        "citation-center-detail-toolbar",
      ) as HTMLElement;
      toolbarHost.append(toolbar.element);
      const paperInfo = new PaperInfoCard({
        document,
        pane: toolbarHost.parentElement as HTMLElement,
        toolbar: toolbarHost,
        button: toolbar.info,
        get closed() {
          return dialogClosed;
        },
        work: () => openWork()?.key,
        content: openWorkCard,
        opening: () => mapView.closeCard(),
        report: (error: unknown) =>
          reportCitationWindowError(contentScroller(), error),
      });
      cleanup.register("paperInfo", () => paperInfo.dispose());
      const cardImports: CardImports = new CardImports({
        window,
        document,
        index: () => libraryIndex.current,
        parent: () => {
          const paper = openWork();
          return { key: selectedKey, libraryID: paper?.item?.libraryID };
        },
        footer: () => paneFooterFor(contentScroller()),
        changed: () => {
          if (dialogClosed) return;
          paperInfo.update();
          mapView.scheduleRender();
        },
      });
      cleanup.register("cardImports", () => cardImports.dispose());

      // Stage 3d of doc/archive/CENTER_MERGE_PLAN.md: the References View is the
      // References Center pane hosted here. The model, the imports service
      // and the library index the standalone window owned live in this
      // controller; the pane renders into its own scroller with its own
      // footer, both shown only while the view is active.
      // Which local items hold a work: one fact both views read, owned by
      // neither (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 2a).
      const libraryIndex = createCenterLibraryIndex({
        get closed() {
          return dialogClosed;
        },
        beginning: () => {
          // Stop advertising old locations at once; the sidebar footer
          // reports the scan so Unresolved reads as "not checked yet".
          referenceView.markLocalAvailabilityStale();
          renderReferenceIndexStatus();
          referenceView.scheduleRender();
        },
        settled: () => {
          membershipIndex = libraryIndex.current;
          renderReferenceIndexStatus();
          referenceView.scheduleRender();
          mapView.scheduleRender();
          paperInfo.update();
        },
      });
      cleanup.register("index", () => libraryIndex.dispose());
      // What the last scan found, kept for the Map until a new one ends.
      let membershipIndex = libraryIndex.current;
      const renderReferenceIndexStatus = () =>
        sidebarFooter.setStatus(
          "library-index",
          libraryIndex.loading
            ? getString("reference-center-checking-library")
            : null,
        );
      // The References view: its section, its footer, the model behind it
      // and the imports it can start (doc/plans/CENTER_DECOMPOSITION_PLAN.md,
      // step 2b).
      const referenceView = new CenterReferenceView(
        {
          window,
          document,
          windowKey: registryKey,
          get closed() {
            return dialogClosed;
          },
          index: () => libraryIndex.current,
          indexFailed: () => libraryIndex.failed,
          refreshIndex: () => libraryIndex.refresh(),
          showing: () => currentView === "references",
          selectedKey: () => selectedKey,
          openSource: (source) => {
            const paper = paperFromSource(source);
            if (paper)
              void selectPaper(paper, false, true, undefined, "references");
          },
          refreshButton: () => toolbar.refresh,
          toolbarChanged: () => applyToolbarState(),
        },
        referencesFooterHost,
        addon.data.relationships,
      );
      cleanup.register("references", () => referenceView.dispose());
      if (!referenceView.available) toolbar.setOnlyList();
      // Map views (doc/archive/MAP_MERGE_PLAN.md): the graph is hosted here. The
      // controller owns one PaperMapSession per paper and direction under
      // the shared capacity budget; the pane owns the drawing, the
      // expansion strip and the node card, in its own section with its own
      // footer, both shown only while a Map view is active.
      // The Map views: the region, one session per paper and direction, and
      // the fullscreen the region can take (doc/plans/CENTER_DECOMPOSITION_PLAN.md,
      // step 3).
      const mapView: CenterMapView = new CenterMapView(
        {
          window,
          document,
          get closed() {
            return dialogClosed;
          },
          index: () => libraryIndex.current,
          membershipIndex: () => membershipIndex,
          currentView: () => currentView,
          selectedPaper: () => selectedPaperEntry(),
          setCurrentPaper: (node) => {
            const paper = paperForWork(node);
            if (paper) void selectPaper(paper);
          },
          setScope: setMapScope,
          setLines: (lines) => {
            setPref("mapLines", mapLinesValue(lines));
            mapView.setLines(lines);
          },
          setLayout: (layout) => {
            setPref("mapLayout", layout);
            mapView.setLayout(layout);
          },
          setYears: (years) => {
            setPref("mapYears", years);
            mapView.setYears(years);
          },
          refreshButton: () => toolbar.refresh,
          toolbarChanged: () => applyToolbarState(),
          paperTitle: () => openWork()?.title ?? "",
          monitoringDates: () => openWorkDates(openWork()),
          adding: (work, star) =>
            star && openWork()?.item ? undefined : cardImports.adding(work),
          cardOpened: () => paperInfo.close(),
          starChanged: () => paperInfo.update(),
          relayout: () => {
            if (mapView.fullscreen) paperInfo.close();
            centerLayout?.relayout();
          },
        },
        addon.data.relationships,
        { after: referenceView.main, footerAfter: referencesFooterHost },
      );
      cleanup.register("map", () => mapView.dispose());
      mapView.setLines(mapLines(getPref("mapLines")));
      mapView.setLayout(mapLayoutChoice(getPref("mapLayout")));
      mapView.setYears(mapYearsChoice(getPref("mapYears")));
      mapView.setScope(mapScope);
      const unsubscribeReferenceIndex = subscribeToReliableCitationUiChanges(
        async (change) => {
          if (change.kind === "library-scope") await libraryIndex.refresh();
        },
      );
      cleanup.register("referenceIndexSubscription", unsubscribeReferenceIndex);
      // A window's own index starts empty. The gateway's is built only if it
      // was never built or failed: it follows the library's changes itself.
      if (!libraryIndex.current && !libraryIndex.loading)
        void libraryIndex
          .refresh()
          .catch((error: unknown) => referenceView.report(error));
      /** The selected paper as a reference source for the model. */
      const referenceSourceFor = (
        paper: CitationCenterPaper,
      ): ReferenceSource | undefined => {
        if (paper.item) {
          const item = Zotero.Items.getByLibraryAndKey(
            paper.item.libraryID,
            paper.item.key,
          );
          return item && !item.deleted ? localReferenceSource(item) : undefined;
        }
        if (paper.remote)
          return remoteReferenceSource({
            id: paper.remote.id || undefined,
            doi: paper.remote.doi || undefined,
            title: paper.title,
          });
        return undefined;
      };
      /** A source the pane opens (a card's View This Work's References) as
       * a sidebar paper. */
      const paperFromSource = (
        source: ReferenceSource,
      ): CitationCenterPaper | undefined => {
        if (source.kind === "remote")
          return {
            key: source.key,
            title: source.title,
            remote: {
              id: source.identity.kind === "id" ? source.identity.value : "",
              doi: source.doi,
            },
            monitored: false,
            unreadCount: 0,
            lastCheckedAt: "",
          };
        const item = currentReferenceItem(source);
        if (!item) return undefined;
        const status = citationState.get(source.key)?.status;
        return {
          key: source.key,
          title: item.getDisplayTitle(),
          item,
          monitored: trackerPaperMonitored(item),
          unreadCount: status?.unreadCount || 0,
          lastCheckedAt: status?.lastCheckedAt || "",
        };
      };
      /** The toolbar follows the active view: the References View's
       * state comes from the pane's last render, the Citations View's from
       * the detail and its loads. */
      const applyToolbarState = () => {
        if (dialogClosed) return;
        const refresh = toolbar.refresh;
        toolbar.setTitle(openWork()?.title ?? "");
        paperInfo.update();
        const kind = mapKind(currentView);
        if (kind) {
          const state = mapView.toolbar;
          toolbar.filter.disabled = !state;
          toolbar.year.disabled = !state;
          toolbar.level.disabled = !state || kind === "both";
          toolbar.year.value = String(state?.year ?? "all");
          toolbar.level.value = String(state?.level ?? 1);
          toolbar.year.title = state
            ? getString("map-year-summary", {
                args: {
                  loaded: state.loadedCount,
                  visible: state.visibleCount,
                  hidden: state.yearHiddenCount,
                },
              })
            : "";
          toolbar.level.title =
            kind === "both"
              ? getString("map-one-level")
              : state
                ? getString("map-level-progress", {
                    args: {
                      complete: state.completeLevel,
                      target: state.level,
                      pending: state.pending,
                      failed: state.failed,
                    },
                  })
                : "";
          const remembered: MapFilter =
            mapScope === "library" ? "local" : "all";
          const filterValue = `${MAP_FILTER_PREFIX}${state?.filter ?? remembered}`;
          if (toolbar.filter.value !== filterValue)
            toolbar.filter.value = filterValue;
          for (const value of MAP_FILTER_CHOICES) {
            const label = mapFilterLabel(value, kind, state?.partial);
            // Until the cards of every monitored paper in view have been
            // read, the unread count is not confirmed: it says whether it is
            // still arriving or unavailable instead of showing a number.
            const unconfirmed =
              value === "unread" &&
              state &&
              !state.unreadReady &&
              !state.unreadUpdating
                ? state.unreadFailed
                  ? "map-unread-unavailable"
                  : "map-unread-pending"
                : undefined;
            toolbar.filter.setOptionLabel(
              `${MAP_FILTER_PREFIX}${value}`,
              unconfirmed
                ? getString(unconfirmed, { args: { label } })
                : getString("result-filter-count", {
                    args: { label, count: state?.counts[value] ?? 0 },
                  }),
            );
          }
          // Unread Citations is a choice of the Maps with citing works; the
          // References Map has no unread state of its own. It acts only on a current
          // unread state; values kept while it updates are shown, not acted
          // on (design R1, R2).
          toolbar.filter.setOptionHidden(
            `${MAP_FILTER_PREFIX}unread`,
            kind === "references",
          );
          toolbar.filter.setOptionDisabled(
            `${MAP_FILTER_PREFIX}unread`,
            Boolean(state && !state.unreadReady),
          );
          delete refresh.dataset.referenceRead;
          if (state?.canContinue)
            toolbar.setRefreshLabel(
              getString("reference-center-continue"),
              getString("map-refresh"),
            );
          else toolbar.setRefreshLabel(getString("map-refresh"));
          toolbar.setRefreshEnabled(
            Boolean(state?.refreshEnabled) && !activeBatchController,
          );
          if (state?.attention) refresh.setAttribute("data-attention", "true");
          else refresh.removeAttribute("data-attention");
          return;
        }
        if (currentView === "references") {
          const state =
            referenceView.loadedKey === selectedKey
              ? referenceView.toolbar
              : undefined;
          toolbar.filter.disabled = !state?.filterEnabled;
          const filterValue = `${REFERENCE_FILTER_PREFIX}${state?.filter ?? "all"}`;
          if (toolbar.filter.value !== filterValue)
            toolbar.filter.value = filterValue;
          for (const value of REFERENCE_FILTER_CHOICES)
            toolbar.filter.setOptionLabel(
              `${REFERENCE_FILTER_PREFIX}${value}`,
              getString("result-filter-count", {
                args: {
                  label: referenceFilterLabel(value),
                  count: state?.counts[value] ?? 0,
                },
              }),
            );
          const readState = state?.read ?? "refresh";
          toolbar.setRefreshLabel(
            getString(`reference-center-${readState}`),
            readState === "continue"
              ? getString("reference-center-refresh")
              : undefined,
          );
          refresh.dataset.referenceRead = readState;
          toolbar.setRefreshEnabled(
            Boolean(state?.readEnabled) && !activeBatchController,
          );
          // A stopped or stale read colours the button like the Unresolved
          // badge: the lasting reminder lives on the control, not the footer.
          if (state?.attention) refresh.setAttribute("data-attention", "true");
          else refresh.removeAttribute("data-attention");
          return;
        }
        delete refresh.dataset.referenceRead;
        refresh.removeAttribute("data-attention");
        toolbar.setRefreshLabel(getString("action-refresh-citations"));
        toolbar.setRefreshEnabled(
          !selectedUnavailable &&
            !activeBatchController &&
            !activeLoadController &&
            (!trackerStoreEnabled() || trackerStoreWritable()),
        );
        // The filter and Map buttons act on the rendered detail only; a
        // read-only list has no Unread choice.
        const detailShown =
          detailView?.key === selectedKey &&
          Boolean(document.getElementById("citation-center-paper-detail"));
        toolbar.filter.disabled = !detailShown;
        // The dropdown shows the citations choice again after a view switch.
        if (detailShown && detailView) {
          const current = detailView.model.viewState().filter;
          if (toolbar.filter.value !== current) toolbar.filter.value = current;
        }
        toolbar.filter.setOptionHidden(
          "new",
          Boolean(detailCache.get(selectedKey)?.readOnly),
        );
      };
      const showView = (requested: CenterViewChoice) => {
        const next: CenterViewChoice =
          requested !== "citations" && !referenceView.available
            ? "citations"
            : requested;
        currentView = next;
        if (!isMapView(next)) mapView.setFullscreen(false);
        const citationsMain = document.getElementById(
          "citation-center-detail",
        ) as HTMLElement | null;
        if (citationsMain) citationsMain.hidden = next !== "citations";
        referenceView.setVisible(next === "references");
        mapView.setVisible(isMapView(next));
        citationsFooterHost.hidden = next !== "citations";
        referencesFooterHost.hidden = next !== "references";
        toolbar.setView(next);
        document.documentElement?.setAttribute(
          "data-citation-center-view",
          next,
        );
        if (next === "references") {
          const paper = selectedKey
            ? currentCenterPapers().find((p) => p.key === selectedKey)
            : undefined;
          const source = paper ? referenceSourceFor(paper) : undefined;
          if (source) {
            referenceView.open(source);
          } else {
            // Nothing to show (no paper, or its item vanished): the view
            // must not keep the previous paper's list.
            referenceView.reset();
          }
        }
        if (isMapView(next)) mapView.show(next);
        else mapView.hide();
        applyToolbarState();
      };
      switchView = (next) => {
        if (dialogClosed) return;
        // A paper first shown in the References View has no citations detail
        // yet; switching to Citations loads it through the normal selection.
        if (
          next === "citations" &&
          selectedKey &&
          detailView?.key !== selectedKey &&
          !activeLoadController
        ) {
          const paper = currentCenterPapers().find(
            (candidate) => candidate.key === selectedKey,
          );
          if (paper) {
            void selectPaper(paper, false, false, undefined, "citations");
            return;
          }
        }
        showView(next);
      };
      /** A remote work named by a References entry point as a sidebar paper. */
      const paperFromRemote = (
        remote: NonNullable<CitationCenterOpenRequest["focusedRemote"]>,
      ): CitationCenterPaper => ({
        key: remote.key,
        title: remote.title,
        remote: { id: remote.id, doi: remote.doi },
        monitored: false,
        unreadCount: 0,
        lastCheckedAt: "",
      });
      /** The paper a References request names: an entry of the hosted model
       * when the work matches one (a local paper reached through its
       * OpenAlex identity, or the originating pane's own source), else the
       * remote work itself. */
      /** The sidebar paper for a work named by id or DOI: the hosted
       * model's entry when the work matches one (the originating pane's own
       * source first), else a library copy by DOI (the first when several
       * exist), else the remote work itself. */
      const paperForWork = (work: {
        id?: string;
        doi?: string | null;
        title?: string | null;
      }): CitationCenterPaper | undefined => {
        const source = remoteReferenceSource({
          id: work.id || undefined,
          doi: work.doi || undefined,
          title: work.title,
        });
        if (!source) return undefined;
        const matched = referenceView.matchingSource(source);
        const localCopy = (): CitationCenterPaper | undefined => {
          if (!source.doi) return undefined;
          for (const match of libraryIndex.current?.get(source.doi) ?? []) {
            const item = Zotero.Items.get(match.itemID);
            if (
              item &&
              !item.deleted &&
              item.key === match.itemKey &&
              item.libraryID === match.libraryID
            )
              return paperFromSource(localReferenceSource(item));
          }
          return undefined;
        };
        return (
          (matched && paperFromSource(matched)) ??
          localCopy() ??
          paperFromRemote({
            key: source.key,
            id: source.identity.kind === "id" ? source.identity.value : "",
            doi: source.doi,
            title: source.title,
          })
        );
      };
      const requestedReferencePaper = (
        request: CitationCenterOpenRequest,
      ): CitationCenterPaper | undefined =>
        request.focusedRemote
          ? (paperForWork({
              id: request.focusedRemote.id,
              doi: request.focusedRemote.doi,
              title: request.focusedRemote.title,
            }) ?? paperFromRemote(request.focusedRemote))
          : undefined;
      session.covers = (target) => {
        if (
          dialogClosed ||
          window.closed ||
          !document.hasFocus() ||
          window.windowState === window.STATE_MINIMIZED ||
          // A notification is covered only by a visible Citations View.
          currentView !== "citations" ||
          selectedKey !==
            citationStateItemIdentity(target.libraryID, target.key) ||
          detailView?.key !== selectedKey ||
          !detailView.signature
        )
          return false;
        const detail = document.getElementById("citation-center-detail");
        if (!detail) return false;
        const bounds = detail.getBoundingClientRect();
        const visible = new Set(
          [
            ...detail.querySelectorAll<HTMLElement>(
              "[data-citation-result-entry-id]",
            ),
          ]
            .filter((card) => {
              const rect = card.getBoundingClientRect();
              return rect.bottom > bounds.top && rect.top < bounds.bottom;
            })
            .map((card) =>
              normalizeOpenAlexWorkId(card.dataset.citationResultEntryId!),
            ),
        );
        return (
          target.workIds.length > 0 &&
          target.workIds.every((id) => visible.has(normalizeOpenAlexWorkId(id)))
        );
      };
      const reading = new Map<
        string,
        {
          view: { filter: CitationResultFilter; visibleLimit: number };
          position: CitationReadingPosition;
          /** Where the reader was as they went to another paper. */
          reader?: ReaderPlace;
        }
      >();
      const saveReading = () => {
        const container = document.getElementById(
          "citation-center-detail",
        ) as HTMLElement | null;
        if (
          detailView &&
          container?.querySelector("#citation-center-paper-detail")
        ) {
          reading.delete(detailView.key);
          reading.set(detailView.key, {
            view: detailView.model.viewState(),
            position: captureCitationReadingPosition(container),
          });
          while (reading.size > 50)
            reading.delete(reading.keys().next().value!);
        }
      };
      const projectionStatus = document.getElementById(
        "citation-center-projection-status",
      ) as HTMLElement;
      projectionStatus.setAttribute("role", "status");
      // The stylesheet default is display:none; mirror it inline so the
      // no-op guard below compares against a concrete value from the start.
      projectionStatus.style.display = "none";
      const statusText = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "span",
      );
      const retryButton = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "button",
      );
      retryButton.textContent = getString("projection-retry");
      retryButton.addEventListener("click", () => {
        retryMonitoringProjection();
        retryFailedCitationUiConsumers();
        notifyCitationUiChanged({ kind: "hosted-state" });
      });
      projectionStatus.append(statusText, retryButton);
      let viewError: unknown;
      const updateProjectionStatus = () => {
        const error = getMonitoringProjectionHealth()?.error || viewError;
        const display = error ? "block" : "none";
        const message = error ? getString("projection-refresh-failed") : "";
        if (
          projectionStatus.style.display === display &&
          statusText.textContent === message
        )
          return;
        const detail = document.getElementById(
          "citation-center-detail",
        ) as HTMLElement;
        const position = captureCitationReadingPosition(detail);
        projectionStatus.style.display = display;
        statusText.textContent = message;
        restoreCitationReadingPosition(detail, position);
      };
      const unsubscribeProjectionStatus = subscribeMonitoringProjectionStatus(
        updateProjectionStatus,
      );
      cleanup.register("projection", unsubscribeProjectionStatus);
      const unsubscribeUiStatus = subscribeCitationUiStatus(
        updateProjectionStatus,
      );
      cleanup.register("status", unsubscribeUiStatus);
      updateProjectionStatus();
      retryMonitoringProjection();

      // Feedback lands in the pane it concerns (user decision 2026-09-23):
      // the sidebar slot for paper-list, filter and batch matters, the detail
      // slot for the selected paper; card actions report inside their card.
      const sidebarFeedback = () => ({
        document,
        anchor: document.getElementById("citation-center-paper-list"),
      });
      const detailFeedback = () => ({
        document,
        anchor: document.getElementById("citation-center-detail"),
      });
      const openDestination = (destination: ZoteroNavigationDestination) => {
        void showItemInZotero(destination)
          .then((shown) => {
            if (!shown)
              reportCitationWindowNotice(
                sidebarFeedback(),
                getString("citation-navigation-unavailable"),
              );
          })
          .catch((error: unknown) =>
            reportCitationWindowError(sidebarFeedback(), error),
          );
      };

      // The two-pane geometry, the divider and what keeps both panes
      // readable (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 1). It reads
      // nothing of the window's other regions but whether the Map fills it.
      const centerLayout = CenterLayout.attach(
        {
          window,
          document,
          // The Map region alone fills the window (doc/archive/MAP_REGION_PLAN.md);
          // the columns follow it. Never remembered.
          isMapFullscreen: () => mapView.fullscreen,
          persistPreference: !paperWindow,
        },
        { sidebarWidth, preferredRatio: preferredSidebarRatio },
      );
      if (centerLayout)
        cleanup.register("layout", () => centerLayout.dispose());
      /** Why the open work has no list of its own any more. */
      const unavailableMessage = (item: Zotero.Item | false | undefined) =>
        item && !item.deleted
          ? citationCoverageMissingMessage(item)
          : getString("citation-navigation-unavailable");
      const withdrawDetailActions = () => {
        for (const button of document.querySelectorAll<HTMLButtonElement>(
          "#citation-center-detail [data-citation-write], #citation-center-detail [data-citation-work-action]",
        ))
          button.disabled = true;
        if (detailView) detailView.signature = "";
      };
      /** One line in the footer of the content says why, as long as that holds:
       * another reason takes its place, and it goes with the condition. */
      const setSelectedUnavailable = (message: string | null) => {
        selectedUnavailable = message !== null;
        detailFooter.setStatus("unavailable", message);
        if (selectedUnavailable) withdrawDetailActions();
      };
      const reportChangedResults = () => {
        withdrawDetailActions();
        reportCitationWindowNotice(
          detailFeedback(),
          getString("citation-center-results-changed"),
        );
      };
      const refreshAllButton = () =>
        document.getElementById(
          "citation-center-refresh-all",
        ) as HTMLButtonElement | null;
      // Check All (Refresh All until 2026-09-23: it is the monitoring pass,
      // a full citation check of every monitored paper with available
      // coverage, the same work as Settings > Check Now) is available in
      // every window since 2026-09-23 (the user
      // saw a paper window listing all 260 monitored papers without it).
      const updateRefreshActionState = () => {
        if (dialogClosed) return;
        const batchButton = refreshAllButton();
        if (batchButton) {
          const hasMonitoredPapers = currentCenterPapers().some(
            (paper) => paper.monitored === true,
          );
          // Under the store switch a store that takes no writes cannot record
          // a check, so Check All is not offered (a restart recovers it).
          batchButton.disabled = activeBatchController
            ? false
            : Boolean(activeLoadController) ||
              !hasMonitoredPapers ||
              Boolean(trackerMonitoringSnapshot().pending) ||
              (trackerStoreEnabled() && !trackerStoreWritable());
          const checking = Boolean(activeBatchController);
          batchButton.toggleAttribute("data-checking", checking);
          const label = getString(
            checking
              ? "citation-center-checking-cancel"
              : "citation-center-refresh-all",
          );
          batchButton.setAttribute("aria-label", label);
          batchButton.title = label;
        }
        applyToolbarState();
      };
      const showBatchProgress = (
        text: string,
        value: number,
        maximum: number,
      ) => {
        if (dialogClosed) return;
        sidebarFooter.setProgress({
          text,
          value,
          max: Math.max(maximum, 1),
          control: {
            label: getString("action-cancel"),
            action: () => activeBatchController?.abort(),
          },
        });
      };
      const hideBatchProgress = () => {
        if (dialogClosed) return;
        sidebarFooter.setProgress(null);
      };
      // One bottom footer reports both the selected paper's refresh and the
      // restore of its saved details; without paging counts the bar is
      // indeterminate. Its Cancel aborts whichever load owns the pane.
      const showDetailProgress = (
        text: string,
        progress?: OpenAlexPagingProgress,
      ) => {
        if (dialogClosed) return;
        detailFooter.setProgress({
          text,
          value: progress ? progress.loaded : undefined,
          max: progress ? progress.total : undefined,
          control: {
            label: getString("action-cancel"),
            action: () => activeLoadController?.abort(),
          },
        });
      };
      const pagingText = (progress: OpenAlexPagingProgress) =>
        getString("item-check-progress", {
          args: {
            loaded: progress.loaded,
            total: progress.total,
            page: progress.page,
          },
        });
      const showDetailRefreshProgress = (
        paper: CitationCenterPaper,
        progress?: CitationViewCheckProgress,
      ) => {
        const paging = progress && !progress.phase ? progress : undefined;
        showDetailProgress(
          progress?.phase === "waiting"
            ? getString("citation-window-waiting-check")
            : paging
              ? pagingText(paging)
              : getString("citation-center-refreshing-paper", {
                  args: { title: paper.title },
                }),
          paging,
        );
      };
      const hideDetailRefreshProgress = () => {
        if (dialogClosed) return;
        detailFooter.setProgress(null);
      };

      const reconcileSelection = () => {
        if (dialogClosed) return;
        // Under the store switch, without a ready projection neither the
        // monitored set nor coverage is known: the selection stays, and the
        // selected paper's reminders and actions are suspended rather than
        // shown read-only or replaced by another paper.
        if (trackerStoreEnabled() && !activeTrackerRuntime()) {
          suspendSelectedStoreDetail();
          updateRefreshActionState();
          return;
        }
        // While the monitored set is not known no paper leaves the list.
        if (trackerMonitoringSnapshot().pending) return;
        if (retainedPaper?.item && retainedPaper.key === selectedKey) {
          const item = Zotero.Items.getByLibraryAndKey(
            retainedPaper.item.libraryID,
            retainedPaper.item.key,
          );
          setSelectedUnavailable(
            !item ||
              item.deleted ||
              (trackerPaperMonitored(item) === true &&
                !isCitationCoverageAvailable(item))
              ? unavailableMessage(item)
              : null,
          );
          if (selectedUnavailable) {
            updateRefreshActionState();
            return;
          }
        }
        const papers = currentCenterPapers();
        if (selectedKey && papers.some((paper) => paper.key === selectedKey)) {
          return;
        }
        const nextPaper = papers[0];
        if (nextPaper) {
          return selectPaper(nextPaper);
        } else {
          selectedKey = "";
          refreshSelectedPaper = () => {};
          sidebar.render();
          return renderDetail(null, selectionVersion);
        }
      };

      refreshAllPapers = async () => {
        if (dialogClosed) return;
        if (activeBatchController) {
          activeBatchController.abort();
          return;
        }
        if (activeLoadController || trackerMonitoringSnapshot().pending) return;
        const papers = currentCenterPapers().filter(
          (paper): paper is CitationCenterPaper & { item: Zotero.Item } =>
            paper.monitored === true &&
            Boolean(paper.item && isCitationCoverageAvailable(paper.item)),
        );
        if (!papers.length) return;
        const controller = centerAbortController();
        activeBatchController = controller;
        updateRefreshActionState();
        showBatchProgress(
          getString("citation-window-waiting-check"),
          0,
          papers.length,
        );
        // A batch that silently drops failures is indistinguishable from a
        // batch that succeeded. Unavailable coverage is a classified state,
        // not a failure, and cancellation is the user's own choice.
        let checkedPapers = 0;
        let failedPapers = 0;
        let uncheckedPapers = 0;
        try {
          const { fetchItemCitationCheck } = await import("./doi");
          for (let index = 0; index < papers.length; index += 1) {
            if (controller.signal.aborted) break;
            const { item, key } = papers[index];
            // One label for the whole iteration: the same "paper n of m"
            // text reports the start, each paging step and the finish.
            const batchLabel = getString(
              "citation-center-refresh-all-progress",
              { args: { current: index + 1, total: papers.length } },
            );
            showBatchProgress(batchLabel, index, papers.length);
            // The list was only an order of work (design S2): a paper no
            // longer monitored is left out, and once that is not known
            // Check All ends with what it checked.
            let unknown = false as boolean;
            try {
              const result = await fetchItemCitationCheck(
                item,
                (progress) =>
                  showBatchProgress(
                    batchLabel,
                    citationCenterBatchProgress(
                      index,
                      papers.length,
                      progress.loaded,
                      progress.total,
                    ),
                    papers.length,
                  ),
                controller.signal,
                () => {
                  const monitored = trackerPaperMonitored(item);
                  unknown = monitored === "unknown";
                  return monitored === true;
                },
              );
              if (result) {
                checkedPapers += 1;
                // An accepted result is still recorded; a closed view has no
                // UI work. Under the store switch the store's publication
                // paints the list.
                if (!dialogClosed && !trackerStoreEnabled()) {
                  citationState = getCitationStateItemIndex();
                  cacheDetail(key, citationPaperResultsFromCheck(result));
                  sidebar.render();
                }
              }
            } catch (error) {
              if (isOpenAlexRequestCancelled(error)) break;
              // A failure of the store itself is not the paper's.
              if (trackerStoreEnabled() && !trackerStoreWritable()) throw error;
              if (!(error instanceof CitationCoverageUnavailableError)) {
                failedPapers += 1;
                Zotero.logError(error as Error);
              }
            }
            if (unknown) {
              uncheckedPapers = papers.length - index;
              break;
            }
            showBatchProgress(batchLabel, index + 1, papers.length);
          }
          if (checkedPapers && !dialogClosed) {
            // Under the store switch the check results carry no cards: the
            // selected list is read from the store.
            const selected = detailCache.get(selectedKey);
            if (trackerStoreEnabled()) await rereadStoreDetail();
            else if (selected) await renderDetail(selected, selectionVersion);
          }
          if (failedPapers && !dialogClosed) {
            reportCitationWindowNotice(
              sidebarFeedback(),
              getString("citation-center-refresh-all-failed", {
                args: { failed: failedPapers, total: papers.length },
              }),
            );
          }
          if (uncheckedPapers && !dialogClosed) {
            reportCitationWindowNotice(
              sidebarFeedback(),
              getString("citation-center-refresh-all-ended", {
                args: { count: uncheckedPapers },
              }),
            );
          }
        } catch (error) {
          if (!dialogClosed && !isOpenAlexRequestCancelled(error)) {
            reportCitationWindowError(sidebarFeedback(), error);
          }
        } finally {
          if (activeBatchController === controller) {
            activeBatchController = undefined;
            signalViewAvailability();
          }
          hideBatchProgress();
          updateRefreshActionState();
          sidebar.render();
          reconcileSelection();
        }
      };

      /** The three plain states of the detail pane — restoring saved
       * details, a load failure and an unavailable cache — are the same
       * panel: one message, sometimes Retry. Each used to
       * rebuild it with its own inline styles, which is how one of them
       * ended up a different width and title margin from the other two.
       * `.cc-detail-message` owns the look now. Returns false when the pane
       * is gone, so a caller can skip what it would have done next. */
      const renderDetailMessage = (
        message: string,
        options: { dim?: boolean; live?: boolean; retry?: () => void } = {},
      ): boolean => {
        const container = document.getElementById("citation-center-detail");
        if (!container) return false;
        container.replaceChildren();
        container.scrollTop = 0;
        updateRefreshActionState();
        ztoolkit.UI.appendElement(
          {
            tag: "div",
            namespace: "html",
            classList: ["cc-detail-message"],
            ...(options.live
              ? { attributes: { "aria-live": "polite" } }
              : undefined),
            children: [
              {
                tag: "p",
                namespace: "html",
                ...(options.dim ? { classList: ["cc-dim"] } : undefined),
                properties: { textContent: message },
              },
              ...(options.retry
                ? [
                    citationCenterButton(
                      getString("citation-center-retry"),
                      (event) => {
                        const held =
                          event.currentTarget === document.activeElement;
                        options.retry!();
                        // It has started the read, whose Cancel is here now.
                        if (held) detailFooter.focusControl();
                      },
                    ),
                  ]
                : []),
            ],
          },
          container,
        );
        return true;
      };

      const renderLoadingState = (
        paper: CitationCenterPaper,
        expectedSelectionVersion: number,
        mode: "restore" | "refresh",
      ) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        if (mode === "refresh") {
          showDetailRefreshProgress(paper);
          updateRefreshActionState();
          return;
        }
        // The pane body names the paper; progress and Cancel live in the same
        // bottom footer a refresh uses, so both loading phases report in one place.
        const restoring = getString("citation-center-restoring-details");
        if (!renderDetailMessage(restoring, { dim: true, live: true })) return;
        showDetailProgress(restoring);
      };

      const updateLoadingProgress = (
        progress: OpenAlexPagingProgress,
        expectedSelectionVersion: number,
      ) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        showDetailProgress(pagingText(progress), progress);
      };

      const renderLoadFailure = (
        paper: CitationCenterPaper,
        expectedSelectionVersion: number,
        message: string,
        retry?: () => void,
      ) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        const container = document.getElementById("citation-center-detail");
        if (!container) return;
        unresolvedLoadFailure = paper.key;
        failedLoadSelection = expectedSelectionVersion;
        // Also while the list is still being read: it would replace a message in
        // the pane.
        if (document.getElementById("citation-center-paper-detail")) {
          hideDetailRefreshProgress();
          reportCitationWindowError(detailFeedback(), new Error(message));
          return;
        }
        renderDetailMessage(message, { live: true, retry });
      };

      const renderCacheUnavailable = (expectedSelectionVersion: number) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        renderDetailMessage(getString("monitor-citation-details-unavailable"));
      };

      /** The selection whose detail waits until it is known whether its paper
       * is monitored: the notice that says so loads it (design S1). */
      let awaitedSelection: number | undefined;
      const awaitMembership = (expectedSelectionVersion: number) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        awaitedSelection = expectedSelectionVersion;
        // A list of the store carries its own marker.
        if (!document.getElementById("citation-center-paper-detail"))
          renderDetailMessage(getString("unread-state-unavailable"), {
            dim: true,
            live: true,
          });
      };

      // Stage 3c of doc/archive/CENTER_MERGE_PLAN.md: a paper that is not monitored —
      // an unmonitored local item or a remote work — gets a read-only citing
      // list through the relationship service, the way the Map reads its
      // Citations mode: no baseline, no unread state, nothing recorded.
      const loadReadOnlyCitations = async (
        paper: CitationCenterPaper,
        expectedSelectionVersion: number,
      ) => {
        if (
          dialogClosed ||
          expectedSelectionVersion !== selectionVersion ||
          activeBatchController ||
          activeLoadController
        )
          return;
        const service = addon.data.relationships;
        let identity: RelationshipIdentity | undefined;
        if (paper.remote) {
          identity = paper.remote.id
            ? { kind: "id", value: paper.remote.id }
            : paper.remote.doi
              ? { kind: "doi", value: paper.remote.doi }
              : undefined;
        } else if (paper.item) {
          const reason = immediateCoverageReason(paper.item);
          if (reason) {
            renderLoadFailure(
              paper,
              expectedSelectionVersion,
              citationCoverageUnavailableMessage(reason),
            );
            return;
          }
          identity = {
            kind: "doi",
            value: relationshipDoi(String(paper.item.getField("DOI") || "")),
          };
        }
        if (!service || !identity) {
          renderLoadFailure(
            paper,
            expectedSelectionVersion,
            getString("citation-center-no-identity"),
          );
          return;
        }
        const readFor = paper.item && itemDoi(paper.item);
        const controller = centerAbortController();
        activeLoadController = controller;
        updateRefreshActionState();
        renderLoadingState(paper, expectedSelectionVersion, "refresh");
        const reading = (loaded: number, total: number, page: number) =>
          showDetailProgress(
            getString("citation-center-reading-citations", {
              args: { loaded, total },
            }),
            total ? { page, loaded, total } : undefined,
          );
        reading(0, 0, 0);
        const retry = () =>
          void loadReadOnlyCitations(paper, expectedSelectionVersion);
        try {
          const source = await service.getWork(
            identity,
            "metadata",
            controller.signal,
          );
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          const works: OpenAlexCitingWork[] = [];
          let cursor = "*";
          let total = 0;
          let retrievedAt = source.retrievedAt;
          let pages = 0;
          let partial = false;
          for (;;) {
            const page = await service.getCitingPage(
              source.value.id,
              cursor,
              "references",
              controller.signal,
            );
            if (dialogClosed || expectedSelectionVersion !== selectionVersion)
              return;
            pages += 1;
            total = page.value.total;
            retrievedAt = page.retrievedAt;
            for (const work of page.value.works)
              works.push(citingWorkFromRelationship(work));
            reading(works.length, total, pages);
            if (!page.value.nextCursor) break;
            if (pages >= READ_ONLY_CITATION_PAGE_LIMIT) {
              partial = true;
              break;
            }
            cursor = page.value.nextCursor;
          }
          // The DOI has changed meanwhile: what was read is of another work.
          if (paper.item && itemDoi(paper.item) !== readFor) {
            activeLoadController = undefined;
            return loadReadOnlyCitations(paper, expectedSelectionVersion);
          }
          const data: CitationPaperResults = {
            libraryID: paper.item?.libraryID ?? Zotero.Libraries.userLibraryID,
            itemKey: paper.item?.key,
            seedTitle: source.value.title || paper.title,
            seedPublished: workPublishedLine(source.value),
            doi: source.value.doi || paper.remote?.doi || "",
            seedOpenAlexId: source.value.id,
            totalCount: total,
            works,
            citationCheck: {
              baselineCreated: false,
              newWorkIds: [],
              unreadWorkIds: [],
              initializedAt: "",
              lastCheckedAt: new Date(retrievedAt).toISOString(),
            },
            initialFilter: "all",
            readOnly: true,
            readFor,
            recordedCount: source.value.citedByCount,
          };
          cacheDetail(paper.key, data);
          await renderDetail(data, expectedSelectionVersion);
          if (partial && !dialogClosed)
            reportCitationWindowNotice(
              detailFeedback(),
              getString("citation-center-read-only-partial", {
                args: { loaded: works.length, total },
              }),
            );
        } catch (error) {
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          if (isOpenAlexRequestCancelled(error)) {
            renderLoadFailure(
              paper,
              expectedSelectionVersion,
              getString("citation-center-load-cancelled"),
              retry,
            );
            return;
          }
          Zotero.logError(error as Error);
          renderLoadFailure(
            paper,
            expectedSelectionVersion,
            getString("citation-center-load-failed", {
              args: { reason: openAlexErrorMessage(error) },
            }),
            retry,
          );
        } finally {
          if (activeLoadController === controller) {
            activeLoadController = undefined;
            signalViewAvailability();
            if (!dialogClosed) hideDetailRefreshProgress();
          }
          if (!dialogClosed) updateRefreshActionState();
        }
      };

      const loadPaperResults = async (
        paper: CitationCenterPaper,
        expectedSelectionVersion: number,
      ) => {
        if (
          dialogClosed ||
          expectedSelectionVersion !== selectionVersion ||
          activeBatchController ||
          activeLoadController
        )
          return;
        // An unmonitored paper reads on demand instead of running a check;
        // until it is known which of them the paper is, its check waits.
        const item = paper.item;
        if (!item || trackerPaperMonitored(item) === false) {
          await loadReadOnlyCitations(paper, expectedSelectionVersion);
          return;
        }
        const immediateReason = immediateCoverageReason(item);
        if (immediateReason) {
          renderLoadFailure(
            paper,
            expectedSelectionVersion,
            citationCoverageUnavailableMessage(immediateReason),
          );
          return;
        }
        const controller = centerAbortController();
        activeLoadController = controller;
        let becameUnavailable = false;
        let leftOut = false;
        updateRefreshActionState();
        renderLoadingState(paper, expectedSelectionVersion, "refresh");
        showDetailRefreshProgress(paper, {
          phase: "waiting",
          page: 0,
          loaded: 0,
          total: 0,
        });
        try {
          const result = await refreshCitationFromView(
            item,
            (progress) => {
              if (
                dialogClosed ||
                expectedSelectionVersion !== selectionVersion ||
                activeLoadController !== controller
              )
                return;
              showDetailRefreshProgress(paper, progress);
            },
            controller.signal,
          );
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          if (!result) {
            // No longer monitored when its turn came: the refresh ends with
            // the store's list, and the next one reads on demand (design S2).
            leftOut = true;
            return;
          }
          // Under the store switch the list is the store's, read after the
          // check was acknowledged and published. The shown list predates
          // that check, so a read that fails or finds no ready projection
          // suspends it instead of leaving it as if it were current.
          let data: CitationPaperResults | null | "stale";
          if (trackerStoreEnabled()) {
            try {
              data = await startStoreDetail(item);
            } catch (error) {
              if (dialogClosed || expectedSelectionVersion !== selectionVersion)
                return;
              Zotero.logError(error as Error);
              suspendStoreDetail(paper, expectedSelectionVersion, error);
              return;
            }
            if (data === null && !activeTrackerRuntime())
              suspendStoreDetail(paper, expectedSelectionVersion);
          } else data = citationPaperResultsFromCheck(result);
          if (
            !data ||
            data === "stale" ||
            dialogClosed ||
            expectedSelectionVersion !== selectionVersion
          )
            return;
          citationState = getCitationStateItemIndex();
          cacheDetail(paper.key, data);
          sidebar.render();
          await renderDetail(data, expectedSelectionVersion);
        } catch (error) {
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          if (isOpenAlexRequestCancelled(error)) return;
          if (error instanceof CitationCoverageUnavailableError) {
            becameUnavailable = true;
            return;
          }
          Zotero.logError(error as Error);
          // A store that lost its projection meanwhile leaves no
          // authoritative list to keep under the failure message.
          if (trackerStoreEnabled() && !activeTrackerRuntime()) {
            suspendStoreDetail(paper, expectedSelectionVersion);
            return;
          }
          renderLoadFailure(
            paper,
            expectedSelectionVersion,
            getString("citation-center-load-failed", {
              args: { reason: openAlexErrorMessage(error) },
            }),
            () => void loadPaperResults(paper, expectedSelectionVersion),
          );
        } finally {
          if (activeLoadController === controller) {
            activeLoadController = undefined;
            signalViewAvailability();
            if (!dialogClosed) hideDetailRefreshProgress();
            // The list's own read after the check's settlement waited for
            // the refresh; a list the refresh left behind is read now, so a
            // failed caller cannot keep it on its earlier cards (design R2).
            if (
              trackerStoreEnabled() &&
              !dialogClosed &&
              unreadAvailability(arrivedStamp, selectedKey) !== "current"
            )
              void rereadStoreDetail(leftOut);
          }
          updateRefreshActionState();
          if (
            !leftOut &&
            !dialogClosed &&
            expectedSelectionVersion === selectionVersion &&
            (becameUnavailable || !isCitationCoverageAvailable(item))
          ) {
            sidebar.render();
            reconcileSelection();
          }
        }
      };

      const restorePaperResults = async (
        paper: CitationCenterPaper,
        expectedSelectionVersion: number,
      ) => {
        if (
          dialogClosed ||
          expectedSelectionVersion !== selectionVersion ||
          activeLoadController
        )
          return;
        const item = paper.item;
        const stateEntry = item && citationState.get(paper.key);
        if (!item || !stateEntry) {
          // No recorded check to restore: an unmonitored paper reads on
          // demand; a monitored one without state has nothing to show yet.
          const monitored = item ? trackerPaperMonitored(item) : false;
          if (monitored === "unknown")
            awaitMembership(expectedSelectionVersion);
          else if (monitored) renderCacheUnavailable(expectedSelectionVersion);
          else await loadReadOnlyCitations(paper, expectedSelectionVersion);
          return;
        }
        const controller = centerAbortController();
        activeLoadController = controller;
        updateRefreshActionState();
        renderLoadingState(paper, expectedSelectionVersion, "restore");
        try {
          const { restoreItemCitationDetails } = await import("./doi");
          if (
            dialogClosed ||
            controller.signal.aborted ||
            expectedSelectionVersion !== selectionVersion
          )
            return;
          const { status, snapshot } = stateEntry;
          const result = await restoreItemCitationDetails(
            item,
            {
              checkedAt: snapshot.lastCheckedAt,
              initializedAt: snapshot.initializedAt,
              seedOpenAlexId: snapshot.seedOpenAlexId,
              seenWorkIds: snapshot.seenWorkIds,
              totalCount: status.totalCount,
              unreadWorkIds: snapshot.unreadWorkIds,
            },
            (progress) =>
              updateLoadingProgress(progress, expectedSelectionVersion),
            controller.signal,
          );
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          const data = citationPaperResultsFromCheck(result);
          cacheDetail(paper.key, data);
          await renderDetail(data, expectedSelectionVersion);
        } catch (error) {
          if (dialogClosed || expectedSelectionVersion !== selectionVersion)
            return;
          if (!isOpenAlexRequestCancelled(error)) {
            Zotero.logError(error as Error);
          }
          renderLoadFailure(
            paper,
            expectedSelectionVersion,
            isOpenAlexRequestCancelled(error)
              ? getString("citation-center-load-cancelled")
              : getString("citation-center-load-failed", {
                  args: { reason: openAlexErrorMessage(error) },
                }),
            () => void restorePaperResults(paper, expectedSelectionVersion),
          );
        } finally {
          if (activeLoadController === controller) {
            activeLoadController = undefined;
            signalViewAvailability();
            if (!dialogClosed) hideDetailRefreshProgress();
          }
          if (!dialogClosed) updateRefreshActionState();
        }
      };

      selectPaper = async (
        paper: CitationCenterPaper,
        refreshImmediately = false,
        rerenderSidebar = true,
        filter?: CitationResultFilter,
        view?: CenterViewChoice,
      ) => {
        if (dialogClosed) return;
        const nextView = view ?? currentView;
        // A deliberate selection supersedes any failure shown for this paper.
        if (unresolvedLoadFailure === paper.key)
          unresolvedLoadFailure = undefined;
        saveReading();
        renderVersion++;
        const previousLoadController = activeLoadController;
        previousLoadController?.abort();
        if (activeLoadController === previousLoadController) {
          activeLoadController = undefined;
          signalViewAvailability();
        }
        const currentSelectionVersion = ++selectionVersion;
        requestedResultFilter = filter
          ? { selection: currentSelectionVersion, filter }
          : undefined;
        hideDetailRefreshProgress();
        const paperKey = paper.key;
        if (paperKey !== selectedKey) {
          sidebar.releaseRetained();
          // Do not leave A's writable cards under B's selection while B's
          // asynchronous cache/library lookup is pending. Reading was saved above.
          updateRefreshActionState();
          detailView = undefined;
          const pane = document.getElementById("citation-center-detail")!;
          const [left, next] = [
            reading.get(selectedKey),
            reading.get(paperKey),
          ];
          const reader = takeReader(pane);
          if (left) left.reader = reader;
          pane.replaceChildren();
          returnReader(next?.reader);
          delete next?.reader;
          // A's detail-pane messages must not stay under B's detail either.
          detailFooter.clearMessages();
          detailFooter.announce("read-only", null);
        }
        selectedKey = paperKey;
        setSelectedUnavailable(null);
        retainedPaper = paper;
        document.documentElement?.setAttribute(
          "data-citation-selected-key",
          paperKey,
        );
        refreshSelectedPaper = () => {
          if (currentSelectionVersion !== selectionVersion) return;
          void loadPaperResults(paper, currentSelectionVersion);
        };
        if (rerenderSidebar) sidebar.render();
        else sidebar.updateSelection();
        showView(nextView);
        // In the References and Map views the panes read on their own; the
        // citations detail loads when the user switches to it.
        if (currentView !== "citations") return;
        if (refreshImmediately) {
          await loadPaperResults(paper, currentSelectionVersion);
          return;
        }
        let data = trackerStoreEnabled()
          ? undefined
          : detailCache.get(paperKey);
        if (!data) {
          let read: CitationPaperResults | null | "stale";
          if (paper.item && trackerStoreEnabled()) {
            // The list is unavailable until
            // the read for this selection succeeds (design R1).
            showPendingStoreDetail(paper);
            try {
              read = await startStoreDetail(paper.item);
            } catch (error) {
              Zotero.logError(error as Error);
              suspendStoreDetail(paper, currentSelectionVersion, error);
              return;
            }
          } else
            read = paper.item
              ? await cachedPaperResults(paper.item, citationState)
              : null;
          // A later read of the store renders instead of this one.
          if (read === "stale") return;
          data = read || undefined;
          if (dialogClosed || currentSelectionVersion !== selectionVersion)
            return;
          if (data) cacheDetail(paperKey, data);
        }
        if (dialogClosed || currentSelectionVersion !== selectionVersion)
          return;
        if (data) {
          const rendered = renderDetail(data, currentSelectionVersion);
          await (trackerStoreEnabled()
            ? trackUnreadViewWork(dialog.window, "center-detail", rendered)
            : rendered);
        } else {
          await restorePaperResults(paper, currentSelectionVersion);
        }
      };

      renderDetail = async (data, expectedSelectionVersion) => {
        if (expectedSelectionVersion !== selectionVersion) return;
        const currentRender = ++renderVersion;
        const container = document.getElementById(
          "citation-center-detail",
        ) as HTMLElement | null;
        if (!container) return;
        if (!data) {
          saveReading();
          detailView = undefined;
          container.replaceChildren();
          detailFooter.announce("read-only", null);
          updateRefreshActionState();
          ztoolkit.UI.appendElement(
            {
              tag: "div",
              namespace: "html",
              classList: ["cc-empty-detail"],
              children: [
                {
                  tag: "p",
                  namespace: "html",
                  properties: {
                    textContent: getString(
                      mode === "all-monitored"
                        ? "citation-center-empty-detail"
                        : "citation-center-select-paper",
                    ),
                  },
                },
              ],
            },
            container,
          );
          return;
        }
        // Under the store switch every list, a read-only one included, is
        // classified by the gateway's library index (design R2, P5); without
        // a built one the list stays unavailable, and is painted once the
        // index is built.
        const libraryIndex = trackerStoreEnabled()
          ? trackerReadState(trackerLibraryIndex()).value?.dois
          : await trackerCitationLibraryIndex();
        if (!libraryIndex) {
          if (data.readOnly) {
            detailView = undefined;
            container.replaceChildren();
            addPaperDetail(container);
          }
          paintDetailAvailability();
          return;
        }
        if (
          dialogClosed ||
          expectedSelectionVersion !== selectionVersion ||
          currentRender !== renderVersion
        )
          return;
        const key = data.itemKey
          ? citationStateItemIdentity(data.libraryID, data.itemKey)
          : selectedKey;
        if (data.itemKey) {
          const item = Zotero.Items.getByLibraryAndKey(
            data.libraryID,
            data.itemKey,
          );
          if (
            !item ||
            item.deleted ||
            (!data.readOnly && !isCitationCoverageAvailable(item))
          ) {
            setSelectedUnavailable(unavailableMessage(item));
            updateRefreshActionState();
            return;
          }
        }
        const currentCitationState = getCitationStateItemIndex();
        citationState = currentCitationState;
        // Store data is read from the store itself; nothing to reconcile.
        const latest = data.storeCards
          ? undefined
          : currentCitationState.get(key);
        if (latest && latest.status.seedOpenAlexId !== data.seedOpenAlexId) {
          reportChangedResults();
          return;
        }
        if (latest && latest.status.seedOpenAlexId === data.seedOpenAlexId) {
          if (
            latest.status.lastCheckedAt !== data.citationCheck.lastCheckedAt
          ) {
            const item =
              data.itemKey &&
              Zotero.Items.getByLibraryAndKey(data.libraryID, data.itemKey);
            const fresh =
              item && (await cachedPaperResults(item, citationState));
            if (
              dialogClosed ||
              expectedSelectionVersion !== selectionVersion ||
              currentRender !== renderVersion
            )
              return;
            if (fresh) return renderDetail(fresh, expectedSelectionVersion);
            reportChangedResults();
            return;
          }
          const latestUnread = new Set(latest.snapshot.unreadWorkIds);
          data = {
            ...data,
            citationCheck: {
              ...data.citationCheck,
              unreadWorkIds: [...latest.snapshot.unreadWorkIds],
              newWorkIds: data.citationCheck.newWorkIds.filter((id) =>
                latestUnread.has(id),
              ),
            },
          };
        }
        const filterOverride =
          requestedResultFilter?.selection === expectedSelectionVersion
            ? requestedResultFilter.filter
            : undefined;
        const previousList =
          !filterOverride && detailView?.key === key
            ? detailView.model
            : undefined;
        const retainedReadIds = previousList?.readRetention() || [];
        const storeCards = data.storeCards;
        const temporalStatus = storeCards
          ? (workId: string) =>
              storeCards[normalizeOpenAlexWorkId(workId)]?.unread
                ? ("unread" as const)
                : ("known" as const)
          : createCitationTemporalClassifier(data.citationCheck);
        const compareWorks = (a: OpenAlexCitingWork, b: OpenAlexCitingWork) =>
          (b.publication_date || "").localeCompare(a.publication_date || "") ||
          a.id.localeCompare(b.id);
        // Missing metadata does not prove an alert was read. Make old alerts
        // actionable even when their cached result is incomplete.
        const unavailableWork = (id: string): OpenAlexCitingWork => ({
          id: `https://openalex.org/${id}`,
          title: getString("citation-center-unavailable-unread-work", {
            args: { id },
          }),
          publication_date: null,
          doi: null,
          primary_location: null,
          best_oa_location: null,
        });
        const entryFor = (
          work: OpenAlexCitingWork,
          libraryStatus: CitationLibraryStatus,
        ) => {
          const store = storeCards?.[normalizeOpenAlexWorkId(work.id)];
          return {
            id: work.id,
            value: { work, libraryStatus, ...(store ? { store } : {}) },
            temporalStatus: temporalStatus(work.id),
            libraryStatus: libraryStatus.kind,
          };
        };
        let entries: ReturnType<typeof entryFor>[];
        if (!storeCards) {
          const works = new Map(
            data.works.map((work) => [normalizeOpenAlexWorkId(work.id), work]),
          );
          // Carry visible metadata only for this uninterrupted Unread view. A
          // placeholder that was just acknowledged must stay like any other
          // card, without persisting fabricated metadata in the result cache.
          const retained = new Set(retainedReadIds);
          for (const entry of previousList?.snapshot().visible || []) {
            const id = normalizeOpenAlexWorkId(entry.id);
            if (retained.has(entry.id) && !works.has(id))
              works.set(id, entry.value.work);
          }
          for (const workId of data.citationCheck.unreadWorkIds) {
            const id = normalizeOpenAlexWorkId(workId);
            if (!works.has(id)) works.set(id, unavailableWork(id));
          }
          const sortedWorks = [...works.values()].sort(compareWorks);
          const libraryStatuses = classifyCitingWorksInLibraries(
            sortedWorks,
            data.libraryID,
            libraryIndex,
          );
          entries = sortedWorks.map((work) =>
            entryFor(work, libraryStatuses.get(work.id)!),
          );
        } else {
          // Design G-1: the whole transformation of a store list, its
          // construction and sort included, runs in slices that yield. Each
          // slice first rechecks that this render still builds the current
          // model, and an overtaken one stops before anything is painted.
          // The rows shown meanwhile are updating.
          paintDetailAvailability();
          const ticket = detailTicket(readStamps.get(data));
          const inSlices = <T>(items: readonly T[], step: (item: T) => void) =>
            inDetailBatches(items, ticket, step);
          const works = new Map<string, OpenAlexCitingWork>();
          if (
            !(await inSlices(data.works, (work) =>
              works.set(normalizeOpenAlexWorkId(work.id), work),
            ))
          )
            return;
          if (
            !(await inSlices(data.citationCheck.unreadWorkIds, (workId) => {
              const id = normalizeOpenAlexWorkId(workId);
              if (!works.has(id)) works.set(id, unavailableWork(id));
            }))
          )
            return;
          // Each work goes after the works that sort equal to it, so the
          // order is the one a stable sort of the whole list gives.
          const sorted: OpenAlexCitingWork[] = [];
          if (
            !(await inSlices([...works.values()], (work) => {
              let low = 0;
              let high = sorted.length;
              while (low < high) {
                const middle = (low + high) >>> 1;
                if (compareWorks(sorted[middle], work) <= 0) low = middle + 1;
                else high = middle;
              }
              sorted.splice(low, 0, work);
            }))
          )
            return;
          const built: ReturnType<typeof entryFor>[] = [];
          if (
            !(await inSlices(sorted, (work) =>
              built.push(
                entryFor(
                  work,
                  classifyCitingWorkInLibraries(
                    work,
                    data.libraryID,
                    libraryIndex,
                  ),
                ),
              ),
            ))
          )
            return;
          entries = built;
        }
        // Items may have changed while the slices above yielded.
        const index =
          trackerReadState(trackerLibraryIndex()).value?.dois ?? libraryIndex;
        entries = reclassified(entries, data, libraryIndex, index);
        saveReading();
        const saved = reading.get(key);
        const signature = detailSignature(key, data);
        const reuse =
          detailView?.key === key &&
          detailView.signature === signature &&
          container.querySelector("#citation-center-paper-detail");
        if (!reuse) {
          container.replaceChildren();
          addPaperDetail(container);
        }
        detailStamp = readStamps.get(data);
        const built = detailModel();
        if (reuse && detailView) {
          if (filterOverride) detailView.model.setFilter(filterOverride);
          detailView.model.replaceEntries(entries);
          detailView.built = built;
          detailView.entries = entries;
          detailView.index = index;
          detailView.render();
        } else {
          const resultList = new CitationResultListModel(
            entries,
            undefined,
            data.initialFilter || "all",
          );
          if (saved) resultList.restoreView(saved.view);
          if (filterOverride) resultList.setFilter(filterOverride);
          resultList.restoreReadRetention(retainedReadIds);
          const view = {
            key,
            signature,
            model: resultList,
            batched: Boolean(data.storeCards),
            render: (() => {}) as NonNullable<typeof detailView>["render"],
            built,
            entries,
            index,
          };
          view.render = bindCitationResultList(
            document,
            "citation-paper-results",
            resultList,
            ({ id, value, temporalStatus }) =>
              citationCenterWorkCard(
                value.work,
                temporalStatus,
                value.libraryStatus,
                data.libraryID,
                data.seedOpenAlexId,
                data.itemKey,
                resultList.isRetainedRead(id),
                data.readOnly,
                value.store,
              ),
            toolbar.filter,
            // Under the store switch a long list paints in batches that stop
            // once its read is no longer current (design G-1).
            data.storeCards
              ? {
                  size: DETAIL_PUBLICATION_BATCH,
                  // What a filter paints from kept cards is painted to its
                  // end, unless they are withdrawn or a later render begins.
                  ticket: () =>
                    unreadAvailability(detailStamp, selectedKey) === "updating"
                      ? publicationTicket(
                          () =>
                            unreadAvailability(detailStamp, selectedKey) ===
                            "unavailable",
                          () => selectionVersion,
                          () => dialogClosed,
                        )
                      : detailTicket(),
                  yield: (remaining, ticket) => {
                    // Rows painted so far take the list's qualification, and
                    // the focus if it was there.
                    paintDetailAvailability();
                    return unreadPublicationBatch(
                      { view: "center-detail", remaining },
                      ticket,
                    );
                  },
                  publishable: () =>
                    !dialogClosed &&
                    unreadAvailability(detailStamp, selectedKey) === "current",
                  painted: () => {
                    paintedModel = view.built;
                    paintDetailAvailability();
                  },
                  track: (work) =>
                    void trackUnreadViewWork(
                      dialog.window,
                      "center-detail",
                      work,
                    ),
                }
              : undefined,
            data.readOnly
              ? undefined
              : {
                  rest: ({ store, ...value }) => [
                    value,
                    store && [store.paper, store.versions],
                  ],
                  mark: (row, { id, value, temporalStatus }) =>
                    markResultRow(
                      row,
                      citationCenterWorkRead(
                        value.work,
                        temporalStatus,
                        data.libraryID,
                        data.seedOpenAlexId,
                        data.itemKey,
                        resultList.isRetainedRead(id),
                        value.store,
                      ),
                    ),
                },
          );
          detailView = view;
          if (saved) restoreCitationReadingPosition(container, saved.position);
          else container.scrollTop = 0;
        }
        requestedResultFilter = undefined;
        announceReadOnly(data);
        paintDetailAvailability();
        updateRefreshActionState();
      };

      // A window that is behind takes no focus, so what was painted meanwhile
      // asks again when the user is back. At `activate` the document has no
      // focus yet; the window's own `focus` comes after that.
      window.addEventListener("focus", () => {
        if (dialogClosed) return;
        const pane = document.getElementById("citation-center-detail");
        const painted =
          detailView && (!detailView.batched || paintedModel === detailModel());
        if (pane) focusReader(pane, Boolean(painted));
        referenceView.focusReader();
      });

      const changeIncludesSelectedPaper = (change: CitationUiChange) =>
        !change.targets?.length ||
        change.targets.some(
          (target) =>
            citationStateItemIdentity(target.libraryID, target.key) ===
            selectedKey,
        );
      const selectedPaper = () =>
        currentCenterPapers().find((paper) => paper.key === selectedKey);
      /** A read-only list has no unread state: a brief footer notice says
       * why nothing is recorded (the toolbar hides the Unread choice and the
       * sidebar row says the paper is not monitored), as long as that is
       * known. */
      const announceReadOnly = (data = detailCache.get(selectedKey)) =>
        detailFooter.announce(
          "read-only",
          detailView && data?.readOnly && selectedPaper()?.monitored === false
            ? { text: getString("citation-center-read-only"), role: "status" }
            : null,
        );
      const updateCachedDetailFromCitationState = () => {
        const entry = citationState.get(selectedKey);
        const data = detailCache.get(selectedKey);
        if (!entry || !data) return;
        if (
          entry.status.seedOpenAlexId !== data.seedOpenAlexId ||
          entry.status.lastCheckedAt !== data.citationCheck.lastCheckedAt
        ) {
          return reloadSelectedDetail();
        }
        // Nothing new arrived for this paper, so re-rendering would only erase
        // the unresolved failure and present the stale list as if it were current.
        if (unresolvedLoadFailure === selectedKey) return;
        const unreadWorkIds = [...entry.snapshot.unreadWorkIds];
        const unreadIds = new Set(
          unreadWorkIds.map((workId) => normalizeOpenAlexWorkId(workId)),
        );
        data.totalCount = entry.status.totalCount;
        data.citationCheck.unreadWorkIds = unreadWorkIds;
        data.citationCheck.newWorkIds = data.citationCheck.newWorkIds.filter(
          (workId) => unreadIds.has(normalizeOpenAlexWorkId(workId)),
        );
        data.citationCheck.initializedAt = entry.status.initializedAt;
        data.citationCheck.lastCheckedAt = entry.status.lastCheckedAt;
        return renderDetail(data, selectionVersion);
      };
      /**
       * Under the store switch: the shown list of `paper` is no longer known
       * to equal the store, so its reminders and actions go until a later
       * read succeeds. What the message offers is what can work: Retry when
       * only the card read failed; nothing but a restart when the projection
       * is suspended (the notice says so); nothing while the store has not
       * started yet (its start rereads).
       */
      const suspendStoreDetail = (
        paper: CitationCenterPaper,
        selection = selectionVersion,
        error?: unknown,
      ) => {
        if (dialogClosed || selection !== selectionVersion) return;
        // The filter and reading position come back with the next list.
        saveReading();
        detailCache.delete(paper.key);
        const shown =
          paper.key === selectedKey &&
          Boolean(document.getElementById("citation-center-paper-detail"));
        detailView = undefined;
        unresolvedLoadFailure = paper.key;
        detailStamp = undefined;
        arrivedStamp = undefined;
        // A shown list stays mounted, marked unavailable, without its cards
        // and actions (design R1); a later current read replaces it.
        if (shown && paintDetailAvailability(paper.key)) {
          updateRefreshActionState();
          return;
        }
        if (activeTrackerRuntime())
          renderDetailMessage(
            getString("citation-center-load-failed", {
              args: {
                reason: error instanceof Error ? error.message : String(error),
              },
            }),
            { live: true, retry: () => void rereadStoreDetail() },
          );
        else
          renderDetailMessage(
            getString(
              trackerStoreSuspended()
                ? "tracker-store-detail-paused"
                : "monitor-citation-details-unavailable",
            ),
            { live: true },
          );
        // The message stands for the selected list: it says the list's
        // unread state is unavailable, with a visible marker (design R1).
        const message = document.querySelector<HTMLElement>(
          "#citation-center-detail > .cc-detail-message",
        );
        if (
          message &&
          !document.getElementById("citation-center-paper-detail")
        ) {
          message.id = "citation-center-paper-detail";
          paintDetailAvailability(paper.key);
        }
        updateRefreshActionState();
      };
      /**
       * Paints the shown store list's availability (design R1): current, or
       * updating (cards stay and their actions work), or unavailable (cards
       * and actions withdrawn); each non-current state carries a marker.
       * Returns whether a store list was painted.
       */
      const paintDetailAvailability = (storeKey?: string): boolean => {
        if (!trackerStoreEnabled() || dialogClosed) return false;
        const key = storeKey ?? selectedKey;
        const readOnly = Boolean(key && detailCache.get(key)?.readOnly);
        const unmark = (element: Element | null) => {
          element?.removeAttribute("data-unread-availability");
          element?.removeAttribute("aria-busy");
          element?.querySelector(":scope > [data-unread-marker]")?.remove();
        };
        // A read-only list has no unread state, but like any list it is
        // classified by the gateway's library index (design P5): until that
        // is built the pane carries the marker in its place.
        const pane = document.getElementById("citation-center-detail");
        const waiting = readOnly && trackerLibraryIndex().kind !== "value";
        if (!waiting) unmark(pane);
        const detail = document.getElementById("citation-center-paper-detail");
        if (!detail) return false;
        if (!key || (readOnly && !waiting)) {
          unmark(detail);
          toolbar.filter.setOptionDisabled("new", false);
          return false;
        }
        const host = waiting && pane ? pane : detail;
        let availability = waiting
          ? "unavailable"
          : unreadAvailability(detailStamp, selectedKey);
        // The cards of a newer read are on their way to replace the list.
        if (
          !waiting &&
          availability === "unavailable" &&
          unreadAvailability(arrivedStamp, selectedKey) !== "unavailable"
        )
          availability = "updating";
        // Until the repaint of the current model has completed, the list is
        // still updating (`detailModel`).
        if (availability === "current" && paintedModel !== detailModel())
          availability = "updating";
        markUnreadAvailability(
          host,
          availability,
          host.querySelector<HTMLElement>(":scope > [data-unread-marker]"),
          () => {
            const marker = htmlElement(document, "p");
            host.prepend(marker);
            return marker;
          },
        );
        // The Unread Citations choice counts the list's unread cards, the kept
        // ones too; an unavailable list has no count to show.
        const known = availability !== "unavailable";
        toolbar.filter.setOptionDisabled("new", !known);
        if (!known)
          toolbar.filter.setOptionLabel(
            "new",
            getString("map-unread-unavailable", {
              args: { label: citationResultFilterLabel("new") },
            }),
          );
        // Off without a known state and with a store that stopped taking
        // writes (design item 5); given back is only what was turned off here
        // and, once the list is painted from a current read, a clicked button
        // that is still there: its card did not change.
        const offered = known && trackerStoreWritable();
        for (const button of detail.querySelectorAll<HTMLButtonElement>(
          "[data-citation-read-action]",
        )) {
          if (availability === "current" && button.hasAttribute("aria-busy")) {
            button.removeAttribute("aria-busy");
            button.setAttribute("data-unread-disabled", "");
          }
          if (!offered) {
            if (button.disabled) continue;
            button.disabled = true;
            button.setAttribute("data-unread-disabled", "");
          } else if (button.hasAttribute("data-unread-disabled")) {
            button.removeAttribute("data-unread-disabled");
            button.disabled = false;
          }
        }
        if (!known) {
          // The filter and reading position come back with the next list.
          saveReading();
          for (const card of detail.querySelectorAll(
            ".cc-card, [data-citation-result-entry-id]",
          ))
            card.remove();
          // The page count and Load More belonged to the withdrawn cards.
          const status = detail.querySelector("#citation-paper-results-status");
          if (status) status.textContent = "";
          const more = detail.querySelector<HTMLElement>(
            "#citation-paper-results-more",
          );
          if (more) more.style.display = "none";
          detailView = undefined;
        } else focusReader(detail);
        return true;
      };
      /** Under the store switch: a newly selected paper, unless it is known
       * not to be monitored, shows its block, which reads nothing of the
       * store, while its list is read; the list's unread state is marked
       * unavailable meanwhile (design R1). */
      const showPendingStoreDetail = (paper: CitationCenterPaper) => {
        if (paper.monitored === false || currentView !== "citations") return;
        const container = document.getElementById("citation-center-detail");
        if (
          !container ||
          (detailView?.key === paper.key &&
            container.querySelector("#citation-center-paper-detail"))
        )
          return;
        saveReading();
        detailView = undefined;
        // The list shown from now on comes from no read yet.
        detailStamp = undefined;
        arrivedStamp = undefined;
        container.replaceChildren();
        addPaperDetail(container);
        paintDetailAvailability(paper.key);
        updateRefreshActionState();
      };
      /** The selected paper, also while a projection that is not ready hides
       * it from the paper list (its monitored status is then unknown). */
      const selectedStorePaper = () =>
        selectedPaper() ??
        (retainedPaper?.key === selectedKey ? retainedPaper : undefined);
      /** Suspends the selected paper's store list; a read-only list of an
       * unmonitored paper holds no store state and stays. */
      const suspendSelectedStoreDetail = () => {
        const paper = selectedStorePaper();
        if (!paper?.item || detailCache.get(paper.key)?.readOnly) return;
        suspendStoreDetail(paper);
      };
      /** `storeOnly`: without a stored list nothing follows, so the end of a
       * refused refresh requests nothing (design S2). */
      const rereadStoreDetail = (storeOnly = false) =>
        trackUnreadViewWork(
          dialog.window,
          "center-detail",
          rereadStoreDetailNow(storeOnly),
        );
      const rereadStoreDetailNow = async (storeOnly: boolean) => {
        if (dialogClosed || activeLoadController) return;
        // Without a ready projection nothing the list shows is authoritative,
        // whatever the paper list now says about the selected paper.
        if (!activeTrackerRuntime()) return suspendSelectedStoreDetail();
        const paper = selectedPaper();
        if (
          !paper?.item ||
          (paper.monitored !== true && detailCache.get(paper.key)?.readOnly)
        )
          return;
        // The list is read also while another view hides it, once it was
        // shown for this paper, so returning to it shows the current cards
        // (as a batch rendered the hidden list before the switch).
        if (currentView !== "citations" && detailView?.key !== paper.key)
          return;
        const selection = selectionVersion;
        let data: CitationPaperResults | null | "stale";
        try {
          data = await startStoreDetail(paper.item);
        } catch (error) {
          Zotero.logError(error as Error);
          return suspendStoreDetail(paper, selection, error);
        }
        if (dialogClosed || selection !== selectionVersion || data === "stale")
          return;
        if (!data) {
          if (!activeTrackerRuntime()) suspendSelectedStoreDetail();
          // The store has no list of it: as on a new selection.
          else if (
            !storeOnly &&
            !detailView &&
            failedLoadSelection !== selection
          )
            await restorePaperResults(paper, selection);
          return;
        }
        cacheDetail(paper.key, data);
        await renderDetail(data, selection);
      };
      /** Whether the shown list of the store is current and all it says of its
       * paper is so, too. The index of local items has then already told it
       * of changed items (`reclassifyDetail`): nothing is painted again. */
      const storeDetailStands = (data: CitationPaperResults) =>
        Boolean(data.storeCards) &&
        !data.readOnly &&
        detailView?.key === selectedKey &&
        paintedModel === detailModel() &&
        unreadAvailability(detailStamp, selectedKey) === "current" &&
        detailView.signature === detailSignature(selectedKey, data);
      const reloadSelectedDetail = () => {
        if (activeLoadController) return;
        const paper = selectedPaper();
        if (!paper) return reconcileSelection();
        detailCache.delete(selectedKey);
        return selectPaper(paper);
      };

      const unsubscribeCitationUiChanges = subscribeToReliableCitationUiChanges(
        async (change) => {
          // That it is not known which papers are monitored shows also during
          // a refresh, which may be waiting for that. Under the store switch
          // the availability subscription below paints the list.
          if (
            change.kind === "monitoring" &&
            !dialogClosed &&
            (activeLoadController || activeBatchController) &&
            trackerMonitoringSnapshot().pending
          ) {
            if (!trackerStoreEnabled()) sidebar.render();
            mapView.scheduleRender();
            announceReadOnly();
          }
          // A result/hosted update during a user refresh remains unacknowledged
          // until that refresh releases its view. Window close resolves waits.
          while (
            !dialogClosed &&
            (window.windowState === window.STATE_MINIMIZED ||
              (citationUiChangeUpdatesCenter(change) &&
                (activeLoadController || activeBatchController)))
          ) {
            await new Promise<void>((resolve) => {
              const cancel = () => {
                cancelUiWaits.delete(cancel);
                resolve();
              };
              cancelUiWaits.add(cancel);
            });
          }
          if (dialogClosed) return;
          const updatesCitationCenter = citationUiChangeUpdatesCenter(change);
          const updatesCheckStatus = change.kind === "check-status";
          if (!updatesCitationCenter && !updatesCheckStatus) return;

          if (updatesCitationCenter) {
            citationState = getCitationStateItemIndex();
            // The graph's marks follow read and monitoring state.
            mapView.scheduleRender();
          }
          const affectsSelectedPaper =
            Boolean(selectedKey) && changeIncludesSelectedPaper(change);
          if (
            affectsSelectedPaper &&
            !activeLoadController &&
            !activeBatchController &&
            citationUiChangeReloadsCenterDetail(change)
          ) {
            if (trackerStoreEnabled()) {
              void rereadStoreDetail();
              return;
            }
            return reloadSelectedDetail();
          }

          if (updatesCheckStatus) {
            // A check's running/finished indicator belongs to the toolbar
            // and Zotero's status column. It changes none of the sidebar's
            // row data; rebuilding hundreds of rows per check stalls batches.
            updateRefreshActionState();
            if (!activeLoadController && !activeBatchController) {
              await reconcileSelection();
            }
            return;
          }
          // Under the store switch the availability subscription below has
          // mostly painted the list with the state these notices announce.
          if (
            !trackerStoreEnabled() ||
            !["monitoring", "citations", "view-status"].includes(change.kind) ||
            paintedSidebar !== sidebarState()
          ) {
            paintedSidebar = sidebarState();
            sidebar.render();
          }
          await reconcileSelection();
          if (selectedUnavailable) return;
          announceReadOnly();
          if (
            awaitedSelection === selectionVersion &&
            !activeLoadController &&
            !activeBatchController &&
            !trackerMonitoringSnapshot().pending
          ) {
            awaitedSelection = undefined;
            return reloadSelectedDetail();
          }
          if (
            !affectsSelectedPaper ||
            activeLoadController ||
            activeBatchController
          ) {
            return;
          }
          if (change.kind === "citations" || change.kind === "view-status") {
            // Under the store switch the store's own publication rereads.
            if (trackerStoreEnabled()) return;
            return updateCachedDetailFromCitationState();
          } else if (
            change.kind === "library-scope" ||
            change.kind === "library-items"
          ) {
            if (unresolvedLoadFailure === selectedKey) return;
            const data = detailCache.get(selectedKey);
            if (!data) return;
            if (change.kind === "library-items" && storeDetailStands(data)) {
              updateRefreshActionState();
              return;
            }
            return renderDetail(data, selectionVersion);
          }
        },
        (error) => {
          viewError = error;
          updateProjectionStatus();
        },
      );

      // Under the store switch the open list reads the selected paper again on
      // each publication that names it; a read overtaken by a later one is
      // dropped (readStoreDetail).
      const unsubscribeTrackerStore = trackerStoreEnabled()
        ? subscribeTrackerAvailability(() => {
            if (dialogClosed) return;
            // The paper list paints from the summaries: marked while they
            // are not current (while they update, the rows stay as painted),
            // repainted in batches once they are. The state it paints from is
            // taken now, also while the window is minimized and the UI-change
            // handler waits.
            citationState = getCitationStateItemIndex();
            paintedSidebar = sidebarState();
            if (trackerProjectionAvailability() === "updating")
              sidebar.paintAvailability();
            else sidebar.render();
            paperInfo.update();
            // A write makes the shown list behind at once: it is marked
            // before anything is read again (design R2).
            reclassifyDetail();
            paintDetailAvailability();
            // A suspension: the selected paper may already be gone from the
            // paper list, so it is not looked up there.
            if (!activeTrackerRuntime()) return void rereadStoreDetail();
            // Once the summaries are current again, the list is read anew,
            // one read per generation.
            // A newer library index generation stops the list's batches;
            // the list is read again under it, once (design R2).
            if (
              trackerProjectionAvailability() === "current" &&
              ((unreadAvailability(arrivedStamp, selectedKey) !== "current" &&
                detailReadGeneration !== trackerStoreRevision()) ||
                (arrivedStamp !== undefined &&
                  trackerLibraryIndex().kind === "value" &&
                  detailReadIndex !== unreadReadStamp({ index: true }).index))
            )
              void rereadStoreDetail();
            // A read-only list waits for the index alone.
            const shown = detailCache.get(selectedKey);
            if (
              shown?.readOnly &&
              !detailView &&
              currentView === "citations" &&
              trackerLibraryIndex().kind === "value"
            )
              void renderDetail(shown, selectionVersion);
          })
        : undefined;
      cleanup.register("ui", () => {
        unsubscribeCitationUiChanges();
        unsubscribeTrackerStore?.();
      });
      // The subscription is installed before taking the authoritative state
      // snapshot, so a hosted or local commit during window construction
      // cannot be lost between the initial read and listener registration.
      citationState = getCitationStateItemIndex();

      const applyOpenRequest = async (request: CitationCenterOpenRequest) => {
        if (dialogClosed || activeCitationCenters.get(registryKey) !== session)
          return;
        const remotePaper = requestedReferencePaper(request);
        if (remotePaper && remotePaper.key === selectedKey) {
          if (request.view && request.view !== currentView)
            switchView(request.view);
          return;
        }
        // The registry key identifies the opening entry, not the current selection.
        if (
          request.intent === "activate" &&
          !remotePaper &&
          (!request.focusedItem ||
            paperIdentity(request.focusedItem) === selectedKey)
        ) {
          if (request.view && request.view !== currentView)
            switchView(request.view);
          return;
        }
        citationState = getCitationStateItemIndex();

        const requestedKey = request.focusedItem
          ? paperIdentity(request.focusedItem)
          : "";
        if (request.initialData && requestedKey) {
          cacheDetail(requestedKey, request.initialData);
        }

        // An explicit unread entry updates a reused paper window too.
        if (request.intent === "unread") sidebar.useFilter("unread");
        const papers = currentCenterPapers();
        const requestedPaper =
          remotePaper ??
          (requestedKey
            ? (papers.find((paper) => paper.key === requestedKey) ??
              (request.focusedItem
                ? {
                    key: requestedKey,
                    title: request.focusedItem.getDisplayTitle(),
                    item: request.focusedItem,
                    monitored: trackerPaperMonitored(request.focusedItem),
                    unreadCount:
                      citationState.get(requestedKey)?.status.unreadCount || 0,
                    lastCheckedAt:
                      citationState.get(requestedKey)?.status.lastCheckedAt ||
                      "",
                  }
                : undefined))
            : request.intent === "unread" && !paperWindow
              ? papers.find(
                  (paper) => paper.key === selectedKey && paper.unreadCount > 0,
                ) || papers.find((paper) => paper.unreadCount > 0)
              : undefined);
        if (
          requestedPaper &&
          (requestedPaper.key !== selectedKey ||
            request.refreshFocused ||
            (request.view && request.view !== currentView))
        ) {
          // The requested paper's row shows where it stands in the list.
          sidebar.revealSelectedAtTop();
          await selectPaper(
            requestedPaper,
            request.refreshFocused,
            true,
            request.intent === "unread" ? "new" : undefined,
            request.view,
          );
          return;
        }

        sidebar.render();
        if (request.intent === "unread") {
          requestedResultFilter = {
            selection: selectionVersion,
            filter: "new",
          };
          if (
            detailView?.key === selectedKey &&
            document.getElementById("citation-center-paper-detail")
          ) {
            detailView.model.setFilter("new");
            detailView.render();
            saveReading();
            requestedResultFilter = undefined;
          }
          return;
        }
        if (
          requestedPaper &&
          request.initialData &&
          !activeLoadController &&
          !activeBatchController
        ) {
          await renderDetail(request.initialData, selectionVersion);
        } else {
          reconcileSelection();
        }
      };
      // The order requests are answered in, and the two rules that keep the
      // window from queueing work nobody waits for any more
      // (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 5).
      const requests = new CenterRequestQueue(
        {
          get closed() {
            return dialogClosed;
          },
          revision: () => navigationRevision,
          nextRevision: () => ++navigationRevision,
          report: (error: unknown) =>
            reportCitationWindowError(detailFeedback(), error),
        },
        refreshFocused ? "refresh" : undefined,
      );
      cleanup.register("requests", () => requests.dispose());
      requests.start(
        async () => {
          sidebar.render();
          const papers = currentCenterPapers();
          const initialPaper =
            requestedReferencePaper(openRequest) ??
            papers.find((paper) => paper.key === selectedKey) ??
            (openRequest.intent === "unread" && !paperWindow
              ? papers.find((paper) => paper.unreadCount > 0)
              : papers[0]);
          if (initialPaper) {
            // The opening paper's row shows where it stands in the list.
            sidebar.revealSelectedAtTop();
            await selectPaper(
              initialPaper,
              openRequest.refreshFocused,
              true,
              openRequest.intent === "unread" ? "new" : undefined,
              openRequest.view,
            );
          } else await renderDetail(null, selectionVersion);
        },
        refreshFocused ? "refresh" : undefined,
      );
      dispatchOpenRequest = (request) => {
        if (request.intent === "activate") {
          if (
            (request.focusedItem &&
              paperIdentity(request.focusedItem) !== selectedKey) ||
            (request.focusedRemote && request.focusedRemote.key !== selectedKey)
          )
            navigationRevision++;
          void applyOpenRequest(request).catch((error) =>
            reportCitationWindowError(detailFeedback(), error),
          );
          return;
        }
        requests.add(request.intent, () => applyOpenRequest(request));
      };
      // The window is ready. Everything the shell and the registry can
      // reach goes through this one object from here on. Teardown is already
      // registered independently, so initialization failure cannot strand it.
      bridge = {
        chooseSidebarFilter: (filter) => sidebar.chooseFilter(filter),
        refreshAll: () => void refreshAllPapers(),
        dispatch: (request) => dispatchOpenRequest(request),
      };
      for (const request of pendingOpenRequests.splice(0))
        dispatchOpenRequest(request);
      session.phase = "open";
    }),
    unloadCallback: () => session.end(),
  });
  activeCitationCenters.set(registryKey, session);
  try {
    dialog.open(
      // Fixed product name: paper identity lives in the window content, not the
      // native title bar, and sidebar navigation must not retitle the window.
      getString("citation-center-title"),
    );
  } catch (error) {
    session.phase = "closing";
    if (activeCitationCenters.get(registryKey) === session)
      activeCitationCenters.delete(registryKey);
    throw error;
  }
  // Under the tracker store switch an awaited open ends once the window's
  // views exist (or the window went away), so a caller can use them.
  const opened = dialog.window;
  if (trackerStoreEnabled() && opened)
    await new Promise<void>((resolve) => {
      const settle = () => {
        if (
          opened.closed ||
          opened.document.getElementById("citation-center-layout")
        ) {
          opened.removeEventListener("load", settle);
          opened.removeEventListener("unload", settle);
          resolve();
        }
      };
      opened.addEventListener("load", settle);
      opened.addEventListener("unload", settle);
    });
}

export async function showCitationCenter(
  options: {
    focusedItem?: Zotero.Item;
    sidebarFilter?: CitationCenterSidebarFilter;
    refreshFocused?: boolean;
    newWindow?: boolean;
    /** The view to open the paper on (a list or a graph). */
    view?: CenterViewChoice;
    /** Open on the paper's unread citations with both panes on Unread. */
    unread?: boolean;
  } = {},
): Promise<void> {
  const open = () =>
    openCitationCenterDialog(
      undefined,
      options.focusedItem,
      options.sidebarFilter,
      options.refreshFocused,
      options.newWindow,
      options.view,
      undefined,
      options.unread,
    );
  if (!trackerStoreEnabled()) return open();
  // Under the tracker store switch windows open one at a time, each after
  // the previous one's views exist.
  const ends = centerEnds;
  const previous = centerOpenQueue;
  let done!: () => void;
  centerOpenQueue = new Promise<void>((resolve) => (done = resolve));
  try {
    await previous;
    if (ends === centerEnds) await open();
  } finally {
    done();
  }
}
let centerOpenQueue: Promise<void> = Promise.resolve();

/** What a paper entry point names: a local item or a remote work, the
 * Center window that should host the view when it is still open, and the
 * view. */
export interface CitationCenterReferencesTarget {
  item?: Zotero.Item;
  remote?: { id?: string; doi?: string | null; title?: string | null };
  windowKey?: string;
  independent?: boolean;
  /** The view to open; the References List unless the caller names another
   * list or graph. */
  view?: CenterViewChoice;
}

/**
 * Opens the Citations & References Center on the named view (References by
 * default) for the named paper: in the originating window when it is alive,
 * else through the standard registry (a local paper's own window, a remote
 * work in the overview window, or a new window when asked).
 */
export async function openCitationCenterReferences(
  target: CitationCenterReferencesTarget,
): Promise<void> {
  if (!addon.data.relationships) return;
  const source = target.remote
    ? remoteReferenceSource(target.remote)
    : undefined;
  const focusedRemote =
    !target.item && source
      ? {
          key: source.key,
          id: source.identity.kind === "id" ? source.identity.value : "",
          doi: source.doi,
          title: source.title,
        }
      : undefined;
  if (!target.item && !focusedRemote) return;
  const origin = target.windowKey
    ? activeCitationCenters.get(target.windowKey)
    : undefined;
  if (
    origin &&
    !target.independent &&
    origin.phase !== "closing" &&
    !origin.dialog.window?.closed
  ) {
    const request: CitationCenterOpenRequest = {
      focusedItem: target.item,
      focusedRemote,
      refreshFocused: false,
      intent: "activate",
      view: target.view ?? "references",
    };
    if (!origin.dialog.window) {
      origin.dispatch(request);
      return;
    }
    if (
      activateReusableCitationCenterWindow(
        origin.dialog.window,
        request,
        origin.dispatch,
      )
    )
      return;
  }
  await openCitationCenterDialog(
    undefined,
    target.item,
    undefined,
    false,
    target.independent,
    target.view ?? "references",
    focusedRemote,
  );
}
