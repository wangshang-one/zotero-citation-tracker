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

  it("uses a scoped password-only Login Manager record", function () {
    assert.deepEqual(initializeOpenAlexLoginInfo(" key "), [
      "https://api.openalex.org",
      null,
      "Citation Tracker OpenAlex API key",
      "OpenAlex",
      "key",
      "",
      "",
    ]);
  });
});
