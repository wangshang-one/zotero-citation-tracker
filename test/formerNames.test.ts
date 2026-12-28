/**
 * What the plugin takes over from Zotero Citation Tracker, whose names it had before
 * 0.26.0 (doc/design/NEW_NAMES_DESIGN.md, "On the computer"): the question for that
 * plugin, the settings and the logins, with Zotero's own add-on manager, preferences and
 * login manager. The sites, accounts and passwords are invented.
 */
import { assert } from "chai";
import { config } from "../package.json";
import {
  FORMER,
  formerPluginStands,
  takeFormerLogins,
  takeFormerSettings,
} from "../src/modules/formerNames";
import { ZoteroOpenAlexCredentialStore } from "../src/modules/openAlexCredentialStore";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import { getPref } from "../src/utils/prefs";
import { watchForSecrets } from "./settingsPage";

type Value = string | number | boolean;

/** Where a write ends the program. Every write after it fails as well, so that a catch
 * does not bring the program back. */
class Ending {
  writes = 0;
  constructor(private readonly at = Infinity) {}
  /** Before each write. */
  readonly step = (): void => {
    if (++this.writes >= this.at) throw new Error("The program has ended");
  };
}

/** `target` with all its members; `write` comes before those of `writers`. */
function standIn<T extends object>(
  target: T,
  writers: RegExp,
  write: (name: string, ...values: unknown[]) => void,
  others: Partial<Record<string, unknown>> = {},
): T {
  return new Proxy({} as T, {
    get(_, name) {
      if (typeof name === "string" && Object.hasOwn(others, name))
        return others[name];
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== "function") return value;
      return (...values: unknown[]) => {
        if (typeof name === "string" && writers.test(name))
          write(name, ...values);
        return Reflect.apply(value, target, values) as unknown;
      };
    },
  });
}

/* the settings */

const { prefs } = Services;
const [BEFORE, NOW] = [FORMER.prefsPrefix, config.prefsPrefix].map(
  (prefix) => `${prefix}.`,
);
const valueOf = (name: string): Value | undefined => {
  if (!prefs.prefHasUserValue(name)) return undefined;
  switch (prefs.getPrefType(name)) {
    case prefs.PREF_STRING:
      return prefs.getStringPref(name);
    case prefs.PREF_INT:
      return prefs.getIntPref(name);
    default:
      return prefs.getBoolPref(name);
  }
};
const set = (name: string, value: Value): void => {
  if (typeof value === "string") prefs.setStringPref(name, value);
  else if (typeof value === "number") prefs.setIntPref(name, value);
  else prefs.setBoolPref(name, value);
};
/** The values of the user under a prefix, with their types. */
const valuesOf = (prefix: string): Record<string, Value> =>
  Object.fromEntries(
    prefs
      .getBranch(prefix)
      .getChildList("")
      .sort()
      .flatMap((name) => {
        const value = valueOf(prefix + name);
        return value === undefined ? [] : [[name, value]];
      }),
  );
const clear = (prefix: string): void => {
  for (const name of Object.keys(valuesOf(prefix)))
    prefs.clearUserPref(prefix + name);
};
const enter = (prefix: string, values: Record<string, Value>): void => {
  for (const [name, value] of Object.entries(values)) {
    set(prefix + name, value);
    assert.strictEqual(valueOf(prefix + name), value, prefix + name);
  }
};
/** Another program's, whose name only begins like that of the former plugin. */
const NEIGHBOUR = `${FORMER.prefsPrefix}er.mapLines`;
let own: Record<string, Value>;

/** Settings as 0.25.0 leaves them: with a default and without, of each type. */
const SETTINGS: Record<string, Value> = {
  autoCheckIntervalHours: 48,
  centerWindowLast: '{"width":1200,"title":"Zitate \u5f15\u7528"}',
  "in.parts": "a name with a dot",
  negative: -7,
  noLongerUsed: "",
  nothing: 0,
  off: false,
  supabaseEmail: "somebody@example.invalid",
  trackerSyncDeclined: true,
};

/** Runs `takeFormerSettings` with a program that ends at a write. */
function endedAt(ending: Ending): void {
  const services = Services;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Services")!;
  const writers = /^(set|clear|delete|reset|unlock|lock)/;
  const watched = (branch: object): object =>
    standIn(branch, writers, ending.step, {
      getBranch: (root: string) =>
        watched(services.prefs.getBranch(root) as object),
    });
  const mine = watched(services.prefs as object);
  const { set: setPref, clear: clearPref } = Zotero.Prefs;
  Object.defineProperty(globalThis, "Services", {
    configurable: true,
    value: standIn(services as object, /^$/, () => {}, { prefs: mine }),
  });
  Object.assign(Zotero.Prefs, {
    set: (...values: Parameters<typeof setPref>) => {
      ending.step();
      return Reflect.apply(setPref, Zotero.Prefs, values) as unknown;
    },
    clear: (...values: Parameters<typeof clearPref>) => {
      ending.step();
      return Reflect.apply(clearPref, Zotero.Prefs, values) as unknown;
    },
  });
  try {
    takeFormerSettings();
  } catch (error) {
    if (!ending.writes) throw error;
  } finally {
    Object.assign(Zotero.Prefs, { set: setPref, clear: clearPref });
    Object.defineProperty(globalThis, "Services", descriptor);
  }
}

/* the logins */

const NO_FORM = null as unknown as string;
const OPENALEX = "https://api.openalex.org";
const SITE = "https://one.example.invalid";
const OTHER_SITE = "https://two.example.invalid";
const REALMS = {
  openAlex: "Zotero Craft OpenAlex API key",
  supabase: "Zotero Craft Supabase refresh token",
};
const manager = (): nsILoginManager =>
  Cc["@mozilla.org/login-manager;1"].getService(Ci.nsILoginManager);
let watch: ReturnType<typeof watchForSecrets>;

/** One login as [site, realm, user, password]. */
type Login = [string, string, string, string];
const KEY: Login = [OPENALEX, FORMER.openAlexRealm, "OpenAlex", "secret-1f"];
const ONE: Login = [
  SITE,
  FORMER.supabaseRealm,
  "one@example.invalid",
  "secret-2f",
];
const TWO: Login = [
  SITE,
  FORMER.supabaseRealm,
  "two@example.invalid",
  "secret-3f",
];
const FAR: Login = [
  OTHER_SITE,
  FORMER.supabaseRealm,
  "one@example.invalid",
  "secret-4f",
];
/** Of somebody else on the same site. */
const THEIRS: Login = [
  SITE,
  "Another program",
  "one@example.invalid",
  "secret-5f",
];
/** Of another program on the site of OpenAlex. */
const THEIR_KEY: Login = [OPENALEX, "Another program", "OpenAlex", "secret-7f"];
/** What the user got or entered under the new names. */
const NEWER = "secret-6f";
/** What the user enters after a start that could not move everything. */
const ENTERED = "secret-9f";
/** A key under a user of its own. */
const ODD = "secret-8f";
const SECRETS = [KEY, ONE, TWO, FAR, THEIRS, THEIR_KEY]
  .map(([, , , password]) => password)
  .concat(NEWER, ENTERED, ODD);
const renamed = ([site, realm, user, password]: Login): Login => [
  site,
  realm === FORMER.openAlexRealm ? REALMS.openAlex : REALMS.supabase,
  user,
  password,
];
/** The login that this one becomes, with a password that came later. */
const newerOf = (login: Login, password = NEWER): Login => {
  const [site, realm, user] = renamed(login);
  return [site, realm, user, password];
};
const sorted = (logins: Login[]) =>
  logins.map((login) => login.join(" ")).sort();

function info([site, realm, user, password]: Login): nsILoginInfo {
  const login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo,
  );
  login.init(site, NO_FORM, realm, user, password, "", "");
  return login;
}
async function add(...logins: Login[]): Promise<void> {
  for (const login of logins) await manager().addLoginAsync(info(login));
}
const found = (): nsILoginInfo[] =>
  [OPENALEX, SITE, OTHER_SITE].flatMap((site) =>
    manager().findLogins(site, NO_FORM, ""),
  );
const all = (): string[] =>
  sorted(
    found().map(({ origin, httpRealm, username, password }) => [
      origin,
      httpRealm,
      username,
      password,
    ]),
  );
/** The number that the login manager gives each login once. */
const guids = (): string[] =>
  found()
    .map((login) => login.QueryInterface!(Ci.nsILoginMetaInfo).guid)
    .sort();
const WRITERS = /^(add|modify|remove|import|record)/;

/** Zotero's own manager, in which `newerOf(login)` appears after every look of the plugin
 * and right before `login` gets that name. So the manager itself refuses the change. */
async function takenMeanwhile(login: Login): Promise<nsILoginManager> {
  // Only a change is done at once, so it stands ready under a name of its own.
  const newer = newerOf(login);
  const ready: Login = [newer[0], "Not signed in yet", newer[2], newer[3]];
  await add(ready);
  let taken = false;
  return standIn(manager(), /^modifyLogin$/, (_name, changed) => {
    const { origin, httpRealm, username } = changed as nsILoginInfo;
    if (
      taken ||
      [origin, httpRealm, username].join() !== login.slice(0, 3).join()
    )
      return;
    taken = true;
    manager().modifyLogin(info(ready), info(newer));
  });
}

/** A manager that cannot be asked, as one that is locked. */
const locked = (): nsILoginManager =>
  standIn(manager(), /./, () => {
    throw new Error("The test's manager is locked");
  });

describe("The names of before 0.26.0", function () {
  it("are those that 0.25.0 used", function () {
    assert.deepEqual(
      { ...FORMER },
      {
        id: "zotero-citation-tracker@wangshang-one",
        prefsPrefix: "extensions.zotero.citationtracker",
        openAlexRealm: "Citation Tracker OpenAlex API key",
        supabaseRealm: "Citation Tracker Supabase refresh token",
        logFormat: "citation-tracker-changes",
      },
    );
  });

  describe("The former plugin", function () {
    it("stands when the add-on manager knows it, active or not", async function () {
      const asked: string[] = [];
      const answers = (answer: unknown) => async (id: string) => {
        asked.push(id);
        return answer;
      };
      assert.isFalse(await formerPluginStands(answers(null)), "null");
      assert.isFalse(await formerPluginStands(answers(undefined)), "undefined");
      for (const addon of [
        { id: FORMER.id, isActive: true, userDisabled: false },
        { id: FORMER.id, isActive: false, userDisabled: true },
        { id: FORMER.id, isActive: false, appDisabled: true },
      ])
        assert.isTrue(await formerPluginStands(answers(addon)));
      assert.deepEqual([...new Set(asked)], [FORMER.id]);
    });

    it("stands when the question for it fails", async function () {
      assert.isTrue(
        await formerPluginStands(() =>
          Promise.reject(new Error("No answer of the add-on manager")),
        ),
      );
      assert.isTrue(
        await formerPluginStands(() => {
          throw new Error("No add-on manager");
        }),
      );
    });

    it("is looked for in Zotero's own add-on manager", async function () {
      this.timeout(30_000);
      interface Addon {
        isActive: boolean;
        disable(): Promise<void>;
        uninstall(): Promise<void>;
      }
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      ) as unknown as {
        AddonManager: {
          installTemporaryAddon(folder: nsIFile): Promise<Addon>;
          getAddonByID(id: string): Promise<Addon | null>;
        };
      };
      assert.isNull(await AddonManager.getAddonByID(FORMER.id));
      assert.isFalse(await formerPluginStands(), "not installed");

      // An empty plugin with the former ID.
      const folder = await IOUtils.createUniqueDirectory(
        PathUtils.tempDir,
        "zotero-craft-former",
      );
      let addon: Addon | undefined;
      try {
        const write = (name: string, text: string) =>
          IOUtils.writeUTF8(PathUtils.join(folder, name), text);
        await write(
          "manifest.json",
          JSON.stringify({
            manifest_version: 2,
            name: "Zotero Citation Tracker",
            version: "0.25.0",
            applications: {
              zotero: {
                id: FORMER.id,
                update_url: "https://example.invalid/update.json",
                strict_min_version: "9.999",
                strict_max_version: "10.0.*",
              },
            },
          }),
        );
        await write(
          "bootstrap.js",
          "function install() {} function startup() {} function shutdown() {} function uninstall() {}",
        );
        const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        file.initWithPath(folder);
        addon = await AddonManager.installTemporaryAddon(file);
        assert.isTrue(addon.isActive);
        assert.isTrue(await formerPluginStands(), "active");
        await addon.disable();
        assert.isFalse(addon.isActive);
        assert.isTrue(await formerPluginStands(), "switched off");
        await addon.uninstall();
        addon = undefined;
        assert.isFalse(await formerPluginStands(), "removed");
      } finally {
        await addon?.uninstall();
        await IOUtils.remove(folder, { recursive: true });
      }
    });
  });

  describe("The settings of the former plugin", function () {
    beforeEach(function () {
      own = valuesOf(NOW);
      clear(NOW);
      clear(BEFORE);
      prefs.setStringPref(NEIGHBOUR, "theirs");
    });

    afterEach(function () {
      clear(NOW);
      clear(BEFORE);
      enter(NOW, own);
      prefs.clearUserPref(NEIGHBOUR);
    });

    it("come along, each with its type, and are gone under the former name", function () {
      enter(BEFORE, SETTINGS);
      takeFormerSettings();
      assert.deepEqual(valuesOf(NOW), SETTINGS);
      assert.deepEqual(valuesOf(BEFORE), {});
      assert.strictEqual(getPref("autoCheckIntervalHours"), 48);
      assert.strictEqual(getPref("trackerSyncDeclined"), true);
      assert.strictEqual(valueOf(NEIGHBOUR), "theirs", "another program's");
    });

    it("count also with the value of a default", function () {
      const defaults = { autoCheckIntervalHours: 24, syncMode: "manual" };
      for (const [name, value] of Object.entries(defaults))
        assert.strictEqual(
          getPref(name as keyof typeof defaults),
          value,
          "a default of the plugin",
        );
      enter(BEFORE, defaults);
      takeFormerSettings();
      assert.strictEqual(getPref("autoCheckIntervalHours"), 24);
      assert.strictEqual(getPref("syncMode"), "manual");
      assert.deepEqual(valuesOf(BEFORE), {});
    });

    it("give way to a value that is there under the new name", function () {
      enter(BEFORE, { ...SETTINGS, syncMode: "automatic", other: "text" });
      // Another value, and one of another type.
      const newer = { autoCheckIntervalHours: 12, off: true, other: 3 };
      enter(NOW, newer);
      takeFormerSettings();
      assert.deepEqual(valuesOf(NOW), {
        ...SETTINGS,
        syncMode: "automatic",
        ...newer,
      });
      assert.deepEqual(valuesOf(BEFORE), {});
    });

    it("come along once: a second start and a reset bring nothing back", function () {
      enter(BEFORE, SETTINGS);
      takeFormerSettings();
      set(`${NOW}autoCheckIntervalHours`, 12);
      prefs.clearUserPref(`${NOW}supabaseEmail`);
      const { supabaseEmail: _reset, ...left } = SETTINGS;
      takeFormerSettings();
      assert.deepEqual(valuesOf(NOW), { ...left, autoCheckIntervalHours: 12 });

      clear(NOW);
      takeFormerSettings();
      assert.deepEqual(valuesOf(NOW), {}, "everything was reset");
      assert.strictEqual(getPref("autoCheckIntervalHours"), 24);
      assert.strictEqual(getPref("supabaseEmail"), "");
    });

    it("lose nothing when Zotero ends between any two steps", function () {
      const newer = { autoCheckIntervalHours: 12 };
      const expected = { ...SETTINGS, ...newer };
      const whole = new Ending();
      enter(BEFORE, SETTINGS);
      enter(NOW, newer);
      endedAt(whole);
      assert.deepEqual(valuesOf(NOW), expected);
      assert.isAbove(whole.writes, 1, "the writes pass the test's preferences");

      for (let at = 1; at <= whole.writes; at++) {
        clear(NOW);
        clear(BEFORE);
        enter(BEFORE, SETTINGS);
        enter(NOW, newer);
        const ending = new Ending(at);
        endedAt(ending);
        assert.isAtLeast(ending.writes, at);
        const held = { ...valuesOf(BEFORE), ...valuesOf(NOW) };
        assert.deepEqual(
          held,
          expected,
          `ended at write ${at}: one of the two`,
        );
        takeFormerSettings();
        assert.deepEqual(
          valuesOf(NOW),
          expected,
          `after an end at write ${at}`,
        );
        assert.deepEqual(valuesOf(BEFORE), {}, `after an end at write ${at}`);
      }
    });
  });

  describe("The logins of the former plugin", function () {
    beforeEach(async function () {
      await Services.logins.initializationPromise;
      assert.deepEqual(all(), [], "a profile without these logins");
      watch = watchForSecrets();
    });

    afterEach(function () {
      watch.end();
      for (const login of found()) manager().removeLogin(login);
    });
    const assertNoSecret = () => {
      for (const password of SECRETS)
        assert.deepEqual(watch.holds(password), [], "no password is told");
    };

    it("get the new names in one act, both kinds and every account", async function () {
      await add(KEY, ONE, TWO, FAR, THEIRS);
      const before = guids();
      await takeFormerLogins();
      assert.deepEqual(
        all(),
        sorted([...[KEY, ONE, TWO, FAR].map(renamed), THEIRS]),
      );
      assert.deepEqual(guids(), before, "changed, not made anew");
      assertNoSecret();

      // The plugin finds each where it looks for it.
      assert.equal(await new ZoteroOpenAlexCredentialStore().load(), KEY[3]);
      const tokens = new ZoteroSupabaseRefreshTokenStore();
      for (const [site, , user, token] of [ONE, TWO, FAR])
        assert.equal(await tokens.load(site, user), token);

      await takeFormerLogins();
      assert.deepEqual(guids(), before, "a second start changes nothing");
    });

    it("give way to a login that has the new name", async function () {
      const newer = newerOf(ONE);
      await add(KEY, ONE, TWO, newer);
      await takeFormerLogins();
      assert.deepEqual(all(), sorted([renamed(KEY), renamed(TWO), newer]));
      assertNoSecret();
    });

    it("may be missing: after a sign-out there is nothing to take", async function () {
      await add(THEIRS);
      const written: string[] = [];
      await takeFormerLogins(
        standIn(manager(), WRITERS, (name) => written.push(name)),
      );
      assert.deepEqual(all(), sorted([THEIRS]));
      assert.deepEqual(written, []);
      assert.deepEqual(watch.errors(), []);
    });

    it("stay for the next start where the manager refuses a change", async function () {
      for (const refused of [ONE, KEY]) {
        const logins = [KEY, ONE, TWO, FAR, THEIRS];
        await add(...logins);
        const others = logins
          .filter((login) => login !== refused)
          .map((login) => (login === THEIRS ? login : renamed(login)));
        await takeFormerLogins(await takenMeanwhile(refused));
        assert.deepEqual(
          all(),
          sorted([refused, newerOf(refused), ...others]),
          "both are kept, and the others have their new names",
        );
        assert.isNotEmpty(watch.errors(), "the failure is in the log");
        assertNoSecret();
        await takeFormerLogins();
        assert.deepEqual(all(), sorted([newerOf(refused), ...others]));
        assert.deepEqual(watch.errors(), [], "nothing fails any more");
        assertNoSecret();
        for (const login of found()) manager().removeLogin(login);
      }
    });

    it("stay for the next start where the manager does not answer", async function () {
      await add(KEY, ONE);
      await takeFormerLogins(locked());
      assert.deepEqual(all(), sorted([KEY, ONE]));
      assert.isNotEmpty(watch.errors(), "the failure is in the log");
      assertNoSecret();
      await takeFormerLogins();
      assert.deepEqual(all(), sorted([KEY, ONE].map(renamed)));
    });

    it("are never lost when Zotero ends between any two steps", async function () {
      const newer = newerOf(FAR);
      const start = async () => {
        for (const login of found()) manager().removeLogin(login);
        await add(KEY, ONE, TWO, FAR, newer);
      };
      const expected = sorted([...[KEY, ONE, TWO].map(renamed), newer]);
      const run = (ending: Ending) =>
        takeFormerLogins(standIn(manager(), WRITERS, ending.step)).catch(
          () => undefined,
        );
      const whole = new Ending();
      await start();
      await run(whole);
      assert.deepEqual(all(), expected);
      assert.isAtLeast(whole.writes, 4, "the writes pass the test's manager");

      for (let at = 1; at <= whole.writes; at++) {
        await start();
        await run(new Ending(at));
        const passwords = found().map(({ password }) => password);
        for (const [, , , password] of [KEY, ONE, TWO, newer])
          assert.include(passwords, password, `ended at write ${at}`);
        await takeFormerLogins();
        assert.deepEqual(all(), expected, `after an end at write ${at}`);
      }
      assertNoSecret();
    });

    describe("that were not moved", function () {
      const user = " One@Example.invalid";
      const tokens = new ZoteroSupabaseRefreshTokenStore();
      const keys = new ZoteroOpenAlexCredentialStore();
      const others = [TWO, FAR, THEIRS, THEIR_KEY];

      /** What a start leaves behind that could not move `login`. */
      const STARTS: [what: string, start: (login: Login) => Promise<void>][] = [
        [
          "the manager did not answer",
          async () => {
            await takeFormerLogins(locked());
          },
        ],
        [
          "the manager refused it",
          async (login) => {
            await takeFormerLogins(await takenMeanwhile(login));
            assert.include(all(), newerOf(login).join(" "));
          },
        ],
      ];
      /** The next start: the others have their new names, and this is there beside them. */
      const assertNextStart = async (...left: Login[]) => {
        await takeFormerLogins();
        assert.deepEqual(
          all(),
          sorted([...[TWO, FAR].map(renamed), ...[THEIRS, THEIR_KEY], ...left]),
        );
      };
      /** Nothing that the user has with another account, site or program is lost. */
      const assertOthers = () => {
        const passwords = found().map(({ password }) => password);
        for (const [, , , password] of others)
          assert.include(passwords, password, "a login of another account");
      };

      it("count as the key whatever their user is, as in 0.25.0", async function () {
        const [site, realm] = KEY;
        await add(THEIR_KEY);
        for (const act of [() => keys.remove(), () => keys.save(ENTERED)]) {
          await add(KEY, [site, realm, "Another name", ODD]);
          await act();
          assert.notInclude(all().join(), realm);
          assert.include(all(), THEIR_KEY.join(" "));
        }
        await keys.remove();
        assert.deepEqual(all(), sorted([THEIR_KEY]));
        assertNoSecret();
      });

      for (const [what, start] of STARTS) {
        it(`are gone after a sign-out where ${what}`, async function () {
          await add(ONE, KEY, ...others);
          await start(ONE);
          assert.include(all(), ONE.join(" "), "it still has its former name");
          await tokens.remove(SITE, user);
          assertOthers();
          await keys.remove();
          assertOthers();
          await assertNextStart();
          assert.isNull(await tokens.load(SITE, user));
          assert.isNull(await keys.load());
          assertNoSecret();
        });

        it(`give way to a new sign-in where ${what}, and stay away after the sign-out`, async function () {
          await add(ONE, KEY, ...others);
          await start(ONE);
          await tokens.save(SITE, user, ENTERED);
          assertOthers();
          const own = () =>
            all().filter((login) => /one@/.test(login) && login.includes(SITE));
          assert.deepEqual(own(), sorted([newerOf(ONE, ENTERED), THEIRS]));
          await keys.save(ENTERED);
          assertOthers();
          await assertNextStart(newerOf(ONE, ENTERED), newerOf(KEY, ENTERED));
          assert.equal(await tokens.load(SITE, user), ENTERED);
          assert.equal(await keys.load(), ENTERED);

          await tokens.remove(SITE, user);
          await keys.remove();
          await assertNextStart();
          assertNoSecret();
        });

        it(`are gone after the key was cleared where ${what}`, async function () {
          await add(KEY, ...others);
          await start(KEY);
          assert.include(all(), KEY.join(" "), "it still has its former name");
          await keys.remove();
          assertOthers();
          await assertNextStart();
          assert.isNull(await keys.load());
          assertNoSecret();
        });

        it(`give way to a new key where ${what}, and stay away after it was cleared`, async function () {
          await add(KEY, ...others);
          await start(KEY);
          await keys.save(ENTERED);
          assertOthers();
          assert.deepEqual(
            all().filter((login) => login.startsWith(OPENALEX)),
            sorted([newerOf(KEY, ENTERED), THEIR_KEY]),
          );
          await assertNextStart(newerOf(KEY, ENTERED));
          await keys.remove();
          await assertNextStart();
          assertNoSecret();
        });
      }
    });
  });
});
