import { assert } from "chai";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
  type SupabaseHttpRequest,
} from "../src/modules/supabaseSyncClient";
import { serializeSyncDeviceSnapshotV2 } from "../src/modules/syncDeviceSnapshotV2";
import { serializeSyncCitationChunkV2 } from "../src/modules/syncDocumentV2";
import { sha256Hex } from "../src/modules/syncHash";

const CONFIG = {
  projectUrl: "https://example.supabase.co",
  publishableKey: "sb_publishable_123456789012345678901234",
};
const USER_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";
const CREATED_AT = "2026-08-30T00:00:00.000Z";

function chunk() {
  return {
    format: "citation-tracker-citation-chunk" as const,
    schemaVersion: 2 as const,
    documentId: DOCUMENT_ID,
    paperPath: "users/1/items/ABC12345",
    works: {
      W10: {
        firstSeenAt: CREATED_AT,
        read: {
          value: false,
          stamp: { sequence: 1, deviceId: DEVICE_ID },
        },
      },
    },
  };
}

function snapshot() {
  return {
    format: "citation-tracker-device-snapshot" as const,
    schemaVersion: 2 as const,
    deviceId: DEVICE_ID,
    generation: 1,
    writtenAt: CREATED_AT,
    document: {
      format: "citation-tracker-sync" as const,
      schemaVersion: 2 as const,
      documentId: DOCUMENT_ID,
      updatedAt: CREATED_AT,
      updatedBy: DEVICE_ID,
      maxSequence: 0,
      targets: {},
      coverageRecords: {},
      citationManifests: {},
    },
  };
}

function snapshotRow(payloadText: string) {
  return {
    user_id: USER_ID,
    device_id: DEVICE_ID,
    document_id: DOCUMENT_ID,
    generation: 1,
    revision: 1,
    schema_version: 2,
    app_version: "0.17.0",
    payload_text: payloadText,
    payload: JSON.parse(payloadText),
    payload_hash: sha256Hex(payloadText),
    written_at: CREATED_AT,
    updated_at: CREATED_AT,
  };
}

function historicalSnapshotText(): string {
  const value = snapshot();
  delete (value.document as Partial<typeof value.document>).coverageRecords;
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort);
    if (!input || typeof input !== "object") return input;
    return Object.fromEntries(
      Object.keys(input as Record<string, unknown>)
        .sort()
        .map((key) => [key, sort((input as Record<string, unknown>)[key])]),
    );
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

function deviceRow(deviceId = DEVICE_ID) {
  return {
    user_id: USER_ID,
    device_id: deviceId,
    display_name: "Windows test device",
    platform: "win",
    app_version: "0.16.43",
    last_seen_at: CREATED_AT,
    created_at: CREATED_AT,
    retired_at: null,
    retired_by_device_id: null,
  };
}

describe("SupabaseSyncClient v2", function () {
  it("registers a device without legacy capability fields", async function () {
    const request: SupabaseHttpRequest = async (method, url, options) => {
      assert.equal(method, "POST");
      assert.include(url, "citation_tracker_register_device");
      assert.deepEqual(JSON.parse(options.body ?? "{}"), {
        p_device_id: DEVICE_ID,
        p_display_name: "Windows test device",
        p_platform: "win",
        p_app_version: "0.16.43",
      });
      return { status: 200, response: deviceRow() };
    };
    const client = new SupabaseSyncClient(CONFIG, { request });

    const registered = await client.registerDevice("access-token", {
      deviceId: DEVICE_ID,
      displayName: " Windows test device ",
      platform: " win ",
      appVersion: " 0.16.43 ",
    });
    assert.equal(registered.deviceId, DEVICE_ID);
    assert.equal(registered.retiredAt, null);
  });

  it("lists only the device columns in the clean v2 baseline", async function () {
    const request: SupabaseHttpRequest = async (method, url) => {
      assert.equal(method, "GET");
      assert.include(url, "/rest/v1/citation_tracker_devices?");
      assert.notInclude(url, "readable_schema");
      assert.notInclude(url, "writable_schema");
      assert.notInclude(url, "capabilit");
      return { status: 200, response: [deviceRow()] };
    };
    const client = new SupabaseSyncClient(CONFIG, { request });

    const devices = await client.listDevices("access-token");
    assert.lengthOf(devices, 1);
    assert.equal(devices[0].displayName, "Windows test device");
  });

  it("separates required sync capabilities from optional storage tools", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url, options) => {
        assert.equal(method, "POST");
        assert.include(url, "citation_tracker_check_contract");
        assert.deepEqual(JSON.parse(options.body ?? "null"), {});
        return {
          status: 200,
          response: {
            contract_version: 2,
            schema_version: 2,
            schema_ready: true,
            rls_ready: true,
            guarded_writes_ready: true,
            realtime_ready: true,
            device_management_ready: true,
            storage_maintenance_ready: false,
            ready: false,
          },
        };
      },
    });

    const status = await client.checkContract("access-token");
    assert.isTrue(status.ready);
    assert.equal(status.schemaVersion, 2);
    assert.isFalse(status.storageMaintenanceReady);
    assert.isFalse(status.storageSummaryReady);
  });

  it("does not trust a server-ready flag when a core capability is missing", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({
        status: 200,
        response: {
          contract_version: 2,
          schema_version: 2,
          schema_ready: true,
          rls_ready: false,
          guarded_writes_ready: true,
          realtime_ready: true,
          device_management_ready: true,
          storage_maintenance_ready: true,
          storage_summary_ready: true,
          ready: true,
        },
      }),
    });

    const status = await client.checkContract("access-token");
    assert.isFalse(status.ready);
  });

  it("rejects an unexpected hosted contract version", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({
        status: 200,
        response: {
          contract_version: 3,
          schema_version: 3,
          schema_ready: true,
          rls_ready: true,
          guarded_writes_ready: true,
          realtime_ready: true,
          device_management_ready: true,
          storage_maintenance_ready: true,
          storage_summary_ready: true,
          ready: true,
        },
      }),
    });
    await assertSyncErrorKind(
      client.checkContract("access-token"),
      "unsupported-schema",
    );
  });

  it("renames a device through the guarded lifecycle RPC", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url, options) => {
        assert.equal(method, "POST");
        assert.include(url, "citation_tracker_rename_device");
        assert.deepEqual(JSON.parse(options.body ?? "{}"), {
          p_device_id: DEVICE_ID,
          p_display_name: "Office PC",
        });
        return {
          status: 200,
          response: { ...deviceRow(), display_name: "Office PC" },
        };
      },
    });

    const renamed = await client.renameDevice(
      "access-token",
      DEVICE_ID,
      " Office PC ",
    );
    assert.equal(renamed.displayName, "Office PC");
  });

  it("retires another device through the guarded lifecycle RPC", async function () {
    const otherDeviceId = "44444444-4444-4444-8444-444444444444";
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url, options) => {
        assert.equal(method, "POST");
        assert.include(url, "citation_tracker_retire_device");
        assert.deepEqual(JSON.parse(options.body ?? "{}"), {
          p_retiring_device_id: DEVICE_ID,
          p_device_id: otherDeviceId,
        });
        return {
          status: 200,
          response: {
            ...deviceRow(otherDeviceId),
            retired_at: CREATED_AT,
            retired_by_device_id: DEVICE_ID,
          },
        };
      },
    });

    const retired = await client.retireDevice(
      "access-token",
      DEVICE_ID,
      otherDeviceId,
    );
    assert.equal(retired.retiredAt, CREATED_AT);
    assert.equal(retired.retiredByDeviceId, DEVICE_ID);
  });

  it("runs guarded retired-snapshot and chunk maintenance", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url, options) => {
        assert.equal(method, "POST");
        assert.include(url, "citation_tracker_maintain_storage");
        assert.deepEqual(JSON.parse(options.body ?? "{}"), {
          p_device_id: DEVICE_ID,
        });
        return {
          status: 200,
          response: {
            retired_snapshots_deleted: 2,
            retired_snapshots_retained: 1,
            citation_chunks_deleted: 3,
          },
        };
      },
    });

    assert.deepEqual(await client.maintainStorage("access-token", DEVICE_ID), {
      retiredSnapshotsDeleted: 2,
      retiredSnapshotsRetained: 1,
      citationChunksDeleted: 3,
    });
  });

  it("reads the authenticated account storage summary", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url, options) => {
        assert.equal(method, "POST");
        assert.include(url, "citation_tracker_storage_summary");
        assert.deepEqual(JSON.parse(options.body ?? "null"), {
          p_device_id: DEVICE_ID,
        });
        return {
          status: 200,
          response: {
            retained_device_snapshots: 3,
            active_device_snapshots: 2,
            retired_device_snapshots: 1,
            eligible_retired_snapshots: 1,
            eligible_retired_snapshot_payload_bytes: 300,
            snapshot_payload_bytes: 1200,
            citation_chunks: 8,
            citation_chunk_payload_bytes: 3400,
            total_payload_bytes: 4600,
          },
        };
      },
    });

    assert.deepEqual(
      await client.getStorageSummary("access-token", DEVICE_ID),
      {
        retainedDeviceSnapshots: 3,
        activeDeviceSnapshots: 2,
        retiredDeviceSnapshots: 1,
        eligibleRetiredSnapshots: 1,
        eligibleRetiredSnapshotPayloadBytes: 300,
        snapshotPayloadBytes: 1200,
        citationChunks: 8,
        citationChunkPayloadBytes: 3400,
        totalPayloadBytes: 4600,
      },
    );
  });

  it("reads the account lineage from the clean v2 baseline", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (method, url) => {
        assert.equal(method, "GET");
        assert.include(url, "citation_tracker_accounts");
        return {
          status: 200,
          response: [
            {
              user_id: USER_ID,
              document_id: DOCUMENT_ID,
              created_at: CREATED_AT,
              updated_at: CREATED_AT,
            },
          ],
        };
      },
    });

    assert.equal(
      (await client.getAccountV2("access-token")).documentId,
      DOCUMENT_ID,
    );
  });

  it("uploads a canonical immutable citation chunk with its exact hash", async function () {
    const expectedText = serializeSyncCitationChunkV2(chunk());
    const expectedHash = sha256Hex(expectedText);
    const request: SupabaseHttpRequest = async (method, url, options) => {
      assert.equal(method, "POST");
      assert.include(url, "citation_tracker_put_citation_chunk");
      const body = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
      assert.equal(body.p_payload_text, expectedText);
      assert.equal(body.p_chunk_hash, expectedHash);
      return {
        status: 200,
        response: {
          user_id: USER_ID,
          document_id: DOCUMENT_ID,
          chunk_hash: expectedHash,
          paper_path: chunk().paperPath,
          work_count: 1,
          payload_text: expectedText,
          payload: JSON.parse(expectedText),
          uploaded_by_device_id: DEVICE_ID,
          created_at: CREATED_AT,
        },
      };
    };
    const client = new SupabaseSyncClient(CONFIG, { request });

    const uploaded = await client.putCitationChunkV2(
      "access-token",
      DEVICE_ID,
      chunk(),
    );
    assert.equal(uploaded.chunkHash, expectedHash);
    assert.equal(uploaded.workCount, 1);
  });

  it("uploads a canonical manifest snapshot and verifies the returned text", async function () {
    const expectedText = serializeSyncDeviceSnapshotV2(snapshot());
    const request: SupabaseHttpRequest = async (_method, url, options) => {
      assert.include(url, "citation_tracker_put_snapshot");
      const body = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
      assert.equal(body.p_payload_text, expectedText);
      assert.equal(body.p_payload_hash, sha256Hex(expectedText));
      assert.notProperty(body, "p_payload");
      assert.notProperty(body, "p_schema_version");
      return { status: 200, response: snapshotRow(expectedText) };
    };
    const client = new SupabaseSyncClient(CONFIG, { request });

    const uploaded = await client.putSnapshotV2(
      "access-token",
      snapshot(),
      null,
      "0.17.0",
    );
    assert.equal(uploaded.schemaVersion, 2);
    assert.equal(uploaded.payloadText, expectedText);
  });

  it("rejects a v2 row whose exact payload text does not match its hash", async function () {
    const expectedText = serializeSyncDeviceSnapshotV2(snapshot());
    const row = snapshotRow(expectedText);
    row.payload_hash = "0".repeat(64);
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({ status: 200, response: [row] }),
    });

    let caught: unknown;
    try {
      await client.listSnapshotsV2("access-token");
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "response");
  });

  it("reads the exact historical v2 snapshot that predates coverage records", async function () {
    const payloadText = historicalSnapshotText();
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({
        status: 200,
        response: [snapshotRow(payloadText)],
      }),
    });

    const [result] = await client.listSnapshotsV2("access-token");
    assert.equal(result.payloadEncoding, "v2-pre-coverage-records");
    assert.deepEqual(result.payload.document.coverageRecords, {});
    assert.equal(result.payloadText, payloadText);
  });

  it("rejects a historical-looking row with noncanonical payload text", async function () {
    const payloadText = historicalSnapshotText().trimEnd();
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({
        status: 200,
        response: [snapshotRow(payloadText)],
      }),
    });

    await assertSyncErrorKind(
      client.listSnapshotsV2("access-token"),
      "response",
    );
  });

  it("classifies RLS rejection as authorization action required", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({ status: 403, response: { code: "42501" } }),
    });
    await assertSyncErrorKind(
      client.listSnapshotsV2("access-token"),
      "authorization",
    );
  });

  it("classifies a missing contract RPC as incomplete configuration", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({
        status: 404,
        response: { code: "PGRST202" },
      }),
    });
    await assertSyncErrorKind(
      client.checkContract("access-token"),
      "configuration",
    );
  });

  it("asks Zotero not to repeat a request by itself, and reads an error whose text cannot be read", async function () {
    // As Zotero.HTTP fails without a connection when a JSON answer was asked for.
    const xmlhttp = {
      status: 0,
      get responseText(): string {
        throw new Error("InvalidStateError");
      },
    };
    const asked: object[] = [];
    const client = new SupabaseSyncClient(CONFIG, {
      request: async (_method, _url, options) => {
        asked.push(options);
        throw { status: 0, xmlhttp };
      },
    });
    let caught: unknown;
    try {
      await client.getStorageSummary("access-token", DEVICE_ID);
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "network");
    assert.lengthOf(asked, 1);
    assert.include(asked[0], { errorDelayMax: 0, noRetryOnThrottle: true });
  });

  it("reads PostgREST errors from Zotero's nested XMLHttpRequest", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => {
        throw {
          xmlhttp: {
            status: 404,
            responseText: JSON.stringify({ code: "PGRST202" }),
          },
        };
      },
    });

    let caught: unknown;
    try {
      await client.getStorageSummary("access-token", DEVICE_ID);
    } catch (error) {
      caught = error;
    }
    assert.instanceOf(caught, SupabaseSyncError);
    assert.equal((caught as SupabaseSyncError).kind, "configuration");
    assert.equal((caught as SupabaseSyncError).status, 404);
    assert.equal((caught as SupabaseSyncError).databaseCode, "PGRST202");
  });

  it("classifies service outages as retryable server failures", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({ status: 503, response: {} }),
    });
    await assertSyncErrorKind(client.listSnapshotsV2("access-token"), "server");
  });

  it("classifies transport failures as retryable network failures", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => {
        throw new Error("offline");
      },
    });
    await assertSyncErrorKind(
      client.listSnapshotsV2("access-token"),
      "network",
    );
  });
});

async function assertSyncErrorKind(
  promise: Promise<unknown>,
  kind: SupabaseSyncError["kind"],
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.instanceOf(caught, SupabaseSyncError);
  assert.equal((caught as SupabaseSyncError).kind, kind);
}
