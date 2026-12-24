import { assert } from "chai";
import { startTrackerReadRuntime } from "../../src/modules/trackerReadRuntime";
import type {
  TrackerReadAPI,
  TrackerReadQuery,
} from "../../src/modules/trackerReadAPI";
import { createZoteroAbortController } from "../../src/modules/zoteroRuntime";
import {
  getEffectiveMonitoringSnapshot,
  invalidateEffectiveMonitoringIndex,
} from "../../src/modules/effectiveMonitoring";
import { assertRejects } from "../assertRejects";
import { pluginInstance } from "../pluginInstance";
import { PAPER_A } from "../trackerStoreFixtures";
import {
  a,
  cleanupRuntime,
  deferred,
  fakeLibrary,
  fixture,
  pause,
  running,
} from "./fixtures";

async function bounded<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + " timed out")), 5000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
async function eventuallyRead<T>(read: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      assert.include(
        ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
        (error as { code: string }).code,
        '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (error as { code: string }).code',
      );
      if (Date.now() >= deadline) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
  }
}

describe("store-backed published read API", function () {
  this.timeout(30000);

  it("T3 a relations read queued behind a mark cannot contradict records at the same revision", async function () {
    const library = fakeLibrary();
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = globals.addon;
    const instance: {
      api: { trackerRead?: TrackerReadAPI };
      data: typeof addon.data;
    } = { api: {}, data: pluginInstance()!.data };
    globals.addon = instance;
    let dispose: (() => void) | undefined;
    const releaseRefresh = deferred();
    const refreshEntered = deferred();
    try {
      const f = await fixture();
      let holdRefresh = false;
      f.environment.onStoreOpened = (store) => {
        const summaries = store.summaries.bind(store);
        store.summaries = async () => {
          if (holdRefresh) {
            refreshEntered.resolve();
            await releaseRefresh.promise;
          }
          return summaries();
        };
      };
      const runtime = await running(f);
      invalidateEffectiveMonitoringIndex();
      getEffectiveMonitoringSnapshot();
      startTrackerReadRuntime((cleanup) => {
        dispose = cleanup;
      });
      const api = instance.api.trackerRead!;
      const stamp = api.stamp();
      const signal = createZoteroAbortController().signal;
      const read = (query: TrackerReadQuery, revision = stamp) =>
        api.read(query, revision, signal, 1024 * 1024, () => {});
      const item = { libraryID: a.libraryID, key: a.key };
      const query: TrackerReadQuery = {
        kind: "relations",
        item,
        direction: "citations",
        offset: 0,
        limit: 20,
      };
      const records = await read({ kind: "records", offset: 0, limit: 20 });
      const row = (
        records.result as {
          rows: { item: typeof item; history: { unreadCitations: number } }[];
        }
      ).rows.find((r) => r.item.key === item.key)!;
      assert.equal(
        row.history.unreadCitations,
        1,
        "row.history.unreadCitations must equal 1",
      );
      const gate = pause(f, "before-log");
      holdRefresh = true;
      const write = runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      let pending: ReturnType<typeof read> | undefined;
      const additional: Promise<unknown>[] = [];
      const writeDone = write.then(
        () => undefined,
        () => undefined,
      );
      try {
        let nextStamp: ReturnType<typeof api.stamp> | undefined;
        try {
          nextStamp = api.stamp();
        } catch (error) {
          assert.include(
            ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
            (error as { code: string }).code,
            '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (error as { code: string }).code',
          );
        }
        if (nextStamp !== undefined)
          assert.notDeepEqual(
            nextStamp,
            stamp,
            "old revision invalidates at mutation submission",
          );
        await bounded(
          Promise.race([
            gate.entered,
            write.then(() => {
              throw new Error("mark missed commit gate");
            }),
          ]),
          "commit gate",
        );
        // Queue the API read while the transaction is still in flight. The
        // refresh stays held so a read admitted to the store queue can see
        // the commit before the corresponding summary publication.
        pending = read(query);
        const outcome = pending.then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        gate.release();
        // Start the bounded observation after the real transaction reaches
        // its full summary refresh or finishes the gateway call.
        await bounded(
          Promise.race([refreshEntered.promise, write]),
          "summary refresh gate",
        );
        const early = await Promise.race([
          outcome,
          new Promise<undefined>((resolve) =>
            setTimeout(() => resolve(undefined), 1000),
          ),
        ]);
        // The newer revision must not combine old summaries with committed
        // relations while publication is held. Unavailability is permitted.
        try {
          nextStamp = api.stamp();
        } catch (error) {
          assert.include(
            ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
            (error as { code: string }).code,
            '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (error as { code: string }).code',
          );
          nextStamp = undefined;
        }
        if (nextStamp !== undefined) {
          const capture = (q: TrackerReadQuery) =>
            read(q, nextStamp).then(
              (value) => ({ value }),
              (error: unknown) => ({ error }),
            );
          const both = Promise.all([
            capture({ kind: "records", offset: 0, limit: 20 }),
            capture(query),
          ]);
          additional.push(both);
          const during = await Promise.race([
            both,
            new Promise<undefined>((resolve) =>
              setTimeout(() => resolve(undefined), 1000),
            ),
          ]);
          releaseRefresh.resolve();
          const [summary, relations] =
            during ?? (await bounded(both, "new revision reads"));
          for (const result of [summary, relations]) {
            if ("error" in result)
              assert.include(
                ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
                (result.error as { code: string }).code,
                '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (result.error as { code: string }).code',
              );
          }
          if ("value" in summary) {
            const rows = (
              summary.value.result as {
                rows: {
                  item: typeof item;
                  history: { unreadCitations: number };
                }[];
              }
            ).rows;
            assert.equal(
              rows.find((r) => r.item.key === item.key)?.history
                .unreadCitations,
              0,
              "rows.find((r) => r.item.key === item.key)?.history .unreadCitations must equal 0",
            );
          }
          if ("value" in relations)
            assert.isFalse(
              (
                relations.value.result as { edges: { unread: boolean }[] }
              ).edges.some((edge) => edge.unread),
              "( relations.value.result as { edges: { unread: boolean }[] } ).edges.some((edge) => edge.unread) must be false",
            );
        }
        releaseRefresh.resolve();
        const settled = early ?? (await bounded(outcome, "old read"));
        assert.notProperty(
          settled,
          "value",
          "a read stamped before write admission cannot publish after invalidation",
        );
        assert.include(
          ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
          (("error" in settled ? settled.error : undefined) as { code: string })
            .code,
          '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (("error" in settled ? settled.error : undefined) as { code: string }) .code',
        );
      } finally {
        gate.release();
        releaseRefresh.resolve();
        await writeDone;
        await pending?.catch(() => undefined);
        await Promise.allSettled(additional);
      }
      await write;
      const fresh = await eventuallyRead(() => read(query, api.stamp()));
      assert.propertyVal(
        fresh.result,
        "state",
        "present",
        'Expected propertyVal for fresh.result, "state", "present"',
      );
      assert.isFalse(
        (fresh.result as { edges: { unread: boolean }[] }).edges.some(
          (edge) => edge.unread,
        ),
        "(fresh.result as { edges: { unread: boolean }[] }).edges.some( (edge) => edge.unread, ) must be false",
      );
    } finally {
      releaseRefresh.resolve();
      dispose?.();
      try {
        await cleanupRuntime();
      } finally {
        globals.addon = previous;
        library.restore();
      }
    }
  });

  it("T3 reads actual cards, invalidates an overtaken read and disposes its published handle", async function () {
    const library = fakeLibrary();
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = globals.addon;
    const instance: {
      api: { trackerRead?: TrackerReadAPI };
      data: typeof addon.data;
    } = { api: {}, data: pluginInstance()!.data };
    globals.addon = instance;
    let dispose: (() => void) | undefined;
    const release = deferred();
    try {
      const f = await fixture();
      const runtime = await running(f);
      invalidateEffectiveMonitoringIndex();
      getEffectiveMonitoringSnapshot();
      startTrackerReadRuntime((cleanup) => {
        dispose = cleanup;
      });
      const api = instance.api.trackerRead!;
      assert.exists(api, "the public source-owned handle");
      const query: TrackerReadQuery = {
        kind: "relations",
        item: { libraryID: a.libraryID, key: a.key },
        direction: "citations",
        offset: 0,
        limit: 20,
      };
      const signal = createZoteroAbortController().signal;
      const read = (revision = api.stamp()) =>
        api.read(query, revision, signal, 1024 * 1024, () => {});
      const initial = (await read()).result;
      assert.propertyVal(
        initial,
        "state",
        "present",
        'Expected propertyVal for initial, "state", "present"',
      );
      assert.deepEqual(
        (
          initial as { edges: { citingWorkId: string; unread: boolean }[] }
        ).edges
          .map(({ citingWorkId, unread }) => [citingWorkId, unread])
          .sort(),
        [
          ["W1", false],
          ["W2", true],
        ],
        '( initial as { edges: { citingWorkId: string; unread: boolean }[] } ).edges .map(({ citingWorkId, unread }) => [citingWorkId, unread]) .sort() must match [ ["W1", false], ["W2", true], ]',
      );
      const stamp = api.stamp();
      const entered = deferred();
      const citations = runtime.citations.bind(runtime);
      let hold = true;
      runtime.citations = async (path) => {
        const cards = await citations(path);
        if (hold && path === PAPER_A) {
          hold = false;
          entered.resolve();
          await release.promise;
        }
        return cards;
      };
      const pending = read(stamp);
      const rejection = assertRejects(() => pending);
      void rejection.catch(() => undefined);
      const commit = pause(f, "after-commit");
      let mark: Promise<unknown> | undefined;
      try {
        await bounded(
          Promise.race([
            entered.promise,
            pending.then(() => {
              throw new Error("API did not read cards on demand");
            }),
          ]),
          "card read gate",
        );
        mark = runtime.mark({ paper: PAPER_A, work: "W2", read: true });
        await bounded(Promise.race([commit.entered, mark]), "mark commit");
      } finally {
        commit.release();
        release.resolve();
        await Promise.allSettled([mark, rejection]);
      }
      await mark;
      assert.propertyVal(
        await rejection,
        "code",
        "STATE_CHANGED",
        'Expected propertyVal for await rejection, "code", "STATE_CHANGED"',
      );
      assert.notDeepEqual(
        api.stamp(),
        stamp,
        "Expected notDeepEqual for api.stamp(), stamp",
      );
      const current = (await eventuallyRead(() => read())).result;
      assert.propertyVal(
        current,
        "state",
        "present",
        'Expected propertyVal for current, "state", "present"',
      );
      assert.deepEqual(
        (
          current as { edges: { citingWorkId: string; unread: boolean }[] }
        ).edges
          .map(({ citingWorkId, unread }) => [citingWorkId, unread])
          .sort(),
        [
          ["W1", false],
          ["W2", false],
        ],
        '( current as { edges: { citingWorkId: string; unread: boolean }[] } ).edges .map(({ citingWorkId, unread }) => [citingWorkId, unread]) .sort() must match [ ["W1", false], ["W2", false], ]',
      );
      let invalidated = false;
      api.onDispose(() => {
        invalidated = true;
      });
      dispose!();
      assert.isTrue(invalidated, "invalidated must be true");
      assert.isUndefined(
        instance.api.trackerRead,
        "instance.api.trackerRead must be undefined",
      );
      assert.isTrue(api.disposed, "api.disposed must be true");
      assert.propertyVal(
        await assertRejects(() => read(stamp)),
        "code",
        "PROVIDER_UNAVAILABLE",
        'Expected propertyVal for await assertRejects(() => read(stamp)), "code", "PROVIDER_UNAVAILABLE"',
      );
    } finally {
      release.resolve();
      dispose?.();
      try {
        await cleanupRuntime();
      } finally {
        globals.addon = previous;
        library.restore();
      }
    }
  });
});
