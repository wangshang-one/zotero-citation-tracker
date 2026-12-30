/** Parts of the 11.0 host still missing in the declarations for 10. */
export interface LibraryTab extends Element {
  loaded: boolean;
  tabID: string;
  getElement(id: string): HTMLElement | null;
  collectionsView: {
    id: string;
    waitForLoad(): Promise<void>;
    getSelectedCollection(): Zotero.Collection | undefined;
    selectCollection(id: number): Promise<unknown>;
    getRowIndexByID(id: string): number;
  };
  selectItems(ids: number[], options?: object): Promise<unknown>;
  itemsView: {
    waitForLoad(): Promise<void>;
    selection: { clearSelection(): void };
    getSelectedItems(): Zotero.Item[];
  };
}
export interface LibraryPane {
  libraryViews: LibraryTab[];
  libraryView: LibraryTab;
  newLibraryTab(): void;
  newWindow(): Window;
  waitForLibraryView(id: string): Promise<LibraryTab>;
  openLibraryViewForLibrary(id: number): Promise<LibraryTab | null>;
}
export interface LibraryTabs {
  selectedID: string;
  select(id: string): void;
  close(id: string): void;
  unload(id: string): void;
}
export const paneOf = (win: Window) =>
  (win as unknown as { ZoteroPane: LibraryPane }).ZoteroPane;
export const tabsOf = (win: Window) =>
  (win as unknown as { Zotero_Tabs: LibraryTabs }).Zotero_Tabs;
export async function anotherWindow() {
  const main = Zotero.getMainWindow();
  let opened!: Window;
  const notification = {
    observe(value: unknown, topic: string) {
      if (topic === "domwindowopened" && !opened) opened = value as Window;
    },
  };
  Services.ww.registerNotification(notification);
  try {
    paneOf(main).newWindow();
  } finally {
    Services.ww.unregisterNotification(notification);
  }
  const end = Date.now() + 12000;
  try {
    while (!opened || !paneOf(opened)?.libraryView?.loaded) {
      if (Date.now() > end) throw new Error("second library did not load");
      await Zotero.Promise.delay(25);
    }
    return opened;
  } catch (error) {
    opened?.close();
    throw error;
  }
}
