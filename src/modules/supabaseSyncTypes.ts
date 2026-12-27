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
  | "authentication"
  | "authorization"
  | "conflict"
  | "network"
  | "server"
  | "response";

export class SupabaseSyncError extends Error {
  constructor(
    public readonly kind: SupabaseSyncErrorKind,
    message: string,
    public readonly status?: number,
    public readonly databaseCode?: string,
    public readonly cause?: unknown,
    /** `details` of PostgREST's error, such as the paper of a seed conflict. */
    public readonly details?: string,
  ) {
    super(message);
    this.name = "SupabaseSyncError";
  }
}

export interface SupabaseSyncClientOptions {
  request?: SupabaseHttpRequest;
  now?: () => number;
}
