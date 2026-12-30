import { assert } from "chai";
import { config } from "../../package.json";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import { CenterSidebar } from "../../src/modules/centerSidebar";
import { subscribeToCitationUiChanges } from "../../src/modules/citationUiInvalidation";
import {
  currentMonitoringObservation,
  getMonitoringProjectionHealth,
} from "../../src/modules/monitoringProjection";
import { getMonitoredPaperRefs } from "../../src/modules/monitoringState";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import {
  activeTrackerRuntime,
  trackerMonitoringSnapshot,
  trackerStoreRevision,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import { pluginInstance } from "../pluginInstance";
import { PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import {
  a,
  cleanupRuntime,
  deferred,
  fakeItem,
  fakeLibrary,
  fixture,
  openCenter,
} from "./fixtures";
import {
  controlStateTasks,
  fixtureNotifier,
} from "./runtimeRepeatedWorkFixture";
import { day, supported } from "./records";

describe("F2 production refresh delivery", function () {
  this.timeout(45000);
  for (const scenario of [
    "plain write",
    "monitoring rule",
    "suspension",
    "retry with the same set",
    "retry with a changed set",
    "missing paper",
  ] as const) {
    const changesSet = scenario === "retry with a changed set";
    const retries = changesSet || scenario === "retry with the same set";
    const title = retries
      ? `repaints only for new membership on a ${scenario}`
      : `requests each repaint once for a ${scenario}`;
    it(title, async function () {
      const hooks = await import("../../src/hooks");
      const library = fakeLibrary();
      const clock = controlStateTasks();
      const globals = globalThis as unknown as Record<string, unknown>;
      const savedGlobals = {
        addon: globals.addon,
        ztoolkit: globals.ztoolkit,
        rootURI: globals.rootURI,
      };
      const instance = pluginInstance()!;
      const slot = Zotero as unknown as Record<string, unknown>;
      const installed = slot[config.addonInstance];
      const toolkit = Object.create(
        instance.data.ztoolkit,
      ) as typeof instance.data.ztoolkit;
      toolkit.unregisterAll = () => undefined;
      globals.addon = {
        ...instance,
        api: {},
        data: {
          ...instance.data,
          alive: true,
          initialized: false,
          ztoolkit: toolkit,
        },
      };
      globals.ztoolkit = toolkit;
      globals.rootURI ??= "chrome://zoterocraft/";
      library.prefs.set(config.prefsPrefix + ".checkMode", "manual");
      const [aItem, bItem] = library.items;
      const missing = fakeItem({ ...a, key: "LATE1234", doi: "10.1000/retry" });
      Object.defineProperty(missing, "id", { value: 103 });
      const doiReadError = new Error("fixture DOI field could not be loaded");
      const getMissingField = missing.getField.bind(missing);
      let failDoiRead = false;
      missing.getField = (...args) => {
        if (args[0] === "DOI" && failDoiRead) {
          failDoiRead = false;
          throw doiReadError;
        }
        return Reflect.apply(getMissingField, missing, args);
      };
      const collection = {
        id: 201,
        key: "CCCC3333",
        libraryID: 1,
        name: "Publication fixture",
        getChildItems: () => [aItem],
      } as unknown as Zotero.Collection;
      aItem.getCollections = () => [collection.id];
      const getMainWindow = Zotero.getMainWindow;
      const mainWindow = getMainWindow.call(Zotero);
      const getMainWindows = Zotero.getMainWindows;
      const getCollection = Zotero.Collections.get;
      const getCollectionByKey = Zotero.Collections.getByLibraryAndKey;
      const getByParent = Zotero.Collections.getByParent;
      const getAsync = Zotero.Items.getAsync;
      const getItem = Zotero.Items.get;
      const manager = Zotero.ItemTreeManager;
      const { registerColumn, unregisterColumn, refreshColumns } = manager;
      const menus = Zotero.MenuManager;
      const { registerMenu, unregisterMenu } = menus;
      const panes = Zotero.PreferencePanes;
      const { register, unregister } = panes;
      const load = ZoteroOpenAlexCredentialStore.prototype.load;
      const render = CenterSidebar.prototype.render;
      const paint = CenterSidebar.prototype.paintAvailability;
      const requests = { column: 0, badge: 0, sidebar: 0 };
      let measure = () => false;
      const count = (surface: keyof typeof requests) => {
        if (measure()) requests[surface]++;
      };
      const restoreNotifier = fixtureNotifier((event, type, ids) => {
        if (
          event === "refresh" &&
          type === "item" &&
          (Array.isArray(ids) ? ids : [ids]).includes(aItem.id)
        )
          count("column");
      });
      const notices: string[] = [];
      const unsubscribe = subscribeToCitationUiChanges(({ kind }) => {
        if (kind === "monitoring" && measure()) notices.push(kind);
      });
      const doc = mainWindow.document.implementation.createHTMLDocument();
      const tree = doc.createElement("div");
      tree.id = "collection-tree";
      tree.innerHTML =
        '<div id="collection-tree-row-0"><span class="cell label primary"><span class="icon icon-css icon-collection cell-icon"></span>Collection</span></div>';
      doc.body!.append(tree);
      const ready = deferred();
      let columnRegistered = false;
      let badgeMounted = false;
      const attach = () => {
        if (columnRegistered && badgeMounted) ready.resolve();
      };
      const fixtureWindow = {
        document: doc,
        closed: false,
        // The synthetic native tree never changes its DOM rows. Excluding its
        // observer feedback counts requests from plugin delivery only.
        MutationObserver: class {
          observe() {}
          disconnect() {}
        },
        ZoteroPane: {
          libraryViews: [
            {
              loaded: true,
              getElement: (id: string) => doc.getElementById(id),
              itemsView: {
                // As the host: items, unless the caller asks for their ids.
                getSortedItems: (asIDs?: boolean) => [asIDs ? aItem.id : aItem],
              },
              collectionsView: {
                id: tree.id,
                getRow() {
                  badgeMounted = true;
                  attach();
                  count("badge");
                  return { id: "C" + collection.id };
                },
              },
            },
          ],
        },
      } as unknown as _ZoteroTypes.MainWindow;
      Zotero.getMainWindow = () => mainWindow;
      Zotero.getMainWindows = () => [fixtureWindow];
      Zotero.Collections.get = ((id: number) =>
        id === collection.id ? collection : false) as typeof getCollection;
      Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
        id === collection.libraryID && key === collection.key
          ? collection
          : false) as typeof getCollectionByKey;
      Zotero.Collections.getByParent = (() => []) as typeof getByParent;
      const releaseIndex = deferred();
      let holdIndex = false;
      Zotero.Items.getAll = (async (_id, _top, _deleted, asIDs) => {
        if (holdIndex && asIDs) await releaseIndex.promise;
        return asIDs ? library.items.map(({ id }) => id) : library.items;
      }) as typeof Zotero.Items.getAll;
      Zotero.Items.getAsync = (async (ids: number[]) =>
        library.items.filter(({ id }) => ids.includes(id))) as typeof getAsync;
      Zotero.Items.get = ((id: number) =>
        id === missing.id || (changesSet && id === bItem.id)
          ? library.items.find((item) => item.id === id) || false
          : Reflect.apply(getItem, Zotero.Items, [id])) as typeof getItem;
      manager.registerColumn = () => {
        columnRegistered = true;
        attach();
        return "repeated-work-status-fixture";
      };
      manager.unregisterColumn = () => true;
      manager.refreshColumns = () => {
        count("column");
      };
      let menuID = 0;
      menus.registerMenu = () => "delivery-menu-" + ++menuID;
      menus.unregisterMenu = () => true;
      panes.register = async () => "delivery-preferences";
      panes.unregister = () => true;
      ZoteroOpenAlexCredentialStore.prototype.load = async () => null;
      let rendering = false;
      CenterSidebar.prototype.render = function () {
        count("sidebar");
        rendering = true;
        try {
          render.call(this);
        } finally {
          rendering = false;
        }
      };
      CenterSidebar.prototype.paintAvailability = function () {
        if (!rendering) count("sidebar");
        paint.call(this);
      };
      const entered = deferred();
      const release = deferred();
      let holdReread = false;
      let win: Window | undefined;
      let writing: Promise<unknown> | undefined;
      try {
        const f = await fixture();
        f.environment.onStoreOpened = (store) => {
          const summaries = store.summaries.bind(store);
          store.summaries = async () => {
            if (holdReread) {
              holdReread = false;
              entered.resolve();
              await release.promise;
              if (scenario === "suspension")
                throw new Error("fixture summaries unavailable");
            }
            return summaries();
          };
        };
        await hooks.startRuntime(f.environment);
        const mounted = await Promise.race([
          ready.promise.then(() => true),
          whenUnreadViewSettled(undefined, "column").then(
            () => columnRegistered && badgeMounted,
          ),
        ]);
        assert.isTrue(
          mounted,
          "the production startup attached both native consumers",
        );
        const runtime = activeTrackerRuntime()!;
        await runtime.write({
          papers: [
            { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
          ],
        });
        win = await openCenter(aItem, showCitationCenter);
        const settle = async (immediateOnly = false) => {
          do {
            await clock.drain(immediateOnly);
            await whenUnreadViewSettled(win, "center-sidebar");
            await whenUnreadViewSettled(win, "center-detail");
          } while (clock.pending(immediateOnly));
        };
        await settle();
        const before = trackerStoreRevision();
        const expected = scenario === "suspension" ? "failed" : "value";
        measure = () =>
          trackerStoreRevision() > before &&
          runtime.projection.summaries().kind === expected;
        holdReread = true;
        if (retries) library.items.push(missing);
        writing = (
          scenario === "monitoring rule"
            ? runtime.write({
                papers: [{ path: PAPER_B, monitored: false }],
                collections: [
                  {
                    path: "users/7/collections/" + collection.key,
                    monitored: true,
                  },
                ],
              })
            : retries || scenario === "missing paper"
              ? runtime.write({
                  papers: [
                    { path: "users/7/items/" + missing.key, monitored: true },
                  ],
                })
              : runtime.mark({ paper: PAPER_A, work: "W2", read: true })
        ).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        await Promise.race([
          entered.promise,
          writing.then(() => assert.fail("write skipped the reread gate")),
        ]);
        release.resolve();
        const outcome = await writing;
        const once = { column: 1, badge: 1, sidebar: 1 };
        if (retries) {
          failDoiRead = true;
          await settle(true);
          assert.strictEqual(
            getMonitoringProjectionHealth()?.error,
            doiReadError,
            "first reconciliation fails reading the new item's DOI",
          );
          assert.deepEqual(
            requests,
            once,
            "publication requests one repaint before reconciliation recovers",
          );
          const published = trackerMonitoringSnapshot();
          assert.isFalse(
            Boolean(published.pending),
            "the publication's set is ready",
          );
          const publishedItems = "items" in published ? published.items : [];
          assert.include(
            publishedItems,
            missing,
            "publication already includes the new rule's paper",
          );
          const noticesAfterFailure = notices.length;
          if (changesSet) {
            assert.include(
              publishedItems,
              bItem,
              "the second paper was monitored before trashing",
            );
            // The notice can also start a library-index build. Defer its
            // completion so only the membership change and retry are counted.
            holdIndex = true;
            bItem.deleted = true;
            await Zotero.Notifier.trigger("trash", "item", [bItem.id]);
            await clock.drain(true);
            assert.strictEqual(
              getMonitoringProjectionHealth()?.error,
              doiReadError,
              "the membership change is delivered before the retry",
            );
          }
          const beforeRetry = { ...requests };
          const noticesBeforeRetry = notices.length;
          if (changesSet) await clock.drain();
          else await settle();
          assert.isUndefined(
            getMonitoringProjectionHealth()?.error,
            "the retry succeeds",
          );
          assert.sameMembers(
            [
              ...(currentMonitoringObservation()?.itemsByIdentity.values() ??
                []),
            ],
            changesSet
              ? publishedItems.filter((item) => item !== bItem)
              : publishedItems,
            "the retry observes exactly the current monitored set",
          );
          const extra = changesSet ? 1 : 0;
          assert.equal(
            noticesBeforeRetry - noticesAfterFailure,
            extra,
            "the gateway announces a membership change once before the retry",
          );
          assert.deepEqual(
            beforeRetry,
            { column: 1 + extra, badge: 1 + extra, sidebar: 1 + extra },
            "each surface gets one additional request for the membership change alone",
          );
          assert.deepEqual(
            { notices: notices.length, ...requests },
            { notices: noticesBeforeRetry, ...beforeRetry },
            "the retry adds no monitoring notice or repaint requests",
          );
        } else if (scenario === "missing paper") {
          assert.property(outcome, "value");
          await settle(true);
          assert.isUndefined(
            getMonitoringProjectionHealth()?.error,
            "absence is ordinary",
          );
          assert.isFalse(
            getMonitoringProjectionHealth()?.pending,
            "absence schedules no retry",
          );
          assert.isFalse(clock.pending(), "there is no delayed retry");
          assert.include(
            getMonitoredPaperRefs().map(({ key }) => key),
            missing.key,
          );
          assert.isFalse(
            currentMonitoringObservation()!.itemsByIdentity.has(
              "1:" + missing.key,
            ),
          );
          library.items.push(missing);
          await Zotero.Notifier.trigger("add", "item", [missing.id]);
          await settle();
          assert.strictEqual(
            currentMonitoringObservation()!.itemsByIdentity.get(
              "1:" + missing.key,
            ),
            missing,
            "the notice observes the newly present paper",
          );
        } else {
          await settle();
          if (scenario === "suspension") assert.property(outcome, "error");
          else assert.property(outcome, "value");
          assert.equal(runtime.projection.summaries().kind, expected);
          const badge = tree.querySelector(
            "[data-zotero-craft-collection-badge]",
          );
          assert.exists(
            badge,
            "the request reached the fixture collection badge",
          );
          if (scenario === "suspension")
            assert.equal(
              badge?.getAttribute("data-zotero-craft-state"),
              "unavailable",
            );
          if (scenario === "monitoring rule")
            assert.equal(
              badge?.getAttribute("data-zotero-craft-scope"),
              "whole",
            );
          assert.deepEqual(
            requests,
            once,
            "submission and settlement are excluded, all published-state requests are counted",
          );
          assert.equal(notices.length, scenario === "plain write" ? 0 : 1);
        }
      } finally {
        measure = () => false;
        release.resolve();
        releaseIndex.resolve();
        await writing;
        win?.close();
        unsubscribe();
        try {
          disposeCitationCenter();
          await hooks.default.onShutdown();
          await cleanupRuntime();
        } finally {
          slot[config.addonInstance] = installed;
          Object.assign(globals, savedGlobals);
          Zotero.getMainWindow = getMainWindow;
          Zotero.getMainWindows = getMainWindows;
          Zotero.Collections.get = getCollection;
          Zotero.Collections.getByLibraryAndKey = getCollectionByKey;
          Zotero.Collections.getByParent = getByParent;
          Zotero.Items.getAsync = getAsync;
          Zotero.Items.get = getItem;
          manager.registerColumn = registerColumn;
          manager.unregisterColumn = unregisterColumn;
          manager.refreshColumns = refreshColumns;
          menus.registerMenu = registerMenu;
          menus.unregisterMenu = unregisterMenu;
          panes.register = register;
          panes.unregister = unregister;
          ZoteroOpenAlexCredentialStore.prototype.load = load;
          CenterSidebar.prototype.render = render;
          CenterSidebar.prototype.paintAvailability = paint;
          clock.restore();
          restoreNotifier();
          library.restore();
        }
      }
    });
  }
});
