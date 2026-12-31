import { assert } from "chai";
import {
  axisTexts as textsOfAxis,
  drawFigure as figureOf,
  figureFile as fileOfFigure,
  marksAt as marksNear,
} from "../src/modules/paperData/chartFigure";
import { axisOf, chartOf } from "../src/modules/paperData/chartModel";
import type {
  Computed,
  Converted,
  FieldBody,
  Quantity,
  Value,
} from "../src/modules/paperData/contract";
import { showComputed as textOfComputed } from "../src/modules/paperData/typedValue";
import {
  convert,
  unitFactor,
  unitsOf as unitsOfQuantity,
} from "../src/modules/paperData/values";
import type {
  AxisTexts,
  Chart,
  ChartView,
  DrawFigure,
  Extent,
  Figure,
  FigureFile,
  FigurePicture,
  Mark,
  MarksAt,
  ShowComputed,
  UnitsOf,
} from "../src/modules/paperData/viewContract";
import { figurePicture as pictureOfFigure } from "../src/modules/paperData/zoteroFigure";
import {
  AMOUNT,
  FIELDS,
  above,
  at,
  below,
  between,
  boxOf,
  brushesOf,
  checkMark,
  checkPicture,
  energy,
  generated,
  hits,
  joined,
  lookOf,
  medium,
  meet,
  halfForm,
  numbersOf,
  paints,
  pixelsOf,
  placesOf,
  power,
  randomFrom,
  rate,
  readFigure,
  readLegend,
  rowWith,
  treeOf,
  unlike,
  words,
  writtenNumber,
  type Box,
  type DrawnFigure,
  type Look,
  type Spot,
} from "./paperChartFixtures";
import { A, B, num } from "./paperDataFixtures";
import { endWindow, openWindow, startWindow } from "./paperViewFixture";

const drawFigure: DrawFigure = figureOf;
const marksAt: MarksAt = marksNear;
const axisTexts: AxisTexts = textsOfAxis;
const figureFile: FigureFile = fileOfFigure;
const figurePicture: FigurePicture = pictureOfFigure;
const showComputed: ShowComputed = textOfComputed;
const unitsOf: UnitsOf = unitsOfQuantity;

const SCALES = ["linear", "log"] as const;
type Scale = (typeof SCALES)[number];
const efficiency = "slope-efficiency-incident";

/* ------------------------------------------------- charts of the test --- */

type Groups = ChartView["groups"];
interface Given {
  x: Extent;
  y: Extent;
  group?: number;
}
const chartWith = (more: Partial<Chart> = {}): Chart => ({
  x: "wavelength",
  y: power,
  unit: "W",
  scale: "linear",
  group: null,
  ...more,
});
let made = 0;
/** A chart of exactly these marks, in this order. */
function viewOf(
  given: Given[],
  more: Partial<Chart> = {},
  groups: Groups = [],
): ChartView {
  const marks = given.map(({ x, y, group }): Mark => {
    const object = "result-of-chart-" + ++made;
    return {
      ...{ object, entry: "entry-of-" + object, paper: A },
      state: "not-checked",
      group: group ?? null,
      x: { extent: x, computed: false },
      y: { extent: y, computed: false },
    };
  });
  const chart = chartWith({ group: groups.length ? medium : null, ...more });
  return { chart, marks, notDrawn: [], groups };
}
const spot = (x: number, y: number, group?: number): Given => ({
  ...{ x: at(x), y: at(y) },
  ...(group === undefined ? {} : { group }),
});
const value = (name: string): Groups[number] => ({ kind: "value", name });
const FIVE: Groups = [
  value("Nd:YAG"),
  value("Yb:YAG"),
  value("Er:YAG"),
  { kind: "other" },
  { kind: "unspecified" },
];
const nameOf = (group: Groups[number]) =>
  group.kind === "value"
    ? group.name
    : group.kind === "other"
      ? "Other"
      : "Unspecified";

let win: Awaited<ReturnType<typeof openWindow>>;
let host: HTMLElement;
function draw(view: ChartView, fields = FIELDS): Figure {
  const figure = drawFigure(win.document, view, fields);
  assert.lengthOf(figure.marks, view.marks.length);
  host.replaceChildren(figure.svg);
  return figure;
}
const brushesAt = ({ svg, marks }: Figure, n: number) =>
  brushesOf(svg, [marks[n].shape]);
const boxAt = (figure: Figure, n: number): Box =>
  joined(brushesAt(figure, n).map(({ box }) => box));
const inside = (box: Box, { left, right, top, bottom }: Box) =>
  box.left >= left - 0.05 &&
  box.right <= right + 0.05 &&
  box.top >= top - 0.05 &&
  box.bottom <= bottom + 0.05;
/** The box of a text without the room that a font keeps above and below its letters. */
const letters = ({ left, right, top, bottom }: Box): Box => {
  const room = 0.22 * Math.min(bottom - top, right - left, 20);
  return {
    left: left + (right - left < bottom - top ? room : 0),
    right: right - (right - left < bottom - top ? room : 0),
    top: top + room,
    bottom: bottom - room,
  };
};
const channels = (colour: string) =>
  colour
    .match(/[\d.]+/g)!
    .map(Number)
    .slice(0, 3);
const bare = (text: string) => text.replace(/\s+/g, "");

/** The name of the field and its unit, and nothing else but signs between them. */
function checkTitle(title: string, field: string, unit: string | null) {
  assert.include(title, field);
  assert.equal(
    title.replace(field, "").replace(/[\s,;:/()[\]]/g, ""),
    unit ?? "",
    title,
  );
}
function sameNumbers(actual: number[], expected: number[], label: string) {
  const [a, b] = [actual, expected].map((all) =>
    [...all].sort((one, other) => one - other),
  );
  const about = `${label}: ${a.join(" ")} for ${b.join(" ")}`;
  assert.lengthOf(a, b.length, about);
  for (const [n, number] of a.entries())
    assert.closeTo(number, b[n], 0.15, about);
}

/* ------------------------------------------------ numbers at the axis --- */

type Axis = ReturnType<typeof axisOf>;
const linear = (...ticks: number[]): Axis => ({
  low: ticks[0],
  high: ticks.at(-1)!,
  scale: "linear",
  ticks,
});
const log = (...ticks: number[]): Axis => ({
  ...linear(...ticks),
  scale: "log",
});
/** Digits without zeros at their end, a hyphen for the sign, no space. */
function shortest(text: string): string {
  const number = writtenNumber(text);
  assert.isNotNull(number, text);
  const { digits, power } = number!;
  const short = digits.includes(".") ? digits.replace(/\.?0+$/, "") : digits;
  return power === null ? short : `${short}e${power}`;
}
/** Axis, the numbers as `shortest` gives them, of years. */
const WRITTEN: [string, Axis, string[], boolean?][] = [
  [
    "without the rounding of the computer",
    linear(0, 0.1, 0.2, 0.1 * 3, 0.4, 0.5),
    ["0", "0.1", "0.2", "0.3", "0.4", "0.5"],
  ],
  ["with a negative number", linear(-4, -2, 0, 2), ["-4", "-2", "0", "2"]],
  ["plain up to exactly 10000", linear(0, 5000, 10000), ["0", "5000", "10000"]],
  [
    "with the power of ten of the largest above it",
    linear(0, 5000, 10000, 15000),
    ["0", "0.5e4", "1e4", "1.5e4"],
  ],
  [
    "as the design has it",
    linear(0, 50000, 100000, 150000),
    ["0", "0.5e5", "1e5", "1.5e5"],
  ],
  ["plain at steps of 0.001", linear(0, 0.001, 0.002), ["0", "0.001", "0.002"]],
  [
    "with a power of ten at a smaller step",
    linear(0, 0.0005, 0.001),
    ["0", "0.5e-3", "1e-3"],
  ],
  [
    "with a power of ten at a small step of a large number",
    linear(5000, 5000.0005, 5000.001),
    ["5e3", "5.0000005e3", "5.000001e3"],
  ],
  [
    "of years, always plain",
    linear(0, 5000, 10000, 15000),
    ["0", "5000", "10000", "15000"],
    true,
  ],
  [
    "on a logarithmic axis plain from 0.001 to 10000",
    log(0.001, 0.01, 0.1, 1, 10, 100, 1000, 10000),
    ["0.001", "0.01", "0.1", "1", "10", "100", "1000", "10000"],
  ],
  [
    "on a logarithmic axis all as powers when one is less",
    log(0.0001, 0.001, 0.01, 0.1, 1),
    ["1e-4", "1e-3", "1e-2", "1e-1", "1e0"],
  ],
  [
    "on a logarithmic axis all as powers when one is more",
    log(1, 1000, 1e6),
    ["1e0", "1e3", "1e6"],
  ],
];
/** Extents whose axis is taken as `axisOf` makes it. */
const AXES: [Extent[], readonly Scale[], boolean?][] = [
  [[at(5)], SCALES],
  [[at(3e-15)], SCALES],
  [[at(0)], ["linear"]],
  [[at(-3), at(5)], ["linear"]],
  [[at(1e4), at(1e-6)], SCALES],
  [[between(35, 86)], SCALES],
  [[at(9000), at(9999)], SCALES],
  [[at(1064), at(1064.1)], SCALES],
  [[at(1064), at(1064.0001)], ["linear"]],
  [[at(1000000), at(1000001)], ["linear"]],
  [[at(0.0123), at(0.0124)], SCALES],
  [[at(1e-100), at(1e100)], SCALES],
  [[at(1e100)], SCALES],
  [[at(-1e100), at(1e100)], ["linear"]],
  [[at(2012), at(2025)], ["linear"], true],
  [[at(1), at(9999)], ["linear"], true],
  [[at(9999)], ["linear"], true],
];

/** The power of ten of a number, without the rounding of a logarithm. */
const tensOf = (number: number) => Number(number.toExponential().split("e")[1]);
/** What the design says of the numbers of any axis; `label` names the case. */
function checkTexts(axis: Axis, whole: boolean, label: string) {
  const { ticks, scale } = axis;
  const texts = axisTexts(axis, whole);
  const about = `${label}: ${texts.join(", ")} for ${ticks.join(", ")}`;
  assert.lengthOf(texts, ticks.length, about);
  assert.lengthOf([...new Set(texts)], texts.length, about + ": alike");
  const numbers = texts.map((text) => {
    const number = writtenNumber(text);
    assert.isNotNull(number, `${about}: "${text}" is a number`);
    return number!;
  });
  const largest = Number(Math.max(...ticks.map(Math.abs)).toPrecision(12));
  /** Eight steps of the computer's numbers at a tick itself, not at the largest one. */
  const eightSteps = (tick: number) =>
    tick && 8 * 2 ** (Math.floor(Math.log2(Math.abs(tick))) - 52);
  if (scale === "log") {
    const plain = ticks.every((tick) => tick >= 0.000999 && tick <= 10001);
    for (const [n, { digits, power, value }] of numbers.entries()) {
      assert.equal(power === null, plain, about);
      if (!plain) assert.equal(digits, "1", about);
      if (!plain) assert.match(texts[n], /^10/, about);
      assert.closeTo(value / ticks[n], 1, 1e-9, about);
    }
    return;
  }
  const step = Number((ticks[1] - ticks[0]).toPrecision(3));
  const plain = whole || (largest <= 10000 && step >= 0.001);
  const tens = plain ? 0 : tensOf(largest);
  // A step is 1, 2 or 5 of its power of ten, so that one more is never needed.
  const decimals = Math.max(0, tens - tensOf(step));
  for (const [n, { digits, power, value }] of numbers.entries()) {
    if (value === 0) {
      // Beside plain numbers "0.0" would do too.
      assert.match(digits, plain ? /^0(?:\.0+)?$/ : /^0$/, about);
      assert.isNull(power, about);
    } else {
      assert.equal(power, plain ? null : String(tens), about);
      assert.equal(digits.split(".")[1]?.length ?? 0, decimals, about);
    }
    // What the design allows (its test 9): a part in 1e9 of the step or, where the numbers of
    // the computer are coarser than that, eight steps of them.
    assert.closeTo(
      value,
      ticks[n],
      Math.max(step * 1e-9, eightSteps(ticks[n])),
      about,
    );
  }
}

/* --------------------------------------------------- where marks lie --- */

const POINTS: [string, Extent, Extent][] = [
  ["a point", at(1500), at(20)],
  ["'<'", below(1500), below(20)],
  ["'>'", above(1500), above(20)],
  ["a range", between(1300, 1700), between(5, 60)],
];

const OPPOSITE = {
  left: "right",
  right: "left",
  up: "down",
  down: "up",
} as const;
/**
 * Of any mark: its place, the side of its arrows, that it lies in the frame; `offsets` keeps
 * where the form of each group stands about its place. `checkMark` says more of a few.
 */
function checkPlace(
  figure: Figure,
  n: number,
  mark: Pick<Mark, "x" | "y" | "group">,
  axes: DrawnFigure,
  offsets: Map<number | null, Spot>,
  label: string,
) {
  const { centre, bars, arrows } = placesOf(mark, axes);
  const about = `${label}: ${JSON.stringify([mark.x.extent, mark.y.extent])}`;
  assert.closeTo(figure.marks[n].at.x, centre.x, 0.3, about);
  assert.closeTo(figure.marks[n].at.y, centre.y, 0.3, about);
  const box = boxAt(figure, n);
  const beyond = {
    left: centre.x - box.left,
    right: box.right - centre.x,
    up: centre.y - box.top,
    down: box.bottom - centre.y,
  };
  if (!bars.length && !arrows.length) {
    const offset = {
      x: (beyond.right - beyond.left) / 2,
      y: (beyond.down - beyond.up) / 2,
    };
    const size = Math.max(box.right - box.left, box.bottom - box.top) / 2;
    assert.isAtMost(Math.hypot(offset.x, offset.y), size * 0.34, about);
    const first = offsets.get(mark.group) ?? offset;
    offsets.set(mark.group, first);
    assert.closeTo(offset.x, first.x, 0.1, about);
    assert.closeTo(offset.y, first.y, 0.1, about);
  }
  for (const { ends } of bars)
    for (const { x, y } of ends)
      assert.isTrue(
        x > box.left - 0.3 &&
          x < box.right + 0.3 &&
          y > box.top - 0.3 &&
          y < box.bottom + 0.3,
        `${about}: to both ends`,
      );
  for (const way of arrows)
    assert.isAbove(beyond[way], beyond[OPPOSITE[way]] + 1, `${about}: ${way}`);
  assert.isTrue(
    inside(box, figure.frame),
    `${about}: in the frame, ${JSON.stringify(box)}`,
  );
}

/* -------------------------------------------------------- the legend --- */

type Corner = "top left" | "top right" | "bottom left" | "bottom right";
/** Marks at the middle of each side: they hold the axes and leave the corners free. */
const EDGES: [number, number][] = [
  [1050, 50],
  [1950, 50],
  [1500, 5],
  [1500, 95],
  [1500, 50],
];
const IN_CORNER: Record<Corner, [number, number][]> = {
  "top left": [
    [1050, 95],
    [1090, 90],
    [1070, 86],
  ],
  "top right": [
    [1950, 95],
    [1910, 90],
    [1930, 86],
  ],
  "bottom left": [
    [1050, 5],
    [1090, 10],
    [1070, 14],
  ],
  "bottom right": [
    [1950, 5],
    [1910, 10],
    [1930, 14],
  ],
};
const CORNERS = Object.keys(IN_CORNER) as Corner[];
/** Where marks lie, and the corner that is left for the legend; null: none. */
const TAKEN: [string, Corner[], Corner | null][] = [
  ["no mark in a corner", [], "top left"],
  ["marks top left", ["top left"], "top right"],
  ["marks at the top", ["top left", "top right"], "bottom left"],
  [
    "marks in three corners",
    ["top left", "top right", "bottom left"],
    "bottom right",
  ],
  ["marks everywhere but top left", CORNERS.slice(1), "top left"],
  [
    "marks top left and at the bottom",
    ["top left", "bottom left", "bottom right"],
    "top right",
  ],
  ["marks in all corners", CORNERS, null],
];
const BESIDE: Partial<Chart> = { y: efficiency, unit: "%" };
/** One mark at each place, the groups in turn, so that each has a mark at the edges. */
const spread = (places: [number, number][], groups: Groups): Given[] =>
  places.map(([x, y], n) =>
    spot(x, y, groups.length ? n % groups.length : undefined),
  );

const LONG = "Er:YAG ceramic waveguide ".repeat(4).slice(0, 79);
const UNBROKEN = "Nd0.01Y2.99Al5O12:".repeat(5).slice(0, 79);
const LEGENDS: [string, Groups][] = [
  ["one group", [value("Nd:YAG")]],
  ["nothing but 'Unspecified'", [{ kind: "unspecified" }]],
  ["two groups", [value("Nd:YAG"), { kind: "unspecified" }]],
  ["three groups", FIVE.slice(0, 3)],
  ["four groups", FIVE.slice(0, 4)],
  ["five groups", FIVE],
  [
    "values that are called as the program calls its own groups",
    [
      value("Other"),
      value("Unspecified"),
      value("Yb:YAG"),
      { kind: "other" },
      { kind: "unspecified" },
    ],
  ],
  [
    "names of 80 letters that differ only in the last one",
    ["A", "B", "C"].map((last) => value(LONG + last)),
  ],
  [
    "such names without a space",
    ["A", "B", "C"].map((last) => value(UNBROKEN + last)),
  ],
  [
    "such names after a short word",
    ["A", "B", "C"].map((last) => value(`Nd: ${UNBROKEN.slice(0, 75)}${last}`)),
  ],
  ["a name of 40 letters", [value(LONG.slice(0, 39) + "A"), value("Nd:YAG")]],
];

/**
 * Three names of 80 letters in three lines each, a short word and then one that no line can hold,
 * and the two groups of the program: no legend is higher.
 */
const HIGHEST: Groups = [
  ...["A", "B", "C"].map((last) =>
    value(`Nd: ${UNBROKEN.slice(0, 75)}${last}`),
  ),
  { kind: "other" },
  { kind: "unspecified" },
];
const HIGHEST_LINES = 3 * 3 + 2;
type Ends = [low: number, high: number];
/**
 * The lowest and the highest number on x and on y, and the groups. With a legend the marks have to
 * reach every corner; 1e100 would lie at two thirds of a linear axis that ends at 1.5e100.
 */
const ENDS: [string, Scale, Ends, Ends, Groups][] = [
  ["exactly a twentieth", "linear", [5, 95], [5, 95], []],
  [
    "exactly a twentieth, under the highest legend",
    "linear",
    [5, 95],
    [5, 95],
    HIGHEST,
  ],
  // The least room that a linear axis leaves: the numbers lie just inside a step.
  [
    "far from 0, just inside a step, under the highest legend",
    "linear",
    [1000.5, 1999.5],
    [5.5, 14.6],
    HIGHEST,
  ],
  [
    "negative, just inside a step, under the highest legend",
    "linear",
    [-0.9545, -0.0445],
    [-0.9545, -0.0445],
    HIGHEST,
  ],
  [
    "negative, just inside a step",
    "linear",
    [-0.999, -0.001],
    [-0.999, -0.001],
    [],
  ],
  // The least room that a logarithmic axis leaves. From 1 to 1e6 it is half a decade of six at
  // each side; from 1 to 1e7 and from 0.1 to 1e6 half a one of seven at one side.
  [
    "five decades with half a one free, under the highest legend",
    "log",
    [5, 95],
    [3.17, 3.15e5],
    HIGHEST,
  ],
  [
    "five decades with least room below, under the highest legend",
    "log",
    [5, 95],
    [3.17, 3.17e5],
    HIGHEST,
  ],
  [
    "five decades with least room above, under the highest legend",
    "log",
    [5, 95],
    [3.16, 3.16e5],
    HIGHEST,
  ],
  ["ten decades", "log", [5, 95], [1, 1e10], []],
  ["ten decades, under the highest legend", "log", [5, 95], [1, 1e10], HIGHEST],
  [
    "the least and the largest number, linear",
    "linear",
    [1e-100, 1e100],
    [1e-100, 1e100],
    [],
  ],
  [
    "the least and a very large number, linear, under the highest legend",
    "linear",
    [1e-100, 9.5e99],
    [1e-100, 9.5e99],
    HIGHEST,
  ],
  [
    "the least and the largest number, logarithmic",
    "log",
    [1e-100, 1e100],
    [1e-100, 1e100],
    [],
  ],
  [
    "the least and the largest number, logarithmic, under the highest legend",
    "log",
    [1e-100, 9.5e99],
    [1e-100, 1e100],
    HIGHEST,
  ],
];

/**
 * At least 22 units of the picture between each end of an axis and every drawn number (decision
 * 14), by the numbers that are written there.
 */
function checkRoom(
  { frame }: Figure,
  axes: DrawnFigure,
  marks: Pick<Mark, "x" | "y">[],
  label: string,
) {
  for (const [axis, from, to] of [
    ["x", frame.left, frame.right],
    ["y", frame.top, frame.bottom],
  ] as const)
    for (const mark of marks)
      for (const number of numbersOf(mark[axis].extent)) {
        const place = axes[axis].place(number);
        assert.isAtLeast(
          Math.min(place - from, to - place),
          21.8,
          `${label}: room at ${number} on ${axis}`,
        );
      }
}

/** The legend against the marks that are drawn; gives where it lies and how many lines it has. */
function checkLegend(
  figure: Figure,
  view: ChartView,
  label: string,
): Box & { lines: number } {
  const axes = readFigure(figure, view.chart.scale);
  const names = view.groups.map(nameOf);
  const entries = readLegend(figure, axes, names, FIELDS[medium].name);
  const looks = view.groups.map((_, group): Look => {
    const n = view.marks.findIndex(
      (mark) =>
        mark.group === group &&
        mark.x.extent.kind === "point" &&
        mark.y.extent.kind === "point",
    );
    return lookOf(brushesAt(figure, n), placesOf(view.marks[n], axes).centre);
  });
  for (const [n, { name, lines, italic, key }] of entries.entries()) {
    const about = `${label}: ${name}`;
    assert.equal(italic, view.groups[n].kind !== "value", `${about}, italic`);
    for (const line of lines) assert.isAtMost(line.length, 40, about);
    if (name.length <= 40) assert.deepEqual(lines, [name], about);
    // The next line begins after a space, or within a word that no line can hold.
    let from = 0;
    for (const line of lines) {
      assert.equal(name.slice(from, from + line.length), line, about);
      from += line.length;
      if (name[from] === " ") from++;
      else if (from < name.length) {
        const [word] = name.slice(name.lastIndexOf(" ", from) + 1).split(" ");
        assert.isAbove(word.length, 40, `${about}, where it breaks`);
      }
    }
    assert.equal(from, name.length, `${about}, whole`);
    assert.equal(key.colour, looks[n].colour, `${about}, colour`);
    for (const [other, look] of looks.entries())
      if (other !== n)
        assert.isBelow(
          unlike(key.form, looks[n].form),
          unlike(key.form, look.form),
          `${about}, the form of ${names[other]}`,
        );
  }
  const whole = joined(entries.map(({ box }) => box));
  for (const n of figure.marks.keys())
    assert.isFalse(
      hits(brushesAt(figure, n), whole),
      `${label}: the legend covers mark ${n}`,
    );
  for (const [n, { box }] of entries.entries())
    for (const later of entries.slice(n + 1))
      assert.isFalse(
        meet(letters(box), letters(later.box)),
        `${label}: one entry on another`,
      );
  return { ...whole, lines: entries.flatMap(({ lines }) => lines).length };
}

/* ----------------------------------------------------------- the file --- */

const ELEMENTS = new Set(
  "svg g path line polyline polygon rect circle ellipse text tspan".split(" "),
);
const ATTRIBUTES = new Set(
  [
    "xmlns version viewBox width height x y x1 y1 x2 y2 cx cy r rx ry dx dy d",
    "points transform fill fill-opacity fill-rule stroke stroke-width",
    "stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit opacity",
    "font-family font-size font-weight font-style font-stretch text-anchor",
    "dominant-baseline alignment-baseline baseline-shift letter-spacing",
    "word-spacing shape-rendering text-rendering preserveAspectRatio xml:space",
  ]
    .join(" ")
    .split(" "),
);
/** Numbers, colours, words and paths; no address and nothing that the window has to say. */
function checkAttribute(name: string, value: string) {
  const about = `${name}="${value}"`;
  assert.isTrue(ATTRIBUTES.has(name), about);
  if (name === "xmlns") {
    assert.equal(value, "http://www.w3.org/2000/svg", about);
    return;
  }
  assert.match(
    value,
    name === "font-family" ? /^[-\w\s,"']+$/ : /^[-+\w\s.,#()%]*$/,
    about,
  );
  assert.notMatch(value, /url|var\(|calc|current|inherit|context/i, about);
}

/* -------------------------------------------------- computed numbers --- */

const inUnit = (field: string, unit: string): FieldBody => {
  const body = FIELDS[field];
  if (body.type.kind !== "number") throw new Error(field + " is no number");
  return { ...body, type: { ...body.type, unit } };
};
/** A computed field for each kind of unit, and what it comes from. */
const COMPUTED: Partial<Record<Quantity, Pick<Computed, "field" | "from">>> = {
  power: { field: "peak-power", from: [power, rate, "pulse-duration"] },
  energy: { field: "pulse-energy", from: [power, rate] },
  ratio: {
    field: "optical-efficiency-incident",
    from: [power, "incident-pump-power"],
  },
};
const peak = "peak-power";
const say = (value: Converted, field: FieldBody) => {
  const { type } = field;
  const kind = type.kind === "number" ? COMPUTED[type.quantity] : undefined;
  assert.exists(kind, `${field.name} can be computed`);
  return showComputed({ ...kind!, value, differs: false }, field);
};
const SAID = new RegExp(
  `^(?:([<>~])\\s?)?(${AMOUNT})(?:\\s?[–—-]\\s?(${AMOUNT}))?\\s?([^\\s\\d]+)$`,
  "u",
);
/** One step of the fourth digit of a number, in the base unit. */
const stepOf = (number: number, factor: number) =>
  10 ** (Math.floor(Math.log10(number / factor)) - 3) * factor;

/** What decision 16 says of a computed number as it is written. */
function checkSaid(value: Converted, field: FieldBody) {
  const text = say(value, field);
  const about = `"${text}" for ${JSON.stringify(value)}`;
  const found = SAID.exec(text);
  assert.isNotNull(found, about);
  const [, sign = "=", from, to, unit] = found!;
  const { type } = field;
  if (type.kind !== "number") throw new Error("no number field");
  assert.equal(unit, type.unit, about);
  assert.equal(sign, value.sign, about);
  assert.equal(to !== undefined, value.to !== undefined, about);
  const factor = unitFactor(unit, type.quantity)!;
  const inBase = (amount: string) => {
    const { digits, power } = writtenNumber(amount)!;
    const short = digits.replace(".", "").replace(/^0+|0+$/g, "");
    assert.isAtMost(short.length, 4, `${about}: four digits`);
    // The decimal point is moved before the number is rounded.
    return convert(num(`${digits}e${power ?? 0}`, unit), field)!.value;
  };
  const upwards = (amount: string, exact: number) => {
    const written = inBase(amount);
    assert.isAtLeast(written, exact, `${about}: up`);
    if (exact === 0) assert.equal(written, 0, about);
    else assert.isBelow(written - exact, stepOf(exact, factor) * 1.000001);
  };
  const downwards = (amount: string, exact: number) => {
    const written = inBase(amount);
    assert.isAtMost(written, exact, `${about}: down`);
    if (exact === 0) assert.equal(written, 0, about);
    else assert.isBelow(exact - written, stepOf(exact, factor) * 1.000001);
  };
  if (value.to !== undefined) {
    downwards(from, value.value);
    upwards(to, value.to);
    assert.notEqual(shortest(from), shortest(to), `${about}: two ends`);
    assert.isBelow(inBase(from), inBase(to), about);
  } else if (value.sign === "<") upwards(from, value.value);
  else if (value.sign === ">") downwards(from, value.value);
  else if (value.value === 0) assert.equal(inBase(from), 0, about);
  else
    assert.isAtMost(
      Math.abs(inBase(from) - value.value),
      (stepOf(value.value, factor) / 2) * 1.000001,
      `${about}: the nearest`,
    );
}

describe("Paper data: the figure of a chart", function () {
  this.timeout(120_000);

  before(async function () {
    await startWindow();
    win = await openWindow();
    host = win.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    host.style.cssText =
      "position:fixed; left:0; top:0; width:980px; height:700px;";
    win.document.getElementById("citation-center-host")!.append(host);
  });

  after(endWindow);

  /* ----------------------------------------------------- positions --- */

  for (const scale of SCALES)
    for (const [across, x] of POINTS)
      for (const [up, , y] of POINTS)
        it(`draws ${across} on x with ${up} on y, ${scale}`, function () {
          const view = viewOf([spot(1050, 90), spot(1950, 2), { x, y }], {
            scale,
          });
          const figure = draw(view);
          const axes = readFigure(figure, scale);
          const [reference] = view.marks;
          const full = lookOf(
            brushesAt(figure, 0),
            placesOf(reference, axes).centre,
          );
          for (const [n, name] of ["reference", "low", "mark"].entries())
            checkMark(figure, n, view.marks[n], axes, full, name);
          for (const n of figure.marks.keys())
            assert.isTrue(inside(boxAt(figure, n), figure.frame), "in it");
        });

  for (const [name, scale, [left, right], [low, high], groups] of ENDS)
    it(
      "leaves form and arrow their room at both ends of both axes: " + name,
      function () {
        const [x, y] = [
          (left + right) / 2,
          scale === "log" ? Math.sqrt(low * high) : (low + high) / 2,
        ];
        const legend = groups.length > 0;
        // A point of each group says what its form is; those in the corners leave the legend none.
        const points = legend
          ? [
              spot(x, y, 0),
              spot(left, low, 1),
              spot(left, high, 2),
              spot(right, low, 3),
              spot(right, high, 4),
            ]
          : [spot(x, y)];
        const bounds: Given[] = [
          { x: below(left), y: at(y) },
          { x: above(right), y: at(y) },
          { x: at(x), y: below(low) },
          { x: at(x), y: above(high) },
          { x: below(left), y: below(low) },
          { x: below(left), y: above(high) },
          { x: above(right), y: below(low) },
          { x: above(right), y: above(high) },
        ];
        const ofEach = groups.flatMap((_, group) =>
          bounds.map((bound) => ({ ...bound, group })),
        );
        const view = viewOf(
          [...points, ...(legend ? ofEach : bounds)],
          { scale },
          groups,
        );
        const figure = draw(view);
        const { frame } = figure;
        const axes = readFigure(figure, scale);
        if (legend) {
          const { top, bottom, lines } = checkLegend(figure, view, name);
          assert.isTrue(top >= 0 && bottom <= frame.top, "above the frame");
          assert.equal(lines, HIGHEST_LINES, "the highest legend");
        }
        checkRoom(figure, axes, view.marks, name);
        const looks = points.map((_, n) =>
          lookOf(brushesAt(figure, n), placesOf(view.marks[n], axes).centre),
        );
        for (const [n, mark] of view.marks.entries()) {
          const about = `mark ${n}, ${JSON.stringify([mark.x.extent, mark.y.extent])}`;
          assert.isTrue(
            inside(boxAt(figure, n), frame),
            `${about}: in the frame`,
          );
          checkMark(figure, n, mark, axes, looks[mark.group ?? 0], about);
        }
      },
    );

  it("leaves 22 units free, and gives every arrow its head, wherever the numbers lie between two steps, under the highest legend", function () {
    for (const [low, high] of [
      [5.05, 14.95],
      [-0.99, -0.01],
      [-1.01, 0.01],
      [-0.0999, 0.9],
      [100.01, 199.9],
      [2.02, 7.98],
      // More than a twentieth of the upper end above 0, and less than the 22 units.
      [0.051, 0.9],
      [0.055, 0.88],
      [0.3, 4.9],
    ]) {
      const [x, y] = [1500, (low + high) / 2];
      const view = viewOf(
        [
          spot(x, y, 0),
          spot(1001, low, 1),
          spot(1001, high, 2),
          spot(1999, low, 3),
          spot(1999, high, 4),
          { x: at(x), y: below(low), group: 0 },
          { x: at(x), y: above(high), group: 0 },
          { x: below(1001), y: at(y), group: 0 },
          { x: above(1999), y: at(y), group: 0 },
        ],
        {},
        HIGHEST,
      );
      const figure = draw(view);
      const about = `${low} to ${high}`;
      const { bottom, lines } = checkLegend(figure, view, about);
      assert.isAtMost(bottom, figure.frame.top, about);
      assert.equal(lines, HIGHEST_LINES, about);
      const axes = readFigure(figure, "linear");
      checkRoom(figure, axes, view.marks, about);
      const { centre } = placesOf(view.marks[0], axes);
      const look = lookOf(brushesAt(figure, 0), centre);
      for (const n of [5, 6, 7, 8]) {
        assert.isTrue(inside(boxAt(figure, n), figure.frame), about);
        checkMark(figure, n, view.marks[n], axes, look, `${about}, mark ${n}`);
      }
    }
  });

  it("draws every mark of generated charts at its numbers, in the frame, beside numbers that are those of the axis", function () {
    // The forms of all five groups, from points that lie free of each other.
    const five = viewOf(
      FIVE.map((_, group) => spot(1100 + 200 * group, 50, group)),
      BESIDE,
      FIVE,
    );
    const drawnFive = draw(five);
    const axesOfFive = readFigure(drawnFive, "linear");
    const looks = five.marks.map((mark, n) =>
      lookOf(brushesAt(drawnFive, n), placesOf(mark, axesOfFive).centre),
    );
    const lookIn = ({ groups }: ChartView, group: number | null) => {
      const kind = group === null ? "value" : groups[group].kind;
      const kinds = { value: group ?? 0, other: 3, unspecified: 4 };
      return looks[kinds[kind]];
    };

    const random = randomFrom(7);
    let marks = 0;
    let arrows = 0;
    for (let dataset = 0; dataset < 40; dataset++) {
      const x = dataset % 2 ? "wavelength" : "year";
      const { expected, papers } = generated(random, x, new Set());
      const said = new Map(expected.map((one) => [one.row.object, one]));
      for (const scale of SCALES) {
        const view = chartOf(
          expected.map(({ row }) => row),
          chartWith({ x, y: energy, unit: "µJ", scale, group: medium }),
          FIELDS,
          papers,
        );
        if (!view.marks.length) continue;
        const label = `dataset ${dataset}, ${x}, ${scale}`;
        const figure = draw(view);
        const axes = readFigure(figure, scale);
        checkRoom(figure, axes, view.marks, label);
        const { left, right, top, bottom } = figure.frame;
        for (const [axis, of, whole, long] of [
          ["x", "linear", x === "year", right - left],
          ["y", scale, false, bottom - top],
        ] as const) {
          const texts = axes[axis].ticks.map(({ text }) => bare(text));
          const about = `${label}, ${axis}: ${texts.join(", ")}`;
          assert.lengthOf([...new Set(texts)], texts.length, about);
          assert.notMatch(texts.join(), /(?:^|,)[-−]/, `${about}: negative`);
          const extents = view.marks.map((mark) => mark[axis].extent);
          assert.deepEqual(
            texts,
            // The axis of the frame that is drawn.
            axisTexts(axisOf(extents, of, whole, 22 / long), whole).map(bare),
            about,
          );
        }
        const offsets = new Map<number | null, Spot>();
        for (const [n, { object, entry, group }] of view.marks.entries()) {
          const mark = said.get(object)![scale];
          if (typeof mark === "string") throw new Error(`${label}: ${mark}`);
          assert.deepEqual(
            [figure.marks[n].object, figure.marks[n].entry],
            [object, entry],
          );
          const about = `${label}, mark ${n}`;
          checkPlace(figure, n, { ...mark, group }, axes, offsets, about);
          marks++;
          // The whole arrow of every bound, its head free of the form and in the frame.
          const { bars, arrows: ways } = placesOf(mark, axes);
          if (ways.length && !bars.length) {
            checkMark(figure, n, mark, axes, lookIn(view, group), about);
            arrows++;
          }
          if (n)
            assert.isOk(
              figure.marks[n - 1].shape.compareDocumentPosition(
                figure.marks[n].shape,
              ) & 4,
              `${about}: over the one before`,
            );
        }
      }
    }
    assert.isAbove(marks, 300);
    assert.isAbove(arrows, 30);
  });

  it("draws a negative number where the axis says it, on y and on x", function () {
    for (const [x, y] of [
      ["wavelength", "offset"],
      ["offset", "offset"],
    ]) {
      const place = (number: number): Given => ({
        x: at(x === "offset" ? number : 1500 + number),
        y: at(number),
      });
      const view = viewOf([place(-3), place(0), place(5)], {
        ...{ x, y, unit: null },
      });
      const figure = draw(view);
      const axes = readFigure(figure, "linear");
      assert.isBelow(axes.y.ticks[0].value, 0);
      const offsets = new Map<number | null, Spot>();
      for (const [n, mark] of view.marks.entries())
        checkPlace(figure, n, mark, axes, offsets, `${x}, ${n}`);
      checkTitle(axes.y.title, FIELDS.offset.name, null);
    }
  });

  /* ---------------------------------------------------- frame, axes --- */

  it("has the frame of the design in black on white, and names each axis with its unit", function () {
    for (const [more, x, unitOfX, y, unitOfY] of [
      [{}, "Laser wavelength", "nm", "Average output power", "W"],
      [
        { unit: "mW", scale: "log" },
        "Laser wavelength",
        "nm",
        "Average output power",
        "mW",
      ],
      [
        { x: efficiency, y: "beam-quality", unit: null },
        FIELDS[efficiency].name,
        "%",
        FIELDS["beam-quality"].name,
        null,
      ],
    ] as [Partial<Chart>, string, string | null, string, string | null][]) {
      const figure = draw(viewOf([spot(1050, 5), spot(1950, 95)], more));
      const { svg, frame, marks } = figure;
      assert.equal(svg.getAttribute("viewBox"), "0 0 980 700");
      for (const [side, place] of Object.entries({
        left: 86,
        right: 958,
        top: 20,
        bottom: 634,
      }))
        assert.closeTo(frame[side as keyof Box], place, 0.01, side);
      const axes = readFigure(figure, more.scale ?? "linear");
      checkTitle(axes.x.title, x, unitOfX);
      checkTitle(axes.y.title, y, unitOfY);
      const others = brushesOf(svg, [svg]).filter(
        ({ element }) => !marks.some(({ shape }) => shape.contains(element)),
      );
      for (let part = 0.013; part < 1; part += 0.083) {
        const across = frame.left + (frame.right - frame.left) * part;
        const down = frame.top + (frame.bottom - frame.top) * part;
        for (const place of [
          { x: across, y: frame.top },
          { x: across, y: frame.bottom },
          { x: frame.left, y: down },
          { x: frame.right, y: down },
        ])
          assert.isTrue(paints(others, place), "a line on each side");
      }
      for (const { fill, stroke } of others)
        for (const colour of [fill, stroke])
          if (colour) assert.isBelow(Math.max(...channels(colour)), 60, colour);
    }
  });

  it("writes years on x, plain, and calls the axis 'Year'", function () {
    const years = { x: "year" as const };
    const figure = draw(viewOf([spot(2012, 5), spot(2025, 95)], years));
    const { x } = readFigure(figure, "linear");
    checkTitle(x.title, "Year", null);
    assert.deepEqual(
      x.ticks.map(({ text }) => text),
      ["2010", "2015", "2020", "2025", "2030"],
    );
    const whole = [];
    for (let year = 2011; year < 2030; year++)
      if (year % 5) whole.push(x.place(year));
    sameNumbers(x.small, whole, "each whole year");
    // From 1940 to 2040 they would be one hundred.
    const long = draw(viewOf([spot(1950, 5), spot(2020, 95)], years));
    const wide = readFigure(long, "linear").x;
    assert.isAtMost(wide.small.length, wide.ticks.length);
  });

  it("has one small tick in the middle on a linear axis, and those of a logarithmic one where each decade is written", function () {
    const linearOnes = readFigure(
      draw(viewOf([spot(1050, 5), spot(1950, 95)])),
      "linear",
    );
    for (const axis of ["x", "y"] as const) {
      const { ticks, small, place } = linearOnes[axis];
      const middles = ticks
        .slice(1)
        .map(({ value }, n) => place((value + ticks[n].value) / 2));
      sameNumbers(small, middles, axis);
    }
    const decades = readFigure(
      draw(viewOf([spot(1050, 0.2), spot(1950, 90)], { scale: "log" })),
      "log",
    ).y;
    const parts = decades.ticks
      .slice(0, -1)
      .flatMap(({ value }) =>
        [2, 3, 4, 5, 6, 7, 8, 9].map((n) => decades.place(n * value)),
      );
    sameNumbers(decades.small, parts, "2 to 9 of each decade");
    const jumps = readFigure(
      draw(viewOf([spot(1050, 1e-6), spot(1950, 1e4)], { scale: "log" })),
      "log",
    ).y;
    assert.isAtLeast(jumps.ticks[1].value / jumps.ticks[0].value, 99);
    assert.isEmpty(jumps.small, "not every decade has its number");
  });

  it("draws a logarithmic axis from and to the powers of ten that leave half a decade free", function () {
    for (const [low, high, from, to] of [
      [0.0086, 30, 0.001, 100],
      [5, 50, 1, 1000],
      [3.17, 3.15e5, 1, 1e6],
    ]) {
      const figure = draw(
        viewOf([spot(1050, low), spot(1950, high)], { scale: "log" }),
      );
      // By the numbers that are written, wherever they stand.
      const { place } = readFigure(figure, "log").y;
      const about = `${low} to ${high}`;
      assert.closeTo(place(from), figure.frame.bottom, 0.15, about);
      assert.closeTo(place(to), figure.frame.top, 0.15, about);
    }
  });

  it("gives long numbers at y their room, and no text lies on another", function () {
    for (const [y, scale, x] of [
      [[5, 95], "linear", [1050, 1950]],
      [[9990.001, 9990.004], "linear", [1050, 1950]],
      [[1.2345e-7, 1.2349e-7], "linear", [1050, 1950]],
      [[1e-100, 1e100], "log", [1050, 1950]],
      [[2e5, 9e5], "linear", [1064, 1064.004]],
      [[0.02, 9000], "log", [2e6, 9e6]],
    ] as const) {
      const figure = draw(
        viewOf([spot(x[0], y[0]), spot(x[1], y[1])], { scale }),
      );
      const { svg, frame } = figure;
      readFigure(figure, scale);
      assert.isAtLeast(frame.left, 85.99, "never further left");
      const texts = [...svg.querySelectorAll("text")].map((text) => ({
        text: text.textContent ?? "",
        box: boxOf(svg, text),
      }));
      for (const [n, { text, box }] of texts.entries()) {
        const about = `${text} at ${y.join(" and ")}`;
        assert.isTrue(
          inside(letters(box), { left: 0, right: 980, top: 0, bottom: 700 }),
          `${about}: in the picture`,
        );
        for (const later of texts.slice(n + 1))
          assert.isFalse(
            meet(letters(box), letters(later.box)),
            `${about}: on ${later.text}`,
          );
      }
    }
  });

  it("moves the last number at x left as far as it must, so that none leaves the picture", function () {
    for (const [from, to] of [
      [1050, 1950],
      [1.05e7, 1.95e7],
      [1064.0105, 1064.0195],
    ]) {
      const figure = draw(viewOf([spot(from, 5), spot(to, 95)]));
      // Holds each number against the picture and its tick; the last one alone may stand aside,
      // where it would leave the picture, and no further than it must.
      const { ticks } = readFigure(figure, "linear").x;
      const last = ticks.at(-1)!;
      assert.closeTo(last.at, figure.frame.right, 0.1, "one at the right end");
    }
  });

  it("writes the decimals that the step needs at every number but zero", function () {
    for (const [ticks, expected] of [
      [
        [0, 50000, 100000, 150000],
        ["0", "0.5 × 10⁵", "1.0 × 10⁵", "1.5 × 10⁵"],
      ],
      [
        [0, 100000, 200000],
        ["0", "1 × 10⁵", "2 × 10⁵"],
      ],
      [
        [0.5, 1, 1.5],
        ["0.5", "1.0", "1.5"],
      ],
    ] as [number[], string[]][])
      assert.deepEqual(
        axisTexts(linear(...ticks)).map((text) => text.replace(/\s/g, " ")),
        expected,
      );
  });

  for (const [name, axis, expected, whole = false] of WRITTEN)
    it("writes the numbers at an axis " + name, function () {
      const texts = axisTexts(axis, whole);
      assert.deepEqual(texts.map(shortest), expected, texts.join(", "));
      checkTexts(axis, whole, name);
    });

  it("writes the numbers of any axis in one form, no two alike, and each so that it can be read back", function () {
    for (const [extents, scales, whole = false] of AXES)
      for (const scale of scales)
        checkTexts(
          axisOf(extents, scale, whole),
          whole,
          `${scale}, ${JSON.stringify(extents)}`,
        );
    const random = randomFrom(11);
    for (let round = 0; round < 400; round++) {
      const start = Number(`${1 + random(9)}.${random(1e6)}e${random(16) - 8}`);
      const other = start * (1 + Number(`1e-${random(9)}`) * (1 + random(90)));
      for (const scale of SCALES)
        checkTexts(
          axisOf([at(start), at(other)], scale),
          false,
          `${scale}, ${start} and ${other}`,
        );
    }
  });

  /* --------------------------------------------------------- marks --- */

  it("draws the same figure whatever the state, the paper, 'about' and 'computed' of a result", function () {
    const plain = viewOf(
      [
        spot(1050, 90, 0),
        spot(1950, 2, 1),
        { x: between(1300, 1700), y: below(20), group: 1 },
      ],
      { scale: "log" },
      FIVE.slice(0, 2),
    );
    const before = treeOf(draw(plain).svg);
    const changed = (change: (mark: Mark) => Mark) => ({
      ...plain,
      marks: plain.marks.map(change),
    });
    const about = (extent: Extent): Extent =>
      extent.kind === "point" ? { ...extent, about: true } : extent;
    for (const [name, view] of Object.entries({
      checked: changed((mark) => ({ ...mark, state: "checked" })),
      doubtful: changed((mark) => ({ ...mark, state: "doubtful" })),
      paper: changed((mark) => ({ ...mark, paper: B })),
      result: changed((mark) => ({ ...mark, object: "x", entry: "y" })),
      about: changed(({ x, y, ...mark }) => ({
        ...mark,
        x: { ...x, extent: about(x.extent) },
        y: { ...y, extent: about(y.extent) },
      })),
      computed: changed(({ x, y, ...mark }) => ({
        ...mark,
        x: { ...x, computed: true },
        y: { ...y, computed: true },
      })),
      "not drawn": {
        ...plain,
        notDrawn: [{ reason: "no-y" as const, object: "z" }],
      },
    }))
      assert.deepEqual(treeOf(draw(view).svg), before, name);
  });

  it("gives each group a colour and a form of its own, also on the caps of a range", function () {
    const given = FIVE.flatMap((_, group): Given[] => {
      const x = 1100 + 200 * group;
      return [
        spot(x, 70, group),
        { x: between(x - 60, x + 60), y: at(30), group },
        { x: at(x), y: between(42, 58), group },
      ];
    });
    const view = viewOf(given, BESIDE, FIVE);
    const figure = draw(view);
    const axes = readFigure(figure, "linear");
    const looks = FIVE.map((_, group) =>
      lookOf(
        brushesAt(figure, 3 * group),
        placesOf(view.marks[3 * group], axes).centre,
      ),
    );
    for (const [group, look] of looks.entries()) {
      const name = nameOf(FIVE[group]);
      for (const [other, second] of looks.entries()) {
        if (other === group) continue;
        const about = `${name} and ${nameOf(FIVE[other])}`;
        assert.notEqual(look.colour, second.colour, about);
        assert.isAbove(unlike(look.form, second.form), 3, about);
      }
      for (const n of [3 * group + 1, 3 * group + 2]) {
        checkMark(figure, n, view.marks[n], axes, look, `a range of ${name}`);
        for (const end of placesOf(view.marks[n], axes).bars[0].ends) {
          const half = halfForm(figure, n, end, look);
          for (const [other, second] of looks.entries())
            if (other !== group)
              assert.isBelow(
                unlike(half, look.form),
                unlike(half, second.form),
                `the caps of ${name} have the form of ${nameOf(FIVE[other])}`,
              );
        }
      }
    }
    // The three values have a hue, "Unspecified" has none.
    const hue = (look: Look) => {
      const parts = channels(look.colour);
      return Math.max(...parts) - Math.min(...parts);
    };
    for (const look of looks.slice(0, 3)) assert.isAbove(hue(look), 30);
    const [grey] = channels(looks[4].colour);
    assert.isBelow(hue(looks[4]), 13, looks[4].colour);
    assert.isTrue(grey > 60 && grey < 210, looks[4].colour);

    // Colour and form belong to the place in the groups, or to "Other" and "Unspecified".
    const firstOf = (groups: Groups, group?: number) => {
      const other = viewOf(
        [spot(1050, 50, group), spot(1950, 60, group)],
        BESIDE,
        groups,
      );
      const drawn = draw(other);
      const axes = readFigure(drawn, "linear");
      const { centre } = placesOf(other.marks[0], axes);
      return { look: lookOf(brushesAt(drawn, 0), centre), drawn };
    };
    for (const [groups, group, expected] of [
      [[value("Tm:YAG")], 0, 0],
      [[value("Tm:YAG"), value("Ho:YAG")], 1, 1],
      [[{ kind: "unspecified" }], 0, 4],
      [[value("Tm:YAG"), { kind: "unspecified" }], 1, 4],
      [[...FIVE.slice(0, 3), { kind: "unspecified" }], 3, 4],
      [FIVE.slice(0, 4), 3, 3],
      [[], undefined, 0],
    ] as [Groups, number | undefined, number][]) {
      const { look, drawn } = firstOf(groups, group);
      const about = `${groups.map(nameOf).join(", ")}: ${group}`;
      assert.equal(look.colour, looks[expected].colour, about);
      assert.isAtMost(unlike(look.form, looks[expected].form), 2, about);
      if (!groups.length)
        assert.isEmpty(
          readFigure(drawn, "linear").others.map((text) => text.textContent),
          "no legend without a group field",
        );
    }
  });

  /* -------------------------------------------------------- legend --- */

  for (const [name, groups] of LEGENDS)
    it("names in the legend " + name, function () {
      const places = [
        ...EDGES,
        ...EDGES.map(([x, y]): [number, number] => [
          x === 1500 ? 1540 : x,
          y === 50 ? 44 : y,
        ]),
      ];
      const view = viewOf(spread(places, groups), BESIDE, groups);
      const figure = draw(view);
      const whole = checkLegend(figure, view, name);
      assert.isTrue(
        inside(whole, figure.frame) ||
          (whole.bottom <= figure.frame.top && whole.top >= 0),
        JSON.stringify(whole),
      );
      if (groups.length <= 3 && nameOf(groups[0]).length < 40)
        assert.isTrue(inside(whole, figure.frame), "there is room in it");
    });

  for (const [name, taken, expected] of TAKEN)
    it("puts the legend where it covers nothing: " + name, function () {
      const groups = FIVE.slice(0, 2);
      const places = [
        ...EDGES,
        ...taken.flatMap((corner) => IN_CORNER[corner]),
      ];
      const view = viewOf(spread(places, groups), BESIDE, groups);
      const figure = draw(view);
      const { frame } = figure;
      const { left, right, top, bottom } = checkLegend(figure, view, name);
      if (expected === null) {
        assert.isAbove(frame.top, 20.5, "the frame begins lower");
        assert.isAtMost(bottom, frame.top);
        assert.isTrue(top >= 0 && left >= 0 && right <= 980, "in the picture");
        assert.closeTo(frame.bottom, 634, 0.01);
        return;
      }
      assert.closeTo(frame.top, 20, 0.01);
      const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
      const found =
        (middle.y < (frame.top + frame.bottom) / 2 ? "top" : "bottom") +
        (middle.x < (frame.left + frame.right) / 2 ? " left" : " right");
      assert.equal(found, expected);
      assert.isTrue(inside({ left, right, top, bottom }, frame));
    });

  it("puts the legend beside a bar and an arrow that go through a corner", function () {
    const groups = FIVE.slice(0, 2);
    const edges = spread(EDGES, groups);
    for (const [name, mark, expected] of [
      ["a bar", { x: between(1050, 1450), y: at(94) }, "right"],
      ["an upright bar", { x: at(1070), y: between(60, 95) }, "right"],
      ["an arrow", { x: below(1230), y: at(94) }, null],
      ["an arrow upwards", { x: at(1090), y: above(84) }, null],
    ] as [string, Given, "right" | null][]) {
      const view = viewOf([...edges, { ...mark, group: 1 }], BESIDE, groups);
      const figure = draw(view);
      const { left, right } = checkLegend(figure, view, name);
      const { frame } = figure;
      if (expected)
        assert.isAbove(left + right, frame.left + frame.right, name);
    }
  });

  it("puts the longest names above the frame when there is no corner, each whole", function () {
    const groups = ["A", "B", "C"].map((last) => value(LONG + last));
    const corners = CORNERS.flatMap((corner) => IN_CORNER[corner]);
    const view = viewOf(spread([...EDGES, ...corners], groups), BESIDE, groups);
    const figure = draw(view);
    const { left, right, top, bottom } = checkLegend(figure, view, "above");
    assert.isAtMost(bottom, figure.frame.top);
    assert.isTrue(top >= 0 && left >= 0 && right <= 980, "in the picture");
    const axes = readFigure(figure, "linear");
    const offsets = new Map<number | null, Spot>();
    for (const [n, mark] of view.marks.entries())
      checkPlace(figure, n, mark, axes, offsets, "in the lower frame");
  });

  /* ------------------------------------------------- file, picture --- */

  // Values of the field of the groups: data of the figure, also when they look like more.
  const TITLE = "Compact waveguide lasers";
  const PATH = "C:\\data\\sample 3.pdf";
  const MARKUP = 'A & B <c> "q"';
  /**
   * Results of which every word that is no data of the figure can be found again. One group has
   * the name that is the title of its own paper too.
   */
  function toldView() {
    const names = [PATH, MARKUP, null, TITLE, "Er:YAG", "Ho:YAG"];
    const rows = names.flatMap((name, n) => {
      const said: Record<string, Value>[] = [
        { [energy]: num(`${n + 2}`, "µJ", n ? "=" : "~") },
        { [power]: num(`${n + 2}`, "W"), [rate]: num("300", "kHz") },
      ];
      return said.map((values, part) => {
        const row = rowWith(
          {
            ...values,
            wavelength: num(`${1000 + 10 * n + part}`, "nm"),
            ...(name === null ? {} : { [medium]: words(name) }),
          },
          {
            state: (["checked", "not-checked", "doubtful"] as const)[n % 3],
            paper: n % 2 ? A : B,
          },
        );
        Object.assign(row.snapshot, {
          title: name === TITLE ? TITLE : `Hidden title ${n}`,
          firstAuthor: `Hidden Author ${n}`,
        });
        row.point.name = `Hidden sample ${n}.${part}`;
        return row;
      });
    });
    const chart = chartWith({ y: energy, unit: "µJ", group: medium });
    const view = chartOf(rows, chart, FIELDS, []);
    assert.lengthOf(view.marks, rows.length);
    assert.lengthOf(view.groups, 5);
    assert.sameMembers(view.groups.slice(0, 3).map(nameOf), [
      ...[MARKUP, PATH, TITLE],
    ]);
    return { rows, view };
  }

  it("holds nothing in the file but the figure, whole and alone", function () {
    const { rows, view } = toldView();
    const figure = draw(view);
    const file = figureFile(figure);
    assert.match(file, /^<\?xml version="1\.0" encoding="utf-8"\?>/i);
    const parsed = new win.DOMParser().parseFromString(file, "image/svg+xml");
    const root = parsed.documentElement!;
    assert.equal(root.localName, "svg", file.slice(0, 300));
    assert.isEmpty([...parsed.querySelectorAll("parsererror")]);
    assert.deepEqual(
      Array.from(parsed.childNodes).map((node) => node!.nodeType),
      [1],
      "no comment, no document type",
    );

    const width = /^([\d.]+)mm$/.exec(root.getAttribute("width") ?? "");
    const height = /^([\d.]+)mm$/.exec(root.getAttribute("height") ?? "");
    assert.equal(Number(width?.[1]), 160);
    assert.closeTo(Number(height?.[1]), (160 * 700) / 980, 0.01);
    assert.equal(root.getAttribute("viewBox"), "0 0 980 700");
    assert.match(root.getAttribute("font-family") ?? "", /sans-serif/);
    assert.match(root.getAttribute("font-weight") ?? "", /^(?:\d+|normal)$/);

    const elements: Element[] = [root, ...root.querySelectorAll("*")];
    for (const element of elements) {
      assert.isTrue(ELEMENTS.has(element.localName), element.localName);
      assert.equal(element.namespaceURI, "http://www.w3.org/2000/svg");
      for (const { name, value } of Array.from(element.attributes))
        checkAttribute(name, value);
      for (const node of Array.from(element.childNodes))
        assert.include([1, 3], node!.nodeType, "elements and text alone");
      const own = Array.from(element.childNodes)
        .filter((node) => node!.nodeType === 3)
        .map((node) => node!.nodeValue!.trim())
        .join("");
      if (own) assert.match(element.localName, /^(?:text|tspan)$/, own);
    }
    // The same geometry as in the window, whose texts are axes and legend and no other.
    assert.deepEqual(treeOf(root), treeOf(figure.svg));
    const axes = readFigure(figure, "linear");
    checkTitle(axes.x.title, FIELDS.wavelength.name, "nm");
    checkTitle(axes.y.title, FIELDS[energy].name, "µJ");
    readLegend(figure, axes, view.groups.map(nameOf), FIELDS[medium].name);
    // Letter for letter, each in a text of its own.
    const texts = [...root.querySelectorAll("text, tspan")].map(
      (element) => element.textContent as string,
    );
    for (const group of view.groups)
      assert.include(texts, nameOf(group), "a name as it is");

    for (const { object, entry, paper, snapshot, point } of rows)
      for (const secret of [
        ...[object, entry, paper, paper.slice(-8), point.name],
        ...[snapshot.title, snapshot.firstAuthor!, "Hidden"],
      ])
        // The title that is a group too stands there once, as the group.
        if (secret === TITLE)
          assert.lengthOf(file.split(secret), 2, "the title of a paper");
        else assert.notInclude(file, secret);
    assert.notMatch(file, /checked|doubt|computed|≈|~|claude|zotero/i);
  });

  it("writes visibly what no XML file can hold, so that the file can be read and no two groups become one", function () {
    /** Names as the data has them, and as the figure writes them. */
    const names: [string, string][] = [
      ["Nd\u0001:YAG", "Nd␁:YAG"],
      // Another one that has the sign itself.
      ["Nd␁:YAG", "Nd␁:YAG"],
      ["Nd\ud800:YAG", "Nd�:YAG"],
    ];
    const others: [string, string][] = [
      ["Nd\u0002:YAG", "Nd␂:YAG"],
      ["\udc00\ud800 Nd:YAG", "�� Nd:YAG"],
      ["\u0000\u000b\u001f\uffff Nd:YAG", "␀␋␟� Nd:YAG"],
    ];
    const strange = (name: string) => `${name} \u0001 \udfff`;
    const shown = (name: string) => `${name} ␁ �`;
    const x = "wavelength";
    const fields = {
      ...FIELDS,
      ...Object.fromEntries(
        [x, efficiency, medium].map((id) => [
          id,
          { ...FIELDS[id], name: strange(FIELDS[id].name) },
        ]),
      ),
    };
    for (const some of [names, others]) {
      const groups = some.map(([name]) => value(name));
      const view = viewOf(spread(EDGES, groups), BESIDE, groups);
      const figure = draw(view, fields);
      const file = figureFile(figure);
      // As the bytes of the file have it.
      const read = new TextDecoder("utf-8", { fatal: true }).decode(
        new TextEncoder().encode(file),
      );
      assert.equal(read, file, "every letter can be written");
      const parsed = new win.DOMParser().parseFromString(read, "image/svg+xml");
      const root = parsed.documentElement!;
      assert.equal(root.localName, "svg", "the file can be read");
      assert.isEmpty([...parsed.querySelectorAll("parsererror")]);
      assert.deepEqual(treeOf(root), treeOf(figure.svg));

      const axes = readFigure(figure, "linear");
      checkTitle(axes.x.title, shown(FIELDS[x].name), "nm");
      checkTitle(axes.y.title, shown(FIELDS[efficiency].name), "%");
      const entries = readLegend(
        figure,
        axes,
        some.map(([, written]) => written),
        shown(FIELDS[medium].name),
      );
      const looks = groups.map((_, group) =>
        lookOf(
          brushesAt(figure, group),
          placesOf(view.marks[group], axes).centre,
        ),
      );
      for (const [n, { key }] of entries.entries()) {
        assert.equal(key.colour, looks[n].colour, "the colour of its marks");
        for (const later of entries.slice(n + 1)) {
          const about = `${some[n][1]} and ${later.name}`;
          assert.notEqual(key.colour, later.key.colour, about);
          assert.isAbove(unlike(key.form, later.key.form), 3, about);
        }
      }
    }
    // A whole pair is one letter that a file can hold: it stays.
    const name = "Wavelength 𝛌";
    const figure = draw(viewOf([spot(1050, 5), spot(1950, 95)]), {
      ...FIELDS,
      [x]: { ...FIELDS[x], name },
    });
    assert.include(figureFile(figure), name);
  });

  it("looks the same in a window with other letters and colours", function () {
    const { view } = toldView();
    const { svg } = draw(view);
    const looks = () =>
      [svg, ...svg.querySelectorAll("*")].map((element) => {
        const style = win.getComputedStyle(element)!;
        return [
          ...["fill", "stroke", "stroke-width", "font-family", "font-size"],
          ...["font-weight", "opacity"],
        ].map((name) => `${name}: ${style.getPropertyValue(name)}`);
      });
    const before = looks();
    const { cssText } = host.style;
    host.style.cssText = `${cssText} color:red; font:900 37px serif;`;
    try {
      assert.deepEqual(looks(), before);
    } finally {
      host.style.cssText = cssText;
    }
  });

  it("makes a picture of 160 mm at 300 dots per inch, on white, with each mark in its colour at its place", async function () {
    const { view } = toldView();
    const figure = draw(view);
    const axes = readFigure(figure, "linear");
    const places = view.marks.map((mark, n) => {
      const { centre } = placesOf(mark, axes);
      return { ...centre, colour: lookOf(brushesAt(figure, n), centre).colour };
    });
    const { frame, svg } = figure;
    const making = figurePicture(figure);
    // What happens to the figure from now on is nothing to the picture.
    svg.replaceChildren();
    const png = await making;

    checkPicture(png);
    const picture = await pixelsOf(win, png);
    assert.deepEqual([picture.width, picture.height], [1890, 1350]);
    const scale = 1890 / 980;
    const white = [255, 255, 255, 255];
    for (const [x, y] of [
      [2, 2],
      [1887, 2],
      [2, 1347],
      [1887, 1347],
    ])
      assert.deepEqual(picture.at(x, y), white, `${x}, ${y}`);
    // A later mark can lie on an earlier one, so the last one at a place is asked for.
    const free = places.filter((one, n) =>
      places
        .slice(n + 1)
        .every(({ x, y }) => Math.hypot(x - one.x, y - one.y) > 25),
    );
    assert.isAtLeast(free.length, 5);
    for (const { x, y, colour } of free) {
      const [red, green, blue] = picture.at(x * scale, y * scale);
      const expected = channels(colour);
      for (const [n, channel] of [red, green, blue].entries())
        assert.closeTo(channel, expected[n], 6, `${colour} at ${x}, ${y}`);
    }
    /** How many pixels of a part of the picture, in units of the figure, are dark. */
    const dark = (box: Box) => {
      let count = 0;
      for (let x = Math.ceil(box.left * scale); x < box.right * scale; x++)
        for (let y = Math.ceil(box.top * scale); y < box.bottom * scale; y++)
          if (
            picture
              .at(x, y)
              .slice(0, 3)
              .every((part) => part < 110)
          )
            count++;
      return count;
    };
    const { left, right, top, bottom } = frame;
    assert.isAbove(
      dark({ left, right, top: bottom + 4, bottom: 700 }),
      200,
      "the numbers and the name of x",
    );
    const [high, wide] = [bottom - top, right - left];
    for (const [box, least] of [
      [{ left: left - 2, right: left + 2, top, bottom }, high],
      [{ left: right - 2, right: right + 2, top, bottom }, high],
      [{ left, right, top: top - 2, bottom: top + 2 }, wide],
      [{ left, right, top: bottom - 2, bottom: bottom + 2 }, wide],
    ] as [Box, number][])
      assert.isAbove(dark(box), least, `the frame, ${JSON.stringify(box)}`);
  });

  /* ------------------------------------------------ pure functions --- */

  it("finds the marks at a place by their lines, the nearest first", function () {
    type Line = [x1: number, y1: number, x2: number, y2: number];
    const figureWith = (...marks: Line[][]): Pick<Figure, "marks"> => ({
      marks: marks.map((lines, n) => ({
        ...{ object: "result " + n, entry: "entry " + n },
        shape: null as never,
        // Not what counts: far from every place that is asked for.
        at: { x: 900, y: 600 },
        lines: lines.map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 })),
      })),
    });
    const dot = (x: number, y: number): Line[] => [[x, y, x, y]];
    const dots = figureWith(dot(100, 100), dot(110, 100), dot(100, 100));
    for (const [figure, x, y, reach, expected] of [
      [dots, 101, 100, 6, [0, 2]],
      [dots, 101, 100, 14, [0, 2, 1]],
      [dots, 108, 100, 14, [1, 0, 2]],
      [dots, 105, 100, 14, [0, 1, 2]],
      [dots, 100, 113, 14, [0, 2]],
      [dots, 100, 115, 14, []],
      // The whole length of a bar counts, and what lies in its prolongation does not.
      [figureWith([[200, 50, 400, 50]]), 300, 53, 6, [0]],
      [figureWith([[200, 50, 400, 50]]), 404, 53, 6, [0]],
      [figureWith([[200, 50, 400, 50]]), 420, 50, 14, []],
      [figureWith([[400, 50, 200, 50]]), 390, 45, 6, [0]],
      [figureWith([[50, 200, 50, 400]]), 55, 380, 6, [0]],
      [figureWith([[0, 0, 100, 100]]), 60, 40, 14, []],
      [figureWith([[0, 0, 100, 100]]), 60, 40, 15, [0]],
      // The nearest of several lines of one mark, and each mark once.
      [
        figureWith(dot(300, 58), [
          [200, 50, 400, 50],
          [300, 20, 300, 56],
        ]),
        300,
        54,
        14,
        [1, 0],
      ],
      [figureWith(), 300, 54, 14, []],
    ] as [Pick<Figure, "marks">, number, number, number, number[]][])
      assert.deepEqual(
        marksAt(figure, { x, y }, reach),
        expected,
        `${x}, ${y} within ${reach}`,
      );
  });

  it("gives the units of each quantity from small to large, with every usual one", function () {
    const factors = (quantity: Quantity) =>
      unitsOf(quantity).map((unit) => {
        const factor = unitFactor(unit, quantity);
        assert.isNotNull(factor, `${unit} of ${quantity}`);
        return factor!;
      });
    for (const quantity of [
      ...(["power", "energy", "time", "frequency", "length"] as const),
      ...(["ratio", "atomic-ratio", "loss"] as const),
    ]) {
      const all = factors(quantity);
      assert.isNotEmpty(all, quantity);
      for (const [n, factor] of all.entries())
        if (n) assert.isAbove(factor, all[n - 1], quantity);
    }
    for (const { type } of Object.values(FIELDS))
      if (type.kind === "number" && type.unit !== null)
        assert.include(unitsOf(type.quantity), type.unit);
    assert.includeMembers(factors("power"), [1e-3, 1, 1e3]);
    assert.includeMembers(factors("energy"), [1e-9, 1e-6, 1e-3]);
    assert.includeMembers(factors("time"), [1e-15, 1e-12, 1e-9]);
    assert.includeMembers(factors("frequency"), [1, 1e3, 1e6]);
    assert.includeMembers(factors("length"), [1e-9, 1e-6]);
    assert.deepEqual(unitsOf("loss"), ["dB/m", "dB/cm"]);
    assert.deepEqual(unitsOf("ratio"), ["%"]);
    assert.deepEqual(unitsOf("atomic-ratio"), ["at.%"]);
    assert.deepEqual(unitsOf("plain"), []);
  });

  it("writes a computed number with four digits as the design has it", function () {
    const [watt, joule] = [FIELDS[peak], FIELDS[energy]];
    assert.equal(say({ sign: "=", value: 35.714285 }, watt), "35.71 W");
    assert.equal(say({ sign: "<", value: 1.00004 }, watt), "< 1.001 W");
    assert.equal(
      say({ sign: "<", value: 0.30000000000000004 }, watt),
      "< 0.3001 W",
    );
    for (const [value, field] of [
      [{ sign: ">", value: 1.00004 }, watt],
      [{ sign: ">", value: 0.9999999999999998 }, watt],
      [{ sign: "<", value: 1.0000000000000004 }, joule],
      [{ sign: "=", value: 0.9999999999999998, to: 1.0000000000000004 }, joule],
      [{ sign: "=", value: 1.00001, to: 1.00002 }, joule],
      [{ sign: "=", value: 1.00005 }, watt],
      [{ sign: "=", value: 9.99951 }, watt],
      [{ sign: "~", value: 0.0357142857 }, watt],
      [{ sign: "=", value: 0 }, watt],
      [{ sign: "~", value: 0 }, watt],
      [{ sign: ">", value: 0 }, watt],
      [{ sign: "=", value: 0, to: 2.00001e-6 }, joule],
      [{ sign: "=", value: 1e-100 }, joule],
      [{ sign: "<", value: 1.23456e99 }, joule],
      [{ sign: "=", value: 123456 }, watt],
      // In the usual unit of the field, whatever that is.
      [{ sign: "=", value: 0.0357142857 }, inUnit(peak, "mW")],
      [{ sign: "<", value: 1.00004e-6 }, inUnit(energy, "µJ")],
      [{ sign: ">", value: 0.3 }, inUnit(peak, "kW")],
      [
        { sign: "=", value: 1.00000000000001e-9, to: 3.3333333e-9 },
        inUnit(energy, "nJ"),
      ],
      [{ sign: "=", value: 33.333333 }, FIELDS["optical-efficiency-incident"]],
    ] as [Converted, FieldBody][])
      checkSaid(value, field);
  });

  it("writes every bound and range so that it holds what was computed, and a single number as the nearest", function () {
    const random = randomFrom(16);
    const fields = [
      FIELDS[peak],
      inUnit(peak, "mW"),
      inUnit(energy, "µJ"),
      inUnit(energy, "nJ"),
      FIELDS["optical-efficiency-incident"],
    ];
    for (let round = 0; round < 3000; round++) {
      const field = fields[random(fields.length)];
      const digits = 1 + random(17);
      const mantissa = Array.from({ length: digits }, () => random(10)).join(
        "",
      );
      const value = Number(`${1 + random(9)}.${mantissa}e${random(24) - 14}`);
      for (const sign of ["=", "~", "<", ">"] as const)
        checkSaid({ sign, value }, field);
      // From the next number of the computer to a much larger one.
      const to = value * (1 + Number(`1e-${random(16)}`));
      if (to > value) checkSaid({ sign: "=", value, to }, field);
    }
  });
});
