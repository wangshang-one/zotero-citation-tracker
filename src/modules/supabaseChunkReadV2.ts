import {
  SupabaseSyncError,
  type SupabaseSyncCitationChunkV2,
  type SupabaseSyncSnapshotV2,
} from "./supabaseSyncTypes";

// Eight existing 2 MiB chunks bound each batch's canonical payload to 16 MiB.
// Fetch batches sequentially; do not accumulate parallel response bodies.
export const HOSTED_CHUNK_READ_BATCH_SIZE = 8;

export class SupabaseChunkReadIncompleteError extends SupabaseSyncError {
  constructor() {
    super(
      "response",
      "Referenced hosted citation chunks are missing or the response was truncated.",
      undefined,
      undefined,
      "list-citation-chunks",
    );
    this.name = "SupabaseChunkReadIncompleteError";
  }
}

function invalidChunks(message: string): SupabaseSyncError {
  return new SupabaseSyncError(
    "response",
    message,
    undefined,
    undefined,
    "list-citation-chunks",
  );
}

/** Only validated snapshot rows enter this boundary. Preserve every snapshot,
 * including retired-device history: device status is not a merge filter. */
export async function readReferencedCitationChunksV2(
  documentId: string,
  userId: string,
  snapshots: readonly SupabaseSyncSnapshotV2[],
  readBatch: (
    hashes: readonly string[],
  ) => Promise<SupabaseSyncCitationChunkV2[]>,
): Promise<SupabaseSyncCitationChunkV2[]> {
  const references = new Map<
    string,
    { paperPath: string; workCount: number }
  >();
  for (const snapshot of snapshots) {
    if (snapshot.documentId !== documentId || snapshot.userId !== userId) {
      throw invalidChunks(
        "The hosted snapshot identity does not match its account.",
      );
    }
    for (const [paperPath, manifest] of Object.entries(
      snapshot.payload.document.citationManifests,
    )) {
      for (const reference of manifest.chunks) {
        const previous = references.get(reference.hash);
        if (
          previous &&
          (previous.paperPath !== paperPath ||
            previous.workCount !== reference.workCount)
        ) {
          throw invalidChunks(
            "Hosted snapshots disagree on a citation chunk reference.",
          );
        }
        references.set(reference.hash, {
          paperPath,
          workCount: reference.workCount,
        });
      }
    }
  }

  const hashes = [...references.keys()].sort();
  const chunks: SupabaseSyncCitationChunkV2[] = [];
  // The empty batch retains the guarded client boundary; the client performs
  // no HTTP request for it. Local data is never used to hide a missing row.
  for (
    let offset = 0;
    offset < Math.max(1, hashes.length);
    offset += HOSTED_CHUNK_READ_BATCH_SIZE
  ) {
    const batch = hashes.slice(offset, offset + HOSTED_CHUNK_READ_BATCH_SIZE);
    const rows = await readBatch(batch);
    const remaining = new Set(batch);
    if (rows.length < batch.length)
      throw new SupabaseChunkReadIncompleteError();
    if (rows.length > batch.length)
      throw invalidChunks(
        "The hosted citation chunk response contains unexpected rows.",
      );
    for (const row of rows) {
      const reference = references.get(row.chunkHash);
      if (
        !remaining.delete(row.chunkHash) ||
        !reference ||
        row.documentId !== documentId ||
        row.userId !== userId ||
        row.paperPath !== reference.paperPath ||
        row.workCount !== reference.workCount
      ) {
        throw invalidChunks(
          "The hosted citation chunk response does not match its references.",
        );
      }
      chunks.push(row);
    }
  }
  return chunks;
}
