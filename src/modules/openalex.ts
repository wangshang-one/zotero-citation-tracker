import { normalizeOpenAlexWorkIds } from "./openAlexWorkIds";
export { normalizeOpenAlexWorkIds } from "./openAlexWorkIds";
import { getString } from "../utils/locale";
import type { FluentMessageId } from "../../typings/i10n";
import {
  publishIf,
  ticketCurrent,
  type PublicationTicket,
} from "../utils/publication";
import {
  getOpenAlexApiKey,
  openAlexCredentialTicket,
} from "./openAlexCredentialStore";
import { sha256Hex } from "./syncHash";
import { OpenAlexAdmission } from "./openAlexAdmission";
import {
  citationListCame,
  openAlexAnswered,
  storeAutomaticCheckPause,
} from "./automaticCheckPause";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import {
  relationshipQueryUrl,
  type RelationshipQuery,
} from "./relationshipData";

interface OpenAlexLocation {
  landing_page_url: string | null;
  pdf_url: string | null;
  source: {
    /** Requested and kept only with the tracker store switch on. */
    id?: string | null;
    display_name: string;
  } | null;
}

interface OpenAlexWork {
  id: string;
  title?: string;
  cited_by_count: number;
}

export type OpenAlexErrorKind =
  | "authentication"
  | "rate-limit"
  | "not-found"
  | "network"
  | "server"
  | "response"
  | "unexpected";

export class OpenAlexRequestError extends Error {
  constructor(
    public readonly kind: OpenAlexErrorKind,
    public readonly status?: number,
    public readonly retryAfterMs?: number,
  ) {
    super(
      `OpenAlex request failed (${kind})${status === undefined ? "" : ` with HTTP ${status}`}.`,
    );
    this.name = "OpenAlexRequestError";
  }

  // Private, so that no log or copy of the error holds the credential.
  #credential?: PublicationTicket;

  /** Whether the credential the failed request was made with was replaced
   * meanwhile: a check of several requests can go on under a new one. */
  get credentialReplaced(): boolean {
    return this.#credential !== undefined && !ticketCurrent(this.#credential);
  }

  madeWith(apiKey: string): this {
    this.#credential = openAlexCredentialTicket(apiKey);
    return this;
  }
}

export function parseOpenAlexRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const retryAt = Date.parse(value);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - now) : undefined;
}

export class OpenAlexRequestCancelledError extends Error {
  constructor() {
    super("OpenAlex request cancelled.");
    this.name = "OpenAlexRequestCancelledError";
  }
}

export function isOpenAlexRequestCancelled(error: unknown): boolean {
  return error instanceof OpenAlexRequestCancelledError;
}

function numericStatus(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** An XMLHttpRequest throws when `responseText` of a JSON request is read, also
 * when there was no answer; the text then counts as absent. */
function responseTextOf(xmlhttp?: { responseText?: unknown }): unknown {
  try {
    return xmlhttp?.responseText;
  } catch {
    return undefined;
  }
}

export function classifyOpenAlexError(error: unknown): OpenAlexRequestError {
  if (error instanceof OpenAlexRequestError) return error;

  const candidate = error as {
    status?: unknown;
    responseText?: unknown;
    xmlhttp?: {
      status?: unknown;
      response?: unknown;
      responseText?: unknown;
      getResponseHeader?: (name: string) => string | null;
    };
    response?: { status?: unknown };
    message?: unknown;
  };
  const status =
    numericStatus(candidate?.status) ??
    numericStatus(candidate?.xmlhttp?.status) ??
    numericStatus(candidate?.response?.status);
  const retryAfterMs = parseOpenAlexRetryAfter(
    candidate?.xmlhttp?.getResponseHeader?.("Retry-After"),
  );

  if (status === 401 || status === 403) {
    return new OpenAlexRequestError("authentication", status);
  }
  if (status === 429) {
    return new OpenAlexRequestError("rate-limit", status, retryAfterMs);
  }
  if (status === 404) {
    return new OpenAlexRequestError("not-found", status);
  }
  if (status !== undefined && status >= 500 && status <= 599) {
    return new OpenAlexRequestError("server", status);
  }

  const message =
    typeof candidate?.message === "string" ? candidate.message : "";
  const responseText = [
    candidate?.responseText,
    responseTextOf(candidate?.xmlhttp),
    candidate?.xmlhttp?.response,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  const safeDiagnosticText = `${message} ${responseText}`;

  if (
    /api_key_required|invalid_api_key|authentication_error|missing[^\n]{0,30}api[ _-]?key|api[ _-]?key[^\n]{0,30}(?:required|invalid|not valid)/i.test(
      safeDiagnosticText,
    )
  ) {
    return new OpenAlexRequestError("authentication", status);
  }

  // With a status there was an answer, and Zotero's message then names the
  // address, in which a DOI can hold any of these words.
  if (
    status === 0 ||
    (status === undefined &&
      /offline|timed?\s*out|network|connection|dns|ns_error/i.test(message))
  ) {
    return new OpenAlexRequestError("network", status);
  }

  if (
    /OpenAlex returned an unexpected|OpenAlex returned a repeated cursor/i.test(
      message,
    )
  ) {
    return new OpenAlexRequestError("response", status);
  }

  return new OpenAlexRequestError("unexpected", status);
}

export function shouldRetryOpenAlexError(error: unknown): boolean {
  const kind = classifyOpenAlexError(error).kind;
  // Long-lived rate limits are handled by the process-wide health scheduler.
  // Waiting for Retry-After inside a foreground citation request would make
  // Zotero appear hung and would duplicate the scheduler's retry policy.
  return kind === "server";
}

export function openAlexRetryDelay(retryNumber: number): number {
  return 1000 * 2 ** Math.max(0, retryNumber - 1);
}

export type OpenAlexErrorMessageFormatter = (
  id: FluentMessageId,
  args?: Record<string, unknown>,
) => string;

const formatLocalizedOpenAlexError: OpenAlexErrorMessageFormatter = (
  id,
  args,
) => (args ? getString(id, { args }) : getString(id));

export function openAlexErrorMessage(
  error: unknown,
  formatMessage: OpenAlexErrorMessageFormatter = formatLocalizedOpenAlexError,
): string {
  const classifiedError = classifyOpenAlexError(error);
  switch (classifiedError.kind) {
    case "authentication":
      return formatMessage("openalex-error-authentication");
    case "rate-limit":
      return formatMessage("openalex-error-rate-limit");
    case "not-found":
      return formatMessage("openalex-error-not-found");
    case "network":
      return formatMessage("openalex-error-network");
    case "server":
      return formatMessage("openalex-error-server");
    case "response":
      return formatMessage("openalex-error-response");
    default:
      if (classifiedError.status !== undefined) {
        return formatMessage("openalex-error-http", {
          status: classifiedError.status,
        });
      }
      return formatMessage("openalex-error-unexpected");
  }
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new OpenAlexRequestCancelledError();
}

function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  throwIfCancelled(signal);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, milliseconds);
    const cancel = () => {
      clearTimeout(timeout);
      reject(new OpenAlexRequestCancelledError());
    };
    signal.addEventListener("abort", cancel, { once: true });
  });
}

const inFlightOpenAlexRequests = new Map<string, Promise<XMLHttpRequest>>();
const automaticAdmission = new WeakMap<AbortSignal, () => boolean>();

/**
 * Under the tracker store switch the automatic pass marks its signal with the
 * one admission gate (design R3): every request made with it, each page and
 * each retry, first asks the gate, and a refused request is cancelled before
 * it leaves.
 */
export function admitAutomaticOpenAlexRequests(
  signal: AbortSignal,
  admitted: () => boolean,
): void {
  automaticAdmission.set(signal, admitted);
}
const requestAdmission = new OpenAlexAdmission();

export function clearOpenAlexRequestAdmission(): void {
  requestAdmission.clear();
}

export interface OpenAlexRequestObservation {
  response?: XMLHttpRequest;
  error?: OpenAlexRequestError;
}

export type OpenAlexRequestObserver = (
  observation: OpenAlexRequestObservation,
) => void;

let requestObserver: OpenAlexRequestObserver | undefined;

export function setOpenAlexRequestObserver(
  observer: OpenAlexRequestObserver | undefined,
): void {
  requestObserver = observer;
}

/**
 * The one place that pauses the automatic requests under the tracker store
 * switch (design R3, S4): every failed request sets the pause, whoever made
 * it and whether or not the health observer is present, unless its credential
 * was replaced meanwhile. Only the automatic gate obeys the pause.
 */
function pauseAfterFailure(error: OpenAlexRequestError): void {
  if (error.kind === "rate-limit")
    storeAutomaticCheckPause({
      kind: "rate-limit",
      // Without Retry-After, the same minute the request admission waits.
      until: Date.now() + (error.retryAfterMs ?? 60_000),
    });
  else if (error.kind === "authentication")
    storeAutomaticCheckPause({ kind: "authentication" });
}

/** A request that is refused before it leaves: no key, or no quota left. */
function refusedRequest(
  error: OpenAlexRequestError,
  apiKey: string,
): OpenAlexRequestError {
  publishIf(openAlexCredentialTicket(apiKey), () => pauseAfterFailure(error));
  return error.madeWith(apiKey);
}

function observeOpenAlexRequest(
  observation: OpenAlexRequestObservation,
  apiKey: string,
): void {
  try {
    publishIf(openAlexCredentialTicket(apiKey), () => {
      if (observation.error) pauseAfterFailure(observation.error);
      if (!observation.error || observation.error.kind === "not-found")
        openAlexAnswered(!observation.error);
      requestObserver?.(observation);
    });
  } catch (error) {
    // Health bookkeeping is auxiliary and must never change request results.
    Zotero.logError(error as Error);
  }
}

function throwOpenAlexResponseError(message: string, apiKey: string): never {
  const error = new OpenAlexRequestError("response");
  observeOpenAlexRequest({ error }, apiKey);
  throw Object.assign(error.madeWith(apiKey), { message });
}

async function performOpenAlexRequest(
  url: string,
  timeout: number,
  apiKey: string,
  signal?: AbortSignal,
): Promise<XMLHttpRequest> {
  const maximumAttempts = 3;
  const credential = sha256Hex(apiKey);
  const healthProbe = url === "https://api.openalex.org/rate-limit";

  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    throwIfCancelled(signal);
    if (signal && automaticAdmission.get(signal)?.() === false)
      throw new OpenAlexRequestCancelledError();
    const remaining = requestAdmission.remaining(credential);
    const admissionVersion = requestAdmission.version(credential);
    if (!healthProbe && remaining)
      throw refusedRequest(
        new OpenAlexRequestError("rate-limit", 429, remaining),
        apiKey,
      );
    let cancelRequest: (() => void) | undefined;
    const cancel = () => cancelRequest?.();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const response = await Zotero.HTTP.request("GET", url, {
        responseType: "json",
        timeout,
        errorDelayMax: 0,
        // Otherwise Zotero repeats a 429 or 503 with `Retry-After` by itself and
        // the request never ends (the types do not know the option).
        ...{ noRetryOnThrottle: true },
        headers: { Authorization: `Bearer ${apiKey}` },
        cancellerReceiver: (canceller: () => void) => {
          cancelRequest = canceller;
          if (signal?.aborted) canceller();
        },
      });
      throwIfCancelled(signal);
      const quota = openAlexConnectionStatusFromResponse(response);
      if (quota.remaining === 0 && quota.resetAfterSeconds !== undefined)
        requestAdmission.defer(credential, quota.resetAfterSeconds * 1000);
      else if (
        healthProbe &&
        quota.remaining !== undefined &&
        quota.remaining > 0
      )
        requestAdmission.clear(credential, admissionVersion);
      observeOpenAlexRequest({ response }, apiKey);
      return response;
    } catch (error) {
      if (signal?.aborted) throw new OpenAlexRequestCancelledError();
      const safeError = classifyOpenAlexError(error);
      if (safeError.kind === "rate-limit")
        requestAdmission.defer(credential, safeError.retryAfterMs ?? 60_000);
      if (attempt === maximumAttempts || !shouldRetryOpenAlexError(safeError)) {
        observeOpenAlexRequest({ error: safeError }, apiKey);
        throw safeError.madeWith(apiKey);
      }
      await delay(
        Math.max(openAlexRetryDelay(attempt), safeError.retryAfterMs || 0),
        signal,
      );
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  throw new OpenAlexRequestError("unexpected");
}

async function requestOpenAlex(
  url: string,
  timeout: number,
  apiKey: string,
  signal?: AbortSignal,
): Promise<XMLHttpRequest> {
  // A caller-owned cancellation signal must retain independent cancellation
  // semantics. Signal-less reads can safely share the same in-flight request;
  // the entry is removed after either success or failure and is not a cache.
  if (signal) return performOpenAlexRequest(url, timeout, apiKey, signal);

  const key = `${timeout}:${sha256Hex(apiKey)}:${url}`;
  const existing = inFlightOpenAlexRequests.get(key);
  if (existing) return existing;

  const request = performOpenAlexRequest(url, timeout, apiKey);
  inFlightOpenAlexRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (inFlightOpenAlexRequests.get(key) === request) {
      inFlightOpenAlexRequests.delete(key);
    }
  }
}

export interface OpenAlexCitingWork {
  id: string;
  title: string | null;
  publication_date: string | null;
  doi: string | null;
  primary_location: OpenAlexLocation | null;
  best_oa_location: OpenAlexLocation | null;
  /** Requested only with the tracker store switch on: the version rule
   * compares the first author, and a result names the authors. */
  authorships?: { author?: { display_name?: string | null } | null }[] | null;
  /** Requested with them, for the count at the end of a result's title. */
  cited_by_count?: number | null;
}

// With the tracker store switch on, the version rule also needs the first
// author, and the results name authors and count; the switched-off build keeps
// its request unchanged.
function citingWorkSelect(): string {
  return trackerStoreEnabled()
    ? "id,title,publication_date,doi,primary_location,best_oa_location,authorships,cited_by_count"
    : "id,title,publication_date,doi,primary_location,best_oa_location";
}

export function batchOpenAlexWorkIds(workIds: string[]): string[][] {
  const normalizedIds = normalizeOpenAlexWorkIds(workIds);
  const batches: string[][] = [];

  for (let index = 0; index < normalizedIds.length; index += 100) {
    batches.push(normalizedIds.slice(index, index + 100));
  }
  return batches;
}

function authenticatedOpenAlexApiKey(): string {
  const apiKey = getOpenAlexApiKey();
  if (!apiKey.trim())
    throw refusedRequest(new OpenAlexRequestError("authentication"), apiKey);
  return apiKey;
}

interface OpenAlexWorksResponse {
  meta: {
    count: number;
    next_cursor?: string | null;
  };
  results: OpenAlexCitingWork[];
}

export interface OpenAlexPagingProgress {
  page: number;
  loaded: number;
  total: number;
}

export interface OpenAlexConnectionStatus {
  limit?: number;
  remaining?: number;
  resetAfterSeconds?: number;
}

interface OpenAlexRateLimitResponse {
  rate_limit?: {
    credits_limit?: unknown;
    credits_remaining?: unknown;
    resets_in_seconds?: unknown;
  };
}

function nonnegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

export function numericOpenAlexResponseHeader(
  response: XMLHttpRequest,
  name: string,
): number | undefined {
  const value = response.getResponseHeader?.(name);
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function openAlexConnectionStatusFromResponse(
  response: XMLHttpRequest,
): OpenAlexConnectionStatus {
  const body = response.response as OpenAlexRateLimitResponse | undefined;
  const rateLimit = body?.rate_limit;
  return {
    limit:
      nonnegativeNumber(rateLimit?.credits_limit) ??
      numericOpenAlexResponseHeader(response, "X-RateLimit-Limit"),
    remaining:
      nonnegativeNumber(rateLimit?.credits_remaining) ??
      numericOpenAlexResponseHeader(response, "X-RateLimit-Remaining"),
    resetAfterSeconds:
      nonnegativeNumber(rateLimit?.resets_in_seconds) ??
      numericOpenAlexResponseHeader(response, "X-RateLimit-Reset"),
  };
}

export async function checkOpenAlexConnection(
  apiKey: string,
  /** The automatic probe's signal, which carries the admission gate. */
  signal?: AbortSignal,
): Promise<OpenAlexConnectionStatus> {
  const normalizedKey = apiKey.trim();
  if (!normalizedKey)
    throw refusedRequest(
      new OpenAlexRequestError("authentication"),
      normalizedKey,
    );

  const response = await requestOpenAlex(
    "https://api.openalex.org/rate-limit",
    15000,
    normalizedKey,
    signal,
  );
  return openAlexConnectionStatusFromResponse(response);
}

export function appendOpenAlexCursor(url: string, cursor: string): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}cursor=${encodeURIComponent(cursor)}`;
}

export async function getOpenAlexWorkByDoi(
  doi: string,
  signal?: AbortSignal,
): Promise<OpenAlexWork> {
  const normalizedDoi = doi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "");
  const apiKey = authenticatedOpenAlexApiKey();
  const url =
    `https://api.openalex.org/works/doi:${encodeURIComponent(normalizedDoi)}` +
    "?select=id,title,cited_by_count";

  const response = await requestOpenAlex(url, 15000, apiKey, signal);
  const work = response.response as OpenAlexWork;

  if (!work?.id || !Number.isInteger(work.cited_by_count)) {
    throwOpenAlexResponseError(
      "OpenAlex returned an unexpected response.",
      apiKey,
    );
  }

  return work;
}

export async function getOpenAlexWorksByIds(
  workIds: string[],
  onProgress?: (progress: OpenAlexPagingProgress) => void,
  signal?: AbortSignal,
): Promise<OpenAlexCitingWork[]> {
  const batches = batchOpenAlexWorkIds(workIds);
  const worksById = new Map<string, OpenAlexCitingWork>();
  const total = batches.reduce((count, batch) => count + batch.length, 0);
  let loaded = 0;

  throwIfCancelled(signal);
  for (const [index, batch] of batches.entries()) {
    throwIfCancelled(signal);
    const apiKey = authenticatedOpenAlexApiKey();
    const filterIds = batch.map(encodeURIComponent).join("|");
    const url =
      "https://api.openalex.org/works" +
      `?filter=openalex_id:${filterIds}` +
      "&per_page=100" +
      `&select=${citingWorkSelect()}`;
    const response = await requestOpenAlex(url, 20000, apiKey, signal);
    const data = response.response as OpenAlexWorksResponse;

    if (!data?.meta || !Array.isArray(data.results)) {
      throwOpenAlexResponseError(
        "OpenAlex returned an unexpected works response.",
        apiKey,
      );
    }
    for (const work of data.results) {
      const workId = work.id.split("/").pop()?.toUpperCase();
      if (workId) worksById.set(workId, work);
    }
    loaded += batch.length;
    onProgress?.({ page: index + 1, loaded, total });
  }

  return batches
    .flat()
    .map((workId) => worksById.get(workId))
    .filter((work): work is OpenAlexCitingWork => Boolean(work));
}

export async function getCitingWorks(
  openAlexWorkId: string,
  onProgress?: (progress: OpenAlexPagingProgress) => void,
  signal?: AbortSignal,
): Promise<OpenAlexWorksResponse> {
  const workId = openAlexWorkId.split("/").pop();
  if (!workId) {
    throw new Error("Invalid OpenAlex work ID.");
  }

  const baseUrl =
    "https://api.openalex.org/works" +
    `?filter=cites:${encodeURIComponent(workId)}` +
    "&sort=publication_date:desc" +
    "&per_page=100" +
    `&select=${citingWorkSelect()}`;
  const results: OpenAlexCitingWork[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = "*";
  let totalCount = 0;
  let pageNumber = 0;
  let apiKey = "";

  while (cursor !== null) {
    throwIfCancelled(signal);
    if (seenCursors.has(cursor)) {
      throwOpenAlexResponseError(
        "OpenAlex returned a repeated cursor.",
        apiKey,
      );
    }
    seenCursors.add(cursor);

    if (pageNumber > 0) await delay(120, signal);
    apiKey = authenticatedOpenAlexApiKey();
    const url = appendOpenAlexCursor(baseUrl, cursor);
    const response = await requestOpenAlex(url, 20000, apiKey, signal);
    const data = response.response as OpenAlexWorksResponse;

    if (
      !data?.meta ||
      !Number.isInteger(data.meta.count) ||
      !Array.isArray(data.results) ||
      (data.meta.next_cursor !== null &&
        typeof data.meta.next_cursor !== "string")
    ) {
      throwOpenAlexResponseError(
        "OpenAlex returned an unexpected citing works response.",
        apiKey,
      );
    }

    if (pageNumber === 0) totalCount = data.meta.count;
    results.push(...data.results);
    cursor = data.meta.next_cursor;
    pageNumber += 1;
    onProgress?.({
      page: pageNumber,
      loaded: results.length,
      total: totalCount,
    });
  }

  citationListCame();
  return { meta: { count: totalCount, next_cursor: null }, results };
}

/** Additive browsing adapter; monitoring retains its complete-result contract. */
export async function requestOpenAlexRelationshipData(
  query: RelationshipQuery,
  signal?: AbortSignal,
): Promise<unknown> {
  throwIfCancelled(signal);
  const url = relationshipQueryUrl(query);
  const response = await requestOpenAlex(
    url,
    20000,
    authenticatedOpenAlexApiKey(),
    signal,
  );
  return response.response;
}
