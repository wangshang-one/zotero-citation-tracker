import { assert } from "chai";
import { zoteroSources } from "../src/modules/paperData/zoteroDesk";

/** The collection directory that Choose papers gets from Zotero. */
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
    const tree = await zoteroSources().tree();
    const personal = tree.find(
      ({ libraryID }) => libraryID === first.libraryID,
    )!;
    assert.equal(personal.name, library.name);
    assert.deepEqual(
      personal.collections.filter(({ key }) => mine.has(key)),
      (
        [
          [first, 0],
          [last, 0],
          [earlier, 1],
          [inner, 1],
          [deepest, 2],
        ] as const
      ).map(([{ key, name }, depth]) => ({
        key,
        name,
        depth,
        papers: [],
      })),
    );
  });
});
