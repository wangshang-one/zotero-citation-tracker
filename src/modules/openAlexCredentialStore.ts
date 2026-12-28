import { clearPref, getPref } from "../utils/prefs";
import type { PublicationTicket } from "../utils/publication";
import { openAlexKeyChanged } from "./automaticCheckPause";
import { FORMER, OPENALEX_REALM } from "./formerNames";

const OPENALEX_ORIGIN = "https://api.openalex.org";
const OPENALEX_USERNAME = "OpenAlex";
const NO_FORM_ACTION_ORIGIN = null as unknown as string;

export interface OpenAlexCredentialStore {
  load(): Promise<string | null>;
  save(apiKey: string): Promise<void>;
  remove(): Promise<void>;
}

let currentApiKey = "";

// Separate store instances write the same login. A rejection reaches its
// caller while the next write can proceed.
let writes = Promise.resolve();
function writeLogin(action: () => Promise<void>): Promise<void> {
  const result = writes.then(action);
  writes = result.catch(() => {});
  return result;
}

export class ZoteroOpenAlexCredentialStore implements OpenAlexCredentialStore {
  async load(): Promise<string | null> {
    return this.findLogin()?.password ?? null;
  }

  save(apiKey: string): Promise<void> {
    return writeLogin(async () => {
      const manager = getLoginManager();
      const existing = this.findLogin();
      const login = createLoginInfo(apiKey.trim());
      if (existing) {
        manager.modifyLogin(existing, login);
      } else await manager.addLoginAsync(login);
      this.removeFormer(manager);
    });
  }

  remove(): Promise<void> {
    return writeLogin(async () => {
      const manager = getLoginManager();
      this.removeFormer(manager);
      for (const login of manager.findLogins(
        OPENALEX_ORIGIN,
        NO_FORM_ACTION_ORIGIN,
        OPENALEX_REALM,
      )) {
        manager.removeLogin(login);
      }
    });
  }

  private removeFormer(manager: nsILoginManager): void {
    for (const login of manager.findLogins(
      OPENALEX_ORIGIN,
      NO_FORM_ACTION_ORIGIN,
      FORMER.openAlexRealm,
    ))
      manager.removeLogin(login);
  }

  private findLogin(): nsILoginInfo | null {
    return (
      getLoginManager().findLogins(
        OPENALEX_ORIGIN,
        NO_FORM_ACTION_ORIGIN,
        OPENALEX_REALM,
      )[0] ?? null
    );
  }
}

export async function initializeOpenAlexCredential(
  store: OpenAlexCredentialStore = new ZoteroOpenAlexCredentialStore(),
  legacyApiKey = getPref("openAlexApiKey") || "",
): Promise<string> {
  let protectedKey = "";
  try {
    protectedKey = (await store.load())?.trim() || "";
  } catch (error) {
    Zotero.logError(error as Error);
  }
  const legacyKey = legacyApiKey.trim();
  currentApiKey = protectedKey || legacyKey;
  if (!protectedKey && legacyKey) {
    try {
      await store.save(legacyKey);
      clearPref("openAlexApiKey");
    } catch (error) {
      // Keep the legacy value for this run and retry migration at the next
      // startup. Losing the only credential is worse than postponing cleanup.
      Zotero.logError(error as Error);
    }
  } else if (legacyKey) {
    clearPref("openAlexApiKey");
  }
  return currentApiKey;
}

export function getOpenAlexApiKey(): string {
  return currentApiKey;
}

/**
 * The publication ticket of work done with `apiKey` (design P2, C-3): behind
 * once the credential was replaced, so that a late answer to the old one
 * changes neither the health state nor a pause or a wake of the new one.
 * Without the store it never falls behind.
 */
export function openAlexCredentialTicket(
  apiKey = currentApiKey,
): PublicationTicket {
  return [
    {
      captured: apiKey,
      current: () => currentApiKey,
    },
  ];
}

export async function setOpenAlexApiKey(
  apiKey: string,
  store: OpenAlexCredentialStore = new ZoteroOpenAlexCredentialStore(),
): Promise<void> {
  const normalized = apiKey.trim();
  if (normalized) await store.save(normalized);
  else await store.remove();
  const changed = normalized !== currentApiKey;
  currentApiKey = normalized;
  if (changed) openAlexKeyChanged();
  clearPref("openAlexApiKey");
}

export function clearOpenAlexCredentialCache(): void {
  currentApiKey = "";
}

function getLoginManager(): nsILoginManager {
  return Cc["@mozilla.org/login-manager;1"].getService(Ci.nsILoginManager);
}

function createLoginInfo(apiKey: string): nsILoginInfo {
  const login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo,
  );
  login.init(...initializeOpenAlexLoginInfo(apiKey));
  return login;
}

export function initializeOpenAlexLoginInfo(
  apiKey: string,
): [string, string, string, string, string, string, string] {
  return [
    OPENALEX_ORIGIN,
    NO_FORM_ACTION_ORIGIN,
    OPENALEX_REALM,
    OPENALEX_USERNAME,
    apiKey.trim(),
    "",
    "",
  ];
}
