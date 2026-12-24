import { assert } from "chai";
import {
  clearOpenAlexCredentialCache,
  getOpenAlexApiKey,
  initializeOpenAlexCredential,
  initializeOpenAlexLoginInfo,
  setOpenAlexApiKey,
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
