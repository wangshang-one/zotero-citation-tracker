import { assert } from "chai";
import { config } from "../package.json";
import { initializeLocalCitationLibraryIndex } from "../src/modules/citationLibrary";
import { recordCitationCoverageSuccess } from "../src/modules/citationCoverageState";
import { persistCitationResultCacheWrites } from "../src/modules/citationResultCache";
import {
  getCitationStateItemIndex,
  recordCitationChecks,
} from "../src/modules/citationState";
import { notifyCitationUiChanged } from "../src/modules/citationUiInvalidation";
import { CitationUiConsumer } from "../src/modules/citationUiConsumer";
import {
  CENTER_VIEW_CHOICES,
  centerViewMenuLabel,
  type CenterViewChoice,
} from "../src/modules/citationCenterView";
import {
  initializeMonitoringState,
  setPapersMonitored,
} from "../src/modules/monitoringState";
import { clearOpenAlexRequestAdmission } from "../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../src/modules/openAlexCredentialStore";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { paneFooterFor } from "../src/modules/paneFooter";
import { openCenterPaper, openWorkView } from "../src/modules/referenceCenter";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import { RelationshipService } from "../src/modules/relationshipService";
import {
  disposeCitationCenter,
  openCitationCenterReferences,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { getString } from "../src/utils/locale";
import { clearPref } from "../src/utils/prefs";
import { chooseView, shownView, viewEntry } from "./centerToolbar";
import { keyboard } from "./keyboard";
import { pluginInstance } from "./pluginInstance";

/** The toolbar, the card of the open work, the rows of the results, what lies over
 * them and over the Map, and where the focus goes when a read ends, in the real
 * window: rules 2 to 6, 9 and 11 of doc/design/MAIN_WINDOW_DESIGN.md.
 *
 * What a rule says is measured, never where a line happens to break: that
 * follows from the font of the computer. */

const FONT_SIZE = "extensions.zotero.fontSize";
/** Wider than the font of any system. */
const WIDE = "Verdana, 'DejaVu Sans', monospace";

interface Remote {
  id: string;
  title: string;
  doi?: string;
  authors?: number;
  citedBy?: number;
}
const WORKS: Remote[] = [
  { id: "W9101", title: "The open work", doi: "10.1234/tac-1", citedBy: 49 },
  {
    id: "W9102",
    title:
      "A hexagonal cladding waveguide with a title that needs more than one line of a narrow window",
    doi: "10.1234/tac-2",
    citedBy: 86,
  },
  { id: "W9103", title: "Nobody's own", doi: "10.1234/tac-3", authors: 8 },
  { id: "W9104", title: "Without a DOI", citedBy: 1234 },
];
const remote = ({ id, title, doi, authors = 2, citedBy }: Remote) => ({
  id: `https://openalex.org/${id}`,
  title,
  doi: doi ? `https://doi.org/${doi}` : null,
  publication_date: "2021-11-07",
  referenced_works: id === "W9101" ? ["W9102", "W9103", "W9104"] : [],
  authorships: Array.from({ length: authors }, (_, n) => ({
    author: { display_name: `Author ${n + 1}` },
  })),
  primary_location: {
    landing_page_url: `https://example.org/${id}`,
    pdf_url: null,
    source: { display_name: "Journal of Fixtures" },
  },
  best_oa_location: null,
  ...(citedBy === undefined ? {} : { cited_by_count: citedBy }),
});

async function until(ready: () => unknown, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert.isBelow(Date.now(), deadline, what);
    await Zotero.Promise.delay(20);
  }
}

describe("The toolbar and the content of the main window", function () {
  this.timeout(90_000);
  const globals = globalThis as typeof globalThis & {
    addon?: unknown;
    ztoolkit?: unknown;
  };
  const windows: Window[] = [];
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic === "domwindowopened") windows.push(subject as Window);
    },
  };
  let previous: Record<string, unknown>;
  let service: RelationshipService;
  /** What the answers of OpenAlex wait for. */
  let held: Promise<void> | undefined;
  let release = () => {};
  const hold = () => (held = new Promise((resolve) => (release = resolve)));
  const go = () => {
    release();
    held = undefined;
  };
  /** The signal of each question to OpenAlex. */
  const signals: AbortSignal[] = [];
  /** What OpenAlex cannot answer. */
  let fails: ((query: RelationshipQuery) => boolean) | undefined;
  let collection: Zotero.Collection;
  /** Monitored; saved, and cited by the open work; not monitored; without a DOI. */
  let open: Zotero.Item, saved: Zotero.Item;
  let loose: Zotero.Item, bare: Zotero.Item;
  let win: Window, doc: Document;

  before(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    initializeLocalCitationLibraryIndex();
    service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query, signal) => {
        signals.push(signal!);
        await held;
        if (fails?.(query)) throw new Error("offline");
        const known = (id: string) =>
          remote(WORKS.find((work) => work.id === id) ?? { id, title: id });
        if (query.kind === "batch") return { results: query.ids.map(known) };
        if (query.kind === "citing")
          return {
            results: ["W9102", "W9103", "W9104"].map(known),
            meta: { count: 3, next_cursor: null },
          };
        const { value } = query.target;
        return remote(
          WORKS.find(({ id, doi }) => id === value || doi === value) ?? {
            ...WORKS[0],
            doi: value,
          },
        );
      }),
    );
    speak();
    collection = new Zotero.Collection({
      libraryID: Zotero.Libraries.userLibraryID,
      name: "A collection whose name takes some room",
    } as never);
    await collection.saveTx();
    const article = async (title: string, doi: string) => {
      const item = new Zotero.Item("journalArticle");
      item.setField("title", title);
      if (doi) item.setField("DOI", doi);
      item.setField("date", "2023-05-01");
      item.setField("publicationTitle", "Journal of Fixtures");
      item.setCreators([
        { firstName: "Ada", lastName: "Fixture", creatorType: "author" },
        { firstName: "Not", lastName: "Named", creatorType: "editor" },
      ]);
      item.setCollections([collection.id]);
      await item.saveTx();
      return item;
    };
    open = await article("The <i>open</i> work", "10.1234/tac-1");
    saved = await article(WORKS[1].title, "10.1234/tac-2");
    loose = await article("Not monitored", "10.1234/tac-loose");
    bare = await article("Bare", "");
    await recordCitationCoverageSuccess(open, "W9101");
    await recordCitationCoverageSuccess(saved, "W9102");
    await initializeMonitoringState();
    await setPapersMonitored([open, saved], true);
    const citing = ["W9102", "W9103", "W9104"];
    const checks = (works: string[]) =>
      recordCitationChecks([
        {
          item: {
            libraryID: open.libraryID,
            key: open.key,
            title: open.getDisplayTitle(),
            doi: "10.1234/tac-1",
          },
          seedOpenAlexId: "W9101",
          citingOpenAlexIds: works,
        },
      ]);
    // The first check finds one work, which counts as read; the next two are new.
    await checks(["W9104"]);
    await checks(citing);
    await persistCitationResultCacheWrites([
      {
        checkedAt: getCitationStateItemIndex().get(
          `${open.libraryID}:${open.key}`,
        )!.status!.lastCheckedAt,
        seedOpenAlexId: "W9101",
        totalCount: 3,
        libraryID: open.libraryID,
        itemKey: open.key,
        itemTitle: open.getDisplayTitle(),
        doi: "10.1234/tac-1",
        works: citing.map((id) => remote(WORKS.find((w) => w.id === id)!)),
      } as never,
    ]);
    Services.ww.registerNotification(observer);
  });

  after(async function () {
    Services.ww.unregisterNotification(observer);
    disposeCitationCenter();
    await setPapersMonitored([open, saved], false);
    for (const item of [open, saved, loose, bare]) await item.eraseTx();
    await collection.eraseTx();
    await service.dispose();
    Object.assign(globals, previous);
  });

  afterEach(async function () {
    Services.prefs.clearUserPref(FONT_SIZE);
    disposeCitationCenter();
    clearPref("citationCenterSidebarRatio");
    await until(() => windows.every(({ closed }) => closed), "windows closed");
    windows.length = 0;
    signals.length = 0;
    go();
    fails = undefined;
    speak();
  });

  function speak(language?: string): void {
    const plugin = pluginInstance() as unknown as {
      data: { ztoolkit: unknown };
    };
    globals.addon = {
      ...plugin,
      data: {
        ...plugin.data,
        relationships: service,
        ...(language
          ? {
              locale: {
                current: new Localization(
                  [`${config.addonRef}-addon.ftl`],
                  true,
                  undefined,
                  [language],
                ),
              },
            }
          : {}),
      },
    };
    globals.ztoolkit = plugin.data.ztoolkit;
  }

  async function start(
    item: Zotero.Item | Remote = open,
    view: CenterViewChoice = "citations",
  ): Promise<void> {
    if (!("key" in item)) openWorkView(item, view);
    else if (view === "citations")
      void showCitationCenter({ focusedItem: item });
    else openCenterPaper(item, view);
    await until(() => {
      const found = windows.find(
        (window) =>
          !window.closed &&
          window.document.getElementById("citation-center-layout"),
      );
      if (found) [win, doc] = [found, found.document];
      return found;
    }, "the main window");
    await until(
      () =>
        shownView(doc) === view &&
        !doc.querySelector('[data-pane-status="library-index"]'),
      "the view, with the library searched",
    );
  }
  const inThisWindow = (item: Zotero.Item) =>
    openCitationCenterReferences({
      item,
      view: shownView(doc),
      windowKey:
        doc.documentElement!.getAttribute("data-citation-window-key") ??
        undefined,
    });
  /** The work that is not monitored takes the place of the open one. */
  const opensLoose = async () => {
    await inThisWindow(loose);
    await until(
      () =>
        $(".cc-detail-toolbar")
          .getAttribute("aria-label")!
          .includes("Not monitored"),
      "the other work is named",
    );
  };
  const shows = async (view: CenterViewChoice) => {
    if (shownView(doc) !== view) chooseView(doc, view);
    await until(
      () =>
        view.endsWith("-map")
          ? doc.querySelector('#citation-center-map [data-map-node="W9102"]')
          : rows().length,
      `what ${view} shows`,
    );
  };

  const $ = <T extends Element = HTMLElement>(selector: string): T =>
    (doc as Document).querySelector<T>(selector)!;
  const css = (element: Element) => win.getComputedStyle(element)!;
  const box = (element: Element | string) =>
    (typeof element === "string"
      ? $(element)
      : element
    ).getBoundingClientRect();
  const visible = (element: Element) => {
    const { width, height } = box(element);
    return width > 0 && height > 0;
  };
  const pick = (value: string) => {
    const filter = $<XULMenuListElement>("[data-center-filter]");
    filter.value = value;
    const event = doc.createEvent("Event");
    event.initEvent("command", true, true);
    filter.dispatchEvent(event);
  };
  const list = () =>
    shownView(doc) === "references"
      ? "#citation-center-references"
      : "#citation-center-detail";
  const rows = () =>
    [
      ...doc.querySelectorAll<HTMLElement>(
        `${list()} [data-citation-result-entry-id]`,
      ),
    ].filter(visible);
  const row = (id: string) =>
    $(`${list()} [data-citation-result-entry-id$="${id}"]`);
  const info = () => $<HTMLButtonElement>("#citation-center-paper-info-button");
  const card = () => $("#citation-center-paper-info");
  /** A press of the pointer: unlike one of a key it has a count. */
  const press = (element: Element) => {
    for (const type of ["pointerdown", "pointerup"])
      element.dispatchEvent(
        new win.PointerEvent(type, { bubbles: true, cancelable: true }),
      );
    element.dispatchEvent(
      new win.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail: 1,
      }),
    );
  };
  const escape = () =>
    (doc.activeElement ?? doc.body)!.dispatchEvent(
      new win.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  /** Gives the content a width; the list goes to its floor first. */
  async function widen(content: number): Promise<void> {
    // The pane begins at the line of the splitter, 8 before its column.
    const pane = () => box(".cc-detail-pane").width - 8;
    // Below its least width the window scrolls, and the pane tells nothing.
    const host = $("#citation-center-host");
    const off = () =>
      host.scrollWidth - host.clientWidth || Math.round(content - pane());
    for (let n = 0; n < 8 && off(); n++) {
      win.resizeBy(off(), 0);
      await Zotero.Promise.delay(120);
    }
    assert.closeTo(pane(), content, 1.5, "the width of the content");
  }
  async function type(scale: string): Promise<void> {
    Services.prefs.setStringPref(FONT_SIZE, scale);
    await until(
      () => Math.abs(parseFloat(css(info()).fontSize) - 13 * Number(scale)) < 1,
      `type ${scale}`,
    );
  }
  function wider(): void {
    const style = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "style",
    ) as HTMLStyleElement;
    style.textContent = `#citation-center-host, #citation-center-host * { font-family: ${WIDE} !important; }`;
    doc.documentElement!.append(style);
  }

  /** Rules 9 and 11: groups go on whole, 8 between lines and 16 between groups,
   * the actions at the trailing edge, and nothing is cut. */
  function assertToolbar(what: string): void {
    const bar = $(".cc-detail-toolbar");
    const { left, right } = box(bar);
    const [first, last] = [left + 16, right - 16];
    const groups = [...bar.querySelectorAll("[data-toolbar-group]")]
      .filter(visible)
      .map((group) => {
        const isSwitch = group.classList.contains("cc-switch");
        const parts = [...group.children].filter(visible).map(box);
        const alone = isSwitch
          ? box(group).width
          : parts.reduce((sum, { width }) => sum + width, 0) +
            8 * (parts.length - 1);
        return { group, isSwitch, parts, alone, ...rect(group) };
      });
    for (const control of bar.querySelectorAll<HTMLElement>(
      "button, menulist",
    )) {
      if (!visible(control)) continue;
      const name = `${what}: ${control.textContent || control.getAttribute("label")}`;
      const at = box(control);
      assert.isAtLeast(at.left, first - 0.5, name);
      assert.isAtMost(at.right, last + 0.5, name);
      if (control.localName === "button")
        assert.isAtMost(control.scrollWidth, control.clientWidth + 1, name);
    }
    let line = { top: groups[0].top, bottom: groups[0].bottom, end: first };
    for (const [n, one] of groups.entries()) {
      const name = `${what}: ${one.group.dataset.toolbarGroup}`;
      const place = n ? line.end + 16 : line.end;
      if (n && place + one.alone > last + 0.5) {
        assert.closeTo(one.top - line.bottom, 8, 0.6, `${name}, next line`);
        line = { top: one.top, bottom: one.bottom, end: first };
      } else assert.closeTo(one.top, line.top, 0.6, `${name}, same line`);
      const trailing = one.group.dataset.toolbarGroup === "actions";
      if (trailing) assert.closeTo(one.right, last, 0.6, name);
      else
        assert.closeTo(
          one.left,
          line.end === first ? first : line.end + 16,
          0.6,
          name,
        );
      // A single control goes on only where the group alone does not fit.
      if (one.alone <= last - first + 0.5)
        for (const part of one.parts)
          assert.closeTo(
            part.top + part.height / 2,
            (one.top + one.bottom) / 2,
            0.6,
            `${name}, whole`,
          );
      if (!one.isSwitch)
        for (const [i, part] of one.parts.entries())
          if (i && Math.abs(part.top - one.parts[i - 1].top) < 2)
            assert.closeTo(part.left - one.parts[i - 1].right, 8, 0.6, name);
      line.end = one.right;
      line.bottom = Math.max(line.bottom, one.bottom);
    }
    // Rule 3: level with the head of the list.
    const [head, pane] = [box(".cc-sidebar-header"), box(".cc-detail-pane")];
    const parts = box(".cc-sidebar-filters");
    assert.closeTo(head.top, pane.top, 0.6, what);
    assert.closeTo(
      groups[0].top + groups[0].height / 2,
      parts.top + parts.height / 2,
      0.6,
      `${what}: the first line is level with the head of the list`,
    );
    if (line.top === groups[0].top && head.bottom - parts.bottom < 20)
      assert.closeTo(box(bar).bottom, head.bottom, 0.6, `${what}: one rule`);
  }
  const rect = (element: Element) => {
    const { left, right, top, bottom, width, height } = box(element);
    return { left, right, top, bottom, width, height };
  };

  /** Rules 4 and 9: columns that all rows share, and nothing cut. */
  function assertRows(what: string): void {
    const lefts = new Map<string, number>();
    const same = (name: string, left: number, place: string) => {
      if (!lefts.has(name)) lefts.set(name, left);
      assert.closeTo(left, lefts.get(name)!, 0.6, place);
    };
    assert.isAbove(rows().length, 1, what);
    for (const one of rows()) {
      const place = `${what}: ${one.dataset.citationResultEntryId}`;
      const { left, right, height } = box(one);
      assert.isAtLeast(height, 56, place);
      assert.closeTo(left, box(".cc-detail-pane").left, 0.6, place);
      assert.closeTo(right, box(".cc-detail-pane").right, 0.6, place);
      for (const part of one.querySelectorAll(
        "h3, .cc-result-count, .cc-card-meta, .cc-state, button",
      )) {
        assert.isAtLeast(box(part).left, left + 15.5, place);
        assert.isAtMost(
          box(part).right,
          right - 15.5,
          `${place}: ${part.textContent}`,
        );
        assert.isAtMost(part.scrollWidth, part.clientWidth + 1, place);
      }
      const [status, actions] = [".cc-card-status", ".cc-card-actions"].map(
        (name) => one.querySelector(name)!,
      );
      const states = [...status.querySelectorAll(".cc-state")].map(box);
      states.forEach((state, n) => same(`state ${n}`, state.left, place));
      const columns = [...actions.children].map(box);
      columns.forEach((column, n) => {
        same(`column ${n}`, column.left, place);
        if (n && Math.abs(column.top - columns[n - 1].top) < 2)
          assert.closeTo(column.left - columns[n - 1].right, 12, 0.6, place);
      });
      const inside = right - left - 32;
      const beside = box(actions).top < box(status).bottom - 1;
      if (beside)
        assert.isAtLeast(box(status).width, inside / 3 - 1, `${place}: beside`);
      // Together to the next line; one by one only if a line cannot hold them.
      const alone = columns.reduce(
        (sum, { width }, n) => sum + width + (n ? 12 : 0),
        0,
      );
      if (alone <= inside)
        for (const column of columns)
          assert.closeTo(column.top, columns[0].top, 0.6, `${place}, one line`);
      assert.closeTo(
        Math.max(...columns.map((column) => column.right)),
        right - 16,
        0.6,
        `${place}: at the trailing edge`,
      );
      for (const button of actions.querySelectorAll("button"))
        assert.isAtLeast(box(button).height, 28, place);
    }
  }

  describe("The toolbar", function () {
    // Faults: a view that no press reaches; Both offered over a list; the
    // choice of a filter lost on the way; a filter of another view shown.
    it("leads to every view with its own filters, and says why Both has no list", async function () {
      await start();
      await shows("citations");
      const offered = () =>
        [...$(".cc-detail-toolbar").querySelectorAll<HTMLElement>("menulist")]
          .filter(visible)
          .map((menu) =>
            [...menu.querySelectorAll("menuitem")]
              .filter((entry) => !entry.hidden)
              .map((entry) => entry.getAttribute("value")),
          );
      const years = ["all", "3", "5", "10"];
      const levels = ["1", "2", "3"];
      const works = ["map-all", "map-unread", "map-local", "map-absent"];
      const FILTERS: Record<CenterViewChoice, string[][]> = {
        citations: [["all", "new", "in-library", "not-in-library"]],
        "citations-map": [works, years, levels],
        references: [["ref-all", "ref-local", "ref-absent", "ref-unknown"]],
        "references-map": [
          works.filter((value) => value !== "map-unread"),
          years,
          levels,
        ],
        "both-map": [works, years, levels],
      };
      const filter = $<XULMenuListElement>("[data-center-filter]");
      pick("in-library");
      for (const view of Object.keys(FILTERS) as CenterViewChoice[]) {
        chooseView(doc, view);
        assert.equal(
          doc.documentElement!.getAttribute("data-citation-center-view"),
          view,
        );
        assert.deepEqual(offered(), FILTERS[view], view);
        const both = viewEntry(doc, "both");
        const map = view.endsWith("-map");
        assert.equal(both.getAttribute("aria-disabled"), map ? null : "true");
        const why = $(".cc-switch-note");
        assert.equal(visible(why), !map, "the reason is in sight");
        if (map) continue;
        assert.equal(both.getAttribute("aria-describedby"), why.id);
        assert.equal(why.textContent, getString("center-relation-map-only"));
        both.click();
        assert.equal(shownView(doc), view, "a press changes nothing");
      }
      // The list of both relations together is that of the citations.
      viewEntry(doc, "list").click();
      assert.equal(shownView(doc), "citations");
      assert.equal(filter.value, "in-library", "the choice is kept");
      assert.deepEqual(
        [...$(".cc-detail-toolbar").querySelectorAll("button, menulist")].map(
          (control) =>
            control.getAttribute("data-center-display") ??
            control.getAttribute("data-center-relation") ??
            (control.id || control.localName),
        ),
        [
          ...["list", "map", "citations", "references", "both"],
          ...["menulist", "menulist", "menulist"],
          "citation-center-paper-info-button",
          "citation-center-refresh-selected",
        ],
        "keys meet the controls as the eye does",
      );
    });

    // Faults: a group torn apart or pushed out of the window; a word cut; lines of
    // uneven height; actions that move to the leading edge; a window that
    // scrolls sideways above the least width of the content.
    it("goes on to further lines group by group, down to 480, in both languages, with larger type and a wider font", async function () {
      for (const language of ["en-US", "zh-CN"]) {
        speak(language);
        await start(open, "both-map");
        const views = ["both-map", "citations"] as const;
        for (const scale of ["1.00", "1.50"]) {
          await type(scale);
          for (const [n, wide] of [false, true].entries()) {
            if (wide) wider();
            // From narrow to wide and back: a line that has gone on comes back.
            const widths = [480, 560, 620, 760];
            for (const width of n ? widths.reverse() : widths) {
              await widen(width);
              const what = `${language} ${scale}${wide ? " wide" : ""} ${width}`;
              const host = $("#citation-center-host");
              assert.isAtMost(host.scrollWidth, host.clientWidth, what);
              for (const view of views) {
                await shows(view);
                assertToolbar(`${what} ${view}`);
                if (view === "citations") assertRows(what);
              }
            }
          }
          for (const style of doc.querySelectorAll("style"))
            if (style.textContent!.includes(WIDE)) style.remove();
        }
        Services.prefs.clearUserPref(FONT_SIZE);
        disposeCitationCenter();
      }
    });

    // Fault: the focus falls to the window when the control that has it is
    // switched off for the time of a read, or when another work opens.
    it("names the open work and keeps the focus where it is, also over a read and another work", async function () {
      await start(open, "references");
      await shows("references");
      const bar = $(".cc-detail-toolbar");
      assert.include(bar.getAttribute("aria-label"), "The open work");
      const refresh = $<HTMLButtonElement>("#citation-center-refresh-selected");
      // Off, but with the focus that it had.
      const reads = () => refresh.getAttribute("aria-disabled") === "true";
      win.document.hasFocus = () => true;
      let release!: () => void;
      held = new Promise((resolve) => (release = resolve));
      try {
        refresh.focus();
        refresh.click();
        await until(() => reads(), "the read runs");
        assert.strictEqual(doc.activeElement, refresh);
      } finally {
        release();
        held = undefined;
      }
      await until(() => !reads(), "the read ends");
      assert.strictEqual(doc.activeElement, refresh);
      const map = viewEntry(doc, "map");
      map.focus();
      await opensLoose();
      assert.strictEqual(doc.activeElement, map);
    });
  });

  describe("Paper Info", function () {
    const says = () =>
      [...card().querySelectorAll<HTMLElement>("[data-map-action-row]")].map(
        (line) => line.dataset.mapActionRow,
      );
    const action = (name: string) =>
      card().querySelector<HTMLButtonElement>(
        `[data-map-focus-action="${name}"]`,
      )!;
    const leadsTo = (name: string) => {
      const launch = Zotero.launchURL;
      let url: string | undefined;
      Zotero.launchURL = (one: string) => void (url = one);
      try {
        action(name).click();
      } finally {
        Zotero.launchURL = launch;
      }
      return url;
    };
    const cited = () =>
      [...card().querySelectorAll(".map-figure")]
        .find((figure) =>
          figure.textContent!.endsWith(getString("map-figure-cited-by")),
        )
        ?.querySelector("strong")!.textContent;

    // Faults: a line that says nothing; a date of a paper that is not
    // monitored; an action that leads nowhere offered.
    it("says of each kind of open work what there is to say", async function () {
      await start();
      await shows("citations");
      info().click();
      const text = card().textContent!;
      assert.include(text, "The open work");
      assert.exists(card().querySelector("h2 i"), "with its markup");
      assert.include(text, "Ada Fixture");
      assert.notInclude(text, "Named", "an editor is no author");
      assert.include(text, "2023-05-01 · Journal of Fixtures");
      assert.include(text, "DOI: 10.1234/tac-1");
      assert.include(text, getString("map-node-monitored"));
      assert.deepEqual(says(), ["location", "links", "monitoring"]);
      const status = getCitationStateItemIndex().get(
        `${open.libraryID}:${open.key}`,
      )!.status!;
      assert.deepEqual(
        [...card().querySelectorAll(".map-card-date")].map(
          ({ textContent }) => textContent,
        ),
        [
          getString("result-baseline-established-at", {
            args: {
              time: new Date(status.initializedAt).toLocaleString(
                Zotero.locale,
              ),
            },
          }),
          getString("result-last-successful-check-at", {
            args: {
              time: new Date(status.lastCheckedAt).toLocaleString(
                Zotero.locale,
              ),
            },
          }),
        ],
      );
      for (const name of ["location", "official", "openalex"])
        assert.isFalse(action(name).disabled, name);

      const other = async (item: Zotero.Item, title: string) => {
        await inThisWindow(item);
        await until(
          () =>
            $(".cc-detail-toolbar").getAttribute("aria-label")!.includes(title),
          title,
        );
        assert.isTrue(card().hidden, "another work closes the card");
        info().click();
        assert.equal(card().getAttribute("aria-label"), title);
        assert.deepEqual(says(), ["location", "links"], title);
        assert.notInclude(card().textContent, getString("map-node-monitored"));
        assert.isFalse(action("location").disabled);
      };
      await other(loose, "Not monitored");
      assert.include(card().textContent, "DOI: 10.1234/tac-loose");
      assert.isFalse(action("official").disabled);
      await other(bare, "Bare");
      assert.notInclude(card().textContent, "DOI");
      assert.isTrue(action("official").disabled);
      assert.isTrue(action("openalex").disabled);
    });

    it("says that a work is not in a library, and in a Map what the star's card says", async function () {
      await start(
        { id: "W9103", title: "Nobody's own", doi: "10.1234/tac-3" },
        "references",
      );
      await until(() => !info().disabled, "the work is open");
      info().click();
      await until(
        () =>
          card().textContent!.includes(
            getString("reference-center-filter-absent"),
          ),
        "it is in no library",
      );
      assert.isTrue(action("location").disabled);
      assert.isFalse(action("openalex").disabled);
      disposeCitationCenter();
      await until(() => win.closed, "the window closes");

      await start(open, "references-map");
      await shows("references-map");
      info().click();
      const lines = () =>
        [...card().children].map((part) =>
          part.textContent!.replace(/\s+/g, " "),
        );
      const mine = lines();
      assert.deepEqual(says(), ["location", "links", "monitoring", "position"]);
      const star = $('#citation-center-map [data-map-core-marker="W9101"]');
      const node =
        doc.querySelector('#citation-center-map [data-map-node="W9101"]') ??
        star;
      node.dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true }));
      const popup = $('#citation-center-map [data-map-card="node"]');
      await until(() => !popup.hidden, "the card of the star");
      assert.isTrue(card().hidden, "one card at a time");
      assert.deepEqual(
        [...popup.children].map((part) =>
          part.textContent!.replace(/\s+/g, " "),
        ),
        mine,
      );
      info().click();
      assert.isFalse(card().hidden);
      await until(() => popup.hidden, "and the other way");
    });

    // Fault: the number of stored relationships, here three, called the count.
    it("says how often the work is cited once OpenAlex's record is read, and nothing before", async function () {
      await start();
      await shows("citations");
      info().click();
      assert.isUndefined(cited(), "the checks have told no total");
      chooseView(doc, "references");
      await shows("references");
      if (card().hidden) info().click();
      await until(() => cited() === "49", "the count of the record");
      chooseView(doc, "references-map");
      await shows("references-map");
      if (card().hidden) info().click();
      assert.equal(cited(), "49", "the same in a Map");
    });

    // Fault: what was read of the work of the old DOI, beside the new one.
    for (const view of ["citations", "references", "references-map"] as const)
      it(`says nothing of the work that an earlier DOI named: ${view}`, async function () {
        const doi = "10.1234/tac-1";
        const old = String(loose.getField("DOI"));
        const name = async (value: string) => {
          loose.setField("DOI", value);
          await loose.saveTx();
        };
        await name(doi);
        try {
          await start(loose, view);
          await shows(view);
          info().click();
          await until(() => cited() === "49", "the record of the first work");
          assert.equal(leadsTo("openalex"), "https://openalex.org/W9101");
          // The next answers wait, so that nothing of the new work is known.
          let release!: () => void;
          held = new Promise((resolve) => (release = resolve));
          try {
            await name("10.1234/tac-3");
            await until(
              () => card().textContent!.includes("DOI: 10.1234/tac-3"),
              "the card names the new DOI",
            );
            assert.isUndefined(cited());
            assert.isTrue(action("openalex").disabled);
            assert.equal(leadsTo("official"), "https://doi.org/10.1234/tac-3");
          } finally {
            release();
            held = undefined;
          }
        } finally {
          await name(old);
        }
      });

    // Fault: the answers for the DOI at the start of a read, called those of a
    // DOI that the item got while they were on their way.
    it("reads again when the DOI changes while its citations are read", async function () {
      const old = String(loose.getField("DOI"));
      const name = async (value: string) => {
        loose.setField("DOI", value);
        await loose.saveTx();
      };
      await name("10.1234/tac-1");
      let release!: () => void;
      held = new Promise((resolve) => (release = resolve));
      try {
        await start(loose);
        await name("10.1234/tac-3");
        release();
        await shows("citations");
        info().click();
        await until(
          () => leadsTo("openalex") === "https://openalex.org/W9103",
          "the page of the present work",
        );
        assert.equal(leadsTo("official"), "https://doi.org/10.1234/tac-3");
        assert.isUndefined(cited(), "its record tells no count");
      } finally {
        release();
        held = undefined;
        await name(old);
      }
    });
    // Faults: a card beside its button or over the edge; one that cannot be
    // read to its end.
    it("lies below its button, 16 from each edge, and scrolls in itself", async function () {
      const long = "Averyveryverylongnameofacollectionwithoutaspace".repeat(3);
      const { name } = collection;
      collection.name = long;
      await collection.saveTx();
      try {
        for (const view of ["citations", "references-map"] as const) {
          await start(open, view);
          await shows(view);
          for (const [width, scale] of [
            [480, "1.50"],
            [760, "1.00"],
          ] as const) {
            await type(scale);
            await widen(width);
            info().click();
            await until(
              () => Math.abs(box(card()).top - box(info()).bottom - 4) < 1,
              `${view}: below its button`,
            );
            const [at, pane] = [box(card()), box(".cc-detail-pane")];
            assert.closeTo(at.width, 344, 1);
            assert.closeTo(pane.right - at.right, 16, 1);
            assert.isAtLeast(at.left - pane.left, 15.5);
            assert.isAtMost(at.bottom, pane.bottom - 15.5);
            assert.isAtMost(card().scrollWidth, card().clientWidth, "wraps");
            win.resizeBy(0, 420 - win.innerHeight);
            await until(
              () =>
                win.innerHeight === 420 &&
                box(card()).bottom <= box(".cc-detail-pane").bottom - 15.5,
              "a low window",
            );
            assert.isAbove(card().scrollHeight, card().clientHeight);
            assert.equal(css(card()).overflowY, "auto");
            win.resizeBy(0, 700 - win.innerHeight);
            await until(() => win.innerHeight === 700, "a high window");
            info().click();
          }
          Services.prefs.clearUserPref(FONT_SIZE);
          disposeCitationCenter();
          await until(() => win.closed, "the window closes");
        }
      } finally {
        collection.name = name;
        await collection.saveTx();
      }
    });

    // Faults: the focus lost with the card, or taken from where the reader put
    // it; a button that looks pressed without its card.
    it("takes the focus from a key and gives it back, and closes for whatever comes next", async function () {
      await start();
      await shows("citations");
      const button = info();
      const isOpen = (shown: boolean) => {
        assert.equal(card().hidden, !shown);
        assert.equal(button.getAttribute("aria-expanded"), String(shown));
      };
      win.document.hasFocus = () => true;
      isOpen(false);
      assert.equal(button.getAttribute("aria-controls"), card().id);
      for (const leave of [escape, () => button.click()]) {
        button.focus();
        button.click();
        isOpen(true);
        assert.strictEqual(doc.activeElement, card(), "a key goes in");
        leave();
        isOpen(false);
        assert.strictEqual(doc.activeElement, button);
      }
      // The pointer leaves the focus where it is.
      const entry = viewEntry(doc, "list");
      entry.focus();
      press(button);
      isOpen(true);
      assert.strictEqual(doc.activeElement, entry);
      press(card().querySelector("h2")!);
      isOpen(true);
      // A press outside closes it and does what it does.
      press(viewEntry(doc, "references"));
      isOpen(false);
      assert.equal(shownView(doc), "references");
      assert.strictEqual(doc.activeElement, entry);
      // The keys leave it.
      button.click();
      action("openalex").focus();
      isOpen(true);
      const { MOVEFOCUS_FORWARD, FLAG_BYKEY } = Services.focus;
      const next = Services.focus.moveFocus(
        win as unknown as mozIDOMWindowProxy,
        action("openalex"),
        MOVEFOCUS_FORWARD!,
        FLAG_BYKEY!,
      );
      isOpen(false);
      assert.strictEqual(doc.activeElement, next, "the focus goes on");
      // Another work: the card goes, the focus stays with the reader.
      button.click();
      isOpen(true);
      const paper = [...doc.querySelectorAll<HTMLElement>(".cc-paper-row")];
      const second = paper.find((one) => one.ariaCurrent !== "true")!;
      win.document.hasFocus = () => true;
      press(second);
      isOpen(false);
      assert.isFalse(button.disabled);
    });

    it("follows the open work while it is open, in its place and with its focus", async function () {
      await start(loose);
      await until(() => !info().disabled, "the work is open");
      win.document.hasFocus = () => true;
      info().click();
      action("official").focus();
      const height = card().scrollHeight;
      assert.isAbove(height, 0);
      try {
        loose.setField("title", "Not monitored, renamed");
        loose.setField("DOI", "10.1234/tac-renamed");
        await loose.saveTx();
        notifyCitationUiChanged(["library-index"] as never);
        await until(
          () => card().textContent!.includes("10.1234/tac-renamed"),
          "the new values",
        );
        assert.include(card().textContent, "Not monitored, renamed");
        assert.equal(info().getAttribute("aria-expanded"), "true");
        assert.strictEqual(doc.activeElement, action("official"));
      } finally {
        loose.setField("title", "Not monitored");
        loose.setField("DOI", "10.1234/tac-loose");
        await loose.saveTx();
      }
    });

    it("names the star in the full view of the Map, whole under the focus, and leaves the full view by Escape", async function () {
      await start(open, "references-map");
      await shows("references-map");
      await widen(480);
      const title = $("#citation-center-map .map-star-title");
      assert.isFalse(visible(title), "the list names it");
      const full = $<HTMLButtonElement>(
        "#citation-center-map [data-map-fullscreen]",
      );
      full.click();
      await until(() => visible(title), "the title in full view");
      assert.equal(title.textContent, "The open work");
      assert.exists(title.querySelector("i"), "with its markup");
      const corner = box("#citation-center-map .map-corner");
      assert.isAtMost(box(title).right, corner.left - 15.5);
      assert.closeTo(
        box(title).left,
        box("#citation-center-map").left + 16,
        1,
        "at the leading end",
      );
      const text = title.querySelector("span")!;
      text.textContent = "A long title of the star ".repeat(20);
      assert.closeTo(box(title).right, corner.left - 16, 1, "to the controls");
      assert.isAbove(text.scrollWidth, text.clientWidth, "one line, cut");
      title.focus();
      assert.isAtMost(text.scrollWidth, text.clientWidth, "whole");
      assert.isAbove(box(text).height, box(title).height);
      escape();
      await until(() => !visible(title), "the full view is left");
    });
  });

  describe("A result", function () {
    // Faults: a state told by its colour alone; a number a screen reader does
    // not get; a count or authors made up where none are known.
    it("has its title with the count at the end, its details, and its states with a dot before the word", async function () {
      await start();
      await shows("citations");
      pick("all");
      const said = (id: string) => ({
        title: row(id).querySelector("h3")!.textContent,
        count: row(id).querySelector(".cc-result-count")?.textContent ?? "",
        details: row(id).querySelector(".cc-card-meta")!.textContent,
        states: [...row(id).querySelectorAll(".cc-state")].map(
          ({ textContent }) => textContent,
        ),
        actions: [...row(id).querySelectorAll("button")].map(
          (button) => button.dataset.cardAction,
        ),
      });
      const place = `${Zotero.Libraries.userLibrary.name} / ${collection.name}`;
      const [unread, read] = [
        getString("result-unread-label"),
        getString("result-read-label"),
      ];
      const about = "2021-11-07 · Journal of Fixtures";
      const cited = (count: number) =>
        getString("map-cited-by", { args: { count } });
      assert.deepEqual(said("W9102"), {
        title: WORKS[1].title,
        count: cited(86),
        details: `Author 1, Author 2 · ${about} · 10.1234/tac-2`,
        states: [unread, place],
        actions: ["read", "show", "open"],
      });
      assert.deepEqual(said("W9103"), {
        title: "Nobody's own",
        count: "",
        details: `${[1, 2, 3, 4, 5, 6].map((n) => `Author ${n}`).join(", ")} et al. · ${about} · 10.1234/tac-3`,
        states: [unread, getString("citation-status-not-in-library")],
        actions: ["read", "add", "open"],
      });
      const old = said("W9104");
      assert.equal(old.count, cited(1234));
      assert.deepEqual(old.states, [read, getString("citation-status-no-doi")]);
      assert.deepEqual(old.actions, ["open"]);
      const weight = (id: string) => css(row(id).querySelector("h3")!);
      assert.equal(weight("W9102").fontWeight, "600");
      assert.equal(weight("W9104").fontWeight, "400");
      for (const state of row("W9102").querySelectorAll(".cc-state")) {
        const dot = state.querySelector(".cc-dot")!;
        assert.equal(dot.getAttribute("aria-hidden"), "true");
        assert.equal(css(dot).backgroundColor, css(state).color);
        assert.isBelow(
          box(dot).right,
          box(dot.nextElementSibling!).left,
          "before its word",
        );
      }
      const { borderBottomWidth, borderTopWidth, borderInlineEndWidth } = css(
        row("W9102"),
      );
      assert.deepEqual(
        [borderBottomWidth, borderTopWidth, borderInlineEndWidth],
        ["1px", "0px", "0px"],
        "a rule below it in place of a frame",
      );
    });

    // Faults: a mark that builds rows anew or moves a column.
    it("keeps its row and every column where they are when it is marked, also in Chinese", async function () {
      for (const language of ["en-US", "zh-CN"]) {
        speak(language);
        await start();
        await shows("citations");
        pick("new");
        const before = rows();
        const own = [
          row("W9102"),
          ...row("W9102").querySelectorAll("h3, .cc-state, button"),
        ];
        const stays = () =>
          assert.deepEqual(
            [
              row("W9102"),
              ...row("W9102").querySelectorAll("h3, .cc-state, button"),
            ],
            own,
            "the marked row and its buttons are the same",
          );
        const places = () =>
          rows().flatMap((one) =>
            [...one.querySelectorAll(".cc-state, .cc-result-column, h3")].map(
              (part) => {
                const { left, top, height } = box(part);
                return [left, top, height].map(Math.round).join();
              },
            ),
          );
        const were = places();
        const button = () =>
          row("W9102").querySelector<HTMLButtonElement>(
            '[data-card-action="read"]',
          )!;
        const word = button().textContent;
        button().click();
        await until(
          () => row("W9102").dataset.readState === "read",
          "the mark is shown",
        );
        assert.notEqual(button().textContent, word);
        stays();
        assert.deepEqual(places(), were, language);
        assert.lengthOf(rows(), before.length);
        assert.strictEqual(rows()[1], before[1], "the others stay as built");
        button().click();
        await until(
          () => row("W9102").dataset.readState === "unread",
          "the mark is taken back",
        );
        stays();
        assert.equal(button().textContent, word);
        assert.deepEqual(places(), were, language);
        disposeCitationCenter();
        await until(() => win.closed, "the window closes");
      }
    });

    // Faults: a title that fits one line when read and needs two when unread;
    // room for it that a screen reader, a search or a copy meets.
    it("keeps the height of a marked row and of its paper on the left at every width, with markup and larger type", async function () {
      const title = "Cr<sup>4+</sup>:YAG in a <i>hexagonal</i> waveguide";
      const words = "Cr4+:YAG in a hexagonal waveguide";
      const plain = String(saved.getField("title"));
      const own = String(open.getField("title"));
      for (const item of [saved, open]) {
        item.setField("title", title);
        await item.saveTx();
      }
      try {
        for (const scale of ["1.00", "1.50"]) {
          await start();
          await shows("citations");
          await type(scale);
          pick("new");
          const mine = () =>
            doc.querySelector<HTMLElement>(
              `[data-citation-center-paper-key="${open.libraryID}:${open.key}"]`,
            )!;
          await until(
            () =>
              row("W9102").querySelector("h3")!.textContent === words && mine(),
            "the titles",
          );
          const style = doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "style",
          );
          doc.documentElement!.append(style);
          const heights = () => {
            const all: string[] = [];
            for (let width = 120; width < 520; width += 6) {
              style.textContent = `.cc-result-head, .cc-paper-row { max-width: ${width}px; }`;
              all.push(
                [row("W9102"), mine()]
                  .map((one) => box(one).height.toFixed(1))
                  .join(),
              );
            }
            style.textContent = "";
            return all;
          };
          const were = heights();
          const mark = async (id: string, state: string) => {
            row(id)
              .querySelector<HTMLElement>('[data-card-action="read"]')!
              .click();
            await until(() => row(id).dataset.readState === state, state);
          };
          await mark("W9102", "read");
          await mark("W9103", "read");
          await until(
            () => mine().dataset.citationCenterReadState === "read",
            "the paper is read",
          );
          assert.deepEqual(heights(), were, `read, type ${scale}`);
          // No text of this window can be selected today. If it could, the
          // hidden copy stays out.
          style.textContent = "window, .cc-paper-row { user-select: text; }";
          for (const one of [row("W9102"), mine()]) {
            const selection = win.getSelection()!;
            selection.selectAllChildren(one);
            const text = selection.toString();
            selection.removeAllRanges();
            assert.equal(text.split(words).length, 2, `copied once: ${text}`);
          }
          style.textContent = "";
          const titles = [
            ...doc.querySelectorAll<HTMLElement>("[data-rich-title]"),
          ].filter((one) => one.textContent === words);
          const seen = titles.filter(
            (one) => css(one).visibility === "visible" && visible(one),
          );
          for (const one of titles)
            assert.equal(
              one.closest('[aria-hidden="true"]') === null,
              seen.includes(one),
              "a screen reader gets what is seen",
            );
          const search = win as unknown as {
            find(text: string, exact: boolean): boolean;
          };
          let found = 0;
          while (found < 20 && search.find(words, true)) found++;
          win.getSelection()!.removeAllRanges();
          assert.equal(found, seen.length, "found once each");
          await mark("W9102", "unread");
          await mark("W9103", "unread");
          assert.deepEqual(heights(), were, `unread again, type ${scale}`);
          disposeCitationCenter();
          await until(() => win.closed, "the window closes");
        }
      } finally {
        for (const [item, value] of [
          [saved, plain],
          [open, own],
        ] as const) {
          item.setField("title", value);
          await item.saveTx();
        }
      }
    });

    // Fault: an entry of the menu that leads to another view, work or window.
    it("opens each of the four views of a reference from its menu Open", async function () {
      for (const view of CENTER_VIEW_CHOICES) {
        await start(open, "references");
        await shows("references");
        row("W9103")
          .querySelector<HTMLElement>('[data-card-action="open"]')!
          .click();
        const entries = [
          ...doc.querySelectorAll("#citation-tracker-location-popup menuitem"),
        ];
        assert.deepEqual(
          entries.map((entry) => entry.getAttribute("label")),
          [
            getString("action-official-page"),
            "OpenAlex",
            ...[
              "citations",
              "citations-map",
              "references",
              "references-map",
            ].map((choice) => centerViewMenuLabel(choice as CenterViewChoice)),
          ],
        );
        entries
          .find(
            (entry) =>
              entry.getAttribute("label") === centerViewMenuLabel(view),
          )!
          .dispatchEvent(new win.Event("command", { bubbles: true }));
        await until(
          () =>
            shownView(doc) === view &&
            $(".cc-detail-toolbar")
              .getAttribute("aria-label")!
              .includes("Nobody's own"),
          `${view} of the reference`,
        );
        assert.equal(
          windows.filter(({ closed }) => !closed).length,
          1,
          "in this window",
        );
        disposeCitationCenter();
        await until(() => win.closed, "the window closes");
      }
    });

    it("can be told apart in forced colours, with what is chosen and where the focus is", async function () {
      await start();
      await shows("citations");
      pick("all");
      const context = win.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      };
      context.forcedColorsOverride = "active";
      await until(
        () => win.matchMedia("(forced-colors)")!.matches,
        "forced colours",
      );
      const color = (name: string) => {
        const probe = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "span",
        ) as HTMLElement;
        probe.style.setProperty("forced-color-adjust", "none");
        probe.style.color = name;
        $("#citation-center-host").append(probe);
        const { color } = css(probe);
        probe.remove();
        return color;
      };
      const [shown, other] = [viewEntry(doc, "list"), viewEntry(doc, "map")];
      assert.equal(css(shown).backgroundColor, color("Highlight"));
      assert.equal(css(shown).color, color("HighlightText"));
      assert.notEqual(css(other).backgroundColor, color("Highlight"));
      const dot = row("W9102").querySelector(".cc-dot")!;
      assert.equal(css(dot).backgroundColor, color("CanvasText"));
      assert.equal(css(row("W9102")).borderBottomColor, color("CanvasText"));
      info().click();
      assert.equal(css(info()).backgroundColor, color("Highlight"));
      assert.equal(css(card()).borderTopColor, color("ButtonBorder"));
      assert.equal(css(card()).backgroundColor, color("Canvas"));
    });
  });

  const under = <T>(element: Element, states: string[], read: () => T): T => {
    const { InspectorUtils: inspector } = win as unknown as {
      InspectorUtils: typeof InspectorUtils;
    };
    for (const state of states) inspector.addPseudoClassLock(element, state);
    try {
      return read();
    } finally {
      for (const state of states)
        inspector.removePseudoClassLock(element, state);
    }
  };
  /** What a named value, or a colour of the system, is where it is painted. */
  const role = (name: string) => {
    const probe = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.color = name.startsWith("--") ? `var(${name}, #010203)` : name;
    $("#citation-center-host").append(probe);
    const { color } = css(probe);
    probe.remove();
    assert.notEqual(color, "rgb(1, 2, 3)", `${name} is defined`);
    return color;
  };
  const forcedColours = async () => {
    (
      win.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      }
    ).forcedColorsOverride = "active";
    await until(
      () => win.matchMedia("(forced-colors)")!.matches,
      "forced colours",
    );
  };

  // The fault of each: the focus on the document, so that the keys lead nowhere.
  describe("The focus of the keys when a read ends", function () {
    let request: typeof Zotero.HTTP.request;
    const refresh = () =>
      $<HTMLButtonElement>("#citation-center-refresh-selected");
    const stopButton = () =>
      [
        ...doc.querySelectorAll<HTMLButtonElement>(".cc-pane-progress button"),
      ].find(visible);
    const foreground = async () => {
      win.focus();
      await until(() => doc.hasFocus(), "the window in front");
    };
    const enter = () => keyboard(win)("Enter", win.KeyEvent.DOM_VK_RETURN);
    const isOn = async (
      target: () => Element | null | undefined,
      what: string,
    ) => {
      const name = (element?: Element | null) =>
        element && `${element.localName}#${element.id} ${element.textContent}`;
      await until(
        () => target() && doc.activeElement === target(),
        `${what}: `,
      ).catch(() =>
        assert.equal(name(doc.activeElement), name(target()), what),
      );
    };
    const off = (button: Element) =>
      (button as HTMLButtonElement).disabled ||
      button.getAttribute("aria-disabled") === "true";

    beforeEach(async function () {
      request = Zotero.HTTP.request;
      clearOpenAlexRequestAdmission();
      await initializeOpenAlexCredential(
        {
          load: async () => "test-api-key",
          save: async () => undefined,
          remove: async () => undefined,
        },
        "",
      );
      // A check of a monitored paper waits as the relationships do.
      Zotero.HTTP.request = ((method: string, url: string, options: object) => {
        // The reporter of the tests uses it too.
        if (!url.startsWith("https://api.openalex.org"))
          return request.call(Zotero.HTTP, method, url, options);
        return new Promise((_resolve, reject) => {
          (
            options as { cancellerReceiver?(cancel: () => void): void }
          ).cancellerReceiver?.(() => reject(new Error("cancelled")));
          void (held ?? Promise.resolve()).then(() => reject({ status: 400 }));
        });
      }) as typeof Zotero.HTTP.request;
    });

    afterEach(function () {
      Zotero.HTTP.request = request;
      clearOpenAlexRequestAdmission();
      clearOpenAlexCredentialCache();
    });

    it("goes in References from Pause to Continue, stays while it reads on, and is on Refresh at the end", async function () {
      await start(open, "references");
      await shows("references");
      await foreground();
      await until(() => !off(refresh()), "Refresh");
      hold();
      refresh().focus();
      enter();
      await until(() => stopButton(), "the read runs");
      assert.strictEqual(doc.activeElement, refresh(), "where it was pressed");
      assert.isTrue(off(refresh()));
      enter();
      assert.exists(stopButton(), "a second press starts nothing");
      stopButton()!.focus();
      enter();
      await isOn(refresh, "after Pause");
      assert.equal(refresh().dataset.referenceRead, "continue");
      assert.isFalse(off(refresh()));
      enter();
      await until(() => stopButton(), "it reads on");
      assert.strictEqual(doc.activeElement, refresh(), "after Continue");
      stopButton()!.focus();
      go();
      await until(() => !stopButton(), "the end");
      await isOn(refresh, "at the end");
      assert.equal(refresh().dataset.referenceRead, "refresh");
      // An error ends it too.
      hold();
      fails = () => true;
      enter();
      await until(() => stopButton(), "once more");
      stopButton()!.focus();
      go();
      await isOn(refresh, "after an error");
    });

    it("goes in Citations from Cancel to Retry or Refresh, and from Retry to Cancel", async function () {
      hold();
      await start(loose);
      await until(() => stopButton(), "the first read");
      await foreground();
      const retry = () =>
        $<HTMLButtonElement>(
          "#citation-center-detail .cc-detail-message button",
        );
      stopButton()!.focus();
      enter();
      await isOn(retry, "there is no list: Retry");
      enter();
      await isOn(stopButton, "it is read again");
      fails = () => true;
      go();
      await isOn(retry, "after an error");
      fails = undefined;
      hold();
      enter();
      await isOn(stopButton, "and again");
      go();
      await until(() => rows().length, "the list");
      await isOn(refresh, "at the end");
      hold();
      enter();
      await until(() => stopButton(), "Refresh");
      assert.strictEqual(doc.activeElement, refresh(), "where it was pressed");
      stopButton()!.focus();
      enter();
      await isOn(refresh, "the list stands: Refresh");
      assert.isFalse(off(refresh()));
      go();
    });

    it("goes from the Cancel of Check All to its button, also when the checks end", async function () {
      await start();
      await shows("citations");
      await foreground();
      const checkAll = () =>
        $<HTMLButtonElement>("#citation-center-refresh-all");
      for (const ends of [false, true]) {
        await until(
          () =>
            !checkAll().disabled && !checkAll().hasAttribute("data-checking"),
          "Check All",
        );
        hold();
        checkAll().focus();
        enter();
        await until(() => stopButton(), "the checks run");
        stopButton()!.focus();
        if (ends) go();
        else enter();
        await isOn(checkAll, ends ? "at the end" : "after Cancel");
        go();
      }
    });

    // Fault: Refresh, the one place it could go to, cannot be used by then.
    it("goes to the chosen view when Check All runs or the paper has gone, and the end of Check All takes it from nobody", async function () {
      const checkAll = () =>
        $<HTMLButtonElement>("#citation-center-refresh-all");
      const checking = () => checkAll().hasAttribute("data-checking");
      const pause = () =>
        [
          ...doc.querySelectorAll<HTMLButtonElement>(
            ".cc-detail-pane .cc-pane-progress button",
          ),
        ].find(visible);
      const chosen = () => viewEntry(doc, "list");
      await start(open, "references");
      await shows("references");
      await foreground();
      await until(() => !off(refresh()) && !checkAll().disabled, "Refresh");
      const places = {
        "the chosen view": chosen,
        "a paper": () => $("#citation-center-paper-list .cc-paper-row"),
        "a result": () => rows()[0].querySelector("button")!,
        Refresh: refresh,
      };
      for (const [name, place] of Object.entries(places)) {
        hold();
        refresh().click();
        await until(pause, `${name}: the read`);
        checkAll().click();
        await until(checking, `${name}: Check All`);
        pause()!.focus();
        enter();
        await isOn(chosen, `${name}: after Pause`);
        assert.isFalse(off(chosen()));
        if (name !== "Refresh") place().focus();
        const was = doc.activeElement;
        assert.strictEqual(was, name === "Refresh" ? chosen() : place(), name);
        go();
        await until(
          () => !checking() && !off(refresh()),
          `${name}: the checks end`,
        );
        await Zotero.Promise.delay(50);
        assert.strictEqual(doc.activeElement, was, `${name}: it stays`);
      }
      // The reader stands on Refresh when the checks begin.
      refresh().focus();
      hold();
      checkAll().click();
      await until(() => off(refresh()), "Refresh cannot be used");
      assert.strictEqual(doc.activeElement, refresh());
      go();
      await until(() => !off(refresh()), "it can be used again");
      assert.strictEqual(doc.activeElement, refresh(), "Refresh keeps it");
      // The paper goes while it is read.
      await opensLoose();
      await until(() => !off(refresh()), "Refresh of the other work");
      hold();
      refresh().click();
      await until(pause, "its read");
      pause()!.focus();
      try {
        loose.deleted = true;
        await loose.saveTx();
        await until(
          () => off(refresh()) || !pause(),
          "the window sees that it has gone",
        );
        if (pause()) enter();
        await until(() => !pause(), "Pause goes");
        await isOn(chosen, "after the paper has gone");
      } finally {
        loose.deleted = false;
        await loose.saveTx();
        go();
      }
    });

    // Real presses of the mouse: on Windows a button takes the focus with them.
    it("shows no ring and scrolls nothing after a press of the mouse, and leaves a focus that the press did not take", async function () {
      const click = (target: Element) => {
        const { left, top, width, height } = box(target);
        for (const type of ["mousedown", "mouseup"])
          win.windowUtils.sendMouseEvent(
            type,
            left + width / 2,
            top + height / 2,
            0,
            1,
            0,
          );
      };
      const ring = () => doc.querySelector(":focus-visible");
      await start(open, "references");
      await shows("references");
      await foreground();
      win.resizeBy(0, 360 - win.innerHeight);
      await until(() => Math.abs(win.innerHeight - 360) < 2, "a low window");
      for (const view of ["references", "both-map"] as const) {
        if (shownView(doc) !== view) chooseView(doc, view);
        for (const takes of [true, false]) {
          const what = `${view}, ${takes ? "takes" : "does not take"} the focus`;
          await until(() => !off(refresh()) && !stopButton(), what);
          const place = viewEntry(doc, "references");
          // By the mouse, so that no ring is there before.
          click(place);
          if (view === "both-map") {
            chooseView(doc, view);
            place.focus();
          }
          assert.strictEqual(doc.activeElement, place, what);
          assert.isNull(ring(), `${what}: before`);
          hold();
          refresh().click();
          await until(stopButton, `${what}: the read`);
          const pane = $(list());
          pane.scrollTop = 40;
          const was = [pane.scrollTop, doc.documentElement!.scrollTop];
          const stop = stopButton()!;
          let pressed = 0;
          stop.addEventListener("mousedown", (event: Event) => {
            pressed++;
            if (!takes) event.preventDefault();
          });
          click(stop);
          assert.equal(pressed, 1, `${what}: the press arrives`);
          await until(() => !stopButton(), `${what}: it stops`);
          await Zotero.Promise.delay(50);
          const active = doc.activeElement!;
          if (takes) {
            assert.notStrictEqual(active, place, what);
            assert.notStrictEqual(active, doc.documentElement, what);
            assert.notStrictEqual(active, doc.body, what);
            assert.isTrue(visible(active), what);
          } else assert.strictEqual(active, place, what);
          assert.isNull(ring(), `${what}: no ring`);
          assert.deepEqual(
            [pane.scrollTop, doc.documentElement!.scrollTop],
            was,
            `${what}: nothing scrolls`,
          );
          go();
          if (off(refresh()) || refresh().dataset.referenceRead !== "refresh")
            await until(() => !off(refresh()), what);
        }
      }
    });

    it("stays where the reader is when the pointer stops a read, and when they have gone on", async function () {
      await start(open, "references");
      await shows("references");
      await foreground();
      for (const view of ["references", "both-map", "citations"] as const) {
        if (view === "citations") await opensLoose();
        if (shownView(doc) !== view) chooseView(doc, view);
        await until(() => !off(refresh()) && !stopButton(), `${view}: Refresh`);
        const place = viewEntry(doc, "map");
        hold();
        refresh().click();
        await until(() => stopButton(), `${view}: the read`);
        place.focus();
        press(stopButton()!);
        await until(() => !stopButton(), `${view}: it stops`);
        go();
        await until(() => !off(refresh()), `${view}: Refresh again`);
        await Zotero.Promise.delay(50);
        assert.strictEqual(doc.activeElement, place, view);
      }
    });

    it("comes back with the window when the read ended behind another one", async function () {
      await start(open, "references");
      await shows("references");
      await foreground();
      await until(() => !off(refresh()), "Refresh");
      hold();
      refresh().click();
      await until(() => stopButton(), "the read runs");
      stopButton()!.focus();
      const { hasFocus } = doc;
      doc.hasFocus = () => false;
      go();
      await until(() => !stopButton() && !off(refresh()), "the end");
      await Zotero.Promise.delay(50);
      assert.notStrictEqual(doc.activeElement, refresh(), "not from behind");
      doc.hasFocus = hasFocus;
      win.dispatchEvent(new win.FocusEvent("focus"));
      await isOn(refresh, "in front again");
    });

    it("goes from a message that is dismissed to the button of its pane", async function () {
      await start(open, "references");
      await shows("references");
      await foreground();
      await until(() => !off(refresh()), "Refresh");
      fails = () => true;
      refresh().click();
      const dismiss = () =>
        $(`#citation-center-references-footer .cc-pane-dismiss`);
      await until(dismiss, "the message");
      dismiss().focus();
      enter();
      await until(() => !dismiss(), "it goes");
      await isOn(refresh, "after ×");
    });

    // Fault: a focus that is still to be passed on when the window ends.
    it("goes nowhere any more once the window has ended, also when it comes to the front", async function () {
      for (const read of [
        "references",
        "citations",
        "both-map",
        "Check All",
      ] as const)
        for (const behind of [false, true]) {
          const what = `${read}, ${behind ? "behind" : "in front"}`;
          if (read === "Check All") {
            await start(open, "references");
            await shows("references");
            await until(() => !off(refresh()), what);
            hold();
            $("#citation-center-refresh-all").click();
          } else {
            hold();
            await start(read === "citations" ? loose : open, read);
          }
          await until(() => stopButton(), `${what}: the read`);
          await foreground();
          const stop = stopButton()!;
          stop.focus();
          assert.strictEqual(doc.activeElement, stop, what);
          if (behind) doc.hasFocus = () => false;
          const moves: string[] = [];
          win.addEventListener("focusin", (event: Event) =>
            moves.push((event.target as Element).id),
          );
          const closing = win;
          let asked = 0;
          const plugin = globals.addon;
          // The read stops, and the window ends before the focus is passed on.
          stop.click();
          disposeCitationCenter();
          Object.defineProperty(globals, "addon", {
            configurable: true,
            get: () => (asked++, plugin),
          });
          try {
            if (behind) {
              doc.hasFocus = () => true;
              await Promise.resolve();
              closing.dispatchEvent(new closing.FocusEvent("focus"));
            }
            go();
            await until(() => closing.closed, "the window is gone");
            await Zotero.Promise.delay(50);
          } finally {
            Object.defineProperty(globals, "addon", {
              configurable: true,
              writable: true,
              value: undefined,
            });
            speak();
          }
          assert.deepEqual(moves, [], what);
          assert.equal(asked, 0, what);
        }
    });
  });

  describe("Over the Map", function () {
    const map = "#citation-center-map";
    const corner = () => $(`${map} .map-corner`);
    const controls = () => [...corner().children] as HTMLElement[];
    const caption = (side: "references" | "citing") =>
      $(`${map} [data-map-side="${side}"]`);
    const graph = () =>
      doc.querySelector(`${map} .map-graph svg`) as unknown as SVGSVGElement;
    const years = () => [...graph().querySelectorAll(".map-ring-label")];
    const footer = () => $("#citation-center-map-footer .cc-pane-footer");
    const full = async (on: boolean) => {
      $(`${map} [data-map-fullscreen]`).click();
      await until(
        () => visible($(`${map} .map-star-title`)) === on,
        `full view ${on}`,
      );
    };

    /** Rules 2, 5 and 9: controls of 28 or more that stand 8 apart, on as many
     * lines as they need, at the trailing edge; below them the two captions on
     * one height, whole and clear of each other. */
    function assertOver(what: string, fullView = false): void {
      const [bar, pane] = [box(corner()), box(`${map} .map-surface`)];
      assert.closeTo(bar.top, pane.top + 8, 0.6, what);
      assert.closeTo(bar.right, pane.right - 16, 0.6, what);
      // The years stand in the middle: the controls keep to their half.
      assert.isAtLeast(bar.left, pane.left + pane.width / 2, what);
      const lines = new Map<number, DOMRect[]>();
      for (const control of controls()) {
        const at = box(control);
        const name = `${what}: ${control.getAttribute("label") ?? control.title}`;
        assert.isAtLeast(at.height, 28, name);
        assert.isAtLeast(at.width, 28, name);
        assert.isAtLeast(at.left, bar.left, name);
        assert.isAtMost(at.right, bar.right, name);
        assert.isAtMost(at.bottom, bar.bottom, name);
        const text = control.querySelector<HTMLElement>(".button-text");
        if (text) assert.isAtMost(text.scrollWidth, text.clientWidth + 1, name);
        const top = Math.round(at.top);
        lines.set(top, [...(lines.get(top) ?? []), at]);
      }
      let above: DOMRect | undefined;
      for (const line of lines.values()) {
        if (above) assert.closeTo(line[0].top - above.bottom, 8, 0.6, what);
        above = line[0];
        for (const [n, at] of line.entries())
          if (n) assert.closeTo(at.left - line[n - 1].right, 8, 0.6, what);
      }
      const [left, right] = (["references", "citing"] as const).map((side) => {
        for (const part of caption(side).children)
          assert.isAtMost(
            part.scrollWidth,
            part.clientWidth + 1,
            `${what}: ${part.textContent}`,
          );
        return box(caption(side));
      });
      assert.closeTo(left.top, right.top, 0.6, `${what}: one height`);
      assert.isAtLeast(left.top, bar.bottom + 4, `${what}: below them`);
      assert.closeTo(left.left, pane.left + 16, 0.6, what);
      assert.closeTo(right.right, pane.right - 16, 0.6, what);
      assert.isAtMost(left.right, right.left, `${what}: beside each other`);
      if (!fullView) return;
      const title = box(`${map} .map-star-title`);
      assert.isAtMost(title.right, bar.left - 15.5, `${what}: the title`);
      assert.isAtMost(title.bottom, left.top, `${what}: the title`);
    }

    // Faults: a caption behind the controls when these take two lines; captions
    // over each other; a control pushed out, cut or too small; the row of the
    // controls over the years in the middle.
    it("stand clear of each other down to 480, in both languages, with larger type and a wider font, in full view too", async function () {
      for (const language of ["en-US", "zh-CN"]) {
        speak(language);
        // The longer captions: one of them says that its read failed.
        fails = ({ kind }) => kind === "citing";
        await start(open, "both-map");
        await shows("both-map");
        await until(
          () => footer().querySelector("[data-pane-status] button"),
          "the read that failed",
        );
        for (const scale of ["1.00", "1.50"]) {
          await type(scale);
          for (const wide of [false, true]) {
            if (wide) wider();
            for (const width of [480, 620, 760, 1000]) {
              await widen(width);
              const what = `${language} ${scale}${wide ? " wide" : ""} ${width}`;
              assertOver(what);
              if (width !== 480) continue;
              await full(true);
              assertOver(`${what}, full view`, true);
              await full(false);
            }
          }
          for (const style of doc.querySelectorAll("style"))
            if (style.textContent!.includes(WIDE)) style.remove();
        }
        Services.prefs.clearUserPref(FONT_SIZE);
        fails = undefined;
        disposeCitationCenter();
      }
    });

    // Faults: an action that only a picture names; a sign that does not load; a
    // ground, state or ring of its own; a ground that the Map shines through
    // where the material is missing.
    it("have sign and word, or a sign with its name, on the ground and with the states of an overlay", async function () {
      await start(open, "both-map");
      await shows("both-map");
      const signs = await Promise.all(
        controls().map(async (control) => {
          const inner = control.shadowRoot ?? control;
          const image = inner.querySelector(".button-icon, [part=icon], img")!;
          const at = box(image);
          assert.closeTo(at.width, 16, 0.1);
          assert.closeTo(at.height, 16, 0.1);
          const address = image.getAttribute("src")!;
          const file = await (await fetch(address)).text();
          assert.include(file, "<svg", address);
          assert.include(
            file,
            "context-fill",
            `${address}: colour of the text`,
          );
          return address;
        }),
      );
      assert.lengthOf(new Set(signs), 5, "each has its own");
      for (const [n, control] of controls().entries())
        if (n < 3) {
          assert.isNotEmpty(control.getAttribute("label"));
          assert.isNotEmpty(control.getAttribute("tooltiptext"));
        } else {
          assert.equal(control.textContent, "");
          assert.isNotEmpty(control.title);
          assert.equal(control.getAttribute("aria-label"), control.title);
        }
      const overlay = (element: Element) => {
        const style = css(element);
        assert.equal(style.backgroundColor, role("--ct-overlay"));
        assert.equal(style.borderTopColor, role("--ct-frame"));
        assert.equal(style.borderTopLeftRadius, "8px");
        assert.notEqual(style.boxShadow, "none");
      };
      overlay(corner());
      // Point 5 of rule 6: both cards of a work.
      overlay(card());
      overlay($(`${map} [data-map-card="node"]`));
      assert.equal(css(footer()).backgroundColor, role("--ct-overlay"));
      for (const control of controls()) {
        assert.equal(css(control).backgroundColor, "rgba(0, 0, 0, 0)");
        const fill = (...states: string[]) =>
          under(control, states, () => css(control).backgroundColor);
        assert.equal(fill(":hover"), role("--ct-pointer"));
        assert.equal(fill(":hover", ":active"), role("--ct-pressed"));
        under(control, [":focus", ":focus-visible"], () => {
          const { outlineStyle, outlineWidth, outlineOffset, outlineColor } =
            css(control);
          assert.deepEqual(
            [outlineStyle, outlineWidth, outlineOffset, outlineColor],
            ["solid", "2px", "2px", role("--ct-focus")],
          );
        });
      }
      Services.prefs.setIntPref("ui.prefersReducedTransparency", 1);
      try {
        await until(
          () => win.matchMedia("(prefers-reduced-transparency)")!.matches,
          "no transparency",
        );
        for (const element of [corner(), footer()])
          assert.equal(
            css(element).backgroundColor,
            role("--ct-overlay-solid"),
          );
      } finally {
        Services.prefs.clearUserPref("ui.prefersReducedTransparency");
      }
      await forcedColours();
      assert.equal(css(corner()).backgroundColor, role("Canvas"));
      assert.equal(css(corner()).borderTopColor, role("ButtonBorder"));
      for (const control of controls())
        assert.equal(css(control).color, role("CanvasText"));
      assert.equal(css(caption("references")).color, role("CanvasText"));
      assert.equal(css(caption("citing")).color, role("CanvasText"));
      assert.equal(css(years()[0]!).fill, role("CanvasText"));
    });

    // Faults: a line painted over a year; a halo that gets thin when the
    // reader zooms out, or that lets the lines shine through; a year over a work.
    it("has the years between the lines and the works, with 2 px of the ground around them at every zoom", async function () {
      await start(open, "both-map");
      await shows("both-map");
      const after = (first: Element, second: Element) =>
        Boolean(
          first.compareDocumentPosition(second) &
          win.Node.DOCUMENT_POSITION_FOLLOWING,
        );
      const look = () => {
        assert.isNotEmpty(years());
        const lines = [...graph().querySelectorAll(".map-edge")].filter(
          (line) => !line.closest(".map-foreground-edges"),
        );
        assert.isNotEmpty(lines);
        const node = graph().querySelector("[data-map-node]")!;
        const scale = graph().getScreenCTM()!.a;
        for (const year of years()) {
          assert.isTrue(lines.every((line) => after(line, year)));
          assert.isTrue(after(year, node), "a year covers no work");
          const { stroke, strokeWidth, paintOrder, pointerEvents } = css(year);
          assert.closeTo(parseFloat(strokeWidth) * scale, 4, 0.1);
          assert.equal(stroke, role("--ct-halo"));
          assert.notMatch(stroke, /rgba|\//, "opaque");
          assert.match(paintOrder, /^stroke/);
          assert.equal(pointerEvents, "none", "a line below can be pointed at");
        }
        return scale;
      };
      const near = look();
      const { left, top, width, height } = graph().getBoundingClientRect();
      for (let n = 0; n < 4; n++)
        graph().dispatchEvent(
          new win.WheelEvent("wheel", {
            deltaY: 240,
            clientX: left + width / 2,
            clientY: top + height / 2,
            bubbles: true,
            cancelable: true,
          }),
        );
      assert.isBelow(look(), near, "zoomed out");
    });

    // Fault: a caption or the legend right on the colour of a work below it.
    it("has 2 px of the ground around its captions and its legend too, whatever lies below", async function () {
      await start(open, "both-map");
      await shows("both-map");
      const texts = [
        ...doc.querySelectorAll<HTMLElement>(
          `${map} [data-map-side] > *, ${map} .map-scale > span:not(.map-scale-bar), ${map} .map-flow-note`,
        ),
      ].filter(visible);
      assert.isAtLeast(texts.length, 7);
      for (const text of texts) {
        const what = text.textContent!;
        const { left, top, width, height } = box(text);
        assert.equal(
          css(text).getPropertyValue("-webkit-text-stroke-width"),
          "4px",
        );
        text.style.setProperty("background", "#0f0", "important");
        const picture = await (
          win.browsingContext as unknown as {
            currentWindowGlobal: {
              drawSnapshot(
                rect: DOMRect,
                scale: number,
                ground: string,
              ): Promise<ImageBitmap>;
            };
          }
        ).currentWindowGlobal.drawSnapshot(
          new win.DOMRect(left, top, width, height),
          2,
          "#0f0",
        );
        text.style.removeProperty("background");
        const canvas = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "canvas",
        ) as HTMLCanvasElement;
        [canvas.width, canvas.height] = [picture.width, picture.height];
        const paper = canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        paper.drawImage(picture, 0, 0);
        const { data } = paper.getImageData(0, 0, canvas.width, canvas.height);
        const at = (x: number, y: number) =>
          [0, 1, 2].map((part) => data[4 * (y * canvas.width + x) + part]);
        const like = (one: number[], other: number[], by: number) =>
          one.every((value, part) => Math.abs(value - other[part]) <= by);
        const colour = css(text.querySelector("span") ?? text)
          .color.match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number);
        let ink = 0;
        let bare = 0;
        // Two pixels of the picture are one of the window. The outline and the
        // letter on it can lie half a pixel apart, so it looks 1 px away.
        for (let y = 3; y < canvas.height - 3; y++)
          for (let x = 3; x < canvas.width - 3; x++) {
            if (!like(at(x, y), colour, 24)) continue;
            ink++;
            if (
              [
                [2, 0],
                [-2, 0],
                [0, 2],
                [0, -2],
              ].some(([dx, dy]) => like(at(x + dx, y + dy), [0, 255, 0], 60))
            )
              bare++;
          }
        assert.isAbove(ink, 20, `${what}: its strokes are found`);
        // The outline of the small dot of an "i" is not quite closed.
        assert.isBelow(bare / ink, 0.02, `${what}: ${bare} of ${ink}`);
      }
    });

    // Faults: a state in the colour of the relation; a relation that turns
    // amber; the row at the foot without the colour, or its button beside it.
    it("say in amber what stopped, in the caption and at the foot, and leave the relation its colour", async function () {
      fails = ({ kind }) => kind === "citing";
      await start(open, "both-map");
      await shows("both-map");
      const status = () =>
        footer().querySelector<HTMLElement>(".cc-pane-status");
      await until(() => status()?.querySelector("button"), "Continue");
      const [title, dot, state] =
        caption("citing").querySelectorAll("strong > span");
      assert.equal(
        `${title.textContent}${dot.textContent}${state.textContent}`,
        `${title.textContent} · ${getString("map-side-failed")}`,
      );
      assert.equal(css(state).color, role("--ct-amber"));
      assert.equal(css(title).color, role("--map-side-down"));
      assert.isBelow(box(state).right, box(title).left, "the arrow points out");
      const other = caption("references").querySelector("strong")!;
      assert.equal(css(other).color, role("--map-side-up"));
      assert.equal(css(status()!.firstElementChild!).color, role("--ct-amber"));
      fails = undefined;
      status()!.querySelector("button")!.click();
      await until(() => !status(), "everything is read");
      assert.lengthOf(caption("citing").querySelectorAll("strong > span"), 1);
    });

    // Faults: rows of three builds; a text that is cut; the scale of the Map
    // under the footer; a Map that jumps when the footer comes.
    it("has one build for all rows at the foot, which lift the scale and move no work", async function () {
      await start(open, "both-map");
      await shows("both-map");
      await until(() => footer().hidden, "everything is read");
      const places = () => [
        graph().getAttribute("viewBox"),
        ...[...graph().querySelectorAll("[data-map-node]")].map((node) =>
          node.getAttribute("transform"),
        ),
        box(`${map} .map-surface`).height,
      ];
      const were = places();
      const scale = `${map} .map-scale`;
      const clear = () => {
        assert.isAtMost(
          box(scale).bottom,
          (footer().hidden
            ? box(`${map} .map-surface`).bottom
            : box(footer()).top) - 7.5,
        );
        assert.isAtMost(box(`${map} .map-flow-note`).bottom, box(scale).top);
      };
      clear();
      const look = (row: HTMLElement) => {
        const { minHeight, fontSize, lineHeight } = css(row);
        const text = row.querySelector<HTMLElement>(".cc-pane-text")!;
        assert.isAtMost(text.scrollWidth, text.clientWidth + 1, "whole");
        const buttons = [...row.querySelectorAll("button")];
        const last = box(buttons.at(-1)!);
        assert.closeTo(last.right, box(footer()).right - 16, 0.6);
        assert.closeTo(box(text).left, box(footer()).left + 16, 0.6);
        assert.isAtLeast(last.height, 28);
        assert.isAtLeast(last.width, 28);
        for (const button of buttons)
          assert.equal(css(button).color, role("--ct-text"));
        return [minHeight, fontSize, lineHeight].join();
      };
      await widen(480);
      const narrow = places();
      const looks: string[] = [];
      hold();
      fails = () => true;
      $("#citation-center-refresh-selected").click();
      const progress = `#citation-center-map-footer .cc-pane-progress`;
      await until(() => visible($(progress)), "the read");
      await until(() => box(scale).bottom <= box(footer()).top, "it is lifted");
      clear();
      looks.push(look($(progress)));
      // Fault: the bar of the system, green in the light tone.
      const bar = $(`${progress} progress`);
      assert.equal(css(bar).appearance, "none");
      assert.include(
        win.getComputedStyle(bar, "::-moz-progress-bar")!.backgroundImage,
        role("--ct-main"),
      );
      go();
      const row = (kind: string) =>
        footer().querySelector<HTMLElement>(`.cc-pane-${kind}`);
      await until(
        () => row("status")?.querySelector("button") && row("message"),
        "what stopped, and why",
      );
      looks.push(look(row("status")!), look(row("message")!));
      assert.lengthOf(new Set(looks), 1, looks.join(" | "));
      await until(() => box(scale).bottom <= box(footer()).top, "still lifted");
      clear();
      assert.deepEqual(places(), narrow, "the works stand where they stood");
      assert.lengthOf(were, narrow.length);
      fails = undefined;
      row("status")!.querySelector("button")!.click();
    });
  });

  // Faults: a last row that cannot be scrolled out from under the footer, and
  // one that moves when the footer comes.
  it("leaves the last row of a list clear of the read at its foot, which moves nothing", async function () {
    await start(open, "references");
    for (const view of ["references", "citations"] as const) {
      if (view === "citations") await opensLoose();
      await shows(view);
      win.resizeBy(0, 360 - win.innerHeight);
      await until(() => Math.abs(win.innerHeight - 360) < 2, "a low window");
      const refresh = $<HTMLButtonElement>("#citation-center-refresh-selected");
      await until(() => !refresh.disabled, "Refresh");
      const pane = $(list());
      const foot = () =>
        [...doc.querySelectorAll(".cc-detail-pane .cc-pane-footer")].find(
          visible,
        )!;
      await until(() => !foot(), "the notices have gone");
      assert.isAbove(pane.scrollHeight, pane.clientHeight);
      pane.scrollTop = pane.scrollHeight;
      const place = () => [
        pane.scrollTop,
        pane.scrollHeight,
        box(rows().at(-1)!).bottom,
      ];
      const was = place();
      hold();
      refresh.click();
      await until(foot, "the read, at the foot");
      assert.deepEqual(place(), was, view);
      assert.isAtMost(box(rows().at(-1)!).bottom, box(foot()).top + 0.6, view);
      go();
    }
  });

  // Fault: room for one row only, while a condition and an error last together.
  it("leaves the last row of a list clear of the two rows that can last at its foot, in both languages and with larger type", async function () {
    const sizes: string[] = [];
    for (const language of ["en-US", "zh-CN"]) {
      speak(language);
      await start(open, "references");
      await shows("references");
      const foot = paneFooterFor($("#citation-center-references"))!;
      const errors = [
        "authentication",
        "rate-limit",
        "not-found",
        "network",
        "server",
        "response",
        "unexpected",
      ].map((name) => getString(`openalex-error-${name}` as never));
      errors.push(getString("reference-center-capacity"));
      for (const scale of ["1.00", "1.50"]) {
        await type(scale);
        for (const width of [480, 1000]) {
          await widen(width);
          const pane = $(list());
          const above = doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "div",
          ) as HTMLElement;
          above.style.height = `${pane.clientHeight}px`;
          pane.prepend(above);
          for (const text of errors) {
            const what = `${language} ${scale} ${width} ${text}`;
            pane.scrollTop = pane.scrollHeight;
            const place = () => [
              pane.scrollTop,
              pane.scrollHeight,
              box(rows().at(-1)!).bottom,
            ];
            const was = place();
            foot.setStatus(
              "index-error",
              getString("reference-center-index-failed"),
              {
                label: getString("reference-center-retry-local"),
                run: () => {},
              },
            );
            foot.announce("read-error", { text, sticky: true });
            assert.lengthOf(
              foot.element.querySelectorAll(
                ".cc-pane-status, .cc-pane-message",
              ),
              2,
            );
            assert.deepEqual(place(), was, what);
            const { top, height } = box(foot.element);
            const under = box(rows().at(-1)!).bottom - top;
            sizes.push(`${under.toFixed(1)} of ${height.toFixed(1)}: ${what}`);
            foot.setStatus("index-error", null);
            foot.announce("read-error", null);
          }
          above.remove();
        }
      }
      Services.prefs.clearUserPref(FONT_SIZE);
      disposeCitationCenter();
    }
    assert.deepEqual(
      sizes.filter((line) => parseFloat(line) > 0.6),
      [],
    );
  });

  describe("Its end", function () {
    // Faults: the end waits for `unload`; a part of it is left out, or runs twice.
    for (const view of ["citations", "references", "both-map"] as const)
      it(`is complete when the call returns, before the window unloads, and comes once: ${view}`, async function () {
        const log: string[] = [];
        const consumer = CitationUiConsumer.prototype as unknown as {
          close(): void;
          deliver(): Promise<void>;
        };
        const { close, deliver } = consumer;
        let waiting = 0;
        try {
          consumer.close = function () {
            log.push("unsubscribed");
            close.call(this);
          };
          consumer.deliver = async function () {
            waiting++;
            try {
              await deliver.call(this);
            } finally {
              waiting--;
              log.push("released");
            }
          };
          hold();
          await start(view === "citations" ? loose : open, view);
          await until(() => signals.some(({ aborted }) => !aborted), "a read");
          // In a minimized window a change waits, and only the end ends that.
          Object.defineProperty(win, "windowState", {
            configurable: true,
            value: win.STATE_MINIMIZED,
          });
          notifyCitationUiChanged({ kind: "citations" });
          await until(() => waiting, "the change waits");
          await Zotero.Promise.delay(50);
          assert.equal(waiting, 1, "the change waits");
          log.length = 0;
          const running = signals.filter(({ aborted }) => !aborted);
          for (const signal of running)
            signal.addEventListener("abort", () => log.push("aborted"));
          const closing = win;
          const remove = closing.removeEventListener;
          closing.removeEventListener = function (
            this: Window,
            ...args: Parameters<typeof remove>
          ) {
            if (args[0] === "sizemodechange") log.push(args[0]);
            return remove.apply(this, args);
          } as typeof remove;
          closing.addEventListener("unload", () => log.push("unload"));
          disposeCitationCenter();
          const expected = [
            ...running.map(() => "aborted"),
            "sizemodechange",
            // The window's changes and those of the index of its references.
            "unsubscribed",
            "unsubscribed",
          ];
          assert.sameMembers(log, expected, "when the call returns");
          for (let n = 0; waiting && n < 50; n++) await Promise.resolve();
          assert.equal(waiting, 0, "no change waits any more");
          expected.push("released");
          assert.sameMembers(log, expected, "before the window unloads");
          await until(() => closing.closed, "the window is gone");
          await until(() => log.includes("unload"), "it unloads");
          go();
          await Zotero.Promise.delay(100);
          assert.sameMembers(log, [...expected, "unload"], "once");
        } finally {
          Object.assign(consumer, { close, deliver });
        }
      });

    // Fault: the window goes on until `unload`, which comes after the plugin has gone: a
    // change of the style, an answer or the scan of the library still reaches it.
    for (const view of [...CENTER_VIEW_CHOICES, "both-map"] as const)
      for (const stage of ["opening", "reading", "shown"] as const)
        it(`is the call that closes it: ${view}, ${stage}`, async function () {
          const MOTION = "ui.prefersReducedMotion";
          const later: string[] = [];
          let answer = () => {};
          try {
            if (stage === "reading")
              held = new Promise((resolve) => (answer = resolve));
            if (stage === "opening") {
              if (view === "citations")
                void showCitationCenter({ focusedItem: open });
              else openCenterPaper(open, view);
              await until(() => windows.length, "a window");
              win = windows[0];
            } else {
              await start(open, view);
              if (stage === "shown") await shows(view);
              const still = win.matchMedia("(prefers-reduced-motion: reduce)")!;
              Services.prefs.setIntPref(MOTION, still.matches ? 0 : 1);
              const { matches } = still;
              await until(() => still.matches !== matches, "the motion");
            }
            let gone = false;
            win.addEventListener("unload", () => (gone = true));
            Services.prefs.clearUserPref(MOTION);
            disposeCitationCenter();
            const plugin = globals.addon;
            Object.defineProperty(globals, "addon", {
              configurable: true,
              get() {
                later.push(new Error().stack!);
                return plugin;
              },
            });
            answer();
            await until(() => gone && win.closed, "the window is gone");
            await Zotero.Promise.delay(100);
          } finally {
            answer();
            held = undefined;
            Services.prefs.clearUserPref(MOTION);
            Object.defineProperty(globals, "addon", {
              configurable: true,
              writable: true,
              value: undefined,
            });
            speak();
          }
          assert.deepEqual(later, [], "nothing of it asks for the plugin");
        });
  });
});
