/** Logins in the real login manager of the test's Zotero, for the tests of the two stores
 * that use it. The sites, accounts and passwords are invented. */

/** One login as [site, realm, user, password]. */
export type Login = [
  site: string,
  realm: string,
  user: string,
  password: string,
];

const NO_FORM = null as unknown as string;
const manager = (): nsILoginManager =>
  Cc["@mozilla.org/login-manager;1"].getService(Ci.nsILoginManager);

export async function addLogins(...logins: Login[]): Promise<void> {
  for (const values of logins) {
    const login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
      Ci.nsILoginInfo,
    );
    const [site, realm, user, password] = values;
    login.init(site, NO_FORM, realm, user, password, "", "");
    await manager().addLoginAsync(login);
  }
}

const found = (sites: string[]): nsILoginInfo[] =>
  sites.flatMap((site) => manager().findLogins(site, NO_FORM, ""));

export const sorted = (logins: Login[]): string[] =>
  logins.map((login) => login.join(" | ")).sort();

/** All logins of these sites, of the plugin or not, to compare with `sorted`. */
export async function loginsOf(...sites: string[]): Promise<string[]> {
  await Services.logins.initializationPromise;
  return sorted(
    found(sites).map(({ origin, httpRealm, username, password }) => [
      origin,
      httpRealm,
      username,
      password,
    ]),
  );
}

export function removeLogins(...sites: string[]): void {
  for (const login of found(sites)) manager().removeLogin(login);
}
