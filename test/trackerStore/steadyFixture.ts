import {
  registerLibraryViewUi,
  unregisterLibraryViewUi,
} from "../../src/modules/mainWindowUi";
import { paneOf } from "../libraryTabs";
import { assert } from "chai";
import { config } from "../../package.json";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import * as access from "../../src/modules/trackerStoreAccess";
import {
  disposeCollectionTreeCitationBadges,
  initializeCollectionTreeCitationBadges,
} from "../../src/modules/collectionTreeCitationBadges";
import {
  startMonitoringProjection,
  stopMonitoringProjection,
} from "../../src/modules/monitoringProjection";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";
import { JOURNAL } from "../trackerStoreFixtures";
import {
  cleanupRuntime,
  emptyFixture,
  running,
  settledValue,
} from "./fixtures";
import { day, supported } from "./records";

const MARK = "data-zotero-craft-collection-badge";

/** What a row of the collection tree shows: unreadable, or the words of its mark. */
type Marks = Record<string, string | null>;
const UNREADABLE = "unreadable";

export interface Paper {
  item: Zotero.Item;
  path: string;
  doi: string;
}

/**
 * Real papers and collections in Zotero's own collection tree, with the marks of the
 * plugin code under test in it. The installed plugin leaves the window meanwhile.
 *
 *     Monitored (its own rule)      Other     Empty
 *       First      Second
 */
export async function steadyLibrary() {
  const globals = globalThis as unknown as Record<string, unknown>;
  const previous = [globals.addon, globals.ztoolkit];
  const instance = pluginInstance()!;
  globals.addon = instance;
  globals.ztoolkit = instance.data.ztoolkit;
  const preferences = ["checkMode"].map((name) => {
    const key = `${config.prefsPrefix}.${name}`;
    const old = Services.prefs.prefHasUserValue(key)
      ? Zotero.Prefs.get(key, true)
      : undefined;
    return () =>
      old === undefined
        ? Zotero.Prefs.clear(key, true)
        : Zotero.Prefs.set(key, old, true);
  });
  Zotero.Prefs.set(`${config.prefsPrefix}.checkMode`, "manual", true);

  const main = Zotero.getMainWindow();
  const pane = main.ZoteroPane;
  const tree = pane.collectionsView as Exclude<
    typeof pane.collectionsView,
    false | undefined
  >;
  if (!tree) throw new Error("Zotero's collection tree is unavailable");
  const view = paneOf(main).libraryView;
  instance.hooks.onLibraryViewUnload(view, main);
  await instance.hooks.onMainWindowUnload(main);
  await tree.waitForLoad();

  const user = Zotero.Libraries.userLibraryID;
  const items: Zotero.Item[] = [];
  const roots: Zotero.Collection[] = [];
  const groups: InstanceType<typeof Zotero.Group>[] = [];
  const unread = new Map<string, number>();
  /** The DOI for which each paper was checked. */
  const checkedDOI = new Map<string, string>();
  const direct = new Set<string>();
  const nativeGetAll = Zotero.Items.getAll;
  let scans = 0;
  Zotero.Items.getAll = (async (...args: Parameters<typeof nativeGetAll>) => {
    if (args[0] === user && args[3]) scans++;
    return nativeGetAll.apply(Zotero.Items, args);
  }) as typeof nativeGetAll;

  async function collection(name: string, parent?: Zotero.Collection) {
    const made = new Zotero.Collection();
    (made as { libraryID: number }).libraryID = user;
    made.name = name;
    if (parent) made.parentKey = parent.key;
    else roots.push(made);
    await made.saveTx();
    return made;
  }

  const pathOf = ({ libraryID, key }: { libraryID: number; key: string }) =>
    `${Zotero.URI.getLibraryPath(libraryID)}/items/${key}`;

  /** A new item, saved with all it has at once, as an import does. */
  async function paper(
    doi = "",
    collections: readonly Zotero.Collection[] = [],
    { libraryID = user, key = "" } = {},
  ): Promise<Paper> {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = libraryID;
    if (key) {
      item.key = key;
      await item.loadPrimaryData(false);
    }
    item.setField("title", "Paper " + (items.length + 1));
    if (doi) item.setField("DOI", doi);
    item.setCollections(collections.map(({ id }) => id));
    items.push(item);
    await item.saveTx();
    return { item, path: pathOf(item), doi };
  }

  async function group() {
    let groupID = 2100000000;
    while (Zotero.Groups.exists(groupID)) groupID--;
    const made = new Zotero.Group({
      groupID,
      name: `Group ${groupID}`,
      description: "",
      version: 1,
    });
    made.editable = true;
    made.filesEditable = true;
    await made.saveTx();
    groups.push(made);
    return made;
  }

  const monitored = await collection("Monitored");
  const first = await collection("First", monitored);
  const second = await collection("Second", monitored);
  const other = await collection("Other");
  const empty = await collection("Empty");
  const rows = { monitored, first, second, other, empty };
  /** Three unread citations below First and Second, one in Other. */
  const papers = {
    one: await paper("10.1000/one", [first]),
    two: await paper("10.1000/two", [second]),
    direct: await paper("10.1000/direct", [other]),
    plain: await paper("10.1000/plain", [other]),
  };

  const f = await emptyFixture();
  const runtime: TrackerRuntime = await running(f);

  /** Checks a paper twice, so that the works of the second one are unread. */
  async function history(
    { path, doi }: Paper,
    works: readonly { id: string; doi?: string | null }[],
    seed = "W9001",
  ) {
    await runtime.write({
      papers: [{ path, coverage: supported(doi, seed, day(2)) }],
    });
    const check = (at: string, listed: typeof works) =>
      runtime.recordCheck({
        paper: path,
        seed,
        at,
        complete: true,
        totalCount: listed.length,
        works: listed.map(({ id, doi = null }) => ({
          id,
          facts: { ...JOURNAL, title: "Work " + id, doi },
        })),
      });
    const read = { id: "W1" };
    await check(day(1), [read]);
    await check(day(2), [read, ...works]);
    unread.set(path, works.length);
    checkedDOI.set(path, doi);
  }

  await runtime.write({
    collections: [
      {
        path: `${Zotero.URI.getLibraryPath(user)}/collections/${monitored.key}`,
        monitored: true,
      },
    ],
    papers: [{ path: papers.direct.path, monitored: true }],
  });
  direct.add(papers.direct.path);
  await history(papers.one, [{ id: "W2" }, { id: "W3" }], "W9001");
  await history(papers.two, [{ id: "W4" }], "W9002");
  await history(papers.direct, [{ id: "W5" }], "W9003");

  startMonitoringProjection();
  // It tells open windows of changed items, some time after the change.
  initializeLocalCitationLibraryIndex();
  initializeCollectionTreeCitationBadges();
  await registerLibraryViewUi(paneOf(main).libraryView, main);
  await tree.expandLibrary(user, true);

  const ownRoot = view.getElement(view.collectionsView.id)!;

  /** What the rows of the fixture must say, from Zotero's own objects alone. */
  function truth(): Marks {
    const alive = (item: Zotero.Item | false) =>
      item && !item.deleted && item.isRegularItem() ? [item] : [];
    const papersOf = (one: Zotero.Collection) =>
      new Set(
        [one, ...Zotero.Collections.getByParent(one.id, true)].flatMap(
          (scope) => scope.getChildItems().flatMap(alive),
        ),
      );
    const covered = papersOf(monitored);
    // With another DOI the window does not list the paper, so no row counts it.
    const unreadOf = (item: Zotero.Item) =>
      checkedDOI.get(pathOf(item)) === item.getField("DOI")
        ? (unread.get(pathOf(item)) ?? 0)
        : 0;
    return Object.fromEntries(
      Object.values(rows).map((one) => {
        const counted = [...papersOf(one)].filter(
          (item) => covered.has(item) || direct.has(pathOf(item)),
        );
        const sum = counted.reduce((total, item) => total + unreadOf(item), 0);
        const own = one === monitored;
        // Also one moved out of it, or into it, meanwhile.
        const below = !own && one.parentID === monitored.id;
        const state = sum ? "unread" : "current";
        return [
          one.name,
          !own && !below && !counted.length
            ? null
            : getString(
                own || below
                  ? `collection-tree-${own ? "monitored" : "covered"}-${state}`
                  : sum
                    ? "collection-tree-citation-badge"
                    : "collection-tree-citation-current",
                { args: { papers: counted.length, unread: sum } },
              ),
        ];
      }),
    );
  }

  /** What they show now. A row that Zotero has not drawn is left out. */
  function shown(treeRoot: Element = ownRoot): Marks {
    const marks: Marks = {};
    for (const row of treeRoot.querySelectorAll(
      `[id^="${view.collectionsView.id}-row-"]`,
    )) {
      const id = tree.getRow(Number(row.id.split("-").at(-1)))?.id;
      const one = Object.values(rows).find((known) => "C" + known.id === id);
      if (!one || !row.querySelector(".cell.label.primary")) continue;
      marks[one.name] = row.querySelector("[data-unread-marker]")
        ? UNREADABLE
        : (row.querySelector(`[${MARK}]`)?.getAttribute("aria-label") ?? null);
    }
    return marks;
  }

  async function settled() {
    for (let round = 0; round < 3; round++) {
      await access.whenUnreadViewSettled(undefined, "collection-badges");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** The index with what it rests on, in an order of its own, except that of the
   * papers with one DOI. */
  function indexParts() {
    const { collections, dois } = settledValue(access.trackerLibraryIndex());
    const { entries, states } = access.trackerLibraryIndexBasis();
    const sorted = <K extends string | number, V>(map?: ReadonlyMap<K, V>) =>
      [...(map ?? [])].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [id, paths] of collections)
      assert.isNotEmpty([...paths], `collection ${id} is there with papers`);
    for (const [doi, matches] of dois) assert.isNotEmpty(matches, doi);
    return {
      collections: sorted(collections).map(([id, paths]) => [
        id,
        [...paths].sort(),
      ]),
      dois: sorted(dois),
      entries: sorted(entries),
      states: sorted(states),
    };
  }

  /** The index equals the one that a scan of all libraries makes. */
  async function equalsScan(what: string) {
    const kept = indexParts();
    await access.rebuildTrackerLibraryIndex();
    assert.deepEqual(kept, indexParts(), `${what}: as after a scan`);
    await settled();
  }

  /**
   * Makes a change and looks at the tree each time something of it was drawn, until
   * all is at rest: no row may go, be unreadable, lose its mark or say what was never
   * true, and no library is scanned.
   */
  async function steady(what: string, change: () => unknown) {
    await settled();
    const names = Object.values(rows).map(({ name }) => name);
    assert.hasAllKeys(shown(), names, "Zotero has drawn the rows");
    assert.deepEqual(shown(), truth(), `${what}: before`);
    const wrong = new Set<string>();
    const allowed = names.map((name) => [name, new Set<string | null>()]);
    const possible = Object.fromEntries(allowed) as Record<
      string,
      Set<string | null>
    >;
    let paints = 0;
    const look = () => {
      paints++;
      for (const [name, mark] of Object.entries(truth()))
        possible[name].add(mark);
      const marks = shown();
      for (const name of names)
        if (!(name in marks)) wrong.add(`${name}: no row`);
        else if (!possible[name].has(marks[name]))
          wrong.add(`${name}: ${marks[name]}`);
      const { kind } = access.trackerLibraryIndex();
      if (kind !== "value") wrong.add(`the index is ${kind}`);
    };
    look();
    const observer = new main.MutationObserver(look);
    observer.observe(ownRoot, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    const stop = access.subscribeTrackerAvailability(look);
    const before = scans;
    try {
      await change();
      await settled();
      look();
    } finally {
      stop();
      observer.disconnect();
    }
    assert.isEmpty(
      [...wrong],
      `${what}, ${paints} looks: ${[...wrong].join("; ")}`,
    );
    assert.equal(scans, before, `${what}: no library is scanned`);
    assert.deepEqual(shown(), truth(), `${what}: afterwards`);
    await equalsScan(what);
  }

  async function dispose() {
    unregisterLibraryViewUi(paneOf(main).libraryView, main);
    disposeCollectionTreeCitationBadges();
    stopMonitoringProjection();
    disposeLocalCitationLibraryIndex();
    Zotero.Items.getAll = nativeGetAll;
    const results = await Promise.allSettled([
      cleanupRuntime(),
      (async () => {
        await tree.selectLibrary(user);
        for (const { id } of items) {
          const item = Zotero.Items.get(id);
          if (item) await item.eraseTx();
        }
        for (const made of roots) await made.eraseTx();
        for (const made of groups) await made.eraseTx();
      })(),
    ]);
    instance.hooks.onMainWindowLoad(main);
    instance.hooks.onLibraryViewLoad(view, main);
    for (const restore of preferences) restore();
    [globals.addon, globals.ztoolkit] = previous;
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
  }

  return {
    ...{ f, runtime, pane, tree, user, rows, papers, items },
    ...{ collection, paper, group, history, unread, pathOf },
    ...{ truth, shown, settled, steady, equalsScan, indexParts, dispose },
    scans: () => scans,
  };
}

export type SteadyLibrary = Awaited<ReturnType<typeof steadyLibrary>>;
