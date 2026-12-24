/**
 * C13, a measurement: npm run test:sync -- size. It belongs to no other run.
 *
 * The times and the longest holds of the main thread at the size the plan is made
 * for. Only the end state decides whether a case passes. The report lies beside the
 * logs that the runner names, as `size.txt`. SYNC_TEST_RELATIONSHIPS=23000 gives a
 * short run.
 */
import { assert } from "chai";
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import { iso, LOW_WRITER, START } from "../trackerStoreFixtures";
import {
  Account,
  cleanUpSync,
  Computer,
  factsOf,
  type Point,
} from "./fixtures";

const RELATIONSHIPS = Number(
  Services.env.get("SYNC_TEST_RELATIONSHIPS") || 640_000,
);
/** As in the measurement of the server (scripts/sync-server/measure.mjs). */
const WORKS = Math.ceil(RELATIONSHIPS * 0.74);
const PAPERS = Math.ceil(RELATIONSHIPS / 128);
/** First checks collected without a connection, each of 128 citations. */
const FIRST_CHECKS = Math.ceil(PAPERS / 5);
/** The citations of one very large check. */
const LARGE = Math.ceil(RELATIONSHIPS / 12.8);
/** Holds from here on are listed. The plan's limit is 100 ms. */
const LISTED = 50;

const file = Services.env.get("TEST_RECORD")?.replace(/\.jsonl$/, ".txt");
async function line(text: string): Promise<void> {
  if (file)
    await IOUtils.writeUTF8(file, `${text}\n`, { mode: "appendOrCreate" });
}

const title = (n: number) =>
  `Work ${n} on ${"the squeezed light of coupled silicon nitride resonators ".repeat(2).slice(0, 60 + (n % 50))}`;
const workOf = (n: number) => `W${2_000_000_000 + n * 11}`;
const paperOf = (n: number) =>
  `users/7/items/${n.toString(36).toUpperCase().padStart(8, "0")}`;

/** Batches of 5,000 rows that make the whole state. */
function* state(): Generator<RecordBatch> {
  const stamp = { sequence: START, writer: LOW_WRITER };
  for (let from = 0; from < PAPERS; from += 5000)
    yield {
      papers: Array.from({ length: Math.min(5000, PAPERS - from) }, (_, i) => ({
        path: paperOf(from + i),
        seed: workOf(WORKS + from + i),
        startedAt: iso(START),
        monitored: { value: true, stamp },
        lastCheck: {
          value: { at: iso(START), totalCount: 128, missing: [] },
          stamp,
        },
      })),
    };
  for (let from = 0; from < WORKS; from += 5000)
    yield {
      works: Array.from({ length: Math.min(5000, WORKS - from) }, (_, i) => ({
        id: workOf(from + i),
        facts: { value: factsOf(title(from + i)), stamp },
        ...((from + i) % 5 === 0 && {
          mark: { value: (from + i) % 2 === 0, stamp },
        }),
      })),
    };
  for (let from = 0; from < RELATIONSHIPS; from += 5000)
    yield {
      relationships: Array.from(
        { length: Math.min(5000, RELATIONSHIPS - from) },
        (_, i) => ({
          // Paper by paper: the store counts each paper of a batch again.
          paper: paperOf(Math.floor((from + i) / 128)),
          work: workOf(((from + i) * 7919) % WORKS),
          firstSeen: iso(START + ((from + i) % 100_000)),
          alert: (from + i) % 5 === 0,
        }),
      ),
    };
}

/** The pauses of the memory's clean-up, the one cause that no call shows. */
const pauses: { end: number; what: string }[] = [];
const collector = {
  observe(_subject: unknown, topic: string, data: string) {
    const { max_pause: pause, duration } = JSON.parse(data) as {
      max_pause?: number;
      duration?: number;
    };
    pauses.push({
      end: performance.now(),
      what: `${topic.replace("-statistics", "")}, ${pause === undefined ? `${duration} ms in all` : `longest pause ${pause} ms`}`,
    });
  },
};
const TOPICS = ["garbage-collection-statistics", "cycle-collection-statistics"];
const NOTIFY = "javascript.options.mem.notify";

/** Runs `action`, and reports its time and the longest holds with their moment. */
async function measured(
  what: string,
  computer: Computer,
  action: () => Promise<unknown>,
): Promise<void> {
  let at = "the start";
  const since = new Map<string, number>();
  const spent = new Map<string, number[]>();
  computer.onPoint = ({ name, when }: Point) => {
    at = `${when === "before" ? "during" : "after"} ${name}`;
    const now = performance.now();
    if (when === "before") since.set(name, now);
    else {
      spent.set(name, [
        ...(spent.get(name) ?? []),
        now - (since.get(name) ?? now),
      ]);
    }
  };
  const began = performance.now();
  let last = began;
  let longest = 0;
  const holds: { from: number; ms: number; at: string }[] = [];
  let before = at;
  const tick = () => {
    const now = performance.now();
    const ms = now - last;
    if (ms > longest) longest = ms;
    // The hold began at the moment of the tick before it.
    if (ms > LISTED)
      holds.push({
        from: last,
        ms,
        at: before === at ? at : `${before} to ${at}`,
      });
    last = now;
    before = at;
  };
  const timer = setInterval(tick, 4);
  try {
    await action();
  } finally {
    tick();
    clearInterval(timer);
    computer.onPoint = undefined;
    const seconds = ((performance.now() - began) / 1000).toFixed(1);
    await line(
      `${what}: ${seconds} s, longest hold ${longest.toFixed(0)} ms, ${holds.length} above ${LISTED} ms, ${holds.filter(({ ms }) => ms > 100).length} above 100 ms`,
    );
    const mean = (times: number[]) =>
      (times.reduce((sum, ms) => sum + ms, 0) / times.length).toFixed(0);
    for (const [name, times] of spent) {
      const tenth = Math.ceil(times.length / 10);
      const course = Array.from({ length: 10 }, (_, n) =>
        times.slice(n * tenth, (n + 1) * tenth),
      ).filter((part) => part.length);
      await line(
        `  ${name}: ${times.length} times, ${mean(times)} ms each${times.length > 20 ? `, in their order ${course.map(mean).join(", ")}` : ""}`,
      );
    }
    for (const hold of holds) {
      const cause = pauses
        .filter(({ end }) => end > hold.from && end < hold.from + hold.ms + 100)
        .map((pause) => pause.what);
      await line(
        `  ${hold.ms.toFixed(0)} ms ${hold.at}${cause.length ? ` (${cause.join("; ")})` : ""}`,
      );
    }
  }
}

describe("C13 size", function () {
  this.timeout(60 * 60_000);

  let account: Account;
  let a: Computer;
  let b: Computer;

  before(async function () {
    Services.prefs.setBoolPref(NOTIFY, true);
    for (const topic of TOPICS) Services.obs.addObserver(collector, topic);
    await line(
      `${RELATIONSHIPS} relationships, ${WORKS} works, ${PAPERS} papers`,
    );
    account = await Account.create();
    a = await Computer.create("A", account);
    a.light = true;
    for (const batch of state()) await a.store.apply(batch);
  });

  after(async function () {
    for (const topic of TOPICS) Services.obs.removeObserver(collector, topic);
    Services.prefs.clearUserPref(NOTIFY);
    await cleanUpSync();
  });

  /** Everything is on both sides, by the sums, which cost little at this size. */
  const assertSums = async (computer: Computer) => {
    const { revision, sums } = await account.summary();
    const { cursor, pending, ...own } = await computer.store.summary();
    assert.deepEqual(own, sums);
    assert.deepEqual([cursor, pending], [String(revision), 0]);
  };

  it("links a large store", async function () {
    await measured("Linking", a, () => a.link());
    await assertSums(a);
    assert.equal((await a.store.summary()).relationships.rows, RELATIONSHIPS);
  });

  it("catches up from nothing", async function () {
    b = await Computer.create("B", account);
    b.light = true;
    await measured("Catching up from nothing", b, () => b.link());
    await assertSums(b);
  });

  it("sends many first checks that were collected without a connection", async function () {
    for (let n = 0; n < FIRST_CHECKS; n++)
      await a.runtime.recordCheck({
        paper: paperOf(10_000_000 + n),
        seed: workOf(100_000_000 + n),
        at: iso(START + n),
        totalCount: 128,
        complete: true,
        works: Array.from({ length: 128 }, (_, i) => ({
          id: workOf(20_000_000 + n * 100 + i),
          facts: factsOf(title(n * 100 + i)),
        })),
      });
    await measured(`Sending ${FIRST_CHECKS} first checks`, a, () => a.cycle());
    await assertSums(a);
    await measured("Fetching them", b, () => b.cycle());
    await assertSums(b);
  });

  it("sends one very large check", async function () {
    await a.runtime.recordCheck({
      paper: paperOf(20_000_000),
      seed: workOf(200_000_000),
      at: iso(START),
      totalCount: LARGE,
      complete: true,
      works: Array.from({ length: LARGE }, (_, i) => ({
        id: workOf(40_000_000 + i),
        facts: factsOf(title(i)),
      })),
    });
    await measured(`Sending one check of ${LARGE} citations`, a, () =>
      a.cycle(),
    );
    await assertSums(a);
    await measured("Fetching it", b, () => b.cycle());
    await assertSums(b);
  });
});
