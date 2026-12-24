import {
  decodeSyncDeviceSnapshotV2,
  parseCompatibleSyncDeviceSnapshotV2,
  serializeDecodedSyncDeviceSnapshotV2,
  type CitationTrackerDeviceSnapshotV2,
} from "./syncDeviceSnapshotV2";
import {
  MAX_SYNC_V2_CHUNK_BYTES,
  serializeSyncCitationChunkV2,
  validateSyncCitationChunkV2,
  type SyncCitationChunkV2,
} from "./syncDocumentV2";
import { sha256Hex } from "./syncHash";
import { utf8ByteLength } from "./syncMetrics";
import { isSyncUuid } from "./syncUuid";
import {
  SupabaseSyncError,
  type SupabaseSyncAccountV2,
  type SupabaseSyncCitationChunkV2,
  type SupabaseSyncDevice,
  type SupabaseSyncSession,
  type SupabaseSyncSnapshotV2,
} from "./supabaseSyncTypes";

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export function parseSession(
  value: unknown,
  nowMs: number,
): SupabaseSyncSession {
  const row = asRecord(value);
  const accessToken = readString(row, "access_token");
  const refreshToken = readString(row, "refresh_token");
  const user = asRecord(row.user);
  const userId = readUuid(user, "id");
  let expiresAt = readOptionalNumber(row, "expires_at");
  if (expiresAt === undefined) {
    const expiresIn = readOptionalNumber(row, "expires_in");
    if (expiresIn === undefined || expiresIn <= 0) throw invalidResponse();
    expiresAt = Math.floor(nowMs / 1_000) + expiresIn;
  }
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw invalidResponse();
  }
  return { accessToken, refreshToken, expiresAt, userId };
}

export function parseDeviceRow(value: unknown): SupabaseSyncDevice {
  const row = asRecord(value);
  return {
    userId: readUuid(row, "user_id"),
    deviceId: readUuid(row, "device_id"),
    displayName: readString(row, "display_name"),
    platform: readString(row, "platform"),
    appVersion: readString(row, "app_version"),
    lastSeenAt: readTimestamp(row, "last_seen_at"),
    createdAt: readTimestamp(row, "created_at"),
    retiredAt: readNullableTimestamp(row, "retired_at"),
    retiredByDeviceId: readNullableUuid(row, "retired_by_device_id"),
  };
}

export function parseAccountV2Row(value: unknown): SupabaseSyncAccountV2 {
  const row = asRecord(value);
  return {
    userId: readUuid(row, "user_id"),
    documentId: readNullableUuid(row, "document_id"),
    createdAt: readTimestamp(row, "created_at"),
    updatedAt: readTimestamp(row, "updated_at"),
  };
}

export function parseCitationChunkV2Row(
  value: unknown,
): SupabaseSyncCitationChunkV2 {
  const row = asRecord(value);
  const payloadText = readString(row, "payload_text");
  // Apply the existing chunk size contract before parsing another copy.
  if (
    payloadText.length > MAX_SYNC_V2_CHUNK_BYTES ||
    utf8ByteLength(payloadText) > MAX_SYNC_V2_CHUNK_BYTES
  ) {
    throw invalidResponse();
  }
  let payload: SyncCitationChunkV2;
  try {
    payload = validateSyncCitationChunkV2(JSON.parse(payloadText) as unknown);
  } catch {
    throw invalidResponse();
  }
  let rowPayload: SyncCitationChunkV2;
  try {
    rowPayload = validateSyncCitationChunkV2(row.payload);
  } catch {
    throw invalidResponse();
  }
  const canonicalPayloadText = serializeSyncCitationChunkV2(payload);
  const chunkHash = readString(row, "chunk_hash");
  const documentId = readUuid(row, "document_id");
  const paperPath = readString(row, "paper_path");
  const workCount = readPositiveInteger(row, "work_count");
  if (
    !SHA256_PATTERN.test(chunkHash) ||
    payloadText !== canonicalPayloadText ||
    serializeSyncCitationChunkV2(rowPayload) !== payloadText ||
    sha256Hex(payloadText) !== chunkHash ||
    payload.documentId !== documentId ||
    payload.paperPath !== paperPath ||
    Object.keys(payload.works).length !== workCount
  ) {
    throw invalidResponse();
  }
  return {
    userId: readUuid(row, "user_id"),
    documentId,
    chunkHash,
    paperPath,
    workCount,
    payloadText,
    payload,
    uploadedByDeviceId: readUuid(row, "uploaded_by_device_id"),
    createdAt: readTimestamp(row, "created_at"),
  };
}

export function parseSnapshotV2Row(value: unknown): SupabaseSyncSnapshotV2 {
  const row = asRecord(value);
  const payloadText = readString(row, "payload_text");
  let payload: CitationTrackerDeviceSnapshotV2;
  let rowPayload: CitationTrackerDeviceSnapshotV2;
  let payloadEncoding: SupabaseSyncSnapshotV2["payloadEncoding"];
  let rowPayloadEncoding: SupabaseSyncSnapshotV2["payloadEncoding"];
  try {
    const decodedText = parseCompatibleSyncDeviceSnapshotV2(payloadText);
    const decodedRow = decodeSyncDeviceSnapshotV2(row.payload);
    payload = decodedText.snapshot;
    payloadEncoding = decodedText.encoding;
    rowPayload = decodedRow.snapshot;
    rowPayloadEncoding = decodedRow.encoding;
  } catch {
    throw invalidResponse();
  }
  const deviceId = readUuid(row, "device_id");
  const documentId = readUuid(row, "document_id");
  const generation = readPositiveInteger(row, "generation");
  const writtenAt = readTimestamp(row, "written_at");
  const schemaVersion = readPositiveInteger(row, "schema_version");
  const payloadHash = readString(row, "payload_hash");
  if (
    schemaVersion !== 2 ||
    !SHA256_PATTERN.test(payloadHash) ||
    payloadEncoding !== rowPayloadEncoding ||
    payloadText !==
      serializeDecodedSyncDeviceSnapshotV2({
        snapshot: payload,
        encoding: payloadEncoding,
      }) ||
    serializeDecodedSyncDeviceSnapshotV2({
      snapshot: rowPayload,
      encoding: rowPayloadEncoding,
    }) !== payloadText ||
    sha256Hex(payloadText) !== payloadHash ||
    payload.deviceId !== deviceId ||
    payload.document.documentId !== documentId ||
    payload.generation !== generation ||
    payload.writtenAt !== writtenAt
  ) {
    throw invalidResponse();
  }
  return {
    userId: readUuid(row, "user_id"),
    deviceId,
    documentId,
    generation,
    revision: readPositiveInteger(row, "revision"),
    schemaVersion,
    appVersion: readString(row, "app_version"),
    payloadText,
    payload,
    payloadEncoding,
    payloadHash,
    writtenAt,
    updatedAt: readTimestamp(row, "updated_at"),
  };
}

export function unwrapRpcRow(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (value.length !== 1) throw invalidResponse();
    return value[0];
  }
  return value;
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidResponse();
  }
  return value as Record<string, unknown>;
}

export function readString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || !value) throw invalidResponse();
  return value;
}

export function readUuid(row: Record<string, unknown>, key: string): string {
  const value = readString(row, key);
  if (!isSyncUuid(value)) throw invalidResponse();
  return value.toLowerCase();
}

export function readNullableUuid(
  row: Record<string, unknown>,
  key: string,
): string | null {
  const value = row[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !isSyncUuid(value)) {
    throw invalidResponse();
  }
  return value.toLowerCase();
}

export function readTimestamp(
  row: Record<string, unknown>,
  key: string,
): string {
  const value = readString(row, key);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw invalidResponse();
  return date.toISOString();
}

export function readNullableTimestamp(
  row: Record<string, unknown>,
  key: string,
): string | null {
  const value = row[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw invalidResponse();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw invalidResponse();
  return date.toISOString();
}

export function readOptionalNumber(
  row: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = row[key];
  return typeof value === "number" ? value : undefined;
}

export function readPositiveInteger(
  row: Record<string, unknown>,
  key: string,
): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw invalidResponse();
  }
  return value;
}

export function readNonNegativeInteger(
  row: Record<string, unknown>,
  key: string,
): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw invalidResponse();
  }
  return value;
}

export function readBoolean(
  row: Record<string, unknown>,
  key: string,
): boolean {
  const value = row[key];
  if (typeof value !== "boolean") throw invalidResponse();
  return value;
}

export function readOptionalBoolean(
  row: Record<string, unknown>,
  key: string,
): boolean {
  const value = row[key];
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw invalidResponse();
  return value;
}

export function assertUuid(value: string, label: string): void {
  if (!isSyncUuid(value)) {
    throw invalidConfiguration(`The ${label} is invalid.`);
  }
}

export function assertNonempty(value: string, label: string): void {
  if (!value.trim()) {
    throw invalidConfiguration(`The ${label} is required.`);
  }
}

export function assertBoundedText(
  value: string,
  label: string,
  maximumLength: number,
): void {
  assertNonempty(value, label);
  if (value.trim().length > maximumLength) {
    throw invalidConfiguration(`The ${label} is too long.`);
  }
}

export function invalidConfiguration(message: string): SupabaseSyncError {
  return new SupabaseSyncError("configuration", message);
}

export function invalidResponse(): SupabaseSyncError {
  return new SupabaseSyncError(
    "response",
    "The hosted-sync service returned an invalid response.",
  );
}
