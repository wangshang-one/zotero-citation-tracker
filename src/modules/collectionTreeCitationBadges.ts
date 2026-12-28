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
import { config } from "../../package.json";
import { getString } from "../utils/locale";
import {
  failedCitationChecks,
  runningCitationChecks,
} from "./citationCheckDiagnostics";
import { subscribeToCitationUiChanges } from "./citationUiInvalidation";
import { citationStatusColors } from "./citationPresentation";
import { CHECKING_TURN_MS, showsFailedCheck } from "./trackingColumn";
import type { ObjectPath, PaperSummary } from "./trackerStore/contract";

const BADGE_ATTRIBUTE = "data-citation-tracker-collection-badge";
const BADGE_STATE_ATTRIBUTE = "data-citation-tracker-state";
const BADGE_SCOPE_ATTRIBUTE = "data-citation-tracker-scope";
const CHECKING_ATTRIBUTE = "data-citation-tracker-checking";
/** The icons of Zotero that a mark may take the place of. */
const MARKED_ICONS = ".icon-collection, .icon-library, .icon-library-group";
const STYLE_ID = "citation-tracker-collection-tree-style";
const ICONS = `chrome://${config.addonRef}/content/icons`;
/** So long the arrows of a paper stay after its check: between two papers of one
 * run they go on. */
const CHECKING_LINGER_MS = 500;
/** The common sign of a view whose unread state cannot be read (design R1). */
const MARKER_ATTRIBUTE = "data-unread-marker";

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
let stopChecks: (() => void) | undefined;
/** The papers whose rows have the arrows, and until when for one whose check has
 * ended. */
const checking = new Map<ObjectPath, number>();
let checkingEnd: ReturnType<typeof setTimeout> | undefined;
const windowDecorations = new Map<Window, WindowDecoration>();

const SIGNS = {
  checking: "checking-arrows",
  unread: "unread-bell",
  failed: "check-failed",
  unavailable: "state-unreadable",
};
const withSign = `[${BADGE_ATTRIBUTE}]:is([${CHECKING_ATTRIBUTE}], [${BADGE_STATE_ATTRIBUTE}="unread"], [${BADGE_STATE_ATTRIBUTE}="failed"], [${BADGE_STATE_ATTRIBUTE}="unavailable"][${BADGE_SCOPE_ATTRIBUTE}])`;
const icon = (url: string) =>
  `background: url("${url}") center / contain no-repeat !important;`;

/** The mark of a row is the icon that Zotero draws there (the user, 2026-12-28).
 * The base says what is monitored: a folder for a collection that is monitored
 * as a whole, a document where only papers inside are, the building of a
 * library. The sign at its lower left says what happens there, as in the Status
 * column: an eye, two turning arrows, a bell, an exclamation mark or a slash.
 * Without these rules the icon of Zotero stands as it was. */
export const COLLECTION_TREE_BADGE_STYLE = `
    ${citationStatusColors(`[${BADGE_ATTRIBUTE}]`)}

    [${BADGE_ATTRIBUTE}] {
      -moz-context-properties: fill;
      fill: #4072e5;
    }

    .icon-library-group[${BADGE_ATTRIBUTE}] {
      fill: #59adc4;
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="failed"] {
      fill: var(--citation-status-failed);
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unread"] {
      fill: var(--citation-status-unread);
    }

    [${BADGE_ATTRIBUTE}][${CHECKING_ATTRIBUTE}] {
      fill: var(--citation-status-checking);
    }

    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unavailable"] {
      fill: var(--citation-status-unavailable);
    }

    .icon-collection[${BADGE_ATTRIBUTE}]:not([${BADGE_STATE_ATTRIBUTE}="unavailable"]) {
      ${icon("chrome://zotero/skin/16/universal/preview-show.svg")}
    }

    .icon-collection[${BADGE_ATTRIBUTE}][${BADGE_SCOPE_ATTRIBUTE}] {
      ${icon(`${ICONS}/folder-eye.svg`)}
    }

    :is(.icon-library, .icon-library-group)[${BADGE_ATTRIBUTE}]:not([${BADGE_STATE_ATTRIBUTE}="unavailable"]) {
      ${icon(`${ICONS}/library-eye.svg`)}
    }

    /* The other signs stand where the eye does, on a base with room for them. */
    .icon-collection${withSign} {
      ${icon(`${ICONS}/document-sign.svg`)}
    }

    .icon-collection[${BADGE_SCOPE_ATTRIBUTE}]${withSign} {
      ${icon(`${ICONS}/folder-sign.svg`)}
    }

    :is(.icon-library, .icon-library-group)${withSign} {
      ${icon(`${ICONS}/library-sign.svg`)}
    }

    ${withSign} {
      position: relative;
    }

    ${withSign}::after {
      content: "";
      position: absolute;
      left: 0;
      top: 5.5px;
      width: 10px;
      height: 10px;
      background: url("${ICONS}/${SIGNS.failed}.svg") center / contain no-repeat;
    }

    ${withSign}[${BADGE_STATE_ATTRIBUTE}="unavailable"]::after {
      background-image: url("${ICONS}/${SIGNS.unavailable}.svg");
    }

    ${withSign}[${BADGE_STATE_ATTRIBUTE}="unread"]::after {
      background-image: url("${ICONS}/${SIGNS.unread}.svg");
    }

    ${withSign}[${CHECKING_ATTRIBUTE}]::after {
      background-image: url("${ICONS}/${SIGNS.checking}.svg");
      animation: citation-tracker-collection-turn ${CHECKING_TURN_MS}ms linear infinite;
      animation-delay: inherit;
    }

    @keyframes citation-tracker-collection-turn {
      to { transform: rotate(360deg); }
    }

    @media (prefers-reduced-motion: reduce) {
      ${withSign}[${CHECKING_ATTRIBUTE}]::after {
        animation: none;
      }
    }

    /* It is not known whether the row is monitored: the icon of Zotero, faint. */
    [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}="unavailable"]:not([${BADGE_SCOPE_ATTRIBUTE}]) {
      opacity: 0.4;
    }

    /* Where Zotero turns its icons white. */
    .focus-states-target:focus-within .row.selected [${BADGE_ATTRIBUTE}][${BADGE_STATE_ATTRIBUTE}] {
      fill: currentColor;
    }

    @media (forced-colors: active) {
      [${BADGE_ATTRIBUTE}] {
        fill: currentColor !important;
      }
    }
  `;

function installStyle(doc: Document): void {
  // One that an earlier version left is not ours.
  doc.getElementById(STYLE_ID)?.remove();
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = COLLECTION_TREE_BADGE_STYLE;
  doc.documentElement?.append(style);
}

/** What the icons of Zotero had before the first mark. */
const before = new WeakMap<Element, (readonly [string, string | null])[]>();
const NATIVE_ATTRIBUTES = ["role", "aria-label", "title", "style"];

function removeBadge(icon: Element | null): void {
  if (!icon?.hasAttribute(BADGE_ATTRIBUTE)) return;
  for (const name of [
    BADGE_ATTRIBUTE,
    BADGE_STATE_ATTRIBUTE,
    BADGE_SCOPE_ATTRIBUTE,
    CHECKING_ATTRIBUTE,
    MARKER_ATTRIBUTE,
  ])
    icon.removeAttribute(name);
  for (const [name, value] of before.get(icon) ?? [])
    if (value === null) icon.removeAttribute(name);
    else icon.setAttribute(name, value);
  before.delete(icon);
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
  const whole = Boolean(store?.whole);
  // While the store writes, a row keeps what the last read gave it. Without a
  // read it is not known whether a row has a badge at all: until then it is
  // marked, whatever it showed before (design P1).
  const monitored = Boolean(
    store && (store.unavailable || store.monitored > 0),
  );
  const badge = row.querySelector<HTMLElement>(".cell.primary > .cell-icon");
  if (!badge) return;
  if ((!monitored && !whole) || !badge.matches(MARKED_ICONS)) {
    removeBadge(badge);
    return;
  }
  if (!badge.hasAttribute(BADGE_ATTRIBUTE)) {
    before.set(
      badge,
      NATIVE_ATTRIBUTES.map((name) => [name, badge.getAttribute(name)]),
    );
    badge.setAttribute(BADGE_ATTRIBUTE, "true");
  }
  // The folder is a fact of the collection, not of the unread aggregate: it
  // stays while that aggregate is unavailable (design R1).
  if (whole) {
    badge.setAttribute(BADGE_SCOPE_ATTRIBUTE, "whole");
  } else {
    badge.removeAttribute(BADGE_SCOPE_ATTRIBUTE);
  }
  const unreadCitations = store?.unread ?? 0;
  const monitoredPapers = store?.monitored ?? 0;
  badge.toggleAttribute(MARKER_ATTRIBUTE, Boolean(store?.unavailable));
  const checks = Boolean(store?.turning && !store.unavailable);
  if (checks !== badge.hasAttribute(CHECKING_ATTRIBUTE)) {
    badge.toggleAttribute(CHECKING_ATTRIBUTE, checks);
    // In a row drawn anew the arrows go on where the clock has them.
    badge.style.animationDelay = checks
      ? `${-(Date.now() % CHECKING_TURN_MS)}ms`
      : "";
  }
  if (store?.unavailable) {
    badge.setAttribute(BADGE_STATE_ATTRIBUTE, "unavailable");
    const title = getString(
      whole
        ? store.direct
          ? "collection-tree-monitored-unavailable"
          : "collection-tree-covered-unavailable"
        : "collection-tree-unavailable",
    );
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", title);
    badge.title = title;
    return;
  }
  const failedChecks = store?.failed ?? 0;
  const state =
    unreadCitations > 0 ? "unread" : failedChecks > 0 ? "failed" : "current";
  let badgeTitle = getString(
    whole
      ? unreadCitations > 0
        ? store?.direct
          ? "collection-tree-monitored-unread"
          : "collection-tree-covered-unread"
        : store?.direct
          ? "collection-tree-monitored-current"
          : "collection-tree-covered-current"
      : unreadCitations > 0
        ? "collection-tree-citation-badge"
        : "collection-tree-citation-current",
    {
      args: {
        unread: unreadCitations,
        papers: monitoredPapers,
      },
    },
  );
  if (failedChecks > 0)
    badgeTitle +=
      " · " +
      getString("collection-tree-checks-failed", {
        args: { failed: failedChecks },
      });
  if (store?.checking)
    badgeTitle +=
      " · " +
      getString("collection-tree-checking", {
        args: { papers: store.checking },
      });
  badge.setAttribute(BADGE_STATE_ATTRIBUTE, state);
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", badgeTitle);
  badge.title = badgeTitle;
}

/** What the badges derive from. */
interface StoreInputs {
  /** Which papers are monitored, or the summaries, cannot be read now: no row
   * has an aggregate. */
  unavailable: boolean;
  /** Nor can the rules or the index of the collections, which the row of a
   * library does not need: no collection has an aggregate. */
  collectionsUnavailable: boolean;
  /** The directly monitored collections, as far as they are known: the folder
   * is a fact of the collection, not of the unread aggregate. */
  direct: ReadonlySet<number>;
  members?: ReadonlyMap<number, ReadonlySet<ObjectPath>>;
  papers?: ReadonlyMap<ObjectPath, PaperSummary>;
  /** The effectively monitored papers, each once. */
  monitored?: readonly Zotero.Item[];
  /** The library of each monitored paper whose last check failed. */
  failed: ReadonlyMap<ObjectPath, number>;
}

/** The monitored papers that the Status column shows as failed. A new attempt
 * changes nothing here before it ends, so no mark changes for a moment. Asked
 * are only the papers at hand: the library of an earlier failure may not be
 * loaded. */
function failedPapers(
  monitored: readonly Zotero.Item[],
): ReadonlyMap<ObjectPath, number> {
  const failed = new Map<ObjectPath, number>();
  const failures = new Map(
    failedCitationChecks().map((entry) => [
      `${entry.libraryID}/${entry.key}`,
      entry,
    ]),
  );
  if (!failures.size) return failed;
  for (const item of monitored) {
    const { libraryID, key } = item;
    const entry = failures.get(`${libraryID}/${key}`);
    const path = entry && trackerItemPath(libraryID, key);
    if (path && showsFailedCheck(item, entry)) failed.set(path, libraryID);
  }
  return failed;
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
  const monitored = monitoring.pending ? undefined : monitoring.items;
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
    monitored,
    failed: unavailable ? new Map() : failedPapers(monitored ?? []),
  };
}

interface StoreAggregate {
  unavailable: boolean;
  /** Monitored by a rule of its own. */
  direct?: boolean;
  /** Monitored as a whole, by its own rule or by one of a collection above. */
  whole?: boolean;
  unread: number;
  monitored: number;
  /** The monitored papers whose last check failed. */
  failed: number;
  /** The monitored papers that are being checked. */
  checking?: number;
  /** Whether the row has the arrows, which stay a moment longer. */
  turning?: boolean;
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

interface LibraryCount {
  unread: number;
  monitored: number;
  paths: ReadonlySet<ObjectPath>;
}

/** The counts of the libraries, kept while they rest on the same lists: the tree
 * is drawn more often than these change. */
let libraryCounts:
  | (Pick<StoreInputs, "monitored" | "papers"> & {
      counts: ReadonlyMap<number, LibraryCount>;
    })
  | undefined;

/** All effectively monitored papers of a library, also those in no collection. */
function libraryAggregate(
  libraryID: number,
  { unavailable, papers, monitored, failed }: StoreInputs,
): StoreAggregate {
  if (unavailable) return { unavailable, unread: 0, monitored: 0, failed: 0 };
  if (
    libraryCounts?.monitored !== monitored ||
    libraryCounts?.papers !== papers
  ) {
    const counts = new Map<number, LibraryCount & { paths: Set<ObjectPath> }>();
    for (const item of monitored ?? []) {
      let count = counts.get(item.libraryID);
      if (!count)
        counts.set(
          item.libraryID,
          (count = { unread: 0, monitored: 0, paths: new Set() }),
        );
      count.monitored++;
      const path = trackerItemPath(item.libraryID, item.key);
      if (!path) continue;
      count.paths.add(path);
      count.unread += papers?.get(path)?.unreadCount ?? 0;
    }
    libraryCounts = { monitored, papers, counts };
  }
  const count = libraryCounts?.counts.get(libraryID);
  return {
    unavailable,
    unread: count?.unread ?? 0,
    monitored: count?.monitored ?? 0,
    failed: [...failed.values()].filter((id) => id === libraryID).length,
    ...checksOf([...checking.keys()].filter((path) => count?.paths.has(path))),
  };
}

/** What the row of these papers, out of those with the arrows, says of checks. */
const checksOf = (paths: readonly ObjectPath[]) => ({
  checking: paths.filter((path) => checking.get(path) === Infinity).length,
  turning: paths.length > 0,
});

/** Whether a rule monitors the collection or one above it. */
function covered(id: number, direct: ReadonlySet<number>): boolean {
  const seen = new Set<number>();
  let current: number | false = id;
  while (current && !seen.has(current)) {
    if (direct.has(current)) return true;
    seen.add(current);
    const collection = Zotero.Collections.get(current) as
      Zotero.Collection | false;
    current = collection && (collection.parentID as number | false);
  }
  return false;
}

/**
 * The effectively monitored papers that the library index puts in a collection:
 * monitored directly, or as a member of a monitored collection or of one of its
 * subcollections.
 */
function collectionAggregate(
  id: number,
  {
    collectionsUnavailable: unavailable,
    direct,
    members,
    papers,
    failed: failedChecks,
  }: StoreInputs,
): StoreAggregate {
  let unread = 0;
  let monitored = 0;
  let failed = 0;
  const checked: ObjectPath[] = [];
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
      if (failedChecks.has(path)) failed++;
      if (checking.has(path)) checked.push(path);
      // Inside a successful read, a paper without a record has none unread.
      unread += summary?.unreadCount ?? 0;
    }
  }
  return {
    unavailable,
    direct: direct.has(id),
    whole: covered(id, direct),
    unread,
    monitored,
    failed,
    ...checksOf(checked),
  };
}

/** When reading fails, no row is known. */
const UNREADABLE: StoreInputs = {
  unavailable: true,
  collectionsUnavailable: true,
  direct: new Set(),
  failed: new Map(),
};

function decorateVisibleRows(win: CollectionTreeWindow): void {
  const decoration = windowDecorations.get(win);
  if (!decoration) return;
  let inputs = UNREADABLE;
  try {
    inputs = storeInputs();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  for (const row of decoration.root.querySelectorAll<HTMLElement>(
    '[id^="collection-tree-row-"]',
  )) {
    try {
      decorateRow(win, row, inputs);
    } catch (error) {
      // The row keeps the icon of Zotero, and the others get theirs.
      Zotero.logError(error as Error);
      row.querySelectorAll(`[${BADGE_ATTRIBUTE}]`).forEach(removeBadge);
    }
  }
}

/** Called after the main window's native trees have loaded. */
export function registerCollectionTreeCitationBadgesForWindow(
  win: Window,
): void {
  if (!active || win.closed || windowDecorations.has(win)) return;
  const collectionWindow = win as CollectionTreeWindow;
  const tree = win.document.getElementById("collection-tree");
  if (!tree || !collectionWindow.ZoteroPane?.collectionsView) {
    throw new Error("The Zotero collection tree is not ready.");
  }
  // The box Zotero puts the tree in stays when the tree is made anew.
  const root = (win.document.getElementById("zotero-collections-tree") ??
    tree) as HTMLElement;

  // Zotero makes the icon anew with each row it draws. The marks are attributes
  // and so no news themselves.
  const observer = new win.MutationObserver(() =>
    decorateVisibleRows(collectionWindow),
  );
  // Known before the first change of the window, so that a start that fails
  // half-way leaves nothing.
  windowDecorations.set(win, { observer, root });
  try {
    installStyle(win.document);
    observer.observe(root, { childList: true, subtree: true });
    decorateVisibleRows(collectionWindow);
  } catch (error) {
    detachCollectionTreeCitationBadges(win);
    throw error;
  }
}

function detachCollectionTreeCitationBadges(win: Window): void {
  const decoration = windowDecorations.get(win);
  if (!decoration) return;
  windowDecorations.delete(win);
  decoration.observer.disconnect();
  win.document.getElementById(STYLE_ID)?.remove();
  win.document.querySelectorAll(`[${BADGE_ATTRIBUTE}]`).forEach(removeBadge);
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

/** Takes up a check that begins at once and lets go of one a moment after its
 * end, each paper for itself. Says whether a row may show another thing now. */
function followChecks(): boolean {
  const running = new Set<ObjectPath>();
  for (const { libraryID, key } of runningCitationChecks()) {
    const path = trackerItemPath(libraryID, key);
    if (path) running.add(path);
  }
  const now = Date.now();
  let changed = false;
  let next = Infinity;
  for (const path of running) {
    changed ||= checking.get(path) !== Infinity;
    checking.set(path, Infinity);
  }
  for (const [path, end] of checking) {
    if (running.has(path)) continue;
    const until = end === Infinity ? now + CHECKING_LINGER_MS : end;
    if (until <= now) {
      checking.delete(path);
      changed = true;
    } else {
      changed ||= end === Infinity;
      checking.set(path, until);
      next = Math.min(next, until);
    }
  }
  clearTimeout(checkingEnd);
  if (next < Infinity)
    checkingEnd = setTimeout(() => {
      if (followChecks()) refreshCollectionTreeCitationBadges();
    }, next - now);
  return changed;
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
  // A check that begins or fails writes nothing to the store.
  let shownFailures = failedCitationChecks();
  stopChecks = subscribeToCitationUiChanges(({ kind }) => {
    if (kind !== "check-status") return;
    const failures = failedCitationChecks();
    const changed = failures !== shownFailures;
    shownFailures = failures;
    if (followChecks() || changed) refreshCollectionTreeCitationBadges();
  });
  followChecks();

  refreshCollectionTreeCitationBadges();
}

export function disposeCollectionTreeCitationBadges(): void {
  active = false;
  stopAvailability?.();
  stopAvailability = undefined;
  stopChecks?.();
  stopChecks = undefined;
  clearTimeout(checkingEnd);
  checking.clear();
  summariesByPath = undefined;
  libraryCounts = undefined;
  for (const win of [...windowDecorations.keys()]) {
    try {
      detachCollectionTreeCitationBadges(win);
    } catch (error) {
      // The other windows get their icons back all the same.
      Zotero.logError(error as Error);
    }
  }
}
