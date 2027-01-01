import { assert } from "chai";
import type { PapersAnswer } from "../src/modules/paperData/serviceContract";
import { A } from "./paperDataFixtures";
import { tool } from "./paperServiceFixtures";
import { live, wireLinks, words } from "./paperLinksWireFixtures";
import { root } from "./paperLinksFixtures";

describe("D31 five thousand papers in one linked collection", function () {
  this.timeout(20_000);

  afterEach(live.cleanup);

  it("measures a bulk list and limits each look for a single page to that paper", async function () {
    const f = await wireLinks();
    const template = f.inventory.get(A)!;
    // Authored inventory keeps this case about lookup and serialization costs.
    // Timing excludes Zotero/PDF worker I/O and fixture setup.
    for (let index = f.inventory.size; index < 5000; index++) {
      const key = "LK" + String(index).padStart(6, "0");
      f.inventory.set("users/7/items/" + key, {
        ...template,
        pdfs: [],
        snapshot: { ...template.snapshot, title: "Linked scale paper " + key },
      });
    }
    f.state.members = [...f.inventory.keys()];
    f.calls.length = 0;
    const listStart = performance.now();
    const response = await f.send("list_papers");
    const listMs = performance.now() - listStart;
    const { papers } = tool<PapersAnswer>(response);
    assert.lengthOf(papers, 5000);
    assert.equal(new Set(papers.map(({ paper }) => paper)).size, 5000);
    const listLooks = f.calls.filter(({ collections }) =>
      collections.includes(root),
    );
    assert.isAtLeast(
      listLooks.length,
      2,
      "assembly and release each look at links",
    );
    assert.isAtMost(
      listLooks.length,
      4,
      "a bounded number of bulk looks, independent of paper count",
    );
    for (const { collections } of listLooks)
      assert.deepEqual(collections, [root]);

    f.calls.length = 0;
    f.accesses.paper.length = 0;
    const pageStart = performance.now();
    const page = await f.read();
    const pageMs = performance.now() - pageStart;
    assert.include(page.body, words);
    const pageLooks = f.calls.filter(({ collections }) =>
      collections.includes(root),
    );
    assert.isAtLeast(
      pageLooks.length,
      2,
      "request and release each look at links",
    );
    for (const { collections, only } of pageLooks) {
      assert.deepEqual(collections, [root]);
      assert.deepEqual(
        only,
        [A],
        "a page never enumerates the linked collection",
      );
    }
    assert.deepEqual([...new Set(f.accesses.paper)], [A]);
    const measurement = `5000 linked papers, list ${listMs.toFixed(0)} ms, page ${pageMs.toFixed(0)} ms`;
    console.log(measurement);
    // Broad ceilings allow CPU contention; the look-scope assertions detect
    // excess work even on hardware that can stay within the timing budget.
    assert.isBelow(listMs, 6000, measurement);
    assert.isBelow(pageMs, 2500, measurement);
  });
});
