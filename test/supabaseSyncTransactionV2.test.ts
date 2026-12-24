import { SupabaseChunkReadIncompleteError } from "../src/modules/supabaseChunkReadV2";
import { computeHostedMergeV2 } from "../src/modules/syncHostedMergeV2";
import { assert } from "chai";
import type { SyncApplyPlanV2 } from "../src/modules/syncApplyV2";
import {
  SyncApplyError,
  SyncApplyLocalStateChangedError,
} from "../src/modules/syncApply";
import {
  runSupabaseSyncTransactionV2,
  runSupabaseSyncTransactionWithMetricsV2,
  SupabaseSyncLocalStateChangedError,
  type SupabaseSyncPreviewV2,
  type SupabaseSyncTransactionWorkflowV2,
} from "../src/modules/supabaseSyncTransactionV2";
import {
  SupabaseSyncError,
  type SupabaseSyncSnapshotV2,
} from "../src/modules/supabaseSyncClient";
import {
  chunkSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
} from "../src/modules/syncBundleV2";
import {
  serializeSyncDeviceSnapshotV2,
  type CitationTrackerDeviceSnapshotV2,
} from "../src/modules/syncDeviceSnapshotV2";
import { sha256Hex } from "../src/modules/syncHash";
import {
  invalidateSyncOperationSession,
  startSyncOperationRuntime,
  stopSyncOperationRuntime,
  SyncOperationCancelledError,
} from "../src/modules/syncOperation";

const LOCAL_DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const REMOTE_DOCUMENT_ID = "99999999-9999-4999-8999-999999999999";
const DEVICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REMOTE_DEVICE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = new Date("2026-08-30T00:00:00.000Z");

function bundle(documentId = LOCAL_DOCUMENT_ID, deviceId = DEVICE_ID) {
  return {
    format: "citation-tracker-canonical-bundle" as const,
    schemaVersion: 2 as const,
    document: {
      format: "citation-tracker-sync" as const,
      schemaVersion: 2 as const,
      documentId,
      updatedAt: "2026-08-29T00:00:00.000Z",
      updatedBy: deviceId,
      maxSequence: 1,
      targets: {},
      coverageRecords: {},
      citationManifests: {},
    },
    chunks: {},
  };
}

function citationBundle() {
  const chunked = chunkSyncCitationsV2(LOCAL_DOCUMENT_ID, {
    "users/1/items/ABC12345": {
      seedOpenAlexId: "W1",
      initializedAt: "2026-08-29T00:00:00.000Z",
      lastCheckedAt: "2026-08-29T00:00:00.000Z",
      totalCount: 1,
      works: {
        W10: {
          firstSeenAt: "2026-08-29T00:00:00.000Z",
          read: {
            value: false,
            stamp: { sequence: 1, deviceId: DEVICE_ID },
          },
        },
      },
    },
  });
  return {
    ...bundle(),
    document: {
      ...bundle().document,
      citationManifests: chunked.citationManifests,
    },
    chunks: chunked.chunks,
  };
}

function row(
  deviceId = REMOTE_DEVICE_ID,
  documentId = REMOTE_DOCUMENT_ID,
): SupabaseSyncSnapshotV2 {
  const payload = {
    format: "citation-tracker-device-snapshot" as const,
    schemaVersion: 2 as const,
    deviceId,
    generation: 1,
    writtenAt: "2026-08-29T00:00:00.000Z",
    document: bundle(documentId, deviceId).document,
  };
  return {
    userId: USER_ID,
    deviceId,
    documentId,
    generation: 1,
    revision: 1,
    schemaVersion: 2,
    appVersion: "0.17.0",
    payloadText: "validated-by-client",
    payload,
    payloadEncoding: "canonical-v2",
    payloadHash: "a".repeat(64),
    writtenAt: payload.writtenAt,
    updatedAt: payload.writtenAt,
  };
}

function emptyPlan(preview: SupabaseSyncPreviewV2): SyncApplyPlanV2 {
  return {
    baseStateToken: "test-state-token",
    preferences: {
      syncCanonicalState: JSON.stringify(preview.merged),
      syncDocumentId: preview.merged.document.documentId,
      monitoredPapers: '{"papers":[]}',
      monitoredCollections: '{"collections":[]}',
      citationState: '{"version":1,"seeds":{}}',
      citationCoverageState: '{"version":1,"entries":{}}',
      syncLogicalClockState: '{"version":1,"observedSequence":1}',
    },
    applied: { papers: 0, collections: 0, citations: 0 },
    changes: {
      papers: { added: 0, removed: 0, unchanged: 0 },
      collections: { added: 0, removed: 0, unchanged: 0 },
      citations: { updated: 0, unchanged: 0 },
    },
    retainedMissing: { targets: 0, citations: 0 },
  };
}

function confirmedSnapshotRow(
  snapshot: CitationTrackerDeviceSnapshotV2,
): SupabaseSyncSnapshotV2 {
  const payloadText = serializeSyncDeviceSnapshotV2(snapshot);
  return {
    userId: USER_ID,
    deviceId: snapshot.deviceId,
    documentId: snapshot.document.documentId,
    generation: snapshot.generation,
    revision: snapshot.generation,
    schemaVersion: 2,
    appVersion: "0.17.0",
    payloadText,
    payload: snapshot,
    payloadEncoding: "canonical-v2",
    payloadHash: sha256Hex(payloadText),
    writtenAt: snapshot.writtenAt,
    updatedAt: snapshot.writtenAt,
  };
}

function workflow(
  rows: SupabaseSyncSnapshotV2[],
  accountDocumentId: string | null,
  previews: SupabaseSyncPreviewV2[] = [],
): SupabaseSyncTransactionWorkflowV2 {
  return {
    async connect() {
      return {
        accessToken: "access-token",
        client: {
          async listDevices() {
            return [];
          },
          async registerDevice() {
            return {
              userId: USER_ID,
              deviceId: DEVICE_ID,
              displayName: "Test",
              platform: "test",
              appVersion: "0.17.0",
              lastSeenAt: NOW.toISOString(),
              createdAt: NOW.toISOString(),
              retiredAt: null,
              retiredByDeviceId: null,
            };
          },
          async getAccountV2() {
            return {
              userId: USER_ID,
              documentId: accountDocumentId,
              createdAt: NOW.toISOString(),
              updatedAt: NOW.toISOString(),
            };
          },
          async listCitationChunksV2() {
            return [];
          },
          async putCitationChunkV2() {
            throw new Error("No chunks expected in this fixture.");
          },
          async listSnapshotsV2() {
            return rows;
          },
          async putSnapshotV2(_token, snapshot) {
            return confirmedSnapshotRow(snapshot);
          },
        },
      };
    },
    local() {
      return {
        bundle: bundle(),
        diagnostics: [],
        converted: { papers: 0, collections: 0, citations: 0 },
      };
    },
    localStateToken: () => "stable-local-state",
    coverageBootstrap: () => ({ pending: false, candidates: [] }),
    completeCoverageBootstrap() {},
    deviceId: () => DEVICE_ID,
    plan(preview) {
      previews.push(preview);
      return emptyPlan(preview);
    },
    async apply() {},
    device() {
      return { displayName: "Test", platform: "test", appVersion: "0.17.0" };
    },
  };
}

describe("Supabase hosted sync transaction v2", function () {
  for (const committed of [false, true]) {
    for (const editDuringUpload of [false, true]) {
      it(`recovers a lost upload response: committed=${committed}, newerLocalEdit=${editDuringUpload}`, async function () {
        const path = "users/1/items/ABC12345";
        // Serialized stores survive new workflow instances. They model durable
        // state, not OS crash behavior or actual Supabase transactions.
        let localText = JSON.stringify({
          ...bundle(),
          document: {
            ...bundle().document,
            targets: {
              [path]: {
                kind: "paper",
                monitored: true,
                stamp: { sequence: 1, deviceId: DEVICE_ID },
              },
            },
          },
        });
        let remoteText = "";
        let lostResponse = true;
        let requests = 0;
        let commits = 0;
        const expectedRevisions: Array<number | null> = [];
        const readLocal = () =>
          JSON.parse(localText) as CitationTrackerSyncBundleV2;
        const createWorkflow = async () => {
          const value = workflow([], LOCAL_DOCUMENT_ID);
          const connection = await value.connect();
          value.local = () => ({
            bundle: readLocal(),
            diagnostics: [],
            converted: { papers: 1, collections: 0, citations: 0 },
          });
          value.localStateToken = () => localText;
          value.apply = async (plan) => {
            localText = plan.preferences.syncCanonicalState;
          };
          connection.client.listSnapshotsV2 = async () =>
            remoteText ? [JSON.parse(remoteText)] : [];
          connection.client.putSnapshotV2 = async (
            _token,
            snapshot,
            expectedRevision,
          ) => {
            requests++;
            expectedRevisions.push(expectedRevision);
            const previous = remoteText
              ? (JSON.parse(remoteText) as SupabaseSyncSnapshotV2)
              : undefined;
            if (expectedRevision !== (previous?.revision ?? 0))
              throw new SupabaseSyncError("conflict", "fixture CAS");
            const saved = confirmedSnapshotRow(
              JSON.parse(JSON.stringify(snapshot)),
            );
            if (!lostResponse || committed) {
              remoteText = JSON.stringify(saved);
              commits++;
            }
            if (lostResponse) {
              lostResponse = false;
              if (editDuringUpload) {
                const next = readLocal();
                next.document.maxSequence = 2;
                next.document.targets[path] = {
                  kind: "paper",
                  monitored: false,
                  stamp: { sequence: 2, deviceId: DEVICE_ID },
                };
                localText = JSON.stringify(next);
              }
              throw new SupabaseSyncError("network", "fixture response lost");
            }
            return saved;
          };
          value.connect = async () => connection;
          return value;
        };
        let caught: unknown;
        try {
          await runSupabaseSyncTransactionV2(NOW, await createWorkflow());
        } catch (error) {
          caught = error;
        }
        assert.instanceOf(caught, SupabaseSyncError);
        assert.equal((caught as SupabaseSyncError).kind, "network");
        assert.equal(
          readLocal().document.targets[path].monitored,
          !editDuringUpload,
        );
        assert.equal(commits, committed ? 1 : 0);

        // A fresh attempt must read authoritative state, not blindly resend
        // revision zero or apply the old uploaded value over a newer edit.
        const recovered = await runSupabaseSyncTransactionV2(
          NOW,
          await createWorkflow(),
        );
        const expectedWrites = !committed || editDuringUpload;
        assert.equal(recovered.written, expectedWrites);
        assert.equal(requests, expectedWrites ? 2 : 1);
        assert.deepEqual(
          expectedRevisions,
          expectedWrites ? [0, committed ? 1 : 0] : [0],
        );
        const remote = JSON.parse(remoteText) as SupabaseSyncSnapshotV2;
        assert.equal(
          remote.payload.document.targets[path].monitored,
          !editDuringUpload,
        );
        assert.deepEqual(
          remote.payload.document.targets,
          readLocal().document.targets,
        );
        assert.equal(remote.revision, committed && editDuringUpload ? 2 : 1);

        // The other device consumes the saved row using the actual merge path.
        const receiver = workflow([remote], LOCAL_DOCUMENT_ID);
        receiver.deviceId = () => REMOTE_DEVICE_ID;
        let received: CitationTrackerSyncBundleV2 | undefined;
        receiver.apply = async (plan) => {
          received = JSON.parse(plan.preferences.syncCanonicalState);
        };
        await runSupabaseSyncTransactionV2(NOW, receiver);
        assert.deepEqual(
          received!.document.targets,
          readLocal().document.targets,
        );
        const stable = await runSupabaseSyncTransactionV2(
          NOW,
          await createWorkflow(),
        );
        assert.isFalse(stable.written);
        assert.equal(requests, expectedWrites ? 2 : 1);
      });
    }
  }

  it("still reads and merges citation references from a retained retired-device snapshot", async function () {
    const remote = row(REMOTE_DEVICE_ID, LOCAL_DOCUMENT_ID);
    const citations = citationBundle();
    remote.payload.document = {
      ...citations.document,
      updatedBy: REMOTE_DEVICE_ID,
    };
    const previews: SupabaseSyncPreviewV2[] = [];
    const value = workflow([remote], LOCAL_DOCUMENT_ID, previews);
    const connection = await value.connect();
    connection.client.listDevices = async () => [
      {
        userId: USER_ID,
        deviceId: REMOTE_DEVICE_ID,
        displayName: "retired",
        platform: "test",
        appVersion: "fixture",
        lastSeenAt: NOW.toISOString(),
        createdAt: NOW.toISOString(),
        retiredAt: NOW.toISOString(),
        retiredByDeviceId: DEVICE_ID,
      },
    ];
    let reads = 0;
    connection.client.listCitationChunksV2 = async (
      _token,
      _document,
      hashes,
    ) => {
      reads++;
      assert.sameMembers([...hashes], Object.keys(citations.chunks));
      return hashes.map((hash) => {
        const payload = citations.chunks[hash];
        return {
          userId: USER_ID,
          documentId: LOCAL_DOCUMENT_ID,
          chunkHash: hash,
          paperPath: payload.paperPath,
          workCount: 1,
          payloadText: "validated-by-client",
          payload,
          uploadedByDeviceId: REMOTE_DEVICE_ID,
          createdAt: NOW.toISOString(),
        };
      });
    };
    value.connect = async () => connection;
    const result = await runSupabaseSyncTransactionV2(NOW, value);
    assert.equal(reads, 1);
    assert.equal(result.deviceSnapshotsIncluded, 1);
    assert.deepEqual(
      previews[0].merged.document.citationManifests,
      citations.document.citationManifests,
    );
  });

  for (const recovery of ["fresh-baseline", "still-missing"] as const) {
    it(`handles missing referenced chunks with one fresh baseline read: ${recovery}`, async function () {
      const local = citationBundle();
      const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
      own.payload.document = local.document;
      const value = workflow([own], LOCAL_DOCUMENT_ID);
      // Even an exact local copy must not mask a missing remote reference.
      value.local = () => ({
        bundle: local,
        diagnostics: [],
        converted: { papers: 0, collections: 0, citations: 1 },
      });
      const connection = await value.connect();
      let reads = 0;
      let snapshots = 0;
      let applies = 0;
      let uploads = 0;
      connection.client.listSnapshotsV2 = async () => {
        snapshots++;
        return recovery === "fresh-baseline" && snapshots > 1 ? [] : [own];
      };
      connection.client.listCitationChunksV2 = async (
        _token,
        _document,
        hashes,
      ) => {
        reads++;
        assert.equal(
          hashes.length,
          recovery === "fresh-baseline" && reads > 1 ? 0 : 1,
        );
        return [];
      };
      connection.client.putCitationChunkV2 = async (
        _token,
        _device,
        payload,
      ) => {
        uploads++;
        return {
          userId: USER_ID,
          documentId: LOCAL_DOCUMENT_ID,
          chunkHash: Object.keys(local.chunks)[0],
          paperPath: payload.paperPath,
          workCount: 1,
          payloadText: "validated-by-client",
          payload,
          uploadedByDeviceId: DEVICE_ID,
          createdAt: NOW.toISOString(),
        };
      };
      value.apply = async () => {
        applies++;
      };
      value.connect = async () => connection;
      let caught: unknown;
      try {
        const result = await runSupabaseSyncTransactionV2(NOW, value);
        assert.equal(result.attempts, 2);
      } catch (error) {
        caught = error;
      }
      assert.equal(reads, 2);
      assert.equal(snapshots, 2);
      if (recovery === "still-missing") {
        assert.instanceOf(caught, SupabaseChunkReadIncompleteError);
        assert.equal(applies, 0);
        assert.equal(uploads, 0);
      } else {
        assert.isUndefined(caught);
        assert.equal(applies, 1);
        // Not observed on the fresh server baseline: upload idempotently.
        assert.equal(uploads, 1);
      }
    });
  }

  it("stops between chunk batches before applying or uploading", async function () {
    const local = citationBundle();
    const template = Object.values(local.chunks)[0];
    const chunked = chunkSyncCitationsV2(
      LOCAL_DOCUMENT_ID,
      Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [
          `users/1/items/P${String(i).padStart(7, "0")}`,
          {
            seedOpenAlexId: "W1",
            initializedAt: NOW.toISOString(),
            lastCheckedAt: NOW.toISOString(),
            totalCount: 1,
            works: template.works,
          },
        ]),
      ),
    );
    const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
    own.payload.document = {
      ...local.document,
      citationManifests: chunked.citationManifests,
    };
    const value = workflow([own], LOCAL_DOCUMENT_ID);
    const connection = await value.connect();
    let reads = 0;
    let applies = 0;
    connection.client.listCitationChunksV2 = async (
      _token,
      _document,
      hashes,
    ) => {
      reads++;
      const result = hashes.map((hash) => {
        const payload = chunked.chunks[hash];
        return {
          userId: USER_ID,
          documentId: LOCAL_DOCUMENT_ID,
          chunkHash: hash,
          paperPath: payload.paperPath,
          workCount: 1,
          payloadText: "validated-by-client",
          payload,
          uploadedByDeviceId: DEVICE_ID,
          createdAt: NOW.toISOString(),
        };
      });
      invalidateSyncOperationSession();
      return result;
    };
    value.connect = async () => connection;
    value.apply = async () => {
      applies++;
    };
    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SyncOperationCancelledError);
    assert.equal(reads, 1);
    assert.equal(applies, 0);
  });

  for (const boundary of ["merge", "upload", "failed read"] as const) {
    it(`cancels at ${boundary} without retrying or continuing the old identity`, async function () {
      startSyncOperationRuntime();
      const value = workflow([], null);
      const connection = await value.connect();
      let applies = 0;
      let writes = 0;
      let reads = 0;
      value.connect = async () => connection;
      value.apply = async () => {
        applies++;
      };
      value.mergeHosted = async (input) => {
        const result = computeHostedMergeV2(input);
        if (boundary === "merge") invalidateSyncOperationSession();
        return result;
      };
      connection.client.listCitationChunksV2 = async () => {
        reads++;
        if (boundary === "failed read") {
          invalidateSyncOperationSession();
          throw new SupabaseSyncError("authentication", "expired");
        }
        return [];
      };
      connection.client.putSnapshotV2 = async (_token, snapshot) => {
        writes++;
        invalidateSyncOperationSession();
        return confirmedSnapshotRow(snapshot);
      };
      let caught: unknown;
      try {
        await runSupabaseSyncTransactionV2(NOW, value);
      } catch (error) {
        caught = error;
      }
      assert.instanceOf(caught, SyncOperationCancelledError);
      assert.equal(reads, 1);
      assert.equal(applies, boundary === "upload" ? 1 : 0);
      assert.equal(writes, boundary === "upload" ? 1 : 0);
      // Cancellation leaves the runtime restartable without overlapping work.
      const next = await runSupabaseSyncTransactionV2(NOW, workflow([], null));
      assert.isTrue(next.written);
    });
  }

  it("retries a local edit made while the hosted worker is running", async function () {
    const value = workflow([], null);
    let version = 0;
    let merges = 0;
    let applies = 0;
    value.localStateToken = () => String(version);
    value.mergeHosted = async (input) => {
      await Promise.resolve();
      if (++merges === 1) version += 1;
      return computeHostedMergeV2(input);
    };
    value.apply = async () => {
      applies += 1;
    };
    const result = await runSupabaseSyncTransactionV2(NOW, value);
    assert.equal(result.attempts, 2);
    assert.equal(merges, 2);
    assert.equal(applies, 1);
  });

  it("does not apply or upload if shutdown occurs during worker merging", async function () {
    startSyncOperationRuntime();
    const value = workflow([], null);
    let stopping: Promise<void> | undefined;
    let applies = 0;
    value.mergeHosted = async (input) => {
      stopping = stopSyncOperationRuntime();
      return computeHostedMergeV2(input);
    };
    value.apply = async () => {
      applies += 1;
    };
    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    } finally {
      await stopping;
      startSyncOperationRuntime();
    }
    assert.instanceOf(caught, SyncOperationCancelledError);
    assert.equal(applies, 0);
  });

  it("creates the first clean v2 snapshot", async function () {
    const result = await runSupabaseSyncTransactionWithMetricsV2(
      NOW,
      workflow([], null),
    );
    assert.isTrue(result.written);
    assert.equal(result.generation, 1);
    assert.equal(result.snapshotMetrics.works, 0);
  });

  it("skips optional storage diagnostics on the background path", async function () {
    const result = await runSupabaseSyncTransactionV2(NOW, workflow([], null));
    assert.notProperty(result, "snapshotMetrics");
  });

  it("preserves a hosted device name during later syncs", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    connection.client.listDevices = async () => [
      {
        userId: USER_ID,
        deviceId: DEVICE_ID,
        displayName: "Office workstation",
        platform: "test",
        appVersion: "0.17.0",
        lastSeenAt: NOW.toISOString(),
        createdAt: NOW.toISOString(),
        retiredAt: null,
        retiredByDeviceId: null,
      },
    ];
    let registeredName = "";
    const registerDevice = connection.client.registerDevice;
    connection.client.registerDevice = async (token, input) => {
      registeredName = input.displayName;
      return registerDevice(token, input);
    };
    value.connect = async () => connection;

    await runSupabaseSyncTransactionV2(NOW, value);

    assert.equal(registeredName, "Office workstation");
  });

  it("adopts the authoritative account lineage before merging", async function () {
    const previews: SupabaseSyncPreviewV2[] = [];
    await runSupabaseSyncTransactionV2(
      NOW,
      workflow([row()], REMOTE_DOCUMENT_ID, previews),
    );
    assert.equal(previews[0].local.document.documentId, REMOTE_DOCUMENT_ID);
    assert.equal(previews[0].merged.document.documentId, REMOTE_DOCUMENT_ID);
  });

  it("does not rewrite an unchanged own snapshot", async function () {
    const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
    const result = await runSupabaseSyncTransactionV2(
      NOW,
      workflow([own], LOCAL_DOCUMENT_ID),
    );
    assert.isFalse(result.written);
    assert.equal(result.generation, 1);
  });

  it("rewrites an unchanged own historical v2 snapshot once", async function () {
    const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
    own.payloadEncoding = "v2-pre-coverage-records";
    const value = workflow([own], LOCAL_DOCUMENT_ID);
    const connection = await value.connect();
    let writes = 0;
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      writes += 1;
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.isTrue(result.written);
    assert.equal(writes, 1);
  });

  it("never rewrites another device's historical snapshot", async function () {
    const remote = row(REMOTE_DEVICE_ID, LOCAL_DOCUMENT_ID);
    remote.payloadEncoding = "v2-pre-coverage-records";
    const value = workflow([remote], LOCAL_DOCUMENT_ID);
    const connection = await value.connect();
    let writtenDeviceId = "";
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      writtenDeviceId = snapshot.deviceId;
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;

    await runSupabaseSyncTransactionV2(NOW, value);

    assert.equal(writtenDeviceId, DEVICE_ID);
  });

  it("reuses unchanged snapshots and immutable chunks after restart", async function () {
    const localBundle = citationBundle();
    const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
    own.payload = {
      ...own.payload,
      document: localBundle.document,
    };
    const value = workflow([own], LOCAL_DOCUMENT_ID);
    value.local = () => ({
      bundle: localBundle,
      diagnostics: [],
      converted: { papers: 0, collections: 0, citations: 1 },
    });
    const connection = await value.connect();
    connection.client.listCitationChunksV2 = async () =>
      Object.entries(localBundle.chunks).map(([chunkHash, payload]) => ({
        userId: USER_ID,
        documentId: LOCAL_DOCUMENT_ID,
        chunkHash,
        paperPath: payload.paperPath,
        workCount: Object.keys(payload.works).length,
        payloadText: "validated-by-client",
        payload,
        uploadedByDeviceId: DEVICE_ID,
        createdAt: NOW.toISOString(),
      }));
    let chunkWrites = 0;
    let snapshotWrites = 0;
    connection.client.putCitationChunkV2 = async () => {
      chunkWrites += 1;
      throw new Error("No chunk rewrite expected.");
    };
    connection.client.putSnapshotV2 = async () => {
      snapshotWrites += 1;
      throw new Error("No snapshot rewrite expected.");
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionWithMetricsV2(NOW, value);
    assert.isFalse(result.written);
    assert.equal(result.snapshotMetrics.works, 1);
    assert.equal(chunkWrites, 0);
    assert.equal(snapshotWrites, 0);
  });

  it("publishes missing local coverage only after merging hosted state", async function () {
    const previews: SupabaseSyncPreviewV2[] = [];
    const value = workflow([], null, previews);
    let completed = 0;
    value.coverageBootstrap = () => ({
      pending: true,
      candidates: [
        {
          path: "users/1/items/ABC12345",
          record: {
            source: "openalex",
            identifier: "10.1000/test",
            status: "temporarily-unavailable",
            reason: "openalex-not-found",
            assessedAt: "2026-08-29T00:00:00.000Z",
            nextRecheckAt: "2026-09-28T00:00:00.000Z",
          },
        },
      ],
    });
    value.completeCoverageBootstrap = () => {
      completed += 1;
    };

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.isTrue(result.written);
    assert.equal(
      previews[0].merged.document.coverageRecords["users/1/items/ABC12345"]
        .reason,
      "openalex-not-found",
    );
    assert.equal(completed, 1);
  });

  it("does not complete coverage bootstrap when the hosted write fails", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let completed = 0;
    value.coverageBootstrap = () => ({
      pending: true,
      candidates: [
        {
          path: "users/1/items/ABC12345",
          record: {
            source: "openalex",
            identifier: "10.1000/test",
            status: "supported",
            assessedAt: "2026-08-29T00:00:00.000Z",
            seedOpenAlexId: "W1",
          },
        },
      ],
    });
    value.completeCoverageBootstrap = () => {
      completed += 1;
    };
    connection.client.putSnapshotV2 = async () => {
      throw new SupabaseSyncError("network", "offline");
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal(completed, 0);
  });

  it("confirms an ambiguous snapshot response by rereading the authoritative row", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const initialList = connection.client.listSnapshotsV2;
    let attemptedSnapshot: CitationTrackerDeviceSnapshotV2 | undefined;
    let listCalls = 0;
    let completed = 0;
    value.coverageBootstrap = () => ({ pending: true, candidates: [] });
    value.completeCoverageBootstrap = () => {
      completed += 1;
    };
    connection.client.listSnapshotsV2 = async (token) => {
      listCalls += 1;
      if (listCalls === 1) return initialList(token);
      return [confirmedSnapshotRow(attemptedSnapshot!)];
    };
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      attemptedSnapshot = snapshot;
      throw new SupabaseSyncError("response", "invalid body");
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.isTrue(result.written);
    assert.equal(result.revision, 1);
    assert.equal(listCalls, 2);
    assert.equal(completed, 1);
  });

  it("fails safely when an ambiguous snapshot response cannot be confirmed", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let completed = 0;
    value.coverageBootstrap = () => ({ pending: true, candidates: [] });
    value.completeCoverageBootstrap = () => {
      completed += 1;
    };
    connection.client.putSnapshotV2 = async () => {
      throw new SupabaseSyncError("response", "invalid body");
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "response");
    assert.equal(
      (caught as SupabaseSyncError).operation,
      "confirm-snapshot-write",
    );
    assert.equal(completed, 0);
  });

  it("rejects an authoritative confirmation with stale revision or app version", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const initialList = connection.client.listSnapshotsV2;
    let attemptedSnapshot: CitationTrackerDeviceSnapshotV2 | undefined;
    let listCalls = 0;
    connection.client.listSnapshotsV2 = async (token) => {
      listCalls += 1;
      if (listCalls === 1) return initialList(token);
      return [
        {
          ...confirmedSnapshotRow(attemptedSnapshot!),
          revision: 2,
          appVersion: "0.16.43",
        },
      ];
    };
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      attemptedSnapshot = snapshot;
      throw new SupabaseSyncError("response", "invalid body");
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal(
      (caught as SupabaseSyncError).operation,
      "confirm-snapshot-write",
    );
  });

  it("does not reread after an explicit snapshot-write rejection", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const initialList = connection.client.listSnapshotsV2;
    let listCalls = 0;
    connection.client.listSnapshotsV2 = async (token) => {
      listCalls += 1;
      return initialList(token);
    };
    connection.client.putSnapshotV2 = async () => {
      throw new SupabaseSyncError("response", "rejected", 400);
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).status, 400);
    assert.equal(
      (caught as SupabaseSyncError).operation,
      "put-snapshot-response",
    );
    assert.equal(listCalls, 1);
  });

  it("adds a safe operation label to invalid hosted responses", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const original = new SupabaseSyncError("response", "invalid body");
    connection.client.listSnapshotsV2 = async () => {
      throw original;
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).operation, "list-snapshots");
    assert.strictEqual((caught as SupabaseSyncError).cause, original);
    assert.include((caught as Error).message, "operation: list-snapshots");
    assert.notInclude((caught as Error).message, "access-token");
  });

  it("completes an empty coverage bootstrap without forcing a snapshot write", async function () {
    const own = row(DEVICE_ID, LOCAL_DOCUMENT_ID);
    const value = workflow([own], LOCAL_DOCUMENT_ID);
    let completed = 0;
    value.coverageBootstrap = () => ({ pending: true, candidates: [] });
    value.completeCoverageBootstrap = () => {
      completed += 1;
    };

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.isFalse(result.written);
    assert.equal(completed, 1);
  });

  it("retries a clean v2 CAS conflict", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let writes = 0;
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      writes += 1;
      if (writes === 1) throw new SupabaseSyncError("conflict", "retry");
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionV2(NOW, value);
    assert.equal(result.attempts, 2);
    assert.equal(writes, 2);
  });

  it("bounds repeated v2 CAS conflicts", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let writes = 0;
    connection.client.putSnapshotV2 = async () => {
      writes += 1;
      throw new SupabaseSyncError("conflict", "retry");
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "conflict");
    assert.equal(writes, 3);
  });

  it("restarts before apply when synchronized local state changes in flight", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let localStateToken = "before-local-edit";
    let localReads = 0;
    let applies = 0;
    let chunkReads = 0;
    value.local = () => {
      localReads += 1;
      return {
        bundle: bundle(),
        diagnostics: [],
        converted: { papers: 0, collections: 0, citations: 0 },
      };
    };
    value.localStateToken = () => localStateToken;
    value.apply = async () => {
      applies += 1;
    };
    connection.client.listCitationChunksV2 = async () => {
      chunkReads += 1;
      if (chunkReads === 1) localStateToken = "after-local-edit";
      return [];
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.equal(result.attempts, 2);
    assert.equal(localReads, 2);
    assert.equal(applies, 1);
  });

  it("bounds repeated in-flight local state changes without applying", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    let localStateVersion = 0;
    let applies = 0;
    value.localStateToken = () => String(localStateVersion);
    value.apply = async () => {
      applies += 1;
    };
    connection.client.listCitationChunksV2 = async () => {
      localStateVersion += 1;
      return [];
    };
    value.connect = async () => connection;

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, SupabaseSyncLocalStateChangedError);
    assert.equal(localStateVersion, 3);
    assert.equal(applies, 0);
  });

  it("rebuilds from the latest local edit after an apply conflict", async function () {
    const previews: SupabaseSyncPreviewV2[] = [];
    const value = workflow([], null, previews);
    const connection = await value.connect();
    let localBundle = bundle();
    let applies = 0;
    const written: CitationTrackerDeviceSnapshotV2[] = [];
    value.local = () => ({
      bundle: localBundle,
      diagnostics: [],
      converted: { papers: 0, collections: 0, citations: 0 },
    });
    value.localStateToken = () => JSON.stringify(localBundle);
    value.apply = async () => {
      applies += 1;
      if (applies === 1) {
        localBundle = {
          ...bundle(),
          document: {
            ...bundle().document,
            maxSequence: 2,
            targets: {
              "users/1/items/ABC12345": {
                kind: "paper",
                monitored: true,
                stamp: { sequence: 2, deviceId: DEVICE_ID },
              },
            },
          },
        };
        throw new SyncApplyLocalStateChangedError();
      }
    };
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      written.push(snapshot);
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;

    const result = await runSupabaseSyncTransactionV2(NOW, value);

    assert.equal(result.attempts, 2);
    assert.equal(applies, 2);
    assert.lengthOf(written, 1);
    assert.isEmpty(previews[0].merged.document.targets);
    assert.deepEqual(written[0].document.targets, localBundle.document.targets);
    assert.deepEqual(
      previews[1].merged.document.targets,
      localBundle.document.targets,
    );
  });

  for (const mixedBoundaries of [false, true]) {
    it(`shares the three-attempt budget across ${mixedBoundaries ? "network and apply" : "repeated apply"} conflicts`, async function () {
      const value = workflow([], null);
      const connection = await value.connect();
      let reads = 0;
      let applies = 0;
      let writes = 0;
      let version = 0;
      value.localStateToken = () => String(version);
      connection.client.listCitationChunksV2 = async () => {
        reads += 1;
        if (mixedBoundaries && reads === 1) version += 1;
        return [];
      };
      value.apply = async () => {
        applies += 1;
        throw new SyncApplyLocalStateChangedError();
      };
      connection.client.putSnapshotV2 = async (_token, snapshot) => {
        writes += 1;
        return confirmedSnapshotRow(snapshot);
      };
      value.connect = async () => connection;
      let caught: unknown;
      try {
        await runSupabaseSyncTransactionV2(NOW, value);
      } catch (error) {
        caught = error;
      }
      assert.instanceOf(caught, SyncApplyLocalStateChangedError);
      assert.equal(reads, 3);
      assert.equal(applies, mixedBoundaries ? 2 : 3);
      assert.equal(writes, 0);
    });
  }

  it("does not retry or upload after a genuine local apply failure", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const failure = new SyncApplyError("Could not verify local state.");
    let applies = 0;
    let writes = 0;
    value.apply = async () => {
      applies += 1;
      throw failure;
    };
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      writes += 1;
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;
    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, failure);
    assert.equal(applies, 1);
    assert.equal(writes, 0);
  });

  it("forces one token refresh after an authentication rejection", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const refreshRequests: boolean[] = [];
    let registrations = 0;
    connection.client.registerDevice = async () => {
      registrations += 1;
      if (registrations === 1) {
        throw new SupabaseSyncError("authentication", "expired", 401);
      }
      return {
        userId: USER_ID,
        deviceId: DEVICE_ID,
        displayName: "Test",
        platform: "test",
        appVersion: "0.17.0",
        lastSeenAt: NOW.toISOString(),
        createdAt: NOW.toISOString(),
        retiredAt: null,
        retiredByDeviceId: null,
      };
    };
    value.connect = async (forceRefresh = false) => {
      refreshRequests.push(forceRefresh);
      return connection;
    };

    const result = await runSupabaseSyncTransactionV2(NOW, value);
    assert.equal(result.attempts, 2);
    assert.deepEqual(refreshRequests, [false, true]);
  });

  it("does not loop when a refreshed token is also rejected", async function () {
    const value = workflow([], null);
    const connection = await value.connect();
    const refreshRequests: boolean[] = [];
    connection.client.registerDevice = async () => {
      throw new SupabaseSyncError("authentication", "expired", 401);
    };
    value.connect = async (forceRefresh = false) => {
      refreshRequests.push(forceRefresh);
      return connection;
    };

    let caught: unknown;
    try {
      await runSupabaseSyncTransactionV2(NOW, value);
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.deepEqual(refreshRequests, [false, true]);
  });

  it("does not apply or upload after the sync runtime stops", async function () {
    startSyncOperationRuntime();
    const value = workflow([], null);
    const connection = await value.connect();
    let releaseRead!: () => void;
    let applies = 0;
    let writes = 0;
    connection.client.listCitationChunksV2 = () =>
      new Promise((resolve) => {
        releaseRead = () => resolve([]);
      });
    connection.client.putSnapshotV2 = async (_token, snapshot) => {
      writes += 1;
      return confirmedSnapshotRow(snapshot);
    };
    value.connect = async () => connection;
    value.apply = async () => {
      applies += 1;
    };

    const operation = runSupabaseSyncTransactionV2(NOW, value);
    while (!releaseRead) await Promise.resolve();
    const stopping = stopSyncOperationRuntime();
    releaseRead();

    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    } finally {
      await stopping;
      startSyncOperationRuntime();
    }

    assert.instanceOf(caught, SyncOperationCancelledError);
    assert.equal(applies, 0);
    assert.equal(writes, 0);
  });
});
