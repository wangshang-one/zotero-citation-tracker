import { assertRejects } from "./assertRejects";
import { SyncOperationCancelledError } from "../src/modules/syncOperation";
import { assert } from "chai";
import {
  SyncApplyError,
  SyncApplyLocalStateChangedError,
} from "../src/modules/syncApply";
import {
  installLocalStateRuntime,
  runSerializedLocalStateMutation,
  uninstallLocalStateRuntime,
} from "../src/modules/localStateAccess";
import type { LocalStateRuntime } from "../src/modules/localStateRuntime";
import {
  applySyncImportPreviewV2,
  applySyncImportPreviewV2ToStoreForTest,
  buildSyncApplyPlanV2,
  currentSyncApplyStateTokenV2,
  type SyncApplyPreferenceKeyV2,
  type SyncApplyPreferencesV2,
  type SyncApplyStoreV2,
} from "../src/modules/syncApplyV2";
import { validateSyncBundleV2 } from "../src/modules/syncBundleV2";
import type { SyncImportPreviewV2 } from "../src/modules/syncImportV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const PAPER_PATH = "users/1/items/ABC12345";

function preview(): SyncImportPreviewV2 {
  const bundle = validateSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT_ID,
      updatedAt: "2026-08-30T00:00:00.000Z",
      updatedBy: DEVICE_ID,
      maxSequence: 7,
      targets: {
        [PAPER_PATH]: {
          kind: "paper",
          monitored: true,
          stamp: { sequence: 7, deviceId: DEVICE_ID },
        },
      },
      coverageRecords: {
        [PAPER_PATH]: {
          source: "openalex",
          identifier: "10.1000/test",
          status: "temporarily-unavailable",
          reason: "openalex-not-found",
          assessedAt: "2026-08-30T00:00:00.000Z",
          nextRecheckAt: "2026-09-29T00:00:00.000Z",
          stamp: { sequence: 6, deviceId: DEVICE_ID },
        },
      },
      citationManifests: {},
    },
    chunks: {},
  });
  const summary = {
    monitoredPapers: 1,
    monitoredCollections: 0,
    tombstones: 0,
    citationRecords: 0,
    knownWorks: 0,
    unreadWorks: 0,
  };
  return {
    imported: bundle,
    local: bundle,
    merged: bundle,
    localDiagnostics: [],
    importedSummary: summary,
    mergedSummary: summary,
  };
}

function current(): SyncApplyPreferencesV2 {
  return {
    syncCanonicalState: "",
    syncDocumentId: "",
    monitoredPapers: '{"papers":[]}',
    monitoredCollections: '{"collections":[]}',
    citationState: '{"version":1,"seeds":{}}',
    citationCoverageState: '{"version":1,"entries":{}}',
    syncLogicalClockState: '{"version":1,"observedSequence":3}',
  };
}

describe("sync apply v2", function () {
  for (const boundary of ["business queue", "file transaction"] as const) {
    it(`rejects stale state at the ${boundary} as a retryable conflict`, async function () {
      let values = current();
      const plan = buildSyncApplyPlanV2(preview(), values, {
        paper: () => undefined,
        collection: () => undefined,
      });
      const changeLocalState = () => {
        values = {
          ...values,
          syncLogicalClockState: '{"version":1,"observedSequence":9}',
        };
      };
      let transactions = 0;
      let writes = 0;
      const snapshot = () => ({
        revision: 1,
        generationId: null,
        payload: { ...values },
      });
      const runtime = {
        readSnapshot: snapshot,
        async transact(mutator: Parameters<LocalStateRuntime["transact"]>[0]) {
          transactions += 1;
          if (boundary === "file transaction") changeLocalState();
          const payload = await mutator(snapshot());
          writes += 1;
          values = payload;
          return { changed: true, snapshot: snapshot() };
        },
      } as unknown as LocalStateRuntime;
      installLocalStateRuntime(runtime);
      try {
        // Both calls enqueue synchronously: the local edit executes after the
        // plan was built, but before the production apply callback can run.
        const edit =
          boundary === "business queue"
            ? runSerializedLocalStateMutation(changeLocalState)
            : Promise.resolve();
        const application = applySyncImportPreviewV2(plan);
        let caught: unknown;
        try {
          await application;
        } catch (error) {
          caught = error;
        }
        await edit;
        assert.instanceOf(caught, SyncApplyLocalStateChangedError);
        assert.equal(transactions, boundary === "business queue" ? 0 : 1);
        assert.equal(writes, 0);
        assert.equal(values.syncCanonicalState, "");
        assert.equal(
          values.syncLogicalClockState,
          '{"version":1,"observedSequence":9}',
        );
      } finally {
        uninstallLocalStateRuntime(runtime);
      }
    });
  }

  for (const boundary of ["business queue", "file transaction"] as const) {
    it(`cancels a queued hosted apply at the ${boundary} without writing`, async function () {
      const values = current();
      let cancelled = false;
      let writes = 0;
      const guard = {
        throwIfCancelled() {
          if (cancelled) throw new SyncOperationCancelledError();
        },
      };
      const snapshot = () => ({
        revision: 1,
        generationId: null,
        payload: values,
      });
      const runtime = {
        readSnapshot: snapshot,
        async transact(mutator: Parameters<LocalStateRuntime["transact"]>[0]) {
          if (boundary === "file transaction") cancelled = true;
          await mutator(snapshot());
          writes++;
          return { changed: false, snapshot: snapshot() };
        },
      } as unknown as LocalStateRuntime;
      const plan = buildSyncApplyPlanV2(preview(), values, {
        paper: () => undefined,
        collection: () => undefined,
      });
      installLocalStateRuntime(runtime);
      try {
        const queuedCancel =
          boundary === "business queue"
            ? runSerializedLocalStateMutation(() => {
                cancelled = true;
              })
            : Promise.resolve();
        let caught: unknown;
        try {
          await applySyncImportPreviewV2(plan, guard);
        } catch (error) {
          caught = error;
        }
        await queuedCancel;
        assert.instanceOf(caught, SyncOperationCancelledError);
        assert.equal(writes, 0);
        assert.equal(values.syncCanonicalState, "");
      } finally {
        uninstallLocalStateRuntime(runtime);
      }
    });
  }

  it("tracks every preference that can change portable local state", function () {
    const values = current();
    const store = { read: (key: SyncApplyPreferenceKeyV2) => values[key] };
    const original = currentSyncApplyStateTokenV2(store);

    for (const key of Object.keys(values) as SyncApplyPreferenceKeyV2[]) {
      const previous = values[key];
      values[key] = `${previous}:changed`;
      assert.notEqual(currentSyncApplyStateTokenV2(store), original, key);
      values[key] = previous;
    }
  });

  it("writes a v2 canonical bundle and atomically observes its logical clock", function () {
    const plan = buildSyncApplyPlanV2(preview(), current(), {
      paper: () => ({
        libraryID: 1,
        key: "ABC12345",
        title: "Paper",
        doi: "10.1000/test",
      }),
      collection: () => undefined,
    });
    assert.equal(
      JSON.parse(plan.preferences.syncCanonicalState).schemaVersion,
      2,
    );
    assert.deepEqual(JSON.parse(plan.preferences.syncLogicalClockState), {
      version: 1,
      observedSequence: 7,
    });
    assert.equal(JSON.parse(plan.preferences.monitoredPapers).papers.length, 1);
    assert.deepInclude(
      JSON.parse(plan.preferences.citationCoverageState).entries["1:ABC12345"],
      {
        identifier: "10.1000/test",
        status: "temporarily-unavailable",
        reason: "openalex-not-found",
      },
    );
  });

  it("rolls back the canonical bundle and logical clock together", async function () {
    const values = current();
    const original = { ...values };
    const writes: SyncApplyPreferenceKeyV2[] = [];
    const store: SyncApplyStoreV2 = {
      read: (key) => values[key],
      write(key, value) {
        writes.push(key);
        values[key] = value;
      },
      async refresh() {
        if (writes.length <= 7) throw new Error("refresh failed");
      },
      log() {},
    };
    const plan = buildSyncApplyPlanV2(preview(), values, {
      paper: () => undefined,
      collection: () => undefined,
    });
    const error = await assertRejects(() =>
      applySyncImportPreviewV2ToStoreForTest(plan, store),
    );
    assert.exists(error);
    assert.deepEqual(values, original);
  });

  it("reports a rollback value that cannot be verified", async function () {
    const values = current();
    const original = { ...values };
    const logged: Error[] = [];
    let refreshingForwardState = true;
    const store: SyncApplyStoreV2 = {
      read: (key) => values[key],
      write(key, value) {
        if (
          !refreshingForwardState &&
          key === "syncCanonicalState" &&
          value === original.syncCanonicalState
        ) {
          return;
        }
        values[key] = value;
      },
      async refresh() {
        if (refreshingForwardState) {
          refreshingForwardState = false;
          throw new Error("refresh failed");
        }
      },
      log(error) {
        logged.push(error);
      },
    };
    const plan = buildSyncApplyPlanV2(preview(), values, {
      paper: () => undefined,
      collection: () => undefined,
    });

    try {
      await applySyncImportPreviewV2ToStoreForTest(plan, store);
      assert.fail("Expected rollback verification failure.");
    } catch (error) {
      assert.instanceOf(error, SyncApplyError);
      assert.match(
        (error as Error).message,
        /Could not fully roll back Citation Tracker synchronized state/,
      );
    }
    assert.notEqual(values.syncCanonicalState, original.syncCanonicalState);
    assert.equal(logged.length, 1);
    assert.match(logged[0].message, /rolled-back.*syncCanonicalState/);
  });
});
