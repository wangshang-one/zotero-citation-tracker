import { DeferredStateTask, deferredStateTaskHost } from "./deferredStateTask";
import {
  getEffectiveMonitoringSnapshot,
  invalidateEffectiveMonitoringIndex,
  buildEffectiveMonitoringSnapshot,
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
  noteMonitoredSetChange,
  startAutomaticCitationChecks,
  trackerChecksChanged,
} from "./automaticCheck";
import {
  activeTrackerRuntime,
  subscribeTrackerAvailability,
  trackerMonitoringRevision,
  trackerPathTarget,
} from "./trackerStoreAccess";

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
const healthListeners = new Set<() => void>();
/** The passes of the checks that wait for the reconciliation. */
const reconciliationWaits = new Set<() => void>();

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
  // This revision stands for the JSON
  // components: it changes with everything the monitored set is made from.
  return [String(trackerMonitoringRevision())];
}

/**
 * Resolves when the reconciliation of what has changed by now has run or has failed
 * once, so that a pass of the checks knows the papers and marks that a page brought.
 */
export async function monitoringReconciled(signal: AbortSignal): Promise<void> {
  // A change that is just being published asks for it at the end of this turn.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  while (task?.health.pending && !task.health.error && !signal.aborted)
    await new Promise<void>((resolve) => {
      const end = () => {
        reconciliationWaits.delete(end);
        signal.removeEventListener("abort", end);
        resolve();
      };
      reconciliationWaits.add(end);
      signal.addEventListener("abort", end);
    });
}

function endReconciliationWaits(): void {
  for (const end of [...reconciliationWaits]) end();
}

/** The new papers that a page turned on, itself or by a collection, with its time. */
function addedByPage(added: readonly Zotero.Item[]): Map<Zotero.Item, number> {
  const papers = new Map<Zotero.Item, number>();
  const rules = activeTrackerRuntime()?.takeRulesTurnedOn();
  if (!rules?.size || !added.length) return papers;
  for (const at of [...new Set(rules.values())].sort((a, b) => b - a)) {
    const targets = [...rules].flatMap(([path, time]) => {
      const target = time === at ? trackerPathTarget(path) : undefined;
      return target ? [target] : [];
    });
    const { itemIdentities } = buildEffectiveMonitoringSnapshot(
      targets.filter(({ kind }) => kind === "items"),
      targets.filter(({ kind }) => kind === "collections"),
    );
    for (const item of added)
      if (itemIdentities.has(`${item.libraryID}:${item.key}`))
        papers.set(item, at);
  }
  return papers;
}

function reconcile(): void {
  trackerChecksChanged();
  const nextInputs = inputs();
  const valuesChanged =
    !published || nextInputs.some((value, i) => value !== published![i]);
  if (!valuesChanged && !libraryChanged && observation) return;
  const snapshot = getEffectiveMonitoringSnapshot();
  if (snapshot.pending) {
    // Nothing is compared with a set that is not known. The store's gateway
    // asks for the loads itself and announces their end.
    waiting = true;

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
  // Register effects before advancing the published observation. No callbacks here.
  observation = next;
  published = nextInputs;
  initialRules = undefined;
  libraryChanged = false;
  if (waiting) {
    waiting = false;
    startAutomaticCitationChecks();
  }
  {
    const added = new Set(diff?.added);
    const byPage = addedByPage([...added]);
    if (diff)
      noteMonitoredSetChange({
        added: diff.added.filter((item) => !byPage.has(item)),
        addedByPage: byPage,
        // The comparison also names every new paper, which had no DOI in it.
        doiChanged: diff.doiChanged.filter((item) => !added.has(item)),
        removed: diff.removed,
      });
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

export function requestMonitoringProjection(libraryMutation = false): void {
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
    changed: () => {
      notifyHealth();
      endReconciliationWaits();
    },
  });
  unsubscribe = subscribeTrackerAvailability(() => {
    let known = false;
    try {
      const pending = getEffectiveMonitoringSnapshot().pending === true;
      // What waits for the set goes on as soon as it is known.
      known = waiting && !pending;
      waiting ||= pending;
    } finally {
      // A failed lookup must reach the same retry lane as a failed pass.
      task?.request(known);
    }
  });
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
  endReconciliationWaits();
  unsubscribe?.();
  unsubscribe = undefined;
  observation = undefined;
  published = undefined;
  initialRules = undefined;
  libraryChanged = false;
  waiting = false;
}
