import { assert } from "chai";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  acts,
  logText,
  now,
  point,
  savePoint,
  submission,
} from "./paperDataFixtures";
import {
  C,
  D,
  cleanupDesk,
  deskFixture,
  libraryPaper,
} from "./paperDeskFixtures";
import { gate, latch, within } from "./paperServiceFixtures";

const E = "users/7/items/GGGG7777";
const F = "users/7/items/HHHH8888";
const G = "users/7/items/JJJJ9999";
const H = "users/7/items/KKKK2222";
const extra = { key: "LLLL3333", md5: "c".repeat(32) };

describe("Paper desk: release only the drawn membership and files", function () {
  this.timeout(60_000);

  afterEach(cleanupDesk);

  it("writes one act for the exact checked proposal even when Zotero and the open dataset change", async function () {
    const f = await deskFixture();
    await savePoint(f.store);
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Second",
    });
    await f.store.setMembers(second, [
      { of: B, body: { state: "in", pdfs: [PDF] } },
    ]);
    await f.store.setMembers(f.dataset, [{ of: E, body: { state: "out" } }]);
    f.papers.set(B, libraryPaper("Existing and unticked"));
    f.papers.set(C, libraryPaper("New, one PDF"));
    f.papers.set(D, libraryPaper("New, two PDFs", [PDF.key, PDF2.key]));
    f.papers.set(E, libraryPaper("Previously out"));
    f.papers.set(F, { ...libraryPaper("Duplicate"), sameDoi: [A] });
    f.papers.set(G, libraryPaper("New PDF later trashed"));
    f.papers.set(H, libraryPaper("No readable bytes", [extra.key]));
    f.papers.set(
      A,
      libraryPaper("Existing with new ticks", [PDF.key, PDF2.key]),
    );
    f.hashes.set(PDF2.key, PDF2.md5);
    const seen = [A, B, C, D, E, F, G, H];
    f.partsForDesk.papersIn = async () => [...seen];
    await f.settled();
    const before = await logText(f.env);
    const number = (await acts(f.env)).length;
    const proposal = await f.desk.propose(f.displayed(), {
      collection: { libraryID: 1, key: "Collection" },
    });
    if (!proposal) throw new Error("Expected a proposal");
    assert.equal(await logText(f.env), before, "preview writes no entries");
    assert.equal(
      proposal.membership,
      (await f.store.membership(f.dataset)).state,
    );
    assert.deepEqual(
      proposal.papers.map(({ paper }) => paper),
      seen,
    );
    const [a, b, c, d, e, duplicate, g, unreadable] = proposal.papers;
    assert.deepInclude(a, { now: "in", ticked: true });
    assert.deepEqual(
      a.pdfs.map(({ ticked }) => ticked),
      [true, false],
    );
    assert.deepInclude(c, { now: "new", ticked: true });
    assert.deepInclude(c.pdfs[0], { ...PDF, ticked: true, otherFile: false });
    assert.deepEqual(
      d.pdfs.map(({ ticked }) => ticked),
      [false, false],
    );
    assert.deepInclude(e, { now: "out", ticked: false });
    assert.isFalse(e.pdfs[0].ticked);
    assert.deepEqual(duplicate.duplicateOf, [A]);
    assert.isFalse(duplicate.ticked);
    assert.deepInclude(unreadable.pdfs[0], { md5: null, ticked: false });

    a.pdfs[0].ticked = false;
    a.pdfs[1].ticked = true;
    b.ticked = false;
    d.pdfs[1].ticked = true;
    e.ticked = true;
    unreadable.ticked = false;
    assert.equal(g.pdfs[0].md5, PDF.md5);
    // Library answers now describe a changed file, a newly attached file, and a trashed attachment.
    f.hashes.set(PDF.key, extra.md5);
    f.papers.get(C)!.pdfs.push({ key: extra.key, name: "Never shown" });
    f.papers.get(G)!.pdfs = [];
    seen.push("users/7/items/MMMM4444");
    f.desk.openDataset(second);
    await f.settled();
    f.partsForDesk.library.paper = async () => {
      throw new Error("Add must use the proposal");
    };
    f.partsForDesk.text.md5 = async () => {
      throw new Error("Add must use the drawn MD5");
    };

    assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
    const expected = [
      { paper: A, pdfs: [PDF2] },
      { paper: B, pdfs: [PDF] },
      { paper: C, pdfs: [PDF] },
      { paper: D, pdfs: [PDF2] },
      { paper: G, pdfs: [PDF] },
      { paper: E, pdfs: [] },
    ];
    const members = await f.store.membership(f.dataset);
    assert.sameDeepMembers(members.papers, expected);
    assert.isEmpty(members.out.papers);
    const port = f.store.readings("Claude");
    assert.sameDeepMembers(port.members(f.dataset), expected);
    assert.deepEqual(port.members(second), [{ paper: B, pdfs: [PDF] }]);
    assert.sameMembers(
      port.members().map(({ paper }) => paper),
      expected.map(({ paper }) => paper),
    );
    assert.notEqual(
      port.members(f.dataset).find(({ paper }) => paper === C)!.pdfs[0].md5,
      f.hashes.get(PDF.key),
    );
    const after = await acts(f.env);
    assert.lengthOf(after, number + 1);
    assert.lengthOf(after.at(-1)!.entries, 5);
    for (const entry of after.at(-1)!.entries)
      assert.isTrue(
        (await f.store.history(entry.object)).some(
          (item) => "id" in item && item.id === entry.id,
        ),
      );
    const grantLog = await logText(f.env);
    for (const [paper, attempted, reason] of [
      [C, { ...PDF, md5: extra.md5 }, "other-pdf"],
      [C, extra, "other-pdf"],
      [G, PDF, "not-a-member"],
    ] as const) {
      const value = point();
      value.values["output-power"].place!.pdf = attempted;
      const current = now();
      current.pages[0].pdf = attempted;
      current.admitted = () =>
        f.partsForDesk.library.still(paper, [attempted.key]);
      const answer = await port.submit(
        submission([value], "file " + attempted.key, paper),
        current,
      );
      if (answer.kind !== "refused")
        assert.fail("A newly added, replaced or trashed file was admitted");
      assert.include(
        answer.faults.map((fault) => fault.reason),
        reason,
      );
    }
    assert.equal(await logText(f.env), grantLog);
    await f.settled();
    assert.equal(f.displayed().object, second);
  });

  it("refuses a tick without readable bytes and leaves identical grants unwritten", async function () {
    const f = await deskFixture();
    f.papers.set(C, libraryPaper("Unreadable", [extra.key]));
    const same = await f.desk.propose(f.displayed(), { papers: [A] });
    const before = await logText(f.env);
    assert.deepEqual(await f.desk.add(same!), { kind: "saved" });
    assert.equal(await logText(f.env), before);
    const proposal = (await f.desk.propose(f.displayed(), { papers: [C] }))!;
    proposal.papers[0].ticked = true;
    proposal.papers[0].pdfs[0].ticked = true;
    assert.deepEqual(await f.desk.add(proposal), { kind: "refused" });
    assert.equal(await logText(f.env), before);
    assert.deepEqual(f.store.readings("Claude").members(f.dataset), [
      { paper: A, pdfs: [PDF] },
      { paper: B, pdfs: [PDF] },
    ]);
  });

  for (const tick of [false, true]) {
    it(
      "grants exactly what is ticked when the named PDF was replaced, tick = " +
        tick,
      async function () {
        const f = await deskFixture();
        const before = await acts(f.env);
        const membership = await f.store.membership(f.dataset);
        f.hashes.set(PDF.key, extra.md5);
        const proposal = (await f.desk.propose(f.displayed(), {
          papers: [A],
        }))!;
        const [paper] = proposal.papers;
        assert.deepInclude(paper, { now: "in", ticked: true, duplicateOf: [] });
        assert.deepInclude(paper.pdfs[0], {
          key: PDF.key,
          md5: extra.md5,
          otherFile: true,
          ticked: false,
        });
        if (tick) paper.pdfs[0].ticked = true;
        assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
        // Restoring the old bytes must not restore authority to read them.
        f.hashes.set(PDF.key, PDF.md5);
        const fromPort = f.store.readings("Claude").members(f.dataset);
        const expected = [
          { paper: A, pdfs: tick ? [{ ...PDF, md5: extra.md5 }] : [] },
          { paper: B, pdfs: [PDF] },
        ];
        assert.deepEqual(fromPort, expected);
        const after = await f.store.membership(f.dataset);
        assert.deepEqual(after.papers, expected);
        assert.notEqual(after.state, membership.state);
        assert.lengthOf(await acts(f.env), before.length + 1);
      },
    );
  }

  it("returns every PDF in a proposal while hashing at most eight concurrently", async function () {
    const f = await deskFixture({ limit: 5000 });
    const keys = Array.from(
      { length: 10 },
      (_, index) => "ZZZZ" + (2222 + index),
    );
    f.papers.set(C, libraryPaper("Many PDFs", keys));
    const reached = latch();
    const resume = latch();
    const started: string[] = [];
    let inProgress = 0;
    let peak = 0;
    f.partsForDesk.text.md5 = async (_paper, key) => {
      started.push(key);
      peak = Math.max(peak, ++inProgress);
      reached.release();
      try {
        await resume.pending;
        return PDF.md5;
      } finally {
        inProgress--;
      }
    };
    const pending = f.desk.propose(f.displayed(), { papers: [C] });
    try {
      await within(reached.pending, "first hash requested");
      await new Promise<void>((resolve) =>
        Services.tm.dispatchToMainThread(resolve),
      );
      assert.isAtMost(
        started.length,
        8,
        "no ninth hash while requests are held",
      );
    } finally {
      resume.release();
      await Promise.allSettled([pending]);
    }
    assert.isAtMost(peak, 8);
    assert.sameMembers(started, keys);
    assert.deepEqual(
      (await pending)?.papers[0].pdfs.map(({ key, md5 }) => ({ key, md5 })),
      keys.map((key) => ({ key, md5: PDF.md5 })),
    );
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
    assert.isNotNull(proposal);
    assert.equal(proposal!.membership, original.membership);
    const before = await logText(f.env);
    assert.deepEqual(await f.desk.add(proposal!), { kind: "changed" });
    await f.settled();
    assert.equal(await logText(f.env), before);
    assert.deepEqual((await f.store.membership(f.dataset)).out.papers, [A]);
    assert.deepEqual(f.store.readings("Codex").members(), [
      { paper: B, pdfs: [PDF] },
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

  it("failed and hanging Zotero questions cannot approve a paper or a file", async function () {
    const f = await deskFixture({ limit: 500 });
    const fail = "users/7/items/NNNN5555";
    const hang = "users/7/items/PPPP6666";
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
    const proposal = await within(
      f.desk.propose(f.displayed(), { papers: [fail, hang, C, D] }),
      "proposal with unanswered papers",
    );
    assert.isNotNull(proposal);
    const [failed, hanging, neighbour, hashHang] = proposal!.papers;
    for (const unknown of [failed, hanging]) {
      assert.deepInclude(unknown, {
        snapshot: null,
        ticked: false,
        duplicateOf: null,
      });
      assert.isEmpty(unknown.pdfs);
    }
    assert.isTrue(neighbour.ticked);
    for (const known of [neighbour, hashHang]) {
      assert.isNotNull(known.snapshot);
      assert.deepEqual(known.duplicateOf, []);
    }
    assert.deepInclude(neighbour.pdfs[0], { md5: PDF.md5, ticked: true });
    assert.deepInclude(hashHang.pdfs[0], { md5: null, ticked: false });
    assert.notInclude(JSON.stringify(proposal), "private Zotero path");
    assert.equal(await logText(f.env), before);
  });
});
