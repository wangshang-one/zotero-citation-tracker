import {
  invalidateSyncOperationSession,
  SyncOperationCancelledError,
  type SyncOperationGuard,
} from "./syncOperation";
import { getPref, setPref } from "../utils/prefs";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import { ZoteroSupabaseRefreshTokenStore } from "./supabaseCredentialStore";
import { SupabaseSessionManager } from "./supabaseSession";
import { SupabaseSyncClient, SupabaseSyncError } from "./supabaseSyncClient";

interface HostedSyncRuntime {
  signature: string;
  client: SupabaseSyncClient;
  session: SupabaseSessionManager;
}

let runtime: HostedSyncRuntime | undefined;
let sessionEpoch = 0;
let transitioning = false;
/** The user has signed out, or a sign-in in place of the session did not succeed. */
let signedOut = false;
let sessionMutationQueue: Promise<void> = Promise.resolve();

function invalidateSession(): number {
  sessionEpoch += 1;
  invalidateSyncOperationSession();
  return sessionEpoch;
}

/** Captures configuration even before startup restores the protected session. */
export function captureHostedSyncSessionGuard(): SyncOperationGuard {
  const epoch = sessionEpoch;
  const signature = JSON.stringify(configuration());
  return {
    throwIfCancelled() {
      if (
        transitioning ||
        epoch !== sessionEpoch ||
        signature !== JSON.stringify(configuration())
      ) {
        throw new SyncOperationCancelledError();
      }
    },
  };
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
  const epoch = invalidateSession();
  transitioning = true;
  const operation = sessionMutationQueue.then(async () => {
    if (supersedable && epoch !== sessionEpoch) {
      throw new SyncOperationCancelledError();
    }
    await action(epoch);
  });
  sessionMutationQueue = operation.then(
    () => undefined,
    () => undefined,
  );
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
    client,
    session: new SupabaseSessionManager(
      config.projectUrl,
      client,
      new ZoteroSupabaseRefreshTokenStore(),
    ),
  };
  restorePromise = undefined;
  return runtime;
}

/** The project and the account, for whichever synchronization uses them. */
export function hostedAccountIsConfigured(): boolean {
  const config = configuration();
  return Boolean(config.projectUrl && config.publishableKey && config.email);
}

export function hostedSyncIsConfigured(): boolean {
  // Under the tracker store switch hosted v2 sync is not offered: it does not
  // run and its Realtime does not connect.
  return !trackerStoreEnabled() && hostedAccountIsConfigured();
}

export function hostedSyncIsSignedIn(): boolean {
  try {
    return configuredRuntime().session.isSignedIn;
  } catch {
    return false;
  }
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

/** Nobody is signed in and no saved session is left: only a sign-in helps. A session
 * that waits for its server is not meant, nor one that was not looked for yet. */
export function hostedSyncSignedOut(): boolean {
  const session = runtime?.session;
  return !session?.isSignedIn && (signedOut || session?.isSignedOut === true);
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
    const previous = runtime;
    signedOut = true;
    runtime = undefined;
    restorePromise = undefined;
    await previous?.session.signOut();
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
      client,
      session,
    };
    signedOut = false;
    restorePromise = undefined;
  });
}

export async function restoreHostedSyncSession(): Promise<boolean> {
  if (!hostedAccountIsConfigured()) return false;
  const current = configuredRuntime();
  const epoch = sessionEpoch;
  if (current.session.isSignedIn) return true;
  if (!restorePromise) {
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
  return changeSession(async () => {
    const current = runtime;
    signedOut = true;
    runtime = undefined;
    restorePromise = undefined;
    await current?.session.signOut();
  }, false);
}

/** Invalidate pending authentication without deleting a valid saved session. */
export async function stopHostedSyncSessionRuntime(): Promise<void> {
  const epoch = invalidateSession();
  transitioning = true;
  const restoring = restorePromise;
  await sessionMutationQueue;
  await restoring?.catch(() => undefined);
  if (epoch === sessionEpoch) transitioning = false;
}

export async function hostedSyncConnection(forceRefresh = false): Promise<{
  client: SupabaseSyncClient;
  accessToken: string;
}> {
  const current = configuredRuntime();
  const epoch = sessionEpoch;
  if (!current.session.isSignedIn) {
    const restored = await restoreHostedSyncSession();
    if (!restored) {
      throw new SupabaseSyncError(
        "authentication",
        "Sign in before accessing hosted synchronization.",
      );
    }
  }
  const accessToken = await current.session.getAccessToken(forceRefresh);
  assertRuntimeCurrent(current, epoch);
  return { client: current.client, accessToken };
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
  const accessToken = await current.session.getAccessToken(forceRefresh);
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
