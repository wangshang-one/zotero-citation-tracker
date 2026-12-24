import { assert } from "chai";
import { chunkSyncCitationsV2 } from "../src/modules/syncBundleV2";
import { measureSyncBundleV2 } from "../src/modules/syncMetricsV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const SMALL_PAPER = "users/1/items/SMALL001";
const LARGE_PAPER = "users/1/items/LARGE001";
const WRITTEN_AT = "2026-08-31T00:00:00.000Z";

function citation(works: number) {
  return {
    seedOpenAlexId: "W1",
    initializedAt: WRITTEN_AT,
    lastCheckedAt: WRITTEN_AT,
    totalCount: works,
    works: Object.fromEntries(
      Array.from({ length: works }, (_, index) => [
        `W${index + 1}`,
        {
          firstSeenAt: WRITTEN_AT,
          read: {
            value: false,
            stamp: { sequence: index + 3, deviceId: DEVICE_ID },
          },
        },
      ]),
    ),
  };
}

function fixture() {
  const chunked = chunkSyncCitationsV2(
    DOCUMENT_ID,
    {
      [SMALL_PAPER]: citation(1),
      [LARGE_PAPER]: citation(3),
    },
    1,
  );
  const document = {
    format: "citation-tracker-sync" as const,
    schemaVersion: 2 as const,
    documentId: DOCUMENT_ID,
    updatedAt: WRITTEN_AT,
    updatedBy: DEVICE_ID,
    maxSequence: 5,
    targets: {
      [SMALL_PAPER]: {
        kind: "paper" as const,
        monitored: true,
        stamp: { sequence: 1, deviceId: DEVICE_ID },
      },
      [LARGE_PAPER]: {
        kind: "paper" as const,
        monitored: true,
        stamp: { sequence: 2, deviceId: DEVICE_ID },
      },
    },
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
      writtenAt: WRITTEN_AT,
      document,
    },
  };
}

describe("sync storage metrics v2", function () {
  it("reports every local strict-v2 storage dimension", function () {
    const { bundle, snapshot } = fixture();
    const metrics = measureSyncBundleV2(bundle, snapshot);

    assert.isAbove(metrics.envelope.bytes, metrics.document.bytes);
    assert.equal(metrics.envelope.maxBytes, metrics.document.maxBytes);
    assert.equal(metrics.chunks.maxBytes, metrics.document.maxBytes);
    assert.equal(metrics.chunkCount, 4);
    assert.isAbove(metrics.chunks.bytes, 0);
    assert.equal(metrics.targets, 2);
    assert.equal(metrics.papers, 2);
    assert.equal(metrics.works, 4);
  });

  it("orders the largest citation contributors by measured chunk bytes", function () {
    const { bundle, snapshot } = fixture();
    const metrics = measureSyncBundleV2(bundle, snapshot);

    assert.equal(metrics.largestPapers[0].path, LARGE_PAPER);
    assert.equal(metrics.largestPapers[0].works, 3);
    assert.equal(metrics.largestPapers[1].path, SMALL_PAPER);
    assert.equal(metrics.largestPapers[1].works, 1);
    assert.isAbove(
      metrics.largestPapers[0].bytes,
      metrics.largestPapers[1].bytes,
    );
  });
});
