import { renderTitle } from "../src/modules/richTitle";
import { createWindowDropdown } from "../src/modules/windowDropdown";
import { COLLECTION_TREE_BADGE_STYLE } from "../src/modules/collectionTreeCitationBadges";
import { assert } from "chai";
import {
  registerNativeTypography,
  observeNativeTypography,
} from "../src/modules/nativeTypography";
import { CitationGraphSvg } from "../src/modules/citationGraphSvg";
import {
  CitationGraphModel,
  projectCitationGraph,
} from "../src/modules/citationGraph";
import {
  registerTrackingColumnStyles,
  unregisterTrackingColumnStyles,
  renderStatusCell,
  TRACKING_COLUMN_STYLE,
} from "../src/modules/trackingColumn";

async function openDocument(name: string): Promise<Window> {
  const window = Zotero.getMainWindow().openDialog(
    `chrome://citationtracker/content/${name}.xhtml`,
    "",
    "chrome,dialog=no,width=800,height=600",
  ) as Window;
  await new Promise<void>((resolve) =>
    window.addEventListener("load", () => resolve(), { once: true }),
  );
  return window;
}
/** Shows that something does not happen; for a state that comes, `until`. */
const settle = (ms = 50) =>
  new Promise<void>((resolve) =>
    Zotero.getMainWindow().setTimeout(resolve, ms),
  );
/** Waits for a state. After the bound the assertions that follow name what is
 * missing. */
async function until(reached: () => boolean): Promise<void> {
  for (const end = Date.now() + 5_000; !reached() && Date.now() < end;)
    await settle(10);
}
const near = (value: number, expected: number, delta = 0.1) =>
  Math.abs(value - expected) <= delta;

describe("Native typography", function () {
  this.timeout(15000);

  it("keeps a line of a title at its height with scripts in it, and a title of the list at two lines", async function () {
    const previous = Zotero.Prefs.get("fontSize")!;
    const window = await openDocument("citationCenter");
    const doc = window.document;
    const host = doc.getElementById("citation-center-host")!;
    registerNativeTypography(host);
    const fixture = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLDivElement;
    // Scripts change the width of a text, so where a line breaks depends on the
    // font of the system: the height of a line is asked of texts that cannot
    // break, and the breaks of one that has more lines in every font.
    fixture.style.cssText =
      "width:300px;display:block;flex:none;white-space:nowrap";
    host.append(fixture);
    try {
      for (const scale of ["1.00", "1.50"]) {
        Zotero.Prefs.set("fontSize", scale);
        await until(() =>
          near(
            parseFloat(window.getComputedStyle(host)!.fontSize),
            13 * Number(scale),
          ),
        );
        for (const role of ["cc-detail-title", "cc-paper-title"]) {
          const title = doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "div",
          );
          title.className = role;
          title.setAttribute("data-rich-title", "");
          fixture.append(title);
          renderTitle(title, "WO4 and Er3+ laser");
          const plain = title.getBoundingClientRect().height;
          assert.closeTo(
            plain,
            parseFloat(window.getComputedStyle(title)!.lineHeight),
            0.1,
            role + scale,
          );
          for (const text of [
            "WO<sub>4</sub> and Er laser",
            "WO and Er<sup>3+</sup> laser",
            "WO<sub>4</sub> and Er<sup>3+</sup> laser",
          ]) {
            renderTitle(title, text);
            assert.closeTo(
              title.getBoundingClientRect().height,
              plain,
              0.1,
              role + scale,
            );
          }
          (title as HTMLElement).style.whiteSpace = "normal";
          renderTitle(title, "Long scientific title ".repeat(12));
          const { height } = title.getBoundingClientRect();
          if (role === "cc-paper-title")
            assert.closeTo(height, 2 * plain, 0.1, role + scale);
          else assert.isAbove(height, 2 * plain);
          title.remove();
        }
        const card = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
        card.className = "cc-card";
        const heading = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "h3",
        );
        heading.setAttribute("data-rich-title", "");
        card.append(heading);
        fixture.append(card);
        renderTitle(heading, "WO4 laser");
        const height = card.getBoundingClientRect().height;
        renderTitle(heading, "WO<sub>4</sub> laser");
        assert.closeTo(card.getBoundingClientRect().height, height, 0.1);
        card.remove();
      }
    } finally {
      window.close();
      Zotero.Prefs.set("fontSize", previous);
    }
  });

  it("applies both conditional CSS branches and actual unavailable hover", async function () {
    const window = await openDocument("citationCenter");
    const doc = window.document;
    const host = doc.getElementById("citation-center-host")!;
    const style = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "style",
    ) as HTMLStyleElement;
    style.textContent = TRACKING_COLUMN_STYLE + COLLECTION_TREE_BADGE_STYLE;
    host.append(style);
    const checking = renderStatusCell(doc, {
      kind: "checking",
      label: "",
      tooltip: "checking",
      sortKey: "1",
    });
    const unavailable = renderStatusCell(doc, {
      kind: "unavailable",
      label: "",
      tooltip: "reason",
      sortKey: "3",
    });
    const badge = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
    badge.setAttribute("data-citation-tracker-collection-badge", "true");
    badge.setAttribute("data-citation-tracker-state", "unread");
    badge.setAttribute("data-citation-tracker-scope", "whole");
    host.append(checking, unavailable, badge);
    const inspector = (
      window as unknown as { InspectorUtils: typeof InspectorUtils }
    ).InspectorUtils;
    try {
      const media = [
        ...(style.sheet as unknown as CSSStyleSheet).cssRules,
      ].filter((rule) => rule.type === 4) as CSSMediaRule[];
      const motion = media.filter((rule) =>
        rule.conditionText.includes("prefers-reduced-motion"),
      );
      const colors = media.filter((rule) =>
        rule.conditionText.includes("forced-colors"),
      );
      assert.isNotEmpty(motion);
      assert.isNotEmpty(colors);
      // Force the production conditional declarations in this owned sheet only.
      // This verifies the cascade, not physical OS high-contrast rendering.
      for (const rule of media) rule.media.mediaText = "not all";
      const group = checking.querySelector("g")!;
      assert.equal(
        window.getComputedStyle(group)!.animationName,
        "citation-tracker-status-spin",
      );
      for (const rule of motion) rule.media.mediaText = "all";
      assert.equal(window.getComputedStyle(group)!.animationName, "none");
      const svg = unavailable.querySelector("svg")!;
      assert.equal(window.getComputedStyle(svg)!.opacity, "0");
      inspector.addPseudoClassLock(unavailable, ":hover");
      assert.equal(window.getComputedStyle(svg)!.opacity, "0.72");
      inspector.removePseudoClassLock(unavailable, ":hover");
      assert.equal(window.getComputedStyle(svg)!.opacity, "0");
      const normal = window.getComputedStyle(badge)!.fill;
      for (const rule of colors) rule.media.mediaText = "all";
      assert.notEqual(window.getComputedStyle(badge)!.fill, normal);
      assert.equal(
        window.getComputedStyle(badge)!.fill,
        window.getComputedStyle(badge)!.color,
      );
      assert.equal(window.getComputedStyle(badge)!.opacity, "1");
    } finally {
      inspector?.removePseudoClassLock(unavailable, ":hover");
      window.close();
    }
  });

  it("scales status SVGs live and limits animation to checking", async function () {
    const window = await openDocument("citationCenter");
    const doc = window.document;
    const host = doc.getElementById("citation-center-host")!;
    const row = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    row.style.cssText = "width:58px;height:36px;font-size:13px";
    host.append(row);
    registerTrackingColumnStyles(window);
    try {
      for (const kind of [
        "current",
        "checking",
        "failed",
        "unavailable",
        "not-checked",
      ] as const) {
        const cell = renderStatusCell(doc, {
          kind,
          label: "",
          tooltip: kind,
          sortKey: "0",
        });
        row.replaceChildren(cell);
        const svg = cell.querySelector("svg")!;
        for (const size of [13, 16.25, 19.5, 26]) {
          row.style.fontSize = size + "px";
          const box = svg.getBoundingClientRect();
          const outer = cell.getBoundingClientRect();
          assert.closeTo(box.width, size * 1.15, 0.1);
          assert.closeTo(box.height, size * 1.15, 0.1);
          assert.closeTo(box.x + box.width / 2, outer.x + outer.width / 2, 0.1);
          assert.closeTo(
            box.y + box.height / 2,
            outer.y + outer.height / 2,
            0.1,
          );
          assert.isAtMost(box.height, outer.height);
        }
        const group = svg.querySelector("g")!;
        const reduced = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        )!.matches;
        assert.equal(
          window.getComputedStyle(group)!.animationName,
          kind === "checking" && !reduced
            ? "citation-tracker-status-spin"
            : "none",
        );
        if (kind === "checking") {
          cell.dataset.citationStatus = "current";
          assert.equal(window.getComputedStyle(group)!.animationName, "none");
        }
      }
    } finally {
      unregisterTrackingColumnStyles(window);
      window.close();
    }
  });

  it("keeps the bell in the middle and its number raised beside it at every length and text size", async function () {
    const window = await openDocument("citationCenter");
    const doc = window.document;
    const host = doc.getElementById("citation-center-host")!;
    const tree = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    tree.style.cssText = "font-family:serif;font-size:13px";
    host.append(tree);
    registerTrackingColumnStyles(window);
    try {
      // 58px is the least width of the column; a right-to-left list turns nothing.
      for (const [label, width, direction] of [
        ...["1", "7", "8", "11", "88", "99+"].flatMap((label) =>
          [78, 58].map((width) => [label, width, "ltr"] as const),
        ),
        ["99+", 78, "rtl"] as const,
      ]) {
        tree.style.direction = direction;
        const cell = renderStatusCell(doc, {
          kind: "unread",
          label,
          tooltip: "123 unread",
          sortKey: "0",
        });
        // The host stretches its children, so the cell itself has the width.
        cell.style.width = width + "px";
        tree.replaceChildren(cell);
        assert.equal(cell.getBoundingClientRect().width, width);
        const bell = cell.querySelector("svg")!;
        const number = bell.nextElementSibling!;
        assert.equal(cell.textContent, label);
        assert.equal(number.textContent, label);
        assert.equal(cell.getAttribute("aria-label"), "123 unread");
        assert.equal(number.getAttribute("aria-hidden"), "true");
        for (const size of [13, 19.5, 26]) {
          tree.style.fontSize = size + "px";
          tree.style.fontFamily = size === 13 ? "serif" : "monospace";
          const computed = window.getComputedStyle(number)!;
          assert.equal(
            computed.fontFamily,
            window.getComputedStyle(tree)!.fontFamily,
          );
          assert.closeTo(parseFloat(computed.fontSize), size * 0.8, 0.1);
          assert.equal(computed.fontWeight, "600");
          assert.equal(computed.whiteSpace, "nowrap");
          const box = bell.getBoundingClientRect(),
            count = number.getBoundingClientRect(),
            outer = cell.getBoundingClientRect();
          // Only where both have no room the bell is smaller, never the number.
          assert.closeTo(
            box.width,
            Math.min(size * 1.15, outer.width - count.width),
            0.1,
          );
          assert.isAtLeast(box.width, 14);
          assert.isAtLeast(number.clientWidth, number.scrollWidth);
          // In the middle, or aside as far as the number needs the room.
          assert.closeTo(
            box.x + box.width / 2,
            Math.min(
              outer.x + outer.width / 2,
              outer.right - count.width - box.width / 2,
            ),
            0.1,
          );
          assert.isAtLeast(box.left, outer.left);
          assert.closeTo(
            box.y + box.height / 2,
            outer.y + outer.height / 2,
            0.1,
          );
          assert.closeTo(count.left, box.right, 0.1);
          assert.isBelow(count.top, box.top);
          assert.isBelow(count.bottom, box.bottom);
          assert.isAtMost(count.right, outer.right + 0.1);
        }
      }
    } finally {
      unregisterTrackingColumnStyles(window);
      window.close();
    }
  });

  it("scales text roles and Map labels live without changing graph geometry", async function () {
    const previous = Zotero.Prefs.get("fontSize")!;
    const windows: Window[] = [];
    let renderer: CitationGraphSvg | undefined;
    let stop = () => {};
    try {
      Zotero.Prefs.set("fontSize", "1.00");
      const window = await openDocument("citationCenter");
      windows.push(window);
      const doc = window.document;
      const host = doc.getElementById("citation-center-host")!;
      registerNativeTypography(host);
      const element = (tag: string, className: string, parent = host) => {
        const node = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          tag,
        ) as HTMLElement;
        node.className = className;
        node.textContent = "引用 Müller αβ 2026";
        parent.append(node);
        return node;
      };
      const shell = element("div", "");
      shell.id = "citation-center-layout";
      const card = element("div", "cc-card", shell);
      const title = element("h3", "", card);
      const metadata = element("div", "cc-card-meta", card);
      const control = element("button", "", card);
      const toolbar = element("div", "cc-detail-toolbar", shell);
      const toolbarButton = element("button", "", toolbar);
      const dropdown = createWindowDropdown(doc, {
        data: "data-test-selector",
        label: "View",
        choices: [{ value: "all", label: "All" }],
        onCommand: () => {},
      });
      toolbar.append(dropdown);
      const sidebarHeader = element("div", "cc-sidebar-header", shell);
      const sidebarButton = element("button", "", sidebarHeader);
      const verifyToolbarGeometry = () => {
        const style = (node: Element) => window.getComputedStyle(node)!;
        assert.equal(style(toolbar).height, style(sidebarHeader).height);
        assert.equal(style(dropdown).height, style(toolbarButton).height);
        assert.equal(style(sidebarButton).height, style(toolbarButton).height);
        assert.equal(
          style(dropdown).borderRadius,
          style(toolbarButton).borderRadius,
        );
        assert.equal(
          style(dropdown).backgroundColor,
          style(toolbarButton).backgroundColor,
        );
        assert.equal(style(dropdown).backgroundImage, "none");
      };
      verifyToolbarGeometry();

      sidebarButton.textContent = "Monitoring (273)";
      const neighbor = element("button", "", sidebarHeader);
      neighbor.textContent = "Unread (45)";
      const width = sidebarButton.getBoundingClientRect().width;
      const neighborLeft = neighbor.getBoundingClientRect().left;
      const weight = window.getComputedStyle(sidebarButton)!.fontWeight;
      const inspector = (
        window as unknown as {
          InspectorUtils: typeof InspectorUtils;
        }
      ).InspectorUtils;
      for (const attribute of ["aria-pressed", "data-attention"]) {
        sidebarButton.setAttribute(attribute, "true");
        for (const pseudo of [":hover", ":active"]) {
          inspector.addPseudoClassLock(sidebarButton, pseudo);
          try {
            assert.equal(
              window.getComputedStyle(sidebarButton)!.fontWeight,
              weight,
            );
            assert.closeTo(
              sidebarButton.getBoundingClientRect().width,
              width,
              0.1,
            );
            assert.closeTo(
              neighbor.getBoundingClientRect().left,
              neighborLeft,
              0.1,
            );
          } finally {
            inspector.removePseudoClassLock(sidebarButton, pseudo);
          }
        }
        sidebarButton.removeAttribute(attribute);
      }

      const row = element("button", "cc-paper-row", shell);
      row.setAttribute("data-citation-center-read-state", "read");
      const location = element("span", "cc-paper-loc", row);
      assert.equal(window.getComputedStyle(location)!.opacity, "1");
      const size = (node: Element) =>
        parseFloat(window.getComputedStyle(node)!.fontSize);
      assert.closeTo(size(shell), 16, 0.1);
      assert.closeTo(size(title), 14, 0.1);
      assert.closeTo(size(metadata), 12, 0.1);
      assert.closeTo(size(control), 13, 0.1);
      assert.closeTo(size(dropdown), size(toolbarButton), 0.1);
      assert.equal(
        window.getComputedStyle(shell)!.fontFamily,
        window.getComputedStyle(doc.documentElement!)!.fontFamily,
      );
      const surface = element("div", "", shell);
      surface.style.cssText = "width:500px;height:300px";
      renderer = new CitationGraphSvg(doc, () => {});
      surface.append(renderer.svg);
      const model = new CitationGraphModel({
        kind: "paper",
        root: "W1",
        direction: "references",
      });
      model.acceptNeighborhood(model.beginBase()!, {
        revision: 1,
        retrievedAt: 0,
        value: { ids: ["W2"], status: "complete" },
      });
      const graph = projectCitationGraph(model.snapshot());
      renderer.render(graph, graph, "W1", undefined, new Map(), new Set());
      const label = renderer.svg.querySelector(".map-ring-label")!;
      assert.exists(label);
      const labelSize = size(label);
      const view = JSON.stringify(renderer.retainedView());
      const transforms = () =>
        [...renderer!.svg.querySelectorAll("[data-map-node]")].map((node) =>
          node.getAttribute("transform"),
        );
      const originalTransforms = transforms();
      let changes = 0;
      stop = observeNativeTypography(doc, () => changes++);
      // The fonts are ready, which reports the first change.
      await until(() => changes > 0);
      const before = changes;
      const labelScaled = (scale: number) =>
        near(size(label) / labelSize, scale, 0.01);
      Zotero.Prefs.set("fontSize", "1.50");
      await until(() => changes > before && labelScaled(1.5));
      verifyToolbarGeometry();
      assert.isAbove(changes, before);
      assert.closeTo(size(title), 21, 0.1);
      assert.closeTo(size(metadata), 18, 0.1);
      assert.closeTo(size(control), 19.5, 0.1);
      assert.isAtLeast(
        control.getBoundingClientRect().height,
        size(control) * 1.2,
      );
      assert.closeTo(size(label) / labelSize, 1.5, 0.01);
      assert.equal(JSON.stringify(renderer.retainedView()), view);
      surface.style.display = "none";
      Zotero.Prefs.set("fontSize", "1.25");
      await until(() => labelScaled(1.25));
      await settle();
      assert.deepEqual(
        transforms(),
        originalTransforms,
        "hidden Map retains node scale",
      );
      surface.style.display = "block";
      assert.closeTo(size(label) / labelSize, 1.25, 0.01);
      Zotero.Prefs.set("fontSize", "1.50");
      await until(() => labelScaled(1.5));
      const second = await openDocument("citationCenter");
      windows.push(second);
      const secondHost = second.document.getElementById(
        "citation-center-host",
      )!;
      registerNativeTypography(secondHost);
      assert.closeTo(
        parseFloat(second.getComputedStyle(secondHost)!.fontSize),
        19.5,
        0.1,
      );
      const chooser = await openDocument("citationDestination");
      windows.push(chooser);
      const dialog = chooser.document.getElementById(
        "citationDestinationDialog",
      )!;
      registerNativeTypography(dialog);
      assert.closeTo(
        parseFloat(chooser.getComputedStyle(dialog)!.fontSize),
        19.5,
        0.1,
      );
      stop();
      const count = changes;
      Zotero.Prefs.set("fontSize", "1.00");
      await until(
        () =>
          labelScaled(1) &&
          near(parseFloat(second.getComputedStyle(secondHost)!.fontSize), 13) &&
          near(parseFloat(chooser.getComputedStyle(dialog)!.fontSize), 13),
      );
      await settle();
      assert.equal(changes, count, "disposed callbacks do not run");
      assert.closeTo(size(title), 14, 0.1);
      assert.closeTo(size(label), labelSize, 0.1);
      assert.closeTo(
        parseFloat(second.getComputedStyle(secondHost)!.fontSize),
        13,
        0.1,
      );
      assert.closeTo(
        parseFloat(chooser.getComputedStyle(dialog)!.fontSize),
        13,
        0.1,
      );
    } finally {
      stop();
      renderer?.dispose();
      for (const window of windows) window.close();
      Zotero.Prefs.set("fontSize", previous);
    }
  });
});
