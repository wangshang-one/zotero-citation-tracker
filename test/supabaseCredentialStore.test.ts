import { SavedLoginError, loginsSettled } from "../src/modules/loginStore";
import { SupabaseSessionManager } from "../src/modules/supabaseSession";
import { SupabaseSyncError } from "../src/modules/supabaseSyncClient";
import { assert } from "chai";
import {
  initializeSupabaseLoginInfo,
  ZoteroSupabaseRefreshTokenStore,
} from "../src/modules/supabaseCredentialStore";
import {
  gate,
  interceptLogin,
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

    afterEach(async function () {
      await loginsSettled();
      try {
        for (const secret of [
          rotated,
          signed,
          "secret-access-token",
          "secret-lost-result",
          ONE[3],
          ...OTHERS.map((row) => row[3]),
        ])
          assert.isEmpty(watch.holds(secret));
      } finally {
        watch.end();
        await removeLogins(SITE, OTHER_SITE);
      }
    });

    const rotated = "secret-rotated-token";
    const signed = "secret-later-sign-in";
    const session = (refreshToken: string) => ({
      accessToken: "secret-access-token",
      refreshToken,
      expiresAt: 2_000_000_000,
      userId: "user-test",
    });
    const saved = (token: string) =>
      sorted([[SITE, REALM, EMAIL, token], ...OTHERS]);

    for (const established of [false, true])
      for (const kind of ["refusal", "success"])
        for (const newer of [signed, null]) {
          it(
            "discards a late " +
              kind +
              " after " +
              (newer ? "another sign-in" : "removal") +
              (established ? " during refresh" : " during restore"),
            async function () {
              await addLogins(ONE, ...OTHERS);
              const network = gate();
              // No hosted project. The fake endpoint spends T exactly once.
              const used = new Set<string>();
              const client = {
                signInWithPassword: async (_email: string, password: string) =>
                  session(password === "establish" ? ONE[3] : signed),
                refreshSession: async (token: string) => {
                  assert.equal(token, ONE[3]);
                  assert.isFalse(used.has(token));
                  used.add(token);
                  await network.hold();
                  if (kind === "refusal")
                    throw new SupabaseSyncError(
                      "authentication",
                      "refused",
                      400,
                    );
                  return session(rotated);
                },
              };
              const stale = new SupabaseSessionManager(SITE, client, store);
              const fresh = new SupabaseSessionManager(
                SITE,
                client,
                new ZoteroSupabaseRefreshTokenStore(),
              );
              if (established) await stale.signIn(EMAIL, "establish");
              const pending = (
                established
                  ? stale.getAccessToken(true).then(() => true)
                  : stale.restore(EMAIL)
              ).catch(() => false);
              try {
                await network.entered;
                if (newer) await fresh.signIn(EMAIL, "fixture");
                else
                  await new ZoteroSupabaseRefreshTokenStore().remove(
                    SITE,
                    EMAIL,
                  );
                network.release();
                assert.isFalse(await pending);
                assert.isNull(stale.currentSession);
                assert.equal(fresh.currentSession?.refreshToken ?? null, newer);
                assert.deepEqual(
                  await all(),
                  newer ? saved(newer) : sorted(OTHERS),
                );
                assert.equal(
                  await new ZoteroSupabaseRefreshTokenStore().load(SITE, TYPED),
                  newer,
                );
              } finally {
                network.release();
                await pending;
              }
            },
          );
        }

    it("a 0.27 login rotates once and a failed rotation demands sign-in before another request", async function () {
      await addLogins(ONE, ...OTHERS);
      const used: string[] = [];
      const client = {
        signInWithPassword: async (_email: string, password: string) =>
          session(password === "establish" ? ONE[3] : signed),
        refreshSession: async (value: string) => {
          used.push(value);
          assert.equal(
            new Set(used).size,
            used.length,
            "a token is spent once",
          );
          return session(value === ONE[3] ? rotated : "secret-lost-result");
        },
      };
      const manager = new SupabaseSessionManager(SITE, client, store);
      assert.isTrue(await manager.restore(TYPED));
      assert.deepEqual(await all(), saved(rotated));
      const release = interceptLogin("modifyLoginAsync", async () => {
        throw new Error(rotated);
      });
      try {
        assert.instanceOf(
          await manager.getAccessToken(true).catch((e: unknown) => e),
          Error,
        );
        assert.isFalse(manager.isSignedIn);
        assert.isTrue(manager.isSignedOut);
        assert.instanceOf(
          await manager.getAccessToken().catch((e: unknown) => e),
          Error,
        );
        assert.deepEqual(used, [ONE[3], rotated]);
      } finally {
        release();
      }
      const automatic = new SupabaseSessionManager(
        SITE,
        client,
        new ZoteroSupabaseRefreshTokenStore(),
      );
      assert.isFalse(await automatic.restore(EMAIL).catch(() => false));
      assert.deepEqual(
        used,
        [ONE[3], rotated],
        "automatic restore never resubmits a spent token",
      );
      assert.isNull(automatic.currentSession);
      await manager.signIn(EMAIL, "fixture");
      assert.deepEqual(await all(), saved(signed));
      for (const secret of [
        rotated,
        signed,
        "secret-access-token",
        "secret-lost-result",
      ])
        assert.deepEqual(watch.holds(secret), []);
    });

    it("sign-out during a held native write and during refresh leaves no token on reopening", async function () {
      for (const point of ["modify", "request"]) {
        await addLogins(ONE, ...OTHERS);
        const lock = gate();
        const client = {
          signInWithPassword: async (_email: string, password: string) =>
            session(password === "establish" ? ONE[3] : signed),
          refreshSession: async () => {
            if (point === "request") await lock.hold();
            return session(rotated);
          },
        };
        const manager = new SupabaseSessionManager(SITE, client, store);
        const release = interceptLogin("modifyLoginAsync", async (run) => {
          if (point === "modify") await lock.hold();
          return run();
        });
        try {
          const restoring = manager.restore(EMAIL).catch(() => false);
          await lock.entered;
          const ending = manager.signOut();
          lock.release();
          await ending;
          assert.isFalse(await restoring);
          assert.isNull(manager.currentSession);
          assert.isNull(
            await new ZoteroSupabaseRefreshTokenStore().load(SITE, TYPED),
          );
          assert.deepEqual(await all(), sorted(OTHERS));
        } finally {
          lock.release();
          release();
          await loginsSettled();
          await removeLogins(SITE, OTHER_SITE);
        }
      }
    });

    it("normalizes duplicate addresses, refuses conflicting values and removes readable duplicates", async function () {
      const alias: Login = [SITE, REALM, TYPED, signed];
      await addLogins(ONE, alias, ...OTHERS);
      const problem = await store
        .load(SITE, TYPED)
        .catch((error: unknown) => error);
      assert.instanceOf(problem, SavedLoginError);
      assert.equal((problem as SavedLoginError).reason, "conflict");
      assert.deepEqual(await all(), sorted([ONE, alias, ...OTHERS]));
      await store.save(SITE, TYPED, rotated);
      assert.equal(await store.load(SITE, TYPED), rotated);
      assert.deepEqual(await all(), saved(rotated));
      await addLogins(alias);
      await store.remove(SITE, EMAIL);
      assert.deepEqual(await all(), sorted(OTHERS));
    });

    it("compares and replaces or removes only the token presented", async function () {
      await addLogins(ONE, ...OTHERS);
      const second = new ZoteroSupabaseRefreshTokenStore();
      assert.isTrue(await store.exchange(SITE, TYPED, ONE[3], rotated));
      assert.isFalse(await second.exchange(SITE, EMAIL, ONE[3], null));
      assert.isFalse(await second.exchange(SITE, EMAIL, ONE[3], signed));
      assert.deepEqual(await all(), saved(rotated));
      assert.isTrue(await second.exchange(SITE, EMAIL, rotated, null));
      assert.isFalse(await store.exchange(SITE, EMAIL, rotated, signed));
      assert.deepEqual(await all(), sorted(OTHERS));
    });

    it("an unreadable email cannot be inferred from a count for the realm", async function () {
      await addLogins(ONE, ...OTHERS);
      const undo = interceptLogin("searchLoginsAsync", async (run) =>
        ((await run()) as nsILoginInfo[]).filter((r) => r.password !== ONE[3]),
      );
      try {
        const error = await store.load(SITE, EMAIL).catch((e: unknown) => e);
        assert.instanceOf(error, SavedLoginError);
        assert.equal((error as SavedLoginError).reason, "unreadable");
        assert.equal(await store.load(SITE, OTHERS[0][2]), OTHERS[0][3]);
      } finally {
        undo();
      }
      assert.deepEqual(await all(), sorted([ONE, ...OTHERS]));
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
