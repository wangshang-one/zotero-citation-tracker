import { shownTime } from "../utils/locale";
import type { GraphProjection } from "./citationGraph";
import {
  nativeTypographyScale,
  observeNativeTypography,
} from "./nativeTypography";
import type { FlowScene, FlowSource } from "./citationGraphFlow";
import {
  freeGap,
  graphEdgeCurve,
  graphEdgePathData,
  graphHash,
  graphRings,
  graphYear,
  halfAngle,
  halfLabelSpan,
  halfPoint,
  placeFreeNodes,
  placeGraphNodes,
  type GraphEdgeCurve,
  type GraphLayoutNode,
  type GraphPoint,
  type GraphRing,
  type GraphSide,
  type GraphYearOrder,
  type MapLayout,
} from "./citationGraphLayout";

export class GraphRenderingLimit extends Error {}

export type GraphMembership = "local" | "absent" | "unknown";

/** The part of the graph's world the surface shows, in world units. */
export interface GraphCamera {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What a render may add beyond the projection (doc/archive/MAP_REGION_PLAN.md). */
export interface GraphRenderOptions {
  /** Year rings, unless Free is asked for. */
  readonly layout?: MapLayout;
  /** The first read still runs: Free places the graph anew at each drawing. */
  readonly settling?: boolean;
  /** Accepted nodes determine stable year rings and retained positions; the
   * bounded drawing projection may temporarily omit them. */
  readonly layoutScope?: GraphProjection;
  /** Who admitted each node: the ring wedges group by it. */
  readonly parents?: ReadonlyMap<string, string>;
  /** Only in a Map of both relations: the half each work stands in. */
  readonly sides?: ReadonlyMap<string, GraphSide>;
  /** Library membership: a local node carries an atmosphere. */
  readonly memberships?: ReadonlyMap<string, GraphMembership>;
  /** Monitored papers: each carries the bright step of the atmosphere. */
  readonly monitored?: ReadonlySet<string>;
  /** Unread citations of a monitored paper in the map: the breathing glow. */
  readonly unread?: ReadonlySet<string>;
  /** The sub-cores; the Main Core is the root. */
  readonly subCores?: ReadonlySet<string>;
  /** Pinned core outside the Year filter, shown as context. */
  readonly contextCores?: ReadonlySet<string>;
  /** The root's publication year, the rings' centre in time. */
  readonly rootYear?: number;
  /** How years order outward when the root's year is unknown. */
  readonly yearOrder?: GraphYearOrder;
  /** The label of the undated works' ring. */
  readonly undatedLabel?: string;
  /** The hover text of a node (title, authors, year, venue, citations). */
  readonly tooltip?: (id: string) => string;
  /** Localized state names independent of hover details. */
  readonly accessibleLabel?: (id: string) => string;
  readonly disputedLabel?: string;
}

/** Screen-pixel sizes: zoom changes distances, not node sizes. Radius follows
 * the logarithmic count fraction over the whole scope (10-20 screen pixels). */
const MIN_NODE_RADIUS = 10;
const MAX_NODE_RADIUS = 20;
/** How far the atmosphere reaches beyond the body it surrounds. Kept
 * close, so neighbouring glows do not merge into fog. */
const ATMOSPHERE_SCALE = 1.4;
/** Where the atmosphere's bright band lies, as a share of its radius. */
const ATMOSPHERE_BAND = 0.82;
/** How far an unread body swells with a breath, and how far the glow around
 * it reaches beyond the body at the breath's low and high point, in screen
 * pixels. The stylesheet's keyframes swell by the same share. */
const BREATH_SWELL = 1.12;
const GLOW_LOW = 2.5;
const GLOW_HIGH = 5.5;
/** Clear space between that glow and the band of an atmosphere outside it,
 * so that unread and yours can be told apart on a body of any size. */
const GLOW_CLEARANCE = 1.5;
/** Every core uses the same four-tick reticle and rank label. The ticks
 * clear its outermost glow, so core identity does not replace the body's
 * citation, membership or unread marks. */
const RETICLE_GAP = 3;
/** Long enough to be seen beside a body of up to MAX_NODE_RADIUS: at 6px
 * against a 20px body it read as four specks and did not guide the eye
 * anywhere (user review 2026-09-24). */
const RETICLE_LENGTH = 12;
/**
 * How far a year's label sits just outside its own ring's line, in screen
 * pixels, and the size it is drawn at.
 *
 * What keeps a year off a work is the drawing order: labels go in behind
 * the bodies (user decision 2026-09-24). The label's own place is then
 * simply beside the line it names, close enough that no one has to work
 * out which ring it belongs to. Two other placements were tried and both
 * failed on that: clear of the largest body took it nearly half way to
 * the next ring, where it read as floating between two, and inside the
 * line was a misreading of "behind" as "below".
 *
 * It is a screen measurement, like the edges' gaps, because the bodies
 * and the ring lines are; as a fixed number of graph units it grew and
 * shrank with the zoom.
 */
const RING_LABEL_GAP = 7;
const RING_LABEL_SIZE = 10;
/** Of the ground around the figures of a year, in pixels of the screen. */
const RING_LABEL_HALO = 2;
/**
 * The breath's period, in milliseconds: an unread body's, and that of the
 * ticks around a core.
 *
 * It lives here and not in the stylesheet because every render recreates
 * the nodes — a click selects one and redraws the graph — and a CSS
 * animation on a new element starts at its first frame. Thirty coronas
 * snapping back to full brightness on every click is a flash, not a
 * breath. The renderer sets the duration and a negative delay taken from
 * one clock, so a redrawn body resumes where the one it replaced was. Each
 * unread work adds a phase of its own, from its id, so that the sky does not
 * pulse as one; the ticks share theirs. The stylesheet keeps the keyframes
 * and the gates.
 */
const BREATH_PERIOD_MS = 2600;
const RETICLE_PERIOD_MS = 2400;
/** Past this many flaring bodies the breath stops: a sky full of pulses is
 * both distracting and expensive. The corona stays, at its full size. */
const FLARE_LIMIT = 30;
/**
 * Where the citation scale starts, as a share of the ramp.
 *
 * A perceptually uniform colormap runs from near black to near white, so
 * whatever the background, one end of it disappears. The standard answer
 * is to put the background at one extreme and cut the matching end off
 * the ramp. Measured against this Map's sky, inferno's bottom stop gives
 * a contrast ratio of 1.13 and its second 1.04, the worst point on the
 * whole ramp; 0.35 lands on a magenta at 2.03, which reads. The cost is
 * a third of the ramp's range, and it is small: the curve is logarithmic
 * and adaptive, so a graph's works spread across what is left.
 */
const CITATION_SCALE_FLOOR = 0.35;
/** Screen pixels between a node's edge and the arrowhead's tip. */
const EDGE_GAP = 4;
/** The arrowhead's length and width in screen pixels. */
const ARROW_SIZE = 8;
/** The widest an edge bows away from its chord, in screen pixels. A
 * quadratic curve reaches half of it, so an edge leaves its chord by up to
 * 20px: enough to pass outside a node that sits on the chord, which the
 * year rings make common because works of the same month in different
 * years take the same angle (user review 2026-09-24, from radial edges
 * threading a column of nodes at twelve o'clock). */
const MAX_BOW = 40;

/** The most works a drawing shows, and that Free places as a whole. */
const MAX_DRAWN_NODES = 200;

/** The most citations any work in a graph is known to have: the top of
 * that graph's own citation scale. */
export function graphCitationMaximum(
  counts: Iterable<number | null | undefined>,
): number {
  let maximum = 0;
  for (const count of counts)
    if (typeof count === "number" && count > maximum) maximum = count;
  return maximum;
}

/**
 * Where a work sits on its graph's citation scale, 0 to 1.
 *
 * The top of the scale is the graph's own highest count, not a fixed
 * ceiling (user question 2026-09-24: a bar reading 0 to 1000 says nothing
 * about a graph whose works all sit under fifty, and clips every classic
 * above a thousand to one colour). The bottom stays 0, which is a
 * citation count's real floor.
 *
 * The curve is logarithmic, which is how citation counts are distributed
 * and what makes an adaptive top safe: with a square root, one classic of
 * fifty thousand would leave every other work at the very bottom.
 *
 * The size and the colour both read this, so the two channels always
 * agree. An unknown count reads as none, and a graph with no known count
 * has no scale at all.
 */
export function graphCitationFraction(
  citedBy: number | null | undefined,
  maximum: number,
): number {
  const top = Math.max(0, maximum);
  if (top <= 0) return 0;
  return Math.log1p(Math.max(0, Math.min(citedBy ?? 0, top))) / Math.log1p(top);
}

/** A round count about the middle of the scale: with the ends alone the bar
 * reads as even steps, which it does not have. None where every one would
 * stand too near to an end. */
export function graphCitationMiddle(maximum: number): number | undefined {
  let middle: number | undefined;
  let nearest = 0.2;
  for (let power = 1; power < maximum; power *= 10)
    for (const step of [1, 2, 2.5, 5]) {
      const count = step * power;
      if (!Number.isInteger(count) || count >= maximum) continue;
      const from = Math.abs(graphCitationFraction(count, maximum) - 0.5);
      if (from < nearest) [middle, nearest] = [count, from];
    }
  return middle;
}

export function graphNodeRadius(
  citedBy: number | null | undefined,
  maximum: number,
): number {
  return (
    MIN_NODE_RADIUS +
    (MAX_NODE_RADIUS - MIN_NODE_RADIUS) *
      graphCitationFraction(citedBy, maximum)
  );
}

/**
 * The citation colour scale: matplotlib's **inferno**, one of the
 * perceptually uniform colormaps built for version 2.0 in the CAM02-UCS
 * space, so equal steps along it look like equal steps in the count. It
 * runs black through purple and red to bright yellow, the intensity scale
 * the user asked for (2026-09-24, after a one-hue violet wash covered too
 * little range to read).
 *
 * Its stops collide with two of this window's colours by construction: a
 * perceptually uniform ramp has to cross most of the spectrum. The
 * selection's upstream orange and downstream blue are strokes while this
 * is a fill, and an unread citation keeps its own gold in a glow around
 * the body, inside the atmosphere's band; neither is tinted.
 */
export const GRAPH_CITATION_COLORS: readonly string[] = [
  "#000004",
  "#1b0c41",
  "#4a0c6b",
  "#781c6d",
  "#a52c60",
  "#cf4446",
  "#ed6925",
  "#fb9b06",
  "#f7d13d",
  "#fcffa4",
];

/**
 * Where a work's citation count lands on that scale, as an `rgb()` fill
 * (user request 2026-09-24). It reads the same square root the radius
 * does, so colour and size always say one thing together; a radius
 * between 6 and 18 screen pixels is hard to judge on its own.
 *
 * A work whose count is unknown is not passed here at all: the caller
 * leaves it untinted, because the bottom of an intensity scale states
 * "barely cited", which is not the same as "not known".
 */
export function graphCitationColor(
  citedBy: number | null | undefined,
  maximum: number,
): string {
  return graphCitationSample(graphCitationFraction(citedBy, maximum));
}

/** The scale's own ramp, for the colour bar: the same samples the bodies
 * take, so the bar cannot drift from them. */
export function graphCitationRamp(steps = 12): string[] {
  return Array.from({ length: steps }, (_, index) =>
    graphCitationSample(index / (steps - 1)),
  );
}

/** One sample of the scale, lifted off its own black by
 * `CITATION_SCALE_FLOOR` so the least cited body still reads. */
function graphCitationSample(fraction: number): string {
  const position =
    (CITATION_SCALE_FLOOR + (1 - CITATION_SCALE_FLOOR) * fraction) *
    (GRAPH_CITATION_COLORS.length - 1);
  const low = Math.min(Math.floor(position), GRAPH_CITATION_COLORS.length - 2);
  const step = position - low;
  const channel = (stop: string, at: number) =>
    parseInt(stop.slice(at, at + 2), 16);
  const mix = (at: number) => {
    const from = channel(GRAPH_CITATION_COLORS[low]!, at);
    return Math.round(
      from + (channel(GRAPH_CITATION_COLORS[low + 1]!, at) - from) * step,
    );
  };
  return `rgb(${mix(1)}, ${mix(3)}, ${mix(5)})`;
}

/** Zotero has no graph widget. This bounded SVG surface uses browser geometry and
 * input, with no remote script, continuously running layout, or graph-data ownership. */
export class CitationGraphSvg implements FlowSource {
  readonly svg: SVGSVGElement;
  /** The light over this drawing while it is shown; it hears of every change
   * of the camera, the size, the selection and the geometry. */
  flow?: FlowSource["flow"];
  /** The places on the year rings and those in Free, side by side. */
  private points = new Map<string, GraphPoint>();
  private freePoints = new Map<string, GraphPoint>();
  /** The works dragged in Free while its places are not final. */
  private readonly freeDragged = new Set<string>();
  /** The works dragged on the half rings, whose other places follow from the
   * accepted lists alone. */
  private readonly ringDragged = new Set<string>();
  /** The halves of the last drawing. */
  private sides?: ReadonlyMap<string, GraphSide>;
  /** Free's places were made after the first read ended, and stay. */
  private freeSettled = false;
  private layout: MapLayout = "rings";
  private shownWorld: GraphCamera = {
    x: -500,
    y: -350,
    width: 1000,
    height: 700,
  };
  private projection?: GraphProjection;
  private root = "";
  private selected?: string;
  private labels = new Map<string, string>();
  private titles = new Map<string, string>();
  private highlights = new Set<string>();
  private rings: GraphRing[] = [];
  private options: GraphRenderOptions = {};
  private nodeGroups = new Map<string, SVGElement>();
  private coreMarkers = new Map<string, SVGElement>();
  /** Each drawn edge and its ends, so the screen-measured geometry can be
   * refreshed without rebuilding the drawing. */
  private edgeLines: {
    readonly path: SVGElement;
    readonly hit: SVGElement;
    readonly citing: string;
    readonly referenced: string;
    /** Its relation to the star, in a Map of both relations: its colour. */
    readonly star?: "up" | "down";
    /** What the path draws, in graph units. */
    curve?: GraphEdgeCurve;
  }[] = [];
  private incidentEdges = new Map<string, typeof this.edgeLines>();
  private relatedEdges = new Set<(typeof this.edgeLines)[number]>();
  private foregroundNodes = new Set<string>();
  private layers?: {
    hits: SVGElement;
    backgroundEdges: SVGElement;
    backgroundNodes: SVGElement;
    foregroundNodes: SVGElement;
    foregroundEdges: SVGElement;
    coreMarkers: SVGElement;
  };
  private arrowMarkers: SVGElement[] = [];
  /** Every node's drawn radius in screen pixels, which the edges' gaps
   * and the node shapes both read. */
  private radii = new Map<string, number>();
  /** The top of this graph's citation scale: its own highest count. */
  private citationMaximum = 0;
  private lastScale = 0;
  private typographyScale = 1;
  private readonly stopTypography: () => void;
  private geometryDirty = true;
  private ringTexts: {
    label: SVGElement;
    guide: SVGElement;
    ring: GraphRing;
  }[] = [];
  private fitted = false;
  /** The reader has panned or zoomed since the last fit. */
  readerView = false;
  private drag?: {
    pointerId: number;
    /** The node being moved; the root never is. */
    id?: string;
    /** The node under the pointer at press, selected by a click. */
    pressed?: string;
    x: number;
    y: number;
    start: GraphPoint;
    moved: boolean;
  };
  private suppressClick = false;
  private tabEntry?: { backward: boolean; at: number };
  private readonly recordTab = (raw: Event) => {
    const event = raw as KeyboardEvent;
    this.tabEntry =
      event.key === "Tab"
        ? { backward: event.shiftKey, at: Date.now() }
        : undefined;
  };

  constructor(
    private readonly document: Document,
    /** A node was chosen. `card` is true only for the gesture that asks
     * for its details — a right-click or the context-menu key (user
     * decision 2026-09-24): an ordinary click reads the graph, so it
     * selects and colours the node's relations and draws nothing over
     * them. An empty id clears the selection. */
    private readonly select: (id: string, card?: boolean) => void,
    /** The reader let go of a work or of the canvas. */
    private readonly dropped?: () => void,
  ) {
    this.svg = this.create("svg");
    this.typographyScale = nativeTypographyScale(document);
    this.stopTypography = observeNativeTypography(document, () => {
      this.typographyScale = nativeTypographyScale(document);
      // A retained, hidden Map has zero dimensions. Update only labels using
      // its last drawing scale; never replace node transforms with scale(1).
      this.applyRingTypography(1 / (this.lastScale || this.scale()));
    });
    this.document.addEventListener("keydown", this.recordTab, true);
    this.svg.addEventListener("focusin", (raw: Event) => {
      const event = raw as FocusEvent;
      const entry = this.tabEntry;
      this.tabEntry = undefined;
      if (
        !entry ||
        Date.now() - entry.at > 100 ||
        (event.relatedTarget && this.svg.contains(event.relatedTarget as Node))
      )
        return;
      const ordered = [...this.nodeGroups.values()];
      const target = entry.backward ? ordered.at(-1) : ordered[0];
      if (target && event.target !== target)
        target.focus({ preventScroll: true });
    });
    this.svg.setAttribute("role", "group");
    this.svg.setAttribute("data-map-lines", "arrows");
    this.svg.addEventListener(
      "wheel",
      (rawEvent) => {
        const event = rawEvent as WheelEvent;
        // The wheel zooms anywhere in the frame: the pane is the frame
        // alone and nothing scrolls behind it (user decision 2026-09-24,
        // retiring the stream and its Shift-to-scroll exception).
        event.preventDefault();
        if (this.drag) return;
        const point = this.point(event.clientX, event.clientY);
        const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
        if (
          this.camera.width * factor < 200 ||
          this.camera.width * factor > 20000
        )
          return;
        this.camera = {
          x: point.x + (this.camera.x - point.x) * factor,
          y: point.y + (this.camera.y - point.y) * factor,
          width: this.camera.width * factor,
          height: this.camera.height * factor,
        };
        this.readerView = true;
      },
      { passive: false },
    );
    this.svg.addEventListener("pointerdown", (rawEvent) => {
      const event = rawEvent as PointerEvent;
      if (event.button !== 0 || this.drag) return;
      const target =
        (event.target as Element)
          .closest("[data-map-node]")
          ?.getAttribute("data-map-node") ?? undefined;
      // The root is the rings' centre and cannot be moved off it: dragging
      // it pans the canvas like the background (user review 2026-09-23).
      const id = target === this.root ? undefined : target;
      this.drag = {
        pointerId: event.pointerId,
        id,
        pressed: target,
        x: event.clientX,
        y: event.clientY,
        start: id
          ? this.places.get(id)!
          : { x: this.camera.x, y: this.camera.y },
        moved: false,
      };
      this.suppressClick = false;
      try {
        this.svg.setPointerCapture(event.pointerId);
      } catch {
        this.endDrag();
      }
    });
    this.svg.addEventListener("pointermove", (rawEvent) => {
      const event = rawEvent as PointerEvent;
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!(event.buttons & 1)) {
        this.drop();
        return;
      }
      const matrix = this.svg.getScreenCTM();
      const dx = (event.clientX - drag.x) / (matrix?.a || 1);
      const dy = (event.clientY - drag.y) / (matrix?.d || 1);
      if (
        Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) >
        4
      )
        drag.moved = true;
      if (!drag.moved) return;
      if (drag.id) {
        // On the rings a node's distance from the root is its year: a drag
        // slides it along its ring (user review 2026-09-23), never off it.
        const rootPoint = this.points.get(this.root);
        const side = this.sides?.get(drag.id);
        if (this.layout === "rings" && rootPoint && side) {
          this.dragOnHalf(
            drag.id,
            side,
            rootPoint,
            this.point(event.clientX, event.clientY),
          );
        } else if (
          this.layout === "rings" &&
          rootPoint &&
          drag.id !== this.root
        ) {
          const radius = Math.hypot(
            drag.start.x - rootPoint.x,
            drag.start.y - rootPoint.y,
          );
          const pointer = this.point(event.clientX, event.clientY);
          const angle = Math.atan2(
            pointer.y - rootPoint.y,
            pointer.x - rootPoint.x,
          );
          this.points.set(drag.id, {
            x: rootPoint.x + radius * Math.cos(angle),
            y: rootPoint.y + radius * Math.sin(angle),
          });
        } else {
          const x = drag.start.x + dx;
          const gap = side && freeGap(this.places.size);
          this.places.set(drag.id, {
            x: !gap
              ? x
              : side === "left"
                ? Math.min(-gap, x)
                : Math.max(gap, x),
            y: drag.start.y + dy,
          });
          if (this.layout === "free") this.freeDragged.add(drag.id);
        }
        // Moving one body changes only its transform and incident edges.
        // Rebuilding the SVG here costs a whole graph per pointer event.
        const point = this.places.get(drag.id)!;
        this.nodeGroups
          .get(drag.id)
          ?.setAttribute(
            "transform",
            `translate(${point.x},${point.y}) scale(${1 / this.scale()})`,
          );
        this.coreMarkers
          .get(drag.id)
          ?.setAttribute(
            "transform",
            `translate(${point.x},${point.y}) scale(${1 / this.scale()})`,
          );
        this.applyEdgeGeometry(drag.id);
      } else {
        this.camera = {
          ...this.camera,
          x: drag.start.x - dx,
          y: drag.start.y - dy,
        };
        this.readerView = true;
      }
    });
    this.svg.addEventListener("pointerup", (rawEvent) => {
      const event = rawEvent as PointerEvent;
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      this.drop();
      // A click on a node selects it; a click on the empty canvas clears
      // the selection (user decision 2026-09-23).
      if (!drag.moved) this.select(drag.pressed ?? "");
    });
    for (const type of ["pointercancel", "lostpointercapture"])
      this.svg.addEventListener(type, (rawEvent: Event) => {
        if (this.drag?.pointerId === (rawEvent as PointerEvent).pointerId)
          this.drop();
      });
    this.svg.addEventListener("click", (event) => {
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      const id = (event.target as Element)
        .closest("[data-map-node]")
        ?.getAttribute("data-map-node");
      if (id) this.select(id);
    });
    this.svg.addEventListener("keydown", (rawEvent) => {
      const event = rawEvent as KeyboardEvent;
      if (event.key === "Tab") {
        const id = (event.target as Element).getAttribute("data-map-node");
        const ordered = [...this.nodeGroups.values()];
        const index = ordered.findIndex(
          (node) => node.getAttribute("data-map-node") === id,
        );
        if (index >= 0) {
          const next = ordered[index + (event.shiftKey ? -1 : 1)];
          if (next) {
            event.preventDefault();
            next.focus({ preventScroll: true });
          } else {
            // Preserve native entry/exit from the graph while paint order changes.
            // Temporarily remove its other nodes from the native tab sequence.
            for (const node of ordered)
              if (node !== event.target) node.setAttribute("tabindex", "-1");
            try {
              event.preventDefault();
              Services.focus.moveFocus(
                this.document.defaultView as unknown as Parameters<
                  typeof Services.focus.moveFocus
                >[0],
                event.target as unknown as Element,
                event.shiftKey
                  ? Services.focus.MOVEFOCUS_BACKWARD!
                  : Services.focus.MOVEFOCUS_FORWARD!,
                0,
              );
            } finally {
              for (const node of ordered) node.setAttribute("tabindex", "0");
              this.tabEntry = undefined;
            }
          }
        }
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") return;
      const id = (event.target as Element).getAttribute("data-map-node");
      if (id) {
        event.preventDefault();
        this.select(id);
      }
    });
    // The details gesture: a right-click, or the context-menu key on a
    // focused node, which Gecko delivers as the same event. It never opens
    // a native menu over the graph.
    this.svg.addEventListener("contextmenu", (event) => {
      const id = (event.target as Element)
        .closest("[data-map-node]")
        ?.getAttribute("data-map-node");
      if (!id) return;
      event.preventDefault();
      this.select(id, true);
    });
  }

  /** The places of the layout shown. */
  private get places(): Map<string, GraphPoint> {
    return this.layout === "free" ? this.freePoints : this.points;
  }

  get camera(): GraphCamera {
    return this.shownWorld;
  }

  set camera(camera: GraphCamera) {
    this.shownWorld = camera;
    this.viewBox();
  }

  render(
    scope: GraphProjection,
    visible: GraphProjection,
    root: string,
    selected: string | undefined,
    labels: Map<string, string>,
    highlights: Set<string>,
    titles = new Map<string, string>(),
    options: GraphRenderOptions = {},
  ): void {
    // Provisional presentation guards, not claims of measured native-host capacity.
    if (scope.nodes.length > MAX_DRAWN_NODES || visible.edges.length > 2000)
      throw new GraphRenderingLimit();
    const layout = options.layout ?? "rings";
    this.changeSides(options.sides);
    if (
      this.drag?.id &&
      (layout !== this.layout ||
        !visible.nodes.some((n) => n.id === this.drag!.id))
    )
      this.endDrag();
    this.layout = layout;
    const parents = options.parents ?? new Map<string, string>();
    const layoutScope = options.layoutScope ?? scope;
    const layoutNodes: GraphLayoutNode[] = layoutScope.nodes.map((n) => ({
      id: n.id,
      depth: n.depth,
      parent: parents.get(n.id),
      date: n.metadata?.publicationDate ?? undefined,
      side: options.sides?.get(n.id),
    }));
    const rootYear =
      options.rootYear ??
      graphYear(
        layoutScope.nodes.find((n) => n.id === root)?.metadata
          ?.publicationDate ?? undefined,
      );
    // The scale's top is the whole scope's highest count, not the visible
    // projection's, so hiding a work with a filter cannot move it.
    this.citationMaximum = graphCitationMaximum(
      layoutScope.nodes.map((node) => node.metadata?.citedByCount),
    );
    this.options = { ...options, layoutScope, parents };
    this.projection = visible;
    this.root = root;
    if (layout === "free") {
      this.rings = [];
      this.placeFree();
    } else {
      this.rings = graphRings(
        layoutNodes,
        root,
        rootYear,
        options.yearOrder,
        this.typographyScale,
      );
      this.points = placeGraphNodes(
        layoutNodes,
        root,
        options.sides
          ? new Map(
              [...this.points].filter(
                ([id]) => id === root || this.ringDragged.has(id),
              ),
            )
          : this.points,
        rootYear,
        options.yearOrder,
        this.rings,
      );
    }
    this.selected = selected;
    this.labels = labels;
    this.titles = titles;
    this.highlights = highlights;
    if (!this.fitted && scope.nodes.length > 1) {
      this.fit();
      this.fitted = true;
    }
    this.draw();
  }

  /** A work that changes halves has no place yet in the new one. */
  private changeSides(sides: GraphRenderOptions["sides"]): void {
    for (const [id, side] of this.sides ?? []) {
      if (sides?.get(id) === side) continue;
      if (this.drag?.id === id) this.endDrag();
      this.ringDragged.delete(id);
      this.freeDragged.delete(id);
      this.points.delete(id);
      this.freePoints.delete(id);
    }
    this.sides = sides;
  }

  /** Slides a work along its half ring; beyond an end it stays there. */
  private dragOnHalf(
    id: string,
    side: GraphSide,
    root: GraphPoint,
    to: GraphPoint,
  ): void {
    const from = this.points.get(id)!;
    const radius = Math.hypot(from.x - root.x, from.y - root.y);
    const ring = this.rings.find(
      ({ half, radius: own }) =>
        half?.side === side && Math.abs(own - radius) < 1e-3,
    );
    if (!ring) return;
    const angle = halfAngle(
      ring.half!,
      to.x - root.x,
      to.y - root.y,
      halfAngle(ring.half!, from.x - root.x, from.y - root.y),
    );
    this.points.set(id, halfPoint(root, radius, side, angle));
    this.ringDragged.add(id);
  }

  /**
   * Places the works of the loaded graph in Free, by its accepted relations
   * and never by what is shown. Until the first read ends each drawing places
   * them anew around those the reader dragged, so that the end does not depend
   * on the order in which answers arrived; from then on, and while a work is
   * being dragged, a work that has a place keeps it. A graph of more than
   * `MAX_DRAWN_NODES` works places those drawn, and never anew.
   */
  private placeFree(): void {
    const { root, options } = this;
    const loaded = options.layoutScope!;
    const large = loaded.nodes.length > MAX_DRAWN_NODES;
    const keep = this.freeSettled || large || Boolean(this.drag?.id);
    const shown = new Set(this.projection!.nodes.map((node) => node.id));
    const fixed = new Map<string, GraphPoint>();
    const nodes: { id: string; parent?: string; side?: GraphSide }[] = [];
    for (const { id } of loaded.nodes) {
      const point = this.freePoints.get(id);
      const kept = point && (keep || this.freeDragged.has(id));
      if (kept) fixed.set(id, point);
      if (kept || !large || shown.has(id) || id === root)
        nodes.push({
          id,
          parent: options.parents?.get(id),
          side: options.sides?.get(id),
        });
    }
    this.freePoints = placeFreeNodes(nodes, loaded.edges, root, fixed);
    if (!options.settling && !this.drag?.id) this.freeSettled = true;
  }

  /** The whole graph in the surface, or only the works named: the camera is
   * fitted to their points, then widened by the largest node's screen size at
   * that scale. The room at the bottom stays free of them, so that a footer that
   * comes covers none; it is given in pixels of the screen. */
  fit(ids?: ReadonlySet<string>, room = 0): void {
    this.endDrag();
    const points = [...this.places]
      .filter(([id]) => !ids || ids.has(id))
      .map(([, point]) => point);
    if (!points.length) return;
    // The rings are part of the graph's extent (user review 2026-09-24:
    // the outermost ring must be whole and the graph centred both ways),
    // with room for the year label above the top of each ring. They reach
    // around works that are not among those named.
    const rootPoint = this.places.get(this.root);
    const reach = ids
      ? 0
      : Math.max(0, ...this.rings.map((ring) => ring.radius));
    const bounds = {
      left: Math.min(...points.map((p) => p.x), (rootPoint?.x ?? 0) - reach),
      top: Math.min(
        ...points.map((p) => p.y),
        (rootPoint?.y ?? 0) - reach - (reach ? 24 : 0),
      ),
      right: Math.max(...points.map((p) => p.x), (rootPoint?.x ?? 0) + reach),
      bottom: Math.max(...points.map((p) => p.y), (rootPoint?.y ?? 0) + reach),
    };
    // The camera never shrinks below 400×300 world units (a one-ring graph
    // is not blown up to fill the frame); the floor grows around the
    // graph's centre, not from its top-left corner (user review
    // 2026-09-24: a small graph sat in the left third of the frame).
    const frame = (pad: number) => {
      const width = Math.max(400, bounds.right - bounds.left + 2 * pad);
      const height = Math.max(300, bounds.bottom - bounds.top + 2 * pad);
      return {
        x: (bounds.left + bounds.right - width) / 2,
        y: (bounds.top + bounds.bottom - height) / 2,
        width,
        height,
      };
    };
    this.readerView = false;
    const { clientWidth, clientHeight } = this.svg;
    // A low surface keeps most of its height for the works.
    const left = clientHeight - Math.min(room, clientHeight / 4);
    const scaleOf = ({ width, height }: GraphCamera) =>
      clientWidth && clientHeight
        ? Math.min(clientWidth / width, left / height)
        : 1;
    const works = frame(24 + (MAX_NODE_RADIUS + 24) / scaleOf(frame(24)));
    this.camera = {
      ...works,
      height: works.height + (clientHeight - left) / scaleOf(works),
    };
  }

  /** Screen pixels per world unit under a camera and the current surface. */
  private scale(camera = this.camera): number {
    const width = this.svg.clientWidth,
      height = this.svg.clientHeight;
    if (!width || !height) return 1;
    return Math.min(width / camera.width, height / camera.height);
  }

  /** Nodes keep their screen size: each node group is scaled by the
   * inverse of the zoom, and ring labels take a matching font. */
  private applyScale(): void {
    const k = 1 / this.scale();
    for (const [id, group] of this.nodeGroups) {
      const point = this.places.get(id);
      if (!point) continue;
      const transform = `translate(${point.x},${point.y}) scale(${k})`;
      group.setAttribute("transform", transform);
      this.coreMarkers.get(id)?.setAttribute("transform", transform);
    }
    this.applyRingTypography(k);
  }

  private applyRingTypography(k: number): void {
    const rootPoint = this.points.get(this.root);
    for (const { label, guide, ring } of this.ringTexts) {
      const { half } = ring;
      const size = Math.min(
        RING_LABEL_SIZE * this.typographyScale * k,
        half?.label ?? Infinity,
      );
      const { style } = label as unknown as HTMLElement;
      style.fontSize = `${size}px`;
      style.strokeWidth = `${2 * RING_LABEL_HALO * k}px`;
      if (!rootPoint) continue;
      if (half) {
        // On its line, which begins past it.
        const { from, to } = halfLabelSpan(ring.key, size, k);
        const sign = half.side === "left" ? -1 : 1;
        label.setAttribute("x", String(rootPoint.x + sign * from));
        label.setAttribute("y", String(rootPoint.y - ring.radius));
        const past = Math.asin(Math.min(1, to / ring.radius));
        const start = halfPoint(rootPoint, ring.radius, half.side, past);
        guide.setAttribute(
          "d",
          `M ${start.x} ${start.y} A ${ring.radius} ${ring.radius} 0 0 ${half.side === "left" ? 0 : 1} ${rootPoint.x} ${rootPoint.y + ring.radius}`,
        );
        continue;
      }
      label.setAttribute(
        "y",
        String(
          rootPoint.y - ring.radius - RING_LABEL_GAP * this.typographyScale * k,
        ),
      );
    }
  }

  /** The default view around the root: it at the centre of the surface at
   * the opening scale; positions are untouched (doc/archive/MAP_REGION_PLAN.md). */
  center(): void {
    this.endDrag();
    const point = this.places.get(this.root);
    if (!point) return;
    this.camera = {
      x: point.x - 500,
      y: point.y - 350,
      width: 1000,
      height: 700,
    };
  }

  /** The surface changed size: the world point at its centre and the scale
   * stay, so the graph neither jumps nor re-fits on its own. */
  resized(
    previous: { width: number; height: number },
    next: { width: number; height: number },
  ): void {
    if (!next.width || !next.height) return;
    if (!previous.width || !previous.height) {
      // The first measurement leaves the camera alone but changes the
      // scale, so the screen-measured geometry has to follow.
      this.geometryDirty = true;
      this.viewBox();
      return;
    }
    const c = this.camera;
    const width = (c.width * next.width) / previous.width;
    const height = (c.height * next.height) / previous.height;
    this.camera = {
      x: c.x + (c.width - width) / 2,
      y: c.y + (c.height - height) / 2,
      width,
      height,
    };
  }

  retainedView(): unknown {
    return {
      points: [...this.points],
      freePoints: [...this.freePoints],
      camera: this.camera,
      fitted: this.fitted,
    };
  }

  /** Transfer positions only for unambiguous identity successors; keep the camera. */
  reconcileNodes(resolve: (id: string) => string | undefined): void {
    if (this.drag?.id && resolve(this.drag.id) !== this.drag.id) this.endDrag();
    const transfer = (points: ReadonlyMap<string, GraphPoint>) => {
      const next = new Map<string, GraphPoint>();
      const dragged =
        points === this.freePoints ? this.freeDragged : this.ringDragged;
      // A surviving remote identity keeps its own position before merged copies.
      for (const [id, point] of points)
        if (resolve(id) === id) next.set(id, point);
      for (const [id, point] of points) {
        const successor = resolve(id);
        if (successor && !next.has(successor)) {
          next.set(successor, point);
          if (dragged.has(id)) dragged.add(successor);
        }
      }
      return next;
    };
    this.points = transfer(this.points);
    this.freePoints = transfer(this.freePoints);
  }

  /** Drop DOM/projection references while keeping the bounded layout and camera. */
  suspend(): void {
    this.endDrag();
    this.projection = undefined;
    this.labels.clear();
    this.titles.clear();
    this.highlights.clear();
    this.nodeGroups = new Map();
    this.coreMarkers.clear();
    this.ringTexts = [];
    this.edgeLines = [];
    this.incidentEdges.clear();
    this.relatedEdges.clear();
    this.foregroundNodes.clear();
    this.layers = undefined;
    this.arrowMarkers = [];
    this.radii.clear();
    this.options = {};
    this.svg.replaceChildren();
  }

  /** Final closure/eviction releases positions as well as the temporary drawing. */
  dispose(): void {
    this.stopTypography();
    this.document.removeEventListener("keydown", this.recordTab, true);
    this.tabEntry = undefined;
    this.suspend();
    this.points.clear();
    this.freePoints.clear();
    this.freeDragged.clear();
    this.ringDragged.clear();
    this.sides = undefined;
    this.selected = undefined;
    this.root = "";
  }

  private point(x: number, y: number): GraphPoint {
    const point = this.svg.createSVGPoint();
    point.x = x;
    point.y = y;
    const matrix = this.svg.getScreenCTM();
    return matrix ? point.matrixTransform(matrix.inverse()) : point;
  }
  private endDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    this.suppressClick = true;
    if (this.svg.hasPointerCapture(drag.pointerId))
      this.svg.releasePointerCapture(drag.pointerId);
  }

  /** The reader let go. While Free's places are not final the graph is placed
   * anew at once, and not with the next filter or Year the reader chooses. */
  private drop(): void {
    const work = this.drag?.id;
    this.endDrag();
    if (work && this.layout === "free" && !this.freeSettled) {
      this.placeFree();
      this.draw();
    }
    this.dropped?.();
  }

  get dragging(): boolean {
    return Boolean(this.drag);
  }

  flowScene(): FlowScene {
    const { selected, camera } = this;
    const width = this.svg.clientWidth,
      height = this.svg.clientHeight;
    const scale = this.scale();
    // The view box is centred in the surface (`xMidYMid meet`).
    const left = (width - camera.width * scale) / 2,
      top = (height - camera.height * scale) / 2;
    const place = ({ x, y }: GraphPoint): GraphPoint => ({
      x: left + (x - camera.x) * scale,
      y: top + (y - camera.y) * scale,
    });
    const distance = (a: GraphPoint, b: GraphPoint) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    return {
      width,
      height,
      selected,
      tracks: this.edgeLines.map(({ citing, referenced, curve, star }) => {
        const drawn = curve && {
          start: place(curve.start),
          control: place(curve.control),
          end: place(curve.end),
        };
        return {
          key: `${referenced}->${citing}`,
          source: referenced,
          target: citing,
          curve: drawn,
          // A shallow quadratic's length, from its chord and its legs.
          length: drawn
            ? (2 * distance(drawn.start, drawn.end) +
                distance(drawn.start, drawn.control) +
                distance(drawn.control, drawn.end)) /
              3
            : 0,
          related: citing === selected || referenced === selected,
          tint: star,
        };
      }),
      bodies: [...this.nodeGroups.keys()].flatMap((id) => {
        const point = this.places.get(id);
        const radius = this.radii.get(id) ?? MIN_NODE_RADIUS;
        return point
          ? [
              {
                ...place(point),
                radius: this.options.unread?.has(id)
                  ? radius * BREATH_SWELL
                  : radius,
              },
            ]
          : [];
      }),
    };
  }
  private viewBox(): void {
    const c = this.camera;
    this.svg.setAttribute("viewBox", `${c.x} ${c.y} ${c.width} ${c.height}`);
    this.svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    this.flow?.refresh();
    // Only the scale changes the screen-measured geometry, so panning and
    // resizing — which both keep it — skip the work; a fresh drawing asks
    // for it through the dirty flag, and an unmeasured surface keeps
    // asking until it has a size.
    const measured = Boolean(this.svg.clientWidth && this.svg.clientHeight);
    const scale = this.scale();
    if (!this.geometryDirty && measured && scale === this.lastScale) return;
    if (scale !== this.lastScale)
      this.svg.style.setProperty("--map-edge-blur", `${0.45 / scale}px`);
    this.geometryDirty = !measured;
    this.lastScale = scale;
    this.applyScale();
    this.applyEdgeGeometry();
  }

  /** The edges' ends and the arrowheads are measured in screen pixels and
   * converted through the current scale (user review 2026-09-24): a line
   * stops the same distance outside its target node whatever the zoom or
   * the graph's size, where the fixed graph-unit trims it replaced left a
   * four-node graph's arrows floating far from their nodes and reversed
   * the shortest edges. */
  private applyEdgeGeometry(movedNode?: string): void {
    const unit = 1 / this.scale();
    for (const line of this.edgeLines) {
      if (
        movedNode &&
        line.citing !== movedNode &&
        line.referenced !== movedNode
      )
        continue;
      // The arrow follows the citation forward in time (user decision
      // 2026-09-24): it leaves the work that was cited and points at the
      // work that cites it, so a Citations Map's arrows spread out of the
      // core paper into what picked it up, and a References Map's flow
      // inward from what it was built on. The drawn line therefore runs
      // referenced to citing, and the measured gap is the citing node's.
      const a = this.places.get(line.referenced),
        b = this.places.get(line.citing);
      const gap =
        ((this.radii.get(line.citing) ?? MIN_NODE_RADIUS) + EDGE_GAP) * unit;
      const startGap =
        ((this.radii.get(line.referenced) ?? MIN_NODE_RADIUS) + EDGE_GAP) *
        unit;
      line.curve =
        a && b
          ? graphEdgeCurve(a, b, gap, MAX_BOW * unit, startGap)
          : undefined;
      const d = graphEdgePathData(line.curve);
      line.path.setAttribute("d", d);
      line.path.classList.toggle("map-edge-hidden", !d);
      line.hit.setAttribute("d", d);
      line.hit.classList.toggle("map-edge-hidden", !d);
    }
    this.flow?.refresh();
    if (movedNode) return;
    for (const marker of this.arrowMarkers) {
      marker.setAttribute("markerWidth", String(ARROW_SIZE * unit));
      marker.setAttribute("markerHeight", String(ARROW_SIZE * unit));
    }
  }
  /** Reuse the drawing while updating both relation classes and paint order. */
  setSelection(selected: string | undefined): void {
    if (this.selected === selected) return;
    this.selected = selected;
    this.applySelection();
    this.flow?.refresh();
  }

  private applySelection(): void {
    const selected = this.selected;
    const layers = this.layers;
    if (!layers) return;
    const active = this.document.activeElement;
    const neighbors = new Set<string>();
    const nextEdges = new Set(
      selected ? (this.incidentEdges.get(selected) ?? []) : [],
    );
    for (const line of this.relatedEdges) {
      if (nextEdges.has(line)) continue;
      line.path.classList.remove("map-related");
      this.colourLine(line, line.star);
      layers.backgroundEdges.append(line.path);
    }
    for (const line of nextEdges) {
      const up = line.citing === selected;
      const down = line.referenced === selected;
      if (up) neighbors.add(line.referenced);
      if (down) neighbors.add(line.citing);
      line.path.classList.add("map-related");
      this.colourLine(line, line.star ?? (up ? "up" : "down"));
      if (!this.relatedEdges.has(line))
        layers.foregroundEdges.append(line.path);
    }
    this.relatedEdges = nextEdges;
    layers.backgroundEdges.toggleAttribute(
      "data-map-selected",
      Boolean(selected),
    );
    const nextForeground = new Set(neighbors);
    if (selected && this.nodeGroups.has(selected)) nextForeground.add(selected);
    for (const [id, group] of this.nodeGroups) {
      group.classList.toggle("map-selected", id === selected);
      group.classList.toggle(
        "map-dim",
        Boolean(selected) && !nextForeground.has(id),
      );
      group.classList.toggle("map-foreground", nextForeground.has(id));
    }
    // Fixed layers preserve paint order without reparenting every hit target,
    // edge and body on each selection. Only changed neighbours move.
    const move = (id: string, element: SVGElement, layer: SVGElement) => {
      layer.append(element);
      // Reparenting in older Gecko can restart CSS animations. Rejoin the
      // wall-clock phase instead of flashing each moved unread node.
      for (const moving of element.querySelectorAll(
        ".map-breath, .map-alert-glow",
      ))
        this.breathe(moving as unknown as SVGElement, id);
    };
    for (const id of this.foregroundNodes)
      if (!nextForeground.has(id)) {
        const group = this.nodeGroups.get(id);
        if (group) move(id, group, layers.backgroundNodes);
      }
    for (const id of nextForeground)
      if (!this.foregroundNodes.has(id)) {
        const group = this.nodeGroups.get(id);
        if (group) move(id, group, layers.foregroundNodes);
      }
    this.foregroundNodes = nextForeground;
    // Native DOM moves can release focus; retain the user's active node only.
    if (
      active &&
      active !== this.document.activeElement &&
      this.svg.contains(active)
    )
      (active as unknown as SVGElement).focus({ preventScroll: true });
  }
  private colourLine(
    { path }: (typeof this.edgeLines)[number],
    colour: "up" | "down" | undefined,
  ): void {
    path.setAttribute(
      "marker-end",
      `url(#map-arrow${colour ? `-${colour}` : ""})`,
    );
    path.classList.toggle("map-edge-up", colour === "up");
    path.classList.toggle("map-edge-down", colour === "down");
  }
  /** The phase of a breath, carried across redraws: an unread work's own, or
   * the one the core ticks share. */
  private breathe(element: SVGElement, unread?: string): void {
    const style = (element as SVGElement & { style: CSSStyleDeclaration })
      .style;
    const period = unread ? BREATH_PERIOD_MS : RETICLE_PERIOD_MS;
    const phase = unread ? graphHash(unread) : 0;
    style.animationDuration = `${period}ms`;
    style.animationDelay = `${-((Date.now() + phase) % period)}ms`;
  }
  private create(tag: "svg"): SVGSVGElement;
  private create(tag: string): SVGElement;
  private create(tag: string): SVGElement {
    // Gecko's sandbox typings omit the SVG tag map although chrome supports SVG.
    return this.document.createElementNS(
      "http://www.w3.org/2000/svg",
      tag,
    ) as unknown as SVGElement;
  }
  private draw(): void {
    if (!this.projection) return;
    const active = this.document.activeElement?.getAttribute("data-map-node");
    this.svg.replaceChildren();
    this.incidentEdges.clear();
    this.relatedEdges.clear();
    this.foregroundNodes.clear();
    this.coreMarkers.clear();
    // One arrowhead per edge colour (user review 2026-09-24: the head
    // matches its line): plain, the selected node's, upstream, downstream.
    const defs = this.create("defs");
    this.arrowMarkers = [];
    for (const suffix of [
      // The plain head takes the plain edge's own grey; it used to take
      // currentColor, which is a different grey in this window. The
      // "related" head was never referenced: a related edge is always the
      // selection's upstream or downstream.
      // Semantic materials inherit from the Map surface, including defs.
      "",
      "-up",
      "-down",
    ] as const) {
      const marker = this.create("marker"),
        arrow = this.create("path");
      marker.id = `map-arrow${suffix}`;
      marker.setAttribute("viewBox", "0 0 10 10");
      // The tip is the path's own end point (refX at the viewBox's right
      // edge), so trimming the line by the node's radius puts the tip
      // exactly there. userSpaceOnUse frees the head from the stroke
      // width, and `applyEdgeGeometry` keeps it at ARROW_SIZE screen
      // pixels whatever the zoom, like the nodes (user review
      // 2026-09-24: it used to grow and shrink while they did not).
      marker.setAttribute("refX", "10");
      marker.setAttribute("refY", "5");
      marker.setAttribute("markerUnits", "userSpaceOnUse");
      marker.setAttribute("orient", "auto");
      arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
      // The plain head alone has a tint of its own: the palette's.
      arrow.setAttribute(
        "fill",
        `var(--map-${suffix ? `edge${suffix}` : "arrow"})`,
      );
      marker.append(arrow);
      defs.append(marker);
      this.arrowMarkers.push(marker);
    }
    // Two gradients every body shares, in object bounding box units so
    // one definition serves every size (user decision 2026-09-24, the
    // sphere model): the light that makes a disc read as a ball, and the
    // atmosphere that says the work is yours.
    const light = this.create("radialGradient");
    light.id = "map-sphere-light";
    light.setAttribute("cx", "0.35");
    light.setAttribute("cy", "0.32");
    light.setAttribute("r", "0.75");
    // Gentle on purpose: the body's own colour has to carry the scale, so
    // the highlight only has to say "ball".
    for (const [offset, color, opacity] of [
      ["0%", "var(--map-light)", "0.28"],
      ["45%", "var(--map-light)", "0.05"],
      ["100%", "var(--map-shade)", "0.22"],
    ] as const) {
      const stop = this.create("stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", color);
      stop.setAttribute("stop-opacity", opacity);
      light.append(stop);
    }
    defs.append(light);
    const air = this.create("radialGradient");
    air.id = "map-atmosphere";
    // The bright band sits clear of the body rather than on its rim, so
    // it reads as an atmosphere and not as a blur of the body. At the
    // rim it was nearly lost against a bright, much cited body, which is
    // where knowing you hold the work matters most.
    for (const [offset, opacity] of [
      ["62%", "0"],
      [`${ATMOSPHERE_BAND * 100}%`, "0.45"],
      ["100%", "0"],
    ] as const) {
      const stop = this.create("stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", "var(--map-air)");
      stop.setAttribute("stop-opacity", opacity);
      air.append(stop);
    }
    defs.append(air);
    // The unread glow: a light close around the body that fades outwards.
    // Gold rather than the coral it began as (user review 2026-09-25): on a
    // near-black sky brightness is what carries, and the coral measured
    // about half the gold's. Gold rather than white because the atmosphere
    // is white, and two whites on one body cannot be told apart.
    //
    // The stops run from just under the body's edge to the glow's reach;
    // each glow has a gradient of its own that says where that is for its
    // radius and takes these stops. The clear shoulder under the body keeps
    // the glow from shining through one that a selection makes translucent.
    const alert = this.create("radialGradient");
    alert.id = "map-alert";
    for (const [offset, color, opacity] of [
      ["0%", "var(--map-alert-shoulder)", "0"],
      ["0%", "var(--map-alert-shoulder)", "0"],
      ["1%", "var(--map-alert)", "1"],
      ["45%", "var(--map-alert)", "0.47"],
      ["100%", "var(--map-alert)", "0"],
    ] as const) {
      const stop = this.create("stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", color);
      stop.setAttribute("stop-opacity", opacity);
      alert.append(stop);
    }
    defs.append(alert);
    this.svg.append(defs);
    // The year rings around the root's point, each labelled at the top;
    // drawn behind the edges (doc/archive/MAP_REGION_PLAN.md).
    const rootPoint = this.points.get(this.root);
    this.nodeGroups = new Map();
    this.ringTexts = [];
    if (rootPoint)
      for (const ring of this.rings) {
        const guide = this.create(ring.half ? "path" : "circle");
        guide.setAttribute("class", "map-ring");
        if (ring.half) guide.setAttribute("data-map-half", ring.half.side);
        else {
          guide.setAttribute("cx", String(rootPoint.x));
          guide.setAttribute("cy", String(rootPoint.y));
          guide.setAttribute("r", String(ring.radius));
        }
        guide.setAttribute("data-map-ring", ring.key);
        guide.setAttribute("vector-effect", "non-scaling-stroke");
        this.svg.append(guide);
        const label = this.create("text");
        label.setAttribute("class", "map-ring-label");
        if (ring.half) label.classList.add(`map-half-${ring.half.side}`);
        else label.setAttribute("x", String(rootPoint.x));
        label.textContent =
          ring.key === "?" ? (this.options.undatedLabel ?? "?") : ring.key;
        this.ringTexts.push({ label, guide, ring });
      }
    const layers = {
      hits: this.create("g"),
      backgroundEdges: this.create("g"),
      backgroundNodes: this.create("g"),
      foregroundNodes: this.create("g"),
      foregroundEdges: this.create("g"),
      coreMarkers: this.create("g"),
    };
    layers.hits.setAttribute("class", "map-edge-hits");
    layers.backgroundEdges.setAttribute("class", "map-background-edges");
    layers.backgroundNodes.setAttribute("class", "map-background-nodes");
    layers.foregroundNodes.setAttribute("class", "map-foreground-nodes");
    layers.foregroundEdges.setAttribute("class", "map-foreground-edges");
    // Core identity stays readable when its body becomes unrelated to the
    // selection. Markers do not intercept node or edge gestures.
    layers.coreMarkers.setAttribute("class", "map-core-markers");
    layers.coreMarkers.setAttribute("pointer-events", "none");
    this.svg.append(...Object.values(layers));
    // The years stand over the lines, whose crossing their outline in the
    // colour of the ground keeps off the figures, and under the bodies, so a
    // year can never cover a work (user decision 2026-09-24). It keeps clear of
    // them by sitting above its ring instead, which `applyScale` measures.
    layers.backgroundEdges.after(...this.ringTexts.map(({ label }) => label));
    this.layers = layers;
    // Every node's drawn radius, which the edges' gaps read before the
    // nodes themselves are drawn.
    // One floor for every body (user decision 2026-09-24): the sphere
    // shading needs MIN_NODE_RADIUS to read, and the core paper's old
    // separate floor happened to be the same number, so the last
    // deliberate exception in the node encoding is gone.
    this.radii = new Map(
      this.projection.nodes.map((node) => [
        node.id,
        graphNodeRadius(node.metadata?.citedByCount, this.citationMaximum),
      ]),
    );
    // The breath stops when too many bodies would flare at once.
    this.svg.setAttribute(
      "data-map-motion",
      (this.options.unread?.size ?? 0) > FLARE_LIMIT ? "off" : "on",
    );
    // The selected node's neighbourhood: what it cites (upstream) and what
    // cites it (downstream) in this graph; everything else steps back.
    // A root-to-base edge is an ordinary edge (user decision 2026-09-24,
    // reversing the same day's "the base membership already says it"): it
    // is the relation the map is named for, and hiding it at 0.08 opacity
    // left a References Map drawing none of the thirty-one references it
    // had read, with only the works' cross-citations visible.
    this.edgeLines = [];
    // Most edges share the same read timestamps. Locale formatting is
    // substantially more work than looking up an already formatted value.
    const evidenceDates = new Map<number, string>();
    const evidenceDate = (time: number): string => {
      let formatted = evidenceDates.get(time);
      if (formatted === undefined) {
        formatted = shownTime(time);
        evidenceDates.set(time, formatted);
      }
      return formatted;
    };
    for (const edge of this.projection.edges) {
      const path = this.create("path");
      const hit = this.create("path");
      hit.setAttribute("class", "map-edge-hit");
      hit.setAttribute("vector-effect", "non-scaling-stroke");
      // The geometry is screen-measured and set by `applyEdgeGeometry`,
      // which runs here through viewBox() and again whenever the zoom
      // changes the scale.
      const line = {
        path,
        hit,
        citing: edge.citing,
        referenced: edge.referenced,
        star:
          this.sides &&
          (edge.citing === this.root
            ? ("up" as const)
            : edge.referenced === this.root
              ? ("down" as const)
              : undefined),
      };
      this.edgeLines.push(line);
      for (const id of new Set([edge.citing, edge.referenced])) {
        const incident = this.incidentEdges.get(id) ?? [];
        incident.push(line);
        this.incidentEdges.set(id, incident);
      }
      path.setAttribute("class", "map-edge");
      path.classList.toggle("map-star-edge", Boolean(line.star));
      this.colourLine(line, line.star);
      path.setAttribute("vector-effect", "non-scaling-stroke");
      path.classList.toggle("map-disputed", edge.disputed);
      const title = this.create("title");
      // The glyph follows the drawn arrow: the cited work, then the
      // one that cites it.
      title.textContent = [
        edge.disputed ? this.options.disputedLabel : "",
        `${edge.referenced} → ${edge.citing}`,
        ...edge.evidence.map((e) => evidenceDate(e.retrievedAt)),
      ]
        .filter(Boolean)
        .join("\n");
      path.append(title);
      hit.append(title.cloneNode(true));
      layers.hits.append(hit);
      layers.backgroundEdges.append(path);
    }
    for (const node of this.projection.nodes) {
      const group = this.create("g"),
        circle = this.create("circle"),
        title = this.create("title");
      const full = this.titles.get(node.id) || node.metadata?.title || node.id;
      group.setAttribute("data-map-node", node.id);
      group.setAttribute("tabindex", "0");
      group.setAttribute("role", "button");
      group.setAttribute(
        "aria-label",
        this.options.accessibleLabel?.(node.id) ??
          `${full}; ${this.labels.get(node.id) || ""}`,
      );
      group.setAttribute("class", "map-node");
      const isRoot = node.id === this.root;
      group.classList.toggle("map-match", this.highlights.has(node.id));
      group.classList.toggle("map-root", isRoot);
      group.classList.toggle("map-deep", !isRoot && node.depth >= 2);
      const role = isRoot
        ? "main"
        : this.options.subCores?.has(node.id)
          ? "sub"
          : undefined;
      if (role) group.setAttribute("data-map-core-role", role);
      group.classList.toggle(
        "map-context-core",
        this.options.contextCores?.has(node.id) ?? false,
      );
      // A selection lights its own edges and dims what it does not touch;
      // it no longer repaints the neighbours' own marks (user decision
      // 2026-09-24), which fought the resting encoding. The selected
      // body itself keeps a contour, since it is the one the card and the
      // lit edges belong to.
      // No label. A node is a small sphere (user decision 2026-09-24,
      // replacing rings, a centre dot, a monitoring halo and a red star):
      // its size and its body colour are how often the work was cited, on
      // one scale read as a black body, and the marks around it are what
      // the work is to you. The words stay in the hover text, the
      // accessible label and the card.
      const monitored = this.options.monitored?.has(node.id) ?? false;
      const unread = this.options.unread?.has(node.id) ?? false;
      const inLibrary = this.options.memberships?.get(node.id) === "local";
      group.classList.toggle("map-monitored", monitored);
      group.classList.toggle("map-unread", unread);
      group.classList.toggle("map-local", inLibrary);
      const radius = this.radii.get(node.id) ?? MIN_NODE_RADIUS;
      title.textContent = this.options.tooltip?.(node.id) ?? full;
      group.append(title);
      const swollen = radius * BREATH_SWELL;
      const glowReach = swollen + GLOW_HIGH;
      // The atmosphere: absent for a work that is not yours, faint for a
      // copy in the library, bright for one you monitor. One ordered
      // channel in place of the dot and halo that marked the same bodies
      // twice. On an alerting body the channel drops to two steps, yours
      // or not (the stylesheet raises the faint step): beside a lit
      // glow the faint step cannot be told from the bright one, and
      // the question a new citation raises is whether you already hold
      // it, not whether you monitor it. The card still says which. It
      // stands still, its bright band just outside the glow's reach.
      const airRadius = unread
        ? (glowReach + GLOW_CLEARANCE) / ATMOSPHERE_BAND
        : radius * ATMOSPHERE_SCALE;
      const held = inLibrary || monitored;
      if (held) {
        const air = this.create("circle");
        air.setAttribute("r", String(airRadius));
        air.setAttribute("class", "map-atmosphere");
        group.append(air);
      }
      // The breath of a work that cites a monitored paper and has not been
      // read: its body swells while the glow around it lights up and
      // reaches further. Drawn at the high point, which is what stays when
      // nothing moves; the stylesheet shrinks it to the low one.
      if (unread) {
        const light = this.create("radialGradient");
        light.id = `map-alert-${this.nodeGroups.size}`;
        light.setAttribute("href", "#map-alert");
        light.setAttribute("fr", String((0.5 * 0.9 * swollen) / glowReach));
        defs.append(light);
        const glow = this.create("circle");
        glow.setAttribute("r", String(glowReach));
        glow.setAttribute("class", "map-alert-glow");
        glow.setAttribute("fill", `url(#${light.id})`);
        (glow as SVGElement & { style: CSSStyleDeclaration }).style.setProperty(
          "--map-glow-low",
          String((radius + GLOW_LOW) / glowReach),
        );
        this.breathe(glow, node.id);
        group.append(glow);
      }
      // The body breathes in an inner group, because applyScale() rewrites
      // the node group's own transform on every zoom and a CSS animation
      // there would take the zoom compensation with it.
      const shell = unread ? this.create("g") : group;
      if (shell !== group) {
        shell.setAttribute("class", "map-breath");
        this.breathe(shell, node.id);
      }
      // The body: a flat disc of the citation scale under the shared
      // light. A work whose count is unknown keeps the neutral fill,
      // because the bottom of an intensity scale would claim it was
      // barely cited.
      const citedByCount = node.metadata?.citedByCount;
      circle.setAttribute("r", String(radius));
      circle.setAttribute("class", "map-node-body");
      if (typeof citedByCount === "number")
        // An inline style, not a presentation attribute: the stylesheet's
        // neutral body would otherwise win, since any CSS rule outranks a
        // presentation attribute.
        (
          circle as unknown as SVGElement & { style: CSSStyleDeclaration }
        ).style.fill = graphCitationColor(citedByCount, this.citationMaximum);
      const sphere = this.create("g");
      sphere.setAttribute("class", "map-sphere");
      sphere.append(circle);
      const shading = this.create("circle");
      shading.setAttribute("r", String(radius));
      shading.setAttribute("class", "map-node-light");
      sphere.append(shading);
      // Light-theme dimming washes the opaque body rather than exposing edges
      // through it. Dark/forced-colour materials suppress this presentation.
      const wash = this.create("circle");
      wash.setAttribute("r", String(radius));
      wash.setAttribute("class", "map-node-wash");
      sphere.append(wash);
      const boundary = this.create("circle");
      boundary.setAttribute("r", String(radius - 0.4));
      boundary.setAttribute("class", "map-body-contour");
      sphere.append(boundary);
      shell.append(sphere);
      // State contours sit above lighting inside the same animated shell.
      for (const [name, inset] of [
        ["map-selection", 0.75],
        ["map-selection-inner", 1.7],
      ] as const) {
        const contour = this.create("circle");
        contour.setAttribute("r", String(radius - inset));
        contour.setAttribute("class", name);
        shell.append(contour);
      }
      if (shell !== group) group.append(shell);
      // One crisp set of ticks breathes, clear of the outermost light: a small
      // expansion and fade, with no overlapping wide strokes. Reduced-motion
      // users retain the resting ticks. Four are the Main Core, two on opposite
      // sides a sub-core: the shape tells them apart in every colour.
      if (role) {
        const reach = (unread && !held ? glowReach : airRadius) + RETICLE_GAP;
        const marker = this.create("g");
        marker.setAttribute("data-map-core-marker", node.id);
        const reticle = this.create("g");
        reticle.setAttribute("class", "map-reticle-breath");
        this.breathe(reticle);
        marker.append(reticle);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          ...(role === "main" ? [[0, -1] as const, [0, 1] as const] : []),
        ] as const) {
          const tick = this.create("line");
          tick.setAttribute("x1", String(dx * reach));
          tick.setAttribute("y1", String(dy * reach));
          tick.setAttribute("x2", String(dx * (reach + RETICLE_LENGTH)));
          tick.setAttribute("y2", String(dy * (reach + RETICLE_LENGTH)));
          tick.setAttribute("class", "map-reticle");
          reticle.append(tick);
        }
        layers.coreMarkers.append(marker);
        this.coreMarkers.set(node.id, marker);
      }
      layers.backgroundNodes.append(group);
      this.nodeGroups.set(node.id, group);
      if (active === node.id && this.document.hasFocus())
        group.focus({ preventScroll: true });
    }
    this.geometryDirty = true;
    this.applySelection();
    this.viewBox();
  }
}
