import { assert } from "chai";
import { config } from "../../package.json";
import type { RailSyncState } from "../../src/modules/centerRail";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import { fixtureExchange } from "../logins";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";
import {
  configureAndSignInHostedSync,
  restoreHostedSyncSession,
  signOutHostedSync,
} from "../../src/modules/supabaseRuntime";
import {
  SupabaseSyncClient,
  SupabaseSyncError,
} from "../../src/modules/supabaseSyncClient";
import type { TrackerSync } from "../../src/modules/trackerStore/scheduleContract";
import type { SyncStatus } from "../../src/modules/trackerStore/syncContract";
import { getString } from "../../src/utils/locale";
import { assertRejects } from "../assertRejects";
import { pluginInstance } from "../pluginInstance";
import {
  cleanupRuntime,
  fakeLibrary,
  type Fixture,
  fixture,
  openCenter,
  running,
  until,
} from "./fixtures";

/** Rule 7 of doc/design/MAIN_WINDOW_DESIGN.md: each state of the synchronization has
 * its sign and its word in the rail of the real window. */

const pref = (name: string) => `${config.prefsPrefix}.${name}`;
const START: SyncStatus = {
  linked: null,
  running: false,
  problem: null,
  differs: false,
  conflicts: [],
  pending: false,
  lastSuccess: null,
  ended: 0,
};
/** A cycle has ended well. */
const DONE = { linked: true, lastSuccess: 1_000, ended: 1 };

const SIGNS: Record<RailSyncState, string> = {
  synced: "sync-synced.svg",
  syncing: "sync-syncing.svg",
  attention: "sync-attention.svg",
  unsynced: "sync-off.svg",
  manual: "sync-off.svg",
  off: "sync-off.svg",
};

const client = SupabaseSyncClient.prototype;
const tokens = ZoteroSupabaseRefreshTokenStore.prototype;
const { signInWithPassword, refreshSession } = client;
const { load, save, remove, exchange } = tokens;

const MODE = pref("syncMode");

describe("the state of the synchronization in the rail", function () {
  this.timeout(60_000);
  const globals = globalThis as unknown as Record<string, unknown>;
  let previous: unknown[];
  let mode: unknown;
  let library: ReturnType<typeof fakeLibrary>;
  let f: Fixture;
  let status: SyncStatus;
  let unreadable: boolean;
  let listeners: Set<(status: SyncStatus) => void>;
  let asked: string[];
  let win: Window;

  beforeEach(async function () {
    previous = [globals.addon, globals.ztoolkit];
    const instance = pluginInstance()!;
    [globals.addon, globals.ztoolkit] = [instance, instance.data.ztoolkit];
    // The mode is the real preference, so that its observers are told of a change.
    const real = { get: Zotero.Prefs.get, set: Zotero.Prefs.set };
    mode = Zotero.Prefs.get(MODE, true);
    library = fakeLibrary();
    const { get, set } = Zotero.Prefs;
    Zotero.Prefs.get = ((name: string, ...rest: [boolean?]) =>
      (name === MODE ? real.get : get).call(
        Zotero.Prefs,
        name,
        ...rest,
      )) as typeof get;
    Zotero.Prefs.set = ((name: string, value: never, ...rest: [boolean?]) =>
      (name === MODE ? real.set : set).call(
        Zotero.Prefs,
        name,
        value,
        ...rest,
      )) as typeof set;
    Zotero.Prefs.set(MODE, "automatic", true);
    status = START;
    unreadable = false;
    listeners = new Set();
    asked = [];
    for (const [name, value] of [
      ["supabaseProjectUrl", ""],
      ["supabasePublishableKey", ""],
      ["supabaseEmail", ""],
    ])
      library.prefs.set(pref(name), value);
    client.signInWithPassword = async () => ({
      accessToken: "access",
      refreshToken: "refresh",
      userId: "made-up-user",
      expiresAt: 9_000_000_000,
    });
    tokens.exchange = fixtureExchange;
    tokens.load = async () => null;
    tokens.save = tokens.remove = async () => {};
    const ask = (name: string) => () => {
      asked.push(name);
      return Promise.resolve();
    };
    // The test before may have signed out: nobody has looked for a session yet, as after
    // a start of Zotero.
    await signIn();
    library.prefs.set(pref("supabaseEmail"), "");
    f = await fixture();
    f.environment.synchronize = () =>
      ({
        sync: {
          get status() {
            if (unreadable) throw new Error("the state cannot be read");
            return status;
          },
          subscribe(listener: (status: SyncStatus) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          link: ask("link"),
          syncNow: ask("sync"),
        },
        schedule: { syncNow: ask("schedule"), beforeChecks: ask("checks") },
        restoreSession: ask("restore"),
        stop() {},
      }) as unknown as TrackerSync;
  });

  afterEach(async function () {
    try {
      disposeCitationCenter();
      await cleanupRuntime();
      await signOutHostedSync();
    } finally {
      Object.assign(client, { signInWithPassword, refreshSession });
      Object.assign(tokens, { load, save, remove, exchange });
      [globals.addon, globals.ztoolkit] = previous;
      library.restore();
      Zotero.Prefs.set(MODE, mode as string, true);
    }
  });

  const signIn = () =>
    configureAndSignInHostedSync(
      "https://project.test",
      "sb_publishable_for_the_tests_only",
      "x@example.com",
      "password",
    );
  const open = async () => {
    win = await openCenter(library.items[0], showCitationCenter);
  };
  const tell = (next: Partial<SyncStatus>) => {
    status = { ...START, ...next };
    for (const listener of [...listeners]) listener(status);
  };
  const rail = () =>
    win.document.getElementById("citation-center-rail-sync") as HTMLElement;
  /** Arrows come a moment after the start of what may end at once. */
  const comes = async (state: RailSyncState, what: string) => {
    await until(() => rail().getAttribute("data-sync") === state, what);
    shows(state, what);
  };
  /** What the eye and a screen reader get. */
  const shows = (state: RailSyncState, what: string) => {
    const button = rail();
    const word = getString(`center-rail-sync-${state}`);
    assert.deepEqual(
      [...button.querySelectorAll(".cc-words > *")]
        .filter((one) => win.getComputedStyle(one)!.visibility === "visible")
        .map((one) => one.textContent),
      [word],
      what,
    );
    assert.equal(
      button.getAttribute("aria-label"),
      getString("center-rail-sync-label", { args: { state: word } }),
      what,
    );
    assert.equal(
      button.title,
      getString(`center-rail-sync-${state}`, "title"),
      what,
    );
    const sign = win.getComputedStyle(button.querySelector(".cc-rail-sign")!)!;
    assert.include(sign.getPropertyValue("--cc-rail-sign"), SIGNS[state], what);
  };

  // Faults: a tick for what is not known or not up to date; a state that waits for the
  // window to open again; a rail that asks the server or the store itself.
  it("has a sign and a word for each state, and changes while the window is open", async function () {
    const runtime = await running(f);
    const { account } = runtime;
    runtime.account = () => {
      asked.push("account");
      return account.call(runtime);
    };
    await open();
    shows("unsynced", "nothing is known yet");
    tell({ linked: true });
    shows("unsynced", "linked, before the first cycle");
    tell({ linked: true, running: true });
    await comes("syncing", "the first cycle, which restores the session");
    tell({ linked: true, problem: "signed-out", ended: 1 });
    shows("attention", "nobody is signed in");
    tell({ linked: true, problem: "offline", ended: 1 });
    shows("unsynced", "the session could not be restored, it tries again");
    tell({ linked: false });
    shows("off", "not linked");

    await signIn();
    shows("off", "signed in, not linked");
    for (const [what, next, state] of [
      ["up to date", DONE, "synced"],
      ["a cycle", { ...DONE, running: true }, "syncing"],
      ["up to date again", { ...DONE, ended: 2 }, "synced"],
      [
        "papers in conflict",
        { ...DONE, conflicts: ["users/7/x"] },
        "attention",
      ],
      [
        "papers in conflict and no answer",
        { ...DONE, conflicts: ["users/7/x"], problem: "offline" },
        "attention",
      ],
      [
        "a cycle with papers in conflict",
        { ...DONE, conflicts: ["users/7/x"], running: true },
        "syncing",
      ],
      ["no answer", { ...DONE, problem: "offline" }, "unsynced"],
      ["a failing server", { ...DONE, problem: "server" }, "unsynced"],
      ["not since the start", { linked: true }, "unsynced"],
      ["session refused", { ...DONE, problem: "signed-out" }, "attention"],
      ["another user", { ...DONE, problem: "other-account" }, "attention"],
      ["another document", { ...DONE, problem: "other-document" }, "attention"],
      ["no functions", { ...DONE, problem: "no-functions" }, "attention"],
      ["input refused", { ...DONE, problem: "refused-input" }, "attention"],
      ["page refused", { ...DONE, problem: "refused-page" }, "attention"],
      ["store stopped", { ...DONE, problem: "store" }, "attention"],
      ["two sides differ", { ...DONE, differs: true }, "attention"],
    ] as [string, Partial<SyncStatus>, RailSyncState][]) {
      tell(next);
      if (state === "syncing") await comes(state, what);
      else shows(state, what);
    }

    tell(DONE);
    Zotero.Prefs.set(MODE, "manual", true);
    shows("manual", "nobody looks whether all is up to date");
    Zotero.Prefs.set(MODE, "automatic", true);
    shows("synced", "on automatic again");
    Zotero.Prefs.set(MODE, "manual", true);
    tell({ ...DONE, conflicts: ["users/7/x"] });
    shows("attention", "papers in conflict on manual");
    tell({ ...DONE, running: true });
    await comes("syncing", "started by hand");
    tell({ ...DONE, problem: "offline" });
    shows("attention", "on manual it does not try again by itself");
    tell({});
    shows("off", "on manual, before the first cycle, no account is known");
    const known = pref("trackerSyncAccount");
    library.prefs.set(known, JSON.stringify({ id: "x", email: "x@y" }));
    tell({});
    shows("manual", "the same, once linked");
    library.prefs.delete(known);
    assert.isEmpty(asked, "the rail asks for nothing");

    assert.isNotEmpty(listeners);
    disposeCitationCenter();
    await until(() => !listeners.size, "a closed window listens no more");
  });

  // Faults: a sign-out taken for a server that does not answer, and the reverse.
  it("tells a sign-out from a session that no server could restore", async function () {
    await running(f);
    await open();
    for (const [mode, waiting] of [
      ["automatic", "unsynced"],
      ["manual", "attention"],
    ] as const) {
      Zotero.Prefs.set(MODE, mode, true);
      await signIn();
      tell({ ...DONE, problem: "offline" });
      shows(waiting, `${mode}: signed in, no answer`);
      await signOutHostedSync();
      shows("attention", `${mode}: signed out after it`);

      // As after a start of Zotero: a saved session of an account that is not read yet.
      for (const [email, kind, status, state] of [
        ["y@example.com", "network", undefined, waiting],
        ["z@example.com", "authentication", 400, "attention"],
        ["w@example.com", "authorization", 403, waiting],
      ] as const) {
        await signIn();
        library.prefs.set(pref("supabaseEmail"), email);
        tokens.load = async () => "saved";
        client.refreshSession = async () => {
          throw new SupabaseSyncError(kind, "refused on purpose", status);
        };
        await assertRejects(restoreHostedSyncSession);
        tell({ ...DONE, problem: "offline", ended: 2 });
        shows(state, `${mode}: a saved session, ${kind}`);
      }
    }
  });

  // Faults: arrows missing while a failed synchronization is tried again; arrows that
  // flash when a try ends without having asked the server.
  it("shows a retry at work and then its result, and nothing of one that ends at once", async function () {
    await running(f);
    await open();
    await signIn();
    for (const [problem, state] of [
      ["offline", "unsynced"],
      ["server", "unsynced"],
      ["refused-input", "attention"],
    ] as const) {
      const failed = { ...DONE, problem };
      tell(failed);
      shows(state, problem);
      tell({ ...failed, running: true });
      await comes("syncing", `${problem}: the retry`);
      tell({ ...failed, ended: 2 });
      shows(state, `${problem}: the retry failed`);
      tell({ ...failed, ended: 2, running: true });
      await comes("syncing", `${problem}: another retry`);
      tell({ ...DONE, ended: 3 });
      shows("synced", `${problem}: the retry worked`);
    }
    const seen: (string | null)[] = [];
    const observer = new win.MutationObserver(() =>
      seen.push(rail().getAttribute("data-sync")),
    );
    observer.observe(rail(), { attributes: true });
    // As a cycle that finds nothing to ask, with a frame painted meanwhile.
    tell({ ...DONE, ended: 3, running: true });
    await new Promise((resolve) => win.requestAnimationFrame(resolve));
    tell({ ...DONE, ended: 3 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    observer.disconnect();
    assert.isEmpty(seen, "the sign stands");
  });

  // Faults: listeners left behind by a set-up that fails half way; a tick that stays
  // when the state cannot be read any more.
  it("claims nothing when it cannot listen or read, and leaves no listener", async function () {
    await running(f);
    status = { ...START, ...DONE };
    await signIn();
    const { registerObserver } = Zotero.Prefs;
    Zotero.Prefs.registerObserver = (() => {
      throw new Error("no observer on purpose");
    }) as typeof registerObserver;
    try {
      await open();
    } finally {
      Zotero.Prefs.registerObserver = registerObserver;
    }
    shows("unsynced", "it could not listen");
    assert.isEmpty([...listeners], "no listener of the client is left");
    await signOutHostedSync();
    shows("unsynced", "no listener of the session is left");
    disposeCitationCenter();

    await signIn();
    await open();
    shows("synced", "a window that listens");
    unreadable = true;
    for (const listener of [...listeners]) listener(status);
    shows("unsynced", "the state cannot be read any more");
    unreadable = false;
    tell({ ...DONE, ended: 2 });
    shows("synced", "it can be read again");
  });

  it("needs a look when the store has no synchronization", async function () {
    f.environment.synchronize = undefined;
    await running(f);
    await open();
    shows("attention", "no client");
  });
});
