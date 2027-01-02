/**
 * The contract of the data of papers, package 3, part a: the desk between the store and the
 * window. `doc/design/PAPER_DATA_VIEW_DESIGN.md` owns the reasons and the rules.
 *
 * Entry points, each in its own module beside this one:
 * - `createDataDesk(parts)` in `dataDesk.ts`
 * - `readTyped(text, field)` and `showValue(value)` in `typedValue.ts`
 * - `valueOf`, `firstChart`, `chartOf`, `onAxis` and `axisOf` in `chartModel.ts`
 *
 * What the desk gives is a copy; changing it changes nothing.
 */
import type {
  Asks,
  CollectionPath,
  Computed,
  DatasetBody,
  Doubt,
  EntryId,
  FieldBody,
  Held,
  ObjectId,
  OperatingPoint,
  PaperMember,
  PaperNotices,
  PaperPath,
  PaperStopReason,
  Place,
  Quantity,
  ReadRule,
  Row,
  RowState,
  Snapshot,
  Value,
  WaitingReading,
} from "./contract";
import type {
  PaperLibrary,
  PaperPart,
  PaperPartState,
  PaperText,
} from "./serviceContract";

/* --------------------------------------------------------- typed values --- */

export type TypedFault =
  /** Not in the form of decision 5, a range whose ends are not in order, or not finite. */
  | "bad-number"
  /** `1,064`: a point is asked for. */
  | "comma"
  | "no-unit"
  /** Also a range whose ends have different units. */
  | "other-unit"
  | "unknown-choice"
  /** For a number the whole of what is typed, without the spaces around it. */
  | "too-long"
  /** Never from `readTyped`: the store does not have the field of the draft any more. */
  | "unknown-field";
export type Typed =
  | { kind: "value"; value: Value }
  /** Nothing but spaces: nobody has looked. */
  | { kind: "empty" }
  | { kind: "fault"; reason: TypedFault };
/** Never gives "not-reported", which has a choice of its own. */
export type ReadTyped = (text: string, field: FieldBody) => Typed;
/**
 * As the paper has it: `< 0.5 W`, `35–86 mW`, `1.2×10³ Hz` for `1.2e3`. `readTyped` of it
 * gives the same value. "not-reported" has no text and is not asked for.
 */
export type ShowValue = (
  value: Exclude<Value, { kind: "not-reported" } | { kind: "open" }>,
) => string;

/* ----------------------------------------------------------- what is shown --- */

export interface DeskView {
  part:
    | { state: "off" | "starting" }
    | { state: "stopped"; reason: PaperStopReason }
    | {
        state: "running";
        notices: PaperNotices;
        /** As `PaperStore.failed`; what the store held before is still shown. */
        failed: PaperStopReason | null;
        service: Extract<PaperPartState, { state: "running" }>["service"];
      };
  datasets: {
    object: ObjectId;
    body: DatasetBody;
    papers: number;
    results: number;
    /** Papers of `PaperStore.toLookAt`, those with something locked included. */
    toLookAt: number;
  }[];
  fields: Record<ObjectId, FieldBody>;
  /**
   * Every draft that there is, whatever dataset is open, in the order in which they were
   * begun. `openCard` takes each as its target.
   */
  drafts: {
    paper: PaperPath;
    /** null: a point by hand. */
    object: ObjectId | null;
    /** Of the paper, as in `ShownPaper`. */
    snapshot: Snapshot | null;
    /** As typed, otherwise as it stands or last stood; "" when there is none. */
    name: string;
    /** The result is not there any more. */
    gone: boolean;
  }[];
  open: DatasetView | null;
  card: CardView | null;
  /** The first look at the part, or at a dataset just opened, has no answer yet. */
  loading: boolean;
}

export interface DatasetView {
  collections?: CollectionPath[];
  reads: ReadRule;
  extract: ObjectId[];
  object: ObjectId;
  /** `Membership.state` of the look from which `papers` and `out` come; the acts on the membership send it. */
  membership: string;
  body: DatasetBody;
  /** In the order of the papers, then of their results. */
  rows: ShownRow[];
  /** Every paper of the dataset, in the order in which they were put in. */
  papers: ShownPaper[];
  /** In that order too. */
  toLookAt: LookAt[];
  /** Taken out of this dataset, with the way back. */
  out: { papers: ShownOut[]; points: Row[] };
  /** `PaperStore.runs`; `dismiss` takes the readings of one. */
  runs: { client: string; run: string; readings: EntryId[] }[];
}

export interface ShownRow {
  row: Row;
  /** Something is typed for it and not saved. */
  draft: boolean;
}

export interface ShownPaper {
  /** Supplied when the desk projects membership in c2. */
  by?: PaperMember["by"];
  shown: string;
  kind: string | null;
  read: "read" | "left-out" | "always" | "unknown";
  paper: PaperPath;
  /** From Zotero when it has answered, otherwise from a result or a reading that is still there; null: neither. */
  snapshot: Snapshot | null;
  /** "unknown": no answer yet, a failed one or none within the limit, also when it comes later; asked again when a membership of the dataset has changed. "gone": in the trash too. */
  library: "unknown" | "there" | "gone";
  state:
    | "to-read"
    /** Has a result that counts and is in this dataset. */
    | "results"
    /** "No laser result". */
    | "nothing"
    /** Read, and every result was removed, dismissed or taken out, or only something waits. */
    | "none-left";
  /** What it holds is in doubt, waits, or is a conflict. */
  toLookAt: boolean;
  /** How many PDFs the item has. */
  pdfs: number;
  /** Something of it is of another version of the program. */
  locked: boolean;
  /** Other items with its DOI that hold data; `duplicate`: this one holds none. null: not known. */
  twins: { papers: PaperPath[]; duplicate: boolean } | null;
}

export interface ShownOut {
  paper: PaperPath;
  snapshot: Snapshot | null;
}

/** One paper under "To look at". */
export interface LookAt {
  paper: PaperPath;
  /** One notice for a merged paper, even when nothing else needs a look. */
  merged?: true;
  /** Of the view of the paper that this shows; the acts send it. */
  state: string;
  doubtful: Row[];
  waiting: WaitingReading[];
  /** "No laser result" with its doubts; null when there is none or it has no doubt. */
  nothing: { entry: EntryId; doubts: Doubt[] } | null;
  /** Results that contradict each other; `removed`: one of the entries takes the point out. */
  conflicts: { object: ObjectId; results: Row[]; removed: boolean }[];
  locked: ObjectId[];
}

/** One field of a card, whether the result has it or not. */
export interface CardField {
  field: ObjectId;
  /** What stands in the result; null: nobody has looked. */
  value: Value | null;
  place: Place | null;
  placeOfEarlier: boolean;
  doubts: Doubt[];
  /** What the draft puts in its place; null: nothing. */
  draft: DraftField | null;
  /**
   * What the user has said of the place of an earlier value, for the value that would be
   * saved; null: nothing. It falls with the next `type`, `takeFields` or `takeAnswer` for the field, and
   * with a renewal that brings another `value` or `place` for it.
   */
  settled: "confirmed" | "removed" | null;
}

export type DraftField =
  /** `typed` as `readTyped` gives it now; "empty" takes the value away. */
  | { kind: "text"; text: string; typed: Typed }
  | { kind: "not-reported" }
  /** From the waiting reading `CardView.uses`, as it has it. */
  | { kind: "taken"; held: Held; doubts: Doubt[] }
  /** One of the answers of the open value that stands in the result. */
  | { kind: "answer"; held: Held; doubts: Doubt[] };

/**
 * A picture of one moment (decision 1). It holds the whole result: the columns of the open
 * dataset in their order, then every other field that the result has or that the draft
 * names, in the order of `fields`. For a point by hand the same, without a result.
 */
export interface CardView {
  added: ObjectId[];
  checkedBefore?: true;
  /** Names this picture; another one after every change of it. */
  id: string;
  paper: PaperPath;
  /** null: a point that is entered by hand. */
  object: ObjectId | null;
  /** `PaperView.state` when it was drawn. */
  state: string;
  /**
   * What `save` writes. Of a result that which it has. Of a point by hand, and of a result that
   * is gone, what Zotero says of the paper; null as long as it has not answered, and a renewal
   * asks again.
   */
  snapshot: Snapshot | null;
  /** null for a point by hand, and for a result that is gone. */
  rowState: RowState | null;
  /** The name that stands there ("" for a point by hand), and what is typed for it. */
  name: string;
  typedName: string | null;
  /** "other" for a point by hand. */
  why: OperatingPoint["why"];
  fields: CardField[];
  /** Doubts of the whole reading. */
  doubts: Doubt[];
  /** Something is typed, taken or settled and not saved. */
  draft: boolean;
  /**
   * Names what the draft holds on this card; null: there is no draft. Another one after every
   * change of it, also back to what it held before: `save` clears the draft only at this one.
   */
  revision: number | null;
  /** The reading of which the draft holds taken fields; null: it holds none. Not in `waiting` any more: nothing is saved until they are taken back. */
  uses: EntryId | null;
  /** Readings of this paper that wait and have a point. */
  waiting: WaitingReading[];
  locked: boolean;
  /** The result is not there any more; the draft can be read and given up. */
  gone: boolean;
  /** The paper has changed since. */
  stale: boolean;
}

/* ----------------------------------------------------------------- acts --- */

export type DeskAnswer =
  | { kind: "saved" }
  /** Nothing was written; the desk shows the present state, and the draft is there. */
  | { kind: "changed" }
  /** Nothing was checked: a value is open. */
  | { kind: "open" }
  /** Nothing was written: something typed is not understood, or for a field that is not there any more, or there is nothing to save; fields of a reading that waits no longer; for a point by hand also no name, no value or no `snapshot`. */
  /** Nothing was written: checking or removing what has a draft. */
  | { kind: "draft" }
  /**
   * Nothing was written: something locked or gone, which comes before every other answer but
   * "not-now"; a name longer than `LABEL_LENGTH`; or another input that the store does not take.
   */
  | { kind: "refused" }
  /** Nothing was written, and nothing was begun: the part is not running, what the present opening holds is not shown yet, or the store has failed before. */
  | { kind: "not-now" }
  | { kind: "not-ready" }
  /** This act has failed; it can be there after the next opening. */
  | { kind: "failed"; reason: PaperStopReason };

export type PlaceAnswer =
  /** At the page, and the file is the one of the place before and after. */
  | "opened"
  /** Another file: before, and it was opened without a page; or afterwards, and the reader is at the page. */
  | "other-file"
  /** Not opened: no file, or the PDF is not one of this paper any more. */
  | "missing"
  /** An error, or no answer within the limit. */
  | "unknown";

export type AddSource = (
  { collection: { libraryID: number; key: string } } | { papers: PaperPath[] }
) & {
  /** One inventory for the whole window, replaced on a library change. */
  inventory?: ListedPaper[];
  /** The links to project for this proposal. Omitted uses the links on record. */
  collections?: CollectionPath[];
};

export interface ListedPaper {
  paper: PaperPath;
  title: string;
  creator: string;
  year: number | null;
  kind: string;
  doi: string | null;
  pdfs: { key: string; name: string }[];
}

export interface LibraryTree {
  libraryID: number;
  name: string;
  collections: {
    key: string;
    name: string;
    depth: number;
    papers: PaperPath[];
  }[];
  papers: ListedPaper[];
  unfiled: PaperPath[];
}

export interface PaperSources {
  tree(): Promise<LibraryTree[]>;
  watch(listener: () => void): () => void;
}

/* ------------------------------------------------------- choose papers --- */

/** Resolves with the Add answer, or null when closed without adding. */
export type OpenChooseWindow = (
  owner: Window,
  desk: DataDesk,
  dataset: DatasetView,
  sources: PaperSources,
) => Promise<DeskAnswer | null>;

/** What the user is shown before papers are added; what `add` writes comes from here alone. */
export interface Proposal {
  collections?: CollectionPath[];
  reads?: ReadRule;
  extract?: ObjectId[];
  dataset: ObjectId;
  /** As in `DatasetView`. */
  membership: string;
  papers: ProposedPaper[];
}
export interface ProposedPaper {
  shown: string;
  /** How this paper would be in with the proposed links. */
  by: "itself" | "link" | null;
  /** The user ticked the paper individually. Kept when the links change. */
  own?: true;
  kind: string | null;
  always: boolean;
  paper: PaperPath;
  /** null: only a tick inherited from a link is available. */
  snapshot: Snapshot | null;
  /** "out": it was in the dataset and was taken out. */
  now: "new" | "in" | "out";
  /**
   * Others with its DOI that hold data while it holds none; it gets no readings, but can be
   * ticked: the user can enter a result by hand. null exactly when `snapshot` is.
   */
  duplicateOf: PaperPath[] | null;
  /** The user takes it; from the start true for one that is in, and for a new one that is no duplicate. Unticking an inherited tick takes the paper out. */
  ticked: boolean;
  /** How many PDFs the item has, without opening them. */
  pdfs: number;
}

export interface DeskParts {
  /** Production uses the bulk Zotero inventory for proposals. */
  fromInventory?: boolean;
  part: PaperPart;
  watch?: PaperSources["watch"];
  library: PaperLibrary;
  text: Pick<PaperText, "md5">;
  /** Regular items of a collection as it is now, without those in the trash; [] when it is gone. */
  papersIn(collection: {
    libraryID: number;
    key: string;
  }): Promise<PaperPath[]>;
  /** Zotero shows the PDF, at the page (counted from 0), or with null as it was last read. */
  openPdf(paper: PaperPath, key: string, page: number | null): Promise<void>;
  /** Milliseconds that one question to Zotero or for a file may take; 20 000 when left out. */
  limit?: number;
}

/**
 * One for the plugin, not one for each window. No function rejects because of the store, of
 * Zotero or of a paper; what can be told is in the answer or in `shown()`. What is
 * handed in is what the desk has given, a copy or the same, and it is read whole; the window changes
 * nothing in it but the ticks of a proposal.
 */
export interface DataDesk {
  shown(): DeskView;
  /** After every change of what `shown` gives. Gives the function that ends it. */
  watch(listener: () => void): () => void;
  /**
   * Settles when what is shown rests on every act that had ended at the call, well or not, and Zotero
   * has answered for each paper of the open dataset or its limit has passed.
   */
  settled(): Promise<void>;

  saveDataset(
    object: ObjectId | null,
    body: DatasetBody,
  ): Promise<DeskAnswer & { object?: ObjectId }>;
  /** Closes the card. */
  openDataset(object: ObjectId | null): void;
  /** `object` null: a point by hand for this paper. With or without an open dataset. No card for a contradiction, which is settled under "To look at". */
  openCard(target: { paper: PaperPath; object: ObjectId | null } | null): void;

  /**
   * These change the draft of the card's result, and the card if it is still the open one.
   * null takes back what the draft has for the field.
   */
  type(
    card: CardView,
    field: ObjectId,
    typed: { text: string } | { notReported: true } | null,
  ): void;
  typeName(card: CardView, name: string): void;
  /** null takes back what was said. For a value whose place is, or would be, that of an earlier one. */
  settlePlace(
    card: CardView,
    field: ObjectId,
    settled: "confirmed" | "removed" | null,
  ): void;
  /**
   * Fields of a reading of `card.waiting` into the draft, in place of what it has for them.
   * false, and nothing is changed: a point by hand, no field, one that the reading does not have, or the draft has taken
   * fields of another reading.
   */
  takeFields(card: CardView, entry: EntryId, fields: ObjectId[]): boolean;
  /** Which answer of the open value of this field is put into the draft; false: there is none. */
  takeAnswer(card: CardView, field: ObjectId, answer: number): boolean;
  giveUp(card: CardView): void;
  /** The present state of the paper, with the draft. */
  renew(card: CardView): Promise<void>;

  /** The draft of the card as a correction, or as a new point by hand. */
  save(card: CardView): Promise<DeskAnswer>;
  check(card: CardView): Promise<DeskAnswer>;
  remove(card: CardView): Promise<DeskAnswer>;

  /** A waiting reading, as it is, as a point of its own; not checked. */
  take(seen: LookAt, entry: EntryId): Promise<DeskAnswer>;
  /** Exactly these; never "changed". */
  dismiss(readings: EntryId[]): Promise<DeskAnswer>;
  /** One of the results of a contradiction as it was drawn, or that the point is out, whether an entry of it says so or not. */
  settleConflict(
    seen: LookAt,
    object: ObjectId,
    chosen: EntryId | "removed",
  ): Promise<DeskAnswer>;

  /** A paper of the dataset that was drawn, or a point by its object. */
  takeOut(seen: DatasetView, of: PaperPath | ObjectId): Promise<DeskAnswer>;
  /** What `takeOut` takes. A paper is in by itself again; "refused" while Zotero does not know it. */
  putBack(seen: DatasetView, of: PaperPath | ObjectId): Promise<DeskAnswer>;
  /** For the dataset that was drawn, from one new look at its memberships, before Zotero is asked; writes nothing. null: the source or the store cannot be read. */
  propose(
    seen: DatasetView,
    source: AddSource,
  ): Promise<Proposal | "changed" | null>;
  setAsks(seen: DatasetView, asks: Asks): Promise<DeskAnswer>;
  always(seen: DatasetView, paper: PaperPath, on: boolean): Promise<DeskAnswer>;
  /** The proposal with the ticks as the user left them; "refused" with one that cannot be ticked; "changed" on an older state of the memberships; "saved" when there is nothing to change. */
  add(proposal: Proposal): Promise<DeskAnswer>;

  /** A place of a card, of a row or of a reading, as it was drawn (decision 12). */
  openPlace(paper: PaperPath, place: Place): Promise<PlaceAnswer>;
  /** After a failed act or a stop. */
  reopen(): Promise<void>;
}
export type CreateDataDesk = (parts: DeskParts) => DataDesk;

/* ----------------------------------------------- the chart (package 4) --- */
// doc/design/PAPER_DATA_CHART_DESIGN.md. Pure functions in `chartModel.ts`.

/** One field of a row, as table, card and chart show it. */
export interface FieldValue {
  /** null: nobody has looked, "not reported", or open. */
  reported: { value: Value; state: RowState } | null;
  /** Also beside a reported one; null beside an open one and in a locked row. */
  computed: (Computed & { state: RowState }) | null;
}
export type ValueOf = (
  row: Pick<Row, "state" | "doubts" | "added" | "checkedBefore" | "locked"> & {
    point: Pick<Row["point"], "values">;
  },
  field: ObjectId,
  fields: Record<ObjectId, FieldBody>,
) => FieldValue;

/** In the unit of the axis, x in the usual one of its field and y in `chart.unit`; a year is a number. */
export type Extent =
  | { kind: "point"; at: number; about: boolean }
  /** The end itself is left out. */
  | { kind: "below" | "above"; end: number }
  /** A range whose ends are the same number as they are written is a point. */
  | { kind: "range"; from: number; to: number };
export interface Mark {
  object: ObjectId;
  entry: EntryId;
  paper: PaperPath;
  /** Of the row, for the card alone: figure and pointer never show it. */
  state: RowState;
  x: { extent: Extent; computed: boolean };
  y: { extent: Extent; computed: boolean };
  /** Index in `ChartView.groups`; null without a group field. */
  group: number | null;
}
export type NotDrawn =
  | "no-x"
  | "no-y"
  | "no-year"
  /** Zero, less, or a range that begins at or below zero, on a logarithmic axis. */
  | "not-on-log"
  /** The number cannot be converted. */
  | "no-number";
export type Chart = NonNullable<DatasetBody["chart"]>;
export interface ChartView {
  chart: Chart;
  /** By x, then y (where a mark has two ends the lower one, of "below" its end), then in the order of the rows. */
  marks: Mark[];
  /** Each row that has no mark, once, with the first reason in the order of `NotDrawn`. */
  notDrawn: { reason: NotDrawn; object: ObjectId }[];
  /**
   * Of the drawn marks: the three most frequent values of the group field by number, then by
   * name as `<` compares strings, each as it is written; then "other" for the rest and "unspecified" for none, each only when it occurs.
   */
  groups: (
    { kind: "value"; name: string } | { kind: "other" | "unspecified" }
  )[];
}
/** The chart that is shown when the dataset names none; null: no number field. */
export type FirstChart = (
  body: DatasetBody,
  fields: Record<ObjectId, FieldBody>,
) => Chart | null;
/** What the view knows of the paper of a row, the same for table and chart: that of `papers`, otherwise that of the row. */
export type SnapshotOf = (
  row: Row,
  papers: Pick<ShownPaper, "paper" | "snapshot">[],
) => Snapshot;
/** The one place that says what a year is: a whole number from 1 to 9999, otherwise null. */
export type YearOf = (snapshot: Snapshot | null) => number | null;
/** The year on x is `YearOf` of `SnapshotOf`. */
export type ChartOf = (
  rows: Row[],
  chart: Chart,
  fields: Record<ObjectId, FieldBody>,
  papers: Pick<ShownPaper, "paper" | "snapshot">[],
) => ChartView;
/** Where a number lies between the ends of an axis: 0 at `low`, 1 at `high`. */
export type OnAxis = (
  value: number,
  axis: { low: number; high: number; scale: "linear" | "log" },
) => number;
/**
 * Ends that hold every drawn number with room at both sides, and the numbers written at the axis,
 * at least two, rising, all within the ends. Asked for one extent or more: a chart without a mark
 * has no axes. `whole`: the numbers written are whole ones, for years. `room`: the share of the
 * axis from `low` to `high` that is free at each side at least, up to a fourteenth; without it
 * the room that the numbers and the steps give.
 */
export type AxisOf = (
  extents: Extent[],
  scale: "linear" | "log",
  whole?: boolean,
  room?: number,
) => { low: number; high: number; scale: "linear" | "log"; ticks: number[] };

/* ------------------------------------------- the drawing (package 4, b) --- */
// doc/design/PAPER_DATA_CHART_DESIGN.md, "How part b is built". `chartFigure.ts`
// makes the figure, `dataViewChart.ts` the page around it, `zoteroFigure.ts` the way out.

/** In units of the viewBox: x runs from `left` to `right`, y from `bottom` to `top`. */
export interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** The figure as papers print it. The same element is shown, saved and copied, and never changed after it was drawn. */
export interface Figure {
  /**
   * `viewBox` 0 0 980 700, white ground, its whole look in its own attributes. No class, no
   * `data-` attribute, no title; no text but the names and numbers of the axes and the legend.
   */
  svg: SVGSVGElement;
  frame: Frame;
  /** In the order of `ChartView.marks`. */
  marks: {
    object: ObjectId;
    entry: EntryId;
    /** What is drawn for it, in `svg`: its form, its arrow, its bar with caps. */
    shape: SVGGElement;
    /** For ring and text. A point: its place; a bound: its end; a range: the middle of the bar as it is drawn. */
    at: { x: number; y: number };
    /** What a pointer can meet: a point as a line without length, a bar from cap to cap, an arrow from its end to its head. */
    lines: { x1: number; y1: number; x2: number; y2: number }[];
  }[];
}
/** `view` has a mark. English in every language of Zotero. */
export type DrawFigure = (
  document: Document,
  view: ChartView,
  fields: Record<ObjectId, FieldBody>,
) => Figure;
/**
 * The marks at a place in units of the viewBox, nearest first, those at one distance in the
 * order of the marks: indexes in `Figure.marks` of all whose lines are within `reach`.
 */
export type MarksAt = (
  figure: Pick<Figure, "marks">,
  place: { x: number; y: number },
  reach: number,
) => number[];
/**
 * The numbers of `axis.ticks` as they are written, one for each: "0.3", "10⁵", "1.5 × 10⁵",
 * the power in superscript signs. In the drawing it is a raised smaller text instead.
 */
export type AxisTexts = (axis: ReturnType<AxisOf>, whole?: boolean) => string[];

/** `35.71 W`, `< 1.001 W`: four digits in the usual unit of the field; a bound or range still holds what was computed (decision 16). Without the word "computed". */
export type ShowComputed = (computed: Computed, field: FieldBody) => string;
/** The units of a quantity that a paper uses, from small to large; [] for a plain number. In `values.ts`. */
export type UnitsOf = (quantity: Quantity) => string[];

/** A file that stands alone: 160 mm wide, UTF-8 with its XML head. Read before anything is waited for. */
export type FigureFile = (figure: Figure) => string;
/** 1890 by 1350 pixels, a white ground, and in the file that it has 300 dots per inch (pHYs 11811 per metre). Reads the figure before it waits. */
export type FigurePicture = (figure: Figure) => Promise<Uint8Array>;

/** The way out of the window; `createDataView` gets it after its sources, tests give one of their own. */
export interface FigureOutput {
  /**
   * Asks where, and makes a new file there or, when the name is taken, under the first free one
   * beside it. No file that is there is ever changed. null: the user has chosen no place. Rejects
   * when the figure is not saved and a check finds nothing under the name that was tried, or cannot
   * tell. `asChosen`: `name` is the one that the user chose; `whole` false: the figure is not saved,
   * and the file that the check found under `name` may be an unfinished one.
   */
  save(
    name: string,
    kind: "svg" | "png",
    bytes: Uint8Array,
  ): Promise<{ name: string; asChosen: boolean; whole: boolean } | null>;
  copy(png: Uint8Array): Promise<void>;
}

/**
 * How the page can be found, by tests too.
 * - The bar `.data-chart-bar`: selects with `data-input` "chart-y", "chart-unit", "chart-scale",
 *   "chart-x", "chart-group", whose values are ids of fields, units, "linear" or "log", "year",
 *   and "" for none; buttons with `data-act` "chart-notes" and "export".
 * - The chart `.data-chart`, the one stop of the Tab key, with the role listbox; its
 *   `aria-activedescendant` leads to `.data-chart-text` (role option) while a mark has the focus, and
 *   what stands there is all that a screen reader is told of the mark. It holds `Figure.svg` and over it
 *   `.data-chart-over` with the ring `.data-chart-ring` and the text `.data-chart-text`, both
 *   only while a mark is pointed at or has the focus; the text has the `data-object` of the mark.
 * - Sheets as the others: the list of marks at one place `.data-chart-choice` with buttons
 *   "open-mark"; the notes `.data-chart-notes` with a section for each `data-reason` (`NotDrawn`,
 *   "conflict") holding buttons "open-result", in that of "conflict" one "show-look", and the numbers in
 *   `data-count` "about-x", "about-y", "computed-x", "computed-y"; the export with buttons
 *   "export-svg", "export-png", "export-copy". Buttons for a result have its `data-object`.
 * - A computed value `.data-computed`, in a cell of the table and under a field of the card.
 */
