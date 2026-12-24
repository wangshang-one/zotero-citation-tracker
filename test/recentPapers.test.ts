import { assert } from "chai";
import {
  migrateRecentHistories,
  parseRecentPapers,
  pruneRecentPapers,
  readRecentPapers,
  type RecentPaperRecord,
} from "../src/modules/recentPapers";
import { getPref, setPref } from "../src/utils/prefs";
import { filterCitationCenterCandidates } from "../src/modules/citationCenterModel";

const at = (key: string, viewedAt: string): RecentPaperRecord => ({
  key,
  viewedAt,
  title: key,
  local: { libraryID: 1, itemKey: key },
});

describe("recent papers history", function () {
  it("tolerates missing, malformed and partial stored values", function () {
    assert.deepEqual(parseRecentPapers(""), []);
    assert.deepEqual(parseRecentPapers("not json"), []);
    assert.deepEqual(parseRecentPapers('{"key":"x"}'), []);
    const parsed = parseRecentPapers(
      JSON.stringify([
        { key: "1:A", viewedAt: "2026-09-23T10:00:00.000Z", title: "A" },
        { key: "", viewedAt: "2026-09-23T10:00:00.000Z" },
        { key: "1:B", viewedAt: 5 },
        {
          key: "remote:id:W9",
          viewedAt: "2026-09-22T10:00:00.000Z",
          remote: { id: "W9" },
        },
        null,
      ]),
    );
    assert.deepEqual(
      parsed.map((record) => record.key),
      ["1:A", "remote:id:W9"],
    );
    assert.deepEqual(parsed[1].remote, { id: "W9", doi: "" });
    assert.isUndefined(parsed[0].local);
  });

  it("orders newest first, drops duplicates, old entries and the overflow", function () {
    const now = new Date("2026-09-23T12:00:00.000Z");
    const records = [
      at("old", "2026-06-01T00:00:00.000Z"),
      at("b", "2026-09-22T00:00:00.000Z"),
      at("a", "2026-09-23T00:00:00.000Z"),
      at("a", "2026-09-01T00:00:00.000Z"),
      at("c", "2026-09-21T00:00:00.000Z"),
      { key: "broken", viewedAt: "yesterday", title: "" },
    ];
    assert.deepEqual(
      pruneRecentPapers(records, now, 50, 90).map((record) => record.key),
      ["a", "b", "c"],
    );
    assert.deepEqual(
      pruneRecentPapers(records, now, 2, 90).map((record) => record.key),
      ["a", "b"],
    );
    assert.deepEqual(
      pruneRecentPapers(records, now, 50, 1.5).map((record) => record.key),
      ["a", "b"],
    );
  });

  it("filters the sidebar by the history's order and ignores unknown keys", function () {
    // C is a viewed, unmonitored paper: Recent shows it, Monitored never
    // does (stage 3c of doc/archive/CENTER_MERGE_PLAN.md).
    const papers = [
      { key: "1:A", unreadCount: 0, monitored: true },
      { key: "1:B", unreadCount: 3, monitored: true },
      { key: "1:C", unreadCount: 5, monitored: false },
    ];
    const recent = {
      keys: ["1:C", "1:Z", "1:A"],
      keyOf: (p: { key: string }) => p.key,
    };
    assert.deepEqual(
      filterCitationCenterCandidates(papers, "recent", recent).map(
        (p) => p.key,
      ),
      ["1:C", "1:A"],
    );
    assert.deepEqual(filterCitationCenterCandidates(papers, "recent"), []);
    assert.deepEqual(
      filterCitationCenterCandidates(papers, "monitored", recent).map(
        (p) => p.key,
      ),
      ["1:A", "1:B"],
    );
  });

  describe("history merge", function () {
    const keys = [
      "centerRecentPapers",
      "citationCenterRecentPapers",
      "referenceCenterRecentPapers",
    ] as const;
    let saved: string[];

    before(function () {
      saved = keys.map((key) => String(getPref(key) ?? ""));
    });

    after(function () {
      keys.forEach((key, index) => setPref(key, saved[index]));
    });

    it("merges the two legacy histories into the Center history once", function () {
      setPref("centerRecentPapers", "");
      setPref(
        "citationCenterRecentPapers",
        JSON.stringify([
          { key: "1:A", viewedAt: "2026-09-22T10:00:00.000Z", title: "A" },
        ]),
      );
      setPref(
        "referenceCenterRecentPapers",
        JSON.stringify([
          { key: "1:A", viewedAt: "2026-09-23T10:00:00.000Z", title: "A" },
          {
            key: "remote:id:W9",
            viewedAt: "2026-09-21T10:00:00.000Z",
            title: "W9",
            remote: { id: "W9", doi: "" },
          },
        ]),
      );
      const now = new Date("2026-09-23T12:00:00.000Z");
      const merged = readRecentPapers("centerRecentPapers", now);
      assert.deepEqual(
        merged.map((record) => [record.key, record.viewedAt]),
        [
          ["1:A", "2026-09-23T10:00:00.000Z"],
          ["remote:id:W9", "2026-09-21T10:00:00.000Z"],
        ],
      );
      assert.equal(getPref("citationCenterRecentPapers"), "");
      assert.equal(getPref("referenceCenterRecentPapers"), "");
      // A second call leaves the merged history alone.
      setPref(
        "citationCenterRecentPapers",
        JSON.stringify([
          { key: "1:B", viewedAt: "2026-09-23T11:00:00.000Z", title: "B" },
        ]),
      );
      migrateRecentHistories(now);
      assert.deepEqual(
        readRecentPapers("centerRecentPapers", now).map((record) => record.key),
        ["1:A", "remote:id:W9"],
      );
    });
  });
});
