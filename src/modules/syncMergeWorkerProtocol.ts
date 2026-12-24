import type {
  HostedMergeInputV2,
  HostedMergeResultV2,
} from "./syncHostedMergeV2";
import type { SerializedSyncWorkerError } from "./syncWorkerErrors";
export interface SyncMergeWorkerRequest {
  id: number;
  operation: "mergeHosted";
  input: HostedMergeInputV2;
}
export type SyncMergeWorkerResponse =
  | {
      id: number;
      ok: true;
      operation: "mergeHosted";
      result: HostedMergeResultV2;
      computeMs?: number;
    }
  | { id: number; ok: false; error: SerializedSyncWorkerError };
