import { LABEL_LENGTH, type FieldBody, type Value } from "./contract";
import { convert, plainNumber, unitFactor } from "./values";
import type {
  ReadTyped,
  ShowComputed,
  ShowValue,
  Typed,
  TypedFault,
} from "./viewContract";

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const POWER = `10(?:\\^(-?\\d+)|(⁻?[${RAISED}]+))`;
/** An amount of decision 5 at the start of a text: a power of ten alone, or digits with one. */
const AMOUNT = new RegExp(
  `^(-?)(?:${POWER}|(\\d+(?:\\.\\d+)?)(?:[eE](-?\\d+)|\\s*[×·xX*]\\s*${POWER})?)`,
);
/** Between the two amounts of a range: the unit of the first one, if it has one. */
const BETWEEN = /^\s*([^\s\d–—-]*?)\s*(?:[–—-]|to)\s*(?=-?\d)/;

const fault = (reason: TypedFault): Typed => ({ kind: "fault", reason });

/** Full-width signs of an input method as plain ones; superscripts stay what they are. */
const plainSigns = (text: string) =>
  text
    .replace(/[\uff01-\uff5e]/g, (sign) =>
      String.fromCharCode(sign.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/g, " ")
    .trim();
const lowered = (raised: string) =>
  raised.replace(/./gu, (sign) =>
    sign === "⁻" ? "-" : String(RAISED.indexOf(sign)),
  );
export const raised = (digits: string) =>
  digits.replace(/./g, (sign) => (sign === "-" ? "⁻" : RAISED[Number(sign)]));

/** The amount at the start in plain notation, and what stands after it. */
function amountOf(text: string): { number: string; rest: string } | null {
  const found = AMOUNT.exec(text);
  if (!found) return null;
  const [all, minus, bare, bareRaised, digits, e, power, powerRaised] = found;
  const exponent =
    bare ?? e ?? power ?? lowered(bareRaised ?? powerRaised ?? "");
  return {
    number: minus + (digits ?? "1") + (exponent && `e${exponent}`),
    rest: text.slice(all.length),
  };
}

export const readTyped: ReadTyped = (text, field: FieldBody) => {
  const { type } = field;
  if (!text.trim()) return { kind: "empty" };
  if (type.kind === "text") {
    const typed = text.trim();
    return typed.length > LABEL_LENGTH
      ? fault("too-long")
      : { kind: "value", value: { kind: "text", text: typed } };
  }
  const typed = plainSigns(text);
  if (type.kind === "choice") {
    const choice = type.choices.find((one) => plainSigns(one) === typed);
    return choice === undefined
      ? fault("unknown-choice")
      : { kind: "value", value: { kind: "choice", choice } };
  }

  const { quantity } = type;
  if (typed.length > LABEL_LENGTH) return fault("too-long");
  if (/\d\s*,\s*\d/.test(typed)) return fault("comma");
  const [, sign, body] = /^([<>~≈=]?)\s*(.*)$/su.exec(typed)!;
  const first = amountOf(body);
  if (!first) return fault("bad-number");
  const between = BETWEEN.exec(first.rest);
  const second = between && amountOf(first.rest.slice(between[0].length));
  if (between && (!second || sign)) return fault("bad-number");
  const unit = (second ?? first).rest.trim();
  // What is no unit at all belongs to the number: `1 2 W`, `1. W`.
  if (unit && !/^[\p{L}%°][^\s\d]*$/u.test(unit)) return fault("bad-number");

  // Check the typed amounts before diagnosing their units.
  const start = plainNumber(first.number);
  if (start === null || (quantity !== "plain" && first.number.startsWith("-")))
    return fault("bad-number");
  if (second) {
    const end = plainNumber(second.number);
    if (end === null || end <= start) return fault("bad-number");
  }

  const other = between?.[1];
  if (quantity === "plain") {
    if (unit || other) return fault("other-unit");
  } else {
    if (!unit) return fault("no-unit");
    if (unitFactor(unit, quantity) === null || (other && other !== unit))
      return fault("other-unit");
  }
  const value: Value = {
    kind: "number",
    sign: sign === "<" || sign === ">" ? sign : /[~≈]/.test(sign) ? "~" : "=",
    number: first.number,
    ...(second && { to: second.number }),
    unit: unit || null,
  };
  return convert(value, field) ? { kind: "value", value } : fault("bad-number");
};

const printed = (number: string) =>
  number.replace(
    /[eE]\+?(-?\d+)$/,
    (_, exponent: string) => `×10${raised(exponent)}`,
  );

export const showValue: ShowValue = (value) => {
  if (value.kind === "choice") return value.choice;
  if (value.kind === "text") return value.text;
  const { sign, number, to, unit } = value;
  return [
    ...(sign === "=" ? [] : [sign]),
    printed(number) + (to === undefined ? "" : `–${printed(to)}`),
    ...(unit === null ? [] : [unit]),
  ].join(" ");
};

export const showComputed: ShowComputed = ({ value }, { type }) => {
  if (type.kind !== "number")
    throw new Error("A computed field must be numeric");
  const { unit, quantity } = type;
  const shift =
    unit === null ? 0 : Math.round(Math.log10(unitFactor(unit, quantity)!));
  const amount = (base: number, direction = 0) => {
    if (base === 0) return "0";
    // Round in the base unit, comparing the actual decimal that will be read
    // back. Dividing by the unit first could lose the side of a bound.
    const [digits, power] = base.toExponential(3).split("e");
    let coefficient = Number(digits.replace(".", ""));
    let exponent = Number(power) - 3;
    if (direction * (Number(`${coefficient}e${exponent}`) - base) < 0) {
      if (Math.abs(coefficient) === 1000 && direction === -Math.sign(base)) {
        coefficient = 9999 * Math.sign(base);
        exponent--;
      } else coefficient += direction;
    }
    const shown = Number(`${coefficient}e${exponent - shift}`);
    return printed(String(shown));
  };
  const { sign, to } = value;
  const first = amount(
    value.value,
    sign === "<" ? 1 : sign === ">" || to !== undefined ? -1 : 0,
  );
  return [
    ...(sign === "=" ? [] : [sign]),
    to === undefined ? first : `${first}–${amount(to, 1)}`,
    ...(unit === null ? [] : [unit]),
  ].join(" ");
};
