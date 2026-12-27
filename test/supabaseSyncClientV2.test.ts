import { assert } from "chai";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
} from "../src/modules/supabaseSyncClient";

const CONFIG = {
  projectUrl: "https://example.supabase.co",
  publishableKey: "sb_publishable_123456789012345678901234",
};

describe("Supabase synchronization transport", function () {
  it("classifies RLS rejection as authorization action required", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => ({ status: 403, response: { code: "42501" } }),
    });
    await assertSyncErrorKind(
      client.refreshSession("test-token"),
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
      client.refreshSession("test-token"),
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
      await client.refreshSession("test-token");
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
      await client.refreshSession("test-token");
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
    await assertSyncErrorKind(client.refreshSession("test-token"), "server");
  });

  it("classifies transport failures as retryable network failures", async function () {
    const client = new SupabaseSyncClient(CONFIG, {
      request: async () => {
        throw new Error("offline");
      },
    });
    await assertSyncErrorKind(client.refreshSession("test-token"), "network");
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
