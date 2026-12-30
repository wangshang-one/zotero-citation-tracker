import { loginsSettled, SavedLoginError } from "./loginStore";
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
let transitioning = false;
let stopping: Promise<void> | undefined;
/** Keep a failed removal available for retry when settings reopen. */
let signedOut: boolean | SavedLoginError = false;
let sessionMutationQueue: Promise<void> = Promise.resolve();

function invalidateSession(): number {
  sessionEpoch += 1;
  return sessionEpoch;
}

function assertRuntimeCurrent(current: HostedSyncRuntime, epoch: number): void {
  if (
    transitioning ||
    epoch !== sessionEpoch ||
    runtime !== current ||
    current.signature !== JSON.stringify(configuration())
  ) {
    throw new SyncOperationCancelledError();
  }
}

// Credential changes are serialized. Invalidation happens at request time,
// before waiting: a late sign-in must not restore a signed-out runtime.
function changeSession(
  action: (epoch: number) => Promise<void>,
  supersedable = true,
): Promise<void> {
  if (stopping) return Promise.reject(new SyncOperationCancelledError());
  const epoch = invalidateSession();
  transitioning = true;
  const operation = sessionMutationQueue.then(async () => {
    if (supersedable && epoch !== sessionEpoch) {
      throw new SyncOperationCancelledError();
    }
    await action(epoch);
  });
  // Capture the old requests before sign-out clears them. The button need
  // only wait for removal, but shutdown must wait for their replies too.
  sessionMutationQueue = Promise.allSettled([
    operation,
    restorePromise,
    runtime?.session.settled(),
  ]).then(() => undefined);
  notifyHostedSyncSessionState();
  return operation.finally(() => {
    if (epoch === sessionEpoch) {
      transitioning = false;
      notifyHostedSyncSessionState();
    }
  });
}

let restorePromise: Promise<boolean> | undefined;
export type HostedSyncSessionState =
  "unconfigured" | "signed-out" | "restoring" | "signed-in";
type HostedSyncSessionListener = (state: HostedSyncSessionState) => void;
const sessionListeners = new Set<HostedSyncSessionListener>();

export function getHostedSyncSessionState(): HostedSyncSessionState {
  if (!hostedAccountIsConfigured()) return "unconfigured";
  if (transitioning) return "signed-out";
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
  if (transitioning) throw new SyncOperationCancelledError();
  const config = configuration();
  if (!config.projectUrl || !config.publishableKey || !config.email) {
    throw new SupabaseSyncError(
      "configuration",
      "Configure the Supabase project and account before synchronizing.",
    );
  }
  const signature = JSON.stringify(config);
  if (runtime?.signature === signature) return runtime;
  if (runtime) invalidateSession();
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
    !transitioning &&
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

async function endSession(
  config: ReturnType<typeof configuration>,
): Promise<void> {
  runtime?.session.invalidate();
  signedOut = true;
  runtime = undefined;
  restorePromise = undefined;
  if (!config.projectUrl || !config.email) return;
  try {
    await new ZoteroSupabaseRefreshTokenStore().remove(
      config.projectUrl,
      config.email,
    );
  } catch (error) {
    signedOut =
      error instanceof SavedLoginError
        ? error
        : new SavedLoginError("failed", true);
    throw signedOut;
  }
}

export async function configureAndSignInHostedSync(
  projectUrl: string,
  publishableKey: string,
  email: string,
  password: string,
): Promise<void> {
  return changeSession(async (epoch) => {
    const normalizedEmail = email.trim().toLowerCase();
    const client = new SupabaseSyncClient({ projectUrl, publishableKey });
    const session = new SupabaseSessionManager(
      projectUrl,
      client,
      new ZoteroSupabaseRefreshTokenStore(),
    );
    const previous = configuration();
    try {
      await endSession(previous);
    } catch (error) {
      // Saving for this same login can still replace a spent token that
      // could not be removed. A failed search still stops the operation.
      if (
        !(error instanceof SavedLoginError) ||
        (!error.writing && error.reason !== "left") ||
        previous.email !== normalizedEmail ||
        new URL(previous.projectUrl).origin !== new URL(projectUrl).origin
      )
        throw error;
    }
    if (epoch !== sessionEpoch) throw new SyncOperationCancelledError();
    await session.signIn(normalizedEmail, password);
    if (epoch !== sessionEpoch) {
      // No later credential mutation can overtake this cleanup.
      await session.signOut();
      throw new SyncOperationCancelledError();
    }
    setPref("supabaseProjectUrl", projectUrl.trim());
    setPref("supabasePublishableKey", publishableKey.trim());
    setPref("supabaseEmail", normalizedEmail);
    runtime = {
      signature: JSON.stringify(configuration()),
      session,
    };
    signedOut = false;
    restorePromise = undefined;
  });
}

export async function restoreHostedSyncSession(): Promise<boolean> {
  if (!hostedAccountIsConfigured()) return false;
  const current = configuredRuntime();
  if (signedOut instanceof SavedLoginError) throw signedOut;
  const epoch = sessionEpoch;
  if (current.session.isSignedIn) return true;
  if (!restorePromise) {
    signedOut = false;
    const pending = current.session
      .restore(configuration().email)
      .then((restored) => {
        assertRuntimeCurrent(current, epoch);
        return restored;
      });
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
  const config = configuration();
  return changeSession(() => endSession(config), false);
}

/** Let a refresh finish storing its replacement before the next instance
 * can restore. The order of reads, writes and sign-out is unchanged. */
export function stopHostedSyncSessionRuntime(
  // Block new restores until the synchronizer has also stopped making requests.
  until: Promise<void> = Promise.resolve(),
): Promise<void> {
  if (stopping) return stopping;
  invalidateSession();
  transitioning = true;
  const restoring = restorePromise;
  const session = runtime?.session;
  stopping = (async () => {
    await sessionMutationQueue;
    await restoring?.catch(() => undefined);
    await session?.settled();
    await until;
    await loginsSettled();
    runtime = undefined;
    restorePromise = undefined;
    signedOut = false;
    transitioning = false;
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
    if (!current.session.isSignedIn && runtime === current)
      notifyHostedSyncSessionState();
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
