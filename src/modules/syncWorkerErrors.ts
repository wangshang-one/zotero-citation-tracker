import { SyncBundleV2ValidationError } from "./syncBundleV2";
import { SyncDocumentV2ValidationError } from "./syncDocumentV2";

export interface SerializedSyncWorkerError {
  name: string;
  message: string;
}

export function serializeSyncWorkerError(
  error: unknown,
): SerializedSyncWorkerError {
  if (!(error instanceof Error))
    return { name: "Error", message: String(error) };
  return {
    name: error.name,
    message: error.message,
  };
}

// Preserve classifications used by local state validation.
export function restoreSyncWorkerError(
  value: SerializedSyncWorkerError,
): Error {
  const error = new Error(value.message);
  error.name = value.name;
  const constructors = [
    SyncBundleV2ValidationError,
    SyncDocumentV2ValidationError,
  ];
  const constructor = constructors.find(
    (candidate) => candidate.name === value.name,
  );
  if (constructor) Object.setPrototypeOf(error, constructor.prototype);
  return error;
}
