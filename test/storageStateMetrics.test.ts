import { LocalStateWorkerTransportError } from "../src/modules/localStateWorkerClient";
import { installStorageStatistics } from "../src/modules/preferenceStorageStatistics";
import type { LocalStateSnapshot } from "../src/modules/localStateStore";
import { assert } from "chai";
import { measureStorageState } from "../src/modules/storageStateMetrics";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStatePayload,
} from "../src/modules/localStateFiles";
import { classifySyncSize } from "../src/modules/syncMetrics";
import {
  formatSyncBytes,
  showHostedSyncStoragePlaceholder,
  showSyncSizeStatus,
} from "../src/modules/preferenceSyncPresentation";

function empty(): LocalStatePayload {
  return Object.fromEntries(
    LOCAL_STATE_COMPONENT_KEYS.map((key) => [key, ""]),
  ) as unknown as LocalStatePayload;
}

describe("read-only storage statistics", function () {
  it("measures complete UTF-8 component bytes and preserves uninitialized canonical state", function () {
    const payload = {
      ...empty(),
      monitoredPapers: "\u4e2d\u6587",
      citationState: "abc",
    };
    const metrics = measureStorageState(payload);
    assert.equal(metrics.saved.bytes, 9);
    assert.isUndefined(metrics.overview);
    assert.notProperty(metrics, "largestChunk");
    assert.notProperty(metrics, "components");
    assert.equal(payload.monitoredPapers, "\u4e2d\u6587");
  });

  it("distinguishes invalid canonical data from empty data", function () {
    assert.throws(() =>
      measureStorageState({ ...empty(), syncCanonicalState: "{}" }),
    );
  });

  it("treats every byte boundary consistently for 32, 25 and 2 MiB", function () {
    for (const mib of [32, 25, 2]) {
      const max = mib * 1024 * 1024;
      assert.equal(classifySyncSize(max - 1, max).pressure, "critical");
      assert.equal(classifySyncSize(max, max).pressure, "critical");
      assert.equal(classifySyncSize(max + 1, max).pressure, "blocked");
    }
  });

  it("uses GiB for large free disk values", function () {
    assert.equal(formatSyncBytes(512 * 1024 ** 3), "512 GiB");
  });

  it("clears account details and fetch time together when signed out", function () {
    const ids = [
      "sync-storage-hosted-total-value",
      "sync-storage-hosted-snapshots-value",
      "sync-storage-hosted-cleanup-value",
      "statistics-cloud-time",
    ];
    const doc = new DOMParser().parseFromString(
      `<div id="citationtracker-sync-storage-hosted-metrics">${ids.map((id) => `<span id="citationtracker-${id}">old-account</span>`).join("")}</div>`,
      "text/html",
    );
    showHostedSyncStoragePlaceholder(doc, "sign-in", (id) => id);
    for (const id of ids)
      assert.equal(
        doc.getElementById(`citationtracker-${id}`)?.textContent,
        "pref-sync-storage-hosted-sign-in-value",
      );
  });

  it("does not round an under-limit snapshot up to 100 percent", function () {
    const ids = ["known-works", "next-snapshot", "snapshot-status"];
    const doc = new DOMParser().parseFromString(
      `<div id="citationtracker-sync-storage-metrics">${ids.map((id) => `<span id="citationtracker-sync-storage-${id}-value"></span>`).join("")}</div>`,
      "text/html",
    );
    const max = 25 * 1024 ** 2;
    showSyncSizeStatus(
      doc,
      { works: 1, envelope: classifySyncSize(max - 1, max) },
      (id, options) => JSON.stringify(options?.args ?? id),
    );
    assert.include(
      doc.getElementById("citationtracker-sync-storage-next-snapshot-value")!
        .textContent!,
      '"percent":"99"',
    );
  });

  describe("storage statistics refresh lifecycle", function () {
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    function view() {
      const ids = [
        "statistics-monitored",
        "statistics-saved",
        "statistics-pressure",

        "statistics-local-time",
        "statistics-local-status",
        "statistics-disk-time",
        "local-state-stored-value",
        "local-state-available-value",
        "sync-storage-known-works-value",
        "sync-storage-next-snapshot-value",
        "sync-storage-snapshot-status-value",
      ];
      const doc = new DOMParser().parseFromString(
        `<div id="citationtracker-sync-storage-metrics">${ids.map((id) => `<span id="citationtracker-${id}"></span>`).join("")}<button id="citationtracker-refresh-statistics"></button></div>`,
        "text/html",
      );
      let unload = () => {};
      const window = {
        addEventListener(name: string, callback: () => void) {
          if (name === "unload") unload = callback;
        },
      } as unknown as Window;
      return {
        doc,
        window,
        close: () => unload(),
        refresh: () =>
          doc
            .getElementById("citationtracker-refresh-statistics")!
            .dispatchEvent(new Event("command")),
      };
    }

    it("reuses unchanged revisions, marks changed state stale, and releases its worker", async function () {
      const ui = view();
      let snapshot: LocalStateSnapshot = {
        revision: 1,
        generationId: "g1",
        payload: empty(),
      };
      let observer = () => {};
      let reads = 0;
      let cloudReads = 0;
      let closed = false;
      installStorageStatistics(
        ui.doc,
        ui.window,
        async () => {
          cloudReads++;
        },
        {
          localize: (id) => id,
          readSnapshot: () => snapshot,
          epoch: () => 1,
          monitoredCount: () => 5,
          subscribe: (callback) => {
            observer = callback;
            return () => {
              observer = () => {};
            };
          },
          disk: async () => ({ storedBytes: 0, availableBytes: 1024 }),
          createWorker: () => ({
            measureStorage: async (payload) => {
              reads++;
              return measureStorageState(payload);
            },
            close: () => {
              closed = true;
            },
          }),
        },
      );
      await settle();
      assert.equal(reads, 1);
      observer(); // no-op or failed commit keeps the same authoritative snapshot
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent,
        "",
      );
      ui.refresh();
      await settle();
      assert.equal(reads, 1);
      assert.equal(cloudReads, 1);
      snapshot = { ...snapshot, revision: 2, generationId: "g2" };
      observer();
      assert.isNotEmpty(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent!,
      );
      assert.equal(reads, 1); // invalidation does not schedule heavy background work
      ui.refresh();
      await settle();
      assert.equal(reads, 2);
      ui.close();
      assert.isTrue(closed);
    });

    it("discards a pending result after runtime replacement even with the same revision", async function () {
      const ui = view();
      let epoch = 1;
      let resolve!: (value: ReturnType<typeof measureStorageState>) => void;
      const pending = new Promise<ReturnType<typeof measureStorageState>>(
        (done) => {
          resolve = done;
        },
      );
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => ({
          revision: 1,
          generationId: "g1",
          payload: empty(),
        }),
        epoch: () => epoch,
        monitoredCount: () => 555,
        subscribe: () => () => {},
        disk: async () => ({ storedBytes: 0, availableBytes: 1024 }),
        createWorker: () => ({
          measureStorage: () => pending,
          close: () => {},
        }),
      });
      epoch++;
      resolve(measureStorageState(empty()));
      await settle();
      assert.notEqual(
        ui.doc.getElementById("citationtracker-statistics-monitored")!
          .textContent,
        "555",
      );
      assert.isNotEmpty(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent!,
      );
      ui.close();
    });

    it("does not render after the settings window closes during measurement", async function () {
      const ui = view();
      let resolve!: (value: ReturnType<typeof measureStorageState>) => void;
      const pending = new Promise<ReturnType<typeof measureStorageState>>(
        (done) => {
          resolve = done;
        },
      );
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => ({
          revision: 1,
          generationId: "g1",
          payload: empty(),
        }),
        epoch: () => 1,
        monitoredCount: () => 777,
        subscribe: () => () => {},
        disk: async () => ({ storedBytes: 0, availableBytes: 1024 }),
        createWorker: () => ({
          measureStorage: () => pending,
          close: () => {},
        }),
      });
      ui.close();
      const before = ui.doc.documentElement!.outerHTML;
      resolve(measureStorageState(empty()));
      await settle();
      assert.equal(ui.doc.documentElement!.outerHTML, before);
    });

    it("recreates a failed statistics worker only on the next explicit refresh", async function () {
      const ui = view();
      const snapshot = { revision: 1, generationId: "g1", payload: empty() };
      let factories = 0,
        closes = 0;
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => snapshot,
        epoch: () => 1,
        monitoredCount: () => 5,
        subscribe: () => () => {},
        disk: async () => ({ storedBytes: 10, availableBytes: 20 }),
        createWorker: () => {
          const broken = ++factories === 1;
          return {
            measureStorage: async () => {
              if (broken) throw new LocalStateWorkerTransportError("timed out");
              return measureStorageState(empty());
            },
            close: () => {
              closes++;
            },
          };
        },
      });
      await settle();
      assert.equal(factories, 1);
      assert.equal(closes, 1);
      ui.refresh();
      await settle();
      assert.equal(factories, 2);
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-monitored")!
          .textContent,
        "5",
      );
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent,
        "",
      );
      ui.close();
    });

    it("does not recreate a worker for a data validation rejection", async function () {
      const ui = view();
      const snapshot = { revision: 1, generationId: "g1", payload: empty() };
      let factories = 0;
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => snapshot,
        epoch: () => 1,
        monitoredCount: () => 5,
        subscribe: () => () => {},
        disk: async () => ({ storedBytes: 10, availableBytes: 20 }),
        createWorker: () => {
          factories++;
          return {
            measureStorage: async () => {
              throw new TypeError("invalid data");
            },
            close: () => {},
          };
        },
      });
      await settle();
      ui.refresh();
      await settle();
      assert.equal(factories, 1);
      ui.close();
    });

    it("marks a changed monitoring count stale during measurement and refreshes it without remeasuring state", async function () {
      const ui = view();
      const snapshot = { revision: 1, generationId: "g1", payload: empty() };
      let count = 5,
        reads = 0;
      let changed = () => {};
      let resolve!: (value: ReturnType<typeof measureStorageState>) => void;
      const pending = new Promise<ReturnType<typeof measureStorageState>>(
        (done) => {
          resolve = done;
        },
      );
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => snapshot,
        epoch: () => 1,
        monitoredCount: () => count,
        subscribe: () => () => {},
        subscribeMonitoring: (callback) => {
          changed = callback;
          return () => {
            changed = () => {};
          };
        },
        disk: async () => ({ storedBytes: 10, availableBytes: 20 }),
        createWorker: () => ({
          measureStorage: () => {
            reads++;
            return pending;
          },
          close: () => {},
        }),
      });
      count = 6;
      changed();
      resolve(measureStorageState(empty()));
      await settle();
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent,
        "pref-storage-stale",
      );
      ui.refresh();
      await settle();
      assert.equal(reads, 1);
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-monitored")!
          .textContent,
        "6",
      );
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent,
        "",
      );
      count = 7;
      changed();
      assert.equal(
        ui.doc.getElementById("citationtracker-statistics-local-status")!
          .textContent,
        "pref-storage-stale",
      );
      ui.close();
      const before = ui.doc.documentElement!.outerHTML;
      changed();
      assert.equal(ui.doc.documentElement!.outerHTML, before);
    });

    it("clears old disk values immediately on runtime change and ignores a late scan", async function () {
      const ui = view();
      const snapshot = { revision: 1, generationId: "g1", payload: empty() };
      let epoch = 1,
        scans = 0,
        closes = 0;
      let changed = () => {};
      let resolve!: (usage: {
        storedBytes: number;
        availableBytes: number;
      }) => void;
      installStorageStatistics(ui.doc, ui.window, async () => {}, {
        localize: (id) => id,
        readSnapshot: () => snapshot,
        epoch: () => epoch,
        monitoredCount: () => 5,
        subscribe: () => () => {},
        subscribeRuntime: (callback) => {
          changed = callback;
          return () => {
            changed = () => {};
          };
        },
        disk: () =>
          ++scans === 1
            ? Promise.resolve({ storedBytes: 10, availableBytes: 20 })
            : new Promise((done) => {
                resolve = done;
              }),
        createWorker: () => ({
          measureStorage: async () => measureStorageState(empty()),
          close: () => {
            closes++;
          },
        }),
      });
      await settle();
      ui.refresh();
      epoch++;
      changed();
      const ids = [
        "local-state-stored-value",
        "local-state-available-value",
        "statistics-disk-time",
        "statistics-local-time",
        "statistics-monitored",
      ];
      for (const id of ids)
        assert.equal(
          ui.doc.getElementById(`citationtracker-${id}`)!.textContent,
          "pref-sync-storage-local-unavailable",
        );
      resolve({ storedBytes: 999, availableBytes: 999 });
      await settle();
      for (const id of ids)
        assert.equal(
          ui.doc.getElementById(`citationtracker-${id}`)!.textContent,
          "pref-sync-storage-local-unavailable",
        );
      assert.equal(closes, 1);
      ui.close();
    });
  });
});
