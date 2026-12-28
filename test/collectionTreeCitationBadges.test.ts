import { assert } from "chai";
import { COLLECTION_TREE_BADGE_STYLE } from "../src/modules/collectionTreeCitationBadges";
import { getString } from "../src/utils/locale";
import { pluginInstance } from "./pluginInstance";

describe("collection reminder presentation", function () {
  it("names one paper and one citation in the singular", function () {
    const globals = globalThis as { addon?: unknown };
    const { addon } = globals;
    globals.addon = pluginInstance();
    const names = (papers: number, unread: number) =>
      (
        [
          "collection-tree-citation-badge",
          "collection-tree-citation-current",
          "collection-tree-monitored-unread",
          "collection-tree-monitored-current",
          "collection-tree-covered-unread",
          "collection-tree-covered-current",
        ] as const
      ).map((id) => getString(id, { args: { papers, unread } }));
    try {
      assert.deepEqual(names(1, 1), [
        "1 unread citation across 1 monitored paper",
        "1 monitored paper, no unread citations",
        "This collection is monitored recursively · 1 paper · 1 unread citation",
        "This collection is monitored recursively · 1 paper · no unread citations",
        "Monitored with a collection above it · 1 paper · 1 unread citation",
        "Monitored with a collection above it · 1 paper · no unread citations",
      ]);
      assert.deepEqual(names(2, 3), [
        "3 unread citations across 2 monitored papers",
        "2 monitored papers, no unread citations",
        "This collection is monitored recursively · 2 papers · 3 unread citations",
        "This collection is monitored recursively · 2 papers · no unread citations",
        "Monitored with a collection above it · 2 papers · 3 unread citations",
        "Monitored with a collection above it · 2 papers · no unread citations",
      ]);
    } finally {
      globals.addon = addon;
    }
  });

  it("draws what is monitored as the base and what happens there as the sign, in the colors of the Status column", function () {
    const window = Zotero.getMainWindow();
    const doc = window.document;
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.textContent = COLLECTION_TREE_BADGE_STYLE;
    const own = doc.querySelector(
      "#zotero-collections-tree .row:has(.cell.primary > .icon-library)",
    ) as HTMLElement;
    const row = own.cloneNode(true) as HTMLElement;
    row.removeAttribute("id");
    row.classList.remove("selected");
    const icon = row.querySelector(".cell.primary > .cell-icon") as HTMLElement;
    doc.documentElement!.append(style);
    own.parentElement!.append(row);
    const shown = () => window.getComputedStyle(icon)!;
    const sign = () => window.getComputedStyle(icon, "::after")!;
    const plugin = "chrome://citationtracker/content/icons/";
    const set = (name: string, value?: string) =>
      value === undefined
        ? icon.removeAttribute(`data-citation-tracker-${name}`)
        : icon.setAttribute(`data-citation-tracker-${name}`, value);
    const dark = window.matchMedia("(prefers-color-scheme: dark)")!.matches;
    const still = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    )!.matches;
    const color = (light: string, onDark: string) => {
      const value = dark ? onDark : light;
      return `rgb(${[1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)).join(", ")})`;
    };
    const colors = {
      current: color("#4072e5", "#4072e5"),
      group: color("#59adc4", "#59adc4"),
      unread: color("#208755", "#2ea66a"),
      failed: color("#b16a17", "#d28a34"),
      checking: color("#3874d3", "#4c8bf5"),
      unavailable: color("#6e6e6e", "#a0a0a0"),
    };
    const signs = {
      unread: "unread-bell",
      failed: "check-failed",
      unavailable: "state-unreadable",
    };
    try {
      for (const [kind, scope] of [
        ["collection", undefined],
        ["collection", "whole"],
        ["library", undefined],
        ["library-group", undefined],
      ] as const) {
        icon.className = `icon icon-css icon-${kind} cell-icon`;
        for (const name of ["collection-badge", "state", "scope", "checking"])
          set(name);
        const native = shown().backgroundImage;
        assert.include(native, `/${kind}.svg`);
        assert.equal(sign().content, "none");
        const base =
          kind === "collection" ? (scope ? "folder" : "document") : "library";
        const url = (name: string) => `url("${plugin}${name}.svg")`;
        set("collection-badge", "true");
        set("scope", scope);
        const look = `${kind} ${scope}`;

        set("state", "current");
        assert.equal(
          shown().backgroundImage,
          base === "document"
            ? 'url("chrome://zotero/skin/16/universal/preview-show.svg")'
            : url(`${base}-eye`),
          look,
        );
        assert.equal(sign().content, "none");
        assert.equal(
          shown().fill,
          kind === "library-group" ? colors.group : colors.current,
          "the color of Zotero",
        );

        for (const state of ["unread", "failed", "unavailable"] as const) {
          set("state", state);
          assert.equal(shown().width, "16px");
          if (state === "unavailable" && !scope) {
            // Whether it is monitored is not known.
            assert.equal(shown().backgroundImage, native, look);
            assert.equal(shown().opacity, "0.4");
            assert.equal(sign().content, "none");
            continue;
          }
          assert.equal(shown().opacity, "1");
          assert.equal(shown().backgroundImage, url(`${base}-sign`), look);
          assert.equal(sign().backgroundImage, url(signs[state]), look);
          assert.equal(sign().animationName, "none");
          for (const part of [shown(), sign()])
            assert.equal(part.fill, colors[state], `${look} ${state}`);
        }

        // The arrows go before every other sign.
        for (const state of ["current", "unread", "failed"]) {
          set("state", state);
          set("checking", "");
          assert.equal(shown().backgroundImage, url(`${base}-sign`), look);
          assert.equal(sign().backgroundImage, url("checking-arrows"), look);
          assert.equal(sign().fill, colors.checking, `${look} ${state}`);
          assert.equal(
            sign().animationName,
            still ? "none" : "citation-tracker-collection-turn",
          );
          if (!still) assert.equal(sign().animationDuration, "1.4s");
          set("checking");
        }
      }
    } finally {
      row.remove();
      style.remove();
    }
  });
});
