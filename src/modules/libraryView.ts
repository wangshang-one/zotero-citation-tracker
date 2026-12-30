export const VIEW_UNLOAD = "zotero-craft-library-view-unload";

// The installed Zotero declarations predate library tabs.
export interface LibraryView extends Element {
  loaded: boolean;
  tabID: string;
  getElement(id: string): HTMLElement | null;
  collectionsView: {
    id: string;
    getRow(index: number): { id?: string } | undefined;
    selectCollection(id: number): Promise<unknown>;
  };
  itemsView: {
    id: string;
    getSortedItems(asIDs: true): number[];
    waitForLoad(): Promise<void>;
    selectItems(ids: number[]): Promise<number>;
  };
  selectItems(
    ids: number[],
    options: { inLibraryRoot: boolean },
  ): Promise<unknown>;
}

export function libraryPane(win: Window) {
  return (
    win as Window & {
      ZoteroPane: {
        libraryViews: LibraryView[];
        openLibraryViewForLibrary(id: number): Promise<LibraryView | null>;
      };
    }
  ).ZoteroPane;
}

export function loadedView(view: Element, win: Window): view is LibraryView {
  return (
    !win.closed &&
    (view as LibraryView).loaded &&
    libraryPane(win)?.libraryViews.includes(view as LibraryView)
  );
}
