import { config } from "../../package.json";
import type { LocalStateComponentKey } from "../modules/localStateFiles";

type PluginPrefsMap = _ZoteroTypes.Prefs["PluginPrefsMap"];

const PREFS_PREFIX = config.prefsPrefix;

/**
 * Get preference value.
 * Wrapper of `Zotero.Prefs.get`.
 * @param key
 */
export function getPref<K extends keyof PluginPrefsMap>(
  key: K,
): PluginPrefsMap[K];
export function getPref(key: LocalStateComponentKey): string;
export function getPref(key: keyof PluginPrefsMap | LocalStateComponentKey) {
  return Zotero.Prefs.get(`${PREFS_PREFIX}.${key}`, true) as
    PluginPrefsMap[keyof PluginPrefsMap] | string;
}

/**
 * Set preference value.
 * Wrapper of `Zotero.Prefs.set`.
 * @param key
 * @param value
 */
export function setPref<K extends keyof PluginPrefsMap>(
  key: K,
  value: PluginPrefsMap[K],
): ReturnType<typeof Zotero.Prefs.set>;
export function setPref(
  key: LocalStateComponentKey,
  value: string,
): ReturnType<typeof Zotero.Prefs.set>;
export function setPref(
  key: keyof PluginPrefsMap | LocalStateComponentKey,
  value: PluginPrefsMap[keyof PluginPrefsMap] | string,
) {
  return Zotero.Prefs.set(`${PREFS_PREFIX}.${key}`, value, true);
}

/**
 * Clear preference value.
 * Wrapper of `Zotero.Prefs.clear`.
 * @param key
 */
export function clearPref(key: string) {
  return Zotero.Prefs.clear(`${PREFS_PREFIX}.${key}`, true);
}
