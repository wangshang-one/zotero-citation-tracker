import { assert } from "chai";
import { config } from "../../package.json";
import hooks, { startRuntime } from "../../src/hooks";
import { createPaperKeys } from "../../src/modules/paperData/paperKeys";
import { createPaperPart } from "../../src/modules/paperData/paperPart";
import {
  papers,
  startPapers,
  stopPapers,
} from "../../src/modules/paperData/paperPlugin";
import { PAPER_FILES } from "../../src/modules/paperData/contract";
import type { PaperPart } from "../../src/modules/paperData/serviceContract";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import type { TrackerStore } from "../../src/modules/trackerStore/contract";
import { trackerRuntime } from "../../src/modules/trackerStore/runtime";
import { pluginInstance } from "../pluginInstance";
import {
  ACCOUNT,
  COLLECTION_A,
  COLLECTION_B,
  HIGH_WRITER,
  PAPER_A,
  filesOf,
} from "../trackerStoreFixtures";
import {
  DATASET,
  close,
  environment,
  file,
  prepared,
  addressLook,
} from "../paperDataFixtures";
import {
  cleanupService,
  fixturePlaces,
  gate,
  keyStorage,
  noPictures,
  start,
  stopPaperOpening,
  within,
} from "../paperServiceFixtures";
import {
  cleanupRuntime,
  fakeLibrary,
  fixture,
  settledValue,
  until,
} from "./fixtures";
import { installation } from "./installation";

function isolateHooks() {
  const instance = pluginInstance()!;
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = {
    addon: globals.addon,
    ztoolkit: globals.ztoolkit,
    rootURI: globals.rootURI,
  };
  const toolkit = Object.create(instance.data.ztoolkit) as object;
  Object.defineProperty(toolkit, "unregisterAll", { value() {} });
  Object.assign(globals, {
    addon: {
      ...instance,
      data: {
        ...instance.data,
        ztoolkit: toolkit,
        initialized: false,
        alive: true,
      },
    },
    ztoolkit: toolkit,
    rootURI: "",
  });
  const {
    MenuManager: menus,
    PreferencePanes: panes,
    ItemTreeManager: columns,
  } = Zotero;
  const { registerMenu, unregisterMenu } = menus;
  const { register, unregister } = panes;
  const { registerColumn, unregisterColumn } = columns;
  const { load } = ZoteroOpenAlexCredentialStore.prototype;
  let menu = 0;
  menus.registerMenu = () => "paper-part-menu-" + ++menu;
  menus.unregisterMenu = () => true;
  panes.register = async () => "paper-part-preferences";
  panes.unregister = () => true;
  columns.registerColumn = () => "paper-part-column";
  columns.unregisterColumn = () => true;
  ZoteroOpenAlexCredentialStore.prototype.load = async () => null;
  return () => {
    Object.assign(menus, { registerMenu, unregisterMenu });
    Object.assign(panes, { register, unregister });
    Object.assign(columns, { registerColumn, unregisterColumn });
    ZoteroOpenAlexCredentialStore.prototype.load = load;
    (Zotero as unknown as Record<string, unknown>)[config.addonInstance] =
      instance;
    Object.assign(globals, before);
  };
}

function makePart(
  env: Awaited<ReturnType<typeof environment>>,
  enabled: boolean,
) {
  return createPaperPart({
    environment: env,
    settings: { enabled: () => enabled, service: () => false, port: () => 0 },
    keys: createPaperKeys(keyStorage()),
    library: {
      paper: async () => null,
      still: () => false,
      look: (paths) => addressLook(fixturePlaces(paths, () => false)),
    },
    text: { md5: async () => null, read: async () => null },
    pictures: noPictures,
    startService: start,
  });
}

describe("Paper part and citations through the plugin hooks", function () {
  this.timeout(120_000);
  let library: ReturnType<typeof fakeLibrary>;

  beforeEach(function () {
    library = fakeLibrary();
  });

  afterEach(async function () {
    try {
      await stopPapers();
    } finally {
      try {
        await cleanupService();
      } finally {
        try {
          await cleanupRuntime();
        } finally {
          library.restore();
        }
      }
    }
  });

  for (const mode of [
    "off",
    "locked",
    "damaged",
    "newer",
    "no-access",
    "disk-full",
    "opening hangs",
    "make throws",
  ] as const) {
    it(
      "starts, reads, writes and moves the real citation sync cursor with Paper part " +
        mode,
      async function () {
        const seed = await fixture();
        const seedBytes = await filesOf(seed.files.root);
        const pause = gate();
        const run = async (withPart: boolean) => {
          const files = await installation(seedBytes);
          // Use the same clock and ID stream for both Citation store copies.
          let serial = 0;
          files.randomId = () =>
            "95555555-5555-4555-8555-" +
            (++serial).toString(16).padStart(12, "0");
          const f = await fixture({}, files);
          const based = await environment();
          const env = Object.assign(based, { directory: files.directory });
          const stopReason =
            mode === "off" || mode === "opening hangs" || mode === "make throws"
              ? null
              : mode;
          const releaseFailure =
            withPart && stopReason
              ? await stopPaperOpening(env, stopReason)
              : undefined;
          if (withPart && mode === "opening hangs") {
            await close((await prepared(env)).store);
            await IOUtils.writeUTF8(
              file(env, "database"),
              "Broken paper database",
            );
            env.onStep = async (step) => {
              if (step === "before-repair") await pause.hold();
            };
          }
          const restore = isolateHooks();
          const errors: string[] = [];
          const saved = Zotero.logError;
          Zotero.logError = (error) => {
            errors.push(String(error));
          };
          let starting: Promise<void> | undefined;
          let openingPart: PaperPart | undefined;
          try {
            if (withPart)
              startPapers(() => {
                if (mode === "make throws")
                  throw new Error("PRIVATE_PAPER_CONSTRUCTION_862");
                const made = makePart(env, mode !== "off");
                if (mode === "opening hangs") openingPart = made;
                return made;
              });
            if (withPart && mode === "opening hangs") await pause.entered();
            let store: TrackerStore | undefined;
            f.environment.onStoreOpened = (opened) => {
              store = opened;
            };
            starting = startRuntime(f.environment);
            await within(
              starting,
              "citation hook while paper opening is blocked",
            );
            const runtime = trackerRuntime()!;
            assert.isTrue(runtime.projection.ready);
            assert.exists(settledValue(runtime.projection.summary(PAPER_A)));
            await runtime.setAccount(ACCOUNT);
            await runtime.write({
              collections: [{ path: COLLECTION_A, monitored: true }],
            });
            const outbox = await runtime.outbox(100);
            assert.isNotEmpty(outbox);
            await runtime.acknowledge(
              outbox.map(({ operationId }) => operationId),
              { from: "0", to: "7" },
            );
            assert.equal(await runtime.cursor(), "7");
            assert.equal(await store!.cursor(), "7");
            assert.isEmpty(await runtime.outbox(100));
            // A synthetic remote batch enters through the real synchronization store API.
            await runtime.apply(
              {
                collections: [
                  {
                    path: COLLECTION_B,
                    monitored: {
                      value: true,
                      stamp: { sequence: 500, writer: HIGH_WRITER },
                    },
                  },
                ],
              },
              "9",
            );
            assert.deepInclude(await store!.collections(), {
              path: COLLECTION_B,
              monitored: true,
            });
            assert.equal(await store!.cursor(), "9");
            if (withPart && stopReason) {
              await until(
                () => papers()?.state().state === "stopped",
                "paper store reports a stopped opening",
              );
              assert.deepEqual(papers()?.state(), {
                state: "stopped",
                reason: stopReason,
              });
            }
            if (withPart && mode === "make throws") {
              assert.isNull(papers());
              assert.isNotEmpty(errors);
              assert.notInclude(
                errors.join("\n"),
                "PRIVATE_PAPER_CONSTRUCTION_862",
              );
            }
            if (withPart && mode === "off") {
              assert.deepEqual(papers()?.state(), { state: "off" });
              assert.isFalse(await IOUtils.exists(file(env, "database")));
            }
            const shutting = hooks.onShutdown();
            if (withPart && mode === "opening hangs") {
              try {
                await until(
                  () => !trackerRuntime(),
                  "citations stop while papers are still opening",
                );
              } finally {
                pause.release();
              }
            }
            await shutting;
            assert.isNull(papers(), "plugin shutdown removes the part");
          } finally {
            if (withPart) pause.release();
            await Promise.allSettled([starting]);
            try {
              await hooks.onShutdown();
            } finally {
              try {
                if (openingPart)
                  assert.equal(
                    await openingPart.close(),
                    "closed",
                    "the abandoned opening finished closing",
                  );
                await releaseFailure?.();
              } finally {
                Zotero.logError = saved;
                restore();
              }
            }
          }
          const image = await filesOf(files.root);
          // Both stores use the same directory. Exclude only the paper store's own files.
          const paperFiles = Object.values(PAPER_FILES);
          return [...image]
            .filter(
              ([path]) =>
                !path
                  .split("/")
                  .some(
                    (part) =>
                      paperFiles.some((name) => part === name) ||
                      /^papers\.sqlite-(wal|shm|journal)$/.test(part),
                  ),
            )
            .sort(([a], [b]) => a.localeCompare(b));
        };
        const baseline = await run(false);
        assert.isNotEmpty(baseline);
        assert.deepEqual(await run(true), baseline);
      },
    );
  }

  for (const mode of ["fails", "hangs", "inert"] as const) {
    it(
      "uses the real paper store while the citation start " + mode,
      async function () {
        const env = await environment();
        const f = await fixture();
        const pause = gate();
        const restore = isolateHooks();
        const logError = Zotero.logError;
        Zotero.logError = () => {};
        let pending: Promise<void> | undefined;
        try {
          startPapers(() => makePart(env, true));
          if (mode === "hangs")
            f.environment.firstStart.step = (step) =>
              step === "before-open" ? pause.hold() : Promise.resolve();
          if (mode === "inert")
            f.environment.firstStart.step = async (step) => {
              if (step === "before-open")
                throw new Error("Citation opening failed");
            };
          if (mode === "fails")
            Zotero.MenuManager.registerMenu = () => {
              throw new Error("Citation setup failed");
            };
          pending = startRuntime(f.environment);
          const outcome = pending.then(
            () => null,
            (error: unknown) => error,
          );
          if (mode === "hangs") await pause.entered();
          else if (mode === "inert")
            assert.isNull(await within(outcome, "inert citation start"));
          else
            assert.match(
              String(await within(outcome, "failed citation start")),
              /Citation setup failed/,
            );
          assert.isNotOk(trackerRuntime());
          await until(
            () => papers()?.state().state === "running",
            "paper starts independently",
          );
          const part = papers()?.state();
          if (part?.state !== "running") throw new Error("Paper store missing");
          const id = await part.store.saveDataset(null, DATASET);
          assert.deepInclude(await part.store.datasets(), {
            object: id,
            body: DATASET,
          });
        } finally {
          pause.release();
          await Promise.allSettled([pending]);
          try {
            await hooks.onShutdown();
          } finally {
            Zotero.logError = logError;
            restore();
          }
        }
        assert.isNull(papers());
      },
    );
  }

  it("applies a preference change to the part started with production settings", async function () {
    const env = await environment();
    const target = Zotero.DataDirectory;
    const dir = Object.getOwnPropertyDescriptor(target, "dir");
    const prefs = Zotero.Prefs;
    const { registerObserver, unregisterObserver } = prefs;
    const byName = new Map<string, () => void>();
    const byToken = new Map<symbol, string>();
    const enabled = config.prefsPrefix + ".paperData.enabled";
    prefs.registerObserver = (name, handler, global) => {
      const pref = global ? name : "extensions.zotero." + name;
      const token = Symbol(pref);
      byName.set(pref, () => {
        handler(library.prefs.get(pref));
      });
      byToken.set(token, pref);
      return token;
    };
    prefs.unregisterObserver = (token) => {
      byName.delete(byToken.get(token)!);
      byToken.delete(token);
    };
    try {
      Object.defineProperty(target, "dir", {
        configurable: true,
        value: env.directory,
      });
      library.prefs.set(enabled, false);
      library.prefs.set(config.prefsPrefix + ".paperData.service", false);
      startPapers();
      const part = papers()!;
      assert.deepEqual(part.state(), { state: "off" });
      assert.sameMembers(
        [...byName.keys()],
        ["enabled", "service", "port"].map(
          (name) => config.prefsPrefix + ".paperData." + name,
        ),
      );
      library.prefs.set(enabled, true);
      byName.get(enabled)!();
      await until(
        () => part.state().state === "running",
        "preference observer applies the change",
      );
      assert.strictEqual(papers(), part);
      assert.isTrue(
        await IOUtils.exists(
          PathUtils.join(env.directory, "zotero-craft", PAPER_FILES.database),
        ),
      );
    } finally {
      try {
        await stopPapers();
      } finally {
        Object.assign(prefs, { registerObserver, unregisterObserver });
        if (dir) Object.defineProperty(target, "dir", dir);
        else Reflect.deleteProperty(target, "dir");
      }
    }
    assert.isEmpty(byToken);
  });

  it("closes the running part even if removing a preference observer throws", async function () {
    const actual = makePart(await environment(), true);
    const prefs = Zotero.Prefs;
    const { registerObserver, unregisterObserver } = prefs;
    let removals = 0;
    let closed: Awaited<ReturnType<PaperPart["close"]>> | undefined;
    prefs.registerObserver = () => Symbol();
    prefs.unregisterObserver = () => {
      if (++removals === 1) throw new Error("Observer could not be removed");
    };
    try {
      startPapers(() => ({
        ...actual,
        async close() {
          closed = await actual.close();
          return closed;
        },
      }));
      await until(
        () => actual.state().state === "running",
        "real paper store is open",
      );
      // The contract requires close even on observer failure. It leaves
      // reporting that failure to the shutdown boundary.
      await Promise.allSettled([stopPapers()]);
      assert.isAbove(removals, 0);
      assert.equal(closed, "closed");
      assert.deepEqual(actual.state(), { state: "off" });
      assert.isNull(papers());
    } finally {
      Object.assign(prefs, { registerObserver, unregisterObserver });
      await actual.close();
    }
  });

  it("starts production papers in onStartup before Zotero's citation startup barrier", async function () {
    const env = await environment();
    const pause = gate();
    const restore = isolateHooks();
    const globals = globalThis as unknown as Record<string, unknown>;
    const previousEnv = Object.getOwnPropertyDescriptor(globals, "__env__");
    const target = Zotero.DataDirectory;
    const dir = Object.getOwnPropertyDescriptor(target, "dir");
    const ready = Object.getOwnPropertyDescriptor(Zotero, "uiReadyPromise");
    let pending: Promise<void> | undefined;
    const startupBarrier = pause.hold();
    try {
      Object.defineProperty(target, "dir", {
        configurable: true,
        value: env.directory,
      });
      Object.defineProperty(Zotero, "uiReadyPromise", {
        configurable: true,
        value: startupBarrier,
      });
      library.prefs.set(config.prefsPrefix + ".paperData.enabled", true);
      library.prefs.set(config.prefsPrefix + ".paperData.service", false);
      globals.__env__ = "test";
      pending = hooks.onStartup();
      void pending.catch(() => {});
      await until(
        () => papers()?.state().state === "running",
        "public startup starts papers before citations",
      );
      assert.isFalse(addon.data.initialized);
      assert.isTrue(
        await IOUtils.exists(
          PathUtils.join(env.directory, "zotero-craft", PAPER_FILES.database),
        ),
      );
      pause.release();
      await within(
        pending,
        "public startup after releasing the citation barrier",
      );
      assert.isNotOk(
        trackerRuntime(),
        "the scaffold startup holds no citation store",
      );
      const part = papers()?.state();
      if (part?.state !== "running") throw new Error("Paper store missing");
      const id = await part.store.saveDataset(null, DATASET);
      assert.deepInclude(await part.store.datasets(), {
        object: id,
        body: DATASET,
      });
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
      try {
        await hooks.onShutdown();
      } finally {
        if (ready) Object.defineProperty(Zotero, "uiReadyPromise", ready);
        else Reflect.deleteProperty(Zotero, "uiReadyPromise");
        if (dir) Object.defineProperty(target, "dir", dir);
        else Reflect.deleteProperty(target, "dir");
        if (previousEnv) Object.defineProperty(globals, "__env__", previousEnv);
        else Reflect.deleteProperty(globals, "__env__");
        restore();
      }
    }
    assert.isNull(papers());
  });
});
