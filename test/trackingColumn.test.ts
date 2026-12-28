import { assert } from "chai";
import {
  CITATION_UNAVAILABLE_SLASH,
  formatCitationStatusTooltip,
} from "../src/modules/citationPresentation";
import {
  parseCitationStatusCell,
  TRACKING_COLUMN_STYLE,
  renderStatusCell,
} from "../src/modules/trackingColumn";
import { realDelay } from "./testClock";

describe("Citation Status tooltip presentation", function () {
  it("adapts selected-row color without resizing or revealing unavailable icons", function () {
    const window = Zotero.getMainWindow();
    const document = window.document;
    const row = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    const style = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "style",
    );
    style.textContent = TRACKING_COLUMN_STYLE;
    row.className = "row";
    row.style.color = "white";
    const unread = renderStatusCell(document, {
      kind: "unread",
      label: "88",
      tooltip: "",
      sortKey: "0",
    });
    const unavailable = renderStatusCell(document, {
      kind: "unavailable",
      label: "",
      tooltip: "",
      sortKey: "3",
    });
    row.append(unread, unavailable);
    document.documentElement!.append(style, row);
    try {
      const normalColor = window.getComputedStyle(unread)!.color;
      row.classList.add("selected");
      row.style.fontSize = "24px";
      const selectedColor = window.getComputedStyle(unread)!.color;
      assert.notEqual(selectedColor, normalColor);
      assert.equal(selectedColor, window.getComputedStyle(row)!.color);
      row.style.color = "rgb(35, 35, 35)";
      assert.equal(
        window.getComputedStyle(unread)!.color,
        window.getComputedStyle(row)!.color,
        "inactive selection follows its native foreground instead of white",
      );
      row.classList.remove("selected");
      row.setAttribute("aria-selected", "true");
      assert.equal(
        window.getComputedStyle(unread)!.color,
        window.getComputedStyle(row)!.color,
      );
      const bell = unread.querySelector("svg")!;
      assert.equal(window.getComputedStyle(bell)!.width, "27.6px");
      assert.equal(
        window.getComputedStyle(bell)!.stroke,
        window.getComputedStyle(row)!.color,
      );
      assert.equal(
        window.getComputedStyle(unavailable.querySelector("svg")!)!.opacity,
        "0",
      );
    } finally {
      row.remove();
      style.remove();
    }
  });

  it("keeps its signs when the column stands first", function () {
    const window = Zotero.getMainWindow();
    const doc = window.document;
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.textContent = TRACKING_COLUMN_STYLE;
    doc.documentElement!.append(style);
    const row = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    row.className = "row";
    const table = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    table.className = "virtualized-table";
    table.append(row);
    doc.documentElement!.append(table);
    const first = (
      kind: "unread" | "checking" | "unavailable",
      label = kind === "unread" ? "12" : "",
    ) => {
      const cell = renderStatusCell(doc, {
        kind,
        label,
        tooltip: "",
        sortKey: "0",
      });
      cell.className = "cell first-column";
      cell.style.flex = "none";
      cell.style.minWidth = cell.style.maxWidth = "78px";
      cell.style.boxSizing = "border-box";
      // As Zotero does it for the first column (`ItemTree._renderCell`).
      const text = doc.createElement("span");
      text.className = "cell-text";
      text.innerHTML = cell.innerHTML;
      cell.innerHTML = "";
      cell.append(text);
      const icon = doc.createElement("span");
      icon.className = "icon icon-css cell-icon item-icon";
      const twisty = doc.createElement("span");
      twisty.className = "spacer-twisty";
      cell.prepend(twisty, icon);
      row.append(cell);
      return cell;
    };
    try {
      const unavailable = first("unavailable").querySelector("svg")!;
      assert.equal(window.getComputedStyle(unavailable)!.opacity, "0");
      const arrows = first("checking").querySelector("svg > g")!;
      assert.equal(
        window.getComputedStyle(arrows)!.animationName,
        window.matchMedia("(prefers-reduced-motion: reduce)")!.matches
          ? "none"
          : "zotero-craft-status-spin",
      );
      const unread = first("unread");
      // Zotero's own signs keep their room beside it, and the bell its size.
      for (const own of [".spacer-twisty", ".cell-icon"])
        assert.equal(
          unread.querySelector(own)!.getBoundingClientRect().width,
          16,
          own,
        );
      const bell = unread.querySelector("svg")!;
      assert.isAtLeast(bell.getBoundingClientRect().width, 10);
      const box = bell.getBoundingClientRect();
      const number = bell.nextElementSibling!.getBoundingClientRect();
      assert.closeTo(number.left, box.right, 0.1);
      assert.isBelow(number.top, box.top);
      assert.isAbove(number.bottom, box.top);
      // The longest number in twice the text size, beside Zotero's own signs.
      row.style.fontSize = "26px";
      const large = first("unread", "99+");
      const text = large.querySelector(".cell-text")!.getBoundingClientRect();
      assert.isAtLeast(
        large.querySelector("svg")!.getBoundingClientRect().width,
        9.9,
        "the bell stays",
      );
      const count = large.querySelector("svg")!.nextElementSibling!;
      assert.equal(large.getBoundingClientRect().width, 78);
      assert.isAtMost(count.getBoundingClientRect().right, text.right + 0.1);
      assert.isAtLeast(count.getBoundingClientRect().left, text.left - 0.1);
    } finally {
      table.remove();
      style.remove();
    }
  });

  it("uses scalable status artwork, with the mark of OpenAlex for a paper it lacks", function () {
    const doc = Zotero.getMainWindow().document;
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
      const svg = cell.querySelector("svg")! as unknown as SVGSVGElement;
      assert.equal(svg.style.width, "1.15em");
      assert.equal(svg.style.height, "1.15em");
      assert.equal(cell.getAttribute("aria-label"), kind);
      const paths = [...svg.querySelectorAll("path")];
      assert.lengthOf(
        svg.querySelectorAll("circle"),
        kind === "failed" ? 1 : 0,
      );
      // Only the bell is a closed shape, and without news it is not filled.
      assert.equal(
        paths.some((path) => /[zZ]/.test(path.getAttribute("d")!)),
        kind === "current" || kind === "not-checked",
      );
      assert.isTrue(paths.every((path) => !path.hasAttribute("fill")));
      assert.equal(
        paths.some((path) => /[aA]/.test(path.getAttribute("d")!)),
        ["checking", "current", "not-checked", "unavailable"].includes(kind),
      );
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      // The z of the bell that sleeps before the first check.
      assert.equal(
        paths.some((path) => path.getAttribute("d")!.startsWith("M20.5 1.5")),
        kind === "not-checked",
      );
      // The question mark beside the mark of OpenAlex.
      assert.equal(
        paths.some((path) => path.getAttribute("d")!.startsWith("M19.6 2.4")),
        kind === "unavailable",
      );
      assert.equal(
        svg.querySelector("image")?.getAttribute("href"),
        kind === "unavailable"
          ? "chrome://zoterocraft/content/icons/openalex.svg"
          : undefined,
      );
    }
  });

  it("keeps the circle with the slash for an unread state that cannot be read", function () {
    const cell = renderStatusCell(Zotero.getMainWindow().document, {
      kind: "store-unavailable",
      label: "",
      tooltip: "",
      sortKey: "0",
    });
    assert.lengthOf(cell.querySelectorAll("circle"), 1);
    assert.isNull(cell.querySelector("image"));
    assert.equal(
      cell.style.color,
      "var(--citation-status-unavailable)",
      "the gray that the collection tree has too",
    );
    assert.equal(
      cell.querySelector("path")!.getAttribute("d"),
      CITATION_UNAVAILABLE_SLASH.svgPath,
    );
  });

  it("lets the arrow of a cell that is drawn again go on turning where it was", async function () {
    const reducedMotion = "ui.prefersReducedMotion";
    const window = Zotero.getMainWindow();
    const { document } = window;
    const style = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "style",
    );
    style.textContent = TRACKING_COLUMN_STYLE;
    document.documentElement!.append(style);
    const drawn: HTMLElement[] = [];
    const draw = () => {
      const cell = renderStatusCell(document, {
        kind: "checking",
        label: "",
        tooltip: "",
        sortKey: "1",
      });
      document.documentElement!.append(cell);
      drawn.push(cell);
    };
    /** Where the arrow stands, in degrees. */
    const angle = (cell: HTMLElement) => {
      const { a, b } = new window.DOMMatrixReadOnly(
        window.getComputedStyle(cell.querySelector("svg > g")!)!.transform,
      );
      return (Math.atan2(b, a) * 180) / Math.PI;
    };
    Services.prefs.setIntPref(reducedMotion, 0);
    try {
      draw();
      await realDelay(700);
      draw();
      await realDelay(100);
      const [first, again] = drawn.map(angle);
      const apart = Math.abs(((again - first + 540) % 360) - 180);
      assert.isBelow(apart, 60, `the arrows stand at ${first} and ${again}`);
    } finally {
      Services.prefs.clearUserPref(reducedMotion);
      for (const cell of drawn) cell.remove();
      style.remove();
    }
  });

  it("renders an empty cell when Zotero supplies no column value", function () {
    assert.deepEqual(parseCitationStatusCell(undefined), {
      sortKey: "9",
      kind: "hidden",
      label: "",
      tooltip: "",
    });
  });

  it("uses a rising unavailable slash", function () {
    assert.deepEqual(CITATION_UNAVAILABLE_SLASH, {
      svgPath: "M5 15L15 5",
    });
  });

  it("reveals unavailable icons only while their status cell is hovered", function () {
    assert.include(
      TRACKING_COLUMN_STYLE,
      '[data-citation-status="unavailable"] svg',
    );
    assert.include(TRACKING_COLUMN_STYLE, "opacity: 0");
    assert.include(TRACKING_COLUMN_STYLE, "opacity: 0.72");
    assert.notInclude(TRACKING_COLUMN_STYLE, ":has(");
    assert.notInclude(TRACKING_COLUMN_STYLE, 'data-citation-status="current"');
    assert.notInclude(TRACKING_COLUMN_STYLE, 'data-citation-status="unread"');
    assert.notInclude(TRACKING_COLUMN_STYLE, 'data-citation-status="failed"');
  });

  it("places each English sentence on its own line", function () {
    assert.equal(
      formatCitationStatusTooltip(
        "Citation check is up to date. Last checked: 9/2/2026, 3:00:53 PM",
      ),
      "Citation check is up to date.\nLast checked: 9/2/2026, 3:00:53 PM",
    );
  });

  it("places each Chinese sentence on its own line", function () {
    assert.equal(
      formatCitationStatusTooltip(
        "当前无法监控这条文献的引用。OpenAlex 目前不收录专利。",
      ),
      "当前无法监控这条文献的引用。\nOpenAlex 目前不收录专利。",
    );
  });

  it("normalizes accidental whitespace before formatting", function () {
    assert.equal(
      formatCitationStatusTooltip("  First status.   Next action.  "),
      "First status.\nNext action.",
    );
  });
});
