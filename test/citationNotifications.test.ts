import { assert } from "chai";
import { config } from "../package.json";
import {
  addedUnreadCitationTargets,
  disposeCitationNotifications,
  notifyAutomaticNewCitations,
  presentNewCitationNotification,
  updateUnreadCitationSnapshot,
  type UnreadCitationSnapshot,
} from "../src/modules/citationNotifications";
import { pluginInstance } from "./pluginInstance";
import {
  clearUnreadCitationActionIndex,
  getPaperUnreadCitationAction,
  selectLatestUnreadWork,
} from "../src/modules/citationUnreadActions";
import type { OpenAlexCitingWork } from "../src/modules/openalex";
import { getString } from "../src/utils/locale";
import { createNotification } from "../src/utils/notification";
import { recordCitationCoverageSuccess } from "../src/modules/citationCoverageState";
import { markCitationRead } from "../src/modules/citationState";
import { day } from "./trackerStore/records";
import { realDelay } from "./testClock";
import {
  cleanupRuntime,
  recordHistory,
  startEmptyStore,
} from "./trackerStore/fixtures";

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

/** Seven new citations in three papers. */
const NEWS = [
  { libraryID: 1, key: "AAAA1234", workIds: ["W1", "W2", "W3", "W4"] },
  { libraryID: 1, key: "BBBB1234", workIds: ["W5", "W6"] },
  { libraryID: 1, key: "CCCC1234", workIds: ["W7"] },
];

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
    const paper = {
      libraryID: 1,
      key: "AAAA1234",
      getField: () => "10.1000/counted",
    } as unknown as Zotero.Item;
    const history = { seed: "W100", read: ["W200"], start: day(1) };
    const count = (unreadCount: number) => ({
      unreadCount,
      latest: null,
      countAvailability: "current" as const,
      // Nothing reads the cards for the count alone.
      latestAvailability: "unavailable" as const,
    });
    try {
      const runtime = await startEmptyStore();
      assert.deepEqual(getPaperUnreadCitationAction(paper), count(0));
      await recordHistory(runtime, paper, {
        ...{ ...history, unread: ["W201"], at: day(2) },
      });
      assert.deepEqual(
        getPaperUnreadCitationAction(paper),
        count(0),
        "not of a DOI that was not looked up",
      );
      await recordCitationCoverageSuccess(paper, "W100");
      assert.deepEqual(getPaperUnreadCitationAction(paper), count(1));
      assert.isTrue(await markCitationRead("W100", "W201", paper));
      assert.deepEqual(getPaperUnreadCitationAction(paper), count(0));
    } finally {
      clearUnreadCitationActionIndex();
      await cleanupRuntime();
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
      assert.doesNotThrow(() => presentNewCitationNotification(NEWS));
      assert.equal(Zotero.getMainWindows().length, before);
    } finally {
      Zotero.ProgressWindowSet.closeAll();
      if (previousAddon === undefined) delete globals.addon;
      else globals.addon = previousAddon;
      if (previousToolkit === undefined) delete globals.ztoolkit;
      else globals.ztoolkit = previousToolkit;
    }
  });

  it("shows a notification as one surface in Zotero's colours, with the icon and one line", async function () {
    const globals = globalThis as { addon?: unknown; ztoolkit?: unknown };
    const { addon, ztoolkit } = globals;
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()?.data.ztoolkit;
    const theme = "browser.theme.toolbar-theme";
    const opened: Window[] = [];
    const observer = {
      observe: (subject: unknown, topic: string) => {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    Services.ww.registerNotification(observer);
    try {
      for (const [scheme, value] of [
        ["dark", 0],
        ["light", 1],
      ] as const) {
        Services.prefs.setIntPref(theme, value);
        opened.length = 0;
        presentNewCitationNotification(NEWS);
        const lines = () => [
          ...(opened[0]?.document?.querySelectorAll<HTMLElement>(
            ".zotero-progress-item-hbox",
          ) ?? []),
        ];
        for (let tries = 0; tries < 200 && !lines().length; tries++)
          await realDelay(25);
        assert.deepEqual(
          lines().map((line) => line.textContent),
          [
            getString("notification-new-citations-summary", {
              args: { citations: 7, papers: 3 },
            }),
          ],
          "one line says how many in how many papers",
        );
        const [window] = opened;
        const root = window.document.documentElement!;
        const style = (element: Element, pseudo?: string) =>
          window.getComputedStyle(element, pseudo)!;
        assert.isTrue(
          window.matchMedia(`(prefers-color-scheme: ${scheme})`)!.matches,
        );
        // The frame that Windows leaves around a window that draws its own
        // title bar is painted white.
        assert.isFalse(root.hasAttribute("customtitlebar"), scheme);
        const surface = window.document.getElementById(
          "zotero-progress-text-box",
        )!;
        const swatch = window.document.createElement("span");
        swatch.style.backgroundColor = "var(--material-background)";
        swatch.style.color = "var(--fill-primary)";
        root.append(swatch);
        assert.equal(
          style(surface).backgroundColor,
          style(swatch).backgroundColor,
          `the background of Zotero, ${scheme}`,
        );
        assert.equal(
          style(lines()[0]).color,
          style(swatch).color,
          `the text colour of Zotero, ${scheme}`,
        );
        assert.equal(style(lines()[0]).opacity, "1", "the line is not faded");
        swatch.remove();
        // On Linux transparency needs a compositor.
        if (!Zotero.isLinux)
          assert.equal(
            style(root).backgroundColor,
            "rgba(0, 0, 0, 0)",
            "the desktop shows outside of the corners",
          );
        if (Zotero.isWin)
          assert.equal(
            root.getAttribute("hidechrome"),
            "true",
            "Windows draws no square line around it",
          );
        assert.equal(style(surface).borderTopWidth, "1px", "a thin edge");
        assert.notEqual(
          style(surface).borderTopColor,
          style(surface).backgroundColor,
        );
        const filled = surface.getBoundingClientRect();
        assert.closeTo(filled.left, 0, 0.5);
        assert.closeTo(filled.top, 0, 0.5);
        assert.closeTo(filled.right, window.innerWidth, 1, "it fills the");
        assert.closeTo(filled.bottom, window.innerHeight, 1, "window");
        for (const part of surface.querySelectorAll("label, description")) {
          const { left, top, right, bottom } = part.getBoundingClientRect();
          assert.isTrue(
            left >= filled.left + 10 &&
              top >= filled.top + 10 &&
              right <= filled.right - 10 &&
              bottom <= filled.bottom - 10,
            `nothing is cut off or in a corner: ${part.textContent}`,
          );
        }
        assert.include(
          style(
            window.document.getElementById("zotero-progress-text-headline")!,
            "::before",
          ).backgroundImage,
          "/content/icons/favicon.png",
          "the icon of the plugin stands at the title",
        );
        Zotero.ProgressWindowSet.closeAll();
      }
    } finally {
      Services.ww.unregisterNotification(observer);
      Zotero.ProgressWindowSet.closeAll();
      Services.prefs.clearUserPref(theme);
      Object.assign(globals, { addon, ztoolkit });
    }
  });

  it("has the hand and the words for its click, which no other notice has", async function () {
    const globals = globalThis as { addon?: unknown; ztoolkit?: unknown };
    const { addon, ztoolkit } = globals;
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()?.data.ztoolkit;
    const opened: Window[] = [];
    const observer = {
      observe: (subject: unknown, topic: string) => {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    const look = async (show: () => void) => {
      opened.length = 0;
      show();
      const line = () =>
        opened[0]?.document?.querySelector(".zotero-progress-item-hbox");
      for (let tries = 0; tries < 200 && !line(); tries++) await realDelay(25);
      assert.exists(line(), "the notice shows");
      const root = opened[0].document.documentElement!;
      const parts = root.querySelectorAll("vbox, hbox, label, description");
      const words = opened[0].document.createRange();
      words.selectNodeContents(line()!.querySelector("description")!);
      return {
        radius: opened[0].getComputedStyle(
          opened[0].document.getElementById("zotero-progress-text-box")!,
        )!.borderTopLeftRadius,
        rows: new Set([...words.getClientRects()!].map(({ top }) => top)).size,
        text: line()!.textContent,
        cursors: new Set(
          [root, ...parts].map(
            (element) => opened[0].getComputedStyle(element)!.cursor,
          ),
        ),
      };
    };
    Services.ww.registerNotification(observer);
    try {
      const news = await look(() =>
        notifyAutomaticNewCitations(
          Array.from({ length: 128 }, (_, paper) => ({
            libraryID: 1,
            key: `AAAA1${paper + 100}`,
            workIds: Array.from({ length: 10 }, (_, work) => `W${work + 1}`),
          })),
        ),
      );
      assert.equal(
        news.text?.replace(/[\u2068\u2069]/g, ""),
        "1,280 new citations in 128 papers. Click to view.",
      );
      assert.equal(news.rows, 1, "the line is not broken");
      assert.deepEqual([...news.cursors], ["pointer"]);
      const other = await look(() =>
        createNotification("Other", 8000)
          .createLine({ text: "A check is running" })
          .show(),
      );
      assert.isFalse(other.cursors.has("pointer"));
      for (const { radius } of [news, other]) assert.equal(radius, "10px");
      const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
      const chinese = await IOUtils.readUTF8(
        PathUtils.join(
          profile.parent!.parent!.path,
          ...["build", "addon", "locale", "zh-CN"],
          `${config.addonRef}-addon.ftl`,
        ),
      );
      assert.match(
        chinese,
        /new-citations-summary = .+ 篇引用。点击查看。\r?\n/,
      );
    } finally {
      Services.ww.unregisterNotification(observer);
      disposeCitationNotifications();
      Zotero.ProgressWindowSet.closeAll();
      Object.assign(globals, { addon, ztoolkit });
    }
  });
});
