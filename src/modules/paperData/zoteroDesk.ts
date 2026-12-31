import type { PaperPath } from "./contract";
import type { DeskParts } from "./viewContract";
import { loadPaperItems, pdfAt } from "./zoteroPapers";

export interface PaperSources {
  collections(): {
    libraryID: number;
    library: string;
    key: string;
    name: string;
    depth: number;
  }[];
  selected(): PaperPath[];
}

const pathOf = ({ libraryID, key }: Zotero.Item) =>
  `${Zotero.URI.getLibraryPath(libraryID)}/items/${key}`;

export function zoteroSources(): PaperSources {
  return {
    collections() {
      return Zotero.Libraries.getAll()
        .filter(({ libraryType }) => libraryType !== "feed")
        .flatMap(({ libraryID, name: library }) => {
          function descend(
            collections: Zotero.Collection[],
            depth: number,
          ): ReturnType<PaperSources["collections"]> {
            return collections
              .filter(({ deleted }) => !deleted)
              .flatMap(({ id, key, name }) => [
                { libraryID, library, key, name, depth },
                ...descend(Zotero.Collections.getByParent(id), depth + 1),
              ]);
          }
          return descend(Zotero.Collections.getByLibrary(libraryID), 0);
        });
    },
    selected() {
      return (Zotero.getMainWindow()?.ZoteroPane.getSelectedItems() ?? [])
        .filter((item) => item.isRegularItem() && !item.deleted)
        .map(pathOf);
    },
  };
}

export function zoteroDesk(): Pick<DeskParts, "papersIn" | "openPdf"> {
  return {
    async papersIn({ libraryID, key }) {
      if (!(await loadPaperItems(libraryID))) return [];
      const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
        libraryID,
        key,
      );
      if (!collection || collection.deleted) return [];
      return collection
        .getChildItems()
        .filter((item) => item.isRegularItem() && !item.deleted)
        .map(pathOf);
    },
    async openPdf(paper, key, page) {
      const pdf = (await loadPaperItems(paper)) ? pdfAt(paper, key) : null;
      const path = await pdf?.getFilePathAsync();
      if (!pdf || !path || !(await IOUtils.exists(path)))
        throw new Error("The PDF is unavailable");
      if (pdfAt(paper, key) !== pdf) throw new Error("The PDF is unavailable");
      // Reader.open selects an existing tab, including one Zotero has unloaded.
      await Zotero.Reader.open(
        pdf.id,
        page === null ? undefined : { pageIndex: page },
      );
      Zotero.getMainWindow()?.focus();
    },
  };
}
