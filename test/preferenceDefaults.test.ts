import { assert } from "chai";
import { config } from "../package.json";
import {
  RECENT_PAPERS_DAYS_DEFAULT,
  RECENT_PAPERS_LIMIT_DEFAULT,
} from "../src/modules/recentPapers";
import { getAutomaticSyncIntervalMs } from "../src/modules/syncAutomatic";

/**
 * `addon/prefs.js` declares each preference's default and the code carries a
 * fallback for a stored value it cannot use. The two have to agree, and
 * nothing links them: prefs.js is a static file Zotero reads at startup, so
 * it cannot import the constant. Reading Zotero's default branch is the only
 * way to compare them, and a mismatch means a profile with a damaged value
 * silently lands somewhere other than the declared default.
 */
function declaredDefault(key: string): number {
  return Services.prefs
    .getDefaultBranch("")
    .getIntPref(`${config.prefsPrefix}.${key}`);
}

describe("declared preference defaults", function () {
  it("agrees with the viewing history's own fallbacks", function () {
    assert.equal(
      declaredDefault("recentPapersLimit"),
      RECENT_PAPERS_LIMIT_DEFAULT,
    );
    assert.equal(
      declaredDefault("recentPapersDays"),
      RECENT_PAPERS_DAYS_DEFAULT,
    );
  });

  it("agrees with the automatic sync interval's fallback", function () {
    // The fallback is private, so it is read through the conversion every
    // caller uses: an interval outside the allowed set falls back to it.
    const declared = declaredDefault("automaticSyncIntervalMinutes");
    assert.equal(getAutomaticSyncIntervalMs(9_999), declared * 60 * 1000);
  });
});
