/**
 * C13: from a click on one computer to the changed list on another, in real time. The
 * notice is made up: Realtime cannot run here, so the test carries the revision of the
 * push to both computers at once. What Realtime itself needs comes on top. The numbers
 * are a report: only a clear multiple of what is usual fails, on a busy computer too.
 */
import { assert } from "chai";
import { PAPER_A } from "../trackerStoreFixtures";
import { Clock, realDelay } from "../testClock";
import { Account, assertSynced, cleanUpSync } from "./fixtures";
import { leaveStations, Station } from "./scheduleFixtures";

/** Real timers, and the real time. */
const timers = {
  set: (action: () => void, ms: number): unknown => setTimeout(action, ms),
  clear: (handle: unknown) => clearTimeout(handle as number),
};
/** In milliseconds, of which 300 are the wait for further clicks. */
const LIMIT = 10_000;
const file = Services.env.get("TEST_RECORD")?.replace(/\.jsonl$/, ".txt");

describe("C13 from a click to the other computer", function () {
  this.timeout(120_000);

  afterEach(async function () {
    leaveStations();
    await cleanUpSync();
  });

  // Faults: a wait that is too much between the click and the other computer; the
  // notice of one's own push that costs another request.
  it("changes the list on the other computer soon, with one push and one pull", async function () {
    const account = await Account.create();
    const clock = new Clock();
    const a = await Station.create("A", account, clock, timers);
    const b = await Station.create("B", account, clock, timers);
    await a.computer.check(PAPER_A, []);
    clock.time += 60_000;
    await a.computer.check(PAPER_A, ["W1", "W2", "W3", "W4", "W5"]);
    for (const { computer } of [a, b, a, b]) await computer.cycle();
    for (const one of [a, b]) one.start();
    const before = a.computer.onPoint;
    a.computer.onPoint = async (point) => {
      await before?.(point);
      if (point.name !== "request.push" || point.when !== "after") return;
      const { revision } = point.call!.answer as { revision: number };
      for (const { handlers } of [...a.open, ...b.open])
        handlers.changed(revision);
    };
    // The first cycle opens the notices; the user need not wait 10 s for it here.
    for (const one of [a, b]) await one.schedule.syncNow();
    assert.lengthOf([...a.open, ...b.open], 2);

    const unread = async () =>
      (await b.computer.store.paper(PAPER_A))!.unreadCount;
    assert.equal(await unread(), 5);
    const took: number[] = [];
    for (const [n, work] of ["W1", "W2", "W3", "W4", "W5"].entries()) {
      a.computer.calls = [];
      b.computer.calls = [];
      const start = Date.now();
      assert.isTrue(
        await a.computer.runtime.mark({ paper: PAPER_A, work, read: true }),
      );
      while ((await unread()) !== 4 - n) {
        assert.isBelow(Date.now() - start, LIMIT, `${work} arrives`);
        await realDelay(5);
      }
      took.push(Date.now() - start);
      await realDelay(400);
      assert.deepEqual(
        [a, b].map(({ computer }) => computer.calls.map(({ name }) => name)),
        [["push"], ["pull"]],
      );
    }
    if (file)
      await IOUtils.writeUTF8(
        file,
        `From a click to the other computer's store, without Realtime: ${took.join(", ")} ms\n`,
        { mode: "appendOrCreate" },
      );
    await assertSynced(account, [a.computer, b.computer], "afterwards");
  });
});
