import {
  MAX_SYNC_DOCUMENT_BYTES,
  MAX_SYNC_PAPERS,
  MAX_SYNC_TARGETS,
  canonicalUtcTimestamp,
  normalizeSyncOpenAlexWorkId,
  normalizeZoteroObjectPath,
  sortedJson,
  type SyncTargetKind,
} from "./syncPrimitives";
import { utf8ByteLength } from "./syncMetrics";
import { normalizeSyncUuid } from "./syncUuid";

export const SYNC_DOCUMENT_V2_SCHEMA_VERSION = 2 as const;
export const SYNC_CITATION_CHUNK_FORMAT =
  "citation-tracker-citation-chunk" as const;
export const MAX_SYNC_V2_CHUNK_REFS_PER_PAPER = 100_000;
export const MAX_SYNC_V2_WORKS_PER_CHUNK = 10_000;
export const MAX_SYNC_V2_CHUNK_BYTES = 2 * 1024 * 1024;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export interface MutationStampV2 {
  sequence: number;
  deviceId: string;
}

export interface SyncTargetRecordV2 {
  kind: SyncTargetKind;
  monitored: boolean;
  stamp: MutationStampV2;
}

export type SyncCoverageStatusV2 =
  "supported" | "temporarily-unavailable" | "unsupported";

export type SyncCoverageReasonV2 =
  | "missing-doi"
  | "invalid-doi"
  | "openalex-not-found"
  | "source-excludes-item-type";

export interface SyncCoverageRecordV2 {
  source: "openalex";
  identifier: string | null;
  status: SyncCoverageStatusV2;
  reason?: SyncCoverageReasonV2;
  assessedAt: string;
  nextRecheckAt?: string;
  seedOpenAlexId?: string;
  stamp: MutationStampV2;
}

export interface SyncReadStateV2 {
  value: boolean;
  stamp: MutationStampV2;
}

export interface SyncCitingWorkRecordV2 {
  firstSeenAt: string;
  read: SyncReadStateV2;
}

export interface SyncCitationChunkReferenceV2 {
  hash: string;
  workCount: number;
}

export interface SyncCitationManifestV2 {
  seedOpenAlexId: string;
  initializedAt: string;
  lastCheckedAt: string;
  totalCount: number;
  knownWorkCount: number;
  chunks: SyncCitationChunkReferenceV2[];
}

export interface CitationTrackerSyncDocumentV2 {
  format: "citation-tracker-sync";
  schemaVersion: typeof SYNC_DOCUMENT_V2_SCHEMA_VERSION;
  documentId: string;
  updatedAt: string;
  updatedBy: string;
  maxSequence: number;
  targets: Record<string, SyncTargetRecordV2>;
  coverageRecords: Record<string, SyncCoverageRecordV2>;
  citationManifests: Record<string, SyncCitationManifestV2>;
}

export type SyncDocumentV2Encoding = "canonical-v2" | "v2-pre-coverage-records";

export interface SyncCitationChunkV2 {
  format: typeof SYNC_CITATION_CHUNK_FORMAT;
  schemaVersion: typeof SYNC_DOCUMENT_V2_SCHEMA_VERSION;
  documentId: string;
  paperPath: string;
  works: Record<string, SyncCitingWorkRecordV2>;
}

export class SyncDocumentV2ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncDocumentV2ValidationError";
  }
}

function invalid(path: string, detail: string): never {
  throw new SyncDocumentV2ValidationError(`${path}: ${detail}`);
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "expected an object.");
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  const allowedKeys = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) invalid(path, `unknown field '${key}'.`);
  }
  for (const key of allowed) {
    if (!(key in value)) invalid(path, `missing field '${key}'.`);
  }
}

function canonicalTimestamp(value: unknown, path: string): string {
  return (
    canonicalUtcTimestamp(value) ??
    invalid(path, "expected a canonical UTC timestamp.")
  );
}

function uuidValue(value: unknown, path: string): string {
  if (typeof value !== "string") return invalid(path, "expected a UUID.");
  return normalizeSyncUuid(value) || invalid(path, "expected an RFC UUID.");
}

function nonNegativeInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    return invalid(path, "expected a non-negative safe integer.");
  }
  return value as number;
}

function positiveInteger(value: unknown, path: string): number {
  const number = nonNegativeInteger(value, path);
  return number > 0 ? number : invalid(path, "expected a positive integer.");
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean"
    ? value
    : invalid(path, "expected a boolean.");
}

function assignCanonicalRecord<T>(
  target: Record<string, T>,
  key: string,
  value: T,
  path: string,
): void {
  if (key in target) return invalid(path, `duplicate normalized key '${key}'.`);
  target[key] = value;
}

function validateStamp(value: unknown, path: string): MutationStampV2 {
  const stamp = objectValue(value, path);
  exactKeys(stamp, ["sequence", "deviceId"], path);
  return {
    sequence: positiveInteger(stamp.sequence, `${path}.sequence`),
    deviceId: uuidValue(stamp.deviceId, `${path}.deviceId`),
  };
}

function validateTarget(
  value: unknown,
  objectPath: string,
  path: string,
): SyncTargetRecordV2 {
  const target = objectValue(value, path);
  exactKeys(target, ["kind", "monitored", "stamp"], path);
  if (target.kind !== "paper" && target.kind !== "collection") {
    return invalid(`${path}.kind`, "expected 'paper' or 'collection'.");
  }
  normalizeZoteroObjectPath(objectPath, target.kind);
  return {
    kind: target.kind,
    monitored: booleanValue(target.monitored, `${path}.monitored`),
    stamp: validateStamp(target.stamp, `${path}.stamp`),
  };
}

function validateCoverageRecord(
  value: unknown,
  paperPath: string,
  path: string,
): SyncCoverageRecordV2 {
  normalizeZoteroObjectPath(paperPath, "paper");
  const record = objectValue(value, path);
  const required = ["source", "identifier", "status", "assessedAt", "stamp"];
  const optional = ["reason", "nextRecheckAt", "seedOpenAlexId"];
  for (const key of Object.keys(record)) {
    if (![...required, ...optional].includes(key)) {
      return invalid(path, `unknown field '${key}'.`);
    }
  }
  for (const key of required) {
    if (!(key in record)) return invalid(path, `missing field '${key}'.`);
  }
  if (record.source !== "openalex") {
    return invalid(`${path}.source`, "expected 'openalex'.");
  }
  const identifier = record.identifier;
  if (
    identifier !== null &&
    (typeof identifier !== "string" ||
      !identifier ||
      identifier.length > 2_048 ||
      identifier !== identifier.trim().toLowerCase())
  ) {
    return invalid(`${path}.identifier`, "expected a normalized DOI or null.");
  }
  if (
    record.status !== "supported" &&
    record.status !== "temporarily-unavailable" &&
    record.status !== "unsupported"
  ) {
    return invalid(`${path}.status`, "expected a coverage status.");
  }
  const reasons = new Set<SyncCoverageReasonV2>([
    "missing-doi",
    "invalid-doi",
    "openalex-not-found",
    "source-excludes-item-type",
  ]);
  const reason = record.reason as SyncCoverageReasonV2 | undefined;
  if (
    (record.status === "supported" && reason !== undefined) ||
    (record.status !== "supported" && (!reason || !reasons.has(reason))) ||
    (reason === "source-excludes-item-type") !==
      (record.status === "unsupported")
  ) {
    return invalid(`${path}.reason`, "does not match the coverage status.");
  }
  const nextRecheckAt =
    record.nextRecheckAt === undefined
      ? undefined
      : canonicalTimestamp(record.nextRecheckAt, `${path}.nextRecheckAt`);
  const seedOpenAlexId =
    record.seedOpenAlexId === undefined
      ? undefined
      : normalizeSyncOpenAlexWorkId(
          typeof record.seedOpenAlexId === "string"
            ? record.seedOpenAlexId
            : invalid(`${path}.seedOpenAlexId`, "expected a string."),
        );
  if (
    (reason === "openalex-not-found") !== Boolean(nextRecheckAt) ||
    (record.status === "supported") !== Boolean(seedOpenAlexId) ||
    (record.status === "supported" && identifier === null)
  ) {
    return invalid(path, "contains inconsistent coverage metadata.");
  }
  return {
    source: "openalex",
    identifier: identifier as string | null,
    status: record.status,
    ...(reason ? { reason } : {}),
    assessedAt: canonicalTimestamp(record.assessedAt, `${path}.assessedAt`),
    ...(nextRecheckAt ? { nextRecheckAt } : {}),
    ...(seedOpenAlexId ? { seedOpenAlexId } : {}),
    stamp: validateStamp(record.stamp, `${path}.stamp`),
  };
}

function validateWork(value: unknown, path: string): SyncCitingWorkRecordV2 {
  const work = objectValue(value, path);
  exactKeys(work, ["firstSeenAt", "read"], path);
  const read = objectValue(work.read, `${path}.read`);
  exactKeys(read, ["value", "stamp"], `${path}.read`);
  return {
    firstSeenAt: canonicalTimestamp(work.firstSeenAt, `${path}.firstSeenAt`),
    read: {
      value: booleanValue(read.value, `${path}.read.value`),
      stamp: validateStamp(read.stamp, `${path}.read.stamp`),
    },
  };
}

function validateChunkReference(
  value: unknown,
  path: string,
): SyncCitationChunkReferenceV2 {
  const reference = objectValue(value, path);
  exactKeys(reference, ["hash", "workCount"], path);
  if (
    typeof reference.hash !== "string" ||
    !SHA256_PATTERN.test(reference.hash)
  ) {
    return invalid(`${path}.hash`, "expected a lowercase SHA-256 value.");
  }
  return {
    hash: reference.hash,
    workCount: positiveInteger(reference.workCount, `${path}.workCount`),
  };
}

function validateManifest(
  value: unknown,
  path: string,
): SyncCitationManifestV2 {
  const manifest = objectValue(value, path);
  exactKeys(
    manifest,
    [
      "seedOpenAlexId",
      "initializedAt",
      "lastCheckedAt",
      "totalCount",
      "knownWorkCount",
      "chunks",
    ],
    path,
  );
  if (!Array.isArray(manifest.chunks)) {
    return invalid(`${path}.chunks`, "expected an array.");
  }
  if (manifest.chunks.length > MAX_SYNC_V2_CHUNK_REFS_PER_PAPER) {
    return invalid(`${path}.chunks`, "contains too many chunk references.");
  }
  const chunks = manifest.chunks.map((reference, index) =>
    validateChunkReference(reference, `${path}.chunks.${index}`),
  );
  if (new Set(chunks.map((chunk) => chunk.hash)).size !== chunks.length) {
    return invalid(`${path}.chunks`, "contains duplicate chunk references.");
  }
  const knownWorkCount = nonNegativeInteger(
    manifest.knownWorkCount,
    `${path}.knownWorkCount`,
  );
  if (
    chunks.reduce((total, reference) => total + reference.workCount, 0) !==
    knownWorkCount
  ) {
    return invalid(
      `${path}.knownWorkCount`,
      "does not match the referenced chunk work counts.",
    );
  }
  if (knownWorkCount === 0 && chunks.length !== 0) {
    return invalid(`${path}.chunks`, "must be empty when no works are known.");
  }
  return {
    seedOpenAlexId: normalizeSyncOpenAlexWorkId(
      typeof manifest.seedOpenAlexId === "string"
        ? manifest.seedOpenAlexId
        : invalid(`${path}.seedOpenAlexId`, "expected a string."),
    ),
    initializedAt: canonicalTimestamp(
      manifest.initializedAt,
      `${path}.initializedAt`,
    ),
    lastCheckedAt: canonicalTimestamp(
      manifest.lastCheckedAt,
      `${path}.lastCheckedAt`,
    ),
    totalCount: nonNegativeInteger(manifest.totalCount, `${path}.totalCount`),
    knownWorkCount,
    chunks,
  };
}

export function validateSyncDocumentV2(
  value: unknown,
): CitationTrackerSyncDocumentV2 {
  const document = objectValue(value, "sync document v2");
  const requiredDocumentKeys = [
    "format",
    "schemaVersion",
    "documentId",
    "updatedAt",
    "updatedBy",
    "maxSequence",
    "targets",
    "coverageRecords",
    "citationManifests",
  ];
  for (const key of Object.keys(document)) {
    if (!requiredDocumentKeys.includes(key)) {
      return invalid("sync document v2", `unknown field '${key}'.`);
    }
  }
  for (const key of requiredDocumentKeys) {
    if (!(key in document)) {
      return invalid("sync document v2", `missing field '${key}'.`);
    }
  }
  if (document.format !== "citation-tracker-sync") {
    return invalid("sync document v2.format", "unsupported format.");
  }
  if (document.schemaVersion !== SYNC_DOCUMENT_V2_SCHEMA_VERSION) {
    return invalid("sync document v2.schemaVersion", "unsupported version.");
  }

  const rawTargets = objectValue(document.targets, "sync document v2.targets");
  if (Object.keys(rawTargets).length > MAX_SYNC_TARGETS) {
    return invalid("sync document v2.targets", "contains too many targets.");
  }
  const targets: Record<string, SyncTargetRecordV2> = {};
  let greatestSequence = 0;
  for (const [rawPath, rawTarget] of Object.entries(rawTargets)) {
    const path = normalizeZoteroObjectPath(rawPath);
    const target = validateTarget(
      rawTarget,
      path,
      `sync document v2.targets.${rawPath}`,
    );
    greatestSequence = Math.max(greatestSequence, target.stamp.sequence);
    assignCanonicalRecord(targets, path, target, "sync document v2.targets");
  }

  const rawCoverageRecords = objectValue(
    document.coverageRecords,
    "sync document v2.coverageRecords",
  );
  if (Object.keys(rawCoverageRecords).length > MAX_SYNC_PAPERS) {
    return invalid(
      "sync document v2.coverageRecords",
      "contains too many papers.",
    );
  }
  const coverageRecords: Record<string, SyncCoverageRecordV2> = {};
  for (const [rawPath, rawRecord] of Object.entries(rawCoverageRecords)) {
    const path = normalizeZoteroObjectPath(rawPath, "paper");
    const record = validateCoverageRecord(
      rawRecord,
      path,
      `sync document v2.coverageRecords.${rawPath}`,
    );
    greatestSequence = Math.max(greatestSequence, record.stamp.sequence);
    assignCanonicalRecord(
      coverageRecords,
      path,
      record,
      "sync document v2.coverageRecords",
    );
  }

  const rawManifests = objectValue(
    document.citationManifests,
    "sync document v2.citationManifests",
  );
  if (Object.keys(rawManifests).length > MAX_SYNC_PAPERS) {
    return invalid(
      "sync document v2.citationManifests",
      "contains too many papers.",
    );
  }
  const citationManifests: Record<string, SyncCitationManifestV2> = {};
  for (const [rawPath, rawManifest] of Object.entries(rawManifests)) {
    const path = normalizeZoteroObjectPath(rawPath, "paper");
    assignCanonicalRecord(
      citationManifests,
      path,
      validateManifest(
        rawManifest,
        `sync document v2.citationManifests.${rawPath}`,
      ),
      "sync document v2.citationManifests",
    );
  }

  const maxSequence = nonNegativeInteger(
    document.maxSequence,
    "sync document v2.maxSequence",
  );
  if (maxSequence < greatestSequence) {
    return invalid(
      "sync document v2.maxSequence",
      "is smaller than a target mutation sequence.",
    );
  }
  return {
    format: "citation-tracker-sync",
    schemaVersion: SYNC_DOCUMENT_V2_SCHEMA_VERSION,
    documentId: uuidValue(document.documentId, "sync document v2.documentId"),
    updatedAt: canonicalTimestamp(
      document.updatedAt,
      "sync document v2.updatedAt",
    ),
    updatedBy: uuidValue(document.updatedBy, "sync document v2.updatedBy"),
    maxSequence,
    targets,
    coverageRecords,
    citationManifests,
  };
}

/** Normalize the one deployed historical v2 shape at an input boundary. */
export function decodeSyncDocumentV2(value: unknown): {
  document: CitationTrackerSyncDocumentV2;
  encoding: SyncDocumentV2Encoding;
} {
  const document = objectValue(value, "sync document v2");
  const hasCoverageRecords = Object.prototype.hasOwnProperty.call(
    document,
    "coverageRecords",
  );
  return {
    document: validateSyncDocumentV2(
      hasCoverageRecords ? document : { ...document, coverageRecords: {} },
    ),
    encoding: hasCoverageRecords ? "canonical-v2" : "v2-pre-coverage-records",
  };
}

export function validateSyncCitationChunkV2(
  value: unknown,
): SyncCitationChunkV2 {
  const chunk = objectValue(value, "citation chunk v2");
  exactKeys(
    chunk,
    ["format", "schemaVersion", "documentId", "paperPath", "works"],
    "citation chunk v2",
  );
  if (chunk.format !== SYNC_CITATION_CHUNK_FORMAT) {
    return invalid("citation chunk v2.format", "unsupported format.");
  }
  if (chunk.schemaVersion !== SYNC_DOCUMENT_V2_SCHEMA_VERSION) {
    return invalid("citation chunk v2.schemaVersion", "unsupported version.");
  }
  if (typeof chunk.paperPath !== "string") {
    return invalid("citation chunk v2.paperPath", "expected a string.");
  }
  const paperPath = normalizeZoteroObjectPath(chunk.paperPath, "paper");
  const rawWorks = objectValue(chunk.works, "citation chunk v2.works");
  const entries = Object.entries(rawWorks);
  if (!entries.length || entries.length > MAX_SYNC_V2_WORKS_PER_CHUNK) {
    return invalid(
      "citation chunk v2.works",
      `expected 1 to ${MAX_SYNC_V2_WORKS_PER_CHUNK} works.`,
    );
  }
  const works: Record<string, SyncCitingWorkRecordV2> = {};
  for (const [rawWorkId, rawWork] of entries) {
    const workId = normalizeSyncOpenAlexWorkId(rawWorkId);
    const work = validateWork(rawWork, `citation chunk v2.works.${rawWorkId}`);
    assignCanonicalRecord(works, workId, work, "citation chunk v2.works");
  }
  return {
    format: SYNC_CITATION_CHUNK_FORMAT,
    schemaVersion: SYNC_DOCUMENT_V2_SCHEMA_VERSION,
    documentId: uuidValue(chunk.documentId, "citation chunk v2.documentId"),
    paperPath,
    works,
  };
}

export function serializeSyncDocumentV2(value: unknown): string {
  const content = `${JSON.stringify(
    sortedJson(validateSyncDocumentV2(value)),
    null,
    2,
  )}\n`;
  if (utf8ByteLength(content) > MAX_SYNC_DOCUMENT_BYTES) {
    return invalid("sync document v2", "exceeds the document byte limit.");
  }
  return content;
}

export function serializeSyncCitationChunkV2(value: unknown): string {
  return validateAndSerializeSyncCitationChunkV2(value).content;
}

export function validateAndSerializeSyncCitationChunkV2(value: unknown): {
  value: SyncCitationChunkV2;
  content: string;
} {
  const validated = validateSyncCitationChunkV2(value);
  const content = `${JSON.stringify(sortedJson(validated), null, 2)}\n`;
  if (utf8ByteLength(content) > MAX_SYNC_V2_CHUNK_BYTES) {
    return invalid("citation chunk v2", "exceeds the chunk byte limit.");
  }
  return { value: validated, content };
}
