import { assert } from "chai";
import type {
  Compute,
  Convert,
  Converted,
  DatasetBody,
  Doubt,
  ObjectId,
  OperatingPoint,
  Row,
  RowState,
  Value,
} from "../src/modules/paperData/contract";
import {
  axisOf as axisOfExtents,
  chartOf as chartOfRows,
  firstChart as firstChartOf,
  onAxis as placeOnAxis,
  snapshotOf as snapshotOfRow,
  valueOf as valueOfField,
} from "../src/modules/paperData/chartModel";
import {
  compute as computeValues,
  convert as convertValue,
} from "../src/modules/paperData/values";
import type {
  AxisOf,
  Chart,
  ChartOf,
  ChartView,
  Extent,
  FirstChart,
  Mark,
  NotDrawn,
  OnAxis,
  SnapshotOf,
  ValueOf,
} from "../src/modules/paperData/viewContract";
import {
  FIELDS,
  GENERATED_FORMS,
  above,
  at,
  below,
  between,
  choice,
  doubtAt,
  energy,
  fromYear,
  generated,
  knownPaper,
  medium,
  near,
  notReported,
  numbersOf,
  power,
  randomFrom,
  rate,
  rowWith,
  shifted,
  words,
  type KnownPaper,
} from "./paperChartFixtures";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  environment,
  logText,
  now,
  num,
  open,
  point,
  prepared,
  resultEntry,
  savePoint,
  submission,
  submit,
  askFor,
} from "./paperDataFixtures";

const valueOf: ValueOf = valueOfField;
const chartOf: ChartOf = chartOfRows;
const snapshotOf: SnapshotOf = snapshotOfRow;
const firstChart: FirstChart = firstChartOf;
const onAxis: OnAxis = placeOnAxis;
const axisOf: AxisOf = axisOfExtents;
const convert: Convert = convertValue;
const compute: Compute = computeValues;

const SCALES = ["linear", "log"] as const;
type Scale = (typeof SCALES)[number];

/** The usual unit of each field that a case here computes or asks for. */
const UNIT_OF: Record<ObjectId, string> = {
  [power]: "W",
  [energy]: "J",
  "peak-power": "W",
  "optical-efficiency-incident": "%",
  "optical-efficiency-absorbed": "%",
};

const chartWith = (
  y: ObjectId,
  unit: string | null,
  more: Partial<Chart> = {},
): Chart => ({
  x: "year",
  y,
  unit,
  scale: "linear",
  group: null,
  ...more,
});
/** The mark of a row, which has to be there. */
function markOf(view: ChartView, row: Row): Mark {
  const marks = view.marks.filter(({ object }) => object === row.object);
  assert.lengthOf(marks, 1, "one mark of the row");
  return marks[0];
}
/**
 * The chart of one row: its mark, or why it has none. Here and below `[]` for the papers: the
 * view knows none, so the year is that of the row.
 */
function only(
  row: Row,
  chart: Chart,
  fields = FIELDS,
  papers: KnownPaper[] = [],
): Mark | NotDrawn {
  const { marks, notDrawn } = chartOf([row], chart, fields, papers);
  assert.deepEqual(
    [...marks, ...notDrawn].map(({ object }) => object),
    [row.object],
  );
  return marks[0] ?? notDrawn[0].reason;
}
function drawnOnly(row: Row, chart: Chart, fields = FIELDS): Mark {
  const mark = only(row, chart, fields);
  if (typeof mark === "string") throw new Error("Not drawn: " + mark);
  return mark;
}
const show = (value: Value) =>
  value.kind === "number"
    ? [value.sign, value.number, value.to, value.unit].join(" ")
    : JSON.stringify(value);

/* --------------------------------------------- the state of a value --- */

const PULSED = {
  [power]: num("1", "W"),
  [rate]: num("1", "MHz"),
  "pulse-duration": num("10", "ns"),
  "pulse-shape": choice("gaussian"),
  wavelength: num("1064", "nm"),
};
const [yes, no, doubt] = ["checked", "not-checked", "doubtful"] as const;
type States = [
  power: RowState,
  shape: RowState,
  wavelength: RowState,
  energy: RowState,
  peak: RowState,
];
const STATES: [string, RowState, Doubt[], States][] = [
  ["a checked row", yes, [], [yes, yes, yes, yes, yes]],
  ["a row that is not checked", no, [], [no, no, no, no, no]],
  [
    "a doubt of a value and source",
    doubt,
    [doubtAt(power)],
    [doubt, no, no, doubt, doubt],
  ],
  [
    "a doubt of another source",
    doubt,
    [doubtAt(rate)],
    [no, no, no, doubt, doubt],
  ],
  [
    "a doubt of a source of the peak power alone",
    doubt,
    [doubtAt("pulse-duration")],
    [no, no, no, no, doubt],
  ],
  [
    "a doubt of the shape of the pulse",
    doubt,
    [doubtAt("pulse-shape")],
    [no, doubt, no, no, doubt],
  ],
  [
    "a doubt of a field that nothing is computed from",
    doubt,
    [doubtAt("wavelength")],
    [no, no, doubt, no, no],
  ],
  [
    "a doubt of the whole reading",
    doubt,
    [doubtAt(null)],
    [doubt, doubt, doubt, doubt, doubt],
  ],
  [
    "two doubts",
    doubt,
    [doubtAt("wavelength"), doubtAt("pulse-shape")],
    [no, doubt, doubt, no, doubt],
  ],
];

/* --------------------------------------------------- computed values --- */

/** Name, values, field, unit, computed in the base unit, its sources, extent in the unit. */
const COMPUTED: [
  string,
  Record<ObjectId, Value>,
  ObjectId,
  string,
  Converted,
  ObjectId[],
  Extent,
][] = [
  [
    "pulse energy",
    { [power]: num("102", "mW"), [rate]: num("2", "MHz") },
    energy,
    "nJ",
    { sign: "=", value: 5.1e-8 },
    [power, rate],
    at(51),
  ],
  [
    "an upper bound",
    { [power]: num("1", "W", "<"), [rate]: num("2", "MHz") },
    energy,
    "nJ",
    { sign: "<", value: 5e-7 },
    [power, rate],
    below(500),
  ],
  [
    "a bound of the divisor, turned round",
    { [power]: num("1", "W"), [rate]: num("2", "MHz", "<") },
    energy,
    "nJ",
    { sign: ">", value: 5e-7 },
    [power, rate],
    above(500),
  ],
  [
    "a range",
    { [power]: num("1", "W", "=", "3"), [rate]: num("2", "MHz") },
    energy,
    "µJ",
    { sign: "=", value: 5e-7, to: 1.5e-6 },
    [power, rate],
    between(0.5, 1.5),
  ],
  [
    "a range with equal ends, as a point",
    { [power]: num("1", "W", "=", "1"), [rate]: num("2", "MHz") },
    energy,
    "µJ",
    { sign: "=", value: 5e-7 },
    [power, rate],
    at(0.5),
  ],
  [
    "an approximate value",
    { [power]: num("1", "W", "~"), [rate]: num("2", "MHz") },
    energy,
    "µJ",
    { sign: "~", value: 5e-7 },
    [power, rate],
    at(0.5, true),
  ],
  [
    "peak power of a Gaussian pulse",
    {
      [power]: num("1", "W"),
      [rate]: num("1", "MHz"),
      "pulse-duration": num("10", "ns"),
      "pulse-shape": choice("gaussian"),
    },
    "peak-power",
    "kW",
    { sign: "=", value: 93.94372787 },
    [power, rate, "pulse-duration", "pulse-shape"],
    at(0.09394372787),
  ],
  [
    "peak power of a sech² pulse",
    {
      [power]: num("1", "W"),
      [rate]: num("1", "MHz"),
      "pulse-duration": num("10", "ns"),
      "pulse-shape": choice("sech2"),
    },
    "peak-power",
    "W",
    { sign: "=", value: 88.1373587 },
    [power, rate, "pulse-duration", "pulse-shape"],
    at(88.1373587),
  ],
  [
    "efficiency against the absorbed power",
    {
      [power]: num("500", "mW"),
      "incident-pump-power": num("10", "W"),
      "absorbed-pump-power": num("2", "W"),
    },
    "optical-efficiency-absorbed",
    "%",
    { sign: "=", value: 25 },
    [power, "absorbed-pump-power"],
    at(25),
  ],
];

/* ---------------------------------------- ends that become one number --- */

/** Both ends as they are written, and the number that they are. */
const SAME_AS_WRITTEN: [from: string, to: string, number: number][] = [
  ["35", "35.0", 35],
  ["1e0", "1.0", 1],
  ["10", "1e1", 10],
  ["0.0010", "1e-3", 0.001],
  ["1200", "1.2E+3", 1200],
  ["0", "0e5", 0],
  ["0.00", "0e-400", 0],
  ["1.00000000000000001", "1.000000000000000010", 1],
  ["1.00000000000000001", "100000000000000001e-17", 1],
];
/** Different numbers from the 17th digit on, which the computer reads as one. */
const READ_AS_ONE: [from: string, to: string][] = [
  ["1.00000000000000001", "1.00000000000000002"],
  ["1", "1.00000000000000001"],
  ["0.10000000000000000001", "0.10000000000000000002"],
  ["1.00000000000000001e3", "1.00000000000000002e3"],
  ["1.00000000000000001e-7", "1.00000000000000002e-7"],
  ["100000000000000000001", "100000000000000000002"],
  ["100000000000000000001e-20", "1.00000000000000000002"],
];
/** Every way in which a program can move the decimal point of a number. */
const byTens = (places: number) => [
  (number: number) => shifted(String(number), places),
  (number: number) => number * Number(`1e${places}`),
  (number: number) => number / Number(`1e${-places}`),
];
/**
 * Two numbers next to each other, the first ones from `start` (between 1 and 2) that become one
 * in each of the ways, so that no way of computing can tell the results apart.
 */
function neighbours(
  start: number,
  ways: ((number: number) => number)[],
): [string, string] {
  const next = 2 ** -52;
  for (let step = 0; step < 10_000; step++) {
    const low = start + step * next;
    const high = low + next;
    if (ways.every((way) => way(low) === way(high)))
      return [String(low), String(high)];
  }
  throw new Error("No two numbers become one from " + start);
}
type CloseSources = (from: string, to: string) => Record<ObjectId, Value>;
/** A range of the power that does not count, in none of the units and as no source. */
function checkNoPoint(value: Value, units: string[]) {
  const label = show(value);
  assert.isNull(convert(value, FIELDS[power]), label);
  const row = rowWith({ [power]: value, [rate]: num("1", "Hz") });
  // The table still says what the paper says.
  assert.deepEqual(valueOf(row, power, FIELDS), {
    reported: { value, state: "not-checked" },
    computed: null,
  });
  assert.isNull(valueOf(row, energy, FIELDS).computed, label);
  for (const scale of SCALES) {
    for (const unit of units)
      assert.equal(
        only(row, chartWith(power, unit, { scale })),
        "no-number",
        [label, unit, scale].join(", "),
      );
    assert.equal(only(row, chartWith(energy, "J", { scale })), "no-y", label);
  }
}

/* --------------------------------------------- more than a tenth --- */

/** Output in mW at 1 MHz, which is the pulse energy in nJ, and what the paper reports of that. */
const beside = (output: Value, reported: Value): Record<ObjectId, Value> => ({
  [power]: output,
  [rate]: num("1", "MHz"),
  [energy]: reported,
});
const DIFFERENCES: [output: Value, reported: Value, differs: boolean][] = [
  [num("27", "mW"), num("30", "nJ"), false],
  [num("33", "mW"), num("30", "nJ"), false],
  [num("27.0000001", "mW"), num("30", "nJ"), false],
  [num("32.9999999", "mW"), num("30", "nJ"), false],
  [num("26.9999999", "mW"), num("30", "nJ"), true],
  [num("33.0000001", "mW"), num("30", "nJ"), true],
  [num("27", "mW"), num("0.03", "µJ"), false],
  [num("27", "mW", "~"), num("30", "nJ"), false],
  [num("26.9", "mW", "~"), num("30", "nJ"), true],
  [num("33", "mW"), num("30", "nJ", "~"), false],
  [num("33.1", "mW"), num("30", "nJ", "~"), true],
  // A reported range: inside, at an end, a tenth away, more.
  [num("35", "mW"), num("30", "nJ", "=", "40"), false],
  [num("40", "mW"), num("30", "nJ", "=", "40"), false],
  [num("27", "mW"), num("30", "nJ", "=", "40"), false],
  [num("26.9", "mW"), num("30", "nJ", "=", "40"), true],
  [num("44", "mW"), num("30", "nJ", "=", "40"), false],
  [num("44.1", "mW"), num("30", "nJ", "=", "40"), true],
  // A computed range: the end that faces the reported number.
  [num("20", "mW", "=", "50"), num("30", "nJ"), false],
  [num("10", "mW", "=", "27"), num("30", "nJ"), false],
  [num("10", "mW", "=", "26.9"), num("30", "nJ"), true],
  [num("33", "mW", "=", "50"), num("30", "nJ"), false],
  [num("33.1", "mW", "=", "50"), num("30", "nJ"), true],
  // Two ranges: one in the other, crossing, touching, facing each other.
  [num("20", "mW", "=", "21"), num("10", "nJ", "=", "100"), false],
  [num("5", "mW", "=", "200"), num("10", "nJ", "=", "100"), false],
  [num("50", "mW", "=", "200"), num("10", "nJ", "=", "100"), false],
  [num("5", "mW", "=", "10"), num("10", "nJ", "=", "100"), false],
  [num("5", "mW", "=", "9"), num("10", "nJ", "=", "100"), false],
  [num("5", "mW", "=", "8.9"), num("10", "nJ", "=", "100"), true],
  [num("110", "mW", "=", "200"), num("10", "nJ", "=", "100"), false],
  [num("111", "mW", "=", "200"), num("10", "nJ", "=", "100"), true],
  // A computed bound, by its number.
  [num("20", "mW", ">"), num("30", "nJ"), false],
  [num("30", "mW", ">"), num("30", "nJ"), false],
  [num("33", "mW", ">"), num("30", "nJ"), false],
  [num("33.1", "mW", ">"), num("30", "nJ"), true],
  [num("34", "mW", ">"), num("30", "nJ"), true],
  [num("100", "mW", "<"), num("30", "nJ"), false],
  [num("27", "mW", "<"), num("30", "nJ"), false],
  [num("26.9", "mW", "<"), num("30", "nJ"), true],
  // A reported bound, and one on either side.
  [num("500", "mW"), num("30", "nJ", ">"), false],
  [num("27", "mW"), num("30", "nJ", ">"), false],
  [num("26.9", "mW"), num("30", "nJ", ">"), true],
  [num("1", "mW"), num("30", "nJ", "<"), false],
  [num("33", "mW"), num("30", "nJ", "<"), false],
  [num("33.1", "mW"), num("30", "nJ", "<"), true],
  [num("5", "mW", ">"), num("30", "nJ", ">"), false],
  [num("30", "mW", ">"), num("30", "nJ", "<"), false],
  [num("33", "mW", ">"), num("30", "nJ", "<"), false],
  [num("33.1", "mW", ">"), num("30", "nJ", "<"), true],
  [num("27", "mW", "<"), num("30", "nJ", ">"), false],
  [num("26.9", "mW", "<"), num("30", "nJ", ">"), true],
  // A reported zero: what does not touch it differs, however little it is.
  [num("0", "mW"), num("0", "nJ"), false],
  [num("5", "mW"), num("0", "nJ"), true],
  [num("5", "mW", "~"), num("0", "nJ", "~"), true],
  [num("1e-60", "mW"), num("0", "nJ"), true],
  [num("5", "mW", ">"), num("0", "nJ"), true],
  [num("0", "mW", "=", "5"), num("0", "nJ"), false],
  [num("5", "mW", "<"), num("0", "nJ"), false],
  // Zero as an end, and a computed zero.
  [num("5", "mW"), num("0", "nJ", ">"), false],
  [num("0", "mW"), num("0", "nJ", ">"), false],
  [num("2.2", "mW"), num("0", "nJ", "=", "2"), false],
  [num("2.3", "mW"), num("0", "nJ", "=", "2"), true],
  [num("0", "mW"), num("30", "nJ"), true],
];
const pumped = (output: string, basis: string, reported: string) => ({
  [power]: num(output, "W"),
  [`${basis}-pump-power`]: num("10", "W"),
  [`optical-efficiency-${basis}`]: num(reported, "%"),
});
/** 1 W of Gaussian pulses of 10 ns at 1 MHz: 93.94 W. */
const peaked = (reported: string) => ({
  ...PULSED,
  "peak-power": num(reported, "W"),
});
const OTHER_DIFFERENCES: [ObjectId, Record<ObjectId, Value>, boolean][] = [
  ["optical-efficiency-incident", pumped("2.7", "incident", "30"), false],
  ["optical-efficiency-incident", pumped("2.69", "incident", "30"), true],
  ["optical-efficiency-incident", pumped("3.3", "incident", "30"), false],
  ["optical-efficiency-incident", pumped("3.31", "incident", "30"), true],
  ["optical-efficiency-absorbed", pumped("2.7", "absorbed", "30"), false],
  ["optical-efficiency-absorbed", pumped("2.69", "absorbed", "30"), true],
  ["optical-efficiency-absorbed", pumped("3.3", "absorbed", "30"), false],
  ["optical-efficiency-absorbed", pumped("3.31", "absorbed", "30"), true],
  ["peak-power", peaked("85"), true],
  ["peak-power", peaked("86"), false],
  ["peak-power", peaked("104"), false],
  ["peak-power", peaked("105"), true],
];
/** At `compute` and at `valueOf`; the reported one counts whether they differ or not. */
function checkDifference(
  field: ObjectId,
  values: Record<ObjectId, Value>,
  differs: boolean,
) {
  const row = rowWith(values);
  const label = field + ": " + Object.values(values).map(show).join(", ");
  const found = compute(row.point.values, FIELDS).find(
    (one) => one.field === field,
  );
  assert.equal(found?.differs, differs, label);
  const { reported, computed } = valueOf(row, field, FIELDS);
  const own = { value: values[field], state: "not-checked" };
  assert.deepEqual(reported, own, label);
  assert.equal(computed?.differs, differs, label);
  const { y } = drawnOnly(row, chartWith(field, UNIT_OF[field]));
  assert.isFalse(y.computed, label);
}

/* ------------------------------------------------- the year of a paper --- */

/** Name, year of the row (of paper A), what the view knows, year of the mark; null: "no-year". */
type YearCase = [string, number | null, KnownPaper[], number | null];
const YEARS_OF_PAPERS: YearCase[] = [
  ["another year in Zotero", 2008, [knownPaper(A, 2011)], 2011],
  ["no year in Zotero", 2008, [knownPaper(A, null)], null],
  ["a year in Zotero alone", null, [knownPaper(A, 2011)], 2011],
  // Zotero says 0000 of a date without a year; the table shows none.
  ["zero in Zotero", 2008, [knownPaper(A, 0)], null],
  ["zero in the row alone", 0, [], null],
  // Only a whole number of up to four digits is a year.
  ["a negative one", 2008, [knownPaper(A, -44)], null],
  ["a fraction", 2008, [knownPaper(A, 2011.5)], null],
  ["the first one", 2008, [knownPaper(A, 1)], 1],
  ["the last one", 2008, [knownPaper(A, 9999)], 9999],
  ["five digits", 2008, [knownPaper(A, 10000)], null],
  ["one outside of the safe integers", 2008, [knownPaper(A, 2 ** 60)], null],
  ["a fraction in the row alone", 2011.5, [], null],
  ["no snapshot", 2008, [{ paper: A, snapshot: null }], 2008],
  ["no snapshot and no year", null, [{ paper: A, snapshot: null }], null],
  ["not among the papers", 2008, [knownPaper(B, 2011)], 2008],
  ["no papers", 2008, [], 2008],
  ["beside another", 2008, [knownPaper(B, 2015), knownPaper(A, 2011)], 2011],
  ["none beside one", 2008, [knownPaper(B, 2015), knownPaper(A, null)], null],
  [
    "no snapshot beside another paper",
    2008,
    [knownPaper(B, 2015), { paper: A, snapshot: null }],
    2008,
  ],
];

/* --------------------------------------------- zero and more than it --- */

/** Values, field, unit, what is computed, its extent. */
const FROM_ZERO: [
  Record<ObjectId, Value>,
  ObjectId,
  string,
  Converted,
  Extent,
][] = [
  [
    { [power]: num("0", "W", ">"), [rate]: num("1", "Hz") },
    energy,
    "J",
    { sign: ">", value: 0 },
    above(0),
  ],
  [
    { [power]: num("0", "mW", ">"), [rate]: num("2", "MHz") },
    energy,
    "nJ",
    { sign: ">", value: 0 },
    above(0),
  ],
  [
    { ...PULSED, [power]: num("0", "W", ">") },
    "peak-power",
    "W",
    { sign: ">", value: 0 },
    above(0),
  ],
  [
    { [power]: num("0", "W", ">"), "incident-pump-power": num("5", "W") },
    "optical-efficiency-incident",
    "%",
    { sign: ">", value: 0 },
    above(0),
  ],
  [
    { [power]: num("0", "W", ">"), "absorbed-pump-power": num("5", "W") },
    "optical-efficiency-absorbed",
    "%",
    { sign: ">", value: 0 },
    above(0),
  ],
  // Through a divisor without an upper end: as small as one likes, never zero.
  ...[num("1", "W"), num("1", "W", "=", "2"), num("1", "W", ">")].flatMap(
    (output): (typeof FROM_ZERO)[number][] => [
      [
        { [power]: output, [rate]: num("0", "Hz", ">") },
        energy,
        "J",
        { sign: ">", value: 0 },
        above(0),
      ],
      [
        { [power]: output, "incident-pump-power": num("0", "W", ">") },
        "optical-efficiency-incident",
        "%",
        { sign: ">", value: 0 },
        above(0),
      ],
    ],
  ),
  [
    { [power]: num("0", "W"), [rate]: num("0", "Hz", ">") },
    energy,
    "J",
    { sign: "=", value: 0 },
    at(0),
  ],
  [
    {
      [power]: num("0", "W"),
      "incident-pump-power": num("5", "W", "=", "10"),
    },
    "optical-efficiency-incident",
    "%",
    { sign: "=", value: 0 },
    at(0),
  ],
  [
    {
      [power]: num("0", "W"),
      "absorbed-pump-power": num("5", "W", "=", "10"),
    },
    "optical-efficiency-absorbed",
    "%",
    { sign: "=", value: 0 },
    at(0),
  ],
];

/* ------------------------------------------------------------- order --- */

/** By x, then y, then row; two numbers that only a rounding divides may stand either way. */
function inOrder(
  marks: Mark[],
  indexOf: (object: ObjectId) => number,
  label: string,
) {
  const numbers = ({ x, y }: Mark) => [
    numbersOf(x.extent)[0],
    numbersOf(y.extent)[0],
  ];
  for (const [index, mark] of marks.slice(1).entries()) {
    const before = [...numbers(marks[index]), indexOf(marks[index].object)];
    const after = [...numbers(mark), indexOf(mark.object)];
    const place = before.findIndex((number, key) => number !== after[key]);
    const [a, b] = [before[place], after[place]];
    assert.isTrue(
      a < b || (place < 2 && Math.abs(a - b) <= Math.abs(b) * 1e-12),
      `${label}: ${before.join(", ")} before ${after.join(", ")}`,
    );
  }
}

/* ------------------------------------------------------------ groups --- */

const BY_MEDIUM = chartWith(power, "W", { group: medium });
/** One mark for each name; null: nothing said. */
const rowsOf = (names: (string | null)[], field: ObjectId = medium) =>
  names.map((name) =>
    rowWith({
      [power]: num("1", "W"),
      ...(name === null
        ? {}
        : { [field]: field === medium ? words(name) : choice(name) }),
    }),
  );
const [er, ho, nd, tm, yb] = ["Er:YAG", "Ho:YAG", "Nd:YAG", "Tm:YAG", "Yb:YAG"];
const valueGroup = (name: string) => ({ kind: "value" as const, name });
const other = { kind: "other" as const };
const unspecified = { kind: "unspecified" as const };

/** Name, what each row says, the groups, the group of each row. */
const GROUPS: [string, (string | null)[], ChartView["groups"], number[]][] = [
  [
    "by number, then by name, with the rest as other and none as unspecified",
    [yb, null, tm, er, nd, yb, tm, null, null, null, yb, ho, nd],
    [valueGroup(yb), valueGroup(nd), valueGroup(tm), other, unspecified],
    [0, 4, 2, 3, 1, 0, 2, 4, 4, 4, 0, 3, 1],
  ],
  [
    "a name decides who is the third",
    [yb, tm, nd, er],
    [valueGroup(er), valueGroup(nd), valueGroup(tm), other],
    [3, 2, 1, 0],
  ],
  [
    "each name as it is written",
    ["nd:YAG", nd, "Nd: YAG", nd],
    [valueGroup(nd), valueGroup("Nd: YAG"), valueGroup("nd:YAG")],
    [2, 0, 1, 0],
  ],
  [
    "three values without other",
    [tm, nd, tm, er],
    [valueGroup(tm), valueGroup(er), valueGroup(nd)],
    [0, 2, 0, 1],
  ],
  [
    "fewer than three",
    [nd, null, nd],
    [valueGroup(nd), unspecified],
    [0, 1, 0],
  ],
  ["nothing said at all", [null, null], [unspecified], [0, 0]],
  ["no mark", [], [], []],
];

/** `names`: what each mark has in the group field, in the order of the marks. */
function checkGroups(view: ChartView, names: (string | null)[], label: string) {
  if (view.chart.group === null) {
    assert.deepEqual(view.groups, [], label);
    return;
  }
  const count = (name: string | null) =>
    names.filter((one) => one === name).length;
  const values = [...new Set(names)].filter((name) => name !== null);
  const shown = view.groups.flatMap((group) =>
    group.kind === "value" ? [group.name] : [],
  );
  assert.lengthOf(shown, Math.min(3, values.length), label);
  assert.deepEqual(
    view.groups.slice(shown.length).map(({ kind }) => kind),
    [
      ...(values.length > 3 ? ["other"] : []),
      ...(names.includes(null) ? ["unspecified"] : []),
    ],
    label,
  );
  const rest = values.filter((name) => !shown.includes(name));
  const ranked = (first: string, second: string) =>
    count(first) > count(second) ||
    (count(first) === count(second) && first < second);
  for (const [index, name] of shown.entries()) {
    assert.isAbove(count(name), 0, label);
    for (const later of [...shown.slice(index + 1), ...rest])
      assert.isTrue(ranked(name, later), `${label}: ${name} before ${later}`);
  }
}

/* --------------------------------------------------- the first chart --- */

const datasetOf = (fields: ObjectId[]): DatasetBody => ({
  name: "Dataset",
  fields,
  instructions: "",
  chart: null,
});
const FIRST_CHARTS: [string, ObjectId[], Chart | null][] = [
  [
    "the average output power in W, logarithmic, wherever it stands",
    [medium, "wavelength", power],
    chartWith(power, "W", { scale: "log" }),
  ],
  [
    "otherwise the first number field in its usual unit, linear",
    [medium, "operation-mode", "wavelength", "peak-power"],
    chartWith("wavelength", "nm"),
  ],
  [
    "a number without a unit",
    ["beam-quality", "wavelength"],
    chartWith("beam-quality", null),
  ],
  ["no chart without a number field", [medium, "operation-mode"], null],
  ["no chart without a field", [], null],
];

/* -------------------------------------------------------------- axes --- */

const AXES: [string, Extent[], readonly Scale[]][] = [
  ["a single number", [at(5)], SCALES],
  ["a single small number", [at(3e-15)], SCALES],
  ["zero alone", [at(0)], ["linear"]],
  ["a negative number alone", [at(-3)], ["linear"]],
  ["the same number twice", [at(7), at(7, true)], SCALES],
  ["ten powers of ten", [at(1e4), at(1e-6), at(3)], SCALES],
  ["one range", [between(35, 86)], SCALES],
  ["a range beyond the points", [at(50), between(2, 900)], SCALES],
  ["one upper bound", [below(0.5)], SCALES],
  ["one lower bound", [above(0.5)], SCALES],
  ["bounds outside the points", [at(5), below(0.2), above(70)], SCALES],
  ["numbers around zero", [between(-3, 5), at(0)], ["linear"]],
  ["numbers close to each other", [at(1064), at(1064.1)], SCALES],
  // Every number that counts, in the smallest and in the largest unit too.
  ["the least amount alone", [at(1e-100)], SCALES],
  ["the largest amount alone", [at(1e100)], SCALES],
  ["both of them", [at(1e-100), at(3), at(1e100)], SCALES],
  ["both of them in f", [at(1e-85), at(3e15), at(1e115)], SCALES],
  ["both of them in G", [at(1e-109), at(3e-9), at(1e91)], SCALES],
  ["a range from one to the other", [between(1e-100, 1e100)], SCALES],
  ["the most negative number alone", [at(-1e100)], ["linear"]],
  ["both signs", [at(-1e100), at(0), at(1e100)], ["linear"]],
];
/**
 * Where a linear axis begins (decision 14 of the drawing). "zero": at 0. "room": at 0 with room
 * for a mark near it, 5% of the upper end. Two numbers: the ends as before.
 */
const BEGINS: [
  string,
  Extent[],
  "zero" | "room" | [low: number, high: number],
  whole?: boolean,
][] = [
  ["numbers that lie well above 0", [at(1), at(10)], "zero"],
  ["one that is close to 0", [at(0.1), at(10)], "room"],
  ["0 itself", [at(0), at(10)], "room"],
  ["0 alone", [at(0)], "room"],
  ["a range from 0", [between(0, 5)], "room"],
  ["'more than 0'", [above(0), at(3)], "room"],
  ["the least amount beside the largest", [at(1e-100), at(1e100)], "room"],
  ["exactly a twentieth of the upper end", [at(5), at(95)], "zero"],
  ["less than a twentieth of it", [at(4.9), at(95)], "room"],
  ["the first years", [at(1), at(9999)], "room", true],
  // Far from 0, and with a negative number: as before.
  ["years", [at(2012), at(2025)], [2010, 2030], true],
  ["numbers far from 0", [at(100), at(110)], [95, 115]],
  ["a negative number", [at(-3), at(5)], [-4, 6]],
];
/**
 * The powers of ten at the ends of a logarithmic axis: the nearest ones that leave free, at each
 * side, a tenth of the decades between the lowest and the highest number, and at least half a one
 * (decision 14 of the drawing). Half a decade is a factor of 3.162.
 */
const DECADES: [string, Extent[], [low: number, high: number]][] = [
  ["one number", [at(1)], [-1, 1]],
  ["numbers between powers of ten", [at(5), at(50)], [0, 3]],
  ["the example of the design", [at(0.0086), at(30)], [-3, 2]],
  ["just more than half a decade", [at(3.17), at(31.6)], [0, 2]],
  ["just less than it at the lower end", [at(3.16), at(31.6)], [-1, 2]],
  ["just less than it at the upper end", [at(3.17), at(31.7)], [0, 3]],
  // The lowest number has more than half a decade below it, but not a tenth of 6.5 ones.
  ["more than five decades", [at(3.5), at(1.1e7)], [-1, 8]],
  // And here the highest one above it: 0.60 of a decade to 1e7, a tenth is 0.66.
  ["more than five decades, upwards", [at(0.57), at(2.5e6)], [-1, 8]],
  ["ten decades", [at(1), at(1e10)], [-1, 11]],
  ["twenty decades", [at(1), at(1e20)], [-2, 22]],
  ["ends of ranges and bounds", [below(1), between(3, 1e20)], [-2, 22]],
  ["the least and the largest amount", [at(1e-100), at(1e100)], [-120, 120]],
];
const YEARS: [string, number[]][] = [
  ["a single year", [2008]],
  ["one year for several marks", [2008, 2008]],
  ["two years, one after the other", [2008, 2009]],
  ["a few years", [2019, 2022, 2020]],
  ["many years", [1994, 2026, 2011]],
  ["more than a century", [1905, 2026]],
];

/** 22 units of a frame of 614, and of one of 363 under the highest legend; the largest share. */
const ROOMS = [22 / 614, 22 / 363, 1 / 14];

/**
 * What holds for the axis of any extents; `whole`: of years; `room`: the share of the axis that
 * is free at each side at least.
 */
function checkAxis(
  extents: Extent[],
  scale: Scale,
  label: string,
  whole = false,
  room = 0,
) {
  const without = whole ? axisOf(extents, scale, true) : axisOf(extents, scale);
  const axis = room ? axisOf(extents, scale, whole, room) : without;
  const { low, high, ticks } = axis;
  const about = `${label}, room ${room}: ${low} to ${high}, ticks ${ticks.join(", ")}`;
  assert.equal(axis.scale, scale, about);
  assert.isTrue(Number.isFinite(low) && Number.isFinite(high), about);
  if (scale === "log") assert.isAbove(low, 0, about);
  const numbers = extents.flatMap(numbersOf).sort((a, b) => a - b);
  assert.isBelow(low, numbers[0], about);
  assert.isAbove(high, numbers.at(-1)!, about);
  let last = { number: low, place: 0 };
  for (const number of numbers) {
    const place = onAxis(number, axis);
    assert.isTrue(place > 0 && place < 1, `${about}; ${number} at ${place}`);
    // Beside a very large number two small ones can fall on one place, but never change it.
    const apart =
      scale === "log"
        ? number > last.number * (1 + 1e-9)
        : number - last.number > (high - low) * 1e-9;
    assert.isTrue(
      apart ? place > last.place : place >= last.place,
      `${about}; order of ${last.number} and ${number}`,
    );
    last = { number, place };
  }
  assert.isAtLeast(ticks.length, 2, about);
  for (const [index, tick] of ticks.entries()) {
    assert.isTrue(tick >= low && tick <= high, about);
    if (index) assert.isAbove(tick, ticks[index - 1], about);
    if (whole) assert.isTrue(Number.isInteger(tick), about);
  }
  // Without a negative number none is written, and only a mark near 0 gets room below it.
  if (scale === "linear" && numbers[0] >= 0) {
    assert.isAtLeast(ticks[0], 0, about);
    if (low <= 0) {
      assert.equal(ticks[0], 0, about);
      const five = 0.05 * high;
      // So far below 0 that the lowest number has its share of the whole axis.
      const need = Math.max(0, (room * high - numbers[0]) / (1 - room));
      if (numbers[0] < high / 20) near(low, -Math.max(five, need), about, 1e-9);
      else if (!need) near(low, 0, about);
      else {
        // It is not near 0 and needs some room below it all the same.
        assert.isAtMost(low, -need + 1e-9 * high, about);
        assert.isAtLeast(low, -Math.max(five, need) - 1e-9 * high, about);
      }
    }
  }
  if (room) {
    const [least, most] = [numbers[0], numbers.at(-1)!];
    assert.isAtLeast(onAxis(least, axis), room - 1e-9, `${about}: below`);
    assert.isAtLeast(1 - onAxis(most, axis), room - 1e-9, `${about}: above`);
    if (scale === "linear") {
      const span = high - low;
      const step = ticks[1] - ticks[0];
      const further = {
        low: low < without.low - 1e-9 * span,
        high: high > without.high + 1e-9 * span,
      };
      // Only outwards, and one step less would leave too little; below 0 it goes by no steps.
      assert.isAtMost(low, without.low + 1e-9 * span, about);
      assert.isAtLeast(high, without.high - 1e-9 * span, about);
      if (further.low && !(least >= 0 && low < 0))
        assert.isBelow(
          (least - low - step) / (span - step),
          room + 1e-9,
          `${about}: a step too many below`,
        );
      if (further.high)
        assert.isBelow(
          (high - step - most) / (span - step),
          room + 1e-9,
          `${about}: a step too many above`,
        );
    }
  }
  // From and to a power of ten. At each side a tenth of the decades between the numbers is free,
  // half a one at least; the next power of ten inwards would leave less.
  if (scale === "log") {
    const [least, most] = [numbers[0], numbers.at(-1)!].map(Math.log10);
    const [start, finish] = [low, high].map(Math.log10);
    const free = Math.max(0.5, (most - least) / 10);
    for (const end of [start, finish])
      assert.closeTo(end, Math.round(end), 1e-9, about);
    assert.isAtMost(start, least - free + 1e-9, about);
    assert.isAtLeast(start + 1, least - free - 1e-9, about);
    assert.isAtLeast(finish, most + free - 1e-9, about);
    assert.isAtMost(finish - 1, most + free + 1e-9, about);
  }
  return axis;
}

/** The marks of an extreme row beside the others, their axis, and the axis when it is gone. */
function checkExtreme(
  rest: Row[],
  [extreme, extent]: [Row, Extent],
  chart: Chart,
  axis: "x" | "y",
) {
  const scale = axis === "x" ? "linear" : chart.scale;
  const label = [JSON.stringify(extent), chart.unit, scale, axis].join(", ");
  const axisFor = (rows: Row[]) => {
    const { marks, notDrawn } = chartOf(rows, chart, FIELDS, []);
    assert.deepEqual(notDrawn, [], label);
    assert.lengthOf(marks, rows.length, label);
    return checkAxis(
      marks.map((mark) => mark[axis].extent),
      scale,
      label,
    );
  };
  const before = axisFor(rest);
  near(drawnOnly(extreme, chart)[axis], { extent, computed: false }, label);
  axisFor([extreme]);
  axisFor([extreme, ...rest]);
  assert.deepEqual(axisFor(rest), before, label + ": gone again");
}

/* --------------------------------------------------------- the store --- */

type Store = Awaited<ReturnType<typeof prepared>>["store"];
/** The chart as the store has it now; every row of the dataset is in it once. */
async function shown(store: Store, dataset: string, chart: Chart) {
  const { rows } = await store.rows(dataset);
  const view = chartOf(rows, chart, await store.fields(), []);
  assert.sameMembers(
    [...view.marks, ...view.notDrawn].map(({ object }) => object),
    rows.map(({ object }) => object),
  );
  assert.equal(view.marks.length + view.notDrawn.length, rows.length);
  return { view, rows };
}
async function save(
  store: Store,
  object: ObjectId,
  draft: OperatingPoint | "removed",
) {
  const { state } = await store.paper(A);
  const answer = await store.saveResult({
    ...{ paper: A, state, snapshot: SNAPSHOT },
    ...{ object, point: draft },
  });
  assert.equal(answer.kind, "saved");
  return answer.view;
}
const said = ({ marks }: ChartView) =>
  marks.map(({ object, entry, state, y: { extent } }) => ({
    ...{ object, entry, state },
    y: extent.kind === "point" ? Math.round(extent.at * 1e6) / 1e6 : extent,
  }));

describe("Paper data: what the chart says of its rows", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("converts each form of a number to the unit of y, on both scales", function () {
    const cases: [Value, Record<"mW" | "W" | "kW", Extent>][] = [
      [num("102", "mW"), { mW: at(102), W: at(0.102), kW: at(0.000102) }],
      [
        num("0.5", "W", "<"),
        { mW: below(500), W: below(0.5), kW: below(0.0005) },
      ],
      [num("2", "kW", ">"), { mW: above(2e6), W: above(2000), kW: above(2) }],
      [
        num("1.2e3", "µW", "~"),
        { mW: at(1.2, true), W: at(0.0012, true), kW: at(0.0000012, true) },
      ],
      [
        num("35", "mW", "=", "86"),
        {
          mW: between(35, 86),
          W: between(0.035, 0.086),
          kW: between(0.000035, 0.000086),
        },
      ],
      [num("2", "GW"), { mW: at(2e12), W: at(2e9), kW: at(2e6) }],
      [num("3", "MW"), { mW: at(3e9), W: at(3e6), kW: at(3000) }],
      [num("6", "uW"), { mW: at(0.006), W: at(6e-6), kW: at(6e-9) }],
      [num("6", "\u03bcW"), { mW: at(0.006), W: at(6e-6), kW: at(6e-9) }],
      [num("40", "nW"), { mW: at(4e-5), W: at(4e-8), kW: at(4e-11) }],
      [num("7", "pW"), { mW: at(7e-9), W: at(7e-12), kW: at(7e-15) }],
      [num("9", "fW"), { mW: at(9e-12), W: at(9e-15), kW: at(9e-18) }],
    ];
    const rows = cases.map(([value]) => rowWith({ [power]: value }));
    for (const scale of SCALES)
      for (const unit of ["mW", "W", "kW"] as const) {
        const chart = chartWith(power, unit, { scale });
        const asked = { ...chart };
        const view = chartOf(rows, chart, FIELDS, []);
        assert.deepEqual(view.chart, asked);
        assert.deepEqual(chart, asked);
        assert.deepEqual(view.notDrawn, []);
        assert.lengthOf(view.marks, rows.length);
        for (const [index, [value, expected]] of cases.entries()) {
          const row = rows[index];
          near(
            markOf(view, row),
            {
              object: row.object,
              entry: row.entry,
              paper: row.paper,
              state: "not-checked",
              x: { extent: at(2008), computed: false },
              y: { extent: expected[unit], computed: false },
              group: null,
            },
            [show(value), unit, scale].join(", "),
          );
          assert.deepEqual(valueOf(row, power, FIELDS), {
            reported: { value, state: "not-checked" },
            computed: null,
          });
        }
      }
  });

  it("uses units without a prefix, and numbers without a unit", function () {
    for (const [field, value, unit, expected] of [
      ["loss", num("200", "dB/m"), "dB/cm", at(2)],
      ["loss", num("2", "dB/cm", "<"), "dB/m", below(200)],
      ["slope-efficiency", num("17.3", "%"), "%", at(17.3)],
      ["pulse-duration", num("0.12", "ps", ">"), "fs", above(120)],
      ["beam-quality", num("1.1", null, "=", "1.4"), null, between(1.1, 1.4)],
      ["offset", num("-3", null), null, at(-3)],
    ] as const) {
      const mark = drawnOnly(
        rowWith({ [field]: value }),
        chartWith(field, unit),
      );
      near(mark.y, { extent: expected, computed: false }, field);
    }
  });

  it("shows a range whose ends are equal in the paper as a point, on y and on x", function () {
    for (const [value, expected] of [
      [num("35", "mW", "=", "35"), at(35)],
      [num("35", "mW", "=", "35.0"), at(35)],
      [num("0.5", "W", "=", "0.5"), at(500)],
    ] as const)
      for (const scale of SCALES) {
        const row = rowWith({ [power]: value });
        near(
          drawnOnly(row, chartWith(power, "mW", { scale })).y,
          { extent: expected, computed: false },
          show(value),
        );
        assert.deepEqual(valueOf(row, power, FIELDS).reported?.value, value);
      }
    const across = rowWith({
      wavelength: num("1.03", "µm", "=", "1.03"),
      [power]: num("1", "W"),
    });
    near(
      drawnOnly(across, chartWith(power, "W", { x: "wavelength" })).x.extent,
      at(1030),
      "x",
    );
  });

  it("keeps a range whose ends differ in the last digit that a number holds", function () {
    const [low, high] = ["1000000000000000", "1000000000000001"];
    const close = num(low, "W", "=", high);
    // Without a tolerance: 1 beside 1e15 would vanish in it.
    assert.deepEqual(convert(close, FIELDS[power]), {
      sign: "=",
      value: 1000000000000000,
      to: 1000000000000001,
    });
    const row = rowWith({ [power]: close });
    for (const scale of SCALES)
      assert.deepEqual(drawnOnly(row, chartWith(power, "W", { scale })).y, {
        extent: between(1000000000000000, 1000000000000001),
        computed: false,
      });
  });

  it("takes two ways of writing one number for a point", function () {
    for (const [from, to, number] of SAME_AS_WRITTEN) {
      const value = num(from, "W", "=", to);
      const label = show(value);
      const converted = convert(value, FIELDS[power]);
      assert.isNotNull(converted, label);
      // `to` may stand there or not.
      const { sign, value: low, to: high = low } = converted!;
      near([sign, low, high], ["=", number, number], label);
      const row = rowWith({ [power]: value, [rate]: num("1", "MHz") });
      const expected = { extent: at(number), computed: false };
      near(drawnOnly(row, chartWith(power, "W")).y, expected, label);
      const onLog = only(row, chartWith(power, "W", { scale: "log" }));
      if (number === 0) assert.equal(onLog, "not-on-log", label);
      else near((onLog as Mark).y, expected, label);
      // From such a source comes one number too.
      near(
        valueOf(row, energy, FIELDS).computed?.value,
        { sign: "=", value: number / 1e6 },
        label,
      );
    }
    const below0 = num("-1.50", null, "=", "-15e-1");
    near(
      drawnOnly(rowWith({ offset: below0 }), chartWith("offset", null)).y,
      { extent: at(-1.5), computed: false },
      show(below0),
    );
  });

  it("makes no point of two numbers that are written differently and read as one", function () {
    for (const [from, to] of READ_AS_ONE) {
      // The case is one: a number of the computer does not tell them apart.
      assert.equal(Number(from), Number(to));
      checkNoPoint(num(from, "W", "=", to), ["mW", "W", "kW"]);
      const across = rowWith({
        wavelength: num(from, "µm", "=", to),
        [power]: num("1", "W"),
      });
      const chart = chartWith(power, "W", { x: "wavelength" });
      assert.equal(only(across, chart), "no-number", from);
    }
    const negative = ["-1.00000000000000002", "-1.00000000000000001"];
    const value = num(negative[0], null, "=", negative[1]);
    assert.isNull(convert(value, FIELDS.offset));
    assert.equal(
      only(rowWith({ offset: value }), chartWith("offset", null)),
      "no-number",
    );
  });

  it("makes no point of two numbers that become one in the base unit", function () {
    for (const [unit, places] of [
      ["mW", -3],
      ["µW", -6],
    ] as const) {
      const [from, to] = neighbours(1.97, byTens(places));
      assert.notEqual(Number(from), Number(to));
      // Also where the axis has the unit of the paper.
      checkNoPoint(num(from, unit, "=", to), [unit, "W"]);
    }
  });

  it("makes no point of two numbers that become one in the unit of the axis", function () {
    const [from, to] = neighbours(1.97, byTens(-3));
    const range = num(from, "W", "=", to);
    const ends = between(Number(from), Number(to));
    assert.deepEqual(convert(range, FIELDS[power]), {
      sign: "=",
      value: Number(from),
      to: Number(to),
    });
    const row = rowWith({ [power]: range });
    for (const scale of SCALES) {
      assert.deepEqual(drawnOnly(row, chartWith(power, "W", { scale })).y, {
        extent: ends,
        computed: false,
      });
      assert.equal(
        only(row, chartWith(power, "kW", { scale })),
        "no-number",
        show(range),
      );
    }
    // On x, whose unit is the usual one of the field.
    const pump = "incident-pump-power";
    const across = rowWith({ [pump]: range, [power]: num("1", "W") });
    const chart = chartWith(power, "W", { x: pump });
    assert.deepEqual(drawnOnly(across, chart).x.extent, ends);
    const inKilowatt = {
      ...FIELDS,
      [pump]: {
        ...FIELDS[pump],
        type: {
          kind: "number" as const,
          quantity: "power" as const,
          unit: "kW",
          labels: [],
        },
      },
    };
    assert.equal(only(across, chart, inKilowatt), "no-number", show(range));
  });

  it("makes no point of two results that become one when they are computed", function () {
    const incident = "optical-efficiency-incident";
    const cases: [ObjectId, [string, string], CloseSources][] = [
      [
        energy,
        neighbours(1.97, byTens(-3)),
        (from, to) => ({
          [power]: num(from, "W", "=", to),
          [rate]: num("1", "kHz"),
        }),
      ],
      [
        energy,
        neighbours(1.97, [(number) => 1 / number]),
        (from, to) => ({
          [power]: num("1", "W"),
          [rate]: num(from, "Hz", "=", to),
        }),
      ],
      [
        incident,
        neighbours(1.29, [
          (number) => number * 100,
          (number) => shifted(String(number), 2),
        ]),
        (from, to) => ({
          [power]: num(from, "W", "=", to),
          "incident-pump-power": num("1", "W"),
        }),
      ],
    ];
    for (const [field, [from, to], sources] of cases) {
      const values = sources(from, to);
      const row = rowWith(values);
      const label = field + " " + Object.values(values).map(show).join(", ");
      // Each source counts: what is lost is lost in the result.
      for (const [id, value] of Object.entries(values))
        assert.isNotNull(convert(value, FIELDS[id]), label);
      assert.isUndefined(
        compute(row.point.values, FIELDS).find((one) => one.field === field),
        label,
      );
      assert.isNull(valueOf(row, field, FIELDS).computed, label);
      for (const scale of SCALES)
        assert.equal(
          only(row, chartWith(field, UNIT_OF[field], { scale })),
          "no-y",
          label,
        );
    }
  });

  it("shows a number field on x in its usual unit, and the extents of both axes", function () {
    const chart = chartWith(power, "W", { x: "wavelength", scale: "log" });
    for (const [x, y, expected] of [
      [num("1.03", "µm"), num("5", "W"), [at(1030), at(5)]],
      [num("0.0001064", "cm"), num("5", "mW"), [at(1064), at(0.005)]],
      [
        num("1000", "nm", "=", "1100"),
        num("1", "W", "=", "2"),
        [between(1000, 1100), between(1, 2)],
      ],
      [num("1.5", "µm", "<"), num("3", "W", ">"), [below(1500), above(3)]],
      [num("1.5", "µm", "~"), num("3", "W", "<"), [at(1500, true), below(3)]],
    ] as [Value, Value, [Extent, Extent]][]) {
      const { x: across, y: up } = drawnOnly(
        rowWith({ wavelength: x, [power]: y }),
        chart,
      );
      const label = show(x) + " and " + show(y);
      near(across, { extent: expected[0], computed: false }, label);
      near(up, { extent: expected[1], computed: false }, label);
    }
    // The user can change the usual unit of a field.
    const fields = {
      ...FIELDS,
      wavelength: {
        ...FIELDS.wavelength,
        type: {
          kind: "number" as const,
          quantity: "length" as const,
          unit: "µm",
          labels: [],
        },
      },
    };
    const row = rowWith({
      wavelength: num("1030", "nm"),
      [power]: num("5", "W"),
    });
    near(drawnOnly(row, chart, fields).x.extent, at(1.03), "in µm");
  });

  it("keeps the results of one paper, average and peak power, and both pump powers apart", function () {
    const first = rowWith({
      [power]: num("1", "W"),
      "peak-power": num("5", "kW", ">"),
      "incident-pump-power": num("10", "W"),
      "absorbed-pump-power": num("4", "W"),
    });
    const second = rowWith({
      [power]: num("200", "mW", "~"),
      "peak-power": num("30", "W", "=", "40"),
      "incident-pump-power": num("8", "W"),
      "absorbed-pump-power": num("500", "mW"),
    });
    assert.equal(first.paper, second.paper);
    // For each result what the table says and what the chart shows; computed: from the pump power.
    type Said = [table: Value | Converted, chart: Extent];
    for (const [field, unit, pump, one, other] of [
      [
        power,
        "W",
        null,
        [num("1", "W"), at(1)],
        [num("200", "mW", "~"), at(0.2, true)],
      ],
      [
        "peak-power",
        "W",
        null,
        [num("5", "kW", ">"), above(5000)],
        [num("30", "W", "=", "40"), between(30, 40)],
      ],
      [
        "incident-pump-power",
        "W",
        null,
        [num("10", "W"), at(10)],
        [num("8", "W"), at(8)],
      ],
      [
        "absorbed-pump-power",
        "W",
        null,
        [num("4", "W"), at(4)],
        [num("500", "mW"), at(0.5)],
      ],
      [
        "optical-efficiency-incident",
        "%",
        "incident-pump-power",
        [{ sign: "=", value: 10 }, at(10)],
        [{ sign: "~", value: 2.5 }, at(2.5, true)],
      ],
      [
        "optical-efficiency-absorbed",
        "%",
        "absorbed-pump-power",
        [{ sign: "=", value: 25 }, at(25)],
        [{ sign: "~", value: 40 }, at(40, true)],
      ],
    ] as [ObjectId, string, ObjectId | null, Said, Said][])
      for (const rows of [
        [first, second],
        [second, first],
      ]) {
        const view = chartOf(rows, chartWith(field, unit), FIELDS, []);
        assert.lengthOf(view.marks, 2);
        for (const row of rows) {
          const [table, extent] = row === first ? one : other;
          const label = `${field} of the ${row === first ? "first" : "second"}`;
          const { reported, computed } = valueOf(row, field, FIELDS);
          if (pump === null) {
            assert.deepEqual(
              { reported, computed },
              {
                reported: { value: table, state: "not-checked" },
                computed: null,
              },
              label,
            );
          } else {
            assert.isNull(reported, label);
            assert.equal(computed?.field, field, label);
            near(computed?.value, table, label);
            assert.sameMembers(computed!.from, [power, pump], label);
          }
          const mark = markOf(view, row);
          near(mark.y, { extent, computed: pump !== null }, label);
          assert.equal(mark.entry, row.entry);
        }
      }
    assert.isNull(valueOf(first, "optical-efficiency", FIELDS).computed);
    assert.equal(
      only(first, chartWith("optical-efficiency", "%")),
      "no-y",
      "a basis that is not stated is computed from neither",
    );
  });

  it("orders the marks by x, then by the lower end of y, then as the rows are", function () {
    const row = (year: number, value: Value) =>
      rowWith({ [power]: value }, fromYear(year));
    const tieA = row(2001, num("4", "W"));
    const tieB = row(2001, num("4", "W"));
    const high = row(2001, num("9", "W"));
    const range = row(2001, num("3", "W", "=", "50"));
    const bound = row(2001, num("6", "W", "<"));
    const over = row(2001, num("5", "W", ">"));
    const later = row(2005, num("1", "W"));
    const early = row(1999, num("80", "W"));
    for (const scale of SCALES)
      assert.deepEqual(
        chartOf(
          [later, high, tieA, over, bound, tieB, early, range],
          chartWith(power, "W", { scale }),
          FIELDS,
          [],
        ).marks.map(({ object }) => object),
        [early, range, tieA, tieB, over, bound, high, later].map(
          ({ object }) => object,
        ),
      );
    const across = [
      rowWith({
        wavelength: num("1100", "nm", "<"),
        [power]: num("1", "W"),
      }),
      rowWith({
        wavelength: num("1000", "nm", "=", "2000"),
        [power]: num("2", "W"),
      }),
      rowWith({ wavelength: num("1.05", "µm"), [power]: num("3", "W") }),
    ];
    assert.deepEqual(
      chartOf(
        across,
        chartWith(power, "W", { x: "wavelength" }),
        FIELDS,
        [],
      ).marks.map(({ object }) => object),
      [across[1], across[2], across[0]].map(({ object }) => object),
    );
  });

  for (const [name, state, doubts, expected] of STATES)
    it("gives each value its state: " + name, function () {
      const plain = rowWith(PULSED);
      const row = { ...plain, state, doubts };
      const [ofPower, ofShape, ofWavelength, ofEnergy, ofPeak] = expected;
      for (const [field, one] of [
        [power, ofPower],
        ["pulse-shape", ofShape],
        ["wavelength", ofWavelength],
      ] as const)
        assert.deepEqual(
          valueOf(row, field, FIELDS),
          { reported: { value: PULSED[field], state: one }, computed: null },
          field,
        );
      for (const [field, one] of [
        [energy, ofEnergy],
        ["peak-power", ofPeak],
      ] as const) {
        const { reported, computed } = valueOf(row, field, FIELDS);
        assert.isNull(reported, field);
        assert.equal(computed?.state, one, field);
      }
      // The mark has the word of the row for the card, and is otherwise the same mark.
      for (const [field, unit] of [
        [power, "W"],
        [energy, "J"],
        ["peak-power", "W"],
      ])
        assert.deepEqual(drawnOnly(row, chartWith(field, unit)), {
          ...drawnOnly(plain, chartWith(field, unit)),
          state,
        });
    });

  it("keeps the doubt of a reported value away from the computed one beside it, and the other way round", function () {
    const both = { ...PULSED, [energy]: num("3", "µJ") };
    for (const [field, reportedState, computedState] of [
      [energy, doubt, no],
      [rate, no, doubt],
    ] as const) {
      const row = rowWith(both, { state: doubt, doubts: [doubtAt(field)] });
      const { reported, computed } = valueOf(row, energy, FIELDS);
      assert.deepEqual(reported, {
        value: both[energy],
        state: reportedState,
      });
      assert.equal(computed?.state, computedState);
    }
  });

  for (const [name, values, field, unit, value, from, extent] of COMPUTED)
    it("shows a computed value where none is reported: " + name, function () {
      for (const said of [values, { ...values, [field]: notReported }]) {
        const row = rowWith(said);
        const { reported, computed } = valueOf(row, field, FIELDS);
        assert.isNull(reported);
        assert.isNotNull(computed);
        assert.equal(computed!.field, field);
        near(computed!.value, value, name, 1e-9);
        assert.sameMembers(computed!.from, from);
        assert.isFalse(computed!.differs);
        for (const scale of SCALES)
          near(
            drawnOnly(row, chartWith(field, unit, { scale })).y,
            { extent, computed: true },
            name,
            1e-9,
          );
      }
    });

  it("lets a reported value count whatever the computed one says, and tells of a difference", function () {
    for (const [value, extent, differs] of [
      [num("90", "nJ"), at(90), true],
      [num("52", "nJ"), at(52), false],
      [num("10", "nJ", "<"), below(10), true],
      [num("90", "nJ", "~"), at(90, true), true],
      [num("80", "nJ", "=", "95"), between(80, 95), true],
    ] as const) {
      const row = rowWith({
        [power]: num("102", "mW"),
        [rate]: num("2", "MHz"),
        [energy]: value,
      });
      const { reported, computed } = valueOf(row, energy, FIELDS);
      assert.deepEqual(reported, { value, state: "not-checked" });
      near(computed!.value, { sign: "=", value: 5.1e-8 }, show(value));
      assert.equal(computed!.differs, differs, show(value));
      near(
        drawnOnly(row, chartWith(energy, "nJ")).y,
        { extent, computed: false },
        show(value),
      );
    }
  });

  it("tells of a difference of more than a tenth between the ends that face each other, and of no other", function () {
    for (const [output, reported, differs] of DIFFERENCES)
      checkDifference(energy, beside(output, reported), differs);
    for (const [field, values, differs] of OTHER_DIFFERENCES)
      checkDifference(field, values, differs);
  });

  it("takes a tenth of any number for no difference, a part in 1e10 more neither, and a part in 1e8 more for one", function () {
    for (let number = 1; number <= 300; number++) {
      const reported = num(String(number), "nJ");
      // In 1e-10 mW, so that `number` is a part in 1e10 of the reported one.
      const [less, more] = [9_000_000_000 * number, 11_000_000_000 * number];
      for (const [digits, differs] of [
        [less, false],
        [less - number, false],
        [less - 100 * number, true],
        [more, false],
        [more + number, false],
        [more + 100 * number, true],
      ] as const) {
        const output = num(digits + "e-10", "mW");
        checkDifference(energy, beside(output, reported), differs);
      }
    }
  });

  it("does not put a computed value in the place of a reported one that is no number", function () {
    for (const value of [
      num("1e101", "J"),
      num("1e92", "GJ"),
      num("1e-101", "J"),
      num("1", "J", "=", "1e101"),
    ]) {
      const row = rowWith({
        [power]: num("1", "W"),
        [rate]: num("1", "MHz"),
        [energy]: value,
      });
      const { reported, computed } = valueOf(row, energy, FIELDS);
      assert.deepEqual(reported, { value, state: "not-checked" });
      near(computed!.value, { sign: "=", value: 1e-6 }, "beside it");
      for (const scale of SCALES)
        assert.equal(only(row, chartWith(energy, "J", { scale })), "no-number");
    }
  });

  it("gives nothing without all sources, a known shape, or a bound that can be said", function () {
    for (const [field, values] of [
      [energy, {}],
      [energy, { [power]: num("1", "W") }],
      [energy, { [power]: num("1", "W"), [rate]: notReported }],
      [
        "peak-power",
        {
          [power]: num("1", "W"),
          [rate]: num("1", "MHz"),
          "pulse-duration": num("10", "ns"),
        },
      ],
      [
        "peak-power",
        {
          [power]: num("1", "W"),
          [rate]: num("1", "MHz"),
          "pulse-duration": num("10", "ns"),
          "pulse-shape": choice("other"),
        },
      ],
      [energy, { [power]: num("1", "W", "<"), [rate]: num("1", "Hz", "<") }],
      [energy, { [power]: num("1", "W", "~"), [rate]: num("1", "Hz", ">") }],
      // Fields that the program never computes.
      [power, { [energy]: num("1", "J"), [rate]: num("1", "Hz") }],
      [medium, {}],
    ] as [ObjectId, Record<ObjectId, Value>][]) {
      const row = rowWith(values);
      const label = field + " " + JSON.stringify(values);
      assert.deepEqual(
        valueOf(row, field, FIELDS),
        { reported: null, computed: null },
        label,
      );
      if (field !== medium)
        assert.equal(
          only(row, chartWith(field, UNIT_OF[field])),
          "no-y",
          label,
        );
    }
  });

  it("computes nothing from a bound that leaves no room", function () {
    const nothing = num("0", "W", "<");
    for (const [field, values] of [
      [energy, { [power]: nothing, [rate]: num("1", "MHz") }],
      [energy, { [power]: nothing, [rate]: num("1", "MHz", "=", "2") }],
      [energy, { [power]: nothing, [rate]: num("1", "MHz", ">") }],
      ["peak-power", { ...PULSED, [power]: nothing }],
      [
        "optical-efficiency-incident",
        { [power]: nothing, "incident-pump-power": num("5", "W") },
      ],
    ] as [ObjectId, Record<ObjectId, Value>][]) {
      const row = rowWith(values);
      const label = field + " " + Object.values(values).map(show).join(", ");
      assert.isUndefined(
        compute(row.point.values, FIELDS).find((one) => one.field === field),
        label,
      );
      assert.deepEqual(
        valueOf(row, field, FIELDS),
        { reported: null, computed: null },
        label,
      );
      for (const scale of SCALES)
        assert.equal(
          only(row, chartWith(field, UNIT_OF[field], { scale })),
          "no-y",
          label,
        );
    }
  });

  it("computes 'more than zero' from such a power, and zero from zero over a range or a bound", function () {
    for (const [values, field, unit, value, extent] of FROM_ZERO) {
      const row = rowWith(values);
      const label = field + " " + Object.values(values).map(show).join(", ");
      const found = compute(row.point.values, FIELDS).find(
        (one) => one.field === field,
      );
      near(found?.value, value, label);
      near(valueOf(row, field, FIELDS).computed?.value, value, label);
      const { y } = drawnOnly(row, chartWith(field, unit));
      near(y, { extent, computed: true }, label);
      const onLog = only(row, chartWith(field, unit, { scale: "log" }));
      assert.equal(onLog, "not-on-log", label);
    }
  });

  it("computes nothing where the result may be zero and has no upper end", function () {
    for (const output of [num("1", "W", "<"), num("0", "W", "=", "2")]) {
      const row = rowWith({ [power]: output, [rate]: num("0", "Hz", ">") });
      const found = compute(row.point.values, FIELDS);
      assert.notInclude(
        found.map(({ field }) => field),
        energy,
        show(output),
      );
    }
  });

  it("shows a computed value on x, marked there alone", function () {
    const row = rowWith({ [power]: num("3", "W"), [rate]: num("2", "MHz") });
    const mark = drawnOnly(row, chartWith(power, "W", { x: energy }));
    near(mark.x, { extent: at(1.5e-6), computed: true }, "x");
    near(mark.y, { extent: at(3), computed: false }, "y");
  });

  it("gives words and choices as reported, and 'not reported' as nothing", function () {
    const row = rowWith({
      [medium]: words("Nd:YAG"),
      "operation-mode": choice("CW"),
      geometry: notReported,
    });
    for (const [field, value] of [
      [medium, words("Nd:YAG")],
      ["operation-mode", choice("CW")],
    ] as const)
      assert.deepEqual(valueOf(row, field, FIELDS), {
        reported: { value, state: "not-checked" },
        computed: null,
      });
    assert.deepEqual(valueOf(row, "geometry", FIELDS), {
      reported: null,
      computed: null,
    });
  });

  it("counts zero and the amounts from 1e-100 to 1e100 in the base unit, and refuses every other number", function () {
    for (const [field, values] of [
      [
        power,
        [
          num("1.000001e100", "W"),
          num("1e101", "W", "<"),
          num("1.1e91", "GW"),
          num("1e300", "GW"),
          num("9.99999e-101", "W"),
          num("1e-101", "W", ">"),
          num("9e-86", "fW", "~"),
          num("3e-324", "W"),
          num("6e-324", "W"),
          // Not zero, though it is read as zero.
          num("1e-400", "W"),
          num("0.001e-400", "W", "~"),
          num("1", "W", "=", "1.000001e100"),
          num("9.99999e-101", "W", "=", "1"),
          num("0", "W", "=", "1e-101"),
          num("0", "W", "=", "1e-400"),
        ],
      ],
      [
        "offset",
        [
          num("-1.000001e100", null),
          num("-9.99999e-101", null),
          num("-1e-400", null),
          num("-1e101", null, "=", "1"),
          num("-1e-101", null, "=", "1"),
          num("-5", null, "=", "-1e-101"),
        ],
      ],
    ] as const)
      for (const value of values)
        assert.isNull(convert(value, FIELDS[field]), show(value));
    for (const [field, value, expected] of [
      [power, num("1e100", "W"), { sign: "=", value: 1e100 }],
      [power, num("1e-100", "W"), { sign: "=", value: 1e-100 }],
      [power, num("1e100", "W", "<"), { sign: "<", value: 1e100 }],
      [power, num("1e-100", "W", ">"), { sign: ">", value: 1e-100 }],
      [power, num("9e90", "GW", "~"), { sign: "~", value: 9e99 }],
      [power, num("1.1e-85", "fW"), { sign: "=", value: 1.1e-100 }],
      [
        power,
        num("1e-100", "W", "=", "1e100"),
        { sign: "=", value: 1e-100, to: 1e100 },
      ],
      [power, num("0", "GW"), { sign: "=", value: 0 }],
      [power, num("0.00e5", "fW", ">"), { sign: ">", value: 0 }],
      [power, num("0e-400", "W"), { sign: "=", value: 0 }],
      [power, num("0", "W", "=", "2"), { sign: "=", value: 0, to: 2 }],
      // The amount is what counts, without its sign.
      ["offset", num("-3", null), { sign: "=", value: -3 }],
      ["offset", num("-1e100", null), { sign: "=", value: -1e100 }],
      ["offset", num("-1e-100", null, "<"), { sign: "<", value: -1e-100 }],
      [
        "offset",
        num("-1e100", null, "=", "1e100"),
        { sign: "=", value: -1e100, to: 1e100 },
      ],
    ] as const)
      near(convert(value, FIELDS[field]), expected, show(value));
  });

  it("computes nothing when a source, the result or an end of it is outside what counts", function () {
    const cases: [ObjectId, Record<ObjectId, Value>][] = [
      ...(["=", "~", "<", ">"] as const).flatMap(
        (sign): [ObjectId, Record<ObjectId, Value>][] => [
          [
            energy,
            { [power]: num("1e-60", "W", sign), [rate]: num("1e60", "Hz") },
          ],
          [
            energy,
            { [power]: num("1e60", "W", sign), [rate]: num("1e-60", "Hz") },
          ],
        ],
      ),
      // Just outside.
      [energy, { [power]: num("9.9e-51", "W"), [rate]: num("1e50", "Hz") }],
      [energy, { [power]: num("1.1e50", "W"), [rate]: num("1e-50", "Hz") }],
      [energy, { [power]: num("1e-60", "W"), [rate]: num("1e60", "Hz", ">") }],
      [
        energy,
        { [power]: num("1e-60", "W", "=", "1"), [rate]: num("1e60", "Hz") },
      ],
      [
        energy,
        { [power]: num("1", "W", "=", "1e60"), [rate]: num("1e-60", "Hz") },
      ],
      [
        "peak-power",
        {
          [power]: num("1", "W"),
          [rate]: num("1e60", "Hz"),
          "pulse-duration": num("1e60", "s"),
          "pulse-shape": choice("gaussian"),
        },
      ],
      [
        "optical-efficiency-incident",
        { [power]: num("1e-60", "W"), "incident-pump-power": num("1e60", "W") },
      ],
      // The quotient counts, its number in % does not.
      [
        "optical-efficiency-incident",
        { [power]: num("5e98", "W"), "incident-pump-power": num("1", "W") },
      ],
      // The result would count, but a source does not: 3e-324 / 6e-324 is 1 in the computer.
      [
        "optical-efficiency-incident",
        {
          [power]: num("3e-324", "W"),
          "incident-pump-power": num("6e-324", "W"),
        },
      ],
      [
        "optical-efficiency-incident",
        {
          [power]: num("1e101", "W"),
          "incident-pump-power": num("2e101", "W"),
        },
      ],
      [energy, { [power]: num("1e-101", "W"), [rate]: num("1e-10", "Hz") }],
    ];
    for (const [field, values] of cases) {
      const row = rowWith(values);
      const label = field + " " + Object.values(values).map(show).join(", ");
      assert.isUndefined(
        compute(row.point.values, FIELDS).find((one) => one.field === field),
        label,
      );
      assert.isNull(valueOf(row, field, FIELDS).computed, label);
      for (const scale of SCALES)
        assert.equal(
          only(row, chartWith(field, UNIT_OF[field], { scale })),
          "no-y",
          label,
        );
    }
  });

  it("computes near the ends of what counts, through any step between, without losing a digit", function () {
    const incident = "optical-efficiency-incident";
    const pump = "incident-pump-power";
    for (const [field, values, expected] of [
      [
        energy,
        { [power]: num("0", "W"), [rate]: num("1", "MHz") },
        { sign: "=", value: 0 },
      ],
      // Exactly zero, unlike "< 0 W" at the same rate.
      [
        energy,
        { [power]: num("0", "W"), [rate]: num("1", "MHz", ">") },
        { sign: "=", value: 0 },
      ],
      // Both ends are zero because they are, not because digits are lost.
      [
        energy,
        { [power]: num("0", "W"), [rate]: num("1", "MHz", "=", "2") },
        { sign: "=", value: 0 },
      ],
      [
        energy,
        { [power]: num("0", "W", "=", "2"), [rate]: num("1", "MHz") },
        { sign: "=", value: 0, to: 2e-6 },
      ],
      [
        energy,
        { [power]: num("1", "W"), [rate]: num("1", "MHz", ">") },
        { sign: "<", value: 1e-6 },
      ],
      [
        energy,
        { [power]: num("2", "W", "<"), [rate]: num("1e100", "Hz") },
        { sign: "<", value: 2e-100 },
      ],
      [
        energy,
        { [power]: num("3e-60", "W"), [rate]: num("1e40", "Hz") },
        { sign: "=", value: 3e-100 },
      ],
      [
        energy,
        { [power]: num("7e60", "W"), [rate]: num("1e-39", "Hz") },
        { sign: "=", value: 7e99 },
      ],
      [
        energy,
        { [power]: num("1e-100", "W", "=", "1e100"), [rate]: num("1", "Hz") },
        { sign: "=", value: 1e-100, to: 1e100 },
      ],
      // The digits that 3e-324 W and 6e-324 W have lost.
      [
        incident,
        { [power]: num("3e-100", "W"), [pump]: num("6e-100", "W") },
        { sign: "=", value: 50 },
      ],
      [
        incident,
        { [power]: num("3e99", "W"), [pump]: num("6e99", "W") },
        { sign: "=", value: 50 },
      ],
      // The quotient is 2e-101, the number in % counts.
      [
        incident,
        { [power]: num("2e-51", "W"), [pump]: num("1e50", "W") },
        { sign: "=", value: 2e-99 },
      ],
      // Rate times duration is 1e120.
      [
        "peak-power",
        {
          [power]: num("1e90", "W"),
          [rate]: num("1e60", "Hz"),
          "pulse-duration": num("1e60", "s"),
          "pulse-shape": choice("gaussian"),
        },
        { sign: "=", value: 0.93943727869965e-30 },
      ],
    ] as [ObjectId, Record<ObjectId, Value>, Converted][]) {
      const row = rowWith(values);
      const label = field + " " + Object.values(values).map(show).join(", ");
      const found = compute(row.point.values, FIELDS).find(
        (one) => one.field === field,
      );
      near(found?.value, expected, label);
      near(valueOf(row, field, FIELDS).computed?.value, expected, label);
    }
  });

  it("counts a number outside what counts, whatever the unit of the axis, and draws the rest", function () {
    const good = rowWith({
      [power]: num("5", "W"),
      wavelength: num("1", "µm"),
    });
    const across = { x: "wavelength" };
    for (const scale of SCALES) {
      for (const unit of ["fW", "W", "GW"])
        for (const value of [
          num("1.000001e100", "W"),
          num("1e92", "GW"),
          num("1e101", "W", "<"),
          num("1", "W", "=", "1e101"),
          num("9.99999e-101", "W"),
          num("9e-87", "fW"),
          num("1e-101", "W", ">"),
          num("1e-101", "W", "=", "1"),
          num("3e-324", "W"),
          num("1e-400", "W"),
        ]) {
          const bad = rowWith({ [power]: value });
          const view = chartOf(
            [bad, good],
            chartWith(power, unit, { scale }),
            FIELDS,
            [],
          );
          assert.deepEqual(
            view.notDrawn,
            [{ reason: "no-number", object: bad.object }],
            [show(value), unit, scale].join(", "),
          );
          assert.deepEqual(
            view.marks.map(({ object }) => object),
            [good.object],
          );
        }
      for (const value of [num("1.1e100", "m"), num("9e-101", "m")]) {
        const far = rowWith({ [power]: num("5", "W"), wavelength: value });
        assert.equal(
          only(far, chartWith(power, "W", { ...across, scale })),
          "no-number",
          show(value),
        );
      }
    }
  });

  it("draws both ends of what counts in every unit, on an axis that is that of the rest when they are gone", function () {
    const ordinary = [num("5", "W"), num("2", "kW")].map((value) =>
      rowWith({ [power]: value }),
    );
    for (const scale of SCALES)
      for (const [unit, places] of [
        ["fW", 15],
        ["W", 0],
        ["GW", -9],
      ] as const) {
        const chart = chartWith(power, unit, { scale });
        const [least, most] = [
          shifted("1", places - 100),
          shifted("1", places + 100),
        ];
        for (const [value, extent] of [
          [num("1e-100", "W"), at(least)],
          [num("1e100", "W"), at(most)],
          [num("1e-100", "W", ">"), above(least)],
          [num("1e100", "W", "<"), below(most)],
          [num("1e-100", "W", "=", "1e100"), between(least, most)],
        ] as const) {
          const extreme = rowWith({ [power]: value });
          checkExtreme(ordinary, [extreme, extent], chart, "y");
          // Beside the other end too.
          const ends = [...ordinary, rowWith({ [power]: num("1e100", "W") })];
          checkExtreme(ends, [extreme, extent], chart, "y");
        }
      }
  });

  it("draws both ends of what counts on x, and from the most negative number to the largest", function () {
    const one = { [power]: num("1", "W") };
    const across = chartWith(power, "W", { x: "wavelength" });
    const plain = chartWith("offset", null);
    const lines = ["1030", "1064"].map((digits) =>
      rowWith({ ...one, wavelength: num(digits, "nm") }),
    );
    for (const [digits, number] of [
      ["1e-100", 1e-91],
      ["1e100", 1e109],
    ] as const) {
      const extreme = rowWith({ ...one, wavelength: num(digits, "m") });
      checkExtreme(lines, [extreme, at(number)], across, "x");
    }
    const offsets = ["-3", "0", "1e100"].map((digits) =>
      rowWith({ ...one, offset: num(digits, null) }),
    );
    for (const [value, extent] of [
      [num("-1e100", null), at(-1e100)],
      [num("-1e-100", null), at(-1e-100)],
      [num("-1e100", null, "=", "1e100"), between(-1e100, 1e100)],
    ] as const) {
      const extreme = rowWith({ ...one, offset: value });
      checkExtreme(offsets, [extreme, extent], plain, "y");
      checkExtreme(
        offsets,
        [extreme, extent],
        chartWith(power, "W", { x: "offset" }),
        "x",
      );
    }
  });

  it("draws zero and less on a linear axis and counts them on a logarithmic one", function () {
    const cases: [ObjectId, Value, Extent, boolean][] = [
      [power, num("0", "W"), at(0), false],
      [power, num("0", "W", "~"), at(0, true), false],
      [power, num("0", "W", ">"), above(0), false],
      [power, num("0", "W", "=", "2"), between(0, 2), false],
      [power, num("0", "W", "=", "0"), at(0), false],
      [power, num("0.5", "W", "<"), below(0.5), true],
      [power, num("0.5", "W", ">"), above(0.5), true],
      [power, num("0.5", "W", "=", "2"), between(0.5, 2), true],
      ["offset", num("-3", null), at(-3), false],
      ["offset", num("-3", null, "<"), below(-3), false],
      ["offset", num("-3", null, ">"), above(-3), false],
      ["offset", num("-3", null, "=", "5"), between(-3, 5), false],
    ];
    for (const [field, value, extent, onLog] of cases) {
      const row = rowWith({ [field]: value });
      const chart = chartWith(field, field === power ? "W" : null);
      const expected = { extent, computed: false };
      near(drawnOnly(row, chart).y, expected, show(value));
      const log = { ...chart, scale: "log" as const };
      if (onLog) near(drawnOnly(row, log).y, expected, show(value));
      else assert.equal(only(row, log), "not-on-log", show(value));
    }
    // x stays linear.
    const row = rowWith({ offset: num("-3", null), [power]: num("1", "W") });
    near(
      drawnOnly(row, chartWith(power, "W", { x: "offset", scale: "log" })).x,
      { extent: at(-3), computed: false },
      "x",
    );
  });

  it("names the first reason of a row that has several", function () {
    const zero = num("0", "W");
    const huge = num("1e101", "W");
    const far = num("1e92", "Gm");
    const across = { x: "wavelength" };
    const none = fromYear(null);
    const cases: [
      Record<ObjectId, Value>,
      Partial<Row>,
      Partial<Chart>,
      Record<Scale, NotDrawn>,
    ][] = [
      [{}, none, across, { linear: "no-x", log: "no-x" }],
      [{ [power]: zero }, {}, across, { linear: "no-x", log: "no-x" }],
      [{ [power]: huge }, {}, across, { linear: "no-x", log: "no-x" }],
      [{ wavelength: far }, {}, across, { linear: "no-y", log: "no-y" }],
      [{}, none, {}, { linear: "no-y", log: "no-y" }],
      [{ [power]: zero }, none, {}, { linear: "no-year", log: "no-year" }],
      [{ [power]: huge }, none, {}, { linear: "no-year", log: "no-year" }],
      [
        { [power]: zero, wavelength: far },
        {},
        across,
        { linear: "no-number", log: "not-on-log" },
      ],
    ];
    for (const [values, more, axes, expected] of cases)
      for (const scale of SCALES)
        assert.equal(
          only(
            rowWith(values, more),
            chartWith(power, "W", { ...axes, scale }),
          ),
          expected[scale],
          JSON.stringify([values, axes, scale]),
        );
    // The year is no reason when x is a field.
    const row = rowWith(
      { [power]: num("1", "W"), wavelength: num("5", "nm") },
      none,
    );
    near(
      drawnOnly(row, chartWith(power, "W", across)).x.extent,
      at(5),
      "no year",
    );
  });

  it("has each row of 600 generated charts once, as a mark that says it or with its reason", function () {
    const random = randomFrom(20261231);
    const used = new Set<number>();
    const reasons = new Set<string>();
    let marks = 0;
    let moved = 0;
    for (let dataset = 0; dataset < 300; dataset++) {
      const x = dataset % 2 ? "wavelength" : "year";
      const { expected, papers } = generated(random, x, used);
      const rows = expected.map(({ row }) => row);
      const before = JSON.stringify([rows, papers]);
      const byObject = new Map(
        expected.map((one, index) => [one.row.object, { ...one, index }]),
      );
      // The table: number, sign, and whether it is reported or computed.
      for (const { row, table } of expected) {
        const { reported, computed } = valueOf(row, energy, FIELDS);
        const label = `dataset ${dataset}, table`;
        assert.deepEqual(reported?.value ?? null, table.reported, label);
        near(computed?.value ?? null, table.computed, label);
      }
      for (const scale of SCALES) {
        const label = `dataset ${dataset}, ${x}, ${scale}`;
        const chart = chartWith(energy, "µJ", {
          x,
          scale,
          group: dataset % 3 ? medium : null,
        });
        const asked = { ...chart };
        const view = chartOf(rows, chart, FIELDS, papers);
        const after = JSON.stringify([rows, papers]);
        assert.equal(after, before, label + ": rows or papers changed");
        assert.deepEqual(chart, asked, label + ": chart changed");
        assert.deepEqual(view.chart, asked);
        assert.deepEqual(
          [...view.marks, ...view.notDrawn].map(({ object }) => object).sort(),
          rows.map(({ object }) => object).sort(),
          label + ": each row once",
        );
        for (const { object, reason } of view.notDrawn) {
          assert.equal(reason, byObject.get(object)![scale], label);
          reasons.add(reason);
        }
        for (const mark of view.marks) {
          const {
            row,
            medium: name,
            [scale]: said,
          } = byObject.get(mark.object)!;
          if (typeof said === "string")
            throw new Error(`${label}: drawn in spite of ${said}`);
          marks++;
          near(mark.x, said.x, label + " x");
          near(mark.y, said.y, label + " y");
          if (x === "year" && numbersOf(said.x.extent)[0] !== row.snapshot.year)
            moved++;
          assert.deepEqual(
            [mark.entry, mark.paper, mark.state],
            [row.entry, row.paper, row.state],
            label,
          );
          const shown = valueOf(row, energy, FIELDS);
          assert.equal(mark.y.computed, shown.reported === null, label);
          if (chart.group === null) assert.isNull(mark.group);
          else {
            const named = view.groups.some(
              (group) => group.kind === "value" && group.name === name,
            );
            assert.deepEqual(
              view.groups[mark.group!],
              name === null
                ? { kind: "unspecified" }
                : named
                  ? { kind: "value", name }
                  : { kind: "other" },
              label,
            );
          }
        }
        inOrder(view.marks, (object) => byObject.get(object)!.index, label);
        checkGroups(
          view,
          view.marks.map(({ object }) => byObject.get(object)!.medium),
          label,
        );
        if (view.marks.length) {
          checkAxis(
            view.marks.map((mark) => mark.y.extent),
            scale,
            label + " y",
          );
          checkAxis(
            view.marks.map((mark) => mark.x.extent),
            "linear",
            label + " x",
            x === "year",
          );
        }
      }
    }
    // The generator has made each of its forms, and each reason has come up.
    assert.equal(used.size, GENERATED_FORMS);
    assert.sameMembers(
      [...reasons],
      ["no-x", "no-y", "no-year", "not-on-log", "no-number"],
    );
    assert.isAbove(marks, 1000);
    assert.isAbove(moved, 200, "at another year than that of the row");
  });

  it("stands at the year that the view has for the paper, otherwise at that of the row", function () {
    for (const [name, stored, papers, expected] of YEARS_OF_PAPERS)
      for (const scale of SCALES) {
        const row = rowWith({ [power]: num("5", "W") }, fromYear(stored));
        const chart = chartWith(power, "W", { scale });
        const mark = only(row, chart, FIELDS, papers);
        if (expected === null) assert.equal(mark, "no-year", name);
        else
          assert.deepEqual(
            (mark as Mark).x,
            { extent: at(expected), computed: false },
            name,
          );
      }
    // "No year" of Zotero comes before what is wrong with y.
    const zero = rowWith({ [power]: num("0", "W") });
    const chart = chartWith(power, "W", { scale: "log" });
    const undated = [knownPaper(A, null)];
    assert.equal(only(zero, chart, FIELDS, undated), "no-year");
  });

  it("stands with all results of a paper at one year, whenever each was read", function () {
    const row = (paper: string, year: number | null, watts: string) =>
      rowWith({ [power]: num(watts, "W") }, { ...fromYear(year), paper });
    const early = row(A, 2001, "9");
    const late = row(A, 2005, "3");
    const undated = row(A, null, "6");
    const others = row(B, 2008, "7");
    const rows = [early, late, undated, others];
    const chart = chartWith(power, "W");
    const papers = [knownPaper(B, 1998), knownPaper(A, 2011)];
    const { marks, notDrawn } = chartOf(rows, chart, FIELDS, papers);
    assert.deepEqual(notDrawn, []);
    // In the order of these years too.
    assert.deepEqual(
      marks.map(({ object, x }) => [object, x.extent]),
      [
        [others.object, at(1998)],
        [late.object, at(2011)],
        [undated.object, at(2011)],
        [early.object, at(2011)],
      ],
    );
    const without = [knownPaper(A, null), knownPaper(B, 1998)];
    const view = chartOf(rows, chart, FIELDS, without);
    assert.deepEqual(
      view.marks.map(({ object }) => object),
      [others.object],
    );
    assert.sameDeepMembers(
      view.notDrawn,
      [early, late, undated].map(({ object }) => ({
        reason: "no-year" as const,
        object,
      })),
    );
  });

  it("does not look at the year when x is a number field", function () {
    const chart = chartWith(power, "W", { x: "wavelength" });
    for (const stored of [2008, null])
      for (const papers of [
        [],
        [knownPaper(A, null)],
        [knownPaper(A, 2011)],
        [{ paper: A, snapshot: null }],
      ]) {
        const row = rowWith(
          { [power]: num("5", "W"), wavelength: num("1064", "nm") },
          fromYear(stored),
        );
        const mark = only(row, chart, FIELDS, papers);
        near((mark as Mark).x, { extent: at(1064), computed: false }, "x");
      }
  });

  it("gives the whole snapshot that the view has for the paper, otherwise that of the row", function () {
    const row = rowWith({}, fromYear(2001));
    const own = { ...row.snapshot };
    // Nothing of the row fills what Zotero leaves open.
    const live = {
      title: "Corrected title",
      firstAuthor: null,
      year: null,
      doi: "10.1000/corrected",
    };
    const papers = [knownPaper(B, 2015), { paper: A, snapshot: live }];
    assert.deepEqual(snapshotOf(row, papers), { ...live });
    assert.deepEqual(snapshotOf(row, [{ paper: A, snapshot: null }]), own);
    assert.deepEqual(snapshotOf(row, [knownPaper(B, 2015)]), own);
    assert.deepEqual(snapshotOf(row, []), own);
    assert.deepEqual(row.snapshot, own);
  });

  for (const [name, names, groups, indexes] of GROUPS)
    it("sorts the groups: " + name, function () {
      const rows = rowsOf(names);
      const view = chartOf(rows, BY_MEDIUM, FIELDS, []);
      assert.deepEqual(view.groups, groups);
      assert.deepEqual(
        rows.map((row) => markOf(view, row).group),
        indexes,
      );
    });

  it("compares the names of groups as '<' does, where a locale would take another third", function () {
    // By a locale: CW, gain-switched, mode-locked, and Q-switched among the others.
    const mode = "operation-mode";
    const rows = rowsOf(
      ["mode-locked", "gain-switched", "Q-switched", "CW"],
      mode,
    );
    const view = chartOf(rows, { ...BY_MEDIUM, group: mode }, FIELDS, []);
    assert.deepEqual(view.groups, [
      valueGroup("CW"),
      valueGroup("Q-switched"),
      valueGroup("gain-switched"),
      other,
    ]);
    assert.deepEqual(
      rows.map((row) => markOf(view, row).group),
      [3, 2, 1, 0],
    );
  });

  it("has no groups without a group field", function () {
    const view = chartOf(
      rowsOf([nd, yb, null]),
      { ...BY_MEDIUM, group: null },
      FIELDS,
      [],
    );
    assert.deepEqual(view.groups, []);
    assert.deepEqual(
      view.marks.map(({ group }) => group),
      [null, null, null],
    );
  });

  it("counts the drawn marks alone for the groups", function () {
    const gone = [er, er, er, null].map((name) =>
      rowWith(name === null ? {} : { [medium]: words(name) }),
    );
    const rows = [...gone, ...rowsOf([nd, tm, tm])];
    const view = chartOf(rows, BY_MEDIUM, FIELDS, []);
    assert.lengthOf(view.notDrawn, 4);
    assert.deepEqual(view.groups, [valueGroup(tm), valueGroup(nd)]);
  });

  it("takes 'not reported' as no group, and a choice that is called other as a value", function () {
    const mode = "operation-mode";
    const rows = [
      ...rowsOf(
        ["other", "other", "other", "CW", "CW", "mode-locked", "mode-locked"],
        mode,
      ),
      ...rowsOf(["Q-switched"], mode),
      rowWith({ [power]: num("1", "W"), [mode]: notReported }),
    ];
    const view = chartOf(rows, { ...BY_MEDIUM, group: mode }, FIELDS, []);
    assert.deepEqual(view.groups, [
      valueGroup("other"),
      valueGroup("CW"),
      valueGroup("mode-locked"),
      other,
      unspecified,
    ]);
    assert.deepEqual(
      rows.map((row) => markOf(view, row).group),
      [0, 0, 0, 1, 1, 2, 2, 3, 4],
    );
  });

  for (const [name, fields, expected] of FIRST_CHARTS)
    it("shows first " + name, function () {
      assert.deepEqual(firstChart(datasetOf(fields), FIELDS), expected);
    });

  it("shows the output power first in W also when its usual unit is another one", function () {
    const fields = {
      ...FIELDS,
      [power]: {
        ...FIELDS[power],
        type: {
          kind: "number" as const,
          quantity: "power" as const,
          unit: "mW",
          labels: [],
        },
      },
    };
    assert.deepEqual(
      firstChart(datasetOf([power]), fields),
      chartWith(power, "W", { scale: "log" }),
    );
  });

  it("puts a number where its scale has it", function () {
    for (const [value, low, high, scale, expected] of [
      [0, 0, 10, "linear", 0],
      [10, 0, 10, "linear", 1],
      [2.5, 0, 10, "linear", 0.25],
      [0, -5, 5, "linear", 0.5],
      [2008, 2000, 2010, "linear", 0.8],
      [1, 1, 100, "log", 0],
      [100, 1, 100, "log", 1],
      [10, 1, 100, "log", 0.5],
      [0.01, 0.001, 10, "log", 0.25],
      [1, 1e-100, 1e100, "log", 0.5],
      [1e3, 1e-109, 1e115, "log", 0.5],
      [0, -1e100, 1e100, "linear", 0.5],
      [5e114, -1e115, 1e115, "linear", 0.75],
    ] as const)
      assert.closeTo(
        onAxis(value, { low, high, scale }),
        expected,
        1e-12,
        `${value} from ${low} to ${high}, ${scale}`,
      );
  });

  it("gives equal differences or equal ratios equal distances", function () {
    const log = { low: 0.01, high: 1e4, scale: "log" as const };
    const linear = { low: -20, high: 180, scale: "linear" as const };
    for (const start of [0.02, 0.3, 1, 7, 90, 900])
      assert.closeTo(
        onAxis(start * 10, log) - onAxis(start, log),
        1 / 6,
        1e-12,
        `ten times ${start}`,
      );
    for (const start of [-20, 0, 3, 160])
      assert.closeTo(
        onAxis(start + 20, linear) - onAxis(start, linear),
        0.1,
        1e-12,
        `20 more than ${start}`,
      );
  });

  for (const [name, extents, scales] of AXES)
    it("makes an axis with room at both sides: " + name, function () {
      for (const scale of scales)
        for (const room of [0, ...ROOMS])
          checkAxis(extents, scale, scale, false, room);
    });

  it("leaves the share that is asked for free at each side of a linear axis, by no step too many, wherever the numbers lie between two steps", function () {
    for (const [name, extents] of [
      ["'<' at the lowest number", [below(5.5), at(14.6)]],
      ["negative ones just inside a step", [at(-0.9545), at(-0.0445)]],
      ["a range just inside", [between(-0.9545, -0.0445)]],
      ["years", [at(2010), at(2030)]],
    ] as [string, Extent[]][])
      for (const room of ROOMS)
        checkAxis(extents, "linear", name, name === "years", room);
    for (const size of [1, 1e-6])
      for (const from of [-12, -0.96, 0, 0.001, 3, 100, 2000])
        for (const width of [0, 0.3, 1, 2.6, 7, 19])
          for (let part = 0; part < 20; part++) {
            const least = (from + (part / 20) * (width || 1)) * size;
            const extents = [at(least + width * size), at(least)];
            const label = `${least} and ${width * size} more`;
            for (const room of ROOMS)
              checkAxis(extents, "linear", label, false, room);
          }
    for (const from of [1, 2, 30, 1990, 1994, 2008, 9000])
      for (const width of [0, 1, 2, 3, 9, 12, 40, 900])
        for (const room of ROOMS)
          checkAxis(
            [at(from), at(from + width)],
            "linear",
            `${from} and ${width} years more`,
            true,
            room,
          );
  });

  it("leaves one year free at each side of years that are all the same", function () {
    for (const year of [1, 2008, 9999])
      for (const extents of [[at(year)], [at(year), at(year)]])
        for (const room of [0, ...ROOMS]) {
          const { low, high } = checkAxis(extents, "linear", "", true, room);
          assert.deepEqual([low, high], [year - 1, year + 1]);
        }
  });

  for (const [name, extents, begins, whole] of BEGINS)
    it("begins a linear axis where the design says: " + name, function () {
      const { low, high, ticks } = checkAxis(extents, "linear", name, whole);
      const about = `${low} to ${high}, ticks ${ticks.join(", ")}`;
      if (typeof begins === "object") {
        near([low, high], begins, about);
        return;
      }
      near(low, begins === "zero" ? 0 : -0.05 * high, about);
      assert.equal(ticks[0], 0, about);
    });

  for (const [name, extents, ends] of DECADES)
    it(
      "leaves a tenth of the decades, at least half a one, free at each side: " +
        name,
      function () {
        const { low, high } = checkAxis(extents, "log", name);
        for (const [n, end] of [low, high].entries())
          assert.closeTo(Math.log10(end), ends[n], 1e-9, `${low} to ${high}`);
      },
    );

  it("leaves no more free than that, wherever the numbers lie in their decades", function () {
    for (const tens of [-30, -3, 0, 4])
      for (const first of [1, 1.5, 3, 3.16, 3.17, 5, 9.9])
        for (const decades of [0, 0.3, 1, 2.6, 4.9, 5, 5.1, 9.7, 31]) {
          const least = Number(`${first}e${tens}`);
          const most = least * 10 ** decades;
          checkAxis([at(most), at(least)], "log", `${least} to ${most}`);
        }
  });

  for (const [name, years] of YEARS)
    it("writes two or more whole years at an axis: " + name, function () {
      checkAxis(
        years.map((year) => at(year)),
        "linear",
        name,
        true,
      );
    });

  it("keeps ratios on the axis that it makes for ten powers of ten", function () {
    const axis = checkAxis([at(1e-6), at(1e4)], "log", "ten powers");
    const tenth = onAxis(1e-5, axis) - onAxis(1e-6, axis);
    assert.isAbove(tenth, 0);
    for (let tens = -5; tens < 4; tens++)
      assert.closeTo(
        onAxis(Number(`1e${tens + 1}`), axis) -
          onAxis(Number(`1e${tens}`), axis),
        tenth,
        1e-12,
        "from 1e" + tens,
      );
  });

  it("follows a correction, a check, a removal, a later submission and a take-out in the store", async function () {
    const { store, dataset } = await prepared(await environment());
    const answer = await submit(
      store,
      submission([point(), point("38", "Second")]),
    );
    const [first, second] = answer.readings;
    const look = async () =>
      said((await shown(store, dataset, DATASET.chart)).view);
    const unchecked = "not-checked" as const;
    const markOfSecond = {
      ...{ object: second.object, entry: second.entry },
      ...{ state: unchecked, y: 38 },
    };
    const begun = [
      markOfSecond,
      { object: first.object, entry: first.entry, state: unchecked, y: 102 },
    ];
    assert.deepEqual(await look(), begun);

    // What waits is neither drawn nor counted as not drawn.
    const later = await submit(
      store,
      submission([point("41", "Later")], "later"),
      now(),
      "Codex",
    );
    assert.isTrue(later.waits);
    assert.deepEqual(await look(), begun);

    const entryOf = (view: { rows: Row[] }, object: ObjectId) =>
      view.rows.find((row) => row.object === object)!.entry;
    const corrected = await save(store, first.object, point("16"));
    assert.notEqual(entryOf(corrected, first.object), first.entry);
    const markOfFirst = {
      ...{ object: first.object, entry: entryOf(corrected, first.object) },
      ...{ state: unchecked, y: 16 },
    };
    assert.deepEqual(await look(), [markOfFirst, markOfSecond]);

    const { state } = await store.paper(A);
    const checked = await store.check({
      ...{ paper: A, state, object: first.object },
    });
    assert.equal(checked.kind, "saved");
    const markOfChecked = {
      ...markOfFirst,
      entry: entryOf(checked.view, first.object),
      state: "checked" as const,
    };
    assert.deepEqual(await look(), [markOfChecked, markOfSecond]);

    await save(store, second.object, "removed");
    assert.deepEqual(await look(), [markOfChecked]);

    // The user takes the waiting one as a point of its own; 41 mW is not on the page.
    const [reading] = later.readings;
    const taken = await save(store, reading.object, point("41", "Later"));
    const markOfTaken = {
      ...{ object: reading.object, entry: entryOf(taken, reading.object) },
      ...{ state: "doubtful" as const, y: 41 },
    };
    assert.deepEqual(await look(), [markOfChecked, markOfTaken]);

    await store.setMembers(dataset, [
      { of: first.object, body: { state: "out" } },
    ]);
    assert.deepEqual(await look(), [markOfTaken]);
  });

  it("leaves a contradiction out of both until the user settles it", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [original] = (await savePoint(store)).rows;
    await savePoint(store, point("20", "Stays", power, null));
    const last = (await acts(env)).at(-1)!.number;
    await close(store);
    const [one, two] = ["43", "51"].map((number) =>
      resultEntry(
        {
          ...{ paper: A, snapshot: SNAPSHOT, checked: true },
          ...{ doubts: [], readings: [] },
          point: point(number, "Head", power, null),
        },
        original.object,
        [original.entry],
      ),
    );
    await append(env, { number: last + 1, entries: [one] });
    await append(env, { number: last + 2, entries: [two] });
    const reopened = await open(env);
    assert.deepEqual((await reopened.rows(dataset)).conflicts, [
      original.object,
    ]);
    const before = (await shown(reopened, dataset, DATASET.chart)).view;
    assert.deepEqual(
      said(before).map(({ y }) => y),
      [20],
    );
    assert.deepEqual(before.notDrawn, []);

    const { state } = await reopened.paper(A);
    const settled = await reopened.saveResult({
      ...{ paper: A, state, snapshot: SNAPSHOT },
      ...{ object: original.object, chosen: one.id },
      point: point("43", "Head", power, null),
    });
    assert.equal(settled.kind, "saved");
    const after = (await shown(reopened, dataset, DATASET.chart)).view;
    assert.deepEqual(
      said(after).map(({ y }) => y),
      [20, 43],
    );
    assert.equal(after.marks[1].object, original.object);
  });

  it("carries the doubt of a source to a computed value until it is corrected and checked", async function () {
    const { store, dataset } = await prepared(await environment());
    await askFor(store, dataset, [power, "repetition-rate"]);
    const chart = chartWith(energy, "nJ");
    const draft = point();
    const { place } = draft.values[power];
    // 102 mW stands on the page, 2 MHz does not.
    draft.values[rate] = { value: num("2", "MHz"), place };
    const { readings } = await submit(store, submission([draft]));
    const [{ object }] = readings;
    const look = async () => {
      const { view, rows } = await shown(store, dataset, chart);
      const fields = await store.fields();
      const { reported, computed } = valueOf(rows[0], energy, fields);
      return {
        power: valueOf(rows[0], power, fields).reported?.state,
        reported: reported?.state ?? null,
        computed: computed?.state,
        differs: computed?.differs,
        mark: said(view)[0].state,
        y: said(view)[0].y,
        drawnComputed: view.marks[0].y.computed,
      };
    };
    assert.deepEqual(readings[0].doubts, [doubtAt(rate)]);
    assert.deepEqual(await look(), {
      power: "not-checked",
      reported: null,
      computed: "doubtful",
      differs: false,
      mark: "doubtful",
      y: 51,
      drawnComputed: true,
    });

    const corrected: OperatingPoint = {
      ...draft,
      values: { ...draft.values, [rate]: { value: num("3", "MHz"), place } },
    };
    await save(store, object, corrected);
    assert.deepEqual(await look(), {
      power: "not-checked",
      reported: null,
      computed: "not-checked",
      differs: false,
      mark: "not-checked",
      y: 34,
      drawnComputed: true,
    });

    const { state } = await store.paper(A);
    const { kind, view } = await store.check({ paper: A, state, object });
    assert.equal(kind, "saved");
    assert.deepEqual(await look(), {
      power: "checked",
      reported: null,
      computed: "checked",
      differs: false,
      mark: "checked",
      y: 34,
      drawnComputed: true,
    });

    const standing = view.rows[0].point;
    await save(store, object, {
      ...standing,
      values: {
        ...standing.values,
        [energy]: { value: num("90", "nJ"), place: null },
      },
    });
    assert.deepEqual(await look(), {
      power: "checked",
      reported: "checked",
      computed: "checked",
      differs: true,
      mark: "checked",
      y: 90,
      drawnComputed: false,
    });
  });

  it("refuses a submission with a number that does not count, and writes nothing", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const port = store.readings("Claude");
    const before = await logText(env);
    // More than 1e100 W, less than 1e-100 W, read as zero, and two ends that are read as one.
    for (const value of [
      num("1.1e103", "mW"),
      num("9e-98", "mW"),
      num("1e-400", "mW"),
      num("1.00000000000000001", "mW", "=", "1.00000000000000002"),
    ]) {
      const outside = point("38", "Outside");
      outside.values[power].value = value;
      assert.deepEqual(
        await port.submit(
          { ...submission([point(), outside]), dataset },
          now(),
        ),
        {
          kind: "refused",
          faults: [{ point: 1, field: power, reason: "bad-number" }],
        },
        show(value),
      );
      assert.equal(await logText(env), before, show(value));
    }
    await submit(store, submission([point(), point("9e102", "Within")]));
    assert.lengthOf((await store.paper(A)).rows, 2);
  });

  it("counts a result of a paper without a year, and one without the value", async function () {
    const { store, dataset } = await prepared(await environment());
    await askFor(store, dataset, [power, "absorbed-pump-power"]);
    const [drawn, without] = (
      await submit(
        store,
        submission([point(), point("210", "Pump", "absorbed-pump-power")]),
      )
    ).readings;
    const undated = now();
    undated.snapshot.year = null;
    const [ofB] = (
      await submit(store, submission([point()], "first", B), undated)
    ).readings;
    const { view } = await shown(store, dataset, DATASET.chart);
    assert.deepEqual(
      view.marks.map(({ object, paper }) => [object, paper]),
      [[drawn.object, A]],
    );
    assert.sameDeepMembers(view.notDrawn, [
      { reason: "no-y", object: without.object },
      { reason: "no-year", object: ofB.object },
    ]);
    // Out of the dataset, it is not counted any more either.
    await store.setMembers(dataset, [{ of: B, body: { state: "out" } }]);
    assert.deepEqual(
      (await shown(store, dataset, DATASET.chart)).view.notDrawn,
      [{ reason: "no-y", object: without.object }],
    );
    await store.setMembers(dataset, [{ of: B, body: { state: "in" } }]);
    assert.lengthOf(
      (await shown(store, dataset, DATASET.chart)).view.notDrawn,
      2,
    );
  });
});
