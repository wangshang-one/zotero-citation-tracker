import { assert } from "chai";
import {
  initializeMonitoringState,
  reloadMonitoringState,
  removeMonitoredPaperRef,
  removeMonitoredCollectionRefs,
  setPapersMonitored,
} from "../src/modules/monitoringState";
import {
  parseSyncBundleV2,
  serializeSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "../src/modules/syncBundleV2";
import { createZoteroObjectPath } from "../src/modules/syncPrimitives";
import { subscribeLocalSyncStateChanges } from "../src/modules/syncInvalidation";
import { subscribeToCitationUiChanges } from "../src/modules/citationUiInvalidation";
import { clearPref, getPref, setPref } from "../src/utils/prefs";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
// Zotero keys use its base-32 alphabet and deliberately exclude ambiguous
// characters such as 0 and 1.
const PAPER_KEY = "ABCD2345";
const COLLECTION_KEY = "EFGH6789";
const INITIAL_TIME = "2026-08-28T00:00:00.000Z";

function diagnosticError(phase: string, error: unknown): Error {
  const candidate = error as {
    name?: unknown;
    message?: unknown;
    stack?: unknown;
  };
  const result = new Error(
    `${phase}: ${String(candidate?.name || "Error")}: ${String(
      candidate?.message || error,
    )}${candidate?.stack ? `\n${String(candidate.stack)}` : ""}`,
  );
  Object.defineProperty(result, "message", { enumerable: true });
  return result;
}

function failTest(message: string): never {
  throw diagnosticError("assertion", message);
}

async function diagnosticStep<T>(
  phase: string,
  task: () => T | Promise<T>,
): Promise<T> {
  try {
    return await task();
  } catch (error) {
    throw diagnosticError(phase, error);
  }
}

describe("monitoring state", function () {
  const preferenceKeys = [
    "monitoredPapers",
    "monitoredCollections",
    "monitoringMigrationVersion",
    "syncCanonicalState",
    "syncDocumentId",
    "syncDeviceId",
    "syncLogicalClockState",
  ] as const;
  type PreferenceKey = (typeof preferenceKeys)[number];
  type PreferenceSnapshot = {
    [K in PreferenceKey]: K extends "monitoringMigrationVersion"
      ? number | undefined
      : string | undefined;
  };
  // getPref/setPref are overloaded per key, so a union key matches no single
  // overload. Read and write through one explicitly typed indirection.
  const readPreference = <K extends PreferenceKey>(
    key: K,
  ): PreferenceSnapshot[K] =>
    (getPref as (key: PreferenceKey) => PreferenceSnapshot[K])(key);
  const writePreference = <K extends PreferenceKey>(
    key: K,
    value: NonNullable<PreferenceSnapshot[K]>,
  ) =>
    (setPref as (key: PreferenceKey, value: string | number) => unknown)(
      key,
      value,
    );
  let previous: PreferenceSnapshot;
  let originalGetLibraryPath: typeof Zotero.URI.getLibraryPath;

  beforeEach(function () {
    originalGetLibraryPath = Zotero.URI.getLibraryPath;
    Zotero.URI.getLibraryPath = (libraryID) =>
      libraryID === Zotero.Libraries.userLibraryID
        ? "users/123"
        : originalGetLibraryPath.call(Zotero.URI, libraryID);
    previous = Object.fromEntries(
      preferenceKeys.map((key) => [key, readPreference(key)]),
    ) as typeof previous;
  });

  afterEach(async function () {
    try {
      for (const key of preferenceKeys) {
        if (key === "monitoringMigrationVersion") continue;
        const value = previous[key];
        if (value === undefined) clearPref(key);
        else writePreference(key, value);
      }
      setPref("monitoringMigrationVersion", 1);
      await diagnosticStep("restore monitoring state", () =>
        initializeMonitoringState(),
      );
      const previousMigrationVersion = previous.monitoringMigrationVersion;
      if (previousMigrationVersion === undefined) {
        clearPref("monitoringMigrationVersion");
      } else {
        writePreference("monitoringMigrationVersion", previousMigrationVersion);
      }
    } finally {
      Zotero.URI.getLibraryPath = originalGetLibraryPath;
    }
  });

  it("does not retain the historical synced-setting migration in business initialization", async function () {
    const originalGet = Zotero.SyncedSettings.get;
    const originalClear = Zotero.SyncedSettings.clear;
    let reads = 0;
    let clears = 0;

    Zotero.SyncedSettings.get = () => {
      reads += 1;
      return null;
    };
    Zotero.SyncedSettings.clear = async () => {
      clears += 1;
      return true;
    };
    try {
      await initializeMonitoringState();
      assert.equal(reads, 0);
      assert.equal(clears, 0);
    } finally {
      Zotero.SyncedSettings.get = originalGet;
      Zotero.SyncedSettings.clear = originalClear;
    }
  });

  it("does not overwrite malformed monitoring preferences", async function () {
    const damaged = '{"papers":[{"libraryID":"damaged"}]}';
    setPref("syncCanonicalState", "");
    setPref("monitoredPapers", damaged);
    setPref("monitoredCollections", '{"collections":[]}');
    assert.throws(
      () => reloadMonitoringState(),
      "damaged and was not overwritten",
    );

    let message = "";
    try {
      await setPapersMonitored(
        [
          {
            libraryID: Zotero.Libraries.userLibraryID,
            key: PAPER_KEY,
            getDisplayTitle: () => "Paper",
          } as Zotero.Item,
        ],
        true,
      );
    } catch (error) {
      message = String((error as Error).message || error);
    }

    assert.include(message, "damaged and was not overwritten");
    assert.equal(getPref("monitoredPapers"), damaged);
  });

  it("publishes a targeted monitoring change after updating the state cache", async function () {
    const libraryID = Zotero.Libraries.userLibraryID;
    setPref("syncCanonicalState", "");
    setPref("monitoredPapers", '{"papers":[]}');
    setPref("monitoredCollections", '{"collections":[]}');
    reloadMonitoringState();

    const changes: Array<{
      kind: string;
      targets?: readonly { libraryID: number; key: string }[];
    }> = [];
    const unsubscribe = subscribeToCitationUiChanges((change) => {
      changes.push(change);
    });
    try {
      await setPapersMonitored(
        [
          {
            libraryID,
            key: PAPER_KEY,
            isRegularItem: () => true,
            getDisplayTitle: () => "Paper",
          } as Zotero.Item,
        ],
        true,
      );
    } finally {
      unsubscribe();
    }

    assert.deepEqual(changes, [
      { kind: "monitoring", targets: [{ libraryID, key: PAPER_KEY }] },
    ]);
  });

  it("records canonical tombstones when stale monitor references are removed", async function () {
    await diagnosticStep("tombstone regression", async () => {
      const libraryID = Zotero.Libraries.userLibraryID;
      const libraryPath = Zotero.URI.getLibraryPath(libraryID);
      const paperPath = createZoteroObjectPath(libraryPath, "paper", PAPER_KEY);
      const collectionPath = createZoteroObjectPath(
        libraryPath,
        "collection",
        COLLECTION_KEY,
      );
      const canonical: CitationTrackerSyncBundleV2 = {
        format: "citation-tracker-canonical-bundle",
        schemaVersion: 2,
        document: {
          format: "citation-tracker-sync",
          schemaVersion: 2,
          documentId: DOCUMENT_ID,
          updatedAt: INITIAL_TIME,
          updatedBy: DEVICE_ID,
          maxSequence: 1,
          targets: {
            [paperPath]: {
              kind: "paper",
              monitored: true,
              stamp: { sequence: 1, deviceId: DEVICE_ID },
            },
            [collectionPath]: {
              kind: "collection",
              monitored: true,
              stamp: { sequence: 1, deviceId: DEVICE_ID },
            },
          },
          coverageRecords: {},
          citationManifests: {},
        },
        chunks: {},
      };

      setPref("syncDeviceId", DEVICE_ID);
      setPref("syncCanonicalState", serializeSyncBundleV2(canonical));
      setPref(
        "monitoredPapers",
        JSON.stringify({
          papers: [
            {
              libraryID,
              key: PAPER_KEY,
              title: "Unavailable paper",
              addedAt: INITIAL_TIME,
            },
          ],
        }),
      );
      setPref(
        "monitoredCollections",
        JSON.stringify({
          collections: [
            {
              libraryID,
              key: COLLECTION_KEY,
              name: "Unavailable collection",
              addedAt: INITIAL_TIME,
            },
          ],
        }),
      );
      await diagnosticStep("initialize tombstone state", () =>
        initializeMonitoringState(),
      );

      let invalidations = 0;
      const unsubscribe = subscribeLocalSyncStateChanges(() => {
        invalidations += 1;
      });
      try {
        await diagnosticStep("remove paper reference", () =>
          removeMonitoredPaperRef(libraryID, PAPER_KEY),
        );
        await diagnosticStep("remove collection reference", () =>
          removeMonitoredCollectionRefs([{ libraryID, key: COLLECTION_KEY }]),
        );
      } finally {
        unsubscribe();
      }

      const storedPapers = getPref("monitoredPapers");
      if (storedPapers !== '{"papers":[]}') {
        failTest(`Unexpected monitored papers: ${storedPapers}`);
      }
      const storedCollections = getPref("monitoredCollections");
      if (storedCollections !== '{"collections":[]}') {
        failTest(`Unexpected monitored collections: ${storedCollections}`);
      }
      const updated = parseSyncBundleV2(getPref("syncCanonicalState"));
      const paperTarget = updated.document.targets[paperPath];
      const collectionTarget = updated.document.targets[collectionPath];
      if (!paperTarget || paperTarget.monitored) {
        failTest(`Paper tombstone was not recorded for ${paperPath}.`);
      }
      if (!collectionTarget || collectionTarget.monitored) {
        failTest(
          `Collection tombstone was not recorded for ${collectionPath}.`,
        );
      }
      if (paperTarget.stamp.deviceId !== DEVICE_ID) {
        failTest("Paper tombstone used the wrong device ID.");
      }
      if (collectionTarget.stamp.deviceId !== DEVICE_ID) {
        failTest("Collection tombstone used the wrong device ID.");
      }
      if (invalidations !== 2) {
        failTest(`Expected 2 invalidations; received ${invalidations}.`);
      }
    });
  });
});
