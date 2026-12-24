import { assert } from "chai";
import {
  realtimeReconnectDelayMs,
  shouldRetryRealtimeConnection,
  shouldTriggerRealtimeCatchUp,
} from "../src/modules/syncRealtime";
import { SupabaseSyncError } from "../src/modules/supabaseSyncClient";

const localDeviceId = "11111111-1111-4111-8111-111111111111";
const remoteDeviceId = "22222222-2222-4222-8222-222222222222";

describe("hosted realtime invalidation", function () {
  it("ignores changes written by the current device", function () {
    assert.isFalse(
      shouldTriggerRealtimeCatchUp(
        { new: { device_id: localDeviceId.toUpperCase() } },
        localDeviceId,
      ),
    );
  });

  it("requests catch-up for another device", function () {
    assert.isTrue(
      shouldTriggerRealtimeCatchUp(
        { new: { device_id: remoteDeviceId } },
        localDeviceId,
      ),
    );
  });

  it("fails safe when an event does not expose a device ID", function () {
    assert.isTrue(shouldTriggerRealtimeCatchUp({ new: {} }, localDeviceId));
  });

  it("fails safe when an event exposes a malformed device ID", function () {
    assert.isTrue(
      shouldTriggerRealtimeCatchUp(
        { new: { device_id: "00000000-0000-0000-0000-000000000000" } },
        localDeviceId,
      ),
    );
  });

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
