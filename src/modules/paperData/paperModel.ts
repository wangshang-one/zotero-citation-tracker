import {
  FIRST_FIELDS,
  type Act,
  type Author,
  type DatasetBody,
  type Doubt,
  type Entry,
  type EntryId,
  type FieldBody,
  type MemberBody,
  type ObjectId,
  type OperatingPoint,
  type PaperPath,
  type PaperView,
  type PdfFile,
  type ReadingBody,
  type ResultBody,
  type Row,
  type Rows,
  type StoredEntry,
  type UnknownEntry,
  type WaitingReading,
} from "./contract";
import { sha256Hex } from "../syncHash";
import { same, unknownIn } from "./shapes";

type Of<Kind extends Entry["kind"]> = Extract<Entry, { kind: Kind }>;
export type Reading = Of<"reading">;
export type Result = Of<"result">;
export type StandingResult = Result & {
  body: Extract<ResultBody, { checked: boolean }>;
};

export const memberOf = (dataset: ObjectId, of: PaperPath | ObjectId) =>
  `${dataset} ${of}`;
const stands = (result: Result): result is StandingResult =>
  !("removed" in result.body);

/** What stands of an operating point for the user to act on. */
export interface Standing {
  /** The user's entries that count, a removal included; two are a conflict. */
  heads: Result[];
  /** Those of them that say something of the point. */
  results: StandingResult[];
  /** The reading that the object began with. */
  reading: Reading | null;
}

/**
 * All entries, and what follows from them (`doc/design/PAPER_DATA_DESIGN.md`, decisions 1
 * to 3, 9 and 15). It is filled in the order of the acts and decides nothing by a time.
 */
export class PaperModel {
  private readonly entries = new Map<ObjectId, (Entry | UnknownEntry)[]>();
  private readonly bodies = new Map<EntryId, StoredEntry>();
  private readonly acts = new Map<EntryId, number>();
  private readonly dismissed = new Set<EntryId>();
  private readonly used = new Set<EntryId>();
  /** Objects of the operating points of a paper, in the order in which they came. */
  private readonly points = new Map<PaperPath, Set<ObjectId>>();
  /** Memberships that have ever said "in", in the order in which they first did. */
  private readonly included = new Set<ObjectId>();
  /** Papers of which something is there that this version does not understand. */
  private readonly unclear = new Set<PaperPath>();
  notUnderstood = 0;

  add(act: Act): void {
    for (const entry of act.entries) this.addEntry(entry, act.number);
  }

  private addEntry(stored: StoredEntry, act: number): void {
    const before = this.bodies.get(stored.id);
    if (before && same(before, stored)) return;
    const unknown = before ? "two-bodies" : unknownIn(stored);
    if (!before) {
      this.bodies.set(stored.id, stored);
      this.acts.set(stored.id, act);
    }
    const all = this.entries.get(stored.object) ?? [];
    this.entries.set(stored.object, all);
    if (unknown) {
      all.push({ unknown, stored });
      // Two bodies under one id: which one is meant is unknown for the objects of both.
      if (before && before.object !== stored.object)
        this.entries.get(before.object)!.push({ unknown, stored });
      this.notUnderstood++;
      for (const { body } of before ? [before, stored] : [stored]) {
        const paper = (body as { paper?: unknown } | null)?.paper;
        if (typeof paper === "string") this.unclear.add(paper);
      }
      return;
    }
    const entry = stored as Entry;
    all.push(entry);
    if (entry.kind === "member" && entry.body.state === "in")
      this.included.add(entry.object);
    if (entry.kind === "dismiss")
      for (const id of entry.body.readings) this.dismissed.add(id);
    if (entry.kind === "result")
      for (const id of entry.body.readings) this.used.add(id);
    if (entry.kind === "result" || entry.kind === "reading") {
      const { paper } = entry.body;
      const points = this.points.get(paper) ?? new Set();
      this.points.set(paper, points.add(entry.object));
    }
  }

  history(object: ObjectId): (Entry | UnknownEntry)[] {
    return this.entries.get(object) ?? [];
  }

  private of<Kind extends Entry["kind"]>(
    object: ObjectId,
    kind: Kind,
  ): Of<Kind>[] {
    return this.history(object).filter(
      (entry): entry is Of<Kind> => "kind" in entry && entry.kind === kind,
    );
  }

  /** Entries of one kind that no other one of it replaces. */
  heads<Kind extends Entry["kind"]>(object: ObjectId, kind: Kind): Of<Kind>[] {
    const all = this.of(object, kind);
    const replaced = new Set(all.flatMap(({ previous }) => previous));
    return all.filter(({ id }) => !replaced.has(id));
  }

  locked(object: ObjectId): boolean {
    return this.history(object).some((entry) => "unknown" in entry);
  }

  private objects(kind: Entry["kind"]): ObjectId[] {
    return [...this.entries.keys()].filter(
      (object) => this.of(object, kind).length > 0,
    );
  }

  fields(): Record<ObjectId, FieldBody> {
    const fields = { ...FIRST_FIELDS };
    for (const object of this.objects("field"))
      fields[object] = this.heads(object, "field").at(-1)!.body;
    return fields;
  }

  usesField(id: ObjectId): boolean {
    for (const all of this.entries.values())
      for (const entry of all)
        if (
          "kind" in entry &&
          (entry.kind === "reading" || entry.kind === "result") &&
          entry.body.point &&
          Object.hasOwn(entry.body.point.values, id)
        )
          return true;
    return false;
  }

  datasets(): { object: ObjectId; body: DatasetBody }[] {
    return this.objects("dataset").map((object) => ({
      object,
      body: this.heads(object, "dataset").at(-1)!.body,
    }));
  }

  /** Two that contradict each other, or one that is not understood, permit nothing. */
  member(dataset: ObjectId, of: PaperPath | ObjectId): MemberBody {
    const object = memberOf(dataset, of);
    const heads = this.heads(object, "member");
    return heads.length === 1 && !this.locked(object)
      ? heads[0].body
      : { state: "undecided" };
  }

  papersOf(dataset: ObjectId): { paper: PaperPath; pdfs: PdfFile[] }[] {
    const prefix = memberOf(dataset, "");
    const papers: { paper: PaperPath; pdfs: PdfFile[] }[] = [];
    for (const object of this.included) {
      if (!object.startsWith(prefix)) continue;
      const paper = object.slice(prefix.length);
      const body = this.member(dataset, paper);
      if (paper.includes("/") && body.state === "in")
        papers.push({ paper, pdfs: body.pdfs });
    }
    return papers;
  }

  /** The papers that are in this dataset, or in any, each with the PDFs that it names. */
  members(dataset?: ObjectId): Map<PaperPath, PdfFile[]> {
    const members = new Map<PaperPath, PdfFile[]>();
    for (const { object } of this.datasets()) {
      if (dataset !== undefined && object !== dataset) continue;
      for (const { paper, pdfs } of this.papersOf(object)) {
        const named = members.get(paper) ?? [];
        members.set(paper, named);
        for (const pdf of pdfs)
          if (!named.some((other) => same(other, pdf))) named.push(pdf);
      }
    }
    return members;
  }

  private readings(paper: PaperPath): Reading[] {
    return [...(this.points.get(paper) ?? [])].flatMap((object) =>
      this.of(object, "reading").filter(({ body }) => body.paper === paper),
    );
  }

  reading(id: EntryId): Reading | null {
    const stored = this.bodies.get(id);
    return (
      (stored &&
        this.of(stored.object, "reading").find((entry) => entry.id === id)) ??
      null
    );
  }
  isDismissed(id: EntryId): boolean {
    return this.dismissed.has(id);
  }

  /** The paper holds nothing at all yet: no reading, no result (decision 9). */
  isUntouched(paper: PaperPath): boolean {
    return !this.points.has(paper) && !this.unclear.has(paper);
  }

  /** The paper has a result, a removed one included, or a reading that is not dismissed. */
  holds(paper: PaperPath): boolean {
    return (
      this.unclear.has(paper) ||
      this.readings(paper).some(({ id }) => !this.dismissed.has(id)) ||
      [...(this.points.get(paper) ?? [])].some(
        (object) => this.of(object, "result").length > 0,
      )
    );
  }

  /** The readings that one act of this client has brought for a paper, act by act. */
  submissions(paper: PaperPath, client: string): Reading[][] {
    const acts = new Map<number, Reading[]>();
    for (const reading of this.readings(paper)) {
      if (reading.by.kind !== "client" || reading.by.client !== client)
        continue;
      const act = this.acts.get(reading.id)!;
      acts.set(act, [...(acts.get(act) ?? []), reading]);
    }
    return [...acts.values()];
  }

  /** Points that the user does not want again (decision 12); null: "no laser result". */
  refused(paper: PaperPath): (OperatingPoint | null)[] {
    const dismissed = this.readings(paper)
      .filter(({ id }) => this.dismissed.has(id))
      .map(({ body }) => body.point);
    const removed = [...(this.points.get(paper) ?? [])].flatMap((object) =>
      this.heads(object, "result")
        .filter((result) => !stands(result))
        .map(({ body }) => body.point),
    );
    return [...dismissed, ...removed];
  }

  /** What an act on an operating point would replace; null: nothing is there. */
  standing(object: ObjectId): Standing | null {
    const heads = this.heads(object, "result");
    const results = heads.filter(stands);
    const reading = this.of(object, "reading").at(-1) ?? null;
    const counts = heads.length
      ? results.length > 0
      : !!reading?.body.point && !this.dismissed.has(reading.id);
    return counts ? { heads, results, reading } : null;
  }

  private waits({ id, object, body }: Reading): boolean {
    return (
      !body.enters &&
      !this.dismissed.has(id) &&
      !this.used.has(id) &&
      !this.of(object, "result").length
    );
  }

  view(paper: PaperPath): PaperView {
    const rows: Row[] = [];
    const conflicts: PaperView["conflicts"] = [];
    const objects = [...(this.points.get(paper) ?? [])];
    for (const object of objects) {
      const standing = this.standing(object);
      if (!standing) continue;
      const { heads, results, reading } = standing;
      if (heads.length > 1)
        conflicts.push({
          object,
          results: results.map(rowOf),
          removed: results.length < heads.length,
        });
      else if (results.length) rows.push(rowOf(results[0]));
      else if (reading!.body.enters) rows.push(rowOf(reading as RowSource));
    }
    const readings = this.readings(paper);
    const waiting: WaitingReading[] = readings
      .filter((reading) => this.waits(reading))
      .map(({ id, object, body, by }) => ({ entry: id, object, body, by }));
    const none = readings
      .filter(
        ({ id, body }) => !body.point && body.enters && !this.dismissed.has(id),
      )
      .at(-1);
    const locked = objects.filter((object) => this.locked(object));
    return {
      paper,
      // Everything that is known of the paper, so that nothing can change unseen.
      state: sha256Hex(
        JSON.stringify(
          objects.map((object) =>
            this.history(object).map((entry) =>
              "unknown" in entry
                ? entry
                : [entry.id, this.dismissed.has(entry.id)],
            ),
          ),
        ),
      ),
      rows,
      conflicts,
      waiting,
      nothing: none ? { entry: none.id, doubts: none.body.doubts } : null,
      locked,
    };
  }

  rows(dataset: ObjectId): Rows {
    const shown = this.papersOf(dataset).map(({ paper }) =>
      this.shown(dataset, paper),
    );
    return {
      rows: shown.flatMap(({ rows }) => rows),
      conflicts: shown.flatMap(({ conflicts }) =>
        conflicts.map(({ object }) => object),
      ),
    };
  }

  /** The view of a paper without the points that were taken out of the dataset. */
  shown(dataset: ObjectId, paper: PaperPath): PaperView {
    const view = this.view(paper);
    const inside = ({ object: point }: { object: ObjectId }) => {
      const object = memberOf(dataset, point);
      const heads = this.heads(object, "member");
      return (
        heads.length <= 1 &&
        heads[0]?.body.state !== "out" &&
        !this.locked(object)
      );
    };
    return {
      ...view,
      rows: view.rows.filter(inside),
      conflicts: view.conflicts.filter(inside),
    };
  }

  toLookAt(dataset: ObjectId): PaperPath[] {
    return this.papersOf(dataset)
      .map(({ paper }) => this.shown(dataset, paper))
      .filter((view) => view.waiting.length > 0 || isDoubtful(view))
      .map(({ paper }) => paper);
  }

  /** What an AI is told about a paper of a dataset. */
  progress(
    dataset: ObjectId,
    paper: PaperPath,
  ): { state: "to-read" | "read" | "doubtful" | "checked"; rows: Row[] } {
    const view = this.shown(dataset, paper);
    const { rows } = view;
    const state = isDoubtful(view)
      ? "doubtful"
      : rows.length && rows.every((row) => row.state === "checked")
        ? "checked"
        : this.isUntouched(paper)
          ? "to-read"
          : "read";
    return { state, rows };
  }
}

const isDoubtful = ({ rows, conflicts, nothing }: PaperView) =>
  conflicts.length > 0 ||
  rows.some(({ state }) => state === "doubtful") ||
  !!nothing?.doubts.length;

type RowSource =
  | StandingResult
  | (Reading & { body: ReadingBody & { point: OperatingPoint } });
/** One entry as the row that it makes. */
export function rowOf(entry: RowSource): Row {
  const { body } = entry;
  const checked = "checked" in body && body.checked;
  const doubts: Doubt[] = checked ? [] : body.doubts;
  return {
    object: entry.object,
    entry: entry.id,
    paper: body.paper,
    snapshot: body.snapshot,
    point: body.point,
    by: entry.by as Author,
    state: checked ? "checked" : doubts.length ? "doubtful" : "not-checked",
    doubts,
  };
}
