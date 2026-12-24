import { assert } from "chai";
import { COLLECTION_TREE_BADGE_STYLE } from "../src/modules/collectionTreeCitationBadges";

describe("collection reminder presentation", function () {
  it("uses solid dots and retains the direct-monitoring ring across selection colors", function () {
    const window = Zotero.getMainWindow();
    const doc = window.document;
    const create = (tag: string) =>
      doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElement;
    const style = create("style");
    style.textContent = COLLECTION_TREE_BADGE_STYLE;
    const row = create("div");
    row.className = "row";
    const label = create("span");
    label.setAttribute("data-citation-tracker-collection-badge-host", "true");
    const badge = create("span");
    badge.setAttribute("data-citation-tracker-collection-badge", "true");
    label.append(badge);
    row.append(label);
    doc.documentElement!.append(style, row);
    try {
      for (const direct of [false, true]) {
        if (direct) badge.setAttribute("data-citation-tracker-scope", "direct");
        else badge.removeAttribute("data-citation-tracker-scope");
        for (const unread of [false, true]) {
          badge.setAttribute(
            "data-citation-tracker-state",
            unread ? "unread" : "current",
          );
          for (const selection of ["none", "class", "aria"]) {
            row.classList.toggle("selected", selection === "class");
            row.setAttribute("aria-selected", String(selection === "aria"));
            for (const color of ["rgb(255, 255, 255)", "rgb(35, 35, 35)"]) {
              row.style.color = color;
              const inner = window.getComputedStyle(badge, "::before")!;
              const outer = window.getComputedStyle(badge, "::after")!;
              assert.equal(inner.borderTopWidth, "3px");
              assert.equal(
                inner.borderTopColor,
                unread && selection === "none" ? "rgb(63, 185, 80)" : color,
              );
              assert.equal(outer.content, direct ? '""' : "none");
              if (direct) {
                assert.equal(outer.borderTopColor, color);
                assert.equal(outer.top, "-3px");
              }
              assert.equal(badge.getBoundingClientRect().width, 6);
              assert.equal(badge.getBoundingClientRect().height, 6);
              if (selection !== "none") {
                assert.equal(window.getComputedStyle(badge)!.opacity, "1");
              }
            }
          }
        }
      }
    } finally {
      row.remove();
      style.remove();
    }
  });
});
