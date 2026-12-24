import { DeferredStateTask, deferredStateTaskHost } from "./deferredStateTask";
import {
  readLocalStateComponent,
  subscribeLocalStateCommits,
} from "./localStateAccess";
import {
  getEffectiveMonitoringSnapshot,
  invalidateEffectiveMonitoringIndex,
  buildEffectiveMonitoringSnapshot,
  monitoringReady,
} from "./effectiveMonitoring";
import {
  getMonitoredPaperRefs,
  getMonitoredCollectionRefs,
} from "./monitoringState";
import {
  observeEffectiveMonitoring,
  diffEffectiveMonitoringObservations,
  type EffectiveMonitoringObservation,
} from "./effectiveMonitoringObservation";
import { getItemDoi } from "./doi";
import {
  scheduleAutomaticCheckForNewMonitor,
  startAutomaticCitationChecks,
} from "./automaticCheck";
import {
  notifyCitationUiChanged,
  type CitationUiChangeTarget,
} from "./citationUiInvalidation";
import type { SyncOperationGuard } from "./syncOperation";
import {
  subscribeTrackerAvailability,
  trackerMonitoringRevision,
  trackerStoreEnabled,
} from "./trackerStoreAccess";

const components = [
  "monitoredPapers",
  "monitoredCollections",
  "citationState",
  "citationCoverageState",
] as const;
let task: DeferredStateTask | undefined;
let unsubscribe: (() => void) | undefined;
let observation: EffectiveMonitoringObservation | undefined;
let published: string[] | undefined;
let initialRules:
  | {
      papers: ReturnType<typeof getMonitoredPaperRefs>;
      collections: ReturnType<typeof getMonitoredCollectionRefs>;
      inputs: string[];
    }
  | undefined;
let libraryChanged = false;
/** The monitored set was pending: the automatic check is woken when it is
 * known. */
let waiting = false;
let hostedPending = false;
let hostedGuard: SyncOperationGuard | undefined;
const pendingChecks = new Map<string, string>();
const pendingUiTargets = new Map<string, CitationUiChangeTarget>();
let fullUiRefresh = false;
const healthListeners = new Set<() => void>();

function notifyHealth(): void {
  for (const listener of [...healthListeners]) {
    try {
      listener();
    } catch {
      /* A view cannot stop state reconciliation. */
    }
  }
}

export function subscribeMonitoringProjectionStatus(
  listener: () => void,
): () => void {
  healthListeners.add(listener);
  return () => healthListeners.delete(listener);
}

function inputs(): string[] {
  // Under the tracker store switch this revision stands for the JSON
  // components: it changes with everything the monitored set is made from.
  if (trackerStoreEnabled()) return [String(trackerMonitoringRevision())];
  return components.map(readLocalStateComponent);
}

function reconcile(): void {
  const nextInputs = inputs();
  const valuesChanged =
    !published || nextInputs.some((value, i) => value !== published![i]);
  if (!valuesChanged && !libraryChanged && !pendingChecks.size && observation) {
    hostedPending = false;
    hostedGuard = undefined;
    pendingUiTargets.clear();
    fullUiRefresh = false;
    return;
  }
  const snapshot = getEffectiveMonitoringSnapshot();
  if (snapshot.pending) {
    // Nothing is compared with a set that is not known. The store's gateway
    // asks for the loads itself and announces their end.
    const known = !waiting && observation;
    waiting = true;
    if (!trackerStoreEnabled()) {
      monitoringReady(() => requestMonitoringProjection(true));
      // The views show no value of a set that is not known any more.
      if (known) notifyCitationUiChanged({ kind: "monitoring" });
    }
    return;
  }
  const monitorChanged =
    !published ||
    nextInputs[0] !== published[0] ||
    nextInputs[1] !== published[1];
  let next = observation;
  if (!next || monitorChanged || libraryChanged)
    next = observeEffectiveMonitoring(snapshot, getItemDoi);
  let previous = observation;
  if (!previous && initialRules) {
    previous =
      initialRules.inputs[0] === nextInputs[0] &&
      initialRules.inputs[1] === nextInputs[1]
        ? next
        : observeEffectiveMonitoring(
            buildEffectiveMonitoringSnapshot(
              initialRules.papers.filter(itemsLoaded),
              initialRules.collections.filter(itemsLoaded),
            ),
            getItemDoi,
          );
  }
  const diff = previous
    ? diffEffectiveMonitoringObservations(previous, next)
    : undefined;
  const pending = new Map(pendingChecks);
  let allowChecks = true;
  try {
    hostedGuard?.throwIfCancelled();
  } catch {
    allowChecks = false;
  }
  for (const item of allowChecks
    ? [...(diff?.added || []), ...(diff?.doiChanged || [])]
    : []) {
    const id = `${item.libraryID}:${item.key}`;
    pending.set(id, next.doiByIdentity.get(id) || "");
  }
  for (const [id, doi] of pending) {
    if (!next.itemsByIdentity.has(id) || next.doiByIdentity.get(id) !== doi)
      pending.delete(id);
  }
  // Register effects before advancing the published observation. No callbacks here.
  pendingChecks.clear();
  for (const [id, doi] of pending) pendingChecks.set(id, doi);
  const wasInitialized =
    Boolean(published) ||
    Boolean(
      initialRules &&
      nextInputs.some((value, i) => value !== initialRules!.inputs[i]),
    );
  // Under the store switch the gateway announces every change of the set to
  // all views, also one this reconciliation finds only after a failure.
  // Without it, the views marked while the set was pending are told here.
  const notify =
    !trackerStoreEnabled() &&
    (waiting ||
      ((monitorChanged || libraryChanged || (hostedPending && valuesChanged)) &&
        wasInitialized));
  const hosted = hostedPending;
  const targets =
    !waiting &&
    !hosted &&
    !libraryChanged &&
    !fullUiRefresh &&
    pendingUiTargets.size
      ? [...pendingUiTargets.values()]
      : undefined;
  observation = next;
  published = nextInputs;
  initialRules = undefined;
  libraryChanged = false;
  hostedPending = false;
  hostedGuard = undefined;
  pendingUiTargets.clear();
  fullUiRefresh = false;
  if (notify)
    notifyCitationUiChanged({
      kind: hosted ? "hosted-state" : "monitoring",
      targets,
    });
  if (waiting) {
    waiting = false;
    startAutomaticCitationChecks();
  }
  if (pendingChecks.size) {
    const targets = [...pendingChecks.keys()].flatMap((id) => {
      const item = next.itemsByIdentity.get(id);
      return item ? [item] : [];
    });
    scheduleAutomaticCheckForNewMonitor(targets);
    // Synchronous queue admission (or intentional skip while checks are disabled).
    pendingChecks.clear();
  }
}

/** False for a rule of a library that waits for its load: no present rule
 * names it any more, or the set would be pending. */
function itemsLoaded({ libraryID }: { libraryID: number }): boolean {
  const library = Zotero.Libraries.get(libraryID);
  return !library || Boolean(library.getDataLoaded("item"));
}

export function monitoringProjectionActive(): boolean {
  return Boolean(task);
}
export function getMonitoringProjectionHealth() {
  return task?.health;
}
export function currentMonitoringObservation() {
  return observation;
}

export function requestMonitoringProjection(
  libraryMutation = false,
  hosted = false,
  guard?: SyncOperationGuard,
  localTargets?: readonly CitationUiChangeTarget[],
): void {
  if (localTargets) {
    if (!localTargets.length) fullUiRefresh = true;
    for (const target of localTargets)
      pendingUiTargets.set(`${target.libraryID}:${target.key}`, target);
    if (pendingUiTargets.size > 1024) {
      fullUiRefresh = true;
      pendingUiTargets.clear();
    }
  }
  hostedPending ||= hosted;
  if (hosted) hostedGuard = guard;
  if (libraryMutation) {
    libraryChanged = true;
    invalidateEffectiveMonitoringIndex();
  }
  task?.request();
}

export function retryMonitoringProjection(): void {
  task?.retry();
}

export function startMonitoringProjection(): void {
  stopMonitoringProjection();
  task = new DeferredStateTask(reconcile, {
    ...deferredStateTaskHost,
    changed: notifyHealth,
  });
  unsubscribe = trackerStoreEnabled()
    ? subscribeTrackerAvailability(() => {
        const pending = getEffectiveMonitoringSnapshot().pending === true;
        // What waits for the set goes on as soon as it is known.
        const known = waiting && !pending;
        waiting ||= pending;
        task?.request(known);
      })
    : subscribeLocalStateCommits(() => requestMonitoringProjection());
  // Establish a baseline without treating all existing rules as newly monitored.
  try {
    initialRules = {
      papers: getMonitoredPaperRefs(),
      collections: getMonitoredCollectionRefs(),
      inputs: inputs(),
    };
    reconcile();
  } catch {
    task.request();
  }
}

export function stopMonitoringProjection(): void {
  task?.close();
  task = undefined;
  unsubscribe?.();
  unsubscribe = undefined;
  observation = undefined;
  published = undefined;
  initialRules = undefined;
  libraryChanged = false;
  waiting = false;
  hostedPending = false;
  hostedGuard = undefined;
  pendingChecks.clear();
  pendingUiTargets.clear();
  fullUiRefresh = false;
}
