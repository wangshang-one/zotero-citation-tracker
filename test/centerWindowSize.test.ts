import { windowAddress } from "../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../package.json";
import * as geometry from "../src/modules/featureWindowGeometry";
import { registerPrefsScripts } from "../src/modules/preferenceScript";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { pluginInstance } from "./pluginInstance";
import { KeptPrefs, SettingsPage } from "./settingsPage";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";
import { needWindowManager } from "./windowManager";

/** The size of the main window at opening: point 2 of the design `window-details`. The
 * functions on every screen, the window on the one screen of a run without a display
 * (1366 x 768 there), and the setting. */

interface Screen {
  availWidth: number;
  availHeight: number;
}
interface Size {
  width: number;
  height: number;
  maximized: boolean;
}

/** With the frame, which a size is measured by, and without it. */
interface ClosingWindow {
  windowState: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  screen: Screen;
}

/** The usable part of the screens of the design, in CSS pixels. The last is a screen of
 * 1920 x 1040 at 150%. */
const SCREENS = [
  [1366, 728],
  [1920, 1040],
  [3840, 2080],
  [1280, 693],
] as const;
const screenOf = ([availWidth, availHeight]: readonly [
  number,
  number,
]): Screen => ({ availWidth, availHeight });
const FULL_HD = screenOf(SCREENS[1]);
const LAPTOP = screenOf(SCREENS[0]);

const centerAddress = () => windowAddress("citationCenter");
const ID = `${config.addonRef}-window`;

/** What Mozilla's chrome window says of itself. */
const [MAXIMIZED, MINIMIZED, NORMAL, FULLSCREEN] = [1, 2, 3, 4];

const kept = (width: number, height: number, maximized = false): string =>
  JSON.stringify({ width, height, maximized });

const openingSize = (choice: string, last: string, screen: Screen): Size =>
  geometry.openingSize(choice, last, screen);
const closingSize = (last: string, window: ClosingWindow): string =>
  geometry.closingSize(last, window);

/** The design names no rounding, so one pixel is free. */
function assertSize(
  size: Size,
  expected: readonly [number, number],
  screen: Screen,
  what: string,
): void {
  const { width, height } = size;
  assert.isTrue(Number.isInteger(width), `${what}: whole width ${width}`);
  assert.isTrue(Number.isInteger(height), `${what}: whole height ${height}`);
  assert.closeTo(width, expected[0], 1, `${what}: width`);
  assert.closeTo(height, expected[1], 1, `${what}: height`);
  assert.isAtMost(width, screen.availWidth, `${what}: within the screen`);
  assert.isAtMost(height, screen.availHeight, `${what}: within the screen`);
}

describe("The size of the main window", function () {
  describe("The functions", function () {
    const EXPECTED = {
      // 90% x 88%, and never below 1044 x 720 where the screen has that.
      automatic: [
        [1229, 720],
        [1728, 915],
        [3456, 1830],
        [1152, 693],
      ],
      // Not lifted by that floor.
      "80": [
        [1093, 582],
        [1536, 832],
        [3072, 1664],
        [1024, 554],
      ],
      "90": [
        [1229, 655],
        [1728, 936],
        [3456, 1872],
        [1152, 624],
      ],
    } as const;

    for (const choice of ["automatic", "80", "90"] as const)
      it(`gives a first window its share of every screen: ${choice}`, function () {
        for (const [n, size] of SCREENS.entries()) {
          const screen = screenOf(size);
          const what = `${choice} on ${size.join(" x ")}`;
          const opening = openingSize(choice, "", screen);
          assertSize(opening, EXPECTED[choice][n]!, screen, what);
          assert.isFalse(opening.maximized, what);
        }
      });

    it("maximizes with the first Automatic size for Restore, and with the ordinary size that is kept", function () {
      for (const [n, size] of SCREENS.entries()) {
        const screen = screenOf(size);
        const first = openingSize("maximized", "", screen);
        assert.isTrue(first.maximized);
        assertSize(
          first,
          EXPECTED.automatic[n]!,
          screen,
          `first on ${size[0]}`,
        );
      }
      const later = openingSize("maximized", kept(0.5, 0.75), FULL_HD);
      assert.isTrue(later.maximized);
      assertSize(later, [960, 780], FULL_HD, "a size is kept");
    });

    it("opens Automatic as the window closed last, also on another screen", function () {
      for (const size of SCREENS) {
        const screen = screenOf(size);
        const opening = openingSize("automatic", kept(0.6, 0.5), screen);
        const expected = [size[0] * 0.6, size[1] * 0.5] as const;
        // The least size is for the first Automatic alone.
        assertSize(opening, expected, screen, `on ${size.join(" x ")}`);
        assert.isFalse(opening.maximized);
      }
      const maximized = openingSize("automatic", kept(0.6, 0.5, true), FULL_HD);
      assert.isTrue(maximized.maximized, "it was maximized");
      assertSize(maximized, [1152, 520], FULL_HD, "for Restore");
    });

    it("leaves the last size to Automatic: 80% and 90% have their own", function () {
      for (const [choice, expected] of [
        ["80", [1536, 832]],
        ["90", [1728, 936]],
      ] as const) {
        const opening = openingSize(choice, kept(0.5, 0.5, true), FULL_HD);
        assert.isFalse(opening.maximized, choice);
        assertSize(opening, expected, FULL_HD, choice);
      }
    });

    it("is never larger than the screen", function () {
      for (const last of ["", kept(1, 1), kept(1.4, 2)])
        for (const choice of ["automatic", "80", "90", "maximized"])
          for (const screen of [
            LAPTOP,
            // Smaller than the least size of a new window.
            { availWidth: 800, availHeight: 560 },
          ]) {
            const { width, height } = openingSize(choice, last, screen);
            const what = `${choice}, ${last || "-"}, ${screen.availWidth}`;
            assert.isAtMost(width, screen.availWidth, what);
            assert.isAtMost(height, screen.availHeight, what);
            assert.isAbove(Math.min(width, height), 0, what);
          }
    });

    it("takes any other choice for Automatic, and a damaged last size for none", function () {
      for (const choice of ["", "85", "Maximized", "100%"]) {
        assert.deepEqual(
          openingSize(choice, "", FULL_HD),
          openingSize("automatic", "", FULL_HD),
          `"${choice}"`,
        );
        assert.deepEqual(
          openingSize(choice, kept(0.5, 0.5, true), FULL_HD),
          openingSize("automatic", kept(0.5, 0.5, true), FULL_HD),
          `"${choice}" with a last size`,
        );
      }
      for (const last of [
        "x",
        '{"width":0.9,',
        "null",
        "7",
        "[]",
        "{}",
        '{"width":0.5,"maximized":false}',
        '{"height":0.5,"maximized":false}',
        '{"width":"wide","height":0.5,"maximized":false}',
        '{"width":null,"height":0.5,"maximized":false}',
        kept(0, 0.5),
        kept(0.5, -0.5),
      ])
        for (const choice of ["automatic", "maximized"])
          assert.deepEqual(
            openingSize(choice, last, FULL_HD),
            openingSize(choice, "", FULL_HD),
            `${choice} after ${last}`,
          );
    });

    const closing = (
      windowState: number,
      outerWidth: number,
      outerHeight: number,
      screen = FULL_HD,
    ) => ({
      ...{ windowState, outerWidth, outerHeight, screen },
      ...{ innerWidth: outerWidth - 16, innerHeight: outerHeight - 39 },
    });

    it("keeps an ordinary size as shares of the screen", function () {
      assert.deepEqual(
        JSON.parse(closingSize("", closing(NORMAL, 960, 780))) as Size,
        { width: 0.5, height: 0.75, maximized: false },
      );
      // Another one takes the place of the last, whatever that was.
      for (const last of [kept(0.9, 0.88, true), "x"])
        assert.deepEqual(
          JSON.parse(closingSize(last, closing(NORMAL, 960, 780))) as Size,
          { width: 0.5, height: 0.75, maximized: false },
          last,
        );
    });

    it("keeps the ordinary size beside a maximized window", function () {
      const big = closing(MAXIMIZED, 1936, 1056);
      assert.deepEqual(JSON.parse(closingSize(kept(0.5, 0.75), big)) as Size, {
        width: 0.5,
        height: 0.75,
        maximized: true,
      });
      const again = closingSize(kept(0.5, 0.75, true), big);
      assert.deepEqual(JSON.parse(again) as Size, {
        width: 0.5,
        height: 0.75,
        maximized: true,
      });
      // None is kept: the one that Automatic gives first, on each screen.
      for (const [n, size] of SCREENS.entries())
        for (const last of ["", "x"]) {
          const screen = screenOf(size);
          const value = closingSize(
            last,
            closing(MAXIMIZED, size[0], size[1], screen),
          );
          const next = openingSize("automatic", value, screen);
          assert.isTrue(next.maximized);
          assertSize(next, EXPECTED.automatic[n]!, screen, `after "${last}"`);
        }
    });

    it("changes nothing when the window is closed while minimized or in full screen", function () {
      for (const state of [MINIMIZED, FULLSCREEN])
        for (const last of ["", kept(0.5, 0.75), kept(0.5, 0.75, true)])
          assert.equal(
            closingSize(last, closing(state, 160, 28)),
            last,
            `state ${state} after "${last}"`,
          );
    });

    it("gives the size back that was closed, however often", function () {
      for (const size of SCREENS) {
        const screen = screenOf(size);
        const mine = [
          Math.round(size[0] * 0.613),
          Math.round(size[1] * 0.777),
        ] as const;
        let [width, height]: readonly [number, number] = mine;
        let last = "";
        for (let time = 0; time < 10; time++) {
          last = closingSize(last, closing(NORMAL, width, height, screen));
          ({ width, height } = openingSize("automatic", last, screen));
        }
        assert.closeTo(width, mine[0], 1, `on ${size.join(" x ")}`);
        assert.closeTo(height, mine[1], 1, `on ${size.join(" x ")}`);
      }
    });
  });

  describe("The window", function () {
    this.timeout(60_000);
    const globals = globalThis as typeof globalThis & {
      addon?: unknown;
      ztoolkit?: unknown;
    };
    let previous: Record<string, unknown>;
    let prefs: KeptPrefs;
    const windows: Window[] = [];
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic === "domwindowopened") windows.push(subject as Window);
      },
    };
    const centers = () =>
      windows.filter(
        (window) =>
          !window.closed && window.document.documentURI === centerAddress(),
      );
    let screen: Window["screen"];
    /** A paper of its own opens another window; without a DOI it reads nothing. */
    let bare: Zotero.Item;

    before(async function () {
      previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
      const plugin = pluginInstance()!;
      Object.assign(globals, { addon: plugin, ztoolkit: plugin.data.ztoolkit });
      ({ screen } = Zotero.getMainWindow());
      await startEmptyStore();
      bare = new Zotero.Item("journalArticle");
      bare.setField("title", "Another one");
      await bare.saveTx();
    });

    after(async function () {
      await bare.eraseTx();
      await cleanupRuntime();
      Object.assign(globals, previous);
    });

    beforeEach(function () {
      windows.length = 0;
      prefs = new KeptPrefs({
        centerWindowSize: "automatic",
        centerWindowLast: "",
      });
      Services.ww.registerNotification(observer);
    });

    afterEach(async function () {
      Services.ww.unregisterNotification(observer);
      disposeCitationCenter();
      await until(
        () => windows.every(({ closed }) => closed),
        "windows closed",
      );
      prefs.restore();
    });

    async function until(ready: () => unknown, what: string): Promise<void> {
      const deadline = Date.now() + 10_000;
      while (!ready()) {
        assert.isBelow(Date.now(), deadline, what);
        await Zotero.Promise.delay(20);
      }
    }

    it("keeps the saved size on close before construction", async function () {
      const last = kept(0.63, 0.72, true);
      prefs.set("centerWindowLast", last);
      const starting = showCitationCenter({ focusedItem: bare });
      assert.lengthOf(windows, 1);
      const win = windows[0]!;
      assert.isNull(win.document.getElementById("citation-center-layout"));
      win.close();
      await starting;
      await until(() => win.closed, "closed before construction");
      assert.equal(prefs.get("centerWindowLast"), last);
    });

    it("keeps the saved size when it is closed as soon as it is built", async function () {
      await needWindowManager(this);
      const last = kept(0.63, 0.72, true);
      prefs.set("centerWindowLast", last);
      const starting = showCitationCenter({ focusedItem: bare });
      const win = windows[0]!;
      let built = false;
      // After the listener of the plugin, still in the same event.
      win.addEventListener("load", () => {
        if (win.document.documentURI !== centerAddress()) return;
        built = !!win.document.getElementById("citation-center-layout");
        win.close();
      });
      await starting;
      await until(() => win.closed, "closed");
      await Zotero.Promise.delay(100);
      assert.isTrue(built, "it was built");
      assert.equal(prefs.get("centerWindowLast"), last);
    });
    async function open(newWindow = false): Promise<Window> {
      const before = centers();
      await showCitationCenter(
        newWindow ? { focusedItem: bare, newWindow } : {},
      );
      const opened = centers().filter((window) => !before.includes(window));
      assert.lengthOf(opened, 1, "one window opens");
      const [window] = opened as [Window];
      // The system shows it in its place a moment after it has loaded; what is done to
      // it before is undone by that.
      await until(
        () =>
          window.windowState === MAXIMIZED || window.screenX > screen.availLeft,
        "it has its place",
      );
      return window;
    }
    /** The user closes it. */
    async function close(window: Window): Promise<void> {
      window.close();
      await until(() => window.closed, "it closes");
      // `closed` is true before the window has gone.
      await Zotero.Promise.delay(100);
    }
    const state = (window: Window, name: string, value: number) =>
      until(() => window.windowState === value, name);
    async function resize(window: Window, width: number, height: number) {
      window.resizeTo(width, height);
      await until(
        () => window.outerWidth === width && window.outerHeight === height,
        `${width} x ${height}`,
      );
    }
    const assertWindow = async (
      window: Window,
      [width, height]: readonly [number, number],
      what: string,
    ) => {
      await until(
        () => Math.abs(window.outerWidth - width) <= 1,
        `${what}: ${window.outerWidth} is ${width} wide`,
      );
      assert.closeTo(window.outerHeight, height, 1, `${what}: height`);
      assert.equal(window.windowState, NORMAL, `${what}: ordinary`);
    };
    const share = (width: number, height: number) =>
      [
        Math.round(screen.availWidth * width),
        Math.round(screen.availHeight * height),
      ] as const;
    const first = () =>
      [
        Math.min(
          screen.availWidth,
          Math.max(1044, Math.round(screen.availWidth * 0.9)),
        ),
        Math.min(
          screen.availHeight,
          Math.max(720, Math.round(screen.availHeight * 0.88)),
        ),
      ] as const;

    // A run without a display has one screen without a scaling and gives a window no
    // frame. That a second screen, a scaling, a frame or a snapped window changes nothing
    // of this is to be seen with a display.
    it("opens each choice in its size, in the middle of the screen", async function () {
      for (const [choice, size] of [
        ["automatic", first()],
        ["80", share(0.8, 0.8)],
        ["90", share(0.9, 0.9)],
      ] as const) {
        prefs.set("centerWindowLast", "");
        prefs.set("centerWindowSize", choice);
        const window = await open();
        await assertWindow(window, size, choice);
        const off = () => [
          window.screenX -
            screen.availLeft -
            (screen.availWidth - window.outerWidth) / 2,
          window.screenY -
            screen.availTop -
            (screen.availHeight - window.outerHeight) / 2,
        ];
        await until(
          () => off().every((distance) => Math.abs(distance) <= 1),
          `${choice}: in the middle, but for ${off().join()}`,
        );
        await close(window);
      }
    });

    it("opens maximized, with the first size of Automatic for Restore", async function () {
      await needWindowManager(this);
      prefs.set("centerWindowSize", "maximized");
      const window = await open();
      await state(window, "it is maximized", MAXIMIZED);
      window.restore();
      await state(window, "it is restored", NORMAL);
      await assertWindow(window, first(), "restored");
    });

    it("is still maximized a while after it has opened, whatever was closed last", async function () {
      await needWindowManager(this);
      for (const [choice, last, size] of [
        ["maximized", "", first()],
        ["maximized", kept(0.7, 0.79), share(0.7, 0.79)],
        ["automatic", kept(0.7, 0.79, true), share(0.7, 0.79)],
      ] as const) {
        prefs.set("centerWindowLast", last);
        prefs.set("centerWindowSize", choice);
        const window = await open();
        const seen: string[] = [];
        for (let turn = 0; turn < 15; turn++) {
          seen.push(
            `${window.windowState}:${window.outerWidth}x${window.outerHeight}`,
          );
          await Zotero.Promise.delay(100);
        }
        assert.equal(window.windowState, MAXIMIZED, seen.join(" "));
        assert.isAtLeast(window.outerWidth, screen.availWidth, seen.join(" "));
        window.restore();
        await assertWindow(window, size, `${choice} restored`);
        await close(window);
      }
    });

    it("opens Automatic as the window closed last: ordinary, maximized, and ordinary again", async function () {
      await needWindowManager(this);
      let window = await open();
      await assertWindow(window, first(), "the first one");
      await resize(window, 960, 640);
      await close(window);
      window = await open();
      await assertWindow(window, [960, 640], "the size closed last");
      window.maximize();
      await state(window, "maximized", MAXIMIZED);
      await close(window);
      window = await open();
      await state(window, "it opens maximized", MAXIMIZED);
      window.restore();
      await state(window, "restored", NORMAL);
      await assertWindow(window, [960, 640], "the ordinary size for Restore");
      await close(window);
      window = await open();
      await assertWindow(window, [960, 640], "it was not maximized any more");
    });

    it("forgets nothing when it is closed while minimized or in full screen", async function () {
      await needWindowManager(this);
      let window = await open();
      await resize(window, 960, 640);
      await close(window);
      const last = prefs.get("centerWindowLast");
      assert.isNotEmpty(last);
      for (const [name, value, change] of [
        ["minimized", MINIMIZED, () => window.minimize()],
        ["full screen", FULLSCREEN, () => (window.fullScreen = true)],
      ] as const) {
        window = await open();
        await resize(window, 1000, 660);
        change();
        await state(window, name, value);
        await close(window);
        assert.equal(prefs.get("centerWindowLast"), last, name);
      }
      window = await open();
      await assertWindow(window, [960, 640], "as before");
    });

    it("goes by the window that was closed last, not the one that was opened last", async function () {
      const one = await open();
      const two = await open(true);
      await resize(one, 960, 640);
      await resize(two, 1000, 660);
      await close(two);
      await close(one);
      await assertWindow(await open(), [960, 640], "the one closed last");
    });

    it("knows the last size also under another choice", async function () {
      prefs.set("centerWindowSize", "80");
      let window = await open();
      await resize(window, 960, 640);
      await close(window);
      window = await open();
      await assertWindow(window, share(0.8, 0.8), "80% stays 80%");
      await resize(window, 1000, 660);
      await close(window);
      prefs.set("centerWindowSize", "automatic");
      await assertWindow(await open(), [1000, 660], "Automatic");
    });

    it("does not resize a window that is reused, whatever is chosen meanwhile", async function () {
      const window = await open();
      await resize(window, 960, 640);
      for (const choice of ["80", "maximized"]) {
        prefs.set("centerWindowSize", choice);
        await showCitationCenter({ view: "references" });
        await showCitationCenter({ view: "citations" });
        await Zotero.Promise.delay(100);
        assert.deepEqual(centers(), [window], choice);
        assert.deepEqual(
          [window.outerWidth, window.outerHeight, window.windowState],
          [960, 640, NORMAL],
          choice,
        );
        assert.equal(prefs.get("centerWindowSize"), choice, "the choice stays");
      }
    });

    it("opens the next window as chosen, and leaves the one that is open", async function () {
      await needWindowManager(this);
      const window = await open();
      await resize(window, 960, 640);
      prefs.set("centerWindowSize", "maximized");
      const next = await open(true);
      await state(next, "the next one is maximized", MAXIMIZED);
      assert.equal(window.windowState, NORMAL);
    });
  });

  describe("The setting", function () {
    let prefs: KeptPrefs;
    let page: SettingsPage | undefined;

    beforeEach(function () {
      prefs = new KeptPrefs({ centerWindowSize: "automatic" });
    });

    afterEach(function () {
      page?.leave();
      page = undefined;
      prefs.restore();
    });
    const open = async () =>
      (page = await SettingsPage.open(registerPrefsScripts));
    const menu = () => page!.element<XULMenuListElement>("window-size");
    const choices = () => [...menu().querySelectorAll("menuitem")];
    /** What an element says in a language: by its message, or by itself. */
    const says = (element: Element, language: string): string => {
      const id = element.getAttribute("data-l10n-id");
      if (!id)
        return element.getAttribute("label") ?? element.textContent!.trim();
      const [message] = new Localization(
        [`${config.addonRef}-preferences.ftl`],
        true,
        undefined,
        [language],
      ).formatMessagesSync([{ id }]);
      return (
        message?.attributes?.find(({ name }) => name === "label")?.value ??
        message?.value ??
        ""
      );
    };

    it("has Automatic as its default, and no last size", function () {
      prefs.restore();
      const branch = Services.prefs.getDefaultBranch(`${config.prefsPrefix}.`);
      assert.equal(
        branch.getStringPref("centerWindowSize", "none"),
        "automatic",
      );
      assert.equal(branch.getStringPref("centerWindowLast", "none"), "");
    });

    it("stands in the last group, after what the plugin works with, in both languages", async function () {
      await open();
      const title = page!.element("window-title");
      const group = title.closest("groupbox")!;
      assert.equal(group.getAttribute("aria-labelledby"), `${ID}-title`);
      assert.deepEqual(
        [...group.parentElement!.querySelectorAll("groupbox")].map((each) =>
          each.getAttribute("aria-labelledby"),
        ),
        ["openalex", "sync", "mcp", "paper", "window"].map(
          (name) => `${config.addonRef}-${name}-title`,
        ),
      );
      assert.equal(title.localName, "h2");
      assert.deepEqual(
        [...group.querySelectorAll("menulist")].map(({ id }) => id),
        [`${ID}-size`, `${ID}-theme`],
      );
      assert.isTrue(group.contains(menu()));
      // The build of the others: a label beside the control, which names it.
      const named = group.querySelector(`label[for="${ID}-size"]`)!;
      assert.exists(named, "the label of the menu");
      const words = named.querySelector("[data-l10n-id]") ?? named;
      assert.deepEqual(
        choices().map((choice) => choice.getAttribute("value")),
        ["automatic", "80", "90", "maximized"],
      );
      for (const [language, heading, name, texts] of [
        ["en-US", "Window", "Window size", ["Auto", "80%", "90%", "100%"]],
        ["zh-CN", "窗口", "窗口大小", ["自动", "80%", "90%", "100%"]],
      ] as const) {
        assert.equal(says(title, language), heading);
        // Labels of the pane end with a colon or do not.
        assert.equal(says(words, language).replace(/[:：]$/, ""), name);
        assert.deepEqual(
          choices().map((choice) => says(choice, language)),
          [...texts],
        );
      }
    });

    it("shows the choice and keeps another one", async function () {
      prefs.set("centerWindowSize", "90");
      await open();
      assert.equal(menu().value, "90");
      for (const choice of ["maximized", "80", "automatic"]) {
        menu().value = choice;
        const { Event } = menu().ownerDocument!.defaultView as Window &
          typeof globalThis;
        menu().dispatchEvent(new Event("command", { bubbles: true }));
        assert.equal(prefs.get("centerWindowSize"), choice);
      }
    });

    it("shows Automatic for a value that it does not know", async function () {
      prefs.set("centerWindowSize", "85");
      await open();
      assert.equal(menu().value, "automatic");
    });
  });
});
