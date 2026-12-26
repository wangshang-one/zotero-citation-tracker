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
}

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
  private noneSaved = false;
  private operationVersion = 0;
  private credentialQueue: Promise<void> = Promise.resolve();

  constructor(
    projectUrl: string,
    private readonly client: SupabaseAuthClient,
    private readonly tokenStore: SupabaseRefreshTokenStore,
    options: SupabaseSessionManagerOptions = {},
  ) {
    const url = new URL(projectUrl);
    if (url.protocol !== "https:") {
      throw new Error("The Supabase project URL must use HTTPS.");
    }
    this.projectUrl = url.origin;
    this.now = options.now ?? Date.now;
    this.refreshSkewMs = options.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS;
  }

  get currentSession(): Readonly<SupabaseSyncSession> | null {
    return this.session;
  }

  get isSignedIn(): boolean {
    return this.session !== null;
  }

  /** Nobody is signed in and it is known that no saved session is left, unlike one
   * that could not be restored because the server did not answer. */
  get isSignedOut(): boolean {
    return !this.isSignedIn && this.noneSaved;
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
    this.assertCurrentOperation(operationVersion);
    await this.saveCredentials(
      normalizedEmail,
      session.refreshToken,
      operationVersion,
    );
    this.assertCurrentOperation(operationVersion);
    this.email = normalizedEmail;
    this.session = session;
  }

  async restore(email: string): Promise<boolean> {
    const normalizedEmail = normalizeEmail(email);
    const operationVersion = ++this.operationVersion;
    this.email = normalizedEmail;
    this.session = null;
    this.refreshPromise = null;
    const refreshToken = await this.tokenStore.load(
      this.projectUrl,
      normalizedEmail,
    );
    this.assertCurrentOperation(operationVersion);
    this.noneSaved = !refreshToken;
    if (!refreshToken) {
      this.email = null;
      this.session = null;
      return false;
    }

    try {
      const session = await this.client.refreshSession(refreshToken);
      this.assertCurrentOperation(operationVersion);
      await this.saveCredentials(
        normalizedEmail,
        session.refreshToken,
        operationVersion,
      );
      this.assertCurrentOperation(operationVersion);
      this.email = normalizedEmail;
      this.session = session;
      return true;
    } catch (error) {
      if (isRejectedCredentialError(error)) {
        await this.clearStoredCredentials(normalizedEmail, operationVersion);
      }
      throw error;
    }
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
    return (await this.refresh()).accessToken;
  }

  async signOut(): Promise<void> {
    const email = this.email;
    ++this.operationVersion;
    this.noneSaved = true;
    this.email = null;
    this.session = null;
    this.refreshPromise = null;
    if (email) {
      await this.queueCredentialChange(() =>
        this.tokenStore.remove(this.projectUrl, email),
      );
    }
  }

  private refresh(): Promise<SupabaseSyncSession> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    const email = this.email;
    const refreshToken = this.session?.refreshToken;
    if (!email || !refreshToken) {
      return Promise.reject(
        new SupabaseSyncError("authentication", "No session can be refreshed."),
      );
    }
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

  private async refreshSession(
    email: string,
    refreshToken: string,
    operationVersion: number,
  ): Promise<SupabaseSyncSession> {
    try {
      const session = await this.client.refreshSession(refreshToken);
      this.assertCurrentOperation(operationVersion);
      if (this.session && session.userId !== this.session.userId) {
        throw new SupabaseSyncError(
          "authentication",
          "The refreshed session changed account identity.",
        );
      }
      await this.saveCredentials(email, session.refreshToken, operationVersion);
      this.assertCurrentOperation(operationVersion);
      this.session = session;
      return session;
    } catch (error) {
      if (isRejectedCredentialError(error)) {
        await this.clearStoredCredentials(email, operationVersion);
      }
      throw error;
    }
  }

  private async clearStoredCredentials(
    email: string,
    operationVersion: number,
  ): Promise<void> {
    if (operationVersion !== this.operationVersion) {
      return;
    }
    ++this.operationVersion;
    this.noneSaved = true;
    this.email = null;
    this.session = null;
    await this.queueCredentialChange(() =>
      this.tokenStore.remove(this.projectUrl, email),
    ).catch(() => undefined);
  }

  private queueCredentialChange(action: () => Promise<void>): Promise<void> {
    const pending = this.credentialQueue.then(action);
    this.credentialQueue = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }

  private saveCredentials(
    email: string,
    token: string,
    version: number,
  ): Promise<void> {
    return this.queueCredentialChange(async () => {
      this.assertCurrentOperation(version);
      await this.tokenStore.save(this.projectUrl, email, token);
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

function isRejectedCredentialError(error: unknown): boolean {
  return (
    error instanceof SupabaseSyncError &&
    (error.kind === "authentication" || error.kind === "authorization")
  );
}
