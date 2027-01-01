import { assert } from "chai";
import { config } from "../package.json";
import type { ZoteroPaper } from "../src/modules/paperData/serviceContract";
import type { Proposal } from "../src/modules/paperData/viewContract";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  logText,
  submit,
} from "./paperDataFixtures";
import { C, D, deskFixture, hidden, power } from "./paperDeskFixtures";
import {
  WAYS,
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

const DUPLICATE = "users/7/items/HHHH8888";
const OUT = "users/7/items/JJJJ9999";
const UNREADABLE = "users/7/items/KKKK2222";
const UNKNOWN = "users/7/items/LLLL3333";
const SECOND = { key: "MMMM4444", md5: "c".repeat(32) };
/** Papers and files have one name each, so that what differs is said of their state. */
const paper = (keys: string[], sameDoi: string[] = []): ZoteroPaper => ({
  snapshot: { ...SNAPSHOT },
  authors: ["Test Author"],
  pdfs: keys.map((key) => ({ key, name: "Full text" })),
  sameDoi,
});

/** The list of papers that may be read, and the drafts. */
describe("The view of the data: papers and drafts", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  function belowHeaders(page: Page) {
    const dialog = page.one('[role="dialog"]');
    const head = page.one("thead", page.table);
    assert.isAtLeast(
      dialog.getBoundingClientRect().top,
      head.getBoundingClientRect().bottom,
    );
  }

  /** The list of papers, of one paper of each kind: they are chosen in Zotero. */
  async function listed(replaced = false) {
    const f = await deskFixture();
    await submit(f.store);
    f.hashes.set(SECOND.key, SECOND.md5);
    if (replaced) f.hashes.set(PDF2.key, SECOND.md5);
    for (const [path, keys, sameDoi] of [
      [A, [PDF.key]],
      [B, [PDF2.key]],
      [C, [PDF.key]],
      [D, [PDF.key, SECOND.key]],
      [DUPLICATE, [PDF.key], [A]],
      [OUT, [PDF.key]],
      [UNREADABLE, [PDF2.key]],
    ] as [string, string[], string[]?][])
      f.papers.set(path, paper(keys, sameDoi));
    const pdfs = [PDF];
    await f.store.setMembers(f.dataset, [
      { of: B, body: { state: "in", pdfs: [PDF2] } },
      { of: OUT, body: { state: "in", pdfs } },
    ]);
    await f.store.setMembers(f.dataset, [{ of: OUT, body: { state: "out" } }]);
    await f.settled();
    const papers = [
      ...[A, B, C, D, DUPLICATE, OUT, UNREADABLE],
      UNKNOWN, // Zotero does not have it.
    ];
    const page = await openView(f.desk, {
      collections: () => [],
      selected: () => papers,
    });
    page.press(page.act("add-papers"));
    const source = await until(
      () => page.acts("source-selected")[0],
      "the sources",
    );
    belowHeaders(page);
    page.press(source);
    await until(() => page.listed.length, "the list of papers");
    belowHeaders(page);
    assert.deepEqual(page.listed, papers);
    const proposal = (await f.desk.propose(f.displayed(), { papers }))!;
    return { f, page, proposal };
  }
  const ofPaper = (proposal: Proposal, path: string) =>
    proposal.papers.find((one) => one.paper === path)!;

  it("shows the list with the ticks and files as the desk proposes it", async function () {
    const { page, proposal } = await listed();
    for (const {
      paper: path,
      snapshot,
      now,
      ticked,
      pdfs,
    } of proposal.papers) {
      const ticks = page.ticks(page.proposed(path));
      assert.deepEqual(
        ticks.map(({ checked }) => checked),
        [ticked, ...pdfs.map((pdf) => (ticked || now === "in") && pdf.ticked)],
        `${path}: the paper, then its files`,
      );
      assert.equal(page.usable(ticks[0]), snapshot !== null, path);
      for (const [n, { md5 }] of pdfs.entries())
        assert.equal(page.usable(ticks[n + 1]), ticked && !!md5, path);
    }
    // What the test relies on is in the list.
    assert.isNull(ofPaper(proposal, UNKNOWN).snapshot);
    assert.isNull(ofPaper(proposal, B).pdfs[0].md5);
    assert.deepEqual(ofPaper(proposal, DUPLICATE).duplicateOf, [A]);

    const words = (path: string) => page.words(page.proposed(path));
    const kinds = [A, C, DUPLICATE, OUT].map(words);
    assert.lengthOf(
      [...new Set(kinds)],
      4,
      `in, new, duplicate, taken out: ${kinds.join("\n")}`,
    );
    // Of a paper that is in, more is said of the file than that it could not be read.
    const pieces = (path: string) => page.pieces(page.proposed(path));
    const known = new Set([...pieces(A), ...pieces(UNREADABLE)]);
    assert.notDeepEqual(pieces(UNREADABLE), pieces(C), "it cannot be read");
    assert.isNotEmpty(
      pieces(B).filter((piece) => !known.has(piece)),
      "accepting takes away what the AI may read of it, if it may now",
    );
  });

  for (const by of WAYS)
    it(`writes exactly the papers and files that are ticked, by ${by}`, async function () {
      const { f, page } = await listed();
      const tick = (path: string, n: number) => {
        const box = page.ticks(page.proposed(path))[n];
        const was = box.checked;
        if (by === "mouse") page.press(box);
        else page.key(" ", box);
        assert.equal(page.ticks(page.proposed(path))[n].checked, !was);
      };
      tick(C, 0);
      tick(D, 2);
      page.use(page.act("accept"), by);
      await until(() => page.answers().includes("saved"), "it is written");
      const { papers, out } = await f.store.membership(f.dataset);
      assert.sameDeepMembers(papers, [
        { paper: A, pdfs: [PDF] },
        { paper: B, pdfs: [] },
        { paper: D, pdfs: [SECOND] },
        { paper: UNREADABLE, pdfs: [] },
      ]);
      assert.deepEqual(out.papers, [OUT]);
      await until(
        () => page.rows.some(({ dataset }) => dataset.paper === D),
        "the new paper is in the table",
      );
    });

  it("writes nothing from a list that an act on the dataset has overtaken, and says so", async function () {
    const { f, page } = await listed();
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
    await page.drawn();
    const before = await logText(f.env);
    page.press(page.act("accept"));
    await until(() => page.answers().includes("changed"), "it is an old list");
    assert.equal(await logText(f.env), before);
    await until(
      () => page.listed.includes(B) && !page.ticks(page.proposed(B))[0].checked,
      "the fresh list shows that B was taken out",
    );
    assert.equal(await logText(f.env), before, "refresh does not grant access");
  });

  const boxes = (page: Page, path: string) => page.ticks(page.proposed(path));
  const checked = (page: Page, path: string) =>
    boxes(page, path).map(({ checked }) => checked);

  for (const replaced of [false, true])
    it(`explains the preserved grant when a member's PDF is ${replaced ? "replaced" : "unreadable"}`, async function () {
      const { page } = await listed(replaced);
      const words = () => page.words(page.proposed(B));
      const hint = /Tick it to allow reading this file|勾选后才允许读取此文件/;
      if (replaced)
        assert.match(words(), hint, "the replaced PDF is selectable");
      page.key(" ", boxes(page, B)[0]);
      await page.drawn();
      assert.isFalse(page.usable(boxes(page, B)[1]));
      assert.match(
        words(),
        /already allowed.*becomes available again|已获准读取.*重新可用/,
      );
      assert.notMatch(words(), hint, "the PDF cannot be ticked");
      if (replaced) {
        assert.match(words(), /PDF has changed|PDF 已更换/);
        page.key(" ", boxes(page, B)[0]);
        await page.drawn();
        assert.match(words(), hint, "the PDF can be ticked again");
      }
    });

  for (const withdraw of [false, true])
    it(`${withdraw ? "withdraws an unticked PDF" : "keeps visible grants of an unticked member"} on Accept`, async function () {
      const { f, page } = await listed();
      page.key(" ", boxes(page, A)[withdraw ? 1 : 0]);
      assert.deepEqual(
        checked(page, A),
        withdraw ? [true, false] : [false, true],
      );
      if (!withdraw) {
        assert.isFalse(page.usable(boxes(page, A)[1]));
        assert.match(
          page.words(page.proposed(A)),
          /permissions.*stay|权限.*不变/i,
        );
      }
      const tickedFiles = boxes(page, A)[1].checked ? [PDF] : [];
      page.key("Enter", page.act("accept"));
      await until(() => page.answers().includes("saved"), "it is written");
      for (const client of ["Claude", "Codex"] as const)
        assert.deepEqual(
          f.store
            .readings(client)
            .members(f.dataset)
            .find(({ paper }) => paper === A),
          { paper: A, pdfs: tickedFiles },
        );
    });

  it("only edits PDFs of ticked papers and restores the proposed or edited ticks", async function () {
    const { f, page } = await listed();
    const toggle = async (path: string, n = 0) => {
      page.key(" ", boxes(page, path)[n]);
      await page.drawn();
    };
    await toggle(C, 1);
    for (const [path, proposed] of [
      [C, false],
      [OUT, false],
      [DUPLICATE, true],
    ] as const) {
      if (path === C) await toggle(path);
      assert.deepEqual(checked(page, path), [false, false], path);
      assert.isFalse(page.usable(boxes(page, path)[1]), path);
      await toggle(path);
      assert.deepEqual(checked(page, path), [true, proposed], path);
      assert.isTrue(page.usable(boxes(page, path)[1]), path);
    }
    await toggle(A, 1);
    await toggle(A);
    assert.deepEqual(
      checked(page, A),
      [false, true],
      "the stored grant is shown",
    );
    await toggle(A);
    assert.deepEqual(
      checked(page, A),
      [true, false],
      "the user's choice comes back",
    );
    const accepted = [A, C, OUT, DUPLICATE].map((paper) => ({
      paper,
      pdfs: boxes(page, paper)[1].checked ? [PDF] : [],
    }));
    page.key("Enter", page.act("accept"));
    await until(() => page.answers().includes("saved"), "it is written");
    assert.sameDeepMembers(
      f.store
        .readings("Claude")
        .members(f.dataset)
        .filter(({ paper }) => accepted.some((entry) => entry.paper === paper)),
      accepted,
    );
  });

  it("carries only explicit choices for the same paper and PDF into a refreshed proposal", async function () {
    const { f, page } = await listed();
    for (const [path, index] of [
      [A, 1],
      [C, 0],
      [D, 2],
      [DUPLICATE, 0],
    ] as const) {
      page.key(" ", boxes(page, path)[index]);
      await page.drawn();
    }
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
    f.hashes.set(SECOND.key, "d".repeat(32));
    await page.drawn();
    page.press(page.act("accept"));
    await until(
      () => page.answers().includes("changed"),
      "the list was overtaken",
    );
    await until(
      () =>
        page.listed.includes(B) &&
        !boxes(page, B)[0].checked &&
        page.usable(page.act("accept")),
      "the refreshed list is ready",
    );
    assert.deepEqual(checked(page, A), [true, false], "the same file");
    assert.deepEqual(checked(page, C), [false, false], "the same paper");
    assert.deepEqual(checked(page, D), [true, false, false], "a replaced file");
    assert.deepEqual(
      checked(page, DUPLICATE),
      [true, true],
      "the proposed PDF comes along",
    );
  });

  it("keeps the source sheet and table usable if the collections cannot be read", async function () {
    const f = await deskFixture();
    const page = await openView(f.desk, {
      collections() {
        throw new Error("No collections");
      },
      selected: () => [A],
    });
    page.press(page.act("add-papers"));
    page.press(
      await until(() => page.acts("source-collection")[0], "the sources"),
    );
    await page.drawn();
    assert.match(
      page.words(page.one('[role="dialog"] [role="status"]')),
      /unavailable|无法/,
    );
    assert.exists(page.table);
    page.press(page.act("source-selected"));
    await until(() => page.listed.includes(A), "the other source still works");
  });

  it("says that Zotero has no collections", async function () {
    const f = await deskFixture();
    const page = await openView(f.desk, {
      collections: () => [],
      selected: () => [],
    });
    page.press(page.act("add-papers"));
    page.press(
      await until(() => page.acts("source-collection")[0], "the sources"),
    );
    await page.drawn();
    assert.match(
      page.words(page.one('[role="dialog"] [role="status"]')),
      /no collections|没有分类/,
    );
  });

  for (const empty of [false, true])
    it(`explains an ${empty ? "empty" : "unavailable"} permission list in its own words`, async function () {
      const f = await deskFixture();
      const stage = staged(f.desk);
      stage.acts.propose = async (seen) =>
        empty
          ? { dataset: seen.object, membership: seen.membership, papers: [] }
          : null;
      const page = await openView(stage.desk);
      page.press(page.act("allowed"));
      await page.drawn();
      const text = page.words(page.one('[role="dialog"] [role="status"]'));
      assert.match(
        text,
        empty ? /dataset.*no papers|数据集.*没有文献/i : /permissions|权限/i,
      );
    });

  for (const by of WAYS)
    for (const source of ["collection", "selected"] as const)
      it(`adds papers from the source "${source}" by ${by}, and nothing when the list is left`, async function () {
        const f = await deskFixture();
        f.papers.set(C, paper([PDF.key]));
        const asked: unknown[] = [];
        // Zotero's part; that of the plugin is in paperViewSources.test.ts.
        f.partsForDesk.papersIn = async ({ libraryID, key }) => {
          asked.push([libraryID, key]);
          return [A, C];
        };
        const collections = [
          {
            libraryID: 1,
            library: "Personal papers",
            key: "PPPP1111",
            name: "Lasers",
            depth: 0,
          },
          {
            libraryID: 1,
            library: "Personal papers",
            key: "QQQQ2222",
            name: "Waveguides",
            depth: 1,
          },
          {
            libraryID: 4,
            library: "Group papers",
            key: "PPPP1111",
            name: "Of a group",
            depth: 0,
          },
        ];
        let selected: string[] = [];
        const page = await openView(f.desk, {
          collections: () => collections,
          selected: () => selected,
        });
        // What is chosen when the button is pressed counts.
        selected = [A, C];
        const before = await logText(f.env);
        const list = async () => {
          page.use(page.act("add-papers"), by);
          const button = await until(
            () => page.acts(`source-${source}`)[0],
            "the sources",
          );
          page.use(button, by);
          if (source === "collection") {
            const shown = await until(() => {
              const found = page.all("[data-collection]");
              return found.length > 0 && found;
            }, "the collections");
            assert.deepEqual(
              shown.map(({ dataset }) => dataset.collection),
              ["1/PPPP1111", "1/QQQQ2222", "4/PPPP1111"],
            );
            for (const [n, { name }] of collections.entries())
              assert.include(page.told(shown[n]), name);
            const words = page.words(page.one('[role="dialog"]'));
            const inOrder = [
              "Personal papers",
              "Lasers",
              "Waveguides",
              "Group papers",
              "Of a group",
            ];
            const positions = inOrder.map((text) => words.indexOf(text));
            assert.isAtLeast(positions[0], 0);
            for (let n = 1; n < positions.length; n++)
              assert.isAbove(positions[n], positions[n - 1], inOrder[n]);
            page.use(shown[2], by);
          }
          await until(() => page.listed.length, "the list of papers");
          assert.deepEqual(page.listed, [A, C]);
        };
        if (source === "selected") {
          selected = [];
          page.press(page.act("add-papers"));
          page.press(
            await until(() => page.acts("source-selected")[0], "the sources"),
          );
          await until(
            () =>
              page
                .all('[role="dialog"] [role="status"]')
                .some((line) => page.words(line)),
            "the empty selection is explained",
          );
          assert.isNotEmpty(page.acts("source-selected"));
          assert.isEmpty(page.listed);
          page.press(page.act("cancel"));
          selected = [A, C];
        }
        await list();
        page.use(page.act("cancel"), by);
        await until(() => !page.listed.length, "the list is left");
        await list();
        assert.equal(await logText(f.env), before, "no list writes anything");
        assert.deepEqual(
          asked,
          source === "collection"
            ? [
                [4, "PPPP1111"],
                [4, "PPPP1111"],
              ]
            : [],
        );
        page.use(page.act("accept"), by);
        await until(() => page.answers().includes("saved"), "it is written");
        const { papers } = await f.store.membership(f.dataset);
        assert.sameDeepMembers(
          papers,
          [A, B, C].map((path) => ({ paper: path, pdfs: [PDF] })),
        );
        await until(() => !page.listed.length, "the list is done");
        assert.exists(page.paperRow(C));
      });

  it("keeps the choice of a source when the desk cannot list the papers", async function () {
    const f = await deskFixture();
    const stage = staged(f.desk);
    stage.acts.propose = async () => null;
    const page = await openView(stage.desk, {
      collections: () => [],
      selected: () => [A],
    });
    page.press(page.act("add-papers"));
    const selected = await until(
      () => page.acts("source-selected")[0],
      "the sources",
    );
    page.press(selected);
    await page.drawn();
    assert.include(stage.calls, "propose");
    assert.isNotEmpty(page.acts("source-selected"));
    assert.isNotEmpty(
      page
        .all('[role="dialog"] [role="status"]')
        .map((line) => page.words(line))
        .filter(Boolean),
    );
    assert.isEmpty(page.listed);
    page.press(page.act("cancel"));
    await until(
      () => !page.acts("source-selected").length,
      "the source choice closes",
    );
  });

  it("shows under what the AI may read the papers of the dataset", async function () {
    const f = await deskFixture();
    f.papers.set(C, paper([PDF.key]));
    const page = await openView(f.desk);
    page.press(page.act("allowed"));
    await until(() => page.listed.length, "the list of papers");
    assert.deepEqual(page.listed, [A, B]);
    belowHeaders(page);
    assert.notMatch(
      page.words(page.proposed(A)),
      /Already in this dataset|已在此数据集中/,
    );
  });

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
