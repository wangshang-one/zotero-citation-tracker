/** The part of the settings that explains and repairs the synchronization. */
export const SYNC_SETTINGS = "#citationtracker-sync-title";

/** Opens the plugin's page of Zotero's settings, at one part of it if named.
 * Zotero goes to it in a settings window that is open already. */
export function openSettings(scrollTo?: string): void {
  const pane = Zotero.PreferencePanes.pluginPanes.find(
    ({ pluginID }) => pluginID === addon.data.config.addonID,
  );
  Zotero.Utilities.Internal.openPreferences(pane?.id ?? "", { scrollTo });
}
