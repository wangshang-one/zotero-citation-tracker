import { assert } from "chai";
import { config } from "../package.json";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  grid,
  hasPaper,
  paperRow,
  search,
  tick,
  tree,
} from "./paperChooseFixture";
import { color, micaGrounds, over, ratio } from "./surfaceContrast";
import { hasMaterial } from "./surfacePixels";
import { until } from "./paperViewFixture";
import { needWindowManager } from "./windowManager";

const fx = chooseFixtures();

describe("C2 Choose papers layout in Zotero", function () {
  this.timeout(20_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("keeps the focus on the row that was pressed, and draws it whole", async function () {
    const long = "A title that is far longer than its column ".repeat(6);
    const papers: string[] = [];
    for (const letter of ["A", "B", "C"])
      papers.push(
        pathOf(
          await fx.live.withPdf("journalArticle", `${letter} ${long}${letter}`),
        ),
      );
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    await until(() => hasPaper(page, papers[2]), "the papers are drawn");
    tick(page, paperRow(page, papers[2]));
    await page.frames();
    const row = paperRow(page, papers[2]);
    assert.isTrue(
      row.contains(page.document.activeElement),
      "the focus is in the row whose tick was pressed",
    );

    row.focus();
    page.key("ArrowUp");
    const next = paperRow(page, papers[1]);
    assert.equal(page.document.activeElement, next);
    const { outlineStyle, outlineWidth, outlineOffset } =
      page.win.getComputedStyle(next)!;
    assert.equal(outlineStyle, "solid");
    assert.isAtMost(
      parseFloat(outlineOffset) + parseFloat(outlineWidth),
      0,
      "the line lies inside the row, where no neighbour covers it",
    );
    const tip = page.one(".choose-tip").getBoundingClientRect();
    const { top, bottom } = next.getBoundingClientRect();
    assert.isTrue(tip.top >= bottom || tip.bottom <= top, "the row stays free");
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("draws one ring around the search and nothing of Zotero's own field in it", async function () {
    await needWindowManager(this);
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    const field = search(page);
    Services.focus.setFocus(field, Services.focus.FLAG_BYKEY!);
    await until(() => field.matches(":focus-visible"), "the focus by keys");
    await page.frames();
    const inner = page.css(field);
    assert.equal(inner.outlineStyle, "none");
    assert.equal(inner.backgroundImage, "none");
    assert.equal(color(inner.backgroundColor)[3], 0);
    const outer = page.css(field.parentElement!);
    assert.equal(outer.outlineStyle, "solid");
    assert.equal(outer.outlineWidth, "2px");

    for (const head of page.all('[role="columnheader"]', grid(page)).slice(1)) {
      const button = head.querySelector<HTMLElement>("button")!;
      const style = page.css(button);
      assert.equal(color(style.backgroundColor)[3], 0, "a word, no button");
      button.focus();
      const ring =
        parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      assert.equal(style.outlineStyle, "solid");
      assert.equal(style.outlineOffset, "2px");
      assert.equal(page.css(head).overflow, "visible", "the ring is not cut");
      const { top, bottom } = button.getBoundingClientRect();
      const row = head.closest(".choose-head")!.getBoundingClientRect();
      assert.isAtLeast(top - ring, row.top - 1);
      assert.isAtMost(bottom + ring, row.bottom + 1);
    }
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("reaches a visible sort control by arrow at narrow width after sorting by year", async function () {
    // Without a window manager the window is not the active one and gets no focus.
    await needWindowManager(this);
    const first = await fx.live.withPdf("journalArticle", "Zulu title");
    const second = await fx.live.withPdf("journalArticle", "Alpha title");
    for (const [item, year] of [
      [first, "2012"],
      [second, "2021"],
    ] as const) {
      item.setField("date", year);
      await item.saveTx();
    }
    const A = pathOf(first);
    const B = pathOf(second);
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    await until(
      () => hasPaper(page, A) && hasPaper(page, B),
      "both titles are drawn",
    );
    page.win.resizeTo(1100, 750);
    await until(
      () => page.win.innerWidth >= 900,
      "wide enough for the year column",
    );
    const year = page
      .all('[role="columnheader"]', grid(page))
      .find((header) => /^(?:Year|年份)/.test(page.words(header)));
    assert.exists(year, "wide grid has the year header");
    page.press(year!.querySelector("button")!);
    const order = () =>
      page.all("[data-paper]", grid(page)).map((row) => row.dataset.paper);
    await until(
      () => order().join() === [A, B].join(),
      "the order by year is distinct from title order",
    );

    page.win.resizeTo(800, 750);
    await until(() => page.win.innerWidth < 900, "compact layout");
    await page.frames();
    const names = page
      .all('[role="columnheader"]', grid(page))
      .filter((header) => page.win.getComputedStyle(header)!.display !== "none")
      .map((header) => page.words(header));
    assert.lengthOf(names, 5, "a screen reader still has every column name");
    assert.match(
      names.slice(1).join("|"),
      /^(?:Title\|Item Type\|Year\|Status|标题\|条目类型\|年份\|状态)$/,
      "the year stands behind the type",
    );
    const all = page.act("tick-shown");
    all.focus();
    page.key(" ");
    await until(
      () => page.act("tick-shown").getAttribute("aria-checked") === "true",
      "Space ticks the papers shown",
    );
    assert.equal(
      page.document.activeElement,
      page.act("tick-shown"),
      "the focus stays on the tick of the header",
    );
    const row = paperRow(page, A);
    row.focus();
    assert.equal(page.document.activeElement, row);
    page.key("ArrowLeft");
    const control = page.document.activeElement;
    assert.exists(
      control?.closest('[role="columnheader"]'),
      "the arrow reaches the grid header",
    );
    assert.isTrue(page.seen(control!), "the focused header control is visible");
    const { left, width, top, height } = control!.getBoundingClientRect();
    assert.isTrue(
      control!.contains(
        page.document.elementFromPoint(left + width / 2, top + height / 2),
      ),
      "the focused control is in view",
    );
    page.key("Enter");
    await until(
      () => order().join() === [B, A].join(),
      "Enter on the focused control sorts the rows",
    );
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  for (const language of ["en-US", "zh-CN"])
    for (const tone of ["light", "dark"])
      it(`keeps names, contrast and usable geometry at large type in ${language}, ${tone}`, async function () {
        await needWindowManager(this);
        const former = addon.data.locale;
        const font = Zotero.Prefs.get("fontSize") as string;
        addon.data.locale = {
          current: new Localization(
            [`${config.addonRef}-addon.ftl`],
            true,
            undefined,
            [language],
          ),
        };
        try {
          Zotero.Prefs.set("fontSize", "1.00");
          const title =
            "A very long title about laser materials and a train of measured pulses "
              .repeat(4)
              .trim();
          const paper = await fx.live.item("journalArticle", title);
          const P = pathOf(paper);
          paper.setField("date", "2026");
          paper.setCreators([
            {
              firstName: "Fixture",
              lastName: "Surname",
              creatorType: "author",
            },
          ]);
          await paper.saveTx();
          const f = await fx.setup();
          const { page, answer } = await f.choose();
          assert.match(
            page.document.title,
            language === "en-US" ? /Choose papers/ : /选择.*文献/,
          );
          const context = (
            page.win.browsingContext as unknown as {
              top: { prefersColorSchemeOverride: string };
            }
          ).top;
          context.prefersColorSchemeOverride = tone;
          await until(
            () =>
              page.win.matchMedia(`(prefers-color-scheme: ${tone})`)!.matches,
            "tone applied",
          );
          await until(() => hasPaper(page, P), "the long row without a PDF");
          const rowHeight = paperRow(page, P).getBoundingClientRect().height;
          const normalType = parseFloat(page.css(paperRow(page, P)).fontSize);

          page.win.resizeTo(830, 780);
          Zotero.Prefs.set("fontSize", "1.50");
          await until(() => page.win.innerWidth < 900, "narrow chooser");
          await until(
            () => parseFloat(page.css(paperRow(page, P)).fontSize) > normalType,
            "Choose papers follows Zotero's enlarged type",
          );
          await page.frames();
          const titleIn = (row: HTMLElement) =>
            [row, ...page.all("*", row)].find((one) =>
              [...one.childNodes].some(
                (node) =>
                  node?.nodeType === 3 && node.textContent?.trim() === title,
              ),
            );
          const row = paperRow(page, P);
          const titleElement = titleIn(row);
          assert.exists(titleElement, "the title itself is in the row");
          const titleBox = titleElement!.getBoundingClientRect();
          const rect = (selector: HTMLElement) =>
            selector.getBoundingClientRect();
          assert.notInclude(
            page.words(row),
            "Surname",
            "no author in the list",
          );
          assert.include(page.words(row), "2026");
          const metadata = page
            .all("*", row)
            .filter((one) =>
              [...one.childNodes].some(
                (node) =>
                  node?.nodeType === 3 &&
                  /^2026$/.test(node.textContent?.trim() ?? ""),
              ),
            );
          assert.isNotEmpty(metadata);
          for (const text of metadata)
            assert.isAtLeast(
              rect(text).top + 1,
              titleBox.bottom,
              "bibliography below the title at narrow width",
            );

          const [t, g] = [tree(page), grid(page)].map(rect);
          assert.isAtLeast(t.width, 219.5);
          assert.isAtMost(t.right, g.left + 1, "tree and list do not overlap");
          assert.isAbove(
            rect(row).height,
            rowHeight,
            "rows grow at large type",
          );
          const top = ["rule", "data", "show-all", "show-ticked"].map((act) =>
            page.act(act),
          );
          const bottom = ["cancel", "add"].map((act) => page.act(act));
          for (const [n, a] of [search(page), ...top, ...bottom].entries()) {
            const A = rect(a);
            assert.isAtLeast(A.left, -1);
            assert.isAtMost(A.right, page.win.innerWidth + 1);
            assert.isAtMost(A.bottom, page.win.innerHeight + 1);
            for (const b of [search(page), ...top, ...bottom].slice(n + 1)) {
              const B = rect(b);
              assert.isTrue(
                A.right <= B.left + 1 ||
                  B.right <= A.left + 1 ||
                  A.bottom <= B.top + 1 ||
                  B.bottom <= A.top + 1,
                "controls do not overlap",
              );
            }
          }

          const titleColor = color(page.css(titleElement!).color);
          const layers: ReturnType<typeof color>[] = [];
          for (
            let el: Element | null = titleElement!;
            el;
            el = el.parentElement
          )
            layers.unshift(color(page.css(el).backgroundColor));
          const dark = tone === "dark";
          const grounds = hasMaterial(page.win)
            ? micaGrounds(dark)
            : [dark ? color("rgb(32,32,32)") : color("rgb(243,243,243)")];
          for (const background of grounds)
            assert.isAtLeast(
              ratio(
                titleColor,
                layers.reduce(
                  (ground, layer) => over(ground, layer),
                  background,
                ),
              ),
              4.5,
              "quiet title contrast",
            );
          assert.match(
            page.words(row),
            language === "en-US" ? /No PDF/ : /无 PDF/,
          );

          // A cut name must still be available with keyboard focus and with the pointer.
          const isCut = (title: HTMLElement, within: HTMLElement) =>
            [title, ...page.all("*", within)].some(
              (el) =>
                el.contains(title) &&
                /hidden|clip/.test(page.css(el).overflow) &&
                (el.scrollWidth > el.clientWidth + 1 ||
                  el.scrollHeight > el.clientHeight + 1),
            );
          if (isCut(titleElement!, row)) {
            const tip = () =>
              page
                .all('[role="tooltip"], tooltip')
                .some((element) =>
                  (
                    page.words(element) ||
                    element.getAttribute("label") ||
                    ""
                  ).includes(title),
                );
            row.focus();
            if (!row.contains(page.document.activeElement)) page.press(row);
            await until(() => {
              const current = paperRow(page, P);
              const focused = titleIn(current);
              return tip() || (!!focused && !isCut(focused, current));
            }, "focus reveals the cut name in a tip or expanded title");
            search(page).focus();
            await page.frames();
            await until(() => !tip(), "focus tip has gone");
            const target = titleIn(paperRow(page, P))!;
            const pointed = target.closest("[title]")?.getAttribute("title");
            if (pointed !== title) {
              const at = rect(target);
              await page.pointAtClient(at.left + 4, at.top + 4);
              await until(tip, "the pointer shows the full cut name");
            }
          }
          page.press(page.act("cancel"));
          assert.isNull(await answer);
        } finally {
          addon.data.locale = former;
          Zotero.Prefs.set("fontSize", font);
        }
      });
});
