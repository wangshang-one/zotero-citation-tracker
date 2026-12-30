import { queueLogin, inCurrentTurn, SavedLoginError } from "./loginStore";
import { ZoteroSupabaseRefreshTokenStore } from "./supabaseCredentialStore";
import {
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "./supabaseSyncClient";

export interface SupabaseAuthClient {
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<SupabaseSyncSession>;
  refreshSession(refreshToken: string): Promise<SupabaseSyncSession>;
}

export interface SupabaseRefreshTokenStore {
  load(projectUrl: string, email: string): Promise<string | null>;
  save(projectUrl: string, email: string, refreshToken: string): Promise<void>;
  remove(projectUrl: string, email: string): Promise<void>;
  exchange(
    projectUrl: string,
    email: string,
    used: string,
    next: string | null,
  ): Promise<boolean>;
}

// A session can also be backed by raw records. The caller holds the login
// queue across the comparison, the write and publication in memory.
type TokenRecords = Pick<
  SupabaseRefreshTokenStore,
  "load" | "save" | "remove"
> &
  Partial<Pick<SupabaseRefreshTokenStore, "exchange">>;

export interface SupabaseSessionManagerOptions {
  now?: () => number;
  refreshSkewMs?: number;
}

const DEFAULT_REFRESH_SKEW_MS = 60_000;

export class SupabaseSessionManager {
  private readonly projectUrl: string;
  private readonly now: () => number;
  private readonly refreshSkewMs: number;
  private email: string | null = null;
  private session: SupabaseSyncSession | null = null;
  private refreshPromise: Promise<SupabaseSyncSession> | null = null;
  private needsSignIn = false;
  private operationVersion = 0;
  private readonly credentials: TokenRecords;

  constructor(
    projectUrl: string,
    private readonly client: SupabaseAuthClient,
    tokenStore: TokenRecords,
    options: SupabaseSessionManagerOptions = {},
  ) {
    const url = new URL(projectUrl);
    if (url.protocol !== "https:") {
      throw new Error("The Supabase project URL must use HTTPS.");
    }
    this.projectUrl = url.origin;
    this.credentials =
      tokenStore instanceof ZoteroSupabaseRefreshTokenStore
        ? new ZoteroSupabaseRefreshTokenStore(inCurrentTurn)
        : tokenStore;
    this.now = options.now ?? Date.now;
    this.refreshSkewMs = options.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS;
  }

  get currentSession(): Readonly<SupabaseSyncSession> | null {
    return this.session;
  }

  get isSignedIn(): boolean {
    return this.session !== null;
  }

  /** A spent or refused token is unusable even if Zotero could not remove it. */
  get isSignedOut(): boolean {
    return !this.isSignedIn && this.needsSignIn;
  }

  async signIn(email: string, password: string): Promise<void> {
    const normalizedEmail = normalizeEmail(email);
    const operationVersion = ++this.operationVersion;
    this.email = normalizedEmail;
    this.session = null;
    this.refreshPromise = null;
    const session = await this.client.signInWithPassword(
      normalizedEmail,
      password,
    );
    await queueLogin(async () => {
      this.assertCurrentOperation(operationVersion);
      await this.credentials.save(
        this.projectUrl,
        normalizedEmail,
        session.refreshToken,
      );
      this.assertCurrentOperation(operationVersion);
      this.needsSignIn = false;
      this.session = session;
    });
  }

  async restore(email: string): Promise<boolean> {
    const normalized = normalizeEmail(email);
    // If even deletion of a spent token failed, another automatic restore
    // must not send it again. A new sign-in installs a new session.
    if (this.email === normalized && this.isSignedOut) return false;
    if (this.email === normalized && this.refreshPromise) {
      await this.refreshPromise;
      return true;
    }
    const version = ++this.operationVersion;
    this.email = normalized;
    this.session = null;
    this.refreshPromise = null;
    const token = await queueLogin(async () => {
      this.assertCurrentOperation(version);
      const saved = await this.credentials.load(this.projectUrl, normalized);
      this.assertCurrentOperation(version);
      this.needsSignIn = !saved;
      return saved;
    });
    this.assertCurrentOperation(version);
    if (!token) return false;
    await this.refresh(normalized, token);
    return true;
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!this.email || !this.session) {
      throw new SupabaseSyncError(
        "authentication",
        "Sign in before accessing hosted synchronization.",
      );
    }
    if (
      !forceRefresh &&
      this.session.expiresAt * 1000 > this.now() + this.refreshSkewMs
    ) {
      return this.session.accessToken;
    }
    return (await this.refresh(this.email, this.session.refreshToken))
      .accessToken;
  }

  invalidate(): void {
    ++this.operationVersion;
    this.needsSignIn = true;
    this.email = null;
    this.session = null;
    this.refreshPromise = null;
  }

  async signOut(): Promise<void> {
    const email = this.email;
    this.invalidate();
    if (email)
      await queueLogin(() => this.credentials.remove(this.projectUrl, email));
  }

  async settled(): Promise<void> {
    await this.refreshPromise?.catch(() => undefined);
  }

  private refresh(
    email: string,
    refreshToken: string,
  ): Promise<SupabaseSyncSession> {
    if (this.refreshPromise) return this.refreshPromise;
    const operationVersion = this.operationVersion;
    const refreshPromise = this.refreshSession(
      email,
      refreshToken,
      operationVersion,
    );
    this.refreshPromise = refreshPromise;
    const clearRefreshPromise = (): void => {
      if (this.refreshPromise === refreshPromise) {
        this.refreshPromise = null;
      }
    };
    void refreshPromise.then(clearRefreshPromise, clearRefreshPromise);
    return refreshPromise;
  }

  private async exchange(
    email: string,
    used: string,
    next: string | null,
  ): Promise<boolean> {
    const store = this.credentials;
    if (store.exchange)
      return store.exchange(this.projectUrl, email, used, next);
    if ((await store.load(this.projectUrl, email)) !== used) return false;
    if (next === null) await store.remove(this.projectUrl, email);
    else await store.save(this.projectUrl, email, next);
    return true;
  }

  private async refreshSession(
    email: string,
    refreshToken: string,
    operationVersion: number,
  ): Promise<SupabaseSyncSession> {
    let session: SupabaseSyncSession;
    try {
      session = await this.client.refreshSession(refreshToken);
    } catch (error) {
      if (!(error instanceof SupabaseSyncError)) throw error;
      // A key or gateway denial says nothing about the refresh token. Let
      // sync and Realtime retry as for other temporary service failures.
      if (error.status === 401 || error.status === 403)
        throw new SupabaseSyncError(
          "server",
          "The refresh request was denied.",
          error.status,
        );
      if (error.status === 400 || error.status === 422) {
        await queueLogin(async () => {
          this.assertCurrentOperation(operationVersion);
          this.session = null;
          // Only a mismatch means another saved token can be tried. A
          // failed cleanup must not hide the server's refusal.
          const removed = await this.exchange(email, refreshToken, null).catch(
            () => undefined,
          );
          this.assertCurrentOperation(operationVersion);
          this.needsSignIn = removed !== false;
        });
      }
      throw error;
    }

    return queueLogin(async () => {
      this.assertCurrentOperation(operationVersion);
      if (this.session && session.userId !== this.session.userId) {
        this.session = null;
        throw new SupabaseSyncError(
          "authentication",
          "The refreshed session changed account identity.",
        );
      }

      const exchange = (next: string | null) =>
        this.exchange(email, refreshToken, next);
      let saved;
      try {
        saved = await exchange(session.refreshToken);
      } catch (error) {
        this.assertCurrentOperation(operationVersion);
        this.session = null;
        this.needsSignIn = true;
        // A successful refresh spent T. Even the cleanup must not remove
        // another instance's newer sign-in.
        // An inconclusive read is never authority to delete anything.
        if (!(error instanceof SavedLoginError) || error.writing)
          await exchange(null).catch(() => false);
        throw new SupabaseSyncError(
          "authentication",
          "Sign in again. The refreshed session could not be saved.",
        );
      }
      this.assertCurrentOperation(operationVersion);
      if (!saved) {
        this.session = null;
        throw new SupabaseSyncError(
          "authentication",
          "The saved session changed while refreshing.",
        );
      }
      this.session = session;
      return session;
    });
  }

  private assertCurrentOperation(operationVersion: number): void {
    if (operationVersion !== this.operationVersion) {
      throw new SupabaseSyncError(
        "authentication",
        "The authentication session changed while the request was running.",
      );
    }
  }
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    throw new Error("An email address is required.");
  }
  return normalized;
}
