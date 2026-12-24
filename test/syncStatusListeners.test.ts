import { assert } from "chai";
import { notifySyncStatusListeners } from "../src/modules/syncStatusListeners";

describe("sync status listener isolation", function () {
  it("continues to other observers when a callback and error logging both fail", function () {
    const original = Zotero.logError;
    let observed = 0;
    Zotero.logError = () => {
      throw new Error("log unavailable");
    };
    try {
      const listeners = new Set([
        () => {
          throw new Error("observer");
        },
        () => {
          observed++;
        },
      ]);
      assert.doesNotThrow(() => notifySyncStatusListeners(listeners));
      assert.equal(observed, 1);
    } finally {
      Zotero.logError = original;
    }
  });
});
