import { assert } from "chai";
import {
  LocalStateWorkerClient,
  type LocalStateWorkerWindow,
} from "../../src/modules/localStateWorkerClient";
import { publishLocalStateGeneration } from "../../src/modules/localStateGenerationStore";
import { zoteroLocalStateGenerationIo } from "../../src/modules/localStateGenerationIo";
import { stopLocalStateService } from "../../src/modules/localStateService";
import { hasLocalStateRuntime } from "../../src/modules/localStateAccess";
import {
  loadTrackerLegacyState,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { EMPTY, importTest, pendingRecovery } from "../legacyImportFixtures";
import { filesOf } from "../trackerStoreFixtures";
import {
  assertInitial,
  cleanupRuntime,
  fakeLibrary,
  inert,
  running,
  settledValue,
} from "./fixtures";
import { importFixture, initialState } from "./importFixture";
import type { LegacyState } from "../../src/modules/trackerStore/legacyImportContract";

describe("actual legacy generation loading during tracker startup", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;
  let worker: LocalStateWorkerClient;
  let originalJoin: typeof PathUtils.join;

  beforeEach(function () {
    library = fakeLibrary();
    originalJoin = PathUtils.join;
    worker = new LocalStateWorkerClient(
      Zotero.getMainWindow() as unknown as LocalStateWorkerWindow,
    );
  });

  afterEach(async function () {
    try {
      await stopLocalStateService();
      await cleanupRuntime();
    } finally {
      PathUtils.join = originalJoin;
      worker.close();
      library.restore();
    }
  });

  async function validGeneration(state: LegacyState) {
    const files = await importTest(new Map());
    const io = {
      ...zoteroLocalStateGenerationIo,
      availableBytes: async () => undefined,
    };
    const id = "11111111-1111-4111-8111-111111111111";
    const { components } = await worker.prepare(state.payload);
    await publishLocalStateGeneration(
      {
        root: files.old,
        generationId: id,
        revision: 1,
        committedAt: "2026-09-01T00:00:00.000Z",
        parentGenerationId: null,
        migrationSourceHash: "a".repeat(64),
        components,
      },
      io,
      worker.componentVerifier(),
    );
    const before = await filesOf(files.old);
    // Even an erroneous call to the default writable service must touch
    // only this fixture rather than the scaffold's profile generations.
    PathUtils.join = ((...parts: string[]) =>
      parts[1] === "citation-tracker" && parts[2] === "local-state-v1"
        ? originalJoin(files.old, ...parts.slice(3))
        : originalJoin(...parts)) as typeof originalJoin;
    const f = await importFixture(state, files);
    // The same production loader used by the RuntimeEnvironment in hooks,
    // with only its root and real worker supplied by the test.
    f.environment.loadLegacyState = async () => {
      f.loads++;
      const loaded: LegacyState = await loadTrackerLegacyState(
        files.old,
        worker,
      );
      assert.equal(loaded.generationId, id);
      assert.equal(loaded.revision, 1);
      assert.deepEqual(loaded.payload, state.payload);
      assert.deepEqual(loaded.libraries, { "1": "users/7" });
      assert.isFalse(
        hasLocalStateRuntime(),
        "read-only loading must not install the writable service",
      );
      return loaded;
    };
    f.environment.importer.worker = worker.legacyImport();
    return {
      f,
      async unchanged() {
        const after = await filesOf(files.old);
        after.delete(PathUtils.filename(files.receipt));
        assert.deepEqual(
          [...after].sort(),
          [...before].sort(),
          "every generation and pointer keeps its exact bytes",
        );
        assert.isFalse(hasLocalStateRuntime());
      },
    };
  }

  it("imports real verified generation bytes without starting the writable service", async function () {
    const { f, unchanged } = await validGeneration(initialState());
    await assertInitial(await running(f));
    assert.equal(f.loads, 1);
    assert.isTrue(await IOUtils.exists(f.files.receipt));
    await unchanged();
  });

  it("refuses a verified recovery-pending generation without rewriting its bytes", async function () {
    const { f, unchanged } = await validGeneration(pendingRecovery());
    await inert(f);
    assert.equal(f.loads, 1);
    const notice = f.notices[0];
    assert.equal(notice.kind, "import-failed");
    if (notice.kind !== "import-failed")
      throw new Error("Expected import refusal");
    assert.equal(notice.outcome.kind, "refused");
    if (notice.outcome.kind !== "refused")
      throw new Error("Expected import refusal");
    assert.equal(notice.outcome.reason, "recovery-pending");
    assert.isFalse(await IOUtils.exists(f.files.directory));
    assert.isFalse(await IOUtils.exists(f.files.receipt));
    await unchanged();
  });

  it("a fresh install without a legacy directory opens an empty store and writes its receipt", async function () {
    const files = await importTest(new Map());
    assert.isFalse(await IOUtils.exists(files.old));
    // Supply the exact empty generation identity returned by the fresh-profile
    // loader. No native profile preferences are involved in this fixture.
    const f = await importFixture(
      { ...EMPTY.state, generationId: null, revision: 0 },
      files,
    );
    f.environment.importer.worker = worker.legacyImport();
    const runtime = await running(f);
    assert.isEmpty(settledValue(runtime.projection.summaries()));
    assert.isTrue(await IOUtils.exists(files.receipt));
    await stopTrackerRuntime();
    await running(f);
    assert.equal(f.loads, 1, "the receipt prevents a second import");
  });
});
