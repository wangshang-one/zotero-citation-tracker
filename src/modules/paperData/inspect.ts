import {
  LABEL_LENGTH,
  type Doubt,
  type DoubtReason,
  type Fault,
  type FaultReason,
  type FieldBody,
  type Held,
  type Inspect,
  type ObjectId,
  type PdfPages,
  type Value,
  type Values,
} from "./contract";
import {
  isNumber,
  isRange,
  nameOf,
  namesOf,
  numbersIn,
  type NumberAt,
} from "./pageNumbers";
import { boundsOf, convert, plainNumber, unitFactor } from "./values";

/** Why this is not a value of this field; null: it is one. */
export function valueFault(value: Value, field: FieldBody): FaultReason | null {
  const { type } = field;
  if (value.kind === "not-reported") return null;
  if (value.kind === "open")
    return (
      value.answers
        .map((answer) => valueFault(answer.value, field))
        .find((fault) => fault) ?? null
    );
  if (value.kind !== type.kind) return "wrong-type";
  if (value.kind === "text")
    return value.text.length > LABEL_LENGTH ? "too-long" : null;
  if (value.kind === "choice")
    return value.choice.length > LABEL_LENGTH
      ? "too-long"
      : type.kind === "choice" && type.choices.includes(value.choice)
        ? null
        : "unknown-choice";
  if (type.kind !== "number") return "wrong-type";
  if (
    [value.number, value.to, value.unit].some(
      (text) => (text?.length ?? 0) > LABEL_LENGTH,
    )
  )
    return "too-long";
  if (type.quantity === "plain") {
    if (value.unit !== null) return "other-unit";
  } else if (value.unit === null) return "no-unit";
  else if (unitFactor(value.unit, type.quantity) === null) return "other-unit";
  return convert(value, field) ? null : "bad-number";
}

/** The first is never more than the second. */
const NEVER_MORE: [ObjectId, ObjectId][] = [
  ["output-power", "absorbed-pump-power"],
  ["output-power", "incident-pump-power"],
  ["absorbed-pump-power", "incident-pump-power"],
  ["output-power", "launched-pump-power"],
  ["absorbed-pump-power", "launched-pump-power"],
  ["launched-pump-power", "incident-pump-power"],
  ["output-power", "pump-power"],
  ["output-power", "peak-power"],
];

/** Fields whose values cannot be true together; both are named. */
export function contradictions(
  values: Values,
  fields: Record<ObjectId, FieldBody>,
): ObjectId[] {
  const known = (id: ObjectId) => {
    if (!Object.hasOwn(values, id) || !Object.hasOwn(fields, id)) return null;
    const value = convert(values[id].value, fields[id]);
    if (!value) return null;
    const bounds = boundsOf(value);
    const { low, high, about } = bounds;
    return about ? { ...bounds, low: low * 0.9, high: high * 1.1 } : bounds;
  };
  const found = new Set<ObjectId>();
  for (const [less, more] of NEVER_MORE) {
    const [a, b] = [known(less), known(more)];
    if (!a || !b) continue;
    // Ends that touch leave room only when both are meant themselves.
    const touching = a.low >= b.high * (1 - 1e-9);
    if (a.low > b.high * (1 + 1e-9) || (touching && (a.lowOpen || b.highOpen)))
      found.add(less).add(more);
  }
  return [...found];
}

function outsideLimits(value: Value, field: FieldBody): boolean {
  const limits = field.type.kind === "number" ? field.type.limits : undefined;
  const converted = convert(value, field);
  if (!limits || !converted) return false;
  return [converted.value, converted.to ?? converted.value].some(
    (end) => end < limits.low || end > limits.high,
  );
}

type Page = PdfPages["pages"][number];
const hasText = (page: Page): page is NonNullable<Page> =>
  !!page && page.blocks.some(({ text }) => text.trim() !== "");

function numberDoubt(
  id: ObjectId,
  value: Extract<Value, { kind: "number" }>,
  page: NonNullable<Page>,
  fields: Record<ObjectId, FieldBody>,
): DoubtReason | null {
  const { type } = fields[id];
  const converted = convert(value, fields[id]);
  if (type.kind !== "number" || !converted) return null;
  const places: { text: string; table: boolean; at: NumberAt }[] = [];
  for (const { type: block, text } of page.blocks) {
    const table = block === "table";
    const numbers = numbersIn(text, table);
    const is = (at: NumberAt, base: number, given: string) =>
      isNumber(at, base, plainNumber(given)!, type.quantity, table);
    const low = (at: NumberAt) => is(at, converted.value, value.number);
    const high = (at: NumberAt) =>
      converted.to === undefined || is(at, converted.to, value.to!);
    // The columns of a table are lost, so there both ends have to stand somewhere in it.
    if (converted.to === undefined || (table && numbers.some(high)))
      for (const at of numbers.filter(low)) places.push({ text, table, at });
    else if (!table)
      numbers.slice(1).forEach((next, index) => {
        const one = numbers[index];
        if (
          ((low(one) && high(next)) || (high(one) && low(next))) &&
          isRange(text, one, next)
        )
          places.push({ text, table, at: { ...one, end: next.end } });
      });
  }
  if (!places.length) return "not-on-page";
  const names = namesOf(fields, type.quantity);
  const another = places.every(({ text, table, at }) => {
    const name = table ? null : nameOf(text, at, names);
    return !!name && !name.has(id);
  });
  return another ? "other-quantity" : null;
}

export const inspect: Inspect = (points, pages, fields, base) => {
  const read =
    pages.length > 0 &&
    pages.every(
      ({ pages, given }) =>
        pages.length > 0 && pages.every((page, i) => given[i] && hasText(page)),
    );
  if (!points.length) {
    return {
      faults: [],
      doubts: [read ? [] : [{ field: null, reason: "unread-pages" }]],
    };
  }
  const faults: Fault[] = [];
  const doubts = points.map(({ name, values }, point) => {
    const found: Doubt[] = [];
    if (name.length > LABEL_LENGTH)
      faults.push({ point, field: null, reason: "too-long" });
    for (const [id, held] of Object.entries(values)) {
      const refuse = (reason: FaultReason) =>
        faults.push({ point, field: id, reason });
      if (!Object.hasOwn(fields, id)) {
        refuse("unknown-field");
        continue;
      }
      const look = ({ value, place }: Held, which: Pick<Doubt, "answer">) => {
        const doubt = (reason: DoubtReason) =>
          found.push({ field: id, reason, ...which });
        const wrong = valueFault(value, fields[id]);
        if (wrong) refuse(wrong);
        const page = placed(place, value, pages, refuse);
        if (wrong || page === undefined || value.kind === "not-reported")
          return;
        if (place?.source === "figure") doubt("from-figure");
        else if (!hasText(page)) doubt("page-without-text");
        else if (value.kind === "number") {
          const reason = numberDoubt(id, value, page, fields);
          if (reason) doubt(reason);
        }
        if (outsideLimits(value, fields[id])) doubt("outside-limits");
      };
      const { value, place } = held;
      if (value.kind !== "open") {
        look(held, {});
        continue;
      }
      if (place) refuse("bad-answers");
      found.push({ field: id, reason: "to-verify" });
      for (const [answer, one] of value.answers.entries())
        look(one, { answer });
      for (const against of value.against ?? [])
        placed(against, value, pages, refuse);
    }
    for (const field of contradictions(
      base ? { ...base, ...values } : values,
      fields,
    ))
      if (Object.hasOwn(values, field))
        found.push({ field, reason: "contradiction" });
    if (
      !read &&
      Object.values(values).some((held) => held.value.kind === "not-reported")
    )
      found.push({ field: null, reason: "unread-pages" });
    return found;
  });
  return { faults, doubts };
};

/** The page that is named; undefined: none, and why was said if that is a fault. */
function placed(
  place: Held["place"],
  value: Value,
  pages: PdfPages[],
  refuse: (reason: FaultReason) => void,
): Page | undefined {
  if (!place) {
    if (value.kind !== "not-reported") refuse("no-place");
    return undefined;
  }
  if (
    (place.label?.length ?? 0) > LABEL_LENGTH ||
    (place.part?.length ?? 0) > LABEL_LENGTH
  )
    refuse("too-long");
  const pdf = pages.find(
    ({ pdf: { key, md5 } }) => key === place.pdf.key && md5 === place.pdf.md5,
  );
  if (!pdf) refuse("other-pdfs");
  else if (place.page < 0 || place.page >= pdf.pages.length)
    refuse("no-such-page");
  else return pdf.pages[place.page];
  return undefined;
}
