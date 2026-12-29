import { assert } from "chai";
import {
  clearOpenAlexCredentialCache,
  getOpenAlexApiKey,
  initializeOpenAlexCredential,
  initializeOpenAlexLoginInfo,
  setOpenAlexApiKey,
  ZoteroOpenAlexCredentialStore,
  type OpenAlexCredentialStore,
} from "../src/modules/openAlexCredentialStore";
import {
  addLogins,
  loginsOf,
  removeLogins,
  sorted,
  type Login,
} from "./logins";
import { watchForSecrets } from "./settingsPage";

const SITE = "https://api.openalex.org";
/** The name under which 0.26.0 keeps the key. */
const REALM = "Zotero Craft OpenAlex API key";
const THEIRS: Login = [SITE, "Another program", "OpenAlex", "secret-1k"];

describe("OpenAlex credential store", function () {
  afterEach(function () {
    clearOpenAlexCredentialCache();
  });

  it("migrates a legacy preference into protected storage", async function () {
    let saved = "";
    const store: OpenAlexCredentialStore = {
      load: async () => null,
      save: async (apiKey) => {
        saved = apiKey;
      },
      remove: async () => undefined,
    };

    const apiKey = await initializeOpenAlexCredential(store, " legacy-key ");

    assert.equal(apiKey, "legacy-key");
    assert.equal(saved, "legacy-key");
    assert.equal(getOpenAlexApiKey(), "legacy-key");
  });

  it("prefers an existing protected credential", async function () {
    let saved = false;
    const store: OpenAlexCredentialStore = {
      load: async () => " protected-key ",
      save: async () => {
        saved = true;
      },
      remove: async () => undefined,
    };

    assert.equal(
      await initializeOpenAlexCredential(store, "legacy-key"),
      "protected-key",
    );
    assert.isFalse(saved);
  });

  it("updates and removes the protected credential", async function () {
    let saved = "";
    let removed = false;
    const store: OpenAlexCredentialStore = {
      load: async () => null,
      save: async (apiKey) => {
        saved = apiKey;
      },
      remove: async () => {
        removed = true;
      },
    };

    await setOpenAlexApiKey(" new-key ", store);
    assert.equal(saved, "new-key");
    assert.equal(getOpenAlexApiKey(), "new-key");

    await setOpenAlexApiKey("", store);
    assert.isTrue(removed);
    assert.equal(getOpenAlexApiKey(), "");
  });

  it("orders simultaneous first saves across store instances", async function () {
    const store = new ZoteroOpenAlexCredentialStore();
    assert.isTrue(
      (await store.load()) === null,
      "requires the empty test profile",
    );
    try {
      const results = await Promise.allSettled([
        store.save("first-fixture"),
        new ZoteroOpenAlexCredentialStore().save("second-fixture"),
      ]);
      for (const result of results)
        if (result.status === "rejected") throw result.reason;
      const manager = Cc["@mozilla.org/login-manager;1"].getService(
        Ci.nsILoginManager,
      );
      const [origin, action, realm] = initializeOpenAlexLoginInfo("");
      assert.lengthOf(manager.findLogins(origin, action, realm), 1);
      assert.equal(await store.load(), "second-fixture");
    } finally {
      await store.remove();
    }
  });

  describe("in Zotero's own login manager", function () {
    const store = new ZoteroOpenAlexCredentialStore();
    let watch: ReturnType<typeof watchForSecrets>;

    beforeEach(async function () {
      assert.deepEqual(await loginsOf(SITE), [], "a profile without a key");
      watch = watchForSecrets();
    });

    afterEach(function () {
      watch.end();
      removeLogins(SITE);
    });

    it("saves, replaces and removes the key, and leaves another program its own login on the same site", async function () {
      const own = (key: string): Login => [SITE, REALM, "OpenAlex", key];
      await addLogins(THEIRS);
      assert.isNull(await store.load());
      await store.save(" secret-2k ");
      assert.deepEqual(
        await loginsOf(SITE),
        sorted([own("secret-2k"), THEIRS]),
      );
      await store.save("secret-3k");
      assert.deepEqual(
        await loginsOf(SITE),
        sorted([own("secret-3k"), THEIRS]),
      );
      assert.equal(await store.load(), "secret-3k");
      await store.remove();
      assert.deepEqual(await loginsOf(SITE), sorted([THEIRS]));
      assert.isNull(await store.load());
      for (const secret of ["secret-1k", "secret-2k", "secret-3k"])
        assert.deepEqual(watch.holds(secret), [], "no key is told");
    });

    it("takes a key of 0.26.0 whatever its user is called, and removes it too", async function () {
      await addLogins(THEIRS, [SITE, REALM, "Another name", "secret-4k"]);
      assert.equal(await store.load(), "secret-4k");
      await store.remove();
      assert.deepEqual(await loginsOf(SITE), sorted([THEIRS]));
    });
  });

  it("uses a scoped password-only Login Manager record", function () {
    assert.deepEqual(initializeOpenAlexLoginInfo(" key "), [
      "https://api.openalex.org",
      null,
      "Zotero Craft OpenAlex API key",
      "OpenAlex",
      "key",
      "",
      "",
    ]);
  });
});
