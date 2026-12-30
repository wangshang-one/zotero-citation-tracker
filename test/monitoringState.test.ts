import { assert } from "chai";
import {
  getMonitoredCollectionRefs,
  getMonitoredPaperRefs,
  isPaperDirectlyMonitored,
  removeMonitoredPaperRef,
  removeMonitoredCollectionRefs,
  setPapersMonitored,
} from "../src/modules/monitoringState";
import { subscribeToCitationUiChanges } from "../src/modules/citationUiInvalidation";
import {
  cleanupRuntime,
  itemPath,
  startEmptyStore,
  until,
} from "./trackerStore/fixtures";
import { ACCOUNT } from "./trackerStoreFixtures";

// Zotero keys use its base-32 alphabet and deliberately exclude ambiguous
// characters such as 0 and 1.
const PAPER_KEY = "ABCD2345";
const COLLECTION_KEY = "EFGH6789";

describe("monitoring state", function () {
  let originalGetLibraryPath: typeof Zotero.URI.getLibraryPath;

  beforeEach(function () {
    originalGetLibraryPath = Zotero.URI.getLibraryPath;
    Zotero.URI.getLibraryPath = (libraryID) =>
      libraryID === Zotero.Libraries.userLibraryID
        ? "users/123"
        : originalGetLibraryPath.call(Zotero.URI, libraryID);
  });

  afterEach(async function () {
    await cleanupRuntime();
    Zotero.URI.getLibraryPath = originalGetLibraryPath;
  });

  it("does not retain the historical synced-setting migration in business initialization", async function () {
    const originalGet = Zotero.SyncedSettings.get;
    const originalClear = Zotero.SyncedSettings.clear;
    let reads = 0;
    let clears = 0;

    Zotero.SyncedSettings.get = () => {
      reads += 1;
      return null;
    };
    Zotero.SyncedSettings.clear = async () => {
      clears += 1;
      return true;
    };
    try {
      await startEmptyStore();
      await cleanupRuntime();
      assert.equal(reads, 0);
      assert.equal(clears, 0);
    } finally {
      Zotero.SyncedSettings.get = originalGet;
      Zotero.SyncedSettings.clear = originalClear;
    }
  });

  it("publishes a monitoring change once the rule can be read", async function () {
    await startEmptyStore();
    const item = {
      libraryID: Zotero.Libraries.userLibraryID,
      key: PAPER_KEY,
      isRegularItem: () => true,
      getDisplayTitle: () => "Paper",
    } as Zotero.Item;
    const changes: { kind: string; monitored: boolean }[] = [];
    const settled = () => new Promise((resolve) => setTimeout(resolve, 30));
    await settled();
    const unsubscribe = subscribeToCitationUiChanges(({ kind }) => {
      changes.push({ kind, monitored: isPaperDirectlyMonitored(item) });
    });
    // The command looks the paper up again; this one stands in no library.
    const lookUp = Zotero.Items.getByLibraryAndKey;
    Zotero.Items.getByLibraryAndKey = ((libraryID: number, key: string) =>
      libraryID === item.libraryID && key === item.key
        ? item
        : lookUp.call(Zotero.Items, libraryID, key)) as typeof lookUp;
    try {
      assert.equal(await setPapersMonitored([item], true), 1);
      assert.isTrue(isPaperDirectlyMonitored(item));
      await until(
        () => changes.some(({ kind }) => kind === "monitoring"),
        "the views are told",
      );
      await settled();
      assert.deepEqual(
        changes.filter(({ kind }) => kind === "monitoring"),
        [{ kind: "monitoring", monitored: true }],
      );
    } finally {
      Zotero.Items.getByLibraryAndKey = lookUp;
      unsubscribe();
    }
  });

  it("records tombstones for the other computers when stale monitor references are removed", async function () {
    const libraryID = Zotero.Libraries.userLibraryID;
    const paper = itemPath({ libraryID, key: PAPER_KEY });
    const collection = `users/123/collections/${COLLECTION_KEY}`;
    const runtime = await startEmptyStore();
    // Neither the paper nor the collection is in Zotero.
    await runtime.write({
      papers: [{ path: paper, monitored: true }],
      collections: [{ path: collection, monitored: true }],
    });
    await runtime.setAccount(ACCOUNT);
    const waiting = async () => runtime.outbox(100);
    await runtime.acknowledge(
      (await waiting()).map(({ operationId }) => operationId),
    );
    assert.lengthOf(getMonitoredPaperRefs(), 1);
    assert.lengthOf(getMonitoredCollectionRefs(), 1);

    await removeMonitoredPaperRef(libraryID, PAPER_KEY);
    assert.equal(
      await removeMonitoredCollectionRefs([{ libraryID, key: COLLECTION_KEY }]),
      1,
    );

    assert.isEmpty(getMonitoredPaperRefs());
    assert.isEmpty(getMonitoredCollectionRefs());
    const batches = (await waiting()).map(({ batch }) => batch);
    assert.lengthOf(batches, 2, "one change for each");
    const [removedPaper] = batches[0]?.papers ?? [];
    assert.equal(removedPaper?.path, paper);
    assert.isFalse(removedPaper?.monitored?.value);
    const [removedCollection] = batches[1]?.collections ?? [];
    assert.equal(removedCollection?.path, collection);
    assert.isFalse(removedCollection?.monitored.value);
  });
});
