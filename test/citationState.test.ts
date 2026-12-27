import { assert } from "chai";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
  getCitationUnreadStateIndex,
  legacyPaginationBaselineWorkIds,
  markCitationRead,
  recordCitationChecks,
} from "../src/modules/citationState";
import type { TrackerRuntime } from "../src/modules/trackerStore/runtimeContract";
import {
  cleanupRuntime,
  itemPath,
  recordHistory,
  settledValue,
  startEmptyStore,
  unreadWorks,
} from "./trackerStore/fixtures";

function fixtureItem(seed: string) {
  return {
    libraryID: 1,
    key: seed.padStart(8, "A"),
    title: "Fixture",
    doi: `10.1000/${seed}`,
  };
}

const START = "2026-08-14T00:00:00.000Z";
const LAST = "2026-08-15T00:00:00.000Z";

describe("citation state", function () {
  let runtime: TrackerRuntime;

  beforeEach(async function () {
    runtime = await startEmptyStore();
  });

  afterEach(cleanupRuntime);

  /** The papers with unread citations, by the index the views read, each with the works
   * that its cards show as unread. */
  async function unreadPapers() {
    const papers = [];
    for (const entry of getCitationUnreadStateIndex().values()) {
      if (!entry.unreadCount) continue;
      const unread = await unreadWorks(runtime, entry.zoteroItem);
      assert.lengthOf(unread, entry.unreadCount);
      papers.push({ seedOpenAlexId: entry.seedOpenAlexId, unread });
    }
    return papers.sort((a, b) =>
      a.seedOpenAlexId.localeCompare(b.seedOpenAlexId),
    );
  }

  it("removes obsolete unread relationships after a complete check while keeping discovery history", async function () {
    const item = fixtureItem("W100");
    const check = async (ids: string[]) => {
      const [result] = await recordCitationChecks([
        {
          seedOpenAlexId: "W100",
          citingOpenAlexIds: ids,
          item,
          totalCount: ids.length,
        },
      ]);
      return result;
    };
    await check(["W200"]);
    assert.deepEqual((await check(["W200", "W201", "W202"])).newWorkIds, [
      "W201",
      "W202",
    ]);
    const result = await check(["W200", "W202"]);
    assert.deepEqual(result.unreadWorkIds, ["W202"]);
    assert.deepEqual(await unreadPapers(), [
      { seedOpenAlexId: "W100", unread: ["W202"] },
    ]);
    const known = settledValue(await runtime.citations(itemPath(item)));
    assert.deepEqual(
      known.filter((card) => !card.listed).map((card) => card.work),
      ["W201"],
      "the work that is gone stays known",
    );
    const returned = await check(["W200", "W201", "W202"]);
    assert.isEmpty(
      returned.newWorkIds,
      "a returning known work is not rediscovered as new",
    );
    // Nobody has marked it, so it is unread again (STORAGE_SYNC_REDESIGN_PLAN.md,
    // "Read state belongs to the citing work").
    assert.sameMembers(returned.unreadWorkIds, ["W201", "W202"]);
    await check([]);
    assert.isEmpty(await unreadPapers());
  });

  it("returns no groups for an empty state", async function () {
    assert.isEmpty(await unreadPapers());
    assert.equal(getCitationStateItemIndex().size, 0);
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

  it("returns the unread citations for one seed", async function () {
    const item = { libraryID: 1, key: "ABCD1234" };
    await recordHistory(runtime, item, {
      ...{ seed: "W100", read: ["W200"], unread: ["W201"] },
      ...{ start: START, at: LAST },
    });

    assert.deepEqual(
      [...getCitationUnreadStateIndex().values()],
      [
        {
          seedOpenAlexId: "W100",
          zoteroItem: item,
          unreadWorkIds: [],
          unreadCount: 1,
          lastCheckedAt: LAST,
        },
      ],
    );
    assert.deepEqual(await unreadWorks(runtime, item), ["W201"]);
  });

  it("indexes independent items, each with its own history", async function () {
    const older = { libraryID: 1, key: "ABCD2346" };
    const current = { libraryID: 1, key: "ABCD1234" };
    await recordHistory(runtime, older, {
      ...{ seed: "W100", read: [], unread: ["W200"] },
      ...{ start: "2026-08-13T00:00:00.000Z", at: START },
    });
    await recordHistory(runtime, current, {
      ...{ seed: "W101", read: ["W201"], unread: ["W202"] },
      ...{ start: "2026-08-13T00:00:00.000Z", at: LAST, totalCount: 3 },
    });

    const index = getCitationStateItemIndex();
    assert.sameMembers([...index.keys()], ["1:ABCD2346", "1:ABCD1234"]);
    assert.deepEqual(
      index.get(citationStateItemIdentity(1, "ABCD1234"))?.status,
      {
        seedOpenAlexId: "W101",
        totalCount: 3,
        unreadCount: 1,
        initializedAt: "2026-08-13T00:00:00.000Z",
        lastCheckedAt: LAST,
      },
    );

    const unread = getCitationUnreadStateIndex([current]);
    assert.deepEqual(
      [...unread],
      [
        [
          "1:ABCD1234",
          {
            seedOpenAlexId: "W101",
            unreadWorkIds: [],
            unreadCount: 1,
            lastCheckedAt: LAST,
            zoteroItem: current,
          },
        ],
      ],
    );
    assert.deepEqual(await unreadWorks(runtime, current), ["W202"]);
    assert.deepEqual(await unreadWorks(runtime, older), ["W200"]);
  });

  it("aggregates unread groups and skips seeds with no unread citations", async function () {
    for (const [seed, read, unread] of [
      ["W100", [], ["W200"]],
      ["W101", ["W201"], []],
      ["W102", [], ["W202", "W203"]],
    ] as const)
      await recordHistory(runtime, fixtureItem(seed), {
        ...{ seed, read, unread, start: START, at: LAST },
      });

    assert.deepEqual(await unreadPapers(), [
      { seedOpenAlexId: "W100", unread: ["W200"] },
      { seedOpenAlexId: "W102", unread: ["W202", "W203"] },
    ]);
  });

  /** One paper with two unread citations. */
  const twoUnread = () =>
    recordHistory(runtime, fixtureItem("W100"), {
      ...{ seed: "W100", read: [], unread: ["W200", "W201"] },
      ...{ start: START, at: LAST },
    });

  it("marks only one citing work as read", async function () {
    await twoUnread();

    assert.isTrue(await markCitationRead("W100", "W200", fixtureItem("W100")));
    assert.isFalse(await markCitationRead("W100", "W200", fixtureItem("W100")));
    assert.deepEqual(await unreadPapers(), [
      { seedOpenAlexId: "W100", unread: ["W201"] },
    ]);
  });

  it("serializes simultaneous read actions without restoring stale unread work", async function () {
    await twoUnread();

    assert.deepEqual(
      await Promise.all([
        markCitationRead("W100", "W200", fixtureItem("W100")),
        markCitationRead("W100", "W201", fixtureItem("W100")),
      ]),
      [true, true],
    );
    assert.isEmpty(await unreadPapers());
  });
});
