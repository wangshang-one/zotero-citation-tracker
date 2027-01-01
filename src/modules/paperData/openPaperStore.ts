import {
  ENTRY_FORMAT,
  FIRST_FIELDS,
  extractOf,
  missingOf,
  readBy,
  type AdditionEntry,
  type Fault,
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
  sameAsks,
  PaperModel,
  type Reading,
  type StandingResult,
} from "./paperModel";
import {
  copy,
  isAsks,
  isDatasetBody,
  isFieldBody,
  isMemberBody,
  isPaperPath,
  isPoint,
  isSnapshot,
  isSubmission,
  isSource,
  sameFile,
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

  async function write(
    by: Author,
    drafts: Draft[],
    dataset?: ObjectId,
  ): Promise<StoredEntry[]> {
    const at = new Date(env.now()).toISOString();
    const entries = drafts.map(({ kind, object, previous = [], body }) => {
      const id = env.randomId();
      return copy({
        id,
        kind,
        // Dismissals and additions each stand on their own.
        object:
          object ??
          (kind === "dismiss" || kind === "addition" ? id : env.randomId()),
        previous,
        at,
        by,
        ...(dataset && { dataset }),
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
            (Object.hasOwn(FIRST_FIELDS, object) &&
              fields[object].group !== body.group) ||
            ((COMPUTED_WITH.includes(object) || model.usesField(object)) &&
              !keepsMeaning(fields[object], body))
          )
            wrong("A field that is used keeps its meaning");
        }
        const previous =
          object === null ? [] : ids(model.heads(object, "field"));
        const [entry] = await byUser({ kind: "field", object, previous, body });
        return entry.object;
      }),

    datasets: () => read(() => model.datasets()),
    saveDataset: (object, body, keepAsks = false) =>
      act(async () => {
        if (object !== null) {
          knownDataset(object);
          if (keepAsks) {
            const current = model.dataset(object)!;
            const { reads: _reads, extract: _extract, ...editable } = body;
            body = {
              ...editable,
              ...(current.reads && { reads: current.reads }),
              extract: current.extract ?? extractOf(current),
            };
          }
        }
        if (!isDatasetBody(body)) wrong("Not a dataset");
        checkDataset(body, model.fields());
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
    setMembers: (dataset, members, seen, asks) =>
      act(async () => {
        knownDataset(dataset);
        const drafts = members.map(({ of, body }): Draft => {
          if (!isMemberBody(body)) wrong("Not a membership");
          if (!isPaperPath(of) && !model.standing(of))
            wrong("Neither a paper nor a point");
          const object = memberOf(dataset, of);
          free(object);
          const previous = ids(model.heads(object, "member"));
          return {
            kind: "member",
            object,
            previous,
            body:
              body.state === "in"
                ? { state: "in", ...(body.always && { always: true }) }
                : body,
          };
        });
        if (new Set(members.map(({ of }) => of)).size !== members.length)
          wrong("The same one twice");
        if (seen !== undefined && seen !== model.membership(dataset).state)
          return "changed" as const;
        if (asks !== undefined) {
          if (!isAsks(asks)) wrong("Invalid reading choices");
          const current = model.dataset(dataset)!;
          const body = { ...current, ...asks };
          checkDataset(body, model.fields());
          if (!sameAsks(current, body))
            drafts.unshift({
              kind: "dataset",
              object: dataset,
              previous: ids(model.heads(dataset, "dataset")),
              body,
            });
        }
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
            asked: Object.keys(row.known),
            checked: true,
            doubts: [],
            readings: results.length ? results[0].body.readings : [reading!.id],
          },
        });
      }),
    dismiss: (readings) =>
      act(async () => {
        const open = [...new Set(readings)].filter((id) => {
          const reading = model.reading(id);
          if (reading) {
            if (model.hasResult(reading)) return false;
            free(reading.object);
          } else if (model.heads(id, "addition").length) free(id);
          else wrong("Not a reading");
          return !model.isDismissed(id);
        });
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
      papers: (dataset, inventory) =>
        read(() =>
          model.papersOf(dataset).map(({ paper }) => ({
            paper,
            ...model.progress(
              dataset,
              paper,
              inventory?.get(paper) ?? (inventory ? [] : undefined),
            ),
          })),
        ),
      members: (dataset) => {
        open();
        return copy(model.members(dataset));
      },
      ruleOf: (dataset) => {
        open();
        return copy(model.ruleOf(dataset));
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
    const { dataset, paper, run, guide, points, additions } = submission;
    const refusal = (reason: FaultReason): SubmitAnswer => ({
      kind: "refused",
      faults: [{ point: null, field: null, reason }],
    });
    const member = model.member(dataset, paper);
    const rule = model.ruleOf(dataset);
    if (
      !rule ||
      member.state !== "in" ||
      !readBy(rule, { kind: now.kind, doi: now.snapshot.doi }, !!member.always)
    )
      return refusal("not-a-member");
    const first = model
      .submissions(paper, client)
      .find((entries) => isSame(submission, entries));
    if (first) return now.admitted() ? receipt(first) : refusal("not-a-member");

    if (isDuplicate(paper, now.twins)) return refusal("duplicate");

    const { seen, sources } = submission;
    if (
      seen.length !== now.pdfs.length ||
      !now.pdfs.every((pdf) => seen.some((file) => sameFile(file, pdf))) ||
      (!sources.length && (points.length || additions.length)) ||
      !sources.every(
        (source) =>
          isSource(source) && seen.some((file) => sameFile(file, source)),
      ) ||
      new Set(sources.map((file) => file.key)).size !== sources.length
    )
      return refusal("other-pdfs");
    const fresh = model.isNew(paper, seen);
    if (fresh && additions.length) return refusal("read-again");
    const fields = model.fields();
    const pages = sources.map(
      ({ key, md5 }): PdfPages =>
        now.pages.find((one) => sameFile(one.pdf, { key, md5 })) ?? {
          pdf: { key, md5 },
          pages: [],
          given: [],
        },
    );
    const { faults, doubts } = inspect(points, pages, fields);
    const asked = extractOf(model.dataset(dataset)!);
    const checkAnswers = (
      values: Values,
      wanted: string[],
      where: Pick<Fault, "point" | "addition">,
    ) => {
      for (const field of Object.keys(values)) {
        if (!Object.hasOwn(fields, field)) continue;
        if (!wanted.includes(field))
          faults.push({
            ...where,
            field,
            reason: asked.includes(field) ? "already-there" : "not-asked",
          });
      }
      for (const field of wanted)
        if (!Object.hasOwn(values, field))
          faults.push({ ...where, field, reason: "unanswered" });
    };
    for (const [point, { values }] of points.entries())
      checkAnswers(values, asked, { point });
    if (run.length > LABEL_LENGTH || guide.length > LABEL_LENGTH)
      faults.push({ point: null, field: null, reason: "too-long" });
    const refused = model.refused(paper);
    if (!points.length && !additions.length && refused.includes(null))
      faults.push({ point: null, field: null, reason: "refused-by-user" });
    for (const [point, { values }] of points.entries())
      if (
        refused.some(
          (other) => other && sameValues(values, other.values, fields),
        )
      )
        faults.push({ point, field: null, reason: "refused-by-user" });

    const drafts: Draft[] = [];
    const targets = new Set<ObjectId>();
    for (const [addition, { result, values }] of additions.entries()) {
      const where = { point: null, addition };
      const row = model
        .shown(dataset, paper)
        .rows.find((one) => one.object === result);
      if (!row || row.locked) {
        faults.push({ ...where, field: null, reason: "no-such-result" });
        continue;
      }
      const wanted = targets.has(result) ? [] : missingOf(row, asked);
      targets.add(result);
      if (!wanted.length && !Object.keys(values).length)
        faults.push({ ...where, field: null, reason: "already-there" });
      checkAnswers(values, wanted, where);
      const checked = inspect(
        [{ name: "", why: "other", values }],
        pages,
        fields,
        row.point.values,
      );
      faults.push(...checked.faults.map((fault) => ({ ...fault, ...where })));
      for (const [field, held] of Object.entries(values)) {
        if (
          Object.hasOwn(fields, field) &&
          model
            .additionsOf(result)
            .some(
              (one) =>
                model.isDismissed(one.id) &&
                Object.hasOwn(one.body.values, field) &&
                sameValue(
                  one.body.values[field].value,
                  held.value,
                  fields[field],
                ),
            )
        )
          faults.push({ ...where, field, reason: "refused-by-user" });
      }
      drafts.push({
        kind: "addition",
        object: null,
        body: {
          paper,
          result,
          values,
          asked: wanted,
          sources,
          seen,
          doubts: checked.doubts[0],
          run,
          guide,
        },
      });
    }
    if (faults.length) return { kind: "refused", faults };
    const replaces =
      fresh && sources.length
        ? model.replacements(paper, !!points.length)
        : null;
    const enters = model.isUntouched(paper) || replaces !== null;
    const readings = (points.length || additions.length ? points : [null]).map(
      (point, index): Draft => ({
        kind: "reading",
        object: null,
        body: {
          paper,
          snapshot: now.snapshot,
          asked,
          sources,
          seen,
          point,
          doubts: doubts[index],
          run,
          guide,
          enters,
          ...(replaces?.length && { replaces }),
        },
      }),
    );
    if (!now.admitted()) return refusal("not-a-member");
    return receipt(
      (await write(
        { kind: "client", client },
        [...readings, ...drafts],
        dataset,
      )) as Submitted[],
    );
  }
}

type Submitted = Reading | AdditionEntry;
function receipt(entries: Submitted[]): SubmitAnswer {
  const readings = entries.filter(
    (one): one is Reading => one.kind === "reading",
  );
  return copy({
    kind: "taken",
    readings: readings.map(({ id: entry, object, body }) => ({
      entry,
      object,
      doubts: body.doubts,
    })),
    additions: entries
      .filter((one) => one.kind === "addition")
      .map(({ id: entry, body }) => ({ entry, doubts: body.doubts })),
    waits: readings.some((one) => !one.body.enters),
  });
}

/** Printed page labels are supplied by the service, never the client. */
function isSame(
  { dataset, run, guide, points, additions, seen, sources }: Submission,
  entries: Submitted[],
): boolean {
  const withoutLabels = ({
    values,
    ...rest
  }: OperatingPoint | Submission["additions"][number]) => ({
    ...rest,
    values: Object.fromEntries(
      Object.entries(values).map(([id, held]) => [
        id,
        { ...held, place: held.place && { ...held.place, label: null } },
      ]),
    ),
  });
  const none = !points.length && !additions.length;
  if (entries.length !== (none ? 1 : points.length + additions.length))
    return false;
  return entries.every(({ body, dataset: original }, i) => {
    if (original !== undefined && original !== dataset) return false;
    if (
      body.run !== run ||
      body.guide !== guide ||
      !same(body.seen, seen) ||
      !same(body.sources, sources)
    )
      return false;
    if ("point" in body)
      return none
        ? body.point === null
        : !!body.point &&
            !!points[i] &&
            same(withoutLabels(body.point), withoutLabels(points[i]));
    const addition = additions[i - points.length];
    return (
      !!addition &&
      same(
        withoutLabels({ result: body.result, values: body.values }),
        withoutLabels(addition),
      )
    );
  });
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
  { fields: columns, chart, extract }: DatasetBody,
  fields: Record<ObjectId, FieldBody>,
): void {
  const known = (id: ObjectId) => Object.hasOwn(fields, id);
  if (!columns.every(known) || new Set(columns).size !== columns.length)
    wrong("A column that is no field, or twice");
  if (
    extract &&
    (!extract.every(known) || new Set(extract).size !== extract.length)
  )
    wrong("Invalid extraction fields");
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
  const row = view.rows.find((one) => one.object === object);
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
  // Compare the whole row, but leave untouched additions' doubts with them.
  if (row) before = [{ ...before[0], point: row.point }];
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
    return save({ ...selected, paper, snapshot });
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
  let unread = false;
  const beside = new Set<EntryId>();
  const asked = new Set(
    Object.keys(row?.known ?? before[0]?.point.values ?? {}),
  );
  const sourcesOf = row && model.sources(row);
  for (const [id, held] of Object.entries(point.values)) {
    const addition = sourcesOf?.get(id);
    if (
      addition &&
      same(held, addition.body.values[id]) &&
      !taken?.includes(id)
    ) {
      beside.add(addition.id);
      asked.delete(id);
      continue;
    }
    asked.add(id);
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
    if (
      held.value.kind === "not-reported" &&
      kept.source.doubts.some((doubt) => doubt.reason === "unread-pages")
    )
      unread = true;
    // A contradiction is between two values: it goes when the other one was corrected.
    doubts.push(
      ...kept.source.doubts.filter(
        ({ field, reason }) =>
          field === id && (reason !== "contradiction" || open.includes(id)),
      ),
    );
  }
  if (unread) doubts.push({ field: null, reason: "unread-pages" });
  return save({
    paper,
    snapshot,
    point: { ...point, values },
    asked: [...asked],
    beside: [...beside],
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
