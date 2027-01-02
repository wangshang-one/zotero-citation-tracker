import {
  LABEL_LENGTH,
  type OpenAnswer,
  type Source,
  type PdfFile,
  type Place,
  type Submission,
  type Value,
} from "./contract";
import type { ToolFault } from "./serviceContract";
import { sameFile, isPdfFile, isSource, isValueWith, plain } from "./shapes";

/** Of a page with its number from 1; null: it has none, or there is no such page. */
export type LabelOf = (pdf: PdfFile, page: number) => string | null;
export type ReadInput = {
  dataset: string;
  guide: string;
  /** What the places name, each file once. */
  cited: PdfFile[];
  sources: Source[];
  /** The name of the paper as the client gave it. */
  paper: string;
  submission(dataset: string, paper: string, label: LabelOf): Submission;
};

type SentPlace = Omit<Place, "label">;
type OpenWith<P> = {
  kind: "open";
  answers: { value: OpenAnswer["value"]; place: P }[];
  against?: P[];
};
type Sent = {
  field: string;
  value: Exclude<Value, { kind: "open" }> | OpenWith<SentPlace> | undefined;
  place: SentPlace | null;
};

const WHY = ["highest-power", "shortest-pulse", "both", "other"];
const SOURCE = ["text", "table", "caption", "figure"];

/** The arguments of `submit_readings`, or each place in them that has a wrong form. */
export function readSubmitInput(
  input: unknown,
): { read: ReadInput } | { faults: ToolFault[] } {
  const faults: ToolFault[] = [];
  const cited: PdfFile[] = [];
  type Where = {
    addition?: number;
    point: number | null;
    field: string | null;
    at: string;
  };
  const wrong = ({ at: _at, ...where }: Where, at: string) =>
    faults.push({ ...where, reason: "bad-form", at });

  /** The properties of an object that has these and no other ones. */
  function parts(
    value: unknown,
    where: Where,
    forms: Record<string, (part: unknown) => boolean>,
  ): Record<string, unknown> {
    const at = (key: string) => [where.at, key].filter(Boolean).join(".");
    if (!plain(value)) {
      wrong(where, where.at || "arguments");
      return {};
    }
    for (const key of Object.keys(value))
      if (!Object.hasOwn(forms, key))
        wrong(where, at(key.slice(0, LABEL_LENGTH)));
    const found: Record<string, unknown> = {};
    for (const [key, form] of Object.entries(forms))
      if (form(Object.hasOwn(value, key) ? value[key] : undefined))
        found[key] = Object.hasOwn(value, key) ? value[key] : undefined;
      else wrong(where, at(key));
    return found;
  }

  const top: Where = { point: null, field: null, at: "" };
  const {
    paper,
    run,
    guide,
    dataset,
    sources,
    seen,
    additions = [],
    points = [],
    noLaserResult,
  } = parts(input, top, {
    paper: isText,
    run: isText,
    guide: isText,
    dataset: isText,
    sources: (value) => Array.isArray(value) && value.every(isSource),
    seen: (value) => Array.isArray(value) && value.every(isPdfFile),
    additions: (value) => value === undefined || Array.isArray(value),
    points: Array.isArray,
    noLaserResult: (value) => value === undefined || value === true,
  });
  if (
    !faults.length &&
    (points as unknown[]).length + (additions as unknown[]).length > 0 ===
      !!noLaserResult
  )
    wrong(top, "noLaserResult");

  /** A place as it was sent, with its page from 1. */
  function placeOf(sent: unknown, where: Where): SentPlace {
    const { pdf, page, source, part } = parts(sent, where, {
      pdf: isPdfFile,
      page: (one) => Number.isSafeInteger(one) && Number(one) > 0,
      source: (one) => SOURCE.includes(one as string),
      part: (one) => one === undefined || isText(one),
    });
    const file = pdf as PdfFile;
    if (pdf && !cited.some((other) => sameFile(other, file))) cited.push(file);
    return {
      pdf: file,
      page: Number(page),
      source: source as Place["source"],
      ...(part === undefined ? {} : { part: part as string }),
    };
  }
  function answers(values: unknown, location: Where): Sent[] {
    return Object.entries((values ?? {}) as object).map(([field, sent]) => {
      const where = { ...location, field, at: `${location.at}.values` };
      const { value, place } = parts(sent, where, {
        value: (one) => isSentValue(signed(one)),
        place: (one) => one === null || plain(one),
      });
      const at = (path: string) => ({ ...where, at: `${where.at}.${path}` });
      const given = signed(value) as Value | undefined;
      return {
        field,
        value:
          given?.kind === "open"
            ? withPlaces(given, (one, path) =>
                placeOf(one, at(`value.${path}`)),
              )
            : given,
        place: place ? placeOf(place, at("place")) : null,
      };
    });
  }
  const read = (points as unknown[]).map((given, point) => {
    const where = { point, field: null, at: "points[" + point + "]" };
    const { name, why, values } = parts(given, where, {
      name: isText,
      why: (value) => WHY.includes(value as string),
      values: plain,
    });
    return { name, why, held: answers(values, where) };
  });
  const added = (additions as unknown[]).map((given, addition) => {
    const where = {
      point: null,
      addition,
      field: null,
      at: "additions[" + addition + "]",
    };
    const { result, values } = parts(given, where, {
      result: isText,
      values: plain,
    });
    return { result, held: answers(values, where) };
  });
  if (faults.length) return { faults };

  return {
    read: {
      dataset: dataset as string,
      paper: paper as string,
      guide: guide as string,
      cited,
      sources: sources as Source[],
      submission: (dataset, path, label) => {
        const stored = (place: SentPlace): Place => ({
          ...place,
          page: place.page - 1,
          label: label(place.pdf, place.page),
        });
        const valuesOf = (held: Sent[]) =>
          Object.fromEntries(
            held.map(({ field, value, place }) => [
              field,
              {
                value:
                  value?.kind === "open" ? withPlaces(value, stored) : value,
                place: place && stored(place),
              },
            ]),
          );
        return {
          dataset,
          paper: path,
          sources,
          seen,
          run,
          guide,
          points: read.map(({ name, why, held }) => ({
            name,
            why,
            values: valuesOf(held),
          })),
          additions: added.map(({ result, held }) => ({
            result,
            values: valuesOf(held),
          })),
        } as Submission;
      },
    },
  };
}

const isText = (value: unknown) => typeof value === "string";

/** A number without a sign is meant as it stands. */
const signed = (value: unknown): unknown =>
  !plain(value)
    ? value
    : value.kind === "number"
      ? { sign: "=", ...value }
      : value.kind === "open" && Array.isArray(value.answers)
        ? {
            ...value,
            answers: value.answers.map((one) =>
              plain(one) ? { ...one, value: signed(one.value) } : one,
            ),
          }
        : value;
/** The places in it are read one by one. */
const isSentValue = isValueWith(plain);

/** An open value with other places. */
const withPlaces = <From, To>(
  { answers, against, ...value }: OpenWith<From>,
  to: (place: From, path: string) => To,
): OpenWith<To> => ({
  ...value,
  answers: answers.map((one, index) => ({
    ...one,
    place: to(one.place, `answers[${index}].place`),
  })),
  ...(against && {
    against: against.map((place, index) => to(place, `against[${index}]`)),
  }),
});
