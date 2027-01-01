import { assert } from "chai";
import {
  FIRST_FIELDS,
  type Converted,
  type Doubt,
  type FieldBody,
  type ObjectId,
  type Row,
  type RowState,
  type Value,
} from "../src/modules/paperData/contract";
import type {
  Extent,
  Figure,
  Mark,
  NotDrawn,
  ShownPaper,
} from "../src/modules/paperData/viewContract";
import { A, B, SNAPSHOT, num } from "./paperDataFixtures";

export const power = "output-power";
export const rate = "repetition-rate";
export const energy = "pulse-energy";
export const medium = "gain-medium";

/** The first fields, one whose units have no prefix, and one that can be negative. */
export const FIELDS: Record<ObjectId, FieldBody> = {
  ...FIRST_FIELDS,
  loss: {
    name: "Loss",
    meaning: "Propagation loss",
    type: { kind: "number", quantity: "loss", unit: "dB/m", labels: [] },
  },
  offset: {
    name: "Offset",
    meaning: "A plain number that can be negative",
    type: { kind: "number", quantity: "plain", unit: null, labels: [] },
  },
};

export const at = (value: number, about = false): Extent => ({
  kind: "point",
  at: value,
  about,
});
export const below = (end: number): Extent => ({ kind: "below", end });
export const above = (end: number): Extent => ({ kind: "above", end });
export const between = (from: number, to: number): Extent => ({
  kind: "range",
  from,
  to,
});
/** Every number that an extent puts on the axis. */
export const numbersOf = (extent: Extent): number[] =>
  extent.kind === "point"
    ? [extent.at]
    : extent.kind === "range"
      ? [extent.from, extent.to]
      : [extent.end];

export const words = (text: string): Value => ({ kind: "text", text });
export const choice = (name: string): Value => ({
  kind: "choice",
  choice: name,
});
export const notReported: Value = { kind: "not-reported" };
/**
 * null: of the whole reading. Beside a point such a doubt is made up: today the inspector gives it
 * only to a reading without a result, so no case with the store covers it.
 */
export const doubtAt = (field: ObjectId | null): Doubt => ({
  field,
  reason: field === null ? "unread-pages" : "not-on-page",
});

let made = 0;
/** A row of its own object; `more` says what is different about it. */
export function rowWith(
  values: Record<ObjectId, Value>,
  more: Partial<Row> = {},
): Row {
  const object = "result-" + ++made;
  return {
    object,
    entry: "entry-of-" + object,
    paper: A,
    snapshot: { ...SNAPSHOT },
    point: {
      name: "Point " + made,
      why: "other",
      values: Object.fromEntries(
        Object.entries(values).map(([id, value]) => [
          id,
          { value, place: null },
        ]),
      ),
    },
    by: { kind: "client", client: "Claude" },
    state: "not-checked",
    doubts: [],
    added: [],
    known: {},
    versions: {},
    ...more,
  };
}
export const fromYear = (year: number | null) => ({
  snapshot: { ...SNAPSHOT, year },
});

/** As `deepEqual`, but a number may differ by the rounding of a few multiplications. */
export function near(
  actual: unknown,
  expected: unknown,
  label: string,
  within = 1e-12,
): void {
  if (typeof expected === "number") {
    assert.isNumber(actual, label);
    assert.isAtMost(
      Math.abs((actual as number) - expected),
      Math.abs(expected) * within,
      `${label}: ${String(actual)} for ${expected}`,
    );
  } else if (typeof expected === "object" && expected !== null) {
    assert.isOk(actual, label);
    assert.strictEqual(typeof actual, "object", label);
    const given = Object.entries(actual as object).filter(
      ([, part]) => part !== undefined,
    );
    assert.sameMembers(
      given.map(([key]) => key),
      Object.keys(expected),
      label,
    );
    for (const [key, part] of given)
      near(
        part,
        (expected as Record<string, unknown>)[key],
        `${label}.${key}`,
        within,
      );
  } else {
    assert.strictEqual(actual, expected, label);
  }
}

/** Whole numbers from 0 and less than `limit`, the same ones at every run. */
export type Random = (limit: number) => number;
export function randomFrom(seed: number): Random {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * limit);
  };
}

/**
 * The decimal point moved in the text, so that an expected number is the one that is next to
 * the exact result and comes from no multiplication.
 */
export const shifted = (digits: string, places: number) =>
  Number(`${digits}e${places}`);

/** The reasons in the order in which the first one counts. */
export const REASONS: NotDrawn[] = [
  "no-x",
  "no-y",
  "no-year",
  "not-on-log",
  "no-number",
];

type Outcome = { extent: Extent; computed: boolean } | NotDrawn;
interface Part {
  values: Record<ObjectId, Value>;
  linear: Outcome;
  log: Outcome;
  /** What is computed beside the reported value, in the base unit. */
  beside?: Converted;
}
const drawn = (
  values: Part["values"],
  extent: Extent,
  computed = false,
): Part => {
  const outcome = { extent, computed };
  return { values, linear: outcome, log: outcome };
};
const onLinear = (...of: Parameters<typeof drawn>): Part => ({
  ...drawn(...of),
  log: "not-on-log",
});
const never = (values: Part["values"], reason: NotDrawn): Part => ({
  values,
  linear: reason,
  log: reason,
});

/** The number of the table that an extent in µJ stands for, in J. */
function inJoule(extent: Extent): Converted {
  if (extent.kind === "range")
    return { sign: "=", value: extent.from / 1e6, to: extent.to / 1e6 };
  if (extent.kind === "point")
    return { sign: extent.about ? "~" : "=", value: extent.at / 1e6 };
  return {
    sign: extent.kind === "below" ? "<" : ">",
    value: extent.end / 1e6,
  };
}

const amount = (random: Random) => `${1 + random(999)}.${random(10)}`;
/** Always more than an `amount`. */
const larger = (random: Random) => `${1001 + random(900)}.5`;
const oneOf = <T>(random: Random, all: T[]) => all[random(all.length)];

/** Each makes a value of the pulse energy with what an axis in µJ has to show of it. */
const ENERGIES: ((random: Random) => Part)[] = [
  ...(["=", "~", "<", ">"] as const).map((sign) => (random: Random) => {
    const digits = amount(random);
    const [unit, places] = oneOf<[string, number]>(random, [
      ["nJ", -3],
      ["µJ", 0],
      ["uJ", 0],
      ["mJ", 3],
      ["J", 6],
      ["kJ", 9],
    ]);
    const number = shifted(digits, places);
    return drawn(
      { [energy]: num(digits, unit, sign) },
      sign === "<"
        ? below(number)
        : sign === ">"
          ? above(number)
          : at(number, sign === "~"),
    );
  }),
  (random) => {
    const [from, to] = [amount(random), larger(random)];
    return drawn(
      { [energy]: num(from, "mJ", "=", to) },
      between(shifted(from, 3), shifted(to, 3)),
    );
  },
  // A range whose ends are equal in the paper is a point.
  (random) => {
    const digits = amount(random);
    return drawn(
      { [energy]: num(digits, "mJ", "=", digits + (random(2) ? "00" : "e0")) },
      at(shifted(digits, 3)),
    );
  },
  // The same one often, so that marks lie at one place.
  () => drawn({ [energy]: num("5", "µJ") }, at(5)),
  // Reported and different from what its sources give.
  (random) => {
    const digits = amount(random);
    const values = {
      [energy]: num(digits, "µJ"),
      [power]: num("7", "W"),
      [rate]: num("1", "MHz"),
    };
    return {
      ...drawn(values, at(Number(digits))),
      beside: { sign: "=", value: 7e-6 },
    };
  },
  // The least and the largest amount that count.
  (random) => {
    const [digits, number] = oneOf<[string, number]>(random, [
      ["1e-100", 1e-94],
      ["1e100", 1e106],
    ]);
    return drawn({ [energy]: num(digits, "J") }, at(number));
  },

  () => onLinear({ [energy]: num("0", "J") }, at(0)),
  () => onLinear({ [energy]: num("0", "J", "~") }, at(0, true)),
  () => onLinear({ [energy]: num("0", "J", ">") }, above(0)),
  (random) => {
    const to = amount(random);
    return onLinear(
      { [energy]: num("0", "mJ", "=", to) },
      between(0, shifted(to, 3)),
    );
  },

  // What does not count; the last one is more than that beside a computed value.
  () => never({ [energy]: num("1.1e100", "J") }, "no-number"),
  () => never({ [energy]: num("1e92", "GJ") }, "no-number"),
  () => never({ [energy]: num("9e-101", "J") }, "no-number"),
  // Two numbers in the paper that the computer reads as one.
  () => {
    const [from, to] = ["1.00000000000000001", "1.00000000000000002"];
    return never({ [energy]: num(from, "J", "=", to) }, "no-number");
  },
  () => {
    const values = {
      [energy]: num("1e101", "J"),
      [power]: num("7", "W"),
      [rate]: num("1", "MHz"),
    };
    return {
      ...never(values, "no-number"),
      beside: { sign: "=", value: 7e-6 },
    };
  },

  () => never({}, "no-y"),
  () => never({ [energy]: notReported }, "no-y"),
  () => never({ [power]: num("7", "W") }, "no-y"),
  () =>
    never({ [power]: num("7", "W", "~"), [rate]: num("1", "Hz", ">") }, "no-y"),
  () =>
    never({ [power]: num("1e-60", "W"), [rate]: num("1e60", "Hz") }, "no-y"),
  () => never({ [power]: num("0", "W", "<"), [rate]: num("1", "MHz") }, "no-y"),

  // Computed from W and a power of ten of Hz.
  ...(["=", "~", "<", ">"] as const).map((sign) => (random: Random) => {
    const digits = amount(random);
    const places = 3 + random(4);
    const number = shifted(digits, 6 - places);
    return drawn(
      {
        [power]: num(digits, "W", sign),
        [rate]: num("1e" + places, "Hz"),
        ...(random(2) ? { [energy]: notReported } : {}),
      },
      sign === "<"
        ? below(number)
        : sign === ">"
          ? above(number)
          : at(number, sign === "~"),
      true,
    );
  }),
  (random) => {
    const digits = amount(random);
    return drawn(
      { [power]: num(digits, "W"), [rate]: num("1", "MHz", "<") },
      above(Number(digits)),
      true,
    );
  },
  (random) => {
    const digits = amount(random);
    return drawn(
      { [power]: num(digits, "W"), [rate]: num("1", "MHz", ">") },
      below(Number(digits)),
      true,
    );
  },
  (random) => {
    const [from, to] = [amount(random), larger(random)];
    return drawn(
      { [power]: num(from, "W", "=", to), [rate]: num("1", "MHz") },
      between(Number(from), Number(to)),
      true,
    );
  },
  (random) => {
    const to = amount(random);
    return onLinear(
      { [power]: num("0", "W", "=", to), [rate]: num("1", "MHz") },
      between(0, Number(to)),
      true,
    );
  },
];

/** The same for a laser wavelength on an axis in nm. */
const WAVELENGTHS: ((random: Random) => Part)[] = [
  ...(["=", "~", "<", ">"] as const).map((sign) => (random: Random) => {
    const digits = amount(random);
    const [unit, places] = oneOf<[string, number]>(random, [
      ["nm", 0],
      ["µm", 3],
      ["mm", 6],
      ["cm", 7],
    ]);
    const number = shifted(digits, places);
    return drawn(
      { wavelength: num(digits, unit, sign) },
      sign === "<"
        ? below(number)
        : sign === ">"
          ? above(number)
          : at(number, sign === "~"),
    );
  }),
  (random) => {
    const [from, to] = [amount(random), larger(random)];
    return drawn(
      { wavelength: num(from, "nm", "=", to) },
      between(Number(from), Number(to)),
    );
  },
  () => drawn({ wavelength: num("1064", "nm") }, at(1064)),
  // x is linear, whatever y is.
  () => drawn({ wavelength: num("0", "nm") }, at(0)),
  () => never({}, "no-x"),
  () => never({ wavelength: notReported }, "no-x"),
  () => never({ wavelength: num("1e92", "Gm") }, "no-number"),
  () => never({ wavelength: num("1.1e100", "m") }, "no-number"),
  () => never({ wavelength: num("1e-86", "fm") }, "no-number"),
  // The least and the largest amount that count.
  (random) => {
    const [digits, number] = oneOf<[string, number]>(random, [
      ["1e-100", 1e-91],
      ["1e100", 1e109],
    ]);
    return drawn({ wavelength: num(digits, "m") }, at(number));
  },
];
export const GENERATED_FORMS = ENERGIES.length + WAVELENGTHS.length;

/** With two spellings of one medium, and names that a locale puts in another order than `<`. */
export const MEDIA = ["Yb:YAG", "Nd:YAG", "cr:ZnSe", "Nd: YAG", "Er:YAG"];

export interface Expected {
  row: Row;
  /** What the chart has to say of the row on each scale. */
  linear: ExpectedMark | NotDrawn;
  log: ExpectedMark | NotDrawn;
  /** What the table has to say of its pulse energy, whether it is drawn or not. */
  table: { reported: Value | null; computed: Converted | null };
  medium: string | null;
}
interface ExpectedMark {
  x: { extent: Extent; computed: boolean };
  y: { extent: Extent; computed: boolean };
}

export type KnownPaper = Pick<ShownPaper, "paper" | "snapshot">;
/** What the view knows of a paper: the year that Zotero gives now. */
export const knownPaper = (paper: string, year: number | null): KnownPaper => ({
  paper,
  snapshot: { ...SNAPSHOT, title: "Title in Zotero", year },
});
const PAPERS = [A, B, "users/7/items/GGGG1111", "users/7/items/KKKK2222"];

/**
 * Rows of which the chart is known because they were made for it, and what the view knows of
 * their papers. A row was stored in or before 2001 and Zotero gives a year from 2010 on, so the
 * two are never the same. `used` collects the forms.
 */
export function generated(
  random: Random,
  x: "year" | "wavelength",
  used: Set<number>,
): { expected: Expected[]; papers: KnownPaper[] } {
  const papers = PAPERS.flatMap((paper): KnownPaper[] => {
    const known = random(4);
    if (known === 0) return [];
    if (known === 1) return [{ paper, snapshot: null }];
    return [knownPaper(paper, random(8) ? 2010 + random(12) : null)];
  });
  const expected = Array.from({ length: random(26) }, (): Expected => {
    const form = random(ENERGIES.length);
    used.add(form);
    const y = ENERGIES[form](random);
    let first: Part;
    const paper = oneOf(random, PAPERS);
    const stored = random(8) ? 1990 + random(12) : null;
    if (x === "year") {
      const known = papers.find((one) => one.paper === paper)?.snapshot;
      const year = known ? known.year : stored;
      first = year === null ? never({}, "no-year") : drawn({}, at(year));
    } else {
      const other = random(WAVELENGTHS.length);
      used.add(ENERGIES.length + other);
      first = WAVELENGTHS[other](random);
    }
    const name = random(6) ? MEDIA[random(random(5) + 1)] : null;
    const [state, doubts] = oneOf<[RowState, Doubt[]]>(random, [
      ["checked", []],
      ["not-checked", []],
      ["doubtful", [doubtAt(energy)]],
      ["doubtful", [doubtAt(medium)]],
      ["doubtful", [doubtAt(null)]],
    ]);
    const said = (scale: "linear" | "log") => {
      const parts = [first[scale], y[scale]];
      return (
        REASONS.find((reason) => parts.includes(reason)) ??
        ({ x: parts[0], y: parts[1] } as ExpectedMark)
      );
    };
    const own: Value | undefined = y.values[energy];
    return {
      table: {
        reported: own && own.kind !== "not-reported" ? own : null,
        computed:
          typeof y.linear !== "string" && y.linear.computed
            ? inJoule(y.linear.extent)
            : (y.beside ?? null),
      },
      row: rowWith(
        {
          ...first.values,
          ...y.values,
          ...(name === null
            ? random(2)
              ? { [medium]: notReported }
              : {}
            : { [medium]: words(name) }),
        },
        { ...fromYear(stored), paper, state, doubts },
      ),
      linear: said("linear"),
      log: said("log"),
      medium: name,
    };
  });
  return { expected, papers };
}

/* ------------------------------------------- numbers that are written --- */

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const POWER = `10([⁻${RAISED}]+)`;
/** A number as it is written, without a unit: digits, their power of ten, or that alone. */
export const AMOUNT = `[-−]?(?:\\d+(?:\\.\\d+)?(?:\\s?×\\s?10[⁻${RAISED}]+)?|10[⁻${RAISED}]+)`;
const PARTS = new RegExp(
  `^([-−]?)(?:(\\d+(?:\\.\\d+)?)(?:\\s?×\\s?${POWER})?|${POWER})$`,
  "u",
);

/** Digits and power of ten of a written number; null: it is none. */
export function writtenNumber(
  text: string,
): { digits: string; power: string | null; value: number } | null {
  const found = PARTS.exec(text);
  if (!found) return null;
  const [, minus, digits = "1", raised, alone] = found;
  const power =
    (raised ?? alone)?.replace(/./gu, (sign) =>
      sign === "⁻" ? "-" : String(RAISED.indexOf(sign)),
    ) ?? null;
  const signed = (minus && "-") + digits;
  return { digits: signed, power, value: Number(`${signed}e${power ?? 0}`) };
}

/* -------------------------------------------- a figure as it is drawn --- */
// Read from the elements in the window, never from `at` or `lines`. What a part is, is said
// by where it lies: nothing is found by the kind of an element or by its order.

export interface Spot {
  x: number;
  y: number;
}
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
type Line = [from: Spot, to: Spot];
/** The width of the picture. */
const WIDE = 980;

const WAYS = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};
type Way = keyof typeof WAYS;
const ASIDE: Record<Way, [Way, Way]> = {
  left: ["up", "down"],
  right: ["up", "down"],
  up: ["left", "right"],
  down: ["left", "right"],
};
const step = ({ x, y }: Spot, way: Way, by: number): Spot => ({
  x: x + WAYS[way].x * by,
  y: y + WAYS[way].y * by,
});
const distance = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** All that can draw a line or an area. */
const SHAPES = "path, line, polyline, polygon, rect, circle, ellipse";

const through = ({ a, b, c, d, e, f }: SVGMatrix, { x, y }: Spot): Spot => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});
/** From the own units of an element to those of the viewBox. */
const outOf = (svg: SVGSVGElement, element: SVGGraphicsElement) =>
  svg.getScreenCTM()!.inverse().multiply(element.getScreenCTM()!);
/**
 * An element of a figure. In the types of this project an `SVGElement` is no `Element`, because
 * its `className` is no string; here alone the two are taken for one.
 */
type Drawn = Element | SVGElement;
const styleOf = (element: Drawn) =>
  element.ownerDocument!.defaultView!.getComputedStyle(element as Element)!;

function around(spots: Spot[]): Box {
  const [xs, ys] = [spots.map(({ x }) => x), spots.map(({ y }) => y)];
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}
const cornersOf = ({ left, right, top, bottom }: Box): Spot[] => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];
export const joined = (boxes: Box[]) => around(boxes.flatMap(cornersOf));
const middleOf = ({ left, right, top, bottom }: Box): Spot => ({
  x: (left + right) / 2,
  y: (top + bottom) / 2,
});
export const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const rectOf = ({ x, y, width, height }: SVGRect): Box => ({
  left: x,
  right: x + width,
  top: y,
  bottom: y + height,
});
/** The box of an element in units of the viewBox, without the width of its lines. */
export function boxOf(svg: SVGSVGElement, element: SVGGraphicsElement): Box {
  const matrix = outOf(svg, element);
  return around(
    cornersOf(rectOf(element.getBBox())).map((spot) => through(matrix, spot)),
  );
}

/** An element of which nothing can be seen, because it or what holds it is switched off. */
function isHidden(element: Drawn): boolean {
  if (styleOf(element).visibility !== "visible") return true;
  for (let one: Drawn | null = element; one;) {
    const style = styleOf(one);
    if (style.display === "none" || Number(style.opacity) === 0) return true;
    one = one.localName === "svg" ? null : one.parentElement;
  }
  return false;
}
/** The colour that is painted; null for none, and for the white of the ground. */
const paint = (colour: string, opacity: string) =>
  Number(opacity) === 0 ||
  /^(?:none|transparent|rgba\(.*, 0\)|rgb\(255, 255, 255\))$/.test(colour)
    ? null
    : colour;

/** One element with what it paints; white is the ground and counts as nothing. */
export interface Brush {
  element: SVGGeometryElement;
  into: SVGMatrix;
  fill: string | null;
  stroke: string | null;
  box: Box;
  /** How far beyond its box it can paint. */
  room: number;
}
/** What is drawn in these elements; what is hidden or paints nothing is not drawn. */
export function brushesOf(svg: SVGSVGElement, roots: Drawn[]): Brush[] {
  return roots
    .flatMap((root) => [root, ...root.querySelectorAll(SHAPES)])
    .filter((one) => one.matches(SHAPES) && !isHidden(one))
    .map((one): Brush => {
      const element = one as SVGGeometryElement;
      const style = styleOf(element);
      const matrix = outOf(svg, element);
      const wide =
        parseFloat(style.strokeWidth) * Math.hypot(matrix.a, matrix.b);
      const stroke = wide > 0 ? paint(style.stroke, style.strokeOpacity) : null;
      return {
        element,
        into: matrix.inverse(),
        fill: paint(style.fill, style.fillOpacity),
        stroke,
        box: boxOf(svg, element),
        room: stroke === null ? 0 : 2 * wide,
      };
    })
    .filter(({ fill, stroke }) => fill !== null || stroke !== null);
}
/** What is drawn of a figure beside its marks. */
const besideMarks = ({ svg, marks }: Figure): Brush[] =>
  brushesOf(svg, [svg]).filter(
    ({ element }) => !marks.some(({ shape }) => shape.contains(element)),
  );
export const paints = (brushes: Brush[], spot: Spot): boolean =>
  brushes.some(({ element, into, fill, stroke, box, room }) => {
    if (
      spot.x < box.left - room ||
      spot.x > box.right + room ||
      spot.y < box.top - room ||
      spot.y > box.bottom + room
    )
      return false;
    const own = through(into, spot);
    return (
      (fill !== null && element.isPointInFill(own)) ||
      (stroke !== null && element.isPointInStroke(own))
    );
  });
/** How far from a place something is painted in one direction. */
function reach(brushes: Brush[], from: Spot, way: Way, limit = 90): number {
  let far = 0;
  for (let by = 0; by <= limit; by += 0.25)
    if (paints(brushes, step(from, way, by))) far = by;
  return far;
}
/** Painted without a gap; the last bit at both ends is left to how a line ends. */
function covered(brushes: Brush[], from: Spot, to: Spot): boolean {
  const long = distance(from, to);
  for (let by = 0.3; by < long - 0.3; by += 0.5)
    if (
      !paints(brushes, {
        x: from.x + ((to.x - from.x) * by) / long,
        y: from.y + ((to.y - from.y) * by) / long,
      })
    )
      return false;
  return true;
}
/** Something is painted in a box. */
export function hits(brushes: Brush[], box: Box): boolean {
  const near = brushes.filter((one) =>
    meet(box, {
      left: one.box.left - one.room - 0.1,
      right: one.box.right + one.room + 0.1,
      top: one.box.top - one.room - 0.1,
      bottom: one.box.bottom + one.room + 0.1,
    }),
  );
  if (!near.length) return false;
  for (let x = box.left; x <= box.right; x += 1)
    for (let y = box.top; y <= box.bottom; y += 1)
      if (paints(near, { x, y })) return true;
  return false;
}

/** The straight lines of an element that are painted, in units of the viewBox. */
function linesOf(svg: SVGSVGElement, brush: Brush): Line[] {
  const { element } = brush;
  const lines: Line[] = [];
  const matrix = outOf(svg, element);
  const draw = (from: Spot, to: Spot) =>
    lines.push([through(matrix, from), through(matrix, to)]);
  if (element.localName === "line") {
    const { x1, y1, x2, y2 } = element as SVGLineElement;
    draw(
      { x: x1.baseVal.value, y: y1.baseVal.value },
      { x: x2.baseVal.value, y: y2.baseVal.value },
    );
  } else if (element.localName === "rect") {
    const corners = cornersOf(rectOf(element.getBBox()));
    for (const [n, corner] of corners.entries())
      draw(corner, corners[(n + 1) % 4]);
  } else if (element.localName === "path") {
    let start: Spot = { x: 0, y: 0 };
    let at = start;
    const path = element as SVGPathElement;
    // Absolute, and nothing but M, L, C and Z.
    for (const { type, values } of path.getPathData({ normalize: true })) {
      if (type === "Z") {
        draw(at, start);
        at = start;
        continue;
      }
      const [x, y] = Array.from(values).slice(-2);
      if (type === "M") start = { x, y };
      if (type === "L") draw(at, { x, y });
      at = { x, y };
    }
  } else if (/^poly/.test(element.localName)) {
    const { points } = element as SVGPolygonElement;
    const all = Array.from({ length: points.numberOfItems }, (_, n) => {
      const { x, y } = points.getItem(n);
      return { x, y };
    });
    for (const [n, to] of all.entries())
      if (n || element.localName === "polygon") draw(all.at(n - 1)!, to);
  }
  return lines.filter(([a, b]) =>
    paints([brush], { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
  );
}

/** A text as it is read: a number that is raised is written with the raised signs. */
export function writtenText(text: SVGTextContentElement): string {
  const all = text.textContent ?? "";
  if (!all || text.getNumberOfChars() !== all.length) return all.trim();
  const line = text.getStartPositionOfChar(0).y;
  return Array.from({ length: all.length }, (_, n) => {
    const raised = text.getStartPositionOfChar(n).y < line - 1;
    if (!raised || !/[-−\d]/.test(all[n])) return all[n];
    return /\d/.test(all[n]) ? RAISED[Number(all[n])] : "⁻";
  })
    .join("")
    .trim();
}

interface DrawnAxis {
  /** The numbers that are written, each at the tick beside which it stands. */
  ticks: { text: string; value: number; at: number }[];
  small: number[];
  title: string;
  /** Where a number belongs by these ticks. */
  place(value: number): number;
}
export interface DrawnFigure {
  x: DrawnAxis;
  y: DrawnAxis;
  /** Every other text: the legend. */
  others: SVGTextElement[];
}

/**
 * The ticks that go into the frame from one side: the long ones, all of one length, and the small
 * ones, which are shorter; by how much is not said.
 */
function ticksAt(lines: Line[], side: Way, edge: number) {
  const inward = side === "left" || side === "up" ? 1 : -1;
  const [along, across] =
    side === "left" || side === "right"
      ? (["y", "x"] as const)
      : (["x", "y"] as const);
  const found = new Map<number, number>();
  for (const [a, b] of lines) {
    if (Math.abs(a[along] - b[along]) > 0.05) continue;
    const atEdge = Math.abs(a[across] - edge) < Math.abs(b[across] - edge);
    const [near, far] = atEdge ? [a, b] : [b, a];
    const long = (far[across] - near[across]) * inward;
    // What is longer is the frame.
    if (Math.abs(near[across] - edge) > 1.5 || long < 1 || long > 40) continue;
    const at = Math.round(a[along] * 100) / 100;
    found.set(at, Math.max(found.get(at) ?? 0, long));
  }
  const longest = Math.max(0, ...found.values());
  const of = (wanted: boolean) =>
    [...found]
      .filter(([, long]) => long > longest - 0.5 === wanted)
      .map(([at]) => at)
      .sort((a, b) => a - b);
  return { long: of(true), small: of(false) };
}

/** What is drawn of an axis; the numbers beside it say where its ends are. */
export function readFigure(
  figure: Figure,
  scale: "linear" | "log",
): DrawnFigure {
  const { svg, frame } = figure;
  const lines = besideMarks(figure).flatMap((one) => linesOf(svg, one));
  const texts = [...svg.querySelectorAll("text")].map((element) => {
    const text = writtenText(element);
    for (const one of [element, ...element.querySelectorAll("tspan")]) {
      const { fill, fillOpacity } = styleOf(one);
      assert.isTrue(
        !isHidden(one) && paint(fill, fillOpacity) !== null,
        `"${text}" can be seen`,
      );
    }
    return { element, text, box: boxOf(svg, element) };
  });
  const below = texts.filter(({ box }) => box.top >= frame.bottom - 1);
  const beside = texts.filter(
    (one) => !below.includes(one) && one.box.right <= frame.left + 1,
  );

  const axis = (
    written: typeof texts,
    [side, opposite]: [Way, Way],
    along: "x" | "y",
    measure: (value: number) => number,
    within: number,
  ): DrawnAxis => {
    const edges = {
      left: frame.left,
      right: frame.right,
      up: frame.top,
      down: frame.bottom,
    };
    const { long, small } = ticksAt(lines, side, edges[side]);
    const ends =
      along === "x" ? [frame.left, frame.right] : [frame.top, frame.bottom];
    const inside = (all: number[]) =>
      all.filter((at) => at > ends[0] + 0.5 && at < ends[1] - 0.5);
    const facing = ticksAt(lines, opposite, edges[opposite]);
    for (const [name, one, other] of [
      ["long", long, facing.long],
      ["small", small, facing.small],
    ] as const) {
      const [here, there] = [inside(one), inside(other)];
      assert.lengthOf(there, here.length, `${along}: ${name} ticks opposite`);
      for (const [n, at] of here.entries())
        assert.closeTo(there[n], at, 0.05, `${along}: a tick opposite`);
    }
    const numbers = written.filter(({ text }) => writtenNumber(text));
    // At an end of the axis the frame itself is the tick.
    const places = [...inside(long), ...ends];
    const ticks = numbers
      .map(({ text, box }) => {
        const middle = middleOf(box)[along];
        const [at] = [...places].sort(
          (a, b) => Math.abs(a - middle) - Math.abs(b - middle),
        );
        assert.isTrue(
          box.left > -0.5 && box.right < WIDE + 0.5,
          `${along}: ${text} is in the picture`,
        );
        // Where it would leave the picture in the middle of its tick, the last one at x moves
        // left by what is too much; `within`, 5 units at x, is the margin that it may keep.
        const half = (box.right - box.left) / 2;
        const over = along === "x" ? Math.max(0, at + half - WIDE) : 0;
        assert.isTrue(
          middle < at + within && middle > at - over - within,
          `${along}: ${text} is at the tick ${at}, ${over} too far: ${JSON.stringify(box)}`,
        );
        return { text, value: writtenNumber(text)!.value, at };
      })
      .sort((a, b) => a.value - b.value);
    assert.isAtLeast(ticks.length, 2, `${along}: numbers`);
    for (const at of inside(long))
      assert.lengthOf(
        ticks.filter((tick) => tick.at === at),
        1,
        `${along}: one number at the long tick ${at}`,
      );
    const [first, last] = [ticks[0], ticks.at(-1)!];
    const place = (value: number) =>
      first.at +
      ((measure(value) - measure(first.value)) /
        (measure(last.value) - measure(first.value))) *
        (last.at - first.at);
    for (const { text, value, at } of ticks)
      assert.closeTo(at, place(value), 0.1, `${along}: where ${text} belongs`);
    return {
      ticks,
      small: inside(small),
      title: written
        .filter((one) => !numbers.includes(one))
        .map(({ text }) => text)
        .join(" "),
      place,
    };
  };

  return {
    x: axis(below, ["down", "up"], "x", (value) => value, 5),
    y: axis(
      beside,
      ["left", "right"],
      "y",
      scale === "log" ? Math.log10 : (value) => value,
      9,
    ),
    others: texts
      .filter((one) => !below.includes(one) && !beside.includes(one))
      .map(({ element }) => element),
  };
}

/** Form and colour of a full mark or of its sign in the legend. */
export interface Look {
  colour: string;
  /** Where it paints on five rings around its middle, measured by its own size. */
  form: boolean[];
  /** Half of its longer side. */
  size: number;
  /** From its place to the middle of its box: a triangle can stand on its centre of mass. */
  offset: Spot;
  /** How far it is painted from its place, straight in one direction. */
  reach: Record<Way, number>;
  /** How far any part of it goes in one direction. */
  extent: Record<Way, number>;
}
const SPOKES = 16;
const formAt = (brushes: Brush[], middle: Spot, size: number) =>
  [0.4, 0.65, 0.9, 1.25, 1.33].flatMap((ring) =>
    Array.from({ length: SPOKES }, (_, n) =>
      paints(brushes, {
        x: middle.x + Math.cos((n / SPOKES) * 2 * Math.PI) * ring * size,
        y: middle.y + Math.sin((n / SPOKES) * 2 * Math.PI) * ring * size,
      }),
    ),
  );
export function lookOf(brushes: Brush[], place?: Spot): Look {
  assert.isNotEmpty(brushes, "a form");
  const box = joined(brushes.map((one) => one.box));
  const middle = middleOf(box);
  const size = Math.max(box.right - box.left, box.bottom - box.top) / 2;
  const at = place ?? middle;
  const over = brushes.filter((one) => paints([one], middle)).at(-1);
  assert.exists(over, "a form is full: its middle is painted");
  // With half the width of its lines, of which `room` is twice the whole.
  const outer = joined(
    brushes.map(({ box: { left, right, top, bottom }, room }) => ({
      left: left - room / 4,
      right: right + room / 4,
      top: top - room / 4,
      bottom: bottom + room / 4,
    })),
  );
  return {
    extent: {
      left: at.x - outer.left,
      right: outer.right - at.x,
      up: at.y - outer.top,
      down: outer.bottom - at.y,
    },
    colour: (over!.fill ?? over!.stroke)!,
    form: formAt(brushes, middle, size),
    size,
    offset: { x: middle.x - at.x, y: middle.y - at.y },
    reach: {
      left: reach(brushes, at, "left", 40),
      right: reach(brushes, at, "right", 40),
      up: reach(brushes, at, "up", 40),
      down: reach(brushes, at, "down", 40),
    },
  };
}
/** In how many of 80 places two forms are not the same. */
export const unlike = (a: boolean[], b: boolean[]) =>
  a.filter((painted, n) => painted !== b[n]).length;
/** The form on the cap of a range, as far as bar and cap leave it to be seen. */
export function halfForm(
  { svg, marks }: Figure,
  index: number,
  end: Spot,
  full: Look,
): boolean[] {
  return formAt(
    brushesOf(svg, [marks[index].shape]),
    { x: end.x + full.offset.x / 2, y: end.y + full.offset.y / 2 },
    full.size / 2,
  );
}

interface Side {
  ends: number[];
  middle: number;
  /** To where a bound leaves the value open. */
  open: Way | null;
}
function sideOf(
  extent: Extent,
  place: DrawnAxis["place"],
  [lower, upper]: [Way, Way],
): Side {
  const ends = numbersOf(extent).map(place);
  return {
    ends,
    middle: (ends[0] + ends.at(-1)!) / 2,
    open:
      extent.kind === "below" ? lower : extent.kind === "above" ? upper : null,
  };
}
/** Where the numbers of a mark belong by what is written at the axes (decision 14). */
export function placesOf(
  { x, y }: Pick<Mark, "x" | "y">,
  axes: Pick<DrawnFigure, "x" | "y">,
) {
  const across = sideOf(x.extent, axes.x.place, ["left", "right"]);
  const up = sideOf(y.extent, axes.y.place, ["down", "up"]);
  const centre: Spot = { x: across.middle, y: up.middle };
  const bars: { ends: Line; out: [Way, Way] }[] = [];
  if (across.ends.length === 2)
    bars.push({
      ends: across.ends.map((x) => ({ x, y: centre.y })) as Line,
      out: ["left", "right"],
    });
  if (up.ends.length === 2)
    bars.push({
      ends: up.ends.map((y) => ({ x: centre.x, y })) as Line,
      out: ["down", "up"],
    });
  const arrows = [across.open, up.open].filter((way) => way !== null);
  return { centre, bars, arrows };
}

/**
 * All that decision 14 says of one mark, against the elements that are drawn for it: `full` is
 * the form of a point of the same group. Then `at` and `lines` against the same.
 */
export function checkMark(
  { svg, frame, marks }: Figure,
  index: number,
  mark: Pick<Mark, "x" | "y">,
  axes: DrawnFigure,
  full: Look,
  label: string,
): void {
  const { shape, at, lines } = marks[index];
  const brushes = brushesOf(svg, [shape]);
  const { centre, bars, arrows } = placesOf(mark, axes);
  const expected: Line[] = bars.map(({ ends }) => ends);
  let thick = 0;

  for (const { ends, out } of bars) {
    const [from, to] = ends;
    assert.isTrue(covered(brushes, from, to), `${label}: a bar ${out.join()}`);
    const quarter = {
      x: from.x + (to.x - from.x) / 4,
      y: from.y + (to.y - from.y) / 4,
    };
    const own = Math.max(
      ...ASIDE[out[0]].map((way) => reach(brushes, quarter, way, 12)),
    );
    thick = Math.max(thick, own);
    const [along, across] =
      from.x === to.x ? (["y", "x"] as const) : (["x", "y"] as const);
    for (const [n, end] of ends.entries()) {
      const way = out[n];
      const cap = brushes
        .flatMap((one) => linesOf(svg, one))
        .some(
          ([a, b]) =>
            Math.abs(a[along] - end[along]) < 0.8 &&
            Math.abs(b[along] - end[along]) < 0.8 &&
            Math.min(a[across], b[across]) < end[across] - own - 1 &&
            Math.max(a[across], b[across]) > end[across] + own + 1,
        );
      assert.isTrue(cap, `${label}: a cap at the end ${way}`);
      const beyond = reach(brushes, end, way, 40);
      const part = beyond / full.reach[way];
      assert.isTrue(
        part > 0.3 && part < 0.8,
        `${label}: half the form at the end ${way}, ${part} of the full one`,
      );
      const inForm = step(end, way, beyond * 0.6);
      assert.isTrue(
        brushes.some(
          (one) =>
            paints([one], inForm) &&
            [one.fill, one.stroke].includes(full.colour),
        ),
        `${label}: the colour of its group at the end ${way}`,
      );
    }
  }

  for (const way of arrows) {
    // Behind the form, or beside the bar from which it starts.
    const start = bars.length ? thick : full.extent[way];
    const long = reach(brushes, centre, way);
    const tip = step(centre, way, long);
    assert.isAbove(long, start + 2, `${label}: an arrow ${way}`);
    assert.isTrue(
      tip.x > frame.left - 0.5 &&
        tip.x < frame.right + 0.5 &&
        tip.y > frame.top - 0.5 &&
        tip.y < frame.bottom + 0.5,
      `${label}: the arrow ${way} ends in the frame, ${JSON.stringify(tip)}`,
    );
    assert.isTrue(covered(brushes, centre, tip), `${label}: whole ${way}`);
    const widths: number[] = [];
    for (let by = start + 0.5; by <= long; by += 0.25)
      widths.push(
        ASIDE[way]
          .map((side) => reach(brushes, step(centre, way, by), side, 12))
          .reduce((sum, one) => sum + one, 0),
      );
    const widest = Math.max(...widths);
    const about = `${label}: ${way}, widths ${widths.join(" ")}`;
    // Between form and head there is the line alone, or the bound would look like a point.
    assert.isAbove(widest, widths[0] + 1, `${about}: a head that stands free`);
    assert.isBelow(widths.at(-1)!, widest - 1, `${about}: it points there`);
    // The depth of the head, both its ends to a twentieth of a unit.
    const wide = (by: number) =>
      ASIDE[way]
        .map((side) => reach(brushes, step(centre, way, by), side, 12))
        .reduce((sum, one) => sum + one, 0) >
      widths[0] + 1;
    let [base, end] = [
      start + 0.5 + 0.25 * widths.findIndex((one) => one > widths[0] + 1),
      long,
    ];
    while (wide(base - 0.05)) base -= 0.05;
    while (paints(brushes, step(centre, way, end + 0.05))) end += 0.05;
    assert.isAtLeast(end - base, 4.85, `${about}: a head 5 units deep`);
    expected.push([centre, tip]);
  }

  const inBars = bars.flatMap(({ out }) => out);
  for (const way of Object.keys(WAYS) as Way[]) {
    if (arrows.includes(way) || inBars.includes(way)) continue;
    const beyond = reach(brushes, centre, way, 40);
    if (bars.length)
      assert.isAtMost(beyond, thick + 0.5, `${label}: no form in the middle`);
    else
      assert.closeTo(
        beyond,
        full.reach[way],
        0.5,
        `${label}: the full form, and nothing else ${way}`,
      );
  }
  if (bars.length)
    for (const [x, y] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ])
      assert.isFalse(
        paints(brushes, {
          x: centre.x + x * (thick + 0.7),
          y: centre.y + y * (thick + 0.7),
        }),
        `${label}: no form where bars or arrows meet`,
      );

  assert.closeTo(at.x, centre.x, 0.15, `${label}: at, x`);
  assert.closeTo(at.y, centre.y, 0.15, `${label}: at, y`);
  if (!expected.length) expected.push([centre, centre]);
  /** From one place to the other; an arrow may be told to its tip or into its head. */
  const same = (a: Line, [from, to]: Line, arrow: boolean) => {
    const long = distance(from, to);
    const part = distance(a[0], a[1]) / long;
    return arrow
      ? distance(a[0], from) < 0.3 &&
          part > 0.5 &&
          part * long < long + 0.6 &&
          distance(a[1], {
            x: from.x + (to.x - from.x) * part,
            y: from.y + (to.y - from.y) * part,
          }) < 0.3
      : distance(a[0], from) < 0.3 && distance(a[1], to) < 0.3;
  };
  const told = lines.map(({ x1, y1, x2, y2 }): [Line, Line] => {
    const [a, b] = [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
    return [
      [a, b],
      [b, a],
    ];
  });
  const fits = (both: [Line, Line], n: number) => {
    const arrow = arrows.length > 0 && n >= bars.length;
    return both.some((line) => same(line, expected[n], arrow));
  };
  for (const n of expected.keys())
    assert.isTrue(
      told.some((both) => fits(both, n)),
      `${label}: a line for ${JSON.stringify(expected[n])} in ${JSON.stringify(lines)}`,
    );
  for (const both of told)
    assert.isTrue(
      distance(both[0][0], centre) + distance(both[0][1], centre) < 0.3 ||
        [...expected.keys()].some((n) => fits(both, n)),
      `${label}: nothing is drawn at ${JSON.stringify(both[0])}`,
    );
}

/** One group of the legend: its name as it stands there, line by line, and its sign. */
export interface Entry {
  name: string;
  lines: string[];
  italic: boolean;
  box: Box;
  key: Look;
}
/** The entries of the legend for these names; every text that is left over is a fault. */
export function readLegend(
  figure: Figure,
  { others }: DrawnFigure,
  names: string[],
  heading?: string,
): Entry[] {
  const { svg } = figure;
  // A line is what stands at one height in one text.
  const lines = others.flatMap((text) => {
    const all = text.textContent ?? "";
    assert.equal(text.getNumberOfChars(), all.length, all);
    const matrix = outOf(svg, text);
    const found: { height: number; text: string; boxes: Box[] }[] = [];
    for (let n = 0; n < all.length; n++) {
      const height = text.getStartPositionOfChar(n).y;
      let line = found.at(-1);
      if (!line || Math.abs(line.height - height) > 1)
        found.push((line = { height, text: "", boxes: [] }));
      line.text += all[n];
      line.boxes.push(
        around(
          cornersOf(rectOf(text.getExtentOfChar(n))).map((spot) =>
            through(matrix, spot),
          ),
        ),
      );
    }
    return found.map((line) => ({
      text: line.text.trim(),
      box: joined(line.boxes),
      italic: styleOf(text.querySelector("tspan") ?? text).fontStyle,
    }));
  });
  if (heading && lines[0]?.text === heading && names[0] !== heading)
    lines.shift();
  const signs = besideMarks(figure).filter(
    ({ box }) => box.right - box.left < 30 && box.bottom - box.top < 30,
  );
  const bare = (text: string) => text.replace(/\s+/g, "");
  const entries = names.map((name): Entry => {
    const own: typeof lines = [];
    const text = () => own.map((line) => line.text).join("");
    while (lines.length && bare(text()).length < bare(name).length)
      own.push(lines.shift()!);
    assert.equal(bare(text()), bare(name), "a name in the legend");
    const [first] = own;
    const whole = joined(own.map((line) => line.box));
    const beside = signs
      .filter(
        ({ box }) =>
          middleOf(box).y > whole.top - 2 &&
          middleOf(box).y < whole.bottom + 2 &&
          middleOf(box).x < first.box.left,
      )
      .sort((a, b) => middleOf(b.box).x - middleOf(a.box).x);
    assert.isNotEmpty(beside, `a sign beside ${name}`);
    const key = beside.filter(
      ({ box }) => middleOf(beside[0].box).x - middleOf(box).x < 1.5,
    );
    return {
      name,
      lines: own.map((line) => line.text),
      italic: first.italic === "italic",
      box: joined([...own, ...key].map(({ box }) => box)),
      key: lookOf(key),
    };
  });
  assert.isEmpty(
    lines.map(({ text }) => text),
    "no text but axes and legend",
  );
  return entries;
}

/** Elements, attributes and texts of a figure, line by line, without the size of the whole. */
export function treeOf(svg: Drawn): string[] {
  const lines: string[] = [];
  const walk = (element: Drawn, depth: number) => {
    const attributes = Array.from(element.attributes)
      .filter(({ name }) => depth || !/^(?:xmlns|width$|height$)/.test(name))
      .map(({ name, value }) => `${name}=${value}`)
      .sort();
    lines.push(`${depth} ${element.localName} ${attributes.join(" ")}`);
    for (const node of Array.from(element.childNodes))
      if (node!.nodeType === 1) walk(node as Element, depth + 1);
      else if (node!.nodeValue?.trim())
        lines.push(`${depth} "${node!.nodeValue.trim()}"`);
  };
  walk(svg, 0);
  return lines;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
function crcOf(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** The chunks of a PNG, whose lengths and check sums are right. */
function chunksOf(png: Uint8Array): { type: string; data: Uint8Array }[] {
  assert.deepEqual(Array.from(png.slice(0, 8)), SIGNATURE);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: { type: string; data: Uint8Array }[] = [];
  let start = 8;
  while (start < png.length) {
    const length = view.getUint32(start);
    const body = png.slice(start + 4, start + 8 + length);
    const type = String.fromCharCode(...body.slice(0, 4));
    assert.equal(view.getUint32(start + 8 + length), crcOf(body), type);
    chunks.push({ type, data: body.slice(4) });
    start += 12 + length;
  }
  assert.equal(start, png.length, "nothing after the last chunk");
  return chunks;
}
/** Chunks of a picture; none of them can hold a text or a time. */
const CHUNKS = "IHDR PLTE tRNS gAMA cHRM sRGB sBIT iCCP bKGD pHYs IDAT IEND";
/** A PNG of 160 mm with 300 dots per inch that holds the picture and nothing else. */
export function checkPicture(png: Uint8Array): void {
  const chunks = chunksOf(png);
  const types = chunks.map(({ type }) => type);
  assert.equal(types[0], "IHDR");
  assert.equal(types.at(-1), "IEND");
  for (const type of types)
    assert.include(CHUNKS.split(" "), type, "no text and no time");
  const numbers = (type: string) => {
    const found = chunks.filter((chunk) => chunk.type === type);
    assert.lengthOf(found, 1, type);
    const [{ data }] = found;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return [view.getUint32(0), view.getUint32(4), data[8]];
  };
  assert.deepEqual(numbers("IHDR").slice(0, 2), [1890, 1350]);
  assert.deepEqual(numbers("pHYs"), [11811, 11811, 1]);
  assert.isBelow(types.indexOf("pHYs"), types.indexOf("IDAT"));
}

/** The pixels of a PNG, each as red, green, blue and opacity from 0 to 255. */
export async function pixelsOf(
  win: Window & typeof globalThis,
  png: Uint8Array,
) {
  const picture = await win.createImageBitmap(
    new win.Blob([png], { type: "image/png" }),
  );
  const { width, height } = picture;
  const canvas = win.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas",
  ) as HTMLCanvasElement;
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext(
    "2d",
  ) as unknown as CanvasRenderingContext2D;
  context.drawImage(picture, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  return {
    width,
    height,
    data,
    at(x: number, y: number): number[] {
      const start = 4 * (Math.round(y) * width + Math.round(x));
      return Array.from(data.slice(start, start + 4));
    },
  };
}
