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
import {
  CENTER_VIEW_CHOICES,
  centerViewMenuLabel,
  type CenterViewChoice,
} from "../src/modules/citationCenterView";
import {
  initializeMonitoringState,
  setPapersMonitored,
} from "../src/modules/monitoringState";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { openCenterPaper, openWorkView } from "../src/modules/referenceCenter";
import { RelationshipService } from "../src/modules/relationshipService";
import {
  disposeCitationCenter,
  openCitationCenterReferences,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { getString } from "../src/utils/locale";
import { clearPref } from "../src/utils/prefs";
import { chooseView, shownView, viewEntry } from "./centerToolbar";
import { pluginInstance } from "./pluginInstance";

/** The toolbar, the card of the open work and the rows of the results in the
 * real window: rules 2 to 5, 9 and 11 of doc/design/MAIN_WINDOW_DESIGN.md.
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
  let collection: Zotero.Collection;
  /** Monitored; saved, and cited by the open work; not monitored; without a DOI. */
  let open: Zotero.Item, saved: Zotero.Item;
  let loose: Zotero.Item, bare: Zotero.Item;
  let win: Window, doc: Document;

  before(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    initializeLocalCitationLibraryIndex();
    service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        await held;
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
          WORKS.find(({ id, doi }) => id === value || doi === value) ??
            WORKS[0],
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
      win.document.hasFocus = () => true;
      let release!: () => void;
      held = new Promise((resolve) => (release = resolve));
      try {
        refresh.focus();
        refresh.click();
        await until(() => refresh.disabled, "the read runs");
      } finally {
        release();
        held = undefined;
      }
      await until(() => !refresh.disabled, "the read ends");
      assert.strictEqual(doc.activeElement, refresh);
      const map = viewEntry(doc, "map");
      map.focus();
      await inThisWindow(loose);
      await until(
        () => bar.getAttribute("aria-label")!.includes("Not monitored"),
        "the other work is named",
      );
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
});
