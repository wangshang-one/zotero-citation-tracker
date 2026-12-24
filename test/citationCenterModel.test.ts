import { assert } from "chai";
import {
  activateReusableCitationCenterWindow,
  citationCenterBatchProgress,
  citationCenterWindowDimension,
  citationCenterSidebarRatio,
  citationCenterSidebarWidthFromRatio,
  citationCenterRatioFromSidebarWidth,
  clampCitationCenterSidebarWidth,
  defaultCitationCenterSidebarWidth,
  filterCitationCenterCandidates,
  selectCitationCenterCandidates,
  sortablePublicationDate,
  type CitationCenterCandidate,
} from "../src/modules/citationCenterModel";

interface Paper {
  key: string;
}

function candidate(
  key: string,
  unreadCount: number,
  monitored = true,
  lastCheckedAt = "2026-09-01T00:00:00.000Z",
  publishedAt = "",
): CitationCenterCandidate<Paper> {
  return {
    identity: `1:${key}`,
    title: key,
    item: { key },
    unreadCount,
    lastCheckedAt,
    monitored,
    publishedAt,
  };
}

describe("Citation Center model", function () {
  it("reuses and focuses a live Citation Center window", function () {
    const requests: string[] = [];
    let focused = 0;
    const reused = activateReusableCitationCenterWindow(
      {
        closed: false,
        windowState: 1,
        STATE_MINIMIZED: 2,
        focus: () => {
          focused += 1;
        },
      },
      "paper-1",
      (request) => requests.push(request),
    );

    assert.isTrue(reused);
    assert.deepEqual(requests, ["paper-1"]);
    assert.equal(focused, 1);
  });

  it("restores a minimized Citation Center before focusing it", function () {
    const calls: string[] = [];
    activateReusableCitationCenterWindow(
      {
        closed: false,
        windowState: 2,
        STATE_MINIMIZED: 2,
        restore: () => calls.push("restore"),
        focus: () => calls.push("focus"),
      },
      undefined,
      () => calls.push("dispatch"),
    );

    assert.deepEqual(calls, ["dispatch", "restore", "focus"]);
  });

  it("does not dispatch to a closed Citation Center window", function () {
    let dispatched = false;
    const reused = activateReusableCitationCenterWindow(
      {
        closed: true,
        windowState: 1,
        STATE_MINIMIZED: 2,
        focus: () => assert.fail("A closed window must not be focused"),
      },
      undefined,
      () => {
        dispatched = true;
      },
    );

    assert.isFalse(reused);
    assert.isFalse(dispatched);
  });

  it("computes the shared default window dimension within the current screen", function () {
    assert.equal(citationCenterWindowDimension(1920, 980, 0.9), 1728);
    assert.equal(citationCenterWindowDimension(1280, 980, 0.9), 1152);
    assert.equal(citationCenterWindowDimension(1000, 980, 0.9), 980);
    assert.equal(citationCenterWindowDimension(700, 980, 0.9), 700);
  });

  it("lets a user sidebar shrink freely while retaining the right pane limit", function () {
    assert.equal(clampCitationCenterSidebarWidth(100, 1200), 100);
    assert.equal(clampCitationCenterSidebarWidth(-10, 1200), 0);
    assert.equal(clampCitationCenterSidebarWidth(400, 1200), 400);
    assert.equal(clampCitationCenterSidebarWidth(900, 1200), 572);
    assert.equal(clampCitationCenterSidebarWidth(500, 800), 172);
  });

  it("preserves a preferred ratio through both minimum-width limits", function () {
    assert.equal(citationCenterSidebarWidthFromRatio(0.4, 1608), 640);
    assert.equal(citationCenterSidebarWidthFromRatio(0.4, 948), 320);
    assert.equal(citationCenterSidebarWidthFromRatio(0.4, 1608), 640);
    assert.equal(citationCenterSidebarWidthFromRatio(0.1, 1208), 120);
    assert.equal(citationCenterSidebarWidthFromRatio(0.9, 1208), 580);
  });

  it("converts legacy pixel width using the space excluding the divider", function () {
    assert.equal(citationCenterRatioFromSidebarWidth(400, 1208), 1 / 3);
    assert.equal(citationCenterSidebarWidthFromRatio(1 / 3, 1208), 400);
    assert.equal(
      citationCenterSidebarWidthFromRatio(
        citationCenterRatioFromSidebarWidth(100, 1208),
        1208,
      ),
      100,
    );
    for (const value of ["", "0", "1", "NaN", "-0.3"])
      assert.isUndefined(citationCenterSidebarRatio(value));
    assert.equal(citationCenterSidebarRatio("0.4"), 0.4);
  });

  it("uses a responsive first-run sidebar without exceeding navigation limits", function () {
    assert.equal(defaultCitationCenterSidebarWidth(980), 320);
    assert.equal(defaultCitationCenterSidebarWidth(1600), 384);
    assert.equal(defaultCitationCenterSidebarWidth(3000), 480);
  });

  it("reports bounded batch progress across papers and citation pages", function () {
    assert.equal(citationCenterBatchProgress(1, 4), 1);
    assert.equal(citationCenterBatchProgress(1, 4, 25, 100), 1.25);
    assert.equal(citationCenterBatchProgress(3, 4, 150, 100), 4);
    assert.equal(citationCenterBatchProgress(0, 0, 1, 1), 0);
  });

  it("shows every currently monitored paper globally", function () {
    const papers = selectCitationCenterCandidates("all-monitored", [
      candidate("unread", 2),
      candidate("read", 0),
      candidate("stopped", 5, false),
    ]);

    // Both undated: the title decides, not the unread count.
    assert.deepEqual(
      papers.map((paper) => paper.item.key),
      ["read", "unread"],
    );
  });

  it("lists monitored papers with unread citations under Unread", function () {
    const papers = [
      candidate("unread", 2),
      candidate("read", 0),
      candidate("stopped", 5, false),
    ];
    assert.deepEqual(
      filterCitationCenterCandidates(papers, "unread").map(
        (paper) => paper.item.key,
      ),
      ["unread"],
    );
  });

  it("keeps a retained monitored paper under Unread after its count reached zero", function () {
    const papers = [
      candidate("unread", 2),
      candidate("kept", 0),
      candidate("read", 0),
      candidate("stopped", 0, false),
    ];
    assert.deepEqual(
      filterCitationCenterCandidates(
        papers,
        "unread",
        undefined,
        (paper) => paper.item.key === "kept" || paper.item.key === "stopped",
      ).map((paper) => paper.item.key),
      ["unread", "kept"],
      "the retained paper keeps its place; an unmonitored one is never listed",
    );
  });

  it("lists monitored papers only under Monitoring, in the given order", function () {
    const papers = [
      candidate("unread", 2),
      candidate("read", 0),
      // The selected unmonitored paper is not added to the list (user
      // decision 2026-09-23); the controller announces it instead.
      candidate("kept", 3, false),
    ];

    assert.deepEqual(
      filterCitationCenterCandidates(papers, "monitored").map(
        (paper) => paper.item.key,
      ),
      ["unread", "read"],
    );
  });

  it("keeps the focused paper in the list at its own place, never first", function () {
    const focused = candidate("focused", 0, false, undefined, "2020-01-01");
    const papers = selectCitationCenterCandidates(
      "focused-paper",
      [
        candidate("newer", 8, true, undefined, "2024-01-01"),
        candidate("older", 0, true, undefined, "2016-01-01"),
      ],
      focused,
    );

    // The focused paper is included (a paper window keeps its paper) but
    // sorted like any other (user decision 2026-09-23).
    assert.deepEqual(
      papers.map((paper) => paper.item.key),
      ["newer", "focused", "older"],
    );
  });

  it("orders monitored papers by publication date, newest first, undated last", function () {
    const papers = selectCitationCenterCandidates("all-monitored", [
      candidate("undated", 9, true, "2026-09-20T00:00:00.000Z"),
      candidate("b-2024", 0, true, "2026-08-01T00:00:00.000Z", "2024-05-00"),
      candidate("a-2024", 0, true, "2026-07-01T00:00:00.000Z", "2024-05-00"),
      candidate("2026", 0, true, "2026-01-01T00:00:00.000Z", "2026-01-15"),
      candidate("2019", 5, true, "2026-09-01T00:00:00.000Z", "2019-12-01"),
    ]);

    // Unread counts and check times no longer move rows (user decision
    // 2026-09-23); same-date papers fall back to their titles.
    assert.deepEqual(
      papers.map((paper) => paper.item.key),
      ["2026", "a-2024", "b-2024", "2019", "undated"],
    );
  });

  it("reads the sortable head of Zotero's multipart date", function () {
    assert.equal(
      sortablePublicationDate("2024-05-12 May 12, 2024"),
      "2024-05-12",
    );
    assert.equal(sortablePublicationDate("2024-00-00 2024"), "2024-00-00");
    assert.equal(sortablePublicationDate("May 2024"), "");
    assert.equal(sortablePublicationDate(undefined), "");
  });

  it("deduplicates the same Zotero paper in the global inbox", function () {
    const papers = selectCitationCenterCandidates("all-monitored", [
      candidate("same", 1, true, "2026-08-01T00:00:00.000Z"),
      candidate("same", 3, true, "2026-09-01T00:00:00.000Z"),
    ]);

    assert.lengthOf(papers, 1);
    assert.equal(papers[0].unreadCount, 3);
  });
});
