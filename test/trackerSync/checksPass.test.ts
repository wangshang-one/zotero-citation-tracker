/**
 * C12: one pass of the automatic checks on a computer that shares its account. What
 * the schedule would answer comes from the test; the store and the plugin's own wake
 * logic are real.
 */
import { assert } from "chai";
import {
  automaticCheckTargetId,
  emptyAutomaticCheckRecoveryState,
  parseAutomaticCheckRecoveryState,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import type { CheckCoordination } from "../../src/modules/trackerStore/scheduleContract";
import { config } from "../../package.json";
import { seededRandom } from "../trackerStoreFixtures";
import { Account } from "./fixtures";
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
import { own } from "./scheduleFixtures";

const recovery = `${config.prefsPrefix}.autoCheckRecoveryState`;

describe("C12 a pass of the checks", function () {
  this.timeout(180_000);

  let account: Account;
  let world: World;
  let a: Checker;

  afterEach(async function () {
    await world.leave();
  });

  /** A linked computer whose `count` papers were last checked `ago` before now, each
   * one second after the paper before it. Zotero has two more, which nobody has checked
   * or monitors. */
  const computer = async (count: number, ago: number, monitored = true) => {
    account = await Account.create();
    world = new World(count + 2);
    const at = world.clock.now() - ago;
    const batch = checked(0, count, (n) => at + n * SECOND);
    if (!monitored) for (const row of batch.papers!) delete row.monitored;
    await account.push(batch);
    a = await world.computer("A", account);
    world.openAlex();
  };
  const coordinate = (given: Partial<CheckCoordination> = {}) =>
    a.coordinate({
      active: () => true,
      beforeChecks: async () => {},
      delayMs: 0,
      ...given,
    });
  const seeds = () => world.asked.map((one) => one.seed);
  const all = (count: number) => Array.from({ length: count }, (_, n) => n);

  /** `beforeChecks` that waits until it is let go, or until its pass is given up. */
  const waiting = () => {
    const seen = { calls: 0, release: () => {} };
    const beforeChecks = (signal: AbortSignal) => {
      seen.calls++;
      return new Promise<void>((resolve) => {
        seen.release = resolve;
        signal.addEventListener("abort", () => resolve());
      });
    };
    return { seen, beforeChecks };
  };

  // Faults: a computer without a link whose checks come later than before; a drawn time
  // that does not reach the wake.
  for (const [what, active, late] of [
    ["at its time without a link", false, 0],
    ["later by the drawn time with one", true, 7 * MINUTES],
  ] as const)
    it(`checks a paper that falls due ${what}`, async function () {
      await computer(1, DAY - 1 * HOUR);
      const due = world.clock.now() + 1 * HOUR;
      coordinate({ active: () => active, delayMs: 7 * MINUTES });
      a.checks.startAutomaticCitationChecks();
      await world.clock.pass(1 * HOUR + late - 1 * SECOND);
      assert.isEmpty(world.asked);
      await world.clock.pass(20 * SECOND);
      assert.lengthOf(world.asked, 1);
      assert.isAtLeast(world.asked[0].at, due + late);
    });

  // Fault: the drawn time is counted from "now" whenever the wake is set again. Every
  // page and every click sets it again, so a computer in use would never check.
  it("checks overdue papers after the drawn time although something changes all the time", async function () {
    await computer(1, 2 * DAY);
    coordinate({ delayMs: 7 * MINUTES });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    for (const n of all(8)) {
      if (n < 7) assert.isEmpty(world.asked, `${n} min after the start`);
      await a.computer.write({ papers: [{ path: own(n), monitored: true }] });
      await world.clock.pass(1 * MINUTES);
    }
    assert.deepEqual(seeds(), [seed(0)]);
  });

  // Fault: what the user has just done waits for minutes as if it had fallen due.
  it("does not delay a paper monitored here", async function () {
    await computer(1, 1 * HOUR);
    coordinate({ delayMs: 7 * MINUTES });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    await a.computer.write({ papers: [{ path: paper(1), monitored: true }] });
    await world.clock.pass(5 * SECOND);
    assert.deepEqual(seeds(), [seed(1)]);
  });

  /** Zotero has started, on "automatic" or "manual", and the drawn time is 7 min. */
  const start = async (automatic = true) => {
    coordinate({ active: () => automatic, delayMs: 7 * MINUTES });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(5 * SECOND);
  };

  // Faults: only a paper that is monitored itself counts as the user's own; the click
  // that a page brings back is taken for that of another computer.
  it("checks the papers of a collection monitored here after 3 s", async function () {
    await computer(1, 1 * HOUR);
    const path = world.collection(1, 2);
    await start();
    await Promise.all([
      a.computer.write({ collections: [{ path, monitored: true }] }),
      // Made up: the page of a pull, right behind the click.
      a.computer.runtime.apply(ruled(world.clock.now(), path)),
    ]);
    await world.clock.pass(6 * SECOND);
    assert.sameMembers(seeds(), [seed(1), seed(2)]);
  });

  // Fault: a stored check that is not looked at because nothing is linked, or because
  // the user has just clicked.
  it("does not ask again, without a link, for a paper stopped and monitored within the interval", async function () {
    await computer(1, 1 * HOUR);
    await a.computer.sync.unlink();
    coordinate({ active: () => false });
    a.checks.startMonitoringProjection();
    a.checks.startAutomaticCitationChecks();
    const click = async (monitored: boolean, ...papers: number[]) => {
      const rows = papers.map((n) => ({ path: paper(n), monitored }));
      await a.computer.write({ papers: rows });
      await world.clock.pass(5 * SECOND);
    };
    await click(false, 0);
    await click(true, 0, 1);
    assert.deepEqual(seeds(), [seed(1)]);
    await world.clock.pass(1 * HOUR);
    assert.deepEqual(seeds(), [seed(1)]);
  });

  // Fault: a paper with another DOI waits for a day, because it was just checked.
  it("checks a paper after 3 s when its DOI is corrected", async function () {
    await computer(1, 1 * HOUR);
    await start();
    // OpenAlex has the same work for both.
    world.workOf = () => seed(0);
    await world.correct({ 0: "10.1000/p0.corrected" });
    await world.clock.pass(5 * SECOND);
    assert.deepEqual(seeds(), [seed(0)]);
  });

  // Fault: the lookup of the new DOI is kept although its check is refused. The next
  // pass then checks the old work, as if it were that of the new DOI.
  it("refuses a corrected DOI that leads to another work, each time", async function () {
    await computer(1, 1 * HOUR);
    await start();
    const before = await a.computer.store.paper(paper(0));
    const corrected = "10.1000/p0.corrected";
    world.workOf = () => "W60000";
    world.citations = () => ["W1", "W2"];
    const refused = async (times: number) => {
      const what = `refusal ${times}`;
      assert.lengthOf(world.lookedUp, times, what);
      assert.equal(world.lookedUp.at(-1), corrected, what);
      assert.isEmpty(world.asked, `${what}: neither the old work nor the new`);
      const { pending } = parseAutomaticCheckRecoveryState(
        world.pref("autoCheckRecoveryState"),
      );
      assert.deepInclude(
        pending[target(0)],
        { status: "action-required", attemptCount: times },
        `${what} is told`,
      );
      assert.deepEqual(await a.computer.store.paper(paper(0)), before, what);
      assert.deepEqual(await a.computer.list(paper(0)), ["W1"], what);
    };
    await world.correct({ 0: corrected });
    await world.clock.pass(5 * SECOND);
    await refused(1);
    const pass = a.checks.runAutomaticCitationCheck(true);
    await world.clock.pass(5 * SECOND);
    assert.deepInclude(await pass, { checked: 0, failures: 1 });
    await refused(2);
  });

  // Faults: the papers that another computer monitors are checked by both, at once or
  // because the time is counted from the start of Zotero or from the last check; or
  // here by nobody, because the wake is not set again; a rule that comes once more
  // begins the time anew.
  for (const [what, later, collected] of [
    ["of a collection, just after the start,", 0, true],
    ["of a collection, an hour after the start,", 1 * HOUR, true],
    ["themselves, an hour after the start,", 1 * HOUR, false],
  ] as const)
    it(`checks papers monitored elsewhere by a rule ${what} after the drawn time`, async function () {
      // Paper 0 has an old check, the two others have none.
      await computer(1, 2 * DAY, false);
      const path = world.collection(0, 1, 2);
      const rules = collected ? [path] : all(3).map(paper);
      await start();
      await world.clock.pass(later);
      const brought = async () => {
        await account.push(ruled(world.clock.now(), ...rules));
        await a.computer.cycle();
      };
      await brought();
      await world.clock.pass(4 * MINUTES);
      await brought();
      await world.clock.pass(3 * MINUTES - 1 * SECOND);
      assert.isEmpty(world.asked, "the drawn time from the page on");
      await world.clock.pass(1 * MINUTES);
      assert.sameMembers(seeds(), [seed(0), seed(1), seed(2)]);
      await world.clock.pass(1 * HOUR);
      assert.lengthOf(world.asked, 3, "once");
    });

  // Faults: a computer on "manual" asks again for everything that the pages bring; a
  // paper that nobody has checked waits for the drawn time, or for ever.
  it("asks on manual only for the papers of a page that nobody has just checked", async function () {
    await computer(0, 0);
    await start(false);
    const at = world.clock.now() - 1 * HOUR;
    const { papers, ...rest } = checked(0, 1, () => at);
    const others = ruled(world.clock.now(), paper(1)).papers!;
    await account.push({ ...rest, papers: [...papers!, ...others] });
    await a.computer.cycle();
    assert.equal(await a.lastCheck(0), at, "the check comes with the rule");
    await world.clock.pass(20 * SECOND);
    assert.deepEqual(seeds(), [seed(1)]);
    await world.clock.pass(1 * HOUR);
    assert.deepEqual(seeds(), [seed(1)]);
  });

  // Faults: a paper that Zotero's own sync brings into a monitored collection is asked
  // for on every computer, on "manual" or always; one that nobody has checked waits;
  // one that is left out is forgotten, or falls due without the drawn time, because it
  // was new a day before.
  for (const mode of ["automatic", "manual"])
    it(`asks on ${mode} for a paper that comes into a monitored collection only when it was not just checked`, async function () {
      await computer(1, 1 * HOUR, false);
      const path = world.collection();
      await a.computer.write({ collections: [{ path, monitored: true }] });
      await start(mode === "automatic");
      await world.put(path, 1);
      await world.clock.pass(5 * SECOND);
      assert.deepEqual(seeds(), [seed(1)]);
      // After it, so that no later check sets the wake for this one.
      await world.put(path, 0);
      await world.clock.pass(22 * HOUR);
      assert.deepEqual(seeds(), [seed(1)]);
      const late = mode === "automatic" ? 7 * MINUTES : 0;
      await world.clock.pass(1 * HOUR - 1 * MINUTES + late);
      assert.deepEqual(seeds(), [seed(1)], "not before its time");
      await world.clock.pass(2 * MINUTES);
      assert.deepEqual(seeds(), [seed(1), seed(0)], "at its own time");
    });

  // Faults: a pass that does not wait for the pull; a second pass that begins while the
  // first one waits; a request after the plugin has stopped, or a stop that waits for
  // the pull; a user's click that waits for it, or that ends the checks of later days.
  it("waits for the pull before an automatic pass only, and ends at a stop", async function () {
    await computer(1, 2 * DAY);
    const { seen, beforeChecks } = waiting();
    coordinate({ beforeChecks });
    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(1 * MINUTES);
    assert.equal(seen.calls, 1);
    assert.isEmpty(world.asked, "it waits");
    assert.isUndefined(await a.checks.runAutomaticCitationCheck());
    assert.equal(seen.calls, 1, "one pass at a time");

    await a.checks.stopAutomaticCitationChecks();
    seen.release();
    await world.clock.pass(1 * HOUR);
    assert.isEmpty(world.asked, "stopped");

    a.checks.startAutomaticCitationChecks();
    await world.clock.pass(1 * MINUTES);
    assert.equal(seen.calls, 2);
    const click = a.checks.runAutomaticCitationCheck(true, undefined, {
      manual: true,
    });
    await world.clock.pass(2 * SECOND);
    assert.lengthOf(world.asked, 1, "at once for the user");
    assert.deepInclude(await click, { checked: 1 });
    seen.release();
    await world.clock.pass(DAY - 1 * MINUTES);
    assert.lengthOf(world.asked, 1, "the pass that waited is given up");
    assert.equal(seen.calls, 2);

    await world.clock.pass(2 * MINUTES);
    assert.equal(seen.calls, 3, "the next day");
    seen.release();
    await world.clock.pass(2 * SECOND);
    assert.lengthOf(world.asked, 2);
  });

  const target = (n: number) =>
    automaticCheckTargetId(1, paper(n).split("/").at(-1)!);

  /**
   * A pass over four overdue papers, the last two with a failure behind them. During
   * its first request two others are checked elsewhere now, and one was checked
   * elsewhere so long ago that it is still due.
   */
  const overtaken = async (manual: boolean) => {
    await computer(4, 2 * DAY);
    coordinate();
    const now = world.clock.now();
    let state = emptyAutomaticCheckRecoveryState();
    for (const n of [2, 3])
      state = recordAutomaticCheckFailure(
        state,
        target(n),
        "server",
        now - DAY,
      );
    world.library.prefs.set(
      recovery,
      serializeAutomaticCheckRecoveryState(state),
    );
    let done: number[] = [];
    let first = -1;
    world.beforeAnswer = async (asked) => {
      world.beforeAnswer = undefined;
      first = Number(asked.seed.slice(1)) - 50_000;
      const [old, ...fresh] = all(4).filter((n) => n !== first);
      done = fresh;
      const at = world.clock.now();
      // Made up: the page of a pull with the checks of another computer.
      await a.computer.runtime.apply(checked(old, 1, () => at - 30 * HOUR));
      for (const n of fresh)
        await a.computer.runtime.apply(checked(n, 1, () => at));
    };
    const pass = a.checks.runAutomaticCitationCheck(manual, undefined, {
      manual,
    });
    await world.clock.pass(1 * MINUTES);
    return { summary: await pass, first, done };
  };

  // Faults: a paper asked for although the pull has brought its check during the pass;
  // one left out that is still due; a retry of a failure that is over asks once more; a
  // paper that nobody asked for counted as checked or as failed.
  it("looks again before each paper, and leaves out what another computer has checked", async function () {
    const { summary, done } = await overtaken(false);
    assert.sameMembers(
      seeds(),
      all(4)
        .filter((n) => !done.includes(n))
        .map(seed),
    );
    assert.equal(summary!.checked, 2);
    assert.equal(summary!.failures, 0);
    await world.clock.pass(DAY - 1 * HOUR);
    assert.lengthOf(world.asked, 2, "nothing more before the next day");
  });

  // Fault: the user asks for a check now and gets none.
  it("checks every paper that the user asks for", async function () {
    await overtaken(true);
    assert.sameMembers(seeds(), all(4).map(seed));
  });

  // Fault: two computers that go through the same list in the same order meet at each
  // paper. Without a link the order is random too.
  it("takes the papers in random order", async function () {
    const { random } = Math;
    Math.random = seededRandom(5);
    try {
      const count = 12;
      await computer(count, 2 * DAY);
      const pass = async () => {
        world.asked.length = 0;
        const run = a.checks.runAutomaticCitationCheck(true);
        await world.clock.pass(count * SECOND);
        await run;
        assert.sameMembers(seeds(), all(count).map(seed));
        return seeds();
      };
      const first = await pass();
      assert.notDeepEqual(first, all(count).map(seed), "the oldest first");
      assert.notDeepEqual(await pass(), first, "the oldest first again");
    } finally {
      Math.random = random;
    }
  });
});
