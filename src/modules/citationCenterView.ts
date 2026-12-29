import type { FluentMessageId } from "../../typings/i10n";
import type { TagElementProps } from "zotero-plugin-toolkit";
import { htmlElement } from "./windowDom";
import type { OpenAlexCitingWork } from "./openalex";
import type { CitationTemporalStatus } from "./citationClassification";
import type { CitationLibraryStatus } from "./citationLibrary";
import {
  normalizeCitationDoi,
  normalizeOpenAlexWorkId,
  officialPage,
  openAlexPage,
} from "./citationIdentifiers";
import { citationLibraryPlace } from "./citationPresentation";
import { citationWorkActionButtons } from "./citationWorkActions";
import { markCitationRead, markCitationUnread } from "./citationState";
import {
  reportCitationWindowError,
  reportCitationWindowNotice,
} from "./citationWindowFeedback";
import { runAsyncUiAction } from "./asyncUiAction";
import { focusReader } from "./citationReadingPosition";
import { resultRow, rowMarkPress, type ResultRow } from "./resultRow";
import {
  registerUnreadView,
  trackerRuntimeEpoch,
  trackerStoreReread,
  trackerStoreWritable,
} from "./trackerStoreAccess";
import { publicationTicket, publishIf } from "../utils/publication";
import {
  zoteroNavigationMenuKind,
  type ZoteroNavigationDestination,
} from "./citationNavigation";
import { showItemInZotero } from "./zoteroItemNavigator";
import {
  CITATION_RESULT_FILTER_CHOICES,
  citationResultFilterLabel,
  citationResultListElements,
} from "./citationResultList";
import { createWindowDropdown, type WindowDropdown } from "./windowDropdown";
import { getString } from "../utils/locale";
import type { MapKind } from "./paperMapSession";
import { libraryTitleFor, titleText } from "./richTitle";
import { openNativePopupMenuAtAnchor } from "./nativePopupMenu";
import {
  CITATION_CENTER_MIN_WIDTH,
  CITATION_CENTER_SIDEBAR_MIN_WIDTH,
  CITATION_CENTER_SPLITTER_WIDTH,
  type CitationCenterSidebarFilter,
} from "./citationCenterModel";

export function citationCenterButton(
  text: string,
  onClick: (event: Event) => void,
  options: {
    id?: string;
    disabled?: boolean;
  } = {},
): TagElementProps {
  return {
    tag: "button",
    namespace: "html",
    attributes: {
      type: "button",
      ...(options.id ? { id: options.id } : {}),
    },
    properties: { textContent: text, disabled: options.disabled || false },
    listeners: [{ type: "click", listener: onClick }],
  };
}

/**
 * A card's state, from its `CitationView`:
 * the store decides unread, Mark as Unread is offered on every listed alert
 * that counts as read, and the listed versions of the same work are named.
 */
export interface StoreCitationCardState {
  ageLabel?: string;
  saved?: boolean;
  versionDois?: string[];
  versionInLibrary?: boolean;
  unread: boolean;
  canMarkUnread: boolean;
  /** The store path of the paper, for a reread after a click that changed
   * nothing. */
  paper: string;
  versions: { work: string; label: string }[];
}

/** What a card says of the read state of its work: the word and the button that
 * changes it. A read-only list has neither. */
export function citationCenterWorkRead(
  work: OpenAlexCitingWork,
  temporalStatus: CitationTemporalStatus,
  libraryID: number,
  seedOpenAlexId: string,
  itemKey?: string,
  store?: StoreCitationCardState,
): NonNullable<ResultRow["read"]> {
  const unread = temporalStatus === "new" || temporalStatus === "unread";
  const canMarkRead = Boolean(itemKey) && (store ? store.unread : unread);
  const canMarkUnread =
    Boolean(itemKey) && !canMarkRead && Boolean(store?.canMarkUnread);
  if (!canMarkRead && !canMarkUnread) return { unread };
  const press = (button: HTMLButtonElement) => {
    const document = button.ownerDocument;
    const run = () =>
      (canMarkRead ? markCitationRead : markCitationUnread)(
        seedOpenAlexId,
        work.id,
        { libraryID, key: itemKey! },
      );
    if (store) markStoreCard(button, store, run);
    else
      void runAsyncUiAction(run, (error) =>
        reportCitationWindowError(document, error),
      );
  };
  const label = getString(
    canMarkRead ? "action-mark-read" : "action-mark-unread",
  );
  const scope = getString(
    canMarkRead ? "action-mark-read-scope" : "action-mark-unread-scope",
  );
  return {
    unread,
    stateLabel: store?.ageLabel,
    mark: {
      label,
      attributes: {
        "data-citation-write": "true",
        "data-citation-read-action": canMarkRead ? "read" : "unread",
        title: scope,
        "aria-label": `${label}. ${scope}`,
      },
      press,
    },
  };
}

export function citationCenterWorkCard(
  work: OpenAlexCitingWork,
  temporalStatus: CitationTemporalStatus,
  libraryStatus: CitationLibraryStatus,
  libraryID: number,
  seedOpenAlexId: string,
  itemKey?: string,
  readOnly = false,
  store?: StoreCitationCardState,
): TagElementProps {
  // Your own copy's title wins: OpenAlex has already flattened whatever
  // markup the title had, and the library copy keeps it (user decision
  // 2026-09-24). It also ends a split where one paper read one way in the
  // sidebar and another in its card.
  const shownTitle = libraryTitleFor(libraryStatus.matches) || work.title || "";
  const doi = normalizeCitationDoi(work.doi);
  const primarySource = work.primary_location?.source?.display_name?.trim();
  const alternateSource = work.best_oa_location?.source?.display_name?.trim();
  const source =
    primarySource ||
    (alternateSource
      ? getString("citation-center-alternate-source", {
          args: { source: alternateSource },
        })
      : "");
  const place = citationLibraryPlace(libraryStatus);
  const former =
    store?.saved && !store.versionInLibrary && place.kind !== "local";
  return resultRow(
    {
      title: shownTitle,
      untitledId: shownTitle ? undefined : normalizeOpenAlexWorkId(work.id),
      citedBy: work.cited_by_count,
      authors: (work.authorships ?? []).flatMap(
        (entry) => entry.author?.display_name?.trim() || [],
      ),
      published: workPublishedLine({
        publicationDate: work.publication_date,
        venue: source,
      }),
      doi,
      notes: store?.versions.length
        ? [
            {
              tag: "div",
              namespace: "html",
              classList: ["cc-card-versions"],
              children: store.versions.map((version) => ({
                tag: "div",
                namespace: "html",
                attributes: { "data-citation-version-work": version.work },
                properties: { textContent: version.label },
              })),
            },
          ]
        : [],
      read: readOnly
        ? undefined
        : citationCenterWorkRead(
            work,
            temporalStatus,
            libraryID,
            seedOpenAlexId,
            itemKey,
            store,
          ),
      place: {
        ...place,
        ...(former
          ? {
              text: getString("citation-status-former"),
              title: getString("citation-status-former-title"),
              former: true,
            }
          : {}),
        actions: citationWorkActionButtons(work, libraryID, libraryStatus),
      },
      pages: {
        official: officialPage(work.primary_location?.landing_page_url, doi),
        openAlex: openAlexPage(work.id),
      },
    },
    {
      "data-citation-work-card": "true",
      "data-citation-parent": itemKey ? `${libraryID}:${itemKey}` : "",
    },
  );
}

/**
 * A mark. The control shows pending until the
 * runtime resolved, so the card changes only with the store's publication; a
 * rejection is reported and the control is offered again. A click that
 * changed nothing reads the card again. Once the list was painted anew with
 * other controls, by a selection, a filter, an index or a store opening, the
 * settlement of the old one concerns nothing that is shown (design P2).
 */
function markStoreCard(
  button: HTMLButtonElement,
  store: StoreCitationCardState,
  mark: () => Promise<boolean>,
): void {
  const document = button.ownerDocument;
  // A store that stopped taking writes keeps the control off (design item 5).
  const release = () => {
    button.disabled = !trackerStoreWritable();
    button.removeAttribute("aria-busy");
    focusReader(button);
  };
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  const ticket = publicationTicket(
    () => button.isConnected,
    // The row stays when its work is marked, with a new meaning of its button.
    () => rowMarkPress(button),
    () => document?.defaultView?.closed ?? true,
    trackerRuntimeEpoch,
  );
  void runAsyncUiAction(
    async () => {
      if (!(await mark()))
        publishIf(ticket, () => {
          release();
          trackerStoreReread([store.paper]);
        });
    },
    (error) => {
      if (
        !publishIf(ticket, () => {
          release();
          reportCitationWindowError(document, error);
        })
      )
        Zotero.logError(error as Error);
    },
  );
}

/** The "date · venue" line a local item yields: its date and the journal,
 * conference, proceedings or book it appeared in. */
export function itemPublishedLine(item: Zotero.Item): string {
  const field = (name: string) => {
    try {
      return String(item.getField(name) || "").trim();
    } catch {
      return "";
    }
  };
  const venue = [
    "publicationTitle",
    "conferenceName",
    "proceedingsTitle",
    "bookTitle",
    "publisher",
  ]
    .map(field)
    .find(Boolean);
  return [field("date"), venue].filter(Boolean).join(" · ");
}

/** The same line for a remote work. */
export function workPublishedLine(work: {
  publicationDate: string | null;
  venue: string | null;
}): string {
  return [work.publicationDate, work.venue].filter(Boolean).join(" · ");
}

/** The scrolling part of the Citation List: the citing works, with the line
 * that says how many of them are shown. */
export function citationCenterPaperDetail(
  loadMore = getString("result-load-more"),
): TagElementProps {
  return {
    tag: "div",
    namespace: "html",
    attributes: { id: "citation-center-paper-detail" },
    children: citationResultListElements("citation-paper-results", {
      loadMore,
    }),
  };
}

/** Navigates to the paper's location: directly for one destination, through
 * the anchored native chooser for several; a paper that is gone reports in
 * the footer of the pane `feedback` sits in. */
export function showPaperLocation(
  anchor: HTMLElement,
  destinations: readonly ZoteroNavigationDestination[],
  feedback: Element | null,
): void {
  const document = anchor.ownerDocument;
  if (!document) return;
  const target = { document, anchor: feedback };
  if (!destinations.length) {
    reportCitationWindowNotice(
      target,
      getString("citation-navigation-unavailable"),
    );
    return;
  }
  const navigate = (destination: ZoteroNavigationDestination) => {
    void showItemInZotero(destination)
      .then((shown) => {
        if (!shown)
          reportCitationWindowNotice(
            target,
            getString("citation-navigation-unavailable"),
          );
      })
      .catch((error) => reportCitationWindowError(target, error));
  };
  const kind = zoteroNavigationMenuKind(destinations);
  if (kind === "direct-library" || kind === "direct-collection") {
    navigate(destinations[0]);
    return;
  }
  openNativePopupMenuAtAnchor(document, anchor, [
    {
      label: getString(
        kind === "collections"
          ? "citation-action-show-in-collections-heading"
          : "citation-action-show-in-locations-heading",
      ),
    },
    ...destinations.map((destination) => ({
      label: destination.label,
      command: () => navigate(destination),
    })),
  ]);
}

/** The two list views the right pane hosts today. */
export type CitationCenterView = "citations" | "references";
/** The window's global view (doc/archive/MAP_MERGE_PLAN.md): the two lists and the
 * three graphs. */
export type CenterViewChoice =
  CitationCenterView | "citations-map" | "references-map" | "both-map";
/** What each view that is a graph shows around its core paper; a list view
 * shows no graph. */
const MAP_KINDS: Readonly<Record<CenterViewChoice, MapKind | undefined>> = {
  citations: undefined,
  "citations-map": "citing",
  references: undefined,
  "references-map": "references",
  "both-map": "both",
};

export function mapKind(choice: CenterViewChoice): MapKind | undefined {
  return MAP_KINDS[choice];
}

/** Whether a view of the window is a graph. */
export function isMapView(choice: CenterViewChoice): boolean {
  return mapKind(choice) !== undefined;
}

/** What a view shows: a list or a Map, and of which relation. */
export type CenterDisplay = "list" | "map";
export type CenterRelation = "citations" | "references" | "both";

export function centerDisplay(choice: CenterViewChoice): CenterDisplay {
  return isMapView(choice) ? "map" : "list";
}

export function centerRelation(choice: CenterViewChoice): CenterRelation {
  if (choice === "both-map") return "both";
  return choice.startsWith("references") ? "references" : "citations";
}

/** The view of a display and a relation. Both relations together are a Map
 * only: their list is that of the citations. */
export function centerView(
  display: CenterDisplay,
  relation: CenterRelation,
): CenterViewChoice {
  if (display === "map") return `${relation}-map`;
  return relation === "both" ? "citations" : relation;
}

/** The views that the menus of a paper offer. */
export const CENTER_VIEW_CHOICES: readonly CenterViewChoice[] = [
  "citations",
  "citations-map",
  "references",
  "references-map",
];

/** How a menu offers a view: these four, with a verb (user decision 2026-09-24). The Map of both relations is chosen
 * in the window. */
export function centerViewMenuLabel(choice: CenterViewChoice): string {
  return getString(
    choice === "citations"
      ? "menu-open-citations-view"
      : choice === "citations-map"
        ? "menu-open-citations-map"
        : choice === "references"
          ? "menu-open-references-view"
          : "menu-open-references-map",
  );
}

/** Whether opening a view needs the paper's own DOI: only a graph does. */
export function centerViewNeedsDoi(choice: CenterViewChoice): boolean {
  return isMapView(choice);
}

/** What the Maps remember of the works they show: every one around the paper,
 * or only those saved in a Zotero library. */
export type MapScope = "all" | "library";

export interface CitationCenterDetailToolbar {
  readonly element: HTMLElement;
  readonly filter: WindowDropdown;
  readonly year: WindowDropdown;
  readonly level: WindowDropdown;
  /** Opens the card of the open work. */
  readonly info: HTMLButtonElement;
  /** The main button: Refresh, or Continue after a read that stopped. */
  readonly refresh: HTMLButtonElement;
  /** Refresh beside Continue. */
  readonly again: HTMLButtonElement;
  /** Shows a view in the switches, and its filters. */
  setView(view: CenterViewChoice): void;
  /** Without the reader of relations there is the Citation List alone. */
  setOnlyList(): void;
  /** What the main button says. With `again` it goes on with a read that
   * stopped, and Refresh, which begins anew, stands beside it. */
  setRefreshLabel(text: string, again?: string): void;
  /** Turned off while its read runs, it keeps the focus that it has. */
  setRefreshEnabled(enabled: boolean): void;
  /** Names the open work to a screen reader. */
  setTitle(title: string): void;
}

/** The References View's filter choices as dropdown values; the pane's
 * filters are the part after the prefix. */
export const REFERENCE_FILTER_PREFIX = "ref-";
/** Unresolved entries have their own choice (user decision 2026-09-23, replacing
 * the footer's lasting count). */
export const REFERENCE_FILTER_CHOICES = [
  "all",
  "local",
  "absent",
  "unknown",
] as const;
export type ReferenceFilterChoice = (typeof REFERENCE_FILTER_CHOICES)[number];

/** What the Maps' one menu offers, as dropdown values, in the order of the
 * Citations List (user decision 2026-12-25). In Library and Not in Library are
 * named like the membership they show; the Maps remember All and In Library
 * (`MapScope`), and each Map keeps the other two for itself. */
export const MAP_FILTER_PREFIX = "map-";
export type MapFilter = "all" | "unread" | "local" | "absent";
export const MAP_FILTER_CHOICES: readonly MapFilter[] = [
  "all",
  // Unread Citations follows the List's choice (user decision 2026-09-24);
  // the controller hides it in the References Map.
  "unread",
  "local",
  "absent",
];

const MAP_FILTER_ALL = {
  citing: "result-filter-all-citations",
  references: "reference-center-filter-all-references",
  both: "map-filter-all-works",
} as const satisfies Record<MapKind, string>;
/** While not every list has been read to its end. */
const MAP_FILTER_LOADED = {
  citing: "map-filter-loaded-citations",
  references: "map-filter-loaded-references",
  both: "map-filter-loaded-works",
} as const satisfies Record<MapKind, string>;

export function mapFilterLabel(
  filter: MapFilter,
  kind: MapKind,
  partial = false,
): string {
  return getString(
    filter === "unread"
      ? "result-filter-new-citations"
      : filter !== "all"
        ? `reference-center-filter-${filter}`
        : (partial ? MAP_FILTER_LOADED : MAP_FILTER_ALL)[kind],
  );
}

/** The List's filter counts: the selected
 * paper's unread works, read from its cards (design package 3, T5). */
export const centerFilterUnreadView = registerUnreadView({
  id: "center-filter",
  fields: [
    {
      id: "unread-count",
      kind: "unread-work-count",
      inputs: ["citations", "library-index", "selection"],
    },
  ],
  filters: ["all", "new", "in-library", "not-in-library"],
});

export function referenceFilterLabel(filter: ReferenceFilterChoice): string {
  return getString(
    filter === "all"
      ? "reference-center-filter-all-references"
      : filter === "local"
        ? "reference-center-filter-local"
        : filter === "absent"
          ? "reference-center-filter-absent"
          : "reference-center-filter-unknown",
  );
}

/**
 * The toolbar, the first row of the content (doc/design/MAIN_WINDOW_DESIGN.md,
 * "The toolbar"): four groups that go on to the next line whole, displays,
 * relations, filters and actions. Built once per window from the live document,
 * because the dropdowns need the window's popupset; the controller keeps
 * values, counts and disabled states current.
 */
export function buildCitationCenterDetailToolbar(
  document: Document,
  actions: {
    setView(view: CenterViewChoice): void;
    /** A citations filter, or a references choice carrying the prefix. */
    setFilter(value: string): void;
    setYear(value: string): void;
    setLevel(value: string): void;
    refresh(): void;
    /** Reads anew instead of going on. */
    refreshAgain(): void;
  },
): CitationCenterDetailToolbar {
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    htmlElement(document, tag);
  const group = (name: string, label: FluentMessageId | "", className = "") => {
    const element = html("div");
    element.className = `cc-toolbar-group ${className}`.trim();
    element.dataset.toolbarGroup = name;
    if (label) {
      element.setAttribute("role", "group");
      element.setAttribute("aria-label", getString(label));
    }
    return element;
  };
  const sign = (name: string) => {
    const element = html("span");
    element.className = "cc-sign";
    element.dataset.sign = name;
    element.setAttribute("aria-hidden", "true");
    return element;
  };

  // The switches: the shown view is one entry of each.
  let view: CenterViewChoice = "citations";
  const entries: { button: HTMLButtonElement; target(): CenterViewChoice }[] =
    [];
  const entry = (
    name: "display" | "relation",
    value: CenterDisplay | CenterRelation,
    label: FluentMessageId,
    target: () => CenterViewChoice,
  ) => {
    const button = html("button");
    button.type = "button";
    button.setAttribute(`data-center-${name}`, value);
    const word = html("span");
    word.className = "cc-part";
    word.textContent = word.dataset.label = getString(label);
    if (name === "display") button.append(sign(`view-${value}`));
    button.append(word);
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") !== "true" && target() !== view)
        actions.setView(target());
    });
    entries.push({ button, target });
    return button;
  };
  const displays = group("displays", "center-display-label", "cc-switch");
  for (const display of ["list", "map"] as const)
    displays.append(
      entry("display", display, `center-display-${display}`, () =>
        centerView(display, centerRelation(view)),
      ),
    );
  const relations = group("relations", "center-relation-label", "cc-switch");
  for (const relation of ["citations", "references", "both"] as const)
    relations.append(
      entry("relation", relation, `center-relation-${relation}`, () =>
        centerView(centerDisplay(view), relation),
      ),
    );
  const both = entries.at(-1)!.button;
  // Why Both cannot be chosen in a list, on pointing, on focus and for a screen
  // reader, as with Data in the rail.
  const mapOnly = html("span");
  mapOnly.id = "citation-center-map-only";
  mapOnly.className = "cc-hint";
  mapOnly.textContent = getString("center-relation-map-only");
  relations.append(mapOnly);

  const filter = createWindowDropdown(document, {
    data: "data-center-filter",
    label: getString("center-filter-label"),
    choices: [
      ...CITATION_RESULT_FILTER_CHOICES.map((value) => ({
        value,
        label: citationResultFilterLabel(value),
      })),
      ...REFERENCE_FILTER_CHOICES.map((value) => ({
        value: `${REFERENCE_FILTER_PREFIX}${value}`,
        label: referenceFilterLabel(value),
      })),
      ...MAP_FILTER_CHOICES.map((value) => ({
        value: `${MAP_FILTER_PREFIX}${value}`,
        label: mapFilterLabel(value, "citing"),
      })),
    ],
    onCommand: (value) => actions.setFilter(value),
    // A narrowing choice shows as pressed (user decision 2026-09-24): a
    // filtered list is visible at the control, not only in its label.
    pressedWhen: (value) =>
      ![
        "all",
        `${REFERENCE_FILTER_PREFIX}all`,
        `${MAP_FILTER_PREFIX}all`,
      ].includes(value),
  });
  filter.disabled = true;
  const year = createWindowDropdown(document, {
    data: "data-map-year",
    label: getString("map-year-label"),
    choices: [
      { value: "all", label: getString("map-year-all") },
      ...([3, 5, 10] as const).map((count) => ({
        value: String(count),
        label: getString("map-year-recent", { args: { count } }),
      })),
    ],
    onCommand: actions.setYear,
  });
  const level = createWindowDropdown(document, {
    data: "data-map-level",
    label: getString("map-level-label"),
    choices: ([1, 2, 3] as const).map((count) => ({
      value: String(count),
      label: getString("map-level-value", { args: { count } }),
    })),
    onCommand: actions.setLevel,
    pressedWhen: (value) => value !== "1",
  });
  const filters = group("filters", "");
  filters.append(filter, year, level);

  const info = html("button");
  info.type = "button";
  info.id = "citation-center-paper-info-button";
  info.className = "cc-plain";
  info.disabled = true;
  const infoWord = html("span");
  infoWord.textContent = getString("center-paper-info");
  info.append(sign("info"), infoWord);
  const again = html("button");
  again.type = "button";
  again.id = "citation-center-refresh-again";
  again.hidden = true;
  const againWord = html("span");
  again.append(sign("refresh"), againWord);
  again.addEventListener("click", () => actions.refreshAgain());
  const refresh = html("button");
  refresh.type = "button";
  refresh.id = "citation-center-refresh-selected";
  refresh.setAttribute("data-center-refresh", "true");
  const refreshSign = sign("refresh");
  const refreshWord = html("span");
  refresh.append(refreshSign, refreshWord);
  refresh.addEventListener("click", () => {
    if (!refresh.hasAttribute("aria-disabled")) actions.refresh();
  });
  const trailing = group("actions", "");
  trailing.append(info, again, refresh);

  const element = html("div");
  element.className = "cc-detail-toolbar";
  element.setAttribute("role", "group");
  element.append(displays, relations, filters, trailing);

  // The word of Refresh beside Continue goes only where that saves a line, so that
  // Continue does not move what lies below the bar.
  const fit = () => {
    element.removeAttribute("data-narrow");
    if (again.hidden) return;
    const height = element.clientHeight;
    element.toggleAttribute("data-narrow", true);
    if (element.clientHeight >= height) element.removeAttribute("data-narrow");
  };
  // The filters change with the view and the size of the text, the pane with the
  // window. The bar itself is not observed, because `fit` changes it.
  const Resize = (
    document.defaultView as unknown as {
      ResizeObserver?: typeof ResizeObserver;
    }
  ).ResizeObserver;
  const sizes = Resize && new Resize(fit);
  sizes?.observe(filters);
  let pane: Element | null = null;

  // Refresh and a filter are turned off while what they started runs. Refresh
  // keeps the focus until it is moved. With a filter it would be lost; it comes
  // back with the control.
  let left: Element | undefined;
  element.addEventListener("focusin", () => (left = undefined));
  element.addEventListener("focusout", (event: FocusEvent) => {
    const control = event.target as HTMLButtonElement;
    if (control === refresh && refresh.hasAttribute("aria-disabled")) {
      // Also when the window goes to the back; the focus is then still here.
      if (document.activeElement !== refresh) {
        refresh.removeAttribute("aria-disabled");
        refresh.disabled = true;
      }
    } else if (!event.relatedTarget && control.disabled) left = control;
  });
  const Observer = (
    document.defaultView as unknown as {
      MutationObserver: typeof MutationObserver;
    }
  ).MutationObserver;
  new Observer(() => {
    const control = left as HTMLButtonElement | undefined;
    if (!control || control.disabled) return;
    left = undefined;
    const active = document.activeElement;
    if (
      document.hasFocus() &&
      (!active ||
        active === document.body ||
        active === document.documentElement)
    )
      control.focus({ preventScroll: true });
  }).observe(element, {
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });

  const toolbar: CitationCenterDetailToolbar = {
    element,
    filter,
    year,
    level,
    info,
    refresh,
    again,
    setView: (current) => {
      view = current;
      for (const { button, target } of entries)
        button.setAttribute("aria-pressed", String(target() === current));
      const map = isMapView(current);
      mapOnly.hidden = map;
      both.toggleAttribute("data-map-only", !map);
      if (map) {
        both.removeAttribute("aria-disabled");
        both.removeAttribute("aria-describedby");
      } else {
        both.setAttribute("aria-pressed", "false");
        both.setAttribute("aria-disabled", "true");
        both.setAttribute("aria-describedby", mapOnly.id);
      }
      year.hidden = !map;
      level.hidden = !map;
      for (const value of CITATION_RESULT_FILTER_CHOICES)
        filter.setOptionHidden(value, current !== "citations");
      for (const value of REFERENCE_FILTER_CHOICES)
        filter.setOptionHidden(
          `${REFERENCE_FILTER_PREFIX}${value}`,
          current !== "references",
        );
      for (const value of MAP_FILTER_CHOICES)
        filter.setOptionHidden(`${MAP_FILTER_PREFIX}${value}`, !map);
    },
    setOnlyList: () => {
      displays.hidden = true;
      relations.hidden = true;
    },
    setRefreshLabel: (text, other) => {
      if (element.parentElement && !pane) {
        pane = element.parentElement;
        sizes?.observe(pane);
      }
      if (
        refreshWord.textContent === text &&
        again.hidden === !other &&
        (!other || againWord.textContent === other)
      )
        return;
      refreshWord.textContent = text;
      refreshSign.dataset.sign = other ? "continue" : "refresh";
      if (other) {
        againWord.textContent = other;
        again.setAttribute("aria-label", other);
        again.title = other;
      }
      // Pressed, it begins the read that the main button then stands for.
      else if (document.activeElement === again)
        refresh.focus({ preventScroll: true });
      again.hidden = !other;
      fit();
    },
    setRefreshEnabled: (enabled) => {
      again.disabled = !enabled;
      const keeps = !enabled && document.activeElement === refresh;
      refresh.disabled = !enabled && !keeps;
      if (keeps) refresh.setAttribute("aria-disabled", "true");
      else refresh.removeAttribute("aria-disabled");
    },
    setTitle: (title) => {
      const label = title
        ? getString("center-toolbar-label-paper", {
            args: { title: titleText(title) },
          })
        : getString("center-toolbar-label");
      if (element.getAttribute("aria-label") !== label)
        element.setAttribute("aria-label", label);
    },
  };
  toolbar.setView("citations");
  toolbar.setRefreshLabel(getString("action-refresh-citations"));
  toolbar.setTitle("");
  return toolbar;
}

interface CitationCenterShellActions {
  setSidebarFilter(filter: CitationCenterSidebarFilter): void;
  refreshAll(): void;
}

export interface CitationCenterShellLabels {
  parts: string;
  all: string;
  unread: string;
  refreshAll: string;
  checking: string;
  resizeSidebar: string;
}

function defaultShellLabels(): CitationCenterShellLabels {
  return {
    parts: getString("center-list-parts"),
    all: getString("center-filter-all"),
    unread: getString("result-filter-new"),
    refreshAll: getString("citation-center-refresh-all"),
    checking: getString("citation-center-checking"),
    resizeSidebar: getString("citation-center-resize-sidebar"),
  };
}

export function citationCenterShell(
  sidebarWidth: number,
  actions: CitationCenterShellActions,
  labels: CitationCenterShellLabels = defaultShellLabels(),
): TagElementProps {
  return {
    tag: "div",
    namespace: "html",
    attributes: { id: "citation-center-layout" },
    // Only runtime-computed values stay inline; the static layout lives in
    // citationCenter.css.
    styles: {
      gridTemplateColumns: `${sidebarWidth}px ${CITATION_CENTER_SPLITTER_WIDTH}px minmax(0, 1fr)`,
      minWidth: `${CITATION_CENTER_MIN_WIDTH}px`,
    },
    children: [
      {
        tag: "div",
        namespace: "html",
        attributes: { id: "citation-center-projection-status", role: "status" },
      },
      {
        tag: "aside",
        namespace: "html",
        classList: ["cc-sidebar"],
        // Feedback about the paper list or its filter lands in this pane's
        // slot, under the header (citationWindowFeedback.ts).
        attributes: { "data-feedback-scope": "sidebar" },
        children: [
          {
            tag: "header",
            namespace: "html",
            classList: ["cc-sidebar-header"],
            children: [
              {
                tag: "div",
                namespace: "html",
                classList: ["cc-switch", "cc-sidebar-filters"],
                attributes: { role: "group", "aria-label": labels.parts },
                children: [
                  citationCenterButton(
                    labels.all,
                    () => actions.setSidebarFilter("monitored"),
                    { id: "citation-center-filter-all" },
                  ),
                  citationCenterButton(
                    labels.unread,
                    () => actions.setSidebarFilter("unread"),
                    { id: "citation-center-filter-unread" },
                  ),
                ],
              },
              // A sign and a word; a narrow head shows the sign alone, and
              // the frame has room for both words, so that it does not change
              // while a check runs.
              {
                tag: "button",
                namespace: "html",
                attributes: {
                  type: "button",
                  id: "citation-center-refresh-all",
                  "aria-label": labels.refreshAll,
                  title: labels.refreshAll,
                },
                children: [
                  {
                    tag: "span",
                    namespace: "html",
                    classList: ["cc-sign"],
                    attributes: { "data-sign": "refresh" },
                  },
                  {
                    tag: "span",
                    namespace: "html",
                    classList: ["cc-words"],
                    children: [labels.refreshAll, labels.checking].map(
                      (word, index) => ({
                        tag: "span",
                        namespace: "html",
                        attributes: {
                          "data-word": index ? "checking" : "check",
                        },
                        properties: { textContent: word },
                      }),
                    ),
                  },
                ],
                listeners: [
                  { type: "click", listener: () => actions.refreshAll() },
                ],
              },
            ],
          },
          {
            tag: "div",
            namespace: "html",
            attributes: { id: "citation-center-paper-list" },
          },
          // The controller mounts the pane footer (Refresh All progress,
          // the library index scan, list-level messages) here.
          {
            tag: "div",
            namespace: "html",
            attributes: { id: "citation-center-sidebar-footer" },
          },
        ],
      },
      {
        tag: "div",
        namespace: "html",
        attributes: {
          id: "citation-center-splitter",
          role: "separator",
          tabindex: "0",
          "aria-orientation": "vertical",
          "aria-label": labels.resizeSidebar,
          "aria-valuemin": String(CITATION_CENTER_SIDEBAR_MIN_WIDTH),
          "aria-valuemax": String(sidebarWidth),
          "aria-valuenow": String(sidebarWidth),
        },
        children: [
          {
            tag: "div",
            namespace: "html",
            attributes: { id: "citation-center-splitter-line" },
          },
        ],
      },
      {
        tag: "section",
        namespace: "html",
        classList: ["cc-detail-pane"],
        // The selected paper's transient information (refresh and restore
        // progress with their Cancel, load failures, read-only notices,
        // card-action outcomes) lands in the pane footer the controller
        // mounts below the scrolling detail.
        attributes: { "data-feedback-scope": "detail" },
        children: [
          // The toolbar (switches, filters, Paper Info, Refresh) the controller
          // builds from the live document; only the detail below scrolls.
          {
            tag: "div",
            namespace: "html",
            attributes: { id: "citation-center-detail-toolbar" },
          },
          {
            tag: "main",
            namespace: "html",
            attributes: { id: "citation-center-detail" },
          },
          {
            tag: "div",
            namespace: "html",
            attributes: { id: "citation-center-detail-footer" },
          },
        ],
      },
    ],
  };
}
