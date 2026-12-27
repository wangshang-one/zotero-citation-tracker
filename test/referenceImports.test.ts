import { assert } from "chai";
import {
  ReferenceImports,
  referenceImportLibraries,
  referenceImportWork,
} from "../src/modules/referenceImports";
import { CitationImportOperations } from "../src/modules/citationImportOperations";
import { parseRelationshipWork } from "../src/modules/relationshipData";
import type { AddCitingWorkDestinationResult } from "../src/modules/addToZotero";
import type { CitationDestination } from "../src/modules/citationDestination";
import type { LocalCitationLibraryIndex } from "../src/modules/citationLibrary";
import { getString } from "../src/utils/locale";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const work = parseRelationshipWork(
  {
    id: "W2",
    title: "Reference B",
    doi: "https://doi.org/10.1234/b",
    primary_location: {
      landing_page_url: "https://example.org/paper",
      source: { display_name: "Journal" },
    },
    best_oa_location: { pdf_url: "https://example.org/paper.pdf" },
  },
  "metadata",
);
const result = (): AddCitingWorkDestinationResult => ({
  item: { id: 9 } as Zotero.Item,
  status: "added",
  pdfStatus: "not-found",
  collectionStatus: "filed",
});
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const present = (): LocalCitationLibraryIndex =>
  new Map([
    [
      "10.1234/b",
      [
        {
          itemID: 9,
          itemKey: "COPY",
          libraryID: 2,
          libraryName: "Group",
          doi: "10.1234/b",
          collectionIDs: [],
          collectionPaths: [],
        },
      ],
    ],
  ]);

function fixture() {
  const accepted: { work: string; library: number }[] = [];
  const saved = deferred<AddCitingWorkDestinationResult>();
  let progress = () => {};
  const service = new CitationImportOperations({
    import: async (work, destination, changed) => {
      accepted.push({ work: work.id, library: destination.libraryID });
      progress = changed;
      return saved.promise;
    },
  });
  let changes = 0,
    choices = 0;
  const found: number[][] = [];
  const adapter = {
    choose: async (
      _preferred?: number,
    ): Promise<CitationDestination | undefined> => {
      choices++;
      return { libraryID: 2, collectionID: 20 };
    },
    index: async (): Promise<LocalCitationLibraryIndex> => new Map(),
    writable: (): readonly number[] => [1, 2],
    existing: (_work: unknown, ids: readonly number[]) => {
      found.push([...ids]);
    },
    changed: () => {
      changes++;
    },
  };
  const view = new ReferenceImports(service, "window-a", adapter);
  return {
    view,
    service,
    adapter,
    accepted,
    saved,
    found,
    progress: () => progress(),
    changes: () => changes,
    choices: () => choices,
  };
}

describe("Reference import ownership and capabilities", function () {
  const globals = globalThis as typeof globalThis & { addon?: unknown };
  let previousAddon: unknown;

  before(function () {
    previousAddon = globals.addon;
    globals.addon = (
      Zotero as unknown as { CitationTracker: unknown }
    ).CitationTracker;
  });

  after(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  it("rejects a destination whose write permission changes during selection", async function () {
    const f = fixture();
    f.adapter.choose = async () => {
      f.adapter.writable = () => [];
      return { libraryID: 2 };
    };
    const settled = await Promise.allSettled([f.view.start(work, "source-A")]);
    assert.equal(settled[0].status, "rejected");
    if (settled[0].status === "rejected")
      assert.equal(
        settled[0].reason.message,
        getString("add-to-zotero-library-unavailable"),
      );
    assert.isEmpty(f.accepted);
    f.view.close();
    f.service.stop();
  });

  it("requires resolved membership and a writable library without a confirmed copy", function () {
    assert.deepEqual(referenceImportLibraries(work, undefined, [1, 2]), []);
    assert.deepEqual(referenceImportLibraries(work, present(), [1, 2]), [1]);
    assert.deepEqual(referenceImportLibraries(work, new Map(), []), []);
    assert.deepEqual(
      referenceImportLibraries({ ...work, doi: null }, new Map(), [1]),
      [],
    );
    const dto = referenceImportWork(work);
    assert.equal(dto.id, "https://openalex.org/W2");
    assert.equal(dto.doi, "10.1234/b");
    assert.equal(
      dto.best_oa_location?.pdf_url,
      "https://example.org/paper.pdf",
    );
  });

  it("does not save when destination selection is cancelled", async function () {
    const f = fixture();
    f.adapter.choose = async () => undefined;
    await f.view.start(work, "source-A");
    await tick();
    assert.isEmpty(f.accepted);
    assert.isUndefined(f.view.phase(work.id));
    f.view.close();
    f.service.stop();
  });

  it("deduplicates rapid activation and keeps the captured work and parent during progress", async function () {
    const f = fixture(),
      choice = deferred<CitationDestination | undefined>();
    let choices = 0;
    f.adapter.choose = async () => {
      choices++;
      return choice.promise;
    };
    const first = f.view.start(work, "source-A", 1);
    await tick();
    await f.view.start(work, "source-C", 1);
    assert.equal(choices, 1);
    assert.equal(f.view.phase(work.id), "choosing");
    choice.resolve({ libraryID: 2 });
    await first;
    await tick();
    assert.deepEqual(f.accepted, [
      { work: "https://openalex.org/W2", library: 2 },
    ]);
    assert.deepEqual([...f.service.snapshot()[0].parents], ["source-A"]);
    f.progress();
    assert.equal(f.view.phase(work.id), "finding-pdf");
    f.saved.resolve(result());
    await tick();
    assert.equal(f.view.outcome?.work.title, "Reference B");
    assert.isEmpty(f.service.snapshot());
    assert.isUndefined(f.view.phase(work.id));
    f.view.dismiss();
    assert.isUndefined(f.view.outcome);
    f.view.close();
    f.service.stop();
  });

  it("rechecks copies after choosing and preserves existing collection membership", async function () {
    const f = fixture();
    let reads = 0;
    f.adapter.index = async () => (++reads === 1 ? new Map() : present());
    await f.view.start(work, "source-A");
    await tick();
    assert.isEmpty(f.accepted);
    assert.deepEqual(f.found, [[9]]);
    f.view.close();
    f.service.stop();
  });

  it("does not open a chooser when every writable library already has the work", async function () {
    const f = fixture();
    f.adapter.index = async () => present();
    f.adapter.writable = () => [2];
    await f.view.start(work, "source-A");
    assert.equal(f.choices(), 0);
    assert.isEmpty(f.accepted);
    f.view.close();
    f.service.stop();
  });

  it("ignores an unconfirmed destination returned after its window closes", async function () {
    const f = fixture(),
      choice = deferred<CitationDestination | undefined>();
    f.adapter.choose = async () => choice.promise;
    const pending = f.view.start(work, "source-A");
    await tick();
    f.view.close();
    const changed = f.changes();
    choice.resolve({ libraryID: 2 });
    await pending;
    await tick();
    assert.isEmpty(f.accepted);
    assert.equal(f.changes(), changed);
    f.service.stop();
  });

  it("continues confirmed work if the window closes during final duplicate recheck", async function () {
    const f = fixture(),
      index = deferred<LocalCitationLibraryIndex>();
    let reads = 0;
    f.adapter.index = async () => (++reads === 1 ? new Map() : index.promise);
    const pending = f.view.start(work, "source-A");
    await tick();
    assert.equal(reads, 2);
    f.view.close();
    const changed = f.changes();
    index.resolve(new Map());
    await pending;
    await tick();
    assert.lengthOf(f.accepted, 1);
    f.saved.resolve(result());
    await tick();
    assert.equal(f.changes(), changed);
    assert.isUndefined(f.view.outcome);
    f.service.stop();
  });

  it("does not admit an old confirmed request after the import service restarts", async function () {
    const f = fixture(),
      index = deferred<LocalCitationLibraryIndex>();
    let reads = 0;
    f.adapter.index = async () => (++reads === 1 ? new Map() : index.promise);
    const pending = f.view.start(work, "source-A");
    const settled = Promise.allSettled([pending]);
    await tick();
    assert.equal(reads, 2);
    f.view.close();
    f.service.stop();
    f.service.restart();
    index.resolve(new Map());
    await settled;
    await tick();
    assert.isEmpty(
      f.accepted,
      "old confirmation cannot enter the new lifetime",
    );
    assert.isEmpty(f.service.snapshot());
    f.service.stop();
  });

  it("retains saved-item evidence on filing failure after the service drops its record", async function () {
    const f = fixture();
    await f.view.start(work, "source-A");
    await tick();
    const saved = {
      ...result(),
      collectionStatus: "failed" as const,
      collectionError: "Metadata saved; destination was deleted",
    };
    f.saved.resolve(saved);
    await tick();
    assert.equal(f.view.outcome?.phase, "failed");
    assert.strictEqual(f.view.outcome?.result?.item, saved.item);
    assert.equal(f.view.outcome?.error, saved.collectionError);
    assert.isEmpty(f.service.snapshot());
    f.view.close();
    f.service.stop();
  });

  it("shares accepted saves across windows without tying one owner's close to another", async function () {
    const f = fixture();
    const other = new ReferenceImports(f.service, "window-b", f.adapter);
    await f.view.start(work, "source-A");
    await other.start(work, "source-C");
    await tick();
    assert.lengthOf(f.accepted, 1);
    f.view.close();
    f.saved.resolve(result());
    await tick();
    assert.equal(other.outcome?.phase, "complete");
    assert.isUndefined(f.view.outcome);
    other.close();
    f.service.stop();
  });

  // Faults: a card and the list of one window that each offer the same work
  // while the other adds it; the end of it told by both.
  for (const starter of ["list", "card"] as const)
    it(`shows in the ${starter === "list" ? "card" : "list"} what the ${starter} of the same window adds, and tells the end once`, async function () {
      const f = fixture(),
        choice = deferred<CitationDestination | undefined>();
      let choices = 0;
      f.adapter.choose = async () => {
        choices++;
        return choice.promise;
      };
      let painted: string | undefined;
      const card = new ReferenceImports(f.service, "window-a-card", {
        ...f.adapter,
        choose: () => f.adapter.choose(),
        changed: () => {
          painted = other.phase(work.id);
          f.adapter.changed();
        },
      });
      const [one, other] = starter === "list" ? [f.view, card] : [card, f.view];
      const elsewhere = new ReferenceImports(f.service, "window-b", f.adapter);
      const adding = one.start(work, "source-A");
      await tick();
      const changed = f.changes();
      for (const phase of ["choosing", "importing", "finding-pdf"] as const) {
        if (phase === "importing") {
          choice.resolve({ libraryID: 2 });
          await adding;
          await tick();
        }
        if (phase === "finding-pdf") f.progress();
        assert.equal(one.phase(work.id), phase);
        assert.equal(other.phase(work.id), phase, "the other says it too");
        assert.equal(painted, phase, "and is painted again");
        assert.isUndefined(elsewhere.phase(work.id), "another window may join");
        await other.start(work, "source-A");
        assert.equal(choices, 1, "no second choice");
      }
      assert.isAbove(f.changes(), changed);
      f.saved.resolve(result());
      await tick();
      assert.equal(one.outcome?.phase, "complete");
      assert.isUndefined(other.outcome);
      assert.isUndefined(other.phase(work.id));
      assert.lengthOf(f.accepted, 1);
      for (const view of [f.view, card, elsewhere]) view.close();
      f.service.stop();
    });

  it("offers the work again on both when the choice is cancelled", async function () {
    const f = fixture();
    f.adapter.choose = async () => undefined;
    const card = new ReferenceImports(f.service, "window-a-card", f.adapter);
    await card.start(work, "source-A");
    assert.isUndefined(card.phase(work.id));
    assert.isUndefined(f.view.phase(work.id));
    for (const view of [f.view, card]) view.close();
    f.service.stop();
  });

  it("follows an existing Citation import even when it stores a short OpenAlex ID", async function () {
    const f = fixture();
    f.service.start(
      { ...referenceImportWork(work), id: "W2" },
      { libraryID: 2, collectionID: 20 },
      "citation-window",
      "citation-source",
    );
    await f.view.start(work, "source-A");
    await tick();
    assert.equal(f.view.phase("W2"), "importing");
    assert.lengthOf(f.accepted, 1);
    f.saved.resolve(result());
    await tick();
    assert.equal(f.view.outcome?.phase, "complete");
    f.view.close();
    f.service.stop();
  });
});
