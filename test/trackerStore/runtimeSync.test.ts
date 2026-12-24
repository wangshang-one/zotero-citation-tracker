import { assert } from "chai";
import {
  StoreStoppedError,
  type TrackerStore,
} from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import {
  trackerStoreRevision,
  TrackerStoreUnavailableError,
} from "../../src/modules/trackerStoreAccess";
import { assertRejects } from "../assertRejects";
import { ACCOUNT, COLLECTION_A, PAPER_A } from "../trackerStoreFixtures";
import {
  cleanupRuntime,
  fixture,
  running,
  settledValue,
  type Fixture,
} from "./fixtures";

describe("tracker runtime for the synchronization", function () {
  this.timeout(30_000);
  let f: Fixture;
  let store: TrackerStore;
  let runtime: TrackerRuntime;
  /** What an acknowledgement must not do, in the order in which it happened. */
  let refreshes: string[];

  beforeEach(async function () {
    f = await fixture();
    refreshes = [];
    f.environment.onStoreOpened = (opened) => {
      store = opened;
      for (const name of ["summaries", "collections"] as const) {
        const read = opened[name].bind(opened) as () => Promise<never>;
        opened[name] = () => {
          refreshes.push(name);
          return read();
        };
      }
    };
    runtime = await running(f);
    await runtime.setAccount(ACCOUNT);
    runtime.projection.subscribe(() => refreshes.push("published"));
    refreshes.length = 0;
  });

  afterEach(cleanupRuntime);

  /** The IDs of what waits, from the store itself. */
  const waiting = async () =>
    (await store.outbox(100_000)).map((entry) => entry.operationId);

  it("acknowledges and moves the cursor in its queue, without a generation, a reread or a publication", async function () {
    const [whole] = await waiting();
    const order: string[] = [];
    const written = runtime
      .write({ collections: [{ path: COLLECTION_A, monitored: true }] })
      .then(() => order.push("write"));
    const generation = trackerStoreRevision();
    const acknowledged = runtime
      .acknowledge([whole], { from: "0", to: "7" })
      .then(() => order.push("acknowledge"));
    assert.equal(trackerStoreRevision(), generation, "at submission");
    await written;
    const settled = trackerStoreRevision();
    const refreshed = [...refreshes];
    await acknowledged;
    assert.deepEqual(order, ["write", "acknowledge"], "behind the write");
    assert.equal(trackerStoreRevision(), settled, "at settlement");
    assert.deepEqual(refreshes, refreshed);
    assert.equal(await store.cursor(), "7");
    assert.lengthOf(await waiting(), 1, "the write waits");
    assert.exists(settledValue(runtime.projection.summary(PAPER_A)));
  });

  it("stops the writes when an acknowledgement fails, with one notice", async function () {
    // The store's own failure, as after a refused transaction.
    store.acknowledge = async () => {
      throw new StoreStoppedError("refused by the test");
    };
    for (const action of [
      () => runtime.acknowledge([], { from: "0", to: "7" }),
      () => runtime.acknowledge([]),
      () => runtime.rejoin(),
    ])
      assert.instanceOf(await assertRejects(action), StoreStoppedError);
    assert.isTrue(runtime.stopped);
    assert.deepEqual(f.notices, [{ kind: "writes-stopped" }]);
  });

  it("refuses an acknowledgement like every write once the runtime stops, without a notice", async function () {
    const [whole] = await waiting();
    const acknowledged: string[][] = [];
    const original = store.acknowledge.bind(store);
    store.acknowledge = (ids, advance) => {
      acknowledged.push(ids);
      return original(ids, advance);
    };
    const refused = async (label: string) => {
      const errors = await Promise.all([
        assertRejects(() => runtime.write({})),
        assertRejects(() =>
          runtime.acknowledge([whole], { from: "0", to: "7" }),
        ),
      ]);
      for (const error of errors)
        assert.instanceOf(error, TrackerStoreUnavailableError, label);
    };
    const stopped = stopTrackerRuntime();
    await refused("while it stops");
    await stopped;
    await refused("after it has stopped");
    assert.isEmpty(acknowledged, "nothing reached the store");
    assert.isFalse(runtime.stopped);
    assert.isEmpty(f.notices);
  });

  it("answers the synchronization from the store, after every write before and without a generation", async function () {
    const joined = runtime.rejoin();
    const generation = trackerStoreRevision();
    const answers = await Promise.all([
      runtime.account(),
      runtime.cursor(),
      runtime.outbox(1),
      runtime.page(null, 2),
      runtime.summary(),
    ]);
    await joined;
    assert.equal(trackerStoreRevision(), generation + 1, "only the rejoin's");
    assert.deepEqual(answers, [
      await store.account(),
      await store.cursor(),
      await store.outbox(1),
      await store.page(null, 2),
      await store.summary(),
    ]);
    assert.isTrue(answers[2][0].whole, "the entry of the rejoin");
  });
});
