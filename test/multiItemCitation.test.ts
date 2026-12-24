import { assert } from "chai";
import { buildSyncApplyStatePlan } from "../src/modules/syncApply";
import {
  recordCitationChecks,
  markCitationRead,
  markCitationUnread,
  canUndoCitationRead,
  getCitationStateItemIndex,
} from "../src/modules/citationState";
import { getPref, setPref } from "../src/utils/prefs";
import { parseItemCitationState } from "../src/modules/itemCitationState";

describe("multiple Zotero items for one OpenAlex seed", function () {
  it("rejects a check result after the item's DOI changes", async function () {
    const saved = getPref("citationState");
    const original = Zotero.Items.getByLibraryAndKey;
    Zotero.Items.getByLibraryAndKey = () =>
      ({
        deleted: false,
        getField: () => "10.1000/new",
      }) as unknown as Zotero.Item;
    try {
      setPref("citationState", '{"version":1,"seeds":{}}');
      const before = getPref("citationState");
      try {
        await recordCitationChecks([
          {
            item: {
              libraryID: 1,
              key: "AAAA2222",
              title: "A",
              doi: "10.1000/old",
            },
            seedOpenAlexId: "W123",
            citingOpenAlexIds: ["W456"],
            expectedDoi: "10.1000/old",
          },
        ]);
        assert.fail("expected rejection");
      } catch (error) {
        assert.include(String(error), "target changed");
      }
      assert.equal(getPref("citationState"), before);
    } finally {
      Zotero.Items.getByLibraryAndKey = original;
      setPref("citationState", saved);
    }
  });

  it("keeps check histories separate while reading a shared citing work together", async function () {
    const saved = getPref("citationState"),
      canonical = getPref("syncCanonicalState");
    const a = {
      libraryID: 1,
      key: "AAAA2222",
      title: "A",
      doi: "10.1000/shared",
    };
    const b = { ...a, key: "BBBB2222", title: "B" };
    try {
      setPref("citationState", '{"version":1,"seeds":{}}');
      setPref("syncCanonicalState", "");
      await recordCitationChecks(
        [a, b].map((item) => ({
          item,
          seedOpenAlexId: "W123",
          citingOpenAlexIds: ["W456"],
        })),
      );
      await recordCitationChecks(
        [a, b].map((item) => ({
          item,
          seedOpenAlexId: "W123",
          citingOpenAlexIds: ["W456", "W789"],
        })),
      );
      assert.isTrue(await markCitationRead("W123", "W789", a));
      const index = getCitationStateItemIndex();
      assert.equal(index.get("1:AAAA2222")?.status.unreadCount, 0);
      assert.equal(index.get("1:BBBB2222")?.status.unreadCount, 0);
      assert.deepEqual(index.get("1:AAAA2222")?.snapshot.seenWorkIds, [
        "W456",
        "W789",
      ]);
      assert.deepEqual(index.get("1:BBBB2222")?.snapshot.seenWorkIds, [
        "W456",
        "W789",
      ]);
      assert.equal(
        Object.keys(parseItemCitationState(getPref("citationState")).items)
          .length,
        2,
      );
      // A repeated collection membership is still the same item, not a third record.
      await recordCitationChecks(
        [a, a].map((item) => ({
          item,
          seedOpenAlexId: "W123",
          citingOpenAlexIds: ["W456", "W789"],
        })),
      );
      assert.equal(getCitationStateItemIndex().size, 2);
      assert.equal(
        getCitationStateItemIndex().get("1:AAAA2222")?.status.unreadCount,
        0,
      );
    } finally {
      setPref("citationState", saved);
      setPref("syncCanonicalState", canonical);
    }
  });

  it("reverses only the alerts cleared by the last read across items", async function () {
    const saved = getPref("citationState");
    const canonical = getPref("syncCanonicalState");
    const a = { libraryID: 1, key: "AAAA2222", title: "A", doi: "10.1000/a" };
    const b = { libraryID: 1, key: "BBBB2222", title: "B", doi: "10.1000/b" };
    const alreadyRead = {
      libraryID: 2,
      key: "CCCC2222",
      title: "C",
      doi: "10.1000/c",
    };
    try {
      setPref("citationState", '{"version":1,"seeds":{}}');
      setPref("syncCanonicalState", "");
      await recordCitationChecks([
        { item: a, seedOpenAlexId: "W100", citingOpenAlexIds: ["W200"] },
        { item: b, seedOpenAlexId: "W101", citingOpenAlexIds: ["W200"] },
        {
          item: alreadyRead,
          seedOpenAlexId: "W102",
          citingOpenAlexIds: ["W300"],
        },
      ]);
      await recordCitationChecks([
        {
          item: a,
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ["W200", "W300"],
        },
        {
          item: b,
          seedOpenAlexId: "W101",
          citingOpenAlexIds: ["W200", "W300"],
        },
      ]);
      assert.isTrue(await markCitationRead("W100", "W300", a));
      assert.isTrue(canUndoCitationRead("W300", a));
      assert.isTrue(await markCitationUnread("W100", "W300", a));
      assert.isFalse(canUndoCitationRead("W300", a));
      assert.isFalse(await markCitationUnread("W100", "W300", a));
      const index = getCitationStateItemIndex();
      assert.deepEqual(index.get("1:AAAA2222")?.snapshot.unreadWorkIds, [
        "W300",
      ]);
      assert.deepEqual(index.get("1:BBBB2222")?.snapshot.unreadWorkIds, [
        "W300",
      ]);
      assert.deepEqual(index.get("2:CCCC2222")?.snapshot.unreadWorkIds, []);
      assert.deepEqual(
        parseItemCitationState(getPref("citationState")).items["2:CCCC2222"]
          .seenWorkIds,
        ["W300"],
      );
    } finally {
      setPref("citationState", saved);
      setPref("syncCanonicalState", canonical);
    }
  });

  it("acknowledges existing shared alerts across seeds and libraries without suppressing later relationships", async function () {
    const saved = getPref("citationState"),
      canonical = getPref("syncCanonicalState");
    const items = [
      { libraryID: 1, key: "AAAA2222", title: "A", doi: "10.1000/a" },
      { libraryID: 1, key: "BBBB2222", title: "B", doi: "10.1000/b" },
      { libraryID: 2, key: "CCCC2222", title: "C", doi: "10.1000/c" },
      { libraryID: 1, key: "DDDD2222", title: "E", doi: "10.1000/e" },
    ];
    const seeds = ["W123", "W124", "W125", "W126"];
    const check = (indices: number[], ids: string[][]) =>
      recordCitationChecks(
        indices.map((index, position) => ({
          item: items[index],
          seedOpenAlexId: seeds[index],
          citingOpenAlexIds: ids[position],
        })),
      );
    try {
      setPref("citationState", '{"version":1,"seeds":{}}');
      setPref("syncCanonicalState", "");
      await check([0, 1, 2, 3], [["W456"], ["W456"], ["W456"], ["W456"]]);
      await check(
        [0, 1, 2],
        [
          ["W456", "W789"],
          ["W456", "W789", "W900"],
          ["W456", "W789"],
        ],
      );
      assert.isTrue(await markCitationRead("W123", "W789", items[0]));
      const afterRead = getCitationStateItemIndex();
      assert.deepEqual(afterRead.get("1:AAAA2222")?.snapshot.unreadWorkIds, []);
      assert.deepEqual(afterRead.get("1:BBBB2222")?.snapshot.unreadWorkIds, [
        "W900",
      ]);
      assert.deepEqual(afterRead.get("2:CCCC2222")?.snapshot.unreadWorkIds, []);
      assert.deepEqual(afterRead.get("1:DDDD2222")?.snapshot.seenWorkIds, [
        "W456",
      ]);
      assert.isFalse(await markCitationRead("W123", "W789", items[0]));

      // E first discovers D after the acknowledgement. Its relationship is new.
      await check([3], [["W456", "W789"]]);
      assert.deepEqual(
        getCitationStateItemIndex().get("1:DDDD2222")?.snapshot.unreadWorkIds,
        ["W789"],
      );
      assert.isFalse(await markCitationRead("W123", "W789", items[0]));
      assert.deepEqual(
        getCitationStateItemIndex().get("1:DDDD2222")?.snapshot.unreadWorkIds,
        ["W789"],
        "a stale action on A cannot acknowledge E's later discovery",
      );
      assert.isTrue(await markCitationRead("W126", "W789", items[3]));
      assert.deepEqual(
        getCitationStateItemIndex().get("1:DDDD2222")?.snapshot.unreadWorkIds,
        [],
      );
    } finally {
      setPref("citationState", saved);
      setPref("syncCanonicalState", canonical);
    }
  });

  it("preserves independent read states while applying both item paths", function () {
    const paths = ["users/1/items/AAAA2222", "users/1/items/BBBB2222"];
    const plan = buildSyncApplyStatePlan(
      {
        canonicalContent: "",
        documentId: "",
        targets: {},
        citations: Object.fromEntries(
          paths.map((path, i) => [
            path,
            {
              seedOpenAlexId: "W123",
              initializedAt: "2026-09-15T00:00:00.000Z",
              lastCheckedAt: "2026-09-15T00:00:00.000Z",
              totalCount: 1,
              works: { W456: { read: { value: i === 0 } } },
            },
          ]),
        ),
      },
      {
        syncCanonicalState: "",
        syncDocumentId: "",
        monitoredPapers: '{"papers":[]}',
        monitoredCollections: '{"collections":[]}',
        citationState: JSON.stringify({
          version: 2,
          items: {},
          recoveryPending: true,
          unboundLegacySeeds: {
            W999: {
              seenWorkIds: ["W888"],
              unreadWorkIds: ["W888"],
              initializedAt: "2026-09-15T00:00:00.000Z",
              lastCheckedAt: "2026-09-15T00:00:00.000Z",
            },
          },
        }),
      },
      {
        paper: (path) => ({
          libraryID: 1,
          key: path.split("/").pop()!,
          title: "fixture",
          doi: "",
        }),
        collection: () => undefined,
      },
    );
    const state = JSON.parse(plan.preferences.citationState);
    assert.equal(state.version, 2);
    assert.isTrue(state.recoveryPending);
    assert.deepEqual(state.unboundLegacySeeds.W999.unreadWorkIds, ["W888"]);
    assert.deepEqual(state.items["1:AAAA2222"].unreadWorkIds, []);
    assert.deepEqual(state.items["1:BBBB2222"].unreadWorkIds, ["W456"]);
    assert.equal(plan.applied.citations, 2);
  });
});
