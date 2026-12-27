import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { citationResultFilterLabel } from "./citationResultList";
import { htmlElement, markUnreadAvailability } from "./windowDom";
import type { PaperMapSession, PaperMapState } from "./paperMapSession";
import type {
  MapExploration,
  MapLevel,
  MapSideState,
  MapYearRange,
} from "./mapExploration";
import {
  expansionParents,
  projectCitationGraph,
  type GraphDirection,
  type GraphNode,
  type GraphProjection,
  type GraphState,
} from "./citationGraph";
import {
  CitationGraphSvg,
  GraphRenderingLimit,
  graphCitationFraction,
  graphCitationRamp,
  graphCitationMaximum,
  graphCitationMiddle,
  type GraphCamera,
} from "./citationGraphSvg";
import {
  graphYear,
  mapLayoutChoice,
  type MapLayout,
} from "./citationGraphLayout";
import {
  CitationGraphFlow,
  MAP_LINES_CHOICES,
  type MapLines,
} from "./citationGraphFlow";
import { relationshipDoi, type RelationshipWork } from "./relationshipData";
import { indexedItem, type LocalCitationLibraryIndex } from "./citationLibrary";
import { zoteroNavigationDestinationsForItems } from "./citationNavigation";
import { openAlexErrorMessage } from "./openalex";
import type { PaneFooter } from "./paneFooter";
import type { FocusTarget } from "./passFocus";
import {
  MAP_FILTER_CHOICES,
  mapFilterLabel,
  type MapFilter,
  type MapScope,
} from "./citationCenterView";
import {
  createWindowDropdown,
  createWindowRadioMenu,
  type WindowDropdown,
  type WindowRadioMenu,
} from "./windowDropdown";
import { runAsyncUiAction } from "./asyncUiAction";
import { trackerPaperMonitored as isPaperEffectivelyMonitored } from "./trackerStoreAccess";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
} from "./citationState";
import { unreadCitationNodes } from "./mapNodeStates";
import {
  ensureTrackerLibraryIndex,
  registerUnreadView,
  subscribeTrackerAvailability,
  trackerMonitoringSnapshot,
  trackerCitations,
  trackerItemPath,
  trackerLibraryIndex,
  trackerProjectionAvailability,
  trackerStoreEnabled,
  trackerStoreSuspended,
  trackUnreadViewWork,
  unreadAvailability,
  unreadReadPublishable,
  unreadReadStamp,
  type UnreadReadStamp,
} from "./trackerStoreAccess";
import { renderTitle, titleText } from "./richTitle";
import {
  fillWorkCard,
  focusWorkCard,
  workCardElement,
  workCardFocus,
  workCardPlace,
  workCardParts,
  workCardRow,
  type WorkCardContent,
} from "./workCard";
import { publicationTicket, publishIf } from "../utils/publication";

/** What the host's toolbar shows for the shown graph. */
export interface MapToolbarState {
  /** The chosen entry, and how many works each entry has at the current Level
   * and Year, whatever is chosen: without the core paper, before the drawing
   * limit. A work that cannot be checked is neither in nor not in the library. */
  readonly filter: MapFilter;
  readonly counts: Record<MapFilter, number>;
  readonly refreshEnabled: boolean;
  /** A read stopped or failed: the main button carries the Unresolved colour. */
  readonly attention: boolean;
  /** What stopped can go on: Continue is the main button. */
  readonly canContinue: boolean;
  /** Not every list has been read to its end, so All means what is loaded. */
  readonly partial: boolean;
  readonly year: MapYearRange;
  readonly level: MapLevel;
  readonly completeLevel: number;
  readonly pending: number;
  readonly failed: number;
  readonly loadedCount: number;
  readonly visibleCount: number;
  readonly yearHiddenCount: number;
  /** False while the unread highlights are not authoritative: under the
   * tracker store switch, until the cards of the monitored papers in view
   * have been read (design item 2 of stage 1, package 3). */
  readonly unreadReady: boolean;
  /** True when, of the reads that keep `unreadReady` false, one failed (it
   * is retried) or the store's projection is suspended: the unread state is
   * unavailable rather than still arriving. */
  readonly unreadFailed: boolean;
  /** True while the highlights and count are the values a write made
   * behind, kept until their read replaces them: shown, not acted on. */
  readonly unreadUpdating: boolean;
}

/** Whether the rings of the Map carry their years. */
export type MapYears = "show" | "hide";
export const mapYearsChoice = (value: string): MapYears =>
  value === "hide" ? "hide" : "show";

/** The Citations Map's unread count and highlights under the tracker store
 * switch, read from the cards of the papers in view (design package 3, T5). */
export const mapUnreadView = registerUnreadView({
  id: "map",
  fields: [
    {
      id: "unread-count",
      kind: "unread-work-count",
      inputs: ["citations", "library-index", "selection"],
    },
    {
      id: "unread-nodes",
      kind: "unread-works",
      inputs: ["citations", "library-index", "selection"],
    },
  ],
  // Read when asked for: this module can load before the Center's view.
  get filters() {
    return [...MAP_FILTER_CHOICES];
  },
});

/** After a failed card read the map shows the unread state as unavailable,
 * then reads again after this pause, so a lasting failure is not retried on
 * every frame. */
const FAILED_CARD_READ_RETRY_MS = 2000;

/** Whether a work has unread citations could not be read. */
const unreadUnavailable = () =>
  getString("map-unread-unavailable", {
    args: { label: citationResultFilterLabel("new") },
  });

/** What the pane needs from the Citations & References Center window that
 * hosts it as a Map view (doc/archive/MAP_MERGE_PLAN.md). */
export interface MapPaneHost {
  readonly window: Window;
  readonly closed: boolean;
  /** Embedded panes can remain mounted while another view is showing. */
  showing?(): boolean;
  /** The current library index, for locations and monitored papers. */
  readonly index?: LocalCitationLibraryIndex;
  /** The index that says which works are in the library: the current one, or
   * the last one while a new scan runs. */
  readonly membershipIndex?: LocalCitationLibraryIndex;
  scheduleRender(): void;
  report(error: unknown): void;
  /** The card's Star: the node joins the list and is selected; the
   * view stays, so the graph redraws around it. */
  setCurrentPaper(node: {
    id: string;
    title?: string | null;
    doi?: string | null;
  }): void;
  exploration(): MapExploration | undefined;
  /** Remembers In Library or All for all Maps. */
  setScope(scope: MapScope): void;
  /** Changes how the lines of the Maps show their direction. */
  setLines(lines: MapLines): void;
  /** Changes how the Maps arrange their works. */
  setLayout(layout: MapLayout): void;
  /** Shows or hides the years on the rings of the Maps. */
  setYears(years: MapYears): void;
  toolbar(state: MapToolbarState): void;
  /** Where a location failure reports: the pane's surface. */
  feedbackAnchor(): Element | null;
  /** The corner button: the region alone fills the window, or the layout
   * returns; the host tells the pane the state through `setFullscreen`. */
  toggleFullscreen(): void;
  /** The title of the open work, which is the star, with its markup. */
  starTitle(): string;
  /** The lines that say since when the open work is monitored and when it was
   * last checked. */
  monitoringDates(): readonly string[];
  /** How the card adds a work to a library, where that is possible; the star
   * is the open work, which can be an item under another DOI. */
  adding(work: RelationshipWork, star: boolean): WorkCardContent["add"];
  /** The card of a work has opened: another open card closes. */
  cardOpened(): void;
  /** The shown graph has been drawn, or is no longer there. */
  drawn(): void;
}

type MapLinesEntry = MapLines[keyof MapLines] | "arrows";

type MapSymbol = "fit" | "maximize" | "minimize";
/** A sign of the controls over the Map. */
const mapSign = (name: string): string =>
  `chrome://${config.addonRef}/content/icons/map-${name}.svg`;

interface MapView {
  readonly renderer: CitationGraphSvg;
  /** Last visible size used by this renderer's camera, never a hidden zero. */
  surfaceSize?: { width: number; height: number };
  selected?: string;
  /** Whether the selected node's popup card is open. Closing the card
   * keeps the selection and its upstream/downstream colouring (user
   * decision 2026-09-24): the card covers the very relations it explains. */
  cardOpen?: boolean;
  /** Unread or Not in Library, chosen in this Map over what both remember. */
  narrowing?: Exclude<MapFilter, "all" | "local">;
  /** In a Map of both relations: one of the two lists was not complete. */
  incomplete?: boolean;
  /** The first read has ended: from then on Free keeps every place. */
  settled: boolean;
  /** The layout and scope the renderer's camera belongs to, and the cameras of
   * the others that have shown works. */
  cameraKey: string;
  readonly cameras: Map<string, GraphCamera>;
  /** The camera still has to be fitted, once works are shown. */
  unfitted: boolean;
  /** The camera was fitted to places that were not final. Unless the
   * reader moves it, it is fitted once more when they are, and when the read
   * stops before that. */
  provisional: boolean;
  /** The graph that the camera was last fitted to. */
  fitted?: PaperMapState["graph"];
  renderingError?: "limit" | "error";
  /** Only graph/index/filter/mark changes require rebuilding the SVG. */
  drawing?: {
    graph: NonNullable<PaperMapState["graph"]>;
    index: LocalCitationLibraryIndex | undefined;
    filter: MapFilter;
    layout: MapLayout;
    settling: boolean;
    monitored: Set<string>;
    unread: Set<string>;
    unknown: Set<string>;
    scope: GraphProjection;
    visible: GraphProjection;
    displayScope: GraphProjection;
    overview: ReturnType<typeof mapDrawingOverview>;
    parents: Map<string, string>;
    explorationKey: string;
    limited: boolean;
    overviewFocus?: string;
  };
}

/** What the last render drew, as the card of a work describes it. */
interface ShownGraph {
  readonly session: PaperMapSession;
  readonly state: PaperMapState;
  readonly scope: GraphProjection;
  readonly inLevel: (node: GraphNode) => boolean;
  readonly inScope: (node: GraphNode) => boolean;
  readonly visible: GraphProjection;
  readonly drawn: GraphProjection;
  readonly view: MapView;
  readonly root: string;
  readonly parents: ReadonlyMap<string, string>;
}

/** Recent-year projections expire when the local calendar year changes. */
export function mapExplorationDrawingKey(
  exploration: Pick<MapExploration, "level" | "year" | "subCores"> | undefined,
  currentYear: number,
): string {
  if (!exploration) return "1:all:";
  const key = `${exploration.level}:${exploration.year}:${[...exploration.subCores].join(",")}`;
  return exploration.year === "all" ? key : `${key}:${currentYear}`;
}

function sameMarks(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

/** The accepted lists of a Map of both relations, without the star; one that was
 * never read is absent. */
interface MapSideLists {
  readonly references?: ReadonlySet<string>;
  readonly citing?: ReadonlySet<string>;
}
const MAP_SIDES = ["references", "citing"] as const;
const MAP_SIDE_NAMES = {
  references: "map-references",
  citing: "map-citing",
} as const;

/** What stands beside the number of a list that is not complete. After a
 * Refresh that has not brought the new list yet, the number is the earlier one. */
function mapSideStateText(
  state: Exclude<MapSideState, "complete">,
  previous: boolean,
): string {
  return getString(
    previous &&
      (state === "loading" || state === "paused" || state === "failed")
      ? `map-side-previous-${state}`
      : `map-side-${state}`,
  );
}

/** How many of its works a list has that was not read to its end: of how many,
 * or that OpenAlex has not said it. */
function mapReadCount(count: number, total: number | undefined): string {
  return total !== undefined && total > count
    ? getString("map-side-loaded", { args: { count, total } })
    : getString("map-side-loaded-unknown", { args: { count } });
}

function mapSideLists(graph: GraphState, root: string): MapSideLists {
  const list = (key: string) => {
    const found = graph.neighborhoods.find((n) => n.key === key);
    return found && new Set(found.ids.filter((id) => id !== root));
  };
  return { references: list("base"), citing: list(`expand:${root}:citing`) };
}

/** Its relation to the star; the star itself has none. */
function mapRelation(
  lists: MapSideLists,
  id: string,
): "references" | "citing" | "both" | undefined {
  if (!lists.references?.has(id))
    return lists.citing?.has(id) ? "citing" : undefined;
  return lists.citing?.has(id) ? "both" : "references";
}

function mapRelationLabel(lists: MapSideLists | undefined, id: string): string {
  const relation = lists && mapRelation(lists, id);
  return relation ? getString(`map-relation-${relation}`) : "";
}

/** The order of Tab: the star, what it cites, the works in both lists, then
 * those that only cite it. */
function mapSideOrder(lists: MapSideLists, nodes: readonly GraphNode[]) {
  const rank = ({ id }: GraphNode) =>
    [undefined, "references", "both", "citing"].indexOf(mapRelation(lists, id));
  return [...nodes].sort((a, b) => rank(a) - rank(b));
}

/** Bounded drawing only: the session keeps every accepted fact. The works that
 * the reader chose come first, then those that most of the works already taken
 * have a line to, so that what many of them share stays in the picture. In a
 * Map of both relations each side has half of the places beside the star, and
 * those that the other does not need; a work in both takes one of the
 * references. */
export function mapDrawingOverview(
  visible: GraphProjection,
  {
    root,
    selected,
    focused,
    subCores = [],
    parents = new Map(),
    sides,
  }: {
    root: string;
    selected?: string;
    /** The work with the keyboard's focus. */
    focused?: string;
    /** In the order of choice. */
    subCores?: Iterable<string>;
    parents?: ReadonlyMap<string, string>;
    sides?: MapSideLists;
  },
): { visible: GraphProjection; limited: boolean } {
  if (visible.nodes.length <= 200 && visible.edges.length <= 2000)
    return { visible, limited: false };
  const nodes = new Map(visible.nodes.map((node) => [node.id, node]));
  const adjacent = new Map(
    visible.nodes.map((node) => [node.id, new Set<string>()]),
  );
  for (const { citing, referenced } of visible.edges) {
    adjacent.get(citing)!.add(referenced);
    adjacent.get(referenced)!.add(citing);
  }
  const sideOf = (id: string): GraphDirection | undefined => {
    const relation = sides && mapRelation(sides, id);
    return relation === "both" ? "references" : relation;
  };
  const places = { references: 0, citing: 0 };
  for (const id of nodes.keys()) {
    const side = sideOf(id);
    if (side) places[side]++;
  }
  places.references = Math.min(
    places.references,
    Math.max(100, 199 - places.citing),
  );
  places.citing = Math.min(places.citing, 199 - places.references);
  const full = (id: string): boolean => {
    const side = sideOf(id);
    return side !== undefined && !places[side];
  };
  const taken = new Set<string>();
  /** For each work, how many of the works taken it has a line to. */
  const links = new Map<string, number>();
  const take = (id: string): void => {
    if (taken.size === 200 || taken.has(id) || !nodes.has(id) || full(id))
      return;
    taken.add(id);
    const side = sideOf(id);
    if (side) places[side]--;
    for (const other of adjacent.get(id)!)
      links.set(other, (links.get(other) ?? 0) + 1);
  };
  /** Takes the best work left of a group; false when none is left. */
  const takeNext = (group: Set<string>): boolean => {
    let best: GraphNode | undefined;
    for (const id of group) {
      const node = nodes.get(id)!;
      if (taken.has(id) || full(id)) group.delete(id);
      else if (
        !best ||
        ((links.get(id) ?? 0) - (links.get(best.id) ?? 0) ||
          (node.metadata?.citedByCount ?? -1) -
            (best.metadata?.citedByCount ?? -1) ||
          best.id.localeCompare(id)) > 0
      )
        best = node;
    }
    if (best) take(best.id);
    return Boolean(best);
  };
  take(root);
  const chosen = [selected ?? "", ...[...subCores].reverse()].filter((id) =>
    nodes.has(id),
  );
  chosen.forEach(take);
  if (focused) take(focused);
  for (const id of chosen) {
    const way: string[] = [];
    for (let next = parents.get(id); next; next = parents.get(next))
      if (nodes.has(next) && !taken.has(next)) way.push(next);
    if (way.length <= 200 - taken.size) way.forEach(take);
  }
  let around = [...new Set(chosen)].map((id) => new Set(adjacent.get(id)));
  while (taken.size < 200 && around.length) around = around.filter(takeNext);
  for (const group of [
    visible.nodes.filter((node) => node.depth <= 1),
    visible.nodes.filter((node) => node.depth > 1),
  ]) {
    const left = new Set(group.map((node) => node.id));
    while (taken.size < 200 && takeNext(left));
  }
  let edges = visible.edges.filter(
    (edge) => taken.has(edge.citing) && taken.has(edge.referenced),
  );
  if (edges.length > 2000) {
    const isParent = (parent: string, id: string) =>
      nodes.get(id)!.depth === 1 ? parent === root : parents.get(id) === parent;
    const cores = new Set(subCores);
    const rank = ({ citing, referenced }: (typeof edges)[number]) =>
      sides && (citing === root || referenced === root)
        ? -1
        : citing === selected || referenced === selected
          ? 0
          : isParent(citing, referenced) || isParent(referenced, citing)
            ? 1
            : cores.has(citing) || cores.has(referenced)
              ? 2
              : 3;
    edges = edges
      .map((edge) => ({ edge, rank: rank(edge) }))
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.edge.citing.localeCompare(b.edge.citing) ||
          a.edge.referenced.localeCompare(b.edge.referenced),
      )
      .slice(0, 2000)
      .map(({ edge }) => edge);
  }
  return {
    visible: {
      ...visible,
      nodes: visible.nodes.filter((node) => taken.has(node.id)),
      edges,
    },
    limited: true,
  };
}

/**
 * The Map view (doc/archive/MAP_MERGE_PLAN.md): the pane is the graph's frame alone
 * (user decision 2026-09-24, retiring the scrolling stream), and clicking a
 * node opens a **popup card** over the graph behind a scrim, closed by its
 * ✕, by Escape or by a click anywhere outside it. Nothing else is drawn
 * over the graph (user decision 2026-09-24, withdrawing the strip's key
 * and summary the same day): lasting conditions — an interrupted root
 * read, stopped branches — live in the pane's footer. It
 * renders one session (a paper and a direction) at a time and keeps a
 * renderer, selection and filter per session; the host owns the sessions,
 * the toolbar and the footer.
 */
export class MapPane {
  readonly surface: HTMLElement;
  /** The popup card over the graph and the scrim that closes it. */
  private readonly card: HTMLElement;
  /** The colour bar: what the nodes' colour and size both mean, a count about
   * its middle and the top of this graph's own scale, which it names. */
  private readonly scale: HTMLElement;
  private readonly scaleMiddle: HTMLElement;
  private readonly scaleMaximum: HTMLElement;
  /** The two lights around a work, each named while a drawn work has it. */
  private readonly marks: Record<"unread" | "local", HTMLElement>;
  private readonly scrim: HTMLElement;
  private readonly graph: HTMLElement;
  /** The light along the edges of the shown graph, and the line that says
   * which way it travels. */
  private readonly flow: CitationGraphFlow;
  private readonly flowNote: HTMLElement;
  /** How the Maps show the direction of a citation: travelling light in one
   * of two looks, or arrows, and the colour of either. */
  private readonly linesMenu: WindowRadioMenu;
  private lines: MapLines = {
    motion: "static",
    style: "comet",
    color: "aurora",
  };
  /** Whether the rings of the Maps carry their years. */
  private readonly yearsMenu: WindowRadioMenu;
  private years: MapYears = "show";
  /** Orbits (the year rings) or Clusters (Free), in every Map. */
  private readonly layoutMenu: WindowDropdown;
  private readonly fullscreenButton: HTMLButtonElement;
  /** In full view the title of the star, which the hidden list names else. */
  private readonly starName: HTMLElement;
  private readonly views = new Map<PaperMapSession, MapView>();
  private observer?: ResizeObserver;
  private yearTimer?: number;
  private calendarYear = new Date().getFullYear();
  private disposed = false;
  private session?: PaperMapSession;
  private scope: MapScope = "all";
  private layout: MapLayout = "rings";
  private pendingReveal?: string;
  private shownNotices = new Set<string>();
  /** The node the open card describes, so a render only moves focus when
   * the card actually opens or closes. */
  private openCardFor?: string;
  private openCardSession?: PaperMapSession;
  private shownGraph?: ShownGraph;
  /**
   * Under the tracker store switch: the unread works of each monitored paper
   * in view, from its cards, read when a render needs them. An entry without
   * `unread` is a read still running, one the store could not answer yet
   * (`pending`, read again with its next publication), or one that failed
   * (`failed`, read again after a pause). A publication that names the paper
   * drops its entry, and showing another graph drops them all, so a read they
   * overtook is dropped and read again.
   */
  private readonly storeCards = new Map<
    string,
    {
      read: number;
      stamp: UnreadReadStamp;
      unread?: Set<string>;
      failed?: boolean;
      pending?: boolean;
    }
  >();
  /** The unread works a write made behind, kept, marked as updating, while
   * the read that replaces them runs (design R1, R2). */
  private readonly retainedCards = new Map<
    string,
    { stamp: UnreadReadStamp; unread: Set<string> }
  >();
  private storeReads = 0;
  /** The graph whose unread works were once all read, and the papers in it
   * that have been read. A paper that comes later takes no mark from the
   * others: while it is first read the graph is updating, and after that
   * failed only the state of its own work is unknown. */
  private completeMarks?: {
    scope: GraphProjection;
    read: Set<string>;
    failed: Set<string>;
  };
  private readonly storeRetryTimers = new Set<number>();
  private unsubscribeStore?: () => void;
  private unreadMarker?: HTMLElement;
  /** Only in a Map of both relations: what stands left of the star and what
   * right of it, in the colours of the lines. */
  private readonly headings: HTMLElement;
  /** The controls, the title of the star and the captions. */
  private readonly top: HTMLElement;
  /** Told to a screen reader only. */
  private readonly spoken: HTMLElement;

  constructor(
    private readonly host: MapPaneHost,
    private readonly container: HTMLElement,
    private readonly footer: PaneFooter,
  ) {
    // The frame: a bounded rectangle the graph is free inside, and the
    // whole pane (user decision 2026-09-24). The wheel zooms everywhere in
    // it; nothing scrolls.
    this.surface = this.element("section");
    this.surface.className = "map-surface";
    this.graph = this.element("div");
    this.graph.className = "map-graph";
    // The controls over the Map: the menus of the layout, lines and years, each
    // with its sign and word, then the graph's camera action and fullscreen, as
    // signs with accessible labels.
    const corner = this.element("div");
    corner.className = "map-corner";
    this.layoutMenu = createWindowDropdown(this.host.window.document, {
      data: "data-map-layout",
      label: getString("map-layout-label"),
      choices: (["rings", "free"] as const).map((value) => ({
        value,
        label: getString(`map-layout-${value}`),
        attributes: {
          class: "menuitem-iconic",
          image: mapSign(value),
          tooltiptext: getString(`map-layout-${value}-note`),
        },
      })),
      onCommand: (value) => this.host.setLayout(mapLayoutChoice(value)),
    });
    const entry = (value: MapLinesEntry) => ({
      value,
      label: getString(`map-lines-${value}`),
    });
    this.linesMenu = createWindowRadioMenu(this.host.window.document, {
      data: "data-map-lines-choice",
      label: getString("map-lines-label"),
      image: mapSign("lines"),
      groups: [
        {
          name: "motion",
          heading: getString("map-lines-motion"),
          choices: MAP_LINES_CHOICES.motion.map(entry),
        },
        {
          name: "style",
          heading: getString("map-lines-style"),
          choices: [...MAP_LINES_CHOICES.style, "arrows" as const].map(entry),
        },
        {
          name: "color",
          heading: getString("map-lines-color"),
          choices: MAP_LINES_CHOICES.color.map(entry),
        },
      ],
      entryName: (heading, name) =>
        getString("map-lines-entry", { args: { heading, entry: name } }),
      onCommand: (part, value) => {
        // Arrows is all that Static has: choosing it changes nothing.
        if (!this.disposed && !this.host.closed && value !== "arrows")
          this.host.setLines({ ...this.lines, [part]: value });
      },
    });
    this.yearsMenu = createWindowRadioMenu(this.host.window.document, {
      data: "data-map-years-choice",
      label: getString("map-years-label"),
      image: mapSign("years"),
      groups: [
        {
          name: "years",
          heading: getString("map-years-heading"),
          choices: (["show", "hide"] as const).map((value) => ({
            value,
            label: getString(`map-years-${value}`),
          })),
        },
      ],
      entryName: (heading, name) =>
        getString("map-lines-entry", { args: { heading, entry: name } }),
      onCommand: (_group, value) => this.host.setYears(mapYearsChoice(value)),
    });
    // Fit to View (user decision 2026-09-24: the one camera action — the
    // whole graph centred in the frame at a fitting size, the view a graph
    // opens with) and Expand Graph / Restore Layout, with accessible labels.
    corner.append(
      this.layoutMenu,
      this.linesMenu,
      this.yearsMenu,
      this.symbol("fit", "map-fit", "data-map-fit", () => this.fit()),
    );
    this.fullscreenButton = this.symbol(
      "maximize",
      "map-fullscreen",
      "data-map-fullscreen",
      () => this.host.toggleFullscreen(),
    );
    corner.append(this.fullscreenButton);
    this.starName = this.element("div");
    this.starName.className = "map-star-title";
    this.starName.tabIndex = 0;
    this.starName.hidden = true;
    const bar = this.element("div");
    bar.className = "map-bar";
    // The place of the controls has what lies directly below their glass.
    const place = this.element("div");
    place.className = "map-corner-place";
    place.append(corner);
    bar.append(this.starName, place);
    this.headings = this.element("div");
    this.headings.className = "map-sides";
    this.headings.hidden = true;
    for (const side of MAP_SIDES) {
      const heading = this.element("div");
      heading.dataset.mapSide = side;
      heading.append(
        this.element("strong"),
        this.element("span", getString(`map-side-${side}-note`)),
      );
      this.headings.append(heading);
    }
    // What lies over the top of the Map stands in one column, so that nothing
    // there can cover the next, however many lines it takes.
    this.top = this.element("div");
    this.top.className = "map-top";
    this.top.append(bar, this.headings);
    this.spoken = this.element("div");
    this.spoken.className = "map-spoken";
    this.spoken.setAttribute("role", "status");
    // The scrim: the popup's outside. A click on it closes the card and
    // goes no further (user decision 2026-09-24) — it must not select
    // another node, clear the selection or pan.
    this.scrim = this.element("div");
    this.scrim.className = "map-scrim";
    this.scrim.dataset.mapScrim = "true";
    this.scrim.hidden = true;
    this.scrim.addEventListener("click", (event) => {
      event.stopPropagation();
      this.closeCard();
    });
    this.card = workCardElement(this.host.window.document);
    this.card.classList.add("map-popup");
    this.card.dataset.mapCard = "node";
    // The colour bar (user request 2026-09-24): the citation scale the
    // node tint and the node size share, in the frame's bottom-left.
    this.scale = this.element("div");
    this.scale.className = "map-scale";
    this.scale.dataset.mapScale = "true";
    this.scale.hidden = true;
    const track = this.element("div");
    track.className = "map-scale-track";
    const ramp = this.element("div");
    ramp.className = "map-scale-bar";
    ramp.setAttribute("aria-hidden", "true");
    // The bar is the scale the nodes sample, so it is built by sampling it:
    // the bodies start above the ramp's own black (`CITATION_SCALE_FLOOR`),
    // and a bar built from the raw stops would show a black no body can take
    // and misplace every colour after it.
    ramp.style.backgroundImage = `linear-gradient(to right, ${graphCitationRamp().join(", ")})`;
    this.scaleMiddle = this.element("span");
    this.scaleMiddle.dataset.mapScaleMiddle = "true";
    this.scaleMaximum = this.element("span");
    this.scaleMaximum.dataset.mapScaleMax = "true";
    track.append(
      ramp,
      this.element("span", getString("map-scale-none")),
      this.scaleMiddle,
      this.scaleMaximum,
    );
    this.scale.append(
      this.element("span", getString("map-scale-cited-by")),
      track,
    );
    const mark = (kind: "unread" | "local", label: string) => {
      const entry = this.element("span");
      entry.dataset.mapMark = kind;
      entry.hidden = true;
      const sign = this.element("i");
      sign.setAttribute("aria-hidden", "true");
      entry.append(sign, this.element("span", label));
      return entry;
    };
    this.marks = {
      unread: mark("unread", getString("result-filter-new")),
      local: mark("local", getString("reference-center-filter-local")),
    };
    const marks = this.element("div");
    marks.className = "map-marks";
    marks.append(this.marks.unread, this.marks.local);
    this.flowNote = this.element("div", getString("map-lines-note"));
    this.flowNote.className = "map-flow-note";
    this.flowNote.hidden = true;
    this.flow = new CitationGraphFlow(this.host.window, () => {
      this.flowNote.hidden = !this.flow.directing;
      this.describeLines();
    });
    // What explains the drawing, one below the other, at the leading end above
    // the room that every footer of one row fits in.
    const legend = this.element("div");
    legend.className = "map-legend";
    legend.append(this.flowNote, marks, this.scale);
    this.surface.append(
      this.graph,
      this.spoken,
      this.top,
      legend,
      this.scrim,
      workCardPlace(this.card),
    );
    container.append(this.surface);
    container.addEventListener("keydown", this.keyDown);
    // The region follows the left pane and the window; the shown graph
    // keeps its centre and scale (doc/archive/MAP_REGION_PLAN.md).
    const Observer = (
      this.host.window as unknown as { ResizeObserver?: typeof ResizeObserver }
    ).ResizeObserver;
    if (Observer) {
      this.observer = new Observer(() => {
        this.reconcileSurfaceSize();
      });
      this.observer.observe(this.surface);
    }
    if (trackerStoreEnabled()) {
      // A write or a publication makes reads of an older generation behind:
      // they are dropped and read again (design R2); their values stay,
      // marked as updating, until a later read replaces them. A change of the
      // inputs that say which papers are in view and monitored repaints as
      // well.
      const inputs = () =>
        `${trackerLibraryIndex().kind} ${trackerProjectionAvailability()} ${trackerMonitoringSnapshot().pending}`;
      let shown = inputs();
      this.unsubscribeStore = subscribeTrackerAvailability(() => {
        const now = inputs();
        let changed = now !== shown;
        shown = now;
        for (const [path, entry] of this.storeCards)
          if (entry.pending || !unreadReadPublishable(entry.stamp)) {
            this.storeCards.delete(path);
            changed = true;
            if (
              entry.unread &&
              !this.retainedCards.has(path) &&
              unreadAvailability(entry.stamp) === "updating"
            )
              this.retainedCards.set(path, {
                stamp: entry.stamp,
                unread: entry.unread,
              });
          }
        for (const [path, entry] of this.retainedCards)
          if (unreadAvailability(entry.stamp) !== "updating") {
            this.retainedCards.delete(path);
            changed = true;
          }
        if (changed && !this.disposed && !this.host.closed)
          this.host.scheduleRender();
      });
    }
  }

  /** Show and observer notifications reconcile one view against its own size. */
  private reconcileSurfaceSize(): void {
    if (this.disposed || this.host.closed) return;
    const next = {
      width: this.surface.clientWidth,
      height: this.surface.clientHeight,
    };
    const view = this.session && this.views.get(this.session);
    if (
      !view ||
      this.host.showing?.() === false ||
      next.width <= 0 ||
      next.height <= 0
    )
      return;
    const previous = view.surfaceSize ?? { width: 0, height: 0 };
    if (previous.width === next.width && previous.height === next.height)
      return;
    view.renderer.resized(previous, next);
    view.surfaceSize = next;
  }

  private readonly keyDown = (rawEvent: Event): void => {
    const event = rawEvent as KeyboardEvent;
    if (
      this.disposed ||
      this.host.closed ||
      event.key !== "Escape" ||
      !this.session
    )
      return;
    if (!this.views.get(this.session)?.cardOpen) return;
    // The card consumes Escape before the owner's fullscreen listener.
    event.preventDefault();
    this.closeCard();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.syncYearTimer(false);
    this.release(() => this.unsubscribeStore?.());
    this.unsubscribeStore = undefined;
    this.storeCards.clear();
    this.retainedCards.clear();
    for (const timer of this.storeRetryTimers)
      this.release(() => this.host.window.clearTimeout(timer));
    this.storeRetryTimers.clear();
    this.release(() => this.flow.dispose());
    this.release(() => this.observer?.disconnect());
    this.observer = undefined;
    this.release(() =>
      this.container.removeEventListener("keydown", this.keyDown),
    );
    for (const view of this.views.values())
      this.release(() => view.renderer.dispose());
    this.views.clear();
    this.session = undefined;
    this.pendingReveal = undefined;
    this.release(() => this.reset());
  }

  private release(action: () => void): void {
    try {
      action();
    } catch (error) {
      try {
        Zotero.logError(error as Error);
      } catch {
        /* Continue releasing. */
      }
    }
  }

  private syncYearTimer(active: boolean): void {
    if (!active) {
      if (this.yearTimer !== undefined)
        this.host.window.clearTimeout(this.yearTimer);
      this.yearTimer = undefined;
      return;
    }
    if (this.yearTimer !== undefined) return;
    const now = new Date();
    const nextYear = new Date(now.getFullYear() + 1, 0, 1).getTime();
    // Re-arm daily because a single timeout cannot span an entire year.
    this.yearTimer = this.host.window.setTimeout(
      () => {
        this.yearTimer = undefined;
        if (
          this.disposed ||
          this.host.closed ||
          this.host.showing?.() === false
        )
          return;
        const year = new Date().getFullYear();
        if (year !== this.calendarYear) {
          this.calendarYear = year;
          this.host.scheduleRender();
        }
        this.syncYearTimer(
          Boolean(this.session && this.host.exploration()?.year !== "all"),
        );
      },
      Math.min(86_400_000, Math.max(1, nextYear - now.getTime())),
    );
  }

  /** Reflect in-window expansion with the host's outward/inward arrows. */
  setFullscreen(on: boolean): void {
    this.fullscreenButton.replaceChildren(
      this.icon(on ? "minimize" : "maximize"),
    );
    const label = getString(on ? "map-exit-fullscreen" : "map-fullscreen");
    this.fullscreenButton.setAttribute("aria-label", label);
    this.fullscreenButton.title = label;
    this.fullscreenButton.setAttribute("aria-pressed", String(on));
    this.starName.hidden = !on;
    this.nameStar();
    // Continue goes to the foot, or back to the toolbar.
    if (this.session) this.host.scheduleRender();
  }

  private nameStar(): void {
    const title = this.host.starTitle();
    if (this.starName.hidden || this.starName.dataset.title === title) return;
    this.starName.dataset.title = title;
    const text = this.element("span");
    renderTitle(text, title);
    this.starName.replaceChildren(text);
  }

  /** Whether the popup card is open (its Escape closes the card first). */
  hasOpenCard(): boolean {
    return Boolean(this.session && this.views.get(this.session)?.cardOpen);
  }

  /** The ✕, the scrim and Escape all end here: the card closes, the node
   * stays selected and its colouring stays on the graph. */
  closeCard(): void {
    const view = this.session && this.views.get(this.session);
    if (!view?.cardOpen) return;
    view.cardOpen = false;
    this.pendingReveal = undefined;
    this.host.scheduleRender();
  }

  private hideCard(): void {
    this.card.hidden = true;
    this.scrim.hidden = true;
    this.card.replaceChildren();
    this.openCardFor = undefined;
    this.openCardSession = undefined;
  }

  private icon(kind: MapSymbol): HTMLSpanElement {
    const frame = this.element("span");
    frame.className = "map-corner-icon";
    frame.setAttribute("aria-hidden", "true");
    const image = this.element("img");
    image.src = mapSign(kind);
    image.alt = "";
    frame.append(image);
    return frame;
  }

  private symbol(
    kind: MapSymbol,
    label: "map-fit" | "map-fullscreen",
    data: string,
    action: () => void,
  ): HTMLButtonElement {
    const button = this.element("button");
    button.append(this.icon(kind));
    button.type = "button";
    button.setAttribute(data, "true");
    button.setAttribute("aria-label", getString(label));
    button.title = getString(label);
    button.addEventListener("click", () => {
      if (!this.disposed && !this.host.closed) action();
    });
    return button;
  }

  /** Shows a session's graph, creating its renderer on first use; the
   * previously shown renderer keeps its layout but drops its drawing. */
  show(session: PaperMapSession, reveal?: string): void {
    if (this.disposed || this.host.closed) return;
    if (this.session && this.session !== session) {
      const previous = this.views.get(this.session);
      previous?.renderer.suspend();
      if (previous) previous.drawing = undefined;
      // Reads started for the previous graph are overtaken by the
      // navigation: their results are dropped, and this graph reads anew.
      this.storeCards.clear();
      this.retainedCards.clear();
    }
    this.session = session;
    this.pendingReveal = reveal;
    const view = this.viewFor(session);
    this.graph.replaceChildren(view.renderer.svg, this.flow.canvas);
    this.flow.show(view.renderer);
    this.reconcileSurfaceSize();
    this.host.scheduleRender();
  }

  setLines(lines: MapLines): void {
    this.lines = lines;
    const { motion, style, color } = lines;
    const still = motion === "static";
    this.linesMenu.setChosen("motion", motion);
    this.linesMenu.setChosen("style", still ? "arrows" : style);
    this.linesMenu.setChosen("color", color);
    for (const value of MAP_LINES_CHOICES.style)
      this.linesMenu.setOptionDisabled("style", value, still);
    this.linesMenu.setOptionDisabled("style", "arrows", !still);
    this.surface.dataset.mapColor = color;
    this.flow.setChoice(lines);
  }

  /** The button of the lines names the present choice, and how to read it: the
   * way the light travels, or why arrows are drawn in its place. */
  private describeLines(): void {
    const { motion, style, color } = this.lines;
    const name = (value: MapLinesEntry) => getString(`map-lines-${value}`);
    const state = getString("map-lines-state", {
      args: {
        motion: name(motion),
        style: name(motion === "static" ? "arrows" : style),
        color: name(color),
      },
    });
    const { still } = this.flow;
    this.linesMenu.setAttribute("aria-label", state);
    this.linesMenu.title =
      motion === "static"
        ? state
        : `${state}\n${getString(still ? `map-lines-still-${still}` : "map-lines-note")}`;
  }

  /** Arranges the Maps by year or by the relations alone. */
  setLayout(layout: MapLayout): void {
    this.layoutMenu.value = layout;
    this.layoutMenu.title = getString(`map-layout-${layout}-note`);
    if (this.layout === layout) return;
    this.layout = layout;
    this.describeYears();
    if (this.session) this.host.scheduleRender();
  }

  /** Shows or hides the years on the rings. The style sheet does it, so that
   * the drawing stands and a new one follows from its first moment. */
  setYears(years: MapYears): void {
    this.years = years;
    this.surface.dataset.mapYears = years;
    this.yearsMenu.setChosen("years", years);
    this.describeYears();
  }

  private describeYears(): void {
    const state = getString("map-years-state", {
      args: { state: getString(`map-years-${this.years}`) },
    });
    const rings = this.layout === "rings";
    if (rings) this.yearsMenu.removeAttribute("disabled");
    else this.yearsMenu.setAttribute("disabled", "true");
    this.yearsMenu.setAttribute("aria-label", state);
    this.yearsMenu.title = rings ? state : getString("map-years-rings-only");
  }

  /** A hidden Map retains its drawing, but needs no calendar wake-up and no
   * animation frame. */
  hide(): void {
    this.flow.hide();
    this.syncYearTimer(false);
  }

  /** The layout and selection the capacity budget accounts for. */
  retainedView(session: PaperMapSession): unknown {
    const view = this.views.get(session);
    return view
      ? {
          layout: view.renderer.retainedView(),
          cameras: [...view.cameras],
          selected: view.selected,
          narrowing: view.narrowing,
        }
      : undefined;
  }

  /** Releases a disposed or evicted session's drawing and positions. */
  forget(session: PaperMapSession): void {
    this.views.get(session)?.renderer.dispose();
    this.views.delete(session);
    if (this.session === session) {
      this.session = undefined;
      this.syncYearTimer(false);
      this.flow.release();
      this.graph.replaceChildren();
      this.scale.hidden = true;
      this.headings.hidden = true;
      this.hideCard();
    }
  }

  /** Nothing to show: no paper, or one without a usable identity. */
  reset(): void {
    if (this.session) {
      const view = this.views.get(this.session);
      view?.renderer.suspend();
      if (view) view.drawing = undefined;
    }
    this.storeCards.clear();
    this.retainedCards.clear();
    this.session = undefined;
    this.syncYearTimer(false);
    this.pendingReveal = undefined;
    this.flow.release();
    this.graph.replaceChildren();
    this.scale.hidden = true;
    this.headings.hidden = true;
    this.hideCard();
    this.footer.setProgress(null);
    this.footer.setStatus("render-error", null);
    this.footer.setStatus("map-level", null);
    this.spoken.textContent = "";
    this.footer.setStatus("map-scope", null);
    for (const text of this.shownNotices)
      this.footer.announce(`notice:${text}`, null);
    this.shownNotices.clear();
  }

  /** The one choice of the shown works. Unread and Not in Library stay with
   * this Map; All and In Library are remembered for every Map. */
  setFilter(filter: MapFilter): void {
    const view = this.session && this.views.get(this.session);
    if (!view) return;
    this.pendingReveal = undefined;
    view.narrowing =
      filter === "unread" || filter === "absent" ? filter : undefined;
    if (!view.narrowing)
      this.host.setScope(filter === "local" ? "library" : "all");
    this.host.scheduleRender();
  }

  private chosen(view: MapView): MapFilter {
    return view.narrowing ?? (this.scope === "library" ? "local" : "all");
  }

  /** Shows every work, or only those saved in a library. Nothing is read or
   * laid out anew; every work keeps its place. */
  setScope(scope: MapScope): void {
    if (this.scope === scope) return;
    this.scope = scope;
    if (this.session) this.host.scheduleRender();
  }

  fit(): void {
    const view = this.session && this.views.get(this.session);
    if (view) this.fitView(view);
  }

  private fitView(view: MapView): void {
    const shown = view.drawing?.overview.visible.nodes;
    view.renderer.fit(
      this.chosen(view) === "local" && shown
        ? new Set(shown.map((node) => node.id))
        : undefined,
      // The room of the style sheet, which grows with the type.
      parseFloat(
        this.host.window.getComputedStyle(this.surface)?.scrollPaddingBottom ??
          "",
      ) || 0,
    );
    view.provisional = Boolean(view.drawing?.settling);
    view.fitted = view.drawing?.graph;
  }

  /** Unread and Not in Library narrow the view of All and share its camera. */
  private cameraKey(view?: MapView): string {
    const library = view
      ? this.chosen(view) === "local"
      : this.scope === "library";
    return `${this.layout}:${library ? "library" : "all"}`;
  }

  /** Each scope has its own camera in each layout: a switch exchanges them, and
   * one without a camera is fitted as soon as it shows a work beside the core
   * paper. A fit waits until the reader lets go. */
  private syncCamera(view: MapView): void {
    const key = this.cameraKey(view);
    const provisional = () => view.provisional && !view.renderer.readerView;
    if (view.cameraKey !== key) {
      if (!view.unfitted && !provisional())
        view.cameras.set(view.cameraKey, view.renderer.camera);
      const camera = view.cameras.get(key);
      view.cameraKey = key;
      view.unfitted = !camera;
      view.provisional = false;
      if (camera) view.renderer.camera = camera;
    }
    if (view.renderer.dragging) return;
    if (provisional() && !view.drawing!.settling) view.unfitted = true;
    if (view.unfitted && view.drawing!.overview.visible.nodes.length > 1) {
      this.fitView(view);
      view.unfitted = false;
    }
  }

  private viewFor(session: PaperMapSession): MapView {
    let view = this.views.get(session);
    if (view) return view;
    const renderer = new CitationGraphSvg(
      this.host.window.document,
      (id, card) => {
        if (this.host.closed || this.session !== session) return;
        const current = this.views.get(session);
        if (!current) return;
        current.selected = id || undefined;
        // A click reads the graph — it selects the node and colours its
        // relations, with nothing drawn over them; the card is the
        // right-click's (user decision 2026-09-24). A click on the empty
        // canvas clears the selection.
        current.cardOpen = Boolean(id) && Boolean(card);
        this.pendingReveal = undefined;
        this.host.scheduleRender();
      },
      () => {
        // A fit that waited for the drop. After a switch that is not drawn
        // yet, its drawing does this.
        const current = this.views.get(session);
        if (
          this.session === session &&
          current?.drawing &&
          current.cameraKey === this.cameraKey(current)
        )
          this.syncCamera(current);
      },
    );
    view = {
      renderer,
      settled: false,
      cameraKey: this.cameraKey(),
      cameras: new Map(),
      unfitted: true,
      provisional: false,
    };
    this.views.set(session, view);
    return view;
  }

  private element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    return htmlElement(this.host.window.document, tag, text);
  }

  private button(label: string, action: () => unknown): HTMLButtonElement {
    const button = this.element("button", label);
    button.type = "button";
    button.addEventListener("click", () => {
      void runAsyncUiAction(
        async () => {
          if (!this.disposed && !this.host.closed) await action();
        },
        (error) => this.host.report(error),
      );
    });
    return button;
  }

  private doi(node: GraphNode): string {
    try {
      return relationshipDoi(node.metadata?.doi || "");
    } catch {
      return "";
    }
  }

  private localItems(node: GraphNode): Zotero.Item[] {
    const doi = this.doi(node);
    if (!doi) return [];
    return (this.host.index?.get(doi) ?? []).flatMap((match) => {
      const item = indexedItem(match);
      if (!item) return [];
      try {
        return relationshipDoi(String(item.getField("DOI"))) === doi
          ? [item]
          : [];
      } catch {
        return [];
      }
    });
  }

  /** The two states the graph draws beyond membership: monitored papers
   * (their local copies are effectively monitored) and, through the map's
   * own edges, their unread citations. */
  private nodeStates(scope: GraphProjection | undefined): {
    monitored: Set<string>;
    unread: Set<string>;
    /** False while a monitored paper's cards are still being read. */
    ready: boolean;
    /** A read that keeps `ready` false failed, or the store is suspended. */
    failed: boolean;
    /** Of the values shown, some are kept from before a write, until their
     * read replaces them. */
    updating: boolean;
    /** Works whose own unread citations could not be read, while those of all
     * others are known. */
    unknown: Set<string>;
  } {
    const unknown = new Set<string>();
    const monitored = new Set<string>();
    const unreadByMonitored = new Map<string, Set<string>>();
    if (!scope)
      return {
        monitored,
        unread: new Set(),
        ready: true,
        failed: false,
        updating: false,
        unknown,
      };
    const store = trackerStoreEnabled();
    // Without a ready projection the map cannot tell monitored papers, so
    // it cannot confirm that none of them has unread citations.
    const projection = trackerMonitoringSnapshot().pending
      ? "unavailable"
      : store
        ? trackerProjectionAvailability()
        : "current";
    if (projection === "unavailable")
      return {
        monitored,
        unread: new Set(),
        ready: false,
        failed: trackerStoreSuspended(),
        updating: false,
        unknown,
      };
    // Which nodes are local papers comes from the Center's library index.
    // While its scan runs or after it failed, that membership is not known,
    // so no unread state can be confirmed. The stamps of the card reads
    // carry its generation: they are taken anew after a scan (design R1),
    // not after a change of single items.
    if (store && !this.host.index)
      return {
        monitored,
        unread: new Set(),
        ready: false,
        failed: false,
        updating: false,
        unknown,
      };
    const complete =
      this.completeMarks?.scope === scope ? this.completeMarks : undefined;
    const paths = new Set<string>();
    let ready = true;
    let failed = false;
    let updating = projection === "updating";
    let index: ReturnType<typeof getCitationStateItemIndex> | undefined;
    for (const node of scope.nodes) {
      const items = this.localItems(node).filter(
        (item) => isPaperEffectivelyMonitored(item) === true,
      );
      if (!items.length) continue;
      monitored.add(node.id);
      const unread = new Set<string>();
      for (const item of items) {
        if (store) {
          const path = trackerItemPath(item.libraryID, item.key) ?? "";
          paths.add(path);
          const works = this.storeUnread(item);
          if (typeof works === "string") {
            if (complete && !complete.read.has(path)) {
              // It stays unknown while the failed read is taken again.
              if (works === "failed") complete.failed.add(path);
              if (complete.failed.has(path)) unknown.add(node.id);
              else updating = true;
              continue;
            }
            if (works === "failed") failed = true;
            ready = false;
            continue;
          }
          complete?.read.add(path);
          complete?.failed.delete(path);
          if (works.updating) updating = true;
          for (const id of works.unread) unread.add(id);
          continue;
        }
        index ??= getCitationStateItemIndex();
        for (const id of index.get(
          citationStateItemIdentity(item.libraryID, item.key),
        )?.snapshot.unreadWorkIds ?? [])
          unread.add(id.toUpperCase());
      }
      if (unread.size) unreadByMonitored.set(node.id, unread);
    }
    if (store) {
      // What was read of papers that have left the graph goes with them.
      for (const known of [
        this.storeCards,
        this.retainedCards,
        complete?.read,
        complete?.failed,
      ])
        for (const path of known?.keys() ?? [])
          if (!paths.has(path)) known!.delete(path);
      if (!complete && ready && !updating)
        this.completeMarks = { scope, read: paths, failed: new Set() };
    }
    return {
      monitored,
      // Only a complete set of current reads may highlight, or the values a
      // write made behind, marked as updating (design R1).
      unread: ready
        ? unreadCitationNodes(scope.edges, unreadByMonitored)
        : new Set(),
      ready,
      failed,
      updating: ready && updating,
      unknown,
    };
  }

  /**
   * While the unread state of the shown graph is not current, the map says so
   * with one visible marker; the graph itself stays (design R1). Without the
   * tracker store switch that is while the monitored set is pending.
   */
  private paintUnreadAvailability(
    availability: "current" | "updating" | "unavailable",
  ): void {
    if (this.disposed) return;
    this.unreadMarker = markUnreadAvailability(
      this.container,
      availability,
      this.unreadMarker,
      () => {
        const marker = this.element("span");
        marker.className = "map-unread-unavailable";
        this.top.append(marker);
        return marker;
      },
    );
  }

  /**
   * The unread works of a monitored paper from the store's cards; "pending"
   * while they are being read (then the read starts, and its arrival
   * repaints), "failed" after a read failed: that repaints at once, to show
   * the unread state as unavailable, and reads again after a pause. While
   * a read runs after a write, the works read before it are given, marked as
   * updating.
   */
  private storeUnread(
    item: Zotero.Item,
  ): { unread: Set<string>; updating: boolean } | "pending" | "failed" {
    const path = trackerItemPath(item.libraryID, item.key);
    if (!path) return "failed";
    const known = this.storeCards.get(path);
    if (known) {
      // The map declares the library index: a read counts while the index
      // it was taken under is built (design R1).
      const availability = known.unread
        ? unreadAvailability(known.stamp)
        : "unavailable";
      if (availability !== "unavailable")
        return {
          unread: known.unread!,
          updating: availability === "updating",
        };
      return this.retainedUnread(path) ?? (known.failed ? "failed" : "pending");
    }
    ensureTrackerLibraryIndex();
    const read = ++this.storeReads;
    const stamp = unreadReadStamp({ index: true });
    this.storeCards.set(path, { read, stamp });
    // The read's own entry stands for its request and for the graph shown.
    const ticket = publicationTicket(
      () => this.storeCards.get(path)?.read,
      () => unreadReadPublishable(stamp),
      // A window is closed before it is unloaded, which disposes the pane.
      () => this.disposed || this.host.closed || this.host.window.closed,
    );
    const reread = () => {
      this.storeCards.delete(path);
      this.host.scheduleRender();
    };
    void trackUnreadViewWork(
      this.host.window,
      "map",
      trackerCitations(path),
    ).then((cards) => {
      if (cards.kind === "failed") Zotero.logError(cards.error);
      publishIf(ticket, () => {
        if (cards.kind === "pending") {
          // The projection may have been published since the store answered.
          if (trackerProjectionAvailability() === "current") reread();
          else this.storeCards.set(path, { read, stamp, pending: true });
          return;
        }
        this.retainedCards.delete(path);
        if (cards.kind === "value")
          this.storeCards.set(path, {
            read,
            stamp,
            unread: new Set(
              cards.value
                .filter((card) => card.unread)
                .map((card) => card.work.toUpperCase()),
            ),
          });
        else {
          // A failed read makes the paper's unread state unavailable (R1).
          this.storeCards.set(path, { read, stamp, failed: true });
          const timer = this.host.window.setTimeout(() => {
            this.storeRetryTimers.delete(timer);
            publishIf(ticket, reread);
          }, FAILED_CARD_READ_RETRY_MS);
          this.storeRetryTimers.add(timer);
        }
        this.host.scheduleRender();
      });
    });
    return this.retainedUnread(path) ?? "pending";
  }

  /** The values a write made behind, while they may still be shown. */
  private retainedUnread(
    path: string,
  ): { unread: Set<string>; updating: true } | undefined {
    const retained = this.retainedCards.get(path);
    return retained && unreadAvailability(retained.stamp) === "updating"
      ? { unread: retained.unread, updating: true }
      : undefined;
  }

  private membership(node: GraphNode): "local" | "absent" | "unknown" {
    const doi = this.doi(node);
    const index = this.host.membershipIndex;
    if (!doi || !index) return "unknown";
    return index.get(doi)?.length ? "local" : "absent";
  }

  /** A node's title as words. The hover text, the accessible label and
   * the SVG's own `<title>` are all plain text, so the markup Zotero
   * keeps in a title is stripped rather than printed. */
  private nodeTitle(node: GraphNode): string {
    return titleText(node.metadata?.title || node.id);
  }

  /** The notices this render collected replace the previous render's: a
   * condition announces once when it appears and clears when it goes. */
  private applyNotices(notices: readonly string[], progress?: string): void {
    const session = this.session;
    const read = session?.state.readProgress;
    const exploration = this.host.exploration();
    // Between two sources of a run the row stays, and with it the focus.
    if (progress || !exploration?.reading)
      this.footer.setProgress(
        progress
          ? {
              text: progress,
              ...(read?.total !== undefined && read.total > 0
                ? {
                    value: Math.min(read.completed, read.total),
                    max: read.total,
                  }
                : {}),
              control:
                session?.state.phase === "loading"
                  ? {
                      label: getString("reference-center-pause"),
                      action: () => {
                        if (
                          !this.disposed &&
                          !this.host.closed &&
                          this.host.showing?.() !== false &&
                          this.session === session
                        )
                          if (!exploration) session.cancel();
                          else if (exploration.reading)
                            exploration.pauseByUser();
                      },
                    }
                  : undefined,
            }
          : null,
      );
    const current = new Set(notices);
    for (const text of this.shownNotices)
      if (!current.has(text)) this.footer.announce(`notice:${text}`, null);
    for (const text of current)
      this.footer.announce(`notice:${text}`, { text, role: "status" });
    this.shownNotices = current;
  }

  /** Where the reader goes on when a control of the footer went with the focus
   * on it: in full view from Continue when the read stopped, else from the card
   * or the star. */
  focusTargets(): (FocusTarget | null | undefined)[] {
    const root = this.shownGraph?.root;
    return [
      this.footer.action("map-level"),
      this.footer.action("render-error"),
      this.card.hidden ? undefined : workCardFocus(this.card),
      root ? this.nodeGroup(root) : undefined,
    ];
  }

  private readProgressText(state: PaperMapState): string {
    const read = state.readProgress;
    if (!read) return getString("map-state-loading");
    if (read.stage === "source") return getString("map-read-source");
    if (read.stage === "metadata")
      return getString("map-read-metadata", {
        args: { loaded: read.completed, total: read.total ?? 0 },
      });
    const direction = getString(
      MAP_SIDE_NAMES[
        state.active?.direction ?? this.session?.direction ?? "citing"
      ],
    );
    return getString(
      read.total === undefined ? "map-read-works-unknown" : "map-read-works",
      {
        args: {
          direction,
          loaded: read.completed,
          total: read.total ?? 0,
        },
      },
    );
  }

  /** The headings over the two halves: how many works each has after Filter and
   * Year, and how far its list has come. */
  private paintSides(
    state: PaperMapState,
    lists: MapSideLists,
    states: Record<GraphDirection, MapSideState>,
    visible: GraphProjection | undefined,
  ): void {
    for (const side of MAP_SIDES) {
      const list = lists[side];
      const { previous, total } = state.sides![side];
      const read = states[side];
      const count = !list
        ? getString("map-figure-unknown")
        : previous || this.listRead(state, side)
          ? visible!.nodes.filter(({ id }) => list.has(id)).length
          : mapReadCount(list.size, total);
      const element = this.headings.querySelector<HTMLElement>(
        `[data-map-side="${side}"] > strong`,
      )!;
      // Name, then state, then the arrow on the right; the arrow on the left
      // comes first. So both sides read alike and point outwards.
      const parts: [string, string][] = [
        ["name", getString(`map-side-${side}`, { args: { count } })],
      ];
      if (read !== "complete") {
        // The dot stays with the name where the line breaks.
        parts[0][1] += "\u00a0·";
        parts.push(["state", mapSideStateText(read, previous)]);
      }
      if (side === "references") parts.unshift(["arrow", "←"]);
      else parts.push(["arrow", "→"]);
      const said = JSON.stringify([read, parts]);
      if (element.dataset.said === said) continue;
      element.dataset.said = said;
      element.replaceChildren(
        ...parts.flatMap(([kind, text], index) => {
          const span = this.element("span", text);
          span.className = `map-side-${kind}`;
          if (kind === "arrow") span.setAttribute("aria-hidden", "true");
          // The colour of the relation says which lines the caption stands for;
          // what stopped has its own, and a sign.
          if (kind === "state") span.dataset.mapRead = read;
          return index ? [" ", span] : [span];
        }),
      );
    }
  }

  /** Whether every work of a list is known, also where details are missing. */
  private listRead(state: PaperMapState, side: GraphDirection): boolean {
    const key = side === "citing" && state.sides ? "expand:" : "base";
    const list = state.graph?.neighborhoods.find((n) => n.key.startsWith(key));
    if (!list) return false;
    const { total } = state.sides?.[side] ?? state;
    return (
      list.status === "complete" ||
      (total !== undefined && new Set(list.ids).size >= total)
    );
  }

  /** What the footer says of one list that stopped short: its name, what became
   * of the read, and how much of it is there. */
  private stoppedList(
    state: PaperMapState,
    side: GraphDirection,
    read: Exclude<MapSideState, "complete">,
  ): string {
    const list = state.graph?.neighborhoods.find((n) =>
      n.key.startsWith(side === "citing" && state.sides ? "expand:" : "base"),
    );
    const one = state.sides?.[side];
    const args = {
      side: getString(MAP_SIDE_NAMES[side]),
      state: mapSideStateText(read, one?.previous ?? false),
    };
    return !list || one?.previous || this.listRead(state, side)
      ? getString("map-side-state", { args })
      : getString("map-side-state-count", {
          args: {
            ...args,
            count: mapReadCount(
              new Set(list.ids).size,
              one ? one.total : state.total,
            ),
          },
        });
  }

  /** What the footer says of the lists of the star: it names those that stopped.
   * One that is read has its caption and the bar. When both of a Map of both are
   * complete, there is nothing to see, and a screen reader is told once. */
  private describeLists(
    view: MapView,
    state: PaperMapState,
    states: Partial<Record<GraphDirection, MapSideState>>,
  ): string {
    const open = MAP_SIDES.flatMap((side) => {
      const read = states[side];
      return read && read !== "complete" ? [{ side, read }] : [];
    });
    if (state.sides) {
      if (open.length) this.spoken.textContent = "";
      else if (view.incomplete)
        this.spoken.textContent = getString("map-sides-complete");
      view.incomplete = open.length > 0;
    }
    return open
      .filter(({ read }) => read !== "loading")
      .map(({ side, read }) => this.stoppedList(state, side, read))
      .join("; ");
  }

  render(): void {
    if (this.disposed || this.host.closed) return;
    const session = this.session;
    const view = session && this.views.get(session);
    if (!session || !view) {
      this.syncYearTimer(false);
      return;
    }
    const state: PaperMapState = session.state;
    const exploration = this.host.exploration();
    const notices: string[] = [];
    const reads = state.sides ? Object.values(state.sides) : [state];
    if (reads.some(({ phase }) => phase === "unavailable"))
      notices.push(getString("map-state-unavailable"));
    for (const { error } of reads)
      if (error) notices.push(openAlexErrorMessage(error));
    const drawing = view.drawing;
    const scope = state.graph
      ? drawing?.graph === state.graph
        ? drawing.scope
        : projectCitationGraph(state.graph)
      : undefined;
    // The bar names this graph's own top count (user question 2026-09-24,
    // on a bar that read 0 to 1000 whatever the graph held). With no known
    // count there is no scale, so no node is coloured and the bar goes.
    const citationMaximum = scope
      ? graphCitationMaximum(
          scope.nodes.map((node) => node.metadata?.citedByCount),
        )
      : 0;
    this.scale.hidden = !scope || citationMaximum <= 0;
    this.scaleMaximum.textContent = getString("map-scale-max", {
      args: { count: citationMaximum },
    });
    const middle = graphCitationMiddle(citationMaximum);
    this.scaleMiddle.hidden = middle === undefined;
    if (middle !== undefined) {
      this.scaleMiddle.textContent = getString("map-scale-max", {
        args: { count: middle },
      });
      this.scaleMiddle.style.left = `${100 * graphCitationFraction(middle, citationMaximum)}%`;
    }
    const states = this.nodeStates(scope);
    const currentYear = new Date().getFullYear();
    this.calendarYear = currentYear;
    this.syncYearTimer(
      this.host.showing?.() !== false &&
        exploration !== undefined &&
        exploration.year !== "all",
    );
    const explorationKey = mapExplorationDrawingKey(exploration, currentYear);
    const filter = this.chosen(view);
    // The first read ends when the base has been read, as far as it can be. A
    // pause or an error is not its end: what follows can still bring the
    // relations that make the groups. A later refresh or expansion does not
    // reopen it.
    const ended = (phase: PaperMapState["phase"]) =>
      ["ready", "partial", "unavailable"].includes(phase);
    view.settled ||= state.sides
      ? reads.every(({ phase }) => ended(phase))
      : ended(state.basePhase ?? state.phase);
    // The half rings too grow with the second list.
    const settling =
      (this.layout === "free" || Boolean(state.sides)) && !view.settled;
    const reuseDrawing = Boolean(
      drawing &&
      drawing.graph === state.graph &&
      drawing.index === this.host.membershipIndex &&
      drawing.filter === filter &&
      drawing.layout === this.layout &&
      drawing.settling === settling &&
      drawing.explorationKey === explorationKey &&
      (!drawing.limited || drawing.overviewFocus === view.selected) &&
      sameMarks(drawing.monitored, states.monitored) &&
      sameMarks(drawing.unread, states.unread) &&
      sameMarks(drawing.unknown, states.unknown),
    );
    const allowed =
      state.graph && scope && exploration?.visibleIds(state.graph, scope);
    const root =
      state.graph?.scope.kind === "paper" ? state.graph.scope.root : "";
    const lists =
      state.sides && (state.graph ? mapSideLists(state.graph, root) : {});
    // What is unread is told of the works that cite the star, not of one that
    // it cites and that cites another monitored paper.
    const unreadHere = (id: string) =>
      states.unread.has(id) && (!lists || Boolean(lists.citing?.has(id)));
    const subCores: ReadonlySet<string> = exploration?.subCores ?? new Set();
    const coreContext = new Set(subCores);
    if (root) coreContext.add(root);
    const yearCutoff =
      exploration?.year === "all" || !exploration
        ? undefined
        : currentYear - exploration.year + 1;
    const inLevel = (node: GraphNode) => !allowed || allowed.has(node.id);
    const yearMatches = (node: GraphNode) => {
      if (yearCutoff === undefined) return true;
      const year = graphYear(node.metadata?.publicationDate ?? undefined);
      return year !== undefined && year >= yearCutoff && year <= currentYear;
    };
    const inYear = (node: GraphNode) =>
      coreContext.has(node.id) || yearMatches(node);
    const inScope = (node: GraphNode) =>
      filter !== "local" ||
      node.id === root ||
      this.membership(node) === "local";
    const displayScope = reuseDrawing
      ? drawing!.displayScope
      : state.graph
        ? projectCitationGraph(
            state.graph,
            (node) => inLevel(node) && inScope(node),
          )
        : undefined;
    let visible = reuseDrawing
      ? drawing!.visible
      : state.graph
        ? projectCitationGraph(
            state.graph,
            (node) =>
              inLevel(node) &&
              inYear(node) &&
              inScope(node) &&
              // In Library is the scope itself, with its core paper.
              (filter === "all" || filter === "local"
                ? true
                : filter === "unread"
                  ? // Without an unread state the choice cannot narrow the
                    // graph: its nodes stay, under the unavailable marker
                    // (design R1).
                    !states.ready ||
                    unreadHere(node.id) ||
                    states.unknown.has(node.id)
                  : this.membership(node) === filter),
          )
        : undefined;
    if (lists && visible && !reuseDrawing)
      visible = { ...visible, nodes: mapSideOrder(lists, visible.nodes) };
    this.headings.hidden = !lists;
    const sideStates = lists && {
      references: exploration!.sideState(state, "references"),
      citing: exploration!.sideState(state, "citing"),
    };
    if (sideStates) this.paintSides(state, lists, sideStates, visible);
    if (
      scope &&
      view.selected &&
      !scope.nodes.some((n) => n.id === view.selected)
    )
      view.selected = undefined;
    if (
      scope &&
      this.pendingReveal &&
      scope.nodes.some((n) => n.id === this.pendingReveal)
    ) {
      view.selected = this.pendingReveal;
      view.cardOpen = true;
      this.pendingReveal = undefined;
    }
    if (this.pendingReveal && scope)
      notices.push(getString("map-reveal-pending"));
    if (visible?.contextRoot) notices.push(getString("map-context-root"));
    if (exploration?.lost)
      notices.push(
        getString("map-position-lost", { args: { count: exploration.lost } }),
      );
    // Accepted expansion provenance anchors the local year-ring wedges and is
    // the way from the star to a planet.
    const parents = reuseDrawing
      ? drawing!.parents
      : scope && state.graph
        ? expansionParents(state.graph, scope.nodes)
        : new Map<string, string>();
    const overview = reuseDrawing
      ? drawing!.overview
      : visible &&
        mapDrawingOverview(visible, {
          root,
          selected: view.selected,
          // A work that becomes shared goes to the side that may be full.
          focused:
            (lists &&
              this.host.window.document.activeElement?.getAttribute(
                "data-map-node",
              )) ||
            undefined,
          subCores,
          parents,
          sides: lists,
        });
    if (overview?.limited) {
      const drawn = overview.visible;
      const fewer = visible!.nodes.length > drawn.nodes.length;
      const among = ({ nodes }: GraphProjection, side: GraphDirection) =>
        nodes.filter(({ id }) => lists?.[side]?.has(id)).length;
      const shown = new Set(drawn.nodes.map(({ id }) => id));
      const args = {
        shown: drawn.nodes.length,
        total: visible!.nodes.length,
        edges: drawn.edges.length,
        totalEdges: visible!.edges.length,
        references: among(drawn, "references"),
        allReferences: among(visible!, "references"),
        citing: among(drawn, "citing"),
        allCiting: among(visible!, "citing"),
      };
      if (fewer)
        notices.push(
          getString(lists ? "map-overview-limit-both" : "map-overview-limit", {
            args,
          }),
        );
      // The numbers of both sides leave the lines to a notice of their own.
      if (
        !fewer ||
        (lists &&
          visible!.edges.filter(
            ({ citing, referenced }) =>
              shown.has(citing) && shown.has(referenced),
          ).length > args.edges)
      )
        notices.push(getString("map-overview-limit-lines", { args }));
    }
    // The counts are the citations or references at the current Level and
    // Year, not the core paper (user review 2026-09-24: the List said 4, the
    // Map said 5).
    const counts: Record<MapFilter, number> = {
      all: 0,
      unread: 0,
      local: 0,
      absent: 0,
    };
    let unchecked = 0;
    for (const node of scope?.nodes ?? []) {
      if (node.id === root || !inLevel(node) || !inYear(node)) continue;
      const membership = this.membership(node);
      counts.all += 1;
      if (unreadHere(node.id)) counts.unread += 1;
      if (membership !== "unknown") counts[membership] += 1;
      else if (this.doi(node)) unchecked += 1;
    }
    this.footer.setStatus(
      "map-scope",
      filter !== "local"
        ? null
        : unchecked
          ? getString("map-scope-pending", { args: { count: unchecked } })
          : this.host.membershipIndex && counts.all && !counts.local
            ? getString("map-scope-none")
            : null,
    );
    const unknownLabel = unreadUnavailable();
    this.footer.setStatus(
      "map-unread-unknown",
      states.unknown.size
        ? `${unknownLabel}: ${(scope?.nodes ?? [])
            .filter((node) => states.unknown.has(node.id))
            .map((node) => this.nodeTitle(node))
            .join("; ")}`
        : null,
    );
    const levelProgress = exploration?.progress(state, scope);
    const canContinue = exploration?.canContinue(state, scope) ?? false;
    this.host.toolbar({
      filter,
      counts,
      refreshEnabled: state.phase !== "loading" && state.phase !== "disposed",
      attention: canContinue || reads.some(({ error }) => Boolean(error)),
      canContinue,
      partial: exploration ? !exploration.listsRead(state, scope) : false,
      year: exploration?.year ?? "all",
      level: exploration?.level ?? 1,
      ...(levelProgress ?? {
        completeLevel: 0,
        pending: 0,
        failed: 0,
      }),
      loadedCount: scope?.nodes.filter((node) => node.id !== root).length ?? 0,
      visibleCount:
        visible?.nodes.filter((node) => node.id !== root).length ?? 0,
      yearHiddenCount:
        displayScope?.nodes.filter((node) => node.id !== root && !inYear(node))
          .length ?? 0,
      // One paper that could not be read leaves the total unknown.
      unreadReady: states.ready && !states.updating && !states.unknown.size,
      unreadFailed: states.ready ? states.unknown.size > 0 : states.failed,
      unreadUpdating: states.updating,
    });
    this.paintUnreadAvailability(
      !scope || (states.ready && !states.updating)
        ? "current"
        : states.updating
          ? "updating"
          : "unavailable",
    );
    if (!sideStates) this.spoken.textContent = "";
    const reading =
      sideStates || (exploration && exploration.level === 1 && !subCores.size)
        ? this.describeLists(
            view,
            state,
            sideStates ?? {
              [session.direction]: exploration!.sideState(
                state,
                session.direction,
              ),
            },
          )
        : exploration &&
            levelProgress &&
            (levelProgress.pending || levelProgress.failed)
          ? getString("map-level-state", {
              args: {
                complete: levelProgress.completeLevel,
                target: exploration.level,
                pending: levelProgress.pending,
                failed: levelProgress.failed,
              },
            })
          : "";
    this.footer.setStatus(
      "map-level",
      reading || null,
      // Continue is the main button of the toolbar, which full view hides.
      canContinue && !this.starName.hidden
        ? {
            label: getString("reference-center-continue"),
            run: () => {
              if (!this.disposed && !this.host.closed)
                void this.host.exploration()?.continueByUser();
            },
          }
        : undefined,
      canContinue,
    );
    this.nameStar();
    const drawnNodes = overview?.visible.nodes ?? [];
    this.marks.unread.hidden = !drawnNodes.some(({ id }) =>
      states.unread.has(id),
    );
    this.marks.local.hidden = !drawnNodes.some(
      (node) =>
        states.monitored.has(node.id) || this.membership(node) === "local",
    );
    if (!scope || !visible || !displayScope) {
      this.applyNotices(
        notices,
        state.phase === "loading" ? this.readProgressText(state) : undefined,
      );
      this.hideCard();
      this.shownGraph = undefined;
      this.host.drawn();
      return;
    }
    const labels = new Map(
      scope.nodes.map((n) => [
        n.id,
        getString(`reference-center-filter-${this.membership(n)}`),
      ]),
    );
    // The rings are publication years around the root's year; a root
    // without one orders the years by the view's direction. The hover text
    // carries what the node no longer labels.
    const byId = new Map(scope.nodes.map((n) => [n.id, n]));
    // An ordinary work has no name of its own: it is one of many.
    const coreName = (id: string): string =>
      id === root
        ? getString("map-position-main")
        : subCores.has(id)
          ? getString("map-position-sub")
          : "";
    const unreadLabel = (id: string): string =>
      [
        states.unread.has(id) ? getString("result-new-citation-label") : "",
        states.unknown.has(id) ? unknownLabel : "",
      ]
        .filter(Boolean)
        .join("; ");
    const tooltip = (id: string): string => {
      const node = byId.get(id);
      const work = node?.metadata;
      const authors = work?.authors ?? [];
      const lines = [
        node ? this.nodeTitle(node) : id,
        authors.length
          ? authors.slice(0, 3).join(", ") +
            (authors.length > 3 ? " et al." : "")
          : "",
        [work?.publicationDate?.slice(0, 4), work?.venue]
          .filter(Boolean)
          .join(" · "),
        typeof work?.citedByCount === "number"
          ? getString("map-cited-by", { args: { count: work.citedByCount } })
          : "",
        node ? (labels.get(id) ?? "") : "",
        states.monitored.has(id) ? getString("map-node-monitored") : "",
        unreadLabel(id),
        coreName(id),
        mapRelationLabel(lists, id),
      ];
      return lines.filter(Boolean).join("\n");
    };
    if (!view.renderingError) {
      try {
        if (reuseDrawing) view.renderer.setSelection(view.selected);
        else {
          view.renderer.render(
            overview!.visible,
            overview!.visible,
            root,
            view.selected,
            labels,
            new Set<string>(),
            new Map(scope.nodes.map((n) => [n.id, this.nodeTitle(n)])),
            {
              layout: this.layout,
              settling,
              layoutScope: scope,
              parents,
              sides:
                lists &&
                new Map(
                  scope.nodes.flatMap(({ id }) => {
                    const relation = mapRelation(lists, id);
                    return relation
                      ? [[id, relation === "citing" ? "right" : "left"]]
                      : [];
                  }),
                ),
              memberships: new Map(
                scope.nodes.map((n) => [n.id, this.membership(n)]),
              ),
              monitored: states.monitored,
              unread: states.unread,
              subCores,
              contextCores: new Set(
                [...coreContext].filter((id) => {
                  const node = byId.get(id);
                  return node !== undefined && !yearMatches(node);
                }),
              ),
              rootYear: graphYear(
                byId.get(root)?.metadata?.publicationDate ?? undefined,
              ),
              yearOrder: session.direction === "references" ? "desc" : "asc",
              undatedLabel: getString("map-ring-undated"),
              tooltip,
              accessibleLabel: (id) =>
                [
                  byId.get(id) ? this.nodeTitle(byId.get(id)!) : id,
                  byId.get(id)?.metadata?.publicationDate?.slice(0, 4),
                  labels.get(id),
                  states.monitored.has(id)
                    ? getString("map-node-monitored")
                    : "",
                  unreadLabel(id),
                  coreName(id),
                  mapRelationLabel(lists, id),
                ]
                  .filter(Boolean)
                  .join("; "),
              disputedLabel: getString("map-edge-disputed"),
            },
          );
          view.drawing = {
            graph: state.graph!,
            index: this.host.membershipIndex,
            filter,
            layout: this.layout,
            settling,
            monitored: states.monitored,
            unread: states.unread,
            unknown: states.unknown,
            scope,
            visible,
            displayScope,
            overview: overview!,
            parents,
            explorationKey,
            limited: overview!.limited,
            overviewFocus: view.selected,
          };
          this.syncCamera(view);
        }
        // What a read that stopped has brought is in sight as well.
        if (
          state.phase !== "loading" &&
          view.provisional &&
          view.fitted !== view.drawing!.graph &&
          !view.renderer.readerView &&
          !view.renderer.dragging
        )
          this.fitView(view);
      } catch (error) {
        view.drawing = undefined;
        view.renderingError =
          error instanceof GraphRenderingLimit ? "limit" : "error";
        if (!(error instanceof GraphRenderingLimit))
          Zotero.logError(error as Error);
      }
    }
    // A drawing failure is a lasting condition with its remedy.
    this.footer.setStatus(
      "render-error",
      view.renderingError
        ? getString(
            view.renderingError === "limit"
              ? "map-render-limit"
              : "map-render-error",
          )
        : null,
      view.renderingError
        ? {
            label: getString("map-retry-render"),
            run: () => {
              if (this.disposed || this.host.closed) return;
              view.renderingError = undefined;
              this.host.scheduleRender();
            },
          }
        : undefined,
    );
    // The stream's graph card is retired (user decision 2026-09-24): the
    // operation in progress is the footer's progress row, and the two
    // lasting conditions are footer statuses carrying their own remedy.
    // In a Map of both relations the list being read is named already.
    const activeBranch =
      state.active && !lists
        ? getString("map-active-expansion", {
            args: {
              source: titleText(this.workTitle(state, state.active.source)),
            },
          })
        : "";
    this.applyNotices(
      notices,
      state.phase === "loading"
        ? state.refreshing && !view.renderingError
          ? getString("map-refreshing")
          : [this.readProgressText(state), activeBranch]
              .filter(Boolean)
              .join(" · ")
        : undefined,
    );
    this.shownGraph = {
      session: this.session!,
      state,
      scope,
      inLevel,
      inScope,
      visible,
      drawn: overview!.visible,
      view,
      root,
      parents,
    };
    this.renderDetail(this.shownGraph);
    this.host.drawn();
  }

  /** Gecko's typings omit focus on an SVG element although chrome supports it;
   * the node groups are focusable (tabindex, role). */
  private nodeGroup(id: string): FocusTarget | null {
    return this.graph.querySelector(`[data-map-node="${id}"]`);
  }

  private focusNode(id: string): void {
    this.nodeGroup(id)?.focus?.({ preventScroll: true });
  }

  /** The work's title in this graph, falling back to its identity. */
  private workTitle(state: PaperMapState, id: string): string {
    return (
      state.graph?.works.find((work) => work.value.id === id)?.value.title || id
    );
  }

  /** The popup card (user decision 2026-09-24, replacing the stream's node
   * card): clicking a node opens it centred over the graph behind a scrim,
   * and its ✕, Escape or a click outside close it while the node stays
   * selected. */
  private renderDetail(shown: ShownGraph): void {
    const { document } = this.host.window;
    const previous = this.openCardFor;
    const previousSession = this.openCardSession;
    const selected = shown.view.cardOpen
      ? shown.scope.nodes.find((n) => n.id === shown.view.selected)
      : undefined;
    if (!selected) {
      const hadFocus = this.card.contains(document.activeElement);
      this.hideCard();
      // The card had the focus and is gone: hand it back to its node.
      if (hadFocus && previous && document.hasFocus()) this.focusNode(previous);
      return;
    }
    this.card.hidden = false;
    this.scrim.hidden = false;
    this.openCardFor = selected.id;
    this.openCardSession = this.session;
    const content = this.cardContent(selected, shown);
    fillWorkCard(
      this.card,
      content.title,
      workCardParts(
        document,
        content,
        (label, action) => this.button(label, action),
        () => this.closeCard(),
      ),
    );
    // Opening the card moves the focus into it; a redraw while it is open
    // leaves the focus where the user put it.
    if (previous === selected.id && previousSession === this.session) return;
    this.card.scrollTop = 0;
    if (document.hasFocus()) focusWorkCard(this.card);
    this.host.cardOpened();
  }

  /** What Paper Info shows of the open work while its Map is drawn: the card
   * of its star. */
  starCard(): WorkCardContent | undefined {
    const shown = this.shownGraph;
    const star =
      shown && shown.session === this.session
        ? shown.scope.nodes.find((node) => node.id === shown.root)
        : undefined;
    return star && this.cardContent(star, shown!);
  }

  /** The work's identity (title, authors, date · venue, DOI), four figures
   * (OpenAlex citations, what it cites and what cites it in this map, the
   * year), the states the graph draws, and rows (user decision 2026-12-26):
   * its places in Zotero, what it can open, the dates of the star, its
   * position in the Map and, for a read that stopped short, Continue. */
  private cardContent(node: GraphNode, shown: ShownGraph): WorkCardContent {
    const { state, scope, drawn, root } = shown;
    const data = node.metadata;
    const items = this.localItems(node);
    const places = () =>
      items.length ? zoteroNavigationDestinationsForItems(items) : [];
    const nodeStates = this.nodeStates(scope);
    const unknown = getString("map-figure-unknown");
    const localOnly = node.id.startsWith("local:");
    const rows: HTMLElement[] = [];
    if (!localOnly || node.id === root) rows.push(this.positionRow(node, root));
    // The star's own read is the base, which is no expansion.
    const phase =
      node.id === root
        ? state.basePhase
        : state.expansions.find(
            (b) =>
              b.source === node.id && b.direction === this.session?.direction,
          )?.phase;
    // In a Map of both relations the star has two, and both go on.
    const stopped = state.sides
      ? node.id === root && this.host.exploration()?.canContinue(state)
      : phase && ["error", "unavailable", "partial", "paused"].includes(phase);
    if (!localOnly && stopped) {
      const retry = this.button(getString("reference-center-continue"), () => {
        void this.host.exploration()?.continueByUser(node.id);
      });
      retry.dataset.mapFocusAction = "continue-core";
      rows.push(
        workCardRow(
          this.host.window.document,
          "read",
          "map-card-reading",
          retry,
        ),
      );
    }
    return {
      title: data?.title || node.id,
      authors: data?.authors ?? [],
      published: [data?.publicationDate, data?.venue]
        .filter(Boolean)
        .join(" · "),
      doi: this.doi(node) || data?.doi || "",
      relation: mapRelationLabel(
        state.sides && state.graph && mapSideLists(state.graph, root),
        node.id,
      ),
      // Each number means one thing, and the map's own two are named apart
      // from OpenAlex's total.
      figures: [
        {
          value:
            typeof data?.citedByCount === "number"
              ? String(data.citedByCount)
              : unknown,
          label: getString("map-figure-cited-by"),
        },
        {
          value: String(drawn.edges.filter((e) => e.citing === node.id).length),
          label: getString("map-figure-cites-in-map"),
        },
        {
          value: String(
            drawn.edges.filter((e) => e.referenced === node.id).length,
          ),
          label: getString("map-figure-cited-in-map"),
        },
        {
          value: data?.publicationDate?.slice(0, 4) || unknown,
          label: getString("map-figure-published"),
        },
      ],
      notes: this.cardNotes(node, shown),
      states: [
        ...(nodeStates.monitored.has(node.id)
          ? [
              {
                kind: "monitored" as const,
                text: getString("map-node-monitored"),
              },
            ]
          : []),
        ...(nodeStates.unread.has(node.id)
          ? [
              {
                kind: "unread" as const,
                text: getString("result-new-citation-label"),
              },
            ]
          : []),
        ...(nodeStates.unknown.has(node.id)
          ? [{ kind: "unknown" as const, text: unreadUnavailable() }]
          : []),
      ],
      unresolved: !data && !localOnly,
      // While a scan runs no place can be shown, so nothing is claimed either.
      membership: this.host.index ? this.membership(node) : "unknown",
      destinations: places(),
      locations: places,
      feedback: () => this.host.feedbackAnchor(),
      add:
        data && !items.length
          ? this.host.adding(data, node.id === root)
          : undefined,
      url: data?.landingPageUrl || data?.doi || "",
      openAlexId: localOnly ? "" : node.id,
      monitoring: node.id === root ? this.host.monitoringDates() : [],
      rows,
    };
  }

  /** Why the work is not in the picture, or what led to it. */
  private cardNotes(
    node: GraphNode,
    {
      state,
      inLevel,
      inScope,
      visible,
      drawn,
      view,
      root,
      parents,
    }: ShownGraph,
  ): HTMLElement[] {
    const hiddenByLevel = !inLevel(node);
    const hiddenByScope = !hiddenByLevel && !inScope(node);
    const hiddenByFilter =
      !hiddenByLevel && !visible.nodes.some((n) => n.id === node.id);
    if (hiddenByLevel || hiddenByFilter) {
      const reason = this.element(
        "p",
        hiddenByScope
          ? getString("map-hidden-scope", {
              args: {
                choice: mapFilterLabel("all", this.session!.kind),
              },
            })
          : getString(hiddenByLevel ? "map-hidden-level" : "map-hidden"),
      );
      if (!hiddenByFilter) return [reason];
      const reveal = this.button(getString("map-show-hidden"), () => {
        this.host.exploration()?.setYear("all");
        // A saved work is also shown under a remembered In Library.
        this.setFilter(
          this.scope === "library" && this.membership(node) === "local"
            ? "local"
            : "all",
        );
      });
      reveal.dataset.mapDetailAction = "show-hidden";
      reveal.dataset.mapFocusAction = "show-hidden";
      const line = this.element("div");
      line.className = "map-card-hidden";
      line.append(reason, reveal);
      return [line];
    }
    if (
      this.chosen(view) !== "local" ||
      node.id === root ||
      drawn.edges.some(
        (edge) => edge.citing === node.id || edge.referenced === node.id,
      )
    )
      return [];
    // The works that led here are hidden, so the card names them.
    const way: string[] = [];
    for (let id = parents.get(node.id); id && id !== root; id = parents.get(id))
      way.push(titleText(this.workTitle(state, id)));
    return [
      this.element(
        "p",
        way.length
          ? getString("map-reached-through", {
              args: { works: way.join(", ") },
            })
          : getString("map-reached-directly"),
      ),
    ];
  }

  /** A centre and two orbits with a point each, the same for every position; its
   * own place is highlighted. */
  private positionSymbol(position: "main" | "sub" | "none"): Element {
    const shape = (
      tag: "svg" | "g" | "path" | "circle",
      attributes: Record<string, string>,
    ) => {
      const element = this.host.window.document.createElementNS(
        "http://www.w3.org/2000/svg",
        tag,
      );
      for (const [name, value] of Object.entries(attributes))
        element.setAttribute(name, value);
      return element;
    };
    const symbol = shape("svg", {
      class: "map-position-symbol",
      viewBox: "0 0 18 18",
      "aria-hidden": "true",
    });
    // An orbit is open where its point stands.
    for (const [place, orbit, cx, cy, r] of [
      ["none", "M11.87 1.75A7.8 7.8 0 1 0 15.65 4.92", "14.01", "3.02", "1.6"],
      ["sub", "M4.59 10.31A4.6 4.6 0 1 0 5.84 5.66", "4.56", "7.81", "1.6"],
      ["main", "", "9", "9", "2.1"],
    ] as const) {
      const group = shape("g", { "data-map-place": place });
      if (place === position) group.setAttribute("data-map-lit", "true");
      if (orbit) group.append(shape("path", { d: orbit }));
      group.append(shape("circle", { cx, cy, r }));
      symbol.append(group);
    }
    return symbol;
  }

  /** Star, Planet and Moon: the button of the work's position is marked, and
   * another moves the work there. Without a star there is no Map, so on the star
   * the others are dimmed, but can still be reached to say why: each button has
   * its explanation as a tooltip. */
  private positionRow(node: GraphNode, root: string): HTMLElement {
    const exploration = this.host.exploration();
    const position =
      node.id === root
        ? "main"
        : exploration?.subCores.has(node.id)
          ? "sub"
          : "none";
    const parts = {
      main: [
        "map-position-take-main",
        () =>
          this.host.setCurrentPaper({
            id: node.id,
            title: node.metadata?.title,
            doi: node.metadata?.doi,
          }),
      ],
      sub: [
        this.session?.direction === "citing"
          ? "map-position-take-sub-citing"
          : "map-position-take-sub-references",
        () => exploration?.addSubCore(node.id),
      ],
      none: [
        "map-position-take-none",
        () => exploration?.removeSubCore(node.id),
      ],
    } as const;
    const buttons = (["main", "sub", "none"] as const).map((part) => {
      const [text, take] = parts[part];
      const present = part === position;
      // A Map of both relations has no planets.
      const flat = part === "sub" && this.session?.kind === "both";
      const open = !present && position !== "main" && !flat;
      const button = this.button("", () => {
        if (open) take();
      });
      button.append(
        this.positionSymbol(part),
        this.element("span", getString(`map-position-${part}`)),
      );
      button.dataset.mapFocusAction = `position-${part}`;
      button.setAttribute("aria-pressed", String(present));
      if (open) button.dataset.mapDetailAction = `position-${part}`;
      else button.setAttribute("aria-disabled", "true");
      button.title = getString(
        flat
          ? "map-one-level"
          : present
            ? `map-position-is-${part}`
            : open
              ? text
              : "map-position-needs-main",
      );
      return button;
    });
    return workCardRow(
      this.host.window.document,
      "position",
      "map-card-position",
      ...buttons,
    );
  }
}
