/**
 * C11: when a cycle runs. The time is the test's; store, client and server are real.
 * The core: a click arrives soon, nothing runs after a stop or for another user,
 * nobody is asked without pause, and no waiting retry is lost.
 */
import { assert } from "chai";
import {
  Account,
  assertSynced,
  cancelled,
  cleanUpSync,
  foreign,
  type Held,
  hold,
  lostConnection,
  when,
} from "./fixtures";
import {
  arrived,
  leaveStations,
  MINUTES,
  own,
  REST,
  SECOND,
  Station,
} from "./scheduleFixtures";

describe("C11 when a cycle runs", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Station;

  beforeEach(async function () {
    account = await Account.create();
    a = await Station.create("A", account);
  });

  afterEach(async function () {
    leaveStations();
    await cleanUpSync();
  });

  /** A push of another computer; the revision of the account after it. */
  const elsewhere = async (n: number) =>
    (await account.push(foreign(n))).revision;

  /* ---- the triggers ---- */

  // Faults: no first cycle; notices opened before the link is known; a row lost that
  // comes between the first pull and the subscription; no cycle at rest, or two after
  // a sleep.
  it("asks 10 s after the start, when the notices stand, and 15 min after the last cycle", async function () {
    const { clock, computer } = a;
    a.start();
    await elsewhere(1);
    await clock.pass(10 * SECOND - 1);
    assert.deepEqual(a.asked, []);
    assert.isEmpty(a.notices, "nobody knows yet whether the store is linked");
    await clock.pass(1);
    await assertSynced(account, [computer], "after the first cycle");

    await elsewhere(2);
    a.notice.connected();
    await clock.settle();
    await assertSynced(account, [computer], "after the subscription");
    assert.deepEqual(a.asked, [10, 10]);

    await elsewhere(3);
    await clock.pass(REST);
    await assertSynced(account, [computer], "at rest");
    assert.deepEqual(a.asked, [10, 10, 910]);

    await clock.sleep(8 * 60 * MINUTES);
    assert.lengthOf(a.asked, 4, "one cycle after a sleep");
    await clock.pass(REST);
    assert.lengthOf(a.asked, 5, "and the rest begins with it");
    assert.lengthOf(a.notices, 1, "the subscription was never made again");
  });

  // Fault: a click that waits for the next regular cycle, or one request per click.
  it("sends a click after 300 ms", async function () {
    await a.run();
    await a.click(1);
    await a.clock.pass(299);
    assert.deepEqual(await arrived(account), []);
    await a.clock.pass(1);
    assert.deepEqual(await arrived(account), [own(1)]);
    assert.deepEqual(a.asked, [0.3]);
  });

  // Faults: a wait that each write begins anew; a cycle for each write; the writes
  // after the first cycle of a burst forgotten.
  it("sends within 2 s in a long row of writes, and at most once in 2 s", async function () {
    await a.run();
    const all = Array.from({ length: 30 }, (_, i) => i + 1);
    for (const n of all) {
      await a.click(n);
      await a.clock.pass(200);
      if (n === 10)
        assert.include(await arrived(account), own(1), "2 s after the first");
    }
    const during = a.asked;
    assert.isAtLeast(during.length, 2);
    for (const [i, at] of during.entries())
      if (i) assert.isAtLeast(at - during[i - 1], 2, `cycles at ${during}`);
    await a.clock.pass(2 * SECOND);
    assert.sameMembers(await arrived(account), all.map(own));
    await assertSynced(account, [a.computer], "after the row");
  });

  // Fault: a write that falls into a running cycle is taken for sent by it.
  it("sends a write that came while a cycle ran", async function () {
    await a.run();
    await a.click(1);
    const push = hold(a.computer, "request.push", "after");
    await a.clock.pass(300);
    await push.reached;
    await a.click(2);
    await a.clock.pass(300);
    push.release();
    await a.clock.pass(2 * SECOND);
    assert.sameMembers(await arrived(account), [own(1), own(2)]);
  });

  // Faults: a notice that waits; the notice of one's own push that asks again; one
  // that puts off the regular cycle each time, so that it never comes; a message
  // without a revision that is dropped.
  it("fetches at a notice at once, and asks nothing when it has the revision", async function () {
    const { clock, computer } = a;
    await a.run();
    const revision = await elsewhere(1);
    // Made up: Realtime's messages, here and below.
    a.notice.changed(revision);
    await clock.settle();
    await assertSynced(account, [computer], "at the notice");
    assert.deepEqual(a.asked, [0]);

    await clock.pass(REST - 1 * SECOND);
    a.notice.changed(revision);
    await clock.settle();
    assert.deepEqual(a.asked, [0]);
    await clock.pass(1 * SECOND);
    assert.deepEqual(a.asked, [0, 900], "the regular cycle keeps its time");

    await elsewhere(2);
    a.notice.changed(null);
    await clock.settle();
    await assertSynced(account, [computer], "without a revision");
  });

  /* ---- failures ---- */

  for (const [what, fail, recover] of [
    ["no connection", () => (a.offline = true), () => (a.offline = false)],
    [
      "a session that no longer holds",
      () => (a.computer.token = async () => null),
      () => (a.computer.token = undefined),
    ],
  ] as const)
    // Faults: a computer that asks without pause, for each click or each notice;
    // a step left out or never reached; steps that a success does not begin anew.
    it(`asks after 5 s, 15 s, 60 s and then every 5 min: ${what}`, async function () {
      const { clock, computer } = a;
      await a.run();
      fail();
      await a.click(1);
      await clock.pass(300);
      const steps = [0.3, 5.3, 20.3, 80.3, 380.3, 680.3];
      for (const [i, at] of steps.entries()) {
        assert.deepEqual(a.asked, steps.slice(0, i + 1));
        const next = steps[i + 1] ?? at + 300;
        await a.click(i + 2);
        a.notice.changed(null);
        await clock.pass((next - at) * SECOND - 1);
        assert.lengthOf(a.asked, i + 1, `nothing asks before ${next} s`);
        if (i === steps.length - 1) recover();
        await clock.pass(1);
      }
      computer.assertWell("the first cycle that gets through");
      await assertSynced(account, [computer], "afterwards");
      assert.lengthOf(await arrived(account), 7);

      a.beginCounting();
      fail();
      await a.click(8);
      await clock.pass(300 + 5 * SECOND);
      assert.deepEqual(a.asked, [0.3, 5.3], "the steps begin anew");
    });

  // Fault: a client that does not know yet whether it is linked is taken for one without
  // a link, so that nothing is synchronized until Zotero starts again.
  it("asks again after 5 s when the first cycle fails before the link is known", async function () {
    const { clock, computer } = a;
    // Made up: a store that cannot be read once.
    when(computer, "store.account", "before", () =>
      Promise.reject(new Error("The store cannot be read")),
    );
    a.start();
    await elsewhere(1);
    await clock.pass(10 * SECOND);
    assert.equal(computer.sync.status.problem, "store");
    assert.isNull(computer.sync.status.linked);
    await clock.pass(5 * SECOND - 1);
    assert.deepEqual(a.asked, []);
    await clock.pass(1);
    assert.deepEqual(a.asked, [15]);
    await assertSynced(account, [computer], "at the retry");
    assert.lengthOf(a.open, 1);
  });

  // Fault: the notice of what is already here ends without a problem, and the failed
  // cycle before it waits 15 min in place of 5 s.
  it("keeps the retry when a notice without news ends after a failure", async function () {
    const { clock, computer } = a;
    await a.run();
    const cursor = Number(await computer.store.cursor());
    await elsewhere(1);
    const pull = hold(computer, "request.pull", "before");
    a.notice.changed(null);
    await pull.reached;
    a.notice.changed(cursor);
    pull.release(() => lostConnection());
    await clock.settle();
    assert.deepEqual(a.asked, [0], "the second one asked nothing");
    await clock.pass(5 * SECOND - 1);
    assert.deepEqual(a.asked, [0]);
    await clock.pass(1);
    assert.deepEqual(a.asked, [0, 5]);
    await assertSynced(account, [computer], "at the retry");
  });

  /** The first cycle has failed, and its retry after 5 s comes to this point. */
  const failedOnce = async () => {
    await a.run();
    a.offline = true;
    a.notice.changed(null);
    await a.clock.settle();
    a.offline = false;
    const pull = hold(a.computer, "request.pull", "before");
    await a.clock.pass(5 * SECOND);
    await pull.reached;
    assert.deepEqual(a.asked, [0, 5]);
    return pull;
  };

  // Fault: a change that a retry has looked before is not asked for when the retry
  // succeeds, and waits 15 min.
  it("sends a change that came during a retry as soon as the retry succeeds", async function () {
    const { clock, computer } = a;
    const pull = await failedOnce();
    // After the last look at what waits to be sent.
    const end = hold(computer, "store.cursor", "before");
    pull.release();
    await end.reached;
    await a.click(1);
    await clock.pass(300);
    assert.isNotNull(computer.sync.status.problem, "the retry still runs");
    end.release();
    await clock.settle();
    assert.deepEqual(await arrived(account), [own(1)]);
    assert.deepEqual(a.asked, [0, 5, 5.3]);
    await clock.pass(REST - 1);
    assert.lengthOf(a.asked, 3, "once");
  });

  // Faults: a change during a retry that asks although the retry failed; one that is
  // still remembered at the next retry and asks once more after it.
  it("keeps to the steps when a retry fails during which a change came", async function () {
    const { clock } = a;
    const pull = await failedOnce();
    await a.click(1);
    await clock.pass(300);
    pull.release(() => lostConnection());
    await clock.pass(15 * SECOND - 1);
    assert.deepEqual(a.asked, [0, 5], "nothing asks before the next step");
    await clock.pass(1);
    assert.deepEqual(a.asked, [0, 5, 20.3]);
    assert.deepEqual(await arrived(account), [own(1)]);
    await clock.pass(REST - 1);
    assert.lengthOf(a.asked, 3, "once");
  });

  // Faults: a connection that is back and waits for the step; the step left behind,
  // which asks once more.
  it("asks at once when the notices are connected again", async function () {
    await a.run();
    a.offline = true;
    await a.click(1);
    await a.clock.pass(300 + 5 * SECOND);
    assert.deepEqual(a.asked, [0.3, 5.3]);
    a.offline = false;
    await a.clock.pass(1 * SECOND);
    a.notice.connected();
    await a.clock.settle();
    assert.deepEqual(await arrived(account), [own(1)]);
    await a.clock.pass(REST - 1);
    assert.deepEqual(a.asked, [0.3, 5.3, 6.3]);
  });

  // Fault: after the user's button the next try is still minutes away.
  it("begins the steps anew at the user's request", async function () {
    await a.run();
    a.offline = true;
    await a.click(1);
    await a.clock.pass(100 * SECOND);
    assert.deepEqual(a.asked, [0.3, 5.3, 20.3, 80.3]);
    await a.schedule.syncNow();
    await a.clock.pass(20 * SECOND);
    assert.deepEqual(a.asked, [0.3, 5.3, 20.3, 80.3, 100, 105, 120]);
  });

  // Faults: a cancelled comparison that counts as a failure, after which a notice and a
  // click wait for the retry; one that every cycle asks for again.
  it("fetches at a notice and sends a click at once after the server has cancelled the comparison", async function () {
    const { clock, computer } = a;
    await a.run();
    let summaries = 0;
    const before = computer.onPoint;
    computer.onPoint = async (point) => {
      await before?.(point);
      if (point.name !== "request.summary" || point.when !== "before") return;
      summaries++;
      await cancelled();
    };
    // A new link begins with a comparison.
    await computer.sync.link();
    await clock.settle();
    assert.equal(summaries, 1);
    a.beginCounting();
    a.notice.changed(await elsewhere(1));
    await clock.settle();
    await assertSynced(account, [computer], "at the notice");
    await a.click(1);
    await clock.pass(300);
    assert.deepEqual(await arrived(account), [own(1)]);
    assert.deepEqual(a.asked, [0, 0.3]);
    assert.equal(summaries, 1, "without another comparison");
    computer.assertWell("after both");
  });

  /* ---- off and on again ---- */

  /** An hour in which this computer and another one change something. */
  const quietHour = async (n: number) => {
    a.beginCounting();
    const { calls } = a.computer;
    const before = calls.length;
    await a.click(n);
    await elsewhere(n);
    await a.clock.pass(60 * MINUTES);
    assert.lengthOf(calls, before, "nothing is sent");
  };

  // Faults: "manual" that still sends; a button that does nothing then; turned on, and
  // what waits stays until the next regular cycle.
  it("does nothing by itself on manual, and catches up when it is turned on", async function () {
    await a.run();
    await a.told(() => (a.automatic = false));
    assert.isEmpty(a.open);
    await quietHour(1);
    assert.isEmpty(a.clock.waiting, "no timer");
    await a.schedule.syncNow();
    await assertSynced(account, [a.computer], "by the button");
    await quietHour(2);
    a.beginCounting();
    await a.told(() => (a.automatic = true));
    assert.deepEqual(a.asked, [0]);
    await assertSynced(account, [a.computer], "turned on");
    assert.lengthOf(a.open, 1);

    // The same from the start of Zotero.
    a.schedule.stop();
    a.automatic = false;
    a.startAgain();
    await quietHour(3);
    assert.isEmpty(a.notices.slice(2));
  });

  // Fault: a store whose link the user has ended goes on asking, or stays silent when
  // it is linked again.
  it("does nothing by itself without a link, and goes on with a new one", async function () {
    await a.run();
    await a.computer.sync.unlink();
    await a.clock.settle();
    assert.isEmpty(a.open);
    await quietHour(1);
    assert.isEmpty(a.clock.waiting, "no timer");
    await a.computer.sync.link();
    await a.clock.settle();
    await assertSynced(account, [a.computer], "linked again");
    assert.lengthOf(a.open, 1);
    a.beginCounting();
    await a.click(2);
    await a.clock.pass(300);
    assert.include(await arrived(account), own(2));
  });

  // Faults: anything of this store sent to the user who is signed in now; the notices
  // of the first user left open; what waited forgotten when that user is back.
  it("sends nothing for another user, and everything when the first one is back", async function () {
    const other = await Account.create();
    await a.run();
    const [first] = a.open;
    await a.told(() => (a.computer.user = null));
    assert.isFalse(first.open);
    assert.isEmpty(a.open);
    await quietHour(1);

    const before = await other.digest();
    await a.told(() => (a.computer.user = other));
    await quietHour(2);
    assert.deepEqual(await other.digest(), before);
    assert.notInclude(await arrived(account), own(1));

    await a.told(() => (a.computer.user = null));
    a.beginCounting();
    await a.told(() => (a.computer.user = account));
    assert.deepEqual(a.asked, [0], "signed in: at once");
    await assertSynced(account, [a.computer], "back");
    assert.deepEqual(
      a.open.map(({ user }) => user),
      [account.id],
    );
  });

  /* ---- the end ---- */

  /** What is under way when the plugin ends. */
  interface UnderWay {
    held?: Held;
    pass?: Promise<void>;
  }
  // Faults: a timer, a notice, a listener or a request that outlives the plugin; a
  // pass of the checks that waits for ever; what waited lost at the next start.
  const states: [state: string, prepare: () => Promise<UnderWay>][] = [
    [
      "before the first cycle",
      async () => {
        a.start();
        return {};
      },
    ],
    [
      "at rest",
      async () => {
        await a.run();
        return {};
      },
    ],
    [
      "while a click waits",
      async () => {
        await a.run();
        await a.click(1);
        return {};
      },
    ],
    [
      "while a step waits",
      async () => {
        await a.run();
        a.offline = true;
        a.notice.changed(null);
        await a.clock.settle();
        assert.isNotNull(a.computer.sync.status.problem);
        a.offline = false;
        return {};
      },
    ],
    [
      "during a request",
      async () => {
        await a.run();
        const held = hold(a.computer, "request.pull", "before");
        a.notice.changed(null);
        await held.reached;
        return { held };
      },
    ],
    [
      "while a pass of the checks waits",
      async () => {
        await a.run();
        await a.clock.pass(2 * MINUTES);
        const held = hold(a.computer, "request.pull", "before");
        const pass = a.schedule.beforeChecks(new AbortController().signal);
        await held.reached;
        return { held, pass };
      },
    ],
  ];
  for (const [state, prepare] of states)
    it(`does nothing any more once it is stopped ${state}`, async function () {
      const { held, pass } = await prepare();
      const { calls } = a.computer;
      const before = calls.length;
      const handlers = a.notices[0]?.handlers;
      a.schedule.stop();
      assert.isEmpty(a.clock.waiting, "no timer");
      assert.isEmpty(a.open, "no notices");
      await pass;
      await a.schedule.beforeChecks(new AbortController().signal);

      handlers?.connected();
      handlers?.changed(null);
      await a.click(2);
      await a.told(() => (a.automatic = false));
      await a.told(() => (a.automatic = true));
      await a.schedule.syncNow();
      held?.release();
      await a.clock.pass(60 * MINUTES);
      assert.lengthOf(calls, before, "no request begins");
      assert.isEmpty(a.clock.waiting, "no new timer");
      assert.isEmpty(a.open, "no new notices");

      a.startAgain();
      await a.clock.pass(10 * SECOND);
      await assertSynced(account, [a.computer], "after the next start");
      assert.include(await arrived(account), own(2));
    });
});
