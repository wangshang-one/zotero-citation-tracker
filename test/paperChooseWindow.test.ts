import { assert } from "chai";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  closeMenu,
  collection,
  collectionId,
  collectionPath,
  command,
  count,
  entry,
  grid,
  hasPaper,
  menu,
  paperRow,
  papersShown,
  readOf as read,
  search,
  tick,
  tickOf,
  tickControl,
  tree,
  pressAdd,
} from "./paperChooseFixture";
import { acts, logText, savePoint } from "./paperDataFixtures";
import { keyboard } from "./keyboard";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import {
  noPictures,
  call,
  keyStorage,
  start,
  tool,
  wire,
} from "./paperServiceFixtures";
import { paneOf } from "./libraryTabs";
import { until, WAYS } from "./paperViewFixture";
import { needWindowManager } from "./windowManager";

const fx = chooseFixtures();
const { live, addTo } = fx;

describe("C2 Choose papers in Zotero", function () {
  this.timeout(30_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("forgets a tick that was taken back, and takes out only a paper of a ticked collection", async function () {
    const personal = Zotero.Libraries.userLibraryID;
    const root = await live.collection("Choose again root", personal);
    const first = await addTo(
      await live.withPdf("journalArticle", "C2 ticked and cleared"),
      root,
    );
    const second = await addTo(
      await live.withPdf("journalArticle", "C2 left out of its collection"),
      root,
    );
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    await until(() => hasPaper(page, first), "the papers of the library");
    const ticks = () =>
      [first, second].map((paper) => tickOf(paperRow(page, paper)));

    tick(page, paperRow(page, first));
    assert.deepEqual(ticks(), ["true", "false"]);
    tick(page, paperRow(page, first));
    assert.deepEqual(ticks(), ["false", "false"]);
    tick(page, collection(page, root));
    await until(
      () => page.acts("add").some((button) => page.usable(button)),
      "the collection can be added",
    );
    assert.deepEqual(ticks(), ["true", "true"]);

    tick(page, paperRow(page, second));
    assert.deepEqual(ticks(), ["true", "false"]);
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    const membership = await f.members();
    assert.deepEqual(
      membership.papers.map(({ paper }) => paper),
      [first],
    );
    assert.deepEqual(membership.out.papers, [second]);
  });

  for (const by of WAYS)
    it(`selects collections, papers, rules and data, then adds exactly once by ${by}`, async function () {
      // Without a window manager the window is not the active one and gets no focus.
      if (by === "keys") await needWindowManager(this);
      const personal = Zotero.Libraries.userLibraryID;
      const root = await live.collection("Choose B root", personal);
      const child = await live.collection("Choose nested", personal, root);
      const earlier = await live.collection("Choose A empty", personal);
      const trashed = await live.collection(
        "Choose hidden collection",
        personal,
      );
      trashed.deleted = true;
      await trashed.saveTx();
      const group = await live.group();
      const other = await live.collection(
        "Choose group collection",
        group.libraryID,
      );
      const article = await live.item(
        "journalArticle",
        "C2 article",
        "10.9999/choose",
      );
      const talk = await live.item("conferencePaper", "C2 talk");
      const noPdf = await live.item(
        "conferencePaper",
        "C2 missing PDF",
        "10.9999/c2-later-file",
      );
      const twin = await live.item(
        "journalArticle",
        "C2 duplicate",
        "10.9999/choose",
      );
      const removed = await live.withPdf("journalArticle", "C2 taken out");
      const foreign = await live.withPdf(
        "journalArticle",
        "C2 group paper",
        undefined,
        group.libraryID,
      );
      const unfiled = await live.withPdf("journalArticle", "C2 unfiled");
      const A = await addTo(article, root, child);
      const B = await addTo(talk, child);
      const C = await addTo(noPdf, root);
      const D = await addTo(twin, child);
      const E = await addTo(removed, root);
      const G = await addTo(foreign, other);
      await live.pdf(article);
      await live.pdf(talk, "First PDF of same paper");
      await live.pdf(talk, "Second PDF of same paper");
      const f = await fx.setup();
      await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
      await f.store.setMembers(f.dataset, [{ of: E, body: { state: "out" } }]);
      await savePoint(f.store, undefined, A);
      const before = await logText(f.env);
      const start = (await acts(f.env)).length;

      const { page, answer, owner } = await f.choose();
      assert.match(page.document.title, /Choose papers|选择.*文献/);
      assert.include(page.document.title, (await f.current()).body.name);
      assert.equal(page.document.activeElement, search(page));
      assert.isFalse(
        owner.all('.data-sheet [data-act="source-selected"]').length > 0,
      );

      // The open row changes the list without changing membership or ticks.
      const openRow = async (row: HTMLElement, when: () => unknown) => {
        page.use(row, by);
        await until(when, "the open tree row");
      };
      const initial = await until(
        () => page.all(`[data-collection="${collectionId(root)}"]`)[0],
        "collections of the personal library",
      );
      assert.isTrue(
        Boolean(
          collection(page, earlier).compareDocumentPosition(initial) &
          page.win.Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      );
      assert.isEmpty(page.all(`[data-collection="${collectionId(trashed)}"]`));
      await openRow(collection(page, earlier), () =>
        /No papers here|没有.*文献/i.test(page.words()),
      );
      await openRow(collection(page, root), () => hasPaper(page, C));
      assert.sameMembers(papersShown(page), [A, B, C, D, E]);
      assert.equal(read(paperRow(page, A)), "in-dataset");
      assert.equal(read(paperRow(page, C)), "no-pdf");
      assert.equal(read(paperRow(page, B)), "read");
      assert.isFalse(
        page.usable(page.one(tickControl, paperRow(page, C))),
        "without a PDF there is nothing to tick",
      );
      assert.match(page.words(paperRow(page, C)), /No PDF|无 PDF/);
      assert.equal(tickOf(paperRow(page, D)), "false");
      assert.equal(tickOf(paperRow(page, E)), "false");
      assert.equal(
        tickOf(paperRow(page, C)),
        "false",
        "new papers start unticked",
      );
      assert.equal(count(page, "ticked"), 1);
      assert.equal(count(page, "known"), 1);
      assert.match(
        page.told(paperRow(page, D)),
        /duplicate|same DOI|重复|相同.*DOI/i,
      );
      assert.match(
        page.told(paperRow(page, E)),
        /taken out|removed|移出|移除/i,
      );

      // Search and All/Ticked hide without forgetting. A head tick has individual intent.
      page.type(search(page), "C2 unfiled");
      await until(
        () =>
          /Nothing found in this collection|此分类.*没有|未找到/i.test(
            page.words(),
          ),
        "no search match",
      );
      assert.isEmpty(papersShown(page));
      const whole = page
        .all('button, [role="button"]')
        .find((element) =>
          /search (the )?whole library|搜索.*整个文献库|搜索.*整个资料库/i.test(
            page.told(element),
          ),
        );
      assert.exists(whole, "the no-match state offers whole-library search");
      page.use(whole!, by);
      await until(
        () => hasPaper(page, pathOf(unfiled)),
        "whole-library search finds the unfiled paper",
      );
      page.type(search(page), "");
      await openRow(collection(page, root), () => hasPaper(page, C));
      page.type(search(page), "C2 talk");
      await until(
        () => papersShown(page).length === 1 && hasPaper(page, B),
        "one match",
      );
      assert.equal(tickOf(paperRow(page, B)), "false");
      if (by === "keys") {
        paperRow(page, B).focus();
        if (!grid(page).contains(page.document.activeElement))
          grid(page).focus();
        keyboard(page.win)("a", 65, false, true);
      } else page.press(page.act("tick-shown"));
      await until(
        () => tickOf(paperRow(page, B)) === "true",
        "the whole-list control ticks the unticked match",
      );
      page.type(search(page), "");
      await until(() => hasPaper(page, E), "the full collection is back");
      assert.equal(
        tickOf(paperRow(page, E)),
        "false",
        "a filtered-out match was untouched",
      );
      tick(page, paperRow(page, B), by);
      await until(
        () => tickOf(paperRow(page, B)) === "false",
        "the talk is free again",
      );
      const beforeLink = count(page, "ticked");
      tick(page, collection(page, root), by);
      await until(
        () => tickOf(paperRow(page, B)) === "true",
        "a tick through the parent",
      );
      assert.equal(tickOf(collection(page, root)), "true");
      if (collection(page, root).getAttribute("aria-expanded") === "false") {
        collection(page, root).focus();
        page.key("ArrowRight");
      }
      const inherited = collection(page, child);
      assert.equal(tickOf(inherited), "true");
      assert.match(
        page.told(inherited),
        /linked through.*Choose B root|通过.*Choose B root/i,
      );
      assert.isFalse(page.usable(page.one(tickControl, inherited)));
      assert.isAbove(count(page, "ticked"), beforeLink);
      assert.equal(tickOf(paperRow(page, E)), "false", "out survives a link");
      assert.match(
        page.act("add").title,
        /new papers.*ticked collections|新.*文献.*自动/i,
      );
      assert.match(
        page.act("add").title,
        /PDF.*AI|AI.*PDF/i,
        "consent includes the files of the item",
      );

      page.use(page.act("show-ticked"), by);
      await until(() => !hasPaper(page, E), "unticked paper filtered");
      page.use(page.act("show-all"), by);
      await until(() => hasPaper(page, E), "all papers restored");
      assert.equal(tickOf(paperRow(page, D)), "false", "no PDF, no tick");
      tick(page, paperRow(page, E), by);
      tick(page, paperRow(page, B), by); // Explicit exclusion from the linked collection.
      await until(
        () =>
          tickOf(paperRow(page, E)) === "true" &&
          tickOf(paperRow(page, B)) === "false",
        "the explicit tick and untick",
      );

      const groupRow = () => page.all(`[data-library="${group.libraryID}"]`)[0];
      await until(groupRow, "group library");
      assert.isNotEmpty(
        page
          .all(tickControl, groupRow())
          .filter((control) => !control.closest("[data-collection]")),
      );
      page.use(groupRow(), by);
      const groupCollection = await until(
        () => page.all(`[data-collection="${collectionId(other)}"]`)[0],
        "the group's collection",
      );
      await openRow(groupCollection, () => hasPaper(page, G));
      for (const on of ["true", "false"]) {
        tick(page, groupRow(), by);
        await until(
          () =>
            tickOf(groupRow()) === on &&
            tickOf(collection(page, other)) === on &&
            tickOf(paperRow(page, G)) === on,
          "the library tick sets and clears its collection link",
        );
      }
      tick(page, paperRow(page, G), by);
      const unfiledRow = () =>
        page
          .all("[data-unfiled]", tree(page))
          .find(
            (row) =>
              row.closest(`[data-library="${personal}"]`) ||
              row.getAttribute("data-unfiled") === String(personal),
          ) ?? page.all("[data-unfiled]", tree(page))[0];
      await openRow(unfiledRow(), () => hasPaper(page, pathOf(unfiled)));
      for (const on of ["true", "false"]) {
        tick(page, unfiledRow(), by);
        await until(
          () =>
            tickOf(paperRow(page, pathOf(unfiled))) === on &&
            tickOf(unfiledRow()) === on,
          "the tick of Unfiled Items sets and clears its papers",
        );
      }

      const rule = await menu(page, "rule", by);
      assert.equal(
        entry(rule, /journal article|期刊文章/i).getAttribute("checked"),
        "true",
      );
      assert.equal(
        entry(rule, /conference paper|会议论文/i).getAttribute("checked"),
        "true",
      );
      await command(entry(rule, /^(?:report|报告)$/i));
      assert.equal((rule as HTMLElement & { state: string }).state, "open");
      await closeMenu(page, rule);
      const data = await menu(page, "data", by);
      for (const label of [
        /operation mode|工作模式|运转模式/i,
        /gain medium|增益介质/i,
      ]) {
        const item = entry(data, label);
        assert.equal(item.getAttribute("checked"), "true");
        assert.equal(item.getAttribute("disabled"), "true");
      }
      await command(entry(data, /pulse duration|脉冲宽度|脉冲时长/i));
      assert.equal((data as HTMLElement & { state: string }).state, "open");
      await closeMenu(page, data);
      assert.equal(
        await logText(f.env),
        before,
        "browsing and menus write nothing",
      );
      assert.deepEqual((await f.current()).reads, DEFAULT_RULE);
      assert.isEmpty(f.hashes);

      await pressAdd(page, by);
      assert.deepEqual(await answer, { kind: "saved" });
      const membership = await f.members();
      assert.sameMembers(
        membership.papers.map(({ paper }) => paper),
        [A, C, D, E, G],
      );
      assert.equal(
        membership.papers.find(({ paper }) => paper === G)?.by,
        "itself",
      );
      assert.include(membership.out.papers, B);
      assert.notInclude(membership.out.papers, E);
      const body = (await f.store.datasets()).find(
        ({ object }) => object === f.dataset,
      )!.body;
      assert.deepEqual(body.collections, [collectionPath(root)]);
      assert.deepEqual(body.reads, {
        ...DEFAULT_RULE,
        kinds: [...DEFAULT_RULE.kinds, "report"],
      });
      assert.includeMembers(body.extract!, ["output-power", "pulse-duration"]);
      assert.lengthOf(
        (await acts(f.env)).slice(start),
        1,
        "one act for links, rule, data and members",
      );
      assert.isEmpty(f.hashes, "Add does not fingerprint");
      await live.pdf(noPdf);
      await until(
        () =>
          f.desk
            .shown()
            .open?.papers.some(({ paper, pdfs }) => paper === C && pdfs === 1),
        "the later PDF is picked up from Zotero",
      );
      const later = await live.item(
        "journalArticle",
        "C2 later linked",
        "10.9999/late",
      );
      const L = await addTo(later, child);
      await live.pdf(later);
      assert.include(
        (await f.members()).papers.map(({ paper }) => paper),
        L,
      );
      await until(
        () => owner.document.activeElement === owner.act("add-papers"),
        "focus returns to Add papers",
      );
    });

  it("lists the chosen types alone, keeps a tick while its type is hidden, and adds both PDFs of an item", async function () {
    const thesis = await live.item(
      "thesis",
      "Two attachments in Choose papers",
    );
    const a = await live.pdf(thesis, "One source");
    const b = await live.pdf(thesis, "Another source");
    const P = pathOf(thesis);
    const article = pathOf(
      await live.withPdf("journalArticle", "Ticked, then hidden"),
    );
    const f = await fx.setup();
    const before = await logText(f.env);
    const { libraryView } = paneOf(Zotero.getMainWindow());
    await libraryView.selectItems([thesis.id]);
    const { page, answer } = await f.choose().finally(() => {
      libraryView.itemsView.selection.clearSelection();
    });
    await until(() => hasPaper(page, article), "the papers are listed");
    assert.isNotOk(hasPaper(page, P), "a thesis is not listed by default");
    tick(page, paperRow(page, article));
    await until(() => count(page, "ticked") === 1, "the article is ticked");
    const press = async (...labels: RegExp[]) => {
      const rule = await menu(page, "rule");
      for (const label of labels) await command(entry(rule, label));
      await closeMenu(page, rule);
    };
    const theses = /^(?:thesis|学位论文)$/i;
    await press(theses);
    await until(() => hasPaper(page, P), "the chosen type is listed");
    assert.equal(
      tickOf(paperRow(page, P)),
      "false",
      "the old Zotero selection does not seed this window",
    );
    tick(page, paperRow(page, P));
    await until(() => count(page, "ticked") === 2, "the thesis is ticked");
    assert.match(page.act("add").textContent!, /2/);

    await press(theses);
    await until(() => !hasPaper(page, P), "the type is hidden again");
    assert.equal(count(page, "ticked"), 1, "what is not listed is not added");
    assert.match(page.act("add").textContent!, /1/);
    await press(theses);
    await until(
      () => hasPaper(page, P) && tickOf(paperRow(page, P)) === "true",
      "the tick is there again with its type",
    );

    const rule = await menu(page, "rule");
    await command(entry(rule, /conference paper|会议论文/i));
    await command(entry(rule, /journal article|期刊文章/i));
    await command(entry(rule, /^(?:preprint|预印本)$/i));
    assert.isNotOk(hasPaper(page, article));
    const last = entry(rule, theses);
    if (last.getAttribute("disabled") !== "true") await command(last);
    assert.equal(
      last.getAttribute("checked"),
      "true",
      "one kind must stay selected",
    );
    await closeMenu(page, rule);
    assert.equal(await logText(f.env), before);
    assert.isEmpty((await f.members()).papers);
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    assert.deepEqual(
      (await f.members()).papers.map(({ paper, always }) => [paper, always]),
      [[P, false]],
    );
    assert.deepEqual((await f.current()).reads, {
      kinds: ["thesis"],
      withDoi: false,
    });
    const keys = createPaperKeys(keyStorage());
    const token = await keys.create("Claude");
    const service = await start({
      port: 0,
      keys,
      library: f.library,
      text: zoteroText(),
      pictures: noPictures,
      readings: (client) => f.store.readings(client),
      note() {},
    });
    try {
      for (const [file, words] of [
        [a, "One source"],
        [b, "Another source"],
      ] as const) {
        const response = await wire(
          service.port,
          token,
          call("read_paper", {
            dataset: f.dataset,
            paper: thesis.key,
            pdf: file.key,
            pages: [1],
          }),
        );
        assert.include(
          JSON.stringify(tool(response)),
          words,
          "the saved choice grants this attachment",
        );
      }
    } finally {
      await service.close();
    }
    assert.isEmpty(f.hashes);
  });

  it("says where no paper of the chosen types is", async function () {
    const root = await live.collection(
      "Theses alone",
      Zotero.Libraries.userLibraryID,
    );
    const P = await addTo(await live.withPdf("thesis", "One thesis"), root);
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    await until(
      () => page.all(`[data-collection="${collectionId(root)}"]`)[0],
      "the collection",
    );
    page.press(collection(page, root));
    await until(
      () => /No papers of the chosen|没有所选条目类型/.test(page.words()),
      "the reason of the empty list",
    );
    assert.isNotOk(hasPaper(page, P));
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("links a collection whose papers cannot be ticked yet, and reads them once they fit", async function () {
    const root = await live.collection(
      "Linked before they fit",
      Zotero.Libraries.userLibraryID,
    );
    const article = await live.item("journalArticle", "No file yet");
    const N = await addTo(article, root);
    const T = await addTo(await live.withPdf("thesis", "Other type"), root);
    const f = await fx.setup();
    const { page, answer } = await f.choose();
    await until(() => hasPaper(page, N), "the papers");
    tick(page, collection(page, root));
    await until(
      () => tickOf(collection(page, root)) === "true",
      "the collection is linked",
    );
    assert.equal(tickOf(paperRow(page, N)), "false", "nothing to read yet");
    assert.equal(count(page, "ticked"), 0);
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    const membership = await f.members();
    assert.sameMembers(
      membership.papers.map(({ paper }) => paper),
      [N, T],
    );
    assert.isEmpty(membership.out.papers, "nobody has taken one out");
    await live.pdf(article);
    await until(
      () =>
        f.desk
          .shown()
          .open?.papers.some(
            ({ paper, pdfs, read }) =>
              paper === N && pdfs === 1 && read === "read",
          ),
      "the paper is read with its first PDF",
    );
  });

  it("gives a copy of a paper that holds data no tick, and says why", async function () {
    const doi = "10.9999/c2-duplicate-count";
    const owner = await live.item(
      "journalArticle",
      "Original with stored results",
      doi,
    );
    const duplicate = await live.withPdf("journalArticle", "Second copy", doi);
    const P = pathOf(duplicate);
    const f = await fx.setup();
    const A = pathOf(owner);
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    await savePoint(f.store, undefined, A);
    const { page, answer } = await f.choose();
    await until(
      () => hasPaper(page, P) && read(paperRow(page, P)) === "duplicate",
      "the duplicate is visible",
    );
    const row = paperRow(page, P);
    assert.equal(tickOf(row), "false");
    assert.isFalse(page.usable(page.one(tickControl, row)));
    assert.match(page.words(row), /Same DOI|DOI 重复/);
    row.focus();
    page.key(" ");
    assert.isFalse(page.usable(page.act("tick-shown")), "none can be ticked");
    assert.equal(tickOf(paperRow(page, P)), "false");
    assert.equal(count(page, "ticked"), count(page, "known"));
    assert.equal(tickOf(paperRow(page, A)), "true", "a member stays ticked");
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });

  it("uses real keys through the tree and list, and Escape unwinds menu, search and window", async function () {
    await needWindowManager(this);
    const root = await live.collection(
      "Choose key root",
      Zotero.Libraries.userLibraryID,
    );
    const child = await live.collection(
      "Choose key child",
      root.libraryID,
      root,
    );
    const one = await live.withPdf("journalArticle", "Key Paper A");
    const two = await live.withPdf("conferencePaper", "Key Paper Z");
    const A = await addTo(one, child);
    const Z = await addTo(two, child);
    const f = await fx.setup();
    const before = await logText(f.env);
    const { page, answer } = await f.choose();
    await until(
      () => page.all(`[data-collection="${collectionId(root)}"]`)[0],
      "tree loaded",
    );
    assert.equal(page.document.activeElement, search(page));
    for (const expected of [
      '[data-act="rule"]',
      '[data-act="data"]',
      '[data-act="show-all"], [data-act="show-ticked"]',
      '[data-act="cancel"]',
      '[data-act="add"]',
      '[role="tree"], [role="treeitem"]',
      '[role="grid"], [role="row"]',
    ]) {
      page.key("Tab");
      assert.exists(page.document.activeElement?.closest(expected), expected);
    }
    page.use(collection(page, root), "keys");
    page.key("ArrowLeft");
    await until(
      () => !page.all(`[data-collection="${collectionId(child)}"]`).length,
      "closed child",
    );
    page.key("ArrowRight");
    await until(
      () => page.all(`[data-collection="${collectionId(child)}"]`)[0],
      "open child",
    );
    page.key("ArrowDown");
    page.key(" ");
    await until(
      () => tickOf(collection(page, child)) === "true",
      "Space links the child",
    );
    assert.equal(tickOf(collection(page, root)), "mixed");
    await until(() => hasPaper(page, A) && hasPaper(page, Z), "both rows");
    const sortTitle = () => {
      const header = page
        .all('[role="columnheader"]', grid(page))
        .find((cell) => /title|标题/i.test(page.words(cell)));
      assert.exists(header);
      page.use(header!.querySelector<HTMLElement>("button") ?? header!, "keys");
    };
    let first: string[] | undefined;
    for (let n = 0; n < 2; n++) {
      const beforeSort = page
        .all('[role="columnheader"][aria-sort]', grid(page))
        .find((cell) => /title|标题/i.test(page.words(cell)))
        ?.getAttribute("aria-sort");
      sortTitle();
      await until(() => {
        const sorted = page
          .all('[role="columnheader"][aria-sort]', grid(page))
          .find((cell) => /title|标题/i.test(page.words(cell)))
          ?.getAttribute("aria-sort");
        if (!sorted || sorted === beforeSort || sorted === "none") return false;
        assert.deepEqual(
          papersShown(page),
          sorted === "ascending" ? [A, Z] : [Z, A],
        );
        return true;
      }, "the title header sorts the grid");
      if (first) assert.deepEqual(papersShown(page), [...first].reverse());
      first = papersShown(page) as string[];
    }
    const firstPaper = paperRow(page, first![0]);
    firstPaper.focus();
    if (!firstPaper.contains(page.document.activeElement))
      page.press(firstPaper);
    page.key("ArrowDown");
    page.key(" ");
    await until(
      () => tickOf(paperRow(page, first![1])) === "false",
      "Down and Space untick the second linked paper",
    );
    assert.equal(tickOf(paperRow(page, first![0])), "true");

    page.type(search(page), "Key");
    const popup = await menu(page, "rule", "keys");
    await closeMenu(page, popup);
    assert.equal(search(page).value, "Key");
    search(page).focus();
    page.key("Escape");
    assert.equal(search(page).value, "");
    assert.isFalse(page.win.closed);
    page.key("Escape");
    assert.isNull(await answer);
    assert.equal(await logText(f.env), before);
  });
});
