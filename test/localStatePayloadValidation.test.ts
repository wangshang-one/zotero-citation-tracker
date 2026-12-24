import { assert } from "chai";
import type { LocalStatePayload } from "../src/modules/localStateFiles";
import {
  LocalStatePayloadValidationError,
  validateLocalStatePayload,
} from "../src/modules/localStatePayloadValidation";

const DOCUMENT = "11111111-1111-4111-8111-111111111111";
const DEVICE = "22222222-2222-4222-8222-222222222222";

function payload(): LocalStatePayload {
  return {
    monitoredPapers: '{"papers":[]}',
    monitoredCollections: '{"collections":[]}',
    citationState: '{"version":1,"seeds":{}}',
    citationCoverageState: '{"version":1,"entries":{}}',
    syncCanonicalState: "",
    syncDocumentId: "",
    syncLogicalClockState: '{"version":1,"observedSequence":0}',
  };
}

function canonical(maxSequence = 0): string {
  return JSON.stringify({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT,
      updatedAt: "2026-09-06T00:00:00.000Z",
      updatedBy: DEVICE,
      maxSequence,
      targets:
        maxSequence > 0
          ? {
              "users/1/items/ABC12345": {
                kind: "paper",
                monitored: true,
                stamp: { sequence: maxSequence, deviceId: DEVICE },
              },
            }
          : {},
      coverageRecords: {},
      citationManifests: {},
    },
    chunks: {},
  });
}

describe("local state payload validation", function () {
  it("accepts a valid local-only state without inventing an identity", function () {
    assert.deepEqual(validateLocalStatePayload(payload()), {
      monitoredPapers: 0,
      monitoredCollections: 0,
      citationSeeds: 0,
      coverageRecords: 0,
      canonicalTargets: 0,
      canonicalPapers: 0,
      canonicalWorks: 0,
      documentId: null,
      observedSequence: 0,
      canonicalMaximumSequence: 0,
    });
  });

  it("accepts matching canonical identity and logical clock", function () {
    const value = payload();
    value.syncDocumentId = DOCUMENT;
    value.syncCanonicalState = canonical(2);
    value.syncLogicalClockState = '{"version":1,"observedSequence":2}';
    const summary = validateLocalStatePayload(value);
    assert.equal(summary.documentId, DOCUMENT);
    assert.equal(summary.canonicalTargets, 1);
    assert.equal(summary.canonicalMaximumSequence, 2);
  });

  it("rejects a canonical identity mismatch", function () {
    const value = payload();
    value.syncDocumentId = DEVICE;
    value.syncCanonicalState = canonical();
    assert.throws(
      () => validateLocalStatePayload(value),
      LocalStatePayloadValidationError,
      "does not match canonical state",
    );
  });

  it("rejects a logical clock behind canonical mutations", function () {
    const value = payload();
    value.syncDocumentId = DOCUMENT;
    value.syncCanonicalState = canonical(2);
    value.syncLogicalClockState = '{"version":1,"observedSequence":1}';
    assert.throws(
      () => validateLocalStatePayload(value),
      LocalStatePayloadValidationError,
      "logical clock is behind",
    );
  });

  it("rejects noncanonical document IDs and every malformed component", function () {
    const invalidDocument = payload();
    invalidDocument.syncDocumentId = "AAAAAAAA-1111-4111-8111-111111111111";
    assert.throws(
      () => validateLocalStatePayload(invalidDocument),
      "document ID is invalid",
    );

    for (const key of [
      "monitoredPapers",
      "monitoredCollections",
      "citationState",
      "citationCoverageState",
      "syncCanonicalState",
      "syncLogicalClockState",
    ] as const) {
      const value = payload();
      value[key] = "{";
      assert.throws(
        () => validateLocalStatePayload(value),
        LocalStatePayloadValidationError,
      );
    }
  });
});
