import { getString } from "../utils/locale";
import { createNotification } from "../utils/notification";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import {
  automaticRequestAllowed,
  scheduleAutomaticHealthProbe,
} from "./automaticCheck";
import { currentAutomaticCheckPause } from "./automaticCheckPause";
import {
  getOpenAlexApiKey,
  openAlexCredentialTicket,
} from "./openAlexCredentialStore";
import {
  publicationTicket,
  publishIf,
  ticketCurrent,
  type PublicationTicket,
} from "../utils/publication";
import {
  isOpenAlexConnectionStateFresh,
  markOpenAlexConnectionStateNotified,
  readOpenAlexConnectionState,
  saveOpenAlexConnectedState,
  saveOpenAlexFailedState,
  type OpenAlexConnectionState,
} from "./openAlexConnectionState";
import {
  admitAutomaticOpenAlexRequests,
  checkOpenAlexConnection,
  isOpenAlexRequestCancelled,
  openAlexConnectionStatusFromResponse,
  setOpenAlexRequestObserver,
  type OpenAlexRequestObservation,
} from "./openalex";
import { createZoteroAbortController } from "./zoteroRuntime";

const STARTUP_DELAY_MS = 60_000;
const HEALTHY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAYS_MS = [15, 60, 360, 1440].map(
  (minutes) => minutes * 60 * 1000,
);

type HealthListener = (state: OpenAlexConnectionState | undefined) => void;

let healthTimer: ReturnType<typeof setTimeout> | undefined;
interface HealthCheck {
  /** Resolves to the check's failure, undefined on success. */
  done: Promise<unknown>;
  /** An automatic probe whose every attempt asks the admission gate. */
  gated: boolean;
  /** Behind once the credential the check runs with was replaced: then no
   * later request joins it, and its settlement changes nothing. */
  ticket: PublicationTicket;
}
let healthCheckInFlight: HealthCheck | undefined;
const listeners = new Set<HealthListener>();

function emit(state: OpenAlexConnectionState | undefined): void {
  for (const listener of listeners) listener(state);
}

function clearHealthTimer(): void {
  if (healthTimer) clearTimeout(healthTimer);
  healthTimer = undefined;
}

/** Under the tracker store switch the probe is a wake reason of the one
 * admission decision and shares its timer (design G-2); a probe it wakes is
 * due, so it does not ask the freshness of the last state again. */
const storeProbe = () => void refreshOpenAlexHealth(true, true);

function scheduleAt(timestamp: number): void {
  clearHealthTimer();
  if (trackerStoreEnabled()) {
    scheduleAutomaticHealthProbe(
      getOpenAlexApiKey() ? timestamp : undefined,
      storeProbe,
    );
    return;
  }
  if (!getOpenAlexApiKey()) return;
  healthTimer = setTimeout(
    () => {
      healthTimer = undefined;
      void refreshOpenAlexHealth();
    },
    Math.max(1_000, timestamp - Date.now()),
  );
}

export function openAlexHealthRetryDelayMs(
  kind: string,
  attemptCount: number,
  retryAfterMs?: number,
): number | undefined {
  if (
    kind === "authentication" ||
    kind === "response" ||
    kind === "unexpected"
  ) {
    return undefined;
  }
  if (kind === "rate-limit" && retryAfterMs !== undefined) {
    return Math.max(1_000, retryAfterMs);
  }
  return RETRY_DELAYS_MS[
    Math.min(Math.max(0, attemptCount - 1), RETRY_DELAYS_MS.length - 1)
  ];
}

function futureRetryAt(
  state: OpenAlexConnectionState | undefined,
): number | undefined {
  if (state?.outcome !== "failed" || !state.nextCheckAt) return undefined;
  const timestamp = Date.parse(state.nextCheckAt);
  return Number.isFinite(timestamp) && timestamp > Date.now()
    ? timestamp
    : undefined;
}

function showHealthNotification(kind: string): void {
  const id =
    kind === "authentication"
      ? "openalex-health-authentication"
      : kind === "rate-limit"
        ? "openalex-health-rate-limit"
        : "openalex-health-unavailable";
  createNotification(addon.data.config.addonName, 8000)
    .createLine({ text: getString(id), type: "warning" })
    .show();
}

function notifyOnce(state: OpenAlexConnectionState, kind: string): void {
  if (state.lastNotifiedKind === kind) return;
  showHealthNotification(kind);
  markOpenAlexConnectionStateNotified(state, kind);
}

function observeOpenAlexRequest(observation: OpenAlexRequestObservation): void {
  const apiKey = getOpenAlexApiKey();
  if (!apiKey) return;

  if (observation.response) {
    const { limit, remaining, resetAfterSeconds } =
      openAlexConnectionStatusFromResponse(observation.response);
    const state = saveOpenAlexConnectedState(apiKey, {
      limit,
      remaining,
      resetAt:
        resetAfterSeconds === undefined
          ? undefined
          : new Date(Date.now() + resetAfterSeconds * 1000).toISOString(),
    });
    emit(state);
    scheduleAt(Date.now() + HEALTHY_INTERVAL_MS);
    return;
  }

  if (!observation.error) return;
  // A missing DOI/work is a content-specific result, not an OpenAlex
  // connection failure, so it must not degrade the global service status.
  if (observation.error.kind === "not-found") return;
  const previous = readOpenAlexConnectionState(apiKey);
  const attemptCount =
    previous?.outcome === "failed" &&
    previous.errorKind === observation.error.kind
      ? previous.attemptCount + 1
      : 1;
  const retryDelay = openAlexHealthRetryDelayMs(
    observation.error.kind,
    attemptCount,
    observation.error.retryAfterMs,
  );
  const nextCheckAt =
    retryDelay === undefined
      ? undefined
      : new Date(Date.now() + retryDelay).toISOString();
  let state: OpenAlexConnectionState = saveOpenAlexFailedState(
    apiKey,
    observation.error,
    undefined,
    undefined,
    {
      attemptCount,
      nextCheckAt,
      lastNotifiedKind:
        previous?.outcome === "failed" &&
        previous.errorKind === observation.error.kind
          ? previous.lastNotifiedKind
          : undefined,
    },
  );
  emit(state);

  const shouldNotify =
    observation.error.kind === "authentication" ||
    observation.error.kind === "rate-limit" ||
    ((observation.error.kind === "network" ||
      observation.error.kind === "server") &&
      attemptCount >= 3);
  if (shouldNotify) {
    notifyOnce(state, observation.error.kind);
    state = readOpenAlexConnectionState(apiKey) || state;
    emit(state);
  }
  if (nextCheckAt) scheduleAt(Date.parse(nextCheckAt));
  else clearHealthTimer();
}

export function subscribeOpenAlexHealth(listener: HealthListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentOpenAlexHealth(): OpenAlexConnectionState | undefined {
  const apiKey = getOpenAlexApiKey();
  return apiKey ? readOpenAlexConnectionState(apiKey) : undefined;
}

/**
 * `automatic`: the probe of the health schedule. Under the tracker store
 * switch each of its attempts, retries included, passes the admission gate
 * (design G-2); one the gate refuses waits as a wake reason again. A direct
 * check (the preferences) bypasses the gate.
 */
export function refreshOpenAlexHealth(
  force = false,
  automatic = false,
): Promise<void> {
  if (healthCheckInFlight && ticketCurrent(healthCheckInFlight.ticket))
    return settleHealthCheck(healthCheckInFlight, force, automatic);
  const apiKey = getOpenAlexApiKey();
  if (!apiKey) {
    emit(undefined);
    return Promise.resolve();
  }
  const state = readOpenAlexConnectionState(apiKey);
  const retryAt = futureRetryAt(state);
  if (!force && retryAt !== undefined) {
    scheduleAt(retryAt);
    return Promise.resolve();
  }
  if (!force && state && isOpenAlexConnectionStateFresh(state)) {
    scheduleAt(
      state.outcome === "failed" && state.nextCheckAt
        ? Date.parse(state.nextCheckAt)
        : Date.parse(state.checkedAt) + HEALTHY_INTERVAL_MS,
    );
    return Promise.resolve();
  }

  let signal: AbortSignal | undefined;
  if (automatic && trackerStoreEnabled()) {
    signal = createZoteroAbortController().signal;
    admitAutomaticOpenAlexRequests(signal, () =>
      automaticRequestAllowed(currentAutomaticCheckPause(), Date.now()),
    );
  }
  const entry: HealthCheck = {
    done: checkOpenAlexConnection(apiKey, signal)
      .then(
        () => undefined,
        (error: unknown) => error ?? new Error("OpenAlex check failed"),
      )
      .finally(() =>
        publishIf(inFlight, () => {
          healthCheckInFlight = undefined;
        }),
      ),
    gated: Boolean(signal),
    ticket: openAlexCredentialTicket(apiKey),
  };
  healthCheckInFlight = entry;
  const inFlight = publicationTicket(() => healthCheckInFlight);
  return settleHealthCheck(entry, force, automatic);
}

function settleHealthCheck(
  entry: HealthCheck,
  force: boolean,
  automatic: boolean,
): Promise<void> {
  return entry.done.then((failure) => {
    if (!entry.gated || !isOpenAlexRequestCancelled(failure)) return;
    // The gate refused an attempt: the probe waits for its admission; a
    // direct check that joined it makes its own request.
    if (!automatic) return refreshOpenAlexHealth(force, false);
    publishIf(entry.ticket, () => scheduleAt(Date.now()));
    return;
  });
}

export function startOpenAlexHealthMonitoring(): void {
  setOpenAlexRequestObserver(observeOpenAlexRequest);
  const apiKey = getOpenAlexApiKey();
  if (!apiKey) return;
  const state = readOpenAlexConnectionState(apiKey);
  const retryAt = futureRetryAt(state);
  if (retryAt !== undefined) {
    scheduleAt(retryAt);
  } else if (state && isOpenAlexConnectionStateFresh(state)) {
    scheduleAt(
      state.outcome === "failed" && state.nextCheckAt
        ? Date.parse(state.nextCheckAt)
        : Date.parse(state.checkedAt) + HEALTHY_INTERVAL_MS,
    );
  } else {
    scheduleAt(Date.now() + STARTUP_DELAY_MS);
  }
}

export function restartOpenAlexHealthMonitoring(): void {
  clearHealthTimer();
  if (trackerStoreEnabled()) {
    // An automatic probe: it waits for the gate like any other wake.
    scheduleAt(Date.now());
    return;
  }
  void refreshOpenAlexHealth(true);
}

export function stopOpenAlexHealthMonitoring(): void {
  clearHealthTimer();
  if (trackerStoreEnabled())
    scheduleAutomaticHealthProbe(undefined, storeProbe);
  setOpenAlexRequestObserver(undefined);
  listeners.clear();
}
