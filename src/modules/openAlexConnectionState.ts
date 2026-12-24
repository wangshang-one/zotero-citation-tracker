import { clearPref, getPref, setPref } from "../utils/prefs";
import { classifyOpenAlexError, type OpenAlexErrorKind } from "./openalex";
import { sha256Hex } from "./syncHash";

const CONNECTED_FRESHNESS_MS = 24 * 60 * 60 * 1000;
const AUTHENTICATION_FRESHNESS_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_FRESHNESS_MS = 60 * 60 * 1000;
const TRANSIENT_FAILURE_FRESHNESS_MS = 15 * 60 * 1000;

interface OpenAlexConnectionStateBase {
  version: 1;
  keyFingerprint: string;
  checkedAt: string;
  lastNotifiedKind?: string;
}

export interface OpenAlexConnectedState extends OpenAlexConnectionStateBase {
  outcome: "connected";
  limit?: number;
  remaining?: number;
  resetAt?: string;
}

export interface OpenAlexFailedState extends OpenAlexConnectionStateBase {
  outcome: "failed";
  errorKind: OpenAlexErrorKind;
  errorStatus?: number;
  attemptCount: number;
  nextCheckAt?: string;
}

export type OpenAlexConnectionState =
  OpenAlexConnectedState | OpenAlexFailedState;

export interface OpenAlexConnectionStateStore {
  read(): string;
  write(content: string): void;
  clear(): void;
}

const defaultConnectionStateStore: OpenAlexConnectionStateStore = {
  read: () => getPref("openAlexConnectionState") || "",
  write: (content) => setPref("openAlexConnectionState", content),
  clear: () => clearPref("openAlexConnectionState"),
};

function finiteOptionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function isOpenAlexErrorKind(value: unknown): value is OpenAlexErrorKind {
  return [
    "authentication",
    "rate-limit",
    "not-found",
    "network",
    "server",
    "response",
    "unexpected",
  ].includes(String(value));
}

export function openAlexApiKeyFingerprint(apiKey: string): string {
  return sha256Hex(apiKey.trim());
}

export function parseOpenAlexConnectionState(
  content: string,
): OpenAlexConnectionState | undefined {
  if (!content) return undefined;
  try {
    const value = JSON.parse(content) as Record<string, unknown>;
    if (
      value.version !== 1 ||
      typeof value.keyFingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.keyFingerprint) ||
      typeof value.checkedAt !== "string" ||
      !Number.isFinite(Date.parse(value.checkedAt))
    ) {
      return undefined;
    }

    if (value.outcome === "connected") {
      const resetAt =
        typeof value.resetAt === "string" &&
        Number.isFinite(Date.parse(value.resetAt))
          ? value.resetAt
          : undefined;
      const lastNotifiedKind =
        typeof value.lastNotifiedKind === "string"
          ? value.lastNotifiedKind
          : undefined;
      return {
        version: 1,
        keyFingerprint: value.keyFingerprint,
        checkedAt: value.checkedAt,
        outcome: "connected",
        limit: finiteOptionalNumber(value.limit),
        remaining: finiteOptionalNumber(value.remaining),
        ...(resetAt ? { resetAt } : {}),
        ...(lastNotifiedKind ? { lastNotifiedKind } : {}),
      };
    }
    if (value.outcome === "failed" && isOpenAlexErrorKind(value.errorKind)) {
      const nextCheckAt =
        typeof value.nextCheckAt === "string" &&
        Number.isFinite(Date.parse(value.nextCheckAt))
          ? value.nextCheckAt
          : undefined;
      const lastNotifiedKind =
        typeof value.lastNotifiedKind === "string"
          ? value.lastNotifiedKind
          : undefined;
      return {
        version: 1,
        keyFingerprint: value.keyFingerprint,
        checkedAt: value.checkedAt,
        outcome: "failed",
        errorKind: value.errorKind,
        errorStatus: finiteOptionalNumber(value.errorStatus),
        attemptCount:
          typeof value.attemptCount === "number" && value.attemptCount > 0
            ? Math.floor(value.attemptCount)
            : 1,
        ...(nextCheckAt ? { nextCheckAt } : {}),
        ...(lastNotifiedKind ? { lastNotifiedKind } : {}),
      };
    }
  } catch {
    // Invalid local status is safely replaced by the next automatic check.
  }
  return undefined;
}

export function readOpenAlexConnectionState(
  apiKey: string,
  store: OpenAlexConnectionStateStore = defaultConnectionStateStore,
): OpenAlexConnectionState | undefined {
  const state = parseOpenAlexConnectionState(store.read());
  return state?.keyFingerprint === openAlexApiKeyFingerprint(apiKey)
    ? state
    : undefined;
}

export function saveOpenAlexConnectedState(
  apiKey: string,
  result: { limit?: number; remaining?: number; resetAt?: string },
  checkedAt = new Date().toISOString(),
  store: OpenAlexConnectionStateStore = defaultConnectionStateStore,
): OpenAlexConnectedState {
  const state: OpenAlexConnectedState = {
    version: 1,
    keyFingerprint: openAlexApiKeyFingerprint(apiKey),
    checkedAt,
    outcome: "connected",
    limit: result.limit,
    remaining: result.remaining,
    ...(result.resetAt ? { resetAt: result.resetAt } : {}),
  };
  store.write(JSON.stringify(state));
  return state;
}

export function saveOpenAlexFailedState(
  apiKey: string,
  error: unknown,
  checkedAt = new Date().toISOString(),
  store: OpenAlexConnectionStateStore = defaultConnectionStateStore,
  scheduling?: {
    attemptCount?: number;
    nextCheckAt?: string;
    lastNotifiedKind?: string;
  },
): OpenAlexFailedState {
  const classified = classifyOpenAlexError(error);
  const state: OpenAlexFailedState = {
    version: 1,
    keyFingerprint: openAlexApiKeyFingerprint(apiKey),
    checkedAt,
    outcome: "failed",
    errorKind: classified.kind,
    errorStatus: classified.status,
    attemptCount: scheduling?.attemptCount || 1,
    ...(scheduling?.nextCheckAt ? { nextCheckAt: scheduling.nextCheckAt } : {}),
    ...(scheduling?.lastNotifiedKind
      ? { lastNotifiedKind: scheduling.lastNotifiedKind }
      : {}),
  };
  store.write(JSON.stringify(state));
  return state;
}

export function markOpenAlexConnectionStateNotified(
  state: OpenAlexConnectionState,
  kind: string,
  store: OpenAlexConnectionStateStore = defaultConnectionStateStore,
): OpenAlexConnectionState {
  const next = { ...state, lastNotifiedKind: kind };
  store.write(JSON.stringify(next));
  return next;
}

export function clearOpenAlexConnectionState(
  store: OpenAlexConnectionStateStore = defaultConnectionStateStore,
): void {
  store.clear();
}

export function isOpenAlexConnectionStateFresh(
  state: OpenAlexConnectionState,
  now = Date.now(),
): boolean {
  const checkedAt = Date.parse(state.checkedAt);
  if (!Number.isFinite(checkedAt) || checkedAt > now) return false;
  const freshness =
    state.outcome === "connected"
      ? CONNECTED_FRESHNESS_MS
      : state.errorKind === "authentication"
        ? AUTHENTICATION_FRESHNESS_MS
        : state.errorKind === "rate-limit"
          ? RATE_LIMIT_FRESHNESS_MS
          : TRANSIENT_FAILURE_FRESHNESS_MS;
  return now - checkedAt <= freshness;
}
