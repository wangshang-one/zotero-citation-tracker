/** C4: linking brings the whole state of both sides together. */
import { assert } from "chai";
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import {
  COLLECTION_A,
  COLLECTION_B,
  LOCAL_COLLECTION,
  LOCAL_PAPER,
  mergedBatches,
  MINUTE,
  PAPER_A,
  PAPER_B,
  pushable,
} from "../trackerStoreFixtures";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  hold,
  lostConnection,
  manyRows,
  when,
} from "./fixtures";

/** 12,001 rows, three pages, of a paper in the middle of the key order. */
const LARGE = manyRows("users/7/items/MMMM5555", 6000, 100_000);

describe("C4 the whole state", function () {
  this.timeout(180_000);

  let account: Account;
  let computer: Computer;

  beforeEach(async function () {
    account = await Account.create({ joined: false });
    computer = await Computer.create("A", account);
  });

  afterEach(cleanUpSync);

  const fill = () => computer.store.apply(LARGE);
  /** The store has everything of its own, and what `fill` brought. */
  const all = async (...others: RecordBatch[]) =>
    pushable(mergedBatches([LARGE, everything([computer]), ...others]));

  it("is on both sides after linking, whichever of them was empty before", async function () {
    for (const storeFull of [false, true])
      for (const accountFull of [false, true]) {
        const own = await Account.create({ joined: accountFull });
        const what = `store ${storeFull ? "full" : "empty"}, account ${accountFull ? "full" : "empty"}`;
        if (accountFull) await own.push(foreign(1));
        const a = await Computer.create("B", own);
        if (storeFull) {
          await a.monitor(COLLECTION_A);
          await a.monitor(PAPER_A);
          await a.check(PAPER_A, ["W1"]);
          await a.check(PAPER_A, ["W1", "W2", "W3"]);
          await a.mark(PAPER_A, "W2");
        }
        await a.link();
        assert.deepEqual(await a.store.account(), own.linked, what);
        await assertSynced(
          own,
          [a],
          what,
          everything([a], accountFull ? [foreign(1)] : []),
        );
        // And the next click needs nothing more than itself.
        await a.monitor(COLLECTION_B);
        assert.deepEqual(await a.cycle(), ["push"], what);
        await assertSynced(own, [a], `${what}, the next click`);
        await a.leave();
      }
  });

  it("is complete after a connection that broke at any page, before and after the server had it", async function () {
    await fill();
    computer.user = await Account.create();
    const names = await computer.requestsOf(() => computer.link());
    const parts = names.filter((name) => name === "push").length;
    assert.isAtLeast(parts, 3);
    for (const moment of ["before", "after"] as const)
      for (let nth = 1; nth <= parts; nth++) {
        const what = `cut ${moment} part ${nth}`;
        const own = await Account.create();
        computer.user = own;
        when(computer, "request.push", moment, lostConnection, nth);
        await computer.sync.link();
        assert.deepInclude(
          computer.sync.status,
          {
            linked: true,
            problem: "offline",
            pending: true,
          },
          what,
        );
        assert.lengthOf(await computer.waiting(), 1, what);
        await computer.cycle();
        await assertSynced(own, [computer], what, LARGE);
      }
  });

  it("is complete after Zotero was killed at any page", async function () {
    await fill();
    for (const [name, moment, nth] of [
      ["store.page", "after", 1],
      ["request.push", "after", 1],
      ["request.push", "before", 2],
      ["request.push", "after", 3],
      ["store.acknowledge", "before", 1],
      ["store.acknowledge", "after", 1],
    ] as const) {
      const what = `killed ${moment} ${name} ${nth}`;
      const own = await Account.create();
      computer.user = own;
      const held = hold(computer, name, moment, nth);
      const linking = computer.sync.link().catch(() => {});
      await held.reached;
      await computer.kill();
      await linking;
      assert.deepEqual(await computer.store.account(), own.linked, what);
      await computer.cycle();
      await assertSynced(own, [computer], what, LARGE);
    }
  });

  it("does not leave out what the user changes while it is sent, before and behind the page just sent", async function () {
    await fill();
    for (const nth of [1, 2, 3]) {
      const what = `during page ${nth}`;
      const own = await Account.create();
      computer.user = own;
      when(
        computer,
        "request.push",
        "after",
        async () => {
          computer.files.time += MINUTE;
          // The first and the last keys of every kind.
          for (const key of ["00000000", "ZZZZZZZZ"]) {
            await computer.monitor(`users/7/collections/${key}`, nth % 2 === 1);
            const paper = `users/7/items/${key}`;
            await computer.monitor(paper, nth % 2 === 1);
            await computer.check(paper, ["W1", `W10000${nth}`, "W99999999"], {
              seed: "W8000",
            });
          }
        },
        nth,
      );
      await computer.link();
      computer.onPoint = undefined;
      await assertSynced(own, [computer], what, await all());
    }
  });

  it("brings the click of another computer that comes while it is sent", async function () {
    await fill();
    const other = foreign(1);
    // The account exists only with the join of this very linking.
    when(
      computer,
      "request.push",
      "before",
      async () => {
        await account.join();
        await account.push(other);
      },
      2,
    );
    await computer.link();
    // Otherwise the comparison after linking has mended what the cursor passed.
    assert.notInclude(computer.events, "store.rejoin");
    await assertNothingSkipped(account, computer, "after linking");
    await assertSynced(account, [computer], "after linking", await all(other));
  });

  it("never sends the papers and folders of a library that has no Zotero account", async function () {
    const local = async () => {
      await computer.monitor(LOCAL_COLLECTION);
      await computer.monitor(LOCAL_PAPER);
      await computer.check(LOCAL_PAPER, ["W1", "W2"]);
    };
    await local();
    await computer.monitor(COLLECTION_A);
    await computer.check(PAPER_B, ["W2", "W3"]);
    await computer.link();
    await computer.monitor(LOCAL_COLLECTION, false);
    await computer.monitor(LOCAL_PAPER, false);
    await computer.check(LOCAL_PAPER, ["W1", "W2", "W5"]);
    await computer.mark(LOCAL_PAPER, "W5");
    await computer.cycle();
    assert.notInclude(
      JSON.stringify(computer.calls.map((call) => call.body)),
      "users/local/",
    );
    await assertSynced(
      account,
      [computer],
      "without the local library",
      everything([computer]),
    );
    const held = JSON.stringify(await computer.records());
    assert.include(held, LOCAL_PAPER, "it stays on this computer");
  });
});
