import { windowAddress } from "../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../package.json";
import { chooseCitationDestination } from "../src/modules/citationDestination";
import { registerPrefsScripts } from "../src/modules/preferenceScript";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { pluginInstance } from "./pluginInstance";
import { KeptPrefs, SettingsPage } from "./settingsPage";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";

/** Zotero's own choice: 0 is dark, 1 light, 2 what the system has. */
const ZOTERO_THEME = "browser.theme.toolbar-theme";

/** The theme of the plugin's windows: the user's request of 2026-12-28. */
describe("The theme of the plugin's windows", function () {
  this.timeout(60_000);
  const globals = globalThis as typeof globalThis & {
    addon?: unknown;
    ztoolkit?: unknown;
  };
  let previous: Record<string, unknown>;
  let prefs: KeptPrefs;
  let page: SettingsPage | undefined;
  const windows: Window[] = [];
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic === "domwindowopened") windows.push(subject as Window);
    },
  };
  const isDark = (window: Window): boolean =>
    window.matchMedia("(prefers-color-scheme: dark)")!.matches;
  const main = () => Zotero.getMainWindow() as unknown as Window;
  /** The brightness of the text in the content: high on a dark ground. */
  const text = (window: Window): number => {
    const shown = window
      .getComputedStyle(window.document.documentElement!)!
      .color.match(/[\d.]+/g)!;
    return Number(shown[0]);
  };

  async function until(ready: () => unknown, what: string): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (!ready()) {
      assert.isBelow(Date.now(), deadline, what);
      await Zotero.Promise.delay(20);
    }
  }
  const shows = (window: Window, dark: boolean, what: string) =>
    until(() => isDark(window) === dark && text(window) > 128 === dark, what);
  async function zotero(dark: boolean): Promise<void> {
    Services.prefs.setIntPref(ZOTERO_THEME, dark ? 0 : 1);
    await until(() => isDark(main()) === dark, "Zotero has its theme");
  }
  async function open(): Promise<Window> {
    windows.length = 0;
    await showCitationCenter({});
    const window = windows.find(
      ({ closed, document }) =>
        !closed && document.documentURI === windowAddress("citationCenter"),
    );
    return window!;
  }

  before(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    const plugin = pluginInstance()!;
    Object.assign(globals, { addon: plugin, ztoolkit: plugin.data.ztoolkit });
    await startEmptyStore();
  });

  after(async function () {
    await cleanupRuntime();
    Object.assign(globals, previous);
  });

  beforeEach(function () {
    prefs = new KeptPrefs({ centerTheme: "automatic" });
    Services.ww.registerNotification(observer);
  });

  afterEach(async function () {
    page?.leave();
    page = undefined;
    disposeCitationCenter();
    await until(() => windows.every(({ closed }) => closed), "windows closed");
    Services.ww.unregisterNotification(observer);
    prefs.restore();
    Services.prefs.clearUserPref(ZOTERO_THEME);
  });

  it("has Auto as its default", function () {
    assert.equal(
      Services.prefs
        .getDefaultBranch(`${config.prefsPrefix}.`)
        .getStringPref("centerTheme", "none"),
      "automatic",
    );
  });

  it("opens in the chosen theme and leaves Zotero its own", async function () {
    for (const dark of [true, false]) {
      await zotero(!dark);
      prefs.set("centerTheme", dark ? "dark" : "light");
      const window = await open();
      await shows(window, dark, `the window is ${dark ? "dark" : "light"}`);
      assert.equal(isDark(main()), !dark, "Zotero keeps its theme");
      disposeCitationCenter();
      await until(() => window.closed, "it closes");
    }
  });

  it("changes an open window at once, and follows Zotero under Auto", async function () {
    await zotero(false);
    const window = await open();
    await shows(window, false, "Auto is light with Zotero");
    await zotero(true);
    await shows(window, true, "Auto goes dark with Zotero");
    prefs.set("centerTheme", "light");
    await shows(window, false, "Light");
    assert.isTrue(isDark(main()), "Zotero stays dark");
    await zotero(false);
    prefs.set("centerTheme", "dark");
    await shows(window, true, "Dark");
    prefs.set("centerTheme", "automatic");
    await shows(window, false, "Auto is Zotero's again");
    prefs.set("centerTheme", "dark");
    await shows(window, true, "Dark again");
    prefs.set("centerTheme", "purple");
    await shows(window, false, "an unknown value is Auto");
  });

  it("reaches the window that asks where a work goes", async function () {
    await zotero(false);
    prefs.set("centerTheme", "dark");
    const owner = await open();
    const asked = chooseCitationDestination(undefined, undefined, {
      window: owner,
    });
    const find = () =>
      windows.find(
        ({ closed, document }) =>
          !closed &&
          document.documentURI === windowAddress("citationDestination"),
      );
    await until(find, "the question opens");
    const question = find()!;
    await until(() => isDark(question), "it is dark too");
    question.close();
    await asked;
  });

  it("is chosen in the settings, in both languages", async function () {
    prefs.set("centerTheme", "dark");
    page = await SettingsPage.open(registerPrefsScripts);
    const menu = page.element<XULMenuListElement>("window-theme");
    assert.equal(menu.value, "dark");
    const choices = [...menu.querySelectorAll("menuitem")];
    assert.deepEqual(
      choices.map((choice) => choice.getAttribute("value")),
      ["automatic", "light", "dark"],
    );
    const name = menu.closest("label")!.querySelector("[data-l10n-id]")!;
    for (const [language, label, texts] of [
      ["en-US", "Theme:", ["Auto", "Light", "Dark"]],
      ["zh-CN", "主题：", ["自动", "浅色", "深色"]],
    ] as const) {
      const messages = new Localization(
        [`${config.addonRef}-preferences.ftl`],
        true,
        undefined,
        [language],
      ).formatMessagesSync(
        [name, ...choices].map((element) => ({
          id: element.getAttribute("data-l10n-id")!,
        })),
      );
      assert.equal(messages[0]!.value, label);
      assert.deepEqual(
        messages.slice(1).map((message) => message!.attributes![0]!.value),
        [...texts],
      );
    }
    for (const choice of ["light", "automatic", "dark"]) {
      menu.value = choice;
      const { Event } = menu.ownerDocument!.defaultView as Window &
        typeof globalThis;
      menu.dispatchEvent(new Event("command", { bubbles: true }));
      assert.equal(prefs.get("centerTheme"), choice);
    }
  });
});
