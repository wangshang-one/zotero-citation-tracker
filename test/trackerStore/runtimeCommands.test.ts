import { assert } from "chai";
// Enter the Center/Map module cycle through the Center, as the app does.
import { disposeCitationCenter } from "../../src/modules/resultsDialog";
import { CENTER_VIEW_CHOICES } from "../../src/modules/citationCenterView";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import { recordCitationCoverageSuccess } from "../../src/modules/citationCoverageState";
import { config } from "../../package.json";
import {
  monitorCollections,
  unmonitorCollections,
  isCollectionMonitored,
} from "../../src/modules/monitoredCollections";
import {
  getMonitoredCollectionRefs,
  getMonitoredPaperRefs,
  setCollectionsMonitored,
  setPapersMonitored,
} from "../../src/modules/monitoringState";
import { COLLECTION_A, PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import type {
  StoreChange,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import {
  cleanupRuntime,
  fakeLibrary,
  fixture,
  pause,
  running,
  assertFresh,
  until,
} from "./fixtures";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import { pluginInstance } from "../pluginInstance";
import { getString } from "../../src/utils/locale";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import { whenUnreadViewSettled } from "../../src/modules/trackerStoreAccess";
import { registerFixtureItemMenu } from "./menuFixture";

describe("store-mode commands", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;
  const globals = globalThis as unknown as Record<string, unknown>;
  let oldAddon: unknown;
  let oldToolkit: unknown;

  beforeEach(function () {
    library = fakeLibrary();
    oldAddon = globals.addon;
    oldToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
      globals.addon = oldAddon;
      globals.ztoolkit = oldToolkit;
    }
  });

  it("collection monitor and unmonitor route through the acknowledged store transaction", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const collection = {
      libraryID: 1,
      key: "CCCC3333",
      name: "Fixture collection",
    } as Zotero.Collection;
    const lookup = Zotero.Collections.getByLibraryAndKey;
    Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
      id === 1 && key === collection.key ? collection : false) as typeof lookup;
    try {
      const gate = pause(f, "before-commit");
      const adding = monitorCollections([collection]);
      try {
        await Promise.race([
          gate.entered,
          adding.then(() => {
            throw new Error("collection command did not reach a transaction");
          }),
        ]);
        assert.isFalse(isCollectionMonitored(collection));
        assert.isEmpty(getMonitoredCollectionRefs());
      } finally {
        gate.release();
      }
      assert.equal(await adding, 1);
      assert.isTrue(isCollectionMonitored(collection));
      assert.deepEqual(
        getMonitoredCollectionRefs().map(({ key, name }) => ({ key, name })),
        [{ key: collection.key, name: collection.name }],
      );
      assert.equal(await unmonitorCollections([collection]), 1);
      assert.isFalse(isCollectionMonitored(collection));
      assert.isEmpty(getMonitoredCollectionRefs());
      await assertFresh(f, runtime);
    } finally {
      Zotero.Collections.getByLibraryAndKey = lookup;
    }
  });

  /** The window shows a monitored paper only with confirmed citations. */
  const confirmCitations = (item: Zotero.Item, seed: string) =>
    recordCitationCoverageSuccess(item, seed);

  for (const kind of ["item", "collection"] as const)
    for (const order of ["AB", "BA", "late A", "BB", "stop twice"] as const)
      it(kind + " callback after reopening: " + order, async function () {
        const f = await fixture({});
        const changes: StoreChange[] = [];
        const observe = f.environment.onStoreOpened;
        let raw!: TrackerStore;
        f.environment.onStoreOpened = (store) => {
          observe?.(store);
          raw = store;
          const save = store.write.bind(store);
          store.write = async (change) => {
            if (change.collections || change.papers) changes.push(change);
            return save(change);
          };
        };
        const runtime = await running(f);
        const path = kind === "item" ? PAPER_B : "users/7/collections/DDDD4444";
        const stopping = order === "stop twice";
        if (stopping) {
          const initial = [{ path, monitored: true }];
          await runtime.write(
            kind === "item" ? { papers: initial } : { collections: initial },
          );
        }
        const lookup = Zotero.Collections.getByLibraryAndKey;
        const collections = ["CCCC3333", "DDDD4444"].map(
          (key, index) =>
            ({
              libraryID: 1,
              key,
              id: 211 + index,
              name: key,
              getChildItems: () => [],
            }) as unknown as Zotero.Collection,
        );
        Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
          collections.find((c) => c.key === key && c.libraryID === id) ||
          false) as typeof lookup;
        const menu = await registerFixtureItemMenu();
        try {
          await whenUnreadViewSettled(undefined, "column");
          const callback = menu.commandEntry(
            kind,
            stopping ? "stop" : "monitor",
          );
          const context = (index: number) =>
            kind === "item"
              ? callback.context([library.items[index]], [])
              : callback.context([], [collections[index]]);
          const a = context(0),
            b = context(1);
          changes.length = 0;
          if (!stopping) callback.show(a);
          callback.show(b);
          const event = new menu.window.Event("command");
          if (order === "late A") {
            callback.tell(event, a);
            await whenUnreadViewSettled(undefined, "column");
            assert.isEmpty(changes);
            assert.isEmpty(await raw.summaries());
            assert.isEmpty(await raw.collections());
            callback.tell(new menu.window.Event("command"), b);
          } else {
            for (const source of stopping ? "BB" : order)
              callback.tell(event, source === "A" ? a : b);
          }
          await until(() => changes.length > 0, "B's command was submitted");
          await whenUnreadViewSettled(undefined, "column");
          const saved = async () => {
            const rows =
              kind === "item" ? await raw.summaries() : await raw.collections();
            return rows.map((row) => [row.path, row.monitored]);
          };
          assert.deepEqual(await saved(), [[path, !stopping]]);
          assert.lengthOf(changes, 1);
          assert.deepEqual(
            kind === "item" ? changes[0].papers : changes[0].collections,
            [{ path, monitored: !stopping }],
          );
          const before = raw;
          await stopTrackerRuntime();
          await running(f);
          assert.notStrictEqual(raw, before);
          assert.deepEqual(
            await saved(),
            [[path, !stopping]],
            "after closing and reopening the store",
          );
        } finally {
          menu.dispose();
          Zotero.Collections.getByLibraryAndKey = lookup;
        }
      });

  for (const removal of ["trashed", "erased"]) {
    it(`leaves a paper ${removal} while queued out of Monitor and keeps the other`, async function () {
      const f = await fixture({});
      let store!: TrackerStore;
      f.environment.onStoreOpened = (opened) => (store = opened);
      const runtime = await running(f);
      const selected = library.items.slice();
      const held = pause(f, "before-commit");
      const first = runtime.write({
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      let queued!: Promise<number>;
      try {
        await Promise.race([
          held.entered,
          first.then(() => assert.fail("the store must still be busy")),
        ]);
        queued = setPapersMonitored(selected, true);
        void queued.catch(() => undefined);
        if (removal === "trashed") selected[1].deleted = true;
        else library.items.splice(1, 1);
      } finally {
        held.release();
        await first;
      }
      assert.equal(await queued, 1);
      assert.deepEqual(
        (await store.summaries()).map(({ path, monitored }) => [
          path,
          monitored,
        ]),
        [[PAPER_A, true]],
      );
    });

    it(`leaves a collection ${removal} while queued out of Monitor and keeps the other`, async function () {
      const f = await fixture({});
      let store!: TrackerStore;
      f.environment.onStoreOpened = (opened) => (store = opened);
      const runtime = await running(f);
      const selected = ["CCCC3333", "DDDD4444"].map((key, index) => ({
        libraryID: 1,
        key,
        id: 211 + index,
        deleted: false,
        name: key,
        getChildItems: () => [] as number[],
      }));
      const available = new Map(selected.map((c) => [c.key, c]));
      const lookup = Zotero.Collections.getByLibraryAndKey;
      Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
        (id === 1 && available.get(key)) || false) as unknown as typeof lookup;
      const held = pause(f, "before-commit");
      const first = runtime.write({
        papers: [{ path: PAPER_A, monitored: true }],
      });
      try {
        let queued!: Promise<number>;
        try {
          await Promise.race([
            held.entered,
            first.then(() => assert.fail("the store must still be busy")),
          ]);
          queued = setCollectionsMonitored(
            selected as unknown as Zotero.Collection[],
            true,
          );
          void queued.catch(() => undefined);
          if (removal === "trashed") selected[1].deleted = true;
          else available.delete(selected[1].key);
        } finally {
          held.release();
          await first;
        }
        assert.equal(await queued, 1);
        assert.deepEqual(
          (await store.collections()).map(({ path, monitored }) => [
            path,
            monitored,
          ]),
          [[COLLECTION_A, true]],
        );
      } finally {
        Zotero.Collections.getByLibraryAndKey = lookup;
      }
    });
  }

  it("keeps a mixed collection selection from using the active collection", async function () {
    await running(await fixture({}));
    const menu = await registerFixtureItemMenu();
    const collection = {
      key: "CCCC3333",
      libraryID: 1,
      id: 211,
      name: "A",
      getChildItems: () => [],
    } as unknown as Zotero.Collection;
    const lookup = Zotero.Collections.getByLibraryAndKey;
    Zotero.Collections.getByLibraryAndKey = (() => collection) as typeof lookup;
    try {
      const valid = menu.collectionAction("monitor", [collection]);
      assert.isTrue(
        valid.visible && valid.enabled,
        "the collection alone admits a command",
      );
      menu.mixRows();
      const mixed = menu.collectionAction("monitor", [collection]);
      assert.isFalse(mixed.visible && mixed.enabled);
      mixed.command();
      await Zotero.Promise.delay(100);
      assert.isEmpty(getMonitoredCollectionRefs());
    } finally {
      Zotero.Collections.getByLibraryAndKey = lookup;
      menu.dispose();
    }
  });

  it("a menu entry that opens a paper needs exactly one, when the menu shows and when the command runs", async function () {
    await running(await fixture());
    initializeLocalCitationLibraryIndex();
    const [one, other] = library.items;
    await confirmCitations(other!, "W9002");
    const opened: Window[] = [];
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    Services.ww.registerNotification(observer);
    const menu = await registerFixtureItemMenu();
    const shown = () =>
      menu
        .openActions(CENTER_VIEW_CHOICES)
        .map(({ visible, enabled, element }) => [
          visible,
          enabled,
          element.getAttribute("tooltiptext"),
        ]);
    try {
      menu.select(one!, other!);
      const reason = getString("menu-select-one-paper");
      assert.deepEqual(shown(), Array(4).fill([true, false, reason]));
      const monitor = menu.paperAction("monitor");
      const stop = menu.paperAction("stop");
      assert.isTrue(
        (monitor.visible && monitor.enabled) || (stop.visible && stop.enabled),
        "a command for several papers stays",
      );
      menu.select(one!);
      assert.deepEqual(shown(), Array(4).fill([true, true, null]));
      // Shown for one paper, and chosen when there are two.
      const entries = menu.openActions(CENTER_VIEW_CHOICES);
      menu.select(one!, other!);
      for (const entry of entries) entry.command(undefined, [one!, other!]);
      await Zotero.Promise.delay(300);
      assert.isEmpty(opened, "nothing opens");
      menu.select(other!);
      menu.openActions(["references"])[0]!.command();
      await until(
        () =>
          opened.some(
            (window) =>
              window.document.documentElement?.getAttribute(
                "data-citation-selected-key",
              ) === `1:${other!.key}`,
          ),
        "the one chosen paper opens",
      );
      assert.lengthOf(opened, 1);
    } finally {
      menu.dispose();
      Services.ww.unregisterNotification(observer);
      disposeCitationCenter();
      disposeLocalCitationLibraryIndex();
    }
  });

  it("the commands that open a paper look at the choice again when they run", async function () {
    await running(await fixture());
    initializeLocalCitationLibraryIndex();
    const [one, other] = library.items as [Zotero.Item, Zotero.Item];
    await confirmCitations(one, "W9001");
    const note = {
      isRegularItem: () => false,
      deleted: false,
    } as unknown as Zotero.Item;
    const bare = {
      ...other,
      key: "CCCC3333",
      id: 103,
      getField: () => "",
    } as unknown as Zotero.Item;
    const bin = (item: Zotero.Item, deleted: boolean) =>
      ((item as { deleted: boolean }).deleted = deleted);
    const lists = [true, true];
    const maps = [true, true];
    const none = [false, false];
    const enabled = () => {
      const [list, references, ...graphs] = menu.openActions([
        "citations",
        "references",
        "citations-map",
        "references-map",
      ]);
      return [[list!, references!], graphs].map((entries) =>
        entries.map((entry) => entry.enabled),
      );
    };
    const opened: Window[] = [];
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    Services.ww.registerNotification(observer);
    const menu = await registerFixtureItemMenu();
    try {
      for (const [what, choice, expected] of [
        ["one", [one], [lists, maps]],
        ["one with its note", [one, note], [lists, maps]],
        ["a note alone", [note], [none, none]],
        ["nothing", [], [none, none]],
        ["several", [one, other], [none, none]],
        ["one without a DOI", [bare], [lists, none]],
      ] as const) {
        menu.select(...choice);
        assert.deepEqual(enabled(), expected as unknown as boolean[][], what);
      }
      bin(one, true);
      menu.select(one);
      assert.deepEqual(enabled(), [none, none], "in the bin");
      const binned = menu.open();
      assert.isFalse(binned.count.enabled, "in the bin, its unread citations");
      bin(one, false);

      // Shown for one paper; what is chosen when the command runs is another.
      const views = menu.openActions(CENTER_VIEW_CHOICES);
      const unread = menu.open().count;
      assert.isTrue(unread.enabled);
      const commands = [...views, unread];
      for (const [what, change] of [
        ["several", () => menu.select(one, other)],
        ["nothing", () => menu.select()],
        ["a note", () => menu.select(note)],
        ["in the bin meanwhile", () => (menu.select(one), bin(one, true))],
      ] as const) {
        change();
        for (const command of commands)
          command.command(
            undefined,
            what === "a note"
              ? [note]
              : what === "nothing"
                ? []
                : what === "several"
                  ? [one, other]
                  : [one],
          );
        await Zotero.Promise.delay(100);
        assert.equal(opened.length, 0, what);
        bin(one, false);
      }
      menu.select(other);
      unread.command(undefined, [other]);
      await Zotero.Promise.delay(100);
      assert.equal(
        opened.length,
        0,
        "not the unread citations of the paper before",
      );
      menu.select(one);
      unread.command();
      await until(
        () =>
          opened.some(
            (window) =>
              window.document.documentElement?.getAttribute(
                "data-citation-selected-key",
              ) === `1:${one.key}`,
          ),
        "the chosen paper opens on its unread citations",
      );
    } finally {
      menu.dispose();
      Services.ww.unregisterNotification(observer);
      disposeCitationCenter();
      disposeLocalCitationLibraryIndex();
    }
  });

  for (const target of ["papers", "collections"] as const) {
    it(`P3 admitted ${target} unmonitor keeps the requested paths while projection is behind`, async function () {
      const f = await fixture();
      const stored: StoreChange[] = [];
      let raw!: TrackerStore;
      f.environment.onStoreOpened = (store) => {
        raw = store;
        const write = store.write.bind(store);
        store.write = async (change) => {
          stored.push(change);
          return write(change);
        };
      };
      const runtime = await running(f);
      const paths = target === "papers" ? [PAPER_A, PAPER_B] : [COLLECTION_A];
      const change = (monitored: boolean): StoreChange => ({
        [target]: paths.map((path) => ({ path, monitored })),
      });
      await runtime.write(change(false));
      const commit = pause(f, "before-commit");
      const lookup = Zotero.Collections.getByLibraryAndKey;
      const collection = {
        libraryID: 1,
        key: "CCCC3333",
        deleted: false,
      } as Zotero.Collection;
      if (target === "collections")
        Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
          id === 1 && key === collection.key
            ? collection
            : false) as typeof lookup;
      const monitor = runtime.write(change(true));
      let unmonitor: Promise<number> | undefined;
      try {
        await commit.entered;
        unmonitor =
          target === "papers"
            ? setPapersMonitored(library.items, false)
            : setCollectionsMonitored([collection], false);
        void unmonitor.catch(() => undefined);
      } finally {
        commit.release();
        await Promise.allSettled([monitor, unmonitor]);
        Zotero.Collections.getByLibraryAndKey = lookup;
      }
      await monitor;
      await unmonitor;
      const records =
        target === "papers" ? await raw.summaries() : await raw.collections();
      assert.deepEqual(
        {
          submitted: stored.slice(1),
          stillMonitored: records
            .filter(({ path, monitored }) => paths.includes(path) && monitored)
            .map(({ path }) => path),
        },
        { submitted: [change(true), change(false)], stillMonitored: [] },
        "the admitted command stores the requested paths and false values",
      );
    });
  }

  it("a missing or empty selection and a deleted paper cannot admit a monitor command", async function () {
    await running(await fixture({}));
    const menu = await registerFixtureItemMenu();
    try {
      const one = library.items[0]!;
      for (const what of ["missing", "empty", "deleted"]) {
        menu.select(one);
        const command = menu.paperAction("monitor");
        assert.isTrue(command.enabled);
        if (what === "empty") menu.select();
        if (what === "missing") menu.omitSelection();
        if (what === "deleted") (one as { deleted: boolean }).deleted = true;
        command.command(undefined, what === "empty" ? [] : [one]);
        if (what === "missing") command.withoutContext();
        const shown = menu.paperAction("monitor");
        assert.isFalse(shown.visible && shown.enabled, what);
      }
      await Zotero.Promise.delay(100);
      assert.isEmpty(getMonitoredPaperRefs());

      (one as { deleted: boolean }).deleted = false;
      menu.select(one);
      const valid = menu.paperAction("monitor");
      assert.isTrue(valid.visible && valid.enabled);
      valid.command();
      await until(
        () => getMonitoredPaperRefs().some((ref) => ref.key === one.key),
        "the paper alone suffices without a tab in the context",
      );
    } finally {
      (library.items[0] as { deleted: boolean }).deleted = false;
      menu.dispose();
    }
  });

  for (const surface of ["papers", "collections"] as const) {
    for (const last of ["stop", "monitor"] as const) {
      it(`W-3 ${surface} honor ${last} for both selections over a held opposing menu command`, async function () {
        const f = await fixture();
        const runtime = await running(f);
        const collections = ["CCCC3333", "DDDD4444"].map(
          (key, index) =>
            ({
              key,
              id: 200 + index,
              libraryID: 1,
              name: key,
              getChildItems: () => [],
            }) as unknown as Zotero.Collection,
        );
        const lookup = Zotero.Collections.getByLibraryAndKey;
        Zotero.Collections.getByLibraryAndKey = ((id: number, key: string) =>
          collections.find(
            (collection) =>
              collection.libraryID === id && collection.key === key,
          ) || false) as typeof lookup;
        const menu = await registerFixtureItemMenu();
        const paths =
          surface === "papers"
            ? [PAPER_A, PAPER_B]
            : collections.map(({ key }) => "users/7/collections/" + key);
        const open = (action: typeof last, indexes: number[]) => {
          if (surface === "collections")
            return menu.collectionAction(
              action,
              indexes.map((index) => collections[index]),
            );
          menu.select(...indexes.map((index) => library.items[index]));
          return menu.paperAction(action);
        };
        try {
          await runtime.write({
            [surface]: paths.map((path, index) => ({
              path,
              monitored: index === 0,
            })),
          });
          assert.isFalse(
            open("monitor", [0]).visible,
            "guard: Monitor is hidden for A",
          );
          assert.isFalse(
            open("stop", [1]).visible,
            "guard: Stop is hidden for B",
          );
          const first =
            last === "stop" ? open("monitor", [1]) : open("stop", [0]);
          assert.isTrue(first.visible && first.enabled);
          const held = pause(f, "before-commit");
          try {
            first.command();
            await held.entered;
            const second = open(last, [0, 1]);
            assert.isTrue(
              second.visible && second.enabled,
              "guard: the known subset makes this entry visible",
            );
            second.command();
          } finally {
            held.release();
          }
          await whenUnreadViewSettled(undefined, "column");
          const refs =
            surface === "papers"
              ? getMonitoredPaperRefs()
              : getMonitoredCollectionRefs();
          const keys =
            surface === "papers"
              ? library.items.map(({ key }) => key)
              : collections.map(({ key }) => key);
          assert.sameMembers(
            refs.map(({ key }) => key).filter((key) => keys.includes(key)),
            last === "monitor" ? keys : [],
            "the later command decides both selected targets",
          );
        } finally {
          f.files.onStep = undefined;
          menu.dispose();
          Zotero.Collections.getByLibraryAndKey = lookup;
        }
      });
    }
  }

  it("an inert store does not admit a scheduled or forced citation pass", async function () {
    const {
      startAutomaticCitationChecks,
      runAutomaticCitationCheck,
      stopAutomaticCitationChecks,
    } = await import("../../src/modules/automaticCheck");
    const { startTrackerRuntime } =
      await import("../../src/modules/trackerStore/runtime");
    const f = await fixture();
    f.files.onStep = async () => {
      throw new Error("injected opening failure");
    };
    assert.equal((await startTrackerRuntime(f.environment)).kind, "inert");
    library.prefs.set(config.prefsPrefix + ".checkMode", "automatic");
    try {
      startAutomaticCitationChecks();
      assert.isUndefined(await runAutomaticCitationCheck(true));
      assert.isFalse(
        library.prefs.has(config.prefsPrefix + ".autoCheckLastRun"),
      );
    } finally {
      await stopAutomaticCitationChecks();
    }
  });

  it("the startup hook stays inert after a refused store start", async function () {
    const { startRuntime } = await import("../../src/hooks");
    const f = await fixture();
    f.files.onStep = async () => {
      throw new Error("injected opening failure");
    };
    const register = Zotero.MenuManager.registerMenu;
    const load = ZoteroOpenAlexCredentialStore.prototype.load;
    const globals = globalThis as unknown as Record<string, unknown>;
    const previousAddon = globals.addon;
    const previousToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
    let menus = 0;
    let credentialLoads = 0;
    Zotero.MenuManager.registerMenu = (() => {
      menus++;
      throw new Error("inert startup attempted menu registration");
    }) as typeof register;
    // Even if the hook incorrectly continues, it cannot read a credential.
    ZoteroOpenAlexCredentialStore.prototype.load = async () => {
      credentialLoads++;
      return null;
    };
    try {
      await startRuntime(f.environment);
      assert.equal(
        credentialLoads,
        0,
        "inert startup must not start check-related services",
      );
      assert.equal(menus, 0, "inert startup must not register menus");
      assert.isTrue(
        f.notices.some((notice) => notice.kind === "store-stopped"),
      );
    } finally {
      Zotero.MenuManager.registerMenu = register;
      ZoteroOpenAlexCredentialStore.prototype.load = load;
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
    }
  });
});
