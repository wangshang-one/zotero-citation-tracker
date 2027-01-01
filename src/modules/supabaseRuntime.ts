import { config as plugin } from "../../package.json";
import {
  inCurrentTurn,
  loginsSettled,
  queueLogin,
  SavedLoginError,
  saveWithReadback,
} from "./loginStore";
import { SyncOperationCancelledError } from "./syncOperation";
import { getPref, setPref } from "../utils/prefs";
import { ZoteroSupabaseRefreshTokenStore } from "./supabaseCredentialStore";
import { SupabaseSessionManager } from "./supabaseSession";
import { SupabaseSyncClient, SupabaseSyncError } from "./supabaseSyncClient";

interface HostedSyncRuntime {
  signature: string;
  session: SupabaseSessionManager;
}

let runtime: HostedSyncRuntime | undefined;
let sessionEpoch = 0;
let signInAttempt = 0;
let signOutEpoch = 0;
let signingOut = 0;
let publishing = false;
let previousLoginLeft = false;
let stopping: Promise<void> | undefined;
/** Keep a failed removal available for retry when settings reopen. */
let signedOut: boolean | SavedLoginError = false;
const pending = new Set<Promise<unknown>>();
const credentials = new ZoteroSupabaseRefreshTokenStore(inCurrentTurn);
type Configuration = ReturnType<typeof configuration>;
const cancelledSaves = new Map<
  string,
  {
    projectUrl: string;
    email: string;
    token: string;
  }
>();

const transitioning = () =>
  publishing || signingOut > 0 || stopping !== undefined;

function assertRuntimeCurrent(current: HostedSyncRuntime, epoch: number): void {
  if (
    transitioning() ||
    epoch !== sessionEpoch ||
    runtime !== current ||
    current.signature !== JSON.stringify(configuration())
  ) {
    throw new SyncOperationCancelledError();
  }
}

function track<T>(operation: Promise<T>): Promise<T> {
  pending.add(operation);
  const clear = () => {
    pending.delete(operation);
  };
  void operation.then(clear, clear);
  return operation;
}

function discardRuntime(): void {
  ++sessionEpoch;
  if (restorePromise) track(restorePromise);
  if (runtime) {
    track(runtime.session.settled());
    runtime.session.invalidate();
  }
  runtime = undefined;
  restorePromise = undefined;
}

let restorePromise: Promise<boolean> | undefined;
export type HostedSyncSessionState =
  "unconfigured" | "signed-out" | "restoring" | "signed-in";
type HostedSyncSessionListener = (state: HostedSyncSessionState) => void;
const sessionListeners = new Set<HostedSyncSessionListener>();

export function getHostedSyncSessionState(): HostedSyncSessionState {
  if (!hostedAccountIsConfigured()) return "unconfigured";
  if (transitioning()) return "signed-out";
  if (runtime?.session.isSignedIn) return "signed-in";
  if (restorePromise) return "restoring";
  return "signed-out";
}

function notifyHostedSyncSessionState(): void {
  const state = getHostedSyncSessionState();
  for (const listener of [...sessionListeners]) {
    try {
      listener(state);
    } catch (error) {
      if (typeof Zotero !== "undefined") Zotero.logError(error as Error);
    }
  }
}

export function subscribeHostedSyncSessionState(
  listener: HostedSyncSessionListener,
): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function configuration(): {
  projectUrl: string;
  publishableKey: string;
  email: string;
} {
  return {
    projectUrl: getPref("supabaseProjectUrl").trim(),
    publishableKey: getPref("supabasePublishableKey").trim(),
    email: getPref("supabaseEmail").trim().toLowerCase(),
  };
}

function configuredRuntime(): HostedSyncRuntime {
  if (transitioning()) throw new SyncOperationCancelledError();
  const config = configuration();
  if (!config.projectUrl || !config.publishableKey || !config.email) {
    throw new SupabaseSyncError(
      "configuration",
      "Configure the Supabase project and account before synchronizing.",
    );
  }
  const signature = JSON.stringify(config);
  if (runtime?.signature === signature) return runtime;
  if (runtime) discardRuntime();
  const client = new SupabaseSyncClient(config);
  runtime = {
    signature,
    session: new SupabaseSessionManager(
      config.projectUrl,
      client,
      new ZoteroSupabaseRefreshTokenStore(),
    ),
  };
  restorePromise = undefined;
  return runtime;
}

export function hostedAccountIsConfigured(): boolean {
  const config = configuration();
  return Boolean(config.projectUrl && config.publishableKey && config.email);
}

/** Who is signed in, as long as the preferences name the account of the session. */
export function hostedSyncUser(): { id: string; email: string } | null {
  const session = runtime?.session.currentSession;
  const config = configuration();
  return session &&
    !transitioning() &&
    runtime?.signature === JSON.stringify(config)
    ? { id: session.userId, email: config.email }
    : null;
}

/** Nobody is signed in and no usable session is left: only a sign-in helps. A session
 * that waits for its server is not meant, nor one that was not looked for yet. */
export function hostedSyncSignedOut(): boolean {
  const session = runtime?.session;
  return !session?.isSignedIn && (!!signedOut || session?.isSignedOut === true);
}

export class HostedSyncSettingsLockedError extends Error {
  constructor() {
    super("A hosted synchronization preference is locked.");
  }
}

const signInPreferences = [
  "supabaseProjectUrl",
  "supabasePublishableKey",
  "supabaseEmail",
] as const;

function checkWritable(
  values: Record<(typeof signInPreferences)[number], string>,
): void {
  for (const key of signInPreferences) {
    if (
      values[key] !== getPref(key) &&
      Services.prefs.prefIsLocked(`${plugin.prefsPrefix}.${key}`)
    )
      throw new HostedSyncSettingsLockedError();
  }
}

function loginKey({
  projectUrl,
  email,
}: Pick<Configuration, "projectUrl" | "email">): string {
  if (!projectUrl || !email) return "";
  try {
    return JSON.stringify([new URL(projectUrl).origin, email]);
  } catch {
    return JSON.stringify([projectUrl, email]);
  }
}

/** The last successful sign-in left a previous account's login behind. */
export function hostedSyncPreviousLoginLeft(): boolean {
  return previousLoginLeft;
}

export async function configureAndSignInHostedSync(
  projectUrl: string,
  publishableKey: string,
  email: string,
  password: string,
): Promise<void> {
  if (publishing || stopping) throw new SyncOperationCancelledError();
  const attempt = ++signInAttempt;
  const values = {
    supabaseProjectUrl: projectUrl.trim(),
    supabasePublishableKey: publishableKey.trim(),
    supabaseEmail: email.trim().toLowerCase(),
  };
  checkWritable(values);
  if (!values.supabaseEmail) throw new Error("An email address is required.");
  const client = new SupabaseSyncClient({ projectUrl, publishableKey });
  const session = new SupabaseSessionManager(projectUrl, client, credentials);
  const next = {
    projectUrl: new URL(projectUrl).origin,
    email: values.supabaseEmail,
  };
  return track(
    (async () => {
      let answer;
      try {
        answer = await client.signInWithPassword(next.email, password);
      } catch (error) {
        if (attempt !== signInAttempt) throw new SyncOperationCancelledError();
        throw error;
      }
      return queueLogin(async () => {
        if (attempt !== signInAttempt) throw new SyncOperationCancelledError();
        checkWritable(values);
        const previous = configuration();
        const previousKey = loginKey(previous);
        const nextKey = loginKey(next);
        // An admitted save is part of this turn. Only Sign Out can
        // interrupt its publication once the write has begun.
        const out = signOutEpoch;
        const failure = await saveWithReadback(
          answer.refreshToken,
          (token) => credentials.save(next.projectUrl, next.email, token),
          () => credentials.load(next.projectUrl, next.email),
        );
        if (out !== signOutEpoch) {
          if (!failure || failure.saved === undefined)
            cancelledSaves.set(nextKey, {
              ...next,
              token: answer.refreshToken,
            });
          throw new SyncOperationCancelledError();
        }
        if (failure) {
          const current = configuration();
          if (
            failure.saved === undefined &&
            nextKey === loginKey(current) &&
            runtime?.signature === JSON.stringify(current)
          )
            runtime.session.verifyBeforeRefresh();
          throw failure.error;
        }

        // Locked during the save: the new session would stand under the
        // address of the former one. Nothing below waits.
        checkWritable(values);

        // The schedule must close the former notices and see the new session
        // arrive. Both notifications are synchronous, with no restore in between.
        publishing = true;
        try {
          discardRuntime();
          notifyHostedSyncSessionState();
          for (const key of signInPreferences) {
            if (values[key] !== getPref(key)) setPref(key, values[key]);
          }
          session.acceptSignIn(next.email, answer);
          runtime = { signature: JSON.stringify(configuration()), session };
          signedOut = false;
          previousLoginLeft = false;
          cancelledSaves.delete(nextKey);
        } finally {
          publishing = false;
        }
        notifyHostedSyncSessionState();

        if (previousKey && previousKey !== nextKey) {
          try {
            await credentials.remove(previous.projectUrl, previous.email);
          } catch {
            previousLoginLeft = true;
            notifyHostedSyncSessionState();
          }
        }
      });
    })(),
  );
}

export async function restoreHostedSyncSession(): Promise<boolean> {
  if (publishing) throw new SyncOperationCancelledError();
  if (!hostedAccountIsConfigured()) return false;
  const current = configuredRuntime();
  if (signedOut instanceof SavedLoginError) throw signedOut;
  const epoch = sessionEpoch;
  if (current.session.isSignedIn) return true;
  if (!restorePromise) {
    signedOut = false;
    const pending = current.session.restore(configuration().email).then(
      (restored) => {
        assertRuntimeCurrent(current, epoch);
        return restored;
      },
      (error: unknown) => {
        assertRuntimeCurrent(current, epoch);
        throw error;
      },
    );
    restorePromise = pending;
    const clear = () => {
      if (restorePromise === pending) {
        restorePromise = undefined;
        notifyHostedSyncSessionState();
      }
    };
    void pending.then(clear, clear);
    notifyHostedSyncSessionState();
  }
  return restorePromise;
}

export async function signOutHostedSync(): Promise<void> {
  if (publishing || stopping) throw new SyncOperationCancelledError();
  const config = configuration();
  ++signInAttempt;
  ++signOutEpoch;
  ++signingOut;
  discardRuntime();
  signedOut = true;
  const removal = queueLogin(async () => {
    let failed: SavedLoginError | undefined;
    try {
      if (loginKey(config)) {
        await credentials.remove(config.projectUrl, config.email);
        cancelledSaves.delete(loginKey(config));
      }
    } catch (error) {
      failed = removalError(error);
    }
    for (const [key, { projectUrl, email, token }] of cancelledSaves) {
      if (key === loginKey(config)) continue; // Already attempted above.
      try {
        await credentials.exchange(projectUrl, email, token, null);
        cancelledSaves.delete(key);
      } catch (error) {
        failed ??= removalError(error);
      }
    }
    if (failed) {
      signedOut = failed;
      throw failed;
    }
    signedOut = true;
    previousLoginLeft = false;
  });
  notifyHostedSyncSessionState();
  return track(
    removal.finally(() => {
      --signingOut;
      notifyHostedSyncSessionState();
    }),
  );
}

function removalError(error: unknown): SavedLoginError {
  return error instanceof SavedLoginError
    ? error
    : new SavedLoginError("failed", true);
}

/** Drain admitted requests and give an unsaved rotation one last save. */
export function stopHostedSyncSessionRuntime(
  // Block new restores until the synchronizer has also stopped making requests.
  until: Promise<void> = Promise.resolve(),
): Promise<void> {
  if (stopping) return stopping;
  ++signInAttempt;
  ++sessionEpoch;
  if (restorePromise) track(restorePromise);
  if (runtime) track(runtime.session.settled());
  stopping = (async () => {
    await Promise.allSettled(pending);
    await until;
    await runtime?.session.retryUnsavedRotation().catch(() => undefined);
    await loginsSettled();
    runtime = undefined;
    restorePromise = undefined;
    signedOut = false;
    previousLoginLeft = false;
    cancelledSaves.clear();
    stopping = undefined;
  })();
  return stopping;
}

export async function hostedRealtimeConnection(forceRefresh = false): Promise<{
  projectUrl: string;
  publishableKey: string;
  accessToken: string;
  userId: string;
}> {
  const config = configuration();
  const current = configuredRuntime();
  const epoch = sessionEpoch;
  if (!current.session.isSignedIn) {
    const restored = await restoreHostedSyncSession();
    if (!restored) {
      throw new SupabaseSyncError(
        "authentication",
        "Sign in before subscribing to hosted synchronization.",
      );
    }
  }
  assertRuntimeCurrent(current, epoch);
  let accessToken: string;
  try {
    accessToken = await current.session.getAccessToken(forceRefresh);
  } catch (error) {
    assertRuntimeCurrent(current, epoch);
    if (!current.session.isSignedIn) notifyHostedSyncSessionState();
    throw error;
  }
  assertRuntimeCurrent(current, epoch);
  const session = current.session.currentSession;
  if (!session) {
    throw new SupabaseSyncError(
      "authentication",
      "The hosted synchronization session is unavailable.",
    );
  }
  return {
    projectUrl: config.projectUrl,
    publishableKey: config.publishableKey,
    accessToken,
    userId: session.userId,
  };
}
