import {
  FIRST_FIELDS,
  DEFAULT_RULE,
  extractOf,
  missingOf,
  placesOf,
  type AdditionEntry,
  type PaperMember,
  type KnownField,
  type Act,
  type Author,
  type DatasetBody,
  type Doubt,
  type Entry,
  type EntryId,
  type FieldBody,
  type Held,
  type MemberBody,
  type Membership,
  type ObjectId,
  type OpenAnswer,
  type OperatingPoint,
  type PaperPath,
  type PaperLook,
  type CollectionPath,
  type Values,
  type Value,
  type PaperView,
  type PdfFile,
  type Place,
  type ReadingBody,
  type ResultBody,
  type Row,
  type Rows,
  type Snapshot,
  type Source,
  type StoredEntry,
  type UnknownEntry,
  type WaitingReading,
} from "./contract";
import { convert } from "./values";
import { contradictions } from "./inspect";
import { sha256Hex } from "../syncHash";
import { same, unknownIn, versionOf } from "./shapes";

/** The desk needs the notice decided before rows are labelled with the survivor. */
export type DatasetRows = Rows & { merged?: PaperPath[] };

function needsMergeReview({ rows }: PaperView) {
  return (
    rows.some((row) => row.paper !== rows[0].paper) &&
    rows.some((row) => row.state !== "checked")
  );
}

type Of<Kind extends Entry["kind"]> = Extract<Entry, { kind: Kind }>;
export type Reading = Of<"reading">;
export type Result = Of<"result">;
export type StandingResult = Result & {
  body: Extract<ResultBody, { checked: boolean }>;
};

export const sameAsks = (a: DatasetBody, b: DatasetBody) =>
  same(a.collections ?? [], b.collections ?? []) &&
  same(a.reads ?? DEFAULT_RULE, b.reads ?? DEFAULT_RULE) &&
  same(extractOf(a), extractOf(b));

export function shownMember(
  paper: PaperPath,
  by: PaperMember["by"] | null,
  predecessors: PaperPath[],
) {
  return JSON.stringify([by, paper, ...predecessors.sort()]);
}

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
  private readonly additions = new Map<ObjectId, AdditionEntry[]>();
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
  private views = new Map<PaperPath, PaperView>();
  notUnderstood = 0;
  private service = false;
  private answer?: PaperLook;
  private groups = new Map<PaperPath, PaperPath[]>();

  /** Share the log indexes, never the views of another look. */
  project(answer?: PaperLook, service = false): PaperModel {
    if (!answer) return this;

    const look: PaperModel = Object.create(this);
    look.views = new Map();
    look.groups = new Map();
    look.answer = answer;
    look.service = service;
    for (const [path, place] of answer.places) {
      if (place.kind !== "merged") continue;
      const group = look.groups.get(place.into) ?? [place.into];
      group.push(path);
      look.groups.set(place.into, group);
    }
    return look;
  }
  destination(path: PaperPath) {
    const place = this.answer?.places.get(path);
    if (place?.kind === "gone" || (this.service && place?.kind === "unknown"))
      return null;
    return place?.kind === "merged" ? place.into : path;
  }
  addresses(paper: PaperPath) {
    if (this.destination(paper) !== paper) return [];
    return this.groups.get(paper) ?? [paper];
  }
  private pointsOf(paper: PaperPath) {
    const addresses = this.addresses(paper);
    const objects = addresses.flatMap((path) => [
      ...(this.points.get(path) ?? []),
    ]);
    if (addresses.length < 2) return objects;
    const first = (object: ObjectId) => {
      const entry = this.history(object)[0];
      return this.order.get("unknown" in entry ? entry.stored.id : entry.id)!;
    };
    return [...new Set(objects)].sort((a, b) => first(a) - first(b));
  }
  memberPaths(dataset: ObjectId) {
    const paths = (this.memberEntries.get(dataset) ?? []).map(({ object }) =>
      object.slice(memberOf(dataset, "").length),
    );
    return [...new Set(paths.filter((path) => path.includes("/")))];
  }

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
      for (const { kind, object, body } of before
        ? [before, stored]
        : [stored]) {
        const { paper, result } = (body ?? {}) as Record<string, unknown>;
        // It may hold what is missing in the result that it was made for.
        const target =
          kind === "addition" && typeof result === "string" ? result : null;
        if (target !== null)
          this.entries.set(target, [
            ...this.history(target),
            { unknown, stored },
          ]);
        if (typeof paper !== "string") continue;
        this.unclear.add(paper);
        this.addPoint(paper, target ?? object);
      }
      return;
    }
    const entry = stored as Entry;
    all.push(entry);
    if (entry.kind === "member" && entry.body.state === "in")
      this.included.add(entry.object);
    if (entry.kind === "addition") {
      const all = this.additions.get(entry.body.result) ?? [];
      all.push(entry);
      this.additions.set(entry.body.result, all);
      this.addPoint(entry.body.paper, entry.object);
    }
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
    for (const object of this.objects("field")) {
      const body = this.heads(object, "field").at(-1)!.body;
      const group = FIRST_FIELDS[object]?.group;
      fields[object] = group ? { ...body, group } : body;
    }
    return fields;
  }

  usesField(id: ObjectId): boolean {
    for (const all of this.entries.values())
      for (const entry of all)
        if (
          "kind" in entry &&
          (entry.kind === "addition"
            ? Object.hasOwn(entry.body.values, id)
            : (entry.kind === "reading" || entry.kind === "result") &&
              entry.body.point &&
              Object.hasOwn(entry.body.point.values, id))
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

  dataset(id: ObjectId) {
    return this.heads(id, "dataset").at(-1)?.body;
  }
  ruleOf(id: ObjectId) {
    const body = this.dataset(id);
    return body && !this.locked(id) ? (body.reads ?? DEFAULT_RULE) : null;
  }

  links(dataset?: ObjectId): CollectionPath[] {
    if (dataset !== undefined)
      return this.ruleOf(dataset)
        ? [...(this.dataset(dataset)?.collections ?? [])]
        : [];
    return [
      ...new Set(this.datasets().flatMap(({ object }) => this.links(object))),
    ];
  }

  shown(paper: PaperPath, by: PaperMember["by"] | null) {
    return shownMember(paper, by, this.addresses(paper).slice(1));
  }

  papersOf(
    dataset: ObjectId,
    collections = this.links(dataset),
  ): PaperMember[] {
    if (!this.ruleOf(dataset) || this.heads(dataset, "dataset").length !== 1)
      return [];

    const prefix = memberOf(dataset, "");
    const papers = new Map<PaperPath, PaperMember>();
    const blocked = new Set<PaperPath>();
    const out = new Set<PaperPath>();
    for (const path of this.memberPaths(dataset)) {
      const paper = this.destination(path);
      if (!paper) continue;
      const object = memberOf(dataset, path);
      const heads = this.heads(object, "member");
      if (heads.length !== 1 || this.locked(object)) blocked.add(paper);
      else if (heads[0].body.state === "out") out.add(paper);
    }
    for (const object of this.included) {
      if (!object.startsWith(prefix)) continue;
      const path = object.slice(prefix.length);
      const paper = this.destination(path);
      if (!paper || !paper.includes("/") || this.destination(paper) !== paper)
        continue;
      const body = this.member(dataset, path);
      if (
        !blocked.has(paper) &&
        body.state === "in" &&
        (!papers.has(paper) || body.always)
      )
        papers.set(paper, {
          paper,
          always: !!body.always,
          by: "itself",
          shown: this.shown(paper, "itself"),
        });
    }
    const wanted = new Set(collections);
    for (const [collection, paths] of this.answer?.linked ?? []) {
      if (!wanted.has(collection)) continue;
      const prefix = collection.split("/collections/")[0] + "/items/";
      for (const path of paths ?? []) {
        if (!path.startsWith(prefix)) continue;
        const paper = this.destination(path);
        if (
          !paper?.startsWith(prefix) ||
          this.destination(paper) !== paper ||
          papers.has(paper) ||
          blocked.has(paper) ||
          out.has(paper)
        )
          continue;
        papers.set(paper, {
          paper,
          always: false,
          by: "link",
          shown: this.shown(paper, "link"),
        });
      }
    }
    return [...papers.values()];
  }

  /** The memberships of a dataset, with a name for all of them together. */
  membership(dataset: ObjectId, collections?: CollectionPath[]): Membership {
    const entries = this.memberEntries.get(dataset) ?? [];
    // A rename leaves the token alone. Changing a rule and changing it back does not.
    const versions = this.of(dataset, "dataset");
    const settings = versions.findLast(
      (entry, i) => i === 0 || !sameAsks(entry.body, versions[i - 1].body),
    );
    const papers = this.papersOf(dataset, collections);
    const inside = new Set(papers.map(({ paper }) => paper));
    const out = new Set<PaperPath>();
    for (const path of this.memberPaths(dataset)) {
      const paper = this.destination(path);
      if (!paper || inside.has(paper)) continue;
      const heads = this.heads(memberOf(dataset, path), "member");
      // Two that contradict each other permit nothing: the way back is the same.
      if (
        heads.length > 1 ||
        (heads.length && heads[0].body.state !== "undecided")
      )
        out.add(paper);
    }
    const addresses = (paper: PaperPath) => [
      paper,
      ...this.addresses(paper).slice(1).sort(),
    ];
    return {
      state: sha256Hex(
        JSON.stringify([
          dataset,
          settings?.id,
          ...entries.map(({ id }) => id),
          papers.filter((one) => one.by === "itself").map((one) => one.shown),
          [...out].map(addresses),
        ]),
      ),
      papers,
      out: {
        papers: [...out],
        points: papers.flatMap(({ paper }) =>
          this.representatives(
            paper,
            this.all(paper).rows.filter(
              ({ object }) => !this.includes(dataset, object),
            ),
          ).map((row) => ({ ...row, paper })),
        ),
      },
    };
  }

  /** The papers that are in this dataset, or in any, each once. */
  members(dataset?: ObjectId): PaperMember[] {
    if (dataset !== undefined)
      return this.dataset(dataset) ? this.papersOf(dataset) : [];
    const members = new Map<PaperPath, PaperMember>();
    for (const { object } of this.datasets())
      for (const member of this.papersOf(object)) {
        if (!members.has(member.paper) || member.always)
          members.set(member.paper, member);
      }
    return [...members.values()];
  }

  private readings(paper: PaperPath): Reading[] {
    return this.pointsOf(paper).flatMap((object) =>
      this.of(object, "reading").filter(
        ({ body }) => this.destination(body.paper) === paper,
      ),
    );
  }
  /**
   * The results of an object that speak of this paper; without one, all. An entry that is not
   * understood can put an object under a second paper, which has nothing of the first.
   */
  private results(object: ObjectId, paper?: PaperPath): Result[] {
    return this.of(object, "result").filter(
      ({ body }) =>
        paper === undefined || this.destination(body.paper) === paper,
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
  additionsOf(object: ObjectId) {
    return this.additions.get(object) ?? [];
  }
  private submitted(paper: PaperPath): (Reading | AdditionEntry)[] {
    return [
      ...this.readings(paper),
      ...this.pointsOf(paper).flatMap((object) =>
        this.of(object, "addition").filter(
          (entry) => this.destination(entry.body.paper) === paper,
        ),
      ),
    ];
  }
  isNew(paper: PaperPath, pdfs: readonly PdfFile[]): boolean {
    const seen = new Set(
      this.submitted(paper).flatMap(
        ({ body }) => body.seen?.map((file) => file.md5) ?? [],
      ),
    );
    return pdfs.some((file) => !seen.has(file.md5));
  }

  /** Only the currently counting readings may be named by a reread. */
  replacements(paper: PaperPath, hasPoints: boolean): EntryId[] | null {
    const objects = this.pointsOf(paper);
    const datasets = this.datasets();
    if (
      this.addresses(paper).some((path) => this.unclear.has(path)) ||
      objects.some(
        (object) =>
          this.results(object, paper).length ||
          datasets.some(
            ({ object: dataset }) => !this.includes(dataset, object),
          ),
      ) ||
      this.submitted(paper).some((one) => this.dismissed.has(one.id))
    )
      return null;
    const { rows, nothing } = this.all(paper);
    if (!hasPoints && rows.length) return null;
    return [
      ...rows.map((row) => row.entry),
      ...(nothing ? [nothing.entry] : []),
    ];
  }

  /** A dismissed intermediate passes on only the edges of a counting successor. */
  private replaced(readings: Reading[]) {
    const hidden = new Set<EntryId>();
    for (const { id, body } of [...readings].reverse()) {
      if (body.enters && (!this.dismissed.has(id) || hidden.has(id)))
        for (const earlier of body.replaces ?? []) hidden.add(earlier);
    }
    return hidden;
  }

  isDismissed(id: EntryId): boolean {
    return this.dismissed.has(id);
  }

  /** The paper holds nothing at all yet: no reading, no result (decision 9). */
  isUntouched(paper: PaperPath): boolean {
    return (
      !this.pointsOf(paper).length &&
      !this.addresses(paper).some((path) => this.unclear.has(path))
    );
  }

  /** The paper has a result, a removed one included, or a reading that is not dismissed. */
  holds(paper: PaperPath): boolean {
    return (
      this.addresses(paper).some((path) => this.unclear.has(path)) ||
      this.readings(paper).some(({ id }) => !this.dismissed.has(id)) ||
      this.pointsOf(paper).some(
        (object) => this.results(object, paper).length > 0,
      )
    );
  }

  /** What each run of a client has brought to a dataset and stands as it came. */
  runs(
    dataset: ObjectId,
  ): { client: string; run: string; readings: EntryId[] }[] {
    const readings = this.papersOf(dataset)
      .flatMap(({ paper }) => {
        const { rows, waiting, nothing } = this.view(paper, dataset);
        const standing = new Set([...rows, ...waiting].map((one) => one.entry));
        if (nothing) standing.add(nothing.entry);
        for (const row of rows)
          for (const addition of this.sources(row).values())
            standing.add(addition.id);
        return this.submitted(paper).filter(
          ({ id, object }) =>
            standing.has(id) &&
            !this.locked(object) &&
            this.includes(dataset, object),
        );
      })
      .sort((a, b) => this.order.get(a.id)! - this.order.get(b.id)!);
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
  submissions(paper: PaperPath, client: string): (Reading | AdditionEntry)[][] {
    const acts = new Map<number, (Reading | AdditionEntry)[]>();
    for (const reading of this.submitted(paper)) {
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
    const removed = this.pointsOf(paper).flatMap((object) =>
      unreplaced(this.results(object, paper))
        .filter((result) => !stands(result))
        .flatMap((removal) => [
          removal.body.point,
          // A removal stands for everything that it replaces, a contradiction included.
          ...this.history(object).flatMap((entry) =>
            "kind" in entry &&
            (entry.kind === "result" || entry.kind === "reading") &&
            this.destination(entry.body.paper) === paper &&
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
        .filter(
          ({ body }) =>
            paper === undefined || this.destination(body.paper) === paper,
        )
        .at(-1) ?? null;
    const counts = heads.length
      ? results.length > 0
      : !!reading?.body.point && !this.dismissed.has(reading.id);
    return counts ? { heads, results, reading } : null;
  }

  hasResult({ id, object, body }: Reading): boolean {
    const paper = this.destination(body.paper);
    return (
      this.used.has(id) ||
      (paper !== null && this.results(object, paper).length > 0)
    );
  }

  private waits(reading: Reading): boolean {
    return (
      !reading.body.enters &&
      !this.dismissed.has(reading.id) &&
      !this.hasResult(reading)
    );
  }

  /** Keep the original address on each result for edits and undo. */
  all(paper: PaperPath): PaperView {
    const known = this.views.get(paper);
    if (known) return known;
    const view = this.viewOf(paper);
    this.views.set(paper, view);
    return view;
  }

  // Additions are independent entries. Keep the origin of each visible value
  // to carry just the untouched ones across a correction.
  private readonly origins = new WeakMap<Row, Map<ObjectId, AdditionEntry>>();
  sources(row: Row) {
    return this.origins.get(row)!;
  }

  /** The reading or addition each value of the row came from. */
  private readonly from = new WeakMap<Row, Record<ObjectId, EntryId>>();
  sourcesOf(row: Row) {
    return this.from.get(row)!;
  }

  private sourcesIn(id: EntryId): Source[] | undefined {
    const object = this.bodies.get(id)?.object;
    const entry = this.history(object ?? "").find(
      (one): one is Reading | AdditionEntry =>
        "kind" in one &&
        one.id === id &&
        (one.kind === "reading" || one.kind === "addition"),
    );
    return entry?.body.sources;
  }

  /** For an entry that does not name it: the newest that has the field on this file. */
  private inferredSource(
    { body, object, id }: RowSource,
    field: ObjectId,
    { pdf }: Place,
  ): EntryId | undefined {
    const readings = "readings" in body ? [...body.readings].reverse() : [id];
    // A check copies the value and its place. Dismissing the original run
    // later must not change the version on that saved value.
    const candidates = [
      ...readings.map((id) => this.reading(id)),
      ...this.additionsOf(object).slice().reverse(),
    ];
    return candidates.find((one) => {
      const held = (one &&
        ("values" in one.body ? one.body.values : one.body.point?.values))?.[
        field
      ];
      return (
        held &&
        placesOf(held).some((place) => same(place.pdf, pdf)) &&
        versionOf(one!.body.sources, pdf)
      );
    })?.id;
  }

  private rowOf(entry: RowSource): Row {
    const { body, object, id } = entry;
    const checked = "checked" in body && body.checked;
    const known: Record<string, KnownField> = Object.create(null);
    // Follow previous, never readings taken from another operating point.
    const chain = new Set([id]);
    for (const one of [...this.history(object)].reverse()) {
      if (
        !("kind" in one) ||
        !chain.has(one.id) ||
        (one.kind !== "reading" && one.kind !== "result")
      )
        continue;
      // A conflict was settled by one of its results, and the other says nothing of this one.
      if (one.previous.length < 2 || one.kind !== "result" || !askedOf(one))
        for (const previous of one.previous) chain.add(previous);
      for (const field of Object.keys(one.body.point?.values ?? {}))
        known[field] = "empty";
      if (one.kind === "result")
        for (const field of askedOf(one) ?? []) known[field] = "empty";
    }
    const values = { ...body.point.values };
    for (const [field, held] of Object.entries(values))
      known[field] = knownAs(held);
    const origins = new Map<string, AdditionEntry>();
    for (const one of this.additionsOf(object)) {
      if (
        one.body.paper !== body.paper ||
        this.dismissed.has(one.id) ||
        this.locked(one.object)
      )
        continue;
      const beside = "beside" in body && !!body.beside?.includes(one.id);
      if (this.order.get(one.id)! <= this.order.get(id)! && !beside) continue;
      for (const [field, held] of Object.entries(one.body.values)) {
        // Kept beside this entry, it gives way to nothing but the entry itself.
        if (
          beside
            ? Object.hasOwn(values, field) || body.asked?.includes(field)
            : known[field]
        )
          continue;
        origins.set(field, one);
        values[field] = held;
        known[field] = knownAs(held);
      }
    }
    const from: Record<ObjectId, EntryId> = {};
    const versions: Row["versions"] = {};
    const answerVersions: NonNullable<Row["answerVersions"]> = {};
    for (const [field, held] of Object.entries(values)) {
      const places = placesOf(held);
      if (!places.length) continue;
      const source =
        origins.get(field)?.id ??
        ("from" in body && body.from
          ? body.from[field]
          : this.inferredSource(entry, field, places[0]));
      if (source === undefined) continue;
      from[field] = source;
      const sources = this.sourcesIn(source);
      const found = places.map(({ pdf }) => versionOf(sources, pdf) ?? null);
      if (found[0] && found.every((version) => version === found[0]))
        versions[field] = found[0];
      if (held.value.kind === "open") answerVersions[field] = found;
    }
    const added = [...origins.keys()];
    const doubts: Doubt[] = [];
    const active = added.length ? contradictions(values, FIRST_FIELDS) : null;
    const collect = (from: Doubt[], owns: (field: string) => boolean) => {
      for (const doubt of from) {
        if (doubt.field !== null) {
          if (
            !owns(doubt.field) ||
            (doubt.reason === "contradiction" &&
              active &&
              !active.includes(doubt.field))
          )
            continue;
        } else if (
          doubt.reason === "unread-pages" &&
          !Object.keys(values).some(
            (field) =>
              owns(field) && values[field].value.kind === "not-reported",
          )
        )
          continue;
        if (!doubts.some((other) => same(doubt, other))) doubts.push(doubt);
      }
    };
    if (!checked) collect(body.doubts, (field) => !origins.has(field));
    for (const one of new Set(origins.values()))
      collect(one.body.doubts, (field) => origins.get(field) === one);
    const row: Row = {
      object,
      ...(this.locked(object) && { locked: true as const }),
      entry: id,
      paper: body.paper,
      snapshot: body.snapshot,
      point: { ...body.point, values },
      by: entry.by as Author,
      known,
      versions,
      ...(Object.keys(answerVersions).length && { answerVersions }),
      added,
      ...(checked && added.length ? { checkedBefore: true as const } : {}),
      state:
        checked && !added.length
          ? "checked"
          : doubts.length
            ? "doubtful"
            : "not-checked",
      doubts,
    };
    this.origins.set(row, origins);
    this.from.set(row, from);
    return row;
  }

  private viewOf(paper: PaperPath): PaperView {
    const rows: Row[] = [];
    const conflicts: PaperView["conflicts"] = [];
    const objects = this.pointsOf(paper);
    const readings = this.readings(paper);
    const hidden = this.replaced(readings);
    for (const object of objects) {
      const standing = this.standing(object, paper);
      if (!standing) continue;
      const { heads, results, reading } = standing;
      if (heads.length > 1)
        conflicts.push({
          object,
          results: results.map((one) => this.rowOf(one)),
          removed: results.length < heads.length,
        });
      else if (results.length) rows.push(this.rowOf(results[0]));
      else if (reading!.body.enters && !hidden.has(reading!.id))
        rows.push(this.rowOf(reading as RowSource));
    }
    const waiting: WaitingReading[] = readings
      .filter((reading) => this.waits(reading))
      .map(({ id, object, body, by }) => ({ entry: id, object, body, by }));
    const none = readings
      .filter(
        ({ id, body }) =>
          !body.point &&
          body.enters &&
          !this.dismissed.has(id) &&
          !hidden.has(id),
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
        JSON.stringify([
          paper,
          [...this.addresses(paper)].sort(),
          ...objects.map((object) =>
            this.history(object).map((entry) =>
              "unknown" in entry
                ? entry
                : [entry.id, this.dismissed.has(entry.id)],
            ),
          ),
        ]),
      ),
      rows,
      conflicts,
      waiting,
      nothing: none ? { entry: none.id, doubts: none.body.doubts } : null,
      locked,
    };
  }

  equals(paper: PaperPath, row: Row, rows = this.all(paper).rows) {
    if (!this.groups.has(paper)) return [row];
    const fields = this.fields();
    return rows.filter(
      (other) =>
        other === row ||
        (other.point.name === row.point.name &&
          sameValues(other.point.values, row.point.values, fields)),
    );
  }
  pointOwner(object: ObjectId) {
    const standing = this.standing(object);
    const path =
      standing?.results[0]?.body.paper ?? standing?.reading?.body.paper;
    return path && this.destination(path);
  }

  pointTargets(
    dataset: ObjectId,
    object: ObjectId,
    state: MemberBody["state"],
  ) {
    if (!this.groups.size || state === "in") return [object];
    const paper = this.pointOwner(object);
    if (!paper || !this.groups.has(paper)) return [object];
    const row = this.all(paper).rows.find((one) => one.object === object);
    if (!row) return [object];
    return this.equals(paper, row)
      .filter((one) => this.includes(dataset, one.object) === (state === "out"))
      .map((one) => one.object);
  }

  private representatives(paper: PaperPath, rows: Row[]) {
    if (!this.groups.has(paper)) return rows;
    const rank = (row: Row) =>
      row.state === "checked" ? 2 : row.by.kind === "user" ? 1 : 0;
    const hidden = new Set<Row>();
    for (const row of rows) {
      if (hidden.has(row)) continue;
      const group = this.equals(paper, row, rows);
      const best = group.reduce((a, b) => (rank(a) >= rank(b) ? a : b));
      for (const one of group) if (one !== best) hidden.add(one);
    }
    return rows.filter((row) => !hidden.has(row));
  }
  view(paper: PaperPath, dataset?: ObjectId): PaperView {
    const view = this.all(paper);
    if (dataset === undefined && !this.groups.has(paper)) return view;
    const inside = ({ object }: { object: ObjectId }) =>
      dataset === undefined || this.includes(dataset, object);
    const rows = this.representatives(paper, view.rows.filter(inside));
    return { ...view, rows, conflicts: view.conflicts.filter(inside) };
  }

  rows(dataset: ObjectId): DatasetRows {
    const shown = this.papersOf(dataset).map(({ paper }) =>
      this.view(paper, dataset),
    );
    const merged = shown.filter(needsMergeReview).map((view) => view.paper);
    return {
      ...(merged.length && { merged }),
      rows: shown.flatMap(({ paper, rows }) =>
        rows.map((row) => ({ ...row, paper })),
      ),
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

  toLookAt(dataset: ObjectId): PaperPath[] {
    return this.papersOf(dataset)
      .map(({ paper }) => this.view(paper, dataset))
      .filter(
        (view) =>
          needsMergeReview(view) ||
          view.waiting.length > 0 ||
          view.locked.length > 0 ||
          isDoubtful(view),
      )
      .map(({ paper }) => paper);
  }

  /** What an AI is told about a paper of a dataset. */
  progress(
    dataset: ObjectId,
    paper: PaperPath,
    pdfs?: readonly PdfFile[],
  ): {
    state:
      "no-pdf" | "to-complete" | "to-read" | "read" | "doubtful" | "checked";
    rows: Row[];
  } {
    const view = this.view(paper, dataset);
    const { rows } = view;
    const extract = extractOf(this.dataset(dataset)!);
    const state =
      pdfs && !pdfs.length
        ? "no-pdf"
        : pdfs && this.isNew(paper, pdfs)
          ? "to-read"
          : rows.some((row) => missingOf(row, extract).length)
            ? "to-complete"
            : isDoubtful(view)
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

const askedOf = (one: Result) => (stands(one) ? one.body.asked : undefined);

const knownAs = ({ value: { kind } }: Held): KnownField =>
  kind === "not-reported" || kind === "open" ? kind : "found";

/** Equal but for the client, the run and the spelling of units (decision 12). */
export function sameValues(
  a: Values,
  b: Values,
  fields: Record<ObjectId, FieldBody>,
): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (id) =>
        Object.hasOwn(b, id) &&
        Object.hasOwn(fields, id) &&
        sameValue(a[id].value, b[id].value, fields[id]),
    )
  );
}
export function sameValue(a: Value, b: Value, field: FieldBody): boolean {
  if (a.kind === "open" && b.kind === "open") {
    const within = (some: OpenAnswer[], all: OpenAnswer[]) =>
      some.every((one) =>
        all.some((other) => sameValue(one.value, other.value, field)),
      );
    return within(a.answers, b.answers) && within(b.answers, a.answers);
  }
  const [one, other] = [convert(a, field), convert(b, field)];
  if (!one || !other) return same(a, b);
  const near = (x?: number, y?: number) =>
    x === y ||
    (x !== undefined &&
      y !== undefined &&
      Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y)));
  return (
    one.sign === other.sign &&
    near(one.value, other.value) &&
    near(one.to, other.to)
  );
}
