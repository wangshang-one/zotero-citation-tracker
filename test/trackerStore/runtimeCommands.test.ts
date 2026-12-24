import { assert } from "chai";
import { config } from "../../package.json";
import { registerPrefsScripts } from "../../src/modules/preferenceScript";
import { applyDeveloperSyncImport } from "../../src/modules/syncDeveloperImport";
import { createCurrentSyncExportPreviewV2 } from "../../src/modules/syncExportV2";
import type { SyncApplyPlanV2 } from "../../src/modules/syncApplyV2";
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
import { assertRejects } from "../assertRejects";
import {
  cleanupRuntime,
  fakeLibrary,
  fixture,
  pause,
  running,
  assertFresh,
  initialState,
} from "./fixtures";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import { pluginInstance } from "../pluginInstance";
import {
  startAutomaticStateSync,
  stopAutomaticStateSync,
} from "../../src/modules/syncAutomatic";
import {
  startRealtimeStateSync,
  stopRealtimeStateSync,
  getRealtimeSyncStatus,
} from "../../src/modules/syncRealtime";
import { stopHostedSyncSessionRuntime } from "../../src/modules/supabaseRuntime";
import { whenUnreadViewSettled } from "../../src/modules/trackerStoreAccess";
import { registerFixtureItemMenu } from "./menuFixture";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";

describe("store-mode commands", function () {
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
      const monitor = runtime.write(change(true));
      let unmonitor: Promise<number> | undefined;
      try {
        await commit.entered;
        unmonitor =
          target === "papers"
            ? setPapersMonitored(library.items, false)
            : setCollectionsMonitored(
                [{ libraryID: 1, key: "CCCC3333" } as Zotero.Collection],
                false,
              );
        void unmonitor.catch(() => undefined);
      } finally {
        commit.release();
        await Promise.allSettled([monitor, unmonitor]);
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

  it("the v2 export and developer import entry points refuse the active store", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const preferences = initialState().payload;
    const plan: SyncApplyPlanV2 = {
      baseStateToken: JSON.stringify(Object.entries(preferences)),
      preferences,
      applied: { papers: 0, collections: 0, citations: 0 },
      changes: {
        papers: { added: 0, removed: 0, unchanged: 0 },
        collections: { added: 0, removed: 0, unchanged: 0 },
        citations: { updated: 0, unchanged: 0 },
      },
      retainedMissing: { targets: 0, citations: 0 },
    };
    assert.throws(
      () => createCurrentSyncExportPreviewV2(),
      /v2 export is not available with the tracker store/,
    );
    assert.match(
      String(await assertRejects(() => applyDeveloperSyncImport(plan))),
      /v2 import is not available with the tracker store/,
    );
    await assertFresh(f, runtime);
  });

  it("the preferences caller does not offer v2 import/export or hosted session and sync commands", async function () {
    const f = await fixture();
    await running(f);
    // A detached settings surface with the actual command IDs. Keep every
    // service unconfigured (and network denied by fakeLibrary) even if a
    // broken controller proceeds into its usual initialization.
    for (const name of [
      "supabaseProjectUrl",
      "supabasePublishableKey",
      "supabaseEmail",
    ])
      library.prefs.set(config.prefsPrefix + "." + name, "");
    library.prefs.set(config.prefsPrefix + ".syncMode", "manual");
    const host = Zotero.getMainWindow();
    const doc = host.document.implementation.createHTMLDocument(
      "Fixture preferences",
    );
    const root = doc.body!;
    const group = (id: string) => {
      const box = doc.createElement("groupbox");
      const label = doc.createElement("h2");
      label.id = `citationtracker-${id}-title`;
      box.setAttribute("aria-labelledby", label.id);
      box.append(label);
      root.append(box);
      return box;
    };
    const hosted = group("sync");
    const developer = group("sync-tools");
    const ids = [
      "export-sync-data",
      "import-sync-data",
      "apply-sync-import",
      "supabase-sign-in",
      "sync-now",
      "sync-mode",
      "automatic-sync-frequency",
    ];
    for (const id of ids) {
      const button = doc.createElement("button");
      button.id = "citationtracker-" + id;
      (id.includes("import") || id.includes("export")
        ? developer
        : hosted
      ).append(button);
    }
    const events = doc.createElement("div");
    const window = {
      document: doc,
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    } as unknown as Window;
    const join = PathUtils.join;
    PathUtils.join = ((...parts: string[]) =>
      parts[1] === "citation-tracker" && parts[2] === "local-state-v1"
        ? join(f.files.old, ...parts.slice(3))
        : join(...parts)) as typeof join;
    try {
      registerPrefsScripts(window);
      for (const id of ids) {
        const element = doc.getElementById(
          "citationtracker-" + id,
        ) as HTMLButtonElement | null;
        assert.isTrue(
          !element ||
            element.disabled ||
            Boolean(element.closest('[hidden]:not([hidden="false"])')),
          `${id} must be unavailable in store mode`,
        );
      }
    } finally {
      const event = doc.createEvent("Event");
      event.initEvent("unload", false, false);
      events.dispatchEvent(event);
      PathUtils.join = join;
    }
  });

  it("an inert store does not admit a scheduled or forced citation pass", async function () {
    const {
      startAutomaticCitationChecks,
      runAutomaticCitationCheck,
      stopAutomaticCitationChecks,
    } = await import("../../src/modules/automaticCheck");
    const { startTrackerRuntime } =
      await import("../../src/modules/trackerStore/runtime");
    const f = await fixture();
    f.environment.loadLegacyState = async () => {
      throw new Error("injected import failure");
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

  it("store-mode hosted service entry points do not start a timer or Realtime session", async function () {
    await running(await fixture());
    library.prefs.set(config.prefsPrefix + ".syncMode", "automatic");
    library.prefs.set(config.prefsPrefix + ".automaticSyncIntervalMinutes", 0);
    // Deliberately configured-looking synthetic values. No token can be read
    // or supplied even if an unfixed service attempts restoration.
    library.prefs.set(
      config.prefsPrefix + ".supabaseProjectUrl",
      "https://fixture.supabase.co",
    );
    library.prefs.set(
      config.prefsPrefix + ".supabasePublishableKey",
      "sb_publishable_fixture_only",
    );
    library.prefs.set(
      config.prefsPrefix + ".supabaseEmail",
      "fixture@example.invalid",
    );
    const timer = globalThis.setTimeout;
    const load = ZoteroSupabaseRefreshTokenStore.prototype.load;
    const delays: number[] = [];
    let loads = 0;
    globalThis.setTimeout = ((
      callback: Parameters<typeof setTimeout>[0],
      delay?: number,
      ...args: (void | undefined)[]
    ) => {
      delays.push(delay ?? 0);
      return timer(callback, delay, ...args);
    }) as typeof timer;
    ZoteroSupabaseRefreshTokenStore.prototype.load = async () => {
      loads++;
      return null;
    };
    try {
      startAutomaticStateSync();
      startRealtimeStateSync();
      assert.isEmpty(
        delays,
        "automatic hosted synchronization schedules no work",
      );
      assert.equal(getRealtimeSyncStatus(), "disabled");
      assert.equal(loads, 0);
    } finally {
      stopAutomaticStateSync();
      stopRealtimeStateSync();
      await stopHostedSyncSessionRuntime();
      ZoteroSupabaseRefreshTokenStore.prototype.load = load;
      globalThis.setTimeout = timer;
    }
  });

  it("the startup hook stays inert after a refused store start", async function () {
    const { startRuntime } = await import("../../src/hooks");
    const f = await fixture();
    f.environment.loadLegacyState = async () => {
      throw new Error("injected import failure");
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
        f.notices.some((notice) => notice.kind === "import-failed"),
      );
    } finally {
      Zotero.MenuManager.registerMenu = register;
      ZoteroOpenAlexCredentialStore.prototype.load = load;
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
    }
  });
});
