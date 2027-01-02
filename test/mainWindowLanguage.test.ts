import { windowAddress } from "../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../package.json";
import hooks from "../src/hooks";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import {
  chooseCitationDestination,
  disposeCitationDestinations,
} from "../src/modules/citationDestination";
import { CitationCenterHost } from "../src/modules/citationCenterHost";
import {
  identityPlatform,
  setWindowIdentity,
  WINDOW_ICONS,
  windowIconFile,
} from "../src/modules/windowIdentity";
import {
  holdWindowMaterial,
  releaseAllWindowMaterial,
  releaseWindowMaterial,
} from "../src/modules/windowMaterial";
import { createWindowRadioMenu } from "../src/modules/windowDropdown";
import { getString } from "../src/utils/locale";
import { pluginInstance } from "./pluginInstance";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";

/** The rules of doc/design/MAIN_WINDOW_DESIGN.md that a fault would break
 * without a word: what the plugin sets for all of Zotero, the change to the
 * opaque colours, legible text, and menus that are ours alone. */

const MICA = "widget.windows.mica";
const BACKDROP = "widget.windows.mica.toplevel-backdrop";
const POPUPS = "widget.windows.mica.popups";
const REDUCED = "ui.prefersReducedTransparency";
const THEME = "browser.theme.toolbar-theme";
const centerAddress = () => windowAddress("citationCenter");

type Rgba = [number, number, number, number];

const defaults = () => Services.prefs.getDefaultBranch("");
const material = () => ({
  mica: defaults().getBoolPref(MICA),
  backdrop: defaults().getIntPref(BACKDROP),
  popups: defaults().getIntPref(POPUPS),
});

async function until(ready: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert.isBelow(Date.now(), deadline, what);
    await Zotero.Promise.delay(20);
  }
}

/** Any computed colour, `color(srgb …)` of a mix included. */
function rgba(text: string): Rgba {
  const numbers = text.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
  const [r, g, b, a = 1] = numbers;
  const scale = text.startsWith("color(") ? 255 : 1;
  return [r! * scale, g! * scale, b! * scale, a];
}

describe("Language of the main window", function () {
  this.timeout(60_000);
  const globals = globalThis as typeof globalThis & {
    addon?: unknown;
    ztoolkit?: unknown;
  };
  let previous: { addon: unknown; ztoolkit: unknown };
  let original: ReturnType<typeof material>;
  /** What the profile had for the preferences that the tests set. */
  let own: [string, number, unknown][];

  before(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    const plugin = pluginInstance()!;
    globals.addon = plugin;
    globals.ztoolkit = plugin.data.ztoolkit;
    await startEmptyStore();
  });

  after(async function () {
    disposeCitationCenter();
    await cleanupRuntime();
    Object.assign(globals, previous);
  });

  beforeEach(function () {
    disposeCitationCenter();
    const { prefs } = Services;
    own = [MICA, BACKDROP, POPUPS, REDUCED, THEME]
      .filter((name) => prefs.prefHasUserValue(name))
      .map((name) => {
        const type = prefs.getPrefType(name);
        return [
          name,
          type,
          type === prefs.PREF_BOOL
            ? prefs.getBoolPref(name)
            : prefs.getIntPref(name),
        ];
      });
    for (const [name] of own) prefs.clearUserPref(name);
    if (Zotero.isWin) original = material();
  });

  afterEach(async function () {
    disposeCitationCenter();
    releaseAllWindowMaterial();
    for (const name of [MICA, BACKDROP, POPUPS, REDUCED, THEME])
      Services.prefs.clearUserPref(name);
    for (const [name, type, value] of own)
      if (type === Services.prefs.PREF_BOOL)
        Services.prefs.setBoolPref(name, value as boolean);
      else Services.prefs.setIntPref(name, value as number);
    if (Zotero.isWin) assert.deepEqual(material(), original);
  });

  async function openCenter(): Promise<Window> {
    const known = new Set([
      ...Services.wm.getEnumerator("zoterocraft:citation-center"),
    ]);
    await showCitationCenter();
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

  const css = (element: Element, pseudo?: string) =>
    element.ownerDocument!.defaultView!.getComputedStyle(element, pseudo)!;

  /** A menu has no rendered entries before it opens the first time. */
  const prepared = (popup: Element) => {
    (popup as unknown as { ensureInitialized(): void }).ensureInitialized();
    return popup;
  };

  /** An element of the window's own markup, where the real one would stand. */
  const stand = (
    parent: Element,
    tag: string,
    attributes: Record<string, string> = {},
  ) => {
    const element = parent.ownerDocument!.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElement;
    for (const [name, value] of Object.entries(attributes))
      element.setAttribute(name, value);
    parent.append(element);
    return element;
  };
  const paperRow = (window: Window, attributes: Record<string, string>) =>
    stand(
      window.document.getElementById("citation-center-paper-list")!,
      "button",
      { class: "cc-paper-row", ...attributes },
    );
  /** Reads an element while it is in states that only a hand can bring. */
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

  /** What a named value is where it is painted. */
  const role = (window: Window, name: string) => {
    const probe = window.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.color = `var(${name}, #010203)`;
    window.document.getElementById("citation-center-host")!.append(probe);
    const color = css(probe).color;
    probe.remove();
    assert.notEqual(color, "rgb(1, 2, 3)", `${name} is defined`);
    return color;
  };

  const theme = async (window: Window, dark: boolean) => {
    Services.prefs.setIntPref(THEME, dark ? 0 : 1);
    await until(
      () => window.matchMedia("(prefers-color-scheme: dark)")!.matches === dark,
      "the tone",
    );
  };

  describe("window material", function () {
    before(function () {
      if (!Zotero.isWin) this.skip();
    });
    const fake = () => ({ closed: false }) as Window & { closed: boolean };

    it("sets two defaults while a window is open, in any closing order, and writes nothing to the profile", async function () {
      const saved = async () => {
        Services.prefs.savePrefFile(null as never);
        return IOUtils.readUTF8(
          PathUtils.join(PathUtils.profileDir, "prefs.js"),
        );
      };
      for (const order of [
        [0, 1],
        [1, 0],
      ]) {
        const windows = [fake(), fake()];
        for (const window of windows) assert.isTrue(holdWindowMaterial(window));
        const held = { mica: true, backdrop: 1, popups: original.popups };
        assert.deepEqual(material(), held);
        assert.notInclude(await saved(), "widget.windows.mica");
        releaseWindowMaterial(windows[order[0]!]!);
        assert.deepEqual(material(), held, "the other window keeps its ground");
        releaseWindowMaterial(windows[order[1]!]!);
        assert.deepEqual(material(), original);
      }
    });

    for (const leaving of ["first", "last"] as const)
      it(`holds for two real windows, of which the ${leaving} one closes before the other, and for no other window`, async function () {
        const order = leaving === "first" ? [0, 1] : [1, 0];
        const foreign = Services.ww.openWindow(
          null as never,
          "chrome://zotero/content/about.xhtml",
          "_blank",
          "chrome,dialog=no,width=300,height=300",
          null as never,
        ) as unknown as Window;
        const windows: Window[] = [];
        try {
          await until(
            () =>
              foreign.document.documentURI.endsWith("about.xhtml") &&
              foreign.document.readyState === "complete",
            "a window that is not ours",
          );
          const look = () => {
            const root = foreign.document.documentElement!;
            return {
              mica: root.getAttribute("windowsmica"),
              colours: [root, ...root.querySelectorAll("*")].map((element) => {
                const { color, backgroundColor, appearance } = css(element);
                return [color, backgroundColor, appearance].join();
              }),
            };
          };
          const before = look();
          assert.isNull(before.mica);
          assert.isAbove(before.colours.length, 1);
          assert.deepEqual(material(), original);
          const held = { mica: true, backdrop: 1, popups: original.popups };
          for (const _ of order) {
            const host = new CitationCenterHost({
              tag: "div",
              namespace: "html",
              id: "shell",
            });
            host.open("Test");
            const window = host.window!;
            windows.push(window);
            await until(
              () =>
                window.document.documentURI === centerAddress() &&
                Boolean(window.document.getElementById("shell")),
              "a window of ours",
            );
            assert.equal(
              window.document.documentElement!.getAttribute("windowsmica"),
              "true",
            );
            assert.deepEqual(material(), held);
            assert.deepEqual(look(), before);
          }
          const closed = async (n: number) => {
            const window = windows[n]!;
            const gone = new Promise((resolve) =>
              window.addEventListener("unload", resolve, { once: true }),
            );
            window.close();
            await gone;
          };
          await closed(order[0]!);
          assert.deepEqual(material(), held, "one window is still open");
          assert.deepEqual(look(), before);
          await closed(order[1]!);
          assert.deepEqual(material(), original, "both are closed");
          assert.deepEqual(look(), before);
        } finally {
          for (const window of windows) if (!window.closed) window.close();
          foreign.close();
        }
      });

    it("does not wait for a window that went without its unload", function () {
      const [gone, last] = [fake(), fake()];
      holdWindowMaterial(gone);
      holdWindowMaterial(last);
      gone.closed = true;
      releaseWindowMaterial(last);
      assert.deepEqual(material(), original);
    });

    for (const [name, set] of [
      [MICA, () => Services.prefs.setBoolPref(MICA, !original.mica)],
      [BACKDROP, () => Services.prefs.setIntPref(BACKDROP, 3)],
      [POPUPS, () => Services.prefs.setIntPref(POPUPS, 0)],
    ] as const)
      it(`sets nothing where the user has a value for ${name}, and keeps it`, function () {
        set();
        assert.isFalse(holdWindowMaterial(fake()));
        assert.deepEqual(material(), original);
        assert.isTrue(Services.prefs.prefHasUserValue(name));
      });

    it("leaves a default that something else changed meanwhile", function () {
      const window = fake();
      holdWindowMaterial(window);
      defaults().setIntPref(BACKDROP, 2);
      try {
        releaseWindowMaterial(window);
        assert.deepEqual(material(), { ...original, backdrop: 2 });
      } finally {
        defaults().setIntPref(BACKDROP, original.backdrop);
      }
    });

    it("gives the defaults back when the plugin is switched off, before its windows are gone", async function () {
      holdWindowMaterial(fake());
      const plugin = globals.addon;
      // The shutdown of a plugin that did not start: what stands before that
      // is all that runs.
      globals.addon = { data: { alive: false } };
      try {
        const stopped = hooks.onShutdown();
        assert.deepEqual(material(), original, "at once, not after a wait");
        await stopped;
      } finally {
        globals.addon = plugin;
      }
    });
  });

  describe("ground", function () {
    const ground = (window: Window) => {
      const document = window.document;
      return {
        window: rgba(css(document.documentElement!).backgroundColor)[3],
        content: rgba(
          css(document.querySelector(".cc-detail-pane")!).backgroundColor,
        )[3],
      };
    };
    const opaque = { window: 1, content: 1 };

    it("lies on the material, takes the opaque colours when one of the three signals says so, and comes back, while it is open", async function () {
      const window = await openCenter();
      if (!Zotero.isWin) {
        assert.deepEqual(ground(window), opaque);
        return;
      }
      if (!window.matchMedia("(-moz-windows-mica)")!.matches) {
        // Windows before 11 22H2.
        assert.deepEqual(ground(window), opaque);
        this.skip();
      }
      const translucent = (what: string) => {
        const { window: root, content } = ground(window);
        assert.equal(root, 0, what);
        assert.isAbove(content, 0, what);
        assert.isBelow(content, 1, what);
      };
      const forced = window.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      };
      for (const [what, query, missing, on, off] of [
        [
          "the preference is off",
          "(-moz-windows-mica)",
          false,
          () => defaults().setBoolPref(MICA, false),
          () => defaults().setBoolPref(MICA, true),
        ],
        [
          "transparency is switched off",
          "(prefers-reduced-transparency)",
          true,
          () => Services.prefs.setIntPref(REDUCED, 1),
          () => Services.prefs.clearUserPref(REDUCED),
        ],
        [
          "forced colours",
          "(forced-colors)",
          true,
          () => (forced.forcedColorsOverride = "active"),
          () => (forced.forcedColorsOverride = "none"),
        ],
      ] as const) {
        translucent(`before ${what}`);
        const list = window.matchMedia(query)!;
        on();
        try {
          await until(() => list.matches === missing, what);
          assert.deepEqual(ground(window), opaque, what);
          assert.equal(rgba(role(window, "--ct-surface-solid"))[3], 1, what);
        } finally {
          off();
        }
        await until(() => list.matches !== missing, `${what} no more`);
      }
      translucent("at the end");
    });

    it("takes the opaque colours where the user has a value of their own", async function () {
      if (!Zotero.isWin) this.skip();
      // The material is allowed, by the user and not by the plugin.
      Services.prefs.setBoolPref(MICA, true);
      const window = await openCenter();
      assert.isFalse(
        window.document.documentElement!.hasAttribute("windowsmica"),
      );
      assert.deepEqual(ground(window), opaque);
    });

    it("has no box around the Map and one line at each edge of the content", async function () {
      const window = await openCenter();
      const document = window.document;
      const region = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "section",
      );
      region.id = "citation-center-map";
      const surface = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "div",
      );
      surface.className = "map-surface";
      region.append(surface);
      document.querySelector(".cc-detail-pane")!.append(region);
      const { borderTopWidth, borderTopLeftRadius, backgroundColor } =
        css(surface);
      assert.deepEqual(
        [borderTopWidth, borderTopLeftRadius, rgba(backgroundColor)[3]],
        ["0px", "0px", 0],
      );
      assert.equal(css(region).paddingTop, "0px");
      const host = document.getElementById("citation-center-host")!;
      assert.equal(css(host).borderTopWidth, "1px");
      assert.closeTo(
        host.getBoundingClientRect().width,
        document.documentElement!.getBoundingClientRect().width,
        1,
        "the rule below the title bar has the whole width",
      );
    });

    it("changes nothing in Zotero's main window and its menus", async function () {
      const main = Zotero.getMainWindow();
      const look = () => {
        const root = main.document.documentElement!;
        const popup = prepared(main.document.getElementById("menu_viewPopup")!);
        const item = popup.querySelector("menuitem")!;
        const { appearance, fontSize } = css(popup);
        const { padding, borderRadius, color, minHeight } = css(item);
        assert.isNotEmpty(color);
        return {
          mica: root.getAttribute("windowsmica"),
          ground: css(root).backgroundColor,
          appearance,
          fontSize,
          panel: css(popup).getPropertyValue("--panel-background-color"),
          item: [padding, borderRadius, color, minHeight],
          popups: main.matchMedia("(-moz-windows-mica-popups)")!.matches,
        };
      };
      const before = look();
      const window = await openCenter();
      await until(
        () =>
          !Zotero.isWin ||
          window.document.documentElement!.hasAttribute("windowsmica"),
        "our window has the material",
      );
      assert.deepEqual(look(), before);
      disposeCitationCenter();
      if (Zotero.isWin)
        await until(
          () => material().mica === original.mica,
          "the defaults are back after the last window",
        );
      assert.deepEqual(look(), before);
    });
  });

  it("has the sizes and lines of the scale", async function () {
    const window = await openCenter();
    const { document } = window;
    const host = document.getElementById("citation-center-host")!;
    const card = stand(host, "div", { class: "cc-card" });
    const row = paperRow(window, {});
    const probe = (style: string) => stand(card, "span", { style });
    const zotero = parseFloat(
      css(probe("font-size: var(--zotero-font-size, 1rem)")).fontSize,
    );
    const heading =
      "font-size: var(--ct-type-heading); line-height: var(--ct-line-heading)";
    for (const [what, element, size, line] of [
      ["details", stand(card, "p", { class: "cc-card-meta" }), 13, 22],
      [
        "details of the open work",
        stand(card, "p", { class: "cc-detail-sub" }),
        12,
        16,
      ],
      ["Refresh", document.querySelector("[data-center-refresh]")!, 13, 18],
      [
        "a filter",
        document.querySelector(".cc-sidebar-filters button")!,
        13,
        18,
      ],
      ["a selector", document.querySelector("[data-center-filter]")!, 13, 18],
      ["an action of a card", stand(card, "button"), 13, 18],
      [
        "the title of a paper",
        stand(row, "div", { class: "cc-paper-title" }),
        14,
        20,
      ],
      [
        "the number of a paper",
        stand(row, "span", { class: "cc-paper-unread" }),
        12,
        16,
      ],
      [
        "the place of a paper",
        stand(row, "div", { class: "cc-paper-loc" }),
        12,
        16,
      ],
      ["the title of a result", stand(card, "h3"), 14, 20],
      ["the heading of a pane", probe(heading), 16, 22],
      [
        "the open work",
        stand(card, "h2", { class: "cc-detail-title" }),
        18,
        24,
      ],
    ] as const) {
      const { fontSize, lineHeight } = css(element);
      const scale = 13 / zotero;
      assert.closeTo(parseFloat(fontSize) * scale, size, 0.02, `${what}, size`);
      assert.closeTo(
        parseFloat(lineHeight) * scale,
        line,
        0.1,
        `${what}, line`,
      );
    }
    const action = card.querySelector("button")!;
    action.textContent = "Open";
    // A label breaks between words only, however little room there is.
    card.style.flex = "none";
    card.style.width = "0";
    if (zotero === 13)
      assert.closeTo(action.getBoundingClientRect().height, 28, 0.1);
  });

  describe("colours", function () {
    const over = (below: Rgba, top: Rgba, strength = 1): Rgba => {
      const a = top[3] * strength;
      return [0, 1, 2]
        .map((n) => top[n]! * a + below[n]! * (1 - a))
        .concat(1) as Rgba;
    };
    const luminance = (color: Rgba) => {
      const [r, g, b] = color.slice(0, 3).map((channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: Rgba, b: Rgba) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (high! + 0.05) / (low! + 0.05);
    };
    /** Standard Mica over one colour of the wallpaper: its lightness is mixed
     * into the material's, its hue shines through. */
    const mica = (wallpaper: number[], dark: boolean): Rgba => {
      const light = (c: number[]) => 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!;
      const lit = (c: number[], to: number) => {
        const moved = c.map((channel) => channel + to - light(c));
        const l = light(moved);
        const [least, most] = [Math.min(...moved), Math.max(...moved)];
        return moved
          .map((x) => (least < 0 ? l + ((x - l) * l) / (l - least) : x))
          .map((x) => (most > 1 ? l + ((x - l) * (1 - l)) / (most - l) : x));
      };
      const tint = Array(3).fill((dark ? 32 : 243) / 255) as number[];
      const share = dark ? 0.8 : 0.5;
      const base = lit(
        wallpaper.map((c) => c / 255),
        light(tint),
      );
      const top = lit(tint, light(base));
      return [
        ...base.map((c, n) => (c * (1 - share) + top[n]! * share) * 255),
        1,
      ] as Rgba;
    };
    // Every corner of the colours, and the flat ground of an inactive window.
    const wallpapers = [
      [0, 0, 0],
      [255, 255, 255],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
      [0, 255, 255],
      [255, 0, 255],
    ];
    const texts = [
      "--ct-text",
      "--ct-text-secondary",
      "--ct-teal",
      "--ct-green",
      "--ct-blue",
      "--ct-amber",
      "--ct-red",
    ];

    /** The years and the captions, on the ground of the Map and on their halo. */
    const overMap = ["--map-year", "--map-side-up", "--map-side-down"];

    for (const dark of [true, false])
      it(`keeps every text at 4.5:1 and every sign at 3:1 on each ground, tint and state, ${dark ? "dark" : "light"}`, async function () {
        // Opaque first: its colours are read where they hold.
        Services.prefs.setIntPref(REDUCED, 1);
        const window = await openCenter();
        await theme(window, dark);
        await until(
          () => window.matchMedia("(prefers-reduced-transparency)")!.matches,
          "opaque",
        );
        const value = (name: string) => rgba(role(window, name));
        const flat: Rgba = dark ? [32, 32, 32, 1] : [243, 243, 243, 1];
        const material = [...wallpapers.map((w) => mica(w, dark)), flat];
        const overlay = value("--ct-overlay-solid");
        const grounds: Record<string, Rgba[]> = {
          "opaque list": [value("--ct-ground")],
          "opaque content": [value("--ct-content")],
          list: material,
          content: material.map((g) => over(g, value("--ct-content-tint"))),
          overlay: [
            overlay,
            over([0, 0, 0, 1], overlay, 0.97),
            over([255, 255, 255, 1], overlay, 0.97),
          ],
        };
        const weak: string[] = [];
        const ask = (what: string, on: Rgba, color: Rgba, least: number) => {
          const ratio = contrast(over(on, color), on);
          if (ratio < least) weak.push(`${what}: ${ratio.toFixed(2)}`);
        };
        for (const [where, all] of Object.entries(grounds))
          for (const [n, plain] of all.entries()) {
            const place = `${where} ${n}`;
            for (const [state, tint] of [
              ["", undefined],
              [" selected", "--ct-selection"],
              [" pointed", "--ct-pointer"],
            ] as const) {
              const on = tint ? over(plain, value(tint)) : plain;
              if (state === " selected")
                ask(
                  `pressed and selected, ${place}`,
                  over(plain, value("--ct-selection-pressed")),
                  value("--ct-on-selection"),
                  4.5,
                );
              for (const name of texts)
                ask(`${name}, ${place}${state}`, on, value(name), 4.5);
              // The stripe and the focus ring.
              ask(`stripe, ${place}${state}`, on, value("--ct-stripe"), 3);
              ask(`focus, ${place}${state}`, on, value("--ct-focus"), 3);
            }
            const between = over(plain, value("--ct-switch"));
            for (const [state, on, name] of [
              ["", between, "--ct-text-secondary"],
              [
                "pointed",
                over(between, value("--ct-pointer")),
                "--ct-text-secondary",
              ],
              ["pressed", over(between, value("--ct-pressed")), "--ct-text"],
              [
                "chosen",
                over(between, value("--ct-switch-chosen")),
                "--ct-on-switch-chosen",
              ],
            ] as const)
              ask(`part ${state}, ${place}`, on, value(name), 4.5);
            ask(
              `pressed, ${place}`,
              over(plain, value("--ct-pressed")),
              value("--ct-text"),
              4.5,
            );
            if (where.includes("content"))
              for (const name of overMap)
                ask(`${name}, ${place}`, plain, value(name), 4.5);
          }
        assert.equal(value("--ct-green-ground")[3], 1);
        ask(
          "number of a paper",
          value("--ct-green-ground"),
          value("--ct-green"),
          4.5,
        );
        for (const halo of ["--ct-halo", "--ct-halo-tint"])
          for (const name of overMap)
            ask(`${name}, ${halo}`, value(halo), value(name), 4.5);
        for (const state of ["", "-pointer", "-pressed"]) {
          for (const [fill, text] of [
            ["main", "on-main"],
            ["attention", "on-attention"],
            ["control", "text"],
          ])
            ask(
              `${fill}${state}`,
              over(grounds["opaque list"]![0]!, value(`--ct-${fill}${state}`)),
              value(`--ct-${text}`),
              4.5,
            );
        }
        assert.deepEqual(weak, []);
      });

    // A native popup has a different material. White and black behind its
    // tint bound what the system may paint underneath it.
    for (const dark of [true, false])
      it(`keeps menu labels and their numbers legible over the native popup, ${dark ? "dark" : "light"}`, async function () {
        if (!Zotero.isWin) this.skip();
        const window = await openCenter();
        await theme(window, dark);
        const { document } = window;
        const popup = document.createXULElement(
          "menupopup",
        ) as XULMenuPopupElement;
        const entry = document.createXULElement("menuitem");
        entry.setAttribute("label", "Journal articles");
        entry.setAttribute("acceltext", "27");
        popup.append(entry);
        document.querySelector("popupset")!.append(popup);
        prepared(popup);
        const anchor = document.querySelector("[data-center-refresh]");
        try {
          const shown = new Promise<void>((resolve) =>
            popup.addEventListener("popupshown", () => resolve(), {
              once: true,
            }),
          );
          popup.openPopup(anchor, "after_start", 0, 0, false, false);
          await shown;
          const number = entry.querySelector(".menu-accel")!;
          assert.exists(number, "the number at the end");
          const probe = stand(popup, "span", {
            style: "background: var(--panel-background-color)",
          });
          for (const opaque of [false, true]) {
            if (opaque) {
              Services.prefs.setIntPref(REDUCED, 1);
              await until(
                () =>
                  window.matchMedia("(prefers-reduced-transparency)")!.matches,
                "opaque menu",
              );
            }
            const tint = rgba(css(probe).backgroundColor);
            if (opaque) assert.equal(tint[3], 1);
            for (const [active, pressed] of [
              [false, false],
              [true, false],
              [true, true],
            ]) {
              if (active) entry.setAttribute("_moz-menuactive", "true");
              else entry.removeAttribute("_moz-menuactive");
              under(entry, pressed ? [":hover", ":active"] : [], () => {
                const secondary = stand(popup, "span", {
                  style: "color: var(--ct-text-secondary)",
                });
                try {
                  assert.equal(
                    css(number).color,
                    css(secondary).color,
                    "quiet number",
                  );
                  for (
                    let parent: Element | null = number;
                    parent !== popup;
                    parent = parent!.parentElement
                  )
                    assert.equal(
                      css(parent!).opacity,
                      "1",
                      "full-strength number",
                    );
                  for (const base of [
                    [0, 0, 0, 1],
                    [255, 255, 255, 1],
                  ] as Rgba[]) {
                    const on = over(
                      over(base, tint),
                      rgba(css(entry).backgroundColor),
                    );
                    for (const element of [entry, number]) {
                      const ink = rgba(css(element).color);
                      const threshold = tint[3] === 1 ? 4.5 : 4.6;
                      assert.isAtLeast(
                        contrast(over(on, ink), on),
                        threshold,
                        `${element.localName}, active=${active}, pressed=${pressed}, opaque=${opaque}`,
                      );
                    }
                  }
                } finally {
                  secondary.remove();
                }
              });
            }
          }
        } finally {
          popup.hidePopup();
          popup.remove();
        }
      });

    it("paints the states of the controls with them", async function () {
      const window = await openCenter();
      const document = window.document;
      const refresh = document.querySelector<HTMLButtonElement>(
        "[data-center-refresh]",
      )!;
      const chosen = document.querySelector(
        '.cc-sidebar-filters [aria-pressed="true"]',
      )!;
      const plain = document.querySelector(
        '.cc-sidebar-filters [aria-pressed="false"]',
      )!;
      const checkAll = document.querySelector<HTMLButtonElement>(
        "#citation-center-refresh-all",
      )!;
      refresh.disabled = checkAll.disabled = false;
      // Zotero paints its buttons on Windows with an image above the colour.
      const fill = (element: Element) => {
        assert.equal(css(element).backgroundImage, "none");
        return css(element).backgroundColor;
      };
      const is = (element: Element, name: string, states: string[] = []) =>
        assert.deepEqual(
          under(element, states, () => rgba(fill(element))),
          rgba(role(window, name)),
          `${name} ${states.join(" ")}`,
        );
      assert.deepEqual(
        [...document.querySelectorAll("#citation-center-host button")].filter(
          (button) => fill(button) === role(window, "--ct-main"),
        ),
        [refresh],
        "one filled button in the window",
      );
      is(refresh, "--ct-main");
      is(refresh, "--ct-main-pointer", [":hover"]);
      is(refresh, "--ct-main-pressed", [":hover", ":active"]);
      refresh.setAttribute("data-attention", "true");
      is(refresh, "--ct-attention");
      is(refresh, "--ct-attention-pointer", [":hover"]);
      is(checkAll, "--ct-control");
      is(checkAll, "--ct-control-pointer", [":hover"]);
      is(checkAll, "--ct-control-pressed", [":hover", ":active"]);
      assert.equal(rgba(fill(plain))[3], 0, "on the ground of the switch");
      is(plain, "--ct-pointer", [":hover"]);
      is(plain, "--ct-pressed", [":hover", ":active"]);
      for (const states of [[], [":hover"], [":hover", ":active"]])
        is(chosen, "--ct-switch-chosen", states);
      const [open, other] = ["true", "false"].map((current) =>
        paperRow(window, { "aria-current": current }),
      );
      is(open!, "--ct-selection");
      is(open!, "--ct-selection", [":hover"]);
      is(open!, "--ct-selection-pressed", [":hover", ":active"]);
      is(other!, "--ct-pointer", [":hover"]);
      is(other!, "--ct-pressed", [":hover", ":active"]);
      assert.notDeepEqual(
        rgba(role(window, "--ct-selection-pressed")),
        rgba(role(window, "--ct-selection")),
      );
      const clip = document
        .querySelector(".cc-sidebar-header")!
        .getBoundingClientRect();
      for (const element of [refresh, checkAll, plain, chosen])
        under(element, [":focus-visible"], () => {
          const { outlineStyle, outlineWidth, outlineOffset, outlineColor } =
            css(element);
          assert.equal(css(element).boxShadow, "none", "Zotero's own ring");
          assert.deepEqual(
            [outlineStyle, outlineWidth, outlineOffset, outlineColor],
            ["solid", "2px", "2px", role(window, "--ct-focus")],
          );
          if (element === refresh) return;
          const box = element.getBoundingClientRect();
          assert.isAtLeast(box.top - 4, clip.top - 0.5, "the ring is not cut");
          assert.isAtMost(box.bottom + 4, clip.bottom + 0.5);
        });
      const first = document
        .querySelector(".cc-sidebar-filters button")!
        .getBoundingClientRect();
      assert.isAtLeast(first.left - 4, clip.left - 0.5);
    });

    it("uses the system's colours by name in forced colours", async function () {
      const window = await openCenter();
      const context = window.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      };
      context.forcedColorsOverride = "active";
      await until(
        () => window.matchMedia("(forced-colors)")!.matches,
        "forced colours",
      );
      const probe = window.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "span",
      ) as HTMLElement;
      window.document.getElementById("citation-center-host")!.append(probe);
      const system = (name: string) => {
        probe.style.color = name;
        return css(probe).color;
      };
      for (const [name, color] of [
        ["--ct-text", "CanvasText"],
        ["--ct-text-secondary", "CanvasText"],
        ["--ct-ground", "Canvas"],
        ["--ct-content", "Canvas"],
        ["--ct-surface-solid", "Canvas"],
        ["--map-edge-up", "LinkText"],
        ["--ct-selection", "Highlight"],
        ["--ct-on-selection", "HighlightText"],
        ["--ct-green", "CanvasText"],
        ["--ct-focus", "CanvasText"],
        ["--map-canvas", "Canvas"],
        ["--map-year", "CanvasText"],
        ["--map-side-up", "CanvasText"],
        ["--map-side-down", "CanvasText"],
      ])
        assert.equal(role(window, name!), system(color!), name);
      const chosen = window.document.querySelector(
        '.cc-sidebar-filters [aria-pressed="true"]',
      )!;
      assert.equal(css(chosen).backgroundColor, system("Highlight"));
      assert.equal(css(chosen).color, system("HighlightText"));
      const row = paperRow(window, { "aria-current": "true" });
      assert.equal(css(row).backgroundColor, system("Highlight"));
      assert.equal(css(row).color, system("HighlightText"));
      // White beside a white ground would read as a gap. Real forced
      // colours leave the shadow of a chrome window as it is styled.
      row.style.setProperty("forced-color-adjust", "none");
      assert.match(css(row).boxShadow, /^rgba\(0, 0, 0, 0\) /);
      assert.equal(
        under(row, [":active"], () => css(row).backgroundColor),
        system("Highlight"),
      );
    });
  });

  describe("menus", function () {
    /** The same menu in any document, as our windows build theirs. */
    const menu = (document: Document) => {
      const popup = document.createXULElement("menupopup");
      for (const attributes of [
        { label: "Orbits", type: "radio", name: "g", checked: "true" },
        { label: "Clusters", type: "radio", name: "g" },
        { label: "Years", type: "radio", name: "g", disabled: "true" },
      ]) {
        const item = document.createXULElement("menuitem");
        for (const [name, value] of Object.entries(attributes))
          item.setAttribute(name, value);
        popup.append(item);
      }
      document.querySelector("popupset")!.append(popup);
      return prepared(popup);
    };
    const opened = async (popup: Element, open: () => void) => {
      const shown = new Promise((resolve) =>
        popup.addEventListener("popupshown", resolve, { once: true }),
      );
      open();
      await shown;
    };
    /** What lies before the text of each entry shown. */
    const room = (popup: Element) =>
      [...popup.querySelectorAll(":scope > menuitem:not([hidden])")].map(
        (item) =>
          item.querySelector(".menu-text")!.getBoundingClientRect().left -
          item.getBoundingClientRect().left,
      );
    const look = (popup: Element) => {
      const [chosen, pointed, disabled] = [...popup.children].map((item) => {
        if (item === popup.children[1])
          item.setAttribute("_moz-menuactive", "true");
        const { color, fontWeight, backgroundColor, minHeight, padding } =
          css(item);
        const mark = css(item, "::before");
        return {
          color,
          fontWeight,
          backgroundColor,
          minHeight,
          padding,
          mark: mark.content,
        };
      });
      return {
        appearance: css(popup).appearance,
        panel: css(popup).getPropertyValue("--panel-background-color"),
        corner: css(popup).getPropertyValue("--panel-border-radius"),
        chosen: chosen!,
        pointed: pointed!,
        disabled: disabled!,
      };
    };

    it("have our colours in our window alone, and the system's look in forced colours", async function () {
      const window = await openCenter();
      const main = Zotero.getMainWindow();
      const [own, foreign] = [menu(window.document), menu(main.document)];
      const forced = window.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      };
      const mainForced = main.browsingContext as unknown as typeof forced;
      try {
        if (!Zotero.isWin) {
          assert.deepEqual(look(own), look(foreign));
          return;
        }
        // Frosted by the system, as Zotero's own; opaque where it is not to be.
        const frosted = () =>
          window.matchMedia(
            "(-moz-windows-mica-popups) and (not (prefers-reduced-transparency))",
          )!.matches;
        assert.equal(
          frosted(),
          main.matchMedia("(-moz-windows-mica-popups)")!.matches,
        );
        const glass = look(own);
        if (frosted()) {
          assert.equal(glass.appearance, "auto");
          assert.include(glass.panel, "transparent");
          assert.equal(glass.chosen.color, role(window, "--ct-text"));
        }
        const before = look(foreign);
        Services.prefs.setIntPref(REDUCED, 1);
        await until(
          () =>
            window.matchMedia("(prefers-reduced-transparency)")!.matches &&
            !frosted(),
          "opaque",
        );
        const ours = look(own);
        Services.prefs.clearUserPref(REDUCED);
        await until(() => look(own).appearance === glass.appearance, "back");
        assert.deepEqual(look(foreign), before, "no menu of Zotero changes");
        // The rules stand in a file that no other document loads.
        const sheets = (one: Window) =>
          [...one.document.styleSheets].filter(({ href }) =>
            href?.endsWith("/windowMenus.css"),
          ).length;
        assert.equal(sheets(window), 1);
        for (const other of Services.wm.getEnumerator(""))
          if (other !== window) assert.equal(sheets(other as Window), 0);
        assert.equal(ours.appearance, "none");
        assert.equal(ours.chosen.color, role(window, "--ct-text"));
        assert.equal(ours.chosen.fontWeight, "400");
        assert.equal(ours.pointed.color, role(window, "--ct-text"));
        assert.deepEqual(
          rgba(ours.pointed.backgroundColor),
          rgba(role(window, "--ct-pointer")),
        );
        assert.equal(ours.disabled.color, role(window, "--ct-disabled-text"));
        for (const entry of [ours.chosen, ours.pointed, ours.disabled]) {
          assert.equal(entry.minHeight, "28px");
          assert.notEqual(entry.mark, "none");
        }
        await opened(own, () =>
          (own as XULMenuPopupElement).openPopup(
            window.document.querySelector("[data-center-refresh]"),
            "after_start",
            0,
            0,
            false,
            false,
          ),
        );
        assert.deepEqual(room(own), [32, 32, 32], "one column of 16");
        (own as XULMenuPopupElement).hidePopup();
        const theirs = look(foreign);
        assert.notEqual(theirs.panel, ours.panel);
        assert.notEqual(theirs.panel, glass.panel);
        assert.notEqual(theirs.chosen.color, ours.chosen.color);
        assert.equal(theirs.chosen.mark, "none");

        forced.forcedColorsOverride = "active";
        mainForced.forcedColorsOverride = "active";
        await until(
          () =>
            window.matchMedia("(forced-colors)")!.matches &&
            main.matchMedia("(forced-colors)")!.matches,
          "forced colours",
        );
        assert.deepEqual(look(own), look(foreign));
      } finally {
        mainForced.forcedColorsOverride = "none";
        own.remove();
        foreign.remove();
      }
    });

    it("have bold headings over plain choices, and none for a single group", async function () {
      const window = await openCenter();
      const group = (name: string) => ({
        name,
        heading: `Heading ${name}`,
        choices: [
          { value: "one", label: "One" },
          { value: "two", label: "Two" },
        ],
      });
      const build = (...names: string[]) => {
        const control = createWindowRadioMenu(window.document, {
          data: "data-test-menu",
          label: "Test",
          image: "",
          groups: names.map(group),
          entryName: (heading, entry) => `${heading}: ${entry}`,
          onCommand: () => undefined,
        });
        window.document
          .querySelector("[data-center-refresh]")!
          .parentElement!.append(control);
        control.setChosen(names[0]!, "one");
        return control;
      };
      const [several, single] = [build("a", "b"), build("c")];
      try {
        assert.lengthOf(several.querySelectorAll("menucaption"), 2);
        assert.lengthOf(single.querySelectorAll("menucaption"), 0);
        assert.deepEqual(
          [...single.querySelectorAll("menuitem")].map((item) =>
            item.getAttribute("aria-label"),
          ),
          ["Heading c: One", "Heading c: Two"],
        );
        if (!Zotero.isWin) return;
        const popup = several.querySelector("menupopup") as XULMenuPopupElement;
        await opened(popup, () =>
          popup.openPopup(several, "after_start", 0, 0, false, false),
        );
        const start = (item: Element) =>
          item.querySelector(".menu-text")!.getBoundingClientRect().left -
          popup.querySelector("menuitem")!.getBoundingClientRect().left;
        const caption = popup.querySelector("menucaption")!;
        const [chosen, other] = [...popup.querySelectorAll("menuitem")];
        const seen = {
          heading: start(caption),
          choices: [start(chosen!), start(other!)],
          sizes: [caption, chosen!, other!].map((item) => css(item).fontSize),
          colors: [caption, chosen!, other!].map((item) => css(item).color),
          weights: [caption, chosen!, other!].map(
            (item) => css(item).fontWeight,
          ),
          mark: css(chosen!, "::before").backgroundImage,
        };
        popup.hidePopup();
        assert.equal(seen.heading, 32, "in line with the choices");
        assert.deepEqual(seen.choices, [32, 32]);
        assert.equal(new Set(seen.sizes).size, 1);
        assert.equal(new Set(seen.colors).size, 1);
        assert.deepEqual(seen.weights, ["600", "400", "400"]);
        assert.include(seen.mark, "menu-radio");
      } finally {
        several.remove();
        single.remove();
      }
    });

    it("mark the present choice of a selector", async function () {
      if (!Zotero.isWin) this.skip();
      const window = await openCenter();
      const selector = window.document.querySelector<XULMenuListElement>(
        "[data-center-filter]",
      )!;
      const chosen = selector.querySelector('menuitem[selected="true"]')!;
      const other = selector.querySelector('menuitem:not([selected="true"])')!;
      assert.equal(css(chosen, "::before").fill, role(window, "--ct-teal"));
      assert.include(css(chosen, "::before").backgroundImage, "menu-radio");
      assert.notInclude(css(other, "::before").backgroundImage, "menu-radio");
      assert.equal(css(other, "::before").width, "16px");
      const popup = selector.querySelector("menupopup")!;
      await opened(popup, () => ((selector as any).open = true));
      const entries = room(popup);
      (popup as XULMenuPopupElement).hidePopup();
      assert.isAbove(entries.length, 1);
      assert.deepEqual(
        [...new Set(entries)],
        [32],
        "Zotero's own mark and indent of a selector do not stand beside ours",
      );
    });

    it("windowMenus.css ticks checked choices and keeps a dot for a radio choice", async function () {
      if (!Zotero.isWin) this.skip();
      const window = await openCenter();
      const { document } = window;
      assert.isTrue(
        [...document.styleSheets].some(({ href }) =>
          href?.endsWith("/windowMenus.css"),
        ),
      );
      const popup = document.createXULElement("menupopup");
      document.querySelector("popupset")!.append(popup);
      try {
        function choice(type: string, checked: boolean) {
          const item = document.createXULElement("menuitem");
          item.setAttribute("label", type);
          item.setAttribute("type", type);
          if (checked) item.setAttribute("checked", "true");
          popup.append(item);
          return item;
        }
        const ticked = [choice("checkbox", true), choice("checkbox", true)];
        const other = choice("checkbox", false);
        const radio = choice("radio", true);
        prepared(popup);
        const mark = (item: Element) => {
          const { backgroundImage, maskImage } = css(item, "::before");
          return `${backgroundImage} ${maskImage}`;
        };
        assert.include(mark(radio), "menu-radio");
        for (const checked of ticked)
          assert.match(
            mark(checked),
            /(?:check|tick)[^")]*\.svg/,
            "checked entries use a tick",
          );
        assert.notInclude(
          mark(other),
          ".svg",
          "unchecked entries have no mark",
        );
      } finally {
        popup.remove();
      }
    });

    it("have them in the chooser of a destination too", async function () {
      if (!Zotero.isWin) this.skip();
      let seen: string | undefined;
      const result = chooseCitationDestination(Zotero.Libraries.userLibraryID);
      try {
        await until(() => {
          const popup = (
            Services.wm.getMostRecentWindow(
              "zoterocraft:destination",
            ) as Window | null
          )?.document.querySelector("menulist > menupopup");
          if (popup) seen = css(popup).getPropertyValue("--menuitem-padding");
          return seen?.trim() === "0 16px 0 8px";
        }, "the menus of the chooser");
      } finally {
        disposeCitationDestinations();
        await result;
      }
      assert.notEqual(
        css(
          Zotero.getMainWindow().document.querySelector("menupopup")!,
        ).getPropertyValue("--menuitem-padding"),
        seen,
        "they are ours",
      );
    });
  });

  describe("title bar", function () {
    it("is the window's own on Windows, 35 high in every state, and the system's elsewhere", async function () {
      const window = await openCenter();
      const { document } = window;
      const bar = document.getElementById("citation-center-title-bar")!;
      const host = document.getElementById("citation-center-host")!;
      if (!Zotero.isWin) {
        assert.isFalse(
          document.documentElement!.hasAttribute("customtitlebar"),
        );
        assert.equal(css(bar).display, "none");
        assert.equal(host.getBoundingClientRect().top, 0);
        return;
      }
      const middle = () =>
        bar.querySelector<HTMLElement>('[data-window-act="size"]')!;
      const looks = (state: string) => {
        const { top, height, width } = bar.getBoundingClientRect();
        assert.deepEqual([top, height], [0, 35], state);
        assert.closeTo(width, window.innerWidth, 1, state);
        assert.equal(host.getBoundingClientRect().top, 35, state);
        assert.closeTo(
          host.getBoundingClientRect().bottom,
          window.innerHeight,
          1,
          state,
        );
        return [middle().textContent, middle().title];
      };
      // A window without a screen changes its state without this event.
      const changed = () =>
        window.dispatchEvent(new window.Event("sizemodechange"));
      const wide = ["\ue922", getString("citation-center-window-maximize")];
      const back = ["\ue923", getString("citation-center-window-restore")];
      assert.deepEqual(looks("as opened"), wide);
      middle().click();
      await until(
        () => window.windowState === window.STATE_MAXIMIZED,
        "a press maximizes",
      );
      changed();
      await until(() => middle().textContent === back[0], "the sign follows");
      assert.deepEqual(looks("maximized"), back);
      middle().click();
      await until(
        () => window.windowState === window.STATE_NORMAL,
        "a press restores",
      );
      changed();
      await until(() => middle().textContent === wide[0], "the sign is back");
      assert.deepEqual(looks("restored"), wide);
    });

    it("shows the icon and the name, moves the window, and its buttons take neither focus nor the Tab key", async function () {
      if (!Zotero.isWin) this.skip();
      const window = await openCenter();
      const { document } = window;
      const bar = document.getElementById("citation-center-title-bar")!;
      assert.equal(
        bar.querySelector(".cc-title-name")!.textContent,
        getString("citation-center-title"),
      );
      const icon = bar.querySelector("img")!;
      await icon.decode();
      assert.deepEqual([icon.width, icon.height], [16, 16]);
      // Gecko tells no script what these two come to, so the sheet is read.
      const sheet = await (
        await window.fetch(
          `chrome://${config.addonRef}/content/citationCenter.css`,
        )
      ).text();
      const blocks = [
        ...sheet
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/([^{}]+)\{([^{}]*)\}/g),
      ].filter(([, selector]) => /title-bar|cc-title/.test(selector));
      const ruled = (element: Element, property: string) =>
        blocks
          .filter(([, selector]) => element.matches(selector.trim()))
          .map(([, , body]) => new RegExp(`${property}: ([^;]+);`).exec(body))
          .filter(Boolean)
          .at(-1)?.[1];
      assert.equal(ruled(bar, "-moz-window-dragging"), "drag");
      const buttons = [...bar.querySelectorAll<HTMLElement>("button")];
      assert.deepEqual(
        buttons.map(({ dataset }) => dataset.windowAct),
        ["minimize", "size", "close"],
      );
      for (const button of buttons) {
        assert.equal(ruled(button, "-moz-window-dragging"), "no-drag");
        assert.deepEqual(
          [button.offsetWidth, button.offsetHeight, button.tabIndex],
          [46, 35, -1],
        );
        assert.isNotEmpty(button.title);
        assert.equal(button.getAttribute("aria-label"), button.title);
        assert.isFalse(
          button.dispatchEvent(
            new window.MouseEvent("mousedown", {
              bubbles: true,
              cancelable: true,
            }),
          ),
          "a press leaves the focus where it is",
        );
      }
      // Windows finds the button for its choice of layouts by this appearance.
      assert.equal(
        ruled(buttons[1], "-moz-default-appearance"),
        "-moz-window-button-maximize",
      );
      const pointed = blocks.filter(([, selector]) =>
        /\.cc-title-button:is\(:hover, :active\)$/.test(selector.trim()),
      );
      assert.lengthOf(pointed, 1, "a colour of its own in high contrast");
      assert.include(pointed[0][2], "background: var(--ct-window-close)");
      let minimized = 0;
      window.minimize = () => void minimized++;
      buttons[0].click();
      assert.equal(minimized, 1);
      buttons[2].click();
      await until(() => window.closed, "the last one closes the window");
    });

    it("takes the image of the size Windows asks for, else the next larger, each drawn at its size", async function () {
      assert.deepEqual([16, 20, 32, 40, 48, 64, 128].map(windowIconFile), [
        "favicon@0.5x.png",
        "favicon.png",
        "favicon.png",
        "zotero-craft@0.5x.png",
        "zotero-craft@0.5x.png",
        "zotero-craft.png",
        "zotero-craft.png",
      ]);
      const window = await openCenter();
      assert.equal(window.document.title, "Zotero Craft");
      assert.equal(window.document.title, getString("citation-center-title"));
      for (const [size, file] of WINDOW_ICONS) {
        const image = window.document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "img",
        ) as HTMLImageElement;
        image.src = `chrome://${config.addonRef}/content/icons/${file}`;
        await image.decode();
        assert.deepEqual(
          [image.naturalWidth, image.naturalHeight],
          [size, size],
        );
      }
    });

    it("gives every window that opens its icon and a taskbar button of its own, never a closed one", async function () {
      const calls: unknown[][] = [];
      // The real services need the native window that a run without a screen
      // lacks; only what they are given is seen here.
      const services = {
        smallIconSize: 16,
        largeIconSize: 32,
        setIcon: (...given: unknown[]) =>
          calls.push([
            given[0],
            ...given
              .slice(1)
              .map((image) => (image as { width: number }).width),
          ]),
        setTaskbarGroup: (...given: unknown[]) => calls.push(given),
      };
      const { services: usual } = identityPlatform;
      identityPlatform.services = () => services;
      let window: Window;
      try {
        window = await openCenter();
        await until(() => calls.length >= 2, "the window has its identity");
      } finally {
        identityPlatform.services = usual;
      }
      assert.equal(window.document.title, getString("citation-center-title"));
      assert.deepEqual(calls, [
        [window, `${config.addonRef}.window`],
        [window, 16, 32],
      ]);
      calls.length = 0;
      const closing = {
        closed: true,
        fetch: window.fetch.bind(window),
      } as unknown as Window;
      await setWindowIdentity(closing, services);
      assert.deepEqual(calls, []);
    });
  });
});
