import {
  decodeSyncDocumentV2,
  MAX_SYNC_V2_WORKS_PER_CHUNK,
  serializeSyncCitationChunkV2,
  type CitationTrackerSyncDocumentV2,
  type SyncCitationChunkReferenceV2,
  type SyncCitationChunkV2,
  type SyncCitingWorkRecordV2,
  validateAndSerializeSyncCitationChunkV2,
  validateSyncDocumentV2,
} from "./syncDocumentV2";
import { sha256Hex } from "./syncHash";
import { sortedJson } from "./syncPrimitives";

export const SYNC_CANONICAL_BUNDLE_V2_FORMAT =
  "citation-tracker-canonical-bundle" as const;
export const DEFAULT_SYNC_V2_CHUNK_WORK_LIMIT = 1_000;

export interface SyncMaterializedCitationV2 {
  seedOpenAlexId: string;
  initializedAt: string;
  lastCheckedAt: string;
  totalCount: number;
  works: Record<string, SyncCitingWorkRecordV2>;
}

export interface CitationTrackerSyncBundleV2 {
  format: typeof SYNC_CANONICAL_BUNDLE_V2_FORMAT;
  schemaVersion: 2;
  document: CitationTrackerSyncDocumentV2;
  chunks: Record<string, SyncCitationChunkV2>;
}

export class SyncBundleV2ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncBundleV2ValidationError";
  }
}

function invalid(message: string): never {
  throw new SyncBundleV2ValidationError(message);
}

function validatedChunkLimit(value: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_SYNC_V2_WORKS_PER_CHUNK
  ) {
    return invalid("The v2 citation chunk work limit is invalid.");
  }
  return value;
}

export function chunkSyncCitationsV2(
  documentId: string,
  citations: Record<string, SyncMaterializedCitationV2>,
  chunkWorkLimit = DEFAULT_SYNC_V2_CHUNK_WORK_LIMIT,
): {
  citationManifests: CitationTrackerSyncDocumentV2["citationManifests"];
  chunks: Record<string, SyncCitationChunkV2>;
} {
  const limit = validatedChunkLimit(chunkWorkLimit);
  const citationManifests: CitationTrackerSyncDocumentV2["citationManifests"] =
    {};
  const chunks: Record<string, SyncCitationChunkV2> = {};

  for (const paperPath of Object.keys(citations).sort()) {
    const citation = citations[paperPath];
    const workEntries = Object.entries(citation.works).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    const references: SyncCitationChunkReferenceV2[] = [];
    for (let offset = 0; offset < workEntries.length; offset += limit) {
      const entries = workEntries.slice(offset, offset + limit);
      const validated = validateAndSerializeSyncCitationChunkV2({
        format: "citation-tracker-citation-chunk",
        schemaVersion: 2,
        documentId,
        paperPath,
        works: Object.fromEntries(entries),
      });
      const chunk = validated.value;
      const canonical = validated.content;
      const hash = sha256Hex(canonical);
      const existing = chunks[hash];
      if (existing && serializeSyncCitationChunkV2(existing) !== canonical) {
        return invalid("A v2 citation chunk hash collision was detected.");
      }
      chunks[hash] = chunk;
      references.push({ hash, workCount: entries.length });
    }
    citationManifests[paperPath] = {
      seedOpenAlexId: citation.seedOpenAlexId,
      initializedAt: citation.initializedAt,
      lastCheckedAt: citation.lastCheckedAt,
      totalCount: citation.totalCount,
      knownWorkCount: workEntries.length,
      chunks: references,
    };
  }
  return { citationManifests, chunks };
}

export function validateSyncBundleV2(
  value: unknown,
): CitationTrackerSyncBundleV2 {
  return validateBundle(value, false);
}

// Only JSON.parse-owned input may be consumed. Public object validation must
// keep caller-owned snapshots unchanged, including when validation fails.
function validateBundle(
  value: unknown,
  consumeParsedChunks: boolean,
): CitationTrackerSyncBundleV2 {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid("The v2 canonical bundle must be an object.");
  }
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw).sort();
  if (
    keys.join("\u0000") !==
    ["chunks", "document", "format", "schemaVersion"].sort().join("\u0000")
  ) {
    return invalid("The v2 canonical bundle has missing or unknown fields.");
  }
  if (
    raw.format !== SYNC_CANONICAL_BUNDLE_V2_FORMAT ||
    raw.schemaVersion !== 2
  ) {
    return invalid("The v2 canonical bundle format is unsupported.");
  }
  if (
    !raw.chunks ||
    typeof raw.chunks !== "object" ||
    Array.isArray(raw.chunks)
  ) {
    return invalid("The v2 canonical chunk store must be an object.");
  }

  const document = validateSyncDocumentV2(raw.document);
  const rawChunks = raw.chunks as Record<string, unknown>;
  const chunks: Record<string, SyncCitationChunkV2> = consumeParsedChunks
    ? (rawChunks as Record<string, SyncCitationChunkV2>)
    : {};
  // Do not use Object.entries here: its array would retain every original
  // chunk until validation finishes, even after replacing an owned chunk.
  for (const expectedHash of Object.keys(rawChunks)) {
    if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
      return invalid(
        "A v2 citation chunk key is not a lowercase SHA-256 value.",
      );
    }
    const validated = validateAndSerializeSyncCitationChunkV2(
      rawChunks[expectedHash],
    );
    const chunk = validated.value;
    if (sha256Hex(validated.content) !== expectedHash) {
      return invalid("A v2 citation chunk failed its integrity check.");
    }
    chunks[expectedHash] = chunk;
  }

  const referenced = new Set<string>();
  let greatestSequence = 0;
  for (const target of Object.values(document.targets)) {
    greatestSequence = Math.max(greatestSequence, target.stamp.sequence);
  }
  for (const coverage of Object.values(document.coverageRecords)) {
    greatestSequence = Math.max(greatestSequence, coverage.stamp.sequence);
  }
  for (const [paperPath, manifest] of Object.entries(
    document.citationManifests,
  )) {
    const workIds = new Set<string>();
    for (const reference of manifest.chunks) {
      const chunk = chunks[reference.hash];
      if (!chunk)
        return invalid(
          `Citation manifest '${paperPath}' references a missing chunk.`,
        );
      if (
        chunk.documentId !== document.documentId ||
        chunk.paperPath !== paperPath
      ) {
        return invalid(
          `Citation chunk '${reference.hash}' belongs to another paper or lineage.`,
        );
      }
      const entries = Object.entries(chunk.works);
      if (entries.length !== reference.workCount) {
        return invalid(
          `Citation chunk '${reference.hash}' has the wrong work count.`,
        );
      }
      for (const [workId, work] of entries) {
        if (workIds.has(workId)) {
          return invalid(
            `Citation manifest '${paperPath}' repeats work '${workId}'.`,
          );
        }
        workIds.add(workId);
        greatestSequence = Math.max(greatestSequence, work.read.stamp.sequence);
      }
      referenced.add(reference.hash);
    }
  }
  if (referenced.size !== Object.keys(chunks).length) {
    return invalid("The v2 canonical bundle contains unreferenced chunks.");
  }
  if (document.maxSequence < greatestSequence) {
    return invalid("The v2 document logical clock is behind its chunk store.");
  }
  return {
    format: SYNC_CANONICAL_BUNDLE_V2_FORMAT,
    schemaVersion: 2,
    document,
    chunks,
  };
}

export function materializeSyncCitationsV2(
  value: unknown,
): Record<string, SyncMaterializedCitationV2> {
  const bundle = validateSyncBundleV2(value);
  return Object.fromEntries(
    Object.entries(bundle.document.citationManifests).map(
      ([paperPath, manifest]) => [
        paperPath,
        {
          seedOpenAlexId: manifest.seedOpenAlexId,
          initializedAt: manifest.initializedAt,
          lastCheckedAt: manifest.lastCheckedAt,
          totalCount: manifest.totalCount,
          works: Object.assign(
            {},
            ...manifest.chunks.map(
              (reference) => bundle.chunks[reference.hash].works,
            ),
          ) as Record<string, SyncCitingWorkRecordV2>,
        },
      ],
    ),
  );
}

export function serializeSyncBundleV2(value: unknown): string {
  return `${JSON.stringify(sortedJson(validateSyncBundleV2(value)), null, 2)}\n`;
}

export function parseSyncBundleV2(
  content: string,
): CitationTrackerSyncBundleV2 {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return validateSyncBundleV2(parsed);
    }
    const raw = parsed as Record<string, unknown>;
    const decoded = decodeSyncDocumentV2(raw.document);
    return validateBundle({ ...raw, document: decoded.document }, true);
  } catch (error) {
    if (error instanceof SyncBundleV2ValidationError) throw error;
    return invalid("The v2 canonical bundle contains invalid JSON.");
  }
}
