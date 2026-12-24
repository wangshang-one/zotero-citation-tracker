import { assert } from "chai";
import {
  SyntheticTrackerReadFacade,
  TrackerReadError,
} from "../src/modules/trackerReadFacade";
import { trackerReadFacadeFixture as fixture } from "./trackerReadFixture";

const signal = () => new AbortController().signal;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
async function rejects(task: Promise<unknown>, code: string) {
  let caught: unknown;
  try {
    await task;
  } catch (error) {
    caught = error;
  }
  assert.instanceOf(caught, TrackerReadError);
  assert.equal((caught as TrackerReadError).code, code);
}

describe("generated-input Tracker read facade", function () {
  it("hides unavailable snapshot and revision-reader failures before any cache I/O", async function () {
    for (const method of ["snapshot", "monitoring", "cacheRevision"] as const) {
      const f = fixture();
      f.inputs[method] = () => {
        throw new Error("private local path");
      };
      const reader = f.create();
      await rejects(reader.rows(0, 1, signal()), "PROVIDER_UNAVAILABLE");
      assert.equal(reader.stamp().state, "unavailable");
      assert.equal(f.calls.reads, 0);
    }
  });

  it("pages historical item records and uninitialized monitored items without copying or mutating baselines", async function () {
    const f = fixture(7, 2000),
      before = JSON.stringify(f.state),
      reader = f.create();
    let parses = 0;
    const original = JSON.parse;
    JSON.parse = (text, reviver) => {
      parses++;
      return original(text, reviver);
    };
    try {
      const first = await reader.rows(0, 2, signal()),
        initialParses = parses;
      assert.isAbove(initialParses, 0);
      assert.equal(first.rows[0].history.state, "ready");
      if (first.rows[0].history.state === "ready") {
        assert.equal(first.rows[0].history.knownCitations, 2000);
        assert.equal(first.rows[0].history.reportedTotal, 100);
      }
      assert.equal(first.rows[1].monitoring, "none");
      assert.isBelow(JSON.stringify(first).length, 2000);
      const rest = (
        await Promise.all([
          reader.rows(2, 2, signal()),
          reader.rows(4, 2, signal()),
          reader.rows(6, 2, signal()),
        ])
      ).flatMap((page) => page.rows);
      assert.lengthOf(rest, 5);
      assert.equal(rest[4].history.state, "uninitialized");
      assert.isNull(rest[4].seedWorkId);
      assert.equal(parses, initialParses);
      f.update();
      await reader.rows(0, 2, signal());
      assert.equal(parses, initialParses);
      first.rows[0].item.key = "CHANGED1";
      assert.equal(
        (await reader.rows(0, 1, signal())).rows[0].item.key,
        "ITEM0000",
      );
      assert.equal(JSON.stringify(f.state), before);
      assert.equal(f.calls.reads, 0);
    } finally {
      JSON.parse = original;
      reader.dispose();
    }
  });

  it("distinguishes corrupt, empty and recovery-pending state without writing or repairing input", async function () {
    const f = fixture(0),
      reader = f.create();
    assert.deepEqual((await reader.rows(0, 2, signal())).rows, []);
    f.update("{broken");
    assert.equal(reader.stamp().state, "corrupt");
    await rejects(reader.rows(0, 2, signal()), "SOURCE_CORRUPT");
    f.state.recoveryPending = true;
    f.update();
    assert.equal(reader.stamp().state, "recovery-required");
    await rejects(reader.rows(0, 2, signal()), "SOURCE_RECOVERY_REQUIRED");
    f.state.recoveryPending = false;
    f.update();
    assert.equal(reader.stamp().state, "ready");
    f.update(
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: [],
            unreadWorkIds: [],
            initializedAt: "2026-10-28T00:00:00.000Z",
            lastCheckedAt: "2026-10-30T00:00:00.000Z",
          },
        },
      }),
    );
    assert.equal(reader.stamp().state, "recovery-required");
    assert.equal(f.calls.reads, 0);
  });

  it("returns distinct missing, corrupt, stale, mismatched and unavailable cache metadata", async function () {
    for (const mode of [
      "missing",
      "corrupt",
      "stale",
      "mismatch",
      "unavailable",
      "present",
    ]) {
      const f = fixture(2),
        reader = f.create(),
        row = (await reader.rows(0, 1, signal())).rows[0];
      const entry = f.cacheEntry();
      if (mode === "stale") entry.checkedAt = "2026-10-29T00:00:00.000Z";
      if (mode === "mismatch") entry.target.itemKey = "OTHER001";
      if (mode === "corrupt") f.put("{broken");
      else if (mode !== "missing") f.put(entry);
      if (mode === "unavailable")
        f.inputs.cache.read = async () => {
          throw new Error("private path");
        };
      const result = await reader.cache(row, signal(), 4000);
      assert.equal(result.state, mode);
      if (result.state === "present")
        assert.equal(result.title, "Generated cached title");
      else assert.notProperty(result, "title");
      reader.dispose();
    }
  });

  it("uses only generated exact cache names and verifies legacy seed-file target without leaking mismatched text", async function () {
    const f = fixture(2),
      reader = f.create(),
      row = (await reader.rows(0, 1, signal())).rows[0];
    f.put(f.cacheEntry(), "ITEM0000", true);
    assert.equal((await reader.cache(row, signal(), 4000)).state, "present");
    assert.deepEqual(
      [...new Set(f.calls.stats)],
      ["L1-ITEM0000-W100.json", "W100.json"],
    );
    const wrong = f.cacheEntry("OTHER001");
    wrong.target.itemTitle = "Do not disclose";
    f.put(wrong, "ITEM0000", true);
    assert.deepEqual(await reader.cache(row, signal(), 4000), {
      state: "mismatch",
    });
    await rejects(
      reader.cache(
        { ...row, item: { libraryID: 1, key: "../evil!" } },
        signal(),
        4000,
      ),
      "INVALID_INPUT",
    );
  });

  it("checks file size before reading and enforces the read cap when size changes", async function () {
    const f = fixture(2),
      reader = f.create(),
      row = (await reader.rows(0, 1, signal())).rows[0];
    f.put(f.cacheEntry());
    await rejects(reader.cache(row, signal(), 10), "RESULT_TOO_LARGE");
    assert.equal(f.calls.reads, 0);
    f.inputs.cache.stat = async () => ({ type: "file", size: 1, version: "1" });
    f.inputs.cache.read = async (_name, options) => {
      f.calls.cap = options.maxBytes;
      return new Uint8Array(21);
    };
    await rejects(reader.cache(row, signal(), 20), "RESULT_TOO_LARGE");
    assert.equal(f.calls.cap, 21);
    const invalid = fixture(2);
    invalid.put(new Uint8Array([255]));
    const key = "L1-ITEM0000-W100.json";
    invalid.files.set(key, { bytes: new Uint8Array([255]), version: "1" });
    assert.equal(
      (
        await invalid
          .create()
          .cache(
            (await invalid.create().rows(0, 1, signal())).rows[0],
            signal(),
            4000,
          )
      ).state,
      "corrupt",
    );
  });

  it("rejects cache file replacement even when global publication revision did not change", async function () {
    const f = fixture(2),
      reader = f.create(),
      row = (await reader.rows(0, 1, signal())).rows[0];
    f.put(f.cacheEntry());
    const original = f.inputs.cache.read;
    f.inputs.cache.read = async (...args) => {
      const bytes = await original(...args);
      f.files.get(args[0])!.version = "2";
      return bytes;
    };
    await rejects(reader.cache(row, signal(), 4000), "STATE_CHANGED");
  });

  it("invalidates cache reads on each source revision, cancellation and one-way disposal", async function () {
    for (const mode of [
      "state",
      "monitoring",
      "cache",
      "epoch",
      "cancel",
      "dispose",
    ]) {
      const f = fixture(2),
        reader = f.create(),
        row = (await reader.rows(0, 1, signal())).rows[0];
      f.put(f.cacheEntry());
      const entered = deferred(),
        release = deferred(),
        original = f.inputs.cache.read,
        controller = new AbortController();
      f.inputs.cache.read = async (...args) => {
        entered.resolve();
        await release.promise;
        return original(...args);
      };
      const pending = reader.cache(row, controller.signal, 4000);
      const rejected = rejects(
        pending,
        mode === "cancel"
          ? "CANCELLED"
          : mode === "dispose"
            ? "PROVIDER_UNAVAILABLE"
            : "STATE_CHANGED",
      );
      await entered.promise;
      if (mode === "state") f.update();
      if (mode === "monitoring") f.monitoring([]);
      if (mode === "cache") f.bumpCache();
      if (mode === "epoch") f.restart();
      if (mode === "cancel") controller.abort();
      if (mode === "dispose") reader.dispose();
      release.resolve();
      await rejected;
    }
  });

  it("validates input, enforces state budgets and has no default live adapter", async function () {
    const f = fixture(2),
      reader = f.create({ maxStateBytes: 5 });
    await rejects(reader.rows(0, 1, signal()), "RESULT_TOO_LARGE");
    for (const [offset, limit] of [
      [-1, 2],
      [0, 0],
      [0, 51],
    ])
      await rejects(f.create().rows(offset, limit, signal()), "INVALID_INPUT");
    const uninitialized = (await f.create().rows(1, 1, signal())).rows[0];
    assert.equal(
      (await f.create().cache(uninitialized, signal(), 4000)).state,
      "missing",
    );
    assert.equal(f.calls.reads, 0);
    assert.throws(
      () =>
        new SyntheticTrackerReadFacade({
          ...f.inputs,
          syntheticOnly: false,
        } as unknown as typeof f.inputs),
      "INVALID_INPUT",
    );
    const disposed = f.create();
    disposed.dispose();
    assert.equal(disposed.stamp().state, "unavailable");
    await rejects(disposed.rows(0, 1, signal()), "PROVIDER_UNAVAILABLE");
  });
});
