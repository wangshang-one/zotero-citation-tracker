import { KeptPrefs, SettingsPage } from "./settingsPage";
import {
  addLogins,
  gate,
  interceptLogin,
  loginsOf,
  removeLogins,
  sorted,
  type Login,
} from "./logins";
import { temporaryFolder, cleanUp } from "./trackerStoreFixtures";
import { until } from "./trackerStore/fixtures";
import { getPref } from "../src/utils/prefs";
import { assert } from "chai";
import { config } from "../package.json";
import { pluginInstance } from "./pluginInstance";

describe("native localization across real add-on disable and enable", function () {
  this.timeout(45000);
  const extensionOfTest = async () => {
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const extension = await AddonManager.getAddonByID(config.addonID);
    assert.exists(extension);
    return extension!;
  };
  const ready = () =>
    until(() => !!pluginInstance()?.data.initialized, "plugin startup");

  const copy = async (from: string, to: string) => {
    await IOUtils.makeDirectory(to);
    for (const path of await IOUtils.getChildren(from)) {
      const destination = PathUtils.join(to, PathUtils.filename(path));
      if ((await IOUtils.stat(path)).type === "directory")
        await copy(path, destination);
      else await IOUtils.copy(path, destination);
    }
  };

  // The runner compiles out default store startup. Supply the existing
  // startRuntime argument in the disposable package, so bootstrap, settings,
  // synchronization and shutdown all share the same module instance.
  async function withTracker(
    run: (ext: Awaited<ReturnType<typeof extensionOfTest>>) => Promise<void>,
  ) {
    const originalExtension = await extensionOfTest();
    const uri = (
      originalExtension as unknown as { getResourceURI(name: string): nsIURI }
    ).getResourceURI("");
    const original = uri.QueryInterface!(Ci.nsIFileURL).file;
    assert.isTrue(original.isDirectory());
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const manager = AddonManager as unknown as {
      installTemporaryAddon(file: nsIFile): Promise<unknown>;
    };
    const folder = await temporaryFolder();
    const source = PathUtils.join(folder, "package");
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(source);
    try {
      await copy(original.path, source);
      const script = PathUtils.join(
        source,
        "content",
        "scripts",
        config.addonRef + ".js",
      );
      const bundle = await IOUtils.readUTF8(script);
      const call = /\bstartRuntime\(\)/g;
      assert.lengthOf(
        [...bundle.matchAll(call)],
        1,
        "one bootstrap start in the test bundle",
      );
      // Initialize the lazy runtime module before constructing its production environment.
      const init = bundle.match(/\b(init_runtime\d*)\(\), runtime_exports/);
      assert.exists(init, "the runtime chunk initializer");
      const paths = JSON.stringify({
        directory: PathUtils.join(folder, "store"),
        deviceMarker: PathUtils.join(folder, "marker"),
        receipt: PathUtils.join(folder, "receipt"),
        oldFolder: PathUtils.join(folder, "absent"),
      });
      const launch =
        "startRuntime((()=>{" +
        init![1] +
        "();const env=productionRuntimeEnvironment().environment;const paths=" +
        paths +
        ";Object.assign(env.store,{directory:paths.directory,deviceMarker:paths.deviceMarker});Object.assign(env.firstStart,{receipt:paths.receipt,oldFolder:paths.oldFolder});return env;})())";
      await IOUtils.writeUTF8(
        script,
        bundle.replace(call, () => launch),
      );
      const prior = pluginInstance();
      await manager.installTemporaryAddon(file);
      await until(
        () =>
          pluginInstance() !== prior && !!pluginInstance()?.data.initialized,
        "synchronized host started",
      );
      await run(await extensionOfTest());
    } finally {
      const prior = pluginInstance();
      await manager.installTemporaryAddon(original);
      await until(
        () =>
          pluginInstance() !== prior && !!pluginInstance()?.data.initialized,
        "runner restored",
      );
      await cleanUp();
    }
  }

  // Measured on Zotero 11: neither disable() nor enable() waits for the plugin's
  // own shutdown and startup. So the new start is called while the write is still
  // held, and only the plugin keeps it behind the stop. An update waits. Zotero
  // registers the locales between enable() and startup(), and names the method in
  // its log in the same turn in which it calls it: `started` answers to that line.
  function replaceInstance(
    extension: Awaited<ReturnType<typeof extensionOfTest>>,
    update: boolean,
  ) {
    const log = Zotero.debug;
    const line = `Calling bootstrap method 'startup' for plugin ${config.addonID} `;
    let started = false;
    Zotero.debug = ((message: unknown, ...rest: unknown[]) => {
      if (String(message).startsWith(line)) started = true;
      return (log as (...args: unknown[]) => void).call(
        Zotero,
        message,
        ...rest,
      );
    }) as typeof log;
    const ended = (async () => {
      try {
        if (update) {
          await (extension as unknown as { reload(): Promise<void> }).reload();
          return;
        }
        await extension.disable();
        await extension.enable();
        await until(() => started, "Zotero called the new start");
      } finally {
        Zotero.debug = log;
      }
    })();
    return { ended, started: () => started };
  }

  for (const update of [false, true])
    it(
      "the first protected write spans " +
        (update ? "host reload" : "disable and enable"),
      async function () {
        const extension = await extensionOfTest();
        const site = "https://api.openalex.org";
        const key: Login = [
          site,
          "Zotero Craft OpenAlex API key",
          "OpenAlex",
          "fixture-held-first-save",
        ];
        assert.deepEqual(await loginsOf(site), []);
        const lock = gate();
        const restore = interceptLogin("addLoginAsync", async (run, args) => {
          if ((args[0] as nsILoginInfo).origin !== site) return run();
          await lock.hold();
          const result = await run();
          wrote = true;
          return result;
        });
        const instance = pluginInstance();
        let wrote = false;
        const reads: boolean[] = [];
        const search = interceptLogin(
          "searchLoginsAsync",
          async (run, args) => {
            if (
              (args[0] as { origin: string }).origin === site &&
              pluginInstance() !== instance
            )
              reads.push(wrote);
            return run();
          },
        );
        const page = await SettingsPage.open((window) =>
          pluginInstance()!.hooks.onPrefsEvent("load", { window }),
        );
        const request = Zotero.HTTP.request;
        let off: Promise<unknown> | undefined;
        try {
          Zotero.HTTP.request = (async () => {
            throw new Error("offline fixture");
          }) as typeof request;
          page.element<HTMLInputElement>("api-key").value = key[3];
          const check = page.element("check-openalex-connection");
          check.dispatchEvent(
            new check.ownerDocument!.defaultView!.Event("command"),
          );
          await Promise.race([
            lock.entered,
            until(() => false, "native add never started"),
          ]);
          let finished = false;
          const change = replaceInstance(extension, update);
          off = change.ended.then(() => {
            finished = true;
          });
          if (!update)
            await until(
              change.started,
              "the new start was called during the write",
            );
          await Zotero.Promise.delay(180);
          assert.strictEqual(pluginInstance(), instance);
          if (update) {
            assert.isFalse(
              finished,
              "bootstrap shutdown waits for the pending login",
            );
            assert.isFalse(change.started(), "no new start before the stop");
          }
          assert.isEmpty(reads);
          lock.release();
          await off;
          await until(
            () => pluginInstance() !== instance,
            "the old instance left",
          );
          await ready();
          assert.deepEqual(await loginsOf(site), sorted([key]));
          assert.notStrictEqual(instance, pluginInstance());
          assert.isTrue(
            reads[0],
            "the first startup search followed the stored key",
          );
          const again = await SettingsPage.open((window) =>
            pluginInstance()!.hooks.onPrefsEvent("load", { window }),
          );
          try {
            await until(
              () => again.element<HTMLInputElement>("api-key").value === key[3],
              "the new startup saw the stored key",
            );
          } finally {
            again.leave();
          }
        } finally {
          lock.release();
          search();
          restore();
          page.leave();
          try {
            await off;
            await extension.disable();
            await removeLogins(site);
          } finally {
            Zotero.HTTP.request = request;
            await extension.enable();
            await ready();
          }
        }
      },
    );

  for (const update of [false, true])
    it(
      "a held token rotation across " +
        (update ? "host reload" : "disable and enable") +
        " completes before the next search",
      async function () {
        this.timeout(60000);
        await withTracker(async (ext) => {
          const site = "https://fixture-upgrade.invalid";
          const email = "change@fixture.invalid";
          const login: Login = [
            site,
            "Zotero Craft Supabase refresh token",
            email,
            "held-refresh-0",
          ];
          const prefs = new KeptPrefs({
            supabaseProjectUrl: site,
            supabaseEmail: email,
            supabasePublishableKey: "sb_publishable_test_upgrade_key",
            syncMode: "manual",
            trackerSyncDeclined: true,
            trackerSyncAccount: "",
            trackerSyncMemory: "",
          });
          const http = Zotero.HTTP.request;
          const wait = gate();
          const old = pluginInstance()!;
          let stored = false;
          const arrivals: boolean[] = [];
          const spent: string[] = [];
          const pages: SettingsPage[] = [];
          const page = async () => {
            const current = await SettingsPage.open((win) =>
              pluginInstance()!.hooks.onPrefsEvent("load", { window: win }),
            );
            pages.push(current);
            return current;
          };
          const search = interceptLogin(
            "searchLoginsAsync",
            async (run, args) => {
              // The stopping instance compares the saved login before replacing it.
              if (
                pluginInstance() !== old &&
                (args[0] as { origin: string }).origin === site
              )
                arrivals.push(stored);
              return run();
            },
          );
          const write = interceptLogin(
            "modifyLoginAsync",
            async (run, args) => {
              const result = await run();
              if ((args[1] as nsILoginInfo).password === "held-refresh-1")
                stored = true;
              return result;
            },
          );
          let changing: Promise<unknown> | undefined;
          try {
            assert.isEmpty(await loginsOf(site));
            await addLogins(login);
            Zotero.HTTP.request = (async (_method, url, options) => {
              if (!String(url).startsWith(site + "/auth/v1/token"))
                throw new Error("offline");
              const token = JSON.parse(String(options?.body))
                .refresh_token as string;
              spent.push(token);
              const n = spent.length;
              if (n === 1) await wait.hold();
              const payload = {
                token_type: "bearer",
                expires_at: 4000000000,
                access_token: "held-access-" + n,
                refresh_token: "held-refresh-" + n,
                expires_in: 3600,
                user: { id: "a0000000-0000-4000-8000-000000000001", email },
              };
              return {
                status: 200,
                response: payload,
                responseText: JSON.stringify(payload),
                getResponseHeader: () => null,
              } as unknown as XMLHttpRequest;
            }) as typeof http;
            const first = await page();
            const key = first.element<HTMLInputElement>("api-key");
            const button = first.element("store-sync-action");
            const doc = key.ownerDocument!;
            const keyChange = new doc.defaultView!.Event("change", {
              bubbles: true,
            });
            const command = new doc.defaultView!.Event("command", {
              bubbles: true,
            });
            await wait.entered;
            let stopped = false;
            const change = replaceInstance(ext, update);
            changing = change.ended.then(() => {
              stopped = true;
            });
            if (!update)
              await until(
                change.started,
                "the new start was called during the refresh",
              );
            await Zotero.Promise.delay(200);
            if (update) {
              assert.isFalse(stopped);
              assert.isFalse(change.started(), "no new start before the stop");
            }
            const attempts = spent.length;
            assert.strictEqual(pluginInstance(), old);

            const beforeShutdown = spent.slice();
            let newWork = 0;
            const refuseLateWrite = async (
              run: () => Promise<unknown>,
              args: unknown[],
            ) => {
              if (
                (args[0] as nsILoginInfo).origin === "https://api.openalex.org"
              ) {
                newWork++;
                throw new Error("a stopping page attempted a key write");
              }
              return run();
            };
            const late = interceptLogin("addLoginAsync", refuseLateWrite);
            const modified = interceptLogin(
              "modifyLoginAsync",
              refuseLateWrite,
            );
            try {
              key.value = "refused-while-stopping";
              key.dispatchEvent(keyChange);
              button.dispatchEvent(command);
              await Zotero.Promise.delay(80);
              assert.equal(spent.length, attempts);
              assert.deepEqual(beforeShutdown, [login[3]]);
              assert.equal(
                newWork,
                0,
                "no key writes from a page of the stopping instance",
              );
            } finally {
              modified();
              late();
            }

            assert.isEmpty(
              arrivals,
              "the next startup cannot read during refresh",
            );
            wait.release();
            await changing;
            await until(
              () => pluginInstance() !== old,
              "the old instance left",
            );
            assert.isTrue(stored);
            await ready();
            assert.notStrictEqual(old, pluginInstance());
            await page();
            await until(
              () => spent.length === 2,
              "next instance restores its login",
            );
            assert.isTrue(
              arrivals[0],
              "the very first search followed persistence",
            );
            assert.deepEqual(spent, [login[3], "held-refresh-1"]);
            await until(
              () => !!pages.at(-1)?.visible("supabase-sign-out"),
              "signed in after rotating again",
            );
            assert.deepEqual(
              await loginsOf(site),
              sorted([[site, login[1], email, "held-refresh-2"]]),
            );
          } finally {
            wait.release();
            for (const opened of pages.reverse()) opened.leave();
            try {
              await changing;
            } finally {
              write();
              search();
              try {
                await ext.disable();
                await removeLogins(site);
              } finally {
                prefs.restore();
                Zotero.HTTP.request = http;
              }
            }
          }
        });
      },
    );

  it("replaces both documents and their assets across versions and a rebuild of the same version", async function () {
    this.timeout(120000);
    const extension = await extensionOfTest();
    const parent = Zotero.getMainWindow();
    const folder = await temporaryFolder();
    const base = "chrome://" + config.addonRef + "/content/";
    const names = ["citationCenter", "citationDestination"] as const;
    const assets = ["windowValues.css", "windowMenus.css"];
    const picture = "icons/favicon.png";

    const snapshot = async (url: string) => {
      const win = parent.openDialog(
        url,
        "",
        "chrome,dialog=no,width=360,height=240",
      ) as Window;
      try {
        await until(
          () =>
            win.document.documentURI === url &&
            win.document.readyState === "complete",
          "loaded " + url,
        );
        const doc = win.document;
        const image = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "img",
        ) as HTMLImageElement;
        image.src = base + picture;
        await image.decode();
        const canvas = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "canvas",
        ) as HTMLCanvasElement;
        const ctx = canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        ctx.drawImage(image, 0, 0, 1, 1);
        const sheets = [...doc.styleSheets].filter((sheet) =>
          assets.includes(sheet.href?.split("/").at(-1) ?? ""),
        );
        const text = (sheet: CSSStyleSheet): string =>
          [...sheet.cssRules]
            .map((rule) =>
              rule.type === 3
                ? text((rule as CSSImportRule).styleSheet!)
                : rule.cssText,
            )
            .join(" ");
        return {
          doc: doc.documentElement!.getAttribute("windowtype"),
          css: sheets.map(text).join(" "),
          marker: doc.documentElement!.getAttribute("data-fixture-build"),
          pixel: [...ctx.getImageData(0, 0, 1, 1).data],
          image: canvas.toDataURL(),
        };
      } finally {
        win.close();
        await until(() => win.closed, "window closed");
      }
    };
    // Make three new packages from the disposable runner's unpacked add-on.
    // The probe exposes its compiled function in that instance, so the
    // address below comes from the actual replacement, never this bundle.
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const manager = AddonManager as unknown as {
      installTemporaryAddon(file: nsIFile): Promise<unknown>;
    };
    const directory = (
      extension as unknown as { getResourceURI(name: string): nsIURI }
    ).getResourceURI("");
    const original = directory.QueryInterface!(Ci.nsIFileURL).file;
    assert.isTrue(
      original.isDirectory(),
      "the selected runner loads the unpacked test add-on",
    );
    const sources = original.path;

    const previous = getPref("centerWindowSize");
    const probe = () =>
      pluginInstance()!.data as unknown as {
        fixtureAddress: (name: (typeof names)[number]) => string;
      };
    const addresses = new Map<string, Set<string>>();
    const images = new Set<string>();
    let installed = false;
    try {
      const originalTime = pluginInstance()!.data.buildTime;
      assert.isNotEmpty(originalTime);
      for (const index of [0, 1, 2, 3]) {
        // 0 is the unversioned document. 1 to 2 changes the version alone,
        // 2 to 3 only the time of the build.
        const build = "0.28." + Math.min(index, 2);
        const time =
          index === 3 ? "2030-01-01T00:00:02Z" : "2030-01-01T00:00:01Z";
        const mark = "fixture-z11-" + index;
        const folderName = PathUtils.join(folder, mark);
        const content = PathUtils.join(folderName, "content");
        await copy(sources, folderName);
        const manifest = PathUtils.join(folderName, "manifest.json");
        const metadata = JSON.parse(await IOUtils.readUTF8(manifest)) as {
          version: string;
        };
        metadata.version = build;
        await IOUtils.writeUTF8(manifest, JSON.stringify(metadata));
        const script = PathUtils.join(
          content,
          "scripts",
          config.addonRef + ".js",
        );
        const bundle = await IOUtils.readUTF8(script);
        const bridge =
          "Zotero[" +
          JSON.stringify(config.addonInstance) +
          "].data.fixtureAddress = windowAddress;";
        // The build writes its time into bootstrap.js, which hands it to the bundle.
        const start = PathUtils.join(folderName, "bootstrap.js");
        const bootstrap = await IOUtils.readUTF8(start);
        assert.include(bootstrap, originalTime);
        await IOUtils.writeUTF8(
          start,
          bootstrap.replaceAll(originalTime, time),
        );
        const compiled = bundle.replaceAll(String(extension.version), build);
        assert.include(
          compiled,
          "windowAddress",
          "the candidate bundled its window-address function",
        );
        // esbuild emits an IIFE. Keep the observation inside its lexical scope.
        const end = compiled.lastIndexOf("})();");
        assert.isAbove(end, 0, "expected the test bundle wrapper");
        await IOUtils.writeUTF8(
          script,
          compiled.slice(0, end) + ";" + bridge + compiled.slice(end),
        );
        await IOUtils.writeUTF8(
          PathUtils.join(content, assets[0]),
          '@import url("windowMenus.css"); :root{--' + mark + ":sheet}",
        );
        await IOUtils.writeUTF8(
          PathUtils.join(content, assets[1]),
          ":root{--" + mark + "-import:imported}",
        );
        const canvas = parent.document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "canvas",
        ) as HTMLCanvasElement;
        const paint = canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        const color = [31 + index * 70, 20, 90, 255];
        paint.fillStyle = "rgb(" + color.slice(0, 3).join(",") + ")";
        paint.fillRect(0, 0, 300, 150);
        await IOUtils.write(
          PathUtils.join(content, ...picture.split("/")),
          Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), (c) =>
            c.charCodeAt(0),
          ),
        );
        for (const name of names) {
          const type =
            name === "citationCenter"
              ? "zoterocraft:citation-center"
              : "zoterocraft:destination";
          await IOUtils.writeUTF8(
            PathUtils.join(content, name + ".xhtml"),
            '<?xml version="1.0"?><?xml-stylesheet href="windowValues.css" type="text/css"?><window xmlns="http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul" windowtype="' +
              type +
              '" data-fixture-build="' +
              mark +
              '"/>',
          );
        }
        const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        file.initWithPath(folderName);
        const prior = pluginInstance();
        await manager.installTemporaryAddon(file);
        installed = true;
        await until(
          () =>
            !!pluginInstance()?.data.initialized && pluginInstance() !== prior,
          "new bootstrap " + build,
        );
        for (const name of names) {
          const plain = base + name + ".xhtml";
          const url = index === 0 ? plain : probe().fixtureAddress(name);
          const used = addresses.get(name) ?? new Set<string>();
          assert.equal(url.split(/[?#]/)[0], plain);
          assert.isFalse(
            used.has(url),
            "a fresh document address for " + build,
          );
          used.add(url);
          addresses.set(name, used);
          if (index) {
            assert.include(decodeURIComponent(url), build);
            assert.include(decodeURIComponent(url), time);
            assert.equal(probe().fixtureAddress(name), url);
          }
          const shot = await snapshot(url);
          assert.equal(shot.marker, mark);
          assert.equal(
            shot.doc,
            name === "citationCenter"
              ? "zoterocraft:citation-center"
              : "zoterocraft:destination",
          );
          assert.match(shot.css, new RegExp("--" + mark + ":\\s*sheet"));
          assert.match(
            shot.css,
            new RegExp("--" + mark + "-import:\\s*imported"),
          );
          assert.deepEqual(shot.pixel, color);
          images.add(shot.image);
        }
      }
      assert.equal(images.size, 4);
      assert.equal(getPref("centerWindowSize"), previous);
    } finally {
      if (installed) {
        await manager.installTemporaryAddon(original);
        await ready();
      }
      await cleanUp();
    }
  });

  it("keeps the native resource usable through disable, enable and repeated enable", async function () {
    if (!Zotero.isWin || !Zotero.version.startsWith("11.")) this.skip();
    const { AddonManager } = ChromeUtils.importESModule(
      "resource://gre/modules/AddonManager.sys.mjs",
    );
    const extension = await AddonManager.getAddonByID(config.addonID);
    const window = Zotero.getMainWindow();
    const selector = 'link[rel="localization"][href="browser/browser.ftl"]';
    const targetErrors = () =>
      Services.console
        .getMessageArray()
        .map((m) => m.message)
        .filter((m) => /uncaught exception: undefined|_resetColumns/.test(m));
    const before = targetErrors();
    const previousService = pluginInstance()?.data.relationships;
    assert.exists(previousService);
    let released = 0;
    previousService!.register({}, () => released++);
    try {
      await extension!.disable();
      await Zotero.Promise.delay(200);
      assert.equal(window.document.querySelectorAll(selector).length, 1);
      assert.deepEqual(targetErrors(), before);
      assert.equal(released, 1, "disable releases relationship owners");
      assert.isUndefined(pluginInstance(), "disabled instance is removed");
      const stopped = await Promise.allSettled([
        previousService!.getMetadata([]),
      ]);
      assert.equal(
        stopped[0].status,
        "rejected",
        "old service rejects new reads",
      );
    } finally {
      await extension!.enable();
    }
    const deadline = Date.now() + 10000;
    while (!pluginInstance()?.data.initialized && Date.now() < deadline) {
      await Zotero.Promise.delay(25);
    }
    assert.isTrue(pluginInstance()?.data.initialized);
    const nextService = pluginInstance()?.data.relationships;
    assert.exists(nextService);
    assert.notStrictEqual(nextService, previousService);
    assert.deepEqual((await nextService!.getMetadata([])).works, []);
    await extension!.enable();
    await Zotero.Promise.delay(200);
    assert.strictEqual(pluginInstance()?.data.relationships, nextService);
    assert.equal(released, 1, "repeated enable does not revisit old owners");
    assert.equal(window.document.querySelectorAll(selector).length, 1);
    const message = await window.document.l10n!.formatMessages([
      { id: "browser-window-close-button" },
    ]);
    assert.exists(message[0]);
    assert.deepEqual(targetErrors(), before);
  });
});
