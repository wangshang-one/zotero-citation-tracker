import type { OpenAlexCitingWork } from "./openalex";
import { getString } from "../utils/locale";
import { errorMessage } from "../utils/errors";
import { normalizeCitationDoi } from "./citationIdentifiers";
import type { CitationDestination } from "./citationDestination";
import { normalizePublicHttpUrl } from "./externalUrl";
import { isLibraryEditable } from "./citationLibrary";

export interface AddCitingWorkResult {
  status: "added" | "existing";
  pdfStatus: "available" | "not-found" | "failed" | "not-checked";
  item: Zotero.Item;
}

export interface AddCitingWorkDestinationResult extends AddCitingWorkResult {
  collectionStatus: "not-requested" | "filed" | "failed";
  collectionError?: string;
}

export type CitingWorkImportProgress = "finding-pdf";

export interface CitingWorkImportAdapter {
  isLibraryEditable(libraryID: number): boolean;
  findItemByDoi(
    doi: string,
    libraryID: number,
  ): Promise<Zotero.Item | undefined>;
  translateByDoi(
    doi: string,
    libraryID: number,
  ): Promise<Zotero.Item[] | null | undefined>;
  createFromOpenAlexSummary(
    work: OpenAlexCitingWork,
    doi: string,
    libraryID: number,
  ): Promise<Zotero.Item | undefined>;
  hasPdfAttachment(item: Zotero.Item): Promise<boolean>;
  importPdfFromUrl(
    item: Zotero.Item,
    url: string,
    referrer?: string,
  ): Promise<Zotero.Item | false>;
}

interface PdfUrlCandidate {
  url: string;
  referrer?: string;
}

export interface CitingWorkDestinationAdapter extends CitingWorkImportAdapter {
  addItemToCollection(
    item: Zotero.Item,
    collectionID: number,
    guard?: () => void,
  ): Promise<void>;
}

export function normalizeCitingWorkDoi(doi: string | null): string {
  return normalizeCitationDoi(doi);
}

async function findItemByDoi(
  doi: string,
  libraryID: number,
): Promise<Zotero.Item | undefined> {
  const search = new Zotero.Search({ libraryID });
  search.addCondition("DOI", "is", doi);
  const itemIDs = await search.search();
  const item = itemIDs.length ? Zotero.Items.get(itemIDs[0]) : false;
  return item || undefined;
}

async function createFromOpenAlexSummary(
  work: OpenAlexCitingWork,
  doi: string,
  libraryID: number,
): Promise<Zotero.Item | undefined> {
  const title = work.title?.trim();
  if (!title) return undefined;

  const source = work.primary_location?.source?.display_name?.trim();
  const item = new Zotero.Item(source ? "journalArticle" : "document");
  item.libraryID = libraryID;
  item.setField("title", title);
  item.setField("DOI", doi);
  if (work.publication_date) {
    item.setField("date", work.publication_date);
  }
  if (source) {
    item.setField("publicationTitle", source);
  }
  const url = normalizePublicHttpUrl(
    work.primary_location?.landing_page_url || work.doi,
  );
  if (url) item.setField("url", url);
  await item.saveTx({ skipSelect: true });
  return item;
}

const zoteroImportAdapter: CitingWorkImportAdapter = {
  isLibraryEditable,
  findItemByDoi,
  async translateByDoi(doi, libraryID) {
    const translate = new Zotero.Translate.Search();
    translate.setIdentifier({ DOI: doi });
    const translators = await translate.getTranslators();
    if (!translators.length) return null;

    translate.setTranslator(translators);
    // Attachments are deliberately not saved here. Zotero's translation
    // pipeline opens its own progress window for them, which takes focus away
    // from the Citation Center, and this plugin runs its own PDF discovery
    // immediately afterwards, so the same sources were fetched twice.
    return (await translate.translate({
      libraryID,
      collections: false,
      saveAttachments: false,
    })) as Zotero.Item[];
  },
  createFromOpenAlexSummary,
  async hasPdfAttachment(item) {
    const attachments = await Zotero.Items.getAsync(item.getAttachments());
    return attachments.some((attachment) => attachment.isPDFAttachment());
  },
  async importPdfFromUrl(item, url, referrer) {
    const safeUrl = normalizePublicHttpUrl(url);
    if (!safeUrl) return false;
    const attachment = await Zotero.Attachments.importFromURL({
      libraryID: item.libraryID,
      url: safeUrl,
      parentItemID: item.id,
      title: "Full Text PDF",
      referrer: normalizePublicHttpUrl(referrer) || undefined,
      renameIfAllowedType: true,
      saveOptions: { skipSelect: true },
    });
    if (attachment.isPDFAttachment()) return attachment;

    // A publisher can redirect an apparently direct PDF URL to an HTML sign-in
    // page. Do not leave that page behind as a misleading child attachment.
    await attachment.eraseTx();
    return false;
  },
};

const zoteroDestinationAdapter: CitingWorkDestinationAdapter = {
  ...zoteroImportAdapter,
  async addItemToCollection(item, collectionID, guard = () => {}) {
    return serializeCitationFiling(item, async () => {
      guard();
      const current = Zotero.Items.getByLibraryAndKey(item.libraryID, item.key);
      const collection = Zotero.Collections.get(collectionID);
      if (
        !current ||
        current.deleted ||
        !collection ||
        collection.deleted ||
        collection.libraryID !== current.libraryID ||
        !isLibraryEditable(current.libraryID)
      ) {
        throw new Error(getString("add-to-zotero-library-unavailable"));
      }
      if (current.getCollections().includes(collectionID)) return;
      current.addToCollection(collectionID);
      await current.saveTx();
    });
  },
};

const filingTails = new Map<string, Promise<void>>();
function serializeCitationFiling(
  item: Zotero.Item,
  action: () => Promise<void>,
): Promise<void> {
  const key = `${item.libraryID}:${item.key}`;
  const next = (filingTails.get(key) || Promise.resolve())
    .catch(() => {})
    .then(action);
  filingTails.set(key, next);
  return next.finally(() => {
    if (filingTails.get(key) === next) filingTails.delete(key);
  });
}

const inFlightImportsByAdapter = new WeakMap<
  CitingWorkImportAdapter,
  Map<
    string,
    {
      promise: Promise<AddCitingWorkResult>;
      listeners: Set<(progress: CitingWorkImportProgress) => void>;
      progress?: CitingWorkImportProgress;
    }
  >
>();

export async function importCitingWorkWithAdapter(
  work: OpenAlexCitingWork,
  libraryID: number,
  adapter: CitingWorkImportAdapter,
  onProgress?: (progress: CitingWorkImportProgress) => void,
  guard: () => void = () => {},
): Promise<AddCitingWorkResult> {
  guard();
  const doi = normalizeCitingWorkDoi(work.doi);
  const key = `${libraryID}:${doi}`;
  let imports = inFlightImportsByAdapter.get(adapter);
  if (!imports) {
    imports = new Map();
    inFlightImportsByAdapter.set(adapter, imports);
  }
  const existing = imports.get(key);
  const safelyNotify = (
    listener: (p: CitingWorkImportProgress) => void,
    progress: CitingWorkImportProgress,
  ) => {
    try {
      listener(progress);
    } catch (error) {
      try {
        Zotero.logError(error as Error);
      } catch {
        /* Observer only. */
      }
    }
  };
  if (existing) {
    if (onProgress) {
      existing.listeners.add(onProgress);
      if (existing.progress) safelyNotify(onProgress, existing.progress);
    }
    try {
      return await existing.promise;
    } finally {
      if (onProgress) existing.listeners.delete(onProgress);
    }
  }
  const listeners = new Set<(p: CitingWorkImportProgress) => void>(
    onProgress ? [onProgress] : [],
  );
  const entry: {
    promise: Promise<AddCitingWorkResult>;
    listeners: typeof listeners;
    progress?: CitingWorkImportProgress;
  } = {
    promise: undefined as unknown as Promise<AddCitingWorkResult>,
    listeners,
  };
  const current = performCitingWorkImport(
    work,
    libraryID,
    adapter,
    (progress) => {
      entry.progress = progress;
      for (const listener of [...listeners]) safelyNotify(listener, progress);
    },
    guard,
  );
  entry.promise = current;
  imports.set(key, entry);
  try {
    return await current;
  } finally {
    if (imports.get(key) === entry) imports.delete(key);
    listeners.clear();
  }
}

async function performCitingWorkImport(
  work: OpenAlexCitingWork,
  libraryID: number,
  adapter: CitingWorkImportAdapter,
  onProgress?: (progress: CitingWorkImportProgress) => void,
  guard: () => void = () => {},
): Promise<AddCitingWorkResult> {
  const doi = normalizeCitingWorkDoi(work.doi);
  if (!doi) throw new Error(getString("add-to-zotero-no-doi"));
  if (!adapter.isLibraryEditable(libraryID)) {
    throw new Error(getString("add-to-zotero-library-read-only"));
  }

  const existingItem = await adapter.findItemByDoi(doi, libraryID);
  guard();
  if (existingItem) {
    return {
      status: "existing",
      pdfStatus: (await hasPdfAttachment(existingItem, adapter))
        ? "available"
        : "not-checked",
      item: existingItem,
    };
  }

  let translatedItems: Zotero.Item[] | null | undefined;
  try {
    translatedItems = await adapter.translateByDoi(doi, libraryID);
  } catch (error) {
    Zotero.logError(error as Error);
  }

  const translatedItem = translatedItems?.[0];
  if (translatedItem) {
    const pdfStatus = await findAvailableFileAfterImport(
      work,
      translatedItem,
      adapter,
      onProgress,
      guard,
    );
    return { status: "added", pdfStatus, item: translatedItem };
  }

  // Some newly registered DOIs are already available from OpenAlex and the
  // publisher while Zotero's DOI translators still return no item. Translation
  // can also save an item without returning it on older runtime boundaries, so
  // verify the destination before using the OpenAlex summary fallback.
  guard();
  const itemAfterTranslation = await adapter.findItemByDoi(doi, libraryID);
  if (itemAfterTranslation) {
    const pdfStatus = await findAvailableFileAfterImport(
      work,
      itemAfterTranslation,
      adapter,
      onProgress,
      guard,
    );
    return { status: "added", pdfStatus, item: itemAfterTranslation };
  }

  guard();
  const fallbackItem = await adapter.createFromOpenAlexSummary(
    work,
    doi,
    libraryID,
  );
  if (!fallbackItem) {
    throw new Error(
      translatedItems === null
        ? getString("add-to-zotero-no-metadata")
        : getString("add-to-zotero-failed"),
    );
  }

  const pdfStatus = await findAvailableFileAfterImport(
    work,
    fallbackItem,
    adapter,
    onProgress,
    guard,
  );
  return { status: "added", pdfStatus, item: fallbackItem };
}

async function hasPdfAttachment(
  item: Zotero.Item,
  adapter: CitingWorkImportAdapter,
): Promise<boolean> {
  try {
    return await adapter.hasPdfAttachment(item);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/**
 * Attaches an open-access PDF when OpenAlex already knows of one.
 *
 * This is the whole of the plugin's PDF handling. It does not call Zotero's
 * own file search: that is a Zotero feature with its own trigger, the
 * right-click "Find Available PDF", and it stays under the user's control.
 * Calling it from here made imports unpredictable, once retrying a publisher
 * that answered 502 through a backoff of more than four minutes, and in
 * practice it rarely reaches anything behind a paywall that the user is not
 * fetching by hand anyway.
 *
 * Landing pages are not scraped either. Only the `pdf_url` that OpenAlex
 * reports is tried, so nothing here depends on a publisher's page structure.
 */
async function findAvailableFileAfterImport(
  work: OpenAlexCitingWork,
  item: Zotero.Item,
  adapter: CitingWorkImportAdapter,
  onProgress?: (progress: CitingWorkImportProgress) => void,
  guard: () => void = () => {},
): Promise<AddCitingWorkResult["pdfStatus"]> {
  let directImportFailed = false;
  try {
    guard();
    if (await adapter.hasPdfAttachment(item)) return "available";

    const candidates = getOpenAlexPdfCandidates(work);
    // Most works have no open-access PDF at all. Announcing a search that is
    // about to end immediately would only make the button flicker, so the
    // stage is entered once there is something to actually download.
    if (!candidates.length) return "not-found";
    guard();
    try {
      onProgress?.("finding-pdf");
    } catch (error) {
      Zotero.logError(error as Error);
    }

    for (const candidate of candidates) {
      guard();
      try {
        if (
          await adapter.importPdfFromUrl(
            item,
            candidate.url,
            candidate.referrer,
          )
        ) {
          return "available";
        }
      } catch (error) {
        directImportFailed = true;
        Zotero.logError(error as Error);
      }
    }

    return directImportFailed ? "failed" : "not-found";
  } catch (error) {
    // Full-text discovery is best-effort. A network or publisher failure must
    // not undo a successfully imported metadata item.
    Zotero.logError(error as Error);
    return "failed";
  }
}

export function getOpenAlexPdfCandidates(
  work: OpenAlexCitingWork,
): PdfUrlCandidate[] {
  const candidates: PdfUrlCandidate[] = [];
  const seen = new Set<string>();
  for (const location of [work.best_oa_location, work.primary_location]) {
    const url = normalizePublicHttpUrl(location?.pdf_url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const referrer = normalizePublicHttpUrl(location?.landing_page_url);
    candidates.push({
      url,
      referrer: referrer || undefined,
    });
  }
  return candidates;
}

export async function importCitingWorkToDestinationWithAdapter(
  work: OpenAlexCitingWork,
  destination: CitationDestination,
  adapter: CitingWorkDestinationAdapter,
  onProgress?: (progress: CitingWorkImportProgress) => void,
  guard: () => void = () => {},
): Promise<AddCitingWorkDestinationResult> {
  guard();
  const result = await importCitingWorkWithAdapter(
    work,
    destination.libraryID,
    adapter,
    onProgress,
    guard,
  );
  if (destination.collectionID !== undefined) {
    try {
      guard();
      await adapter.addItemToCollection(
        result.item,
        destination.collectionID,
        guard,
      );
      return { ...result, collectionStatus: "filed" };
    } catch (error) {
      Zotero.logError(error as Error);
      return {
        ...result,
        collectionStatus: "failed",
        collectionError: importCollectionErrorMessage(error),
      };
    }
  }
  return { ...result, collectionStatus: "not-requested" };
}

export function importCollectionErrorMessage(error: unknown): string {
  return errorMessage(error) ?? getString("add-to-zotero-collection-failed");
}

export async function addCitingWorkToDestination(
  work: OpenAlexCitingWork,
  destination: CitationDestination,
  onProgress?: (progress: CitingWorkImportProgress) => void,
  guard?: () => void,
): Promise<AddCitingWorkDestinationResult> {
  return importCitingWorkToDestinationWithAdapter(
    work,
    destination,
    zoteroDestinationAdapter,
    onProgress,
    guard,
  );
}
