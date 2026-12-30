import { libraryPane } from "./libraryView";

export interface MonitoringTargetReference {
  libraryID: number;
  key: string;
}

export interface MonitoringRefreshScope {
  papers: MonitoringTargetReference[];
  collections: MonitoringTargetReference[];
}

async function refreshAllVisibleMonitoringIndicators(): Promise<void> {
  const itemIDs = new Set<number>();
  for (const window of Zotero.getMainWindows()) {
    try {
      for (const view of libraryPane(window)?.libraryViews ?? []) {
        if (!view.loaded) continue;
        for (const itemID of view.itemsView.getSortedItems(true))
          itemIDs.add(itemID);
      }
    } catch (error) {
      // A Zotero window can close while an asynchronous sync is applying.
      Zotero.logError(error as Error);
    }
  }
  await refreshMonitoringItemIDs(itemIDs);
}

export async function refreshMonitoringItemIDs(
  itemIDs: Iterable<number>,
): Promise<void> {
  const uniqueIDs = [...new Set(itemIDs)].filter(Number.isInteger);
  if (!uniqueIDs.length) return;
  await Zotero.Notifier.trigger("refresh", "item", uniqueIDs);
}

function resolveAffectedItemIDs(
  scope: MonitoringRefreshScope,
): Set<number> | undefined {
  try {
    const itemIDs = new Set<number>();
    for (const reference of scope.papers) {
      const item = Zotero.Items.getByLibraryAndKey(
        reference.libraryID,
        reference.key,
      );
      if (item) itemIDs.add(item.id);
    }

    return itemIDs;
  } catch (error) {
    Zotero.logError(error as Error);
    return undefined;
  }
}

/**
 * Refresh direct-paper rows precisely. A collection rule can affect any item
 * in its recursive scope, so collection changes use the safe visible-view
 * refresh rather than attempting to infer the previous and next membership
 * from one side of the committed state.
 */
export async function refreshMonitoringIndicators(
  scope?: MonitoringRefreshScope,
): Promise<void> {
  if (!scope) {
    await refreshAllVisibleMonitoringIndicators();
    return;
  }
  if (!scope.papers.length && !scope.collections.length) return;

  if (scope.collections.length) {
    await refreshAllVisibleMonitoringIndicators();
    return;
  }

  const itemIDs = resolveAffectedItemIDs(scope);
  if (!itemIDs) {
    await refreshAllVisibleMonitoringIndicators();
    return;
  }
  await refreshMonitoringItemIDs(itemIDs);
}
