import {
  BASE_UNITS,
  ENTRY_FORMAT,
  type DatasetBody,
  type Entry,
  type FieldBody,
  type MemberBody,
  type OperatingPoint,
  type Snapshot,
  type PdfFile,
  type Source,
  type StoredEntry,
  type Submission,
  type UnknownEntry,
} from "./contract";
import { unitFactor } from "./values";

/** Whether something that came from outside has exactly the form of the contract. */
type Is = (value: unknown) => boolean;

const text: Is = (value) => typeof value === "string";
const flag: Is = (value) => typeof value === "boolean";
const finite: Is = (value) => Number.isFinite(value);
const count: Is = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const nothing: Is = (value) => value === null;
const only =
  (...values: unknown[]): Is =>
  (value) =>
    values.includes(value);
const either =
  (...forms: Is[]): Is =>
  (value) =>
    forms.some((form) => form(value));
const list =
  (form: Is): Is =>
  (value) =>
    Array.isArray(value) && value.every(form);
export const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const each =
  (form: Is): Is =>
  (value) =>
    plain(value) && Object.values(value).every(form);
/** Every key of `keys`, those of `more` if they are there, and no other one. */
const record =
  (keys: Record<string, Is>, more: Record<string, Is> = {}): Is =>
  (value) =>
    plain(value) &&
    Object.keys(keys).every((key) => Object.hasOwn(value, key)) &&
    Object.entries(value).every(
      ([key, part]) =>
        (Object.hasOwn(keys, key) && keys[key](part)) ||
        (Object.hasOwn(more, key) && more[key](part)),
    );

const paper: Is = (value) =>
  text(value) &&
  /^(?:users\/(?:\d+|local\/[A-Za-z0-9]+)|groups\/\d+)\/items\/[A-Z0-9]{8}$/.test(
    value as string,
  );
export const isPaperPath = (value: unknown): value is string => paper(value);

/** A number, a choice or a text: what an answer of an open value can be. */
export const isDefinite = either(
  record(
    {
      kind: only("number"),
      sign: only("=", "<", ">", "~"),
      number: text,
      unit: either(text, nothing),
    },
    { to: text },
  ),
  record({ kind: only("choice"), choice: text }),
  record({ kind: only("text"), text }),
);
const MOST_ANSWERS = 8;
/** An open value, whose places have the form `place`. */
const openWith = (place: Is) => {
  const some =
    (form: Is, least: number): Is =>
    (value) =>
      list(form)(value) &&
      (value as unknown[]).length >= least &&
      (value as unknown[]).length <= MOST_ANSWERS;
  return record(
    {
      kind: only("open"),
      answers: some(record({ value: isDefinite, place }), 1),
    },
    { against: some(place, 0) },
  );
};
export const isValueWith = (place: Is) =>
  either(isDefinite, record({ kind: only("not-reported") }), openWith(place));
const file: Record<string, Is> = {
  key: (key) => text(key) && /^[A-Z0-9]{8}$/.test(key as string),
  md5: (md5) => text(md5) && /^[0-9a-f]{32}$/.test(md5 as string),
};
export const isPdfFile = record(file);
export const sameFile = (a: PdfFile, b: PdfFile) =>
  a.key === b.key && a.md5 === b.md5;
export const versionOf = (sources: Source[] | undefined, pdf: PdfFile) =>
  sources?.find((one) => sameFile(one, pdf))?.version;
export const isSource = record({
  ...file,
  version: only("published", "accepted", "preprint", "supplement"),
});
const place = record(
  {
    pdf: isPdfFile,
    page: count,
    label: either(text, nothing),
    source: only("text", "table", "caption", "figure"),
  },
  { part: text },
);
const held = { value: isValueWith(place), place: either(place, nothing) };
const pointOf = (values: Is) =>
  record({
    name: text,
    why: only("highest-power", "shortest-pulse", "both", "other"),
    values: each(values),
  });
/** What a client sends cannot say that a place is that of an earlier value. */
const sentPoint = pointOf(record(held));
/** In an entry; from a client the program tells it as a fault of the field. */
const open = record({ value: openWith(place), place: nothing });
const definite = {
  ...held,
  value: either(isDefinite, record({ kind: only("not-reported") })),
};
const logged = either(open, record(definite));
const point = pointOf(
  either(open, record(definite, { placeOfEarlier: only(true) })),
);
const snapshot = record({
  title: text,
  firstAuthor: either(text, nothing),
  year: either(finite, nothing),
  doi: either(text, nothing),
});
const doubts = list(
  record(
    {
      field: either(text, nothing),
      reason: only(
        "not-on-page",
        "other-quantity",
        "from-figure",
        "page-without-text",
        "outside-limits",
        "contradiction",
        "to-verify",
        "unread-pages",
      ),
    },
    { answer: count },
  ),
);
const field = record(
  {
    name: text,
    meaning: text,
    type: either(
      record(
        {
          kind: only("number"),
          quantity: (quantity) => Object.hasOwn(BASE_UNITS, quantity as string),
          unit: either(text, nothing),
          labels: list(text),
        },
        { limits: record({ low: finite, high: finite }) },
      ),
      record({ kind: only("choice"), choices: list(text) }),
      record({ kind: only("text") }),
    ),
  },
  { group: only("material", "output", "pulses", "efficiency") },
);
const kinds: Is = (value) =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= 60 &&
  new Set(value).size === value.length &&
  value.every((k) => typeof k === "string" && /^[a-zA-Z][a-zA-Z0-9]*$/.test(k));
const collections: Is = (value) =>
  Array.isArray(value) &&
  new Set(value).size === value.length &&
  value.every(
    (path) =>
      typeof path === "string" &&
      path.includes("/collections/") &&
      paper(path.replace("/collections/", "/items/")),
  );
const asks = {
  collections,
  reads: record({ kinds, withDoi: flag }),
  extract: list(text),
};
export const isAsks = record({}, asks);
const dataset = record(
  {
    name: text,
    fields: list(text),
    instructions: text,
    chart: either(
      record({
        x: text,
        y: text,
        unit: either(text, nothing),
        scale: only("linear", "log"),
        group: either(text, nothing),
      }),
      nothing,
    ),
  },
  asks,
);
const member = either(
  record(
    { state: only("in") },
    { pdfs: list(isPdfFile), always: only(true), kept: only(true) },
  ),
  record({ state: only("out", "undecided") }),
);
const result = { paper, snapshot, point, readings: list(text) };
const BODIES: Record<Entry["kind"], Is> = {
  field,
  reading: record(
    {
      paper,
      snapshot,
      point: either(pointOf(logged), nothing),
      doubts,
      run: text,
      guide: text,
      enters: flag,
    },
    {
      asked: list(text),
      sources: list(isSource),
      seen: list(isPdfFile),
      replaces: list(text),
    },
  ),
  addition: record({
    paper,
    result: text,
    values: each(logged),
    asked: list(text),
    sources: list(isSource),
    seen: list(isPdfFile),
    doubts,
    run: text,
    guide: text,
  }),
  result: either(
    record(
      { ...result, checked: flag, doubts },
      { asked: list(text), beside: list(text), from: each(text) },
    ),
    record({ ...result, removed: only(true) }),
  ),
  dismiss: record({ readings: list(text) }),
  dataset,
  member,
};
const user = record({ kind: only("user") });
const client = record({ kind: only("client"), client: text });

export const isSubmission = record({
  sources: Array.isArray,
  seen: list(isPdfFile),
  paper,
  run: text,
  guide: text,
  dataset: text,
  additions: list(record({ result: text, values: each(record(held)) })),
  points: list(sentPoint),
}) as (value: unknown) => value is Submission;
export const isPoint = point as (value: unknown) => value is OperatingPoint;
export const isSnapshot = snapshot as (value: unknown) => value is Snapshot;
export const isDatasetBody = dataset as (
  value: unknown,
) => value is DatasetBody;
export const isMemberBody = member as (value: unknown) => value is MemberBody;

/** A field whose own parts fit together. */
export function isFieldBody(value: unknown): value is FieldBody {
  if (!field(value)) return false;
  const { type } = value as FieldBody;
  if (type.kind !== "number") return true;
  return (
    (type.quantity === "plain"
      ? type.unit === null
      : type.unit !== null && unitFactor(type.unit, type.quantity) !== null) &&
    (!type.limits || type.limits.low <= type.limits.high)
  );
}

/** A later version may say more in an entry; that is kept, and the format tells of it. */
export const isStoredEntry = (value: unknown): value is StoredEntry =>
  plain(value) &&
  [value.id, value.kind, value.object, value.at].every(text) &&
  list(text)(value.previous) &&
  finite(value.format) &&
  "by" in value &&
  "body" in value;

/** What this version does not understand in an entry; null: it is an `Entry`. */
export function unknownIn(
  entry: StoredEntry,
): Exclude<UnknownEntry["unknown"], "two-bodies"> | null {
  if (entry.format !== ENTRY_FORMAT) return "format";
  if (!Object.hasOwn(BODIES, entry.kind)) return "kind";
  const kind = entry.kind as Entry["kind"];
  if (
    kind === "addition" &&
    (entry.object !== entry.id || entry.previous.length)
  )
    return "body";
  if (entry.dataset !== undefined && !text(entry.dataset)) return "body";
  const by = kind === "reading" || kind === "addition" ? client : user;
  return by(entry.by) && BODIES[kind](entry.body) ? null : "body";
}

/** The same content, whatever the order of the keys. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((part, index) => same(part, b[index]))
    );
  if (!plain(a) || !plain(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}

/** Plain data only. The sandbox of a plugin does not always have `structuredClone`. */
export const copy = <T>(data: T): T => JSON.parse(JSON.stringify(data)) as T;
