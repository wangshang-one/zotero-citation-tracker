import { assert } from "chai";
import type {
  LibraryTree,
  ListedPaper,
} from "../src/modules/paperData/viewContract";
import {
  chooseFixtures,
  count,
  grid,
  hasPaper,
  papersShown,
  search,
  tick,
  tickOf,
} from "./paperChooseFixture";
import { keyboard } from "./keyboard";
import { until } from "./paperViewFixture";

const fx = chooseFixtures();

describe("C2 virtualized list at scale", function () {
  this.timeout(25_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("draws, ticks a branch, and searches 5,000 papers across 300 collections within one second per interaction", async function () {
    const f = await fx.setup();
    // Keep inserts and disk latency outside the interaction budget. Only the Zotero
    // inventory is authored, so the desk still builds its own proposals.
    const papers: ListedPaper[] = Array.from({ length: 5000 }, (_, n) => {
      const index = String(n).padStart(5, "0");
      return {
        paper: `users/7/items/CCC${index}`,
        title: `${n === 0 ? "Quartz" : "Scale"} paper ${index}`,
        kind: "journalArticle",
        year: 2026,
        creator: "Fixture",
        doi: null,
        pdfs: [{ key: "PDF" + index, name: "paper.pdf" }],
      };
    });
    const libraryID = Zotero.Libraries.userLibraryID;
    const collections: LibraryTree["collections"] = [];
    const addCollection = (depth: number) => {
      const n = collections.length + 1;
      const key =
        "CLL" +
        n
          .toString(8)
          .padStart(5, "0")
          .replace(/\d/g, (digit) => String(Number(digit) + 2));
      const row = {
        key,
        name: `Collection ${n}`,
        depth,
        papers: [] as string[],
      };
      collections.push(row);
      return row;
    };
    const branches = [10, 9, 8].map((branchesWithNineLeaves) => {
      const start = collections.length;
      const root = addCollection(0);
      for (let branch = 0; branch < 10; branch++) {
        addCollection(1);
        const leaves = branch < branchesWithNineLeaves ? 9 : 8;
        for (let n = 0; n < leaves; n++) addCollection(2);
      }
      return { root, rows: collections.slice(start) };
    });
    assert.lengthOf(collections, 300);
    assert.lengthOf(
      branches[0].rows,
      101,
      "the first root has 100 descendants",
    );
    for (const [n, { paper }] of papers.entries()) {
      const slot = n % collections.length;
      collections[slot].papers.push(paper);
      if (n % 20 === 0)
        collections[(slot + 1) % collections.length].papers.push(paper);
    }
    const prefix = Zotero.URI.getLibraryPath(libraryID) + "/collections/";
    const linkedPapers = new Map(
      collections.map((row, n) => {
        let end = n + 1;
        while (end < collections.length && collections[end].depth > row.depth)
          end++;
        return [
          prefix + row.key,
          [
            ...new Set(
              collections.slice(n, end).flatMap(({ papers }) => papers),
            ),
          ],
        ];
      }),
    );
    const indexed = new Map(papers.map((one) => [one.paper, one]));
    const desk = f.makeDesk((parts) => ({
      ...parts,
      fromInventory: true,
      library: {
        ...parts.library,
        async paper(path) {
          const listed = indexed.get(path);
          return listed
            ? {
                kind: listed.kind,
                snapshot: {
                  title: listed.title,
                  year: listed.year,
                  firstAuthor: listed.creator,
                  doi: listed.doi,
                },
                authors: [listed.creator],
                pdfs: listed.pdfs.map((pdf) => ({ ...pdf, added: "" })),
                sameDoi: [],
              }
            : parts.library.paper(path);
        },
        look(paths, collections, only) {
          const limited = only && new Set(only);
          const linked = new Map(
            collections.map((path) => [
              path,
              (linkedPapers.get(path) ?? []).filter(
                (paper) => !limited || limited.has(paper),
              ),
            ]),
          );
          const places = new Map(
            [...paths, ...[...linked.values()].flat()]
              .filter((path) => indexed.has(path))
              .map((path) => [path, { kind: "here" as const }]),
          );
          return { linked, places };
        },
      },
    }));
    let started = -1;
    const sources = {
      ...f.sources,
      async tree() {
        const inventory = [
          {
            libraryID,
            name: "Large library",
            papers,
            collections,
            unfiled: [],
          },
        ];
        if (started < 0) started = performance.now();
        return inventory;
      },
    };
    const { page, answer } = await f.choose({ desk, sources });
    await until(
      () => hasPaper(page, papers[0].paper),
      "virtual list has drawn its first rows",
    );
    const headTop = () =>
      page.all('[role="columnheader"]', grid(page))[0].getBoundingClientRect()
        .top;
    const beforeScroll = headTop();
    assert.isAtLeast(started, 0);
    assert.isBelow(
      performance.now() - started,
      1000,
      "draw from inventory delivery",
    );
    assert.isBelow(
      papersShown(page).length,
      150,
      "draws only a viewport and overscan",
    );
    assert.equal(count(page, "ticked"), 0);
    const bulkStart = performance.now();
    page.press(page.act("tick-shown"));
    await until(
      () => count(page, "ticked") === 5000,
      "tick includes all virtual rows",
    );
    assert.isBelow(
      performance.now() - bulkStart,
      1000,
      "tick the full virtual list",
    );
    const scroll = page.scrollerOf(hasPaper(page, papers[0].paper));
    scroll.scrollTop = scroll.scrollHeight;
    await until(
      () => hasPaper(page, papers.at(-1)!.paper),
      "last paper is rendered after scrolling",
    );
    assert.equal(
      tickOf(hasPaper(page, papers.at(-1)!.paper)),
      "true",
      "a row that was offscreen is ticked",
    );
    assert.isBelow(papersShown(page).length, 150);
    assert.closeTo(headTop(), beforeScroll, 1, "the head stays put");
    assert.isFalse(Boolean(hasPaper(page, papers[0].paper)));

    page.press(page.act("tick-shown"));
    await until(
      () => count(page, "ticked") === 0,
      "the whole-list selection clears",
    );
    const branch = branches[0].root;
    const branchRow = () =>
      page.one(`[data-collection="${libraryID}/${branch.key}"]`);
    const distinct = linkedPapers.get(prefix + branch.key)!.length;
    assert.isBelow(
      distinct,
      branches[0].rows.flatMap(({ papers }) => papers).length,
      "overlapping collections share papers",
    );
    const tickStart = performance.now();
    tick(page, branchRow());
    await until(
      () =>
        count(page, "ticked") === distinct &&
        tickOf(branchRow()) === "true" &&
        page.acts("add").some((button) => page.usable(button)),
      "the 100-descendant branch is projected and can be added",
    );
    assert.isBelow(performance.now() - tickStart, 1000, "tick the branch");

    search(page).focus();
    const press = keyboard(page.win);
    const searchStart = performance.now();
    press("q", 81);
    await until(
      () =>
        search(page).value === "q" &&
        papersShown(page).length === 1 &&
        hasPaper(page, papers[0].paper),
      "a single typed letter filters the large library",
    );
    assert.isBelow(
      performance.now() - searchStart,
      1000,
      "filter on a keystroke",
    );
    assert.equal(tickOf(hasPaper(page, papers[0].paper)), "true");
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });
});
