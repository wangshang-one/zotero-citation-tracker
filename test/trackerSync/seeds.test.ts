/** C8: two computers found the citations of one Zotero item under two OpenAlex works. */
import { assert } from "chai";
import type {
  ObjectPath,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import {
  assertCounts,
  assertSame,
  COLLECTION_A,
  HIGH_WRITER,
  iso,
  mergedBatches,
  normalized,
  PAPER_A,
  PAPER_B,
  pushable,
  START,
} from "../trackerStoreFixtures";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  cleanUpSync,
  Computer,
  everything,
  factsOf,
  foreign,
  foreignWork,
  hold,
  lostConnection,
  manyRows,
  sql,
  when,
} from "./fixtures";
import { killedNow } from "../trackerStore/installation";

const WEEK = 7 * 24 * 60 * 60_000;
const OTHER_SEED = "W5001";

/** What another computer found for this paper under the other work. */
const theirs = (paper: ObjectPath, works: WorkId[], n = 0): RecordBatch => {
  const stamp = { sequence: START + n, writer: HIGH_WRITER };
  return {
    papers: [
      {
        path: paper,
        seed: OTHER_SEED,
        startedAt: iso(START),
        lastCheck: {
          value: { at: iso(START + n), totalCount: works.length, missing: [] },
          stamp,
        },
      },
    ],
    relationships: works.map((work) => ({
      paper,
      work,
      firstSeen: iso(START + n),
      alert: true,
    })),
    works: works.map((id) => ({
      id,
      facts: { value: factsOf(`Theirs ${id}`), stamp },
    })),
  };
};

/** Everything but what belongs to the seed of these papers. */
const apart = (batch: RecordBatch, papers: ObjectPath[]): RecordBatch =>
  normalized({
    ...batch,
    papers: batch.papers?.map((row) =>
      papers.includes(row.path)
        ? { path: row.path, monitored: row.monitored }
        : row,
    ),
    relationships: batch.relationships?.filter(
      (row) => !papers.includes(row.paper),
    ),
  });

/**
 * The lists of these papers hold their own citations on either side, everything else
 * is the same, and nothing waits.
 */
async function assertApart(
  account: Account,
  computer: Computer,
  papers: Record<ObjectPath, { own: WorkId[]; theirs: WorkId[] }>,
  what: string,
): Promise<void> {
  const paths = Object.keys(papers).sort();
  const server = await account.records();
  const store = await computer.records();
  for (const path of paths) {
    const at = (side: RecordBatch) => ({
      seed: side.papers?.find((row) => row.path === path)?.seed,
      works: (side.relationships ?? [])
        .filter((row) => row.paper === path)
        .map((row) => row.work)
        .sort(),
    });
    assert.deepEqual(
      at(server),
      { seed: OTHER_SEED, works: [...papers[path].theirs].sort() },
      `${what}: ${path} on the server`,
    );
    assert.notEqual(at(store).seed, OTHER_SEED, `${what}: ${path} here`);
    assert.deepEqual(
      await computer.list(path),
      [...papers[path].own].sort(),
      `${what}: the list of ${path} here`,
    );
  }
  assertSame(
    apart(pushable(store), paths),
    apart(server, paths),
    `${what}: everything else`,
  );
  assert.deepEqual([...computer.sync.status.conflicts], paths, what);
  assert.deepInclude(
    computer.sync.status,
    { problem: null, pending: false, differs: false },
    what,
  );
  assert.deepEqual(await computer.waiting(), [], what);
  assert.equal(
    await computer.store.cursor(),
    String(await account.revision()),
    what,
  );
  await assertCounts(computer.store);
}

describe("C8 two seeds for one paper", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Computer;

  beforeEach(async function () {
    account = await Account.create();
    a = await Computer.linked("A", account);
  });

  afterEach(cleanUpSync);

  it("keeps two lists apart when one's own check is refused, and brings all other changes over", async function () {
    await account.push(theirs(PAPER_A, ["W11", "W12"]));
    await account.push(foreign(1));
    await a.monitor(COLLECTION_A);
    await a.monitor(PAPER_A);
    await a.check(PAPER_A, []);
    await a.check(PAPER_A, ["W1", "W11"]);
    await a.mark(PAPER_A, "W1");
    await a.check(PAPER_B, ["W2"]);
    await a.cycle();
    const lists = {
      [PAPER_A]: { own: ["W1", "W11"], theirs: ["W11", "W12"] },
    };
    await assertApart(account, a, lists, "after the push");

    // Another computer, of the other seed, has the monitoring and the mark.
    const b = await Computer.linked("B", account);
    const { papers, works } = await b.records();
    assert.isTrue(
      papers?.find(({ path }) => path === PAPER_A)?.monitored?.value,
      "the monitoring",
    );
    assert.isTrue(
      works?.find(({ id }) => id === "W1")?.mark?.value,
      "the mark",
    );
    await assertSynced(account, [b], "the other computer");

    // And back: its click on a work of both lists, and that it stops monitoring.
    await b.mark(PAPER_A, "W11");
    await b.monitor(PAPER_A, false);
    await b.cycle();
    await a.cycle();
    await assertApart(account, a, lists, "after the way back");
    const card = (await a.store.citations(PAPER_A)).find(
      ({ work }) => work === "W11",
    );
    assert.isFalse(card?.unread, "the click arrives in the list of this seed");
    assert.isFalse((await a.store.paper(PAPER_A))?.monitored);
  });

  it("keeps two lists apart when the other one comes with a page", async function () {
    await account.push(foreign(1));
    await account.push(theirs(PAPER_A, ["W11", "W12"]));
    await account.push(foreign(2));
    // The user's own check ends while the page is on its way.
    when(a, "request.pull", "after", () => a.check(PAPER_A, ["W1"]));
    await a.cycle();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own: ["W1"], theirs: ["W11", "W12"] } },
      "after the page",
    );
  });

  it("keeps the other citations out for good: later ones, only relationships, one's own later checks, after a restart", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    for (const [n, restarted] of [false, true].entries()) {
      const what = restarted ? "after a restart" : "before a restart";
      if (restarted) await a.restart();
      const { relationships, works } = theirs(PAPER_A, [`W2${n}`], n + 1);
      await account.push({ relationships, works });
      await a.cycle();
      const own = ["W1", ...(n ? ["W30", "W31"] : ["W30"])];
      await a.check(PAPER_A, own);
      await a.cycle();
      await assertApart(
        account,
        a,
        {
          [PAPER_A]: {
            own,
            theirs: ["W11", "W20", ...(n ? ["W21"] : [])],
          },
        },
        what,
      );
    }
  });

  it("holds up no other paper when several have two seeds, in one push or one after the other", async function () {
    const papers = [1, 2, 3].map((n) => `users/7/items/TWOSEED${n}`);
    for (const paper of papers.slice(0, 2)) {
      await account.push(theirs(paper, ["W11"]));
      await a.check(paper, ["W1"], { seed: "W8000" });
    }
    await a.check(PAPER_B, ["W2"]);
    await a.cycle();
    await account.push(theirs(papers[2], ["W11"]));
    await a.check(papers[2], ["W1"], { seed: "W8000" });
    await a.check(PAPER_B, ["W2", "W3"]);
    await a.cycle();
    await assertApart(
      account,
      a,
      Object.fromEntries(
        papers.map((paper) => [paper, { own: ["W1"], theirs: ["W11"] }]),
      ),
      "all three",
    );
    assert.deepEqual(await a.list(PAPER_B), ["W2", "W3"]);
  });

  it("keeps two lists apart when row and citations of the paper lie in different parts", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    // The rows of A come behind 5,000 others, and are more than a part themselves.
    await a.check(
      "users/7/items/00000000",
      Array.from({ length: 2400 }, (_, n) => `W${10_000 + n}`),
      { seed: "W8000" },
    );
    const own = Array.from({ length: 5200 }, (_, n) => `W${20_000 + n}`);
    await a.check(PAPER_A, own);
    await a.check("users/7/items/ZZZZZZZZ", ["W2"], { seed: "W8000" });
    await a.cycle();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own, theirs: ["W11"] } },
      "after all parts",
    );
  });

  it("keeps two lists apart when stores with a large state are linked, wherever the paper's row lies", async function () {
    await pushedWithLaterRow();
    const b = await Computer.create("B", account);
    await b.store.apply(manyRows("users/7/items/00000000", 5000, 400_000));
    await b.check(PAPER_A, ["W1"]);
    await b.monitor(PAPER_A);
    await b.link();
    await assertApart(
      account,
      b,
      { [PAPER_A]: { own: ["W1"], theirs: ["W11", "W12"] } },
      "linked",
    );
    await assertNothingSkippedBut(b);
  });

  /** On the server the citations of the paper come first, and its own row three pages
   * later, because a later check changed it. */
  const pushedWithLaterRow = async () => {
    await account.push(theirs(PAPER_A, ["W11", "W12"]));
    for (const from of [100_000, 200_000, 300_000])
      await account.push(manyRows(PAPER_B, 2400, from));
    await account.push(foreign(5));
    await account.push({ papers: theirs(PAPER_A, ["W11", "W12"], 1).papers });
  };

  it("knows the seed of every citation it has when a pull breaks off before the paper's own row", async function () {
    await pushedWithLaterRow();
    const b = await Computer.create("B", account);
    when(b, "request.pull", "before", lostConnection, 2);
    await b.sync.link();
    assert.equal(b.sync.status.problem, "offline");
    assert.deepEqual(await b.list(PAPER_A), ["W11", "W12"]);
    assert.equal((await b.store.paper(PAPER_A))?.seed, OTHER_SEED);
    await assertNothingSkipped(account, b, "broken off");
    b.onPoint = undefined;
    await b.restart();
    await b.cycle();
    assert.include(
      await b.list(PAPER_B),
      foreignWork(5),
      "a row between the page's end and the paper's own row",
    );
    await assertSynced(account, [b], "after a restart");
  });

  it("puts no citation into the other list when the first check comes while the whole state is on its way", async function () {
    const paper = "users/7/items/ZZZZ9999";
    await account.push(theirs(paper, ["W11"]));
    const b = await Computer.create("B", account);
    // Its page with the papers is the first of three.
    const state = manyRows("users/7/items/MMMM5555", 6000, 100_000);
    await b.store.apply(state);
    when(b, "request.push", "after", () =>
      b.check(paper, ["W1"], { seed: "W8000" }),
    );
    const held = hold(b, "store.acknowledge", "before");
    const linking = b.link();
    await held.reached;
    assert.include(
      b.calls.flatMap(({ body }) =>
        (body.p_batch?.relationships ?? []).map((row) => row.paper),
      ),
      "users/7/items/MMMM5555",
      "the whole state has been sent",
    );
    const { papers, relationships } = await account.records();
    assert.equal(papers?.find(({ path }) => path === paper)?.seed, OTHER_SEED);
    assert.deepEqual(
      relationships
        ?.filter((row) => row.paper === paper)
        .map((row) => row.work),
      ["W11"],
      "the list of the server before the later entry goes",
    );
    held.release();
    await linking;
    await assertApart(
      account,
      b,
      { [paper]: { own: ["W1"], theirs: ["W11"] } },
      "linked",
    );
    assertSame(
      apart(await account.records(), [paper]),
      mergedBatches(
        [everything([b], [state]), theirs(paper, ["W11"])].map((batch) =>
          apart(batch, [paper]),
        ),
      ),
      "everything else arrived",
    );
  });

  /** Of the rest every row is there. */
  const assertNothingSkippedBut = async (computer: Computer) => {
    const c = await Computer.linked("C", account);
    await assertNothingSkipped(account, c, "a third computer");
    assertSame(
      apart(await c.records(), [PAPER_A]),
      apart(pushable(await computer.records()), [PAPER_A]),
      "a third computer has the same",
    );
  };

  it("does not take the difference of the two lists for a fault and join again", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    a.files.time += 2 * WEEK;
    a.events = [];
    assert.deepEqual(await a.cycle(), ["pull"]);
    assert.notInclude(a.events, "store.rejoin");
    assert.isFalse(a.sync.status.differs);
  });

  it("finds the two seeds again after the preference was lost", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    a.memory = null;
    await a.restart();
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own: ["W1", "W2"], theirs: ["W11"] } },
      "without the preference",
    );
  });

  it("finds the two seeds with a page of citations alone after the preference was lost", async function () {
    const first = theirs(PAPER_A, ["W11"]);
    await account.push(first);
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    a.memory = null;
    await a.restart();
    // The paper's row is the same as before, so only the citation is new.
    const { relationships, works } = theirs(PAPER_A, ["W12"], 1);
    await account.push({ papers: first.papers, relationships, works });
    await a.cycle();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own: ["W1"], theirs: ["W11", "W12"] } },
      "without the preference",
    );
  });

  it("keeps a check of which nothing can be sent until the linked user is there", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    assert.deepEqual([...a.sync.status.conflicts], [PAPER_A]);
    // No monitoring and no row of a work: everything in it belongs to the seed.
    await a.check(PAPER_A, ["W1", "W2"]);
    const waiting = await a.waiting();
    assert.lengthOf(waiting, 1);
    const cursor = await a.store.cursor();
    const other = await Account.create();
    for (const [user, problem] of [
      [other, "other-account"],
      [null, "signed-out"],
    ] as const) {
      a.user = user;
      assert.deepEqual(await a.requestsOf(() => a.sync.syncNow()), []);
      assert.deepEqual(await a.waiting(), waiting, problem);
      assert.deepInclude(a.sync.status, { problem, pending: true });
      assert.equal(await a.store.cursor(), cursor, problem);
    }
    a.user = account;
    await a.cycle();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own: ["W1", "W2"], theirs: ["W11"] } },
      "the linked user again",
    );
  });

  // Faults: a paper left out for ever because of a seed that the store does not hold any
  // more; one that is forgotten only for another account, or only when the store has
  // the same link still.
  it("forgets with a link the two seeds of a store that is gone", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    assert.deepEqual([...a.sync.status.conflicts], [PAPER_A]);

    // The same profile with an empty store.
    const b = await Computer.create("B", account);
    b.memory = a.memory;
    await b.check(PAPER_A, ["W2", "W11"], { seed: OTHER_SEED });
    await b.link();
    assert.deepEqual([...b.sync.status.conflicts], [], "an empty store");
    assert.deepEqual(await b.list(PAPER_A), ["W11", "W2"]);
    await assertSynced(account, [b], "an empty store");

    // The same profile with its folder of an earlier day, which has the link.
    const earlier = await killedNow(b.files);
    await account.push(theirs(PAPER_B, ["W12"]));
    await b.check(PAPER_B, ["W3"]);
    await b.cycle();
    await b.end();
    b.files = earlier;
    await b.start();
    await b.cycle();
    assert.deepEqual([...b.sync.status.conflicts], [PAPER_B], "until a link");
    await b.check(PAPER_B, ["W4", "W12"], { seed: OTHER_SEED });
    await b.link();
    assert.deepEqual([...b.sync.status.conflicts], [], "an earlier folder");
    assert.deepEqual(await b.list(PAPER_B), ["W12", "W4"]);
    await assertSynced(account, [b], "an earlier folder");
  });

  // Faults: a link that forgets the two seeds and does not find them again; one that
  // puts a citation into the other list before it does.
  it("finds the two seeds again with a link to the same account", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    await account.push(theirs(PAPER_A, ["W12"], 1));
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.link();
    await assertApart(
      account,
      a,
      { [PAPER_A]: { own: ["W1", "W2"], theirs: ["W11", "W12"] } },
      "linked again",
    );
  });

  it("forgets the two seeds with a link to an account that has no other", async function () {
    await account.push(theirs(PAPER_A, ["W11"]));
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    const other = await Account.create();
    a.user = other;
    await a.link();
    assert.deepEqual([...a.sync.status.conflicts], []);
    const { works } = theirs(PAPER_A, ["W11"]);
    await assertSynced(
      other,
      [a],
      "the other account",
      everything([a], [{ works }]),
    );
    await a.restart();
    await a.cycle();
    assert.deepEqual([...a.sync.status.conflicts], []);
    assert.equal(
      await sql(
        `select count(*) from public.citation_tracker_sync_relationships where account = ${other.row}`,
      ),
      1,
    );
  });
});
