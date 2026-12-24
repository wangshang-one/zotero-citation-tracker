interface CollectionSelectionPane {
  getSelectedCollections?: () => Zotero.Collection[];
  getSelectedCollection?: () => Zotero.Collection | undefined;
}

export interface CollectionSelectionRow {
  isCollection(): boolean;
  ref: Zotero.Collection;
}

export function getSelectedCollections(
  pane: CollectionSelectionPane | null = Zotero.getActiveZoteroPane() as unknown as CollectionSelectionPane | null,
): Zotero.Collection[] {
  if (!pane) return [];
  if (typeof pane.getSelectedCollections === "function") {
    return pane.getSelectedCollections();
  }

  const collection = pane.getSelectedCollection?.();
  return collection ? [collection] : [];
}

export function getMenuContextCollections(
  rows: CollectionSelectionRow[] | undefined,
  pane?: CollectionSelectionPane,
): Zotero.Collection[] {
  if (rows === undefined) return getSelectedCollections(pane);
  if (!rows.length || rows.some((row) => !row.isCollection())) return [];
  return rows.map((row) => row.ref);
}
