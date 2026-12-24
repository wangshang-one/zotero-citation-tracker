import { assert } from "chai";
import {
  commitSyncStatePreferences,
  SyncStateTransactionError,
  type SyncStateTransactionStore,
} from "../src/modules/syncStateTransaction";
import type { CitationUiChange } from "../src/modules/citationUiInvalidation";

type StateKey = Parameters<SyncStateTransactionStore["read"]>[0];

function transactionStore(
  initial: Record<StateKey, string>,
  options: {
    failForwardVerificationFor?: StateKey;
    ignoreRollbackFor?: StateKey;
  } = {},
): {
  values: Record<StateKey, string>;
  notifications: () => number;
  citationUiChanges: CitationUiChange[];
  logged: Error[];
  store: SyncStateTransactionStore;
} {
  const values = { ...initial };
  const logged: Error[] = [];
  const citationUiChanges: CitationUiChange[] = [];
  let notificationCount = 0;
  let verificationFailurePending = false;
  let forwardVerificationFailed = false;
  return {
    values,
    notifications: () => notificationCount,
    citationUiChanges,
    logged,
    store: {
      read(key) {
        if (
          key === options.failForwardVerificationFor &&
          verificationFailurePending
        ) {
          verificationFailurePending = false;
          forwardVerificationFailed = true;
          return "unexpected";
        }
        return values[key];
      },
      write(key, value) {
        if (
          forwardVerificationFailed &&
          key === options.ignoreRollbackFor &&
          value === initial[key]
        ) {
          return;
        }
        values[key] = value;
        if (
          !forwardVerificationFailed &&
          key === options.failForwardVerificationFor
        ) {
          verificationFailurePending = true;
        }
      },
      notify() {
        notificationCount += 1;
      },
      notifyCitationUi(change) {
        citationUiChanges.push(change);
      },
      log(error) {
        logged.push(error);
      },
    },
  };
}

describe("sync state preference transaction", function () {
  const initial = {
    citationState: "old citations",
    citationCoverageState: "old coverage",
    monitoredCollections: "old collections",
    monitoredPapers: "old papers",
    syncCanonicalState: "old canonical",
    syncLogicalClockState: "old clock",
  };

  it("commits local and canonical state before notifying once", async function () {
    const fixture = transactionStore(initial);

    await commitSyncStatePreferences(
      {
        monitoredPapers: "new papers",
        monitoredCollections: "new collections",
      },
      "new canonical",
      fixture.store,
    );

    assert.equal(fixture.values.monitoredPapers, "new papers");
    assert.equal(fixture.values.monitoredCollections, "new collections");
    assert.equal(fixture.values.syncCanonicalState, "new canonical");
    assert.equal(fixture.notifications(), 1);
    assert.deepEqual(fixture.citationUiChanges, [{ kind: "monitoring" }]);
  });

  it("rolls back every written preference when verification fails", async function () {
    const fixture = transactionStore(initial, {
      failForwardVerificationFor: "syncCanonicalState",
    });

    try {
      await commitSyncStatePreferences(
        { citationState: "new citations" },
        "new canonical",
        fixture.store,
      );
      assert.fail("Expected the transaction to reject.");
    } catch (error) {
      assert.equal((error as Error).name, SyncStateTransactionError.name);
    }
    assert.deepEqual(fixture.values, initial);
    assert.equal(fixture.notifications(), 0);
    assert.deepEqual(fixture.citationUiChanges, []);
  });

  it("reports a rollback value that cannot be verified", async function () {
    const fixture = transactionStore(initial, {
      failForwardVerificationFor: "syncCanonicalState",
      ignoreRollbackFor: "citationState",
    });

    try {
      await commitSyncStatePreferences(
        { citationState: "new citations" },
        "new canonical",
        fixture.store,
      );
      assert.fail("Expected the rollback to reject.");
    } catch (error) {
      assert.match(
        (error as Error).message,
        /Could not fully roll back Citation Tracker state/,
      );
    }
    assert.equal(fixture.values.citationState, "new citations");
    assert.equal(fixture.logged.length, 1);
    assert.match(fixture.logged[0].message, /rolled-back.*citationState/);
    assert.equal(fixture.notifications(), 0);
    assert.deepEqual(fixture.citationUiChanges, []);
  });

  it("allows local state before canonical initialization without notifying", async function () {
    const fixture = transactionStore(initial);

    await commitSyncStatePreferences(
      { citationState: "new citations" },
      undefined,
      fixture.store,
    );

    assert.equal(fixture.values.citationState, "new citations");
    assert.equal(fixture.values.syncCanonicalState, "old canonical");
    assert.equal(fixture.notifications(), 0);
    assert.deepEqual(fixture.citationUiChanges, [{ kind: "citations" }]);
  });

  it("publishes a targeted citation UI change after a verified commit", async function () {
    const fixture = transactionStore(initial);
    const change: CitationUiChange = {
      kind: "view-status",
      targets: [{ libraryID: 1, key: "ABCD1234" }],
    };

    await commitSyncStatePreferences(
      { citationState: "new citations" },
      undefined,
      fixture.store,
      change,
    );

    assert.deepEqual(fixture.citationUiChanges, [change]);
  });

  it("can defer a monitoring UI change until its in-memory cache is ready", async function () {
    const fixture = transactionStore(initial);

    await commitSyncStatePreferences(
      { monitoredPapers: "new papers" },
      undefined,
      fixture.store,
      undefined,
      false,
    );

    assert.equal(fixture.values.monitoredPapers, "new papers");
    assert.deepEqual(fixture.citationUiChanges, []);
  });

  it("can defer citation UI invalidation until result caches are ready", async function () {
    const fixture = transactionStore(initial);

    await commitSyncStatePreferences(
      { citationState: "new citations" },
      undefined,
      fixture.store,
      false,
    );

    assert.equal(fixture.values.citationState, "new citations");
    assert.deepEqual(fixture.citationUiChanges, []);
  });
});
