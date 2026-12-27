import { assert } from "chai";
import {
  automaticCheckFailureStatus,
  automaticCheckRetryDelayMs,
  automaticCheckTargetId,
  dueAutomaticCheckTargetIds,
  emptyAutomaticCheckRecoveryState,
  nextAutomaticCheckRetryAt,
  nextAutomaticCheckWakeAt,
  parseAutomaticCheckRecoveryState,
  recordAutomaticCheckFailure,
  removeAutomaticCheckTarget,
  retainAutomaticCheckTargets,
  serializeAutomaticCheckRecoveryState,
} from "../src/modules/automaticCheckRecovery";
import {
  recordAutomaticCheckPause,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../src/modules/automaticCheck";
import { recordServiceFailure } from "../src/modules/automaticCheckPause";
import { setPref } from "../src/utils/prefs";
import { day } from "./trackerStore/records";
import {
  cleanupRuntime,
  fakeLibrary,
  itemPath,
  recordHistory,
  startEmptyStore,
} from "./trackerStore/fixtures";

const firstTargetId = "1:ABCD1234";
const secondTargetId = "456:EFGH5678";
const now = Date.parse("2026-08-22T00:00:00.000Z");

describe("automatic citation-check recovery", function () {
  it("classifies transient and actionable request failures", function () {
    assert.equal(automaticCheckFailureStatus("network"), "retry-pending");
    assert.equal(automaticCheckFailureStatus("rate-limit"), "retry-pending");
    assert.equal(automaticCheckFailureStatus("server"), "retry-pending");
    assert.equal(
      automaticCheckFailureStatus("authentication"),
      "action-required",
    );
    assert.equal(automaticCheckFailureStatus("response"), "action-required");
    assert.equal(automaticCheckFailureStatus("not-found"), "action-required");
  });

  it("uses bounded persistent backoff and honors Retry-After", function () {
    assert.equal(automaticCheckRetryDelayMs("network", 1), 5 * 60 * 1000);
    assert.equal(automaticCheckRetryDelayMs("network", 6), 6 * 60 * 60 * 1000);
    assert.equal(automaticCheckRetryDelayMs("network", 99), 6 * 60 * 60 * 1000);
    assert.equal(automaticCheckRetryDelayMs("rate-limit", 1, 42_000), 42_000);
    assert.isUndefined(automaticCheckRetryDelayMs("authentication", 1));
  });

  it("persists only safe structured target state", function () {
    const failed = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "network",
      now,
    );
    const serialized = serializeAutomaticCheckRecoveryState(failed);
    const parsed = parseAutomaticCheckRecoveryState(serialized);

    assert.deepEqual(parsed, failed);
    assert.notInclude(serialized, "/Users/");
    assert.notInclude(serialized, "api_key");
    assert.equal(parsed.pending[firstTargetId].attemptCount, 1);
  });

  it("increments attempts without losing the first failure time", function () {
    const first = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "server",
      now,
    );
    const second = recordAutomaticCheckFailure(
      first,
      firstTargetId,
      "server",
      now + 10_000,
    );

    assert.equal(second.pending[firstTargetId].attemptCount, 2);
    assert.equal(
      second.pending[firstTargetId].firstFailedAt,
      "2026-08-22T00:00:00.000Z",
    );
    assert.equal(
      second.pending[firstTargetId].nextAttemptAt,
      "2026-08-22T00:15:10.000Z",
    );
  });

  it("keeps only monitored targets and clears successful targets", function () {
    let state = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "network",
      now,
    );
    state = recordAutomaticCheckFailure(state, secondTargetId, "server", now);
    state = retainAutomaticCheckTargets(state, new Set([secondTargetId]));
    assert.deepEqual(Object.keys(state.pending), [secondTargetId]);
    assert.isEmpty(removeAutomaticCheckTarget(state, secondTargetId).pending);
  });

  it("returns due targets and the earliest future retry", function () {
    let state = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "network",
      now,
    );
    state = recordAutomaticCheckFailure(
      state,
      secondTargetId,
      "rate-limit",
      now,
      60_000,
    );

    assert.equal(nextAutomaticCheckRetryAt(state), "2026-08-22T00:01:00.000Z");
    assert.deepEqual(dueAutomaticCheckTargetIds(state, now + 90_000), [
      secondTargetId,
    ]);
  });

  it("does not bypass persistent recovery backoff with an overdue pass", function () {
    const overdueNormalCheckAt = now - 60_000;
    const retryState = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "network",
      now,
    );

    assert.equal(
      nextAutomaticCheckWakeAt(overdueNormalCheckAt, retryState, true),
      now + 5 * 60 * 1000,
    );
    assert.equal(
      nextAutomaticCheckWakeAt(overdueNormalCheckAt, retryState, false),
      overdueNormalCheckAt,
    );

    const actionState = recordAutomaticCheckFailure(
      emptyAutomaticCheckRecoveryState(),
      firstTargetId,
      "authentication",
      now,
    );
    assert.isUndefined(
      nextAutomaticCheckWakeAt(overdueNormalCheckAt, actionState, true),
    );
  });

  it("creates canonical local-only target identifiers", function () {
    assert.equal(automaticCheckTargetId(1, "ABCD1234"), firstTargetId);
    assert.throws(() => automaticCheckTargetId(0, "ABCD1234"), "canonical");
    assert.throws(() => automaticCheckTargetId(1, "abcd1234"), "canonical");
  });

  it("rejects malformed and noncanonical state", function () {
    assert.throws(
      () => parseAutomaticCheckRecoveryState("not json"),
      "not valid JSON",
    );
    assert.throws(
      () =>
        parseAutomaticCheckRecoveryState(
          JSON.stringify({
            version: 1,
            pending: {
              "1:abcd1234": {
                targetId: "1:abcd1234",
                status: "retry-pending",
                failureKind: "network",
                firstFailedAt: "2026-08-22T00:00:00.000Z",
                lastFailedAt: "2026-08-22T00:00:00.000Z",
                attemptCount: 1,
                nextAttemptAt: "2026-08-22T00:05:00.000Z",
              },
            },
          }),
        ),
      "must be canonical",
    );
  });

  describe("start of the automatic checks with an overdue check", function () {
    let library: ReturnType<typeof fakeLibrary>;
    let originalTimeout: typeof setTimeout;
    let delays: number[];

    beforeEach(async function () {
      originalTimeout = setTimeout;
      library = fakeLibrary();
      // Two monitored papers whose last check is two days old.
      const runtime = await startEmptyStore();
      const at = new Date(Date.now() - 48 * 3600e3).toISOString();
      await runtime.write({
        papers: library.items.map((item) => ({
          path: itemPath(item),
          monitored: true,
        })),
      });
      for (const [index, item] of library.items.entries())
        await recordHistory(runtime, item, {
          ...{ seed: `W900${index + 1}`, read: ["W1"], start: day(1), at },
        });
      setPref("checkMode", "automatic");
      delays = [];
      globalThis.setTimeout = ((_callback: () => void, delay = 0) => {
        delays.push(delay);
        return originalTimeout(() => undefined, 0);
      }) as unknown as typeof setTimeout;
    });

    afterEach(async function () {
      globalThis.setTimeout = originalTimeout;
      await stopAutomaticCitationChecks();
      await cleanupRuntime();
      library.restore();
    });

    /** Starts with a failure of the first paper; `hold` is what a check adds to it
     * when it holds for OpenAlex as a whole. */
    async function start(
      kind?: "unexpected" | "authentication" | "network",
      hold = () => {},
    ): Promise<void> {
      await stopAutomaticCitationChecks();
      const [{ libraryID, key }] = library.items;
      setPref(
        "autoCheckRecoveryState",
        kind
          ? serializeAutomaticCheckRecoveryState(
              recordAutomaticCheckFailure(
                emptyAutomaticCheckRecoveryState(),
                automaticCheckTargetId(libraryID, key),
                kind,
                Date.now(),
              ),
            )
          : "",
      );
      hold();
      delays = [];
      startAutomaticCitationChecks();
    }

    it("goes on when a failure is only that of a paper", async function () {
      await start();
      const ordinary = delays;
      assert.lengthOf(ordinary, 1);
      await start("unexpected");
      assert.deepEqual(delays, ordinary);
    });

    it("waits while OpenAlex refuses the key or cannot be reached", async function () {
      await start("authentication", () =>
        recordAutomaticCheckPause({ kind: "authentication" }),
      );
      assert.isEmpty(delays);
      setPref("autoCheckPause", "");
      await start("network", recordServiceFailure);
      assert.lengthOf(delays, 1);
      assert.isAbove(delays[0], 4 * 60_000);
    });
  });
});
