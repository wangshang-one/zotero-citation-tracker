import { assert } from "chai";
import {
  FIRST_FIELDS,
  PaperInputError,
  type DatasetBody,
  type FieldBody,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  PDF,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  environment,
  logText,
  now,
  uuid,
  open,
  point,
  prepared,
  rejection,
  resultEntry,
  savePoint,
  submission,
  submit,
} from "./paperDataFixtures";

describe("Paper data: user acts and heads", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("refuses stale check, correction, removal and new result when a different point of the paper changes", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    await submit(store, submission([point(), point("38", "Second")]));
    const shown = await store.paper(A);
    const first = shown.rows.find(({ point }) => point.name === "CW")!;
    const second = shown.rows.find(({ point }) => point.name === "Second")!;
    const check = await store.check({
      paper: A,
      state: shown.state,
      object: second.object,
    });
    assert.equal(check.kind, "saved");
    const subsequent = await logText(env);
    const latest = await store.paper(A);
    const base = {
      paper: A,
      state: shown.state,
      object: first.object,
      snapshot: SNAPSHOT,
    };
    const correction = point("16");
    for (const change of [
      () => store.check(base),
      () => store.saveResult({ ...base, point: correction }),
      () => store.saveResult({ ...base, point: "removed" }),
      () =>
        store.saveResult({
          ...base,
          object: null,
          point: point("20", "Hand", "output-power", null),
        }),
    ]) {
      assert.deepEqual(await change(), { kind: "changed", view: latest });
      assert.equal(await logText(env), subsequent);
    }
    assert.deepEqual(
      correction,
      point("16"),
      "the submitted edit is still available",
    );
    assert.lengthOf((await store.rows(dataset)).rows, 2);
  });

  it("a reading arriving after display cannot be included in a check or a correction", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    await submit(store);
    const seen = await store.paper(A);
    const [row] = seen.rows;
    const later = await submit(store, submission([point("38")], "later"));
    assert.isTrue(later.waits);
    const unchanged = await logText(env);
    const base = { paper: A, object: row.object, state: seen.state };
    assert.equal((await store.check(base)).kind, "changed");
    assert.equal(
      (
        await store.saveResult({
          ...base,
          snapshot: SNAPSHOT,
          point: point("92"),
          uses: later.readings[0].entry,
        })
      ).kind,
      "changed",
    );
    assert.equal(await logText(env), unchanged);
    const fresh = await store.paper(A);
    const answer = await store.check({ ...base, state: fresh.state });
    assert.equal(answer.kind, "saved");
    assert.lengthOf(answer.view.rows, 1);
    assert.deepEqual(answer.view.rows[0].point, row.point);
    assert.equal(answer.view.rows[0].state, "checked");
    assert.deepEqual(answer.view.rows[0].by, { kind: "user" });
    assert.deepEqual(answer.view.rows[0].doubts, []);
    assert.deepEqual(answer.view.waiting, fresh.waiting);
    const saved = (await acts(env)).at(-1)!.entries;
    assert.lengthOf(saved, 1);
    assert.deepInclude(saved[0].body, { point: row.point, checked: true });
  });

  it("refuses a point without a chosen head and resolves the entire conflict with a choice", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [original] = (await savePoint(store)).rows;
    const number = (await acts(env)).at(-1)!.number;
    const make = (power: string) =>
      resultEntry(
        {
          paper: A,
          snapshot: SNAPSHOT,
          point: point(power, "Head", "output-power", null),
          checked: true,
          doubts: [],
          readings: [],
        },
        original.object,
        [original.entry],
      );
    const one = { ...make("43"), at: "2030-01-01T00:00:00.000Z" };
    const two = { ...make("51"), at: "2020-01-01T00:00:00.000Z" };
    await close(store);
    await append(env, { number: number + 1, entries: [one] });
    await append(env, { number: number + 2, entries: [two] });
    const recovered = await open(env);
    const conflict = await recovered.paper(A);
    assert.isFalse(conflict.conflicts[0].removed);
    assert.isEmpty(conflict.rows);
    assert.deepEqual(await recovered.rows(dataset), {
      rows: [],
      conflicts: [original.object],
    });
    assert.deepEqual(await recovered.toLookAt(dataset), [A]);
    assert.lengthOf(conflict.conflicts, 1);
    assert.equal(conflict.conflicts[0].object, original.object);
    assert.sameMembers(
      conflict.conflicts[0].results.map(({ entry }) => entry),
      [one.id, two.id],
    );
    assert.sameDeepMembers(
      conflict.conflicts[0].results.map(({ point }) => point),
      [
        point("43", "Head", "output-power", null),
        point("51", "Head", "output-power", null),
      ],
    );
    const chosen = point("43", "Head", "output-power", null);
    const change = {
      paper: A,
      state: conflict.state,
      object: original.object,
      snapshot: SNAPSHOT,
      point: chosen,
    };
    const frozen = await logText(env);
    assert.instanceOf(
      await rejection(() => recovered.saveResult(change)),
      PaperInputError,
    );
    assert.equal(await logText(env), frozen);
    assert.deepEqual(await recovered.paper(A), conflict);
    assert.isNull(recovered.failed());
    const answer = await recovered.saveResult({ ...change, chosen: one.id });
    assert.equal(answer.kind, "saved");
    assert.isEmpty(answer.view.conflicts);
    assert.deepEqual(
      (await recovered.rows(dataset)).rows.map(({ point }) => point),
      [chosen],
    );
    const history = await recovered.history(original.object);
    assert.lengthOf(history, 4);
    const resolved = history.at(-1)!;
    assert.property(resolved, "previous");
    if ("previous" in resolved)
      assert.sameMembers(resolved.previous, [one.id, two.id]);
    await close(recovered);
    assert.deepEqual(
      (await (await open(env)).rows(dataset)).rows.map(({ point }) => point),
      [chosen],
    );
  });

  it("presents a concurrent removal and correction as a conflict until the user settles both heads", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [before] = (await savePoint(store)).rows;
    const base = { paper: A, snapshot: SNAPSHOT, readings: [] };
    const removal = resultEntry(
      { ...base, point: before.point, removed: true },
      before.object,
      [before.entry],
    );
    const changed = point("53", "Corrected", "output-power", null);
    const correction = resultEntry(
      { ...base, point: changed, checked: true, doubts: [] },
      before.object,
      [before.entry],
    );
    const last = (await acts(env)).at(-1)!.number;
    await close(store);
    await append(env, { number: last + 1, entries: [removal] });
    await append(env, { number: last + 2, entries: [correction] });
    const recovered = await open(env);
    const view = await recovered.paper(A);
    assert.deepEqual(await recovered.rows(dataset), {
      rows: [],
      conflicts: [before.object],
    });
    assert.sameMembers(await recovered.toLookAt(dataset), [A]);
    assert.deepEqual(
      view.conflicts.map(({ object }) => object),
      [before.object],
    );
    assert.isTrue(
      (await recovered.history(before.object)).some(
        (entry) =>
          "kind" in entry &&
          entry.kind === "result" &&
          entry.id === removal.id &&
          "removed" in entry.body,
      ),
    );
    assert.isTrue(view.conflicts[0].removed);
    assert.deepEqual(
      view.conflicts[0].results.map(({ point }) => point),
      [changed],
    );
    const resolved = await recovered.saveResult({
      paper: A,
      object: before.object,
      state: view.state,
      chosen: correction.id,
      snapshot: SNAPSHOT,
      point: changed,
    });
    assert.equal(resolved.kind, "saved");
    assert.isEmpty(resolved.view.conflicts);
    assert.deepEqual(
      resolved.view.rows.map(({ point }) => point),
      [changed],
    );
    assert.sameMembers((await acts(env)).at(-1)!.entries[0].previous, [
      removal.id,
      correction.id,
    ]);
  });

  it("agrees on two concurrent removals without leaving a conflict", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [row] = (await savePoint(store)).rows;
    const n = (await acts(env)).at(-1)!.number;
    const body = {
      paper: A,
      snapshot: SNAPSHOT,
      point: row.point,
      readings: [],
      removed: true,
    };
    await close(store);
    await append(env, {
      number: n + 1,
      entries: [resultEntry(body, row.object, [row.entry])],
    });
    await append(env, {
      number: n + 2,
      entries: [resultEntry(body, row.object, [row.entry])],
    });
    const reopened = await open(env);
    assert.deepEqual(await reopened.rows(dataset), { rows: [], conflicts: [] });
    assert.isEmpty((await reopened.paper(A)).conflicts);
    assert.lengthOf(await reopened.history(row.object), 3);
  });

  for (const issue of ["two heads", "unknown entry"] as const) {
    it(
      "fails closed for paper and result memberships with " + issue,
      async function () {
        const env = await environment();
        const { store, dataset } = await prepared(env);
        const [pointOfB] = (await savePoint(store, undefined, B)).rows;
        await store.setMembers(dataset, [
          { of: pointOfB.object, body: { state: "out" } },
        ]);
        const log = await acts(env);
        const subjects = [A, pointOfB.object].map((subject) =>
          log
            .flatMap(({ entries }) => entries)
            .find(({ object }) => object === dataset + " " + subject)!,
        );
        const heads = subjects.flatMap((previous) => {
          const first = {
            ...previous,
            id: uuid(),
            previous: [previous.id],
            body: { state: "in", pdfs: [PDF] },
          };
          return issue === "two heads"
            ? [first, { ...first, id: uuid(), body: { state: "out" } }]
            : [{ ...first, format: previous.format + 1 }];
        });
        await close(store);
        await append(env, { number: log.at(-1)!.number + 1, entries: heads });
        const reopened = await open(env);
        const port = reopened.readings("Claude");
        assert.isFalse(
          port
            .members()
            .some(
              ({ paper, pdfs }) =>
                paper === A &&
                pdfs.some(({ key, md5 }) => key === PDF.key && md5 === PDF.md5),
            ),
        );
        assert.deepEqual(
          (await port.papers(dataset)).map(({ paper }) => paper),
          [B],
        );
        assert.equal((await port.submit(submission(), now())).kind, "refused");
        assert.deepEqual(await reopened.rows(dataset), {
          rows: [],
          conflicts: [],
        });
        assert.deepEqual((await reopened.paper(B)).rows, [pointOfB]);
      },
    );
  }

  it("uses the last act for concurrent field and dataset heads regardless of clock time", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const body = {
      name: "Label",
      meaning: "The specimen",
      type: { kind: "text" as const },
    };
    const field = await store.saveField(null, body);
    const all = await acts(env);
    const current = all
      .flatMap(({ entries }) => entries)
      .filter(({ object }) => [field, dataset].includes(object));
    const head = (
      source: (typeof current)[number],
      name: string,
      at: string,
    ) => ({
      ...source,
      id: uuid(),
      at,
      previous: [source.id],
      body: { ...(source.body as object), name },
    });
    const next = all.at(-1)!.number + 1;
    await close(store);
    await append(env, {
      number: next,
      entries: current.map((entry) =>
        head(entry, "Later clock", "2030-01-01T00:00:00.000Z"),
      ),
    });
    await append(env, {
      number: next + 1,
      entries: current.map((entry) =>
        head(entry, "Later act", "2020-01-01T00:00:00.000Z"),
      ),
    });
    const reopened = await open(env);
    assert.equal((await reopened.fields())[field].name, "Later act");
    assert.deepInclude(await reopened.datasets(), {
      object: dataset,
      body: { ...DATASET, name: "Later act" },
    });
  });

  it("rejects invalid chart axes and units without adding an act", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const prefix = await logText(env);
    for (const chart of [
      { ...DATASET.chart, x: "absent-field" },
      { ...DATASET.chart, y: "absent-field" },
      { ...DATASET.chart, unit: "nm" },
      { ...DATASET.chart, unit: null },
      // Number fields that there are, but that are no column of this dataset.
      { ...DATASET.chart, x: "wavelength" },
      { ...DATASET.chart, y: "wavelength", unit: "nm" },
      { ...DATASET.chart, y: "peak-power" },
    ]) {
      assert.instanceOf(
        await rejection(() =>
          store.saveDataset(dataset, { ...DATASET, chart }),
        ),
        PaperInputError,
      );
      assert.equal(await logText(env), prefix);
      assert.deepInclude(await store.datasets(), {
        object: dataset,
        body: DATASET,
      });
    }
  });

  it("refuses a chart without a known scale, a group of words and an x of numbers, and writes nothing", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const prefix = await logText(env);
    const { chart } = DATASET;
    const { scale: _scale, ...withoutScale } = chart;
    const { group: _group, ...withoutGroup } = chart;
    const refused: [string, unknown][] = [
      ["an unknown scale", { ...chart, scale: "cubic" }],
      ["a scale that is null", { ...chart, scale: null }],
      ["no scale", withoutScale],
      ["no group", withoutGroup],
      ["a group that is no field", { ...chart, group: "absent-field" }],
      ["a number field as group", { ...chart, group: "output-power" }],
      ["a choice field as x", { ...chart, x: "operation-mode" }],
      ["a text field as x", { ...chart, x: "gain-medium" }],
    ];
    // Also where the field is a column, so that it is not refused for being none.
    const columns = ["output-power", "operation-mode", "gain-medium"];
    for (const [name, value] of refused)
      for (const fields of [DATASET.fields, columns])
        for (const object of [dataset, null]) {
          const asked = value as DatasetBody["chart"];
          const body = { ...DATASET, fields, chart: asked };
          assert.instanceOf(
            await rejection(() => store.saveDataset(object, body)),
            PaperInputError,
            name,
          );
          assert.equal(await logText(env), prefix, name);
          assert.deepEqual(
            await store.datasets(),
            [{ object: dataset, body: DATASET }],
            name,
          );
        }
    assert.isNull(store.failed());
  });

  it("keeps a chart of columns of either scale, without a group and with one that is a column or not, over a new opening", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const saved: { object: string; body: DatasetBody }[] = [
      { object: dataset, body: DATASET },
    ];
    const columns = [
      "output-power",
      "wavelength",
      "operation-mode",
      "gain-medium",
    ];
    for (const fields of [DATASET.fields, columns])
      for (const scale of ["linear", "log"] as const)
        for (const group of [null, "operation-mode", "gain-medium"])
          for (const x of fields === columns
            ? ["year", "wavelength"]
            : ["year"]) {
            const body: DatasetBody = {
              ...DATASET,
              name: [fields.length, scale, group, x].join(" "),
              fields,
              chart: { ...DATASET.chart, x, scale, group },
            };
            saved.push({ object: await store.saveDataset(null, body), body });
          }
    assert.sameDeepMembers(await store.datasets(), saved);
    await close(store);
    assert.sameDeepMembers(await (await open(env)).datasets(), saved);
  });

  it("orders papers by their first inclusion even when an earlier exclusion already exists", async function () {
    const { store } = await prepared(await environment());
    const dataset = await store.saveDataset(null, DATASET);
    await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    const inside = { state: "in" as const, pdfs: [PDF] };
    await store.setMembers(dataset, [{ of: B, body: inside }]);
    await store.setMembers(dataset, [{ of: A, body: inside }]);
    assert.deepEqual(
      (await store.papersOf(dataset)).map(({ paper }) => paper),
      [B, A],
    );
    await store.setMembers(dataset, [{ of: B, body: { state: "out" } }]);
    await store.setMembers(dataset, [{ of: B, body: inside }]);
    assert.deepEqual(
      (await store.papersOf(dataset)).map(({ paper }) => paper),
      [B, A],
    );
  });

  it("keeps the meaning of fields in use and the distinct bases of built-in fields", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const initial = {
      name: "Sample",
      meaning: "Label of the specimen",
      type: { kind: "text" } as const,
    };
    const field = await store.saveField(null, initial);
    const draft = point("38", "Manual", "output-power", null);
    draft.values[field] = {
      value: { kind: "text", text: "Sample A" },
      place: null,
    };
    await savePoint(store, draft);
    await store.saveField(field, { ...initial, name: "Specimen" });
    const before = await logText(env);
    const changes: [string, FieldBody][] = [
      [field, { ...initial, meaning: "Different meaning" }],
      [
        field,
        {
          ...initial,
          type: { kind: "choice", choices: ["Sample A"] } as const,
        },
      ],
      [
        "repetition-rate",
        { ...FIRST_FIELDS["repetition-rate"], meaning: "A different rate" },
      ],
      [
        "peak-power",
        { ...FIRST_FIELDS["pulse-duration"], name: "Changed quantity" },
      ],
    ];
    for (const [object, body] of changes) {
      assert.instanceOf(
        await rejection(() => store.saveField(object, body)),
        PaperInputError,
      );
    }
    assert.equal(await logText(env), before);
    const fields = await store.fields();
    assert.deepEqual(fields[field], { ...initial, name: "Specimen" });
    for (const name of [
      "output-power",
      "peak-power",
      "incident-pump-power",
      "absorbed-pump-power",
      "optical-efficiency-incident",
      "optical-efficiency-absorbed",
      "optical-efficiency",
    ]) {
      assert.property(fields, name);
    }
  });

  it("keeps a result exclusion through removal and re-addition of its paper", async function () {
    const { store, dataset } = await prepared(await environment());
    const [row] = (await savePoint(store)).rows;
    await store.setMembers(dataset, [
      { of: row.object, body: { state: "out" } },
    ]);
    for (const body of [
      { state: "out" },
      { state: "in", pdfs: [PDF] },
    ] as const) {
      await store.setMembers(dataset, [
        {
          of: A,
          body:
            body.state === "in" ? { state: "in", pdfs: [...body.pdfs] } : body,
        },
      ]);
      assert.isEmpty((await store.rows(dataset)).rows);
      assert.deepEqual((await store.paper(A)).rows, [row]);
    }
    await store.setMembers(dataset, [
      { of: row.object, body: { state: "undecided" } },
    ]);
    assert.deepEqual((await store.rows(dataset)).rows, [row]);
  });
});
