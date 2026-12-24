import { assert } from "chai";
import {
  convertLocalStateToSyncPreviewV2,
  type LocalSyncStateSnapshotV2,
} from "../src/modules/syncConversionV2";
import { materializeSyncCitationsV2 } from "../src/modules/syncBundleV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";

describe("syncConversionV2", function () {
  it("creates one exact v2 bootstrap bundle from local state", function () {
    const local: LocalSyncStateSnapshotV2 = {
      papers: [
        {
          libraryID: 1,
          key: "ABC12345",
          modifiedAt: "2026-08-30T00:00:00.000Z",
        },
      ],
      collections: [],
      citations: [
        {
          seedOpenAlexId: "W1",
          seenWorkIds: ["W10", "W20"],
          unreadWorkIds: ["W20"],
          initializedAt: "2026-08-30T00:00:00.000Z",
          lastCheckedAt: "2026-08-30T01:00:00.000Z",
          totalCount: 2,
          zoteroItem: { libraryID: 1, key: "ABC12345" },
        },
      ],
      coverage: [
        {
          libraryID: 1,
          key: "ABC12345",
          source: "openalex",
          identifier: "10.1000/test",
          status: "supported",
          assessedAt: "2026-08-30T01:00:00.000Z",
          seedOpenAlexId: "W1",
        },
      ],
    };
    const preview = convertLocalStateToSyncPreviewV2(
      local,
      {
        documentId: DOCUMENT_ID,
        deviceId: DEVICE_ID,
        generatedAt: "2026-08-30T01:00:00.000Z",
        sequence: 1,
      },
      {
        paperPath: (_libraryID, key) => `users/1/items/${key}`,
        collectionPath: () => undefined,
      },
    );
    assert.equal(preview.bundle.document.schemaVersion, 2);
    assert.equal(preview.bundle.document.maxSequence, 1);
    assert.equal(preview.converted.papers, 1);
    assert.equal(preview.converted.citations, 1);
    assert.equal(
      preview.bundle.document.coverageRecords["users/1/items/ABC12345"].status,
      "supported",
    );
    const works = materializeSyncCitationsV2(preview.bundle)[
      "users/1/items/ABC12345"
    ].works;
    assert.isTrue(works.W10.read.value);
    assert.isFalse(works.W20.read.value);
  });

  it("excludes machine-local check histories from the strict v2 bundle", function () {
    const local = {
      papers: [],
      collections: [],
      citations: [],
      collectionCheckHistory: "local-collection-history-marker",
      citationCheckDiagnostics: "local-attempt-marker",
    } as LocalSyncStateSnapshotV2 & Record<string, unknown>;

    const preview = convertLocalStateToSyncPreviewV2(
      local,
      {
        documentId: DOCUMENT_ID,
        deviceId: DEVICE_ID,
        generatedAt: "2026-08-31T00:00:00.000Z",
        sequence: 1,
      },
      {
        paperPath: () => undefined,
        collectionPath: () => undefined,
      },
    );
    const serialized = JSON.stringify(preview.bundle);

    assert.notInclude(serialized, "local-collection-history-marker");
    assert.notInclude(serialized, "local-attempt-marker");
  });
});
