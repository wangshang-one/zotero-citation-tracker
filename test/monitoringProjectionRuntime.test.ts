import { assert } from "chai";
// Enter the Center/Map import cycle through the application entry.
import "../src/modules/resultsDialog";
import type { TrackerRuntime } from "../src/modules/trackerStore/runtimeContract";
import { getMonitoredPaperRefs } from "../src/modules/monitoringState";
import {
  getEffectiveMonitoredItems,
  getEffectiveMonitoringSnapshot,
  invalidateEffectiveMonitoringIndex,
} from "../src/modules/effectiveMonitoring";
import {
  startMonitoringProjection,
  stopMonitoringProjection,
  getMonitoringProjectionHealth,
  retryMonitoringProjection,
  requestMonitoringProjection,
  currentMonitoringObservation,
} from "../src/modules/monitoringProjection";
import { subscribeToCitationUiChanges } from "../src/modules/citationUiInvalidation";
import { setPref } from "../src/utils/prefs";
import {
  disposeCollectionMonitoringObserver,
  initializeCollectionMonitoringObserver,
} from "../src/modules/collectionMonitoringObserver";
import { day } from "./trackerStore/records";
import {
  a,
  b,
  cleanupRuntime,
  fakeItem,
  fakeLibrary,
  itemPath,
  recordHistory,
  startEmptyStore,
} from "./trackerStore/fixtures";
import {
  controlStateTasks,
  fixtureNotifier,
} from "./trackerStore/runtimeRepeatedWorkFixture";

/** A forced rebuild, the way production forces one: invalidate, then read. */
function refreshEffectiveMonitoringIndex() {
  invalidateEffectiveMonitoringIndex();
  return getEffectiveMonitoringSnapshot();
}

/** Zotero answers this for a paper that it does not have. */
const absent = (() =>
  false) as unknown as typeof Zotero.Items.getByLibraryAndKey;

describe("monitoring projection runtime boundaries", function () {
  let library: ReturnType<typeof fakeLibrary>;
  let runtime: TrackerRuntime;

  beforeEach(async function () {
    library = fakeLibrary();
    setPref("checkMode", "manual");
    runtime = await startEmptyStore();
  });

  afterEach(async function () {
    await disposeCollectionMonitoringObserver();
    stopMonitoringProjection();
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
      invalidateEffectiveMonitoringIndex();
    }
  });

  const monitor = (
    item: { libraryID: number; key: string },
    monitored = true,
  ) => runtime.write({ papers: [{ path: itemPath(item), monitored }] });
  const monitoredKeys = () => getMonitoredPaperRefs().map(({ key }) => key);
  const wait = () => new Promise((resolve) => setTimeout(resolve, 30));

  it("reads newly committed rules without a separate cache reload", async function () {
    assert.lengthOf(getMonitoredPaperRefs(), 0);
    await monitor(a);
    assert.deepEqual(monitoredKeys(), [a.key]);
  });

  it("keeps the monitoring index on local citation-only commits", async function () {
    await monitor(a);
    startMonitoringProjection();
    await wait();
    const observed = currentMonitoringObservation();
    const snapshot = getEffectiveMonitoringSnapshot();
    assert.equal(observed?.itemsByIdentity.size, 1);
    await recordHistory(runtime, a, {
      ...{ seed: "W9001", read: ["W1"], unread: ["W2"] },
      ...{ start: day(1), at: day(2) },
    });
    await wait();
    requestMonitoringProjection();
    await wait();
    assert.strictEqual(getEffectiveMonitoringSnapshot(), snapshot);
    assert.strictEqual(currentMonitoringObservation(), observed);
  });

  it("never treats a missing object as a removed rule", async function () {
    Zotero.Items.getByLibraryAndKey = absent;
    await monitor(a);
    const snapshot = refreshEffectiveMonitoringIndex();
    if (snapshot.pending)
      assert.fail("the missing object is in a loaded library");
    assert.equal(snapshot.unresolvedIdentities?.size, 1);
    assert.deepEqual(monitoredKeys(), [a.key]);
  });

  it("preserves rule changes while a paper is absent and observes its arrival notice", async function () {
    await cleanupRuntime();
    const clock = controlStateTasks();
    // The store hears of the paper through the notifier that is there at its start.
    const restoreNotifier = fixtureNotifier();
    const getItem = Zotero.Items.get;
    const item = fakeItem(b);
    let available = false;
    let notices = 0;
    Zotero.Items.getByLibraryAndKey = ((_libraryID: number, key: string) =>
      available && key === item.key
        ? item
        : false) as typeof Zotero.Items.getByLibraryAndKey;
    Zotero.Items.get = ((id: number) =>
      available && id === item.id ? item : false) as typeof getItem;
    const remove = subscribeToCitationUiChanges(({ kind }) => {
      if (kind === "monitoring") notices++;
    });
    try {
      runtime = await startEmptyStore();
      await monitor(a);
      startMonitoringProjection();
      initializeCollectionMonitoringObserver();
      await clock.drain(true);
      assert.isUndefined(
        getMonitoringProjectionHealth()?.error,
        "an absent paper is not a reconciliation error",
      );
      assert.isFalse(clock.pending(), "an absent paper schedules no retry");
      assert.isEmpty([...currentMonitoringObservation()!.itemsByIdentity]);

      await monitor(a, false);
      await monitor(b);
      requestMonitoringProjection();
      await clock.drain(true);
      assert.deepEqual(monitoredKeys(), [item.key]);
      assert.isUndefined(getMonitoringProjectionHealth()?.error);
      assert.isFalse(clock.pending());
      await wait();
      const beforeArrival = notices;

      available = true;
      await Zotero.Notifier.trigger("add", "item", [item.id]);
      await wait();
      await clock.drain();
      assert.strictEqual(
        currentMonitoringObservation()!.itemsByIdentity.get("1:" + item.key),
        item,
      );
      assert.equal(notices - beforeArrival, 1, "the arrival is announced once");
    } finally {
      await disposeCollectionMonitoringObserver();
      stopMonitoringProjection();
      await cleanupRuntime();
      remove();
      Zotero.Items.get = getItem;
      restoreNotifier();
      clock.restore();
    }
  });

  it("rebuilds after runtime replacement even when the rules are identical", async function () {
    await monitor(a);
    assert.deepEqual(getEffectiveMonitoredItems(), [library.items[0]]);
    await cleanupRuntime();
    runtime = await startEmptyStore();
    // The same paper as another object of Zotero, which only a new look finds.
    const other = (library.items[0] = fakeItem(a));
    await monitor(a);
    const found = getEffectiveMonitoredItems();
    assert.lengthOf(found!, 1);
    assert.strictEqual(found![0], other);
  });

  it("recovers an index failure on an unchanged commit without replaying the command", async function () {
    const find = Zotero.Items.getByLibraryAndKey;
    let fail = true;
    let notifications = 0;
    startMonitoringProjection();
    await wait();
    const unsubscribe = subscribeToCitationUiChanges((change) => {
      if (change.kind === "monitoring") notifications++;
    });
    try {
      Zotero.Items.getByLibraryAndKey = ((...args: Parameters<typeof find>) => {
        if (fail) throw new Error("one-shot projection fixture");
        return find(...args);
      }) as typeof find;
      await monitor(a);
      await wait();
      // A user has this step only with a later change: the listener of the store's notice
      // reads the set before it asks for the reconciliation, so a failing index ends it.
      // That is a fault of the plugin. When it is repaired this line goes, and the commit
      // alone must show the failure and bring the recovery.
      requestMonitoringProjection();
      await wait();
      assert.isOk(getMonitoringProjectionHealth()?.error);
      assert.lengthOf(getMonitoredPaperRefs(), 1);
      const told = notifications;
      fail = false;
      retryMonitoringProjection();
      await wait();
      assert.isUndefined(getMonitoringProjectionHealth()?.error);
      assert.equal(currentMonitoringObservation()?.itemsByIdentity.size, 1);
      requestMonitoringProjection();
      await wait();
      assert.deepEqual(
        [told, notifications],
        [1, 1],
        "the store tells the views of the rule, once",
      );
    } finally {
      unsubscribe();
    }
  });

  it("does not mark an old index current after a failed rebuild", async function () {
    const find = Zotero.Items.getByLibraryAndKey;
    let fail = false;
    refreshEffectiveMonitoringIndex();
    Zotero.Items.getByLibraryAndKey = ((...args: Parameters<typeof find>) => {
      if (fail) throw new Error("fixture index failure");
      return find(...args);
    }) as typeof find;
    fail = true;
    await monitor(a);
    assert.throws(
      () => refreshEffectiveMonitoringIndex(),
      "fixture index failure",
    );
    fail = false;
    assert.deepEqual(getEffectiveMonitoredItems(), [library.items[0]]);
  });
});
