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

const found = async (sites: string[]) =>
  (
    await Promise.all(
      sites.map((origin) => manager().searchLoginsAsync({ origin })),
    )
  ).flat();

export const sorted = (logins: Login[]): string[] =>
  logins.map((login) => login.join(" | ")).sort();

/** All logins of these sites, of the plugin or not, to compare with `sorted`. */
export async function loginsOf(...sites: string[]): Promise<string[]> {
  await manager().initializationPromise;
  return sorted(
    (await found(sites)).map(({ origin, httpRealm, username, password }) => [
      origin,
      httpRealm,
      username,
      password,
    ]),
  );
}

export async function removeLogins(...sites: string[]): Promise<void> {
  for (const login of await found(sites))
    await (
      manager() as nsILoginManager & {
        removeLoginAsync(login: nsILoginInfo): Promise<void>;
      }
    ).removeLoginAsync(login);
}

/** The session fixtures replace the backing store. Keep the comparison in those fixtures too. */
export async function fixtureExchange(
  this: import("../src/modules/supabaseSession").SupabaseRefreshTokenStore,
  url: string,
  email: string,
  used: string,
  next: string | null,
) {
  if ((await this.load(url, email)) !== used) return false;
  if (next === null) await this.remove(url, email);
  else await this.save(url, email, next);
  return true;
}

/** A locked keyring and disk failures are not under test-profile control.
 * Intercept only the indicated call at Zotero’s service boundary. All other
 * operations (including duplicate checks and encryption) are native. */
export function interceptLogin(
  method: string,
  around: (run: () => Promise<unknown>, args: unknown[]) => Promise<unknown>,
) {
  const real = Services.logins;
  const service = Services as unknown as { logins: typeof real };
  const proxy = new Proxy(
    {},
    {
      get(_, name) {
        const target = real;
        const member = Reflect.get(target, name, target);
        if (typeof member !== "function") return member;
        const call = (...args: unknown[]) =>
          Reflect.apply(member, target, args) as Promise<unknown>;
        return name === method
          ? (...args: unknown[]) => around(() => call(...args), args)
          : call;
      },
    },
  );
  service.logins = proxy as typeof real;
  if (service.logins !== proxy)
    throw new Error("The login manager was not intercepted");
  return () => {
    service.logins = real;
  };
}

export function gate() {
  let release!: () => void;
  let enter!: () => void;
  const arrival = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    get entered() {
      return Promise.race([
        arrival,
        new Promise<never>((_, reject) => {
          const handle = setTimeout(
            () => reject(new Error("expected login boundary never entered")),
            5000,
          );
          void arrival.then(() => clearTimeout(handle));
        }),
      ]);
    },
    release,
    async hold() {
      enter();
      await waiting;
    },
  };
}
