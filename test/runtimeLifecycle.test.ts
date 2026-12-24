import { assert } from "chai";
import { RuntimeLifecycle } from "../src/modules/runtimeLifecycle";

describe("runtime lifecycle", function () {
  const createAbortController = () => new AbortController();

  it("does not construct platform abort state until startup begins", function () {
    let created = 0;
    const lifecycle = new RuntimeLifecycle(() => {
      created += 1;
      return new AbortController();
    });

    assert.equal(created, 0);
    lifecycle.beginStart();
    assert.equal(created, 1);
  });

  it("invalidates old asynchronous work and cleans up in reverse order", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    const generation = lifecycle.beginStart();
    const events: string[] = [];
    lifecycle.addCleanup(() => {
      events.push("first");
    });
    lifecycle.addCleanup(() => {
      events.push("second");
    });
    assert.isTrue(lifecycle.markRunning(generation));

    await lifecycle.stop();

    assert.deepEqual(events, ["second", "first"]);
    assert.isFalse(lifecycle.isCurrent(generation));
    assert.equal(lifecycle.phase, "stopped");
  });

  it("does not report errors from work invalidated by shutdown", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    const generation = lifecycle.beginStart();
    const errors: unknown[] = [];
    let rejectTask!: (error: Error) => void;
    lifecycle.run(
      generation,
      () => new Promise((_resolve, reject) => (rejectTask = reject)),
      (error) => errors.push(error),
    );
    await Promise.resolve();
    const stopping = lifecycle.stop();
    rejectTask(new Error("late failure"));
    await stopping;
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(errors, []);
  });

  it("continues cleanup after one subsystem fails", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    lifecycle.beginStart();
    const events: string[] = [];
    const errors: unknown[] = [];
    lifecycle.addCleanup(() => {
      events.push("last");
    });
    lifecycle.addCleanup(() => {
      throw new Error("cleanup failed");
    });
    lifecycle.addCleanup(() => {
      events.push("first");
    });

    await lifecycle.stop((error) => errors.push(error));

    assert.deepEqual(events, ["first", "last"]);
    assert.equal(errors.length, 1);
  });

  it("makes concurrent stop callers join the same cleanup", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    lifecycle.beginStart();
    let release!: () => void;
    let completed = false;
    lifecycle.addCleanup(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            completed = true;
            resolve();
          };
        }),
    );

    const first = lifecycle.stop();
    const second = lifecycle.stop();
    await Promise.resolve();
    assert.isFalse(completed);
    release();
    await Promise.all([first, second]);
    assert.isTrue(completed);
    assert.equal(lifecycle.phase, "stopped");
  });

  it("supports a complete start-stop-start lifecycle", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    const first = lifecycle.beginStart();
    assert.isTrue(lifecycle.markRunning(first));
    await lifecycle.stop();

    const second = lifecycle.beginStart();
    assert.notEqual(second, first);
    assert.isTrue(lifecycle.markRunning(second));
    assert.equal(lifecycle.phase, "running");
  });

  it("joins generation-owned background tasks during stop", async function () {
    const lifecycle = new RuntimeLifecycle(createAbortController);
    const generation = lifecycle.beginStart();
    let release!: () => void;
    let finished = false;
    lifecycle.run(
      generation,
      async () => {
        await new Promise<void>((resolve) => (release = resolve));
        finished = true;
      },
      () => undefined,
    );
    await Promise.resolve();

    const stopping = lifecycle.stop();
    await Promise.resolve();
    assert.isFalse(finished);
    release();
    await stopping;

    assert.isTrue(finished);
    assert.equal(lifecycle.phase, "stopped");
  });
});
