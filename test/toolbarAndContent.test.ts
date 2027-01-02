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
import { citationImportOperations } from "../src/modules/citationImportOperations";
import {
  CENTER_VIEW_CHOICES,
  centerViewMenuLabel,
  type CenterViewChoice,
} from "../src/modules/citationCenterView";
import { setPapersMonitored } from "../src/modules/monitoringState";
import {
  CitationGraphSvg,
  GraphRenderingLimit,
} from "../src/modules/citationGraphSvg";
import { clearOpenAlexRequestAdmission } from "../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../src/modules/openAlexCredentialStore";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { paneFooterFor } from "../src/modules/paneFooter";
import { openAlexPage } from "../src/modules/citationIdentifiers";
import { workCardElement, workCardParts } from "../src/modules/workCard";
import { resultRow } from "../src/modules/resultRow";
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
import { checkSurfaceContrast } from "./surfaceContrast";
import {
  center,
  checkPaint,
  checkSurfaceHoles,
  checkSurfaceMasks,
  clickAt,
  gutter,
  hasMaterial,
  position,
  stableTransmission,
  surfaceGround,
  surfaceValue,
  type SurfaceLayer,
  watchLayoutFrames,
} from "./surfacePixels";
import {
  cleanupRuntime,
  itemPath,
  startEmptyStore,
  unreadWorks,
} from "./trackerStore/fixtures";
import { forgetWindowSize } from "./settingsPage";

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
  /** Its landing page: its own, none, or this address. */
  landingPage?: boolean | string;
  id: string;
  title: string;
  doi?: string;
  authors?: number;
  citedBy?: number;
  year?: number;
  day?: string;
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
  { id: "W9195", title: "" },
  { id: "W9196", title: "Library copy", doi: "10.1234/tac-2" },
  { id: "W9197", title: "Outside", doi: "10.1234/tac-7", landingPage: false },
  { id: "W9198", title: "Stored DOI" },
  { id: "W9199", title: "Pages", doi: "10.1234/tac-9" },
  {
    id: "W9191",
    title: "An address of no use",
    doi: "10.1234/tac(91)#a?b",
    landingPage: "http://localhost/paper",
  },
  { id: "W9192", title: "A page without a DOI" },
  { id: "W9193", title: "Neither", landingPage: false },
  { id: "W9194", title: "Both", doi: "10.1234/tac-94" },
];
/** What a work cites, and what cites it. */
const LISTS: Record<string, string[]> = {
  W9101: ["W9102", "W9103", "W9104"],
  W9199: ["W9191", "W9192", "W9193", "W9194"],
};
const remote = ({
  landingPage = true,
  id,
  title,
  doi,
  authors = 2,
  citedBy,
  year = 2021,
  day = "11-07",
}: Remote) => ({
  id: `https://openalex.org/${id}`,
  title,
  doi: doi ? `https://doi.org/${doi}` : null,
  publication_date: `${year}-${day}`,
  referenced_works: [...(LISTS[id] ?? [])],
  authorships: Array.from({ length: authors }, (_, n) => ({
    author: { display_name: `Author ${n + 1}` },
  })),
  primary_location: {
    landing_page_url:
      landingPage === true ? `https://example.org/${id}` : landingPage || null,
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
  /** Whether OpenAlex has no list of references for a work. */
  let listless = false;
  /** More works in each list of the open work, with every count of citations. */
  let crowd = 0;
  /** How often each of the crowd is cited; without it they differ. */
  let cites: number | undefined;
  /** Their day in each year; late in December they stand lowest. */
  let day: string | undefined;
  const crowded = (first: number) =>
    Array.from({ length: crowd }, (_, n) => `W${first + n}`);
  let collection: Zotero.Collection;
  /** Monitored; saved, and cited by the open work; not monitored; without a DOI. */
  let open: Zotero.Item, saved: Zotero.Item;
  let loose: Zotero.Item, bare: Zotero.Item;
  let runtime: Awaited<ReturnType<typeof startEmptyStore>>;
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
          remote(
            WORKS.find((work) => work.id === id) ?? {
              id,
              title: id,
              citedBy: cites ?? Math.round(1.12 ** (Number(id.slice(-2)) || 0)),
              year: 2021 - (Number(id.slice(-2)) % 14),
              day,
            },
          );
        if (query.kind === "batch") return { results: query.ids.map(known) };
        if (query.kind === "citing")
          return {
            results: [
              ...(LISTS[query.id] ?? LISTS.W9101),
              ...crowded(20_000),
            ].map(known),
            meta: { count: 3 + crowd, next_cursor: null },
          };
        const { value } = query.target;
        const work = remote(
          WORKS.find(({ id, doi }) => id === value || doi === value) ?? {
            ...WORKS[0],
            doi: value,
          },
        );
        if (work.referenced_works.length)
          work.referenced_works.push(...crowded(30_000));
        return listless ? { ...work, referenced_works: null } : work;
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
    runtime = await startEmptyStore();
    await recordCitationCoverageSuccess(open, "W9101");
    await recordCitationCoverageSuccess(saved, "W9102");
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
          totalCount: works.length,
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
    await cleanupRuntime();
    Object.assign(globals, previous);
  });

  /** The two new works are unread again, also when a case that marks them breaks off. */
  beforeEach(async function () {
    forgetWindowSize();
    const news = ["W9102", "W9103"];
    const unread = await unreadWorks(runtime, open);
    for (const work of news.filter((one) => !unread.includes(one)))
      await runtime.mark({ paper: itemPath(open), work, read: false });
    assert.deepEqual(await unreadWorks(runtime, open), news);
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
    listless = false;
    crowd = 0;
    day = undefined;
    cites = undefined;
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
    return width > 0 && height > 0 && css(element).visibility === "visible";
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
  /** The lines that the word of a button of a row takes. */
  const lines = (button: Element) => {
    const word = button.querySelector("[data-row-label]")!;
    return Math.round(box(word).height / parseFloat(css(word).lineHeight));
  };
  const rect = (element: Element) => {
    const { left, right, top, bottom, width, height } = box(element);
    return { left, right, top, bottom, width, height };
  };

  /** Whether the columns of the list do not fit on one line. */
  const tooWide = () =>
    [...$(list()).previousElementSibling!.children]
      .filter((column) => css(column).display !== "none")
      .reduce((sum, column) => sum + box(column).width + 12, -12) >
    box(".cc-detail-pane").width - 23 + 0.1;

  /** The lines of a row below its title, from the authors to the place. What only a
   * screen reader hears is none. */
  const linesOf = (one: Element) =>
    [...one.querySelectorAll(".cc-state")].filter(
      (line) => box(line.parentElement!).width > 1,
    );

  /** Rules 4 and 9: the actions last, the first below the title, whole ones on the
   * next line where one line cannot hold them, and nothing cut. While all columns
   * of the list fit on one line, rows with the same actions share them; else each
   * button has its own width, and only the mark that of its widest word. */
  function assertRows(what: string): "shared" | "own" {
    const ruler = $(list()).previousElementSibling!;
    const columnsOfAll = [...ruler.children].filter(
      (column) => css(column).display !== "none",
    );
    const widths = new Map(
      columnsOfAll.map((column) => [
        column.getAttribute("data-column"),
        box(column).width,
      ]),
    );
    assert.equal(
      widths.has("read"),
      Boolean(doc.querySelector(`${list()} [data-column="read"]`)),
      `${what}: marks only where a list has unread states`,
    );
    const own = tooWide();
    assert.equal($(list()).hasAttribute("data-own-widths"), own, what);
    const lefts = new Map<string, number>();
    const same = (name: string, left: number, place: string) => {
      if (!lefts.has(name)) lefts.set(name, left);
      assert.closeTo(left, lefts.get(name)!, 0.6, place);
    };
    assert.isAbove(rows().length, 1, what);
    for (const one of rows()) {
      const place = `${what}: ${one.dataset.citationResultEntryId}`;
      const { left, right, top, bottom, height } = box(one);
      assert.isAtLeast(height, 56, place);
      assert.closeTo(left, box(".cc-detail-pane").left, 0.6, place);
      assert.closeTo(right, box(".cc-detail-pane").right, 0.6, place);
      for (const part of [
        ...one.querySelectorAll("h3, .cc-result-count, .cc-card-meta, button"),
        ...linesOf(one),
      ]) {
        // The padding of the first button hangs out, short of the edge.
        assert.isAtLeast(
          box(part).left,
          left + (part.localName === "button" ? 6.5 : 15.5),
          place,
        );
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
      assert.closeTo(box(one.firstElementChild!).top - top, 12, 0.6, place);
      assert.closeTo(bottom - 1 - box(actions).bottom, 8, 0.6, place);
      // One kind to a line, the place on its own; signs in one column, words at one
      // edge, below the title, in one size and at one pitch.
      let below = box(one.firstElementChild!).bottom + 4;
      const text = css(one.querySelector("button")!).fontSize;
      for (const line of linesOf(one)) {
        const words = line.lastElementChild!;
        const sign = line.firstElementChild!;
        assert.isNotEmpty(words.textContent, place);
        assert.isAtMost(line.scrollWidth, line.clientWidth + 1, place);
        if (!one.querySelector(".cc-card-versions, .reference-muted"))
          assert.closeTo(box(line).top, below, 0.6, place);
        assert.closeTo(box(sign).left, left + 16, 0.6, place);
        assert.closeTo(box(words).left, left + 40, 0.6, place);
        assert.closeTo(
          box(sign).top + box(sign).height / 2,
          box(line).top + parseFloat(css(line).lineHeight) / 2,
          0.6,
          `${place}: level with its first line`,
        );
        assert.equal(css(words).fontSize, text, place);
        assert.closeTo(
          parseFloat(css(line).lineHeight),
          (parseFloat(text) * 22) / 13,
          0.1,
          place,
        );
        below = box(line).bottom;
      }
      const where = status.querySelector("[data-reference-membership]");
      if (where)
        assert.strictEqual(
          linesOf(one).at(-1),
          where,
          `${place}: the place is the last line`,
        );
      else
        assert.notExists(
          one.querySelector('[data-sign="doi"]'),
          `${place}: only a work without a DOI has no place`,
        );
      for (const label of actions.querySelectorAll(
        "button:first-child [data-row-label]",
      ))
        if (box(label.closest(".cc-result-column")!).left < left + 8)
          assert.closeTo(box(label).left, left + 40, 0.6, place);
      assert.strictEqual(one.lastElementChild, actions, `${place}: the last`);
      assert.closeTo(box(actions).top - box(status).bottom, 4, 0.6, place);
      assert.closeTo(box(status).left, left + 16, 0.6, place);
      assert.closeTo(box(status).right, right - 16, 0.6, `${place}: whole`);
      const cells = [...actions.children].filter(
        (cell) => cell.childElementCount,
      );
      const names = cells.map((cell) => cell.getAttribute("data-column")!);
      const columns = cells.map(box);
      columns.forEach((column, n) => {
        const keeps = !own || names[n] === "read";
        assert.closeTo(
          column.width,
          keeps
            ? widths.get(names[n])!
            : Math.max(...[...cells[n].children].map((one) => box(one).width)),
          0.6,
          `${place}: ${names[n]}, ${keeps ? "the shared" : "its own"} width`,
        );
        if (!own) same(`${names[n]} of ${names}`, column.left, place);
        const before = columns[n - 1];
        if (!before) assert.closeTo(column.left, left + 7, 0.6, place);
        else if (before.right + 12 + column.width <= right - 16 + 0.5) {
          assert.closeTo(column.left - before.right, 12, 0.6, place);
          assert.closeTo(column.top, before.top, 0.6, `${place}, one line`);
        } else {
          assert.closeTo(column.left, columns[0].left, 0.6, place);
          assert.isAtLeast(column.top, before.bottom, `${place}, next line`);
        }
      });
      assert.closeTo(
        box(actions.querySelector("button > *")!).left,
        box(one.querySelector("h3")!).left,
        0.6,
        `${place}: below the title`,
      );
      for (const button of actions.querySelectorAll("button")) {
        assert.isAtLeast(box(button).height, 28, place);
        assert.equal(lines(button), 1, `${place}: ${button.textContent}`);
      }
    }
    return own ? "own" : "shared";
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
        const why = $(".cc-switch .cc-hint");
        assert.isFalse(visible(why), "no words beside it");
        for (const state of [":hover", ":focus-visible"])
          assert.equal(
            under(both, [state], () => visible(why)),
            !map,
            `the reason, ${state}`,
          );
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
          "citation-center-refresh-again",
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
                if (view === "citations") {
                  // A new list is measured with its first frame.
                  await until(
                    () =>
                      $(list()).hasAttribute("data-own-widths") === tooWide(),
                    `${what}: the columns`,
                  );
                  assertRows(what);
                }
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
                { dateStyle: "medium", timeStyle: "short" },
              ),
            },
          }),
          getString("result-last-successful-check-at", {
            args: {
              time: new Date(status.lastCheckedAt).toLocaleString(
                Zotero.locale,
                { dateStyle: "medium", timeStyle: "short" },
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

    it("shows No DOI over the citations of a reference", async function () {
      await start(open, "references");
      await shows("references");
      row("W9104")
        .querySelector<HTMLElement>('[data-card-action="views"]')!
        .click();
      [...doc.querySelectorAll("#zotero-craft-location-popup menuitem")]
        .find(
          (entry) =>
            entry.getAttribute("label") === centerViewMenuLabel("citations"),
        )!
        .dispatchEvent(new win.Event("command", { bubbles: true }));
      await until(
        () => shownView(doc) === "citations" && row("W9102"),
        "the citations of the reference",
      );
      info().click();
      assert.include(card().textContent, "Without a DOI");
      assert.equal(
        card().querySelector(".map-card-nowhere")?.textContent,
        getString("citation-status-no-doi"),
      );
    });

    const citationInfo = async (id: string, doi?: string) => {
      const work = WORKS.find((one) => one.id === id)!;
      await start({ id, title: work.title, doi });
      await shows("citations");
      info().click();
    };

    it("cuts the results under Paper Info for a work opened from a result", async function () {
      await start(open, "references");
      await shows("references");
      row("W9104")
        .querySelector<HTMLElement>('[data-card-action="views"]')!
        .click();
      [...doc.querySelectorAll("#zotero-craft-location-popup menuitem")]
        .find(
          (entry) =>
            entry.getAttribute("label") === centerViewMenuLabel("citations"),
        )!
        .dispatchEvent(new win.Event("command", { bubbles: true }));
      await until(
        () => shownView(doc) === "citations" && row("W9102"),
        "the result's citations",
      );
      info().click();
      const paper = card();
      await until(() => visible(paper), "the result's card");
      assert.equal(paper.getAttribute("aria-label"), "Without a DOI");
      await checkPaint(win, paper, hasMaterial(win));
    });

    it("puts the id first under an untitled work without a DOI", async function () {
      await citationInfo("W9195");
      assert.notExists(
        card().querySelector(".map-card-nowhere .cc-state-sign"),
      );
      assert.equal(
        card().querySelector("h2")?.textContent,
        getString("result-untitled-work"),
      );
      assert.equal(
        card().querySelector(".cc-detail-sub")?.textContent,
        "W9195",
      );
      const mark = card().querySelector(
        '.cc-detail-sub > [data-sign="openalex"]',
      )!;
      assert.include(css(mark).backgroundImage, "/openalex.svg");
      assert.equal(css(mark).width, "16px");
      assert.include(["rgb(0, 0, 0)", "rgb(255, 255, 255)"], css(mark).fill);
      assert.equal(
        card().querySelector(".map-card-nowhere")?.textContent,
        getString("citation-status-no-doi"),
      );
    });

    it("finds the library copy by the DOI read with citations", async function () {
      await citationInfo("W9196");
      await until(
        () => card().textContent!.includes("DOI: 10.1234/tac-2"),
        "the DOI",
      );
      checkSign(
        card().querySelector('.cc-detail-sub > [data-sign="doi"]')!,
        "doi",
        16,
        16,
      );
      assert.equal(action("location").dataset.mapDetailAction, "location");
      assert.isFalse(action("location").disabled);
    });

    it("opens the DOI address once for a work outside the library", async function () {
      await citationInfo("W9197");
      assert.equal(leadsTo("official"), "https://doi.org/10.1234/tac-7");
    });

    it("keeps the stored DOI when the answer lacks one", async function () {
      await citationInfo("W9198", "https://doi.org/10.1234/tac-8");
      assert.include(card().textContent, "DOI: 10.1234/tac-8");
    });

    for (const language of ["en-US", "zh-CN"]) {
      it(`groups the count over the List and Map and explains a missing DOI in Paper Info (${language})`, async function () {
        speak(language);
        await start(open, "references");
        await shows("references");
        row("W9104")
          .querySelector<HTMLElement>('[data-card-action="views"]')!
          .click();
        [...doc.querySelectorAll("#zotero-craft-location-popup menuitem")]
          .find(
            (entry) =>
              entry.getAttribute("label") === centerViewMenuLabel("references"),
          )!
          .dispatchEvent(new win.Event("command", { bubbles: true }));
        await until(
          () =>
            $(".cc-detail-toolbar")
              .getAttribute("aria-label")
              ?.includes("Without a DOI") &&
            $("#citation-center-refresh-selected").dataset.referenceRead ===
              "refresh",
          "the reference is read",
        );
        info().click();
        await until(
          () => card().querySelector(".map-figure-value"),
          "the count over the list",
        );
        assert.equal(cited(), (1234).toLocaleString(language));
        assert.equal(
          card().querySelector(".map-card-nowhere")?.textContent,
          getString("citation-status-no-doi"),
        );
        disposeCitationCenter();
        await until(() => win.closed, "the window closes");
        await start(open, "references-map");
        await shows("references-map");
        $('#citation-center-map [data-map-node="W9104"]').dispatchEvent(
          new win.MouseEvent("contextmenu", { bubbles: true }),
        );
        const popup = $('#citation-center-map [data-map-card="node"]');
        await until(
          () => popup.getAttribute("aria-label") === "Without a DOI",
          "the card over the map",
        );
        assert.equal(
          popup.querySelector(".map-figure-value")?.textContent,
          (1234).toLocaleString(language),
        );
      });
    }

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
      // Point 9: the first of the three places adds it.
      const add = action("location");
      assert.isFalse(add.disabled);
      assert.equal(add.dataset.mapDetailAction, "add");
      assert.equal(
        add.textContent,
        getString("citation-action-add-to-library"),
      );
      assert.include(add.querySelector("img")!.src, "/plus.svg");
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

    // Fault: a count that stays that of the last check beside OpenAlex's record.
    it("says how often the work is cited by the last check, and by OpenAlex's record once that is read", async function () {
      await start();
      await shows("citations");
      info().click();
      assert.equal(cited(), "3", "the total of the last check");
      chooseView(doc, "references");
      await shows("references");
      if (card().hidden) info().click();
      await until(() => cited() === "49", "the count of the record");
      chooseView(doc, "references-map");
      await shows("references-map");
      if (card().hidden) info().click();
      assert.equal(cited(), "49", "the same in a Map");
    });

    // Fault: a list called the previous one, or that of the old DOI, over a
    // pane that never had one; a button named that cannot be pressed.
    it("speaks of an earlier reference list only where there is one", async function () {
      const old = String(loose.getField("DOI"));
      const name = async (value: string) => {
        loose.setField("DOI", value);
        await loose.saveTx();
      };
      const foot = "#citation-center-references-footer";
      // The rows of the footer that are there now; a message goes by itself.
      const says = async (key: Parameters<typeof getString>[0]) => {
        const told = new Set<string>();
        await until(() => {
          const text = $(`${foot} .cc-pane-footer`)?.textContent ?? "";
          told.add(text);
          return text.includes(getString(key));
        }, key).catch(() =>
          assert.fail(`${key} is not told, but: ${[...told].join(" | ")}`),
        );
      };
      const button = () =>
        $<HTMLButtonElement>("#citation-center-refresh-selected");
      const pauses = () =>
        $<HTMLButtonElement>(`${foot} .cc-pane-progress button`).click();
      await name("10.1234/tac-1");
      try {
        hold();
        await start(loose, "references");
        await says("reference-center-progress-list");
        pauses();
        await says("reference-center-state-stopped");
        await name("10.1234/tac-3");
        await says("reference-center-stale-unread");
        assert.isFalse(button().disabled);
        assert.equal(
          button().textContent,
          getString("reference-center-reload"),
        );
        await name("");
        await says("reference-center-no-doi");
        assert.isTrue(button().disabled);
        await name("10.1234/tac-1");
        await until(() => !button().disabled, "Read Again");
        go();
        button().click();
        await shows("references");
        const { length } = rows();
        hold();
        await until(() => !button().disabled, "Refresh");
        button().click();
        await says("reference-center-progress-refresh");
        pauses();
        await says("reference-center-state-interrupted");
        await name("10.1234/tac-3");
        await says("reference-center-stale");
        assert.lengthOf(rows(), length, "the earlier list is there");
        // OpenAlex knows this work, and no list of it.
        go();
        listless = true;
        await inThisWindow(saved);
        await says("reference-center-state-unavailable");
        hold();
        button().click();
        await says("reference-center-progress-list");
        pauses();
        await says("reference-center-state-stopped");
      } finally {
        go();
        await name(old);
      }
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
    // Faults: a card at the side, over the toolbar or over the edge; one as high
    // as the pane, or that cannot be read to its end.
    it("lies in the middle of the content below the toolbar, 640 wide, 16 from each edge, and scrolls in itself", async function () {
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
            const middle = (what: string) => {
              const [at, pane] = [box(card()), box(".cc-detail-pane")];
              const top = box(".cc-detail-toolbar").bottom;
              const name = `${view} ${width}, ${what}`;
              assert.closeTo(at.width, Math.min(640, pane.width - 32), 1, name);
              assert.closeTo(at.left - pane.left, pane.right - at.right, 1);
              assert.closeTo(at.top - top, pane.bottom - at.bottom, 1, name);
              assert.isAtLeast(at.top - top, 15.5, name);
            };
            middle("at its height");
            assert.isAtMost(card().scrollWidth, card().clientWidth, "wraps");
            win.resizeBy(0, 420 - win.innerHeight);
            await until(
              () =>
                win.innerHeight === 420 &&
                box(card()).bottom <= box(".cc-detail-pane").bottom - 15.5,
              "a low window",
            );
            middle("in a low window");
            assert.isAbove(card().scrollHeight, card().clientHeight);
            assert.equal(css(card()).overflowY, "auto");
            // High enough also for the wider letters of Linux, which wrap more.
            win.resizeBy(0, 1700 - win.innerHeight);
            await until(() => win.innerHeight === 1700, "a high window");
            await until(
              () => card().scrollHeight <= card().clientHeight,
              "as high as its content",
            );
            middle("in a high window");
            const room = box(".cc-detail-pane").bottom - box(card()).bottom;
            assert.isAbove(room, 20, "no higher than its content");
            win.resizeBy(0, 700 - win.innerHeight);
            await until(() => win.innerHeight === 700, "a window as before");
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

    // Faults: a row broken by a narrow card; a dimmed Map; a Map that the wheel
    // moves under the card.
    for (const language of ["en-US", "zh-CN"])
      it(`has its place, its buttons and each date on one line, and leaves the Map as it is (${language})`, async function () {
        speak(language);
        await start(open, "references-map");
        await shows("references-map");
        await widen(760);
        info().click();
        const line = (part: Element) =>
          Math.round(box(part).height / parseFloat(css(part).lineHeight));
        const parts = [
          ...card().querySelectorAll("[data-map-location], .map-card-date"),
        ];
        assert.lengthOf(parts, 3);
        for (const part of parts)
          assert.equal(line(part), 1, part.textContent!);
        const tops = ["location", "official", "openalex"].map(
          (name) => box(action(name)).top,
        );
        assert.deepEqual(tops, Array(3).fill(tops[0]), "the three buttons");
        assert.isFalse(visible($("#citation-center-map .map-scrim")));
        const svg = $("#citation-center-map svg");
        const wheel = (element: Element) => {
          const { left, top } = box(element);
          element.dispatchEvent(
            new win.WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              clientX: left + 40,
              clientY: top + 40,
              deltaY: 120,
            }),
          );
        };
        const view = () => svg.getAttribute("viewBox");
        const was = view();
        wheel(card().querySelector("h2")!);
        await Zotero.Promise.delay(120);
        assert.equal(view(), was, "the wheel over the card");
        wheel(svg);
        await until(() => view() !== was, "the wheel over the Map");
        assert.isFalse(card().hidden);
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
        const first = card().querySelector("button:not(:disabled)");
        assert.strictEqual(doc.activeElement, first, "a key goes in");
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
      $<HTMLButtonElement>("#citation-center-filter-all").click();
      const paper = [...doc.querySelectorAll<HTMLElement>(".cc-paper-row")];
      const second = paper.find((one) => one.ariaCurrent !== "true")!;
      win.document.hasFocus = () => true;
      press(second);
      isOpen(false);
      assert.isFalse(button.disabled);
    });

    // Faults: a card that its own menu closes; one that stays in the full view.
    it("stays while its own menu is open, and closes for the full view of a Map", async function () {
      const second = new Zotero.Collection({
        libraryID: open.libraryID,
        name: "A second place",
      } as never);
      await second.saveTx();
      const were = open.getCollections();
      try {
        open.setCollections([...were, second.id]);
        await open.saveTx();
        await start(open, "references-map");
        await shows("references-map");
        win.document.hasFocus = () => true;
        press(info());
        const places = action("location");
        assert.equal(places.getAttribute("aria-haspopup"), "menu");
        press(places);
        const entry = () =>
          doc.querySelector<HTMLElement>(
            "#zotero-craft-location-popup menuitem",
          );
        await until(entry, "the menu of the places");
        press(entry()!.parentElement!);
        card().dispatchEvent(
          new win.FocusEvent("focusout", { relatedTarget: entry() }),
        );
        assert.isFalse(card().hidden, "its own menu");
        entry()!.closest("menupopup")!.remove();
        $("#citation-center-map [data-map-fullscreen]").click();
        assert.isTrue(card().hidden, "the full view");
        assert.equal(info().getAttribute("aria-expanded"), "false");
      } finally {
        open.setCollections(were);
        await open.saveTx();
        await second.eraseTx();
      }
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

  function checkSign(sign: Element, file: string, width = 14, height = 14) {
    assert.equal(sign.getAttribute("aria-hidden"), "true", file);
    assert.include(css(sign).backgroundImage, "/" + file + ".svg", file);
    assert.equal(css(sign).fill, css(sign.parentElement!).color, file);
    assert.equal(css(sign).width, width + "px", file);
    assert.equal(css(sign).height, height + "px", file);
  }

  /** A work that was saved and deleted, or an old one that is in a library. */
  function setAsideRow(why: "saved" | "old") {
    const place = (
      why === "saved"
        ? {
            kind: "absent",
            former: true,
            text: getString("citation-status-former"),
            title: getString("citation-status-former-title"),
          }
        : { kind: "local", text: LONG_PATH }
    ) as { kind: "absent" | "local"; text: string };
    return ztoolkit.UI.createElement(
      doc,
      "article",
      resultRow(
        {
          title: "Set aside",
          authors: [],
          published: "",
          doi: "",
          read: {
            unread: false,
            ...(why === "old" ? { stateLabel: oldWork() } : {}),
          },
          place: { ...place, actions: [] },
          pages: { official: null, openAlex: null },
        },
        {},
      ),
    ) as HTMLElement;
  }
  const LONG_PATH =
    "A Group with a Long Name / To Read for the Review of Crystals and Ceramics / Later";
  const oldWork = () =>
    getString("result-old-work", {
      args: { published: "2015", found: "2026" },
    });

  describe("A result", function () {
    it("keeps each sign beside its first line in both tones, in rows and cards", async function () {
      await start();
      await shows("citations");
      pick("all");
      press(row("W9103").querySelector('[data-card-action="read"]')!);
      await until(
        () => row("W9103").dataset.readState === "read",
        "marked read",
      );
      const tone = "browser.theme.toolbar-theme";
      const [saved, old] = [setAsideRow("saved"), setAsideRow("old")];
      const panel = workCardElement(doc);
      panel.hidden = false;
      panel.style.width = "310px";
      const path = "Library / " + "A long collection / ".repeat(10);
      const destination = {
        libraryID: 1,
        libraryName: "Library",
        itemIDs: [1],
        label: path,
      };
      panel.append(
        ...workCardParts(
          doc,
          {
            title: "A card",
            authors: ["Ada Fixture"],
            published: "2023-05-01",
            doi: "10.1234/test",
            figures: [],
            states: [
              { kind: "monitored", text: "Monitored" },
              { kind: "unknown", text: "Unresolved" },
              { kind: "unread", text: "Unread" },
            ],
            membership: "local",
            destinations: [destination],
            locations: () => [destination],
            feedback: () => null,
            landingPage: "",
            openAlexId: "W9102",
            monitoring: [],
          },
          () =>
            doc.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "button",
            ) as HTMLButtonElement,
          () => {},
        ),
      );
      row("W9104").after(saved, old);
      $("#citation-center-host").append(panel);
      try {
        for (const dark of [false, true]) {
          Services.prefs.setIntPref(tone, dark ? 0 : 1);
          await until(
            () =>
              win.matchMedia("(prefers-color-scheme: dark)")!.matches === dark,
            "the tone",
          );
          for (const [id, file, colour] of [
            ["W9102", "mail-unread-filled", "green"],
            ["W9103", "mail-read", "text-secondary"],
          ] as const) {
            const sign = row(id).querySelector(
              '[data-column="read"] .cc-sign',
            )!;
            assert.include(css(sign).backgroundImage, `/${file}.svg`);
            assert.equal(css(sign).fill, role("--ct-" + colour, row(id)), file);
            // Also while the mark is written, or cannot be: it is still unread.
            const button = sign.closest("button") as HTMLButtonElement;
            button.disabled = true;
            assert.equal(css(sign).fill, role("--ct-" + colour, row(id)), file);
            button.disabled = false;
            assert.equal(css(sign).width, "16px");
            assert.equal(css(sign).height, "16px");
          }
          for (const [root, selector, file, colour] of [
            ...(["authors", "published", "doi"] as const).map(
              (file) =>
                [
                  row("W9102"),
                  `.cc-card-meta > :has(> [data-sign="${file}"])`,
                  file,
                  "text-secondary",
                ] as const,
            ),
            [row("W9102"), "[data-reference-membership]", "library", "blue"],
            [
              row("W9103"),
              "[data-reference-membership]",
              "not-in-library",
              "text-secondary",
            ],
            [old, ".cc-result-read .cc-state", "history", "text-secondary"],
            [
              saved,
              "[data-former-place]",
              "removed-from-library",
              "text-secondary",
            ],
            [panel, '[data-map-state="monitored"]', "document-sign", "teal"],
            [panel, '[data-map-state="unknown"]', "question-circle", "amber"],
            [panel, '[data-map-state="unread"]', "mail-unread-filled", "green"],
            [panel, "[data-map-location]", "library", "blue"],
            ...(["authors", "published"] as const).map(
              (file) =>
                [
                  panel,
                  `.cc-detail-sub:has(> [data-sign="${file}"])`,
                  file,
                  "text-secondary",
                ] as const,
            ),
            [panel, '.cc-detail-sub:has(> [data-sign="doi"])', "doi", "blue"],
          ] as const) {
            const state = root.querySelector(selector)!;
            const sign = state.querySelector(".cc-state-sign")!;
            const inLine = root !== panel || state.matches(".cc-detail-sub");
            const height = inLine ? 16 : 14;
            checkSign(sign, file, height, height);
            if (file === "document-sign")
              assert.include(css(sign).backgroundImage, "/preview-show.svg");
            assert.equal(css(state).color, role("--ct-" + colour, root), file);
            const word = state.lastElementChild!;
            assert.isBelow(box(sign).right, box(word).left, file);
            assert.closeTo(
              box(sign).top + height / 2,
              box(word).top + parseFloat(css(word).lineHeight) / 2,
              1,
              file,
            );
            if (file === "library" && root === panel) {
              assert.equal(word.textContent, path);
              assert.isAbove(
                box(word).height,
                parseFloat(css(word).lineHeight),
              );
              assert.isAtMost(word.scrollWidth, word.clientWidth + 1);
            }
          }
        }
      } finally {
        Services.prefs.clearUserPref(tone);
        panel.remove();
        saved.remove();
        old.remove();
      }
    });

    it("shows the monitored and unread signs on the Map's own card", async function () {
      await start(open, "citations-map");
      await shows("citations-map");
      const node = () => $('#citation-center-map [data-map-node="W9102"]');
      await until(
        () =>
          node()
            ?.getAttribute("aria-label")
            ?.includes(getString("result-new-citation-label")),
        "the Map has read the marks",
      );
      node().dispatchEvent(
        new win.MouseEvent("contextmenu", { bubbles: true }),
      );
      const popup = $('#citation-center-map [data-map-card="node"]');
      await until(
        () => visible(popup) && popup.querySelector("[data-map-state]"),
        "the Map card",
      );
      for (const [state, file] of [
        ["monitored", "document-sign"],
        ["unread", "mail-unread-filled"],
      ]) {
        const sign = popup.querySelector(
          `[data-map-state="${state}"] .cc-state-sign`,
        )!;
        assert.isTrue(visible(sign), state);
        checkSign(sign, file);
      }
      checkSign(
        popup.querySelector("[data-map-location] .cc-state-sign")!,
        "library",
      );
      checkSign(popup.querySelector('[data-sign="doi"]')!, "doi", 16, 16);
    });

    it("loads every row and card sign with the word's fill", async function () {
      await start();
      // The house and the eye come from Zotero's skin.
      for (const file of ["library", "preview-show"]) {
        const image = new win.Image();
        image.src = `chrome://zotero/skin/16/universal/${file}.svg`;
        await image.decode();
        assert.isAbove(image.naturalWidth, 0, file);
      }
      for (const file of [
        "mail-read",
        "mail-unread-filled",
        "authors",
        "published",
        "history",
        "not-in-library",
        "removed-from-library",
        "question-circle",
        "doi",
        "document-sign",
      ]) {
        const url = new win.URL(`icons/${file}.svg`, doc.baseURI).href;
        const source = await Zotero.File.getContentsFromURLAsync(url);
        const svg = new win.DOMParser().parseFromString(
          source,
          "image/svg+xml",
        );
        assert.equal(svg.documentElement.localName, "svg", file);
        // Black and white inside a mask only cut holes in the visible paint.
        for (const mask of svg.querySelectorAll("mask")) mask.remove();
        assert.isNull(svg.querySelector("style, [style]"), file);
        assert.equal(svg.documentElement.getAttribute("fill"), "none", file);
        assert.exists(
          svg.querySelector('[fill="context-fill"], [stroke="context-fill"]'),
          file,
        );
        for (const part of svg.querySelectorAll("[fill], [stroke]"))
          for (const paint of ["fill", "stroke"])
            if (part.hasAttribute(paint))
              assert.oneOf(
                part.getAttribute(paint),
                ["none", "context-fill"],
                file,
              );
      }
    });

    it("keeps the dates of an old work on one line before a long path, and shortens only the former place, at 480 in both languages", async function () {
      for (const language of ["en-US", "zh-CN"]) {
        speak(language);
        await start();
        await shows("citations");
        pick("all");
        await type("1.50");
        wider();
        await widen(480);
        const [saved, old] = (["saved", "old"] as const).map((why) => {
          const extra = setAsideRow(why);
          extra.dataset.citationResultEntryId = why;
          row("W9104").after(extra);
          return extra;
        });
        const line = (element: Element) => parseFloat(css(element).lineHeight);

        // The dates stand whole on one line; the path wraps for itself.
        const dates = old.querySelector(".cc-result-read .cc-state > * + *")!;
        const path = old.querySelector(
          "[data-reference-membership] > :last-child",
        )!;
        assert.equal(dates.textContent, oldWork());
        assert.closeTo(box(dates).height, line(dates), 1);
        assert.isAtMost(dates.scrollWidth, dates.clientWidth + 1);
        assert.isAtMost(box(dates).bottom, box(path).top + 0.5, "its own line");
        assert.equal(path.textContent, LONG_PATH);
        assert.isAbove(box(path).height, 1.5 * line(path));
        assert.isAtMost(path.scrollWidth, path.clientWidth + 1);
        assert.isAtMost(box(path).right, box(old).right - 15.5);
        assert.isAtMost(
          box(path).bottom,
          box(old.querySelector(".cc-card-actions")!).top + 0.5,
        );

        const place = saved.querySelector("[data-former-place]")!;
        const words = place.lastElementChild!;
        assert.equal(words.textContent, getString("citation-status-former"));
        assert.include(place.getAttribute("title"), words.textContent!);
        assert.equal(css(words).textOverflow, "ellipsis");
        assert.equal(css(words).overflowX, "hidden");
        assert.closeTo(box(words).height, line(words), 1);
        assertRows(language);
        // Also exercise the cut when even the shorter translation cannot fit, in
        // the narrow glyphs of a computer without Chinese fonts, too.
        saved.style.width = "140px";
        assert.isAbove(words.scrollWidth, words.clientWidth);
        assert.isAtMost(box(words).right, box(saved).right - 15);
        for (const state of [
          place,
          dates.parentElement!,
          path.parentElement!,
        ]) {
          const sign = state.firstElementChild!;
          assert.closeTo(
            box(sign).top + 8,
            box(state).top + line(state) / 2,
            1,
          );
          assert.isBelow(box(sign).right, box(state.lastElementChild!).left);
        }
        saved.remove();
        old.remove();
        disposeCitationCenter();
        await until(() => win.closed, "the window closes");
      }
    });

    // Faults: a state told by its colour alone; a number a screen reader does
    // not get; a count or authors made up where none are known.
    it("has its title with the count at the end, its details, and its states with a sign before the word", async function () {
      await start();
      await shows("citations");
      pick("all");
      const said = (id: string) => ({
        title: row(id).querySelector("h3")!.textContent,
        count: row(id).querySelector(".cc-result-count")?.textContent ?? "",
        details: [...row(id).querySelectorAll(".cc-card-meta > span")].map(
          (line) => line.textContent,
        ),
        states: [...row(id).querySelectorAll(".cc-card-status .cc-state")].map(
          ({ textContent }) => textContent,
        ),
        seen: linesOf(row(id)).map(
          (line) => line.lastElementChild!.textContent,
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
        details: ["Author 1, Author 2", about, "DOI: 10.1234/tac-2"],
        states: [unread, place],
        // Unread is said by the sign of the mark and heard; "DOI: " is only heard.
        seen: ["Author 1, Author 2", about, "10.1234/tac-2", place],
        actions: ["read", "show", "official", "openalex"],
      });
      assert.deepEqual(said("W9103"), {
        title: "Nobody's own",
        count: "",
        details: [
          `${[1, 2, 3, 4, 5, 6].map((n) => `Author ${n}`).join(", ")} et al.`,
          about,
          "DOI: 10.1234/tac-3",
        ],
        states: [unread, getString("citation-status-not-in-library")],
        seen: [
          `${[1, 2, 3, 4, 5, 6].map((n) => `Author ${n}`).join(", ")} et al.`,
          about,
          "10.1234/tac-3",
          getString("citation-status-not-in-library"),
        ],
        actions: ["read", "add", "official", "openalex"],
      });
      const old = said("W9104");
      assert.equal(old.count, cited(1234));
      // Without a DOI there is a line neither for it nor for the place.
      assert.deepEqual(old.states, [read]);
      assert.deepEqual(old.seen, ["Author 1, Author 2", about]);
      assert.deepEqual(old.actions, ["official", "openalex"]);
      const weight = (id: string) => css(row(id).querySelector("h3")!);
      assert.equal(weight("W9102").fontWeight, "600");
      assert.equal(weight("W9104").fontWeight, "400");
      checkSign(
        row("W9102").querySelector(
          "[data-reference-membership] .cc-state-sign",
        )!,
        "library",
        16,
        16,
      );
      const { borderBottomWidth, borderTopWidth, borderInlineEndWidth } = css(
        row("W9102"),
      );
      assert.deepEqual(
        [borderBottomWidth, borderTopWidth, borderInlineEndWidth],
        ["1px", "0px", "0px"],
        "a rule below it in place of a frame",
      );
    });

    // Faults: a path without its sign, as beside the results; one that takes a second
    // line or pushes the sign out; a sign that a screen reader or the name of the row says.
    it("has the sign of the library before the path of a paper in the list", async function () {
      await start(open, "citations");
      $<HTMLButtonElement>("#citation-center-filter-all").click();
      const paper = $<HTMLElement>("#citation-center-paper-list .cc-paper-row");
      const place = paper.querySelector<HTMLElement>(".cc-paper-loc")!;
      const [sign, path] = place.children as unknown as HTMLElement[];
      checkSign(sign, "library");
      // Both are grey (the user, 2026-12-30): the place is no state to look for.
      paper.setAttribute("aria-current", "false");
      const grey = doc.createElement("i") as HTMLElement;
      paper.after(grey);
      grey.style.color = "var(--ct-text-secondary)";
      for (const color of [css(sign).fill, css(path).color])
        assert.equal(color, css(grey).color);
      grey.remove();
      assert.include(path.textContent!, "My Library");
      assert.equal(place.textContent, path.textContent);
      assert.include(paper.ariaLabel!, `, ${path.textContent}`);
      const height = paper.getBoundingClientRect().height;
      path.textContent = LONG_PATH.repeat(4);
      assert.equal(paper.getBoundingClientRect().height, height, "one line");
      assert.isAbove(path.scrollWidth, path.clientWidth, "it is cut");
      const at = (node: Element) => node.getBoundingClientRect();
      assert.equal(at(sign).width, 14);
      assert.isAtLeast(at(path).left, at(sign).right);
      assert.isAtMost(at(path).right, at(paper).right);
    });

    // Faults: actions beside the state or at the trailing edge; a column that
    // another word moves; a button torn or cut where a whole one could go on.
    it("has its actions last, at the leading edge, in columns that go on whole, in both lists and languages", async function () {
      for (const language of ["en-US", "zh-CN"])
        for (const view of ["citations", "references"] as const) {
          speak(language);
          await start(open, view);
          await shows(view);
          if (view === "citations") pick("all");
          const what = `${language} ${view}`;
          for (const scale of ["1.00", "1.50"]) {
            await type(scale);
            for (const width of [480, 760]) {
              await widen(width);
              assertRows(`${what} ${scale} ${width}`);
            }
          }
          // Narrower than any pane: only here a button is wider than its row.
          // The widest must have more than one word, whatever the letters: without
          // Chinese ones the single word OpenAlex can be wider than all others.
          for (const word of doc.querySelectorAll(
            `${list()} [data-card-action="official"] [data-row-label]`,
          ))
            word.textContent = Array(3).fill(word.textContent).join(" ");
          const whole = new Map(
            [...doc.querySelectorAll(`${list()} .cc-result-column`)].map(
              (column) => [column, box(column).width],
            ),
          );
          const style = doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "style",
          );
          doc.documentElement!.append(style);
          let torn = 0;
          // The last one is a little too narrow for the widest.
          const buttons = [...whole.keys()].flatMap((column) => [
            ...column.querySelectorAll("button"),
          ]);
          const widest = Math.max(
            ...buttons.map((button) => box(button).width),
          );
          const narrow = Math.round(widest) + 12;
          for (const width of [420, 260, narrow]) {
            style.textContent = `.cc-card { width: ${width}px; }`;
            for (const [column, alone] of whole) {
              const button = column.querySelector("button");
              if (!button) continue;
              const place = `${what} ${width}: ${button.textContent}`;
              const { right } = box(column.closest(".cc-card")!);
              assert.isAtMost(box(button).right, right - 15.5, place);
              assert.isAtMost(button.scrollWidth, button.clientWidth, place);
              if (alone <= width - 23) assert.equal(lines(button), 1, place);
              else if (lines(button) > 1) torn++;
            }
          }
          assert.isAbove(torn, 0, `${what}: a wider one wraps`);
          disposeCitationCenter();
          await until(() => win.closed, "the window closes");
        }
    });

    // Faults: a page that a work does not have offered, or gone from its place;
    // another sign in the card than in the row; the mark in a colour of ours.
    it("opens the pages of its work, each with its sign, and greys the one it does not have", async function () {
      const { launchURL } = Zotero;
      const launched: string[] = [];
      Zotero.launchURL = (url: string) => void launched.push(url);
      const tone = "browser.theme.toolbar-theme";
      try {
        for (const view of ["citations", "references"] as const) {
          await start({ id: "W9199", title: "Pages" }, view);
          await until(() => rows().length === 4, `what ${view} shows`);
          assertRows(view);
          const button = (id: string, name: string) =>
            row(id).querySelector<HTMLButtonElement>(
              `[data-card-action="${name}"]`,
            )!;
          for (const id of LISTS.W9199)
            for (const name of ["official", "openalex"])
              button(id, name).click();
          assert.deepEqual(
            launched.splice(0),
            [
              "https://doi.org/10.1234/tac(91)%23a%3Fb",
              "https://openalex.org/W9191",
              "https://example.org/W9192",
              "https://openalex.org/W9192",
              "https://openalex.org/W9193",
              "https://example.org/W9194",
              "https://openalex.org/W9194",
            ],
            "its page, or the whole DOI where the address is of no use",
          );
          assert.equal(
            button("W9191", "official").textContent,
            getString("action-official-page"),
          );
          assert.equal(button("W9191", "openalex").textContent, "OpenAlex");
          const greyed = button("W9193", "official");
          assert.isTrue(greyed.disabled, "no page and no DOI");
          assert.isTrue(visible(greyed));
          assert.closeTo(
            box(greyed).left,
            box(button("W9192", "official")).left,
            0.6,
          );
          assert.isFalse(button("W9193", "openalex").disabled);

          info().click();
          for (const dark of [false, true]) {
            Services.prefs.setIntPref(tone, dark ? 0 : 1);
            await until(
              () =>
                win.matchMedia("(prefers-color-scheme: dark)")!.matches ===
                dark,
              "the tone",
            );
            for (const [name, file] of [
              ["official", "/globe.svg"],
              ["openalex", "/icons/openalex.svg"],
            ]) {
              const sign = button("W9191", name).querySelector(".cc-sign")!;
              const inCard = card().querySelector<HTMLImageElement>(
                `[data-map-focus-action="${name}"] img`,
              )!;
              assert.include(css(sign).backgroundImage, file);
              assert.include(inCard.src, file);
              await until(() => inCard.naturalWidth, `${file} is there`);
              if (name === "openalex")
                for (const one of [sign, inCard])
                  // The colours follow the tone a moment later.
                  await until(
                    () =>
                      css(one).fill ===
                      (dark ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)"),
                    "its own two versions",
                  );
            }
          }
          Services.prefs.clearUserPref(tone);
          disposeCitationCenter();
          await until(() => win.closed, "the window closes");
        }
        // The card of a work, over the Map and as Paper Info.
        const leads = [
          ["W9191", "https://doi.org/10.1234/tac(91)%23a%3Fb"],
          ["W9192", "https://example.org/W9192"],
          ["W9193", null],
        ] as const;
        const opens = (one: Element, official: string | null, what: string) => {
          const page = one.querySelector<HTMLButtonElement>(
            '[data-map-focus-action="official"]',
          )!;
          assert.equal(page.disabled, !official, what);
          page.click();
          assert.deepEqual(
            launched.splice(0),
            official ? [official] : [],
            what,
          );
        };
        const node = (id: string) =>
          doc.querySelector(`#citation-center-map [data-map-node="${id}"]`);
        await start({ id: "W9199", title: "Pages" }, "references-map");
        await until(() => node("W9191"), "the Map");
        for (const [id, official] of leads) {
          node(id)!.dispatchEvent(
            new win.MouseEvent("contextmenu", { bubbles: true }),
          );
          const { title } = WORKS.find((work) => work.id === id)!;
          const popup = $('#citation-center-map [data-map-card="node"]');
          await until(() => popup.getAttribute("aria-label") === title, title);
          opens(popup, official, `${title}, over the Map`);
        }
        for (const [id, official] of leads) {
          disposeCitationCenter();
          await until(() => win.closed, "the window closes");
          const { title } = WORKS.find((work) => work.id === id)!;
          await start({ id, title }, "references");
          info().click();
          await until(
            () => card().textContent!.includes("Journal of Fixtures"),
            "its record",
          );
          opens(card(), official, `${title}, Paper Info`);
        }
      } finally {
        Zotero.launchURL = launchURL;
        Services.prefs.clearUserPref(tone);
      }
    });

    // Faults: a page offered for what is no work of OpenAlex; a greyed one gone.
    it("greys OpenAlex, too, in its place where a row has no id of a work", async function () {
      await start(open, "references");
      await shows("references");
      const built = ztoolkit.UI.createElement(
        doc,
        "article",
        resultRow(
          {
            title: "No id",
            authors: [],
            published: "",
            doi: "",
            place: { kind: "unknown", text: "Unresolved", actions: [] },
            pages: { official: null, openAlex: openAlexPage("local:1") },
            views: [],
          },
          { "data-citation-result-entry-id": "local:1" },
        ),
      ) as HTMLElement;
      row("W9104").after(built);
      checkSign(
        built.querySelector("[data-reference-membership] > .cc-state-sign")!,
        "question-circle",
        16,
        16,
      );
      assertRows("a row without an id");
      for (const name of ["official", "openalex"]) {
        const page = built.querySelector<HTMLButtonElement>(
          `[data-card-action="${name}"]`,
        )!;
        assert.isTrue(page.disabled && visible(page), name);
      }
      built.remove();
    });

    // Faults: hidden words that push an action to the next line; a row that cuts
    // instead of going on; shared widths that do not come back.
    it("gives each button its own width where the shared columns need a second line", async function () {
      await start(open, "references");
      await shows("references");
      await type("1.50");
      await widen(1100);
      assert.equal(assertRows("wide"), "shared");
      const total = (cells: Element[], of: (cell: Element) => Element) =>
        cells.reduce((sum, cell) => sum + box(of(cell)).width + 12, 0) - 12;
      const ruler = $(list()).previousElementSibling!;
      const shared = total([...ruler.children], (cell) => cell);
      const own = Math.max(
        ...rows().map((one) =>
          total(
            [...one.querySelectorAll(".cc-result-column:not(:empty)")],
            (cell) => cell.firstElementChild!,
          ),
        ),
      );
      assert.isBelow(own + 20, shared, "the hidden words take room");
      const ends = () =>
        rows().map((one) => {
          const [first, ...others] = [...one.querySelectorAll("button")];
          return others.every((next) => box(next).top - box(first).top < 1);
        });
      // Between the two: all fit with their own widths alone.
      await widen(Math.round((own + shared) / 2) + 23 - 8);
      assert.equal(assertRows("between"), "own");
      assert.deepEqual(ends(), [true, true, true], "one line");
      await widen(Math.max(480, Math.round(own) + 23 - 8 - 20));
      assert.equal(assertRows("narrow"), "own");
      assert.include(ends(), false, "the longest goes on");
      await widen(1100);
      assert.equal(assertRows("wide again"), "shared");
    });

    // Faults: a mark that builds rows anew, moves a column, loses the focus of
    // the keys or tells a screen reader nothing.
    it("keeps its row, every column and the focus where they are when it is marked with the keys or the mouse, with shared and with own widths, also in Chinese", async function () {
      for (const [language, width] of [
        ["en-US", 900],
        ["en-US", 480],
        ["zh-CN", 900],
        ["zh-CN", 480],
      ] as const) {
        speak(language);
        await start();
        await shows("citations");
        pick("new");
        if (width === 480) await type("1.50");
        await widen(width);
        assert.equal(
          assertRows(`${language} ${width}`),
          width === 480 ? "own" : "shared",
        );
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
            [
              one,
              ...linesOf(one),
              ...one.querySelectorAll(".cc-result-column, h3"),
            ]
              // Of the marked button all but its width, which has its word.
              .concat([...one.querySelectorAll("button")])
              .map((part) => {
                const { left, top, height } = box(part);
                // The lighter title may need a line less in its own box; the
                // room for the heavier one stays, so nothing below it moves.
                return [left, top, ...(part.matches("h3") ? [] : [height])]
                  .map((n) => n.toFixed(1))
                  .join();
              }),
          );
        const were = places();
        const button = () =>
          row("W9102").querySelector<HTMLButtonElement>(
            '[data-card-action="read"]',
          )!;
        const word = button().textContent;
        const state = row("W9102").querySelector(
          ".cc-result-read > .cc-state",
        )!;
        const envelope = state.querySelector(".cc-state-sign")!;
        const action = button().querySelector(".cc-sign")!;
        const envelopes = (unread: boolean) => {
          assert.strictEqual(state.querySelector(".cc-state-sign"), envelope);
          assert.strictEqual(button().querySelector(".cc-sign"), action);
          const file = unread ? "mail-unread-filled" : "mail-read";
          assert.include(css(action).backgroundImage, `/${file}.svg`);
          assert.equal(
            css(action).fill,
            role(unread ? "--ct-green" : "--ct-text-secondary", button()),
          );
        };
        envelopes(true);
        assert.equal(state.getAttribute("aria-live"), "polite");
        // The name begins with the word that is seen.
        const named = () =>
          assert.isTrue(
            button()
              .getAttribute("aria-label")!
              .startsWith(`${button().textContent}. `),
          );
        named();
        win.focus();
        await until(() => doc.hasFocus(), "the window in front");
        button().focus();
        const keys = keyboard(win);
        keys("Enter", win.KeyEvent.DOM_VK_RETURN);
        await until(
          () => row("W9102").dataset.readState === "read",
          "the mark is shown",
        );
        envelopes(false);
        assert.equal(state.textContent, getString("result-read-label"));
        await until(() => doc.activeElement === button(), "the focus stays");
        assert.notEqual(button().textContent, word);
        named();
        stays();
        assert.deepEqual(places(), were, language);
        assert.lengthOf(rows(), before.length);
        assert.strictEqual(rows()[1], before[1], "the others stay as built");
        keys(" ", win.KeyEvent.DOM_VK_SPACE);
        await until(
          () => row("W9102").dataset.readState === "unread",
          "the mark is taken back",
        );
        envelopes(true);
        assert.equal(state.textContent, getString("result-unread-label"));
        await until(() => doc.activeElement === button(), "the focus stays");
        stays();
        assert.equal(button().textContent, word);
        named();
        assert.deepEqual(places(), were, language);
        for (const read of ["read", "unread"]) {
          press(button());
          await until(() => row("W9102").dataset.readState === read, read);
          stays();
          named();
          assert.deepEqual(places(), were, `${language}, the mouse: ${read}`);
        }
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
    it("opens each of the four views of a reference from its menu Open in", async function () {
      for (const view of CENTER_VIEW_CHOICES) {
        await start(open, "references");
        await shows("references");
        const views = row("W9103").querySelector<HTMLElement>(
          '[data-card-action="views"]',
        )!;
        assert.equal(views.textContent, getString("result-views"));
        assert.equal(views.getAttribute("aria-haspopup"), "menu");
        const { content, width } = win.getComputedStyle(views, "::after")!;
        assert.include(content, "arrow-down-12.svg");
        assert.equal(width, "12px");
        assert.isAtMost(
          views.getBoundingClientRect().width,
          views.parentElement!.getBoundingClientRect().width + 0.1,
          "its column has room for the arrow",
        );
        views.click();
        const entries = [
          ...doc.querySelectorAll("#zotero-craft-location-popup menuitem"),
        ];
        assert.deepEqual(
          entries.map((entry) => entry.getAttribute("label")),
          ["citations", "citations-map", "references", "references-map"].map(
            (choice) => centerViewMenuLabel(choice as CenterViewChoice),
          ),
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
      const states = (root: Element) => {
        const signs = [...root.querySelectorAll(".cc-state-sign")].filter(
          (sign) => !sign.closest(".cc-result-read"),
        );
        assert.isNotEmpty(signs);
        for (const sign of signs) {
          assert.isTrue(visible(sign));
          assert.equal(css(sign).fill, color("CanvasText"));
          assert.equal(css(sign).fill, css(sign.parentElement!).color);
        }
      };
      states(row("W9102"));
      // The mark of OpenAlex before an id has colours of its own, but not here.
      const untitled = setAsideRow("saved");
      row("W9104").after(untitled);
      untitled.querySelector<HTMLElement>(
        "[data-former-place] > .cc-state-sign",
      )!.dataset.sign = "openalex";
      states(untitled);
      const action = row("W9102").querySelector(
        '[data-column="read"] .cc-sign',
      );
      assert.exists(action);
      assert.include(css(action!).backgroundImage, "/mail-unread-filled.svg");
      assert.isTrue(visible(action!));
      assert.equal(css(action!).fill, color("CanvasText"));
      assert.equal(css(row("W9102")).borderBottomColor, color("CanvasText"));
      info().click();
      assert.equal(css(info()).backgroundColor, color("Highlight"));
      assert.equal(css(card()).borderTopColor, color("ButtonBorder"));
      assert.equal(css(card()).backgroundColor, color("Canvas"));
      states(card());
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
  const role = (name: string, parent: Element = $("#citation-center-host")) => {
    const probe = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    probe.style.setProperty("forced-color-adjust", "none");
    probe.style.color = name.startsWith("--") ? `var(${name}, #010203)` : name;
    parent.append(probe);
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

    // Mouse presses: on Windows and Linux a button takes the focus
    // with them, before it is released.
    it("shows no ring and scrolls nothing after a press of the mouse, and leaves a focus that the press did not take", async function () {
      const click = (target: Element, pressed?: () => void) => {
        const { left, top, width, height } = box(target);
        for (const type of ["mousedown", "mouseup", "click"]) {
          const allowed = target.dispatchEvent(
            new win.MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              view: win,
              button: 0,
              buttons: type === "mousedown" ? 1 : 0,
              detail: 1,
              clientX: left + width / 2,
              clientY: top + height / 2,
            }),
          );
          // Untrusted presses have no native default focus action.
          if (type === "mousedown" && allowed && doc.activeElement !== target)
            Services.focus.setFocus(
              target,
              Ci.nsIFocusManager.FLAG_BYMOUSE! |
                Ci.nsIFocusManager.FLAG_NOSCROLL!,
            );
          if (type === "mousedown") pressed?.();
        }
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
          // On a Linux display without a window manager the window goes to the
          // back when its size changes, and a window behind passes no focus on.
          await foreground();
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
          click(stop, () =>
            assert.strictEqual(
              doc.activeElement,
              takes ? stop : place,
              `${what}: the press`,
            ),
          );
          assert.equal(pressed, 1, `${what}: the press arrives`);
          await until(() => !stopButton(), `${what}: it stops`);
          await Zotero.Promise.delay(50);
          assert.isTrue(doc.hasFocus(), `${what}: the window is in front`);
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
      await isOn(refresh, "after ✕");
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
    const main = () =>
      $<HTMLButtonElement>("#citation-center-refresh-selected");
    /** Continue is the main button. */
    const stopped = () =>
      main().textContent === getString("reference-center-continue") &&
      !main().disabled;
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
      assert.isAtLeast(bar.left, pane.left + 15.5, what);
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
      // Point 11: another line only where the pane has no room for one.
      const alone = controls().reduce(
        (sum, control) => sum + box(control).width + 8,
        2,
      );
      const room = pane.width - 32;
      if (alone <= (fullView ? 0.65 * room : room))
        assert.equal(lines.size, 1, `${what}: one line`);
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
        await until(stopped, "the read that failed");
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
      const tools = corner();
      surfaceGround(tools, hasMaterial(win));
      assert.equal(
        css(tools).borderTopColor,
        surfaceValue(tools, "surface-edge"),
      );
      assert.equal(css(tools).borderTopLeftRadius, "8px");
      assert.equal(
        css(tools).boxShadow,
        surfaceValue(tools, "surface-shadow", "boxShadow"),
      );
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
      const cards = [card(), $(`${map} [data-map-card="node"]`)];
      try {
        await until(
          () => win.matchMedia("(prefers-reduced-transparency)")!.matches,
          "no transparency",
        );
        for (const element of [corner(), footer(), ...cards])
          surfaceGround(element, false);
      } finally {
        Services.prefs.clearUserPref("ui.prefersReducedTransparency");
      }
      await forcedColours();
      for (const element of [corner(), footer(), ...cards])
        assert.equal(css(element).backgroundColor, role("Canvas"));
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
          `${map} [data-map-side] > *, ${map} .map-legend span:not([data-map-mark])`,
        ),
      ].filter(visible);
      assert.isAtLeast(texts.length, 8);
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
        // The letters are painted over their outline: a translucent colour shows
        // it through.
        const [halo, [red, green, blue, alpha = 1]] = [
          role("--ct-halo"),
          css(text.querySelector("span") ?? text).color,
        ].map((value) => value.match(/[\d.]+/g)!.map(Number));
        const colour = [red, green, blue].map(
          (value, part) => alpha * value + (1 - alpha) * halo[part],
        );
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
      await until(() => stopped() && status(), "Continue");
      const parts = (side: "references" | "citing") => [
        ...caption(side).querySelectorAll<HTMLElement>("strong > span"),
      ];
      // Point 14: name and state in one order on both sides, the arrow outside.
      const [title, state, arrow] = parts("citing");
      assert.equal(
        title.textContent,
        `${getString("map-side-citing", { args: { count: "—" } })}\u00a0·`,
      );
      assert.equal(state.textContent, getString("map-side-failed"));
      assert.equal(arrow.textContent, "→");
      assert.equal(css(state).color, role("--ct-amber"));
      const sign = win.getComputedStyle(state, "::before")!;
      assert.include(sign.backgroundImage, "warning.svg");
      assert.equal(css(title).color, role("--map-side-down"));
      const other = caption("references").querySelector("strong")!;
      assert.equal(css(other).color, role("--map-side-up"));
      assert.deepEqual(
        parts("references").map(({ textContent }) => textContent),
        ["←", getString("map-side-references", { args: { count: 3 } })],
      );
      const text = status()!.firstElementChild!;
      assert.equal(css(text).color, role("--ct-amber"));
      // Point 4: Continue is the main button, with Refresh beside it.
      const again = $<HTMLButtonElement>("#citation-center-refresh-again");
      assert.isTrue(visible(again));
      assert.equal(again.textContent, getString("map-refresh"));
      assert.equal(main().dataset.attention, "true");
      const filter = $('[data-center-filter] menuitem[value="map-all"]');
      assert.include(
        filter.getAttribute("label"),
        getString("map-filter-loaded-works"),
      );
      fails = undefined;
      hold();
      main().click();
      await until(
        () => parts("citing")[1]?.dataset.mapRead === "loading",
        "it reads on",
      );
      const reading = parts("citing")[1];
      assert.equal(css(reading).color, role("--ct-text"), "nothing to see to");
      assert.equal(
        win.getComputedStyle(reading, "::before")!.content,
        "none",
        "no sign",
      );
      go();
      await until(() => parts("citing").length === 2, "everything is read");
      assert.isNotOk(status());
      assert.isFalse(visible(again));
      assert.equal(main().textContent, getString("map-refresh"));
      assert.include(
        filter.getAttribute("label"),
        getString("map-filter-all-works"),
      );
    });

    // Fault: a Map that jumps down by a row of the toolbar when a read fails.
    it("keeps the toolbar on one line when Continue comes, at the usual width, in both languages", async function () {
      for (const language of ["en-US", "zh-CN"]) {
        speak(language);
        await start(open, "both-map");
        await shows("both-map");
        await until(() => !main().disabled, "all is read");
        // The bar on one line, with room for one sign more and not for its word.
        await widen(1400);
        const groups = [...$(".cc-detail-toolbar").children].map(
          (group) => box(group).width,
        );
        const narrow = Math.ceil(
          groups.reduce((sum, width) => sum + width, 32 + 3 * 16 + 44),
        );
        // The content of a window of 1440 pixels, where the font of the system
        // has that room there.
        await widen(Math.max(1026, narrow));
        const line = () => [
          box(".cc-detail-toolbar").height,
          box(`${map} .map-surface`).top,
        ];
        const were = line();
        assert.isBelow(were[0], 60, "one line");
        fails = ({ kind }) => kind === "citing";
        main().click();
        await until(() => stopped(), "Continue");
        const again = $("#citation-center-refresh-again");
        const word = again.lastElementChild!;
        assert.deepEqual(line(), were, language);
        await widen(narrow);
        await until(() => !visible(word), "the sign alone");
        assert.deepEqual(line(), were, language);
        assert.isTrue(visible(again));
        assert.isAtLeast(box(again).width, 28);
        assert.equal(
          again.getAttribute("aria-label"),
          getString("map-refresh"),
        );
        assert.equal(again.title, getString("map-refresh"));
        // With room for it the word comes back.
        await widen(narrow + 200);
        await until(() => visible(word), "the word");
        assert.deepEqual(line(), were, "still one line");
        fails = undefined;
        disposeCitationCenter();
        await until(() => win.closed, "the window closes");
      }
    });

    // Fault: works that have come after the first drawing out of sight, until
    // the reader presses Fit.
    it("has every work in sight when one of the lists stops", async function () {
      crowd = 8;
      day = "12-28";
      // The list is there before the years of its works.
      fails = ({ kind }) => {
        if (kind === "work") hold();
        return kind === "citing";
      };
      await start(open, "both-map");
      const works = () => [
        ...(doc.querySelectorAll(`${map} [data-map-node]`) ?? []),
      ];
      await until(() => works().length > crowd, "the list");
      go();
      await until(() => stopped(), "Continue");
      const surface = box($(`${map} .map-surface`));
      const nodes = works().map(box);
      // Point 2: Fit leaves the room of the footer free of the works.
      const free = parseFloat(
        css($(`${map} .map-surface`)).scrollPaddingBottom,
      );
      assert.isAbove(free, 28 + 8);
      for (const { top, bottom } of nodes) {
        assert.isAtLeast(top, surface.top);
        assert.isAtMost(bottom, surface.bottom - free + 1);
      }
    });

    // Faults: rows of three builds; a text that is cut; the legend of the Map
    // under the footer; a Map or a legend that jumps when the footer comes.
    it("has one build for all rows at the foot, which move neither the legend nor a work", async function () {
      await start(open, "both-map");
      await shows("both-map");
      await until(() => footer().hidden, "everything is read");
      // To a hundredth of a pixel: the last digits of a calculated place may differ.
      const places = () =>
        [
          graph().getAttribute("viewBox"),
          ...[...graph().querySelectorAll("[data-map-node]")].map((node) =>
            node.getAttribute("transform"),
          ),
          box(`${map} .map-surface`).height,
        ].map((place) =>
          `${place}`.replace(/-?\d+\.\d+/g, (n) => Number(n).toFixed(2)),
        );
      const were = places();
      const legend = `${map} .map-legend`;
      const clear = () => {
        assert.isAtMost(
          box(legend).bottom,
          (footer().hidden
            ? box(`${map} .map-surface`).bottom
            : box(footer()).top) - 7.5,
        );
        // No sentence among the signs (the user, 2026-12-27); the lights, the
        // name, the bar and its numbers from one edge, none over another.
        assert.lengthOf($(legend).children, 2);
        const parts = [
          ".map-marks",
          ".map-scale > span",
          ".map-scale-bar",
          ".map-scale-track > span",
        ].map((part) => box(`${legend} ${part}`));
        for (const [n, part] of parts.entries()) {
          assert.closeTo(part.left, box(legend).left, 0.6);
          if (n) assert.isAtMost(parts[n - 1].bottom, part.top);
        }
        return box(legend).bottom;
      };
      clear();
      const look = (row: HTMLElement) => {
        const { minHeight, fontSize, lineHeight } = css(row);
        const text = row.querySelector<HTMLElement>(".cc-pane-text")!;
        assert.isAtMost(text.scrollWidth, text.clientWidth + 1, "whole");
        assert.isAtLeast(box(text).left, box(footer()).left + 15.5);
        assert.isAtMost(box(row).right, box(footer()).right + 0.5);
        const buttons = [...row.querySelectorAll("button")];
        for (const button of buttons) {
          assert.equal(css(button).color, role("--ct-text"));
          assert.isAtLeast(box(button).height, 28);
          assert.isAtLeast(box(button).width, 28);
          assert.isAtMost(box(button).right, box(footer()).right - 15.5);
        }
        return [minHeight, fontSize, lineHeight].join();
      };
      await widen(480);
      const narrow = places();
      const place = clear();
      const looks: string[] = [];
      hold();
      fails = () => true;
      $("#citation-center-refresh-selected").click();
      const progress = `#citation-center-map-footer .cc-pane-progress`;
      await until(() => visible($(progress)), "the read");
      assert.closeTo(clear(), place, 0.6, "the legend stays");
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
        () => stopped() && row("status") && row("message"),
        "what stopped, and why",
      );
      // Point 16: both in one line where they fit.
      await widen(1000);
      const [what, why] = [box(row("status")!), box(row("message")!)];
      assert.closeTo(what.top, why.top, 0.6, "one line");
      assert.isAtMost(what.right, why.left + 0.1);
      assert.closeTo(
        box($(`#citation-center-map-footer .cc-pane-dismiss`)).right,
        box(footer()).right - 16,
        0.6,
      );
      // Two rows of several lines had lifted it; an observer sees them go.
      await until(
        () => Math.abs(box(legend).bottom - place) < 0.6,
        "the legend is back",
      );
      clear();
      await widen(480);
      looks.push(look(row("status")!), look(row("message")!));
      assert.lengthOf(new Set(looks), 1, looks.join(" | "));
      await until(() => box(legend).bottom <= box(footer()).top, "clear of it");
      clear();
      assert.deepEqual(places(), narrow, "the works stand where they stood");
      assert.lengthOf(were, narrow.length);
      fails = undefined;
      main().click();
    });

    // Faults: a light around a work that nothing names; one named that no work
    // has; a colour bar with its ends alone, which reads as even steps.
    it("names in its legend the lights that its works have, and a count between the ends of the scale", async function () {
      crowd = 90;
      await start(open, "both-map");
      await shows("both-map");
      await until(() => footer().hidden && !main().disabled, "all is read");
      const mark = (kind: string) => $(`${map} [data-map-mark="${kind}"]`);
      // The read marks come from the store by themselves, not with the lists.
      await until(
        () => visible(mark("unread")) && visible(mark("local")),
        "both lights are named",
      );
      assert.equal(mark("unread").textContent, getString("result-filter-new"));
      assert.equal(
        mark("local").textContent,
        getString("reference-center-filter-local"),
      );
      const light = (kind: string) =>
        css(mark(kind).querySelector("i")!).backgroundImage;
      assert.include(light("unread"), role("--map-alert"));
      assert.include(light("local"), role("--map-air"));
      const track = $(`${map} .map-scale-track`);
      const middle = track.querySelector("[data-map-scale-middle]")!;
      const top = track.querySelector("[data-map-scale-max]")!;
      const [count, most] = [middle, top].map((one) =>
        Number(one.textContent!.replace(/\D/g, "")),
      );
      assert.isAbove(count, 0);
      assert.isBelow(count, most);
      const { left, width } = box(track);
      const at = box(middle);
      assert.closeTo(
        (at.left + at.width / 2 - left) / width,
        Math.log1p(count) / Math.log1p(most),
        0.01,
        "at its place on the scale",
      );
      assert.isBelow(at.right, box(top).left);
      // What a work cites is never unread.
      await shows("references-map");
      await until(() => !visible(mark("unread")), "no work has this light");
      assert.isTrue(visible(mark("local")));
      assert.isBelow(
        box(mark("local")).left,
        box(track).right,
        "at the leading end",
      );
    });

    // Fault: a Map that is not drawn, and a list promised that is not there or
    // holds other works.
    for (const language of ["en-US", "zh-CN"])
      for (const kind of ["error", "limit"] as const)
        it(`says of a Map that is not drawn only what helps: ${kind}, ${language}`, async function () {
          speak(language);
          const prototype = CitationGraphSvg.prototype;
          const { render } = prototype;
          prototype.render = () => {
            throw kind === "limit"
              ? new GraphRenderingLimit()
              : new Error("no drawing");
          };
          const status = () =>
            doc.querySelector('[data-pane-status="render-error"]');
          try {
            await start(open, "both-map");
            await until(status, "the failure is told");
            const text = status()!.textContent!;
            assert.include(text, getString(`map-render-${kind}`));
            assert.notMatch(text, /list|列表/i);
            const again = getString("map-retry-render");
            assert.include(
              getString(`map-render-${kind}`),
              again,
              "the way out has the name of the button",
            );
            if (kind === "limit")
              assert.match(text, /filter|筛选/, "and what makes it smaller");
            assert.isNull($(map).querySelector("[data-map-node]"));
            const refresh = $<HTMLButtonElement>(
              "#citation-center-refresh-selected",
            );
            await until(() => !refresh.disabled, "Refresh");
            hold();
            refresh.click();
            const progress = "#citation-center-map-footer .cc-pane-progress";
            const reads = () =>
              $(progress)?.textContent!.includes(getString("map-read-source"));
            await until(reads, "the read");
            await Zotero.Promise.delay(300);
            assert.isTrue(reads(), "never that an earlier version is in sight");
            go();
            prototype.render = render;
            status()!.querySelector("button")!.click();
            await shows("both-map");
            assert.isNull(status());
          } finally {
            prototype.render = render;
          }
        });

    // Fault: a work that can be added from the list, and from its card not; a
    // card that says what it said before.
    it("adds a work to the library from its card, with the question of the lists, and the card shows it there", async function () {
      const prototype = Zotero.Translate.Search.prototype;
      const own = Object.getOwnPropertyDescriptor(prototype, "getTranslators");
      // No translator and no network: the work is saved as OpenAlex tells it,
      // and not before it is let go.
      let release!: () => void;
      const begun = new Promise<void>((resolve) => (release = resolve));
      prototype.getTranslators = async () => {
        await begun;
        return [];
      };
      citationImportOperations.restart();
      const items: Zotero.Item[] = [];
      const unsubscribe = citationImportOperations.subscribe(() => {
        for (const { result } of citationImportOperations.snapshot())
          if (result?.item) items.push(result.item);
      });
      try {
        await start(open, "references-map");
        await shows("references-map");
        const popup = $(`${map} [data-map-card="node"]`);
        const first = () =>
          popup.querySelector<HTMLButtonElement>(
            '[data-map-focus-action="location"]',
          )!;
        const opens = async (id: string) => {
          $(`${map} [data-map-node="${id}"]`).dispatchEvent(
            new win.MouseEvent("contextmenu", { bubbles: true }),
          );
          await until(
            () =>
              popup.getAttribute("aria-label") ===
              WORKS.find((work) => work.id === id)!.title,
            id,
          );
        };
        await opens("W9102");
        assert.equal(first().dataset.mapDetailAction, "location");
        await opens("W9104");
        assert.isTrue(first().disabled, "nothing finds one without a DOI");
        await opens("W9103");
        assert.equal(first().dataset.mapDetailAction, "add");
        assert.equal(
          first().textContent,
          getString("citation-action-add-to-library"),
        );
        first().focus();
        first().click();
        const chooser = () =>
          windows.find(
            (window) =>
              !window.closed &&
              window.document.documentElement?.hasAttribute(
                "data-destination-ready",
              ),
          );
        await until(chooser, "the question where to");
        assert.equal(first().textContent, getString("add-to-zotero-adding"));
        assert.equal(first().getAttribute("aria-disabled"), "true");
        // Another view waits for the answer.
        viewEntry(doc, "list").click();
        await Zotero.Promise.delay(200);
        assert.equal(shownView(doc), "references-map");
        assert.isFalse(popup.hidden);
        const { document } = chooser()!;
        const target = document.querySelector(
          `#citationDestinationCollection menuitem[value="C${collection.id}"]`,
        )!;
        const event = document.createEvent("Event");
        event.initEvent("command", true, true);
        target.dispatchEvent(event);
        (
          document.getElementById("citationDestinationDialog") as Element & {
            acceptDialog(): void;
          }
        ).acceptDialog();
        await until(
          () => shownView(doc) === "references" && rows().length,
          "the view that waited",
        );
        const inList = row("W9103").querySelector<HTMLButtonElement>(
          '[data-card-action="add"]',
        )!;
        assert.isTrue(inList.disabled, "the list asks no second time");
        assert.include(inList.textContent, getString("add-to-zotero-adding"));
        await shows("references-map");
        await until(() => popup.hidden, "the card closed with the view");
        await opens("W9103");
        assert.equal(first().textContent, getString("add-to-zotero-adding"));
        release();
        await until(
          () =>
            first().dataset.mapDetailAction === "location" && !first().disabled,
          "the card shows the new state",
        );
        assert.isFalse(popup.hidden, "in place");
        // The work is saved first and put into the collection after that.
        await until(
          () =>
            first().textContent ===
            getString("citation-action-show-in-collection"),
          "the card shows the collection",
        );
        await until(() => items.length, "the import ends");
        assert.include(popup.textContent, collection.name);
        assert.lengthOf(new Set(items), 1);
        assert.equal(items[0].getField("DOI"), "10.1234/tac-3");
        assert.isOk(footer().querySelector(".cc-pane-message"), "it is told");
        const title = WORKS.find((work) => work.id === "W9103")!.title;
        const messages = (root: Element) =>
          [...root.querySelectorAll(".cc-pane-message")].filter((message) =>
            message.textContent?.includes(title),
          );
        assert.lengthOf(
          messages(footer()),
          1,
          "the Map tells this outcome once",
        );
        await shows("references");
        assert.isEmpty(
          messages($("#citation-center-references-footer")),
          "References does not repeat the outcome",
        );
      } finally {
        release();
        unsubscribe();
        citationImportOperations.stop();
        if (own) Object.defineProperty(prototype, "getTranslators", own);
        else Reflect.deleteProperty(prototype, "getTranslators");
        for (const item of new Set(items)) await item.eraseTx();
      }
    });

    // Faults: a ring around the card itself; a card that a screen reader does
    // not name; the focus of a reader with the pointer on a button of it.
    it("opens the card without a ring around it, with the pointer and with the keys", async function () {
      await start(open, "references-map");
      await shows("references-map");
      win.focus();
      await until(() => doc.hasFocus(), "the window in front");
      const popup = $<HTMLElement>(`${map} [data-map-card="node"]`);
      const node = $(`${map} [data-map-node="W9102"]`);
      const close = async () => {
        escape();
        await until(() => popup.hidden, "closed");
      };
      const { left, top, width, height } = box(node);
      for (const type of ["mousedown", "mouseup", "contextmenu"])
        node.dispatchEvent(
          new win.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: win,
            button: 2,
            buttons: type === "mousedown" ? 2 : 0,
            clientX: left + width / 2,
            clientY: top + height / 2,
            detail: 1,
          }),
        );
      await until(() => !popup.hidden, "by the pointer");
      assert.strictEqual(doc.activeElement, popup);
      assert.equal(css(popup).outlineStyle, "none");
      assert.isNull(doc.querySelector(":focus-visible:not([data-map-card])"));
      assert.equal(popup.getAttribute("role"), "dialog");
      assert.equal(popup.getAttribute("aria-label"), WORKS[1].title);
      await close();
      const press = keyboard(win);
      press("Tab", win.KeyEvent.DOM_VK_TAB);
      (node as unknown as HTMLElement).focus();
      // The key for the menu, which Gecko delivers as this event.
      node.dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true }));
      await until(() => !popup.hidden, "by the keys");
      const first = popup.querySelector("button:not(:disabled)")!;
      assert.strictEqual(doc.activeElement, first);
      assert.isTrue(first.matches(":focus-visible"), "with its ring");
      assert.equal(css(first).outlineStyle, "solid");
      assert.equal(css(popup).outlineStyle, "none");
      await close();
    });

    const popup = () => $<HTMLElement>(`${map} [data-map-card="node"]`);
    const openNode = async (id = "W9102") => {
      $(`${map} [data-map-node="${id}"]`).dispatchEvent(
        new win.MouseEvent("contextmenu", { bubbles: true }),
      );
      await until(() => visible(popup()), "the work's card");
    };
    const nextFrame = () =>
      new Promise<void>((resolve) =>
        win.requestAnimationFrame(() => resolve()),
      );
    const showInfo = async () => {
      info().click();
      await until(() => visible(card()), "Paper Info");
      return card();
    };

    /** Map paint order, including the other layers of its detail pane. */
    const mapLayers = (): SurfaceLayer[] => {
      const surface = (one: HTMLElement) => ({ layer: one, surface: one });
      return [
        { layer: $("#citation-center-detail-toolbar") },
        { layer: $("#citation-center-detail") },
        { layer: $("#citation-center-references") },
        surface($("#citation-center-citations-footer .cc-pane-footer")),
        surface($("#citation-center-references-footer .cc-pane-footer")),
        { layer: $(`${map} .map-graph`) },
        { layer: $(`${map} .map-legend`) },
        { layer: $(`${map} .map-top`), surface: corner() },
        { layer: $(`${map} .map-scrim`) },
        surface(footer()),
        surface(popup()),
        surface(card()),
      ];
    };

    function watchMapMasks(
      pane: HTMLElement,
      layers: SurfaceLayer[],
      phase: () => string,
    ) {
      const seen = new Set<string>();
      let failure: Error | undefined;
      const frames = watchLayoutFrames(
        win,
        pane,
        () => {
          const label = phase();
          try {
            checkSurfaceMasks(pane, layers);
            return { label };
          } catch (error) {
            return { label, error: new Error(`${label}: ${String(error)}`) };
          }
        },
        (reading) => {
          seen.add(reading.label);
          failure ??= reading.error;
        },
        {
          watchCutChanges: true,
          watched: [
            pane,
            ...layers.flatMap(({ layer, surface }) =>
              surface && surface !== layer ? [layer, surface] : [layer],
            ),
          ],
          missed: () => {
            failure ??= new Error(`${phase()}: a layout frame was not sampled`);
          },
        },
      );
      return {
        stop: frames.stop,
        async finish(expected: string[]) {
          await frames.finish();
          if (failure) throw failure;
          for (const label of expected)
            assert.isTrue(seen.has(label), `sampled ${label}`);
        },
      };
    }

    it("keeps every layer's cut aligned while a narrow Map's footer grows and shrinks", async function () {
      await start(open, "both-map");
      await shows("both-map");
      if (!hasMaterial(win)) this.skip();
      await until(() => footer().hidden && !main().disabled, "all is read");
      await widen(480);
      // The room that the card had before the window drew its title bar itself.
      win.resizeBy(0, $("#citation-center-title-bar").clientHeight);
      const pane = $<HTMLElement>(".cc-detail-pane");
      const foot = paneFooterFor($(map))!;
      const legend = $(`${map} .map-legend`);
      const layers = mapLayers();
      await openNode();
      const work = popup();
      work.querySelector("h2")!.textContent =
        "Long title of the open paper. ".repeat(50);
      foot.setStatus("surface-test", "Short status");
      await checkPaint(win, work, true, undefined, [legend, foot.element]);
      const short = box(legend);
      const shortHeight = box(foot.element).height;
      const assertOverlap = () => {
        const [a, b] = [box(legend), box(work)];
        assert.isAbove(
          Math.min(a.right, b.right) - Math.max(a.left, b.left),
          1,
          "legend overlaps the card horizontally",
        );
        assert.isAbove(
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
          1,
          "legend overlaps the card vertically",
        );
      };
      assertOverlap();
      checkSurfaceMasks(pane, layers);

      let phase = "footer grows";
      const frames = watchMapMasks(pane, layers, () => phase);
      try {
        foot.setStatus("surface-test", "A long footer status. ".repeat(140));
        const settled = () =>
          stableTransmission(win, [pane, legend, foot.element, work], () => []);
        await settled();
        const tall = box(legend);
        assert.isAbove(box(foot.element).height, shortHeight + 1);
        assert.isBelow(tall.top, short.top - 1, "the legend moved up");
        assert.closeTo(
          tall.width,
          short.width,
          0.5,
          "the legend kept its width",
        );
        assert.closeTo(
          tall.height,
          short.height,
          0.5,
          "the legend kept its height",
        );
        assertOverlap();

        phase = "footer shrinks";
        foot.setStatus("surface-test", "Short status");
        await settled();
        const back = box(legend);
        assert.closeTo(
          box(foot.element).height,
          shortHeight,
          0.5,
          "the footer shrank",
        );
        assert.closeTo(back.top, short.top, 0.5, "the legend came back down");
        assert.closeTo(
          back.width,
          tall.width,
          0.5,
          "the legend kept its width",
        );
        assert.closeTo(
          back.height,
          tall.height,
          0.5,
          "the legend kept its height",
        );
        assertOverlap();
        await frames.finish(["footer grows", "footer shrinks"]);
      } finally {
        frames.stop();
      }
    });

    it("clears the closed window's cuts and draws fresh cuts when the Map reopens", async function () {
      await start(open, "both-map");
      await shows("both-map");
      if (!hasMaterial(win)) this.skip();
      await until(() => footer().hidden && !main().disabled, "all is read");
      await openNode();
      await checkPaint(win, popup(), true);
      const oldWindow = win;
      const oldPane = $<HTMLElement>(".cc-detail-pane");
      const oldLayers = mapLayers();
      checkSurfaceMasks(oldPane, oldLayers);
      const oldMasks = [
        ...oldPane.querySelectorAll(
          'mask[id^="ct-mask-"], rect[id^="ct-hole-"]',
        ),
      ];
      assert.isNotEmpty(oldMasks, "the open card was cut");
      let cleanup:
        | { connected: Element[]; masked: HTMLElement[]; cut: Element[] }
        | undefined;
      oldWindow.addEventListener(
        "unload",
        () => {
          cleanup = {
            connected: oldMasks.filter((one) => one.isConnected),
            masked: oldLayers
              .map(({ layer }) => layer)
              .filter((layer) => layer.style.maskImage.includes("#ct-mask-")),
            cut: [...oldPane.querySelectorAll("[data-cut]")],
          };
        },
        { once: true },
      );
      oldWindow.close();
      await until(() => oldWindow.closed && cleanup, "the window unloaded");
      assert.isEmpty(cleanup!.connected, "old SVG definitions were detached");
      assert.isEmpty(cleanup!.masked, "old layers lost their masks");
      assert.isEmpty(cleanup!.cut, "old surfaces lost their cut marks");

      await start(open, "both-map");
      await shows("both-map");
      assert.notStrictEqual(win, oldWindow, "a fresh window");
      assert.isTrue(hasMaterial(win), "the reopened window has Mica");
      await until(
        () => footer().hidden && !main().disabled,
        "all is read again",
      );
      assert.isFalse(visible(popup()), "the old card stays closed");
      const newPane = $<HTMLElement>(".cc-detail-pane");
      const newLayers = mapLayers();
      await checkPaint(win, corner(), true);
      checkSurfaceMasks(newPane, newLayers);
      await openNode();
      await checkPaint(win, popup(), true);
      checkSurfaceMasks(newPane, newLayers);
    });

    it("keeps the open work and its cuts through entry to and exit from full Map view", async function () {
      await start(open, "both-map");
      await shows("both-map");
      if (!hasMaterial(win)) this.skip();
      await until(() => footer().hidden && !main().disabled, "all is read");
      await openNode();
      const pane = $<HTMLElement>(".cc-detail-pane");
      const work = popup();
      const title = work.getAttribute("aria-label");
      const layers = mapLayers();
      await checkPaint(win, work, true);
      const normal = box(pane);
      let phase = "entering full view";
      const frames = watchMapMasks(pane, layers, () => phase);
      try {
        // Invoke the view control while the veil still owns outside clicks.
        await full(true);
        assert.isTrue(visible(work), "the card stays open in full view");
        assert.equal(work.getAttribute("aria-label"), title);
        await checkPaint(win, work, true);
        assert.isAbove(box(pane).width, normal.width + 1, "the Map expanded");

        phase = "leaving full view";
        await full(false);
        assert.isTrue(
          visible(work),
          "the card stays open on leaving full view",
        );
        assert.equal(work.getAttribute("aria-label"), title);
        await checkPaint(win, work, true);
        assert.closeTo(
          box(pane).width,
          normal.width,
          0.5,
          "the pane gets its width back",
        );
        await frames.finish(["entering full view", "leaving full view"]);
      } finally {
        frames.stop();
      }
    });

    it("cuts the full Map, its veil and lower surfaces, with the card's rounded corners", async function () {
      crowd = 90;
      await start(open, "both-map");
      await shows("both-map");
      if (!hasMaterial(win)) this.skip();
      await full(true);
      await checkPaint(win, corner(), true);
      await openNode();
      const work = popup();
      const veil = $<HTMLElement>(`${map} .map-scrim`);
      assert.equal(css(work).borderTopLeftRadius, "12px");
      assert.equal(
        css(work).borderTopColor,
        surfaceValue(work, "surface-edge"),
      );
      assert.equal(
        css(work).boxShadow,
        surfaceValue(work, "surface-shadow", "boxShadow"),
      );
      await checkPaint(win, work, true);

      // Give the veil a wholly opaque paint to distinguish a rounded cut
      // from a rectangular one. Hit testing continues to use the real veil.
      veil.style.setProperty("background-color", "#234567", "important");
      try {
        await checkPaint(win, work, true);
        const {
          samples: [cornerPixel],
        } = await stableTransmission(win, [work, veil], () => {
          const { left, top } = box(work);
          return [[left + 1, top + 1]];
        });
        assert.isBelow(
          cornerPixel,
          0.025,
          "the veil survives outside the rounded corner",
        );
      } finally {
        veil.style.removeProperty("background-color");
      }

      let underlyingClicks = 0;
      const below = $(`${map} .map-graph`);
      below.addEventListener("click", () => underlyingClicks++);
      const { left, top } = box(work);
      const veilPoint = [left - 7, top + 20] as const;
      assert.equal(
        doc.elementFromPoint(...veilPoint),
        veil,
        "the veil owns the click",
      );
      clickAt(win, veilPoint);
      await until(() => !visible(work), "one click closes the card");
      assert.equal(underlyingClicks, 0);
      const mapSurface = $(`${map} .map-surface`);
      const {
        samples: [coveredAgain],
      } = await stableTransmission(win, [mapSurface], () => [
        center(box(mapSurface)),
      ]);
      assert.isBelow(
        coveredAgain,
        0.8,
        "the Map's content tint fills the former hole",
      );
    });

    it("moves the cut in the same frame as the card and a growing footer", async function () {
      await start(open, "both-map");
      await shows("both-map");
      if (!hasMaterial(win)) this.skip();
      await widen(870);
      const work = popup();
      const pane = $<HTMLElement>(".cc-detail-pane");
      const mapSurface = $(`${map} .map-surface`);
      const foot = paneFooterFor($(map))!;
      assert.exists(foot, "Map footer");
      const watched = [pane, mapSurface, work, foot.element, corner()];
      const surfaces = () => [
        work,
        card(),
        corner(),
        ...pane.querySelectorAll<HTMLElement>(".cc-pane-footer"),
      ];
      const sampled = new Map<string, boolean>();
      let phase = "opening";
      let priorLayout = watched.map(position).join(";");
      let frameError: unknown;
      const frames = watchLayoutFrames(
        win,
        pane,
        () => {
          const layout = watched.map(position).join(";");
          try {
            checkSurfaceHoles(pane, surfaces());
            return { layout, phase };
          } catch (error) {
            return {
              layout,
              phase,
              error: new Error(`${phase}: ${String(error)}`),
            };
          }
        },
        (reading) => {
          frameError ??= reading.error;
          sampled.set(
            reading.phase,
            sampled.get(reading.phase) === true ||
              reading.layout !== priorLayout,
          );
          priorLayout = reading.layout;
        },
        {
          watchCutChanges: true,
          watched: [
            ...new Set([...watched, ...surfaces(), $(`${map} .map-top`)]),
          ],
          missed: () => {
            frameError ??= new Error(
              `${phase}: a layout frame was not sampled`,
            );
          },
        },
      );

      try {
        await openNode();
        foot.setStatus("surface-test", "Short status");
        await checkPaint(win, work, true, undefined, watched);
        const startFoot = box(foot.element);
        const heading = work.querySelector("h2")!;
        const old = box(work);
        const moved = async (from: DOMRect, what: string) => {
          await checkPaint(win, work, true, undefined, watched);
          const { samples } = await stableTransmission(win, watched, () => {
            const current = box(work);
            const area = box(mapSurface);
            return gutter(from).filter(
              ([x, y]) =>
                x > area.left &&
                x < area.right &&
                y > area.top &&
                y < area.bottom &&
                (x < current.left - 1 ||
                  x > current.right + 1 ||
                  y < current.top - 1 ||
                  y > current.bottom + 1),
            );
          });
          for (const sample of samples)
            assert.isBelow(
              sample,
              0.8,
              `${what}: formerly covered pixels are painted again`,
            );
          if (frameError) throw frameError;
        };
        phase = "longer title";
        heading.textContent = "Longer title of this paper. ".repeat(20);
        await nextFrame();
        assert.isAbove(box(work).height, old.height);
        await moved(old, phase);

        phase = "window resize";
        const beforeResize = box(work);
        await widen(640);
        await moved(beforeResize, phase);
        phase = "splitter";
        const splitter = $("#citation-center-splitter");
        const prior = splitter.getAttribute("aria-valuenow");
        const beforeSplitter = box(work);
        splitter.dispatchEvent(
          new win.KeyboardEvent("keydown", {
            key: "ArrowRight",
            shiftKey: true,
            bubbles: true,
          }),
        );
        await nextFrame();
        assert.notEqual(
          splitter.getAttribute("aria-valuenow"),
          prior,
          "the splitter moved",
        );
        await moved(beforeSplitter, phase);
        phase = "larger type";
        const beforeType = box(work);
        await type("1.50");
        await moved(beforeType, phase);

        phase = "growing footer";
        foot.setStatus("surface-test", "A long footer status. ".repeat(140));
        await checkPaint(
          win,
          work,
          true,
          () => {
            const f = box(foot.element);
            assert.isAbove(f.height, startFoot.height);
            const overlap = gutter(box(work)).filter(
              ([x, y]) =>
                x > f.left + 2 &&
                x < f.right - 2 &&
                y > f.top + 2 &&
                y < f.bottom - 2,
            );
            assert.isNotEmpty(
              overlap,
              "the lower footer overlaps the work card",
            );
            return overlap;
          },
          watched,
        );

        phase = "switching view";
        const oldPlace = center(box(work));
        chooseView(doc, "citations");
        await shows("citations");
        assert.isFalse(visible(work));
        const {
          samples: [restored],
        } = await stableTransmission(win, [...watched, $(list())], () => [
          oldPlace,
        ]);
        assert.isBelow(
          restored,
          0.8,
          "switching view restores the content tint",
        );
        await shows("both-map");
        await checkPaint(win, corner(), true, undefined, watched);
        assert.isFalse(visible(popup()), "the old card stays closed");
        await frames.finish();
        if (frameError) throw frameError;
        for (const what of [
          "opening",
          "longer title",
          "window resize",
          "splitter",
          "larger type",
          "growing footer",
          "switching view",
        ])
          assert.isTrue(sampled.has(what), `sampled a frame during ${what}`);
        for (const what of ["longer title", "splitter", "growing footer"])
          assert.isTrue(
            sampled.get(what),
            `sampled a changed layout during ${what}`,
          );
      } finally {
        frames.stop();
      }
    });

    it("covers Paper Info on the results and on the Map, and the four citation footers", async function () {
      await start(open, "citations");
      const sidebar = paneFooterFor($('[data-feedback-scope="sidebar"]'))!;
      sidebar.setStatus("surface-test", "Sidebar status");
      await nextFrame();
      await checkPaint(win, sidebar.element, hasMaterial(win));
      for (const [view, scope] of [
        ["citations", '[data-feedback-scope="detail"]'],
        ["references", "#citation-center-references"],
        ["both-map", map],
      ] as const) {
        await shows(view);
        const foot = paneFooterFor($(scope))!;
        assert.exists(foot, view);
        foot.setStatus("surface-test", "View status");
        await nextFrame();
        await checkPaint(win, foot.element, hasMaterial(win));
        assert.equal(css(foot.element).boxShadow, "none");
        foot.setStatus("surface-test", null);
        const paper = await showInfo();
        const cut = hasMaterial(win);
        await checkPaint(win, paper, cut);
        const point = center(box(paper));
        info().click();
        await until(() => !visible(paper), "Paper Info closed");
        assert.isFalse(paper.hasAttribute("data-cut"), view);
        if (cut) {
          const {
            samples: [restored],
          } = await stableTransmission(
            win,
            [paper, $(".cc-detail-pane"), $(scope)],
            () => [point],
          );
          assert.isBelow(restored, 0.8, `${view}: content tint is restored`);
        }
      }
    });

    it("makes an open card opaque as material, transparency or forced colours change", async function () {
      await start(open, "both-map");
      await shows("both-map");
      const masks = () =>
        [...doc.querySelectorAll<HTMLElement>("#citation-center-host *")]
          .filter((one) => one.namespaceURI === "http://www.w3.org/1999/xhtml")
          .map((one) => css(one).maskImage)
          .filter((mask) => mask !== "none" && mask.includes("url("));
      const unregistered = workCardElement(doc);
      $("#citation-center-host").append(unregistered);
      try {
        surfaceGround(unregistered, false);
      } finally {
        unregistered.remove();
      }
      await openNode();
      if (!hasMaterial(win)) {
        await checkPaint(win, popup(), false);
        surfaceGround(corner(), false);
        assert.isEmpty(masks(), "no cuts on this platform");
        return;
      }
      const context = win.browsingContext as unknown as {
        forcedColorsOverride: "none" | "active";
      };
      const prefs = Services.prefs;
      const defaults = prefs.getDefaultBranch("");
      const mica = "widget.windows.mica";
      const transparency = "ui.prefersReducedTransparency";
      const saved = prefs.prefHasUserValue(transparency)
        ? prefs.getIntPref(transparency)
        : undefined;
      const originalMica = defaults.getBoolPref(mica);
      for (const [what, disable, restore] of [
        [
          "Mica",
          () => defaults.setBoolPref(mica, false),
          () => defaults.setBoolPref(mica, originalMica),
        ],
        [
          "reduced transparency",
          () => prefs.setIntPref(transparency, 1),
          () =>
            saved === undefined
              ? prefs.clearUserPref(transparency)
              : prefs.setIntPref(transparency, saved),
        ],
        [
          "forced colours",
          () => {
            context.forcedColorsOverride = "active";
          },
          () => {
            context.forcedColorsOverride = "none";
          },
        ],
      ] as const) {
        await checkPaint(win, popup(), true);
        disable();
        try {
          await until(() => !hasMaterial(win), what);
          await nextFrame();
          await checkPaint(win, popup(), false);
          surfaceGround(corner(), false);
          assert.isEmpty(masks(), what);
        } finally {
          restore();
        }
        await until(() => hasMaterial(win), `${what} restored`);
        await nextFrame();
        assert.isTrue(visible(popup()), "the same card remains open");
      }
      await checkPaint(win, popup(), true);
    });

    for (const tone of ["light", "dark"] as const)
      it(`keeps text and signs legible on the work card, Paper Info, Map controls and footer, ${tone}`, async function () {
        await start(open, "both-map");
        await shows("both-map");
        (
          win.browsingContext as unknown as {
            top: { prefersColorSchemeOverride: string };
          }
        ).top.prefersColorSchemeOverride = tone;
        await until(
          () => win.matchMedia(`(prefers-color-scheme: ${tone})`)!.matches,
          tone,
        );
        const check = (one: HTMLElement) =>
          checkSurfaceContrast(one, tone === "dark");
        for (const id of ["W9101", "W9102", "W9103"]) {
          await openNode(id);
          check(popup());
        }
        escape();
        check(await showInfo());
        info().click();
        check(corner());
        const foot = paneFooterFor($(map))!;
        foot.setStatus("surface-test", "A read stopped", {
          label: "Continue",
          run: () => {},
        });
        check(foot.element);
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
