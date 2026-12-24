import { assert } from "chai";
import {
  runExclusiveSyncOperation,
  startSyncOperationRuntime,
  stopSyncOperationRuntime,
  SyncOperationCancelledError,
} from "../src/modules/syncOperation";

describe("sync operation lifecycle", function () {
  beforeEach(function () {
    startSyncOperationRuntime();
  });

  afterEach(async function () {
    await stopSyncOperationRuntime();
    startSyncOperationRuntime();
  });

  it("invalidates and joins an operation during shutdown", async function () {
    let release!: () => void;
    let reachedWrite = false;
    const operation = runExclusiveSyncOperation(async (guard) => {
      await new Promise<void>((resolve) => (release = resolve));
      guard.throwIfCancelled();
      reachedWrite = true;
    });
    await Promise.resolve();

    const stopping = stopSyncOperationRuntime();
    release();

    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    }
    await stopping;
    assert.instanceOf(caught, SyncOperationCancelledError);
    assert.isFalse(reachedWrite);
  });

  it("supports start-stop-start without retaining cancellation", async function () {
    await stopSyncOperationRuntime();
    startSyncOperationRuntime();

    const result = await runExclusiveSyncOperation(async (guard) => {
      guard.throwIfCancelled();
      return "ok";
    });

    assert.equal(result, "ok");
  });
});
