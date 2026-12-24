import { assert } from "chai";
// Enter the Center/Map import cycle through the application entry.
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import {
  disposeCollectionTreeCitationBadges,
  initializeCollectionTreeCitationBadges,
  refreshCollectionTreeCitationBadges,
  registerCollectionTreeCitationBadgesForWindow,
} from "../src/modules/collectionTreeCitationBadges";
import {
  citationStatusData,
  renderStatusCell,
} from "../src/modules/trackingColumn";
import { trackerStoreEnabled } from "../src/utils/trackerStoreSwitch";
import { CenterLibraryIndex } from "../src/modules/centerLibraryIndex";
import {
  disposeLocalCitationLibraryIndex,
  getLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../src/modules/citationLibrary";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { RelationshipService } from "../src/modules/relationshipService";
import {
  CitationResultCacheStore,
  createCitationResultCacheEntry,
} from "../src/modules/citationResultCache";
import { getString } from "../src/utils/locale";
import { pluginInstance } from "./pluginInstance";
import {
  runAutomaticCitationCheck,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../src/modules/automaticCheck";
import { day, oldState, supported } from "./legacyImportFixtures";
import {
  a,
  citingWork,
  deferred,
  emptyFixture,
  fakeCitingService,
  fakeLibrary,
  holdCoordinatorTurn,
  initialState,
  openCenter,
  reminderBadges,
  until,
} from "./trackerStore/fixtures";
import {
  installLocalStateRuntime,
  uninstallLocalStateRuntime,
  transactLocalState,
} from "../src/modules/localStateAccess";
import type { LocalStateRuntime } from "../src/modules/localStateRuntime";
import {
  getMonitoredPaperRefs,
  reloadMonitoringState,
} from "../src/modules/monitoringState";
import {
  getEffectiveMonitoredItems,
  getEffectiveMonitoringSnapshot,
  invalidateEffectiveMonitoringIndex,
} from "../src/modules/effectiveMonitoring";

/** A forced rebuild, the way production forces one: invalidate, then read. */
function refreshEffectiveMonitoringIndex() {
  invalidateEffectiveMonitoringIndex();
  return getEffectiveMonitoringSnapshot();
}
import {
  startMonitoringProjection,
  stopMonitoringProjection,
  getMonitoringProjectionHealth,
  retryMonitoringProjection,
  requestMonitoringProjection,
  currentMonitoringObservation,
} from "../src/modules/monitoringProjection";
import { subscribeToCitationUiChanges } from "../src/modules/citationUiInvalidation";
import { getPref, setPref } from "../src/utils/prefs";
import {
  disposeCollectionMonitoringObserver,
  initializeCollectionMonitoringObserver,
} from "../src/modules/collectionMonitoringObserver";
import {
  controlStateTasks,
  fixtureNotifier,
} from "./trackerStore/runtimeRepeatedWorkFixture";

describe("monitoring projection runtime boundaries", function () {
  let libraryIndexInitialized = false;

  before(function () {
    // Closed chrome windows can still finish work using the installed plugin.
    // Keep the test bundle's bindings for the whole file.
    const globals = globalThis as unknown as Record<string, unknown>;
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
  });

  after(function () {
    if (libraryIndexInitialized) disposeLocalCitationLibraryIndex();
  });

  function fixture() {
    let content = '{"papers":[]}';
    let collections = '{"collections":[]}';
    let citations = '{"version":1,"seeds":{}}';
    let coverage = '{"version":1,"entries":{}}';
    let generationId: string | null = null;
    const snapshot = () => ({
      revision: 1,
      generationId,
      payload: {
        monitoredPapers: content,
        monitoredCollections: collections,
        citationState: citations,
        citationCoverageState: coverage,
        syncCanonicalState: "",
        syncDocumentId: "",
        syncLogicalClockState: '{"version":1,"observedSequence":0}',
      },
    });
    const runtime = {
      readSnapshot: snapshot,
      async transact(mutator: Parameters<LocalStateRuntime["transact"]>[0]) {
        const previous = [content, citations];
        const result = await mutator(snapshot());
        content = result.monitoredPapers;
        citations = result.citationState;
        return {
          changed: previous[0] !== content || previous[1] !== citations,
          snapshot: snapshot(),
        };
      },
    } as unknown as LocalStateRuntime;
    return {
      runtime,
      changeCitations() {
        citations = '{ "version":1,"seeds":{} }';
      },
      loadHistory() {
        const saved = initialState();
        generationId = saved.generationId;
        content = saved.payload.monitoredPapers;
        citations = saved.payload.citationState;
        coverage = oldState({
          coverage: [
            {
              libraryID: a.libraryID,
              key: a.key,
              ...supported(a.doi, "W9001", day(2)),
            },
          ],
        }).payload.citationCoverageState;
      },
      setRules(
        paper: Zotero.Item,
        collection: Zotero.Collection,
        member: Zotero.Item,
      ) {
        const addedAt = "2026-09-15T00:00:00.000Z";
        content = JSON.stringify({
          papers: [
            {
              libraryID: paper.libraryID,
              key: paper.key,
              title: "Ready",
              addedAt,
            },
          ],
        });
        collections = JSON.stringify({
          collections: [
            {
              libraryID: collection.libraryID,
              key: collection.key,
              name: collection.name,
              addedAt,
            },
          ],
        });
        coverage = oldState({
          coverage: [paper, member].map((item, index) => ({
            libraryID: item.libraryID,
            key: item.key,
            ...supported(
              String(item.getField("DOI")),
              index ? "W9002" : "W9001",
              day(2),
            ),
          })),
        }).payload.citationCoverageState;
      },
      change(key = "ABCD2345") {
        content = JSON.stringify({
          papers: [
            {
              libraryID: 1,
              key,
              title: "fixture",
              addedAt: "2026-09-15T00:00:00.000Z",
            },
          ],
        });
      },
    };
  }

  it("W-2 guard retains a user-acknowledged placeholder until Unread is chosen again", async function () {
    assert.isFalse(trackerStoreEnabled());
    const f = fixture();
    const library = fakeLibrary();
    f.loadHistory();
    const cache = CitationResultCacheStore.prototype.read;
    CitationResultCacheStore.prototype.read = async (seed, target) =>
      seed === "W9001" && target.key === a.key
        ? createCitationResultCacheEntry({
            checkedAt: day(2),
            seedOpenAlexId: seed,
            totalCount: 2,
            libraryID: a.libraryID,
            itemKey: a.key,
            itemTitle: a.title,
            doi: a.doi,
            works: [{ ...citingWork("W1"), primary_location: null }],
          })
        : null;
    try {
      installLocalStateRuntime(f.runtime);
      reloadMonitoringState();
      const win = await openCenter(library.items[0], showCitationCenter);
      const row = () =>
        win.document.querySelector('[data-citation-result-entry-id$="/W2"]');
      await until(
        () => Boolean(row()),
        "the unread work without cached metadata is a placeholder",
      );
      assert.include(
        row()!.textContent,
        getString("citation-center-unavailable-unread-work", {
          args: { id: "W2" },
        }),
      );
      const mark = row()!.querySelector(
        '[data-citation-read-action="read"]',
      ) as HTMLButtonElement;
      assert.isFalse(mark.disabled);
      mark.click();
      await until(
        () => reminderBadges(win, row()).includes("read"),
        "the acknowledged placeholder remains visible",
      );
      const filter = win.document.querySelector<XULMenuListElement>(
        "[data-center-filter]",
      )!;
      filter.value = "new";
      filter.dispatchEvent(new win.Event("command"));
      await until(
        () => !row(),
        "choosing Unread again removes the acknowledged placeholder",
      );
    } finally {
      disposeCitationCenter();
      CitationResultCacheStore.prototype.read = cache;
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
      library.restore();
    }
  });

  it("W-11 guard refreshes the released Center index on each opening", async function () {
    assert.isFalse(trackerStoreEnabled());
    const library = fakeLibrary();
    const refresh = CenterLibraryIndex.prototype.refresh;
    let refreshes = 0;
    CenterLibraryIndex.prototype.refresh = function () {
      refreshes++;
      return refresh.call(this);
    };
    try {
      for (const count of [1, 2]) {
        const win = await openCenter(library.items[0], showCitationCenter);
        await until(
          () => refreshes === count,
          "this window starts its own index refresh",
        );
        disposeCitationCenter();
        await until(
          () => win.closed,
          "the first Center closes before another opening",
        );
      }
    } finally {
      disposeCitationCenter();
      CenterLibraryIndex.prototype.refresh = refresh;
      library.restore();
    }
  });

  for (const order of [
    "initial success",
    "initial failure",
    "becomes pending",
    "resumes full pass",
  ] as const) {
    const rejects = order === "initial failure";
    const previouslyReady =
      order === "becomes pending" || order === "resumes full pass";
    const passGuard = order === "resumes full pass";
    const title = previouslyReady
      ? passGuard
        ? "case 9 the released remainder completes the original full pass after B waits for its turn"
        : "case 8 a native notice announces that the released mounted set became unknown, including both maps"
      : `W-4/W-14 released mode stays unavailable until the native group load ${rejects ? "fails" : "succeeds"}`;
    it(title, async function () {
      this.timeout(30000);
      assert.isFalse(
        trackerStoreEnabled(),
        "run with the released build switch off",
      );
      const f = fixture();
      const clock = controlStateTasks();
      const release = deferred();
      const entered = deferred();
      let libID = 2099999850;
      while (Zotero.Groups.exists(libID)) libID--;
      const group = new Zotero.Group({
        groupID: libID,
        name: "Pending monitoring test",
        description: "",
        version: 1,
      });
      group.editable = true;
      group.filesEditable = true;
      const item = new Zotero.Item("journalArticle");
      item.setField("title", "Ready paper beside an unloaded group");
      item.setField("DOI", "10.1000/w4-ready");
      const checkMode = getPref("checkMode");
      const lastRun = getPref("autoCheckLastRun");
      const lastAttempt = getPref("autoCheckLastAttempt");
      const recovery = getPref("autoCheckRecoveryState");
      const host = Zotero.getMainWindow();
      const frame = host.document.createXULElement("iframe") as XULElement & {
        contentWindow: Window | null;
      };
      frame.setAttribute("nodefaultsrc", "true");
      frame.style.cssText =
        "width:300px;height:100px;position:fixed;left:-350px";
      host.document.documentElement!.append(frame);
      frame.getBoundingClientRect();
      let completion: Promise<void> | undefined;
      const load = group.waitForDataLoad;
      const loadFailure = new Error("fixture native group load failed");
      const requests: string[] = [];
      let bRequestedWhilePending = false;
      let bTurn: ReturnType<typeof holdCoordinatorTurn> | undefined;
      let activePass: ReturnType<typeof runAutomaticCitationCheck> | undefined;
      let restoreRequests: (() => void) | undefined;
      let restoreRelationships: (() => void) | undefined;
      const paintedMaps: string[] = [];
      async function showMap(
        win: Window,
        view: "citations-map" | "references-map",
        pending = false,
      ) {
        const viewMenu =
          win.document.querySelector<XULMenuListElement>("[data-center-view]")!;
        viewMenu.value = view;
        viewMenu.dispatchEvent(new win.Event("command", { bubbles: true }));
        await until(
          () =>
            win.document.documentElement!.getAttribute(
              "data-citation-center-view",
            ) === view,
          `${view} is the active map`,
        );
        if (pending) {
          // Both graph sessions were loaded while ready. Their render is
          // queued as a microtask on switching views. An unknown set may
          // withdraw the graph, so do not wait for a node (or the marker
          // whose absence this test is meant to detect).
          await new Promise<void>((resolve) =>
            Services.tm.dispatchToMainThread(resolve),
          );
        } else {
          await until(
            () =>
              Boolean(
                win.document.querySelector(
                  '#citation-center-map [data-map-node="W2"]',
                ),
              ),
            `${view} draws its local fixture work`,
            () => clock.drain(true),
          );
        }
        return win.document.querySelector("#citation-center-map")!;
      }
      let redraws = 0;
      const unsub = subscribeToCitationUiChanges(({ kind }) => {
        if (kind === "monitoring") {
          redraws++;
          refreshCollectionTreeCitationBadges();
        }
      });
      try {
        setPref("checkMode", "manual");
        if (previouslyReady && !passGuard) {
          // Earlier Center fixtures can have cached an index in this test
          // bundle. Register the real invalidation observer before creating
          // the native group, collection and papers for this case.
          initializeLocalCitationLibraryIndex();
          libraryIndexInitialized = true;
        }
        await group.saveTx();
        await item.saveTx();
        const collection = new Zotero.Collection();
        (collection as { libraryID: number }).libraryID = group.libraryID;
        collection.name = "Unloaded monitored collection";
        await collection.saveTx();
        const member = new Zotero.Item("journalArticle");
        member.libraryID = group.libraryID;
        member.setField("title", "Collection-only monitoring");
        member.setField("DOI", "10.1000/w4-member");
        member.addToCollection(collection.id);
        await member.saveTx();
        f.setRules(item, collection, member);
        installLocalStateRuntime(f.runtime);
        reloadMonitoringState();
        let mounted: Window | undefined;
        if (previouslyReady) {
          if (!passGuard) {
            const instance = pluginInstance()!;
            const relationships = instance.data.relationships;
            const anchorDoi = String(item.getField("DOI"));
            const memberDoi = String(member.getField("DOI"));
            const facts = (id: string) => ({
              ...citingWork(id),
              doi: "https://doi.org/" + (id === "W2" ? memberDoi : anchorDoi),
              referenced_works: id === "W2" ? ["W9001"] : ["W2"],
              cited_by_count: id === "W2" ? 0 : 1,
            });
            instance.data.relationships = new RelationshipService(
              new OpenAlexRelationshipReader(async (query) => {
                if (query.kind === "work")
                  return facts(
                    query.target.kind === "id" ? query.target.value : "W9001",
                  );
                if (query.kind === "citing")
                  return {
                    results: [facts("W2")],
                    meta: { count: 1, next_cursor: null },
                  };
                return { results: query.ids.map(facts) };
              }),
            );
            restoreRelationships = () => {
              instance.data.relationships = relationships;
            };
          }
          initializeCollectionMonitoringObserver();
          startMonitoringProjection();
          await clock.drain();
          assert.exists(
            currentMonitoringObservation(),
            "the released set starts known",
          );
          if (!passGuard) {
            const index = await getLocalCitationLibraryIndex();
            assert.include(
              index
                .get(String(member.getField("DOI")))
                ?.map(({ itemID }) => itemID) ?? [],
              member.id,
              "the released native index contains the group's new DOI",
            );
          }
          mounted = await openCenter(item, showCitationCenter);
          await until(
            () =>
              Boolean(
                mounted!.document.querySelector(
                  `[data-citation-center-paper-key$="${item.key}"]`,
                ),
              ),
            "the Center first paints its known set",
          );
          if (!passGuard) {
            for (const view of ["references-map", "citations-map"] as const) {
              const map = await showMap(mounted, view);
              await until(
                () =>
                  Boolean(
                    map.querySelector('[data-map-node="W2"].map-monitored'),
                  ),
                `${view}: the known map initially highlights the group paper`,
                () => clock.drain(true),
              );
              assert.exists(
                map.querySelector('[data-map-node="W2"].map-monitored'),
                "the known map initially highlights the group paper",
              );
            }
            mounted.document
              .querySelector<HTMLButtonElement>("#citation-center-filter-all")!
              .click();
          }
        }
        if (passGuard) {
          restoreRequests = await fakeCitingService(
            await emptyFixture(),
            (seed) => {
              requests.push(seed);
              if (seed === "W9002" && !group.getDataLoaded("item"))
                bRequestedWhilePending = true;
              return [citingWork("W1")];
            },
          );
          setPref("autoCheckRecoveryState", "");
          setPref("autoCheckLastRun", day(1));
          setPref("checkMode", "automatic");
          startAutomaticCitationChecks();
          bTurn = holdCoordinatorTurn(member);
          activePass = runAutomaticCitationCheck();
          await Promise.race([
            bTurn.queued,
            activePass.then(() =>
              assert.fail(
                "the full released pass reaches B's coordinator wait",
              ),
            ),
          ]);
          assert.deepEqual(
            requests,
            ["W9001"],
            "the released full pass checked A before waiting for B",
          );
        }
        const cached = group as typeof group & {
          _dataLoaded: { item?: boolean };
          _dataLoadedDeferreds: { item?: unknown };
        };
        (Zotero.Items.unload as unknown as (id: number) => void).call(
          Zotero.Items,
          member.id,
        );
        await Zotero.Items.init();
        delete cached._dataLoaded.item;
        delete cached._dataLoadedDeferreds.item;
        const lookup = (() => {
          try {
            return Zotero.Items.getByLibraryAndKey(group.libraryID, member.key);
          } catch (error) {
            return error;
          }
        })();
        assert.propertyVal(lookup as object, "name", "UnloadedDataException");
        if (!previouslyReady) invalidateEffectiveMonitoringIndex();
        group.waitForDataLoad = function (type) {
          if (type !== "item") return load.call(this, type);
          completion ??= (async () => {
            entered.resolve();
            await release.promise;
            if (rejects) throw loadFailure;
            await load.call(this, type);
          })();
          return completion;
        };
        initializeCollectionMonitoringObserver();
        startMonitoringProjection();
        initializeCollectionTreeCitationBadges();
        const doc = frame.contentWindow!.document;
        const tree = doc.createElement("div");
        tree.id = "collection-tree";
        tree.innerHTML =
          '<div id="collection-tree-row-0"><span class="cell label primary">Group collection</span></div>';
        doc.body!.append(tree);
        const badgeWindow = {
          document: doc,
          MutationObserver: host.MutationObserver,
          ZoteroPane: {
            collectionsView: {
              waitForLoad: async () => {},
              getRow: () => ({ id: "C" + collection.id }),
            },
          },
        } as unknown as Window;
        await registerCollectionTreeCitationBadgesForWindow(badgeWindow);
        const win = mounted ?? (await openCenter(item, showCitationCenter));
        const beforeNotice = redraws;
        if (previouslyReady) {
          group.updateLastSyncTime();
          await group.saveTx();
          await clock.drain();
        }
        await entered.promise;
        assert.isFalse(
          Boolean(group.getDataLoaded("item")),
          "the open window leaves the native load held",
        );
        const sampled = () => {
          const cell = renderStatusCell(win.document, citationStatusData(item));
          const list = win.document.getElementById(
            "citation-center-paper-list",
          );
          return {
            column:
              cell.hasAttribute("data-unread-marker") ||
              Boolean(cell.querySelector("[data-unread-marker]")),
            badge: Boolean(tree.querySelector("[data-unread-marker]")),
            center:
              Boolean(list?.querySelector("[data-unread-marker]")) ||
              ["unavailable", "updating"].includes(
                list?.getAttribute("data-unread-availability") ?? "",
              ),
          };
        };
        const pending = sampled();
        assert.isUndefined(
          getMonitoringProjectionHealth()?.error,
          "a pending load spends no reconciliation retry",
        );
        if (previouslyReady) {
          assert.isAbove(
            redraws,
            beforeNotice,
            "the native notice withdraws the mounted views' known answer before the load ends",
          );
          if (passGuard) {
            await bTurn!.unlock();
            await new Promise<void>((resolve) =>
              Services.tm.dispatchToMainThread(resolve),
            );
            assert.deepEqual(requests, ["W9001"]);
            assert.equal(
              getPref("autoCheckLastRun"),
              day(1),
              "a suspended full pass has not ended",
            );
          } else {
            for (const view of ["citations-map", "references-map"] as const) {
              const map = await showMap(win, view, true);
              if (
                !map.querySelector("[data-unread-marker]")?.textContent?.trim()
              )
                paintedMaps.push(view);
            }
            assert.isEmpty(
              paintedMaps,
              "both map directions qualify the incomplete highlights: " +
                paintedMaps.join(", "),
            );
          }
        } else
          assert.isUndefined(
            currentMonitoringObservation(),
            "the pending set has not been reconciled",
          );
        release.resolve();
        if (rejects) {
          assert.strictEqual(
            await completion!.catch((error: unknown) => error),
            loadFailure,
          );
          assert.isFalse(Boolean(group.getDataLoaded("item")));
        } else {
          await completion;
          assert.isTrue(
            group.getDataLoaded("item"),
            "Zotero completed the group load",
          );
        }
        await clock.drain();
        assert.deepEqual(
          pending,
          { column: true, badge: true, center: true },
          "all three surfaces qualify an unknown set",
        );
        if (rejects) {
          assert.deepEqual(
            sampled(),
            pending,
            "guard: a failed load still leaves those fields unavailable",
          );
          assert.isUndefined(currentMonitoringObservation());
          assert.isUndefined(getMonitoringProjectionHealth()?.error);
        } else {
          assert.isAtLeast(
            redraws,
            1,
            "native readiness delivers a redraw without a second Zotero notice",
          );
          await until(
            () => {
              const state = sampled();
              return (
                !state.column &&
                !state.badge &&
                !state.center &&
                Boolean(
                  tree.querySelector('[data-citation-tracker-scope="direct"]'),
                ) &&
                Boolean(
                  win.document.querySelector(
                    `[data-citation-center-paper-key$="${item.key}"]`,
                  ),
                )
              );
            },
            "the mounted views agree with the unchanged rules after loading",
            // A running consumer can queue the next delivery after the
            // first drain has returned. Drive it while waiting for the views.
            () => clock.drain(true),
          );
          assert.notEqual(citationStatusData(item).kind, "hidden");
          assert.include(
            [...currentMonitoringObservation()!.itemsByIdentity.keys()],
            `${group.libraryID}:${member.key}`,
          );
          if (passGuard) {
            await until(
              () => getPref("autoCheckLastRun") !== day(1),
              "readiness resumes and completes the same full pass",
              () => clock.drain(true),
            );
            assert.deepEqual(requests, ["W9001", "W9002"]);
            assert.isFalse(
              bRequestedWhilePending,
              "B was admitted only after the native group returned",
            );
          } else if (previouslyReady) {
            for (const view of ["citations-map", "references-map"] as const) {
              const map = await showMap(win, view);
              await until(
                () =>
                  Boolean(
                    map.querySelector('[data-map-node="W2"].map-monitored'),
                  ) && !map.querySelector("[data-unread-marker]"),
                `${view} recovers in its mounted window`,
                () => clock.drain(true),
              );
            }
          }
        }
      } finally {
        release.resolve();
        await Promise.allSettled([completion]);
        if (passGuard) {
          await bTurn?.dispose();
          await stopAutomaticCitationChecks();
          await Promise.allSettled([activePass]);
          restoreRequests?.();
          setPref("autoCheckLastRun", lastRun);
          setPref("autoCheckLastAttempt", lastAttempt);
          setPref("autoCheckRecoveryState", recovery);
        }
        disposeCitationCenter();
        restoreRelationships?.();
        disposeCollectionTreeCitationBadges();
        stopMonitoringProjection();
        await disposeCollectionMonitoringObserver();
        uninstallLocalStateRuntime(f.runtime);
        reloadMonitoringState();
        invalidateEffectiveMonitoringIndex();
        unsub();
        clock.restore();
        frame.remove();
        setPref("checkMode", checkMode);
        group.waitForDataLoad = load;
        if (item.id) await item.eraseTx();
        if (Zotero.Groups.exists(libID)) await group.eraseTx();
      }
    });
  }

  it("reads newly committed rules without a separate cache reload", function () {
    const f = fixture();
    installLocalStateRuntime(f.runtime);
    try {
      reloadMonitoringState();
      assert.lengthOf(getMonitoredPaperRefs(), 0);
      f.change();
      assert.lengthOf(getMonitoredPaperRefs(), 1);
    } finally {
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
    }
  });

  it("notifies hosted citation-only changes without rebuilding the monitoring index", async function () {
    const f = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    let lookups = 0,
      notices = 0;
    const item = {
      libraryID: 1,
      key: "ABCD2345",
      isRegularItem: () => true,
      getField: () => "10.1000/fixture",
    } as unknown as Zotero.Item;
    const remove = subscribeToCitationUiChanges((change) => {
      if (change.kind === "hosted-state") notices++;
    });
    installLocalStateRuntime(f.runtime);
    try {
      f.change();
      Zotero.Items.getByLibraryAndKey = (() => {
        lookups++;
        return item;
      }) as typeof original;
      startMonitoringProjection();
      const before = lookups;
      f.changeCitations();
      requestMonitoringProjection(false, true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(notices, 1);
      assert.equal(lookups, before);
      requestMonitoringProjection(false, true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(notices, 1);
      assert.equal(lookups, before);
    } finally {
      stopMonitoringProjection();
      remove();
      Zotero.Items.getByLibraryAndKey = original;
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
    }
  });

  it("never treats a missing object as a removed rule", function () {
    const f = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    installLocalStateRuntime(f.runtime);
    try {
      f.change();
      Zotero.Items.getByLibraryAndKey = (() => false) as typeof original;
      const snapshot = refreshEffectiveMonitoringIndex();
      if (snapshot.pending)
        assert.fail("the missing object is in a loaded library");
      assert.equal(snapshot.unresolvedIdentities?.size, 1);
      assert.equal(getMonitoredPaperRefs().length, 1);
    } finally {
      Zotero.Items.getByLibraryAndKey = original;
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
    }
  });

  it("preserves rule changes while a paper is absent and observes its arrival notice", async function () {
    const f = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    const getItem = Zotero.Items.get;
    const clock = controlStateTasks();
    const restoreNotifier = fixtureNotifier();
    const checkMode = getPref("checkMode");
    setPref("checkMode", "manual");
    const item = {
      id: 103,
      libraryID: 1,
      key: "BCDE2345",
      isRegularItem: () => true,
      getField: () => "10.1000/fixture",
    } as unknown as Zotero.Item;
    let available = false;
    let notices = 0;
    Zotero.Items.getByLibraryAndKey = ((_libraryID: number, key: string) =>
      available && key === item.key ? item : false) as typeof original;
    Zotero.Items.get = ((id: number) =>
      available && id === item.id ? item : false) as typeof getItem;
    const remove = subscribeToCitationUiChanges(() => {
      notices++;
    });
    installLocalStateRuntime(f.runtime);
    try {
      f.change();
      startMonitoringProjection();
      initializeCollectionMonitoringObserver();
      await clock.drain(true);
      assert.isUndefined(
        getMonitoringProjectionHealth()?.error,
        "an absent paper is not a reconciliation error",
      );
      assert.isFalse(clock.pending(), "an absent paper schedules no retry");
      assert.isEmpty([...currentMonitoringObservation()!.itemsByIdentity]);

      f.change(item.key);
      requestMonitoringProjection();
      await clock.drain(true);
      assert.deepEqual(
        getMonitoredPaperRefs().map(({ key }) => key),
        [item.key],
      );
      assert.isUndefined(getMonitoringProjectionHealth()?.error);
      assert.isFalse(clock.pending());
      const beforeArrival = notices;

      available = true;
      await Zotero.Notifier.trigger("add", "item", [item.id]);
      await clock.drain();
      assert.strictEqual(
        currentMonitoringObservation()!.itemsByIdentity.get("1:" + item.key),
        item,
      );
      assert.equal(notices - beforeArrival, 1, "the arrival is announced once");
    } finally {
      await disposeCollectionMonitoringObserver();
      stopMonitoringProjection();
      remove();
      Zotero.Items.getByLibraryAndKey = original;
      Zotero.Items.get = getItem;
      restoreNotifier();
      clock.restore();
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
      setPref("checkMode", checkMode);
    }
  });

  it("rebuilds after runtime replacement even when rule strings are identical", function () {
    const first = fixture(),
      second = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    let lookups = 0;
    Zotero.Items.getByLibraryAndKey = (() => {
      lookups++;
      return false;
    }) as typeof original;
    first.change();
    second.change();
    installLocalStateRuntime(first.runtime);
    try {
      getEffectiveMonitoredItems();
      const before = lookups;
      uninstallLocalStateRuntime(first.runtime);
      installLocalStateRuntime(second.runtime);
      getEffectiveMonitoredItems();
      assert.equal(lookups, before + 1);
    } finally {
      Zotero.Items.getByLibraryAndKey = original;
      uninstallLocalStateRuntime(first.runtime);
      uninstallLocalStateRuntime(second.runtime);
      reloadMonitoringState();
    }
  });

  it("recovers an index failure on an unchanged commit without replaying the command", async function () {
    const f = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    const checkMode = getPref("checkMode");
    setPref("checkMode", "manual");
    let fail = true,
      notifications = 0;
    const item = {
      libraryID: 1,
      key: "ABCD2345",
      isRegularItem: () => true,
      getField: () => "10.1000/fixture",
    } as unknown as Zotero.Item;
    const unsubscribe = subscribeToCitationUiChanges((change) => {
      if (change.kind === "monitoring") notifications++;
    });
    installLocalStateRuntime(f.runtime);
    try {
      reloadMonitoringState();
      startMonitoringProjection();
      Zotero.Items.getByLibraryAndKey = (() => {
        if (fail) throw new Error("one-shot projection fixture");
        return item;
      }) as typeof original;
      f.change();
      await transactLocalState((current) => current.payload);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.isOk(getMonitoringProjectionHealth()?.error);
      assert.lengthOf(getMonitoredPaperRefs(), 1);
      assert.equal(notifications, 0);
      fail = false;
      retryMonitoringProjection();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.isUndefined(getMonitoringProjectionHealth()?.error);
      assert.equal(currentMonitoringObservation()?.itemsByIdentity.size, 1);
      assert.equal(notifications, 1);
      await transactLocalState((current) => current.payload);
      requestMonitoringProjection();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(notifications, 1);
    } finally {
      stopMonitoringProjection();
      unsubscribe();
      Zotero.Items.getByLibraryAndKey = original;
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
      setPref("checkMode", checkMode);
    }
  });

  it("does not mark an old index current after a failed rebuild", function () {
    const f = fixture();
    const original = Zotero.Items.getByLibraryAndKey;
    let fail = true;
    const item = {
      libraryID: 1,
      key: "ABCD2345",
      isRegularItem: () => true,
    } as Zotero.Item;
    installLocalStateRuntime(f.runtime);
    try {
      reloadMonitoringState();
      refreshEffectiveMonitoringIndex();
      f.change();
      reloadMonitoringState();
      Zotero.Items.getByLibraryAndKey = (() => {
        if (fail) throw new Error("fixture index failure");
        return item;
      }) as typeof original;
      assert.throws(
        () => refreshEffectiveMonitoringIndex(),
        "fixture index failure",
      );
      fail = false;
      assert.deepEqual(getEffectiveMonitoredItems(), [item]);
    } finally {
      Zotero.Items.getByLibraryAndKey = original;
      uninstallLocalStateRuntime(f.runtime);
      reloadMonitoringState();
      refreshEffectiveMonitoringIndex();
    }
  });
});
