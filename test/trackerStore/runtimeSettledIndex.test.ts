import { assert } from "chai";
import { CitationImportOperations } from "../../src/modules/citationImportOperations";
import { ReferenceImports } from "../../src/modules/referenceImports";
import { parseRelationshipWork } from "../../src/modules/relationshipData";
import {
  rebuildTrackerLibraryIndex,
  settledTrackerCitationIndex,
  trackerCitationLibraryIndex,
} from "../../src/modules/trackerStoreAccess";
import { a, b, deferred, fakeLibrary, until } from "./fixtures";

const reference = parseRelationshipWork(
  { id: "W2", title: b.title, doi: b.doi },
  "metadata",
);

describe("settled store index for References import", function () {
  this.timeout(15000);
  let library: ReturnType<typeof fakeLibrary>;
  let getAsync: typeof Zotero.Items.getAsync;

  beforeEach(function () {
    getAsync = Zotero.Items.getAsync;
    library = fakeLibrary();
    Zotero.Items.getAsync = (async (ids: number[]) =>
      library.items.filter((item) =>
        ids.includes(item.id),
      )) as typeof Zotero.Items.getAsync;
  });

  // fakeLibrary owns the other Zotero lookups. Restore this extra seam too.
  afterEach(function () {
    Zotero.Items.getAsync = getAsync;
    library.restore();
  });

  function holdScan(...items: (typeof library.items)[number][]) {
    let entered = false;
    const release = deferred();
    Zotero.Items.getAll = (async () => {
      entered = true;
      await release.promise;
      return items.map((item) => item.id);
    }) as unknown as typeof Zotero.Items.getAll;
    return {
      entered: () => until(() => entered, "library enumeration began"),
      release: release.resolve,
      fail: release.reject,
    };
  }

  it("refuses a read of the old library index", function () {
    assert.throws(() => trackerCitationLibraryIndex(), /old library index/);
  });

  it("waits for the in-flight build instead of starting a second scan", async function () {
    const scan = holdScan(library.items[1]);
    const build = rebuildTrackerLibraryIndex();
    let ready = false;
    const settled = settledTrackerCitationIndex().then((index) => {
      ready = true;
      return index;
    });
    try {
      await scan.entered();
      Zotero.Items.getAll = (async () => {
        throw new Error("unexpected second scan");
      }) as typeof Zotero.Items.getAll;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.isFalse(ready);
      scan.release();
      assert.equal((await settled).get(b.doi)?.[0].itemID, library.items[1].id);
    } finally {
      scan.release();
      await Promise.allSettled([build, settled]);
    }
  });

  async function failBuild() {
    const scan = holdScan();
    const observed = rebuildTrackerLibraryIndex().catch(
      (error: unknown) => error,
    );
    await scan.entered();
    const error = new Error("library enumeration failed");
    scan.fail(error);
    assert.strictEqual(await observed, error);
  }

  it("builds again after the last scan failed", async function () {
    await failBuild();
    const retry = holdScan(library.items[1]);
    const settled = settledTrackerCitationIndex();
    try {
      await retry.entered();
      retry.release();
      assert.isTrue((await settled).has(b.doi));
    } finally {
      retry.release();
      await Promise.allSettled([settled]);
    }
  });

  for (const outcome of ["completes", "rejects"] as const) {
    it(`uses the replacement when an on-demand retry is superseded and ${outcome}`, async function () {
      await failBuild();
      const old = holdScan(library.items[0]);
      const settled = settledTrackerCitationIndex();
      // Observe rejection immediately, then assert the same promise below.
      void settled.catch(() => undefined);
      try {
        await old.entered();
        const next = holdScan(library.items[1]);
        const replacement = rebuildTrackerLibraryIndex();
        try {
          await next.entered();
          next.release();
          await replacement;
          if (outcome === "rejects")
            old.fail(new Error("obsolete retry failed"));
          else old.release();
          const index = await settled;
          assert.isFalse(index.has(a.doi), "obsolete membership escaped");
          assert.isTrue(index.has(b.doi), "replacement membership is missing");
        } finally {
          next.release();
          await Promise.allSettled([replacement]);
        }
      } finally {
        old.release();
        await Promise.allSettled([settled]);
      }
    });
  }

  it("rechecks confirmed References imports before treating membership as absent", async function () {
    // This is the real References import command and operation service. Only
    // the native destination choice, final save and library enumeration are controlled.
    let opened = false;
    const confirm = deferred();
    const found: number[][] = [];
    let saves = 0;
    const service = new CitationImportOperations({
      import: async () => {
        saves++;
        throw new Error("duplicate reference save");
      },
    });
    const command = new ReferenceImports(service, "settled-index", {
      index: settledTrackerCitationIndex,
      writable: () => [b.libraryID],
      choose: async () => {
        opened = true;
        await confirm.promise;
        return { libraryID: b.libraryID };
      },
      existing: (_work, ids) => found.push([...ids]),
      changed: () => undefined,
    });
    const initial = holdScan();
    initial.release();
    await rebuildTrackerLibraryIndex();
    const importing = command.start(reference, "paper");
    void importing.catch(() => undefined);
    try {
      await until(
        () => opened,
        "the References command opened the destination chooser",
      );
      const scan = holdScan(library.items[1]);
      const rebuild = rebuildTrackerLibraryIndex();
      try {
        await scan.entered();
        confirm.resolve();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        assert.equal(saves, 0, "unknown membership cannot authorize a save");
        assert.isEmpty(
          found,
          "unknown membership cannot establish a duplicate",
        );
        scan.release();
        await importing;
        assert.equal(saves, 0);
        assert.deepEqual(found, [[library.items[1].id]]);
      } finally {
        scan.release();
        await Promise.allSettled([rebuild]);
      }
    } finally {
      confirm.resolve();
      command.close();
      service.stop();
      await Promise.allSettled([importing]);
    }
  });
});
