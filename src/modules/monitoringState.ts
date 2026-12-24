import {
  monitoringProjectionActive,
  requestMonitoringProjection,
} from "./monitoringProjection";
import {
  readLocalStateComponent,
  localStateRuntimeEpoch,
  runSerializedLocalStateMutation,
} from "./localStateAccess";
import {
  prepareCanonicalTargetMutationByReferenceV2 as prepareCanonicalTargetMutationByReference,
  prepareCanonicalTargetMutationsV2 as prepareCanonicalTargetMutations,
  type PreparedCanonicalStateUpdateV2,
} from "./syncCanonicalStateV2";
import { commitSyncStatePreferences } from "./syncStateTransaction";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import type { MonitoringRefreshScope } from "./monitoringRefresh";
import {
  LocalStateValidationError,
  parseLocalMonitoringPreference,
  type LocalMonitoredCollectionEntry,
  type LocalMonitoredPaperEntry,
} from "./localStateValidation";
import type { ObjectPath } from "./trackerStore/contract";

import {
  activeTrackerRuntime,
  requireTrackerRuntime,
  TrackerStoreUnresolvedTargetsError,
  trackerCollectionPath,
  trackerItemPath,
  trackerKnown,
  trackerMonitoringRevision,
  trackerPathTarget,
  trackerStoreEnabled,
  trackerSummary,
} from "./trackerStoreAccess";

export { refreshMonitoringIndicators } from "./monitoringRefresh";

export interface MonitoredPaperRecord {
  key: string;
  title: string;
  monitored: boolean;
  modifiedAt: string;
}

export interface MonitoredCollectionRecord {
  key: string;
  name: string;
  monitored: boolean;
  modifiedAt: string;
}

export interface MonitoredPaperRef extends MonitoredPaperRecord {
  libraryID: number;
}

export interface MonitoredCollectionRef extends MonitoredCollectionRecord {
  libraryID: number;
}

// This version belongs to the machine-local preference payload. It is
// intentionally independent from the hosted synchronization schema version.
interface LocalMonitoringStateV1 {
  version: 1;
  papers: Record<string, MonitoredPaperRecord>;
  collections: Record<string, MonitoredCollectionRecord>;
}

type LocalPaper = LocalMonitoredPaperEntry;
type LocalCollection = LocalMonitoredCollectionEntry;

let stateCache = new Map<number, LocalMonitoringStateV1>();
let cachedPapers: string | undefined;
let cachedCollections: string | undefined;
let cachedRuntimeEpoch = -1;
let monitoringStateCorruption: Error | undefined;
let monitoringStateRevision = 0;

function emptyState(): LocalMonitoringStateV1 {
  return { version: 1, papers: {}, collections: {} };
}

function stateForLibraryIn(
  states: Map<number, LocalMonitoringStateV1>,
  libraryID: number,
): LocalMonitoringStateV1 {
  let state = states.get(libraryID);
  if (!state) {
    state = emptyState();
    states.set(libraryID, state);
  }
  return state;
}

function stateForLibrary(libraryID: number): LocalMonitoringStateV1 {
  ensureMonitoringState();
  return stateForLibraryIn(stateCache, libraryID);
}

function cloneStateCache(): Map<number, LocalMonitoringStateV1> {
  ensureMonitoringState();
  return new Map(
    [...stateCache].map(([libraryID, state]) => [
      libraryID,
      {
        version: 1 as const,
        papers: Object.fromEntries(
          Object.entries(state.papers).map(([key, record]) => [
            key,
            { ...record },
          ]),
        ),
        collections: Object.fromEntries(
          Object.entries(state.collections).map(([key, record]) => [
            key,
            { ...record },
          ]),
        ),
      },
    ]),
  );
}

function ensureMonitoringState(): void {
  const papersContent = readLocalStateComponent("monitoredPapers");
  const collectionsContent = readLocalStateComponent("monitoredCollections");
  if (
    cachedRuntimeEpoch === localStateRuntimeEpoch() &&
    papersContent === cachedPapers &&
    collectionsContent === cachedCollections
  )
    return;
  const candidate = new Map<number, LocalMonitoringStateV1>();
  try {
    const papers = papersContent
      ? parseLocalMonitoringPreference(papersContent, "papers")
      : [];
    const collections = collectionsContent
      ? parseLocalMonitoringPreference(collectionsContent, "collections")
      : [];
    for (const paper of papers) {
      stateForLibraryIn(candidate, paper.libraryID).papers[paper.key] = {
        key: paper.key,
        title: paper.title,
        monitored: true,
        modifiedAt: paper.addedAt,
      };
    }
    for (const collection of collections) {
      stateForLibraryIn(candidate, collection.libraryID).collections[
        collection.key
      ] = {
        key: collection.key,
        name: collection.name,
        monitored: true,
        modifiedAt: collection.addedAt,
      };
    }
  } catch (error) {
    monitoringStateCorruption = error as Error;
    throw new LocalStateValidationError(
      "Local monitoring state is damaged and was not overwritten. Restore a valid canonical v2 snapshot before changing monitoring state.",
      { cause: error },
    );
  }
  stateCache = candidate;
  cachedPapers = papersContent;
  cachedCollections = collectionsContent;
  cachedRuntimeEpoch = localStateRuntimeEpoch();
  monitoringStateCorruption = undefined;
  monitoringStateRevision += 1;
}

function localStatePreferenceValues(
  states: Map<number, LocalMonitoringStateV1> = stateCache,
): { monitoredPapers: string; monitoredCollections: string } {
  const papers: LocalPaper[] = [];
  const collections: LocalCollection[] = [];

  for (const [libraryID, state] of states) {
    for (const record of Object.values(state.papers)) {
      if (!record.monitored) continue;
      papers.push({
        libraryID,
        key: record.key,
        title: record.title,
        addedAt: record.modifiedAt,
      });
    }
    for (const record of Object.values(state.collections)) {
      if (!record.monitored) continue;
      collections.push({
        libraryID,
        key: record.key,
        name: record.name,
        addedAt: record.modifiedAt,
      });
    }
  }

  return {
    monitoredPapers: JSON.stringify({ papers }),
    monitoredCollections: JSON.stringify({ collections }),
  };
}

async function commitMonitoringState(
  states: Map<number, LocalMonitoringStateV1>,
  canonicalContent: PreparedCanonicalStateUpdateV2 | undefined,
): Promise<void> {
  if (monitoringStateCorruption) {
    throw new LocalStateValidationError(
      "Local monitoring state is damaged and was not overwritten. Restore a valid canonical v2 snapshot before changing monitoring state.",
      { cause: monitoringStateCorruption },
    );
  }
  const refreshScope = changedMonitoringScope(stateCache, states);
  await commitSyncStatePreferences(
    localStatePreferenceValues(states),
    canonicalContent,
    undefined,
    undefined,
    false,
  );
  ensureMonitoringState();
  requestMonitoringProjection(
    false,
    false,
    undefined,
    refreshScope.collections.length ? [] : refreshScope.papers,
  );
  if (!monitoringProjectionActive())
    notifyCitationUiChanged({
      kind: "monitoring",
      ...(refreshScope.papers.length ? { targets: refreshScope.papers } : {}),
    });
}

function changedMonitoringScope(
  previous: Map<number, LocalMonitoringStateV1>,
  next: Map<number, LocalMonitoringStateV1>,
): MonitoringRefreshScope {
  const papers: MonitoringRefreshScope["papers"] = [];
  const collections: MonitoringRefreshScope["collections"] = [];
  for (const libraryID of new Set([...previous.keys(), ...next.keys()])) {
    const previousState = previous.get(libraryID) || emptyState();
    const nextState = next.get(libraryID) || emptyState();
    for (const key of new Set([
      ...Object.keys(previousState.papers),
      ...Object.keys(nextState.papers),
    ])) {
      if (
        Boolean(previousState.papers[key]?.monitored) !==
        Boolean(nextState.papers[key]?.monitored)
      ) {
        papers.push({ libraryID, key });
      }
    }
    for (const key of new Set([
      ...Object.keys(previousState.collections),
      ...Object.keys(nextState.collections),
    ])) {
      if (
        Boolean(previousState.collections[key]?.monitored) !==
        Boolean(nextState.collections[key]?.monitored)
      ) {
        collections.push({ libraryID, key });
      }
    }
  }
  return { papers, collections };
}

export async function initializeMonitoringState(): Promise<void> {
  reloadMonitoringState();
}

export function reloadMonitoringState(): void {
  if (trackerStoreEnabled()) return;
  cachedPapers = undefined;
  cachedCollections = undefined;
  ensureMonitoringState();
}

export function getMonitoringStateRevision(): number {
  if (trackerStoreEnabled()) return trackerMonitoringRevision();
  ensureMonitoringState();
  return monitoringStateRevision;
}

export function isPaperDirectlyMonitored(item: Zotero.Item): boolean {
  if (trackerStoreEnabled()) return Boolean(trackerSummary(item)?.monitored);
  return Boolean(stateForLibrary(item.libraryID).papers[item.key]?.monitored);
}

export function isCollectionDirectlyMonitored(
  collection: Zotero.Collection,
): boolean {
  if (trackerStoreEnabled()) {
    const path = trackerCollectionPath(collection.libraryID, collection.key);
    return Boolean(
      path &&
      trackerKnown(activeTrackerRuntime()?.projection.collections())?.some(
        (entry) => entry.path === path && entry.monitored,
      ),
    );
  }
  return Boolean(
    stateForLibrary(collection.libraryID).collections[collection.key]
      ?.monitored,
  );
}

/** Told what a command changed, unless that is nothing, once it is stored;
 * `covered` are the changed papers that a collection rule covers as well. */
export type ReportPaperChange = (
  changed: Zotero.Item[],
  covered: ReadonlySet<Zotero.Item>,
) => void;

/**
 * The papers of a command's selection whose own rule it changes, by the rules
 * found when its turn comes. Of several papers to monitor, those a collection
 * rule covers already stay as they are; a single one is monitored
 * independently. `isCollectionRule` is undefined when there is no such rule.
 */
function paperChange(
  items: readonly Zotero.Item[],
  monitored: boolean,
  isDirect: (item: Zotero.Item) => boolean,
  isCollectionRule: ((libraryID: number, key: string) => boolean) | undefined,
): { changed: Zotero.Item[]; covered: Set<Zotero.Item> } {
  const covered = new Set<Zotero.Item>();
  const changed = items.filter((item) => {
    if (isDirect(item) === monitored) return false;
    if (!isCollectionRule || !coveredByCollection(item, isCollectionRule))
      return true;
    if (monitored && items.length > 1) return false;
    covered.add(item);
    return true;
  });
  return { changed, covered };
}

function coveredByCollection(
  item: Zotero.Item,
  isCollectionRule: (libraryID: number, key: string) => boolean,
): boolean {
  return item.getCollections().some((collectionID) => {
    let collection = Zotero.Collections.get(collectionID);
    while (collection && !collection.deleted) {
      if (isCollectionRule(collection.libraryID, collection.key)) return true;
      if (!collection.parentID) return false;
      collection = Zotero.Collections.get(collection.parentID);
    }
    return false;
  });
}

export async function setPapersMonitored(
  items: Zotero.Item[],
  monitored: boolean,
  report?: ReportPaperChange,
): Promise<number> {
  const papers = items.filter(
    (item) => typeof item.isRegularItem !== "function" || item.isRegularItem(),
  );
  const { changed, covered } = trackerStoreEnabled()
    ? await setStorePapersMonitored(papers, monitored)
    : await runSerializedLocalStateMutation(() =>
        setPapersMonitoredNow(papers, monitored),
      );
  if (changed.length) report?.(changed, covered);
  return changed.length;
}

async function setPapersMonitoredNow(
  items: Zotero.Item[],
  monitored: boolean,
): Promise<ReturnType<typeof paperChange>> {
  const nextStates = cloneStateCache();
  const modifiedAt = new Date().toISOString();
  const change = paperChange(
    items,
    monitored,
    (item) =>
      Boolean(
        stateForLibraryIn(nextStates, item.libraryID).papers[item.key]
          ?.monitored,
      ),
    getMonitoredCollectionRefs().length
      ? (libraryID, key) =>
          Boolean(
            stateForLibraryIn(nextStates, libraryID).collections[key]
              ?.monitored,
          )
      : undefined,
  );
  const { changed } = change;

  for (const item of changed) {
    const state = stateForLibraryIn(nextStates, item.libraryID);
    if (monitored) {
      state.papers[item.key] = {
        key: item.key,
        title: item.getDisplayTitle(),
        monitored: true,
        modifiedAt,
      };
    } else {
      delete state.papers[item.key];
    }
  }

  if (changed.length) {
    await commitMonitoringState(
      nextStates,
      prepareCanonicalTargetMutations("paper", changed, monitored),
    );
  }
  return change;
}

export async function setCollectionsMonitored(
  collections: Zotero.Collection[],
  monitored: boolean,
  report?: (changed: Zotero.Collection[]) => void,
): Promise<number> {
  const changed = trackerStoreEnabled()
    ? await setStoreCollectionsMonitored(collections, monitored)
    : await runSerializedLocalStateMutation(() =>
        setCollectionsMonitoredNow(collections, monitored),
      );
  if (changed.length) report?.(changed);
  return changed.length;
}

async function setCollectionsMonitoredNow(
  collections: Zotero.Collection[],
  monitored: boolean,
): Promise<Zotero.Collection[]> {
  const nextStates = cloneStateCache();
  const changed: Zotero.Collection[] = [];
  const modifiedAt = new Date().toISOString();

  for (const collection of collections) {
    const state = stateForLibraryIn(nextStates, collection.libraryID);
    const current = Boolean(state.collections[collection.key]?.monitored);
    if (current === monitored) continue;

    if (monitored) {
      state.collections[collection.key] = {
        key: collection.key,
        name: collection.name,
        monitored: true,
        modifiedAt,
      };
    } else {
      delete state.collections[collection.key];
    }
    changed.push(collection);
  }

  if (changed.length) {
    await commitMonitoringState(
      nextStates,
      prepareCanonicalTargetMutations("collection", changed, monitored),
    );
  }
  return changed;
}

export function getMonitoredPaperRefs(): MonitoredPaperRef[] {
  if (trackerStoreEnabled()) return storePaperRefs();
  ensureMonitoringState();
  const papers: MonitoredPaperRef[] = [];
  for (const [libraryID, state] of stateCache) {
    for (const record of Object.values(state.papers)) {
      if (record.monitored) papers.push({ libraryID, ...record });
    }
  }
  return papers;
}

export function getMonitoredCollectionRefs(): MonitoredCollectionRef[] {
  if (trackerStoreEnabled()) return storeCollectionRefs();
  ensureMonitoringState();
  const collections: MonitoredCollectionRef[] = [];
  for (const [libraryID, state] of stateCache) {
    for (const record of Object.values(state.collections)) {
      if (record.monitored) collections.push({ libraryID, ...record });
    }
  }
  return collections;
}

/** Drops a monitored paper's reference. Nothing calls this: the collection
 * observer tombstones a permanently deleted monitored collection, but no
 * observer watches for a permanently deleted monitored paper, so a paper's
 * reference outlives its item. Kept because it is the mechanism such an
 * observer would use, not because a caller was lost. */
export async function removeMonitoredPaperRef(
  libraryID: number,
  key: string,
): Promise<void> {
  if (trackerStoreEnabled()) {
    const path = trackerItemPath(libraryID, key);
    if (!path) return;
    await requireTrackerRuntime().write({
      papers: [{ path, monitored: false }],
    });
    return;
  }
  return runSerializedLocalStateMutation(() =>
    removeMonitoredPaperRefNow(libraryID, key),
  );
}

async function removeMonitoredPaperRefNow(
  libraryID: number,
  key: string,
): Promise<void> {
  const nextStates = cloneStateCache();
  const state = stateForLibraryIn(nextStates, libraryID);
  delete state.papers[key];
  await commitMonitoringState(
    nextStates,
    prepareCanonicalTargetMutationByReference(
      "paper",
      { libraryID, key },
      false,
    ),
  );
}

export async function removeMonitoredCollectionRefs(
  references: ReadonlyArray<{ libraryID: number; key: string }>,
): Promise<number> {
  if (trackerStoreEnabled())
    return (await setStoreCollectionsMonitored(references, false, true)).length;
  return runSerializedLocalStateMutation(() =>
    removeMonitoredCollectionRefsNow(references),
  );
}

async function removeMonitoredCollectionRefsNow(
  references: ReadonlyArray<{ libraryID: number; key: string }>,
): Promise<number> {
  const nextStates = cloneStateCache();
  const changed: Array<{ libraryID: number; key: string }> = [];
  for (const reference of references) {
    const state = stateForLibraryIn(nextStates, reference.libraryID);
    if (!state.collections[reference.key]?.monitored) continue;
    delete state.collections[reference.key];
    changed.push(reference);
  }
  if (!changed.length) return 0;
  await commitMonitoringState(
    nextStates,
    prepareCanonicalTargetMutations("collection", changed, false),
  );
  return changed.length;
}

// With the tracker store switch on, the functions above answer from the
// store's projection and write through its runtime. A change is visible only
// after the runtime resolved and published it; nothing falls back to JSON.

function storePaperRefs(): MonitoredPaperRef[] {
  const runtime = activeTrackerRuntime();
  if (!runtime) return [];
  const papers: MonitoredPaperRef[] = [];
  for (const summary of trackerKnown(runtime.projection.summaries()) ?? []) {
    if (!summary.monitored) continue;
    const target = trackerPathTarget(summary.path);
    if (!target || target.kind !== "items") continue;
    // The rules are read before the items of their library are loaded, so
    // the title is not looked up here.
    papers.push({
      libraryID: target.libraryID,
      key: target.key,
      title: "",
      monitored: true,
      modifiedAt: summary.startedAt ?? "",
    });
  }
  return papers;
}

function storeCollectionRefs(): MonitoredCollectionRef[] {
  const runtime = activeTrackerRuntime();
  if (!runtime) return [];
  const collections: MonitoredCollectionRef[] = [];
  for (const entry of trackerKnown(runtime.projection.collections()) ?? []) {
    if (!entry.monitored) continue;
    const target = trackerPathTarget(entry.path);
    if (!target || target.kind !== "collections") continue;
    const collection = Zotero.Collections.getByLibraryAndKey(
      target.libraryID,
      target.key,
    );
    collections.push({
      libraryID: target.libraryID,
      key: target.key,
      name: collection ? collection.name : "",
      monitored: true,
      modifiedAt: "",
    });
  }
  return collections;
}

// The commands carry the whole selection to the serialized step (design P3):
// what is so already is left out there, by the stored rules. The projection can
// be behind and never decides what is written.
async function setStorePapersMonitored(
  items: Zotero.Item[],
  monitored: boolean,
): Promise<ReturnType<typeof paperChange>> {
  const targets = storeTargets(items, trackerItemPath);
  const selected = [...targets.values()];
  let change: ReturnType<typeof paperChange> = {
    changed: [],
    covered: new Set(),
  };
  if (!selected.length) return change;
  await requireTrackerRuntime().write({
    papers: targets.keys(),
    decide: ({ papers, collections }) => {
      const isRule = (
        path: ObjectPath | undefined,
        rules: ReadonlySet<ObjectPath>,
      ) => path !== undefined && rules.has(path);
      change = paperChange(
        selected,
        monitored,
        (item) => isRule(trackerItemPath(item.libraryID, item.key), papers),
        collections.size
          ? (libraryID, key) =>
              isRule(trackerCollectionPath(libraryID, key), collections)
          : undefined,
      );
      const changed = new Set(change.changed);
      return {
        papers: [...targets]
          .filter(([, item]) => changed.has(item))
          .map(([path]) => ({ path, monitored })),
      };
    },
  });
  return change;
}

async function setStoreCollectionsMonitored<
  T extends { libraryID: number; key: string },
>(
  collections: readonly T[],
  monitored: boolean,
  skipUnresolved = false,
): Promise<T[]> {
  const targets = storeTargets(
    collections,
    trackerCollectionPath,
    skipUnresolved,
  );
  let changed: T[] = [];
  if (!targets.size) return changed;
  await requireTrackerRuntime().write({
    papers: [],
    decide: ({ collections: rules }) => {
      const change = [...targets].filter(
        ([path]) => rules.has(path) !== monitored,
      );
      changed = change.map(([, collection]) => collection);
      return { collections: change.map(([path]) => ({ path, monitored })) };
    },
  });
  return changed;
}

/** The targets by path. A target whose library has no path cannot be stored:
 * the command changes nothing and says so, rather than report the rest of the
 * selection as done. Removing references to collections that are gone (the
 * observer's tombstones) skips the ones without a path instead. */
function storeTargets<T extends { libraryID: number; key: string }>(
  selection: readonly T[],
  pathOf: (libraryID: number, key: string) => ObjectPath | undefined,
  skipUnresolved = false,
): Map<ObjectPath, T> {
  requireTrackerRuntime();
  const targets = new Map<ObjectPath, T>();
  let unresolved = 0;
  for (const target of selection) {
    const path = pathOf(target.libraryID, target.key);
    if (!path) unresolved++;
    else if (!targets.has(path)) targets.set(path, target);
  }
  if (unresolved && !skipUnresolved)
    throw new TrackerStoreUnresolvedTargetsError(unresolved);
  return targets;
}
