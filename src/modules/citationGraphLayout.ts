export interface GraphPoint {
  readonly x: number;
  readonly y: number;
}

/** How the Map arranges its works; the first is the default. */
export type MapLayout = "rings" | "free";

export function mapLayoutChoice(value: string): MapLayout {
  return value === "free" ? "free" : "rings";
}

/** A fixed number for an id, spread over 32 bits, so that neighbouring ids
 * land far apart: the order of turns, the phase of an unread work and the
 * start of a free placement. */
export function graphHash(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++)
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** What the year rings know about a node (doc/archive/MAP_REGION_PLAN.md; user
 * decision 2026-09-23: the rings are publication years, the graph reads as
 * structure and trend, nodes carry no labels). */
export interface GraphLayoutNode {
  readonly id: string;
  /** Exploration depth from the root: 0 the root, 1 the base neighbourhood,
   * 2 a branch expanded from a base node, and so on. */
  readonly depth: number;
  /** The node whose expansion admitted it (depth 2 and beyond). */
  readonly parent?: string;
  /** The publication date as text (`YYYY-MM-DD`); the year picks the ring. */
  readonly date?: string;
  /** The half it stands in, in a Map of both relations. */
  readonly side?: GraphSide;
}

/** In a Map of both relations the references stand left of the star and the
 * citing works right of it, whatever their years. */
export type GraphSide = "left" | "right";

/** One ring: a publication year, or "?" for undated works (outermost). */
export interface GraphRing {
  readonly key: string;
  readonly radius: number;
  /** In a Map of both relations a ring is half a circle with a year of its
   * own. */
  readonly half?: GraphHalfRing;
}

export interface GraphHalfRing {
  readonly side: GraphSide;
  /** Where works may stand: angles from the top on the ring's own side, clear
   * of the years and of the other half. */
  readonly from: number;
  readonly to: number;
  /** The largest size of the year's text, in graph units. */
  readonly label: number;
}

/** How years order outward when the root's own year is unknown. */
export type GraphYearOrder = "asc" | "desc";

/** The arc two neighbours on a ring keep between them: the largest node
 * (28px across at the fitted scale) plus room. */
const RING_MIN_ARC = 36;
/** The innermost ring's smallest radius and the smallest gap between rings. */
const RING_FIRST = 90;
const RING_GAP = 48;

/** The year in a `YYYY-MM-DD` date, or undefined. */
export function graphYear(date: string | undefined): number | undefined {
  const year = Number(date?.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : undefined;
}

/** The angle of a date within its year: 1 January at the top, clockwise. */
export function dateAngle(date: string | undefined): number | undefined {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(date ?? "");
  if (!match) return undefined;
  const month = Number(match[2]),
    day = Number(match[3] ?? "15");
  if (month < 1 || month > 12) return undefined;
  const dayOfYear = (month - 1) * 30.4 + Math.min(Math.max(day, 1), 31) - 1;
  return -Math.PI / 2 + (dayOfYear / 365) * 2 * Math.PI;
}

function ringKey(node: GraphLayoutNode, root: string): string | undefined {
  if (node.id === root) return undefined;
  const year = graphYear(node.date);
  return year === undefined ? "?" : String(year);
}

/**
 * The rings in drawing order: the years present, nearest to the root's
 * year first (a tie keeps the earlier year first), or by year in the given
 * order when the root's year is unknown; undated works on one last ring.
 * Each ring lies far enough out for its nodes to keep `RING_MIN_ARC` apart
 * and `RING_GAP` beyond the ring inside it.
 */
export function graphRings(
  nodes: readonly GraphLayoutNode[],
  root: string,
  rootYear?: number,
  order: GraphYearOrder = "asc",
  labelScale = 1,
): GraphRing[] {
  if (nodes.some((node) => node.side))
    return halfRings(nodes, root, rootYear, labelScale);
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const key = ringKey(node, root);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const keys = [...counts.keys()]
    .filter((key) => key !== "?")
    .map(Number)
    .sort((a, b) =>
      rootYear !== undefined
        ? Math.abs(a - rootYear) - Math.abs(b - rootYear) || a - b
        : order === "asc"
          ? a - b
          : b - a,
    )
    .map(String);
  if (counts.has("?")) keys.push("?");
  const rings: GraphRing[] = [];
  let previous = 0;
  keys.forEach((key, index) => {
    const radius = Math.max(
      previous + RING_GAP,
      index === 0 ? RING_FIRST : 0,
      (counts.get(key)! * RING_MIN_ARC) / (2 * Math.PI),
    );
    rings.push({ key, radius });
    previous = radius;
  });
  return rings;
}

/** Screen pixels around the seam of the two halves: the size of a year, the
 * room it keeps from the seam, the reach of a body, the smallest first ring
 * that leaves the star free, and the room of the further rings, each and all. */
const HALF = { label: 10, seam: 6, body: 24, first: 52, ring: 11, rings: 120 };
/** Where the text of a year begins and ends, from the seam in graph units, at
 * a size of its text and with `unit` graph units to a screen pixel. */
export const halfLabelSpan = (key: string, size: number, unit: number) => {
  const from = HALF.seam * unit;
  return { from, to: from + size * (key === "?" ? 4.2 : 2.4) };
};
/** The scale at which a graph of this radius fits a pane of 520 pixels, and the
 * scale of the smallest graphs. */
const halfScale = (radius: number) => Math.min(1.3, 440 / (2 * radius + 72));

/**
 * The rings of the two halves on common radii: ring k carries the k-th year of
 * each, nearest to the root's year first. At the same distance the left takes
 * the older year first and the right the newer one, and without a root's year
 * the left goes back in time and the right forward. The years stand at the top
 * beside the seam. Bodies and years keep their size on the screen, so the arc
 * they leave to each other depends on the scale at which the graph fits, and
 * that on the radii: they are found in turns.
 */
function halfRings(
  nodes: readonly GraphLayoutNode[],
  root: string,
  rootYear: number | undefined,
  labelScale: number,
): GraphRing[] {
  const halves = (["left", "right"] as const).map((side) => {
    const counts = new Map<string, number>();
    for (const node of nodes) {
      const key = node.side === side ? ringKey(node, root) : undefined;
      if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const older = side === "left" ? 1 : -1;
    const keys = [...counts.keys()]
      .filter((key) => key !== "?")
      .map(Number)
      .sort((a, b) =>
        rootYear === undefined
          ? (b - a) * older
          : Math.abs(a - rootYear) - Math.abs(b - rootYear) || (a - b) * older,
      )
      .map(String);
    if (counts.has("?")) keys.push("?");
    return { side, keys, counts };
  });
  const depth = Math.max(...halves.map(({ keys }) => keys.length));
  if (!depth) return [];
  const step = Math.min(HALF.ring * labelScale, HALF.rings / (depth - 1 || 1));
  let radii: number[] = [];
  let scale = halfScale(RING_FIRST);
  let label = 0;
  const arc = (radius: number, key: string) => {
    // Beside all years up to its own, or below the first one.
    const beside =
      (halfLabelSpan(key, label, 1 / scale).to + HALF.body / scale) / radius;
    const below =
      ((radii[0] ?? radius) - label / 2 - HALF.body / scale) / radius;
    return {
      from: Math.min(
        beside < 1 ? Math.asin(beside) : Infinity,
        Math.acos(below),
      ),
      to: Math.PI - Math.asin(Math.min(1, HALF.body / scale / radius)),
    };
  };
  for (let turn = 0; turn < 60; turn++) {
    const gap = Math.max(RING_GAP, step / scale);
    label = Math.min((HALF.label * labelScale) / scale, 0.9 * gap);
    radii = [];
    for (let k = 0; k < depth; k++) {
      let radius = k
        ? radii[k - 1]! + gap
        : Math.max(RING_FIRST, HALF.first / scale);
      const crowded = () =>
        halves.some(({ keys, counts }) => {
          const key = keys[k];
          if (key === undefined) return false;
          const { from, to } = arc(radius, key);
          return (to - from) * radius < counts.get(key)! * RING_MIN_ARC;
        });
      while (crowded()) radius *= 1.02;
      radii.push(radius);
    }
    const next = halfScale(radii.at(-1)!);
    if (next > scale * 0.9999) break;
    scale = next;
  }
  return halves.flatMap(({ side, keys }) =>
    keys.map((key, k) => ({
      key,
      radius: radii[k]!,
      half: {
        side,
        ...arc(radii[k]!, key),
        label,
      },
    })),
  );
}

/** The angle of a point from the top on this side, within the ends of the arc.
 * Beyond the seam it is the end that is nearer to the angle `now`, by default
 * that of the point's own height. */
export function halfAngle(
  { side, from, to }: GraphHalfRing,
  dx: number,
  dy: number,
  now = Math.atan2(Math.abs(dx), -dy),
): number {
  const angle = Math.atan2(side === "left" ? -dx : dx, -dy);
  if (angle < 0) return now - from < to - now ? from : to;
  return Math.min(to, Math.max(from, angle));
}

/** The point of a half ring at an angle from the top. */
export function halfPoint(
  origin: GraphPoint,
  radius: number,
  side: GraphSide,
  angle: number,
): GraphPoint {
  const x = radius * Math.sin(angle);
  return Object.freeze({
    x: origin.x + (side === "left" ? -x : x),
    y: origin.y - radius * Math.cos(angle),
  });
}

/** The works of each half ring: at their dates where these keep them apart,
 * January at the top, otherwise evenly by date. The places follow from the
 * works alone; those of `kept`, which the reader dragged, keep their angle. */
function placeHalves(
  nodes: readonly GraphLayoutNode[],
  root: string,
  kept: ReadonlyMap<string, GraphPoint>,
  rings: readonly GraphRing[],
): Map<string, GraphPoint> {
  const origin = kept.get(root) ?? Object.freeze({ x: 0, y: 0 });
  const points = new Map([[root, origin]]);
  for (const { key, radius, half } of rings) {
    const { side, from, to } = half!;
    const members = nodes
      .filter((node) => node.side === side && ringKey(node, root) === key)
      .sort(
        (a, b) =>
          (a.date ?? "").localeCompare(b.date ?? "") ||
          a.id.localeCompare(b.id),
      );
    const share = members.map(({ date }) => {
      const angle = dateAngle(date);
      return angle === undefined ? NaN : (angle + Math.PI / 2) / (2 * Math.PI);
    });
    const room = RING_MIN_ARC / radius / (to - from);
    const dated = share.every(
      (value, i) => value - (i ? share[i - 1]! : -Infinity) >= room,
    );
    members.forEach(({ id }, i) => {
      const point = kept.get(id);
      const angle = point
        ? halfAngle(half!, point.x - origin.x, point.y - origin.y)
        : from + (to - from) * (dated ? share[i]! : (i + 0.5) / members.length);
      points.set(id, halfPoint(origin, radius, side, angle));
    });
  }
  return points;
}

/**
 * Initial placement on the year rings: the root at the centre; on each ring
 * the root's own neighbourhood is spread from the top clockwise by date,
 * and an expanded branch sits in a wedge around the node whose expansion
 * admitted it (dated within the wedge, oldest first). Retained angles stay
 * where they were, including a dragged node's angle, while changed ring
 * radii move old bodies with their guides. Only new nodes need an angle;
 * nothing re-packs a ring behind the user's back. Distance encodes time,
 * never similarity.
 */
export function placeGraphNodes(
  nodes: readonly GraphLayoutNode[],
  root: string,
  previous: ReadonlyMap<string, GraphPoint>,
  rootYear?: number,
  order: GraphYearOrder = "asc",
  rings = graphRings(nodes, root, rootYear, order),
): Map<string, GraphPoint> {
  if (rings.some((ring) => ring.half))
    return placeHalves(nodes, root, previous, rings);
  const radii = new Map(rings.map((ring) => [ring.key, ring.radius]));
  const membersByRing = new Map<string, GraphLayoutNode[]>();
  for (const node of nodes) {
    const key = ringKey(node, root);
    if (key === undefined) continue;
    const members = membersByRing.get(key) ?? [];
    members.push(node);
    membersByRing.set(key, members);
  }
  const retainedRoot = previous.get(root);
  const origin =
    retainedRoot &&
    Number.isFinite(retainedRoot.x) &&
    Number.isFinite(retainedRoot.y)
      ? retainedRoot
      : { x: 0, y: 0 };
  const points = new Map<string, GraphPoint>();
  for (const node of nodes) {
    const point = previous.get(node.id);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))
      continue;
    if (node.id === root) {
      points.set(node.id, point);
      continue;
    }
    const radius = radii.get(ringKey(node, root)!);
    if (radius === undefined) continue;
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const oldRadius = Math.hypot(dx, dy);
    if (Math.abs(oldRadius - radius) < 1e-6) {
      points.set(node.id, point);
      continue;
    }
    const angle = oldRadius
      ? Math.atan2(dy, dx)
      : (dateAngle(node.date) ?? -Math.PI / 2);
    points.set(
      node.id,
      Object.freeze({
        x: origin.x + radius * Math.cos(angle),
        y: origin.y + radius * Math.sin(angle),
      }),
    );
  }
  if (nodes.some((node) => node.id === root) && !points.has(root))
    points.set(root, Object.freeze({ ...origin }));
  const angleOf = (id: string): number | undefined => {
    const point = points.get(id);
    return point && id !== root
      ? Math.atan2(point.y - origin.y, point.x - origin.x)
      : undefined;
  };
  const byDate = (a: GraphLayoutNode, b: GraphLayoutNode) =>
    (a.date ?? "").localeCompare(b.date ?? "") || a.id.localeCompare(b.id);
  const place = (id: string, radius: number, angle: number) => {
    if (points.has(id)) return;
    points.set(
      id,
      Object.freeze({
        x: origin.x + radius * Math.cos(angle),
        y: origin.y + radius * Math.sin(angle),
      }),
    );
  };
  for (const ring of rings) {
    const members = membersByRing.get(ring.key) ?? [];
    if (!members.length) continue;
    // Groups: the root's own neighbourhood, then one wedge per parent.
    const groups = new Map<string, GraphLayoutNode[]>();
    for (const node of members) {
      const key = node.depth >= 2 && node.parent ? node.parent : "";
      const list = groups.get(key) ?? [];
      list.push(node);
      groups.set(key, list);
    }
    if (groups.size === 1 && groups.has("")) {
      // One neighbourhood: each node at its date's angle within the year
      // (1 January at the top, clockwise) when that keeps neighbours a
      // label cell apart (user decision 2026-09-24, so a sparse ring reads
      // the season too); otherwise spread evenly around the whole ring.
      const ordered = [...members].sort(byDate);
      const byAngle = ordered.map((node) => dateAngle(node.date));
      const slot = RING_MIN_ARC / ring.radius;
      const fits =
        byAngle.every((angle) => angle !== undefined) &&
        byAngle.every((angle, index) => {
          const next = byAngle[(index + 1) % byAngle.length]!;
          // Two works on one date have no gap at all; only a lone work
          // has the whole ring to itself.
          const gap =
            byAngle.length === 1
              ? Infinity
              : (next! - angle! + 2 * Math.PI) % (2 * Math.PI);
          return gap >= slot;
        });
      if (fits) {
        ordered.forEach((node, index) =>
          place(node.id, ring.radius, byAngle[index]!),
        );
        continue;
      }
      const even = (2 * Math.PI) / ordered.length;
      ordered.forEach((node, index) =>
        place(node.id, ring.radius, -Math.PI / 2 + index * even),
      );
      continue;
    }
    // Wedges take only the room their nodes need, centred on the parent's
    // angle (the root's own neighbourhood at the top), pushed apart in
    // angle order; the ring rotates back as a whole if the last wedge
    // would wrap past the first. The radius guarantees they fit.
    const slot = RING_MIN_ARC / ring.radius;
    const wedges = [...groups]
      .map(([parent, list]) => ({
        angle: (parent ? angleOf(parent) : undefined) ?? -Math.PI / 2,
        members: list.sort(byDate),
      }))
      .sort((a, b) => a.angle - b.angle);
    let cursor = -Infinity;
    const starts: number[] = [];
    for (const wedge of wedges) {
      const width = wedge.members.length * slot;
      const start = Math.max(wedge.angle - width / 2, cursor);
      starts.push(start);
      cursor = start + width;
    }
    const overflow = cursor - (starts[0] + 2 * Math.PI);
    const shift = overflow > 0 ? overflow : 0;
    wedges.forEach((wedge, index) =>
      wedge.members.forEach((node, position) =>
        place(
          node.id,
          ring.radius,
          starts[index] - shift + (position + 0.5) * slot,
        ),
      ),
    );
  }
  return points;
}

/** The unit of Free's forces, and the room it gives each work. The pictures of
 * 20 and of 200 works set these numbers (2026-12-23): gaps show the groups,
 * and at the fitted scale few bodies overlap. */
const FREE_UNIT = 60;
const FREE_ROOM = 48;
const FREE_STEPS = 120;
/** The longest move of a work in the first step and in the last. */
const FREE_FIRST_MOVE = 60;
const FREE_LAST_MOVE = 0.05;
/** Repulsion falls with the distance and ends here, so that a work with few
 * relations does not drift far out and shrink everything else. */
const FREE_REACH = 9 * FREE_UNIT;
const FREE_REPULSION = 0.8;
/** A relation pulls like a spring. */
const FREE_PULL = 5;
/** One to the root pulls far less: nearly every work has one, and groups part
 * only when the root does not gather them all. It grows faster with the
 * distance, which bounds the graph. */
const FREE_ROOT_PULL = 0.04;
/** How far a work of a half stays from the middle: the more works, the smaller
 * the scale at which they fit, and the wider the gap has to be. */
export const freeGap = (count: number) => RING_MIN_ARC + 3.5 * Math.sqrt(count);

/**
 * Places works by their relations alone: works that cite each other stand
 * together, whatever their year. The root is at the origin; `fixed` works stay
 * where they are and act on the others. Each other work starts beside its
 * neighbours that have a place, else beside the work that admitted it, else
 * around the root, and is then moved a fixed number of times while all works
 * repel and related ones attract each other, the more so the more neighbours
 * they share: that tells a relation within a group from one between two. The
 * order and the directions come from the ids, so the same graph always gives
 * the same picture. No work placed here ends closer than `RING_MIN_ARC` to
 * another one. A work with a side never leaves it, nor does a fixed one; those
 * that a wider gap pushes onto each other part along it.
 */
export function placeFreeNodes(
  nodes: readonly {
    readonly id: string;
    readonly parent?: string;
    readonly side?: GraphSide;
  }[],
  edges: readonly { readonly citing: string; readonly referenced: string }[],
  root: string,
  fixed: ReadonlyMap<string, GraphPoint>,
): Map<string, GraphPoint> {
  const stays = (id: string) => id === root || fixed.has(id);
  const ranked = nodes
    .map(({ id, parent, side }) => ({ id, parent, side, hash: graphHash(id) }))
    .sort((a, b) => a.hash - b.hash || (a.id < b.id ? -1 : 1));
  // The works to place come first, so the loops below can stop at `moving`.
  const works = [
    ...ranked.filter(({ id }) => !stays(id)),
    ...ranked.filter(({ id }) => stays(id)),
  ];
  const count = works.length,
    moving = ranked.filter(({ id }) => !stays(id)).length;
  const index = new Map(works.map(({ id }, i) => [id, i]));
  const rootIndex = index.get(root);
  const x = new Float64Array(count),
    y = new Float64Array(count);
  const gap = freeGap(count);
  const keepSide = (i: number): void => {
    const { side } = works[i]!;
    if (side === "left") x[i] = Math.min(-gap, x[i]!);
    else if (side === "right") x[i] = Math.max(gap, x[i]!);
  };
  const pushed: number[] = [];
  const placed = works.map(({ id }, i) => {
    const point = fixed.get(id);
    if (point) {
      x[i] = point.x;
      y[i] = point.y;
      keepSide(i);
      if (x[i] !== point.x) pushed.push(i);
    }
    return i >= moving;
  });
  const tooClose = (i: number, j: number) =>
    (x[i]! - x[j]!) ** 2 + (y[i]! - y[j]!) ** 2 < RING_MIN_ARC ** 2;
  // All that were pushed stand at the edge of the gap: each goes to the
  // nearest free height there. The others that are fixed do not move.
  const settled = works.map((_, i) => i).filter((i) => i >= moving);
  for (const [k, i] of pushed.entries()) {
    const near = settled.filter((j) => !pushed.includes(j, k));
    const from = y[i]!;
    const heights = near.flatMap((j) => {
      const room = (RING_MIN_ARC + 1e-6) ** 2 - (x[i]! - x[j]!) ** 2;
      return room > 0 ? [y[j]! - Math.sqrt(room), y[j]! + Math.sqrt(room)] : [];
    });
    for (const height of [
      from,
      ...heights.sort((a, b) => Math.abs(a - from) - Math.abs(b - from)),
    ]) {
      y[i] = height;
      if (!near.some((j) => tooClose(i, j))) break;
    }
  }

  // Each related pair once, in an order that does not depend on the input.
  const related = works.map(() => new Set<number>());
  for (const { citing, referenced } of edges) {
    const a = index.get(citing),
      b = index.get(referenced);
    if (a === undefined || b === undefined || a === b) continue;
    related[a]!.add(b);
    related[b]!.add(a);
  }
  const others = related.map((set) =>
    [...set].filter((i) => i !== rootIndex).sort((a, b) => a - b),
  );
  const links: { a: number; b: number; pull: number; root: boolean }[] = [];
  for (let a = 0; a < moving; a++) {
    for (const b of others[a]!) {
      if (b < a) continue;
      const shared = others[a]!.filter((i) => related[b]!.has(i)).length;
      const fewer = Math.min(others[a]!.length, others[b]!.length);
      const pull = FREE_PULL * ((1 + shared) / fewer) ** 2;
      links.push({ a, b, pull, root: false });
    }
    // What holds a work without relations is the work it starts from.
    const held =
      rootIndex !== undefined && related[a]!.has(rootIndex)
        ? rootIndex
        : related[a]!.size
          ? undefined
          : (index.get(works[a]!.parent ?? root) ?? rootIndex);
    if (held !== undefined && held !== a)
      links.push({
        a,
        b: held,
        pull: FREE_ROOT_PULL / FREE_UNIT,
        root: true,
      });
  }

  const start = (i: number): void => {
    if (placed[i]) return;
    placed[i] = true;
    let from = others[i]!.filter((j) => placed[j]);
    const parent = index.get(works[i]!.parent ?? root);
    if (!from.length && parent !== undefined && parent !== rootIndex) {
      start(parent);
      from = [parent];
    }
    const angle = (works[i]!.hash / 2 ** 32) * 2 * Math.PI;
    const distance = FREE_UNIT * (from.length ? 1 : Math.sqrt(i + 1));
    const mean = (values: Float64Array) =>
      from.reduce((sum, j) => sum + values[j]!, 0) / (from.length || 1);
    x[i] = mean(x) + distance * Math.cos(angle);
    y[i] = mean(y) + distance * Math.sin(angle);
    keepSide(i);
  };
  for (let i = 0; i < moving; i++) start(i);

  const forceX = new Float64Array(count),
    forceY = new Float64Array(count),
    apartX = new Float64Array(count),
    apartY = new Float64Array(count);
  for (let step = 0; step < FREE_STEPS; step++) {
    for (const sums of [forceX, forceY, apartX, apartY]) sums.fill(0);
    for (let i = 0; i < moving; i++) {
      const xi = x[i]!,
        yi = y[i]!;
      let sumX = 0,
        sumY = 0;
      for (let j = i + 1; j < count; j++) {
        // Two works on one spot part sideways.
        const dx = xi - x[j]! || 1e-3,
          dy = yi - y[j]!;
        const square = dx * dx + dy * dy;
        if (square >= FREE_REACH * FREE_REACH) continue;
        const distance = Math.sqrt(square);
        const force =
          ((FREE_REPULSION * FREE_UNIT * FREE_UNIT) / square) *
          (1 - distance / FREE_REACH);
        sumX += dx * force;
        sumY += dy * force;
        forceX[j]! -= dx * force;
        forceY[j]! -= dy * force;
        if (distance >= FREE_ROOM) continue;
        const apart = 0.4 * (FREE_ROOM / distance - 1);
        apartX[i]! += dx * apart;
        apartY[i]! += dy * apart;
        apartX[j]! -= dx * apart;
        apartY[j]! -= dy * apart;
      }
      forceX[i]! += sumX;
      forceY[i]! += sumY;
    }
    for (const { a, b, pull, root } of links) {
      const dx = x[a]! - x[b]!,
        dy = y[a]! - y[b]!;
      const force = root ? pull * Math.sqrt(dx * dx + dy * dy) : pull;
      forceY[a]! -= dy * force;
      forceY[b]! += dy * force;
      // A relation between the halves brings its works to one height; pulled
      // to each other as well, they would all stand in a row along the gap.
      if (!root && works[a]!.side !== works[b]!.side) continue;
      forceX[a]! -= dx * force;
      forceX[b]! += dx * force;
    }
    const longest =
      FREE_FIRST_MOVE *
      (FREE_LAST_MOVE / FREE_FIRST_MOVE) ** (step / (FREE_STEPS - 1));
    for (let i = 0; i < moving; i++) {
      const fx = forceX[i]!,
        fy = forceY[i]!;
      const share = Math.min(
        0.3,
        longest / (Math.sqrt(fx * fx + fy * fy) || 1),
      );
      x[i]! += fx * share + apartX[i]!;
      y[i]! += fy * share + apartY[i]!;
      keepSide(i);
    }
  }

  // The steps leave hardly a pair too close; what they leave goes to the
  // nearest free spot on a spiral around its place.
  for (let i = moving - 1; i >= 0; i--) {
    const fromX = x[i]!,
      fromY = y[i]!;
    for (let turn = 1; ; turn++) {
      let free = true;
      for (let j = i + 1; free && j < count; j++) free = !tooClose(i, j);
      if (free) break;
      const distance = (RING_MIN_ARC / 4) * Math.sqrt(turn);
      x[i] = fromX + distance * Math.cos(turn * 2.4);
      y[i] = fromY + distance * Math.sin(turn * 2.4);
      keepSide(i);
    }
  }
  return new Map(
    works.map(({ id }, i): [string, GraphPoint] => [
      id,
      (!works[i]!.side && fixed.get(id)) ||
        Object.freeze({ x: x[i]!, y: y[i]! }),
    ]),
  );
}

/** How far an edge bows away from its chord, as a share of that chord. A
 * quadratic curve reaches half its control offset, so the drawn edge
 * leaves the straight line by half of this. */
const EDGE_BOW_FRACTION = 0.12;

/** An edge's quadratic curve, from the cited work to the one citing it. */
export interface GraphEdgeCurve {
  readonly start: GraphPoint;
  readonly control: GraphPoint;
  readonly end: GraphPoint;
}

/**
 * The line an edge draws: a gently bowed curve from `a`'s centre to
 * `endGap` graph units outside `b`, so the arrowhead's tip lands just
 * there, pointing along the curve. The caller passes the cited work as
 * `a` and the one that cites it as `b`, so the arrow follows the citation
 * forward in time (user decision 2026-09-24).
 *
 * The bow is `EDGE_BOW_FRACTION` of the chord, capped at `maxBow`, always
 * to the same side of the direction of travel. It is not decoration. The
 * ring layout puts nodes at an angle on concentric circles, so three works
 * fall on one line routinely — every base node is collinear with the root
 * and anything sharing its angle on another ring. Straight edges then lie
 * on top of each other: if B and C both cite A, C's line runs through B,
 * and since node discs are opaque and drawn over the edges it appears to
 * stop there, reading as C citing B. Bowing by a share of the chord parts
 * them, because the two edges have different lengths (user question
 * 2026-09-24, which corrected the straight-edge round of the same day:
 * the bow's worth is parting edges that share an end, not the reciprocal
 * pairs a citation graph never has).
 *
 * Proportional, not fixed: the earlier fixed bow was a wild swing on a
 * short edge and invisible on a long one.
 *
 * `startGap` trims the source along the original curve as well, allowing
 * selected edges to paint above bodies without drawing from their centres.
 * Its default preserves callers that need only target clearance.
 *
 * Returns nothing when the two points are closer than the combined gaps, which
 * happens only where the nodes already cover each other; the caller hides it.
 */
export function graphEdgeCurve(
  a: GraphPoint,
  b: GraphPoint,
  endGap: number,
  maxBow: number,
  startGap = 0,
): GraphEdgeCurve | undefined {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  if (!(length > endGap + startGap)) return undefined;
  const bow = Math.min(length * EDGE_BOW_FRACTION, maxBow);
  // The control point: the chord's midpoint pushed to one side, the same
  // side for every edge, so a reciprocal pair would part as well.
  const cx = (a.x + b.x) / 2 - (dy / length) * bow,
    cy = (a.y + b.y) / 2 + (dx / length) * bow;
  if (startGap > 0) {
    // Keep the original quadratic's shape when trimming both ends. Merely
    // moving its endpoints can put the old control point behind a short
    // segment and make the departing line/arrow reverse direction.
    const point = (t: number) => ({
      x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * cx + t * t * b.x,
      y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * cy + t * t * b.y,
    });
    const boundary = (gap: number, from: GraphPoint, source: boolean) => {
      let low = 0,
        high = 1;
      for (let i = 0; i < 20; i++) {
        const middle = (low + high) / 2,
          p = point(middle);
        if (Math.hypot(p.x - from.x, p.y - from.y) < gap === source)
          low = middle;
        else high = middle;
      }
      return (low + high) / 2;
    };
    const t0 = boundary(startGap, a, true),
      t1 = boundary(endGap, b, false);
    if (t0 >= t1) return undefined;
    const start = point(t0),
      end = point(t1);
    const control = {
      x: start.x + (t1 - t0) * ((1 - t0) * (cx - a.x) + t0 * (b.x - cx)),
      y: start.y + (t1 - t0) * ((1 - t0) * (cy - a.y) + t0 * (b.y - cy)),
    };
    return { start, control, end };
  }
  // The end sits `endGap` from the target along the curve's own last
  // direction, so the arrowhead points at the node it names.
  const ex = b.x - cx,
    ey = b.y - cy,
    approach = Math.hypot(ex, ey) || 1;
  const sx = cx - a.x,
    sy = cy - a.y,
    departure = Math.hypot(sx, sy) || 1;
  return {
    start: {
      x: a.x + (sx / departure) * startGap,
      y: a.y + (sy / departure) * startGap,
    },
    control: { x: cx, y: cy },
    end: {
      x: b.x - (ex / approach) * endGap,
      y: b.y - (ey / approach) * endGap,
    },
  };
}

/** A curve as an SVG path, "" for an edge that is not drawn. */
export function graphEdgePathData(curve: GraphEdgeCurve | undefined): string {
  if (!curve) return "";
  const at = ({ x, y }: GraphPoint) =>
    `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
  return `M ${at(curve.start)} Q ${at(curve.control)} ${at(curve.end)}`;
}

/** The path of `graphEdgeCurve`, for callers that only draw it. */
export function graphEdgePath(
  ...edge: Parameters<typeof graphEdgeCurve>
): string {
  return graphEdgePathData(graphEdgeCurve(...edge));
}
