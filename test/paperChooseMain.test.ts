import { assert } from "chai";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  chooseWindows,
  closeMenu,
  collectionPath,
  command,
  entry,
  menu,
  openedChoose,
} from "./paperChooseFixture";
import { logText, savePoint } from "./paperDataFixtures";
import { openChooseWindow } from "./paperChooseEntries";
import { gate } from "./paperServiceFixtures";
import { openView, staged, until } from "./paperViewFixture";

const fx = chooseFixtures();

describe("C2 the main window and Choose papers", function () {
  this.timeout(25_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("opens Choose papers directly, reuses it for this Center, and returns focus without writing", async function () {
    const f = await fx.setup();
    const before = await logText(f.env);
    const owner = await openView(f.desk, f.sources);
    owner.press(owner.act("add-papers"));
    const choose = await openedChoose(owner, f.desk);
    assert.isEmpty(owner.all(".data-sheet"), "no intermediary sheet");
    const duplicate = openChooseWindow(
      owner.win,
      f.desk,
      await f.current(),
      f.sources,
    );
    try {
      await choose.frames();
      assert.deepEqual(
        chooseWindows().filter((win) => win.opener === owner.win),
        [choose.win],
      );
      choose.key("Escape");
      await until(() => choose.win.closed, "chooser closed");
      assert.equal(await duplicate, null);
      assert.equal(await logText(f.env), before);
      await until(
        () => owner.document.activeElement === owner.act("add-papers"),
        "focus returns to Add papers",
      );
    } finally {
      if (!choose.win.closed) choose.win.close();
      await duplicate;
    }
  });

  it("shows the empty Allowed sheet without asking for a proposal", async function () {
    const f = await fx.setup();
    const stage = staged(f.desk);
    stage.acts.propose = async () => null;
    const page = await openView(stage.desk);
    page.press(page.act("allowed"));
    await until(() => page.all(".data-sheet")[0], "Allowed");
    await page.drawn();
    assert.notInclude(stage.calls, "propose", "Allowed c2 not built");
    assert.match(
      page.words(page.one(".data-sheet")),
      /dataset.*no papers|数据集.*没有文献/i,
    );
  });

  it("saves a new dataset before opening Choose papers for it", async function () {
    const f = await fx.setup();
    const saving = gate();
    const stage = staged(f.desk);
    stage.acts.saveDataset = async (id, body) => {
      await saving.hold();
      return f.desk.saveDataset(id, body);
    };
    const owner = await openView(stage.desk, f.sources);
    owner.press(owner.act("new-dataset"));
    const sheet = await until(() => owner.all(".data-sheet")[0], "new dataset");
    const name = owner.one('input[type="text"], input:not([type])', sheet);
    owner.type(name, "Chooser from new dataset");
    const choose = await until(
      () => owner.acts("choose-papers", sheet)[0],
      "Choose papers in the new dataset sheet not built",
    );
    owner.press(choose);
    try {
      await saving.entered();
      assert.isEmpty(chooseWindows().filter((win) => win.opener === owner.win));
    } finally {
      saving.release();
    }
    const child = await openedChoose(owner, f.desk);
    const saved = (await f.store.datasets()).find(
      ({ body }) => body.name === "Chooser from new dataset",
    );
    assert.exists(saved, "the dataset is on record before the chooser draws");
    assert.notEqual(saved!.object, f.dataset);
    assert.equal(f.desk.shown().open?.object, saved!.object);
    assert.include(child.document.title, "Chooser from new dataset");
    child.press(child.act("cancel"));
    await until(() => child.win.closed, "the chooser closed");
    assert.include(
      (await f.store.datasets()).map(({ object }) => object),
      saved!.object,
    );
  });

  it("uses Allowed for immediate rule, data, exception and take-out acts", async function () {
    const root = await fx.live.collection(
      "Allowed link",
      Zotero.Libraries.userLibraryID,
    );
    const thesis = await fx.live.item("thesis", "Allowed thesis");
    const article = await fx.live.item("journalArticle", "Allowed PDF missing");
    const T = await fx.addTo(thesis, root);
    const A = pathOf(article);
    await fx.live.pdf(thesis);
    const f = await fx.setup({ collections: [collectionPath(root)] });
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    page.press(page.act("allowed"));
    await until(() => page.all(".data-sheet")[0], "Allowed");
    const sheet = () => page.one(".data-sheet");
    const row = (paper: string) => page.one(`[data-paper="${paper}"]`, sheet());
    await until(
      () => sheet().querySelector('[data-act="rule"]'),
      "Allowed rule selector not built",
    );
    assert.notInclude(stage.calls, "propose");
    assert.match(page.words(row(T)), /not read.*thesis|不.*学位论文/i);
    assert.match(page.told(row(T)), /linked|Allowed link|链接/i);
    assert.match(page.words(row(A)), /no PDF|没有.*PDF|无 PDF/i);
    const by = (await f.current()).papers.map(({ paper, by }) => [paper, by]);
    assert.sameDeepMembers(by, [
      [T, "link"],
      [A, "itself"],
    ]);

    page.press(page.act("read-anyway", row(T)));
    await until(
      async () =>
        (await f.members()).papers.find(({ paper }) => paper === T)?.always,
      "Read anyway writes immediately",
    );
    const undo = await until(
      () =>
        page
          .all("button, [role=button]", row(T))
          .find((element) =>
            /undo|stop|use rule|撤销|取消|按规则/i.test(page.told(element)),
          ),
      "take back the exception",
    );
    page.press(undo);
    await until(
      async () =>
        !(await f.members()).papers.find(({ paper }) => paper === T)?.always,
      "exception withdrawn",
    );
    // A menu of the sheet before it was drawn anew holds the former state and writes nothing.
    await until(
      () =>
        sheet().querySelector(`[data-paper="${T}"] [data-act="read-anyway"]`),
      "the sheet shows the exception withdrawn",
    );

    const firstRule = await menu(page, "rule");
    await command(entry(firstRule, /^(?:report|报告)$/i));
    await until(
      async () => (await f.current()).reads.kinds.includes("report"),
      "rule writes immediately",
    );
    await closeMenu(page, firstRule);
    const data = await menu(page, "data");
    await command(entry(data, /pulse duration|脉冲宽度|脉冲时长/i));
    await until(
      async () => (await f.current()).extract.includes("pulse-duration"),
      "data writes immediately",
    );
    await closeMenu(page, data);
    await until(
      () =>
        /pulse duration|脉冲宽度|脉冲时长/i.test(
          page.act("data", sheet()).title,
        ),
      "the sheet shows the data chosen",
    );
    assert.notInclude(stage.calls, "add");
    assert.notInclude(stage.calls, "propose");

    page.press(page.act("take-out", row(T)));
    const question = page.all('[role="alertdialog"]')[0];
    if (question) page.press(page.act("yes", question));
    await until(
      async () => (await f.members()).out.papers.includes(T),
      "take out writes immediately",
    );
    assert.deepEqual((await f.current()).collections, [collectionPath(root)]);
    await until(
      () => !sheet().querySelector(`[data-paper="${T}"]`),
      "the Allowed sheet stays open and drops the row",
    );
  });

  it("dismisses the Allowed rule menu after a stale tick and saves a new tick on reopening", async function () {
    const article = await fx.live.item("journalArticle", "Allowed stale rule");
    const f = await fx.setup();
    await f.store.setMembers(f.dataset, [
      { of: pathOf(article), body: { state: "in" } },
    ]);
    const other = f.makeDesk();
    const stage = staged(f.desk);
    const remote = { kinds: ["journalArticle"], withDoi: true };
    let afterOtherEdit: string | undefined;
    let reply: string | undefined;
    stage.acts.setAsks = async (seen, asks) => {
      delete stage.acts.setAsks;
      assert.deepEqual(
        await other.setAsks(await f.current(other), { reads: remote }),
        { kind: "saved" },
      );
      afterOtherEdit = await logText(f.env);
      const result = await f.desk.setAsks(seen, asks);
      reply = result.kind;
      return result;
    };
    const page = await openView(stage.desk);
    page.press(page.act("allowed"));
    await until(
      () => page.all(".data-sheet [data-act=rule]")[0],
      "Allowed rule control",
    );
    const report = /^(?:report|报告)$/i;
    const rule = await menu(page, "rule");
    await command(entry(rule, report));
    await until(
      () => reply === "changed" && page.answers().includes("changed"),
      "the stale tick was rejected and reported",
    );
    await until(
      () => (rule as HTMLElement & { state: string }).state === "closed",
      "the rejected tick dismisses the open rule menu",
    );
    assert.equal(
      await logText(f.env),
      afterOtherEdit,
      "the rejected tick writes nothing",
    );

    const fresh = await menu(page, "rule");
    assert.equal(
      entry(fresh, /journal article|期刊文章/i).getAttribute("checked"),
      "true",
    );
    assert.notEqual(
      entry(fresh, /conference paper|会议论文/i).getAttribute("checked"),
      "true",
    );
    assert.notEqual(entry(fresh, report).getAttribute("checked"), "true");
    await command(entry(fresh, report));
    await until(
      async () => (await f.current()).reads.kinds.includes("report"),
      "the reopened menu saves a tick",
    );
    assert.deepEqual((await f.current()).reads, {
      withDoi: false,
      kinds: [...remote.kinds, "report"],
    });
    await closeMenu(page, fresh);
  });

  it("refreshes a burst of real Zotero changes without closing a card, discarding a draft or writing", async function () {
    const root = await fx.live.collection(
      "Watch live children",
      Zotero.Libraries.userLibraryID,
    );
    const paper = await fx.live.item(
      "journalArticle",
      "Watch on record",
      "10.9999/watched",
    );
    const P = await fx.addTo(paper, root);
    await fx.live.pdf(paper);
    const f = await fx.setup({
      collections: [collectionPath(root)],
      reads: { ...DEFAULT_RULE, withDoi: true },
    });
    const {
      rows: [row],
    } = await savePoint(f.store, undefined, P);
    const looked: string[] = [];
    const desk = f.makeDesk((parts) => ({
      ...parts,
      library: {
        ...parts.library,
        paper(paper) {
          looked.push(paper);
          return parts.library.paper(paper);
        },
      },
    }));
    const page = await openView(desk);
    await page.openCard(row.object);
    await page.correct();
    page.type(page.input("output-power"), "120 mW");
    await page.drawn();
    const before = await logText(f.env);
    const later = await fx.live.item("journalArticle", "Watch incoming link");
    const L = pathOf(later);
    // Fire a burst from one transaction and count the metadata looks of the open paper.
    looked.length = 0;
    paper.setField("DOI", "");
    paper.setType(Number(Zotero.ItemTypes.getID("thesis")));
    await Zotero.DB.executeTransaction(async () => {
      await paper.save();
      later.addToCollection(root.id);
      await later.save();
    });
    await until(
      () =>
        desk.shown().open?.papers.some(({ paper }) => paper === L) &&
        desk.shown().open?.papers.find(({ paper }) => paper === P)?.read ===
          "left-out",
      "DeskParts.watch refresh not built",
    );
    assert.lengthOf(
      looked.filter((paper) => paper === P),
      1,
      "one look for the burst",
    );
    assert.equal(page.card?.dataset.object, row.object);
    assert.equal(page.input("output-power").value, "120 mW");
    page.key("Escape");
    page.press(page.act("allowed"));
    const allowedPaper = () => page.all(`.data-sheet [data-paper="${L}"]`)[0];
    await until(allowedPaper, "the linked paper is shown in Allowed");
    later.setField("title", "Renamed while Allowed is open");
    await later.saveTx();
    await until(
      () =>
        allowedPaper() &&
        page.words(allowedPaper()).includes("Renamed while Allowed is open"),
      "Allowed stays open through the refresh",
    );
    later.deleted = true;
    await later.saveTx();
    await until(
      () =>
        !desk
          .shown()
          .open?.papers.some(({ paper }) => paper === L && paper !== P),
      "trashed paper is removed",
    );
    assert.equal(await logText(f.env), before);
  });
});
