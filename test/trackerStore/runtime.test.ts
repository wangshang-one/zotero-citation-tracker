import { assert } from "chai";
import {
  productionRuntimeEnvironment,
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { getCitationStatusForItem } from "../../src/modules/citationState";
import { trackerStoreEnabled } from "../../src/utils/trackerStoreSwitch";
import type {
  RuntimeNotice,
  RuntimeStart,
} from "../../src/modules/trackerStore/runtimeContract";
import type { TrackerStore } from "../../src/modules/trackerStore/contract";
import { assertRejects } from "../assertRejects";
import { pluginInstance } from "../pluginInstance";
import { watchForSecrets } from "../settingsPage";
import { Prompts } from "./prompts";
import { oldState, day } from "../legacyImportFixtures";
import { activeTrackerRuntime } from "../../src/modules/trackerStoreAccess";
import {
  assertNothingInPlace,
  assertOldFiles,
  assertWritesNothing,
  DIRECT,
  killedNow,
  pendingRecovery,
} from "../legacyImportFixtures";
import {
  expectStopped,
  open,
  openStore,
  PAPER_A,
  pathOf,
  withConnection,
} from "../trackerStoreFixtures";
import {
  assertInitial,
  assertFresh,
  cleanupRuntime,
  deferred,
  fixture,
  fakeLibrary,
  otherStart,
  inert,
  running,
  a,
  b,
  initialState,
  settledValue,
} from "./fixtures";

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
    const f = await fixture();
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

  it("T2 schema 1 without known requires the damaged-store choice", async function () {
    const f = await fixture();
    await running(f);
    await stopTrackerRuntime();
    // Re-create the schema left by a previous development build. Both
    // durable copies lack the column so neither can silently replace it.
    for (const file of ["database", "copy"] as const) {
      await withConnection(pathOf(f.files, file), async (db) => {
        const columns = await db.execute("PRAGMA table_info(papers)");
        if (columns.some((row) => row.getResultByIndex(1) === "known"))
          await db.execute("ALTER TABLE papers DROP COLUMN known");
      });
    }
    let chosen = false;
    const before = await IOUtils.read(pathOf(f.files, "database"));
    f.environment.choose = async (choice) => {
      chosen = true;
      assert.equal(
        choice.problem,
        "damaged",
        'choice.problem must equal "damaged"',
      );
      return "cancel";
    };
    await inert(f);
    assert.isTrue(chosen, "chosen must be true");
    assert.equal(f.loads, 1, "f.loads must equal 1");
    assert.deepEqual(
      await IOUtils.read(pathOf(f.files, "database")),
      before,
      'await IOUtils.read(pathOf(f.files, "database")) must match before',
    );
  });

  it("a receipt without any store folder still requires a loss choice", async function () {
    const f = await fixture();
    await running(f);
    await stopTrackerRuntime();
    assert.isTrue(
      await IOUtils.exists(f.files.receipt),
      "await IOUtils.exists(f.files.receipt) must be true",
    );
    // Fixture-owned directory: remove the database, copy and log together.
    await IOUtils.remove(f.files.directory, { recursive: true });
    let choiceSeen = false;
    f.environment.choose = async (opening) => {
      choiceSeen = true;
      assert.equal(
        opening.problem,
        "missing",
        'opening.problem must equal "missing"',
      );
      assert.isUndefined(
        opening.restorable,
        "opening.restorable must be undefined",
      );
      return "cancel";
    };
    await inert(f);
    assert.isTrue(choiceSeen, "choiceSeen must be true");
    assert.equal(f.loads, 1, "f.loads must equal 1");
    assert.isFalse(
      await IOUtils.exists(pathOf(f.files, "database")),
      'await IOUtils.exists(pathOf(f.files, "database")) must be false',
    );
    await assertOldFiles(f.files);
  });

  it("refuses invalid old state without publishing or opening a store", async function () {
    const f = await fixture(pendingRecovery());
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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

  it("cancels an unanswered loss choice on shutdown and releases its claim", async function () {
    const f = await fixture();
    await running(f);
    await stopTrackerRuntime();
    await IOUtils.remove(pathOf(f.files, "database"));
    const entered = deferred();
    const answer = deferred();
    f.environment.choose = async () => {
      entered.resolve();
      await answer.promise;
      return "empty";
    };
    const start: Promise<RuntimeStart> = startTrackerRuntime(f.environment);
    try {
      await Promise.race([
        entered.promise,
        start.then(() => {
          throw new Error("Startup completed before the gate");
        }),
      ]);
      await stopTrackerRuntime();
      assert.equal(
        (await start).kind,
        "inert",
        '(await start).kind must equal "inert"',
      );
      assert.isFalse(
        await IOUtils.exists(pathOf(f.files, "database")),
        'await IOUtils.exists(pathOf(f.files, "database")) must be false',
      );
      f.environment.choose = async () => "restore";
      const restored = await running(f);
      answer.resolve();
      await assertInitial(restored);
      await assertFresh(f, restored);
    } finally {
      answer.resolve();
    }
  });

  it("an independent second load cannot open a store during import or after publication", async function () {
    // Scaffold compiles each entry separately. This case requires another
    // entry's independently loaded runtime (e.g. runtimeCommands.test.ts).
    const startOther = otherStart();
    const f = await fixture();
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
      const another = await fixture(undefined, f.files);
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

  it("a second opening while running cannot claim the store or erase reminders", async function () {
    const f = await fixture();
    const runtime = await running(f);
    expectStopped(
      await open(f.files, { expectExisting: true }),
      "already-open",
    );
    await assertInitial(runtime);
    await stopTrackerRuntime();
    await assertInitial(await running(f));
  });

  it("acknowledged mark survives a killed process and restarts without reimport", async function () {
    const f = await fixture();
    const runtime = await running(f);
    assert.isTrue(
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
      'await runtime.mark({ paper: PAPER_A, work: "W2", read: true }) must be true',
    );
    const copy = await killedNow(f.files);
    await stopTrackerRuntime();
    const restarted = await fixture(undefined, copy);
    const after = await running(restarted);
    assert.equal(restarted.loads, 0, "restarted.loads must equal 0");
    assert.equal(
      settledValue(after.projection.summary(PAPER_A))?.unreadCount,
      0,
      "after.projection.summary(PAPER_A)?.unreadCount must equal 0",
    );
    assert.isFalse(
      settledValue(await after.citations(PAPER_A)).find((c) => c.work === "W2")
        ?.unread,
      '(await after.citations(PAPER_A)).find((c) => c.work === "W2")?.unread must be false',
    );
    await assertFresh(restarted, after);
  });

  for (const stopped of [false, true]) {
    it(`suspends the projection when ${stopped ? "the stopped store reload" : "a committed write refresh"} fails`, async function () {
      const f = await fixture();
      let failReads = false;
      // Inject only read failures on the actual acquired store. Its transaction,
      // durability, affected paths and lifecycle remain real.
      f.environment.onStoreOpened = (store: TrackerStore) => {
        const paper = store.paper.bind(store);
        const summaries = store.summaries.bind(store);
        store.paper = async (path) => {
          if (failReads) throw new Error("injected summary refresh failure");
          return paper(path);
        };
        store.summaries = async () => {
          if (failReads) throw new Error("injected summary reload failure");
          return summaries();
        };
      };
      const runtime = await running(f);
      failReads = true;
      if (stopped)
        f.files.onStep = async (step) => {
          if (step === "after-commit")
            throw new Error("injected stop after commit");
        };
      await assertRejects(() =>
        runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
      );
      assert.equal(
        runtime.stopped,
        stopped,
        "runtime.stopped must equal stopped",
      );
      assert.isFalse(
        runtime.projection.ready,
        "runtime.projection.ready must be false",
      );
      assert.isUndefined(
        activeTrackerRuntime(),
        "activeTrackerRuntime() must be undefined",
      );
      assert.isUndefined(
        getCitationStatusForItem(library.items[0]),
        "getCitationStatusForItem(library.items[0]) must be undefined",
      );
      await assertRejects(() =>
        runtime.mark({ paper: PAPER_A, work: "W2", read: false }),
      );
      failReads = false;
      f.files.onStep = undefined;
      await stopTrackerRuntime();
      const reopened = await running(f);
      assert.equal(
        settledValue(reopened.projection.summary(PAPER_A))?.unreadCount,
        0,
        "reopened.projection.summary(PAPER_A)?.unreadCount must equal 0",
      );
      await assertFresh(f, reopened);
    });
  }

  for (const failure of ["move", "projection"] as const) {
    it(`releases an acquired store on failed startup ${failure} and permits immediate retry`, async function () {
      const local = "users/local/LOCAL123";
      const getKey = Zotero.Users.getLocalUserKey;
      const getPath = Zotero.URI.getLibraryPath;
      Zotero.Users.getLocalUserKey = (() => "LOCAL123") as typeof getKey;
      if (failure === "projection")
        Zotero.URI.getLibraryPath = (() => local) as typeof getPath;
      const state = initialState();
      state.libraries = { "1": local };
      const f = await fixture(state);
      let acquired: TrackerStore | undefined;
      f.environment.onStoreOpened = (store: TrackerStore) => {
        acquired = store;
        if (failure === "move") {
          store.moveLibrary = async () => {
            throw new Error("injected move failure");
          };
        } else {
          store.summaries = async () => {
            throw new Error("injected startup read failure");
          };
        }
      };
      try {
        await inert(f);
        assert.exists(acquired, "acquired must exist");
        assert.isUndefined(
          activeTrackerRuntime(),
          "activeTrackerRuntime() must be undefined",
        );
        assert.isUndefined(
          getCitationStatusForItem(library.items[0]),
          "getCitationStatusForItem(library.items[0]) must be undefined",
        );
        assert.isTrue(
          f.notices.some((notice) => notice.kind === "store-stopped"),
          'f.notices.some((notice) => notice.kind === "store-stopped") must be true',
        );
        f.environment.onStoreOpened = undefined;
        Zotero.URI.getLibraryPath = getPath;
        // No explicit stop between the failed startup and retry.
        const runtime = await running(f);
        await assertInitial(runtime);
      } finally {
        await stopTrackerRuntime();
        await acquired?.close();
        Zotero.Users.getLocalUserKey = getKey;
        Zotero.URI.getLibraryPath = getPath;
      }
    });
  }

  it("tells of an opening that fails after its checks, and the next start opens", async function () {
    const f = await fixture();
    await running(f);
    await stopTrackerRuntime();
    assert.deepEqual(f.notices, []);
    f.files.onStep = async (at) => {
      if (at === "before-copy") throw new Error("injected disk failure");
    };
    const log = watchForSecrets();
    try {
      await inert(f);
      assert.isNotEmpty(log.holds("injected disk failure"), "the first cause");
    } finally {
      log.end();
    }
    assert.deepEqual(f.notices, [{ kind: "store-stopped", reason: "failed" }]);
    f.files.onStep = undefined;
    await assertInitial(await running(f));
  });

  it("tells of data from a newer version, and keeps the code for the log", async function () {
    const f = await fixture();
    await running(f);
    await stopTrackerRuntime();
    await withConnection(pathOf(f.files, "database"), async (db) => {
      await db.execute("PRAGMA user_version = 99");
    });
    const log = watchForSecrets();
    try {
      await inert(f);
      assert.isNotEmpty(log.holds("not opened: newer-schema"));
    } finally {
      log.end();
    }
    assert.deepEqual(f.notices, [
      { kind: "store-stopped", reason: "newer-schema" },
    ]);
  });

  // Faults: a code in the message, or the name of a text that does not exist; "your data
  // was not changed" after a failure that may have changed something.
  it("tells the user in words why the store is not open", function () {
    type Reason = Extract<RuntimeNotice, { kind: "store-stopped" }>["reason"];
    const reasons: Record<Reason, { unchanged: boolean }> = {
      "newer-schema": { unchanged: true },
      "already-open": { unchanged: true },
      locked: { unchanged: true },
      "no-access": { unchanged: true },
      "disk-full": { unchanged: true },
      "io-error": { unchanged: true },
      failed: { unchanged: false },
    };
    const globals = globalThis as unknown as Record<string, unknown>;
    const { addon } = globals;
    globals.addon = pluginInstance();
    const prompts = new Prompts(() => 1);
    const { environment, dispose } = productionRuntimeEnvironment();
    try {
      for (const [reason, { unchanged }] of Object.entries(reasons)) {
        environment.notify({ kind: "store-stopped", reason: reason as Reason });
        const text = prompts.alerts.pop() ?? "";
        assert.include(text, "Zotero Citation Tracker", reason);
        assert.notInclude(text, "tracker-store", reason);
        if (reason.includes("-")) assert.notInclude(text, reason);
        assert.equal(/not changed/.test(text), unchanged, reason);
      }
    } finally {
      dispose();
      prompts.end();
      globals.addon = addon;
    }
  });

  for (const how of ["fails", "finds the file locked"] as const)
    it(`says nothing of an opening that ${how} while the plugin stops`, async function () {
      const f = await fixture();
      await running(f);
      await stopTrackerRuntime();
      let stopped: Promise<void> | undefined;
      const { randomId } = f.files;
      if (how === "fails")
        f.files.onStep = async (at) => {
          if (at !== "before-copy") return;
          stopped = stopTrackerRuntime();
          throw new Error("injected disk failure");
        };
      // Asked for first where the gate copies the database to examine it.
      else
        f.files.randomId = () => {
          stopped = stopTrackerRuntime();
          throw new Error("database is locked");
        };
      const start = await startTrackerRuntime(f.environment);
      assert.deepEqual(start, {
        kind: "inert",
        reason: how === "fails" ? "opening-failed" : "locked",
      });
      await stopped;
      assert.exists(stopped, "the plugin must have stopped meanwhile");
      assert.deepEqual(f.notices, []);
      f.files.onStep = undefined;
      f.files.randomId = randomId;
      await assertInitial(await running(f));
    });

  it("moves the local-library papers and monitored collection before exposing the first projection", async function () {
    const getKey = Zotero.Users.getLocalUserKey;
    Zotero.Users.getLocalUserKey = (() => "LOCAL123") as typeof getKey;
    try {
      const state = oldState({
        libraries: { "1": "users/local/LOCAL123" },
        papers: [a, b].map((item) => ({
          libraryID: 1,
          key: item.key,
          addedAt: day(1),
        })),
        histories: [a, b].map((item, index) => ({
          libraryID: 1,
          key: item.key,
          seed: `W900${index + 1}`,
          start: day(1),
          check: day(2),
          read: ["W1"],
          unread: ["W2"],
        })),
        collections: [{ libraryID: 1, key: "CCCC3333", addedAt: day(1) }],
      });
      const f = await fixture(state);
      const runtime = await running(f);
      await assertInitial(runtime);
      assert.deepEqual(
        settledValue(runtime.projection.collections()),
        [{ path: "users/7/collections/CCCC3333", monitored: true }],
        'runtime.projection.collections() must match [ { path: "users/7/collections/CCCC3333", monitored: true }, ]',
      );
      assert.isFalse(
        settledValue(runtime.projection.summaries()).some((row) =>
          row.path.startsWith("users/local/"),
        ),
        'runtime.projection .summaries() .some((row) => row.path.startsWith("users/local/")) must be false',
      );
      await assertFresh(f, runtime);
    } finally {
      Zotero.Users.getLocalUserKey = getKey;
    }
  });
});
