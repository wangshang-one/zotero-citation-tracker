import {
  ENTRY_FORMAT,
  LABEL_LENGTH,
  PaperInputError,
  PaperStoreStopped,
  type ActAnswer,
  type Author,
  type DatasetBody,
  type Doubt,
  type Entry,
  type EntryId,
  type FaultReason,
  type FieldBody,
  type Held,
  type ObjectId,
  type OperatingPoint,
  type PaperEnvironment,
  type PaperNow,
  type PaperPath,
  type PaperStore,
  type PdfPages,
  type ReadingPort,
  type ResultBody,
  type SaveResult,
  type StoredEntry,
  type Submission,
  type SubmitAnswer,
  type Value,
  type Values,
} from "./contract";
import { contradictions, inspect, valueFault } from "./inspect";
import { openPaperFiles, stoppedBy, type PaperFiles } from "./paperFiles";
import {
  memberOf,
  PaperModel,
  type Reading,
  type StandingResult,
} from "./paperModel";
import {
  copy,
  isDatasetBody,
  isFieldBody,
  isMemberBody,
  isPaperPath,
  isPoint,
  isSnapshot,
  isSubmission,
  same,
} from "./shapes";
import { COMPUTED_WITH, convert, unitFactor } from "./values";

/** Opens the data of papers. Every rejection is a `PaperStoreStopped`. */
export async function openPaperStore(
  env: PaperEnvironment,
): Promise<PaperStore> {
  const files = await openPaperFiles(env);
  const model = new PaperModel();
  for (const act of files.acts) model.add(act);
  return createStore(env, files, model);
}

const wrong = (what: string): never => {
  throw new PaperInputError(what);
};

type Draft = {
  [Kind in Entry["kind"]]: {
    kind: Kind;
    object: ObjectId | null;
    previous?: EntryId[];
    body: Extract<Entry, { kind: Kind }>["body"];
  };
}[Entry["kind"]];

function createStore(
  env: PaperEnvironment,
  files: PaperFiles,
  model: PaperModel,
): PaperStore {
  let last = files.acts.length;
  let stopped: PaperStoreStopped | undefined;
  const listeners = new Set<() => void>();
  let closing: Promise<void> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const open = () => {
    if (closing) throw new Error("The data of papers are closed");
  };
  /** One act after the other: what one decides on is what the one before has left. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = queue.then(() => {
      // Another act has failed; this one was not begun.
      if (stopped) throw new PaperStoreStopped(stopped.reason, stopped.message);
      return work();
    });
    queue = turn.catch(() => {});
    return turn;
  }
  async function act<T>(work: () => Promise<T>): Promise<T> {
    open();
    return inTurn(work);
  }
  /** A copy, so that nobody outside can change what is kept here. */
  async function read<T>(work: () => T): Promise<T> {
    open();
    return copy(work());
  }

  function tell(): void {
    for (const listener of [...listeners])
      try {
        listener();
      } catch {
        // An act does not depend on who watches.
      }
  }

  async function write(by: Author, drafts: Draft[]): Promise<StoredEntry[]> {
    const at = new Date(env.now()).toISOString();
    const entries = drafts.map(({ kind, object, previous = [], body }) => {
      const id = env.randomId();
      return copy({
        id,
        kind,
        // A dismissal is about nothing that lasts; its object is itself.
        object: object ?? (kind === "dismiss" ? id : env.randomId()),
        previous,
        at,
        by,
        format: ENTRY_FORMAT,
        body,
      });
    });
    const next = { number: last + 1, entries };
    try {
      await files.write(next);
    } catch (error) {
      // What is on the disk is known again only after a new opening.
      stopped = stoppedBy(error, true);
      tell();
      throw stopped;
    }
    last = next.number;
    model.add(next);
    tell();
    return entries;
  }
  const byUser = (...drafts: Draft[]) => write({ kind: "user" }, drafts);

  const free = (object: ObjectId) => {
    if (model.locked(object))
      wrong("Something of it is of another version of the program");
  };
  const ids = (entries: { id: EntryId }[]) => entries.map(({ id }) => id);

  /** An act of the user on a paper, if it is still as the user has seen it. */
  function onSeen(
    { paper, state }: { paper: PaperPath; state: string },
    work: () => Promise<unknown>,
  ): Promise<ActAnswer> {
    return act(async () => {
      if (!isPaperPath(paper)) wrong("Not a paper");
      const view = model.view(paper);
      if (view.state !== state) return copy({ kind: "changed", view });
      await work();
      return copy({ kind: "saved", view: model.view(paper) });
    });
  }

  function knownDataset(object: ObjectId): void {
    if (!model.datasets().some((dataset) => dataset.object === object))
      wrong("Not a dataset");
    free(object);
  }

  return {
    notices: copy({ ...files.notices, notUnderstood: model.notUnderstood }),

    fields: () => read(() => model.fields()),
    saveField: (object, body) =>
      act(async () => {
        if (!isFieldBody(body)) wrong("Not a field");
        if (object !== null) {
          const fields = model.fields();
          if (!Object.hasOwn(fields, object)) wrong("Not a field");
          free(object);
          if (
            (COMPUTED_WITH.includes(object) || model.usesField(object)) &&
            !keepsMeaning(fields[object], body)
          )
            wrong("A field that is used keeps its meaning");
        }
        const previous =
          object === null ? [] : ids(model.heads(object, "field"));
        const [entry] = await byUser({ kind: "field", object, previous, body });
        return entry.object;
      }),

    datasets: () => read(() => model.datasets()),
    saveDataset: (object, body) =>
      act(async () => {
        if (!isDatasetBody(body)) wrong("Not a dataset");
        checkDataset(body, model.fields());
        if (object !== null) knownDataset(object);
        const previous =
          object === null ? [] : ids(model.heads(object, "dataset"));
        const [entry] = await byUser({
          kind: "dataset",
          object,
          previous,
          body,
        });
        return entry.object;
      }),
    setMembers: (dataset, members, seen) =>
      act(async () => {
        knownDataset(dataset);
        const drafts = members.map(({ of, body }): Draft => {
          if (!isMemberBody(body)) wrong("Not a membership");
          if (!isPaperPath(of) && !model.standing(of))
            wrong("Neither a paper nor a point");
          const object = memberOf(dataset, of);
          free(object);
          const previous = ids(model.heads(object, "member"));
          return { kind: "member", object, previous, body };
        });
        if (new Set(members.map(({ of }) => of)).size !== members.length)
          wrong("The same one twice");
        if (seen !== undefined && seen !== model.membership(dataset).state)
          return "changed" as const;
        if (drafts.length) await byUser(...drafts);
        return "saved" as const;
      }),
    papersOf: (dataset) => read(() => model.papersOf(dataset)),

    paper: (path) => read(() => model.view(path)),
    rows: (dataset) => read(() => model.rows(dataset)),
    toLookAt: (dataset) => read(() => model.toLookAt(dataset)),
    membership: (dataset) => read(() => model.membership(dataset)),
    runs: (dataset) => read(() => model.runs(dataset)),
    holdings: (papers) =>
      read(() =>
        Object.fromEntries(
          papers.map((paper) => [
            paper,
            model.isUntouched(paper)
              ? "untouched"
              : model.holds(paper)
                ? "data"
                : "emptied",
          ]),
        ),
      ),
    failed: () => stopped?.reason ?? null,
    watch(listener) {
      // Each call is one of its own, also with a function that watches already.
      const own = () => listener();
      listeners.add(own);
      return () => void listeners.delete(own);
    },
    history: (object) => read(() => model.history(object)),

    saveResult: (change) =>
      onSeen(change, async () => {
        await byUser(resultOf(change, model));
      }),
    check: (change) =>
      onSeen(change, async () => {
        const { object, paper } = change;
        free(object);
        const row = model.view(paper).rows.find((one) => one.object === object);
        if (!row) return wrong("Not a point of this paper");
        if (row.state === "checked") return;
        const { heads, results, reading } = model.standing(object, paper)!;
        await byUser({
          kind: "result",
          object,
          previous: heads.length ? ids(heads) : [reading!.id],
          body: {
            paper,
            snapshot: row.snapshot,
            point: row.point,
            checked: true,
            doubts: [],
            readings: results.length ? results[0].body.readings : [reading!.id],
          },
        });
      }),
    dismiss: (readings) =>
      act(async () => {
        for (const id of readings) {
          const reading = model.reading(id);
          if (reading) free(reading.object);
          else wrong("Not a reading");
        }
        const open = [...new Set(readings)].filter(
          (id) => !model.isDismissed(id),
        );
        if (open.length)
          await byUser({
            kind: "dismiss",
            object: null,
            body: { readings: open },
          });
      }),

    readings: (client) => portFor(client),

    close: () =>
      (closing ??= queue.then(
        () => files.close(),
        () => files.close(),
      )),
  };

  function portFor(client: string): ReadingPort {
    if (typeof client !== "string" || !client) wrong("A client has a name");
    return {
      fields: () => read(() => model.fields()),
      datasets: () => read(() => model.datasets()),
      papers: (dataset) =>
        read(() =>
          model
            .papersOf(dataset)
            .map(({ paper }) => ({ paper, ...model.progress(dataset, paper) })),
        ),
      members: (dataset) => {
        open();
        return [...model.members(dataset)].map(([paper, pdfs]) =>
          copy({ paper, pdfs }),
        );
      },
      isDuplicate: (paper, twins) => read(() => isDuplicate(paper, twins)),
      submit: async (submission, now) => {
        if (!isSubmission(submission)) wrong("Not a submission");
        const sent = copy(submission);
        return act(() => submit(client, sent, now));
      },
    };
  }

  function isDuplicate(paper: PaperPath, twins: PaperPath[]): boolean {
    return !model.holds(paper) && twins.some((twin) => model.holds(twin));
  }

  async function submit(
    client: string,
    submission: Submission,
    now: PaperNow,
  ): Promise<SubmitAnswer> {
    const { paper, run, guide, points } = submission;
    const refusal = (reason: FaultReason): SubmitAnswer => ({
      kind: "refused",
      faults: [{ point: null, field: null, reason }],
    });
    const named = model.members().get(paper);
    if (!named) return refusal("not-a-member");
    const first = model
      .submissions(paper, client)
      .find((readings) => isSame(submission, readings));
    if (first)
      return copy({
        kind: "taken",
        readings: first.map(answered),
        waits: !first[0].body.enters,
      });

    if (isDuplicate(paper, now.twins)) return refusal("duplicate");

    const fields = model.fields();
    const pages = named.map(
      (pdf): PdfPages =>
        now.pages.find((one) => same(one.pdf, pdf)) ?? {
          pdf,
          pages: [],
          given: [],
        },
    );
    const { faults, doubts } = inspect(points, pages, fields);
    if (run.length > LABEL_LENGTH || guide.length > LABEL_LENGTH)
      faults.push({ point: null, field: null, reason: "too-long" });
    const refused = model.refused(paper);
    if (!points.length && refused.includes(null))
      faults.push({ point: null, field: null, reason: "refused-by-user" });
    for (const [point, { values }] of points.entries())
      if (
        refused.some(
          (other) => other && sameValues(values, other.values, fields),
        )
      )
        faults.push({ point, field: null, reason: "refused-by-user" });
    if (faults.length) return { kind: "refused", faults };

    const enters = model.isUntouched(paper);
    const drafts = (points.length ? points : [null]).map(
      (point, index): Draft => ({
        kind: "reading",
        object: null,
        body: {
          paper,
          snapshot: now.snapshot,
          point,
          doubts: doubts[index],
          run,
          guide,
          enters,
        },
      }),
    );
    if (!now.admitted()) return refusal("not-a-member");
    const entries = await write({ kind: "client", client }, drafts);
    return copy({
      kind: "taken",
      readings: (entries as Reading[]).map(answered),
      waits: !enters,
    });
  }
}

const answered = ({ id, object, body: { doubts } }: Reading) => ({
  entry: id,
  object,
  doubts,
});

/** The client does not send the printed labels, and a file that has gone gives none. */
const withoutLabels = (point: OperatingPoint | null) =>
  point && {
    ...point,
    values: Object.fromEntries(
      Object.entries(point.values).map(([id, held]) => [
        id,
        { ...held, place: held.place && { ...held.place, label: null } },
      ]),
    ),
  };
function isSame(
  { run, guide, points }: Submission,
  readings: Reading[],
): boolean {
  const { body } = readings[0];
  return (
    body.run === run &&
    body.guide === guide &&
    same(
      (points.length ? points : [null]).map(withoutLabels),
      readings.map((reading) => withoutLabels(reading.body.point)),
    )
  );
}

/* ----------------------------------------------- what the user may save --- */

function keepsMeaning(before: FieldBody, after: FieldBody): boolean {
  const [a, b] = [before.type, after.type];
  return (
    before.meaning === after.meaning &&
    a.kind === b.kind &&
    (a.kind !== "number" || (b as typeof a).quantity === a.quantity) &&
    (a.kind !== "choice" ||
      a.choices.every((choice) => (b as typeof a).choices.includes(choice)))
  );
}

function checkDataset(
  { fields: columns, chart }: DatasetBody,
  fields: Record<ObjectId, FieldBody>,
): void {
  const known = (id: ObjectId) => Object.hasOwn(fields, id);
  if (!columns.every(known) || new Set(columns).size !== columns.length)
    wrong("A column that is no field, or twice");
  if (!chart) return;
  if (
    (chart.x !== "year" &&
      (!columns.includes(chart.x) || fields[chart.x].type.kind !== "number")) ||
    !columns.includes(chart.y)
  )
    wrong("An axis that is no number column");
  const { type } = fields[chart.y];
  if (
    type.kind !== "number" ||
    (chart.unit === null
      ? type.quantity !== "plain"
      : unitFactor(chart.unit, type.quantity) === null)
  )
    wrong("An axis with a unit of another quantity");
  if (chart.group !== null) {
    const kind = known(chart.group) ? fields[chart.group].type.kind : null;
    if (kind !== "text" && kind !== "choice")
      wrong("A group that is no choice or text field");
  }
}

/** A correction, a point by hand or a removal (decision 11). */
function resultOf(change: SaveResult, model: PaperModel): Draft {
  const {
    paper,
    object,
    uses,
    taken,
    confirmed = [],
    chosen,
    snapshot,
    point,
  } = change;
  if (!isSnapshot(snapshot)) wrong("Not the data of a paper");
  const fields = model.fields();
  if (point !== "removed") {
    if (!isPoint(point)) wrong("Not a point");
    for (const [id, { value }] of Object.entries(point.values))
      if (!Object.hasOwn(fields, id) || valueFault(value, fields[id]))
        wrong(`Not a value of the field ${id}`);
  }
  const view = model.view(paper);
  const free = (id: ObjectId) => {
    if (view.locked.includes(id))
      wrong("Something of it is of another version of the program");
  };
  const used = view.waiting.find(({ entry }) => entry === uses);
  if (uses !== undefined && (!used?.body.point || used.object === object))
    wrong("Not a reading that waits");
  if (used) free(used.object);
  if (point === "removed" ? taken || confirmed.length : taken && !used)
    wrong("Nothing that fields could be taken for");
  if (point !== "removed") {
    for (const id of taken ?? [])
      if (
        !Object.hasOwn(point.values, id) ||
        !Object.hasOwn(used!.body.point!.values, id) ||
        !same(point.values[id], used!.body.point!.values[id])
      )
        wrong(`Not as the reading has it: ${id}`);
    for (const id of confirmed)
      if (!Object.hasOwn(point.values, id) || !point.values[id].place)
        wrong(`No place to confirm: ${id}`);
  }
  let previous: EntryId[] = [];
  let readings: EntryId[] = [];
  let before: { point: OperatingPoint; doubts: Doubt[]; checked: boolean }[] =
    [];
  let selected: StandingResult["body"] | undefined;
  if (object !== null) {
    free(object);
    const shown =
      view.rows.some((row) => row.object === object) ||
      view.waiting.some((waiting) => waiting.object === object) ||
      view.conflicts.some((conflict) => conflict.object === object);
    const standing = shown ? model.standing(object, paper) : null;
    if (!standing) return wrong("Not a point of this paper");
    const { heads, results, reading } = standing;
    if (heads.length > 1 && point !== "removed" && chosen === undefined)
      wrong("Choose a result of this contradiction");
    if (heads.length) {
      previous = heads.map(({ id }) => id);
      readings = heads.flatMap(({ body }) => body.readings);
      before = results.map(({ body }) => body);
      if (heads.length > 1)
        selected = results.find(({ id }) => id === chosen)?.body;
    } else {
      const { point: read, doubts } = reading!.body;
      previous = readings = [reading!.id];
      before = [{ point: read!, doubts, checked: false }];
    }
  }
  if (uses !== undefined) readings = [...readings, uses];
  readings = [...new Set(readings)];

  const save = (body: ResultBody): Draft => ({
    kind: "result",
    object,
    previous,
    body,
  });
  if (chosen !== undefined) {
    if (
      !selected ||
      uses !== undefined ||
      confirmed.length ||
      !same(selected.point, point)
    )
      return wrong("Not a result of this contradiction as it stands");
    // That one entry as it stands, and nothing of another one with the same point. The
    // readings of the others wait no more either: their own entries have used them.
    const { checked, doubts } = selected;
    return save({
      paper,
      snapshot,
      point: selected.point,
      checked,
      doubts,
      readings: selected.readings,
    });
  }
  if (point === "removed") {
    const removed = before.at(-1);
    if (!removed) return wrong("Nothing to remove");
    return save({
      paper,
      snapshot,
      removed: true,
      point: removed.point,
      readings,
    });
  }
  const reading = used && {
    point: used.body.point!,
    doubts: used.body.doubts,
    checked: false,
  };
  const checked =
    !used && (object === null || before.every((source) => source.checked));
  const values: Values = {};
  const doubts: Doubt[] = [];
  const open = contradictions(point.values, fields);
  for (const [id, held] of Object.entries(point.values)) {
    const sources = !reading
      ? before
      : !taken
        ? [...before, reading]
        : taken.includes(id)
          ? [reading]
          : before;
    const from = sources.flatMap((source) =>
      Object.hasOwn(source.point.values, id)
        ? [{ held: source.point.values[id], source }]
        : [],
    );
    const equal = from.filter((one) => same(one.held.value, held.value));
    const untouched = equal.find((one) => same(one.held.place, held.place));
    // The mark of a place changes only by `confirmed`, whatever the caller says of it.
    values[id] = confirmed.includes(id)
      ? { value: held.value, place: held.place }
      : untouched
        ? untouched.held
        : withPlace(
            held,
            from.map((one) => one.held),
          );
    // What becomes of its place changes nothing that was found about a value.
    const kept = untouched ?? equal[0];
    if (checked || !kept) continue;
    // A contradiction is between two values: it goes when the other one was corrected.
    doubts.push(
      ...kept.source.doubts.filter(
        ({ field, reason }) =>
          field === id && (reason !== "contradiction" || open.includes(id)),
      ),
    );
  }
  return save({
    paper,
    snapshot,
    point: { ...point, values },
    checked,
    doubts,
    readings,
  });
}

/** The place of a value that the user has changed is still that of the earlier one. */
function withPlace({ value, place }: Held, earlier: Held[]): Held {
  return place && earlier.some((held) => same(held.place, place))
    ? { value, place, placeOfEarlier: true }
    : { value, place };
}

/** Equal but for the client, the run and the spelling of units (decision 12). */
function sameValues(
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
function sameValue(a: Value, b: Value, field: FieldBody): boolean {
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
