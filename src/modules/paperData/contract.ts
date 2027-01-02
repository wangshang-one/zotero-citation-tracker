/**
 * The contract of the data of papers: store, model and checks. The service and the start of
 * the part have theirs in `serviceContract.ts`.
 * `doc/design/PAPER_DATA_DESIGN.md` owns the reasons and the rules; this file fixes
 * the names and the points that the design leaves to the code.
 *
 * Entry points, each in its own module beside this one:
 * - `openPaperStore(environment)` in `openPaperStore.ts`
 * - `defaultPaperEnvironment()` in `paperEnvironment.ts`
 * - `inspect(points, pages, fields)` in `inspect.ts`
 * - `textBlocks(blocks)` in `pageText.ts`
 * - `convert(value, field)` and `compute(values, fields)` in `values.ts`
 */

/** Fixed names inside `PaperEnvironment.directory`. */
export const PAPER_FILES = {
  /** `PRAGMA user_version` holds its version, 1 for now; a higher one is "newer". */
  database: "papers.sqlite",
  /** Never shortened and never replaced, except by a repaired one (decision 18). */
  log: "papers.log",
  /** Folder of files taken out of use. The store deletes nothing in it. */
  aside: "papers-set-aside",
} as const;

/**
 * The log: UTF-8 lines, each `<SHA-256 of the JSON text in lower-case hex> <JSON text>`
 * and a line feed. Each line is one `Act`; an act that is written again stands at the end.
 * A line that is not one has no meaning as long as no number is missing. What stands after
 * the last line feed is not an act, even when only the line feed is missing; the opening
 * adds to it what keeps it from ever becoming one, and a line feed.
 */
export interface Act {
  /** Rises by one from 1. The database keeps it with each entry. */
  number: number;
  entries: StoredEntry[];
}

/** An entry as it lies in both homes; its kind and body may be of a later version. */
export interface StoredEntry {
  dataset?: ObjectId;
  id: EntryId;
  kind: string;
  object: ObjectId;
  previous: EntryId[];
  at: string;
  by: unknown;
  format: number;
  body: unknown;
}

/** The highest `format` of an entry that this version understands. */
export const ENTRY_FORMAT = 1;

/* -------------------------------------------------------------- entries --- */

/** Canonical path of an item: `users/<id>/items/<KEY>`, `users/local/<key>/items/<KEY>`
 * or `groups/<id>/items/<KEY>`, as in the store of the citations. */
export type PaperPath = string;
/** A library path followed by `/collections/<KEY>`, including local users. */
export type CollectionPath = string;
/** A random lower-case UUID, or the fixed name of a field of `FIRST_FIELDS`. */
export type ObjectId = string;
export type EntryId = string;

/** Who has made an entry. `client` is the name that the user gave with the key. */
export type Author = { kind: "user" } | { kind: "client"; client: string };

interface EntryOf<Kind extends string, Body> {
  /** Dataset of the original client request, for replay only. */
  dataset?: ObjectId;
  id: EntryId;
  kind: Kind;
  object: ObjectId;
  /** Entries of the same object that this one replaces; empty for its first one. */
  previous: EntryId[];
  /** `Date.prototype.toISOString` of the environment's clock. Never decides anything. */
  at: string;
  by: Author;
  format: number;
  body: Body;
}

export type Entry =
  | EntryOf<"field", FieldBody>
  | AdditionEntry
  | EntryOf<"reading", ReadingBody>
  | EntryOf<"result", ResultBody>
  /** The object is the entry's own id. */
  | EntryOf<"dismiss", { readings: EntryId[] }>
  | EntryOf<"dataset", DatasetBody>
  /** The object is `<dataset> <paper path>` or `<dataset> <result object>`. */
  | EntryOf<"member", MemberBody>;

/* --------------------------------------------------------------- fields --- */

/** What a number measures. Two fields with the same quantity still keep apart. */
export type Quantity =
  | "power"
  | "energy"
  | "time"
  | "frequency"
  | "length"
  | "ratio"
  | "atomic-ratio"
  | "loss"
  | "plain";

/**
 * The unit in which `convert` answers. With a prefix of f, p, n, u (also µ and μ), m,
 * k, M, G and, for lengths, c: W, J, s, Hz, m. Without one: `%` (ratio), `at.%`
 * (atomic-ratio), `dB/cm` and `dB/m` (loss). A plain number has no unit (null).
 */
export const BASE_UNITS: Record<Quantity, string | null> = {
  power: "W",
  energy: "J",
  time: "s",
  frequency: "Hz",
  length: "m",
  ratio: "%",
  "atomic-ratio": "at.%",
  loss: "dB/m",
  plain: null,
};

export type FieldGroup = "material" | "output" | "pulses" | "efficiency";

export interface FieldBody {
  group?: FieldGroup;
  /** Shown to the user. */
  name: string;
  /** What is measured, and against what. */
  meaning: string;
  type:
    | {
        kind: "number";
        quantity: Quantity;
        /** The usual unit, with its prefix: `nm`, `mW`. */
        unit: string | null;
        /** In the base unit; a value outside is doubtful. */
        limits?: { low: number; high: number };
        /** Names that stand beside such a number in a paper, in lower case. */
        labels: string[];
      }
    | { kind: "choice"; choices: string[] }
    | { kind: "text" };
}

/* --------------------------------------------------------------- values --- */

export type Value =
  | {
      kind: "number";
      sign: "=" | "<" | ">" | "~";
      /** The digits of the paper in plain notation: `1064`, `0.35`, `1.2e3`. */
      number: string;
      /** The other end of a range, in the same unit; then `sign` is `=`. */
      to?: string;
      /** As in the paper; null only for a plain number. */
      unit: string | null;
    }
  | { kind: "choice"; choice: string }
  | { kind: "text"; text: string }
  | { kind: "not-reported" }
  /** The paper leaves its answers unresolved. */
  | { kind: "open"; answers: OpenAnswer[]; against?: Place[] };

/** One possible answer and its evidence. */
export interface OpenAnswer {
  value: Exclude<Value, { kind: "not-reported" } | { kind: "open" }>;
  place: Place;
}

/** A PDF as it was read. */
export interface PdfFile {
  /** Key of the attachment, in the library of the paper. */
  key: string;
  /** MD5 of the file, lower-case hex. */
  md5: string;
}

export interface Source extends PdfFile {
  version: "published" | "accepted" | "preprint" | "supplement";
}

export interface Place {
  pdf: PdfFile;
  /** Counted from 0, as Zotero does. */
  page: number;
  /** The label that is printed on the page, if the PDF gives one. */
  label: string | null;
  /** Where on the page the client took it from. */
  source: "text" | "table" | "caption" | "figure";
  /** `Fig. 2`, `Table 1`. */
  part?: string;
}

/** A value of a result with the place that proves it; null: entered by hand. */
export interface Held {
  value: Value;
  place: Place | null;
  /** The place belongs to an earlier value, which the user has changed. */
  placeOfEarlier?: true;
}
export type Values = Record<ObjectId, Held>;

/** Longest name, text value, `part`, choice, `run` and `guide` that a client may send. */
export const LABEL_LENGTH = 80;

/* ------------------------------------------------- readings and results --- */

/** The paper as it was called when the entry was made. */
export interface Snapshot {
  title: string;
  firstAuthor: string | null;
  year: number | null;
  doi: string | null;
}

export interface OperatingPoint {
  /** Tells the results of one paper apart: `sample 2, CW`. */
  name: string;
  why: "highest-power" | "shortest-pulse" | "both" | "other";
  values: Values;
}

export type DoubtReason =
  /**
   * The number with its unit does not stand on the page that is named. In a block of the
   * type `table`, a number without a unit beside it is found when it stands there complete,
   * its digits as given: 7.6 is, 86 is neither in 186 nor in 86.5.
   */
  | "not-on-page"
  /**
   * It stands there beside the name of another quantity. Names are the `labels` of the
   * fields of the same `Quantity`; "slope efficiency" says nothing about a power. The one
   * that belongs to a number is the name directly after it ("115 W output power"), otherwise
   * the last one before it in the sentence, otherwise the next one after it. Said only when
   * it is so at every place where the number stands on the page. Never said of a table.
   */
  | "other-quantity"
  | "from-figure"
  | "page-without-text"
  | "outside-limits"
  /** It cannot be true together with another value of the same result. */
  | "contradiction"
  /** The user has yet to resolve the open value. */
  | "to-verify"
  /**
   * "No laser result", although the client was not given readable text of every page of
   * every PDF that the entry of the paper names; also when it names none.
   */
  | "unread-pages";

export interface Doubt {
  /** null: the whole reading. */
  field: ObjectId | null;
  reason: DoubtReason;
  /** Zero-based answer index within the open value of `field`. */
  answer?: number;
}

export interface ReadingBody {
  asked?: ObjectId[];
  sources?: Source[];
  seen?: PdfFile[];
  /** Readings replaced by this entering submission. */
  replaces?: EntryId[];
  paper: PaperPath;
  snapshot: Snapshot;
  /** null: no laser result in this paper. */
  point: OperatingPoint | null;
  doubts: Doubt[];
  /** Given by the client: names one working session of it. */
  run: string;
  guide: string;
  /** The first reading or a replacement that enters without an act of the user. */
  enters: boolean;
}

export interface AdditionBody {
  paper: PaperPath;
  result: ObjectId;
  values: Values;
  asked: ObjectId[];
  sources: Source[];
  seen: PdfFile[];
  doubts: Doubt[];
  run: string;
  guide: string;
}

export type AdditionEntry = EntryOf<"addition", AdditionBody>;

export type ResultBody =
  | {
      asked?: ObjectId[];
      beside?: EntryId[];
      /**
       * The reading or addition each value with a place, and each open value, came from: two
       * can have the same value and name one file by different versions. Without it, in
       * entries of before, the source is inferred.
       */
      from?: Record<ObjectId, EntryId>;
      paper: PaperPath;
      snapshot: Snapshot;
      point: OperatingPoint;
      /** `check`, or a point that the user has entered whole by hand. */
      checked: boolean;
      /** Of the values that still stand as an AI gave them; none when checked. */
      doubts: Doubt[];
      /** The readings it comes from. */
      readings: EntryId[];
    }
  | {
      paper: PaperPath;
      snapshot: Snapshot;
      removed: true;
      /** What was removed, for the comparison of decision 12. */
      point: OperatingPoint;
      readings: EntryId[];
    };

export interface ReadRule {
  kinds: string[];
  withDoi: boolean;
}

export interface Asks {
  collections?: CollectionPath[];
  reads?: ReadRule;
  extract?: ObjectId[];
}

export const DEFAULT_RULE: ReadRule = {
  kinds: ["journalArticle", "conferencePaper", "preprint"],
  withDoi: false,
};
export const ALWAYS_FIELDS: ObjectId[] = ["operation-mode", "gain-medium"];

export { readBy } from "./readingRule";

export function extractOf(body: DatasetBody): ObjectId[] {
  return [...new Set([...ALWAYS_FIELDS, ...(body.extract ?? body.fields)])];
}

export interface DatasetBody {
  collections?: CollectionPath[];
  reads?: ReadRule;
  extract?: ObjectId[];
  name: string;
  /** In the order of the columns. */
  fields: ObjectId[];
  /** Instructions of the user for the AI. */
  instructions: string;
  /** null: the user has chosen none (`FirstChart`). */
  chart: {
    /** The year, or a number field of `fields`; y is one of them too. */
    x: ObjectId | "year";
    y: ObjectId;
    /** Of y. */
    unit: string | null;
    /** Of y; x is linear. */
    scale: "linear" | "log";
    /** A choice or text field. */
    group: ObjectId | null;
  } | null;
}

export type MemberBody =
  | { state: "in"; always?: true; kept?: true }
  | { state: "out" }
  | { state: "undecided" };

/* ------------------------------------------------------------ the store --- */

/** Rejecting at a step is a failure at that point, never a successful step. */
export type PaperStep =
  /** Nothing of the act is written yet. */
  | "before-log"
  /** The line is written and flushed, in one call; the database does not have the act. */
  | "after-log"
  /** Both have it; the caller has no answer yet. */
  | "after-commit"
  /** A repair is about to change a file. */
  | "before-repair"
  /** The database: what is repaired is written and not in its place. The log has no such point. */
  | "in-repair"
  /** The repaired file is flushed and in its place. */
  | "after-repair"
  | "before-set-aside"
  | "after-set-aside";

export interface PaperEnvironment {
  /** `<Zotero data directory>/zotero-craft`. Created when missing. */
  directory: string;
  now(): number;
  /** A new random lower-case UUID. */
  randomId(): string;
  step?(step: PaperStep): Promise<void>;
}

export type PaperStopReason =
  /** Another opening, here or in another program, holds the store. */
  | "locked"
  /**
   * The acts cannot be made whole from the two files: a number is in neither, or the
   * database and the last line of the log cannot be read. Nothing was changed.
   */
  | "damaged"
  /** The database is of a newer version of the plugin. */
  | "newer"
  /**
   * A file cannot be read or written, a database that is read-only included, or reading or
   * writing it failed for a reason that has no name here.
   */
  | "no-access"
  /** Also when the error calls it a quota that is used up. */
  | "disk-full";

/**
 * Rejection of an opening, and of each act after a failed one: a store whose act has
 * failed answers reads, refuses acts and is opened again.
 */
export class PaperStoreStopped extends Error {
  constructor(
    readonly reason: PaperStopReason,
    message: string = reason,
    /**
     * The act was begun and has failed: it can be there after the next opening. false: nothing
     * of an act was begun; it was refused because an earlier one had failed, or it is an
     * opening that was refused.
     */
    readonly begun: boolean = false,
  ) {
    super(message);
    this.name = "PaperStoreStopped";
  }
}

/** Input that no caller of this version may give. Nothing was written. */
export class PaperInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaperInputError";
  }
}

/** What an opening had to do. The window tells the user about each. */
export interface PaperNotices {
  /** Acts that were missing in the log and were written again from the database. */
  actsWrittenAgain: number;
  /** Name in `papers-set-aside` of a database that was replaced from the log. */
  databaseSetAside: string | null;
  /**
   * The log ended without a line feed and neither home has the act of that line:
   * "unfinished" when the database has every other act of the log, otherwise
   * "may-be-lost". Told by the opening that finds it, which closes the line off.
   */
  lastAct: "whole" | "unfinished" | "may-be-lost";
  /** Entries of an unknown kind, of a higher format, or two bodies under one id. */
  notUnderstood: number;
}

export type RowState = "checked" | "not-checked" | "doubtful";
export type KnownField =
  | "found"
  | "not-reported"
  | "empty"
  /** An unresolved value of this field. */
  | "open";

/** One operating point that counts. */
export interface Row {
  locked?: true;
  added: ObjectId[];
  known: Record<ObjectId, KnownField>;
  /** The version of the source at each value's place. */
  versions: Partial<Record<ObjectId, Source["version"]>>;
  /** Of each answer of each open value; such a field stands in `versions` when all are the same. */
  answerVersions?: Partial<Record<ObjectId, AnswerVersions>>;
  checkedBefore?: true;
  /** The object of the `reading` and `result` entries. */
  object: ObjectId;
  entry: EntryId;
  paper: PaperPath;
  snapshot: Snapshot;
  point: OperatingPoint;
  by: Author;
  state: RowState;
  /** Of the values that still stand as an AI gave them; none in a row that is checked. */
  doubts: Doubt[];
}

export type AnswerVersions = (Source["version"] | null)[];

/** Also when only an answer of an open value comes from one. */
export const fromPreprint = ({
  versions,
  answerVersions = {},
}: Pick<Row, "versions" | "answerVersions">) =>
  [
    ...Object.values(versions),
    ...Object.values(answerVersions).flatMap((some) => some ?? []),
  ].includes("preprint");

/** Of the value, or of each answer of an open one. */
export const placesOf = ({ value, place }: Held): Place[] =>
  value.kind === "open"
    ? value.answers.map((answer) => answer.place)
    : place
      ? [place]
      : [];

/** The value with each of its places, those in an open one too, changed in this way. */
export const withPlaces = (
  { value, place, ...rest }: Held,
  to: (place: Place) => Place,
): Held => ({
  ...rest,
  value:
    value.kind === "open"
      ? {
          ...value,
          answers: value.answers.map((one) => ({
            ...one,
            place: to(one.place),
          })),
          ...(value.against && { against: value.against.map(to) }),
        }
      : value,
  place: place && to(place),
});

/** What was found for one answer of an open value, as it is said of a value. */
export const doubtsOf = (doubts: Doubt[], answer: number): Doubt[] =>
  doubts.flatMap(({ answer: of, ...doubt }) => (of === answer ? [doubt] : []));

/** Only fields that nobody has looked for. */
export function missingOf(row: Row, extract: ObjectId[]): ObjectId[] {
  if (row.locked) return [];
  return extract.filter((field) => !Object.hasOwn(row.known, field));
}

/** An entry whose kind, format or body this version does not understand. */
export interface UnknownEntry {
  unknown: "kind" | "format" | "body" | "two-bodies";
  stored: StoredEntry;
}

export interface Rows {
  rows: Row[];
  /** Objects that are in no chart, because two results of the user count. */
  conflicts: ObjectId[];
}

export interface WaitingReading {
  entry: EntryId;
  object: ObjectId;
  body: ReadingBody;
  by: Author;
}

export interface PaperView {
  paper: PaperPath;
  /** As the result or reading that came last of those that still stand calls it; null: there is none. */
  snapshot: Snapshot | null;
  /** Names all that this view shows; an act on an older one gives "changed". */
  state: string;
  rows: Row[];
  /** `removed`: one of the entries that count takes the point out. */
  conflicts: { object: ObjectId; results: Row[]; removed: boolean }[];
  /**
   * Readings that do not count and are not dismissed (decision 9). One without a point says
   * "no laser result" after an earlier submission, and can only be dismissed.
   */
  waiting: WaitingReading[];
  /** The first submission said "no laser result" and is not dismissed. */
  nothing: { entry: EntryId; doubts: Doubt[] } | null;
  /**
   * Objects with an entry that is not understood; an act on one is a `PaperInputError`. When
   * that entry names another paper than the others of the object, it is locked for both, and
   * neither shows what is said of the other.
   */
  locked: ObjectId[];
}

export type ActAnswer =
  | { kind: "saved"; view: PaperView }
  /** An open value prevents checking; nothing was written. */
  | { kind: "open"; view: PaperView }
  /** Something of this paper has changed since; nothing was written. */
  | { kind: "changed"; view: PaperView };

export interface SaveResult {
  dataset?: ObjectId;
  paper: PaperPath;
  /** Of the view that the user saw. */
  state: string;
  /**
   * null: a new operating point, entered by hand or with fields taken from `uses`. The object of a row: it is
   * replaced. The object of a waiting reading: it becomes a point of its own. For a
   * conflict the object replaces all its results.
   */
  object: ObjectId | null;
  /** A waiting reading that the user has used for `object`; it waits no longer. Not for a removal. */
  uses?: EntryId;
  /**
   * Required with `uses`: the fields that the user took from it, maybe none. Their value,
   * place and doubts are those of the reading, also where the result has the same value; each
   * stands in `point` exactly as in the reading. Every other field is compared with the result
   * alone. Otherwise `PaperInputError`.
   */
  taken?: ObjectId[];
  /**
   * Fields whose place is that of an earlier value and holds for the value in `point`: it is
   * saved without that mark. A value that is the same as before keeps its doubts, whatever
   * becomes of its place.
   */
  confirmed?: ObjectId[];
  /**
   * Required when keeping a result from a contradiction: the entry of the standing result
   * to keep. `point` is exactly that of its row in `PaperView.conflicts`, and `uses`, `taken` and
   * `confirmed` name nothing; otherwise `PaperInputError`. Values, check, doubts and readings are
   * then those of this entry, what additions gave the row stays beside it, and nothing is taken
   * from another one, also when that has the same point.
   */
  chosen?: EntryId;
  snapshot: Snapshot;
  /**
   * Exactly the row that was shown. An answer of an open value with its place is a value from a
   * reading: it keeps what was found for it, and the result is not checked. A place is the one that the result has for the field, that of such an answer, or that of the reading it is taken from; otherwise `PaperInputError`. "removed" takes the point out, and all that it replaces is refused if an AI brings it again (decision 12).
   */
  point: OperatingPoint | "removed";
}

export interface Membership {
  /** Changes with the dataset's memberships, read rule or extraction fields. */
  state: string;
  /** As `papersOf`. */
  papers: PaperMember[];
  /** Taken out and not put back: papers, and points of papers that are in it. */
  out: { papers: PaperPath[]; points: Row[] };
}

export interface PaperMember {
  by: "itself" | "link";
  shown: string;
  paper: PaperPath;
  always: boolean;
}

export type PaperPlace =
  | { kind: "here" }
  | { kind: "gone" }
  | { kind: "merged"; into: PaperPath }
  | { kind: "unknown" };

/** One look at Zotero. Unspecified addresses stand for themselves. */
export type PaperPlaces = ReadonlyMap<PaperPath, PaperPlace>;

export interface PaperLook {
  places: PaperPlaces;
  /** Null is no answer. A known absent or trashed collection has an empty list. */
  linked: ReadonlyMap<CollectionPath, readonly PaperPath[] | null>;
}

export type PaperLooks = (
  papers: PaperPath[],
  collections: CollectionPath[],
  only?: PaperPath[],
) => PaperLook;

export interface PaperStore {
  readonly notices: PaperNotices;

  /** `FIRST_FIELDS` with what the user has added or renamed. */
  fields(): Promise<Record<ObjectId, FieldBody>>;
  /**
   * A new field with `object` null. Of a field that a value uses only the name, the usual
   * unit, limits, labels and further choices can change: `PaperInputError`. Another
   * meaning is another field. The same holds from the start for the fields that `compute`
   * uses or fills.
   */
  saveField(object: ObjectId | null, body: FieldBody): Promise<ObjectId>;

  datasets(): Promise<{ object: ObjectId; body: DatasetBody }[]>;
  saveDataset(
    object: ObjectId | null,
    body: DatasetBody,
    /** The desk edits columns without changing the latest reading choices. */
    keepAsks?: boolean,
  ): Promise<ObjectId>;
  /** One act for all papers given: a collection, for example. */
  setMembers(
    dataset: ObjectId,
    members: { of: PaperPath | ObjectId; body: MemberBody; shown?: string }[],
    /** `Membership.state` as the user saw it; compared in the act. When it is another one now, nothing is written ("changed"). */
    seen?: string,
    asks?: Asks,
    look?: PaperLooks,
  ): Promise<"saved" | "changed">;
  /**
   * Papers that are in the dataset, in the order in which they were first put in.
   */
  papersOf(dataset: ObjectId, look?: PaperLook): Promise<PaperMember[]>;

  paper(path: PaperPath, look?: PaperLook): Promise<PaperView>;
  /** Points of the dataset's papers that count and were not taken out. */
  rows(dataset: ObjectId, look?: PaperLook): Promise<Rows>;
  /** Papers of the dataset with a doubt, a waiting reading, a conflict, or something that is locked. */
  toLookAt(dataset: ObjectId, look?: PaperLook): Promise<PaperPath[]>;
  /** The memberships from one look, optionally projecting replacement links without writing. */
  membership(
    dataset: ObjectId,
    look?: PaperLook,
    collections?: CollectionPath[],
  ): Promise<Membership>;
  /**
   * What each run of a client has brought to papers of the dataset and still stands as it
   * came: rows, what waits, and "no laser result". Not dismissed, without a result of the
   * user, used for none, and not taken out of the dataset. In the order in which they came.
   */
  runs(
    dataset: ObjectId,
    look?: PaperLook,
  ): Promise<{ client: string; run: string; readings: EntryId[] }[]>;
  /**
   * "untouched": no reading and no result has ever come. "data": a result, a removed one
   * included, or a reading that is not dismissed. "emptied": neither.
   */
  holdings(
    papers: PaperPath[],
    look?: PaperLook,
  ): Promise<Record<PaperPath, "untouched" | "data" | "emptied">>;
  /**
   * Why acts are refused since one has failed, of the user or of a client; null: none has. What
   * is read after it is the state before the act that has failed, until a new opening.
   */
  failed(): PaperStopReason | null;
  /**
   * Called after each act that has succeeded and after one that has failed, before its caller
   * has the answer. What a listener throws changes nothing. Gives the function that ends it.
   */
  watch(listener: () => void): () => void;
  /** Every entry of an object, in the order of the acts. */
  history(object: ObjectId): Promise<(Entry | UnknownEntry)[]>;

  /**
   * A correction, a point by hand or a removal. A row that was not checked stays so and
   * is protected from the AI; one that was checked stays checked unless `uses` is given; a
   * new point by hand is. With `uses` the doubts of both sources stay where they apply.
   */
  saveResult(change: SaveResult, look?: PaperLooks): Promise<ActAnswer>;
  /** Marks the row, exactly as this state showed it, as checked. */
  check(
    change: {
      paper: PaperPath;
      state: string;
      object: ObjectId;
      dataset?: ObjectId;
    },
    look?: PaperLooks,
  ): Promise<ActAnswer>;
  /**
   * Exactly these readings and additions in one act. Nothing else can have
   * changed them, so no state is asked for. A point with a result of the user stays.
   */
  dismiss(readings: EntryId[]): Promise<void>;

  /** The part of the store that the service gets, for one client. */
  readings(client: string): ReadingPort;

  /** Ends after the act under way. Every later call rejects. */
  close(): Promise<void>;
}

/* -------------------------------------------------- the part for the AI --- */

export interface Submission {
  dataset: ObjectId;
  sources: Source[];
  /** All PDFs that were present in the client's list, whether used or not. */
  seen: PdfFile[];
  additions: { result: ObjectId; values: Values }[];
  paper: PaperPath;
  run: string;
  guide: string;
  /** New operating points. Both lists empty means no laser result. */
  points: OperatingPoint[];
}

/** What the service itself knows of the paper; nothing of it comes from the client. */
export interface PaperNow {
  kind: string | null;
  snapshot: Snapshot;
  /** PDFs of the item that are present now, by attachment key and file identity. */
  pdfs: PdfFile[];
  /** Pages of the sources alone. */
  pages: PdfPages[];
  /** Other items of the library with the same DOI (decision 16). */
  twins: PaperPath[];
  /** Includes DOI twins. */
  look?: PaperLooks;
  /**
   * Asked in the act, directly before it writes; false: nothing is written, refused as
   * "not-a-member". An act that has begun to write ends. The service asks there whether it
   * still runs, whether the client still has its key, and `library.still` for the paper.
   */
  admitted(): boolean;
}

export type FaultReason =
  | "unknown-field"
  | "wrong-type"
  /** A place was given beside the open value. */
  | "bad-answers"
  | "unknown-choice"
  | "bad-number"
  | "no-unit"
  | "other-unit"
  | "no-place"
  | "no-such-page"
  /** The current PDFs disagree with the submission's `seen` list or its places. */
  | "other-pdfs"
  | "too-long"
  | "not-a-member"
  /** The paper holds nothing, and one of `twins` has data (decision 16). */
  | "duplicate"
  | "refused-by-user"
  | "not-asked"
  | "unanswered"
  | "already-there"
  | "read-again"
  | "no-such-result";

export interface Fault {
  addition?: number;
  /** Index in `Submission.points`; null: the whole submission. */
  point: number | null;
  field: ObjectId | null;
  reason: FaultReason;
}

export type SubmitAnswer =
  | {
      kind: "taken";
      /** In the order of `Submission.points`; one for "no laser result". */
      readings: { entry: EntryId; object: ObjectId; doubts: Doubt[] }[];
      additions: { entry: EntryId; result: ObjectId; doubts: Doubt[] }[];
      /** Not in the chart until the user decides (decision 9). */
      waits: boolean;
    }
  /** With one fault nothing is taken. */
  | { kind: "refused"; faults: Fault[] };

/**
 * All that the service can reach. It writes only readings and additions. The
 * store sets client, ids, `previous`, `at` and `enters` itself.
 */
// Its functions are its own properties and need no `this`.
export interface ReadingPort {
  links(dataset?: ObjectId): CollectionPath[];
  ruleOf(dataset: ObjectId): ReadRule | null;
  fields(): Promise<Record<ObjectId, FieldBody>>;
  datasets(): Promise<{ object: ObjectId; body: DatasetBody }[]>;
  /** Empty for an unknown dataset. A supplied inventory is the PDFs present at this look. */
  papers(
    dataset: ObjectId,
    pdfs?: ReadonlyMap<PaperPath, readonly PdfFile[]>,
    look?: PaperLook,
  ): Promise<
    {
      paper: PaperPath;
      state:
        "no-pdf" | "to-read" | "read" | "doubtful" | "checked" | "to-complete";
      rows: Row[];
    }[]
  >;
  /**
   * At once, and not as a promise: every paper that is in a dataset after the last act that
   * has succeeded, once; with a dataset those of that
   * one, none for a dataset that is not there. After `close` it throws.
   */
  members(dataset?: ObjectId, look?: PaperLook): PaperMember[];
  /**
   * The paper has no result and no reading that is not dismissed, and one of `twins` has
   * one, a removed result included.
   */
  isDuplicate(
    paper: PaperPath,
    twins: PaperPath[],
    look?: PaperLook,
  ): Promise<boolean>;
  /**
   * A submission with the same content, `run` included and without the printed labels of the
   * pages, which the client does not send, of the same client and dataset for the same
   * paper gives the first answer again and writes nothing, also after a new opening and
   * when its readings were dismissed since. For a paper that is not in a dataset now it is
   * refused as any other. The order in the act: member now; the first answer again; then
   * duplicate, the checks, `admitted`, the writing.
   */
  submit(submission: Submission, now: PaperNow): Promise<SubmitAnswer>;
}

/* ----------------------------------------------------------- the checks --- */

export interface TextBlock {
  type:
    "heading" | "paragraph" | "list" | "caption" | "table" | "image" | "math";
  text: string;
}
/**
 * From the blocks that `getPageBlocks` of Zotero's structured text gives for one page. The
 * runs of a block are joined as they follow; a run in superscript that has only digits and
 * a sign becomes superscript characters (`10⁻¹`). Blocks within a block are divided by a
 * line feed. A type that is not known counts as a paragraph. A table is running text.
 */
export type TextBlocks = (blocks: unknown[]) => TextBlock[];
export interface PdfPages {
  pdf: PdfFile;
  /** One for each page; null: it could not be read. A scanned page has no blocks. */
  pages: ({ label: string | null; blocks: TextBlock[] } | null)[];
  /** For each page: an answer for this file has left for this client, with or without text. */
  given: boolean[];
}

export interface Inspection {
  faults: Fault[];
  /** One list for each point, or a single one for "no laser result". */
  doubts: Doubt[][];
}
export type Inspect = (
  points: OperatingPoint[],
  pages: PdfPages[],
  fields: Record<ObjectId, FieldBody>,
  base?: Values,
) => Inspection;

/** A number in the base unit of its field, with its bounds. */
export interface Converted {
  sign: "=" | "<" | ">" | "~";
  value: number;
  to?: number;
}
/** null: no number, not a value of this field, or a number that does not count: written as something else than zero, and without its sign not from 1e-100 to 1e100 in the base unit; or a range whose ends are written as different numbers and become the same. */
export type Convert = (value: Value, field: FieldBody) => Converted | null;

/** Fields that `compute` can fill (decision 7). */
export type ComputedField =
  | "pulse-energy"
  | "peak-power"
  | "optical-efficiency-incident"
  | "optical-efficiency-launched"
  | "optical-efficiency-absorbed";
export interface Computed {
  field: ComputedField;
  value: Converted;
  /** The fields that it comes from. */
  from: ObjectId[];
  /** A reported value differs by more than a tenth; exactly a tenth is not more. The reported one counts. */
  differs: boolean;
}
/** A distinct range whose computed ends round to one number has no result. */
export type Compute = (
  values: Values,
  fields: Record<ObjectId, FieldBody>,
) => Computed[];

/* ------------------------------------------------------ the first fields --- */

const number = (
  group: FieldGroup,
  name: string,
  meaning: string,
  quantity: Quantity,
  unit: string | null,
  low: number,
  high: number,
  labels: string[],
): FieldBody => ({
  group,
  name,
  meaning,
  type: {
    kind: "number",
    quantity,
    unit,
    limits: { low, high },
    labels,
  },
});
const choice = (
  group: FieldGroup,
  name: string,
  meaning: string,
  choices: string[],
): FieldBody => ({ group, name, meaning, type: { kind: "choice", choices } });

/** Names that say nothing of the basis, so they stand beside a value of any. */
const PUMP = ["pump power", "pumping power"];
/** A threshold is a pump power, and papers name it so. */
const threshold = (
  name: string,
  meaning: string,
  basis?: "incident" | "launched" | "absorbed",
) =>
  number("efficiency", name, meaning, "power", "W", 1e-6, 1e5, [
    "threshold",
    "threshold power",
    "threshold pump power",
    "pump power threshold",
    ...PUMP,
    // Each as one name, or it would be read as that of an operating power too.
    ...(basis
      ? [
          `${basis} pump power`,
          `${basis} threshold`,
          `${basis} threshold power`,
          `${basis} threshold pump power`,
          `${basis} pump power threshold`,
          `threshold ${basis} power`,
          `threshold ${basis} pump power`,
        ]
      : []),
  ]);

/** For lasers. A field that the user saves under the same id takes its place. */
export const FIRST_FIELDS: Record<ObjectId, FieldBody> = {
  "operation-mode": choice("output", "Operation mode", "Temporal operation", [
    "CW",
    "Q-switched",
    "mode-locked",
    "gain-switched",
    "other",
  ]),
  geometry: choice("material", "Geometry", "Form of the gain medium", [
    "waveguide",
    "bulk",
    "thin disk",
    "slab",
    "single-crystal fibre",
    "fibre",
    "other",
  ]),
  "gain-medium": {
    group: "material",
    name: "Gain medium",
    meaning: "Dopant and host, for example Nd:YAG",
    type: { kind: "text" },
  },
  architecture: choice("material", "Architecture", "Oscillator or amplifier", [
    "oscillator",
    "amplifier",
    "other",
  ]),
  wavelength: number(
    "output",
    "Laser wavelength",
    "Centre wavelength of the output",
    "length",
    "nm",
    1e-7,
    2e-5,
    [
      "laser wavelength",
      "emission wavelength",
      "centre wavelength",
      "center wavelength",
      "lasing wavelength",
    ],
  ),
  "output-power": number(
    "output",
    "Average output power",
    "Average power of the output; for CW its power",
    "power",
    "W",
    1e-9,
    1e6,
    ["output power", "average power", "laser power"],
  ),
  "incident-pump-power": number(
    "efficiency",
    "Incident pump power",
    "Pump power in front of the gain medium",
    "power",
    "W",
    1e-6,
    1e6,
    [...PUMP, "incident pump power", "incident pumping power"],
  ),
  "launched-pump-power": number(
    "efficiency",
    "Launched pump power",
    "Pump power coupled into the device",
    "power",
    "W",
    1e-6,
    1e6,
    [...PUMP, "launched pump power", "launched pumping power"],
  ),
  "absorbed-pump-power": number(
    "efficiency",
    "Absorbed pump power",
    "Pump power that the gain medium absorbs at this result",
    "power",
    "W",
    1e-6,
    1e6,
    [
      ...PUMP,
      "absorbed pump power",
      "absorbed pumping power",
      "absorbed power",
    ],
  ),
  "pump-power": number(
    "efficiency",
    "Pump power, basis not stated",
    "The paper does not say whether it is incident, launched or absorbed",
    "power",
    "W",
    1e-6,
    1e6,
    PUMP,
  ),
  "threshold-power-incident": threshold(
    "Threshold, incident pump power",
    "Incident pump power at which the laser starts",
    "incident",
  ),
  "threshold-power-launched": threshold(
    "Threshold, launched pump power",
    "Launched pump power at which the laser starts",
    "launched",
  ),
  "threshold-power-absorbed": threshold(
    "Threshold, absorbed pump power",
    "Absorbed pump power at which the laser starts",
    "absorbed",
  ),
  "threshold-power": threshold(
    "Threshold, basis not stated",
    "Pump power at which the laser starts; the paper does not say which",
  ),
  "slope-efficiency-incident": number(
    "efficiency",
    "Slope efficiency, incident pump power",
    "Against the incident pump power",
    "ratio",
    "%",
    1e-4,
    100,
    ["slope efficiency"],
  ),
  "slope-efficiency-launched": number(
    "efficiency",
    "Slope efficiency, launched pump power",
    "Against the launched pump power",
    "ratio",
    "%",
    1e-4,
    100,
    ["slope efficiency"],
  ),
  "slope-efficiency-absorbed": number(
    "efficiency",
    "Slope efficiency, absorbed pump power",
    "Against the absorbed pump power",
    "ratio",
    "%",
    1e-4,
    100,
    ["slope efficiency"],
  ),
  "slope-efficiency": number(
    "efficiency",
    "Slope efficiency, basis not stated",
    "The paper does not say against which pump power",
    "ratio",
    "%",
    1e-4,
    100,
    ["slope efficiency"],
  ),
  "optical-efficiency-incident": number(
    "efficiency",
    "Optical efficiency, incident pump power",
    "Against the incident pump power",
    "ratio",
    "%",
    1e-4,
    100,
    [
      "optical-to-optical efficiency",
      "optical efficiency",
      "conversion efficiency",
    ],
  ),
  "optical-efficiency-launched": number(
    "efficiency",
    "Optical efficiency, launched pump power",
    "Against the launched pump power",
    "ratio",
    "%",
    1e-4,
    100,
    [
      "optical-to-optical efficiency",
      "optical efficiency",
      "conversion efficiency",
    ],
  ),
  "optical-efficiency-absorbed": number(
    "efficiency",
    "Optical efficiency, absorbed pump power",
    "Against the absorbed pump power",
    "ratio",
    "%",
    1e-4,
    100,
    [
      "optical-to-optical efficiency",
      "optical efficiency",
      "conversion efficiency",
    ],
  ),
  "optical-efficiency": number(
    "efficiency",
    "Optical efficiency, basis not stated",
    "The paper does not say against which pump power",
    "ratio",
    "%",
    1e-4,
    100,
    [
      "optical-to-optical efficiency",
      "optical efficiency",
      "conversion efficiency",
    ],
  ),
  "pulse-duration": number(
    "pulses",
    "Pulse duration",
    "Full width at half maximum",
    "time",
    "s",
    1e-15,
    1,
    ["pulse duration", "pulse width", "pulse length"],
  ),
  "repetition-rate": number(
    "pulses",
    "Repetition rate",
    "Pulses for each second",
    "frequency",
    "Hz",
    1e-3,
    1e13,
    ["repetition rate", "repetition frequency", "pulse rate"],
  ),
  "pulse-energy": number(
    "pulses",
    "Pulse energy",
    "Energy of one pulse",
    "energy",
    "J",
    1e-18,
    1e6,
    ["pulse energy"],
  ),
  "peak-power": number(
    "pulses",
    "Peak power",
    "Highest power within a pulse",
    "power",
    "W",
    1e-6,
    1e17,
    ["peak power"],
  ),
  "pulse-shape": choice(
    "pulses",
    "Pulse shape",
    "Needed to compute the peak power",
    ["gaussian", "sech2", "other"],
  ),
  "beam-quality": number(
    "output",
    "Beam quality M²",
    "Dimensionless, 1 is the best",
    "plain",
    null,
    1,
    1000,
    ["m2", "m²", "beam quality"],
  ),
};
