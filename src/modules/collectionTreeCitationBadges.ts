import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
  type CitationStateItemIndex,
} from "./citationState";
import {
  applyCollectionTreeCitationContribution,
  buildCollectionTreeCitationContribution,
  buildCollectionTreeCitationContributions,
  collectionTreeCitationIdentity,
  type CollectionTreeCitationContribution,
  type CollectionTreeCollectionSource,
  type CollectionTreeCitationIndex,
  type CollectionTreeCitationSource,
} from "./collectionTreeCitationIndex";
import {
  activeTrackerRuntime,
  ensureTrackerLibraryIndex,
  registerUnreadView,
  subscribeTrackerAvailability,
  trackerItemPath,
  trackerLibraryIndex,
  trackerMonitoringSnapshot as getEffectiveMonitoringSnapshot,
  trackerPathTarget,
  trackerPaperMonitored as isPaperEffectivelyMonitored,
  trackerReadState,
  trackerStoreEnabled,
} from "./trackerStoreAccess";
import { getString } from "../utils/locale";
import { getMonitoredCollectionRefs } from "./monitoringState";
import type { CitationUiChangeTarget } from "./citationUiInvalidation";
import type { ObjectPath, PaperSummary } from "./trackerStore/contract";

const BADGE_ATTRIBUTE = "data-citation-tracker-collection-badge";
const BADGE_STATE_ATTRIBUTE = "data-citation-tracker-state";
const BADGE_SCOPE_ATTRIBUTE = "data-citation-tracker-scope";
const BADGE_HOST_ATTRIBUTE = "data-citation-tracker-collection-badge-host";
const STYLE_ID = "citation-tracker-collection-tree-style";
const MARKER_ATTRIBUTE = "data-citation-tracker-collection-marker";

/** The badges' unread view (design R1 and P1): whether a collection has an
 * unread aggregate, and which, needs the collection rules, a successfully
 * built library index and the summaries. */
export const collectionBadgesUnreadView = registerUnreadView({
  id: "collection-badges",
  fields: [
    {
      id: "collection-unread",
      kind: "count",
      inputs: ["collections", "library-index", "summaries"],
    },
  ],
  filters: [],
});
const ROW_ID_PATTERN = /^collection-tree-row-(\d+)$/;

interface CollectionTreeView {
  getRow(index: number): { id?: string } | undefined;
  waitForLoad(): Promise<void>;
}

interface CollectionTreeWindow extends Window {
  ZoteroPane?: { collectionsView?: CollectionTreeView };
}

interface WindowDecoration {
  observer: MutationObserver;
  root: HTMLElement;
}

interface CachedPaperContribution {
  itemID: number;
  target: CitationUiChangeTarget;
  contribution: CollectionTreeCitationContribution;
}

let active = false;
let notifierObserverID: string | undefined;
let stopAvailability: (() => void) | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let citationIndex: CollectionTreeCitationIndex = new Map();
let directlyMonitoredCollectionRowIDs = new Set<string>();
let paperContributions = new Map<string, CachedPaperContribution>();
let targetByItemID = new Map<number, CitationUiChangeTarget>();
let pendingNativeFullRefresh = false;
const pendingNativeItemIDs = new Set<number>();
const windowDecorations = new Map<Window, WindowDecoration>();

function relevantCollectionSources(
  papers: readonly CollectionTreeCitationSource[],
): CollectionTreeCollectionSource[] {
  const collections = new Map<number, CollectionTreeCollectionSource>();
  for (const paper of papers) {
    for (const collectionID of paper.collectionIDs) {
      let currentID: number | undefined = collectionID;
      const visited = new Set<number>();
      while (currentID && !visited.has(currentID)) {
        visited.add(currentID);
        const collection: Zotero.Collection | false =
          Zotero.Collections.get(currentID);
        if (!collection || collection.libraryID !== paper.libraryID) break;
        collections.set(collection.id, {
          id: collection.id,
          libraryID: collection.libraryID,
          parentID: collection.parentID || undefined,
        });
        currentID = collection.parentID || undefined;
      }
    }
  }
  return [...collections.values()];
}

function paperSource(
  item: Zotero.Item,
  citationState: CitationStateItemIndex,
): CollectionTreeCitationSource {
  return {
    libraryID: item.libraryID,
    key: item.key,
    collectionIDs: item.getCollections(),
    unreadCitations:
      citationState.get(citationStateItemIdentity(item.libraryID, item.key))
        ?.status.unreadCount ?? 0,
  };
}

function rebuildCurrentIndex(): void {
  const entries: Array<{
    item: Zotero.Item;
    source: CollectionTreeCitationSource;
  }> = [];
  const monitoring = getEffectiveMonitoringSnapshot();
  if (monitoring.pending) {
    // There is no aggregate: the rows show that it is unavailable
    // (`pendingInputs`) until the set is known, which builds it.
    directlyMonitoredCollectionRowIDs = new Set();
    citationIndex = new Map();
    paperContributions = new Map();
    targetByItemID = new Map();
    return;
  }
  const citationState = getCitationStateItemIndex();
  directlyMonitoredCollectionRowIDs = new Set(
    monitoring.directCollectionRowIDs,
  );
  for (const item of monitoring.items) {
    entries.push({ item, source: paperSource(item, citationState) });
  }

  const papers = entries.map((entry) => entry.source);
  const collections = relevantCollectionSources(papers);
  const contributions = buildCollectionTreeCitationContributions(
    papers,
    collections,
  );
  citationIndex = new Map();
  paperContributions = new Map();
  targetByItemID = new Map();
  for (const [index, { item }] of entries.entries()) {
    const contribution = contributions[index];
    applyCollectionTreeCitationContribution(citationIndex, contribution, 1);
    const target = { libraryID: item.libraryID, key: item.key };
    paperContributions.set(contribution.identity, {
      itemID: item.id,
      target,
      contribution,
    });
    targetByItemID.set(item.id, target);
  }
}

function updateCurrentIndexTargets(
  targets: readonly CitationUiChangeTarget[],
): Set<string> | undefined {
  // Without a known set no paper can be counted: the index is built anew.
  if (getEffectiveMonitoringSnapshot().pending) return undefined;
  try {
    const affectedRowIDs = new Set<string>();
    let citationState: CitationStateItemIndex | undefined;
    const uniqueTargets = new Map(
      targets.map((target) => [
        collectionTreeCitationIdentity(target.libraryID, target.key),
        target,
      ]),
    );

    for (const [identity, target] of uniqueTargets) {
      const previous = paperContributions.get(identity);
      if (previous) {
        for (const rowID of previous.contribution.rowIDs) {
          affectedRowIDs.add(rowID);
        }
        applyCollectionTreeCitationContribution(
          citationIndex,
          previous.contribution,
          -1,
        );
        paperContributions.delete(identity);
        targetByItemID.delete(previous.itemID);
      }

      const item = Zotero.Items.getByLibraryAndKey(
        target.libraryID,
        target.key,
      );
      if (
        !item ||
        !item.isRegularItem() ||
        isPaperEffectivelyMonitored(item) !== true
      ) {
        continue;
      }

      citationState ||= getCitationStateItemIndex();
      const source = paperSource(item, citationState);
      const contribution = buildCollectionTreeCitationContribution(
        source,
        relevantCollectionSources([source]),
      );
      applyCollectionTreeCitationContribution(citationIndex, contribution, 1);
      for (const rowID of contribution.rowIDs) affectedRowIDs.add(rowID);
      const currentTarget = { libraryID: item.libraryID, key: item.key };
      paperContributions.set(identity, {
        itemID: item.id,
        target: currentTarget,
        contribution,
      });
      targetByItemID.set(item.id, currentTarget);
    }
    return affectedRowIDs;
  } catch (error) {
    Zotero.logError(error as Error);
    return undefined;
  }
}

export const COLLECTION_TREE_BADGE_STYLE = `
    [${BADGE_HOST_ATTRIBUTE}] {
      position: relative;
      padding-inline-end: calc(0.35em + 15px);
    }

    [${BADGE_ATTRIBUTE}] {
      box-sizing: border-box;
      position: absolute;
      inset-inline-end: 0.35em;
      top: 50%;
      display: block;
      width: 6px;
      min-width: 6px;
      max-width: 6px;
      height: 6px;
      min-height: 6px;
      max-height: 6px;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: transparent;
      line-height: 0;
      transform: translateY(-50%);
      opacity: 0.88;
      pointer-events: auto;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_SCOPE_ATTRIBUTE}="direct"] {
      opacity: 0.92;
    }

    /* Keep the 6px inner mark separate from the existing direct-monitoring
       outer ring. A full-width border keeps the solid mark visible in forced colors. */
    [${BADGE_ATTRIBUTE}]::before {
      content: "";
      box-sizing: border-box;
      position: absolute;
      inset: 0;
      border: 3px solid currentColor;
      border-radius: 50%;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_SCOPE_ATTRIBUTE}="direct"]::after {
      content: "";
      box-sizing: border-box;
      position: absolute;
      inset: -3px;
      border: 1px solid currentColor;
      border-radius: 50%;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unread"] {
      opacity: 1;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unavailable"]::before {
      content: none;
    }

    [${MARKER_ATTRIBUTE}] {
      display: inline-flex;
      vertical-align: middle;
      margin-inline-start: 0.35em;
      width: 10px;
      height: 10px;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unread"]::before {
      border-color: #3fb950;
    }

    .row.selected [${BADGE_ATTRIBUTE}],
    .row[aria-selected="true"] [${BADGE_ATTRIBUTE}] {
      color: inherit;
      opacity: 1;
    }

    .row.selected [${BADGE_ATTRIBUTE}]::before,
    .row[aria-selected="true"] [${BADGE_ATTRIBUTE}]::before {
      border-color: currentColor;
    }

    @media (forced-colors: active) {
      [${BADGE_ATTRIBUTE}] {
        color: inherit;
        opacity: 1;
      }
      [${BADGE_ATTRIBUTE}]::before {
        border-color: currentColor !important;
      }
    }
  `;

function installStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = COLLECTION_TREE_BADGE_STYLE;
  doc.documentElement?.append(style);
}

function removeBadge(row: Element): void {
  row.querySelector(`[${BADGE_ATTRIBUTE}]`)?.remove();
  row.querySelector(`[${MARKER_ATTRIBUTE}]`)?.remove();
  row
    .querySelector(`[${BADGE_HOST_ATTRIBUTE}]`)
    ?.removeAttribute(BADGE_HOST_ATTRIBUTE);
}

function decorateRow(
  win: CollectionTreeWindow,
  row: HTMLElement,
  inputs: StoreInputs | undefined,
): void {
  const match = ROW_ID_PATTERN.exec(row.id);
  const rowIndex = match ? Number(match[1]) : Number.NaN;
  const treeRow = Number.isFinite(rowIndex)
    ? win.ZoteroPane?.collectionsView?.getRow(rowIndex)
    : undefined;
  const rowID = treeRow?.id;
  const stats = rowID ? citationIndex.get(rowID) : undefined;
  const store = inputs && rowID ? storeAggregate(rowID, inputs) : undefined;
  const directlyMonitored = inputs
    ? Boolean(store?.direct)
    : Boolean(rowID && directlyMonitoredCollectionRowIDs.has(rowID));
  // While the store writes, a row keeps what the last read gave it. Without a
  // read it is not known whether a row has a badge at all: until then it is
  // marked, whatever it showed before (design P1).
  const monitored = inputs
    ? Boolean(store && (store.unavailable || store.monitored > 0))
    : Boolean(stats?.monitoredPapers);
  if (!monitored && !directlyMonitored) {
    removeBadge(row);
    return;
  }

  const label = row.querySelector<HTMLElement>(".cell.label.primary");
  if (!label) {
    removeBadge(row);
    return;
  }

  let badge = row.querySelector<HTMLElement>(`[${BADGE_ATTRIBUTE}]`);
  if (!badge) {
    const ownerDocument = row.ownerDocument;
    if (!ownerDocument) return;
    badge = ownerDocument.createElement("span");
    badge.setAttribute(BADGE_ATTRIBUTE, "true");
    label.append(badge);
  }
  label.setAttribute(BADGE_HOST_ATTRIBUTE, "true");
  // The direct-monitoring ring is a fact of the collection, not of the unread
  // aggregate: it stays while that aggregate is unavailable (design R1).
  if (directlyMonitored) {
    badge.setAttribute(BADGE_SCOPE_ATTRIBUTE, "direct");
  } else {
    badge.removeAttribute(BADGE_SCOPE_ATTRIBUTE);
  }
  const unreadCitations = store ? store.unread : stats?.unreadCitations || 0;
  const monitoredPapers = store ? store.monitored : stats?.monitoredPapers || 0;
  showMarker(label, Boolean(store?.unavailable));
  if (store?.unavailable) {
    // No aggregate to show: only the marker.
    badge.setAttribute(BADGE_STATE_ATTRIBUTE, "unavailable");
    const title = getString("unread-state-unavailable");
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", title);
    badge.title = title;
    badge.textContent = "";
    return;
  }
  const state = unreadCitations > 0 ? "unread" : "current";
  const badgeTitle = getString(
    directlyMonitored
      ? state === "unread"
        ? "collection-tree-monitored-unread"
        : "collection-tree-monitored-current"
      : state === "unread"
        ? "collection-tree-citation-badge"
        : "collection-tree-citation-current",
    {
      args: {
        unread: unreadCitations,
        papers: monitoredPapers,
      },
    },
  );
  badge.setAttribute(BADGE_STATE_ATTRIBUTE, state);
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", badgeTitle);
  badge.title = badgeTitle;
  badge.textContent = "";
}

/** What the badges derive from under the tracker store switch. */
interface StoreInputs {
  /** Which papers are monitored, or the summaries, cannot be read now: no row
   * has an aggregate. */
  unavailable: boolean;
  /** Nor can the rules or the index of the collections, which the row of a
   * library does not need: no collection has an aggregate. */
  collectionsUnavailable: boolean;
  /** The directly monitored collections, as far as they are known: the ring
   * is a fact of the collection, not of the unread aggregate. */
  direct: ReadonlySet<number>;
  members?: ReadonlyMap<number, ReadonlySet<ObjectPath>>;
  papers?: ReadonlyMap<ObjectPath, PaperSummary>;
  /** The effectively monitored papers, each once. */
  monitored?: readonly Zotero.Item[];
}

/** Without the store switch, until it is known which papers are monitored: no
 * row has an aggregate, and the rules alone name the monitored collections. */
function pendingInputs(): StoreInputs {
  const direct = new Set<number>();
  for (const { libraryID, key } of getMonitoredCollectionRefs()) {
    const collection = Zotero.Collections.getByLibraryAndKey(libraryID, key);
    if (collection && !collection.deleted) direct.add(collection.id);
  }
  return { unavailable: true, collectionsUnavailable: true, direct };
}

/** The summaries by path, kept while the projection gives the same list. */
let summariesByPath:
  | {
      list: readonly PaperSummary[];
      papers: ReadonlyMap<ObjectPath, PaperSummary>;
    }
  | undefined;

function storeInputs(): StoreInputs {
  const projection = activeTrackerRuntime(true)?.projection;
  const rules = trackerReadState(projection?.collections());
  const index = trackerReadState(trackerLibraryIndex());
  const summaries = trackerReadState(projection?.summaries());
  const monitoring = getEffectiveMonitoringSnapshot();
  const direct = new Set<number>();
  for (const { path, monitored } of rules.value ?? []) {
    const target = monitored ? trackerPathTarget(path) : undefined;
    const collection =
      target?.kind === "collections" &&
      Zotero.Collections.getByLibraryAndKey(target.libraryID, target.key);
    if (collection && !collection.deleted) direct.add(collection.id);
  }
  if (summaries.value && summariesByPath?.list !== summaries.value)
    summariesByPath = {
      list: summaries.value,
      papers: new Map(summaries.value.map((paper) => [paper.path, paper])),
    };
  const unavailable =
    Boolean(monitoring.pending) || summaries.availability === "unavailable";
  return {
    unavailable,
    collectionsUnavailable:
      unavailable ||
      [rules, index].some(({ availability }) => availability === "unavailable"),
    direct,
    members: index.value?.collections,
    papers: summaries.value && summariesByPath?.papers,
    monitored: monitoring.pending ? undefined : monitoring.items,
  };
}

interface StoreAggregate {
  unavailable: boolean;
  direct: boolean;
  unread: number;
  monitored: number;
}

/** The unread aggregate of a row, from the summaries; undefined for a row that
 * is neither a library of papers nor a collection. */
function storeAggregate(
  rowID: string,
  inputs: StoreInputs,
): StoreAggregate | undefined {
  const id = Number(rowID.slice(1));
  if (rowID.startsWith("C")) return collectionAggregate(id, inputs);
  if (!rowID.startsWith("L")) return undefined;
  const library = Zotero.Libraries.get(id);
  return library && ["user", "group"].includes(library.libraryType)
    ? libraryAggregate(id, inputs)
    : undefined;
}

/** The counts of the libraries, kept while they rest on the same lists: the tree
 * is drawn more often than these change. */
let libraryCounts:
  | (Pick<StoreInputs, "monitored" | "papers"> & {
      counts: ReadonlyMap<number, { unread: number; monitored: number }>;
    })
  | undefined;

/** All effectively monitored papers of a library, also those in no collection. */
function libraryAggregate(
  libraryID: number,
  { unavailable, papers, monitored }: StoreInputs,
): StoreAggregate {
  if (
    !unavailable &&
    (libraryCounts?.monitored !== monitored || libraryCounts?.papers !== papers)
  ) {
    const counts = new Map<number, { unread: number; monitored: number }>();
    for (const item of monitored ?? []) {
      let count = counts.get(item.libraryID);
      if (!count)
        counts.set(item.libraryID, (count = { unread: 0, monitored: 0 }));
      count.monitored++;
      const path = trackerItemPath(item.libraryID, item.key);
      count.unread += (path && papers?.get(path)?.unreadCount) || 0;
    }
    libraryCounts = { monitored, papers, counts };
  }
  const count = unavailable ? undefined : libraryCounts?.counts.get(libraryID);
  return { unavailable, direct: false, unread: 0, monitored: 0, ...count };
}

/**
 * The effectively monitored papers that the library index puts in a collection:
 * monitored directly, or as a member of a monitored collection or of one of its
 * subcollections.
 */
function collectionAggregate(
  id: number,
  { collectionsUnavailable: unavailable, direct, members, papers }: StoreInputs,
): StoreAggregate {
  let unread = 0;
  let monitored = 0;
  if (!unavailable) {
    // The index lists the papers of subcollections under each ancestor.
    const monitoredScopes = [...direct].flatMap((scope) => {
      const paths = members?.get(scope);
      return paths ? [paths] : [];
    });
    for (const path of members?.get(id) ?? []) {
      const summary = papers?.get(path);
      if (
        !summary?.monitored &&
        !monitoredScopes.some((scope) => scope.has(path))
      )
        continue;
      monitored++;
      // Inside a successful read, a paper without a record has none unread.
      unread += summary?.unreadCount ?? 0;
    }
  }
  return { unavailable, direct: direct.has(id), unread, monitored };
}

/** Marks a row whose unread state cannot be read now (design R1). */
function showMarker(label: HTMLElement, shown: boolean): void {
  let marker = label.querySelector<HTMLElement>(`[${MARKER_ATTRIBUTE}]`);
  if (!shown) {
    marker?.remove();
    return;
  }
  if (marker) return;
  const doc = label.ownerDocument!;
  const namespace = "http://www.w3.org/2000/svg";
  marker = doc.createElement("span");
  marker.setAttribute(MARKER_ATTRIBUTE, "unavailable");
  marker.setAttribute("data-unread-marker", "");
  marker.title = getString("unread-state-unavailable");
  const svg = doc.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "10");
  svg.setAttribute("height", "10");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  const shape = (name: string, attributes: Record<string, string>) => {
    const element = doc.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attributes))
      element.setAttribute(key, value);
    svg.append(element);
  };
  shape("circle", { cx: "10", cy: "10", r: "7" });
  shape("path", { d: "M5 15L15 5" });
  marker.append(svg);
  label.querySelector(`[${BADGE_ATTRIBUTE}]`)?.before(marker);
}

function decorateVisibleRows(
  win: CollectionTreeWindow,
  affectedRowIDs?: ReadonlySet<string>,
): void {
  const decoration = windowDecorations.get(win);
  if (!decoration) return;
  try {
    const inputs = trackerStoreEnabled()
      ? storeInputs()
      : getEffectiveMonitoringSnapshot().pending
        ? pendingInputs()
        : undefined;
    for (const row of decoration.root.querySelectorAll<HTMLElement>(
      '[id^="collection-tree-row-"]',
    )) {
      if (affectedRowIDs) {
        const match = ROW_ID_PATTERN.exec(row.id);
        const rowIndex = match ? Number(match[1]) : Number.NaN;
        const rowID = Number.isFinite(rowIndex)
          ? win.ZoteroPane?.collectionsView?.getRow(rowIndex)?.id
          : undefined;
        if (!rowID || !affectedRowIDs.has(rowID)) continue;
      }
      decorateRow(win, row, inputs);
    }
  } catch (error) {
    Zotero.logError(error as Error);
    detachCollectionTreeCitationBadges(win);
  }
}

function scheduleRefresh(
  fullRefresh: boolean,
  itemIDs: readonly number[] = [],
): void {
  pendingNativeFullRefresh ||= fullRefresh;
  for (const itemID of itemIDs) {
    if (Number.isInteger(itemID)) pendingNativeItemIDs.add(itemID);
  }
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    if (pendingNativeFullRefresh) {
      pendingNativeFullRefresh = false;
      pendingNativeItemIDs.clear();
      refreshCollectionTreeCitationBadges();
      return;
    }

    const targets = new Map<string, CitationUiChangeTarget>();
    for (const itemID of pendingNativeItemIDs) {
      const item = Zotero.Items.get(itemID);
      const target =
        item && item.isRegularItem()
          ? { libraryID: item.libraryID, key: item.key }
          : targetByItemID.get(itemID);
      if (target) {
        targets.set(
          collectionTreeCitationIdentity(target.libraryID, target.key),
          target,
        );
      }
    }
    pendingNativeItemIDs.clear();
    if (targets.size) {
      refreshCollectionTreeCitationBadges([...targets.values()]);
    }
  }, 100);
}

function isMark(node: Node): boolean {
  const element = node as Partial<Element>;
  return Boolean(
    element.hasAttribute?.(BADGE_ATTRIBUTE) ||
    element.hasAttribute?.(MARKER_ATTRIBUTE),
  );
}

function attachCollectionTreeCitationBadges(win: Window): void {
  if (windowDecorations.has(win)) return;
  const collectionWindow = win as CollectionTreeWindow;
  const root = win.document.getElementById(
    "collection-tree",
  ) as HTMLElement | null;
  if (!root || !collectionWindow.ZoteroPane?.collectionsView) {
    throw new Error("The Zotero collection tree is not ready.");
  }

  installStyle(win.document);
  const observer = new win.MutationObserver((changes: MutationRecord[]) => {
    // A change of the marks alone is no news. Two instances of the plugin that
    // differ over a row would otherwise answer each other without an end.
    if (
      changes.some(({ addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some((node) => !isMark(node!)),
      )
    )
      decorateVisibleRows(collectionWindow);
  });
  observer.observe(root, { childList: true, subtree: true });
  windowDecorations.set(win, { observer, root });
  decorateVisibleRows(collectionWindow);
}

function detachCollectionTreeCitationBadges(win: Window): void {
  const decoration = windowDecorations.get(win);
  if (!decoration) return;
  decoration.observer.disconnect();
  for (const badge of win.document.querySelectorAll(
    `[${BADGE_ATTRIBUTE}], [${MARKER_ATTRIBUTE}]`,
  )) {
    badge.remove();
  }
  for (const host of win.document.querySelectorAll(
    `[${BADGE_HOST_ATTRIBUTE}]`,
  )) {
    host.removeAttribute(BADGE_HOST_ATTRIBUTE);
  }
  win.document.getElementById(STYLE_ID)?.remove();
  windowDecorations.delete(win);
}

export async function registerCollectionTreeCitationBadgesForWindow(
  win: Window,
  signal?: AbortSignal,
): Promise<void> {
  if (!active || signal?.aborted || windowDecorations.has(win)) return;
  const view = (win as CollectionTreeWindow).ZoteroPane?.collectionsView;
  if (!view) throw new Error("The Zotero collection tree is unavailable.");
  await view.waitForLoad();
  if (!active || signal?.aborted) return;
  attachCollectionTreeCitationBadges(win);
}

export function unregisterCollectionTreeCitationBadgesForWindow(
  win: Window,
): void {
  detachCollectionTreeCitationBadges(win);
}

export function refreshCollectionTreeCitationBadges(
  targets?: readonly CitationUiChangeTarget[],
): void {
  if (!active) return;
  let affectedRowIDs: Set<string> | undefined;
  // Under the store switch the rows derive from the gateway's readers alone.
  if (!trackerStoreEnabled()) {
    if (targets?.length) {
      affectedRowIDs = updateCurrentIndexTargets(targets);
    }
    if (!targets?.length || !affectedRowIDs) {
      rebuildCurrentIndex();
      affectedRowIDs = undefined;
    }
  }
  for (const win of windowDecorations.keys()) {
    decorateVisibleRows(win as CollectionTreeWindow, affectedRowIDs);
  }
}

export function initializeCollectionTreeCitationBadges(): void {
  if (active) return;
  active = true;
  if (trackerStoreEnabled()) {
    ensureTrackerLibraryIndex();
    // A write, a projection, the monitored set or an index change repaints;
    // the gateway observes Zotero for the last two.
    stopAvailability = subscribeTrackerAvailability(() =>
      refreshCollectionTreeCitationBadges(),
    );
  }
  refreshCollectionTreeCitationBadges();
  if (trackerStoreEnabled()) return;
  notifierObserverID = Zotero.Notifier.registerObserver(
    {
      notify(event, type, ids) {
        // Citation Tracker emits item refresh notifications to repaint its
        // custom status column. Citation-state UI invalidations refresh this
        // index directly, so reacting here would rebuild it a second time.
        if (event === "refresh") return;
        const itemIDs =
          type === "item"
            ? (ids as readonly (number | string)[])
                .map(Number)
                .filter(Number.isInteger)
            : [];
        scheduleRefresh(
          type === "collection" ||
            type === "collection-item" ||
            type === "group",
          itemIDs,
        );
      },
    },
    ["item", "collection", "collection-item", "group"],
    "citation-tracker-collection-tree-badges",
  );
}

export function disposeCollectionTreeCitationBadges(): void {
  active = false;
  stopAvailability?.();
  stopAvailability = undefined;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = undefined;
  pendingNativeFullRefresh = false;
  pendingNativeItemIDs.clear();
  if (notifierObserverID)
    Zotero.Notifier.unregisterObserver(notifierObserverID);
  notifierObserverID = undefined;
  for (const win of [...windowDecorations.keys()]) {
    detachCollectionTreeCitationBadges(win);
  }
  citationIndex = new Map();
  paperContributions = new Map();
  targetByItemID = new Map();
}
