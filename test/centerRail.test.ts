import { windowAddress } from "../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../package.json";
import { RAIL_SYNC_STATES } from "../src/modules/centerRail";
import {
  CITATION_CENTER_DETAIL_MIN_WIDTH,
  CITATION_CENTER_RAIL_WIDTH,
  CITATION_CENTER_SIDEBAR_MIN_WIDTH,
} from "../src/modules/citationCenterModel";
import { sharedWindowGeometry } from "../src/modules/featureWindowGeometry";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { getString } from "../src/utils/locale";
import { clearPref, getPref, setPref } from "../src/utils/prefs";
import { pluginInstance } from "./pluginInstance";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";
import { forgetWindowSize } from "./settingsPage";
import { anotherWindow } from "./libraryTabs";

/** The rail of the real window: rules 2, 3, 5, 7 and 13 of
 * doc/design/MAIN_WINDOW_DESIGN.md. What it says of a running synchronization is in
 * test/trackerStore/runtimeRail.test.ts. */

const FONT_SIZE = "extensions.zotero.fontSize";
const centerAddress = () => windowAddress("citationCenter");
const ENTRIES = ["citations", "data", "sync", "settings"] as const;

async function until(ready: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert.isBelow(Date.now(), deadline, what);
    await Zotero.Promise.delay(20);
  }
}

const internal = Zotero.Utilities.Internal as unknown as {
  openPreferences: unknown;
};

describe("The rail of the main window", function () {
  this.timeout(60_000);
  const globals = globalThis as typeof globalThis & {
    addon?: { data: { locale?: { current: Localization } } };
    ztoolkit?: unknown;
  };
  let previous: Record<string, unknown>;
  let opened: { pane: string; scrollTo?: string }[];
  let openPreferences: unknown;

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
    disposeCitationCenter();
    forgetWindowSize();
    ({ openPreferences } = internal);
    opened = [];
    internal.openPreferences = (
      pane: string,
      { scrollTo }: { scrollTo?: string } = {},
    ) => void opened.push({ pane, scrollTo });
  });

  afterEach(function () {
    internal.openPreferences = openPreferences;
    disposeCitationCenter();
    Services.prefs.clearUserPref(FONT_SIZE);
    clearPref("centerWindowSize");
    clearPref("citationCenterSidebarRatio");
    clearPref("citationCenterSidebarWidth");
  });

  async function openCenter(owner?: Window): Promise<Window> {
    // One that was closed a moment ago may still be told of.
    const known = new Set([
      ...Services.wm.getEnumerator("zoterocraft:citation-center"),
    ]);
    await showCitationCenter({ owner });
    let center: Window | undefined;
    await until(() => {
      center = (
        [
          ...Services.wm.getEnumerator("zoterocraft:citation-center"),
        ] as Window[]
      ).find(
        (window) =>
          !known.has(window as never) &&
          window.document.documentURI === centerAddress() &&
          Boolean(window.document.querySelector("[data-center-refresh]")),
      );
      return Boolean(center);
    }, "the main window opens");
    return center!;
  }

  const css = (element: Element) =>
    element.ownerDocument!.defaultView!.getComputedStyle(element)!;
  const rail = (window: Window) =>
    window.document.getElementById("citation-center-rail")!;
  const entry = (window: Window, name: (typeof ENTRIES)[number]) =>
    window.document.getElementById(
      `citation-center-rail-${name}`,
    ) as HTMLButtonElement;
  const under = <T>(element: Element, states: string[], read: () => T) => {
    const inspector = (
      element.ownerDocument!.defaultView as unknown as {
        InspectorUtils: typeof InspectorUtils;
      }
    ).InspectorUtils;
    for (const state of states) inspector.addPseudoClassLock(element, state);
    try {
      return read();
    } finally {
      for (const state of states)
        inspector.removePseudoClassLock(element, state);
    }
  };
  /** A named value where it is painted. */
  const role = (window: Window, value: string) => {
    const probe = window.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.color = value;
    rail(window).append(probe);
    const { color } = css(probe);
    probe.remove();
    return color;
  };

  /** Every word stands whole in its entry, on one line, and every entry in the rail. */
  function assertNothingCut(window: Window, what: string): void {
    const outer = rail(window).getBoundingClientRect();
    assert.isAtLeast(outer.width, CITATION_CENTER_RAIL_WIDTH, what);
    assert.isAtMost(
      rail(window).scrollWidth,
      rail(window).clientWidth,
      `${what}: the rail`,
    );
    for (const name of ENTRIES) {
      const button = entry(window, name);
      const box = button.getBoundingClientRect();
      // The focus ring takes 4 px around the entry.
      assert.isAtLeast(box.left - 4, outer.left - 0.5, `${what}: ${name}`);
      assert.isAtMost(box.right + 4, outer.right + 0.5, `${what}: ${name}`);
      const words = [...button.querySelectorAll(".cc-words > *")];
      assert.isNotEmpty(words);
      for (const word of words) {
        const place = `${what}: ${word.textContent}`;
        assert.isNotEmpty(word.textContent, place);
        const { left, right, height } = word.getBoundingClientRect();
        assert.isAtLeast(left, box.left, place);
        assert.isAtMost(right, box.right, place);
        const range = window.document.createRange();
        range.selectNodeContents(word);
        assert.lengthOf([...range.getClientRects()!], 1, `${place}, one line`);
        assert.isAtLeast(box.height, height + 20, place);
      }
    }
  }

  it("stands first, from the rule of the title bar to the foot, with a rule beside the list", async function () {
    const window = await openCenter();
    const { document } = window;
    const host = document.getElementById("citation-center-host")!;
    const list = document.querySelector(".cc-sidebar")!;
    const [box, around, beside] = [rail(window), host, list].map((element) =>
      element.getBoundingClientRect(),
    );
    assert.closeTo(box.top, around.top + 1, 0.5, "below the rule");
    assert.closeTo(box.bottom, around.bottom, 0.5);
    assert.closeTo(box.left, around.left, 0.5);
    assert.closeTo(box.right, beside.left, 0.5);
    assert.equal(css(rail(window)).borderInlineEndWidth, "1px");
    assert.equal(
      css(rail(window)).backgroundColor,
      "rgba(0, 0, 0, 0)",
      "the ground as it is",
    );
    if (Zotero.isWin) assert.equal(box.width, CITATION_CENTER_RAIL_WIDTH);

    // As the eye reads: Citations, Data, then at the foot the other two.
    assert.deepEqual(
      [...host.querySelectorAll("button")].slice(0, 4),
      ENTRIES.map((name) => entry(window, name)),
      "first for the keys and a screen reader",
    );
    const tops = ENTRIES.map(
      (name) => entry(window, name).getBoundingClientRect().top,
    );
    assert.deepEqual(
      [...tops].sort((a, b) => a - b),
      tops,
    );
    assert.closeTo(
      entry(window, "settings").getBoundingClientRect().bottom,
      box.bottom,
      8,
    );
    for (const name of ENTRIES) {
      const button = entry(window, name);
      assert.equal(button.tabIndex, 0);
      assert.isFalse(button.disabled);
      button.focus();
      assert.strictEqual(document.activeElement, button);
      const sign = button.querySelector(".cc-rail-sign")!;
      const { width, height } = sign.getBoundingClientRect();
      assert.deepEqual([width, height], [20, 20]);
    }
    assert.equal(rail(window).localName, "nav");
    assert.equal(
      rail(window).getAttribute("aria-label"),
      getString("center-rail-label"),
    );
    assert.deepEqual(
      [...rail(window).querySelectorAll("[aria-current]")],
      [entry(window, "citations")],
      "the open part is told",
    );
  });

  it("says that Data comes later, to the pointer, the keys and a screen reader, and opens nothing", async function () {
    const window = await openCenter();
    const data = entry(window, "data");
    const hint = window.document.getElementById(
      data.getAttribute("aria-describedby")!,
    ) as HTMLElement;
    assert.equal(hint.textContent, getString("center-rail-data-later"));
    assert.equal(data.getAttribute("aria-disabled"), "true");
    assert.equal(css(data).color, role(window, "var(--ct-disabled-text)"));
    const shown = () => css(hint).visibility === "visible";
    assert.isFalse(shown());
    for (const state of [":hover", ":focus-visible"])
      under(data, [state], () => {
        assert.isTrue(shown(), state);
        const { left, right, top, bottom } = hint.getBoundingClientRect();
        assert.isAtLeast(top, data.getBoundingClientRect().bottom, state);
        assert.isAtLeast(left, 0);
        assert.isAtMost(right, window.innerWidth);
        assert.isAtMost(bottom, window.innerHeight);
        // It lies over the list, which does not cover it.
        assert.isAbove(right, rail(window).getBoundingClientRect().right);
        hint.style.pointerEvents = "auto";
        assert.strictEqual(
          window.document.elementFromPoint(right - 4, (top + bottom) / 2),
          hint,
          state,
        );
        hint.style.pointerEvents = "";
      });
    assert.isFalse(shown());

    const layout = window.document.getElementById("citation-center-layout")!;
    const windows = [...Services.wm.getEnumerator(null as never)].length;
    // What a press could change. The rest of a window that has just opened
    // still changes by itself: the notice of the scan of the library goes.
    const state = () => ({
      view: window.document.documentElement!.getAttribute(
        "data-citation-center-view",
      ),
      entries: [...rail(window).querySelectorAll("button")].map((button) =>
        ["aria-current", "aria-pressed", "aria-expanded", "aria-disabled"].map(
          (name) => button.getAttribute(name),
        ),
      ),
      selected: [...layout.querySelectorAll('[aria-selected="true"]')].map(
        ({ textContent }) => textContent,
      ),
      content: window.document.getElementById("citation-center-detail")!
        .textContent,
      // Text can stay in a pane that is hidden.
      panes: [
        rail(window),
        ...[
          ".cc-sidebar",
          "#citation-center-paper-list",
          ".cc-detail-pane",
          "#citation-center-detail-toolbar",
          "#citation-center-detail",
        ].map((name) => window.document.querySelector(name)!),
      ].map((pane) => {
        const { width, height } = pane.getBoundingClientRect();
        return width > 0 && height > 0 && css(pane).visibility === "visible";
      }),
      focus: window.document.activeElement?.id,
    });
    const before = state();
    assert.notInclude(before.panes, false, "every pane is in view");
    data.click();
    entry(window, "citations").click();
    await Zotero.Promise.delay(100);
    assert.isEmpty(opened);
    assert.lengthOf([...Services.wm.getEnumerator(null as never)], windows);
    assert.deepEqual(state(), before);
  });

  it("opens the plugin's settings, and from the state of synchronization the part that explains it", async function () {
    const window = await openCenter();
    entry(window, "settings").click();
    entry(window, "sync").click();
    const pane = Zotero.PreferencePanes.pluginPanes.find(
      ({ pluginID }) => pluginID === config.addonID,
    )!;
    assert.deepEqual(
      opened.map(({ pane }) => pane),
      [pane.id, pane.id],
    );
    assert.isUndefined(opened[0].scrollTo);
    const page = await (
      await fetch(`chrome://${config.addonRef}/content/preferences.xhtml`)
    ).text();
    // Zotero says nothing when the selector finds nothing.
    assert.match(opened[1].scrollTo!, /^#/);
    assert.include(page, `id="${opened[1].scrollTo!.slice(1)}"`);
  });

  it("opens the Center over the requesting window at that screen's size", async function () {
    setPref("centerWindowSize", "80");
    const owner = Zotero.getMainWindow();
    const front = await anotherWindow();
    const width = front.screen.availWidth + 1200;
    const height = front.screen.availHeight + 800;
    let features = "";
    const original = owner.openDialog;
    const screen = Object.getOwnPropertyDescriptor(owner, "screen");
    try {
      await until(
        () => Zotero.getMainWindow() === front,
        "second window in front",
      );
      // Simulate a larger monitor to the left. Gecko resolves centerscreen
      // relative to the chrome parent even on a single-display test host.
      Object.defineProperty(owner, "screen", {
        configurable: true,
        value: {
          availWidth: width,
          availHeight: height,
          availLeft: -width,
          availTop: 100,
        },
      });
      owner.openDialog = ((...args: Parameters<typeof original>) => {
        features = String(args[2]);
        return original.apply(owner, args);
      }) as typeof original;
      await openCenter(owner);
      const options = features.split(",");
      assert.include(options, "centerscreen");
      assert.notMatch(features, /(?:^|,)(?:left|top|screenX|screenY)=/i);
      assert.include(options, "outerWidth=" + Math.round(width * 0.8));
      assert.include(options, "outerHeight=" + Math.round(height * 0.8));
    } finally {
      owner.openDialog = original;
      if (screen) Object.defineProperty(owner, "screen", screen);
      else Reflect.deleteProperty(owner, "screen");
      // Zotero 11.0 crashes when a main window closes within the first 150 ms of a
      // window that has just opened (measured 2026-12-30).
      await Zotero.Promise.delay(500);
      front.close();
    }
  });

  it("leaves list and content their least widths, whatever 0.24.0 has stored", async function () {
    const floor = 980 + CITATION_CENTER_RAIL_WIDTH;
    const { getMainWindow } = Zotero;
    // A screen on which the share of a new window is less than its floor.
    const screen = { availWidth: 1100, availHeight: 900 };
    Zotero.getMainWindow = (() => ({ screen })) as never;
    try {
      assert.equal(sharedWindowGeometry().width, floor, "a new window");
    } finally {
      Zotero.getMainWindow = getMainWindow;
    }
    for (const [ratio, pixels] of [
      ["", 0],
      ["0.05", 0],
      ["0.4", 0],
      ["0.95", 0],
      ["", 500],
    ] as const) {
      const what = `ratio ${ratio || "-"}, width ${pixels}`;
      setPref("citationCenterSidebarRatio", ratio);
      setPref("citationCenterSidebarWidth", pixels);
      const window = await openCenter();
      const { document } = window;
      const host = document.getElementById("citation-center-host")!;
      const parts = () =>
        [".cc-rail", ".cc-sidebar", ".cc-detail-pane"].map((selector) =>
          document.querySelector(selector)!.getBoundingClientRect(),
        );
      const wide = (whole: boolean) => {
        const [first, list, content] = parts();
        assert.isAtLeast(first.width, CITATION_CENTER_RAIL_WIDTH, what);
        assert.isAtLeast(list.width, CITATION_CENTER_SIDEBAR_MIN_WIDTH, what);
        assert.isAtLeast(content.width, CITATION_CENTER_DETAIL_MIN_WIDTH, what);
        if (!whole) return;
        assert.isAtMost(host.scrollWidth, host.clientWidth, what);
        assert.isAtMost(content.right, window.innerWidth + 0.5, what);
      };
      wide(window.innerWidth >= floor);
      window.resizeBy(floor - window.innerWidth, 0);
      await until(() => window.innerWidth === floor, "the floor of the window");
      await Zotero.Promise.delay(100);
      wide(true);
      if (ratio) assert.equal(getPref("citationCenterSidebarRatio"), ratio);
      window.resizeBy(600 - window.innerWidth, 0);
      await until(() => window.innerWidth < 700, "a narrow window");
      await Zotero.Promise.delay(100);
      wide(false);
      host.scrollLeft = host.scrollWidth;
      assert.closeTo(parts()[2].right, window.innerWidth, 1, "all is reached");
      disposeCitationCenter();
    }
  });

  it("cuts no word in either language, with larger type or a wider font, and keeps its width while the state changes", async function () {
    const { locale } = globals.addon!.data;
    const names = [`${config.addonRef}-addon.ftl`];
    const words = new Set<string>();
    try {
      for (const language of ["en-US", "zh-CN"]) {
        globals.addon!.data.locale = {
          current: new Localization(names, true, undefined, [language]),
        };
        const window = await openCenter();
        words.add(entry(window, "citations").textContent!);
        const sync = entry(window, "sync");
        for (const scale of ["1.00", "1.50"]) {
          Services.prefs.setStringPref(FONT_SIZE, scale);
          await until(
            () =>
              Math.abs(
                parseFloat(css(entry(window, "data")).fontSize) -
                  12 * Number(scale),
              ) < 0.1,
            `type ${scale}`,
          );
          for (const wider of [false, true]) {
            for (const label of rail(window).querySelectorAll(".cc-words"))
              (label as HTMLElement).style.cssText = wider
                ? "font-family: monospace; letter-spacing: 2px"
                : "";
            const what = `${language}, ${scale}${wider ? ", wide" : ""}`;
            assertNothingCut(window, what);
            const { width } = rail(window).getBoundingClientRect();
            if (Zotero.isWin && scale === "1.00" && !wider)
              assert.equal(width, CITATION_CENTER_RAIL_WIDTH, what);
            const state = sync.getAttribute("data-sync")!;
            for (const other of RAIL_SYNC_STATES) {
              sync.setAttribute("data-sync", other);
              assert.equal(rail(window).getBoundingClientRect().width, width);
              assert.deepEqual(
                [...sync.querySelectorAll(".cc-words > *")]
                  .filter((word) => css(word).visibility === "visible")
                  .map((word) => word.getAttribute("data-word")),
                [other],
                what,
              );
            }
            sync.setAttribute("data-sync", state);
          }
        }
        Services.prefs.clearUserPref(FONT_SIZE);
        disposeCitationCenter();
      }
    } finally {
      globals.addon!.data.locale = locale;
    }
    assert.deepEqual([...words], ["Papers", "文献"]);
  });

  it("paints its states with the named values, the signs in the colour of the text, also in forced colours", async function () {
    const window = await openCenter();
    const sync = entry(window, "sync");
    const look = (element: Element) => {
      const { color, backgroundColor, backgroundImage } = css(element);
      assert.equal(backgroundImage, "none");
      return [color, backgroundColor];
    };
    const is = (
      name: (typeof ENTRIES)[number],
      states: string[],
      text: string,
      ground: string,
    ) =>
      assert.deepEqual(
        under(entry(window, name), states, () => look(entry(window, name))),
        [text, ground].map((value) => role(window, value)),
        `${name} ${states.join(" ")}`,
      );
    const NONE = "transparent";
    const [HOVER, PRESS] = [[":hover"], [":hover", ":active"]];
    is("settings", [], "var(--ct-text-secondary)", NONE);
    is("settings", HOVER, "var(--ct-text-secondary)", "var(--ct-pointer)");
    is("settings", PRESS, "var(--ct-text)", "var(--ct-pressed)");
    for (const states of [[], HOVER, PRESS]) {
      is("citations", states, "var(--ct-teal)", "var(--ct-selection)");
      is("data", states, "var(--ct-disabled-text)", NONE);
    }
    const signs = () =>
      ENTRIES.map((name) => {
        const button = entry(window, name);
        const sign = css(button.querySelector(".cc-rail-sign")!);
        assert.equal(sign.fill, css(button).color, name);
        assert.include(
          sign.getPropertyValue("-moz-context-properties"),
          "fill",
        );
      });
    signs();
    sync.setAttribute("data-sync", "attention");
    is("sync", [], "var(--ct-amber)", NONE);
    signs();
    // Each file is there and is a drawing of 20.
    for (const [name, state] of [
      ["citations", ""],
      ["data", ""],
      ["settings", ""],
      ...RAIL_SYNC_STATES.map((state) => ["sync", state]),
    ] as [(typeof ENTRIES)[number], string][]) {
      const button = entry(window, name);
      if (state) button.setAttribute("data-sync", state);
      const [, address] = css(button.querySelector(".cc-rail-sign")!)
        .getPropertyValue("--cc-rail-sign")
        .match(/url\("?([^")]+)"?\)/)!;
      const image = window.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "img",
      ) as HTMLImageElement;
      image.src = address;
      await image.decode();
      assert.equal(image.naturalWidth, 20, address);
    }
    const context = window.browsingContext as unknown as {
      forcedColorsOverride: "none" | "active";
    };
    context.forcedColorsOverride = "active";
    await until(
      () => window.matchMedia("(forced-colors)")!.matches,
      "forced colours",
    );
    is("citations", [], "HighlightText", "Highlight");
    is("data", [], "GrayText", NONE);
    is("settings", [], "CanvasText", NONE);
    sync.setAttribute("data-sync", "attention");
    is("sync", [], "CanvasText", NONE);
    signs();
  });

  // Faults: a sign, a word or the ring too weak on what it stands on, in one tone; an
  // entry that Tab passes over or meets in another order than the eye.
  it("has legible signs and words and a clear ring in both tones, and Tab goes through it from the top", async function () {
    const window = await openCenter();
    const { document } = window;
    const THEME = "browser.theme.toolbar-theme";
    const REDUCED = "ui.prefersReducedTransparency";
    type Rgba = [number, number, number, number];
    const rgba = (color: string) => {
      const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number);
      const scale = color.startsWith("color(") ? 255 : 1;
      return [r * scale, g * scale, b * scale, a] as Rgba;
    };
    const over = (below: Rgba, [r, g, b, a]: Rgba): Rgba => [
      r * a + below[0] * (1 - a),
      g * a + below[1] * (1 - a),
      b * a + below[2] * (1 - a),
      1,
    ];
    const light = (color: Rgba) => {
      const [r, g, b] = color.slice(0, 3).map((channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: Rgba, b: Rgba) => {
      const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
      return (high + 0.05) / (low + 0.05);
    };
    const own = Services.prefs.prefHasUserValue(THEME)
      ? Services.prefs.getIntPref(THEME)
      : undefined;
    try {
      // The opaque ground; the values over the material are looked at in
      // test/mainWindowLanguage.test.ts.
      Services.prefs.setIntPref(REDUCED, 1);
      for (const dark of [true, false]) {
        Services.prefs.setIntPref(THEME, dark ? 0 : 1);
        await until(
          () =>
            window.matchMedia("(prefers-color-scheme: dark)")!.matches ===
              dark &&
            window.matchMedia("(prefers-reduced-transparency)")!.matches &&
            // The colours can come a moment after the query has changed.
            light(rgba(role(window, "var(--ct-ground)"))) < 0.2 === dark,
          "the tone, also of the ground",
        );
        const ground = rgba(role(window, "var(--ct-ground)"));
        assert.equal(ground[3], 1, "opaque");
        for (const [name, state] of [
          ["citations", ""],
          ["settings", ""],
          ...RAIL_SYNC_STATES.map((state) => ["sync", state]),
        ] as [(typeof ENTRIES)[number], string][]) {
          const button = entry(window, name);
          if (state) button.setAttribute("data-sync", state);
          for (const states of [[], [":hover"], [":hover", ":active"]])
            under(button, states, () => {
              const what = `${dark ? "dark" : "light"} ${name} ${state} ${states}`;
              const on = over(ground, rgba(css(button).backgroundColor));
              const word = rgba(css(button.querySelector(".cc-words")!).color);
              const sign = rgba(
                css(button.querySelector(".cc-rail-sign")!).fill,
              );
              assert.isAtLeast(contrast(over(on, word), on), 4.5, what);
              assert.isAtLeast(contrast(over(on, sign), on), 3, what);
            });
        }
        for (const name of ENTRIES)
          under(entry(window, name), [":focus", ":focus-visible"], () => {
            const { outlineStyle, outlineWidth, outlineColor } = css(
              entry(window, name),
            );
            assert.deepEqual([outlineStyle, outlineWidth], ["solid", "2px"]);
            const ring = rgba(outlineColor);
            assert.isAtLeast(contrast(over(ground, ring), ground), 3, name);
          });
      }
    } finally {
      Services.prefs.clearUserPref(REDUCED);
      if (own === undefined) Services.prefs.clearUserPref(THEME);
      else Services.prefs.setIntPref(THEME, own);
    }
    const order = [
      ...ENTRIES.map((name) => entry(window, name)),
      document.getElementById("citation-center-filter-all")!,
    ];
    const goes = (from: Element | null, direction: number) =>
      Services.focus.moveFocus(
        window as unknown as mozIDOMWindowProxy,
        from as Element,
        direction,
        Services.focus.FLAG_BYKEY!,
      );
    assert.strictEqual(
      goes(null, Services.focus.MOVEFOCUS_FIRST!),
      order[0],
      "the rail comes first",
    );
    for (const [n, one] of order.entries())
      if (n) {
        const { MOVEFOCUS_FORWARD, MOVEFOCUS_BACKWARD } = Services.focus;
        assert.strictEqual(goes(order[n - 1], MOVEFOCUS_FORWARD!), one);
        assert.strictEqual(goes(one, MOVEFOCUS_BACKWARD!), order[n - 1]);
      }
  });

  it("turns the arrows at work, and lets them stand with reduced motion", async function () {
    const window = await openCenter();
    entry(window, "sync").setAttribute("data-sync", "syncing");
    const sign = entry(window, "sync").querySelector(".cc-rail-sign")!;
    const name = (pseudo: string) =>
      window.getComputedStyle(sign, pseudo)!.animationName;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")!;
    const PREF = "ui.prefersReducedMotion";
    const own = Services.prefs.prefHasUserValue(PREF)
      ? Services.prefs.getIntPref(PREF)
      : undefined;
    try {
      for (const still of [false, true]) {
        Services.prefs.setIntPref(PREF, still ? 1 : 0);
        await until(() => reduced.matches === still, `reduced: ${still}`);
        assert.equal(name("::before"), "none", "the cloud stands");
        assert.equal(name("::after"), still ? "none" : "cc-turn");
      }
    } finally {
      if (own === undefined) Services.prefs.clearUserPref(PREF);
      else Services.prefs.setIntPref(PREF, own);
    }
  });
});
