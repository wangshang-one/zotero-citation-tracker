import { assert } from "chai";
import {
  notifyLocalSyncStateChanged,
  subscribeLocalSyncStateChanges,
} from "../src/modules/syncInvalidation";

describe("local sync invalidation", function () {
  it("notifies active listeners and stops after unsubscribe", function () {
    let calls = 0;
    const unsubscribe = subscribeLocalSyncStateChanges(() => {
      calls += 1;
    });

    notifyLocalSyncStateChanged();
    unsubscribe();
    notifyLocalSyncStateChanged();

    assert.equal(calls, 1);
  });
});
