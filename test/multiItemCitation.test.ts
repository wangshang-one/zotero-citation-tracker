import { assert } from "chai";
import { convertLegacyState } from "../src/modules/trackerStore/legacyConversion";
import { oldState } from "./legacyImportFixtures";
import { day } from "./trackerStore/records";
import {
  recordCitationChecks,
  markCitationRead,
  markCitationUnread,
  getCitationStateItemIndex,
  type CitationSeedItem,
} from "../src/modules/citationState";
import type { TrackerRuntime } from "../src/modules/trackerStore/runtimeContract";
import {
  cleanupRuntime,
  itemPath,
  settledValue,
  startEmptyStore,
  unreadWorks,
} from "./trackerStore/fixtures";

describe("multiple Zotero items for one OpenAlex seed", function () {
  let runtime: TrackerRuntime;
  let getLibraryPath: typeof Zotero.URI.getLibraryPath;

  beforeEach(async function () {
    getLibraryPath = Zotero.URI.getLibraryPath;
    // The library with the number 2 is a group.
    Zotero.URI.getLibraryPath = (libraryID) =>
      libraryID === 2
        ? "groups/42"
        : getLibraryPath.call(Zotero.URI, libraryID);
    runtime = await startEmptyStore();
  });

  afterEach(async function () {
    await cleanupRuntime();
    Zotero.URI.getLibraryPath = getLibraryPath;
  });

  const paper = (
    letter: string,
    { libraryID = 1, doi = `10.1000/${letter.toLowerCase()}` } = {},
  ): CitationSeedItem => ({
    libraryID,
    key: `${letter.repeat(4)}2222`,
    title: letter,
    doi,
  });
  /** One complete check for each of the papers. */
  const check = (checks: [CitationSeedItem, seed: string, ids: string[]][]) =>
    recordCitationChecks(
      checks.map(([item, seedOpenAlexId, citingOpenAlexIds]) => ({
        ...{ item, seedOpenAlexId, citingOpenAlexIds },
        totalCount: citingOpenAlexIds.length,
      })),
    );
  const cards = async (item: CitationSeedItem) =>
    settledValue(await runtime.citations(itemPath(item)));
  /** The works of a paper that the store knows, sorted. */
  const known = async (item: CitationSeedItem) =>
    (await cards(item)).map(({ work }) => work).sort();
  const unread = (item: CitationSeedItem) => unreadWorks(runtime, item);

  it("rejects a check result after the item's DOI changes", async function () {
    const original = Zotero.Items.getByLibraryAndKey;
    Zotero.Items.getByLibraryAndKey = () =>
      ({
        deleted: false,
        getField: () => "10.1000/new",
      }) as unknown as Zotero.Item;
    try {
      const item = paper("A", { doi: "10.1000/old" });
      try {
        await recordCitationChecks([
          {
            item,
            seedOpenAlexId: "W123",
            citingOpenAlexIds: ["W456"],
            totalCount: 1,
            expectedDoi: "10.1000/old",
          },
        ]);
        assert.fail("expected rejection");
      } catch (error) {
        assert.include(String(error), "target changed");
      }
      assert.equal(getCitationStateItemIndex().size, 0);
      assert.isEmpty(await known(item));
    } finally {
      Zotero.Items.getByLibraryAndKey = original;
    }
  });

  it("keeps check histories separate while reading a shared citing work together", async function () {
    const doi = "10.1000/shared";
    const a = paper("A", { doi });
    const b = paper("B", { doi });
    await check([a, b].map((item) => [item, "W123", ["W456"]]));
    await check([a, b].map((item) => [item, "W123", ["W456", "W789"]]));
    for (const item of [a, b]) assert.deepEqual(await unread(item), ["W789"]);
    assert.isTrue(await markCitationRead("W123", "W789", a));
    const index = getCitationStateItemIndex();
    assert.equal(index.get("1:AAAA2222")?.status.unreadCount, 0);
    assert.equal(index.get("1:BBBB2222")?.status.unreadCount, 0);
    assert.deepEqual(await known(a), ["W456", "W789"]);
    assert.deepEqual(await known(b), ["W456", "W789"]);
    assert.equal(index.size, 2);
    // A repeated collection membership is still the same item, not a third record.
    await check([a, a].map((item) => [item, "W123", ["W456", "W789"]]));
    assert.equal(getCitationStateItemIndex().size, 2);
    assert.equal(
      getCitationStateItemIndex().get("1:AAAA2222")?.status.unreadCount,
      0,
    );
  });

  it("reverses only the alerts cleared by the last read across items", async function () {
    const [a, b] = [paper("A"), paper("B")];
    const alreadyRead = paper("C", { libraryID: 2 });
    await check([
      [a, "W100", ["W200"]],
      [b, "W101", ["W200"]],
      [alreadyRead, "W102", ["W300"]],
    ]);
    await check([
      [a, "W100", ["W200", "W300"]],
      [b, "W101", ["W200", "W300"]],
    ]);
    assert.isTrue(await markCitationRead("W100", "W300", a));
    for (const item of [a, b]) assert.isEmpty(await unread(item));
    assert.isTrue(await markCitationUnread("W100", "W300", a));
    assert.isFalse(await markCitationUnread("W100", "W300", a));
    assert.deepEqual(await unread(a), ["W300"]);
    assert.deepEqual(await unread(b), ["W300"]);
    assert.isEmpty(await unread(alreadyRead));
    assert.deepEqual(await known(alreadyRead), ["W300"]);
  });

  // The user's decision of 2026-12-20 (STORAGE_SYNC_REDESIGN_PLAN.md, "Read state
  // belongs to the citing work"): the mark is that of the work.
  it("acknowledges a shared citing work across seeds and libraries, also where a later check finds it", async function () {
    const [a, b, e] = [paper("A"), paper("B"), paper("D")];
    const c = paper("C", { libraryID: 2 });
    await check([
      [a, "W123", ["W456"]],
      [b, "W124", ["W456"]],
      [c, "W125", ["W456"]],
      [e, "W126", ["W456"]],
    ]);
    await check([
      [a, "W123", ["W456", "W789"]],
      [b, "W124", ["W456", "W789", "W900"]],
      [c, "W125", ["W456", "W789"]],
    ]);
    assert.isTrue(await markCitationRead("W123", "W789", a));
    assert.isEmpty(await unread(a));
    assert.deepEqual(await unread(b), ["W900"]);
    assert.isEmpty(await unread(c));
    assert.deepEqual(await known(e), ["W456"]);
    assert.isFalse(await markCitationRead("W123", "W789", a));

    // E first finds the work after the acknowledgement, which covers it.
    const [found] = await check([[e, "W126", ["W456", "W789", "W901"]]]);
    assert.deepEqual(found.newWorkIds, ["W901"]);
    assert.deepEqual(await known(e), ["W456", "W789", "W901"]);
    assert.deepEqual(await unread(e), ["W901"]);
    assert.isFalse(await markCitationRead("W126", "W789", e));
    assert.isTrue(await markCitationRead("W126", "W901", e));
    assert.isEmpty(await unread(e));
    assert.deepEqual(await unread(b), ["W900"]);
  });

  it("preserves independent read states while applying both item paths", function () {
    const paths = ["users/7/items/AAAA2222", "users/7/items/BBBB2222"];
    const common = { seed: "W123", start: day(1), check: day(2), count: 1 };
    const state = oldState({
      canonical: {
        histories: {
          [paths[0]]: { ...common, read: ["W456"], unread: [] },
          [paths[1]]: { ...common, read: [], unread: ["W456"] },
        },
      },
    });
    const rows = [...convertLegacyState(state)].flatMap(
      (batch) => batch.relationships ?? [],
    );
    assert.lengthOf(rows, 2);
    assert.sameDeepMembers(
      rows.map(({ paper, work, alert }) => ({ paper, work, alert })),
      [
        { paper: paths[0], work: "W456", alert: false },
        { paper: paths[1], work: "W456", alert: true },
      ],
    );
  });
});
