/**
 * What test files of C12 share that run side by side, so that no Zotero has all of the
 * long cases: the cases of several computers (`checks`, `checksMany`) and the
 * enumeration of what is known of a paper (`checksAll`, `checksAllDrawn`).
 */
import { assert } from "chai";
import {
  automaticCheckTargetId,
  parseAutomaticCheckRecoveryState,
  type PendingAutomaticCheckTarget,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import { config } from "../../package.json";
import type { PaperRecord } from "../../src/modules/trackerStore/contract";
import { settledValue } from "../trackerStore/fixtures";
import { iso, seededRandom } from "../trackerStoreFixtures";
import { Account, assertSynced, type Computer } from "./fixtures";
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

/* ------------------------------------------------- several computers --- */

const file = Services.env.get("TEST_RECORD")?.replace(/\.jsonl$/, ".txt");
const report = async (text: string) => {
  if (file)
    await IOUtils.writeUTF8(file, `${text}\n`, { mode: "appendOrCreate" });
};

/** Of the present case, by `computers`. */
export let account: Account;
export let world: World;

/** Computers that hold the same `count` papers, last checked at the same time. */
export const computers = async (
  names: string[],
  count: number,
  lastCheck: (now: number) => number,
): Promise<Checker[]> => {
  account = await Account.create();
  world = new World(count + 1);
  const at = lastCheck(world.clock.now());
  if (count) await account.push(checked(0, count, () => at));
  const all: Checker[] = [];
  for (const name of names) all.push(await world.computer(name, account));
  world.openAlex();
  return all;
};
export const stores = (all: Checker[]): Computer[] =>
  all.map((one) => one.computer);
export const numbers = (count: number) =>
  Array.from({ length: count }, (_, n) => n);

/**
 * Known, and the plan decides on its figure: two computers that wake together with
 * the same single paper check it twice. With more papers the random order, the
 * notices and the second look keep the number low; in the order of the last checks
 * both would ask for everything.
 */
export async function overdueOnTwoComputers(
  count: number,
  limit: number,
): Promise<void> {
  const { random } = Math;
  Math.random = seededRandom(17);
  try {
    const all = await computers(["A", "B"], count, (now) => now - 2 * DAY);
    // Every pass that asks for papers writes when it begins (scheduleContract.ts).
    let passes = 0;
    const { set } = world.library.prefs;
    world.library.prefs.set = function (name, value) {
      if (name.endsWith("autoCheckLastAttempt")) passes++;
      return set.call(this, name, value);
    };
    // The worst case: the same drawn time.
    for (const one of all) one.start(0);
    await world.clock.pass((count + 60) * SECOND + 5 * MINUTES);
    for (const n of numbers(count))
      assert.isAtLeast(world.askedFor(n).length, 1, `paper ${n}`);
    const { duplicates } = world;
    const interrupted = passes - all.length;
    await report(
      `${count} overdue papers on two computers at once: ${duplicates} requests twice, ${interrupted} passes begun again after a page of the other computer`,
    );
    // A page in the middle of a pass leaves the monitored set known.
    assert.equal(interrupted, 0, `${interrupted} passes begun again`);
    assert.isAtMost(duplicates, limit);
    await assertSynced(account, stores(all), "afterwards");
  } finally {
    Math.random = random;
  }
}

/* ------------------------------------------- one time for every paper --- */

/** Of a DOI that OpenAlex did not know: its recheck is over, or still to come. */
const COVERAGE = ["none", "supported", "recheck over", "recheck ahead"];
const EVENTS = ["none", "new here", "new by a page", "other DOI"];
/** "over": another computer has checked the paper since. */
const FAILURES = ["none", "retry", "needs the user", "over"];
const LAST = ["none", "fresh", "old"];
/** "fails" is a failure of this paper alone. */
const ANSWERS = ["list", "not found", "another work", "incomplete", "fails"];

const cases = COVERAGE.flatMap((coverage) =>
  EVENTS.flatMap((event) =>
    FAILURES.flatMap((failure) =>
      LAST.flatMap((last) =>
        ANSWERS.map((answer) => ({ coverage, event, failure, last, answer })),
      ),
    ),
  ),
).filter(
  ({ coverage, event, failure, last, answer }) =>
    !(failure === "over" && last === "none") &&
    // The stored coverage is that of the DOI before.
    !(event === "other DOI" && coverage !== "supported") &&
    // Nothing is asked.
    !(coverage === "recheck ahead" && answer !== "list"),
);
type Case = (typeof cases)[number];

/** Whether a paper is asked for within two hours. */
function isAsked({ coverage, event, failure, last }: Case): boolean {
  if (event === "other DOI") return true;
  if (coverage === "recheck ahead") return false;
  // An event ends the failure.
  if (event === "none" && failure === "retry") return true;
  if (event === "none" && failure === "needs the user") return false;
  return last !== "fresh";
}

const TITLE = `asks for none of ${cases.length} papers twice before its time, and leaves none out`;

/** The case on "manual", without a delay, or with the drawn time. */
export function oneTimeForEveryPaper(delayMs: number): void {
  describe("C12 one time for every paper", function () {
    this.timeout(600_000);

    let world: World;

    afterEach(async function () {
      await world.leave();
    });

    const target = (n: number) =>
      automaticCheckTargetId(1, paper(n).split("/").at(-1)!);
    const corrected = (n: number) => `${doi(n)}.corrected`;

    /** What the account holds of a paper before the events. */
    const row = (n: number, one: Case, now: number): PaperRecord => {
      const at = { none: 0, fresh: now - 1 * HOUR, old: now - 2 * DAY }[
        one.last
      ];
      const [full] = checked(n, 1, () => at || now - 2 * DAY).papers!;
      const { coverage } = full;
      if (one.coverage.startsWith("recheck"))
        coverage!.value = {
          source: "openalex",
          identifier: doi(n),
          status: "temporarily-unavailable",
          reason: "openalex-not-found",
          assessedAt: iso(now - 30 * DAY),
          nextRecheckAt: iso(
            now + (one.coverage === "recheck over" ? -1 * MINUTES : 1 * DAY),
          ),
        };
      if (one.coverage === "none") delete full.coverage;
      if (one.event.startsWith("new")) delete full.monitored;
      if (!at) {
        delete full.seed;
        delete full.startedAt;
        delete full.lastCheck;
      }
      return full;
    };

    const kept = (
      n: number,
      one: Case,
      now: number,
    ): PendingAutomaticCheckTarget => {
      const at = iso(
        { over: now - 3 * DAY }[one.failure] ?? now - 10 * MINUTES,
      );
      return {
        targetId: target(n),
        ...(one.failure === "retry"
          ? {
              status: "retry-pending",
              failureKind: "server",
              nextAttemptAt: iso(now + 30 * MINUTES),
            }
          : { status: "action-required", failureKind: "response" }),
        firstFailedAt: at,
        lastFailedAt: at,
        attemptCount: 1,
      };
    };

    // Faults: a mark, a past recheck date or an answer that leaves nothing behind makes a
    // paper due again at once, for ever; one that nobody asks for and that has neither a
    // time nor a failure that is shown; one that is asked for because of an event.
    it(`${TITLE}, ${delayMs ? "with the drawn time" : "on manual"}`, async function () {
      const account = await Account.create();
      // One more, whose DOI cannot be used.
      const count = cases.length;
      world = new World(count + 1);
      const { clock } = world;
      const now = clock.now();
      const papers = cases.map((one, n) => row(n, one, now));
      await account.push({
        papers: [...papers, ...ruled(now, paper(count)).papers!],
        relationships: cases.flatMap((one, n) =>
          one.last === "none" ? [] : checked(n, 1, () => now).relationships!,
        ),
        works: [{ id: "W1" }],
      });
      const a: Checker = await world.computer("A", account);
      world.openAlex();
      await world.correct({ [count]: "" });
      world.library.prefs.set(
        `${config.prefsPrefix}.autoCheckRecoveryState`,
        serializeAutomaticCheckRecoveryState({
          version: 1,
          pending: Object.fromEntries(
            cases.flatMap((one, n) =>
              one.failure === "none" ? [] : [[target(n), kept(n, one, now)]],
            ),
          ),
        }),
      );
      const numberOf = (about: string) =>
        about.startsWith("W")
          ? (Number(about.slice(1)) - 50_000) % 10_000
          : parseInt(about.split("/p")[1]);
      world.workOf = (_, wanted) => {
        const n = numberOf(wanted);
        const { answer } = cases[n];
        if (answer === "not found") return undefined;
        return answer === "another work" ? `W${60_000 + n}` : seed(n);
      };
      world.refuses = ({ seed: work }) =>
        ({ "not found": 404, incomplete: "incomplete" as const, fails: 400 })[
          cases[numberOf(work)].answer
        ];

      let arrival = 0;
      const start = clock.now();
      /** From what is stored now: when a paper may be asked for. Never is Infinity;
       * -Infinity says that nothing is known of it. */
      const time = (n: number, delayed = true): number => {
        const {
          coverage,
          lastCheck,
          seed: listWork,
        } = settledValue(a.computer.runtime.projection.summary(paper(n)))!;
        const { event } = cases[n];
        const present = event === "other DOI" ? corrected(n) : doi(n);
        if (
          coverage?.identifier === present &&
          coverage.status === "supported" &&
          listWork &&
          coverage.seedOpenAlexId !== listWork
        )
          return Infinity;
        const failure = parseAutomaticCheckRecoveryState(
          world.pref("autoCheckRecoveryState"),
        ).pending[target(n)];
        const last = lastCheck ? Date.parse(lastCheck.at) : -Infinity;
        let at = last + DAY;
        if (failure && Date.parse(failure.lastFailedAt) > last)
          at = Date.parse(failure.nextAttemptAt ?? "") || Infinity;
        const from = event === "new by a page" ? arrival : start;
        if (delayed && delayMs) at = Math.max(at, from) + delayMs;
        return coverage?.identifier === present && coverage.nextRecheckAt
          ? Math.max(at, Date.parse(coverage.nextRecheckAt))
          : at;
      };
      const told = (n: number) => `${n}: ${JSON.stringify(cases[n])}`;
      const wrong: string[] = [];
      /** The last attempt for a paper: when it began, and what it has asked. */
      const attempts = new Map<number, { at: number; asked: string[] }>();
      world.onRequest = (about) => {
        const n = numberOf(about);
        const at = clock.now();
        const last = attempts.get(n);
        // The requests of one attempt follow each other closely: a lookup and a list,
        // each once.
        if (last && at - last.at < 5 * SECOND) {
          if (last.asked.includes(about)) wrong.push(`at once, ${told(n)}`);
          last.asked.push(about);
          return;
        }
        const before = last?.at;
        attempts.set(n, { at, asked: [about] });
        const { event } = cases[n];
        if (before !== undefined) {
          const due = time(n);
          if (!(due > before && due <= at)) wrong.push(`again, ${told(n)}`);
        } else if (event !== "other DOI") {
          if (time(n, event !== "new here") > at)
            wrong.push(`too early, ${told(n)}`);
        }
      };

      a.coordinate({
        active: () => delayMs > 0,
        beforeChecks: async () => {},
        delayMs,
      });
      a.checks.startMonitoringProjection();
      a.checks.startAutomaticCitationChecks();
      const having = (event: string) =>
        cases.flatMap((one, n) => (one.event === event ? [n] : []));
      await a.computer.write({
        papers: having("new here").map((n) => ({
          path: paper(n),
          monitored: true,
        })),
      });
      await world.correct(
        Object.fromEntries(having("other DOI").map((n) => [n, corrected(n)])),
      );
      // So that its time and that of the start differ.
      await clock.pass(1 * MINUTES);
      arrival = clock.now();
      await account.push(ruled(arrival, ...having("new by a page").map(paper)));
      await a.computer.cycle();
      await clock.pass(2 * HOUR);

      assert.isEmpty(wrong);
      for (const [n, one] of cases.entries()) {
        assert.equal(attempts.has(n), isAsked(one), told(n));
        assert.isAbove(time(n), clock.now() - 3 * MINUTES, told(n));
      }
      assert.isFalse(attempts.has(count), "without a DOI");
    });
  });
}
