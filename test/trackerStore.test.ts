import { assert } from "chai";
import {
  type CheckResult,
  type Coverage,
  type PaperRecord,
  type RecordBatch,
  type RelationshipRecord,
  type Stamp,
  type StoreChange,
  type TrackerStore,
  type WorkFacts,
  type WorkRecord,
} from "../src/modules/trackerStore/contract";
import { readDeviceId } from "../src/modules/trackerStore/deviceMarker";
import { defaultStoreEnvironment } from "../src/modules/trackerStore/storeEnvironment";
import { assertRejects } from "./assertRejects";
import {
  ACCOUNT,
  CHAIN,
  COLLECTION_A,
  COLLECTION_B,
  HIGH_WRITER,
  JOURNAL,
  LOCAL_COLLECTION,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  LOW_WRITER,
  MINUTE,
  OTHER_ACCOUNT,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  START,
  UNRELATED,
  UUID,
  assertCounts,
  assertPushesAll,
  check,
  cleanUp,
  environment,
  findAlerts,
  iso,
  mergedBatches,
  normalized,
  linkAcknowledged,
  normalizedEntry,
  openStore,
  pagesOf,
  pendingOf,
  readLog,
  recordsOf,
  stampsIn,
  stateOf,
  temporaryFolder,
  unreadOf,
  type TestEnvironment,
} from "./trackerStoreFixtures";

const COVERAGE: Coverage = {
  source: "openalex",
  identifier: "10.1000/a",
  status: "supported",
  assessedAt: iso(START),
  nextRecheckAt: iso(START + 1440 * MINUTE),
};

/** W1 of 2018, W2 of 2020 and W3 of 2022. */
const [OLDEST, MIDDLE, NEWEST] = CHAIN.map((facts, index) => ({
  id: `W${index + 1}`,
  facts,
}));

const later = iso(START + MINUTE);

const stamp = (sequence: number, writer = LOW_WRITER): Stamp => ({
  sequence,
  writer,
});

async function newStore(): Promise<{
  env: TestEnvironment;
  store: TrackerStore;
}> {
  const env = await environment();
  return { env, store: await openStore(env) };
}

/** Runs `action` and requires that the store wrote and answered nothing new. */
async function assertWritesNothing(
  env: TestEnvironment,
  store: TrackerStore,
  action: () => Promise<unknown>,
  what: string,
): Promise<void> {
  const state = await stateOf(store);
  const log = (await readLog(env)).entries.length;
  const steps = env.steps.length;
  await action();
  assert.deepEqual(await stateOf(store), state, `${what}: state`);
  assert.lengthOf((await readLog(env)).entries, log, `${what}: log`);
  assert.lengthOf(env.steps, steps, `${what}: steps`);
}

/** As `assertWritesNothing`, for a call that rejects with the named error. */
async function assertRefused(
  env: TestEnvironment,
  store: TrackerStore,
  name: string,
  action: () => Promise<unknown>,
  what: string,
): Promise<unknown> {
  const state = await stateOf(store);
  const log = (await readLog(env)).entries.length;
  const failure = await assertRejects(action);
  assert.equal((failure as Error).name, name, `${what}: ${String(failure)}`);
  assert.deepEqual(await stateOf(store), state, `${what}: state`);
  assert.lengthOf((await readLog(env)).entries, log, `${what}: log`);
  assert.isFalse(store.stopped, `${what}: the store goes on`);
  return failure;
}

async function collectionStamp(
  store: TrackerStore,
  path: string,
): Promise<Stamp> {
  return (await store.records()).collections!.find((row) => row.path === path)!
    .monitored.stamp;
}

const card = async (store: TrackerStore, paper: string, work: string) =>
  (await store.citations(paper)).find((row) => row.work === work);

describe("tracker store", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  describe("writes", function () {
    it("stores one change under one stamp and finds it again after a restart", async function () {
      const { env, store } = await newStore();
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
        papers: [
          { path: PAPER_A, monitored: true, coverage: COVERAGE },
          { path: PAPER_B, monitored: false },
        ],
      });
      const records = await recordsOf(store);
      assert.lengthOf(stampsIn(records), 1);
      const only = records.collections![0].monitored.stamp;
      assert.deepEqual(
        records,
        normalized({
          collections: [
            { path: COLLECTION_A, monitored: { value: true, stamp: only } },
          ],
          papers: [
            {
              path: PAPER_A,
              monitored: { value: true, stamp: only },
              coverage: { value: COVERAGE, stamp: only },
            },
            { path: PAPER_B, monitored: { value: false, stamp: only } },
          ],
        }),
      );
      assert.deepEqual(await store.collections(), [
        { path: COLLECTION_A, monitored: true },
      ]);
      const summary = await store.paper(PAPER_A);
      assert.deepEqual(summary, {
        path: PAPER_A,
        monitored: true,
        seed: null,
        startedAt: null,
        lastCheck: null,
        coverage: COVERAGE,
        knownCount: 0,
        unreadCount: 0,
      });
      assert.isUndefined(await store.paper("users/7/items/ZZZZ9999"));

      await store.close();
      const again = await openStore(env);
      assert.deepEqual(await recordsOf(again), records);
      assert.deepEqual(await again.paper(PAPER_A), summary);
    });

    it("writes nothing and uses no stamp for values that are already stored", async function () {
      const { env, store } = await newStore();
      const change: StoreChange = {
        collections: [{ path: COLLECTION_A, monitored: true }],
        papers: [{ path: PAPER_A, monitored: true, coverage: COVERAGE }],
      };
      await store.setAccount(ACCOUNT);
      await store.write(change);
      const first = await collectionStamp(store, COLLECTION_A);
      for (const same of [change, {}, { collections: [], papers: [] }])
        await assertWritesNothing(env, store, () => store.write(same), "write");

      // The clock stands still, so a used stamp would show as a gap.
      await store.write({
        collections: [
          { path: COLLECTION_A, monitored: true },
          { path: COLLECTION_B, monitored: true },
        ],
      });
      assert.deepEqual(await collectionStamp(store, COLLECTION_A), first);
      assert.deepEqual(await collectionStamp(store, COLLECTION_B), {
        sequence: first.sequence + 1,
        writer: first.writer,
      });
      assert.deepEqual(
        (await pendingOf(store))
          .at(-1)!
          .batch!.collections!.map((row) => row.path),
        [COLLECTION_B],
        "the outbox holds only what changed",
      );
    });

    it("rejects input that breaks the contract, writes nothing and goes on", async function () {
      const { env, store } = await newStore();
      await store.setAccount(ACCOUNT);
      await findAlerts(store, env, PAPER_A, ["W1"]);
      const valid = { path: COLLECTION_B, monitored: true };
      const changes: Record<string, StoreChange> = {
        "an empty path": {
          collections: [valid, { path: "", monitored: true }],
        },
        "a path without a key": {
          collections: [
            valid,
            { path: "users/7/collections", monitored: true },
          ],
        },
        "an unknown library": {
          collections: [
            valid,
            { path: "feeds/7/collections/CCCC3333", monitored: true },
          ],
        },
        "an item as a collection": {
          collections: [valid, { path: PAPER_A, monitored: true }],
        },
        "a collection as a paper": {
          collections: [valid],
          papers: [{ path: COLLECTION_A, monitored: true }],
        },
        "a coverage time that is not canonical": {
          collections: [valid],
          papers: [
            {
              path: PAPER_A,
              coverage: { ...COVERAGE, assessedAt: "2026-12-20" },
            },
          ],
        },
        "an unknown coverage status": {
          collections: [valid],
          papers: [
            {
              path: PAPER_A,
              coverage: { ...COVERAGE, status: "maybe" as "supported" },
            },
          ],
        },
      };
      for (const [what, change] of Object.entries(changes))
        await assertRefused(
          env,
          store,
          "StoreInputError",
          () => store.write(change),
          what,
        );

      const checks: Record<string, Partial<CheckResult>> = {
        "a path that is no item": { paper: COLLECTION_A },
        "a seed that is no work ID": { seed: "9001" },
        "a work that is no work ID": { works: [{ id: "X1" }] },
        "a time that is not canonical": { at: "2026-12-20T12:00:00Z" },
        "a negative total": { totalCount: -1 },
        "a total that is no number": { totalCount: Number.NaN },
      };
      for (const [what, change] of Object.entries(checks))
        await assertRefused(
          env,
          store,
          "StoreInputError",
          () => store.recordCheck(check(env, PAPER_A, ["W1", "W2"], change)),
          what,
        );

      const row = (changed: Partial<Stamp>): RecordBatch => ({
        collections: [
          { path: COLLECTION_B, monitored: { value: true, stamp: stamp(1) } },
        ],
        works: [
          {
            id: "W1",
            mark: { value: true, stamp: { ...stamp(1), ...changed } },
          },
        ],
      });
      const batches: Record<string, RecordBatch> = {
        "a sequence of zero": row({ sequence: 0 }),
        "a negative sequence": row({ sequence: -1 }),
        "a fraction": row({ sequence: 1.5 }),
        "an unsafe integer": row({ sequence: 2 ** 53 }),
        "a writer that is no UUID": row({ writer: "" }),
        "a relationship without a valid time": {
          papers: [{ path: PAPER_A, seed: "W9001" }],
          relationships: [
            { paper: PAPER_A, work: "W5", firstSeen: "soon", alert: true },
          ],
        },
        // It comes from a newer version. Taking the rest would lose it, because the
        // cursor moves on.
        "a kind of row that this version does not know": {
          ...row({}),
          datasets: [],
        } as RecordBatch,
      };
      for (const [what, batch] of Object.entries(batches))
        await assertRefused(
          env,
          store,
          "StoreInputError",
          () => store.apply(batch, "refused"),
          what,
        );
      await assertRefused(
        env,
        store,
        "StoreInputError",
        () => store.moveLibrary({ from: PAPER_A, to: "users/8" }),
        "a move of something else than a library",
      );

      await store.write({ collections: [valid] });
      assert.deepEqual(await store.collections(), [valid]);
    });

    it("refuses a second seed for one paper from a check, foreign rows and a move", async function () {
      const { env, store } = await newStore();
      await store.setAccount(ACCOUNT);
      await findAlerts(store, env, PAPER_A, ["W1"]);
      const refused = async (
        action: () => Promise<unknown>,
        what: string,
      ): Promise<string> =>
        (
          (await assertRefused(
            env,
            store,
            "StoreSeedConflictError",
            action,
            what,
          )) as { paper: string }
        ).paper;

      assert.equal(
        await refused(
          () =>
            store.recordCheck(check(env, PAPER_A, ["W2"], { seed: "W9999" })),
          "check",
        ),
        PAPER_A,
      );
      assert.equal(
        await refused(
          () =>
            store.apply(
              {
                collections: [
                  {
                    path: COLLECTION_B,
                    monitored: { value: true, stamp: stamp(1) },
                  },
                ],
                papers: [{ path: PAPER_A, seed: "W9999" }],
              },
              "refused",
            ),
          "apply",
        ),
        PAPER_A,
      );

      await store.apply({
        papers: [
          { path: `${LOCAL_LIBRARY}/items/AAAA1111`, seed: "W9999" },
          { path: LOCAL_PAPER, seed: "W9003" },
        ],
      });
      await refused(
        () => store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" }),
        "move",
      );
    });
  });

  describe("checks", function () {
    it("takes the first complete check as a quiet baseline", async function () {
      const { env, store } = await newStore();
      const at = iso(env.time);
      const outcome = await store.recordCheck(
        check(env, PAPER_A, [{ id: "W2", facts: PREPRINT }, "W1"], {
          totalCount: 7,
        }),
      );
      assert.isTrue(outcome.baselineCreated);
      assert.sameMembers(outcome.newWorks, ["W1", "W2"]);
      assert.equal(outcome.unreadCount, 0);
      assert.deepEqual(await store.paper(PAPER_A), {
        path: PAPER_A,
        monitored: false,
        seed: "W9001",
        startedAt: at,
        lastCheck: { at, totalCount: 7 },
        coverage: null,
        knownCount: 2,
        unreadCount: 0,
      });
      assert.deepEqual(await card(store, PAPER_A, "W2"), {
        work: "W2",
        firstSeen: at,
        facts: PREPRINT,
        alert: false,
        listed: true,
        unread: false,
        versions: [],
      });
      assert.isNull((await card(store, PAPER_A, "W1"))!.facts);
      const records = await recordsOf(store);
      assert.isTrue(
        records.relationships!.every((row) => !row.alert),
        "no alert is stored",
      );
      assert.isTrue(
        (records.works ?? []).every((row) => row.mark === undefined),
        "a baseline creates no mark",
      );
      await assertCounts(store);
    });

    it("turns what a later check finds into unread alerts of that time", async function () {
      const { env, store } = await newStore();
      const started = iso(env.time);
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      env.time += MINUTE;
      const at = iso(env.time);
      const outcome = await store.recordCheck(
        check(env, PAPER_A, ["W1", "W2", "W3"]),
      );
      assert.isFalse(outcome.baselineCreated);
      assert.sameMembers(outcome.newWorks, ["W2", "W3"]);
      assert.equal(outcome.unreadCount, 2);
      const summary = (await store.paper(PAPER_A))!;
      assert.equal(summary.startedAt, started);
      assert.deepEqual(summary.lastCheck, { at, totalCount: 3 });
      assert.include(await card(store, PAPER_A, "W2"), {
        firstSeen: at,
        alert: true,
        unread: true,
      });
      assert.include(await card(store, PAPER_A, "W1"), {
        firstSeen: started,
        alert: false,
        unread: false,
      });
      const repeated = await store.recordCheck(
        check(env, PAPER_A, ["W1", "W2", "W3"]),
      );
      assert.deepEqual(repeated.newWorks, []);
      assert.equal(repeated.unreadCount, 2);
      await assertCounts(store);
    });

    it("takes a known work that a complete check does not return off the list until it returns", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, ["W1", "W2", "W3"]);
      await store.mark({ paper: PAPER_A, work: "W3", read: true });
      env.time += MINUTE;
      const without = await store.recordCheck(check(env, PAPER_A, []));
      assert.equal(without.unreadCount, 0);
      assert.deepEqual(
        (await recordsOf(store)).papers![0].lastCheck!.value.missing,
        ["W1", "W2", "W3"],
      );
      assert.equal((await store.paper(PAPER_A))!.knownCount, 3);
      assert.include(await card(store, PAPER_A, "W1"), {
        alert: true,
        listed: false,
        unread: false,
      });
      await assertCounts(store);

      env.time += MINUTE;
      const back = await store.recordCheck(check(env, PAPER_A, ["W1", "W3"]));
      assert.deepEqual(back.newWorks, []);
      assert.deepEqual(
        await unreadOf(store, PAPER_A),
        ["W1"],
        "never marked means unread again, marked stays read",
      );
      await assertCounts(store);
    });

    it("changes nothing that is listed after an incomplete check", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, ["W1", "W2"]);
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      const before = (await recordsOf(store)).papers;
      env.time += MINUTE;
      // W2 is missing and returned, W1 is listed and not returned.
      const outcome = await store.recordCheck(
        check(env, PAPER_A, ["W2", "W3"], { complete: false, totalCount: 9 }),
      );
      assert.deepEqual(outcome, {
        baselineCreated: false,
        newWorks: ["W3"],
        unreadCount: 2,
      });
      assert.deepEqual((await recordsOf(store)).papers, before);
      assert.isTrue((await card(store, PAPER_A, "W1"))!.listed);
      assert.isFalse((await card(store, PAPER_A, "W2"))!.listed);
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W1", "W3"]);
      await assertCounts(store);
    });

    it("refuses an incomplete check as the start of monitoring", async function () {
      const { env, store } = await newStore();
      await store.write({ papers: [{ path: PAPER_A, monitored: true }] });
      await assertRefused(
        env,
        store,
        "StoreInputError",
        () =>
          store.recordCheck(check(env, PAPER_A, ["W1"], { complete: false })),
        "incomplete baseline",
      );
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      assert.equal((await store.paper(PAPER_A))!.unreadCount, 0);
    });

    it("gives quiet works the start of monitoring and no alert", async function () {
      const { env, store } = await newStore();
      const started = iso(env.time);
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      env.time += MINUTE;
      const outcome = await store.recordCheck(
        check(env, PAPER_A, ["W1", "W2", "W3"], { quiet: ["W2"] }),
      );
      assert.sameMembers(outcome.newWorks, ["W2", "W3"]);
      assert.equal(outcome.unreadCount, 1);
      assert.include(await card(store, PAPER_A, "W2"), {
        firstSeen: started,
        alert: false,
        unread: false,
      });
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W3"]);
      await assertCounts(store);
    });

    // Fails when a check stores that a work is an alert, which no baseline that comes
    // later could take back, or dates it before the start when this clock is behind.
    it("stores of a later find only when it was seen, always after the start, which makes it an unread alert", async function () {
      for (const [after, seen] of [
        [-6 * MINUTE, START + 1],
        [0, START + 1],
        [1, START + 1],
        [2, START + 2],
        [MINUTE, START + MINUTE],
      ]) {
        const label = `a check ${after} ms after the start`;
        const { env, store } = await newStore();
        // Another computer's start, whose citations have not come yet.
        await store.apply({
          papers: [{ path: PAPER_A, seed: "W9001", startedAt: iso(START) }],
        });
        env.time = START + after;
        const outcome = await store.recordCheck(
          check(env, PAPER_A, ["W1", "W2", "W3"], { quiet: ["W3"] }),
        );
        assert.equal(outcome.unreadCount, 2, label);
        const found = (work: string, time: number) => ({
          paper: PAPER_A,
          work,
          firstSeen: iso(time),
          alert: false,
        });
        assert.deepEqual(
          (await recordsOf(store)).relationships,
          [found("W1", seen), found("W2", seen), found("W3", START)],
          label,
        );
        assert.deepInclude(
          await store.paper(PAPER_A),
          {
            startedAt: iso(START),
            lastCheck: { at: iso(env.time), totalCount: 3 },
          },
          `${label}: the check keeps its own time`,
        );
        for (const [work, alert] of [
          ["W1", true],
          ["W2", true],
          ["W3", false],
        ] as const)
          assert.include(
            await card(store, PAPER_A, work),
            { alert, unread: alert },
            `${label}: ${work}`,
          );
        await assertCounts(store);

        for (const [read, unread] of [
          [true, ["W2"]],
          [false, ["W1", "W2"]],
        ] as const) {
          assert.isTrue(
            await store.mark({ paper: PAPER_A, work: "W1", read }),
            `${label}: marked, read ${read}`,
          );
          assert.deepEqual(await unreadOf(store, PAPER_A), [...unread], label);
          await assertCounts(store);
        }

        // The baseline comes, and with it W1 as a work of the start.
        await store.apply({ relationships: [found("W1", START)] });
        assert.deepEqual(await unreadOf(store, PAPER_A), ["W2"], label);
        await assertCounts(store);
      }
    });

    it("writes facts only where they differ", async function () {
      const { env, store } = await newStore();
      await store.setAccount(ACCOUNT);
      await store.recordCheck(
        check(env, PAPER_A, [
          { id: "W1", facts: PREPRINT },
          { id: "W2", facts: UNRELATED },
        ]),
      );
      const factsOf = async () =>
        Object.fromEntries(
          (await recordsOf(store)).works!.map((row) => [row.id, row.facts]),
        );
      const before = await factsOf();
      env.time += MINUTE;
      await store.recordCheck(
        check(env, PAPER_A, [
          { id: "W1", facts: PREPRINT },
          { id: "W2", facts: JOURNAL },
        ]),
      );
      const after = await factsOf();
      assert.deepEqual(after.W1, before.W1);
      assert.deepEqual(after.W2!.value, JOURNAL);
      assert.isAbove(after.W2!.stamp.sequence, before.W2!.stamp.sequence);
      assert.deepEqual(
        normalized((await pendingOf(store)).at(-1)!.batch!).works!.map(
          (row) => row.id,
        ),
        ["W2"],
      );
      await store.recordCheck(check(env, PAPER_A, ["W1", "W2"]));
      assert.deepEqual(await factsOf(), after, "a check without facts");
    });
  });

  describe("marks", function () {
    it("covers every paper that a work cites, now and later", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, ["W1", "W2"]);
      await findAlerts(store, env, PAPER_B, ["W2"]);
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W1", read: true }),
      );
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W2", read: true }),
      );
      assert.equal((await store.paper(PAPER_B))!.unreadCount, 0);
      env.time += MINUTE;
      const outcome = await store.recordCheck(
        check(env, PAPER_B, ["W1", "W2"]),
      );
      assert.deepEqual(outcome.newWorks, ["W1"]);
      assert.equal(outcome.unreadCount, 0);
      assert.include(await card(store, PAPER_B, "W1"), {
        alert: true,
        unread: false,
      });
      await assertCounts(store);

      assert.isTrue(
        await store.mark({ paper: PAPER_B, work: "W1", read: false }),
      );
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W1"]);
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W1"]);
      await assertCounts(store);
    });

    it("never takes a quiet baseline for a mark", async function () {
      const { env, store } = await newStore();
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      await findAlerts(store, env, PAPER_B, ["W1"]);
      assert.deepEqual(await unreadOf(store, PAPER_A), []);
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W1"]);
      await assertCounts(store);
    });

    it("covers versions of one work, also a version found later", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, [
        { id: "W1", facts: PREPRINT },
        { id: "W2", facts: JOURNAL },
        "W3",
      ]);
      assert.deepEqual((await card(store, PAPER_A, "W1"))!.versions, ["W2"]);
      assert.deepEqual((await card(store, PAPER_A, "W2"))!.versions, ["W1"]);
      assert.deepEqual((await card(store, PAPER_A, "W3"))!.versions, []);
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W3"]);
      await assertCounts(store);

      // The other version alone cites B: read there, and nothing to name.
      await findAlerts(store, env, PAPER_B, [{ id: "W2", facts: JOURNAL }]);
      assert.include(await card(store, PAPER_B, "W2"), {
        alert: true,
        unread: false,
      });
      assert.deepEqual((await card(store, PAPER_B, "W2"))!.versions, []);

      await store.mark({ paper: PAPER_B, work: "W2", read: false });
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W1", "W2", "W3"]);
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W2"]);
      await assertCounts(store);

      // W1 still holds "read", but the mark of its version is newer.
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W1", read: true }),
      );
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W3"]);
      assert.deepEqual(await unreadOf(store, PAPER_B), []);
      await assertCounts(store);

      // A version that a complete check does not return is no longer named.
      await store.recordCheck(check(env, PAPER_A, ["W1", "W3"]));
      assert.deepEqual((await card(store, PAPER_A, "W1"))!.versions, []);
      await assertCounts(store);
    });

    describe("in a chain of three, where only neighbours are versions", function () {
      const versionsOf = async (store: TrackerStore, paper: string) =>
        Object.fromEntries(
          (await store.citations(paper)).map((row) => [row.work, row.versions]),
        );
      const assertUnread = async (
        store: TrackerStore,
        unread: { a: string[]; b: string[] },
        what: string,
      ) => {
        for (const [paper, works] of [
          [PAPER_A, unread.a],
          [PAPER_B, unread.b],
        ] as const) {
          assert.deepEqual(await unreadOf(store, paper), works, what);
          assert.equal(
            (await store.paper(paper))!.unreadCount,
            works.length,
            `${what}: count`,
          );
        }
        await assertCounts(store);
      };

      for (const [name, marked, other] of [
        ["oldest", OLDEST, NEWEST],
        ["newest", NEWEST, OLDEST],
      ] as const)
        it(`a mark on the ${name} covers the middle one alone, and a mark on the middle one covers both`, async function () {
          const { env, store } = await newStore();
          await findAlerts(store, env, PAPER_A, [OLDEST, MIDDLE, NEWEST]);
          await findAlerts(store, env, PAPER_B, [other]);
          assert.deepEqual(await versionsOf(store, PAPER_A), {
            W1: ["W2"],
            W2: ["W1", "W3"],
            W3: ["W2"],
          });
          assert.deepEqual(await versionsOf(store, PAPER_B), {
            [other.id]: [],
          });
          const all = ["W1", "W2", "W3"];
          await assertUnread(store, { a: all, b: [other.id] }, "no mark");

          const click = async (work: string, read: boolean) =>
            assert.isTrue(await store.mark({ paper: PAPER_A, work, read }));
          await click(marked.id, true);
          await assertUnread(
            store,
            { a: [other.id], b: [other.id] },
            `the ${name} is read`,
          );
          await click("W2", false);
          await assertUnread(
            store,
            { a: all, b: [other.id] },
            "the middle one is unread",
          );
          await click("W2", true);
          await assertUnread(store, { a: [], b: [] }, "the middle one is read");
          await click(other.id, false);
          const last = { a: ["W2", other.id].sort(), b: [other.id] };
          await assertUnread(store, last, "the other end is unread");
          await store.close();
          await assertUnread(await openStore(env), last, "after a restart");
        });

      it("the middle one, found later, carries no mark from one end to the other", async function () {
        const { env, store } = await newStore();
        await findAlerts(store, env, PAPER_A, [OLDEST, NEWEST]);
        await findAlerts(store, env, PAPER_B, [NEWEST]);
        assert.deepEqual(await versionsOf(store, PAPER_A), { W1: [], W3: [] });
        await store.mark({ paper: PAPER_A, work: "W1", read: true });
        const unread = { a: ["W3"], b: ["W3"] };
        await assertUnread(store, unread, "before");
        env.time += MINUTE;
        const outcome = await store.recordCheck(
          check(env, PAPER_A, [OLDEST, MIDDLE, NEWEST]),
        );
        assert.deepEqual(outcome, {
          baselineCreated: false,
          newWorks: ["W2"],
          unreadCount: 1,
        });
        assert.deepEqual(await versionsOf(store, PAPER_A), {
          W1: ["W2"],
          W2: ["W1", "W3"],
          W3: ["W2"],
        });
        await assertUnread(store, unread, "after");
      });
    });

    it("stops covering a version when a corrected fact breaks the pair", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, [{ id: "W1", facts: PREPRINT }]);
      await findAlerts(store, env, PAPER_B, [{ id: "W2", facts: JOURNAL }]);
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      assert.deepEqual(await unreadOf(store, PAPER_B), []);
      // The check of A corrects the facts; the count of B has to follow.
      await store.recordCheck(
        check(env, PAPER_A, [
          { id: "W1", facts: PREPRINT },
          { id: "W2", facts: UNRELATED },
        ]),
      );
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W2"]);
      assert.equal((await store.paper(PAPER_B))!.unreadCount, 1);
      await assertCounts(store);
      await store.recordCheck(
        check(env, PAPER_A, [
          { id: "W1", facts: PREPRINT },
          { id: "W2", facts: JOURNAL },
        ]),
      );
      assert.equal((await store.paper(PAPER_B))!.unreadCount, 0);
      await assertCounts(store);
    });

    it("counts two versions with equally new marks as unread", async function () {
      for (const read of ["W1", "W2"]) {
        const { env, store } = await newStore();
        await findAlerts(store, env, PAPER_A, [
          { id: "W1", facts: PREPRINT },
          { id: "W2", facts: JOURNAL },
        ]);
        await store.apply({
          works: ["W1", "W2"].map((id) => ({
            id,
            mark: { value: id === read, stamp: stamp(START * 2) },
          })),
        });
        assert.deepEqual(await unreadOf(store, PAPER_A), ["W1", "W2"]);
        await assertCounts(store);
      }
    });

    it("ignores a click on a card that is no longer in the state it was shown in", async function () {
      const { env, store } = await newStore();
      await store.setAccount(ACCOUNT);
      await store.recordCheck(check(env, PAPER_A, ["W1"]));
      env.time += MINUTE;
      await store.recordCheck(
        check(env, PAPER_A, [
          "W1",
          "W2",
          "W3",
          { id: "W4", facts: PREPRINT },
          { id: "W5", facts: JOURNAL },
        ]),
      );
      await store.recordCheck(check(env, PAPER_A, ["W1", "W2", "W4", "W5"]));
      const ignored = (
        paper: string,
        work: string,
        read: boolean,
        what: string,
      ) =>
        assertWritesNothing(
          env,
          store,
          async () =>
            assert.isFalse(await store.mark({ paper, work, read }), what),
          what,
        );
      for (const read of [true, false]) {
        await ignored(PAPER_A, "W1", read, "a quiet baseline");
        await ignored(PAPER_A, "W3", read, "a work that is not listed");
        await ignored(PAPER_A, "W8", read, "an unknown work");
        await ignored(PAPER_B, "W2", read, "an unknown paper");
      }
      await ignored(PAPER_A, "W2", false, "unread marked as unread");
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W2", read: true }),
      );
      await ignored(PAPER_A, "W2", true, "read marked as read");
      assert.isTrue(
        await store.mark({ paper: PAPER_A, work: "W4", read: true }),
      );
      await ignored(PAPER_A, "W5", true, "read through its version");

      await store.close();
      const again = await openStore(env);
      assert.isFalse(
        await again.mark({ paper: PAPER_A, work: "W2", read: true }),
      );
      assert.isTrue(
        await again.mark({ paper: PAPER_A, work: "W2", read: false }),
        "Mark as Unread is offered after a restart",
      );
      assert.deepEqual(await unreadOf(again, PAPER_A), ["W2"]);
      await assertCounts(again);
    });
  });

  describe("foreign rows", function () {
    // With its seed, as in every batch with its relationships.
    const paper = (fields: Partial<PaperRecord>): PaperRecord => ({
      path: PAPER_A,
      seed: "W9001",
      ...fields,
    });
    const found = (
      work: string,
      firstSeen: string,
      alert: boolean,
    ): RelationshipRecord => ({ paper: PAPER_A, work, firstSeen, alert });

    /** Applies two batches in both orders; both stores must agree. */
    async function appliedBothWays(
      first: RecordBatch,
      second: RecordBatch,
    ): Promise<TrackerStore> {
      const results: TrackerStore[] = [];
      for (const batches of [
        [first, second],
        [second, first],
      ]) {
        const { store } = await newStore();
        for (const batch of batches) await store.apply(batch);
        await assertCounts(store);
        results.push(store);
      }
      assert.deepEqual(
        await recordsOf(results[0]),
        await recordsOf(results[1]),
      );
      return results[0];
    }

    it("gives an alert when one computer had the work at its start and another found it later", async function () {
      const store = await appliedBothWays(
        {
          papers: [paper({ startedAt: later })],
          relationships: [found("W1", later, false)],
        },
        {
          papers: [paper({ startedAt: iso(START) })],
          relationships: [found("W1", later, false)],
        },
      );
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W1"]);
    });

    it("alerts for a work that only the later of two independent starts found", async function () {
      const store = await appliedBothWays(
        {
          papers: [paper({ startedAt: iso(START) })],
          relationships: [found("W1", iso(START), false)],
        },
        {
          papers: [paper({ startedAt: later })],
          relationships: [found("W1", later, false), found("W2", later, false)],
        },
      );
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W2"]);
      assert.include(await card(store, PAPER_A, "W1"), {
        firstSeen: iso(START),
        alert: false,
      });
      assert.isTrue((await card(store, PAPER_A, "W2"))!.alert);
      assert.isFalse(
        (await recordsOf(store)).relationships!.some((row) => row.alert),
        "the computed alert is not written back",
      );
    });

    it("stores the flag of either side with the earliest time, also for a work first seen at the start of monitoring, and lets the baseline of that start take back what a check found", async function () {
      // Nothing but the flag tells these rows from a baseline.
      const expected = [found("W1", iso(START), true)];
      const both = await appliedBothWays(
        {
          papers: [paper({ startedAt: iso(START) })],
          relationships: [found("W1", iso(START), false)],
        },
        {
          papers: [paper({})],
          relationships: [found("W1", iso(START), true)],
        },
      );
      assert.deepEqual((await recordsOf(both)).relationships, expected);
      assert.deepEqual(await unreadOf(both, PAPER_A), ["W1"]);

      const quiet = await newStore();
      await quiet.store.recordCheck(check(quiet.env, PAPER_A, ["W1"]));
      await quiet.store.apply({
        relationships: [found("W1", iso(START), true)],
      });
      // A check stores no flag, so the time alone decides.
      const checked = await newStore();
      await findAlerts(checked.store, checked.env, PAPER_A, ["W1"]);
      assert.equal((await checked.store.paper(PAPER_A))!.unreadCount, 1);
      await checked.store.apply({
        relationships: [found("W1", iso(START), false)],
      });
      const cases: [typeof quiet, RelationshipRecord[], string[]][] = [
        [quiet, expected, ["W1"]],
        [checked, [found("W1", iso(START), false)], []],
      ];
      for (const [{ env, store }, rows, unread] of cases) {
        assert.equal((await store.paper(PAPER_A))!.startedAt, iso(START));
        await assertCounts(store);
        await store.close();
        const again = await openStore(env);
        assert.deepEqual((await recordsOf(again)).relationships, rows);
        assert.deepEqual(await unreadOf(again, PAPER_A), unread);
        assert.equal((await again.paper(PAPER_A))!.unreadCount, unread.length);
      }
    });

    it("keeps the value with the larger stamp in every field, also where a full tie would prefer the other", async function () {
      const rows = (
        own: Stamp,
        value: {
          monitored: boolean;
          read: boolean;
          missing: string[];
          text: string;
        },
      ): RecordBatch => ({
        collections: [
          {
            path: COLLECTION_A,
            monitored: { value: value.monitored, stamp: own },
          },
        ],
        papers: [
          paper({
            startedAt: iso(START),
            monitored: { value: value.monitored, stamp: own },
            coverage: {
              value: { ...COVERAGE, identifier: `10.1000/${value.text}` },
              stamp: own,
            },
            lastCheck: {
              value: { at: later, totalCount: 2, missing: value.missing },
              stamp: own,
            },
          }),
        ],
        relationships: [found("W1", later, true)],
        works: [
          {
            id: "W1",
            mark: { value: value.read, stamp: own },
            facts: { value: { ...PREPRINT, title: value.text }, stamp: own },
          },
        ],
      });
      const loses = {
        monitored: false,
        read: true,
        missing: ["W1"],
        text: "a",
      };
      const winsTie = { monitored: true, read: false, missing: [], text: "b" };
      for (const [newer, older] of [
        [stamp(9, LOW_WRITER), stamp(8, HIGH_WRITER)],
        [stamp(9, HIGH_WRITER), stamp(9, LOW_WRITER)],
      ]) {
        const store = await appliedBothWays(
          rows(newer, loses),
          rows(older, winsTie),
        );
        assert.deepEqual(
          await recordsOf(store),
          normalized(rows(newer, loses)),
        );
      }
    });

    it("lets a newer complete check prevail over an older one that arrives later", async function () {
      const rows = {
        startedAt: iso(START),
        relationships: ["W1", "W2"].map((id) => found(id, later, true)),
      };
      const checked = (
        sequence: number,
        missing: string[],
      ): Partial<PaperRecord> => ({
        startedAt: rows.startedAt,
        lastCheck: {
          value: { at: later, totalCount: 2, missing },
          stamp: stamp(sequence),
        },
      });
      const store = await appliedBothWays(
        {
          papers: [paper(checked(9, ["W2"]))],
          relationships: rows.relationships,
        },
        {
          papers: [paper(checked(8, ["W1"]))],
          relationships: rows.relationships,
        },
      );
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W1"]);
      assert.isFalse((await card(store, PAPER_A, "W2"))!.listed);
    });

    it("enters neither the log nor the outbox, and stores the cursor with the rows", async function () {
      const { env, store } = await newStore();
      await store.setAccount(ACCOUNT);
      await findAlerts(store, env, PAPER_A, ["W1"]);
      const pending = await pendingOf(store);
      const log = await readLog(env);
      env.steps.length = 0;
      await store.apply(
        {
          relationships: [found("W2", later, true)],
          works: [{ id: "W1", mark: { value: true, stamp: stamp(START * 2) } }],
        },
        "cursor-1",
      );
      assert.deepEqual(env.steps, ["before-commit", "after-commit"]);
      assert.deepEqual(await pendingOf(store), pending);
      assert.deepEqual(await readLog(env), log);
      assert.equal(await store.cursor(), "cursor-1");
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W2"]);
      await store.apply({});
      assert.equal(await store.cursor(), "cursor-1", "no cursor, no change");
      await store.apply({}, "cursor-2");
      assert.equal(await store.cursor(), "cursor-2", "a page without rows");
      await store.close();
      assert.equal(await (await openStore(env)).cursor(), "cursor-2");
    });

    it("gives the same rows and counts on three stores for every order of arrival", async function () {
      this.timeout(600_000);
      const stores: TrackerStore[] = [];
      for (let count = 0; count < 3; count++)
        stores.push((await newStore()).store);

      const permutations = <T>(values: T[]): T[][] =>
        values.length < 2
          ? [values]
          : values.flatMap((value, index) =>
              permutations(values.toSpliced(index, 1)).map((rest) => [
                value,
                ...rest,
              ]),
            );
      const orders = permutations([0, 1, 2, 3, 4]);

      interface Scenario {
        name: string;
        pieces(
          keys: { a: string; b: string; w: (index: number) => string },
          facts: (value: WorkFacts) => WorkFacts,
        ): RecordBatch[];
        /** The rows that all of them give, written down and not merged. */
        records(
          keys: { a: string; b: string; w: (index: number) => string },
          facts: (value: WorkFacts) => WorkFacts,
        ): RecordBatch;
        unread: [a: number, b: number];
      }
      const relate = (
        paperPath: string,
        work: string,
        alert: boolean,
      ): RelationshipRecord => ({
        paper: paperPath,
        work,
        firstSeen: alert ? later : iso(START),
        alert,
      });
      const marked = (id: string, read: boolean, at: number): WorkRecord => ({
        id,
        mark: { value: read, stamp: stamp(at) },
      });
      const started = (path: string, at: number, missing: string[] = []) => ({
        path,
        seed: "W9001",
        startedAt: iso(START),
        lastCheck: {
          value: { at: later, totalCount: 3, missing },
          stamp: stamp(at),
        },
      });
      const seeded = (path: string) => ({ path, seed: "W9001" });
      const scenarios: Scenario[] = [
        {
          // W1 and W2 are versions, W1 is read, W3 is quiet, W4 not listed.
          name: "a mark, facts, relationships and two checks",
          pieces: ({ a, b, w }, facts) => [
            { papers: [started(a, 9, [w(4)]), started(b, 9)] },
            {
              papers: [seeded(a), seeded(b)],
              relationships: [
                relate(a, w(1), true),
                relate(a, w(2), true),
                relate(a, w(3), false),
                relate(a, w(4), true),
                relate(a, w(5), true),
                relate(b, w(2), true),
                relate(b, w(4), true),
              ],
            },
            { works: [marked(w(1), true, 5)] },
            {
              works: [
                {
                  id: w(1),
                  facts: { value: facts(PREPRINT), stamp: stamp(4) },
                },
                { id: w(2), facts: { value: facts(JOURNAL), stamp: stamp(4) } },
              ],
            },
            { papers: [started(a, 8, [w(5)]), started(b, 8, [w(2), w(4)])] },
          ],
          records: ({ a, b, w }, facts) => ({
            papers: [started(a, 9, [w(4)]), started(b, 9)],
            relationships: [
              relate(a, w(1), true),
              relate(a, w(2), true),
              relate(a, w(3), false),
              relate(a, w(4), true),
              relate(a, w(5), true),
              relate(b, w(2), true),
              relate(b, w(4), true),
            ],
            works: [
              {
                ...marked(w(1), true, 5),
                facts: { value: facts(PREPRINT), stamp: stamp(4) },
              },
              { id: w(2), facts: { value: facts(JOURNAL), stamp: stamp(4) } },
            ],
          }),
          unread: [1, 1],
        },
        {
          // The older facts pair W1 and W2, the newer ones do not.
          name: "marks of two versions and corrected facts",
          pieces: ({ a, b, w }, facts) => [
            {
              papers: [started(a, 9), started(b, 9)],
              relationships: [
                relate(a, w(1), true),
                relate(b, w(2), true),
                relate(b, w(3), true),
              ],
            },
            { works: [marked(w(1), true, 5), marked(w(3), false, 7)] },
            { works: [marked(w(2), false, 6), marked(w(3), true, 7)] },
            {
              works: [
                {
                  id: w(1),
                  facts: { value: facts(PREPRINT), stamp: stamp(4) },
                },
                { id: w(2), facts: { value: facts(JOURNAL), stamp: stamp(4) } },
              ],
            },
            {
              works: [
                {
                  id: w(2),
                  facts: { value: facts(UNRELATED), stamp: stamp(5) },
                },
              ],
            },
          ],
          records: ({ a, b, w }, facts) => ({
            papers: [started(a, 9), started(b, 9)],
            relationships: [
              relate(a, w(1), true),
              relate(b, w(2), true),
              relate(b, w(3), true),
            ],
            works: [
              {
                ...marked(w(1), true, 5),
                facts: { value: facts(PREPRINT), stamp: stamp(4) },
              },
              {
                ...marked(w(2), false, 6),
                facts: { value: facts(UNRELATED), stamp: stamp(5) },
              },
              // Two marks with one stamp: unread wins.
              marked(w(3), false, 7),
            ],
          }),
          unread: [0, 2],
        },
      ];

      const expected: { path: string; unread: number; label: string }[] = [];
      const rows: RecordBatch[] = [];
      for (const [number, scenario] of scenarios.entries())
        for (let index = 0; index < orders.length; index++) {
          // Every order gets papers, works and titles of its own.
          const own = number * orders.length + index + 1;
          const key = String(own).padStart(4, "0");
          const keys = {
            a: `users/7/items/AAAA${key}`,
            b: `users/7/items/BBBB${key}`,
            w: (work: number) => `W${own * 10 + work}`,
          };
          const titled = (value: WorkFacts): WorkFacts => ({
            ...value,
            title: `${value.title} number ${own}`,
          });
          const pieces = scenario.pieces(keys, titled);
          rows.push(scenario.records(keys, titled));
          for (const [which, store] of stores.entries())
            for (const piece of orders[(index + which * 47) % orders.length])
              await store.apply(structuredClone(pieces[piece]));
          [keys.a, keys.b].forEach((path, side) =>
            expected.push({
              path,
              unread: scenario.unread[side],
              label: `${scenario.name}, order ${orders[index].join("")}`,
            }),
          );
        }

      const records = normalized({
        papers: rows.flatMap((row) => row.papers!),
        relationships: rows.flatMap((row) => row.relationships!),
        works: rows.flatMap((row) => row.works!),
      });
      for (const store of stores) {
        assert.deepEqual(await recordsOf(store), records, "the rows");
        const summaries = new Map(
          (await store.summaries()).map((row) => [row.path, row.unreadCount]),
        );
        for (const { path, unread, label } of expected)
          assert.equal(summaries.get(path), unread, `${path}: ${label}`);
        await assertCounts(store);
      }
    });
  });

  describe("stamps", function () {
    it("takes the larger of the clock and the highest sequence seen plus one", async function () {
      const { env, store } = await newStore();
      const next = async (path: string): Promise<Stamp> => {
        await store.write({ collections: [{ path, monitored: true }] });
        return collectionStamp(store, path);
      };
      const paths = Array.from(
        { length: 6 },
        (_, index) => `users/7/collections/CCCC000${index}`,
      );
      const first = await next(paths[0]);
      assert.equal(first.sequence, START);
      assert.match(first.writer, UUID);
      const expectNext = async (path: string, sequence: number) =>
        assert.deepEqual(await next(path), { sequence, writer: first.writer });
      await expectNext(paths[1], START + 1);
      env.time -= 60 * MINUTE;
      await expectNext(paths[2], START + 2);
      env.time = START + MINUTE;
      await expectNext(paths[3], START + MINUTE);

      const future = START + 1000 * MINUTE;
      await store.apply({
        works: [
          {
            id: "W1",
            mark: { value: true, stamp: stamp(future, HIGH_WRITER) },
          },
        ],
      });
      await expectNext(paths[4], future + 1);
      await store.apply({
        collections: [
          {
            path: paths[0],
            monitored: { value: false, stamp: stamp(future + 50) },
          },
        ],
      });
      await expectNext(paths[5], future + 51);
    });

    it("lets a click win over a future mark from another computer", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, ["W1"]);
      await store.apply({
        works: [
          {
            id: "W1",
            mark: { value: true, stamp: stamp(START * 2, HIGH_WRITER) },
          },
        ],
      });
      await store.close();
      const again = await openStore(env);
      assert.isTrue(
        await again.mark({ paper: PAPER_A, work: "W1", read: false }),
      );
      assert.deepEqual(await unreadOf(again, PAPER_A), ["W1"]);
    });

    it("never issues one twice across restarts with a clock that moves back", async function () {
      const env = await environment();
      const issued: Stamp[] = [];
      for (const [session, shift] of [
        0,
        0,
        -60 * MINUTE,
        MINUTE,
        -1440 * MINUTE,
      ].entries()) {
        env.time = START + shift;
        const store = await openStore(env);
        for (let count = 0; count < 3; count++) {
          const path = `users/7/collections/CCCC00${session}${count}`;
          await store.write({ collections: [{ path, monitored: true }] });
          issued.push(await collectionStamp(store, path));
        }
        await store.close();
      }
      for (let index = 1; index < issued.length; index++)
        assert.isAbove(issued[index].sequence, issued[index - 1].sequence);
      const writers = issued.map((entry) => entry.writer);
      assert.equal(new Set(writers).size, 5, "one writer per opening");
      assert.equal(new Set(writers.slice(0, 3)).size, 1);
    });
  });

  describe("log, outbox and account", function () {
    it("logs every change in the agreed format before it is acknowledged", async function () {
      const { env, store } = await newStore();
      const empty = await readLog(env);
      assert.equal(empty.header.format, "citation-tracker-changes");
      assert.equal(empty.header.version, 1);
      assert.match(empty.header.store, UUID);
      assert.isTrue(Number.isSafeInteger(empty.header.base));
      assert.deepEqual(empty.entries, []);

      await store.setAccount(ACCOUNT);
      env.time += MINUTE;
      await findAlerts(store, env, PAPER_A, [{ id: "W1", facts: PREPRINT }]);
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      const at = iso(env.time);
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      const { header, entries } = await readLog(env);
      assert.deepEqual(header, empty.header);
      assert.lengthOf(entries, 5);
      assert.deepEqual(entries[0].account, ACCOUNT);
      assert.equal(entries[0].at, iso(START));
      assert.equal(entries[4].at, at);
      assert.deepEqual(
        mergedBatches(entries.map((entry) => entry.batch ?? {})),
        await recordsOf(store),
        "the entries hold everything needed to apply them",
      );
      const pending = await pendingOf(store);
      assert.deepEqual(
        pending.slice(-4).map((entry) => entry.operationId),
        entries.slice(-4).map((entry) => entry.operationId),
        "an entry carries the ID of its outbox entry",
      );
      for (const entry of entries) assert.match(entry.operationId, UUID);
    });

    for (const linked of [true, false])
      it(`writes each change, Mark as Unread included, with exactly its rows and its stamp to the log ${linked ? "and under the same ID to the outbox" : "and without an account to no outbox"}`, async function () {
        const { env, store } = await newStore();
        if (linked) await store.setAccount(ACCOUNT);
        await findAlerts(store, env, PAPER_A, ["W1", "W2"]);
        const earlier = (await stateOf(store)).outbox;
        const logged = (await readLog(env)).entries.length;
        const { writer } = (await recordsOf(store)).papers![0].lastCheck!.stamp;
        // The clock stands still, so the sequences rise by one.
        const own = (index: number) => stamp(env.time + index, writer);

        await store.write({
          collections: [{ path: COLLECTION_A, monitored: true }],
          papers: [{ path: PAPER_B, monitored: true, coverage: COVERAGE }],
        });
        for (const [work, read] of [
          ["W1", true],
          ["W2", true],
          ["W1", false],
        ] as const)
          assert.isTrue(await store.mark({ paper: PAPER_A, work, read }));
        await store.write({
          collections: [{ path: COLLECTION_A, monitored: false }],
        });
        const batches: RecordBatch[] = [
          {
            collections: [
              { path: COLLECTION_A, monitored: { value: true, stamp: own(0) } },
            ],
            papers: [
              {
                path: PAPER_B,
                monitored: { value: true, stamp: own(0) },
                coverage: { value: COVERAGE, stamp: own(0) },
              },
            ],
          },
          { works: [{ id: "W1", mark: { value: true, stamp: own(1) } }] },
          { works: [{ id: "W2", mark: { value: true, stamp: own(2) } }] },
          { works: [{ id: "W1", mark: { value: false, stamp: own(3) } }] },
          {
            collections: [
              {
                path: COLLECTION_A,
                monitored: { value: false, stamp: own(4) },
              },
            ],
          },
        ];

        const entries = (await readLog(env)).entries.slice(logged);
        assert.deepEqual(
          entries.map((entry) => normalized(entry.batch ?? {})),
          batches.map(normalized),
          "the log",
        );
        const ids = entries.map((entry) => entry.operationId);
        assert.equal(new Set(ids).size, batches.length);
        const outbox = [
          ...earlier,
          ...batches.map((batch, index) =>
            normalizedEntry({ operationId: ids[index], batch }),
          ),
        ];
        const state = await stateOf(store);
        assert.deepEqual(state.outbox, linked ? outbox : []);
        assert.deepEqual(state.records.works, [
          { id: "W1", mark: { value: false, stamp: own(3) } },
          { id: "W2", mark: { value: true, stamp: own(2) } },
        ]);
        await store.close();
        const again = await openStore(env);
        assert.deepEqual(await stateOf(again), state);
        assert.deepEqual(await unreadOf(again, PAPER_A), ["W1"]);
      });

    it("keeps no outbox without an account and puts the one entry `whole` into it when one is linked", async function () {
      const { env, store } = await newStore();
      await findAlerts(store, env, PAPER_A, [{ id: "W1", facts: PREPRINT }]);
      await store.mark({ paper: PAPER_A, work: "W1", read: true });
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
        papers: [{ path: PAPER_A, monitored: true, coverage: COVERAGE }],
      });
      assert.deepEqual(await pendingOf(store), []);
      assert.isNull(await store.account());
      assert.isNull(await store.cursor());

      await store.setAccount(ACCOUNT);
      assert.deepEqual(await store.account(), ACCOUNT);
      const state = await stateOf(store);
      const linked = (await readLog(env)).entries.at(-1)!;
      assert.deepEqual(await pendingOf(store), [
        { operationId: linked.operationId, whole: true },
      ]);

      // The next change is an entry of its own behind it.
      await store.mark({ paper: PAPER_A, work: "W1", read: false });
      const marked = await stateOf(store);
      assert.deepEqual(marked.outbox.slice(0, -1), state.outbox);
      const { operationId, batch } = marked.outbox.at(-1)!;
      assert.equal(
        operationId,
        (await readLog(env)).entries.at(-1)!.operationId,
      );
      assert.hasAllKeys(batch, ["works"]);
      assert.lengthOf(batch!.works!, 1);
      const [{ id, mark }] = batch!.works!;
      assert.equal(id, "W1");
      assert.deepEqual(mark, marked.records.works![0].mark);
      assert.isFalse(mark!.value);
      await store.close();
      assert.deepEqual(await stateOf(await openStore(env)), marked);
    });

    it("gives the oldest entries first and removes only acknowledged ones", async function () {
      const { env, store } = await newStore();
      await linkAcknowledged(store);
      for (const path of [COLLECTION_A, COLLECTION_B])
        await store.write({ collections: [{ path, monitored: true }] });
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: false }],
      });
      const all = await pendingOf(store);
      assert.deepEqual(
        all.map((entry) =>
          entry.batch!.collections!.map((row) => [
            row.path,
            row.monitored.value,
          ]),
        ),
        [
          [[COLLECTION_A, true]],
          [[COLLECTION_B, true]],
          [[COLLECTION_A, false]],
        ],
      );
      assert.equal(new Set(all.map((entry) => entry.operationId)).size, 3);
      assert.deepEqual(await store.outbox(2), all.slice(0, 2));

      const records = await recordsOf(store);
      env.steps.length = 0;
      await store.acknowledge([
        all[1].operationId,
        "99999999-9999-4999-8999-999999999999",
      ]);
      await store.acknowledge([all[1].operationId]);
      await store.acknowledge([]);
      assert.deepEqual(env.steps, []);
      assert.deepEqual(await pendingOf(store), [all[0], all[2]]);
      assert.deepEqual(await recordsOf(store), records);
      await store.close();
      const again = await openStore(env);
      assert.deepEqual(await pendingOf(again), [all[0], all[2]]);
    });

    it("empties outbox and cursor when the account or its document changes, and keeps the state", async function () {
      for (const next of [
        null,
        OTHER_ACCOUNT,
        { ...ACCOUNT, documentId: OTHER_ACCOUNT.documentId },
      ]) {
        const { env, store } = await newStore();
        await store.setAccount(ACCOUNT);
        await findAlerts(store, env, PAPER_A, ["W1"]);
        await store.apply({}, "cursor-1");
        const before = await stateOf(store);
        await store.setAccount(next);
        const after = await stateOf(store);
        assert.deepEqual(after.records, before.records);
        assert.deepEqual(after.account, next);
        assert.isNull(after.cursor);
        const { operationId } = (await readLog(env)).entries.at(-1)!;
        assert.deepEqual(
          await pendingOf(store),
          next ? [{ operationId, whole: true }] : [],
        );
        assert.isFalse(
          after.operationIds.some((id) => before.operationIds.includes(id)),
          "no entry of the account that was left",
        );
        await store.close();
        assert.deepEqual(await stateOf(await openStore(env)), after);
      }
    });

    it("keeps records without a Zotero account out of the outbox until their library moves", async function () {
      const { env, store } = await newStore();
      await store.write({
        collections: [{ path: LOCAL_COLLECTION, monitored: true }],
      });
      await linkAcknowledged(store);
      await findAlerts(store, env, LOCAL_PAPER, ["W1", "W2"]);
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
        papers: [{ path: LOCAL_PAPER, monitored: true, coverage: COVERAGE }],
      });
      assert.equal((await store.paper(LOCAL_PAPER))!.unreadCount, 2);
      const pending = (await stateOf(store)).pending;
      assert.deepEqual(
        pending.collections?.map((row) => row.path),
        [COLLECTION_A],
      );
      assert.isUndefined(pending.papers);
      assert.isUndefined(pending.relationships);

      // Some rows exist at the new paths already, with other values.
      const moved = LOCAL_PAPER.replace(LOCAL_LIBRARY, "users/7");
      await store.apply({
        papers: [
          {
            path: moved,
            seed: "W9003",
            startedAt: iso(START - MINUTE),
            monitored: { value: false, stamp: stamp(1) },
          },
        ],
        relationships: [
          // The flag of an import: a check stores none.
          {
            paper: LOCAL_PAPER,
            work: "W2",
            firstSeen: iso(START + MINUTE),
            alert: true,
          },
          { paper: moved, work: "W2", firstSeen: iso(START), alert: false },
          { paper: moved, work: "W3", firstSeen: iso(START), alert: true },
        ],
      });
      const unmoved = await recordsOf(store);
      env.steps.length = 0;
      await store.moveLibrary({ from: LOCAL_LIBRARY, to: "users/7" });
      assert.deepEqual(env.steps, [
        "before-log",
        "before-commit",
        "after-commit",
        "before-copy",
        "before-copy-placed",
        "before-new-log",
      ]);

      const rename = (path: string) => path.replace(LOCAL_LIBRARY, "users/7");
      const atNewPaths = (rows: RecordBatch): RecordBatch => ({
        ...rows,
        collections: rows.collections?.map((row) => ({
          ...row,
          path: rename(row.path),
        })),
        papers: rows.papers?.map((row) => ({ ...row, path: rename(row.path) })),
        relationships: rows.relationships?.map((row) => ({
          ...row,
          paper: rename(row.paper),
        })),
      });
      const part = (local: boolean): RecordBatch =>
        atNewPaths({
          collections: unmoved.collections!.filter(
            (row) => row.path.startsWith(LOCAL_LIBRARY) === local,
          ),
          papers: unmoved.papers!.filter(
            (row) => row.path.startsWith(LOCAL_LIBRARY) === local,
          ),
          relationships: unmoved.relationships!.filter(
            (row) => row.paper.startsWith(LOCAL_LIBRARY) === local,
          ),
          works: unmoved.works,
        });
      const state = await stateOf(store);
      assert.deepEqual(
        state.records,
        mergedBatches([part(true), part(false)]),
        "every row moved, and rows at both paths are merged",
      );
      assert.deepEqual(
        state.records.relationships,
        [
          {
            paper: moved,
            work: "W1",
            firstSeen: iso(START + MINUTE),
            alert: false,
          },
          { paper: moved, work: "W2", firstSeen: iso(START), alert: true },
          { paper: moved, work: "W3", firstSeen: iso(START), alert: true },
        ],
        "the earliest time and the alert of either path",
      );
      const local = unmoved.papers!.find((row) => row.path === LOCAL_PAPER)!;
      assert.isTrue(local.monitored!.value);
      assert.deepEqual(
        state.records.papers,
        normalized({
          papers: [{ ...local, path: moved, startedAt: iso(START - MINUTE) }],
        }).papers,
        "the earliest start and the values with the larger stamps",
      );
      assert.isUndefined(await store.paper(LOCAL_PAPER));
      assert.deepEqual(await unreadOf(store, moved), ["W1", "W2", "W3"]);
      await assertCounts(store);
      assert.includeMembers(
        state.pending.collections!.map((row) => row.path),
        [rename(LOCAL_COLLECTION)],
      );
      assert.deepEqual(
        state.pending.papers!.map((row) => row.path),
        [moved],
      );
      assert.includeMembers(
        state.pending.relationships!.map((row) => `${row.paper} ${row.work}`),
        [`${moved} W1`, `${moved} W2`],
      );
      assert.deepEqual((await readLog(env)).entries, [], "a new log began");
    });

    // Fails when works wait only if a paper of a synchronized library cites them.
    for (const linkedFirst of [true, false])
      it(`lets the mark and the facts of a work ${linkedFirst ? "wait" : "be in the pages"} also when only a paper of a local library cites it, and never that paper's path`, async function () {
        const { env, store } = await newStore();
        if (linkedFirst) await linkAcknowledged(store);
        await findAlerts(store, env, LOCAL_PAPER, [
          { id: "W1", facts: UNRELATED },
          "W2",
        ]);
        assert.isTrue(
          await store.mark({ paper: LOCAL_PAPER, work: "W2", read: true }),
        );
        const { records, outbox } = await stateOf(store);
        assert.lengthOf(records.works!, 2);
        if (linkedFirst) {
          const { operationId } = (await readLog(env)).entries.at(-1)!;
          assert.deepEqual(outbox.at(-1), {
            operationId,
            batch: { works: records.works!.filter(({ id }) => id === "W2") },
          });
          assertPushesAll(outbox, { works: records.works });
          assert.notInclude(JSON.stringify(outbox), LOCAL_LIBRARY);
        } else {
          await store.setAccount(ACCOUNT);
          const pages = await pagesOf(store, 1);
          assert.deepEqual(mergedBatches(pages.map((page) => page.batch)), {
            works: records.works,
          });
          assert.notInclude(JSON.stringify(pages), LOCAL_LIBRARY);
        }
      });
  });

  describe("serialization, the claim and the marker", function () {
    it("runs calls one after the other, in call order", async function () {
      const { store } = await newStore();
      await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          store.write({
            collections: [{ path: COLLECTION_A, monitored: index % 2 === 0 }],
          }),
        ),
      );
      assert.deepEqual(await store.collections(), [
        { path: COLLECTION_A, monitored: false },
      ]);
      const last = await collectionStamp(store, COLLECTION_A);
      assert.equal(last.sequence, START + 19, "one stamp for each change");
    });

    it("keeps two data directories apart", async function () {
      const one = await newStore();
      const two = await newStore();
      await one.store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      await two.store.write({
        collections: [{ path: COLLECTION_B, monitored: true }],
      });
      assert.deepEqual(await one.store.collections(), [
        { path: COLLECTION_A, monitored: true },
      ]);
      assert.deepEqual(await two.store.collections(), [
        { path: COLLECTION_B, monitored: true },
      ]);
      assert.notEqual(
        (await readLog(one.env)).header.store,
        (await readLog(two.env)).header.store,
      );
    });

    it("names the folder in the data directory and a marker outside it and the profile by default", async function () {
      // Only the names are compared: nothing is opened, read or written there.
      const env = await defaultStoreEnvironment();
      const data = Zotero.DataDirectory.dir;
      assert.equal(env.directory, PathUtils.join(data, "citation-tracker"));
      const below = (folder: string) =>
        PathUtils.split(folder).every(
          (part, index) => PathUtils.split(env.deviceMarker)[index] === part,
        );
      for (const folder of [env.directory, data, PathUtils.profileDir])
        assert.isFalse(below(folder), `the marker is not in ${folder}`);
      if (Zotero.isWin)
        assert.isTrue(
          below(Services.dirsvc.get("LocalAppData", Ci.nsIFile).path),
          "the marker is in the system's local application data",
        );
      const ids = [env.randomId(), env.randomId()];
      for (const id of ids) assert.match(id, UUID);
      assert.notEqual(ids[0], ids[1]);
    });

    it("keeps one device ID for a computer, whatever directory it opens", async function () {
      const env = await environment();
      const device = await readDeviceId(env);
      assert.match(device, UUID);
      assert.equal(await readDeviceId(env), device);
      const other = await environment();
      other.deviceMarker = env.deviceMarker;
      assert.equal(await readDeviceId(other), device);
      await (await openStore(env)).close();
      assert.equal(await readDeviceId(env), device, "an opening keeps it");
    });

    it("replaces a missing or unreadable marker and loses nothing with it", async function () {
      const { env, store } = await newStore();
      await store.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      const records = await recordsOf(store);
      await store.close();
      let device = await readDeviceId(env);
      for (const damage of [
        () => IOUtils.remove(env.deviceMarker),
        () => IOUtils.writeUTF8(env.deviceMarker, "no device"),
        () => IOUtils.write(env.deviceMarker, new Uint8Array([0xff, 0xfe, 0])),
        () => IOUtils.write(env.deviceMarker, new Uint8Array(0)),
      ]) {
        await damage();
        const next = await readDeviceId(env);
        assert.match(next, UUID);
        assert.notEqual(next, device);
        assert.equal(await readDeviceId(env), next);
        device = next;
      }
      const again = await openStore(env);
      assert.deepEqual(await recordsOf(again), records);
    });

    it("rejects when a new marker cannot be written", async function () {
      const env = await environment();
      const file = PathUtils.join(await temporaryFolder(), "file");
      await IOUtils.writeUTF8(file, "not a folder");
      env.deviceMarker = PathUtils.join(file, "device-marker");
      await assertRejects(() => readDeviceId(env));
    });
  });
});
