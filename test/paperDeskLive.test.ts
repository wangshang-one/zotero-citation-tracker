import { assert } from "chai";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  logText,
  num,
  point,
  savePoint,
  submit,
} from "./paperDataFixtures";
import {
  C,
  D,
  cleanupDesk,
  deskFixture,
  hidden,
  libraryPaper,
  power,
  resultHistory,
} from "./paperDeskFixtures";
import { gate, latch, within } from "./paperServiceFixtures";

function afterLookupCallbacks() {
  return new Promise<void>((resolve) =>
    Services.tm.dispatchToMainThread(resolve),
  );
}

describe("Paper desk: drafts and live views", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  it("retains all drafts across cards, datasets and view consumers, even after a result or item is gone", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Second",
      fields: ["wavelength"],
      chart: null,
    });
    const card = await f.openCard(row.object);
    f.desk.type(card, hidden, { text: "Nd:YAG outside either set of columns" });
    const before = await logText(f.env);
    assert.deepEqual(await f.desk.check(f.currentCard()), { kind: "draft" });
    assert.deepEqual(await f.desk.remove(f.currentCard()), { kind: "draft" });
    assert.equal(await logText(f.env), before);
    assert.isTrue(
      f.displayed().rows.find(({ row: item }) => item.object === row.object)
        ?.draft,
    );
    f.desk.openCard(null);
    assert.isNull(f.desk.shown().card);

    await f.openCard(null, B);
    f.desk.typeName(f.currentCard(), "manual point");
    f.desk.type(f.currentCard(), hidden, { text: "Yb:YAG" });
    f.desk.openDataset(second);
    await f.settled();
    assert.isNull(f.desk.shown().card);
    assert.deepEqual(
      f.desk.shown().drafts.map(({ paper, object, name, gone }) => ({
        paper,
        object,
        name,
        gone,
      })),
      [
        { paper: A, object: row.object, name: row.point.name, gone: false },
        { paper: B, object: null, name: "manual point", gone: false },
      ],
    );
    const restored = await f.openCard(row.object);
    assert.deepInclude(
      restored.fields.find(({ field }) => field === hidden)?.draft,
      { text: "Nd:YAG outside either set of columns" },
    );

    assert.equal(
      (
        await f.store.saveResult({
          paper: A,
          object: row.object,
          state: (await f.store.paper(A)).state,
          snapshot: SNAPSHOT,
          point: "removed",
        })
      ).kind,
      "saved",
    );
    f.papers.delete(B);
    f.desk.openDataset(null);
    await f.settled();
    // A newly attached window reads the same plugin-scoped desk.
    const redraw = f.desk.shown();
    assert.deepInclude(redraw.drafts[0], { object: row.object, gone: true });
    assert.deepInclude(redraw.drafts[1], {
      paper: B,
      object: null,
      name: "manual point",
    });
    const gone = await f.openCard(
      redraw.drafts[0].object,
      redraw.drafts[0].paper,
    );
    assert.isTrue(gone.gone);
    assert.deepInclude(
      gone.fields.find(({ field }) => field === hidden)?.draft,
      { text: "Nd:YAG outside either set of columns" },
    );
    f.desk.giveUp(gone);
    const manual = await f.openCard(null, B);
    assert.deepInclude(
      manual.fields.find(({ field }) => field === hidden)?.draft,
      { text: "Yb:YAG" },
    );
    assert.deepEqual(await f.desk.save(manual), { kind: "not-ready" });
    f.desk.giveUp(f.currentCard());
    assert.isEmpty(f.desk.shown().drafts);
    assert.isEmpty((await f.store.paper(B)).rows);
  });

  it("restores stored values on take-back and distinguishes equivalent numbers, empty and not-reported", async function () {
    const f = await deskFixture();
    const [row] = (
      await savePoint(f.store, point("0.35", "Manual", power, null))
    ).rows;
    const original = await f.openCard(row.object);
    const before = await logText(f.env);
    f.desk.type(original, power, { text: "0.35 mW" });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "not-ready" });
    assert.equal(await logText(f.env), before);
    f.desk.type(f.currentCard(), power, { text: "0.350 mW" });
    const draft = f.currentCard().fields.find(({ field }) => field === power);
    assert.deepInclude(draft?.draft, {
      typed: { kind: "value", value: num("0.350", "mW") },
    });
    f.desk.type(f.currentCard(), power, null);
    assert.deepInclude(
      f.currentCard().fields.find(({ field }) => field === power),
      { value: num("0.35", "mW"), draft: null },
    );
    f.desk.type(f.currentCard(), power, { text: "   " });
    f.desk.type(f.currentCard(), hidden, { notReported: true });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    const last = (await resultHistory(f.store, row.object)).at(-1)!;
    assert.deepEqual(last.body.point.values, {
      [hidden]: { value: { kind: "not-reported" }, place: null },
    });
  });

  it("requires both a manual name and a value and persists Zotero's title with exactly the whole draft", async function () {
    const f = await deskFixture();
    const card = await f.openCard(null);
    const before = await logText(f.env);
    f.desk.typeName(card, "Manual result");
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "not-ready" });
    f.desk.typeName(f.currentCard(), "");
    f.desk.type(f.currentCard(), hidden, { text: "Nd:YAG" });
    f.desk.type(f.currentCard(), power, { text: "1.2×10³ mW" });
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "not-ready" });
    assert.equal(await logText(f.env), before);
    f.desk.typeName(f.currentCard(), "Manual result");
    assert.deepEqual(await f.desk.save(f.currentCard()), { kind: "saved" });
    const [row] = (await f.store.paper(A)).rows;
    assert.deepInclude(row.snapshot, { title: "Live title A" });
    assert.equal(row.state, "checked");
    assert.deepEqual(row.point, {
      name: "Manual result",
      why: "other",
      values: {
        [hidden]: { value: { kind: "text", text: "Nd:YAG" }, place: null },
        [power]: { value: num("1.2e3", "mW"), place: null },
      },
    });
    assert.deepEqual(
      (await resultHistory(f.store, row.object)).at(-1)!.body.point,
      row.point,
    );
  });

  it("reprojects the table after an AI act without renewing an open card, even when a listener throws", async function () {
    const f = await deskFixture();
    const manual = await f.openCard(null);
    const stopThrow = f.desk.watch(() => {
      throw new Error("private path");
    });
    let notifications = 0;
    const stop = f.desk.watch(() => {
      notifications++;
    });
    try {
      const [reading] = (await submit(f.store)).readings;
      await f.settled();
      assert.isAbove(notifications, 0);
      assert.deepEqual(
        f.displayed().rows[0].row,
        (await f.store.paper(A)).rows[0],
      );
      assert.equal(f.displayed().rows[0].row.object, reading.object);
      assert.deepEqual(
        { ...f.currentCard(), id: manual.id, stale: manual.stale },
        manual,
      );
      assert.isTrue(f.currentCard().stale);
      assert.notInclude(JSON.stringify(f.desk.shown()), "private path");
    } finally {
      stop();
      stopThrow();
    }
  });

  for (const scope of ["same dataset", "another dataset"] as const) {
    it(
      "keeps a newer answer when an older lookup comes in after it in " + scope,
      async function () {
        const f = await deskFixture({ limit: 5000 });
        const old = gate();
        const returning = latch();
        const paper = f.partsForDesk.library.paper;
        let captured = false;
        f.partsForDesk.library.paper = async (path) => {
          const answer = await paper(path);
          if (path === A && !captured) {
            captured = true;
            await old.hold();
            returning.release();
          }
          return answer;
        };
        f.desk.openDataset(null);
        f.desk.openDataset(f.dataset);
        try {
          await old.entered();
          f.papers.set(A, libraryPaper("Newer title"));
          const newDataset =
            scope === "same dataset"
              ? f.dataset
              : await f.store.saveDataset(null, {
                  ...DATASET,
                  name: "Newer",
                });
          await f.store.setMembers(newDataset, [
            { of: A, body: { state: "in" } },
          ]);
          if (scope === "another dataset") f.desk.openDataset(newDataset);
          await f.settled();
          assert.equal(f.displayed().papers[0].snapshot?.title, "Newer title");
          old.release();
          await within(returning.pending, "older dependency returning");
          await afterLookupCallbacks();
          await f.settled();
          assert.equal(f.displayed().object, newDataset);
          assert.equal(f.displayed().papers[0].snapshot?.title, "Newer title");
        } finally {
          old.release();
        }
      },
    );
  }

  it("projects independent library lookups, distinguishing gone, unknown and duplicate", async function () {
    const f = await deskFixture({ limit: 500 });
    const fail = "users/7/items/QQQQ7777";
    const hang = "users/7/items/RRRR8888";
    const late = "users/7/items/SSSS9999";
    const goneWithoutData = "users/7/items/TTTT2222";
    await savePoint(f.store);
    f.papers.delete(A);
    for (const path of [fail, hang, late])
      f.papers.set(
        path,
        libraryPaper("Known address with unavailable metadata"),
      );
    f.papers.set(C, { ...libraryPaper("Duplicate"), sameDoi: [B, D] });
    f.papers.set(B, { ...libraryPaper("Also has data"), sameDoi: [C, D] });
    f.papers.set(D, { ...libraryPaper("Another with data"), sameDoi: [B, C] });
    await savePoint(f.store, undefined, B);
    await savePoint(f.store, undefined, D);
    const delay = gate();
    const returning = latch();
    const paper = f.partsForDesk.library.paper;
    f.partsForDesk.library.paper = async (path) => {
      if (path === hang) return new Promise<never>(() => {});
      if (path === fail) throw new Error("private title");
      if (path === late) {
        await delay.hold();
        returning.release();
        return libraryPaper("Too late");
      }
      return paper(path);
    };
    f.desk.openDataset(null);
    try {
      await f.store.setMembers(
        f.dataset,
        [fail, hang, late, C, D, goneWithoutData].map((of) => ({
          of,
          body: { state: "in" },
        })),
      );
      f.desk.openDataset(f.dataset);
      await delay.entered();
      await within(f.desk.settled(), "healthy lookups and lookup limits");
      const get = (path: string) =>
        f.displayed().papers.find(({ paper }) => paper === path);
      for (const path of [fail, hang, late]) {
        assert.deepInclude(get(path), {
          library: "unknown",
          snapshot: null,
          twins: null,
        });
      }
      assert.isUndefined(get(A), "a gone address with data is hidden");
      assert.isUndefined(
        get(goneWithoutData),
        "a gone address without data is hidden",
      );
      assert.equal(get(C)?.library, "there");
      assert.isTrue(get(C)?.twins?.duplicate);
      assert.sameMembers(get(C)?.twins?.papers ?? [], [B, D]);
      assert.deepInclude(get(B), {
        library: "there",
        twins: { duplicate: false, papers: [D] },
      });
      assert.deepInclude(get(D), {
        library: "there",
        twins: { duplicate: false, papers: [B] },
      });
      delay.release();
      await within(returning.pending, "timed out dependency returning");
      await afterLookupCallbacks();
      await f.settled();
      assert.deepInclude(get(late), {
        library: "unknown",
        snapshot: null,
        twins: null,
      });
      assert.notInclude(JSON.stringify(f.desk.shown()), "private title");
    } finally {
      delay.release();
    }
  });
});
