import { assert } from "chai";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  closeMenu,
  collection,
  collectionId,
  collectionPath,
  command,
  entry,
  grid,
  hasPaper,
  menu,
  paperRow,
  search,
  tick,
  tickOf,
  pressAdd,
} from "./paperChooseFixture";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import { acts, logText } from "./paperDataFixtures";
import { gate, within } from "./paperServiceFixtures";
import { staged, until } from "./paperViewFixture";

const fx = chooseFixtures();

describe("C2 Choose papers with a competing change", function () {
  this.timeout(25_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("keeps the opening membership through repeated link projections and explains a competing unlink", async function () {
    const id = Zotero.Libraries.userLibraryID;
    const starting = await fx.live.collection("Original link", id);
    const left = await fx.live.collection("First local link", id);
    const right = await fx.live.collection("Second local link", id);
    const original = await fx.live.withPdf(
      "journalArticle",
      "Paper at original link",
    );
    const a = await fx.live.withPdf("journalArticle", "First local paper");
    const b = await fx.live.withPdf("journalArticle", "Second local paper");
    const choice = await fx.live.withPdf(
      "journalArticle",
      "Independent local choice",
    );
    await fx.addTo(original, starting);
    await fx.addTo(a, left);
    await fx.addTo(b, right);
    const f = await fx.setup({ collections: [collectionPath(starting)] });
    const initial = await f.current();
    const stage = staged(f.desk);
    const asked: { membership: string; links?: string[] }[] = [];
    let stale = -1;
    stage.acts.propose = async (seen, source) => {
      const request = asked.length;
      asked.push({
        membership: seen.membership,
        links: source.collections?.slice(),
      });
      const proposal = await f.desk.propose(seen, source);
      if (proposal === "changed" && stale === -1) stale = request;
      return proposal;
    };
    const { page, answer } = await f.choose({ desk: stage.desk });
    const waitLink = (wanted: Zotero.Collection, on: boolean) =>
      until(
        () =>
          asked.some(
            ({ links }) =>
              links && links.includes(collectionPath(wanted)) === on,
          ),
        "link reprojection",
      );
    await until(
      () => page.all(`[data-collection="${collectionId(left)}"]`)[0],
      "tree loaded",
    );
    tick(page, collection(page, left));
    await waitLink(left, true);
    tick(page, collection(page, right));
    await waitLink(right, true);
    page.type(search(page), "Independent local choice");
    await until(() => hasPaper(page, pathOf(choice)), "individual row");
    tick(page, paperRow(page, pathOf(choice)));
    await until(
      () => tickOf(paperRow(page, pathOf(choice))) === "true",
      "independent tick",
    );

    const other = f.makeDesk();
    await other.settled();
    assert.deepEqual(
      await other.setAsks(other.shown().open!, { collections: [] }),
      { kind: "saved" },
    );
    const savedElsewhere = await logText(f.env);
    const beforeLast = asked.length;
    tick(page, collection(page, left));
    await until(
      () =>
        asked
          .slice(beforeLast)
          .find(({ links }) => links && !links.includes(collectionPath(left))),
      "proposes the last local unlink",
    );
    await until(() => stale >= 0, "the first stale response");
    const distinct = new Set(
      asked.slice(0, stale + 1).map(({ membership }) => membership),
    );
    assert.deepEqual([...distinct], [initial.membership]);
    const notice = await until(
      () =>
        page.readOut().find((line) => /changed|已更改|变化|变更/i.test(line)),
      "the competing edit is announced",
    );
    assert.match(notice, /collection|link|Original link|分类|链接/i);
    assert.equal(
      tickOf(collection(page, right)),
      "true",
      "keeps the other local link",
    );
    assert.equal(
      tickOf(paperRow(page, pathOf(choice))),
      "true",
      "keeps the individual choice",
    );
    assert.equal(await logText(f.env), savedElsewhere);
    assert.isEmpty((await f.members()).papers);
    const refreshed = (await f.current()).membership;
    await until(
      () =>
        asked
          .slice(stale + 1)
          .some(
            ({ membership, links }) =>
              membership === refreshed &&
              links?.includes(collectionPath(right)) &&
              !links.includes(collectionPath(starting)),
          ),
      "fresh proposal applies local edits and keeps the remote unlink",
    );
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    assert.deepEqual((await f.current()).collections, [collectionPath(right)]);
    assert.sameMembers(
      (await f.members()).papers.map(({ paper }) => paper),
      [pathOf(b), pathOf(choice)],
    );
  });

  it("renews affected rows when the Zotero library changes and requires a fresh Add", async function () {
    const root = await fx.live.collection(
      "Choose changing root",
      Zotero.Libraries.userLibraryID,
    );
    const keep = await fx.live.withPdf("journalArticle", "C2 stays ticked");
    const drop = await fx.live.withPdf(
      "journalArticle",
      "C2 removed while adding",
    );
    const K = await fx.addTo(keep, root);
    const D = await fx.addTo(drop, root);
    const f = await fx.setup();
    const stage = staged(f.desk);
    const trapped = gate();
    const before = await logText(f.env);
    stage.acts.add = async (proposal) => {
      await trapped.hold();
      return f.desk.add(proposal);
    };
    const { page, answer } = await f.choose({ desk: stage.desk });
    await until(() => hasPaper(page, K) && hasPaper(page, D), "initial rows");
    tick(page, paperRow(page, K));
    tick(page, paperRow(page, D));
    await pressAdd(page);
    try {
      await trapped.entered();
      drop.deleted = true;
      await drop.saveTx();
      keep.setType(Number(Zotero.ItemTypes.getID("conferencePaper")));
      keep.setField("title", "C2 stays ticked, corrected title");
      await keep.saveTx();
    } finally {
      trapped.release();
    }
    await until(
      () =>
        !hasPaper(page, D) &&
        page.words(paperRow(page, K)).includes("corrected title") &&
        page
          .readOut()
          .some((line) => /changed|gone|removed|变化|变更|删除/i.test(line)),
      "the changed library and the reason are shown",
    );
    assert.equal(await logText(f.env), before);
    assert.equal(tickOf(paperRow(page, K)), "true");
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    assert.deepEqual(
      (await f.members()).papers.map(({ paper }) => paper),
      [K],
    );
  });

  for (const fails of [false, true])
    it(`settles an Add in progress when the window is closed (${fails ? "disk full" : "saved"})`, async function () {
      const paper = await fx.live.withPdf("journalArticle", "C2 pending");
      const P = pathOf(paper);
      const f = await fx.setup();
      const before = await logText(f.env);
      const start = (await acts(f.env)).length;
      const entered = gate();
      let writes = 0;
      const stage = staged(f.desk);
      stage.acts.add = async (proposal) => {
        writes++;
        return f.desk.add(proposal);
      };
      f.env.onStep = async (step) => {
        if (step !== "before-log") return;
        await entered.hold();
        if (fails)
          throw new DOMException("Injected C2 failure", "QuotaExceededError");
      };
      const { page, answer } = await f.choose({ desk: stage.desk });
      await until(() => hasPaper(page, P), "the new paper");
      tick(page, paperRow(page, P));
      const rule = await menu(page, "rule");
      await command(entry(rule, /^(?:report|报告)$/i));
      await closeMenu(page, rule);
      const data = await menu(page, "data");
      await command(entry(data, /pulse duration|脉冲宽度|脉冲时长/i));
      await closeMenu(page, data);
      await pressAdd(page);
      try {
        await entered.entered();
        assert.isFalse(
          page.usable(page.act("add")),
          "a second Add is unavailable",
        );
        page.win.close();
      } finally {
        entered.release();
        await within(answer, "the pending Add settles");
        delete f.env.onStep;
      }
      const value = await answer;
      assert.equal(value?.kind, fails ? "failed" : "saved");
      assert.equal(writes, 1);
      await f.desk.reopen();
      const current = await f.current();
      assert.deepEqual(current.reads, {
        ...DEFAULT_RULE,
        kinds: [...DEFAULT_RULE.kinds, ...(fails ? [] : ["report"])],
      });
      assert.equal(current.extract.includes("pulse-duration"), !fails);
      assert.deepEqual(
        (await f.members()).papers.map(({ paper }) => paper),
        fails ? [] : [P],
      );
      if (fails) assert.equal(await logText(f.env), before);
      else assert.lengthOf((await acts(f.env)).slice(start), 1);
    });

  it("leaves Cancel usable while loading or when the directory cannot be read", async function () {
    const f = await fx.setup();
    const loading = gate();
    const before = await logText(f.env);
    try {
      const { page, answer } = await f.choose({
        sources: {
          ...f.sources,
          async tree() {
            await loading.hold();
            throw new Error("Injected library lookup failure");
          },
        },
      });
      assert.match(page.words(), /Loading|加载/i);
      assert.exists(page.one('progress, [role="progressbar"]'));
      assert.exists(grid(page));
      assert.isTrue(page.usable(page.act("cancel")));
      loading.release();
      await until(
        () =>
          page
            .readOut()
            .find((line) => /could not|unavailable|无法|不可用/i.test(line)),
        "directory read failure",
      );
      page.press(page.act("cancel"));
      assert.isNull(await answer);
      assert.equal(await logText(f.env), before);
    } finally {
      loading.release();
    }
  });

  for (const untick of [true, false])
    it(`can ${untick ? "untick" : "leave ticked"} a linked paper whose lookup failed without ticking an unknown address`, async function () {
      const root = await fx.live.collection(
        "Unknown linked source",
        Zotero.Libraries.userLibraryID,
      );
      const linked = await fx.live.withPdf(
        "journalArticle",
        "Previously linked paper",
      );
      const unknown = await fx.live.withPdf(
        "journalArticle",
        "New paper with failed lookup",
      );
      const newcomer = await fx.live.withPdf(
        "journalArticle",
        "A separate paper to add",
      );
      const P = await fx.addTo(linked, root);
      const N = pathOf(unknown);
      const A = pathOf(newcomer);
      const f = await fx.setup({ collections: [collectionPath(root)] });
      const desk = f.makeDesk((parts) => ({
        ...parts,
        library: {
          ...parts.library,
          async paper(path) {
            if (path === P || path === N)
              throw new Error("Injected metadata lookup failure");
            return parts.library.paper(path);
          },
        },
      }));
      const { page, answer } = await f.choose({ desk });
      await until(
        () => hasPaper(page, P) && hasPaper(page, N),
        "both entries are shown",
      );
      assert.equal(tickOf(paperRow(page, P)), "true");
      assert.equal(tickOf(paperRow(page, N)), "false");
      const check = page.one(
        'input[type="checkbox"], [role="checkbox"], checkbox',
        paperRow(page, N),
      );
      assert.isFalse(
        page.usable(check),
        "the unavailable new paper cannot be added",
      );
      if (untick) {
        tick(page, paperRow(page, P));
        await until(
          () => tickOf(paperRow(page, P)) === "false",
          "linked paper unticked",
        );
      } else {
        page.type(search(page), "New paper");
        await until(() => !hasPaper(page, P), "linked paper filtered out");
        page.type(search(page), "");
        await until(() => hasPaper(page, P), "linked paper restored to grid");
        assert.equal(tickOf(paperRow(page, P)), "true");
      }
      await until(() => hasPaper(page, A), "a new available paper to add");
      tick(page, paperRow(page, A));
      await pressAdd(page);
      assert.deepEqual(await answer, { kind: "saved" });
      assert.deepEqual((await f.members()).out.papers, untick ? [P] : []);
      assert.sameMembers(
        (await f.members()).papers.map(({ paper }) => paper),
        untick ? [A] : [P, A],
      );
    });
});
