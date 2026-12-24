import { assert } from "chai";
import {
  SyncMergeWorkerClient,
  type SyncMergeWorkerHost,
} from "../src/modules/syncMergeWorkerClient";
import type {
  HostedMergeInputV2,
  HostedMergeResultV2,
} from "../src/modules/syncHostedMergeV2";

function harness() {
  const timers = new Map<number, () => void>();
  const workers: FakeWorker[] = [];
  let id = 0;
  class FakeWorker {
    onmessage?: (event: any) => void;
    onerror?: (event: any) => void;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    postMessage() {}
    terminate() {
      this.terminated = true;
    }
    succeed() {
      this.onmessage?.({
        data: { id: 1, ok: true, operation: "mergeHosted", result: {} },
      });
    }
  }
  const host = {
    ChromeWorker: FakeWorker,
    setTimeout(callback: () => void) {
      timers.set(++id, callback);
      return id;
    },
    clearTimeout(key: number) {
      timers.delete(key);
    },
  } as unknown as SyncMergeWorkerHost;
  return { host, timers, workers };
}
const input = {} as HostedMergeInputV2;

describe("dedicated sync merge worker lifecycle", function () {
  it("terminates on timeout, ignores late replies, and permits a new client", async function () {
    const h = harness();
    const client = new SyncMergeWorkerClient(h.host);
    const result = client.mergeHosted(input).catch((error: Error) => error);
    [...h.timers.values()][0]();
    assert.isTrue(h.workers[0].terminated);
    h.workers[0].succeed();
    assert.include(((await result) as Error).message, "timed out");
    assert.equal(h.timers.size, 0);
    const next = new SyncMergeWorkerClient(h.host).mergeHosted(input);
    h.workers[0].succeed();
    assert.isFalse(h.workers[1].terminated);
    h.workers[1].succeed();
    assert.deepEqual(await next, {} as HostedMergeResultV2);
    assert.isTrue(h.workers[1].terminated);
  });

  it("cancels pending computation with the caller's error and clears timers", async function () {
    const h = harness();
    const client = new SyncMergeWorkerClient(h.host);
    const cancelled = new Error("cancelled");
    const result = client.mergeHosted(input).catch((error: Error) => error);
    client.close(cancelled);
    client.close();
    assert.strictEqual(await result, cancelled);
    assert.isTrue(h.workers[0].terminated);
    assert.equal(h.timers.size, 0);
  });

  it("terminates on worker failure without retaining a queued request", async function () {
    const h = harness();
    const client = new SyncMergeWorkerClient(h.host);
    const result = client.mergeHosted(input).catch((error: Error) => error);
    h.workers[0].onerror?.({ message: "worker crashed", preventDefault() {} });
    assert.include(((await result) as Error).message, "worker crashed");
    assert.isTrue(h.workers[0].terminated);
    assert.equal(h.timers.size, 0);
  });

  it("rejects concurrent reuse without disturbing the accepted request", async function () {
    const h = harness();
    const client = new SyncMergeWorkerClient(h.host);
    const accepted = client.mergeHosted(input);
    const rejected = await client
      .mergeHosted(input)
      .catch((error: Error) => error);
    assert.instanceOf(rejected, Error);
    assert.equal(h.workers.length, 1);
    h.workers[0].succeed();
    await accepted;
  });
});
