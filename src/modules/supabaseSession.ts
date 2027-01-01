import { queueLogin, inCurrentTurn, saveWithReadback } from "./loginStore";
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
  private signInAttempt = 0;
  private writingEmail: string | null = null;
  // Includes the last saved token and any successors we held while storage
  // was uncertain. Only the latest token in this.session goes to the server.
  private unsavedRotation: Set<string> | null = null;
  private checkSavedBeforeRefresh = false;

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
    const normalized = normalizeEmail(email);
    const attempt = ++this.signInAttempt;
    const session = await this.client.signInWithPassword(normalized, password);
    await queueLogin(async () => {
      if (attempt !== this.signInAttempt) throw changedSession();
      const version = this.operationVersion;
      this.writingEmail = normalized;
      try {
        const failure = await saveWithReadback(
          session.refreshToken,
          (token) => this.credentials.save(this.projectUrl, normalized, token),
          () => this.credentials.load(this.projectUrl, normalized),
        );
        this.assertCurrentOperation(version);
        if (failure) {
          if (failure.saved === undefined && normalized === this.email)
            this.verifyBeforeRefresh();
          throw failure.error;
        }
        this.acceptSignIn(normalized, session);
      } finally {
        this.writingEmail = null;
      }
    });
  }

  /** Called in the login queue after the password sign-in has been saved. */
  acceptSignIn(email: string, session: SupabaseSyncSession): void {
    ++this.operationVersion;
    this.email = email;
    this.refreshPromise = null;
    this.unsavedRotation = null;
    this.checkSavedBeforeRefresh = false;
    this.session = session;
    this.needsSignIn = false;
  }

  verifyBeforeRefresh(): void {
    this.checkSavedBeforeRefresh = true;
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
    this.unsavedRotation = null;
    this.checkSavedBeforeRefresh = false;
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
    ++this.signInAttempt;
    this.unsavedRotation = null;
    this.checkSavedBeforeRefresh = false;
    this.needsSignIn = true;
    this.email = null;
    this.session = null;
    this.refreshPromise = null;
  }

  async signOut(): Promise<void> {
    const emails = new Set([this.email, this.writingEmail]);
    this.invalidate();
    await queueLogin(async () => {
      for (const email of emails)
        if (email) await this.credentials.remove(this.projectUrl, email);
    });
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

  async retryUnsavedRotation(): Promise<void> {
    const { email, session, unsavedRotation, operationVersion } = this;
    if (!email || !session || !unsavedRotation) return;
    await queueLogin(() =>
      this.reconcileSaved(email, session.refreshToken, operationVersion),
    );
  }

  /** Verify the saved token and try to persist a pending rotation in one turn. */
  private async reconcileSaved(
    email: string,
    token: string,
    version: number,
  ): Promise<void> {
    this.assertCurrentOperation(version);
    const saved = await this.credentials
      .load(this.projectUrl, email)
      .catch(() => undefined);
    this.assertCurrentOperation(version);
    if (saved === undefined) return;

    const owned = this.unsavedRotation ?? new Set([token]);
    if (saved === null || !owned.has(saved)) this.savedSessionChanged();
    this.checkSavedBeforeRefresh = false;
    if (
      saved === token ||
      !(await this.saveRotation(email, saved, token, owned, version))
    )
      this.unsavedRotation = null;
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

  private async saveRotation(
    email: string,
    saved: string,
    token: string,
    owned: ReadonlySet<string>,
    version: number,
  ) {
    let matched = true;
    const failure = await saveWithReadback(
      token,
      async (next) => {
        matched = await this.exchange(email, saved, next);
      },
      () => this.credentials.load(this.projectUrl, email),
    );
    this.assertCurrentOperation(version);
    if (
      !matched ||
      (failure?.saved !== undefined &&
        (failure.saved === null || !owned.has(failure.saved)))
    )
      this.savedSessionChanged();
    return failure;
  }

  private async refreshSession(
    email: string,
    refreshToken: string,
    operationVersion: number,
  ): Promise<SupabaseSyncSession> {
    if (this.unsavedRotation || this.checkSavedBeforeRefresh) {
      await queueLogin(() =>
        this.reconcileSaved(email, refreshToken, operationVersion),
      );
      this.assertCurrentOperation(operationVersion);
    }

    let session: SupabaseSyncSession;
    try {
      session = await this.client.refreshSession(refreshToken);
    } catch (error) {
      this.assertCurrentOperation(operationVersion);
      if (!(error instanceof SupabaseSyncError)) throw error;
      // A key or gateway denial says nothing about the refresh token.
      if (error.status === 401 || error.status === 403)
        throw new SupabaseSyncError(
          "server",
          "The refresh request was denied.",
          error.status,
        );
      if (error.status === 400 || error.status === 422) {
        await queueLogin(async () => {
          this.assertCurrentOperation(operationVersion);
          const removed = await this.exchange(email, refreshToken, null).catch(
            () => undefined,
          );
          this.assertCurrentOperation(operationVersion);
          // Only the refused token may be removed. A spent predecessor must
          // not be used by a later automatic restore in this instance.
          let needsSignIn = removed !== false;
          if (!needsSignIn && this.unsavedRotation) {
            const saved = await this.credentials
              .load(this.projectUrl, email)
              .catch(() => undefined);
            this.assertCurrentOperation(operationVersion);
            needsSignIn =
              saved === undefined ||
              (saved !== null && this.unsavedRotation.has(saved));
          }
          this.needsSignIn = needsSignIn;
          this.session = null;
          this.unsavedRotation = null;
        });
      }
      throw error;
    }

    return queueLogin(async () => {
      this.assertCurrentOperation(operationVersion);
      if (this.session && session.userId !== this.session.userId) {
        this.session = null;
        this.unsavedRotation = null;
        throw new SupabaseSyncError(
          "authentication",
          "The refreshed session changed account identity.",
        );
      }

      const owned = this.unsavedRotation ?? new Set([refreshToken]);
      const saved = this.unsavedRotation
        ? await this.credentials
            .load(this.projectUrl, email)
            .catch(() => undefined)
        : refreshToken;
      this.assertCurrentOperation(operationVersion);
      if (saved !== undefined && (saved === null || !owned.has(saved)))
        this.savedSessionChanged();
      const durable =
        saved !== undefined &&
        !(await this.saveRotation(
          email,
          saved,
          session.refreshToken,
          owned,
          operationVersion,
        ));
      if (!durable) owned.add(session.refreshToken);
      this.unsavedRotation = durable ? null : owned;
      this.session = session;
      return session;
    });
  }

  private savedSessionChanged(): never {
    this.session = null;
    this.unsavedRotation = null;
    throw new SupabaseSyncError(
      "authentication",
      "The saved session changed while refreshing.",
    );
  }

  private assertCurrentOperation(operationVersion: number): void {
    if (operationVersion !== this.operationVersion) throw changedSession();
  }
}

function changedSession(): SupabaseSyncError {
  return new SupabaseSyncError(
    "authentication",
    "The authentication session changed while the request was running.",
  );
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    throw new Error("An email address is required.");
  }
  return normalized;
}
