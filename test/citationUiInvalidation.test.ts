import { assert } from "chai";
import {
  citationUiChangeReloadsCenterDetail,
  citationUiChangeUpdatesCenter,
  citationUiRefreshPlan,
  notifyCitationUiChanged,
  subscribeToCitationUiChanges,
  subscribeToReliableCitationUiChanges,
  getCitationUiError,
  retryFailedCitationUiConsumers,
  type CitationUiChange,
} from "../src/modules/citationUiInvalidation";

describe("citation UI invalidation", function () {
  it("exposes failed consumers and retries them without replaying healthy subscribers", async function () {
    let fail = true,
      restored = 0,
      healthy = 0;
    const removeFailed = subscribeToReliableCitationUiChanges(() => {
      if (fail) throw new Error("view refresh fixture");
      restored++;
    });
    const removeHealthy = subscribeToReliableCitationUiChanges(() => {
      healthy++;
    });
    try {
      notifyCitationUiChanged({ kind: "monitoring" });
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.isOk(getCitationUiError());
      fail = false;
      retryFailedCitationUiConsumers();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.isUndefined(getCitationUiError());
      assert.equal(restored, 1);
      assert.equal(healthy, 1);
    } finally {
      removeFailed();
      removeHealthy();
    }
  });

  it("fully refreshes an open Citation Center after hosted state arrives", function () {
    const change: CitationUiChange = { kind: "hosted-state" };

    assert.isTrue(citationUiChangeUpdatesCenter(change));
    assert.isTrue(citationUiChangeReloadsCenterDetail(change));
    assert.deepEqual(citationUiRefreshPlan(change), {
      trackingColumn: "all",
      collectionTree: true,
    });
  });

  it("routes status-only and citation-state changes to the necessary UI", function () {
    assert.deepEqual(
      citationUiRefreshPlan({
        kind: "check-status",
        targets: [{ libraryID: 1, key: "ITEM0001" }],
      }),
      { trackingColumn: "targets", collectionTree: false },
    );
    assert.deepEqual(
      citationUiRefreshPlan({
        kind: "citation-results",
        targets: [{ libraryID: 1, key: "ITEM0001" }],
      }),
      { trackingColumn: "none", collectionTree: true },
    );
    assert.deepEqual(citationUiRefreshPlan({ kind: "hosted-state" }), {
      trackingColumn: "all",
      collectionTree: true,
    });
    assert.deepEqual(citationUiRefreshPlan({ kind: "library-scope" }), {
      trackingColumn: "none",
      collectionTree: false,
    });
    assert.deepEqual(
      citationUiRefreshPlan({
        kind: "monitoring",
        targets: [{ libraryID: 1, key: "ITEM0001" }],
      }),
      { trackingColumn: "targets", collectionTree: true },
    );
    assert.deepEqual(citationUiRefreshPlan({ kind: "monitoring" }), {
      trackingColumn: "all",
      collectionTree: true,
    });
  });

  it("delivers typed changes until the listener unsubscribes", function () {
    const received: CitationUiChange[] = [];
    const unsubscribe = subscribeToCitationUiChanges((change) => {
      received.push(change);
    });

    notifyCitationUiChanged({
      kind: "check-status",
      targets: [{ libraryID: 1, key: "ITEM0001" }],
    });
    notifyCitationUiChanged({
      kind: "citation-results",
      targets: [{ libraryID: 1, key: "ITEM0001" }],
    });
    unsubscribe();
    notifyCitationUiChanged({ kind: "citations" });

    assert.deepEqual(received, [
      {
        kind: "check-status",
        targets: [{ libraryID: 1, key: "ITEM0001" }],
      },
      {
        kind: "citation-results",
        targets: [{ libraryID: 1, key: "ITEM0001" }],
      },
    ]);
  });

  it("isolates a failing listener from the remaining subscribers", function () {
    let delivered = false;
    const unsubscribeFailing = subscribeToCitationUiChanges(() => {
      throw new Error("listener failed");
    });
    const unsubscribeHealthy = subscribeToCitationUiChanges(() => {
      delivered = true;
    });

    notifyCitationUiChanged({ kind: "library-scope" });

    unsubscribeFailing();
    unsubscribeHealthy();
    assert.isTrue(delivered);
  });
});
