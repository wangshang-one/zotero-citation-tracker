import { assert } from "chai";
import type { Source, Values } from "../src/modules/paperData/contract";
import { current, held, save, taken } from "./paperC1Fixtures";
import { A, DATASET, PDF, PDF2, num } from "./paperDataFixtures";
import { deskFixture, hidden, libraryPaper, power } from "./paperDeskFixtures";
import {
  acrossPages,
  openValue,
  pointWith,
  pump,
  sourcePages,
} from "./paperOpenValueFixtures";
import {
  cleanupViews,
  endWindow,
  openView,
  startWindow,
  until,
} from "./paperViewFixture";

const OPEN = openValue(undefined, [
  { ...held("2", "W").place!, page: 1, label: "ii" },
]);

/** A result in a dataset that asks for the pump power. */
async function shown(
  values: Values = { [pump]: OPEN },
  sources: Source[] = [{ ...PDF, version: "published" }],
) {
  const f = await deskFixture();
  f.papers.set(A, libraryPaper("Live title A", [PDF.key, PDF2.key]));
  f.hashes.set(PDF2.key, PDF2.md5);
  const asked = Object.keys(pointWith(values).values);
  await f.store.saveDataset(f.dataset, {
    ...DATASET,
    fields: [power, pump],
    extract: asked,
  });
  const submit = async (values: Values, run: string) =>
    taken(
      await f.store.readings("Claude").submit(
        {
          dataset: f.dataset,
          paper: A,
          run,
          guide: "1",
          points: [pointWith(values)],
          additions: [],
          sources,
          seen: [PDF, PDF2],
        },
        { ...current(), pdfs: [PDF, PDF2], pages: sourcePages() },
      ),
    ).readings[0];
  const { object } = await submit(values, "first");
  await f.settled();
  const row = async () =>
    (await f.store.paper(A)).rows.find((one) => one.object === object)!;
  return { ...f, object, submit, row };
}

const [first, second] = OPEN.value.answers;

describe("The view of the data: an open value", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  it("shows each answer with the way to its page and its own doubts, and the evidence against them", async function () {
    const f = await shown();
    const page = await openView(f.desk);
    assert.include(
      page.words(),
      "To be verified: 2 W / 3 W · Conflicting evidence",
      "the table",
    );
    await page.openCard(f.object);
    const field = page.field(pump);
    const entries = page.all(".data-answers > li", field);
    assert.lengthOf(entries, 3);
    assert.include(page.words(field), "To be verified");
    assert.include(page.words(entries[0]), "2 W");
    assert.include(page.words(entries[1]), "3 W");
    assert.include(page.words(entries[1]), "Figure 2");
    assert.include(page.words(entries[1]), "read from a figure");
    assert.notInclude(page.words(entries[0]), "read from a figure");
    assert.include(page.words(entries[2]), "Conflicting evidence");
    assert.include(page.words(entries[2]), "Page ii");
    assert.isEmpty(page.all("[data-act='take-answer']", entries[2]));
    assert.include(page.words(field), "contradicts itself");

    for (const entry of entries)
      page.press(page.one("[data-act='open-place']", entry));
    await until(() => f.opened.length === 3, "each page to be opened");
    assert.sameDeepMembers(
      f.opened.map((one) => one.page),
      [0, 0, 1],
    );
  });

  it("takes an answer with one press as a draft that can be taken back, and saves it unchecked with its doubt", async function () {
    const f = await shown();
    const page = await openView(f.desk);
    await page.openCard(f.object);
    const take = (answer: number) =>
      page.one(`[data-act='take-answer'][data-answer='${answer}']`, page.card!);

    page.press(take(0));
    await page.drawn();
    assert.isEmpty(page.all("[data-act='take-answer']", page.field(pump)));
    assert.deepEqual((await f.row()).point.values[pump], OPEN, "a draft");
    page.press(page.act("take-back", page.field(pump)));
    await page.drawn();
    assert.isFalse(f.currentCard().draft);

    page.press(take(1));
    await page.drawn();
    assert.include(page.words(page.field(pump)), "read from a figure");
    page.press(page.act("save", page.card!));
    await until(
      async () => (await f.row()).point.values[pump].value.kind === "number",
      "the answer to be saved",
    );
    const row = await f.row();
    assert.deepEqual(row.point.values[pump], second);
    assert.notEqual(row.state, "checked");
    assert.deepEqual(
      row.doubts.filter(({ field }) => field === pump),
      [{ field: pump, reason: "from-figure" }],
    );
  });

  it("leads from the list to look at to the page of each answer and of the evidence", async function () {
    const f = await shown();
    const page = await openView(f.desk);
    page.press(page.act("show-look"));
    await page.drawn();
    const entry = page.one(`article[data-object="${f.object}"]`);
    assert.include(page.words(entry), "To be verified: 2 W / 3 W");
    assert.equal(
      page.words(entry).split("contradicts itself").length,
      2,
      "said once",
    );
    for (const link of page.all("[data-act='open-place']", entry))
      page.press(link);
    await until(() => f.opened.length === 2, "both pages to be opened");
    assert.sameMembers(
      f.opened.map((one) => one.page),
      [0, 1],
    );
  });

  it("leads to the page of each answer and names its version where they differ", async function () {
    const open = acrossPages();
    const f = await shown({ [pump]: open }, [
      { ...PDF, version: "preprint" },
      { ...PDF2, version: "supplement" },
    ]);
    const other = await f.submit({ [pump]: open }, "second");
    await f.settled();
    const page = await openView(f.desk);
    assert.include(page.words(), "Preprint", "the table");
    await page.openCard(f.object);
    const ways = [
      [PDF.key, 1, "Preprint"],
      [PDF2.key, 0, "Supplement"],
      [PDF.key, 0, ""],
    ] as const;
    for (const root of [
      () => page.field(pump),
      () => page.one(`[data-entry='${other.entry}']`, page.card!),
    ])
      for (const [n, [key, number, version]] of ways.entries()) {
        const entry = page.all(".data-answers > li", root())[n];
        assert.include(page.words(entry), version);
        if (!version) assert.notMatch(page.words(entry), /Preprint|Supplement/);
        f.opened.length = 0;
        page.press(page.one("[data-act='open-place']", entry));
        await until(() => f.opened.length === 1, "the page to be opened");
        // The answer is drawn into the card.
        await page.drawn();
        assert.deepEqual(f.opened, [{ paper: A, key, page: number }]);
      }
    page.press(page.act("show-look"));
    await page.drawn();
    const entry = page.one(`article[data-object="${f.object}"]`);
    assert.lengthOf(page.all("[data-act='open-place']", entry), 3);
  });

  it("does not let a row with an open value be checked, and says why", async function () {
    const f = await shown();
    const page = await openView(f.desk);
    await page.openCard(f.object);
    page.press(page.act("check", page.card!));
    await until(
      () => page.words().includes("still to be verified"),
      "the reason to be shown",
    );
    assert.notEqual((await f.row()).state, "checked");
  });

  it("shows an open value of a waiting reading, and lets its answers be taken only from the result", async function () {
    const f = await shown({ [pump]: held("2", "W") });
    const corrected = structuredClone((await f.row()).point);
    corrected.values[hidden] = {
      value: { kind: "text", text: "Yb:YAG" },
      place: null,
    };
    await save(f.store, await f.row(), corrected);
    const waiting = await f.submit({ [pump]: OPEN }, "second");
    await f.settled();
    const page = await openView(f.desk);
    await page.openCard(f.object);
    const entry = page.one(`[data-entry='${waiting.entry}']`, page.card!);
    assert.include(page.words(entry), "To be verified");
    const entries = page.all(".data-answers > li", entry);
    assert.lengthOf(entries, 3);
    for (const [n, said] of [
      ["2 W", "Page 1"],
      ["3 W", "Page 1 · Figure 2", "read from a figure"],
      ["Conflicting evidence", "Page ii"],
    ].entries())
      for (const text of said) assert.include(page.words(entries[n]), text);
    assert.isEmpty(page.all("[data-act='take-answer']", entry));

    assert.isTrue(f.desk.takeFields(f.currentCard(), waiting.entry, [pump]));
    await page.drawn();
    const field = page.field(pump);
    assert.lengthOf(page.all(".data-answers > li", field), 3);
    assert.isEmpty(page.all("[data-act='take-answer']", field));
    assert.isFalse(
      f.desk.takeAnswer(f.currentCard(), pump, 0),
      "the result itself has no open value",
    );
  });

  it("takes no answer that is not there, and saves none that is no more", async function () {
    const f = await shown();
    const card = await f.openCard(f.object);
    assert.isFalse(f.desk.takeAnswer(card, pump, 2));
    assert.isFalse(f.desk.takeAnswer(card, power, 0));
    assert.isFalse(f.currentCard().draft);

    assert.isTrue(f.desk.takeAnswer(card, pump, 0));
    await f.settled();
    const point = structuredClone((await f.row()).point);
    point.values[pump] = { value: num("4", "W"), place: null };
    await save(f.store, await f.row(), point);
    await f.settled();
    await f.desk.renew(f.currentCard());
    await f.settled();
    assert.equal((await f.desk.save(f.currentCard())).kind, "not-ready");
    assert.deepEqual((await f.row()).point.values[pump].value, num("4", "W"));
  });

  it("starts an edit empty and saves a typed value in the place of the open one", async function () {
    const f = await shown();
    const page = await openView(f.desk);
    await page.openCard(f.object);
    page.press(page.act("correct", page.card!));
    await page.drawn();
    const input = page.one("input", page.field(pump)) as HTMLInputElement;
    assert.equal(input.value, "");
    f.desk.type(f.currentCard(), pump, { text: "2.5 W" });
    await page.drawn();
    assert.equal((await f.desk.save(f.currentCard())).kind, "saved");
    const row = await f.row();
    assert.deepEqual(row.point.values[pump], {
      value: num("2.5", "W"),
      place: null,
    });
    assert.isEmpty(row.doubts.filter(({ field }) => field === pump));
    assert.deepEqual(first.value, num("2", "W"));
  });
});
