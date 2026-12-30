import { paneOf } from "./libraryTabs";
import { assert } from "chai";
import { config } from "../package.json";
import { COLUMN_SIGN } from "../src/modules/trackingColumn";
import { pluginInstance } from "./pluginInstance";

/**
 * `ZoteroPane.collectionsView` and `itemsView` are `false` until the native
 * tree mounts. These tests already require a mounted tree, so narrow the
 * union once here instead of asserting at every call site.
 */
function mountedView<T>(view: T | false, name: string): T {
  if (!view) throw new Error(`Native ${name} is not mounted.`);
  return view;
}

const targetErrors = () =>
  Services.console
    .getMessageArray()
    .map((message) => message.message)
    .filter(
      (message) =>
        /_resetColumns|this\.tree is undefined/.test(message) ||
        // Check the native labels after removal of the Windows workaround.
        // A generic undefined exception on other hosts needs its own diagnosis.
        (Zotero.isWin &&
          Zotero.version.startsWith("11.") &&
          /uncaught exception: undefined/.test(message)),
    );

// Captured when modules load, before Mocha executes any test body.
const beforeAnyTest = targetErrors();

describe("Native startup column regression audit", function () {
  this.timeout(15000);

  it("has no target error recorded during isolated cold startup", async function () {
    const pane = Zotero.getMainWindow().ZoteroPane;
    await mountedView(pane.collectionsView, "collectionsView").waitForLoad();
    await mountedView(pane.itemsView, "itemsView").waitForLoad();
    assert.deepEqual(
      beforeAnyTest,
      [],
      `Before any test (Zotero ${Zotero.version}): ${JSON.stringify(beforeAnyTest)}`,
    );
    assert.deepEqual(targetErrors(), []);
  });

  it("shows an eye without a word at the head of its column, like the clip of the attachments", async function () {
    const doc = Zotero.getMainWindow().document;
    const head = doc.querySelector(
      `#zotero-items-tree .virtualized-table-header .icon-bg[style*="${COLUMN_SIGN}"]`,
    ) as HTMLElement;
    assert.exists(head, "the column is shown with its sign");
    const label = head.closest(".label") as HTMLElement;
    assert.equal(label.textContent, "");
    assert.equal(label.title, "Monitor");
    const look = doc.defaultView!.getComputedStyle(head)!;
    const clip = doc.querySelector(
      "#zotero-items-tree .virtualized-table-header .hasAttachment .icon-css",
    );
    assert.exists(clip);
    assert.equal(look.fill, doc.defaultView!.getComputedStyle(clip!)!.fill);
    assert.equal(look.getPropertyValue("-moz-context-properties"), "fill");
    const source = await (await fetch(COLUMN_SIGN)).text();
    assert.include(source, "context-fill", "Zotero has the sign");
  });

  it("keeps one registered status column across repeated window hooks and a second main window", async function () {
    const manager = Zotero.ItemTreeManager as unknown as {
      getCustomColumns(): Array<{ pluginID: string; dataKey: string }>;
    };
    const columns = () =>
      manager.getCustomColumns().filter((c) => c.pluginID === config.addonID);
    const initial = columns();
    assert.lengthOf(
      initial,
      1,
      "Startup must actually register Citation Status",
    );
    const live = pluginInstance()!;
    const original = Zotero.getMainWindows();
    const main = Zotero.getMainWindow();
    await live.hooks.onMainWindowLoad(main);
    live.hooks.onLibraryViewLoad(paneOf(main).libraryView, main);
    await live.hooks.onMainWindowLoad(main);
    live.hooks.onLibraryViewLoad(paneOf(main).libraryView, main);
    let second: _ZoteroTypes.MainWindow | undefined;
    try {
      Zotero.openMainWindow();
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        second = Zotero.getMainWindows().find((win) => !original.includes(win));
        if (second?.ZoteroPane?.collectionsView && second.ZoteroPane.itemsView)
          break;
        await Zotero.Promise.delay(25);
      }
      assert.exists(
        second?.ZoteroPane?.itemsView,
        "Second main window must load",
      );
      await mountedView(
        second!.ZoteroPane.collectionsView,
        "collectionsView",
      ).waitForLoad();
      await mountedView(
        second!.ZoteroPane.itemsView,
        "itemsView",
      ).waitForLoad();
      await live.hooks.onMainWindowLoad(second!);
      live.hooks.onLibraryViewLoad(paneOf(second!).libraryView, second!);
      await live.hooks.onMainWindowLoad(second!);
      live.hooks.onLibraryViewLoad(paneOf(second!).libraryView, second!);
      await Zotero.Promise.delay(250);
      assert.deepEqual(columns(), initial);
      if (Zotero.isWin && Zotero.version.startsWith("11.")) {
        const nativeMessages = await second!.document.l10n!.formatMessages(
          ["minimize", "maximize", "restore-down", "close"].map((name) => ({
            id: `browser-window-${name}-button`,
          })),
        );
        assert.isTrue(nativeMessages.every((message) => !!message));
      }
      assert.deepEqual(targetErrors(), []);
    } finally {
      for (const win of Zotero.getMainWindows().filter(
        (win) => !original.includes(win),
      )) {
        for (const view of paneOf(win).libraryViews)
          live.hooks.onLibraryViewUnload(view, win);
        await live.hooks.onMainWindowUnload(win);
        win.close();
      }
    }
    await Zotero.Promise.delay(250);
    assert.deepEqual(columns(), initial);
    assert.deepEqual(targetErrors(), []);
  });

  it("registers, refreshes and unregisters native columns after readiness", async function () {
    const tree = mountedView(
      Zotero.getMainWindow().ZoteroPane.itemsView,
      "itemsView",
    );
    await tree.waitForLoad();
    const before = targetErrors();
    for (let index = 0; index < 3; index++) {
      const key = Zotero.ItemTreeManager.registerColumn({
        dataKey: `startup-regression-audit-${index}`,
        pluginID: "zotero-craft-startup-audit@test",
        label: "Startup audit",
        enabledTreeIDs: ["main"],
        dataProvider: () => "",
      });
      assert.isString(key);
      try {
        // Notifier delivery and React updates are asynchronous; allow their
        // callbacks to run before inspecting errors. This is a test-only wait.
        await Zotero.Promise.delay(200);
        Zotero.ItemTreeManager.refreshColumns();
        await Zotero.Promise.delay(200);
      } finally {
        Zotero.ItemTreeManager.unregisterColumn(key as string);
      }
      await Zotero.Promise.delay(200);
    }
    assert.deepEqual(targetErrors(), before);
  });
});
