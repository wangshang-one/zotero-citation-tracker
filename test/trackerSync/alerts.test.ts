/**
 * A check stores when it saw a work, not that it is an alert. The start of
 * monitoring and the citations of a paper travel apart, papers first, so a computer
 * can hold the start without the baseline. What its check then takes for new is so
 * only until the baseline comes; a stored flag would keep every citation of the
 * paper unread everywhere.
 */
import { assert } from "chai";
import type {
  ObjectPath,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import {
  assertCounts,
  iso,
  MINUTE,
  PAPER_A,
  unreadOf,
} from "../trackerStoreFixtures";
import {
  Account,
  assertSynced,
  cleanUpSync,
  Computer,
  lostConnection,
  manyRows,
  when,
} from "./fixtures";

const BASELINE = ["W1", "W2", "W3"];
/** Citations of a paper before PAPER_A in the order of the keys: the first push and
 * the first page hold the rows of both papers and no citation of PAPER_A. */
const BEFORE = manyRows("users/7/items/00000000", 5200, 100_000);

/** Everybody holds the account's rows, and exactly these works are alerts, unread. */
async function assertAlerts(
  account: Account,
  computers: Computer[],
  paper: ObjectPath,
  works: WorkId[],
  what: string,
): Promise<void> {
  await assertSynced(account, computers, what);
  for (const { name, store } of computers) {
    const cards = await store.citations(paper);
    assert.deepEqual(
      cards
        .filter((card) => card.alert)
        .map((card) => card.work)
        .sort(),
      works,
      `${what}: the alerts of ${name}`,
    );
    assert.deepEqual(await unreadOf(store, paper), works, `${what}: ${name}`);
    await assertCounts(store);
  }
}

describe("alerts and the baseline", function () {
  this.timeout(180_000);

  let account: Account;

  beforeEach(async function () {
    account = await Account.create();
  });

  afterEach(cleanUpSync);

  /** A computer that has not linked yet, with the baseline of PAPER_A. */
  async function withBaseline(): Promise<Computer> {
    const a = await Computer.create("A", account);
    await a.store.apply(BEFORE);
    await a.check(PAPER_A, BASELINE);
    return a;
  }

  /** Links until the connection breaks before the second request of this name. */
  async function linkCutOff(computer: Computer, name: string): Promise<void> {
    when(computer, name, "before", lostConnection, 2);
    await computer.sync.link();
    assert.equal(computer.sync.status.problem, "offline");
    computer.onPoint = undefined;
  }

  /** The user clicks Check Now on B, whose clock differs from A's by `clock`, while B
   * has the start of A and none of its citations. */
  async function checkTooEarly(
    b: Computer,
    a: Computer,
    clock: number,
  ): Promise<void> {
    const start = iso(a.files.time);
    assert.equal((await b.store.paper(PAPER_A))?.startedAt, start);
    assert.deepEqual(await b.list(PAPER_A), [], "the baseline is not here");
    b.files.time = a.files.time + clock - MINUTE;
    await b.check(PAPER_A, [...BASELINE, "W4"]);
    assert.deepEqual(await unreadOf(b.store, PAPER_A), [...BASELINE, "W4"]);
  }

  for (const [clock, what] of [
    [60 * MINUTE, "an hour later"],
    [-6 * MINUTE, "with a clock that is behind"],
  ] as const) {
    it(`are only the new citation after a check between two pages of a pull, ${what}`, async function () {
      const a = await withBaseline();
      await a.link();
      const b = await Computer.create("B", account);
      await linkCutOff(b, "request.pull");
      await checkTooEarly(b, a, clock);
      for (const computer of [b, a]) await computer.cycle();
      await assertAlerts(account, [a, b], PAPER_A, ["W4"], what);
    });

    it(`are only the new citation after a check while the other computer's upload is cut off, ${what}`, async function () {
      for (const baselineFirst of [true, false]) {
        account = await Account.create();
        const a = await withBaseline();
        await linkCutOff(a, "request.push");
        const b = await Computer.linked("B", account);
        assert.equal(
          await b.store.cursor(),
          String(await account.revision()),
          "B is up to date",
        );
        await checkTooEarly(b, a, clock);
        for (const computer of baselineFirst ? [a, b, a] : [b, a, b])
          await computer.cycle();
        await assertAlerts(
          account,
          [a, b],
          PAPER_A,
          ["W4"],
          `${what}, ${baselineFirst ? "A" : "B"} first`,
        );
        await a.leave();
        await b.leave();
      }
    });
  }

  /** Both link and synchronize; the first one gets the rows of the second. */
  async function linkInOrder([first, second]: Computer[]): Promise<void> {
    await first.link();
    await second.link();
    await first.cycle();
  }

  it("are no citation that the earliest start had in its baseline, whichever computer links first", async function () {
    for (const earlierFirst of [true, false]) {
      account = await Account.create();
      const a = await Computer.create("A", account);
      await a.check(PAPER_A, ["W1", "W2"]);
      const b = await Computer.create("B", account);
      b.files.time = a.files.time + 10 * MINUTE;
      await b.check(PAPER_A, ["W1"]);
      await b.check(PAPER_A, ["W1", "W2", "W3"]);
      assert.deepEqual(await unreadOf(b.store, PAPER_A), ["W2", "W3"]);
      const order = earlierFirst ? [a, b] : [b, a];
      await linkInOrder(order);
      const what = `${order[0].name} links first`;
      await assertAlerts(account, [a, b], PAPER_A, ["W3"], what);
      await a.leave();
      await b.leave();
    }
  });

  // Fails when a baseline silences what appeared after the earliest start.
  it("stay what a check of the earliest start found when a later start had it in its baseline, whichever computer links first", async function () {
    for (const earlierFirst of [true, false]) {
      account = await Account.create();
      const a = await Computer.create("A", account);
      await a.check(PAPER_A, ["W1"]);
      const b = await Computer.create("B", account);
      b.files.time = a.files.time + 10 * MINUTE;
      await b.check(PAPER_A, ["W1", "W2"]);
      const firstSeen = iso(b.files.time);
      a.files.time = b.files.time + 10 * MINUTE;
      await a.check(PAPER_A, ["W1", "W2"]);
      assert.deepEqual(await unreadOf(a.store, PAPER_A), ["W2"]);
      assert.deepEqual(await unreadOf(b.store, PAPER_A), []);
      const order = earlierFirst ? [a, b] : [b, a];
      await linkInOrder(order);
      const what = `${order[0].name} links first`;
      await assertAlerts(account, [a, b], PAPER_A, ["W2"], what);
      assert.deepEqual(
        (await account.records()).relationships!.find(
          (row) => row.work === "W2",
        ),
        { paper: PAPER_A, work: "W2", firstSeen, alert: false },
        `${what}: the time alone makes it an alert`,
      );
      await a.leave();
      await b.leave();
    }
  });
});
