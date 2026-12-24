import { assert } from "chai";
import { startLocalStateWithRetry } from "../src/modules/localStateStartup";

describe("local state startup retry", function () {
  it("does not prompt or retry when shutdown invalidates a failed attempt", async function () {
    let active = true;
    let prompts = 0;
    const cancelled = new Error("runtime stopped");
    let caught: unknown;
    try {
      await startLocalStateWithRetry(
        async () => {
          active = false;
          throw new Error("storage failed");
        },
        () => {
          prompts += 1;
          return "retry";
        },
        () => {
          if (!active) throw cancelled;
        },
      );
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, cancelled);
    assert.equal(prompts, 0);
  });

  it("rechecks cancellation after a retry decision before acquiring again", async function () {
    let active = true;
    let attempts = 0;
    const cancelled = new Error("runtime stopped");
    let caught: unknown;
    try {
      await startLocalStateWithRetry(
        async () => {
          attempts += 1;
          throw new Error("storage failed");
        },
        () => {
          active = false;
          return "retry";
        },
        () => {
          if (!active) throw cancelled;
        },
      );
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, cancelled);
    assert.equal(attempts, 1);
  });

  it("returns after the required service starts", async function () {
    let attempts = 0;
    await startLocalStateWithRetry(
      async () => {
        attempts += 1;
      },
      () => "cancel",
    );
    assert.equal(attempts, 1);
  });

  it("retries only after an explicit retry decision", async function () {
    const failure = new Error("disk unavailable");
    let attempts = 0;
    const presented: unknown[] = [];
    await startLocalStateWithRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw failure;
      },
      (error) => {
        presented.push(error);
        return "retry";
      },
    );
    assert.equal(attempts, 2);
    assert.deepEqual(presented, [failure]);
  });

  it("preserves the startup failure when retry is declined", async function () {
    const failure = new Error("unsupported local state version");
    let caught: unknown;
    try {
      await startLocalStateWithRetry(
        async () => {
          throw failure;
        },
        () => "cancel",
      );
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, failure);
  });

  it("passes explicit previous-generation recovery only to the next attempt", async function () {
    const attempts: boolean[] = [];
    await startLocalStateWithRetry(
      async (allowPreviousRecovery) => {
        attempts.push(allowPreviousRecovery);
        if (attempts.length === 1) throw new Error("recovery required");
      },
      () => "restore-previous",
    );
    assert.deepEqual(attempts, [false, true]);
  });
});
