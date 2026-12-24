/**
 * C12: what holds for OpenAlex as a whole and not for one paper (17.14 of the design):
 * that it cannot be reached, and that it refuses the key of this computer. The store,
 * the projection, the checks and what they make of an answer are the plugin's own.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import { oldestCheckFirst, randomOrder } from "../trackerStore/checkOrder";
import { seededRandom } from "../trackerStoreFixtures";
import { Account, lostConnection } from "./fixtures";
import {
  checked,
  type Checker,
  DAY,
  HOUR,
  MINUTES,
  paper,
  ruled,
  SECOND,
  seed,
  World,
} from "./checksFixtures";

describe("C12 OpenAlex as a whole", function () {
  this.timeout(180_000);

  let account: Account;
  let world: World;
  let a: Checker;
  /** Every request for a paper, a lookup or a list. */
  let requests: { paper: number; at: number }[];

  beforeEach(oldestCheckFirst);

  afterEach(async function () {
    randomOrder();
    await world.leave();
  });

  /** A computer whose paper number `n` was last checked `ago[n]` before now, or never
   * when all are "never". It has one more, which nobody has checked or monitors. */
  const start = async (ago: number[] | number, prepare = () => {}) => {
    account = await Account.create();
    const count = typeof ago === "number" ? ago : ago.length;
    world = new World(count + 1);
    const now = world.clock.now();
    await account.push(
      typeof ago === "number"
        ? ruled(now, ...all(count).map(paper))
        : checked(0, count, (n) => now - ago[n]),
    );
    a = await world.computer("A", account);
    world.openAlex();
    requests = [];
    world.onRequest = (about) =>
      requests.push({
        paper: about.startsWith("W")
          ? Number(about.slice(1)) - 50_000
          : parseInt(about.split("/p")[1]),
        at: world.clock.now(),
      });
    prepare();
    a.coordinate({
      active: () => false,
      beforeChecks: async () => {},
      delayMs: 0,
    });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(30 * SECOND);
  };
  const seeds = () => world.asked.map((one) => one.seed);
  const all = (count: number) => Array.from({ length: count }, (_, n) => n);
  const overdue = (count: number) => all(count).map(() => 2 * DAY);
  const monitor = (n: number) =>
    a.computer.write({ papers: [{ path: paper(n), monitored: true }] });
  /** The user's Check Now. Whether it has got through. */
  const checkNow = async () => {
    const ended = a.checks
      .runAutomaticCitationCheck(true, undefined, { manual: true })
      .then(
        () => true,
        () => false,
      );
    await world.clock.pass(10 * SECOND);
    return ended;
  };
  /** The user opens a paper that is not monitored. */
  const view = async (n: number) => {
    const ended = a.checks.fetchItemCitationCheck(world.item(n));
    await world.clock.pass(1 * SECOND);
    await ended;
  };
  /** The same with a DOI that OpenAlex does not know: the answer is a 404. */
  const viewUnknown = async (n: number) => {
    world.workOf = () => undefined;
    const ended = a.checks.fetchItemCitationCheck(world.item(n)).then(
      () => "found",
      (error: { reason?: string }) => error.reason,
    );
    await world.clock.pass(1 * SECOND);
    assert.equal(await ended, "openalex-not-found");
  };
  const failures = () => {
    const { retryPending, actionRequired } =
      a.checks.getAutomaticCheckRecoverySummary();
    return { retryPending, actionRequired };
  };

  /** Requests that follow each other within half a minute: when the first went out, in
   * minutes after the first of all, the papers they were for, and how many they were. */
  const attempts = () => {
    const found: { at: number; papers: Set<number>; count: number }[] = [];
    let before = -Infinity;
    for (const one of requests) {
      if (one.at - before > 30 * SECOND)
        found.push({ at: one.at, papers: new Set(), count: 0 });
      found.at(-1)!.papers.add(one.paper);
      found.at(-1)!.count++;
      before = one.at;
    }
    return found.map(({ at, papers, count }) => ({
      at: Math.round((at - found[0].at) / MINUTES),
      papers: [...papers],
      count,
    }));
  };
  /** Each attempt was for one paper and took at most so many requests: a 503 is repeated
   * twice within its request, and no other failure is. */
  const assertSingle = (most: number) => {
    for (const { at, papers, count } of attempts()) {
      assert.lengthOf(papers, 1, `the attempt at ${at} min`);
      assert.isAtMost(count, most, `the attempt at ${at} min`);
    }
  };
  const times = () => attempts().map(({ at }) => at);
  /** The key's cooldown after a 429 runs on the real clock. */
  const pass = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) {
      a.checks.clearOpenAlexRequestAdmission();
      await world.clock.pass(1 * MINUTES);
    }
  };

  /* ---- it cannot be reached ---- */

  // Faults: the failure is noted at the paper that was asked for, so that in random order
  // another one fails each time and the wait never grows; a rate limit whose own pause of
  // a minute is all; a wait that goes on from the last outage; papers left out afterwards;
  // an attempt that begins again at once for the same paper.
  for (const down of [503, 429, "offline"] as const)
    it(`asks after 5, 15, 30 and 60 min for one paper while OpenAlex cannot be reached: ${down}`, async function () {
      // Its error is made in real time, and kept.
      await Account.create();
      await lostConnection().catch(() => {});
      await start(overdue(20), () => {
        Math.random = seededRandom(5);
        world.down = down;
      });
      await pass(100);
      assert.deepEqual(times(), [0, 5, 20, 50]);
      assertSingle(down === 503 ? 3 : 1);
      assert.isAbove(new Set(seeds()).size, 1, "the order is random");

      world.down = undefined;
      const before = world.asked.length;
      await pass(20);
      assert.equal(times()[4], 110);
      assert.sameMembers(seeds().slice(before), all(20).map(seed));

      // A day later it is down once more.
      await world.clock.pass(DAY - 20 * MINUTES);
      assert.lengthOf(world.asked, before + 20);
      requests.length = 0;
      world.down = down;
      await pass(40);
      assert.deepEqual(times(), [0, 5, 20]);
      assertSingle(down === 503 ? 3 : 1);
    });

  // Faults: the wait of the service takes the place of the longer pause that OpenAlex has
  // asked for; a paper that is new here does not wait for it; a failure that brings its own
  // time does not count as a step, or its pause goes on after a later one without.
  it("waits as long as a 429 asks when that is longer, and counts it as a step", async function () {
    await start(overdue(20), () => {
      Math.random = seededRandom(5);
      world.down = 429;
      world.retryAfter = 20 * 60;
    });
    await pass(6);
    await monitor(20);
    await pass(13);
    assert.deepEqual(times(), [0]);
    // The second step is 15 min and the third 30.
    world.retryAfter = undefined;
    await pass(10);
    assert.deepEqual(times(), [0, 20]);
    world.retryAfter = 10 * 60;
    await pass(50);
    assert.deepEqual(times(), [0, 20, 35, 65]);
    assertSingle(1);
  });

  // Fault: the answer to the lookup of a DOI sets the number of the failures to 0, so that
  // the wait stays at 5 min while no list comes.
  it("waits longer each time although the lookups are answered", async function () {
    await start(20, () => {
      Math.random = seededRandom(5);
      world.refuses = () => 503;
    });
    await world.clock.pass(100 * MINUTES);
    assert.deepEqual(times(), [0, 5, 20, 50]);
    assert.isAbove(world.lookedUp.length, 1);
    assertSingle(1 + 3);
  });

  // Faults: an event, or the notice that the set is known again, asks although nobody can
  // answer; another computer's check of the paper that has failed lets the others go; the
  // settings page names a time at which nothing happens; a click that fails puts the next
  // attempt off, or counts as one of its steps.
  it("holds every paper back but not the user, whose failure changes nothing", async function () {
    await start(overdue(4), () => (world.down = 503));
    // So that a request of the events is an attempt of its own.
    await world.clock.pass(1 * MINUTES);
    await monitor(4);
    await world.correct({ 1: "10.1000/p1.corrected" });
    await world.unknownForAMoment();
    const at = world.clock.now();
    await account.push(checked(0, 1, () => at));
    await a.computer.cycle();
    await world.clock.pass(3 * MINUTES);
    assert.deepEqual(times(), [0]);
    assert.deepEqual(attempts()[0].papers, [0]);

    await world.clock.pass(2 * MINUTES);
    assert.deepEqual(times(), [0, 5]);
    assertSingle(3);
    const [, { papers }] = attempts();
    assert.notInclude(papers, 0, "it has a new check");
    const { nextRetryAt } = a.checks.getAutomaticCheckRecoverySummary();
    assert.isAtLeast(
      new Date(nextRetryAt!).getTime(),
      requests[0].at + 20 * MINUTES,
      "what the settings page names",
    );

    assert.isFalse(await checkNow());
    assert.lengthOf(times(), 3, "at once for the user");
    await world.clock.pass(50 * MINUTES);
    const [, , click, ...later] = times();
    assert.isBelow(click, 10);
    assert.deepEqual(later, [20, 50]);
    assertSingle(3);
  });

  // Faults: OpenAlex answers again, and the papers go on waiting; the wait ends, and
  // nobody sets the wake; a 404 is taken for no answer.
  for (const what of ["a view", "a view with a 404", "the health probe"])
    it(`asks 3 s after an answer to ${what}`, async function () {
      await start(overdue(3), () => (world.down = 503));
      world.asked.length = 0;
      const ask = () =>
        what === "a view"
          ? view(3)
          : what === "a view with a 404"
            ? viewUnknown(3)
            : a.checks.refreshOpenAlexHealth(true, true);
      const failed = ask().catch(() => {});
      await world.clock.pass(20 * SECOND);
      await failed;
      assert.isEmpty(
        seeds().filter((one) => one !== seed(3)),
        "no answer",
      );
      world.down = undefined;
      world.asked.length = 0;
      const answered = ask();
      await world.clock.pass(1 * SECOND);
      await answered;
      await world.clock.pass(5 * SECOND);
      assert.sameMembers(
        seeds().filter((one) => one !== seed(3)),
        [seed(1), seed(2)],
      );
      await world.clock.pass(6 * MINUTES);
      assert.equal(seeds().at(-1), seed(0), "at its own retry");
    });

  // Fault: a wait, or its number, that is kept over a restart.
  it("begins without the wait after a restart of the checks", async function () {
    await start(overdue(4), () => (world.down = 503));
    await world.clock.pass(6 * MINUTES);
    assert.deepEqual(times(), [0, 5]);
    a.checks.restartAutomaticCitationChecks();
    await world.clock.pass(8 * MINUTES);
    const [first, second, third, fourth, ...more] = times();
    assert.deepEqual([first, second, fourth - third], [0, 5, 5]);
    assert.isAtMost(third, 7);
    assert.isEmpty(more);
  });

  // Fault: a list that lacks a work is taken for a service that cannot be reached.
  it("asks for a paper at its time beside one with an incomplete list", async function () {
    await start([2 * DAY, DAY - 3 * MINUTES], () => {
      world.refuses = ({ seed: one }) =>
        one === seed(0) ? "incomplete" : undefined;
    });
    await world.clock.pass(2 * MINUTES);
    assert.deepEqual(seeds(), [seed(0)]);
    await world.clock.pass(1 * MINUTES);
    assert.deepEqual(seeds(), [seed(0), seed(1)]);
    await world.clock.pass(3 * MINUTES);
    assert.deepEqual(seeds(), [seed(0), seed(1), seed(0)], "its retry");
  });

  /* ---- it refuses the key ---- */

  /** OpenAlex refuses the key at the first paper. The others wait. */
  const refused = async (...ago: number[]) => {
    await start(ago, () => {
      world.refuses = ({ computer: key }) => (key === "A" ? 401 : undefined);
    });
    await world.clock.pass(20 * MINUTES);
    assert.deepEqual(seeds(), [seed(0)]);
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 1 });
    world.asked.length = 0;
  };

  // Faults: the pause outlasts an answer that shows that the key is good: no paper is
  // asked for any more, and nothing says why; a click that is refused lets the checks go,
  // or a 404, which does not show that the key is good.
  it("goes on after a Check Now with the same key", async function () {
    await refused(2 * DAY, 2 * DAY);
    assert.isFalse(await checkNow());
    await viewUnknown(2);
    await world.clock.pass(1 * HOUR);
    assert.lengthOf(world.asked, 1, "refused once more");
    assert.equal(a.checks.currentAutomaticCheckPause()?.kind, "authentication");
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 1 });
    world.refuses = () => undefined;
    world.asked.length = 0;
    assert.isTrue(await checkNow());
    assert.sameMembers(seeds(), [seed(0), seed(1)]);
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    await world.clock.pass(DAY + 1 * MINUTES);
    assert.sameMembers(seeds().slice(2), [seed(0), seed(1)], "a day later");
  });

  // As above; also a failure that only a check of its own paper ends.
  it("goes on after a view has got an answer with the same key", async function () {
    await refused(2 * DAY, DAY - 1 * HOUR);
    world.refuses = () => undefined;
    await view(2);
    assert.deepEqual(seeds(), [seed(2)]);
    await world.clock.pass(5 * SECOND);
    assert.deepEqual(seeds(), [seed(2), seed(0)]);
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
    await world.clock.pass(1 * HOUR);
    assert.deepEqual(seeds(), [seed(2), seed(0), seed(1)], "at its time");
  });

  const newKey = () =>
    a.checks.setOpenAlexApiKey("new", {
      load: async () => "new",
      save: async () => {},
      remove: async () => {},
    });

  // Fault: the failure of the old key goes only while the checks run by themselves: the
  // paper waits for the user although the key is good.
  it("asks for the paper of the old key when the new one came while checks were by hand", async function () {
    await refused(2 * DAY, 2 * DAY);
    const mode = `${config.prefsPrefix}.checkMode`;
    world.library.prefs.set(mode, "manual");
    a.checks.restartAutomaticCitationChecks();
    await newKey();
    await world.clock.pass(1 * HOUR);
    assert.isEmpty(world.asked);
    world.library.prefs.set(mode, "automatic");
    a.checks.restartAutomaticCitationChecks();
    await world.clock.pass(20 * SECOND);
    assert.sameMembers(seeds(), [seed(0), seed(1)]);
  });

  // Faults: another computer's check ends the failure of the key that this computer
  // has: the settings page asks for nothing any more, while no paper is asked for; the
  // new key then asks for the paper that has a new check.
  it("keeps the failure of its key when another computer has checked the paper", async function () {
    await refused(2 * DAY, 2 * DAY);
    const at = world.clock.now();
    await account.push(checked(0, 1, () => at));
    await a.computer.cycle();
    // A reconciliation, and a pass that would begin.
    await monitor(2);
    await world.clock.pass(3 * HOUR);
    assert.isEmpty(world.asked);
    assert.equal(a.checks.currentAutomaticCheckPause()?.kind, "authentication");
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 1 });
    await newKey();
    await world.clock.pass(10 * SECOND);
    assert.sameMembers(seeds(), [seed(1), seed(2)]);
    assert.deepEqual(failures(), { retryPending: 0, actionRequired: 0 });
  });
});
