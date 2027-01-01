import { assert } from "chai";
import { config } from "../package.json";
import type {
  Doubt,
  DoubtReason,
  Value,
} from "../src/modules/paperData/contract";
import type { CardView } from "../src/modules/paperData/viewContract";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  num,
  point,
  savePoint,
  submission,
  submit,
} from "./paperDataFixtures";
import {
  current,
  duration,
  energy,
  held,
  input,
  laser,
  taken,
} from "./paperC1Fixtures";
import { deskFixture, hidden, power, sourcePlace } from "./paperDeskFixtures";
import {
  WAYS,
  byHand,
  cleanupViews,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
  type Page,
} from "./paperViewFixture";

/** The card over the table (decision 19). */
describe("The view of the data: the card of a result", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  for (const language of ["en-US", "zh-CN"] as const)
    for (const count of [1, 2] as const)
      it(`shows a checked result with ${count} new values and checks it again in ${language}`, async function () {
        const { data } = (
          globalThis as unknown as {
            addon: { data: { locale?: { current: Localization } } };
          }
        ).addon;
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
          const f = await deskFixture();
          const manual = laser();
          for (const value of Object.values(manual.values)) value.place = null;
          const {
            rows: [{ object }],
          } = await savePoint(f.store, manual);
          taken(
            await f.store
              .readings("Claude")
              .submit(
                input(f.dataset, { run: "initial PDF inventory" }),
                current(),
              ),
          );
          const values = {
            [duration]: held("8", "ns"),
            ...(count === 2 ? { [energy]: held("7", "nJ") } : {}),
          };
          await f.store.saveDataset(f.dataset, {
            ...DATASET,
            extract: Object.keys(values),
          });
          taken(
            await f.store.readings("Claude").submit(
              input(f.dataset, {
                run: "new measurements",
                additions: [{ result: object, values }],
              }),
              current(),
            ),
          );
          await f.settled();
          const page = await openView(f.desk);
          await page.openCard(object);
          const label = () =>
            page
              .words(
                page.one(".data-card-navigation > [data-state]", page.card!),
              )
              .replace(/^[✓○⚠]\s*/u, "");
          if (language === "en-US")
            assert.equal(
              label(),
              `Checked, ${count} new ${count === 1 ? "value" : "values"}`,
            );
          else
            assert.match(
              label(),
              new RegExp(
                `^已核对[，,]\\s*(?:${count}\\s*个新值|新增\\s*${count}\\s*个值)$`,
              ),
            );
          page.press(page.act("check", page.card!));
          await until(
            () => page.card?.dataset.state === "checked",
            "card to become checked",
          );
          assert.equal(label(), language === "en-US" ? "Checked" : "已核对");
        } finally {
          data.locale = locale;
        }
      });

  it("labels a preprint row and identifies each value's own source on the card", async function () {
    const f = await deskFixture();
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      extract: [power, duration],
    });
    const now = current();
    now.pdfs.push(PDF2);
    now.pages.push({ ...now.pages[0], pdf: PDF2 });
    const reported = laser();
    reported.values[duration] = held("8", "ns", PDF2);
    const [{ object }] = taken(
      await f.store.readings("Claude").submit(
        input(f.dataset, {
          points: [reported],
          seen: [PDF, PDF2],
          sources: [
            { ...PDF, version: "preprint" },
            { ...PDF2, version: "published" },
          ],
        }),
        now,
      ),
    ).readings;
    await f.settled();
    const page = await openView(f.desk);
    assert.match(page.words(page.row(object)), /Preprint|预印本/i);
    await page.openCard(object);
    assert.match(page.words(page.field(power)), /Preprint|预印本/i);
    assert.match(
      page.words(page.field(duration)),
      /Published|已发表|正式出版/i,
    );
  });

  /** Three results in the order of their power, and no other row. */
  async function three() {
    const f = await deskFixture();
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
    for (const [name, number, unit] of [
      ["middle", "0.1", "W"],
      ["least", "90000", "uW"],
      ["most", "150", "mW"],
    ])
      await byHand(f.store, name, { [power]: num(number, unit) });
    return f;
  }
  const focused = (page: Page, element: Element) =>
    element.contains(page.document.activeElement);

  it("fills the main card buttons", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    const page = await openView(f.desk);
    await page.openCard(object, "keys");
    const ground = (action: string) =>
      page.css(page.act(action, page.card!)).backgroundColor;
    const correct = ground("correct");
    assert.notEqual(ground("check"), correct, "Check and Correct");
    await page.correct("keys");
    page.type(page.input(power), "120 mW");
    await page.drawn();
    assert.notEqual(ground("save"), correct, "Save and Correct");
    assert.notEqual(ground("save"), ground("give-up"), "Save and Discard");
  });

  it("fills Add papers in the toolbar", async function () {
    const f = await deskFixture();
    const page = await openView(f.desk);
    assert.notEqual(
      page.css(page.act("add-papers")).backgroundColor,
      page.css(page.act("allowed")).backgroundColor,
    );
  });

  it("shows every field with its value and place, also one that is no column, and is named after the point", async function () {
    const f = await deskFixture();
    const place = { ...sourcePlace, part: "Fig. 2" };
    const shown = point("333", "Sample 2, CW", power, place);
    shown.values[hidden] = {
      value: { kind: "text", text: "Nd:YAG" },
      place: sourcePlace,
    };
    const [{ object }] = (await submit(f.store, submission([shown]))).readings;
    const page = await openView(f.desk);
    assert.deepEqual(page.heads, [power], "the other field is no column");
    const card = await page.openCard(object);
    assert.include(page.nameOf(card), "Sample 2, CW");
    assert.equal(card.dataset.paper, A);
    assert.equal(page.stateOf(card), "doubtful");
    const fields = page
      .all("[data-field]", card)
      .map(({ dataset }) => dataset.field!);
    assert.deepEqual([...new Set(fields)], [power, "operation-mode", hidden]);
    for (const [field, value] of [
      [power, "333 mW"],
      [hidden, "Nd:YAG"],
    ]) {
      const drawn = page.field(field);
      assert.include(page.words(drawn), value);
      assert.include(page.words(drawn), f.desk.shown().fields[field].name);
      assert.match(
        page.told(page.act("open-place", drawn)),
        /\b1\b/,
        "the page",
      );
    }
    assert.include(page.told(page.field(power)), "Figure 2");
    assert.notInclude(page.told(page.field(hidden)), "Figure 2");
  });

  it("edits a choice using a list with an empty first option and saves the canonical value", async function () {
    const f = await deskFixture();
    const mode = "operation-mode";
    await f.store.saveDataset(f.dataset, { ...DATASET, fields: [power, mode] });
    const object = await byHand(f.store, "Choice", {
      [power]: num("38", "mW"),
      [mode]: { kind: "choice", choice: "mode-locked" },
    });
    const page = await openView(f.desk);
    await page.openCard(object);
    await page.correct();
    const select = page.one("select", page.field(mode)) as HTMLSelectElement;
    assert.equal(select.querySelector<HTMLOptionElement>("option")!.value, "");
    assert.equal(select.value, "mode-locked");
    assert.notEqual(select.selectedOptions[0].textContent, select.value);
    select.value = "gain-switched";
    select.dispatchEvent(new page.win.Event("change", { bubbles: true }));
    const save = await until(
      () => page.acts("save", page.card!)[0],
      "save the choice",
    );
    page.press(save);
    await until(
      async () =>
        (await f.store.paper(A)).rows.some(
          (row) =>
            row.object === object &&
            row.point.values[mode]?.value.kind === "choice" &&
            row.point.values[mode]?.value.choice === "gain-switched",
        ),
      "the canonical value was stored",
    );
  });

  it("tells a value nobody has looked for from one that the paper does not report", async function () {
    const f = await deskFixture();
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      fields: [power, hidden, "geometry"],
    });
    const object = await byHand(f.store, "one", {
      [power]: num("38", "mW"),
      [hidden]: { kind: "not-reported" } satisfies Value,
    });
    const page = await openView(f.desk);
    await page.openCard(object);
    const [not, nobody] = [hidden, "geometry"].map((field) =>
      page
        .told(page.field(field))
        .replace(f.desk.shown().fields[field].name, "")
        .trim(),
    );
    assert.match(not, /\p{L}/u);
    assert.notEqual(not, nobody);
  });

  it("gives the reason of each doubt in words of its own", async function () {
    const f = await deskFixture();
    const [{ object }] = (await submit(f.store)).readings;
    // A desk of the test: one value cannot have each of the doubts.
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    await page.openCard(object);
    const doubted = async (field: string | null, doubts: Doubt[]) => {
      stage.show((view) => {
        const card = view.card as CardView;
        return {
          ...view,
          card: {
            ...card,
            rowState: doubts.length ? "doubtful" : "not-checked",
            doubts: field ? [] : doubts,
            fields: card.fields.map((one) =>
              one.field === field ? { ...one, doubts } : one,
            ),
          },
        };
      });
      await page.drawn();
      return page.words(field ? page.field(field) : page.card!);
    };
    const reasons: DoubtReason[] = [
      ...(["not-on-page", "other-quantity", "from-figure"] as const),
      ...(["page-without-text", "outside-limits", "contradiction"] as const),
    ];
    const said = [await doubted(power, [])];
    for (const reason of reasons)
      said.push(await doubted(power, [{ field: power, reason }]));
    assert.lengthOf([...new Set(said)], 7, said.join("\n"));
    for (const [n, reason] of reasons.entries())
      assert.notInclude(said[n + 1], reason, "words, not the name in the code");
    assert.notEqual(
      await doubted(null, [{ field: null, reason: "unread-pages" }]),
      await doubted(null, []),
      "a doubt of the whole reading",
    );
  });

  it("goes to the previous and the next result in the order that is drawn", async function () {
    const f = await three();
    const page = await openView(f.desk);
    const entered = page.objects.join();
    page.press(page.head(power));
    await until(() => page.objects.join() !== entered, "sorted");
    const drawn = page.objects;
    await page.openCard(drawn[0]);
    const usable = (name: string) =>
      page.acts(name, page.card!).filter((button) => page.usable(button));
    assert.isEmpty(usable("previous"), "there is none before the first");
    for (const object of [drawn[1], drawn[2]]) {
      page.press(page.act("next", page.card!));
      await page.cardOf(object);
      assert.isTrue(page.marked(page.row(object)));
    }
    assert.isEmpty(usable("next"), "nor after the last");
    for (const object of [drawn[1], drawn[0]]) {
      page.key("Enter", page.act("previous", page.card!));
      await page.cardOf(object);
    }
  });

  it("takes the second click on a column head and on the card navigation", async function () {
    const f = await three();
    const page = await openView(f.desk);
    const twice = (button: HTMLElement) =>
      button.dispatchEvent(
        new page.win.MouseEvent("click", { detail: 2, bubbles: true }),
      );
    page.press(page.head(power));
    await page.drawn();
    const ascending = page.objects;
    twice(page.head(power));
    await page.drawn();
    const descending = [...ascending].reverse();
    assert.deepEqual(page.objects, descending);
    await page.openCard(descending[0]);
    twice(page.act("next", page.card!));
    await page.cardOf(descending[1]);
    twice(page.act("previous", page.card!));
    await page.cardOf(descending[0]);
  });

  it("opens with a click, Enter and Space, lies over the table without shutting it off, and marks its row", async function () {
    const f = await three();
    const page = await openView(f.desk);
    const [first, second, third] = page.objects;
    for (const [object, open] of [
      [first, () => page.openCard(first)],
      [second, () => page.openCard(second, "keys")],
      [
        third,
        () => {
          page.key(" ", page.row(third));
          return page.cardOf(third);
        },
      ],
    ] as const) {
      const rows = page.table.getBoundingClientRect();
      const card = await open();
      await page.frames();
      assert.notEqual(card.getAttribute("aria-modal"), "true");
      assert.isTrue(focused(page, card), "the focus is in the card");
      assert.deepEqual(
        page.rows.filter((row) => page.marked(row)),
        [page.row(object)],
      );
      assert.isTrue(page.usable(page.row(object)), "the table is not inert");
      const now = page.table.getBoundingClientRect();
      assert.deepEqual(
        [now.left, now.top, now.width, now.height],
        [rows.left, rows.top, rows.width, rows.height],
        "nothing moves",
      );
      page.key("Escape");
      await until(() => !page.card, "closed");
    }
  });

  it("is 820 wide, at most as wide as the pane, and scrolls in itself", async function () {
    const f = await deskFixture();
    const values = Object.fromEntries(
      Object.keys(f.desk.shown().fields).map((field) => [
        field,
        { kind: "not-reported" } as Value,
      ]),
    );
    const object = await byHand(f.store, "all", {
      ...values,
      [power]: num("38", "mW"),
    });
    const page = await openView(f.desk);
    await page.openCard(object);
    await page.frames();
    assert.closeTo(page.card!.getBoundingClientRect().width, 820, 1);
    const heads = page.one("thead", page.table);
    assert.isAtLeast(
      page.card!.getBoundingClientRect().top,
      heads.getBoundingClientRect().bottom,
    );
    const { win } = page;
    const [wide, high] = [win.outerWidth, win.outerHeight];
    try {
      win.resizeTo(900, 500);
      await until(() => win.innerWidth < 950, "a narrow window");
      await page.frames();
      const now = page.card!.getBoundingClientRect();
      const pane = page.view.element.getBoundingClientRect();
      assert.isAtLeast(now.left, pane.left - 1);
      assert.isAtMost(now.right, pane.right + 1);
      assert.isAtMost(now.bottom, win.innerHeight + 1);
      const scroller = page.scrollerOf(page.field(power));
      assert.isTrue(page.card!.contains(scroller), "the card itself scrolls");
    } finally {
      win.resizeTo(wide, high);
      await until(() => win.outerWidth === wide, "the window as before");
    }
  });

  it("stays when the focus leaves it and the window, until Escape, the cross or a click beside it", async function () {
    const f = await three();
    const page = await openView(f.desk);
    const { document, win } = page;
    const [object] = page.objects;
    // Another window comes to the front, as with the PDF. Without a visible window the
    // platform tells nothing of it, so the test sends what a window gets then.
    await page.openCard(object);
    const outside = document.getElementById("citation-center-rail-settings");
    (outside as HTMLElement).focus();
    for (const type of ["blur", "deactivate", "activate", "focus"])
      win.dispatchEvent(new win.Event(type));
    await page.frames();
    assert.equal(page.card?.dataset.object, object, "it stays");

    const beside = () => {
      const pane = page.view.element.getBoundingClientRect();
      const table = page.table.getBoundingClientRect();
      for (let y = table.top + 2; y < pane.bottom; y += 6)
        for (let x = table.left + 2; x < table.right; x += 6) {
          const at = document.elementFromPoint(x, y);
          if (
            at &&
            page.view.element.contains(at) &&
            !at.closest(
              '[role="dialog"], button, input, tr[data-object], footer',
            )
          )
            return page.pressAt(x, y);
        }
      assert.fail("a free place beside the card");
    };
    for (const [what, close] of [
      ["Escape", () => page.key("Escape", page.act("close", page.card!))],
      ["the cross", () => page.press(page.act("close", page.card!))],
      [
        "the cross by keys",
        () => page.use(page.act("close", page.card!), "keys"),
      ],
      ["beside it", beside],
    ] as const) {
      if (!page.card) await page.openCard(object);
      close();
      await until(() => !page.card, `${what} closes it`);
      assert.isNull(f.desk.shown().card, what);
      await page.frames();
      assert.isEmpty(page.rows.filter((row) => page.marked(row)));
      assert.isTrue(
        focused(page, page.row(object)),
        `${what}: the focus is at the row again`,
      );
    }
  });

  for (const by of WAYS)
    it(`renews a card that is not up to date by ${by}, with what was typed`, async function () {
      const f = await deskFixture();
      const newField = "geometry";
      const [{ object }] = (await submit(f.store)).readings;
      const page = await openView(f.desk);
      await page.openCard(object);
      assert.isEmpty(page.acts("renew"));
      await page.correct(by);
      page.type(page.input(power), "120 mW");
      assert.isEmpty(page.all(`[data-field="${newField}"]`, page.card!));
      // Another act on the same result, as from an AI or another window.
      const [row] = (await f.store.paper(A)).rows;
      const answer = await f.store.saveResult({
        paper: A,
        state: (await f.store.paper(A)).state,
        object,
        snapshot: row.snapshot,
        point: {
          ...row.point,
          values: {
            ...row.point.values,
            [newField]: {
              value: { kind: "choice", choice: "waveguide" },
              place: null,
            },
          },
        },
      });
      assert.equal(answer.kind, "saved");
      const renew = await until(() => page.acts("renew")[0], "it says so");
      assert.isEmpty(
        page.all(`[data-field="${newField}"]`, page.card!),
        "it changes by itself in nothing",
      );
      assert.equal(page.input(power).value, "120 mW");
      page.use(renew, by);
      await until(
        () => page.all(`[data-field="${newField}"]`, page.card!)[0],
        "the present state",
      );
      assert.equal(
        (page.one("select", page.field(newField)) as HTMLSelectElement).value,
        "waveguide",
      );
      assert.include(page.words(page.field(power)), "120 mW");
      assert.isEmpty(page.acts("renew"));
    });
});
