import { assert } from "chai";
import type { EffectiveMonitoringSnapshot } from "../src/modules/effectiveMonitoring";
import {
  collectionEventAffectsEffectiveMonitoring,
  collectionItemCollectionID,
  collectionItemEventAffectsEffectiveMonitoring,
  deletedMonitoredCollectionRefs,
  diffEffectiveMonitoringObservations,
  itemEventAffectsEffectiveMonitoring,
  observeEffectiveMonitoring,
} from "../src/modules/effectiveMonitoringObservation";
import type { MonitoredCollectionRef } from "../src/modules/monitoringState";

function item(id: number, key: string): Zotero.Item {
  return { id, libraryID: 1, key } as Zotero.Item;
}

function snapshot(
  items: Zotero.Item[],
  directRows: string[] = [],
  collectionScopeIDs: number[] = [],
): EffectiveMonitoringSnapshot {
  return {
    items,
    itemIdentities: new Set(
      items.map((value) => `${value.libraryID}:${value.key}`),
    ),
    directPaperIdentities: new Set(),
    directCollectionRowIDs: new Set(directRows),
    collectionScopeIDs: new Set(collectionScopeIDs),
  };
}

function collectionRef(key: string): MonitoredCollectionRef {
  return {
    libraryID: 1,
    key,
    name: key,
    monitored: true,
    modifiedAt: "2026-09-02T00:00:00.000Z",
  };
}

describe("effective monitoring observation", function () {
  it("detects membership, DOI value, and direct-row changes", function () {
    const retainedBefore = item(10, "ABCD2345");
    const retainedAfter = item(10, "ABCD2345");
    const removed = item(11, "EFGH6789");
    const added = item(12, "JKLM2345");
    const previous = observeEffectiveMonitoring(
      snapshot([retainedBefore, removed], ["C20"], [20]),
      (value) => (value.key === retainedBefore.key ? "10/old" : ""),
    );
    const next = observeEffectiveMonitoring(
      snapshot([retainedAfter, added], ["C21"], [21]),
      (value) => (value.key === retainedAfter.key ? "10/new" : "10/added"),
    );

    const change = diffEffectiveMonitoringObservations(previous, next);

    assert.deepEqual(change.added, [added]);
    assert.deepEqual(change.removed, [
      { libraryID: removed.libraryID, key: removed.key },
    ]);
    assert.deepEqual(
      change.doiChanged.map((value) => value.key).sort(),
      [retainedAfter.key, added.key].sort(),
    );
    assert.isTrue(change.directCollectionRowsChanged);
  });

  it("parses Zotero collection-item notifier IDs fail-closed", function () {
    assert.equal(collectionItemCollectionID("38-59499"), 38);
    assert.equal(collectionItemCollectionID("invalid"), undefined);
    assert.equal(collectionItemCollectionID(38), undefined);
  });

  it("ignores unrelated item and collection-member notifications", function () {
    const monitoredItem = item(10, "ABCD2345");
    const observation = observeEffectiveMonitoring(
      snapshot([monitoredItem], ["C20"], [20, 21]),
      () => "10/example",
    );

    assert.isTrue(
      itemEventAffectsEffectiveMonitoring(observation, [10], () => false),
    );
    assert.isFalse(
      itemEventAffectsEffectiveMonitoring(observation, [99], () => false),
    );
    assert.isTrue(
      collectionItemEventAffectsEffectiveMonitoring(observation, ["20-10"]),
    );
    assert.isFalse(
      collectionItemEventAffectsEffectiveMonitoring(observation, ["99-10"]),
    );
  });

  it("detects collection moves into and out of monitored scope", function () {
    const observation = observeEffectiveMonitoring(
      snapshot([], ["C20"], [20, 21]),
      () => "",
    );
    const monitored = collectionRef("ROOT2345");
    const collections = new Map<number, Zotero.Collection>([
      [20, { id: 20, libraryID: 1, key: monitored.key } as Zotero.Collection],
      [
        30,
        {
          id: 30,
          libraryID: 1,
          key: "MOVE2345",
          parentID: 20,
        } as Zotero.Collection,
      ],
      [99, { id: 99, libraryID: 1, key: "OTHR2345" } as Zotero.Collection],
    ]);
    const resolve = (id: number) => collections.get(id) || false;

    assert.isTrue(
      collectionEventAffectsEffectiveMonitoring(
        observation,
        [21],
        [monitored],
        resolve,
      ),
    );
    assert.isTrue(
      collectionEventAffectsEffectiveMonitoring(
        observation,
        [30],
        [monitored],
        resolve,
      ),
    );
    assert.isFalse(
      collectionEventAffectsEffectiveMonitoring(
        observation,
        [99],
        [monitored],
        resolve,
      ),
    );
  });

  it("selects only explicitly monitored collection delete payloads", function () {
    const monitored = collectionRef("ABCD2345");
    const deleted = deletedMonitoredCollectionRefs(
      [20, 21, 22],
      {
        "20": { libraryID: 1, key: monitored.key },
        "21": { libraryID: 1, key: "EFGH6789" },
        "22": { libraryID: "invalid", key: monitored.key },
      },
      [monitored],
    );

    assert.deepEqual(deleted, [{ libraryID: 1, key: monitored.key }]);
  });
});
