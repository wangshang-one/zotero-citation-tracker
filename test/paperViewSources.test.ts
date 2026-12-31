import { assert } from "chai";
import { zoteroSources } from "../src/modules/paperData/zoteroDesk";
import { paneOf } from "./libraryTabs";

/** What `add-papers` offers, from the collections and the main window of the real Zotero. */
describe("The view of the data: where papers come from", function () {
  this.timeout(60_000);
  const made: { eraseTx(): Promise<unknown> }[] = [];

  afterEach(async function () {
    for (const one of made.splice(0).reverse()) await one.eraseTx();
  });

  async function collection(name: string, parent?: Zotero.Collection) {
    const { userLibraryID: libraryID } = Zotero.Libraries;
    const one = new Zotero.Collection({
      libraryID,
      name,
      ...(parent && { parentID: parent.id }),
    });
    await one.saveTx();
    // Zotero erases the collections in one that is erased.
    if (!parent) made.push(one);
    return one;
  }
  async function item(type: "journalArticle" | "note", title: string) {
    const one = new Zotero.Item(type);
    if (type === "note") one.setNote(title);
    else one.setField("title", title);
    await one.saveTx();
    made.push(one);
    return one;
  }
  const pathOf = ({ libraryID, key }: Zotero.Item) =>
    `${Zotero.URI.getLibraryPath(libraryID)}/items/${key}`;

  it("gives the collections with their depth in the order of Zotero, without those in the trash", async function () {
    // Made in another order than that of their names.
    const last = await collection("Source fixture Z");
    const inner = await collection("Source fixture 2", last);
    const deepest = await collection("Source fixture 3", inner);
    const earlier = await collection("Source fixture 1", last);
    const first = await collection("Source fixture A");
    const trashed = await collection("Source fixture B");
    trashed.deleted = true;
    await trashed.saveTx();
    const mine = new Set(
      [last, inner, deepest, earlier, first, trashed].map(({ key }) => key),
    );
    const library = Zotero.Libraries.get(first.libraryID);
    if (!library) throw new Error("The test library is unavailable");
    assert.deepEqual(
      zoteroSources()
        .collections()
        .filter(({ key }) => mine.has(key)),
      (
        [
          [first, 0],
          [last, 0],
          [earlier, 1],
          [inner, 1],
          [deepest, 2],
        ] as const
      ).map(([{ libraryID, key, name }, depth]) => ({
        libraryID,
        library: library.name,
        key,
        name,
        depth,
      })),
    );
  });

  it("gives the regular items that are chosen in the main window now", async function () {
    const papers = [
      await item("journalArticle", "Source fixture one"),
      await item("journalArticle", "Source fixture two"),
    ];
    const note = await item("note", "Source fixture note");
    const { libraryView } = paneOf(Zotero.getMainWindow());
    const sources = zoteroSources();
    const selected = () => sources.selected();
    try {
      await libraryView.selectItems([...papers, note].map(({ id }) => id));
      assert.lengthOf(libraryView.itemsView.getSelectedItems(), 3);
      assert.sameMembers(selected(), papers.map(pathOf));
      await libraryView.selectItems([papers[1].id]);
      assert.deepEqual(selected(), [pathOf(papers[1])]);
    } finally {
      libraryView.itemsView.selection.clearSelection();
    }
    assert.isEmpty(selected());
  });
});
