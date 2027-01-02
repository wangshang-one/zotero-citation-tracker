import { assert } from "chai";
import {
  ALWAYS_FIELDS,
  FIRST_FIELDS,
  PaperInputError,
  extractOf,
  missingOf,
  type OperatingPoint,
  type PaperStore,
  type ResultBody,
} from "../src/modules/paperData/contract";
import { GivenPages, PAPER_TOOLS } from "../src/modules/paperData/paperTools";
import { compute } from "../src/modules/paperData/values";
import { fixturePlaces, noPictures } from "./paperServiceFixtures";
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
  logText,
  open,
  putDatabase,
  rejection,
  resultEntry,
  addressLook,
} from "./paperDataFixtures";
import {
  absent,
  current,
  duration,
  energy,
  held,
  input,
  laser,
  medium,
  mode,
  partlyRead,
  power,
  save,
  setup,
  slope,
  taken,
  target,
} from "./paperC1Fixtures";

function oldReading(point: OperatingPoint, enters = true) {
  return {
    ...resultEntry({
      paper: A,
      snapshot: SNAPSHOT,
      point,
      doubts: [],
      enters,
      run: "old reading",
      guide: "1",
    }),
    kind: "reading",
    by: { kind: "client", client: "Claude" },
  };
}

async function listFromTool(store: PaperStore, dataset: string) {
  const tool = PAPER_TOOLS.find(({ name }) => name === "list_papers")!;
  const ready = await tool.run({ dataset } as never, {
    client: "Claude",
    port: store.readings("Claude"),
    pictures: noPictures,
    given: new GivenPages(),
    admitted: () => true,
    library: {
      paper: async (path) =>
        path === A
          ? {
              kind: "journalArticle",
              snapshot: SNAPSHOT,
              authors: [SNAPSHOT.firstAuthor],
              pdfs: [{ key: PDF.key, name: "Test PDF", added: "" }],
              sameDoi: [],
            }
          : null,
      still: (path) => path === A,
      look: (paths) => addressLook(fixturePlaces(paths, (path) => path === A)),
    },
    text: {
      md5: async (path, key) =>
        path === A && key === PDF.key ? PDF.md5 : null,
      read: async () => null,
    },
  });
  const answer = ready.answer({
    paper: (path) => path === A,
    present: (path) => path === A,
    papers: () => 1,
    named: (path, pdf) => path === A && pdf.key === PDF.key,
    pdf: (path, pdf) =>
      path === A && pdf.key === PDF.key && pdf.md5 === PDF.md5,
  });
  if (!("leftOut" in answer)) throw new Error(JSON.stringify(answer));
  assert.lengthOf(answer.papers, 1);
  return answer.papers[0];
}

async function refusesReplacement(
  store: PaperStore,
  dataset: string,
  object: string,
  field: string,
  value: OperatingPoint["values"][string],
  reason: "already-there" | "read-again" = "already-there",
) {
  const pages = current();
  const answer = await store.readings("Codex").submit(
    input(dataset, {
      run: "tries to replace the answer",
      additions: [{ result: object, values: { [field]: value } }],
    }),
    pages,
  );
  if (answer.kind !== "refused")
    assert.fail("Expected the addition to be refused");
  if (reason === "already-there")
    assert.deepEqual(answer.faults, [
      { point: null, addition: 0, field, reason },
    ]);
  else
    assert.include(
      answer.faults.map(({ reason }) => reason),
      "read-again",
    );
}

describe("C1 extraction and coverage", function () {
  this.timeout(30_000);

  afterEach(cleanup);

  it("asks groups, always asks mode and medium, and separates columns from extraction", async function () {
    assert.deepEqual(ALWAYS_FIELDS, [mode, medium]);
    assert.deepEqual(extractOf({ ...DATASET, extract: undefined }), [
      mode,
      medium,
      power,
    ]);
    assert.deepEqual(
      extractOf({ ...DATASET, extract: [duration, medium, mode] }),
      [mode, medium, duration],
    );
    const groups = {
      material: [medium, "geometry", "architecture"],
      output: [mode, "wavelength", power, "beam-quality"],
      pulses: [
        duration,
        "repetition-rate",
        energy,
        "peak-power",
        "pulse-shape",
      ],
      efficiency: [
        "incident-pump-power",
        "launched-pump-power",
        "absorbed-pump-power",
        "pump-power",
        "threshold-power-incident",
        "threshold-power-launched",
        "threshold-power-absorbed",
        "threshold-power",
        slope,
        "slope-efficiency-launched",
        "slope-efficiency-absorbed",
        "slope-efficiency",
        "optical-efficiency-incident",
        "optical-efficiency-launched",
        "optical-efficiency-absorbed",
        "optical-efficiency",
      ],
    };
    for (const [group, ids] of Object.entries(groups)) {
      assert.sameMembers(
        Object.keys(FIRST_FIELDS).filter(
          (id) => FIRST_FIELDS[id].group === group,
        ),
        ids,
      );
    }
    for (const field of [
      "incident-pump-power",
      slope,
      "optical-efficiency-incident",
    ]) {
      assert.notInclude(FIRST_FIELDS[field].meaning.toLowerCase(), "launched");
      const type = FIRST_FIELDS[field].type;
      assert.equal(type.kind, "number");
      if (type.kind === "number")
        assert.isFalse(type.labels.some((label) => label.includes("launched")));
    }
    const efficiencies = compute(
      {
        [power]: held("20", "W"),
        "incident-pump-power": held("100", "W"),
        "launched-pump-power": held("80", "W"),
        "absorbed-pump-power": held("50", "W"),
      },
      FIRST_FIELDS,
    );
    for (const [basis, value] of [
      ["incident", 20],
      ["launched", 25],
      ["absorbed", 40],
    ] as const) {
      const computed = efficiencies.find(
        ({ field }) => field === "optical-efficiency-" + basis,
      );
      assert.equal(computed?.value.value, value);
      assert.sameMembers(computed!.from, [power, basis + "-pump-power"]);
    }

    assert.isEmpty(
      compute(
        { [power]: held("20", "W"), "pump-power": held("100", "W") },
        FIRST_FIELDS,
      ),
      "an efficiency needs a basis",
    );

    const { env, dataset, store, port } = await setup();
    const good = laser();
    const bad = {
      ...good,
      values: { [power]: good.values[power], [energy]: absent },
    };
    const before = await logText(env);
    for (const extract of [["no-such-field"], [power, power]])
      assert.instanceOf(
        await rejection(() =>
          store.saveDataset(dataset, { ...DATASET, extract }),
        ),
        PaperInputError,
      );
    const refused = await port.submit(
      input(dataset, { points: [good, bad] }),
      current(),
    );
    assert.equal(refused.kind, "refused");
    if (refused.kind !== "refused") return;
    for (const field of [mode, medium])
      assert.deepInclude(refused.faults, {
        point: 1,
        field,
        reason: "unanswered",
      });
    assert.deepInclude(refused.faults, {
      point: 1,
      field: energy,
      reason: "not-asked",
    });
    assert.equal(
      await logText(env),
      before,
      "a fault rejects every point in the act",
    );

    const answer = taken(
      await port.submit(input(dataset, { points: [good] }), current()),
    );
    const [reading] = await store.history(answer.readings[0].object);
    assert.deepInclude(reading, { kind: "reading" });
    assert.deepInclude("body" in reading && reading.body, {
      asked: [mode, medium, power],
      seen: [PDF],
      sources: [{ ...PDF, version: "published" }],
    });
    await store.saveDataset(dataset, {
      ...DATASET,
      fields: [energy],
      chart: null,
      extract: [power],
    });
    const { row } = await target(store, answer.readings[0].object);
    assert.deepEqual(
      row.point,
      good,
      "the unextracted column does not erase the stored value",
    );
    assert.deepEqual(missingOf(row, [mode, medium, power]), []);
    assert.equal((await port.papers(dataset))[0].state, "read");
  });

  it("distinguishes old omissions, AI not-reported, human empty and no laser result", async function () {
    const f = await setup([power, duration, energy], [A, B]);
    const point = laser();
    point.values[duration] = absent;
    point.values[energy] = held("7", "nJ");
    const first = taken(
      await f.port.submit(input(f.dataset, { points: [point] }), current()),
    );
    const object = first.readings[0].object;
    const { view, row } = await target(f.store, object);
    assert.deepEqual(row.known, {
      [mode]: "found",
      [medium]: "found",
      [power]: "found",
      [duration]: "not-reported",
      [energy]: "found",
    });
    assert.equal(
      (await f.store.check({ paper: A, object, state: view.state })).kind,
      "saved",
    );
    const checked = (await target(f.store, object)).row;
    assert.equal(checked.known[duration], "not-reported");
    assert.deepEqual(checked.point.values[duration], absent);
    assert.deepEqual(missingOf(checked, [duration]), []);
    const beforeReject = await logText(f.env);
    await refusesReplacement(
      f.store,
      f.dataset,
      object,
      duration,
      held("8", "ns"),
    );
    assert.equal(await logText(f.env), beforeReject);
    const values = { ...checked.point.values };
    delete values[energy];
    const emptied = await f.store.saveResult({
      paper: A,
      state: (await f.store.paper(A)).state,
      snapshot: SNAPSHOT,
      object,
      point: { ...checked.point, values },
    });
    assert.equal(emptied.kind, "saved");
    const after = (await target(f.store, object)).row;
    assert.equal(after.known?.[energy], "empty");
    assert.deepEqual(missingOf(after, [duration, energy, slope]), [slope]);

    const noLaser = taken(
      await f.port.submit(input(f.dataset, { paper: B }), current()),
    );
    assert.isEmpty(noLaser.readings[0].doubts);
    const afterNoLaser = (await f.port.papers(f.dataset)).find(
      ({ paper }) => paper === B,
    );
    assert.equal(afterNoLaser?.state, "read");
    assert.isEmpty(afterNoLaser?.rows);
    const last = (await acts(f.env)).at(-1)!;
    assert.deepInclude(last.entries[0].body, {
      point: null,
      asked: [mode, medium, power, duration, energy],
      seen: [PDF],
      sources: [{ ...PDF, version: "published" }],
    });
  });

  for (const source of [
    "typed by the user",
    "in an old unchecked result",
  ] as const)
    it(
      "keeps a not-reported answer " +
        source +
        " when an addition is attempted",
      async function () {
        const f = await setup([power, duration]);
        let store = f.store;
        let object: string;
        if (source === "in an old unchecked result") {
          const point = laser();
          point.values[duration] = absent;
          const result = resultEntry({
            paper: A,
            snapshot: SNAPSHOT,
            point,
            checked: false,
            doubts: [],
            readings: [],
          });
          object = result.object;
          const number = (await acts(f.env)).at(-1)!.number + 1;
          await close(store);
          // Author-made format 1 body without asked, sources or seen.
          await append(f.env, { number, entries: [result] });
          store = await open(f.env);
          const whole = laser("38");
          whole.values[duration] = absent;
          assert.isTrue(
            taken(
              await store
                .readings("Claude")
                .submit(input(f.dataset, { points: [whole] }), current()),
            ).waits,
          );
        } else {
          const point = laser();
          point.values[duration] = held("8", "ns");
          const first = taken(
            await f.port.submit(
              input(f.dataset, { points: [point] }),
              current(),
            ),
          );
          object = first.readings[0].object;
          const { view, row } = await target(store, object);
          const answer = await store.saveResult({
            paper: A,
            state: view.state,
            object,
            snapshot: SNAPSHOT,
            point: {
              ...row.point,
              values: {
                ...row.point.values,
                [duration]: {
                  ...absent,
                  place: row.point.values[duration].place,
                  placeOfEarlier: true,
                },
              },
            },
          });
          assert.equal(answer.kind, "saved");
        }
        const before = await logText(f.env);
        const { row } = await target(store, object);
        assert.notEqual(row.state, "checked");
        assert.deepEqual(row.point.values[duration].value, absent.value);
        assert.equal(row.known[duration], "not-reported");
        assert.deepEqual(missingOf(row, [duration]), []);
        await refusesReplacement(
          store,
          f.dataset,
          object,
          duration,
          held("8", "ns"),
        );
        assert.equal(await logText(f.env), before);
      },
    );

  it("remembers a pre-c1 deletion through later corrections, checking and a rebuild", async function () {
    const f = await setup([power, duration, energy]);
    const point = laser();
    point.values[duration] = held("8", "ns");
    point.values[energy] = held("7", "nJ");
    const first = oldReading(point);
    const emptiedValues = { ...point.values };
    delete emptiedValues[energy];
    const correctedValues = {
      ...emptiedValues,
      [power]: { ...held("38", "mW"), placeOfEarlier: true as const },
    };
    const body = (values: OperatingPoint["values"], checked: boolean) => ({
      paper: A,
      snapshot: SNAPSHOT,
      point: { ...point, values },
      checked,
      doubts: [],
      readings: [first.id],
    });
    const emptied = resultEntry(body(emptiedValues, false), first.object, [
      first.id,
    ]);
    const corrected = resultEntry(body(correctedValues, false), first.object, [
      emptied.id,
    ]);
    const checked = resultEntry(body(correctedValues, true), first.object, [
      corrected.id,
    ]);
    const checkEmpty = async (
      store: PaperStore,
      values: OperatingPoint["values"],
      state: string,
      seen = false,
    ) => {
      const before = await logText(f.env);
      const { row } = await target(store, first.object);
      assert.deepEqual(row.point.values, values);
      assert.equal(row.state, state);
      assert.equal(row.known?.[energy], "empty");
      assert.deepEqual(missingOf(row, [duration, energy]), []);
      await refusesReplacement(
        store,
        f.dataset,
        first.object,
        energy,
        held("7", "nJ"),
        seen ? "already-there" : "read-again",
      );
      assert.equal(await logText(f.env), before);
    };
    let number = (await acts(f.env)).at(-1)!.number;
    await close(f.store);
    // Author-made entries preserve the pre-c1 chain and omit asked, sources, seen and beside.
    await append(f.env, { number: ++number, entries: [first] });
    for (const [entry, values, state] of [
      [emptied, emptiedValues, "not-checked"],
      [corrected, correctedValues, "not-checked"],
      [checked, correctedValues, "checked"],
    ] as const) {
      await append(f.env, { number: ++number, entries: [entry] });
      const store = await open(f.env);
      await checkEmpty(store, values, state);
      await close(store);
    }
    await putDatabase(f.env);
    const store = await open(f.env);
    await checkEmpty(store, correctedValues, "checked");
    const whole = laser("46");
    whole.values[duration] = held("8", "ns");
    whole.values[energy] = absent;
    assert.isTrue(
      taken(
        await store
          .readings("Claude")
          .submit(input(f.dataset, { points: [whole] }), current()),
      ).waits,
    );

    const { row, view } = await target(store, first.object);
    const values = {
      ...row.point.values,
      [power]: { ...held("47", "mW"), placeOfEarlier: true as const },
    };
    assert.equal(
      (await save(store, row, { ...row.point, values }, view.state)).kind,
      "saved",
    );
    const [entry] = (await acts(f.env)).at(-1)!.entries;
    assert.deepInclude(entry, {
      kind: "result",
      object: first.object,
      previous: [checked.id],
    });
    const written = entry.body as ResultBody;
    assert.isArray("asked" in written ? written.asked : undefined);
    await checkEmpty(store, values, "checked", true);
    await close(store);
    await putDatabase(f.env);
    await checkEmpty(await open(f.env), values, "checked", true);
  });

  it("does not treat fields omitted when taking one field of a pre-c1 waiting reading as emptied", async function () {
    const f = await setup([power, duration, energy]);
    const point = laser();
    const first = oldReading(point);
    const waitingPoint = laser("38", "Waiting reading");
    waitingPoint.values[duration] = held("8", "ns");
    waitingPoint.values[energy] = held("7", "nJ");
    const waiting = oldReading(waitingPoint, false);
    const chosen = resultEntry(
      {
        paper: A,
        snapshot: SNAPSHOT,
        point: {
          ...point,
          values: {
            ...point.values,
            [duration]: waitingPoint.values[duration],
          },
        },
        checked: false,
        doubts: [],
        readings: [first.id, waiting.id],
      },
      first.object,
      [first.id],
    );
    const number = (await acts(f.env)).at(-1)!.number;
    await close(f.store);
    // The waiting reading is cited, but is not a predecessor of the result.
    for (const [index, entry] of [first, waiting, chosen].entries())
      await append(f.env, { number: number + index + 1, entries: [entry] });
    await putDatabase(f.env);
    const rebuilt = await open(f.env);
    const { row, view } = await target(rebuilt, first.object);
    assert.isEmpty(view.waiting);
    assert.equal(row.known?.[duration], "found");
    assert.notProperty(row.known, energy);
    assert.deepEqual(missingOf(row, [duration, energy]), [energy]);
    const whole = laser("46");
    whole.values[duration] = held("8", "ns");
    whole.values[energy] = absent;
    assert.isTrue(
      taken(
        await rebuilt
          .readings("Claude")
          .submit(input(f.dataset, { points: [whole] }), current()),
      ).waits,
    );
    const added = taken(
      await rebuilt.readings("Codex").submit(
        input(f.dataset, {
          run: "fills the field not taken",
          additions: [
            { result: first.object, values: { [energy]: held("7", "nJ") } },
          ],
        }),
        current(),
      ),
    );
    assert.lengthOf(added.additions!, 1);
    assert.deepEqual(
      (await target(rebuilt, first.object)).row.point.values[energy],
      held("7", "nJ"),
    );
  });

  it("counts partial PDF text as incomplete and emits one whole-result doubt for multiple negative answers", async function () {
    const f = await setup([power, duration, energy]);
    const point = laser();
    point.values[duration] = absent;
    point.values[energy] = absent;
    const pages = partlyRead();
    const first = taken(
      await f.port.submit(input(f.dataset, { points: [point] }), pages),
    );
    const [{ object, doubts }] = first.readings;
    assert.deepEqual(doubts, [{ field: null, reason: "unread-pages" }]);
    const prior = (await target(f.store, object)).row;
    assert.deepInclude(prior.known, {
      [duration]: "not-reported",
      [energy]: "not-reported",
    });
    assert.deepEqual(missingOf(prior, [duration, energy]), []);
    assert.equal(
      (await f.port.papers(f.dataset, new Map([[A, [PDF]]])))[0].state,
      "doubtful",
    );
    const before = await logText(f.env);
    pages.pages[0].given = [true, true];
    const answer = await f.port.submit(
      input(f.dataset, {
        run: "whole PDF",
        additions: [
          { result: object, values: { [duration]: absent, [energy]: absent } },
        ],
      }),
      pages,
    );
    assert.equal(answer.kind, "refused");
    if (answer.kind === "refused") {
      assert.sameMembers(
        answer.faults.map(({ field }) => field),
        [duration, energy],
      );
      assert.isTrue(
        answer.faults.every(({ reason }) => reason === "already-there"),
      );
    }
    assert.equal(await logText(f.env), before);
  });

  for (const method of [
    "correction",
    "whole reading",
    "selected fields",
  ] as const)
    it(`preserves unread-pages after saving (${method}) and rebuilding from the log`, async function () {
      const f = await setup([power, duration, energy]);
      const unread = [{ field: null, reason: "unread-pages" as const }];
      const incomplete = laser("38", "Incomplete reading");
      incomplete.values[duration] = absent;
      incomplete.values[energy] = absent;
      let object: string;
      if (method === "correction") {
        const first = taken(
          await f.port.submit(
            input(f.dataset, { points: [incomplete] }),
            partlyRead(),
          ),
        );
        object = first.readings[0].object;
        const { row } = await target(f.store, object);
        assert.equal(row.state, "doubtful");
        assert.deepEqual(row.doubts, unread);
        assert.deepEqual(await f.store.toLookAt(f.dataset), [A]);
      } else {
        const complete = laser();
        complete.values[duration] = held("8", "ns");
        complete.values[energy] = held("7", "nJ");
        const initial = taken(
          await f.port.submit(
            input(f.dataset, { points: [complete] }),
            current(),
          ),
        );
        object = initial.readings[0].object;
        const adopt = async (run: string, fields?: string[]) => {
          const answer = taken(
            await f.port.submit(
              input(f.dataset, { run, points: [incomplete] }),
              partlyRead(),
            ),
          );
          assert.isTrue(answer.waits);
          assert.deepEqual(answer.readings[0].doubts, unread);
          const { view, row } = await target(f.store, object);
          const uses = answer.readings[0].entry;
          const waiting = view.waiting.find(({ entry }) => entry === uses)!;
          const point = waiting.body.point!;
          const saved = await f.store.saveResult({
            paper: A,
            state: view.state,
            snapshot: SNAPSHOT,
            object: fields ? object : null,
            uses,
            taken: fields ?? Object.keys(point.values),
            point: fields
              ? {
                  ...row.point,
                  values: {
                    ...row.point.values,
                    ...Object.fromEntries(
                      fields.map((field) => [field, point.values[field]]),
                    ),
                  },
                }
              : point,
          });
          assert.equal(saved.kind, "saved");
          return fields
            ? object
            : saved.view.rows.find(
                ({ point: { name } }) => name === point.name,
              )!.object;
        };
        if (method === "selected fields") {
          await adopt("only the found value", [power]);
          const { row } = await target(f.store, object);
          assert.deepEqual(row.doubts, []);
          assert.equal(row.known[duration], "found");
          assert.equal(row.known[energy], "found");
          assert.deepEqual(await f.store.toLookAt(f.dataset), []);
          object = await adopt("includes a negative answer", [power, duration]);
        } else object = await adopt("take the whole reading");
      }

      const observe = async (store: PaperStore) => {
        const { row } = await target(store, object);
        const [entry] = (await acts(f.env)).at(-1)!.entries;
        assert.deepInclude(entry, { kind: "result", object });
        const body = entry.body as ResultBody;
        if (!("doubts" in body)) throw new Error("Expected a standing result");
        return {
          logged: body.doubts,
          doubts: row.doubts,
          state: row.state,
          toLookAt: await store.toLookAt(f.dataset),
        };
      };
      const observations = [];
      const expected = {
        logged: unread,
        doubts: unread,
        state: "doubtful" as const,
        toLookAt: [A],
      };
      if (method !== "correction") observations.push(await observe(f.store));
      const correct = async (
        store: PaperStore,
        field: string,
        number: string,
        unit: string,
      ) => {
        const { row } = await target(store, object);
        const values = {
          ...row.point.values,
          [field]: { value: held(number, unit).value, place: null },
        };
        assert.equal(
          (await save(store, row, { ...row.point, values })).kind,
          "saved",
        );
      };
      await correct(f.store, power, "46", "mW");
      observations.push(await observe(f.store));
      await close(f.store);
      await putDatabase(f.env);
      const rebuilt = await open(f.env);
      observations.push(await observe(rebuilt));

      if (method === "whole reading") {
        assert.equal(
          (
            await rebuilt.check({
              paper: A,
              object,
              state: (await rebuilt.paper(A)).state,
            })
          ).kind,
          "saved",
        );
      } else {
        await correct(rebuilt, duration, "9", "ns");
        if (method === "correction") {
          observations.push(await observe(rebuilt));
          await correct(rebuilt, energy, "10", "nJ");
        }
      }
      assert.deepEqual(await observe(rebuilt), {
        logged: [],
        doubts: [],
        state: method === "whole reading" ? "checked" : "not-checked",
        toLookAt: [],
      });
      assert.deepEqual(
        observations,
        observations.map(() => expected),
        "unread-pages must persist once in the result, row and To look at",
      );
    });

  it("reports missing fields only for results that can take additions", async function () {
    for (const lock of ["conflict", "unknown format"] as const) {
      const f = await setup();
      const original = laser();
      const [{ object, entry }] = taken(
        await f.port.submit(
          input(f.dataset, { points: [original] }),
          current(),
        ),
      ).readings;
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        extract: [power, duration],
      });
      const next = (await acts(f.env)).at(-1)!.number + 1;
      await close(f.store);
      const heads = ["First edit", "Competing edit"].map((name) =>
        resultEntry(
          {
            paper: A,
            snapshot: SNAPSHOT,
            point: { ...original, name },
            checked: false,
            readings: [entry],
            doubts: [],
          },
          object,
          [entry],
        ),
      );
      if (lock === "unknown format") {
        heads.pop();
        heads[0].format++;
      }
      await append(f.env, { number: next, entries: heads });
      const store = await open(f.env);
      const view = await store.paper(A);
      if (lock === "conflict") {
        const conflict = view.conflicts.find((one) => one.object === object);
        assert.lengthOf(conflict?.results ?? [], 2);
        for (const row of conflict!.results)
          assert.notProperty(row.known, duration);
      } else {
        assert.include(view.locked, object);
        assert.notProperty((await target(store, object)).row.known, duration);
      }
      const port = store.readings("Claude");
      assert.deepEqual(
        await port.submit(
          input(f.dataset, {
            run: "try filling the locked result",
            additions: [
              { result: object, values: { [duration]: held("8", "ns") } },
            ],
          }),
          current(),
        ),
        {
          kind: "refused",
          faults: [
            { point: null, addition: 0, field: null, reason: "no-such-result" },
          ],
        },
      );
      const progress = async () => {
        const [listed] = await port.papers(f.dataset, new Map([[A, [PDF]]]));
        const wire = await listFromTool(store, f.dataset);
        return {
          port: listed.state,
          tool: wire.state,
          portMissing: listed.rows.flatMap((row) => {
            const missing = missingOf(row, [duration]);
            return missing.length ? [{ id: row.object, missing }] : [];
          }),
          toolMissing: wire.results.flatMap(({ id, missing }) =>
            missing.length ? [{ id, missing }] : [],
          ),
        };
      };
      const lockedOnly = await progress();
      const saved = await store.saveResult({
        paper: A,
        state: view.state,
        snapshot: SNAPSHOT,
        object: null,
        point: {
          ...laser("38", "Editable result"),
          values: Object.fromEntries(
            Object.entries(laser("38").values).map(([id, { value }]) => [
              id,
              { value, place: null },
            ]),
          ),
        },
      });
      assert.equal(saved.kind, "saved");
      const editable = saved.view.rows.find(
        ({ point }) => point.name === "Editable result",
      )!;
      const withEditable = await progress();
      const missing = [{ id: editable.object, missing: [duration] }];
      assert.deepEqual(
        {
          lockedOnly: {
            portToComplete: lockedOnly.port === "to-complete",
            toolToComplete: lockedOnly.tool === "to-complete",
            portMissing: lockedOnly.portMissing,
            toolMissing: lockedOnly.toolMissing,
          },
          withEditable,
        },
        {
          lockedOnly: {
            portToComplete: false,
            toolToComplete: false,
            portMissing: [],
            toolMissing: [],
          },
          withEditable: {
            port: "to-complete",
            tool: "to-complete",
            portMissing: missing,
            toolMissing: missing,
          },
        },
        `${lock}: the port and list_papers must name only fillable results as work`,
      );
    }
  });

  it("rebuilds exact pre-c1 entries without changing their IDs or treating omitted fields as searched", async function () {
    const f = await setup([power, duration, slope]);
    const point = laser();
    delete point.values[mode];
    delete point.values[medium];
    point.values[slope] = held("24", "%");
    const user = resultEntry({
      paper: A,
      snapshot: SNAPSHOT,
      point,
      checked: true,
      doubts: [],
      readings: [],
    });
    const oldReadingPoint = laser("38", "Before c1");
    delete oldReadingPoint.values[medium];
    oldReadingPoint.values[duration] = absent;
    const oldReading = {
      ...resultEntry({
        paper: A,
        snapshot: SNAPSHOT,
        point: oldReadingPoint,
        doubts: [],
        enters: true,
        run: "old",
        guide: "1",
      }),
      kind: "reading",
      by: { kind: "client", client: "Claude" },
    };
    const number = (await acts(f.env)).at(-1)!.number + 1;
    await close(f.store);
    // Author-made entries use format 1 and the body shapes of the preceding version.
    await append(f.env, { number, entries: [oldReading, user] });
    const original = await logText(f.env);
    await putDatabase(f.env);
    const rebuilt = await open(f.env);
    const { row } = await target(rebuilt, user.object);
    assert.deepEqual(row.point, point);
    assert.equal(row.state, "checked");
    assert.equal(row.known?.[slope], "found");
    assert.notProperty(
      row.known,
      duration,
      "not looked for must not turn into not reported",
    );
    assert.deepEqual(missingOf(row, [mode, medium, power, duration, slope]), [
      mode,
      medium,
      duration,
    ]);
    const old = (await target(rebuilt, oldReading.object)).row;
    assert.deepEqual(old.known?.[duration], "not-reported");
    assert.notProperty(old.known, medium);
    assert.deepEqual(missingOf(old, [duration]), []);
    assert.equal(await logText(f.env), original);
  });
});
