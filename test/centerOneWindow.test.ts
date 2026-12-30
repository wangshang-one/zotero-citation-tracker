import { windowAddress } from "../src/modules/windowAddress";
import {
  trackerMonitoringSnapshot,
  setUnreadPublicationBatchHook,
  whenUnreadViewSettled,
} from "../src/modules/trackerStoreAccess";
import { PaneFooter } from "../src/modules/paneFooter";
import { assert } from "chai";

import { CenterCleanup } from "../src/modules/centerCleanup";
import {
  centerViewMenuLabel,
  type CenterViewChoice,
} from "../src/modules/citationCenterView";
import { recordCitationCoverageSuccess } from "../src/modules/citationCoverageState";
import { citationImportOperations } from "../src/modules/citationImportOperations";
import { initializeLocalCitationLibraryIndex } from "../src/modules/citationLibrary";
import {
  invalidateEffectiveMonitoringIndex,
  isPaperEffectivelyMonitored,
} from "../src/modules/effectiveMonitoring";
import { setPapersMonitored } from "../src/modules/monitoringState";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import { RelationshipService } from "../src/modules/relationshipService";
import {
  disposeCitationCenter,
  openCitationCenterReferences,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { getString } from "../src/utils/locale";
import { chooseView, shownView, viewEntry } from "./centerToolbar";
import { pluginInstance } from "./pluginInstance";
import { KeptPrefs } from "./settingsPage";
import {
  citingWork,
  cleanupRuntime,
  deferred,
  emptyFixture,
  fakeCitingService,
  type Fixture,
  itemPath,
  recordHistory,
  running,
} from "./trackerStore/fixtures";
import { needWindowManager } from "./windowManager";

/** One main window, which shows the paper asked for last: point 1 of the design
 * `window-details`. The entries are the functions that Zotero's menus and the notice of
 * new citations call; the notice itself is in trackerStore/runtimeNotificationClick,
 * the menus are in runtimeCommands.
 *
 * A run without a display gives a window its state (minimized, maximized) and the events
 * of its activation, but there is no other program and nothing to look at: that the
 * window really comes before those of other programs is to be seen with a display. */

const centerAddress = () => windowAddress("citationCenter");

/** The works of a paper have its hundred: W91xx cite or are referenced by W9100. Those
 * from 51 on are its references. */
const SEEDS = {
  a: "W9100",
  b: "W9200",
  c: "W9300",
  loose: "W9400",
  remote: "W9500",
  other: "W9600",
} as const;
type Name = keyof typeof SEEDS;
const nth = (seed: string, n: number) => `W${Number(seed.slice(1)) + n}`;
const seedOf = (work: string) => `${work.slice(0, 3)}00`;
const DOIS: Partial<Record<Name, string>> = {
  a: "10.1234/one-a",
  b: "10.1234/one-b",
  c: "10.1234/one-c",
  loose: "10.1234/one-loose",
};
/** More rows than a window shows, so that the list scrolls. */
const READ_OF_A = Array.from({ length: 40 }, (_, n) => nth(SEEDS.a, n + 1));
const UNREAD_OF_A = nth(SEEDS.a, 45);
const READ_OF_B = [nth(SEEDS.b, 1)];
const UNREAD_OF_B = nth(SEEDS.b, 2);
const READ_OF_C = [nth(SEEDS.c, 1)];
/** A reference of A that is in no library. */
const ADDED = nth(SEEDS.a, 51);

const work = (id: string) => ({
  id: `https://openalex.org/${id}`,
  title: `Work ${id}`,
  // The second reference of the loose paper has a monitored library copy.
  doi:
    id === nth(SEEDS.loose, 52)
      ? `https://doi.org/${DOIS.b}`
      : `https://doi.org/10.1234/${id.toLowerCase()}`,
  publication_date: "2021-11-07",
  referenced_works: id === seedOf(id) ? [nth(id, 51), nth(id, 52)] : [],
  authorships: [{ author: { display_name: "Author" } }],
  primary_location: null,
  best_oa_location: null,
  cited_by_count: 2,
});

async function until(ready: () => unknown, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert.isBelow(Date.now(), deadline, what);
    await Zotero.Promise.delay(20);
  }
}
/** Time for what must not come. */
const pause = () => Zotero.Promise.delay(150);

/** A list goes to its start once it is drawn: the reader scrolls after that. */
async function scrollTo(list: Element, top: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  do {
    assert.isBelow(Date.now(), deadline, `scrolled to ${top}`);
    list.scrollTop = top;
    await pause();
  } while (list.scrollTop !== top);
}

describe("One main window", function () {
  this.timeout(90_000);
  const globals = globalThis as typeof globalThis & {
    addon?: unknown;
    ztoolkit?: unknown;
  };
  let previous: Record<string, unknown>;
  let service: RelationshipService;
  let f: Fixture;
  let runtime: Awaited<ReturnType<typeof running>>;
  let prefs: KeptPrefs;
  /** Monitored, A and B with an unread citation, C with none; not monitored. */
  let a: Zotero.Item, b: Zotero.Item, c: Zotero.Item, loose: Zotero.Item;

  const windows: Window[] = [];
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic === "domwindowopened") windows.push(subject as Window);
    },
  };

  /** The questions to OpenAlex, and those whose answer waits. */
  const asked: RelationshipQuery[] = [];
  const aborted: RelationshipQuery[] = [];
  let holds: ((query: RelationshipQuery) => boolean) | undefined;
  let held: Promise<void> | undefined;
  let release = () => {};
  const hold = (which: (query: RelationshipQuery) => boolean) => {
    holds = which;
    held = new Promise((resolve) => (release = resolve));
  };
  const go = () => {
    holds = undefined;
    release();
  };
  const citing = (name: Name) => (query: RelationshipQuery) =>
    query.kind === "citing" && query.id === SEEDS[name];

  before(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    initializeLocalCitationLibraryIndex();
    service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query, signal) => {
        signal?.addEventListener("abort", () => aborted.push(query), {
          once: true,
        });
        asked.push(query);
        if (holds?.(query)) await held;
        if (query.kind === "batch") return { results: query.ids.map(work) };
        if (query.kind === "citing")
          return {
            results: [1, 2].map((n) => work(nth(query.id, n))),
            meta: { count: 2, next_cursor: null },
          };
        const { kind, value } = query.target;
        if (kind === "id") return work(value);
        const name = (Object.keys(DOIS) as Name[]).find(
          (one) => DOIS[one] === value,
        )!;
        return { ...work(SEEDS[name]), doi: `https://doi.org/${value}` };
      }),
    );
    const plugin = pluginInstance()!;
    Object.assign(globals, {
      addon: { ...plugin, data: { ...plugin.data, relationships: service } },
      ztoolkit: plugin.data.ztoolkit,
    });
    const article = async (title: string, doi: string) => {
      const item = new Zotero.Item("journalArticle");
      item.setField("title", title);
      item.setField("DOI", doi);
      await item.saveTx();
      return item;
    };
    a = await article("Paper A", DOIS.a!);
    b = await article("Paper B", DOIS.b!);
    c = await article("Paper C", DOIS.c!);
    loose = await article("Not monitored", DOIS.loose!);
    f = await emptyFixture();
    runtime = await running(f);
    for (const [item, seed] of [
      [a, SEEDS.a],
      [b, SEEDS.b],
      [c, SEEDS.c],
    ] as const)
      await recordCitationCoverageSuccess(item, seed);
    await setPapersMonitored([a, b, c], true);
    for (const [item, seed, read, unread] of [
      [a, SEEDS.a, READ_OF_A, [UNREAD_OF_A]],
      [b, SEEDS.b, READ_OF_B, [UNREAD_OF_B]],
      [c, SEEDS.c, READ_OF_C, []],
    ] as const)
      await recordHistory(runtime, item, {
        ...{ seed, read, unread },
        start: "2026-09-01T00:00:00.000Z",
        at: "2026-09-02T00:00:00.000Z",
      });
  });

  after(async function () {
    await setPapersMonitored([a, b, c], false);
    for (const item of [a, b, c, loose]) await item.eraseTx();
    await service.dispose();
    await cleanupRuntime();
    Object.assign(globals, previous);
  });

  beforeEach(function () {
    windows.length = 0;
    asked.length = 0;
    aborted.length = 0;
    prefs = new KeptPrefs({
      centerWindowSize: "automatic",
      centerWindowLast: "",
    });
    Services.ww.registerNotification(observer);
  });

  afterEach(async function () {
    go();
    Services.ww.unregisterNotification(observer);
    disposeCitationCenter();
    await until(() => windows.every(({ closed }) => closed), "windows closed");
    prefs.restore();
  });

  // The entries, as Zotero's menus and the notice call them.
  const open = (item: Zotero.Item, view: CenterViewChoice = "citations") =>
    openCitationCenterReferences({ item, view });
  const openUnread = (item?: Zotero.Item) =>
    showCitationCenter({ focusedItem: item, unread: true });
  const openTracker = () => showCitationCenter({ view: "citations" });
  const openWork = (name: Name, view: CenterViewChoice = "citations") =>
    openCitationCenterReferences({
      remote: { id: SEEDS[name], title: `Work ${SEEDS[name]}` },
      view,
    });
  /** Open in New Window, as the menu of the list calls it. */
  const compare = (item: Zotero.Item) =>
    showCitationCenter({
      focusedItem: item,
      newWindow: true,
      sidebarFilter: "monitored",
    });

  /** The main windows that are open, the oldest first. None is still starting. */
  async function centers(): Promise<Window[]> {
    const mine = () => windows.filter(({ closed }) => !closed);
    await until(
      () =>
        mine().every(
          ({ document }) =>
            document.documentURI !== "about:blank" &&
            (document.documentURI !== centerAddress() ||
              document.getElementById("citation-center-layout")),
        ),
      "every window has its page",
    );
    return mine().filter(
      ({ document }) => document.documentURI === centerAddress(),
    );
  }
  async function only(what = "one window"): Promise<Window> {
    const found = await centers();
    assert.lengthOf(found, 1, what);
    return found[0]!;
  }

  const $ = <T extends Element = HTMLElement>(win: Window, selector: string) =>
    win.document.querySelector<T>(selector)!;
  const selected = ({ document }: Window) =>
    document.documentElement!.getAttribute("data-citation-selected-key");
  const keyOf = ({ libraryID, key }: Zotero.Item) => `${libraryID}:${key}`;
  const listOf = (win: Window) =>
    shownView(win.document) === "references"
      ? "#citation-center-references"
      : "#citation-center-detail";
  const rows = (win: Window): HTMLElement[] => [
    ...win.document.querySelectorAll<HTMLElement>(
      `${listOf(win)} [data-citation-result-entry-id]`,
    ),
  ];
  const workOf = (row: HTMLElement) =>
    row.dataset.citationResultEntryId!.split("/").at(-1)!;
  /** A long list comes in parts. */
  const allOfA = (win: Window) =>
    until(
      () => rows(win).length === READ_OF_A.length + 1,
      "all citations of A",
    );
  /** The works that are shown in any way, by the paper they belong to. */
  const shownSeeds = (win: Window) => [
    ...new Set(
      shownView(win.document).endsWith("-map")
        ? [
            ...win.document.querySelectorAll(
              "#citation-center-map [data-map-node]",
            ),
          ].map((node) => seedOf(node.getAttribute("data-map-node")!))
        : rows(win).map((row) => seedOf(workOf(row))),
    ),
  ];
  const listFilter = (win: Window) =>
    $(win, '.cc-sidebar-filters [aria-pressed="true"]').id.replace(
      "citation-center-filter-",
      "",
    );
  const part = (win: Window, name: "all" | "unread") =>
    $<HTMLButtonElement>(win, `#citation-center-filter-${name}`);
  const resultFilter = (win: Window) =>
    $<XULMenuListElement>(win, "[data-center-filter]").value;
  function pick(win: Window, value: string): void {
    const filter = $<XULMenuListElement>(win, "[data-center-filter]");
    filter.value = value;
    const event = win.document.createEvent("Event");
    event.initEvent("command", true, true);
    filter.dispatchEvent(event);
  }
  const paperRow = (win: Window, item: Zotero.Item) =>
    $<HTMLButtonElement>(
      win,
      `[data-citation-center-paper-key="${keyOf(item)}"]`,
    );

  const paperOf = (name: Name) =>
    ({ a, b, c, loose })[name as string] as Zotero.Item | undefined;
  const nameOf = (name: Name) => {
    const item = paperOf(name);
    return item ? keyOf(item) : `remote:id:${SEEDS[name]}`;
  };
  /** The window shows this work and nothing of another. */
  async function shows(
    win: Window,
    name: Name,
    view: CenterViewChoice = "citations",
  ): Promise<void> {
    const is = () =>
      `${selected(win)} ${shownView(win.document)} ${shownSeeds(win).join()}`;
    const wanted = `${nameOf(name)} ${view} ${SEEDS[name]}`;
    await until(() => is() === wanted, `shows ${wanted}`).catch(() =>
      assert.equal(is(), wanted),
    );
  }
  /** Both sides are on Unread. */
  async function showsUnread(win: Window, name: "a" | "b"): Promise<void> {
    await shows(win, name);
    const works = [name === "a" ? UNREAD_OF_A : UNREAD_OF_B];
    const is = () =>
      JSON.stringify([
        listFilter(win),
        resultFilter(win),
        rows(win).map(workOf),
      ]);
    const wanted = JSON.stringify(["unread", "new", works]);
    await until(() => is() === wanted, "both sides on Unread").catch(() =>
      assert.equal(is(), wanted),
    );
  }
  async function toFront(win: Window): Promise<void> {
    // Without a window manager a window that was closed just before can hand the focus
    // to the main window after it was asked for here.
    await until(() => {
      if (win.document.hasFocus()) return true;
      win.focus();
      return false;
    }, "it is in front");
  }
  /** What is reported in any way, to the caller or in the log, from now on. */
  async function reported(run: () => Promise<void>): Promise<unknown[]> {
    const { logError } = Zotero;
    const told: unknown[] = [];
    Zotero.logError = ((error: unknown) => {
      told.push(error);
    }) as typeof logError;
    try {
      await run().catch((error: unknown) => told.push(error));
    } finally {
      Zotero.logError = logError;
    }
    return told;
  }
  /** The report holds the failure, as it is, as its cause or by its words. */
  const tells = (report: unknown, failure: Error): boolean =>
    report === failure ||
    String(report).includes(failure.message) ||
    (report instanceof Object &&
      "cause" in report &&
      tells(report.cause, failure));
  const minimized = (win: Window) => win.windowState === win.STATE_MINIMIZED;

  describe("The part of the list follows a paper opened from Zotero", function () {
    const empty = (win: Window) => {
      for (const [name, count] of [
        ["all", 3],
        ["unread", 2],
      ] as const) {
        const button = part(win, name);
        assert.equal(button.getAttribute("aria-pressed"), "false");
        assert.isFalse(button.disabled);
        assert.equal(
          button.querySelector(".cc-part-count")!.textContent,
          String(count),
        );
      }
      const list = $(win, "#citation-center-paper-list");
      assert.isNull(list.querySelector(".cc-paper-row, .cc-dim"));
      const heading = list.querySelector(".cc-paper-rows > .cc-open-work")!;
      assert.equal(heading.getAttribute("role"), "status");
      assert.deepEqual(
        [...heading.children].map((child) => child.textContent),
        ["Not monitored", getString("citation-center-open-not-monitored")],
      );
      assert.lengthOf(list.querySelectorAll(".cc-open-work"), 1);
      assert.isNull(
        win.document.querySelector(
          "#citation-center-sidebar-footer .cc-open-work",
        ),
      );
    };

    for (const view of [
      "citations",
      "references",
      "citations-map",
      "references-map",
      "button",
    ] as const)
      for (const [name, expected] of [
        ["a", "unread"],
        ["c", "all"],
        ["loose", "neither"],
      ] as const)
        it(`${view} chooses ${expected} for ${name} on opening and from either part`, async function () {
          const item = paperOf(name)!;
          const enter = () =>
            view === "button"
              ? showCitationCenter({ focusedItem: item })
              : open(item, view);
          await enter();
          const win = await only();
          const check = async () => {
            await shows(win, name, view === "button" ? "citations" : view);
            await whenUnreadViewSettled(win, "center-sidebar");
            if (expected === "neither") empty(win);
            else assert.equal(listFilter(win), expected);
          };
          await check();
          for (const previous of ["all", "unread"] as const) {
            part(win, previous).click();
            assert.equal(listFilter(win), previous);
            assert.equal(selected(win), keyOf(item));
            assert.isNull(
              win.document.querySelector(
                "#citation-center-paper-list .cc-open-work",
              ),
            );
            if (name === "loose") {
              assert.include(
                $(win, "#citation-center-sidebar-footer .cc-open-work")
                  .textContent!,
                "Not monitored",
              );
              assert.lengthOf(
                win.document.querySelectorAll(".cc-paper-row"),
                previous === "all" ? 3 : 2,
              );
            }
            await enter();
            await pause();
            await check();
          }
        });

    it("opens retained unread history read-only when monitoring has stopped", async function () {
      await setPapersMonitored([b], false);
      try {
        for (const opening of ["new", "reused"] as const) {
          await openUnread(b);
          const win = await only();
          await until(
            () => selected(win) === keyOf(b),
            "the unread target opens",
          );
          await whenUnreadViewSettled(win, "center-sidebar");
          assert.equal(
            part(win, "unread").getAttribute("aria-pressed"),
            "false",
            "An unread entry for an unmonitored paper leaves neither part selected",
          );
          assert.equal(part(win, "all").getAttribute("aria-pressed"), "false");
          assert.isNull(win.document.querySelector(".cc-paper-row"));
          await shows(win, "b");
          assert.sameMembers(
            rows(win).map(workOf),
            [nth(SEEDS.b, 1), nth(SEEDS.b, 2)],
            "The read-only list includes every citation",
          );
          if (opening === "new") {
            await openUnread(a);
            await showsUnread(win, "a");
          }
        }
      } finally {
        await setPapersMonitored([b], true);
      }
    });

    for (const outcome of ["unmonitored", "monitored", "choice"] as const)
      it(`resolves an unread request after monitoring becomes known: ${outcome}`, async function () {
        // C has no unread citations. An explicit Unread must still win over its count.
        const target = outcome === "monitored" ? c : loose;
        await open(a);
        const win = await only();
        await shows(win, "a");
        const library = Zotero.Libraries.get(a.libraryID);
        if (!library) throw new Error("Missing fixture library");
        const loaded = library.getDataLoaded;
        try {
          library.getDataLoaded = () => false;
          invalidateEffectiveMonitoringIndex();
          await openUnread(target);
          await until(() => selected(win) === keyOf(target), "pending target");
          assert.isTrue(trackerMonitoringSnapshot().pending);
          if (outcome === "choice") part(win, "all").click();
        } finally {
          library.getDataLoaded = loaded;
          invalidateEffectiveMonitoringIndex();
        }
        // Publish a fresh monitored set without changing the target.
        try {
          await setPapersMonitored([b], false);
          await until(
            () =>
              part(win, "all").querySelector(".cc-part-count")?.textContent ===
              "2",
            "the sidebar has painted the known monitored set",
          );
          await whenUnreadViewSettled(win, "center-sidebar");
          assert.equal(selected(win), keyOf(target));
          assert.equal(
            part(win, "unread").getAttribute("aria-pressed"),
            String(outcome === "monitored"),
            "Late monitoring answer selects Unread only for a monitored target without a later choice",
          );
          assert.equal(
            part(win, "all").getAttribute("aria-pressed"),
            String(outcome === "choice"),
          );
          if (outcome === "unmonitored")
            assert.isNull(win.document.querySelector(".cc-paper-row"));
        } finally {
          await setPapersMonitored([b], true);
        }
      });

    it("follows a paper once it becomes monitored", async function () {
      await setPapersMonitored([a], false);
      try {
        await open(a, "references");
        const win = await only();
        await shows(win, "a", "references");
        await until(
          () =>
            win.document.querySelector(
              "#citation-center-paper-list .cc-open-work",
            ),
          "the unmonitored work",
        );
        await setPapersMonitored([a], true);
        await until(
          () => Boolean(paperRow(win, a)) && listFilter(win) === "unread",
          "A returns",
        );
        assert.equal(listFilter(win), "unread");
        assert.isNull(win.document.querySelector(".cc-open-work"));
      } finally {
        await setPapersMonitored([a], true);
      }
    });

    it("keeps the empty list for a remote result and finds the part of a monitored result", async function () {
      await open(loose, "references");
      const win = await only();
      const entry = async (n: number, view: CenterViewChoice = "citations") => {
        await shows(win, "loose", "references");
        empty(win);
        const id = nth(SEEDS.loose, n);
        await until(
          () => rows(win).some((one) => workOf(one) === id),
          "the result has arrived",
        );
        const row = rows(win).find((one) => workOf(one) === id)!;
        row.querySelector<HTMLElement>("button[aria-haspopup]")!.click();
        [
          ...win.document.querySelectorAll(
            "#zotero-craft-location-popup menuitem",
          ),
        ]
          .find(
            (one) => one.getAttribute("label") === centerViewMenuLabel(view),
          )!
          .dispatchEvent(new win.Event("command", { bubbles: true }));
      };
      await entry(51);
      await until(
        () => selected(win) === "remote:id:" + nth(SEEDS.loose, 51),
        "remote result",
      );
      assert.include(
        $(win, "#citation-center-paper-list .cc-open-work").textContent!,
        nth(SEEDS.loose, 51),
      );
      // Retain the work by ID before the result supplies its library DOI.
      const id = nth(SEEDS.loose, 52);
      await openCitationCenterReferences({
        remote: { id },
        view: "references",
      });
      await until(() => selected(win) === "remote:id:" + id, "retained remote");
      for (const view of ["references", "citations"] as const) {
        await open(loose, "references");
        await entry(52, view);
        await until(() => selected(win) !== keyOf(loose), "the result opens");
        assert.equal(
          selected(win),
          keyOf(b),
          "The result opens the monitored copy despite the retained remote in " +
            view,
        );
        await shows(win, "b", view);
        assert.equal(listFilter(win), "unread");
      }
    });

    it("keeps All on an internal row, result and comparison, and follows the next Zotero request", async function () {
      await open(c);
      const win = await only();
      await shows(win, "c");
      await openTracker();
      assert.equal(listFilter(win), "all");
      paperRow(win, a).click();
      await shows(win, "a");
      assert.equal(listFilter(win), "all");
      await openWork("remote");
      await shows(win, "remote");
      assert.equal(listFilter(win), "all");
      await open(a);
      await shows(win, "a");
      assert.equal(listFilter(win), "unread");
      part(win, "all").click();
      await compare(b);
      const other = (await centers()).at(-1)!;
      await shows(other, "b");
      assert.equal(listFilter(other), "all");
      assert.equal(listFilter(win), "all");
    });
  });

  describe("Where an entry goes", function () {
    it("opens one, and shows every further paper in it, whatever the entry", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      await openUnread(b);
      await showsUnread(win, "b");
      await open(c, "references");
      await shows(win, "c", "references");
      await open(loose, "citations-map");
      await shows(win, "loose", "citations-map");
      await openWork("remote", "references");
      await shows(win, "remote", "references");
      assert.strictEqual(await only("no entry opens a second one"), win);
    });

    it("keeps the paper that is open for Open Zotero Craft, and shows its view", async function () {
      await open(loose, "references");
      const win = await only();
      await shows(win, "loose", "references");
      await openTracker();
      await shows(win, "loose", "citations");
      assert.strictEqual(await only(), win);
    });

    it("goes to the Unread list for the notice without a paper: a new window with the first paper of it, an open one also with the paper it shows", async function () {
      await openUnread();
      const win = await only();
      await showsUnread(win, "a");
      part(win, "all").click();
      await open(c);
      await shows(win, "c");
      await openUnread();
      await until(
        () => listFilter(win) === "unread" && resultFilter(win) === "new",
        "both filters on Unread",
      );
      assert.equal(selected(win), nameOf("c"), "the second notice keeps C");
      assert.isEmpty(rows(win), "C has no unread work");
      assert.strictEqual(await only(), win);
    });

    it("comes to the front with its size and its place", async function () {
      await open(a);
      const win = await only();
      // It is brought to the middle of the screen a moment after it has loaded.
      await until(() => win.screenX > win.screen.availLeft, "in the middle");
      win.resizeTo(1000, 640);
      win.moveTo(40, 30);
      const place = () => [
        ...[win.outerWidth, win.outerHeight],
        ...[win.screenX, win.screenY],
      ];
      await until(() => place().join() === "1000,640,40,30", "moved");
      await toFront(Zotero.getMainWindow());
      assert.isFalse(win.document.hasFocus());
      await open(b);
      await shows(win, "b");
      await until(() => win.document.hasFocus(), "it comes to the front");
      assert.deepEqual(place(), [1000, 640, 40, 30]);
      assert.strictEqual(await only(), win);
    });

    it("goes to the window used last, a comparison window too, and restores it", async function () {
      await needWindowManager(this);
      await open(a);
      const first = await only();
      await shows(first, "a");
      part(first, "all").click();
      // By the menu of the list, the only way to a second window.
      paperRow(first, b).dispatchEvent(
        new first.MouseEvent("contextmenu", { bubbles: true }),
      );
      const entry = [
        ...first.document.querySelectorAll(
          "#zotero-craft-location-popup menuitem",
        ),
      ].find(
        (one) =>
          one.getAttribute("label") ===
          getString("citation-action-open-new-window"),
      )!;
      entry.dispatchEvent(new first.Event("command", { bubbles: true }));
      await until(
        () => windows.filter(({ closed }) => !closed).length === 2,
        "Open in New Window",
      );
      const [, second] = await centers();
      await shows(second!, "b");
      assert.equal(listFilter(second!), "all");
      await toFront(second!);
      second!.minimize();
      await until(() => minimized(second!), "minimized");
      await open(c);
      await until(() => !minimized(second!), "it is restored");
      await shows(second!, "c");
      await shows(first, "a");
      // The user goes back to the first one.
      await toFront(first);
      await openUnread(b);
      await showsUnread(first, "b");
      await shows(second!, "c");
      assert.lengthOf(await centers(), 2);
    });

    it("goes to the one that is left as soon as the other is closed, and opens one when none is", async function () {
      await open(a);
      const first = await only();
      await compare(b);
      const second = (await centers())[1]!;
      await shows(second, "b");
      await toFront(second);
      second.close();
      await open(c);
      assert.strictEqual(await only("the first is left"), first);
      await shows(first, "c");
      first.close();
      await openUnread(a);
      const next = await only("another one");
      assert.notStrictEqual(next, first);
      await showsUnread(next, "a");
    });

    it("goes to a window that is still starting, from the moment it was asked for", async function () {
      await open(a);
      const first = await only();
      await shows(first, "a");
      const comparing = compare(b);
      const late = open(c, "references");
      await Promise.all([comparing, late]);
      const found = await centers();
      assert.lengthOf(found, 2);
      await shows(found[1]!, "c", "references");
      await shows(first, "a");
    });

    it("hands a request over at once: no promise waits for a read or for the window of another", async function () {
      hold(() => true);
      const ended: string[] = [];
      let built = false;
      const first = open(loose).then(() => {
        built = windows.some(({ document }) =>
          document.getElementById("citation-center-layout"),
        );
        ended.push("the first");
      });
      const second = openWork("remote").then(() => ended.push("the second"));
      await second;
      assert.deepEqual(
        ended,
        ["the second"],
        "it does not wait for the window",
      );
      await first;
      assert.isTrue(built, "the layout is there when the first one ends");
      const win = await only();
      await until(
        () => selected(win) === nameOf("remote"),
        "the second is open while nothing is read",
      );
      await open(b);
      assert.strictEqual(await only(), win);
      go();
      await shows(win, "b");
    });

    it("reports a start that fails and opens a window for the next entry", async function () {
      const main = Zotero.getMainWindow();
      const { openDialog } = main;
      const failure = new Error("No window can be opened (made up)");
      main.openDialog = (() => {
        throw failure;
      }) as typeof openDialog;
      try {
        const told = await reported(() => open(a));
        assert.isTrue(
          told.some((report) => tells(report, failure)),
          "it is reported with its cause",
        );
      } finally {
        main.openDialog = openDialog;
      }
      await open(b);
      await shows(await only(), "b");
    });

    it("opens another window after one that could not be built", async function () {
      const { register } = CenterCleanup.prototype;
      const failure = new Error("Injected initialization failure");
      CenterCleanup.prototype.register = function (slot, action) {
        register.call(this, slot, action);
        if (slot === "map") throw failure;
      };
      try {
        const told = await reported(async () => {
          await open(a);
          await until(
            () => windows.length && windows.every(({ closed }) => closed),
            "it closes itself",
          );
        });
        assert.isTrue(
          told.some((report) => tells(report, failure)),
          "it is reported with its cause",
        );
        await until(
          () => windows.length && windows.every(({ closed }) => closed),
          "it closes itself",
        );
      } finally {
        CenterCleanup.prototype.register = register;
      }
      await open(b);
      await shows(await only(), "b");
    });

    it("opens no second window when the system refuses the focus", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      await toFront(Zotero.getMainWindow());
      win.focus = () => {};
      await open(b);
      await shows(win, "b");
      await openUnread(a);
      await showsUnread(win, "a");
      assert.isFalse(win.document.hasFocus(), "the focus was refused");
      assert.strictEqual(await only(), win);
    });

    it("keeps what is opened from a row in the window of the row", async function () {
      // Two windows on the same work: each has an id of its own.
      const both: Window[] = [];
      for (const independent of [false, true]) {
        await openCitationCenterReferences({
          ...{ remote: { id: SEEDS.remote }, view: "references" },
          independent,
        });
        both.push((await centers()).at(-1)!);
        await shows(both.at(-1)!, "remote", "references");
      }
      const [first, second] = both as [Window, Window];
      assert.lengthOf(await centers(), 2);
      const fromRow = (win: Window, view: CenterViewChoice) => {
        const [row] = rows(win);
        const id = workOf(row!);
        row!.querySelector<HTMLElement>("button[aria-haspopup]")!.click();
        [
          ...win.document.querySelectorAll(
            "#zotero-craft-location-popup menuitem",
          ),
        ]
          .find(
            (entry) =>
              entry.getAttribute("label") === centerViewMenuLabel(view),
          )!
          .dispatchEvent(new win.Event("command", { bubbles: true }));
        return `remote:id:${id}`;
      };
      await toFront(second);
      // The command of the first window's row, though the second was used last.
      const inFirst = fromRow(first, "citations");
      await until(() => selected(first) === inFirst, "in the first");
      assert.equal(shownView(first.document), "citations");
      await shows(second, "remote", "references");
      await toFront(first);
      const inSecond = fromRow(second, "citations-map");
      await until(() => selected(second) === inSecond, "in the second");
      assert.equal(shownView(second.document), "citations-map");
      assert.equal(shownView(first.document), "citations", "it stays");
      assert.lengthOf(await centers(), 2);
    });

    it("shows a paper that is not in the list as it shows a kept one, and monitors nothing", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      // A chosen part keeps an unmonitored work in the footer.
      await open(loose);
      await shows(win, "loose");
      part(win, "unread").click();
      for (const [name, title, reason] of [
        ["loose", "Not monitored", "citation-center-open-not-monitored"],
        [
          "remote",
          `Work ${SEEDS.remote}`,
          "citation-center-open-not-monitored",
        ],
        ["c", "Paper C", "citation-center-open-not-unread"],
      ] as const) {
        if (name === "remote") await openWork(name);
        if (name === "c") {
          await open(c);
          await shows(win, "c");
          part(win, "unread").click();
        }
        await shows(win, name);
        assert.equal(listFilter(win), "unread", "the filter of the list stays");
        assert.notExists(
          $(win, `[data-citation-center-paper-key="${nameOf(name)}"]`),
        );
        const said = () =>
          [
            ...win.document.querySelectorAll(
              '#citation-center-sidebar-footer [data-pane-status="open-work"] .cc-open-work > *',
            ),
          ].map((words) => words.textContent);
        const wanted = [title, getString(reason)];
        await until(
          () => said().join("|") === wanted.join("|"),
          `the footer of the list names ${name}`,
        ).catch(() => assert.deepEqual(said(), wanted));
      }
      assert.isFalse(isPaperEffectivelyMonitored(loose));
      part(win, "all").click();
      assert.sameMembers(
        [
          ...win.document.querySelectorAll("[data-citation-center-paper-key]"),
        ].map((row) => row.getAttribute("data-citation-center-paper-key")),
        [a, b, c].map(keyOf),
      );
    });
  });

  describe("The last request", function () {
    const cases: [
      string,
      () => {
        requests: (() => Promise<void>)[];
        shows: (win: Window) => Promise<void>;
      },
    ][] = [
      [
        "A, then B",
        () => ({
          requests: [() => open(a), () => open(b)],
          shows: (win) => shows(win, "b"),
        }),
      ],
      [
        "A, B, then A",
        () => ({
          requests: [() => open(a), () => open(b), () => open(a)],
          shows: (win) => shows(win, "a"),
        }),
      ],
      [
        "Open, then Unread for A",
        () => ({
          requests: [() => open(a), () => openUnread(a)],
          shows: (win) => showsUnread(win, "a"),
        }),
      ],
      [
        "Unread for A, then Unread for B",
        () => ({
          requests: [() => openUnread(a), () => openUnread(b)],
          shows: (win) => showsUnread(win, "b"),
        }),
      ],
      [
        "Unread for A, then Open for a remote work",
        () => ({
          requests: [() => openUnread(a), () => openWork("remote")],
          shows: (win) => shows(win, "remote"),
        }),
      ],
      [
        "A in two views",
        () => ({
          requests: [() => open(a), () => open(a, "references")],
          shows: (win) => shows(win, "a", "references"),
        }),
      ],
      [
        "B, then Open Zotero Craft",
        () => ({
          requests: [() => open(b, "references"), () => openTracker()],
          shows: (win) => shows(win, "b"),
        }),
      ],
    ];

    for (const [name, make] of cases) {
      it(`wins before the window has loaded: ${name}`, async function () {
        const { requests, shows: assertShown } = make();
        await Promise.all(requests.map((request) => request()));
        const win = await only();
        await assertShown(win);
        await pause();
        await assertShown(win);
        assert.strictEqual(await only(), win);
      });

      it(`wins in a window that is open: ${name}`, async function () {
        await open(c);
        const win = await only();
        await shows(win, "c");
        const { requests, shows: assertShown } = make();
        await Promise.all(requests.map((request) => request()));
        await assertShown(win);
        await pause();
        await assertShown(win);
        assert.strictEqual(await only(), win);
      });
    }

    for (const next of ["Open", "Unread"] as const)
      it(`is shown while another paper is read, whose late answer paints nothing: ${next}`, async function () {
        hold(citing("loose"));
        await open(loose);
        const win = await only();
        await until(() => asked.some(citing("loose")), "it is read");
        assert.equal(selected(win), nameOf("loose"));
        const assertShown = () =>
          next === "Open" ? shows(win, "b") : showsUnread(win, "b");
        await (next === "Open" ? open(b) : openUnread(b));
        await assertShown();
        assert.strictEqual(await only(), win);
        const before = rows(win);
        go();
        await pause();
        await assertShown();
        assert.deepEqual(rows(win), before, "the same rows");
        assert.notExists(
          [...win.document.querySelectorAll(".cc-pane-progress")].find(
            (row) => (row as HTMLElement).getClientRects().length,
          ),
          "no read is reported",
        );
      });

    it("is dropped only when it is the same as one that is outstanding", async function () {
      const first = (query: RelationshipQuery) =>
        query.kind === "work" && query.target.value === SEEDS.other;
      hold((query) => first(query) || citing("other")(query));
      await Promise.all([openWork("other"), openWork("other")]);
      const win = await only();
      await until(() => asked.some(first), "it is read");
      await openWork("other");
      await pause();
      go();
      await shows(win, "other");
      assert.lengthOf(asked.filter(first), 1, "one read of the work");
      assert.lengthOf(asked.filter(citing("other")), 1, "and of its citations");
    });

    it("sets both sides to Unread again once the user has chosen otherwise", async function () {
      await openUnread(a);
      const win = await only();
      await showsUnread(win, "a");
      pick(win, "all");
      part(win, "all").click();
      await until(() => rows(win).length > 1, "all citations");
      await openUnread(a);
      await showsUnread(win, "a");
      // Also over a result filter that the paper has kept, by two quick entries.
      pick(win, "all");
      part(win, "all").click();
      await until(() => rows(win).length > 1, "all citations");
      await open(b);
      await shows(win, "b");
      await Promise.all([open(a), openUnread(a)]);
      await showsUnread(win, "a");
      assert.strictEqual(await only(), win);
    });

    it("gives way to a click that follows it at once: a paper, the filter of the list, that of the results", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      const request = openUnread(b);
      // A has an unread citation too: its row is there under each filter.
      paperRow(win, a).click();
      await request;
      await pause();
      await shows(win, "a");

      part(win, "unread").click();
      const unread = openUnread(b);
      part(win, "all").click();
      await unread;
      await pause();
      assert.equal(listFilter(win), "all");

      await open(a);
      await shows(win, "a");
      const same = openUnread(a);
      pick(win, "all");
      await same;
      await pause();
      await shows(win, "a");
      assert.equal(resultFilter(win), "all");
      assert.strictEqual(await only(), win);
    });
  });

  describe("A check that was asked for", function () {
    /** The papers whose citing works OpenAlex was asked for. */
    const checked: string[] = [];
    let answer = () => {};
    let failRequest: (error: Error) => void;
    let cancelled = false;
    /** Nothing while a write goes on. */
    const lastCheck = (item: Zotero.Item) => {
      const summary = runtime.projection.summary(itemPath(item));
      return summary.kind === "value"
        ? summary.value!.lastCheck!.at
        : undefined;
    };
    const checkedSince = (item: Zotero.Item, before: string | undefined) => {
      const at = lastCheck(item);
      return at !== undefined && at !== before;
    };
    const recheck = (item: Zotero.Item) =>
      showCitationCenter({
        ...{ focusedItem: item, refreshFocused: true },
        view: "citations",
      });

    /** Runs a case with a service whose answers wait for `answer`. Not a hook: the
     * runner tells the result of a case by the same function of Zotero. */
    async function whileAnswersWait(run: () => Promise<void>): Promise<void> {
      checked.length = 0;
      cancelled = false;
      const works: Record<string, readonly string[]> = {
        [SEEDS.a]: [...READ_OF_A, UNREAD_OF_A],
        [SEEDS.b]: [...READ_OF_B, UNREAD_OF_B],
        [SEEDS.c]: READ_OF_C,
      };
      const undo = await fakeCitingService(f, (seed) =>
        works[seed]!.map((id) => citingWork(id)),
      );
      const { request } = Zotero.HTTP;
      const waiting = new Promise<void>((resolve) => (answer = resolve));
      // Each answer waits; a check that is given up ends as with Zotero.
      Zotero.HTTP.request = ((method: string, url: string, options: object) => {
        const seed = /cites:(W\d+)/.exec(decodeURIComponent(url))?.[1];
        if (seed) checked.push(seed);
        return new Promise((resolve, reject) => {
          (
            options as { cancellerReceiver?(cancel: () => void): void }
          ).cancellerReceiver?.(() => {
            cancelled = true;
            reject(new Error("cancelled"));
          });
          let failed = false;
          failRequest = (error) => {
            failed = true;
            reject(error);
          };
          void waiting.then(() => {
            if (!cancelled && !failed)
              void request
                .call(Zotero.HTTP, method, url, options)
                .then(resolve, reject);
          });
        });
      }) as typeof Zotero.HTTP.request;
      try {
        await run();
      } finally {
        answer();
        undo();
      }
    }

    const progress = (win: Window) =>
      $(win, "#citation-center-detail-progress");
    const batch = async (win: Window) => {
      const button = $<HTMLButtonElement>(win, "#citation-center-refresh-all");
      await until(() => !button.disabled, "Check All enabled");
      button.click();
      await until(
        () => button.hasAttribute("data-checking") && checked.length,
        "Check All started",
      );
      return button;
    };

    it("reads a remote list during Check All", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const button = await batch(win);
        await openWork("remote");
        await shows(win, "remote");
        assert.isTrue(button.hasAttribute("data-checking"));
        answer();
        await until(
          () => !button.hasAttribute("data-checking"),
          "Check All finished",
        );
      });
    });

    it("keeps one requested check per paper behind Check All", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const button = await batch(win);
        await recheck(b);
        await shows(win, "b");
        await Promise.all([recheck(b), open(c)]);
        assert.lengthOf(checked, 1, "a displaced request also waits");
        await shows(win, "c");
        answer();
        await until(
          () => !button.hasAttribute("data-checking") && !button.disabled,
          "both kinds of check settled",
        );
        assert.lengthOf(
          checked,
          4,
          "three batch requests and one accepted check",
        );
        assert.sameMembers(checked.slice(0, 3), [SEEDS.a, SEEDS.b, SEEDS.c]);
        assert.equal(checked[3], SEEDS.b);
      });
    });

    for (const start of ["before the list", "during its construction"])
      it(`keeps the footer failure and finishes the list when Check starts ${start}`, function () {
        return whileAnswersWait(async () => {
          const works = Array.from(
            { length: 520 },
            (_, i) => "W970" + String(i).padStart(3, "0"),
          );
          await runtime.recordCheck({
            paper: itemPath(c),
            seed: SEEDS.c,
            at: new Date().toISOString(),
            complete: true,
            totalCount: works.length,
            works: works.map((id) => ({ id })),
          });
          await open(b);
          const win = await only();
          await shows(win, "b");
          await whenUnreadViewSettled(win, "center-detail");
          const gate = deferred();
          // The store yields twice, then the first slice of the model.
          let slices = 0;
          setUnreadPublicationBatchHook(async ({ view }) => {
            if (view === "center-detail" && ++slices === 3) await gate.promise;
          });
          try {
            if (start === "before the list") {
              await Promise.all([recheck(c), open(c, "references")]);
              await shows(win, "c", "references");
              await until(() => checked.length, "C started");
            }
            const selection = open(c);
            await until(() => slices >= 3, "the first model slice");
            assert.isEmpty(rows(win));
            if (start === "during its construction") await recheck(c);
            await until(() => checked.includes(SEEDS.c), "C in flight");
            await until(
              () => progress(win).style.display === "grid",
              "Check owns the footer",
            );
            await reported(async () => {
              failRequest(
                Object.assign(new Error("check failed"), { status: 400 }),
              );
              await until(
                () => progress(win).style.display === "none",
                "failed",
              );
            });
            const retry = () =>
              $(
                win,
                "#citation-center-citations-footer .cc-pane-message[role=alert] button",
              );
            assert.equal(
              retry()?.textContent,
              getString("citation-center-retry"),
            );
            gate.resolve();
            await selection;
            await whenUnreadViewSettled(win, "center-detail");
            await until(() => rows(win).length === 50, "first page");
            assert.equal(
              retry()?.textContent,
              getString("citation-center-retry"),
            );
          } finally {
            setUnreadPublicationBatchHook(undefined);
            gate.resolve();
            await runtime.recordCheck({
              paper: itemPath(c),
              seed: SEEDS.c,
              at: new Date().toISOString(),
              complete: true,
              totalCount: 1,
              works: READ_OF_C.map((id) => ({ id })),
            });
          }
        });
      });

    it("joins a displaced check in Citations and reports its failure", function () {
      return whileAnswersWait(async () => {
        await Promise.all([recheck(a), open(a, "references")]);
        const win = await only();
        await shows(win, "a", "references");
        await until(() => checked.length, "A in flight");
        await open(a);
        await until(
          () => progress(win).style.display === "grid",
          "the waiting check is visible",
        );
        const failure = Object.assign(new Error("fixture check failed"), {
          status: 400,
        });
        const expected = getString("citation-center-load-failed", {
          args: {
            reason: getString("openalex-error-http", { args: { status: 400 } }),
          },
        });
        await reported(async () => {
          failRequest(failure);
          await until(
            () => progress(win).style.display === "none",
            "the failure was reported",
          );
        });
        assert.equal(progress(win).style.display, "none");
        await shows(win, "a");
        await whenUnreadViewSettled(win, "center-detail");
        const row = $(
          win,
          "#citation-center-citations-footer .cc-pane-message[role='alert']",
        );
        assert.include(row.textContent, expected);
        assert.lengthOf(checked, 1, "the request stopped at the first failure");
        assert.include(row.textContent, getString("citation-center-retry"));
        assert.notInclude(
          $(win, "#citation-center-detail").textContent,
          expected,
        );
      });
    });

    it("shows the stored list and Cancel together on the first Check", function () {
      return whileAnswersWait(async () => {
        await recheck(a);
        const win = await only();
        await until(() => checked.length, "checking");
        await shows(win, "a");
        assert.equal(progress(win).style.display, "grid");
        $<HTMLButtonElement>(
          win,
          "#citation-center-detail-progress-cancel",
        ).click();
        await until(() => cancelled, "cancelled");
      });
    });

    it("releases Check All when its first progress paint throws", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const all = $<HTMLButtonElement>(win, "#citation-center-refresh-all");
        await until(() => !all.disabled, "Check All");
        const original = PaneFooter.prototype.setProgress;
        const failure = new Error("batch paint");
        let injected = false;
        PaneFooter.prototype.setProgress = function (value) {
          if (value && !injected) {
            injected = true;
            throw failure;
          }
          original.call(this, value);
        };
        try {
          await reported(async () => {
            all.click();
            await until(() => injected, "batch painting");
          });
        } finally {
          PaneFooter.prototype.setProgress = original;
        }
        await recheck(b);
        await until(
          () => checked.includes(SEEDS.b),
          "B runs after the paint failed",
        );
        assert.isFalse(all.hasAttribute("data-checking"));
        assert.deepEqual(checked, [SEEDS.b]);
      });
    });

    it("returns to a running check and cancels it", function () {
      return whileAnswersWait(async () => {
        await Promise.all([recheck(a), openUnread(a)]);
        const win = await only();
        await until(() => checked.length, "A in flight");
        await open(b);
        await shows(win, "b");
        await open(a);
        await until(
          () => progress(win).style.display === "grid",
          "A has progress again",
        );
        $<HTMLButtonElement>(
          win,
          "#citation-center-detail-progress-cancel",
        ).click();
        await until(
          () => cancelled && progress(win).style.display === "none",
          "A cancelled",
        );
        assert.deepEqual(checked, [SEEDS.a]);
      });
    });

    it("drops the waiting check when the window closes", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        await batch(win);
        await Promise.all([recheck(b), open(c)]);
        await shows(win, "c");
        win.close();
        await until(() => win.closed && cancelled, "the batch was stopped");
        answer();
        await open(a);
        await shows(await only(), "a");
        assert.lengthOf(checked, 1);
      });
    });

    it("releases the check when painting its progress throws", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const all = $<HTMLButtonElement>(win, "#citation-center-refresh-all");
        await until(() => !all.disabled, "checks available");
        const failure = new Error("progress paint failed");
        let initial: string | undefined;
        const original = PaneFooter.prototype.setProgress;
        let injected = false;
        PaneFooter.prototype.setProgress = function (value) {
          if (value && !injected) {
            initial = value.text;
            injected = true;
            throw failure;
          }
          original.call(this, value);
        };
        try {
          const errors = await reported(async () => {
            await recheck(a);
            await until(() => injected, "the progress paint");
          });
          assert.isTrue(errors.some((error) => tells(error, failure)));
          assert.equal(initial, getString("citation-window-waiting-check"));
          await until(() => !all.disabled, "Check All available again");
          assert.equal(progress(win).style.display, "none");
        } finally {
          PaneFooter.prototype.setProgress = original;
        }
      });
    });

    for (const when of ["before the window has loaded", "while it runs"])
      it(`goes on for its paper when another one is opened ${when}`, function () {
        return whileAnswersWait(async () => {
          const before = lastCheck(a);
          const others = [b, c].map(lastCheck);
          const calls = [recheck(a), recheck(a)];
          if (when === "while it runs")
            await until(() => checked.length, "the check runs");
          calls.push(open(b));
          await Promise.all(calls);
          const win = await only();
          await shows(win, "b");
          await until(() => checked.length, "A is checked");
          answer();
          await until(() => checkedSince(a, before), "the check of A is kept");
          await pause();
          await shows(win, "b");
          assert.deepEqual(checked, [SEEDS.a], "once, and no other paper");
          assert.deepEqual([b, c].map(lastCheck), others);
        });
      });

    // A click in the list is the same switch as an entry.
    it("goes on for its paper when another one is chosen in the list", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const before = lastCheck(a);
        const others = [b, c].map(lastCheck);
        const check = $<HTMLButtonElement>(
          win,
          "#citation-center-refresh-selected",
        );
        await until(() => !check.disabled, "Check");
        check.click();
        await until(() => checked.length, "the check runs");
        paperRow(win, b).click();
        await shows(win, "b");
        await pause();
        answer();
        await until(() => checkedSince(a, before), "the check of A is kept");
        await pause();
        await shows(win, "b");
        assert.deepEqual(checked, [SEEDS.a], "once, and no other paper");
        assert.deepEqual([b, c].map(lastCheck), others);
        assert.strictEqual(await only(), win);
      });
    });

    it("of all papers goes on through a switch", function () {
      return whileAnswersWait(async () => {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const all = [a, b, c];
        const before = all.map(lastCheck);
        const checkAll = $<HTMLButtonElement>(
          win,
          "#citation-center-refresh-all",
        );
        const checking = () => checkAll.hasAttribute("data-checking");
        await until(() => !checkAll.disabled, "Check All");
        checkAll.click();
        await until(() => checking() && checked.length, "the checks run");
        await open(b);
        await shows(win, "b");
        assert.isTrue(checking(), "they go on");
        answer();
        await until(() => !checking(), "the end");
        assert.sameMembers(checked, [SEEDS.a, SEEDS.b, SEEDS.c]);
        for (const [n, item] of all.entries())
          await until(
            () => checkedSince(item, before[n]),
            `the check of ${item.getDisplayTitle()} is kept`,
          );
        await shows(win, "b");
        assert.strictEqual(await only(), win);
      });
    });
  });

  it("moves focus from a References action to the shown Citations view on Check", async function () {
    await open(loose, "references");
    const win = await only();
    await shows(win, "loose", "references");
    const button =
      rows(win)[0]!.querySelector<HTMLButtonElement>("button:enabled")!;
    button.focus();
    assert.strictEqual(win.document.activeElement, button);
    await showCitationCenter({
      focusedItem: loose,
      refreshFocused: true,
      view: "citations",
    });
    await shows(win, "loose");
    await until(
      () => win.document.activeElement === viewEntry(win.document, "list"),
      "focus on Citations",
    );
  });

  it("keeps the last read-only cards through a cancelled Check and a store publication", async function () {
    await open(loose);
    const win = await only();
    await shows(win, "loose");
    const cards = rows(win).map(workOf);
    assert.isNotEmpty(cards);
    await until(
      () => $(win, "#citation-center-detail-progress").style.display === "none",
      "first read complete",
    );
    const before = asked.filter(citing("loose")).length;
    hold(citing("loose"));
    try {
      await showCitationCenter({
        focusedItem: loose,
        refreshFocused: true,
        view: "citations",
      });
      await until(
        () => asked.filter(citing("loose")).length > before,
        "fresh request",
      );
      $<HTMLButtonElement>(
        win,
        "#citation-center-detail-progress-cancel",
      ).click();
      go();
      await until(
        () =>
          $(win, "#citation-center-detail-progress").style.display === "none",
        "cancelled read",
      );
      await runtime.recordCheck({
        paper: itemPath(c),
        seed: SEEDS.c,
        at: new Date().toISOString(),
        complete: true,
        totalCount: 1,
        works: [{ id: "W970000" }],
      });
      await whenUnreadViewSettled(win, "center-detail");
      assert.deepEqual(rows(win).map(workOf), cards);
    } finally {
      go();
      await runtime.recordCheck({
        paper: itemPath(c),
        seed: SEEDS.c,
        at: new Date().toISOString(),
        complete: true,
        totalCount: READ_OF_C.length,
        works: READ_OF_C.map((id) => ({ id })),
      });
    }
  });

  it("keeps fresh citations when a store read finishes after Stop and Check", async function () {
    await open(c);
    const win = await only();
    await shows(win, "c");
    await whenUnreadViewSettled(win, "center-detail");
    const gate = deferred();
    let heldRead = false;
    // C's single stored card never reaches a detail batch boundary. Hold
    // the snapshot before storePaperResults can prepare that card.
    const { citations } = runtime;
    runtime.citations = async (path) => {
      const read = await citations.call(runtime, path);
      if (path === itemPath(c) && read.kind === "value") {
        heldRead = true;
        await gate.promise;
      }
      return read;
    };
    try {
      await setPapersMonitored([c], false);
      await until(() => heldRead, "store read after Stop");
      const before = asked.filter(citing("c")).length;
      await showCitationCenter({
        focusedItem: c,
        refreshFocused: true,
        view: "citations",
      });
      await until(
        () =>
          asked.filter(citing("c")).length > before &&
          rows(win).length === 2 &&
          $(win, "#citation-center-detail-progress").style.display === "none",
        "fresh read-only list",
      );
      gate.resolve();
      await whenUnreadViewSettled(win, "center-detail");
      assert.sameMembers(rows(win).map(workOf), [
        nth(SEEDS.c, 1),
        nth(SEEDS.c, 2),
      ]);
    } finally {
      gate.resolve();
      runtime.citations = citations;
      await setPapersMonitored([c], true);
    }
  });

  it("checks a previously read unmonitored paper from References", async function () {
    await open(loose);
    const win = await only();
    await shows(win, "loose");
    await until(
      () => $(win, "#citation-center-detail-progress").style.display === "none",
      "read complete",
    );
    await open(loose, "references");
    await shows(win, "loose", "references");
    const before = asked.filter(citing("loose")).length;
    await showCitationCenter({
      focusedItem: loose,
      refreshFocused: true,
      view: "citations",
    });
    await until(
      () => asked.filter(citing("loose")).length === before + 1,
      "fresh citations after References",
    );
    await shows(win, "loose");
  });

  it("does not restart a read-only Check until the list has arrived", async function () {
    hold(citing("loose"));
    await open(loose);
    const win = await only();
    await until(() => asked.some(citing("loose")), "read started");
    const check = () =>
      showCitationCenter({
        focusedItem: loose,
        refreshFocused: true,
        view: "citations",
      });
    const pane = $(win, "#citation-center-detail");
    const changes: MutationRecord[] = [];
    const watcher = new (win as Window & typeof globalThis).MutationObserver(
      (records) => changes.push(...records),
    );
    try {
      watcher.observe(pane, { childList: true });
      await check();
      changes.push(...watcher.takeRecords());
      assert.isEmpty(changes, "no second loading state");
      assert.isEmpty(
        aborted.filter(citing("loose")),
        "the original request is still running",
      );
    } finally {
      watcher.disconnect();
      go();
    }
    await shows(win, "loose");
    await until(
      () => $(win, "#citation-center-detail-progress").style.display === "none",
      "the first read finished",
    );
    assert.lengthOf(asked.filter(citing("loose")), 1, "exactly one request");
    assert.isEmpty(aborted.filter(citing("loose")));
    const before = asked.filter(citing("loose")).length;
    await check();
    await until(
      () => asked.filter(citing("loose")).length === before + 1,
      "a fresh read",
    );
    await shows(win, "loose");
  });

  describe("A switch", function () {
    for (const [where, index, way] of [
      ["near the top", 4, ""],
      ["beyond the first rows that are painted", 28, ""],
      ["also after leaving again at once", 28, "hurried"],
      ["also when it was left through the References", 28, "references"],
    ] as const)
      it(`brings the filter and the place in the list of results back, ${where}`, async function () {
        await open(a);
        const win = await only();
        await shows(win, "a");
        const detail = $(win, "#citation-center-detail");
        pick(win, "all");
        await allOfA(win);
        rows(win)[index]!.scrollIntoView();
        await pause();
        // The place is that of the work that is read: a row that was not yet in view has a
        // guessed height, so the same place can be another distance from the top.
        const at = (id: string) => {
          const row = rows(win).find((one) => workOf(one) === id);
          return (
            row &&
            row.getBoundingClientRect().top - detail.getBoundingClientRect().top
          );
        };
        const read = workOf(rows(win)[index]!);
        assert.closeTo(at(read)!, 0, 60, "the row stands at the top");
        const place = at(read)!;
        const other = way === "references" ? "references" : "citations";
        if (other === "references") {
          await open(a, other);
          await until(
            () => shownView(win.document) === other,
            "the References of A",
          );
        }
        await open(b, other);
        await until(
          () =>
            selected(win) === nameOf("b") && shownView(win.document) === other,
          "B is shown",
        );
        if (way === "hurried") {
          await open(a);
          await shows(win, "a");
          await open(b);
          await shows(win, "b");
        }
        await open(a);
        await shows(win, "a");
        assert.equal(resultFilter(win), "all");
        // A long list is painted in parts; the last one must not move the place.
        await allOfA(win);
        await until(
          () => at(read) !== undefined && Math.abs(at(read)! - place) <= 2,
          "the place comes back",
        ).catch(() => assert.equal(at(read), place));
        assert.strictEqual(await only(), win);
      });

    it("moves nothing for the same paper on the same view", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      const detail = $(win, "#citation-center-detail");
      pick(win, "all");
      await allOfA(win);
      await toFront(win);
      // The first action of a row can be greyed and then takes no focus.
      const place = rows(win)[8]!.querySelector<HTMLButtonElement>(
        "button:not(:disabled)",
      )!;
      place.focus();
      assert.strictEqual(win.document.activeElement, place);
      await scrollTo(detail, 300);
      const before = rows(win);
      for (const again of [() => open(a), () => openTracker()]) {
        await again();
        await pause();
        assert.deepEqual(rows(win), before, "the same rows");
        assert.equal(detail.scrollTop, 300);
        assert.equal(resultFilter(win), "all");
        assert.strictEqual(win.document.activeElement, place);
      }
      assert.strictEqual(await only(), win);
    });

    /** What stands over the content, each with how it opens and whether it is open. */
    const covers = (win: Window, item: Zotero.Item, node: string) => {
      const info = $(win, "#citation-center-paper-info");
      // The menu comes into the window with its first use.
      const menu = () =>
        win.document.getElementById(
          "zotero-craft-location-popup",
        ) as XULMenuPopupElement | null;
      const card = () => $(win, '#citation-center-map [data-map-card="node"]');
      return {
        info: {
          open: () =>
            $<HTMLButtonElement>(
              win,
              "#citation-center-paper-info-button",
            ).click(),
          is: () => !info.hidden,
        },
        menu: {
          open: () =>
            paperRow(win, item).dispatchEvent(
              new win.MouseEvent("contextmenu", { bubbles: true }),
            ),
          is: () => menu()?.state === "open",
        },
        card: {
          // The key for the menu and the right button both give this event.
          open: () =>
            $(
              win,
              `#citation-center-map [data-map-node="${node}"]`,
            ).dispatchEvent(
              new win.MouseEvent("contextmenu", { bubbles: true }),
            ),
          is: () => !card().hidden,
        },
        full: {
          open: () =>
            $(win, "#citation-center-map [data-map-fullscreen]").click(),
          is: () =>
            $(win, "#citation-center-layout").getAttribute(
              "data-map-fullscreen",
            ) === "true",
        },
      };
    };

    it("closes them for what is shown already, too, and moves nothing: a list", async function () {
      await open(a);
      const win = await only();
      await shows(win, "a");
      await until(() => win.screenX > win.screen.availLeft, "in the middle");
      part(win, "all").click();
      // So low that the three papers do not have room.
      win.resizeTo(win.outerWidth, 260);
      const papers = $(win, "#citation-center-paper-list > .cc-paper-rows");
      const detail = $(win, "#citation-center-detail");
      await until(
        () => papers.scrollHeight > papers.clientHeight + 20,
        "the papers scroll",
      );
      pick(win, "all");
      await allOfA(win);
      await scrollTo(detail, 300);
      await scrollTo(papers, 15);
      const place = () => [papers.scrollTop, detail.scrollTop];
      const before = { place: place(), rows: rows(win) };
      assert.equal(before.place[1], 300);
      const { info, menu } = covers(win, a, "");
      for (const [name, cover] of Object.entries({ info, menu })) {
        cover.open();
        await until(cover.is, `${name} is open`);
        await openTracker();
        await until(() => !cover.is(), `${name} closes`);
        await pause();
        assert.deepEqual(place(), before.place, name);
        assert.deepEqual(rows(win), before.rows, `${name}: the same rows`);
        assert.equal(listFilter(win), "all");
        assert.equal(resultFilter(win), "all");
      }
      assert.strictEqual(await only(), win);
    });

    it("closes them for what is shown already, too, and moves nothing: a Map", async function () {
      await open(a, "references-map");
      const win = await only();
      await shows(win, "a", "references-map");
      const svg = () => $(win, "#citation-center-map svg[viewBox]");
      // A card marks its work, for which the drawing may be made anew: each work stays
      // where it is.
      const nodes = () =>
        [
          ...win.document.querySelectorAll(
            "#citation-center-map [data-map-node]",
          ),
        ]
          .map((node) => {
            const { x, y } = node.getBoundingClientRect();
            const at = [x, y].map(Math.round);
            return `${node.getAttribute("data-map-node")} ${at.join()}`;
          })
          .sort();
      await pause();
      const camera = svg().getAttribute("viewBox");
      const before = nodes();
      for (const [name, cover] of Object.entries(
        covers(win, a, nth(SEEDS.a, 51)),
      )) {
        cover.open();
        await until(cover.is, `${name} is open`);
        await open(a, "references-map");
        await until(() => !cover.is(), `${name} closes`);
        await pause();
        assert.deepEqual(nodes(), before, `${name}: the same Map`);
        assert.equal(svg().getAttribute("viewBox"), camera, name);
      }
      await shows(win, "a", "references-map");
      assert.strictEqual(await only(), win);
    });

    it("closes Paper Info, the card of the Map, its full view and an open menu first", async function () {
      await open(a, "references-map");
      const win = await only();
      const { document } = win;
      await shows(win, "a", "references-map");
      $<HTMLButtonElement>(win, "#citation-center-paper-info-button").click();
      const info = $(win, "#citation-center-paper-info");
      await until(() => !info.hidden, "Paper Info");
      await open(b, "references-map");
      await shows(win, "b", "references-map");
      assert.isTrue(info.hidden, "Paper Info");

      $(win, `#citation-center-map [data-map-node="${nth(SEEDS.b, 51)}"]`)
        // The key for the menu and the right button both give this event.
        .dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true }));
      const card = $(win, '#citation-center-map [data-map-card="node"]');
      await until(() => !card.hidden, "the card of a work");
      await open(a, "references-map");
      await shows(win, "a", "references-map");
      assert.isTrue(card.hidden, "the card of a work");

      const layout = $(win, "#citation-center-layout");
      $(win, "#citation-center-map [data-map-fullscreen]").click();
      assert.equal(layout.getAttribute("data-map-fullscreen"), "true");
      await open(b, "references-map");
      await shows(win, "b", "references-map");
      assert.equal(layout.getAttribute("data-map-fullscreen"), "false");

      paperRow(win, a).dispatchEvent(
        new win.MouseEvent("contextmenu", { bubbles: true }),
      );
      const menu = document.getElementById(
        "zotero-craft-location-popup",
      ) as XULMenuPopupElement;
      await until(() => menu.state === "open", "the menu of a paper");
      await open(c, "references-map");
      await until(() => menu.state === "closed", "the menu closes");
      await shows(win, "c", "references-map");
      assert.strictEqual(await only(), win);
    });

    it("leaves the focus, and gives one that would be lost to the button of the view", async function () {
      await open(a);
      const win = await only();
      const { document } = win;
      await shows(win, "a");
      await toFront(win);
      const settings = $<HTMLButtonElement>(
        win,
        "#citation-center-rail-settings",
      );
      settings.focus();
      await open(b);
      await shows(win, "b");
      await pause();
      assert.strictEqual(document.activeElement, settings, "it stays");
      rows(win)[0]!.querySelector("button")!.focus();
      assert.notStrictEqual(document.activeElement, settings);
      await open(a);
      await shows(win, "a");
      await until(
        () => document.activeElement === viewEntry(document, "list"),
        "the chosen view has the focus",
      );
      rows(win)[0]!.querySelector("button")!.focus();
      await open(c, "references-map");
      await shows(win, "c", "references-map");
      await until(
        () => document.activeElement === viewEntry(document, "map"),
        "that of the view asked for",
      );
      assert.strictEqual(await only(), win);
    });
  });

  describe("While Add to Library asks where to", function () {
    const added: Zotero.Item[] = [];
    let win: Window;
    let own: PropertyDescriptor | undefined;
    let unsubscribe = () => {};
    /** What the window has shown since the question. */
    let seen: (string | null)[];
    let watch: MutationObserver;
    let collection: Zotero.Collection;

    const chooser = () =>
      windows.find(
        (window) =>
          !window.closed &&
          window.document.documentElement?.hasAttribute(
            "data-destination-ready",
          ),
      );
    const dialog = () =>
      chooser()!.document.getElementById(
        "citationDestinationDialog",
      ) as Element & { acceptDialog(): void; cancelDialog(): void };

    before(async function () {
      collection = new Zotero.Collection({
        libraryID: Zotero.Libraries.userLibraryID,
        name: "Where it goes",
      });
      await collection.saveTx();
    });

    after(async function () {
      await collection.eraseTx();
    });

    beforeEach(async function () {
      const prototype = Zotero.Translate.Search.prototype;
      own = Object.getOwnPropertyDescriptor(prototype, "getTranslators");
      // No translator and no network: the work is saved as OpenAlex tells it.
      prototype.getTranslators = async () => [];
      citationImportOperations.restart();
      added.length = 0;
      unsubscribe = citationImportOperations.subscribe(() => {
        for (const { result } of citationImportOperations.snapshot())
          if (result?.item && !added.includes(result.item))
            added.push(result.item);
      });
      await open(a, "references");
      win = await only();
      await shows(win, "a", "references");
      part(win, "all").click();
      const add = () =>
        rows(win)
          .find((row) => workOf(row) === ADDED)
          ?.querySelector<HTMLButtonElement>('[data-card-action="add"]');
      await until(() => add() && !add()!.disabled, "Add to Library");
      add()!.click();
      await until(chooser, "the question");
      seen = [];
      watch = new (win as Window & typeof globalThis).MutationObserver(() => {
        seen.push(selected(win));
      });
      watch.observe(win.document.documentElement!, {
        attributeFilter: ["data-citation-selected-key"],
      });
    });

    afterEach(async function () {
      watch.disconnect();
      unsubscribe();
      citationImportOperations.stop();
      const prototype = Zotero.Translate.Search.prototype;
      if (own) Object.defineProperty(prototype, "getTranslators", own);
      else Reflect.deleteProperty(prototype, "getTranslators");
      for (const item of added) await item.eraseTx();
    });

    it("closes with a chooser and discards its waiting destination", async function () {
      const question = chooser()!;
      await open(b);
      win.close();
      await until(() => win.closed, "the owner closed");
      await until(
        () => question.closed,
        "closing the owner dismissed the chooser",
      );
      await open(c);
      await shows(await only(), "c");
      assert.notInclude(seen, nameOf("b"));
      assert.isEmpty(added);
    });

    for (const source of ["Map card", "Citations row"] as const)
      it(`tells Add from a ${source} once when it ends in another view`, async function () {
        dialog().cancelDialog();
        await until(() => !chooser(), "cancelled the initial question");
        const card = source === "Map card";
        const work = card ? ADDED : nth(SEEDS.loose, 1);
        if (card) {
          await open(a, "references-map");
          await shows(win, "a", "references-map");
          const node = `#citation-center-map [data-map-node="${work}"]`;
          await until(() => $(win, node), "Map node");
          $(win, node).dispatchEvent(
            new win.MouseEvent("contextmenu", { bubbles: true }),
          );
        } else {
          await open(loose);
          await shows(win, "loose");
        }
        const button = () =>
          card
            ? $<HTMLButtonElement>(
                win,
                '#citation-center-map [data-map-card="node"] [data-map-detail-action="add"]',
              )
            : rows(win)
                .find((row) => workOf(row) === work)
                ?.querySelector<HTMLButtonElement>('[data-card-action="add"]');
        await until(() => button() && !button()!.disabled, "Add ready");
        button()!.click();
        await until(chooser, "where to add");
        const release = deferred();
        let started = false;
        const prototype = Zotero.Translate.Search.prototype;
        prototype.getTranslators = async () => {
          started = true;
          await release.promise;
          return [];
        };
        try {
          dialog().acceptDialog();
          await until(() => started, "the save started");
          if (card) {
            await open(b);
            await shows(win, "b");
          } else {
            await open(b, "references");
            await shows(win, "b", "references");
          }
          release.resolve();
          const told = () =>
            [...win.document.querySelectorAll(".cc-pane-message")].filter(
              (row) => row.textContent?.includes("Work " + work),
            );
          await until(() => added.length && told().length, "outcome");
          assert.lengthOf(told(), 1);
          assert.exists(
            told()[0]!.closest(
              card
                ? "#citation-center-citations-footer"
                : "#citation-center-references-footer",
            ),
          );
          assert.isAbove(told()[0]!.getClientRects().length, 0);
        } finally {
          release.resolve();
        }
      });

    // Fail the save itself, after the chooser and before any Zotero writes.
    const failSave = () => {
      const executor = (
        citationImportOperations as unknown as {
          executor: { import(): Promise<never> };
        }
      ).executor;
      const original = executor.import;
      executor.import = async () => {
        throw new Error("fixture Add failed");
      };
      return () => {
        executor.import = original;
      };
    };

    it("tells the same References failure again after dismissal", async function () {
      const restore = failSave();
      const notices = () =>
        [
          ...win.document.querySelectorAll(
            "#citation-center-references-footer .cc-pane-message",
          ),
        ].filter((row) => row.textContent?.includes("Work " + ADDED));
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt) {
            const add = () =>
              rows(win)
                .find((row) => workOf(row) === ADDED)
                ?.querySelector<HTMLButtonElement>('[data-card-action="add"]');
            await until(() => add() && !add()!.disabled, "try again");
            add()!.click();
            await until(chooser, "second choice");
          }
          dialog().acceptDialog();
          await until(
            () =>
              notices().length && !citationImportOperations.snapshot().length,
            "failure shown",
          );
          const notice = notices()[0]!;
          assert.lengthOf(notices(), 1);
          notice.querySelector(".cc-pane-dismiss")!.click();
          assert.isEmpty(notices());
        }
      } finally {
        restore();
      }
    });

    it("tells an Add failure from a Citations row only once", async function () {
      dialog().cancelDialog();
      await until(() => !chooser(), "cancelled");
      await open(loose);
      await shows(win, "loose");
      const restore = failSave();
      try {
        const add = () =>
          rows(win)[0]?.querySelector<HTMLButtonElement>(
            '[data-card-action="add"]',
          );
        await until(() => add() && !add()!.disabled, "Add");
        add()!.click();
        await until(chooser, "where");
        dialog().acceptDialog();
        const told = () =>
          [...win.document.querySelectorAll(".cc-pane-message")].filter(
            (message) => message.textContent?.includes("fixture Add failed"),
          );
        await until(
          () => told().length && !citationImportOperations.snapshot().length,
          "failure",
        );
        assert.lengthOf(told(), 1);
        assert.exists(told()[0]!.closest("#citation-center-citations-footer"));
      } finally {
        restore();
      }
    });

    it("tells a permission loss after confirmation once in the visible footer", async function () {
      await open(b);
      const original = Object.getOwnPropertyDescriptor(
        Zotero.Libraries,
        "getAll",
      );
      const outcomes: string[] = [];
      const stop = citationImportOperations.subscribe((record) => {
        if (record?.phase === "failed") outcomes.push(record.work.title ?? "");
      });
      try {
        // Acceptance validates the destination synchronously. Revoke access
        // before the confirmed operation resumes its final lookup.
        dialog().acceptDialog();
        Zotero.Libraries.getAll = () => [];
        await shows(win, "b");
        const told = () =>
          [...win.document.querySelectorAll(".cc-pane-message")].filter(
            (message) => message.textContent?.includes("Work " + ADDED),
          );
        await until(() => told().length, "the refused Add");
        assert.deepEqual(outcomes, ["Work " + ADDED]);
        assert.lengthOf(told(), 1);
        assert.exists(told()[0]!.closest("#citation-center-citations-footer"));
        assert.isAbove(told()[0]!.getClientRects().length, 0);
        assert.isEmpty(added);
      } finally {
        stop();
        if (original)
          Object.defineProperty(Zotero.Libraries, "getAll", original);
        else Reflect.deleteProperty(Zotero.Libraries, "getAll");
      }
    });

    it("tells Add in the visible Citations footer", async function () {
      await open(b);
      dialog().acceptDialog();
      await shows(win, "b");
      await until(() => added.length, "the save");
      await until(
        () =>
          [
            ...win.document.querySelectorAll(
              '[data-feedback-scope="detail"] .cc-pane-message',
            ),
          ].some(
            (row) =>
              row.getClientRects().length &&
              row.textContent?.includes(`Work ${ADDED}`),
          ),
        "the visible outcome",
      );
    });

    it("does not repeat a References outcome when another import begins on the Map", async function () {
      dialog().acceptDialog();
      const told = () =>
        [...win.document.querySelectorAll(".cc-pane-message")].filter(
          (message) => message.textContent?.includes(`Work ${ADDED}`),
        );
      await until(() => added.length && told().length, "the first outcome");
      await open(a, "references-map");
      await shows(win, "a", "references-map");
      const finish = citationImportOperations.choose(
        "another-window",
        nth(SEEDS.a, 52),
      );
      try {
        assert.isFalse(
          told().some((message) =>
            message.closest("#citation-center-map-footer"),
          ),
          "no replay in the Map footer",
        );
      } finally {
        finish();
      }
    });

    for (const answer of ["Add", "Cancel"] as const)
      it(`a switch waits for the answer, the last one alone, and the answer is for its own work: ${answer}`, async function () {
        await Promise.all([openUnread(b), open(b), open(c, "references")]);
        await pause();
        assert.exists(chooser(), "the question stands");
        assert.isEmpty(seen, "the paper it was asked for stays");
        await shows(win, "a", "references");
        if (answer === "Add") {
          // Not the place that is offered first.
          const { document } = chooser()!;
          const event = document.createEvent("Event");
          event.initEvent("command", true, true);
          document
            .querySelector(
              `#citationDestinationCollection menuitem[value="C${collection.id}"]`,
            )!
            .dispatchEvent(event);
          dialog().acceptDialog();
        } else dialog().cancelDialog();
        await shows(win, "c", "references");
        assert.deepEqual(seen, [nameOf("c")], "no other paper between");
        if (answer === "Add") {
          await until(() => added.length, "the import ends");
          assert.equal(added[0]!.getField("title"), `Work ${ADDED}`);
          assert.equal(added[0]!.libraryID, collection.libraryID);
          assert.deepEqual(added[0]!.getCollections(), [collection.id]);
          await until(
            () =>
              [...win.document.querySelectorAll(".cc-pane-message")].some(
                (message) => message.textContent!.includes(`Work ${ADDED}`),
              ),
            "what is told names the work",
          );
        }
        await pause();
        assert.lengthOf(added, answer === "Add" ? 1 : 0);
        await shows(win, "c", "references");
        assert.lengthOf(await centers(), 1);
      });

    for (const [what, click, name, parts, results] of [
      ["a paper", () => paperRow(win, c).click(), "c", "all", undefined],
      [
        "the filter of the list",
        () => part(win, "unread").click(),
        ...(["a", "unread", "ref-absent"] as const),
      ],
      [
        "a filter of the results",
        () => pick(win, "ref-all"),
        ...(["a", "all", "ref-all"] as const),
      ],
    ] as const)
      it(`a click on ${what} takes the place of the switch that waits`, async function () {
        pick(win, "ref-absent");
        assert.equal(resultFilter(win), "ref-absent");
        await open(b, "references");
        click();
        dialog().cancelDialog();
        await until(() => !chooser(), "the answer");
        await pause();
        assert.notInclude(seen, nameOf("b"));
        await shows(win, name, "references");
        assert.equal(listFilter(win), parts);
        if (results) assert.equal(resultFilter(win), results);
        assert.lengthOf(await centers(), 1);
      });
  });

  it("shows a paper in the view that the entry names, and leaves the view of the user otherwise", async function () {
    await open(a);
    const win = await only();
    await shows(win, "a");
    chooseView(win.document, "references");
    await shows(win, "a", "references");
    await showCitationCenter({ focusedItem: b });
    await shows(win, "b", "references");
    assert.equal(listFilter(win), "unread");
    await openUnread(a);
    await showsUnread(win, "a");
    assert.strictEqual(await only(), win);
  });
});
