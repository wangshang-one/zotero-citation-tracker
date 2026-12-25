import { assert } from "chai";
import {
  buildLocalCitationLibraryIndex,
  directCollectionLocations,
  classifyCitingWorkInLibraries,
  formatZoteroItemLibraryLocation,
  representativeCollectionLocation,
  LocalCitationLibraryIndexService,
  zoteroItems,
  type LocalCitationLibraryAdapter,
  type LocalCitationLibraryNotifierAdapter,
  type LocalCitationLibraryNotifierEvent,
  type LocalCitationLibraryNotifierType,
} from "../src/modules/citationLibrary";
import type { OpenAlexCitingWork } from "../src/modules/openalex";
import { Clock } from "./testClock";

function work(doi: string | null): OpenAlexCitingWork {
  return {
    id: "https://openalex.org/W1",
    title: "Citing work",
    publication_date: "2026-01-01",
    doi,
    primary_location: null,
    best_oa_location: null,
  };
}

describe("local citation library", function () {
  it("formats a monitored paper's library and collection locations", function () {
    assert.equal(formatZoteroItemLibraryLocation("My Library"), "My Library");
    assert.equal(
      formatZoteroItemLibraryLocation("My Library", {
        path: "Topics / Methods",
      }),
      "My Library / Topics / Methods",
    );
  });

  it("preserves direct ancestor and descendant memberships", function () {
    const locations = directCollectionLocations([
      {
        collectionID: 1,
        path: "Projects / Current / 示例大学",
        depth: 3,
        ancestorCollectionIDs: [10, 11],
      },
      {
        collectionID: 2,
        path: "Projects / Current / 示例大学 / Example Researcher（示例研究者）",
        depth: 4,
        ancestorCollectionIDs: [1, 10, 11],
      },
      {
        collectionID: 3,
        path: "My Publications",
        depth: 1,
        ancestorCollectionIDs: [],
      },
    ]);

    assert.deepEqual(
      locations.map((location) => location.collectionID),
      [3, 1, 2],
    );
    assert.equal(representativeCollectionLocation(locations)?.collectionID, 2);
  });

  const adapter: LocalCitationLibraryAdapter = {
    listLibraries: () => [
      { libraryID: 1, name: "My Library", type: "user" },
      { libraryID: 2, name: "Group Library", type: "group" },
      { libraryID: 3, name: "Feed", type: "feed" },
    ],
    listItems: async (libraryID) => {
      if (libraryID === 1) {
        return [
          {
            itemID: 11,
            itemKey: "USERITEM",
            doi: "HTTPS://DOI.ORG/10.1000/ABC",
            collectionIDs: [101],
            collectionPaths: ["Research / Current"],
          },
        ];
      }
      if (libraryID === 2) {
        return [
          {
            itemID: 22,
            itemKey: "GROUPITEM",
            doi: "doi:10.1000/group",
            collectionIDs: [],
            collectionPaths: [],
          },
        ];
      }
      throw new Error("feed libraries must not be scanned");
    },
  };

  it("normalizes DOI values and identifies a target-library match", async function () {
    const index = await buildLocalCitationLibraryIndex(adapter);
    const status = classifyCitingWorkInLibraries(
      work("https://doi.org/10.1000/abc"),
      1,
      index,
    );

    assert.equal(status.kind, "in-target-library");
    assert.equal(status.normalizedDoi, "10.1000/abc");
    assert.deepEqual(
      status.targetLibraryMatches.map((match) => match.itemID),
      [11],
    );
    assert.deepEqual(status.targetLibraryLocations, [
      {
        libraryName: "My Library",
        itemCount: 1,
        collectionPaths: ["Research / Current"],
        includesLibraryRoot: false,
      },
    ]);
  });

  it("lets Zotero process UI tasks while indexing a large library", async function () {
    const rows = Array.from({ length: 4096 }, (_, index) => ({
      itemID: index + 1,
      itemKey: `WORK${index}`,
      doi: `10.1000/work${index}`,
      collectionIDs: [] as number[],
      collectionPaths: [] as string[],
    }));
    let painted = false;
    const turn = new Promise<void>((resolve) =>
      setTimeout(() => {
        painted = true;
        resolve();
      }, 0),
    );
    const index = await buildLocalCitationLibraryIndex({
      listLibraries: () => [{ libraryID: 1, name: "My Library", type: "user" }],
      listItems: async () => rows,
    });
    assert.isTrue(painted);
    assert.equal(index.size, rows.length);
    await turn;
  });

  it("loads Zotero item objects in yielding batches", async function () {
    const batches: number[][] = [];
    const ids = Array.from({ length: 260 }, (_, index) => index + 1);
    let painted = false;
    const turn = new Promise<void>((resolve) =>
      setTimeout(() => {
        painted = true;
        resolve();
      }, 0),
    );
    const matches = await zoteroItems(1, {
      getAll: async (libraryID, onlyTopLevel, includeDeleted, asIDs) => {
        assert.deepEqual(
          [libraryID, onlyTopLevel, includeDeleted, asIDs],
          [1, true, false, true],
        );
        return ids;
      },
      getAsync: async (batch) => {
        batches.push(batch);
        return batch.map(
          (id) =>
            ({
              id,
              key: `WORK${id}`,
              deleted: false,
              isRegularItem: () => true,
              isTopLevelItem: () => true,
              getField: () => (id === 2 ? "" : `10.1000/work${id}`),
              getCollections: () => [],
            }) as unknown as Zotero.Item,
        );
      },
    });
    assert.deepEqual(
      batches.map((batch) => batch.length),
      [128, 128, 4],
    );
    assert.isTrue(painted);
    assert.equal(matches.length, 259);
    assert.equal(matches[0].itemID, 1);
    assert.equal(matches.at(-1)?.itemID, 260);
    await turn;
  });

  it("distinguishes matches in another library", async function () {
    const index = await buildLocalCitationLibraryIndex(adapter);
    const status = classifyCitingWorkInLibraries(
      work("10.1000/group"),
      1,
      index,
    );

    assert.equal(status.kind, "in-other-library");
    assert.equal(status.otherLibraryMatches[0].libraryName, "Group Library");
  });

  it("distinguishes absent and DOI-less citing works", async function () {
    const index = await buildLocalCitationLibraryIndex(adapter);
    assert.equal(
      classifyCitingWorkInLibraries(work("10.1000/missing"), 1, index).kind,
      "not-in-library",
    );
    assert.equal(
      classifyCitingWorkInLibraries(work(null), 1, index).kind,
      "unmatchable",
    );
  });

  it("keeps duplicate DOI items from user and group libraries", async function () {
    const duplicateAdapter: LocalCitationLibraryAdapter = {
      listLibraries: adapter.listLibraries,
      listItems: async (libraryID) =>
        libraryID === 1
          ? [
              {
                itemID: 11,
                itemKey: "USERITEM",
                doi: "10.1000/shared",
                collectionIDs: [],
                collectionPaths: [],
              },
              {
                itemID: 12,
                itemKey: "USERDUPLICATE",
                doi: "https://doi.org/10.1000/shared",
                collectionIDs: [101],
                collectionPaths: ["Research / Current"],
              },
            ]
          : [
              {
                itemID: 22,
                itemKey: "GROUPITEM",
                doi: "doi:10.1000/shared",
                collectionIDs: [],
                collectionPaths: [],
              },
            ],
    };

    const index = await buildLocalCitationLibraryIndex(duplicateAdapter);
    assert.deepEqual(
      index.get("10.1000/shared")?.map((match) => match.itemID),
      [11, 12, 22],
    );

    const status = classifyCitingWorkInLibraries(
      work("10.1000/shared"),
      1,
      index,
    );
    assert.deepEqual(status.targetLibraryLocations, [
      {
        libraryName: "My Library",
        itemCount: 2,
        collectionPaths: ["Research / Current"],
        includesLibraryRoot: true,
      },
    ]);
    assert.deepEqual(status.otherLibraryLocations, [
      {
        libraryName: "Group Library",
        itemCount: 1,
        collectionPaths: [],
        includesLibraryRoot: true,
      },
    ]);
    const displayLocations = JSON.stringify({
      target: status.targetLibraryLocations,
      other: status.otherLibraryLocations,
    });
    assert.notInclude(displayLocations, "itemID");
    assert.notInclude(displayLocations, "itemKey");
    assert.notInclude(displayLocations, "libraryID");
    assert.notInclude(displayLocations, "collectionIDs");
  });

  describe("index service", function () {
    function notifierHarness(): {
      adapter: LocalCitationLibraryNotifierAdapter;
      notify: (
        event: LocalCitationLibraryNotifierEvent,
        type: LocalCitationLibraryNotifierType,
      ) => void;
      unregisterCount: () => number;
    } {
      let observer:
        | ((
            event: LocalCitationLibraryNotifierEvent,
            type: LocalCitationLibraryNotifierType,
          ) => void)
        | undefined;
      let unregistered = 0;
      return {
        adapter: {
          register: (notify) => {
            observer = notify;
            return "test-local-library-index";
          },
          unregister: () => {
            observer = undefined;
            unregistered += 1;
          },
        },
        notify: (event, type) => observer?.(event, type),
        unregisterCount: () => unregistered,
      };
    }

    function mutableAdapter() {
      let items = [
        {
          itemID: 11,
          itemKey: "ITEM",
          doi: "10.1000/initial",
          collectionIDs: [] as number[],
          collectionPaths: [] as string[],
        },
      ];
      let scans = 0;
      const adapter: LocalCitationLibraryAdapter = {
        listLibraries: () => [
          { libraryID: 1, name: "My Library", type: "user" },
        ],
        listItems: async () => {
          scans += 1;
          return items;
        },
      };
      return {
        adapter,
        scans: () => scans,
        replaceItems: (nextItems: typeof items) => {
          items = nextItems;
        },
      };
    }

    it("builds lazily once and deduplicates concurrent callers", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
      );
      service.initialize();

      assert.equal(source.scans(), 0);
      const [first, second] = await Promise.all([
        service.getIndex(),
        service.getIndex(),
      ]);
      assert.strictEqual(first, second);
      assert.equal(source.scans(), 1);
      assert.strictEqual(await service.getIndex(), first);
      assert.equal(source.scans(), 1);
      service.dispose();
    });

    it("coalesces a burst of Zotero changes before scanning and cancels notifications on disposal", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      let updates = 0;
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
        () => updates++,
      );
      service.initialize();
      await service.getIndex();
      notifier.notify("modify", "item");
      notifier.notify("modify", "collection");
      assert.equal(updates, 0);
      const refreshed = service.getIndex();
      await new Promise((resolve) => setTimeout(resolve, 50));
      notifier.notify("modify", "item");
      assert.equal(
        source.scans(),
        1,
        "the old scan is not restarted mid-burst",
      );
      await refreshed;
      assert.equal(source.scans(), 2);
      assert.equal(updates, 1);
      service.reset();
      service.dispose();
      await new Promise((resolve) => setTimeout(resolve, 170));
      assert.equal(updates, 1);
    });

    // The time is the test's: a busy computer cannot use up the wait that is measured.
    it("bounds detail waiting during continuous changes and rebuilds after they stop", async function () {
      const clock = new Clock();
      clock.install(0);
      try {
        const source = mutableAdapter();
        const notifier = notifierHarness();
        let updates = 0;
        const service = new LocalCitationLibraryIndexService(
          source.adapter,
          notifier.adapter,
          () => updates++,
          { quietMs: 30, maxWaitMs: 90 },
        );
        service.initialize();
        await service.getIndex();
        source.replaceItems([
          {
            itemID: 22,
            itemKey: "NEW",
            doi: "10.1000/new",
            collectionIDs: [],
            collectionPaths: [],
          },
        ]);
        notifier.notify("modify", "item");
        let refreshed: Awaited<ReturnType<typeof service.getIndex>> | undefined;
        const waiting = service.getIndex().then((index) => {
          refreshed = index;
        });
        // A change every 10 ms never leaves the quiet of 30 ms.
        let waited = 0;
        while (!refreshed && waited < 1000) {
          await clock.pass(10);
          waited += 10;
          notifier.notify("modify", "item");
        }
        assert.equal(waited, 90, "the index comes at the end of the wait");
        await waiting;
        assert.isTrue(refreshed!.has("10.1000/new"));
        assert.isAbove(updates, 0, "the UI receives an update mid-stream");
        await clock.pass(30);
        assert.isTrue((await service.getIndex()).has("10.1000/new"));
        service.dispose();
      } finally {
        clock.restore();
      }
    });

    it("does not cache an overtaken long scan and schedules a corrective refresh", async function () {
      const oldItem = {
        itemID: 11,
        itemKey: "OLD",
        doi: "10.1000/old",
        collectionIDs: [] as number[],
        collectionPaths: [] as string[],
      };
      let rows = [oldItem];
      let scans = 0;
      let releaseScan: (() => void) | undefined;
      const adapter: LocalCitationLibraryAdapter = {
        listLibraries: () => [
          { libraryID: 1, name: "My Library", type: "user" },
        ],
        listItems: async () => {
          scans++;
          const captured = rows;
          if (scans === 2)
            await new Promise<void>((resolve) => {
              releaseScan = resolve;
            });
          return captured;
        },
      };
      const notifier = notifierHarness();
      let updates = 0;
      const service = new LocalCitationLibraryIndexService(
        adapter,
        notifier.adapter,
        () => updates++,
        { quietMs: 30, maxWaitMs: 90 },
      );
      service.initialize();
      await service.getIndex();
      notifier.notify("modify", "item");
      const pending = service.getIndex();
      await new Promise((resolve) => setTimeout(resolve, 45));
      assert.equal(scans, 2);
      rows = [{ ...oldItem, itemID: 22, itemKey: "NEW", doi: "10.1000/new" }];
      notifier.notify("modify", "item");
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.isFunction(releaseScan);
      releaseScan?.();
      const provisional = await pending;
      assert.isTrue(provisional.has("10.1000/old"));
      assert.isFalse(provisional.has("10.1000/new"));
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.isAtLeast(updates, 3);
      const current = await service.getIndex();
      assert.isFalse(current.has("10.1000/old"));
      assert.isTrue(current.has("10.1000/new"));
      assert.equal(scans, 3);
      service.dispose();
    });

    it("invalidates after item changes and removes deleted items", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
      );
      service.initialize();

      const initial = await service.getIndex();
      assert.isTrue(initial.has("10.1000/initial"));
      source.replaceItems([]);
      notifier.notify("delete", "item");

      const rebuilt = await service.getIndex();
      assert.isFalse(rebuilt.has("10.1000/initial"));
      assert.equal(source.scans(), 2);
      service.dispose();
    });

    it("invalidates collection locations and loaded group libraries", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
      );
      service.initialize();
      await service.getIndex();

      notifier.notify("modify", "collection-item");
      await service.getIndex();
      notifier.notify("modify", "collection");
      await service.getIndex();
      notifier.notify("add", "group");
      await service.getIndex();
      assert.equal(source.scans(), 4);
      service.dispose();
    });

    it("unregisters and rejects future access after shutdown", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
      );
      service.initialize();
      await service.getIndex();
      service.dispose();
      service.dispose();

      assert.equal(notifier.unregisterCount(), 1);
      let error: unknown;
      try {
        await service.getIndex();
      } catch (caught) {
        error = caught;
      }
      assert.match(String(error), /disposed/);
    });

    it("supports reinitialization after disposal", async function () {
      const source = mutableAdapter();
      const notifier = notifierHarness();
      const service = new LocalCitationLibraryIndexService(
        source.adapter,
        notifier.adapter,
      );
      service.initialize();
      await service.getIndex();
      service.dispose();

      service.initialize();
      const rebuilt = await service.getIndex();

      assert.isTrue(rebuilt.has("10.1000/initial"));
      assert.equal(source.scans(), 2);
      assert.equal(notifier.unregisterCount(), 1);
      service.dispose();
      assert.equal(notifier.unregisterCount(), 2);
    });
  });
});
