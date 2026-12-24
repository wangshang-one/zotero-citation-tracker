import { assert } from "chai";
import {
  parseSyncLogicalClock,
  prepareNextSyncLogicalSequence,
  serializeObservedSyncLogicalClock,
  SyncLogicalClockError,
} from "../src/modules/syncLogicalClock";

describe("sync logical clock", function () {
  it("parses an empty state as the canonical initial clock", function () {
    assert.deepEqual(parseSyncLogicalClock(""), {
      version: 1,
      observedSequence: 0,
    });
  });

  it("never moves an observed sequence backwards", function () {
    assert.equal(
      serializeObservedSyncLogicalClock(
        3,
        '{"version":1,"observedSequence":7}',
      ),
      '{"version":1,"observedSequence":7}',
    );
  });

  it("advances beyond both local and document maxima without side effects", function () {
    const first = prepareNextSyncLogicalSequence(
      '{"version":1,"observedSequence":7}',
      12,
    );
    const second = prepareNextSyncLogicalSequence(first.content, 2);
    assert.deepEqual(first, {
      sequence: 13,
      content: '{"version":1,"observedSequence":13}',
    });
    assert.deepEqual(second, {
      sequence: 14,
      content: '{"version":1,"observedSequence":14}',
    });
  });

  it("fails closed at safe-integer exhaustion", function () {
    assert.throws(
      () =>
        prepareNextSyncLogicalSequence(
          `{"version":1,"observedSequence":${Number.MAX_SAFE_INTEGER}}`,
        ),
      SyncLogicalClockError,
    );
  });

  it("rejects malformed stored state", function () {
    assert.throws(
      () => parseSyncLogicalClock("not-json"),
      SyncLogicalClockError,
    );
  });
});
