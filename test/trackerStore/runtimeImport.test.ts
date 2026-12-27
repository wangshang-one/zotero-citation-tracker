/**
 * What a start of the runtime does with an old state. The tests of the runtime itself start
 * on a store (runtime.test.ts).
 */
import { assert } from "chai";
import {
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { getCitationStatusForItem } from "../../src/modules/citationState";
import { trackerStoreEnabled } from "../../src/utils/trackerStoreSwitch";
import type { RuntimeStart } from "../../src/modules/trackerStore/runtimeContract";
import {
  assertNothingInPlace,
  assertOldFiles,
  assertWritesNothing,
  DIRECT,
  pendingRecovery,
} from "../legacyImportFixtures";
import { openStore, PAPER_A, pathOf } from "../trackerStoreFixtures";
import {
  assertInitial,
  assertFresh,
  cleanupRuntime,
  deferred,
  fakeLibrary,
  otherStart,
  inert,
  running,
} from "./fixtures";
import { importFixture } from "./importFixture";

describe("tracker runtime startup and ownership", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;

  beforeEach(function () {
    library = fakeLibrary();
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
    }
  });

  it("imports before exposing reminders, and never starts empty after database loss", async function () {
    assert.isTrue(trackerStoreEnabled(), "trackerStoreEnabled() must be true");
    const f = await importFixture();
    const first = await running(f);
    await assertInitial(first);
    await assertFresh(f, first);
    assert.equal(f.loads, 1, "f.loads must equal 1");
    assert.isTrue(
      await IOUtils.exists(f.files.receipt),
      "await IOUtils.exists(f.files.receipt) must be true",
    );
    await stopTrackerRuntime();
    await IOUtils.remove(pathOf(f.files, "database"));
    let chosen = false;
    f.environment.choose = async (choice) => {
      chosen = true;
      assert.equal(
        choice.problem,
        "missing",
        'choice.problem must equal "missing"',
      );
      assert.equal(
        choice.restorable?.papers,
        2,
        "choice.restorable?.papers must equal 2",
      );
      assert.isTrue(
        choice.restorable?.complete,
        "choice.restorable?.complete must be true",
      );
      assert.isFalse(
        Boolean(trackerRuntime()?.projection.ready),
        "Boolean(trackerRuntime()?.projection.ready) must be false",
      );
      return "cancel";
    };
    await inert(f);
    assert.isTrue(chosen, "chosen must be true");
    assert.equal(f.loads, 1, "receipt avoids loading old state");
    assert.isFalse(
      await IOUtils.exists(pathOf(f.files, "database")),
      'await IOUtils.exists(pathOf(f.files, "database")) must be false',
    );
    await assertOldFiles(f.files);
  });

  it("refuses invalid old state without publishing or opening a store", async function () {
    const f = await importFixture(pendingRecovery());
    await inert(f);
    assert.lengthOf(f.notices, 1, "Expected lengthOf for f.notices, 1");
    const notice = f.notices[0];
    assert.equal(
      notice.kind,
      "import-failed",
      'notice.kind must equal "import-failed"',
    );
    if (notice.kind !== "import-failed")
      throw new Error("Expected import failure");
    assert.equal(
      notice.outcome.kind,
      "refused",
      'notice.outcome.kind must equal "refused"',
    );
    if (notice.outcome.kind !== "refused") throw new Error("Expected refusal");
    assert.equal(
      notice.outcome.reason,
      "recovery-pending",
      'notice.outcome.reason must equal "recovery-pending"',
    );
    await assertNothingInPlace(f.files, "refused");
  });

  it("does not open a converted store that fails independent comparison", async function () {
    const f = await importFixture();
    f.files.worker = {
      ...DIRECT,
      compare: async () => ["one reminder missing"],
    };
    await inert(f);
    assert.deepEqual(
      f.notices,
      [
        {
          kind: "import-failed",
          outcome: { kind: "different", differences: ["one reminder missing"] },
        },
      ],
      'f.notices must match [ { kind: "import-failed", outcome: { kind: "different", differences: ["one reminder missing"] }, }, ]',
    );
    await assertNothingInPlace(f.files, "different");
    f.files.worker = DIRECT;
    await stopTrackerRuntime();
    await assertInitial(await running(f));
  });

  it("leaves an unrecorded store untouched, even if its database is valid", async function () {
    const f = await importFixture();
    const store = await openStore(f.files);
    await store.write({ papers: [{ path: PAPER_A, monitored: true }] });
    await store.close();
    await assertWritesNothing(f.files, () => inert(f));
    assert.deepEqual(
      f.notices,
      [{ kind: "import-failed", outcome: { kind: "unrecorded-store" } }],
      'f.notices must match [ { kind: "import-failed", outcome: { kind: "unrecorded-store" } }, ]',
    );
    assert.equal(f.loads, 0, "f.loads must equal 0");
  });

  it("retries conversion after an import failure before publication", async function () {
    const f = await importFixture();
    f.files.onImportStep = async (step) => {
      if (step === "before-rename") throw new Error("injected import failure");
    };
    await inert(f);
    assert.equal(
      f.notices[0]?.kind,
      "import-failed",
      'f.notices[0]?.kind must equal "import-failed"',
    );
    await assertNothingInPlace(f.files, "failed import");
    await stopTrackerRuntime();
    f.files.onImportStep = undefined;
    await assertInitial(await running(f));
    assert.equal(f.loads, 2, "f.loads must equal 2");
  });

  it("resumes a published import after failure before its receipt without reading old state again", async function () {
    const f = await importFixture();
    f.files.onImportStep = async (step) => {
      if (step === "before-receipt") throw new Error("receipt failure");
    };
    await inert(f);
    assert.isTrue(
      await IOUtils.exists(pathOf(f.files, "database")),
      'await IOUtils.exists(pathOf(f.files, "database")) must be true',
    );
    assert.isFalse(
      await IOUtils.exists(f.files.receipt),
      "await IOUtils.exists(f.files.receipt) must be false",
    );
    await assertOldFiles(f.files);
    await stopTrackerRuntime();
    f.files.onImportStep = undefined;
    await assertInitial(await running(f));
    assert.equal(f.loads, 1, "f.loads must equal 1");
    assert.isTrue(
      await IOUtils.exists(f.files.receipt),
      "await IOUtils.exists(f.files.receipt) must be true",
    );
  });

  it("an independent second load cannot open a store during import or after publication", async function () {
    // Scaffold compiles each entry separately. This case requires another
    // entry's independently loaded runtime (e.g. runtimeCommands.test.ts).
    const startOther = otherStart();
    const f = await importFixture();
    const entered = deferred();
    const release = deferred();
    f.files.onImportStep = async (step) => {
      if (step === "before-rename") {
        entered.resolve();
        await release.promise;
      }
    };
    const start: Promise<RuntimeStart> = startTrackerRuntime(f.environment);
    try {
      await Promise.race([
        entered.promise,
        start.then(() => {
          throw new Error("Startup completed before the gate");
        }),
      ]);
      assert.isUndefined(
        getCitationStatusForItem(library.items[0]),
        "getCitationStatusForItem(library.items[0]) must be undefined",
      );
      const another = await importFixture(undefined, f.files);
      assert.equal(
        (await startOther(another.environment)).kind,
        "inert",
        '(await startOther(another.environment)).kind must equal "inert"',
      );
      assert.isEmpty(another.notices, "another.notices must be empty");
      assert.equal(another.loads, 0, "another.loads must equal 0");
      assert.isFalse(
        await IOUtils.exists(f.files.directory),
        "await IOUtils.exists(f.files.directory) must be false",
      );
      release.resolve();
      const first = await start;
      if (first.kind !== "running") throw new Error(first.reason);
      assert.equal(
        (await startOther(another.environment)).kind,
        "inert",
        '(await startOther(another.environment)).kind must equal "inert"',
      );
      assert.isEmpty(another.notices, "another.notices must be empty");
      assert.equal(another.loads, 0, "another.loads must equal 0");
      await assertInitial(first.runtime);
      await assertFresh(f, first.runtime);
    } finally {
      release.resolve();
      await start;
    }
  });
});
