import { pluginInstance } from "./pluginInstance";
import { getString } from "../src/utils/locale";
import { assertRejects } from "./assertRejects";
import { assert } from "chai";
import {
  importCitingWorkWithAdapter,
  importCitingWorkToDestinationWithAdapter,
  normalizeCitingWorkDoi,
  getOpenAlexPdfCandidates,
  type CitingWorkDestinationAdapter,
  type CitingWorkImportAdapter,
} from "../src/modules/addToZotero";
import type { OpenAlexCitingWork } from "../src/modules/openalex";

describe("Add citing work to Zotero", function () {
  const globals = globalThis as unknown as { addon?: unknown };
  let previousAddon: unknown;

  beforeEach(function () {
    previousAddon = globals.addon;
    globals.addon = pluginInstance();
  });

  afterEach(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });
  const work: OpenAlexCitingWork = {
    id: "https://openalex.org/W1",
    title: "Example",
    publication_date: "2026-08-23",
    doi: "https://doi.org/10.1000/example",
    primary_location: null,
    best_oa_location: null,
  };
  const existingItem = { key: "EXISTING" } as Zotero.Item;
  const addedItem = { key: "ADDED" } as Zotero.Item;

  function adapter(
    overrides: Partial<CitingWorkImportAdapter> = {},
  ): CitingWorkImportAdapter {
    return {
      isLibraryEditable: () => true,
      findItemByDoi: async () => undefined,
      translateByDoi: async () => [addedItem],
      createFromOpenAlexSummary: async () => addedItem,
      hasPdfAttachment: async () => false,
      importPdfFromUrl: async () => false,
      ...overrides,
    };
  }

  it("normalizes DOI URLs and prefixes", function () {
    assert.equal(
      normalizeCitingWorkDoi(" https://doi.org/10.1000/Example "),
      "10.1000/example",
    );
    assert.equal(normalizeCitingWorkDoi("doi: 10.1000/test"), "10.1000/test");
  });

  it("retains saved metadata and skips later stages when shutdown follows translation", async function () {
    let stopped = false;
    let laterStage = false;
    const result = await importCitingWorkToDestinationWithAdapter(
      work,
      { libraryID: 7, collectionID: 8 },
      {
        ...adapter({
          translateByDoi: async () => {
            stopped = true;
            return [addedItem];
          },
          hasPdfAttachment: async () => {
            laterStage = true;
            return false;
          },
        }),
        addItemToCollection: async () => {
          laterStage = true;
        },
      },
      undefined,
      () => {
        if (stopped) throw new Error("stopped");
      },
    );
    assert.strictEqual(result.item, addedItem);
    assert.equal(result.status, "added");
    assert.equal(result.collectionStatus, "failed");
    assert.isFalse(laterStage);
  });

  it("continues PDF discovery when a progress observer throws", async function () {
    let discovered = false;
    const result = await importCitingWorkWithAdapter(
      {
        ...work,
        best_oa_location: {
          landing_page_url: "https://repository.example.org/item/1",
          pdf_url: "https://repository.example.org/item/1.pdf",
          source: { display_name: "Example Repository" },
        },
      },
      7,
      adapter({
        importPdfFromUrl: async () => {
          discovered = true;
          // findAvailableFileAfterImport only observes truthiness here.
          return true as unknown as Zotero.Item;
        },
      }),
      () => {
        throw new Error("closed progress view");
      },
    );
    assert.isTrue(discovered);
    assert.equal(result.pdfStatus, "available");
  });

  it("files existing or newly imported items into the selected collection", async function () {
    const filedItems: Zotero.Item[] = [];
    const destinationAdapter: CitingWorkDestinationAdapter = {
      ...adapter(),
      addItemToCollection: async (item) => {
        filedItems.push(item);
      },
    };

    const result = await importCitingWorkToDestinationWithAdapter(
      work,
      { libraryID: 7, collectionID: 70 },
      destinationAdapter,
    );

    assert.equal(result.item, addedItem);
    assert.equal(result.collectionStatus, "filed");
    assert.deepEqual(filedItems, [addedItem]);
  });

  it("keeps imported metadata when collection filing fails", async function () {
    const destinationAdapter: CitingWorkDestinationAdapter = {
      ...adapter(),
      addItemToCollection: async () => {
        throw new Error("Collection is temporarily unavailable");
      },
    };

    const result = await importCitingWorkToDestinationWithAdapter(
      work,
      { libraryID: 7, collectionID: 70 },
      destinationAdapter,
    );

    assert.equal(result.status, "added");
    assert.equal(result.item, addedItem);
    assert.equal(result.collectionStatus, "failed");
    assert.equal(
      result.collectionError,
      "Collection is temporarily unavailable",
    );
  });

  it("returns an empty DOI when the citing work has none", function () {
    assert.equal(normalizeCitingWorkDoi(null), "");
  });

  it("returns an existing item without translating it again", async function () {
    let translated = false;
    let attemptedDownload = false;
    const result = await importCitingWorkWithAdapter(
      work,
      1,
      adapter({
        findItemByDoi: async () => existingItem,
        translateByDoi: async () => {
          translated = true;
          return [addedItem];
        },
        importPdfFromUrl: async () => {
          attemptedDownload = true;
          return false;
        },
      }),
    );

    assert.equal(result.status, "existing");
    assert.equal(result.pdfStatus, "not-checked");
    assert.equal(result.item, existingItem);
    assert.isFalse(translated);
    assert.isFalse(attemptedDownload);
  });

  it("imports DOI metadata into the selected library", async function () {
    let receivedDoi = "";
    let receivedLibraryID = 0;
    const result = await importCitingWorkWithAdapter(
      work,
      7,
      adapter({
        translateByDoi: async (doi, libraryID) => {
          receivedDoi = doi;
          receivedLibraryID = libraryID;
          return [addedItem];
        },
      }),
    );

    assert.equal(result.status, "added");
    assert.equal(result.pdfStatus, "not-found");
    assert.equal(result.item, addedItem);
    assert.equal(receivedDoi, "10.1000/example");
    assert.equal(receivedLibraryID, 7);
  });

  it("shares one in-flight metadata import for the same library and DOI", async function () {
    let translations = 0;
    let resolveTranslation!: (items: Zotero.Item[]) => void;
    const sharedAdapter = adapter({
      translateByDoi: async () => {
        translations += 1;
        return new Promise<Zotero.Item[]>((resolve) => {
          resolveTranslation = resolve;
        });
      },
    });

    const first = importCitingWorkWithAdapter(work, 7, sharedAdapter);
    const second = importCitingWorkWithAdapter(work, 7, sharedAdapter);
    await Promise.resolve();
    assert.equal(translations, 1);
    resolveTranslation([addedItem]);

    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(firstResult.item, addedItem);
    assert.equal(secondResult.item, addedItem);
    assert.equal(translations, 1);
  });

  it("does not enter the PDF stage when OpenAlex reports no file", async function () {
    // The Add button shows "Finding PDF…" for this stage. Most works have no
    // open-access file, so announcing a search that ends immediately would
    // only make the button flicker.
    const stages: string[] = [];
    let attemptedDownload = false;
    const result = await importCitingWorkWithAdapter(
      work,
      7,
      adapter({
        importPdfFromUrl: async () => {
          attemptedDownload = true;
          return false;
        },
      }),
      (stage) => stages.push(stage),
    );

    assert.isEmpty(stages);
    assert.isFalse(attemptedDownload);
    assert.equal(result.pdfStatus, "not-found");
  });

  it("announces the PDF stage once there is a file to download", async function () {
    const stages: string[] = [];
    const result = await importCitingWorkWithAdapter(
      {
        ...work,
        best_oa_location: {
          landing_page_url: "https://repository.example.org/item/1",
          pdf_url: "https://repository.example.org/item/1.pdf",
          source: { display_name: "Example Repository" },
        },
      },
      7,
      adapter({ importPdfFromUrl: async () => ({}) as Zotero.Item }),
      (stage) => stages.push(stage),
    );

    assert.deepEqual(stages, ["finding-pdf"]);
    assert.equal(result.pdfStatus, "available");
  });

  it("attaches the open-access PDF URL that OpenAlex reports", async function () {
    const pdfItem = { key: "OPENALEX-PDF" } as Zotero.Item;
    const receivedUrls: string[] = [];
    const result = await importCitingWorkWithAdapter(
      {
        ...work,
        best_oa_location: {
          landing_page_url: "https://repository.example.org/item/1",
          pdf_url: "https://repository.example.org/item/1.pdf",
          source: { display_name: "Example Repository" },
        },
      },
      7,
      adapter({
        importPdfFromUrl: async (_item, url) => {
          receivedUrls.push(url);
          return pdfItem;
        },
      }),
    );

    assert.equal(result.pdfStatus, "available");
    assert.deepEqual(receivedUrls, [
      "https://repository.example.org/item/1.pdf",
    ]);
  });

  it("deduplicates and validates OpenAlex PDF candidates", function () {
    assert.deepEqual(
      getOpenAlexPdfCandidates({
        ...work,
        best_oa_location: {
          landing_page_url: "https://example.org/open",
          pdf_url: "https://example.org/file.pdf",
          source: null,
        },
        primary_location: {
          landing_page_url: "javascript:alert(1)",
          pdf_url: "https://example.org/file.pdf",
          source: null,
        },
      }),
      [
        {
          url: "https://example.org/file.pdf",
          referrer: "https://example.org/open",
        },
      ],
    );
  });

  it("rejects private OpenAlex PDF candidates", function () {
    const unsafeWork: OpenAlexCitingWork = {
      ...work,
      best_oa_location: {
        landing_page_url: "http://localhost/article",
        pdf_url: "http://169.254.169.254/file.pdf",
        source: null,
      },
      primary_location: {
        landing_page_url: "https://publisher.example.org/article",
        pdf_url: "https://publisher.example.org/file.pdf",
        source: null,
      },
    };

    assert.deepEqual(getOpenAlexPdfCandidates(unsafeWork), [
      {
        url: "https://publisher.example.org/file.pdf",
        referrer: "https://publisher.example.org/article",
      },
    ]);
  });

  it("reports a PDF supplied by the metadata translator without searching again", async function () {
    let attemptedDownload = false;
    const result = await importCitingWorkWithAdapter(
      work,
      7,
      adapter({
        hasPdfAttachment: async () => true,
        importPdfFromUrl: async () => {
          attemptedDownload = true;
          return false;
        },
      }),
    );

    assert.equal(result.pdfStatus, "available");
    assert.isFalse(attemptedDownload);
  });

  it("rejects imports into read-only libraries", async function () {
    const error = await assertRejects(() =>
      importCitingWorkWithAdapter(
        work,
        1,
        adapter({ isLibraryEditable: () => false }),
      ),
    );
    assert.instanceOf(error, Error);
    assert.equal(
      (error as Error).message,
      getString("add-to-zotero-library-read-only"),
    );
  });

  it("rejects works without DOI metadata", async function () {
    const error = await assertRejects(() =>
      importCitingWorkWithAdapter({ ...work, doi: null }, 1, adapter()),
    );
    assert.instanceOf(error, Error);
    assert.equal((error as Error).message, getString("add-to-zotero-no-doi"));
  });

  it("falls back to the OpenAlex summary when DOI translation produces no item", async function () {
    for (const translatedItems of [null, [] as Zotero.Item[]] as const) {
      let attemptedDownload = false;
      const result = await importCitingWorkWithAdapter(
        work,
        1,
        adapter({
          translateByDoi: async () => translatedItems,
          importPdfFromUrl: async () => {
            attemptedDownload = true;
            return false;
          },
        }),
      );
      assert.equal(result.status, "added");
      assert.equal(result.item, addedItem);
      // The summary fallback carries no open-access URL, so no file is fetched.
      assert.isFalse(attemptedDownload);
      assert.equal(result.pdfStatus, "not-found");
    }
  });

  it("finds an item saved by translation even when no item was returned", async function () {
    let lookupCount = 0;
    const result = await importCitingWorkWithAdapter(
      work,
      1,
      adapter({
        findItemByDoi: async () =>
          ++lookupCount === 1 ? undefined : addedItem,
        translateByDoi: async () => undefined,
        createFromOpenAlexSummary: async () => {
          assert.fail("The summary fallback should not run.");
        },
      }),
    );

    assert.equal(result.status, "added");
    assert.equal(result.item, addedItem);
  });

  it("falls back after a cross-compartment translator exception", async function () {
    const result = await importCitingWorkWithAdapter(
      work,
      1,
      adapter({
        translateByDoi: async () => {
          throw { message: "Translator failed" };
        },
      }),
    );

    assert.equal(result.status, "added");
    assert.equal(result.item, addedItem);
  });
});
