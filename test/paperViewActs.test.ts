import { assert } from "chai";
import {
  A,
  B,
  PDF,
  acts,
  logText,
  num,
  point,
  readingPoint,
  submission,
  submit,
} from "./paperDataFixtures";
import { deskFixture, hidden, power, sourcePlace } from "./paperDeskFixtures";
import {
  WAYS,
  cleanupViews,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
  type By,
  type Page,
} from "./paperViewFixture";

/** The acts on the card, pressed on what is drawn, over the real desk and store. */
describe("The view of the data: acts on a card", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  /** A result of an AI, 102 mW and not checked, with its card open. */
  async function opened(by?: By) {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const page = await openView(f.desk);
    await page.openCard(object, by);
    const row = async () => (await f.store.paper(A)).rows[0];
    return { f, page, object, row };
  }
  /** The act is over, and the view says how it ended. */
  const ended = (page: Page, kind: string) =>
    until(() => page.answers().includes(kind), `it says "${kind}"`);

  it("shows the saved value and its doubts separately from a typed correction", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store, submission([point("333")])))
      .readings;
    const page = await openView(f.desk);
    await page.openCard(object);
    await page.correct();
    page.type(page.input(power), "120 mW");
    await page.drawn();
    assert.equal(page.input(power).value, "120 mW");
    const now = page
      .all("div", page.field(power))
      .find((part) => /^Now:|^当前/.test(page.words(part)));
    assert.exists(now, "a separate current value");
    assert.include(page.words(now!), "333 mW");
    assert.match(page.words(now!), /cited page|页面/);
  });

  it("shows the recovered value beside the draft after a failed save", async function () {
    const { f, page, object } = await opened();
    await page.correct();
    page.type(page.input(power), "120 mW");
    await page.drawn();
    f.env.onStep = async (step) => {
      if (step === "after-log")
        throw new DOMException("Fixture quota", "QuotaExceededError");
    };
    page.press(page.act("save", page.card!));
    await ended(page, "failed");
    page.type(page.input(power), "130 mW");
    delete f.env.onStep;
    await page.drawn();
    page.press(page.act("open-again"));
    await until(
      () => page.words(page.row(object)).includes("120 mW"),
      "the store has recovered",
    );
    await until(
      () => /(?:Now:|当前[^0-9]*)\s*120 mW/.test(page.words(page.field(power))),
      "the recovered value appears beside the draft",
    );
    assert.equal(page.input(power).value, "130 mW");
    page.press(page.act("save", page.card!));
    await ended(page, "saved");
    // The store of the fixture was closed by the new opening.
    await until(
      () => page.words(page.row(object)).includes("130 mW"),
      "the row shows what was saved",
    );
  });

  it("keeps a late file answer through typing, settlement and undo", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const stage = staged(f.desk);
    let complete!: (answer: "other-file") => void;
    stage.acts.openPlace = () =>
      new Promise((resolve) => {
        complete = resolve;
      });
    const page = await openView(stage.desk);
    await page.openCard(object);
    page.press(page.act("open-place", page.field(power)));
    await page.correct();
    page.type(page.input(power), "120 mW");
    complete("other-file");
    await page.drawn();
    for (const action of [
      "confirm-place",
      "undo-place",
      "remove-place",
      "undo-place",
    ]) {
      assert.deepEqual(page.answers(page.field(power)), ["other-file"]);
      page.press(page.act(action, page.field(power)));
      await page.drawn();
    }
    assert.deepEqual(page.answers(page.field(power)), ["other-file"]);
    assert.isNull(
      f.currentCard().fields.find(({ field }) => field === power)!.settled,
    );
  });

  for (const action of ["confirm-place", "remove-place"])
    it(`can undo ${action} at the field`, async function () {
      const { f, page } = await opened();
      await page.correct();
      page.type(page.input(power), "120 mW");
      await page.drawn();
      page.press(page.act(action, page.field(power)));
      await page.drawn();
      page.press(page.act("undo-place", page.field(power)));
      await page.drawn();
      assert.isNull(
        f.currentCard().fields.find(({ field }) => field === power)!.settled,
      );
      assert.equal(page.input(power).value, "120 mW");
    });

  it("ignores a double-click continuation on the Check button after Save", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    await page.correct();
    page.type(page.input(power), "120 mW");
    await page.drawn();
    page.key("Enter", page.act("save", page.card!));
    await ended(page, "saved");
    await page.drawn();
    const check = page.act("check", page.card!);
    const before = await logText(f.env);
    check.dispatchEvent(
      new page.win.MouseEvent("click", { detail: 2, bubbles: true }),
    );
    await page.drawn();
    assert.equal(
      await logText(f.env),
      before,
      "the second click writes nothing",
    );
    assert.notInclude(stage.calls, "check", "the second click starts no check");
  });

  it("keeps the keyboard on the card after Save changes its primary button", async function () {
    const { f, page, row } = await opened();
    await page.correct();
    page.type(page.input(power), "120 mW");
    await page.drawn();
    page.key("Enter", page.act("save", page.card!));
    await ended(page, "saved");
    assert.strictEqual(page.document.activeElement, page.card);
    const before = await logText(f.env);
    page.key("Enter");
    await page.drawn();
    assert.equal(await logText(f.env), before, "a second Enter writes nothing");
    assert.equal((await row()).state, "not-checked");
  });

  it("reports a late refusal after the user opens another result", async function () {
    const f = await deskFixture();
    const [{ object }, { object: other }] = (
      await submit(
        f.store,
        submission([point("102", "first"), point("333", "second")]),
      )
    ).readings;
    const stage = staged(f.desk);
    let finish!: (answer: { kind: "refused" }) => void;
    stage.acts.check = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const page = await openView(stage.desk);
    await page.openCard(object);
    page.press(page.act("check", page.card!));
    page.press(page.act("next", page.card!));
    await page.cardOf(other);
    finish({ kind: "refused" });
    await ended(page, "refused");
    assert.equal(page.card!.dataset.object, other);
    assert.match(
      page.words(page.one('[data-answer="refused"]')),
      /^Test Author 2008 · first[：:]/,
    );
  });

  it("names a point by hand in its late save answer", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const stage = staged(f.desk);
    let finish!: (answer: { kind: "refused" }) => void;
    stage.acts.save = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const page = await openView(stage.desk);
    page.press(page.act("by-hand", page.paperRow(B)));
    page.type(await page.newPoint(B), "Single pulse");
    page.type(page.input(power), "38 mW");
    await page.drawn();
    page.key("Enter", page.act("save", page.card!));
    page.key("Escape");
    await until(() => !page.card, "the point card closes");
    await page.openCard(object);
    finish({ kind: "refused" });
    await ended(page, "refused");
    assert.match(
      page.words(page.one('[data-answer="refused"]')),
      /Single pulse[：:]/,
    );
  });

  it("marks an unsaved point by hand on its paper's row", async function () {
    const f = await deskFixture();
    const page = await openView(f.desk);
    page.press(page.act("by-hand", page.paperRow(B)));
    await page.newPoint(B);
    page.type(page.input(power), "38 mW");
    await page.drawn();
    assert.match(page.words(page.paperRow(B)), /Unsaved edits|未保存/);
    assert.notMatch(
      page.words(page.field(power)),
      /No value is saved|尚未保存数值/,
    );
  });

  it("refuses a point by hand without a name or the Zotero title", async function () {
    const f = await deskFixture();
    const page = await openView(f.desk);
    page.press(page.act("by-hand", page.paperRow(B)));
    await page.newPoint(B);
    page.type(page.input(power), "38 mW");
    await page.drawn();
    page.press(page.act("save", page.card!));
    await ended(page, "not-ready");
    assert.isEmpty((await f.store.paper(B)).rows);
    // A lookup can lose its title after the paper row was drawn.
    page.key("Escape");
    await until(() => !page.card, "the point card closes");
    const metadata = f.partsForDesk.library.paper;
    f.partsForDesk.library.paper = (path) =>
      path === B ? Promise.resolve(null) : metadata(path);
    page.press(page.act("by-hand", page.paperRow(B)));
    await until(() => page.card, "the point card reopens");
    await page.drawn();
    const input = page.one('[data-input="point-name"]', page.card!);
    page.type(input, "Named");
    await page.drawn();
    assert.isNull(f.currentCard().snapshot);
    page.press(page.act("save", page.card!));
    await ended(page, "not-ready");
    assert.isEmpty((await f.store.paper(B)).rows);
  });

  for (const by of WAYS) {
    it(`checks the row by ${by}`, async function () {
      const { page, object, row } = await opened(by);
      assert.isEmpty(page.acts("save"), "nothing is typed");
      page.use(page.act("check", page.card!), by);
      await ended(page, "saved");
      assert.equal((await row()).state, "checked");
      const line = page.one('[data-answer="saved"]');
      assert.exists(line.closest('[role="status"]'));
      await until(
        () => page.stateOf(page.row(object)) === "checked",
        "the row says so",
      );
    });

    it(`corrects a value and saves it by ${by}, and then settles the earlier place`, async function () {
      const { f, page, object, row } = await opened();
      await page.correct(by);
      assert.match(page.words(page.act("give-up", page.card!)), /Cancel|取消/);
      assert.equal(page.input(power).value, "102 mW");
      const clean = page.told(page.row(object));
      page.type(page.input(power), "120 mW");
      assert.isTrue(f.desk.shown().card!.draft, "the desk has it at once");
      await until(() => page.acts("save", page.card!)[0], "save");
      assert.isEmpty(page.acts("check"), "it stands in the place of check");
      await page.drawn();
      assert.match(page.words(page.card!), /before removing|删除前/);
      assert.notEqual(page.told(page.row(object)), clean, "not saved");
      page.use(page.act("save", page.card!), by);
      await ended(page, "saved");
      assert.deepEqual((await row()).point.values[power], {
        value: num("120", "mW"),
        place: sourcePlace,
        placeOfEarlier: true,
      });

      // Later, without anything typed.
      const settle = by === "mouse" ? "confirm-place" : "remove-place";
      await page.drawn();
      page.use(page.act(settle, page.field(power)), by);
      page.use(
        await until(() => page.acts("save", page.card!)[0], "a draft again"),
        by,
      );
      await until(
        async () => !(await row()).point.values[power].placeOfEarlier,
        "the place is settled",
      );
      assert.deepEqual((await row()).point.values[power], {
        value: num("120", "mW"),
        place: by === "mouse" ? sourcePlace : null,
      });
    });

    it(`says "not reported", takes it back and gives a draft up by ${by}, and writes nothing`, async function () {
      const { f, page } = await opened();
      const before = await logText(f.env);
      const draft = () =>
        f.currentCard().fields.find(({ field }) => field === power)!.draft;
      await page.correct(by);
      const notReported = () => page.act("not-reported", page.field(power));
      assert.equal(notReported().getAttribute("aria-pressed"), "false");
      page.use(notReported(), by);
      await until(() => draft()?.kind === "not-reported", "not reported");
      await page.drawn();
      assert.equal(notReported().getAttribute("aria-pressed"), "true");
      page.use(page.act("take-back", page.field(power)), by);
      await until(() => !draft(), "taken back");
      await page.drawn();
      assert.equal(notReported().getAttribute("aria-pressed"), "false");
      page.type(page.input(power), "120 mW");
      assert.deepInclude(draft(), { kind: "text", text: "120 mW" });
      page.use(
        await until(() => page.acts("give-up", page.card!)[0], "give up"),
        by,
      );
      await until(() => !f.currentCard().draft, "given up");
      assert.isEmpty(f.desk.shown().drafts);
      await page.drawn();
      assert.include(page.words(page.field(power)), "102 mW");
      assert.equal(await logText(f.env), before);
    });

    it(`takes a result out of the dataset and puts it back by ${by}`, async function () {
      const { f, page, object, row } = await opened();
      page.use(page.act("take-out", page.card!), by);
      await until(() => !page.objects.includes(object), "it is out");
      assert.equal((await row()).object, object, "it is not removed");
      f.desk.openCard(null);
      await page.drawn();
      page.use(page.act("show-look"), by);
      await until(() => page.acts("put-back")[0], "the way back");
      page.use(page.actOf("put-back", "object", object), by);
      await until(
        async () => (await f.store.rows(f.dataset)).rows.length === 1,
        "it is in again",
      );
    });

    it(`removes a result by ${by} only after its question`, async function () {
      const { f, page, object, row } = await opened();
      const before = await logText(f.env);
      const ask = async () => {
        page.use(page.act("remove", page.card!), by);
        const question = await page.question();
        await page.frames();
        assert.isTrue(
          question.contains(page.document.activeElement),
          "the focus is at the question",
        );
        return question;
      };
      page.use(page.act("no", await ask()), by);
      await until(() => !page.all('[role="alertdialog"]').length, "no");
      await page.drawn();
      assert.equal(await logText(f.env), before);
      assert.equal((await row()).object, object);
      page.use(page.act("yes", await ask()), by);
      await until(async () => !(await row()), "it is removed");
      await until(() => !page.card, "the card closes");
      await until(() => !page.objects.length, "the row goes");
    });

    it(`takes one field of a waiting reading by ${by}, and saves the row unchecked`, async function () {
      const f = await deskFixture();
      const [{ object }] = (await submit(f.store)).readings;
      await f.desk.check(await f.openCard(object));
      const other = point("38", "Another run");
      other.values[hidden] = {
        value: { kind: "text", text: "Nd:YAG" },
        place: sourcePlace,
      };
      const [waiting] = (await submit(f.store, submission([other], "second")))
        .readings;
      f.desk.openCard(null);
      const page = await openView(f.desk);
      const card = await page.openCard(object);
      const take = page.act("take-fields", card);
      let reading = take.parentElement!;
      while (!page.ticks(reading).length) reading = reading.parentElement!;
      assert.isTrue(card.contains(reading), "it is offered on the card");
      assert.include(page.words(reading), "38 mW");
      const tick = page
        .ticks(reading)
        .filter(
          (one) =>
            one.closest("[data-field]")?.getAttribute("data-field") === power,
        );
      assert.lengthOf(tick, 1, "a tick for the field");
      if (by === "mouse") page.press(tick[0]);
      else page.key(" ", tick[0]);
      assert.isTrue(tick[0].checked);
      page.use(page.act("take-fields", card), by);
      if (by === "mouse")
        take.dispatchEvent(
          new page.win.MouseEvent("click", { detail: 2, bubbles: true }),
        );
      await until(() => f.currentCard().uses === waiting.entry, "taken");
      await page.drawn();
      assert.notMatch(page.words(), /Choose fields from one|请选择同一条/);
      assert.include(page.words(page.field(power)), "38 mW");
      page.use(page.act("save", page.card!), by);
      await ended(page, "saved");
      const view = await f.store.paper(A);
      assert.deepEqual(view.rows[0].point.values, {
        ...readingPoint(point()).values,
        [power]: other.values[power],
      });
      assert.equal(view.rows[0].state, "not-checked");
      assert.isEmpty(view.waiting);
    });
  }

  it("says at its field what is not understood, keeps the text, and saves nothing", async function () {
    const { f, page } = await opened();
    const before = await logText(f.env);
    await page.correct();
    const said = new Set<string>();
    const typed = [
      ["120 mW"],
      ["12. mW", "bad-number"],
      ["1,064 mW", "comma"],
      ["12", "no-unit"],
      ["12 nm", "other-unit"],
    ];
    for (const [text, ...faults] of typed) {
      page.type(page.input(power), text);
      await page.drawn();
      assert.equal(page.input(power).value, text);
      assert.deepEqual(
        page
          .all("[data-fault]", page.card!)
          .map((one) => [
            one.closest("[data-field]")?.getAttribute("data-field"),
            one.dataset.fault,
          ]),
        faults.map((fault) => [power, fault]),
        text,
      );
      said.add(page.words(page.field(power)).replace(text, ""));
    }
    assert.lengthOf([...said], typed.length, [...said].join("\n"));
    page.tryBoth(page.act("save", page.card!));
    await page.drawn();
    assert.equal(await logText(f.env), before);
    assert.equal(page.input(power).value, "12 nm");
  });

  it("writes nothing from a card that is not up to date, and shows the present state with the draft", async function () {
    const { f, page, object, row } = await opened();
    page.press(page.act("open-place", page.field(power)));
    await ended(page, "opened");
    await page.correct();
    page.type(page.input(power), "120 mW");
    const checked = await f.store.check({
      paper: A,
      state: (await f.store.paper(A)).state,
      object,
    });
    assert.equal(checked.kind, "saved");
    await until(() => page.acts("renew")[0], "the card says so");
    const before = await logText(f.env);
    page.press(page.act("save", page.card!));
    await ended(page, "changed");
    assert.equal(await logText(f.env), before);
    await page.drawn();
    assert.equal(page.stateOf(page.card!), "checked", "the present state");
    assert.include(page.words(page.field(power)), "120 mW");
    assert.isEmpty(
      page.answers(page.field(power)),
      "the renewed card has no old PDF answer",
    );
    page.press(page.act("save", page.card!));
    await until(async () => {
      const { value } = (await row()).point.values[power];
      return value.kind === "number" && value.number === "120";
    }, "a press on the renewed card saves");
  });

  it("opens the page of a value, and says at the value how that went until the card is renewed", async function () {
    const { f, page, object } = await opened();
    const before = await logText(f.env);
    const answers = () => page.answers(page.field(power));
    assert.isEmpty(answers(), "nothing is said of the file before");
    const replaced = "a".repeat(32);
    for (const [answer, by, prepare, at] of [
      ["opened", "mouse", () => {}, 0],
      ["other-file", "keys", () => f.hashes.set(PDF.key, replaced), null],
      ["missing", "mouse", () => f.hashes.delete(PDF.key), undefined],
      [
        "unknown",
        "keys",
        () => {
          f.partsForDesk.text.md5 = async () => {
            throw new Error("The file cannot be read");
          };
        },
        undefined,
      ],
    ] as const) {
      prepare();
      f.opened.length = 0;
      page.use(page.act("open-place", page.field(power)), by);
      await until(() => answers().join() === answer, answer);
      assert.deepEqual(
        f.opened.map((one) => one.page),
        at === undefined ? [] : [at],
        answer,
      );
      assert.match(
        page.words(page.one("[data-answer]", page.field(power))),
        /\p{L}/u,
      );
      assert.exists(page.card, "the card stays");
    }
    assert.equal(await logText(f.env), before);
    await f.store.check({
      paper: A,
      state: (await f.store.paper(A)).state,
      object,
    });
    assert.deepEqual(answers(), ["unknown"], "it stands");
    page.press(await until(() => page.acts("renew")[0], "not up to date"));
    await until(() => !answers().length, "renewed");
  });

  it("clears the PDF answer when Check renews the card", async function () {
    const { page } = await opened();
    page.press(page.act("open-place", page.field(power)));
    await ended(page, "opened");
    page.press(page.act("check", page.card!));
    await ended(page, "saved");
    assert.isEmpty(page.answers(page.field(power)));
  });

  it("keeps the PDF answer when Open again still leaves the part stopped", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    page.press(page.act("open-place", page.field(power)));
    await ended(page, "opened");
    // The desk resolves reopen even if it cannot open the store.
    stage.show((view) => ({
      ...view,
      part: { state: "stopped", reason: "disk-full" },
    }));
    stage.acts.reopen = async () => {};
    await page.drawn();
    page.press(page.act("open-again"));
    await page.drawn();
    assert.include(stage.calls, "reopen");
    assert.notInclude(stage.calls, "renew");
    assert.deepEqual(page.answers(page.field(power)), ["opened"]);
  });

  it("lets no act begin while the data are being opened, and says so", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    // A desk of the test: the real one waits only for as long as an opening takes.
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    const before = await logText(f.env);
    const words = page.words();
    stage.show((view) => ({ ...view, loading: true }));
    await page.drawn();
    assert.notEqual(page.words(), words, "it says that they are being opened");
    stage.calls.length = 0;
    for (const name of ["check", "take-out", "remove"]) {
      const button = page.act(name, page.card!);
      assert.isFalse(page.usable(button), name);
      page.tryBoth(button);
    }
    await page.drawn();
    assert.isEmpty(page.all('[role="alertdialog"]'));
    for (const act of ["check", "takeOut", "remove"])
      assert.notInclude(stage.calls, act);
    assert.equal(await logText(f.env), before);
    stage.show((view) => view);
    await page.drawn();
    page.press(page.act("check", page.card!));
    await ended(page, "saved");
  });

  it("does not tell a failed act as saved, and shows what became of it after it is opened again", async function () {
    const { f, page, object } = await opened();
    page.press(page.act("open-place", page.field(power)));
    await ended(page, "opened");
    f.env.onStep = async (step) => {
      if (step === "after-log")
        throw new DOMException("Fixture quota", "QuotaExceededError");
    };
    assert.isEmpty(page.acts("open-again"));
    page.press(page.act("check", page.card!));
    await ended(page, "failed");
    assert.notInclude(page.answers(), "saved");
    assert.equal(page.stateOf(page.row(object)), "not-checked");
    const again = await until(() => page.acts("open-again")[0], "the way back");
    delete f.env.onStep;
    page.press(again);
    // The line of the act was written, so it is there after the opening.
    await until(
      () =>
        page.stateOf(page.row(object)) === "checked" &&
        page.stateOf(page.card!) === "checked",
      "the act is there after all",
    );
    assert.isEmpty(
      page.answers(page.field(power)),
      "successful reopening renews the card",
    );
    assert.isEmpty(page.acts("open-again"));
    assert.equal((await acts(f.env)).filter(checks).length, 1, "and once");
    const warning = () =>
      /last change may already|最后一项修改可能/.test(page.words());
    assert.isTrue(warning(), "the uncertainty remains after reopening");
    await page.correct();
    page.type(page.input(power), "125 mW");
    await page.drawn();
    page.press(page.act("save", page.card!));
    await ended(page, "saved");
    assert.isFalse(warning(), "the next saved act clears the warning");

    function checks({ entries }: Awaited<ReturnType<typeof acts>>[number]) {
      return entries.some(({ body }) => (body as { checked?: true }).checked);
    }
  });

  for (const by of WAYS)
    it(`enters a point by hand from the row of its paper by ${by}, and is then empty for the next one`, async function () {
      const f = await deskFixture();
      const [{ object }] = (await submit(f.store)).readings;
      const page = await openView(f.desk);
      assert.isEmpty(
        page.acts("by-hand", page.row(object)),
        "it stands on the row of a paper without a result",
      );
      page.use(page.act("by-hand", page.paperRow(B)), by);
      page.type(await page.newPoint(B), "Typed");
      page.type(page.input(power), "38 mW");
      page.use(
        await until(() => page.acts("save", page.card!)[0], "it can be saved"),
        by,
      );
      await ended(page, "saved");
      const { rows } = await f.store.paper(B);
      assert.lengthOf(rows, 1);
      assert.equal(rows[0].point.name, "Typed");
      assert.deepEqual(rows[0].point.values, {
        [power]: { value: num("38", "mW"), place: null },
      });
      assert.equal(rows[0].state, "checked");
      await page.drawn();
      await page.newPoint(B);
      assert.equal(page.input(power).value, "");
    });
});
