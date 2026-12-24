import { assert } from "chai";
import {
  SyncDiagnosticTrace,
  syncDocumentScale,
  type SyncDiagnosticFields,
} from "../src/modules/syncDiagnostics";

describe("sync diagnostics", function () {
  it("preserves synchronous values, thrown identities and execution count", function () {
    const events: SyncDiagnosticFields[] = [];
    let now = 0;
    let calls = 0;
    const trace = new SyncDiagnosticTrace(
      (event) => events.push(event),
      () => now,
    );
    const result = {};
    assert.strictEqual(
      trace.measureSync("plan", () => {
        calls++;
        now = 7;
        return result;
      }),
      result,
    );
    const failure = new Error("original");
    let caught: unknown;
    try {
      trace.measureSync("plan", () => {
        calls++;
        throw failure;
      });
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, failure);
    assert.equal(calls, 2);
    assert.equal(events[1].durationMs, 7);
    assert.isTrue(events[1].succeeded);
    assert.isFalse(events[3].succeeded);
    assert.doesNotThrow(() =>
      trace.sample("scale", () => {
        throw failure;
      }),
    );
  });

  it("counts stored relationships, including history, without emitting identifiers", function () {
    const scale = syncDocumentScale({
      citationManifests: {
        privatePaperA: {
          knownWorkCount: 3,
          totalCount: 99,
          chunks: [{ hash: "privateHash" }],
        },
        privatePaperB: {
          knownWorkCount: 2,
          totalCount: 2,
          chunks: [{ hash: "privateHash2" }],
        },
      },
      targets: {
        privatePaperA: { monitored: true },
        privatePaperB: { monitored: false },
      },
    } as unknown as Parameters<typeof syncDocumentScale>[0]);
    assert.deepEqual(scale, {
      citationPaperCount: 2,
      citationRecordCount: 5,
      chunkReferenceCount: 2,
      targetRecordCount: 2,
    });
    assert.notInclude(JSON.stringify(scale), "private");
  });

  it("correlates attempts without resetting elapsed time and records failures", async function () {
    const events: SyncDiagnosticFields[] = [];
    let now = 10;
    const trace = new SyncDiagnosticTrace(
      (event) => events.push(event),
      () => now,
    );
    trace.attempt = 1;
    now = 30;
    trace.event("retry-local-change");
    trace.attempt = 2;
    const failure = new Error("network");
    let caught: unknown;
    try {
      await trace.measure("read", async () => {
        now = 55;
        throw failure;
      });
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, failure);
    assert.equal(events[0].elapsedMs, 20);
    assert.equal(events[2].elapsedMs, 45);
    assert.equal(events[2].durationMs, 25);
    assert.isFalse(events[2].succeeded);
    assert.equal(events[0].run, events[2].run);
    assert.equal(events[2].attempt, 2);
    assert.notEqual(trace.run, new SyncDiagnosticTrace().run);
  });

  it("does not change operation results when logging fails", async function () {
    const trace = new SyncDiagnosticTrace(() => {
      throw new Error("sink");
    });
    assert.equal(await trace.measure("read", async () => 42), 42);
  });
});
