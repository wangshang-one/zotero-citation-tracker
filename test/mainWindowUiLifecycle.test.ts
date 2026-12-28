import { assert } from "chai";
import { MainWindowUiLifecycle } from "../src/modules/mainWindowUiLifecycle";

describe("main-window UI lifecycle", function () {
  const createAbortController = () => new AbortController();

  it("resolves platform abort state only when attaching a window", function () {
    let created = 0;
    const lifecycle = new MainWindowUiLifecycle<number>(
      {
        async attach() {},
        detach() {},
        reportError(error) {
          throw error;
        },
      },
      () => {
        created += 1;
        return new AbortController();
      },
    );

    assert.equal(created, 0);
    lifecycle.register(1);
    assert.equal(created, 0);
    lifecycle.start([]);
    assert.equal(created, 1);
  });

  it("queues windows before start and detaches each attached window once", async function () {
    const attached: number[] = [];
    const detached: number[] = [];
    const lifecycle = new MainWindowUiLifecycle<number>(
      {
        async attach(window) {
          attached.push(window);
        },
        detach(window) {
          detached.push(window);
        },
        reportError(error) {
          throw error;
        },
      },
      createAbortController,
    );
    lifecycle.register(1);
    lifecycle.start([2]);
    await Promise.resolve();
    await Promise.resolve();
    assert.sameMembers(attached, [1, 2]);

    await lifecycle.unregister(1);
    await lifecycle.stop();
    assert.sameMembers(detached, [1, 2]);
  });

  it("leaves the other windows clean when one of them fails to detach", async function () {
    const detached: number[] = [];
    const errors: unknown[] = [];
    const lifecycle = new MainWindowUiLifecycle<number>(
      {
        async attach() {},
        detach(window) {
          if (window === 1) throw new Error("gone");
          detached.push(window);
        },
        reportError(error) {
          errors.push(error);
        },
      },
      createAbortController,
    );
    lifecycle.start([1, 2]);
    await Promise.resolve();
    await lifecycle.stop();
    assert.deepEqual(detached, [2]);
    assert.lengthOf(errors, 1);
  });

  it("discards attachment that completes after a window unload", async function () {
    let finish!: () => void;
    let detached = 0;
    const lifecycle = new MainWindowUiLifecycle<number>(
      {
        attach: () => new Promise<void>((resolve) => (finish = resolve)),
        detach() {
          detached += 1;
        },
        reportError(error) {
          throw error;
        },
      },
      createAbortController,
    );
    lifecycle.start([1]);
    await lifecycle.unregister(1);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(detached, 1);
  });

  it("rolls back a failed attachment and permits an explicit retry", async function () {
    let attempts = 0;
    let detached = 0;
    const errors: unknown[] = [];
    let failureReported!: () => void;
    const firstFailure = new Promise<void>((resolve) => {
      failureReported = resolve;
    });
    const lifecycle = new MainWindowUiLifecycle<number>(
      {
        async attach() {
          attempts += 1;
          if (attempts === 1) throw new Error("not ready");
        },
        detach() {
          detached += 1;
        },
        reportError(error) {
          errors.push(error);
          failureReported();
        },
      },
      createAbortController,
    );

    lifecycle.start([1]);
    await firstFailure;
    await Promise.resolve();
    lifecycle.register(1);
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(attempts, 2);
    assert.equal(detached, 1);
    assert.lengthOf(errors, 1);
    await lifecycle.stop();
  });
});
