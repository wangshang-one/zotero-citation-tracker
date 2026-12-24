import { assert } from "chai";
import { OpenAlexAdmission } from "../src/modules/openAlexAdmission";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { RelationshipReadQueue } from "../src/modules/relationshipQueue";
import { RelationshipFactCache } from "../src/modules/relationshipCache";
import { RelationshipService } from "../src/modules/relationshipService";
import {
  ReferenceReadSession,
  type ReferenceTarget,
} from "../src/modules/referenceReadSession";
import {
  parseRelationshipWork,
  type RelationshipQuery,
} from "../src/modules/relationshipData";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const target = (id = "W1", revision = "1"): ReferenceTarget => ({
  key: "local:1:A",
  identityRevision: revision,
  identity: { kind: "id", value: id },
});
const snapshot = (id: string, revision: number, references = false) =>
  Object.freeze({
    value: parseRelationshipWork(
      { id, referenced_works: ["W2"] },
      references ? "references" : "metadata",
    ),
    revision,
    retrievedAt: revision,
  });
async function rejects(promise: Promise<unknown>) {
  const result = await Promise.allSettled([promise]);
  assert.equal(result[0].status, "rejected");
}

describe("Relationship service and reference sessions", function () {
  it("reclaims inactive results before pausing an active target and keeps their reading state", async function () {
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => ({
        id: query.kind === "work" ? query.target.value : "W1",
        title: "x".repeat(1500),
        referenced_works: [],
      })),
      3000,
    );
    const a = new ReferenceReadSession(service, target());
    await a.load();
    a.setView({ search: "remember" });
    a.suspend();
    const b = new ReferenceReadSession(service, target("W9"));
    await b.load();
    assert.equal(b.state.phase, "ready");
    assert.isUndefined(a.state.source);
    assert.isTrue(a.state.evicted);
    assert.equal(a.state.view.search, "remember");
    b.suspend();
    await a.load();
    assert.equal(a.state.phase, "ready");
    assert.isFalse(a.state.evicted);
    await service.dispose();
  });

  it("commits a refreshed ID set before metadata loading without mixing old and new membership", async function () {
    let refresh = false;
    const waiting = deferred<unknown>(),
      started = deferred<void>();
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work") {
          if (refresh) {
            started.resolve();
            return waiting.promise;
          }
          return { id: "W1", referenced_works: ["W2"] };
        }
        if (refresh) throw new Error("Metadata unavailable");
        return { results: [{ id: "W2" }] };
      }),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    const old = session.state.source;
    refresh = true;
    const pending = session.refresh();
    await started.promise;
    assert.strictEqual(session.state.source, old);
    assert.equal(session.state.phase, "refreshing");
    waiting.resolve({ id: "W1", referenced_works: ["W3"] });
    await pending;
    assert.deepEqual(session.state.source?.value.references, {
      status: "complete",
      ids: ["W3"],
    });
    assert.deepEqual(session.state.pendingIds, ["W3"]);
    assert.lengthOf(session.state.works, 0);
    assert.equal(session.state.phase, "error");
    await service.dispose();
  });

  it("isolates callback-triggered cancellation from the next read generation", async function () {
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => ({
        id: "W1",
        referenced_works: [],
      })),
    );
    let cancelOnce = true;
    const session = new ReferenceReadSession(service, target(), (state) => {
      if (state.phase === "loading" && cancelOnce) {
        cancelOnce = false;
        session.cancel();
      }
    });
    await session.load();
    assert.equal(session.state.phase, "paused");
    await session.resume();
    assert.equal(session.state.phase, "ready");
    await service.dispose();
  });

  it("admits FIFO batches and removes cancelled queued work before HTTP", async function () {
    const queue = new RelationshipReadQueue(),
      first = deferred<void>();
    const order: string[] = [],
      cancelled = new AbortController();
    const a = queue.run(async () => {
      order.push("A1");
      await first.promise;
    });
    const b = queue.run(async () => {
      order.push("B1");
    });
    const c = queue.run(async () => {
      order.push("cancelled");
    }, cancelled.signal);
    const rejected = rejects(c);
    cancelled.abort();
    assert.deepEqual(order, ["A1"]);
    first.resolve();
    await a;
    const a2 = queue.run(async () => {
      order.push("A2");
    });
    await Promise.all([b, rejected, a2]);
    assert.deepEqual(order, ["A1", "B1", "A2"]);
    await queue.dispose();
  });

  it("holds the active slot until an aborted underlying request really finishes", async function () {
    const queue = new RelationshipReadQueue(),
      finish = deferred<void>(),
      controller = new AbortController();
    let secondStarted = false;
    const a = rejects(queue.run(async () => finish.promise, controller.signal));
    const b = queue.run(async () => {
      secondStarted = true;
    });
    controller.abort();
    await a;
    assert.isFalse(secondStarted);
    finish.resolve();
    await b;
    await queue.dispose();
  });

  it("bounds waiting requests and joins disposal without admitting another job", async function () {
    const queue = new RelationshipReadQueue(1),
      finish = deferred<void>();
    const active = rejects(queue.run(async () => finish.promise));
    const pending = rejects(
      queue.run(async () => assert.fail("Must not be admitted")),
    );
    await rejects(queue.run(async () => undefined));
    const stopping = queue.dispose();
    await Promise.all([active, pending]);
    finish.resolve();
    await stopping;
    await rejects(queue.run(async () => undefined));
  });

  it("keeps richer reference facts separate from newer metadata and evicts only cache ownership", function () {
    const cache = new RelationshipFactCache(2);
    const old = snapshot("W1", 1, true);
    cache.put(old, "references");
    cache.put(snapshot("W1", 2), "metadata");
    assert.strictEqual(cache.get("W1", "references"), old);
    assert.equal(cache.get("W1", "metadata")?.revision, 2);
    cache.put(snapshot("W3", 3), "metadata");
    assert.isUndefined(cache.get("W1", "references"));
    assert.equal(old.value.references.status, "complete");
    cache.clear();
    assert.isUndefined(cache.get("W3", "metadata"));
  });

  it("cannot use metadata-only facts to satisfy a reference request", function () {
    const cache = new RelationshipFactCache();
    cache.put(snapshot("W1", 1), "metadata");
    cache.put(snapshot("W1", 2), "references");
    assert.isUndefined(cache.get("W1", "references"));
    const tiny = new RelationshipFactCache(5, 1);
    tiny.put(snapshot("W1", 1), "metadata");
    assert.isUndefined(tiny.get("W1", "metadata"));
  });

  it("shares completed facts but explicit refresh gets a new immutable revision", async function () {
    let calls = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => {
        calls++;
        return { id: "W1", referenced_works: [] };
      }),
    );
    const a = await service.getWork(target().identity, "references");
    assert.strictEqual(await service.getWork(target().identity, "metadata"), a);
    const b = await service.getWork(
      target().identity,
      "references",
      undefined,
      true,
    );
    assert.isAbove(b.revision, a.revision);
    assert.equal(calls, 2);
    await service.dispose();
    await rejects(service.getWork(target().identity, "metadata"));
  });

  it("progressively hydrates ordinary bibliographies without fetching neighbors' references", async function () {
    const requests: RelationshipQuery[] = [],
      ids = Array.from({ length: 201 }, (_, i) => `W${i + 2}`);
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        requests.push(query);
        return query.kind === "work"
          ? { id: "W1", referenced_works: ids }
          : {
              results:
                query.kind === "batch" ? query.ids.map((id) => ({ id })) : [],
            };
      }),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    assert.equal(session.state.phase, "ready");
    assert.lengthOf(session.state.works, 201);
    assert.lengthOf(requests, 4);
    assert.isTrue(
      requests.slice(1).every((query) => query.profile === "metadata"),
    );
    await service.dispose();
    assert.equal(session.state.phase, "disposed");
  });

  it("pauses at a batch budget and resumes only remaining IDs", async function () {
    const ids = Array.from({ length: 101 }, (_, i) => `W${i + 2}`),
      batches: string[][] = [];
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work") return { id: "W1", referenced_works: ids };
        if (query.kind === "batch") {
          batches.push([...query.ids]);
          return { results: query.ids.map((id) => ({ id })) };
        }
        throw new Error("Unexpected page");
      }),
    );
    const session = new ReferenceReadSession(service, target(), undefined, 1);
    await session.load();
    assert.equal(session.state.phase, "paused");
    assert.lengthOf(session.state.works, 100);
    await session.load();
    assert.lengthOf(batches, 1);
    await session.resume();
    assert.equal(session.state.phase, "ready");
    assert.deepEqual(batches[1], ["W102"]);
    await service.dispose();
  });

  it("keeps omitted metadata as retryable placeholders without changing reference membership", async function () {
    let omit = true;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) =>
        query.kind === "work"
          ? { id: "W1", referenced_works: ["W2", "W3"] }
          : {
              results:
                query.kind === "batch"
                  ? query.ids
                      .filter((id) => !omit || id !== "W3")
                      .map((id) => ({ id }))
                  : [],
            },
      ),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    assert.equal(session.state.phase, "partial");
    assert.deepEqual(session.state.missingIds, ["W3"]);
    const source = session.state.source;
    omit = false;
    await session.resume();
    assert.strictEqual(session.state.source, source);
    assert.lengthOf(session.state.works, 2);
    await service.dispose();
  });

  it("retains the previous snapshot on refresh failure and retries the refresh itself", async function () {
    let calls = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => {
        calls++;
        if (calls === 2) throw new Error("offline");
        return { id: "W1", referenced_works: [] };
      }),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    const old = session.state.source;
    await session.refresh();
    assert.equal(session.state.phase, "error");
    assert.strictEqual(session.state.source, old);
    await session.resume();
    assert.equal(calls, 3);
    assert.equal(session.state.phase, "ready");
    assert.notStrictEqual(session.state.source, old);
    await service.dispose();
  });

  it("does not replace old membership with an unavailable refreshed reference field", async function () {
    let omit = false;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () =>
        omit ? { id: "W1" } : { id: "W1", referenced_works: [] },
      ),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    const source = session.state.source;
    omit = true;
    await session.refresh();
    assert.strictEqual(session.state.source, source);
    assert.equal(session.state.phase, "error");
    await service.dispose();
  });

  it("invalidates late identity responses and keeps old facts labelled until explicit refresh", async function () {
    const waiting = deferred<unknown>(),
      started = deferred<void>();
    let calls = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        calls++;
        if (calls === 2) {
          started.resolve();
          return waiting.promise;
        }
        return {
          id: query.kind === "work" ? query.target.value : "W1",
          referenced_works: [],
        };
      }),
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    const old = session.state.source;
    const pending = session.refresh();
    await started.promise;
    session.invalidateIdentity(target("W9", "2"));
    waiting.resolve({ id: "W1", referenced_works: ["W3"] });
    await pending;
    assert.equal(session.state.phase, "stale");
    assert.strictEqual(session.state.source, old);
    await session.refresh();
    assert.equal(session.state.target.identityRevision, "2");
    assert.equal(session.state.source?.value.id, "W9");
    await service.dispose();
  });

  it("closing one session cannot abort another session or admit a late result", async function () {
    const waiting = deferred<unknown>(),
      started = deferred<void>();
    let calls = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => {
        calls++;
        if (calls === 1) {
          started.resolve();
          return waiting.promise;
        }
        return { id: "W1", referenced_works: [] };
      }),
    );
    const a = new ReferenceReadSession(service, target()),
      b = new ReferenceReadSession(service, target());
    const first = a.load();
    await started.promise;
    const second = b.load();
    a.dispose();
    waiting.resolve({ id: "W1", referenced_works: ["W7"] });
    await Promise.all([first, second]);
    assert.equal(a.state.phase, "disposed");
    assert.equal(b.state.phase, "ready");
    assert.lengthOf(b.state.works, 0);
    await service.dispose();
  });

  it("bounds retained model data independently of the renderer and releases it on disposal", async function () {
    const ids = Array.from({ length: 101 }, (_, i) => `W${i + 2}`);
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => ({
        id: "W1",
        referenced_works: ids,
      })),
      1000,
    );
    const session = new ReferenceReadSession(service, target());
    await session.load();
    assert.equal(session.state.phase, "paused");
    assert.isUndefined(session.state.source);
    session.dispose();
    const next = new ReferenceReadSession(service, target());
    assert.equal(next.state.phase, "idle");
    await service.dispose();
  });

  it("keeps per-target reading state unchanged by refresh and cancellation", async function () {
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async () => ({
        id: "W1",
        referenced_works: [],
      })),
    );
    const session = new ReferenceReadSession(service, target());
    session.setView({ filter: "absent", search: "laser", readingAnchor: "W2" });
    const view = session.state.view;
    await session.load();
    await session.refresh();
    session.cancel();
    assert.strictEqual(session.state.view, view);
    await service.dispose();
  });

  it("expires shared admission cooldown without crossing key boundaries", function () {
    let now = 100;
    const admission = new OpenAlexAdmission(() => now);
    admission.defer("first", 1000);
    const earlierProbe = admission.version("first");
    admission.defer("first", 10);
    admission.clear("first", earlierProbe);
    assert.equal(admission.remaining("first"), 1000);
    assert.equal(admission.remaining("second"), 0);
    now = 1100;
    assert.equal(admission.remaining("first"), 0);
    admission.defer("second", 100);
    admission.clear();
    assert.equal(admission.remaining("second"), 0);
  });
});
