import { assert } from "chai";
import { config } from "../package.json";

const startupErrors = Services.console
  .getMessageArray()
  .map((m) => m.message)
  .filter((m) => /uncaught exception: undefined/.test(m));
const ids = ["minimize", "maximize", "restore-down", "close"].map(
  (name) => `browser-window-${name}-button`,
);

async function bootstrapURI() {
  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs",
  );
  const addon = await AddonManager.getAddonByID(config.addonID);
  return addon!.getResourceURI("bootstrap.js").spec;
}

describe("native window localization compatibility", function () {
  it("has no undefined rejection during real cold startup and resolves native button strings", async function () {
    if (!Zotero.isWin || !Zotero.version.startsWith("10.")) this.skip();
    assert.deepEqual(startupErrors, []);
    const window = Zotero.getMainWindow();
    const messages = await window.document.l10n!.formatMessages(
      ids.map((id) => ({ id })),
    );
    assert.lengthOf(messages, 4);
    assert.isTrue(messages.every((message) => !!message));
    assert.equal(
      window.document.querySelectorAll(
        'link[rel="localization"][href="browser/browser.ftl"]',
      ).length,
      1,
    );
  });

  for (const mode of [
    "affected",
    "already-loaded",
    "closed",
    "other-window",
    "no-controls",
    "older-version",
    "future-version",
    "other-platform",
  ]) {
    it(`handles ${mode} at scope load without duplicate native resources`, async function () {
      let inserted = mode === "already-loaded";
      let calls = 0;
      const window = {
        closed: mode === "closed",
        document: {
          documentURI:
            mode === "other-window"
              ? "about:blank"
              : "chrome://zotero/content/zoteroPane.xhtml",
          querySelector(selector: string) {
            return selector.startsWith("link")
              ? inserted
              : mode !== "no-controls";
          },
        },
        MozXULElement: {
          insertFTLIfNeeded(path: string) {
            assert.equal(path, "browser/browser.ftl");
            calls += 1;
            inserted = true;
          },
        },
      };
      const scope = {
        Zotero: {
          version:
            mode === "older-version"
              ? "9.0"
              : mode === "future-version"
                ? "11.0"
                : "10.0.1",
          isWin: mode !== "other-platform",
          getMainWindows: () => [window],
          logError(error: unknown) {
            throw error;
          },
        },
        prepareNativeWindowLocalization: undefined as unknown as (
          window: unknown,
        ) => void,
      };
      Services.scriptloader.loadSubScript(await bootstrapURI(), scope);
      scope.prepareNativeWindowLocalization(window);
      scope.prepareNativeWindowLocalization(window);
      assert.equal(calls, mode === "affected" ? 1 : 0);
    });
  }
});
