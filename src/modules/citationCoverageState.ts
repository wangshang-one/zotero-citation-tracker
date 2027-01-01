import { getString } from "../utils/locale";
import {
  normalizeCitationDoi,
  normalizeOpenAlexWorkId,
} from "./citationIdentifiers";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import type { Coverage, PaperSummary } from "./trackerStore/contract";
import {
  requireTrackerRuntime,
  trackerItemPath,
  trackerSummary,
} from "./trackerStoreAccess";

export const OPENALEX_NOT_FOUND_RECHECK_DAYS = 30;
const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/i;

export type CitationCoverageStatus =
  "supported" | "temporarily-unavailable" | "unsupported";

export type CitationCoverageReason =
  | "missing-doi"
  | "invalid-doi"
  | "openalex-not-found"
  | "source-excludes-item-type";

export type CitationUnavailableReason = CitationCoverageReason | "other-work";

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
  | { kind: "other-work"; doi: string }
  | {
      kind: "not-found";
      doi: string;
      assessedAt: string;
      nextRecheckAt: string;
    };

export class CitationCoverageUnavailableError extends Error {
  constructor(public readonly reason: CitationUnavailableReason) {
    super(`Citation coverage is unavailable (${reason}).`);
    this.name = "CitationCoverageUnavailableError";
  }
}

function storedRecord(
  target: CitationCoverageTarget,
): CitationCoverageRecord | undefined {
  const coverage = trackerSummary(target)?.coverage;
  return coverage
    ? { libraryID: target.libraryID, key: target.key, ...coverage }
    : undefined;
}

async function writeRecord(
  record: CitationCoverageRecord,
  admit?: (stored: PaperSummary | undefined) => void,
): Promise<CitationCoverageRecord> {
  const runtime = requireTrackerRuntime();
  const path = trackerItemPath(record.libraryID, record.key);
  if (!path) throw new Error("The library of this item is not available.");
  const { libraryID: _libraryID, key: _key, ...coverage } = record;
  let unchanged: Coverage | undefined;
  const change = { papers: [{ path, coverage }] };
  if (admit) {
    await runtime.write({
      papers: [path],
      decide({ summaries }) {
        const stored = summaries.get(path);
        admit(stored);
        if (sameSupportedCoverage(stored?.coverage, record)) {
          unchanged = stored?.coverage ?? undefined;
          return {};
        }
        return change;
      },
    });
  } else await runtime.write(change);
  if (unchanged) return { ...record, ...unchanged };
  notifyCitationUiChanged({ kind: "check-status", targets: [record] });
  return record;
}

/** The confirmed source work for a normalized DOI in this coverage row. */
export function citationCoverageWorkForDoi(
  coverage: Coverage | null | undefined,
  doi: string,
): string | undefined {
  return coverage?.status === "supported" && coverage.identifier === doi
    ? coverage.seedOpenAlexId
    : undefined;
}

function sameSupportedCoverage(
  existing: Coverage | null | undefined,
  next: CitationCoverageRecord,
): boolean {
  return (
    next.status === "supported" &&
    next.identifier !== null &&
    Boolean(next.seedOpenAlexId) &&
    citationCoverageWorkForDoi(existing, next.identifier) ===
      next.seedOpenAlexId
  );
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
  admit?: (stored: PaperSummary | undefined) => void,
): Promise<CitationCoverageRecord> {
  const identifier = normalizeCoverageDoi(String(item.getField("DOI") || ""));
  const normalizedSeedOpenAlexId = normalizeOpenAlexWorkId(seedOpenAlexId);
  const existing = getCitationCoverageRecord(item);
  if (
    !admit &&
    existing?.status === "supported" &&
    existing.identifier === identifier &&
    existing.seedOpenAlexId === normalizedSeedOpenAlexId
  ) {
    return existing;
  }
  return writeRecord(
    {
      libraryID: item.libraryID,
      key: item.key,
      source: "openalex",
      identifier,
      status: "supported",
      assessedAt,
      seedOpenAlexId: normalizedSeedOpenAlexId,
    },
    admit,
  );
}

export async function recordCitationCoverageUnavailable(
  item: Zotero.Item,
  reason: CitationCoverageReason,
  assessedAt = new Date().toISOString(),
  admit?: (stored: PaperSummary | undefined) => void,
): Promise<CitationCoverageRecord> {
  const normalizedDoi = normalizeCoverageDoi(
    String(item.getField("DOI") || ""),
  );
  const existing = storedRecord(item);
  if (
    !admit &&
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
  return writeRecord(
    {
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
    },
    admit,
  );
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
  // Read the lookup and list binding from the same summary.
  const summary = trackerSummary(item);
  const record = summary?.coverage;
  if (record?.identifier !== doi) return { kind: "unverified", doi };
  const work = citationCoverageWorkForDoi(record, doi);
  if (work) {
    if (summary?.seed && summary.seed !== work)
      return { kind: "other-work", doi };
    return { kind: "available", doi, seedOpenAlexId: work };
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
  reason: CitationUnavailableReason,
): string {
  switch (reason) {
    case "other-work":
      return getString("citation-coverage-doi-changed", "other-work");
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

export function citationOtherWorkShortMessage(): string {
  return getString("citation-coverage-doi-changed", "other-work-short");
}

/** Why the citations of a monitored paper are not shown. */
export function citationCoverageMissingMessage(item: Zotero.Item): string {
  const availability = getCitationAvailability(item);
  if (availability.kind === "not-found")
    return citationCoverageUnavailableMessage("openalex-not-found");
  if (availability.kind === "other-work")
    return citationCoverageUnavailableMessage("other-work");
  if ("reason" in availability)
    return citationCoverageUnavailableMessage(availability.reason);
  return getString(
    citationCoverageDoiChanged(item)
      ? "citation-coverage-doi-changed"
      : "citation-coverage-not-confirmed",
  );
}
