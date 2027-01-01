import {
  gate,
  interceptLogin,
  loginsOf,
  removeLogins,
  addLogins,
  sorted,
  type Login,
} from "./logins";
import { loginsSettled } from "../src/modules/loginStore";
import {
  initializeOpenAlexCredential,
  openAlexKeyProblem,
  ZoteroOpenAlexCredentialStore,
} from "../src/modules/openAlexCredentialStore";
/**
 * The page of the synchronization on the plugin's own XHTML. The client, the session and
 * the clipboard are made up here, so that a case can hold an act at any moment;
 * test/trackerSync/settings.test.ts has the same page on the real ones.
 */
import { assert } from "chai";
import {
  HostedSyncSettingsLockedError,
  type HostedSyncSessionState,
} from "../src/modules/supabaseRuntime";
import {
  SupabaseSyncError,
  type SupabaseSyncErrorKind,
} from "../src/modules/supabaseSyncTypes";
import {
  automaticCheckTargetId,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../src/modules/automaticCheckRecovery";
import {
  getOpenAlexApiKey,
  setOpenAlexApiKey,
} from "../src/modules/openAlexCredentialStore";
import { endOpenSettings } from "../src/modules/preferencePaneLife";
import { registerPreferenceTrackerSyncController } from "../src/modules/preferenceTrackerSyncController";
import { registerPrefsScripts } from "../src/modules/preferenceScript";
import type { StoreAccount } from "../src/modules/trackerStore/contract";
import type { TrackerSync } from "../src/modules/trackerStore/scheduleContract";
import type {
  SignedInUser,
  SyncSettingsFailure,
  TrackerSyncControllerOptions,
} from "../src/modules/trackerStore/settingsContract";
import type {
  SyncProblem,
  SyncStatus,
} from "../src/modules/trackerStore/syncContract";
import { getString, joinSentences } from "../src/utils/locale";
import { setPref } from "../src/utils/prefs";
import { KeptPrefs, SettingsPage, watchForSecrets } from "./settingsPage";
import { realDelay } from "./testClock";
import { a, deferred, fakeItem } from "./trackerStore/fixtures";
import { PAPER_A, PAPER_B } from "./trackerStoreFixtures";

const X = { id: "x", email: "x@example.com" };
const Y = { id: "y", email: "y@example.com" };
const PASSWORD = "correct horse 7391";
const FIELDS = {
  url: "https://project.test",
  key: "sb_publishable_for_the_tests_only",
  password: PASSWORD,
};

/** A sign-in keeps the account that it was for. */
const keep = (url: string, key: string, email: string) => {
  setPref("supabaseProjectUrl", url);
  setPref("supabasePublishableKey", key);
  setPref("supabaseEmail", email);
};
/** What the fields say for this user. */
const accountOf = ({ email }: SignedInUser) => ({
  url: FIELDS.url,
  key: FIELDS.key,
  email,
});

/** The plugin around the page: one store, its client and one session. */
class Plugin {
  linked: StoreAccount | null = null;
  user: SignedInUser | null = null;
  /** The user of the saved session, which is restored when the page opens. */
  saved: SignedInUser | null = null;
  /** Everything that would reach the project, in its order. */
  readonly calls: string[] = [];
  readonly questions: string[] = [];
  readonly copied: string[] = [];
  answer = false;
  /** Waited for in the act of this name; a rejection is its failure. */
  readonly held = new Map<string, Promise<void>>();
  /** What the client tells when the act "join" fails. */
  refused: SyncProblem = "offline";
  private state: SyncStatus = {
    linked: null,
    running: false,
    problem: null,
    differs: false,
    conflicts: [],
    pending: false,
    lastSuccess: null,
    ended: 0,
  };
  private readonly statusListeners = new Set<(status: SyncStatus) => void>();
  private readonly sessionListeners = new Set<
    (state: HostedSyncSessionState) => void
  >();
  private restoring = false;

  constructor(change: Partial<Pick<Plugin, "linked" | "user" | "saved">> = {}) {
    Object.assign(this, change);
    const user = this.user ?? this.saved;
    if (user) keep(FIELDS.url, FIELDS.key, user.email);
  }

  private async act(name: string): Promise<void> {
    this.calls.push(name);
    await this.held.get(name);
  }

  tell(change: Partial<SyncStatus>): void {
    this.state = { ...this.state, ...change };
    for (const listener of [...this.statusListeners]) listener(this.state);
  }

  previousLoginLeft = false;

  signIn(user: SignedInUser | null): void {
    this.user = user;
    this.tellSession();
  }

  private tellSession(): void {
    for (const listener of [...this.sessionListeners])
      listener(this.sessionState());
  }

  private readonly sessionState = (): HostedSyncSessionState =>
    this.restoring ? "restoring" : this.user ? "signed-in" : "signed-out";

  /** The store is linked; the first cycle has not ended. */
  link(): void {
    this.linked = { id: this.user!.id, documentId: `of ${this.user!.id}` };
    this.tell({ linked: true, running: true });
  }

  cycleEnds(problem: SyncStatus["problem"] = null): void {
    this.tell({
      running: false,
      problem,
      ended: this.state.ended + 1,
      ...(!problem && { lastSuccess: 1_800_000_000_000 }),
    });
  }

  get listeners(): number {
    return this.statusListeners.size + this.sessionListeners.size;
  }

  options(): TrackerSyncControllerOptions {
    const tracker = {
      sync: {
        status: undefined,
        subscribe: (listener: (status: SyncStatus) => void) => {
          this.statusListeners.add(listener);
          return () => void this.statusListeners.delete(listener);
        },
        link: async () => {
          this.tell({ running: true });
          try {
            await this.act("join");
          } catch (error) {
            this.cycleEnds(this.refused);
            throw error;
          }
          this.link();
          await this.held.get("cycle");
          this.cycleEnds();
        },
        unlink: () => this.act("unlink"),
        syncNow: () => this.act("client.syncNow"),
        stop: () => {},
      },
      schedule: {
        syncNow: () => this.act("syncNow"),
        beforeChecks: async () => {},
        stop: () => {},
      },
      restoreSession: async () => {
        this.restoring = true;
        this.tellSession();
        try {
          await this.act("restore");
          this.user ??= this.saved;
        } finally {
          this.restoring = false;
          this.tellSession();
        }
      },
      stop: () => {},
    };
    Object.defineProperty(tracker.sync, "status", { get: () => this.state });
    return {
      sync: () => tracker as unknown as TrackerSync,
      account: async () => this.linked,
      session: {
        getHostedSyncSessionState: this.sessionState,
        subscribeHostedSyncSessionState: (listener) => {
          this.sessionListeners.add(listener);
          return () => void this.sessionListeners.delete(listener);
        },
        configureAndSignInHostedSync: async (url, key, email, password) => {
          // The errors of the real one.
          if (!email.trim()) throw new Error("An email address is required.");
          if (!password)
            throw new SupabaseSyncError("configuration", "Password required.");
          assert.equal(password, PASSWORD);
          await this.act("sign-in");
          keep(url, key, email);
          this.signIn(email === X.email ? X : Y);
        },
        hostedSyncPreviousLoginLeft: () => this.previousLoginLeft,
        signOutHostedSync: async () => {
          // The real one forgets the session before it removes the saved one.
          this.user = null;
          try {
            await this.act("sign-out");
            this.previousLoginLeft = false;
          } finally {
            this.tellSession();
          }
        },
        hostedSyncUser: () => this.user,
      },
      confirm: (text) => {
        this.questions.push(text);
        return this.answer;
      },
      setupSql: async () => {
        await this.held.get("setupSql");
        return "-- the setup";
      },
      copy: (text) => void this.copied.push(text),
    };
  }
}

/** What only the text of an error says. */
const DETAIL = "relation 5518 of the server";
const failed = (error: Error = new Error(DETAIL)) => {
  const refused = Promise.reject(error);
  refused.catch(() => {});
  return refused;
};
const ofKind = (kind: SupabaseSyncErrorKind, code?: string) =>
  new SupabaseSyncError(kind, DETAIL, undefined, code);

/** Until everything that a click began has gone as far as it can. */
const settle = async () => {
  for (let n = 0; n < 4; n++) await realDelay(5);
};

describe("the page of the synchronization", function () {
  let prefs: KeptPrefs;
  let page: SettingsPage;
  let plugin: Plugin;

  beforeEach(function () {
    prefs = new KeptPrefs({
      supabaseProjectUrl: "",
      supabasePublishableKey: "",
      supabaseEmail: "",
      syncMode: "manual",
      trackerSyncAccount: "",
    });
  });

  afterEach(function () {
    page?.leave();
    prefs.restore();
  });

  const open = async (of: Plugin) => {
    plugin = of;
    page = await SettingsPage.open((window) =>
      registerPreferenceTrackerSyncController(window, plugin.options()),
    );
    await settle();
  };
  const linkedTo = (user: SignedInUser) => ({
    id: user.id,
    documentId: `of ${user.id}`,
  });

  // C6.2. Faults: a page that waits for an operation on "manual", where nothing asks the
  // store; one that links or sends because it was opened.
  it("offers the button on manual with a store that nothing has asked yet, and does nothing by itself", async function () {
    await open(new Plugin());
    page.assertLine({ id: "store-sync-not-linked" });
    assert.equal(page.action, "sign-in-and-link");
    page.chooseMode("automatic");
    await settle();
    assert.equal(prefs.get("syncMode"), "automatic", "before any sign-in");
    assert.deepEqual(plugin.calls, ["restore"]);
    prefs.set("syncMode", "manual");
    page.leave();

    await open(new Plugin({ user: X }));
    assert.equal(page.action, "link");
    assert.deepEqual(plugin.calls, ["restore"]);
  });

  // Fault: a user who puts the data of this computer into an account for good and was not
  // told, also in place of another account; a sentence that does not say which button it
  // is about; automatic sync that a button turns on without a word, or that is announced
  // where it is on already or stays off.
  it("says beside each button that links what this means", async function () {
    for (const [state, action, turnsOn] of [
      [{}, "sign-in-and-link", true],
      [{ user: X }, "link", true],
      [{ user: Y, linked: linkedTo(X) }, "link-other", false],
      [{ linked: linkedTo(X) }, "sign-in", null],
      [{ user: X, linked: linkedTo(X) }, null, null],
    ] as const) {
      await open(new Plugin(state));
      for (const mode of ["manual", "automatic"] as const) {
        page.chooseMode(mode);
        assert.equal(page.action, action);
        if (action === null || turnsOn === null) {
          assert.equal(page.merge, "", `${action}`);
          continue;
        }
        const button = getString(`store-sync-action-${action}`, "label");
        assert.include(page.merge, button, mode);
        assert.equal(
          page.merge,
          getString(
            turnsOn && mode === "manual"
              ? "store-sync-merge-automatic"
              : "store-sync-merge",
            { args: { button } },
          ),
          `${action}, ${mode}`,
        );
      }
      prefs.set("syncMode", "manual");
      page.leave();
    }
  });

  // Faults: "sign out first" beside fields that can be changed and a Sign Out that cannot
  // be clicked; none beside fields that are locked.
  it("says after a refused act how to change the fields only while they are locked", async function () {
    for (const user of [null, X]) {
      await open(new Plugin({ user }));
      if (!user) page.fill({ ...FIELDS, email: X.email });
      plugin.held.set(user ? "join" : "sign-in", failed(ofKind("network")));
      page.click("action");
      await settle();
      assert.equal(page.locked, user !== null);
      assert.equal(page.button("signOut"), user ? "shown" : "hidden");
      assert.equal(
        page.line.includes(getString("store-sync-failure-fields-locked")),
        user !== null,
      );
      page.leave();
    }
  });

  // Fault: a space after a Chinese full stop, or none between two English sentences.
  it("joins sentences as their language does", function () {
    assert.equal(joinSentences(["One.", "Two.", "Three."]), "One. Two. Three.");
    assert.equal(joinSentences(["一。", "二。", "三。"]), "一。二。三。");
    assert.equal(joinSentences(["One."]), "One.");
  });

  // C6.3. Faults: a page that links the account of a saved session while its fields show
  // another one; fields that nobody fills again when the session comes back later, or a
  // password that stays in them then.
  it("shows whose account it links, and lets nobody type another beside it", async function () {
    const signedIn = (user: SignedInUser, what: string) => {
      page.assertLine(
        { id: "store-sync-signed-in", args: { email: user.email } },
        what,
      );
      assert.deepEqual(page.fields, accountOf(user), what);
      assert.isTrue(page.locked, what);
      assert.equal(page.action, "link", what);
    };
    const restoring = deferred();
    const waiting = new Plugin({ saved: Y });
    waiting.held.set("restore", restoring.promise);
    await open(waiting);
    assert.isTrue(page.locked, "while the session is restored");
    restoring.resolve();
    await settle();
    signedIn(Y, "the saved session");
    page.click("signOut");
    await settle();
    assert.isFalse(page.locked, "signed out");
    page.fill({ ...FIELDS, email: X.email });
    page.click("action");
    await settle();
    assert.deepEqual(plugin.linked, linkedTo(X));
    assert.deepEqual(page.fields, accountOf(X));
    assert.isTrue(page.locked);
    page.leave();

    // Offline first: the user types, and then a cycle brings the session back.
    const offline = new Plugin({ saved: Y });
    offline.held.set("restore", failed(ofKind("network")));
    await open(offline);
    page.assertLine({ id: "store-sync-not-linked-unreachable" });
    page.fill({
      url: "https://another.test",
      key: "sb_publishable_of_another_project",
      email: X.email,
      password: PASSWORD,
    });
    plugin.signIn(Y);
    await settle();
    signedIn(Y, "the session came back");
    assert.equal(page.password, "", "nobody can take it out of a locked field");
    const joining = deferred();
    plugin.held.set("join", joining.promise);
    page.click("action");
    await settle();
    assert.isTrue(page.locked, "during the act");
    joining.resolve();
    await settle();
    assert.deepEqual(plugin.linked, linkedTo(Y));
  });

  // Faults: an act that overtakes the restoring of the session; a page without a button
  // for a computer that is offline.
  it("waits for the session, and goes on when it cannot be restored", async function () {
    const restoring = deferred();
    const waiting = new Plugin({ linked: linkedTo(X) });
    waiting.held.set("restore", restoring.promise);
    await open(waiting);
    page.assertLine({ id: "store-sync-working" });
    assert.isEmpty(page.offered);
    restoring.reject(ofKind("network"));
    await settle();
    const unreachable = { id: "store-sync-sign-in-again-unreachable" } as const;
    page.assertLine(unreachable);
    page.click("now");
    await settle();
    assert.deepEqual(plugin.calls, ["restore", "syncNow"]);
    plugin.cycleEnds("offline");
    await settle();
    page.assertLine(unreachable, "still");
    // The project answers again, and refuses the session: "try again" ends nothing now.
    plugin.cycleEnds("signed-out");
    await settle();
    page.assertLine({ id: "store-sync-sign-in-again" });
    assert.equal(page.action, "sign-in");
    assert.equal(page.button("now"), "disabled");
    page.leave();

    const offline = new Plugin();
    offline.held.set("restore", failed(ofKind("server")));
    await open(offline);
    page.assertLine({ id: "store-sync-not-linked-unreachable" });
    assert.equal(page.action, "sign-in-and-link");
  });

  // C6.5. Fault: a session that is over, told as a project that cannot be reached.
  it("asks for a sign-in when the project refuses the saved session", async function () {
    for (const kind of ["authentication", "authorization"] as const)
      for (const linked of [linkedTo(X), null]) {
        const over = new Plugin({ linked });
        over.held.set("restore", failed(ofKind(kind)));
        await open(over);
        page.assertLine({
          id: linked ? "store-sync-sign-in-again" : "store-sync-not-linked",
        });
        assert.isFalse(page.locked);
        page.leave();
      }
  });

  // Faults: "automatic" only after the link, so that a Zotero that ends in between never
  // goes on; a second click.
  it("signs in and links with one click, and is automatic before the store is linked", async function () {
    const [signingIn, joining, cycle] = [deferred(), deferred(), deferred()];
    await open(new Plugin());
    plugin.held
      .set("sign-in", signingIn.promise)
      .set("join", joining.promise)
      .set("cycle", cycle.promise);
    page.fill({ ...FIELDS, email: X.email });
    page.click("action");
    await settle();
    page.assertLine({ id: "store-sync-working" });
    assert.isEmpty(page.offered, "during the act");
    assert.isTrue(page.locked);
    assert.equal(prefs.get("syncMode"), "manual", "nobody is signed in yet");
    signingIn.resolve();
    await settle();
    assert.deepEqual(plugin.calls, ["restore", "sign-in", "join"]);
    assert.isEmpty(page.offered, "between its two parts");
    assert.isNull(plugin.linked);
    assert.equal(prefs.get("syncMode"), "automatic", "before the link");
    joining.resolve();
    await settle();
    assert.equal(page.mode, "automatic");
    cycle.resolve();
    await settle();
    page.assertLine({
      id: "store-sync-up-to-date",
      args: {
        time: new Date(1_800_000_000_000).toLocaleString(Zotero.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      },
    });
    assert.isNull(page.action);
    assert.equal(prefs.get("syncMode"), "automatic");
  });

  // Fault: an act that ends with its window, before it has linked the store.
  for (const part of ["sign-in", "join", "cycle"])
    it(`finishes the act when the page is closed before the end of: ${part}`, async function () {
      const holding = deferred();
      await open(new Plugin());
      plugin.held.set(part, holding.promise);
      page.fill({ ...FIELDS, email: X.email });
      page.click("action");
      await settle();
      page.close();
      holding.resolve();
      await settle();
      assert.deepEqual(plugin.calls, ["restore", "sign-in", "join"]);
      assert.deepEqual(plugin.linked, linkedTo(X));
      assert.equal(prefs.get("syncMode"), "automatic");
      assert.equal(plugin.listeners, 0, "nothing listens any more");
    });

  // C6.3. Faults: a sign-in that links; one that nothing follows, so that an old problem
  // stays on the page of a computer on manual.
  it("signs in on a linked store without linking, whoever it is", async function () {
    for (const user of [X, Y]) {
      await open(new Plugin({ linked: linkedTo(X) }));
      assert.equal(page.action, "sign-in");
      page.fill({ ...FIELDS, email: user.email });
      page.click("action");
      await settle();
      assert.deepEqual(plugin.calls, ["restore", "sign-in", "syncNow"]);
      assert.deepEqual(plugin.linked, linkedTo(X));
      assert.equal(prefs.get("syncMode"), "manual");
      page.leave();
    }
  });

  for (const linked of [false, true]) {
    it(`shows the previous-login warning after ${linked ? "Synchronize" : "Link"} follows sign-in`, async function () {
      await open(new Plugin(linked ? { linked: linkedTo(X) } : {}));
      plugin.previousLoginLeft = true;
      page.fill({ ...FIELDS, email: X.email });
      page.click("action");
      await settle();
      assert.deepEqual(plugin.calls, [
        "restore",
        "sign-in",
        linked ? "syncNow" : "join",
      ]);
      assert.match(page.line, /previous account|先前账户/);
      assert.equal(page.password, "");
    });
  }

  it("shows the cleanup warning after closing settings during sign-in, then clears it on Sign Out", async function () {
    await open(new Plugin({ linked: linkedTo(X) }));
    const signingIn = deferred();
    plugin.held.set("sign-in", signingIn.promise);
    plugin.previousLoginLeft = true;
    page.fill({ ...FIELDS, email: X.email });
    page.click("action");
    page.leave();
    signingIn.resolve();
    await settle();
    await open(plugin);
    assert.include(
      page.line,
      getString("store-sync-warning-previous-login-left"),
    );
    page.click("signOut");
    await settle();
    assert.notInclude(
      page.line,
      getString("store-sync-warning-previous-login-left"),
    );
  });

  it("explains that a synchronization setting is locked", async function () {
    await open(new Plugin({ linked: linkedTo(X) }));
    plugin.held.set("sign-in", failed(new HostedSyncSettingsLockedError()));
    page.fill({ ...FIELDS, email: X.email });
    page.click("action");
    await settle();
    page.assertLine({ id: "store-sync-failure-settings-locked" });
    assert.deepEqual(plugin.calls, ["restore", "sign-in"]);
  });

  // C6.3. Faults: linking in spite of a "no"; a question that does not say whose data
  // goes where; "automatic" for a user who chose manual.
  it("links another account only after a yes to a question that names both", async function () {
    prefs.set("trackerSyncAccount", JSON.stringify(X));
    await open(new Plugin({ linked: linkedTo(X), user: Y }));
    page.assertLine({
      id: "store-sync-other-user",
      args: { email: Y.email, linked: X.email },
    });
    assert.equal(page.action, "link-other");
    page.click("action");
    await settle();
    assert.lengthOf(plugin.questions, 1);
    for (const { email } of [X, Y]) assert.include(plugin.questions[0], email);
    assert.deepEqual(plugin.calls, ["restore"]);
    assert.deepEqual(plugin.linked, linkedTo(X));
    assert.equal(page.action, "link-other", "the way on stays");

    plugin.answer = true;
    page.click("action");
    await settle();
    assert.deepEqual(plugin.calls, ["restore", "join"]);
    assert.deepEqual(plugin.linked, linkedTo(Y));
    assert.equal(prefs.get("syncMode"), "manual", "the choice stays");
  });

  // Fault: the e-mail that was kept for an earlier link, shown for this one.
  it("names the linked account only when it is sure of it", async function () {
    prefs.set("trackerSyncAccount", JSON.stringify({ ...X, id: "earlier" }));
    await open(new Plugin({ linked: linkedTo(X), user: Y }));
    const unknown = {
      id: "store-sync-other-user-unknown",
      args: { email: Y.email },
    } as const;
    page.assertLine(unknown);
    page.click("action");
    await settle();
    assert.include(plugin.questions[0], Y.email);
    assert.notInclude(plugin.questions[0], X.email);
    // The linked user signs in: from now on the page knows.
    plugin.signIn(X);
    await settle();
    plugin.signIn(Y);
    await settle();
    page.assertLine({
      id: "store-sync-other-user",
      args: { email: Y.email, linked: X.email },
    });
    page.leave();
    prefs.set("trackerSyncAccount", "{");
    await open(new Plugin({ linked: linkedTo(X), user: Y }));
    page.assertLine(unknown);
  });

  // Fault: "signed in as x, linked to x", for a user whose e-mail is in two projects.
  it("says another account when both have the same e-mail", async function () {
    const before = { ...X, id: "in the project before" };
    prefs.set("trackerSyncAccount", JSON.stringify(before));
    await open(new Plugin({ linked: linkedTo(before), user: X }));
    page.assertLine({
      id: "store-sync-other-user-unknown",
      args: { email: X.email },
    });
    page.click("action");
    await settle();
    const [question] = plugin.questions;
    assert.lengthOf(question.split(X.email), 2, "the e-mail stands there once");
    page.leave();
    // The same question as when nothing is known of the linked account.
    prefs.set("trackerSyncAccount", "");
    await open(new Plugin({ linked: linkedTo(before), user: X }));
    page.click("action");
    await settle();
    assert.deepEqual(plugin.questions, [question]);
  });

  // Faults: Synchronize Everything Again that only runs a cycle, or that takes the
  // choice manual away; Sign Out that changes it.
  it("begins again, synchronizes and signs out without touching the choice of the user", async function () {
    await open(new Plugin({ linked: linkedTo(X), user: X }));
    plugin.tell({ linked: true, differs: true });
    await settle();
    page.assertLine({ id: "store-sync-differs" });
    page.click("again");
    await settle();
    page.click("now");
    await settle();
    page.click("signOut");
    await settle();
    assert.deepEqual(plugin.calls, ["restore", "join", "syncNow", "sign-out"]);
    assert.equal(prefs.get("syncMode"), "manual");
    page.chooseMode("automatic");
    assert.equal(prefs.get("syncMode"), "automatic");
    await settle();
    plugin.signIn(X);
    await settle();
    page.click("signOut");
    await settle();
    assert.equal(prefs.get("syncMode"), "automatic");
    page.assertLine({ id: "store-sync-sign-in-again" });
  });

  // Faults: a reason that the next retry wipes away, or that never goes; a refused act
  // that leaves the page without its button.
  it("shows why an act was refused until the next act or a cycle that ends well", async function () {
    await open(new Plugin({ user: X }));
    const usual = {
      id: "store-sync-signed-in",
      args: { email: X.email },
    } as const;
    page.assertLine(usual);
    const holding = deferred();
    plugin.held.set("join", failed(ofKind("network")));
    page.click("action");
    await settle();
    page.assertRefused("no-answer", "link");
    assert.equal(page.action, "link", "the same button ends it");
    assert.equal(prefs.get("syncMode"), "automatic", "it sends nothing yet");
    plugin.tell({ running: true });
    plugin.cycleEnds("offline");
    await settle();
    page.assertRefused("no-answer", "link", "after another failure");
    plugin.held.set("join", holding.promise);
    page.click("action");
    await settle();
    page.assertLine({ id: "store-sync-working" });
    holding.reject(ofKind("network"));
    await settle();
    page.assertRefused("no-answer", "link");
    plugin.cycleEnds();
    await settle();
    page.assertLine(usual);
  });

  // C6.5. Faults: a reason that sends the user to the wrong place, as "check the address"
  // for a project without the functions, or "check the password" offline, because the
  // session had ended before; the text of an error on the page; "it was not linked" for a
  // sign-in on a linked computer.
  it("gives each refused act the reason with its step, and no text of an error", async function () {
    const always: [Error, SyncSettingsFailure][] = [
      [ofKind("authentication"), "sign-in"],
      [ofKind("authorization"), "sign-in"],
      [ofKind("configuration"), "address"],
      [ofKind("network"), "no-answer"],
      [ofKind("server"), "no-answer"],
      [ofKind("response"), "other"],
      [ofKind("conflict"), "other"],
      [new Error(DETAIL), "other"],
    ];
    const joining: typeof always = [
      ...always,
      [ofKind("configuration", "PGRST202"), "no-functions"],
      [ofKind("configuration", "PGRST205"), "no-functions"],
      // The client's own failure, of a session that ended before the request.
      [Object.assign(new Error(DETAIL), { problem: "signed-out" }), "sign-in"],
    ];
    const refuse = async (
      act: string,
      error: Error,
      reason: SyncSettingsFailure,
      links: "link" | "no link",
    ) => {
      const what = `${act}: ${error}, ${JSON.stringify(error)}`;
      const { action } = page;
      plugin.refused = "problem" in error ? "signed-out" : "server";
      plugin.held.set(act, failed(error));
      page.click("action");
      await settle();
      page.assertRefused(reason, links, what);
      assert.notInclude(page.text, DETAIL, what);
      assert.equal(page.action, action, what);
      if (reason === "no-functions")
        assert.equal(page.button("copySql"), "shown", what);
    };
    const watch = watchForSecrets();
    try {
      await open(new Plugin());
      page.fill({ ...FIELDS, email: X.email });
      for (const [error, reason] of always)
        await refuse("sign-in", error, reason, "link");
      assert.isNotEmpty(watch.holds(DETAIL), "the log has the details");
      assert.equal(prefs.get("syncMode"), "manual");
      page.leave();

      await open(new Plugin({ linked: linkedTo(X) }));
      plugin.tell({ linked: true, problem: "signed-out" });
      page.fill({ ...FIELDS, email: X.email });
      for (const [error, reason] of always)
        await refuse("sign-in", error, reason, "no link");
      page.leave();

      await open(new Plugin({ user: X }));
      for (const [error, reason] of joining)
        await refuse("join", error, reason, "link");
      assert.isNull(plugin.linked);
      page.leave();

      await open(new Plugin({ user: Y, linked: linkedTo(X) }));
      plugin.answer = true;
      for (const [error, reason] of joining)
        await refuse("join", error, reason, "link");
      assert.deepEqual(plugin.linked, linkedTo(X));
    } finally {
      watch.end();
    }
  });

  // C6.5. Fault: "the link was not made" after an act that was not to link, because the
  // button beside it links, or because an earlier act was.
  for (const act of ["copySql", "signOut"] as const)
    it(`does not say that a link was not made when this fails: ${act}`, async function () {
      await open(new Plugin({ user: X }));
      plugin.held
        .set("join", failed(ofKind("network")))
        .set("setupSql", failed())
        .set("sign-out", failed());
      page.click(act);
      await settle();
      page.assertRefused("other", "no link");
      page.leave();

      await open(new Plugin({ user: X }));
      plugin.held
        .set("join", failed(ofKind("network")))
        .set("setupSql", failed())
        .set("sign-out", failed());
      page.click("action");
      await settle();
      page.assertRefused("no-answer", "link");
      page.click(act);
      await settle();
      page.assertRefused("other", "no link", "after a refused link");
    });

  // C3. Faults: a copy that nothing tells of, so that the user does not know what to do
  // next; one that is told although it failed; a word that the next cycle wipes away, or
  // that never goes.
  it("says that the setup SQL is copied, until the next act", async function () {
    await open(new Plugin({ user: X }));
    assert.isFalse(page.copied);
    plugin.held.set("setupSql", failed());
    page.click("copySql");
    await settle();
    assert.isFalse(page.copied, "after a copy that failed");
    assert.isEmpty(plugin.copied);

    plugin.held.delete("setupSql");
    page.click("copySql");
    await settle();
    assert.deepEqual(plugin.copied, ["-- the setup"]);
    assert.isTrue(page.copied);
    plugin.cycleEnds("offline");
    await settle();
    assert.isTrue(page.copied, "nothing has been done since");
    plugin.held.set("join", failed(ofKind("network")));
    page.click("action");
    await settle();
    assert.equal(page.button("copySql"), "shown");
    assert.isFalse(page.copied, "after the next act");
  });

  // C3. Fault: "it did not work" beside the word that the text is copied.
  it("takes the reason of a failed copy away when a copy works", async function () {
    await open(new Plugin({ user: X }));
    const { line } = page;
    plugin.held.set("setupSql", failed());
    page.click("copySql");
    await settle();
    assert.notEqual(page.line, line, "the reason");
    plugin.held.delete("setupSql");
    page.click("copySql");
    await settle();
    assert.equal(page.line, line);
    assert.isTrue(page.copied);
  });

  // C3. Fault: a copy that takes away the steps which the user is following with it.
  it("keeps the steps for a project without the functions when a copy works", async function () {
    await open(new Plugin({ user: X }));
    plugin.held.set("join", failed(ofKind("configuration", "PGRST202")));
    page.click("action");
    await settle();
    page.assertRefused("no-functions", "link");
    page.click("copySql");
    await settle();
    page.assertRefused("no-functions", "link", "after the copy");
    assert.isTrue(page.copied);
  });

  // C6.5. Fault: an empty field that is told as a wrong address, or as an unknown failure.
  it("asks for the e-mail and the password when one is missing", async function () {
    for (const linked of [null, linkedTo(X)])
      for (const missing of [{ email: "" }, { password: "" }]) {
        await open(new Plugin({ linked }));
        page.fill({ ...FIELDS, email: X.email, ...missing });
        page.click("action");
        await settle();
        page.assertRefused("sign-in", linked ? "no link" : "link");
        assert.deepEqual(plugin.calls, ["restore"], "nothing is sent");
        page.leave();
      }
  });

  // Fault: "this computer was not linked" on one that is, because the first cycle failed
  // or the store told of its link too late.
  it("tells what the cycle met when the link took effect", async function () {
    for (const rejects of [false, true]) {
      await open(new Plugin({ user: X }));
      const cycle = deferred();
      plugin.held.set("cycle", cycle.promise);
      page.click("action");
      await settle();
      if (rejects) cycle.reject(ofKind("network"));
      else cycle.resolve();
      await settle();
      plugin.cycleEnds("offline");
      await settle();
      page.assertLine({ id: "store-sync-no-answer" }, `rejects: ${rejects}`);
      assert.deepEqual(plugin.linked, linkedTo(X));
      page.leave();
      prefs.set("syncMode", "manual");
    }
    // Beginning again joins as well, on a computer that is linked already.
    await open(new Plugin({ linked: linkedTo(X), user: X }));
    plugin.tell({ linked: true, differs: true });
    plugin.held.set("join", failed(ofKind("network")));
    await settle();
    page.click("again");
    await settle();
    page.assertLine({ id: "store-sync-no-answer-manual" });
    assert.equal(prefs.get("syncMode"), "manual", "the choice stays");
  });

  // C6.5. Faults: a password that stays in the field, in a preference or in the log; one
  // that the user has to type again after a typing error in the address.
  it("empties the password after every sign-in that succeeded and keeps it nowhere", async function () {
    const watch = watchForSecrets();
    try {
      await open(new Plugin());
      plugin.held.set("sign-in", failed(ofKind("authentication")));
      page.fill({ ...FIELDS, email: X.email });
      page.click("action");
      await settle();
      assert.equal(page.password, PASSWORD, "after a failed sign-in");
      assert.equal(page.action, "sign-in-and-link");

      plugin.held.set("sign-in", Promise.resolve());
      plugin.held.set("join", failed());
      page.click("action");
      await settle();
      assert.equal(page.action, "link", "the sign-in stands");
      assert.equal(page.password, "", "although the link failed");
      page.leave();

      await open(new Plugin({ linked: linkedTo(X) }));
      page.fill({ ...FIELDS, email: X.email });
      page.click("action");
      await settle();
      assert.equal(page.password, "", "after a sign-in on a linked store");
      assert.isEmpty(watch.holds(PASSWORD));
    } finally {
      watch.end();
    }
  });

  // Faults: a page that shows the state of its opening; papers that are named by a key
  // although Zotero has them, or that are left out because it has not; the SQL that the
  // user cannot get at when the project lacks it.
  it("follows the client, lists the papers with another work by title and gives the SQL", async function () {
    const { getByLibraryAndKey } = Zotero.Items;
    const { getPathLibrary } = Zotero.URI;
    Zotero.Items.getByLibraryAndKey = ((_: number, key: string) =>
      key === a.key &&
      fakeItem({ ...a, title: "On citations" })) as typeof getByLibraryAndKey;
    Zotero.URI.getPathLibrary = ((path: string) =>
      path === "users/7" && {
        libraryID: 1,
        libraryType: "user",
      }) as unknown as typeof getPathLibrary;
    try {
      await open(new Plugin({ linked: linkedTo(X), user: X }));
      page.assertLine({ id: "store-sync-manual-not-yet" });
      assert.isFalse(page.visible("store-sync-conflicts"));
      // A deleted paper, and one of a library that this computer does not have.
      const missing = [PAPER_B, "groups/9/items/CCCC3333"];
      plugin.tell({ linked: true, conflicts: [PAPER_A, ...missing] });
      await settle();
      const list = page.element("store-sync-conflicts");
      assert.isTrue(page.visible("store-sync-conflicts"));
      assert.deepEqual(
        [...list.children].map(({ textContent }) => textContent),
        ["On citations", ...missing],
      );
      assert.equal(page.button("again"), "shown");
      assert.equal(page.button("copySql"), "hidden");

      plugin.cycleEnds("no-functions");
      await settle();
      page.assertLine({ id: "store-sync-no-functions" });
      page.click("copySql");
      await settle();
      assert.deepEqual(plugin.copied, ["-- the setup"]);
    } finally {
      Zotero.Items.getByLibraryAndKey = getByLibraryAndKey;
      Zotero.URI.getPathLibrary = getPathLibrary;
    }
  });

  // Faults: another sign than the rail has for it; a state called good, or bad,
  // while an act runs; Manual said twice.
  it("says how the synchronization stands with the sign of the rail", async function () {
    const is = (sign: string | undefined, what: string) =>
      assert.equal(page.sign, sign, what);
    await open(new Plugin());
    is("off", "not linked");
    page.leave();

    await open(new Plugin({ linked: linkedTo(X), user: X }));
    is(undefined, "linked, by hand, not yet since the start");
    plugin.cycleEnds(null);
    await settle();
    is(undefined, "linked, by hand");
    page.leave();

    prefs.set("syncMode", "automatic");
    await open(new Plugin({ linked: linkedTo(X), user: X }));
    is("unsynced", "no cycle has ended yet");
    plugin.cycleEnds(null);
    await settle();
    is("synced", "all is up to date");
    plugin.tell({ linked: true, conflicts: [PAPER_A] });
    await settle();
    is("attention", "papers with another work");
    page.leave();

    await open(new Plugin());
    page.fill({ ...FIELDS, email: X.email });
    const signIn = deferred();
    plugin.held.set("sign-in", signIn.promise);
    page.click("action");
    await settle();
    page.assertLine({ id: "store-sync-working" });
    is(undefined, "nothing is known while an act runs");
    signIn.reject(ofKind("network"));
    await settle();
    page.assertRefused("no-answer", "link");
    is("attention", "it was refused");
  });

  // Faults (the user, 2026-12-27): the button far from the choice that it belongs to;
  // the state between the buttons; a note about a Zotero without an account in one that has it.
  it("keeps together what belongs together", async function () {
    const { Users } = Zotero;
    const { getCurrentUserID } = Users;
    try {
      for (const id of [undefined, 7]) {
        Users.getCurrentUserID = (() => id) as typeof getCurrentUserID;
        await open(new Plugin({ linked: linkedTo(X), user: X }));
        assert.equal(page.visible("store-sync-no-account"), !id);
        const [password, signOut, mode, now, line] = [
          "supabase-password",
          "supabase-sign-out",
          "sync-mode",
          "store-sync-now",
          "store-sync-status",
        ].map((name) => page.element(name));
        assert.strictEqual(now!.parentElement, mode!.parentElement);
        for (const [one, next] of [
          [password, signOut],
          [signOut, mode],
          [mode, now],
          [now, line],
        ])
          assert.isOk(
            one!.compareDocumentPosition(next!) &
              Node.DOCUMENT_POSITION_FOLLOWING,
            `${one!.id}, ${next!.id}`,
          );
        page.leave();
      }
    } finally {
      Users.getCurrentUserID = getCurrentUserID;
    }
  });

  // Fault: the note of the opening stays while the user signs in to Zotero on another page
  // of the settings, or out. Zotero tells a page with this event that it is shown again.
  it("asks again for the account of Zotero when it is shown again", async function () {
    const { Users } = Zotero;
    const { getCurrentUserID } = Users;
    const as = (id?: number) => {
      Users.getCurrentUserID = (() => id) as typeof getCurrentUserID;
    };
    try {
      as();
      await open(new Plugin({ linked: linkedTo(X), user: X }));
      const noted = () => page.visible("store-sync-no-account");
      assert.isTrue(noted(), "at the opening");
      for (const id of [7, undefined]) {
        as(id);
        page.showAgain();
        assert.equal(noted(), !id, `signed in: ${!!id}`);
      }
    } finally {
      Users.getCurrentUserID = getCurrentUserID;
    }
  });

  // Fault: a page without a client, or whose store does not answer, that offers to link.
  it("offers nothing when the store has stopped", async function () {
    plugin = new Plugin({ user: X });
    const options = plugin.options();
    for (const broken of [
      { ...options, sync: () => undefined },
      { ...options, account: () => Promise.reject(new Error("stopped")) },
    ]) {
      page = await SettingsPage.open((window) =>
        registerPreferenceTrackerSyncController(window, broken),
      );
      await settle();
      page.assertLine({ id: "store-sync-stopped" });
      assert.isNull(page.action);
      page.leave();
    }
  });

  // Fault: nothing after "Last citation check:" before the first one.
  it("says that there was no citation check yet", async function () {
    const value = () =>
      page.element("last-check-value").textContent?.trim() ?? "";
    prefs.set("autoCheckLastRun", "");
    page = await SettingsPage.open(registerPrefsScripts);
    await settle();
    assert.equal(value(), getString("pref-not-checked"));
    page.leave();
    const time = "2026-12-01T08:00:00.000Z";
    prefs.set("autoCheckLastRun", time);
    page = await SettingsPage.open(registerPrefsScripts);
    await settle();
    assert.equal(
      value(),
      new Date(time).toLocaleString(Zotero.locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    );
  });

  // C6.11. Faults: a page for users without its synchronization, or with a part of the
  // former one, which nothing stands behind.
  it("shows the synchronization of the store as the plugin opens it, and nothing of the former one", async function () {
    page = await SettingsPage.open(registerPrefsScripts);
    await settle();
    for (let i = 0; i < 100 && !page.visible("store-sync"); i++) await settle();
    assert.isTrue(page.visible("store-sync"));
    assert.isTrue(page.has("supabase-sign-out"));
    assert.isTrue(page.has("sync-mode"));
    assert.isFalse(page.has("supabase-sign-in"));
    assert.isFalse(page.has("sync-now"));
  });

  // Fault: a page that goes on listening after the plugin has stopped, because Zotero
  // leaves the page of a stopped plugin where it is.
  it("ends with the plugin while the settings stay open", async function () {
    await open(new Plugin({ linked: linkedTo(X), user: X }));
    assert.isAbove(plugin.listeners, 0);
    endOpenSettings();
    assert.equal(plugin.listeners, 0, "nothing listens any more");
    endOpenSettings();
    page.close();
    assert.equal(plugin.listeners, 0);
  });

  it("settings captures A B A before the middle modification ends and leaves A on disk", async function () {
    const site = "https://api.openalex.org";
    const keyA = "settings-queue-A";
    const keyB = "settings-queue-B";
    const manager = new ZoteroOpenAlexCredentialStore();
    assert.isEmpty(await loginsOf(site));
    await setOpenAlexApiKey(keyA);
    let writes = 0;
    const slow = gate();
    const release = interceptLogin("modifyLoginAsync", async (run) => {
      if (++writes === 1) await slow.hold();
      return run();
    });
    try {
      page = await SettingsPage.open(registerPrefsScripts);
      await settle();
      const field = page.element<HTMLInputElement>("api-key");
      const type = (key: string) => {
        field.value = key;
        field.dispatchEvent(
          new field.ownerDocument!.defaultView!.Event("change", {
            bubbles: true,
          }),
        );
      };
      assert.equal(field.value, keyA);
      type(keyB);
      try {
        await slow.entered;
        type(keyA);
        assert.equal(getOpenAlexApiKey(), keyA);
        assert.equal(writes, 1, "the second write waits for the first");
      } finally {
        slow.release();
      }
      await loginsSettled();
      assert.equal(writes, 2);
      assert.equal(field.value, keyA);
      assert.equal(getOpenAlexApiKey(), keyA);
      assert.equal(await manager.load(), keyA);
      assert.isNull(openAlexKeyProblem());
    } finally {
      slow.release();
      release();
      await loginsSettled();
      await setOpenAlexApiKey("");
    }
  });

  it("the settings report both the unreadable key and the unreadable remainder after removal", async function () {
    const site = "https://api.openalex.org",
      realm = "Zotero Craft OpenAlex API key";
    const hidden: Login = [site, realm, "locked", "fixture-locked"];
    const manager = new ZoteroOpenAlexCredentialStore();
    assert.isEmpty(await loginsOf(site));
    await addLogins(hidden);
    const release = interceptLogin("searchLoginsAsync", async (run) =>
      ((await run()) as nsILoginInfo[]).filter((r) => r.username !== hidden[2]),
    );
    try {
      await initializeOpenAlexCredential(manager, "").catch(() => undefined);
      page = await SettingsPage.open(registerPrefsScripts);
      await settle();
      const line = () => {
        assert.isTrue(page.visible("openalex-status-value"));
        const text = page.element("openalex-status-value").textContent?.trim();
        assert.isNotEmpty(text);
        return text;
      };
      const problem = line();
      assert.match(
        problem!,
        /read|decrypt|読み|復号/i,
        "the message reports an unreadable record",
      );
      const field = page.element<HTMLInputElement>("api-key");
      const type = async (value: string) => {
        field.value = value;
        field.dispatchEvent(
          new field.ownerDocument!.defaultView!.Event("change", {
            bubbles: true,
          }),
        );
        await loginsSettled();
        await settle();
      };
      await type("fixture-visible");
      assert.lengthOf(await loginsOf(site), 2);
      await type("");
      assert.notEqual(
        line(),
        problem,
        "the user learns that removal was partial",
      );
      assert.match(line()!, /remain|left|残|削除でき/i);
      assert.deepEqual(await loginsOf(site), sorted([hidden]));
    } finally {
      release();
      await removeLogins(site);
    }
  });

  it("settings distinguishes a conflict from an empty key and retries the same explicit correction", async function () {
    const site = "https://api.openalex.org";
    const realm = "Zotero Craft OpenAlex API key";
    const entries: Login[] = [
      [site, realm, "before", "before-conflict-fixture"],
      [site, realm, "another", "another-conflict-fixture"],
    ];
    const key = "replacement-conflict-fixture";
    const watcher = watchForSecrets();
    const manager = new ZoteroOpenAlexCredentialStore();
    assert.isEmpty(await loginsOf(site));
    let release: (() => void) | undefined;
    try {
      await addLogins(...entries);
      await initializeOpenAlexCredential(manager, "").catch(() => undefined);
      assert.equal(openAlexKeyProblem(), "conflict");
      page = await SettingsPage.open(registerPrefsScripts);
      await settle();
      const field = page.element<HTMLInputElement>("api-key");
      assert.isEmpty(field.value);
      const notice = () => {
        assert.isTrue(page.visible("openalex-status-value"));
        const line = page.element("openalex-status-value").textContent?.trim();
        assert.isNotEmpty(line);
        return line;
      };
      const conflict = notice();
      assert.match(
        conflict!,
        /conflict|different|multiple|複数|競合|異な|不一致/i,
        "the status names conflicting entries",
      );
      const change = () => {
        field.value = key;
        field.dispatchEvent(
          new field.ownerDocument!.defaultView!.Event("change", {
            bubbles: true,
          }),
        );
      };
      const failing = interceptLogin("searchLoginsAsync", async () => {
        throw new Error(key);
      });
      release = failing;
      change();
      await loginsSettled();
      await settle();
      assert.isEmpty(getOpenAlexApiKey());
      assert.equal(field.value, key, "the value can be retried");
      assert.isNotNull(openAlexKeyProblem());
      assert.notEqual(
        notice(),
        conflict,
        "failed save replaces the conflict message",
      );
      assert.match(notice()!, /sav|writ|store|保存|書き込/i);
      failing();
      release = undefined;
      assert.lengthOf(await loginsOf(site), 2);
      change();
      await loginsSettled();
      await settle();
      assert.equal(getOpenAlexApiKey(), key);
      assert.equal(await manager.load(), key);
      assert.lengthOf(await loginsOf(site), 1);
      assert.isNull(openAlexKeyProblem());
      for (const secret of [...entries.map((entry) => entry[3]), key])
        assert.deepEqual(watcher.holds(secret), []);
    } finally {
      release?.();
      watcher.end();
      await loginsSettled();
      await removeLogins(site);
    }
  });

  // Fault: a stopped plugin whose page still writes settings, or whose page goes on after
  // the key is saved: it asks OpenAlex and starts what the stop has ended.
  for (const closedFirst of [false, true])
    it(
      closedFirst
        ? "begins nothing with a key being saved when the settings close and the plugin stops"
        : "leaves nothing to press when the plugin stops, and a key being saved begins nothing",
      async function () {
        const { request } = Zotero.HTTP;
        const asked: string[] = [];
        Zotero.HTTP.request = (async (_method: string, url: string) => {
          asked.push(url);
          throw new Error("no network in this test");
        }) as unknown as typeof request;
        try {
          page = await SettingsPage.open(registerPrefsScripts);
          await settle();
          const field = page.element<HTMLInputElement>("api-key");
          const check = page.element("check-openalex-connection");
          field.value = "a-key-of-this-test";
          check.dispatchEvent(
            new (check.ownerDocument!.defaultView as any).Event("command"),
          );
          if (closedFirst) page.close();
          assert.notEqual(getOpenAlexApiKey(), "a-key-of-this-test", "saving");
          endOpenSettings();
          for (
            let i = 0;
            i < 200 && getOpenAlexApiKey() !== "a-key-of-this-test";
            i++
          )
            await realDelay(10);
          assert.equal(
            getOpenAlexApiKey(),
            "a-key-of-this-test",
            "it is saved",
          );
          await realDelay(300);
          assert.deepEqual(asked, []);
          if (!closedFirst)
            for (const name of ["window-theme", "check-mode", "sync-mode"])
              assert.isFalse(page.has(name), name);
        } finally {
          Zotero.HTTP.request = request;
          await setOpenAlexApiKey("");
        }
      },
    );

  // Fault: the announcement of a retry that nothing makes, since checks are by hand.
  it("announces a retry only while checks are automatic", async function () {
    const failed = recordAutomaticCheckFailure(
      { version: 1, pending: {} },
      automaticCheckTargetId(1, "ABCD2345"),
      "server",
      Date.now(),
    );
    prefs.set(
      "autoCheckRecoveryState",
      serializeAutomaticCheckRecoveryState(failed),
    );
    prefs.set("checkMode", "automatic");
    page = await SettingsPage.open(registerPrefsScripts);
    await settle();
    assert.isTrue(page.visible("check-recovery-status"));
    const mode = page.element<HTMLElement & { value: string }>("check-mode");
    mode.value = "manual";
    mode.dispatchEvent(
      new (mode.ownerDocument!.defaultView as any).Event("command"),
    );
    assert.isFalse(page.visible("check-recovery-status"));
  });
});
