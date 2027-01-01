import {
  LABEL_LENGTH,
  type Source,
  type PdfFile,
  type Submission,
} from "./contract";
import type { ToolFault } from "./serviceContract";
import { sameFile, isPdfFile, isSource, isValue, plain } from "./shapes";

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

  function answers(values: unknown, location: Where) {
    return Object.entries((values ?? {}) as object).map(([field, sent]) => {
      const where = { ...location, field, at: `${location.at}.values` };
      const { value, place } = parts(sent, where, {
        value: (one) => isValue(signed(one)),
        place: (one) => one === null || plain(one),
      });
      if (!place) return { field, value: signed(value), place: null };
      const { pdf, page, source, part } = parts(
        place,
        { ...where, at: `${where.at}.place` },
        {
          pdf: isPdfFile,
          page: (one) => Number.isSafeInteger(one) && Number(one) > 0,
          source: (one) => SOURCE.includes(one as string),
          part: (one) => one === undefined || isText(one),
        },
      );
      const file = pdf as PdfFile;
      if (pdf && !cited.some((other) => sameFile(other, file)))
        cited.push(file);
      return {
        field,
        value: signed(value),
        place: {
          pdf: file,
          page: Number(page),
          source,
          ...(part === undefined ? {} : { part }),
        },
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
        const valuesOf = (held: ReturnType<typeof answers>) =>
          Object.fromEntries(
            held.map(({ field, value, place }) => [
              field,
              {
                value,
                place: place && {
                  ...place,
                  page: place.page - 1,
                  label: label(place.pdf, place.page),
                },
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
  plain(value) && value.kind === "number" ? { sign: "=", ...value } : value;
