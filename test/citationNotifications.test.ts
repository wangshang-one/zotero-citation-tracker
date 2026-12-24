import { assert } from "chai";
import {
  addedUnreadCitationTargets,
  presentNewCitationNotification,
  updateUnreadCitationSnapshot,
  type UnreadCitationSnapshot,
} from "../src/modules/citationNotifications";
import { pluginInstance } from "./pluginInstance";
import {
  clearUnreadCitationActionIndex,
  getPaperUnreadCitationAction,
  selectLatestUnreadWork,
  updateUnreadCitationActionIndex,
} from "../src/modules/citationUnreadActions";
import type { OpenAlexCitingWork } from "../src/modules/openalex";
import { getPref, setPref } from "../src/utils/prefs";

function unread(entries: [string, string[]][]): UnreadCitationSnapshot {
  return new Map(entries.map(([paper, works]) => [paper, new Set(works)]));
}

function work(id: string, publicationDate: string | null): OpenAlexCitingWork {
  return {
    id: `https://openalex.org/${id}`,
    title: id,
    publication_date: publicationDate,
    doi: null,
    primary_location: null,
    best_oa_location: null,
  };
}

describe("citation notifications", function () {
  it("reports only newly added unread work IDs", function () {
    const previous = unread([
      ["1:AAAA", ["W1"]],
      ["2:BBBB", ["W2"]],
    ]);
    const current = unread([
      ["1:AAAA", ["W1", "W3"]],
      ["2:BBBB", ["W2"]],
      ["3:CCCC", ["W4"]],
    ]);

    assert.deepEqual(addedUnreadCitationTargets(previous, current), [
      { libraryID: 1, key: "AAAA", workIds: ["W3"] },
      { libraryID: 3, key: "CCCC", workIds: ["W4"] },
    ]);
  });

  it("does not report unchanged unread state", function () {
    const state = unread([["1:AAAA", ["W1"]]]);
    assert.deepEqual(addedUnreadCitationTargets(state, state), []);
  });

  it("updates only the citation papers named by an invalidation", function () {
    const current = unread([
      ["1:AAAA", ["W1"]],
      ["2:BBBB", ["W2"]],
    ]);
    const changed = unread([["1:AAAA", ["W3"]]]);

    assert.deepEqual(
      [
        ...updateUnreadCitationSnapshot(
          current,
          [
            { libraryID: 1, key: "AAAA" },
            { libraryID: 3, key: "CCCC" },
          ],
          changed,
        ),
      ],
      [
        ["1:AAAA", new Set(["W3"])],
        ["2:BBBB", new Set(["W2"])],
      ],
    );
  });

  it("updates context-menu unread counts without resolving every cache", async function () {
    const previousCitationState = getPref("citationState");
    try {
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
                key: "AAAA1234",
                title: "Paper",
                doi: "10.1000/paper",
              },
            },
          },
        }),
      );
      await updateUnreadCitationActionIndex(
        [{ libraryID: 1, key: "AAAA1234" }],
        false,
      );

      assert.deepEqual(
        getPaperUnreadCitationAction({
          libraryID: 1,
          key: "AAAA1234",
        } as Zotero.Item),
        { unreadCount: 1, latest: null },
      );
    } finally {
      setPref("citationState", previousCitationState);
      clearUnreadCitationActionIndex();
    }
  });

  it("selects the newest publication among unread cached works", function () {
    const selected = selectLatestUnreadWork(
      [
        work("W1", "2025-01-01"),
        work("W2", "2026-04-02"),
        work("W3", "2026-08-01"),
      ],
      ["W1", "https://openalex.org/W2"],
    );
    assert.equal(selected?.id, "https://openalex.org/W2");
  });

  it("reports new citations without creating a window", function () {
    const globals = globalThis as typeof globalThis & {
      addon?: unknown;
      ztoolkit?: unknown;
    };
    const previousAddon = globals.addon;
    const previousToolkit = globals.ztoolkit;
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()?.data.ztoolkit;
    const before = Zotero.getMainWindows().length;
    try {
      // A background check is not a user request, so it opens no main window.
      // mainWindowFocusRetention.test.ts shows that it takes no focus.
      assert.doesNotThrow(() => presentNewCitationNotification(7, 3));
      assert.equal(Zotero.getMainWindows().length, before);
    } finally {
      Zotero.ProgressWindowSet.closeAll();
      if (previousAddon === undefined) delete globals.addon;
      else globals.addon = previousAddon;
      if (previousToolkit === undefined) delete globals.ztoolkit;
      else globals.ztoolkit = previousToolkit;
    }
  });
});
