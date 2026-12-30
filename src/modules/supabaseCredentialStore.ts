import { queueLogin, savedLogins } from "./loginStore";
import type { SupabaseRefreshTokenStore } from "./supabaseSession";

const REFRESH_TOKEN_REALM = "Zotero Craft Supabase refresh token";

// Gecko's generated TypeScript declarations omit the nullable XPCOM value.
// HTTP-auth logins must use null here so they do not also become form logins.
const NO_FORM_ACTION_ORIGIN = null as unknown as string;

export class ZoteroSupabaseRefreshTokenStore implements SupabaseRefreshTokenStore {
  constructor(private readonly run = queueLogin) {}

  load(projectUrl: string, email: string): Promise<string | null> {
    return this.run(async () => (await find(projectUrl, email)).value());
  }

  save(projectUrl: string, email: string, token: string): Promise<void> {
    return this.run(async () => {
      const records = await find(projectUrl, email);
      await records.save(() =>
        createLoginInfo(
          normalizeOrigin(projectUrl),
          normalizeEmail(email),
          token,
        ),
      );
    });
  }

  remove(projectUrl: string, email: string): Promise<void> {
    return this.run(async () => (await find(projectUrl, email)).remove());
  }

  exchange(
    projectUrl: string,
    email: string,
    used: string,
    next: string | null,
  ): Promise<boolean> {
    return this.run(async () => {
      const records = await find(projectUrl, email);
      if (records.value() !== used) return false;
      if (next === null) await records.remove();
      else
        await records.save(() =>
          createLoginInfo(
            normalizeOrigin(projectUrl),
            normalizeEmail(email),
            next,
          ),
        );
      return true;
    });
  }
}

function find(projectUrl: string, email: string) {
  return savedLogins(
    normalizeOrigin(projectUrl),
    REFRESH_TOKEN_REALM,
    normalizeEmail(email),
  );
}

function createLoginInfo(
  origin: string,
  email: string,
  refreshToken: string,
): nsILoginInfo {
  const login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo,
  );
  initializeSupabaseLoginInfo(login, origin, email, refreshToken);
  return login;
}

export function initializeSupabaseLoginInfo(
  login: Pick<nsILoginInfo, "init">,
  origin: string,
  email: string,
  refreshToken: string,
): void {
  login.init(
    origin,
    NO_FORM_ACTION_ORIGIN,
    REFRESH_TOKEN_REALM,
    email,
    refreshToken,
    "",
    "",
  );
}

function normalizeOrigin(projectUrl: string): string {
  const url = new URL(projectUrl);
  if (url.protocol !== "https:") {
    throw new Error("The Supabase project URL must use HTTPS.");
  }
  return url.origin;
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    throw new Error("An email address is required.");
  }
  return normalized;
}
