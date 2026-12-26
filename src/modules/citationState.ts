import {
  parseItemCitationState,
  emptyItemCitationState,
  assertCitationWritesReady,
  citationStateItemIdentity,
  type ItemCitationState,
  type CitationItemIdentity,
} from "./itemCitationState";
export { citationStateItemIdentity } from "./itemCitationState";
import {
  readLocalStateComponent,
  runSerializedLocalStateMutation,
} from "./localStateAccess";
import { prepareCanonicalCitationStatesV2 as prepareCanonicalCitationStates } from "./syncCanonicalStateV2";
import { commitSyncStatePreferences } from "./syncStateTransaction";
import { LocalStateValidationError } from "./localStateValidation";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import type { PaperSummary, WorkFacts } from "./trackerStore/contract";
import {
  activeTrackerRuntime,
  requireTrackerRuntime,
  trackerItemPath,
  trackerKnown,
  trackerMonitoringRevision,
  trackerPathTarget,
  trackerStoreEnabled,
  trackerSummary,
} from "./trackerStoreAccess";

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

export interface UnreadCitationGroup {
  seedOpenAlexId: string;
  zoteroItem?: CitationSeedItem;
  unreadWorkIds: string[];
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
  /** Under the tracker store switch: the count, while `unreadWorkIds` stays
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

// This version belongs to the machine-local preference payload. It is
// intentionally independent from the hosted synchronization schema version.
type LocalCitationStateV1 = ItemCitationState;

// A read card is retained only in the current window session. Keep the exact
// item scope of its last read here so its temporary Unread action reverses
// that read without alerting other, previously read relationships.
type CitationReadScope = CitationItemIdentity & { seedOpenAlexId: string };
const recentReadScopes = new Map<string, CitationReadScope[]>();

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
    /** Passed to the tracker store under its switch; otherwise unused. */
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

export function legacyPaginationBaselineWorkIds(
  initializedAt: string,
  seenWorkIds: string[],
  unreadWorkIds: string[],
  totalCount: number | undefined,
  citingWorks: Array<{ id: string; publicationDate?: string | null }>,
): Set<string> {
  return legacyPaginationBaselineByCount(
    initializedAt,
    seenWorkIds.length - unreadWorkIds.length,
    totalCount ?? seenWorkIds.length,
    citingWorks,
  );
}

/** The same rule from counts alone, as the tracker store keeps them. */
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

function emptyState(): LocalCitationStateV1 {
  return emptyItemCitationState();
}

let lastLoggedInvalidCitationState: string | undefined;
let cachedCitationStateContent: string | undefined;
let cachedCitationState: LocalCitationStateV1 | undefined;
let cachedCitationItemIndex: CitationStateItemIndex | undefined;

function readState(forMutation = false): LocalCitationStateV1 {
  const storedState = readLocalStateComponent("citationState");
  if (
    !forMutation &&
    storedState === cachedCitationStateContent &&
    cachedCitationState
  ) {
    return cachedCitationState;
  }
  if (!storedState) {
    const state = emptyState();
    if (!forMutation) {
      cachedCitationStateContent = storedState;
      cachedCitationState = state;
      cachedCitationItemIndex = undefined;
    }
    return state;
  }

  try {
    const parsed = parseItemCitationState(storedState);
    lastLoggedInvalidCitationState = undefined;
    if (!forMutation) {
      cachedCitationStateContent = storedState;
      cachedCitationState = parsed;
      cachedCitationItemIndex = undefined;
    }
    return parsed;
  } catch (error) {
    if (lastLoggedInvalidCitationState !== storedState) {
      Zotero.logError(error as Error);
      lastLoggedInvalidCitationState = storedState;
    }
    if (forMutation) {
      throw new LocalStateValidationError(
        "Local citation state is damaged and was not overwritten. Restore a valid canonical v2 snapshot before changing citation state.",
        { cause: error },
      );
    }
    const state = emptyState();
    cachedCitationStateContent = storedState;
    cachedCitationState = state;
    cachedCitationItemIndex = undefined;
    return state;
  }
}

function normalizeWorkId(openAlexWorkId: string): string {
  return openAlexWorkId.split("/").pop() || openAlexWorkId;
}

export function citationHistoryRecoveryPending(): boolean {
  if (trackerStoreEnabled()) return false;
  return readState().recoveryPending;
}

export function assertCitationHistoryReady(): void {
  if (trackerStoreEnabled()) {
    requireTrackerRuntime();
    return;
  }
  assertCitationWritesReady(readState(true));
}

/**
 * Materializes the item-facing citation state once for views that render many
 * monitored papers. This avoids reparsing the complete preference payload and
 * rescanning every seed for each row and detail lookup.
 */
function getCachedCitationStateItemIndex(): CitationStateItemIndex {
  const state = readState();
  if (cachedCitationItemIndex) return cachedCitationItemIndex;
  const index = new Map<string, CitationStateItemEntry>();
  for (const [seedOpenAlexId, seed] of Object.values(state.items).map(
    (seed) => [seed.seedOpenAlexId, seed] as const,
  )) {
    if (!seed.zoteroItem) continue;
    const identity = citationStateItemIdentity(
      seed.zoteroItem.libraryID,
      seed.zoteroItem.key,
    );
    const previous = index.get(identity);
    if (
      previous &&
      previous.status.lastCheckedAt.localeCompare(seed.lastCheckedAt) > 0
    ) {
      continue;
    }
    const snapshot: CitationStateSyncSnapshot = {
      seedOpenAlexId,
      seenWorkIds: [...seed.seenWorkIds],
      unreadWorkIds: [...(seed.unreadWorkIds || [])],
      initializedAt: seed.initializedAt,
      lastCheckedAt: seed.lastCheckedAt,
      totalCount: seed.totalCount,
      zoteroItem: {
        libraryID: seed.zoteroItem.libraryID,
        key: seed.zoteroItem.key,
      },
    };
    index.set(identity, {
      status: {
        seedOpenAlexId,
        totalCount: seed.totalCount ?? seed.seenWorkIds.length,
        unreadCount: seed.unreadWorkIds?.length || 0,
        initializedAt: seed.initializedAt,
        lastCheckedAt: seed.lastCheckedAt,
      },
      snapshot,
    });
  }
  cachedCitationItemIndex = index;
  return cachedCitationItemIndex;
}

/**
 * Every seed that still has unread citations. No interface reads this: the
 * Center works from the item index and the collection tree from its own
 * contributions. It is kept because it is how this module's suite observes
 * unread state across a whole check, mark-read and migration sequence —
 * one read of the same state those paths mutate.
 */
export function getUnreadCitationGroups(): UnreadCitationGroup[] {
  const state = readState();

  return Object.values(state.items)
    .map((seed) => [seed.seedOpenAlexId, seed] as const)
    .filter(([, seed]) => Boolean(seed.unreadWorkIds?.length))
    .map(([seedOpenAlexId, seed]) => ({
      seedOpenAlexId,
      zoteroItem: seed.zoteroItem ? { ...seed.zoteroItem } : undefined,
      unreadWorkIds: [...(seed.unreadWorkIds || [])],
      lastCheckedAt: seed.lastCheckedAt,
    }));
}

export function getCitationStateItemIndex(): CitationStateItemIndex {
  if (trackerStoreEnabled()) return storeItemIndex();
  return new Map(
    [...getCachedCitationStateItemIndex()].map(([identity, entry]) => [
      identity,
      {
        status: { ...entry.status },
        snapshot: {
          ...entry.snapshot,
          seenWorkIds: [...entry.snapshot.seenWorkIds],
          unreadWorkIds: [...entry.snapshot.unreadWorkIds],
          ...(entry.snapshot.zoteroItem
            ? { zoteroItem: { ...entry.snapshot.zoteroItem } }
            : {}),
        },
      },
    ]),
  );
}

/**
 * Reads only the state required by notifications and context-menu actions.
 * Unlike the sync snapshot API, this never copies the potentially large
 * complete seen-work baseline.
 */
export function getCitationUnreadStateIndex(
  targets?: readonly { libraryID: number; key: string }[],
): CitationUnreadStateIndex {
  if (trackerStoreEnabled()) return storeUnreadIndex(targets);
  const targetIdentities = targets?.length
    ? new Set(
        targets.map((target) =>
          citationStateItemIdentity(target.libraryID, target.key),
        ),
      )
    : undefined;
  const state = readState();
  const index = new Map<string, CitationUnreadStateEntry>();
  for (const [seedOpenAlexId, seed] of Object.values(state.items).map(
    (seed) => [seed.seedOpenAlexId, seed] as const,
  )) {
    if (!seed.zoteroItem) continue;
    const identity = citationStateItemIdentity(
      seed.zoteroItem.libraryID,
      seed.zoteroItem.key,
    );
    if (targetIdentities && !targetIdentities.has(identity)) continue;
    const previous = index.get(identity);
    if (previous && previous.lastCheckedAt > seed.lastCheckedAt) continue;
    index.set(identity, {
      seedOpenAlexId,
      unreadWorkIds: [...(seed.unreadWorkIds || [])],
      lastCheckedAt: seed.lastCheckedAt,
      zoteroItem: {
        libraryID: seed.zoteroItem.libraryID,
        key: seed.zoteroItem.key,
      },
    });
  }
  return index;
}

/**
 * Records completed citation checks; several at once take one local
 * transaction and one canonical-v2 rebuild. Every check of the plugin records
 * its paper alone, as soon as it is fetched, so that its number stands at once.
 */
export async function recordCitationChecks(
  updates: CitationCheckUpdate[],
  notifyUi = true,
): Promise<CitationCheckResult[]> {
  if (trackerStoreEnabled())
    return recordStoreCitationChecks(updates, notifyUi);
  return runSerializedLocalStateMutation(() =>
    recordCitationChecksNow(updates, notifyUi),
  );
}

async function recordCitationChecksNow(
  updates: CitationCheckUpdate[],
  notifyUi: boolean,
): Promise<CitationCheckResult[]> {
  if (!updates.length) return [];
  const state = readState(true);
  assertCitationWritesReady(state);
  const now = new Date().toISOString();
  const changedItemIds = new Set<string>();
  const batchBindings = new Map<string, string>();
  const changedTargets = new Map<string, { libraryID: number; key: string }>();
  const results = updates.map((update) => {
    const seedId = normalizeWorkId(update.seedOpenAlexId);
    if (!update.item)
      throw new LocalStateValidationError(
        "Citation check requires an explicit Zotero item.",
      );
    const identity = citationStateItemIdentity(
      update.item.libraryID,
      update.item.key,
    );
    if (update.expectedDoi !== undefined) {
      const currentItem = Zotero.Items.getByLibraryAndKey(
        update.item.libraryID,
        update.item.key,
      );
      if (
        !currentItem ||
        currentItem.deleted ||
        String(currentItem.getField("DOI") || "").trim() !== update.expectedDoi
      )
        throw new LocalStateValidationError(
          "The citation target changed while its check was running. The old result was not committed.",
        );
    }
    const priorBinding = batchBindings.get(identity);
    if (priorBinding && priorBinding !== seedId)
      throw new LocalStateValidationError(
        "Conflicting seeds in a citation check batch.",
      );
    batchBindings.set(identity, seedId);
    const previous = state.items[identity];
    if (previous && previous.seedOpenAlexId !== seedId)
      throw new LocalStateValidationError(
        "Citation item binding changed; the old result was not committed.",
      );
    const currentIds = update.citingOpenAlexIds.map(normalizeWorkId);
    const previouslySeen = new Set(previous?.seenWorkIds || []);
    const legacyBaselineIds = previous
      ? legacyPaginationBaselineWorkIds(
          previous.initializedAt,
          previous.seenWorkIds,
          previous.unreadWorkIds || [],
          previous.totalCount,
          update.citingWorks || [],
        )
      : new Set<string>();
    const newWorkIds = previous
      ? currentIds.filter(
          (workId) =>
            !previouslySeen.has(workId) && !legacyBaselineIds.has(workId),
        )
      : [];
    // A completed check is the current citation set. An unread work that has
    // disappeared from it must not leave a paper stuck in the Unread sidebar
    // with no corresponding result card to acknowledge.
    const currentSet = new Set(currentIds);
    const unreadWorkIds = previous
      ? Array.from(
          new Set([...(previous.unreadWorkIds || []), ...newWorkIds]),
        ).filter(
          (workId) => currentSet.has(workId) && !legacyBaselineIds.has(workId),
        )
      : [];

    state.items[identity] = {
      seedOpenAlexId: seedId,
      seenWorkIds: Array.from(
        new Set([...(previous?.seenWorkIds || []), ...currentIds]),
      ),
      unreadWorkIds,
      initializedAt: previous?.initializedAt || now,
      lastCheckedAt: now,
      totalCount: update.totalCount ?? previous?.totalCount,
      zoteroItem: update.item,
    };
    changedItemIds.add(identity);
    const changedItem = state.items[identity].zoteroItem;
    if (changedItem) {
      changedTargets.set(
        citationStateItemIdentity(changedItem.libraryID, changedItem.key),
        { libraryID: changedItem.libraryID, key: changedItem.key },
      );
    }

    return {
      baselineCreated: !previous,
      newWorkIds,
      unreadWorkIds,
      initializedAt: state.items[identity].initializedAt,
      lastCheckedAt: now,
    };
  });

  await commitSyncStatePreferences(
    { citationState: JSON.stringify(state) },
    prepareCanonicalCitationStates(
      [...changedItemIds].map((identity) => [
        state.items[identity].seedOpenAlexId,
        state.items[identity],
      ]),
    ),
    undefined,
    notifyUi
      ? {
          kind: "citations",
          targets: [...changedTargets.values()],
        }
      : false,
  );
  return results;
}

export function getCitationStatusForItem(
  item: Zotero.Item,
): ItemCitationStatus | undefined {
  if (trackerStoreEnabled()) {
    const summary = trackerSummary(item);
    return summary ? storeStatus(summary) : undefined;
  }
  const status = getCachedCitationStateItemIndex().get(
    citationStateItemIdentity(item.libraryID, item.key),
  )?.status;
  return status ? { ...status } : undefined;
}

export function getCitationStateSyncSnapshots(): CitationStateSyncSnapshot[] {
  if (trackerStoreEnabled()) return [];
  const state = readState();
  return Object.values(state.items)
    .map((seed) => [seed.seedOpenAlexId, seed] as const)
    .map(([seedOpenAlexId, seed]) => ({
      seedOpenAlexId,
      seenWorkIds: [...seed.seenWorkIds],
      unreadWorkIds: [...(seed.unreadWorkIds || [])],
      initializedAt: seed.initializedAt,
      lastCheckedAt: seed.lastCheckedAt,
      totalCount: seed.totalCount,
      zoteroItem: seed.zoteroItem
        ? {
            libraryID: seed.zoteroItem.libraryID,
            key: seed.zoteroItem.key,
          }
        : undefined,
    }));
}

export async function markCitationRead(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  if (trackerStoreEnabled())
    return markStoreCitation(seedOpenAlexId, citingWorkId, target, true);
  return runSerializedLocalStateMutation(() =>
    markCitationReadNow(seedOpenAlexId, citingWorkId, target),
  );
}

export function canUndoCitationRead(
  citingWorkId: string,
  target: CitationItemIdentity,
): boolean {
  // Session undo is gone under the tracker store switch: Mark as Unread is
  // offered on every listed alert that counts as read.
  if (trackerStoreEnabled()) return false;
  const workId = normalizeWorkId(citingWorkId);
  return Boolean(
    recentReadScopes
      .get(workId)
      ?.some(
        (item) =>
          item.libraryID === target.libraryID && item.key === target.key,
      ),
  );
}

export async function markCitationUnread(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  if (trackerStoreEnabled())
    return markStoreCitation(seedOpenAlexId, citingWorkId, target, false);
  return runSerializedLocalStateMutation(() =>
    markCitationUnreadNow(seedOpenAlexId, citingWorkId, target),
  );
}

async function markCitationUnreadNow(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  const state = readState(true);
  assertCitationWritesReady(state);
  const seedId = normalizeWorkId(seedOpenAlexId);
  const workId = normalizeWorkId(citingWorkId);
  const targetIdentity = citationStateItemIdentity(
    target.libraryID,
    target.key,
  );
  const seed = state.items[targetIdentity];
  if (seed && seed.seedOpenAlexId !== seedId)
    throw new LocalStateValidationError(
      "Citation item binding changed; unread action was not applied.",
    );
  if (
    !seed?.seenWorkIds.includes(workId) ||
    seed.unreadWorkIds?.includes(workId)
  )
    return false;
  const scope = recentReadScopes.get(workId);
  if (
    !scope?.some(
      (item) =>
        citationStateItemIdentity(item.libraryID, item.key) === targetIdentity,
    )
  )
    return false;
  const changed = scope
    .map((item) => {
      const current =
        state.items[citationStateItemIdentity(item.libraryID, item.key)];
      return current?.seedOpenAlexId === item.seedOpenAlexId
        ? current
        : undefined;
    })
    .filter(
      (item): item is NonNullable<typeof item> =>
        Boolean(item?.seenWorkIds.includes(workId)) &&
        !item?.unreadWorkIds?.includes(workId),
    );
  if (!changed.length) return false;
  for (const item of changed)
    item.unreadWorkIds = [...(item.unreadWorkIds || []), workId];
  await commitSyncStatePreferences(
    { citationState: JSON.stringify(state) },
    prepareCanonicalCitationStates(
      changed.map((item) => [item.seedOpenAlexId, item]),
    ),
    undefined,
    {
      kind: "view-status",
      targets: changed.map((item) => ({
        libraryID: item.zoteroItem.libraryID,
        key: item.zoteroItem.key,
      })),
    },
  );
  recentReadScopes.delete(workId);
  return true;
}

async function markCitationReadNow(
  seedOpenAlexId: string,
  citingWorkId: string,
  target: CitationItemIdentity,
): Promise<boolean> {
  const state = readState(true);
  assertCitationWritesReady(state);
  const seedId = normalizeWorkId(seedOpenAlexId);
  const workId = normalizeWorkId(citingWorkId);
  const seed =
    state.items[citationStateItemIdentity(target.libraryID, target.key)];
  if (seed && seed.seedOpenAlexId !== seedId)
    throw new LocalStateValidationError(
      "Citation item binding changed; read action was not applied.",
    );
  // A delayed click must still belong to an unread alert on its origin item.
  // Otherwise it could acknowledge a relationship discovered elsewhere after
  // this item's alert was already read.
  if (!seed?.unreadWorkIds?.includes(workId)) return false;

  // One read action acknowledges every currently known alert for this citing
  // work. The per-item seen baselines stay independent, so a relationship
  // discovered by a later check can still become unread.
  const changed = Object.values(state.items).filter((item) =>
    item.unreadWorkIds?.includes(workId),
  );
  if (!changed.length) return false;
  for (const item of changed)
    item.unreadWorkIds = item.unreadWorkIds!.filter(
      (candidate) => candidate !== workId,
    );
  const previousScope = recentReadScopes.get(workId);
  recentReadScopes.set(
    workId,
    changed.map((item) => ({
      libraryID: item.zoteroItem.libraryID,
      key: item.zoteroItem.key,
      seedOpenAlexId: item.seedOpenAlexId,
    })),
  );
  try {
    await commitSyncStatePreferences(
      { citationState: JSON.stringify(state) },
      prepareCanonicalCitationStates(
        changed.map((item) => [item.seedOpenAlexId, item]),
      ),
      undefined,
      {
        kind: "view-status",
        targets: changed.map((item) => ({
          libraryID: item.zoteroItem.libraryID,
          key: item.zoteroItem.key,
        })),
      },
    );
  } catch (error) {
    if (previousScope) recentReadScopes.set(workId, previousScope);
    else recentReadScopes.delete(workId);
    throw error;
  }
  return true;
}

// With the tracker store switch on, the functions above answer from the
// store's projection and write through its runtime, one `recordCheck` per
// paper and one `mark` per click. The seen and unread work lists are not
// held in memory; a view reads the cards of a paper when it needs them.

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
    throw new LocalStateValidationError(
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
    throw new LocalStateValidationError(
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
      throw new LocalStateValidationError(
        "The citation target changed while its check was running. The old result was not committed.",
      );
  }
  if (stored?.seed && stored.seed !== seed)
    throw new LocalStateValidationError(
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
      throw new LocalStateValidationError(
        "Citation check requires an explicit Zotero item.",
      );
    const seed = normalizeWorkId(update.seedOpenAlexId);
    const path = storePath(update.item);
    assertStoreCheckIdentity(update, seed, trackerSummary(update.item));
    const prior = bindings.get(path);
    if (prior && prior !== seed)
      throw new LocalStateValidationError(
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
