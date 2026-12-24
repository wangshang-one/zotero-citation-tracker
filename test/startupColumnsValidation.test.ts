import { assert } from "chai";
import { config } from "../package.json";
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
        // The native localization workaround is scoped to Windows Zotero 10.
        // A generic undefined exception on other hosts needs its own diagnosis.
        (Zotero.isWin &&
          Zotero.version.startsWith("10.") &&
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
    await live.hooks.onMainWindowLoad(main);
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
      await live.hooks.onMainWindowLoad(second!);
      await Zotero.Promise.delay(250);
      assert.deepEqual(columns(), initial);
      if (Zotero.isWin && Zotero.version.startsWith("10.")) {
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
        pluginID: "citation-tracker-startup-audit@test",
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
