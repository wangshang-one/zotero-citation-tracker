import { assert } from "chai";
import {
  decodeSyncDeviceSnapshotV2,
  measureSyncDeviceSnapshotBytesV2,
  parseSyncDeviceSnapshotV2,
  serializeDecodedSyncDeviceSnapshotV2,
  serializeSyncDeviceSnapshotV2,
  validateSyncDeviceSnapshotV2,
} from "../src/modules/syncDeviceSnapshotV2";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";

function snapshot() {
  return {
    format: "citation-tracker-device-snapshot",
    schemaVersion: 2,
    deviceId: DEVICE_ID,
    generation: 1,
    writtenAt: "2026-08-30T00:00:00.000Z",
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT_ID,
      updatedAt: "2026-08-30T00:00:00.000Z",
      updatedBy: DEVICE_ID,
      maxSequence: 0,
      targets: {},
      coverageRecords: {},
      citationManifests: {},
    },
  };
}

describe("syncDeviceSnapshotV2", function () {
  it("reports an oversized valid snapshot while the production writer still rejects it", function () {
    this.timeout(15_000);
    const value = snapshot();
    value.document.maxSequence = 1;
    value.document.coverageRecords = Object.fromEntries(
      Array.from({ length: 12_000 }, (_, i) => [
        `users/1/items/P${i.toString(36).toUpperCase().padStart(7, "0")}`,
        {
          source: "openalex",
          identifier: "a".repeat(2048),
          status: "temporarily-unavailable",
          reason: "invalid-doi",
          assessedAt: value.writtenAt,
          stamp: { sequence: 1, deviceId: DEVICE_ID },
        },
      ]),
    );
    assert.isAbove(measureSyncDeviceSnapshotBytesV2(value), 25 * 1024 * 1024);
    assert.throws(() => serializeSyncDeviceSnapshotV2(value), "25 MiB");
    assert.throws(() =>
      measureSyncDeviceSnapshotBytesV2({ ...value, generation: -1 }),
    );
  });

  it("round-trips the strict v2 envelope", function () {
    const serialized = serializeSyncDeviceSnapshotV2(snapshot());
    assert.deepEqual(parseSyncDeviceSnapshotV2(serialized), snapshot());
  });

  it("normalizes only the historical v2 shape without coverage records", function () {
    const historical = snapshot();
    delete (historical.document as Partial<typeof historical.document>)
      .coverageRecords;
    const decoded = decodeSyncDeviceSnapshotV2(historical);

    assert.equal(decoded.encoding, "v2-pre-coverage-records");
    assert.deepEqual(decoded.snapshot.document.coverageRecords, {});
    assert.notInclude(
      serializeDecodedSyncDeviceSnapshotV2(decoded),
      '"coverageRecords"',
    );
  });

  it("keeps the current validator strict", function () {
    const historical = snapshot();
    delete (historical.document as Partial<typeof historical.document>)
      .coverageRecords;
    assert.throws(
      () => validateSyncDeviceSnapshotV2(historical),
      "missing field 'coverageRecords'",
    );
  });

  it("does not treat other malformed v2 documents as historical", function () {
    const malformed = snapshot();
    delete (malformed.document as Partial<typeof malformed.document>)
      .coverageRecords;
    delete (malformed.document as Partial<typeof malformed.document>).targets;
    assert.throws(
      () => decodeSyncDeviceSnapshotV2(malformed),
      "missing field 'targets'",
    );
  });

  it("rejects a writer that differs from the device envelope", function () {
    const value = snapshot();
    value.document.updatedBy = DOCUMENT_ID;
    assert.throws(
      () => validateSyncDeviceSnapshotV2(value),
      "must match the envelope deviceId",
    );
  });

  it("rejects schema-v1 envelopes", function () {
    assert.throws(
      () => validateSyncDeviceSnapshotV2({ ...snapshot(), schemaVersion: 1 }),
      "unsupported version",
    );
  });
});
