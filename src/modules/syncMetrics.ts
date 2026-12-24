export const SYNC_SIZE_WARNING_RATIO = 0.7;
export const SYNC_SIZE_CRITICAL_RATIO = 0.9;

export type SyncSizePressure = "normal" | "warning" | "critical" | "blocked";

export interface SyncSizeMeasurement {
  bytes: number;
  maxBytes: number;
  ratio: number;
  pressure: SyncSizePressure;
}

export interface SyncLargestPaperMeasurement {
  path: string;
  bytes: number;
  works: number;
}

export interface SyncDocumentMetrics {
  document: SyncSizeMeasurement;
  targets: number;
  papers: number;
  works: number;
  largestPapers: SyncLargestPaperMeasurement[];
}

export interface SyncDeviceSnapshotMetrics extends SyncDocumentMetrics {
  envelope: SyncSizeMeasurement;
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function classifySyncSize(
  bytes: number,
  maxBytes: number,
): SyncSizeMeasurement {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new RangeError("Sync payload bytes must be a non-negative integer.");
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("Sync payload maximum must be a positive integer.");
  }
  const ratio = bytes / maxBytes;
  const pressure: SyncSizePressure =
    bytes > maxBytes
      ? "blocked"
      : ratio >= SYNC_SIZE_CRITICAL_RATIO
        ? "critical"
        : ratio >= SYNC_SIZE_WARNING_RATIO
          ? "warning"
          : "normal";
  return { bytes, maxBytes, ratio, pressure };
}
