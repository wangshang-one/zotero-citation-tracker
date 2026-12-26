/**
 * The move of a local library after a sign-in to Zotero, when a paper has a history under
 * both paths, of different works: nothing is dropped, and nothing gets under another
 * paper. On the real database, log and recovery; the start with the message about it is in
 * trackerStore/runtimeTwoLists.test.ts and legacyUpgrade.test.ts, the synchronization
 * afterwards in trackerSync/twoLists.test.ts. The rows afterwards are written out by hand.
 */
import { assert } from "chai";
import {
  StoreInputError,
  StoreSeedConflictError,
  type CollectionRecord,
  type Coverage,
  type ObjectPath,
  type PaperRecord,
  type RecordBatch,
  type RelationshipRecord,
  type Stamp,
  type TrackerStore,
  type WorkId,
  type WorkRecord,
} from "../src/modules/trackerStore/contract";
import { assertRejects } from "./assertRejects";
import {
  ACCOUNT,
  assertCounts,
  assertSame,
  assertSound,
  assertUnchanged,
  check,
  cleanUp,
  closeIntoOneFile,
  copyOf,
  editLog,
  environment,
  expectOpen,
  filesOf,
  HIGH_WRITER,
  iso,
  killsDuring,
  LOCAL_LIBRARY,
  MINUTE,
  normalized,
  open,
  openOrRestore,
  openStore,
  OTHER_ACCOUNT,
  linkAcknowledged,
  pagesOf,
  pathOf,
  pendingOf,
  PREPRINT,
  readLog,
  recordsOf,
  START,
  stateOf,
  unreadOf,
  walOf,
  withConnection,
  type TestEnvironment,
} from "./trackerStoreFixtures";

const MOVE = { from: LOCAL_LIBRARY, to: "users/7" };
const here = (key: string): ObjectPath => `${LOCAL_LIBRARY}/items/${key}`;
const mine = (key: string): ObjectPath => `users/7/items/${key}`;

/** Minutes after the start count everything here. */
const at = (minute: number): string => iso(START + minute * MINUTE);
const stamp = (minute: number): Stamp => ({
  sequence: START + minute * MINUTE,
  writer: HIGH_WRITER,
});

const monitored = (value: boolean, minute: number) => ({
  monitored: { value, stamp: stamp(minute) },
});
/** OpenAlex knows this DOI as `seed`, or without one it does not know it. */
const covered = (doi: string, minute: number, seed?: WorkId) => {
  const value: Coverage = {
    source: "openalex",
    identifier: `10.1000/${doi}`,
    assessedAt: at(minute),
    ...(seed
      ? { status: "supported", seedOpenAlexId: seed }
      : {
          status: "temporarily-unavailable",
          reason: "openalex-not-found",
          nextRecheckAt: at(minute + 1000),
        }),
  };
  return { coverage: { value, stamp: stamp(minute) } };
};
/** A list with its first and its last check, and when each citation was first seen. */
const history = (seed: WorkId, start: number, last: number, count: number) => ({
  seed,
  startedAt: at(start),
  lastCheck: {
    value: { at: at(last), totalCount: count, missing: [] },
    stamp: stamp(last),
  },
});
const cites = (
  paper: ObjectPath,
  ...works: [work: WorkId, firstSeen: number, alert?: true][]
): RelationshipRecord[] =>
  works.map(([work, firstSeen, alert = false]) => ({
    paper,
    work,
    firstSeen: at(firstSeen),
    alert,
  }));
const joined = (...batches: RecordBatch[]): RecordBatch => {
  const all = <T>(rows: (batch: RecordBatch) => T[] | undefined) =>
    batches.flatMap((batch) => rows(batch) ?? []);
  return normalized({
    collections: all((batch) => batch.collections),
    papers: all((batch) => batch.papers),
    relationships: all((batch) => batch.relationships),
    works: all((batch) => batch.works),
  });
};

/** The paper with two lists. */
const TWO = "PPPP2222";
const LOCAL_WORK = "W5001";
const ACCOUNT_WORK = "W6001";
const localList = (minute = 5, value = true): RecordBatch => ({
  papers: [
    {
      path: here(TWO),
      ...monitored(value, minute),
      ...history(LOCAL_WORK, 0, 4, 3),
      ...covered("p-corrected", 1, LOCAL_WORK),
    },
  ],
  relationships: cites(here(TWO), ["W1", 0], ["W2", 3], ["W3", 0, true]),
});
const accountList = (minute = 3, value = false): RecordBatch => ({
  papers: [
    {
      path: mine(TWO),
      ...monitored(value, minute),
      ...history(ACCOUNT_WORK, 1, 6, 2),
      ...covered("p", 2, ACCOUNT_WORK),
    },
  ],
  relationships: cites(mine(TWO), ["W2", 1], ["W4", 2]),
});

/** One list under both paths, of the same work. */
const SAME = "SSSS3333";
/** A list only under the local path; G is monitored under the other one. */
const ONLY_HERE = "HHHH4444";
const OTHER_MONITORS = "GGGG5555";
/** Monitored under the local path, with its list under the other one. */
const HERE_MONITORS = "NNNN6666";
const ONLY_MINE = "AAAA7777";
const folder = (library: string, key: string) =>
  `${library}/collections/${key}`;
const [C2, C3, C4] = ["CCCC2222", "CCCC3333", "CCCC4444"];

const NOT_FOUND = covered("n", 6);
/** What the local library has besides, under the paths of `library`. */
const othersOfHere = (library: string): RecordBatch => {
  const path = (key: string) => `${library}/items/${key}`;
  return {
    collections: [
      { path: folder(library, C2), ...monitored(true, 2) },
      { path: folder(library, C3), ...monitored(true, 2) },
    ],
    papers: [
      {
        path: path(SAME),
        ...monitored(true, 8),
        ...history("W5002", 0, 8, 2),
        ...covered("s", 7, "W5002"),
      },
      {
        path: path(ONLY_HERE),
        ...monitored(true, 2),
        ...history("W5003", 2, 2, 1),
      },
      { path: path(OTHER_MONITORS), ...history("W5004", 0, 3, 1) },
      { path: path(HERE_MONITORS), ...monitored(true, 6), ...NOT_FOUND },
    ],
    relationships: [
      ...cites(path(SAME), ["W1", 0], ["W5", 2]),
      ...cites(path(ONLY_HERE), ["W7", 2]),
      ...cites(path(OTHER_MONITORS), ["W2", 1]),
    ],
  };
};
/** What the account has besides. */
const OTHERS_OF_ACCOUNT: RecordBatch = {
  collections: [
    { path: folder("users/7", C2), ...monitored(false, 1) },
    { path: folder("users/7", C4), ...monitored(true, 1) },
  ],
  papers: [
    {
      path: mine(SAME),
      ...monitored(false, 9),
      ...history("W5002", 1, 5, 3),
      ...covered("s-before", 1, "W5002"),
    },
    { path: mine(OTHER_MONITORS), ...monitored(false, 4) },
    {
      path: mine(HERE_MONITORS),
      ...history("W6005", 0, 3, 1),
      ...covered("n", 3, "W6005"),
    },
    { path: mine(ONLY_MINE), ...history("W6006", 0, 1, 1) },
  ],
  relationships: [
    ...cites(mine(SAME), ["W1", 1], ["W5", 3], ["W6", 1, true]),
    ...cites(mine(HERE_MONITORS), ["W8", 2]),
    ...cites(mine(ONLY_MINE), ["W1", 0]),
  ],
};
/** Of a library that is not moved. */
const GROUP: RecordBatch = {
  papers: [
    { path: `groups/9/items/${TWO}`, ...history(LOCAL_WORK, 0, 1, 1) },
    { path: `users/local/zz12CD34/items/${TWO}`, ...monitored(true, 1) },
  ],
  relationships: cites(`groups/9/items/${TWO}`, ["W1", 0]),
};
const WORKS: WorkRecord[] = [
  { id: "W1", mark: { value: true, stamp: stamp(9) } },
  { id: "W3", facts: { value: PREPRINT, stamp: stamp(1) } },
  { id: "W7", mark: { value: true, stamp: stamp(9) } },
  { id: "W8", mark: { value: false, stamp: stamp(9) } },
];

/** All the others afterwards, as every version before moved them. */
const OTHERS_MOVED: RecordBatch = {
  collections: [
    { path: folder("users/7", C2), ...monitored(true, 2) },
    { path: folder("users/7", C3), ...monitored(true, 2) },
    { path: folder("users/7", C4), ...monitored(true, 1) },
  ],
  papers: [
    {
      path: mine(SAME),
      ...monitored(false, 9),
      ...history("W5002", 0, 8, 2),
      ...covered("s", 7, "W5002"),
    },
    {
      path: mine(ONLY_HERE),
      ...monitored(true, 2),
      ...history("W5003", 2, 2, 1),
    },
    {
      path: mine(OTHER_MONITORS),
      ...monitored(false, 4),
      ...history("W5004", 0, 3, 1),
    },
    {
      path: mine(HERE_MONITORS),
      ...monitored(true, 6),
      ...history("W6005", 0, 3, 1),
      ...NOT_FOUND,
    },
    { path: mine(ONLY_MINE), ...history("W6006", 0, 1, 1) },
  ],
  relationships: [
    ...cites(mine(SAME), ["W1", 0], ["W5", 2], ["W6", 1, true]),
    ...cites(mine(ONLY_HERE), ["W7", 2]),
    ...cites(mine(OTHER_MONITORS), ["W2", 1]),
    ...cites(mine(HERE_MONITORS), ["W8", 2]),
    ...cites(mine(ONLY_MINE), ["W1", 0]),
  ],
};

const HERE = joined(localList(), othersOfHere(LOCAL_LIBRARY), GROUP);
const OF_ACCOUNT = joined(accountList(), OTHERS_OF_ACCOUNT);
/** Both lists as they were; of the account's one only the monitoring is the newer one. */
const AFTER = joined(localList(), accountList(5, true), OTHERS_MOVED, GROUP, {
  works: WORKS,
});

/** The line that 0.23.0 wrote into its log for the move of `an entry of 0.23.0`. */
const MOVE_OF_0_23_0 =
  '9470188cd58fc4623077c352c170d74f863a88aa58cbf5c93d97118572180b83 {"n":1,"at":"2026-12-20T13:00:00.000Z","operationId":"7d291294-7d49-4fce-865f-5bf4b1a4a0af","move":{"from":"users/local/ab12CD34","to":"users/7"},"batch":{"collections":[{"path":"users/7/collections/CCCC2222","monitored":{"stamp":{"sequence":1797768120000,"writer":"ffffffff-ffff-4fff-bfff-ffffffffffff"},"value":true}}],"papers":[{"path":"users/7/items/HHHH4444","seed":"W5003","startedAt":"2026-12-20T12:02:00.000Z","monitored":{"stamp":{"sequence":1797768120000,"writer":"ffffffff-ffff-4fff-bfff-ffffffffffff"},"value":true},"lastCheck":{"stamp":{"sequence":1797768120000,"writer":"ffffffff-ffff-4fff-bfff-ffffffffffff"},"value":{"at":"2026-12-20T12:02:00.000Z","missing":[],"totalCount":1}}},{"path":"users/7/items/SSSS3333","seed":"W5002","startedAt":"2026-12-20T12:00:00.000Z","lastCheck":{"stamp":{"sequence":1797768480000,"writer":"ffffffff-ffff-4fff-bfff-ffffffffffff"},"value":{"at":"2026-12-20T12:08:00.000Z","missing":[],"totalCount":2}}}],"relationships":[{"paper":"users/7/items/HHHH4444","work":"W7","firstSeen":"2026-12-20T12:02:00.000Z","alert":false},{"paper":"users/7/items/SSSS3333","work":"W1","firstSeen":"2026-12-20T12:00:00.000Z","alert":false}],"works":[{"id":"W1","mark":{"stamp":{"sequence":1797768540000,"writer":"ffffffff-ffff-4fff-bfff-ffffffffffff"},"value":true}}]}}';

const later = async (): Promise<TestEnvironment> => {
  const env = await environment();
  env.time = START + 60 * MINUTE;
  return env;
};

/** A store with these rows, which its copy has too. */
async function storeWith(
  ...batches: RecordBatch[]
): Promise<{ env: TestEnvironment; store: TrackerStore }> {
  const env = await later();
  const store = await openStore(env);
  await store.apply(joined(...batches));
  await store.renewCopy();
  return { env, store };
}

const BOTH = [HERE, OF_ACCOUNT, { works: WORKS }];

/** The database is lost: only the copy and the log are there. */
async function withoutDatabase(env: TestEnvironment): Promise<TestEnvironment> {
  const left = await copyOf(env);
  await IOUtils.remove(pathOf(left, "database"));
  await IOUtils.remove(walOf(left), { ignoreAbsent: true });
  return left;
}

/** The move changes no file, passes no step and leaves the rows as they are. */
async function assertMoveWritesNothing(
  env: TestEnvironment,
  store: TrackerStore,
  what: string,
): Promise<void> {
  const before = await stateOf(store);
  const files = await filesOf(env.directory);
  env.steps.length = 0;
  await store.moveLibrary(MOVE);
  assert.deepEqual(env.steps, [], `${what}: no step of a change or a copy`);
  await assertUnchanged(env.directory, files);
  assertSame(await stateOf(store), before, what);
}

/** Papers with two lists of which the move changes nothing: the monitoring is the same
 * under both paths, only under the account's, or nowhere. */
const UNCHANGED = ["EEEE2222", "MMMM3333", "ZZZZ4444"].map((key, index) => {
  const row = (path: ObjectPath, seed: WorkId, decided: boolean) => ({
    path,
    ...(decided && monitored(true, 4)),
    ...history(seed, 1, 2, 1),
  });
  return {
    key,
    rows: {
      papers: [
        row(here(key), `W51${index}0`, index === 0),
        row(mine(key), `W61${index}0`, index < 2),
      ],
      relationships: [
        ...cites(here(key), ["W1", 1], ["W3", 2, true]),
        ...cites(mine(key), ["W2", 1, true]),
      ],
    } as RecordBatch,
  };
});

describe("two lists of one paper after a sign-in", function () {
  this.timeout(120_000);

  afterEach(cleanUp);

  // Faults: a move that ends in an error; the list of the local path, or the account's,
  // dropped; its citations put under the other list; a paper beside it that stays behind.
  it("stay both as they are, and everything else moves as before", async function () {
    const { env, store } = await storeWith(...BOTH);
    await store.moveLibrary(MOVE);
    assertSame(await recordsOf(store), AFTER, "the rows");
    await assertCounts(store);
    assert.deepEqual(await unreadOf(store, here(TWO)), ["W2", "W3"]);
    assert.deepEqual(await unreadOf(store, mine(TWO)), ["W4"]);
    // The new copy has all of it.
    await assertSound(env);
    await store.close();
    const again = await openStore(env, { expectExisting: true });
    assertSame(await recordsOf(again), AFTER, "after a restart");
  });

  // Faults: an entry with a row of the local path; one that sends the local list, or a part
  // of it, as the account's; one that says nothing of the monitoring that changed.
  it("the outbox gets what moved, and of the two lists only the monitoring", async function () {
    const { store } = await storeWith(...BOTH);
    await linkAcknowledged(store);
    await store.moveLibrary(MOVE);
    const { outbox, pending } = await stateOf(store);
    assert.lengthOf(outbox, 1);
    assert.notInclude(JSON.stringify(outbox), "users/local");
    const { works, ...rows } = pending;
    const two = rows.papers!.find(({ path }) => path === mine(TWO))!;
    // It may name the work whose list it is, and nothing else of either list: another
    // computer would take the earlier start of the local one for its own.
    const { seed, ...sent } = two;
    assert.include([undefined, ACCOUNT_WORK], seed);
    assertSame(
      sent,
      { path: mine(TWO), ...monitored(true, 5) },
      "the monitoring alone",
    );
    assertSame(
      { ...rows, papers: rows.papers!.filter((row) => row !== two) },
      joined(othersOfHere("users/7")),
      "the others, as they were under the local path",
    );
    // A work has no path. Those of the lists that moved have to be there.
    const held = new Map(WORKS.map((work) => [work.id, work]));
    assert.includeMembers(
      works!.map(({ id }) => id),
      ["W1", "W7"],
    );
    for (const work of works!) assertSame(work, held.get(work.id), work.id);
  });

  type Decision = [minute: number, value: boolean] | null;
  const pair = (ofHere: Decision, ofAccount: Decision): RecordBatch[] =>
    [
      ofHere ? localList(...ofHere) : localList(),
      ofAccount ? accountList(...ofAccount) : accountList(),
    ].map((batch, index) =>
      (index ? ofAccount : ofHere)
        ? batch
        : {
            ...batch,
            papers: batch.papers!.map(({ monitored: _, ...row }) => row),
          },
    );
  for (const [what, ofHere, ofAccount, result] of [
    ["on here, later", [5, true], [3, false], [5, true]],
    ["off here, later", [5, false], [3, true], [5, false]],
    ["on here, earlier", [3, true], [5, false], [5, false]],
    ["off here, earlier", [3, false], [5, true], [5, true]],
    ["equal stamps, on here", [5, true], [5, false], [5, true]],
    ["equal stamps, off here", [5, false], [5, true], [5, true]],
    ["equal stamps and values", [5, true], [5, true], [5, true]],
    ["only here", [5, true], null, [5, true]],
    ["only in the account", null, [5, true], [5, true]],
    ["nowhere", null, null, null],
  ] as [string, ofHere: Decision, ofAccount: Decision, result: Decision][])
    // Faults: a decision that the older one replaces, on either side; one that is lost at
    // the local path; a copy at each start where nothing is to be changed.
    it(`the newer monitoring holds for the account's list: ${what}`, async function () {
      const { env, store } = await storeWith(...pair(ofHere, ofAccount));
      if (JSON.stringify(result) === JSON.stringify(ofAccount))
        await assertMoveWritesNothing(env, store, "the first move");
      else await store.moveLibrary(MOVE);
      const [local] = pair(ofHere, null);
      const [, account] = pair(null, result);
      assertSame(await recordsOf(store), joined(local, account), "the rows");
      await assertCounts(store);
      await assertMoveWritesNothing(env, store, "the next move");
    });

  // Fault: the rows that stay call for a move at each start, and each makes a copy.
  it("the same move again writes nothing, also after a restart", async function () {
    const { env, store } = await storeWith(...BOTH);
    await linkAcknowledged(store);
    await store.moveLibrary(MOVE);
    await assertMoveWritesNothing(env, store, "at once");
    await store.close();
    const again = await openStore(env, { expectExisting: true });
    await assertMoveWritesNothing(env, again, "after a restart");
    // The store goes on, and what follows is logged.
    env.time += MINUTE;
    await again.write({ papers: [{ path: mine(TWO), monitored: false }] });
    assert.lengthOf((await readLog(env)).entries, 1);
    assert.isFalse((await again.paper(mine(TWO)))!.monitored);
    assert.isTrue((await again.paper(here(TWO)))!.monitored);
    // The local decision is the older one now.
    await assertMoveWritesNothing(env, again, "after a later decision");
  });

  it("a store without a row of the local path: the move writes nothing", async function () {
    const { env, store } = await storeWith(OF_ACCOUNT);
    await assertMoveWritesNothing(env, store, "nothing to move");
  });

  // Faults: a rule that holds for the first move only; one that takes the names of the
  // papers from the move before.
  it("a second pair that comes later, beside a paper that moves", async function () {
    const { env, store } = await storeWith(...BOTH);
    await store.moveLibrary(MOVE);
    const [second, single] = ["QQQQ8888", "RRRR9999"];
    const secondHere: RecordBatch = {
      papers: [
        {
          path: here(second),
          ...monitored(true, 20),
          ...history("W5010", 20, 21, 1),
        },
      ],
      relationships: cites(here(second), ["W2", 21]),
    };
    const secondMine: RecordBatch = {
      papers: [{ path: mine(second), ...history("W6010", 10, 11, 1) }],
      relationships: cites(mine(second), ["W4", 11]),
    };
    const alone = (path: ObjectPath): RecordBatch => ({
      papers: [{ path, ...history("W5011", 20, 20, 1) }],
      relationships: cites(path, ["W4", 20]),
    });
    await store.apply(joined(secondHere, secondMine, alone(here(single))));
    // The copy has the rows of both pairs.
    await store.renewCopy();
    const { shots } = await killsDuring(env, () => store.moveLibrary(MOVE));
    const expected = joined(
      AFTER,
      secondHere,
      {
        ...secondMine,
        papers: [{ ...secondMine.papers![0], ...monitored(true, 20) }],
      },
      alone(mine(single)),
    );
    assertSame(await recordsOf(store), expected, "the rows");
    await assertCounts(store);
    await assertMoveWritesNothing(env, store, "again");
    // Its own entry says it all, also of the pair of before, which it does not change.
    await assertReplays(shots, [here(TWO), here(second)], expected);
  });

  // Faults: a log that names only the papers whose monitoring changed, or not one of the
  // others, so that the replay moves that one, or ends at it.
  it("several papers with two lists, of which the move changes one: a replay leaves each of them, from the database and from the copy", async function () {
    const rows = UNCHANGED.map((one) => one.rows);
    const { env, store } = await storeWith(...BOTH, ...rows);
    const { shots } = await killsDuring(env, () => store.moveLibrary(MOVE));
    const expected = joined(AFTER, ...rows);
    assertSame(await recordsOf(store), expected, "the rows");
    await assertCounts(store);
    await assertReplays(
      shots,
      [TWO, ...UNCHANGED.map(({ key }) => key)].map(here),
      expected,
    );
  });

  /** Zotero was killed when the log had the move and the database had not, and later. The
   * log names exactly these papers, and gives the same rows on the database that was left
   * and on the copy of before the move. */
  async function assertReplays(
    shots: Awaited<ReturnType<typeof killsDuring>>["shots"],
    kept: ObjectPath[],
    expected: RecordBatch,
  ): Promise<void> {
    for (const step of ["before-commit", "before-copy"]) {
      const killed = shots.find((shot) => shot.step === step)!.env;
      const { entries } = await readLog(killed);
      assert.lengthOf(
        entries,
        1,
        "the copy is the one of just before the move",
      );
      const [{ n, move }] = entries;
      const { from, to, kept: named = [] } = move!;
      assert.deepEqual({ from, to }, MOVE);
      assert.sameMembers(named, kept, `${step}: the papers that stay`);
      assert.lengthOf(named, kept.length);

      const lost = await withoutDatabase(killed);
      const left = await copyOf(killed);
      await withConnection(pathOf(left, "database"), async (connection) => {
        const [row] = await connection.execute(
          "SELECT value FROM meta WHERE key='counter'",
        );
        const last = Number(row.getResultByIndex(0));
        assert.equal(last, step === "before-commit" ? n - 1 : n, step);
      });
      for (const [what, files] of [
        ["the database", killed],
        ["the copy", lost],
      ] as const) {
        const again = await openOrRestore(files);
        assertSame(await recordsOf(again), expected, `${step}: ${what}`);
        await assertCounts(again);
        await assertMoveWritesNothing(files, again, `${step}: ${what}`);
      }
    }
  }

  // Fault: a rule that remembers the pair of before. No ordinary path makes such a row, so
  // that the test itself writes it into the database.
  it("a third work under the local path after the first move: nothing is dropped or replaced", async function () {
    const { env, store } = await storeWith(...BOTH);
    await store.moveLibrary(MOVE);
    await closeIntoOneFile(env, store);
    await withConnection(pathOf(env, "database"), async (connection) => {
      await connection.execute("UPDATE papers SET seed=? WHERE path=?", [
        "W7001",
        here(TWO),
      ]);
    });
    const again = await openStore(env, { expectExisting: true });
    const expected = joined({
      ...AFTER,
      papers: AFTER.papers!.map((row) =>
        row.path === here(TWO) ? { ...row, seed: "W7001" } : row,
      ),
    });
    assertSame(await recordsOf(again), expected, "what the test wrote");
    await assertMoveWritesNothing(env, again, "the move");
    assertSame(await recordsOf(again), expected, "afterwards");
  });

  // Faults: an entry of the log that is not replayed as the move was made; one that moves
  // the list after all, because it does not say which papers stay.
  for (const linked of [false, true])
    it(`a kill at each step has the old rows or the new ones, ${linked ? "with" : "without"} an account`, async function () {
      const { env, store } = await storeWith(...BOTH);
      if (linked) {
        await linkAcknowledged(store);
        await store.renewCopy();
      }
      const old = await stateOf(store);
      const { shots } = await killsDuring(env, () => store.moveLibrary(MOVE));
      const moved = await stateOf(store);
      assertSame(moved.records, AFTER, "the move itself");
      assert.deepEqual(
        shots.map(({ step }) => step),
        [
          "before-log",
          "before-commit",
          "after-commit",
          "before-copy",
          "before-copy-placed",
          "before-new-log",
        ],
      );
      for (const { step, env: killed } of shots) {
        const logged = step !== "before-log";
        const lost = logged && (await withoutDatabase(killed));
        const again = await openStore(killed, { expectExisting: true });
        assertSame(await stateOf(again), logged ? moved : old, step);
        // The start moves what is there still.
        await again.moveLibrary(MOVE);
        assertSame(await recordsOf(again), AFTER, `${step}: the next start`);
        await assertCounts(again);
        if (!lost) continue;
        const rebuilt = await openOrRestore(lost);
        assertSame(await stateOf(rebuilt), moved, `${step}: from the copy`);
        await assertMoveWritesNothing(lost, rebuilt, `${step}: from the copy`);
      }
    });

  /** The copy has only the local library. Then the account's rows came with a pull, which
   * is in no log, and Zotero stopped in the move before the new copy was there. */
  async function stoppedBeforeCopy() {
    const { env, store } = await storeWith(HERE, { works: WORKS });
    await linkAcknowledged(store);
    await store.renewCopy();
    // A decision between the copy and the move: the log has it before the move.
    env.time += MINUTE;
    assert.isTrue(
      await store.mark({ paper: here(TWO), work: "W3", read: true }),
    );
    const marked = (await recordsOf(store)).works;
    await store.apply(OF_ACCOUNT, "5");
    const { shots } = await killsDuring(env, () => store.moveLibrary(MOVE));
    const left = shots.find(({ step }) => step === "before-copy")!.env;
    left.time = env.time;
    return { left, after: { ...AFTER, works: marked } as RecordBatch, marked };
  }

  /** What a replay from that copy has: all of the local library, and not what only the
   * server sent. */
  const withoutPull = (works: WorkRecord[] | undefined): RecordBatch =>
    joined(
      localList(),
      othersOfHere("users/7"),
      { papers: [{ path: mine(TWO), ...monitored(true, 5) }] },
      GROUP,
      { works },
    );

  // Faults: a replay that decides by the rows it has, finds no list of the account and
  // moves the local one, so that a later check of the account's work ends it; decisions
  // after that check that nobody applies.
  it("a replay from a copy older than the account's list leaves the local one where it is, and every later decision follows", async function () {
    const { left, after } = await stoppedBeforeCopy();
    const old = await copyOf(left);
    // The next start has nothing to move, and makes a copy and a log of its own.
    const store = await openStore(left, { expectExisting: true });
    assertSame(await recordsOf(store), after, "the next start");
    await assertMoveWritesNothing(left, store, "the next start");
    left.time += MINUTE;
    await store.recordCheck(
      check(left, mine(TWO), ["W2", "W4", "W9"], { seed: ACCOUNT_WORK }),
    );
    left.time += MINUTE;
    assert.isTrue(
      await store.mark({ paper: mine(TWO), work: "W9", read: true }),
    );
    left.time += MINUTE;
    await store.write({
      papers: [
        { path: mine(TWO), monitored: false },
        { path: mine(ONLY_HERE), monitored: false },
      ],
    });
    const last = await recordsOf(store);
    const { entries } = await readLog(left);
    assert.lengthOf(entries, 3);
    const lines = (await IOUtils.readUTF8(pathOf(left, "log"))).split("\n");

    // The recovery starts from the older copy, with the whole log. No start of today leaves
    // these files together: each opening makes a new copy and a new log.
    const lost = await withoutDatabase(old);
    await editLog(lost, (first) => [...first, ...lines.slice(1, -1)]);
    const opened = expectOpen(await open(lost, { expectExisting: true }));
    assert.include(opened.recovered, { changes: 5, complete: true });
    const { store: rebuilt } = opened;
    const records = await recordsOf(rebuilt);
    const rowOf = (path: ObjectPath, rows = records) => ({
      papers: rows.papers!.filter((row) => row.path === path),
      relationships: rows.relationships!.filter(({ paper }) => paper === path),
    });
    assertSame(rowOf(here(TWO)), normalized(localList()), "the local list");
    assertSame(records.works, last.works, "every mark");
    assert.equal(rowOf(mine(TWO)).papers[0]?.seed, ACCOUNT_WORK);
    assertSame(
      rowOf(mine(TWO)).papers[0].monitored,
      rowOf(mine(TWO), last).papers[0].monitored,
      "the later decision about this paper",
    );
    assert.isFalse((await rebuilt.paper(mine(ONLY_HERE)))!.monitored);
    await assertCounts(rebuilt);

    // The start after it, and a pull that brings the account's rows again.
    await assertMoveWritesNothing(lost, rebuilt, "the start after it");
    await rebuilt.apply(OF_ACCOUNT, "5");
    assertSame(await recordsOf(rebuilt), last, "as without the loss");
    await assertCounts(rebuilt);
  });

  // Faults: as before; a local list or a mark that is lost with the account's rows.
  it("a replay from that copy without such a check keeps all of the local library, and the next start moves it", async function () {
    const { left, marked } = await stoppedBeforeCopy();
    const lost = await withoutDatabase(left);
    const opened = expectOpen(await open(lost, { expectExisting: true }));
    assert.include(opened.recovered, { changes: 2, complete: true });
    const { store } = opened;
    assertSame(await recordsOf(store), withoutPull(marked), "the replay");
    await assertCounts(store);
    assert.notInclude(
      JSON.stringify((await pendingOf(store)).map(({ batch }) => batch)),
      "users/local",
    );
    // One list alone moves, as the known limit of the design says.
    await store.moveLibrary(MOVE);
    assertSame(
      await recordsOf(store),
      joined(
        {
          papers: [{ ...localList().papers![0], path: mine(TWO) }],
          relationships: localList().relationships!.map((row) => ({
            ...row,
            paper: mine(TWO),
          })),
        },
        othersOfHere("users/7"),
        GROUP,
        { works: marked },
      ),
      "the start after it",
    );
    await assertCounts(store);
  });

  // Fault: a replay that needs the names, or finds other papers to leave behind.
  it("an entry of 0.23.0, which has no names, is replayed as before", async function () {
    const collections: CollectionRecord[] = [
      { path: folder(LOCAL_LIBRARY, C2), ...monitored(true, 2) },
    ];
    const papers = (library: string): PaperRecord[] => [
      {
        path: `${library}/items/${ONLY_HERE}`,
        ...monitored(true, 2),
        ...history("W5003", 2, 2, 1),
      },
      {
        path: `${library}/items/${SAME}`,
        ...history("W5002", 0, 8, 2),
      },
    ];
    const works = WORKS.slice(0, 1);
    const env = await later();
    const store = await openStore(env);
    await store.apply({
      collections,
      papers: [
        ...papers(LOCAL_LIBRARY),
        {
          path: mine(SAME),
          ...monitored(false, 9),
          ...history("W5002", 1, 5, 1),
        },
      ],
      relationships: [
        ...cites(here(ONLY_HERE), ["W7", 2]),
        ...cites(here(SAME), ["W1", 0]),
        ...cites(mine(SAME), ["W1", 1], ["W6", 1]),
      ],
      works,
    });
    await store.renewCopy();
    await store.close();
    await editLog(env, (lines) => [...lines, MOVE_OF_0_23_0]);
    const expected = joined({
      collections: [{ ...collections[0], path: folder("users/7", C2) }],
      papers: papers("users/7").map((row) =>
        row.path === mine(SAME) ? { ...row, ...monitored(false, 9) } : row,
      ),
      relationships: [
        ...cites(mine(ONLY_HERE), ["W7", 2]),
        ...cites(mine(SAME), ["W1", 0], ["W6", 1]),
      ],
      works,
    });
    for (const lost of [false, true]) {
      const left = lost ? await withoutDatabase(env) : await copyOf(env);
      const rebuilt = await openOrRestore(left);
      const what = lost ? "from the copy" : "on the database";
      assertSame(await recordsOf(rebuilt), expected, what);
      await assertCounts(rebuilt);
    }
  });

  // Faults: a paper that stays behind because its coverage names a work, or has none; a
  // coverage that takes the place of the work whose list it is.
  for (const [what, coverage] of [
    ["has no work", () => covered("n", 6)],
    ["names another work", () => covered("n-corrected", 6, "W5005")],
  ] as const)
    it(`a local coverage without a list ${what}: it moves, and the row's work is checked`, async function () {
      const { env, store } = await storeWith(
        { papers: [{ path: here(HERE_MONITORS), ...coverage() }] },
        OTHERS_OF_ACCOUNT,
      );
      await store.moveLibrary(MOVE);
      const path = mine(HERE_MONITORS);
      const rows = (await recordsOf(store)).papers!;
      assertSame(
        rows.find((row) => row.path === path),
        { path, ...history("W6005", 0, 3, 1), ...coverage() },
        "the row",
      );
      assert.isUndefined(await store.paper(here(HERE_MONITORS)));
      const files = await filesOf(env.directory);
      const refused = await assertRejects(() =>
        store.recordCheck(check(env, path, ["W8"], { seed: "W5005" })),
      );
      assert.instanceOf(refused, StoreSeedConflictError);
      await assertUnchanged(env.directory, files);
      env.time += MINUTE;
      const outcome = await store.recordCheck(
        check(env, path, ["W8", "W9"], { seed: "W6005" }),
      );
      assert.deepEqual(outcome.newWorks, ["W9"]);
    });

  // Fault: a paper with a local work that no list belongs to, which stays behind.
  it("a check that was refused before there was a list makes no second one: the paper moves", async function () {
    const { env, store } = await storeWith(OTHERS_OF_ACCOUNT);
    const path = here(HERE_MONITORS);
    await store.write({ papers: [{ path, monitored: true }] });
    const refused = await assertRejects(() =>
      store.recordCheck(
        check(env, path, ["W1"], { seed: "W5005", complete: false }),
      ),
    );
    assert.instanceOf(refused, StoreInputError);
    const { monitored: decision } = (await recordsOf(store)).papers!.find(
      (row) => row.path === path,
    )!;
    await store.moveLibrary(MOVE);
    const expected = joined({
      ...OTHERS_OF_ACCOUNT,
      papers: OTHERS_OF_ACCOUNT.papers!.map((row) =>
        row.path === mine(HERE_MONITORS)
          ? { ...row, monitored: decision }
          : row,
      ),
    });
    assertSame(await recordsOf(store), expected, "one list");
  });

  // Faults: a move that empties the outbox, puts its entry before older ones or sets the
  // cursor back.
  it("an outbox that waits while the cursor goes on: the move's entry comes last, and nothing else changes", async function () {
    const { env, store } = await storeWith(HERE, { works: WORKS });
    await linkAcknowledged(store);
    env.time += MINUTE;
    await store.write({ papers: [{ path: mine(ONLY_MINE), monitored: true }] });
    await store.write({ papers: [{ path: here(TWO), monitored: false }] });
    await store.apply(OF_ACCOUNT, "5");
    await store.apply({ works: [{ id: "W99", mark: WORKS[0].mark }] }, "8");
    const before = await stateOf(store);
    const { shots } = await killsDuring(env, () => store.moveLibrary(MOVE));
    const after = await stateOf(store);
    assert.equal(after.cursor, "8");
    assertSame(after.account, ACCOUNT, "the account");
    assertSame(after.outbox.slice(0, -1), before.outbox, "what waited before");
    assert.lengthOf(after.outbox, before.outbox.length + 1);
    assert.notInclude(JSON.stringify(after.outbox), "users/local");
    const two = (batch: RecordBatch | undefined) =>
      batch?.papers?.find(({ path }) => path === mine(TWO));
    const kept = after.records.papers!.find(({ path }) => path === here(TWO))!;
    assert.isFalse(kept.monitored!.value);
    assertSame(two(after.records)!.monitored, kept.monitored, "the decision");
    assertSame(
      two(after.outbox.at(-1)!.batch)!.monitored,
      kept.monitored,
      "it waits",
    );
    await assertCounts(store);
    for (const { env: killed } of shots.slice(1)) {
      const again = await openStore(killed, { expectExisting: true });
      assertSame(await stateOf(again), after, "after a kill");
    }
  });

  // Fault: a local list that goes to the next account with the whole state.
  it("the store linked to another account afterwards sends the account's list alone", async function () {
    const { store } = await storeWith(...BOTH);
    await linkAcknowledged(store);
    await store.moveLibrary(MOVE);
    await store.setAccount(OTHER_ACCOUNT);
    const pending = await pendingOf(store);
    assert.lengthOf(pending, 1);
    assert.isTrue(pending[0].whole);
    assertSame(await recordsOf(store), AFTER, "all rows stay");
    const sent = joined(
      accountList(5, true),
      OTHERS_MOVED,
      { works: WORKS },
      {
        papers: GROUP.papers!.slice(0, 1),
        relationships: GROUP.relationships,
      },
    );
    const pages = (await pagesOf(store, 1000)).map(({ batch }) => batch);
    assertSame(joined(...pages), sent, "the whole state");
    const { papers, relationships } = await store.summary();
    assert.equal(papers.rows, sent.papers!.length);
    assert.equal(relationships.rows, sent.relationships!.length);
  });
});
