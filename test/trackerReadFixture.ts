import {
  SyntheticTrackerReadFacade,
  type TrackerReadCacheIO,
  type TrackerReadMonitoringSnapshot,
  type TrackerReadStateSnapshot,
} from "../src/modules/trackerReadFacade";
import { citationResultCacheIdentity } from "../src/modules/citationResultCacheData";
export function trackerReadFacadeFixture(count = 7, baseline = 3) {
  const items = Object.fromEntries(
    Array.from({ length: Math.max(0, count - 1) }, (_, n) => [
      `1:ITEM${String(n).padStart(4, "0")}`,
      {
        seedOpenAlexId: "W100",
        zoteroItem: {
          libraryID: 1,
          key: "ITEM" + String(n).padStart(4, "0"),
          title: "Generated",
          doi: "10.1000/generated",
        },
        seenWorkIds: Array.from(
          { length: baseline },
          (_, i) => "W" + (200 + i),
        ),
        unreadWorkIds: baseline ? ["W200"] : [],
        totalCount: 100,
        initializedAt: "2026-10-28T00:00:00.000Z",
        lastCheckedAt: "2026-10-30T00:00:00.000Z",
      },
    ]),
  );
  const state = {
    version: 2,
    items,
    unboundLegacySeeds: {},
    recoveryPending: false,
  };
  let snapshot: TrackerReadStateSnapshot = {
    runtimeEpoch: "a".repeat(32),
    revision: 1,
    citationState: JSON.stringify(state),
  };
  let monitoring: TrackerReadMonitoringSnapshot = {
    revision: 1,
    entries: Array.from({ length: count }, (_, n) => ({
      item: { libraryID: 1, key: "ITEM" + String(n).padStart(4, "0") },
      source: n === 1 ? "none" : "direct",
    })),
  };
  let cacheRevision = 1;
  const files = new Map<string, { bytes: Uint8Array; version: string }>();
  const calls = { stats: [] as string[], reads: 0, cap: 0 };
  const cache: TrackerReadCacheIO = {
    async stat(name) {
      calls.stats.push(name);
      const file = files.get(name);
      return file
        ? { type: "file", size: file.bytes.length, version: file.version }
        : null;
    },
    async read(name, options) {
      calls.reads++;
      calls.cap = options.maxBytes;
      return files.get(name)!.bytes.slice(0, options.maxBytes);
    },
  };
  const inputs = {
    syntheticOnly: true as const,
    snapshot: () => snapshot,
    monitoring: () => monitoring,
    cacheRevision: () => cacheRevision,
    cache,
  };
  const create = (limits = {}) =>
    new SyntheticTrackerReadFacade(inputs, limits);
  const cacheEntry = (key = "ITEM0000") => ({
    version: 1,
    seedOpenAlexId: "https://openalex.org/W100",
    checkedAt: "2026-10-30T00:00:00.000Z",
    totalCount: 100,
    target: {
      libraryID: 1,
      itemKey: key,
      itemTitle: "Generated cached title",
      doi: "10.1000/generated",
    },
    works: [],
  });
  const put = (value: unknown, key = "ITEM0000", legacy = false) => {
    files.set(
      legacy
        ? "W100.json"
        : citationResultCacheIdentity("W100", { libraryID: 1, key }) + ".json",
      {
        bytes: new TextEncoder().encode(
          typeof value === "string" ? value : JSON.stringify(value),
        ),
        version: "1",
      },
    );
  };
  return {
    create,
    inputs,
    state,
    calls,
    files,
    put,
    cacheEntry,
    update(content = JSON.stringify(state)) {
      snapshot = {
        ...snapshot,
        revision: snapshot.revision + 1,
        citationState: content,
      };
    },
    monitoring(entries: TrackerReadMonitoringSnapshot["entries"]) {
      monitoring = { revision: monitoring.revision + 1, entries };
    },
    bumpCache() {
      cacheRevision++;
    },
    restart() {
      snapshot = { ...snapshot, runtimeEpoch: "b".repeat(32), revision: 0 };
    },
  };
}
