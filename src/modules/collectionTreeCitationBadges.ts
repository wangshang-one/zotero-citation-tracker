import {
  activeTrackerRuntime,
  ensureTrackerLibraryIndex,
  registerUnreadView,
  subscribeTrackerAvailability,
  trackerItemPath,
  trackerLibraryIndex,
  trackerMonitoringSnapshot as getEffectiveMonitoringSnapshot,
  trackerPathTarget,
  trackerReadState,
} from "./trackerStoreAccess";
import { getString } from "../utils/locale";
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

let active = false;
let stopAvailability: (() => void) | undefined;
const windowDecorations = new Map<Window, WindowDecoration>();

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
  inputs: StoreInputs,
): void {
  const match = ROW_ID_PATTERN.exec(row.id);
  const rowIndex = match ? Number(match[1]) : Number.NaN;
  const treeRow = Number.isFinite(rowIndex)
    ? win.ZoteroPane?.collectionsView?.getRow(rowIndex)
    : undefined;
  const rowID = treeRow?.id;
  const store = rowID ? storeAggregate(rowID, inputs) : undefined;
  const directlyMonitored = Boolean(store?.direct);
  // While the store writes, a row keeps what the last read gave it. Without a
  // read it is not known whether a row has a badge at all: until then it is
  // marked, whatever it showed before (design P1).
  const monitored = Boolean(
    store && (store.unavailable || store.monitored > 0),
  );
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
  const unreadCitations = store?.unread ?? 0;
  const monitoredPapers = store?.monitored ?? 0;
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

/** What the badges derive from. */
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

function decorateVisibleRows(win: CollectionTreeWindow): void {
  const decoration = windowDecorations.get(win);
  if (!decoration) return;
  try {
    const inputs = storeInputs();
    for (const row of decoration.root.querySelectorAll<HTMLElement>(
      '[id^="collection-tree-row-"]',
    )) {
      decorateRow(win, row, inputs);
    }
  } catch (error) {
    Zotero.logError(error as Error);
    detachCollectionTreeCitationBadges(win);
  }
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
  _targets?: readonly import("./citationUiInvalidation").CitationUiChangeTarget[],
): void {
  if (!active) return;
  for (const win of windowDecorations.keys()) {
    decorateVisibleRows(win as CollectionTreeWindow);
  }
}

export function initializeCollectionTreeCitationBadges(): void {
  if (active) return;
  active = true;

  ensureTrackerLibraryIndex();
  // A write, a projection, the monitored set or an index change repaints;
  // the gateway observes Zotero for the last two.
  stopAvailability = subscribeTrackerAvailability(() =>
    refreshCollectionTreeCitationBadges(),
  );

  refreshCollectionTreeCitationBadges();
}

export function disposeCollectionTreeCitationBadges(): void {
  active = false;
  stopAvailability?.();
  stopAvailability = undefined;
  for (const win of [...windowDecorations.keys()]) {
    detachCollectionTreeCitationBadges(win);
  }
}
