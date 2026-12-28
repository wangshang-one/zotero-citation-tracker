// The change from Zotero Citation Tracker 0.25.0 to Zotero Craft with both plugins really
// installed in a real Zotero (doc/design/NEW_NAMES_DESIGN.md, "Critical cases"):
//   node scripts/test-former-plugin.mjs <xpi of 0.25.0> <xpi of this version>
// ZOTERO_PLUGIN_ZOTERO_BIN_PATH names Zotero. Windows only. It takes about two minutes.
//
// Then a Zotero is killed while this version gives the folders of a killed 0.25.0 their new
// names (doc/design/ONE_STATE_DESIGN.md, "The names of the folders"): before the first
// renaming, after each of the three and after the first login that follows them. Another one
// starts on what that left.
//
// Zotero runs headless with a profile, a data folder and a home of its own in the system's
// temp folder. The id of this computer is outside of both, in the user's local folder for
// programs, so that is a new one too, and an add-on of this script looks at the places
// before either plugin is installed. The project of the synchronization is played by that
// add-on, and no request leaves the computer. Site, account and keys are invented.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const LIMIT = 180_000;
const FORMER = "zotero-citation-tracker@wangshang-one";
const PREFIXES = {
  former: "extensions.zotero.citationtracker.",
  now: "extensions.zotero.zoterocraft.",
};
const REALMS = {
  "Citation Tracker OpenAlex API key": "Zotero Craft OpenAlex API key",
  "Citation Tracker Supabase refresh token":
    "Zotero Craft Supabase refresh token",
};
const PROJECT = "https://project.example.invalid";
const DOCUMENT = "7b1f0c52-6d0e-4c43-9a55-0f7a2f1c9d10";
const OWNER = "0c9a4b7e-3f52-4d0b-8a61-5e2d7c4b1a90";

/* global Zotero, Services, IOUtils, ChromeUtils, Cc, Ci, URL, setTimeout */

/**
 * The add-on that acts for the user, as the text of its bootstrap.js: it runs in Zotero
 * and knows nothing of this file but `run`, which each start of Zotero gets.
 */
async function driver() {
  const run = JSON.parse(Services.env.get("FORMER_PLUGIN_RUN"));
  const result = { dialogs: [], calls: [], pid: Services.appinfo.processID };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (what, look) => {
    for (const end = Date.now() + 60_000; Date.now() < end; await wait(100)) {
      const found = await look();
      if (found) return found;
    }
    throw new Error(`Waited in vain: ${what}`);
  };
  const tell = () =>
    IOUtils.writeUTF8(run.out, JSON.stringify(result), {
      tmpPath: `${run.out}.tmp`,
    });
  const quit = () => Services.startup.quit(Ci.nsIAppStartup.eForceQuit);

  // Nothing else starts when a place is not that of the test.
  const places = [
    ...["LocalAppData", "AppData", "ProfD"].map(
      (key) => Services.dirsvc.get(key, Ci.nsIFile).path,
    ),
    Zotero.DataDirectory.dir,
  ];
  const strange = places.find((path) => !path.startsWith(`${run.root}\\`));
  if (strange) {
    result.failed = `Not a place of the test: ${strange}`;
    await tell();
    quit();
    await new Promise(() => {});
  }

  /** The messages, read and closed as the user does. */
  Services.obs.addObserver((window) => {
    const { document } = window;
    result.dialogs.push(document.getElementById("infoBody").textContent);
    document.getElementById("commonDialog").getButton("accept").click();
  }, "common-dialog-loaded");

  // The project. What it does not know gets no answer, whoever asks.
  let { revision } = run;
  Zotero.HTTP.request = async (_method, url, options = {}) => {
    const { origin, pathname, search } = new URL(url);
    if (origin !== run.project) throw new Error("No connection");
    const body = JSON.parse(options.body ?? "null");
    const path = pathname + search;
    result.calls.push({ path, body });
    const answers = {
      token: () => ({
        access_token: "invented-access",
        refresh_token: "invented-refresh",
        expires_in: 3600,
        user: { id: run.owner },
      }),
      _join: () => ({ document: run.document }),
      _push: () => {
        if (run.offline) throw new Error("No connection");
        return { previous: revision, revision: ++revision };
      },
      _pull: () => ({ batch: {}, next: revision, revision }),
    };
    const name = Object.keys(answers).find((end) => pathname.endsWith(end));
    if (!name) throw new Error("No connection");
    return { status: 200, response: answers[name]() };
  };

  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs",
  );
  const install = async (path) => {
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(path);
    await (await AddonManager.getInstallForFile(file)).install();
  };
  const formerRuns = () =>
    until("0.25.0 runs", () => Zotero.CitationTracker?.data.initialized);
  /** How many styles of the new plugin a main window has that opens now. */
  const inNewWindow = async () => {
    const before = new Set(Zotero.getMainWindows());
    Zotero.openMainWindow();
    const window = await until("another main window", () =>
      Zotero.getMainWindows().find(
        (one) => !before.has(one) && one.ZoteroPane?.itemsView,
      ),
    );
    await wait(3000);
    const found = window.document.querySelectorAll(
      'style[id^="zoterocraft-"], style[id^="zotero-craft-"]',
    ).length;
    window.close();
    return found;
  };
  const collection = (name) =>
    Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID).find(
      (one) => one.name === name,
    );
  /** The entry of the menu of a collection, as 0.25.0 registers it. */
  const monitor = async (name) => {
    const [menu] = Zotero.MenuManager._menuManager
      .getCustomMenuOptions("main/library/collection")
      .filter(({ pluginID }) => pluginID === run.former);
    const row = { isCollection: () => true, ref: collection(name) };
    menu.menus[0].menus[2].onCommand({}, { collectionTreeRows: [row] });
    // It stands in the outbox when the plugin tries to send it.
    const { key } = row.ref;
    await until(`${name} is to be sent`, () =>
      result.calls.some(
        ({ path, body }) =>
          path.endsWith("_push") && JSON.stringify(body).includes(key),
      ),
    );
  };
  const link = async () => {
    const pane = Zotero.PreferencePanes.pluginPanes.find(
      ({ pluginID }) => pluginID === run.former,
    );
    const window = Zotero.Utilities.Internal.openPreferences(pane.id);
    const part = (name) =>
      window.document?.getElementById(`citationtracker-${name}`);
    const button = await until("the button to link", () => {
      const found = part("store-sync-action");
      return found && !found.hidden && !found.disabled && found;
    });
    part("supabase-project-url").value = run.project;
    part("supabase-publishable-key").value = "sb_publishable_invented_0000000";
    part("supabase-email").value = "one@example.invalid";
    part("supabase-password").value = "invented";
    button.doCommand();
    await until("0.25.0 is linked and has fetched all", () =>
      result.calls.some(({ path }) => path.endsWith("_summary")),
    );
    window.close();
  };

  /**
   * Lets the new plugin start and holds the whole program at one place of that start: its
   * main thread never goes on from there, so nothing of the plugin does, until this
   * Zotero is killed. The build that is tested knows nothing of it:
   * - `settings`: Zotero tells of each change of a preference within that change, and the
   *   last former one is cleared before the plugin looks at a folder;
   * - a folder: its new name is looked for in every turn of the main thread. The plugin
   *   asks the system for both names after each renaming, and gets that answer in a later
   *   turn than the one that is waiting here already;
   * - `logins`: the login manager tells of each change within it.
   */
  const standAt = async (place) => {
    await Services.logins.initializationPromise;
    const fileOf = (path) => {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(path);
      return file;
    };
    const stand = () => {
      result.stands = place;
      result.realms = [run.project, "https://api.openalex.org"]
        .flatMap((site) => Services.logins.findLogins(site, null, ""))
        .map(({ httpRealm }) => httpRealm)
        .sort();
      // At once, because nothing that is waited for comes any more.
      const file = fileOf(`${run.out}.tmp`);
      const stream = Cc[
        "@mozilla.org/network/file-output-stream;1"
      ].createInstance(Ci.nsIFileOutputStream);
      stream.init(file, 0x02 | 0x08 | 0x20, 0o600, 0);
      const text = JSON.stringify(result);
      stream.write(text, text.length);
      stream.close();
      file.renameTo(null, fileOf(run.out).leafName);
      for (;;);
    };
    if (place === "settings") {
      const former = Services.prefs.getBranch(run.prefixes.former);
      const left = () =>
        former.getChildList("").some((name) => former.prefHasUserValue(name));
      if (!left()) throw new Error("There is no former setting");
      Services.prefs.addObserver(run.prefixes.former, () => left() || stand());
    } else if (place === "logins")
      Services.obs.addObserver(stand, "passwordmgr-storage-changed");
    else {
      const folder = fileOf(run.folders[place]);
      const look = () => {
        if (folder.exists()) stand();
        Services.tm.dispatchToMainThread(look);
      };
      look();
    }
    setTimeout(() => {
      result.failed = `The plugin never came to this place: ${place}`;
      void tell();
    }, 60_000);
  };

  const stages = {
    /** 0.25.0 alone: installed, set up, linked, with one change that was sent. */
    async setUp() {
      await Zotero.Users.setCurrentUserID(4711);
      for (const name of ["Sent", "Waiting"])
        await new Zotero.Collection({ name }).saveTx();
      const prefs = Services.prefs.getBranch(run.prefixes.former);
      prefs.setIntPref("citationCenterSidebarWidth", 333);
      prefs.setBoolPref("trackerSyncDeclined", true);
      // 0.25.0 makes the login of it.
      prefs.setStringPref("openAlexApiKey", "invented-key");
      await install(run.files.former);
      await formerRuns();
      await link();
      await monitor("Sent");
    },
    /** The next start of it has a change that it cannot send, and is killed. */
    async killed() {
      await formerRuns();
      await monitor("Waiting");
    },
    /** This version is installed while 0.25.0 runs; then the user switches that off. */
    async beside() {
      await formerRuns();
      await install(run.files.now);
      await until("the message", () => result.dialogs.length);
      await wait(3000);
      result.runsBeside = Boolean(Zotero.ZoteroCraft?.data.initialized);
      const former = await AddonManager.getAddonByID(run.former);
      await former.disable();
      await until("0.25.0 has ended", () => !Zotero.CitationTracker);
    },
    /** A start with 0.25.0 switched off; then the user removes it. */
    async switchedOff() {
      await until("the message", () => result.dialogs.length);
      await wait(3000);
      result.inNewWindow = await inNewWindow();
      result.runsBeside = Boolean(Zotero.ZoteroCraft?.data.initialized);
      const former = await AddonManager.getAddonByID(run.former);
      result.wasInstalled = Boolean(former);
      await former.uninstall();
    },
    /** The start after the removal. */
    async alone() {
      await until("the new plugin runs", () => {
        if (result.dialogs.length)
          throw new Error(`A message: ${result.dialogs.join(" ")}`);
        return Zotero.ZoteroCraft?.data.initialized;
      });
      await until("something is sent", () =>
        result.calls.some(({ path }) => path.endsWith("_push")),
      );
      await wait(run.offline ? 500 : 5000);
      if (!run.offline) result.inNewWindow = await inNewWindow();
    },
  };
  const act = async () => {
    try {
      await Zotero.uiReadyPromise;
      await stages[run.stage]();
    } catch (error) {
      result.failed = `${error}\n${error.stack ?? ""}`;
    }
    result.revision = revision;
    result.prefs = {};
    for (const [name, prefix] of Object.entries(run.prefixes)) {
      const branch = Services.prefs.getBranch(prefix);
      result.prefs[name] = {};
      for (const key of branch.getChildList("").sort())
        if (branch.prefHasUserValue(key))
          result.prefs[name][key] =
            branch.getPrefType(key) === branch.PREF_STRING
              ? branch.getStringPref(key)
              : branch.getPrefType(key) === branch.PREF_INT
                ? branch.getIntPref(key)
                : branch.getBoolPref(key);
    }
    result.logins = (await Services.logins.getAllLogins())
      .map((login) => [
        login.origin,
        login.httpRealm,
        login.username,
        login.password,
      ])
      .sort();
    await tell();
    if (!run.kill) quit();
  };
  // Zotero starts the other plugins after this one has answered.
  if (run.place) await standAt(run.place);
  else void act();
}

/* ------------------------------------------------------------ the computer --- */

function make(root) {
  const at = (...names) => join(root, ...names);
  const add = at("driver");
  for (const folder of [
    add,
    at("data"),
    at("profile", "extensions"),
    at("home", "AppData", "Local"),
    at("home", "AppData", "Roaming"),
  ])
    mkdirSync(folder, { recursive: true });
  const id = "driver@example.invalid";
  writeFileSync(
    join(add, "manifest.json"),
    JSON.stringify({
      manifest_version: 2,
      name: "Driver",
      version: "1.0",
      applications: {
        zotero: {
          id,
          update_url: "https://example.invalid/update.json",
          strict_min_version: "9.999",
          strict_max_version: "10.0.*",
        },
      },
    }),
  );
  writeFileSync(
    join(add, "bootstrap.js"),
    `function install() {}
function shutdown() {}
function uninstall() {}
${driver}
function startup() { return driver(); }
`,
  );
  writeFileSync(at("profile", "extensions", id), add);
  const prefs = {
    "extensions.autoDisableScopes": 0,
    "extensions.enabledScopes": 15,
    "extensions.update.enabled": false,
    "app.update.enabled": false,
    "extensions.zotero.useDataDir": true,
    "extensions.zotero.dataDir": at("data"),
    "extensions.zotero.firstRun2": false,
    "extensions.zotero.firstRunGuidance": false,
    "extensions.zotero.httpServer.enabled": false,
    "extensions.zotero.automaticScraperUpdates": false,
    "extensions.zoteroWinWordIntegration.skipInstallation": true,
    "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
    // Whatever Zotero or a plugin asks for beside the project ends here.
    "network.proxy.type": 1,
    "network.proxy.http": "127.0.0.1",
    "network.proxy.http_port": 9,
    "network.proxy.ssl": "127.0.0.1",
    "network.proxy.ssl_port": 9,
    "network.proxy.no_proxies_on": "",
  };
  writeFileSync(
    at("profile", "user.js"),
    Object.entries(prefs)
      .map(
        ([name, value]) =>
          `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`,
      )
      .join(""),
  );
}

/** The three folders by one of their names. */
const foldersOf = (root, former) => ({
  store: join(root, "data", former ? "citation-tracker" : "zotero-craft"),
  profile: join(root, "profile", former ? "citation-tracker" : "zotero-craft"),
  device: join(
    root,
    ...["home", "AppData", "Local"],
    former ? "Citation Tracker" : "Zotero Craft",
  ),
});

/** Every file and folder in it with its content and the time of its last change. */
function treeOf(folder) {
  const tree = {};
  for (const entry of readdirSync(folder, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    tree[path.slice(folder.length)] = entry.isDirectory()
      ? "folder"
      : `${createHash("sha256").update(readFileSync(path)).digest("hex")} ${statSync(path).mtimeMs}`;
  }
  return tree;
}
const treesOf = (folders) =>
  Object.fromEntries(
    Object.entries(folders).map(([name, folder]) => [name, treeOf(folder)]),
  );

/** What a store holds that nobody has open, read from a copy of its files. */
function storeIn(root, folder) {
  const copy = mkdtempSync(join(root, "copy-"));
  cpSync(folder, copy, { recursive: true });
  const db = new DatabaseSync(join(copy, "state.sqlite"));
  const all = (sql) => db.prepare(sql).all().map(Object.values);
  const held = {
    id: all("SELECT value FROM meta WHERE key = 'store'"),
    collections: all("SELECT * FROM collections ORDER BY path"),
    writers: all("SELECT uuid FROM writers ORDER BY uuid"),
    waiting: all("SELECT op, payload FROM outbox ORDER BY id"),
  };
  db.close();
  return held;
}

const zoteros = new Set();
/** Ends this Zotero and what it has started, and no other. */
function end(pid) {
  try {
    execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } catch {
    // It has ended by itself.
  }
}

/** One run of Zotero: from its start until the driver has done its stage. */
async function start(root, files, stage, options = {}) {
  const out = join(root, `${stage}.json`);
  rmSync(out, { force: true });
  const run = {
    stage,
    root,
    out,
    files,
    former: FORMER,
    prefixes: PREFIXES,
    project: PROJECT,
    document: DOCUMENT,
    owner: OWNER,
    revision: 0,
    ...options,
  };
  const home = join(root, "home");
  const zotero = spawn(
    process.env.ZOTERO_PLUGIN_ZOTERO_BIN_PATH,
    ["-profile", join(root, "profile"), "-no-remote", "-purgecaches"],
    {
      stdio: "ignore",
      env: {
        ...process.env,
        MOZ_HEADLESS: "1",
        USERPROFILE: home,
        LOCALAPPDATA: join(home, "AppData", "Local"),
        APPDATA: join(home, "AppData", "Roaming"),
        FORMER_PLUGIN_RUN: JSON.stringify(run),
      },
    },
  );
  zoteros.add(zotero.pid);
  const ended = new Promise((resolve) => zotero.once("exit", resolve));
  const limit = Date.now() + LIMIT;
  const before = (what) => {
    if (Date.now() > limit) throw new Error(`${stage}: ${what}`);
    return sleep(200);
  };
  while (!existsSync(out)) await before("Zotero did not finish the stage");
  const result = JSON.parse(readFileSync(out, "utf8"));
  if (options.kill) {
    end(result.pid);
    end(zotero.pid);
  }
  let over = false;
  void ended.then(() => (over = true));
  while (!over) await before("Zotero did not quit");
  // The program that was started can end before the one that it started.
  for (;;) {
    try {
      process.kill(result.pid, 0);
    } catch {
      break;
    }
    await before("Zotero did not end");
  }
  zoteros.delete(zotero.pid);
  if (result.failed) throw new Error(`${stage}: ${result.failed}`);
  return result;
}

/* ---------------------------------------------------------------- the case --- */

/** Those that are there: none, where a test expects it. */
const none = (folders) =>
  Object.values(folders).filter((folder) => existsSync(folder));
/** The calls of the synchronization by the last word of their name. */
const callsOf = ({ calls }, word) =>
  calls.filter(({ path }) => path.endsWith(word));

/** What a computer has: the data folder and the profile of Zotero, and the user's own. */
const PLACES = ["data", "profile", "home"];
/** Puts these places of `from` in the place of those of `to`. */
function replace(from, to, names = PLACES) {
  for (const name of names) {
    rmSync(join(to, name), {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 200,
    });
    cpSync(join(from, name), join(to, name), {
      recursive: true,
      preserveTimestamps: true,
    });
  }
}

/** The places at which a start is killed, in their order, with the folders that have
 * their new names there. */
const DEATHS = [
  ["settings", "before the first renaming", []],
  ["store", "after the store was renamed", ["store"]],
  ["profile", "after the receipt was, too", ["store", "profile"]],
  [
    "device",
    "after the id was, too, and before anything that follows the folders",
    ["store", "profile", "device"],
  ],
  [
    "logins",
    "at the first login after the folders",
    ["store", "profile", "device"],
  ],
];
const TRIES = 5;

/**
 * Kills this version at each of these places on the computer that `left` is a copy of, and
 * starts it again there. The changes that wait are never sent, so that they can be seen.
 */
async function testDeaths(root, files, left, passed) {
  const former = foldersOf(root, true);
  const now = foldersOf(root, false);
  const names = Object.keys(former);
  /** The files that a store writes when it is opened. */
  const own =
    /^.(state|previous)\.sqlite(-wal|-shm|-journal)?$|^.changes\.log$/;

  for (const [place, what, renamed] of DEATHS) {
    let trees, held;
    for (let tries = 1; ; tries++) {
      replace(left, root);
      trees = treesOf(former);
      held = storeIn(root, former.store);
      assert.ok(held.waiting.length, "a change waits");
      assert.ok(
        trees.store["\\state.sqlite-wal"] && trees.store["\\changes.log"],
        "0.25.0 was killed: the database is not whole without the files beside it",
      );
      const died = await start(root, files, "dies", {
        ...{ place, folders: now, offline: true, kill: true },
      });
      assert.equal(died.stands, place);

      // Whatever the moment was: every folder is whole under one of its names.
      const found = names.filter((name) => existsSync(now[name]));
      for (const name of names) {
        const [there, other] = found.includes(name)
          ? [now[name], former[name]]
          : [former[name], now[name]];
        assert.ok(!existsSync(other), `${what}: nothing is at ${other}`);
        assert.deepEqual(treeOf(there), trees[name], `${what}: ${there}`);
      }
      // The logins say whether something after the folders has begun.
      const begun = died.realms.some((realm) => !(realm in REALMS));
      if (
        found.join() === renamed.join() &&
        begun === (place === "logins") &&
        died.realms.length === 2
      )
        break;
      console.log(
        `     again: not ${what}, but with ${found.join(", ") || "nothing"} renamed${begun ? " and a login" : ""}`,
      );
      assert.ok(tries < TRIES, `${what}: not met in ${TRIES} starts`);
    }

    const again = await start(root, files, "alone", { offline: true }).catch(
      (cause) => {
        const there = [...none(former), ...none(now)].join(", ");
        throw new Error(`killed ${what}: the next start left ${there}`, {
          cause,
        });
      },
    );
    assert.deepEqual(again.dialogs, [], `${what}: no message, no question`);
    assert.deepEqual(none(former), [], `${what}: no former name is left`);
    for (const name of names) {
      const after = treeOf(now[name]);
      for (const [file, content] of Object.entries(trees[name]))
        if (name === "store" && own.test(file))
          assert.ok(
            file in after || /-(wal|shm)$/.test(file),
            `${what}: ${file}`,
          );
        else assert.equal(after[file], content, `${what}: ${name}${file}`);
    }
    assert.deepEqual(storeIn(root, now.store), held, `${what}: the store`);
    const device = readFileSync(join(now.device, "device-id"), "utf8").trim();
    for (const { body } of callsOf(again, "_push"))
      assert.equal(body.p_device, device, `${what}: the same computer`);
    assert.deepEqual(callsOf(again, "_join"), [], `${what}: no new link`);
    assert.deepEqual(again.prefs.former, {}, `${what}: the settings`);
    assert.deepEqual(
      again.logins.map(([, realm]) => realm).sort(),
      Object.values(REALMS),
      `${what}: the logins`,
    );
    passed(`killed ${what}, the next start goes on with everything`);
  }
}

async function test(root, files) {
  const former = foldersOf(root, true);
  const now = foldersOf(root, false);
  const passed = (what) => console.log(`ok   ${what}`);

  const setUp = await start(root, files, "setUp");
  assert.equal(setUp.logins.length, 2, "0.25.0 has made both logins");
  const { revision } = setUp;
  await start(root, files, "killed", { revision, offline: true, kill: true });
  assert.deepEqual(none(now), [], "0.25.0 knows no other names");
  passed("0.25.0 is linked, with a change that only this computer has");
  // The folders that the killed one left, as in their places.
  const killed = join(root, "killed");
  for (const [name, folder] of Object.entries(former))
    cpSync(folder, foldersOf(killed, true)[name], {
      recursive: true,
      preserveTimestamps: true,
    });

  /** The new plugin has done nothing but say its message. */
  const assertAside = (result) => {
    assert.equal(result.runsBeside, false, "the new plugin does not run");
    assert.ok(result.dialogs.length, "it has said why");
    for (const text of result.dialogs)
      assert.match(text, /Zotero Citation Tracker/);
    assert.deepEqual(none(now), [], "no folder has a new name");
    assert.deepEqual(result.prefs.now, {}, "no setting has a new name");
    assert.deepEqual(
      result.logins.map(([, realm]) => realm).sort(),
      Object.keys(REALMS),
      "the logins have their former realms",
    );
    for (const { path } of result.calls)
      assert.doesNotMatch(path, /zotero_craft/, "it asks the project nothing");
  };
  const beside = await start(root, files, "beside", {
    revision,
    offline: true,
  });
  assertAside(beside);
  passed("beside the active 0.25.0 it touches nothing and says so");

  const trees = treesOf(former);
  const held = storeIn(root, former.store);
  assert.equal(held.collections.length, 2);
  assert.ok(held.waiting.length, "a change waits");
  const device = readFileSync(join(former.device, "device-id"), "utf8");
  const off = await start(root, files, "switchedOff", { revision });
  assert.equal(off.wasInstalled, true);
  assertAside(off);
  assert.equal(
    off.inNewWindow,
    0,
    "nothing of it in a window that opens later",
  );
  assert.deepEqual(off.calls, [], "nobody asks the project anything");
  assert.deepEqual(off.prefs.former, beside.prefs.former);
  assert.deepEqual(off.logins, beside.logins);
  assert.deepEqual(treesOf(former), trees, "every file is as it was");
  passed("beside the 0.25.0 that is switched off, too");

  // The computer after the removal, once with the folders of now and once with those that
  // the killed one left.
  const removed = join(root, "removed");
  replace(root, removed);
  const left = join(root, "left");
  replace(root, left);
  for (const [name, folder] of Object.entries(foldersOf(left, true))) {
    rmSync(folder, { recursive: true });
    cpSync(foldersOf(killed, true)[name], folder, {
      recursive: true,
      preserveTimestamps: true,
    });
  }
  await testDeaths(root, files, left, passed);
  replace(removed, root);

  const alone = await start(root, files, "alone", { revision });
  assert.deepEqual(alone.dialogs, [], "no message and no question");
  assert.ok(alone.inNewWindow, "a window that opens later has its styles");
  assert.deepEqual(none(former), [], "no folder has its former name");
  assert.deepEqual(alone.prefs.former, {}, "no setting has its former name");
  for (const name of [
    "citationCenterSidebarWidth",
    "trackerSyncDeclined",
    "syncMode",
    "supabaseProjectUrl",
    "supabasePublishableKey",
    "supabaseEmail",
  ]) {
    assert.ok(name in off.prefs.former, `${name} was set`);
    assert.equal(alone.prefs.now[name], off.prefs.former[name], name);
  }
  assert.deepEqual(
    alone.logins,
    off.logins
      .map(([site, realm, ...rest]) => [site, REALMS[realm], ...rest])
      .sort(),
    "both logins, with the same users and passwords",
  );
  passed("after its removal the settings and both logins are there");

  const after = storeIn(root, now.store);
  assert.deepEqual(after.id, held.id, "the same store");
  assert.deepEqual(after.collections, held.collections);
  assert.deepEqual(after.writers, held.writers);
  assert.equal(
    readFileSync(join(now.device, "device-id"), "utf8"),
    device,
    "the same computer",
  );
  passed("it is the same store of the same computer");

  assert.deepEqual(after.waiting, [], "nothing waits any more");
  for (const { path } of alone.calls)
    assert.match(path, /^\/(auth\/v1\/|rest\/v1\/(rpc\/)?zotero_craft_sync_)/);
  assert.deepEqual(callsOf(alone, "_join"), [], "no new link");
  assert.deepEqual(callsOf(alone, "=password"), [], "no new sign-in");
  const pushes = callsOf(alone, "_push").map(({ body }) => body);
  const [waiting] = held.collections
    .map(([path]) => path)
    .filter((path) => held.waiting.some((entry) => entry[1].includes(path)));
  assert.ok(waiting, "the change that waited names its collection");
  assert.equal(
    pushes.filter((body) => JSON.stringify(body).includes(waiting)).length,
    1,
    "the change that waited is sent once",
  );
  for (const { p_device, p_document } of pushes) {
    assert.equal(p_device, device.trim());
    assert.equal(p_document, DOCUMENT);
  }
  passed("what waited is sent once, under the same link");
}

/* ----------------------------------------------------------------------------- */

const given = process.argv.slice(2).map((path) => resolve(path));
const problem =
  process.platform !== "win32"
    ? "This test needs Windows."
    : given.length !== 2 || !given.every((path) => existsSync(path))
      ? "Name the xpi of 0.25.0 and that of this version."
      : !existsSync(process.env.ZOTERO_PLUGIN_ZOTERO_BIN_PATH ?? "")
        ? "Set ZOTERO_PLUGIN_ZOTERO_BIN_PATH to Zotero."
        : undefined;
if (problem) {
  console.error(problem);
  process.exit(1);
}
const root = realpathSync.native(
  mkdtempSync(join(tmpdir(), "zotero-craft-former-")),
);
try {
  make(root);
  const [former, now] = given.map((path, index) => {
    const copy = join(root, `${index}-${basename(path)}`);
    writeFileSync(copy, Buffer.from(readFileSync(path)));
    return copy;
  });
  await test(root, { former, now });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const pid of zoteros) end(pid);
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 200,
  });
}
