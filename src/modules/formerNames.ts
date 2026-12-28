import { config } from "../../package.json";

export const FORMER = {
  id: "zotero-citation-tracker@wangshang-one",
  prefsPrefix: "extensions.zotero.citationtracker",
  openAlexRealm: "Citation Tracker OpenAlex API key",
  supabaseRealm: "Citation Tracker Supabase refresh token",
  logFormat: "citation-tracker-changes",
} as const;

export async function formerPluginStands(
  ask?: (id: string) => Promise<unknown>,
): Promise<boolean> {
  try {
    if (!ask) {
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      ) as unknown as {
        AddonManager: { getAddonByID(id: string): Promise<unknown> };
      };
      ask = (id) => AddonManager.getAddonByID(id);
    }
    return (await ask(FORMER.id)) != null;
  } catch {
    return true;
  }
}

export function takeFormerSettings(): void {
  const { prefs } = Services;
  const prefix = FORMER.prefsPrefix + ".";
  for (const name of prefs.getChildList(prefix)) {
    if (!prefs.prefHasUserValue(name)) continue;
    const target = config.prefsPrefix + "." + name.slice(prefix.length);
    if (!prefs.prefHasUserValue(target)) {
      switch (prefs.getPrefType(name)) {
        case prefs.PREF_STRING:
          prefs.setStringPref(target, prefs.getStringPref(name));
          break;
        case prefs.PREF_INT:
          prefs.setIntPref(target, prefs.getIntPref(name));
          break;
        case prefs.PREF_BOOL:
          prefs.setBoolPref(target, prefs.getBoolPref(name));
          break;
        default:
          continue;
      }
    }
    prefs.clearUserPref(name);
  }
}

export const OPENALEX_REALM = "Zotero Craft OpenAlex API key";
export const REFRESH_TOKEN_REALM = "Zotero Craft Supabase refresh token";

function refused() {
  Zotero.logError(
    new Error("Could not move a former login. Will retry at the next start."),
  );
}

export async function takeFormerLogins(
  manager?: nsILoginManager,
): Promise<void> {
  try {
    manager ??= Cc["@mozilla.org/login-manager;1"].getService(
      Ci.nsILoginManager,
    );
    const logins: nsILoginInfo[] = await manager.getAllLogins();
    for (const login of logins) {
      const realm =
        login.httpRealm === FORMER.openAlexRealm
          ? OPENALEX_REALM
          : login.httpRealm === FORMER.supabaseRealm
            ? REFRESH_TOKEN_REALM
            : undefined;
      if (!realm) continue;
      try {
        if (
          logins.some(
            (other) =>
              other.httpRealm === realm &&
              other.origin === login.origin &&
              other.username === login.username,
          )
        ) {
          manager.removeLogin(login);
        } else {
          const changed = login.clone();
          changed.httpRealm = realm;
          manager.modifyLogin(login, changed);
        }
      } catch {
        refused();
      }
    }
  } catch {
    refused();
  }
}
