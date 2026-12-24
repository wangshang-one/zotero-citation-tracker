import { SyncApplyError, SyncApplyLocalStateChangedError } from "./syncApply";
import { SyncDocumentV2ValidationError } from "./syncDocumentV2";
import { SyncImportV2ClockSkewError } from "./syncImportV2";
import { SyncOperationBusyError } from "./syncOperation";
import { SyncDocumentV2ConflictError } from "./syncMergeV2";
import { SupabaseSyncError } from "./supabaseSyncClient";
import {
  SupabaseHostedSyncV2InvariantError,
  SupabaseSyncLocalStateChangedError,
} from "./supabaseSyncTransactionV2";
import { canonicalUtcTimestamp } from "./syncPrimitives";

export const SYNC_RECOVERY_VERSION = 2 as const;
export const UNKNOWN_FAILURE_ACTION_THRESHOLD = 5;

export type SyncFailureKind =
  | "configuration"
  | "invalid-document"
  | "unsupported-schema"
  | "future-clock"
  | "hosted-data-invalid"
  | "hosted-request-rejected"
  | "hosted-write-unverified"
  | "hosted-response-verification"
  | "verification-failed"
  | "authentication"
  | "authorization"
  | "network"
  | "server"
  | "conflict"
  | "unknown";

export type SyncRecoveryStatus = "retry-pending" | "action-required";

export interface SyncRecoveryStateV2 {
  version: typeof SYNC_RECOVERY_VERSION;
  status: SyncRecoveryStatus;
  failureKind: SyncFailureKind;
  firstFailedAt: string;
  lastFailedAt: string;
  attemptCount: number;
  nextAttemptAt?: string;
}

export class SyncRecoveryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncRecoveryValidationError";
  }
}

const failureKinds = new Set<SyncFailureKind>([
  "configuration",
  "invalid-document",
  "unsupported-schema",
  "future-clock",
  "hosted-data-invalid",
  "hosted-request-rejected",
  "hosted-write-unverified",
  "hosted-response-verification",
  "verification-failed",
  "authentication",
  "authorization",
  "network",
  "server",
  "conflict",
  "unknown",
]);

const actionableKinds = new Set<SyncFailureKind>([
  "configuration",
  "invalid-document",
  "unsupported-schema",
  "future-clock",
  "hosted-data-invalid",
  "hosted-request-rejected",
  "hosted-write-unverified",
  "hosted-response-verification",
  "verification-failed",
  "authentication",
  "authorization",
]);

function invalid(detail: string): never {
  throw new SyncRecoveryValidationError(detail);
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid("Sync recovery state must be an object.");
  }
  return value as Record<string, unknown>;
}

function canonicalTimestamp(value: unknown, field: string): string {
  const canonical = canonicalUtcTimestamp(value);
  if (!canonical) invalid(`${field} must be a canonical UTC timestamp.`);
  return canonical;
}

export function parseSyncRecoveryState(
  content: string,
): SyncRecoveryStateV2 | undefined {
  if (!content) return undefined;

  let decoded: unknown;
  try {
    decoded = JSON.parse(content);
  } catch {
    return invalid("Sync recovery state is not valid JSON.");
  }

  const root = objectValue(decoded);
  const required = [
    "version",
    "status",
    "failureKind",
    "firstFailedAt",
    "lastFailedAt",
    "attemptCount",
  ];
  const allowed = new Set([...required, "nextAttemptAt"]);
  for (const key of Object.keys(root)) {
    if (!allowed.has(key)) invalid("Sync recovery state has an unknown field.");
  }
  for (const key of required) {
    if (!(key in root)) invalid(`Sync recovery state is missing ${key}.`);
  }
  if (root.version !== SYNC_RECOVERY_VERSION) {
    invalid("Sync recovery state uses an unsupported version.");
  }
  if (root.status !== "retry-pending" && root.status !== "action-required") {
    invalid("Sync recovery state has an invalid status.");
  }
  if (!failureKinds.has(root.failureKind as SyncFailureKind)) {
    invalid("Sync recovery state has an invalid failure kind.");
  }
  if (
    !Number.isSafeInteger(root.attemptCount) ||
    Number(root.attemptCount) < 1
  ) {
    invalid("Sync recovery attempt count must be a positive integer.");
  }

  const nextAttemptAt =
    root.nextAttemptAt === undefined
      ? undefined
      : canonicalTimestamp(root.nextAttemptAt, "nextAttemptAt");
  if (root.status === "retry-pending" && !nextAttemptAt) {
    invalid("Retry-pending sync recovery requires nextAttemptAt.");
  }
  if (root.status === "action-required" && nextAttemptAt) {
    invalid("Action-required sync recovery cannot schedule a retry.");
  }

  return {
    version: SYNC_RECOVERY_VERSION,
    status: root.status,
    failureKind: root.failureKind as SyncFailureKind,
    firstFailedAt: canonicalTimestamp(root.firstFailedAt, "firstFailedAt"),
    lastFailedAt: canonicalTimestamp(root.lastFailedAt, "lastFailedAt"),
    attemptCount: Number(root.attemptCount),
    ...(nextAttemptAt ? { nextAttemptAt } : {}),
  };
}

export function serializeSyncRecoveryState(
  state: SyncRecoveryStateV2 | undefined,
): string {
  return state ? JSON.stringify(state) : "";
}

export function classifySyncFailure(error: unknown): SyncFailureKind {
  if (error instanceof SupabaseSyncError) {
    switch (error.kind) {
      case "configuration":
      case "unsupported-schema":
      case "authentication":
      case "authorization":
      case "network":
      case "server":
      case "conflict":
        return error.kind;
      case "response":
        if (error.status !== undefined) return "hosted-request-rejected";
        if (
          error.operation === "put-citation-chunk" ||
          error.operation === "put-snapshot-response" ||
          error.operation === "confirm-snapshot-write"
        ) {
          return "hosted-write-unverified";
        }
        if (
          error.operation === "list-devices" ||
          error.operation === "register-device" ||
          error.operation === "get-account" ||
          error.operation === "list-snapshots" ||
          error.operation === "list-citation-chunks"
        ) {
          return "hosted-data-invalid";
        }
        return "hosted-response-verification";
      default:
        return "unknown";
    }
  }
  if (error instanceof SupabaseHostedSyncV2InvariantError) {
    return error.failureKind;
  }
  if (
    error instanceof SupabaseSyncLocalStateChangedError ||
    error instanceof SyncApplyLocalStateChangedError
  ) {
    return "conflict";
  }
  if (error instanceof SyncImportV2ClockSkewError) return "future-clock";
  if (error instanceof SyncDocumentV2ValidationError) {
    return /schemaVersion.*unsupported schema version/i.test(error.message)
      ? "unsupported-schema"
      : "invalid-document";
  }
  if (error instanceof SyncDocumentV2ConflictError) return "invalid-document";
  if (error instanceof SyncApplyError) return "verification-failed";
  if (error instanceof SyncOperationBusyError) return "unknown";
  return "unknown";
}

export function syncFailureStatus(
  kind: SyncFailureKind,
  attemptCount = 1,
): SyncRecoveryStatus {
  if (
    actionableKinds.has(kind) ||
    (kind === "unknown" && attemptCount >= UNKNOWN_FAILURE_ACTION_THRESHOLD)
  ) {
    return "action-required";
  }
  return "retry-pending";
}

export function syncRetryBaseDelayMs(
  attemptCount: number,
  configuredIntervalMinutes: number,
): number {
  const minute = 60 * 1000;
  const delays = [1, 5, 15, 30, 60].map((value) => value * minute);
  if (attemptCount <= delays.length) {
    return delays[Math.max(1, attemptCount) - 1];
  }
  return Math.max(60, configuredIntervalMinutes) * minute;
}

function stableHash(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

export function syncRetryDelayMs(
  kind: SyncFailureKind,
  attemptCount: number,
  configuredIntervalMinutes: number,
  deviceId: string,
): number {
  const base = syncRetryBaseDelayMs(attemptCount, configuredIntervalMinutes);
  const jitterRatio =
    (stableHash(`${deviceId}:${kind}:${attemptCount}`) % 1001) / 10_000;
  return base + Math.floor(base * jitterRatio);
}

export function recordSyncFailure(
  previous: SyncRecoveryStateV2 | undefined,
  kind: SyncFailureKind,
  now: number,
  configuredIntervalMinutes: number,
  deviceId: string,
): SyncRecoveryStateV2 {
  const sameFailure = previous?.failureKind === kind;
  const attemptCount = sameFailure ? previous.attemptCount + 1 : 1;
  const status = syncFailureStatus(kind, attemptCount);
  const timestamp = new Date(now).toISOString();
  return {
    version: SYNC_RECOVERY_VERSION,
    status,
    failureKind: kind,
    firstFailedAt: sameFailure ? previous.firstFailedAt : timestamp,
    lastFailedAt: timestamp,
    attemptCount,
    ...(status === "retry-pending"
      ? {
          nextAttemptAt: new Date(
            now +
              syncRetryDelayMs(
                kind,
                attemptCount,
                configuredIntervalMinutes,
                deviceId,
              ),
          ).toISOString(),
        }
      : {}),
  };
}

export function nextAutomaticSyncWakeAt(
  normalSyncAt: number,
  recovery: SyncRecoveryStateV2 | undefined,
  recoveryBlocksNormalSync: boolean,
): number | undefined {
  if (!recovery) return normalSyncAt;
  if (recovery.status === "action-required") {
    return recoveryBlocksNormalSync ? undefined : normalSyncAt;
  }
  const retryAt = Date.parse(recovery.nextAttemptAt || "");
  if (!Number.isFinite(retryAt)) return undefined;
  return recoveryBlocksNormalSync ? retryAt : Math.min(normalSyncAt, retryAt);
}
