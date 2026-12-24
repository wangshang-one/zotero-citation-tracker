import { sha256Hex } from "./syncHash";
import { canonicalUtcTimestamp } from "./syncPrimitives";

export const LOCAL_STATE_STORAGE_VERSION = 1 as const;
export const LOCAL_STATE_MANIFEST_FORMAT =
  "citation-tracker-local-state-manifest" as const;
export const LOCAL_STATE_POINTER_FORMAT =
  "citation-tracker-local-state-pointer" as const;

export const LOCAL_STATE_COMPONENT_FILES = {
  monitoredPapers: "monitored-papers.json",
  monitoredCollections: "monitored-collections.json",
  citationState: "citation-state.json",
  citationCoverageState: "citation-coverage-state.json",
  syncCanonicalState: "sync-canonical-state.json",
  syncDocumentId: "sync-document-id.txt",
  syncLogicalClockState: "sync-logical-clock-state.json",
} as const;

export type LocalStateComponentKey = keyof typeof LOCAL_STATE_COMPONENT_FILES;
export type LocalStatePayload = Record<LocalStateComponentKey, string>;

export const LOCAL_STATE_COMPONENT_KEYS = Object.freeze(
  Object.keys(LOCAL_STATE_COMPONENT_FILES) as LocalStateComponentKey[],
);

export interface LocalStateComponentDescriptor {
  file: string;
  bytes: number;
  sha256: string;
}

export interface LocalStateManifest {
  format: typeof LOCAL_STATE_MANIFEST_FORMAT;
  storageVersion: typeof LOCAL_STATE_STORAGE_VERSION;
  generationId: string;
  revision: number;
  committedAt: string;
  parentGenerationId: string | null;
  migrationSourceHash: string | null;
  components: Record<LocalStateComponentKey, LocalStateComponentDescriptor>;
  checksum: string;
}

export interface LocalStatePointer {
  format: typeof LOCAL_STATE_POINTER_FORMAT;
  storageVersion: typeof LOCAL_STATE_STORAGE_VERSION;
  currentGenerationId: string;
  previousGenerationId: string | null;
  currentRevision: number;
  checksum: string;
}

export type LocalStateFileValidationCode = "invalid" | "unsupported-version";

export class LocalStateFileValidationError extends Error {
  constructor(
    message: string,
    readonly code: LocalStateFileValidationCode = "invalid",
  ) {
    super(message);
    this.name = "LocalStateFileValidationError";
  }
}

function invalid(
  path: string,
  detail: string,
  code: LocalStateFileValidationCode = "invalid",
): never {
  throw new LocalStateFileValidationError(`${path}: ${detail}`, code);
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "expected an object.");
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  path: string,
): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.join("\u0000") !== expected.join("\u0000")) {
    return invalid(path, "has missing or unknown fields.");
  }
}

function requireSupportedHeader(
  value: Record<string, unknown>,
  path: string,
  format: string,
): void {
  if (
    ("format" in value && value.format !== format) ||
    ("storageVersion" in value &&
      value.storageVersion !== LOCAL_STATE_STORAGE_VERSION)
  ) {
    invalid(path, "uses an unsupported format.", "unsupported-version");
  }
}

function positiveInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    return invalid(path, "expected a positive safe integer.");
  }
  return value as number;
}

function nonNegativeInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    return invalid(path, "expected a non-negative safe integer.");
  }
  return value as number;
}

function canonicalTimestamp(value: unknown, path: string): string {
  return (
    canonicalUtcTimestamp(value) ??
    invalid(path, "expected a canonical UTC timestamp.")
  );
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

function generationId(value: unknown, path: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return invalid(path, "expected a canonical lowercase UUID.");
  }
  return value;
}

function nullableGenerationId(value: unknown, path: string): string | null {
  return value === null ? null : generationId(value, path);
}

function hash(value: unknown, path: string): string {
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) {
    return invalid(path, "expected a lowercase SHA-256 value.");
  }
  return value;
}

function nullableHash(value: unknown, path: string): string | null {
  return value === null ? null : hash(value, path);
}

function parseJson(content: string, path: string): Record<string, unknown> {
  try {
    return objectValue(JSON.parse(content), path);
  } catch (error) {
    if (error instanceof LocalStateFileValidationError) throw error;
    return invalid(path, "contains invalid JSON.");
  }
}

const componentKeys = LOCAL_STATE_COMPONENT_KEYS;

function validateComponents(value: unknown): LocalStateManifest["components"] {
  const raw = objectValue(value, "local state manifest.components");
  exactKeys(raw, componentKeys, "local state manifest.components");
  return Object.fromEntries(
    componentKeys.map((key) => {
      const path = `local state manifest.components.${key}`;
      const descriptor = objectValue(raw[key], path);
      exactKeys(descriptor, ["file", "bytes", "sha256"], path);
      if (descriptor.file !== LOCAL_STATE_COMPONENT_FILES[key]) {
        return invalid(
          `${path}.file`,
          `expected '${LOCAL_STATE_COMPONENT_FILES[key]}'.`,
        );
      }
      return [
        key,
        {
          file: LOCAL_STATE_COMPONENT_FILES[key],
          bytes: nonNegativeInteger(descriptor.bytes, `${path}.bytes`),
          sha256: hash(descriptor.sha256, `${path}.sha256`),
        },
      ];
    }),
  ) as LocalStateManifest["components"];
}

function unsignedManifest(
  value: unknown,
): Omit<LocalStateManifest, "checksum"> {
  const raw = objectValue(value, "local state manifest");
  requireSupportedHeader(
    raw,
    "local state manifest",
    LOCAL_STATE_MANIFEST_FORMAT,
  );
  exactKeys(
    raw,
    [
      "format",
      "storageVersion",
      "generationId",
      "revision",
      "committedAt",
      "parentGenerationId",
      "migrationSourceHash",
      "components",
    ],
    "local state manifest",
  );
  const revision = positiveInteger(
    raw.revision,
    "local state manifest.revision",
  );
  const parentGenerationId = nullableGenerationId(
    raw.parentGenerationId,
    "local state manifest.parentGenerationId",
  );
  if ((revision === 1) !== (parentGenerationId === null)) {
    return invalid(
      "local state manifest.parentGenerationId",
      "must be null only for revision 1.",
    );
  }
  const id = generationId(
    raw.generationId,
    "local state manifest.generationId",
  );
  if (id === parentGenerationId) {
    return invalid(
      "local state manifest.parentGenerationId",
      "must differ from the current generation.",
    );
  }
  return {
    format: LOCAL_STATE_MANIFEST_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    generationId: id,
    revision,
    committedAt: canonicalTimestamp(
      raw.committedAt,
      "local state manifest.committedAt",
    ),
    parentGenerationId,
    migrationSourceHash: nullableHash(
      raw.migrationSourceHash,
      "local state manifest.migrationSourceHash",
    ),
    components: validateComponents(raw.components),
  };
}

export function serializeLocalStateManifest(
  value: Omit<LocalStateManifest, "checksum">,
): string {
  const unsigned = unsignedManifest(value);
  const checksum = sha256Hex(JSON.stringify(unsigned));
  return `${JSON.stringify({ ...unsigned, checksum })}\n`;
}

export function parseLocalStateManifest(content: string): LocalStateManifest {
  const raw = parseJson(content, "local state manifest");
  requireSupportedHeader(
    raw,
    "local state manifest",
    LOCAL_STATE_MANIFEST_FORMAT,
  );
  exactKeys(
    raw,
    [
      "format",
      "storageVersion",
      "generationId",
      "revision",
      "committedAt",
      "parentGenerationId",
      "migrationSourceHash",
      "components",
      "checksum",
    ],
    "local state manifest",
  );
  const { checksum: rawChecksum, ...rawUnsigned } = raw;
  const unsigned = unsignedManifest(rawUnsigned);
  const checksum = hash(rawChecksum, "local state manifest.checksum");
  if (sha256Hex(JSON.stringify(unsigned)) !== checksum) {
    return invalid("local state manifest.checksum", "does not match.");
  }
  return { ...unsigned, checksum };
}

function unsignedPointer(value: unknown): Omit<LocalStatePointer, "checksum"> {
  const raw = objectValue(value, "local state pointer");
  requireSupportedHeader(
    raw,
    "local state pointer",
    LOCAL_STATE_POINTER_FORMAT,
  );
  exactKeys(
    raw,
    [
      "format",
      "storageVersion",
      "currentGenerationId",
      "previousGenerationId",
      "currentRevision",
    ],
    "local state pointer",
  );
  const currentRevision = positiveInteger(
    raw.currentRevision,
    "local state pointer.currentRevision",
  );
  const currentGenerationId = generationId(
    raw.currentGenerationId,
    "local state pointer.currentGenerationId",
  );
  const previousGenerationId = nullableGenerationId(
    raw.previousGenerationId,
    "local state pointer.previousGenerationId",
  );
  if ((currentRevision === 1) !== (previousGenerationId === null)) {
    return invalid(
      "local state pointer.previousGenerationId",
      "must be null only for revision 1.",
    );
  }
  if (currentGenerationId === previousGenerationId) {
    return invalid(
      "local state pointer.previousGenerationId",
      "must differ from the current generation.",
    );
  }
  return {
    format: LOCAL_STATE_POINTER_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    currentGenerationId,
    previousGenerationId,
    currentRevision,
  };
}

export function serializeLocalStatePointer(
  value: Omit<LocalStatePointer, "checksum">,
): string {
  const unsigned = unsignedPointer(value);
  const checksum = sha256Hex(JSON.stringify(unsigned));
  return `${JSON.stringify({ ...unsigned, checksum })}\n`;
}

export function parseLocalStatePointer(content: string): LocalStatePointer {
  const raw = parseJson(content, "local state pointer");
  requireSupportedHeader(
    raw,
    "local state pointer",
    LOCAL_STATE_POINTER_FORMAT,
  );
  exactKeys(
    raw,
    [
      "format",
      "storageVersion",
      "currentGenerationId",
      "previousGenerationId",
      "currentRevision",
      "checksum",
    ],
    "local state pointer",
  );
  const { checksum: rawChecksum, ...rawUnsigned } = raw;
  const unsigned = unsignedPointer(rawUnsigned);
  const checksum = hash(rawChecksum, "local state pointer.checksum");
  if (sha256Hex(JSON.stringify(unsigned)) !== checksum) {
    return invalid("local state pointer.checksum", "does not match.");
  }
  return { ...unsigned, checksum };
}

export function isCanonicalLocalStateGenerationId(value: string): boolean {
  return UUID_PATTERN.test(value);
}
