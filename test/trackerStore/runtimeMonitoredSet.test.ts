import { settledValue } from "./fixtures";
import { showItemInZotero } from "../../src/modules/zoteroItemNavigator";
import {
  anotherWindow,
  paneOf,
  tabsOf,
  type LibraryTab,
  type LibraryPane,
  type LibraryTabs,
} from "../libraryTabs";
import { refreshMonitoringIndicators } from "../../src/modules/monitoringRefresh";
import { windowAddress } from "../../src/modules/windowAddress";
import { chooseView } from "../centerToolbar";
import {
  registerLibraryViewUi,
  unregisterLibraryViewUi,
  unregisterMainWindowUi,
  startMainWindowUi,
  stopMainWindowUi,
} from "../../src/modules/mainWindowUi";
import { unregisterTrackingColumn } from "../../src/modules/trackingColumn";
import { assert } from "chai";
import { config } from "../../package.json";
// Enter the Center/Map import cycle through the application entry.
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  runAutomaticCitationCheck,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import {
  OpenAlexRequestError,
  openAlexErrorMessage,
} from "../../src/modules/openalex";
import {
  currentAutomaticCheckPause,
  storeAutomaticCheckPause,
} from "../../src/modules/automaticCheckPause";
import {
  automaticCheckTargetId,
  emptyAutomaticCheckRecoveryState,
  parseAutomaticCheckRecoveryState,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
} from "../../src/modules/citationState";
import {
  clearCitationCheckDiagnostic,
  recordCitationCheckAttempt,
  recordCitationCheckCompletion,
  recordCitationCheckError,
} from "../../src/modules/citationCheckDiagnostics";
import { subscribeToCitationUiChanges } from "../../src/modules/citationUiInvalidation";
import {
  disposeCollectionMonitoringObserver,
  initializeCollectionMonitoringObserver,
} from "../../src/modules/collectionMonitoringObserver";
import {
  disposeCollectionTreeCitationBadges,
  initializeCollectionTreeCitationBadges,
} from "../../src/modules/collectionTreeCitationBadges";
import {
  getEffectiveMonitoredItems,
  getEffectiveMonitoringSnapshot,
} from "../../src/modules/effectiveMonitoring";
import {
  currentMonitoringObservation,
  getMonitoringProjectionHealth,
  monitoringReconciled,
  startMonitoringProjection,
  stopMonitoringProjection,
  subscribeMonitoringProjectionStatus,
} from "../../src/modules/monitoringProjection";
import { registerPrefsScripts } from "../../src/modules/preferenceScript";
import { createTrackerReadAPI } from "../../src/modules/trackerReadAPI";
import {
  TrackerReadError,
  type TrackerReadMonitoring,
  type TrackerReadRow,
} from "../../src/modules/trackerReadFacade";
import { StoreTrackerReadSource } from "../../src/modules/trackerReadStore";
import type {
  ObjectPath,
  PaperSummary,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import {
  rebuildTrackerLibraryIndex,
  subscribeTrackerAvailability,
  trackerLibraryIndex,
  trackerMonitoringPeek,
  trackerMonitoringRevision,
  trackerMonitoringSnapshot,
  trackerProjectionAvailability,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import {
  citationStatusData,
  renderStatusCell,
} from "../../src/modules/trackingColumn";
import { createZoteroAbortController } from "../../src/modules/zoteroRuntime";
import { getString } from "../../src/utils/locale";
import { OpenAlexRelationshipReader } from "../../src/modules/openAlexRelationships";
import { RelationshipService } from "../../src/modules/relationshipService";
import { JOURNAL } from "../trackerStoreFixtures";
import { pluginInstance } from "../pluginInstance";
import { oldestCheckFirst, randomOrder } from "./checkOrder";
import {
  cleanupRuntime,
  citingWork,
  deferred,
  emptyFixture,
  fakeCitingService,
  holdCoordinatorTurn,
  pause,
  reminderBadges,
  running,
  until,
} from "./fixtures";
import { openNativeMenu, type NativeMenu } from "../nativeMenu";
import {
  observeCommandAlerts,
  registerFixtureItemMenu,
  whenLatestMenuSettled,
} from "./menuFixture";
import { day, supported } from "./records";

const turn = () =>
  new Promise<void>((resolve) => Services.tm.dispatchToMainThread(resolve));
const epoch = "000000000000000000000000000000f1";
const identity = (item: { libraryID: number; key: string }) =>
  `${item.libraryID}:${item.key}`;
/** Zotero sends requests of its own at any moment, such as the one for the list of
 * retracted works. They are not counted. */
const fromPlugin = (url: string) => url.startsWith("https://api.openalex.org/");
const preferences = [
  "checkMode",
  "autoCheckRecoveryState",
  "autoCheckLastAttempt",
  "autoCheckLastRun",
  "autoCheckIntervalHours",
  "autoCheckPause",
].map((key) => config.prefsPrefix + "." + key);
type Group = InstanceType<typeof Zotero.Group>;
type Scope = { path: ObjectPath; libraryPath: string; key: string };
type Paper = Scope & { doi: string };

function gate() {
  const entered = deferred();
  const release = deferred();
  return {
    entered: entered.promise,
    async hold() {
      entered.resolve();
      await release.promise;
    },
    release: release.resolve,
  };
}

function knownLibrary(path: string) {
  return Zotero.Libraries.getAll().find(
    (lib) => Zotero.URI.getLibraryPath(lib.libraryID) === path,
  );
}

function ancestors(item: Zotero.Item) {
  const ids = new Set<number>();
  for (const leaf of item.getCollections()) {
    let id: number | false = leaf;
    while (id && !ids.has(id)) {
      ids.add(id);
      const parent: Zotero.Collection | false = Zotero.Collections.get(id);
      id = parent ? parent.parentID : false;
    }
  }
  return ids;
}

// This oracle uses committed SQL results and Zotero's live objects. It never
// consults the projection, monitoring resolver, or any plugin index.
async function recompute(
  store: TrackerStore,
  readSummaries: () => Promise<readonly PaperSummary[]>,
  papers: readonly Paper[],
  scopes: readonly Scope[],
) {
  const summaries = new Map(
    (await readSummaries()).map((row) => [row.path, row]),
  );
  const rules = new Set(
    (await store.collections())
      .filter((row) => row.monitored)
      .map((row) => row.path),
  );
  const collections = scopes.flatMap((scope) => {
    const lib = knownLibrary(scope.libraryPath);
    const collection =
      lib && Zotero.Collections.getByLibraryAndKey(lib.libraryID, scope.key);
    return collection
      ? [{ scope, collection, direct: rules.has(scope.path) }]
      : [];
  });
  const named = [
    ...papers.filter((p) => summaries.get(p.path)?.monitored),
    ...scopes.filter((s) => rules.has(s.path)),
  ];
  const waiting = named.some(({ libraryPath }) => {
    const lib = knownLibrary(libraryPath);
    return Boolean(lib && !lib.getDataLoaded("item"));
  });
  const rows = papers.flatMap((paper) => {
    const lib = knownLibrary(paper.libraryPath);
    if (!lib?.getDataLoaded("item")) return [];
    const item = Zotero.Items.getByLibraryAndKey(lib.libraryID, paper.key);
    if (
      !item ||
      item.deleted ||
      !item.isRegularItem() ||
      !item.isTopLevelItem()
    )
      return [];
    const memberOf = ancestors(item);
    const summary = summaries.get(paper.path);
    // Citations found for another DOI are kept, and no view announces them.
    const confirmed =
      summary?.coverage?.identifier === String(item.getField("DOI"));
    const direct = summary?.monitored === true;
    const inherited = collections.some(
      ({ scope, collection }) =>
        rules.has(scope.path) && memberOf.has(collection.id),
    );
    const source: TrackerReadMonitoring = direct
      ? inherited
        ? "both"
        : "direct"
      : inherited
        ? "collection"
        : "none";
    return [
      {
        paper,
        item,
        memberOf,
        summary,
        source,
        unread: summary?.unreadCount ?? 0,
        announced: confirmed ? (summary?.unreadCount ?? 0) : 0,
      },
    ];
  });
  return { waiting, rows, collections };
}

type Truth = Awaited<ReturnType<typeof recompute>>;

/** The marks of these rows of the collections tree, by their ids in Zotero. */
async function badgeRows(
  ids: readonly string[],
  beside?: (tree: Element) => void,
  arrival?: "late" | "closed" | "draw" | "no column" | "no icons",
  mounted?: (tree: Element) => void | Promise<void>,
) {
  const host = Zotero.getMainWindow();
  const frame = host.document.createXULElement("iframe") as XULElement & {
    contentWindow: Window | null;
  };
  frame.setAttribute("nodefaultsrc", "true");
  frame.style.cssText = "width:300px;height:100px;position:fixed;left:-350px";
  host.document.documentElement!.append(frame);
  frame.getBoundingClientRect();
  const doc = frame.contentWindow?.document;
  if (!doc?.body || doc.documentURI !== "about:blank") {
    frame.remove();
    throw new Error("The badge fixture requires a live about:blank document");
  }
  const tree = doc.createElement("div");
  tree.id = "collection-tree";
  doc.body.append(tree);
  const rows = ids.map((id, index) => {
    const row = doc.createElement("div");
    row.id = "collection-tree-row-" + index;
    const label = doc.createElement("span");
    label.className = "cell label primary";
    label.textContent = id;
    const icon = doc.createElement("span");
    const kind =
      id[0] !== "L"
        ? "collection"
        : isUserLibrary(Number(id.slice(1)))
          ? "library"
          : "library-group";
    icon.className = `icon icon-css icon-${kind} cell-icon`;
    label.prepend(icon);
    row.append(label);
    tree.append(row);
    return row;
  });
  const manager = Zotero.ItemTreeManager;
  const { registerColumn, unregisterColumn } = manager;
  const { getMainWindows, logError } = Zotero;
  const errors: string[] = [];
  const pane = {
    itemsView: { waitForLoad: async () => {} },
    collectionsView: {
      id: tree.id,
      getRow: (index: number) => ({ id: ids[index] }),
      waitForLoad: async () => {},
    },
  };
  // A single artificial view lets the failure cases throw during row lookup,
  // column registration or observer creation. The multi-tab test uses real trees.
  const view = Object.assign(doc.createElement("section"), {
    ...pane,
    loaded: true,
    tabID: "test",
    getElement: (id: string) => doc.getElementById(id),
  });
  tree.before(view);
  view.append(tree);
  const win = {
    document: doc,
    MutationObserver: host.MutationObserver,
    closed: false,
    ZoteroPane: { ...pane, libraryViews: [view], libraryView: view },
  } as unknown as Window;

  const attach = () =>
    registerLibraryViewUi(
      view as unknown as LibraryTab,
      win as _ZoteroTypes.MainWindow,
    );
  try {
    beside?.(tree);
    if (arrival) {
      if (arrival === "draw") {
        // Force a single native row lookup failure, then a normal tree redraw.
        const getRow = pane.collectionsView.getRow;
        pane.collectionsView.getRow = () => {
          pane.collectionsView.getRow = getRow;
          setTimeout(() => tree.append(doc.createElement("div")), 0);
          throw new Error("one collection redraw fixture");
        };
      } else Object.assign(win, { ZoteroPane: { libraryViews: [] } });
      // Only the fixture is opening. Leave the running plugin's native column alone.
      Zotero.getMainWindows = () => [win as _ZoteroTypes.MainWindow];
      manager.registerColumn = () => {
        if (arrival === "no column") throw new Error("no column");
        return "late-column-fixture";
      };
      if (arrival === "no icons")
        Object.assign(win, {
          MutationObserver: function () {
            throw new Error("no icons");
          },
        });
      manager.unregisterColumn = () => true;
      Zotero.logError = (error) => {
        errors.push(String(error));
      };
      startMainWindowUi();
      Zotero.getMainWindows = getMainWindows;

      const style = () =>
        doc.getElementById("zotero-craft-status-column-style");
      assert.exists(style(), "the stylesheet belongs to the window");
      if (arrival === "closed") {
        unregisterMainWindowUi(win as _ZoteroTypes.MainWindow);
        Object.assign(win, { closed: true });
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.isNull(style());
        assert.isEmpty(errors);
        assert.isNull(doc.getElementById("zotero-craft-collection-tree-style"));
      } else {
        if (arrival !== "draw") {
          Object.assign(win, {
            ZoteroPane: { ...pane, libraryViews: [view], libraryView: view },
          });
          attach();
        }
        await until(
          () =>
            Boolean(
              style() &&
              (arrival === "no icons"
                ? errors.length
                : tree.querySelector("[data-zotero-craft-collection-badge]")),
            ),
          arrival,
        );
        assert.deepEqual(
          errors,
          arrival === "draw"
            ? ["Error: one collection redraw fixture"]
            : arrival.startsWith("no ")
              ? [`Error: ${arrival}`]
              : [],
        );
      }
    } else attach();
    // Whatever answers the marks has answered them.
    if (beside) await new Promise((resolve) => setTimeout(resolve, 50));
    await mounted?.(tree);
    return rows.map((row) => ({
      marked: Boolean(row.querySelector("[data-unread-marker]")),
      name:
        row
          .querySelector("[data-zotero-craft-collection-badge]")
          ?.getAttribute("aria-label") ?? null,
    }));
  } finally {
    if (arrival) {
      Zotero.getMainWindows = getMainWindows;
      Zotero.logError = logError;
      stopMainWindowUi();
      unregisterTrackingColumn();
      manager.registerColumn = registerColumn;
      manager.unregisterColumn = unregisterColumn;
    } else
      unregisterLibraryViewUi(
        view as unknown as LibraryTab,
        win as _ZoteroTypes.MainWindow,
      );
    frame.remove();
  }
}

const collectionRow = ({ id }: Zotero.Collection) => "C" + id;
const libraryRow = (libraryID: number) => "L" + libraryID;

const isUserLibrary = (libraryID: number) =>
  libraryID === Zotero.Libraries.userLibraryID;

/** What a row says of so many papers; null when it has no mark. */
function badgeName(direct: boolean, papers: number, unread: number) {
  if (!direct && !papers) return null;
  return getString(
    direct
      ? unread
        ? "collection-tree-monitored-unread"
        : "collection-tree-monitored-current"
      : unread
        ? "collection-tree-citation-badge"
        : "collection-tree-citation-current",
    { args: { papers, unread } },
  );
}

const checkingName = (papers: number) =>
  getString("collection-tree-checking", { args: { papers } });

describe("F1 native monitored-set property", function () {
  this.timeout(30000);
  const groups: number[] = [];
  const papers: Paper[] = [];
  const scopes: Scope[] = [];
  const observedIDs = new Set<string>();
  const releases: (() => void)[] = [];
  let store: TrackerStore;
  let readSummaries: () => Promise<readonly PaperSummary[]>;
  let f: Awaited<ReturnType<typeof emptyFixture>>;
  let runtime: Awaited<ReturnType<typeof running>>;
  let api: ReturnType<typeof createTrackerReadAPI>;
  let center: Window | undefined;
  let mapDoi: string | undefined;
  let anchor: Zotero.Item | undefined;
  let summariesGate: ReturnType<typeof gate> | undefined;
  let stopNotices: (() => void) | undefined;
  let notices = 0;
  let scans = 0;
  let scanGate:
    { libraryID: number; gate: ReturnType<typeof gate> } | undefined;
  let nativeGetAll: typeof Zotero.Items.getAll;
  let previousGlobals: unknown[];
  const globals = globalThis as unknown as Record<string, unknown>;
  let restorePrefs: (() => void)[];
  let restoreSelection: (() => Promise<unknown>) | undefined;

  beforeEach(async function () {
    oldestCheckFirst();
    groups.length =
      papers.length =
      scopes.length =
      releases.length =
      notices =
      scans =
        0;
    observedIDs.clear();
    nativeGetAll = Zotero.Items.getAll;
    previousGlobals = [globals.addon, globals.ztoolkit];
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
    restorePrefs = preferences.map((key) => {
      const old = Services.prefs.prefHasUserValue(key)
        ? Zotero.Prefs.get(key, true)
        : undefined;
      return () => {
        if (old === undefined) Zotero.Prefs.clear(key, true);
        else Zotero.Prefs.set(key, old, true);
      };
    });
    Zotero.Prefs.set(preferences[0], "manual", true);
    for (const pref of preferences.slice(4, 7))
      Zotero.Prefs.set(pref, "", true);
    Zotero.Items.getAll = (async (...args: Parameters<typeof nativeGetAll>) => {
      if (args[0] === Zotero.Libraries.userLibraryID && args[3]) scans++;
      const ids = await nativeGetAll.apply(Zotero.Items, args);
      if (scanGate && args[0] === scanGate.libraryID && args[3]) {
        const { gate } = scanGate;
        scanGate = undefined;
        await gate.hold();
      }
      return ids;
    }) as typeof nativeGetAll;
    f = await emptyFixture();
    f.environment.onStoreOpened = (opened) => {
      store = opened;
      const read = opened.summaries.bind(opened);
      readSummaries = read;
      opened.summaries = async () => {
        const value = await read();
        if (summariesGate) {
          const held = summariesGate;
          summariesGate = undefined;
          await held.hold();
        }
        return value;
      };
    };
  });

  afterEach(async function () {
    randomOrder();
    for (const release of releases) release();
    summariesGate = scanGate = undefined;
    stopNotices?.();
    stopNotices = undefined;
    api?.dispose();
    disposeCitationCenter();
    center = undefined;
    mapDoi = undefined;
    disposeCollectionTreeCitationBadges();
    stopMonitoringProjection();
    Zotero.Items.getAll = nativeGetAll;
    const cleanup: PromiseSettledResult<unknown>[] = [];
    try {
      cleanup.push(
        ...(await Promise.allSettled([
          (async () => {
            await disposeCollectionMonitoringObserver();
            await cleanupRuntime();
          })(),
        ])),
      );
      cleanup.push(...(await Promise.allSettled([restoreSelection?.()])));
      cleanup.push(
        ...(await Promise.allSettled([
          ...groups.map(async (id) => {
            if (Zotero.Groups.exists(id))
              await Zotero.Groups.get(id)!.eraseTx();
          }),
          anchor?.eraseTx(),
        ])),
      );
    } finally {
      anchor = undefined;
      restoreSelection = undefined;
      for (const restore of restorePrefs) restore();
      [globals.addon, globals.ztoolkit] = previousGlobals;
    }
    for (const result of cleanup)
      if (result.status === "rejected") throw result.reason;
  });

  async function newGroup(groupID?: number, skipNotifier = false) {
    if (groupID === undefined) {
      groupID = 2100000000;
      while (groups.includes(groupID) || Zotero.Groups.exists(groupID))
        groupID--;
      groups.push(groupID);
    }
    const group = new Zotero.Group({
      groupID,
      name: "Tracker monitored-set fixture " + (groups.indexOf(groupID) + 1),
      description: "",
      version: 1,
    });
    group.editable = true;
    group.filesEditable = true;
    await group.saveTx({ skipNotifier });
    return group;
  }

  async function newPaper(libraryID: number, key: string, doi: string) {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = libraryID;
    item.key = key;
    // Sync uses this order when creating a Zotero item with a supplied key.
    await item.loadPrimaryData(false);
    item.setField("title", "Tracker fixture " + key);
    item.setField("DOI", doi);
    const libraryPath = Zotero.URI.getLibraryPath(libraryID);
    const path = `${libraryPath}/items/${key}`;
    if (!papers.some((paper) => paper.path === path))
      papers.push({ path, libraryPath, key, doi });
    observedIDs.add(automaticCheckTargetId(libraryID, key));
    return { item, path };
  }

  async function newScope(libraryID: number, key: string) {
    const collection = new Zotero.Collection();
    (collection as { libraryID: number }).libraryID = libraryID;
    (collection as { key: string }).key = key;
    await collection.loadPrimaryData(false);
    collection.name = "Tracker fixture " + key;
    const libraryPath = Zotero.URI.getLibraryPath(libraryID);
    const path = `${libraryPath}/collections/${key}`;
    if (!scopes.some((scope) => scope.path === path))
      scopes.push({ path, libraryPath, key });
    return { collection, path };
  }

  async function seed(
    path: ObjectPath,
    unread: number | string[],
    seed = "W9001",
    recent = false,
  ) {
    const check = (at: string, ids: string[]) =>
      runtime.recordCheck({
        paper: path,
        seed,
        at,
        complete: true,
        totalCount: ids.length,
        works: ids.map((id) => ({
          id,
          facts: { ...JOURNAL, doi: "10.1000/" + id.toLowerCase() },
        })),
      });
    const paper = papers.find((paper) => paper.path === path)!;
    await runtime.write({
      papers: [{ path, coverage: supported(paper.doi, seed, day(2)) }],
    });
    await check(recent ? new Date(Date.now() - 60000).toISOString() : day(1), [
      "W1",
    ]);
    const citations = Array.isArray(unread)
      ? unread
      : Array.from({ length: unread }, (_, i) => "W" + (i + 2));
    if (citations.length) await check(day(2), ["W1", ...citations]);
  }

  function subscribe() {
    startMonitoringProjection();
    initializeCollectionMonitoringObserver();
    initializeCollectionTreeCitationBadges();
    api = createTrackerReadAPI(
      new StoreTrackerReadSource(epoch, trackerMonitoringPeek),
      epoch,
    );
    stopNotices = subscribeToCitationUiChanges((change) => {
      if (change.kind === "monitoring") notices++;
    });
  }

  async function newAnchor() {
    anchor = new Zotero.Item("journalArticle");
    anchor.setField("title", "Stable Citation Center selection");
    const doi = "10.1000/monitored-set-anchor";
    anchor.setField("DOI", doi);
    await anchor.saveTx();
    const libraryPath = Zotero.URI.getLibraryPath(anchor.libraryID);
    const path = `${libraryPath}/items/${anchor.key}`;
    papers.push({ path, libraryPath, key: anchor.key, doi });
    observedIDs.add(automaticCheckTargetId(anchor.libraryID, anchor.key));
    await runtime.write({ papers: [{ path, monitored: true }] });
    await seed(path, 1);
  }

  async function openNativeCenter(
    citingDoi: string,
    options?: Parameters<typeof showCitationCenter>[0],
    onRelationshipRead?: () => void,
  ) {
    mapDoi = citingDoi;
    const instance = pluginInstance()!;
    // Use a local OpenAlex response as input to the real Map and Center.
    const relationships = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        onRelationshipRead?.();
        const work = (id: string) => ({
          id,
          title: id,
          doi:
            "https://doi.org/" +
            (id === "W9001" ? String(anchor!.getField("DOI")) : citingDoi),
          referenced_works: id === "W2" ? ["W9001"] : options ? ["W2"] : [],
          cited_by_count: id === "W9001" ? 1 : 0,
        });
        if (query.kind === "work")
          return work(
            query.target.kind === "id" ? query.target.value : "W9001",
          );
        if (query.kind === "citing")
          return {
            results: [work("W2")],
            meta: { count: 1, next_cursor: null },
          };
        return { results: query.ids.map(work) };
      }),
    );
    globals.addon = { ...instance, data: { ...instance.data, relationships } };
    const loaded = deferred();
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const candidate = subject as Window;
        const ready = () => {
          if (
            candidate.document.documentURI === windowAddress("citationCenter")
          ) {
            center = candidate;
            loaded.resolve();
          }
        };
        candidate.addEventListener("load", ready, { once: true });
        ready();
      },
    };
    Services.ww.registerNotification(observer);
    try {
      await showCitationCenter({
        focusedItem: anchor,
        sidebarFilter: "monitored",
        view: "citations-map",
        ...options,
      });
      await loaded.promise;
    } finally {
      Services.ww.unregisterNotification(observer);
    }
  }

  function heldScan(libraryID: number) {
    const held = gate();
    releases.push(held.release);
    scanGate = { libraryID, gate: held };
    return held;
  }

  async function unloadGroup(group: Group, ...items: Zotero.Item[]) {
    const id = group.libraryID;
    const original = group.waitForDataLoad;
    const cached = group as Group & {
      _dataLoaded: { item?: boolean };
      _dataLoadedDeferreds: { item?: unknown };
    };
    const unload = Zotero.Items.unload as unknown as (...ids: number[]) => void;
    unload.call(Zotero.Items, ...items.map((item) => item.id));
    await Zotero.Items.init();
    delete cached._dataLoaded.item;
    delete cached._dataLoadedDeferreds.item;
    assert.isFalse(Boolean(group.getDataLoaded("item")));
    for (const { key } of items) {
      const result = (() => {
        try {
          return Zotero.Items.getByLibraryAndKey(id, key);
        } catch (error) {
          return error;
        }
      })();
      assert.propertyVal(result as object, "name", "UnloadedDataException");
    }
    const load = gate();
    releases.push(load.release);
    let completed: Promise<void> | undefined;
    group.waitForDataLoad = async function (type) {
      if (type !== "item") return original.call(this, type);
      completed ??= (async () => {
        await load.hold();
        // The erased library has no data to load. Its old callers still wake.
        if (Zotero.Libraries.exists(id)) await original.call(this, type);
      })();
      return completed;
    };
    return {
      load,
      nativeOpen: () => group.waitForDataLoad("item"),
      completion: () => completed,
    };
  }

  async function readRows() {
    try {
      const result = await api.read(
        { kind: "records", limit: 50, offset: 0 },
        api.stamp(),
        createZoteroAbortController().signal,
        1000000,
        () => {},
      );
      const page = result.result as {
        rows: TrackerReadRow[];
        hasMore: boolean;
      };
      assert.isFalse(page.hasMore, "all fixture records fit on one API page");
      return { current: result.monitoring === "current", rows: page.rows };
    } catch (error) {
      if (
        error instanceof TrackerReadError &&
        ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"].includes(error.code)
      )
        return { current: false, rows: [] };
      throw error;
    }
  }

  async function assertViews(stage: string, current = false) {
    const truth = await recompute(store, readSummaries, papers, scopes);
    const expected = truth.rows.filter((row) => row.source !== "none");
    const availability = trackerProjectionAvailability();
    // While the store writes, the column and the badges keep their last values
    // without a mark; the generation matrix compares those values exactly.
    const retained = availability === "updating";
    const monitoring = trackerMonitoringPeek();
    const label = (view: string) => stage + " / " + view;
    if (current)
      assert.isTrue(
        !truth.waiting &&
          availability === "current" &&
          monitoring.complete !== false,
        label("ready"),
      );
    if (truth.waiting) {
      assert.notExists(
        getMonitoringProjectionHealth()?.error,
        label("native loading does not spend reconciliation retries"),
      );
      assert.isFalse(
        monitoring.complete !== false,
        label("unloaded group withdraws effective monitoring"),
      );
    }
    if (availability === "current" && monitoring.complete !== false)
      assert.sameMembers(
        getEffectiveMonitoredItems().map(identity),
        expected.map(({ item }) => identity(item)),
        label("monitored papers"),
      );

    const read = await readRows();
    if (current) assert.isTrue(read.current, label("read API current"));
    if (truth.waiting)
      assert.isFalse(read.current, label("read API withdraws monitoring"));
    if (read.current) {
      for (const row of read.rows) {
        const expectedRow = truth.rows.find(
          ({ item }) => identity(item) === identity(row.item),
        );
        if (!expectedRow) {
          assert.equal(
            row.monitoring,
            "none",
            label("missing paper is not monitored"),
          );
          continue;
        }
        assert.equal(
          row.monitoring,
          expectedRow.source,
          label("read API source"),
        );
        if (expectedRow.summary?.startedAt) {
          assert.equal(row.history.state, "ready", label("read API history"));
          if (row.history.state === "ready")
            assert.equal(
              row.history.unreadCitations,
              expectedRow.unread,
              label("read API count"),
            );
        }
      }
      for (const { item, summary, source } of truth.rows)
        if (summary || source !== "none")
          assert.include(
            read.rows.map(({ item }) => identity(item)),
            identity(item),
            label("read API native identity"),
          );
    }

    for (const row of truth.rows) {
      const cell = citationStatusData(row.item);
      const paint = renderStatusCell(Zotero.getMainWindow().document, cell);
      const qualified = Boolean(
        cell.kind === "store-unavailable" ||
        paint.matches("[data-unread-marker]") ||
        paint.querySelector("[data-unread-marker]"),
      );
      if (current) assert.isFalse(qualified, label("current column"));
      if (truth.waiting)
        assert.isTrue(qualified, label("column qualifies an unloaded set"));
      if (!qualified && !retained) {
        if (row.source === "none" || !row.announced)
          assert.notEqual(
            cell.kind,
            "unread",
            label("column without a reminder"),
          );
        else
          assert.equal(
            paint.textContent?.trim(),
            String(row.announced),
            label("column count"),
          );
      }
    }

    const libraryIDs = [
      ...new Set(
        papers.flatMap(
          ({ libraryPath }) => knownLibrary(libraryPath)?.libraryID ?? [],
        ),
      ),
    ];
    const badges = await badgeRows([
      ...truth.collections.map(({ collection }) => collectionRow(collection)),
      ...libraryIDs.map(libraryRow),
    ]);
    for (const badge of badges.slice(truth.collections.length)) {
      assert.deepEqual(
        badge,
        { marked: false, name: null },
        label("a library has no mark"),
      );
    }
    for (const [index, { collection, direct }] of truth.collections.entries()) {
      if (current)
        assert.isFalse(badges[index].marked, label("current collection badge"));
      const library = Zotero.Libraries.get(collection.libraryID);
      if (truth.waiting && library && !library.getDataLoaded("item"))
        assert.isTrue(
          badges[index].marked,
          label("collection in unloaded group"),
        );
      if (!badges[index].marked && !retained) {
        const members = expected.filter((row) =>
          row.memberOf.has(collection.id),
        );
        const unread = members.reduce((sum, row) => sum + row.announced, 0);
        assert.equal(
          badges[index].name,
          badgeName(direct, members.length, unread),
          label("collection badge count"),
        );
      }
    }

    const index = trackerLibraryIndex();
    if (current)
      assert.equal(
        index.kind,
        "value",
        label("current Map/Center library membership"),
      );
    if (truth.waiting)
      assert.notEqual(index.kind, "value", label("no partial library index"));
    if (index.kind === "value") {
      for (const paper of papers) {
        const row = truth.rows.find((row) => row.paper === paper);
        const doi = row?.item.getField("DOI") || paper.doi;
        const entries = [...new Set([paper.doi, doi])].flatMap((key) =>
          (index.value.dois.get(key) ?? []).map(({ itemID }) => [itemID, key]),
        );
        assert.deepEqual(
          entries,
          row ? [[row.item.id, doi]] : [],
          label("Map/Center DOI membership for " + paper.key),
        );
      }
      for (const { collection } of truth.collections)
        assert.sameMembers(
          [...(index.value.collections.get(collection.id) ?? [])],
          truth.rows
            .filter(({ memberOf }) => memberOf.has(collection.id))
            .map(({ paper }) => paper.path),
          label("indexed collection membership"),
        );
    }

    if (center) {
      const doc = center.document;
      const map = doc.querySelector(
        "#citation-center-map[data-unread-availability]",
      );
      const mapMarker = map?.querySelector("[data-unread-marker]");
      const citingNode = map?.querySelector('[data-map-node="W2"]');
      if (current) {
        assert.exists(citingNode, label("Map fixture citation is drawn"));
        assert.notExists(mapMarker, label("current Map"));
      }
      if (citingNode && !mapMarker) {
        const local = truth.rows.find(
          ({ item }) => item.getField("DOI") === mapDoi,
        );
        assert.equal(
          citingNode.classList.contains("map-local"),
          Boolean(local),
          label("Map locates the citing work"),
        );
        assert.equal(
          citingNode.classList.contains("map-monitored"),
          Boolean(local && local.source !== "none"),
          label("Map marks monitored citing work"),
        );
        const anchorPaper = truth.rows.find(
          ({ item }) => item.id === anchor?.id,
        );
        const cards = anchorPaper
          ? await store.citations(anchorPaper.paper.path)
          : [];
        const unread = cards.some(
          (card) => card.work === "W2" && card.listed && card.unread,
        );
        assert.equal(
          citingNode.classList.contains("map-unread"),
          unread,
          label("Map unread node"),
        );
        assert.equal(
          doc
            .querySelector('[data-center-filter] menuitem[value="map-unread"]')
            ?.getAttribute("label"),
          getString("result-filter-count", {
            args: {
              label: getString("result-filter-new-citations"),
              count: Number(unread),
            },
          }),
          label("Map unread filter count"),
        );
      }

      const sidebarExpected = expected.filter(
        ({ item, summary }) =>
          summary?.coverage?.status === "supported" &&
          summary.coverage.identifier === item.getField("DOI"),
      );
      const rows = [
        ...doc.querySelectorAll(
          ".cc-paper-row[data-citation-center-monitored='true']",
        ),
      ];
      const list =
        doc.querySelector("#citation-center-paper-list") ??
        rows[0]?.parentElement;
      const marker =
        list?.querySelector("[data-unread-marker]") ??
        list?.parentElement?.querySelector("[data-unread-marker]");
      if (current) assert.notExists(marker, label("current Center sidebar"));
      if (!marker) {
        assert.sameMembers(
          rows.map((row) => row.getAttribute("data-citation-center-paper-key")),
          sidebarExpected.map(({ item }) =>
            citationStateItemIdentity(item.libraryID, item.key),
          ),
          label("Center monitored rows"),
        );
        for (const row of rows) {
          const paper = sidebarExpected.find(
            ({ item }) =>
              citationStateItemIdentity(item.libraryID, item.key) ===
              row.getAttribute("data-citation-center-paper-key"),
          )!;
          assert.equal(
            row.getAttribute("data-citation-center-read-state"),
            paper.unread ? "unread" : "read",
            label("Center sidebar unread state"),
          );
          if (paper.unread)
            assert.include(
              row.getAttribute("aria-label"),
              getString("result-unread", { args: { count: paper.unread } }),
              label("Center sidebar count"),
            );
        }
      }
    }
    if (availability === "current" && monitoring.complete !== false) {
      const historical = getCitationStateItemIndex();
      for (const { item, summary } of truth.rows)
        if (summary?.startedAt)
          assert.isTrue(
            historical.has(citationStateItemIdentity(item.libraryID, item.key)),
            label("Center historical native identity"),
          );
    }
    return truth;
  }

  async function checkTargets(truth: Truth) {
    // Pruning precedes filtering the requested key. Future-dated recovery
    // entries and an absent requested key leave nothing to send to OpenAlex.
    const recovery = (ids: Iterable<string>) =>
      [...ids].reduce(
        (state, id) =>
          recordAutomaticCheckFailure(state, id, "server", 4102444800000),
        emptyAutomaticCheckRecoveryState(),
      );
    const old = recovery(observedIDs);
    Zotero.Prefs.set(
      preferences[1],
      serializeAutomaticCheckRecoveryState(old),
      true,
    );
    assert.isFalse(
      Zotero.Items.getByLibraryAndKey(
        Zotero.Libraries.userLibraryID,
        "QQZZQQZZ",
      ),
      "the forced selector has no native item and cannot send a request",
    );
    const lastAttempt = Zotero.Prefs.get(preferences[2], true);
    const result = await runAutomaticCitationCheck(
      true,
      [automaticCheckTargetId(Zotero.Libraries.userLibraryID, "QQZZQQZZ")],
      { manual: true },
    ).catch((error: unknown) => {
      throw new Error(
        "Automatic check target selection failed: " + String(error),
        { cause: error },
      );
    });
    if (truth.waiting) {
      assert.equal(
        result?.checked ?? 0,
        0,
        "no paper checked while group data is unloaded",
      );
      assert.equal(
        Zotero.Prefs.get(preferences[2], true),
        lastAttempt,
        "no check attempt recorded while group data is unloaded",
      );
    }
    const actual = parseAutomaticCheckRecoveryState(
      String(Zotero.Prefs.get(preferences[1], true)),
    );
    const expected = truth.rows
      .filter((row) => row.source !== "none")
      .map(({ item }) => automaticCheckTargetId(item.libraryID, item.key));
    assert.deepEqual(
      actual,
      truth.waiting ? old : recovery(expected),
      "automatic targets agree with the native set",
    );
  }

  async function afterLoads(stage: string) {
    await whenUnreadViewSettled(center, "center-sidebar");
    const health = getMonitoringProjectionHealth();
    if (health?.pending && !health.error) {
      await new Promise<void>((resolve) => {
        const off = subscribeMonitoringProjectionStatus(() => {
          const health = getMonitoringProjectionHealth();
          if (health?.pending && !health.error) return;
          off();
          resolve();
        });
      });
    }
    await whenUnreadViewSettled(center, "center-sidebar");
    if (center) await whenUnreadViewSettled(center, "map");
    const failures: string[] = [];
    for (const probe of [
      () =>
        assert.notExists(
          getMonitoringProjectionHealth()?.error,
          "reconciliation succeeds",
        ),
      () => assertViews(stage, true),
      async () =>
        checkTargets(await recompute(store, readSummaries, papers, scopes)),
    ]) {
      try {
        await probe();
      } catch (error) {
        failures.push(String(error));
      }
    }
    assert.isEmpty(failures, stage + ": " + failures.join("\n"));
  }

  it("counts a paper that is monitored in two ways once in the row of a collection, and marks neither My Library nor a group", async function () {
    const group = await newGroup();
    const user = Zotero.Libraries.userLibraryID;
    runtime = await running(f);
    // My Library has a monitored paper with an unread citation throughout, the
    // group two from the first write on.
    await newAnchor();
    subscribe();
    const first = await newScope(group.libraryID, "ABCL2222");
    const second = await newScope(group.libraryID, "ABCL3333");
    await first.collection.saveTx();
    await second.collection.saveTx();
    const twice = await newPaper(
      group.libraryID,
      "ABCP2222",
      "10.1000/two-collections",
    );
    twice.item.addToCollection(first.collection.id);
    twice.item.addToCollection(second.collection.id);
    const none = await newPaper(
      group.libraryID,
      "ABCP3333",
      "10.1000/no-collection",
    );
    const unmonitored = await newPaper(
      group.libraryID,
      "ABCP4444",
      "10.1000/not-monitored",
    );
    for (const { item } of [twice, none, unmonitored]) await item.saveTx();
    await seed(twice.path, 2);
    await seed(none.path, 1);
    await seed(unmonitored.path, 3);
    const rows = [
      libraryRow(user),
      libraryRow(group.libraryID),
      collectionRow(first.collection),
      collectionRow(second.collection),
    ];
    const settled = async () => {
      await whenUnreadViewSettled(undefined, "collection-badges");
      return badgeRows(rows);
    };
    const shown = (...values: (readonly [boolean, number, number])[]) =>
      values.map((value) => ({ marked: false, name: badgeName(...value) }));
    const nothing = [false, 0, 0] as const;
    assert.deepEqual(
      await settled(),
      shown(nothing, nothing, nothing, nothing),
      "no paper of the group is monitored",
    );

    await runtime.write({
      papers: [twice, none].map(({ path }) => ({ path, monitored: true })),
    });
    assert.deepEqual(
      await settled(),
      shown(nothing, nothing, [false, 1, 2], [false, 1, 2]),
      "each collection has its paper",
    );

    // Monitored directly and through both of its collections it stays one paper.
    await runtime.write({
      collections: [first, second].map(({ path }) => ({
        path,
        monitored: true,
      })),
    });
    assert.deepEqual(
      await settled(),
      shown(nothing, nothing, [true, 1, 2], [true, 1, 2]),
      "each paper counts once",
    );

    for (const [path, works] of [
      [twice.path, ["W2", "W3"]],
      [none.path, ["W2"]],
    ] as const)
      for (const work of works)
        await runtime.mark({ paper: path, work, read: true });
    assert.deepEqual(
      await settled(),
      shown(nothing, nothing, [true, 1, 0], [true, 1, 0]),
      "monitored papers without an unread citation",
    );
  });

  it("counts a paper that is in two collections under one parent once in the row of the parent", async function () {
    const group = await newGroup();
    runtime = await running(f);
    subscribe();
    const parent = await newScope(group.libraryID, "ABCQ2222");
    await parent.collection.saveTx();
    const first = await newScope(group.libraryID, "ABCQ3333");
    const second = await newScope(group.libraryID, "ABCQ4444");
    for (const { collection } of [first, second]) {
      collection.parentID = parent.collection.id;
      await collection.saveTx();
    }
    const twice = await newPaper(
      group.libraryID,
      "ABCR2222",
      "10.1000/under-one-parent",
    );
    twice.item.addToCollection(first.collection.id);
    twice.item.addToCollection(second.collection.id);
    const once = await newPaper(
      group.libraryID,
      "ABCR3333",
      "10.1000/beside-it",
    );
    once.item.addToCollection(second.collection.id);
    for (const { item } of [twice, once]) await item.saveTx();
    await seed(twice.path, 4);
    await seed(once.path, 1);
    const names = async () => {
      await whenUnreadViewSettled(undefined, "collection-badges");
      const rows = [parent, first, second].map(({ collection }) =>
        collectionRow(collection),
      );
      return (await badgeRows(rows)).map(({ name }) => name);
    };
    await runtime.write({ papers: [{ path: twice.path, monitored: true }] });
    assert.deepEqual(
      await names(),
      [1, 1, 1].map((count) => badgeName(false, count, 4)),
      "one paper",
    );
    await runtime.write({ papers: [{ path: once.path, monitored: true }] });
    assert.deepEqual(
      await names(),
      [badgeName(false, 2, 5), badgeName(false, 1, 4), badgeName(false, 2, 5)],
      "a second one, in one of the two",
    );
  });

  it("says at once that a monitored paper is being checked and that its last check failed", async function () {
    const group = await newGroup();
    runtime = await running(f);
    subscribe();
    const quiet = await newScope(group.libraryID, "ABCH2222");
    const lively = await newScope(group.libraryID, "ABCH3333");
    const other = await newScope(group.libraryID, "ABCH4444");
    const above = await newScope(group.libraryID, "ABCH5555");
    await above.collection.saveTx();
    for (const { collection } of [quiet, lively, other]) {
      collection.parentID = above.collection.id;
      await collection.saveTx();
    }
    const paper = async (
      key: string,
      scopes: (typeof quiet)[],
      unread: number,
    ) => {
      const made = await newPaper(
        group.libraryID,
        key,
        "10.1000/" + key.toLowerCase(),
      );
      for (const { collection } of scopes)
        made.item.addToCollection(collection.id);
      await made.item.saveTx();
      await seed(made.path, unread);
      return made;
    };
    const failing = await paper("ABCJ2222", [quiet, lively], 0);
    const unread = await paper("ABCJ3333", [lively], 4);
    const calm = await paper("ABCJ4444", [other], 0);
    const loose = await paper("ABCJ5555", [other], 0);
    await runtime.write({
      papers: [failing, unread, calm].map(({ path }) => ({
        path,
        monitored: true,
      })),
    });
    await whenUnreadViewSettled(undefined, "collection-badges");
    const targets = [failing, loose].map(({ item }) => ({
      libraryID: item.libraryID,
      key: item.key,
    }));
    const shown = (tree: Element) =>
      [...tree.querySelectorAll("[data-zotero-craft-collection-badge]")].map(
        (icon) => [
          icon.getAttribute("data-zotero-craft-state"),
          icon.getAttribute("title"),
          icon.hasAttribute("data-zotero-craft-checking"),
        ],
      );
    const names = [
      badgeName(false, 1, 0),
      badgeName(false, 2, 4),
      badgeName(false, 1, 0),
      badgeName(false, 3, 4),
    ];
    const before = names.map((name, index) => [
      index % 2 ? "unread" : "current",
      name,
      false,
    ]);
    const failed = getString("collection-tree-checks-failed", {
      args: { failed: 1 },
    });
    const after = [
      ["failed", `${names[0]} · ${failed}`, false],
      ["unread", `${names[1]} · ${failed}`, false],
      before[2],
      ["unread", `${names[3]} · ${failed}`, false],
    ];
    // Its two collections and the one above turn, the third collection does not.
    const turning = (rows: typeof before) =>
      rows.map(([state, name], index) =>
        index !== 2
          ? [state, `${name} · ${checkingName(1)}`, true]
          : rows[index],
      );
    // The arrows stay a moment after the check, the words do not.
    const ending = (rows: typeof before) =>
      rows.map(([state, name], index) => [state, name, index !== 2]);
    try {
      await badgeRows(
        [
          ...[quiet, lively, other, above].map(({ collection }) =>
            collectionRow(collection),
          ),
        ],
        undefined,
        undefined,
        async (tree) => {
          assert.deepEqual(shown(tree), before);
          // The other one is not monitored.
          recordCitationCheckAttempt(targets[1]);
          assert.deepEqual(shown(tree), before);
          recordCitationCheckAttempt(targets[0]);
          assert.deepEqual(shown(tree), turning(before), "the first attempt");
          for (const target of targets)
            recordCitationCheckError(target, new Error("offline"));
          assert.deepEqual(shown(tree), ending(after), "failed, for a moment");
          recordCitationCheckAttempt(targets[0]);
          await until(() => true, "a turn");
          assert.deepEqual(shown(tree), turning(after), "the next attempt");
          recordCitationCheckCompletion(targets[0], "success");
          assert.deepEqual(shown(tree), ending(before), "checked");
          // The end of an earlier check does not cut short that of a later one.
          await Zotero.Promise.delay(250);
          recordCitationCheckAttempt(targets[0]);
          recordCitationCheckCompletion(targets[0], "success");
          const ended = Date.now();
          await until(
            () => !tree.querySelector("[data-zotero-craft-checking]"),
            "the arrows end",
          );
          assert.isAtLeast(Date.now() - ended, 450);
          assert.deepEqual(shown(tree), before);
          // A check that goes on elsewhere holds its own row alone.
          const elsewhere = {
            libraryID: calm.item.libraryID,
            key: calm.item.key,
          };
          targets.push(elsewhere);
          recordCitationCheckAttempt(elsewhere);
          recordCitationCheckAttempt(targets[0]);
          assert.include(String(shown(tree)[3][1]), checkingName(2));
          recordCitationCheckCompletion(targets[0], "success");
          // The arrows stay a moment, the words name what is checked now.
          const [ended0, , , all] = shown(tree);
          assert.deepEqual(ended0, ["current", names[0], true]);
          assert.include(String(all[1]), checkingName(1));
          await until(
            () => shown(tree)[0][2] === false,
            "the arrows of the paper that ended",
          );
          assert.deepEqual(
            shown(tree).map(([, , turns]) => turns),
            [false, false, true, true],
          );
        },
      );
    } finally {
      for (const target of targets) clearCitationCheckDiagnostic(target);
    }
  });

  it("stops monitoring the original paper after its tab closes while the window stays open", async function () {
    runtime = await running(f);
    await newAnchor();
    subscribe();
    const owner = Zotero.getMainWindow();
    const pane = paneOf(owner),
      tabs = tabsOf(owner);
    const initial = tabs.selectedID;
    pane.newLibraryTab();
    const id = tabs.selectedID;
    let disposed = false;
    const menu = await registerFixtureItemMenu(owner);
    try {
      const origin = await pane.waitForLibraryView(id);
      await waitForRows(origin);
      await origin.selectItems([anchor!.id], { inLibraryRoot: true });
      menu.select(anchor!);
      const action = menu.paperAction("stop");
      assert.isTrue(action.visible && action.enabled);
      tabs.select(initial);
      tabs.close(id);
      disposed = true;
      await until(() => !pane.libraryViews.includes(origin), "origin closed");
      assert.isFalse(owner.closed);
      action.command();
      await until(
        () => !getEffectiveMonitoredItems().some((p) => p.id === anchor!.id),
        "the original paper leaves the monitored set",
      );
      await whenUnreadViewSettled(undefined, "column");
      assert.isFalse(
        getEffectiveMonitoredItems().some((p) => p.id === anchor!.id),
      );
    } finally {
      menu.dispose();
      tabs.select(initial);
      if (!disposed) tabs.close(id);
    }
  });

  it("a note-only window installs its style without polling and takes in a later library", async function () {
    this.timeout(30000);
    runtime = await running(f);
    subscribe();
    const note = new Zotero.Item("note");
    note.setNote("A note with no library tab");
    await note.saveTx();
    let win: Window | undefined;
    const original = Zotero.getMainWindows;
    const schedule = globalThis.setTimeout;
    const column = Zotero.ItemTreeManager;
    const register = column.registerColumn;
    const unregister = column.unregisterColumn;
    const polls: number[] = [];
    let installs = 0;
    try {
      win = await anotherWindow();
      const pane = paneOf(win);
      const tabs = tabsOf(win);
      const openNote = pane as LibraryPane & {
        openNote(
          id: number,
          options: { openInWindow: boolean },
        ): Promise<unknown>;
      };
      await openNote.openNote(note.id, { openInWindow: false });
      await until(
        () => !pane.libraryViews.some((v) => v.tabID === tabs.selectedID),
        "note selected",
      );
      for (const v of pane.libraryViews) tabs.close(v.tabID);
      await until(() => pane.libraryViews.length === 0, "no library");
      assert.isFalse(win.closed);
      Zotero.getMainWindows = () => [win as _ZoteroTypes.MainWindow];
      column.registerColumn = () => {
        installs++;
        return "note-window-fixture";
      };
      column.unregisterColumn = () => true;
      globalThis.setTimeout = new Proxy(schedule, {
        apply(target, owner, args) {
          polls.push(Number(args[1] ?? 0));
          return Reflect.apply(target, owner, args);
        },
      });
      try {
        startMainWindowUi();
        startMainWindowUi();
      } finally {
        globalThis.setTimeout = schedule;
        Zotero.getMainWindows = original;
      }
      assert.isEmpty(polls, "no timeout for creating the trees");
      assert.equal(installs, 1);
      assert.exists(
        win.document.getElementById("zotero-craft-status-column-style"),
      );
      pane.newLibraryTab();
      const live = await pane.waitForLibraryView(tabs.selectedID);
      assert.isTrue(live.loaded);
      registerLibraryViewUi(live, win as _ZoteroTypes.MainWindow);
      assert.equal(installs, 1);
      stopMainWindowUi();
      assert.isNull(
        win.document.getElementById("zotero-craft-status-column-style"),
      );

      registerLibraryViewUi(live, win as _ZoteroTypes.MainWindow);
      assert.isNull(
        win.document.getElementById("zotero-craft-status-column-style"),
        "a late opening cannot revive a stopped instance",
      );
    } finally {
      globalThis.setTimeout = schedule;
      Zotero.getMainWindows = original;
      stopMainWindowUi();
      unregisterTrackingColumn();
      column.registerColumn = register;
      column.unregisterColumn = unregister;
      win?.close();
      await note.eraseTx();
    }
  });

  // The installed plugin and this test bundle load separate copies of hooks.
  // Keep the test runtime's commands alone under the program's IDs.
  async function withProgramMenus(
    run: () => Promise<void>,
    fill?: "item" | "collection",
  ) {
    const hooks = await import("../../src/hooks");
    const manager = Zotero.MenuManager;
    type Options = Parameters<typeof manager.registerMenu>[0];
    const internal = (
      manager as unknown as {
        _menuManager: { getCustomMenuOptions(target: string): Options[] };
      }
    )._menuManager;
    const previous: Options[] = [];
    let filler: string | undefined;
    const registered = (kind: string) =>
      internal
        .getCustomMenuOptions("main/library/" + kind)
        .filter((option) => option.pluginID === config.addonID);
    try {
      for (const kind of ["item", "collection"]) {
        for (const option of registered(kind)) {
          const menuID = "zotero-craft-" + kind + "-menu";
          const id = Zotero.getMainWindow().CSS.escape(
            config.addonID + "-" + menuID,
          );
          if (option.menuID !== id) continue;
          manager.unregisterMenu(id);
          previous.push({ ...option, menuID });
        }
      }
      if (fill) {
        // Zotero sorts by registration key before it groups the overflow.
        const id = manager.registerMenu({
          pluginID: config.addonID,
          menuID: "aaa-fill-" + fill,
          target: "main/library/" + fill,
          menus: Array.from({ length: 80 }, (_, index) => ({
            menuType: "menuitem",
            onShowing: (_event: Event, context: { menuElem: Element }) =>
              context.menuElem.setAttribute("label", "Room " + index),
          })),
        } as unknown as Options);
        assert.isString(id);
        filler = id as string;
      }
      hooks.registerMenus();
      await run();
    } finally {
      hooks.unregisterMenus();
      if (filler) manager.unregisterMenu(filler);
      for (const option of previous) manager.registerMenu(option);
    }
  }

  async function waitForRows(view: LibraryTab) {
    await view.collectionsView.waitForLoad();
    await until(() => {
      const root = view.collectionsView.getRowIndexByID(
        "L" + anchor!.libraryID,
      );
      return typeof root === "number" && root >= 0;
    }, "the tree of the new tab has its rows");
    await view.itemsView.waitForLoad();
  }

  const craft = () => pluginInstance()!.data.config.addonName;
  const monitorPapersLabel = () =>
    getString("menu-monitor-papers", { args: { count: 2 } });

  for (const change of ["monitor", "stop", "open", "check", "unread"] as const)
    it(
      "keeps " +
        change +
        " in the originating window after focus and tab change",
      async function () {
        this.timeout(30000);
        const openedStore = f.environment.onStoreOpened!;
        const submitted: string[][] = [];
        const checks: string[] = [];
        f.environment.onStoreOpened = (store) => {
          openedStore(store);
          const record = store.recordCheck.bind(store);
          store.recordCheck = async (check) => {
            checks.push(check.paper);
            return record(check);
          };
          const write = store.write.bind(store);
          store.write = async (change) => {
            if (change.papers) submitted.push(change.papers.map((p) => p.path));
            return write(change);
          };
        };
        runtime = await running(f);
        await newAnchor();
        const other = await newPaper(
          anchor!.libraryID,
          "ABCD2345",
          "10.1000/second-menu",
        );
        await other.item.saveTx();
        const a = papers.find((p) => p.key === anchor!.key)!;
        const pair = change === "monitor" || change === "stop";
        const extra = pair
          ? await newPaper(anchor!.libraryID, "ABCD2346", "10.1000/paired-menu")
          : undefined;
        if (extra) await extra.item.saveTx();
        const selected = extra ? [anchor!, extra.item] : [anchor!];
        const paths = extra ? [a.path, extra.path] : [a.path];
        await runtime.write({
          papers: [
            ...paths.map((path) => ({ path, monitored: change !== "monitor" })),
            { path: other.path, monitored: change !== "monitor" },
          ],
        });
        subscribe();
        await whenUnreadViewSettled(undefined, "column");
        const owner = Zotero.getMainWindow();
        const tabs = tabsOf(owner);
        const pane = paneOf(owner);
        const initial = tabs.selectedID;
        pane.newLibraryTab();
        const id = tabs.selectedID;
        const opened: Window[] = [];
        const original = owner.openDialog;

        if (change === "unread") {
          // Read state follows the citing work across papers. A has W2.
          await seed(other.path, ["W3"], "W9002");
        }
        const requested: string[] = [];
        const restore = await fakeCitingService(f, (seed) => {
          requested.push(seed);
          return [citingWork("W1"), citingWork("W2"), citingWork("W3")];
        });
        if (change === "check")
          await runtime.write({
            papers: [
              {
                path: other.path,
                coverage: supported(
                  String(other.item.getField("DOI")),
                  "W9002",
                  day(2),
                ),
              },
            ],
          });
        if (change === "open") {
          // A local answer for the offline test. Opening the real Center must not contact the service.
          const instance = pluginInstance()!;
          globals.addon = {
            ...instance,
            data: {
              ...instance.data,
              relationships: new RelationshipService(
                new OpenAlexRelationshipReader(async () => ({
                  results: [],
                  meta: { count: 0, next_cursor: null },
                })),
              ),
            },
          };
        }
        await whenUnreadViewSettled(undefined, "column");
        let second: Window | undefined;
        const launch = Zotero.launchURL;
        const urls: string[] = [];
        await withProgramMenus(async () => {
          let menu: NativeMenu | undefined;
          try {
            const origin = await pane.waitForLibraryView(id);
            await waitForRows(origin);
            if (change === "unread")
              Zotero.launchURL = (url) => {
                urls.push(url);
              };
            const ids = selected.map((p) => p.id);
            await origin.selectItems(ids, { inLibraryRoot: true });
            assert.sameMembers(
              origin.itemsView.getSelectedItems().map((p) => p.id),
              ids,
            );
            if (change === "unread")
              assert.equal((await store.paper(a.path))!.unreadCount, 1);
            menu = await openNativeMenu(owner, "item");
            owner.openDialog = ((...args: Parameters<typeof original>) => {
              const child = original.apply(owner, args);
              if (String(args[0]) === windowAddress("citationCenter"))
                opened.push(child as Window);
              return child;
            }) as typeof original;
            await origin.selectItems([other.item.id], { inLibraryRoot: true });
            assert.deepEqual(
              origin.itemsView.getSelectedItems().map((p) => p.id),
              [other.item.id],
            );
            await menu.expand(craft());
            if (change === "unread") {
              await whenLatestMenuSettled();
              await menu.expand(getString("menu-most-recent-unread-citation"));
              await whenLatestMenuSettled();
            }
            tabs.select(initial);
            second = await anotherWindow();
            await paneOf(second).libraryView.selectItems([other.item.id], {
              inLibraryRoot: true,
            });
            assert.deepEqual(
              paneOf(second)
                .libraryView.itemsView.getSelectedItems()
                .map((p) => p.id),
              [other.item.id],
            );
            assert.strictEqual<unknown>(
              Zotero.getActiveZoteroPane(),
              paneOf(second),
            );

            submitted.length = 0;
            checks.length = 0;
            const label =
              change === "unread"
                ? getString("action-official-page")
                : change === "open"
                  ? getString("menu-open-references-view")
                  : change === "check"
                    ? getString("menu-refresh-paper")
                    : change === "monitor"
                      ? monitorPapersLabel()
                      : getString("menu-stop-monitor-papers", {
                          args: { count: 2 },
                        });
            await menu.choose(label);
            if (change === "unread") {
              await turn();
              assert.deepEqual(urls, ["https://doi.org/10.1000/w2"]);
              assert.equal((await store.paper(a.path))!.unreadCount, 1);
              assert.equal((await store.paper(other.path))!.unreadCount, 1);
            } else if (change === "check") {
              await until(
                () => requested.length > 0,
                "the selected check reached its offline endpoint",
              );
              await until(() => {
                const read = runtime.projection.summary(a.path);
                return read.kind === "value" && read.value?.unreadCount === 2;
              }, "the check is committed to A");
              await whenUnreadViewSettled(undefined, "column");
              assert.deepEqual(requested, ["W9001"]);
              assert.deepEqual(checks, [a.path]);
              const records = await readSummaries();
              assert.equal(
                records.find((row) => row.path === a.path)!.unreadCount,
                2,
              );
              assert.equal(
                records.find((row) => row.path === other.path)!.unreadCount,
                0,
              );
            } else if (change === "open") {
              await until(
                () =>
                  opened[0]?.document.documentElement?.getAttribute(
                    "data-citation-selected-key",
                  ) ===
                  anchor!.libraryID + ":" + anchor!.key,
                "A opens over its owner",
              );
              assert.lengthOf(opened, 1);
            } else {
              const has = (paper: Zotero.Item) =>
                getEffectiveMonitoredItems().some((p) => p.id === paper.id);
              await until(
                () => selected.every((p) => has(p) === (change === "monitor")),
                "A changes",
              );
              await whenUnreadViewSettled(undefined, "column");
              assert.equal(has(other.item), change === "stop");
              const records = await readSummaries();
              const monitored = (path: string) =>
                records.find((row) => row.path === path)?.monitored;
              for (const path of paths)
                assert.equal(monitored(path), change === "monitor");
              assert.equal(monitored(other.path), change === "stop");
              assert.lengthOf(submitted, 1);
              assert.sameMembers(submitted[0], paths);
            }
          } finally {
            restore();
            Zotero.launchURL = launch;
            owner.openDialog = original;
            await menu?.close();
            disposeCitationCenter();
            second?.close();
            tabs.select(initial);
            tabs.close(id);
            await other.item.eraseTx();
            await extra?.item.eraseTx();
          }
        });
      },
    );

  for (const exit of [
    "focus",
    "tab",
    "tab accepted",
    "window",
    "early tab",
    "duplicate",
  ] as const)
    it(
      exit === "duplicate"
        ? "two availability callbacks for one event start one lookup"
        : "availability reply after owner " + exit + " change",
      async function () {
        this.timeout(30000);
        const accept = exit === "tab accepted";
        const instance = pluginInstance()!;
        const reads: unknown[] = [];
        globals.addon = {
          ...instance,
          data: {
            ...instance.data,
            relationships: new RelationshipService(
              new OpenAlexRelationshipReader(async (query) => {
                reads.push(query);
                if (query.kind === "work")
                  return {
                    id: "W9876",
                    title: "Paper A",
                    doi: "https://doi.org/10.1000/held-availability",
                    cited_by_count: 1,
                  };
                if (query.kind === "citing")
                  return {
                    results: [
                      {
                        id: "W9877",
                        title: "Paper citing A",
                        referenced_works: ["W9876"],
                      },
                    ],
                    meta: { count: 1, next_cursor: null },
                  };
                return { results: [] };
              }),
            ),
          },
        };
        const checks: ObjectPath[] = [];
        const observe = f.environment.onStoreOpened!;
        f.environment.onStoreOpened = (opened) => {
          observe(opened);
          const record = opened.recordCheck.bind(opened);
          opened.recordCheck = async (check) => {
            checks.push(check.paper);
            return record(check);
          };
        };
        runtime = await running(f);
        await newAnchor();
        checks.length = 0;
        const a = await newPaper(
          anchor!.libraryID,
          "ABCR2356",
          "10.1000/held-availability",
        );
        await a.item.saveTx();
        await runtime.write({
          papers: [
            {
              path: a.path,
              monitored: false,
              coverage: {
                source: "openalex",
                identifier: String(a.item.getField("DOI")),
                status: "temporarily-unavailable",
                reason: "openalex-not-found",
                assessedAt: new Date().toISOString(),
                nextRecheckAt: new Date(Date.now() + 86400000).toISOString(),
              },
            },
          ],
        });
        subscribe();
        await whenUnreadViewSettled(undefined, "column");
        const main = Zotero.getMainWindow();
        const owner = await anotherWindow();
        const tabs = tabsOf(owner);
        const pane = paneOf(owner);
        const initial = tabs.selectedID;
        pane.newLibraryTab();
        const id = tabs.selectedID;
        const lookedUp: string[] = [];
        const requested: string[] = [];
        const restore = await fakeCitingService(
          f,
          (seed) => {
            requested.push(seed);
            return [citingWork("W1")];
          },
          (doi) => {
            lookedUp.push(doi);
            return "W9876";
          },
        );
        const request = Zotero.HTTP.request;
        const started = deferred(),
          resume = deferred(),
          returned = deferred();
        const asked: unknown[][] = [];
        const dialogs: Window[] = [];
        const original = owner.openDialog;
        const opened: Window[] = [];
        const observer = {
          observe(subject: unknown, topic: string) {
            if (topic !== "domwindowopened") return;
            const child = subject as Window;
            child.addEventListener(
              "load",
              () => {
                if (
                  child.document.documentURI === windowAddress("citationCenter")
                )
                  dialogs.push(child);
              },
              { once: true },
            );
          },
        };
        const alerts = observeCommandAlerts();
        const prompts = Services.prompt;
        const service = Services as unknown as { prompt: typeof prompts };
        const run = async () => {
          let menu: NativeMenu | undefined;
          let fixture:
            Awaited<ReturnType<typeof registerFixtureItemMenu>> | undefined;
          let calls = 0;
          try {
            Services.ww.registerNotification(observer);
            if (accept)
              owner.openDialog = ((...args: Parameters<typeof original>) => {
                const child = original.apply(owner, args);
                if (String(args[0]) === windowAddress("citationCenter"))
                  opened.push(child as Window);
                return child;
              }) as typeof original;
            const view = await pane.waitForLibraryView(id);
            await waitForRows(view);
            await view.selectItems([a.item.id], { inLibraryRoot: true });
            assert.deepEqual(
              view.itemsView.getSelectedItems().map((p) => p.id),
              [a.item.id],
            );
            const target = papers.find((p) => p.key === anchor!.key)!.path;
            await until(
              () => runtime.projection.summary(target).kind === "value",
              "B settled before opening",
            );
            await until(
              () => runtime.projection.summary(a.path).kind === "value",
              "A settled before opening",
            );
            assert.equal(
              settledValue(runtime.projection.summary(a.path))?.coverage
                ?.status,
              "temporarily-unavailable",
            );
            const before = structuredClone(
              settledValue(runtime.projection.summary(target)),
            );

            if (exit === "duplicate")
              fixture = await registerFixtureItemMenu(
                owner as _ZoteroTypes.MainWindow,
              );
            else menu = await openNativeMenu(owner, "item");
            const callback = fixture?.commandEntry("item", "check");
            const selection = callback?.context([a.item], []);
            if (callback && selection) callback.show(selection);
            Zotero.HTTP.request = (async (
              ...args: Parameters<typeof request>
            ) => {
              if (!fromPlugin(String(args[1])))
                return request.apply(Zotero.HTTP, args);
              calls++;
              started.resolve();
              await resume.promise;
              try {
                return await request.apply(Zotero.HTTP, args);
              } finally {
                returned.resolve();
              }
            }) as typeof request;
            service.prompt = new Proxy(
              {},
              {
                get(_, name) {
                  const target = prompts;
                  if (name === "confirmEx" || name === "alert")
                    return (...args: unknown[]) => {
                      asked.push([name, ...args]);
                      return accept ? 0 : 1;
                    };
                  const member = Reflect.get(target, name, target);
                  return typeof member === "function"
                    ? member.bind(target)
                    : member;
                },
              },
            ) as typeof prompts;
            // The owning view remains live but now selects B, as does the foreground window.
            await view.selectItems([anchor!.id], { inLibraryRoot: true });
            if (exit === "early tab") {
              tabs.select(initial);
              await pane.waitForLibraryView(initial);
              assert.equal(tabs.selectedID, initial);
            }
            await menu?.expand(craft());
            main.focus();
            await paneOf(main).libraryView.selectItems([anchor!.id], {
              inLibraryRoot: true,
            });
            await until(
              () => Object.is(Zotero.getActiveZoteroPane(), paneOf(main)),
              "B owns focus before delivery",
            );
            assert.deepEqual(
              view.itemsView.getSelectedItems().map((p) => p.id),
              [anchor!.id],
            );
            assert.equal(
              paneOf(main).libraryView.itemsView.getSelectedItems()[0]?.id,
              anchor!.id,
            );
            if (callback && selection) {
              const event = new owner.Event("command");
              callback.tell(event, selection);
              callback.tell(event, selection);
            } else await menu!.choose(getString("menu-recheck-availability"));
            await until(() => calls > 0, "availability lookup started");
            await started.promise;
            assert.isEmpty(asked);
            if (exit === "window") {
              owner.close();
              await until(() => owner.closed, "owner gone");
            } else {
              tabs.select(initial);
              if (exit === "tab" || accept || exit === "early tab") {
                tabs.close(id);
                await until(
                  () => !pane.libraryViews.includes(view),
                  "owning tab gone",
                );
              }
            }
            main.focus();
            await paneOf(main).libraryView.selectItems([anchor!.id], {
              inLibraryRoot: true,
            });
            await until(
              () => Object.is(Zotero.getActiveZoteroPane(), paneOf(main)),
              "B active at reply",
            );
            assert.deepEqual(
              paneOf(main)
                .libraryView.itemsView.getSelectedItems()
                .map((item) => item.id),
              [anchor!.id],
            );
            assert.isEmpty(requested);
            assert.isEmpty(checks);
            assert.isEmpty(dialogs);
            if (accept) assert.isEmpty(reads);
            resume.resolve();
            await Promise.race([
              returned.promise,
              until(() => false, "held lookup did not return"),
            ]);
            await until(() => {
              const read = runtime.projection.summary(a.path);
              return (
                read.kind === "value" &&
                read.value?.coverage?.status === "supported"
              );
            }, "A's answer published");
            await whenUnreadViewSettled(undefined, "column");
            await Zotero.Promise.delay(150);
            assert.equal(calls, 1, "one lookup for one command event");
            assert.deepEqual(lookedUp, ["10.1000/held-availability"]);
            assert.isEmpty(alerts.messages);
            assert.deepEqual(
              settledValue(runtime.projection.summary(target)),
              before,
            );
            const stored = await readSummaries();
            assert.deepEqual(
              stored.find((p) => p.path === target),
              before,
            );
            assert.equal(
              stored.find((p) => p.path === a.path)?.coverage?.identifier,
              "10.1000/held-availability",
            );
            assert.equal(
              stored.find((p) => p.path === a.path)?.coverage?.status,
              "supported",
            );
            assert.equal(
              stored.find((p) => p.path === a.path)?.monitored,
              false,
            );
            const live = exit !== "window";
            assert.lengthOf(asked, live ? 1 : 0);
            if (live) {
              const [method, parent, , message, flags, yes, no] = asked[0];
              assert.equal(method, "confirmEx");
              assert.strictEqual(parent, owner);
              assert.include(String(message), "10.1000/held-availability");
              assert.include(
                String(message),
                getString("citation-availability-check-question"),
              );
              assert.equal(
                Number(flags) & 0xffff,
                (prompts.BUTTON_POS_0! | prompts.BUTTON_POS_1!) *
                  prompts.BUTTON_TITLE_IS_STRING!,
              );
              assert.equal(yes, getString("action-check-now"));
              assert.equal(no, getString("action-not-now"));
            }
            if (accept) {
              await until(
                () =>
                  dialogs[0]?.document.documentElement?.getAttribute(
                    "data-citation-selected-key",
                  ) ===
                  a.item.libraryID + ":" + a.item.key,
                "Craft opens on A",
              );
              assert.strictEqual(
                opened[0],
                dialogs[0],
                "menu window opens Craft",
              );
              await until(
                () =>
                  Boolean(
                    dialogs[0].document
                      .querySelector(
                        '[data-citation-result-entry-id$="/W9877"]',
                      )
                      ?.textContent?.includes("Paper citing A"),
                  ),
                "A's citing work is shown",
              );
              await whenUnreadViewSettled(undefined, "column");
              assert.deepEqual(reads, [
                {
                  kind: "work",
                  target: { kind: "doi", value: "10.1000/held-availability" },
                  profile: "metadata",
                },
                {
                  kind: "citing",
                  id: "W9876",
                  cursor: "*",
                  profile: "references",
                },
              ]);
              assert.deepEqual(
                settledValue(runtime.projection.summary(target)),
                before,
              );
            }
            await until(() => !alerts.opening, "command windows loaded");
            assert.lengthOf(dialogs, accept ? 1 : 0);
            assert.isEmpty(requested);
            assert.isEmpty(checks);
            assert.isEmpty(alerts.messages);
            assert.deepEqual(
              (await readSummaries()).find((p) => p.path === target),
              before,
            );
          } finally {
            resume.resolve();
            Services.ww.unregisterNotification(observer);
            if (accept) owner.openDialog = original;
            disposeCitationCenter();
            service.prompt = prompts;
            alerts.dispose();
            fixture?.dispose();
            if (!owner.closed) await menu?.close();
            restore();
            if (!owner.closed) owner.close();
            await a.item.eraseTx();
          }
        };
        if (exit === "duplicate") await run();
        else await withProgramMenus(run);
      },
    );

  for (const action of ["monitor", "stop"] as const)
    it(
      "native collection menu keeps its original rows for " + action,
      async function () {
        this.timeout(30000);
        const writes: unknown[] = [];
        const observe = f.environment.onStoreOpened!;
        f.environment.onStoreOpened = (store) => {
          observe(store);
          const save = store.write.bind(store);
          store.write = async (change) => {
            if (change.collections) writes.push(change);
            return save(change);
          };
        };
        runtime = await running(f);
        await newAnchor();
        const a = await newScope(anchor!.libraryID, "ABCK4532");
        const b = await newScope(anchor!.libraryID, "ABCK4533");
        await a.collection.saveTx();
        await b.collection.saveTx();
        const owner = Zotero.getMainWindow();
        const tabs = tabsOf(owner);
        const pane = paneOf(owner);
        const previous = tabs.selectedID;

        const multi = action === "stop";
        const extra = multi
          ? await newScope(anchor!.libraryID, "ABCK4534")
          : undefined;
        if (extra) await extra.collection.saveTx();
        const extraB = multi
          ? b
          : await newScope(anchor!.libraryID, "ABCK4537");
        if (!multi) await extraB.collection.saveTx();
        const targets = extra ? [a, extra] : [a];
        const untouched = multi ? [b] : [b, extraB];
        await withProgramMenus(async () => {
          let menu: NativeMenu | undefined;
          let other: Window | undefined;
          pane.newLibraryTab();
          const id = tabs.selectedID;
          try {
            const initial = action === "stop";
            await runtime.write({
              collections: [...targets, ...untouched].map(({ path }) => ({
                path,
                monitored: initial,
              })),
            });
            subscribe();
            await whenUnreadViewSettled(undefined, "column");
            const view = await pane.waitForLibraryView(id);
            const tree = view.collectionsView as typeof view.collectionsView & {
              restoreSelection(ids: string[]): Promise<unknown>;
              getSelectedCollections(asIDs: true): number[];
            };
            await waitForRows(view);
            await tree.selectCollection(extraB.collection.id);
            const row = tree.getRowIndexByID("C" + a.collection.id);
            assert.isAtLeast(row, 0);
            if (multi) {
              await tree.restoreSelection(
                targets.map((s) => "C" + s.collection.id),
              );
              assert.sameMembers(
                tree.getSelectedCollections(true),
                targets.map((s) => s.collection.id),
              );
            }
            menu = await openNativeMenu(
              owner,
              "collection",
              multi ? undefined : row,
            );
            if (!multi) {
              assert.equal(
                tree.getSelectedCollection()?.id,
                extraB.collection.id,
              );
            }
            await tree.selectCollection(b.collection.id);
            assert.equal(tree.getSelectedCollection()?.id, b.collection.id);
            await menu.expand(craft());
            tabs.select(previous);
            other = await anotherWindow();
            const otherView = paneOf(other).libraryView;
            await waitForRows(otherView);
            await otherView.collectionsView.selectCollection(b.collection.id);
            await until(
              () => Object.is(Zotero.getActiveZoteroPane(), paneOf(other!)),
              "B collection has focus",
            );
            writes.length = 0;
            await menu.choose(
              getString(
                multi
                  ? "menu-stop-monitor-collections"
                  : "menu-monitor-collection",
                { args: { count: targets.length } },
              ),
            );
            const stored = () => {
              const read = runtime.projection.collections();
              return read.kind === "value"
                ? read.value
                    .filter((row) => row.monitored)
                    .map((row) => row.path)
                : undefined;
            };
            await until(
              () =>
                targets.every(
                  (target) => stored()?.includes(target.path) === !initial,
                ),
              "A persisted",
            );
            await whenUnreadViewSettled(undefined, "column");
            assert.equal(stored()?.includes(b.path), initial, "B unchanged");
            const saved = await store.collections();
            for (const scope of [...targets, ...untouched])
              assert.equal(
                saved.find((row) => row.path === scope.path)?.monitored,
                targets.includes(scope) ? !initial : initial,
              );
            assert.lengthOf(writes, 1, "one stored decision per event");
            assert.sameDeepMembers(
              (writes[0] as { collections: unknown[] }).collections,
              targets.map(({ path }) => ({ path, monitored: !initial })),
            );
          } finally {
            other?.close();
            tabs.select(previous);
            await menu?.close();
            tabs.close(id);
            if (!multi) await extraB.collection.eraseTx();
            await extra?.collection.eraseTx();
            await b.collection.eraseTx();
            await a.collection.eraseTx();
          }
        });
      },
    );

  for (const kind of ["item", "collection"] as const)
    for (const choice of ["dismiss", "reopen", "group"] as const)
      it(
        "native " +
          kind +
          (choice === "group"
            ? " in Zotero’s overflow group chooses A once after selection moves to B"
            : choice === "reopen"
              ? " chooses B once immediately after dismissing A"
              : " dismisses A without a choice"),
        async function () {
          this.timeout(30000);
          const writes: string[][] = [];
          const observe = f.environment.onStoreOpened!;
          f.environment.onStoreOpened = (opened) => {
            observe(opened);
            const save = opened.write.bind(opened);
            opened.write = async (change) => {
              const rows = kind === "item" ? change.papers : change.collections;
              if (rows) writes.push(rows.map((row) => row.path));
              return save(change);
            };
          };
          runtime = await running(f);
          const owner = Zotero.getMainWindow();
          const view = paneOf(owner).libraryView;
          const library = Zotero.Libraries.userLibraryID;
          const pair: {
            object: Zotero.Item | Zotero.Collection;
            path: ObjectPath;
          }[] = [];
          try {
            for (const key of ["ABCK4535", "ABCK4536"]) {
              const made =
                kind === "item"
                  ? await newPaper(library, key, "10.1000/" + key)
                  : await newScope(library, key);
              const object = "item" in made ? made.item : made.collection;
              await object.saveTx();
              pair.push({ object, path: made.path });
            }
            const [a, b] = pair;
            const initial = pair.map(({ path }) => ({
              path,
              monitored: false,
            }));
            await runtime.write(
              kind === "item" ? { papers: initial } : { collections: initial },
            );
            subscribe();
            await whenUnreadViewSettled(undefined, "column");
            const select = async (id: number) => {
              if (kind === "item") {
                await view.selectItems([id], { inLibraryRoot: true });
                assert.deepEqual(
                  view.itemsView.getSelectedItems().map((p) => p.id),
                  [id],
                );
              } else {
                await view.collectionsView.selectCollection(id);
                assert.equal(
                  view.collectionsView.getSelectedCollection()?.id,
                  id,
                );
              }
            };
            await withProgramMenus(
              async () => {
                await select(a.object.id);
                writes.length = 0;
                const first = await openNativeMenu(owner, kind);
                try {
                  if (choice === "group") {
                    assert.notInclude(
                      first.labels(),
                      craft(),
                      "Craft is inside the group",
                    );
                    await select(b.object.id);
                  }
                  await first.expand(craft());
                  const label =
                    kind === "item"
                      ? getString("menu-monitor-paper")
                      : getString("menu-monitor-collection");
                  assert.lengthOf(
                    first.labels().filter((text) => text === label),
                    1,
                    "one usable entry " + label,
                  );
                  if (choice === "group") {
                    await first.choose(label);
                    await until(
                      () => writes.length > 0,
                      "A submitted from the group",
                    );
                  } else await first.close();
                  if (choice === "reopen") {
                    await select(b.object.id);
                    const next = await openNativeMenu(owner, kind);
                    try {
                      await next.expand(craft());
                      await next.choose(label);
                    } finally {
                      await next.close();
                    }
                    await until(() => writes.length > 0, "B submitted");
                  }
                  await whenUnreadViewSettled(undefined, "column");
                  const saved =
                    kind === "item"
                      ? await readSummaries()
                      : await store.collections();
                  const chosen =
                    choice === "group"
                      ? a
                      : choice === "reopen"
                        ? b
                        : undefined;
                  for (const row of pair)
                    assert.equal(
                      saved.find((s) => s.path === row.path)?.monitored,
                      row === chosen,
                    );
                  assert.deepEqual(writes, chosen ? [[chosen.path]] : []);
                } finally {
                  await first.close();
                }
              },
              choice === "group" ? kind : undefined,
            );
            if (choice !== "dismiss") {
              await stopTrackerRuntime();
              runtime = await running(f);
              const reopened =
                kind === "item"
                  ? await store.summaries()
                  : await store.collections();
              assert.deepEqual(
                reopened.map(({ path, monitored }) => [path, monitored]).sort(),
                [
                  [a.path, choice === "group"],
                  [b.path, choice === "reopen"],
                ].sort(),
                "only the chosen one is monitored after closing and reopening the store",
              );
            }
          } finally {
            for (const { object } of pair) await object.eraseTx();
          }
        },
      );

  for (const kind of ["item", "collection"] as const)
    it(`native Monitor skips a ${kind} trashed while queued and keeps its companion after reopening`, async function () {
      runtime = await running(f);
      const owner = Zotero.getMainWindow();
      const view = paneOf(owner).libraryView;
      const library = Zotero.Libraries.userLibraryID;
      const targets: (Zotero.Item | Zotero.Collection)[] = [];
      const paths: string[] = [];
      try {
        for (const key of ["ABCK4542", "ABCK4543"]) {
          const made =
            kind === "item"
              ? await newPaper(library, key, "10.1000/" + key)
              : await newScope(library, key);
          const target = "item" in made ? made.item : made.collection;
          await target.saveTx();
          targets.push(target);
          paths.push(made.path);
        }
        subscribe();
        await whenUnreadViewSettled(undefined, "column");
        await withProgramMenus(async () => {
          const ids = targets.map((target) => target.id);
          if (kind === "item") {
            await view.selectItems(ids, { inLibraryRoot: true });
            assert.sameMembers(
              view.itemsView.getSelectedItems().map((item) => item.id),
              ids,
            );
          } else {
            const tree = view.collectionsView as typeof view.collectionsView & {
              restoreSelection(ids: string[]): Promise<unknown>;
              getSelectedCollections(asIDs: true): number[];
            };
            await tree.restoreSelection(ids.map((id) => "C" + id));
            assert.sameMembers(tree.getSelectedCollections(true), ids);
          }
          const menu = await openNativeMenu(owner, kind);
          try {
            await menu.expand(craft());
            const held = pause(f, "before-commit");
            const write = runtime.write.bind(runtime);
            // Keep the store busy with an unrelated rule of the other kind.
            const root = Zotero.URI.getLibraryPath(library);
            const first = write(
              kind === "item"
                ? {
                    collections: [
                      { path: root + "/collections/ABCK4544", monitored: true },
                    ],
                  }
                : {
                    papers: [
                      { path: root + "/items/ABCK4544", monitored: true },
                    ],
                  },
            );
            let command: Promise<void> | undefined;
            try {
              await held.entered;
              runtime.write = (change) => {
                const result = write(change);
                if ("decide" in change) command = result;
                return result;
              };
              await menu.choose(
                kind === "item"
                  ? monitorPapersLabel()
                  : getString("menu-monitor-collections", {
                      args: { count: 2 },
                    }),
              );
              await until(() => !!command, "native Monitor queued");
              targets[0].deleted = true;
              await targets[0].saveTx();
            } finally {
              runtime.write = write;
              held.release();
              await first;
            }
            await command;
          } finally {
            await menu.close();
          }
        });
        // Every row: also "not monitored" for the deleted one would be a decision.
        const rules = async () =>
          (kind === "item"
            ? await store.summaries()
            : await store.collections()
          ).map((row) => [row.path, row.monitored]);
        const expected = [[paths[1], true]];
        assert.deepEqual(await rules(), expected);
        await stopTrackerRuntime();
        runtime = await running(f);
        assert.deepEqual(await rules(), expected, "after reopening");
      } finally {
        for (const target of targets) await target.eraseTx();
      }
    });

  for (const closeAt of [
    "never",
    "opening",
    "collection",
    "load",
    "selection",
  ]) {
    it(`shows two papers in their collection, closing at ${closeAt}`, async function () {
      this.timeout(45000);
      runtime = await running(f);
      await newAnchor();
      const { collection } = await newScope(anchor!.libraryID, "ABCK5555");
      await collection.saveTx();
      anchor!.addToCollection(collection.id);
      await anchor!.saveTx();
      const { item } = await newPaper(
        anchor!.libraryID,
        "ABCDE555",
        "10.1000/navigation",
      );
      item.setCollections([collection.id]);
      await item.saveTx();
      const destination = {
        libraryID: collection.libraryID,
        libraryName: "My Library",
        collectionID: collection.id,
        itemIDs: [anchor!.id, item.id],
        label: collection.name,
      };
      const main = Zotero.getMainWindow();
      const pane = paneOf(main);
      const tabs = tabsOf(main);
      const initial = tabs.selectedID;
      const original = pane.libraryView;
      const selected = () =>
        original.itemsView.getSelectedItems().map((p) => p.id);
      const before = selected();
      const prior = original.collectionsView.getSelectedCollection()?.id;
      const open = pane.openLibraryViewForLibrary;
      pane.newLibraryTab();
      const tab = tabs.selectedID;
      let closed = false;
      try {
        const view = await pane.waitForLibraryView(tab);
        await waitForRows(view);
        await view.selectItems([anchor!.id], { inLibraryRoot: true });
        view.itemsView.selection.clearSelection();
        tabs.select(initial);
        const close = () => {
          tabs.close(tab);
          closed = true;
        };
        pane.openLibraryViewForLibrary = async (id) => {
          assert.equal(id, destination.libraryID);
          tabs.select(tab);
          const chosen = await open.call(pane, id);
          assert.strictEqual(chosen, view);
          tabs.select(initial);
          if (closeAt === "opening") close();
          return chosen;
        };
        const items = view.itemsView as LibraryTab["itemsView"] & {
          id: string;
          selectItems(ids: number[]): Promise<unknown>;
        };
        const tree = view.collectionsView;
        const choose = tree.selectCollection;
        const wait = items.waitForLoad;
        const select = items.selectItems;
        if (closeAt === "collection") {
          tree.selectCollection = async (id) => {
            const loading = choose.call(tree, id);
            close();
            return loading;
          };
        }
        if (closeAt === "load") {
          tree.selectCollection = async (id) => {
            const result = await choose.call(tree, id);
            // Arm only after the tree's own waits have finished.
            items.waitForLoad = async () => {
              const loading = wait.call(items);
              close();
              return loading;
            };
            return result;
          };
        }
        if (closeAt === "selection") {
          items.selectItems = async (ids) => {
            const selecting = select.call(items, ids);
            close();
            return selecting;
          };
        }
        try {
          assert.equal(
            await showItemInZotero(destination),
            closeAt === "never",
          );
          assert.equal(closed, closeAt !== "never");
          assert.equal(tabs.selectedID, closed ? initial : tab);
          assert.equal(
            original.collectionsView.getSelectedCollection()?.id,
            prior,
          );
          assert.deepEqual(selected(), before);
          if (!closed) {
            assert.equal(
              view.collectionsView.getSelectedCollection()?.id,
              collection.id,
            );
            assert.sameMembers(
              items.getSelectedItems().map((p) => p.id),
              destination.itemIDs,
            );
            await until(() => {
              const list =
                view.getElement(items.id) ??
                main.document.getElementById(items.id);
              return !!list && list.contains(main.document.activeElement);
            }, "keyboard focus in the selected tab's item list");
          }
        } finally {
          if (!closed) {
            tree.selectCollection = choose;
            items.waitForLoad = wait;
            items.selectItems = select;
          }
        }
      } finally {
        pane.openLibraryViewForLibrary = open;
        tabs.select(initial);
        if (!closed) tabs.close(tab);
        await item.eraseTx();
        await collection.eraseTx();
      }
    });
  }

  it("uses the returned library, and stops if that view closes while opening", async function () {
    runtime = await running(f);
    await newAnchor();
    const main = Zotero.getMainWindow();
    const pane = paneOf(main);
    const tabs = tabsOf(main);
    const initial = tabs.selectedID;
    const destination = {
      libraryID: anchor!.libraryID,
      libraryName: "My Library",
      itemIDs: [anchor!.id],
      label: "Selected fixture",
    };
    const open = pane.openLibraryViewForLibrary;
    const gates = new Set<string>();
    try {
      for (const close of ["never", "opening", "selection"]) {
        pane.newLibraryTab();
        const tab = tabs.selectedID;
        gates.add(tab);
        const view = await pane.waitForLibraryView(tab);
        await waitForRows(view);
        await view.selectItems([anchor!.id], { inLibraryRoot: true });
        view.itemsView.selection.clearSelection();
        assert.isEmpty(view.itemsView.getSelectedItems());
        let used = false;
        tabs.select(initial);
        const retire = () => {
          tabs.close(tab);
          gates.delete(tab);
        };
        const select = view.selectItems;
        if (close === "selection")
          view.selectItems = async (ids, options) => {
            const selecting = select.call(view, ids, options);
            retire();
            return selecting;
          };
        // Force a focus switch after the host has chosen its real view.
        pane.openLibraryViewForLibrary = async (id) => {
          tabs.select(tab);
          used = true;
          const chosen = await open.call(pane, id);
          assert.strictEqual(chosen, view);
          tabs.select(initial);
          if (close === "opening") retire();
          return chosen;
        };
        assert.equal(await showItemInZotero(destination), close === "never");
        assert.equal(gates.has(tab), close === "never");
        assert.isTrue(
          used,
          "the command asked the host for a live library view",
        );
        assert.equal(tabs.selectedID, close === "never" ? tab : initial);
        if (close === "never")
          assert.deepEqual(
            view.itemsView.getSelectedItems().map((item) => item.id),
            [anchor!.id],
          );
      }
    } finally {
      pane.openLibraryViewForLibrary = open;
      tabs.select(initial);
      for (const id of gates) tabs.close(id);
    }
  });

  it("decides the rows per real library tab, releases them on unload and refreshes both", async function () {
    this.timeout(45000);
    runtime = await running(f);
    await newAnchor();
    const firstScope = await newScope(anchor!.libraryID, "ABCK2222");
    await firstScope.collection.saveTx();
    anchor!.addToCollection(firstScope.collection.id);
    await anchor!.saveTx();
    const id = collectionRow(firstScope.collection);
    const other = await newScope(anchor!.libraryID, "ABCK3333");
    await other.collection.saveTx();
    const second = await newPaper(
      anchor!.libraryID,
      "ABCDE234",
      "10.1000/second-tab",
    );
    second.item.setCollections([other.collection.id]);
    await second.item.saveTx();
    await runtime.write({
      collections: [{ path: other.path, monitored: true }],
    });
    subscribe();
    const main = Zotero.getMainWindow();
    const pane = main.ZoteroPane as unknown as LibraryPane;
    const tabs = main.Zotero_Tabs as unknown as LibraryTabs;
    const original = tabs.selectedID;
    const created: string[] = [];
    const add = async () => {
      pane.newLibraryTab();
      created.push(tabs.selectedID);
      const view = await pane.waitForLibraryView(tabs.selectedID);
      await waitForRows(view);
      return view;
    };
    const seen = new Set<number>();
    const observer = Zotero.Notifier.registerObserver(
      {
        notify(event, type, ids) {
          if (event === "refresh" && type === "item")
            for (const value of ids) seen.add(Number(value));
        },
      },
      ["item"],
    );
    const badge = "[data-zotero-craft-collection-badge]";
    const row = (view: LibraryTab, key: string) =>
      view.querySelector(
        '[id="' +
          view.collectionsView.id +
          "-row-" +
          view.collectionsView.getRowIndexByID(key) +
          '"]',
      );
    // The test bundle has its own projection. Let the installed
    // bootstrap deliver the host events to the matching test hooks.
    const installed = pluginInstance()!.hooks as unknown as Record<
      string,
      unknown
    >;
    const testHooks = await import("../../src/hooks");
    const previousHooks = {
      onLibraryViewLoad: installed.onLibraryViewLoad,
      onLibraryViewUnload: installed.onLibraryViewUnload,
    };
    Object.assign(installed, {
      onLibraryViewLoad: testHooks.onLibraryViewLoad,
      onLibraryViewUnload: testHooks.onLibraryViewUnload,
    });
    try {
      const discarded = await add();
      const first = await add();
      await first.collectionsView.selectCollection(Number(id.slice(1)));
      const next = await add();
      await next.collectionsView.selectCollection(other.collection.id);
      assert.notEqual(first.tabID, next.tabID);
      assert.notEqual(first.collectionsView.id, next.collectionsView.id);
      await whenUnreadViewSettled(undefined, "collection-badges");
      stopMainWindowUi();
      const windows = Zotero.getMainWindows;
      let discardedDuringStart = false;
      const column = Zotero.ItemTreeManager;
      const install = column.registerColumn;
      const trigger = () => {
        if (discardedDuringStart) return;
        discardedDuringStart = true;
        tabs.unload(discarded.tabID);
      };
      // Notification and enumeration overlap during bootstrap. Use a real tab
      // and force the host to unload it within the synchronous startup call.
      Zotero.getMainWindows = () => {
        const list = windows.call(Zotero);
        trigger();
        return list;
      };
      column.registerColumn = (...args) => {
        trigger();
        return install.apply(column, args);
      };
      try {
        startMainWindowUi();
      } finally {
        Zotero.getMainWindows = windows;
        column.registerColumn = install;
      }
      assert.isTrue(discardedDuringStart);
      await until(
        () => !discarded.loaded || !pane.libraryViews.includes(discarded),
        "unloaded during enumeration",
      );
      assert.isNull(discarded.querySelector(badge));

      const verify = async (
        view: LibraryTab,
        key: string,
        label: string | null,
      ) => {
        await until(
          () =>
            row(view, key)?.querySelector(badge)?.getAttribute("aria-label") ===
            label,
          key + " in " + view.tabID,
        );
        assert.lengthOf(row(view, key)!.querySelectorAll(badge), 1);
      };
      await verify(
        next,
        collectionRow(other.collection),
        badgeName(true, 1, 0),
      );
      tabs.select(first.tabID);
      await verify(first, id, badgeName(false, 1, 1));
      seen.clear();
      await refreshMonitoringIndicators();
      assert.includeMembers([...seen], [anchor!.id, second.item.id]);
      const nextID = next.tabID;
      tabs.unload(nextID);
      await until(
        () => !next.loaded || !pane.libraryViews.includes(next),
        "native unload",
      );
      assert.isNull(
        next.querySelector(badge),
        "native unload released the badge",
      );

      registerLibraryViewUi(next, main);
      assert.isNull(next.querySelector(badge), "stale callback");
      // Zotero takes the old content away later. A tab loaded before that gets
      // into the content that goes, and Zotero's own list fails.
      await until(() => !next.isConnected, "the old content has gone");
      tabs.select(nextID);
      const again = await pane.waitForLibraryView(nextID);
      await waitForRows(again);
      assert.notStrictEqual(again, next);

      await verify(
        again,
        collectionRow(other.collection),
        badgeName(true, 1, 0),
      );
      stopMainWindowUi();
      for (const view of [first, next, again])
        assert.isNull(view.querySelector(badge));
      assert.isNull(
        main.document.getElementById("zotero-craft-status-column-style"),
      );
    } finally {
      Object.assign(installed, previousHooks);
      stopMainWindowUi();
      unregisterTrackingColumn();
      Zotero.Notifier.unregisterObserver(observer);
      tabs.select(original);
      for (const tab of created) tabs.close(tab);
      await second.item.eraseTx();
      await other.collection.eraseTx();
      await firstScope.collection.eraseTx();
    }
  });

  /** The row of a collection that holds the monitored anchor. */
  async function anchorRow() {
    await newAnchor();
    const { collection } = await newScope(anchor!.libraryID, "ABCK2222");
    await collection.saveTx();
    anchor!.addToCollection(collection.id);
    await anchor!.saveTx();
    return collectionRow(collection);
  }

  for (const arrival of [
    "late",
    "closed",
    "draw",
    "no column",
    "no icons",
  ] as const) {
    it(`attaches the column style and collection marks only on a ready live window: ${arrival}`, async function () {
      runtime = await running(f);
      const id = await anchorRow();
      subscribe();
      await whenUnreadViewSettled(undefined, "collection-badges");
      const [row] = await badgeRows([id], undefined, arrival);
      assert.equal(
        row.name,
        ["closed", "no icons"].includes(arrival)
          ? null
          : badgeName(false, 1, 1),
      );
    });
  }

  it("does not draw a mark again because another plugin instance took it away", async function () {
    runtime = await running(f);
    const id = await anchorRow();
    subscribe();
    await whenUnreadViewSettled(undefined, "collection-badges");
    let taken = 0;
    const { MutationObserver } = Zotero.getMainWindow();
    const [row] = await badgeRows([id], (tree) =>
      // Without an end the two would keep Zotero busy for ever.
      new MutationObserver(() => {
        const mark = tree.querySelector("[data-zotero-craft-collection-badge]");
        if (!mark || taken === 100) return;
        taken++;
        mark.removeAttribute("data-zotero-craft-collection-badge");
      }).observe(tree, { attributes: true, childList: true, subtree: true }),
    );
    assert.equal(taken, 1);
    assert.isNull(row.name);
  });

  async function runSteps(
    steps: readonly (readonly [
      string,
      () => void | Promise<unknown>,
      "held" | "current" | "observation",
    ])[],
  ) {
    const failures: string[] = [];
    for (const [stage, action, expected] of steps) {
      try {
        await action();
        await turn();
        if (expected === "current") await afterLoads(stage);
        else if (expected === "held") await assertViews(stage);
      } catch (error) {
        failures.push(stage + ": " + String(error));
      }
    }
    assert.isEmpty(failures, failures.join("\n"));
  }

  // A real Zotero process restart is the separate pre-commit check in F1.
  // These runtime restarts exercise Zotero's unloaded object cache in-process.
  for (const order of [
    "load before index",
    "index starts before load",
    "leave during load",
  ] as const) {
    it("agrees with native group data at startup: " + order, async function () {
      const group = await newGroup();
      const id = group.groupID!;
      const scope = await newScope(group.libraryID, "ABCC2222");
      await scope.collection.saveTx();
      const direct = await newPaper(
        group.libraryID,
        "ABCD2222",
        "10.1000/f1-direct",
      );
      const inherited = await newPaper(
        group.libraryID,
        "ABCD3333",
        "10.1000/f1-inherited",
      );
      inherited.item.addToCollection(scope.collection.id);
      direct.item.addToCollection(scope.collection.id);
      await direct.item.saveTx();
      await inherited.item.saveTx();
      runtime = await running(f);
      await newAnchor();
      await runtime.write({
        papers: [{ path: direct.path, monitored: true }],
        collections: [{ path: scope.path, monitored: true }],
      });
      await seed(direct.path, 1);
      await seed(inherited.path, 2);
      await whenUnreadViewSettled(undefined, "collection-badges");
      await stopTrackerRuntime();

      const { load, nativeOpen, completion } = await unloadGroup(
        group,
        direct.item,
        inherited.item,
      );
      const scan =
        order === "load before index"
          ? heldScan(Zotero.Libraries.userLibraryID)
          : undefined;
      runtime = await running(f);
      subscribe();
      let opening: Promise<void> | undefined;
      let selection: Promise<unknown> | undefined;
      let pendingRevision: number | undefined;
      await runSteps([
        [
          "startup: native items unloaded",
          async () => {
            await checkTargets(
              await recompute(store, readSummaries, papers, scopes),
            );
          },
          "held",
        ],
        [
          "open the Center while group items are unloaded",
          () => openNativeCenter("10.1000/f1-inherited"),
          "held",
        ],
        [
          "mark while group is unloaded",
          async () => {
            const revision = trackerMonitoringRevision();
            const before = scans;
            assert.isTrue(
              await runtime.mark({
                paper: direct.path,
                work: "W2",
                read: true,
              }),
            );
            assert.equal(
              trackerMonitoringRevision(),
              revision,
              "a mark alone changes no set while loading",
            );
            assert.equal(
              scans,
              before,
              "a mark alone starts no index build while loading",
            );
          },
          "held",
        ],
        [
          "startup requests the native load before it can publish an index",
          async () => {
            if (order === "load before index") return;
            await Promise.race([
              load.entered,
              whenUnreadViewSettled(undefined, "collection-badges").then(() =>
                assert.fail(
                  "the index settled before asking Zotero to load the group",
                ),
              ),
            ]);
          },
          "held",
        ],
        [
          "user opens the group through Zotero's collection tree",
          async () => {
            if (order === "leave during load") return;
            const pane = Zotero.getMainWindow().ZoteroPane;
            const tree = pane.collectionsView;
            if (!tree)
              throw new Error("Zotero's collection tree is unavailable");
            await tree.waitForLoad();
            const priorCollection = pane.getSelectedCollection(true);
            const priorLibrary = pane.getSelectedLibraryID();
            restoreSelection = () =>
              priorCollection
                ? tree.selectByID("C" + priorCollection)
                : tree.selectLibrary(priorLibrary);
            selection = tree.selectLibrary(group.libraryID);
            void selection.catch(() => undefined);
            opening = nativeOpen();
            void opening.catch(() => undefined);
          },
          "held",
        ],
        [
          "native load in progress",
          async () => {
            pendingRevision = trackerMonitoringRevision();
            if (order === "load before index") await load.entered;
          },
          "held",
        ],
        [
          "load completes or group leaves before the old completion",
          async () => {
            if (order === "leave during load")
              await Zotero.Groups.get(id)!.eraseTx();
            load.release();
            await (opening ?? completion());
            if (selection) {
              await selection;
              assert.equal(
                Zotero.getMainWindow().ZoteroPane.getSelectedLibraryID(),
                group.libraryID,
                "Zotero selected the native group",
              );
            }
            if (scan) await scan.entered;
          },
          "held",
        ],
        ["both the load and the scan settle", () => scan?.release(), "current"],
        [
          "readiness advances the revision",
          () =>
            assert.isAbove(
              trackerMonitoringRevision(),
              pendingRevision!,
              "load or removal advances monitoring readiness",
            ),
          "current",
        ],
      ]);
    });
  }

  it("agrees with native item and collection notices, including restore after a scan", async function () {
    const group = await newGroup();
    const trailing = await newGroup();
    const scope = await newScope(group.libraryID, "ABCC4444");
    const other = await newScope(group.libraryID, "ABCC5555");
    await other.collection.saveTx();
    const arrival = await newPaper(
      group.libraryID,
      "ABCD4444",
      "10.1000/f1-arrival",
    );
    const due = await newPaper(group.libraryID, "ABCD5555", "10.1000/f1-due");
    const collected = await newPaper(
      group.libraryID,
      "ABCD8888",
      "10.1000/f1-collected",
    );
    await collected.item.saveTx();
    await due.item.saveTx();
    runtime = await running(f);
    subscribe();
    await newAnchor();
    await runtime.write({
      papers: [
        { path: due.path, monitored: true },
        { path: arrival.path, monitored: true },
      ],
      collections: [{ path: scope.path, monitored: true }],
    });
    await seed(arrival.path, 2);
    await seed(collected.path, 1);
    await openNativeCenter("10.1000/f1-arrival");
    let stalePublished = false;
    let erased: Awaited<ReturnType<typeof newPaper>> | undefined;
    let stopSampling: (() => void) | undefined;
    await runSteps([
      ["absent paper and collection beside a due paper", () => {}, "current"],
      ["paper arrives after the rule", () => arrival.item.saveTx(), "current"],
      [
        "trash a directly monitored paper",
        async () => {
          arrival.item.deleted = true;
          await arrival.item.saveTx();
        },
        "current",
      ],
      [
        "restore a directly monitored paper",
        async () => {
          arrival.item.deleted = false;
          await arrival.item.saveTx();
        },
        "current",
      ],
      [
        "collection arrives after the rule",
        () =>
          Zotero.DB.executeTransaction(async () => {
            await scope.collection.save();
            collected.item.addToCollection(scope.collection.id);
            await collected.item.save();
          }),
        "current",
      ],
      [
        "move paper into the collection and remove its direct rule",
        async () => {
          arrival.item.addToCollection(scope.collection.id);
          await arrival.item.saveTx();
          await runtime.write({
            papers: [{ path: arrival.path, monitored: false }],
          });
        },
        "current",
      ],
      [
        "create a monitored paper beside a due paper",
        async () => {
          erased = await newPaper(
            group.libraryID,
            "ABCD6666",
            "10.1000/f1-erased",
          );
          await erased.item.saveTx();
          await runtime.write({
            papers: [{ path: erased.path, monitored: true }],
          });
        },
        "current",
      ],
      [
        "erase a monitored paper beside a due paper",
        () => erased!.item.eraseTx(),
        "current",
      ],
      [
        "trash the collection-only paper",
        async () => {
          arrival.item.deleted = true;
          await arrival.item.saveTx();
        },
        "current",
      ],
      [
        "restore the collection-only paper after its library has been scanned",
        async () => {
          const ids = Zotero.Libraries.getAll().map(
            ({ libraryID }) => libraryID,
          );
          assert.isBelow(
            ids.indexOf(group.libraryID),
            ids.indexOf(trailing.libraryID),
          );
          const scan = heldScan(trailing.libraryID);
          const build = rebuildTrackerLibraryIndex();
          try {
            await Promise.race([
              scan.entered,
              build.then(() => assert.fail("build bypassed the scan gate")),
            ]);
            await assertViews("held index, paper still in trash");
            arrival.item.deleted = false;
            await arrival.item.saveTx();
            stopSampling = subscribeTrackerAvailability(() => {
              const value = trackerLibraryIndex();
              stalePublished ||=
                value.kind === "value" &&
                !value.value.dois
                  .get("10.1000/f1-arrival")
                  ?.some(({ itemID }) => itemID === arrival.item.id);
            });
            await assertViews("paper restored, old scan held");
          } finally {
            scan.release();
            await build;
          }
        },
        "current",
      ],
      [
        "the overtaken build publishes no stale membership",
        () => {
          stopSampling?.();
          assert.isFalse(
            stalePublished,
            "a build overtaken by restore never publishes its missing item",
          );
        },
        "current",
      ],
      [
        "a changed DOI replaces the old membership",
        async () => {
          arrival.item.setField("DOI", "10.1000/f1-changed-doi");
          await arrival.item.saveTx();
        },
        "current",
      ],
      [
        "move the paper out of the monitored collection",
        async () => {
          arrival.item.setCollections([other.collection.id]);
          await arrival.item.saveTx();
        },
        "current",
      ],
      [
        "incidental group notice and mark rebuild nothing",
        async () => {
          const before = {
            revision: trackerMonitoringRevision(),
            scans,
            notices,
          };
          group.updateLastSyncTime();
          await group.saveTx();
          assert.isTrue(
            await runtime.mark({ paper: arrival.path, work: "W2", read: true }),
          );
          await afterLoads("after unchanged group descriptor and mark");
          assert.deepEqual(
            { revision: trackerMonitoringRevision(), scans, notices },
            before,
          );
        },
        "current",
      ],
    ]).finally(() => stopSampling?.());
  });

  it("restores a collection-only paper during production startup after its library scan", async function () {
    const hooks = await import("../../src/hooks");
    const group = await newGroup();
    const trailing = await newGroup();
    const scope = await newScope(group.libraryID, "ABCC7777");
    await scope.collection.saveTx();
    const { item, path } = await newPaper(
      group.libraryID,
      "ABCD7777",
      "10.1000/f1-start",
    );
    item.addToCollection(scope.collection.id);
    await item.saveTx();
    runtime = await running(f);
    await runtime.write({
      collections: [{ path: scope.path, monitored: true }],
    });
    await seed(path, 2);
    await whenUnreadViewSettled(undefined, "collection-badges");
    await stopTrackerRuntime();
    item.deleted = true;
    await item.saveTx();

    const scan = heldScan(trailing.libraryID);
    const scanned = scans;
    const restored = deferred();
    let startupHeld = false;
    let startupEnded = false;
    const { load } = ZoteroOpenAlexCredentialStore.prototype;
    const getPref = Zotero.Prefs.get;
    Zotero.Prefs.get = ((key, global) =>
      key === config.prefsPrefix + ".openAlexApiKey"
        ? ""
        : Reflect.apply(getPref, Zotero.Prefs, [
            key,
            global,
          ])) as typeof getPref;
    ZoteroOpenAlexCredentialStore.prototype.load = async () => {
      // If startup already began scanning, keep it in progress until the
      // native restore finishes. A startup that observes before scanning may
      // reach this initialization first.
      if (scans > scanned) {
        startupHeld = true;
        await restored.promise;
      }
      return null;
    };
    const slot = Zotero as unknown as Record<string, unknown>;
    const installed = slot[config.addonInstance];
    const instance = pluginInstance()!;
    const toolkit = Object.create(instance.data.ztoolkit);
    Object.defineProperty(toolkit, "unregisterAll", { value() {} });
    globals.addon = {
      ...instance,
      data: { ...instance.data, ztoolkit: toolkit, alive: true },
    };
    globals.ztoolkit = toolkit;
    // The installed plugin already owns the production menu IDs.
    const manager = Zotero.MenuManager;
    const registerMenu = manager.registerMenu;
    manager.registerMenu = function (definition) {
      return Reflect.apply(registerMenu, this, [
        { ...definition, menuID: definition.menuID + "-start" },
      ]);
    };
    const start = hooks.startRuntime(f.environment);
    void start.then(
      () => {
        startupEnded = true;
      },
      () => undefined,
    );
    try {
      await Promise.race([
        scan.entered,
        start.then(async () => {
          await Promise.race([
            scan.entered,
            whenUnreadViewSettled(undefined, "collection-badges"),
          ]);
          assert.isUndefined(scanGate, "startup ran the production scan");
        }),
      ]);
      item.deleted = false;
      await item.saveTx();
      if (startupHeld)
        assert.isFalse(
          startupEnded,
          "native restoration happened before startup completed",
        );
      restored.resolve();
      scan.release();
      await start;
      await whenUnreadViewSettled(undefined, "collection-badges");
      assert.include(
        getEffectiveMonitoredItems().map(identity),
        identity(item),
      );
      assert.equal(
        renderStatusCell(
          Zotero.getMainWindow().document,
          citationStatusData(item),
        ).textContent?.trim(),
        "2",
        "startup restores the collection-only column count",
      );
      await assertGroupBadge(scope.collection, 2);
    } finally {
      restored.resolve();
      scan.release();
      await start.catch(() => undefined);
      try {
        await hooks.default.onShutdown();
      } finally {
        manager.registerMenu = registerMenu;
        slot[config.addonInstance] = installed;
        ZoteroOpenAlexCredentialStore.prototype.load = load;
        Zotero.Prefs.get = getPref;
      }
    }
  });

  async function assertGroupBadge(
    collection: Zotero.Collection,
    unread: number,
    mayBePending = false,
  ) {
    const truth = await recompute(store, readSummaries, papers, scopes);
    const scope = truth.collections.find(
      (row) => row.collection.id === collection.id,
    )!;
    assert.exists(scope, "the badge belongs to the joined native collection");
    const [badge] = await badgeRows([collectionRow(scope.collection)]);
    if (
      mayBePending &&
      (badge.marked || trackerProjectionAvailability() === "updating")
    )
      return;
    assert.isFalse(badge.marked, "the group badge is current");
    assert.equal(
      badge.name,
      getString("collection-tree-monitored-unread", {
        args: { papers: 1, unread },
      }),
      "the badge shows the committed group unread count",
    );
  }

  function automaticClock() {
    const native = {
      set: globalThis.setTimeout,
      clear: globalThis.clearTimeout,
    };
    const original = {
      now: Date.now,
      set: native.set.bind(globalThis),
      clear: native.clear.bind(globalThis),
    };
    let now = original.now();
    const pending = new Map<
      ReturnType<typeof setTimeout>,
      { at: number; run: () => void }
    >();
    Date.now = () => now;
    globalThis.setTimeout = ((run: () => void, delay = 0) => {
      if (delay < 1000) return original.set(run, delay);
      const id = original.set(() => {}, 2147483647);
      pending.set(id, { at: now + delay, run });
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = (id) => {
      pending.delete(id as ReturnType<typeof setTimeout>);
      original.clear(id);
    };
    return {
      wake(within = Infinity) {
        const next = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at - now > within) return false;
        const [id, task] = next;
        pending.delete(id);
        original.clear(id);
        now = task.at;
        task.run();
        return true;
      },
      useWallTime() {
        Date.now = original.now;
      },
      restore() {
        for (const id of pending.keys()) original.clear(id);
        Date.now = original.now;
        globalThis.setTimeout = native.set;
        globalThis.clearTimeout = native.clear;
      },
    };
  }

  async function pendingRule(doi = "10.1000/pending-rule") {
    const group = await newGroup();
    const paper = await newPaper(group.libraryID, "ABCD2345", doi);
    await paper.item.saveTx();
    await whenUnreadViewSettled(undefined, "column");
    const held = await unloadGroup(group, paper.item);
    await runtime.write({ papers: [{ path: paper.path, monitored: true }] });
    assert.isTrue(Boolean(trackerMonitoringSnapshot().pending));
    return held;
  }

  async function settingsWindow() {
    const url = windowAddress("citationCenter");
    const win = Zotero.getMainWindow().openDialog(
      url,
      "",
      "chrome,dialog=no,width=440,height=220",
    ) as Window;
    await until(
      () =>
        win.document.documentURI === url &&
        win.document.readyState === "complete",
      "settings commands have a real chrome window",
    );
    return win;
  }

  it("a paper being checked keeps its arrow while it is not known which papers are monitored", async function () {
    runtime = await running(f);
    await newAnchor();
    subscribe();
    const target = { libraryID: anchor!.libraryID, key: anchor!.key };
    const kind = () => citationStatusData(anchor!).kind;
    const held = await pendingRule();
    try {
      assert.equal(kind(), "store-unavailable");
      recordCitationCheckAttempt(target);
      assert.equal(kind(), "checking");
    } finally {
      clearCitationCheckDiagnostic(target);
      held.load.release();
    }
  });

  const UNKNOWN = {
    list: true,
    column: "store-unavailable",
    mark: true,
  };
  const KNOWN = { list: false, column: "unread", mark: false };

  /** Whether the list of the open window, the column of the anchor, and the mark of a
   * monitored collection say that the set is not known. */
  async function shownWith(collection: Zotero.Collection) {
    await whenUnreadViewSettled(center, "center-sidebar");
    const [row] = await badgeRows([collectionRow(collection)]);
    return {
      list: Boolean(
        center!.document.querySelector(
          "#citation-center-paper-list [data-unread-marker]",
        ),
      ),
      column: citationStatusData(anchor!).kind,
      mark: row.marked,
    };
  }

  /** A group with one paper, in the collection that a case monitors. */
  async function groupWithScope(doi: string) {
    const group = await newGroup();
    const scope = await newScope(group.libraryID, "ACDS4567");
    await scope.collection.saveTx();
    const paper = await newPaper(group.libraryID, "ABCD4567", doi);
    paper.item.addToCollection(scope.collection.id);
    await paper.item.saveTx();
    await whenUnreadViewSettled(undefined, "column");
    const monitor = () =>
      runtime.write({ collections: [{ path: scope.path, monitored: true }] });
    return { group, paper, scope, monitor };
  }

  // Fault: a set without the group's papers shown as the known one after the failure.
  it("W-4/W-14 the list, the column and the marks stay unknown when Zotero cannot load a monitored group", async function () {
    runtime = await running(f);
    await newAnchor();
    const { group, paper, scope, monitor } = await groupWithScope(
      "10.1000/group-fails",
    );
    const { load } = await unloadGroup(group, paper.item);
    const native = group.waitForDataLoad;
    const failure = new Error("fixture native group load failed");
    const failing = gate();
    releases.push(failing.release);
    let failed: Promise<void> | undefined;
    group.waitForDataLoad = function (type) {
      if (type !== "item") return native.call(this, type);
      return (failed ??= failing.hold().then(() => {
        throw failure;
      }));
    };
    // The plugin logs a load that fails: then the failure has reached it.
    const log = Zotero.logError;
    const arrived = deferred();
    Zotero.logError = ((error: Error) => {
      if (error === failure) arrived.resolve();
      else log.call(Zotero, error);
    }) as typeof log;
    const unobserved = (when: string) => {
      assert.isUndefined(currentMonitoringObservation(), when);
      assert.isUndefined(getMonitoringProjectionHealth()?.error, when);
    };
    try {
      await monitor();
      await failing.entered;
      subscribe();
      await openNativeCenter(String(anchor!.getField("DOI")), {
        view: "citations",
      });
      assert.deepEqual(
        await shownWith(scope.collection),
        UNKNOWN,
        "while the group loads",
      );
      unobserved("while the group loads");
      failing.release();
      await arrived.promise;
      // Everything that the failure has set off is done as well.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await monitoringReconciled(createZoteroAbortController().signal);
      assert.isFalse(getMonitoringProjectionHealth()!.pending);
      assert.deepEqual(
        await shownWith(scope.collection),
        UNKNOWN,
        "after the load has failed",
      );
      unobserved("after the load has failed");
      assert.isTrue(Boolean(trackerMonitoringSnapshot().pending));
    } finally {
      Zotero.logError = log;
      load.release();
      group.waitForDataLoad = native;
    }
  });

  // Fault: an open window that keeps the set it was opened with, or a map that keeps the
  // highlights it was drawn with, until Zotero has loaded the group again.
  it("case 8 a native notice announces that the mounted set became unknown, including both maps", async function () {
    runtime = await running(f);
    await newAnchor();
    subscribe();
    const { group, paper, scope, monitor } = await groupWithScope(
      "10.1000/group-leaves",
    );
    await monitor();
    await whenUnreadViewSettled(undefined, "column");
    await openNativeCenter(paper.item.getField("DOI") as string, {
      view: "citations",
    });
    const doc = center!.document;
    const view = (name: "citations" | "citations-map" | "references-map") =>
      chooseView(doc, name);
    const maps = ["references-map", "citations-map"] as const;
    const highlighted = () =>
      Boolean(
        doc.querySelector(
          '#citation-center-map [data-map-node="W2"].map-monitored',
        ),
      ) && !doc.querySelector("#citation-center-map [data-unread-marker]");
    for (const map of maps) {
      view(map);
      await until(highlighted, `${map} shows the group's paper as monitored`);
    }
    view("citations");
    assert.deepEqual(await shownWith(scope.collection), KNOWN, "known before");

    const held = await unloadGroup(group, paper.item);
    try {
      const before = notices;
      group.updateLastSyncTime();
      await group.saveTx();
      await held.load.entered;
      await until(() => notices > before, "the notice announces the change");
      assert.isFalse(Boolean(group.getDataLoaded("item")));
      assert.deepEqual(
        await shownWith(scope.collection),
        UNKNOWN,
        "before the group is loaded",
      );
      for (const map of maps) {
        view(map);
        await whenUnreadViewSettled(center, "map");
        const shown = doc.querySelector("#citation-center-map")!;
        assert.isNotEmpty(
          shown.querySelector("[data-unread-marker]")?.textContent?.trim() ??
            "",
          `${map} says that its highlights are not complete`,
        );
        assert.notExists(shown.querySelector(".map-monitored"), map);
      }
      assert.isFalse(Boolean(group.getDataLoaded("item")));

      held.load.release();
      await held.completion();
      for (const map of maps) {
        view(map);
        await until(highlighted, `${map} recovers in the open window`);
      }
      view("citations");
      assert.deepEqual(await shownWith(scope.collection), KNOWN, "known again");
    } finally {
      held.load.release();
    }
  });

  it("case 8 pending membership has no set fields", function () {
    type Pending<T> = T extends { pending?: infer Flag }
      ? true extends Flag
        ? T
        : never
      : T extends { kind: "pending" }
        ? T
        : never;
    type Snapshot = ReturnType<typeof getEffectiveMonitoringSnapshot>;
    type PendingAnswer = Pending<Snapshot>;
    const hasOnlyDiscriminant: [PendingAnswer] extends [never]
      ? false
      : Exclude<keyof PendingAnswer, "pending" | "kind"> extends never
        ? true
        : false = true;
    assert.isTrue(hasOnlyDiscriminant);
  });

  it("case 8 mounted Monitoring, both maps and the read API distinguish pending, ready and ready empty", async function () {
    runtime = await running(f);
    await newAnchor();
    const scope = await newScope(anchor!.libraryID, "ACDS2345");
    await scope.collection.saveTx();
    anchor!.addToCollection(scope.collection.id);
    await anchor!.saveTx();
    await runtime.write({
      papers: [{ path: papers[0].path, monitored: false }],
      collections: [{ path: scope.path, monitored: true }],
    });
    subscribe();
    const held = await pendingRule();
    try {
      await openNativeCenter(String(anchor!.getField("DOI")), {
        view: "citations",
      });
      const doc = center!.document;
      const selection = () =>
        doc.documentElement!.getAttribute("data-citation-selected-key");
      const key = citationStateItemIdentity(anchor!.libraryID, anchor!.key);
      const monitoredRow = () =>
        doc.querySelector(
          `[data-citation-center-paper-key="${key}"][data-citation-center-monitored="true"]`,
        );
      const samples: string[] = [];
      const sample = (name: string, observe: () => void) => {
        try {
          observe();
        } catch (error) {
          samples.push(`${name}: ${String(error)}`);
        }
      };
      await whenUnreadViewSettled(center, "center-sidebar");
      const monitoringFilter = doc.querySelector<HTMLButtonElement>(
        "#citation-center-filter-all",
      )!;
      await until(
        () =>
          selection() === key &&
          monitoringFilter.getAttribute("aria-pressed") === "true",
        "the collection-only paper is selected with Monitoring open",
      );
      sample("the footer of the list", () => {
        const sidebar = doc.querySelector('[data-feedback-scope="sidebar"]')!;
        assert.notInclude(
          sidebar.textContent ?? "",
          getString("citation-center-open-not-monitored"),
          "it does not say so while the set is pending",
        );
      });
      sample("Monitoring", () => {
        assert.exists(
          doc.querySelector("#citation-center-paper-list [data-unread-marker]"),
        );
        assert.notExists(
          doc.querySelector(
            `[data-citation-center-paper-key="${key}"][data-citation-center-monitored]`,
          ),
          "the focused collection-only paper has no claimed membership",
        );
        const detail = doc.getElementById("citation-center-detail");
        assert.notInclude(
          detail?.textContent ?? "",
          getString("citation-center-read-only"),
          "the focused paper was never presented as unmonitored",
        );
      });
      const read = await readRows();
      sample("read API", () => {
        assert.isFalse(read.current);
        for (const row of read.rows)
          assert.equal(
            row.monitoring,
            "unknown",
            "a pending record has no membership answer",
          );
      });
      sample("column", () => {
        const cell = renderStatusCell(doc, citationStatusData(anchor!));
        assert.isTrue(
          cell.matches("[data-unread-marker]") ||
            Boolean(cell.querySelector("[data-unread-marker]")),
        );
      });
      const [badge, library] = await badgeRows([
        collectionRow(scope.collection),
        libraryRow(anchor!.libraryID),
      ]);
      sample("collection badge", () => assert.isTrue(badge.marked));
      sample("My Library", () =>
        assert.deepEqual(library, { marked: false, name: null }),
      );

      const show = (view: "citations" | "citations-map" | "references-map") =>
        chooseView(doc, view);
      for (const view of ["citations-map", "references-map"] as const) {
        show(view);
        await until(
          () =>
            Boolean(
              doc.querySelector(
                '#citation-center-map [data-map-node="W2"], #citation-center-map [data-unread-marker]',
              ),
            ),
          `${view} renders the local graph or its qualified state`,
        );
        await whenUnreadViewSettled(center, "map");
        sample(view, () => {
          const map = doc.querySelector("#citation-center-map")!;
          assert.notEqual(
            map.getAttribute("data-unread-availability"),
            "current",
          );
          assert.isNotEmpty(
            map.querySelector("[data-unread-marker]")?.textContent?.trim() ??
              "",
            "the incomplete highlights have a visible label",
          );
          assert.notExists(map.querySelector(".map-monitored, .map-unread"));
        });
      }
      show("citations");
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(center, "center-sidebar");
      await until(
        () =>
          Boolean(monitoredRow()) &&
          Boolean(doc.querySelector('[data-citation-result-entry-id$="/W2"]')),
        "the already focused paper obtains its unread list at readiness",
      );
      assert.equal(selection(), key);
      const ready = await readRows();
      assert.isTrue(ready.current);
      assert.equal(
        ready.rows.find(({ item }) => identity(item) === identity(anchor!))
          ?.monitoring,
        "collection",
      );
      for (const view of ["citations-map", "references-map"] as const) {
        show(view);
        await whenUnreadViewSettled(center, "map");
        await until(
          () =>
            Boolean(
              doc.querySelector(
                '#citation-center-map [data-map-node="W2"].map-monitored',
              ),
            ) &&
            !doc.querySelector("#citation-center-map [data-unread-marker]"),
          `${view} again highlights the monitored work`,
        );
      }
      const saved = await readSummaries();
      await runtime.write({
        papers: saved.map(({ path }) => ({ path, monitored: false })),
        collections: [{ path: scope.path, monitored: false }],
      });
      await whenUnreadViewSettled(center, "center-sidebar");
      const empty = await readRows();
      assert.isTrue(empty.current, "ready empty is still known");
      assert.isTrue(empty.rows.every((row) => row.monitoring === "none"));
      assert.equal(
        empty.rows.find(({ item }) => identity(item) === identity(anchor!))
          ?.monitoring,
        "none",
        "history is still readable after removing its only rule",
      );
      assert.notExists(monitoredRow());
      assert.isEmpty(samples, samples.join("\n"));
    } finally {
      held.load.release();
    }
  });

  it("S1 names an open paper that is not monitored in the list, and gives no reason while the set is unknown", async function () {
    runtime = await running(f);
    await newAnchor();
    await runtime.write({
      papers: [{ path: papers[0].path, monitored: false }],
    });
    subscribe();
    await openNativeCenter(String(anchor!.getField("DOI")), {
      view: "citations",
      sidebarFilter: undefined,
    });
    const doc = center!.document;
    const openName = () =>
      doc.querySelector(
        '#citation-center-paper-list .cc-open-work, #citation-center-sidebar-footer [data-pane-status="open-work"]',
      )?.textContent ?? "";
    const reason = getString("citation-center-open-not-monitored");
    const title = anchor!.getDisplayTitle();
    await until(() => openName().includes(reason), "the reason is said");
    assert.include(openName(), title);
    const held = await pendingRule();
    try {
      await whenUnreadViewSettled(center, "center-sidebar");
      assert.exists(
        doc.querySelector("#citation-center-paper-list [data-unread-marker]"),
      );
      assert.notInclude(openName(), reason, "nobody knows it now");
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(center, "center-sidebar");
      await until(() => openName().includes(reason), "it is known again");
    } finally {
      held.load.release();
    }
  });

  for (const history of ["stored", "first check"] as const) {
    it(`S2 ${history === "first check" ? "guard " : ""}a refused refresh settles after two monitoring publications: ${history}`, async function () {
      runtime = await running(f);
      await newAnchor();
      const group = await newGroup();
      const b = await newPaper(
        group.libraryID,
        "ABCD2346",
        "10.1000/refused-refresh",
      );
      await b.item.saveTx();
      await runtime.write({
        papers: [
          {
            path: b.path,
            monitored: true,
            coverage: supported(
              String(b.item.getField("DOI")),
              "W9002",
              day(1),
            ),
          },
        ],
      });
      if (history === "stored") await seed(b.path, 1, "W9002");
      subscribe();
      let relationshipReads = 0;
      const requests: string[] = [];
      const restore = await fakeCitingService(f, () => [citingWork("W1")]);
      const respond = Zotero.HTTP.request;
      Zotero.HTTP.request = (async (...args: Parameters<typeof respond>) => {
        if (fromPlugin(args[1])) requests.push(decodeURIComponent(args[1]));
        return respond(...args);
      }) as typeof respond;
      let lock: ReturnType<typeof holdCoordinatorTurn> | undefined;
      let menu: Awaited<ReturnType<typeof registerFixtureItemMenu>> | undefined;
      try {
        await openNativeCenter(
          String(b.item.getField("DOI")),
          { focusedItem: b.item, view: "citations" },
          () => relationshipReads++,
        );
        const win = center!;
        const doc = win.document;
        const refresh = () =>
          doc.querySelector<HTMLButtonElement>("[data-center-refresh]")!;
        const detail = () => doc.getElementById("citation-center-paper-detail");
        const unread = () =>
          doc.querySelector('[data-citation-result-entry-id$="/W2"]');
        const currentUnread = () =>
          detail()?.getAttribute("data-unread-availability") === "current" &&
          reminderBadges(win, unread()).includes("unread");
        await whenUnreadViewSettled(win, "center-detail");
        await until(
          () =>
            refresh()?.disabled === false &&
            (history === "stored"
              ? currentUnread()
              : Boolean(
                  doc
                    .getElementById("citation-center-detail")
                    ?.textContent?.includes(
                      getString("monitor-citation-details-unavailable"),
                    ),
                )),
          "the focused paper is ready for its refresh",
        );
        const before = (await readSummaries()).find(
          ({ path }) => path === b.path,
        )!;
        assert.equal(Boolean(before.lastCheck), history === "stored");
        lock = holdCoordinatorTurn(b.item);
        menu = await registerFixtureItemMenu();
        refresh().click();
        await lock.queued;
        await runtime.write({
          papers: [{ path: papers[0].path, monitored: false }],
        });
        await whenUnreadViewSettled(undefined, "column");
        menu.select(b.item);
        menu.paperAction("stop").command();
        await until(() => {
          const monitoring = getEffectiveMonitoringSnapshot();
          return (
            !monitoring.pending &&
            !monitoring.items.some((item) => item.id === b.item.id)
          );
        }, "the second monitoring publication stops B before its turn");
        await whenUnreadViewSettled(undefined, "column");
        if (history === "stored")
          await until(
            () =>
              detail()?.getAttribute("data-unread-availability") ===
                "updating" && Boolean(unread()),
            "the later write keeps B's displayed cards, updating, while its refresh waits",
          );
        await lock.unlock();
        await until(
          () => refresh()?.disabled === false,
          "the refused refresh ends",
        );
        await whenUnreadViewSettled(win, "center-detail");
        assert.deepEqual(
          { requests, relationshipReads },
          { requests: [], relationshipReads: 0 },
          "a refused refresh makes no citation or relationship request",
        );
        assert.deepEqual(
          (await readSummaries()).find(({ path }) => path === b.path),
          { ...before, monitored: false },
          "the refusal changes no stored history",
        );
        if (history === "stored") {
          await until(
            currentUnread,
            "the refused refresh restores the stored unread list as current",
          );
          assert.equal(
            doc.documentElement!.getAttribute("data-citation-selected-key"),
            citationStateItemIdentity(b.item.libraryID, b.item.key),
          );
        }
      } finally {
        await lock?.dispose();
        menu?.dispose();
        restore();
      }
    });
  }

  it("S1 a batched Monitoring list withdraws membership without rebuilding unchanged titles", async function () {
    const group = await newGroup();
    const refs: { item: Zotero.Item; path: ObjectPath }[] = [];
    // One more than the batch size, plus the selected anchor.
    for (let i = 0; i < 51; i++) {
      const suffix = "23456789"[Math.floor(i / 8)] + "23456789"[i % 8];
      const paper = await newPaper(
        group.libraryID,
        "ABCD22" + suffix,
        `10.1000/s1-batch-${i}`,
      );
      await paper.item.saveTx({ skipNotifier: true });
      refs.push(paper);
    }
    runtime = await running(f);
    await newAnchor();
    await runtime.write({
      papers: refs.map(({ item, path }, i) => ({
        path,
        monitored: true,
        coverage: supported(
          String(item.getField("DOI")),
          `W${9100 + i}`,
          day(1),
        ),
      })),
    });
    subscribe();
    await openNativeCenter(String(anchor!.getField("DOI")), {
      view: "citations",
      sidebarFilter: "monitored",
    });
    const doc = center!.document;
    const list = doc.getElementById("citation-center-paper-list")!;
    const keys = [anchor!, ...refs.map(({ item }) => item)].map((item) =>
      citationStateItemIdentity(item.libraryID, item.key),
    );
    const membership = "data-citation-center-monitored";
    const row = (key: string) =>
      list.querySelector(`[data-citation-center-paper-key="${key}"]`);
    const heading = (key: string) =>
      row(key)?.querySelector("[data-citation-center-paper-title]");
    await whenUnreadViewSettled(center, "center-sidebar");
    await until(
      () =>
        keys.every(
          (key) =>
            row(key)?.getAttribute(membership) === "true" &&
            Boolean(heading(key)?.childNodes.length),
        ),
      "all 52 monitored rows have been painted",
    );
    const titles = new Map(
      keys.map((key) => [
        key,
        {
          heading: heading(key)!,
          children: [...heading(key)!.childNodes],
          text: heading(key)!.textContent,
        },
      ]),
    );
    const sameTitle = (key: string) => {
      const original = titles.get(key)!;
      const current = heading(key);
      return (
        current === original.heading &&
        current.textContent === original.text &&
        current.childNodes.length === original.children.length &&
        original.children.every((node, i) => node === current.childNodes[i])
      );
    };
    let replacedChildren = 0;
    const observer: MutationObserver = new center!.MutationObserver(
      (records: MutationRecord[]) => {
        replacedChildren += records.reduce(
          (count, record) => count + record.removedNodes.length,
          0,
        );
      },
    );
    for (const title of titles.values())
      observer.observe(title.heading, { childList: true });
    let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
    try {
      held = await pendingRule("");
      await whenUnreadViewSettled(center, "center-sidebar");
      assert.exists(list.querySelector("[data-unread-marker]"));
      for (const key of keys) {
        assert.exists(
          row(key),
          "the previously displayed rows remain while the list is unknown",
        );
        assert.isFalse(
          row(key)!.hasAttribute(membership),
          "no retained row claims membership while unknown",
        );
      }
      const pendingRebuilt = keys.filter((key) => !sameTitle(key));
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(center, "center-sidebar");
      await until(
        () =>
          keys.every((key) => row(key)?.getAttribute(membership) === "true") &&
          !list.querySelector("[data-unread-marker]"),
        "all rows regain their membership from the ready set",
      );
      const readyRebuilt = keys.filter((key) => !sameTitle(key));
      replacedChildren += observer
        .takeRecords()
        .reduce((count, record) => count + record.removedNodes.length, 0);
      assert.deepEqual(
        { pendingRebuilt, readyRebuilt, replacedChildren },
        { pendingRebuilt: [], readyRebuilt: [], replacedChildren: 0 },
        "unchanged titles retain their DOM children through withdrawal and recovery",
      );
    } finally {
      observer.disconnect();
      held?.load.release();
    }
  });

  for (const order of [
    "stop",
    "pass pending",
    "Check All pending",
    "Check All after A",
    "single Center refresh pending",
    "single Center refresh stopped",
    "Check All stopped",
  ] as const) {
    it(`case 9 ${order === "Check All stopped" ? "guard " : ""}checks membership after B's coordinator wait: ${order}`, async function () {
      runtime = await running(f);
      await newAnchor();
      const group = await newGroup();
      const b = await newPaper(group.libraryID, "ABCC2534", "10.1000/s2-b");
      await b.item.saveTx();
      await runtime.write({ papers: [{ path: b.path, monitored: true }] });
      await seed(b.path, 1, "W9002");
      subscribe();
      const checkAll = order.includes("Check All");
      const inCenter = order.includes("Center") || checkAll;
      const stopped = order === "stop" || order.endsWith("stopped");
      let relationshipReads = 0;
      if (inCenter)
        await openNativeCenter(
          String(b.item.getField("DOI")),
          {
            focusedItem: checkAll ? anchor : b.item,
            view: "citations",
          },
          () => relationshipReads++,
        );
      await whenUnreadViewSettled(center, "center-sidebar");
      const sent: { seed: string; pending: boolean }[] = [];
      const restore = await fakeCitingService(f, (seed) => {
        sent.push({
          seed,
          pending: trackerMonitoringPeek().complete === false,
        });
        return [citingWork("W1"), citingWork("W3")];
      });
      const aEntered = deferred();
      const releaseA = deferred();
      if (order === "Check All after A") {
        const respond = Zotero.HTTP.request;
        Zotero.HTTP.request = (async (...args: Parameters<typeof respond>) => {
          if (decodeURIComponent(args[1]).includes("filter=cites:W9001")) {
            aEntered.resolve();
            await releaseA.promise;
          }
          return respond(...args);
        }) as typeof respond;
      }
      const summary = async (path: ObjectPath) =>
        (await readSummaries()).find((paper) => paper.path === path);
      const beforeA = await summary(papers[0].path);
      const beforeB = await summary(b.path);
      const refresh = () =>
        center?.document.querySelector<HTMLButtonElement>(
          checkAll ? "#citation-center-refresh-all" : "[data-center-refresh]",
        );
      if (inCenter)
        await until(
          () => refresh()?.disabled === false,
          "the native Center offers the check before B waits",
        );
      const button = refresh();
      const lock = holdCoordinatorTurn(b.item);
      const clock = order === "pass pending" ? automaticClock() : undefined;
      clock?.useWallTime();
      let pass: Promise<unknown> | undefined;
      let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
      let menu: Awaited<ReturnType<typeof registerFixtureItemMenu>> | undefined;
      try {
        const relationshipsBefore = relationshipReads;
        if (button) button.click();
        else {
          Zotero.Prefs.set(preferences[0], "automatic", true);
          if (order === "pass pending") startAutomaticCitationChecks();
          pass = runAutomaticCitationCheck(true, [
            automaticCheckTargetId(b.item.libraryID, b.item.key),
          ]);
        }
        if (order === "Check All after A") {
          // A batch can reserve B before A or reserve each paper just before
          // it starts. Either way A must be admitted before this mutation.
          await Promise.race([lock.queued, aEntered.promise]);
          await lock.unlock();
          await aEntered.promise;
        } else {
          await Promise.race([
            lock.queued,
            pass?.then(() =>
              assert.fail("B must reach its coordinator wait"),
            ) ?? new Promise<void>(() => {}),
          ]);
        }
        if (stopped) {
          menu = await registerFixtureItemMenu();
          menu.select(b.item);
          menu.paperAction("stop").command();
          await until(
            () =>
              !getEffectiveMonitoredItems().some(
                (item) => item.id === b.item.id,
              ),
            "the menu Stop publishes B's removal",
          );
          await whenUnreadViewSettled(undefined, "column");
          assert.notInclude(
            getEffectiveMonitoredItems().map(identity),
            identity(b.item),
            "the real Stop command published before B was released",
          );
        } else held = await pendingRule();
        await lock.unlock();
        releaseA.resolve();

        if (order === "single Center refresh stopped") {
          await until(
            () => refresh()?.disabled === false,
            "the refused single refresh ends",
          );
          await whenUnreadViewSettled(center, "center-sidebar");
          assert.deepEqual(
            { sent, relationshipReads },
            { sent: [], relationshipReads: relationshipsBefore },
            "a stopped single refresh ends without any citation or relationship request",
          );
          assert.deepEqual(await summary(b.path), {
            ...beforeB,
            monitored: false,
          });
        } else if (order === "Check All stopped") {
          await until(
            () =>
              button?.getAttribute("aria-label") ===
              getString("citation-center-refresh-all"),
            "Check All finishes after the Stop",
          );
          assert.deepEqual(
            sent,
            [{ seed: "W9001", pending: false }],
            "Check All checks A and leaves stopped B out",
          );
          assert.notDeepEqual(await summary(papers[0].path), beforeA);
          assert.deepEqual(
            await summary(b.path),
            { ...beforeB, monitored: false },
            "nothing is recorded for stopped B",
          );
        } else if (checkAll) {
          await until(
            () =>
              button?.getAttribute("aria-label") ===
              getString("citation-center-refresh-all"),
            "Check All finishes while the load is still held",
          );
          const footer = [
            ...center!.document.querySelectorAll(
              '[data-feedback-scope="sidebar"] .cc-pane-message',
            ),
          ].at(-1);
          const fetchedA = sent.some(({ seed }) => seed === "W9001");
          if (order === "Check All after A")
            assert.isTrue(fetchedA, "A's admitted fetch can finish");
          assert.deepEqual(
            await summary(b.path),
            beforeB,
            "Check All records nothing for pending B",
          );
          assert.isFalse(
            sent.some(({ seed }) => seed === "W9002"),
            "Check All stops at unknown membership",
          );
          if (fetchedA)
            assert.notDeepEqual(
              await summary(papers[0].path),
              beforeA,
              "the fetched result for A was committed",
            );
          assert.include(
            footer?.textContent?.match(/\d+/g) ?? [],
            fetchedA ? "1" : "2",
            "Check All names how many papers were not checked",
          );
        } else {
          if (order === "stop") await pass;
          else await turn();
          assert.deepEqual(
            sent,
            [],
            "B must not be requested before membership is known and still monitored",
          );
          const afterB = await summary(b.path);
          assert.deepEqual(
            afterB?.lastCheck,
            beforeB?.lastCheck,
            "B's last check stays untouched",
          );
          assert.equal(
            afterB?.unreadCount,
            beforeB?.unreadCount,
            "B's unread history stays untouched",
          );
        }

        if (held) {
          held.load.release();
          await held.completion();
          await whenUnreadViewSettled(center, "center-sidebar");
        }
        if (
          order === "pass pending" ||
          order === "single Center refresh pending"
        ) {
          await until(
            () => sent.some(({ seed }) => seed === "W9002"),
            "the original request resumes at readiness",
            clock
              ? async () => {
                  // Readiness can arrive before the pass has armed its wake.
                  // Keep driving only prompt timers as they become available.
                  if (clock.wake(15000)) await turn();
                }
              : undefined,
          );
          await pass;
          await whenUnreadViewSettled(center, "center-sidebar");
          assert.deepEqual(
            sent.filter(({ seed }) => seed === "W9002"),
            [{ seed: "W9002", pending: false }],
          );
        }
      } finally {
        releaseA.resolve();
        held?.load.release();
        await held?.completion();
        await lock.dispose();
        await Promise.allSettled([pass]);
        await stopAutomaticCitationChecks();
        clock?.restore();
        menu?.dispose();
        restore();
      }
    });
  }

  for (const change of ["pending", "stopped"] as const) {
    it(`S2 preserves the unavailable paper's retry before membership admission: ${change}`, async function () {
      runtime = await running(f);
      await newAnchor();
      const group = await newGroup();
      const b = await newPaper(
        group.libraryID,
        "ABCD2346",
        "10.1000/s2-unavailable",
      );
      const c = await newPaper(group.libraryID, "ABCD2347", "10.1000/s2-rest");
      await b.item.saveTx();
      await c.item.saveTx();
      await runtime.write({
        papers: [b, c].map(({ path }) => ({ path, monitored: true })),
      });
      await seed(b.path, 1, "W9002");
      await seed(c.path, 0, "W9003", true);
      await runtime.write({
        papers: [
          {
            path: b.path,
            coverage: {
              source: "openalex",
              identifier: String(b.item.getField("DOI")),
              status: "temporarily-unavailable",
              reason: "openalex-not-found",
              assessedAt: new Date().toISOString(),
              nextRecheckAt: new Date(Date.now() + 86400000).toISOString(),
            },
          },
        ],
      });
      subscribe();
      const ids = [anchor!, b.item, c.item].map((item) =>
        automaticCheckTargetId(item.libraryID, item.key),
      );
      const retry = recordAutomaticCheckFailure(
        emptyAutomaticCheckRecoveryState(),
        ids[1],
        "server",
        Date.now() - 3600000,
      );
      const recovery = () =>
        parseAutomaticCheckRecoveryState(
          String(Zotero.Prefs.get(preferences[1], true) ?? ""),
        ).pending[ids[1]];
      Zotero.Prefs.set(
        preferences[1],
        serializeAutomaticCheckRecoveryState(retry),
        true,
      );
      Zotero.Prefs.set(preferences[5], "", true);
      Zotero.Prefs.set(preferences[0], "automatic", true);
      const entered = deferred();
      const release = deferred();
      const requests: string[] = [];
      const restore = await fakeCitingService(f, (seed) => {
        requests.push(seed);
        return [citingWork("W1")];
      });
      const respond = Zotero.HTTP.request;
      Zotero.HTTP.request = (async (...args: Parameters<typeof respond>) => {
        if (decodeURIComponent(args[1]).includes("filter=cites:W9001")) {
          entered.resolve();
          await release.promise;
        }
        return respond(...args);
      }) as typeof respond;
      const clock = automaticClock();
      clock.useWallTime();
      const pass = runAutomaticCitationCheck(true, ids);
      let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
      const menu = await registerFixtureItemMenu();
      try {
        await Promise.race([
          entered.promise,
          pass.then(() => assert.fail("A starts before B is considered")),
        ]);
        assert.deepEqual(recovery(), retry.pending[ids[1]]);
        if (change === "pending") held = await pendingRule("");
        else {
          menu.select(b.item);
          menu.paperAction("stop").command();
          await until(
            () =>
              !getEffectiveMonitoredItems().some(
                (item) => item.id === b.item.id,
              ),
            "Stop publishes while A is held",
          );
        }
        const beforeB = (await readSummaries()).find(
          ({ path }) => path === b.path,
        );
        const beforeRetry = recovery();
        assert.exists(
          beforeRetry,
          "B still has its retry immediately before A finishes",
        );
        release.resolve();
        await pass;
        assert.deepEqual(
          recovery(),
          beforeRetry,
          "the pass may change no retry for unavailable B before membership admission",
        );
        assert.deepEqual(
          (await readSummaries()).find(({ path }) => path === b.path),
          beforeB,
          "the pass records nothing for unavailable B",
        );
        assert.deepEqual(
          requests,
          change === "pending" ? ["W9001"] : ["W9001", "W9003"],
          "the remainder waits while membership is unknown",
        );
        if (held) {
          held.load.release();
          await held.completion();
          await whenUnreadViewSettled(undefined, "column");
          await until(
            () => requests.includes("W9003"),
            "the original remainder resumes at readiness",
            async () => {
              if (clock.wake(15000)) await turn();
            },
          );
          assert.deepEqual(requests, ["W9001", "W9003"]);
        }
      } finally {
        release.resolve();
        held?.load.release();
        await held?.completion();
        await Promise.allSettled([pass]);
        await stopAutomaticCitationChecks();
        clock.restore();
        menu.dispose();
        restore();
      }
    });
  }

  for (const cause of ["request pause", "pending membership"] as const) {
    it(`case 9 guard continues an admitted paper only as permitted: ${cause}`, async function () {
      runtime = await running(f);
      await newAnchor();
      subscribe();
      Zotero.Prefs.set(preferences[0], "automatic", true);
      const restore = await fakeCitingService(f, () => []);
      const request = Zotero.HTTP.request;
      const firstPage = deferred();
      const release = deferred();
      const cursors: string[] = [];
      Zotero.HTTP.request = (async (_method, url) => {
        const query = new URL(url).searchParams;
        assert.equal(query.get("filter"), "cites:W9001");
        cursors.push(query.get("cursor")!);
        const first = cursors.length === 1;
        if (first) {
          firstPage.resolve();
          await release.promise;
        }
        return {
          response: {
            results: [citingWork(first ? "W1" : "W2")],
            meta: { count: 2, next_cursor: first ? "s2-next" : null },
          },
        } as XMLHttpRequest;
      }) as typeof request;
      const pass = runAutomaticCitationCheck(true, [
        automaticCheckTargetId(anchor!.libraryID, anchor!.key),
      ]);
      let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
      try {
        await Promise.race([
          firstPage.promise,
          pass.then(() => assert.fail("A must start its first page")),
        ]);
        if (cause === "pending membership") held = await pendingRule();
        else
          storeAutomaticCheckPause({
            kind: "rate-limit",
            until: Date.now() + 60000,
          });
        release.resolve();
        await pass;
        assert.deepEqual(
          cursors,
          cause === "pending membership" ? ["*", "s2-next"] : ["*"],
        );
      } finally {
        held?.load.release();
        release.resolve();
        await Promise.allSettled([pass]);
        await held?.completion();
        Zotero.HTTP.request = request;
        restore();
      }
    });
  }

  it("case 10 a Check Now waiting for readiness also survives an active pass", async function () {
    runtime = await running(f);
    await newAnchor();
    subscribe();
    Zotero.Prefs.set(preferences[0], "manual", true);
    Zotero.Prefs.set(preferences[5], "", true);
    startAutomaticCitationChecks();
    const original = Zotero.HTTP.request;
    const first = deferred();
    const release = deferred();
    const failure = new OpenAlexRequestError("authentication", 401);
    let requests = 0;
    const restore = await fakeCitingService(f, () => [citingWork("W1")]);
    const respond = Zotero.HTTP.request;
    Zotero.HTTP.request = (async (...args: Parameters<typeof respond>) => {
      if (!fromPlugin(args[1])) return respond(...args);
      if (++requests > 1) throw failure;
      first.resolve();
      await release.promise;
      return respond(...args);
    }) as typeof original;
    const win = await settingsWindow();
    const alerts = observeCommandAlerts();
    const active = runAutomaticCitationCheck(true, [
      automaticCheckTargetId(anchor!.libraryID, anchor!.key),
    ]);
    let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
    try {
      await Promise.race([
        first.promise,
        active.then(() => assert.fail("the active pass fetches A")),
      ]);
      held = await pendingRule();
      storeAutomaticCheckPause({
        kind: "rate-limit",
        until: Date.now() + 60000,
      });
      const button = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "button",
      ) as HTMLButtonElement;
      button.id = "zoterocraft-run-now";
      win.document.getElementById("citation-center-host")!.append(button);
      registerPrefsScripts(win);
      button.dispatchEvent(new win.Event("command"));
      await until(() => !button.disabled, "the waiting click yields control");
      assert.equal(
        requests,
        1,
        "the waiting click has not started during loading",
      );
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(undefined, "column");
      assert.equal(
        requests,
        1,
        "readiness does not run the click alongside the admitted pass",
      );
      release.resolve();
      await active;
      await until(
        () =>
          alerts.messages.some((text) =>
            text.includes(openAlexErrorMessage(failure)),
          ),
        "the original click receives its direct failure after both holds",
      );
      assert.equal(requests, 2);
    } finally {
      release.resolve();
      held?.load.release();
      await Promise.allSettled([active, held?.completion()]);
      await stopAutomaticCitationChecks();
      alerts.dispose();
      win.close();
      restore();
      Zotero.HTTP.request = original;
    }
  });

  it("S3 guard a resumed Check Now suspended again reports its final failure once", async function () {
    runtime = await running(f);
    await newAnchor();
    const group = await newGroup();
    const b = await newPaper(group.libraryID, "ABCD2346", "10.1000/s3-rest");
    await b.item.saveTx();
    await runtime.write({ papers: [{ path: b.path, monitored: true }] });
    await seed(b.path, 0, "W9002", true);
    subscribe();
    Zotero.Prefs.set(preferences[0], "manual", true);
    Zotero.Prefs.set(preferences[5], "", true);
    const firstLoad = await pendingRule("");
    let secondLoad: Awaited<ReturnType<typeof pendingRule>> | undefined;
    const failure = new OpenAlexRequestError("authentication", 401);
    const requests: string[] = [];
    const restore = await fakeCitingService(f, (seed) => {
      requests.push(seed);
      if (seed === "W9002") throw failure;
      return [citingWork("W1")];
    });
    const lock = holdCoordinatorTurn(b.item);
    const win = await settingsWindow();
    const alerts = observeCommandAlerts();
    const reports = () =>
      alerts.messages.filter((text) =>
        text.includes(openAlexErrorMessage(failure)),
      );
    try {
      const button = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "button",
      ) as HTMLButtonElement;
      button.id = "zoterocraft-run-now";
      win.document.getElementById("citation-center-host")!.append(button);
      registerPrefsScripts(win);
      button.dispatchEvent(new win.Event("command"));
      await until(
        () => !button.disabled,
        "the first pending click yields control",
      );
      assert.isEmpty(requests);
      firstLoad.load.release();
      await firstLoad.completion();
      await lock.queued;
      assert.deepEqual(
        requests,
        ["W9001"],
        "the resumed click fetched A before waiting for B",
      );
      secondLoad = await pendingRule("");
      await lock.unlock();
      await turn();
      assert.deepEqual(
        requests,
        ["W9001"],
        "the resumed click suspends again without requesting B",
      );
      assert.isEmpty(reports());
      secondLoad.load.release();
      await secondLoad.completion();
      await until(
        () => reports().length > 0,
        "the twice-suspended Check Now reports its final failure",
      );
      await turn();
      await until(() => !alerts.opening, "the reporting dialogs have settled");
      assert.lengthOf(
        reports(),
        1,
        "the same waiting click gets exactly one failure report",
      );
      assert.deepEqual(requests, ["W9001", "W9002"]);
    } finally {
      firstLoad.load.release();
      secondLoad?.load.release();
      await Promise.allSettled([
        firstLoad.completion(),
        secondLoad?.completion(),
      ]);
      await lock.dispose();
      await stopAutomaticCitationChecks();
      alerts.dispose();
      win.close();
      restore();
    }
  });

  it("S3 stopping between papers discards the remainder even when membership becomes pending", async function () {
    runtime = await running(f);
    await newAnchor();
    const group = await newGroup();
    const b = await newPaper(
      group.libraryID,
      "ABCD2346",
      "10.1000/stopped-remainder",
    );
    await b.item.saveTx();
    await runtime.write({ papers: [{ path: b.path, monitored: true }] });
    await seed(b.path, 0, "W9002", true);
    subscribe();
    // No ordinary periodic pass can account for an attempt after restart.
    Zotero.Prefs.set(preferences[0], "manual", true);
    Zotero.Prefs.set(preferences[1], "", true);
    Zotero.Prefs.set(preferences[5], "", true);
    const requests: string[] = [];
    const restore = await fakeCitingService(f, (seed) => {
      requests.push(seed);
      return [citingWork("W1")];
    });
    const aPath = papers[0].path;
    const beforeA = (await readSummaries()).find(
      ({ path }) => path === aPath,
    )?.lastCheck;
    const beforeB = (await readSummaries()).find(
      ({ path }) => path === b.path,
    )?.lastCheck;
    const gap = deferred();
    const nativeSet = globalThis.setTimeout;
    const nativeClear = globalThis.clearTimeout;
    let releaseGap: (() => void) | undefined;
    // Hold the scheduler's request-gap timer only once A has actually
    // committed. Stopping during A's HTTP request would test another path.
    globalThis.setTimeout = ((
      callback: () => void,
      delay = 0,
      ...args: unknown[]
    ) => {
      const a =
        !releaseGap && delay === 300 && requests.length === 1
          ? runtime.projection.summary(aPath)
          : undefined;
      if (
        a?.kind === "value" &&
        JSON.stringify(a.value?.lastCheck) !== JSON.stringify(beforeA)
      ) {
        const handle = nativeSet.call(globalThis, () => {}, 2147483647);
        let released = false;
        releaseGap = () => {
          if (released) return;
          released = true;
          nativeClear.call(globalThis, handle);
          callback();
        };
        gap.resolve();
        return handle;
      }
      return Reflect.apply(nativeSet, globalThis, [callback, delay, ...args]);
    }) as typeof setTimeout;
    const ids = [anchor!, b.item].map((item) =>
      automaticCheckTargetId(item.libraryID, item.key),
    );
    const pass = runAutomaticCitationCheck(true, ids);
    let held: Awaited<ReturnType<typeof pendingRule>> | undefined;
    try {
      await Promise.race([
        gap.promise,
        pass.then(() =>
          assert.fail("A commits and the pass enters the gap before B"),
        ),
      ]);
      globalThis.setTimeout = nativeSet;
      assert.deepEqual(requests, ["W9001"]);
      held = await pendingRule("");
      const stopping = stopAutomaticCitationChecks();
      releaseGap!();
      await stopping;
      await pass;
      assert.deepEqual(requests, ["W9001"]);
      // Admission records this preference synchronously, before requesting
      // any paper. Reset it to distinguish a leaked waiting pass even if
      // its HTTP request has not yet started.
      Zotero.Prefs.set(preferences[2], "", true);
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(undefined, "column");
      await until(
        () => !trackerMonitoringSnapshot().pending,
        "the group is ready before the later scheduler start",
      );
      startAutomaticCitationChecks();
      assert.equal(
        Zotero.Prefs.get(preferences[2], true),
        "",
        "a stopped pass must not make a new attempt when the scheduler starts after readiness",
      );
      assert.deepEqual(requests, ["W9001"]);
      assert.deepEqual(
        (await readSummaries()).find(({ path }) => path === b.path)?.lastCheck,
        beforeB,
      );
    } finally {
      globalThis.setTimeout = nativeSet;
      releaseGap?.();
      held?.load.release();
      await Promise.allSettled([pass, held?.completion()]);
      await stopAutomaticCitationChecks();
      restore();
    }
  });

  it("case 12 reports how many stopped papers stay monitored through collections", async function () {
    const group = await newGroup();
    const scope = await newScope(group.libraryID, "ABCC2222");
    await scope.collection.saveTx();
    const a = await newPaper(group.libraryID, "ABCD2222", "10.1000/s5-a");
    const b = await newPaper(group.libraryID, "ABCD3333", "10.1000/s5-b");
    b.item.addToCollection(scope.collection.id);
    await a.item.saveTx();
    await b.item.saveTx();
    runtime = await running(f);
    await runtime.write({
      papers: [a, b].map(({ path }) => ({ path, monitored: true })),
      collections: [{ path: scope.path, monitored: true }],
    });
    const messages: string[] = [];
    const original = globals.ztoolkit;
    const toolkit = Object.create(original as object);
    Object.defineProperty(toolkit, "ProgressWindow", {
      value: class {
        createLine({ text }: { text: string }) {
          messages.push(text);
          return this;
        }
        show() {}
      },
    });
    globals.ztoolkit = toolkit;
    const menu = await registerFixtureItemMenu();
    try {
      menu.select(a.item, b.item);
      const stop = menu.paperAction("stop");
      assert.isTrue(stop.visible && stop.enabled);
      stop.command();
      await until(
        () => messages.length > 0,
        "Stop publishes its completion message",
      );
      assert.deepEqual(
        (await readSummaries()).filter(({ monitored }) => monitored),
        [],
        "both direct rules were removed",
      );
      assert.sameMembers(getEffectiveMonitoredItems().map(identity), [
        identity(b.item),
      ]);
      assert.sameMembers(
        messages.join(" ").match(/\d+/g) ?? [],
        ["2", "1"],
        "the message counts both direct stops and the one paper still covered",
      );
    } finally {
      menu.dispose();
      globals.ztoolkit = original;
    }
  });

  for (const change of [
    "empty leaf",
    "empty subtree",
    "paper without DOI",
    "rename leaf",
    "rename ancestor",
    "move leaf",
    "trash and restore",
  ] as const) {
    const unchanged =
      change === "empty leaf" ||
      change === "empty subtree" ||
      change === "paper without DOI";
    it(`case 13 ${!unchanged && change !== "trash and restore" ? "guard " : ""}collection notice: ${change}`, async function () {
      const group = await newGroup();
      const root = (await newScope(group.libraryID, "ABCC2222")).collection;
      const leaf = (await newScope(group.libraryID, "ABCC3333")).collection;
      const destination = (await newScope(group.libraryID, "ABCC4444"))
        .collection;
      await root.saveTx();
      await destination.saveTx();
      if (change === "empty subtree" || change === "rename ancestor")
        leaf.parentKey = root.key;
      await leaf.saveTx();
      const doi = change === "paper without DOI" ? "" : "10.1000/s6-indexed";
      let paper: Awaited<ReturnType<typeof newPaper>> | undefined;
      if (change !== "empty leaf" && change !== "empty subtree") {
        paper = await newPaper(group.libraryID, "ABCD2222", doi);
        paper.item.addToCollection(leaf.id);
        await paper.item.saveTx();
      }
      runtime = await running(f);
      await whenUnreadViewSettled(undefined, "column");
      const before = trackerLibraryIndex();
      assert.equal(before.kind, "value");
      if (paper && before.kind === "value")
        assert.include(
          [...(before.value.collections.get(leaf.id) ?? [])],
          paper.path,
        );
      const count = scans;
      const observed: string[] = [];
      const stop = subscribeTrackerAvailability(() =>
        observed.push(trackerLibraryIndex().kind),
      );
      const paths = () => {
        const current = trackerLibraryIndex();
        assert.equal(current.kind, "value");
        return current.kind === "value"
          ? (current.value.dois
              .get(doi)
              ?.find(({ itemID }) => itemID === paper?.item.id)
              ?.collectionPaths ?? [])
          : [];
      };
      const apply = async (collection: Zotero.Collection) => {
        await collection.saveTx();
        await whenUnreadViewSettled(undefined, "column");
      };
      try {
        if (unchanged) {
          const target = change === "empty subtree" ? root : leaf;
          target.name = "Renamed without changing an indexed location";
          await apply(target);
          assert.equal(
            scans,
            count,
            "an irrelevant native collection notice starts no scan",
          );
          assert.notInclude(
            observed,
            "pending",
            "the ready index remained readable",
          );
          assert.deepEqual(trackerLibraryIndex(), before);
        } else if (change === "trash and restore") {
          leaf.deleted = true;
          await apply(leaf);
          const trashed = trackerLibraryIndex();
          assert.equal(trashed.kind, "value");
          if (trashed.kind === "value")
            assert.isFalse(trashed.value.collections.has(leaf.id));
          assert.isEmpty(
            paths(),
            "the paper has no location in the trashed collection",
          );
          assert.isAbove(scans, count);
          const afterTrash = scans;
          leaf.deleted = false;
          await apply(leaf);
          assert.deepEqual(paths(), [leaf.name]);
          assert.isAbove(scans, afterTrash);
        } else {
          if (change === "move leaf") leaf.parentKey = destination.key;
          else if (change === "rename ancestor") root.name = "Renamed parent";
          else leaf.name = "Renamed leaf";
          await apply(change === "rename ancestor" ? root : leaf);
          const newPath =
            change === "rename leaf"
              ? leaf.name
              : `${change === "move leaf" ? destination.name : root.name} / ${leaf.name}`;
          assert.deepEqual(paths(), [newPath]);
          assert.include(
            observed,
            "pending",
            "membership was unavailable during the build",
          );
          assert.isAbove(scans, count);
        }
      } finally {
        stop();
      }
    });
  }

  it("W-12 a Monitor opened ready keeps only the selected new rules after readiness changes", async function () {
    runtime = await running(f);
    await newAnchor();
    const named = anchor!;
    const group = await newGroup();
    const extra = await newPaper(
      group.libraryID,
      "ABCD4567",
      "10.1000/w12-extra",
    );
    await extra.item.saveTx();
    const namedPath = papers.find(({ key }) => key === named.key)!.path;
    const menu = await registerFixtureItemMenu();
    try {
      menu.select(named, extra.item);
      const enabled = menu.paperAction("monitor");
      assert.isTrue(enabled.visible && enabled.enabled);
      const held = await pendingRule();
      const rawWrite = store.write.bind(store);
      const submitted: ObjectPath[] = [];
      store.write = async (change) => {
        submitted.push(
          ...(change.papers ?? [])
            .filter(({ monitored }) => monitored)
            .map(({ path }) => path),
        );
        return rawWrite(change);
      };
      try {
        enabled.command();
        held.load.release();
        await held.completion();
        await whenUnreadViewSettled(undefined, "column");
        assert.isTrue(
          (await readSummaries()).some(
            ({ path, monitored }) => path === extra.path && monitored,
          ),
        );
        assert.isTrue(
          (await readSummaries()).some(
            ({ path, monitored }) => path === namedPath && monitored,
          ),
        );
        assert.deepEqual(
          submitted,
          [extra.path],
          "the command neither resubmits the known rule nor drops the other selection",
        );
      } finally {
        store.write = rawWrite;
      }
    } finally {
      menu.dispose();
    }
  });

  it("case 10 guard / W-13 Check Now returns the button while loading and reports the resumed 401", async function () {
    runtime = await running(f);
    await newAnchor();
    subscribe();
    const held = await pendingRule();
    Zotero.Prefs.set(preferences[5], "", true);
    const failure = new OpenAlexRequestError("authentication", 401);
    const requests: string[] = [];
    const restore = await fakeCitingService(f, (seed) => {
      requests.push(seed);
      throw failure;
    });
    const win = await settingsWindow();
    const alerts = observeCommandAlerts();
    const logged: unknown[] = [];
    const log = Zotero.logError;
    Zotero.logError = (error) => {
      if (error === failure) logged.push(error);
      log.call(Zotero, error);
    };
    try {
      const button = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "button",
      ) as HTMLButtonElement;
      button.id = "zoterocraft-run-now";
      win.document.getElementById("citation-center-host")!.append(button);
      registerPrefsScripts(win);
      button.dispatchEvent(new win.Event("command"));
      await until(
        () => !button.disabled,
        "guard: Check Now returns control even if the load never ends",
      );
      assert.isEmpty(requests, "the waiting click sends no request");
      held.load.release();
      await held.completion();
      const reported = () =>
        alerts.messages.some(
          (text) =>
            text.includes(failure.message) ||
            text.includes(openAlexErrorMessage(failure)),
        );
      await until(
        () => reported() || (logged.length >= 2 && !alerts.opening),
        "the resumed click's error reaches its terminal report",
      );
      assert.deepEqual(requests, ["W9001"]);
      assert.equal(currentAutomaticCheckPause()?.kind, "authentication");
      assert.isTrue(
        reported(),
        "the settings click must report its failed check to the user",
      );
    } finally {
      held.load.release();
      await stopAutomaticCitationChecks();
      Zotero.logError = log;
      alerts.dispose();
      win.close();
      restore();
    }
  });

  it("W-14 guards pending monitoring count, disabled Monitor and disabled Center Check All", async function () {
    runtime = await running(f);
    await newAnchor();
    await openNativeCenter("10.1000/w14-local");
    const checkAll = () =>
      center!.document.querySelector<HTMLButtonElement>(
        "#citation-center-refresh-all",
      )!;
    await until(
      () => Boolean(checkAll() && !checkAll().disabled),
      "Check All begins enabled",
    );
    const count = () => {
      const snapshot = trackerMonitoringSnapshot();
      return snapshot.pending ? undefined : snapshot.items.length;
    };
    assert.equal(count(), 1);
    const held = await pendingRule();
    const menu = await registerFixtureItemMenu();
    try {
      menu.select(anchor!);
      const monitor = menu.paperAction("monitor");
      assert.isUndefined(count());
      assert.isTrue(monitor.visible);
      assert.isFalse(monitor.enabled);
      assert.isTrue(
        checkAll().disabled,
        "the open Center does not offer a check of an unknown set",
      );
      held.load.release();
      await held.completion();
      await whenUnreadViewSettled(center, "center-sidebar");
      assert.isFalse(checkAll().disabled);
      assert.equal(count(), 2);
    } finally {
      held.load.release();
      menu.dispose();
    }
  });

  for (const order of [
    "erased beside due",
    "resume",
    "force",
    "target",
  ] as const) {
    it("makes the real automatic selection: " + order, async function () {
      const group = await newGroup();
      const make = async (
        key: string,
        seedID: string,
        recent = false,
        monitored = true,
      ) => {
        const paper = await newPaper(
          group.libraryID,
          key,
          "10.1000/" + seedID.toLowerCase(),
        );
        await paper.item.saveTx();
        await runtime.write({ papers: [{ path: paper.path, monitored }] });
        await seed(paper.path, 0, seedID, recent);
        return paper.item;
      };
      runtime = await running(f);
      const due = await make("ABCD2222", "W9201");
      const recent = await make("ABCD3333", "W9202", true);
      const otherRecent = await make("ABCD7777", "W9206", true);
      const ignored = await make("ABCD4444", "W9203", false, false);
      const gone = await make("ABCD5555", "W9204");
      const ineligible = await make("ABCD6666", "W9205");
      ineligible.setField("DOI", "");
      await ineligible.saveTx();
      await gone.eraseTx();
      await whenUnreadViewSettled(undefined, "collection-badges");
      const requests: string[] = [];
      const clock = automaticClock();
      const service = await fakeCitingService(f, (id) => {
        requests.push(id);
        return [citingWork("W1")];
      });
      try {
        Zotero.Prefs.set(preferences[4], 24, true);
        Zotero.Prefs.set(preferences[5], "", true);
        const recovery = serializeAutomaticCheckRecoveryState(
          recordAutomaticCheckFailure(
            emptyAutomaticCheckRecoveryState(),
            automaticCheckTargetId(group.libraryID, "ABCD5555"),
            "server",
            Date.now(),
          ),
        );
        Zotero.Prefs.set(preferences[1], recovery, true);
        Zotero.Prefs.set(preferences[2], "", true);
        if (order === "erased beside due") {
          Zotero.Prefs.set(preferences[0], "automatic", true);
          await runAutomaticCitationCheck();
          assert.deepEqual(
            requests,
            ["W9201"],
            "only the eligible due paper is requested",
          );
          return;
        }

        await stopTrackerRuntime();
        const { load, completion } = await unloadGroup(
          group,
          due,
          recent,
          otherRecent,
          ignored,
          ineligible,
        );
        runtime = await running(f);
        Zotero.Prefs.set(preferences[0], "automatic", true);
        subscribe();
        const failures: unknown[] = [];
        const observe = async (operation: () => unknown) => {
          try {
            await operation();
          } catch (error) {
            failures.push(error);
          }
        };
        await observe(() => startAutomaticCitationChecks());
        await observe(async () => {
          if (order === "force") await runAutomaticCitationCheck(true);
          else if (order === "target")
            await runAutomaticCitationCheck(false, [
              automaticCheckTargetId(recent.libraryID, recent.key),
            ]);
        });
        await observe(async () => {
          // Give an already-armed startup wake its chance while the load is
          // held. Leave unrelated long-horizon retry and due timers alone.
          if (clock.wake(60000)) await turn();
          assert.isEmpty(requests, "no request while loading");
          assert.equal(
            Zotero.Prefs.get(preferences[2], true),
            "",
            "no attempt while loading",
          );
          assert.equal(
            Zotero.Prefs.get(preferences[1], true),
            recovery,
            "no pruning while loading",
          );
        });

        await observe(() =>
          Promise.race([
            load.entered,
            whenUnreadViewSettled(undefined, "column").then(() =>
              assert.exists(
                completion(),
                "the plugin requested the native load",
              ),
            ),
          ]),
        );
        load.release();
        await completion();
        // No pass is invoked after releasing the load. Drive only a timer
        // armed by the scheduler and wait for its ordinary work to finish.
        await whenUnreadViewSettled(undefined, "column");
        await turn();
        // The paper of "target" was just checked: a list only narrows what is due.
        const expected =
          order === "force" ? ["W9201", "W9202", "W9206"] : ["W9201"];
        const lastRun = Zotero.Prefs.get(preferences[3], true);
        await observe(async () => {
          // Allow the 15-second startup wake and shorter prompt wakes, but
          // do not advance to an unrelated retry or a later due paper.
          assert.isTrue(
            clock.wake(15_000),
            "readiness wakes the automatic scheduler within 15 seconds",
          );
          clock.useWallTime();
          await until(
            () => Zotero.Prefs.get(preferences[3], true) !== lastRun,
            "the resumed ordinary pass records completion",
          );
          assert.sameMembers(
            requests,
            expected,
            "due work and the waiting request run together",
          );
        });
        assert.isEmpty(failures, failures.map(String).join("\n"));
      } finally {
        for (const release of releases) release();
        await stopAutomaticCitationChecks();
        clock.restore();
        service();
      }
    });
  }

  for (const order of ["ordinary", "targeted", "forced"] as const) {
    it(
      "W-5 suspends and resumes an in-flight " + order + " pass",
      async function () {
        const local = await newGroup();
        let later = await newGroup();
        const groupID = later.groupID!;
        const scopeKey = "ABCC9999";
        const scope = await newScope(later.libraryID, scopeKey);
        await scope.collection.saveTx();
        runtime = await running(f);
        const make = async (key: string, source: string, recent: boolean) => {
          const paper = await newPaper(
            local.libraryID,
            key,
            "10.1000/" + source.toLowerCase(),
          );
          await paper.item.saveTx();
          await runtime.write({
            papers: [{ path: paper.path, monitored: true }],
          });
          await seed(paper.path, 0, source, recent);
          return paper;
        };
        const first = await make("ABCD2222", "W9201", false);
        // A list of papers only narrows what is due; "forced" asks for all.
        const second = await make("ABCD3333", "W9202", order === "forced");
        await runtime.write({
          collections: [{ path: scope.path, monitored: true }],
        });
        await later.eraseTx();
        subscribe();
        await whenUnreadViewSettled(undefined, "column");
        Zotero.Prefs.set(preferences[0], "automatic", true);
        Zotero.Prefs.set(preferences[4], 24, true);
        Zotero.Prefs.set(preferences[5], "", true);
        const ids = [first, second].map(({ item }) =>
          automaticCheckTargetId(item.libraryID, item.key),
        );
        const retry = recordAutomaticCheckFailure(
          emptyAutomaticCheckRecoveryState(),
          ids[1],
          "server",
          order === "forced" ? Date.now() : Date.now() - 86_400_000,
        );
        Zotero.Prefs.set(
          preferences[1],
          serializeAutomaticCheckRecoveryState(retry),
          true,
        );
        const service = await fakeCitingService(f, () => [citingWork("W1")]);
        const request = Zotero.HTTP.request;
        const entered = deferred();
        const finishFetch = deferred();
        const requests: string[] = [];
        Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
          const seed = decodeURIComponent(args[1]).match(
            /filter=cites:(W\d+)/,
          )?.[1];
          if (!seed) return request(...args);
          requests.push(seed);
          if (requests.length === 1) {
            entered.resolve();
            await finishFetch.promise;
          }
          return request(...args);
        }) as typeof request;
        const clock = automaticClock();
        const initial = runAutomaticCitationCheck(
          order === "forced",
          order === "targeted" ? ids : undefined,
        );
        void initial.catch(() => undefined);
        try {
          await Promise.race([
            entered.promise,
            initial.then(() =>
              assert.fail("the pass ended before fetching its first paper"),
            ),
          ]);
          assert.deepEqual(requests, ["W9201"]);
          later = await newGroup(groupID, true);
          const rejoinedScope = await newScope(later.libraryID, scopeKey);
          await rejoinedScope.collection.saveTx({ skipNotifier: true });
          const unmonitored = await newPaper(
            later.libraryID,
            "ABCD9999",
            "10.1000/w5-unmonitored",
          );
          await unmonitored.item.saveTx({ skipNotifier: true });
          const { load, completion } = await unloadGroup(
            later,
            unmonitored.item,
          );
          await Zotero.Notifier.trigger("add", "group", [groupID]);
          assert.isTrue(Boolean(trackerMonitoringSnapshot().pending));
          finishFetch.resolve();
          await initial;
          assert.deepEqual(
            requests,
            ["W9201"],
            "no second paper is fetched while the rejoined group is unloaded",
          );
          const retained = parseAutomaticCheckRecoveryState(
            String(Zotero.Prefs.get(preferences[1], true) ?? ""),
          );
          assert.deepEqual(
            retained.pending[ids[1]],
            retry.pending[ids[1]],
            "the untouched paper retains its retry",
          );
          load.release();
          await completion();
          await whenUnreadViewSettled(undefined, "column");
          await turn();
          if (requests.length === 1)
            assert.isTrue(
              clock.wake(15_000),
              "readiness wakes the suspended pass",
            );
          clock.useWallTime();
          await until(
            () =>
              !parseAutomaticCheckRecoveryState(
                String(Zotero.Prefs.get(preferences[1], true) ?? ""),
              ).pending[ids[1]],
            "the resumed pass completes the second paper",
          );
          assert.deepEqual(
            requests,
            ["W9201", "W9202"],
            "the pass resumes by itself without fetching the first paper again",
          );
        } finally {
          finishFetch.resolve();
          for (const release of releases) release();
          await Promise.allSettled([initial]);
          await stopAutomaticCitationChecks();
          Zotero.HTTP.request = request;
          service();
          clock.restore();
        }
      },
    );
  }

  for (const held of [false, true]) {
    it(
      "updates warmed history when the group rejoins " +
        (held ? "during a scan and reread" : "without a publication"),
      async function () {
        let group = await newGroup();
        const groupID = group.groupID!;
        const oldLibraryID = group.libraryID;
        const trailing = await newGroup();
        const historyDoi = "10.1000/f1-history";
        const history = await newPaper(oldLibraryID, "ABCD7777", historyDoi);
        await history.item.saveTx();
        const scope = await newScope(oldLibraryID, "ABCC7777");
        await scope.collection.saveTx();
        const monitored = await newPaper(
          oldLibraryID,
          "ABCD8888",
          "10.1000/f1-rejoin-monitor",
        );
        monitored.item.addToCollection(scope.collection.id);
        await monitored.item.saveTx();
        runtime = await running(f);
        subscribe();
        await newAnchor();
        await seed(history.path, 2);
        await seed(monitored.path, 0, "W9002");
        // A work's mark can affect every paper it cites. Give the collection
        // reminders distinct work IDs so the history stays unchanged.
        await runtime.recordCheck({
          paper: monitored.path,
          seed: "W9002",
          at: day(2),
          complete: true,
          totalCount: 3,
          works: [{ id: "W1" }, { id: "W441" }, { id: "W442" }],
        });
        await runtime.write({
          collections: [{ path: scope.path, monitored: true }],
        });
        await openNativeCenter(historyDoi);
        await afterLoads(
          "warm the same API and Center state index with unmonitored history",
        );
        const summaries = await readSummaries();
        const key = history.item.key;
        const monitoredKey = monitored.item.key;
        const scopeKey = scope.collection.key;
        const oldID = citationStateItemIdentity(oldLibraryID, key);
        const oldAPIID = identity(history.item);
        assert.isTrue(getCitationStateItemIndex().has(oldID));
        assert.equal(
          (await readRows()).rows.find(
            ({ item }) => identity(item) === oldAPIID,
          )?.monitoring,
          "none",
        );

        let rejoinedScope: Zotero.Collection | undefined;
        const rejoin = async () => {
          group = await newGroup(groupID);
          assert.notEqual(group.libraryID, oldLibraryID);
          const replacement = await newPaper(group.libraryID, key, historyDoi);
          await replacement.item.saveTx();
          const scope = await newScope(group.libraryID, scopeKey);
          rejoinedScope = scope.collection;
          await rejoinedScope.saveTx();
          const reminder = await newPaper(
            group.libraryID,
            monitoredKey,
            "10.1000/f1-rejoin-monitor",
          );
          reminder.item.addToCollection(rejoinedScope.id);
          await reminder.item.saveTx();
        };
        const oldRevision = api.stamp();
        const historySteps = [
          [
            "read API follows the replacement without reopening",
            async () => {
              const { current, rows } = await readRows();
              assert.isTrue(current);
              assert.isAbove(
                api.stamp().monitoringRevision,
                oldRevision.monitoringRevision,
              );
              assert.notInclude(
                rows.map(({ item }) => identity(item)),
                oldAPIID,
              );
              const row = rows.find(
                ({ item }) =>
                  item.key === key && item.libraryID === group.libraryID,
              );
              assert.equal(row?.monitoring, "none");
              assert.deepInclude(row?.history, {
                state: "ready",
                unreadCitations: 2,
              });
            },
            "observation",
          ],
          [
            "Center history follows the replacement independently",
            () => {
              const index = getCitationStateItemIndex();
              assert.isFalse(index.has(oldID));
              const entry = index.get(
                citationStateItemIdentity(group.libraryID, key),
              );
              assert.equal(entry?.status.unreadCount, 2);
            },
            "observation",
          ],
        ] as const;
        if (!held) {
          await runSteps([
            [
              "rejoin without a store publication",
              async () => {
                await group.eraseTx();
                await rejoin();
                assert.deepEqual(await readSummaries(), summaries);
                await whenUnreadViewSettled(center, "center-sidebar");
              },
              "held",
            ],
            ...historySteps,
            [
              "settled badge",
              () => assertGroupBadge(rejoinedScope!, 2),
              "current",
            ],
          ]);
          return;
        }

        const scan = heldScan(trailing.libraryID);
        const reread = gate();
        releases.push(reread.release);
        let build: Promise<void> | undefined;
        let write: Promise<boolean> | undefined;
        await runSteps([
          [
            "hold build after the old group scan",
            async () => {
              const started = rebuildTrackerLibraryIndex();
              build = started;
              await Promise.race([
                scan.entered,
                started.then(() => assert.fail("build bypassed the scan gate")),
              ]);
            },
            "held",
          ],
          [
            "hold the summary reread after marking a group citation",
            async () => {
              summariesGate = reread;
              write = runtime.mark({
                paper: monitored.path,
                work: "W441",
                read: true,
              });
              void write.catch(() => undefined);
              await Promise.race([
                reread.entered,
                write.then(() => assert.fail("write bypassed the reread gate")),
              ]);
            },
            "held",
          ],
          ["leave while both reads are held", () => group.eraseTx(), "held"],
          [
            "rejoin with the count changed and the reread held",
            async () => {
              await rejoin();
              const committed = await readSummaries();
              assert.equal(
                committed.find(({ path }) => path === monitored.path)
                  ?.unreadCount,
                1,
              );
              assert.deepEqual(
                committed.find(({ path }) => path === history.path),
                summaries.find(({ path }) => path === history.path),
                "unmonitored history unchanged",
              );
              await assertGroupBadge(rejoinedScope!, 1, true);
            },
            "held",
          ],
          [
            "the pre-rejoin scan returns while the summary reread stays held",
            async () => {
              scan.release();
              await build;
            },
            "held",
          ],
          [
            "publish and settle with the Center still open",
            async () => {
              reread.release();
              assert.isTrue(await write, "the mark settled");
              await whenUnreadViewSettled(center, "center-sidebar");
            },
            "held",
          ],
          ...historySteps,
          [
            "settled badge reflects the mark",
            () => assertGroupBadge(rejoinedScope!, 1),
            "current",
          ],
        ]).finally(async () => {
          reread.release();
          scan.release();
          await Promise.allSettled([build, write]);
        });
      },
    );
  }
});
