import { assert } from "chai";
import { chartOf } from "../src/modules/paperData/chartModel";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import type {
  OperatingPoint,
  PaperStore,
} from "../src/modules/paperData/contract";
import type {
  DatasetsAnswer,
  GuideAnswer,
  PaperLibrary,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroDesk } from "../src/modules/paperData/zoteroDesk";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import {
  DATASET,
  acts,
  file,
  logText,
  point,
  savePoint,
  addressLook,
  requireProposal,
} from "./paperDataFixtures";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import { laser } from "./paperC1Fixtures";
import {
  draftAt,
  gate,
  latch,
  tool,
  unavailable,
  within,
} from "./paperServiceFixtures";
import { gone, here, unknown } from "./paperC1bFixtures";

const live = liveFixtures();
const title = "C1b private title";
const words = "C1b private sentence";
const number = "791.25";

function deskFor(store: PaperStore, library: PaperLibrary) {
  // Test lifetime is managed by the wire fixture. The desk uses its real store and adapters.
  return createDataDesk({
    part: {
      state: () => ({
        state: "running",
        store,
        notices: store.notices,
        service: { state: "off" },
      }),
      async apply() {},
      async close() {
        return "closed";
      },
      async reopen() {},
      watch: () => () => {},
    },
    library,
    text: zoteroText(),
    ...zoteroDesk(),
  });
}

async function viewOf(desk: ReturnType<typeof deskFor>, dataset: string) {
  desk.openDataset(null);
  desk.openDataset(dataset);
  await desk.settled();
  const view = desk.shown().open;
  assert.isNotNull(view);
  return view!;
}

async function released(f: Awaited<ReturnType<typeof live.service>>) {
  const paper = await live.item("journalArticle", title);
  const source = await live.pdf(paper, `Output power ${number} mW. ${words}`);
  const pdf = { key: source.key, md5: source.md5 };
  const dataset = f.dataset;
  await f.store.setMembers(dataset, [
    { of: pathOf(paper), body: { state: "in" } },
  ]);
  const guide = tool<GuideAnswer>(
    await f.send("get_guide", { dataset }),
  ).version;
  const draft = draftAt(guide, paper.key, pdf, number);
  draft.dataset = dataset;
  const read = { dataset, paper: paper.key, pdf: pdf.key, pages: [1] };
  const submitted = tool<TakenAnswer>(await f.send("submit_readings", draft));
  assert.lengthOf(submitted.taken, 1);
  const listed = tool<PapersAnswer>(await f.send("list_papers", { dataset }));
  assert.deepEqual(
    listed.papers.map(({ title }) => title),
    [title],
  );
  assert.include((await f.send("read_paper", read)).body, words);
  return { paper, read, draft };
}

function noPrivate(value: unknown) {
  const text = JSON.stringify(value);
  for (const hidden of [title, words, number]) assert.notInclude(text, hidden);
}

function byHand(point: OperatingPoint): OperatingPoint {
  return {
    ...point,
    values: Object.fromEntries(
      Object.entries(point.values).map(([field, { value }]) => [
        field,
        { value, place: null },
      ]),
    ),
  };
}

async function hiddenFromTools(
  f: Awaited<ReturnType<typeof live.service>>,
  seed: Pick<Awaited<ReturnType<typeof released>>, "read" | "draft">,
) {
  const guide = await f.send("get_guide", { dataset: f.dataset });
  assert.equal(tool<GuideAnswer>(guide).dataset?.id, f.dataset);
  const list = await f.send("list_papers", { dataset: f.dataset });
  assert.deepEqual(tool<PapersAnswer>(list), { leftOut: 0, papers: [] });
  const counts = await f.send("list_papers");
  assert.deepEqual(
    tool<DatasetsAnswer>(counts).datasets.map(({ papers }) => papers),
    [0],
  );
  const absent = unavailable(
    await f.send("read_paper", { ...seed.read, paper: "UNKNOWN1" }),
  );
  const read = await f.send("read_paper", seed.read);
  const submit = await f.send("submit_readings", seed.draft);
  assert.deepEqual(unavailable(read), absent);
  assert.deepEqual(unavailable(submit), absent);
  noPrivate([
    guide.body,
    list.body,
    counts.body,
    read.body,
    submit.body,
    f.notes,
  ]);
}

describe("C1b Zotero deletion and unknown answers", function () {
  this.timeout(15_000);

  afterEach(live.cleanup);

  for (const takeOut of ["before the merge", "as a merged paper"] as const) {
    it(`lists a paper taken out ${takeOut} once and requires a tick to add it back`, async function () {
      const library = zoteroPapers();
      const f = await live.service(library);
      const survivor = await live.item("journalArticle", "Excluded survivor");
      const loser = await live.item("journalArticle", "Excluded predecessor");
      const to = pathOf(survivor);
      const from = pathOf(loser);
      const bothOut = takeOut === "before the merge";
      await f.store.setMembers(f.dataset, [
        { of: to, body: { state: "out" } },
        { of: from, body: { state: bothOut ? "out" : "in" } },
      ]);
      const desk = deskFor(f.store, library);
      await Zotero.Items.merge(survivor, [loser]);
      if (!bothOut) {
        const included = await viewOf(desk, f.dataset);
        assert.deepEqual(
          included.papers.map(({ paper }) => paper),
          [to],
        );
        assert.isEmpty(
          included.out.papers,
          "an in address keeps the merged paper in",
        );
        loser.deleted = false;
        await loser.saveTx();
        const mixed = await viewOf(desk, f.dataset);
        assert.deepEqual(
          mixed.papers.map(({ paper }) => paper),
          [from],
        );
        assert.deepEqual(
          mixed.out.papers.map(({ paper }) => paper),
          [to],
        );
        await Zotero.Items.merge(survivor, [loser]);
        const mergedAgain = await viewOf(desk, f.dataset);
        assert.equal((await desk.takeOut(mergedAgain, to)).kind, "saved");
      }
      const excluded = await viewOf(desk, f.dataset);
      assert.isEmpty(excluded.papers);
      const proposal = requireProposal(
        await desk.propose(excluded, { papers: [to] }),
      );
      assert.isNotNull(proposal);
      assert.lengthOf(proposal!.papers, 1);
      assert.deepInclude(proposal!.papers[0], {
        paper: to,
        now: "out",
        ticked: false,
      });
      assert.deepEqual(
        excluded.out.papers.map(({ paper }) => paper),
        [to],
      );
      assert.equal((await desk.add(proposal!)).kind, "saved");
      assert.isEmpty(
        (await viewOf(desk, f.dataset)).papers,
        "unticked Add grants no membership",
      );

      survivor.deleted = true;
      await survivor.saveTx();
      const hidden = await viewOf(desk, f.dataset);
      assert.isEmpty(hidden.papers);
      assert.isEmpty(hidden.out.papers);
      const hiddenProposal = requireProposal(
        await desk.propose(hidden, { papers: [to, from] }),
      );
      assert.isNotNull(hiddenProposal);
      assert.isEmpty(hiddenProposal!.papers);
      survivor.deleted = false;
      await survivor.saveTx();

      loser.deleted = false;
      await loser.saveTx();
      const undone = await viewOf(desk, f.dataset);
      assert.isEmpty(undone.papers);
      assert.sameMembers(
        undone.out.papers.map(({ paper }) => paper),
        [from, to],
      );

      await Zotero.Items.merge(survivor, [loser]);
      const fresh = requireProposal(
        await desk.propose(await viewOf(desk, f.dataset), {
          papers: [to],
        }),
      );
      assert.isNotNull(fresh);
      assert.deepInclude(fresh!.papers[0], {
        paper: to,
        now: "out",
        ticked: false,
      });
      fresh!.papers[0].ticked = true;
      assert.equal((await desk.add(fresh!)).kind, "saved");
      const added = await viewOf(desk, f.dataset);
      assert.deepEqual(
        added.papers.map(({ paper }) => paper),
        [to],
      );
      assert.isEmpty(added.out.papers);
    });
  }

  it("takes out and puts back every equal result in one act per merged dataset operation", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const survivor = await live.item("journalArticle", "Equal result survivor");
    const loser = await live.item("journalArticle", "Equal result predecessor");
    const addresses = [pathOf(survivor), pathOf(loser)];
    const objects: string[] = [];
    for (const of of addresses) {
      await f.store.setMembers(f.dataset, [{ of, body: { state: "in" } }]);
      const [row] = (await savePoint(f.store, undefined, of)).rows;
      objects.push(row.object);
    }
    const desk = deskFor(f.store, library);
    await Zotero.Items.merge(survivor, [loser]);
    const included = await viewOf(desk, f.dataset);
    assert.lengthOf(included.rows, 1);
    assert.isEmpty(included.out.points);
    const before = (await acts(f.env)).length;
    assert.equal(
      (await desk.takeOut(included, included.rows[0].row.object)).kind,
      "saved",
    );
    const excluded = await viewOf(desk, f.dataset);
    assert.isEmpty(excluded.rows, "the hidden equal result stays out too");
    assert.lengthOf(excluded.out.points, 1);
    assert.include(objects, excluded.out.points[0].object);
    const outActs = (await acts(f.env)).slice(before);
    assert.lengthOf(outActs, 1);
    assert.sameDeepMembers(
      outActs[0].entries.map(({ kind, object, body }) => ({
        kind,
        object,
        body,
      })),
      objects.map((object) => ({
        kind: "member",
        object: `${f.dataset} ${object}`,
        body: { state: "out" },
      })),
    );

    loser.deleted = false;
    await loser.saveTx();
    const undone = await viewOf(desk, f.dataset);
    assert.isEmpty(undone.rows);
    assert.sameMembers(
      undone.out.points.map(({ object }) => object),
      objects,
    );
    assert.sameMembers(
      undone.out.points.map(({ paper }) => paper),
      addresses,
    );

    await Zotero.Items.merge(survivor, [loser]);
    const mergedOut = await viewOf(desk, f.dataset);
    assert.lengthOf(mergedOut.out.points, 1);
    assert.equal(
      (await desk.putBack(mergedOut, mergedOut.out.points[0].object)).kind,
      "saved",
    );
    const back = await viewOf(desk, f.dataset);
    assert.lengthOf(back.rows, 1);
    assert.isEmpty(back.out.points);
    assert.lengthOf(await acts(f.env), before + 2, "Put back is also one act");

    loser.deleted = false;
    await loser.saveTx();
    const separately = await viewOf(desk, f.dataset);
    assert.sameMembers(
      separately.rows.map(({ row }) => row.object),
      objects,
    );
    assert.isEmpty(separately.out.points);
  });

  for (const scenario of [
    "one address",
    "equal results",
    "all checked",
    "different unchecked results",
    "a waiting reading",
  ] as const) {
    it(`projects To look at after a merge with ${scenario}`, async function () {
      const library = zoteroPapers();
      const f = await live.service(library);
      const survivor = await live.item(
        "journalArticle",
        "Merge notice survivor",
      );
      const seed = scenario === "all checked" ? null : await released(f);
      const loser =
        seed?.paper ??
        (await live.item("journalArticle", "Merge notice predecessor"));
      const to = pathOf(survivor);
      const from = pathOf(loser);
      await f.store.setMembers(f.dataset, [{ of: to, body: { state: "in" } }]);
      if (!seed) {
        await f.store.setMembers(f.dataset, [
          { of: from, body: { state: "in" } },
        ]);
        await savePoint(
          f.store,
          point("87", "Other checked point", undefined, null),
          from,
        );
      }
      if (scenario === "a waiting reading") {
        const draft = structuredClone(seed!.draft);
        draft.run = "waiting independently of the merge";
        draft.points[0].name = "Later experiment";
        assert.isTrue(
          tool<TakenAnswer>(await f.send("submit_readings", draft)).waits,
        );
      }
      if (scenario === "equal results") {
        const original = (await f.store.paper(from)).rows[0].point;
        await savePoint(f.store, byHand(original), to);
      } else if (
        scenario === "all checked" ||
        scenario === "different unchecked results"
      ) {
        await savePoint(f.store, undefined, to);
      }
      const desk = deskFor(f.store, library);
      const prior = await viewOf(desk, f.dataset);
      assert.lengthOf(prior.toLookAt, scenario === "a waiting reading" ? 1 : 0);
      const before = await logText(f.env);
      await Zotero.Items.merge(survivor, [loser]);
      const view = await viewOf(desk, f.dataset);
      const hasNotice = scenario === "different unchecked results";
      const waits = scenario === "a waiting reading";
      assert.lengthOf(
        view.rows,
        hasNotice || scenario === "all checked" ? 2 : 1,
      );
      assert.deepEqual(
        view.papers.map(({ paper }) => paper),
        [to],
      );
      assert.deepEqual(
        view.toLookAt.map(({ paper }) => paper),
        hasNotice || waits ? [to] : [],
      );
      if (hasNotice || waits) {
        assert.equal(Boolean(view.toLookAt[0].merged), hasNotice);
        assert.lengthOf(view.toLookAt[0].waiting, waits ? 1 : 0);
      }
      assert.equal(await logText(f.env), before);
    });
  }

  it("keeps the card of the included equal result open and checked after Check", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const survivor = await live.item("journalArticle", "Card survivor");
    const to = pathOf(survivor);
    // The earlier whole-paper representative remains preferred even when
    // checking the newer included row gives both the same rank.
    const [preferred] = (
      await savePoint(f.store, byHand(laser(number, "CW")), to)
    ).rows;
    const { paper: loser } = await released(f);
    const [unchecked] = (await f.store.paper(pathOf(loser))).rows;
    await f.store.setMembers(f.dataset, [{ of: to, body: { state: "in" } }]);
    await f.store.setMembers(f.dataset, [
      { of: preferred.object, body: { state: "out" } },
    ]);
    await Zotero.Items.merge(survivor, [loser]);
    const desk = deskFor(f.store, library);
    const view = await viewOf(desk, f.dataset);
    assert.deepEqual(
      view.rows.map(({ row }) => row.object),
      [unchecked.object],
    );
    const [{ row }] = view.rows;
    desk.openCard({ paper: row.paper, object: row.object });
    await desk.settled();
    const card = desk.shown().card!;
    assert.deepInclude(card, {
      object: unchecked.object,
      gone: false,
      rowState: "not-checked",
    });
    assert.equal((await desk.check(card)).kind, "saved");
    await desk.settled();
    assert.deepInclude(desk.shown().card, {
      object: unchecked.object,
      gone: false,
      rowState: "checked",
    });
  });

  it("releases no member data when an address answer omits its entry", async function () {
    const base = zoteroPapers();
    let omit = false;
    const f = await live.service({
      ...base,
      look: (paths, collections, only) =>
        omit ? addressLook(new Map()) : base.look(paths, collections, only),
    });
    const seed = await released(f);
    const before = await logText(f.env);
    omit = true;
    await hiddenFromTools(f, seed);
    assert.equal(await logText(f.env), before);
  });

  it("keeps the last merged desk projection and denies AI access when the next address look fails", async function () {
    const base = zoteroPapers();
    let failedLooks = 0;
    let fail = false;
    const library: PaperLibrary = {
      ...base,
      look(paths, collections, only) {
        if (!fail) return base.look(paths, collections, only);
        failedLooks++;
        // Simulate the adapter's answer to a failed question. Metadata and attachment
        // checks still work, so they cannot mask a missing address check in the service.
        return addressLook(new Map(paths.map((paper) => [paper, unknown])));
      },
    };
    const f = await live.service(library);
    const { paper: loser, draft: earlier } = await released(f);
    const survivor = await live.item("journalArticle", "C1b retained survivor");
    const to = pathOf(survivor);
    await f.store.setMembers(f.dataset, [{ of: to, body: { state: "in" } }]);
    await savePoint(f.store, undefined, to);
    const desk = deskFor(f.store, library);
    const separate = await viewOf(desk, f.dataset);
    assert.sameMembers(
      separate.papers.map(({ paper }) => paper),
      [pathOf(loser), to],
    );
    assert.lengthOf(separate.rows, 2);
    await Zotero.Items.merge(survivor, [loser]);
    const shown = await viewOf(desk, f.dataset);
    assert.deepEqual(
      shown.papers.map(({ paper }) => paper),
      [to],
    );
    assert.sameMembers(
      shown.rows.map(({ row }) => row.object),
      separate.rows.map(({ row }) => row.object),
    );
    assert.isTrue(
      shown.toLookAt.some(({ paper, merged }) => paper === to && merged),
    );
    const listing = tool<PapersAnswer>(
      await f.send("list_papers", { dataset: f.dataset }),
    );
    assert.deepEqual(
      listing.papers.map(({ paper }) => paper),
      [survivor.key],
    );
    const [pdf] = listing.papers[0].pdfs;
    const read = {
      dataset: f.dataset,
      paper: survivor.key,
      pdf: pdf.key,
      pages: [1],
    };
    assert.include((await f.send("read_paper", read)).body, words);

    fail = true;
    // Refresh the same open dataset through its store observer.
    await f.store.saveDataset(f.dataset, {
      ...shown.body,
      name: "Refresh after the merge",
    });
    await desk.settled();
    assert.isAbove(failedLooks, 0, "the desk received the failed look");
    const retained = desk.shown().open!;
    assert.deepEqual(
      retained.papers.map(({ paper }) => paper),
      [to],
    );
    assert.deepEqual(retained.rows, shown.rows);
    assert.isTrue(
      retained.toLookAt.some(({ paper, merged }) => paper === to && merged),
    );

    const draft = draftAt(
      earlier.guide,
      survivor.key,
      { key: pdf.key, md5: pdf.md5 },
      number,
    );
    draft.dataset = f.dataset;
    const before = await logText(f.env);
    await hiddenFromTools(f, { read, draft });
    assert.equal(await logText(f.env), before);
  });

  it("trashes and restores a paper across desk, chart, counts and all four tools without writing", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const seed = await released(f);
    const path = pathOf(seed.paper);
    const desk = deskFor(f.store, library);
    const before = await viewOf(desk, f.dataset);
    assert.lengthOf(before.rows, 1);
    const waiting = {
      ...seed.draft,
      run: "waiting before trash",
      points: structuredClone(seed.draft.points),
    };
    waiting.points[0].name = "Waiting experiment";
    assert.isTrue(
      tool<TakenAnswer>(await f.send("submit_readings", waiting)).waits,
    );
    const shown = await viewOf(desk, f.dataset);
    assert.lengthOf(shown.toLookAt, 1);
    const bytes = await IOUtils.read(file(f.env, "log"));
    seed.paper.deleted = true;
    await seed.paper.saveTx();
    assert.deepEqual(library.look([path], []).places.get(path), gone);
    const hidden = await viewOf(desk, f.dataset);
    assert.isEmpty(hidden.rows);
    assert.isEmpty(hidden.papers);
    assert.isEmpty(hidden.toLookAt);
    assert.isEmpty(hidden.runs);
    assert.isEmpty(
      chartOf(
        hidden.rows.map(({ row }) => row),
        DATASET.chart,
        await f.store.fields(),
        hidden.papers,
      ).marks,
    );
    noPrivate(hidden);
    await hiddenFromTools(f, seed);
    assert.deepEqual(await IOUtils.read(file(f.env, "log")), bytes);
    seed.paper.deleted = false;
    await seed.paper.saveTx();
    assert.deepEqual(library.look([path], []).places.get(path), here);
    const restored = await viewOf(desk, f.dataset);
    assert.deepEqual(restored.rows, shown.rows);
    assert.deepEqual(restored.papers, shown.papers);
    assert.deepEqual(
      restored.toLookAt.map(({ paper }) => paper),
      [path],
    );
    assert.include((await f.send("read_paper", seed.read)).body, words);
    assert.deepEqual(await IOUtils.read(file(f.env, "log")), bytes);
  });

  it("omits a gone item from Add and cannot add an item ticked before it was trashed", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const item = await live.item("journalArticle", title);
    const path = pathOf(item);
    const desk = deskFor(f.store, library);
    const seen = await viewOf(desk, f.dataset);
    const proposal = requireProposal(
      await desk.propose(seen, { papers: [path] }),
    );
    assert.deepInclude(proposal!.papers[0], { paper: path, ticked: true });
    const before = await logText(f.env);
    item.deleted = true;
    await item.saveTx();
    const after = requireProposal(
      await desk.propose(await viewOf(desk, f.dataset), {
        papers: [path],
      }),
    );
    assert.isNotNull(after);
    assert.isEmpty(after!.papers);
    assert.equal((await desk.add(proposal!)).kind, "changed");
    assert.isEmpty(await f.store.papersOf(f.dataset));
    assert.equal(await logText(f.env), before);
  });

  it("erases a paper from a loaded library without transferring data to its DOI twin", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const twin = await live.item(
      "journalArticle",
      "DOI twin",
      "10.9999/c1b-deleted",
    );
    const erased = new Zotero.Item("journalArticle");
    erased.setField("title", title);
    erased.setField("DOI", "10.9999/c1b-deleted");
    await erased.saveTx();
    const id = erased.id;
    const uri = Zotero.URI.getItemURI(erased);
    try {
      const paths = [pathOf(erased), pathOf(twin)];
      await f.store.setMembers(
        f.dataset,
        paths.map((of) => ({ of, body: { state: "in" } })),
      );
      await savePoint(
        f.store,
        point(number, "Erased result", undefined, null),
        paths[0],
      );
      const before = await logText(f.env);
      erased.deleted = true;
      await erased.saveTx();
      await erased.eraseTx();
      assert.isFalse(Zotero.Items.get(id));
      assert.notInclude(twin.getRelationsByPredicate("dc:replaces"), uri);
      assert.deepEqual(library.look(paths, []).places.get(paths[0]), gone);
      const desk = await viewOf(deskFor(f.store, library), f.dataset);
      assert.deepEqual(
        desk.papers.map(({ paper }) => paper),
        [paths[1]],
      );
      assert.isEmpty(desk.rows);
      const list = tool<PapersAnswer>(
        await f.send("list_papers", { dataset: f.dataset }),
      );
      assert.deepEqual(
        list.papers.map(({ paper }) => paper),
        [twin.key],
      );
      assert.isEmpty(list.papers[0].results);
      assert.notEqual(list.papers[0].state, "duplicate");
      noPrivate([desk, list]);
      assert.equal(await logText(f.env), before);
    } finally {
      if (Zotero.Items.get(id)) await erased.eraseTx();
    }
  });

  for (const failure of ["library not loaded", "lookup fails"] as const) {
    it(`returns unknown for a missing key when the Zotero ${failure}`, async function () {
      const papers = zoteroPapers();
      const group = await live.group();
      const item = await live.item(
        "journalArticle",
        "Loaded group control",
        undefined,
        group.libraryID,
      );
      const path = pathOf(item);
      const missing = path.slice(0, -item.key.length) + "NOTHERE1";
      const library = Zotero.Libraries.get(group.libraryID);
      assert.isOk(library);
      if (!library) throw new Error("Fixture group library missing");
      assert.deepEqual(
        papers.look([path, missing], []).places.get(missing),
        gone,
      );
      // A controlled response at Zotero's library-load boundary. The real group
      // and its cache stay loaded so other tests can use Zotero normally.
      const own = Object.getOwnPropertyDescriptor(library, "getDataLoaded");
      const loaded = library.getDataLoaded.bind(library);
      Object.defineProperty(library, "getDataLoaded", {
        configurable: true,
        value: (type: Parameters<typeof loaded>[0]) => {
          if (type !== "item") return loaded(type);
          if (failure === "lookup fails") throw new Error(title);
          return false;
        },
      });
      try {
        assert.deepEqual(
          papers.look([missing], []).places.get(missing),
          unknown,
        );
      } finally {
        if (own) Object.defineProperty(library, "getDataLoaded", own);
        else Reflect.deleteProperty(library, "getDataLoaded");
      }
    });

    it(`keeps the desk rows and closes AI access when ${failure}`, async function () {
      const base = zoteroPapers();
      let available = true;
      // Inject only the missing or failed dependency answer. Item, PDF, desk, store
      // and HTTP are real. A test does not unload the profile's personal library.
      const library: PaperLibrary = {
        ...base,
        look(paths, collections, only) {
          if (available) return base.look(paths, collections, only);
          if (failure === "lookup fails") throw new Error(title);
          return addressLook(new Map(paths.map((paper) => [paper, unknown])));
        },
        async paper(path) {
          if (available) return base.paper(path);
          if (failure === "lookup fails") throw new Error(title);
          return null;
        },
        still: (path, keys, rule) => available && base.still(path, keys, rule),
      };
      const f = await live.service(library);
      const seed = await released(f);
      const desk = deskFor(f.store, library);
      const visible = await viewOf(desk, f.dataset);
      assert.lengthOf(visible.rows, 1);
      const before = await logText(f.env);
      available = false;
      const obscured = await viewOf(desk, f.dataset);
      assert.deepEqual(obscured.rows, visible.rows);
      assert.equal(obscured.papers[0].library, "unknown");
      if (failure === "library not loaded") {
        await hiddenFromTools(f, seed);
      } else {
        // D24 allows an internal error for a thrown dependency. No payload may escape.
        const results = await Promise.all([
          f.send("list_papers", { dataset: f.dataset }),
          f.send("read_paper", seed.read),
          f.send("submit_readings", seed.draft),
        ]);
        for (const result of results) {
          const answer = JSON.parse(result.body);
          if (answer.error) assert.equal(answer.error.code, -32603);
          else if (answer.result?.isError) unavailable(result);
          else
            assert.deepEqual(tool<PapersAnswer>(result), {
              leftOut: 0,
              papers: [],
            });
        }
        noPrivate([results.map(({ body }) => body), f.notes]);
      }
      assert.equal(await logText(f.env), before);
    });
  }

  it("refuses a read trashed between the first and last look", async function () {
    const library = zoteroPapers();
    const text = zoteroText();
    const pause = gate();
    let stopping = false;
    const f = await live.service(library, {
      ...text,
      async read(path, key) {
        const result = await text.read(path, key);
        if (stopping) await pause.hold();
        return result;
      },
    });
    const seed = await released(f);
    const absent = unavailable(
      await f.send("read_paper", { ...seed.read, paper: "UNKNOWN1" }),
    );
    const before = await logText(f.env);
    stopping = true;
    const pending = f.send("read_paper", seed.read);
    void pending.catch(() => {});
    try {
      await pause.entered();
      seed.paper.deleted = true;
      await seed.paper.saveTx();
    } finally {
      pause.release();
      assert.deepEqual(unavailable(await pending), absent);
    }
    assert.equal(await logText(f.env), before);
  });

  it("refuses a submission trashed while it waits in the real store queue", async function () {
    const library = zoteroPapers();
    const arrived = latch();
    const pause = gate();
    let watch = false;
    const f = await live.service(library, zoteroText(), (port) => ({
      ...port,
      submit(draft, now) {
        const answer = port.submit(draft, now);
        if (watch) arrived.release();
        return answer;
      },
    }));
    const seed = await released(f);
    const absent = unavailable(
      await f.send("read_paper", { ...seed.read, paper: "UNKNOWN1" }),
    );
    const before = await logText(f.env);
    f.env.onStep = async (step) => {
      if (step !== "before-log") return;
      delete f.env.onStep;
      await pause.hold();
    };
    const unrelated = f.store.saveDataset(null, {
      ...DATASET,
      name: "Queue holder",
    });
    watch = true;
    let pending: ReturnType<typeof f.send> | undefined;
    try {
      await pause.entered();
      pending = f.send("submit_readings", {
        ...seed.draft,
        run: "queued submission",
      });
      void pending.catch(() => {});
      await within(arrived.pending, "submission queued");
      seed.paper.deleted = true;
      await seed.paper.saveTx();
    } finally {
      pause.release();
      await unrelated;
      if (pending) assert.deepEqual(unavailable(await pending), absent);
    }
    const after = await logText(f.env);
    const suffix = after.slice(before.length).trimEnd();
    assert.lengthOf(suffix.split("\n"), 1);
    assert.include(suffix, "Queue holder");
    assert.notInclude(suffix, "queued submission");
  });
});
