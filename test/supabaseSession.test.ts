import { fixtureExchange } from "./logins";
import { SavedLoginError } from "../src/modules/loginStore";
import { assert } from "chai";
import {
  SupabaseSessionManager,
  type SupabaseAuthClient,
  type SupabaseRefreshTokenStore,
} from "../src/modules/supabaseSession";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "../src/modules/supabaseSyncClient";
import {
  defaultHttpRequest,
  SupabaseSyncTransport,
} from "../src/modules/supabaseSyncTransport";
import { type AuthAnswer, AuthService, OVER, refusal } from "./settingsPage";

const PROJECT_URL = "https://example.supabase.co";
const KEY = "sb_publishable_for_the_tests_only";
const EMAIL = "person@example.com";
/** Answers that end a session, each with its name. */
const REFUSED: [string, AuthAnswer][] = [
  ...OVER.map((code): [string, AuthAnswer] => [code, refusal(code)]),
  [
    "a 422",
    { status: 422, body: { code: 422, error_code: "validation_failed" } },
  ],
];

describe("SupabaseSessionManager", function () {
  for (const operation of ["sign-in", "restore", "refresh"] as const) {
    it(`removes credentials after an in-flight ${operation} token save on sign-out`, async function () {
      const store = new MemoryTokenStore();
      const client = new FakeAuthClient(session("access", "rotated"));
      const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
      if (operation === "refresh") await manager.signIn(EMAIL, "password");
      if (operation === "restore") store.tokens.set(key(EMAIL), "saved");
      let release!: () => void;
      const save = store.save.bind(store);
      store.save = async (...args) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        await save(...args);
      };
      const pending =
        operation === "refresh"
          ? manager.getAccessToken(true)
          : operation === "restore"
            ? manager.restore(EMAIL)
            : manager.signIn(EMAIL, "password");
      const rejected = assertRejects(pending, "session changed");
      while (!release) await Promise.resolve();
      const signingOut = manager.signOut();
      assert.isFalse(manager.isSignedIn);
      release();
      await Promise.all([rejected, signingOut]);
      assert.isFalse(store.tokens.has(key(EMAIL)));
      assert.isFalse(manager.isSignedIn);
    });
  }

  it("rejects a refreshed token for a different account", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("access", "refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    client.nextSession = { ...session("other", "other"), userId: "other-user" };
    await assertRejects(
      manager.getAccessToken(true),
      "changed account identity",
    );
    assert.isFalse(manager.isSignedIn);
    assert.equal(
      store.tokens.get(key(EMAIL)),
      "refresh",
      "a different account is no refusal",
    );
  });

  it("persists only the refresh token after password sign-in", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(
      session("access-secret", "refresh-secret"),
    );
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);

    await manager.signIn(" Person@Example.com ", "password-secret");

    assert.equal(store.tokens.get(key(EMAIL)), "refresh-secret");
    assert.notInclude(JSON.stringify([...store.tokens]), "password-secret");
    assert.notInclude(JSON.stringify([...store.tokens]), "access-secret");
    assert.equal(manager.currentSession?.accessToken, "access-secret");
  });

  it("keeps the active session when a replacement sign-in fails", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("old-access", "old-refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "old-password");
    client.signInError = new SupabaseSyncError("network", "Offline.");

    await assertRejects(manager.signIn(EMAIL, "new-password"), "Offline");

    assert.equal(await manager.getAccessToken(), "old-access");
    assert.equal(store.tokens.get(key(EMAIL)), "old-refresh");
  });

  it("does not verify the active login after a different address has an unclear sign-in save", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("first-access", "first"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    const save = store.save.bind(store);
    const load = store.load.bind(store);
    const other = "other@example.com";
    const events: string[] = [];
    store.save = async (url, email, token) => {
      if (email === other) throw new SavedLoginError("failed", true);
      await save(url, email, token);
    };
    store.load = async (url, email) => {
      if (email === other) throw new SavedLoginError("unreadable");
      events.push("compared");
      return load(url, email);
    };
    assert.instanceOf(
      await manager.signIn(other, "password").catch((error: unknown) => error),
      SavedLoginError,
    );
    const refresh = client.refreshSession.bind(client);
    client.refreshSession = async (token) => {
      events.push("refreshed");
      return refresh(token);
    };
    client.nextSession = session("second-access", "second");
    assert.equal(await manager.getAccessToken(true), "second-access");
    assert.deepEqual(events, ["refreshed", "compared"]);
  });

  it("keeps verification due when it was unclear even though the refresh saved a rotation", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("first-access", "first"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    const save = store.save.bind(store);
    store.save = async () => {
      throw new SavedLoginError("failed", true);
    };
    const load = store.load.bind(store);
    let unclear = 2;
    store.load = async (...args) => {
      if (unclear-- > 0) throw new SavedLoginError("unreadable");
      return load(...args);
    };
    client.nextSession = session("replacement-access", "replacement");
    assert.instanceOf(
      await manager.signIn(EMAIL, "password").catch((error: unknown) => error),
      SavedLoginError,
    );
    store.save = save;
    client.nextSession = session("second-access", "second");
    assert.equal(await manager.getAccessToken(true), "second-access");
    assert.equal(await load(PROJECT_URL, EMAIL), "second");

    store.tokens.set(key(EMAIL), "unrelated");
    await assertRejects(manager.getAccessToken(true), "saved session changed");
    assert.deepEqual(client.refreshTokens, ["first"]);
  });

  it("restores a session and persists a rotated refresh token", async function () {
    const store = new MemoryTokenStore();
    store.tokens.set(key(EMAIL), "old-refresh");
    const client = new FakeAuthClient(session("new-access", "new-refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);

    assert.isTrue(await manager.restore(EMAIL));
    assert.deepEqual(client.refreshTokens, ["old-refresh"]);
    assert.equal(store.tokens.get(key(EMAIL)), "new-refresh");
  });

  it("returns a valid in-memory access token without refreshing", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("access", "refresh", 2_000));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store, {
      now: () => 1_000_000,
    });
    await manager.signIn(EMAIL, "password");

    assert.equal(await manager.getAccessToken(), "access");
    assert.lengthOf(client.refreshTokens, 0);
  });

  it("refreshes an access token before it expires", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(
      session("old-access", "old-refresh", 1_030),
    );
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store, {
      now: () => 1_000_000,
    });
    await manager.signIn(EMAIL, "password");
    client.nextSession = session("new-access", "new-refresh", 2_000);

    assert.equal(await manager.getAccessToken(), "new-access");
    assert.deepEqual(client.refreshTokens, ["old-refresh"]);
    assert.equal(store.tokens.get(key(EMAIL)), "new-refresh");
  });

  it("forces one refresh after a server rejects a still-valid token", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("old-access", "old-refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    client.nextSession = session("new-access", "new-refresh");

    assert.equal(await manager.getAccessToken(true), "new-access");
    assert.deepEqual(client.refreshTokens, ["old-refresh"]);
    assert.equal(store.tokens.get(key(EMAIL)), "new-refresh");
  });

  it("deduplicates concurrent refresh requests", async function () {
    const store = new MemoryTokenStore();
    const client = new DeferredAuthClient(
      session("old-access", "old-refresh", 1_030),
    );
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store, {
      now: () => 1_000_000,
    });
    await manager.signIn(EMAIL, "password");

    const first = manager.getAccessToken();
    const second = manager.getAccessToken();
    client.resolveRefresh(session("new-access", "new-refresh", 2_000));

    assert.deepEqual(await Promise.all([first, second]), [
      "new-access",
      "new-access",
    ]);
    assert.equal(client.refreshCount, 1);
  });

  for (const stored of [
    "old",
    "rotated",
    "replaced",
    "removed",
    "unclear",
  ] as const) {
    it(`reconciles an unsaved rotation when storage is ${stored} before the next refresh`, async function () {
      const store = new MemoryTokenStore();
      const client = new FakeAuthClient(session("first-access", "first"));
      const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
      await manager.signIn(EMAIL, "password");
      const save = store.save.bind(store);
      const load = store.load.bind(store);
      store.save = async () => {
        throw new SavedLoginError("failed", true);
      };
      client.nextSession = session("second-access", "second");
      assert.equal(await manager.getAccessToken(true), "second-access");
      assert.equal(await store.load(PROJECT_URL, EMAIL), "first");
      assert.equal(await manager.getAccessToken(), "second-access");
      store.save = save;
      if (stored === "rotated") await save(PROJECT_URL, EMAIL, "second");
      if (stored === "replaced") await save(PROJECT_URL, EMAIL, "unrelated");
      if (stored === "removed") await store.remove(PROJECT_URL, EMAIL);
      if (stored === "unclear")
        store.load = async () => {
          throw new SavedLoginError("unreadable");
        };
      const writes: string[] = [];
      store.save = async (project, email, token) => {
        writes.push(token);
        await save(project, email, token);
      };
      client.nextSession = session("third-access", "third");
      if (stored === "removed" || stored === "replaced") {
        assert.instanceOf(
          await manager.getAccessToken(true).catch((error: unknown) => error),
          Error,
        );
        assert.isFalse(manager.isSignedIn);
        assert.deepEqual(client.refreshTokens, ["first"]);
        assert.isEmpty(writes);
        assert.equal(
          await load(PROJECT_URL, EMAIL),
          stored === "replaced" ? "unrelated" : null,
        );
        return;
      }
      assert.equal(await manager.getAccessToken(true), "third-access");
      assert.deepEqual(client.refreshTokens, ["first", "second"]);
      if (stored === "unclear") {
        assert.isEmpty(writes);
        assert.equal(await load(PROJECT_URL, EMAIL), "first");
        store.load = load;
        client.nextSession = session("fourth-access", "fourth");
        assert.equal(await manager.getAccessToken(true), "fourth-access");
        assert.deepEqual(writes, ["third", "fourth"]);
        assert.deepEqual(client.refreshTokens, ["first", "second", "third"]);
      } else {
        assert.deepEqual(
          writes,
          stored === "old" ? ["second", "third"] : ["third"],
        );
        assert.equal(await load(PROJECT_URL, EMAIL), "third");
      }
    });
  }

  it("can save the latest rotation against an earlier ambiguously saved successor", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("first-access", "first"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    const save = store.save.bind(store);
    const load = store.load.bind(store);
    store.save = async (...args) => {
      await save(...args);
      store.load = async () => {
        throw new SavedLoginError("unreadable");
      };
      throw new SavedLoginError("failed", true);
    };
    client.nextSession = session("second-access", "second");
    assert.equal(await manager.getAccessToken(true), "second-access");
    client.nextSession = session("third-access", "third");
    assert.equal(await manager.getAccessToken(true), "third-access");
    assert.equal(await load(PROJECT_URL, EMAIL), "second");
    store.save = save;
    store.load = load;
    client.nextSession = session("fourth-access", "fourth");
    assert.equal(await manager.getAccessToken(true), "fourth-access");
    assert.deepEqual(client.refreshTokens, ["first", "second", "third"]);
    assert.equal(await store.load(PROJECT_URL, EMAIL), "fourth");
  });

  for (const replaced of [true, false]) {
    it(`ends the session when readback finds a ${replaced ? "replaced" : "removed"} login after a failed rotation`, async function () {
      const store = new MemoryTokenStore();
      const client = new FakeAuthClient(session("first-access", "first"));
      const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
      await manager.signIn(EMAIL, "password");
      const remove = store.remove.bind(store);
      let removals = 0;
      store.remove = async (...args) => {
        removals++;
        await remove(...args);
      };
      store.save = async () => {
        if (replaced) store.tokens.set(key(EMAIL), "unrelated");
        else store.tokens.delete(key(EMAIL));
        throw new SavedLoginError("failed", true);
      };
      client.nextSession = session("second-access", "second");
      await assertRejects(
        manager.getAccessToken(true),
        "saved session changed",
      );
      assert.isFalse(manager.isSignedIn);
      assert.equal(
        await store.load(PROJECT_URL, EMAIL),
        replaced ? "unrelated" : null,
      );
      assert.equal(removals, 0);
    });
  }

  it("recognizes a rotation that was written before the login manager reported failure", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("first-access", "first"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");
    const save = store.save.bind(store);
    store.save = async (...args) => {
      await save(...args);
      throw new SavedLoginError("failed", true);
    };
    client.nextSession = session("second-access", "second");
    assert.equal(await manager.getAccessToken(true), "second-access");
    assert.equal(await store.load(PROJECT_URL, EMAIL), "second");
    store.save = save;
    const events: string[] = [];
    const load = store.load.bind(store);
    store.load = async (...args) => {
      events.push("compare");
      return load(...args);
    };
    const refresh = client.refreshSession.bind(client);
    client.refreshSession = async (token) => {
      events.push(token);
      return refresh(token);
    };
    client.nextSession = session("third-access", "third");
    assert.equal(await manager.getAccessToken(true), "third-access");
    assert.deepEqual(events, ["second", "compare"]);
    assert.equal(await load(PROJECT_URL, EMAIL), "third");
  });

  it("clears rejected credentials", async function () {
    const store = new MemoryTokenStore();
    store.tokens.set(key(EMAIL), "invalid-refresh");
    const client = new FakeAuthClient(session("access", "refresh"));
    client.refreshError = new SupabaseSyncError(
      "authentication",
      "Invalid refresh token.",
      400,
    );
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);

    await assertRejects(manager.restore(EMAIL), "Invalid refresh token");
    assert.isFalse(store.tokens.has(key(EMAIL)));
    assert.isFalse(manager.isSignedIn);
  });

  it("preserves stored credentials after a network failure", async function () {
    const store = new MemoryTokenStore();
    store.tokens.set(key(EMAIL), "refresh");
    const client = new FakeAuthClient(session("access", "refresh"));
    client.refreshError = new SupabaseSyncError("network", "Offline.");
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);

    await assertRejects(manager.restore(EMAIL), "Offline");
    assert.equal(store.tokens.get(key(EMAIL)), "refresh");
  });

  it("removes the refresh token on sign-out", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("access", "refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "password");

    await manager.signOut();

    assert.isFalse(store.tokens.has(key(EMAIL)));
    assert.isFalse(manager.isSignedIn);
  });

  describe("with the answers of the auth service", function () {
    let request: typeof Zotero.HTTP.request;
    let service: AuthService;
    let submitted: string[];
    let answer: AuthAnswer;
    let store: MemoryTokenStore;
    let manager: SupabaseSessionManager;

    beforeEach(function () {
      answer = {
        status: 200,
        body: {
          access_token: "access",
          refresh_token: "refresh",
          expires_at: 2_000_000_000,
          user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
        },
      };
      submitted = [];
      service = new AuthService((sent) => {
        if (sent.refresh_token) submitted.push(sent.refresh_token);
        return answer;
      });
      ({ request } = Zotero.HTTP);
      // Only the address changes: the options are those of the plugin.
      Zotero.HTTP.request = ((method, url, options) =>
        request.call(
          Zotero.HTTP,
          method,
          service.address(String(url)),
          options,
        )) as typeof request;
      store = new MemoryTokenStore();
      const client = new SupabaseSyncClient({
        projectUrl: PROJECT_URL,
        publishableKey: KEY,
      });
      manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    });

    afterEach(function () {
      Zotero.HTTP.request = request;
      service.close();
    });

    const kindOf = (operation: Promise<unknown>) =>
      operation.then(
        () => null,
        (error: unknown) => (error as SupabaseSyncError).kind,
      );

    // Fault: a session that is over and is kept, because the service says so with 400 and
    // not with 401. Every later start then fails, and nobody is told to sign in again.
    for (const status of [401, 403, 400, 422])
      for (const phase of ["restore", "refresh"]) {
        it(`${phase} after HTTP ${status} handles the saved token according to the refusal`, async function () {
          const good = answer;
          const renew = () =>
            phase === "restore"
              ? manager.restore(EMAIL)
              : manager.getAccessToken(true);
          store.tokens.set(key(EMAIL), "refresh");
          if (phase === "refresh") await manager.signIn(EMAIL, "password");
          answer = { status, body: { code: status, msg: "Denied" } };
          assert.instanceOf(
            await renew().catch((e: unknown) => e),
            SupabaseSyncError,
          );
          assert.deepEqual(submitted, ["refresh"]);
          if (status === 400 || status === 422) {
            assert.isFalse(store.tokens.has(key(EMAIL)));
            assert.isFalse(manager.isSignedIn);
            return;
          }
          assert.equal(store.tokens.get(key(EMAIL)), "refresh");
          answer = {
            status: 200,
            body: { ...good.body, refresh_token: "rotated" },
          };
          await renew();
          assert.deepEqual(submitted, ["refresh", "refresh"]);
          assert.isTrue(manager.isSignedIn);
          assert.equal(store.tokens.get(key(EMAIL)), "rotated");
        });
      }

    for (const [name, refused] of REFUSED)
      it(`ends a session that is refused: ${name}`, async function () {
        for (const renew of [
          () => manager.restore(EMAIL),
          () => manager.getAccessToken(true),
        ]) {
          const good = answer;
          await manager.signIn(EMAIL, "password");
          assert.equal(store.tokens.get(key(EMAIL)), "refresh");
          answer = refused;
          assert.equal(await kindOf(renew()), "authentication");
          assert.isFalse(manager.isSignedIn);
          assert.isFalse(store.tokens.has(key(EMAIL)));
          answer = good;
        }
      });

    // Fault: a user who must sign in again after each failure that passes by itself.
    for (const [status, kind] of [
      [409, "conflict"],
      [429, "server"],
      [503, "server"],
    ] as const)
      it(`keeps the session after a ${status}`, async function () {
        const good = answer;
        await manager.signIn(EMAIL, "password");
        answer = { status, body: { code: status, msg: "Later" } };
        assert.equal(await kindOf(manager.getAccessToken(true)), kind);
        assert.isTrue(manager.isSignedIn);
        assert.equal(await kindOf(manager.restore(EMAIL)), kind);
        assert.equal(store.tokens.get(key(EMAIL)), "refresh");
        answer = good;
        assert.isTrue(await manager.restore(EMAIL));
      });

    // Fault: a refused request for data that is told as a session that is over.
    it("takes a 400 for the end of a session only from a request for a token", async function () {
      answer = { status: 400, body: { code: "22000", message: "Refused" } };
      assert.equal(
        await kindOf(
          new SupabaseSyncTransport({
            projectUrl: PROJECT_URL,
            publishableKey: KEY,
          }).requestJson("POST", "/rest/v1/rpc/test", {}, true, "access"),
        ),
        "response",
      );
    });

    // Fault: a wrong password that is told as a fault of the service.
    it("takes a refused password for a sign-in that failed", async function () {
      answer = refusal("invalid_credentials");
      assert.equal(
        await kindOf(manager.signIn(EMAIL, "wrong")),
        "authentication",
      );
      assert.isFalse(manager.isSignedIn);
    });

    describe("in the debug output, which users send to others", function () {
      const ACCESS = "the-access-token-of-this-user";
      /** Stands in each answer of the service. */
      const MARKER = "only-in-an-answer";
      let sent: { address: string; body: Record<string, unknown> }[];
      let output: string;

      /** Signs in, renews, sends changes; then the service refuses changes and a renewal. */
      beforeEach(async function () {
        answer = {
          status: 200,
          body: {
            ...answer.body,
            access_token: ACCESS,
            refresh_token: "a-secret-token",
            marker: MARKER,
          },
        };
        const toService = Zotero.HTTP.request;
        sent = [];
        Zotero.HTTP.request = ((method, url, options) => {
          // The reporter of the tests sends its messages with this function too.
          if (String(url).startsWith(PROJECT_URL))
            sent.push({
              address: String(url).slice(PROJECT_URL.length),
              body: JSON.parse(String(options!.body)) as Record<
                string,
                unknown
              >,
            });
          return toService.call(Zotero.HTTP, method, url, options);
        }) as typeof request;
        // As sync.ts sends the user's changes.
        const push = async () =>
          new SupabaseSyncTransport(
            { projectUrl: PROJECT_URL, publishableKey: KEY },
            defaultHttpRequest,
          ).requestJson(
            "POST",
            "/rest/v1/rpc/zotero_craft_sync_push",
            {
              p_document: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              p_papers: [{ path: "users/1/items/AAAA1111" }],
            },
            true,
            await manager.getAccessToken(),
          );
        const lines: string[] = [];
        const listener = (line: string) => void lines.push(line);
        const debug = Zotero.Debug as unknown as Record<
          "addListener" | "removeListener",
          (listener: (line: string) => void) => void
        >;
        debug.addListener(listener);
        try {
          await manager.signIn(EMAIL, 'the"password');
          assert.equal(await manager.getAccessToken(true), ACCESS);
          await push();
          answer = { status: 401, body: { code: "28000", message: MARKER } };
          assert.equal(await kindOf(push()), "authentication");
          answer = { status: 400, body: { code: 400, msg: MARKER } };
          assert.equal(
            await kindOf(manager.getAccessToken(true)),
            "authentication",
          );
        } finally {
          debug.removeListener(listener);
        }
        output = lines.join("\n");
        const [signIn, renewal, changes] = [
          "/auth/v1/token?grant_type=password",
          "/auth/v1/token?grant_type=refresh_token",
          "/rest/v1/rpc/zotero_craft_sync_push",
        ];
        assert.deepEqual(
          sent.map(({ address }) => address),
          [signIn, renewal, changes, changes, renewal],
        );
        for (const { address } of sent)
          assert.include(output, address, "the output has the request");
      });

      // Fault: a password, a token or the user's records. Zotero writes the beginning of
      // each body unless it is told not to, and hides only what stands before the first
      // quote of a password.
      it("leaves nothing of what it sends", function () {
        for (const { address, body } of sent) {
          assert.isNotEmpty(body, address);
          for (const [name, value] of Object.entries(body)) {
            assert.notInclude(output, `"${name}"`, address);
            // The text as it stands in the body, without its outer signs.
            const text = JSON.stringify(value).slice(1, -1);
            assert.notInclude(output, text, address);
          }
        }
      });

      // Faults: a request that is logged with its headers; an answer that is logged, a
      // refused one too, which Zotero does with an answer that it takes for text.
      it("leaves neither the keys of a request nor anything of an answer", function () {
        for (const secret of [ACCESS, KEY, MARKER])
          assert.notInclude(output, secret);
      });
    });
  });
});

class MemoryTokenStore implements SupabaseRefreshTokenStore {
  readonly tokens = new Map<string, string>();

  async load(projectUrl: string, email: string): Promise<string | null> {
    return this.tokens.get(`${projectUrl}|${email}`) ?? null;
  }

  async save(
    projectUrl: string,
    email: string,
    refreshToken: string,
  ): Promise<void> {
    this.tokens.set(`${projectUrl}|${email}`, refreshToken);
  }

  exchange = fixtureExchange;
  async remove(projectUrl: string, email: string): Promise<void> {
    this.tokens.delete(`${projectUrl}|${email}`);
  }
}

class FakeAuthClient implements SupabaseAuthClient {
  readonly refreshTokens: string[] = [];
  signInError: Error | null = null;
  refreshError: Error | null = null;

  constructor(public nextSession: SupabaseSyncSession) {}

  async signInWithPassword(): Promise<SupabaseSyncSession> {
    if (this.signInError) {
      throw this.signInError;
    }
    return this.nextSession;
  }

  async refreshSession(refreshToken: string): Promise<SupabaseSyncSession> {
    this.refreshTokens.push(refreshToken);
    if (this.refreshError) {
      throw this.refreshError;
    }
    return this.nextSession;
  }
}

class DeferredAuthClient extends FakeAuthClient {
  refreshCount = 0;
  private resolvePending: ((value: SupabaseSyncSession) => void) | null = null;

  override refreshSession(): Promise<SupabaseSyncSession> {
    ++this.refreshCount;
    return new Promise((resolve) => {
      this.resolvePending = resolve;
    });
  }

  resolveRefresh(value: SupabaseSyncSession): void {
    assert.isNotNull(this.resolvePending);
    this.resolvePending?.(value);
  }
}

function session(
  accessToken: string,
  refreshToken: string,
  expiresAt = 2_000_000_000,
): SupabaseSyncSession {
  return { accessToken, refreshToken, expiresAt, userId: "user-id" };
}

function key(email: string): string {
  return `${PROJECT_URL}|${email}`;
}

async function assertRejects(
  promise: Promise<unknown>,
  message: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.instanceOf(caught, Error);
  assert.include((caught as Error).message, message);
}
