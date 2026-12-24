/**
 * The notice after a start (settingsContract.ts): a computer that was synchronized in the
 * old way does not go on by itself, and its user has to know.
 */
import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import { hostedAccountIsConfigured } from "../supabaseRuntime";
import { askUser } from "./question";
import type { SyncNoticeEnvironment } from "./settingsContract";

export async function offerSynchronization(
  environment: SyncNoticeEnvironment,
): Promise<void> {
  if (!environment.configured() || environment.declined()) return;
  try {
    if (await environment.account()) return;
  } catch (error) {
    // It is not known to be unlinked.
    Zotero.logError(error as Error);
    return;
  }
  const answer = await environment.ask();
  if (answer === "settings") environment.openSettings();
  else if (answer === "never") environment.decline();
}

export function productionSyncNotice(
  account: SyncNoticeEnvironment["account"],
  openSettings: SyncNoticeEnvironment["openSettings"],
): SyncNoticeEnvironment {
  return {
    configured: hostedAccountIsConfigured,
    account,
    declined: () => getPref("trackerSyncDeclined"),
    decline: () => void setPref("trackerSyncDeclined", true),
    ask: async () => {
      const button = askUser(getString("tracker-sync-notice"), [
        getString("tracker-sync-notice-settings"),
        getString("tracker-sync-notice-later"),
        getString("tracker-sync-notice-never"),
      ]);
      return button === 0 ? "settings" : button === 2 ? "never" : "later";
    },
    openSettings,
  };
}
