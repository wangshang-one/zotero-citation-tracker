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

/** The number in plain notation, as the contract has it; null: none. */
export function plainNumber(text: string): number | null {
  if (!/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export const convert: Convert = (value: Value, field: FieldBody) => {
  if (value.kind !== "number" || field.type.kind !== "number") return null;
  const { quantity } = field.type;
  const factor =
    value.unit === null
      ? quantity === "plain"
        ? 1
        : null
      : unitFactor(value.unit, quantity);
  const number = plainNumber(value.number);
  if (factor === null || number === null) return null;
  const converted: Converted = { sign: value.sign, value: number * factor };
  if (value.to !== undefined) {
    const end = plainNumber(value.to);
    if (end === null || end < number || value.sign !== "=") return null;
    converted.to = end * factor;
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
  const { low, high, about } = bounds;
  if (!Number.isFinite(low) || Number.isNaN(high)) return null;
  if (low === high) return { sign: about ? "~" : "=", value: low };
  if (high === Infinity)
    return low > 0 && bounds.lowOpen ? { sign: ">", value: low } : null;
  if (low === 0 && bounds.highOpen) return { sign: "<", value: high };
  return { sign: "=", value: low, to: high };
}
const times = (a: Bounds, b: Bounds): Bounds => ({
  low: a.low * b.low,
  high: a.high * b.high,
  lowOpen: a.lowOpen || b.lowOpen,
  highOpen: a.highOpen || b.highOpen,
  about: a.about || b.about,
});
const through = (a: Bounds, b: Bounds): Bounds => ({
  low: a.low / b.high,
  high: a.high / b.low,
  lowOpen: a.lowOpen || b.highOpen,
  highOpen: a.highOpen || b.lowOpen,
  about: a.about || b.about,
});
const exactly = (value: number) => boundsOf({ sign: "=", value });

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
  "absorbed-pump-power",
  "pulse-energy",
  "peak-power",
  "optical-efficiency-incident",
  "optical-efficiency-absorbed",
];

export const compute: Compute = (
  values: Values,
  fields: Record<ObjectId, FieldBody>,
) => {
  const known = (id: ObjectId): Bounds | null => {
    if (!Object.hasOwn(values, id) || !Object.hasOwn(fields, id)) return null;
    const value = convert(values[id].value, fields[id]);
    return value && value.value >= 0 ? boundsOf(value) : null;
  };
  const result: Computed[] = [];
  const add = (
    field: ComputedField,
    from: ObjectId[],
    work: (...parts: Bounds[]) => Bounds,
  ) => {
    const parts = from.map(known).filter((part) => part !== null);
    if (parts.length < from.length) return;
    if (parts.some(({ about }) => about) && !parts.every(single)) return;
    const value = converted(work(...parts));
    if (!value) return;
    const reported = known(field);
    const { low, high } = boundsOf(value);
    result.push({
      field,
      value,
      from,
      differs:
        !!reported && (low > reported.high * 1.1 || high < reported.low * 0.9),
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
      (power, rate, duration) =>
        times(
          through(power, times(rate, duration)),
          exactly(SHAPES[shape.choice]),
        ),
    );
    const peak = result.find(({ field }) => field === "peak-power");
    peak?.from.push("pulse-shape");
  }
  for (const basis of ["incident", "absorbed"] as const)
    add(
      `optical-efficiency-${basis}`,
      ["output-power", `${basis}-pump-power`],
      (output, pump) => times(through(output, pump), exactly(100)),
    );
  return result;
};
