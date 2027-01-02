import { normalizeCitationDoi } from "../citationIdentifiers";
import {
  readBy,
  type PaperLooks,
  type CollectionPath,
  type PaperPlace,
  type PaperPath,
} from "./contract";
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

/** A single synchronous look, including predecessors which have no membership. */
const look: PaperLooks = (papers, collections, only) => {
  const linked = new Map<CollectionPath, PaperPath[] | null>();
  const roots = new Map<string, CollectionPath[]>();
  for (const path of new Set(collections)) {
    linked.set(path, null);
    const [name] = path.split("/collections/");
    const list = roots.get(name) ?? [];
    list.push(path);
    roots.set(name, list);
  }
  const answers = new Map<PaperPath, PaperPlace>();
  const groups = new Map<string, Set<PaperPath>>();
  for (const path of [...papers, ...(only ?? [])]) {
    const [name] = path.split("/items/");
    const paths = groups.get(name) ?? new Set<PaperPath>();
    groups.set(name, paths.add(path));
  }
  for (const name of roots.keys())
    if (!groups.has(name)) groups.set(name, new Set());
  let loaded: Map<number, Zotero.Item[]> | undefined;
  for (const [name, paths] of groups) {
    const links = roots.get(name) ?? [];
    try {
      const library = paperLibrary(name + "/items/");
      if (
        !library?.getDataLoaded("item") ||
        !library.getDataLoaded("collection")
      ) {
        for (const path of paths) answers.set(path, { kind: "unknown" });
        continue;
      }
      const { libraryID } = library;
      if (links.length) {
        const found = linkedPapers(libraryID, name, links, only);
        for (const [link, members] of found) {
          linked.set(link, [...members]);
          for (const member of members) paths.add(member);
        }
      }
      const prefix = Zotero.URI.getLibraryURI(libraryID) + "/items/";
      const predecessors = (item: Zotero.Item) =>
        item
          .getRelationsByPredicate("dc:replaces")
          .filter((uri) => uri.startsWith(prefix))
          .map((uri) => name + "/items/" + uri.slice(prefix.length));
      let claims: Map<PaperPath, PaperPath | null> | undefined;
      // Iterating a Set visits the addresses added by the living items too.
      for (const path of paths) {
        const key = path.split("/items/")[1];
        const item = Zotero.Items.getByLibraryAndKey(libraryID, key) || null;
        if (isPaper(item)) {
          answers.set(path, { kind: "here" });
          for (const old of predecessors(item)) paths.add(old);
          continue;
        }
        if (!claims) {
          claims = new Map();
          loaded ??= Map.groupBy(
            Zotero.Items.getLoaded(),
            (item) => item.libraryID,
          );
          for (const candidate of loaded.get(libraryID) ?? []) {
            if (!isPaper(candidate)) continue;
            const into = name + "/items/" + candidate.key;
            for (const old of predecessors(candidate))
              claims.set(old, claims.has(old) ? null : into);
          }
        }
        const into = claims.get(path);
        answers.set(path, into ? { kind: "merged", into } : { kind: "gone" });
        if (into) paths.add(into);
      }
    } catch {
      for (const link of links) linked.set(link, null);
      for (const path of paths) answers.set(path, { kind: "unknown" });
    }
  }
  return { places: answers, linked };
};

function linkedPapers(
  libraryID: number,
  name: string,
  links: CollectionPath[],
  only?: PaperPath[],
) {
  const prefix = name + "/items/";
  const found = new Map(links.map((link) => [link, new Set<PaperPath>()]));
  if (only) {
    for (const path of only) {
      if (!path.startsWith(prefix)) continue;
      const item = Zotero.Items.getByLibraryAndKey(
        libraryID,
        path.slice(prefix.length),
      );
      if (!item || !isPaper(item)) continue;
      const visited = new Set<number>();
      for (const id of item.getCollections()) {
        let next: number | false = id;
        while (next && !visited.has(next)) {
          visited.add(next);
          const collection: Zotero.Collection | false =
            Zotero.Collections.get(next);
          if (!collection || collection.libraryID !== libraryID)
            throw new Error("Unknown collection");
          if (collection.deleted) break;
          found.get(name + "/collections/" + collection.key)?.add(path);
          next = collection.parentID || false;
        }
      }
    }
  } else {
    // Nested links share the same traversal.
    const visited = new Map<number, Set<PaperPath>>();
    function below(collection: Zotero.Collection): Set<PaperPath> {
      const known = visited.get(collection.id);
      if (known) return known;
      const papers = new Set<PaperPath>();
      visited.set(collection.id, papers);
      if (collection.deleted) return papers;
      // Zotero can keep an item in this list that has left the collection: the item knows.
      for (const item of collection.getChildItems())
        if (
          item.libraryID === libraryID &&
          isPaper(item) &&
          item.inCollection(collection.id)
        )
          papers.add(prefix + item.key);
      for (const child of collection.getChildCollections())
        for (const path of below(child)) papers.add(path);
      return papers;
    }
    for (const link of links) {
      const collection = Zotero.Collections.getByLibraryAndKey(
        libraryID,
        link.split("/collections/")[1],
      );
      if (collection) found.set(link, below(collection));
    }
  }
  return found;
}

export function zoteroPapers(): PaperLibrary {
  return {
    look,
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
