import type { OpenAlexErrorKind } from "./openalex";
import { canonicalUtcTimestamp } from "./syncPrimitives";

export const AUTOMATIC_CHECK_RECOVERY_VERSION = 1 as const;
export const MAX_AUTOMATIC_CHECK_RECOVERY_TARGETS = 100_000;

export type AutomaticCheckRecoveryStatus = "retry-pending" | "action-required";

export interface PendingAutomaticCheckTarget {
  targetId: string;
  status: AutomaticCheckRecoveryStatus;
  failureKind: OpenAlexErrorKind;
  firstFailedAt: string;
  lastFailedAt: string;
  attemptCount: number;
  nextAttemptAt?: string;
}

export interface AutomaticCheckRecoveryStateV1 {
  version: typeof AUTOMATIC_CHECK_RECOVERY_VERSION;
  pending: Record<string, PendingAutomaticCheckTarget>;
}

export class AutomaticCheckRecoveryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomaticCheckRecoveryValidationError";
  }
}

const failureKinds = new Set<OpenAlexErrorKind>([
  "authentication",
  "rate-limit",
  "not-found",
  "network",
  "server",
  "response",
  "unexpected",
]);

const targetIdPattern = /^[1-9]\d*:[A-Z0-9]{8}$/;

function invalid(detail: string): never {
  throw new AutomaticCheckRecoveryValidationError(detail);
}

function canonicalTimestamp(value: unknown, field: string): string {
  const canonical = canonicalUtcTimestamp(value);
  if (!canonical) invalid(`${field} must be a canonical UTC timestamp.`);
  return canonical;
}

function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  const allowedKeys = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) invalid(`${field} contains an unknown field.`);
  }
  for (const key of allowed) {
    if (!(key in value)) invalid(`${field} is missing ${key}.`);
  }
}

function objectValue(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

export function automaticCheckTargetId(libraryID: number, key: string): string {
  const targetId = `${libraryID}:${key}`;
  if (!targetIdPattern.test(targetId)) {
    return invalid("Automatic-check target identifiers must be canonical.");
  }
  return targetId;
}

function canonicalTargetId(value: string): string {
  if (!targetIdPattern.test(value)) {
    return invalid("Recovery target identifiers must be canonical.");
  }
  return value;
}

export function emptyAutomaticCheckRecoveryState(): AutomaticCheckRecoveryStateV1 {
  return { version: AUTOMATIC_CHECK_RECOVERY_VERSION, pending: {} };
}

export function parseAutomaticCheckRecoveryState(
  content: string,
): AutomaticCheckRecoveryStateV1 {
  if (!content) return emptyAutomaticCheckRecoveryState();

  let decoded: unknown;
  try {
    decoded = JSON.parse(content);
  } catch {
    return invalid("Recovery state is not valid JSON.");
  }

  const root = objectValue(decoded, "Recovery state");
  exactKeys(root, ["version", "pending"], "Recovery state");
  if (root.version !== AUTOMATIC_CHECK_RECOVERY_VERSION) {
    return invalid("Recovery state uses an unsupported version.");
  }

  const pendingValue = objectValue(root.pending, "Recovery targets");
  const entries = Object.entries(pendingValue);
  if (entries.length > MAX_AUTOMATIC_CHECK_RECOVERY_TARGETS) {
    return invalid("Recovery state contains too many targets.");
  }

  const pending: Record<string, PendingAutomaticCheckTarget> = {};
  for (const [rawTargetId, rawTarget] of entries) {
    const targetId = canonicalTargetId(rawTargetId);
    const target = objectValue(rawTarget, `Recovery target ${targetId}`);
    const required = [
      "targetId",
      "status",
      "failureKind",
      "firstFailedAt",
      "lastFailedAt",
      "attemptCount",
    ];
    const allowed = [...required, "nextAttemptAt"];
    exactKeys(
      target,
      allowed.filter((key) => key in target),
      `Recovery target ${targetId}`,
    );
    for (const key of required) {
      if (!(key in target)) {
        invalid(`Recovery target ${targetId} is missing ${key}.`);
      }
    }
    if (target.targetId !== targetId) {
      invalid("Recovery target identifier does not match its key.");
    }
    if (
      target.status !== "retry-pending" &&
      target.status !== "action-required"
    ) {
      invalid("Recovery target has an invalid status.");
    }
    if (!failureKinds.has(target.failureKind as OpenAlexErrorKind)) {
      invalid("Recovery target has an invalid failure kind.");
    }
    if (
      !Number.isSafeInteger(target.attemptCount) ||
      Number(target.attemptCount) < 1
    ) {
      invalid("Recovery attempt count must be a positive integer.");
    }

    const nextAttemptAt =
      target.nextAttemptAt === undefined
        ? undefined
        : canonicalTimestamp(target.nextAttemptAt, "nextAttemptAt");
    if (target.status === "retry-pending" && !nextAttemptAt) {
      invalid("Retry-pending recovery targets require nextAttemptAt.");
    }
    if (target.status === "action-required" && nextAttemptAt) {
      invalid("Action-required recovery targets cannot schedule a retry.");
    }

    pending[targetId] = {
      targetId,
      status: target.status,
      failureKind: target.failureKind as OpenAlexErrorKind,
      firstFailedAt: canonicalTimestamp(target.firstFailedAt, "firstFailedAt"),
      lastFailedAt: canonicalTimestamp(target.lastFailedAt, "lastFailedAt"),
      attemptCount: Number(target.attemptCount),
      ...(nextAttemptAt ? { nextAttemptAt } : {}),
    };
  }

  return { version: AUTOMATIC_CHECK_RECOVERY_VERSION, pending };
}

export function serializeAutomaticCheckRecoveryState(
  state: AutomaticCheckRecoveryStateV1,
): string {
  const pending = Object.fromEntries(
    Object.entries(state.pending).sort(([first], [second]) =>
      first.localeCompare(second),
    ),
  );
  return JSON.stringify({ version: AUTOMATIC_CHECK_RECOVERY_VERSION, pending });
}

export function automaticCheckFailureStatus(
  kind: OpenAlexErrorKind,
): AutomaticCheckRecoveryStatus {
  if (kind === "network" || kind === "rate-limit" || kind === "server") {
    return "retry-pending";
  }
  return "action-required";
}

export function automaticCheckRetryDelayMs(
  kind: OpenAlexErrorKind,
  attemptCount: number,
  retryAfterMs?: number,
): number | undefined {
  if (automaticCheckFailureStatus(kind) !== "retry-pending") return undefined;
  if (kind === "rate-limit" && retryAfterMs !== undefined) {
    return Math.max(0, retryAfterMs);
  }
  const delays = [5, 15, 30, 60, 180, 360].map(
    (minutes) => minutes * 60 * 1000,
  );
  return delays[Math.min(Math.max(1, attemptCount), delays.length) - 1];
}

export function recordAutomaticCheckFailure(
  state: AutomaticCheckRecoveryStateV1,
  targetId: string,
  kind: OpenAlexErrorKind,
  now: number,
  retryAfterMs?: number,
): AutomaticCheckRecoveryStateV1 {
  canonicalTargetId(targetId);
  const status = automaticCheckFailureStatus(kind);
  const previous = state.pending[targetId];
  const attemptCount = (previous?.attemptCount || 0) + 1;
  const timestamp = new Date(now).toISOString();
  const delay = automaticCheckRetryDelayMs(kind, attemptCount, retryAfterMs);
  return {
    version: AUTOMATIC_CHECK_RECOVERY_VERSION,
    pending: {
      ...state.pending,
      [targetId]: {
        targetId,
        status,
        failureKind: kind,
        firstFailedAt: previous?.firstFailedAt || timestamp,
        lastFailedAt: timestamp,
        attemptCount,
        ...(delay === undefined
          ? {}
          : { nextAttemptAt: new Date(now + delay).toISOString() }),
      },
    },
  };
}

export function removeAutomaticCheckTarget(
  state: AutomaticCheckRecoveryStateV1,
  targetId: string,
): AutomaticCheckRecoveryStateV1 {
  canonicalTargetId(targetId);
  if (!(targetId in state.pending)) return state;
  const pending = { ...state.pending };
  delete pending[targetId];
  return { version: AUTOMATIC_CHECK_RECOVERY_VERSION, pending };
}

export function retainAutomaticCheckTargets(
  state: AutomaticCheckRecoveryStateV1,
  monitoredTargetIds: ReadonlySet<string>,
): AutomaticCheckRecoveryStateV1 {
  const pending = Object.fromEntries(
    Object.entries(state.pending).filter(([targetId]) =>
      monitoredTargetIds.has(targetId),
    ),
  );
  return { version: AUTOMATIC_CHECK_RECOVERY_VERSION, pending };
}

export function dueAutomaticCheckTargetIds(
  state: AutomaticCheckRecoveryStateV1,
  now: number,
): string[] {
  return Object.values(state.pending)
    .filter(
      (target) =>
        target.status === "retry-pending" &&
        Date.parse(target.nextAttemptAt || "") <= now,
    )
    .map((target) => target.targetId)
    .sort();
}

export function nextAutomaticCheckRetryAt(
  state: AutomaticCheckRecoveryStateV1,
): string | undefined {
  return Object.values(state.pending)
    .filter(
      (
        target,
      ): target is PendingAutomaticCheckTarget & { nextAttemptAt: string } =>
        target.status === "retry-pending" && Boolean(target.nextAttemptAt),
    )
    .map((target) => target.nextAttemptAt)
    .sort()[0];
}

export function nextAutomaticCheckWakeAt(
  normalCheckAt: number,
  state: AutomaticCheckRecoveryStateV1,
  normalPassBlocked: boolean,
): number | undefined {
  const retryAt = Date.parse(nextAutomaticCheckRetryAt(state) || "");
  const candidates = [
    ...(normalPassBlocked ? [] : [normalCheckAt]),
    ...(Number.isFinite(retryAt) ? [retryAt] : []),
  ].filter(Number.isFinite);
  if (!candidates.length) return undefined;
  return Math.min(...candidates);
}
