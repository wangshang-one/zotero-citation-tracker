import { assert } from "chai";
import type { Place } from "../src/modules/paperData/contract";
import {
  A,
  B,
  PDF2,
  logText,
  now,
  num,
  point,
  submission,
  submit,
} from "./paperDataFixtures";
import { deskFixture, power, sourcePlace } from "./paperDeskFixtures";
import { chooseWindows } from "./paperChooseFixture";
import {
  WAYS,
  byHand,
  cleanupViews,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
  type By,
  type Page,
} from "./paperViewFixture";

/** "To look at" (decisions 8, 9 and 17), over the real desk and store. */
describe("The view of the data: what is to be looked at", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(async function () {
    for (const win of chooseWindows()) win.close();
    await cleanupViews();
  });

  after(endWindow);
  type Desk = Awaited<ReturnType<typeof deskFixture>>;

  async function look(f: Desk, by?: By): Promise<Page> {
    const page = await openView(f.desk);
    page.use(page.act("show-look"), by);
    await page.drawn();
    return page;
  }
  const waiting = async (f: Desk) =>
    (await f.store.paper(A)).waiting.map(({ object }) => object);
  const shown = (page: Page, object: string) =>
    page.all(`[data-object="${object}"]`);

  it("opens each cited PDF page once per entry", async function () {
    const f = await deskFixture();
    const [{ object }] = (
      await submit(f.store, submission([point("333", "doubtful")]))
    ).readings;
    const otherPage = { ...sourcePlace, page: 1, label: "2" };
    const otherFile = { ...sourcePlace, pdf: PDF2 };
    const stage = staged(f.desk);
    // Give the doubtful row two references on one page, one on a different
    // page and one on the same page number in another attachment.
    stage.show((view) => {
      const open = view.open!;
      return {
        ...view,
        open: {
          ...open,
          toLookAt: open.toLookAt.map((entry) => ({
            ...entry,
            doubtful: entry.doubtful.map((row) => ({
              ...row,
              point: {
                ...row.point,
                values: {
                  ...row.point.values,
                  "threshold-power": {
                    value: num("15", "mW"),
                    place: { ...sourcePlace, part: "Fig. 2" },
                  },
                  "incident-pump-power": {
                    value: num("400", "mW"),
                    place: otherPage,
                  },
                  "absorbed-pump-power": {
                    value: num("200", "mW"),
                    place: otherFile,
                  },
                },
              },
            })),
          })),
        },
      };
    });
    const opened: Place[] = [];
    stage.acts.openPlace = async (paper, place) => {
      assert.equal(paper, A);
      opened.push(place);
      return "opened";
    };
    const page = await openView(stage.desk);
    page.press(page.act("show-look"));
    await page.drawn();
    const pageButtons = () => page.acts("open-place", shown(page, object)[0]);
    assert.lengthOf(pageButtons(), 3);
    assert.equal(
      new Set(pageButtons().map((button) => page.words(button))).size,
      3,
    );
    for (let i = 0; i < 3; i++) {
      page.press(pageButtons()[i]);
      await page.drawn();
    }
    assert.deepEqual(opened, [sourcePlace, otherPage, otherFile]);
  });

  for (const by of WAYS)
    it(`shows only what is in doubt, and everything again, by ${by}`, async function () {
      const f = await deskFixture();
      const [doubtful, clear] = (
        await submit(
          f.store,
          submission([point("333", "doubtful"), point("102", "clear")]),
        )
      ).readings.map(({ object }) => object);
      const page = await look(f, by);
      assert.include(page.words(shown(page, doubtful)[0]), "333 mW");
      assert.equal(shown(page, doubtful)[0].dataset.paper, A);
      assert.isEmpty(shown(page, clear));
      page.use(page.act("show-all"), by);
      await until(() => shown(page, clear).length, "all of them");
      assert.sameMembers(page.objects, [doubtful, clear]);
    });

  for (const by of WAYS)
    it(`takes one waiting reading and dismisses one by ${by}, and leaves the others`, async function () {
      const f = await deskFixture();
      const own = await byHand(f.store, "Own", { [power]: num("38", "mW") });
      const [taken, dismissed, left] = (
        await submit(
          f.store,
          submission(
            [point("102", "one"), point("38", "two"), point("333", "three")],
            "second",
          ),
        )
      ).readings.map(({ object }) => object);
      const page = await look(f, by);
      for (const [object, value] of [
        [taken, "102 mW"],
        [dismissed, "38 mW"],
        [left, "333 mW"],
      ])
        assert.include(page.words(shown(page, object)[0]), value);
      page.use(page.actOf("take", "object", taken), by);
      await until(async () => (await waiting(f)).length === 2, "taken");
      await page.drawn();
      const { rows } = await f.store.paper(A);
      assert.sameMembers(
        rows.map(({ object }) => object),
        [own, taken],
      );
      assert.equal(
        rows.find(({ object }) => object === taken)!.state,
        "not-checked",
      );
      page.use(page.actOf("dismiss", "object", dismissed), by);
      await until(async () => (await waiting(f)).length === 1, "dismissed");
      assert.deepEqual(await waiting(f), [left]);
      assert.lengthOf((await f.store.paper(A)).rows, 2);
      await until(() => !shown(page, dismissed).length, "it is not drawn");
      assert.isNotEmpty(shown(page, left));
    });

  it("dismisses after a question exactly what the run had brought when it was asked", async function () {
    const f = await deskFixture();
    await byHand(f.store, "Own", { [power]: num("38", "mW") });
    await submit(
      f.store,
      submission([point("102", "one"), point("333", "two")], "second"),
    );
    const [other] = (
      await submit(f.store, submission([point("444", "three")], "third"))
    ).readings;
    const page = await look(f);
    assert.lengthOf(page.acts("dismiss-run"), 2, "one for each run");
    const before = await logText(f.env);
    page.press(page.acts("dismiss-run")[0]);
    page.press(page.act("no", await page.question()));
    await until(() => !page.all('[role="alertdialog"]').length, "no");
    assert.equal(await logText(f.env), before);

    page.press(page.acts("dismiss-run")[0]);
    assert.match(page.words(await page.question()), /\b2\b/, "how many");
    // The client goes on while the user reads the question.
    const [late] = (
      await submit(f.store, submission([point("555", "late")], "second"))
    ).readings;
    await page.drawn();
    page.press(page.act("yes", await page.question()));
    await until(async () => (await waiting(f)).length === 2, "dismissed");
    assert.sameMembers(await waiting(f), [other.object, late.object]);
  });

  /** "No laser result" of paper B, which is in doubt: no page of it was read. */
  async function nothingInDoubt(): Promise<Desk> {
    const f = await deskFixture();
    await submit(f.store, submission([], "none", B), { ...now(), pages: [] });
    return f;
  }

  it('enters a point by hand at "no laser result" in doubt', async function () {
    const f = await nothingInDoubt();
    const page = await look(f);
    page.press(page.actOf("by-hand", "paper", B));
    page.type(await page.newPoint(B), "Typed");
    page.type(page.input(power), "38 mW");
    page.press(
      await until(() => page.acts("save", page.card!)[0], "it can be saved"),
    );
    const { point: saved } = await until(
      async () => (await f.store.paper(B)).rows[0],
      "it is saved",
    );
    assert.equal(saved.name, "Typed");
  });

  // "Put back" undoes "Take out" at once, for a paper as for a result: the types and
  // PDFs that "Choose papers" goes by do not matter.
  for (const known of [true, false])
    it(`${known ? "puts a paper back that was taken out, a thesis without a PDF too" : "writes nothing for a paper to be put back that Zotero does not give"}`, async function () {
      const f = await nothingInDoubt();
      const [{ object }] = (
        await submit(f.store, submission([point("333", "doubtful")]))
      ).readings;
      await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
      f.papers.set(B, { ...f.papers.get(B)!, kind: "thesis", pdfs: [] });
      const page = await look(f);
      const back = page.actOf("put-back", "paper", B);
      const [doubtful] = shown(page, object);
      assert.equal(
        back.compareDocumentPosition(doubtful),
        page.win.Node.DOCUMENT_POSITION_PRECEDING,
        "what was taken out stands at the end",
      );
      const before = await logText(f.env);
      const asked = { ...(await f.store.membership(f.dataset)) };
      if (!known) f.partsForDesk.library.paper = async () => null;
      page.press(back);
      if (!known) {
        await until(
          () => /could not accept|无法应用/.test(page.words(page.view.element)),
          "it says that nothing was done",
        );
        assert.equal(await logText(f.env), before);
        return;
      }
      await until(
        async () => !(await f.store.membership(f.dataset)).out.papers.length,
        "it is in again",
      );
      const { papers } = await f.store.membership(f.dataset);
      assert.sameMembers(
        papers.map(({ paper, by }) => `${by} ${paper}`),
        [
          ...asked.papers.map(({ paper, by }) => `${by} ${paper}`),
          `itself ${B}`,
        ],
      );
      assert.isEmpty(chooseWindows(), "no window opens for it");
    });

  for (const act of ["dismiss", "take-out"] as const)
    it(`settles "no laser result" in doubt with ${act}`, async function () {
      const f = await nothingInDoubt();
      const page = await look(f, "keys");
      page.press(page.actOf(act, "paper", B));
      await until(
        async () => !(await f.store.toLookAt(f.dataset)).includes(B),
        "it is settled",
      );
      const { nothing } = await f.store.paper(B);
      const { papers, out } = await f.store.membership(f.dataset);
      if (act === "dismiss") assert.isNull(nothing);
      else assert.deepEqual(out.papers, [B]);
      assert.lengthOf(papers, act === "dismiss" ? 2 : 1);
      await until(
        () => !page.beside(`[data-paper="${B}"] [data-act="${act}"]`).length,
        "it is not drawn any more",
      );
    });

  /** The buttons stand in the order of the results, and the removal comes last. */
  for (const { options, results } of [
    { options: { conflict: true }, results: 1 },
    { options: { equalConflict: true }, results: 2 },
  ])
    for (let choice = 0; choice <= results; choice++)
      it(`settles a contradiction of ${results} with ${choice < results ? `result ${choice + 1}` : "the removal"}`, async function () {
        const f = await deskFixture(options);
        const object = f.seededObject!;
        const [conflict] = f.displayed().toLookAt[0].conflicts;
        assert.lengthOf(conflict.results, results);
        const page = await look(f);
        const keep = page.actsOf("keep", "object", object);
        assert.lengthOf(keep, results + 1, "each result, and the removal");
        page.use(keep[choice], choice ? "keys" : "mouse");
        await until(
          async () => !(await f.store.paper(A)).conflicts.length,
          "it is settled",
        );
        const { rows } = await f.store.paper(A);
        const chosen = conflict.results.slice(choice, choice + 1);
        assert.deepEqual(
          rows.map((row) => [row.object, row.point, row.state, row.doubts]),
          chosen.map((row) => [object, row.point, row.state, row.doubts]),
          "exactly the one that was chosen",
        );
        await until(() => !page.acts("keep").length, "it is not drawn");
      });

  it("shows what is locked, and offers no act on it", async function () {
    const f = await deskFixture({ locked: true });
    const page = await look(f);
    const entries = page.beside(`[data-object="${f.seededObject}"]`);
    assert.isNotEmpty(entries);
    assert.match(page.words(entries[0]), /\p{L}{3}/u);
    const acts = entries.flatMap((entry) =>
      page
        .all("[data-act]", entry)
        .filter((button) => page.usable(button))
        .map((button) => button.dataset.act),
    );
    for (const act of ["take", "dismiss", "keep", "check", "save", "remove"])
      assert.notInclude(acts, act);
  });
});
