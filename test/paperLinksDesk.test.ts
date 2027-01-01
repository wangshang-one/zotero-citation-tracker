import { assert } from "chai";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import type { PaperStore } from "../src/modules/paperData/contract";
import type { PaperLibrary } from "../src/modules/paperData/serviceContract";
import type { DataDesk } from "../src/modules/paperData/viewContract";
import { zoteroDesk } from "../src/modules/paperData/zoteroDesk";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import { acts, logText, requireProposal, savePoint } from "./paperDataFixtures";
import { linkedDataset } from "./paperLinksFixtures";
import { latch } from "./paperServiceFixtures";

const live = liveFixtures();

function deskFor(store: PaperStore, library: PaperLibrary, limit?: number) {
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
    limit,
  });
}

const collectionPath = (collection: Zotero.Collection) =>
  Zotero.URI.getLibraryPath(collection.libraryID) +
  "/collections/" +
  collection.key;

async function openView(desk: DataDesk, dataset: string) {
  desk.openDataset(null);
  desk.openDataset(dataset);
  await desk.settled();
  const view = desk.shown().open!;
  assert.equal(view.object, dataset);
  return view;
}

async function fileIn(item: Zotero.Item, collection: Zotero.Collection) {
  item.addToCollection(collection.id);
  await item.saveTx();
}

describe("D31 desk acts over links and merged results", function () {
  this.timeout(12_000);

  afterEach(live.cleanup);

  it("rejects a second window's reproposal when its old links would bring back an unlink", async function () {
    const library = zoteroPapers();
    const f = await live.service(library);
    const personal = Zotero.Libraries.userLibraryID;
    const a = await live.collection(
      "D31 link removed by first window",
      personal,
    );
    const b = await live.collection(
      "D31 link added by second window",
      personal,
    );
    const item = await live.item("journalArticle", "D31 old selection paper");
    await fileIn(item, a);
    const paper = pathOf(item);
    const first = collectionPath(a);
    const second = collectionPath(b);
    const dataset = await linkedDataset(f.store, [first]);
    const windowA = deskFor(f.store, library);
    const windowB = deskFor(f.store, library);
    const seenA = await openView(windowA, dataset);
    const seenB = await openView(windowB, dataset);
    const original = requireProposal(
      await windowB.propose(seenB, { papers: [paper] }),
    );
    assert.deepEqual(original.collections, [first]);
    assert.equal(
      (await windowA.setAsks(seenA, { collections: [] })).kind,
      "saved",
    );
    const before = await logText(f.env);
    assert.equal(
      await windowB.propose(seenB, {
        papers: [paper],
        collections: [...original.collections!, second],
      }),
      "changed",
    );
    assert.equal(await logText(f.env), before);
    assert.deepEqual(f.store.readings("Claude").links(dataset), []);
  });

  for (const membership of ["own tick", "link"] as const) {
    for (const action of ["takeOut", "putBack"] as const) {
      it(`rejects stale ${action} of a result after a merge with an equal result, for membership by ${membership}`, async function () {
        const library = zoteroPapers();
        const f = await live.service(library);
        const collection = await live.collection(
          "D31 merged results",
          Zotero.Libraries.userLibraryID,
        );
        const survivor = await live.item(
          "journalArticle",
          "D31 result survivor",
        );
        const predecessor = await live.item(
          "journalArticle",
          "D31 equal result predecessor",
        );
        const paper = pathOf(survivor);
        const other = pathOf(predecessor);
        await fileIn(survivor, collection);
        await fileIn(predecessor, collection);
        const links = membership === "link" ? [collectionPath(collection)] : [];
        const dataset = await linkedDataset(f.store, links);
        if (membership === "own tick")
          await f.store.setMembers(
            dataset,
            [paper, other].map((of) => ({ of, body: { state: "in" } })),
          );
        const first = (await savePoint(f.store, undefined, paper)).rows[0];
        const second = (await savePoint(f.store, undefined, other)).rows[0];
        assert.deepEqual(first.point, second.point);
        const desk = deskFor(f.store, library);
        let seen = await openView(desk, dataset);
        assert.sameMembers(
          seen.rows.map(({ row }) => row.object),
          [first.object, second.object],
        );
        if (action === "putBack") {
          assert.equal((await desk.takeOut(seen, first.object)).kind, "saved");
          assert.equal(
            (await desk.takeOut(await openView(desk, dataset), second.object))
              .kind,
            "saved",
          );
          seen = await openView(desk, dataset);
          assert.sameMembers(
            seen.out.points.map(({ object }) => object),
            [first.object, second.object],
          );
        }
        const before = await logText(f.env);
        await Zotero.Items.merge(survivor, [predecessor]);
        const now = library.look([paper, other], links);
        assert.deepEqual(now.places.get(other), {
          kind: "merged",
          into: paper,
        });
        const current = await f.store.membership(dataset, now);
        if (membership === "link") assert.equal(current.state, seen.membership);
        assert.equal((await desk[action](seen, first.object)).kind, "changed");
        assert.equal(await logText(f.env), before);
      });
    }
  }

  for (const change of ["move", "merge"] as const) {
    it(`rejects Read anyway from a linked paper's old view after a ${change}`, async function () {
      const library = zoteroPapers();
      const f = await live.service(library);
      const collection = await live.collection(
        "D31 Read anyway",
        Zotero.Libraries.userLibraryID,
      );
      const item = await live.item("thesis", "D31 skipped linked paper");
      const paper = pathOf(item);
      const link = collectionPath(collection);
      await fileIn(item, collection);
      const dataset = await linkedDataset(f.store, [link]);
      const desk = deskFor(f.store, library);
      const seen = await openView(desk, dataset);
      assert.deepInclude(seen.papers[0], { paper, read: "left-out" });
      if (change === "move") {
        item.removeFromCollection(collection.id);
        await item.saveTx();
      } else {
        const predecessor = await live.item("thesis", "D31 merged while shown");
        await Zotero.Items.merge(item, [predecessor]);
      }
      const before = await logText(f.env);
      assert.equal((await desk.always(seen, paper, true)).kind, "changed");
      assert.equal(await logText(f.env), before);
    });
  }
  for (const failure of ["throws", "times out"] as const) {
    for (const action of ["leave ticked", "untick"] as const) {
      it(`can ${action} a linked paper when its metadata lookup ${failure}`, async function () {
        const base = zoteroPapers();
        const gate = latch();
        const library: PaperLibrary = {
          ...base,
          async paper() {
            if (failure === "times out") await gate.pending;
            throw new Error("Fixture metadata unavailable");
          },
        };
        const f = await live.service(library);
        const collection = await live.collection(
          "D31 metadata unavailable",
          Zotero.Libraries.userLibraryID,
        );
        const item = await live.item(
          "journalArticle",
          "D31 linked with no metadata",
        );
        await fileIn(item, collection);
        const link = collectionPath(collection);
        const paper = pathOf(item);
        const dataset = await linkedDataset(f.store, [link]);
        const desk = deskFor(f.store, library, 50);
        try {
          const seen = await openView(desk, dataset);
          const before = await logText(f.env);
          const baseline = (await acts(f.env)).length;
          const proposal = requireProposal(
            await desk.propose(seen, { papers: [paper] }),
          );
          assert.lengthOf(proposal.papers, 1);
          const [row] = proposal.papers;
          assert.deepInclude(row, { paper, by: "link", snapshot: null });
          if (action === "untick") row.ticked = false;
          else assert.isTrue(row.ticked);
          assert.equal((await desk.add(proposal)).kind, "saved");
          const after = await f.store.membership(
            dataset,
            library.look([paper], [link]),
          );
          if (action === "untick") {
            assert.isEmpty(after.papers);
            assert.deepEqual(after.out.papers, [paper]);
            const appended = (await acts(f.env)).slice(baseline);
            assert.lengthOf(appended, 1);
            assert.deepEqual(
              appended[0].entries.map(({ kind, object, body }) => ({
                kind,
                object,
                body,
              })),
              [
                {
                  kind: "member",
                  object: `${dataset} ${paper}`,
                  body: { state: "out" },
                },
              ],
            );
          } else {
            assert.deepInclude(after.papers[0], { paper, by: "link" });
            assert.equal(await logText(f.env), before);
          }
        } finally {
          gate.release();
          await desk.settled();
        }
      });
    }
  }

  it("refuses a forced tick for an unlinked paper whose metadata lookup failed", async function () {
    const library = {
      ...zoteroPapers(),
      async paper() {
        throw new Error("Fixture metadata unavailable");
      },
    };
    const f = await live.service(library);
    const item = await live.item(
      "journalArticle",
      "D31 unlinked and unavailable",
    );
    const paper = pathOf(item);
    const desk = deskFor(f.store, library);
    const seen = await openView(desk, f.dataset);
    const proposal = requireProposal(
      await desk.propose(seen, { papers: [paper] }),
    );
    assert.lengthOf(proposal.papers, 1);
    assert.deepInclude(proposal.papers[0], {
      paper,
      by: null,
      snapshot: null,
      ticked: false,
    });
    proposal.papers[0].ticked = true;
    const before = await logText(f.env);
    assert.equal((await desk.add(proposal)).kind, "refused");
    assert.equal(await logText(f.env), before);
  });

  for (const change of ["move", "merge"] as const) {
    it(`rejects an untick with unavailable metadata after a ${change}`, async function () {
      const library = {
        ...zoteroPapers(),
        async paper() {
          throw new Error("Fixture metadata unavailable");
        },
      };
      const f = await live.service(library);
      const collection = await live.collection(
        "D31 stale untick",
        Zotero.Libraries.userLibraryID,
      );
      const item = await live.item("journalArticle", "D31 stale link");
      const paper = pathOf(item);
      const link = collectionPath(collection);
      await fileIn(item, collection);
      const dataset = await linkedDataset(f.store, [link]);
      const desk = deskFor(f.store, library);
      const seen = await openView(desk, dataset);
      const proposal = requireProposal(
        await desk.propose(seen, { papers: [paper] }),
      );
      assert.deepInclude(proposal.papers[0], {
        paper,
        by: "link",
        snapshot: null,
      });
      proposal.papers[0].ticked = false;
      if (change === "move") {
        item.removeFromCollection(collection.id);
        await item.saveTx();
      } else {
        const predecessor = await live.item(
          "journalArticle",
          "D31 address added by merge",
        );
        await Zotero.Items.merge(item, [predecessor]);
      }
      const before = await logText(f.env);
      assert.equal((await desk.add(proposal)).kind, "changed");
      assert.equal(await logText(f.env), before);
    });
  }
});
