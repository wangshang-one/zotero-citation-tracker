import {
  getCitingWorks,
  getOpenAlexWorkByDoi,
  getOpenAlexWorksByIds,
  normalizeOpenAlexWorkIds,
  OpenAlexRequestCancelledError,
  OpenAlexRequestError,
} from "./openalex";
import {
  recordCitationChecks,
  assertCitationHistoryReady,
} from "./citationState";
import type { OpenAlexCitingWork } from "./openalex";
import type { OpenAlexPagingProgress } from "./openalex";
import type { CitationCheckResult } from "./citationState";
import { getString } from "../utils/locale";
import {
  clearCitationCheckDiagnostic,
  recordCitationCheckAttempt,
  recordCitationCheckCompletion,
  recordCitationCheckError,
  type CitationCheckDiagnosticTarget,
} from "./citationCheckDiagnostics";
import {
  persistCitationResultCacheWrites,
  readCitationResultCache,
} from "./citationResultCache";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import {
  CitationCoverageUnavailableError,
  getCitationAvailability,
  immediateCoverageReason,
  recordCitationCoverageSuccess,
  recordCitationCoverageUnavailable,
} from "./citationCoverageState";
import { classifyOpenAlexError } from "./openalex";
import { runExclusiveCitationChecks } from "./citationCheckCoordinator";
import type { WorkFacts } from "./trackerStore/contract";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { trackerSummary } from "./trackerStoreAccess";
import { LocalStateValidationError } from "./localStateValidation";

export interface ItemCitationCheckResult {
  libraryID: number;
  itemKey: string;
  itemTitle: string;
  doi: string;
  seedOpenAlexId: string;
  totalCount: number;
  works: OpenAlexCitingWork[];
  citationCheck: CitationCheckResult;
}

export interface FetchedItemCitationCheck {
  libraryID: number;
  itemKey: string;
  itemTitle: string;
  doi: string;
  seedOpenAlexId: string;
  totalCount: number;
  works: OpenAlexCitingWork[];
}

export interface CitationDetailRestoreState {
  checkedAt: string;
  initializedAt: string;
  seedOpenAlexId: string;
  seenWorkIds: string[];
  totalCount: number;
  unreadWorkIds: string[];
}

export type ItemCitationAvailabilityResult =
  | {
      kind: "available";
      doi: string;
      seedOpenAlexId: string;
    }
  | {
      kind: "unavailable";
      doi: string;
      reason: Parameters<typeof recordCitationCoverageUnavailable>[1];
    };

export interface ItemOpenAlexIdentity {
  doi: string;
  seedOpenAlexId: string;
}

interface ResolveItemOpenAlexIdentityOptions {
  force?: boolean;
  now?: number;
  signal?: AbortSignal;
  lookup?: (
    doi: string,
    signal?: AbortSignal,
  ) => Promise<{ id: string; cited_by_count: number }>;
}

interface CitationCheckDataSource {
  getCitingWorks?: typeof getCitingWorks;
  getOpenAlexWorkByDoi?: typeof getOpenAlexWorkByDoi;
}

export function getItemDoi(item: Zotero.Item): string {
  return String(item.getField("DOI") || "").trim();
}

export async function resolveItemOpenAlexIdentity(
  item: Zotero.Item,
  options: ResolveItemOpenAlexIdentityOptions = {},
): Promise<ItemOpenAlexIdentity> {
  const immediateReason = immediateCoverageReason(item);
  if (immediateReason) {
    throw new CitationCoverageUnavailableError(immediateReason);
  }
  const doi = getItemDoi(item);
  const availability = getCitationAvailability(item);
  if (!options.force && availability.kind === "available") {
    return { doi, seedOpenAlexId: availability.seedOpenAlexId };
  }
  if (
    !options.force &&
    availability.kind === "not-found" &&
    Date.parse(availability.nextRecheckAt) > (options.now ?? Date.now())
  ) {
    throw new CitationCoverageUnavailableError("openalex-not-found");
  }

  try {
    const work = await (options.lookup || getOpenAlexWorkByDoi)(
      doi,
      options.signal,
    );
    assertLookupStillCurrent(item, doi);
    assertLookupKeepsWork(item, work.id);
    const coverage = await recordCitationCoverageSuccess(item, work.id);
    return { doi, seedOpenAlexId: coverage.seedOpenAlexId! };
  } catch (error) {
    const { kind, credentialReplaced } = classifyOpenAlexError(error);
    // An answer to a replaced credential, a 404 too, is no coverage (S4).
    if (kind !== "not-found" || credentialReplaced) throw error;
    assertLookupStillCurrent(item, doi);
    await recordCitationCoverageUnavailable(item, "openalex-not-found");
    throw new CitationCoverageUnavailableError("openalex-not-found");
  }
}

/**
 * Under the tracker store switch a lookup answer, found or not found, holds
 * only for the DOI it was asked for: when the item's DOI changed meanwhile,
 * no coverage is recorded, and the current DOI gets its own lookup (critical
 * case 7, a stale DOI).
 */
function assertLookupStillCurrent(item: Zotero.Item, doi: string): void {
  if (trackerStoreEnabled() && getItemDoi(item) !== doi)
    throw new LocalStateValidationError(
      "The DOI of the paper changed while it was looked up. The old answer was not recorded.",
    );
}

/**
 * Under the tracker store switch a paper keeps the work that its citations
 * belong to: a lookup that finds another one records no coverage, so that no
 * later check takes the old work for that of the present DOI.
 */
function assertLookupKeepsWork(item: Zotero.Item, found: string): void {
  if (!trackerStoreEnabled()) return;
  const seed = trackerSummary(item)?.seed;
  if (seed && seed !== normalizeOpenAlexWorkId(found))
    throw new LocalStateValidationError(
      "Citation item binding changed; the old result was not committed.",
    );
}

/**
 * Rechecks only whether OpenAlex can identify the selected paper. It does not
 * request citing works or mutate citation baselines and unread state.
 */
export async function recheckItemCitationAvailability(
  item: Zotero.Item,
  lookup: (
    doi: string,
  ) => Promise<{ id: string; cited_by_count: number }> = getOpenAlexWorkByDoi,
): Promise<ItemCitationAvailabilityResult> {
  return runExclusiveCitationChecks([item], () =>
    recheckItemCitationAvailabilityExclusive(item, lookup),
  );
}

async function recheckItemCitationAvailabilityExclusive(
  item: Zotero.Item,
  lookup: (doi: string) => Promise<{ id: string; cited_by_count: number }>,
): Promise<ItemCitationAvailabilityResult> {
  const immediateReason = immediateCoverageReason(item);
  const doi = getItemDoi(item);
  if (immediateReason) {
    return { kind: "unavailable", doi, reason: immediateReason };
  }

  const target: CitationCheckDiagnosticTarget = {
    libraryID: item.libraryID,
    key: item.key,
  };
  safelyRecordDiagnostic(() => recordCitationCheckAttempt(target));
  try {
    const resolved = await resolveItemOpenAlexIdentity(item, {
      force: true,
      lookup,
    });
    safelyRecordDiagnostic(() =>
      recordCitationCheckCompletion(target, "success"),
    );
    return {
      kind: "available",
      doi,
      seedOpenAlexId: resolved.seedOpenAlexId,
    };
  } catch (error) {
    if (
      error instanceof CitationCoverageUnavailableError &&
      error.reason === "openalex-not-found"
    ) {
      safelyRecordDiagnostic(() => clearCitationCheckDiagnostic(target));
      return { kind: "unavailable", doi, reason: "openalex-not-found" };
    }
    recordCheckFailure(target, error);
    throw error;
  }
}

/**
 * Restores display metadata for the exact citing-work IDs already present in
 * canonical citation state. This is deliberately not a citation check: it
 * cannot discover works or change baseline, unread, or last-checked state.
 */
export async function restoreItemCitationDetails(
  item: Zotero.Item,
  state: CitationDetailRestoreState,
  onProgress?: (progress: OpenAlexPagingProgress) => void,
  signal?: AbortSignal,
): Promise<ItemCitationCheckResult> {
  const doi = getItemDoi(item);
  if (!doi) throw new Error(getString("item-check-no-doi"));

  const knownWorkIds = normalizeOpenAlexWorkIds(state.seenWorkIds);
  const knownWorkIdSet = new Set(knownWorkIds);
  const cached = await readCitationResultCache(state.seedOpenAlexId, item);
  const worksById = new Map<string, OpenAlexCitingWork>();
  for (const work of cached?.works || []) {
    const workId = normalizeOpenAlexWorkIds([work.id])[0];
    if (knownWorkIdSet.has(workId)) worksById.set(workId, work);
  }

  const missingWorkIds = knownWorkIds.filter(
    (workId) => !worksById.has(workId),
  );
  const cachedCount = knownWorkIds.length - missingWorkIds.length;
  if (cachedCount) {
    onProgress?.({ page: 0, loaded: cachedCount, total: knownWorkIds.length });
  }
  const restoredWorks = await getOpenAlexWorksByIds(
    missingWorkIds,
    (progress) =>
      onProgress?.({
        page: progress.page,
        loaded: cachedCount + progress.loaded,
        total: knownWorkIds.length,
      }),
    signal,
  );
  for (const work of restoredWorks) {
    worksById.set(normalizeOpenAlexWorkIds([work.id])[0], work);
  }

  const works = knownWorkIds
    .map((workId) => worksById.get(workId))
    .filter((work): work is OpenAlexCitingWork => Boolean(work));
  await persistCitationResultCacheWrites([
    {
      checkedAt: state.checkedAt,
      seedOpenAlexId: state.seedOpenAlexId,
      totalCount: state.totalCount,
      libraryID: item.libraryID,
      itemKey: item.key,
      itemTitle: item.getDisplayTitle(),
      doi,
      works,
    },
  ]);

  return {
    libraryID: item.libraryID,
    itemKey: item.key,
    itemTitle: item.getDisplayTitle(),
    doi,
    seedOpenAlexId: state.seedOpenAlexId,
    totalCount: state.totalCount,
    works,
    citationCheck: {
      baselineCreated: false,
      newWorkIds: [],
      unreadWorkIds: [...state.unreadWorkIds],
      initializedAt: state.initializedAt,
      lastCheckedAt: state.checkedAt,
    },
  };
}

/** `admit` is asked once the paper's turn has come, before its first request
 * (design S2); when it refuses, nothing is requested or recorded and there is
 * no result. */
export async function fetchItemCitationCheck(
  item: Zotero.Item,
  onProgress?: (progress: OpenAlexPagingProgress) => void,
  signal?: AbortSignal,
  admit: () => boolean = () => true,
): Promise<ItemCitationCheckResult | undefined> {
  return runExclusiveCitationChecks([item], async () => {
    if (signal?.aborted) throw new OpenAlexRequestCancelledError();
    if (!admit()) return undefined;
    const fetched = await fetchItemCitationCheckData(item, onProgress, signal);
    return (await completeFetchedItemCitationChecks([fetched]))[0];
  });
}

/** A failure with a credential that was replaced meanwhile says nothing of
 * the paper (design S4): only the attempt ends, and what was recorded for the
 * paper before stays. */
function recordCheckFailure(
  target: CitationCheckDiagnosticTarget,
  error: unknown,
): void {
  safelyRecordDiagnostic(() => {
    if (error instanceof OpenAlexRequestError && error.credentialReplaced)
      clearCitationCheckDiagnostic(target, true);
    else recordCitationCheckError(target, error);
  });
}

export async function fetchItemCitationCheckData(
  item: Zotero.Item,
  onProgress?: (progress: OpenAlexPagingProgress) => void,
  signal?: AbortSignal,
  source: CitationCheckDataSource = {},
): Promise<FetchedItemCitationCheck> {
  assertCitationHistoryReady();
  const immediateReason = immediateCoverageReason(item);
  if (immediateReason) {
    throw new CitationCoverageUnavailableError(immediateReason);
  }
  const doi = getItemDoi(item);

  const diagnosticTarget: CitationCheckDiagnosticTarget = {
    libraryID: item.libraryID,
    key: item.key,
  };
  safelyRecordDiagnostic(() => recordCitationCheckAttempt(diagnosticTarget));

  const cachedIdentity = getCitationAvailability(item).kind === "available";
  let seedOpenAlexId: string;
  try {
    seedOpenAlexId = (
      await resolveItemOpenAlexIdentity(item, {
        signal,
        lookup: source.getOpenAlexWorkByDoi,
      })
    ).seedOpenAlexId;
  } catch (error) {
    if (error instanceof CitationCoverageUnavailableError) {
      safelyRecordDiagnostic(() =>
        clearCitationCheckDiagnostic(diagnosticTarget),
      );
      throw error;
    }
    recordCheckFailure(diagnosticTarget, error);
    throw error;
  }

  try {
    const citingWorksRequest = source.getCitingWorks || getCitingWorks;
    let citingWorks;
    try {
      citingWorks = await citingWorksRequest(
        seedOpenAlexId,
        onProgress,
        signal,
      );
    } catch (error) {
      const { kind, credentialReplaced } = classifyOpenAlexError(error);
      if (!cachedIdentity || kind !== "not-found" || credentialReplaced)
        throw error;

      // OpenAlex can merge or replace work records while the DOI remains
      // valid. Resolve the DOI once more before treating a cached work-ID 404
      // as a request failure.
      seedOpenAlexId = (
        await resolveItemOpenAlexIdentity(item, {
          force: true,
          signal,
          lookup: source.getOpenAlexWorkByDoi,
        })
      ).seedOpenAlexId;
      citingWorks = await citingWorksRequest(
        seedOpenAlexId,
        onProgress,
        signal,
      );
    }
    return {
      libraryID: item.libraryID,
      itemKey: item.key,
      itemTitle: item.getDisplayTitle(),
      doi,
      seedOpenAlexId,
      totalCount: citingWorks.meta.count,
      works: citingWorks.results,
    };
  } catch (error) {
    if (error instanceof CitationCoverageUnavailableError) {
      safelyRecordDiagnostic(() =>
        clearCitationCheckDiagnostic(diagnosticTarget),
      );
      throw error;
    }
    recordCheckFailure(diagnosticTarget, error);
    throw error;
  }
}

export async function completeFetchedItemCitationChecks(
  fetchedChecks: FetchedItemCitationCheck[],
): Promise<ItemCitationCheckResult[]> {
  if (!fetchedChecks.length) return [];

  try {
    const citationChecks = await recordCitationChecks(
      fetchedChecks.map((fetched) => ({
        seedOpenAlexId: fetched.seedOpenAlexId,
        expectedDoi: fetched.doi,
        citingOpenAlexIds: fetched.works.map((work) => work.id),
        citingWorks: fetched.works.map((work) =>
          trackerStoreEnabled()
            ? {
                id: work.id,
                publicationDate: work.publication_date,
                facts: citingWorkFacts(work),
              }
            : { id: work.id, publicationDate: work.publication_date },
        ),
        item: {
          libraryID: fetched.libraryID,
          key: fetched.itemKey,
          title: fetched.itemTitle,
          doi: fetched.doi,
        },
        totalCount: fetched.totalCount,
      })),
      false,
    );

    const results = fetchedChecks.map((fetched, index) => {
      safelyRecordDiagnostic(() =>
        recordCitationCheckCompletion(
          { libraryID: fetched.libraryID, key: fetched.itemKey },
          "success",
        ),
      );
      return { ...fetched, citationCheck: citationChecks[index] };
    });
    await persistCitationResultCacheWrites(
      results.map((result) => ({
        checkedAt: result.citationCheck.lastCheckedAt,
        seedOpenAlexId: result.seedOpenAlexId,
        totalCount: result.totalCount,
        libraryID: result.libraryID,
        itemKey: result.itemKey,
        itemTitle: result.itemTitle,
        doi: result.doi,
        works: result.works,
      })),
    );
    notifyCitationUiChanged({
      kind: "citation-results",
      targets: results.map((result) => ({
        libraryID: result.libraryID,
        key: result.itemKey,
      })),
    });
    return results;
  } catch (error) {
    for (const fetched of fetchedChecks) {
      safelyRecordDiagnostic(() =>
        recordCitationCheckError(
          { libraryID: fetched.libraryID, key: fetched.itemKey },
          error,
        ),
      );
    }
    throw error;
  }
}

/** What the tracker store keeps of a citing work for its lists and the
 * version rule: short IDs and a bare DOI, `null` where OpenAlex has nothing. */
function citingWorkFacts(work: OpenAlexCitingWork): WorkFacts {
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const source = work.primary_location?.source;
  return {
    title: text(work.title),
    firstAuthor: text(work.authorships?.[0]?.author?.display_name),
    publicationDate: text(work.publication_date),
    sourceId:
      text(source?.id)?.replace(/^https?:\/\/openalex\.org\//i, "") ?? null,
    sourceName: text(source?.display_name),
    doi:
      text(work.doi)?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") ?? null,
  };
}

function safelyRecordDiagnostic(record: () => unknown): void {
  try {
    record();
  } catch (error) {
    Zotero.logError(error as Error);
  }
}
