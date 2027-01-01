import { CitationValidationError } from "./citationState";
import {
  getCitingWorks,
  getOpenAlexWorkByDoi,
  getOpenAlexWorksByIds,
  normalizeOpenAlexWorkIds,
  OpenAlexRequestCancelledError,
  OpenAlexRequestError,
  OpenAlexWorkRecordChangedError,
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
  citationCoverageWorkForDoi,
  getCitationAvailability,
  immediateCoverageReason,
  normalizeCoverageDoi,
  recordCitationCoverageSuccess,
  recordCitationCoverageUnavailable,
  type CitationUnavailableReason,
} from "./citationCoverageState";
import { classifyOpenAlexError } from "./openalex";
import { runExclusiveCitationChecks } from "./citationCheckCoordinator";
import type { WorkFacts } from "./trackerStore/contract";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { trackerSummary } from "./trackerStoreAccess";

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
      reason: CitationUnavailableReason;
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
  recheckOtherWork?: boolean;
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
  if (!options.force && availability.kind === "other-work") {
    throw new CitationCoverageUnavailableError("other-work");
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
    const coverage = await recordCitationCoverageSuccess(
      item,
      work.id,
      undefined,
      (stored) => {
        assertLookupStillCurrent(item, doi);
        if (
          stored?.seed &&
          citationCoverageWorkForDoi(
            stored.coverage,
            normalizeCoverageDoi(doi),
          ) === stored.seed &&
          normalizeOpenAlexWorkId(work.id) !== stored.seed
        )
          throw new OpenAlexWorkRecordChangedError();
      },
    );
    assertLookupStillCurrent(item, doi);
    assertWorkMatchesList(item, coverage.seedOpenAlexId!);
    return { doi, seedOpenAlexId: coverage.seedOpenAlexId! };
  } catch (error) {
    const { kind, credentialReplaced } = classifyOpenAlexError(error);
    // An answer to a replaced credential, a 404 too, is no coverage (S4).
    if (kind !== "not-found" || credentialReplaced) throw error;
    assertLookupStillCurrent(item, doi);
    await recordCitationCoverageUnavailable(
      item,
      "openalex-not-found",
      undefined,
      () => assertLookupStillCurrent(item, doi),
    );
    throw new CitationCoverageUnavailableError("openalex-not-found");
  }
}

/**
 * A lookup answer, found or not found, holds
 * only for the DOI it was asked for: when the item's DOI changed meanwhile,
 * no coverage is recorded, and the current DOI gets its own lookup (critical
 * case 7, a stale DOI).
 */
function assertLookupStillCurrent(item: Zotero.Item, doi: string): void {
  if (normalizeCoverageDoi(getItemDoi(item)) !== normalizeCoverageDoi(doi))
    throw new CitationValidationError(
      "The DOI of the paper changed while it was looked up. The old answer was not recorded.",
    );
}

/** The coverage may have been written before the list arrived from sync. */
function assertWorkMatchesList(item: Zotero.Item, found: string): void {
  const seed = trackerSummary(item)?.seed;
  if (
    (seed && seed !== found) ||
    getCitationAvailability(item).kind === "other-work"
  )
    throw new CitationCoverageUnavailableError("other-work");
}

/**
 * Rechecks only whether OpenAlex can identify the selected paper. It does not
 * request citing works or mutate citation baselines and unread state. Once
 * `running` says that the plugin has stopped, a recheck that still waits asks
 * nothing, and an answer that comes then is not kept.
 */
export async function recheckItemCitationAvailability(
  item: Zotero.Item,
  lookup: (
    doi: string,
  ) => Promise<{ id: string; cited_by_count: number }> = getOpenAlexWorkByDoi,
  running: () => boolean = () => true,
): Promise<ItemCitationAvailabilityResult> {
  return runExclusiveCitationChecks([item], () =>
    recheckItemCitationAvailabilityExclusive(item, lookup, running),
  );
}

async function recheckItemCitationAvailabilityExclusive(
  item: Zotero.Item,
  lookup: (doi: string) => Promise<{ id: string; cited_by_count: number }>,
  running: () => boolean,
): Promise<ItemCitationAvailabilityResult> {
  const assertRunning = () => {
    if (!running()) throw new OpenAlexRequestCancelledError();
  };
  assertRunning();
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
      // Neither an answer nor a failure goes further after the stop.
      lookup: (value) => lookup(value).finally(assertRunning),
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
    if (!running()) {
      // Only the attempt ends; what was stored before it stays.
      safelyRecordDiagnostic(() => clearCitationCheckDiagnostic(target, true));
      throw error;
    }
    if (
      error instanceof CitationCoverageUnavailableError &&
      (error.reason === "openalex-not-found" || error.reason === "other-work")
    ) {
      safelyRecordDiagnostic(() => clearCitationCheckDiagnostic(target));
      return { kind: "unavailable", doi, reason: error.reason };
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
  recheckOtherWork = false,
): Promise<ItemCitationCheckResult | undefined> {
  return runExclusiveCitationChecks([item], async () => {
    if (signal?.aborted) throw new OpenAlexRequestCancelledError();
    if (!admit()) return undefined;
    const fetched = await fetchItemCitationCheckData(item, onProgress, signal, {
      recheckOtherWork,
    });
    return completeItemCitationCheck(fetched);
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
    if (error instanceof CitationCoverageUnavailableError)
      clearCitationCheckDiagnostic(target);
    else if (error instanceof OpenAlexRequestError && error.credentialReplaced)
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

  const availability = getCitationAvailability(item);
  const cachedIdentity = availability.kind === "available";
  let seedOpenAlexId: string;
  try {
    seedOpenAlexId = (
      await resolveItemOpenAlexIdentity(item, {
        signal,
        lookup: source.getOpenAlexWorkByDoi,
        force: source.recheckOtherWork && availability.kind === "other-work",
      })
    ).seedOpenAlexId;
  } catch (error) {
    recordCheckFailure(diagnosticTarget, error);
    throw error;
  }

  try {
    const citingWorksRequest = source.getCitingWorks || getCitingWorks;
    assertLookupStillCurrent(item, doi);
    assertWorkMatchesList(item, seedOpenAlexId);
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
      assertLookupStillCurrent(item, doi);
      assertWorkMatchesList(item, seedOpenAlexId);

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
      assertLookupStillCurrent(item, doi);
      assertWorkMatchesList(item, seedOpenAlexId);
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
    recordCheckFailure(diagnosticTarget, error);
    throw error;
  }
}

async function completeItemCitationCheck(
  fetched: FetchedItemCitationCheck,
): Promise<ItemCitationCheckResult> {
  const { libraryID, itemKey: key, itemTitle, doi, works } = fetched;
  const { seedOpenAlexId, totalCount } = fetched;
  const target: CitationCheckDiagnosticTarget = { libraryID, key };
  try {
    const [citationCheck] = await recordCitationChecks(
      [
        {
          seedOpenAlexId,
          expectedDoi: doi,
          citingOpenAlexIds: works.map((work) => work.id),
          citingWorks: works.map((work) => ({
            id: work.id,
            facts: citingWorkFacts(work),
          })),
          item: { libraryID, key, title: itemTitle, doi },
          totalCount,
        },
      ],
      false,
    );
    safelyRecordDiagnostic(() =>
      recordCitationCheckCompletion(target, "success"),
    );
    await persistCitationResultCacheWrites([
      {
        checkedAt: citationCheck.lastCheckedAt,
        seedOpenAlexId,
        totalCount,
        libraryID,
        itemKey: key,
        itemTitle,
        doi,
        works,
      },
    ]);
    notifyCitationUiChanged({ kind: "citation-results", targets: [target] });
    return { ...fetched, citationCheck };
  } catch (error) {
    recordCheckFailure(target, error);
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
