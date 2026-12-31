import { LABEL_LENGTH, type FieldBody, type Value } from "./contract";
import { plainNumber, unitFactor } from "./values";
import type { ReadTyped, ShowValue, Typed, TypedFault } from "./viewContract";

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
const raised = (digits: string) =>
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

export const readTyped: ReadTyped = (text, { type }: FieldBody) => {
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

  const numbers = second ? [first.number, second.number] : [first.number];
  const factor =
    quantity === "plain" ? 1 : unit ? unitFactor(unit, quantity) : null;
  for (const number of numbers) {
    const amount = plainNumber(number);
    if (amount === null || (number.startsWith("-") && quantity !== "plain"))
      return fault("bad-number");
    // In the base unit too it is finite, and zero only if zero was typed.
    const base = amount * (factor ?? 1);
    if (!Number.isFinite(base) || (!base && /^[^e]*[1-9]/.test(number)))
      return fault("bad-number");
  }
  if (second && Number(numbers[0]) >= Number(numbers[1]))
    return fault("bad-number");

  const other = between?.[1];
  if (quantity === "plain") {
    if (unit || other) return fault("other-unit");
  } else {
    if (!unit) return fault("no-unit");
    if (factor === null || (other && other !== unit))
      return fault("other-unit");
  }
  const value: Value = {
    kind: "number",
    sign: sign === "<" || sign === ">" ? sign : /[~≈]/.test(sign) ? "~" : "=",
    number: first.number,
    ...(second && { to: second.number }),
    unit: unit || null,
  };
  return { kind: "value", value };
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
