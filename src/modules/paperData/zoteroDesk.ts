import type { PaperPath } from "./contract";
import type { DeskParts, PaperSources, LibraryTree } from "./viewContract";
import { described, loadPaperItems, pdfAt } from "./zoteroPapers";

export type { PaperSources } from "./viewContract";
const pathOf = ({ libraryID, key }: Zotero.Item) =>
  `${Zotero.URI.getLibraryPath(libraryID)}/items/${key}`;

export function zoteroSources(): PaperSources {
  const sources: PaperSources = {
    async tree() {
      const tree: LibraryTree[] = [];
      for (const {
        libraryID,
        name,
        libraryType,
      } of Zotero.Libraries.getAll()) {
        if (libraryType === "feed" || !(await loadPaperItems(libraryID)))
          continue;
        // The citation index folds subcollections and omits unfiled papers without a DOI.
        const itemsByPath = new Map<string, Zotero.Item>();
        const folders: LibraryTree["collections"] = [];
        function descend(collections: Zotero.Collection[], depth: number) {
          for (const collection of collections) {
            if (collection.deleted) continue;
            const { id, key, name } = collection;
            const direct = collection
              .getChildItems()
              .filter((item) => item.isRegularItem() && !item.deleted);
            for (const item of direct) itemsByPath.set(pathOf(item), item);
            folders.push({ key, name, depth, papers: direct.map(pathOf) });
            descend(Zotero.Collections.getByParent(id), depth + 1);
          }
        }
        descend(Zotero.Collections.getByLibrary(libraryID), 0);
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
