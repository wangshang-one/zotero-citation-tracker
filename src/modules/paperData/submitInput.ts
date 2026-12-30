import { LABEL_LENGTH, type PdfFile, type Submission } from "./contract";
import type { ToolFault } from "./serviceContract";
import { isPdfFile, isValue, plain } from "./shapes";

/** Of a page with its number from 1; null: it has none, or there is no such page. */
export type LabelOf = (pdf: PdfFile, page: number) => string | null;
export type ReadInput = {
  guide: string;
  /** What the places name, each file once. */
  cited: PdfFile[];
  noLaserResult: boolean;
  /** The name of the paper as the client gave it. */
  paper: string;
  submission(paper: string, label: LabelOf): Submission;
};

const WHY = ["highest-power", "shortest-pulse", "both", "other"];
const SOURCE = ["text", "table", "caption", "figure"];

/** The arguments of `submit_readings`, or each place in them that has a wrong form. */
export function readSubmitInput(
  input: unknown,
): { read: ReadInput } | { faults: ToolFault[] } {
  const faults: ToolFault[] = [];
  const cited: PdfFile[] = [];
  type Where = { point: number | null; field: string | null; at: string };
  const wrong = ({ point, field }: Where, at: string) =>
    faults.push({ point, field, reason: "bad-form", at });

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
    points = [],
    noLaserResult,
  } = parts(input, top, {
    paper: isText,
    run: isText,
    guide: isText,
    points: Array.isArray,
    noLaserResult: (value) => value === undefined || value === true,
  });
  if (!faults.length && (points as unknown[]).length > 0 === !!noLaserResult)
    wrong(top, "noLaserResult");

  const read = (points as unknown[]).map((given, point) => {
    const at = `points[${point}]`;
    const { name, why, values } = parts(
      given,
      { point, field: null, at },
      {
        name: isText,
        why: (value) => WHY.includes(value as string),
        values: plain,
      },
    );
    const held = Object.entries((values ?? {}) as object).map(
      ([field, sent]) => {
        const where = { point, field, at: `${at}.values` };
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
      },
    );
    return { name, why, held };
  });
  if (faults.length) return { faults };

  return {
    read: {
      paper: paper as string,
      guide: guide as string,
      cited,
      noLaserResult: !!noLaserResult,
      submission: (path, label) =>
        ({
          paper: path,
          run,
          guide,
          points: read.map(({ name, why, held }) => ({
            name,
            why,
            // A field that has the name of something of JavaScript is only a name here.
            values: Object.fromEntries(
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
            ),
          })),
        }) as Submission,
    },
  };
}

export const sameFile = (a: PdfFile, b: PdfFile) =>
  a.key === b.key && a.md5 === b.md5;
const isText = (value: unknown) => typeof value === "string";

/** A number without a sign is meant as it stands. */
const signed = (value: unknown): unknown =>
  plain(value) && value.kind === "number" ? { sign: "=", ...value } : value;
