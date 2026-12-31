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
  type Membership,
  type ObjectId,
  type OperatingPoint,
  type PaperPath,
  type PaperView,
  type PdfFile,
  type ReadingBody,
  type ResultBody,
  type Row,
  type Rows,
  type Snapshot,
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
/** Those that no other one of them replaces. */
function unreplaced<One extends Entry>(all: One[]): One[] {
  const replaced = new Set(all.flatMap(({ previous }) => previous));
  return all.filter(({ id }) => !replaced.has(id));
}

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
  /** The place of each entry in the order of the acts, then within its act. */
  private readonly order = new Map<EntryId, number>();
  private readonly dismissed = new Set<EntryId>();
  private readonly used = new Set<EntryId>();
  /** Objects of the operating points of a paper, in the order in which they came. */
  private readonly points = new Map<PaperPath, Set<ObjectId>>();
  /** Memberships that have ever said "in", in the order in which they first did. */
  private readonly included = new Set<ObjectId>();
  /** Papers of which something is there that this version does not understand. */
  private readonly unclear = new Set<PaperPath>();
  /** Every entry on a membership of a dataset, in the order of the acts. */
  private readonly memberEntries = new Map<ObjectId, StoredEntry[]>();
  /** What `view` has given since the last act; nobody changes it. */
  private readonly views = new Map<PaperPath, PaperView>();
  notUnderstood = 0;

  add(act: Act): void {
    this.views.clear();
    for (const entry of act.entries) this.addEntry(entry, act.number);
  }

  private addEntry(stored: StoredEntry, act: number): void {
    const before = this.bodies.get(stored.id);
    if (before && same(before, stored)) return;
    const unknown = before ? "two-bodies" : unknownIn(stored);
    if (!before) {
      this.bodies.set(stored.id, stored);
      this.acts.set(stored.id, act);
      this.order.set(stored.id, this.order.size);
    }
    const all = this.entries.get(stored.object) ?? [];
    this.entries.set(stored.object, all);
    // Only the object of a membership holds a space (`memberOf`): ids and names of fields have none.
    const [dataset, of] = stored.object.split(" ");
    if (of !== undefined) {
      const members = this.memberEntries.get(dataset) ?? [];
      this.memberEntries.set(dataset, members);
      members.push(stored);
    }
    if (unknown) {
      all.push({ unknown, stored });
      // Two bodies under one id: which one is meant is unknown for the objects of both.
      if (before && before.object !== stored.object)
        this.entries.get(before.object)!.push({ unknown, stored });
      this.notUnderstood++;
      for (const { object, body } of before ? [before, stored] : [stored]) {
        const paper = (body as { paper?: unknown } | null)?.paper;
        if (typeof paper !== "string") continue;
        this.unclear.add(paper);
        this.addPoint(paper, object);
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
    if (entry.kind === "result" || entry.kind === "reading")
      this.addPoint(entry.body.paper, entry.object);
  }

  private addPoint(paper: PaperPath, object: ObjectId): void {
    const points = this.points.get(paper) ?? new Set();
    this.points.set(paper, points.add(object));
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
    return unreplaced(this.of(object, kind));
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

  /** The memberships of a dataset, with a name for all of them together. */
  membership(dataset: ObjectId): Membership {
    const entries = this.memberEntries.get(dataset) ?? [];
    const papers = this.papersOf(dataset);
    const out = [...new Set(entries.map(({ object }) => object))].filter(
      (object) => {
        const paper = object.slice(memberOf(dataset, "").length);
        if (!paper.includes("/")) return false;
        const heads = this.heads(object, "member");
        // Two that contradict each other permit nothing: the way back is the same.
        return (
          this.member(dataset, paper).state !== "in" &&
          heads.length > 0 &&
          (heads.length > 1 || heads[0].body.state !== "undecided")
        );
      },
    );
    return {
      state: sha256Hex(
        JSON.stringify([dataset, ...entries.map(({ id }) => id)]),
      ),
      papers,
      out: {
        papers: out.map((object) => object.slice(memberOf(dataset, "").length)),
        points: papers.flatMap(({ paper }) =>
          this.view(paper).rows.filter(
            ({ object }) => !this.includes(dataset, object),
          ),
        ),
      },
    };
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
  /**
   * The results of an object that speak of this paper; without one, all. An entry that is not
   * understood can put an object under a second paper, which has nothing of the first.
   */
  private results(object: ObjectId, paper?: PaperPath): Result[] {
    return this.of(object, "result").filter(
      ({ body }) => paper === undefined || body.paper === paper,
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
        (object) => this.results(object, paper).length > 0,
      )
    );
  }

  /** What each run of a client has brought to a dataset and stands as it came. */
  runs(
    dataset: ObjectId,
  ): { client: string; run: string; readings: EntryId[] }[] {
    const readings = this.papersOf(dataset)
      .flatMap(({ paper }) => this.readings(paper))
      .filter(
        ({ id, object, body }) =>
          !this.dismissed.has(id) &&
          !this.used.has(id) &&
          !this.results(object, body.paper).length &&
          !this.locked(object) &&
          this.includes(dataset, object),
      )
      .sort((a, b) => this.acts.get(a.id)! - this.acts.get(b.id)!);
    const runs = new Map<
      string,
      { client: string; run: string; readings: EntryId[] }
    >();
    for (const { id, by, body } of readings) {
      if (by.kind !== "client") continue;
      const key = JSON.stringify([by.client, body.run]);
      const run = runs.get(key) ?? {
        client: by.client,
        run: body.run,
        readings: [],
      };
      runs.set(key, run);
      run.readings.push(id);
    }
    return [...runs.values()];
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
      unreplaced(this.results(object, paper))
        .filter((result) => !stands(result))
        .flatMap((removal) => [
          removal.body.point,
          // A removal stands for everything that it replaces, a contradiction included.
          ...this.history(object).flatMap((entry) =>
            "kind" in entry &&
            (entry.kind === "result" || entry.kind === "reading") &&
            entry.body.paper === paper &&
            entry.body.point &&
            removal.previous.includes(entry.id)
              ? [entry.body.point]
              : [],
          ),
        ]),
    );
    return [...dismissed, ...removed];
  }

  /** What an act on an operating point of this paper, or of any, would replace; null: nothing is there. */
  standing(object: ObjectId, paper?: PaperPath): Standing | null {
    const heads = unreplaced(this.results(object, paper));
    const results = heads.filter(stands);
    const reading =
      this.of(object, "reading")
        .filter(({ body }) => paper === undefined || body.paper === paper)
        .at(-1) ?? null;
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
      !this.results(object, body.paper).length
    );
  }

  view(paper: PaperPath): PaperView {
    const known = this.views.get(paper);
    if (known) return known;
    const view = this.viewOf(paper);
    this.views.set(paper, view);
    return view;
  }

  private viewOf(paper: PaperPath): PaperView {
    const rows: Row[] = [];
    const conflicts: PaperView["conflicts"] = [];
    const objects = [...(this.points.get(paper) ?? [])];
    for (const object of objects) {
      const standing = this.standing(object, paper);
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
    // Of what still stands, whatever its kind, the entry that came last.
    const shown: { entry: EntryId; snapshot: Snapshot }[] = [
      ...rows,
      ...conflicts.flatMap(({ results }) => results),
      ...waiting.map(({ entry, body: { snapshot } }) => ({ entry, snapshot })),
      ...(none ? [{ entry: none.id, snapshot: none.body.snapshot }] : []),
    ].sort((a, b) => this.order.get(a.entry)! - this.order.get(b.entry)!);
    return {
      paper,
      snapshot: shown.at(-1)?.snapshot ?? null,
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

  /** The point was not taken out of the dataset. */
  private includes(dataset: ObjectId, point: ObjectId): boolean {
    const object = memberOf(dataset, point);
    const heads = this.heads(object, "member");
    return (
      heads.length <= 1 &&
      heads[0]?.body.state !== "out" &&
      !this.locked(object)
    );
  }

  /** The view of a paper without the points that were taken out of the dataset. */
  shown(dataset: ObjectId, paper: PaperPath): PaperView {
    const view = this.view(paper);
    const inside = ({ object }: { object: ObjectId }) =>
      this.includes(dataset, object);
    return {
      ...view,
      rows: view.rows.filter(inside),
      conflicts: view.conflicts.filter(inside),
    };
  }

  toLookAt(dataset: ObjectId): PaperPath[] {
    return this.papersOf(dataset)
      .map(({ paper }) => this.shown(dataset, paper))
      .filter(
        (view) =>
          view.waiting.length > 0 || view.locked.length > 0 || isDoubtful(view),
      )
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
