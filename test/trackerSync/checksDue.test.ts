/**
 * C12: when a paper is asked for (17.13 and 17.14 of the design). An event only wakes a pass; what
 * is asked for follows from what the store and the kept failures say by then. The
 * projection, the store and the checks are the plugin's own, on one computer; in the
 * first cases so are its client, its schedule and the server.
 */
import { assert } from "chai";
import {
  automaticCheckTargetId,
  parseAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import { LONGEST_TIMER_MS, realDelay } from "../testClock";
import { oldestCheckFirst, randomOrder } from "../trackerStore/checkOrder";
import { Account, hold, lostConnection } from "./fixtures";
import {
  checked,
  type Checker,
  DAY,
  doi,
  HOUR,
  MINUTES,
  paper,
  ruled,
  SECOND,
  seed,
  World,
} from "./checksFixtures";

describe("C12 when a paper is asked for", function () {
  this.timeout(180_000);

  beforeEach(oldestCheckFirst);

  let account: Account;
  let world: World;
  let a: Checker;

  afterEach(async function () {
    randomOrder();
    await world.leave();
  });

  /** A linked computer. Its paper number `n` was last checked `ago[n]` before now, and
   * `more` papers follow that nobody has checked or monitors. */
  const computer = async (ago: number[], more = 0) => {
    account = await Account.create();
    world = new World(ago.length + more);
    const now = world.clock.now();
    if (ago.length)
      await account.push(checked(0, ago.length, (n) => now - ago[n]));
    a = await world.computer("A", account);
    world.openAlex();
  };
  /** Zotero has started, and no other operation of the client runs. */
  const start = async (active: boolean, delayMs = 0) => {
    a.coordinate({
      active: () => active,
      beforeChecks: async () => {},
      delayMs,
    });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(1 * SECOND);
  };
  const seeds = () => world.asked.map((one) => one.seed);
  const monitor = async (n: number, monitored: boolean) => {
    await a.computer.write({ papers: [{ path: paper(n), monitored }] });
    await world.clock.pass(1 * SECOND);
  };
  const failure = (n: number) =>
    parseAutomaticCheckRecoveryState(world.pref("autoCheckRecoveryState"))
      .pending[automaticCheckTargetId(1, paper(n).split("/").at(-1)!)];
  /** What the settings page says. */
  const failures = () => {
    const { retryPending, actionRequired } =
      a.checks.getAutomaticCheckRecoverySummary();
    return { retryPending, actionRequired };
  };

  const newKey = async () => {
    await a.checks.setOpenAlexApiKey("new", {
      load: async () => "new",
      save: async () => {},
      remove: async () => {},
    });
    a.checks.scheduleAutomaticCheckAfterConfigurationChange();
  };

  /**
   * Another computer monitors a collection of papers 0 to 3 and has just checked all
   * but the last. The pull here brings a row at a time, the rule first, and is held
   * before its second page.
   */
  const pullInPages = async (automatic: boolean) => {
    await computer([], 4);
    a.station.automatic = automatic;
    a.start(0);
    await world.clock.pass(1 * MINUTES);
    const now = world.clock.now();
    await account.push(ruled(now, world.collection(0, 1, 2, 3)));
    const checks = checked(0, 3, () => now - 1 * HOUR);
    for (const row of checks.papers!) delete row.monitored;
    await account.push(checks);
    a.computer.onBody = ({ name }, text) =>
      name === "pull"
        ? JSON.stringify({ ...JSON.parse(text), p_limit: 1 })
        : text;
    const rest = hold(a.computer, "request.pull", "before", 2);
    const ended = a.computer.sync.syncNow();
    await rest.reached;
    return { rest, ended };
  };

  // Faults: a pass that begins between two pages, here because nothing is synchronized
  // by itself; one that takes the papers that were due when their rule came, and does
  // not look at the checks that have come since.
  for (const mode of ["automatic", "manual"])
    it(`asks on ${mode} only for the paper that nobody has checked when the checks come after the rule`, async function () {
      const { rest, ended } = await pullInPages(mode === "automatic");
      await world.clock.pass(1 * MINUTES);
      assert.isEmpty(world.asked, "the pass waits for the pull");
      rest.release();
      await ended;
      a.computer.assertWell("the pull");
      await world.clock.pass(10 * SECOND);
      assert.deepEqual(seeds(), [seed(3)]);
      await world.clock.pass(1 * HOUR);
      assert.lengthOf(world.asked, 1);
    });

  // Fault: a pass that goes through its list although the checks have come: a paper
  // that had none when the list was made is not looked at again.
  it("asks for no more papers once a pull that broke off goes on", async function () {
    const { rest, ended } = await pullInPages(false);
    world.beforeAnswer = async () => {
      world.beforeAnswer = undefined;
      // The user synchronizes once more.
      await a.computer.sync.syncNow();
    };
    rest.release(lostConnection);
    await ended;
    assert.equal(a.computer.sync.status.problem, "offline");
    await world.clock.pass(20 * SECOND);
    a.computer.assertWell("the second pull");
    assert.deepEqual(seeds(), [seed(0), seed(3)]);
  });

  // Faults: a paper chosen anew stays without a check because of its old failure; a
  // running pass writes the failures back as it has read them.
  for (const running of [false, true])
    it(`asks again for a paper that needed the user and is monitored anew ${running ? "during a pass" : "at rest"}`, async function () {
      await computer([DAY - 1 * HOUR], 1);
      await start(false);
      world.refuses = () => (world.asked.length === 1 ? 400 : undefined);
      await monitor(1, true);
      await world.clock.pass(4 * SECOND);
      assert.deepEqual(seeds(), [seed(1)]);
      assert.equal(failure(1).status, "action-required");
      let release = () => {};
      if (running) {
        world.beforeAnswer = ({ seed: one }) =>
          one === seed(0)
            ? new Promise<void>((resolve) => (release = resolve))
            : undefined;
        await world.clock.pass(1 * HOUR);
        assert.deepEqual(seeds(), [seed(1), seed(0)], "the pass has begun");
      }
      const before = seeds();
      await monitor(1, false);
      await monitor(1, true);
      release();
      await world.clock.pass(6 * SECOND);
      assert.deepEqual(seeds(), [...before, seed(1)]);
      assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    });

  // Faults: a kept failure decides although another computer has checked the paper
  // since: a needless request at its retry, or none any more; the settings page goes on
  // asking for the user after the next pass has begun, here for a third paper.
  it("forgets a failure when another computer has checked the paper since", async function () {
    await computer([2 * DAY, 2 * DAY, DAY - 2 * HOUR]);
    world.refuses = ({ seed: one }) =>
      ({ [seed(0)]: "incomplete" as const, [seed(1)]: 400 })[one];
    await start(true, 7 * MINUTES);
    await world.clock.pass(8 * MINUTES);
    assert.sameMembers(seeds(), [seed(0), seed(1)]);
    assert.deepEqual(failures(), { retryPending: 1, actionRequired: 1 });
    const at = world.clock.now();
    await account.push(checked(0, 2, () => at));
    await a.computer.cycle();
    await world.clock.pass(2 * HOUR);
    assert.deepEqual(seeds().slice(2), [seed(2)], "not at the retry");
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    await world.clock.pass(at + DAY + 6 * MINUTES - world.clock.now());
    assert.lengthOf(world.asked, 3);
    await world.clock.pass(2 * MINUTES);
    assert.sameMembers(seeds().slice(3), [seed(0), seed(1)], "a day later");
  });

  // Fault: nobody notices that the failure is over when no event follows: the paper has
  // no time any more, and the settings page goes on asking for the user.
  it("sets the wake again when a page ends the failure of the only paper", async function () {
    await computer([2 * DAY]);
    world.refuses = () => (world.asked.length === 1 ? 400 : undefined);
    await start(false);
    await world.clock.pass(20 * SECOND);
    assert.equal(failure(0).status, "action-required");
    const at = world.clock.now();
    const page = checked(0, 1, () => at);
    for (const row of page.papers!) delete row.monitored;
    await account.push(page);
    await a.computer.cycle();
    await world.clock.pass(at + DAY - 1 * SECOND - world.clock.now());
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    assert.lengthOf(world.asked, 1);
    await world.clock.pass(20 * SECOND);
    assert.lengthOf(world.asked, 2);
  });

  // Fault: a pass that waits for a reconciliation that succeeds: it begins later, or
  // never once the retries of the reconciliation are over.
  it("begins the pass when the reconciliation after the wait fails", async function () {
    await computer([2 * DAY], 1);
    const item = world.item(1);
    const { getField } = item;
    const { logError } = Zotero;
    const broken = new Error("The DOI cannot be read");
    let failed = 0;
    Zotero.logError = (error) => {
      if ((error as unknown) !== broken) return logError.call(Zotero, error);
      failed++;
      item.getField = getField;
    };
    try {
      await start(false);
      a.coordinate({
        active: () => false,
        beforeChecks: async () => {
          if (failed) return;
          item.getField = () => {
            throw broken;
          };
          // Made up: the last page of a pull, with a rule of another computer.
          await a.computer.runtime.apply(ruled(world.clock.now(), paper(1)));
        },
        delayMs: 0,
      });
      for (let i = 0; i < 300 && !failed; i++) await world.clock.pass(100);
      await world.clock.pass(500);
      assert.equal(failed, 1, "it has failed, and is not tried again yet");
      assert.isNotEmpty(world.asked);
    } finally {
      Zotero.logError = logError;
    }
  });

  // Faults: a new key asks for every paper, so that a second computer that gets one asks
  // for the whole library; the paper that the old key has stopped waits for the user;
  // another failure goes with it.
  it("asks after a new OpenAlex key for what the old one has stopped, not for all", async function () {
    await computer([1 * HOUR, 3 * DAY, 2 * DAY]);
    world.refuses = ({ computer: key }) =>
      key === "A" ? [400, 401][world.asked.length - 1] : undefined;
    await start(false);
    await world.clock.pass(10 * MINUTES);
    assert.deepEqual(seeds(), [seed(1), seed(2)]);
    assert.equal(failure(2).failureKind, "authentication");
    await newKey();
    await world.clock.pass(5 * SECOND);
    assert.deepEqual(seeds().slice(2), [seed(2)], "after 3 s");
    await world.clock.pass(1 * HOUR);
    assert.lengthOf(world.asked, 3);
    assert.equal(failure(1).status, "action-required");
  });

  // Faults: a timer longer than the longest is due at once, again and again; a paper is
  // not asked for at its recheck. The coverage that an unknown DOI leaves belongs to
  // that DOI: a lookup that gives another work then takes its place, and the old work is
  // checked in silence; or its date, which has passed, asks every few seconds.
  it("looks an unknown DOI up again after 30 days, and refuses another work then", async function () {
    // What the clock of the tests does with such a timer, and the loop is real.
    let early = false;
    const timer = setTimeout(() => (early = true), LONGEST_TIMER_MS + 1);
    await computer([1 * HOUR], 1);
    world.clock.clear(timer);
    await realDelay(50);
    assert.isTrue(early, "the platform's own timer is due at once");

    const before = await a.computer.store.paper(paper(0));
    const corrected = "10.1000/p0.corrected";
    world.workOf = () => undefined;
    await start(false);
    await world.correct({ 0: corrected });
    await monitor(1, true);
    await world.clock.pass(5 * SECOND);
    assert.sameMembers(world.lookedUp, [corrected, doi(1)]);
    assert.isAtMost(world.clock.longest, LONGEST_TIMER_MS);
    await world.clock.pass(30 * DAY - 1 * MINUTES);
    assert.isAtMost(world.clock.longest, LONGEST_TIMER_MS);
    assert.lengthOf(world.lookedUp, 2);

    world.workOf = (_, wanted) => (wanted === corrected ? "W60000" : seed(1));
    await world.clock.pass(2 * MINUTES);
    assert.sameMembers(world.lookedUp.slice(2), [corrected, doi(1)]);
    assert.deepEqual(seeds(), [seed(1)], "neither the old work nor the new");
    assert.isUndefined(failure(0));
    const after = await a.computer.store.paper(paper(0));
    for (const kept of ["seed", "startedAt", "lastCheck"] as const)
      assert.deepEqual(after![kept], before![kept], kept);
    assert.deepInclude(after!.coverage!, {
      status: "supported",
      identifier: corrected,
      seedOpenAlexId: "W60000",
    });
    assert.deepEqual(await a.computer.list(paper(0)), ["W1"]);
    await world.clock.pass(1 * HOUR);
    assert.lengthOf(world.lookedUp, 4, "no second lookup");
    assert.lengthOf(world.asked, 1);
  });

  // Fault: a corrected DOI is due until it has a list, so that a request that fails for
  // this paper alone is repeated every few seconds, past its retry or the user.
  for (const [refused, what] of [
    ["incomplete", "at its retry"],
    [400, "never while it needs the user"],
  ] as const)
    it(`asks for a corrected DOI whose request has failed ${what}`, async function () {
      await computer([1 * HOUR]);
      world.workOf = () => seed(0);
      world.refuses = () => refused;
      await start(false);
      await world.correct({ 0: "10.1000/p0.corrected" });
      await world.clock.pass(5 * SECOND);
      assert.lengthOf(world.asked, 1);
      const retry = failure(0).nextAttemptAt;
      assert.equal(retry !== undefined, refused === "incomplete");
      const until = retry ? Date.parse(retry) : world.clock.now() + 2 * DAY;
      await world.clock.pass(until - world.clock.now() - 1 * SECOND);
      assert.lengthOf(world.asked, 1, "not before");
      await world.clock.pass(20 * SECOND);
      assert.lengthOf(world.asked, retry ? 2 : 1);
    });

  // Fault: the request for the old DOI ends after the correction and settles it, so its
  // failure holds the new DOI back.
  it("asks for a DOI that is corrected during the request for the old one", async function () {
    await computer([2 * DAY]);
    world.workOf = () => seed(0);
    const before = await a.lastCheck(0);
    let release!: () => void;
    world.beforeAnswer = () => {
      world.beforeAnswer = undefined;
      return new Promise<void>((resolve) => (release = resolve));
    };
    await start(false);
    await world.clock.pass(20 * SECOND);
    assert.lengthOf(world.asked, 1);
    await world.correct({ 0: "10.1000/p0.corrected" });
    await world.clock.pass(10 * SECOND);
    release();
    await world.clock.pass(20 * SECOND);
    assert.deepEqual(world.lookedUp, ["10.1000/p0.corrected"]);
    assert.lengthOf(world.asked, 2);
    assert.isAbove(await a.lastCheck(0), before);
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    await world.clock.pass(1 * HOUR);
    assert.lengthOf(world.asked, 2);
  });

  /** Paper 0 with a check of an hour ago has got another DOI, and paper 1, which nobody
   * has checked, is new here. Neither has been asked for yet. */
  const marked = async () => {
    await computer([1 * HOUR], 1);
    world.workOf = (_, wanted) => seed(parseInt(wanted.split("/p")[1]));
    await start(true, 7 * MINUTES);
    await world.correct({ 0: "10.1000/p0.corrected" });
    await monitor(1, true);
    assert.isEmpty([...world.lookedUp, ...world.asked], "before the 3 s");
  };

  // Fault: a changed setting ends what the events have left: the new DOI waits for the time
  // of the old check, and the new paper for the drawn time.
  it("asks for a corrected DOI and a new paper although the checks begin anew", async function () {
    await marked();
    a.checks.restartAutomaticCitationChecks();
    await world.clock.pass(1 * MINUTES);
    assert.sameMembers(world.lookedUp, ["10.1000/p0.corrected", doi(1)]);
    assert.sameMembers(seeds(), [seed(0), seed(1)]);
  });

  // Fault: a stop leaves the marks, or the request that they have asked for. In the case
  // above they are there at this moment.
  it("asks at the ordinary times once the checks were stopped", async function () {
    await marked();
    const due = (await a.lastCheck(0)) + DAY;
    await a.checks.stopAutomaticCitationChecks();
    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(6 * MINUTES);
    assert.isEmpty([...world.lookedUp, ...world.asked]);
    await world.clock.pass(3 * MINUTES);
    assert.deepEqual(seeds(), [seed(1)], "after the drawn time");
    await world.clock.pass(due - 1 * SECOND - world.clock.now());
    assert.lengthOf(world.asked, 1);
    await world.clock.pass(9 * MINUTES);
    assert.deepEqual(seeds(), [seed(1), seed(0)]);
    assert.deepEqual(world.lookedUp, [doi(1), "10.1000/p0.corrected"]);
  });
});
