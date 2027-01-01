import { assert } from "chai";
import { config } from "../package.json";
import type { PaperStopReason } from "../src/modules/paperData/contract";
import type {
  DeskAnswer,
  DeskView,
  PlaceAnswer,
} from "../src/modules/paperData/viewContract";
import { A, B, now, num, point, submission, submit } from "./paperDataFixtures";
import { deskFixture, power, sourcePlace } from "./paperDeskFixtures";
import {
  byHand,
  cleanupViews,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
} from "./paperViewFixture";

type Locale = { locale?: { current: Localization } };

/** Names of messages and of the contracts, which no user is to read. */
const INNER = new RegExp(
  `${config.addonRef}-[a-z]|\\[object |undefined|NaN|` +
    "none-left|not-checked|not-on-page|other-quantity|page-without-text|" +
    "outside-limits|unread-pages|no-access|disk-full|may-be-lost|" +
    "bad-number|no-unit|other-unit|not-ready|not-now|other-file|port-in-use",
);

/** When the view draws, what stays over a drawing, and its words in both languages. */
describe("The view of the data: drawing and words", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  it("draws many changes in one frame once, nothing while it is hidden, and is up to date when shown", async function () {
    const f = await deskFixture();
    // The desk is the real one; the test counts what the view asks of it.
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    const asked = async (changes: number) => {
      stage.calls.length = 0;
      for (let n = 0; n < changes; n++) stage.tell();
      await page.frames(5);
      return stage.calls.filter((call) => call === "shown").length;
    };
    const once = await asked(1);
    assert.isAbove(once, 0);
    assert.equal(await asked(50), once);

    page.view.hide();
    await page.frames();
    assert.equal(await asked(3), 0, "hidden");
    const [{ object }] = (await submit(f.store)).readings;
    await f.settled();
    await page.frames();
    assert.isNull(
      page.view.element.querySelector(`[data-object="${object}"]`),
      "nothing is drawn meanwhile",
    );
    page.view.show();
    await page.frames();
    assert.deepEqual(page.objects, [object]);
  });

  it("keeps the text that is typed, the caret, the focus and the place of the table over a drawing", async function () {
    const f = await deskFixture();
    const points = Array.from({ length: 60 }, (_, n) => point("102", `p${n}`));
    const [{ object }] = (await submit(f.store, submission(points))).readings;
    const page = await openView(f.desk);
    f.desk.openCard({ paper: A, object });
    await page.cardOf(object);
    await page.correct();
    // Not a value yet: the user is in the middle of it.
    page.type(page.input(power), "35 m");
    page.input(power).setSelectionRange(1, 2);
    const scroller = () => page.scrollerOf(page.table);
    scroller().scrollTop = 200;
    const place = scroller().scrollTop;
    assert.equal(place, 200);

    await submit(f.store, submission([point("38", "late")], "late", B));
    await until(() => page.objects.length === 61, "the table follows an AI");
    await page.frames();
    const input = page.input(power);
    assert.equal(input.value, "35 m");
    assert.deepEqual([input.selectionStart, input.selectionEnd], [1, 2]);
    assert.strictEqual(page.document.activeElement, input);
    assert.equal(scroller().scrollTop, place);

    f.desk.openCard(null);
    await page.drawn();
    const row = page.row(object);
    row.focus();
    scroller().scrollTop = place;
    await byHand(f.store, "by hand", { [power]: num("7", "mW") }, B);
    await until(() => page.objects.length === 62, "it follows the user");
    await page.frames();
    assert.isTrue(page.row(object).contains(page.document.activeElement));
    assert.equal(scroller().scrollTop, place);
  });

  it("listens to nothing any more after it is closed", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    assert.isNotEmpty(stage.listeners);
    page.view.close();
    assert.isEmpty([...stage.listeners]);
    stage.calls.length = 0;
    await submit(f.store, submission([point("38", "late")], "late", B));
    await f.settled();
    page.key("Escape");
    for (const type of ["resize", "blur", "focus"])
      page.win.dispatchEvent(new page.win.Event(type));
    await page.frames(5);
    assert.isEmpty(stage.calls);
    assert.equal(f.desk.shown().card?.object, object, "the card of the desk");
  });

  it("says why the store has stopped or an act has failed, and leads back", async function () {
    const f = await deskFixture();
    // A desk of the test: a disk that is full or a file without access cannot be had here.
    // The real stop is in paperViewRail.test.ts, a real failure in paperViewActs.test.ts.
    const stage = staged(f.desk);
    let opened = 0;
    stage.acts.reopen = async () => void opened++;
    const page = await openView(stage.desk);
    const reasons: PaperStopReason[] = [
      "locked",
      "damaged",
      "newer",
      "no-access",
      "disk-full",
    ];
    const { part } = f.desk.shown();
    const running = part as Extract<DeskView["part"], { state: "running" }>;
    const plain = page.words();
    assert.isEmpty(page.acts("open-again"));
    for (const failed of [false, true]) {
      const said = new Set([plain]);
      for (const reason of reasons) {
        stage.show((view) => ({
          ...view,
          part: failed
            ? { ...running, failed: reason }
            : { state: "stopped", reason },
        }));
        await page.drawn();
        said.add(page.words());
        page.press(page.act("open-again"));
      }
      assert.lengthOf([...said], reasons.length + 1, [...said].join("\n"));
    }
    assert.equal(opened, 2 * reasons.length);
  });

  it("says in words of its own how an act ended", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    // A desk of the test: one button cannot be brought to every answer.
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    const say = async (kind: string, press: () => void) => {
      press();
      const line = await until(
        () => page.all(`[data-answer="${kind}"]`)[0],
        kind,
      );
      assert.exists(line.closest('[role="status"]'), kind);
      const words = page.words(line);
      assert.match(words, /\p{L}{2}/u, kind);
      return words;
    };
    const answers: DeskAnswer[] = [
      { kind: "saved" },
      { kind: "changed" },
      { kind: "not-ready" },
      { kind: "draft" },
      { kind: "refused" },
      { kind: "not-now" },
      { kind: "failed", reason: "no-access" },
    ];
    const acts: string[] = [];
    for (const answer of answers) {
      stage.acts.check = async () => answer;
      acts.push(
        await say(answer.kind, () => page.press(page.act("check", page.card!))),
      );
    }
    assert.lengthOf([...new Set(acts)], answers.length, acts.join("\n"));
    const places: PlaceAnswer[] = [
      "opened",
      "other-file",
      "missing",
      "unknown",
    ];
    const went: string[] = [];
    for (const answer of places) {
      stage.acts.openPlace = async () => answer;
      went.push(
        await say(answer, () =>
          page.press(page.act("open-place", page.field(power))),
        ),
      );
    }
    assert.lengthOf([...new Set(went)], places.length, went.join("\n"));
  });

  for (const language of ["en-US", "zh-CN"])
    it(`has every text and the name of every part in ${language}`, async function () {
      const { data } = (globalThis as unknown as { addon: { data: Locale } })
        .addon;
      const { locale } = data;
      data.locale = {
        current: new Localization(
          [`${config.addonRef}-addon.ftl`],
          true,
          undefined,
          [language],
        ),
      };
      try {
        await walk(language);
      } finally {
        data.locale = locale;
      }
    });

  /** Through every part of the view; each is looked at as it stands. */
  async function walk(language: string): Promise<void> {
    const f = await deskFixture({ conflict: true });
    const mode = "operation-mode";
    const { body } = f.desk
      .shown()
      .datasets.find(({ object }) => object === f.dataset)!;
    await f.store.saveDataset(f.dataset, {
      ...body,
      fields: [...body.fields, mode],
      extract: [power, "absorbed-pump-power"],
    });
    const doubted = point("300", "Doubtful");
    doubted.values[mode] = {
      value: { kind: "choice", choice: "mode-locked" },
      place: sourcePlace,
    };
    doubted.values["absorbed-pump-power"] = {
      value: num("210", "mW"),
      place: sourcePlace,
    };
    const [{ object }] = (
      await submit(
        f.store,
        submission([doubted, point("102", "Clear")], "1", B),
      )
    ).readings;
    await submit(f.store, submission([point("38", "Waits")], "2", B));
    await submit(f.store, submission([], "3", B), { ...now(), pages: [] });
    const stage = staged(f.desk);
    const page = await openView(stage.desk, {
      collections: () => [
        {
          libraryID: 1,
          library: "Library",
          key: "PPPP1111",
          name: "Lasers",
          depth: 0,
        },
      ],
      selected: () => [A],
    });
    const texts: string[] = [];
    const looked = async (what: string) => {
      await page.drawn();
      const told = page.told(page.document.documentElement!);
      assert.notMatch(told, INNER, `${language}: ${what}`);
      for (const button of page.all("button, [role=button], input, select"))
        if (page.view.element.contains(button))
          assert.isNotEmpty(
            `${page.told(button)}${page.nameOf(button)}${labelOf(button)}`,
            `${what}: a control without a name: ${button.outerHTML}`,
          );
      texts.push(page.told());
    };
    const named = (part: Element, what: string) =>
      assert.isNotEmpty(page.nameOf(part), `${language}: the name of ${what}`);

    named(page.one('[role="listbox"]'), "the list of datasets");
    named(page.table, "the table");
    assert.isEmpty(page.acts("drafts"), "no control before a draft exists");
    const modeLabel = language === "zh-CN" ? "锁模" : "Mode-locked";
    assert.include(page.words(page.cell(object, mode)), modeLabel);
    await looked("the table");
    named(await page.openCard(object), "the card");
    assert.include(page.words(page.field(mode)), modeLabel);
    await looked("the card");
    page.press(page.act("remove", page.card!));
    named(await page.question(), "the question");
    await looked("the question");
    page.press(page.act("no", await page.question()));
    await until(() => !page.all('[role="alertdialog"]').length, "no");
    await page.correct();
    const emptyChoice = page
      .field(mode)
      .querySelector("select option:first-child");
    assert.equal(
      emptyChoice?.textContent,
      language === "zh-CN" ? "未填写" : "Not filled in",
    );
    page.type(page.input(power), "1,064");
    await looked("a text that is not understood");
    page.type(page.input(power), "120 mW");
    await looked("a draft");
    page.key("Escape");
    await until(() => !page.card, "closed");
    page.press(page.act("drafts"));
    await looked("the drafts");
    page.key("Escape");
    page.press(page.act("show-look"));
    await until(() => page.acts("keep").length, "the contradiction");
    assert.include(page.words(), modeLabel);
    await looked("what is to be looked at");
    page.press(page.act("show-all"));
    page.press(page.act("new-dataset"));
    await until(() => page.acts("accept").length, "the name of a dataset");
    await looked("a new dataset");
    page.press(page.act("cancel"));
    page.press(page.act("add-papers"));
    page.press(
      await until(() => page.acts("source-collection")[0], "the sources"),
    );
    await until(() => page.all("[data-collection]").length, "the collections");
    await looked("the collections");
    page.press(page.one("[data-collection]"));
    await until(() => page.listed.length, "the list of papers");
    await looked("what the AI may read");
    page.press(page.act("cancel"));
    stage.show((view) => ({ ...view, loading: true }));
    await looked("while it is opened");
    stage.show((view) => ({ ...view, part: { state: "starting" } }));
    await looked("while the part starts");

    // The words of the other language would show in every part.
    for (const text of texts)
      assert.equal(
        /\p{Script=Han}{2}/u.test(text),
        language === "zh-CN",
        text.slice(0, 200),
      );

    function labelOf(control: HTMLElement): string {
      return [...((control as HTMLInputElement).labels ?? [])]
        .map((label) => label?.textContent ?? "")
        .join("");
    }
  }
});
