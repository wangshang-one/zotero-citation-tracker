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
  acts,
  logText,
  submit,
  explicitMembers,
  requireProposal,
} from "./paperDataFixtures";
import { C, D, deskFixture, hidden, power } from "./paperDeskFixtures";
import { gate } from "./paperServiceFixtures";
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
const NO_PDF = "users/7/items/KKKK2222";
const UNKNOWN = "users/7/items/LLLL3333";
const SECOND = { key: "MMMM4444", md5: "c".repeat(32) };
/** Papers and files have one name each, so that what differs is said of their state. */
const paper = (keys: string[], sameDoi: string[] = []): ZoteroPaper => ({
  kind: "journalArticle",
  snapshot: { ...SNAPSHOT },
  authors: ["Test Author"],
  pdfs: keys.map((key) => ({ key, name: "Full text", added: "2027-01-01" })),
  sameDoi,
});

function preparedSheet(f: Awaited<ReturnType<typeof deskFixture>>) {
  return { desk: f.desk, propose: f.desk.propose.bind(f.desk) };
}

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
  async function listed() {
    const f = await deskFixture();
    const look = f.partsForDesk.library.look;
    f.partsForDesk.library.look = (...args) => {
      const answer = look(...args);
      const places = new Map(answer.places);
      if (args[0].includes(UNKNOWN)) places.set(UNKNOWN, { kind: "unknown" });
      return { ...answer, places };
    };
    await submit(f.store);
    f.hashes.set(SECOND.key, SECOND.md5);
    for (const [path, keys, sameDoi] of [
      [A, [PDF.key]],
      [B, [PDF2.key]],
      [C, [PDF.key]],
      [D, [PDF.key, SECOND.key]],
      [DUPLICATE, [PDF.key], [A]],
      [OUT, [PDF.key]],
      [NO_PDF, []],
    ] as [string, string[], string[]?][])
      f.papers.set(path, paper(keys, sameDoi));
    await f.store.setMembers(f.dataset, [
      { of: B, body: { state: "in" } },
      { of: OUT, body: { state: "in" } },
    ]);
    await f.store.setMembers(f.dataset, [{ of: OUT, body: { state: "out" } }]);
    await f.settled();
    const papers = [
      ...[A, B, C, D, DUPLICATE, OUT, NO_PDF],
      UNKNOWN, // Zotero did not answer about this address.
    ];
    const sheet = preparedSheet(f);
    const page = await openView(sheet.desk, {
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
    const proposal = requireProposal(
      await sheet.propose(f.displayed(), { papers }),
    );
    return { f, page, proposal };
  }
  const ofPaper = (proposal: Proposal, path: string) =>
    proposal.papers.find((one) => one.paper === path)!;

  it("shows one tick per item and says No PDF for an item without attachments", async function () {
    const { page, proposal } = await listed();
    for (const { paper, ticked, snapshot } of proposal.papers) {
      const ticks = page.ticks(page.proposed(paper));
      assert.deepEqual(
        ticks.map(({ checked }) => checked),
        [ticked],
        paper,
      );
      assert.equal(page.usable(ticks[0]), snapshot !== null, paper);
    }
    assert.isNull(ofPaper(proposal, UNKNOWN).snapshot);
    assert.deepEqual(ofPaper(proposal, DUPLICATE).duplicateOf, [A]);
    assert.match(page.words(page.proposed(NO_PDF)), /No PDF|无 PDF|没有 PDF/i);
  });

  for (const by of WAYS)
    it(`writes the ticked items, including one with no PDF, by ${by}`, async function () {
      const { f, page } = await listed();
      const box = page.ticks(page.proposed(NO_PDF))[0];
      if (!box.checked) {
        if (by === "mouse") page.press(box);
        else page.key(" ", box);
      }
      assert.isTrue(page.ticks(page.proposed(NO_PDF))[0].checked);
      const before = (await f.store.membership(f.dataset)).papers.find(
        ({ paper }) => paper === A,
      );
      assert.isDefined(before);
      const alreadyIn = page.ticks(page.proposed(A))[0];
      assert.isTrue(alreadyIn.checked);
      if (by === "mouse") page.press(alreadyIn);
      else page.key(" ", alreadyIn);
      assert.isFalse(page.ticks(page.proposed(A))[0].checked);
      page.use(page.act("accept"), by);
      await until(() => page.answers().includes("saved"), "it is written");
      const { papers, out } = await f.store.membership(f.dataset);
      assert.include(
        papers.map(({ paper }) => paper),
        NO_PDF,
      );
      assert.deepEqual(out.papers, [OUT]);
      assert.deepEqual(
        papers.find(({ paper }) => paper === A),
        before,
      );
    });

  it("writes nothing from a list that an act on the dataset has overtaken, and says so", async function () {
    const { f, page } = await listed();
    const tick = (paper: string) => page.ticks(page.proposed(paper))[0];
    const choice = !tick(D).checked;
    page.key(" ", tick(D));
    assert.equal(tick(D).checked, choice);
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
    assert.equal(tick(D).checked, choice, "keeps the explicit item choice");
    assert.equal(await logText(f.env), before, "refresh does not grant access");
  });

  it("renews the list and keeps the user's tick choice when Add loses a race with another act", async function () {
    const { f, page } = await listed();
    const tick = (paper: string) => page.ticks(page.proposed(paper))[0];
    assert.isTrue(tick(D).checked);
    page.key(" ", tick(D));
    assert.isFalse(tick(D).checked);
    assert.isTrue(tick(B).checked);
    const count = (await acts(f.env)).length;
    const pause = gate();
    f.env.onStep = async (step) => {
      if (step === "before-log") await pause.hold();
    };
    const removal = f.store.setMembers(f.dataset, [
      { of: B, body: { state: "out" } },
    ]);
    void removal.catch(() => {});
    try {
      // Capture the drawing before the other act commits, then let that act win.
      await pause.entered();
      page.press(page.act("accept"));
      await until(() => !page.usable(page.act("accept")), "Add is pending");
    } finally {
      pause.release();
      await Promise.allSettled([removal]);
      delete f.env.onStep;
    }
    assert.equal(await removal, "saved");
    await until(() => page.answers().includes("changed"), "the stale Add");
    const recorded = (await acts(f.env)).slice(count);
    assert.lengthOf(recorded, 1, "only the other act was written");
    assert.deepEqual(
      recorded[0].entries.map(({ object, body }) => ({ object, body })),
      [{ object: `${f.dataset} ${B}`, body: { state: "out" } }],
    );
    const beforeRetry = await logText(f.env);
    await until(
      () => page.listed.includes(B) && !tick(B).checked,
      "the list is renewed without choosing its source again",
    );
    assert.isFalse(tick(D).checked, "keeps the user's untick");
    assert.isTrue(tick(C).checked);
    assert.equal(await logText(f.env), beforeRetry);

    page.press(page.act("accept"));
    await until(
      () => page.answers().includes("saved"),
      "the renewed Add saves",
    );
    const membership = await f.store.membership(f.dataset);
    const papers = membership.papers.map(({ paper }) => paper);
    assert.include(papers, C);
    assert.notInclude(papers, D);
    assert.notInclude(papers, B);
    assert.include(membership.out.papers, B);
  });

  it("reports a stale proposal request and redraws the current dataset before retry", async function () {
    const f = await deskFixture();
    f.papers.set(C, paper([]));
    const old = f.displayed();
    const stage = staged(f.desk);
    const paused = gate();
    const asked: string[] = [];
    let frozen = true;
    stage.show((view) => (frozen ? { ...view, open: old } : view));
    stage.acts.propose = async (seen, source) => {
      asked.push(seen.membership);
      const result = await f.desk.propose(seen, source);
      if (asked.length === 1) {
        await paused.hold();
        frozen = false;
      }
      return result;
    };
    const page = await openView(stage.desk, {
      collections: () => [],
      selected: () => [C],
    });
    const shown = () => page.rows.map(({ dataset }) => dataset.paper);
    await f.store.setMembers(f.dataset, [
      { of: A, body: { state: "out" } },
      { of: C, body: { state: "in" } },
    ]);
    await page.drawn();
    const current = f.displayed();
    assert.notEqual(current.membership, old.membership);
    assert.sameMembers(shown(), [A, B]);
    const before = await logText(f.env);

    page.press(page.act("add-papers"));
    page.press(
      await until(() => page.acts("source-selected")[0], "the source"),
    );
    try {
      await paused.entered();
      await page.drawn();
      assert.deepEqual(asked, [old.membership]);
      assert.notInclude(page.answers(), "changed");
    } finally {
      paused.release();
    }
    await until(
      () => page.answers().includes("changed"),
      "the stale proposal notice",
    );
    assert.isNotEmpty(page.words(page.one('[data-answer="changed"]')));
    assert.isEmpty(page.listed);
    assert.isEmpty(page.acts("accept"));
    assert.sameMembers(shown(), [B, C]);

    page.press(page.act("source-selected"));
    await until(
      () => page.listed.includes(C),
      "the list from the current dataset",
    );
    assert.deepEqual(page.listed, [C]);
    assert.deepEqual(asked, [old.membership, current.membership]);
    assert.equal(await logText(f.env), before);
  });

  for (const change of ["leave ticked", "untick"] as const)
    it(`lets the user ${change} a linked paper without metadata through redraw and Add`, async function () {
      const f = await deskFixture();
      const stage = staged(f.desk);
      const linked = "users/7/items/NNNN5555";
      const submitted: Proposal[] = [];
      let draws = 0;
      stage.acts.propose = async (seen) => {
        draws++;
        return {
          dataset: seen.object,
          membership: seen.membership,
          papers: [
            {
              paper: linked,
              by: "link",
              shown: "linked paper as shown",
              snapshot: null,
              now: "in",
              ticked: true,
              always: false,
              kind: null,
              duplicateOf: null,
              pdfs: 0,
            },
            {
              paper: UNKNOWN,
              by: null,
              shown: "unlinked paper as shown",
              snapshot: null,
              now: "new",
              ticked: false,
              always: false,
              kind: null,
              duplicateOf: null,
              pdfs: 0,
            },
          ],
        };
      };
      stage.acts.add = async (proposal) => {
        submitted.push(proposal);
        return { kind: submitted.length === 1 ? "changed" : "saved" };
      };
      const page = await openView(stage.desk, {
        collections: () => [],
        selected: () => [linked, UNKNOWN],
      });
      const box = (paper: string) => page.ticks(page.proposed(paper))[0];
      page.press(page.act("add-papers"));
      page.press(
        await until(() => page.acts("source-selected")[0], "the source"),
      );
      await until(() => page.listed.includes(linked), "the proposal");
      assert.isTrue(box(linked).checked);
      assert.isTrue(page.usable(box(linked)));
      assert.isFalse(page.usable(box(UNKNOWN)));
      page.tryBoth(box(UNKNOWN));
      assert.isFalse(box(UNKNOWN).checked);

      const ticked = change === "leave ticked";
      const originalBox = box(linked);
      if (!ticked) page.press(originalBox);
      await page.drawn();
      if (!ticked) assert.isFalse(originalBox.isConnected);
      assert.equal(box(linked).checked, ticked);
      const submittedBox = box(linked);
      page.press(page.act("accept"));
      await until(
        () =>
          draws === 2 &&
          !submittedBox.isConnected &&
          page.listed.includes(linked) &&
          page.usable(box(linked)),
        "the new proposal after the stale Add",
      );
      assert.equal(box(linked).checked, ticked);
      assert.isFalse(box(UNKNOWN).checked);
      assert.isFalse(page.usable(box(UNKNOWN)));
      page.press(page.act("accept"));
      await until(() => page.answers().includes("saved"), "the second Add");
      const expected = [
        { paper: linked, ticked, own: undefined },
        { paper: UNKNOWN, ticked: false, own: undefined },
      ];
      assert.deepEqual(
        submitted.map(({ papers }) =>
          papers.map(({ paper, ticked, own }) => ({ paper, ticked, own })),
        ),
        [expected, expected],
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
        const page = await openView(preparedSheet(f).desk, {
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
          explicitMembers(papers),
          [A, B, C].map((path) => ({
            paper: path,
            always: false,
          })),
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
