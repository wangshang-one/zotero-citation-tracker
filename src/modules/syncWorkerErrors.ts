import { SyncBundleV2ValidationError } from "./syncBundleV2";
import { SyncImportV2ClockSkewError } from "./syncClockValidationV2";
import { SyncDocumentV2ValidationError } from "./syncDocumentV2";
import { SyncHostedBundleV2Error } from "./syncHostedBundleV2";
import { SyncDocumentV2ConflictError } from "./syncMergeV2";

export interface SerializedSyncWorkerError {
  name: string;
  message: string;
  path?: string;
  kind?: string;
  timestamp?: string;
}

export function serializeSyncWorkerError(
  error: unknown,
): SerializedSyncWorkerError {
  if (!(error instanceof Error))
    return { name: "Error", message: String(error) };
  return {
    name: error.name,
    message: error.message,
    ...(error instanceof SyncDocumentV2ConflictError
      ? { path: error.path, kind: error.kind }
      : {}),
    ...(error instanceof SyncImportV2ClockSkewError
      ? { path: error.path, timestamp: error.timestamp }
      : {}),
  };
}

// Preserve classifications used by recovery and localized error presentation.
export function restoreSyncWorkerError(
  value: SerializedSyncWorkerError,
): Error {
  const error = new Error(value.message);
  error.name = value.name;
  const constructors = [
    SyncBundleV2ValidationError,
    SyncImportV2ClockSkewError,
    SyncDocumentV2ValidationError,
    SyncHostedBundleV2Error,
    SyncDocumentV2ConflictError,
  ];
  const constructor = constructors.find(
    (candidate) => candidate.name === value.name,
  );
  if (constructor) Object.setPrototypeOf(error, constructor.prototype);
  for (const key of ["path", "kind", "timestamp"] as const) {
    if (typeof value[key] === "string")
      Object.assign(error, { [key]: value[key] });
  }
  return error;
}
