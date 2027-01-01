import { assert } from "chai";
import { A, submit } from "./paperDataFixtures";
import { deskFixture } from "./paperDeskFixtures";
import {
  cleanupViews,
  endWindow,
  openView,
  startWindow,
  until,
  type Page,
} from "./paperViewFixture";
import { checkSurfaceContrast } from "./surfaceContrast";
import {
  center,
  checkPaint,
  clickAt,
  css,
  hasMaterial,
  stableTransmission,
} from "./surfacePixels";

describe("Data surfaces over the table", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  const sheet = (page: Page) =>
    until(() => page.all('.data-sheet[role="dialog"]')[0], "the sheet");

  async function fixture() {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const page = await openView(f.desk, {
      collections: () => [],
      selected: () => [A],
    });
    return { page, object };
  }

  for (const action of [
    "new-dataset",
    "columns",
    "add-papers",
    "allowed",
  ] as const)
    it(`cuts the table under ${action} and restores the table when it closes`, async function () {
      const { page } = await fixture();
      page.press(page.act(action));
      const panel = await sheet(page);
      await page.frames(1);
      const cut = hasMaterial(page.win);
      await checkPaint(page.win, panel, cut);
      if (cut) assert.equal(css(panel).borderTopLeftRadius, "8px");
      const point = center(panel.getBoundingClientRect());
      page.press(page.act("cancel", panel));
      await until(() => !page.all(".data-sheet").length, "the sheet closed");
      await page.frames(1);
      if (cut) {
        const {
          samples: [restored],
        } = await stableTransmission(
          page.win,
          [page.one(".data-scroll")],
          () => [point],
        );
        assert.isBelow(restored, 0.8, "the table or its pane tint is back");
      }
    });

  it("cuts the table when the selected papers become a proposal", async function () {
    const { page } = await fixture();
    page.press(page.act("add-papers"));
    await sheet(page);
    page.press(page.act("source-selected"));
    await until(() => page.listed.includes(A), "the proposed paper");
    await page.frames(1);
    await checkPaint(page.win, await sheet(page), hasMaterial(page.win));
  });

  it("cuts the table under the result card and the card under its question", async function () {
    const { page, object } = await fixture();
    const card = await page.openCard(object);
    const cut = hasMaterial(page.win);
    await page.frames(1);
    await checkPaint(page.win, card, cut);
    assert.equal(css(card).borderTopLeftRadius, "12px");

    page.press(page.act("remove", card));
    const question = await until(
      () => page.all('[role="alertdialog"][aria-modal="true"]')[0],
      "the remove question",
    );
    const lower = page.card!;
    await checkPaint(
      page.win,
      question,
      cut,
      () => {
        const [q, c] = [question, lower].map((one) =>
          one.getBoundingClientRect(),
        );
        const y = Math.max(q.top, c.top) + 4;
        assert.isBelow(
          y,
          Math.min(q.bottom, c.bottom) - 2,
          "question overlaps card",
        );
        return [
          [q.left + 3, y],
          [q.right - 4, y],
        ];
      },
      [lower],
    );

    // Hit-test a real control outside the modal. A direct .click() would
    // bypass the browser's inert handling.
    const behind = page.act("columns");
    let clicks = 0;
    behind.addEventListener("click", () => clicks++);
    const point = center(behind.getBoundingClientRect());
    const hit = page.document.elementFromPoint(...point);
    assert.isFalse(behind.contains(hit), "the toolbar is inert");
    clickAt(page.win, point);
    assert.equal(clicks, 0);
    assert.strictEqual(page.all('[role="alertdialog"]')[0], question);
    page.press(page.act("no", question));
    await until(
      () => !page.all('[role="alertdialog"]').length,
      "question dismissed",
    );
    assert.exists(page.card);
    await page.frames(1);
    await checkPaint(page.win, page.card!, cut);
    await checkPaint(page.win, page.one(".data-footer"), cut);
  });

  it("cuts the table under the question for a reading run", async function () {
    const { page } = await fixture();
    page.press(page.act("show-look"));
    await until(() => page.acts("dismiss-run")[0], "the reading run");
    page.press(page.act("dismiss-run"));
    const question = await until(
      () => page.all('[role="alertdialog"]')[0],
      "the reading run question",
    );
    await page.frames(1);
    await checkPaint(page.win, question, hasMaterial(page.win));
  });

  for (const tone of ["light", "dark"] as const)
    it(`keeps Data text, signs and controls legible in ${tone} tone`, async function () {
      const { page, object } = await fixture();
      (
        page.win.browsingContext as unknown as {
          top: { prefersColorSchemeOverride: string };
        }
      ).top.prefersColorSchemeOverride = tone;
      await until(
        () => page.win.matchMedia(`(prefers-color-scheme: ${tone})`)!.matches,
        "the tone",
      );
      try {
        const check = (one: HTMLElement) =>
          checkSurfaceContrast(one, tone === "dark");
        check(page.one(".data-footer"));
        const card = await page.openCard(object);
        check(card);
        await page.correct();
        check(page.card!);
        page.press(page.act("close", page.card!));
        await until(() => !page.card, "the card closed");
        for (const action of ["columns", "add-papers", "new-dataset"]) {
          page.press(page.act(action));
          const panel = await sheet(page);
          check(panel);
          page.press(page.act("cancel", panel));
          await until(
            () => !page.all(".data-sheet").length,
            "the sheet closed",
          );
        }
      } finally {
        (
          page.win.browsingContext as unknown as {
            top: { prefersColorSchemeOverride: string };
          }
        ).top.prefersColorSchemeOverride = "none";
      }
    });
});
