import { assert } from "chai";
import {
  DEFAULT_RULE,
  type PaperMember,
} from "../src/modules/paperData/contract";
import type {
  LibraryTree,
  ListedPaper,
} from "../src/modules/paperData/viewContract";
import { countTicks, groupTick, setTick, ticksOf } from "./paperChooseEntries";

import type { PaperTicks } from "./paperChooseTickContract";
const papers: ListedPaper[] = Array.from({ length: 20 }, (_, n) => ({
  paper: `${n < 15 ? "users/7" : "groups/11"}/items/${String(n).padStart(8, "0")}`,
  title: `Paper ${n}`,
  creator: "First Author",
  year: 2026,
  kind:
    n === 2
      ? "thesis"
      : [3, 7, 11, 15].includes(n)
        ? "patent"
        : n % 2
          ? "conferencePaper"
          : "journalArticle",
  doi: n % 2 === 0 ? `10.9999/choose-${n}` : null,
  pdfs: n === 4 ? [] : [{ key: "PDFK2222", name: "Full text" }],
}));
const path = (n: number) => papers[n].paper;
const paths = (...numbers: number[]) => numbers.map(path);
const [parent, child, sibling, group] = [
  "1/PARENT22",
  "1/CHILD222",
  "1/OTHER222",
  "4/PARENT22",
];
const tree: LibraryTree[] = [
  {
    libraryID: 1,
    name: "Personal",
    papers: papers.slice(0, 15),
    collections: [
      { key: "PARENT22", depth: 0, name: "Parent", papers: paths(0, 1, 2, 3) },
      { key: "CHILD222", depth: 1, name: "Child", papers: paths(2, 4, 5, 6) },
      {
        key: "OTHER222",
        depth: 0,
        name: "Other",
        papers: paths(5, 7, 8, 9, 10, 11, 12, 13),
      },
    ],
    unfiled: paths(14),
  },
  {
    libraryID: 4,
    name: "Group",
    papers: papers.slice(15),
    collections: [
      {
        key: "PARENT22",
        depth: 0,
        name: "Group parent",
        papers: paths(15, 16, 17, 18),
      },
    ],
    unfiled: paths(19),
  },
];

const blank = (): PaperTicks => ({
  links: new Set(),
  own: new Set(),
  out: new Set(),
});

const member = (n: number): PaperMember => ({
  paper: path(n),
  shown: path(n),
  by: "itself",
  always: false,
});
const before = { reads: DEFAULT_RULE, extract: ["output-power"] };

describe("C2 pure ticks and counts", function () {
  it("distinguishes linked, partial and empty rows with overlap and library-qualified keys", function () {
    let choice = blank();
    const row = (id: string) => ticksOf(tree, choice).rows.get(id);
    assert.deepEqual(row(parent), { tick: "false", ticked: 0, all: 7 });
    assert.deepEqual(row("1"), { tick: "false", ticked: 0, all: 15 });
    assert.deepEqual(row("4/unfiled"), { tick: "false", ticked: 0, all: 1 });

    choice = setTick(choice, { collection: child }, true);
    assert.deepEqual(row(child), { tick: "true", ticked: 4, all: 4 });
    assert.deepEqual(row(parent), { tick: "mixed", ticked: 4, all: 7 });
    assert.deepEqual(row(sibling), { tick: "mixed", ticked: 1, all: 8 });
    assert.deepEqual(row(group), { tick: "false", ticked: 0, all: 4 });

    choice = setTick(choice, { collection: parent }, true);
    choice = setTick(choice, { collection: group }, true);
    assert.deepEqual(row(parent), { tick: "true", ticked: 7, all: 7 });
    assert.deepEqual(row("4"), { tick: "mixed", ticked: 4, all: 5 });
    assert.sameMembers(
      [...ticksOf(tree, choice).papers],
      paths(0, 1, 2, 3, 4, 5, 6, 15, 16, 17, 18),
    );

    choice = setTick(choice, { papers: paths(2) }, false);
    assert.deepEqual(row(parent), { tick: "true", ticked: 6, all: 7 });
    assert.deepEqual(row(child), { tick: "true", ticked: 3, all: 4 });
    assert.isFalse(ticksOf(tree, choice).papers.has(path(2)));
    choice = setTick(choice, { papers: paths(2) }, true);
    assert.isTrue(ticksOf(tree, choice).papers.has(path(2)));
  });

  it("ticks a library by linking its collections and ticking its unfiled papers, and takes both away again", function () {
    const row = (ticks: PaperTicks, id: string) =>
      ticksOf(tree, ticks).rows.get(id);
    const unfiled = setTick(blank(), { papers: tree[0].unfiled }, true);
    assert.isEmpty([...unfiled.links], "unfiled papers are never linked");
    assert.deepEqual(row(unfiled, "1/unfiled"), {
      tick: "true",
      ticked: 1,
      all: 1,
    });
    assert.deepEqual(row(unfiled, "1"), { tick: "mixed", ticked: 1, all: 15 });

    let whole = unfiled;
    for (const collection of [parent, sibling])
      whole = setTick(whole, { collection }, true);
    assert.deepEqual(row(whole, "1"), { tick: "true", ticked: 15, all: 15 });
    assert.deepEqual(row(whole, "4"), { tick: "false", ticked: 0, all: 5 });

    let cleared = setTick(whole, { papers: tree[0].unfiled }, false);
    for (const collection of [parent, sibling])
      cleared = setTick(cleared, { collection }, false);
    assert.isEmpty([...cleared.links]);
    assert.deepEqual(row(cleared, "1"), { tick: "false", ticked: 0, all: 15 });

    // Every paper ticked by hand links nothing, so the library stays partial.
    const byHand = setTick(
      blank(),
      { papers: tree[0].papers.map(({ paper }) => paper) },
      true,
    );
    assert.deepEqual(row(byHand, "1"), { tick: "mixed", ticked: 15, all: 15 });
  });

  it("unlinks link-only papers, keeps individual and kept papers, and applies a bulk tick only to its input", function () {
    const original = blank();
    const linked = setTick(original, { collection: parent }, true);
    const individual = setTick(linked, { papers: paths(1, 14, 19) }, true);
    const known = [member(2), { ...member(3), by: "link" as const }];
    const unlinked = setTick(individual, { collection: parent }, false);
    assert.sameMembers(
      [...ticksOf(tree, unlinked, known).papers],
      paths(1, 2, 14, 19),
    );
    assert.isEmpty([...unlinked.links]);
    assert.isEmpty([...original.links], "does not mutate earlier choices");
    assert.deepEqual(ticksOf(tree, unlinked, known).rows.get("1/unfiled"), {
      tick: "true",
      ticked: 1,
      all: 1,
    });

    const shown = { papers: paths(1, 3, 5, 17) };
    const bulk = setTick(unlinked, shown, true);
    assert.isEmpty([...bulk.links], "a head tick links nothing");
    assert.sameMembers(
      [...ticksOf(tree, bulk, known).papers],
      paths(1, 2, 3, 5, 14, 17, 19),
    );
    assert.sameMembers(
      [...ticksOf(tree, setTick(bulk, shown, false), known).papers],
      paths(2, 14, 19),
    );
  });

  it("counts the ticked, those that are in, and those that the changed rule opens", function () {
    const ticked = new Set(papers.map(({ paper }) => paper));
    assert.deepEqual(countTicks(papers, ticked, before, {}, [member(0)]), {
      ticked: 20,
      known: 1,
      opened: 0,
      data: { more: 0, toRead: 0, covered: 0 },
    });
    const reads = { kinds: [...DEFAULT_RULE.kinds, "thesis"], withDoi: false };
    const members = [member(0), member(2)];
    assert.deepInclude(countTicks(papers, ticked, before, { reads }, members), {
      ticked: 20,
      known: 2,
      opened: 1,
    });
    assert.equal(
      countTicks(
        papers,
        ticked,
        before,
        { reads },
        members,
        undefined,
        new Set(paths(2)),
      ).opened,
      0,
      "a duplicate is not opened",
    );
  });

  it("neither ticks nor counts what cannot have a tick, and keeps what was ticked", function () {
    const ticks = setTick(
      setTick(blank(), { papers: paths(14) }, true),
      { collection: parent },
      true,
    );
    const some = new Set(paths(0, 1, 4));
    const { papers: ticked, rows } = ticksOf(tree, ticks, [], undefined, some);
    assert.sameMembers([...ticked], paths(0, 1, 4));
    assert.deepInclude(rows.get(parent), { tick: "true", ticked: 3, all: 3 });
    assert.deepInclude(rows.get("1/unfiled"), { ticked: 0, all: 0 });
    assert.isTrue(ticksOf(tree, ticks).papers.has(path(14)));
  });

  it("counts a field only when every result has it and treats no laser result as complete", function () {
    const duration = "pulse-duration";
    const energy = "pulse-energy";
    const chosen = [duration, energy];
    const counts = countTicks(
      papers,
      new Set(paths(0, 2, 8, 12, 14, 16)),
      before,
      { extract: chosen },
      [0, 2, 8, 12, 14].map(member),
      {
        rows: [
          { paper: path(0), known: { [duration]: "found", [energy]: "found" } },
          { paper: path(0), known: { [duration]: "found" } },
          { paper: path(2), known: {} }, // excluded by the rule
          {
            paper: path(8),
            known: { [duration]: "not-reported", [energy]: "empty" },
          },
          { paper: path(12), known: {} },
        ],
        papers: [
          ...[0, 2, 8, 12].map((n) => ({
            paper: path(n),
            state: "results" as const,
          })),
          { paper: path(14), state: "nothing" },
          { paper: path(16), state: "to-read" },
        ],
      },
    );
    assert.deepEqual(counts.data, { more: 2, toRead: 2, covered: 2 });
    assert.equal(groupTick(chosen, []), "false");
    assert.equal(groupTick(chosen, [energy]), "mixed");
    assert.equal(groupTick(chosen, chosen), "true");
    assert.equal(groupTick(["gain-medium", "geometry"], []), "mixed");
    assert.equal(groupTick(["operation-mode", "gain-medium"], []), "true");
  });

  it("computes a bulk tick and the projection of 5,000 papers within the interactive budget", function () {
    const large = Array.from({ length: 5000 }, (_, n) => ({
      ...papers[0],
      paper: `users/7/items/${String(n).padStart(8, "0")}`,
    }));
    const shown = large.map(({ paper }) => paper);
    const fixture = [
      {
        libraryID: 1,
        name: "Personal",
        papers: large,
        collections: [
          { key: "PARENT22", name: "Large", depth: 0, papers: shown },
        ],
        unfiled: [],
      },
    ];
    const elapsed: number[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const start = performance.now();
      const choice = setTick(blank(), { papers: shown }, true);
      const view = ticksOf(fixture, choice);
      elapsed.push(performance.now() - start);
      assert.equal(view.papers.size, 5000);
      assert.deepEqual(view.rows.get(parent), {
        tick: "mixed",
        ticked: 5000,
        all: 5000,
      });
    }
    assert.isBelow(
      Math.min(...elapsed),
      1000,
      "one of three runs meets the one-second budget",
    );
  });
});
