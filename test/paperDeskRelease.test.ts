import { assert } from "chai";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  acts,
  logText,
  savePoint,
  explicitMembers,
  requireProposal,
} from "./paperDataFixtures";
import {
  C,
  D,
  cleanupDesk,
  deskFixture,
  libraryPaper,
} from "./paperDeskFixtures";
import { gate, within } from "./paperServiceFixtures";

const extra = { key: "LLLL3333", md5: "c".repeat(32) };

describe("Paper desk: release only the drawn item membership", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  it("writes the original paper selection to its dataset after the open dataset changes", async function () {
    const f = await deskFixture();
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Other dataset",
    });
    f.papers.set(C, libraryPaper("No PDF", []));
    f.papers.set(D, libraryPaper("Two PDFs", [PDF.key, PDF2.key]));
    const proposal = requireProposal(
      await f.desk.propose(f.displayed(), { papers: [C, D] }),
    );
    assert.deepEqual(
      proposal.papers.map(({ pdfs }) => pdfs),
      [0, 2],
    );
    proposal.papers[0].ticked = true;
    proposal.papers[1].ticked = false;
    f.desk.openDataset(second);
    await f.settled();
    const before = (await acts(f.env)).length;
    assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
    assert.lengthOf(await acts(f.env), before + 1);
    assert.deepEqual(
      (await acts(f.env)).at(-1)!.entries.map(({ body }) => body),
      [{ state: "in" }],
    );
    assert.sameMembers(
      (await f.store.papersOf(f.dataset)).map(({ paper }) => paper),
      [A, B, C],
    );
    assert.isEmpty(await f.store.papersOf(second));
    assert.equal(f.displayed().object, second);
  });

  it("adding an already selected item leaves the log unchanged", async function () {
    const f = await deskFixture();
    const proposal = requireProposal(
      await f.desk.propose(f.displayed(), { papers: [A] }),
    );
    assert.isTrue(proposal.papers[0].ticked);
    const before = await logText(f.env);
    assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
    assert.equal(await logText(f.env), before);
  });

  it("a proposal begun before a removal cannot bring the paper back", async function () {
    const f = await deskFixture();
    const original = f.displayed();
    const paused = gate();
    const lookup = f.partsForDesk.library.paper;
    let held = false;
    f.partsForDesk.library.paper = async (paper) => {
      const answer = await lookup(paper);
      if (paper === A && !held) {
        held = true;
        await paused.hold();
      }
      return answer;
    };
    const pending = f.desk.propose(original, { papers: [A] });
    try {
      await paused.entered();
      assert.deepEqual(await f.desk.takeOut(original, A), { kind: "saved" });
    } finally {
      paused.release();
      await Promise.allSettled([pending]);
    }
    const proposal = await pending;
    const before = await logText(f.env);
    if (proposal !== "changed") {
      const drawn = requireProposal(proposal);
      assert.equal(drawn.membership, original.membership);
      assert.deepEqual(await f.desk.add(drawn), { kind: "changed" });
    }
    await f.settled();
    assert.equal(await logText(f.env), before);
    assert.deepEqual((await f.store.membership(f.dataset)).out.papers, [A]);
    assert.deepEqual(explicitMembers(f.store.readings("Codex").members()), [
      { paper: B, always: false },
    ]);
  });

  it("old point membership cannot undo a later exclusion, even with another dataset open", async function () {
    const f = await deskFixture();
    const [row] = (await savePoint(f.store)).rows;
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Second",
    });
    await f.settled();
    assert.deepEqual(await f.desk.takeOut(f.displayed(), row.object), {
      kind: "saved",
    });
    await f.settled();
    const oldOut = f.displayed();
    assert.deepEqual(await f.desk.putBack(oldOut, row.object), {
      kind: "saved",
    });
    await f.settled();
    assert.deepEqual(await f.desk.takeOut(f.displayed(), row.object), {
      kind: "saved",
    });
    f.desk.openDataset(second);
    await f.settled();
    const frozen = await logText(f.env);
    assert.deepEqual(await f.desk.putBack(oldOut, row.object), {
      kind: "changed",
    });
    assert.equal(await logText(f.env), frozen);
    assert.deepEqual((await f.store.membership(f.dataset)).out.points, [row]);
    assert.isEmpty((await f.store.membership(second)).out.points);
  });

  it("failed and hanging Zotero questions cannot approve a paper and a hanging hash does not delay Add", async function () {
    const f = await deskFixture({ limit: 500 });
    const fail = "users/7/items/NNNN5555";
    const hang = "users/7/items/PPPP6666";
    f.papers.set(fail, libraryPaper("Known address with failed metadata"));
    f.papers.set(hang, libraryPaper("Known address with hanging metadata"));
    f.papers.set(C, libraryPaper("Readable neighbour"));
    f.papers.set(D, libraryPaper("Hash hangs", [extra.key]));
    const lookup = f.partsForDesk.library.paper;
    f.partsForDesk.library.paper = async (paper) => {
      if (paper === fail) throw new Error("private Zotero path");
      if (paper === hang) return new Promise<never>(() => {});
      return lookup(paper);
    };
    const md5 = f.partsForDesk.text.md5;
    f.partsForDesk.text.md5 = (paper, key) =>
      paper === D ? new Promise<never>(() => {}) : md5(paper, key);
    const before = await logText(f.env);
    const proposal = requireProposal(
      await within(
        f.desk.propose(f.displayed(), { papers: [fail, hang, C, D] }),
        "proposal with unanswered papers",
      ),
    );
    assert.isNotNull(proposal);
    const [failed, hanging, neighbour, hashHang] = proposal!.papers;
    for (const unknown of [failed, hanging]) {
      assert.deepInclude(unknown, {
        snapshot: null,
        ticked: false,
        duplicateOf: null,
      });
      assert.equal(unknown.pdfs, 0);
    }
    assert.isTrue(neighbour.ticked);
    for (const known of [neighbour, hashHang]) {
      assert.isNotNull(known.snapshot);
      assert.deepEqual(known.duplicateOf, []);
    }
    assert.equal(neighbour.pdfs, 1);
    assert.equal(hashHang.pdfs, 1);
    hashHang.ticked = true;
    assert.notInclude(JSON.stringify(proposal), "private Zotero path");
    assert.equal(await logText(f.env), before);
    assert.deepEqual(await f.desk.add(proposal!), { kind: "saved" });
    assert.deepEqual(
      explicitMembers(
        f.store
          .readings("Claude")
          .members(f.dataset)
          .filter(({ paper }) => paper === D),
      ),
      [{ paper: D, always: false }],
    );
  });
});
