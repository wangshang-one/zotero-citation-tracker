import {
  deletedMonitoredCollectionRefs,
  monitoringNoticeApplies,
  type DeletedCollectionNotifierData,
} from "./effectiveMonitoringObservation";
import {
  currentMonitoringObservation,
  requestMonitoringProjection,
  getMonitoringProjectionHealth,
} from "./monitoringProjection";
import {
  getMonitoredCollectionRefs,
  removeMonitoredCollectionRefs,
} from "./monitoringState";
import { trackerStoreEnabled } from "./trackerStoreAccess";

let observerID: string | undefined;
let deletionCleanup = Promise.resolve();
function scheduleReconcile(): void {
  requestMonitoringProjection(true);
}

function cleanupDeletedCollections(
  ids: readonly (number | string)[],
  extraData: Record<string, DeletedCollectionNotifierData> | undefined,
): boolean {
  const references = deletedMonitoredCollectionRefs(
    ids,
    extraData,
    getMonitoredCollectionRefs(),
  );
  if (!references.length) return false;
  deletionCleanup = deletionCleanup
    .then(async () => {
      await removeMonitoredCollectionRefs(references);
      if (!trackerStoreEnabled()) scheduleReconcile();
    })
    .catch((error) => Zotero.logError(error as Error));
  return true;
}

/** Removes the rules of erased collections. Without the tracker store switch
 * it also asks for the monitored set again; with it the gateway does that. */
export function initializeCollectionMonitoringObserver(): void {
  if (observerID) return;
  observerID = Zotero.Notifier.registerObserver(
    {
      notify(event, type, ids, extraData) {
        if (event === "refresh") return;
        const notifierIDs = ids as readonly (number | string)[];
        const data = extraData as
          Record<string, DeletedCollectionNotifierData> | undefined;
        const cleanupScheduled =
          type === "collection" &&
          event === "delete" &&
          cleanupDeletedCollections(notifierIDs, data);
        if (trackerStoreEnabled()) return;
        const observation = getMonitoringProjectionHealth()?.pending
          ? undefined
          : currentMonitoringObservation();
        if (
          type === "group" ||
          cleanupScheduled ||
          !observation ||
          monitoringNoticeApplies(
            observation,
            type,
            notifierIDs,
            data,
            getMonitoredCollectionRefs(),
          )
        )
          scheduleReconcile();
      },
    },
    ["item", "collection", "collection-item", "group"],
    "citation-tracker-collection-monitoring",
  );
}

export async function disposeCollectionMonitoringObserver(): Promise<void> {
  if (observerID) Zotero.Notifier.unregisterObserver(observerID);
  observerID = undefined;
  await deletionCleanup;
}
