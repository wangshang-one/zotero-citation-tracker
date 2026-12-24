import type { ZoteroNavigationDestination } from "./citationNavigation";

export interface ZoteroItemNavigatorAdapter {
  selectDestination(destination: ZoteroNavigationDestination): Promise<boolean>;
  focusMainWindow(): void;
}

function createZoteroItemNavigatorAdapter():
  ZoteroItemNavigatorAdapter | undefined {
  const mainWindow = Zotero.getMainWindow();
  const pane = mainWindow?.ZoteroPane;
  if (!mainWindow || !pane) return undefined;

  return {
    selectDestination: async (destination) => {
      if (!destination.itemIDs.length) return false;
      for (const id of destination.itemIDs) {
        const item = Zotero.Items.get(id);
        if (!item || item.deleted || item.libraryID !== destination.libraryID)
          return false;
        if (
          destination.collectionID !== undefined &&
          !item.inCollection(destination.collectionID)
        )
          return false;
      }
      if (destination.collectionID === undefined) {
        const selectItems = pane.selectItems as unknown as (
          itemIDs: number[],
          options: { inLibraryRoot: boolean },
        ) => Promise<boolean | undefined>;
        return Boolean(
          await selectItems.call(pane, destination.itemIDs, {
            inLibraryRoot: true,
          }),
        );
      }

      const collection = Zotero.Collections.get(destination.collectionID);
      if (
        !collection ||
        collection.deleted ||
        collection.libraryID !== destination.libraryID
      ) {
        return false;
      }
      const collectionsView = pane.collectionsView;
      if (!collectionsView) return false;
      mainWindow.Zotero_Tabs.select("zotero-pane", false, {
        focusElementID: pane.itemsView ? pane.itemsView.id : undefined,
      });
      if (
        (await collectionsView.selectCollection(destination.collectionID)) ===
        false
      ) {
        return false;
      }
      const itemTreeView = collectionsView.itemTreeView;
      if (!itemTreeView) return false;
      await itemTreeView.waitForLoad();
      const selectedCount = await itemTreeView.selectItems(destination.itemIDs);
      if (!selectedCount) return false;
      const itemsViewElement = pane.itemsView
        ? (mainWindow.document.getElementById(
            pane.itemsView.id,
          ) as HTMLElement | null)
        : undefined;
      itemsViewElement?.focus();
      return true;
    },
    focusMainWindow: () => {
      if (mainWindow.windowState === mainWindow.STATE_MINIMIZED) {
        mainWindow.restore();
      }
      mainWindow.focus();
    },
  };
}

export async function showItemInZotero(
  destination: ZoteroNavigationDestination,
  adapter:
    ZoteroItemNavigatorAdapter | undefined = createZoteroItemNavigatorAdapter(),
): Promise<boolean> {
  if (!adapter || !(await adapter.selectDestination(destination))) {
    return false;
  }
  adapter.focusMainWindow();
  return true;
}
