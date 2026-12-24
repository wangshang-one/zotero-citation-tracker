import { assert } from "chai";
import {
  DeferredStateTask,
  type DeferredStateTaskHost,
} from "../src/modules/deferredStateTask";
import { CitationUiConsumer } from "../src/modules/citationUiConsumer";

function harness() {
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let sequence = 0;
  const host: DeferredStateTaskHost = {
    setTimeout(callback, delay) {
      timers.set(++sequence, { callback, delay });
      return sequence as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout(timer) {
      timers.delete(timer as unknown as number);
    },
    report() {
      throw new Error("diagnostic failure");
    },
  };
  return {
    host,
    timers,
    async fire() {
      const [id, timer] = timers.entries().next().value!;
      timers.delete(id);
      timer.callback();
      await settle();
    },
  };
}
async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

describe("deferred projection recovery", function () {
  it("explicit view retry bypasses backoff and restores exhausted delivery", async function () {
    const h = harness();
    let fail = true;
    let delivered = 0;
    const consumer = new CitationUiConsumer(() => {
      if (fail) throw new Error("render");
      delivered++;
    }, h.host);
    consumer.notify({ kind: "monitoring" });
    await settle();
    consumer.retry();
    assert.equal([...h.timers.values()][0].delay, 0);
    await h.fire();
    for (let i = 0; i < 3; i++) await h.fire();
    assert.equal(h.timers.size, 0);
    fail = false;
    consumer.retry();
    await h.fire();
    assert.equal(delivered, 1);
    assert.isFalse(consumer.health.pending);
    consumer.close();
  });

  it("keeps retry deadlines and bounds failures despite continuous invalidation", async function () {
    const h = harness();
    let calls = 0;
    const task = new DeferredStateTask(() => {
      calls++;
      throw new Error("transient");
    }, h.host);
    task.request();
    await h.fire();
    for (const delay of [1000, 5000, 30000]) {
      for (let i = 0; i < 10; i++) task.request();
      assert.equal([...h.timers.values()][0].delay, delay);
      await h.fire();
    }
    assert.equal(calls, 4);
    assert.equal(h.timers.size, 0);
    task.request();
    assert.equal(h.timers.size, 0);
    task.retry();
    assert.equal(h.timers.size, 1);
    task.close();
  });

  it("an older completion cannot acknowledge a newer request", async function () {
    const h = harness();
    let finish!: () => void;
    let calls = 0;
    const task = new DeferredStateTask(() => {
      calls++;
      return calls === 1
        ? new Promise<void>((r) => {
            finish = r;
          })
        : undefined;
    }, h.host);
    task.request();
    await h.fire();
    task.request();
    finish();
    await settle();
    assert.isTrue(task.health.pending);
    await h.fire();
    assert.equal(calls, 2);
    assert.isFalse(task.health.pending);
    task.close();
  });

  it("closing while work runs prevents late rescheduling", async function () {
    const h = harness();
    let finish!: () => void;
    const task = new DeferredStateTask(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
      h.host,
    );
    task.request();
    await h.fire();
    task.request();
    task.close();
    finish();
    await settle();
    assert.equal(h.timers.size, 0);
  });

  it("retries only the failed UI consumer and retains new targets", async function () {
    const h = harness();
    let fail = true;
    const received: string[] = [];
    let other = 0;
    const consumer = new CitationUiConsumer((change) => {
      if (fail) throw new Error("render");
      received.push(...(change.targets || []).map((t) => t.key));
    }, h.host);
    const healthy = new CitationUiConsumer(() => {
      other++;
    }, h.host);
    const a = {
      kind: "monitoring" as const,
      targets: [{ libraryID: 1, key: "A" }],
    };
    consumer.notify(a);
    healthy.notify(a);
    await settle();
    consumer.notify({ ...a, targets: [{ libraryID: 1, key: "B" }] });
    fail = false;
    await h.fire();
    assert.sameMembers(received, ["A", "B"]);
    assert.equal(other, 1);
    consumer.close();
    healthy.close();
  });

  it("does not discard an event replaced during an asynchronous render", async function () {
    const h = harness();
    let finish!: () => void;
    const received: string[] = [];
    const consumer = new CitationUiConsumer((change) => {
      if (change.kind === "monitoring")
        return new Promise<void>((r) => {
          finish = r;
        });
      received.push(...(change.targets || []).map((t) => t.key));
    }, h.host);
    consumer.notify({ kind: "monitoring" });
    consumer.notify({
      kind: "citations",
      targets: [{ libraryID: 1, key: "A" }],
    });
    consumer.notify({
      kind: "citations",
      targets: [{ libraryID: 1, key: "B" }],
    });
    finish();
    await settle();
    await h.fire();
    assert.sameMembers(received, ["A", "B"]);
    consumer.close();
  });
});
