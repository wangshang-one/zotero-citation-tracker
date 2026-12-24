import { assert } from "chai";
import {
  buildEffectiveMonitoringSnapshot,
  EFFECTIVE_MONITORING_ITEM_DATA_TYPES,
  effectiveMonitoringIdentity,
  hydrateEffectiveMonitoredItems,
  paperMonitoringSourceFromSnapshot,
  type EffectiveMonitoringAdapter,
} from "../src/modules/effectiveMonitoring";
import type {
  MonitoredCollectionRef,
  MonitoredPaperRef,
} from "../src/modules/monitoringState";

function item(libraryID: number, key: string, regular = true): Zotero.Item {
  return {
    libraryID,
    key,
    isRegularItem: () => regular,
  } as Zotero.Item;
}

function collection(
  id: number,
  libraryID: number,
  key: string,
): Zotero.Collection {
  return { id, libraryID, key } as Zotero.Collection;
}

function paperRef(libraryID: number, key: string): MonitoredPaperRef {
  return {
    libraryID,
    key,
    title: key,
    monitored: true,
    modifiedAt: "2026-09-02T00:00:00.000Z",
  };
}

function collectionRef(libraryID: number, key: string): MonitoredCollectionRef {
  return {
    libraryID,
    key,
    name: key,
    monitored: true,
    modifiedAt: "2026-09-02T00:00:00.000Z",
  };
}

describe("effective monitoring", function () {
  it("unions direct papers with recursive collection members without duplicates", function () {
    const direct = item(1, "ABCD2345");
    const childPaper = item(1, "EFGH6789");
    const attachment = item(1, "JKLM2345", false);
    const root = collection(10, 1, "ROOT2345");
    const child = collection(11, 1, "CHLD2345");
    const items = new Map([
      [effectiveMonitoringIdentity(1, direct.key), direct],
      [effectiveMonitoringIdentity(1, childPaper.key), childPaper],
    ]);
    const collections = new Map([
      [effectiveMonitoringIdentity(1, root.key), root],
      [effectiveMonitoringIdentity(1, child.key), child],
    ]);
    const adapter: EffectiveMonitoringAdapter = {
      item: (libraryID, key) =>
        items.get(effectiveMonitoringIdentity(libraryID, key)) || false,
      collection: (libraryID, key) =>
        collections.get(effectiveMonitoringIdentity(libraryID, key)) || false,
      descendants: (value) => (value.id === root.id ? [child] : []),
      childItems: (value) =>
        value.id === root.id
          ? [direct]
          : value.id === child.id
            ? [childPaper, attachment]
            : [],
    };

    const snapshot = buildEffectiveMonitoringSnapshot(
      [paperRef(1, direct.key)],
      [collectionRef(1, root.key)],
      adapter,
    );

    assert.deepEqual(
      snapshot.items.map((value) => value.key).sort(),
      [direct.key, childPaper.key].sort(),
    );
    assert.equal(snapshot.items.length, 2);
    assert.isTrue(
      snapshot.directPaperIdentities.has(
        effectiveMonitoringIdentity(1, direct.key),
      ),
    );
    assert.isTrue(snapshot.directCollectionRowIDs.has("C10"));
    const directWithCollections = {
      ...direct,
      getCollections: () => [root.id],
    } as Zotero.Item;
    const inheritedWithCollections = {
      ...childPaper,
      getCollections: () => [child.id],
    } as Zotero.Item;
    assert.equal(
      paperMonitoringSourceFromSnapshot(directWithCollections, snapshot),
      "both",
    );
    assert.equal(
      paperMonitoringSourceFromSnapshot(inheritedWithCollections, snapshot),
      "collection",
    );
  });

  it("retains an empty collection as an explicit recursive monitoring rule", function () {
    const root = collection(20, 1, "EMPT2345");
    const adapter: EffectiveMonitoringAdapter = {
      item: () => false,
      collection: () => root,
      descendants: () => [],
      childItems: () => [],
    };

    const snapshot = buildEffectiveMonitoringSnapshot(
      [],
      [collectionRef(1, root.key)],
      adapter,
    );

    assert.deepEqual(snapshot.items, []);
    assert.isTrue(snapshot.directCollectionRowIDs.has("C20"));
    assert.isTrue(snapshot.collectionScopeIDs.has(root.id));
  });

  it("keeps trashed collections pending without monitoring their members", function () {
    const root = {
      ...collection(30, 1, "TRSH2345"),
      deleted: true,
    } as Zotero.Collection;
    const childPaper = item(1, "PAPR2345");
    const adapter: EffectiveMonitoringAdapter = {
      item: () => false,
      collection: () => root,
      descendants: () => [],
      childItems: () => [childPaper],
    };

    const snapshot = buildEffectiveMonitoringSnapshot(
      [],
      [collectionRef(1, root.key)],
      adapter,
    );

    assert.deepEqual(snapshot.items, []);
    assert.isFalse(snapshot.directCollectionRowIDs.has("C30"));
    assert.isFalse(snapshot.collectionScopeIDs.has(root.id));
  });

  it("loads complete Zotero data for monitored items before startup consumers", async function () {
    const first = { ...item(1, "ABCD2345"), id: 10 } as Zotero.Item;
    const duplicate = { ...item(1, "EFGH6789"), id: 10 } as Zotero.Item;
    const second = { ...item(1, "IJKL2345"), id: 20 } as Zotero.Item;
    let loadedItems: Zotero.Item[] = [];
    let loadedDataTypes: string[] = [];

    await hydrateEffectiveMonitoredItems(
      [first, duplicate, second],
      async (items, dataTypes) => {
        loadedItems = items;
        loadedDataTypes = dataTypes;
      },
    );

    assert.deepEqual(
      loadedItems.map((value) => value.id),
      [10, 20],
    );
    assert.deepEqual(loadedDataTypes, [
      ...EFFECTIVE_MONITORING_ITEM_DATA_TYPES,
    ]);
  });

  it("does not request item loading for an empty monitoring state", async function () {
    let loadCalls = 0;
    await hydrateEffectiveMonitoredItems([], async () => {
      loadCalls += 1;
    });
    assert.equal(loadCalls, 0);
  });
});
