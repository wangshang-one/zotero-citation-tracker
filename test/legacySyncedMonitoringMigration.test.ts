import { assert } from "chai";
import {
  migrateLegacySyncedMonitoringState,
  type LegacySyncedMonitoringAdapter,
  type LegacySyncedMonitoringSource,
} from "../src/modules/legacySyncedMonitoringMigration";
import type { LocalStatePayload } from "../src/modules/localStateFiles";
import type { LocalStateGenerationIo } from "../src/modules/localStateGenerationStore";
import type { LocalStateRuntime } from "../src/modules/localStateRuntime";

class MemoryIo implements LocalStateGenerationIo {
  readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly directories = new Set<string>();

  join(...parts: string[]): string {
    return parts.join("/").replace(/\/{2,}/g, "/");
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.directories.has(path);
  }

  async makeDirectory(path: string): Promise<void> {
    this.directories.add(path);
  }

  async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const content = this.files.get(path);
    if (!content) throw new Error(`Missing file '${path}'.`);
    return content.slice();
  }

  async write(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    _options: { tmpPath: string; flush: true },
  ): Promise<void> {
    this.files.set(path, bytes.slice());
  }
}

function initialPayload(): LocalStatePayload {
  return {
    monitoredPapers: JSON.stringify({
      papers: [
        {
          libraryID: 1,
          key: "ABCD2345",
          title: "Existing",
          addedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    }),
    monitoredCollections: '{"collections":[]}',
    citationState: "",
    citationCoverageState: "",
    syncCanonicalState: "",
    syncDocumentId: "",
    syncLogicalClockState: "",
  };
}

function runtimeHarness(payload: LocalStatePayload): {
  runtime: LocalStateRuntime;
  read(): LocalStatePayload;
} {
  let current = { ...payload };
  return {
    runtime: {
      async transact(mutator: (snapshot: any) => LocalStatePayload) {
        current = await mutator({
          revision: 1,
          generationId: "11111111-1111-4111-8111-111111111111",
          payload: current,
        });
        return {
          changed: true,
          snapshot: { revision: 2, generationId: "test", payload: current },
        };
      },
    } as LocalStateRuntime,
    read: () => current,
  };
}

function adapterHarness(source: LegacySyncedMonitoringSource[]) {
  let current = source.map((entry) => ({ ...entry }));
  let completed = false;
  let failClear = false;
  const logs: Error[] = [];
  const adapter: LegacySyncedMonitoringAdapter = {
    completed: () => completed,
    capture: () => current.map((entry) => ({ ...entry })),
    async clear(libraryID) {
      if (failClear) throw new Error("Injected clear failure");
      current = current.filter((entry) => entry.libraryID !== libraryID);
    },
    markCompleted() {
      completed = true;
      return completed;
    },
    log: (error) => logs.push(error),
  };
  return {
    adapter,
    completed: () => completed,
    remaining: () => current,
    logs,
    setFailClear: (value: boolean) => {
      failClear = value;
    },
  };
}

describe("legacy synchronized monitoring importer", function () {
  it("backs up, merges, commits, and only then clears the historical setting", async function () {
    const io = new MemoryIo();
    const state = runtimeHarness(initialPayload());
    const legacy = adapterHarness([
      {
        libraryID: 1,
        value: {
          version: 1,
          papers: {
            ABCD2345: {
              key: "ABCD2345",
              title: "Existing",
              monitored: false,
              modifiedAt: "2026-02-01T00:00:00.000Z",
            },
            EFGH6789: {
              key: "EFGH6789",
              title: "Imported",
              monitored: true,
              modifiedAt: "2026-03-01T00:00:00.000Z",
            },
          },
          collections: {},
        },
      },
    ]);

    await migrateLegacySyncedMonitoringState(
      state.runtime,
      "/profile/local-state-v1",
      io,
      legacy.adapter,
    );

    const papers = JSON.parse(state.read().monitoredPapers).papers;
    assert.deepEqual(
      papers.map((paper: { key: string }) => paper.key),
      ["EFGH6789"],
    );
    assert.isTrue(legacy.completed());
    assert.deepEqual(legacy.remaining(), []);
    assert.equal(
      [...io.files.keys()].filter((path) => path.endsWith("/source.json"))
        .length,
      1,
    );
  });

  it("retains the source and safely resumes an interrupted cleanup", async function () {
    const io = new MemoryIo();
    const state = runtimeHarness(initialPayload());
    const legacy = adapterHarness([
      {
        libraryID: 1,
        value: { version: 1, papers: {}, collections: {} },
      },
    ]);
    legacy.setFailClear(true);

    await migrateLegacySyncedMonitoringState(
      state.runtime,
      "/profile/local-state-v1",
      io,
      legacy.adapter,
    );
    assert.isFalse(legacy.completed());
    assert.lengthOf(legacy.remaining(), 1);
    assert.lengthOf(legacy.logs, 1);

    legacy.setFailClear(false);
    await migrateLegacySyncedMonitoringState(
      state.runtime,
      "/profile/local-state-v1",
      io,
      legacy.adapter,
    );
    assert.isTrue(legacy.completed());
    assert.deepEqual(legacy.remaining(), []);
    assert.equal(
      [...io.files.keys()].filter((path) => path.endsWith("/source.json"))
        .length,
      1,
    );
  });
});
