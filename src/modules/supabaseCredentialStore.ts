import { FORMER, REFRESH_TOKEN_REALM } from "./formerNames";
import type { SupabaseRefreshTokenStore } from "./supabaseSession";

// Gecko's generated TypeScript declarations omit the nullable XPCOM value.
// HTTP-auth logins must use null here so they do not also become form logins.
const NO_FORM_ACTION_ORIGIN = null as unknown as string;

export class ZoteroSupabaseRefreshTokenStore implements SupabaseRefreshTokenStore {
  async load(projectUrl: string, email: string): Promise<string | null> {
    const login = this.findLogin(projectUrl, email);
    return login?.password ?? null;
  }

  async save(
    projectUrl: string,
    email: string,
    refreshToken: string,
  ): Promise<void> {
    const origin = normalizeOrigin(projectUrl);
    const normalizedEmail = normalizeEmail(email);
    const manager = getLoginManager();
    const existing = this.findLogin(projectUrl, normalizedEmail);
    const login = createLoginInfo(origin, normalizedEmail, refreshToken);
    if (existing) {
      manager.modifyLogin(existing, login);
    } else await manager.addLoginAsync(login);
    this.removeRealm(origin, normalizedEmail, FORMER.supabaseRealm);
  }

  async remove(projectUrl: string, email: string): Promise<void> {
    const origin = normalizeOrigin(projectUrl);
    const normalizedEmail = normalizeEmail(email);
    this.removeRealm(origin, normalizedEmail, FORMER.supabaseRealm);
    this.removeRealm(origin, normalizedEmail, REFRESH_TOKEN_REALM);
  }

  private removeRealm(
    origin: string,
    normalizedEmail: string,
    realm: string,
  ): void {
    const manager = getLoginManager();
    for (const login of manager.findLogins(
      origin,
      NO_FORM_ACTION_ORIGIN,
      realm,
    )) {
      if (login.username.trim().toLowerCase() === normalizedEmail) {
        manager.removeLogin(login);
      }
    }
  }

  private findLogin(projectUrl: string, email: string): nsILoginInfo | null {
    const origin = normalizeOrigin(projectUrl);
    const normalizedEmail = normalizeEmail(email);
    return (
      getLoginManager()
        .findLogins(origin, NO_FORM_ACTION_ORIGIN, REFRESH_TOKEN_REALM)
        .find(
          (login) => login.username.trim().toLowerCase() === normalizedEmail,
        ) ?? null
    );
  }
}

function getLoginManager(): nsILoginManager {
  return Cc["@mozilla.org/login-manager;1"].getService(Ci.nsILoginManager);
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
