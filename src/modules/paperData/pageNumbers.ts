import type { FieldBody, ObjectId, Quantity } from "./contract";
import { unitFactor } from "./values";

/** Numbers as they stand in the text of a page, with their units. */
export interface NumberAt {
  start: number;
  /** Behind the unit, if there is one. */
  end: number;
  /** "1,064" is read as a decimal and as a thousand. */
  values: number[];
  /** null: none; "": one that no field has, or a compound one such as W/cm². */
  unit: string | null;
}

const SUPERSCRIPTS =
  "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079";
const RAISED = `[\u207a\u207b]?[${SUPERSCRIPTS}]+`;
const SPACE = "[ \u00a0\u2009\u202f]";
const MULTIPLY = "[\u00d7\u2715xX\u00b7\u22c5\u2219*]";
const MINUS = "[-\u2212\u2013]";

const NUMBER = /(?<![\p{L}\p{N}]|\d[.,])(?:\d+(?:[.,]\d+)*|\.\d+)/gu;
const POWER_OF_TEN = new RegExp(
  `^\\s*${MULTIPLY}\\s*10(?:\\s*(${RAISED})|\\s*\\^\\s*\\{?((?:${MINUS}|\\+)?\\d+)\\}?|\\s?(${MINUS}\\s?\\d+))`,
  "u",
);
const EXPONENT = /^[eE]([+-]?\d+)(?![\p{L}\p{N}])/u;
const RAISED_AFTER = new RegExp(
  `^(?:${SPACE}?[\u207a\u207b])?${RAISED}|^${RAISED}`,
  "u",
);
const UNIT =
  /^(?:\s{0,2}|[-\u2010\u2011])(at\.?\s?%|%|dB\s?\/\s?c?m|dB\s?c?m\u207b\u00b9|[fpnu\u00b5\u03bcmkMG]?(?:W|J|s|Hz)|[fpnu\u00b5\u03bcmkMGc]?m)(?!\p{L}|\d)/u;
/** What makes of a unit another one: "mW/cm\u00b2", "W cm\u207b\u00b2", "cm\u00b2". */
const GOES_ON = new RegExp(
  `^(?:[\u207a\u207b${SUPERSCRIPTS}]|\\s?/\\s?\\p{L}|\\s?[\u00b7\u22c5]?\\s?\\p{L}{1,2}\u207b)`,
  "u",
);
const JOINS =
  /^\s*(?:[-\u2013\u2014\u2212~\u2026,;/&\u00b1]|\.{2,3}|\+\/-|(?:,\s*)?(?:to|and|or|bis|und|oder))\s*$/i;

function fromRaised(text: string): number {
  const digits = [...text]
    .map((character) => SUPERSCRIPTS.indexOf(character))
    .filter((digit) => digit >= 0)
    .join("");
  return Number(digits) * (text.includes("\u207b") ? -1 : 1);
}
const fromFlat = (text: string) =>
  Number(text.replace(/\s/g, "").replace(/^[\u2212\u2013]/, "-"));

function readings(digits: string): number[] {
  if (/^\d+$|^\d*\.\d+$/.test(digits)) return [Number(digits)];
  if (/^\d+,\d+$/.test(digits)) {
    const decimal = Number(digits.replace(",", "."));
    return /^[1-9]\d{0,2},\d{3}$/.test(digits)
      ? [decimal, Number(digits.replace(",", ""))]
      : [decimal];
  }
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(digits))
    return [Number(digits.replaceAll(",", ""))];
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(digits))
    return [Number(digits.replaceAll(".", "").replace(",", "."))];
  return [];
}

export function numbersIn(text: string, table: boolean): NumberAt[] {
  const found: (NumberAt & { digits: string; bare: number })[] = [];
  let from = 0;
  for (const match of text.matchAll(NUMBER)) {
    const start = match.index;
    if (start < from) continue;
    const digits = match[0];
    let end = start + digits.length;
    const bare = end;
    let values = readings(digits);
    let rest = text.slice(end, end + 40);
    const power = POWER_OF_TEN.exec(rest);
    const exponent = EXPONENT.exec(rest);
    const raised = RAISED_AFTER.exec(rest);
    let taken = 0;
    if (power) {
      const by = power[1]
        ? fromRaised(power[1])
        : fromFlat(power[2] ?? power[3]);
      values = values.map((value) => Number(`${value}e${by}`));
      taken = power[0].length;
    } else if (exponent) {
      values = values.map((value) => Number(`${value}e${exponent[1]}`));
      taken = exponent[0].length;
    } else if (raised) {
      // "10⁶" is a million; behind another number it points to a note or a source.
      if (digits === "10") values = [Number(`1e${fromRaised(raised[0])}`)];
      taken = raised[0].length;
    }
    end += taken;
    rest = text.slice(end, end + 40);
    if (
      new RegExp(`(?:^|[\\s(])${MINUS}$`, "u").test(
        text.slice(Math.max(0, start - 2), start),
      )
    )
      values = values.map((value) => -value);
    let unit: string | null = null;
    const named = UNIT.exec(rest);
    if (named) {
      const after = rest.slice(named[0].length);
      end += named[0].length;
      unit = GOES_ON.test(after)
        ? ""
        : named[1]
            .replace(/\s/g, "")
            .replace(/^at%$/, "at.%")
            .replace(/^dB(c?m)\u207b\u00b9$/, "dB/$1");
    }
    found.push({ start, end, values, unit, digits, bare });
    from = end;
  }
  // Two columns look like "1 064": in a table each number stands for itself.
  if (table) return found;
  const result: NumberAt[] = [];
  for (let index = 0; index < found.length; index++) {
    // "1 064 nm" is one number.
    let last = index;
    if (/^[1-9]\d{0,2}$/.test(found[index].digits))
      while (
        found[last].bare === found[last].end &&
        last + 1 < found.length &&
        new RegExp(`^${SPACE}$`, "u").test(
          text.slice(found[last].end, found[last + 1].start),
        ) &&
        /^\d{3}(?:[.,]\d+)?$/.test(found[last + 1].digits)
      )
        last++;
    if (last > index) {
      const digits = found
        .slice(index, last + 1)
        .map((piece) => piece.digits)
        .join("");
      // The last piece carries what stands behind the number: a power of ten, the unit.
      const piece = found[last];
      const plain = readings(piece.digits)[0];
      const scale = plain ? piece.values[0] / plain : 1;
      result.push({
        start: found[index].start,
        end: piece.end,
        values: [Number(digits.replace(",", ".")) * scale],
        unit: piece.unit,
      });
      index = last;
    } else result.push(found[index]);
  }
  // "100 to 200 mW", "86 and 35 mW": the unit is that of the last one.
  for (let index = result.length - 2; index >= 0; index--) {
    const [number, next] = [result[index], result[index + 1]];
    if (
      number.unit === null &&
      next.unit !== null &&
      JOINS.test(text.slice(number.end, next.start))
    )
      number.unit = next.unit;
  }
  return result;
}

const RANGE =
  /^\s*(?:[-\u2010\u2011\u2013\u2014\u2212~\u2026]|\.{2,3}|(?:up\s+|down\s+)?to|bis)\s*$/i;
/** Whether the text gives two numbers that follow each other as one range. */
export const isRange = (text: string, one: NumberAt, next: NumberAt) => {
  const between = text.slice(one.end, next.start);
  return (
    RANGE.test(between) ||
    (/^\s*(?:and|und)\s*$/i.test(between) &&
      /\b(?:between|zwischen)\s*$/i.test(text.slice(0, one.start)))
  );
};

const near = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** Whether this is the number, `value` being in the base unit and `given` as printed. */
export function isNumber(
  at: NumberAt,
  value: number,
  given: number,
  quantity: Quantity,
  table: boolean,
): boolean {
  if (at.unit === null)
    return (
      (table || quantity === "plain") &&
      at.values.some((found) => near(found, given))
    );
  const factor = unitFactor(at.unit, quantity);
  return (
    factor !== null && at.values.some((found) => near(found * factor, value))
  );
}

/** Which fields a name in a text stands for. */
export type Names = Map<string, Set<ObjectId>>;
const plainName = (name: string) =>
  name.toLowerCase().replace(/[\s\u00ad\u2010\u2011-]/g, " ");

/** The names of all fields of one quantity. */
export function namesOf(
  fields: Record<ObjectId, FieldBody>,
  quantity: Quantity,
): Names {
  const names: Names = new Map();
  for (const [id, { type }] of Object.entries(fields)) {
    if (type.kind !== "number" || type.quantity !== quantity) continue;
    for (const label of type.labels) {
      const name = plainName(label);
      if (name.trim())
        names.set(name, (names.get(name) ?? new Set<ObjectId>()).add(id));
    }
  }
  return names;
}

interface NameAt {
  start: number;
  end: number;
  fields: Set<ObjectId>;
}
function namesIn(text: string, names: Names): NameAt[] {
  const low = plainName(text);
  const letter = /\p{L}/u;
  const all: NameAt[] = [];
  for (const [name, fields] of names)
    for (
      let start = low.indexOf(name);
      start >= 0;
      start = low.indexOf(name, start + 1)
    ) {
      let end = start + name.length;
      if (low[end] === "s") end++;
      if (letter.test(low[start - 1] ?? "") || letter.test(low[end] ?? ""))
        continue;
      all.push({ start, end, fields });
    }
  // "absorbed pump power" is not also "pump power".
  const longest = all
    .filter(
      (one) =>
        !all.some(
          (other) =>
            other !== one &&
            other.start <= one.start &&
            other.end >= one.end &&
            other.end - other.start > one.end - one.start,
        ),
    )
    .sort((a, b) => a.start - b.start);
  // "threshold pump power" is one name that both fields can mean.
  const joined: NameAt[] = [];
  for (const name of longest) {
    const last = joined.at(-1);
    if (last && !low.slice(last.end, name.start).trim())
      joined[joined.length - 1] = {
        start: last.start,
        end: Math.max(last.end, name.end),
        fields: new Set([...last.fields, ...name.fields]),
      };
    else joined.push(name);
  }
  return joined;
}

const SENTENCE_ENDS = /[.;!?]\s+(?=[\p{Lu}(])|\n/gu;
const DIRECTLY =
  /^\s*(?:of\s+)?(?:(?:the|average|mean|maximum|maximal|max\.?|minimum|total|overall|peak|optical.to.optical|cw|continuous.wave|single.mode|multimode)\s+)*$/i;

/** The fields that the name of this number stands for; null: it has none. */
export function nameOf(
  text: string,
  at: NumberAt,
  names: Names,
): Set<ObjectId> | null {
  let from = 0;
  let to = text.length;
  for (const end of text.matchAll(SENTENCE_ENDS)) {
    const behind = end.index + end[0].length;
    if (behind <= at.start) from = behind;
    else if (end.index >= at.end) {
      to = end.index;
      break;
    }
  }
  const around = namesIn(text.slice(from, to), names).map((name) => ({
    ...name,
    start: name.start + from,
    end: name.end + from,
  }));
  const before = around.filter(({ end }) => end <= at.start).at(-1);
  const after = around.find(({ start }) => start >= at.end);
  const name =
    after && DIRECTLY.test(text.slice(at.end, after.start))
      ? after
      : (before ?? after);
  return name?.fields ?? null;
}
