/** What the schedule reads from the client: which operations count, and for whom. */
import { assert } from "chai";
import type { SyncStatus } from "../../src/modules/trackerStore/syncContract";
import { PAPER_A } from "../trackerStoreFixtures";
import {
  Account,
  cleanUpSync,
  Computer,
  lostConnection,
  when,
} from "./fixtures";

describe("C11 what the client tells the schedule", function () {
  this.timeout(120_000);

  afterEach(cleanUpSync);

  // Faults: a notice without news that looks like a cycle and moves the next one; a
  // failure before the first request that looks like none; the count told after the
  // end, when the schedule has already looked.
  it("counts the operations that asked the server or failed", async function () {
    const account = await Account.create();
    const a = await Computer.linked("A", account);
    const told: SyncStatus[] = [];
    a.sync.subscribe((status) => told.push(status));
    const counted = async (what: () => Promise<unknown>) => {
      const { ended } = a.sync.status;
      told.length = 0;
      await what();
      const atItsEnd = told.find(({ running }) => !running);
      assert.exists(atItsEnd, "its end is told");
      assert.equal(atItsEnd!.ended, a.sync.status.ended);
      return a.sync.status.ended - ended;
    };
    const cursor = async () => Number(await a.store.cursor());

    assert.isAbove(a.sync.status.ended, 0, "linking has asked");
    assert.equal(await counted(() => a.sync.syncNow()), 1);
    const revision = await cursor();
    assert.equal(await counted(() => a.sync.syncNow(revision)), 0, "no news");

    a.user = null;
    assert.equal(await counted(() => a.sync.syncNow()), 1, "signed out");
    assert.equal(a.sync.status.problem, "signed-out");
    a.user = account;
    when(a, "request.pull", "before", lostConnection);
    assert.equal(await counted(() => a.sync.syncNow()), 1, "offline");
    when(a, "store.account", "before", () =>
      Promise.reject(new Error("The store does not answer")),
    );
    assert.equal(await counted(() => a.sync.syncNow()), 1, "the store");

    assert.equal(await counted(() => a.sync.unlink()), 0, "without a request");
    assert.equal(await counted(() => a.sync.syncNow()), 0, "not linked");
  });

  // Fault: a pass of the checks that trusts the last look at another account.
  it("forgets the last success with the link, and keeps it for the same account", async function () {
    const account = await Account.create();
    const a = await Computer.linked("A", account);
    const success = a.sync.status.lastSuccess;
    assert.isNumber(success);

    // The account is asked for the joining; what comes after it fails.
    const linkAndFail = async () => {
      await a.monitor(PAPER_A);
      when(a, "request.push", "before", lostConnection);
      await a.sync.link();
      assert.equal(a.sync.status.problem, "offline");
    };
    await linkAndFail();
    assert.equal(a.sync.status.lastSuccess, success, "the same account");

    a.user = await Account.create();
    await linkAndFail();
    assert.isNull(a.sync.status.lastSuccess, "another account");
    await a.cycle();
    assert.isNumber(a.sync.status.lastSuccess);
    await a.sync.unlink();
    assert.isNull(a.sync.status.lastSuccess, "no link");
  });
});
