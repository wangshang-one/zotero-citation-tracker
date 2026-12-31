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
