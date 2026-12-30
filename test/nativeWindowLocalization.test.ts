import { assert } from "chai";

const startupErrors = Services.console
  .getMessageArray()
  .map((m) => m.message)
  .filter((m) => /uncaught exception: undefined/.test(m));
const ids = ["minimize", "maximize", "restore-down", "close"].map(
  (name) => `browser-window-${name}-button`,
);

describe("native window localization compatibility", function () {
  it("has no undefined rejection during real cold startup and resolves native button strings", async function () {
    if (!Zotero.isWin || !Zotero.version.startsWith("11.")) this.skip();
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
});
