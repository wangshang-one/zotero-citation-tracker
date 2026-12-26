import {
  graphHash,
  type GraphEdgeCurve,
  type GraphPoint,
} from "./citationGraphLayout";

/** What the Lines menu offers beside Arrows, which is all that Static has. */
export const MAP_LINES_CHOICES = {
  motion: ["dynamic", "static"],
  style: ["point", "comet"],
  color: ["aurora", "ice"],
} as const;
export type MapLines = {
  readonly [
    Part in keyof typeof MAP_LINES_CHOICES
  ]: (typeof MAP_LINES_CHOICES)[Part][number];
};

/** The preference, which holds all three parts in one value: a choice of one
 * part always writes the others as they are shown. `style` is that of Dynamic,
 * also while Static is chosen. Up to 0.21.0 the value was a style and a colour,
 * or "arrows". */
export function mapLines(value: string): MapLines {
  const parts = /^(?:(dynamic|static)-)?(point|comet)-(aurora|ice)$/
    .exec(value === "arrows" ? "static-comet-aurora" : value)
    ?.slice(1);
  const [motion = "dynamic", style = "comet", color = "aurora"] = parts ?? [];
  return { motion, style, color } as MapLines;
}

export const mapLinesValue = ({ motion, style, color }: MapLines): string =>
  `${motion}-${style}-${color}`;

/** One drawn edge, as the light travels it: from the cited work to the work
 * that cites it. */
export interface FlowTrack {
  /** The directed edge. */
  readonly key: string;
  /** The citing work, where the light arrives. */
  readonly target: string;
  /** In screen pixels. */
  readonly length: number;
  /** Whether it touches the selected work. */
  readonly related: boolean;
}

export interface FlowCurveTrack extends FlowTrack {
  /** The cited work. */
  readonly source: string;
  /** In screen pixels of the frame; absent for an edge that is not drawn. */
  readonly curve: GraphEdgeCurve | undefined;
  /** The colour of its relation to the star, in a Map of both relations;
   * otherwise a selection colours its links and the reader the others. */
  readonly tint?: "up" | "down";
}

export interface FlowSignal {
  readonly key: string;
  /** 0 at the cited work, 1 at the citing one. */
  readonly progress: number;
}

export interface FlowFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const MIN_TRACK_LENGTH = 12;
/** Two reciprocal tracks closer than this in the middle read as one line. */
const RECIPROCAL_GAP = 4;
const REST = { speed: 45, limit: 24 };
const SELECTED = { speed: 70, limit: 16 };
const MIN_TRIP_MS = 600;
const MAX_TRIP_MS = 2800;
const LAUNCH_GAP_MS = 70;
const ARRIVAL_GAP_MS = 120;
/** A longer step is a stall, not time the light travelled. */
const MAX_STEP_MS = 100;

const at = ({ start, control, end }: GraphEdgeCurve, t: number): GraphPoint => {
  const u = 1 - t;
  return {
    x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
    y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
  };
};

/** Whether any point of the curve lies in the frame: an end does, or the
 * curve crosses one of the frame's sides. */
function meetsFrame(curve: GraphEdgeCurve, frame: FlowFrame): boolean {
  const { start, control, end } = curve;
  const right = frame.x + frame.width,
    bottom = frame.y + frame.height;
  const withinX = ({ x }: GraphPoint) => x >= frame.x && x <= right;
  const withinY = ({ y }: GraphPoint) => y >= frame.y && y <= bottom;
  if ([start, end].some((point) => withinX(point) && withinY(point)))
    return true;
  const crosses = (
    axis: "x" | "y",
    side: number,
    within: (point: GraphPoint) => boolean,
  ) => {
    // a t^2 + b t + c = 0 where the curve meets the side's line; a straight
    // edge has a = 0, and its one root is c / q.
    const a = start[axis] - 2 * control[axis] + end[axis],
      b = 2 * (control[axis] - start[axis]),
      c = start[axis] - side;
    const root = Math.sqrt(b * b - 4 * a * c);
    const q = -(b + (b < 0 ? -root : root)) / 2;
    return [q / a, c / q].some((t) => t > 0 && t < 1 && within(at(curve, t)));
  };
  return (
    crosses("x", frame.x, withinY) ||
    crosses("x", right, withinY) ||
    crosses("y", frame.y, withinX) ||
    crosses("y", bottom, withinX)
  );
}

/** The tracks whose geometry can carry light: drawn, inside the frame unless
 * a work is selected, and not one of two reciprocal tracks that lie on each
 * other, where light would seem to run both ways on one line. */
export function flowEligible(
  tracks: readonly FlowCurveTrack[],
  frame: FlowFrame,
  selected?: string,
): readonly FlowCurveTrack[] {
  const pair = (from: string, to: string) => `${from}\n${to}`;
  const curves = new Map(
    tracks.map((track) => [pair(track.source, track.target), track.curve]),
  );
  return tracks.filter(({ source, target, curve }) => {
    if (!curve) return false;
    const reverse = curves.get(pair(target, source));
    if (reverse) {
      const a = at(curve, 0.5),
        b = at(reverse, 0.5);
      if (Math.hypot(a.x - b.x, a.y - b.y) < RECIPROCAL_GAP) return false;
    }
    return selected !== undefined || meetsFrame(curve, frame);
  });
}

/** The schedule's own part of the choice, beside `flowEligible`. */
const carries = (track: FlowTrack, selected: string | undefined): boolean =>
  track.length >= MIN_TRACK_LENGTH && (selected === undefined || track.related);

/**
 * Which tracks carry light and how far it has come. The tracks take turns in
 * a fixed order that spreads neighbours apart; in one round each gets one
 * turn. Progress and turn belong to the directed edge, so a redraw, a zoom
 * or a pan changes neither.
 */
export class FlowSchedule {
  private readonly signals = new Map<
    string,
    { readonly key: string; progress: number; track: FlowTrack }
  >();
  private tracks?: readonly FlowTrack[];
  private selected?: string;
  private order: readonly FlowTrack[] = [];
  /** The tracks still to have their turn in this round, and those that had. */
  private waiting: FlowTrack[] = [];
  private readonly served = new Set<string>();
  private sinceLaunch = Infinity;

  /** `elapsedMs` is running time since the last step. The same array of
   * tracks costs only the signals under way. */
  step(
    elapsedMs: number,
    tracks: readonly FlowTrack[],
    selected: string | undefined,
  ): readonly FlowSignal[] {
    const elapsed = Math.min(elapsedMs, MAX_STEP_MS);
    if (tracks !== this.tracks || selected !== this.selected)
      this.take(tracks, selected);
    for (const signal of this.signals.values()) {
      signal.progress += elapsed / this.duration(signal.track);
      if (signal.progress >= 1) this.signals.delete(signal.key);
    }
    this.sinceLaunch += elapsed;
    if (this.sinceLaunch >= LAUNCH_GAP_MS && this.launch())
      this.sinceLaunch = 0;
    return [...this.signals.values()];
  }

  private take(
    tracks: readonly FlowTrack[],
    selected: string | undefined,
  ): void {
    if (selected !== this.selected) this.served.clear();
    this.tracks = tracks;
    this.selected = selected;
    this.order = tracks
      .filter((track) => carries(track, selected))
      .map((track) => ({ track, hash: graphHash(track.key) }))
      .sort((a, b) => a.hash - b.hash || (a.track.key < b.track.key ? -1 : 1))
      .map(({ track }) => track);
    this.waiting = this.order.filter((track) => !this.served.has(track.key));
    const byKey = new Map(this.order.map((track) => [track.key, track]));
    const { limit } = selected === undefined ? REST : SELECTED;
    let kept = 0;
    // The longest under way stay where a selection lowers the limit.
    for (const signal of this.signals.values()) {
      const track = byKey.get(signal.key);
      if (track && kept < limit) {
        signal.track = track;
        kept++;
      } else this.signals.delete(signal.key);
    }
  }

  private duration(track: FlowTrack): number {
    const { speed } = this.selected === undefined ? REST : SELECTED;
    return Math.min(
      MAX_TRIP_MS,
      Math.max(MIN_TRIP_MS, (track.length / speed) * 1000),
    );
  }

  private launch(): boolean {
    const { limit } = this.selected === undefined ? REST : SELECTED;
    if (this.signals.size >= Math.min(limit, this.order.length)) return false;
    const underWay = (track: FlowTrack) => this.signals.has(track.key);
    if (this.waiting.every(underWay)) {
      this.served.clear();
      this.waiting = [...this.order];
    }
    const next = this.waiting.findIndex(
      (track) => !underWay(track) && this.arrivesApart(track),
    );
    if (next < 0) return false;
    const [track] = this.waiting.splice(next, 1);
    this.served.add(track!.key);
    this.signals.set(track!.key, {
      key: track!.key,
      progress: 0,
      track: track!,
    });
    return true;
  }

  private arrivesApart(track: FlowTrack): boolean {
    const arrival = this.duration(track);
    for (const signal of this.signals.values())
      if (
        signal.track.target === track.target &&
        Math.abs(
          (1 - signal.progress) * this.duration(signal.track) - arrival,
        ) < ARRIVAL_GAP_MS
      )
        return false;
    return true;
  }
}

/** What the drawing under the light looks like now, in screen pixels of the
 * frame, whose corner is 0, 0. */
export interface FlowScene {
  readonly width: number;
  readonly height: number;
  readonly selected: string | undefined;
  readonly tracks: readonly FlowCurveTrack[];
  /** What the light passes behind. */
  readonly bodies: readonly (GraphPoint & { readonly radius: number })[];
}

/** The drawing the light runs over. */
export interface FlowSource {
  readonly svg: SVGSVGElement;
  /** Told when anything `flowScene` reads has changed. */
  flow?: { refresh(): void };
  flowScene(): FlowScene;
}

/** Core, near and far colour of a signal: the three of a named value
 * `--map-flow-…` (windowValues.css), each written as `#rrggbb`. */
type Tint = readonly [string, string, string];
const TINTS = ["aurora", "ice", "up", "down"] as const;

/**
 * The light over the shown Map: a canvas above its SVG, an animation frame
 * only while something moves, and the arrows instead where motion is not
 * wanted (`prefers-reduced-motion`, forced colours) or no canvas can draw.
 */
export class CitationGraphFlow {
  readonly canvas: HTMLCanvasElement;
  private context?: CanvasRenderingContext2D | null;
  private choice: MapLines = {
    motion: "static",
    style: "comet",
    color: "aurora",
  };
  private source?: FlowSource;
  private shown = false;
  private active = false;
  private schedule = new FlowSchedule();
  private scene?: FlowScene;
  /** Read with the scene, because the tone of the window changes them. */
  private tints?: Record<(typeof TINTS)[number], Tint>;
  private tracks: readonly FlowCurveTrack[] = [];
  private curves = new Map<string, FlowCurveTrack>();
  /** Whether any edge is drawn. */
  private drawn = false;
  /** Whether any of the tracks can carry light. */
  private carrying = false;
  private stale = true;
  private frameRequest?: number;
  /** The time of the last frame, unless the flow stopped since. */
  private lastFrame?: number;
  private media?: Record<"reduced" | "forced" | "dark", MediaQueryList>;

  constructor(
    private readonly window: Window,
    /** `directing` or `still` may have changed. */
    private readonly modeChanged: () => void,
  ) {
    this.canvas = window.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "canvas",
    ) as HTMLCanvasElement;
    this.canvas.className = "map-flow";
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.hidden = true;
  }

  /** Whether light travels, rather than arrows pointing. */
  private get flowing(): boolean {
    return this.choice.motion === "dynamic" && !this.still;
  }

  /** Why arrows are drawn although Dynamic is chosen. */
  get still(): "reduced" | "forced" | "canvas" | undefined {
    if (this.choice.motion === "static") return undefined;
    if (this.media?.reduced.matches) return "reduced";
    if (this.media?.forced.matches) return "forced";
    return this.context ? undefined : "canvas";
  }

  /** Whether light is what shows the direction of the drawn edges. */
  get directing(): boolean {
    return this.flowing && this.drawn;
  }

  setChoice(choice: MapLines): void {
    this.choice = choice;
    if (choice.motion === "dynamic" && !this.media) this.start();
    this.applyMode();
  }

  /** Run over this drawing; another one starts its turns anew. */
  show(source: FlowSource): void {
    if (this.source !== source) {
      this.release();
      this.source = source;
      source.flow = this;
    }
    this.shown = true;
    this.applyMode();
  }

  /** The Map is out of sight; `show` goes on from here. */
  hide(): void {
    this.shown = false;
    this.wake();
  }

  /** There is no drawing any more. */
  release(): void {
    if (this.source) this.source.flow = undefined;
    this.source = undefined;
    this.schedule = new FlowSchedule();
    this.drawn = false;
    this.hide();
    this.modeChanged();
  }

  dispose(): void {
    this.release();
    if (!this.media) return;
    for (const query of Object.values(this.media))
      query.removeEventListener("change", this.applyMode);
    this.media = undefined;
    this.window.removeEventListener("activate", this.activity);
    this.window.removeEventListener("deactivate", this.activity);
    this.window.document.removeEventListener("visibilitychange", this.wake);
  }

  /** The drawing changed: read it again, once, at the next frame. */
  refresh(): void {
    this.stale = true;
    this.wake();
  }

  /** The first choice of a flow; a window that keeps to arrows needs none of
   * this. */
  private start(): void {
    this.context = this.canvas.getContext(
      "2d",
    ) as unknown as CanvasRenderingContext2D | null;
    const query = (text: string) => {
      const list = this.window.matchMedia(text)!;
      list.addEventListener("change", this.applyMode);
      return list;
    };
    this.media = {
      reduced: query("(prefers-reduced-motion: reduce)"),
      forced: query("(forced-colors: active)"),
      dark: query("(prefers-color-scheme: dark)"),
    };
    this.active = this.window.document.hasFocus();
    this.window.addEventListener("activate", this.activity);
    this.window.addEventListener("deactivate", this.activity);
    this.window.document.addEventListener("visibilitychange", this.wake);
  }

  private readonly activity = (event: Event): void => {
    this.active = event.type === "activate";
    this.wake();
  };

  private readonly applyMode = (): void => {
    const { flowing } = this;
    this.canvas.hidden = !flowing;
    this.source?.svg.setAttribute(
      "data-map-lines",
      flowing ? "flow" : "arrows",
    );
    this.modeChanged();
    this.refresh();
  };

  /** Whether time runs: an inactive or minimised window holds the light
   * where it is. */
  private get running(): boolean {
    return this.active && !this.window.document.hidden && this.carrying;
  }

  /** Request the next frame, or stop when nothing needs one. */
  private readonly wake = (): void => {
    const visible = Boolean(this.source && this.shown && this.flowing);
    // Stopped time counts for no step, also where one more frame is drawn.
    if (!this.running) this.lastFrame = undefined;
    if (visible && (this.stale || this.running)) {
      this.frameRequest ??= this.window.requestAnimationFrame(this.frame);
      return;
    }
    if (this.frameRequest !== undefined)
      this.window.cancelAnimationFrame(this.frameRequest);
    this.frameRequest = undefined;
    this.lastFrame = undefined;
  };

  private readonly frame = (now: number): void => {
    this.frameRequest = undefined;
    if (!this.source) return;
    const ratio = this.window.devicePixelRatio || 1;
    if (this.stale) this.read(this.source);
    const { running } = this;
    const elapsed =
      running && this.lastFrame !== undefined ? now - this.lastFrame : 0;
    this.lastFrame = running ? now : undefined;
    this.draw(
      this.schedule.step(elapsed, this.tracks, this.scene!.selected),
      ratio,
    );
    this.wake();
  };

  private read(source: FlowSource): void {
    this.stale = false;
    const style = this.window.getComputedStyle(this.canvas)!;
    this.tints = Object.fromEntries(
      TINTS.map((name) => [
        name,
        style.getPropertyValue(`--map-flow-${name}`).trim().split(/\s+/),
      ]),
    ) as unknown as Record<(typeof TINTS)[number], Tint>;
    const scene = source.flowScene();
    const { width, height } = scene;
    this.scene = {
      ...scene,
      bodies: scene.bodies.filter(
        ({ x, y, radius }) =>
          x > -radius &&
          y > -radius &&
          x < width + radius &&
          y < height + radius,
      ),
    };
    this.tracks = flowEligible(
      scene.tracks,
      { x: 0, y: 0, width, height },
      scene.selected,
    );
    this.curves = new Map(this.tracks.map((track) => [track.key, track]));
    this.carrying = this.tracks.some((track) => carries(track, scene.selected));
    const drawn = scene.tracks.some(({ curve }) => curve);
    if (drawn === this.drawn) return;
    this.drawn = drawn;
    this.modeChanged();
  }

  private draw(signals: readonly FlowSignal[], ratio: number): void {
    const context = this.context!;
    const { width, height, bodies } = this.scene!;
    const size = [Math.round(width * ratio), Math.round(height * ratio)];
    if (this.canvas.width !== size[0]) this.canvas.width = size[0]!;
    if (this.canvas.height !== size[1]) this.canvas.height = size[1]!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!signals.length) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const lights = signals.map(({ key, progress }) =>
      this.drawSignal(context, this.curves.get(key)!, progress),
    );
    // The light passes behind the bodies, which lie under this canvas. Only
    // those it touches are cut out: with 200 works, all of them took half the
    // time of the light.
    context.globalAlpha = 1;
    context.globalCompositeOperation = "destination-out";
    context.beginPath();
    for (const { x, y, radius } of bodies) {
      if (
        !lights.some(
          (light) =>
            Math.hypot(light.x - x, light.y - y) < light.radius + radius,
        )
      )
        continue;
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, 2 * Math.PI);
    }
    context.fill();
    context.globalCompositeOperation = "source-over";
  }

  /** Draws one light and answers a circle that holds it. */
  private drawSignal(
    context: CanvasRenderingContext2D,
    { source, target, length, curve, tint }: FlowCurveTrack,
    t: number,
  ): GraphPoint & { readonly radius: number } {
    const { selected } = this.scene!;
    const mine = selected !== undefined;
    const { style: look, color: resting } = this.choice;
    const [core, near, far] =
      this.tints![
        tint ??
          (target === selected ? "up" : source === selected ? "down" : resting)
      ];
    const { x, y } = at(curve!, t);
    const r = mine ? 2.5 : 2;
    const disc = (radius: number, fill: string | CanvasGradient) => {
      context.fillStyle = fill;
      context.beginPath();
      context.arc(x, y, radius, 0, 2 * Math.PI);
      context.fill();
    };
    const bloom = (
      radius: number,
      stops: readonly (readonly [number, string])[],
    ) => {
      const light = context.createRadialGradient(x, y, 0, x, y, radius);
      for (const [offset, alpha] of stops)
        light.addColorStop(offset, near + alpha);
      disc(radius, light);
    };
    context.globalAlpha =
      Math.min(1, (t * length) / 8, ((1 - t) * length) / 8) * (mine ? 1 : 0.95);
    if (look === "point") {
      // A round light: one continuous bloom and a bright core, no rim.
      bloom(r * 3, [
        [0, "cc"],
        [0.35, "66"],
        [0.7, "1a"],
        [1, "00"],
      ]);
      disc(r * 0.9, core);
      return { x, y, radius: r * 3 };
    }
    // A comet: a tail that follows the line, narrows to a tip and fades out,
    // behind a small bright head.
    const { start, control, end } = curve!;
    const long = Math.min(t, (mine ? 46 : 34) / length);
    const left: GraphPoint[] = [],
      right: GraphPoint[] = [];
    for (let k = 0; k <= 10; k++) {
      const s = k / 10,
        q = t - long * (1 - s),
        p = at(curve!, q);
      const dx = (1 - q) * (control.x - start.x) + q * (end.x - control.x),
        dy = (1 - q) * (control.y - start.y) + q * (end.y - control.y);
      const half =
        (r * (mine ? 1.2 : 1.05) * Math.pow(s, 0.8)) /
        (Math.hypot(dx, dy) || 1);
      left.push({ x: p.x - dy * half, y: p.y + dx * half });
      right.unshift({ x: p.x + dy * half, y: p.y - dx * half });
    }
    const tip = at(curve!, t - long);
    const tail = context.createLinearGradient(tip.x, tip.y, x, y);
    tail.addColorStop(0, `${far}00`);
    tail.addColorStop(0.45, `${far}80`);
    tail.addColorStop(0.85, `${near}d9`);
    tail.addColorStop(1, near);
    context.fillStyle = tail;
    context.beginPath();
    for (const p of [...left, ...right]) context.lineTo(p.x, p.y);
    context.fill();
    bloom(r * 2.4, [
      [0, "bb"],
      [0.45, "44"],
      [1, "00"],
    ]);
    disc(r * 0.95, core);
    return {
      x: (tip.x + x) / 2,
      y: (tip.y + y) / 2,
      // Half the tail, and the bloom around the head with room for the bend.
      radius: Math.hypot(tip.x - x, tip.y - y) / 2 + r * 3,
    };
  }
}
