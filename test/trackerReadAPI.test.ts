import { assert } from "chai";
import {
  running,
  cleanupRuntime,
  fakeLibrary,
  fixture,
} from "./trackerStore/fixtures";
import { records, initialParts } from "./trackerStore/records";
import { StoreTrackerReadSource } from "../src/modules/trackerReadStore";
import {
  createTrackerReadAPI,
  publishTrackerReadAPI,
  type TrackerReadQuery,
} from "../src/modules/trackerReadAPI";
import type {
  TrackerReadMonitoringSnapshot,
  TrackerReadRow,
} from "../src/modules/trackerReadFacade";
import { PassiveTrackerMonitoring } from "../src/modules/trackerReadMonitoring";
import { createZoteroAbortController } from "../src/modules/zoteroRuntime";
const signal = () => createZoteroAbortController().signal;
async function rejectsCode(task: Promise<unknown>, code: string) {
  try {
    await task;
    assert.fail("Expected rejection");
  } catch (error) {
    assert.equal((error as { code?: string }).code, code);
  }
}

describe("Tracker source-owned read API", function () {
  const makeSource = (
    complete = true,
    entries: TrackerReadMonitoringSnapshot["entries"] = [],
  ) => {
    const snapshot = { revision: 1, complete, entries };
    return new StoreTrackerReadSource("a".repeat(32), () => snapshot);
  };
  let library: ReturnType<typeof fakeLibrary>;

  beforeEach(async function () {
    library = fakeLibrary();
    const parts = initialParts();
    const first = parts.histories![0];
    await running(
      await fixture(
        records({
          ...parts,
          histories: [
            { ...first, read: ["W1", "W3", "W4", "W5", "W6", "W7"] },
            parts.histories![1],
          ],
        }),
      ),
    );
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
    }
  });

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
      const api = createTrackerReadAPI(makeSource(), "a".repeat(32));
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

  it("reports unavailable monitoring coverage instead of treating a cold passive index as complete", async function () {
    const api = createTrackerReadAPI(makeSource(false), "a".repeat(32));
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
    const source = makeSource();
    let reads = 0;
    const rowsOf = source.rows.bind(source);
    source.rows = async (...args) => {
      reads++;
      return rowsOf(...args);
    };
    const api = createTrackerReadAPI(source, "a".repeat(32));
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
    const successor = createTrackerReadAPI(makeSource(), "a".repeat(32));
    const stopNext = publishTrackerReadAPI(instance, successor, () => {});
    stop();
    assert.equal(instance.api.trackerRead, successor);
    stopNext();
  });

  it("returns exact-item details and persisted citing-to-seed edges over more than two pages without writes", async function () {
    const source = makeSource();
    const api = createTrackerReadAPI(source, "a".repeat(32));
    const revision = api.stamp();
    const item = { libraryID: 1, key: "AAAA1111" };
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
        assert.equal(edge.citedWorkId, "W9001");
        assert.deepEqual(edge.trackedItem, item);
        assert.isNull(edge.discoveredAt);
        assert.equal(edge.unread, edge.citingWorkId === "W2");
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
  });

  /** The API over the two papers of the store and three that are only monitored. */
  function pagedAPI() {
    const source = makeSource(
      true,
      ["CCCC3333", "DDDD4444", "EEEE5555"].map((key) => ({
        item: { libraryID: 1, key },
        source: "direct" as const,
      })),
    );
    const api = createTrackerReadAPI(source, "a".repeat(32));
    const read = async (query: TrackerReadQuery) =>
      (await api.read(query, api.stamp(), signal(), 4000, () => {})).result;
    const page = async (offset: number, limit: number) =>
      (await read({ kind: "records", offset, limit })) as {
        rows: TrackerReadRow[];
        hasMore: boolean;
      };
    return { api, read, page };
  }

  it("pages records of the store and of papers without a history, each once and in one order", async function () {
    const { api, page } = pagedAPI();
    const all = await page(0, 50);
    assert.isFalse(all.hasMore);
    assert.deepEqual(
      all.rows.map(({ item, seedWorkId, history }) => [
        item.key,
        seedWorkId,
        history.state === "ready" ? history.knownCitations : history.state,
      ]),
      [
        ["AAAA1111", "W9001", 7],
        ["BBBB2222", "W9002", 2],
        ["CCCC3333", null, "uninitialized"],
        ["DDDD4444", null, "uninitialized"],
        ["EEEE5555", null, "uninitialized"],
      ],
    );
    for (const [offset, hasMore] of [
      [0, true],
      [2, true],
      [3, false],
      [4, false],
      [5, false],
    ] as const)
      assert.deepEqual(
        await page(offset, 2),
        { rows: all.rows.slice(offset, offset + 2), hasMore },
        `from ${offset}`,
      );
    api.dispose();
  });

  it("gives results that the caller can change without changing a later one", async function () {
    const { api, read, page } = pagedAPI();
    const item = { libraryID: 1, key: "AAAA1111" };
    const readAll = async () => ({
      page: await page(0, 50),
      detail: await read({ kind: "detail", item }),
      relations: await read({
        ...{ kind: "relations", item, direction: "citations" },
        ...{ offset: 0, limit: 50 },
      }),
    });
    /** Changes every value at every depth. */
    const spoil = (value: object) => {
      for (const [name, held] of Object.entries(value)) {
        if (held && typeof held === "object") spoil(held);
        else assert.isTrue(Reflect.set(value, name, "changed"), name);
      }
      if (Array.isArray(value)) value.length = 0;
    };
    const first = await readAll();
    const expected = JSON.stringify(first);
    spoil(first);
    assert.notEqual(JSON.stringify(first), expected);
    assert.equal(JSON.stringify(await readAll()), expected);
    api.dispose();
  });

  it("refuses a page with wrong bounds, and takes the largest one", async function () {
    const { api, read } = pagedAPI();
    const queries = (offset: number, limit: number): TrackerReadQuery[] => [
      { kind: "records", offset, limit },
      {
        ...{ kind: "relations", item: { libraryID: 1, key: "AAAA1111" } },
        ...{ direction: "citations", offset, limit },
      },
    ];
    for (const [offset, limit] of [
      [-1, 2],
      [0.5, 2],
      [0, 0],
      [0, -1],
      [0, 1.5],
      [0, 51],
      [Number.MAX_SAFE_INTEGER, 1],
    ])
      for (const query of queries(offset, limit))
        await rejectsCode(read(query), "INVALID_INPUT");
    for (const query of queries(0, 50)) await read(query);
    api.dispose();
  });

  it("rechecks revocation, source revision and lifetime after an asynchronous read", async function () {
    for (const mode of ["revoke", "state", "dispose"] as const) {
      const source = makeSource();
      const original = source.detail.bind(source);
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      source.detail = async (...args) => {
        const result = await original(...args);
        await blocked;
        return result;
      };
      const api = createTrackerReadAPI(source, "a".repeat(32));
      const revision = api.stamp();
      let allowed = true;
      const pending = api.read(
        { kind: "detail", item: { libraryID: 1, key: "AAAA1111" } },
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
      else if (mode === "state")
        source.stamp = () => ({
          state: "ready",
          revision: { ...revision, stateRevision: revision.stateRevision + 1 },
        });
      else api.dispose();
      release();
      await rejectsCode(
        pending,
        mode === "revoke"
          ? "FORBIDDEN"
          : mode === "state"
            ? "STATE_CHANGED"
            : "PROVIDER_UNAVAILABLE",
      );
    }
  });

  it("copies a business-produced projection and returns unknown while invalidated without constructing a new index", function () {
    const projection = new PassiveTrackerMonitoring();
    const entries = [
      { item: { libraryID: 1, key: "AAAA1111" }, source: "both" as const },
    ];
    projection.publish("one", entries);
    entries[0].item.key = "CHANGED0";
    const ready = projection.peek("one");
    assert.equal(ready.entries[0].item.key, "AAAA1111");
    assert.equal(projection.peek("one"), ready);
    const unavailable = projection.peek("two");
    assert.isFalse(unavailable.complete);
    assert.isAbove(unavailable.revision, ready.revision);
    assert.equal(projection.peek("two"), unavailable);
    projection.invalidate();
    assert.isAbove(projection.peek("two").revision, unavailable.revision);
  });
});
