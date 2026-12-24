import { assert } from "chai";
import { config } from "../package.json";
import { cleanupObsoleteRuntimePreferences } from "../src/modules/runtimePreferenceCleanup";
import { clearPref, getPref, setPref } from "../src/utils/prefs";

/** Keys the plugin stopped writing. They stay in an upgraded profile until a
 * cleanup pass clears them, so the pass and its version must move together:
 * a key added to the list without a version bump clears nothing on the
 * profiles that still hold it. */
const retiredKeys = [
  "pluginPdfDiscovery",
  "citationCenterWindowWidth",
  "citationCenterWindowHeight",
  "citationCenterWindowMaximized",
  "citationPaperWindowWidth",
  "citationPaperWindowHeight",
  "citationPaperWindowMaximized",
] as const;

const hasUserValue = (key: string): boolean =>
  Services.prefs.prefHasUserValue(`${config.prefsPrefix}.${key}`);

describe("obsolete runtime preference cleanup", function () {
  let saved = { cleanupVersion: 0, checkMode: "", syncMode: "" };

  before(function () {
    saved = {
      cleanupVersion: getPref("runtimeCleanupVersion"),
      checkMode: getPref("checkMode"),
      syncMode: getPref("syncMode"),
    };
  });

  after(function () {
    setPref("runtimeCleanupVersion", saved.cleanupVersion);
    setPref("checkMode", saved.checkMode);
    setPref("syncMode", saved.syncMode);
    for (const key of retiredKeys) clearPref(key);
  });

  it("clears the keys the plugin no longer writes", function () {
    for (const key of retiredKeys)
      Services.prefs.setCharPref(`${config.prefsPrefix}.${key}`, "stale");
    setPref("runtimeCleanupVersion", 0);

    cleanupObsoleteRuntimePreferences();

    for (const key of retiredKeys)
      assert.isFalse(hasUserValue(key), `${key} survived the cleanup`);
  });

  it("raises the recorded version so an upgraded profile runs the pass once", function () {
    setPref("runtimeCleanupVersion", 0);

    cleanupObsoleteRuntimePreferences();
    const afterFirstPass = getPref("runtimeCleanupVersion");

    assert.isAbove(afterFirstPass, 0);
    cleanupObsoleteRuntimePreferences();
    assert.strictEqual(getPref("runtimeCleanupVersion"), afterFirstPass);
  });
});
