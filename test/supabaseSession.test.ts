import { assert } from "chai";
import {
  SupabaseSessionManager,
  type SupabaseAuthClient,
  type SupabaseRefreshTokenStore,
} from "../src/modules/supabaseSession";
import {
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "../src/modules/supabaseSyncClient";

const PROJECT_URL = "https://example.supabase.co";
const EMAIL = "person@example.com";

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
    assert.isFalse(store.tokens.has(key(EMAIL)));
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

  it("clears the active session while a replacement sign-in fails", async function () {
    const store = new MemoryTokenStore();
    const client = new FakeAuthClient(session("old-access", "old-refresh"));
    const manager = new SupabaseSessionManager(PROJECT_URL, client, store);
    await manager.signIn(EMAIL, "old-password");
    client.signInError = new SupabaseSyncError("network", "Offline.");

    await assertRejects(manager.signIn(EMAIL, "new-password"), "Offline");

    assert.isFalse(manager.isSignedIn);
    assert.equal(store.tokens.get(key(EMAIL)), "old-refresh");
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

  it("clears rejected credentials", async function () {
    const store = new MemoryTokenStore();
    store.tokens.set(key(EMAIL), "invalid-refresh");
    const client = new FakeAuthClient(session("access", "refresh"));
    client.refreshError = new SupabaseSyncError(
      "authentication",
      "Invalid refresh token.",
      401,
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
