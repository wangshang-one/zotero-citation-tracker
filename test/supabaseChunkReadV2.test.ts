import { assert } from "chai";
import {
  readReferencedCitationChunksV2,
  HOSTED_CHUNK_READ_BATCH_SIZE,
} from "../src/modules/supabaseChunkReadV2";
import {
  parseCitationChunkV2Row,
  parseSnapshotV2Row,
} from "../src/modules/supabaseSyncRows";
import { serializeSyncCitationChunkV2 } from "../src/modules/syncDocumentV2";
import { serializeSyncDeviceSnapshotV2 } from "../src/modules/syncDeviceSnapshotV2";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
} from "../src/modules/supabaseSyncClient";
import { sha256Hex } from "../src/modules/syncHash";
import { computeHostedMergeV2 } from "../src/modules/syncHostedMergeV2";
import { assembleHostedSyncBundleV2 } from "../src/modules/syncHostedBundleV2";

const DOCUMENT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const DEVICE = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const TIME = "2026-09-14T00:00:00.000Z";
const CONFIG = {
  projectUrl: "https://fixture.supabase.co",
  publishableKey: "sb_publishable_chunk_read_fixture",
};

function chunkRow(index: number) {
  const payload = {
    format: "citation-tracker-citation-chunk" as const,
    schemaVersion: 2 as const,
    documentId: DOCUMENT,
    paperPath: `users/1/items/P${String(index).padStart(7, "0")}`,
    works: {
      W100: {
        firstSeenAt: TIME,
        read: { value: false, stamp: { sequence: 1, deviceId: DEVICE } },
      },
    },
  };
  const text = serializeSyncCitationChunkV2(payload);
  return {
    user_id: USER,
    document_id: DOCUMENT,
    chunk_hash: sha256Hex(text),
    paper_path: payload.paperPath,
    work_count: 1,
    payload_text: text,
    payload,
    uploaded_by_device_id: DEVICE,
    created_at: TIME,
  };
}

function snapshotRows(indices: number[], device = DEVICE) {
  const text = serializeSyncDeviceSnapshotV2({
    format: "citation-tracker-device-snapshot",
    schemaVersion: 2,
    deviceId: device,
    generation: 1,
    writtenAt: TIME,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT,
      updatedAt: TIME,
      updatedBy: device,
      maxSequence: 1,
      targets: {},
      coverageRecords: {},
      citationManifests: Object.fromEntries(
        indices.map((index) => {
          const row = chunkRow(index);
          return [
            row.paper_path,
            {
              seedOpenAlexId: "W1",
              initializedAt: TIME,
              lastCheckedAt: TIME,
              totalCount: 1,
              knownWorkCount: 1,
              chunks: [{ hash: row.chunk_hash, workCount: 1 }],
            },
          ];
        }),
      ),
    },
  });
  return parseSnapshotV2Row({
    user_id: USER,
    device_id: device,
    document_id: DOCUMENT,
    generation: 1,
    revision: 1,
    schema_version: 2,
    app_version: "fixture",
    payload_text: text,
    payload: JSON.parse(text),
    payload_hash: sha256Hex(text),
    written_at: TIME,
    updated_at: TIME,
  });
}

async function rejected(pending: Promise<unknown>) {
  let error: unknown;
  try {
    await pending;
  } catch (caught) {
    error = caught;
  }
  assert.instanceOf(error, SupabaseSyncError);
}

describe("referenced hosted chunk reads", function () {
  it("reads only the union of both device references and preserves the full-read merge", async function () {
    const history = Array.from({ length: 198 }, (_, i) => chunkRow(i));
    const snapshots = [
      snapshotRows([0, 1, 2, 3, 4]),
      snapshotRows([3, 4, 5, 6, 7], OTHER),
    ];
    let transferred = 0;
    let requests = 0;
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url) => {
        requests++;
        assert.equal(method, "GET");
        const params = new URL(url).searchParams;
        assert.equal(params.get("document_id"), `eq.${DOCUMENT}`);
        assert.include(params.get("select"), "payload_text,payload");
        const hashes = params.get("chunk_hash")!.slice(4, -1).split(",");
        assert.equal(Number(params.get("limit")), hashes.length);
        const selected = history.filter((row) =>
          hashes.includes(row.chunk_hash),
        );
        transferred += selected.length;
        return { status: 200, response: selected.reverse() };
      },
    });
    const selected = await readReferencedCitationChunksV2(
      DOCUMENT,
      USER,
      snapshots,
      (hashes) =>
        client.listCitationChunksV2("fixture-access", DOCUMENT, hashes),
    );
    assert.equal(requests, 1);
    assert.equal(transferred, 8);
    const full = history.map(parseCitationChunkV2Row);
    const local = assembleHostedSyncBundleV2(
      snapshots[0].payload,
      new Map(full.map((row) => [row.chunkHash, row.payload])),
    );
    const input = {
      local,
      lineage: DOCUMENT,
      snapshots: snapshots.map((row) => row.payload),
      deviceId: DEVICE,
      now: Date.parse(TIME),
    };
    assert.deepEqual(
      computeHostedMergeV2({
        ...input,
        chunks: selected.map((row) => [row.chunkHash, row.payload]),
      }),
      computeHostedMergeV2({
        ...input,
        chunks: full.map((row) => [row.chunkHash, row.payload]),
      }),
    );
  });

  it("uses bounded sequential batches and validates the final short batch", async function () {
    const indices = Array.from(
      { length: HOSTED_CHUNK_READ_BATCH_SIZE * 2 + 1 },
      (_, i) => i,
    );
    const history = indices.map(chunkRow);
    const sizes: number[] = [];
    let running = false;
    const rows = await readReferencedCitationChunksV2(
      DOCUMENT,
      USER,
      [snapshotRows(indices)],
      async (hashes) => {
        assert.isFalse(running);
        running = true;
        sizes.push(hashes.length);
        await Promise.resolve();
        running = false;
        return history
          .filter((row) => hashes.includes(row.chunk_hash))
          .map(parseCitationChunkV2Row);
      },
    );
    assert.deepEqual(sizes, [
      HOSTED_CHUNK_READ_BATCH_SIZE,
      HOSTED_CHUNK_READ_BATCH_SIZE,
      1,
    ]);
    assert.lengthOf(rows, indices.length);
  });

  it("makes no HTTP request when no snapshot references citation chunks", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => {
        throw new Error("Unexpected HTTP request");
      },
    });
    assert.isEmpty(
      await readReferencedCitationChunksV2(
        DOCUMENT,
        USER,
        [snapshotRows([])],
        (hashes) =>
          client.listCitationChunksV2("fixture-access", DOCUMENT, hashes),
      ),
    );
  });

  for (const corruption of [
    "missing",
    "duplicate",
    "unexpected",
    "hash",
    "payload",
    "document",
    "oversized",
  ] as const) {
    it(`rejects ${corruption} rows without returning a partial result`, async function () {
      const rows = [chunkRow(0), chunkRow(1)];
      const expected = rows.map((row) => row.chunk_hash);
      if (corruption === "missing") rows.pop();
      if (corruption === "duplicate") rows[1] = rows[0];
      if (corruption === "unexpected") rows[1] = chunkRow(2);
      if (corruption === "hash") rows[0].chunk_hash = "0".repeat(64);
      if (corruption === "payload")
        rows[0].payload.works.W100.read.value = true;
      if (corruption === "document") rows[0].document_id = OTHER;
      if (corruption === "oversized")
        rows[0].payload_text = " ".repeat(2 * 1024 * 1024 + 1);
      const client = new SupabaseSyncClient(CONFIG, {
        request: async () => ({ status: 200, response: rows }),
      });
      await rejected(
        client.listCitationChunksV2("fixture-access", DOCUMENT, expected),
      );
    });
  }

  for (const invalid of ["syntax", "batch-size", "duplicate"] as const) {
    it(`rejects an invalid ${invalid} request before HTTP`, async function () {
      const client = new SupabaseSyncClient(CONFIG, {
        request: async () => {
          throw new Error("Unexpected HTTP request");
        },
      });
      const hash = chunkRow(0).chunk_hash;
      const hashes =
        invalid === "syntax"
          ? ["bad),or=(user_id.neq.null)"]
          : invalid === "duplicate"
            ? [hash, hash]
            : Array.from(
                { length: HOSTED_CHUNK_READ_BATCH_SIZE + 1 },
                (_, i) => chunkRow(i).chunk_hash,
              );
      await rejected(
        client.listCitationChunksV2("fixture-access", DOCUMENT, hashes),
      );
    });
  }

  for (const mismatch of [
    "account",
    "paper",
    "count",
    "reference-collision",
  ] as const) {
    it(`rejects a ${mismatch} mismatch against snapshot references`, async function () {
      const snapshot = snapshotRows([0]);
      const row = parseCitationChunkV2Row(chunkRow(0));
      const snapshots = [snapshot];
      if (mismatch === "account") row.userId = OTHER;
      if (mismatch === "paper") row.paperPath = "users/1/items/OTHER123";
      if (mismatch === "count") row.workCount = 2;
      if (mismatch === "reference-collision") {
        const other = snapshotRows([0], OTHER);
        Object.values(
          other.payload.document.citationManifests,
        )[0].chunks[0].workCount = 2;
        snapshots.push(other);
      }
      await rejected(
        readReferencedCitationChunksV2(DOCUMENT, USER, snapshots, async () => [
          row,
        ]),
      );
    });
  }
});
