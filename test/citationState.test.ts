import { assert } from "chai";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
  getCitationUnreadStateIndex,
  getUnreadCitationGroups,
  legacyPaginationBaselineWorkIds,
  markCitationRead,
  recordCitationChecks,
} from "../src/modules/citationState";
import { clearPref, getPref, setPref as setRawPref } from "../src/utils/prefs";
import {
  materializeSyncCitationsV2,
  parseSyncBundleV2,
  serializeSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "../src/modules/syncBundleV2";
import { subscribeLocalSyncStateChanges } from "../src/modules/syncInvalidation";

// Business-operation fixtures now identify the Zotero record explicitly.
function fixtureItem(seed: string) {
  return {
    libraryID: 1,
    key: seed.padStart(8, "A"),
    title: "Fixture",
    doi: `10.1000/${seed}`,
  };
}
function setPref(
  key: Parameters<typeof setRawPref>[0],
  value: Parameters<typeof setRawPref>[1],
) {
  if (key === "citationState" && typeof value === "string") {
    try {
      const state = JSON.parse(value);
      if (state.version === 1 && state.seeds)
        for (const [id, seed] of Object.entries(state.seeds)) {
          if (seed && typeof seed === "object" && !(seed as any).zoteroItem)
            (seed as any).zoteroItem = fixtureItem(id);
        }
      value = JSON.stringify(state);
    } catch {
      /* Preserve intentionally malformed JSON. */
    }
  }
  return setRawPref(key, value);
}

const emptyCitationState = JSON.stringify({ version: 1, seeds: {} });

describe("citation state", function () {
  let previousCitationState: string | undefined;

  beforeEach(function () {
    previousCitationState = getPref("citationState") || undefined;
  });

  afterEach(function () {
    if (previousCitationState === undefined) {
      clearPref("citationState");
    } else {
      setPref("citationState", previousCitationState);
    }
  });

  it("removes obsolete unread relationships after a complete check while keeping discovery history", async function () {
    const previousCanonical = getPref("syncCanonicalState");
    setPref("citationState", emptyCitationState);
    try {
      const check = (ids: string[]) =>
        recordCitationChecks([
          {
            seedOpenAlexId: "W100",
            citingOpenAlexIds: ids,
            item: fixtureItem("W100"),
          },
        ]);
      await check(["W200"]);
      await check(["W200", "W201", "W202"]);
      const [result] = await check(["W200", "W202"]);
      assert.deepEqual(result.unreadWorkIds, ["W202"]);
      const index = getCitationStateItemIndex();
      const item = fixtureItem("W100");
      assert.include(
        index.get(citationStateItemIdentity(item.libraryID, item.key))!.snapshot
          .seenWorkIds,
        "W201",
      );
      const [returned] = await check(["W200", "W201", "W202"]);
      assert.deepEqual(
        returned.unreadWorkIds,
        ["W202"],
        "a returning known work is not rediscovered as new",
      );
      await check([]);
      assert.isEmpty(getUnreadCitationGroups());
    } finally {
      if (previousCanonical === undefined) clearPref("syncCanonicalState");
      else setRawPref("syncCanonicalState", previousCanonical);
    }
  });

  it("returns no groups for an empty state", function () {
    setPref("citationState", emptyCitationState);

    assert.deepEqual(getUnreadCitationGroups(), []);
  });

  it("recognizes historical works omitted by the legacy 100-result baseline", function () {
    assert.deepEqual(
      [
        ...legacyPaginationBaselineWorkIds(
          "2026-08-15T05:27:01.000Z",
          Array.from({ length: 100 }, (_, index) => `W${index}`),
          [],
          1202,
          [
            { id: "https://openalex.org/WOLD", publicationDate: "2025-07-01" },
            { id: "WNEW", publicationDate: "2026-08-17" },
            { id: "WUNKNOWN", publicationDate: null },
          ],
        ),
      ],
      ["WOLD"],
    );
  });

  it("repairs an already-expanded legacy baseline without hiding later works", function () {
    const unread = ["WOLD", "WNEW"];
    assert.deepEqual(
      [
        ...legacyPaginationBaselineWorkIds(
          "2026-08-15T05:27:01.000Z",
          [
            ...Array.from({ length: 100 }, (_, index) => `W${index}`),
            ...unread,
          ],
          unread,
          102,
          [
            { id: "WOLD", publicationDate: "1985-12-01" },
            { id: "WNEW", publicationDate: "2026-08-17" },
          ],
        ),
      ],
      ["WOLD"],
    );
  });

  it("does not rewrite baselines created after complete pagination shipped", function () {
    assert.isEmpty(
      legacyPaginationBaselineWorkIds(
        "2026-08-17T00:00:00.000Z",
        Array.from({ length: 100 }, (_, index) => `W${index}`),
        [],
        1202,
        [{ id: "WOLD", publicationDate: "1985-12-01" }],
      ),
    );
  });

  it("does not overwrite malformed local state during a citation mutation", async function () {
    const damaged = '{"version":1,"seeds":{"W100":{"seenWorkIds":null}}}';
    setRawPref("citationState", damaged);

    assert.deepEqual(getUnreadCitationGroups(), []);
    try {
      await recordCitationChecks([
        { seedOpenAlexId: "W100", citingOpenAlexIds: ["W200"] },
      ]);
      assert.fail("Expected damaged state to reject the mutation.");
    } catch (error) {
      assert.match((error as Error).message, /damaged and was not overwritten/);
    }
    assert.equal(getPref("citationState"), damaged);
  });

  it("returns the unread citations for one seed", function () {
    setPref(
      "citationState",
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: ["W200", "W201"],
            unreadWorkIds: ["W201"],
            initializedAt: "2026-08-14T00:00:00.000Z",
            lastCheckedAt: "2026-08-15T00:00:00.000Z",
            zoteroItem: {
              libraryID: 1,
              key: "ABCD1234",
              title: "Seed paper",
              doi: "10.1000/seed",
            },
          },
        },
      }),
    );

    assert.deepEqual(getUnreadCitationGroups(), [
      {
        seedOpenAlexId: "W100",
        zoteroItem: {
          libraryID: 1,
          key: "ABCD1234",
          title: "Seed paper",
          doi: "10.1000/seed",
        },
        unreadWorkIds: ["W201"],
        lastCheckedAt: "2026-08-15T00:00:00.000Z",
      },
    ]);
  });

  it("indexes independent items and returns defensive snapshots", function () {
    setPref(
      "citationState",
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: ["W200"],
            unreadWorkIds: ["W200"],
            initializedAt: "2026-08-13T00:00:00.000Z",
            lastCheckedAt: "2026-08-14T00:00:00.000Z",
            zoteroItem: {
              libraryID: 1,
              key: "ABCD2346",
              title: "Older identity",
              doi: "10.1000/older",
            },
          },
          W101: {
            seenWorkIds: ["W201", "W202"],
            unreadWorkIds: ["W202"],
            initializedAt: "2026-08-13T00:00:00.000Z",
            lastCheckedAt: "2026-08-15T00:00:00.000Z",
            totalCount: 3,
            zoteroItem: {
              libraryID: 1,
              key: "ABCD1234",
              title: "Current identity",
              doi: "10.1000/current",
            },
          },
        },
      }),
    );

    const entry = getCitationStateItemIndex().get(
      citationStateItemIdentity(1, "ABCD1234"),
    );
    assert.equal(entry?.status.seedOpenAlexId, "W101");
    assert.equal(entry?.status.totalCount, 3);
    assert.equal(entry?.status.unreadCount, 1);
    assert.deepEqual(entry?.snapshot.unreadWorkIds, ["W202"]);

    const unreadEntry = getCitationUnreadStateIndex([
      { libraryID: 1, key: "ABCD1234" },
    ]).get("1:ABCD1234");
    assert.deepEqual(unreadEntry, {
      seedOpenAlexId: "W101",
      unreadWorkIds: ["W202"],
      lastCheckedAt: "2026-08-15T00:00:00.000Z",
      zoteroItem: { libraryID: 1, key: "ABCD1234" },
    });
    assert.isFalse("seenWorkIds" in (unreadEntry || {}));

    entry?.snapshot.unreadWorkIds.push("MUTATION");
    assert.deepEqual(
      getCitationStateItemIndex().get("1:ABCD1234")?.snapshot.unreadWorkIds,
      ["W202"],
    );
  });

  it("exports shared-seed checks and shared-read actions with one canonical rebuild each", async function () {
    const deviceId = "11111111-1111-4111-8111-111111111111";
    const documentId = "22222222-2222-4222-8222-222222222222";
    const libraryID = Zotero.Libraries.userLibraryID;
    const firstKey = "ABCD2345";
    const secondKey = "EFGH6789";
    const canonical: CitationTrackerSyncBundleV2 = {
      format: "citation-tracker-canonical-bundle",
      schemaVersion: 2,
      document: {
        format: "citation-tracker-sync",
        schemaVersion: 2,
        documentId,
        updatedAt: "2026-08-30T00:00:00.000Z",
        updatedBy: deviceId,
        maxSequence: 4,
        targets: {},
        coverageRecords: {},
        citationManifests: {},
      },
      chunks: {},
    };
    const previousCanonical = getPref("syncCanonicalState");
    const previousDeviceId = getPref("syncDeviceId");
    const previousClock = getPref("syncLogicalClockState");
    const originalGetItem = Zotero.Items.getByLibraryAndKey;
    const originalGetLibraryPath = Zotero.URI.getLibraryPath;
    Zotero.Items.getByLibraryAndKey = (_libraryID, key) =>
      ({ libraryID, key }) as Zotero.Item;
    Zotero.URI.getLibraryPath = () => "users/123";
    setPref("citationState", emptyCitationState);
    setRawPref("syncDeviceId", deviceId);
    setPref("syncLogicalClockState", "");
    setPref("syncCanonicalState", serializeSyncBundleV2(canonical));

    let invalidations = 0;
    const unsubscribe = subscribeLocalSyncStateChanges(() => {
      invalidations += 1;
    });
    try {
      const results = await recordCitationChecks([
        {
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ["W200"],
          item: {
            libraryID,
            key: firstKey,
            title: "First paper",
            doi: "10.1000/first",
          },
          totalCount: 1,
        },
        {
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ["W201", "W202"],
          item: {
            libraryID,
            key: secondKey,
            title: "Second paper",
            doi: "10.1000/second",
          },
          totalCount: 2,
        },
      ]);

      assert.lengthOf(results, 2);
      assert.equal(invalidations, 1);
      const updated = parseSyncBundleV2(getPref("syncCanonicalState"));
      assert.equal(updated.document.maxSequence, 5);
      const citations = materializeSyncCitationsV2(updated);
      assert.equal(
        citations[`users/123/items/${firstKey}`].seedOpenAlexId,
        "W100",
      );
      assert.equal(
        citations[`users/123/items/${secondKey}`].seedOpenAlexId,
        "W100",
      );
      assert.sameMembers(Object.keys(citations), [
        `users/123/items/${firstKey}`,
        `users/123/items/${secondKey}`,
      ]);

      await recordCitationChecks([
        {
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ["W200", "W300"],
          item: {
            libraryID,
            key: firstKey,
            title: "First paper",
            doi: "10.1000/first",
          },
        },
        {
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ["W201", "W202", "W300"],
          item: {
            libraryID,
            key: secondKey,
            title: "Second paper",
            doi: "10.1000/second",
          },
        },
      ]);
      assert.isTrue(
        await markCitationRead("W100", "W300", {
          libraryID,
          key: firstKey,
        }),
      );
      const afterRead = parseSyncBundleV2(getPref("syncCanonicalState"));
      const readCitations = materializeSyncCitationsV2(afterRead);
      assert.equal(afterRead.document.maxSequence, 7);
      assert.equal(invalidations, 3);
      for (const key of [firstKey, secondKey]) {
        const read = readCitations[`users/123/items/${key}`].works.W300.read;
        assert.isTrue(read.value);
        assert.equal(read.stamp?.sequence, 7);
      }
    } finally {
      unsubscribe();
      Zotero.Items.getByLibraryAndKey = originalGetItem;
      Zotero.URI.getLibraryPath = originalGetLibraryPath;
      setPref("syncCanonicalState", previousCanonical);
      setRawPref("syncDeviceId", previousDeviceId);
      setPref("syncLogicalClockState", previousClock);
    }
  });

  it("aggregates unread groups and skips seeds with no unread citations", function () {
    setPref(
      "citationState",
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: ["W200"],
            unreadWorkIds: ["W200"],
            initializedAt: "2026-08-13T00:00:00.000Z",
            lastCheckedAt: "2026-08-14T00:00:00.000Z",
          },
          W101: {
            seenWorkIds: ["W201"],
            unreadWorkIds: [],
            initializedAt: "2026-08-13T00:00:00.000Z",
            lastCheckedAt: "2026-08-14T00:00:00.000Z",
          },
          W102: {
            seenWorkIds: ["W202", "W203"],
            unreadWorkIds: ["W202", "W203"],
            initializedAt: "2026-08-14T00:00:00.000Z",
            lastCheckedAt: "2026-08-15T00:00:00.000Z",
          },
        },
      }),
    );

    assert.deepEqual(
      getUnreadCitationGroups().map((group) => ({
        seedOpenAlexId: group.seedOpenAlexId,
        unreadWorkIds: group.unreadWorkIds,
      })),
      [
        { seedOpenAlexId: "W100", unreadWorkIds: ["W200"] },
        { seedOpenAlexId: "W102", unreadWorkIds: ["W202", "W203"] },
      ],
    );
  });

  it("marks only one citing work as read", async function () {
    setPref(
      "citationState",
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: ["W200", "W201"],
            unreadWorkIds: ["W200", "W201"],
            initializedAt: "2026-08-14T00:00:00.000Z",
            lastCheckedAt: "2026-08-15T00:00:00.000Z",
          },
        },
      }),
    );

    assert.isTrue(await markCitationRead("W100", "W200", fixtureItem("W100")));
    assert.isFalse(await markCitationRead("W100", "W200", fixtureItem("W100")));
    assert.deepEqual(getUnreadCitationGroups()[0].unreadWorkIds, ["W201"]);
  });

  it("serializes simultaneous read actions without restoring stale unread work", async function () {
    setPref(
      "citationState",
      JSON.stringify({
        version: 1,
        seeds: {
          W100: {
            seenWorkIds: ["W200", "W201"],
            unreadWorkIds: ["W200", "W201"],
            initializedAt: "2026-08-14T00:00:00.000Z",
            lastCheckedAt: "2026-08-15T00:00:00.000Z",
          },
        },
      }),
    );

    assert.deepEqual(
      await Promise.all([
        markCitationRead("W100", "W200", fixtureItem("W100")),
        markCitationRead("W100", "W201", fixtureItem("W100")),
      ]),
      [true, true],
    );
    assert.deepEqual(getUnreadCitationGroups(), []);
  });
});
