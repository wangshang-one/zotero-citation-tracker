import {
  ENTRY_FORMAT,
  FIRST_FIELDS,
  doubtsOf,
  placesOf,
  withPlaces,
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
  type PaperLooks,
  type Row,
  type Values,
} from "./contract";
import { contradictions, inspect, valueFault } from "./inspect";
import { openPaperFiles, stoppedBy, type PaperFiles } from "./paperFiles";
import {
  memberOf,
  sameAsks,
  sameValues,
  sameValue,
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
import { COMPUTED_WITH, unitFactor } from "./values";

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
        by: kind === "member" ? { kind: "user" } : by,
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

  function kept(dataset: ObjectId, drafts: Draft[]): Draft[] {
    const addresses = new Set(
      drafts.flatMap(({ kind, body }) =>
        kind === "result" || kind === "reading" || kind === "addition"
          ? [body.paper]
          : [],
      ),
    );
    return [...addresses].map((path) => {
      const object = memberOf(dataset, path);
      free(object);
      return {
        kind: "member",
        object,
        previous: ids(model.heads(object, "member")),
        body: { state: "in", kept: true },
      };
    });
  }

  /** An act of the user on a paper, if it is still as the user has seen it. */
  function onSeen(
    {
      paper,
      state,
      dataset,
    }: { paper: PaperPath; state: string; dataset?: ObjectId },
    lookup: PaperLooks | undefined,
    /** "open": nothing was written, because a value of the result is. */
    work: (look: PaperModel, save: typeof byUser) => Promise<unknown>,
  ): Promise<ActAnswer> {
    return act(async () => {
      if (!isPaperPath(paper)) wrong("Not a paper");
      const answer = lookup?.([paper], dataset ? model.links(dataset) : [], [
        paper,
      ]);
      const look = model.project(answer);
      const view = look.view(paper);
      if (look.destination(paper) !== paper || view.state !== state)
        return copy({ kind: "changed", view });
      const answered = await work(look, (...drafts) => {
        if (
          dataset &&
          look
            .papersOf(dataset)
            .some((one) => one.paper === paper && one.by === "link")
        )
          drafts.push(...kept(dataset, drafts));
        return byUser(...drafts);
      });
      if (answered === "open") return copy({ kind: "open", view });
      return copy({ kind: "saved", view: model.project(answer).view(paper) });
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
            const {
              collections: _collections,
              reads: _reads,
              extract: _extract,
              ...editable
            } = body;
            body = {
              ...editable,
              ...(current.collections && { collections: current.collections }),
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
    setMembers: (dataset, members, seen, asks, lookup) =>
      act(async () => {
        knownDataset(dataset);
        if (asks !== undefined && !isAsks(asks))
          wrong("Invalid reading choices");
        const collections = asks?.collections ?? model.links(dataset);
        const paths = model.memberPaths(dataset);
        const requested = members.map(({ of }) => of).filter(isPaperPath);
        // A point can belong to a linked paper without a membership entry.
        const owners = members.flatMap(({ of }) => {
          if (isPaperPath(of)) return [];
          const owner = model.pointOwner(of);
          return owner ? [owner] : [];
        });
        const look = model.project(
          lookup?.(
            [...new Set([...paths, ...requested, ...owners])],
            collections,
            owners.length ? undefined : requested,
          ),
        );
        if (
          requested.some((path) => look.destination(path) !== path) ||
          (seen !== undefined && seen !== look.membership(dataset).state)
        )
          return "changed" as const;
        const projected = new Map(
          look.papersOf(dataset, collections).map((one) => [one.paper, one]),
        );
        for (const { of, shown } of members) {
          if (shown === undefined) continue;
          const paper = isPaperPath(of) ? of : look.pointOwner(of);
          if (
            !paper ||
            shown !== (projected.get(paper)?.shown ?? look.shown(paper, null))
          )
            return "changed" as const;
        }
        const points = new Set<ObjectId>();
        const expanded = members.flatMap(({ of, body }) => {
          if (!isMemberBody(body)) wrong("Not a membership");
          if (!isPaperPath(of)) {
            if (!model.standing(of)) wrong("Neither a paper nor a point");
            return look
              .pointTargets(dataset, of, body.state)
              .flatMap((object) => {
                if (points.has(object)) return [];
                points.add(object);
                return [{ of: object, body }];
              });
          }
          const addresses = look.addresses(of);
          const targets = addresses.filter(
            (path) =>
              body.state === "out" ||
              model.member(dataset, path).state === "in",
          );
          return targets.length
            ? targets.map((of) => ({ of, body }))
            : [{ of, body }];
        });
        const drafts = expanded.map(({ of, body }): Draft => {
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
        if (asks !== undefined) {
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
    papersOf: (dataset, lookup) =>
      read(() => model.project(lookup).papersOf(dataset)),

    paper: (path, lookup) => read(() => model.project(lookup).view(path)),
    rows: (dataset, lookup) => read(() => model.project(lookup).rows(dataset)),
    toLookAt: (dataset, lookup) =>
      read(() => model.project(lookup).toLookAt(dataset)),
    membership: (dataset, lookup, collections) =>
      read(() => model.project(lookup).membership(dataset, collections)),
    runs: (dataset, lookup) => read(() => model.project(lookup).runs(dataset)),
    holdings: (papers, lookup) =>
      read(() => {
        const look = model.project(lookup);
        return Object.fromEntries(
          papers.map((paper) => [
            paper,
            look.isUntouched(paper)
              ? "untouched"
              : look.holds(paper)
                ? "data"
                : "emptied",
          ]),
        );
      }),
    failed: () => stopped?.reason ?? null,
    watch(listener) {
      // Each call is one of its own, also with a function that watches already.
      const own = () => listener();
      listeners.add(own);
      return () => void listeners.delete(own);
    },
    history: (object) => read(() => model.history(object)),

    saveResult: (change, lookup) =>
      onSeen(change, lookup, async (look, save) => {
        const row = look
          .all(change.paper)
          .rows.find((one) => one.object === change.object);
        if (!row) return save(resultOf(change, look));
        return save(
          ...look
            .equals(change.paper, row)
            .map((other) =>
              resultOf(
                other === row
                  ? change
                  : correction(change, row, other, look.fields()),
                look,
              ),
            ),
        );
      }),
    check: (change, lookup) =>
      onSeen(change, lookup, async (look, save) => {
        const { object, paper } = change;
        free(object);
        const row = look.all(paper).rows.find((one) => one.object === object);
        if (!row) return wrong("Not a point of this paper");
        if (row.state === "checked") return;
        if (Object.values(row.point.values).some(isOpen)) return "open";
        const { heads, results, reading } = look.standing(object, paper)!;
        await save({
          kind: "result",
          object,
          previous: heads.length ? ids(heads) : [reading!.id],
          body: {
            paper: row.paper,
            snapshot: row.snapshot,
            point: row.point,
            asked: Object.keys(row.known),
            checked: true,
            doubts: [],
            readings: results.length ? results[0].body.readings : [reading!.id],
            from: look.sourcesOf(row),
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
      papers: (dataset, inventory, lookup) =>
        read(() => {
          const look = model.project(lookup, true);
          return look.papersOf(dataset).map(({ paper }) => ({
            paper,
            ...look.progress(
              dataset,
              paper,
              inventory?.get(paper) ?? (inventory ? [] : undefined),
            ),
          }));
        }),
      links: (dataset) => {
        open();
        return model.links(dataset);
      },
      members: (dataset, lookup) => {
        open();
        return copy(model.project(lookup, true).members(dataset));
      },
      ruleOf: (dataset) => {
        open();
        return copy(model.ruleOf(dataset));
      },
      isDuplicate: (paper, twins, lookup) =>
        read(() => isDuplicate(model.project(lookup, true), paper, twins)),
      submit: async (submission, now) => {
        if (!isSubmission(submission)) wrong("Not a submission");
        const sent = copy(submission);
        return act(() => {
          const paths = [sent.paper, ...now.twins];
          return submit(
            model.project(
              now.look?.([...new Set(paths)], model.links(sent.dataset), [
                sent.paper,
              ]),
              true,
            ),
            client,
            sent,
            now,
          );
        });
      },
    };
  }

  function isDuplicate(
    model: PaperModel,
    paper: PaperPath,
    twins: PaperPath[],
  ): boolean {
    return !model.holds(paper) && twins.some((twin) => model.holds(twin));
  }

  async function submit(
    model: PaperModel,
    client: string,
    submission: Submission,
    now: PaperNow,
  ): Promise<SubmitAnswer> {
    const { dataset, paper, run, guide, points, additions } = submission;
    const refusal = (reason: FaultReason): SubmitAnswer => ({
      kind: "refused",
      faults: [{ point: null, field: null, reason }],
    });
    const member = model.members(dataset).find((one) => one.paper === paper);
    const rule = model.ruleOf(dataset);
    if (
      !rule ||
      !member ||
      !readBy(rule, { kind: now.kind, doi: now.snapshot.doi }, !!member.always)
    )
      return refusal("not-a-member");
    const first = model
      .submissions(paper, client)
      .find((entries) => isSame(submission, entries));
    if (first) return now.admitted() ? receipt(first) : refusal("not-a-member");

    if (isDuplicate(model, paper, now.twins)) return refusal("duplicate");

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
        .view(paper, dataset)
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
          paper: row.paper,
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
    const entries = [...readings, ...drafts];
    if (member.by === "link") entries.push(...kept(dataset, entries));
    if (!now.admitted()) return refusal("not-a-member");
    return receipt(
      (await write({ kind: "client", client }, entries, dataset)).filter(
        (one) => one.kind !== "member",
      ) as Submitted[],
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
      .map(({ id: entry, body: { result, doubts } }) => ({
        entry,
        result,
        doubts,
      })),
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
        withPlaces(held, (place) => ({ ...place, label: null })),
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

/** Apply only the user's changes to a hidden equal result. */
function correction(
  change: SaveResult,
  shown: Row,
  other: Row,
  fields: Record<ObjectId, FieldBody>,
): SaveResult {
  const next = { ...change, object: other.object, snapshot: other.snapshot };
  if (change.point === "removed") return next;
  const values: Values = {};
  for (const [id, held] of Object.entries(change.point.values)) {
    if (change.taken?.includes(id)) {
      values[id] = held;
      continue;
    }
    const before = shown.point.values[id];
    const own = other.point.values[id];
    // An answer that was taken is here the equal one of its own open value.
    const answer =
      before && answerIn(before, held) >= 0 && own?.value.kind === "open"
        ? own.value.answers.find(({ value }) =>
            sameValue(value, held.value, fields[id]),
          )
        : undefined;
    const kept =
      own && [before?.value, own.value].some((one) => same(one, held.value));
    // What was said of a place is about the one that was shown.
    values[id] =
      answer ?? (kept ? own : { value: held.value, place: own?.place ?? null });
  }
  return {
    ...next,
    point: { ...other.point, name: change.point.name, values },
    confirmed: [],
  };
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
  const view = model.all(paper);
  const free = (id: ObjectId) => {
    if (view.locked.includes(id))
      wrong("Something of it is of another version of the program");
  };
  const row = view.rows.find((one) => one.object === object);
  const used = view.waiting.find(({ entry }) => entry === uses);
  if (uses !== undefined && (!used?.body.point || used.object === object))
    wrong("Not a reading that waits");
  if (used) free(used.object);
  if (
    point === "removed"
      ? uses !== undefined || taken || confirmed.length
      : taken && !used
  )
    wrong("Nothing that fields could be taken for");
  if (point !== "removed") {
    if (used && !taken) wrong("Without the fields that were taken");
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
  let before: {
    point: OperatingPoint;
    doubts: Doubt[];
    checked: boolean;
    from?: Record<ObjectId, EntryId>;
  }[] = [];
  const readingAsSource = ({ id, body: { point, doubts } }: Reading) => ({
    point: point!,
    doubts,
    checked: false,
    from: Object.fromEntries(
      Object.keys(point!.values).map((field) => [field, id]),
    ),
  });
  let original = paper;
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
    original = heads[0]?.body.paper ?? reading!.body.paper;
    if (heads.length > 1 && point !== "removed" && chosen === undefined)
      wrong("Choose a result of this contradiction");
    if (heads.length) {
      previous = heads.map(({ id }) => id);
      readings = heads.flatMap(({ body }) => body.readings);
      before = results.map(({ body }) => body);
      if (heads.length > 1)
        selected = results.find(({ id }) => id === chosen)?.body;
    } else {
      previous = readings = [reading!.id];
      before = [readingAsSource(reading!)];
    }
  }
  // Compare the whole row, but leave untouched additions' doubts with them.
  if (row)
    before = [
      {
        ...before[0],
        point: row.point,
        doubts: row.doubts,
        from: model.sourcesOf(row),
      },
    ];
  if (uses !== undefined) readings = [...readings, uses];
  readings = [...new Set(readings)];

  const save = (body: ResultBody): Draft => ({
    kind: "result",
    object,
    previous,
    body: { ...body, paper: original },
  });
  if (chosen !== undefined) {
    const shown = view.conflicts
      .find((conflict) => conflict.object === object)
      ?.results.find(({ entry }) => entry === chosen);
    if (
      !selected ||
      !shown ||
      uses !== undefined ||
      confirmed.length ||
      !same(shown.point, point)
    )
      return wrong("Not a result of this contradiction as it stands");
    const additions = new Set(model.sources(shown).values());
    const from = Object.entries(model.sourcesOf(shown)).filter(
      ([id]) => !shown.added.includes(id),
    );
    // That one entry as it stands, and nothing of another one with the same point. The
    // readings of the others wait no more either: their own entries have used them.
    return save({
      ...selected,
      paper,
      snapshot,
      asked: Object.keys(shown.known).filter((id) => !shown.added.includes(id)),
      from: Object.fromEntries(from),
      ...(additions.size && { beside: [...additions].map(({ id }) => id) }),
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
  const reading = used && readingAsSource(model.reading(used.entry)!);
  // Equal values do not tell which source was meant: the user has said it (O6).
  const sourceOf = (id: ObjectId) => {
    const source = taken?.includes(id) ? reading : before.at(0);
    return source && Object.hasOwn(source.point.values, id)
      ? { source, held: source.point.values[id] }
      : undefined;
  };
  const added = row && model.sources(row);
  const checked =
    !used &&
    (object === null || before.every((source) => source.checked)) &&
    !Object.entries(point.values).some(([id, held]) => {
      const from = sourceOf(id);
      // What nobody checked: an answer, and a value of an addition that goes over.
      return (
        from &&
        (answerIn(from.held, held) >= 0 ||
          (added?.has(id) &&
            same(from.held.value, held.value) &&
            !asItIs(from.held, held)))
      );
    });
  const values: Values = {};
  const origins: Record<ObjectId, EntryId> = {};
  const doubts: Doubt[] = [];
  const add = (doubt: Doubt) => {
    if (!doubts.some((other) => same(other, doubt))) doubts.push(doubt);
  };
  const open = contradictions(point.values, fields);
  let unread = false;
  const beside = new Set<EntryId>();
  const asked = new Set(
    Object.keys(row?.known ?? before[0]?.point.values ?? {}),
  );
  for (const [id, held] of Object.entries(point.values)) {
    const addition = added?.get(id);
    if (
      addition &&
      asItIs(addition.body.values[id], held) &&
      !taken?.includes(id)
    ) {
      beside.add(addition.id);
      asked.delete(id);
      continue;
    }
    asked.add(id);
    const from = sourceOf(id);
    const untouched = !!from && asItIs(from.held, held);
    const answer = from ? answerIn(from.held, held) : -1;
    const samePlace = !!held.place && same(from?.held.place, held.place);
    if (isOpen(held) && !untouched) wrong("An open value of no reading");
    if (held.place && !untouched && answer < 0 && !samePlace)
      wrong(`A place of no source: ${id}`);
    // The mark of a place changes only by `confirmed`, whatever the caller says of it.
    values[id] =
      untouched && !confirmed.includes(id)
        ? from.held
        : {
            value: held.value,
            place: held.place,
            ...(samePlace &&
              !confirmed.includes(id) && { placeOfEarlier: true as const }),
          };
    const origin = from?.source.from?.[id];
    if (
      origin !== undefined &&
      placesOf(held).length &&
      (untouched || answer >= 0 || samePlace)
    )
      origins[id] = origin;
    if (from && answer >= 0)
      doubtsOf(
        from.source.doubts.filter(({ field }) => field === id),
        answer,
      ).forEach(add);
    // What becomes of its place changes nothing that was found about a value.
    if (checked || !from || !same(from.held.value, held.value)) continue;
    if (
      held.value.kind === "not-reported" &&
      from.source.doubts.some((doubt) => doubt.reason === "unread-pages")
    )
      unread = true;
    // A contradiction is between two values: it goes when the other one was corrected.
    from.source.doubts
      .filter(
        ({ field, reason }) =>
          field === id && (reason !== "contradiction" || open.includes(id)),
      )
      .forEach(add);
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
    from: origins,
  });
}

const isOpen = ({ value }: Held) => value.kind === "open";

const asItIs = (a: Omit<Held, "placeOfEarlier">, b: Held) =>
  same(a.value, b.value) && same(a.place, b.place);

/** Which answer of this open value the other one is, with its place; -1: none. */
const answerIn = ({ value }: Held, held: Held) =>
  value.kind === "open"
    ? value.answers.findIndex((answer) => asItIs(answer, held))
    : -1;
