import { assert } from "chai";
import {
  LOCAL_STATE_COMPONENT_FILES,
  type LocalStateComponentKey,
} from "../src/modules/localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  LOCAL_STATE_PREVIOUS_POINTER_FILE,
  LocalStateCommitIndeterminateError,
  LocalStateCapacityError,
  LocalStateGenerationError,
  listUnreferencedLocalStateGenerations,
  removeUnreferencedLocalStateGenerations,
  publishLocalStateGeneration,
  readLocalStateGenerationFromPointerFile,
  restorePreviousLocalStatePointer,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import { sha256Hex } from "../src/modules/syncHash";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

class MemoryIo implements LocalStateGenerationIo {
  files = new Map<string, Uint8Array<ArrayBuffer>>();
  directories = new Set<string>();
  writes: string[] = [];
  failWrite?: string;
  corruptWrite?: string;
  available?: number;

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
    options: { tmpPath: string; flush: true },
  ): Promise<void> {
    assert.equal(options.tmpPath, `${path}.tmp`);
    assert.isTrue(options.flush);
    this.writes.push(path);
    if (path === this.failWrite)
      throw new Error(`Injected write failure: ${path}`);
    const written = bytes.slice();
    if (path === this.corruptWrite && written.length) written[0] ^= 1;
    this.files.set(path, written);
  }

  async availableBytes(): Promise<number | undefined> {
    return this.available;
  }

  async listDirectory(path: string): Promise<string[]> {
    const prefix = `${path}/`;
    return [...this.directories].filter(
      (directory) =>
        directory.startsWith(prefix) &&
        !directory.slice(prefix.length).includes("/"),
    );
  }

  async removeDirectory(path: string): Promise<void> {
    for (const file of [...this.files.keys()]) {
      if (file === path || file.startsWith(`${path}/`)) this.files.delete(file);
    }
    for (const directory of [...this.directories]) {
      if (directory === path || directory.startsWith(`${path}/`)) {
        this.directories.delete(directory);
      }
    }
  }
}

function prepared(suffix: string): PreparedLocalStateComponents {
  return Object.fromEntries(
    Object.keys(LOCAL_STATE_COMPONENT_FILES).map((key) => {
      const bytes = encoder.encode(`${key}:${suffix}`);
      return [key, { bytes, sha256: sha256Hex(decoder.decode(bytes)) }];
    }),
  ) as PreparedLocalStateComponents;
}

function input(
  generationId: string,
  revision: number,
  parentGenerationId: string | null,
) {
  return {
    root: "/profile/citation-tracker/state",
    generationId,
    revision,
    committedAt: `2026-09-06T00:00:0${revision}.000Z`,
    parentGenerationId,
    migrationSourceHash: revision === 1 ? "a".repeat(64) : null,
    components: prepared(String(revision)),
  };
}

function verifier() {
  return {
    async verify(
      _key: LocalStateComponentKey,
      bytes: Uint8Array<ArrayBuffer>,
      expected: { sha256: string },
    ) {
      assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256);
    },
  };
}

describe("local state generation store", function () {
  it("rejects an unsafe disk estimate before writing any state", async function () {
    const io = new MemoryIo();
    io.available = 1;
    let error: unknown;
    try {
      await publishLocalStateGeneration(input(FIRST, 1, null), io, verifier());
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateCapacityError);
    assert.isEmpty(io.writes);
  });

  it("publishes a complete first generation with the pointer last", async function () {
    const io = new MemoryIo();
    const published = await publishLocalStateGeneration(
      input(FIRST, 1, null),
      io,
      verifier(),
    );
    assert.equal(published.pointer.currentGenerationId, FIRST);
    assert.equal(
      io.writes.at(-1),
      `/profile/citation-tracker/state/${LOCAL_STATE_CURRENT_FILE}`,
    );
    assert.equal(
      io.writes.at(-2),
      `/profile/citation-tracker/state/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${FIRST}/manifest.json`,
    );
    const loaded = await readLocalStateGenerationFromPointerFile(
      input(FIRST, 1, null).root,
      LOCAL_STATE_CURRENT_FILE,
      io,
      verifier(),
    );
    assert.equal(loaded.manifest.revision, 1);
  });

  it("publishes a child and independently preserves the prior pointer", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const originalPointer = await io.read(
      `${first.root}/${LOCAL_STATE_CURRENT_FILE}`,
    );
    const published = await publishLocalStateGeneration(
      input(SECOND, 2, FIRST),
      io,
      verifier(),
    );
    assert.equal(published.pointer.previousGenerationId, FIRST);
    assert.deepEqual(
      await io.read(`${first.root}/${LOCAL_STATE_PREVIOUS_POINTER_FILE}`),
      originalPointer,
    );
  });

  it("restores a verified previous pointer after the current pointer is damaged", async function () {
    const io = new MemoryIo();
    await publishLocalStateGeneration(input(FIRST, 1, null), io, verifier());
    await publishLocalStateGeneration(input(SECOND, 2, FIRST), io, verifier());
    const root = input(FIRST, 1, null).root;
    const previous = await readLocalStateGenerationFromPointerFile(
      root,
      LOCAL_STATE_PREVIOUS_POINTER_FILE,
      io,
      verifier(),
    );
    assert.equal(previous.manifest.generationId, FIRST);
    io.files.set(
      `${root}/${LOCAL_STATE_CURRENT_FILE}`,
      encoder.encode("{damaged"),
    );

    await restorePreviousLocalStatePointer(root, io);
    const restored = await readLocalStateGenerationFromPointerFile(
      root,
      LOCAL_STATE_CURRENT_FILE,
      io,
      verifier(),
    );
    assert.equal(restored.manifest.generationId, FIRST);
    assert.equal(restored.pointer.currentRevision, 1);
  });

  it("does not change the current pointer when a component fails", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const pointerPath = `${first.root}/${LOCAL_STATE_CURRENT_FILE}`;
    const originalPointer = await io.read(pointerPath);
    io.failWrite = `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${SECOND}/${LOCAL_STATE_COMPONENT_FILES.citationState}`;
    let error: unknown;
    try {
      await publishLocalStateGeneration(
        input(SECOND, 2, FIRST),
        io,
        verifier(),
      );
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, Error);
    assert.notInstanceOf(error, LocalStateCommitIndeterminateError);
    assert.deepEqual(await io.read(pointerPath), originalPointer);
    assert.isFalse(
      await io.exists(
        `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${SECOND}`,
      ),
    );
  });

  it("rejects a stale parent before replacing the current pointer", async function () {
    const io = new MemoryIo();
    await publishLocalStateGeneration(input(FIRST, 1, null), io, verifier());
    let error: unknown;
    try {
      await publishLocalStateGeneration(
        input(SECOND, 3, FIRST),
        io,
        verifier(),
      );
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateGenerationError);
    assert.include((error as Error).message, "parent no longer matches");
  });

  it("treats pointer write failure as indeterminate", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    io.failWrite = `${first.root}/${LOCAL_STATE_CURRENT_FILE}`;
    let error: unknown;
    try {
      await publishLocalStateGeneration(first, io, verifier());
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateCommitIndeterminateError);
  });

  it("treats a corrupted pointer readback as indeterminate", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    io.corruptWrite = `${first.root}/${LOCAL_STATE_CURRENT_FILE}`;
    let error: unknown;
    try {
      await publishLocalStateGeneration(first, io, verifier());
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateCommitIndeterminateError);
  });

  it("keeps the prior pointer when its independent backup fails", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const pointerPath = `${first.root}/${LOCAL_STATE_CURRENT_FILE}`;
    const originalPointer = await io.read(pointerPath);
    io.failWrite = `${first.root}/${LOCAL_STATE_PREVIOUS_POINTER_FILE}`;
    let error: unknown;
    try {
      await publishLocalStateGeneration(
        input(SECOND, 2, FIRST),
        io,
        verifier(),
      );
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, Error);
    assert.notInstanceOf(error, LocalStateCommitIndeterminateError);
    assert.deepEqual(await io.read(pointerPath), originalPointer);
    assert.isFalse(
      await io.exists(
        `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${SECOND}`,
      ),
    );
  });

  it("removes only canonical unreferenced generation directories", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const generations = `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}`;
    await io.makeDirectory(`${generations}/${SECOND}`);
    await io.makeDirectory(`${generations}/manual-recovery-evidence`);

    assert.deepEqual(
      await listUnreferencedLocalStateGenerations(
        first.root,
        io,
        new Set([FIRST]),
      ),
      [SECOND],
    );
    assert.deepEqual(
      await removeUnreferencedLocalStateGenerations(
        first.root,
        io,
        new Set([FIRST]),
      ),
      [SECOND],
    );
    assert.isTrue(await io.exists(`${generations}/${FIRST}`));
    assert.isTrue(await io.exists(`${generations}/manual-recovery-evidence`));
  });

  it("rejects a damaged component during reload", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const path = `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${FIRST}/${LOCAL_STATE_COMPONENT_FILES.citationState}`;
    io.files.set(path, encoder.encode("damaged"));
    let error: unknown;
    try {
      await readLocalStateGenerationFromPointerFile(
        first.root,
        LOCAL_STATE_CURRENT_FILE,
        io,
        verifier(),
      );
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStateGenerationError);
    assert.include((error as Error).message, "wrong byte length");
  });

  it("rejects same-length component corruption by digest", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    await publishLocalStateGeneration(first, io, verifier());
    const path = `${first.root}/${LOCAL_STATE_GENERATIONS_DIRECTORY}/${FIRST}/${LOCAL_STATE_COMPONENT_FILES.citationState}`;
    const damaged = await io.read(path);
    damaged[0] ^= 1;
    io.files.set(path, damaged);
    let error: unknown;
    try {
      await readLocalStateGenerationFromPointerFile(
        first.root,
        LOCAL_STATE_CURRENT_FILE,
        io,
        verifier(),
      );
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, Error);
  });

  it("does not publish when cross-component finalization fails", async function () {
    const io = new MemoryIo();
    const first = input(FIRST, 1, null);
    let error: unknown;
    try {
      await publishLocalStateGeneration(first, io, {
        ...verifier(),
        async finish() {
          throw new Error("Injected cross-component failure");
        },
      });
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, Error);
    assert.isFalse(
      await io.exists(`${first.root}/${LOCAL_STATE_CURRENT_FILE}`),
    );
  });
});
