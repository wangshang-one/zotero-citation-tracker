/**
 * C6.7: one question after a start, on a computer whose synchronization ended with the
 * update, until the user links it or declines. C6.11: what the plugin itself gives the
 * page under the switch.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import hooks, { startRuntime } from "../../src/hooks";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import { registerPrefsScripts } from "../../src/modules/preferenceScript";
import { fixtureExchange } from "../logins";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";
import {
  configureAndSignInHostedSync,
  signOutHostedSync,
} from "../../src/modules/supabaseRuntime";
import { SupabaseSyncClient } from "../../src/modules/supabaseSyncClient";
import { productionRuntimeEnvironment } from "../../src/modules/trackerStore/runtime";
import type { SyncNoticeEnvironment } from "../../src/modules/trackerStore/settingsContract";
import { offerSynchronization } from "../../src/modules/trackerStore/syncNotice";
import { pluginInstance } from "../pluginInstance";
import { SettingsPage } from "../settingsPage";
import {
  cleanupRuntime,
  fakeLibrary,
  type Fixture,
  fixture,
  running,
  until,
} from "./fixtures";
import { Prompts } from "./prompts";

interface OpenedSettings {
  pane: string;
  scrollTo?: string;
}

const pref = (name: string) => `${config.prefsPrefix}.${name}`;

describe("what a start of the plugin offers", function () {
  describe("C6.7 the notice after the update", function () {
    this.timeout(60_000);
    let library: ReturnType<typeof fakeLibrary>;
    let f: Fixture;

    beforeEach(async function () {
      library = fakeLibrary();
      f = await fixture();
    });

    afterEach(async function () {
      try {
        await cleanupRuntime();
      } finally {
        library.restore();
      }
    });

    /** The notice on a real store that nothing else has asked. */
    const notice = (
      account: SyncNoticeEnvironment["account"],
      answer: "settings" | "later" | "never" = "later",
    ) => {
      const seen = { asked: 0, opened: 0, declined: false, configured: true };
      const environment: SyncNoticeEnvironment = {
        configured: () => seen.configured,
        account,
        declined: () => seen.declined,
        decline: () => void (seen.declined = true),
        ask: async () => {
          seen.asked++;
          return answer;
        },
        openSettings: () => void seen.opened++,
      };
      return { seen, start: () => offerSynchronization(environment) };
    };

    // Faults: a notice that never comes, because the client on "manual" has not looked
    // whether the store is linked; one that comes back after the user has declined; one
    // for a user who never synchronized, or whose computer is linked.
    it("comes at every start until the user links or declines", async function () {
      const runtime = await running(f);
      const account = () => runtime.account();

      const later = notice(account);
      await later.start();
      await later.start();
      assert.deepInclude(later.seen, { asked: 2, opened: 0, declined: false });

      const settings = notice(account, "settings");
      await settings.start();
      assert.deepInclude(settings.seen, {
        asked: 1,
        opened: 1,
        declined: false,
      });

      const never = notice(account, "never");
      await never.start();
      await never.start();
      assert.deepInclude(never.seen, { asked: 1, opened: 0, declined: true });

      const unused = notice(account);
      unused.seen.configured = false;
      await unused.start();
      assert.equal(unused.seen.asked, 0, "no synchronization of before");

      const unreadable = notice(() => Promise.reject(new Error("closed")));
      await unreadable.start();
      assert.equal(unreadable.seen.asked, 0, "it is not known to be unlinked");
    });

    it("does not come on a linked computer", async function () {
      const runtime = await running(f);
      await runtime.setAccount({ id: "x", documentId: "d" });
      const linked = notice(() => runtime.account());
      await linked.start();
      assert.equal(linked.seen.asked, 0);
    });

    /** Starts the plugin through its hook and ends it again. */
    async function installedStart(
      answer: number,
      during?: () => Promise<void>,
    ): Promise<{ prompts: Prompts; opened: OpenedSettings[] }> {
      const instance = pluginInstance()!;
      const globals = globalThis as unknown as Record<string, unknown>;
      const { addon, ztoolkit, rootURI } = globals;
      const before = { addon, ztoolkit, rootURI };
      const toolkit = Object.create(instance.data.ztoolkit) as object;
      Object.defineProperty(toolkit, "unregisterAll", { value() {} });
      Object.assign(globals, {
        addon: {
          ...instance,
          data: { ...instance.data, ztoolkit: toolkit, alive: true },
        },
        ztoolkit: toolkit,
        // Without it the settings page is not registered.
        rootURI: "",
      });
      const slot = Zotero as unknown as Record<string, unknown>;
      const { MenuManager: menus, PreferencePanes: panes } = Zotero;
      const columns = Zotero.ItemTreeManager;
      const { registerMenu, unregisterMenu } = menus;
      const { register, unregister } = panes;
      const { registerColumn, unregisterColumn } = columns;
      const { load } = ZoteroOpenAlexCredentialStore.prototype;
      const internal = Zotero.Utilities.Internal as unknown as {
        openPreferences: unknown;
      };
      const { openPreferences } = internal;
      const opened: OpenedSettings[] = [];
      internal.openPreferences = (
        pane: string,
        { scrollTo }: { scrollTo?: string } = {},
      ) => void opened.push({ pane, scrollTo });
      let menu = 0;
      menus.registerMenu = () => `notice-menu-${++menu}`;
      menus.unregisterMenu = () => true;
      panes.register = async () => "notice-preferences";
      panes.unregister = () => true;
      columns.registerColumn = () => "notice-column";
      columns.unregisterColumn = () => true;
      ZoteroOpenAlexCredentialStore.prototype.load = async () => null;
      const prompts = new Prompts(() => answer);
      try {
        await startRuntime(f.environment);
        await during?.();
        // Long enough for a second question, if there is one.
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { prompts, opened };
      } finally {
        prompts.end();
        try {
          await hooks.onShutdown();
        } finally {
          Object.assign(menus, { registerMenu, unregisterMenu });
          Object.assign(panes, { register, unregister });
          Object.assign(columns, { registerColumn, unregisterColumn });
          ZoteroOpenAlexCredentialStore.prototype.load = load;
          internal.openPreferences = openPreferences;
          slot[config.addonInstance] = instance;
          Object.assign(globals, before);
        }
      }
    }

    // Faults: a notice that nothing calls; an answer of the window that means another
    // one; Enter or a closed window that declines for good.
    it("is asked once by a start of the plugin", async function () {
      for (const [name, value] of [
        ["supabaseProjectUrl", "https://project.test"],
        ["supabasePublishableKey", "sb_publishable_for_the_tests_only"],
        ["supabaseEmail", "x@example.com"],
        ["syncMode", "manual"],
      ])
        library.prefs.set(pref(name), value);
      library.prefs.set(pref("trackerSyncDeclined"), false);

      const later = await installedStart(1);
      assert.lengthOf(later.prompts.questions, 1);
      const [{ buttons, usual }] = later.prompts.questions;
      assert.equal(usual, 1, "Enter means later");
      assert.lengthOf(new Set(buttons), 3);
      assert.notInclude(buttons, null);
      assert.isEmpty(later.opened);
      assert.isFalse(library.prefs.get(pref("trackerSyncDeclined")));

      const settings = await installedStart(0);
      assert.lengthOf(settings.prompts.questions, 1);
      assert.lengthOf(settings.opened, 1);
      // Zotero scrolls to what the selector finds, and says nothing when it finds nothing.
      const page = await SettingsPage.open(() => {});
      try {
        const group = page.element("store-sync-action").closest("groupbox");
        const { pane, scrollTo } = settings.opened[0];
        assert.equal(pane, "notice-preferences");
        assert.exists(group?.querySelector(scrollTo!), scrollTo);
      } finally {
        page.leave();
      }
      assert.isFalse(library.prefs.get(pref("trackerSyncDeclined")));

      const never = await installedStart(2);
      assert.lengthOf(never.prompts.questions, 1);
      assert.isEmpty(never.opened);
      assert.isTrue(library.prefs.get(pref("trackerSyncDeclined")));

      const next = await installedStart(2);
      assert.lengthOf(next.prompts.questions, 0);
    });
  });

  describe("C6.11 the page that the plugin registers under the switch", function () {
    let library: ReturnType<typeof fakeLibrary>;

    beforeEach(function () {
      library = fakeLibrary();
      for (const name of [
        "supabaseProjectUrl",
        "supabasePublishableKey",
        "supabaseEmail",
        "trackerSyncAccount",
      ])
        library.prefs.set(pref(name), "");
      library.prefs.set(pref("syncMode"), "manual");
    });

    afterEach(async function () {
      try {
        await cleanupRuntime();
      } finally {
        library.restore();
      }
    });

    // Faults: a build whose page is not registered, or stands beside the old one, whose
    // code answers the same choice with "manual"; a setup text that is not in the build, or
    // not the whole of it.
    it("shows the new part alone, and copies the whole setup SQL", async function () {
      const f = await fixture();
      const production = productionRuntimeEnvironment();
      f.environment.synchronize = production.environment.synchronize;
      const { Internal } = Zotero.Utilities;
      const { copyTextToClipboard } = Internal;
      const copied: string[] = [];
      Internal.copyTextToClipboard = (text: string) => void copied.push(text);
      let page: SettingsPage | undefined;
      try {
        await running(f);
        page = await SettingsPage.open(registerPrefsScripts);
        const { action } = page;
        await until(
          () => page!.action === "sign-in-and-link",
          `the page offers to link, not "${action}"`,
        );
        for (const old of [
          "sync-storage-title",
          "sync-tools-title",
          "supabase-sign-in",
          "check-sync-configuration",
          "sync-now",
          "automatic-sync-frequency",
          "refresh-sync-devices",
          "refresh-statistics",
          "export-sync-data",
          "import-sync-data",
          "apply-sync-import",
        ])
          assert.isFalse(page.has(old), old);
        assert.isNotEmpty(page.merge, "what linking means");
        page.chooseMode("automatic");
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(library.prefs.get(pref("syncMode")), "automatic");
        assert.equal(page.mode, "automatic");
        page.click("copySql");
        await until(() => copied.length > 0, "the SQL is copied");
        const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
        assert.deepEqual(copied, [
          await IOUtils.readUTF8(
            PathUtils.join(
              profile.parent!.parent!.parent!.path,
              ...["supabase", "sync", "zotero_craft_sync.sql"],
            ),
          ),
        ]);
      } finally {
        Internal.copyTextToClipboard = copyTextToClipboard;
        page?.leave();
        await cleanupRuntime();
        production.dispose();
      }
    });

    // C6.3. Faults: Enter, or a closed window, that puts the data of this computer into
    // another account; a question that is shown and not heeded.
    it("asks with Cancel as the usual answer before it links another account", async function () {
      const X = {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        email: "x@a.test",
      };
      const Y = {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        email: "y@a.test",
      };
      const f = await fixture();
      const production = productionRuntimeEnvironment();
      f.environment.synchronize = production.environment.synchronize;
      const client = SupabaseSyncClient.prototype;
      const { signInWithPassword } = client;
      const tokens = ZoteroSupabaseRefreshTokenStore.prototype;
      const { load, save, remove, exchange } = tokens;
      const { request } = Zotero.HTTP;
      const asked: string[] = [];
      client.signInWithPassword = async () => ({
        accessToken: "access",
        refreshToken: "refresh",
        userId: Y.id,
        expiresAt: 9_000_000_000,
      });
      tokens.exchange = fixtureExchange;
      tokens.load = async () => null;
      tokens.save = tokens.remove = async () => {};
      Zotero.HTTP.request = (async (_method: string, url: string) => {
        asked.push(url.split("/").at(-1)!);
        throw new Error("No project here");
      }) as unknown as typeof request;
      let answer = 1;
      const prompts = new Prompts(() => answer);
      let page: SettingsPage | undefined;
      try {
        const runtime = await running(f);
        const link = { id: X.id, documentId: "d" };
        await runtime.setAccount(link);
        library.prefs.set(pref("trackerSyncAccount"), JSON.stringify(X));
        await configureAndSignInHostedSync(
          "https://project.test",
          "sb_publishable_for_the_tests_only",
          Y.email,
          "password",
        );
        page = await SettingsPage.open(registerPrefsScripts);
        await until(() => page!.action === "link-other", "another user");
        assert.isNotEmpty(page.merge, "what linking means");
        page.click("action");
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.lengthOf(prompts.questions, 1);
        const [{ text, buttons, usual }] = prompts.questions;
        for (const { email } of [X, Y]) assert.include(text, email);
        assert.equal(usual, 1, "Enter means Cancel");
        assert.isOk(buttons[0]);
        assert.isOk(buttons[1]);
        assert.isNull(buttons[2]);
        assert.isEmpty(asked, "after Cancel");
        assert.deepEqual(await runtime.account(), link);

        answer = 0;
        page.click("action");
        await until(() => asked.length > 0, "the link begins");
        assert.equal(asked[0], "zotero_craft_sync_join");
        await until(() => page!.action === "link-other", "the act has ended");
        page.assertRefused("no-answer", "link");
        assert.deepEqual(await runtime.account(), link);
      } finally {
        page?.leave();
        prompts.end();
        await cleanupRuntime();
        production.dispose();
        await signOutHostedSync();
        Zotero.HTTP.request = request;
        client.signInWithPassword = signInWithPassword;
        Object.assign(tokens, { load, save, remove, exchange });
      }
    });
  });
});
