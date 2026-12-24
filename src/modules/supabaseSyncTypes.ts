import type {
  CitationTrackerDeviceSnapshotV2,
  SyncDeviceSnapshotV2Encoding,
} from "./syncDeviceSnapshotV2";
import type { SyncCitationChunkV2 } from "./syncDocumentV2";

export interface SupabaseSyncConfig {
  projectUrl: string;
  publishableKey: string;
  timeoutMs?: number;
}

export interface SupabaseSyncSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
}

export interface SupabaseSyncDevice {
  userId: string;
  deviceId: string;
  displayName: string;
  platform: string;
  appVersion: string;
  lastSeenAt: string;
  createdAt: string;
  retiredAt: string | null;
  retiredByDeviceId: string | null;
}

export interface SupabaseSyncMaintenanceResult {
  retiredSnapshotsDeleted: number;
  retiredSnapshotsRetained: number;
  citationChunksDeleted: number;
}

export interface SupabaseSyncStorageSummary {
  retainedDeviceSnapshots: number;
  activeDeviceSnapshots: number;
  retiredDeviceSnapshots: number;
  eligibleRetiredSnapshots: number;
  eligibleRetiredSnapshotPayloadBytes: number;
  snapshotPayloadBytes: number;
  citationChunks: number;
  citationChunkPayloadBytes: number;
  totalPayloadBytes: number;
}

export interface SupabaseSyncContractStatus {
  contractVersion: 2;
  schemaVersion: 2;
  schemaReady: boolean;
  rlsReady: boolean;
  guardedWritesReady: boolean;
  realtimeReady: boolean;
  deviceManagementReady: boolean;
  storageMaintenanceReady: boolean;
  storageSummaryReady: boolean;
  ready: boolean;
}

export interface SupabaseSyncAccountV2 {
  userId: string;
  documentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseSyncCitationChunkV2 {
  userId: string;
  documentId: string;
  chunkHash: string;
  paperPath: string;
  workCount: number;
  payloadText: string;
  payload: SyncCitationChunkV2;
  uploadedByDeviceId: string;
  createdAt: string;
}

export interface SupabaseSyncSnapshotV2 {
  userId: string;
  deviceId: string;
  documentId: string;
  generation: number;
  revision: number;
  schemaVersion: 2;
  appVersion: string;
  payloadText: string;
  payload: CitationTrackerDeviceSnapshotV2;
  payloadEncoding: SyncDeviceSnapshotV2Encoding;
  payloadHash: string;
  writtenAt: string;
  updatedAt: string;
}

export interface SupabaseHttpResponse {
  status?: number;
  response?: unknown;
  responseText?: string;
}

export interface SupabaseHttpRequestOptions {
  body?: string;
  headers: Record<string, string>;
  responseType: "json";
  timeout: number;
  errorDelayMax: number;
  noRetryOnThrottle: boolean;
}

export type SupabaseHttpRequest = (
  method: string,
  url: string,
  options: SupabaseHttpRequestOptions,
) => Promise<SupabaseHttpResponse>;

export type SupabaseSyncErrorKind =
  | "configuration"
  | "unsupported-schema"
  | "authentication"
  | "authorization"
  | "conflict"
  | "network"
  | "server"
  | "response";

export type SupabaseSyncOperation =
  | "connect"
  | "list-devices"
  | "register-device"
  | "get-account"
  | "list-snapshots"
  | "list-citation-chunks"
  | "put-citation-chunk"
  | "put-snapshot-response"
  | "confirm-snapshot-write";

export class SupabaseSyncError extends Error {
  constructor(
    public readonly kind: SupabaseSyncErrorKind,
    message: string,
    public readonly status?: number,
    public readonly databaseCode?: string,
    public readonly operation?: SupabaseSyncOperation,
    public readonly cause?: unknown,
    /** `details` of PostgREST's error, such as the paper of a seed conflict. */
    public readonly details?: string,
  ) {
    super(operation ? `${message} [operation: ${operation}]` : message);
    this.name = "SupabaseSyncError";
  }
}

export function withSupabaseSyncOperation(
  error: unknown,
  operation: SupabaseSyncOperation,
): unknown {
  if (!(error instanceof SupabaseSyncError) || error.operation) return error;
  return new SupabaseSyncError(
    error.kind,
    error.message,
    error.status,
    error.databaseCode,
    operation,
    error,
    error.details,
  );
}

export interface SupabaseSyncClientOptions {
  request?: SupabaseHttpRequest;
  now?: () => number;
}
