import { assert } from "chai";
import { fixture } from "../artifacts/local-state-stage-a/fixture";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "../src/modules/localStateFiles";
import { LocalStateFileValidationError } from "../src/modules/localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  LocalStateGenerationError,
  publishLocalStateGeneration,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import {
  isRecoverableLocalStateGenerationFailure,
  LocalStatePreviousGenerationRecoveryRequiredError,
  openLocalStateRuntime,
  type LocalStateRuntimeWorker,
} from "../src/modules/localStateRuntime";
import { validateLocalStatePayload } from "../src/modules/localStatePayloadValidation";
import { sha256Hex } from "../src/modules/syncHash";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

class MemoryIo implements LocalStateGenerationIo {
  readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly directories = new Set<string>();
  failPointer: "before" | "after" | undefined;
  async listDirectory(path: string): Promise<string[]> {
    return [...this.directories].filter(
      (entry) =>
        entry.startsWith(`${path}/`) &&
        !entry.slice(path.length + 1).includes("/"),
    );
  }
  async removeDirectory(path: string): Promise<void> {
    for (const entry of this.files.keys())
      if (entry.startsWith(`${path}/`)) this.files.delete(entry);
    this.directories.delete(path);
  }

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
    const value = this.files.get(path);
    if (!value) throw new Error(`Missing test file '${path}'.`);
    return value.slice();
  }

  async write(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    _options: { tmpPath: string; flush: true },
  ): Promise<void> {
    if (
      path.endsWith(`/${LOCAL_STATE_CURRENT_FILE}`) &&
      this.failPointer === "before"
    )
      throw new Error("interrupted before pointer replacement");
    this.files.set(path, bytes.slice());
    if (
      path.endsWith(`/${LOCAL_STATE_CURRENT_FILE}`) &&
      this.failPointer === "after"
    )
      throw new Error("interrupted after pointer replacement");
  }
}

function prepared(payload: LocalStatePayload): PreparedLocalStateComponents {
  return Object.fromEntries(
    LOCAL_STATE_COMPONENT_KEYS.map((key) => {
      const bytes = encoder.encode(payload[key]);
      return [key, { bytes, sha256: sha256Hex(payload[key]) }];
    }),
  ) as PreparedLocalStateComponents;
}

function verifier() {
  return {
    async verify(
      key: LocalStateComponentKey,
      bytes: Uint8Array<ArrayBuffer>,
      expected: { sha256: string },
    ) {
      assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256, key);
    },
  };
}

class MemoryWorker implements LocalStateRuntimeWorker {
  private loading: Partial<LocalStatePayload> | undefined;

  async ping(): Promise<void> {}

  async prepare(payload: LocalStatePayload) {
    validateLocalStatePayload(payload);
    return { components: prepared(payload) };
  }

  componentVerifier() {
    return verifier();
  }

  async beginLoad(): Promise<void> {
    this.loading = {};
  }

  async loadComponent(
    key: LocalStateComponentKey,
    bytes: Uint8Array<ArrayBuffer>,
    expected: { sha256: string },
  ): Promise<void> {
    await verifier().verify(key, bytes, expected);
    this.loading![key] = decoder.decode(bytes);
  }

  async finishLoad() {
    const payload = this.loading as LocalStatePayload;
    this.loading = undefined;
    return { payload, summary: validateLocalStatePayload(payload) };
  }

  async abortLoad(): Promise<void> {
    this.loading = undefined;
  }

  close(): void {}
}

async function publish(
  io: MemoryIo,
  root: string,
  generationId: string,
  revision: number,
  parentGenerationId: string | null,
  payload: LocalStatePayload,
): Promise<void> {
  await publishLocalStateGeneration(
    {
      root,
      generationId,
      revision,
      committedAt: `2026-09-07T00:00:0${revision}.000Z`,
      parentGenerationId,
      migrationSourceHash: null,
      components: prepared(payload),
    },
    io,
    verifier(),
  );
}

describe("local state generation recovery policy", function () {
  for (const interrupted of [
    "before",
    "after",
    "missing-backup",
    "damaged-backup",
  ] as const) {
    it(`reopens the committed generation after interruption ${interrupted} pointer replacement`, async function () {
      const root = "/profile/restart";
      const io = new MemoryIo();
      const first = fixture(0),
        second = fixture(1),
        third = fixture(2);
      await publish(io, root, FIRST, 1, null, first);
      await publish(io, root, SECOND, 2, FIRST, second);
      io.failPointer = interrupted === "after" ? "after" : "before";
      let failure: unknown;
      try {
        await publish(io, root, THIRD, 3, SECOND, third);
      } catch (error) {
        failure = error;
      }
      assert.instanceOf(failure, Error);
      io.failPointer = undefined;
      const backupPath = io.join(root, "current.previous.json");
      if (interrupted === "missing-backup") io.files.delete(backupPath);
      if (interrupted === "damaged-backup")
        io.files.set(backupPath, encoder.encode("{damaged"));
      const preservedFiles = [...io.files].map(([path, bytes]) => [
        path,
        [...bytes],
      ]);
      const pointerBefore = await io.read(
        io.join(root, LOCAL_STATE_CURRENT_FILE),
      );
      const options = {
        root,
        io,
        legacy: {
          read: (_key: LocalStateComponentKey) => "",
          hasUserValue: (_key: LocalStateComponentKey) => false,
          clear: (_key: LocalStateComponentKey) => undefined,
        },
        createGenerationId: () => "44444444-4444-4444-8444-444444444444",
        now: () => "2026-09-07T00:00:04.000Z",
        log: () => {
          throw new Error("diagnostic unavailable");
        },
      };
      for (let restart = 0; restart < 2; restart++) {
        const runtime = await openLocalStateRuntime({
          ...options,
          worker: new MemoryWorker(),
        });
        assert.equal(
          runtime.readSnapshot().revision,
          interrupted === "after" ? 3 : 2,
        );
        assert.deepEqual(
          runtime.readSnapshot().payload,
          interrupted === "after" ? third : second,
        );
        assert.deepEqual(
          await io.read(io.join(root, LOCAL_STATE_CURRENT_FILE)),
          pointerBefore,
        );
        if (interrupted !== "after") {
          assert.isTrue(await io.exists(io.join(root, "generations", THIRD)));
          assert.deepEqual(
            [...io.files].map(([path, bytes]) => [path, [...bytes]]),
            preservedFiles,
          );
        }
        await runtime.close();
      }
      const resumed = await openLocalStateRuntime({
        ...options,
        worker: new MemoryWorker(),
      });
      const next = fixture(3);
      const result = await resumed.transact(() => next);
      assert.equal(result.snapshot.revision, interrupted === "after" ? 4 : 3);
      await resumed.close();
      const reopened = await openLocalStateRuntime({
        ...options,
        worker: new MemoryWorker(),
      });
      assert.deepEqual(reopened.readSnapshot().payload, next);
      assert.equal(reopened.readSnapshot().revision, result.snapshot.revision);
      await reopened.close();
    });
  }

  it("allows fallback only for verified structural or integrity damage", function () {
    assert.isTrue(
      isRecoverableLocalStateGenerationFailure(
        new LocalStateFileValidationError("invalid pointer"),
      ),
    );
    assert.isTrue(
      isRecoverableLocalStateGenerationFailure(
        new LocalStateGenerationError("missing component"),
      ),
    );
    const integrity = new Error("digest mismatch");
    integrity.name = "LocalStateComponentIntegrityError";
    assert.isTrue(isRecoverableLocalStateGenerationFailure(integrity));
  });

  it("does not downgrade future formats or react to transient failures", function () {
    assert.isFalse(
      isRecoverableLocalStateGenerationFailure(
        new LocalStateFileValidationError(
          "future storage version",
          "unsupported-version",
        ),
      ),
    );
    assert.isFalse(
      isRecoverableLocalStateGenerationFailure(new Error("worker timed out")),
    );
  });

  it("preserves a damaged current pointer until previous recovery is explicit", async function () {
    const root = "/profile/citation-tracker/local-state-v1";
    const io = new MemoryIo();
    const first = fixture(1);
    const second = fixture(2);
    await publish(io, root, FIRST, 1, null, first);
    await publish(io, root, SECOND, 2, FIRST, second);
    const currentPath = io.join(root, LOCAL_STATE_CURRENT_FILE);
    const damaged = encoder.encode("{damaged");
    io.files.set(currentPath, damaged);

    const options = {
      root,
      io,
      legacy: {
        read: (_key: LocalStateComponentKey) => "",
        hasUserValue: (_key: LocalStateComponentKey) => false,
        clear: (_key: LocalStateComponentKey) => undefined,
      },
      createGenerationId: () => "33333333-3333-4333-8333-333333333333",
      now: () => "2026-09-07T00:00:03.000Z",
    };

    let error: unknown;
    try {
      await openLocalStateRuntime({ ...options, worker: new MemoryWorker() });
    } catch (cause) {
      error = cause;
    }
    assert.instanceOf(error, LocalStatePreviousGenerationRecoveryRequiredError);
    assert.equal(
      (error as LocalStatePreviousGenerationRecoveryRequiredError)
        .previousRevision,
      1,
    );
    assert.equal(
      (error as LocalStatePreviousGenerationRecoveryRequiredError)
        .previousCommittedAt,
      "2026-09-07T00:00:01.000Z",
    );
    assert.deepEqual(await io.read(currentPath), damaged);

    const runtime = await openLocalStateRuntime({
      ...options,
      worker: new MemoryWorker(),
      allowPreviousRecovery: true,
    });
    assert.equal(runtime.readSnapshot().revision, 1);
    assert.deepEqual(runtime.readSnapshot().payload, first);
    await runtime.close();
  });
});
