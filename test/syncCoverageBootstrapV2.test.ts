import { assert } from "chai";
import { validateSyncBundleV2 } from "../src/modules/syncBundleV2";
import {
  addMissingCoverageToCanonicalV2,
  selectSyncCoverageBootstrapCandidatesV2,
  type SyncCoverageBootstrapV2,
} from "../src/modules/syncCoverageBootstrapV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const REMOTE_DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const PAPER_PATH = "users/1/items/ABC12345";

function bundle() {
  return validateSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT_ID,
      updatedAt: "2026-09-01T00:00:00.000Z",
      updatedBy: REMOTE_DEVICE_ID,
      maxSequence: 4,
      targets: {},
      coverageRecords: {},
      citationManifests: {},
    },
    chunks: {},
  });
}

function bootstrap(): SyncCoverageBootstrapV2 {
  return {
    pending: true,
    candidates: [
      {
        path: PAPER_PATH,
        record: {
          source: "openalex",
          identifier: "10.1000/test",
          status: "temporarily-unavailable",
          reason: "openalex-not-found",
          assessedAt: "2026-09-01T01:00:00.000Z",
          nextRecheckAt: "2026-10-01T01:00:00.000Z",
        },
      },
    ],
  };
}

describe("synchronized coverage bootstrap v2", function () {
  it("selects only records still bound to the current local DOI", function () {
    const stored = {
      libraryID: 1,
      key: "ABC12345",
      source: "openalex" as const,
      identifier: "10.1000/old",
      status: "temporarily-unavailable" as const,
      reason: "openalex-not-found" as const,
      assessedAt: "2026-09-01T01:00:00.000Z",
      nextRecheckAt: "2026-10-01T01:00:00.000Z",
    };
    assert.lengthOf(
      selectSyncCoverageBootstrapCandidatesV2([stored], () => ({
        path: PAPER_PATH,
        current: { ...stored, identifier: "10.1000/current" },
      })),
      0,
    );
    assert.lengthOf(
      selectSyncCoverageBootstrapCandidatesV2([stored], () => undefined),
      0,
    );
    assert.lengthOf(
      selectSyncCoverageBootstrapCandidatesV2([stored], () => ({
        path: PAPER_PATH,
        current: stored,
      })),
      1,
    );
  });

  it("adds a missing local conclusion with one new mutation sequence", function () {
    const result = addMissingCoverageToCanonicalV2(
      bundle(),
      bootstrap(),
      DEVICE_ID,
    );

    assert.equal(result.added, 1);
    assert.equal(result.bundle.document.maxSequence, 5);
    assert.deepInclude(result.bundle.document.coverageRecords[PAPER_PATH], {
      identifier: "10.1000/test",
      status: "temporarily-unavailable",
      reason: "openalex-not-found",
      stamp: { sequence: 5, deviceId: DEVICE_ID },
    });
  });

  it("never overwrites a conclusion already present after hosted merge", function () {
    const value = bundle();
    value.document.coverageRecords[PAPER_PATH] = {
      source: "openalex",
      identifier: "10.1000/test",
      status: "supported",
      assessedAt: "2026-09-02T01:00:00.000Z",
      seedOpenAlexId: "W123",
      stamp: { sequence: 4, deviceId: REMOTE_DEVICE_ID },
    };

    const result = addMissingCoverageToCanonicalV2(
      value,
      bootstrap(),
      DEVICE_ID,
    );

    assert.equal(result.added, 0);
    assert.strictEqual(result.bundle, value);
    assert.equal(
      result.bundle.document.coverageRecords[PAPER_PATH].status,
      "supported",
    );
    assert.equal(result.bundle.document.maxSequence, 4);
  });

  it("does nothing after this installation completed the bootstrap", function () {
    const value = bundle();
    const result = addMissingCoverageToCanonicalV2(
      value,
      { ...bootstrap(), pending: false },
      DEVICE_ID,
    );

    assert.equal(result.added, 0);
    assert.strictEqual(result.bundle, value);
  });

  it("deduplicates candidates so a batch advances the clock only once", function () {
    const candidate = bootstrap().candidates[0];
    const result = addMissingCoverageToCanonicalV2(
      bundle(),
      { pending: true, candidates: [candidate, candidate] },
      DEVICE_ID,
    );

    assert.equal(result.added, 1);
    assert.equal(result.bundle.document.maxSequence, 5);
  });
});
