import { SavedLoginError, loginsSettled } from "../src/modules/loginStore";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import { assert } from "chai";
import {
  openAlexKeyProblem,
  clearOpenAlexCredentialCache,
  getOpenAlexApiKey,
  initializeOpenAlexCredential,
  initializeOpenAlexLoginInfo,
  setOpenAlexApiKey,
  ZoteroOpenAlexCredentialStore,
  type OpenAlexCredentialStore,
} from "../src/modules/openAlexCredentialStore";
import {
  gate,
  interceptLogin,
  addLogins,
  loginsOf,
  removeLogins,
  sorted,
  type Login,
} from "./logins";
import { getPref } from "../src/utils/prefs";
import { KeptPrefs, watchForSecrets } from "./settingsPage";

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
      const [origin, , realm] = initializeOpenAlexLoginInfo("");
      assert.lengthOf(
        await manager.searchLoginsAsync({ origin, httpRealm: realm }),
        1,
      );
      assert.equal(await store.load(), "second-fixture");
    } finally {
      await store.remove();
    }
  });

  it("the service boundary holds a native search and refuses a native write", async function () {
    assert.isEmpty(await loginsOf(SITE));
    const lock = gate();
    const undoSearch = interceptLogin("searchLoginsAsync", async (run) => {
      await lock.hold();
      return run();
    });
    const refused = new Error("interceptor refused write");
    let writes = 0;
    const undoWrite = interceptLogin("addLoginAsync", async () => {
      writes++;
      throw refused;
    });
    let finished = false;
    const search = Services.logins
      .searchLoginsAsync({ origin: SITE })
      .then(() => {
        finished = true;
      });
    try {
      await lock.entered;
      assert.isFalse(finished);
      const info = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
        Ci.nsILoginInfo,
      );
      info.init(
        SITE,
        null as unknown as string,
        "boundary",
        "fixture",
        "never-written",
        "",
        "",
      );
      const failure = await Services.logins
        .addLoginAsync(info)
        .catch((e: unknown) => e);
      assert.strictEqual<unknown>(failure, refused);
      assert.equal(writes, 1);
      lock.release();
      await search;
      assert.isTrue(finished);
      assert.isEmpty(await loginsOf(SITE));
    } finally {
      lock.release();
      undoWrite();
      undoSearch();
      await search;
      await removeLogins(SITE);
    }
  });

  describe("in Zotero's own login manager", function () {
    const store = new ZoteroOpenAlexCredentialStore();
    let watch: ReturnType<typeof watchForSecrets>;

    beforeEach(async function () {
      assert.deepEqual(await loginsOf(SITE), [], "a profile without a key");
      watch = watchForSecrets();
    });

    afterEach(async function () {
      await loginsSettled();
      try {
        for (const secret of [
          "secret-7old",
          "secret-8new",
          "secret-9third",
          "secret-6legacy",
        ])
          assert.deepEqual(watch.holds(secret), []);
      } finally {
        watch.end();
        await removeLogins(SITE);
      }
    });

    const old: Login = [SITE, REALM, "0.26 user", "secret-7old"];
    const next: Login = [SITE, REALM, "OpenAlex", "secret-8new"];
    const other: Login = [SITE, REALM, "third", "secret-9third"];

    async function reason(p: Promise<unknown>, expected: string) {
      const result = await p.catch((error: unknown) => error);
      assert.instanceOf(result, SavedLoginError);
      assert.equal((result as SavedLoginError).reason, expected);
    }

    for (const action of ["save", "remove", "other store"]) {
      it("holds a slow startup before " + action, async function () {
        await addLogins(old, THEIRS);
        const lock = gate();
        let reads = 0;
        const release = interceptLogin("searchLoginsAsync", async (run) => {
          const result = await run();
          if (++reads === 1) await lock.hold();
          return result;
        });
        try {
          const starting = initializeOpenAlexCredential(store, "");
          await lock.entered;
          let ended = false;
          const pending =
            action === "other store"
              ? new ZoteroSupabaseRefreshTokenStore().load(
                  "https://queue.example.invalid",
                  "nobody@example.invalid",
                )
              : setOpenAlexApiKey(action === "save" ? next[3] : "");
          const drain = loginsSettled().then(() => {
            ended = true;
          });
          await Zotero.Promise.delay(40);
          assert.equal(reads, 1);
          assert.isFalse(ended);
          lock.release();
          assert.equal(await starting, old[3]);
          await drain;
          assert.strictEqual<unknown>(
            await pending,
            action === "other store" ? null : true,
          );
          const expected =
            action === "other store"
              ? old[3]
              : action === "save"
                ? next[3]
                : null;
          assert.equal(getOpenAlexApiKey(), expected ?? "");
          assert.strictEqual(
            await new ZoteroOpenAlexCredentialStore().load(),
            expected,
          );
          assert.include(await loginsOf(SITE), sorted([THEIRS])[0]!);
        } finally {
          lock.release();
          release();
          await loginsSettled();
        }
      });
    }

    it("A, B, A compares each value when its turn comes; a failed B can be retried", async function () {
      await addLogins(old);
      await initializeOpenAlexCredential(store, "");
      const lock = gate();
      const undo = interceptLogin("modifyLoginAsync", async (run) => {
        await lock.hold();
        return run();
      });
      try {
        const b = setOpenAlexApiKey(next[3]);
        await lock.entered;
        const a = setOpenAlexApiKey(old[3]);
        assert.equal(getOpenAlexApiKey(), old[3]);
        lock.release();
        assert.deepEqual<unknown>(await Promise.all([b, a]), [true, true]);
        assert.equal(getOpenAlexApiKey(), old[3]);
        assert.equal(await store.load(), old[3]);
        assert.isFalse(await setOpenAlexApiKey(old[3]));
      } finally {
        lock.release();
        undo();
      }
      const restore = interceptLogin("modifyLoginAsync", async () => {
        throw new Error(next[3]);
      });
      try {
        await reason(setOpenAlexApiKey(next[3]), "failed");
        assert.equal(getOpenAlexApiKey(), old[3]);
        assert.equal(await store.load(), old[3]);
      } finally {
        restore();
      }
      assert.isTrue(await setOpenAlexApiKey(next[3]));
      assert.equal(await store.load(), next[3]);
    });

    for (const reverse of [false, true])
      it(
        reverse
          ? "removes then saves across instances"
          : "saves then removes across instances",
        async function () {
          await addLogins(old);
          const second = new ZoteroOpenAlexCredentialStore();
          const save = () => store.save(next[3]);
          const remove = () => second.remove();
          await Promise.all(reverse ? [remove(), save()] : [save(), remove()]);
          assert.strictEqual(await store.load(), reverse ? next[3] : null);
        },
      );

    it("keeps the legacy preference and its active key when migration cannot write", async function () {
      const key = "secret-6legacy";
      const prefs = new KeptPrefs({ openAlexApiKey: key });
      let attempts = 0;
      const unlock = interceptLogin("addLoginAsync", async () => {
        attempts++;
        throw new Error("write refused");
      });
      try {
        await initializeOpenAlexCredential();
        assert.equal(attempts, 1);
        assert.equal(getPref("openAlexApiKey"), key);
        assert.equal(getOpenAlexApiKey(), key);
        assert.deepEqual(await loginsOf(SITE), []);
      } finally {
        unlock();
        prefs.restore();
      }
    });

    it("migrates the old preference only after the native write and keeps it when a search fails", async function () {
      const legacy = "secret-6legacy";
      const prefs = new KeptPrefs({ openAlexApiKey: legacy });
      const unlock = interceptLogin("searchLoginsAsync", async () => {
        throw new Error("profile busy");
      });
      try {
        try {
          await initializeOpenAlexCredential().catch(() => undefined);
          assert.equal(openAlexKeyProblem(), "failed");
          assert.isEmpty(getOpenAlexApiKey());
          assert.equal(getPref("openAlexApiKey"), legacy);
        } finally {
          unlock();
        }
        assert.isEmpty(await loginsOf(SITE));
        const locked = gate();
        const restore = interceptLogin("addLoginAsync", async (run) => {
          await locked.hold();
          return run();
        });
        try {
          const starting = initializeOpenAlexCredential();
          await locked.entered;
          assert.equal(getPref("openAlexApiKey"), legacy);
          assert.isEmpty(await loginsOf(SITE));
          locked.release();
          await starting;
          assert.isEmpty(getPref("openAlexApiKey"));
          assert.equal(getOpenAlexApiKey(), legacy);
          assert.equal(await store.load(), legacy);
        } finally {
          locked.release();
          restore();
          await loginsSettled();
        }
      } finally {
        prefs.restore();
      }
    });

    it("failed search blocks migration, replacement and removal", async function () {
      await addLogins(old, THEIRS);
      const release = interceptLogin("searchLoginsAsync", async () => {
        throw new Error(old[3]);
      });
      try {
        await reason(store.load(), "failed");
        await initializeOpenAlexCredential(store, "secret-6legacy").catch(
          () => undefined,
        );
        assert.equal(openAlexKeyProblem(), "failed");
        assert.isEmpty(getOpenAlexApiKey());
        await reason(store.save(next[3]), "failed");
        await reason(store.remove(), "failed");
      } finally {
        release();
      }
      assert.deepEqual(await loginsOf(SITE), sorted([old, THEIRS]));
    });

    it("equal values count once, different values await an explicit decision", async function () {
      await addLogins(old, [...next.slice(0, 3), old[3]] as Login, THEIRS);
      assert.equal(await store.load(), old[3]);
      await addLogins(other);
      await reason(store.load(), "conflict");
      await initializeOpenAlexCredential(store, "").catch(() => undefined);
      assert.equal(openAlexKeyProblem(), "conflict");
      assert.isEmpty(getOpenAlexApiKey());
      assert.lengthOf(await loginsOf(SITE), 4);
      await setOpenAlexApiKey(next[3]);
      assert.equal(await store.load(), next[3]);
      assert.isNull(openAlexKeyProblem());
      assert.lengthOf(await loginsOf(SITE), 2);
      await addLogins(other);
      await reason(store.load(), "conflict");
      await setOpenAlexApiKey("");
      assert.deepEqual(await loginsOf(SITE), sorted([THEIRS]));
    });

    for (const count of [0, 1, 2])
      it(
        "a short search with " +
          count +
          " readable keys preserves the unreadable one",
        async function () {
          const hidden: Login = [SITE, REALM, "locked", "secret-7old"];
          await addLogins(hidden, THEIRS, ...[next, other].slice(0, count));
          // The real profile cannot be locked for just one record. Keep its real
          // count and omit precisely that row from the decrypted results.
          const release = interceptLogin("searchLoginsAsync", async (run) =>
            ((await run()) as nsILoginInfo[]).filter(
              (row) => row.username !== hidden[2],
            ),
          );
          try {
            if (count === 1) assert.equal(await store.load(), next[3]);
            else {
              const problem = count ? "conflict" : "unreadable";
              await reason(store.load(), problem);
              await initializeOpenAlexCredential(store, "secret-6legacy").catch(
                () => undefined,
              );
              assert.equal(openAlexKeyProblem(), problem);
              assert.isEmpty(getOpenAlexApiKey());
            }
            assert.deepEqual(
              await loginsOf(SITE),
              sorted([hidden, THEIRS, ...[next, other].slice(0, count)]),
            );
            await store.save("secret-6legacy");
            assert.equal(await store.load(), "secret-6legacy");
            const saved = await loginsOf(SITE);
            assert.lengthOf(saved, 3);
            assert.includeMembers(saved, sorted([hidden, THEIRS]));
            assert.match(
              saved.find((row) => row.endsWith(" | secret-6legacy")) ?? "",
              /^https:\/\/api\.openalex\.org \| Zotero Craft OpenAlex API key \| (OpenAlex|third) \| secret-6legacy$/,
            );
            await reason(store.remove(), "left");
            await reason(store.load(), "unreadable");
          } finally {
            release();
          }
          assert.deepEqual(await loginsOf(SITE), sorted([hidden, THEIRS]));
        },
      );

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
