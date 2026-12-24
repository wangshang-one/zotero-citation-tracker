import { assert } from "chai";
import { trackerReadFacadeFixture } from "./trackerReadFixture";
import { TrackerReadFacade } from "../src/modules/trackerReadFacade";
import {
  createTrackerReadAPI,
  publishTrackerReadAPI,
} from "../src/modules/trackerReadAPI";
import { PassiveTrackerMonitoring } from "../src/modules/trackerReadMonitoring";
import { nativeTrackerCacheIO } from "../src/modules/trackerReadNativeCache";
import {
  beginTrackerCacheWrite,
  trackerCacheRevision,
  trackerCacheWriteInProgress,
} from "../src/modules/trackerReadRevisions";
const signal = () => new AbortController().signal;
async function rejectsCode(task: Promise<unknown>, code: string) {
  try {
    await task;
    assert.fail("Expected rejection");
  } catch (error) {
    assert.equal((error as { code?: string }).code, code);
  }
}

describe("Tracker source-owned read API", function () {
  it("resolves cancellation constructors from the Zotero window when the bootstrap scope lacks them", async function () {
    const constructor = globalThis.AbortController;
    const toolkit = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");
    const controller = Object.getOwnPropertyDescriptor(
      globalThis,
      "AbortController",
    );
    try {
      Object.defineProperty(globalThis, "AbortController", {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(globalThis, "ztoolkit", {
        configurable: true,
        value: { getGlobal: () => constructor },
      });
      const f = trackerReadFacadeFixture();
      const api = createTrackerReadAPI(
        new TrackerReadFacade(f.inputs),
        "a".repeat(32),
      );
      await api.read(
        { kind: "records", offset: 0, limit: 2 },
        api.stamp(),
        new constructor().signal,
        4096,
        () => {},
      );
      api.dispose();
      assert.isTrue(api.disposed);
    } finally {
      if (controller)
        Object.defineProperty(globalThis, "AbortController", controller);
      if (toolkit) Object.defineProperty(globalThis, "ztoolkit", toolkit);
      else Reflect.deleteProperty(globalThis, "ztoolkit");
    }
  });

  it("keeps the legacy generated facade guard live after construction", function () {
    const f = trackerReadFacadeFixture();
    const source = f.create();
    (f.inputs as { syntheticOnly: boolean }).syntheticOnly = false;
    assert.deepEqual(source.stamp(), { state: "unavailable" });
    assert.equal(f.calls.reads, 0);
  });

  it("reports unavailable monitoring coverage instead of treating a cold passive index as complete", async function () {
    const f = trackerReadFacadeFixture();
    const monitoring = { revision: 1, complete: false, entries: [] };
    f.inputs.monitoring = () => monitoring;
    const api = createTrackerReadAPI(
      new TrackerReadFacade(f.inputs),
      "a".repeat(32),
    );
    const result = await api.read(
      { kind: "records", offset: 0, limit: 2 },
      api.stamp(),
      signal(),
      4000,
      () => {},
    );
    assert.equal(result.monitoring, "unavailable");
    assert.isTrue(
      "rows" in result.result &&
        result.result.rows.every((row) => row.monitoring === "unknown"),
    );
    api.dispose();
  });

  it("publishes without touching inputs, remains independent, removes/disposes before notifying shutdown", async function () {
    const f = trackerReadFacadeFixture();
    let reads = 0;
    const inputs = {
      ...f.inputs,
      snapshot() {
        reads++;
        return f.inputs.snapshot();
      },
    };
    const api = createTrackerReadAPI(
      new TrackerReadFacade(inputs),
      "a".repeat(32),
    );
    const instance = { api: {} as { trackerRead?: typeof api } };
    const events: string[] = [];
    const stop = publishTrackerReadAPI(instance, api, (kind) => {
      events.push(kind);
      if (kind === "invalidating") {
        assert.isUndefined(instance.api.trackerRead);
        assert.isTrue(api.disposed);
      }
    });
    assert.equal(reads, 0);
    assert.equal(instance.api.trackerRead, api);
    const revision = api.stamp();
    let authorized = true;
    const check = () => {
      if (!authorized) throw Object.assign(new Error(), { code: "FORBIDDEN" });
    };
    const rows = await api.read(
      { kind: "records", offset: 0, limit: 2 },
      revision,
      signal(),
      4000,
      check,
    );
    assert.equal("rows" in rows.result && rows.result.rows.length, 2);
    authorized = false;
    const count = reads;
    await rejectsCode(
      api.read(
        { kind: "records", offset: 0, limit: 2 },
        revision,
        signal(),
        4000,
        check,
      ),
      "FORBIDDEN",
    );
    assert.equal(reads, count);
    authorized = true;
    stop();
    stop();
    assert.deepEqual(events, ["ready", "invalidating"]);
    await rejectsCode(
      api.read(
        { kind: "records", offset: 0, limit: 2 },
        revision,
        signal(),
        4000,
        check,
      ),
      "PROVIDER_UNAVAILABLE",
    );
    const successor = createTrackerReadAPI(f.create(), "a".repeat(32));
    const stopNext = publishTrackerReadAPI(instance, successor, () => {});
    stop();
    assert.equal(instance.api.trackerRead, successor);
    stopNext();
  });

  it("returns exact-item details and persisted citing-to-seed edges over more than two pages without writes", async function () {
    const f = trackerReadFacadeFixture(8, 7);
    f.put(f.cacheEntry());
    const before = JSON.stringify(f.state);
    const source = new TrackerReadFacade(f.inputs);
    const api = createTrackerReadAPI(source, "a".repeat(32));
    const revision = api.stamp();
    const item = { libraryID: 1, key: "ITEM0000" };
    const check = () => {};
    const detail = await api.read(
      { kind: "detail", item },
      revision,
      signal(),
      4000,
      check,
    );
    assert.equal("state" in detail.result && detail.result.state, "present");
    const ids: string[] = [];
    for (let offset = 0; offset < 7; offset += 2) {
      const page = await source.relations(
        item,
        "citations",
        offset,
        2,
        signal(),
      );
      if (page.state !== "present") assert.fail("Expected persisted relations");
      assert.isFalse(page.completeNetwork);
      assert.equal(page.totalCollected, 7);
      for (const edge of page.edges) {
        ids.push(edge.citingWorkId);
        assert.equal(edge.citedWorkId, "W100");
        assert.deepEqual(edge.trackedItem, item);
        assert.isNull(edge.discoveredAt);
        assert.equal(edge.unread, edge.citingWorkId === "W200");
      }
    }
    assert.equal(new Set(ids).size, 7);
    assert.deepEqual(
      await source.relations(item, "references", 0, 2, signal()),
      { state: "unavailable", reason: "not-persisted" },
    );
    assert.deepEqual(
      await source.detail({ ...item, key: "ABSENT00" }, signal(), 4000),
      { state: "not-found" },
    );
    assert.equal(JSON.stringify(f.state), before);
  });

  it("rechecks revocation, source revision, and lifetime after an asynchronous cache read", async function () {
    for (const mode of ["revoke", "state", "dispose"] as const) {
      const f = trackerReadFacadeFixture();
      f.put(f.cacheEntry());
      const original = f.inputs.cache.read;
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      f.inputs.cache.read = async (...args) => {
        await blocked;
        return original(...args);
      };
      const api = createTrackerReadAPI(f.create(), "a".repeat(32));
      const revision = api.stamp();
      let allowed = true;
      const pending = api.read(
        { kind: "detail", item: { libraryID: 1, key: "ITEM0000" } },
        revision,
        signal(),
        4000,
        () => {
          if (!allowed) throw Object.assign(new Error(), { code: "FORBIDDEN" });
        },
      );
      await Promise.resolve();
      await Promise.resolve();
      if (mode === "revoke") allowed = false;
      else if (mode === "state") f.bumpCache();
      else api.dispose();
      release();
      await rejectsCode(
        pending,
        mode === "revoke"
          ? "FORBIDDEN"
          : mode === "state"
            ? "STATE_CHANGED"
            : "CANCELLED",
      );
    }
  });

  it("copies a business-produced projection and returns unknown while invalidated without constructing a new index", function () {
    const projection = new PassiveTrackerMonitoring();
    const entries = [
      { item: { libraryID: 1, key: "ITEM0000" }, source: "both" as const },
    ];
    projection.publish("one", entries);
    entries[0].item.key = "CHANGED0";
    const ready = projection.peek("one");
    assert.equal(ready.entries[0].item.key, "ITEM0000");
    assert.equal(projection.peek("one"), ready);
    const unavailable = projection.peek("two");
    assert.isFalse(unavailable.complete);
    assert.isAbove(unavailable.revision, ready.revision);
    assert.equal(projection.peek("two"), unavailable);
    projection.invalidate();
    assert.isAbove(projection.peek("two").revision, unavailable.revision);
  });

  it("marks overlapping cache writes on entry and success/failure settlement", function () {
    const revision = trackerCacheRevision();
    const a = beginTrackerCacheWrite(),
      b = beginTrackerCacheWrite();
    assert.isTrue(trackerCacheWriteInProgress());
    a();
    a();
    assert.isTrue(trackerCacheWriteInProgress());
    b();
    assert.isFalse(trackerCacheWriteInProgress());
    assert.equal(trackerCacheRevision(), revision + 4);
  });

  it("uses exact native filenames and bounded reads, distinguishing missing from inaccessible", async function () {
    const calls: unknown[] = [];
    const io = nativeTrackerCacheIO({
      root: () => "generated",
      join: (root, name) => `${root}/${name}`,
      async stat(path) {
        calls.push(path);
        if (path.endsWith("W200.json")) throw { name: "NotFoundError" };
        if (path.endsWith("W300.json")) throw { name: "NotAllowedError" };
        return { type: "regular", size: 3, lastModified: 100, creationTime: 1 };
      },
      async read(path, maxBytes) {
        calls.push([path, maxBytes]);
        return new Uint8Array(3);
      },
    });
    assert.equal((await io.stat("L1-ITEM0000-W100.json", signal()))?.size, 3);
    await io.read("L1-ITEM0000-W100.json", { maxBytes: 4, signal: signal() });
    assert.deepEqual(calls[1], ["generated/L1-ITEM0000-W100.json", 4]);
    assert.isNull(await io.stat("W200.json", signal()));
    try {
      await io.stat("W300.json", signal());
      assert.fail();
    } catch (error) {
      assert.equal((error as Error).name, "NotAllowedError");
    }
    for (const name of [
      "../W100.json",
      "L1-ITEM0000-W100.json/other",
      "W0.json",
      "W100.tmp",
    ])
      await rejectsCode(io.stat(name, signal()), "INVALID_INPUT");
  });
});
