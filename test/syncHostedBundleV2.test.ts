import { assert } from "chai";
import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
} from "../src/modules/syncBundleV2";
import {
  assembleHostedSyncBundleV2,
  retargetSyncBundleV2,
} from "../src/modules/syncHostedBundleV2";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
const NEXT_DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";
const PAPER_PATH = "users/1/items/ABC12345";

function fixture() {
  const chunked = chunkSyncCitationsV2(DOCUMENT_ID, {
    [PAPER_PATH]: {
      seedOpenAlexId: "W1",
      initializedAt: "2026-08-30T00:00:00.000Z",
      lastCheckedAt: "2026-08-30T00:00:00.000Z",
      totalCount: 1,
      works: {
        W10: {
          firstSeenAt: "2026-08-30T00:00:00.000Z",
          read: {
            value: false,
            stamp: { sequence: 1, deviceId: DEVICE_ID },
          },
        },
      },
    },
  });
  const document = {
    format: "citation-tracker-sync" as const,
    schemaVersion: 2 as const,
    documentId: DOCUMENT_ID,
    updatedAt: "2026-08-30T00:00:00.000Z",
    updatedBy: DEVICE_ID,
    maxSequence: 1,
    targets: {},
    coverageRecords: {},
    citationManifests: chunked.citationManifests,
  };
  return {
    bundle: {
      format: "citation-tracker-canonical-bundle" as const,
      schemaVersion: 2 as const,
      document,
      chunks: chunked.chunks,
    },
    snapshot: {
      format: "citation-tracker-device-snapshot" as const,
      schemaVersion: 2 as const,
      deviceId: DEVICE_ID,
      generation: 1,
      writtenAt: "2026-08-30T00:00:00.000Z",
      document,
    },
  };
}

describe("syncHostedBundleV2", function () {
  it("assembles only chunks referenced by the snapshot manifest", function () {
    const { bundle, snapshot } = fixture();
    const assembled = assembleHostedSyncBundleV2(
      snapshot,
      new Map(Object.entries(bundle.chunks)),
    );
    assert.deepEqual(assembled, bundle);
  });

  it("fails closed when a referenced immutable chunk is unavailable", function () {
    const { snapshot } = fixture();
    assert.throws(
      () => assembleHostedSyncBundleV2(snapshot, new Map()),
      "missing citation chunk",
    );
  });

  it("retargets the document and rechunks citation content", function () {
    const { bundle } = fixture();
    const retargeted = retargetSyncBundleV2(bundle, NEXT_DOCUMENT_ID);
    assert.equal(retargeted.document.documentId, NEXT_DOCUMENT_ID);
    assert.deepEqual(
      materializeSyncCitationsV2(retargeted),
      materializeSyncCitationsV2(bundle),
    );
    for (const chunk of Object.values(retargeted.chunks)) {
      assert.equal(chunk.documentId, NEXT_DOCUMENT_ID);
    }
  });
});
