import { assert } from "chai";
import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  parseSyncBundleV2,
  serializeSyncBundleV2,
  validateSyncBundleV2,
} from "../src/modules/syncBundleV2";
import {
  serializeSyncCitationChunkV2,
  validateAndSerializeSyncCitationChunkV2,
} from "../src/modules/syncDocumentV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const PAPER_PATH = "users/1/items/ABC12345";

function bundle() {
  const citations = chunkSyncCitationsV2(
    DOCUMENT_ID,
    {
      [PAPER_PATH]: {
        seedOpenAlexId: "W1",
        initializedAt: "2026-08-30T00:00:00.000Z",
        lastCheckedAt: "2026-08-30T01:00:00.000Z",
        totalCount: 2,
        works: {
          W10: {
            firstSeenAt: "2026-08-30T00:00:00.000Z",
            read: {
              value: true,
              stamp: { sequence: 2, deviceId: DEVICE_ID },
            },
          },
          W20: {
            firstSeenAt: "2026-08-30T01:00:00.000Z",
            read: {
              value: false,
              stamp: { sequence: 3, deviceId: DEVICE_ID },
            },
          },
        },
      },
    },
    1,
  );
  return {
    format: "citation-tracker-canonical-bundle" as const,
    schemaVersion: 2 as const,
    document: {
      format: "citation-tracker-sync" as const,
      schemaVersion: 2 as const,
      documentId: DOCUMENT_ID,
      updatedAt: "2026-08-30T01:00:00.000Z",
      updatedBy: DEVICE_ID,
      maxSequence: 3,
      targets: {
        [PAPER_PATH]: {
          kind: "paper" as const,
          monitored: true,
          stamp: { sequence: 1, deviceId: DEVICE_ID },
        },
      },
      coverageRecords: {},
      citationManifests: citations.citationManifests,
    },
    chunks: citations.chunks,
  };
}

describe("syncBundleV2", function () {
  it("validates and serializes a chunk once without changing canonical bytes", function () {
    const value = bundle();
    const chunk = value.chunks[Object.keys(value.chunks)[0]];
    const combined = validateAndSerializeSyncCitationChunkV2(chunk);
    assert.deepEqual(combined.value, chunk);
    assert.equal(combined.content, serializeSyncCitationChunkV2(chunk));

    const invalid = { ...chunk, unexpected: true };
    assert.throws(
      () => validateAndSerializeSyncCitationChunkV2(invalid),
      "unknown field 'unexpected'",
    );
  });

  it("keeps caller-owned chunks unchanged and detached on success or failure", function () {
    const value = bundle();
    const original = JSON.stringify(value);
    const freeze = (input: unknown): void => {
      if (!input || typeof input !== "object") return;
      Object.values(input).forEach(freeze);
      Object.freeze(input);
    };
    freeze(value);
    const validated = validateSyncBundleV2(value);
    const hash = Object.keys(value.chunks)[0];
    validated.chunks[hash].works.W10.read.value = false;
    assert.equal(JSON.stringify(value), original);

    const invalid = bundle();
    const lastHash = Object.keys(invalid.chunks)[1];
    invalid.chunks[lastHash].works.W20.read.value = true;
    const beforeFailure = JSON.stringify(invalid);
    freeze(invalid);
    assert.throws(() => validateSyncBundleV2(invalid), "integrity check");
    assert.equal(JSON.stringify(invalid), beforeFailure);
  });

  it("matches public validation after consuming only its private parsed chunks", function () {
    const value = bundle();
    // Normalization must happen before hashing and cross-chunk checks.
    const hash = Object.keys(value.chunks)[0];
    value.chunks[hash].paperPath = PAPER_PATH.toLowerCase();
    const work = value.chunks[hash].works.W10;
    delete value.chunks[hash].works.W10;
    value.chunks[hash].works[" w10 "] = work;
    const expected = validateSyncBundleV2(value);
    const actual = parseSyncBundleV2(JSON.stringify(value));
    assert.deepEqual(actual, expected);
    assert.equal(
      serializeSyncBundleV2(actual),
      serializeSyncBundleV2(expected),
    );
  });

  it("chunks, validates, serializes, and materializes exact citation state", function () {
    const validated = validateSyncBundleV2(bundle());
    assert.lengthOf(Object.keys(validated.chunks), 2);
    const parsed = parseSyncBundleV2(serializeSyncBundleV2(validated));
    const citation = materializeSyncCitationsV2(parsed)[PAPER_PATH];
    assert.deepEqual(Object.keys(citation.works).sort(), ["W10", "W20"]);
    assert.isFalse(citation.works.W20.read.value);
  });

  it("normalizes a locally stored historical v2 bundle on read", function () {
    const historical = bundle();
    delete (historical.document as Partial<typeof historical.document>)
      .coverageRecords;
    const parsed = parseSyncBundleV2(JSON.stringify(historical));

    assert.deepEqual(parsed.document.coverageRecords, {});
    assert.include(serializeSyncBundleV2(parsed), '"coverageRecords"');
  });

  it("rejects a changed immutable chunk", function () {
    const value = bundle();
    const hash = Object.keys(value.chunks)[0];
    value.chunks[hash].works.W10.read.value = false;
    assert.throws(() => validateSyncBundleV2(value), "integrity check");
  });

  it("rejects unreferenced chunks", function () {
    const value = bundle();
    value.document.citationManifests[PAPER_PATH].chunks.pop();
    value.document.citationManifests[PAPER_PATH].knownWorkCount = 1;
    assert.throws(() => validateSyncBundleV2(value), "unreferenced");
  });
});
