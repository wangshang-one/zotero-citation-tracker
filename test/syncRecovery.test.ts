import { assert } from "chai";
import {
  SyncApplyError,
  SyncApplyLocalStateChangedError,
} from "../src/modules/syncApply";
import { SyncDocumentV2ValidationError } from "../src/modules/syncDocumentV2";
import { SyncImportV2ClockSkewError } from "../src/modules/syncImportV2";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
} from "../src/modules/supabaseSyncClient";
import {
  SupabaseHostedSyncV2InvariantError,
  SupabaseSyncLocalStateChangedError,
} from "../src/modules/supabaseSyncTransactionV2";
import {
  classifySyncFailure,
  nextAutomaticSyncWakeAt,
  parseSyncRecoveryState,
  recordSyncFailure,
  serializeSyncRecoveryState,
  syncFailureStatus,
  syncRetryBaseDelayMs,
  syncRetryDelayMs,
} from "../src/modules/syncRecovery";

const now = Date.parse("2026-08-22T00:00:00.000Z");
const deviceId = "22222222-2222-4222-8222-222222222222";

describe("hosted-sync recovery state", function () {
  // Zotero does not repeat a throttled request by itself any more.
  it("tries again by itself after the server asked it to wait", async function () {
    const client = new SupabaseSyncClient(
      {
        projectUrl: "https://project.supabase.co",
        publishableKey: "sb_publishable_123456789012345678901234",
      },
      {
        request: async () => {
          throw { status: 429, xmlhttp: { status: 429, responseText: "" } };
        },
      },
    );
    const refused = await client
      .getStorageSummary("access-token", deviceId)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    const state = recordSyncFailure(
      undefined,
      classifySyncFailure(refused),
      now,
      15,
      deviceId,
    );
    assert.equal(state.failureKind, "server");
    assert.equal(state.status, "retry-pending");
    assert.isAbove(nextAutomaticSyncWakeAt(now, state, true)!, now);
  });

  it("backs off after exhausted apply conflicts but stops on verification failures", function () {
    const conflict = recordSyncFailure(
      undefined,
      classifySyncFailure(new SyncApplyLocalStateChangedError()),
      now,
      15,
      deviceId,
    );
    assert.equal(conflict.failureKind, "conflict");
    assert.equal(conflict.status, "retry-pending");
    assert.isAbove(Date.parse(conflict.nextAttemptAt!), now);
    const failure = recordSyncFailure(
      undefined,
      classifySyncFailure(new SyncApplyError("Verification failed.")),
      now,
      15,
      deviceId,
    );
    assert.equal(failure.failureKind, "verification-failed");
    assert.equal(failure.status, "action-required");
    assert.isUndefined(failure.nextAttemptAt);
  });

  it("strictly round-trips safe local-only state", function () {
    const state = recordSyncFailure(undefined, "network", now, 15, deviceId);
    const serialized = serializeSyncRecoveryState(state);

    assert.deepEqual(parseSyncRecoveryState(serialized), state);
    assert.notInclude(serialized, "/Users/");
    assert.notInclude(serialized, "raw error");
    assert.isUndefined(parseSyncRecoveryState(""));
  });

  it("rejects unknown fields and inconsistent retry state", function () {
    assert.throws(
      () => parseSyncRecoveryState('{"version":1,"unexpected":true}'),
      "unknown field",
    );
    assert.throws(
      () =>
        parseSyncRecoveryState(
          JSON.stringify({
            version: 2,
            status: "retry-pending",
            failureKind: "network",
            firstFailedAt: "2026-08-22T00:00:00.000Z",
            lastFailedAt: "2026-08-22T00:00:00.000Z",
            attemptCount: 1,
          }),
        ),
      "requires nextAttemptAt",
    );
    assert.throws(
      () =>
        parseSyncRecoveryState(
          JSON.stringify({
            version: 1,
            status: "action-required",
            failureKind: "conflict-copy",
            firstFailedAt: "2026-08-22T00:00:00.000Z",
            lastFailedAt: "2026-08-22T00:00:00.000Z",
            attemptCount: 1,
          }),
        ),
      "unsupported version",
    );
  });

  it("classifies structured sync failures without persisting details", function () {
    assert.equal(
      classifySyncFailure(new SupabaseSyncError("configuration", "missing")),
      "configuration",
    );
    assert.equal(
      classifySyncFailure(
        new SyncImportV2ClockSkewError("updatedAt", "2099-01-01T00:00:00.000Z"),
      ),
      "future-clock",
    );
    assert.equal(
      classifySyncFailure(
        new SyncDocumentV2ValidationError(
          "sync document.schemaVersion: unsupported schema version.",
        ),
      ),
      "unsupported-schema",
    );
    assert.equal(
      classifySyncFailure(new SyncDocumentV2ValidationError("invalid")),
      "invalid-document",
    );
    assert.equal(
      classifySyncFailure(new SupabaseSyncError("network", "offline")),
      "network",
    );
    assert.equal(
      classifySyncFailure(new SupabaseSyncError("authentication", "expired")),
      "authentication",
    );
    assert.equal(
      classifySyncFailure(
        new SupabaseSyncError("unsupported-schema", "upgrade required"),
      ),
      "unsupported-schema",
    );
    assert.equal(
      classifySyncFailure(new SupabaseSyncError("response", "invalid body")),
      "hosted-response-verification",
    );
    assert.equal(
      classifySyncFailure(
        new SupabaseSyncError(
          "response",
          "invalid snapshot",
          undefined,
          undefined,
          "list-snapshots",
        ),
      ),
      "hosted-data-invalid",
    );
    assert.equal(
      classifySyncFailure(
        new SupabaseSyncError(
          "response",
          "unverified write",
          undefined,
          undefined,
          "confirm-snapshot-write",
        ),
      ),
      "hosted-write-unverified",
    );
    assert.equal(
      classifySyncFailure(new SupabaseSyncError("response", "rejected", 400)),
      "hosted-request-rejected",
    );
    assert.equal(
      classifySyncFailure(
        new SupabaseHostedSyncV2InvariantError("lineage mismatch"),
      ),
      "invalid-document",
    );
    assert.equal(
      classifySyncFailure(
        new SupabaseHostedSyncV2InvariantError(
          "chunk hash mismatch",
          "verification-failed",
        ),
      ),
      "verification-failed",
    );
    assert.equal(
      classifySyncFailure(new SupabaseSyncLocalStateChangedError()),
      "conflict",
    );
    assert.equal(syncFailureStatus("authentication"), "action-required");
    assert.equal(syncFailureStatus("unsupported-schema"), "action-required");
    assert.equal(syncFailureStatus("configuration"), "action-required");
    assert.equal(syncFailureStatus("conflict"), "retry-pending");
  });

  it("uses bounded backoff with deterministic zero-to-ten-percent jitter", function () {
    assert.equal(syncRetryBaseDelayMs(1, 15), 60_000);
    assert.equal(syncRetryBaseDelayMs(5, 15), 60 * 60_000);
    assert.equal(syncRetryBaseDelayMs(6, 15), 60 * 60_000);
    assert.equal(syncRetryBaseDelayMs(6, 120), 120 * 60_000);

    const base = syncRetryBaseDelayMs(3, 15);
    const first = syncRetryDelayMs("network", 3, 15, deviceId);
    const second = syncRetryDelayMs("network", 3, 15, deviceId);
    assert.equal(first, second);
    assert.isAtLeast(first, base);
    assert.isAtMost(first, base * 1.1);
  });

  it("escalates the fifth repeated unknown failure and resets on a new kind", function () {
    let state = recordSyncFailure(undefined, "unknown", now, 15, deviceId);
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      state = recordSyncFailure(
        state,
        "unknown",
        now + attempt * 1000,
        15,
        deviceId,
      );
    }
    assert.equal(state.status, "action-required");
    assert.equal(state.attemptCount, 5);
    assert.isUndefined(state.nextAttemptAt);

    const changed = recordSyncFailure(
      state,
      "network",
      now + 10_000,
      15,
      deviceId,
    );
    assert.equal(changed.status, "retry-pending");
    assert.equal(changed.attemptCount, 1);
    assert.equal(changed.firstFailedAt, "2026-08-22T00:00:10.000Z");
    assert.equal(syncFailureStatus("authorization"), "action-required");
  });

  it("does not let an overdue normal pass bypass recovery", function () {
    const normalAt = now - 60_000;
    const retry = recordSyncFailure(undefined, "network", now, 15, deviceId);
    assert.equal(
      nextAutomaticSyncWakeAt(normalAt, retry, true),
      Date.parse(retry.nextAttemptAt || ""),
    );
    assert.equal(nextAutomaticSyncWakeAt(normalAt, retry, false), normalAt);

    const action = recordSyncFailure(
      undefined,
      "authorization",
      now,
      15,
      deviceId,
    );
    assert.isUndefined(nextAutomaticSyncWakeAt(normalAt, action, true));
  });
});
