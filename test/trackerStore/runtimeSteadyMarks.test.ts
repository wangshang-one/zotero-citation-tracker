import { assert } from "chai";
import * as access from "../../src/modules/trackerStoreAccess";
import { deferred, settledValue } from "./fixtures";
import { steadyLibrary, type Paper, type SteadyLibrary } from "./steadyFixture";

/** Steady marks: a change of one item disturbs no mark that it has nothing to do with,
 * and the index afterwards is the one that a scan makes. The rows are those of Zotero's
 * own collection tree, looked at after each change of what they show. */
describe("the dots of the collection tree stay", function () {
  this.timeout(60000);
  let library: SteadyLibrary;

  beforeEach(async function () {
    library = await steadyLibrary();
  });

  afterEach(async function () {
    await library?.dispose();
  });

  const index = () => settledValue(access.trackerLibraryIndex());
  const itemsOf = (doi: string) =>
    index()
      .dois.get(doi)
      ?.map(({ itemID }) => itemID);
  const trashTx = (...items: Zotero.Item[]) =>
    Zotero.Items.trashTx(items.map(({ id }) => id));
  /** Changes an item in place and saves it. */
  const saved = (item: Zotero.Item, change: () => void) => {
    change();
    return item.saveTx();
  };

  it("a new empty item through New Item, in the library and in a monitored collection", async function () {
    const { pane, tree, rows, items, steady, user } = library;
    const type = Zotero.ItemTypes.getID("journalArticle") as number;
    const add = async () => {
      items.push((await pane.newItem(type, {}, null, true)) as Zotero.Item);
    };
    await tree.selectLibrary(user);
    await steady("in the library", add);
    assert.isEmpty(items.at(-1)!.getCollections());
    await tree.selectByID("C" + rows.first.id);
    await steady("in First", add);
    assert.deepEqual(items.at(-1)!.getCollections(), [rows.first.id]);
  });

  it("the commands of Zotero for Move to Trash, Restore, Delete Permanently, Empty Trash and Remove from Collection", async function () {
    const { pane, tree, rows, items, papers, paper, steady, user } = library;
    const select = async (row: string, ...ids: number[]) => {
      await tree.selectByID(row);
      const view = pane.itemsView;
      if (!view) throw new Error("Zotero's item list is unavailable");
      await view.waitForLoad();
      await view.selectItems(ids);
      assert.sameMembers(
        pane.getSelectedItems().map(({ id }) => id),
        ids,
      );
    };
    const remove = (force: boolean) =>
      (
        pane.itemsView as unknown as {
          deleteSelection(force: boolean): Promise<void>;
        }
      ).deleteSelection(force);
    const type = Zotero.ItemTypes.getID("journalArticle") as number;
    const inTrash = "T" + user;

    await tree.selectByID("C" + rows.second.id);
    const blank = (await pane.newItem(type, {}, null, true)) as Zotero.Item;
    items.push(blank);
    for (const [what, item] of [
      ["an empty new item", blank],
      ["a paper with a DOI and unread citations", papers.one.item],
    ] as const) {
      const [collectionID] = item.getCollections();
      await select("C" + collectionID, item.id);
      await steady(what + ": Move to Trash", () => remove(true));
      assert.isTrue(item.deleted);
      await select(inTrash, item.id);
      await steady(what + ": Restore", () => pane.restoreSelectedItems());
      assert.isFalse(item.deleted);
      await select("C" + collectionID, item.id);
      await steady(what + ": Remove from Collection", () => remove(false));
      assert.isEmpty(item.getCollections());
      await steady(what + ": back into its collection", () =>
        Zotero.DB.executeTransaction(() =>
          (Zotero.Collections.get(collectionID) as Zotero.Collection).addItems([
            item.id,
          ]),
        ),
      );
      await trashTx(item);
      await select(inTrash, item.id);
      await steady(what + ": Delete Permanently", () => remove(false));
      assert.isFalse(Zotero.Items.get(item.id));
    }
    const last = await paper("10.1000/last", [rows.first]);
    await trashTx(papers.two.item, papers.plain.item, last.item);
    await steady("Empty Trash", () => Zotero.Items.emptyTrash(user));
    assert.isFalse(Zotero.Items.get(papers.two.item.id));
  });

  it("items with a DOI arrive, one and many at once", async function () {
    const { rows, paper, steady, user } = library;
    await steady("one, not filed", () => paper("10.1000/new"));
    await steady("one in a monitored collection", () =>
      paper("10.1000/new-second", [rows.second]),
    );
    await steady("one in a collection without papers", () =>
      paper("10.1000/new-empty", [rows.empty]),
    );
    const ids: number[] = [];
    await steady("sixty in one transaction", () =>
      Zotero.DB.executeTransaction(async () => {
        for (let n = 0; n < 60; n++) {
          const item = new Zotero.Item("journalArticle");
          item.libraryID = user;
          item.setField("title", "Imported " + n);
          if (n % 3) item.setField("DOI", `10.1000/import-${n % 20}`);
          item.setCollections(
            n % 2 ? [rows.first.id, rows.second.id, rows.other.id] : [],
          );
          ids.push((await item.save()) as number);
          library.items.push(item);
        }
      }),
    );
    const before = access.trackerLibraryIndex();
    await Zotero.Notifier.trigger("modify", "item", ids);
    await Zotero.Notifier.trigger("modify", "item", ids);
    assert.strictEqual(
      access.trackerLibraryIndex(),
      before,
      "the same notice again changes nothing",
    );
  });

  it("a title, an attachment, a note and a feed leave the index alone", async function () {
    const { papers, steady, user, items } = library;
    const before = access.trackerLibraryIndex();
    const same = (what: string) =>
      assert.strictEqual(access.trackerLibraryIndex(), before, what);
    const change = async (what: string, action: () => unknown) => {
      await action();
      await library.settled();
      same(what);
    };
    const { item } = papers.one;
    await change("title", () =>
      saved(item, () => item.setField("title", "Another title")),
    );
    for (const parentID of [item.id, undefined]) {
      const note = new Zotero.Item("note");
      note.libraryID = user;
      note.setNote("A note");
      if (parentID) note.parentID = parentID;
      await change("note", async () => {
        await note.saveTx();
        items.push(note);
      });
      await change("attachment", async () => {
        items.push(
          await Zotero.Attachments.linkFromURL({
            url: "https://example.org/",
            title: "Link",
            contentType: "text/html",
            ...(parentID ? { parentItemID: parentID } : { libraryID: user }),
          }),
        );
      });
    }
    // Zotero gives a feed a path of its own, but a scan has no papers of feeds.
    const feed = new Zotero.Feed({
      name: "Feed",
      url: "https://example.org/",
      refreshInterval: 60,
      cleanupReadAfter: 1 as unknown as boolean,
      cleanupUnreadAfter: 1 as unknown as boolean,
    });
    await feed.saveTx();
    try {
      const news = new Zotero.FeedItem(
        "journalArticle",
      ) as unknown as Zotero.Item & { guid: string };
      news.guid = "https://example.org/news";
      news.libraryID = feed.libraryID;
      news.setField("title", "News");
      await change("feed", () => news.saveTx());
    } finally {
      await feed.eraseTx();
    }
    await steady("title, looked at each paint", () =>
      saved(item, () => item.setField("title", "A third title")),
    );
  });

  it("a DOI is edited, added and removed", async function () {
    const { papers, steady } = library;
    for (const [what, { item }, doi] of [
      ["edited", papers.plain, "10.1000/edited"],
      ["removed", papers.plain, ""],
      ["added", papers.plain, "10.1000/added"],
      ["of a monitored paper", papers.two, "10.1000/two-again"],
      ["the DOI of another paper", papers.two, "10.1000/added"],
    ] as const)
      await steady(what, () => saved(item, () => item.setField("DOI", doi)));
    assert.lengthOf(itemsOf("10.1000/added")!, 2);
  });

  it("papers with one DOI, in one and in two libraries, stand in the order of a scan", async function () {
    const { group, paper, rows, steady, equalsScan, settled, user } = library;
    // The keys run against the order in which the papers arrive.
    const doi = "10.1000/shared";
    const groups = [await group(), await group()];
    await settled();
    await equalsScan("two groups");
    const made: Paper[] = [];
    for (const [libraryID, key] of [
      [groups[1].libraryID, "SHRD6666"],
      [user, "SHRD5555"],
      [groups[0].libraryID, "SHRD4444"],
      [user, "SHRD3333"],
      [groups[1].libraryID, "SHRD2222"],
      [user, "SHRD4444"],
    ] as const)
      await steady(`${key} arrives`, async () => {
        made.push(
          await paper(doi, libraryID === user ? [rows.first] : [], {
            libraryID,
            key,
          }),
        );
      });
    assert.lengthOf(itemsOf(doi)!, 6);
    for (const { item } of [made[1], made[2]]) {
      await steady(`${item.key} goes`, () =>
        saved(item, () => item.setField("DOI", "")),
      );
      await steady(`${item.key} comes back`, () =>
        saved(item, () => item.setField("DOI", doi)),
      );
    }
    assert.lengthOf(itemsOf(doi)!, 6);
  });

  it("copies of one paper stand by library, then by key, whichever came first", async function () {
    const { group, paper, settled, user } = library;
    const { libraryID } = await group();
    await settled();
    const doi = "10.1000/copies";
    const copy = async (libraryID: number, key: string) =>
      (await paper(doi, [], { libraryID, key })).item.id;
    const last = await copy(libraryID, "CPYX2222");
    const second = await copy(user, "CPYX9999");
    const first = await copy(user, "CPYX5555");
    await settled();
    assert.deepEqual(itemsOf(doi), [first, second, last]);
    await access.rebuildTrackerLibraryIndex();
    assert.deepEqual(itemsOf(doi), [first, second, last], "after a scan");
  });

  it("a paper is filed, moved below one parent and taken out, and the last one leaves", async function () {
    const { papers, rows, collection, steady, truth } = library;
    const { monitored, first, second, other, empty } = rows;
    const { item } = papers.one;
    const into = (...collections: Zotero.Collection[]) =>
      saved(item, () => item.setCollections(collections.map(({ id }) => id)));
    const parent = truth()[monitored.name];
    await steady("in both", () => into(first, second));
    await steady("moved from First to Second", () => into(second));
    assert.equal(truth()[monitored.name], parent, "the parent keeps it");
    await steady("into the parent itself, too", () => into(second, monitored));
    await steady("only the parent", () => into(monitored));
    await steady("elsewhere", () => into(empty));
    assert.isNull(truth()[empty.name], "it is not monitored there");
    await steady("nowhere", () => into());
    await steady("back", () => into(first));
    assert.equal(truth()[monitored.name], parent);
    // Monitored through First alone, it counts in Other as well.
    await steady("shown in another collection", () => into(first, other));
    // The state of a collection that has lost its papers with a DOI goes, too.
    const deep = await collection("Deep", other);
    await steady("into a new collection", () => into(first, deep));
    const plain = await library.paper("", [deep]);
    await steady("the last DOI leaves it", () => into(first));
    await steady("the last paper leaves it", () =>
      saved(plain.item, () => plain.item.setCollections([])),
    );
    const { states } = access.trackerLibraryIndexBasis();
    assert.isFalse(states!.has(deep.id));
  });

  it("several papers go into the bin, come back and are erased together", async function () {
    const { papers, steady, items } = library;
    const all = [papers.one, papers.two, papers.direct].map(({ item }) => item);
    await steady("bin", () => trashTx(...all));
    await steady("restore", () =>
      Zotero.DB.executeTransaction(async () => {
        for (const item of all) {
          item.deleted = false;
          await item.save();
        }
      }),
    );
    await steady("erase without the bin", () =>
      Zotero.DB.executeTransaction(async () => {
        for (const item of all) await item.erase();
      }),
    );
    assert.isFalse(Zotero.Items.get(all[0].id));
    assert.isAbove(items.length, 3);
  });

  it("an update shares what it leaves alone and alters nothing of the old index", async function () {
    const { rows, paper, papers } = library;
    const old = index();
    const copy = library.indexParts();
    const two = old.dois.get("10.1000/two");
    const plain = await paper("", [rows.first]);
    await library.settled();
    const now = index();
    assert.strictEqual(now.dois, old.dois, "no DOI changed");
    assert.strictEqual(
      now.collections.get(rows.other.id),
      old.collections.get(rows.other.id),
    );
    assert.isFalse(old.collections.get(rows.first.id)!.has(plain.path));
    await saved(papers.one.item, () =>
      papers.one.item.setField("DOI", "10.1000/one-again"),
    );
    await library.settled();
    assert.strictEqual(index().collections, now.collections);
    assert.strictEqual(index().dois.get("10.1000/two"), two);
    assert.deepEqual(
      [...old.dois.keys()].sort(),
      copy.dois.map(([doi]) => doi),
    );
  });

  for (const [what, spoil] of [
    [
      "the collections of the item cannot be read",
      (item: Zotero.Item) => {
        const read = item.getCollections;
        item.getCollections = () => {
          throw new Error("Not loaded");
        };
        return () => {
          item.getCollections = read;
        };
      },
    ],
    [
      "the DOI of the item cannot be read",
      (item: Zotero.Item) => {
        const read = item.getField;
        item.getField = () => {
          throw new Error("Not loaded");
        };
        return () => {
          item.getField = read;
        };
      },
    ],
  ] as const)
    it(`a scan follows when ${what}`, async function () {
      const { papers, rows, truth, shown, settled, scans } = library;
      const { item } = papers.one;
      item.setCollections([rows.second.id]);
      item.setField("DOI", "10.1000/one-moved");
      const before = scans();
      let restore = () => {};
      // The item is spoilt while the plugin hears the notice, not while Zotero saves.
      const observer = Zotero.Notifier.registerObserver(
        {
          notify: () => {
            restore();
            restore = spoil(item);
          },
        },
        ["item"],
        "steady-marks-spoil",
        1,
      );
      const after = Zotero.Notifier.registerObserver(
        { notify: () => restore() },
        ["item"],
        "steady-marks-restore",
        1000,
      );
      try {
        await item.saveTx();
      } finally {
        restore();
        Zotero.Notifier.unregisterObserver(observer);
        Zotero.Notifier.unregisterObserver(after);
      }
      await settled();
      assert.isAbove(scans(), before, "the libraries were scanned");
      assert.deepEqual(shown(), truth());
      assert.deepEqual(itemsOf("10.1000/one-moved"), [item.id]);
      await library.equalsScan(what);
    });

  for (const what of ["a new", "a restored"] as const)
    it(`a scan follows when the lookup of ${what} item throws`, async function () {
      const { paper, papers, settled, scans } = library;
      const { get } = Zotero.Items;
      const restored = papers.one.item;
      if (what === "a restored") {
        await trashTx(restored);
        await settled();
        assert.isUndefined(itemsOf("10.1000/one"));
      }
      const before = scans();
      const observers = [
        // The lookup throws while the plugin hears the notice.
        Zotero.Notifier.registerObserver(
          {
            notify: (_event, _type, ids) => {
              Zotero.Items.get = ((id: number) => {
                if ((ids as number[]).includes(id))
                  throw new Error("Not loaded");
                return (get as (id: number) => unknown).call(Zotero.Items, id);
              }) as unknown as typeof get;
            },
          },
          ["item"],
          "steady-marks-spoil",
          1,
        ),
        Zotero.Notifier.registerObserver(
          {
            notify: () => {
              Zotero.Items.get = get;
            },
          },
          ["item"],
          "steady-marks-restore",
          1000,
        ),
      ];
      let item: Zotero.Item;
      try {
        if (what === "a new") ({ item } = await paper("10.1000/one-new"));
        else {
          item = restored;
          item.deleted = false;
          await item.saveTx();
        }
      } finally {
        Zotero.Items.get = get;
        for (const id of observers) Zotero.Notifier.unregisterObserver(id);
      }
      await settled();
      assert.deepEqual(
        itemsOf(what === "a new" ? "10.1000/one-new" : "10.1000/one"),
        [item.id],
      );
      assert.isAbove(scans(), before, "the libraries were scanned");
      await library.equalsScan(what);
    });

  it("a notice while a scan is under way waits for it, and the scan holds its change", async function () {
    const { rows, paper, papers, truth, shown, settled } = library;
    const { getAll } = Zotero.Items;
    const entered = deferred();
    const release = deferred();
    Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
      const ids = await getAll.apply(Zotero.Items, args);
      entered.resolve();
      await release.promise;
      return ids;
    }) as typeof getAll;
    const build = access.rebuildTrackerLibraryIndex();
    try {
      await entered.promise;
      Zotero.Items.getAll = getAll;
      await paper("10.1000/during", [rows.second]);
      await trashTx(papers.one.item);
      assert.equal(access.trackerLibraryIndex().kind, "pending");
    } finally {
      Zotero.Items.getAll = getAll;
      release.resolve();
      await build;
    }
    await settled();
    assert.lengthOf(itemsOf("10.1000/during")!, 1);
    assert.isUndefined(itemsOf("10.1000/one"));
    assert.deepEqual(shown(), truth());
    await library.equalsScan("a change during the scan");
  });
});
