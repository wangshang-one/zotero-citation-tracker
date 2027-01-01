/**
 * C12: several computers of one account and the requests to OpenAlex. A paper that one
 * computer has checked is not checked by the others. The plugin's own wake logic, the
 * real client, store and server; OpenAlex is a stand-in that counts. The drawn times
 * are the test's. What cannot be avoided is reported, not judged: the numbers stand in
 * the record of the run.
 */
import { assert } from "chai";
import { assertSynced } from "./fixtures";
import {
  account,
  computers,
  numbers,
  overdueOnTwoComputers,
  stores,
  world,
} from "./checksCases";
import {
  checked,
  type Checker,
  DAY,
  HOUR,
  MINUTES,
  paper,
  SECOND,
  seed,
} from "./checksFixtures";

describe("C12 OpenAlex checks across computers", function () {
  this.timeout(600_000);

  afterEach(async function () {
    await world.leave();
  });

  // Fault: linked computers hold the same last checks, so the same paper falls due
  // everywhere in the same second, and nearly every request is made twice.
  it("checks each paper once on an ordinary day", async function () {
    const all = await computers(["A", "B"], 5, (now) => now - DAY + 2 * HOUR);
    const [a, b] = all;
    a.start(1 * MINUTES);
    b.start(6 * MINUTES);
    await world.clock.pass(2 * HOUR);
    assert.isEmpty(world.asked, "nothing is due, or it waits for its time");
    await world.clock.pass(1 * MINUTES + 30 * SECOND);
    for (const n of numbers(5)) assert.deepEqual(world.askedFor(n), ["A"]);
    await world.clock.pass(20 * MINUTES);
    assert.lengthOf(world.asked, 5, "B has them from A");
    await assertSynced(account, stores(all), "after the day");

    // The next day begins from the checks of this one.
    await world.clock.pass(DAY);
    for (const n of numbers(5)) assert.deepEqual(world.askedFor(n), ["A", "A"]);
  });

  // Fault: the other computer sees a paper that was just monitored after a second and
  // checks it as if its own user had asked.
  it("checks a paper just monitored only where the user did it", async function () {
    const all = await computers(["A", "B"], 0, () => 0);
    const [a, b] = all;
    a.start(1 * MINUTES);
    b.start(6 * MINUTES);
    await world.clock.pass(20 * MINUTES);
    await a.computer.write({ papers: [{ path: paper(0), monitored: true }] });
    await world.clock.pass(10 * SECOND);
    assert.deepEqual(world.askedFor(0), ["A"], "after 3 s, not after a minute");
    await world.clock.pass(20 * MINUTES);
    assert.deepEqual(world.askedFor(0), ["A"], "and not by B");
    await assertSynced(account, stores(all), "afterwards");
    assert.deepEqual(await b.computer.list(paper(0)), ["W1"]);
  });

  // Fault: two computers that are turned on together in the morning.
  it("checks each paper once when both start at the same time", async function () {
    const all = await computers(["A", "B"], 5, (now) => now - 3 * DAY);
    all[0].start(1 * MINUTES);
    all[1].start(6 * MINUTES);
    await world.clock.pass(30 * MINUTES);
    for (const n of numbers(5)) assert.deepEqual(world.askedFor(n), ["A"]);
    await assertSynced(account, stores(all), "afterwards");
  });

  // Fault: a computer that wakes checks what another one has checked meanwhile,
  // because its pass begins before its pull has ended.
  it("does not check after a sleep what another computer has checked", async function () {
    const all = await computers(["B"], 4, (now) => now - HOUR);
    const [b] = all;
    b.start(1 * MINUTES);
    await world.clock.pass(20 * MINUTES);
    assert.isEmpty(world.asked);
    // Another computer checks three of the four while this one sleeps.
    const at = world.clock.now() + 23 * HOUR;
    await account.push(checked(0, 3, () => at));
    await world.clock.sleep(24 * HOUR);
    await world.clock.pass(20 * MINUTES);
    assert.deepEqual(
      world.asked.map((one) => one.seed),
      [seed(3)],
    );
    assert.equal(await b.lastCheck(0), at);
    await assertSynced(account, stores(all), "afterwards");
  });

  it("asks for 1 overdue on two computers with few duplicates", async function () {
    await overdueOnTwoComputers(1, 1);
  });

  // The coverage of a first check can sync ahead of that check's result.
  it("skips automatic checks when another computer's coverage names a different work from the saved list", async function () {
    const all = await computers(["A", "B"], 0, () => 0);
    const [a, b] = all;
    // OpenAlex has two works for this DOI and has answered each computer with one.
    world.workOf = (computer) => (computer === "A" ? "W9001" : "W9002");
    const monitored = [{ path: paper(0), monitored: true }];
    await a.computer.write({ papers: monitored });
    const run = async (one: Checker) => {
      const pass = one.checks.runAutomaticCitationCheck(true);
      await world.clock.pass(2 * SECOND);
      const summary = await pass;
      const seen = `${one.name}: ${JSON.stringify(summary)}`;
      assert.deepInclude(summary, { checked: 1, failures: 0 }, seen);
    };
    await run(a);
    await a.computer.cycle();
    assert.equal((await a.computer.store.paper(paper(0)))?.seed, "W9001");

    // B does not know that yet. Its cycle falls between its coverage and its check.
    await b.computer.write({ papers: monitored });
    let cycle: Promise<unknown> | undefined;
    world.beforeAnswer = async () => {
      world.beforeAnswer = undefined;
      await (cycle = b.computer.sync.syncNow());
    };
    const first = b.checks.runAutomaticCitationCheck(true);
    await world.clock.pass(5 * SECOND);
    await first;
    assert.exists(cycle, "the cycle came between");
    assert.equal(world.asked.at(-1)!.seed, "W9002");
    await a.computer.sync.syncNow();
    const row = await a.computer.store.paper(paper(0));
    assert.deepInclude(row, { seed: "W9001" });
    assert.equal(row!.coverage!.seedOpenAlexId, "W9002", "the case is real");

    world.citations = () => ["W1", "W2"];
    world.clock.time += DAY;
    const previousRequests = [world.asked.length, world.lookedUp.length];
    const pass = a.checks.runAutomaticCitationCheck(true);
    await world.clock.pass(2 * SECOND);
    assert.deepInclude(await pass, {
      checked: 0,
      skippedUnavailable: 1,
      failures: 0,
    });
    assert.deepEqual(
      [world.asked.length, world.lookedUp.length],
      previousRequests,
    );
    assert.deepEqual(await a.computer.list(paper(0)), ["W1"]);
  });
});
