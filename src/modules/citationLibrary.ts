import type { OpenAlexCitingWork } from "./openalex";
import { normalizeCitationDoi } from "./citationIdentifiers";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";

/**
 * Zotero 10 deprecated `Zotero.Libraries.isEditable` and warns on every call.
 * This plugin asks the question on every card render and on every import, so
 * the old name filled the debug log with its own noise. The replacement is a
 * property on the library.
 */
export function isLibraryEditable(libraryID: number): boolean {
  const library = Zotero.Libraries.get(libraryID);
  return Boolean(library && library.editable);
}

export interface LocalCitationLibrary {
  libraryID: number;
  name: string;
  type: string;
}

export interface LocalCitationIndexItem {
  itemID: number;
  itemKey: string;
  doi: string;
  collectionIDs: number[];
  collectionPaths: string[];
}

export interface LocalCitationItemMatch extends LocalCitationIndexItem {
  libraryID: number;
  libraryName: string;
}

/**
 * The live Zotero item a local index entry points at, or nothing when the
 * entry has gone stale: the item was deleted or trashed, stopped being a
 * regular item, or moved to another key or library since the index was
 * built. The index is rebuilt in the background, so every reader has to ask
 * this before touching an item, and two readers asked it with their own
 * copy of the rule.
 */
export function indexedItem(match: {
  itemID: number;
  itemKey: string;
  libraryID: number;
}): Zotero.Item | undefined {
  const item = Zotero.Items.get(match.itemID);
  return !item ||
    item.deleted ||
    !item.isRegularItem() ||
    item.key !== match.itemKey ||
    item.libraryID !== match.libraryID
    ? undefined
    : item;
}

export type CitationLibraryStatusKind =
  "not-in-library" | "in-target-library" | "in-other-library" | "unmatchable";

export interface CitationLibraryLocation {
  libraryName: string;
  itemCount: number;
  collectionPaths: string[];
  includesLibraryRoot: boolean;
}

export interface CitationLibraryStatus {
  kind: CitationLibraryStatusKind;
  normalizedDoi: string;
  matches: LocalCitationItemMatch[];
  targetLibraryMatches: LocalCitationItemMatch[];
  otherLibraryMatches: LocalCitationItemMatch[];
  targetLibraryLocations: CitationLibraryLocation[];
  otherLibraryLocations: CitationLibraryLocation[];
}

export interface LocalCitationLibraryAdapter {
  listLibraries(): LocalCitationLibrary[];
  listItems(libraryID: number): Promise<LocalCitationIndexItem[]>;
}

export type LocalCitationLibraryIndex = Map<string, LocalCitationItemMatch[]>;

export type LocalCitationLibraryNotifierEvent =
  "add" | "modify" | "delete" | "move" | "remove" | "trash";

export type LocalCitationLibraryNotifierType =
  "item" | "collection" | "collection-item" | "group";

export interface LocalCitationLibraryNotifierAdapter {
  register(
    notify: (
      event: LocalCitationLibraryNotifierEvent,
      type: LocalCitationLibraryNotifierType,
    ) => void,
  ): string;
  unregister(observerID: string): void;
}

function zoteroLibraries(): LocalCitationLibrary[] {
  return Zotero.Libraries.getAll().map((library) => ({
    libraryID: library.libraryID,
    name: library.name,
    type: library.libraryType,
  }));
}

export function resolveZoteroCollectionLocation(
  collectionID: number,
): ZoteroItemCollectionLocation | undefined {
  const collection = Zotero.Collections.get(collectionID);
  if (!collection) return undefined;

  const names = [collection.name];
  const visited = new Set([collection.id]);
  let parentID = collection.parentID;
  while (parentID && !visited.has(parentID)) {
    visited.add(parentID);
    const parent = Zotero.Collections.get(parentID);
    if (!parent || parent.libraryID !== collection.libraryID) break;
    names.unshift(parent.name);
    parentID = parent.parentID;
  }
  return {
    collectionID: collection.id,
    name: collection.name,
    path: names.join(" / "),
    depth: names.length,
  };
}

function zoteroCollectionPath(collectionID: number): string | undefined {
  return resolveZoteroCollectionLocation(collectionID)?.path;
}

export interface ZoteroItemCollectionLocation {
  collectionID: number;
  name: string;
  path: string;
  depth: number;
}

export interface ZoteroItemLibraryLocationDetails {
  libraryID: number;
  libraryName: string;
  collections: ZoteroItemCollectionLocation[];
  representative?: ZoteroItemCollectionLocation;
  displayText: string;
}

/** Preserve every direct Zotero collection membership and remove exact IDs only. */
export function directCollectionLocations<
  T extends Pick<ZoteroItemCollectionLocation, "collectionID" | "path">,
>(locations: readonly T[]): T[] {
  const byID = new Map<number, T>();
  for (const location of locations) {
    if (!byID.has(location.collectionID)) {
      byID.set(location.collectionID, location);
    }
  }
  return [...byID.values()].sort(
    (a, b) => a.path.localeCompare(b.path) || a.collectionID - b.collectionID,
  );
}

export function representativeCollectionLocation<
  T extends Pick<
    ZoteroItemCollectionLocation,
    "collectionID" | "path" | "depth"
  >,
>(locations: readonly T[]): T | undefined {
  return [...locations].sort(
    (a, b) =>
      b.depth - a.depth ||
      a.path.localeCompare(b.path) ||
      a.collectionID - b.collectionID,
  )[0];
}

export function formatZoteroItemLibraryLocation(
  libraryName: string,
  representative?: Pick<ZoteroItemCollectionLocation, "path">,
): string {
  return representative?.path
    ? `${libraryName} / ${representative.path}`
    : libraryName;
}

export function zoteroItemLibraryLocationDetails(
  item: Zotero.Item,
): ZoteroItemLibraryLocationDetails {
  const library = Zotero.Libraries.get(item.libraryID);
  const libraryName = (library && library.name) || String(item.libraryID);
  const resolvedCollections = item
    .getCollections()
    .map(resolveZoteroCollectionLocation)
    .filter((location): location is ZoteroItemCollectionLocation =>
      Boolean(location),
    );
  const collections = directCollectionLocations(resolvedCollections);
  const representative = representativeCollectionLocation(collections);
  return {
    libraryID: item.libraryID,
    libraryName,
    collections,
    representative,
    displayText: formatZoteroItemLibraryLocation(libraryName, representative),
  };
}

const LOCAL_INDEX_BATCH_SIZE = 128;
const LOCAL_INDEX_QUIET_MS = 150;
const LOCAL_INDEX_MAX_WAIT_MS = 750;

interface LocalCitationZoteroItems {
  getAll(
    libraryID: number,
    onlyTopLevel: true,
    includeDeleted: false,
    asIDs: true,
  ): Promise<number[]>;
  getAsync(ids: number[]): Promise<Zotero.Item[]>;
}

export async function zoteroItems(
  libraryID: number,
  itemsApi: LocalCitationZoteroItems = Zotero.Items,
): Promise<LocalCitationIndexItem[]> {
  // Ask Zotero for IDs first. Its object-returning getAll loads the entire
  // library before our yielding loop can let the main window process input.
  const ids = await itemsApi.getAll(libraryID, true, false, true);
  const matches: LocalCitationIndexItem[] = [];
  const collectionPaths = new Map<number, string | undefined>();
  for (let offset = 0; offset < ids.length; offset += LOCAL_INDEX_BATCH_SIZE) {
    const items = await itemsApi.getAsync(
      ids.slice(offset, offset + LOCAL_INDEX_BATCH_SIZE),
    );
    for (const item of items) {
      if (
        !item ||
        !item.isRegularItem() ||
        !item.isTopLevelItem() ||
        item.deleted
      )
        continue;
      const doi = String(item.getField("DOI") || "");
      // Collection paths are only used for DOI matches. Most libraries also
      // contain many entries that cannot match a citing work by DOI.
      if (!normalizeCitationDoi(doi)) continue;
      const collectionIDs = item.getCollections();
      const paths = collectionIDs
        .map((id) => {
          if (!collectionPaths.has(id))
            collectionPaths.set(id, zoteroCollectionPath(id));
          return collectionPaths.get(id);
        })
        .filter((path): path is string => Boolean(path));
      matches.push({
        itemID: item.id,
        itemKey: item.key,
        doi,
        collectionIDs,
        collectionPaths: paths,
      });
    }
    await yieldIndexScan();
  }
  return matches;
}

// Zotero and the Center share one UI thread. Large library scans must return
// to the event loop so the main Zotero window can paint and receive input.
function yieldIndexScan(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const zoteroLibraryAdapter: LocalCitationLibraryAdapter = {
  listLibraries: zoteroLibraries,
  listItems: zoteroItems,
};

const zoteroNotifierAdapter: LocalCitationLibraryNotifierAdapter = {
  register: (notify) =>
    Zotero.Notifier.registerObserver(
      {
        notify: (event, type) => {
          if (
            (event === "add" ||
              event === "modify" ||
              event === "delete" ||
              event === "move" ||
              event === "remove" ||
              event === "trash") &&
            (type === "item" ||
              type === "collection" ||
              type === "collection-item" ||
              type === "group")
          ) {
            notify(event, type);
          }
        },
      },
      ["item", "collection", "collection-item", "group"],
      "citation-tracker-local-library-index",
    ),
  unregister: (observerID) => Zotero.Notifier.unregisterObserver(observerID),
};

export async function buildLocalCitationLibraryIndex(
  adapter: LocalCitationLibraryAdapter = zoteroLibraryAdapter,
): Promise<LocalCitationLibraryIndex> {
  const index: LocalCitationLibraryIndex = new Map();
  const libraries = adapter
    .listLibraries()
    .filter((library) => library.type === "user" || library.type === "group");

  for (const library of libraries) {
    const items = await adapter.listItems(library.libraryID);
    let scanned = 0;
    for (const item of items) {
      if (++scanned % LOCAL_INDEX_BATCH_SIZE === 0) await yieldIndexScan();
      const normalizedDoi = normalizeCitationDoi(item.doi);
      if (!normalizedDoi) continue;

      const matches = index.get(normalizedDoi) || [];
      matches.push({
        ...item,
        doi: normalizedDoi,
        libraryID: library.libraryID,
        libraryName: library.name,
      });
      index.set(normalizedDoi, matches);
    }
  }

  return index;
}

/**
 * Process-owned, machine-local DOI index. Initial construction is lazy, and
 * callers share one in-flight build. Zotero notifications invalidate derived
 * data so the next caller receives a fresh snapshot.
 */
export class LocalCitationLibraryIndexService {
  private index: LocalCitationLibraryIndex | undefined;
  private buildPromise: Promise<LocalCitationLibraryIndex> | undefined;
  private generation = 0;
  private observerID: string | undefined;
  private disposed = false;
  private notificationTimer: ReturnType<typeof setTimeout> | undefined;
  private quietPromise: Promise<void> | undefined;
  private releaseQuiet: (() => void) | undefined;
  private firstNotificationAt: number | undefined;

  constructor(
    private readonly adapter: LocalCitationLibraryAdapter = zoteroLibraryAdapter,
    private readonly notifier: LocalCitationLibraryNotifierAdapter = zoteroNotifierAdapter,
    private readonly invalidated?: () => void,
    private readonly timing: Readonly<{
      quietMs: number;
      maxWaitMs: number;
    }> = { quietMs: LOCAL_INDEX_QUIET_MS, maxWaitMs: LOCAL_INDEX_MAX_WAIT_MS },
  ) {}

  initialize(): void {
    if (this.observerID) return;
    this.disposed = false;
    this.observerID = this.notifier.register(() => this.reset());
  }

  async getIndex(): Promise<LocalCitationLibraryIndex> {
    const requestedAt = Date.now();
    while (true) {
      if (this.disposed) {
        throw new Error("The local citation library index has been disposed.");
      }
      if (this.index) return this.index;

      // Wait for a burst of Zotero item notifications to settle. Otherwise a
      // large scan can be invalidated and restarted for every changed item.
      if (this.quietPromise) {
        await this.quietPromise;
        continue;
      }

      const generation = this.generation;
      const build =
        this.buildPromise || buildLocalCitationLibraryIndex(this.adapter);
      this.buildPromise = build;

      let index: LocalCitationLibraryIndex;
      try {
        index = await build;
      } finally {
        if (this.buildPromise === build) this.buildPromise = undefined;
      }

      if (this.disposed) {
        throw new Error("The local citation library index has been disposed.");
      }
      if (generation === this.generation) {
        this.index = index;
        return index;
      }
      // A continuous Zotero sync must not leave a detail waiting forever. An
      // overtaken result can serve this caller provisionally, but never becomes
      // the shared index; the next bounded notification refresh rebuilds it.
      if (
        this.invalidated &&
        Date.now() - requestedAt >= this.timing.maxWaitMs
      ) {
        // A notification may already have fired while this long scan was
        // running. In that case arrange one more view refresh after it ends.
        if (!this.quietPromise)
          setTimeout(() => {
            if (!this.disposed) this.invalidated?.();
          }, 0);
        return index;
      }
    }
  }

  reset(): void {
    if (this.disposed) return;
    this.generation += 1;
    this.index = undefined;
    if (this.invalidated) {
      if (!this.quietPromise) {
        this.firstNotificationAt = Date.now();
        this.quietPromise = new Promise((resolve) => {
          this.releaseQuiet = resolve;
        });
      }
      if (this.notificationTimer !== undefined)
        clearTimeout(this.notificationTimer);
      this.notificationTimer = setTimeout(
        () => {
          this.notificationTimer = undefined;
          this.quietPromise = undefined;
          this.firstNotificationAt = undefined;
          this.releaseQuiet?.();
          this.releaseQuiet = undefined;
          if (!this.disposed) this.invalidated?.();
        },
        Math.min(
          this.timing.quietMs,
          Math.max(
            0,
            this.timing.maxWaitMs -
              (Date.now() - (this.firstNotificationAt || Date.now())),
          ),
        ),
      );
    }
  }

  dispose(): void {
    if (this.disposed) return;
    if (this.notificationTimer !== undefined)
      clearTimeout(this.notificationTimer);
    this.notificationTimer = undefined;
    this.quietPromise = undefined;
    this.firstNotificationAt = undefined;
    this.releaseQuiet?.();
    this.releaseQuiet = undefined;
    if (this.observerID) this.notifier.unregister(this.observerID);
    this.observerID = undefined;
    this.index = undefined;
    this.generation += 1;
    this.disposed = true;
  }
}

const localCitationLibraryIndexService = new LocalCitationLibraryIndexService(
  undefined,
  undefined,
  () =>
    notifyCitationUiChanged({
      kind: trackerStoreEnabled() ? "library-items" : "library-scope",
    }),
);

export function initializeLocalCitationLibraryIndex(): void {
  localCitationLibraryIndexService.initialize();
}

export function getLocalCitationLibraryIndex(): Promise<LocalCitationLibraryIndex> {
  return localCitationLibraryIndexService.getIndex();
}

export function disposeLocalCitationLibraryIndex(): void {
  localCitationLibraryIndexService.dispose();
}

function citationLibraryLocations(
  matches: LocalCitationItemMatch[],
): CitationLibraryLocation[] {
  const grouped = new Map<
    number,
    CitationLibraryLocation & { paths: Set<string> }
  >();
  for (const match of matches) {
    let location = grouped.get(match.libraryID);
    if (!location) {
      location = {
        libraryName: match.libraryName,
        itemCount: 0,
        collectionPaths: [],
        includesLibraryRoot: false,
        paths: new Set(),
      };
      grouped.set(match.libraryID, location);
    }
    location.itemCount += 1;
    location.includesLibraryRoot ||= match.collectionIDs.length === 0;
    for (const path of match.collectionPaths) location.paths.add(path);
  }

  return [...grouped.values()].map(({ paths, ...location }) => ({
    ...location,
    collectionPaths: [...paths].sort((a, b) => a.localeCompare(b)),
  }));
}

export function classifyCitingWorkInLibraries(
  work: OpenAlexCitingWork,
  targetLibraryID: number | undefined,
  index: LocalCitationLibraryIndex,
): CitationLibraryStatus {
  const normalizedDoi = normalizeCitationDoi(work.doi);
  if (!normalizedDoi) {
    return {
      kind: "unmatchable",
      normalizedDoi,
      matches: [],
      targetLibraryMatches: [],
      otherLibraryMatches: [],
      targetLibraryLocations: [],
      otherLibraryLocations: [],
    };
  }

  const matches = index.get(normalizedDoi) || [];
  const targetLibraryMatches =
    targetLibraryID === undefined
      ? []
      : matches.filter((match) => match.libraryID === targetLibraryID);
  const otherLibraryMatches =
    targetLibraryID === undefined
      ? matches
      : matches.filter((match) => match.libraryID !== targetLibraryID);
  const kind: CitationLibraryStatusKind = targetLibraryMatches.length
    ? "in-target-library"
    : otherLibraryMatches.length
      ? "in-other-library"
      : "not-in-library";

  return {
    kind,
    normalizedDoi,
    matches,
    targetLibraryMatches,
    otherLibraryMatches,
    targetLibraryLocations: citationLibraryLocations(targetLibraryMatches),
    otherLibraryLocations: citationLibraryLocations(otherLibraryMatches),
  };
}

export function classifyCitingWorksInLibraries(
  works: OpenAlexCitingWork[],
  targetLibraryID: number | undefined,
  index: LocalCitationLibraryIndex,
): Map<string, CitationLibraryStatus> {
  return new Map(
    works.map((work) => [
      work.id,
      classifyCitingWorkInLibraries(work, targetLibraryID, index),
    ]),
  );
}
