import { assert } from "chai";
import { applyDeveloperSyncImport } from "../src/modules/syncDeveloperImport";
import { subscribeLocalSyncStateChanges } from "../src/modules/syncInvalidation";
import type { SyncApplyPlanV2 } from "../src/modules/syncApplyV2";

const plan = {} as SyncApplyPlanV2;

describe("developer snapshot import", function () {
  it("notifies synchronization only after the plan is applied", async function () {
    let applied = false;
    let invalidations = 0;
    const unsubscribe = subscribeLocalSyncStateChanges(() => {
      invalidations += 1;
    });
    try {
      await applyDeveloperSyncImport(plan, async () => {
        applied = true;
      });
    } finally {
      unsubscribe();
    }

    assert.isTrue(applied);
    assert.equal(invalidations, 1);
  });

  it("does not notify synchronization when application fails", async function () {
    let invalidations = 0;
    const unsubscribe = subscribeLocalSyncStateChanges(() => {
      invalidations += 1;
    });
    try {
      try {
        await applyDeveloperSyncImport(plan, async () => {
          throw new Error("apply failed");
        });
        assert.fail("Expected application to fail.");
      } catch (error) {
        assert.equal((error as Error).message, "apply failed");
      }
    } finally {
      unsubscribe();
    }

    assert.equal(invalidations, 0);
  });
});
