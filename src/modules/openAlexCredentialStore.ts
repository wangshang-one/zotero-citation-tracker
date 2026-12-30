import {
  inCurrentTurn,
  queueLogin,
  savedLogins,
  SavedLoginError,
} from "./loginStore";
import { clearPref, getPref } from "../utils/prefs";
import type { PublicationTicket } from "../utils/publication";
import { openAlexKeyChanged } from "./automaticCheckPause";

const OPENALEX_REALM = "Zotero Craft OpenAlex API key";
const OPENALEX_ORIGIN = "https://api.openalex.org";
const OPENALEX_USERNAME = "OpenAlex";
const NO_FORM_ACTION_ORIGIN = null as unknown as string;

export interface OpenAlexCredentialStore {
  load(): Promise<string | null>;
  save(apiKey: string): Promise<void>;
  remove(): Promise<void>;
}

let currentApiKey = "";

let problem: "failed" | "unreadable" | "conflict" | null = null;

export function openAlexKeyProblem() {
  return problem;
}

const find = () => savedLogins(OPENALEX_ORIGIN, OPENALEX_REALM);

export class ZoteroOpenAlexCredentialStore implements OpenAlexCredentialStore {
  constructor(private readonly run = queueLogin) {}

  load(): Promise<string | null> {
    return this.run(async () => (await find()).value());
  }

  save(apiKey: string): Promise<void> {
    return this.run(async () =>
      (await find()).save(() => createLoginInfo(apiKey)),
    );
  }

  remove(): Promise<void> {
    return this.run(async () => (await find()).remove());
  }
}

function keyTurn<T>(
  store: OpenAlexCredentialStore,
  action: (access: OpenAlexCredentialStore) => Promise<T>,
) {
  return queueLogin(() =>
    action(
      store instanceof ZoteroOpenAlexCredentialStore
        ? new ZoteroOpenAlexCredentialStore(inCurrentTurn)
        : store,
    ),
  );
}

function rememberProblem(error: unknown) {
  const reason = error instanceof SavedLoginError ? error.reason : "failed";
  problem = reason === "left" ? "unreadable" : reason;
  return new SavedLoginError(reason);
}

export function initializeOpenAlexCredential(
  store: OpenAlexCredentialStore = new ZoteroOpenAlexCredentialStore(),
  legacyApiKey?: string,
): Promise<string> {
  return keyTurn(store, async (access) => {
    const legacy = (legacyApiKey ?? getPref("openAlexApiKey") ?? "").trim();
    let saved;
    try {
      saved = (await access.load())?.trim();
    } catch (error) {
      rememberProblem(error);
      return currentApiKey;
    }
    problem = null;
    if (!saved && legacy) {
      try {
        await access.save(legacy);
      } catch (error) {
        // Keep the only key usable and retry migration at the next start.
        rememberProblem(error);
        return (currentApiKey = legacy);
      }
    }
    currentApiKey = saved || legacy;
    if (legacy) clearPref("openAlexApiKey");
    return currentApiKey;
  });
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

export function setOpenAlexApiKey(
  apiKey: string,
  store: OpenAlexCredentialStore = new ZoteroOpenAlexCredentialStore(),
): Promise<boolean> {
  const normalized = apiKey.trim();
  return keyTurn(store, async (access) => {
    const activeChanged = normalized !== currentApiKey;
    let changed;
    try {
      // The manager can differ from memory after migration failed, or
      // after another store object saved or removed the key.
      if (access instanceof ZoteroOpenAlexCredentialStore) {
        const records = await find();
        changed = records.differs(normalized || null);
        if (normalized) await records.save(() => createLoginInfo(normalized));
        else await records.remove();
      } else {
        changed = normalized !== ((await access.load()) ?? "");
        if (normalized) await access.save(normalized);
        else await access.remove();
      }
    } catch (error) {
      const failure = rememberProblem(error);
      if (failure.reason === "left") {
        currentApiKey = "";
        clearPref("openAlexApiKey");
        if (activeChanged) openAlexKeyChanged();
      }
      throw failure;
    }
    currentApiKey = normalized;
    problem = null;
    clearPref("openAlexApiKey");
    if (activeChanged) openAlexKeyChanged();
    return changed;
  });
}

export function clearOpenAlexCredentialCache(): void {
  currentApiKey = "";
  problem = null;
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
