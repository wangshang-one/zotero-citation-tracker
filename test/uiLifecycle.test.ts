import { until } from "./trackerStore/fixtures";
import { assert } from "chai";
import { anotherWindow, paneOf, tabsOf } from "./libraryTabs";
import {
  startMainWindowUi,
  stopMainWindowUi,
  registerMainWindowUi,
} from "../src/modules/mainWindowUi";

import { pluginInstance } from "./pluginInstance";

function failTest(message: string, cause?: unknown): never {
  const error = new Error(message, { cause });
  Object.defineProperty(error, "message", { enumerable: true });
  throw error;
}

describe("multi-window UI lifecycle", function () {
  it("retries a failed attachment and still cleans a second real window when the first detach fails", async function () {
    this.timeout(30000);
    const first = Zotero.getMainWindow();
    const second = await anotherWindow();
    const before = Zotero.getMainWindows;
    const original = Zotero.logError;
    const errors: string[] = [];
    const style = "zotero-craft-status-column-style";
    const sheet = (win: Window) => win.document.getElementById(style);
    const host = first.document.head ?? first.document.documentElement!;
    const append = host.append;
    const windows = [first, second as _ZoteroTypes.MainWindow];
    try {
      stopMainWindowUi();
      const plugin = pluginInstance()!;
      // Avoid a preinstalled sheet masking either side of attachment.
      await plugin.hooks.onMainWindowUnload(first);
      await plugin.hooks.onMainWindowUnload(second);
      Zotero.getMainWindows = () => windows;
      Zotero.logError = (error) => {
        errors.push(String(error));
      };
      host.append = function (...nodes) {
        if (
          nodes.some(
            (n) => typeof n !== "string" && (n as Element).id === style,
          )
        )
          throw new Error("fixture attach");
        append.apply(host, nodes);
      };
      startMainWindowUi();
      assert.isNull(sheet(first));
      assert.exists(sheet(second));
      assert.isTrue(errors.some((line) => line.includes("fixture attach")));
      host.append = append;
      registerMainWindowUi(first);
      assert.exists(sheet(first), "explicit retry");
      // Fail the first actual removal, independent of insertion order.
      const sheets = [sheet(first)!, sheet(second)!];
      const originals = sheets.map((node) => node.remove.bind(node));
      const visited: Element[] = [];
      sheets.forEach((node, index) => {
        node.remove = () => {
          visited.push(node);
          if (visited.length === 1) {
            assert.isTrue(
              sheets[1 - index].isConnected,
              "another window awaits cleanup",
            );
            throw new Error("fixture detach");
          }
          originals[index]();
        };
      });
      try {
        stopMainWindowUi();
        assert.isTrue(errors.some((line) => line.includes("fixture detach")));
        assert.lengthOf(visited, 2);
        assert.notStrictEqual(visited[0], visited[1]);
        assert.isFalse(
          visited[1].isConnected,
          "one failure cannot skip the next window",
        );
      } finally {
        originals.forEach((remove) => remove());
      }
    } finally {
      host.append = append;
      Zotero.logError = original;
      Zotero.getMainWindows = before;
      stopMainWindowUi();
      sheet(first)?.remove();
      sheet(second)?.remove();
      second.close();
      const plugin = pluginInstance()!;
      plugin.hooks.onMainWindowLoad(first);
      plugin.hooks.onLibraryViewLoad(paneOf(first).libraryView, first);
    }
  });

  it("host tab loading and unloading reach the installed bootstrap", async function () {
    this.timeout(30000);
    const main = Zotero.getMainWindow();
    const pane = paneOf(main);
    const tabs = tabsOf(main);
    const initial = tabs.selectedID;
    const hooks = pluginInstance()!.hooks as unknown as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    const loads = hooks.onLibraryViewLoad;
    const unloads = hooks.onLibraryViewUnload;
    const incoming: unknown[][] = [],
      outgoing: unknown[][] = [];
    hooks.onLibraryViewLoad = (...args) => {
      incoming.push(args);
      return loads.apply(hooks, args);
    };
    hooks.onLibraryViewUnload = (...args) => {
      outgoing.push(args);
      return unloads.apply(hooks, args);
    };
    try {
      pane.newLibraryTab();
      const id = tabs.selectedID;
      try {
        const view = await pane.waitForLibraryView(id);
        await until(
          () => incoming.some(([v, w]) => v === view && w === main),
          "bootstrap forwards the loaded tab and its window",
        );
        tabs.select(initial);
        tabs.unload(id);
        await until(
          () => outgoing.some(([v, w]) => v === view && w === main),
          "bootstrap releases the same tab",
        );
        assert.lengthOf(
          incoming.filter(([v]) => v === view),
          1,
        );
        assert.lengthOf(
          outgoing.filter(([v]) => v === view),
          1,
        );
      } finally {
        tabs.select(initial);
        tabs.close(id);
      }
    } finally {
      hooks.onLibraryViewLoad = loads;
      hooks.onLibraryViewUnload = unloads;
    }
  });

  it("keeps the process toolkit alive across main-window load and unload", async function () {
    const plugin = pluginInstance();
    if (!plugin) failTest("The Zotero Craft process instance is missing.");
    const toolkit = plugin.data.ztoolkit;
    const hooks = plugin.hooks;
    const window = Zotero.getMainWindow();
    const view = paneOf(window).libraryView;
    try {
      try {
        hooks.onMainWindowLoad(window);
        hooks.onLibraryViewLoad(view, window);
      } catch (error) {
        failTest(`Main-window load failed: ${String(error)}`, error);
      }
      if (plugin.data.ztoolkit !== toolkit) {
        failTest("Main-window load replaced the process toolkit.");
      }

      try {
        hooks.onLibraryViewUnload(view, window);
        hooks.onMainWindowUnload(window);
      } catch (error) {
        failTest(`Main-window unload failed: ${String(error)}`, error);
      }
      if (plugin.data.ztoolkit !== toolkit) {
        failTest("Main-window unload replaced the process toolkit.");
      }
    } finally {
      hooks.onMainWindowLoad(window);
      hooks.onLibraryViewLoad(view, window);
      const deadline = Date.now() + 5000;
      while (
        !window.document.getElementById("zotero-craft-status-column-style") &&
        Date.now() < deadline
      )
        await Zotero.Promise.delay(25);
      if (!window.document.getElementById("zotero-craft-status-column-style"))
        failTest("Main-window registration was not restored.");
      if (plugin.data.ztoolkit !== toolkit)
        failTest("Restoration replaced the process toolkit.");
    }
  });
});
