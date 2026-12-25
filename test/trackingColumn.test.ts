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
      assert.isNull(unread.querySelector("svg"));
      assert.equal(
        window.getComputedStyle(unread.firstElementChild!)!.fontSize,
        "24px",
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

  it("uses scalable status artwork with a circle only for unavailable", function () {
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
      assert.equal(svg.style.width, "1em");
      assert.equal(svg.style.height, "1em");
      assert.equal(cell.getAttribute("aria-label"), kind);
      const paths = [...svg.querySelectorAll("path")];
      assert.lengthOf(
        svg.querySelectorAll("circle"),
        kind === "unavailable" ? 1 : 0,
      );
      assert.isTrue(
        paths.every((path) => !/[zZ]/.test(path.getAttribute("d")!)),
      );
      assert.equal(
        paths.some((path) => /[aA]/.test(path.getAttribute("d")!)),
        kind === "checking",
      );
      assert.equal(svg.getAttribute("aria-hidden"), "true");
    }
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
      '[data-citation-status="unavailable"] > svg',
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
        "当前无法监测这条文献的引用。OpenAlex 目前不收录专利。",
      ),
      "当前无法监测这条文献的引用。\nOpenAlex 目前不收录专利。",
    );
  });

  it("normalizes accidental whitespace before formatting", function () {
    assert.equal(
      formatCitationStatusTooltip("  First status.   Next action.  "),
      "First status.\nNext action.",
    );
  });
});
