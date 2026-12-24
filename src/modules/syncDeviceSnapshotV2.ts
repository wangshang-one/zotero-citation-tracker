import {
  MAX_SYNC_DOCUMENT_BYTES,
  canonicalUtcTimestamp,
  sortedJson,
} from "./syncPrimitives";
import {
  type CitationTrackerSyncDocumentV2,
  decodeSyncDocumentV2,
  SyncDocumentV2ValidationError,
  validateSyncDocumentV2,
} from "./syncDocumentV2";
import { utf8ByteLength } from "./syncMetrics";
import { normalizeSyncUuid } from "./syncUuid";

export const SYNC_DEVICE_SNAPSHOT_V2_FORMAT =
  "citation-tracker-device-snapshot" as const;
export const SYNC_DEVICE_SNAPSHOT_V2_SCHEMA_VERSION = 2 as const;

export interface CitationTrackerDeviceSnapshotV2 {
  format: typeof SYNC_DEVICE_SNAPSHOT_V2_FORMAT;
  schemaVersion: typeof SYNC_DEVICE_SNAPSHOT_V2_SCHEMA_VERSION;
  deviceId: string;
  generation: number;
  writtenAt: string;
  document: CitationTrackerSyncDocumentV2;
}

export type SyncDeviceSnapshotV2Encoding =
  "canonical-v2" | "v2-pre-coverage-records";

export interface DecodedSyncDeviceSnapshotV2 {
  snapshot: CitationTrackerDeviceSnapshotV2;
  encoding: SyncDeviceSnapshotV2Encoding;
}

export class SyncDeviceSnapshotV2ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncDeviceSnapshotV2ValidationError";
  }
}

function invalid(path: string, detail: string): never {
  throw new SyncDeviceSnapshotV2ValidationError(`${path}: ${detail}`);
}

function exactObject(
  value: unknown,
  keys: readonly string[],
  path: string,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "expected an object.");
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record).sort();
  const expected = [...keys].sort();
  if (actual.join("\u0000") !== expected.join("\u0000")) {
    return invalid(path, "has missing or unknown fields.");
  }
  return record;
}

function positiveInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    return invalid(path, "expected a positive safe integer.");
  }
  return value as number;
}

function canonicalTimestamp(value: unknown, path: string): string {
  return (
    canonicalUtcTimestamp(value) ??
    invalid(path, "expected a canonical UTC timestamp.")
  );
}

function recordValue(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "expected an object.");
  }
  return value as Record<string, unknown>;
}

function encodeSnapshot(value: unknown): string {
  return `${JSON.stringify(sortedJson(value), null, 2)}\n`;
}

/** Read-only measurement: structural validation remains mandatory; size is reported. */
export function measureSyncDeviceSnapshotBytesV2(value: unknown): number {
  return utf8ByteLength(encodeSnapshot(validateSyncDeviceSnapshotV2(value)));
}

function serializeValidatedSnapshot(
  snapshot: CitationTrackerDeviceSnapshotV2,
  encoding: SyncDeviceSnapshotV2Encoding,
): string {
  const value: CitationTrackerDeviceSnapshotV2 | Record<string, unknown> =
    encoding === "canonical-v2"
      ? snapshot
      : {
          ...snapshot,
          document: Object.fromEntries(
            Object.entries(snapshot.document).filter(
              ([key]) => key !== "coverageRecords",
            ),
          ),
        };
  const content = encodeSnapshot(value);
  if (utf8ByteLength(content) > MAX_SYNC_DOCUMENT_BYTES) {
    return invalid("device snapshot v2", "exceeds the 25 MiB byte limit.");
  }
  return content;
}

/**
 * Reads either the current canonical v2 shape or the one deployed historical
 * v2 shape that predates coverageRecords. The historical exception is kept at
 * this hosted-input boundary; all callers receive the current strict model.
 */
export function decodeSyncDeviceSnapshotV2(
  value: unknown,
): DecodedSyncDeviceSnapshotV2 {
  const snapshot = recordValue(value, "device snapshot v2");
  const decodedDocument = decodeSyncDocumentV2(snapshot.document);
  const normalized = validateSyncDeviceSnapshotV2({
    ...snapshot,
    document: decodedDocument.document,
  });
  return {
    snapshot: normalized,
    encoding: decodedDocument.encoding,
  };
}

export function serializeDecodedSyncDeviceSnapshotV2(
  value: DecodedSyncDeviceSnapshotV2,
): string {
  return serializeValidatedSnapshot(value.snapshot, value.encoding);
}

export function parseCompatibleSyncDeviceSnapshotV2(
  content: string,
): DecodedSyncDeviceSnapshotV2 {
  if (utf8ByteLength(content) > MAX_SYNC_DOCUMENT_BYTES) {
    return invalid("device snapshot v2", "exceeds the 25 MiB byte limit.");
  }
  try {
    return decodeSyncDeviceSnapshotV2(JSON.parse(content) as unknown);
  } catch (error) {
    if (
      error instanceof SyncDeviceSnapshotV2ValidationError ||
      error instanceof SyncDocumentV2ValidationError
    ) {
      throw error;
    }
    return invalid("device snapshot v2", "contains invalid JSON.");
  }
}

export function validateSyncDeviceSnapshotV2(
  value: unknown,
): CitationTrackerDeviceSnapshotV2 {
  const snapshot = exactObject(
    value,
    [
      "format",
      "schemaVersion",
      "deviceId",
      "generation",
      "writtenAt",
      "document",
    ],
    "device snapshot v2",
  );
  if (snapshot.format !== SYNC_DEVICE_SNAPSHOT_V2_FORMAT) {
    return invalid("device snapshot v2.format", "unsupported format.");
  }
  if (snapshot.schemaVersion !== SYNC_DEVICE_SNAPSHOT_V2_SCHEMA_VERSION) {
    return invalid("device snapshot v2.schemaVersion", "unsupported version.");
  }
  if (typeof snapshot.deviceId !== "string") {
    return invalid("device snapshot v2.deviceId", "expected a UUID.");
  }
  const deviceId = normalizeSyncUuid(snapshot.deviceId);
  if (!deviceId) {
    return invalid("device snapshot v2.deviceId", "expected an RFC UUID.");
  }
  const document = validateSyncDocumentV2(snapshot.document);
  if (document.updatedBy !== deviceId) {
    return invalid(
      "device snapshot v2.document.updatedBy",
      "must match the envelope deviceId.",
    );
  }
  return {
    format: SYNC_DEVICE_SNAPSHOT_V2_FORMAT,
    schemaVersion: SYNC_DEVICE_SNAPSHOT_V2_SCHEMA_VERSION,
    deviceId,
    generation: positiveInteger(
      snapshot.generation,
      "device snapshot v2.generation",
    ),
    writtenAt: canonicalTimestamp(
      snapshot.writtenAt,
      "device snapshot v2.writtenAt",
    ),
    document,
  };
}

export function serializeSyncDeviceSnapshotV2(value: unknown): string {
  return serializeValidatedSnapshot(
    validateSyncDeviceSnapshotV2(value),
    "canonical-v2",
  );
}

export function parseSyncDeviceSnapshotV2(
  content: string,
): CitationTrackerDeviceSnapshotV2 {
  if (utf8ByteLength(content) > MAX_SYNC_DOCUMENT_BYTES) {
    return invalid("device snapshot v2", "exceeds the 25 MiB byte limit.");
  }
  try {
    return validateSyncDeviceSnapshotV2(JSON.parse(content) as unknown);
  } catch (error) {
    if (error instanceof SyncDeviceSnapshotV2ValidationError) throw error;
    return invalid("device snapshot v2", "contains invalid JSON.");
  }
}
