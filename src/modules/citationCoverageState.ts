import { getString } from "../utils/locale";
import {
  readLocalStateComponent,
  runSerializedLocalStateMutation,
} from "./localStateAccess";
import {
  normalizeCitationDoi,
  normalizeOpenAlexWorkId,
} from "./citationIdentifiers";
import { prepareCanonicalCoverageRecordV2 } from "./syncCanonicalStateV2";
import { commitSyncStatePreferences } from "./syncStateTransaction";
import { canonicalUtcTimestamp } from "./syncPrimitives";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import {
  activeTrackerRuntime,
  requireTrackerRuntime,
  trackerItemPath,
  trackerKnown,
  trackerPathTarget,
  trackerStoreEnabled,
  trackerSummary,
} from "./trackerStoreAccess";

export const CITATION_COVERAGE_STATE_VERSION = 1 as const;
export const OPENALEX_NOT_FOUND_RECHECK_DAYS = 30;
const MAX_COVERAGE_ENTRIES = 100_000;
const ZOTERO_KEY_PATTERN = /^[A-Z0-9]{8}$/;
const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/i;

export type CitationCoverageStatus =
  "supported" | "temporarily-unavailable" | "unsupported";

export type CitationCoverageReason =
  | "missing-doi"
  | "invalid-doi"
  | "openalex-not-found"
  | "source-excludes-item-type";

type ImmediateCitationCoverageReason = Exclude<
  CitationCoverageReason,
  "openalex-not-found"
>;

export interface CitationCoverageTarget {
  libraryID: number;
  key: string;
}

export interface CitationCoverageRecord extends CitationCoverageTarget {
  source: "openalex";
  identifier: string | null;
  status: CitationCoverageStatus;
  reason?: CitationCoverageReason;
  assessedAt: string;
  nextRecheckAt?: string;
  seedOpenAlexId?: string;
}

export type CitationAvailability =
  | {
      kind: "unsupported" | "missing-doi" | "invalid-doi";
      reason: CitationCoverageReason;
    }
  | { kind: "unverified"; doi: string }
  | { kind: "available"; doi: string; seedOpenAlexId: string }
  | {
      kind: "not-found";
      doi: string;
      assessedAt: string;
      nextRecheckAt: string;
    };

interface LocalCitationCoverageStateV1 {
  version: typeof CITATION_COVERAGE_STATE_VERSION;
  entries: Record<string, CitationCoverageRecord>;
}

let cachedContent: string | undefined;
let cachedState: LocalCitationCoverageStateV1 | undefined;

export class CitationCoverageUnavailableError extends Error {
  constructor(public readonly reason: CitationCoverageReason) {
    super(`Citation coverage is unavailable (${reason}).`);
    this.name = "CitationCoverageUnavailableError";
  }
}

function targetId(target: CitationCoverageTarget): string {
  return `${target.libraryID}:${target.key}`;
}

function parseRecord(value: unknown): CitationCoverageRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Partial<CitationCoverageRecord>;
  if (
    !Number.isSafeInteger(record.libraryID) ||
    Number(record.libraryID) < 1 ||
    typeof record.key !== "string" ||
    !ZOTERO_KEY_PATTERN.test(record.key) ||
    record.source !== "openalex" ||
    (record.identifier !== null &&
      (typeof record.identifier !== "string" ||
        !record.identifier ||
        record.identifier.length > 2_048)) ||
    (record.status !== "supported" &&
      record.status !== "temporarily-unavailable" &&
      record.status !== "unsupported")
  ) {
    return undefined;
  }
  const assessedAt = canonicalUtcTimestamp(record.assessedAt);
  const nextRecheckAt =
    record.nextRecheckAt === undefined
      ? undefined
      : canonicalUtcTimestamp(record.nextRecheckAt);
  if (!assessedAt || (record.nextRecheckAt !== undefined && !nextRecheckAt)) {
    return undefined;
  }
  if (
    record.seedOpenAlexId !== undefined &&
    (typeof record.seedOpenAlexId !== "string" ||
      !/^W\d+$/.test(record.seedOpenAlexId))
  ) {
    return undefined;
  }
  const reasons = new Set<CitationCoverageReason>([
    "missing-doi",
    "invalid-doi",
    "openalex-not-found",
    "source-excludes-item-type",
  ]);
  if (
    (record.status === "supported" && record.reason !== undefined) ||
    (record.status !== "supported" &&
      (!record.reason || !reasons.has(record.reason))) ||
    (record.reason === "source-excludes-item-type") !==
      (record.status === "unsupported") ||
    (record.reason === "openalex-not-found") !== Boolean(nextRecheckAt) ||
    (record.status === "supported") !== Boolean(record.seedOpenAlexId) ||
    (record.status === "supported" && record.identifier === null)
  ) {
    return undefined;
  }
  return {
    libraryID: Number(record.libraryID),
    key: record.key,
    source: "openalex",
    identifier:
      record.identifier === null
        ? null
        : normalizeCitationDoi(record.identifier || ""),
    status: record.status,
    assessedAt,
    ...(record.reason ? { reason: record.reason } : {}),
    ...(nextRecheckAt ? { nextRecheckAt } : {}),
    ...(typeof record.seedOpenAlexId === "string" && record.seedOpenAlexId
      ? { seedOpenAlexId: record.seedOpenAlexId }
      : {}),
  };
}

function emptyState(): LocalCitationCoverageStateV1 {
  return { version: CITATION_COVERAGE_STATE_VERSION, entries: {} };
}

export function parseCitationCoverageState(
  stored: string,
): LocalCitationCoverageStateV1 {
  if (!stored) return emptyState();
  const value = JSON.parse(stored) as {
    version?: unknown;
    entries?: unknown;
  };
  if (
    value.version !== CITATION_COVERAGE_STATE_VERSION ||
    !value.entries ||
    typeof value.entries !== "object" ||
    Array.isArray(value.entries)
  ) {
    throw new Error("Invalid citation coverage state.");
  }
  const entries: Record<string, CitationCoverageRecord> = {};
  for (const [id, rawRecord] of Object.entries(value.entries)) {
    const record = parseRecord(rawRecord);
    if (!record || targetId(record) !== id) {
      throw new Error(`Invalid citation coverage record '${id}'.`);
    }
    entries[id] = record;
  }
  if (Object.keys(entries).length > MAX_COVERAGE_ENTRIES) {
    throw new Error("Citation coverage state contains too many entries.");
  }
  return { version: CITATION_COVERAGE_STATE_VERSION, entries };
}

function readState(): LocalCitationCoverageStateV1 {
  const content = readLocalStateComponent("citationCoverageState");
  if (content === cachedContent && cachedState) return cachedState;
  try {
    cachedState = parseCitationCoverageState(content);
  } catch (error) {
    Zotero.logError(error as Error);
    cachedState = emptyState();
  }
  cachedContent = content;
  return cachedState;
}

export function serializeCitationCoverageState(
  records: readonly CitationCoverageRecord[],
): string {
  return JSON.stringify({
    version: CITATION_COVERAGE_STATE_VERSION,
    entries: Object.fromEntries(
      [...records]
        .sort((first, second) =>
          targetId(first).localeCompare(targetId(second)),
        )
        .map((record) => [targetId(record), record]),
    ),
  });
}

export function getCitationCoverageRecords(): CitationCoverageRecord[] {
  if (trackerStoreEnabled())
    return (
      trackerKnown(activeTrackerRuntime()?.projection.summaries()) ?? []
    ).flatMap((summary) => {
      const target = trackerPathTarget(summary.path);
      return summary.coverage && target?.kind === "items"
        ? [
            {
              libraryID: target.libraryID,
              key: target.key,
              ...summary.coverage,
            },
          ]
        : [];
    });
  return Object.values(readState().entries);
}

/** The stored record of a paper: from the store's projection under the
 * tracker store switch, otherwise from the JSON state. */
function storedRecord(
  target: CitationCoverageTarget,
): CitationCoverageRecord | undefined {
  if (!trackerStoreEnabled()) return readState().entries[targetId(target)];
  const coverage = trackerSummary(target)?.coverage;
  return coverage
    ? { libraryID: target.libraryID, key: target.key, ...coverage }
    : undefined;
}

async function writeRecord(
  record: CitationCoverageRecord,
): Promise<CitationCoverageRecord> {
  if (trackerStoreEnabled()) return writeStoreRecord(record);
  return runSerializedLocalStateMutation(() => writeRecordNow(record));
}

async function writeStoreRecord(
  record: CitationCoverageRecord,
): Promise<CitationCoverageRecord> {
  const runtime = requireTrackerRuntime();
  const path = trackerItemPath(record.libraryID, record.key);
  if (!path) throw new Error("The library of this item is not available.");
  const { libraryID: _libraryID, key: _key, ...coverage } = record;
  await runtime.write({ papers: [{ path, coverage }] });
  notifyCitationUiChanged({ kind: "check-status", targets: [record] });
  return record;
}

async function writeRecordNow(
  record: CitationCoverageRecord,
): Promise<CitationCoverageRecord> {
  const state = readState();
  const nextState: LocalCitationCoverageStateV1 = {
    version: CITATION_COVERAGE_STATE_VERSION,
    entries: { ...state.entries, [targetId(record)]: record },
  };
  const localContent = serializeCitationCoverageState(
    Object.values(nextState.entries),
  );
  const canonicalContent = prepareCanonicalCoverageRecordV2({
    item: record,
    source: record.source,
    identifier: record.identifier,
    status: record.status,
    ...(record.reason ? { reason: record.reason } : {}),
    assessedAt: record.assessedAt,
    ...(record.nextRecheckAt ? { nextRecheckAt: record.nextRecheckAt } : {}),
    ...(record.seedOpenAlexId ? { seedOpenAlexId: record.seedOpenAlexId } : {}),
  });
  await commitSyncStatePreferences(
    { citationCoverageState: localContent },
    canonicalContent,
    undefined,
    { kind: "check-status", targets: [record] },
    false,
  );
  cachedContent = localContent;
  cachedState = nextState;
  return record;
}

export function normalizeCoverageDoi(doi: string): string {
  return normalizeCitationDoi(doi);
}

export function isValidCoverageDoi(doi: string): boolean {
  return DOI_PATTERN.test(normalizeCoverageDoi(doi));
}

export function zoteroItemTypeName(item: Zotero.Item): string {
  try {
    return String(
      Zotero.ItemTypes.getName(item.itemTypeID) || "",
    ).toLowerCase();
  } catch {
    return "";
  }
}

export function immediateCoverageReason(
  item: Zotero.Item,
): ImmediateCitationCoverageReason | undefined {
  if (zoteroItemTypeName(item) === "patent") {
    return "source-excludes-item-type";
  }
  const doi = String(item.getField("DOI") || "").trim();
  if (!doi) return "missing-doi";
  if (!isValidCoverageDoi(doi)) return "invalid-doi";
  return undefined;
}

export function getCitationCoverageRecord(
  item: Zotero.Item,
): CitationCoverageRecord | undefined {
  const immediateReason = immediateCoverageReason(item);
  const identifier = normalizeCoverageDoi(String(item.getField("DOI") || ""));
  const stored = storedRecord(item);
  if (immediateReason) {
    if (
      stored?.identifier === (identifier || null) &&
      stored.reason === immediateReason
    ) {
      return stored;
    }
    return {
      libraryID: item.libraryID,
      key: item.key,
      source: "openalex",
      identifier: identifier || null,
      status:
        immediateReason === "source-excludes-item-type"
          ? "unsupported"
          : "temporarily-unavailable",
      reason: immediateReason,
      assessedAt: new Date(0).toISOString(),
    };
  }
  return stored?.identifier === identifier ? stored : undefined;
}

export async function recordCitationCoverageSuccess(
  item: Zotero.Item,
  seedOpenAlexId: string,
  assessedAt = new Date().toISOString(),
): Promise<CitationCoverageRecord> {
  const identifier = normalizeCoverageDoi(String(item.getField("DOI") || ""));
  const normalizedSeedOpenAlexId = normalizeOpenAlexWorkId(seedOpenAlexId);
  const existing = getCitationCoverageRecord(item);
  if (
    existing?.status === "supported" &&
    existing.identifier === identifier &&
    existing.seedOpenAlexId === normalizedSeedOpenAlexId
  ) {
    return existing;
  }
  return writeRecord({
    libraryID: item.libraryID,
    key: item.key,
    source: "openalex",
    identifier,
    status: "supported",
    assessedAt,
    seedOpenAlexId: normalizedSeedOpenAlexId,
  });
}

export async function recordCitationCoverageUnavailable(
  item: Zotero.Item,
  reason: CitationCoverageReason,
  assessedAt = new Date().toISOString(),
): Promise<CitationCoverageRecord> {
  const normalizedDoi = normalizeCoverageDoi(
    String(item.getField("DOI") || ""),
  );
  const existing = storedRecord(item);
  if (
    reason !== "openalex-not-found" &&
    existing?.identifier === (normalizedDoi || null) &&
    existing.reason === reason
  ) {
    return existing;
  }
  const nextRecheckAt =
    reason === "openalex-not-found"
      ? new Date(
          Date.parse(assessedAt) +
            OPENALEX_NOT_FOUND_RECHECK_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString()
      : undefined;
  return writeRecord({
    libraryID: item.libraryID,
    key: item.key,
    source: "openalex",
    identifier: normalizedDoi || null,
    status:
      reason === "source-excludes-item-type"
        ? "unsupported"
        : "temporarily-unavailable",
    reason,
    assessedAt,
    ...(nextRecheckAt ? { nextRecheckAt } : {}),
  });
}

export function shouldSkipAutomaticCitationCheck(
  item: Zotero.Item,
  now = Date.now(),
): boolean {
  const availability = getCitationAvailability(item);
  if (availability.kind === "available" || availability.kind === "unverified") {
    return false;
  }
  return (
    availability.kind !== "not-found" ||
    Date.parse(availability.nextRecheckAt) > now
  );
}

/**
 * The single product-level source of truth for whether OpenAlex can check an
 * item. Request diagnostics deliberately do not participate in this decision.
 */
export function getCitationAvailability(
  item: Zotero.Item,
): CitationAvailability {
  const immediateReason = immediateCoverageReason(item);
  if (immediateReason) {
    return {
      kind:
        immediateReason === "source-excludes-item-type"
          ? "unsupported"
          : immediateReason,
      reason: immediateReason,
    };
  }
  const doi = normalizeCoverageDoi(String(item.getField("DOI") || ""));
  // As `getCitationCoverageRecord`, for an identifier already found usable:
  // the lists ask this for every monitored paper.
  const record = storedRecord(item);
  if (record?.identifier !== doi) return { kind: "unverified", doi };
  if (record.status === "supported" && record.seedOpenAlexId) {
    // Another computer can have looked up another work for this DOI. The paper
    // stays with the one that its citations belong to.
    const seedOpenAlexId =
      (trackerStoreEnabled() && trackerSummary(item)?.seed) ||
      record.seedOpenAlexId;
    return { kind: "available", doi, seedOpenAlexId };
  }
  if (record.reason === "openalex-not-found" && record.nextRecheckAt) {
    return {
      kind: "not-found",
      doi,
      assessedAt: record.assessedAt,
      nextRecheckAt: record.nextRecheckAt,
    };
  }
  return { kind: "unverified", doi };
}

/** Citation Center lists only papers the current source can check. */
export function isCitationCoverageAvailable(item: Zotero.Item): boolean {
  return getCitationAvailability(item).kind === "available";
}

/** Whether the last lookup was for another DOI than the paper has now. Its
 * citations wait for a lookup of the present one. */
export function citationCoverageDoiChanged(item: Zotero.Item): boolean {
  const known = storedRecord(item)?.identifier;
  return (
    Boolean(known) &&
    known !== normalizeCoverageDoi(String(item.getField("DOI") || ""))
  );
}

export function citationCoverageUnavailableMessage(
  reason: CitationCoverageReason,
): string {
  switch (reason) {
    case "source-excludes-item-type":
      return getString("citation-coverage-source-excludes-type");
    case "missing-doi":
      return getString("citation-coverage-missing-doi");
    case "invalid-doi":
      return getString("citation-coverage-invalid-doi");
    default:
      return getString("citation-coverage-openalex-not-found");
  }
}

/** Why the citations of a monitored paper are not shown. */
export function citationCoverageMissingMessage(item: Zotero.Item): string {
  const availability = getCitationAvailability(item);
  if (availability.kind === "not-found")
    return citationCoverageUnavailableMessage("openalex-not-found");
  if ("reason" in availability)
    return citationCoverageUnavailableMessage(availability.reason);
  return getString(
    citationCoverageDoiChanged(item)
      ? "citation-coverage-doi-changed"
      : "citation-coverage-not-confirmed",
  );
}
