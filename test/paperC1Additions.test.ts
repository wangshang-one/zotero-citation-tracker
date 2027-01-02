import { assert } from "chai";
import {
  missingOf,
  type OperatingPoint,
  type Values,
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
  logText,
  open,
  putDatabase,
  resultEntry,
  uuid,
} from "./paperDataFixtures";
import {
  absent,
  additionIn,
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
  taken,
  target,
} from "./paperC1Fixtures";
import { gate } from "./paperServiceFixtures";

async function withRow() {
  const f = await setup();
  const first = taken(
    await f.port.submit(input(f.dataset, { points: [laser()] }), current()),
  );
  const object = first.readings[0].object;
  const change = (fields: string[]) =>
    f.store.saveDataset(f.dataset, { ...DATASET, extract: [power, ...fields] });
  await change([duration, energy]);
  const add = (
    values: Values = {
      [duration]: held("8", "ns"),
      [energy]: held("13", "nJ"),
    },
    result = object,
  ) => input(f.dataset, { run: "fill", additions: [{ result, values }] });
  return { ...f, object, change, add, reading: first.readings[0].entry };
}

describe("C1 additions and human decisions", function () {
  this.timeout(30_000);

  afterEach(cleanup);

  it("gives the same run its own first receipt in each dataset", async function () {
    const f = await setup();
    const second = await f.store.saveDataset(null, { ...DATASET, name: "B" });
    await f.store.setMembers(second, [{ of: A, body: { state: "in" } }]);
    const submission = input(second, { points: [laser()] });
    const receiptB = taken(await f.port.submit(submission, current()));
    assert.isFalse(receiptB.waits);
    const inA = { ...submission, dataset: f.dataset };
    const receiptA = taken(await f.port.submit(inA, current()));
    assert.isTrue(receiptA.waits, "B's first result is already on record");
    assert.notEqual(receiptA.readings[0].entry, receiptB.readings[0].entry);
    const written = await logText(f.env);
    assert.deepEqual(await f.port.submit(inA, current()), receiptA);
    assert.deepEqual(await f.port.submit(submission, current()), receiptB);
    assert.equal(await logText(f.env), written);
  });

  it("enriches a read result, checks the whole shown row, and keeps its log and replay unchanged", async function () {
    const f = await withRow();
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Second",
      extract: [power, energy],
    });
    await f.store.setMembers(second, [{ of: A, body: { state: "in" } }]);
    const original = JSON.stringify(await f.store.history(f.object));
    const before = (await target(f.store, f.object)).row;
    const submit = f.add();
    const answer = taken(await f.port.submit(submit, current()));
    const [added] = answer.additions!;
    assert.deepInclude(added.doubts, { field: energy, reason: "not-on-page" });
    const { row, view } = await target(f.store, f.object);
    assert.deepEqual(row.added, [duration, energy]);
    assert.equal(row.entry, before.entry);
    assert.equal(row.state, "doubtful");
    assert.deepEqual(row.point.values[power], before.point.values[power]);
    assert.equal(row.known?.[energy], "found");
    assert.deepEqual(
      (await f.store.rows(second)).rows,
      [row],
      "knowledge is item-wide",
    );
    assert.equal(JSON.stringify(await f.store.history(f.object)), original);
    assert.deepInclude(await additionIn(f.env, added.entry), {
      paper: A,
      result: f.object,
      values: submit.additions[0].values,
      asked: [duration, energy],
      seen: [PDF],
      sources: [{ ...PDF, version: "published" }],
      run: "fill",
      guide: "c1",
    });
    assert.deepInclude(await f.store.runs(f.dataset), {
      client: "Claude",
      run: "fill",
      readings: [added.entry],
    });
    assert.include(await f.store.toLookAt(f.dataset), A);
    const saved = await f.store.check({
      paper: A,
      object: f.object,
      state: view.state,
    });
    assert.equal(saved.kind, "saved");
    const checked = (await target(f.store, f.object)).row;
    assert.equal(checked.state, "checked");
    assert.deepEqual(checked.added, []);
    assert.deepEqual(checked.point, row.point);
    const written = await logText(f.env);
    await close(f.store);
    const reopened = await open(f.env);
    assert.deepEqual(
      await reopened.readings("Claude").submit(submit, current()),
      answer,
    );
    assert.equal(await logText(f.env), written);
  });

  it("rejects a stale save; correcting one added field keeps the other value, place, doubt and unchecked status", async function () {
    const f = await withRow();
    const { view, row: old } = await target(f.store, f.object);
    await f.store.check({ paper: A, object: f.object, state: view.state });
    const before = await target(f.store, f.object);
    const add = taken(await f.port.submit(f.add(), current())).additions![0];
    const log = await logText(f.env);
    const stale = await save(
      f.store,
      old,
      { ...old.point, name: "Draft before addition" },
      before.view.state,
    );
    assert.equal(stale.kind, "changed");
    assert.equal(await logText(f.env), log);
    const shown = (await target(f.store, f.object)).row;
    assert.notEqual(shown.state, "checked");
    assert.isTrue(shown.checkedBefore);
    assert.deepEqual(shown.added, [duration, energy]);

    const corrected: OperatingPoint = {
      ...shown.point,
      values: { ...shown.point.values, [duration]: held("9", "ns") },
    };
    assert.equal((await save(f.store, shown, corrected)).kind, "saved");
    const after = (await target(f.store, f.object)).row;
    assert.notEqual(after.state, "checked");
    assert.isTrue(after.checkedBefore);
    assert.deepEqual(after.added, [energy]);
    assert.deepEqual(after.point.values[energy], shown.point.values[energy]);
    assert.deepInclude(after.doubts, { field: energy, reason: "not-on-page" });
    assert.deepEqual(after.point.values[power], shown.point.values[power]);
    const last = (await acts(f.env)).at(-1)!.entries[0];
    assert.deepInclude(last.body, { beside: [add.entry], checked: true });
    const without = { ...after.point.values };
    delete without[duration];
    assert.equal(
      (await save(f.store, after, { ...after.point, values: without })).kind,
      "saved",
    );
    const emptied = (await target(f.store, f.object)).row;
    assert.equal(emptied.known?.[duration], "empty");
    assert.deepEqual(emptied.added, [energy]);
  });

  it("dismissing the run after checking the row keeps the checked additions", async function () {
    const f = await withRow();
    const waiting = laser("38", "Another result in the same run");
    waiting.values[duration] = held("8", "ns");
    waiting.values[energy] = held("7", "nJ");
    const answer = taken(
      await f.port.submit({ ...f.add(), points: [waiting] }, current()),
    );
    assert.isTrue(answer.waits);
    const run = (await f.store.runs(f.dataset)).find(
      ({ run }) => run === "fill",
    )!;
    assert.sameMembers(run.readings, [
      answer.readings[0].entry,
      answer.additions![0].entry,
    ]);
    const { view, row } = await target(f.store, f.object);
    assert.deepEqual(row.added, [duration, energy]);
    assert.equal(
      (await f.store.check({ paper: A, object: f.object, state: view.state }))
        .kind,
      "saved",
    );
    const checked = (await target(f.store, f.object)).row;
    assert.equal(checked.state, "checked");
    assert.deepEqual(checked.point, row.point);
    assert.isEmpty(checked.added);
    await f.store.dismiss(run.readings);
    const after = await target(f.store, f.object);
    assert.isEmpty(
      after.view.waiting,
      "the unadopted reading in the run was dismissed",
    );
    assert.deepEqual(after.row, checked);
    assert.notInclude(
      (await f.store.runs(f.dataset)).map(({ run }) => run),
      "fill",
    );
  });

  it("accepts missing fields of a corrected result and preserves the correction, even with later points waiting", async function () {
    const f = await withRow();
    const { row } = await target(f.store, f.object);
    assert.equal(
      (
        await save(f.store, row, {
          ...row.point,
          values: {
            ...row.point.values,
            [power]: { ...held("104", "mW"), place: null },
          },
        })
      ).kind,
      "saved",
    );
    const corrected = (await target(f.store, f.object)).row;
    const waiting = laser("38", "New experiment");
    waiting.values[duration] = absent;
    waiting.values[energy] = absent;
    const draft = { ...f.add(), points: [waiting] };
    const answer = taken(await f.port.submit(draft, current()));
    assert.isTrue(answer.waits);
    assert.lengthOf(answer.readings, 1);
    const after = await target(f.store, f.object);
    assert.deepEqual(
      after.row.point.values[power],
      corrected.point.values[power],
    );
    assert.notEqual(after.row.state, "checked");
    assert.deepEqual(after.row.added, [duration, energy]);
    assert.deepEqual(
      after.view.waiting.map(({ object }) => object),
      [answer.readings[0].object],
    );
    const last = (await acts(f.env)).at(-1)!;
    assert.sameMembers(
      last.entries.map(({ kind }) => kind),
      ["reading", "addition"],
    );
  });

  it("refuses user values and user-empty fields even when a different valid addition or point accompanies them", async function () {
    const f = await withRow();
    const { row } = await target(f.store, f.object);
    const added = taken(await f.port.submit(f.add(), current())).additions![0];
    const shown = (await target(f.store, f.object)).row;
    const values: Values = { ...shown.point.values, [energy]: absent };
    delete values[duration];
    assert.equal(
      (await save(f.store, shown, { ...shown.point, values })).kind,
      "saved",
    );
    const protectedRow = (await target(f.store, f.object)).row;
    assert.equal(protectedRow.known?.[duration], "empty");
    assert.deepEqual(missingOf(protectedRow, [duration, energy]), []);
    const extra = laser("38");
    extra.values[duration] = absent;
    extra.values[energy] = absent;
    for (const field of [power, duration, energy]) {
      const attempted = f.add({
        [field]: held(
          "99",
          field === power ? "mW" : field === duration ? "ns" : "nJ",
        ),
      });
      attempted.points = [extra];
      attempted.run = field;
      const before = await logText(f.env);
      const answer = await f.port.submit(attempted, current());
      assert.equal(answer.kind, "refused");
      if (answer.kind === "refused")
        assert.deepInclude(answer.faults, {
          point: null,
          addition: 0,
          field,
          reason: "already-there",
        });
      assert.equal(await logText(f.env), before);
      assert.deepEqual((await target(f.store, f.object)).row, protectedRow);
    }
    await f.store.dismiss([added.entry]);
    assert.deepEqual(
      (await target(f.store, f.object)).row.point.values[energy],
      absent,
    );
    assert.deepEqual(
      (await target(f.store, f.object)).row.point.values[power],
      row.point.values[power],
    );
  });

  it("dismisses precisely the addition named and refuses its same value on a fresh run", async function () {
    const f = await withRow();
    const one = f.add({ [duration]: absent });
    await f.change([duration]);
    const partial = current();
    partial.pages[0].given = [false];
    const first = taken(await f.port.submit(one, partial)).additions![0];
    assert.deepEqual(first.doubts, [{ field: null, reason: "unread-pages" }]);
    assert.equal(
      (await target(f.store, f.object)).row.known[duration],
      "not-reported",
    );
    const shownRun = (await f.store.runs(f.dataset)).find(
      ({ run }) => run === "fill",
    )!;
    await f.change([energy]);
    const other = f.add({ [energy]: held("7", "nJ") });
    other.run = "later";
    taken(await f.port.submit(other, current()));
    await f.store.dismiss(shownRun.readings);
    const after = (await target(f.store, f.object)).row;
    assert.notProperty(after.known, duration);
    assert.equal(after.known?.[energy], "found");
    assert.deepEqual(after.added, [energy]);
    await f.change([duration, energy]);
    const prefix = await logText(f.env);
    const answer = await f.store
      .readings("Codex")
      .submit({ ...one, run: "retry" }, partial);
    assert.equal(answer.kind, "refused");
    if (answer.kind === "refused")
      assert.deepInclude(answer.faults, {
        point: null,
        addition: 0,
        field: duration,
        reason: "refused-by-user",
      });
    assert.equal(await logText(f.env), prefix);
  });

  it("keeps an untouched addition's unread-pages doubt without duplicating the result's doubt", async function () {
    const f = await setup([power, duration]);
    const point = laser();
    point.values[duration] = absent;
    const { object } = taken(
      await f.port.submit(input(f.dataset, { points: [point] }), partlyRead()),
    ).readings[0];
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      extract: [power, duration, energy],
    });
    const [addition] = taken(
      await f.port.submit(
        input(f.dataset, {
          run: "fill energy",
          additions: [{ result: object, values: { [energy]: absent } }],
        }),
        partlyRead(),
      ),
    ).additions!;
    const unread = [{ field: null, reason: "unread-pages" as const }];
    assert.deepEqual(addition.doubts, unread);
    assert.deepEqual((await target(f.store, object)).row.doubts, unread);

    const correct = async (
      store: typeof f.store,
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
      const [entry] = (await acts(f.env)).at(-1)!.entries;
      assert.equal(entry.kind, "result");
      return entry.body;
    };
    const withBoth = await correct(f.store, power, "46", "mW");
    const verifyAddition = async (store: typeof f.store) => {
      const { row } = await target(store, object);
      assert.deepEqual(row.added, [energy]);
      assert.deepEqual(row.point.values[energy], absent);
      assert.deepEqual(row.doubts, unread);
      assert.equal(row.state, "doubtful");
      assert.deepEqual(await store.toLookAt(f.dataset), [A]);
    };
    await verifyAddition(f.store);
    await close(f.store);
    await putDatabase(f.env);
    const rebuilt = await open(f.env);
    await verifyAddition(rebuilt);
    assert.deepInclude(await correct(rebuilt, duration, "9", "ns"), {
      beside: [addition.entry],
      doubts: [],
    });
    await verifyAddition(rebuilt);
    await correct(rebuilt, energy, "10", "nJ");
    const { row } = await target(rebuilt, object);
    assert.isEmpty(row.added);
    assert.isEmpty(row.doubts);
    assert.isEmpty(await rebuilt.toLookAt(f.dataset));
    assert.deepInclude(
      withBoth,
      {
        beside: [addition.entry],
        doubts: unread,
      },
      "the result must retain its own unread-pages in addition to the untouched addition",
    );
  });

  it("serializes two clients filling the same field after a user changes the row", async function () {
    const f = await withRow();
    await f.change([duration]);
    const { row } = await target(f.store, f.object);
    assert.equal(
      (await save(f.store, row, { ...row.point, name: "User label" })).kind,
      "saved",
    );
    const before = (await acts(f.env)).length;
    const attempts = ["8", "9"].map((value) =>
      f.add({ [duration]: held(value, "ns") }),
    );
    const answers = await Promise.all([
      f.port.submit(attempts[0], current()),
      f.store.readings("Codex").submit(attempts[1], current()),
    ]);
    assert.sameMembers(
      answers.map(({ kind }) => kind),
      ["taken", "refused"],
    );
    const winner = answers.findIndex(({ kind }) => kind === "taken");
    assert.deepEqual(answers[1 - winner], {
      kind: "refused",
      faults: [
        { point: null, addition: 0, field: duration, reason: "already-there" },
      ],
    });
    const after = (await target(f.store, f.object)).row;
    assert.equal(after.point.name, "User label");
    assert.deepEqual(
      after.point.values[duration],
      attempts[winner].additions[0].values[duration],
    );
    assert.lengthOf(await acts(f.env), before + 1);
  });

  it("rechecks an addition queued behind a user saving the same field", async function () {
    const f = await withRow();
    await f.change([duration]);
    const prior = await target(f.store, f.object);
    const typed = { value: held("12", "ns").value, place: null };
    const pause = gate();
    f.env.onStep = async (step) => {
      if (step !== "before-log") return;
      delete f.env.onStep;
      await pause.hold();
    };
    const saving = save(
      f.store,
      prior.row,
      {
        ...prior.row.point,
        values: { ...prior.row.point.values, [duration]: typed },
      },
      prior.view.state,
    );
    let waiting: ReturnType<typeof f.port.submit> | undefined;
    try {
      await pause.entered();
      waiting = f.port.submit(
        f.add({ [duration]: held("8", "ns") }),
        current(),
      );
    } finally {
      pause.release();
      const [saved, added] = await Promise.all([saving, waiting]);
      assert.equal(saved.kind, "saved");
      if (waiting)
        assert.deepEqual(added, {
          kind: "refused",
          faults: [
            {
              point: null,
              addition: 0,
              field: duration,
              reason: "already-there",
            },
          ],
        });
    }
    assert.deepEqual(
      (await target(f.store, f.object)).row.point.values[duration],
      typed,
    );
    assert.isFalse(
      (await acts(f.env)).some(({ entries }) =>
        entries.some(({ kind }) => kind === "addition"),
      ),
    );
  });

  for (const unavailable of [
    "removed",
    "dismissed",
    "waiting",
    "conflict",
    "locked",
    "foreign",
    "unknown",
  ] as const) {
    it(
      "refuses a " +
        unavailable +
        " addition target exactly like an unknown one",
      async function () {
        const f = await withRow();
        let store = f.store;
        let object = f.object;
        const { row } = await target(store, object);
        if (unavailable === "removed") await save(store, row, "removed");
        if (unavailable === "dismissed") await store.dismiss([f.reading]);
        if (unavailable === "unknown") object = uuid();
        if (unavailable === "foreign") {
          await store.setMembers(f.dataset, [{ of: B, body: { state: "in" } }]);
          object = (
            await store.saveResult({
              paper: B,
              snapshot: SNAPSHOT,
              state: (await store.paper(B)).state,
              object: null,
              point: {
                ...row.point,
                values: Object.fromEntries(
                  Object.entries(row.point.values).map(([id, { value }]) => [
                    id,
                    { value, place: null },
                  ]),
                ),
              },
            })
          ).view.rows[0].object;
        }
        if (unavailable === "waiting") {
          const point = laser("38", "Waiting");
          point.values[duration] = absent;
          point.values[energy] = absent;
          const answer = taken(
            await f.port.submit(
              input(f.dataset, { run: "waiting", points: [point] }),
              current(),
            ),
          );
          assert.isTrue(answer.waits);
          object = answer.readings[0].object;
        }
        if (unavailable === "conflict" || unavailable === "locked") {
          const last = (await acts(f.env)).at(-1)!;
          await close(store);
          // Author-made competing (or unknown-format) heads reproduce a log not writable by this client.
          const heads = ["first head", "second head"].map((name) =>
            resultEntry(
              {
                paper: A,
                snapshot: SNAPSHOT,
                point: { ...row.point, name },
                checked: true,
                readings: [f.reading],
                doubts: [],
              },
              object,
            ),
          );
          if (unavailable === "locked") heads[1].format++;
          await append(f.env, { number: last.number + 1, entries: heads });
          store = await open(f.env);
          const view = await store.paper(A);
          assert.include(
            unavailable === "locked"
              ? view.locked
              : view.conflicts.map(({ object }) => object),
            object,
          );
        }
        await store.saveDataset(f.dataset, {
          ...DATASET,
          extract: [power, duration],
        });
        const prefix = await logText(f.env);
        assert.deepEqual(
          await store
            .readings("Claude")
            .submit(f.add({ [duration]: held("8", "ns") }, object), current()),
          {
            kind: "refused",
            faults: [
              {
                point: null,
                addition: 0,
                field: null,
                reason: "no-such-result",
              },
            ],
          },
        );
        assert.equal(await logText(f.env), prefix);
      },
    );
  }

  it("checks contradictions against the values already on record", async function () {
    const f = await withRow();
    const pump = "absorbed-pump-power";
    await f.change([pump]);
    const paper = current();
    paper.pages[0].pages[0]!.blocks.push({
      type: "paragraph",
      text: "Absorbed pump power: 50 mW.",
    });
    const answer = taken(
      await f.port.submit(f.add({ [pump]: held("50", "mW") }), paper),
    );
    assert.include(
      answer.additions![0].doubts.map(({ reason }) => reason),
      "contradiction",
    );
    assert.equal((await target(f.store, f.object)).row.known?.[power], "found");
    assert.deepEqual(
      missingOf((await target(f.store, f.object)).row, [mode, medium, pump]),
      [],
    );
  });
});
