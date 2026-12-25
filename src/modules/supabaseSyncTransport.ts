import {
  SupabaseSyncError,
  type SupabaseHttpRequest,
  type SupabaseHttpRequestOptions,
  type SupabaseHttpResponse,
  type SupabaseSyncConfig,
} from "./supabaseSyncTypes";

const DEFAULT_TIMEOUT_MS = 30_000;

export class SupabaseSyncTransport {
  private readonly projectUrl: string;
  private readonly publishableKey: string;
  private readonly timeoutMs: number;

  constructor(
    config: SupabaseSyncConfig,
    private readonly request: SupabaseHttpRequest = defaultHttpRequest,
  ) {
    this.projectUrl = normalizeProjectUrl(config.projectUrl);
    this.publishableKey = validatePublishableKey(config.publishableKey);
    this.timeoutMs = validateTimeout(config.timeoutMs);
  }

  async requestJson(
    method: string,
    path: string,
    body: unknown,
    authenticated: boolean,
    accessToken?: string,
  ): Promise<unknown> {
    if (authenticated && !accessToken) {
      throw new SupabaseSyncError(
        "authentication",
        "Sign in before accessing hosted sync.",
      );
    }
    const headers: Record<string, string> = {
      apikey: this.publishableKey,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

    let response: SupabaseHttpResponse;
    try {
      response = await this.request(method, `${this.projectUrl}${path}`, {
        body: body === undefined ? undefined : JSON.stringify(body),
        headers,
        responseType: "json",
        timeout: this.timeoutMs,
        errorDelayMax: 0,
        // Otherwise Zotero repeats a 429 or 503 with `Retry-After` for ever.
        noRetryOnThrottle: true,
      });
    } catch (error) {
      throw requestError(readRequestErrorDetails(error));
    }
    const status = readHttpStatus(response.status) ?? 200;
    if (status < 200 || status >= 300) {
      throw requestError({ ...readRequestErrorDetails(response), status });
    }
    if (response.response !== undefined && response.response !== null) {
      return response.response;
    }
    if (response.responseText) {
      try {
        return JSON.parse(response.responseText) as unknown;
      } catch {
        throw invalidResponse();
      }
    }
    throw invalidResponse();
  }
}

function normalizeProjectUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw invalidConfiguration("The Supabase project URL is invalid.");
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== "/" && parsed.pathname !== "")
  ) {
    throw invalidConfiguration("The Supabase project URL is invalid.");
  }
  return parsed.origin;
}

function validatePublishableKey(value: string): string {
  const key = value.trim();
  if (!key || key.startsWith("sb_secret_")) {
    throw invalidConfiguration("A Supabase publishable key is required.");
  }
  if (key.startsWith("sb_publishable_") && key.length >= 24) return key;
  if (readJwtRole(key) !== "anon") {
    throw invalidConfiguration(
      "Use a Supabase publishable key, never a secret or service-role key.",
    );
  }
  return key;
}

function readJwtRole(value: string): string | undefined {
  const parts = value.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(globalThis.atob(padded)) as { role?: unknown };
    return typeof payload.role === "string" ? payload.role : undefined;
  } catch {
    return undefined;
  }
}

function validateTimeout(value?: number): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 120_000) {
    throw invalidConfiguration("The hosted-sync timeout is invalid.");
  }
  return value;
}

function invalidConfiguration(message: string): SupabaseSyncError {
  return new SupabaseSyncError("configuration", message);
}

function invalidResponse(): SupabaseSyncError {
  return new SupabaseSyncError(
    "response",
    "The hosted-sync service returned an invalid response.",
  );
}

interface RequestErrorDetails {
  status?: number;
  code?: string;
  details?: string;
}

function readRequestErrorDetails(value: unknown): RequestErrorDetails {
  const root = asOptionalRecord(value);
  const nested = asOptionalRecord(readField(root, "response"));
  const xmlhttp = asOptionalRecord(readField(root, "xmlhttp"));
  // The error's own fields come first, then each form in which its body is given.
  const bodies = [root, nested].concat(
    [root, nested, xmlhttp].flatMap((source) =>
      ["response", "responseJSON", "responseText"].map((name) => {
        const body = readField(source, name);
        return parseJsonRecord(body) ?? asOptionalRecord(body);
      }),
    ),
  );
  const body = bodies.find((each) => readErrorText(each, "code"));
  return {
    status:
      readHttpStatus(readField(root, "status")) ??
      readHttpStatus(readField(nested, "status")) ??
      readHttpStatus(readField(xmlhttp, "status")),
    code: readErrorText(body, "code"),
    details: readErrorText(body, "details"),
  };
}

/** An XMLHttpRequest throws when `responseText` of a JSON answer is read; such a
 * field counts as absent. */
function readField(
  value: Record<string, unknown> | undefined,
  name: string,
): unknown {
  try {
    return value?.[name];
  } catch {
    return undefined;
  }
}

function asOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseJsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    return asOptionalRecord(JSON.parse(value) as unknown);
  } catch {
    return undefined;
  }
}

function readErrorText(
  value: Record<string, unknown> | undefined,
  name: "code" | "details",
): string | undefined {
  const text = readField(value, name);
  return typeof text === "string" && text.trim() ? text.trim() : undefined;
}

function readHttpStatus(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 599
    ? value
    : undefined;
}

function requestError({
  status,
  code,
  details,
}: RequestErrorDetails): SupabaseSyncError {
  type ErrorKind = ConstructorParameters<typeof SupabaseSyncError>[0];
  const create = (kind: ErrorKind, message: string) =>
    new SupabaseSyncError(
      kind,
      message,
      status,
      code,
      undefined,
      undefined,
      details,
    );
  if (code === "0A000")
    return create(
      "unsupported-schema",
      "This client does not support the active hosted-sync format.",
    );
  if (code === "55000")
    return create("configuration", "This hosted-sync device has been retired.");
  if (code === "40001")
    return create(
      "conflict",
      "The hosted-sync snapshot changed; reload it before retrying.",
    );
  if (code === "28000")
    return create(
      "authentication",
      "The hosted-sync session is invalid or expired.",
    );
  if (code === "42501")
    return create(
      "authorization",
      "The hosted-sync request was not authorized.",
    );
  if (code === "PGRST202" || code === "PGRST205")
    return create(
      "configuration",
      "The hosted-sync database contract is incomplete or unavailable.",
    );
  if (status === 401)
    return create(
      "authentication",
      "The hosted-sync session is invalid or expired.",
    );
  if (status === 403)
    return create(
      "authorization",
      "The hosted-sync request was not authorized.",
    );
  if (status === 409)
    return create(
      "conflict",
      "The hosted-sync snapshot changed; reload it before retrying.",
    );
  // A 429 asks to wait, so the request is repeated later like after a 503.
  if (status === 429 || (status !== undefined && status >= 500))
    return create(
      "server",
      "The hosted-sync service is temporarily unavailable.",
    );
  if (status !== undefined && status >= 400)
    return create("response", "The hosted-sync service rejected the request.");
  return create("network", "The hosted-sync request could not be completed.");
}

export async function defaultHttpRequest(
  method: string,
  url: string,
  options: SupabaseHttpRequestOptions,
): Promise<SupabaseHttpResponse> {
  const response = await Zotero.HTTP.request(method, url, {
    ...options,
    // Passwords, tokens and marks stay out of the debug output that users pass on.
    logBodyLength: 0,
  });
  return { status: response.status, response: response.response };
}
