import { assertRejects } from "./assertRejects";
/// <reference types="mocha" />
import { assert } from "chai";
import { fixture } from "../artifacts/local-state-stage-a/fixture";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "../src/modules/localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  readLocalStateGenerationFromPointerFile,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import {
  LOCAL_STATE_MIGRATION_DIRECTORY,
  LOCAL_STATE_MIGRATION_SOURCE_FILE,
  LocalStateMigrationConflictError,
  migrateLegacyLocalState,
  type LegacyLocalStateStore,
} from "../src/modules/localStateMigration";
import { validateLocalStatePayload } from "../src/modules/localStatePayloadValidation";
import { sha256Hex } from "../src/modules/syncHash";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class MemoryIo implements LocalStateGenerationIo {
  readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly directories = new Set<string>();
  readonly writes: string[] = [];
  onWrite: ((path: string) => void) | undefined;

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
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`Missing test file '${path}'.`);
    return bytes.slice();
  }

  async write(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    options: { tmpPath: string; flush: true },
  ): Promise<void> {
    assert.equal(options.flush, true);
    this.files.set(path, bytes.slice());
    this.writes.push(path);
    this.onWrite?.(path);
  }
}

class LegacyStore implements LegacyLocalStateStore {
  readonly values: LocalStatePayload;
  readonly userValues = new Set<LocalStateComponentKey>();
  failClear: LocalStateComponentKey | undefined;

  constructor(payload: LocalStatePayload) {
    this.values = { ...payload };
    for (const key of LOCAL_STATE_COMPONENT_KEYS) this.userValues.add(key);
  }

  read(key: LocalStateComponentKey): string {
    return this.values[key];
  }

  hasUserValue(key: LocalStateComponentKey): boolean {
    return this.userValues.has(key);
  }

  clear(key: LocalStateComponentKey): void {
    if (key === this.failClear) throw new Error(`Clear failed for '${key}'.`);
    this.userValues.delete(key);
    this.values[key] = "";
  }
}

async function prepare(
  payload: LocalStatePayload,
): Promise<PreparedLocalStateComponents> {
  validateLocalStatePayload(payload);
  return Object.fromEntries(
    LOCAL_STATE_COMPONENT_KEYS.map((key) => {
      const bytes = encoder.encode(payload[key]);
      return [key, { bytes, sha256: sha256Hex(payload[key]) }];
    }),
  ) as PreparedLocalStateComponents;
}

function harness(io: MemoryIo, legacy: LegacyStore) {
  const root = "/profile/citation-tracker/local-state-v1";
  const verifier = {
    async verify(
      key: LocalStateComponentKey,
      bytes: Uint8Array<ArrayBuffer>,
      expected: { sha256: string },
    ) {
      assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256, key);
    },
  };
  const reload = async () => {
    const payload = {} as LocalStatePayload;
    const generation = await readLocalStateGenerationFromPointerFile(
      root,
      LOCAL_STATE_CURRENT_FILE,
      io,
      {
        async verify(key, bytes, expected) {
          await verifier.verify(key, bytes, expected);
          payload[key] = decoder.decode(bytes);
        },
        async finish() {
          validateLocalStatePayload(payload);
        },
      },
    );
    return { generation, payload };
  };
  return {
    root,
    options: {
      root,
      io,
      legacy,
      prepare,
      verifier,
      reload,
      createGenerationId: () => "11111111-1111-4111-8111-111111111111",
      now: () => "2026-09-06T00:00:00.000Z",
    },
  };
}

async function rejectsWith(
  promise: Promise<unknown>,
  expected: new (...args: never[]) => Error,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assert.equal((error as Error).name, expected.name);
    return;
  }
  throw new Error(`Expected '${expected.name}'.`);
}

describe("legacy local state migration", function () {
  it("commits, reloads, and only then clears matching legacy values", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { root, options } = harness(io, legacy);

    const result = await migrateLegacyLocalState(options);

    assert.equal(result.status, "imported");
    assert.deepEqual(result.payload, payload);
    assert.deepEqual(result.clearedLegacyKeys, LOCAL_STATE_COMPONENT_KEYS);
    assert.deepEqual(result.retainedLegacyKeys, []);
    assert.equal(legacy.userValues.size, 0);
    assert.match(
      result.generation.manifest.migrationSourceHash!,
      /^[0-9a-f]{64}$/,
    );
    const migrationManifest = io.join(
      root,
      LOCAL_STATE_MIGRATION_DIRECTORY,
      result.generation.manifest.migrationSourceHash!,
      LOCAL_STATE_MIGRATION_SOURCE_FILE,
    );
    assert.isTrue(await io.exists(migrationManifest));
    assert.isBelow(
      io.writes.indexOf(migrationManifest),
      io.writes.indexOf(io.join(root, LOCAL_STATE_CURRENT_FILE)),
    );
    assert.equal(io.writes.at(-1), io.join(root, LOCAL_STATE_CURRENT_FILE));
  });

  it("detects a legacy change before commit and leaves every value intact", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { root, options } = harness(io, legacy);
    options.prepare = async (value) => {
      const prepared = await prepare(value);
      legacy.values.monitoredPapers = '{"papers":[]}';
      return prepared;
    };

    await rejectsWith(
      migrateLegacyLocalState(options),
      LocalStateMigrationConflictError,
    );

    assert.equal(legacy.userValues.size, LOCAL_STATE_COMPONENT_KEYS.length);
    assert.isFalse(await io.exists(io.join(root, LOCAL_STATE_CURRENT_FILE)));
  });

  it("detects a legacy change after backup and before the first commit", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { root, options } = harness(io, legacy);
    io.onWrite = (path) => {
      if (path.endsWith(`/${LOCAL_STATE_MIGRATION_SOURCE_FILE}`)) {
        legacy.values.monitoredPapers = '{"papers":[]}';
      }
    };

    await rejectsWith(
      migrateLegacyLocalState(options),
      LocalStateMigrationConflictError,
    );

    assert.equal(legacy.userValues.size, LOCAL_STATE_COMPONENT_KEYS.length);
    assert.isFalse(await io.exists(io.join(root, LOCAL_STATE_CURRENT_FILE)));

    legacy.values.monitoredPapers = payload.monitoredPapers;
    io.onWrite = undefined;
    options.now = () => "2026-09-07T00:00:00.000Z";
    const resumed = await migrateLegacyLocalState(options);
    const sourceManifestSuffix = `/${LOCAL_STATE_MIGRATION_SOURCE_FILE}`;
    assert.equal(resumed.status, "imported");
    assert.equal(
      io.writes.filter((path) => path.endsWith(sourceManifestSuffix)).length,
      1,
    );
  });

  it("resumes partial cleanup from an existing committed generation", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { options } = harness(io, legacy);
    legacy.failClear = "citationState";

    const first = await migrateLegacyLocalState(options);
    assert.deepEqual(first.retainedLegacyKeys, ["citationState"]);
    assert.isTrue(legacy.hasUserValue("citationState"));

    legacy.failClear = undefined;
    const resumed = await migrateLegacyLocalState(options);
    assert.equal(resumed.status, "existing");
    assert.deepEqual(resumed.clearedLegacyKeys, ["citationState"]);
    assert.deepEqual(resumed.retainedLegacyKeys, []);
  });

  it("retains a legacy value changed after the file commit", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { options } = harness(io, legacy);
    const originalReload = options.reload;
    options.reload = async () => {
      const loaded = await originalReload();
      legacy.values.monitoredPapers = '{"papers":[]}';
      return loaded;
    };

    const result = await migrateLegacyLocalState(options);

    assert.deepEqual(result.retainedLegacyKeys, ["monitoredPapers"]);
    assert.isTrue(legacy.hasUserValue("monitoredPapers"));
    assert.equal(legacy.userValues.size, 1);
  });

  it("does not fall back to legacy import when a current generation fails reload", async function () {
    const payload = fixture(2);
    const io = new MemoryIo();
    const legacy = new LegacyStore(payload);
    const { root, options } = harness(io, legacy);
    io.files.set(
      io.join(root, LOCAL_STATE_CURRENT_FILE),
      encoder.encode("damaged"),
    );
    let prepared = false;
    options.prepare = async (value) => {
      prepared = true;
      return prepare(value);
    };

    const error = await assertRejects(() => migrateLegacyLocalState(options));
    assert.exists(error);
    assert.isFalse(prepared);
    assert.equal(legacy.userValues.size, LOCAL_STATE_COMPONENT_KEYS.length);
  });
});
