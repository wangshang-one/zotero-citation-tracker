import { assert } from "chai";
import { pluginInstance } from "./pluginInstance";
import {
  automaticCheckCompletionKind,
  automaticCheckFailureBlocksPass,
  isAutomaticCheckDue,
  selectAutomaticCheckTargetIds,
} from "../src/modules/automaticCheck";

describe("startup", function () {
  it("should have plugin instance defined", function () {
    assert.isNotEmpty(pluginInstance());
  });

  it("is due when no previous check exists", function () {
    assert.isTrue(
      isAutomaticCheckDue(
        undefined,
        Date.parse("2026-08-15T12:00:00.000Z"),
        24 * 60 * 60 * 1000,
      ),
    );
  });

  it("is not due before the interval elapses", function () {
    assert.isFalse(
      isAutomaticCheckDue(
        "2026-08-15T00:00:00.000Z",
        Date.parse("2026-08-15T12:00:00.000Z"),
        24 * 60 * 60 * 1000,
      ),
    );
  });

  it("is due once the interval elapses", function () {
    assert.isTrue(
      isAutomaticCheckDue(
        "2026-08-14T12:00:00.000Z",
        Date.parse("2026-08-15T12:00:00.000Z"),
        24 * 60 * 60 * 1000,
      ),
    );
  });

  it("limits a new-monitor check to the explicitly requested papers", function () {
    assert.deepEqual(
      selectAutomaticCheckTargetIds(
        ["1:ABCD2345", "1:EFGH6789", "1:JKLM2345"],
        false,
        ["1:ABCD2345"],
        ["1:EFGH6789", "1:EFGH6789", "1:MISSING2"],
      ),
      ["1:EFGH6789"],
    );
  });

  it("keeps normal full passes and recovery-only passes distinct", function () {
    const available = ["1:ABCD2345", "1:EFGH6789"];
    assert.deepEqual(
      selectAutomaticCheckTargetIds(available, true, ["1:EFGH6789"]),
      available,
    );
    assert.deepEqual(
      selectAutomaticCheckTargetIds(available, false, ["1:EFGH6789"]),
      ["1:EFGH6789"],
    );
  });

  it("uses an actionable notification when new citations are found", function () {
    assert.equal(
      automaticCheckCompletionKind({
        checked: 2,
        skippedWithoutDoi: 0,
        newCitations: 1,
        baselinesCreated: 0,
        failures: 0,
      }),
      "new-citations",
    );
  });

  it("uses warning and success summaries for non-actionable completions", function () {
    const summary = {
      checked: 2,
      skippedWithoutDoi: 0,
      newCitations: 0,
      baselinesCreated: 0,
      failures: 1,
    };

    assert.equal(automaticCheckCompletionKind(summary), "summary-warning");
    assert.equal(
      automaticCheckCompletionKind({ ...summary, failures: 0 }),
      "summary-success",
    );
  });

  it("blocks a full pass only for source-wide request failures", function () {
    assert.isTrue(automaticCheckFailureBlocksPass("authentication"));
    assert.isTrue(automaticCheckFailureBlocksPass("network"));
    assert.isTrue(automaticCheckFailureBlocksPass("rate-limit"));
    assert.isTrue(automaticCheckFailureBlocksPass("server"));

    assert.isFalse(automaticCheckFailureBlocksPass("not-found"));
    assert.isFalse(automaticCheckFailureBlocksPass("response"));
    assert.isFalse(automaticCheckFailureBlocksPass("unexpected"));
  });
});
