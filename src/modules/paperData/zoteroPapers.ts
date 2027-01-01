import { normalizeCitationDoi } from "../citationIdentifiers";
import { readBy, type PaperPath } from "./contract";
import type { PaperLibrary, ZoteroPaper } from "./serviceContract";

/** From what Zotero holds in memory; null if the item cannot be found there. */
export function itemAt(path: PaperPath): Zotero.Item | null {
  const library = paperLibrary(path);
  if (!library) return null;
  const [, key] = path.split("/items/");
  return inMemory(library.libraryID, key);
}

function inMemory(libraryID: number, key: string): Zotero.Item | null {
  try {
    return Zotero.Items.getByLibraryAndKey(libraryID, key) || null;
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "UnloadedDataException")
      return null;
    throw error;
  }
}

function paperLibrary(path: PaperPath) {
  const [library] = path.split("/items/");
  return Zotero.Libraries.getAll().find(
    ({ libraryID }) => libraryPath(libraryID) === library,
  );
}

/** Let Zotero load a cold library, or join a load it has already started. */
export async function loadPaperItems(of: PaperPath | number): Promise<boolean> {
  const library =
    typeof of === "number" ? Zotero.Libraries.get(of) : paperLibrary(of);
  if (!library) return false;
  const { libraryID } = library;
  if (!library.getDataLoaded("item")) await library.waitForDataLoad("item");
  return Zotero.Libraries.get(libraryID) === library;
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
  const pdf = inMemory(paper.libraryID, key);
  return pdf?.isPDFAttachment() && !pdf.deleted && pdf.parentItemID === paper.id
    ? pdf
    : null;
}

export function zoteroPapers(): PaperLibrary {
  return {
    async paper(path) {
      if (!(await loadPaperItems(path))) return null;
      const item = itemAt(path);
      if (!isPaper(item)) return null;
      await item.loadAllData();
      const attachments = await Zotero.Items.getAsync(item.getAttachments());
      const sameDoi = await othersWithDoi(item);
      return {
        ...described(item),
        pdfs: attachments
          .filter(
            (attachment) =>
              !attachment.deleted &&
              attachment.parentItemID === item.id &&
              attachment.isPDFAttachment(),
          )
          .map((pdf) => ({
            key: pdf.key,
            name: pdf.getDisplayTitle(),
            added: pdf.dateAdded,
          })),
        sameDoi,
      };
    },
    still(path, pdfs, rule) {
      const item = itemAt(path);
      return (
        isPaper(item) &&
        (!rule ||
          readBy(
            rule,
            { kind: kindOf(item), doi: doiOf(item) || null },
            false,
          )) &&
        pdfs.every((key) => !!pdfAt(path, key))
      );
    },
  };
}

const doiOf = (item: Zotero.Item) =>
  normalizeCitationDoi(String(item.getField("DOI") || ""));

function kindOf(item: Zotero.Item) {
  try {
    return Zotero.ItemTypes.getName(item.itemTypeID) || null;
  } catch {
    return null;
  }
}
export function described(
  item: Zotero.Item,
): Pick<ZoteroPaper, "snapshot" | "authors" | "kind"> {
  const primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
  const authors = item
    .getCreators()
    .filter(({ creatorTypeID }) => creatorTypeID === primary);
  const year = parseInt(String(item.getField("year")), 10);
  return {
    kind: kindOf(item),
    snapshot: {
      title: String(item.getField("title")),
      firstAuthor: authors[0]?.lastName || null,
      year: year || null, // Zotero gives "0000" when the date has no year.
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
