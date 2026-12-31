import { assert } from "chai";
import { PaperStoreStopped } from "../src/modules/paperData/contract";
import { A, num, savePoint, submit } from "./paperDataFixtures";
import {
  cleanupDesk,
  deskFixture,
  power,
  runningStore,
} from "./paperDeskFixtures";
import { gate, within } from "./paperServiceFixtures";

describe("Paper desk: answers from a write as its store is retired", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  it("reports and recovers a begun write when the thrown stop uses the default flag", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    f.desk.type(await f.openCard(row.object), power, { text: "121 mW" });
    let reached = false;
    f.env.onStep = async (step) => {
      if (step === "after-log") {
        reached = true;
        throw new PaperStoreStopped("disk-full");
      }
    };
    let answer;
    try {
      answer = await f.desk.save(f.currentCard());
    } finally {
      delete f.env.onStep;
    }
    assert.isTrue(reached, "the log was flushed before the stop");
    assert.deepEqual(answer, { kind: "failed", reason: "disk-full" });
    await f.settled();
    assert.deepEqual((await f.store.paper(A)).rows[0].point, row.point);
    assert.deepInclude(
      f.currentCard().fields.find(({ field }) => field === power)?.draft,
      { text: "121 mW" },
    );
    await f.desk.reopen();
    await f.settled();
    const recovered = runningStore(f.part);
    assert.notStrictEqual(recovered, f.store);
    assert.deepEqual(
      (await recovered.paper(A)).rows[0].point.values[power].value,
      num("121", "mW"),
    );
    assert.deepEqual(
      f.displayed().rows[0].row.point.values[power].value,
      num("121", "mW"),
    );
    const redrawn = await f.openCard(row.object);
    assert.deepInclude(
      redrawn.fields.find(({ field }) => field === power)?.draft,
      { text: "121 mW" },
    );
  });

  for (const act of ["save", "check", "remove"] as const) {
    for (const edit of ["as pressed", "with a later draft"] as const) {
      it(
        "a successful " +
          act +
          " answers without redrawing during reopen, " +
          edit,
        async function () {
          const f = await deskFixture();
          const [reading] = (await submit(f.store)).readings;
          const card = await f.openCard(reading.object);
          if (act === "save") f.desk.type(card, power, { text: "121 mW" });
          const pressed = f.currentCard();
          const writing = gate();
          const retiring = gate();
          const close = f.store.close;
          f.store.close = async () => {
            await retiring.hold();
            await close();
          };
          f.env.onStep = async (step) => {
            if (step === "before-log") await writing.hold();
          };
          let reopening: Promise<void> | undefined;
          const unwatch = f.store.watch(() => {
            unwatch();
            reopening = f.desk.reopen();
          });
          const pressing = f.desk[act](pressed);
          const expectedDraft = edit === "with a later draft";
          try {
            await writing.entered();
            if (expectedDraft)
              f.desk.type(f.currentCard(), power, { text: "122 mW" });
            const beforeAnswer = f.currentCard();
            writing.release();
            await retiring.entered();
            assert.deepEqual(f.part.state(), { state: "starting" });
            assert.deepEqual(
              await within(pressing, "press answer before the new store opens"),
              { kind: "saved" },
            );
            assert.deepEqual(f.part.state(), { state: "starting" });
            const afterAnswer = f.currentCard();
            const { fields, ...picture } = beforeAnswer;
            if (act === "save" && !expectedDraft) {
              assert.notEqual(afterAnswer.id, beforeAnswer.id);
              assert.deepEqual(afterAnswer, {
                ...picture,
                id: afterAnswer.id,
                draft: false,
                revision: null,
                fields: fields.map((field) => ({ ...field, draft: null })),
              });
            } else assert.deepEqual(afterAnswer, beforeAnswer);
            assert.equal(
              f.desk
                .shown()
                .drafts.some(({ object }) => object === reading.object),
              expectedDraft,
            );
          } finally {
            unwatch();
            writing.release();
            retiring.release();
            await Promise.allSettled([pressing, reopening]);
            f.store.close = close;
            delete f.env.onStep;
          }
          await reopening;
          await f.settled();
          const store = runningStore(f.part);
          assert.notStrictEqual(store, f.store);
          const [row] = (await store.paper(A)).rows;
          if (act === "remove") {
            assert.isUndefined(row);
            assert.isEmpty(f.displayed().rows);
          } else {
            if (act === "check") assert.equal(row.state, "checked");
            else
              assert.deepEqual(row.point.values[power].value, num("121", "mW"));
            assert.deepEqual(f.displayed().rows[0].row, row);
          }
          assert.equal(
            f.desk
              .shown()
              .drafts.some(({ object }) => object === reading.object),
            expectedDraft,
          );
          if (expectedDraft) {
            const redrawn = await f.openCard(reading.object);
            assert.deepInclude(
              redrawn.fields.find(({ field }) => field === power)?.draft,
              { text: "122 mW" },
            );
          }
        },
      );
    }
  }

  for (const action of ["openCard", "renew"] as const) {
    it(
      action + " discards a view read by the store that reopen replaced",
      async function () {
        const f = await deskFixture();
        const [reading] = (await submit(f.store)).readings;
        const initial = await f.openCard(reading.object);
        assert.equal(initial.rowState, "not-checked");
        assert.equal(
          (
            await f.store.check({
              paper: A,
              state: initial.state,
              object: reading.object,
            })
          ).kind,
          "saved",
        );
        await f.settled();

        // Capture a real view now, but return it to the desk only after reopening.
        const lag = gate();
        const paper = f.store.paper;
        let captured = false;
        f.store.paper = async (path) => {
          const view = await paper(path);
          if (path === A && !captured) {
            captured = true;
            await lag.hold();
          }
          return view;
        };
        const target = { paper: A, object: reading.object };
        let drawing: Promise<void> | undefined;
        let reopening: Promise<void> | undefined;
        try {
          if (action === "openCard") f.desk.openCard(target);
          else drawing = f.desk.renew(initial);
          await lag.entered();
          reopening = f.desk.reopen();
          await within(reopening, "new store shown while the old view is held");
          assert.notStrictEqual(runningStore(f.part), f.store);
          assert.equal(f.displayed().rows[0].row.state, "checked");
        } finally {
          lag.release();
          await Promise.allSettled([drawing, reopening]);
          f.store.paper = paper;
          await f.settled();
        }
        assert.deepEqual(
          f.desk.shown().card,
          action === "openCard" ? null : { ...initial, stale: true },
        );
      },
    );
  }
});
