import type { TagElementProps } from "zotero-plugin-toolkit";
import { htmlElement } from "./windowDom";
import type { OpenAlexCitingWork } from "./openalex";
import type { CitationTemporalStatus } from "./citationClassification";
import type { CitationLibraryStatus } from "./citationLibrary";
import { normalizeCitationDoi } from "./citationIdentifiers";
import { citationStatusBadges } from "./citationPresentation";
import { citationWorkActionButtons } from "./citationWorkActions";
import {
  canUndoCitationRead,
  markCitationRead,
  markCitationUnread,
} from "./citationState";
import {
  reportCitationWindowError,
  reportCitationWindowNotice,
} from "./citationWindowFeedback";
import { runAsyncUiAction } from "./asyncUiAction";
import {
  CARD_ACTION_ATTRIBUTE,
  focusReader,
  type CardAction,
} from "./citationReadingPosition";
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
import { libraryTitleFor, titleText, RICH_TITLE_ATTRIBUTE } from "./richTitle";
import { openNativePopupMenuAtAnchor } from "./nativePopupMenu";
import {
  CITATION_CENTER_MIN_WIDTH,
  CITATION_CENTER_SPLITTER_WIDTH,
  type CitationCenterSidebarFilter,
} from "./citationCenterModel";

export function citationCenterButton(
  text: string,
  onClick: (event: Event) => void,
  options: {
    id?: string;
    quiet?: boolean;
    disabled?: boolean;
    write?: boolean;
    readAction?: "read" | "unread";
    cardAction?: CardAction;
    title?: string;
  } = {},
): TagElementProps {
  return {
    tag: "button",
    namespace: "html",
    ...(options.quiet ? { classList: ["cc-quiet"] } : {}),
    attributes: {
      type: "button",
      ...(options.id ? { id: options.id } : {}),
      ...(options.write ? { "data-citation-write": "true" } : {}),
      ...(options.readAction
        ? { "data-citation-read-action": options.readAction }
        : {}),
      ...(options.cardAction
        ? { [CARD_ACTION_ATTRIBUTE]: options.cardAction }
        : {}),
      ...(options.title
        ? { title: options.title, "aria-label": `${text}. ${options.title}` }
        : {}),
    },
    properties: { textContent: text, disabled: options.disabled || false },
    listeners: [{ type: "click", listener: onClick }],
  };
}

export function citationCenterSidebarPaperOpacity(
  unreadCount: number,
  selected: boolean,
): string {
  return selected || unreadCount > 0 ? "1" : ".68";
}

/**
 * A card's state under the tracker store switch, from its `CitationView`:
 * the store decides unread, Mark as Unread is offered on every listed alert
 * that counts as read, and the listed versions of the same work are named.
 */
export interface StoreCitationCardState {
  unread: boolean;
  canMarkUnread: boolean;
  /** The store path of the paper, for a reread after a click that changed
   * nothing. */
  paper: string;
  versions: { work: string; label: string }[];
}

export function citationCenterWorkCard(
  work: OpenAlexCitingWork,
  temporalStatus: CitationTemporalStatus,
  libraryStatus: CitationLibraryStatus,
  libraryID: number,
  seedOpenAlexId: string,
  itemKey?: string,
  retainedRead = false,
  readOnly = false,
  store?: StoreCitationCardState,
): TagElementProps {
  // Your own copy's title wins: OpenAlex has already flattened whatever
  // markup the title had, and the library copy keeps it (user decision
  // 2026-09-24). It also ends a split where one paper read one way in the
  // sidebar and another in its card.
  const shownTitle = libraryTitleFor(libraryStatus.matches) || work.title || "";
  const officialUrl = work.primary_location?.landing_page_url || work.doi;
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
  const canMarkRead =
    !readOnly &&
    Boolean(itemKey) &&
    (store
      ? store.unread
      : temporalStatus === "new" || temporalStatus === "unread");
  const canMarkUnread =
    !readOnly &&
    Boolean(itemKey) &&
    !canMarkRead &&
    (store
      ? store.canMarkUnread
      : retainedRead &&
        canUndoCitationRead(work.id, { libraryID, key: itemKey! }));
  return {
    tag: "article",
    namespace: "html",
    classList: ["cc-card"],
    attributes: {
      "data-citation-work-card": "true",
      "data-citation-parent": itemKey ? `${libraryID}:${itemKey}` : "",
      "data-citation-library-location-layout": "row",
      "data-citation-library-location-before-badge": "false",
    },
    children: [
      {
        tag: "h3",
        namespace: "html",
        // A title carries Zotero's own markup, so it is written twice:
        // its words here, and its markup for `renderTitlesIn` to render
        // once the card exists (user report 2026-09-24, on a sidebar row
        // that read `GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP`). Under the
        // tracker store switch a card without a title carries no markup, so
        // that rendering it cannot erase the "Untitled work" fallback.
        attributes:
          shownTitle || !store ? { [RICH_TITLE_ATTRIBUTE]: shownTitle } : {},
        properties: {
          textContent:
            titleText(shownTitle) || getString("result-untitled-work"),
        },
      },
      {
        tag: "div",
        namespace: "html",
        classList: ["cc-card-meta"],
        properties: {
          textContent: [
            work.publication_date || getString("result-unknown-date"),
            source,
          ]
            .filter(Boolean)
            .join(" · "),
        },
      },
      ...(doi
        ? [
            {
              tag: "div" as const,
              namespace: "html" as const,
              classList: ["cc-card-meta", "cc-card-doi"],
              properties: { textContent: `DOI: ${doi}` },
            },
          ]
        : []),
      ...(store?.versions.length
        ? [
            {
              tag: "div" as const,
              namespace: "html" as const,
              classList: ["cc-card-meta", "cc-card-versions"],
              children: store.versions.map((version) => ({
                tag: "div" as const,
                namespace: "html" as const,
                attributes: { "data-citation-version-work": version.work },
                properties: { textContent: version.label },
              })),
            },
          ]
        : []),
      {
        tag: "div",
        namespace: "html",
        classList: ["cc-card-status"],
        children: citationStatusBadges(temporalStatus, libraryStatus, {
          locationLayout: "row",
          locationBeforeLibraryBadge: false,
          showReadState: !readOnly,
        }),
      },
      {
        tag: "div",
        namespace: "html",
        classList: ["cc-card-actions"],
        children: [
          ...citationWorkActionButtons(work, libraryID, libraryStatus),
          ...(officialUrl
            ? [
                citationCenterButton(
                  getString("action-official-page"),
                  () => Zotero.launchURL(officialUrl),
                  { cardAction: "official-page" },
                ),
              ]
            : []),
          citationCenterButton("OpenAlex", () => Zotero.launchURL(work.id), {
            quiet: true,
            cardAction: "openalex",
          }),
          ...(canMarkRead || canMarkUnread
            ? [
                citationCenterButton(
                  getString(
                    canMarkRead ? "action-mark-read" : "action-mark-unread",
                  ),
                  (event) => {
                    const document = (event.currentTarget as Element)
                      .ownerDocument;
                    if (store) {
                      markStoreCard(
                        event.currentTarget as HTMLButtonElement,
                        store,
                        () =>
                          canMarkRead
                            ? markCitationRead(seedOpenAlexId, work.id, {
                                libraryID,
                                key: itemKey!,
                              })
                            : markCitationUnread(seedOpenAlexId, work.id, {
                                libraryID,
                                key: itemKey!,
                              }),
                      );
                      return;
                    }
                    void runAsyncUiAction(
                      () =>
                        canMarkRead
                          ? markCitationRead(seedOpenAlexId, work.id, {
                              libraryID,
                              key: itemKey!,
                            })
                          : markCitationUnread(seedOpenAlexId, work.id, {
                              libraryID,
                              key: itemKey!,
                            }),
                      (error) => reportCitationWindowError(document, error),
                    );
                  },
                  {
                    write: true,
                    readAction: canMarkRead ? "read" : "unread",
                    cardAction: "read",
                    title: getString(
                      canMarkRead
                        ? "action-mark-read-scope"
                        : "action-mark-unread-scope",
                    ),
                  },
                ),
              ]
            : []),
        ],
      },
    ],
  };
}

/**
 * A mark under the tracker store switch. The control shows pending until the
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

/**
 * What the paper block shows, identical in both views (user decision
 * 2026-09-23: the paper does not change with the view, so the block must not
 * either, and switching views cannot flicker): the title, the DOI and, for a
 * monitored paper only, its monitoring dates. An unmonitored paper keeps to
 * the core lines.
 */
export interface CitationCenterPaperBlock {
  title: string;
  /** "date · venue" as the cards show it; empty when neither is known. */
  published: string;
  doi: string;
  meta: string[];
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

export interface CitationCenterPaperDetailLabels {
  loadMore: string;
}

function defaultPaperDetailLabels(): CitationCenterPaperDetailLabels {
  return { loadMore: getString("result-load-more") };
}

/** The monitoring dates a monitored paper's block shows; nothing without a
 * recorded check. */
export function citationCenterPaperMeta(
  status: { initializedAt: string; lastCheckedAt: string } | undefined,
): string[] {
  if (!status?.initializedAt || !status.lastCheckedAt) return [];
  return [
    getString("result-baseline-established-at", {
      args: { time: new Date(status.initializedAt).toLocaleString() },
    }),
    getString("result-last-successful-check-at", {
      args: { time: new Date(status.lastCheckedAt).toLocaleString() },
    }),
  ];
}

/** The highlighted paper block, one markup for both views' scrollers. */
export function citationCenterPaperBlock(
  block: CitationCenterPaperBlock,
): TagElementProps {
  return {
    tag: "section",
    namespace: "html",
    classList: ["cc-detail-info"],
    attributes: { "data-citation-paper-info": "true" },
    children: [
      {
        tag: "div",
        namespace: "html",
        classList: ["cc-detail-heading"],
        children: [
          {
            tag: "div",
            namespace: "html",
            classList: ["cc-detail-title"],
            attributes: { [RICH_TITLE_ATTRIBUTE]: block.title },
            properties: { textContent: titleText(block.title) },
          },
          ...(block.published
            ? [
                {
                  tag: "div",
                  namespace: "html",
                  classList: ["cc-detail-sub"],
                  properties: { textContent: block.published },
                },
              ]
            : []),
          ...(block.doi
            ? [
                {
                  tag: "div",
                  namespace: "html",
                  classList: ["cc-detail-sub"],
                  properties: { textContent: `DOI: ${block.doi}` },
                },
              ]
            : []),
        ],
      },
      ...(block.meta.length
        ? [
            {
              tag: "div",
              namespace: "html",
              classList: ["cc-detail-meta"],
              children: block.meta.map((textContent) => ({
                tag: "span",
                namespace: "html",
                properties: { textContent },
              })),
            },
          ]
        : []),
    ],
  };
}

/** The scrolling part of the Citations View: the paper block, then the
 * citing list. The view-level actions live in the pane's fixed button row. */
export function citationCenterPaperDetail(
  block: CitationCenterPaperBlock,
  labels: CitationCenterPaperDetailLabels = defaultPaperDetailLabels(),
): TagElementProps {
  return {
    tag: "div",
    namespace: "html",
    attributes: { id: "citation-center-paper-detail" },
    children: [
      citationCenterPaperBlock(block),
      ...citationResultListElements("citation-paper-results", {
        loadMore: labels.loadMore,
      }),
    ],
  };
}

/** The button row's location action label: one destination navigates
 * directly, several open the native chooser. */
export function paperLocationLabel(
  destinations: readonly ZoteroNavigationDestination[],
): string {
  const kind = destinations.length
    ? zoteroNavigationMenuKind(destinations)
    : "direct-collection";
  return getString(
    kind === "direct-collection"
      ? "citation-action-show-in-collection"
      : kind === "collections"
        ? "citation-action-show-in-collections"
        : kind === "locations"
          ? "citation-action-show-in-locations"
          : "citation-action-show-in-library",
  );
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

/** The views that the menus of a paper offer. */
export const CENTER_VIEW_CHOICES: readonly CenterViewChoice[] = [
  "citations",
  "citations-map",
  "references",
  "references-map",
];

/** How a menu offers a view: these four, in the order of the View dropdown,
 * with a verb (user decision 2026-09-24). The Map of both relations is chosen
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

export function centerViewLabel(choice: CenterViewChoice): string {
  return getString(`center-view-${choice}`);
}

/** The View dropdown, first in the left pane's header row: the window's
 * highest-level state (user decision 2026-09-23). */
export function buildCenterViewDropdown(
  document: Document,
  onCommand: (choice: CenterViewChoice) => void,
): WindowDropdown {
  return createWindowDropdown(document, {
    data: "data-center-view",
    label: getString("center-view-label"),
    choices: ([...CENTER_VIEW_CHOICES, "both-map"] as const).map((value) => ({
      value,
      label: centerViewLabel(value),
    })),
    onCommand: (value) => onCommand(value as CenterViewChoice),
  });
}

/** What the Maps remember of the works they show: every one around the paper,
 * or only those saved in a Zotero library. */
export type MapScope = "all" | "library";

export interface CitationCenterDetailToolbar {
  readonly element: HTMLElement;
  readonly filter: WindowDropdown;
  readonly year: WindowDropdown;
  readonly level: WindowDropdown;
  /** The selected paper's Show in Collection / Library action. */
  readonly location: HTMLButtonElement;
  readonly refresh: HTMLButtonElement;
  /** Shows the view's filter choices. */
  setView(view: CenterViewChoice): void;
  /** Labels and enables the location action for these destinations. */
  setLocation(destinations: readonly ZoteroNavigationDestination[]): void;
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

export function mapFilterLabel(filter: MapFilter, kind: MapKind): string {
  return getString(
    filter === "unread"
      ? "result-filter-new-citations"
      : filter !== "all"
        ? `reference-center-filter-${filter}`
        : MAP_FILTER_ALL[kind],
  );
}

/** The List's filter counts under the tracker store switch: the selected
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
 * The right pane's fixed button row (doc/archive/CENTER_MERGE_PLAN.md, "Right
 * pane"): the View and Filter dropdowns, the Map button and the Refresh
 * button, each following the view. Built once per window from the live
 * document because the dropdowns need the window's popupset; the controller
 * keeps values, counts and disabled states current. The References View
 * choice stays hidden until that view is hosted in this window.
 */
export function buildCitationCenterDetailToolbar(
  document: Document,
  actions: {
    /** A citations filter, or a references choice carrying the prefix. */
    setFilter(value: string): void;
    setYear(value: string): void;
    setLevel(value: string): void;
    /** The selected paper's current locations, revalidated on click. */
    locationDestinations(): ZoteroNavigationDestination[];
    /** Where a location failure reports: the visible view's scroller. */
    feedbackAnchor(): Element | null;
    refresh(): void;
  },
): CitationCenterDetailToolbar {
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    htmlElement(document, tag);
  const element = html("div");
  element.className = "cc-detail-toolbar";
  // The View dropdown (the window's global view) is built by the controller
  // into this host, first in the row (user decision 2026-09-23, after the
  // Map merge: the view belongs with the pane it switches).
  const viewHost = html("div");
  viewHost.id = "citation-center-view-host";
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
  year.hidden = true;
  level.hidden = true;
  const setView = (current: CenterViewChoice) => {
    const map = isMapView(current);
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
  };
  setView("citations");
  // The paper's own location action sits between the view actions and
  // Refresh (user decision 2026-09-23), out of the scrolling paper block.
  const location = html("button");
  location.type = "button";
  location.setAttribute("data-center-location", "true");
  location.addEventListener("click", () =>
    showPaperLocation(
      location,
      actions.locationDestinations(),
      actions.feedbackAnchor(),
    ),
  );
  const setLocation = (
    destinations: readonly ZoteroNavigationDestination[],
  ) => {
    location.disabled = !destinations.length;
    location.textContent = paperLocationLabel(destinations);
  };
  setLocation([]);
  const refresh = html("button");
  refresh.type = "button";
  refresh.id = "citation-center-refresh-selected";
  refresh.setAttribute("data-center-refresh", "true");
  refresh.textContent = getString("action-refresh-citations");
  refresh.addEventListener("click", () => actions.refresh());
  element.append(viewHost, filter, year, level, location, refresh);
  return {
    element,
    filter,
    year,
    level,
    location,
    refresh,
    setView,
    setLocation,
  };
}

interface CitationCenterShellActions {
  setSidebarFilter(filter: CitationCenterSidebarFilter): void;
  refreshAll(): void;
  toggleSidebar(): void;
}

export interface CitationCenterShellLabels {
  recent: string;
  monitored: string;
  unread: string;
  refreshAll: string;
  resizeSidebar: string;
  cancel: string;
  collapseSidebar: string;
  expandSidebar: string;
}

function defaultShellLabels(): CitationCenterShellLabels {
  return {
    recent: getString("result-filter-recent"),
    monitored: getString("center-filter-monitored"),
    unread: getString("result-filter-new"),
    refreshAll: getString("citation-center-refresh-all"),
    resizeSidebar: getString("citation-center-resize-sidebar"),
    cancel: getString("action-cancel"),
    collapseSidebar: getString("window-collapse-sidebar"),
    expandSidebar: getString("window-expand-sidebar"),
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
                classList: ["cc-sidebar-filters"],
                children: [
                  // Recent (viewing history) first, per the 2026-09-23 decision.
                  citationCenterButton(
                    labels.recent,
                    () => actions.setSidebarFilter("recent"),
                    { id: "citation-center-filter-recent" },
                  ),
                  citationCenterButton(
                    labels.monitored,
                    () => actions.setSidebarFilter("monitored"),
                    { id: "citation-center-filter-all" },
                  ),
                  // Unread: monitored papers with unread citations (user
                  // decision 2026-09-23, restoring the pre-merge filter).
                  citationCenterButton(
                    labels.unread,
                    () => actions.setSidebarFilter("unread"),
                    { id: "citation-center-filter-unread" },
                  ),
                  citationCenterButton(
                    labels.refreshAll,
                    () => actions.refreshAll(),
                    {
                      id: "citation-center-refresh-all",
                      quiet: true,
                    },
                  ),
                ],
              },
              // The sidebar collapses to this toggle strip (2026-09-23). It
              // sits at the right end of the header row, where Reference
              // Center's navigator toggle also sits (user review); the
              // controller flips the label and the layout columns.
              {
                tag: "button",
                namespace: "html",
                classList: ["cc-pane-toggle"],
                attributes: {
                  type: "button",
                  id: "citation-center-sidebar-toggle",
                  "aria-expanded": "true",
                  "aria-label": labels.collapseSidebar,
                },
                properties: { textContent: "«" },
                listeners: [
                  { type: "click", listener: () => actions.toggleSidebar() },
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
          "aria-valuemin": "0",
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
          // The fixed button row (view, filter, Map, Refresh) the controller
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
