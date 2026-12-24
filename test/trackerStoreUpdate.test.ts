/**
 * C6.9: the plugin is updated inside a running Zotero. The plugin of before still writes,
 * and its synchronization brings a result, when Zotero ends it and starts the new one.
 * It stands in the default suite, because the old synchronization refuses to run under
 * the build switch.
 */
import { assert } from "chai";
import { zoteroLocalStateGenerationIo } from "../src/modules/localStateGenerationIo";
import {
  LOCAL_STATE_CURRENT_FILE,
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  LOCAL_STATE_MANIFEST_FILE,
} from "../src/modules/localStateGenerationStore";
import {
  startLocalStateService,
  stopLocalStateService,
} from "../src/modules/localStateService";
import { readLocalStateSnapshot } from "../src/modules/localStateAccess";
import { config } from "../package.json";
import { monitorPapers } from "../src/modules/monitoredPapers";
import { zoteroSyncApplyResolver } from "../src/modules/syncApply";
import {
  applySyncImportPreviewV2,
  buildSyncApplyPlanV2,
  currentSyncApplyPreferencesV2,
} from "../src/modules/syncApplyV2";
import { parseSyncBundleV2 } from "../src/modules/syncBundleV2";
import { stopTrackerRuntime } from "../src/modules/trackerStore/runtime";
import { day, DEVICE, oldState } from "./legacyImportFixtures";
import {
  cleanupRuntime,
  deferred,
  fakeLibrary,
  running,
  settledValue,
} from "./trackerStore/fixtures";
import { OldGeneration } from "./trackerStore/oldGeneration";
import { PAPER_A, PAPER_B } from "./trackerStoreFixtures";

const HISTORY = {
  ...{ seed: "W9001", start: day(1), check: day(9), count: 2 },
  ...{ read: ["W1"], unread: ["W2"] },
};
/** One paper with an unread citation, synchronized in the old way. */
const before = () =>
  oldState({
    papers: [{ libraryID: 1, key: "AAAA1111", addedAt: day(1) }],
    histories: [{ libraryID: 1, key: "AAAA1111", ...HISTORY }],
    canonical: {
      targets: { [PAPER_A]: { monitored: true, sequence: 11 } },
      histories: { [PAPER_A]: HISTORY },
    },
  });

describe("C6.9 the plugin is updated inside a running Zotero", function () {
  this.timeout(60_000);
  const { write } = zoteroLocalStateGenerationIo;
  let library: ReturnType<typeof fakeLibrary>;
  let old: OldGeneration;

  /** Also after a case that failed: the old service ends only after its writes. */
  const held: (() => void)[] = [];

  beforeEach(async function () {
    library = fakeLibrary();
    library.prefs.set(`${config.prefsPrefix}.monitoringMigrationVersion`, 99);
    library.prefs.set(`${config.prefsPrefix}.syncDeviceId`, DEVICE);
    old = await OldGeneration.create(before());
  });

  afterEach(async function () {
    zoteroLocalStateGenerationIo.write = write;
    for (const release of held.splice(0)) release();
    try {
      await stopLocalStateService();
      await cleanupRuntime();
    } finally {
      old.end();
      library.restore();
    }
  });

  /** The old plugin's writes of the files of this name, or of all, wait until they are
   * released. */
  const holdWrite = (name = "") => {
    const [entered, release] = [deferred(), deferred()];
    held.push(release.resolve);
    zoteroLocalStateGenerationIo.write = async (...values) => {
      if (!values[0].endsWith(name)) return write(...values);
      entered.resolve();
      await release.promise;
      return write(...values);
    };
    return { entered: entered.promise, release: () => release.resolve() };
  };

  /** A result of the old synchronization: another computer has read W2. */
  const synchronize = () => {
    const current = currentSyncApplyPreferencesV2();
    const state = oldState({
      canonical: {
        targets: { [PAPER_A]: { monitored: true, sequence: 11 } },
        histories: {
          [PAPER_A]: { ...HISTORY, read: ["W1", "W2"], unread: [] },
        },
      },
    });
    const merged = parseSyncBundleV2(state.payload.syncCanonicalState);
    return applySyncImportPreviewV2(
      buildSyncApplyPlanV2({ merged }, current, zoteroSyncApplyResolver),
    );
  };

  const imported = async () => {
    const runtime = await running(old.f);
    const summary = (path: string) =>
      settledValue(runtime.projection.summary(path));
    return {
      unread: summary(PAPER_A)?.unreadCount,
      monitored: [PAPER_A, PAPER_B].filter((path) => summary(path)?.monitored),
    };
  };

  // Faults: an import that reads a generation of before the last one; an old write or
  // the result of an old synchronization that the update drops.
  it("imports what the old plugin had under way when it was ended", async function () {
    await startLocalStateService();
    const holding = holdWrite();
    const synchronizing = synchronize();
    await holding.entered;
    const click = monitorPapers([library.items[1]]);
    let ended = false;
    // Zotero waits for the end of the old plugin before it starts the new one.
    const ending = stopLocalStateService().then(() => (ended = true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.isFalse(ended, "the old plugin ends after its writes");
    holding.release();
    await Promise.all([synchronizing, click, ending]);
    await old.remember();
    assert.deepEqual(await imported(), {
      unread: 0,
      monitored: [PAPER_A, PAPER_B],
    });
    await old.assertUntouched("the import only reads");
  });

  // Fault: an import that takes the newest generation on the disk for the state. That one
  // is complete here, but the pointer, which commits it, does not name it yet.
  it("imports the last committed state beside a write that never ended", async function () {
    await startLocalStateService();
    await synchronize();
    const revision = readLocalStateSnapshot()!.revision;
    const generations = PathUtils.join(
      old.root,
      LOCAL_STATE_GENERATIONS_DIRECTORY,
    );
    const before = await IOUtils.getChildren(generations);
    const holding = holdWrite(LOCAL_STATE_CURRENT_FILE);
    const click = monitorPapers([library.items[1]]);
    await holding.entered;
    const written = (await IOUtils.getChildren(generations)).filter(
      (one) => !before.includes(one),
    );
    assert.lengthOf(written, 1, "the next generation is on the disk");
    assert.isTrue(
      await IOUtils.exists(
        PathUtils.join(written[0], LOCAL_STATE_MANIFEST_FILE),
      ),
    );
    assert.deepEqual(await imported(), { unread: 0, monitored: [PAPER_A] });
    await stopTrackerRuntime();
    assert.equal(readLocalStateSnapshot()!.revision, revision);
    holding.release();
    await click;
  });
});
