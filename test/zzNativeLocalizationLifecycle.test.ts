import { assert } from "chai";
import { config } from "../package.json";
import { pluginInstance } from "./pluginInstance";

describe("native localization across real add-on disable and enable", function () {
  this.timeout(20000);

  it("keeps the native resource usable through disable, enable and repeated enable", async function () {
    if (!Zotero.isWin || !Zotero.version.startsWith("10.")) this.skip();
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const extension = await AddonManager.getAddonByID(config.addonID);
    const window = Zotero.getMainWindow();
    const selector = 'link[rel="localization"][href="browser/browser.ftl"]';
    const targetErrors = () =>
      Services.console
        .getMessageArray()
        .map((m) => m.message)
        .filter((m) => /uncaught exception: undefined|_resetColumns/.test(m));
    const before = targetErrors();
    const previousService = pluginInstance()?.data.relationships;
    assert.exists(previousService);
    let released = 0;
    previousService!.register({}, () => released++);
    try {
      await extension!.disable();
      await Zotero.Promise.delay(200);
      assert.equal(window.document.querySelectorAll(selector).length, 1);
      assert.deepEqual(targetErrors(), before);
      assert.equal(released, 1, "disable releases relationship owners");
      assert.isUndefined(pluginInstance(), "disabled instance is removed");
      const stopped = await Promise.allSettled([
        previousService!.getMetadata([]),
      ]);
      assert.equal(
        stopped[0].status,
        "rejected",
        "old service rejects new reads",
      );
    } finally {
      await extension!.enable();
    }
    const deadline = Date.now() + 10000;
    while (!pluginInstance()?.data.initialized && Date.now() < deadline) {
      await Zotero.Promise.delay(25);
    }
    assert.isTrue(pluginInstance()?.data.initialized);
    const nextService = pluginInstance()?.data.relationships;
    assert.exists(nextService);
    assert.notStrictEqual(nextService, previousService);
    assert.deepEqual((await nextService!.getMetadata([])).works, []);
    await extension!.enable();
    await Zotero.Promise.delay(200);
    assert.strictEqual(pluginInstance()?.data.relationships, nextService);
    assert.equal(released, 1, "repeated enable does not revisit old owners");
    assert.equal(window.document.querySelectorAll(selector).length, 1);
    const message = await window.document.l10n!.formatMessages([
      { id: "browser-window-close-button" },
    ]);
    assert.exists(message[0]);
    assert.deepEqual(targetErrors(), before);
  });
});
