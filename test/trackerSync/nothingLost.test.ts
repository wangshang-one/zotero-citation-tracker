/** C2: a local change waits until the server has it, whatever breaks on the way. */
import { assert } from "chai";
import type { StoreStep } from "../../src/modules/trackerStore/contract";
import {
  closeIntoOneFile,
  COLLECTION_A,
  damagePages,
  PAPER_A,
  PAPER_B,
  pathOf,
} from "../trackerStoreFixtures";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  atPoint,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  hold,
  lostConnection,
  pointsOf,
} from "./fixtures";

const WEEK = 7 * 24 * 60 * 60_000;

/** Zotero ends, the database becomes unreadable, and Zotero starts again. */
async function damaged(computer: Computer): Promise<void> {
  await computer.end();
  await closeIntoOneFile(computer.files, computer.store);
  await damagePages(pathOf(computer.files, "database"));
  computer.notices = [];
  await computer.start();
  assert.deepEqual(computer.notices, [{ kind: "recovered" }]);
}

/** Every way in which a cycle can break off at one of its points. */
const BREAKS: [string, (computer: Computer) => Promise<void>][] = [
  ["Zotero is killed", (computer) => computer.kill()],
  ["Zotero closes", (computer) => computer.restart()],
];

describe("C2 nothing lost", function () {
  this.timeout(180_000);

  let account: Account;

  beforeEach(async function () {
    account = await Account.create();
  });

  afterEach(cleanUpSync);

  it("sends every change again under its old number after the database was damaged, and fetches all rows again", async function () {
    const a = await Computer.linked("A", account);
    await a.restart();
    const copied = Number((await a.store.cursor()) ?? 0);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();
    await account.push(foreign(1));
    await a.cycle();
    const sent = [...a.made.keys()];
    await a.mark(PAPER_A, "W2");
    const all = [...a.made.keys()];
    assert.isAbove(all.length, sent.length);

    await damaged(a);
    assert.deepEqual(await a.waiting(), all, "the same numbers in their order");
    assert.isAtMost(Number((await a.store.cursor()) ?? 0), copied);
    await assertNothingSkipped(account, a, "rebuilt");
    await a.cycle();
    await assertSynced(account, [a], "rebuilt", everything([a], [foreign(1)]));
  });

  it("sends the whole state again after the database was damaged since linking", async function () {
    const a = await Computer.create("A", account);
    // Part of the state is only in the copy, and in no change of the log.
    await a.store.apply(foreign(2));
    await a.runtime.renewCopy();
    await a.check(PAPER_B, ["W1"]);
    await a.link();
    await account.push(foreign(1));
    await a.cycle();
    await a.monitor(COLLECTION_A);
    await damaged(a);
    const [first, ...others] = await a.store.outbox(100_000);
    assert.isTrue(first.whole, "the whole state is the oldest entry");
    assert.lengthOf(others, 1);
    await a.cycle();
    await assertSynced(
      account,
      [a],
      "rebuilt",
      everything([a], [foreign(1), foreign(2)]),
    );
  });

  for (const [what, breakOff] of BREAKS)
    it(`loses no change and no other computer's click when ${what} at any moment of a cycle`, async function () {
      const a = await Computer.linked("A", account);
      const others: ReturnType<typeof foreign>[] = [];
      const prepare = async () => {
        const n = others.length + 1;
        await a.check(
          PAPER_A,
          Array.from({ length: n }, (_, i) => `W${i + 1}`),
        );
        if (n > 1) await a.mark(PAPER_A, `W${n}`);
        others.push(foreign(n));
        await account.push(others.at(-1)!);
        // The weekly comparison as well.
        a.files.time += 2 * WEEK;
      };
      await prepare();
      await a.cycle();
      await prepare();
      const points = await pointsOf(a, () => a.cycle());
      assert.includeMembers(
        points.map(({ name }) => name),
        [
          "request.push",
          "store.acknowledge",
          "request.pull",
          "store.apply",
          "request.summary",
        ],
      );
      for (const [index, { name, when }] of points.entries()) {
        const at = `${when} ${name} (${index})`;
        await prepare();
        let broken: Promise<void> | undefined;
        atPoint(a, index, () => {
          a.onPoint = undefined;
          broken = breakOff(a);
          return broken;
        });
        await a.sync.syncNow();
        assert.isDefined(broken, `${at} is reached`);
        await broken;
        await assertNothingSkipped(account, a, at);
        await a.cycle();
        await assertSynced(account, [a], at, everything([a], others));
      }
    });

  it("keeps a change waiting that is made while an earlier one is on its way", async function () {
    const a = await Computer.linked("A", account);
    await a.monitor(COLLECTION_A);
    const earlier = await a.waiting();
    const first = hold(a, "request.push", "after");
    const second = hold(a, "request.push", "before", 2);
    const cycle = a.sync.syncNow();
    await first.reached;
    await a.check(PAPER_A, ["W1"]);
    const later = (await a.waiting()).filter((id) => !earlier.includes(id));
    assert.lengthOf(later, 1);
    first.release();
    // A cycle that sends nothing more ends without a second push.
    await Promise.race([second.reached, cycle]);
    assert.deepEqual(await a.waiting(), later, "only the sent one is gone");
    second.release();
    await cycle;
    await assertSynced(account, [a], "both are sent", everything([a]));
  });

  it("loses nothing when the store fails while it takes a page", async function () {
    const a = await Computer.linked("A", account);
    const others = [];
    for (const [n, failing] of (
      ["before-commit", "after-commit"] as StoreStep[]
    ).entries()) {
      others.push(foreign(n + 1));
      await account.push(others[n]);
      a.files.onStep = async (step) => {
        if (step === failing) throw new Error("The disk is full.");
      };
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "store", failing);
      a.files.onStep = undefined;
      await a.restart();
      await assertNothingSkipped(account, a, failing);
      await a.cycle();
      await assertSynced(account, [a], failing, everything([a], others));
    }
  });

  it("loses nothing when the connection breaks at any request, before and after the server did its work", async function () {
    const a = await Computer.linked("A", account);
    const others: ReturnType<typeof foreign>[] = [];
    const prepare = async () => {
      others.push(foreign(others.length + 1));
      await account.push(others.at(-1)!);
      await a.monitor(COLLECTION_A, others.length % 2 === 1);
      a.files.time += 2 * WEEK;
    };
    await prepare();
    await a.cycle();
    await prepare();
    const points = await pointsOf(a, () => a.cycle());
    for (const [index, { name, when }] of points.entries()) {
      if (!name.startsWith("request.")) continue;
      const at = `${when} ${name}`;
      await prepare();
      atPoint(a, index, lostConnection);
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "offline", at);
      a.onPoint = undefined;
      await assertNothingSkipped(account, a, at);
      await a.cycle();
      await assertSynced(account, [a], at, everything([a], others));
    }
  });
});
