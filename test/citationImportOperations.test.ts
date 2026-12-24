import { assert } from "chai";
import {
  CitationImportOperations,
  citationImportOwner,
  type CitationImportOperation,
} from "../src/modules/citationImportOperations";
import type { AddCitingWorkDestinationResult } from "../src/modules/addToZotero";
import type { OpenAlexCitingWork } from "../src/modules/openalex";

const work = {
  id: "W1",
  title: "fixture",
  doi: "10.1000/test",
  publication_date: null,
  primary_location: null,
  best_oa_location: null,
} as OpenAlexCitingWork;

/**
 * A settled record is published to subscribers and then dropped. That emit is
 * how the Add button learns its outcome, so these cases watch the same path
 * rather than a reporting hook of their own.
 */
function collectSettled(
  service: CitationImportOperations,
): CitationImportOperation[] {
  const settled: CitationImportOperation[] = [];
  const seen = new Set<number>();
  service.subscribe(() => {
    for (const record of service.snapshot()) {
      if (record.phase !== "complete" && record.phase !== "failed") continue;
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      settled.push(record);
    }
  });
  return settled;
}
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const added = (): AddCitingWorkDestinationResult => ({
  status: "added",
  item: {} as Zotero.Item,
  pdfStatus: "not-found",
  collectionStatus: "not-requested",
});

describe("citation import operation ownership", function () {
  const globals = globalThis as typeof globalThis & { addon?: unknown };
  let previousAddon: unknown;
  let cloneDescriptor: PropertyDescriptor | undefined;

  before(function () {
    cloneDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "structuredClone",
    );
    Object.defineProperty(globalThis, "structuredClone", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    previousAddon = globals.addon;
    globals.addon = (
      Zotero as unknown as { CitationTracker: unknown }
    ).CitationTracker;
  });

  after(function () {
    if (cloneDescriptor)
      Object.defineProperty(globalThis, "structuredClone", cloneDescriptor);
    else Reflect.deleteProperty(globalThis, "structuredClone");
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  it("copies nested import metadata without a structuredClone global", async function () {
    const original = {
      ...work,
      primary_location: {
        landing_page_url: "https://example.com",
        pdf_url: null,
        source: { display_name: "Original" },
      },
    };
    let imported: OpenAlexCitingWork | undefined;
    const service = new CitationImportOperations({
      import: async (value) => {
        imported = value;
        return {
          status: "added",
          item: {} as Zotero.Item,
          pdfStatus: "not-found",
          collectionStatus: "not-requested",
        };
      },
    });
    const settled = collectSettled(service);
    try {
      service.start(original, { libraryID: 1 }, "fixture", "1:AAAA2222");
      original.primary_location.source.display_name = "Changed";
      await tick();
      assert.equal(
        imported?.primary_location?.source?.display_name,
        "Original",
      );
      assert.deepEqual(
        settled.map((operation) => operation.phase),
        ["complete"],
      );
    } finally {
      service.stop();
    }
  });

  it("shares one operation across a card re-render", async function () {
    let resolve!: (result: AddCitingWorkDestinationResult) => void;
    let imports = 0;
    const service = new CitationImportOperations({
      import: async () => {
        imports++;
        return new Promise((r) => {
          resolve = r;
        });
      },
    });
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "fixture",
      );
    const settled = collectSettled(service);
    try {
      const owner = citationImportOwner(document);
      const first = service.start(
        work,
        { libraryID: 1, collectionID: 3 },
        owner,
        "1:AAAA2222",
      );
      // The Add button keeps its state on the element it was clicked on, so a
      // card re-rendered mid-import produces a fresh button that asks again.
      // The running operation must be handed back rather than started twice.
      assert.equal(
        service.start(
          work,
          { libraryID: 1, collectionID: 3 },
          owner,
          "1:AAAA2222",
        ).id,
        first.id,
      );
      await tick();
      assert.equal(imports, 1);
      resolve({
        status: "added",
        item: {} as Zotero.Item,
        pdfStatus: "not-found",
        collectionStatus: "failed",
        collectionError: "filing failure",
      });
      await tick();

      // A filing failure is published once and then dropped like any other
      // outcome. The metadata is in the library; the message says so, and the
      // user files it in Zotero.
      assert.deepEqual(
        settled.map((operation) => operation.phase),
        ["failed"],
      );
      assert.equal(settled[0].error, "filing failure");
      assert.isEmpty(service.snapshot());
    } finally {
      service.stop();
    }
  });

  it("gives one view a stable owner id", function () {
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "fixture",
      );
    const other =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "other",
      );

    assert.equal(citationImportOwner(document), citationImportOwner(document));
    assert.notEqual(citationImportOwner(document), citationImportOwner(other));
  });

  it("isolates throwing observers and preserves distinct destinations", async function () {
    let calls = 0,
      healthy = 0;
    const service = new CitationImportOperations({
      import: async (_w, d, progress) => {
        calls++;
        progress();
        return {
          status: "added",
          item: {} as Zotero.Item,
          pdfStatus: "available",
          collectionStatus: d.collectionID ? "filed" : "not-requested",
        };
      },
    });
    const finished = collectSettled(service);
    service.subscribe(() => {
      throw new Error("closed view");
    });
    service.subscribe(() => healthy++);
    service.start(work, { libraryID: 1, collectionID: 3 }, "a", "1:AAAA2222");
    service.start(work, { libraryID: 1, collectionID: 4 }, "b", "1:BBBB2222");
    await tick();
    assert.equal(calls, 2);
    assert.isAbove(healthy, 0);
    // Successful outcomes are published and then dropped, so the destinations
    // are checked as published rather than as retained rows.
    assert.deepEqual(
      finished.map((operation) => operation.destination.collectionID).sort(),
      [3, 4],
    );
    assert.isTrue(
      finished.every((operation) => operation.phase === "complete"),
    );
    assert.isEmpty(service.snapshot());
    service.stop();
  });

  it("does not start queued work after shutdown or attach old results to a restarted service", async function () {
    let calls = 0;
    const service = new CitationImportOperations({
      import: async () => {
        calls++;
        return {
          status: "added",
          item: {} as Zotero.Item,
          pdfStatus: "not-found",
          collectionStatus: "not-requested",
        };
      },
    });
    service.start(work, { libraryID: 1 }, "a", "1:AAAA2222");
    service.stop();
    service.restart();
    await tick();
    assert.equal(calls, 0);
    assert.isEmpty(service.snapshot());
    service.stop();
  });

  it("does not revive work when an initial progress subscriber restarts the service", async function () {
    let calls = 0;
    const service = new CitationImportOperations({
      import: async () => {
        calls++;
        return added();
      },
    });
    service.subscribe(() => {
      service.stop();
      service.restart();
    });
    service.start(work, { libraryID: 1 }, "w", "source");
    await tick();
    assert.equal(calls, 0);
    assert.isEmpty(service.snapshot());
    service.stop();
  });

  it("isolates late in-flight progress and settlement from a new import of the same work", async function () {
    const pending: {
      progress: () => void;
      resolve: (value: AddCitingWorkDestinationResult) => void;
    }[] = [];
    const service = new CitationImportOperations({
      import: async (_work, _destination, progress) =>
        new Promise((resolve) => pending.push({ progress, resolve })),
    });
    try {
      service.start(work, { libraryID: 1 }, "old", "source");
      await tick();
      service.stop();
      service.restart();
      const settled = collectSettled(service);
      const next = service.start(work, { libraryID: 1 }, "new", "source");
      await tick();
      assert.throws(pending[0].progress, "Citation import service is closed.");
      pending[0].resolve(added());
      await tick();
      assert.deepEqual(
        service.snapshot().map((operation) => operation.id),
        [next.id],
      );
      assert.isEmpty(settled);
      assert.equal(
        service.start(work, { libraryID: 1 }, "new-copy", "source").id,
        next.id,
      );
      pending[1].resolve(added());
      await tick();
      assert.deepEqual(
        settled.map((operation) => operation.id),
        [next.id],
      );
      assert.isEmpty(service.snapshot());
    } finally {
      for (const operation of pending) operation.resolve(added());
      service.stop();
    }
  });

  it("publishes every finished outcome to its subscribers", async function () {
    const service = new CitationImportOperations({
      import: async () => added(),
    });
    const settled = collectSettled(service);
    try {
      service.start(work, { libraryID: 1 }, "w", "1:AAAA2222");
      await tick();
      assert.deepEqual(
        settled.map((operation) => `${operation.id}:${operation.phase}`),
        ["1:complete"],
      );
    } finally {
      service.stop();
    }
  });

  it("retains nothing after a successful import", async function () {
    const service = new CitationImportOperations({
      import: async () => added(),
    });
    try {
      service.start(work, { libraryID: 1 }, "w", "1:AAAA2222");
      await tick();
      // Nothing accumulates, so reopening a window cannot resurface it.
      assert.isEmpty(service.snapshot());
    } finally {
      service.stop();
    }
  });

  it("retains nothing after a failure", async function () {
    const service = new CitationImportOperations({
      import: async () => {
        throw new Error("import failed");
      },
    });
    const settled = collectSettled(service);
    try {
      service.start(work, { libraryID: 1 }, "w", "1:AAAA2222");
      await tick();
      assert.deepEqual(
        settled.map((operation) => operation.phase),
        ["failed"],
      );
      assert.isEmpty(service.snapshot(), "A hard failure leaves no row behind");
    } finally {
      service.stop();
    }
  });
});
