import {
  parseSyncDeviceSnapshotV2,
  serializeSyncDeviceSnapshotV2,
  type CitationTrackerDeviceSnapshotV2,
} from "./syncDeviceSnapshotV2";
import {
  serializeSyncCitationChunkV2,
  validateSyncCitationChunkV2,
  type SyncCitationChunkV2,
} from "./syncDocumentV2";
import { sha256Hex } from "./syncHash";
import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import {
  HOSTED_CHUNK_READ_BATCH_SIZE,
  SupabaseChunkReadIncompleteError,
} from "./supabaseChunkReadV2";
import type {
  SupabaseSyncCitationChunkV2,
  SupabaseSyncSnapshotV2,
} from "./supabaseSyncTypes";
import {
  assertBoundedText,
  assertUuid,
  invalidConfiguration,
  invalidResponse,
  parseCitationChunkV2Row,
  parseSnapshotV2Row,
  unwrapRpcRow,
} from "./supabaseSyncRows";

export class SupabaseStateClient {
  constructor(private readonly transport: SupabaseSyncTransport) {}

  async listCitationChunksV2(
    accessToken: string,
    documentId: string,
    hashes: readonly string[],
  ): Promise<SupabaseSyncCitationChunkV2[]> {
    assertUuid(documentId, "document ID");
    if (
      hashes.length > HOSTED_CHUNK_READ_BATCH_SIZE ||
      hashes.some((hash) => !/^[0-9a-f]{64}$/.test(hash)) ||
      new Set(hashes).size !== hashes.length
    ) {
      throw invalidConfiguration("The citation chunk hash batch is invalid.");
    }
    if (!hashes.length) return [];
    const remaining = new Set(hashes);
    const select = [
      "user_id",
      "document_id",
      "chunk_hash",
      "paper_path",
      "work_count",
      "payload_text",
      "payload",
      "uploaded_by_device_id",
      "created_at",
    ].join(",");
    const payload = await this.transport.requestJson(
      "GET",
      `/rest/v1/citation_tracker_citation_chunks?select=${select}&document_id=eq.${encodeURIComponent(documentId)}&chunk_hash=in.(${hashes.join(",")})&order=chunk_hash.asc&limit=${hashes.length}`,
      undefined,
      true,
      accessToken,
    );
    if (!Array.isArray(payload) || payload.length > hashes.length)
      throw invalidResponse();
    if (payload.length < hashes.length)
      throw new SupabaseChunkReadIncompleteError();
    return payload.map((value) => {
      const row = parseCitationChunkV2Row(value);
      if (row.documentId !== documentId || !remaining.delete(row.chunkHash))
        throw invalidResponse();
      return row;
    });
  }

  async putCitationChunkV2(
    accessToken: string,
    deviceId: string,
    chunk: SyncCitationChunkV2,
  ): Promise<SupabaseSyncCitationChunkV2> {
    assertUuid(deviceId, "device ID");
    const validated = validateSyncCitationChunkV2(chunk);
    const payloadText = serializeSyncCitationChunkV2(validated);
    const chunkHash = sha256Hex(payloadText);
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_put_citation_chunk",
      {
        p_device_id: deviceId,
        p_document_id: validated.documentId,
        p_paper_path: validated.paperPath,
        p_work_count: Object.keys(validated.works).length,
        p_payload_text: payloadText,
        p_chunk_hash: chunkHash,
      },
      true,
      accessToken,
    );
    return parseCitationChunkV2Row(unwrapRpcRow(payload));
  }

  async listSnapshotsV2(
    accessToken: string,
  ): Promise<SupabaseSyncSnapshotV2[]> {
    const select = [
      "user_id",
      "device_id",
      "document_id",
      "generation",
      "revision",
      "schema_version",
      "app_version",
      "payload_text",
      "payload",
      "payload_hash",
      "written_at",
      "updated_at",
    ].join(",");
    const payload = await this.transport.requestJson(
      "GET",
      `/rest/v1/citation_tracker_snapshots?select=${select}&order=updated_at.asc,device_id.asc`,
      undefined,
      true,
      accessToken,
    );
    if (!Array.isArray(payload)) throw invalidResponse();
    return payload.map(parseSnapshotV2Row);
  }

  async putSnapshotV2(
    accessToken: string,
    snapshot: CitationTrackerDeviceSnapshotV2,
    expectedRevision: number | null,
    appVersion: string,
  ): Promise<SupabaseSyncSnapshotV2> {
    const payloadText = serializeSyncDeviceSnapshotV2(snapshot);
    const validated = parseSyncDeviceSnapshotV2(payloadText);
    if (
      expectedRevision !== null &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    ) {
      throw invalidConfiguration("The expected snapshot revision is invalid.");
    }
    assertBoundedText(appVersion, "application version", 64);
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_put_snapshot",
      {
        p_device_id: validated.deviceId,
        p_expected_revision: expectedRevision,
        p_document_id: validated.document.documentId,
        p_generation: validated.generation,
        p_app_version: appVersion.trim(),
        p_written_at: validated.writtenAt,
        p_payload_text: payloadText,
        p_payload_hash: sha256Hex(payloadText),
      },
      true,
      accessToken,
    );
    return parseSnapshotV2Row(unwrapRpcRow(payload));
  }
}
