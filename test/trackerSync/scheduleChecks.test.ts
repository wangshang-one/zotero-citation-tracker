/**
 * C12: the cycle before an automatic pass of the checks (`beforeChecks`). It saves
 * requests to OpenAlex, so it may cost neither a request per pass nor a wait for a
 * server that does not answer.
 */
import { assert } from "chai";
import { Account, assertSynced, cleanUpSync, foreign, hold } from "./fixtures";
import {
  arrived,
  leaveStations,
  MINUTES,
  own,
  SECOND,
  Station,
} from "./scheduleFixtures";

describe("C12 the cycle before a pass of the checks", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Station;

  beforeEach(async function () {
    account = await Account.create();
    a = await Station.create("A", account);
    await a.run();
  });

  afterEach(async function () {
    leaveStations();
    await cleanUpSync();
  });

  /** A pass begins; `goesOn` once it no longer waits. */
  const pass = async (signal = new AbortController().signal) => {
    const begun = { goesOn: false };
    void a.schedule.beforeChecks(signal).then(() => (begun.goesOn = true));
    await a.clock.settle();
    return begun;
  };

  // Faults: a pass that begins before the checks of the other computers are here; one
  // that is interrupted and asks at each new start; a notice without news that counts
  // as a fresh look.
  it("brings what other computers have, once in a minute", async function () {
    await a.clock.pass(1 * MINUTES);
    await account.push(foreign(1));
    assert.isTrue((await pass()).goesOn);
    await assertSynced(account, [a.computer], "before the pass");
    assert.deepEqual(a.asked, [60]);

    await a.clock.pass(30 * SECOND);
    a.notice.changed(Number(await a.computer.store.cursor()));
    await a.clock.pass(30 * SECOND - 1);
    assert.isTrue((await pass()).goesOn);
    assert.deepEqual(a.asked, [60], "fresh enough");
    await a.clock.pass(1);
    assert.isTrue((await pass()).goesOn);
    assert.deepEqual(a.asked, [60, 120]);
  });

  // Faults: a pass that begins between the pages of a pull, because nothing is
  // synchronized by itself here, the user asked for it, the last cycle has just ended,
  // or it takes long; one that is given up, or a stop, that waits all the same; a pass
  // that asks once more for what is under way.
  for (const mode of ["automatic", "manual"])
    it(`waits on ${mode} until what runs has ended, however long that takes`, async function () {
      await a.told(() => (a.automatic = mode === "automatic"));
      a.beginCounting();
      const pull = hold(a.computer, "request.pull", "before");
      const link = a.computer.sync.link();
      await pull.reached;
      const first = await pass();
      const controller = new AbortController();
      const second = await pass(controller.signal);
      await a.clock.pass(5 * MINUTES);
      assert.isFalse(first.goesOn || second.goesOn);
      controller.abort();
      await a.clock.settle();
      assert.isTrue(second.goesOn, "given up");
      assert.isTrue((await pass(controller.signal)).goesOn, "given up before");
      assert.isFalse(first.goesOn, "the other one waits on");
      pull.release();
      await link;
      await a.clock.settle();
      assert.isTrue(first.goesOn, "at the end");
      a.computer.assertWell("the link");
      assert.deepEqual(a.asked, [0], "nothing more is asked");

      hold(a.computer, "request.pull", "before");
      void a.computer.sync.syncNow();
      const third = await pass();
      assert.isFalse(third.goesOn);
      a.schedule.stop();
      await a.clock.settle();
      assert.isTrue(third.goesOn, "at a stop");
    });

  // Faults: the checks ask past the steps, or begin them anew, so that a computer
  // without a connection asks at every pass; a failure here that arms no step.
  it("asks nothing while a step waits, and its own failure begins the steps", async function () {
    await a.clock.pass(2 * MINUTES);
    a.offline = true;
    assert.isTrue((await pass()).goesOn, "at the failure");
    assert.deepEqual(a.asked, [120]);
    await a.click(1);
    for (const next of [125, 140, 200]) {
      await a.clock.pass(1 * SECOND);
      assert.isTrue((await pass()).goesOn, "at once");
      const asked = a.asked.length;
      await a.clock.pass((next - 1 - a.asked.at(-1)!) * SECOND - 1);
      assert.lengthOf(a.asked, asked, `nothing before ${next} s`);
      await a.clock.pass(1);
      assert.equal(a.asked.at(-1), next);
    }
    a.offline = false;
    await a.clock.pass(5 * MINUTES);
    assert.deepEqual(await arrived(account), [own(1)]);
  });

  // Fault: a computer on manual, or without a link, that asks because of its checks.
  it("neither waits nor asks when the synchronization is off and nothing runs", async function () {
    await a.clock.pass(2 * MINUTES);
    const { calls } = a.computer;
    const before = calls.length;
    await a.told(() => (a.automatic = false));
    assert.isTrue((await pass()).goesOn);
    assert.lengthOf(calls, before, "on manual");
    await a.computer.sync.unlink();
    await a.told(() => (a.automatic = true));
    assert.isTrue((await pass()).goesOn);
    assert.lengthOf(calls, before, "without a link");
  });
});
