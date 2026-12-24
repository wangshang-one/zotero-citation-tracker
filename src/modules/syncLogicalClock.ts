export const SYNC_LOGICAL_CLOCK_VERSION = 1 as const;

export interface SyncLogicalClockStateV1 {
  version: typeof SYNC_LOGICAL_CLOCK_VERSION;
  observedSequence: number;
}

export interface PreparedSyncLogicalSequence {
  sequence: number;
  content: string;
}

export class SyncLogicalClockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncLogicalClockError";
  }
}

const EMPTY_CLOCK: SyncLogicalClockStateV1 = {
  version: SYNC_LOGICAL_CLOCK_VERSION,
  observedSequence: 0,
};

function validateSequence(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new SyncLogicalClockError(
      "The stored logical clock sequence is invalid.",
    );
  }
  return value as number;
}

export function parseSyncLogicalClock(
  content: string,
): SyncLogicalClockStateV1 {
  if (!content) return { ...EMPTY_CLOCK };
  let value: unknown;
  try {
    value = JSON.parse(content) as unknown;
  } catch {
    throw new SyncLogicalClockError("The stored logical clock is invalid.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SyncLogicalClockError("The stored logical clock is invalid.");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 2 ||
    record.version !== SYNC_LOGICAL_CLOCK_VERSION ||
    !("observedSequence" in record)
  ) {
    throw new SyncLogicalClockError(
      "The stored logical clock version is unsupported.",
    );
  }
  return {
    version: SYNC_LOGICAL_CLOCK_VERSION,
    observedSequence: validateSequence(record.observedSequence),
  };
}

export function serializeObservedSyncLogicalClock(
  sequence: number,
  currentContent: string,
): string {
  const observedSequence = validateSequence(sequence);
  const current = currentContent
    ? parseSyncLogicalClock(currentContent)
    : { ...EMPTY_CLOCK };
  return JSON.stringify({
    version: SYNC_LOGICAL_CLOCK_VERSION,
    observedSequence: Math.max(current.observedSequence, observedSequence),
  });
}

/**
 * Calculate the next sequence and its persisted clock representation without
 * changing storage. The caller can commit `content` in the same transaction as
 * the canonical document that receives `sequence`.
 */
export function prepareNextSyncLogicalSequence(
  currentContent: string,
  documentMaximum = 0,
): PreparedSyncLogicalSequence {
  const maximum = Math.max(
    validateSequence(documentMaximum),
    parseSyncLogicalClock(currentContent).observedSequence,
  );
  if (maximum === Number.MAX_SAFE_INTEGER) {
    throw new SyncLogicalClockError(
      "The logical clock cannot be advanced safely.",
    );
  }
  const sequence = maximum + 1;
  return {
    sequence,
    content: serializeObservedSyncLogicalClock(sequence, currentContent),
  };
}
