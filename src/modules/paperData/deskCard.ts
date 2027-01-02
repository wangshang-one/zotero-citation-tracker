import {
  LABEL_LENGTH,
  type Doubt,
  type EntryId,
  type FieldBody,
  type Held,
  type ObjectId,
  type OpenAnswer,
  type OperatingPoint,
  type PaperPath,
  type PaperView,
  type Place,
  type RowState,
  type Row,
  type SaveResult,
  type Snapshot,
  type Value,
  type Values,
  type WaitingReading,
} from "./contract";
import { copy, same } from "./shapes";
import { readTyped } from "./typedValue";
import type { CardField, CardView, DraftField } from "./viewContract";

/** A result, or with `object` null a point by hand for this paper. */
export interface Target {
  paper: PaperPath;
  object: ObjectId | null;
}
export const keyOf = ({ paper, object }: Target) => `${paper} ${object ?? ""}`;

type Written =
  { kind: "text"; text: string } | Exclude<DraftField, { kind: "text" }>;

/** What is typed, taken or settled for a target and not saved (decision 4). */
export interface Draft extends Target {
  name: string | null;
  fields: Map<ObjectId, Written>;
  /** With the value and the place that it was said of. */
  settled: Map<
    ObjectId,
    { said: "confirmed" | "removed"; value: Value | null; place: Place | null }
  >;
  /** The reading of the taken fields. */
  uses: EntryId | null;
  /** Another one after every change of what it holds; never one that another draft has had. */
  revision: number;
  /** As the result was called when it was last seen. */
  last: Pick<Picture, "name" | "why">;
}

/** What a card shows of the store: one moment, which nothing changes (decision 1). */
export interface Picture extends Target {
  state: string;
  snapshot: Snapshot | null;
  rowState: RowState | null;
  versions: Row["versions"];
  answerVersions?: Row["answerVersions"];
  added: ObjectId[];
  checkedBefore?: true;
  name: string;
  why: OperatingPoint["why"];
  values: Values;
  doubts: Doubt[];
  waiting: WaitingReading[];
  locked: boolean;
  gone: boolean;
  /** Columns of the dataset that was open. */
  columns: ObjectId[];
}

export function pictureOf(
  view: PaperView,
  { paper, object }: Target,
  columns: ObjectId[],
  last: Draft["last"] | undefined,
): Picture {
  const row = view.rows.find((one) => one.object === object);
  return copy({
    paper,
    object,
    state: view.state,
    snapshot: row?.snapshot ?? null,
    rowState: row?.state ?? null,
    versions: row?.versions ?? {},
    answerVersions: row?.answerVersions,
    added: row?.added ?? [],
    checkedBefore: row?.checkedBefore,
    name: row?.point.name ?? (object === null ? "" : (last?.name ?? "")),
    why: row?.point.why ?? (object === null ? "other" : (last?.why ?? "other")),
    values: row?.point.values ?? {},
    doubts: row?.doubts ?? [],
    waiting: view.waiting.filter(({ body }) => body.point),
    locked: object !== null && view.locked.includes(object),
    gone: object !== null && !row,
    columns,
  });
}

export const newDraft = ({
  paper,
  object,
  name,
  why,
}: Pick<Picture, "paper" | "object" | "name" | "why">): Draft => ({
  paper,
  object,
  name: null,
  fields: new Map(),
  settled: new Map(),
  uses: null,
  revision: 0,
  last: { name, why },
});

/** What a draft holds, as it is now. */
export const contentOf = ({ name, fields, settled, uses }: Draft) => ({
  name,
  fields: Object.fromEntries(fields),
  settled: Object.fromEntries(settled),
  uses,
});

/** Brings a draft in order after a change of it; false: nothing is left of it. */
export function keepsSomething(draft: Draft): boolean {
  if (![...draft.fields.values()].some(({ kind }) => kind === "taken"))
    draft.uses = null;
  return draft.name !== null || !!draft.fields.size || !!draft.settled.size;
}

/** What was said of a place falls with the value and the place that it was said of. */
export function settleAnew(draft: Draft, { values }: Picture): void {
  for (const [field, { value, place }] of draft.settled) {
    const held = own(values, field);
    if (!same(held?.value ?? null, value) || !same(held?.place ?? null, place))
      draft.settled.delete(field);
  }
}

const own = (values: Values, field: ObjectId): Held | null =>
  Object.hasOwn(values, field) ? values[field] : null;

/** The picture with the draft beside it. */
export function cardOf(
  picture: Picture,
  draft: Draft | undefined,
  fields: Record<ObjectId, FieldBody>,
  id: string,
  stale: boolean,
): CardView {
  const { columns, values, doubts, ...shown } = picture;
  const others = new Set([
    ...Object.keys(values),
    ...(draft ? [...draft.fields.keys(), ...draft.settled.keys()] : []),
  ]);
  const order = new Set([
    ...columns,
    ...Object.keys(fields).filter((field) => others.has(field)),
    ...others,
  ]);
  return {
    ...shown,
    id,
    typedName: draft?.name ?? null,
    fields: [...order].map((field): CardField => {
      const held = own(values, field);
      const written = draft?.fields.get(field);
      return {
        field,
        value: held?.value ?? null,
        place: held?.place ?? null,
        placeOfEarlier: !!held?.placeOfEarlier,
        doubts: doubts.filter((doubt) => doubt.field === field),
        draft: !written
          ? null
          : written.kind === "text"
            ? {
                ...written,
                typed: Object.hasOwn(fields, field)
                  ? readTyped(written.text, fields[field])
                  : { kind: "fault", reason: "unknown-field" },
              }
            : written,
        settled: draft?.settled.get(field)?.said ?? null,
      };
    }),
    doubts: doubts.filter(({ field }) => field === null),
    draft: !!draft,
    revision: draft?.revision ?? null,
    uses: draft?.uses ?? null,
    stale,
  };
}

export const answersOf = (value: Value | null): OpenAnswer[] =>
  value?.kind === "open" ? value.answers : [];

/** What stands for a field after the draft; "fault": it is not understood. */
function valueAfter({ value, draft }: CardField): Value | null | "fault" {
  if (!draft) return value;
  if (draft.kind === "not-reported") return { kind: "not-reported" };
  if ("held" in draft) return draft.held.value;
  const { typed } = draft;
  return typed.kind === "value"
    ? typed.value
    : typed.kind === "empty"
      ? null
      : "fault";
}

/** The place of this field is, or would be, that of an earlier value (decision 6). */
export function hasEarlierPlace(field: CardField): boolean {
  if (!field.place || (field.draft && "held" in field.draft)) return false;
  const value = valueAfter(field);
  return (
    value !== null &&
    value !== "fault" &&
    (field.placeOfEarlier || !same(value, field.value))
  );
}

/** What saving this card writes, and nothing that it does not show. */
export function changeOf(card: CardView): SaveResult | "not-ready" | "refused" {
  const { paper, object, state, snapshot, uses, typedName } = card;
  const values: Values = {};
  const taken: ObjectId[] = [];
  const confirmed: ObjectId[] = [];
  const name = typedName === null ? card.name : typedName.trim();
  let changed = name !== card.name;
  for (const field of card.fields) {
    const id = field.field;
    if (field.draft?.kind === "taken") {
      values[id] = field.draft.held;
      taken.push(id);
      changed = true;
      continue;
    }
    if (field.draft?.kind === "answer") {
      const { held } = field.draft;
      // The result can have changed since.
      if (!answersOf(field.value).some((one) => same(one, held)))
        return "not-ready";
      values[id] = held;
      changed = true;
      continue;
    }
    const value = valueAfter(field);
    if (value === "fault") return "not-ready";
    if (!same(value, field.value)) changed = true;
    if (value === null) continue;
    const earlier = hasEarlierPlace(field);
    if (earlier && field.settled) changed = true;
    if (earlier && field.settled === "confirmed") confirmed.push(id);
    values[id] = !earlier
      ? { value, place: field.place }
      : field.settled === "removed"
        ? { value, place: null }
        : { value, place: field.place, placeOfEarlier: true };
  }
  if (name.length > LABEL_LENGTH) return "refused";
  if (
    !changed ||
    !snapshot ||
    (!name && (object === null || typedName !== null)) ||
    (object === null && !Object.keys(values).length) ||
    (uses !== null && !card.waiting.some(({ entry }) => entry === uses))
  )
    return "not-ready";
  return {
    paper,
    state,
    object,
    ...(uses !== null && { uses, taken }),
    confirmed,
    snapshot,
    point: { name, why: card.why, values },
  };
}
