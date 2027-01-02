import { assert } from "chai";
import { config } from "../package.json";
import { A, DATASET, submit } from "./paperDataFixtures";
import { deskFixture, hidden, power } from "./paperDeskFixtures";
import {
  cleanupViews,
  endWindow,
  openView,
  openWindow,
  staged,
  startWindow,
  until,
  type Page,
} from "./paperViewFixture";
import { checkSurfaceContrast } from "./surfaceContrast";
import { checkPaint, hasMaterial } from "./surfacePixels";

/** The drafts in the Data view. Choose papers and Allowed are tested in the C2 suites. */
describe("The view of the data: drafts", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);
  /** A result with "120 mW" typed over its 102 mW. */
  async function typed() {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const page = await openView(f.desk);
    const clean = page.told(page.row(object));
    await page.openCard(object);
    await page.correct();
    page.type(page.input(power), "120 mW");
    return { f, page, object, clean };
  }
  /** Opens the card of the draft from the list of drafts. */
  async function fromDrafts(page: Page, object: string): Promise<void> {
    page.press(page.act("drafts"));
    const entry = await until(
      () => page.beside(`[data-object="${object}"]`)[0],
      "the draft is in the list",
    );
    assert.include(page.words(entry), "CW", "the name of the point");
    page.press(entry);
    await page.cardOf(object);
    await page.drawn();
    assert.include(page.words(page.field(power)), "120 mW");
  }

  it("keeps what was typed when the card is closed, and opens it over another dataset", async function () {
    const { f, page, object, clean } = await typed();
    const other = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Fibres",
      fields: [hidden],
      chart: null,
    });
    page.key("Escape");
    await until(() => !page.card, "closed");
    await page.drawn();
    assert.notEqual(page.told(page.row(object)), clean, "the row says so");
    const option = await until(
      () => page.datasets.find(({ dataset }) => dataset.dataset === other),
      "the other dataset",
    );
    page.press(option);
    await until(() => !page.rows.length, "it has no papers");
    await fromDrafts(page, object);
    page.press(page.act("give-up", page.card!));
    await until(() => !f.desk.shown().drafts.length, "given up");
  });

  it("drops a wish to focus a missing Drafts button", async function () {
    const { f, object } = await typed();
    f.desk.openCard(null);
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    page.press(page.act("drafts"));
    await until(() => page.acts("open-draft").length, "the drafts");
    const sheet = page.one(".data-sheet");
    await checkPaint(page.win, sheet, hasMaterial(page.win));
    checkSurfaceContrast(
      sheet,
      page.win.matchMedia("(prefers-color-scheme: dark)")!.matches,
    );
    stage.show((view) => ({ ...view, drafts: [] }));
    await page.drawn();
    page.key("Enter", page.act("cancel"));
    await page.drawn();
    assert.isEmpty(page.acts("drafts"));
    page.row(object).focus();
    stage.show((view) => view);
    await page.drawn();
    assert.strictEqual(page.document.activeElement, page.row(object));
  });

  it("says in Chinese that a missing result from another dataset is unavailable", async function () {
    const previous = addon.data.locale;
    addon.data.locale = {
      current: new Localization(
        [`${config.addonRef}-addon.ftl`],
        true,
        undefined,
        ["zh-CN"],
      ),
    };
    try {
      const { f, page, object } = await typed();
      f.desk.openCard(null);
      const other = await f.store.saveDataset(null, {
        ...DATASET,
        name: "Fibres",
      });
      const { state, rows } = await f.store.paper(A);
      await f.store.saveResult({
        paper: A,
        object,
        state,
        snapshot: rows[0].snapshot,
        point: "removed",
      });
      page.press(
        await until(
          () => page.datasets.find(({ dataset }) => dataset.dataset === other),
          "the other dataset",
        ),
      );
      await until(() => !page.rows.length, "the other dataset has no papers");
      await fromDrafts(page, object);
      assert.include(page.words(page.card!), "此结果不可用");
    } finally {
      addon.data.locale = previous;
    }
  });

  it("lists the draft of a result that is gone, to be read and given up", async function () {
    const { f, page, object } = await typed();
    f.desk.openCard(null);
    const { state, rows } = await f.store.paper(A);
    const { snapshot } = rows[0];
    const removal = { paper: A, state, object, snapshot };
    await f.store.saveResult({ ...removal, point: "removed" });
    await until(() => !page.objects.length, "the row is gone");
    page.press(page.act("drafts"));
    await until(
      () => page.beside(`[data-object="${object}"]`)[0],
      "the removed draft",
    );
    assert.match(
      page.words(page.beside(`[data-object="${object}"]`)[0]),
      /This result was removed|此结果已删除/,
    );
    page.press(page.act("cancel"));
    await page.drawn();
    await fromDrafts(page, object);
    assert.match(
      page.words(page.card!),
      /This result was removed|此结果已删除/,
    );
    for (const name of ["check", "save", "remove"])
      assert.isEmpty(
        page.acts(name, page.card!).filter((button) => page.usable(button)),
        `${name}: there is nothing any more to do it to`,
      );
    page.press(page.act("give-up", page.card!));
    await until(() => !page.card, "the card closes with its draft");
    assert.isEmpty(f.desk.shown().drafts);
  });

  it("has what was typed in a new window", async function () {
    const { f, object, clean } = await typed();
    await openWindow();
    const page = await openView(f.desk);
    await until(
      () => page.told(page.row(object)) !== clean,
      "the row says that something is not saved",
    );
    f.desk.openCard(null);
    await page.drawn();
    await fromDrafts(page, object);
  });
});
