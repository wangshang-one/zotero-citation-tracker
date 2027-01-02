import { assert } from "chai";
import { FIRST_FIELDS } from "../src/modules/paperData/contract";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  closeMenu,
  collection,
  collectionId,
  collectionPath,
  command,
  entry,
  hasPaper,
  menu,
  paperRow,
  tick,
  tickControl,
  tickOf,
  pressAdd,
} from "./paperChooseFixture";
import { logText } from "./paperDataFixtures";
import { until } from "./paperViewFixture";

const fx = chooseFixtures();

describe("C2 list controls and native selectors", function () {
  this.timeout(20_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("bulk clearing passes over individual members and takes link-only members out", async function () {
    const root = await fx.live.collection(
      "Grey tick members",
      Zotero.Libraries.userLibraryID,
    );
    const owned = await fx.live.item(
      "journalArticle",
      "Already individually in",
    );
    const linked = await fx.live.withPdf(
      "journalArticle",
      "Only in through the link",
    );
    const bare = await fx.live.item("journalArticle", "Linked without a PDF");
    const C = await fx.addTo(bare, root);
    const A = await fx.addTo(owned, root);
    const B = await fx.addTo(linked, root);
    const f = await fx.setup({ collections: [collectionPath(root)] });
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    const { page, answer } = await f.choose();
    await until(
      () => page.all(`[data-collection="${collectionId(root)}"]`)[0],
      "the linked collection",
    );
    page.press(collection(page, root));
    await until(
      () => hasPaper(page, A) && hasPaper(page, B),
      "both members in the collection",
    );
    assert.equal(tickOf(paperRow(page, A)), "true");
    assert.equal(tickOf(paperRow(page, B)), "true");
    assert.isFalse(page.usable(page.one(tickControl, paperRow(page, A))));
    assert.isTrue(page.usable(page.one(tickControl, paperRow(page, B))));
    assert.equal(tickOf(paperRow(page, C)), "true", "it is in the dataset");
    assert.isFalse(
      page.usable(page.one(tickControl, paperRow(page, C))),
      "without a PDF it is not taken out by mistake",
    );
    assert.match(page.act("tick-shown").title, /^(?:Tick all|全选)/);
    page.press(page.act("tick-shown"));
    await until(
      () => tickOf(paperRow(page, B)) === "false",
      "clear all removes the link-only member",
    );
    assert.equal(
      tickOf(paperRow(page, A)),
      "true",
      "clear all skips the greyed tick",
    );
    page.press(page.act("tick-shown"));
    await until(
      () => tickOf(paperRow(page, B)) === "true",
      "tick all puts the link-only paper back",
    );
    assert.equal(tickOf(paperRow(page, A)), "true");
    page.press(page.act("tick-shown"));
    await until(() => tickOf(paperRow(page, B)) === "false", "untick for Add");
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    assert.deepEqual(
      (await f.members()).papers.map(({ paper, by }) => [paper, by]),
      [
        [A, "itself"],
        [C, "link"],
      ],
    );
    assert.deepEqual((await f.members()).out.papers, [B]);
    assert.deepEqual((await f.current()).collections, [collectionPath(root)]);
  });

  it("orders kind entries and toggles a field group without dismissing either native popup", async function () {
    const paper = await fx.live.withPdf(
      "journalArticle",
      "A ticked paper for menu ordering",
    );
    const P = pathOf(paper);
    const f = await fx.setup();
    const before = await logText(f.env);
    const { page, answer } = await f.choose();
    await until(() => hasPaper(page, P), "the paper in the grid");
    tick(page, paperRow(page, P));
    await until(
      () => tickOf(paperRow(page, P)) === "true",
      "the kind is among the ticked",
    );
    const line = (element: Element) =>
      element.getAttribute("label") || element.textContent || "";
    const rule = await menu(page, "rule");
    assert.match(
      page.words(page.one('[role="grid"]')),
      /Item Type|条目类型/,
      "the column has Zotero's name",
    );
    const button = page.act("rule");
    assert.match(
      button.textContent!.trim(),
      /^(?:Item Type|条目类型)$/,
      "the button says what it is, not what is chosen",
    );
    assert.exists(button.querySelector(".data-sign-item-type"));
    assert.match(
      button.title,
      /conference paper.*journal article|会议论文.*期刊文章/i,
      "the chosen kinds stand under the pointer",
    );
    const order = [
      ...rule.querySelectorAll("menuitem, menucaption, menu, label"),
    ].map(line);
    const indexes = [
      /^(?:conference paper|会议论文)$/i,
      /^(?:journal article|期刊文章)$/i,
      /^(?:thesis|学位论文)$/i,
      /^(?:Others|其他)$/,
    ].map((pattern) => order.findIndex((label) => pattern.test(label)));
    assert.isTrue(
      indexes.every(
        (index, n) => index >= 0 && (n === 0 || index > indexes[n - 1]),
      ),
      "the kinds by name, then the others",
    );
    const usual = [...rule.children].map(line);
    const others = usual.pop()!;
    assert.match(others, /^(?:Others|其他)$/, "nothing below the arrow");
    assert.isAtLeast(usual.length, 8, "the usual kinds stand in the menu");
    assert.deepEqual(
      usual,
      usual.toSorted(
        new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
          .compare,
      ),
    );
    assert.notInclude(order.join("\n"), "DOI");
    assert.isFalse(
      order.some((label) => /\d/.test(label)),
      "no numbers beside the kinds",
    );
    await command(entry(rule, /^(?:report|报告)$/i));
    await until(
      () =>
        entry(rule, /^(?:report|报告)$/i).getAttribute("checked") === "true",
      "the check is set",
    );
    assert.equal((rule as HTMLElement & { state: string }).state, "open");
    await closeMenu(page, rule);

    const extract = page.act("data");
    assert.match(extract.textContent!.trim(), /^(?:Data Type|数据类型)$/);
    const count = Object.keys(FIRST_FIELDS).length;
    assert.exists(extract.querySelector(".data-sign-data-type"));
    assert.match(
      extract.title,
      new RegExp(`\\b3\\b.*\\b${count}\\b.*(?:gain medium|增益介质)`, "i"),
      "the chosen data stand under the pointer",
    );
    const data = await menu(page, "data");
    const names = (elements: Iterable<Element>) => [...elements].map(line);
    const sorted = (list: string[]) =>
      list.toSorted(
        new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
          .compare,
      );
    const groups = [...data.children];
    assert.isTrue(
      groups.length > 1 && groups.every((one) => one.localName === "menu"),
      "only the groups stand in the first menu, each with an arrow",
    );
    assert.deepEqual(names(groups), sorted(names(groups)), "groups by name");
    for (const one of groups) {
      const [all, line0, ...fields] = one.querySelector("menupopup")!.children;
      assert.match(line(all), /^(?:All|全部)$/);
      assert.equal(line0.localName, "menuseparator");
      assert.isNotEmpty(fields);
      assert.deepEqual(names(fields), sorted(names(fields)), "data by name");
    }
    const entryOf = () =>
      groups.find((one) => /^(?:pulses|脉冲)$/i.test(line(one)))!;
    const group = () =>
      entryOf().querySelector('[data-whole="pulses"]') as HTMLElement;
    const field = () => entry(data, /pulse duration|脉冲宽度|脉冲时长/i);
    const state = (element: Element) =>
      element.getAttribute("aria-checked") ??
      element.getAttribute("checked") ??
      "false";
    assert.equal(state(group()), "false");
    await command(field());
    await until(
      () => state(group()) === "mixed",
      "one field makes the group partial",
    );
    await command(group());
    await until(
      () => state(group()) === "true",
      "the group tick selects every pulse field",
    );
    assert.equal(state(entry(data, /pulse energy|脉冲能量/i)), "true");
    await command(group());
    await until(
      () => state(group()) === "false",
      "the full group can be cleared",
    );
    assert.equal(state(field()), "false");
    const fixed = entry(data, /gain medium|增益介质/i);
    assert.equal(state(fixed), "true");
    assert.equal(fixed.getAttribute("disabled"), "true");
    assert.match(line(fixed), /always|required|总是|始终|必选|必需/i);
    assert.equal((data as HTMLElement & { state: string }).state, "open");
    await closeMenu(page, data);
    // The user, 2027-01-02: no bar below the list; what it said stands under
    // the pointer of "Add", which is in the toolbar.
    const add = page.act("add");
    assert.match(
      add.title,
      /^(?:1 ticked|已勾选 1 篇)\n/i,
      "what is none is not named",
    );
    assert.match(add.title, /AI.*PDF.*later|AI.*PDF.*以后.*PDF/i);
    assert.isEmpty(page.all(".cc-pane-footer"), "no bar below the list");
    const box = (one: Element) => one.getBoundingClientRect();
    assert.isAtLeast(
      box(page.one('[role="grid"]')).bottom,
      page.win.innerHeight - 2,
      "the list reaches the foot of the window",
    );
    // The window keeps its size, which another test may have made narrow.
    page.win.resizeTo(1180, 760);
    await until(() => page.win.innerWidth > 1000, "wide enough for one line");
    await page.frames();
    const bar = ["data", "show-all", "cancel", "add"].map((act) =>
      box(page.act(act)),
    );
    for (const [n, one] of bar.entries()) {
      assert.isBelow(one.bottom, box(page.one('[role="grid"]')).top + 1);
      if (n) assert.isAbove(one.left, bar[n - 1].right);
    }
    assert.isBelow(bar[1].left - bar[0].right, 40, "the switch beside Data");
    assert.equal(await logText(f.env), before);
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("keeps a chosen rare kind behind Others and a field without a group in its own", async function () {
    const f = await fx.setup({
      reads: { kinds: ["journalArticle", "webpage"], withDoi: false },
    });
    await f.store.saveField(null, {
      name: "Zz own field",
      meaning: "Test-only field without a group",
      type: { kind: "text" },
    });
    await f.desk.settled();
    const { page, answer } = await f.choose();
    const rule = await menu(page, "rule");
    const labels = [...rule.children].map((one) => one.getAttribute("label"));
    if (Zotero.locale === "en-US")
      assert.deepEqual(labels, [
        "Book",
        "Book Section",
        "Conference Paper",
        "Journal Article",
        "Patent",
        "Preprint",
        "Report",
        "Thesis",
        "Others",
      ]);
    const rare = entry(rule, /^(?:web page|网页)$/i);
    assert.notEqual(rare.parentElement, rule);
    assert.equal(rare.getAttribute("checked"), "true");
    assert.match(page.act("rule").title, /web page|网页/i);
    await closeMenu(page, rule);

    const data = await menu(page, "data");
    const own = entry(data, /^Zz own field$/);
    const whole = own.parentElement!.querySelector("[data-whole]")!;
    assert.equal(whole.getAttribute("data-whole"), "other");
    assert.notEqual(own.getAttribute("checked"), "true");
    await command(whole as HTMLElement);
    await until(
      () => own.getAttribute("checked") === "true",
      "All takes the user's own field too",
    );
    await closeMenu(page, data);
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("retains the chooser's size and position when reopened", async function () {
    const f = await fx.setup();
    const first = await f.choose();
    const geometry = (win: Window) => [
      win.screenX,
      win.screenY,
      win.outerWidth,
      win.outerHeight,
    ];
    const original = geometry(first.page.win);
    first.page.win.resizeTo(
      original[2] > 880 ? 820 : 950,
      original[3] > 730 ? 650 : 790,
    );
    first.page.win.moveTo(
      original[0] === 36 ? 68 : 36,
      original[1] === 48 ? 80 : 48,
    );
    await until(() => {
      const [x, y, w, h] = geometry(first.page.win);
      return (
        (x !== original[0] || y !== original[1]) &&
        (w !== original[2] || h !== original[3])
      );
    }, "position and size changed");
    await first.page.frames();
    const saved = geometry(first.page.win);
    first.page.press(first.page.act("cancel"));
    assert.isNull(await first.answer);
    await until(() => first.page.win.closed, "first chooser closed");
    const second = await f.choose();
    await second.page.frames();
    // On Linux the system places a window.
    geometry(second.page.win).forEach((value, n) => {
      if (n > 1 || !Zotero.isLinux) assert.closeTo(value, saved[n], 2);
    });
    second.page.win.moveTo(original[0], original[1]);
    second.page.win.resizeTo(original[2], original[3]);
    await second.page.frames();
    second.page.press(second.page.act("cancel"));
    assert.isNull(await second.answer);
  });
});
