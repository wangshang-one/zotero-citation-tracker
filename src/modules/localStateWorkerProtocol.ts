import type {
  ImportBatch,
  LeftOut,
  LegacyState,
  NotInZotero,
  StoredState,
  ImportRefusal,
} from "./trackerStore/legacyImportContract";
import type { RecordBatch } from "./trackerStore/contract";
import type { StorageStateMetrics } from "./storageStateMetrics";
import type { SerializedSyncWorkerError } from "./syncWorkerErrors";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "./localStateFiles";
import type { LocalStatePayloadSummary } from "./localStatePayloadValidation";

export const LOCAL_STATE_WORKER_URL =
  "chrome://citationtracker/content/scripts/local-state-worker.js";

export const LOCAL_STATE_WORKER_TIMEOUT_MS = 60_000;

export { LOCAL_STATE_COMPONENT_KEYS };

export interface LocalStateWorkerPreparedComponent {
  bytes: ArrayBuffer;
  sha256: string;
}

export type LocalStateWorkerPreparedComponents = Record<
  LocalStateComponentKey,
  LocalStateWorkerPreparedComponent
>;

export type LocalStateWorkerRequest =
  | { id: number; operation: "measureStorage"; payload: LocalStatePayload }
  | {
      id: number;
      operation: "upgradeCitations";
      payload: LocalStatePayload;
      libraries: Record<string, number>;
    }
  | { id: number; operation: "ping" }
  | { id: number; operation: "prepare"; payload: LocalStatePayload }
  | {
      id: number;
      operation: "verifyComponent";
      key: LocalStateComponentKey;
      bytes: ArrayBuffer;
      expectedSha256: string;
    }
  | { id: number; operation: "beginLoad" }
  | {
      id: number;
      operation: "loadComponent";
      key: LocalStateComponentKey;
      bytes: ArrayBuffer;
      expectedSha256: string;
    }
  | { id: number; operation: "finishLoad" }
  | { id: number; operation: "abortLoad" }
  | {
      id: number;
      session: number;
      operation: "legacyBegin";
      source: Pick<LegacyState, "generationId" | "revision">;
    }
  | {
      id: number;
      session: number;
      operation: "legacyText";
      key: LocalStateComponentKey;
      text: string;
    }
  | {
      id: number;
      session: number;
      operation: "legacyLibraries";
      libraries: Record<string, string>;
    }
  | {
      id: number;
      session: number;
      operation: "legacyBackup";
      /** As in `LegacyState.settingBackups`; a long text comes in parts. */
      path: string;
      text: string;
    }
  | {
      id: number;
      session: number;
      operation: "legacyNotInZotero";
      keys: Partial<NotInZotero>;
    }
  | {
      id: number;
      session: number;
      operation: "legacyLeftOut";
      entries: LeftOut[];
    }
  | {
      id: number;
      session: number;
      operation: "legacyNext" | "legacyCompare" | "legacyEnd";
    }
  | { id: number; session: number; operation: "legacyRows"; rows: RecordBatch }
  | {
      id: number;
      session: number;
      operation: "legacyCards";
      index: number;
      card: StoredState["cards"][number];
    }
  | {
      id: number;
      session: number;
      operation: "legacyCounts";
      counts: StoredState["unreadCounts"];
    };

export type LocalStateWorkerRequestWithoutId =
  LocalStateWorkerRequest extends infer Request
    ? Request extends { id: number }
      ? Omit<Request, "id">
      : never
    : never;

export type LocalStateWorkerSuccess =
  | {
      id: number;
      ok: true;
      operation: "measureStorage";
      metrics: StorageStateMetrics;
    }
  | {
      id: number;
      ok: true;
      operation: "upgradeCitations";
      payload: LocalStatePayload;
    }
  | { id: number; ok: true; operation: "ping" }
  | {
      id: number;
      ok: true;
      operation: "prepare";
      components: LocalStateWorkerPreparedComponents;
      summary: LocalStatePayloadSummary;
    }
  | {
      id: number;
      ok: true;
      operation: "verifyComponent" | "loadComponent";
      key: LocalStateComponentKey;
    }
  | { id: number; ok: true; operation: "beginLoad" | "abortLoad" }
  | {
      id: number;
      ok: true;
      operation:
        | "legacyBegin"
        | "legacyText"
        | "legacyLibraries"
        | "legacyBackup"
        | "legacyNotInZotero"
        | "legacyLeftOut"
        | "legacyRows"
        | "legacyCards"
        | "legacyCounts"
        | "legacyEnd";
    }
  | { id: number; ok: true; operation: "legacyNext"; batch?: ImportBatch }
  | { id: number; ok: true; operation: "legacyCompare"; differences: string[] }
  | {
      id: number;
      ok: true;
      operation: "finishLoad";
      payload: LocalStatePayload;
      summary: LocalStatePayloadSummary;
    };

export interface LocalStateWorkerFailure {
  id: number;
  ok: false;
  error: SerializedSyncWorkerError & { legacyReason?: ImportRefusal };
}

export type LocalStateWorkerResponse =
  LocalStateWorkerSuccess | LocalStateWorkerFailure;
