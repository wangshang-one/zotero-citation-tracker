import { assert } from "chai";
import {
  initializeSupabaseLoginInfo,
  ZoteroSupabaseRefreshTokenStore,
} from "../src/modules/supabaseCredentialStore";
import {
  addLogins,
  loginsOf,
  removeLogins,
  sorted,
  type Login,
} from "./logins";
import { watchForSecrets } from "./settingsPage";

const SITE = "https://one.example.invalid";
const OTHER_SITE = "https://two.example.invalid";
/** The name under which 0.26.0 keeps the sign-in. */
const REALM = "Zotero Craft Supabase refresh token";
const EMAIL = "one@example.invalid";
/** The same account as a user may type it. */
const TYPED = " One@Example.invalid ";
const ONE: Login = [SITE, REALM, EMAIL, "secret-1t"];
const OTHERS: Login[] = [
  [SITE, REALM, "two@example.invalid", "secret-2t"],
  [OTHER_SITE, REALM, EMAIL, "secret-3t"],
  [SITE, "Another program", EMAIL, "secret-4t"],
];
const NEWER = "secret-5t";

describe("Supabase credential storage", function () {
  it("creates an HTTP-auth login without a form action origin", function () {
    let parameters: unknown[] | undefined;
    const login = {
      init: (...values: unknown[]) => {
        parameters = values;
      },
    } as unknown as Pick<nsILoginInfo, "init">;

    initializeSupabaseLoginInfo(
      login,
      "https://example.supabase.co",
      "person@example.com",
      "refresh-token",
    );

    assert.deepEqual(parameters, [
      "https://example.supabase.co",
      null,
      "Zotero Craft Supabase refresh token",
      "person@example.com",
      "refresh-token",
      "",
      "",
    ]);
  });

  describe("in Zotero's own login manager", function () {
    const store = new ZoteroSupabaseRefreshTokenStore();
    const all = () => loginsOf(SITE, OTHER_SITE);
    let watch: ReturnType<typeof watchForSecrets>;

    beforeEach(async function () {
      assert.deepEqual(await all(), [], "a profile without these logins");
      watch = watchForSecrets();
    });

    afterEach(function () {
      watch.end();
      removeLogins(SITE, OTHER_SITE);
    });

    it("reads the sign-in of one account that 0.26.0 left, however its address is typed", async function () {
      await addLogins(ONE, ...OTHERS);
      assert.equal(await store.load(SITE, TYPED), ONE[3]);
      assert.equal(await store.load(`${SITE}/rest/v1/`, EMAIL), ONE[3]);
      assert.equal(await store.load(SITE, "two@example.invalid"), "secret-2t");
      assert.equal(await store.load(OTHER_SITE, EMAIL), "secret-3t");
      assert.isNull(await store.load(OTHER_SITE, "two@example.invalid"));
      assert.deepEqual(await all(), sorted([ONE, ...OTHERS]), "only read");
    });

    it("saves, replaces and removes the sign-in of one account, and leaves every other account, site and program its own", async function () {
      await addLogins(...OTHERS);
      await store.save(SITE, TYPED, ONE[3]);
      assert.deepEqual(await all(), sorted([ONE, ...OTHERS]), "saved");
      await store.save(SITE, EMAIL, NEWER);
      assert.deepEqual(
        await all(),
        sorted([[SITE, REALM, EMAIL, NEWER], ...OTHERS]),
        "replaced, not one more",
      );
      assert.equal(await store.load(SITE, EMAIL), NEWER);
      await store.remove(SITE, TYPED);
      assert.deepEqual(await all(), sorted(OTHERS), "removed");
      assert.isNull(await store.load(SITE, EMAIL));
      await store.remove(SITE, EMAIL);
      assert.deepEqual(await all(), sorted(OTHERS), "once more");
      for (const secret of [ONE[3], NEWER, ...OTHERS.map((login) => login[3])])
        assert.deepEqual(watch.holds(secret), [], "no password is told");
    });
  });
});
