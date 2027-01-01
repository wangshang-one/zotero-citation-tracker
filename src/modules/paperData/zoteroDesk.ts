import type { PaperPath } from "./contract";
import type {
  DeskParts,
  PaperSources as TreeSources,
  LibraryTree,
} from "./viewContract";
import { described, loadPaperItems, pdfAt } from "./zoteroPapers";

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

export function zoteroSources(): PaperSources & TreeSources {
  const sources: PaperSources & TreeSources = {
    async tree() {
      const tree: LibraryTree[] = [];
      const collections = sources.collections();
      for (const {
        libraryID,
        name,
        libraryType,
      } of Zotero.Libraries.getAll()) {
        if (libraryType === "feed" || !(await loadPaperItems(libraryID)))
          continue;
        // The citation index folds subcollections and omits unfiled papers without a DOI.
        const itemsByPath = new Map<string, Zotero.Item>();
        const folders = collections
          .filter((one) => one.libraryID === libraryID)
          .map(({ key, name, depth }) => {
            const collection = Zotero.Collections.getByLibraryAndKey(
              libraryID,
              key,
            );
            const direct = collection
              ? collection
                  .getChildItems()
                  .filter((item) => item.isRegularItem() && !item.deleted)
              : [];
            for (const item of direct) itemsByPath.set(pathOf(item), item);
            return { key, name, depth, papers: direct.map(pathOf) };
          });
        const search = new Zotero.Search({ libraryID });
        search.addCondition("unfiled", "true");
        const unfiled: PaperPath[] = [];
        for (const item of await Zotero.Items.getAsync(await search.search())) {
          if (!item.isRegularItem() || item.deleted) continue;
          const path = pathOf(item);
          itemsByPath.set(path, item);
          unfiled.push(path);
        }
        const items = [...itemsByPath.values()];
        await Zotero.Items.loadDataTypes(items, [
          "itemData",
          "creators",
          "childItems",
        ]);
        const attachments = await Zotero.Items.getAsync(
          items.flatMap((item) => item.getAttachments()),
        );
        await Zotero.Items.loadDataTypes(attachments, ["itemData"]);
        const papers = items.map((item) => {
          const { snapshot, kind } = described(item);
          return {
            paper: pathOf(item),
            title: snapshot.title,
            year: snapshot.year,
            doi: snapshot.doi,
            creator: String(item.getField("firstCreator") || ""),
            kind: kind ?? "",
            pdfs: item.getAttachments().flatMap((id) => {
              const pdf = Zotero.Items.get(id);
              return pdf && !pdf.deleted && pdf.isPDFAttachment()
                ? [{ key: pdf.key, name: pdf.getDisplayTitle() }]
                : [];
            }),
          };
        });
        tree.push({ libraryID, name, collections: folders, papers, unfiled });
      }
      return tree;
    },
    watch(listener) {
      const id = Zotero.Notifier.registerObserver(
        { notify: () => listener() },
        ["item", "collection", "collection-item"],
        "zotero-craft-paper-sources",
      );
      return () => Zotero.Notifier.unregisterObserver(id);
    },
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
  return sources;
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
