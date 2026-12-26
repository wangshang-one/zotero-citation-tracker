import { clearPref, getPref, setPref } from "../utils/prefs";
import { parseSyncRecoveryState } from "./syncRecovery";
import { createSyncDeviceId } from "./syncIdentity";

const DEVICE_IDENTITY_VERSION = 1;
const RUNTIME_CLEANUP_VERSION = 5;

const obsoletePreferenceKeys = [
  "enable",
  "input",
  "autoCheckEnabled",
  "autoCheckIntervalEnabled",
  "autoCheckOnStartup",
  "manualSyncEnabled",
  "automaticSyncEnabled",
  "syncFolderPath",
  "syncPrivacyConfirmed",
  "collectionCheckHistory",
  // Withdrawn with Zotero's own PDF search (0.18.x): OpenAlex is the only
  // retrieval source, so the toggle has nothing to switch.
  "pluginPdfDiscovery",
  // Window size and maximized state stopped being remembered on
  // 2026-09-22; every window opens at the shared computed default.
  "citationCenterWindowWidth",
  "citationCenterWindowHeight",
  "citationCenterWindowMaximized",
  "citationPaperWindowWidth",
  "citationPaperWindowHeight",
  "citationPaperWindowMaximized",
] as const;

/** The viewing history, which nothing uses since the list has two parts
 * (doc/design/MAIN_WINDOW_DESIGN.md, rule 8). */
const viewingHistoryKeys = [
  "centerRecentPapers",
  "citationCenterRecentPapers",
  "referenceCenterRecentPapers",
  "recentPapersLimit",
  "recentPapersDays",
] as const;

/**
 * Remove preferences from the superseded toggle-based runtimes and normalize
 * the two final, mutually exclusive mode preferences.
 */
export function cleanupObsoleteRuntimePreferences(): void {
  const previousCleanupVersion = getPref("runtimeCleanupVersion");
  if (previousCleanupVersion < RUNTIME_CLEANUP_VERSION) {
    if (previousCleanupVersion < 4)
      for (const key of obsoletePreferenceKeys) clearPref(key);
    if (previousCleanupVersion < 3) {
      // Coverage resolution is now the only authority for source
      // availability. Drop preview-era diagnostics whose `not-found` outcome
      // could otherwise disagree with the canonical DOI-bound record.
      clearPref("citationCheckDiagnostics");
    }
    for (const key of viewingHistoryKeys) clearPref(key);
    setPref("runtimeCleanupVersion", RUNTIME_CLEANUP_VERSION);
  }

  if (getPref("syncDeviceIdentityVersion") < DEVICE_IDENTITY_VERSION) {
    // 0.16.42 and earlier could replace this machine-local value with a
    // remote document's latest-writer ID. Rotate once so upgraded devices
    // regain distinct identities; old hosted rows remain safe merge inputs.
    setPref("syncDeviceId", createSyncDeviceId());
    setPref("syncDeviceIdentityVersion", DEVICE_IDENTITY_VERSION);
  }

  if (!getPref("supabaseTransportInitialized")) {
    clearPref("automaticSyncRecoveryState");
    clearPref("syncLastSuccessAt");
    setPref("syncMode", "manual");
    setPref("supabaseTransportInitialized", true);
  }

  const checkMode = getPref("checkMode");
  if (checkMode !== "manual" && checkMode !== "automatic") {
    setPref("checkMode", "automatic");
  }

  const syncMode = getPref("syncMode");
  if (syncMode !== "manual" && syncMode !== "automatic") {
    setPref("syncMode", "manual");
  }

  const recovery = getPref("automaticSyncRecoveryState");
  if (!recovery) return;
  try {
    parseSyncRecoveryState(recovery);
  } catch {
    clearPref("automaticSyncRecoveryState");
  }
}
