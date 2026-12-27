import { assert } from "chai";
import {
  realtimeReconnectDelayMs,
  shouldRetryRealtimeConnection,
} from "../src/modules/realtimeChannel";
import { SupabaseSyncError } from "../src/modules/supabaseSyncClient";

describe("Realtime reconnect policy", function () {
  it("uses bounded reconnect backoff", function () {
    assert.equal(realtimeReconnectDelayMs(0), 5_000);
    assert.equal(realtimeReconnectDelayMs(1), 15_000);
    assert.equal(realtimeReconnectDelayMs(2), 60_000);
    assert.equal(realtimeReconnectDelayMs(20), 300_000);
  });

  it("retries transient failures but waits for action on credentials", function () {
    assert.isTrue(
      shouldRetryRealtimeConnection(
        new SupabaseSyncError("network", "offline"),
      ),
    );
    assert.isTrue(
      shouldRetryRealtimeConnection(new SupabaseSyncError("server", "503")),
    );
    assert.isFalse(
      shouldRetryRealtimeConnection(
        new SupabaseSyncError("authentication", "expired"),
      ),
    );
    assert.isFalse(
      shouldRetryRealtimeConnection(
        new SupabaseSyncError("configuration", "missing"),
      ),
    );
  });
});
