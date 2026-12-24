import { assert } from "chai";
import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  serializeSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "../src/modules/syncBundleV2";
import {
  mergeSyncBundlesV2,
  SyncDocumentV2ConflictError,
} from "../src/modules/syncMergeV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_A = "22222222-2222-4222-8222-222222222222";
const DEVICE_B = "33333333-3333-4333-8333-333333333333";
const PAPER_PATH = "users/1/items/ABC12345";

function bundle(
  deviceId: string,
  sequence: number,
  monitored: boolean,
  read: boolean,
  updatedAt: string,
): CitationTrackerSyncBundleV2 {
  const citations = chunkSyncCitationsV2(DOCUMENT_ID, {
    [PAPER_PATH]: {
      seedOpenAlexId: "W1",
      initializedAt: "2026-08-30T00:00:00.000Z",
      lastCheckedAt: updatedAt,
      totalCount: 1,
      works: {
        W10: {
          firstSeenAt: "2026-08-30T00:00:00.000Z",
          read: { value: read, stamp: { sequence, deviceId } },
        },
      },
    },
  });
  return {
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT_ID,
      updatedAt,
      updatedBy: deviceId,
      maxSequence: sequence,
      targets: {
        [PAPER_PATH]: {
          kind: "paper",
          monitored,
          stamp: { sequence, deviceId },
        },
      },
      coverageRecords: {},
      citationManifests: citations.citationManifests,
    },
    chunks: citations.chunks,
  };
}

describe("syncMergeV2", function () {
  it("merges monitoring-only changes without changing citation chunks or sharing input objects", function () {
    const first = bundle(DEVICE_A, 1, true, false, "2026-08-30T00:00:00.000Z");
    const second = structuredClone(first);
    second.document.maxSequence = 2;
    second.document.targets[PAPER_PATH] = {
      kind: "paper",
      monitored: false,
      stamp: { sequence: 2, deviceId: DEVICE_B },
    };
    const merged = mergeSyncBundlesV2(first, second);
    assert.isFalse(merged.document.targets[PAPER_PATH].monitored);
    assert.deepEqual(
      merged.document.citationManifests,
      first.document.citationManifests,
    );
    assert.deepEqual(merged.chunks, first.chunks);
    assert.equal(
      serializeSyncBundleV2(merged),
      serializeSyncBundleV2(mergeSyncBundlesV2(second, first)),
    );
    const hash = Object.keys(merged.chunks)[0];
    merged.chunks[hash].works.W10.read.value = true;
    assert.isFalse(first.chunks[hash].works.W10.read.value);
    assert.isFalse(second.chunks[hash].works.W10.read.value);
  });

  it("still rejects corrupt chunks when both manifests match", function () {
    const first = bundle(DEVICE_A, 1, true, false, "2026-08-30T00:00:00.000Z");
    const second = structuredClone(first);
    Object.values(second.chunks)[0].works.W10.read.value = true;
    assert.throws(() => mergeSyncBundlesV2(first, second), "integrity check");
  });

  it("uses logical sequence instead of a future diagnostic clock", function () {
    const futureOldMutation = bundle(
      DEVICE_A,
      2,
      true,
      false,
      "2099-01-01T00:00:00.000Z",
    );
    const currentNewMutation = bundle(
      DEVICE_B,
      3,
      false,
      true,
      "2026-08-30T00:00:00.000Z",
    );
    const merged = mergeSyncBundlesV2(futureOldMutation, currentNewMutation);
    assert.isFalse(merged.document.targets[PAPER_PATH].monitored);
    assert.isTrue(
      materializeSyncCitationsV2(merged)[PAPER_PATH].works.W10.read.value,
    );
  });

  it("is commutative for concurrent device mutations", function () {
    const first = bundle(DEVICE_A, 4, true, false, "2026-08-30T00:00:00.000Z");
    const second = bundle(DEVICE_B, 4, false, true, "2026-08-30T00:00:01.000Z");
    assert.equal(
      serializeSyncBundleV2(mergeSyncBundlesV2(first, second)),
      serializeSyncBundleV2(mergeSyncBundlesV2(second, first)),
    );
  });

  it("keeps the newest portable coverage assessment", function () {
    const first = bundle(DEVICE_A, 4, true, true, "2026-08-30T00:00:00.000Z");
    const second = bundle(DEVICE_B, 5, true, true, "2026-08-30T00:00:01.000Z");
    first.document.coverageRecords[PAPER_PATH] = {
      source: "openalex",
      identifier: "10.1000/test",
      status: "temporarily-unavailable",
      reason: "openalex-not-found",
      assessedAt: "2026-08-30T00:00:00.000Z",
      nextRecheckAt: "2026-09-29T00:00:00.000Z",
      stamp: { sequence: 4, deviceId: DEVICE_A },
    };
    second.document.coverageRecords[PAPER_PATH] = {
      source: "openalex",
      identifier: "10.1000/test",
      status: "supported",
      assessedAt: "2026-08-30T00:00:01.000Z",
      seedOpenAlexId: "W1",
      stamp: { sequence: 5, deviceId: DEVICE_B },
    };

    const merged = mergeSyncBundlesV2(first, second);
    assert.equal(
      merged.document.coverageRecords[PAPER_PATH].status,
      "supported",
    );
  });

  it("rejects contradictory values with the same complete mutation stamp", function () {
    const first = bundle(DEVICE_A, 5, true, true, "2026-08-30T00:00:00.000Z");
    const second = bundle(DEVICE_A, 5, false, true, "2026-08-30T00:00:01.000Z");
    assert.throws(
      () => mergeSyncBundlesV2(first, second),
      SyncDocumentV2ConflictError,
    );
  });
});
