import {
  deletedMonitoredCollectionRefs,
  type DeletedCollectionNotifierData,
} from "./effectiveMonitoringObservation";
import {
  getMonitoredCollectionRefs,
  removeMonitoredCollectionRefs,
} from "./monitoringState";

let observerID: string | undefined;
let deletionCleanup = Promise.resolve();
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
    })
    .catch((error) => Zotero.logError(error as Error));
  return true;
}

/** Removes the rules of erased collections. Without the store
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
        if (type === "collection" && event === "delete")
          cleanupDeletedCollections(notifierIDs, data);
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
