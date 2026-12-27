import { notifyCitationUiChanged } from "./citationUiInvalidation";
import {
  citationStateItemIdentity,
  type CitationItemIdentity,
} from "./itemCitationState";
export { citationStateItemIdentity } from "./itemCitationState";
import type { PaperSummary, WorkFacts } from "./trackerStore/contract";
import {
  activeTrackerRuntime,
  requireTrackerRuntime,
  trackerItemPath,
  trackerKnown,
  trackerMonitoringRevision,
  trackerPathTarget,
  trackerSummary,
} from "./trackerStoreAccess";

export class CitationValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CitationValidationError";
  }
}
export interface CitationSeedItem {
  libraryID: number;
  key: string;
  title: string;
  doi: string;
}

export interface ItemCitationStatus {
  seedOpenAlexId: string;
  totalCount: number;
  unreadCount: number;
  initializedAt: string;
  lastCheckedAt: string;
}

export interface CitationStateSyncSnapshot {
  seedOpenAlexId: string;
  seenWorkIds: string[];
  unreadWorkIds: string[];
  initializedAt: string;
  lastCheckedAt: string;
  /** What the last check that succeeded has told, if it has. */
  totalCount?: number;
  zoteroItem?: {
    libraryID: number;
    key: string;
  };
}

export interface CitationStateItemEntry {
  status: ItemCitationStatus;
  snapshot: CitationStateSyncSnapshot;
}

export type CitationStateItemIndex = ReadonlyMap<
  string,
  CitationStateItemEntry
>;

export interface CitationUnreadStateEntry {
  seedOpenAlexId: string;
  unreadWorkIds: string[];
  /** The count, while `unreadWorkIds` stays
   * empty and the cards are read on demand. */
  unreadCount?: number;
  lastCheckedAt: string;
  zoteroItem: {
    libraryID: number;
    key: string;
  };
}

export type CitationUnreadStateIndex = ReadonlyMap<
  string,
  CitationUnreadStateEntry
>;

export interface CitationCheckResult {
  baselineCreated: boolean;
  newWorkIds: string[];
  unreadWorkIds: string[];
  initializedAt: string;
  lastCheckedAt: string;
}

export interface CitationCheckUpdate {
  seedOpenAlexId: string;
  citingOpenAlexIds: string[];
  citingWorks?: Array<{
    id: string;
    publicationDate?: string | null;
    /** Passed to the tracker store. */
    facts?: WorkFacts;
  }>;
  item?: CitationSeedItem;
  totalCount?: number;
  expectedDoi?: string;
}

// 0.16.25 and earlier stored only OpenAlex's first 100-result page while
// retaining the complete totalCount. After cursor pagination was introduced,
// the omitted historical pages could otherwise be reported as new citations.
const COMPLETE_CITATION_PAGING_CUTOFF = "2026-08-17";

function legacyPaginationBaselineByCount(
  initializedAt: string,
  knownCount: number,
  totalCount: number,
  citingWorks: Array<{ id: string; publicationDate?: string | null }>,
): Set<string> {
  const initializedDate = initializedAt.slice(0, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(initializedDate) ||
    initializedDate >= COMPLETE_CITATION_PAGING_CUTOFF ||
    knownCount !== 100 ||
    totalCount <= 100
  ) {
    return new Set();
  }

  return new Set(
    citingWorks
      .filter(
        (work) =>
          /^\d{4}-\d{2}-\d{2}$/.test(work.publicationDate || "") &&
          work.publicationDate! < initializedDate,
      )
      .map((work) => normalizeWorkId(work.id)),
  );
}

function normalizeWorkId(openAlexWorkId: string): string {
  return openAlexWorkId.split("/").pop() || openAlexWorkId;
}

export function assertCitationHistoryReady(): void {
  requireTrackerRuntime();
}
export function getCitationStateItemIndex(): CitationStateItemIndex {
  return storeItemIndex();
}

/**
 * Reads only the state required by notifications and context-menu actions.
 * It does not copy the complete set of previously seen works.
 */
export function getCitationUnreadStateIndex(
  targets?: readonly { libraryID: number; key: string }[],
): CitationUnreadStateIndex {
  return storeUnreadIndex(targets);
}
export async function recordCitationChecks(
  updates: CitationCheckUpdate[],
  notifyUi = true,
): Promise<CitationCheckResult[]> {
  return recordStoreCitationChecks(updates, notifyUi);
}
export function getCitationStatusForItem(
  item: Zotero.Item,
): ItemCitationStatus | undefined {
  const summary = trackerSummary(item);
  return summary ? storeStatus(summary) : undefined;
}
export async function markCitationRead(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  return markStoreCitation(seedOpenAlexId, citingWorkId, target, true);
}
export async function markCitationUnread(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  return markStoreCitation(seedOpenAlexId, citingWorkId, target, false);
}
function storeStatus(summary: PaperSummary): ItemCitationStatus | undefined {
  // The badges, the column and the sidebar count from the summaries (design
  // 2), also for a paper whose seed is not known yet.
  if (!summary.seed && !summary.unreadCount) return undefined;
  return {
    seedOpenAlexId: summary.seed ?? "",
    totalCount: summary.lastCheck?.totalCount ?? summary.knownCount,
    unreadCount: summary.unreadCount,
    initializedAt: summary.startedAt ?? "",
    lastCheckedAt: summary.lastCheck?.at ?? summary.startedAt ?? "",
  };
}

/** The index of the last summaries it was built from: every view asks for it
 * on every change notice, also when no new summaries were read. It names
 * library IDs, and a group that joins again under a new one advances the
 * monitoring revision without new summaries. */
let storeIndex:
  | {
      summaries: readonly PaperSummary[];
      monitoring: number;
      index: CitationStateItemIndex;
    }
  | undefined;

function storeItemIndex(): CitationStateItemIndex {
  const summaries = trackerKnown(
    activeTrackerRuntime()?.projection.summaries(),
  );
  if (!summaries) return new Map();
  const monitoring = trackerMonitoringRevision();
  if (
    storeIndex?.summaries !== summaries ||
    storeIndex.monitoring !== monitoring
  )
    storeIndex = {
      summaries,
      monitoring,
      index: buildStoreItemIndex(summaries),
    };
  return storeIndex.index;
}

function buildStoreItemIndex(
  summaries: readonly PaperSummary[],
): CitationStateItemIndex {
  const index = new Map<string, CitationStateItemEntry>();
  for (const summary of summaries) {
    const status = storeStatus(summary);
    const target = trackerPathTarget(summary.path);
    if (!status || target?.kind !== "items") continue;
    index.set(citationStateItemIdentity(target.libraryID, target.key), {
      status,
      snapshot: {
        seedOpenAlexId: status.seedOpenAlexId,
        seenWorkIds: [],
        unreadWorkIds: [],
        initializedAt: status.initializedAt,
        lastCheckedAt: status.lastCheckedAt,
        totalCount: summary.lastCheck?.totalCount,
        zoteroItem: { libraryID: target.libraryID, key: target.key },
      },
    });
  }
  return index;
}

/** Papers with unread cards; the work IDs come from the cards on demand. */
function storeUnreadIndex(
  targets?: readonly { libraryID: number; key: string }[],
): CitationUnreadStateIndex {
  const wanted = targets?.length
    ? new Set(
        targets.map((target) =>
          citationStateItemIdentity(target.libraryID, target.key),
        ),
      )
    : undefined;
  const index = new Map<string, CitationUnreadStateEntry>();
  for (const summary of trackerKnown(
    activeTrackerRuntime()?.projection.summaries(),
  ) ?? []) {
    const status = storeStatus(summary);
    const target = trackerPathTarget(summary.path);
    if (!status || target?.kind !== "items") continue;
    const identity = citationStateItemIdentity(target.libraryID, target.key);
    if (wanted && !wanted.has(identity)) continue;
    index.set(identity, {
      seedOpenAlexId: status.seedOpenAlexId,
      unreadWorkIds: [],
      unreadCount: status.unreadCount,
      lastCheckedAt: status.lastCheckedAt,
      zoteroItem: { libraryID: target.libraryID, key: target.key },
    });
  }
  return index;
}

function storePath(target: CitationItemIdentity): string {
  const path = trackerItemPath(target.libraryID, target.key);
  if (!path)
    throw new CitationValidationError(
      "The library of this citation target is not available.",
    );
  return path;
}

async function markStoreCitation(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
  read: boolean,
): Promise<boolean> {
  const runtime = requireTrackerRuntime();
  const path = storePath(target);
  const seed = trackerSummary(target)?.seed;
  if (seed && seed !== normalizeWorkId(seedOpenAlexId))
    throw new CitationValidationError(
      "Citation item binding changed; the action was not applied.",
    );
  return runtime.mark({
    paper: path,
    work: normalizeWorkId(citingWorkId),
    read,
  });
}

/** A check whose response was incomplete, for a paper without a baseline: the
 * store takes no baseline from it, so nothing was recorded. The automatic
 * pass retries it with the failure backoff. */
export class IncompleteCitationCheckError extends Error {
  constructor() {
    super(
      "The citation check response was incomplete, so no baseline was recorded. It will be checked again.",
    );
    this.name = "IncompleteCitationCheckError";
  }
}

/** Throws when the paper of a fetched result no longer has the identity the
 * result was fetched for: its DOI changed, or the stored seed differs. */
function assertStoreCheckIdentity(
  update: CitationCheckUpdate,
  seed: string,
  stored: PaperSummary | undefined,
): void {
  if (update.expectedDoi !== undefined) {
    const currentItem = Zotero.Items.getByLibraryAndKey(
      update.item!.libraryID,
      update.item!.key,
    );
    if (
      !currentItem ||
      currentItem.deleted ||
      String(currentItem.getField("DOI") || "").trim() !== update.expectedDoi
    )
      throw new CitationValidationError(
        "The citation target changed while its check was running. The old result was not committed.",
      );
  }
  if (stored?.seed && stored.seed !== seed)
    throw new CitationValidationError(
      "Citation item binding changed; the old result was not committed.",
    );
}

async function recordStoreCitationChecks(
  updates: CitationCheckUpdate[],
  notifyUi: boolean,
): Promise<CitationCheckResult[]> {
  const runtime = requireTrackerRuntime();
  const bindings = new Map<string, string>();
  // Every result of the group is checked before anything is recorded, and
  // each again when its write is admitted, because earlier writes yield.
  const prepared = updates.map((update) => {
    if (!update.item)
      throw new CitationValidationError(
        "Citation check requires an explicit Zotero item.",
      );
    const seed = normalizeWorkId(update.seedOpenAlexId);
    const path = storePath(update.item);
    assertStoreCheckIdentity(update, seed, trackerSummary(update.item));
    const prior = bindings.get(path);
    if (prior && prior !== seed)
      throw new CitationValidationError(
        "Conflicting seeds in a citation check batch.",
      );
    bindings.set(path, seed);
    return { update, seed, path };
  });

  const results: CitationCheckResult[] = [];
  for (const { update, seed, path } of prepared) {
    const ids = [...new Set(update.citingOpenAlexIds.map(normalizeWorkId))];
    const facts = new Map(
      (update.citingWorks ?? []).flatMap((work) =>
        work.facts ? [[normalizeWorkId(work.id), work.facts] as const] : [],
      ),
    );
    const at = new Date().toISOString();
    const totalCount = update.totalCount ?? ids.length;
    // Complete only when the response is known to hold every work.
    const complete =
      update.totalCount !== undefined && ids.length >= totalCount;
    let initializedAt = at;
    let unreadWorkIds: string[] = [];
    const outcome = await runtime.recordCheck(
      {
        paper: path,
        seed,
        at,
        totalCount,
        complete,
        works: ids.map((id) => {
          const workFacts = facts.get(id);
          return workFacts ? { id, facts: workFacts } : { id };
        }),
      },
      {
        // What depends on the paper comes from the paper as stored when the
        // check is written, never from the projection (design P3).
        admit(stored) {
          assertStoreCheckIdentity(update, seed, stored);
          if (!stored?.startedAt) {
            if (!complete) throw new IncompleteCitationCheckError();
            return {};
          }
          initializedAt = stored.startedAt;
          // The paging exception of 0.16.25 and earlier, from the counts.
          const quiet = legacyPaginationBaselineByCount(
            stored.startedAt,
            stored.knownCount - stored.unreadCount,
            stored.lastCheck?.totalCount ?? stored.knownCount,
            update.citingWorks ?? [],
          );
          return quiet.size ? { quiet: [...quiet] } : {};
        },
        recorded(cards) {
          unreadWorkIds = cards
            .filter((card) => card.unread)
            .map((card) => card.work);
        },
      },
    );
    const unread = new Set(unreadWorkIds);
    results.push({
      baselineCreated: outcome.baselineCreated,
      // Notifications count new unread cards, not new relationships.
      newWorkIds: outcome.newWorks.filter((work) => unread.has(work)),
      unreadWorkIds,
      initializedAt,
      lastCheckedAt: at,
    });
  }
  if (notifyUi && prepared.length)
    notifyCitationUiChanged({
      kind: "citations",
      targets: prepared.map(({ update }) => ({
        libraryID: update.item!.libraryID,
        key: update.item!.key,
      })),
    });
  return results;
}
