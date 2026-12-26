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

/** What a profile of 0.24.0 can hold of the viewing history of the window that
 * the list Recent showed (doc/design/MAIN_WINDOW_DESIGN.md, rule 8). */
const viewingHistory: Record<string, string | number> = {
  centerRecentPapers: '[{"key":"1:ABCD2345","title":"A viewed paper"}]',
  citationCenterRecentPapers: '["1:ABCD2345"]',
  referenceCenterRecentPapers: '["remote:id:W9"]',
  recentPapersLimit: 50,
  recentPapersDays: 90,
};
const setHistory = () => {
  for (const [key, value] of Object.entries(viewingHistory))
    if (typeof value === "number")
      Services.prefs.setIntPref(`${config.prefsPrefix}.${key}`, value);
    else Services.prefs.setStringPref(`${config.prefsPrefix}.${key}`, value);
};
/** Every value of the plugin that the profile holds of its own. */
const everything = () => {
  const branch = Services.prefs.getBranch(`${config.prefsPrefix}.`);
  return new Map(
    branch
      .getChildList("")
      .filter((key) => branch.prefHasUserValue(key))
      .map((key) => {
        const type = branch.getPrefType(key);
        return [
          key,
          type === branch.PREF_BOOL
            ? branch.getBoolPref(key)
            : type === branch.PREF_INT
              ? branch.getIntPref(key)
              : branch.getStringPref(key),
        ];
      }),
  );
};

/** Clears the history, or puts a broken one in its place. */
const spoilHistory = (values?: Record<string, string | number | boolean>) => {
  for (const key of Object.keys(viewingHistory)) {
    const name = `${config.prefsPrefix}.${key}`;
    Services.prefs.clearUserPref(name);
    const value = values?.[key];
    if (typeof value === "string") Services.prefs.setStringPref(name, value);
    else if (typeof value === "number") Services.prefs.setIntPref(name, value);
    else if (typeof value === "boolean")
      Services.prefs.setBoolPref(name, value);
  }
};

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

  for (const [what, history] of [
    ["none of it", undefined],
    [
      "values of the wrong kind",
      {
        centerRecentPapers: "[{not JSON",
        citationCenterRecentPapers: 7,
        referenceCenterRecentPapers: "",
        recentPapersLimit: "many",
        recentPapersDays: true,
      },
    ],
  ] as const)
    it(`clears the viewing history of a profile that holds ${what}`, function () {
      try {
        spoilHistory(history);
        const expected = everything();
        for (const key of Object.keys(viewingHistory)) expected.delete(key);
        setPref("runtimeCleanupVersion", 4);
        cleanupObsoleteRuntimePreferences();
        const after = everything();
        assert.isAbove(Number(after.get("runtimeCleanupVersion")), 4);
        for (const values of [after, expected])
          values.delete("runtimeCleanupVersion");
        assert.deepEqual([...after].sort(), [...expected].sort());
      } finally {
        spoilHistory();
      }
    });

  it("clears the viewing history of a profile of 0.24.0 once, and nothing else", function () {
    // What stands beside it: a paper monitored, a mark, settings, a value of
    // the first list, and one that no code knows.
    const others = {
      citationState: '{"kept":true}',
      monitoredPapers: '["1:ABCD2345"]',
      citationCenterSidebarRatio: "0.4",
      pluginPdfDiscovery: "of an older list",
      somethingUnknown: "kept",
    };
    const own = everything();
    try {
      for (const [key, value] of Object.entries(others))
        Services.prefs.setStringPref(`${config.prefsPrefix}.${key}`, value);
      setHistory();
      setPref("runtimeCleanupVersion", 4);
      const expected = everything();
      for (const key of Object.keys(viewingHistory)) expected.delete(key);
      expected.delete("runtimeCleanupVersion");

      cleanupObsoleteRuntimePreferences();

      const after = everything();
      assert.isAbove(Number(after.get("runtimeCleanupVersion")), 4);
      after.delete("runtimeCleanupVersion");
      assert.deepEqual([...after].sort(), [...expected].sort());

      // Whatever is stored by the next start stays, also the same names.
      setHistory();
      Services.prefs.setStringPref(
        `${config.prefsPrefix}.somethingUnknown`,
        "later",
      );
      const later = everything();
      cleanupObsoleteRuntimePreferences();
      assert.deepEqual([...everything()].sort(), [...later].sort());
    } finally {
      for (const key of [
        ...Object.keys(others),
        ...Object.keys(viewingHistory),
      ]) {
        const name = `${config.prefsPrefix}.${key}`;
        const value = own.get(key);
        Services.prefs.clearUserPref(name);
        if (typeof value === "string")
          Services.prefs.setStringPref(name, value);
        else if (typeof value === "number")
          Services.prefs.setIntPref(name, value);
      }
    }
  });
});
