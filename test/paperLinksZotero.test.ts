import { assert } from "chai";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import type { PaperStore } from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  PaperLibrary,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroDesk } from "../src/modules/paperData/zoteroDesk";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { liveFixtures, pathOf, specimen } from "./paperC1LiveFixtures";
import {
  acts,
  environment,
  logText,
  requireProposal,
} from "./paperDataFixtures";
import { expectOneAct, linkedDataset } from "./paperLinksFixtures";
import { draftAt, tool, unavailable } from "./paperServiceFixtures";

const live = liveFixtures();
const collectionPath = (collection: Zotero.Collection) =>
  Zotero.URI.getLibraryPath(collection.libraryID) +
  "/collections/" +
  collection.key;

async function fileIn(item: Zotero.Item, collection: Zotero.Collection) {
  item.addToCollection(collection.id);
  await item.saveTx();
}

async function collectionChain() {
  const personal = Zotero.Libraries.userLibraryID;
  const top = await live.collection("D31 top", personal);
  const middle = await live.collection("D31 middle", personal, top);
  const bottom = await live.collection("D31 bottom", personal, middle);
  return [top, middle, bottom] as const;
}

async function setTrashMarks(
  chain: readonly Zotero.Collection[],
  marks: readonly boolean[],
) {
  // Trash cascades downwards. Set each mark separately, from the top down,
  // so a lower collection can be restored while its parent stays in trash.
  for (const [index, collection] of chain.entries()) {
    collection.deleted = marks[index];
    await collection.saveTx();
  }
  assert.deepEqual(
    chain.map(({ deleted }) => deleted),
    marks,
  );
}

function deskFor(store: PaperStore, library: PaperLibrary) {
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

describe("D31 collection answers in Zotero 11", function () {
  this.timeout(15_000);

  afterEach(live.cleanup);

  for (const action of ["save", "check", "remove", "take"] as const) {
    it(`keeps a linked paper only in the desk dataset where the user pressed ${action}`, async function () {
      const library = zoteroPapers();
      const f = await live.service(library);
      const collection = await live.collection(
        "D31 desk acts",
        Zotero.Libraries.userLibraryID,
      );
      const link = collectionPath(collection);
      const item = await live.item("journalArticle", "D31 linked result");
      await fileIn(item, collection);
      const paper = pathOf(item);
      const { key, md5 } = await live.pdf(
        item,
        "Two samples with output power 102 mW and 103 mW.",
      );
      const selected = await linkedDataset(f.store, [link]);
      const other = await linkedDataset(f.store, [link]);

      // Seed the readings through a third dataset so neither linked membership is kept yet.
      await f.store.setMembers(f.dataset, [
        { of: paper, body: { state: "in" } },
      ]);
      const guide = tool<GuideAnswer>(
        await f.send("get_guide", { dataset: f.dataset }),
      );
      const sendReading = async (name: string, number: string) => {
        const draft = draftAt(guide.version, item.key, { key, md5 }, number);
        draft.points[0].name = name;
        return tool<TakenAnswer>(
          await f.send("submit_readings", { ...draft, dataset: f.dataset }),
        );
      };
      const first = await sendReading("First result", "102");
      assert.isFalse(first.waits);
      const waiting =
        action === "take"
          ? await sendReading("Second result", "103")
          : undefined;
      if (waiting) assert.isTrue(waiting.waits);

      const desk = deskFor(f.store, library);
      const otherDesk = deskFor(f.store, library);
      desk.openDataset(selected);
      otherDesk.openDataset(other);
      await Promise.all([desk.settled(), otherDesk.settled()]);
      const members = (dataset: string) =>
        f.store.papersOf(dataset, library.look([], [link]));
      const shownPapers = (view: typeof desk) =>
        view.shown().open?.papers.map(({ paper }) => paper);
      for (const dataset of [selected, other])
        assert.deepInclude((await members(dataset))[0], { paper, by: "link" });
      assert.deepEqual(shownPapers(desk), [paper]);
      assert.deepEqual(shownPapers(otherDesk), [paper]);

      const count = (await acts(f.env)).length;
      if (action === "take") {
        const drawn = desk
          .shown()
          .open!.toLookAt.find((entry) => entry.paper === paper)!;
        assert.isDefined(drawn);
        assert.equal(
          (await desk.take(drawn, waiting!.taken[0].id)).kind,
          "saved",
        );
      } else {
        const [row] = (await f.store.paper(paper)).rows;
        desk.openCard({ paper, object: row.object });
        await desk.settled();
        const card = desk.shown().card!;
        assert.isNotNull(card);
        if (action === "save") desk.typeName(card, "Corrected result");
        assert.equal((await desk[action](desk.shown().card!)).kind, "saved");
      }
      await expectOneAct(f.env, count, selected, [paper], ["result"]);
      assert.deepInclude((await members(selected))[0], { paper, by: "itself" });
      assert.deepInclude((await members(other))[0], { paper, by: "link" });

      item.removeFromCollection(collection.id);
      await item.saveTx();
      assert.deepInclude((await members(selected))[0], { paper, by: "itself" });
      assert.isEmpty(await members(other));
      desk.openDataset(null);
      otherDesk.openDataset(null);
      desk.openDataset(selected);
      otherDesk.openDataset(other);
      await Promise.all([desk.settled(), otherDesk.settled()]);
      assert.deepEqual(shownPapers(desk), [paper]);
      assert.deepEqual(shownPapers(otherDesk), []);
      const { rows } = desk.shown().open!;
      switch (action) {
        case "save":
          assert.deepEqual(
            rows.map(({ row }) => row.point.name),
            ["Corrected result"],
          );
          break;
        case "check":
          assert.equal(rows[0].row.state, "checked");
          break;
        case "remove":
          assert.isEmpty(rows);
          break;
        case "take":
          assert.sameMembers(
            rows.map(({ row }) => row.point.name),
            ["First result", "Second result"],
          );
          break;
      }
    });
  }

  it("follows a new nested paper as its collection moves out of and back into a linked parent", async function () {
    const library = zoteroPapers();
    const look = library.look;
    const f = await live.service(library);
    const personal = Zotero.Libraries.userLibraryID;
    assert.notOk(
      Zotero.Users.getCurrentUserID(),
      "requires the isolated, unsynchronized test profile",
    );
    const parent = await live.collection("D31 parent", personal);
    const outside = await live.collection("D31 outside", personal);
    const child = await live.collection("D31 child", personal, parent);
    const path = collectionPath(parent);
    assert.match(path, /^users\/local\/[^/]+\/collections\//);
    const dataset = await linkedDataset(f.store, [path]);
    const list = async () =>
      tool<PapersAnswer>(await f.send("list_papers", { dataset }));
    assert.isEmpty((await list()).papers);
    const paper = await live.item("journalArticle", "D31 newly filed");
    const pdf = await live.pdf(paper, "D31 real linked PDF output");
    const read = { dataset, paper: paper.key, pdf: pdf.key, pages: [1] };
    await fileIn(paper, child);
    assert.deepEqual(look([], [path]).linked.get(path), [pathOf(paper)]);
    assert.deepEqual(look([], [path], [pathOf(paper)]).linked.get(path), [
      pathOf(paper),
    ]);
    assert.deepEqual(
      (await list()).papers.map(({ title }) => title),
      ["D31 newly filed"],
    );
    assert.include(
      (await f.send("read_paper", read)).body,
      "D31 real linked PDF output",
    );
    const before = await logText(f.env);
    child.parentID = outside.id;
    await child.saveTx();
    assert.deepEqual(look([], [path]).linked.get(path), []);
    assert.deepEqual(look([], [path], [pathOf(paper)]).linked.get(path), []);
    assert.isEmpty((await list()).papers);
    assert.deepEqual(
      unavailable(await f.send("read_paper", read)),
      unavailable(await f.send("read_paper", { ...read, paper: "UNKNOWN1" })),
    );
    child.parentID = parent.id;
    await child.saveTx();
    assert.deepEqual(look([], [path]).linked.get(path), [pathOf(paper)]);
    assert.deepEqual(look([], [path], [pathOf(paper)]).linked.get(path), [
      pathOf(paper),
    ]);
    assert.deepEqual(
      (await list()).papers.map(({ title }) => title),
      ["D31 newly filed"],
    );
    assert.equal(
      await logText(f.env),
      before,
      "reading a page is not a saved reading",
    );
  });

  it("leaves out a paper that left its collection while Zotero still keeps it in the list of its items", async function () {
    const { look } = zoteroPapers();
    const collection = await live.collection(
      "D31 stale list",
      Zotero.Libraries.userLibraryID,
    );
    const link = collectionPath(collection);
    const gone = await live.item("journalArticle", "D31 left");
    const stays = await live.item("journalArticle", "D31 stays");
    await fileIn(gone, collection);
    await fileIn(stays, collection);
    gone.removeFromCollection(collection.id);
    await gone.saveTx();
    // Zotero fills this list again with rows that it read before the paper left
    // (`_loadChildItems`), when a load and the save overlap. That cannot be brought
    // about at will, so the test leaves the list as such an overlap does.
    const kept = (collection as unknown as { _childItems: Set<number> })
      ._childItems;
    kept.add(gone.id);
    try {
      assert.sameMembers(
        collection.getChildItems().map(({ id }) => id),
        [gone.id, stays.id],
      );
      assert.deepEqual(look([], [link]).linked.get(link), [pathOf(stays)]);
      assert.deepEqual(look([], [link], [pathOf(gone)]).linked.get(link), []);
    } finally {
      kept.delete(gone.id);
    }
  });

  it("checks every trash-mark combination for links at each level of a three-collection chain", async function () {
    const look = zoteroPapers().look;
    const chain = await collectionChain();
    const [top, middle, bottom] = chain;
    const item = await live.item("journalArticle", "D31 paper at the bottom");
    await fileIn(item, bottom);
    const paper = pathOf(item);
    const links = chain.map(collectionPath);
    for (let mask = 0; mask < 8; mask++) {
      const marks = chain.map((_, depth) => Boolean(mask & (1 << depth)));
      await setTrashMarks(chain, marks);
      assert.equal(middle.parentID, top.id);
      assert.equal(bottom.parentID, middle.id);
      assert.isFalse(item.deleted);
      assert.deepEqual(bottom.getChildItems(true, true), [item.id]);
      for (const [depth, link] of links.entries()) {
        const expected = marks.slice(depth).some(Boolean) ? [] : [paper];
        const scenario = `trash marks ${marks.join(", ")}, link depth ${depth}`;
        assert.deepEqual(
          look([], [link]).linked.get(link),
          expected,
          `whole look, ${scenario}`,
        );
        assert.deepEqual(
          look([paper], [link], [paper]).linked.get(link),
          expected,
          `only look, ${scenario}`,
        );
      }
    }
  });

  it("answers empty for a permanently erased collection in a loaded library", async function () {
    const look = zoteroPapers().look;
    const personal = Zotero.Libraries.userLibraryID;
    const collection = new Zotero.Collection({
      libraryID: personal,
      name: "D31 erasable collection",
    });
    await collection.saveTx();
    const path = collectionPath(collection);
    let erased = false;
    try {
      const item = await live.item(
        "journalArticle",
        "D31 paper in erasable collection",
      );
      const paper = pathOf(item);
      await fileIn(item, collection);
      assert.deepEqual(look([], [path]).linked.get(path), [paper]);
      await collection.eraseTx();
      erased = true;
      assert.deepEqual(look([], [path]).linked.get(path), []);
      assert.deepEqual(look([paper], [path], [paper]).linked.get(path), []);
    } finally {
      if (!erased) await collection.eraseTx();
    }
  });

  it("blocks all paper release across a trashed middle collection and resumes after restoration", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const chain = await collectionChain();
    const [top, middle, bottom] = chain;
    const root = collectionPath(top);
    const item = await live.item("journalArticle", "D31 hidden below middle");
    await fileIn(item, bottom);
    const pdf = await live.pdf(
      item,
      "Output power 102 mW. D31 hidden child text",
    );
    const dataset = await linkedDataset(f.store, [root]);
    const read = { dataset, paper: item.key, pdf: pdf.key, pages: [1] };
    const list = () => f.send("list_papers", { dataset });
    assert.lengthOf(tool<PapersAnswer>(await list()).papers, 1);
    assert.include(
      (await f.send("read_paper", read)).body,
      "D31 hidden child text",
    );
    const unknownPage = unavailable(
      await f.send("read_paper", { ...read, paper: "UNKNOWN1" }),
    );
    const guide = tool<GuideAnswer>(await f.send("get_guide", { dataset }));
    const submission = {
      ...draftAt(
        guide.version,
        item.key,
        { key: pdf.key, md5: pdf.md5 },
        "102",
      ),
      dataset,
    };
    const unknownSubmission = unavailable(
      await f.send("submit_readings", { ...submission, paper: "UNKNOWN1" }),
    );
    const before = await logText(f.env);

    await setTrashMarks(chain, [false, true, false]);
    assert.equal(bottom.parentID, middle.id);
    assert.isFalse(item.deleted);
    assert.deepEqual(item.getCollections(), [bottom.id]);
    assert.deepEqual(tool<PapersAnswer>(await list()), {
      leftOut: 0,
      papers: [],
    });
    assert.deepEqual(
      unavailable(await f.send("read_paper", read)),
      unknownPage,
    );
    assert.deepEqual(
      unavailable(await f.send("submit_readings", submission)),
      unknownSubmission,
    );
    assert.equal(await logText(f.env), before);

    await setTrashMarks(chain, [false, false, false]);
    assert.deepEqual(
      tool<PapersAnswer>(await list()).papers.map(({ paper }) => paper),
      [item.key],
    );
    assert.include(
      (await f.send("read_paper", read)).body,
      "D31 hidden child text",
    );
    assert.equal(await logText(f.env), before);
  });

  it("excludes a trashed item, a standalone PDF and a note from linked membership", async function () {
    const library = zoteroPapers();
    const look = library.look;
    const f = await live.service(library);
    const personal = Zotero.Libraries.userLibraryID;
    const collection = await live.collection(
      "D31 regular papers alone",
      personal,
    );
    const path = collectionPath(collection);
    const regular = await live.item("journalArticle", "D31 live item");
    const trashed = await live.item("journalArticle", "D31 trashed item");
    await fileIn(regular, collection);
    await fileIn(trashed, collection);
    trashed.deleted = true;
    await trashed.saveTx();
    const env = await environment();
    const file = PathUtils.join(env.directory, "standalone.pdf");
    await IOUtils.writeUTF8(file, specimen("D31 standalone PDF"));
    const pdf = await Zotero.Attachments.importFromFile({
      file,
      collections: [collection.id],
    });
    const note = new Zotero.Item("note");
    note.setNote("D31 note");
    try {
      await fileIn(note, collection);
      const candidates = [regular, trashed, pdf, note].map(pathOf);
      assert.includeMembers(collection.getChildItems(true, true), [
        regular.id,
        trashed.id,
        pdf.id,
        note.id,
      ]);
      for (const { linked } of [look([], [path]), look([], [path], candidates)])
        assert.deepEqual(linked.get(path), [pathOf(regular)]);
      const store = f.store;
      const dataset = await linkedDataset(store, [path]);
      const view = await store.membership(dataset, look([], [path]));
      assert.deepEqual(
        view.papers.map(({ paper }) => paper),
        [pathOf(regular)],
      );
      assert.deepEqual(
        tool<PapersAnswer>(await f.send("list_papers", { dataset })).papers.map(
          ({ paper }) => paper,
        ),
        [regular.key],
      );
    } finally {
      try {
        if (note.id) await note.eraseTx();
      } finally {
        await pdf.eraseTx();
      }
    }
  });

  it("links a real group collection and resolves the old address when only its survivor belongs", async function () {
    const look = zoteroPapers().look;
    const group = await live.group();
    const collection = await live.collection(
      "D31 group collection",
      group.libraryID,
    );
    const path = collectionPath(collection);
    assert.match(path, /^groups\/\d+\/collections\//);
    const survivor = await live.item(
      "journalArticle",
      "D31 survivor",
      undefined,
      group.libraryID,
    );
    const original = await live.item(
      "journalArticle",
      "D31 original",
      undefined,
      group.libraryID,
    );
    await fileIn(survivor, collection);
    const to = pathOf(survivor);
    const from = pathOf(original);
    assert.deepEqual(look([], [path]).linked.get(path), [to]);
    await Zotero.Items.merge(survivor, [original]);
    for (const answer of [look([], [path]), look([from], [path], [to])]) {
      assert.deepEqual(answer.linked.get(path), [to]);
      assert.deepEqual(answer.places.get(to), { kind: "here" });
      assert.deepEqual(answer.places.get(from), { kind: "merged", into: to });
    }
    original.deleted = false;
    await original.saveTx();
    const restored = look([from], [path]);
    assert.deepEqual(restored.places.get(from), { kind: "here" });
    assert.deepEqual(restored.linked.get(path), [to]);
  });

  it("Add keeps link-only ticks implicit and refuses a stale untick", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const collection = await live.collection(
      "D31 Add",
      Zotero.Libraries.userLibraryID,
    );
    const item = await live.item("journalArticle", "D31 Add paper");
    await fileIn(item, collection);
    const path = collectionPath(collection);
    const paper = pathOf(item);
    const dataset = await linkedDataset(f.store, [path]);
    const desk = deskFor(f.store, library);
    desk.openDataset(dataset);
    await desk.settled();
    const seen = desk.shown().open!;
    assert.deepEqual(seen.collections, [path]);
    const source = {
      collection: { libraryID: collection.libraryID, key: collection.key },
    };
    const proposal = requireProposal(await desk.propose(seen, source));
    assert.isNotNull(proposal);
    assert.deepEqual(proposal!.collections, [path]);
    assert.lengthOf(proposal!.papers, 1);
    assert.deepInclude(proposal!.papers[0], { paper, now: "in", ticked: true });
    assert.isNotEmpty(proposal!.papers[0].shown);
    const count = (await acts(f.env)).length;
    assert.equal((await desk.add(proposal!)).kind, "saved");
    assert.isFalse(
      (await acts(f.env))
        .slice(count)
        .some(({ entries }) => entries.some(({ kind }) => kind === "member")),
      "a link-only tick grants no separate in entry",
    );
    const drawn = requireProposal(
      await desk.propose(desk.shown().open!, source),
    );
    assert.lengthOf(drawn!.papers, 1);
    drawn!.papers[0].ticked = false;
    item.removeFromCollection(collection.id);
    await item.saveTx();
    const before = await logText(f.env);
    assert.equal((await desk.add(drawn!)).kind, "changed");
    assert.equal(await logText(f.env), before);
  });

  it("projects a new link for Add and saves only the explicit tick and untick", async function () {
    const library = zoteroPapers();
    const look = library.look;
    const f = await live.service(library);
    const store = f.store;
    const dataset = await linkedDataset(store, []);
    const collection = await live.collection(
      "D31 proposed link",
      Zotero.Libraries.userLibraryID,
    );
    const path = collectionPath(collection);
    const papers: string[] = [];
    for (const title of ["Explicit tick", "Inherited tick", "Untick"]) {
      const item = await live.item("journalArticle", title);
      await fileIn(item, collection);
      papers.push(pathOf(item));
    }
    const [explicit, inherited, unticked] = papers;
    const desk = deskFor(f.store, library);
    desk.openDataset(dataset);
    await desk.settled();
    const seen = desk.shown().open!;
    assert.isEmpty(seen.papers);
    const before = await logText(f.env);
    const forecast = await store.membership(dataset, look([], [path]), [path]);
    const proposal = requireProposal(
      await desk.propose(seen, {
        collection: { libraryID: collection.libraryID, key: collection.key },
        collections: [path],
      }),
    );
    assert.isNotNull(proposal);
    assert.deepEqual(proposal!.collections, [path]);
    assert.sameDeepMembers(
      proposal!.papers.map(({ paper, by, shown, ticked, own }) => ({
        paper,
        by,
        shown,
        ticked,
        own,
      })),
      forecast.papers.map(({ paper, by, shown }) => ({
        paper,
        by,
        shown,
        ticked: true,
        own: undefined,
      })),
    );
    assert.sameMembers(
      forecast.papers.map(({ paper }) => paper),
      papers,
    );
    for (const paper of forecast.papers) {
      assert.equal(paper.by, "link");
      assert.isNotEmpty(paper.shown);
    }
    assert.deepEqual(store.readings("Claude").links(dataset), []);
    assert.equal(await logText(f.env), before);

    // Supply the chooser's edits through its public proposal contract.
    proposal!.papers.find(({ paper }) => paper === explicit)!.own = true;
    proposal!.papers.find(({ paper }) => paper === unticked)!.ticked = false;
    const count = (await acts(f.env)).length;
    assert.equal((await desk.add(proposal!)).kind, "saved");
    const appended = (await acts(f.env)).slice(count);
    assert.lengthOf(appended, 1);
    assert.sameMembers(
      appended[0].entries.map(({ kind }) => kind),
      ["dataset", "member", "member"],
    );
    assert.sameDeepMembers(
      appended[0].entries
        .filter(({ kind }) => kind === "member")
        .map(({ object, body }) => ({ object, body })),
      [
        { object: dataset + " " + explicit, body: { state: "in" } },
        { object: dataset + " " + unticked, body: { state: "out" } },
      ],
    );
    assert.deepEqual(store.readings("Claude").links(dataset), [path]);
    const linked = await store.membership(dataset, look([], [path]));
    assert.deepEqual(
      linked.papers.map(({ paper, by }) => [paper, by]),
      [
        [explicit, "itself"],
        [inherited, "link"],
      ],
    );
    assert.deepEqual(linked.out.papers, [unticked]);

    await desk.settled();
    assert.equal(
      (await desk.setAsks(desk.shown().open!, { collections: [] })).kind,
      "saved",
    );
    const unlinked = await store.membership(dataset, look([], [path]));
    assert.deepEqual(
      unlinked.papers.map(({ paper }) => paper),
      [explicit],
    );
    assert.deepEqual(unlinked.out.papers, [unticked]);
  });

  it("keeps the desk membership and closes release when its saved local library path retires", async function () {
    const library = zoteroPapers();
    const look = library.look;
    const f = await live.service(library);
    const store = f.store;
    const personal = Zotero.Libraries.userLibraryID;
    const collection = await live.collection("D31 local link", personal);
    const path = collectionPath(collection);
    assert.match(path, /^users\/local\/[^/]+\/collections\//);
    const item = await live.item("journalArticle", "D31 retired path paper");
    await fileIn(item, collection);
    const phrase = "D31 retired path private page";
    const pdf = await live.pdf(item, "Output power 102 mW. " + phrase);
    const paper = pathOf(item);
    const dataset = await linkedDataset(store, [path]);
    const desk = deskFor(f.store, library);
    const refresh = async () => {
      desk.openDataset(null);
      desk.openDataset(dataset);
      await desk.settled();
      return desk.shown().open!;
    };
    assert.deepEqual(
      (await refresh()).papers.map(({ paper }) => paper),
      [paper],
    );
    const list = () => f.send("list_papers", { dataset });
    const read = { dataset, paper: item.key, pdf: pdf.key, pages: [1] };
    assert.lengthOf(tool<PapersAnswer>(await list()).papers, 1);
    assert.include((await f.send("read_paper", read)).body, phrase);
    const absent = unavailable(
      await f.send("read_paper", { ...read, paper: "UNKNOWN1" }),
    );
    const guide = tool<GuideAnswer>(await f.send("get_guide", { dataset }));
    const submission = {
      ...draftAt(
        guide.version,
        item.key,
        { key: pdf.key, md5: pdf.md5 },
        "102",
      ),
      dataset,
    };
    const before = await logText(f.env);
    const getUserID = Zotero.Users.getCurrentUserID;
    // Simulate the ID assigned by the first sync at Zotero's in-memory boundary.
    // The real URI adapter, item, collection and files remain in use.
    Zotero.Users.getCurrentUserID = () => 900000001;
    try {
      const currentPath = collectionPath(collection);
      const currentPaper = pathOf(item);
      assert.notEqual(currentPath, path);
      const both = look([paper], [path, currentPath]);
      assert.isNull(both.linked.get(path));
      assert.deepEqual(both.linked.get(currentPath), [currentPaper]);
      assert.deepEqual(both.places.get(paper), { kind: "unknown" });
      assert.isNull(look([paper], [path], [paper]).linked.get(path));
      const remembered = await refresh();
      assert.deepEqual(remembered.collections, [path]);
      assert.deepEqual(
        remembered.papers.map(({ paper }) => paper),
        [paper],
      );
      assert.deepEqual(tool<PapersAnswer>(await list()), {
        leftOut: 0,
        papers: [],
      });
      assert.deepEqual(unavailable(await f.send("read_paper", read)), absent);
      assert.deepEqual(
        unavailable(await f.send("submit_readings", submission)),
        absent,
      );
      assert.deepEqual(store.readings("Claude").links(dataset), [path]);
      assert.equal(await logText(f.env), before);
    } finally {
      Zotero.Users.getCurrentUserID = getUserID;
    }
  });

  for (const condition of [
    "items not loaded",
    "collections not loaded",
    "collection query throws",
  ] as const) {
    it(`retains the desk's last membership and refuses service release when ${condition}`, async function () {
      const library = zoteroPapers();
      const look = library.look;
      const f = await live.service(library);
      const group = await live.group();
      const collection = await live.collection(
        "D31 uncertain group",
        group.libraryID,
      );
      const item = await live.item(
        "journalArticle",
        "D31 uncertain paper",
        undefined,
        group.libraryID,
      );
      const pdf = await live.pdf(item, "D31 private group text");
      await fileIn(item, collection);
      const path = collectionPath(collection);
      const paper = pathOf(item);
      const dataset = await linkedDataset(f.store, [path]);
      const desk = deskFor(f.store, library);
      const refresh = async () => {
        desk.openDataset(null);
        desk.openDataset(dataset);
        await desk.settled();
        return desk.shown().open?.papers.map(({ paper }) => paper);
      };
      assert.deepEqual(await refresh(), [paper]);
      const list = () => f.send("list_papers", { dataset });
      assert.lengthOf(tool<PapersAnswer>(await list()).papers, 1);
      const z = Zotero.Libraries.get(group.libraryID);
      if (!z) throw new Error("Test group library missing");
      const own = Object.getOwnPropertyDescriptor(z, "getDataLoaded");
      const real = z.getDataLoaded.bind(z);
      // Simulate only the unavailable dependency at the load boundary; the real
      // group and its Zotero cache stay loaded to avoid modifying shared test state.
      Object.defineProperty(z, "getDataLoaded", {
        configurable: true,
        value(type: Parameters<typeof real>[0]) {
          if (
            type === (condition === "items not loaded" ? "item" : "collection")
          ) {
            if (condition === "collection query throws")
              throw new Error("D31 private load failure");
            return false;
          }
          return real(type);
        },
      });
      try {
        assert.isNull(look([], [path]).linked.get(path));
        assert.isNull(look([paper], [path], [paper]).linked.get(path));
        assert.deepEqual(await refresh(), [paper]);
        assert.isEmpty(tool<PapersAnswer>(await list()).papers);
        const read = { dataset, paper, pdf: pdf.key, pages: [1] };
        assert.deepEqual(
          unavailable(await f.send("read_paper", read)),
          unavailable(
            await f.send("read_paper", { ...read, paper: "UNKNOWN1" }),
          ),
        );
      } finally {
        if (own) Object.defineProperty(z, "getDataLoaded", own);
        else Reflect.deleteProperty(z, "getDataLoaded");
      }
      assert.lengthOf(tool<PapersAnswer>(await list()).papers, 1);
    });
  }
});
