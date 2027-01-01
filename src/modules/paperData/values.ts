import {
  type Compute,
  type Computed,
  type ComputedField,
  type Convert,
  type Converted,
  type FieldBody,
  type ObjectId,
  type Quantity,
  type Value,
  type Values,
} from "./contract";
import type { UnitsOf } from "./viewContract";

const PREFIXES: Record<string, number> = {
  "": 1,
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  "\u00b5": 1e-6,
  "\u03bc": 1e-6,
  m: 1e-3,
  k: 1e3,
  M: 1e6,
  G: 1e9,
};
const PREFIXED: Partial<Record<Quantity, string>> = {
  power: "W",
  energy: "J",
  time: "s",
  frequency: "Hz",
  length: "m",
};
const WHOLE: Partial<Record<Quantity, Record<string, number>>> = {
  ratio: { "%": 1 },
  "atomic-ratio": { "at.%": 1 },
  loss: { "dB/m": 1, "dB/cm": 100 },
};

/** How much one `unit` is in the base unit; null: no unit of this quantity. */
export function unitFactor(unit: string, quantity: Quantity): number | null {
  const base = PREFIXED[quantity];
  if (base === undefined) {
    const units = WHOLE[quantity] ?? {};
    return Object.hasOwn(units, unit) ? units[unit] : null;
  }
  if (!unit.endsWith(base)) return null;
  const prefix = unit.slice(0, -base.length);
  if (quantity === "length" && prefix === "c") return 1e-2;
  return Object.hasOwn(PREFIXES, prefix) ? PREFIXES[prefix] : null;
}

export const unitsOf: UnitsOf = (quantity) => {
  const base = PREFIXED[quantity];
  if (base === undefined) return Object.keys(WHOLE[quantity] ?? {});
  return Object.keys(PREFIXES)
    .filter((prefix) => prefix !== "u" && prefix !== "μ")
    .concat(quantity === "length" ? ["c"] : [])
    .map((prefix) => prefix + base)
    .sort((a, b) => unitFactor(a, quantity)! - unitFactor(b, quantity)!);
};

/** A decimal with its trailing zeroes moved into the exponent. */
function decimalOf(text: string) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || match[0] !== text) return null;
  const [, sign, whole, fraction = "", power = "0"] = match;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return { number: 0, coefficient: "0", exponent: 0 };
  const number = Number(text);
  if (!Number.isFinite(number) || number === 0) return null;
  const significant = digits.replace(/0+$/, "");
  return {
    number,
    coefficient: sign + significant,
    exponent:
      Number(power) - fraction.length + digits.length - significant.length,
  };
}

/** The number in plain notation; null also when a nonzero decimal is read as zero. */
export function plainNumber(text: string): number | null {
  return decimalOf(text)?.number ?? null;
}

/** Every supported factor is an integral power of ten. Shift before rounding. */
function inBase(
  amount: NonNullable<ReturnType<typeof decimalOf>>,
  shift: number,
) {
  const { coefficient, exponent } = amount;
  if (coefficient === "0") return 0;
  const digits = coefficient.replace(/^-/, "");
  const power = exponent + shift;
  const order = power + digits.length - 1;
  if (order < -100 || order > 100 || (order === 100 && digits !== "1"))
    return null;
  return Number(`${coefficient}e${power}`);
}

const counts = (number: number) =>
  number === 0 || (Math.abs(number) >= 1e-100 && Math.abs(number) <= 1e100);

export const convert: Convert = (value: Value, field: FieldBody) => {
  if (value.kind !== "number" || field.type.kind !== "number") return null;
  const { quantity } = field.type;
  const factor =
    value.unit === null
      ? quantity === "plain"
        ? 1
        : null
      : unitFactor(value.unit, quantity);
  const number = decimalOf(value.number);
  if (factor === null || !number) return null;
  const shift = Math.round(Math.log10(factor));
  const base = inBase(number, shift);
  if (base === null) return null;
  const converted: Converted = { sign: value.sign, value: base };
  if (value.to !== undefined) {
    const end = decimalOf(value.to);
    if (!end || value.sign !== "=") return null;
    const same =
      end.coefficient === number.coefficient &&
      end.exponent === number.exponent;
    const baseEnd = inBase(end, shift);
    if (
      baseEnd === null ||
      (!same && (end.number <= number.number || baseEnd <= base))
    )
      return null;
    converted.to = baseEnd;
  }
  return converted;
};

/** What a value leaves open: every quantity here is zero or more. */
export interface Bounds {
  low: number;
  high: number;
  /** The end itself is left out: "> 1", "< 1". */
  lowOpen: boolean;
  highOpen: boolean;
  about: boolean;
}
export function boundsOf({ sign, value, to }: Converted): Bounds {
  return {
    low: sign === "<" ? Math.min(0, value) : value,
    high: sign === ">" ? Infinity : (to ?? value),
    lowOpen: sign === ">",
    highOpen: sign === "<",
    about: sign === "~",
  };
}
const single = ({ low, high, lowOpen, highOpen }: Bounds) =>
  low === high && !lowOpen && !highOpen;

/** null: nothing that a sign can say, such as "at least". */
function converted(bounds: Bounds): Converted | null {
  const { low, high } = bounds;
  if (!counts(low) || (high !== Infinity && !counts(high)) || low > high)
    return null;
  // Work producing one number is handled by the caller. Equal ends here
  // would turn a nonempty interval into a point by rounding.
  if (low === high) return null;
  if (high === Infinity)
    return bounds.lowOpen ? { sign: ">", value: low } : null;
  if (low === 0 && bounds.highOpen) return { sign: "<", value: high };
  if (bounds.lowOpen || bounds.highOpen) return null;
  return { sign: "=", value: low, to: high };
}
const times = (a: Bounds, b: Bounds): Bounds => ({
  low: a.low * b.low,
  high: a.high * b.high,
  lowOpen:
    (a.lowOpen || b.lowOpen) &&
    !(a.low === 0 && !a.lowOpen) &&
    !(b.low === 0 && !b.lowOpen),
  highOpen: a.highOpen || b.highOpen,
  about: a.about || b.about,
});
const through = (a: Bounds, b: Bounds): Bounds => ({
  low: a.low / b.high,
  high: a.high / b.low,
  lowOpen: a.lowOpen || (a.low > 0 && (b.highOpen || b.high === Infinity)),
  highOpen: a.highOpen || b.lowOpen,
  about: a.about || b.about,
});
const exactly = (value: number) => boundsOf({ sign: "=", value });

function differs(reported: Converted, computed: Converted): boolean {
  const a = boundsOf(reported);
  const b = boundsOf(computed);
  const outside = (gap: number, end: number) =>
    gap > Math.abs(end) * (0.1 + 1e-9);
  if (a.high < b.low) return outside(b.low - a.high, a.high);
  if (b.high < a.low) return outside(a.low - b.high, a.low);
  return false;
}

/** Peak power times duration (full width at half maximum) over energy. */
const SHAPES: Record<string, number> = {
  gaussian: 2 * Math.sqrt(Math.log(2) / Math.PI),
  sech2: Math.acosh(Math.SQRT2),
};

/** Fields with a meaning that the program computes with; they never change it. */
export const COMPUTED_WITH: ObjectId[] = [
  "output-power",
  "repetition-rate",
  "pulse-duration",
  "pulse-shape",
  "incident-pump-power",
  "launched-pump-power",
  "absorbed-pump-power",
  "pulse-energy",
  "peak-power",
  "optical-efficiency-incident",
  "optical-efficiency-launched",
  "optical-efficiency-absorbed",
];

export const compute: Compute = (
  values: Values,
  fields: Record<ObjectId, FieldBody>,
) => {
  const known = (id: ObjectId): Converted | null => {
    if (!Object.hasOwn(values, id) || !Object.hasOwn(fields, id)) return null;
    return convert(values[id].value, fields[id]);
  };
  const result: Computed[] = [];
  const add = (
    field: ComputedField,
    from: ObjectId[],
    work: (output: Bounds, ...divisors: Bounds[]) => Bounds,
    factor = 1,
    extraSources: ObjectId[] = [],
  ) => {
    const sources = from.map(known);
    if (
      sources.some(
        (source) =>
          !source ||
          source.value < 0 ||
          (source.sign === "<" && source.value === 0),
      )
    )
      return;
    const [output, ...divisors] = sources
      .filter((source) => source !== null)
      .map(boundsOf);
    if (divisors.some(({ high }) => high === 0)) return;
    const precise = [output, ...divisors].every(single);
    const about = [output, ...divisors].some((part) => part.about);
    if (about && !precise) return;
    let value: Converted | null;
    if (output.high === 0) {
      value = { sign: about ? "~" : "=", value: 0 };
    } else {
      const bounds = times(work(output, ...divisors), exactly(factor));
      value = precise
        ? counts(bounds.low)
          ? { sign: about ? "~" : "=", value: bounds.low }
          : null
        : converted(bounds);
    }
    if (!value) return;
    const reported = known(field);
    result.push({
      field,
      value,
      from: [...from, ...extraSources],
      differs: !!reported && differs(reported, value),
    });
  };
  add("pulse-energy", ["output-power", "repetition-rate"], through);
  const shape = Object.hasOwn(values, "pulse-shape")
    ? values["pulse-shape"].value
    : undefined;
  if (shape?.kind === "choice" && Object.hasOwn(SHAPES, shape.choice)) {
    add(
      "peak-power",
      ["output-power", "repetition-rate", "pulse-duration"],
      (power, rate, duration) => through(power, times(rate, duration)),
      SHAPES[shape.choice],
      ["pulse-shape"],
    );
  }
  for (const basis of ["incident", "launched", "absorbed"] as const)
    add(
      `optical-efficiency-${basis}`,
      ["output-power", `${basis}-pump-power`],
      through,
      100,
    );
  return result;
};
