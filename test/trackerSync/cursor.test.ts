/** C3: the cursor passes no row that this store has not merged. */
import { assert } from "chai";
import {
  COLLECTION_A,
  PAPER_A,
  mergedBatches,
  type TestEnvironment,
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
  when,
} from "./fixtures";
import { killedNow } from "../trackerStore/installation";

/** One check that needs three parts: a paper, 5,100 citations and their works. */
const threeParts = (computer: Computer, n: number) =>
  computer.check(
    `users/7/items/BIG0000${n}`,
    Array.from({ length: 5100 }, (_, i) => ({
      id: `W${n}0${10_000 + i}`,
      facts: factsOf(`Work ${n} ${i}`),
    })),
    { seed: `W880${n}` },
  );

describe("C3 the cursor", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Computer;

  beforeEach(async function () {
    account = await Account.create();
    a = await Computer.linked("A", account);
  });

  afterEach(cleanUpSync);

  /** The next catch-up is not one from nothing, which a comparison follows. */
  const caughtUp = async () => {
    await account.push(foreign(90));
    await a.cycle();
  };

  it("loses no other computer's click that arrives before, between or after the parts of one's own push", async function () {
    const others = [];
    for (const [n, moment, nth] of [
      [1, "before", 1],
      [2, "before", 2],
      [3, "before", 3],
      [4, "after", 3],
    ] as const) {
      const what = `${moment} part ${nth}`;
      const other = foreign(n);
      others.push(other);
      await threeParts(a, n);
      when(
        a,
        "request.push",
        moment,
        async () => void (await account.push(other)),
        nth,
      );
      const names = await a.cycle();
      assert.isAtLeast(names.filter((name) => name === "push").length, 3, what);
      await assertNothingSkipped(account, a, what);
      // Behind the last part nothing tells of it before the next cycle.
      if (moment === "after") await a.cycle();
      await assertSynced(account, [a], what, everything([a], others));
    }
  });

  it("loses no other computer's click between two pages of the whole state", async function () {
    const state = manyRows(PAPER_A, 6000, 1);
    for (const [n, nth] of [1, 2, 3].entries()) {
      const own = await Account.create();
      const other = foreign(n);
      const b = await Computer.create("B", own);
      await b.store.apply(state);
      when(
        b,
        "request.push",
        "before",
        async () => void (await own.push(other)),
        nth,
      );
      await b.link();
      const what = `before page ${nth}`;
      // Otherwise the comparison after linking has mended what the cursor passed.
      assert.notInclude(b.events, "store.rejoin", what);
      await assertNothingSkipped(own, b, what);
      await assertSynced(own, [b], what, mergedBatches([state, other]));
      await b.leave();
    }
  });

  it("loses no other computer's click between two rounds of a full outbox", async function () {
    for (const [i, paper] of ["ROUND001", "ROUND002"].entries())
      await a.check(
        `users/7/items/${paper}`,
        Array.from({ length: 2600 }, (_, n) => ({
          id: `W${i + 1}${10_000 + n}`,
          facts: factsOf(`Work ${n}`),
        })),
        { seed: "W8810" },
      );
    const other = foreign(1);
    when(
      a,
      "store.acknowledge",
      "after",
      async () => void (await account.push(other)),
    );
    await a.cycle();
    await assertNothingSkipped(account, a, "between the rounds");
    await assertSynced(
      account,
      [a],
      "between the rounds",
      everything([a], [other]),
    );
  });

  it("loses no other computer's click that arrives before a push is repeated whose answer was lost", async function () {
    for (const [n, nth] of [1, 2, 3].entries()) {
      const what = `the answer of part ${nth} was lost`;
      const own = await Account.create();
      const b = await Computer.linked("B", own);
      await threeParts(b, 1);
      when(b, "request.push", "after", lostConnection, nth);
      await b.sync.syncNow();
      assert.equal(b.sync.status.problem, "offline", what);
      assert.lengthOf(await b.waiting(), 1, what);
      const other = foreign(n);
      await own.push(other);
      // The first part now changes nothing any more, and all three nothing when
      // only the last answer was lost.
      await b.cycle();
      await assertNothingSkipped(own, b, what);
      await assertSynced(own, [b], what, everything([b], [other]));
      await b.leave();
    }
  });

  it("brings everything to a store without a cursor, from an empty and from a full account", async function () {
    for (const full of [false, true])
      for (const holds of [false, true]) {
        const what = `${full ? "full" : "empty"} account, ${holds ? "full" : "empty"} store`;
        const own = await Account.create();
        const other = full ? foreign(1) : {};
        if (full) await own.push(other);
        const b = await Computer.create("B", own);
        if (holds) await b.check(PAPER_A, ["W1", "W2"]);
        await b.link();
        await assertNothingSkipped(own, b, what);
        await assertSynced(own, [b], what, everything([b], [other]));
        await b.leave();
      }
  });

  it("costs one request for a click, no pull and no second refresh of the lists", async function () {
    await a.monitor(COLLECTION_A);
    a.events = [];
    assert.deepEqual(await a.cycle(), ["push"]);
    assert.notInclude(a.events, "store.apply");
    await assertSynced(account, [a], "one click", everything([a]));
    assert.equal(await a.store.cursor(), String(await account.revision()));
  });

  it("asks the server once when there is nothing to send, and not at all for a notice it knows already", async function () {
    await caughtUp();
    await account.push(foreign(1));
    const revision = await account.revision();
    assert.deepEqual(await a.cycle(revision), ["pull"], "a new revision");
    await assertSynced(account, [a], "after the notice");
    assert.deepEqual(await a.cycle(revision), [], "the same again");
    assert.deepEqual(await a.cycle(revision - 1), [], "an older one");
    assert.deepEqual(await a.cycle(), ["pull"], "without a revision");
  });

  it("asks nothing for the notice of its own push that comes before the answer", async function () {
    await a.monitor(COLLECTION_A);
    const answer = hold(a, "request.push", "after");
    const names = await a.requestsOf(async () => {
      const first = a.sync.syncNow();
      await answer.reached;
      const second = a.sync.syncNow(await account.revision());
      answer.release();
      await Promise.all([first, second]);
    });
    a.assertWell("both");
    assert.deepEqual(names, ["push"]);
    await assertSynced(account, [a], "its own push", everything([a]));
  });

  it("does not miss another computer's click whose notice comes together with older ones", async function () {
    for (const [n, last] of ["the newer one", "the older one"].entries()) {
      await a.monitor(COLLECTION_A, n === 0);
      const answer = hold(a, "request.push", "after");
      const first = a.sync.syncNow();
      await answer.reached;
      const own = await account.revision();
      const { revision } = await account.push(foreign(n + 1));
      const notices = [own, revision];
      if (n) notices.reverse();
      const later = notices.map((notice) => a.sync.syncNow(notice));
      answer.release();
      await Promise.all([first, ...later]);
      a.assertWell(last);
      assert.include(
        await a.list("users/7/items/BBBB2222"),
        foreignWork(n + 1),
        `${last} comes last`,
      );
      await assertSynced(account, [a], last);
      a.onPoint = undefined;
    }
  });

  it("asks for everything when one call without a revision waits among old notices", async function () {
    await a.monitor(COLLECTION_A);
    const answer = hold(a, "request.push", "after");
    const first = a.sync.syncNow();
    await answer.reached;
    const old = await account.revision();
    // Nobody tells of this one.
    await account.push(foreign(1));
    const later = [a.sync.syncNow(old), a.sync.syncNow(), a.sync.syncNow(old)];
    answer.release();
    await Promise.all([first, ...later]);
    a.assertWell("all four");
    await assertSynced(account, [a], "all four", everything([a], [foreign(1)]));
  });

  it("runs one more cycle for all calls during a cycle, and each resolves only with it", async function () {
    await caughtUp();
    const pull = hold(a, "request.pull", "after");
    const settled: number[] = [];
    const names = await a.requestsOf(async () => {
      const calls = [a.sync.syncNow()];
      await pull.reached;
      // The answer that is held does not have it.
      await account.push(foreign(1));
      for (let n = 1; n <= 3; n++) calls.push(a.sync.syncNow());
      const second = hold(a, "request.pull", "after");
      calls.forEach((call, n) => void call.then(() => settled.push(n)));
      pull.release();
      await second.reached;
      assert.deepEqual(settled, [0], "the others wait for theirs");
      second.release();
      await Promise.all(calls);
    });
    assert.deepEqual(names, ["pull", "pull"]);
    await assertSynced(account, [a], "both cycles");
  });

  it("brings every row again to an older folder of the store that was put back", async function () {
    await a.check(PAPER_A, ["W1"]);
    await a.cycle();
    const older = await killedNow(a.files);
    // The other files, and with them the log of these changes, are gone later.
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.mark(PAPER_A, "W2");
    await a.cycle();
    await account.push(foreign(1));
    await a.cycle();
    const all = await account.records();

    await a.end();
    const time = a.files.time;
    a.files = older;
    (a.files as TestEnvironment).time = time;
    await a.start();
    await a.cycle();
    await assertSynced(account, [a], "the older folder", all);
    await a.monitor(COLLECTION_A);
    assert.deepEqual(await a.cycle(), ["push"]);
    await assertSynced(account, [a], "and goes on");
  });

  it("loses nothing when a copy of the folder goes on beside the computer it was taken from", async function () {
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();
    const copy = await killedNow(a.files);
    const c = await Computer.create("C", account);
    await c.end();
    const time = a.files.time;
    c.files = copy;
    (c.files as TestEnvironment).time = time;
    await c.start();
    await a.check(PAPER_A, ["W1", "W2", "W3"]);
    await c.mark(PAPER_A, "W2");
    await c.monitor(COLLECTION_A);
    await a.cycle();
    await c.cycle();
    await a.cycle();
    await assertSynced(account, [a, c], "both", everything([a, c]));
  });
});
