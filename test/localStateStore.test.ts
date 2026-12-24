import {
  runExclusiveSyncOperation,
  startSyncOperationRuntime,
  stopSyncOperationRuntime,
  SyncOperationCancelledError,
} from "../src/modules/syncOperation";
import { assert } from "chai";
import {
  LOCAL_STATE_COMPONENT_FILES,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "../src/modules/localStateFiles";
import {
  LocalStateCommitIndeterminateError,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import {
  LocalStateRevisionConflictError,
  LocalStateStore,
  LocalStateStoreClosedError,
  LocalStateStoreFrozenError,
} from "../src/modules/localStateStore";
import { sha256Hex } from "../src/modules/syncHash";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

class MemoryIo implements LocalStateGenerationIo {
  files = new Map<string, Uint8Array<ArrayBuffer>>();
  directories = new Set<string>();
  pointerWrites = 0;
  failPointer = false;

  join(...parts: string[]): string {
    return parts.join("/").replaceAll("//", "/");
  }
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.directories.has(path);
  }
  async makeDirectory(path: string): Promise<void> {
    this.directories.add(path);
  }
  async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`Missing fake file: ${path}`);
    return bytes.slice();
  }
  async write(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    _options: { tmpPath: string; flush: true },
  ): Promise<void> {
    if (path.endsWith("/current.json")) {
      this.pointerWrites += 1;
      if (this.failPointer) throw new Error("Injected pointer failure");
    }
    this.files.set(path, bytes.slice());
  }
  async removeDirectory(path: string): Promise<void> {
    for (const file of [...this.files.keys()]) {
      if (file.startsWith(`${path}/`)) this.files.delete(file);
    }
    for (const directory of [...this.directories]) {
      if (directory === path || directory.startsWith(`${path}/`)) {
        this.directories.delete(directory);
      }
    }
  }
}

function payload(value = "0"): LocalStatePayload {
  return {
    monitoredPapers: value,
    monitoredCollections: "collections",
    citationState: "citations",
    citationCoverageState: "coverage",
    syncCanonicalState: "canonical",
    syncDocumentId: "document",
    syncLogicalClockState: "clock",
  };
}

function prepared(
  value: Readonly<LocalStatePayload>,
): PreparedLocalStateComponents {
  return Object.fromEntries(
    Object.keys(LOCAL_STATE_COMPONENT_FILES).map((key) => {
      const typedKey = key as LocalStateComponentKey;
      const bytes = encoder.encode(value[typedKey]);
      return [typedKey, { bytes, sha256: sha256Hex(decoder.decode(bytes)) }];
    }),
  ) as PreparedLocalStateComponents;
}

function setup(
  overrides: {
    prepare?: (
      value: Readonly<LocalStatePayload>,
    ) => Promise<PreparedLocalStateComponents>;
    onCommitted?: () => void;
    log?: (error: Error) => void;
  } = {},
) {
  const io = new MemoryIo();
  const ids = [FIRST, SECOND, THIRD];
  let prepareCalls = 0;
  const store = new LocalStateStore(
    { revision: 0, generationId: null, payload: payload() },
    {
      root: "/state",
      io,
      verifier: {
        async verify(
          _key: LocalStateComponentKey,
          bytes: Uint8Array<ArrayBuffer>,
          expected: { sha256: string },
        ) {
          assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256);
        },
      },
      async prepare(value) {
        prepareCalls += 1;
        return overrides.prepare ? overrides.prepare(value) : prepared(value);
      },
      createGenerationId: () => ids.shift()!,
      now: () => "2026-09-06T00:00:00.000Z",
      onCommitted: overrides.onCommitted,
      log: overrides.log,
    },
  );
  return { store, io, prepareCalls: () => prepareCalls };
}

describe("local state transaction store", function () {
  it("finishes an admitted atomic save while shutdown cancels later hosted work", async function () {
    startSyncOperationRuntime();
    let release!: () => void;
    let saved = false;
    let uploaded = false;
    const { store, io } = setup({
      async prepare(value) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return prepared(value);
      },
    });
    const pending = runExclusiveSyncOperation(async (guard) => {
      await store.transact((current) => {
        guard.throwIfCancelled();
        return { ...current.payload, monitoredPapers: "accepted" };
      });
      saved = true;
      guard.throwIfCancelled();
      uploaded = true;
    });
    let caught: unknown;
    const settled = pending.catch((error) => {
      caught = error;
    });
    while (!release) await Promise.resolve();
    let stopped = false;
    const stopping = stopSyncOperationRuntime().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    assert.isFalse(stopped);
    release();
    try {
      await Promise.all([settled, stopping]);
      assert.isTrue(saved);
      assert.isFalse(uploaded);
      assert.instanceOf(caught, SyncOperationCancelledError);
      assert.equal(store.readSnapshot().payload.monitoredPapers, "accepted");
      assert.equal(store.readSnapshot().revision, 1);
      assert.equal(io.pointerWrites, 1);
    } finally {
      await store.close();
      startSyncOperationRuntime();
    }
  });

  it("skips a true no-op without preparing or writing", async function () {
    const { store, io, prepareCalls } = setup();
    const previous = store.readSnapshot();
    const result = await store.transact((current) => ({ ...current.payload }));
    assert.isFalse(result.changed);
    assert.strictEqual(result.snapshot, previous);
    assert.equal(prepareCalls(), 0);
    assert.equal(io.pointerWrites, 0);
  });

  it("serializes transactions and gives each the latest snapshot", async function () {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let preparation = 0;
    const { store } = setup({
      async prepare(value) {
        preparation += 1;
        if (preparation === 1) await firstGate;
        return prepared(value);
      },
    });
    const first = store.transact((current) => ({
      ...current.payload,
      monitoredPapers: `${current.payload.monitoredPapers}1`,
    }));
    const second = store.transact((current) => ({
      ...current.payload,
      monitoredPapers: `${current.payload.monitoredPapers}2`,
    }));
    releaseFirst();
    assert.equal((await first).snapshot.revision, 1);
    const final = await second;
    assert.equal(final.snapshot.revision, 2);
    assert.equal(final.snapshot.payload.monitoredPapers, "012");
  });

  it("retains only the current and previous committed generations", async function () {
    const { store, io } = setup();
    for (const value of ["1", "2", "3"]) {
      await store.transact((current) => ({
        ...current.payload,
        monitoredPapers: value,
      }));
    }
    const manifest = (generationId: string) =>
      `/state/generations/${generationId}/manifest.json`;
    assert.isFalse(await io.exists(manifest(FIRST)));
    assert.isTrue(await io.exists(manifest(SECOND)));
    assert.isTrue(await io.exists(manifest(THIRD)));
  });

  it("rejects an expected revision that became stale", async function () {
    const { store } = setup();
    await store.transact((current) => ({
      ...current.payload,
      monitoredPapers: "1",
    }));
    let error: unknown;
    try {
      await store.transact((current) => ({ ...current.payload }), 0);
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateRevisionConflictError);
  });

  it("publishes committed state even if notification fails", async function () {
    const logged: Error[] = [];
    const { store } = setup({
      onCommitted() {
        throw new Error("Injected notification failure");
      },
      log(error) {
        logged.push(error);
      },
    });
    const result = await store.transact((current) => ({
      ...current.payload,
      monitoredPapers: "1",
    }));
    assert.isTrue(result.changed);
    assert.equal(store.readSnapshot().revision, 1);
    assert.lengthOf(logged, 1);
  });

  it("freezes after an indeterminate pointer update", async function () {
    const { store, io } = setup();
    io.failPointer = true;
    let firstError: unknown;
    try {
      await store.transact((current) => ({
        ...current.payload,
        monitoredPapers: "1",
      }));
    } catch (cause) {
      firstError = cause;
    }
    assert.instanceOf(firstError, LocalStateCommitIndeterminateError);
    io.failPointer = false;
    let secondError: unknown;
    try {
      await store.transact((current) => ({
        ...current.payload,
        monitoredPapers: "2",
      }));
    } catch (cause) {
      secondError = cause;
    }
    assert.instanceOf(secondError, LocalStateStoreFrozenError);
    assert.equal(store.readSnapshot().revision, 0);
  });

  it("waits for accepted work on close and rejects later work", async function () {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { store } = setup({
      async prepare(value) {
        await gate;
        return prepared(value);
      },
    });
    const accepted = store.transact((current) => ({
      ...current.payload,
      monitoredPapers: "1",
    }));
    let closed = false;
    const closing = store.close().then(() => {
      closed = true;
    });
    await Promise.resolve();
    assert.isFalse(closed);
    let error: unknown;
    try {
      await store.transact((current) => ({ ...current.payload }));
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateStoreClosedError);
    release();
    await accepted;
    await closing;
    assert.isTrue(closed);
  });
});
