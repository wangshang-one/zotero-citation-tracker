import { assert } from "chai";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";

const live = liveFixtures();

describe("D31 linked collection lookup at scale in Zotero 11", function () {
  this.timeout(60_000);

  afterEach(live.cleanup);

  it("measures a whole look and an only look on a large real collection", async function () {
    const look = zoteroPapers().look;
    // Bulk fixture and cleanup stay in a disposable group library.
    const group = await live.group();
    const collection = await live.collection("D31 scale", group.libraryID);
    const link =
      Zotero.URI.getLibraryPath(group.libraryID) +
      "/collections/" +
      collection.key;
    const expected: string[] = [];
    const setupStart = performance.now();
    await Zotero.DB.executeTransaction(async () => {
      for (let index = 0; index < 5000; index++) {
        const item = new Zotero.Item("journalArticle");
        item.libraryID = group.libraryID;
        item.setField("title", "D31 scale paper " + index);
        item.addToCollection(collection.id);
        await item.save({ skipNotifier: true, skipSelect: true });
        expected.push(pathOf(item));
        // Reserve the remainder of the minute for commit, lookup and cleanup.
        if (performance.now() - setupStart >= 40_000) break;
      }
    });
    const setupMs = performance.now() - setupStart;
    assert.isAtLeast(
      expected.length,
      1000,
      `Seeded in ${setupMs.toFixed(0)} ms`,
    );
    assert.lengthOf(collection.getChildItems(true), expected.length);
    const target = expected.at(-1)!;

    const wholeStart = performance.now();
    const whole = look([], [link]);
    const wholeMs = performance.now() - wholeStart;
    const onlyStart = performance.now();
    const only = look([target], [link], [target]);
    const onlyMs = performance.now() - onlyStart;
    const measurement = `D31 Zotero: ${expected.length}/5000 papers, seed and commit ${setupMs.toFixed(0)} ms, whole ${wholeMs.toFixed(1)} ms, only ${onlyMs.toFixed(1)} ms`;
    console.log(measurement);
    Zotero.debug(measurement);

    const linked = whole.linked.get(link);
    assert.isArray(linked);
    assert.sameMembers([...linked!], expected);
    assert.deepEqual(only.linked.get(link), [target]);
    assert.deepEqual(only.places.get(target), { kind: "here" });
    assert.isBelow(wholeMs, 4000, measurement);
    assert.isBelow(onlyMs, 1500, measurement);
  });
});
