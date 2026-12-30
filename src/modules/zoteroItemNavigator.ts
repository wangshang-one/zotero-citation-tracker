import { libraryPane, loadedView, VIEW_UNLOAD } from "./libraryView";
import type { ZoteroNavigationDestination } from "./citationNavigation";

export interface ZoteroItemNavigatorAdapter {
  selectDestination(destination: ZoteroNavigationDestination): Promise<boolean>;
  focusMainWindow(): void;
}

function createZoteroItemNavigatorAdapter():
  ZoteroItemNavigatorAdapter | undefined {
  const mainWindow = Zotero.getMainWindow();
  if (!mainWindow) return undefined;
  const pane = libraryPane(mainWindow);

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
      const view = await pane.openLibraryViewForLibrary(destination.libraryID);
      if (!view || !loadedView(view, mainWindow)) return false;
      // Zotero can leave the item list's promises pending when its tab closes.
      let onUnload!: () => void;
      const unloaded = new Promise<false>((resolve) => {
        onUnload = () => resolve(false);
        view.addEventListener(VIEW_UNLOAD, onUnload);
      });
      const wait = <T>(work: Promise<T>) => Promise.race([unloaded, work]);
      try {
        if (destination.collectionID === undefined) {
          if (
            (await wait(
              view.selectItems(destination.itemIDs, { inLibraryRoot: true }),
            )) === false
          )
            return false;
        } else {
          const collection = Zotero.Collections.get(destination.collectionID);
          if (
            !collection ||
            collection.deleted ||
            collection.libraryID !== destination.libraryID
          )
            return false;
          if (
            (await wait(
              view.collectionsView.selectCollection(destination.collectionID),
            )) === false ||
            !loadedView(view, mainWindow)
          )
            return false;
          if (
            (await wait(view.itemsView.waitForLoad())) === false ||
            !loadedView(view, mainWindow) ||
            !(await wait(view.itemsView.selectItems(destination.itemIDs)))
          )
            return false;
        }
        if (!loadedView(view, mainWindow)) return false;
        mainWindow.Zotero_Tabs.select(view.tabID, false, {
          focusElementID: view.itemsView.id,
        });
      } catch (error) {
        if (!loadedView(view, mainWindow)) return false;
        throw error;
      } finally {
        view.removeEventListener(VIEW_UNLOAD, onUnload);
      }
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
