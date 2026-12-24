import { assert } from "chai";
import {
  automaticSyncIntervalUsesRealtime,
  getAutomaticSyncIntervalMs,
} from "../src/modules/syncAutomatic";

describe("automatic hosted sync", function () {
  it("converts supported minute choices to milliseconds", function () {
    assert.equal(getAutomaticSyncIntervalMs(1), 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(5), 5 * 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(10), 10 * 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(15), 15 * 60 * 1000);
  });

  it("falls back to 15 minutes for an unsupported preference", function () {
    assert.equal(getAutomaticSyncIntervalMs(0), 15 * 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(17), 15 * 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(30), 15 * 60 * 1000);
    assert.equal(getAutomaticSyncIntervalMs(60), 15 * 60 * 1000);
  });

  it("recognizes real-time as a distinct automatic-sync selection", function () {
    assert.isTrue(automaticSyncIntervalUsesRealtime(0));
    assert.isFalse(automaticSyncIntervalUsesRealtime(1));
    assert.isFalse(automaticSyncIntervalUsesRealtime(15));
  });
});
