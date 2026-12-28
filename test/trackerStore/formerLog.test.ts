/**
 * The change log of 0.25.0, whose header has the former name of the plugin
 * (doc/design/NEW_NAMES_DESIGN.md, "On the computer"). It can hold the only copy of the
 * latest changes, so it is read as before, and never written again for its name.
 * A test makes the log of 0.25.0 from one of now (`nameLog`).
 */
import { assert } from "chai";
import {
  asideOf,
  assertCounts,
  check,
  cleanUp,
  COLLECTION_B,
  copyOf,
  DATABASE_DAMAGE,
  environment,
  expectChoice,
  expectOpen,
  failAt,
  filesOf,
  findAlerts,
  linkAcknowledged,
  MINUTE,
  nameLog,
  open,
  openStore,
  PAPER_A,
  pathOf,
  pendingOf,
  putDatabaseBack,
  readLog,
  sameBytes,
  stateOf,
  type StoreState,
  type TestEnvironment,
} from "../trackerStoreFixtures";
import { assertRejects } from "../assertRejects";

const FORMER = "citation-tracker-changes";
const NOW = "zotero-craft-changes";

interface Left {
  /** As 0.25.0 leaves it when Zotero is killed: nothing was closed. */
  env: TestEnvironment;
  /** Its files when the log was new: a database without the changes in the log. */
  earlier: Map<string, Uint8Array>;
  /** What the user saw last. */
  state: StoreState;
}

/** A linked store with changes that the server does not have, all of them in the log. */
async function leftBy0250(): Promise<Left> {
  const env = await environment();
  const first = await openStore(env);
  await linkAcknowledged(first);
  await findAlerts(first, env, PAPER_A, ["W1", "W2"]);
  await first.close();

  const store = await openStore(env, { expectExisting: true });
  const earlier = await filesOf(env.directory);
  for (const change of [
    () => store.mark({ paper: PAPER_A, work: "W1", read: true }),
    () =>
      store.write({ collections: [{ path: COLLECTION_B, monitored: true }] }),
    () => store.recordCheck(check(env, PAPER_A, ["W1", "W2", "W3"])),
  ]) {
    env.time += MINUTE;
    await change();
  }
  const state = await stateOf(store);
  const left = await copyOf(env);
  await store.close();
  assert.lengthOf((await readLog(left)).entries, 3, "three changes in the log");
  assert.isAbove(state.operationIds.length, 3, "and some before them wait too");
  await nameLog(left, FORMER);
  return { env: left, earlier, state };
}

/** The store holds everything and goes on: each change waits once, by its number of
 * before, and one that was sent waits no more. */
async function assertGoesOn(
  env: TestEnvironment,
  state: StoreState,
  recovered = false,
): Promise<void> {
  const opening = expectOpen(await open(env, { expectExisting: true }));
  assert.equal(!!opening.recovered, recovered, "whether the user is told");
  const { store } = opening;
  assert.deepEqual(await stateOf(store), state);
  await assertCounts(store);
  const { header, entries } = await readLog(env);
  assert.equal(header.format, NOW, "the log that begins now");
  assert.lengthOf(entries, 0);
  assert.deepEqual(
    [...(await asideOf(env.directory)).keys()].filter((name) =>
      name.endsWith("changes.log"),
    ),
    [],
    "the former log was not taken for damaged",
  );

  const [sent, ...rest] = state.operationIds;
  await store.acknowledge([sent]);
  env.time += MINUTE;
  await store.mark({ paper: PAPER_A, work: "W2", read: true });
  const waiting = (await pendingOf(store)).map((entry) => entry.operationId);
  assert.deepEqual(waiting.slice(0, -1), rest);
  assert.notInclude(state.operationIds, waiting.at(-1));
  const later = await stateOf(store);
  await store.close();
  const again = await openStore(env, { expectExisting: true });
  assert.deepEqual(await stateOf(again), later, "after one more start");
  await again.close();
}

describe("The change log of 0.25.0", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  it("is read beside its database, and what was not sent waits on", async function () {
    const { env, state } = await leftBy0250();
    await assertGoesOn(env, state);
  });

  it("gives the changes that its database does not have yet", async function () {
    const { env, earlier, state } = await leftBy0250();
    await putDatabaseBack(env, earlier);
    await assertGoesOn(env, state);
  });

  it("gives the changes after the last copy where the database is lost", async function () {
    const { env, state } = await leftBy0250();
    await DATABASE_DAMAGE["overwritten pages"](pathOf(env, "database"));
    await assertGoesOn(env, state, true);
  });

  it("stays byte for byte as it is until a new one begins, also when that start is killed", async function () {
    const { env, earlier, state } = await leftBy0250();
    await putDatabaseBack(env, earlier);
    const log = await IOUtils.read(pathOf(env, "log"));
    for (const step of [
      "before-copy",
      "before-copy-placed",
      "before-new-log",
    ] as const) {
      const killed = await copyOf(env);
      let left: TestEnvironment | undefined;
      killed.onStep = async (name) => {
        if (name === step && !left) left = await copyOf(killed);
      };
      const { store } = expectOpen(
        await open(killed, { expectExisting: true }),
      );
      await store.close();
      assert.isDefined(left, `the opening came to ${step}`);
      assert.isTrue(
        sameBytes(await IOUtils.read(pathOf(left!, "log")), log),
        `the log at ${step}`,
      );
      await assertGoesOn(left!, state);
    }

    // The same where that start fails by itself.
    failAt(env, "before-new-log", new Error("The test ends this opening"));
    await assertRejects(() => open(env, { expectExisting: true }));
    env.onStep = undefined;
    assert.isTrue(
      sameBytes(await IOUtils.read(pathOf(env, "log")), log),
      "the log after a failed opening",
    );
    await assertGoesOn(env, state);
  });

  it("is told from a log with any other name, which the store does not take", async function () {
    const { env, earlier } = await leftBy0250();
    await putDatabaseBack(env, earlier);
    await nameLog(env, "another-program-changes");
    const choice = expectChoice(
      await open(env, { expectExisting: true }),
      "incomplete-log",
    );
    await choice.cancel();
  });
});
