import { assert } from "chai";
import {
  A,
  DATASET,
  file,
  logText,
  point,
  putDatabase,
  savePoint,
  submit,
} from "./paperDataFixtures";
import {
  cleanupDesk,
  deskFixture,
  hidden,
  power,
  resultHistory,
  runningStore,
} from "./paperDeskFixtures";
import { gate } from "./paperServiceFixtures";

describe("Paper desk: card confirmation regressions", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  for (const chosen of ["checked", "doubtful"] as const) {
    it(
      "keeps the chosen " +
        chosen +
        " head and only its readings when both points are equal",
      async function () {
        const f = await deskFixture({ equalConflict: true });
        const seen = f.displayed().toLookAt.find(({ paper }) => paper === A)!;
        const [conflict] = seen.conflicts;
        assert.lengthOf(conflict.results, 2);
        assert.deepEqual(conflict.results[0].point, conflict.results[1].point);
        const selected = conflict.results.find(
          ({ state }) => state === chosen,
        )!;
        const heads = await resultHistory(f.store, conflict.object);
        const readings = heads.find(({ id }) => id === selected.entry)!.body
          .readings;
        assert.lengthOf(readings, 1);
        assert.isEmpty(seen.waiting);
        assert.deepEqual(
          await f.desk.settleConflict(seen, conflict.object, selected.entry),
          { kind: "saved" },
        );
        await f.settled();
        const kept = {
          object: conflict.object,
          point: selected.point,
          state: chosen,
          doubts: selected.doubts,
        };
        assert.deepInclude((await f.store.paper(A)).rows[0], kept);
        assert.deepInclude(f.displayed().rows[0].row, kept);
        assert.deepEqual(
          (await resultHistory(f.store, conflict.object)).at(-1)!.body.readings,
          readings,
        );
        assert.isEmpty(
          f.displayed().toLookAt.flatMap(({ waiting }) => waiting),
        );
        await f.desk.reopen();
        await f.settled();
        const store = runningStore(f.part);
        assert.notStrictEqual(store, f.store);
        assert.deepInclude((await store.paper(A)).rows[0], kept);
        assert.deepInclude(f.displayed().rows[0].row, kept);
        assert.deepEqual(
          (await resultHistory(store, conflict.object)).at(-1)!.body.readings,
          readings,
        );
        assert.isEmpty(
          f.displayed().toLookAt.flatMap(({ waiting }) => waiting),
        );
      },
    );
  }

  it("keeps a later draft revision even when its text matches the saved revision", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    f.desk.type(await f.openCard(row.object), hidden, { text: "Nd:YAG" });
    const first = f.currentCard();
    const pause = gate();
    f.env.onStep = async (step) => {
      if (step === "before-log") await pause.hold();
    };
    const saving = f.desk.save(first);
    try {
      await pause.entered();
      f.desk.type(f.currentCard(), hidden, { text: "Yb:YAG" });
      f.desk.type(f.currentCard(), hidden, { text: "Nd:YAG" });
      assert.notEqual(f.currentCard().id, first.id);
    } finally {
      pause.release();
      await Promise.allSettled([saving]);
      delete f.env.onStep;
    }
    assert.deepEqual(await saving, { kind: "saved" });
    await f.settled();
    assert.deepEqual(
      (await f.store.paper(A)).rows[0].point.values[hidden].value,
      { kind: "text", text: "Nd:YAG" },
    );
    assert.deepInclude(f.desk.shown().drafts[0], {
      paper: A,
      object: row.object,
    });
    assert.deepInclude(
      f.currentCard().fields.find(({ field }) => field === hidden)?.draft,
      { text: "Nd:YAG" },
    );
  });

  for (const act of ["save", "check", "remove"] as const) {
    for (const destination of ["same dataset", "another dataset"] as const) {
      it(
        "a late " + act + " leaves the reopened card intact in " + destination,
        async function () {
          const f = await deskFixture();
          const [reading] = (await submit(f.store)).readings;
          const dataset =
            destination === "same dataset"
              ? f.dataset
              : await f.store.saveDataset(null, {
                  ...DATASET,
                  name: "Second",
                  fields: ["wavelength", power],
                });
          if (dataset !== f.dataset)
            await f.store.setMembers(dataset, [
              { of: A, body: { state: "in", pdfs: [] } },
            ]);
          const original = await f.openCard(reading.object);
          if (act === "save")
            f.desk.type(original, hidden, { text: "Sent draft" });
          const submitted = f.currentCard();
          const pause = gate();
          f.env.onStep = async (step) => {
            if (step === "before-log") await pause.hold();
          };
          const pressing = f.desk[act](submitted);
          const reopen = async () => {
            await pause.entered();
            if (act === "save")
              f.desk.type(f.currentCard(), hidden, { text: "Later draft" });
            f.desk.openCard(null);
            if (dataset !== f.dataset) f.desk.openDataset(dataset);
            await f.settled();
            return f.openCard(reading.object);
          };
          let reopened: Awaited<ReturnType<typeof reopen>>;
          try {
            reopened = await reopen();
            assert.notEqual(reopened.id, submitted.id);
            assert.isFalse(reopened.stale);
            assert.equal(
              reopened.fields[0].field,
              dataset === f.dataset ? power : "wavelength",
            );
          } finally {
            pause.release();
            await Promise.allSettled([pressing]);
            delete f.env.onStep;
          }
          assert.deepEqual(await pressing, { kind: "saved" });
          await f.settled();
          assert.equal(f.displayed().object, dataset);
          assert.deepEqual(f.desk.shown().card, { ...reopened, stale: true });
          const [row] = (await f.store.paper(A)).rows;
          if (act === "remove") assert.isUndefined(row);
          else if (act === "check") assert.equal(row.state, "checked");
          else
            assert.deepEqual(row.point.values[hidden].value, {
              kind: "text",
              text: "Sent draft",
            });
        },
      );
    }
  }

  it("closes the card on removal of its own result", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    assert.deepEqual(await f.desk.remove(await f.openCard(row.object)), {
      kind: "saved",
    });
    await f.settled();
    assert.isEmpty((await f.store.paper(A)).rows);
    assert.isNull(f.desk.shown().card);
  });

  it("closes the card when its gone result's draft is given up", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    f.desk.type(await f.openCard(row.object), hidden, {
      text: "Keep until given up",
    });
    const { state } = await f.store.paper(A);
    assert.equal(
      (
        await f.store.saveResult({
          paper: A,
          state,
          object: row.object,
          snapshot: row.snapshot,
          point: "removed",
        })
      ).kind,
      "saved",
    );
    const gone = await f.openCard(row.object);
    assert.isTrue(gone.gone);
    assert.isTrue(gone.draft);
    f.desk.giveUp(gone);
    assert.isEmpty(f.desk.shown().drafts);
    assert.isNull(f.desk.shown().card);
  });

  it("resets the manual card for the next point after saving", async function () {
    const f = await deskFixture();
    f.desk.typeName(await f.openCard(null), "First manual point");
    f.desk.type(f.currentCard(), power, { text: "105 mW" });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    await f.settled();
    assert.lengthOf((await f.store.paper(A)).rows, 1);
    const next = f.currentCard();
    assert.deepInclude(next, {
      paper: A,
      object: null,
      name: "",
      typedName: null,
      draft: false,
    });
    assert.isTrue(
      next.fields.every(({ value, draft }) => value === null && draft === null),
    );
  });

  it("shows a fault for a draft field missing from the older reopened store", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store, point("38", "Base", power, null)))
      .rows;
    const earlier = await logText(f.env);
    const field = await f.store.saveField(null, {
      name: "Sample note",
      meaning: "Test-only label",
      type: { kind: "text" },
    });
    f.desk.type(await f.openCard(row.object), field, {
      text: "Keep the original draft",
    });
    assert.isTrue(f.currentCard().draft);
    f.settings.enabled = false;
    await f.part.apply();
    await f.settled();
    // The old fixture log never had this field. Rebuild SQLite from it.
    await IOUtils.writeUTF8(file(f.env, "log"), earlier);
    await putDatabase(f.env);
    f.settings.enabled = true;
    await f.part.apply();
    await f.settled();
    assert.notProperty(await runningStore(f.part).fields(), field);
    const card = await f.openCard(row.object);
    const missing = card.fields.find((one) => one.field === field);
    assert.deepInclude(missing?.draft, {
      kind: "text",
      text: "Keep the original draft",
    });
    assert.deepInclude(
      missing?.draft?.kind === "text" ? missing.draft.typed : null,
      { kind: "fault" },
    );
    assert.deepEqual(await f.desk.save(card), { kind: "not-ready" });
    assert.equal(await logText(f.env), earlier);
  });
});
