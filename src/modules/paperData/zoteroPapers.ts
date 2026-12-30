import { normalizeCitationDoi } from "../citationIdentifiers";
import type { PaperPath } from "./contract";
import type { PaperLibrary, ZoteroPaper } from "./serviceContract";

/** From what Zotero holds in memory; null: there is no such item. */
export function itemAt(path: PaperPath): Zotero.Item | null {
  const [library, key] = path.split("/items/");
  for (const { libraryID } of Zotero.Libraries.getAll())
    if (libraryPath(libraryID) === library)
      return Zotero.Items.getByLibraryAndKey(libraryID, key) || null;
  return null;
}

function libraryPath(libraryID: number): string | null {
  try {
    return Zotero.URI.getLibraryPath(libraryID);
  } catch {
    return null;
  }
}

const isPaper = (item: Zotero.Item | null): item is Zotero.Item =>
  !!item && item.isRegularItem() && !item.deleted;

/** The PDF with this key, if it belongs to this paper now; neither is in the trash. */
export function pdfAt(path: PaperPath, key: string): Zotero.Item | null {
  const paper = itemAt(path);
  if (!isPaper(paper)) return null;
  const pdf = Zotero.Items.getByLibraryAndKey(paper.libraryID, key) || null;
  return pdf?.isPDFAttachment() && !pdf.deleted && pdf.parentItemID === paper.id
    ? pdf
    : null;
}

export function zoteroPapers(): PaperLibrary {
  return {
    async paper(path) {
      const item = itemAt(path);
      if (!isPaper(item)) return null;
      await item.loadAllData();
      const attachments = await Zotero.Items.getAsync(item.getAttachments());
      const sameDoi = await othersWithDoi(item);
      return {
        ...described(item),
        pdfs: attachments
          .filter((attachment) => attachment.isPDFAttachment())
          .map((pdf) => ({ key: pdf.key, name: pdf.getDisplayTitle() })),
        sameDoi,
      };
    },
    still: (path, pdfs) =>
      isPaper(itemAt(path)) && pdfs.every((key) => !!pdfAt(path, key)),
  };
}

const doiOf = (item: Zotero.Item) =>
  normalizeCitationDoi(String(item.getField("DOI") || ""));

function described(
  item: Zotero.Item,
): Pick<ZoteroPaper, "snapshot" | "authors"> {
  const primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
  const authors = item
    .getCreators()
    .filter(({ creatorTypeID }) => creatorTypeID === primary);
  const year = parseInt(String(item.getField("year")), 10);
  return {
    snapshot: {
      title: String(item.getField("title")),
      firstAuthor: authors[0]?.lastName || null,
      year: Number.isNaN(year) ? null : year,
      doi: doiOf(item) || null,
    },
    authors: authors.map(({ firstName, lastName }) =>
      [firstName, lastName].filter(Boolean).join(" "),
    ),
  };
}

async function othersWithDoi(item: Zotero.Item): Promise<PaperPath[]> {
  const doi = doiOf(item);
  const library = libraryPath(item.libraryID);
  if (!doi || !library) return [];
  // An address of the web, or capital letters, can stand around the same DOI.
  const search = new Zotero.Search({ libraryID: item.libraryID });
  search.addCondition("DOI", "contains", doi);
  const found = await Zotero.Items.getAsync(await search.search());
  await Zotero.Items.loadDataTypes(found, ["itemData"]);
  return found
    .filter(
      (other) => other.id !== item.id && isPaper(other) && doiOf(other) === doi,
    )
    .map(({ key }) => `${library}/items/${key}`);
}
