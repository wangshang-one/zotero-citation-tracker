import { MapPane } from "../src/modules/mapPane";
import { initializeLocalCitationLibraryIndex } from "../src/modules/citationLibrary";
import { assert } from "chai";
import { config } from "../package.json";
import { openWorkView } from "../src/modules/referenceCenter";
import { graphCitationColor } from "../src/modules/citationGraphSvg";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import { RelationshipService } from "../src/modules/relationshipService";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import { getString } from "../src/utils/locale";
import { clearPref, getPref, setPref } from "../src/utils/prefs";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { recordRecentPaper } from "../src/modules/recentPapers";
import { getCitationStateItemIndex } from "../src/modules/citationState";
import { notifyCitationUiChanged } from "../src/modules/citationUiInvalidation";
import { CenterMapView } from "../src/modules/centerMapView";
import { CENTER_VIEW_CHOICES } from "../src/modules/citationCenterView";
import type { WindowDropdown } from "../src/modules/windowDropdown";
import {
  citationImportOperations,
  type CitationImportOperation,
} from "../src/modules/citationImportOperations";

let diagnostics = () => "";
async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out: ${label}; ${diagnostics()}`);
    await new Promise((resolve) =>
      Zotero.getMainWindow().setTimeout(resolve, 20),
    );
  }
}

/** Presses real keys in the window, as the keyboard does. */
function keyboard(
  win: Window,
): (key: string, keyCode: number, shift?: boolean) => void {
  const typing = Cc["@mozilla.org/text-input-processor;1"].createInstance(
    Ci.nsITextInputProcessor,
  );
  assert.isTrue(
    typing.beginInputTransactionForTests(win as unknown as mozIDOMWindow),
  );
  return (key, keyCode, shift = false) => {
    const code = key === " " ? "Space" : key;
    const event = new win.KeyboardEvent("", { key, code, keyCode });
    const held = new win.KeyboardEvent("", {
      key: "Shift",
      code: "ShiftLeft",
      keyCode: win.KeyEvent.DOM_VK_SHIFT,
    });
    if (shift) typing.keydown(held);
    typing.keydown(event);
    typing.keyup(event);
    if (shift) typing.keyup(held);
  };
}

function button(window: Window, text: string): HTMLButtonElement {
  const element = [
    ...window.document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((node) => node.textContent === text);
  assert.exists(element, `Expected button: ${text}`);
  return element!;
}
function change(window: Window, node: Element, type: string): void {
  const event = window.document.createEvent("Event");
  event.initEvent(type, true, true);
  node.dispatchEvent(event);
}
/** The Center's dropdowns are native menulists;
 * committing a choice fires "command", not the HTML select's "change". */
type CenterDropdown = XULMenuListElement;
function work(id: string, ids: string[] = [], citedBy?: number) {
  return {
    id,
    title: `Fixture ${id}`,
    referenced_works: ids,
    ...(citedBy === undefined ? {} : { cited_by_count: citedBy }),
  };
}

/** The texts of one language as the build has them, by their names. */
async function builtTexts(locale: string) {
  const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
  const text = await IOUtils.readUTF8(
    PathUtils.join(
      profile.parent!.parent!.path,
      ...["build", "addon", "locale", locale],
      `${config.addonRef}-addon.ftl`,
    ),
  );
  const messages = new Map(
    [...text.matchAll(/^([\w-]+) = (.+)$/gm)].map((line) => [
      line[1]!.replace(`${config.addonRef}-`, ""),
      line[2]!.trim(),
    ]),
  );
  return { text, messages };
}

describe("Citations & References Center native window integration", function () {
  this.timeout(20000);
  const globals = globalThis as typeof globalThis & {
    addon?: typeof addon;
    ztoolkit?: unknown;
  };
  let previousAddon: typeof addon | undefined, previousToolkit: unknown;
  let service: RelationshipService;
  let originalLogError: typeof Zotero.logError;
  let windows: Window[];
  /** Windows between `load` and `unload`. `closed` is already true while a
   * window's own teardown is still pending, so it cannot stand in for this. */
  let live: Set<Window>;
  let requests: RelationshipQuery[];
  let read: (query: RelationshipQuery) => Promise<unknown>;
  let fixtureCollections: Zotero.Collection[];
  let fixtureItems: Zotero.Item[];
  let prepareMapWindow: ((window: Window) => void) | undefined;
  async function collection(parent?: Zotero.Collection) {
    const value = new Zotero.Collection({
      libraryID: Zotero.Libraries.userLibraryID,
      name: parent ? "Map child" : "Map fixture",
      parentID: parent?.id,
    });
    await value.saveTx();
    fixtureCollections.push(value);
    return value;
  }
  async function article(parent: Zotero.Collection, title: string, doi = "") {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = parent.libraryID;
    item.setField("title", title);
    if (doi) item.setField("DOI", doi);
    item.setCollections([parent.id]);
    await item.saveTx();
    fixtureItems.push(item);
    return item;
  }
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic !== "domwindowopened") return;
      const window = subject as Window;
      const current = live;
      windows.push(window);
      if (prepareMapWindow) {
        const prepare = prepareMapWindow;
        const onLoad = () => {
          // Like CitationCenterHost, ignore the initial about:blank document.
          if (!window.document.getElementById("citation-center-host")) return;
          window.removeEventListener("load", onLoad, true);
          prepare(window);
        };
        window.addEventListener("load", onLoad, true);
      }
      window.addEventListener("load", () => current.add(window));
      window.addEventListener("unload", () => current.delete(window));
    },
  };
  /** The merged Citations & References Center windows. */
  const centers = () =>
    windows.filter(
      (window) =>
        !window.closed &&
        window.document.getElementById("citation-center-layout"),
    );
  /** The Center's References View footer (progress, status, messages). */
  const referencesFooter = (window: Window) =>
    window.document.querySelector<HTMLElement>(
      "#citation-center-references-footer .cc-pane-footer",
    );

  // Each fixture starts without a Reference viewing history and with the
  // shared split ratio untouched; both are restored after the suite.
  let savedPrefs = { history: "", ratio: "" };
  const mapScopePreference = "extensions.zotero.citationtracker.mapScope";
  let savedMapScope: string | undefined;

  before(function () {
    initializeLocalCitationLibraryIndex();
    savedPrefs = {
      history: getPref("centerRecentPapers"),
      ratio: getPref("citationCenterSidebarRatio"),
    };
  });

  after(function () {
    setPref("centerRecentPapers", savedPrefs.history);
    setPref("citationCenterSidebarRatio", savedPrefs.ratio);
  });

  beforeEach(function () {
    savedMapScope = Services.prefs.prefHasUserValue(mapScopePreference)
      ? Services.prefs.getStringPref(mapScopePreference)
      : undefined;
    Services.prefs.clearUserPref(mapScopePreference);
    setPref("centerRecentPapers", "");
    clearPref("citationCenterSidebarRatio");
    fixtureCollections = [];
    fixtureItems = [];
    windows = [];
    prepareMapWindow = undefined;
    live = new Set();
    requests = [];
    const errors: string[] = [];
    originalLogError = Zotero.logError;
    Zotero.logError = (error) => {
      errors.push(String(error));
      originalLogError.call(Zotero, error);
    };
    diagnostics = () =>
      JSON.stringify({
        errors,
        requests: requests.length,
        windows: windows.map((window) => ({
          closed: window.closed,
          root: window.closed ? "closed" : window.document.documentElement?.id,
          title: window.closed ? "closed" : window.document.title,
        })),
      });
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    const runtime = (Zotero as unknown as { CitationTracker: typeof addon })
      .CitationTracker;
    read = async (query) =>
      query.kind === "work"
        ? work(query.target.value, ["W2"])
        : query.kind === "citing"
          ? {
              results: [work("W3", ["W1"])],
              meta: { count: 1, next_cursor: null },
            }
          : { results: query.ids.map((id) => work(id)) };
    service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        requests.push(query);
        return read(query);
      }),
    );
    // A private addon facade keeps synthetic services away from the running plugin.
    globals.addon = {
      ...runtime,
      data: { ...runtime.data, relationships: service },
    } as typeof addon;
    globals.ztoolkit = runtime.data.ztoolkit;
    Services.ww.registerNotification(observer);
  });

  afterEach(async function () {
    Services.ww.unregisterNotification(observer);
    disposeCitationCenter();
    for (const window of windows) if (!window.closed) window.close();
    // Timers and observers of a closing window still run and read `addon`,
    // which is removed below. CI failed on that from 2026-11-10.
    await until(() => live.size === 0, "windows unloaded");
    if (savedMapScope === undefined)
      Services.prefs.clearUserPref(mapScopePreference);
    else Services.prefs.setStringPref(mapScopePreference, savedMapScope);
    await service.dispose();
    for (const item of fixtureItems)
      if (Zotero.Items.get(item.id)) await item.eraseTx();
    for (const collection of fixtureCollections.reverse())
      if (Zotero.Collections.get(collection.id)) await collection.eraseTx();
    Zotero.logError = originalLogError;
    diagnostics = () => "";
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
    if (previousToolkit === undefined) delete globals.ztoolkit;
    else globals.ztoolkit = previousToolkit;
  });

  for (const removeDestination of [false, true]) {
    it(`finishes confirmed Reference import after native window closure${removeDestination ? " and preserves metadata if the destination disappears" : " into the selected collection"}`, async function () {
      const destination = await collection();
      const doi = `10.1234/native-reference-${destination.key.toLowerCase()}`;
      read = async (query) =>
        query.kind === "work"
          ? work(query.target.value, ["W2"])
          : {
              results:
                query.kind === "batch"
                  ? query.ids.map((id) => ({ ...work(id), doi }))
                  : [],
            };
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      let translating = false;
      let outcome: CitationImportOperation | undefined;
      const prototype = Zotero.Translate.Search.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(
        prototype,
        "getTranslators",
      );
      // Stop before any translator lookup/network. The real summary save and
      // native collection filing execute after the owning Reference window closes.
      prototype.getTranslators = async function () {
        translating = true;
        await waiting;
        return [];
      };
      citationImportOperations.restart();
      const unsubscribe = citationImportOperations.subscribe(() => {
        for (const operation of citationImportOperations.snapshot()) {
          if (operation.phase === "complete" || operation.phase === "failed") {
            outcome = operation;
            if (operation.result?.item)
              fixtureItems.push(operation.result.item);
          }
        }
      });
      try {
        openWorkView({ id: "W1", title: "Import owner fixture" }, "references");
        await until(
          () =>
            centers().some((window) =>
              [
                ...window.document.querySelectorAll<HTMLButtonElement>(
                  "button",
                ),
              ].some(
                (node) =>
                  node.textContent ===
                    getString("citation-action-add-to-library") &&
                  !node.disabled,
              ),
            ),
          "Reference import button",
        );
        const owner = centers()[0];
        button(owner, getString("citation-action-add-to-library")).click();
        const chooser = () =>
          windows.find(
            (window) =>
              !window.closed &&
              window.document.documentElement?.hasAttribute(
                "data-destination-ready",
              ),
          );
        await until(() => !!chooser(), "native import chooser");
        const target = chooser()!;
        const item = target.document.querySelector(
          `#citationDestinationCollection menuitem[value="C${destination.id}"]`,
        );
        assert.exists(item);
        change(target, item!, "command");
        (
          target.document.getElementById(
            "citationDestinationDialog",
          ) as Element & { acceptDialog(): void }
        ).acceptDialog();
        await until(() => translating, "accepted translation");
        owner.close();
        await until(() => centers().length === 0, "import owner closed");
        if (removeDestination) await destination.eraseTx();
        release();
        await until(() => !!outcome, "import settles after owner closure");
        assert.equal(outcome!.phase, removeDestination ? "failed" : "complete");
        assert.exists(
          outcome!.result,
          `Import result: ${String(outcome!.error)}`,
        );
        const saved = outcome!.result!.item;
        assert.equal(saved.getField("DOI"), doi);
        assert.isTrue(!!Zotero.Items.get(saved.id), "saved metadata survives");
        assert.equal(
          outcome!.result!.collectionStatus,
          removeDestination ? "failed" : "filed",
        );
        assert.equal(
          saved.getCollections().includes(destination.id),
          !removeDestination,
        );
        assert.isEmpty(citationImportOperations.snapshot());
        assert.lengthOf(
          centers(),
          0,
          "completion cannot reopen the old window",
        );
      } finally {
        release();
        try {
          if (translating && !outcome)
            await until(() => !!outcome, "cleanup import settlement");
        } finally {
          unsubscribe();
          citationImportOperations.stop();
          if (descriptor)
            Object.defineProperty(prototype, "getTranslators", descriptor);
          else Reflect.deleteProperty(prototype, "getTranslators");
        }
      }
    });
  }

  it("reports a running reference read in the References View footer and pauses and continues it from the button row", async function () {
    let releaseBatch!: () => void;
    let batchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      batchStarted = resolve;
    });
    const held = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    let batches = 0;
    read = async (query) => {
      if (query.kind === "work") return work("W1", ["W2", "W3"]);
      if (query.kind !== "batch") return { results: [] };
      batches++;
      if (batches === 1) {
        batchStarted();
        await held;
      }
      return { results: query.ids.map((id) => work(id)) };
    };
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    await started;
    // The References View footer carries the progress row and its Pause
    // control; the button row's Refresh is disabled while the read runs and
    // says Continue once it stops.
    const progress = () =>
      referencesFooter(centers()[0])?.querySelector<HTMLElement>(
        ".cc-pane-progress",
      );
    const progressShown = () => progress()?.style.display === "grid";
    await until(progressShown, "read progress footer");
    const center = centers()[0];
    const readButton = () =>
      center.document.getElementById(
        "citation-center-refresh-selected",
      ) as HTMLButtonElement;
    // The stopped read announces itself briefly in the footer; the lasting
    // reminder is the read button's Unresolved colour and the Unresolved
    // filter choice.
    const pausedText = getString("reference-center-state-paused", {
      args: { pending: 2 },
    });
    const pausedNotice = () =>
      [
        ...referencesFooter(center)!.querySelectorAll<HTMLElement>(
          ".cc-pane-message",
        ),
      ].find((row) => row.textContent?.includes(pausedText));
    const unresolvedChoice = () =>
      center.document.querySelector(
        'menulist[data-center-filter="true"] menuitem[value="ref-unknown"]',
      );
    assert.equal(
      progress()!.querySelector(".cc-pane-progress-text")!.textContent,
      getString("reference-center-progress-metadata", {
        args: { resolved: 0, total: 2 },
      }),
    );
    assert.equal(progress()!.querySelector("progress")!.max, 2);
    const pause = progress()!.querySelector<HTMLButtonElement>("button")!;
    assert.isFalse(pause.hidden, "Pause control in the progress row");
    assert.equal(pause.textContent, getString("reference-center-pause"));
    assert.isTrue(readButton().disabled, "read button waits for the read");
    pause.click();
    await until(
      () => readButton().dataset.referenceRead === "continue",
      "Continue / Retry after Pause",
    );
    assert.isFalse(progressShown(), "progress row hides once the read stops");
    assert.isFalse(readButton().disabled);
    assert.equal(
      readButton().textContent,
      getString("reference-center-continue"),
    );
    assert.exists(pausedNotice(), "the pause is announced");
    assert.equal(pausedNotice()!.getAttribute("role"), "status");
    // One inset per pane: the button row, the cards and the footer rows
    // share the right pane's left edge (user review 2026-09-23).
    const left = (element: Element | null | undefined) =>
      element?.getBoundingClientRect().left ?? NaN;
    const firstCard = center.document.querySelector(
      "#citation-center-references .cc-card",
    );
    assert.closeTo(
      left(center.document.getElementById("citation-center-view-host")),
      left(firstCard),
      1,
      "the button row aligns with the cards",
    );
    assert.closeTo(
      left(pausedNotice()),
      left(firstCard),
      1,
      "the footer notice aligns with the cards",
    );
    assert.equal(readButton().getAttribute("data-attention"), "true");
    assert.equal(
      center.getComputedStyle(readButton())!.backgroundImage,
      "none",
    );
    assert.equal(
      unresolvedChoice()?.getAttribute("label"),
      getString("result-filter-count", {
        args: { label: getString("reference-center-filter-unknown"), count: 2 },
      }),
      "the Unresolved choice counts the unresolved entries",
    );
    releaseBatch();
    readButton().click();
    await until(
      () =>
        Boolean(
          center.document.querySelector('[data-citation-result-entry-id="W3"]'),
        ),
      "continued read resolves the remainder",
    );
    await until(
      () => readButton().dataset.referenceRead === "refresh",
      "Refresh References after completion",
    );
    assert.isFalse(progressShown());
    assert.isUndefined(pausedNotice(), "the notice clears once resolved");
    assert.isFalse(readButton().hasAttribute("data-attention"));
    // The fixture works carry no DOI, so their library membership stays
    // Unresolved after their metadata resolves; the choice still counts them.
    assert.equal(
      unresolvedChoice()?.getAttribute("label"),
      getString("result-filter-count", {
        args: { label: getString("reference-center-filter-unknown"), count: 2 },
      }),
    );
    await until(
      () =>
        !center.document.querySelector('[data-pane-status="library-index"]'),
      "the sidebar's library index status clears after the scan",
    );
  });

  it("keeps the button row fixed above an overflowing References View", async function () {
    const ids = Array.from({ length: 80 }, (_, index) => `W${index + 2}`);
    read = async (query) =>
      query.kind === "work"
        ? work("W1", ids)
        : {
            results:
              query.kind === "batch" ? query.ids.map((id) => work(id)) : [],
          };
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    await until(
      () =>
        centers().length === 1 &&
        (
          centers()[0].document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLElement | null
        )?.dataset.referenceRead === "refresh",
      "reference list loaded",
    );
    const center = centers()[0];
    const main = center.document.getElementById("citation-center-references")!;
    assert.isAbove(main.scrollHeight, main.clientHeight, "the view overflows");
    const toolbar = center.document.getElementById(
      "citation-center-detail-toolbar",
    )!;
    assert.isAbove(
      toolbar.getBoundingClientRect().height,
      20,
      "the fixed button row keeps its height",
    );
    assert.isAtMost(
      toolbar.getBoundingClientRect().bottom,
      main.getBoundingClientRect().top + 1,
      "the button row sits above the scrolling view",
    );
    assert.isTrue(
      referencesFooter(center)!.hidden,
      "no footer once loading is complete",
    );
    const cards = [
      ...center.document.querySelectorAll(
        "#citation-center-references .cc-card",
      ),
    ].map((card) => card.getBoundingClientRect());
    assert.closeTo(
      cards[0].top -
        center.document
          .querySelector("#citation-center-references .cc-detail-info")!
          .getBoundingClientRect().bottom,
      8,
      1,
      "block to first card (References View)",
    );
    assert.closeTo(
      cards[1].top - cards[0].bottom,
      8,
      1,
      "card to card (References View)",
    );
  });

  it("lists a remote paper from the References history and reads its citations read-only", async function () {
    recordRecentPaper("centerRecentPapers", {
      key: "remote:id:W9",
      title: "Remote W9",
      remote: { id: "W9", doi: "" },
    });
    read = async (query) =>
      query.kind === "work"
        ? work(query.target.value)
        : query.kind === "citing"
          ? {
              results: [work("W3"), work("W4")],
              meta: { count: 2, next_cursor: null },
            }
          : { results: query.ids.map((id) => work(id)) };
    const stateBefore = JSON.stringify([...getCitationStateItemIndex()]);
    await showCitationCenter();
    await until(
      () =>
        Boolean(
          centers()[0]?.document.querySelector(
            '[data-citation-center-paper-key="remote:id:W9"]',
          ),
        ),
      "remote history entry under Recent",
    );
    const center = centers()[0];
    const row = center.document.querySelector<HTMLButtonElement>(
      '[data-citation-center-paper-key="remote:id:W9"]',
    )!;
    assert.equal(row.dataset.citationCenterMonitored, "false");
    row.click();
    await until(
      () =>
        Boolean(
          center.document.querySelector(
            '[data-citation-result-entry-id="https://openalex.org/W3"]',
          ),
        ),
      "read-only citing cards",
    );
    assert.isTrue(
      requests.some((query) => query.kind === "citing" && query.id === "W9"),
      "the list is read through the relationship service",
    );
    // One rhythm: the block sits 8px above the first card and cards are 8px
    // apart, the same as in the References View.
    const rect = (selector: string) =>
      center.document.querySelector(selector)!.getBoundingClientRect();
    assert.closeTo(
      rect('[data-citation-result-entry-id="https://openalex.org/W3"]').top -
        rect("#citation-center-paper-detail .cc-detail-info").bottom,
      8,
      1,
      "block to first card",
    );
    assert.closeTo(
      rect('[data-citation-result-entry-id="https://openalex.org/W4"]').top -
        rect('[data-citation-result-entry-id="https://openalex.org/W3"]')
          .bottom,
      8,
      1,
      "card to card",
    );
    assert.exists(
      [
        ...center.document.querySelectorAll<HTMLElement>(
          '[data-feedback-scope="detail"] .cc-pane-message',
        ),
      ].find((row) =>
        row.textContent?.includes(getString("citation-center-read-only")),
      ),
      "the detail footer briefly says the paper is not monitored",
    );
    assert.isNull(
      center.document.querySelector(
        "#citation-center-detail [data-citation-write]",
      ),
      "no writable card actions",
    );
    const unreadChoice = center.document.querySelector<
      Element & { hidden: boolean }
    >('menulist[data-center-filter="true"] menuitem[value="new"]');
    assert.isTrue(unreadChoice?.hidden, "the Unread filter choice is hidden");
    assert.equal(
      JSON.stringify([...getCitationStateItemIndex()]),
      stateBefore,
      "a read-only view records no citation state",
    );
    // Monitoring does not hold the unmonitored selected paper: the switch
    // goes through, the list shows in full and the left footer says why
    // (user decision 2026-09-23).
    (
      center.document.getElementById(
        "citation-center-filter-all",
      ) as HTMLButtonElement
    ).click();
    assert.isNull(
      center.document.querySelector(
        '[data-citation-center-paper-key="remote:id:W9"]',
      ),
      "the remote paper leaves the Monitoring list",
    );
    assert.equal(
      center.document.documentElement?.getAttribute(
        "data-citation-selected-key",
      ),
      "remote:id:W9",
      "the selection stays",
    );
    assert.exists(
      [
        ...center.document.querySelectorAll<HTMLElement>(
          '[data-feedback-scope="sidebar"] .cc-pane-message',
        ),
      ].find((row) =>
        row.textContent?.includes(getString("citation-center-not-monitored")),
      ),
      "the left footer says the paper is not monitored",
    );
    (
      center.document.getElementById(
        "citation-center-filter-recent",
      ) as HTMLButtonElement
    ).click();
    assert.exists(
      center.document.querySelector(
        '[data-citation-center-paper-key="remote:id:W9"]',
      ),
      "Recent lists it again",
    );
    // The Citations Map is a view of this window: the remote paper's
    // citing works draw in the right pane, the button row shows Fit View and
    // Refresh Map.
    const viewChoice = center.document.querySelector(
      "[data-center-view]",
    ) as CenterDropdown;
    viewChoice.value = "citations-map";
    change(center, viewChoice, "command");
    await until(
      () =>
        Boolean(
          center.document.querySelector(
            '#citation-center-map [data-map-node="W3"]',
          ),
        ),
      "the remote paper's Citations Map draws in the Center",
    );
    // The graph's camera actions live in the region's corner cluster
    // (doc/archive/MAP_REGION_PLAN.md), not in the button row.
    for (const action of ["data-map-fit", "data-map-fullscreen"])
      assert.exists(
        center.document.querySelector(`#citation-center-map [${action}]`),
        action,
      );
    assert.isNull(center.document.querySelector("[data-center-fit]"));
    assert.equal(
      center.document.getElementById("citation-center-refresh-selected")!
        .textContent,
      getString("map-refresh"),
    );
    viewChoice.value = "citations";
    change(center, viewChoice, "command");
    await until(
      () =>
        Boolean(
          (center.document.getElementById("citation-center-map") as HTMLElement)
            .hidden,
        ),
      "the Map region leaves with the list view",
    );
    // Citing-work cards no longer offer a More menu; an explicit work-view
    // entry still selects the remote paper in this same Center window.
    assert.isFalse(
      [
        ...center.document.querySelectorAll<HTMLButtonElement>(
          '[data-citation-result-entry-id="https://openalex.org/W3"] button',
        ),
      ].some(
        (button) => button.textContent === getString("reference-center-more"),
      ),
    );
    openWorkView(
      { id: "W3" },
      "citations",
      center.document.documentElement?.getAttribute(
        "data-citation-window-key",
      ) || undefined,
    );
    await until(
      () =>
        center.document.documentElement?.getAttribute(
          "data-citation-selected-key",
        ) === "remote:id:W3" &&
        Boolean(
          center.document.querySelector(
            '[data-citation-center-paper-key="remote:id:W3"]',
          ),
        ),
      "W3 joins the list on its own Citations View",
    );
    assert.equal(
      (center.document.querySelector("[data-center-view]") as CenterDropdown)
        .value,
      "citations",
    );
    center.close();
  });

  it("hosts the References View in the Citations Center and remembers each paper's view", async function () {
    const parent = await collection();
    const a = await article(parent, "Center A", "10.1000/center-a");
    a.setField("date", "2024-01-02");
    a.setField("publicationTitle", "Fixture Journal");
    await a.saveTx();
    const b = await article(parent, "Center B", "10.1000/center-b");
    recordRecentPaper("centerRecentPapers", {
      key: `${b.libraryID}:${b.key}`,
      title: "Center B",
      local: { libraryID: b.libraryID, itemKey: b.key },
    });
    read = async (query) =>
      query.kind === "work"
        ? work("W1", ["W2", "W3"])
        : query.kind === "citing"
          ? { results: [], meta: { count: 0, next_cursor: null } }
          : { results: query.ids.map((id) => work(id)) };
    await showCitationCenter({ focusedItem: a, view: "references" });
    await until(
      () =>
        Boolean(
          centers()[0]?.document.querySelector(
            '#citation-center-references [data-citation-result-entry-id="W2"]',
          ),
        ),
      "reference cards inside the Center",
    );
    const center = centers()[0];
    const doc = center.document;
    const hiddenOf = (document: Document, id: string) =>
      Boolean((document.getElementById(id) as HTMLElement | null)?.hidden);
    const view = doc.querySelector("[data-center-view]") as CenterDropdown;
    const filter = doc.querySelector("[data-center-filter]") as CenterDropdown;
    const refresh = doc.getElementById(
      "citation-center-refresh-selected",
    ) as HTMLButtonElement;
    assert.equal(view.value, "references");
    assert.equal(
      doc.documentElement?.getAttribute("data-citation-center-view"),
      "references",
    );
    assert.isTrue(hiddenOf(doc, "citation-center-detail"));
    assert.isFalse(hiddenOf(doc, "citation-center-references"));
    assert.equal(filter.value, "ref-all");
    await until(
      () => refresh.dataset.referenceRead === "refresh" && !refresh.disabled,
      "the read completes and the button reads Refresh References",
    );
    assert.equal(refresh.textContent, getString("reference-center-refresh"));
    const cardActions = [
      ...doc.querySelectorAll(
        '#citation-center-references [data-citation-result-entry-id="W2"] button',
      ),
    ].map((button) => button.getAttribute("data-card-action"));
    assert.includeMembers(cardActions, ["openalex", "more"]);
    assert.notInclude(cardActions, null, "each button says its action");
    assert.lengthOf([...new Set(cardActions)], cardActions.length);
    const blockText = doc.querySelector(
      "#citation-center-references .cc-detail-info",
    )?.textContent;
    assert.include(
      blockText,
      "2024-01-02 · Fixture Journal",
      "the paper block shows the item's date and venue",
    );
    assert.include(blockText, "DOI: 10.1000/center-a");
    // Both panes' first rows start on one line.
    assert.closeTo(
      doc
        .querySelector("#citation-center-references .cc-detail-info")!
        .getBoundingClientRect().top,
      doc
        .querySelector("#citation-center-paper-list .cc-paper-row")!
        .getBoundingClientRect().top,
      1,
      "the paper block and the first sidebar row share one top",
    );
    // The header row fits at the default width (user review 2026-09-23):
    // the toggle is inside the pane and no filter is clipped.
    const sidebarRect = doc
      .querySelector(".cc-sidebar")!
      .getBoundingClientRect();
    const toggleRect = doc
      .getElementById("citation-center-sidebar-toggle")!
      .getBoundingClientRect();
    assert.isAtMost(
      toggleRect.right,
      sidebarRect.right + 0.5,
      "the toggle sits inside the pane",
    );
    const filterRow = doc.querySelector<HTMLElement>(".cc-sidebar-filters")!;
    assert.isAtMost(
      filterRow.scrollWidth,
      filterRow.clientWidth + 1,
      "no filter is clipped",
    );
    // B (a viewed, unmonitored paper under Recent) opens on the current
    // view; switching it to Citations is remembered for B alone.
    const rowB = doc.querySelector<HTMLButtonElement>(
      `[data-citation-center-paper-key="${b.libraryID}:${b.key}"]`,
    )!;
    rowB.click();
    await until(
      () =>
        Boolean(
          doc.querySelector(
            '#citation-center-references [data-citation-result-entry-id="W2"]',
          ),
        ) && view.value === "references",
      "B opens on the References View",
    );
    view.value = "citations";
    change(center, view, "command");
    await until(
      () =>
        Boolean(doc.querySelector("#citation-center-paper-detail")) &&
        !hiddenOf(doc, "citation-center-detail"),
      "B's Citations View renders its detail",
    );
    assert.isTrue(hiddenOf(doc, "citation-center-references"));
    assert.equal(refresh.textContent, getString("action-refresh-citations"));
    assert.equal(filter.value, "all", "the citations filter choice returns");
    // The paper block is the same in both views (title and DOI; no
    // monitoring dates for an unmonitored paper), so switching cannot
    // flicker, and the location action sits in the button row before Refresh.
    assert.equal(
      doc.querySelector("#citation-center-paper-detail .cc-detail-info")!
        .textContent,
      doc.querySelector("#citation-center-references .cc-detail-info")!
        .textContent,
    );
    const location = doc.querySelector<HTMLButtonElement>(
      "[data-center-location]",
    )!;
    assert.equal(
      location.textContent,
      getString("citation-action-show-in-collection"),
    );
    assert.isFalse(location.disabled);
    assert.strictEqual(location.nextElementSibling, refresh);
    assert.isNull(
      doc.querySelector("[data-center-fit]"),
      "no Fit View in the row",
    );
    // The view is global (doc/archive/MAP_MERGE_PLAN.md): selecting A keeps the
    // Citations List, and the dropdown sits first in the right pane's
    // button row (user decision 2026-09-23), before Filter.
    assert.strictEqual(
      doc.querySelector(".cc-detail-toolbar")!.firstElementChild!
        .firstElementChild,
      view,
      "the View dropdown leads the right pane's button row",
    );
    assert.strictEqual(
      view.parentElement!.nextElementSibling,
      doc.querySelector("[data-center-filter]"),
      "the menu of the shown works follows View",
    );
    assert.strictEqual(
      doc.querySelector(".cc-sidebar-header")!.firstElementChild,
      doc.querySelector(".cc-sidebar-filters"),
      "the left header row starts with its list filters",
    );
    doc
      .querySelector<HTMLButtonElement>(
        `[data-citation-center-paper-key="${a.libraryID}:${a.key}"]`,
      )!
      .click();
    await until(
      () =>
        doc.documentElement?.getAttribute("data-citation-selected-key") ===
          `${a.libraryID}:${a.key}` &&
        view.value === "citations" &&
        !hiddenOf(doc, "citation-center-detail"),
      "A opens on the current Citations List",
    );
    // The left pane follows the view: Monitored and Refresh All leave under
    // the References views.
    view.value = "references";
    change(center, view, "command");
    await until(
      () =>
        view.value === "references" &&
        !hiddenOf(doc, "citation-center-references"),
      "References List",
    );
    assert.isTrue(hiddenOf(doc, "citation-center-filter-all"));
    assert.isTrue(hiddenOf(doc, "citation-center-filter-unread"));
    assert.isTrue(hiddenOf(doc, "citation-center-refresh-all"));
    view.value = "citations";
    change(center, view, "command");
    await until(
      () => !hiddenOf(doc, "citation-center-filter-all"),
      "Monitored returns",
    );
    assert.isFalse(hiddenOf(doc, "citation-center-refresh-all"));
    assert.isFalse(hiddenOf(doc, "citation-center-filter-unread"));
    assert.strictEqual(
      doc.getElementById("citation-center-filter-all")!.nextElementSibling,
      doc.getElementById("citation-center-filter-unread"),
      "Unread follows Monitoring",
    );
    assert.strictEqual(
      doc.getElementById("citation-center-filter-unread")!.nextElementSibling,
      doc.getElementById("citation-center-refresh-all"),
      "Check All follows Unread",
    );
    // The References Map is a view of this window: A's references draw in
    // the right pane; the left pane becomes the core paper's card and the
    // node card, whose Star adds the work to the list and
    // selects it while the view stays (user decision 2026-09-23).
    view.value = "references-map";
    change(center, view, "command");
    await until(
      () =>
        !hiddenOf(doc, "citation-center-map") &&
        Boolean(doc.querySelector('#citation-center-map [data-map-node="W2"]')),
      "A's References Map draws in the Center",
    );
    // The year rings draw behind the graph (doc/archive/MAP_REGION_PLAN.md); the
    // fixture works carry no date, so they share the undated ring. No node
    // has a text of its own; the star is told by its four ticks.
    assert.exists(
      doc.querySelector('#citation-center-map [data-map-ring="?"]'),
      "the undated ring is drawn",
    );
    assert.lengthOf(
      doc.querySelectorAll(
        '#citation-center-map [data-map-core-marker="W1"] .map-reticle',
      ),
      4,
    );
    assert.isNull(
      doc.querySelector("#citation-center-map .map-core-markers text"),
    );
    assert.isNull(
      doc.querySelector('#citation-center-map [data-map-node="W2"] text'),
      "ordinary nodes carry no label",
    );
    // The left pane stays the paper list (the primary sidebar, user
    // decision 2026-09-24); the right pane is the graph alone, without a box,
    // from the toolbar's rule to the pane's edges, with a popup card for a
    // clicked node.
    assert.isFalse(hiddenOf(doc, "citation-center-paper-list"));
    assert.isFalse(hiddenOf(doc, "citation-center-filter-recent"));
    assert.isNull(doc.getElementById("citation-center-map-sidebar"));
    const drawn = doc
      .querySelector("#citation-center-map .map-surface")!
      .getBoundingClientRect();
    const pane = doc.querySelector(".cc-detail-pane")!.getBoundingClientRect();
    const toolbar = doc
      .getElementById("citation-center-detail-toolbar")!
      .getBoundingClientRect();
    assert.closeTo(drawn.top, toolbar.bottom, 1, "directly below the toolbar");
    for (const edge of ["left", "right", "bottom"] as const)
      assert.closeTo(drawn[edge], pane[edge], 1, `to the pane's ${edge}`);
    const nodeCard = doc.querySelector<HTMLElement>(
      '#citation-center-map [data-map-card="node"]',
    )!;
    const scrim = doc.querySelector<HTMLElement>(
      "#citation-center-map [data-map-scrim]",
    )!;
    assert.isTrue(nodeCard.hidden, "no popup card without a selection");
    assert.isTrue(scrim.hidden, "no scrim without a card");
    assert.isNull(
      doc.querySelector('#citation-center-map [data-map-card="graph"]'),
      "the stream's graph card is retired",
    );
    // Nothing is drawn over the graph but the corner buttons and, while a
    // node is chosen, its card (user decision 2026-09-24).
    assert.isNull(doc.querySelector("#citation-center-map .map-strip"));
    const gesture = (id: string, type: "click" | "contextmenu") =>
      doc
        .querySelector(`#citation-center-map [data-map-node="${id}"]`)!
        .dispatchEvent(new center.MouseEvent(type, { bubbles: true }));
    let drawnNode = doc.querySelector(
      '#citation-center-map [data-map-node="W2"]',
    );
    const drawnEdge = doc.querySelector("#citation-center-map path.map-edge");
    // A click reads the graph: it selects the node and colours its
    // relations, and draws nothing over them (user decision 2026-09-24).
    gesture("W2", "click");
    await until(
      () =>
        Boolean(
          doc
            .querySelector('#citation-center-map [data-map-node="W2"]')
            ?.classList.contains("map-selected"),
        ),
      "a click selects the node",
    );
    assert.isTrue(nodeCard.hidden, "a click draws no card over the graph");
    assert.isTrue(scrim.hidden);
    assert.strictEqual(
      doc.querySelector('#citation-center-map [data-map-node="W2"]'),
      drawnNode,
      "selection reuses the drawing",
    );
    // The details are the right-click's.
    gesture("W2", "contextmenu");
    await until(
      () =>
        !nodeCard.hidden &&
        nodeCard.querySelector("h2")?.textContent === "Fixture W2",
      "the popup card names the work the right-click chose",
    );
    // The card is a popup inside the frame, over the graph and its scrim
    // (user decision 2026-09-24, retiring the stream).
    assert.isNull(
      doc.querySelector("#citation-center-map [data-map-frame-handle]"),
    );
    assert.strictEqual(
      nodeCard.parentElement,
      doc.querySelector("#citation-center-map .map-surface"),
      "the popup sits inside the frame",
    );
    assert.isFalse(scrim.hidden, "the scrim covers the graph");
    assert.isTrue(
      [...doc.querySelectorAll("#citation-center-map path.map-edge")].includes(
        drawnEdge!,
      ),
      "opening the card reuses the edges",
    );
    assert.equal(nodeCard.getAttribute("role"), "dialog");
    assert.lengthOf(
      nodeCard.querySelectorAll("[data-map-figures] .map-figure"),
      4,
      "the card's four figures",
    );
    const year = doc.querySelector<CenterDropdown>("[data-map-year]")!;
    const level = doc.querySelector<CenterDropdown>("[data-map-level]")!;
    assert.isFalse(year.hidden);
    assert.isFalse(level.hidden);
    assert.equal(year.value, "all");
    assert.equal(level.value, "1");
    assert.deepEqual(
      [...level.querySelectorAll("menuitem")].map((entry) =>
        entry.getAttribute("value"),
      ),
      ["1", "2", "3"],
    );
    const linksRow = nodeCard.querySelector('[data-map-action-row="links"]')!;
    const positionRow = nodeCard.querySelector(
      '[data-map-action-row="position"]',
    )!;
    for (const key of ["position-main", "position-sub"]) {
      const part = nodeCard.querySelector(`[data-map-detail-action="${key}"]`);
      assert.exists(part, key);
      assert.isTrue(positionRow.contains(part));
      assert.isFalse(linksRow.contains(part));
    }
    year.value = "3";
    change(center, year, "command");
    await until(
      () =>
        Boolean(nodeCard.textContent?.includes(getString("map-hidden"))) &&
        Boolean(
          nodeCard.querySelector('[data-map-detail-action="show-hidden"]'),
        ),
      "a year-hidden selection offers an explicit reveal",
    );
    assert.isNull(
      doc.querySelector('#citation-center-map [data-map-node="W2"]'),
      "the filter does not draw the hidden selected node",
    );
    nodeCard
      .querySelector<HTMLButtonElement>(
        '[data-map-detail-action="show-hidden"]',
      )!
      .click();
    await until(
      () =>
        year.value === "all" &&
        Boolean(doc.querySelector('#citation-center-map [data-map-node="W2"]')),
      "Show in Map restores the selected node",
    );
    drawnNode = doc.querySelector('#citation-center-map [data-map-node="W2"]');
    assert.isFalse(nodeCard.hidden, "the selected card stays open");
    // A click outside the card closes it; the node keeps its selection so
    // its upstream/downstream colouring stays on the graph.
    scrim.dispatchEvent(new center.MouseEvent("click", { bubbles: true }));
    await until(
      () => Boolean(nodeCard.hidden),
      "a click outside closes the card",
    );
    assert.isTrue(scrim.hidden, "the scrim goes with the card");
    assert.strictEqual(
      doc.querySelector('#citation-center-map [data-map-node="W2"]'),
      drawnNode,
      "closing the card reuses the bodies",
    );
    assert.isTrue(
      doc
        .querySelector('#citation-center-map [data-map-node="W2"]')!
        .classList.contains("map-selected"),
      "closing the card keeps the selection",
    );
    gesture("W2", "contextmenu");
    await until(() => !nodeCard.hidden, "the same node reopens its card");
    const setCurrent = nodeCard.querySelector<HTMLButtonElement>(
      '[data-map-detail-action="position-main"]',
    )!;
    assert.equal(setCurrent.textContent, getString("map-position-main"));
    setCurrent.click();
    await until(
      () =>
        doc.documentElement?.getAttribute("data-citation-selected-key") ===
          "remote:id:W2" &&
        Boolean(
          doc.querySelector('[data-citation-center-paper-key="remote:id:W2"]'),
        ),
      "W2 becomes the current paper",
    );
    assert.equal(view.value, "references-map", "the view stays");
    // In-window fullscreen: the region alone fills the window; Escape
    // restores the layout.
    const layout = doc.getElementById("citation-center-layout")!;
    const sidebar = doc.querySelector<HTMLElement>(".cc-sidebar")!;
    const fullscreen = doc.querySelector<HTMLButtonElement>(
      "#citation-center-map [data-map-fullscreen]",
    )!;
    const expansionImage = () => fullscreen.querySelector("img")!;
    const fit = doc.querySelector<HTMLButtonElement>("[data-map-fit]")!;
    const assertCornerGeometry = () => {
      for (const button of [fit, fullscreen]) {
        const bounds = button.getBoundingClientRect();
        const icon = button
          .querySelector(".map-corner-icon")!
          .getBoundingClientRect();
        assert.closeTo(bounds.width, 24, 0.1);
        assert.closeTo(bounds.height, 24, 0.1);
        assert.closeTo(icon.width, 14, 0.1);
        assert.closeTo(icon.height, 14, 0.1);
        assert.closeTo(
          icon.left + icon.width / 2,
          bounds.left + bounds.width / 2,
          0.1,
        );
        assert.closeTo(
          icon.top + icon.height / 2,
          bounds.top + bounds.height / 2,
          0.1,
        );
      }
    };
    assertCornerGeometry();
    await until(
      () => expansionImage().complete && expansionImage().naturalWidth > 0,
      "native expansion icon loads",
    );
    assert.include(expansionImage().src, "/maximize.svg");
    fullscreen.click();
    assertCornerGeometry();
    await until(
      () => expansionImage().complete && expansionImage().naturalWidth > 0,
      "native restore-layout icon loads",
    );
    assert.include(expansionImage().src, "/minimize.svg");
    assert.equal(layout.getAttribute("data-map-fullscreen"), "true");
    const shown = (element: Element) =>
      center.getComputedStyle(element)!.display !== "none";
    assert.isFalse(shown(sidebar), "the left pane hides");
    assert.isFalse(
      shown(doc.getElementById("citation-center-detail-toolbar")!),
      "the button row hides",
    );
    assert.equal(fullscreen.getAttribute("aria-pressed"), "true");
    doc.dispatchEvent(
      new center.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(layout.getAttribute("data-map-fullscreen"), "false");
    assert.isTrue(shown(sidebar), "the left pane returns");
    assert.equal(fullscreen.getAttribute("aria-pressed"), "false");
    // Open in Citations Center names its view: the paper window is reused
    // and switches to the Citations List.
    await showCitationCenter({ focusedItem: a, view: "citations" });
    await until(
      () =>
        view.value === "citations" &&
        doc.documentElement?.getAttribute("data-citation-selected-key") ===
          `${a.libraryID}:${a.key}`,
      "A opens on the Citations View when the entry names it",
    );
    assert.isFalse(hiddenOf(doc, "citation-center-paper-list"));
    assert.lengthOf(centers(), 1, "the paper window is reused");
    // The window keeps one map session per paper and direction: a view it
    // has already read is shown again without reading again. This pins the
    // bookkeeping before it moves into a module of its own
    // (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 3).
    const readsBeforeReturn = requests.length;
    view.value = "references-map";
    change(center, view, "command");
    await until(
      () =>
        Boolean(doc.querySelector('#citation-center-map [data-map-node="W2"]')),
      "the References Map returns",
    );
    assert.equal(
      requests.length,
      readsBeforeReturn,
      "returning to a graph it already read starts no new read",
    );
    center.close();
  });

  describe("Map Lines and motion", function () {
    const preference = "extensions.zotero.citationtracker.mapLines";
    let savedChoice: string | undefined;
    type FrameCounter = {
      requested: number;
      delivered: number;
      pending: Set<number>;
      reduce: (value: boolean) => void;
      forceColors: (value: boolean) => void;
      afterFrame?: () => void;
    };
    const counters = new Map<Window, FrameCounter>();

    beforeEach(function () {
      savedChoice = Services.prefs.prefHasUserValue(preference)
        ? Services.prefs.getStringPref(preference)
        : undefined;
      Services.prefs.clearUserPref(preference);
      counters.clear();
      prepareMapWindow = (win) => {
        const match = win.matchMedia.bind(win);
        const reduced = match("(prefers-reduced-motion: reduce)")!;
        const forced = match("(forced-colors: active)")!;
        let reducedMotion = false;
        let forcedColors = false;
        // Stub these two media queries only, including a live change on the
        // native MediaQueryList. All other queries and the window's native
        // requestAnimationFrame/cancelAnimationFrame still run normally.
        Object.defineProperty(reduced, "matches", { get: () => reducedMotion });
        Object.defineProperty(forced, "matches", { get: () => forcedColors });
        win.matchMedia = (query) =>
          query === "(prefers-reduced-motion: reduce)"
            ? reduced
            : query === "(forced-colors: active)"
              ? forced
              : match(query);
        const mediaChange = (list: MediaQueryList, value: boolean) => {
          const event = win.document.createEvent("Event");
          event.initEvent("change", false, false);
          Object.defineProperties(event, {
            matches: { value },
            media: { value: list.media },
          });
          list.dispatchEvent(event);
        };
        const counter: FrameCounter = {
          requested: 0,
          delivered: 0,
          pending: new Set<number>(),
          reduce: (value: boolean) => {
            reducedMotion = value;
            mediaChange(reduced, value);
          },
          forceColors: (value: boolean) => {
            forcedColors = value;
            mediaChange(forced, value);
          },
        };
        counters.set(win, counter);
        const request = win.requestAnimationFrame.bind(win);
        const cancel = win.cancelAnimationFrame.bind(win);
        win.requestAnimationFrame = (callback) => {
          counter.requested++;
          const id = request((time) => {
            counter.pending.delete(id);
            counter.delivered++;
            callback(time);
            counter.afterFrame?.();
          });
          counter.pending.add(id);
          return id;
        };
        win.cancelAnimationFrame = (id) => {
          counter.pending.delete(id);
          cancel(id);
        };
      };
    });

    afterEach(function () {
      if (savedChoice === undefined) Services.prefs.clearUserPref(preference);
      else Services.prefs.setStringPref(preference, savedChoice);
    });

    /** The one button of the corner whose menu has three groups. */
    type LinesButton = HTMLElement & {
      open: boolean;
      readonly firstElementChild: XULMenuPopupElement;
    };
    type Part = "motion" | "style" | "color";
    const choice = (win: Window) =>
      win.document.querySelector<LinesButton>("[data-map-lines-choice]")!;
    const option = (win: Window, part: Part, value: string) => {
      const item = choice(win).querySelector<XULMenuItemElement>(
        `menuitem[type="radio"][name="${part}"][value="${value}"]`,
      );
      assert.exists(item, `the Lines menu offers ${part} ${value}`);
      return item!;
    };
    const chosen = (win: Window) =>
      (["motion", "style", "color"] as const)
        .map((part) =>
          [
            ...choice(win).querySelectorAll(
              `menuitem[name="${part}"][checked="true"]`,
            ),
          ]
            .map((item) => item.getAttribute("value"))
            .join("+"),
        )
        .join("-");
    const choose = async (win: Window, part: Part, value: string) => {
      const item = option(win, part, value);
      assert.notEqual(item.getAttribute("disabled"), "true", value);
      item.doCommand();
      await until(
        () => item.getAttribute("checked") === "true",
        `${value} is chosen`,
      );
    };
    const tooltip = (win: Window) => choice(win).getAttribute("tooltiptext")!;
    const named = (...parts: string[]) =>
      getString("map-lines-state", {
        args: Object.fromEntries(
          ["motion", "style", "color"].map((part, n) => [
            part,
            getString(`map-lines-${parts[n]}` as "map-lines-dynamic"),
          ]),
        ),
      });
    /** The colour of an arrowhead, as it is computed in the window. */
    const headColor = (win: Window, suffix = "") =>
      win.getComputedStyle(svg(win).querySelector(`#map-arrow${suffix} path`)!)!
        .fill;
    const svg = (win: Window) =>
      win.document.querySelector("#citation-center-map .map-graph svg")!;
    const mode = (win: Window) => svg(win)?.getAttribute("data-map-lines");
    const flowNote = (win: Window) =>
      win.document.querySelector<HTMLElement>(".map-flow-note");
    const noteVisible = (win: Window) => {
      const note = flowNote(win);
      return Boolean(
        note &&
        note.getBoundingClientRect().height > 0 &&
        win.getComputedStyle(note)!.visibility === "visible",
      );
    };
    const pick = (win: Window, selector: string, value: string) => {
      const control = win.document.querySelector<CenterDropdown>(selector)!;
      assert.exists(control);
      control.value = value;
      change(win, control, "command");
    };
    const openMap = async (
      direction: "references-map" | "citations-map" = "references-map",
    ) => {
      openWorkView({ id: "W1", title: "Fixture W1" }, direction);
      await until(
        () =>
          centers().length === 1 &&
          Boolean(
            svg(centers()[0])
              ?.querySelector("path.map-edge")
              ?.getAttribute("d"),
          ),
        "Map with a drawn edge",
      );
      const win = centers()[0];
      win.focus();
      await until(
        () => win.document.hasFocus() && !win.document.hidden,
        "active Map window",
      );
      assert.isTrue(counters.has(win), "native frame counter installed");
      return win;
    };
    const running = async (win: Window) => {
      const counter = counters.get(win)!;
      const before = counter.delivered;
      await until(
        () => counter.delivered >= before + 3,
        "flow delivers native frames",
      );
    };
    const stopped = async (win: Window, reason: string) => {
      const counter = counters.get(win)!;
      const before = counter.requested;
      await new Promise((resolve) =>
        Zotero.getMainWindow().setTimeout(resolve, 200),
      );
      assert.equal(counter.requested, before, reason);
      assert.equal(counter.pending.size, 0, `${reason}: no pending frame`);
    };
    /** The centre of a work's body in the window. */
    const center = (win: Window, id: string) => {
      const { x, y, width, height } = svg(win)
        .querySelector(`[data-map-node="${id}"] .map-node-body`)!
        .getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    };
    /** Where the light is in the window. The fixture has one edge and the
     * point style leaves only a small moving light on a transparent canvas:
     * this is its visible centroid, from the native canvas pixels. */
    const lightPlace = (win: Window) => {
      const canvas =
        win.document.querySelector<HTMLCanvasElement>(".map-graph canvas")!;
      const { width, height } = canvas;
      const { data } = (
        canvas.getContext("2d") as unknown as CanvasRenderingContext2D
      ).getImageData(0, 0, width, height);
      let mass = 0,
        x = 0,
        y = 0;
      for (let i = 3; i < data.length; i += 4) {
        const alpha = data[i]!;
        if (!alpha) continue;
        const pixel = (i - 3) / 4;
        mass += alpha;
        x += alpha * (pixel % width);
        y += alpha * Math.floor(pixel / width);
      }
      const bounds = canvas.getBoundingClientRect();
      return mass
        ? {
            x: bounds.x + ((x / mass) * bounds.width) / width,
            y: bounds.y + ((y / mass) * bounds.height) / height,
          }
        : undefined;
    };
    const pointProgress = (win: Window, cited: string, citing: string) => {
      const from = center(win, cited),
        to = center(win, citing);
      const dx = to.x - from.x,
        dy = to.y - from.y;
      const lengthSquared = dx * dx + dy * dy;
      assert.isAbove(lengthSquared, 0);
      return () => {
        const light = lightPlace(win);
        return (
          light &&
          ((light.x - from.x) * dx + (light.y - from.y) * dy) / lengthSquared
        );
      };
    };
    /** How far the light has come on the one line as it is drawn now, and how
     * far beside it the light stands, in pixels. */
    const lightOnLine = (win: Window) => {
      const light = lightPlace(win);
      if (!light) return undefined;
      const line = svg(win).querySelector(
        "path.map-edge",
      ) as unknown as SVGPathElement;
      const matrix = line.getScreenCTM()!;
      const length = line.getTotalLength();
      let nearest = { along: 0, beside: Infinity };
      for (let along = 0; along <= 1; along += 0.001) {
        const { x, y } = line
          .getPointAtLength(along * length)
          .matrixTransform(matrix);
        const beside = Math.hypot(light.x - x, light.y - y);
        if (beside < nearest.beside) nearest = { along, beside };
      }
      return nearest;
    };
    const travelsToward = async (
      win: Window,
      cited: string,
      citing: string,
    ) => {
      const progressAt = pointProgress(win, cited, citing);
      let previous: number | undefined,
        advances = 0;
      await until(() => {
        const progress = progressAt();
        if (progress === undefined) {
          previous = undefined;
          return false;
        }
        const delta = previous === undefined ? 0 : progress - previous;
        previous = progress;
        // Large jumps are the next turn starting at the other end.
        if (Math.abs(delta) > 0.25 || Math.abs(delta) < 0.002) return false;
        assert.isAbove(
          delta,
          0,
          "the visible light advances toward the citing work",
        );
        return ++advances >= 3;
      }, "light advances along the cited-to-citing track");
    };

    it("shows Lines in both Maps only, remembers the choice in a new window, and draws Arrows without frames", async function () {
      Services.prefs.setStringPref(preference, "unrecognized-choice");
      let win = await openMap();
      assert.equal(chosen(win), "dynamic-comet-aurora");
      assert.isAbove(choice(win).getBoundingClientRect().width, 0);
      const corner = win.document.querySelector(".map-corner")!;
      assert.isTrue(corner.contains(choice(win)));
      assert.isNull(
        win.document.querySelector(
          ".cc-detail-toolbar [data-map-lines-choice]",
        ),
      );
      await until(() => mode(win) === "flow", "default flow");
      await running(win);
      assert.include(tooltip(win), getString("map-lines-note"));
      assert.equal(flowNote(win)?.textContent, getString("map-lines-note"));
      assert.isTrue(noteVisible(win), "a drawn Flow explains its direction");
      const edge = () => svg(win).querySelector("path.map-edge")!;
      assert.equal(win.getComputedStyle(edge())!.markerEnd, "none");
      const canvas = win.document.querySelector(".map-graph canvas")!;
      assert.exists(canvas);
      assert.equal(canvas.getAttribute("aria-hidden"), "true");
      assert.equal(win.getComputedStyle(canvas)!.pointerEvents, "none");
      await choose(win, "style", "point");
      await choose(win, "color", "ice");
      await travelsToward(win, "W2", "W1");
      pick(win, "[data-center-view]", "citations-map");
      await until(
        () => Boolean(svg(win)?.querySelector('[data-map-node="W3"]')),
        "Citations Map",
      );
      assert.equal(chosen(win), "dynamic-point-ice");
      assert.isAbove(choice(win).getBoundingClientRect().width, 0);
      assert.isTrue(
        win.document.querySelector(".map-corner")!.contains(choice(win)),
      );
      await running(win);
      assert.isTrue(noteVisible(win), "both Maps explain Flow direction");
      await travelsToward(win, "W1", "W3");
      for (const view of ["citations", "references"]) {
        pick(win, "[data-center-view]", view);
        await until(
          () => !choice(win) || choice(win).getBoundingClientRect().width === 0,
          "Lines hidden in list",
        );
      }
      disposeCitationCenter();
      await until(() => live.size === 0, "first Center unloaded");
      win = await openMap("citations-map");
      assert.equal(chosen(win), "dynamic-point-ice");
      await running(win);
      await choose(win, "motion", "static");
      await until(() => mode(win) === "arrows", "effective arrows");
      assert.include(win.getComputedStyle(edge())!.markerEnd, "map-arrow");
      assert.isFalse(noteVisible(win), "Arrows hide the Flow explanation");
      await stopped(win, "Arrows request no animation frame");
    });

    it("offers Motion, Style and Color under headings in one menu, and only the styles of the chosen motion", async function () {
      const win = await openMap();
      const button = choice(win);
      const text = (id: string) => getString(`map-lines-${id}` as "map-fit");
      assert.deepEqual(
        [...button.firstElementChild.children].map((item) =>
          item.localName === "menuseparator"
            ? "-"
            : `${item.localName}: ${item.getAttribute("label")}`,
        ),
        [
          `menucaption: ${text("motion")}`,
          `menuitem: ${text("dynamic")}`,
          `menuitem: ${text("static")}`,
          "-",
          `menucaption: ${text("style")}`,
          `menuitem: ${text("point")}`,
          `menuitem: ${text("comet")}`,
          `menuitem: ${text("arrows")}`,
          "-",
          `menucaption: ${text("color")}`,
          `menuitem: ${text("aurora")}`,
          `menuitem: ${text("ice")}`,
        ],
      );
      // A screen reader may leave out a heading: each entry names its group.
      for (const item of button.querySelectorAll("menuitem"))
        assert.equal(
          item.getAttribute("aria-label"),
          getString("map-lines-entry", {
            args: {
              heading: text(item.getAttribute("name")!),
              entry: item.getAttribute("label")!,
            },
          }),
        );
      const state = () => ({
        chosen: chosen(win),
        disabled: [...button.querySelectorAll('menuitem[disabled="true"]')].map(
          (item) => item.getAttribute("value"),
        ),
        caption: button.getAttribute("label"),
        name: button.getAttribute("aria-label"),
        light: tooltip(win).includes(text("note")),
        tooltip: tooltip(win).split("\n")[0],
      });
      const looks = (
        parts: [string, string, string],
        chosen: string,
        disabled: string[],
      ) =>
        assert.deepEqual(state(), {
          chosen,
          disabled,
          caption: text("label"),
          name: named(...parts),
          light: parts[0] === "dynamic",
          tooltip: named(...parts),
        });
      looks(["dynamic", "comet", "aurora"], "dynamic-comet-aurora", ["arrows"]);
      await choose(win, "style", "point");
      await choose(win, "color", "ice");
      looks(["dynamic", "point", "ice"], "dynamic-point-ice", ["arrows"]);
      // There and back: the style and the colour are those from before.
      await choose(win, "motion", "static");
      looks(["static", "arrows", "ice"], "static-arrows-ice", [
        "point",
        "comet",
      ]);
      await choose(win, "color", "aurora");
      looks(["static", "arrows", "aurora"], "static-arrows-aurora", [
        "point",
        "comet",
      ]);
      await choose(win, "motion", "dynamic");
      looks(["dynamic", "point", "aurora"], "dynamic-point-aurora", ["arrows"]);
    });

    it("names the controls of the Map in English and Chinese", async function () {
      const names: Record<string, [string, string]> = {
        "map-lines-label": ["Lines", "连线"],
        "map-lines-motion": ["Motion", "状态"],
        "map-lines-dynamic": ["Dynamic", "动态"],
        "map-lines-static": ["Static", "静态"],
        "map-lines-style": ["Style", "样式"],
        "map-lines-point": ["Light Point", "光点"],
        "map-lines-comet": ["Comet", "彗星"],
        "map-lines-arrows": ["Arrows", "箭头"],
        "map-lines-color": ["Color", "颜色"],
        "map-lines-aurora": ["Aurora", "极光"],
        "map-lines-ice": ["Ice", "冰蓝"],
        "map-years-label": ["Years", "年份"],
        "map-years-show": ["Show", "显示"],
        "map-years-hide": ["Hide", "隐藏"],
        "map-layout-label": ["Layout", "布局"],
        "map-layout-rings": ["Orbits", "轨道"],
        "map-layout-free": ["Clusters", "星团"],
        "result-filter-all-citations": ["All Citations", "全部引用"],
        "reference-center-filter-all-references": [
          "All References",
          "全部参考文献",
        ],
        "result-filter-new-citations": ["Unread Citations", "未读引用"],
        "reference-center-filter-local": ["In Library", "在文库中"],
        "reference-center-filter-absent": ["Not in Library", "不在文库中"],
      };
      for (const [n, locale] of ["en-US", "zh-CN"].entries()) {
        const { text, messages } = await builtTexts(locale);
        for (const [id, texts] of Object.entries(names))
          assert.equal(messages.get(id), texts[n], `${id}, ${locale}`);
        // One sentence each, and none that names a control that is gone.
        for (const id of [
          "map-layout-rings-note",
          "map-layout-free-note",
          "map-years-rings-only",
          "map-lines-still-reduced",
          "map-lines-still-forced",
          "map-lines-still-canvas",
        ])
          assert.match(messages.get(id) ?? "", /^[^.。]+[.。]$/, id);
        assert.include(messages.get("map-hidden-scope") ?? "", "{ $choice }");
        assert.notMatch(text, /Arrange by Citations|按引用关系排列/);
      }
    });

    it("takes over the old choice of arrows once and stays static when a colour is chosen", async function () {
      Services.prefs.setStringPref(preference, "arrows");
      let win = await openMap();
      const reopen = async () => {
        win.close();
        await until(() => live.size === 0, "Center unloaded");
        win = await openMap("citations-map");
      };
      assert.equal(chosen(win), "static-arrows-aurora");
      assert.equal(mode(win), "arrows");
      await choose(win, "color", "ice");
      assert.equal(mode(win), "arrows");
      await reopen();
      assert.equal(chosen(win), "static-arrows-ice");
      assert.equal(mode(win), "arrows");
      await choose(win, "motion", "dynamic");
      assert.equal(chosen(win), "dynamic-comet-ice", "Comet stands behind it");
      await until(() => mode(win) === "flow", "effective flow");
      await reopen();
      assert.equal(chosen(win), "dynamic-comet-ice");
    });

    it("tints the resting arrowheads in both themes, apart from a selection's, and leaves the lines", async function () {
      const theme = "browser.theme.toolbar-theme";
      const saved = Services.prefs.prefHasUserValue(theme)
        ? Services.prefs.getIntPref(theme)
        : undefined;
      Services.prefs.setStringPref(preference, "arrows");
      const win = await openMap();
      const rgb = (color: string) => color.match(/[\d.]+/g)!.map(Number);
      const light = (color: number[]) => {
        const [r, g, b] = color.map((channel) => {
          const c = channel / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      try {
        for (const [value, dark] of [
          [1, false],
          [0, true],
        ] as const) {
          Services.prefs.setIntPref(theme, value);
          await until(
            () =>
              win.matchMedia("(prefers-color-scheme: dark)")!.matches === dark,
            "theme",
          );
          const surface = win.document.querySelector(".map-surface")!;
          const line = svg(win).querySelector("path.map-edge")!;
          // The Map has no ground of its own; its halos have the one that
          // stands for it.
          const halo = win.document.createElement("span");
          halo.style.color = "var(--ct-halo)";
          surface.append(halo);
          const sky = rgb(win.getComputedStyle(halo)!.color);
          halo.remove();
          const heads: string[] = [];
          for (const color of ["aurora", "ice"]) {
            await choose(win, "color", color);
            const head = headColor(win);
            const style = win.getComputedStyle(line)!;
            // As they are seen: a line carries its head at its own opacity.
            const seen = (color: string, opacity: string) =>
              rgb(color).map(
                (channel, n) =>
                  channel * Number(opacity) + sky[n]! * (1 - Number(opacity)),
              );
            const resting = seen(head, style.opacity);
            const [high, low] = [light(resting), light(sky)].sort(
              (a, b) => b - a,
            );
            const where = `${color}, ${dark ? "dark" : "light"}`;
            assert.isAtLeast(
              (high! + 0.05) / (low! + 0.05),
              1.8,
              `${where}: a head is seen on the sky`,
            );
            const selected = seen(
              headColor(win, "-down"),
              win
                .getComputedStyle(surface)!
                .getPropertyValue("--map-related-opacity"),
            );
            assert.isAbove(
              Math.hypot(
                ...resting.map((channel, n) => channel - selected[n]!),
              ),
              70,
              `${where}: not a selection's blue`,
            );
            heads.push(
              [
                head,
                headColor(win, "-up"),
                headColor(win, "-down"),
                style.stroke,
              ].join(" "),
            );
          }
          const [aurora, ice] = heads.map((colors) => colors.split(" rgb"));
          assert.notEqual(aurora![0], ice![0], "the palettes differ");
          assert.deepEqual(
            aurora!.slice(1),
            ice!.slice(1),
            "the lines and a selection keep their colours",
          );
        }
      } finally {
        if (saved === undefined) Services.prefs.clearUserPref(theme);
        else Services.prefs.setIntPref(theme, saved);
      }
    });

    it("works by the keyboard and stays open for a second group; Escape closes it alone and returns to the button", async function () {
      const win = await openMap();
      const button = choice(win);
      const popup = button.firstElementChild;
      win.document
        .querySelector<HTMLButtonElement>(
          "#citation-center-map [data-map-fullscreen]",
        )!
        .click();
      const expanded = () =>
        win.document
          .getElementById("citation-center-layout")!
          .getAttribute("data-map-fullscreen");
      assert.equal(expanded(), "true");
      const press = keyboard(win);
      const active = () =>
        popup
          .querySelector('menuitem[_moz-menuactive="true"]')
          ?.getAttribute("value");
      const down = async (value: string) => {
        for (let n = 0; n < 9 && active() !== value; n++) {
          const before = active();
          press("ArrowDown", win.KeyEvent.DOM_VK_DOWN);
          await until(
            () => active() !== before,
            `an entry on the way to ${value}`,
          );
        }
        assert.equal(active(), value);
      };
      button.focus();
      assert.strictEqual(win.document.activeElement, button);
      press("Enter", win.KeyEvent.DOM_VK_RETURN);
      await until(() => popup.state === "open", "the menu opens");
      await down("point");
      press("Enter", win.KeyEvent.DOM_VK_RETURN);
      await until(() => chosen(win) === "dynamic-point-aurora", "Light Point");
      assert.equal(popup.state, "open", "it stays open after a choice");
      await down("ice");
      press("Enter", win.KeyEvent.DOM_VK_RETURN);
      await until(() => chosen(win) === "dynamic-point-ice", "Ice");
      assert.equal(popup.state, "open");
      press("Escape", win.KeyEvent.DOM_VK_ESCAPE);
      await until(() => popup.state === "closed", "Escape closes the menu");
      assert.equal(expanded(), "true", "and not the expanded graph");
      assert.strictEqual(win.document.activeElement, button);
      press("Escape", win.KeyEvent.DOM_VK_ESCAPE);
      assert.equal(expanded(), "false", "the next Escape does");
    });

    it("hides the direction sentence while loading and when the Map has no drawn edges", async function () {
      let release!: () => void;
      let citingStarted = false;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      read = async (query) => {
        if (query.kind === "work") return work("W1");
        if (query.kind === "citing") {
          citingStarted = true;
          await held;
          return { results: [], meta: { count: 0, next_cursor: null } };
        }
        return { results: query.ids.map((id) => work(id)) };
      };
      try {
        openWorkView({ id: "W1", title: "Fixture W1" }, "citations-map");
        await until(
          () => citingStarted && centers().length === 1,
          "held Map read",
        );
        const win = centers()[0];
        const pause = win.document.querySelector<HTMLButtonElement>(
          "#citation-center-map-footer .cc-pane-progress button",
        )!;
        await until(() => !pause.hidden, "Map is visibly loading");
        assert.isNotOk(svg(win)?.querySelector("path.map-edge"));
        const loadingNote = noteVisible(win);
        release();
        await until(
          () =>
            Boolean(pause.hidden) &&
            Boolean(svg(win)?.querySelector('[data-map-node="W1"]')),
          "empty Map read completed",
        );
        assert.isNotOk(svg(win)?.querySelector("path.map-edge"));
        assert.deepEqual(
          { loading: loadingNote, empty: noteVisible(win) },
          { loading: false, empty: false },
          "the direction sentence requires at least one drawn edge",
        );
      } finally {
        release();
      }
    });

    it("requests no frames while the Map is hidden, and resumes on return", async function () {
      const win = await openMap();
      await running(win);
      pick(win, "[data-center-view]", "references");
      await until(
        () => !svg(win) || svg(win).getBoundingClientRect().width === 0,
        "hidden Map",
      );
      await stopped(win, "hidden Map requests no frame");
      pick(win, "[data-center-view]", "references-map");
      await until(
        () => Boolean(svg(win)?.querySelector('[data-map-node="W2"]')),
        "Map shown again",
      );
      await running(win);
    });

    it("keeps the light going on its line while a work or the canvas is dragged", async function () {
      Services.prefs.setStringPref(preference, "point-ice");
      const win = await openMap();
      await running(win);
      const counter = counters.get(win)!;
      const graph = svg(win);
      // Synthetic pointer events cannot acquire OS pointer capture. Stub
      // that boundary only; the graph's real gesture handlers run.
      const captured = new Set<number>();
      Object.defineProperties(graph, {
        setPointerCapture: { value: (id: number) => captured.add(id) },
        hasPointerCapture: { value: (id: number) => captured.has(id) },
        releasePointerCapture: { value: (id: number) => captured.delete(id) },
      });
      const send = (
        target: Element,
        type: string,
        { x, y }: { x: number; y: number },
        buttons = 1,
      ) => {
        const event = win.document.createEvent("Event");
        event.initEvent(type, true, true);
        for (const [key, value] of Object.entries({
          pointerId: 7,
          button: 0,
          buttons,
          clientX: x,
          clientY: y,
        }))
          Object.defineProperty(event, key, { value });
        target.dispatchEvent(event);
      };
      for (const [what, target] of [
        ["a work", graph.querySelector('[data-map-node="W2"]')!],
        ["the canvas", graph],
      ] as const) {
        const pointer = center(win, "W2");
        const drawn = () => center(win, "W2");
        const before = drawn();
        // The drag begins at a frame that has the light early on its way, and
        // moves on after each frame. A step is at most a sixth of the way, so
        // the light neither passes the span unseen nor arrives in these frames.
        const seen: NonNullable<ReturnType<typeof lightOnLine>>[] = [];
        counter.afterFrame = () => {
          const light = lightOnLine(win);
          if (!seen.length) {
            if (!light || light.along < 0.1 || light.along > 0.3) return;
            send(target, "pointerdown", pointer);
          }
          seen.push(light ?? { along: NaN, beside: NaN });
          if (seen.length > 3) counter.afterFrame = undefined;
          else {
            pointer.x += 30;
            pointer.y += 30;
            send(graph, "pointermove", pointer);
          }
        };
        await until(() => seen.length > 3, `frames while ${what} is dragged`);
        assert.isTrue(captured.has(7), "drag is in progress");
        assert.isAbove(
          Math.hypot(drawn().x - before.x, drawn().y - before.y),
          20,
          `${what} has moved`,
        );
        for (const [n, { along, beside }] of seen.entries()) {
          assert.isBelow(beside, 2, `${what}, frame ${n}: on its line`);
          if (n)
            assert.isAbove(along, seen[n - 1].along, `${what}, frame ${n}: on`);
        }
        send(graph, "pointerup", pointer, 0);
        await running(win);
      }
    });

    it("stops frames on window deactivation and resumes the same light on activation", async function () {
      Services.prefs.setStringPref(preference, "point-ice");
      const win = await openMap();
      await running(win);
      const counter = counters.get(win)!;
      const progressAt = pointProgress(win, "W2", "W1");
      // Exercise the native window's event handlers without changing OS focus.
      const activity = (type: "activate" | "deactivate") => {
        const event = win.document.createEvent("Event");
        event.initEvent(type, false, false);
        win.dispatchEvent(event);
      };
      let pausedAt = 0;
      await until(() => {
        const progress = progressAt();
        if (progress === undefined || progress < 0.3 || progress > 0.6)
          return false;
        pausedAt = progress;
        activity("deactivate");
        return true;
      }, "deactivate with a visible signal midway along the edge");
      await stopped(win, "inactive window requests no frame");
      // Sample the first native frame after activation, before subsequent
      // frames can advance the light. Its position should exclude stopped time.
      let resumedAt: number | undefined;
      counter.afterFrame = () => {
        counter.afterFrame = undefined;
        resumedAt = progressAt() ?? NaN;
      };
      activity("activate");
      await until(() => resumedAt !== undefined, "first resumed frame");
      assert.closeTo(
        resumedAt!,
        pausedAt,
        0.01,
        "the light resumes where it stopped",
      );
      await running(win);
      await until(() => {
        const progress = progressAt();
        return progress !== undefined && progress > resumedAt! + 0.02;
      }, "the resumed light continues toward the citing work");
    });

    it("draws the light in the style and the colour chosen in the menu", async function () {
      const win = await openMap();
      await running(win); // The canvas has its size only after the first frame.
      const counter = counters.get(win)!;
      const progressAt = pointProgress(win, "W2", "W1");
      // The light is held at the first frame that has it midway, looked at
      // within that frame. A step is at most a sixth of the way, so none passes
      // the span unseen. A choice then draws the same light once more.
      let held = false;
      counter.afterFrame = () => {
        const progress = progressAt();
        if (progress === undefined || progress < 0.4 || progress > 0.6) return;
        counter.afterFrame = undefined;
        const event = win.document.createEvent("Event");
        event.initEvent("deactivate", false, false);
        win.dispatchEvent(event);
        held = true;
      };
      await until(() => held, "the light is held midway");
      const canvas =
        win.document.querySelector<HTMLCanvasElement>(".map-graph canvas")!;
      const middle = (id: string) => {
        const { x, y, width, height } = svg(win)
          .querySelector(`[data-map-node="${id}"] .map-node-body`)!
          .getBoundingClientRect();
        return [x + width / 2, y + height / 2] as const;
      };
      /** How long the light is along its line, in CSS pixels, and how much
       * bluer than green: Ice is, in either theme, and Aurora is hardly. */
      const light = () => {
        const { width, height } = canvas;
        const { data } = (
          canvas.getContext("2d") as unknown as CanvasRenderingContext2D
        ).getImageData(0, 0, width, height);
        const [from, to] = [middle("W2"), middle("W1")];
        const way = [to[0] - from[0], to[1] - from[1]] as const;
        const scale = canvas.getBoundingClientRect().width / width;
        let first = Infinity,
          last = -Infinity,
          mass = 0,
          blue = 0;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3]!;
          if (alpha < 26) continue;
          const along =
            (((i / 4) % width) * way[0] + Math.floor(i / 4 / width) * way[1]) *
            (scale / Math.hypot(...way));
          first = Math.min(first, along);
          last = Math.max(last, along);
          mass += alpha;
          blue += alpha * (data[i + 2]! - data[i + 1]!);
        }
        assert.isAbove(mass, 0, "a light is drawn");
        return { length: last - first, blue: blue / mass };
      };
      const drawn = async (part: Part, value: string) => {
        const { delivered } = counter;
        await choose(win, part, value);
        await until(
          () => counter.delivered > delivered && !counter.pending.size,
          `${value} is drawn`,
        );
        return light();
      };
      assert.isAbove(light().length, 20, "a Comet has a tail");
      const aurora = await drawn("style", "point");
      assert.isBelow(aurora.length, 14, "a Light Point has none");
      const ice = await drawn("color", "ice");
      assert.isBelow(ice.length, 14, "Ice keeps the Light Point");
      assert.isAbove(ice.blue - aurora.blue, 15, "Ice is bluer than Aurora");
      const comet = await drawn("style", "comet");
      assert.isAbove(comet.length, 20, "a Comet again");
    });

    for (const [condition, setter] of [
      ["reduced motion", "reduce"],
      ["forced colours", "forceColors"],
    ] as const) {
      it(`switches a running Map to arrows on ${condition} and resumes when it clears`, async function () {
        const win = await openMap();
        await until(
          () => mode(win) === "flow",
          "effective flow before media change",
        );
        await running(win);
        const counter = counters.get(win)!;
        counter[setter](true);
        await until(() => mode(win) === "arrows", `${condition} uses arrows`);
        assert.equal(
          chosen(win),
          "dynamic-comet-aurora",
          "effective fallback preserves choice",
        );
        const why = getString(
          setter === "reduce"
            ? "map-lines-still-reduced"
            : "map-lines-still-forced",
        );
        assert.include(tooltip(win), why, "says why arrows are seen");
        assert.notInclude(tooltip(win), getString("map-lines-note"));
        // The menu does not follow the system: Static is chosen and left again.
        await choose(win, "motion", "static");
        assert.notInclude(tooltip(win), why);
        await choose(win, "motion", "dynamic");
        assert.include(tooltip(win), why);
        assert.equal(mode(win), "arrows");
        assert.include(
          win.getComputedStyle(svg(win).querySelector("path.map-edge")!)!
            .markerEnd,
          "map-arrow",
        );
        assert.isFalse(
          noteVisible(win),
          `${condition} hides the Flow explanation`,
        );
        await stopped(win, `${condition} requests no frame`);
        counter[setter](false);
        await until(() => mode(win) === "flow", "effective flow restored");
        assert.isTrue(
          noteVisible(win),
          "effective flow explains its direction again",
        );
        assert.include(tooltip(win), getString("map-lines-note"));
        assert.notInclude(tooltip(win), why);
        await running(win);
      });
    }
  });

  describe("Map scope", function () {
    const svg = (win: Window) =>
      win.document.querySelector("#citation-center-map .map-graph svg")!;
    const node = (win: Window, id: string) =>
      svg(win)?.querySelector(`[data-map-node="${id}"]`);
    const nodes = (win: Window) =>
      [...svg(win).querySelectorAll("[data-map-node]")].map((n) =>
        n.getAttribute("data-map-node"),
      );
    type Shown = "all" | "unread" | "local" | "absent";
    /** The one menu that says which works the Map shows. */
    const menu = (win: Window) =>
      win.document.querySelector<CenterDropdown>("[data-center-filter]")!;
    const pick = (win: Window, selector: string, value: string) => {
      const control = win.document.querySelector<CenterDropdown>(selector)!;
      control.value = value;
      change(win, control, "command");
    };
    const entry = (win: Window, value: Shown) =>
      win.document.querySelector<XULMenuItemElement>(
        `[data-center-filter] menuitem[value="map-${value}"]`,
      )!;
    const named = (
      value: Shown,
      count: number,
      direction: "citations" | "references" = "references",
    ) =>
      getString("result-filter-count", {
        args: {
          label: getString(
            value === "unread"
              ? "result-filter-new-citations"
              : value !== "all"
                ? `reference-center-filter-${value}`
                : direction === "references"
                  ? "reference-center-filter-all-references"
                  : "result-filter-all-citations",
          ),
          count,
        },
      });
    /** One entry is chosen, and the menu's caption is its name. */
    const chosen = (win: Window, value: Shown) => {
      assert.equal(menu(win).value, `map-${value}`);
      assert.equal(
        menu(win).getAttribute("label"),
        entry(win, value).getAttribute("label"),
      );
    };
    const footer = (win: Window) =>
      win.document.querySelector("#citation-center-map-footer")!.textContent!;
    const card = (win: Window) =>
      win.document.querySelector<HTMLElement>('[data-map-card="node"]')!;
    const openCard = async (win: Window, id: string) => {
      node(win, id)!.dispatchEvent(
        new win.MouseEvent("contextmenu", { bubbles: true }),
      );
      await until(
        () =>
          !card(win).hidden &&
          card(win).querySelector("h2")?.textContent === `Fixture ${id}`,
        `card for ${id}`,
      );
    };
    /** The counts are those of all works, whatever is chosen. */
    const counts = (
      win: Window,
      local: number,
      all: number,
      direction: "citations" | "references" = "references",
    ) => {
      assert.equal(
        entry(win, "local").getAttribute("label"),
        named("local", local),
      );
      assert.equal(
        entry(win, "all").getAttribute("label"),
        named("all", all, direction),
      );
    };
    const show = async (win: Window, value: Shown, expected: string[]) => {
      pick(win, "[data-center-filter]", `map-${value}`);
      await until(
        () => nodes(win).sort().join() === [...expected].sort().join(),
        `${value} displays ${expected.join(", ")}`,
      );
      chosen(win, value);
    };
    const switchScope = (
      win: Window,
      value: "all" | "library",
      expected: string[],
    ) => show(win, value === "library" ? "local" : "all", expected);
    let baseCount: number, baseLocalCount: number;
    async function fixture(
      base = ["W2", "W3", "W4", "W5"],
      saved = ["W2", "W5", "W6"],
      branches: Record<string, string[]> = { W3: ["W6"], W2: ["W5"] },
    ) {
      baseCount = base.length;
      baseLocalCount = base.filter((id) => saved.includes(id)).length;
      const parent = await collection();
      const doi = (id: string) =>
        `10.1234/map-scope-${parent.key.toLowerCase()}-${id.toLowerCase()}`;
      for (const id of saved) await article(parent, `Local ${id}`, doi(id));
      const year = new Date().getFullYear();
      const remote = (id: string, refs: string[] = []) => {
        const number = Number(id.slice(1));
        // Spread the larger fixtures across years so that fitting the full
        // graph and fitting just W1/W2 have observably different extents.
        const age = id === "W5" ? 8 : number >= 10 ? number % 12 : 0;
        return {
          ...work(id, refs, id === "W3" ? 100 : 10),
          ...(id === "W4" ? {} : { doi: doi(id) }),
          publication_date: `${year - age}-01-01`,
        };
      };
      read = async (query) =>
        query.kind === "work"
          ? remote(
              query.target.value,
              query.target.value === "W1"
                ? base
                : (branches[query.target.value] ?? []),
            )
          : query.kind === "citing"
            ? {
                results: base.map((id) => remote(id, ["W1"])),
                meta: { count: base.length, next_cursor: null },
              }
            : {
                results: query.ids.map((id) => remote(id, branches[id] ?? [])),
              };
      return { parent, doi, remote };
    }
    async function openMap(
      direction: "references-map" | "citations-map" = "references-map",
    ) {
      openWorkView({ id: "W1", title: "Fixture W1" }, direction);
      await until(
        () =>
          centers().length === 1 &&
          Boolean(node(centers()[0], "W1")) &&
          !(
            centers()[0].document.getElementById(
              "citation-center-refresh-selected",
            ) as HTMLButtonElement
          ).disabled &&
          !centers()[0].document.querySelector(
            '[data-pane-status="library-index"]',
          ) &&
          entry(centers()[0], "local")?.getAttribute("label") ===
            named("local", baseLocalCount) &&
          entry(centers()[0], "all").getAttribute("label") ===
            named(
              "all",
              baseCount,
              direction === "references-map" ? "references" : "citations",
            ),
        "Map read and library scan completed",
      );
      return centers()[0];
    }

    it("keeps the root, saved works, layout and counts across scope, year and selection changes", async function () {
      await fixture();
      const win = await openMap();
      assert.sameMembers(nodes(win), ["W1", "W2", "W3", "W4", "W5"]);
      chosen(win, "all");
      counts(win, 2, 4);
      const position = (id: string) =>
        node(win, id)!.getAttribute("transform")!.split(" scale(")[0];
      const positions = ["W1", "W2", "W5"].map(position);
      const radius = node(win, "W2")!
        .querySelector(".map-node-body")!
        .getAttribute("r");
      const rings = () =>
        [...svg(win).querySelectorAll("[data-map-ring]")].map((ring) => [
          ring.getAttribute("data-map-ring"),
          ring.getAttribute("r"),
        ]);
      const beforeRings = rings();
      await switchScope(win, "library", ["W1", "W2", "W5"]);
      counts(win, 2, 4);
      assert.deepEqual(["W1", "W2", "W5"].map(position), positions);
      assert.equal(
        node(win, "W2")!.querySelector(".map-node-body")!.getAttribute("r"),
        radius,
      );
      assert.deepEqual(rings(), beforeRings);
      assert.lengthOf(
        svg(win).querySelectorAll("path.map-edge"),
        3,
        "only relations between shown works",
      );
      assert.isTrue(
        [...svg(win).querySelectorAll("path.map-edge title")].some((edge) =>
          edge.textContent!.includes("W5 → W2"),
        ),
        "the relation between two saved works stays",
      );
      pick(win, "[data-map-year]", "3");
      await until(() => !node(win, "W5"), "older saved work hidden by Year");
      counts(win, 1, 3);
      await openCard(win, "W2");
      counts(win, 1, 3); // A selection can reuse the drawing.
      await switchScope(win, "all", ["W1", "W2", "W3", "W4"]);
      counts(win, 1, 3);
    });

    it("reads Level 2 through a hidden work and hides an unsaved planet, which keeps its role", async function () {
      await fixture(["W3", "W4"], ["W6", "W8"], {
        W3: ["W6"],
        W4: ["W7"],
        W7: ["W8"],
      });
      const win = await openMap();
      await switchScope(win, "library", ["W1"]);
      counts(win, 0, 2);
      assert.include(footer(win), getString("map-scope-none"));
      pick(win, "[data-map-level]", "2");
      await until(
        () => Boolean(node(win, "W6")),
        "saved Level 2 work reached through unsaved W3",
      );
      assert.sameMembers(nodes(win), ["W1", "W6"]);
      assert.lengthOf(
        svg(win).querySelectorAll("path.map-edge"),
        0,
        "no substitute line",
      );
      await until(
        () =>
          entry(win, "all").getAttribute("label") ===
          named("all", 4, "references"),
        "both Level 2 branches read",
      );
      counts(win, 1, 4);
      assert.notInclude(footer(win), getString("map-scope-none"));
      await openCard(win, "W6");
      assert.include(
        card(win).textContent!,
        getString("map-reached-through", { args: { works: "Fixture W3" } }),
      );
      pick(win, "[data-map-level]", "3");
      await until(() => Boolean(node(win, "W8")), "saved Level 3 work");
      assert.sameMembers(nodes(win), ["W1", "W6", "W8"]);
      await openCard(win, "W8");
      assert.include(
        card(win).textContent!,
        getString("map-reached-through", {
          args: { works: "Fixture W7, Fixture W4" },
        }),
      );
      pick(win, "[data-map-level]", "1");
      await until(
        () => !node(win, "W6"),
        "Level 1 hides the retained Level 2 work",
      );
      counts(win, 0, 2);
      await openCard(win, "W1");
      counts(win, 0, 2); // The retained Level 2 facts must not leak into a reused drawing's counts.
      pick(win, "[data-map-level]", "2");
      await until(
        () => Boolean(node(win, "W6")) && !node(win, "W8"),
        "Level 2 works return",
      );
      await switchScope(win, "all", ["W1", "W3", "W4", "W6", "W7"]);
      await openCard(win, "W3");
      card(win)
        .querySelector<HTMLButtonElement>(
          '[data-map-detail-action="position-sub"]',
        )!
        .click();
      await until(
        () => Boolean(svg(win).querySelector('[data-map-core-marker="W3"]')),
        "an unsaved work is a planet",
      );
      await switchScope(win, "library", ["W1", "W6"]);
      assert.isNull(svg(win).querySelector('[data-map-core-marker="W3"]'));
      await switchScope(win, "all", ["W1", "W3", "W4", "W6", "W7"]);
      assert.exists(svg(win).querySelector('[data-map-core-marker="W3"]'));
      // In Library shows a saved planet without the unsaved work on its way.
      await openCard(win, "W6");
      card(win)
        .querySelector<HTMLButtonElement>(
          '[data-map-detail-action="position-sub"]',
        )!
        .click();
      pick(win, "[data-map-level]", "1");
      await until(() => !node(win, "W7"), "Level 1");
      assert.sameMembers(nodes(win), ["W1", "W3", "W4", "W6"]);
      await switchScope(win, "library", ["W1", "W6"]);
      assert.exists(svg(win).querySelector('[data-map-core-marker="W6"]'));
      assert.lengthOf(svg(win).querySelectorAll("path.map-edge"), 0);
    });

    it("names a saved base work whose original relation was superseded", async function () {
      const { remote } = await fixture(["W2", "W3"], ["W2"]);
      const win = await openMap();
      assert.lengthOf(svg(win).querySelectorAll("path.map-edge"), 2);
      assert.isTrue(
        [...svg(win).querySelectorAll("path.map-edge title")].some((edge) =>
          edge.textContent!.includes("W2 → W1"),
        ),
      );
      // The next expansion reads W1 again through W3. A concurrent read has
      // learnt a newer root reference list which no longer names W2.
      read = async (query) =>
        query.kind === "work"
          ? remote(
              query.target.value,
              query.target.value === "W1" ? ["W3"] : ["W1"],
            )
          : {
              results:
                query.kind === "batch" ? query.ids.map((id) => remote(id)) : [],
            };
      await service.getWork(
        { kind: "id", value: "W1" },
        "references",
        undefined,
        true,
      );
      await service.getWork(
        { kind: "id", value: "W3" },
        "references",
        undefined,
        true,
      );
      await openCard(win, "W3");
      card(win)
        .querySelector<HTMLButtonElement>(
          '[data-map-detail-action="position-sub"]',
        )!
        .click();
      await until(
        () =>
          ![...svg(win).querySelectorAll("path.map-edge title")].some((edge) =>
            edge.textContent!.includes("W2 → W1"),
          ),
        "new root reference list supersedes W2 relation",
      );
      await switchScope(win, "library", ["W1", "W2"]);
      assert.lengthOf(svg(win).querySelectorAll("path.map-edge"), 0);
      await openCard(win, "W2");
      assert.include(card(win).textContent!, getString("map-reached-directly"));
    });

    it("counts the projection before the filter and the drawing limit", async function () {
      const ids = Array.from({ length: 205 }, (_, i) => `W${i + 10}`);
      await fixture(ids, [ids[0], ids[1]]);
      const win = await openMap();
      counts(win, 2, 205);
      assert.lengthOf(nodes(win), 200);
      await switchScope(win, "library", ["W1", ids[0], ids[1]]);
      counts(win, 2, 205);
      assert.isNotOk(
        win.document.querySelector('[data-pane-status*="Overview"]'),
      );
      assert.notInclude(
        footer(win),
        "Overview",
        "the whole layout's size cannot impose a visible-work limit on three nodes",
      );
      await switchScope(
        win,
        "all",
        // All as well cited and linked to the star alone: by ID.
        ["W1", ...[...ids].sort((a, b) => a.localeCompare(b)).slice(0, 199)],
      );
      const notice = (shown: number, total: number, edges: number) =>
        `Overview: ${shown} of ${total} works, those with the most links, and ${edges} of ${total - 1} lines. Select a work to prioritize its neighbors.`;
      await until(
        () => footer(win).includes(notice(200, 206, 199)),
        "the notice counts works and lines",
      );
      pick(win, "[data-map-year]", "10");
      await until(
        () => !footer(win).includes("206"),
        "only what Year lets through is counted",
      );
    });

    it("names the lines alone when every work has its place", async function () {
      // Each of 65 works cites those before it: 2,080 lines, and 65 to the star.
      const ids = Array.from({ length: 65 }, (_, i) => `W${i + 10}`);
      await fixture(
        ids,
        [],
        Object.fromEntries(ids.map((id, i) => [id, ids.slice(0, i)])),
      );
      const win = await openMap();
      assert.lengthOf(nodes(win), 66);
      assert.lengthOf(svg(win).querySelectorAll("path.map-edge"), 2000);
      assert.include(
        footer(win),
        "Overview: 2,000 of 2,145 lines. Select a work to prioritize its lines.",
      );
    });

    it("shows one choice of one menu in both Maps, from each to each, with counts that no choice changes", async function () {
      // W4 has no DOI and cannot be checked: it is in neither of the two.
      await fixture();
      const win = await openMap();
      const shows: Record<Shown, string[]> = {
        all: ["W1", "W2", "W3", "W4", "W5"],
        unread: ["W1"],
        local: ["W1", "W2", "W5"],
        absent: ["W1", "W3"],
      };
      const offered = () =>
        [...menu(win).querySelectorAll("menuitem")]
          .filter((item) => !(item as XULMenuItemElement).hidden)
          .map((item) => item.getAttribute("label"));
      for (const direction of ["references", "citations"] as const) {
        if (direction === "citations") {
          pick(win, "[data-center-view]", "citations-map");
          await until(
            () =>
              nodes(win).length === 5 &&
              entry(win, "all").getAttribute("label") ===
                named("all", 4, "citations"),
            "Citations Map",
          );
        }
        assert.isNull(
          win.document.querySelector(".cc-detail-toolbar [role=group]"),
          "no group of buttons beside the menu",
        );
        const entries = [
          named("all", 4, direction),
          ...(direction === "citations" ? [named("unread", 0)] : []),
          named("local", 2),
          named("absent", 1),
        ];
        assert.deepEqual(offered(), entries);
        const choices = (["all", "unread", "local", "absent"] as const).filter(
          (value) => value !== "unread" || direction === "citations",
        );
        for (const from of choices)
          for (const to of choices) {
            if (from === to) continue;
            await show(win, from, shows[from]);
            assert.deepEqual(offered(), entries, `under ${from}`);
            await show(win, to, shows[to]);
          }
        await show(win, "all", shows.all);
      }
    });

    it("remembers In Library under a narrowing choice, which lasts for its own Map and acts as All", async function () {
      const ids = ["W2", ...Array.from({ length: 10 }, (_, i) => `W${i + 10}`)];
      await fixture(ids, ["W2"]);
      let win = await openMap("citations-map");
      const camera = () => svg(win).getAttribute("viewBox");
      const fit = () =>
        win.document
          .querySelector<HTMLButtonElement>("[data-map-fit]")!
          .click();
      fit();
      const allFit = camera();
      await show(win, "local", ["W1", "W2"]);
      assert.notEqual(camera(), allFit);
      const remembered = () => Services.prefs.getStringPref(mapScopePreference);
      assert.equal(remembered(), "library");
      for (const [value, expected] of [
        ["absent", ["W1", ...ids.slice(1)]],
        ["unread", ["W1"]],
      ] as const) {
        await show(win, value, [...expected]);
        assert.equal(camera(), allFit, `the camera of All under ${value}`);
        fit();
        assert.equal(camera(), allFit, `the whole graph fits under ${value}`);
        assert.equal(remembered(), "library", `${value} is not remembered`);
      }
      assert.isNull(
        win.document.querySelector('[data-pane-status="map-scope"]'),
      );
      // Unread is offered in the Citations Map only; the other Map shows what
      // both remember, and this one has its choice back.
      pick(win, "[data-center-view]", "references-map");
      await until(
        () =>
          entry(win, "all").getAttribute("label") ===
            named("all", ids.length) && nodes(win).sort().join() === "W1,W2",
        "References Map in In Library",
      );
      chosen(win, "local");
      assert.isTrue(entry(win, "unread").hidden);
      pick(win, "[data-center-view]", "citations-map");
      await until(
        () => menu(win).value === "map-unread" && nodes(win).join() === "W1",
        "Unread Citations again",
      );
      chosen(win, "unread");
      win.close();
      await until(() => live.size === 0, "first Center unloaded");
      win = await openMap("citations-map");
      await until(
        () => nodes(win).sort().join() === "W1,W2",
        "a new window shows In Library",
      );
      chosen(win, "local");
    });

    it("Show in Map goes to All for a work that is not saved and keeps In Library for one that is", async function () {
      await fixture();
      const win = await openMap("citations-map");
      const reveal = () =>
        card(win)
          .querySelector<HTMLButtonElement>(
            '[data-map-detail-action="show-hidden"]',
          )!
          .click();
      const remembered = () => Services.prefs.getStringPref(mapScopePreference);
      // A saved work that only the Year hides.
      await show(win, "local", ["W1", "W2", "W5"]);
      await openCard(win, "W5");
      pick(win, "[data-map-year]", "3");
      await until(() => !node(win, "W5"), "older saved work hidden by Year");
      assert.include(card(win).textContent!, getString("map-hidden"));
      reveal();
      await until(() => Boolean(node(win, "W5")), "W5 shown again");
      chosen(win, "local");
      assert.sameMembers(nodes(win), ["W1", "W2", "W5"]);
      // One that Not in Library hides, over the remembered In Library.
      await openCard(win, "W2");
      await show(win, "absent", ["W1", "W3"]);
      reveal();
      await until(() => Boolean(node(win, "W2")), "W2 shown again");
      chosen(win, "local");
      assert.equal(remembered(), "library");
      // One that is not saved, from Unread over the remembered In Library.
      await show(win, "absent", ["W1", "W3"]);
      await openCard(win, "W3");
      await show(win, "unread", ["W1"]);
      reveal();
      await until(() => Boolean(node(win, "W3")), "W3 shown again");
      chosen(win, "all");
      assert.equal(remembered(), "all");
    });

    it("fits and remembers each scope's camera per Map, even after returning from a list", async function () {
      const ids = ["W2", ...Array.from({ length: 10 }, (_, i) => `W${i + 10}`)];
      await fixture(ids, ["W2"]);
      const win = await openMap();
      const camera = () =>
        svg(win).getAttribute("viewBox")!.split(" ").map(Number);
      const fit = () =>
        win.document
          .querySelector<HTMLButtonElement>("[data-map-fit]")!
          .click();
      const zoom = () => {
        const bounds = svg(win).getBoundingClientRect();
        svg(win).dispatchEvent(
          new win.WheelEvent("wheel", {
            deltaY: 100,
            clientX: bounds.left + bounds.width / 3,
            clientY: bounds.top + bounds.height / 3,
            cancelable: true,
          }),
        );
      };
      fit();
      const allFit = camera();
      zoom();
      const allCamera = camera();
      assert.isAbove(allCamera[2], allFit[2]);
      await switchScope(win, "library", ["W1", "W2"]);
      const libraryFit = camera();
      assert.isBelow(libraryFit[2], allFit[2]);
      zoom();
      const libraryCamera = camera();
      assert.isAbove(libraryCamera[2], libraryFit[2]);
      await switchScope(win, "all", ["W1", ...ids]);
      assert.deepEqual(camera(), allCamera);
      fit();
      assert.deepEqual(camera(), allFit);
      pick(win, "[data-center-view]", "citations-map");
      await until(
        () =>
          entry(win, "all").getAttribute("label") ===
          named("all", ids.length, "citations"),
        "other Map ready",
      );
      await switchScope(win, "library", ["W1", "W2"]);
      zoom();
      zoom();
      const citationsCamera = camera();
      assert.notDeepEqual(citationsCamera, libraryCamera);
      pick(win, "[data-center-view]", "references");
      await until(
        () =>
          !win.document
            .querySelector<HTMLElement>("#citation-center-map")!
            .getBoundingClientRect().width,
        "list visible",
      );
      pick(win, "[data-center-view]", "references-map");
      await until(
        () => Boolean(node(win, "W2")) && menu(win).value === "map-local",
        "return to References Map",
      );
      assert.deepEqual(camera(), libraryCamera);
      fit();
      assert.deepEqual(camera(), libraryFit);
      pick(win, "[data-center-view]", "citations-map");
      await until(
        () =>
          entry(win, "all").getAttribute("label") ===
          named("all", ids.length, "citations"),
        "return to Citations Map",
      );
      assert.deepEqual(camera(), citationsCamera);
    });

    it("remembers scope in both Maps and across windows, and reveals a scope-hidden selection", async function () {
      await fixture();
      let win = await openMap();
      await switchScope(win, "library", ["W1", "W2", "W5"]);
      const referencesSvg = svg(win);
      pick(win, "[data-center-view]", "citations-map");
      await until(
        () =>
          Boolean(svg(win)) &&
          svg(win) !== referencesSvg &&
          nodes(win).sort().join() === "W1,W2,W5" &&
          entry(win, "all").getAttribute("label") ===
            named("all", 4, "citations"),
        "Citations Map scope counts",
      );
      assert.sameMembers(nodes(win), ["W1", "W2", "W5"]);
      counts(win, 2, 4, "citations");
      chosen(win, "local");
      assert.isFalse(entry(win, "unread").hidden);
      pick(win, "[data-center-view]", "references");
      await until(
        () => menu(win).value === "ref-all" && entry(win, "local").hidden,
        "the Map's choices hidden outside Maps",
      );
      win.close();
      await until(() => live.size === 0, "first Center unloaded");
      win = await openMap("citations-map");
      await until(
        () => nodes(win).sort().join() === "W1,W2,W5",
        "reopened Citations Map draws library scope",
      );
      assert.sameMembers(nodes(win), ["W1", "W2", "W5"]);
      chosen(win, "local");
      await switchScope(win, "all", ["W1", "W2", "W3", "W4", "W5"]);
      assert.isFalse(entry(win, "unread").hidden);
      await openCard(win, "W3");
      await switchScope(win, "library", ["W1", "W2", "W5"]);
      const hidden = card(win).textContent!;
      assert.include(
        hidden,
        getString("map-hidden-scope", {
          args: { choice: getString("result-filter-all-citations") },
        }),
      );
      assert.include(hidden, getString("result-filter-all-citations"));
      card(win)
        .querySelector<HTMLButtonElement>(
          '[data-map-detail-action="show-hidden"]',
        )!
        .click();
      await until(
        () => Boolean(node(win, "W3")) && menu(win).value === "map-all",
        "Show hidden restores All",
      );
      assert.equal(Services.prefs.getStringPref(mapScopePreference), "all");
    });

    it("retains membership during a new scan and discovers newly saved works when it ends", async function () {
      const { parent, doi } = await fixture();
      const win = await openMap();
      await switchScope(win, "library", ["W1", "W2", "W5"]);
      const savedNode = node(win, "W2");
      const getAll = Zotero.Items.getAll;
      let release!: () => void;
      let entered = false;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
        entered = true;
        await held;
        return getAll.apply(Zotero.Items, args);
      }) as typeof getAll;
      try {
        await article(parent, "New local W3", doi("W3"));
        await until(
          () =>
            entered &&
            Boolean(
              win.document.querySelector('[data-pane-status="library-index"]'),
            ),
          "library scan held open",
        );
        // Allow the scheduled rendering task to run while the scan is held.
        await new Promise<void>((resolve) => win.setTimeout(resolve, 0));
        assert.sameMembers(nodes(win), ["W1", "W2", "W5"]);
        assert.strictEqual(
          node(win, "W2"),
          savedNode,
          "scan start does not redraw the graph",
        );
        counts(win, 2, 4);
        assert.isNull(
          win.document.querySelector('[data-pane-status="map-scope"]'),
        );
        assert.notInclude(footer(win), getString("map-scope-none"));
        pick(win, "[data-map-year]", "3");
        await until(
          () => !node(win, "W5"),
          "year change redraws during the held scan",
        );
        assert.sameMembers(nodes(win), ["W1", "W2"]);
        counts(win, 1, 3);
        pick(win, "[data-map-year]", "all");
        await until(
          () => Boolean(node(win, "W5")),
          "previous membership survives the redraw",
        );
        await openCard(win, "W2");
        assert.equal(
          card(win).querySelector(".map-card-nowhere")?.textContent,
          "Unresolved",
          "the card claims nothing that it cannot show",
        );
      } finally {
        Zotero.Items.getAll = getAll;
        release();
      }
      await until(
        () => Boolean(card(win).querySelector("[data-map-location]")),
        "the path in the open card after the scan",
      );
      assert.isNull(card(win).querySelector(".map-card-nowhere"));
      await until(
        () => Boolean(node(win, "W3")),
        "newly saved work appears after scan",
      );
      assert.sameMembers(nodes(win), ["W1", "W2", "W3", "W5"]);
      counts(win, 3, 4);
      assert.isNull(
        win.document.querySelector('[data-pane-status="map-scope"]'),
      );
    });

    it("opens in In Library before the first scan and omits a zero pending count", async function () {
      await fixture(["W4", "W5"], ["W5"]);
      Services.prefs.setStringPref(mapScopePreference, "library");
      const getAll = Zotero.Items.getAll;
      let release!: () => void;
      let entered = false;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
        entered = true;
        await held;
        return getAll.apply(Zotero.Items, args);
      }) as typeof getAll;
      let win: Window;
      try {
        openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
        await until(
          () =>
            entered &&
            centers().length === 1 &&
            Boolean(node(centers()[0], "W1")) &&
            entry(centers()[0], "all").getAttribute("label") ===
              named("all", 2) &&
            footer(centers()[0]).includes(
              getString("map-scope-pending", { args: { count: 1 } }),
            ),
          "first Map read while the index is held",
        );
        win = centers()[0];
        chosen(win, "local");
        assert.deepEqual(nodes(win), ["W1"]);
        counts(win, 0, 2);
        pick(win, "[data-map-year]", "3");
        await until(
          () =>
            entry(win, "all").getAttribute("label") ===
            named("all", 1, "references"),
          "only the DOI-less work remains in the year projection",
        );
        assert.isNull(
          win.document.querySelector('[data-pane-status="map-scope"]'),
        );
        pick(win, "[data-map-year]", "all");
        await until(
          () =>
            footer(win).includes(
              getString("map-scope-pending", { args: { count: 1 } }),
            ),
          "pending notice returns",
        );
      } finally {
        Zotero.Items.getAll = getAll;
        release();
      }
      await until(() => Boolean(node(win, "W5")), "first index finds W5");
      assert.sameMembers(nodes(win), ["W1", "W5"]);
      counts(win, 1, 2);
      assert.isNull(
        win.document.querySelector('[data-pane-status="map-scope"]'),
      );
      const camera = svg(win).getAttribute("viewBox");
      win.document.querySelector<HTMLButtonElement>("[data-map-fit]")!.click();
      assert.equal(
        svg(win).getAttribute("viewBox"),
        camera,
        "first fit uses the shown works",
      );
    });

    it("omits the none found notice for a paper without works", async function () {
      await fixture([], []);
      Services.prefs.setStringPref(mapScopePreference, "library");
      const win = await openMap();
      assert.deepEqual(nodes(win), ["W1"]);
      counts(win, 0, 0);
      assert.isNull(
        win.document.querySelector('[data-pane-status="map-scope"]'),
      );
    });

    // The rows below the badges of a work's card (doc/design/CITATION_MAP_DESIGN.md).
    // Names relied on: `[data-map-action-row]` with "location", "links",
    // "position" and "read"; `[data-map-focus-action]` on every button, whatever its state;
    // `[data-map-detail-action]` only on a part of the control that can be taken.
    describe("work card", function () {
      const row = (win: Window, name: string) =>
        card(win).querySelector<HTMLElement>(`[data-map-action-row="${name}"]`);
      const action = (win: Window, key: string) =>
        card(win).querySelector<HTMLButtonElement>(
          `[data-map-focus-action="${key}"]`,
        )!;
      const keys = (parent: Element) =>
        [
          ...parent.querySelectorAll<HTMLElement>("[data-map-focus-action]"),
        ].map((button) => button.dataset.mapFocusAction);
      const lines = (win: Window) =>
        [...row(win, "location")!.querySelectorAll("[data-map-location]")].map(
          (line) => line.textContent,
        );
      /** What the row says in place of a path. */
      const nowhere = (win: Window) =>
        row(win, "location")!.querySelector(".map-card-nowhere")?.textContent;
      /** What a button says to the pointer and to a screen reader. */
      const said = (win: Window, key: string) => action(win, key).title;
      const parts = ["position-main", "position-sub", "position-none"] as const;
      type Look = "filled" | "open" | "dimmed";
      const look = (win: Window, key: string): Look => {
        const part = action(win, key);
        assert.isFalse(part.disabled, `${key} can be reached`);
        const looks: Look[] = [];
        const inert = part.getAttribute("aria-disabled") === "true";
        if (part.getAttribute("aria-pressed") === "true") {
          assert.isTrue(inert, `${key}, the present position, does nothing`);
          looks.push("filled");
        } else if (inert) looks.push("dimmed");
        if (part.dataset.mapDetailAction === key) looks.push("open");
        assert.lengthOf(looks, 1, `${key} has one state`);
        return looks[0]!;
      };
      /** The symbol of a button and the places of it that are highlighted. */
      const symbol = (win: Window, key: string) => {
        const symbols = action(win, key).querySelectorAll("svg");
        assert.lengthOf(symbols, 1, key);
        assert.equal(symbols[0]!.getAttribute("aria-hidden"), "true");
        return {
          svg: symbols[0]!,
          lit: [...symbols[0]!.querySelectorAll("[data-map-place]")]
            .filter((place) => place.hasAttribute("data-map-lit"))
            .map((place) => place.getAttribute("data-map-place")),
        };
      };
      const control = (win: Window, ...expected: string[][]) => {
        assert.deepEqual(
          parts.map((key) => [look(win, key), said(win, key)]),
          expected,
        );
        // Its own place, whatever the position of the work.
        for (const key of parts)
          assert.deepEqual(symbol(win, key).lit, [
            key.slice("position-".length),
          ]);
      };
      const marked = (win: Window) =>
        [...svg(win).querySelectorAll("[data-map-core-marker]")]
          .map((marker) => marker.getAttribute("data-map-core-marker"))
          .sort()
          .join();
      const take = async (win: Window, key: string, cores: string) => {
        action(win, key).click();
        await until(() => marked(win) === cores, `cores ${cores}`);
      };
      const settled = (win: Window) =>
        new Promise<void>((resolve) => win.setTimeout(resolve, 100));
      const STAR = "This work is the star of the Map.";
      const PLANET = "This work is a planet.";
      const MOON = "This work is a moon.";
      const DRAW = "Draw the Map around this work.";
      const CITES = "Also show the works it cites.";
      const CITED = "Also show the works that cite it.";
      const ALONE = "Show it without its own surroundings.";
      const NEEDS = "The Map needs its star. Make another work the star first.";
      /** The buttons in each position, one of them the present one. */
      const star = [
        ["filled", STAR],
        ["dimmed", NEEDS],
        ["dimmed", NEEDS],
      ];
      const planet = [
        ["open", DRAW],
        ["filled", PLANET],
        ["open", ALONE],
      ];
      const moon = [
        ["open", DRAW],
        ["open", CITES],
        ["filled", MOON],
      ];

      /** Records where the main window is asked to go, and stays there. */
      async function navigated(run: () => void | Promise<void>) {
        const view = Zotero.getActiveZoteroPane()!
          .collectionsView as unknown as {
          selectCollection(id: number): Promise<boolean>;
        };
        const original = view.selectCollection;
        const went: number[] = [];
        view.selectCollection = async (id) => {
          went.push(id);
          return false;
        };
        try {
          await run();
          await until(() => went.length > 0, "navigation");
        } finally {
          view.selectCollection = original;
        }
        return went;
      }
      const popup = (win: Window) =>
        win.document.getElementById(
          "citation-tracker-location-popup",
        ) as XULMenuPopupElement | null;

      it("shows the one place of a saved work as text and goes there directly", async function () {
        const { parent } = await fixture();
        const win = await openMap();
        await openCard(win, "W2");
        const path = `${Zotero.Libraries.userLibrary.name} / ${parent.name}`;
        assert.deepEqual(lines(win), [path]);
        assert.isUndefined(nowhere(win), "the path says it");
        const show = action(win, "location");
        assert.isFalse(show.disabled);
        assert.include(show.textContent!, "Show in Library");
        assert.notInclude(show.textContent!, "▾");
        assert.deepEqual(await navigated(() => show.click()), [parent.id]);
        assert.isNull(popup(win), "no chooser for one place");
      });

      it("shows several places on a line each, at most three, and offers all of them", async function () {
        const { parent } = await fixture();
        const others: Zotero.Collection[] = [];
        for (const name of ["Place B", "Place C", "Place D", "Place E"]) {
          const other = await collection();
          other.name = name;
          await other.saveTx();
          others.push(other);
        }
        const saved = (id: string) =>
          fixtureItems.find(
            (item) => item.getField("title") === `Local ${id}`,
          )!;
        saved("W2").setCollections([parent.id, others[0]!.id]);
        await saved("W2").saveTx();
        saved("W5").setCollections([parent, ...others].map(({ id }) => id));
        await saved("W5").saveTx();
        const library = Zotero.Libraries.userLibrary.name;
        const all = ["Map fixture", "Place B", "Place C", "Place D", "Place E"];
        const paths = all.map((name) => `${library} / ${name}`);
        const win = await openMap();
        for (const [id, count, shown] of [
          ["W2", 2, paths.slice(0, 2)],
          ["W5", 5, [...paths.slice(0, 3), "and 2 more"]],
        ] as const) {
          await openCard(win, id);
          assert.deepEqual(lines(win), [...shown]);
          const show = action(win, "location");
          assert.include(show.textContent!, "Show in Library");
          assert.include(show.textContent!, "▾");
          show.click();
          await until(() => Boolean(popup(win)), "chooser");
          const offered = [...popup(win)!.querySelectorAll("menuitem")].slice(
            1,
          ) as XULMenuItemElement[];
          assert.deepEqual(
            offered.map((entry) => entry.getAttribute("label")),
            paths.slice(0, count),
          );
          assert.deepEqual(
            await navigated(() => change(win, offered[1]!, "command")),
            [others[0]!.id],
          );
          popup(win)!.hidePopup();
        }
      });

      it("keeps the three buttons in their places and disables one without a target", async function () {
        await fixture();
        // OpenAlex gives a DOI as an address.
        const address = <T>(value: T): T => {
          const work = value as { doi?: string };
          return work.doi
            ? { ...value, doi: `https://doi.org/${work.doi}` }
            : value;
        };
        const answer = read;
        read = async (query) => {
          const value = (await answer(query)) as { results?: unknown[] };
          return value.results
            ? { ...value, results: value.results.map(address) }
            : address(value);
        };
        const win = await openMap();
        const launched: string[] = [];
        const words = {
          local: undefined,
          absent: "Not in Library",
          unknown: "Unresolved",
        };
        const launchURL = Zotero.launchURL;
        Zotero.launchURL = (url) => void launched.push(url);
        try {
          for (const [id, membership, disabled] of [
            ["W2", "local", []],
            ["W3", "absent", ["location"]],
            // Without a DOI there is no page and no way to find a copy.
            ["W4", "unknown", ["location", "official"]],
          ] as const) {
            await openCard(win, id);
            assert.exists(
              card(win).querySelector(
                `[data-reference-membership="${membership}"]`,
              ),
            );
            // Without a place it is said where the path would stand.
            assert.equal(nowhere(win), words[membership], id);
            assert.equal(
              win.document.getElementById(
                row(win, "location")!.getAttribute("aria-labelledby")!,
              )?.textContent,
              "Library",
            );
            assert.lengthOf(
              card(win).querySelectorAll("[data-reference-membership]"),
              1,
            );
            assert.lengthOf(lines(win), id === "W2" ? 1 : 0, id);
            const open = row(win, "links")!;
            // Each with its symbol before its name, and no other sign.
            for (const [key, name, file] of [
              ["location", "Show in Library", "folder"],
              ["official", "Official Page", "open-link"],
              ["openalex", "OpenAlex", "open-link"],
            ] as const) {
              const button = action(win, key);
              assert.equal(button.textContent, name);
              const symbol = button.querySelector("img")!;
              assert.strictEqual(button.firstElementChild, symbol, key);
              assert.include(symbol.src, `/${file}.svg`);
              await until(() => symbol.complete, `symbol of ${key}`);
              assert.isAbove(symbol.naturalWidth, 0, `${key} has its symbol`);
              assert.equal(symbol.alt, "");
              assert.isAtMost(
                symbol.getBoundingClientRect().right,
                button.lastElementChild!.getBoundingClientRect().left,
              );
            }
            assert.deepEqual(keys(open), ["location", "official", "openalex"]);
            assert.deepEqual(
              [...open.querySelectorAll("button")]
                .filter((button) => button.disabled)
                .map((button) => button.dataset.mapFocusAction),
              [...disabled],
              id,
            );
          }
          await openCard(win, "W3");
          for (const key of ["location", "official", "openalex"])
            action(win, key).click();
          await until(() => launched.length === 2, "two pages");
          assert.match(launched[0]!, /^https:\/\/doi\.org\/10\.1234\//);
          assert.equal(launched[1], "https://openalex.org/W3");
        } finally {
          Zotero.launchURL = launchURL;
        }
      });

      it("says Not in Library where the path of another work begins, greyed like the labels", async function () {
        await fixture();
        const win = await openMap();
        await openCard(win, "W2");
        const path = row(win, "location")!.querySelector(
          "[data-map-location]",
        )!;
        const { left } = path.getBoundingClientRect();
        const { fontSize, opacity } = win.getComputedStyle(path)!;
        assert.equal(opacity, "1");
        for (const id of ["W3", "W4"]) {
          await openCard(win, id);
          const state = card(win).querySelector(".map-card-nowhere")!;
          const style = win.getComputedStyle(state)!;
          assert.closeTo(state.getBoundingClientRect().left, left, 0.5);
          assert.equal(style.fontSize, fontSize);
          assert.equal(style.backgroundColor, "rgba(0, 0, 0, 0)", "no pill");
          assert.equal(
            style.opacity,
            win.getComputedStyle(
              card(win).querySelector("[data-map-row-label]")!,
            )!.opacity,
          );
        }
      });

      it("says for each button of the position which state it has and why, and moves the work between them", async function () {
        await fixture();
        const win = await openMap();
        const nothing = async (cores: string, ...inert: string[]) => {
          for (const key of inert) action(win, key).click();
          await settled(win);
          assert.equal(marked(win), cores);
        };
        await openCard(win, "W1");
        assert.deepEqual(keys(row(win, "position")!), [...parts]);
        assert.deepEqual(
          parts.map((key) => action(win, key).textContent),
          ["Star", "Planet", "Moon"],
        );
        control(win, ...star);
        await nothing("W1", ...parts);
        await openCard(win, "W3");
        control(win, ...moon);
        await nothing("W1", "position-none");

        await take(win, "position-sub", "W1,W3");
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        assert.deepEqual(keys(row(win, "position")!), [...parts]);
        control(win, ...planet);
        await nothing("W1,W3", "position-sub");
        await openCard(win, "W1");
        control(win, ...star);
        // Any number, in any layer, also one found through another planet.
        await openCard(win, "W2");
        control(win, ...moon);
        await take(win, "position-sub", "W1,W2,W3");
        await openCard(win, "W6");
        control(win, ...moon);
        await take(win, "position-sub", "W1,W2,W3,W6");
        control(win, ...planet);

        // Each goes by itself: W6 stays, also when W3 is a moon again.
        await openCard(win, "W3");
        await take(win, "position-none", "W1,W2,W6");
        control(win, ...moon);
        assert.include(nodes(win), "W6");
        await openCard(win, "W6");
        await take(win, "position-none", "W1,W2");
        control(win, ...moon);
        assert.include(
          card(win).textContent!,
          getString("map-hidden-level"),
          "nothing else shows W6 at Level 1",
        );
        await take(win, "position-sub", "W1,W2,W6");
        await until(() => Boolean(node(win, "W6")), "W6 again");
      });

      it("makes a moon or a planet the star of its own Map, and keeps the former Map", async function () {
        await fixture(undefined, ["W2", "W5"]);
        const win = await openMap();
        const drawnAround = (id: string) =>
          until(
            () =>
              svg(win)
                ?.querySelector(".map-root")
                ?.getAttribute("data-map-node") === id,
            `the Map around ${id}`,
          );
        await openCard(win, "W3");
        await take(win, "position-sub", "W1,W3");
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        action(win, "position-main").click();
        await drawnAround("W3");
        assert.equal(marked(win), "W3", "a planet became the star");
        await until(() => Boolean(node(win, "W6")), "the works it cites");
        await openCard(win, "W6");
        control(win, ...moon);
        action(win, "position-main").click();
        await drawnAround("W6");
        assert.equal(marked(win), "W6", "a moon became the star");
        openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
        await drawnAround("W1");
        await until(
          () => marked(win) === "W1,W3",
          "the planet of the former Map",
        );
      });

      it("says by direction what a planet shows", async function () {
        await fixture();
        const win = await openMap("citations-map");
        await openCard(win, "W3");
        control(win, moon[0]!, ["open", CITED], moon[2]!);
      });

      it("names star and planet to the pointer and to a screen reader, and marks them by shape", async function () {
        await fixture();
        const win = await openMap();
        await openCard(win, "W3");
        await take(win, "position-sub", "W1,W3");
        for (const [id, name, ticks] of [
          ["W1", "Star", 4],
          ["W3", "Planet", 2],
          ["W2", undefined, 0],
        ] as const) {
          const said = [
            node(win, id)!.getAttribute("aria-label")!.split("; "),
            node(win, id)!.querySelector("title")!.textContent!.split("\n"),
          ];
          for (const words of said)
            assert.deepEqual(
              words.filter((word) => /^(Star|Planet|Moon)$/.test(word)),
              name ? [name] : [],
              id,
            );
          assert.lengthOf(
            svg(win).querySelectorAll(
              `[data-map-core-marker="${id}"] .map-reticle`,
            ),
            ticks,
            id,
          );
        }
        assert.isNull(svg(win).querySelector("[data-map-core-marker] text"));
      });

      it("counts the planets that a refresh no longer finds", async function () {
        const { remote } = await fixture();
        const win = await openMap();
        for (const id of ["W2", "W3"]) {
          await openCard(win, id);
          action(win, "position-sub").click();
          await until(() => marked(win).includes(id), id);
        }
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        const answer = read;
        read = async (query) =>
          query.kind === "work" && query.target.value === "W1"
            ? remote("W1", ["W2", "W4", "W5"])
            : answer(query);
        const refresh = win.document.getElementById(
          "citation-center-refresh-selected",
        ) as HTMLButtonElement;
        await until(() => !refresh.disabled, "Refresh Map");
        refresh.click();
        await until(() => marked(win) === "W1,W2", "W3 is gone");
        await until(
          () => footer(win).includes("1 planet no longer found"),
          "the footer says so",
        );
        assert.equal(
          getString("map-position-lost", { args: { count: 2 } }),
          "2 planets no longer found",
        );
      });

      it("offers Continue in the footer while reads are pending and none runs", async function () {
        await fixture();
        const win = await openMap();
        const status = () =>
          win.document.querySelector('[data-pane-status="map-level"]');
        const resume = () => status()?.querySelector("button");
        assert.isNotOk(status(), "everything is read");
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        let reading = false;
        const answer = read;
        read = async (query) => {
          if (query.kind === "batch" && query.ids.includes("W6")) {
            reading = true;
            await held;
          }
          return answer(query);
        };
        try {
          pick(win, "[data-map-level]", "2");
          await until(() => reading, "a read at Level 2");
          assert.isNotOk(resume(), "the run goes on by itself");
          win.document
            .querySelector<HTMLButtonElement>(
              "#citation-center-map-footer .cc-pane-progress button",
            )!
            .click();
          await until(() => Boolean(resume()), "Continue after the pause");
          assert.match(status()!.textContent!, /[1-9] sources pending/);
          assert.equal(
            resume()!.textContent,
            getString("reference-center-continue"),
          );
        } finally {
          release();
        }
        resume()!.click();
        await until(() => !status(), "gone when everything is read");
        assert.isOk(node(win, "W6"), "Level 2 is shown");
      });

      describe("a read that stopped", function () {
        const refresh = (win: Window) =>
          win.document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLButtonElement;
        const status = (win: Window) =>
          win.document.querySelector('[data-pane-status="map-level"]');
        /** The one Continue of the footer. */
        const proceed = async (win: Window) => {
          const buttons = () => [
            ...win.document.querySelectorAll<HTMLButtonElement>(
              "#citation-center-map-footer [data-pane-status] button",
            ),
          ];
          await until(() => buttons().length > 0, "Continue in the footer");
          assert.isFalse(refresh(win).disabled, "Refresh Map can be pressed");
          assert.deepEqual(
            buttons().map((button) => button.textContent),
            [getString("reference-center-continue")],
          );
          return buttons()[0];
        };
        const pause = async (win: Window) => {
          const button = () =>
            win.document.querySelector<HTMLButtonElement>(
              "#citation-center-map-footer .cc-pane-progress button",
            );
          await until(() => Boolean(button() && !button()!.hidden), "Pause");
          button()!.click();
        };
        /** Lets the queries that match fail, or wait until they are released. */
        const stop = (
          how: "failed" | "paused",
          matches: (query: RelationshipQuery) => boolean,
        ) => {
          const answer = read;
          let release!: () => void;
          const held = new Promise<void>((resolve) => (release = resolve));
          const stopped = { reached: false, end: () => undefined as void };
          read = async (query) => {
            if (matches(query)) {
              stopped.reached = true;
              if (how === "failed") throw new Error("offline");
              await held;
            }
            return answer(query);
          };
          stopped.end = () => {
            read = answer;
            release();
          };
          return stopped;
        };

        for (const how of ["failed", "paused"] as const)
          it(`offers Continue for a first lookup that ${how === "failed" ? "failed" : "was paused"}, before there is a Map`, async function () {
            await fixture();
            const lookup = stop(how, (query) => query.kind === "work");
            try {
              openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
              await until(
                () => lookup.reached && centers().length === 1,
                "the first lookup",
              );
              const win = centers()[0];
              if (how === "paused") await pause(win);
              const button = await proceed(win);
              assert.isNotOk(node(win, "W1"), "there is no Map yet");
              lookup.end();
              button.click();
              await until(() => Boolean(node(win, "W2")), "the Map");
              await until(() => !status(win), "everything is read");
            } finally {
              lookup.end();
            }
          });

        for (const how of ["failed", "paused"] as const)
          for (const next of ["Refresh Map", "Continue"] as const)
            it(`reads on by ${next} after a refresh that ${how === "failed" ? "failed" : "was paused"}, and keeps the Map until then`, async function () {
              const { remote } = await fixture();
              const answer = read;
              read = async (query) =>
                query.kind === "citing" && query.id === "W1"
                  ? {
                      results: (query.cursor === "*"
                        ? ["W2", "W3"]
                        : ["W4", "W5"]
                      ).map((id) => remote(id, ["W1"])),
                      meta: {
                        count: 4,
                        next_cursor: query.cursor === "*" ? "second" : null,
                      },
                    }
                  : answer(query);
              const win = await openMap("citations-map");
              const all = nodes(win).sort().join();
              assert.equal(all, "W1,W2,W3,W4,W5");
              const last = stop(
                how,
                (query) => query.kind === "citing" && query.cursor === "second",
              );
              try {
                refresh(win).click();
                await until(() => last.reached, "the last page");
                if (how === "paused") await pause(win);
                const button = await proceed(win);
                assert.equal(nodes(win).sort().join(), all, "the Map stands");
                last.end();
                (next === "Continue" ? button : refresh(win)).click();
                await until(() => !status(win), "everything is read");
                assert.equal(nodes(win).sort().join(), all);
                assert.isFalse(refresh(win).disabled);
              } finally {
                last.end();
              }
            });

        for (const view of [
          "citations-map",
          "references-map",
          "both-map",
        ] as const)
          for (const moves of [false, true])
            it(`${moves ? "leaves the focus where the reader went after" : "keeps the focus through"} Continue by the keyboard, ${view}`, async function () {
              await fixture();
              const fails = (query: RelationshipQuery) =>
                query.kind === (view === "references-map" ? "batch" : "citing");
              const answer = read;
              read = async (query) => {
                if (fails(query)) throw new Error("offline");
                return answer(query);
              };
              openWorkView({ id: "W1", title: "Fixture W1" }, view);
              await until(() => centers().length === 1, "the window");
              const win = centers()[0];
              const button = await proceed(win);
              await until(() => Boolean(node(win, "W1")), "the star");
              win.focus();
              await until(() => win.document.hasFocus(), "foreground");
              const press = keyboard(win);
              const enter = () => press("Enter", win.KeyEvent.DOM_VK_RETURN);
              const active = () => win.document.activeElement;
              /** Presses Enter on Continue; the answer waits for `end`. */
              let end = () => undefined as void;
              const goOn = async (succeeds: boolean) => {
                const held = new Promise<void>((resolve) => (end = resolve));
                let asked = false;
                read = async (query) => {
                  if (fails(query)) {
                    asked = true;
                    await held;
                    if (!succeeds) throw new Error("offline");
                  }
                  return answer(query);
                };
                enter();
                await until(() => asked, "Enter asks again");
                await settled(win);
              };
              try {
                button.focus();
                await goOn(false);
                assert.strictEqual(active(), button, "while it is read");
                assert.equal(button.getAttribute("aria-disabled"), "true");
                const before = requests.length;
                enter();
                await settled(win);
                assert.equal(requests.length, before, "nothing to press now");
                end();
                await until(
                  () => !button.hasAttribute("aria-disabled"),
                  "it failed again",
                );
                assert.strictEqual(
                  active(),
                  button,
                  "after the second failure",
                );
                await goOn(true);
                const other = win.document.querySelector<HTMLElement>(
                  "[data-map-fullscreen]",
                )!;
                if (moves) {
                  other.focus();
                  await until(
                    () => !status(win)?.querySelector("button"),
                    "nothing to press, nothing to see",
                  );
                }
                end();
                await until(() => !status(win), "everything is read");
                await settled(win);
                if (moves) assert.strictEqual(active(), other);
                else
                  assert.equal(active()?.getAttribute("data-map-node"), "W1");
              } finally {
                end();
              }
            });

        /** The Pause of the footer, with the focus on it. */
        const onPause = async (win: Window) => {
          const button = win.document.querySelector<HTMLButtonElement>(
            "#citation-center-map-footer .cc-pane-progress button",
          )!;
          await until(() => !button.hidden, "Pause");
          win.focus();
          await until(() => win.document.hasFocus(), "foreground");
          button.focus();
          assert.strictEqual(win.document.activeElement, button);
          return button;
        };

        for (const view of [
          "citations-map",
          "references-map",
          "both-map",
        ] as const) {
          const lists = (query: RelationshipQuery) =>
            query.kind === (view === "references-map" ? "batch" : "citing");
          for (const [when, matches] of [
            ["the first lookup", () => true],
            ["a list", lists],
          ] as const)
            it(`hands the focus from Pause to Continue by the keyboard, ${when}, ${view}`, async function () {
              await fixture();
              const held = stop("paused", matches);
              try {
                openWorkView({ id: "W1", title: "Fixture W1" }, view);
                await until(() => centers().length === 1, "the window");
                const win = centers()[0];
                await until(() => held.reached, "a read that is held");
                await onPause(win);
                const active = () => win.document.activeElement;
                const press = keyboard(win);
                press("Enter", win.KeyEvent.DOM_VK_RETURN);
                const button = await proceed(win);
                await settled(win);
                assert.strictEqual(active(), button, "on Continue");
                assert.isFalse(button.hasAttribute("aria-disabled"));
                press("Enter", win.KeyEvent.DOM_VK_RETURN);
                await until(
                  () => button.getAttribute("aria-disabled") === "true",
                  "the read goes on",
                );
                assert.strictEqual(active(), button, "while it is read");
                held.end();
                await until(() => !status(win), "everything is read");
                await settled(win);
                assert.equal(active()?.getAttribute("data-map-node"), "W1");
              } finally {
                held.end();
              }
            });

          it(`leaves a reader where they are when Pause is clicked, ${view}`, async function () {
            await fixture();
            const held = stop("paused", lists);
            try {
              openWorkView({ id: "W1", title: "Fixture W1" }, view);
              await until(() => centers().length === 1, "the window");
              const win = centers()[0];
              await until(() => held.reached, "a read that is held");
              const button = await onPause(win);
              const other = win.document.querySelector<HTMLElement>(
                "[data-map-fullscreen]",
              )!;
              other.focus();
              button.click();
              await proceed(win);
              await settled(win);
              assert.strictEqual(win.document.activeElement, other);
            } finally {
              held.end();
            }
          });
        }

        for (const [what, over] of [
          ["star", false],
          ["card over it", true],
        ] as const)
          it(`keeps the focus on Pause from one list to the next, and hands it to the ${what} when all is read`, async function () {
            await fixture();
            // The end of the one that was set last leaves the other.
            const second = stop("paused", (query) => query.kind === "citing");
            const first = stop("paused", (query) => query.kind === "batch");
            try {
              openWorkView({ id: "W1", title: "Fixture W1" }, "both-map");
              await until(() => centers().length === 1, "the window");
              const win = centers()[0];
              await until(() => first.reached, "the references");
              await until(() => Boolean(node(win, "W1")), "the star");
              if (over) await openCard(win, "W1");
              const button = await onPause(win);
              let left = 0;
              button.addEventListener("blur", () => left++);
              first.end();
              await until(() => second.reached, "the citing works");
              await settled(win);
              assert.strictEqual(win.document.activeElement, button);
              assert.equal(left, 0, "it never left");
              second.end();
              await until(
                () => win.document.activeElement !== button,
                "everything is read",
              );
              await settled(win);
              assert.isNotOk(status(win));
              if (over)
                assert.strictEqual(win.document.activeElement, card(win));
              else
                assert.equal(
                  win.document.activeElement?.getAttribute("data-map-node"),
                  "W1",
                );
            } finally {
              first.end();
              second.end();
            }
          });

        it("takes Pause by the keyboard also between two lists", async function () {
          await fixture();
          const citing = stop("paused", (query) => query.kind === "citing");
          const batch = stop("paused", (query) => query.kind === "batch");
          const later = globalThis.setTimeout;
          try {
            openWorkView({ id: "W1", title: "Fixture W1" }, "both-map");
            await until(() => centers().length === 1, "the window");
            const win = centers()[0];
            await until(() => batch.reached, "the references");
            const button = await onPause(win);
            // The scan of the library uses the same timer.
            await until(
              () =>
                !win.document.querySelector(
                  '[data-pane-status="library-index"]',
                ),
              "the library",
            );
            // The turn that a run gives the window before its next source.
            globalThis.setTimeout = ((run: () => void, ms?: number) =>
              later(run, ms || 1000)) as typeof setTimeout;
            batch.end();
            await settled(win);
            assert.isFalse(citing.reached, "between the two");
            assert.strictEqual(win.document.activeElement, button);
            keyboard(win)("Enter", win.KeyEvent.DOM_VK_RETURN);
            const next = await proceed(win);
            await settled(win);
            assert.strictEqual(win.document.activeElement, next);
          } finally {
            globalThis.setTimeout = later;
            batch.end();
            citing.end();
          }
        });

        /** The star is no source of `expansions`: its own read is the base. */
        for (const how of ["paused", "failed", "stopped short"] as const)
          it(`continues the star's own read that ${how === "paused" ? "was paused" : how} from its card, once for each press`, async function () {
            const short = how === "stopped short";
            // Without its details W5 cannot be found in the library.
            const { remote } = await fixture(undefined, short ? [] : undefined);
            const answer = read;
            const asked: string[] = [];
            read = async (query) => {
              if (query.kind === "batch")
                asked.push(`batch ${query.ids.join(" ")}`);
              if (query.kind === "citing") {
                asked.push(`citing ${query.cursor}`);
                const first = query.cursor === "*";
                return {
                  results: (first ? ["W2", "W3"] : ["W4", "W5"]).map((id) =>
                    remote(id, ["W1"]),
                  ),
                  meta: { count: 4, next_cursor: first ? "second" : null },
                };
              }
              if (query.kind === "batch" && short)
                return {
                  results: query.ids
                    .filter((id) => id !== "W5")
                    .map((id) => remote(id)),
                };
              return answer(query);
            };
            const win = await openMap(
              short ? "references-map" : "citations-map",
            );
            const again = short ? "batch W5" : "citing second";
            const last = stop(
              how === "paused" ? "paused" : "failed",
              (query) => query.kind === "citing" && query.cursor === "second",
            );
            try {
              if (!short) {
                refresh(win).click();
                await until(() => last.reached, "the last page");
                if (how === "paused") await pause(win);
              }
              await proceed(win);
              await openCard(win, "W1");
              const resume = async () => {
                await until(() => Boolean(row(win, "read")), "Reading");
                assert.deepEqual(keys(row(win, "read")!), ["continue-core"]);
                return action(win, "continue-core");
              };
              if (how !== "paused") {
                // The answer is still the same.
                asked.length = 0;
                last.reached = false;
                (await resume()).click();
                await until(() => last.reached || asked.length > 0, "a try");
                await proceed(win);
                await settled(win);
                assert.deepEqual(asked, short ? [again] : []);
              }
              const button = await resume();
              last.end();
              if (short) read = answer;
              // The answer that Pause gave up comes now and is not used.
              await Zotero.Promise.delay(20);
              asked.length = 0;
              const before = requests.length;
              button.click();
              await until(() => !row(win, "read") && !status(win), "all read");
              assert.equal(requests.length, before + 1, "one request");
              if (!short) assert.deepEqual(asked, [again], "where it stopped");
              assert.equal(nodes(win).sort().join(), "W1,W2,W3,W4,W5");
            } finally {
              last.end();
            }
          });

        for (const how of ["failed", "stopped short"] as const)
          it(`repeats a source that ${how} by Continue when a filter hides its work`, async function () {
            const { remote } = await fixture(undefined, undefined, {
              W5: ["W7"],
            });
            const answer = read;
            let asked = 0;
            read = async (query) => {
              if (query.kind !== "batch" || !query.ids.includes("W7"))
                return answer(query);
              asked++;
              if (how === "failed") throw new Error("offline");
              // OpenAlex leaves out a work that it does not know.
              return {
                results: query.ids
                  .filter((id) => id !== "W7")
                  .map((id) => remote(id)),
              };
            };
            const win = await openMap();
            pick(win, "[data-map-year]", "3");
            await until(() => !node(win, "W5"), "Year hides W5");
            pick(win, "[data-map-level]", "2");
            const button = await proceed(win);
            assert.match(
              status(win)!.textContent!,
              /0 sources pending, 1 unresolved/,
            );
            assert.isNull(node(win, "W5"), "its card cannot be opened");
            assert.equal(asked, 1);
            button.click();
            await until(() => asked === 2, "a second try");
            const again = await proceed(win);
            await settled(win);
            assert.equal(asked, 2, "it is not repeated by itself");
            read = answer;
            again.click();
            await until(() => !status(win), "everything is read");
            pick(win, "[data-map-year]", "all");
            await until(() => Boolean(node(win, "W7")), "W7");
          });
      });

      it("offers no position to a local-only work and disables its OpenAlex page", async function () {
        // No read gives such a work at present, so the node of a real one gets
        // the identity here.
        const prototype = MapPane.prototype as unknown as {
          renderDetail(...args: any[]): void;
        };
        const original = prototype.renderDetail;
        const local = "local:1:ABCD2345";
        let asRoot = false;
        prototype.renderDetail = function (...args) {
          const [state, scope, ...rest] = args;
          const view = { ...rest[4], selected: local };
          original.call(
            this,
            state,
            {
              ...scope,
              nodes: scope.nodes.map((n: { id: string }) =>
                n.id === "W2" ? { ...n, id: local } : n,
              ),
            },
            ...rest.slice(0, 4),
            view,
            asRoot ? local : rest[5],
            rest[6],
          );
        };
        try {
          await fixture();
          const win = await openMap();
          await openCard(win, "W2");
          assert.isNull(row(win, "position"));
          assert.isFalse(action(win, "location").disabled);
          assert.isTrue(action(win, "openalex").disabled);
          asRoot = true;
          pick(win, "[data-map-year]", "10");
          await until(() => Boolean(row(win, "position")), "local star");
          control(win, ...star);
        } finally {
          prototype.renderDetail = original;
        }
      });

      it("offers the star no other position when a planet cites it back", async function () {
        await fixture(undefined, undefined, { W3: ["W1", "W6"] });
        const win = await openMap();
        await openCard(win, "W3");
        await take(win, "position-sub", "W1,W3");
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        await openCard(win, "W1");
        control(win, ...star);
      });

      it("moves a work by Enter and Space, and does nothing on a dimmed or the present button", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(() => win.document.hasFocus(), "foreground");
        const press = keyboard(win);
        const enter = () => press("Enter", 13);
        const space = () => press(" ", 32);
        const pushed = async (key: string, push: () => void, cores: string) => {
          action(win, key).focus();
          push();
          await until(() => marked(win) === cores, `${key}: ${cores}`);
          await settled(win);
          assert.equal(marked(win), cores);
          assert.strictEqual(win.document.activeElement, action(win, key));
        };
        await openCard(win, "W1");
        for (const push of [enter, space])
          for (const key of parts) await pushed(key, push, "W1");
        await openCard(win, "W3");
        for (const push of [enter, space]) {
          await pushed("position-none", push, "W1");
          await pushed("position-sub", push, "W1,W3");
          await pushed("position-sub", push, "W1,W3");
          await pushed("position-none", push, "W1");
        }
      });

      it("keeps the focus on the button that was pressed through the redraws of the read", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(() => win.document.hasFocus(), "foreground");
        await openCard(win, "W3");
        action(win, "position-sub").focus();
        await take(win, "position-sub", "W1,W3");
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        assert.strictEqual(
          win.document.activeElement,
          action(win, "position-sub"),
        );
        assert.equal(look(win, "position-sub"), "filled");
        action(win, "position-none").focus();
        await take(win, "position-none", "W1");
        await until(() => !node(win, "W6"), "redrawn");
        assert.strictEqual(
          win.document.activeElement,
          action(win, "position-none"),
        );
      });

      it("offers Show in Map beside the sentence that a filter hides the work", async function () {
        await fixture();
        const win = await openMap();
        await openCard(win, "W5");
        assert.isNull(action(win, "show-hidden"));
        pick(win, "[data-map-year]", "3");
        await until(
          () => Boolean(action(win, "show-hidden")),
          "hidden by Year",
        );
        const reveal = action(win, "show-hidden");
        assert.isFalse(row(win, "links")!.contains(reveal));
        assert.include(
          reveal.parentElement!.textContent!,
          getString("map-hidden"),
        );
        reveal.click();
        await until(() => Boolean(node(win, "W5")), "W5 shown again");
        assert.isNull(action(win, "show-hidden"));
        // Beyond the Level the sentence stands alone.
        pick(win, "[data-map-level]", "2");
        await until(() => Boolean(node(win, "W6")), "W6 at Level 2");
        await openCard(win, "W6");
        pick(win, "[data-map-level]", "1");
        await until(
          () => card(win).textContent!.includes(getString("map-hidden-level")),
          "hidden by the Level",
        );
        assert.isNull(action(win, "show-hidden"));
      });

      for (const core of [false, true])
        it(`continues a stopped read in a row of its own for a ${core ? "planet" : "moon"}`, async function () {
          await fixture();
          const answer = read;
          let refuse = true;
          read = async (query) => {
            if (refuse && query.kind === "batch" && query.ids.includes("W6"))
              throw new Error("Fixture read refused");
            return answer(query);
          };
          const win = await openMap();
          await openCard(win, "W3");
          assert.isNull(row(win, "read"));
          if (core) await take(win, "position-sub", "W1,W3");
          else pick(win, "[data-map-level]", "2");
          await until(() => Boolean(row(win, "read")), "the read stopped");
          assert.equal(
            look(win, core ? "position-sub" : "position-none"),
            "filled",
            "the position is what it was",
          );
          assert.deepEqual(keys(row(win, "read")!), ["continue-core"]);
          const resume = action(win, "continue-core");
          assert.equal(
            resume.textContent,
            getString("reference-center-continue"),
          );
          refuse = false;
          resume.click();
          await until(
            () =>
              !row(win, "read") &&
              Boolean(node(win, "W6")?.textContent?.includes("Fixture W6")),
            "the read went on",
          );
        });

      it("sets the labels level with the first line, gives the buttons one height and wraps in a narrow card", async function () {
        const { parent } = await fixture();
        const second = await collection();
        const saved = fixtureItems.find(
          (item) => item.getField("title") === "Local W2",
        )!;
        saved.setCollections([parent.id, second.id]);
        await saved.saveTx();
        const win = await openMap();
        await openCard(win, "W2");
        await take(win, "position-sub", "W1,W2");
        const middle = (element: Element) => {
          const { top, height } = element.getBoundingClientRect();
          return top + height / 2;
        };
        const label = (name: string) =>
          row(win, name)!.querySelector("[data-map-row-label]")!;
        for (const [name, first] of [
          [
            "location",
            row(win, "location")!.querySelector("[data-map-location]")!,
          ],
          ["links", action(win, "location")],
          ["position", action(win, "position-main")],
        ] as const)
          assert.closeTo(middle(label(name)), middle(first), 1.5, name);
        const buttons = ["links", "position"].flatMap((name) => [
          ...row(win, name)!.querySelectorAll("button"),
        ]);
        assert.lengthOf(buttons, 6);
        // Nothing but the buttons, no text (user decision 2026-12-26).
        assert.deepEqual(
          [...row(win, "position")!.querySelectorAll("*")]
            .filter(
              (element) =>
                !element.childElementCount && !element.closest("svg"),
            )
            .map((element) => element.textContent),
          ["Position", "Star", "Planet", "Moon"],
        );
        // Three buttons of their own, with the gaps and corners of Open.
        const apart = (name: string) => {
          const [a, b, c] = [...row(win, name)!.querySelectorAll("button")];
          const gap = (left: Element, right: Element) =>
            right.getBoundingClientRect().left -
            left.getBoundingClientRect().right;
          return [
            gap(a!, b!).toFixed(1),
            gap(b!, c!).toFixed(1),
            ...[a, b, c].map(
              (button) => win.getComputedStyle(button!)!.borderRadius,
            ),
          ];
        };
        assert.deepEqual(apart("position"), apart("links"));
        assert.isAbove(Number(apart("position")[0]), 0);
        const { height } = buttons[0]!.getBoundingClientRect();
        for (const button of buttons)
          assert.closeTo(
            button.getBoundingClientRect().height,
            height,
            0.5,
            button.textContent!,
          );
        card(win).style.width = "250px";
        const box = card(win).getBoundingClientRect();
        const pieces = [
          ...card(win).querySelectorAll(
            "[data-map-row-label], [data-map-action-row] button, [data-map-location]",
          ),
        ].map((element) => ({
          text: element.textContent!,
          rect: element.getBoundingClientRect(),
        }));
        for (const [n, { text, rect }] of pieces.entries()) {
          assert.isAtLeast(rect.left, box.left, text);
          assert.isAtMost(rect.right, box.right, text);
          for (const other of pieces.slice(n + 1))
            assert.isTrue(
              rect.right <= other.rect.left + 0.5 ||
                other.rect.right <= rect.left + 0.5 ||
                rect.bottom <= other.rect.top + 0.5 ||
                other.rect.bottom <= rect.top + 0.5,
              `${text} and ${other.text} do not overlap`,
            );
        }
      });

      it("breaks a long path and wraps the position in a narrow card", async function () {
        const { parent } = await fixture();
        parent.name = "Unbroken".repeat(20);
        await parent.saveTx();
        const win = await openMap();
        await openCard(win, "W2");
        await take(win, "position-sub", "W1,W2");
        // Every width between one row and one button in each.
        const tops = () =>
          new Set(
            parts.map((key) =>
              Math.round(action(win, key).getBoundingClientRect().top),
            ),
          ).size;
        const rows = new Set<number>();
        for (let width = 420; width >= 130; width -= 4) {
          card(win).style.width = `${width}px`;
          rows.add(tops());
          const path = row(win, "location")!.querySelector<HTMLElement>(
            "[data-map-location]",
          )!;
          assert.isAtMost(path.scrollWidth, path.clientWidth, `${width}px`);
          assert.isAtMost(
            path.getBoundingClientRect().right,
            card(win).getBoundingClientRect().right,
          );
          for (const key of parts)
            assert.isAtMost(
              action(win, key).getBoundingClientRect().right,
              card(win).getBoundingClientRect().right,
              `${width}px`,
            );
        }
        assert.isAbove(rows.size, 1, "the buttons wrap in some of them");
      });

      it("gives each position a symbol that differs in colour alone, and marks the present one, in both themes", async function () {
        const theme = "browser.theme.toolbar-theme";
        const saved = Services.prefs.prefHasUserValue(theme)
          ? Services.prefs.getIntPref(theme)
          : undefined;
        await fixture();
        const win = await openMap();
        const css = (element: Element) => win.getComputedStyle(element)!;
        const place = (key: string, name: string) =>
          symbol(win, key).svg.querySelector(`[data-map-place="${name}"]`)!;
        const button = (key: string) => {
          action(win, key).style.transition = "none";
          const { borderBottomColor, backgroundColor, fontWeight } = css(
            action(win, key),
          );
          return [borderBottomColor, backgroundColor, fontWeight];
        };
        try {
          for (const [value, dark, orange] of [
            [1, false, "rgb(208, 111, 0)"],
            [0, true, "rgb(255, 167, 51)"],
          ] as const) {
            Services.prefs.setIntPref(theme, value);
            await until(
              () =>
                win.matchMedia("(prefers-color-scheme: dark)")!.matches ===
                dark,
              "theme",
            );
            await openCard(win, "W3");
            const text = css(card(win)).color;
            const drawings = parts.map((key) => {
              const { svg } = symbol(win, key);
              assert.lengthOf(svg.querySelectorAll("[id]"), 0);
              assert.closeTo(svg.getBoundingClientRect().width, 18, 0.1);
              return [...svg.querySelectorAll("circle, path")]
                .map((shape) =>
                  ["cx", "cy", "r", "d"]
                    .map((name) => shape.getAttribute(name))
                    .join(),
                )
                .join(";");
            });
            assert.lengthOf(new Set(drawings), 1, "one drawing");
            const [centre, inner, outer] = ["main", "sub", "none"].map((name) =>
              Number(
                place(parts[0], name)
                  .querySelector("circle")!
                  .getAttribute("r"),
              ),
            );
            assert.equal(inner, outer);
            assert.isAbove(centre!, inner!, "the centre is largest");
            for (const key of parts)
              for (const name of ["main", "sub", "none"]) {
                const lit = key === `position-${name}`;
                const at = place(key, name);
                const point = css(at.querySelector("circle")!).fill;
                const orbit = at.querySelector("path");
                assert.equal(point, lit ? orange : text, `${key} ${name}`);
                assert.equal(Boolean(orbit), name !== "main");
                if (orbit) assert.equal(css(orbit).stroke, point);
                assert.equal(Number(css(at).opacity) === 1, lit, "muted");
              }
            const [edge, ground, weight] = button("position-none");
            assert.equal(edge, orange, "the present position");
            assert.isAbove(Number(weight), 500);
            for (const key of ["position-main", "position-sub"]) {
              const other = button(key);
              assert.notEqual(other[0], edge);
              assert.notEqual(other[1], ground);
              assert.isBelow(Number(other[2]), 500);
            }
            await openCard(win, "W1");
            assert.equal(button("position-main")[0], orange);
            for (const key of ["sub", "none"])
              assert.isBelow(
                Number(css(place(`position-${key}`, key)).opacity),
                1,
                "dimmed with its button",
              );
          }
        } finally {
          if (saved === undefined) Services.prefs.clearUserPref(theme);
          else Services.prefs.setIntPref(theme, saved);
        }
      });

      it("keeps the present position, the pointer and the focus apart in forced colours", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(() => win.document.hasFocus(), "foreground");
        await openCard(win, "W3");
        await take(win, "position-sub", "W1,W3");
        await until(() => Boolean(node(win, "W6")), "the works around W3");
        const context = win.browsingContext as unknown as {
          forcedColorsOverride: "none" | "active";
        };
        const inspector = (
          win as unknown as { InspectorUtils: typeof InspectorUtils }
        ).InspectorUtils;
        const probe = win.document.createElement("span");
        probe.style.setProperty("forced-color-adjust", "none");
        const system = (color: string) => {
          probe.style.color = color;
          return win.getComputedStyle(probe)!.color;
        };
        const drawn = (key: string) => {
          // The colours that a change ends with.
          action(win, key).style.transition = "none";
          const style = win.getComputedStyle(action(win, key))!;
          return {
            back: style.backgroundColor,
            text: style.color,
            edge: style.borderBottomColor,
            outline: `${style.outlineStyle} ${style.outlineColor}`,
          };
        };
        const under = (key: string, state: string) => {
          const part = action(win, key);
          inspector.addPseudoClassLock(part, state);
          const style = drawn(key);
          inspector.removePseudoClassLock(part, state);
          return style;
        };
        context.forcedColorsOverride = "active";
        try {
          await until(
            () => win.matchMedia("(forced-colors: active)")!.matches,
            "forced colours",
          );
          card(win).append(probe);
          const fill = system("Highlight");
          const ink = system("HighlightText");
          const dim = system("GrayText");
          assert.notEqual(fill, ink);
          const filled = drawn("position-sub");
          assert.deepEqual([filled.back, filled.text], [fill, ink]);
          assert.notEqual(drawn("position-main").back, fill, "not filled");
          const point = (key: string) =>
            win.getComputedStyle(
              symbol(win, key).svg.querySelector("[data-map-lit] circle")!,
            )!.fill;
          assert.equal(point("position-sub"), ink, "seen on the fill");
          assert.equal(point("position-main"), fill, "the system's highlight");
          // The pointer: on a button that can be pressed and on Open.
          for (const key of ["position-main", "openalex"])
            assert.notDeepEqual(under(key, ":hover"), drawn(key), key);
          const focus = () => {
            for (const key of parts) {
              const { outline } = under(key, ":focus-visible");
              if (look(win, key) === "filled")
                assert.equal(outline, `solid ${system("CanvasText")}`);
              assert.notEqual(outline, drawn(key).outline, key);
              assert.notInclude(outline, "none", key);
              assert.notEqual(outline, under(key, ":hover").outline, key);
            }
          };
          focus();
          // The dimmed buttons of the star.
          await openCard(win, "W1");
          card(win).append(probe);
          assert.equal(drawn("position-main").back, fill);
          for (const key of ["position-sub", "position-none"])
            assert.deepInclude(
              { ...drawn(key), point: point(key) },
              { text: dim, edge: dim, point: dim },
            );
          focus();
        } finally {
          probe.remove();
          context.forcedColorsOverride = "none";
        }
      });

      it("has every text of the card in English and Chinese", async function () {
        const names: Record<string, [string, string]> = {
          "map-card-library": ["Library", "文库"],
          "map-card-open": ["Open", "打开"],
          "map-card-position": ["Position", "位置"],
          "map-card-reading": ["Reading", "读取"],
          "map-card-more-locations": [
            "and { $count } more",
            "另有 { $count } 处",
          ],
          "map-position-main": ["Star", "恒星"],
          "map-position-sub": ["Planet", "行星"],
          "map-position-none": ["Moon", "卫星"],
          "map-position-is-main": [STAR, "这篇文献是此图的恒星。"],
          "map-position-is-sub": [PLANET, "这篇文献是行星。"],
          "map-position-is-none": [MOON, "这篇文献是卫星。"],
          "map-position-take-main": [DRAW, "以这篇文献为中心重新绘制此图。"],
          "map-position-take-sub-references": [CITES, "同时显示它引用的文献。"],
          "map-position-take-sub-citing": [CITED, "同时显示引用它的文献。"],
          "map-position-take-none": [ALONE, "不再单独展开它周围的文献。"],
          "map-position-needs-main": [
            NEEDS,
            "图不能没有恒星。请先把另一篇文献设为恒星。",
          ],
          "map-overview-limit": [
            "Overview: { $shown } of { $total } works, those with the most links, and { $edges } of { $totalEdges } lines. Select a work to prioritize its neighbors.",
            "概览：显示 { $total } 篇文献中关系最多的 { $shown } 篇、{ $totalEdges } 条连线中的 { $edges } 条。选择一篇文献可优先显示相邻文献。",
          ],
          "citation-action-show-in-library": [
            "Show in Library",
            "在文库中显示",
          ],
        };
        for (const [n, locale] of ["en-US", "zh-CN"].entries()) {
          const { messages } = await builtTexts(locale);
          for (const [id, texts] of Object.entries(names))
            assert.equal(messages.get(id), texts[n], `${id}, ${locale}`);
          if (locale === "zh-CN")
            assert.equal(
              messages.get("map-position-lost"),
              "{ $count } 个行星已找不到",
            );
          // No text of the Map names the former roles.
          for (const [id, text] of messages)
            if (id.startsWith("map-"))
              assert.notMatch(text, /\bcores?\b|\broot\b|核心|中心文献/i, id);
        }
      });
    });

    // Names relied on: the corner's dropdown `[data-map-layout]` with the
    // choices "rings" (default) and "free", the preference `mapLayout`, and for
    // each a name and a sentence (`map-layout-rings`, `map-layout-rings-note`).
    // A work's accessible label names its publication year in both layouts.
    describe("Citation & Reference Map", function () {
      const defaults = () => {
        for (const name of ["mapLayout", "mapYears"])
          Services.prefs.clearUserPref(
            `extensions.zotero.citationtracker.${name}`,
          );
        Services.prefs.clearUserPref("extensions.zotero.fontSize");
      };

      beforeEach(defaults);

      afterEach(defaults);

      type Side = "references" | "citing";
      /** The height of a year on the screen for each text size. */
      const heights: Record<string, number> = {};
      const heading = (win: Window, side: Side) =>
        win.document.querySelector<HTMLElement>(`[data-map-side="${side}"]`)!;
      const title = (win: Window, side: Side) =>
        heading(win, side).firstElementChild!.textContent;
      /** The heading of a side: its number and, while it is not complete, its
       * state. */
      const titled = (
        side: Side,
        count: number | string,
        state?: "loading" | "paused" | "failed" | "unavailable" | "incomplete",
      ) => {
        const text = getString(`map-side-${side}`, { args: { count } });
        return state ? `${text} · ${getString(`map-side-${state}`)}` : text;
      };
      const row = (win: Window) =>
        win.document.querySelector('[data-pane-status="map-level"]');
      /** What only a screen reader is told. */
      const spoken = (win: Window) =>
        win.document.querySelector<HTMLElement>(
          "#citation-center-map .map-spoken",
        )!;
      const refresh = (win: Window) =>
        win.document.getElementById(
          "citation-center-refresh-selected",
        ) as HTMLButtonElement;
      const place = (win: Window, id: string) => {
        const [x, y] = node(win, id)!
          .getAttribute("transform")!
          .match(/-?[\d.]+(?:e-?\d+)?/g)!
          .map(Number);
        return { x, y };
      };
      const position = (win: Window, id: string) =>
        node(win, id)!.getAttribute("transform")!.split(" scale(")[0];
      const lines = (win: Window) =>
        Object.fromEntries(
          [...svg(win).querySelectorAll("path.map-edge")].map((line) => [
            line.querySelector("title")!.textContent!.split("\n")[0],
            [
              ["up", "down"].filter((way) =>
                line.classList.contains(`map-edge-${way}`),
              )[0] ?? "",
              line.getAttribute("marker-end"),
            ].join(" "),
          ]),
        );

      /** W1 cites W2, W3 and W4 and is cited by W4, W5 and W6. */
      async function relations(
        references: string[] | null = ["W2", "W3", "W4"],
        citing = ["W4", "W5", "W6"],
        links: Record<string, string[]> = {},
      ) {
        const { remote } = await fixture(references ?? [], ["W2", "W5"], {});
        const page = 100;
        read = async (query) => {
          if (query.kind === "work")
            return {
              // A work of the library is asked for by its DOI, which ends in
              // its id.
              ...remote(
                query.target.value.replace(/^.*-(?=w\d+$)/, "").toUpperCase(),
              ),
              referenced_works: references,
            };
          if (query.kind === "batch")
            return {
              results: query.ids.map((id) =>
                remote(id, [
                  ...(citing.includes(id) ? ["W1"] : []),
                  ...(links[id] ?? []),
                ]),
              ),
            };
          const start = query.cursor === "*" ? 0 : Number(query.cursor);
          return {
            results: citing
              .slice(start, start + page)
              .map((id) => remote(id, ["W1", ...(links[id] ?? [])])),
            meta: {
              count: citing.length,
              next_cursor:
                start + page < citing.length ? String(start + page) : null,
            },
          };
        };
        return { remote };
      }
      const front = async (win: Window) => {
        win.focus();
        await until(() => win.document.hasFocus(), "foreground");
      };
      const openBoth = async (settledDown = true) => {
        openWorkView({ id: "W1", title: "Fixture W1" }, "both-map");
        await until(
          () =>
            centers().length === 1 &&
            Boolean(node(centers()[0], "W1")) &&
            (!settledDown ||
              (!refresh(centers()[0]).disabled &&
                !centers()[0].document.querySelector(
                  '[data-pane-status="library-index"]',
                ))),
          "the Citation & Reference Map",
        );
        return centers()[0];
      };

      it("is the fifth view, after the two Maps, and leaves the menus of a paper at four", async function () {
        await relations();
        const win = await openBoth();
        const view =
          win.document.querySelector<CenterDropdown>("[data-center-view]")!;
        assert.deepEqual(
          [...view.querySelectorAll("menuitem")].map((item) => [
            item.getAttribute("value"),
            item.getAttribute("label"),
          ]),
          [
            ["citations", getString("center-view-citations")],
            ["citations-map", getString("center-view-citations-map")],
            ["references", getString("center-view-references")],
            ["references-map", getString("center-view-references-map")],
            ["both-map", getString("center-view-both-map")],
          ],
        );
        assert.equal(view.value, "both-map");
        assert.notInclude(CENTER_VIEW_CHOICES, "both-map");
        assert.lengthOf(CENTER_VIEW_CHOICES, 4);
        for (const id of ["all", "unread"])
          assert.isTrue(
            (
              win.document.getElementById(
                `citation-center-filter-${id}`,
              ) as HTMLElement
            ).hidden,
            "the sidebar shows Recent alone",
          );
        assert.sameMembers(nodes(win), ["W1", "W2", "W3", "W4", "W5", "W6"]);
        // Three Maps of one paper, each with its own reading; a return reads
        // nothing.
        pick(win, "[data-center-view]", "citations-map");
        await until(
          () => nodes(win).sort().join() === "W1,W4,W5,W6",
          "the Citation Map",
        );
        assert.isTrue(heading(win, "references").closest("[hidden]") !== null);
        pick(win, "[data-center-view]", "references-map");
        await until(
          () => nodes(win).sort().join() === "W1,W2,W3,W4",
          "the Reference Map",
        );
        const before = requests.length;
        pick(win, "[data-center-view]", "both-map");
        await until(() => nodes(win).length === 6, "both again");
        assert.equal(requests.length, before);
      });

      it("puts the references left and the citing works right, in both layouts, and a shared work left with both lines", async function () {
        await relations();
        const win = await openBoth();
        for (const layout of ["rings", "free"]) {
          if (layout === "free") pick(win, "[data-map-layout]", "free");
          await until(
            () =>
              layout === "rings" || !svg(win).querySelector("[data-map-ring]"),
            layout,
          );
          const star = place(win, "W1").x;
          for (const id of ["W2", "W3", "W4"])
            assert.isBelow(place(win, id).x, star, `${id} in ${layout}`);
          for (const id of ["W5", "W6"])
            assert.isAbove(place(win, id).x, star, `${id} in ${layout}`);
          assert.deepEqual(lines(win), {
            "W2 → W1": "up url(#map-arrow-up)",
            "W3 → W1": "up url(#map-arrow-up)",
            "W4 → W1": "up url(#map-arrow-up)",
            "W1 → W4": "down url(#map-arrow-down)",
            "W1 → W5": "down url(#map-arrow-down)",
            "W1 → W6": "down url(#map-arrow-down)",
          });
        }
        assert.deepEqual(
          nodes(win),
          ["W1", "W2", "W3", "W4", "W5", "W6"],
          "the order of Tab",
        );
        for (const [id, relation] of [
          ["W3", "references"],
          ["W4", "both"],
          ["W6", "citing"],
        ] as const) {
          const text = getString(`map-relation-${relation}`);
          assert.include(node(win, id)!.getAttribute("aria-label")!, text);
          assert.include(
            node(win, id)!.querySelector("title")!.textContent!,
            text,
          );
          await openCard(win, id);
          assert.include(
            card(win).querySelector(".cc-detail-heading")!.textContent!,
            text,
          );
        }
        assert.notInclude(
          node(win, "W1")!.getAttribute("aria-label")!,
          getString("map-relation-both"),
        );
      });

      it("orders the shared works after the other references for Tab", async function () {
        await relations(["W4", "W2", "W3"]);
        const win = await openBoth();
        assert.deepEqual(nodes(win), ["W1", "W2", "W3", "W4", "W5", "W6"]);
        await front(win);
        const press = keyboard(win);
        const focused = () =>
          win.document.activeElement?.getAttribute("data-map-node");
        (node(win, "W1") as unknown as HTMLElement).focus();
        const walk = (back: boolean) => {
          const seen = [focused()];
          for (let i = 0; i < 5; i++) {
            press("Tab", win.KeyEvent.DOM_VK_TAB, back);
            seen.push(focused());
          }
          return seen;
        };
        const order = ["W1", "W2", "W3", "W4", "W5", "W6"];
        assert.deepEqual(walk(false), order);
        assert.deepEqual(walk(true), order.reverse());
      });

      // The large one exceeds the 200 places, and W999 would be the last to
      // get one of the references'.
      for (const large of [false, true])
        for (const selected of [undefined, "W999", "W998"])
          it(`keeps the focus on a citing work that becomes shared${large ? " in an overview" : ""}, with ${selected ? (selected === "W999" ? "it" : "another one") : "none"} selected`, async function () {
            const references = Array.from(
              { length: large ? 120 : 3 },
              (_, i) => `W${i + 100}`,
            );
            const citing = [
              ...Array.from(
                { length: large ? 97 : 3 },
                (_, i) => `W${i + 1000}`,
              ),
              "W998",
              "W999",
            ];
            await relations(references, citing);
            const win = await openBoth();
            await until(() => !row(win), "both complete");
            assert.include(nodes(win), "W999");
            await front(win);
            if (selected) {
              await openCard(win, selected);
              card(win)
                .querySelector<HTMLButtonElement>(
                  '[data-map-focus-action="close"]',
                )!
                .click();
              await until(() => Boolean(card(win).hidden), "the card closes");
            }
            (node(win, "W999") as unknown as HTMLElement).focus();
            const focused = () =>
              win.document.activeElement?.getAttribute("data-map-node") ?? "";
            assert.equal(focused(), "W999");
            const shared = selected === "W998" ? ["W998", "W999"] : ["W999"];
            await relations([...references, ...shared], citing);
            refresh(win).click();
            await until(
              () =>
                title(win, "references") ===
                  titled("references", references.length + shared.length) &&
                !refresh(win).disabled &&
                !row(win),
              "it is in both lists",
            );
            assert.equal(focused(), "W999", "the focus");
            const drawn = nodes(win);
            assert.includeMembers(drawn, shared);
            assert.lengthOf(drawn, large ? 200 : 9);
            assert.isBelow(place(win, "W999").x, place(win, "W1").x);
            if (selected)
              assert.isTrue(
                node(win, selected)!.classList.contains("map-selected"),
              );
            const press = keyboard(win);
            const tab = (back: boolean) => {
              press("Tab", win.KeyEvent.DOM_VK_TAB, back);
              return focused();
            };
            const seen = [focused()];
            while (shared.includes(seen.at(-1)!) && seen.length < 5)
              seen.push(tab(false));
            assert.match(seen.at(-1)!, /^W1\d{3}$/, "then who only cites");
            while (!/^W1\d\d$/.test(seen.at(-1)!) && seen.length < 9)
              seen.push(tab(true));
            assert.includeMembers(seen, shared, "the shared works between");
            assert.match(seen.at(-1)!, /^W1\d\d$/, "before, who is only cited");
          });

      it("counts each side after Filter and Year in the colour of its relation, a shared work in both", async function () {
        await relations();
        const win = await openBoth();
        assert.equal(title(win, "references"), titled("references", 3));
        assert.equal(title(win, "citing"), titled("citing", 3));
        for (const [side, colour] of [
          ["references", "--map-edge-up"],
          ["citing", "--map-edge-down"],
        ] as const) {
          const probe = win.document.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "i",
          ) as HTMLElement;
          probe.style.color = `var(${colour})`;
          heading(win, side).append(probe);
          assert.equal(
            win.getComputedStyle(heading(win, side).firstElementChild!)!.color,
            win.getComputedStyle(probe)!.color,
          );
          probe.remove();
          assert.include(
            heading(win, side).textContent!,
            getString(`map-side-${side}-note`),
          );
        }
        assert.equal(
          entry(win, "all").getAttribute("label"),
          getString("result-filter-count", {
            args: { label: getString("map-filter-all-works"), count: 5 },
          }),
          "a shared work once",
        );
        await show(win, "local", ["W1", "W2", "W5"]);
        assert.equal(title(win, "references"), titled("references", 1));
        assert.equal(title(win, "citing"), titled("citing", 1));
        const kept = position(win, "W2");
        await show(win, "all", ["W1", "W2", "W3", "W4", "W5", "W6"]);
        pick(win, "[data-map-year]", "3");
        await until(() => !node(win, "W5"), "Year hides W5");
        assert.isOk(node(win, "W1"), "the star stays");
        assert.equal(title(win, "references"), titled("references", 3));
        assert.equal(title(win, "citing"), titled("citing", 2));
        assert.equal(position(win, "W2"), kept, "no filter moves a work");
      });

      it("offers the unread citing works, a shared one too, and not a reference that is unread elsewhere", async function () {
        const prototype = MapPane.prototype as unknown as {
          nodeStates(scope: unknown): { unread: Set<string> };
        };
        const original = prototype.nodeStates;
        prototype.nodeStates = function (scope) {
          return {
            ...original.call(this, scope),
            ready: true,
            unread: new Set(["W2", "W4", "W6"]),
          };
        };
        try {
          await relations();
          const win = await openBoth();
          assert.isFalse(entry(win, "unread").hidden);
          assert.equal(
            entry(win, "unread").getAttribute("label"),
            named("unread", 2),
          );
          await show(win, "unread", ["W1", "W4", "W6"]);
          assert.isBelow(place(win, "W4").x, place(win, "W1").x);
        } finally {
          prototype.nodeStates = original;
        }
      });

      it("has one level and no planets, and leaves those of the other Maps", async function () {
        await relations();
        const win = await openMap("references-map").catch(async () => {
          // The count of the fixture is that of the references.
          await until(() => nodes(centers()[0]).length === 4, "references");
          return centers()[0];
        });
        const level =
          win.document.querySelector<CenterDropdown>("[data-map-level]")!;
        pick(win, "[data-map-level]", "2");
        await openCard(win, "W3");
        card(win)
          .querySelector<HTMLButtonElement>(
            '[data-map-detail-action="position-sub"]',
          )!
          .click();
        const planet = () =>
          svg(win).querySelector('[data-map-core-role="sub"]');
        await until(() => Boolean(planet()), "a planet of the Reference Map");
        pick(win, "[data-center-view]", "both-map");
        await until(() => nodes(win).length === 6, "both");
        assert.isNull(planet());
        assert.isTrue(level.disabled);
        assert.equal(level.value, "1");
        assert.equal(
          level.getAttribute("tooltiptext"),
          getString("map-one-level"),
        );
        for (const id of ["W1", "W2", "W4", "W6"]) {
          await openCard(win, id);
          const button = card(win).querySelector<HTMLButtonElement>(
            '[data-map-focus-action="position-sub"]',
          )!;
          assert.equal(button.getAttribute("aria-disabled"), "true", id);
          assert.equal(button.title, getString("map-one-level"), id);
          const before = requests.length;
          button.click();
          assert.equal(requests.length, before);
          assert.equal(
            card(win)
              .querySelector('[data-map-focus-action="position-none"]')!
              .getAttribute("aria-pressed"),
            String(id !== "W1"),
          );
        }
        pick(win, "[data-center-view]", "references-map");
        await until(() => Boolean(planet()), "its planet");
        assert.isFalse(level.disabled);
        assert.equal(level.value, "2");
        pick(win, "[data-center-view]", "both-map");
        await until(() => nodes(win).length === 6, "both once more");
        await openCard(win, "W6");
        card(win)
          .querySelector<HTMLButtonElement>(
            '[data-map-detail-action="position-main"]',
          )!
          .click();
        await until(
          () =>
            svg(win)
              ?.querySelector('[data-map-core-role="main"]')
              ?.getAttribute("data-map-node") === "W6",
          "W6 is the star",
        );
        assert.equal(
          win.document.querySelector<CenterDropdown>("[data-center-view]")!
            .value,
          "both-map",
        );
      });

      for (const failing of ["references", "citing"] as const)
        it(`names a failed read of the ${failing} in its heading and in the one row of the footer, and says so when both are complete`, async function () {
          await relations();
          const answer = read;
          read = async (query) => {
            if (query.kind === (failing === "citing" ? "citing" : "batch"))
              throw new Error("offline");
            return answer(query);
          };
          const other = failing === "citing" ? "references" : "citing";
          const win = await openBoth();
          await until(() => Boolean(row(win)?.querySelector("button")), "row");
          assert.equal(
            title(win, failing),
            titled(failing, failing === "citing" ? "—" : 3, "failed"),
          );
          assert.equal(title(win, other), titled(other, 3));
          const name = { references: "map-references", citing: "map-citing" };
          const text = (side: Side) => getString(name[side] as "map-citing");
          assert.include(
            row(win)!.textContent!,
            getString("map-side-state", {
              args: {
                side: text(failing),
                state: getString("map-side-failed"),
              },
            }),
          );
          assert.notInclude(row(win)!.textContent!, text(other));
          assert.notInclude(footer(win), getString("map-sides-complete"));
          const buttons = [
            ...win.document.querySelectorAll<HTMLButtonElement>(
              "#citation-center-map-footer [data-pane-status] button",
            ),
          ];
          assert.deepEqual(
            buttons.map((button) => button.textContent),
            [getString("reference-center-continue")],
          );
          assert.equal(row(win)!.getAttribute("role"), "status");
          assert.equal(refresh(win).dataset.attention, "true");
          await openCard(win, "W1");
          const goOn = '[data-map-focus-action="continue-core"]';
          assert.isOk(card(win).querySelector(goOn), "on the star's card too");
          card(win)
            .querySelector<HTMLButtonElement>(
              '[data-map-focus-action="close"]',
            )!
            .click();
          await until(() => Boolean(card(win).hidden), "the card closes");
          read = answer;
          const held = node(win, "W1") as unknown as HTMLElement;
          held.focus();
          const active = win.document.activeElement;
          const complete = getString("map-sides-complete");
          const said: string[] = [];
          const listener = new win.MutationObserver(
            (changes: MutationRecord[]) => {
              const own = spoken(win);
              for (const { target } of changes)
                if (own && (target === own || target!.parentNode === own))
                  said.push(own.textContent!);
            },
          );
          listener.observe(
            win.document.getElementById("citation-center-map")!,
            {
              childList: true,
              characterData: true,
              subtree: true,
            },
          );
          buttons[0].click();
          await until(() => !row(win), "both complete");
          assert.notInclude(footer(win), complete);
          await until(() => said.length > 0, "said to a screen reader");
          assert.isTrue(
            win.document.querySelector<HTMLElement>(
              "#citation-center-map-footer .cc-pane-footer",
            )!.hidden,
            "nothing is to be seen",
          );
          assert.equal(spoken(win).getAttribute("role"), "status");
          assert.isNull(spoken(win).closest("[hidden]"));
          const shown = win.getComputedStyle(spoken(win))!;
          assert.notEqual(shown.display, "none");
          assert.equal(shown.visibility, "visible");
          assert.isAtMost(spoken(win).getBoundingClientRect().width, 1);
          pick(win, "[data-map-layout]", "free");
          await until(
            () => !svg(win).querySelector("[data-map-ring]"),
            "drawn anew",
          );
          listener.disconnect();
          assert.deepEqual(said, [complete], "once");
          assert.equal(title(win, failing), titled(failing, 3));
          assert.equal(
            win.document.activeElement?.getAttribute("data-map-node"),
            active?.getAttribute("data-map-node"),
            "the focus stays",
          );
        });

      it("calls the number of a first read loaded and that of a replaced list previously loaded", async function () {
        const citing = Array.from({ length: 150 }, (_, i) => `W${i + 100}`);
        await relations(["W2", "W3"], citing);
        const answer = read;
        let release!: () => void;
        let waiting = false;
        const gate = () => {
          waiting = false;
          const held = new Promise<void>((resolve) => (release = resolve));
          read = async (query) => {
            if (query.kind === "citing" && query.cursor !== "*") {
              waiting = true;
              await held;
            }
            return answer(query);
          };
        };
        gate();
        const win = await openBoth(false);
        try {
          const loaded = (key: "loaded" | "previous", count: number) =>
            getString(`map-side-${key}`, { args: { count } });
          await until(
            () =>
              title(win, "citing") ===
              titled("citing", loaded("loaded", 100), "loading"),
            "the first page",
          );
          assert.equal(title(win, "references"), titled("references", 2));
          release();
          await until(
            () => title(win, "citing") === titled("citing", 150),
            "all pages",
          );
          await until(() => !refresh(win).disabled, "Refresh");
          const camera = () => svg(win).getAttribute("viewBox");
          const own = camera();
          win.document.querySelector<HTMLElement>("[data-map-fit]")!.click();
          assert.equal(own, camera(), "fitted again when both had come");
          gate();
          refresh(win).click();
          await until(
            () =>
              waiting &&
              title(win, "citing") ===
                titled("citing", loaded("previous", 150), "loading"),
            "the replacement under way",
          );
          win.document
            .querySelector<HTMLButtonElement>(
              "#citation-center-map-footer .cc-pane-progress button",
            )!
            .click();
          await until(
            () =>
              title(win, "citing") ===
              titled("citing", loaded("previous", 150), "paused"),
            "paused",
          );
        } finally {
          release();
        }
      });

      it("calls the first page of a paused read previously loaded once Refresh replaces it, and loaded when nothing was there", async function () {
        const citing = Array.from({ length: 150 }, (_, i) => `W${i + 100}`);
        await relations(["W2", "W3"], citing);
        const answer = read;
        const loaded = (key: "loaded" | "previous") =>
          getString(`map-side-${key}`, { args: { count: 100 } });
        const is = (
          win: Window,
          key: "loaded" | "previous",
          state: "loading" | "paused" | "failed",
        ) => title(win, "citing") === titled("citing", loaded(key), state);
        /** Citing pages from this cursor on wait for `end`. */
        const hold = (from: string) => {
          let end!: () => void;
          const held = new Promise<void>((resolve) => (end = resolve));
          read = async (query) => {
            if (query.kind === "citing" && query.cursor === from) await held;
            return answer(query);
          };
          return end;
        };
        const offline = async (query: RelationshipQuery) => {
          if (query.kind === "citing") throw new Error("offline");
          return answer(query);
        };
        let end = hold("100");
        const win = await openBoth(false);
        try {
          await until(() => is(win, "loaded", "loading"), "the first page");
          win.document
            .querySelector<HTMLButtonElement>(
              "#citation-center-map-footer .cc-pane-progress button",
            )!
            .click();
          await until(() => is(win, "loaded", "paused"), "paused");
          end();
          end = hold("*");
          refresh(win).click();
          await until(
            () => is(win, "previous", "loading"),
            "the replacement under way",
          );
          read = offline;
          end();
          await until(() => refresh(win).disabled === false, "read");
          // The held page came; the next one fails.
          await until(() => is(win, "previous", "failed"), "it failed");
        } finally {
          end();
        }
        disposeCitationCenter();
        await until(() => live.size === 0, "closed");
        read = offline;
        openWorkView({ id: "W3", title: "Fixture W3" }, "both-map");
        await until(
          () =>
            centers().length === 1 &&
            title(centers()[0], "citing") === titled("citing", "—", "failed"),
          "nothing of the list",
        );
        const next = centers()[0];
        end = hold("100");
        try {
          refresh(next).click();
          await until(() => is(next, "loaded", "loading"), "its first page");
        } finally {
          end();
        }
      });

      for (const changed of ["star", "view", "layout"] as const)
        it(`uses no answer that comes after a change of the ${changed}${changed === "layout" ? " for the former layout" : ""}`, async function () {
          const citing = Array.from({ length: 150 }, (_, i) => `W${i + 100}`);
          const { remote } = await relations(["W2", "W3"], citing);
          const answer = read;
          let end!: () => void;
          const held = new Promise<void>((resolve) => (end = resolve));
          let waiting = false;
          read = async (query) => {
            if (query.kind === "citing" && query.cursor !== "*" && !waiting) {
              waiting = true;
              await held;
              return {
                results: [remote("W8000", ["W1"])],
                meta: { count: 101, next_cursor: null },
              };
            }
            return answer(query);
          };
          const win = await openBoth(false);
          try {
            await until(() => waiting, "the second page");
            if (changed === "star") {
              await openCard(win, "W2");
              card(win)
                .querySelector<HTMLButtonElement>(
                  '[data-map-detail-action="position-main"]',
                )!
                .click();
            } else if (changed === "view")
              pick(win, "[data-center-view]", "references-map");
            else pick(win, "[data-map-layout]", "free");
            await until(
              () =>
                changed === "view"
                  ? nodes(win).length === 3
                  : changed === "layout"
                    ? !svg(win).querySelector("[data-map-ring]")
                    : !node(win, "W1"),
              "the change",
            );
            end();
            await Zotero.Promise.delay(100);
            if (changed === "layout") {
              // The read goes on: its answer lands in the layout shown.
              await until(() => Boolean(node(win, "W8000")), "the answer");
              assert.isAbove(place(win, "W8000").x, place(win, "W1").x);
              assert.isNull(svg(win).querySelector("[data-map-ring]"));
              return;
            }
            if (changed === "star")
              await until(
                () =>
                  Boolean(node(win, "W2")) &&
                  title(win, "citing") === titled("citing", 150),
                "the Map of W2",
              );
            assert.isNotOk(node(win, "W8000"), "in what is shown now");
            if (changed === "star") openWorkView({ id: "W1" }, "both-map");
            else pick(win, "[data-center-view]", "both-map");
            await until(
              () =>
                Boolean(node(win, "W1")) &&
                !row(win) &&
                title(win, "citing") === titled("citing", 150),
              "the first Map, read to its end",
            );
            assert.isNotOk(node(win, "W8000"), "nor in the first Map");
          } finally {
            end();
          }
        });

      it("goes on with both lists by Continue on the star's card", async function () {
        await relations();
        const answer = read;
        read = async (query) => {
          if (query.kind !== "work") throw new Error("offline");
          return answer(query);
        };
        const win = await openBoth();
        await until(() => Boolean(row(win)?.querySelector("button")), "row");
        assert.equal(
          title(win, "references"),
          titled("references", 3, "failed"),
        );
        assert.equal(title(win, "citing"), titled("citing", "—", "failed"));
        read = answer;
        await openCard(win, "W1");
        card(win)
          .querySelector<HTMLButtonElement>(
            '[data-map-focus-action="continue-core"]',
          )!
          .click();
        await until(() => !row(win), "both complete");
        assert.equal(title(win, "references"), titled("references", 3));
        assert.equal(title(win, "citing"), titled("citing", 3));
        assert.isNull(
          card(win).querySelector('[data-map-focus-action="continue-core"]'),
        );
      });

      it("asks again from the star's card of a Reference Map for a list that OpenAlex did not have", async function () {
        await relations(null);
        openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
        await until(
          () => centers().length === 1 && Boolean(node(centers()[0], "W1")),
          "the star alone",
        );
        const win = centers()[0];
        await until(() => !refresh(win).disabled, "read");
        assert.deepEqual(nodes(win), ["W1"]);
        await relations(["W2", "W3"]);
        await openCard(win, "W1");
        card(win)
          .querySelector<HTMLButtonElement>(
            '[data-map-focus-action="continue-core"]',
          )!
          .click();
        await until(() => nodes(win).length === 3, "the list");
      });

      it("tells the relations apart in forced colours by the halves, the headings and the arrows", async function () {
        await relations();
        const win = await openBoth();
        const context = win.browsingContext as unknown as {
          forcedColorsOverride: "none" | "active";
        };
        context.forcedColorsOverride = "active";
        try {
          await until(
            () => svg(win).getAttribute("data-map-lines") === "arrows",
            "arrows",
          );
          assert.isTrue(win.matchMedia("(forced-colors: active)")!.matches);
          const star = place(win, "W1").x;
          for (const [side, own, mark] of [
            ["references", ["W2", "W3", "W4"], "←"],
            ["citing", ["W5", "W6"], "→"],
          ] as const) {
            for (const id of own)
              assert.equal(
                place(win, id).x < star,
                side === "references",
                `${id} on its half`,
              );
            assert.include(title(win, side)!, mark);
            const style = win.getComputedStyle(
              heading(win, side).firstElementChild!,
            )!;
            assert.notEqual(
              style.color,
              win.getComputedStyle(
                win.document.querySelector(
                  "#citation-center-map .map-surface",
                )!,
              )!.backgroundColor,
              "the heading can be read",
            );
          }
          for (const path of svg(win).querySelectorAll("path.map-star-edge")) {
            const style = win.getComputedStyle(path)!;
            assert.match(style.markerEnd, /map-arrow-(up|down)/);
            assert.notEqual(style.stroke, "none");
          }
          assert.lengthOf(svg(win).querySelectorAll("path.map-star-edge"), 6);
        } finally {
          context.forcedColorsOverride = "none";
        }
      });

      it("shows a list that OpenAlex does not have as unavailable, not as empty", async function () {
        await relations(null, ["W5"]);
        const win = await openBoth();
        assert.equal(
          title(win, "references"),
          titled("references", "—", "unavailable"),
        );
        assert.equal(title(win, "citing"), titled("citing", 1));
        assert.include(footer(win), getString("map-state-unavailable"));
        assert.isNull(row(win)!.querySelector("button"), "Refresh alone asks");
        await relations([], ["W5"]);
        refresh(win).click();
        await until(
          () => title(win, "references") === titled("references", 0),
          "an empty list",
        );
        await until(() => !row(win), "complete");
      });

      it("shares the 200 places and counts both sides in its notice", async function () {
        const references = Array.from({ length: 40 }, (_, i) => `W${i + 100}`);
        const citing = Array.from({ length: 300 }, (_, i) => `W${i + 1000}`);
        await relations(references, citing);
        const win = await openBoth();
        await until(
          () => title(win, "citing") === titled("citing", 300),
          "all",
        );
        await until(() => nodes(win).length === 200, "the overview");
        assert.include(
          footer(win),
          "Overview: 200 of 341 works. References 40 of 40, cited by 159 of 300.",
        );
        assert.equal(title(win, "references"), titled("references", 40));
      });

      for (const text of ["1.00", "1.50"])
        it(`lets no work stand on a year at the size that fits, from 520 pixels on, and moves none when the years are hidden, text ${text}`, async function () {
          Services.prefs.setStringPref("extensions.zotero.fontSize", text);
          // Works in every year of the fixture on both sides.
          const references = Array.from(
            { length: 40 },
            (_, i) => `W${i + 100}`,
          );
          const citing = Array.from({ length: 150 }, (_, i) => `W${i + 1000}`);
          await relations(references, citing);
          const win = await openBoth();
          await until(
            () => title(win, "citing") === titled("citing", 150),
            "all",
          );
          await until(() => !row(win), "complete");
          const surface = win.document.querySelector<HTMLElement>(
            "#citation-center-map .map-surface",
          )!;
          surface.style.flex = "none";
          surface.style.boxSizing = "border-box";
          surface.style.width = surface.style.height = "520px";
          await until(
            () =>
              surface.getBoundingClientRect().width === 520 &&
              surface.getBoundingClientRect().height === 520,
            "the smallest area for which it holds",
          );
          await Zotero.Promise.delay(50);
          const fit =
            win.document.querySelector<HTMLElement>("[data-map-fit]")!;
          fit.click();
          const labels = [...svg(win).querySelectorAll(".map-ring-label")];
          heights[text] = labels[0].getBoundingClientRect().height;
          const middle = place(win, "W1").x;
          const sides = labels.map((label) =>
            Math.sign(Number(label.getAttribute("x")) - middle),
          );
          assert.lengthOf(
            sides.filter((side) => side < 0),
            12,
          );
          assert.lengthOf(
            sides.filter((side) => side > 0),
            12,
          );
          assert.lengthOf(
            svg(win).querySelectorAll('[data-map-half="left"]'),
            12,
            "half circles",
          );
          const bodies = [...svg(win).querySelectorAll(".map-node-body")].map(
            (body) => {
              const { left, top, width } = body.getBoundingClientRect();
              return { x: left + width / 2, y: top + width / 2, r: width / 2 };
            },
          );
          assert.isAbove(bodies[0].r, 5, "it is laid out");
          for (const label of labels) {
            const box = label.getBoundingClientRect();
            for (const { x, y, r } of bodies)
              assert.isAtLeast(
                Math.hypot(
                  Math.max(box.left - x, 0, x - box.right),
                  Math.max(box.top - y, 0, y - box.bottom),
                ),
                r - 0.5,
                `${label.textContent} is free`,
              );
          }
          const all = nodes(win).map((id) => position(win, id!));
          const years = win.document.querySelector(
            '[data-map-years-choice] menuitem[value="hide"]',
          )!;
          change(win, years, "command");
          await until(
            () => win.getComputedStyle(labels[0])!.visibility === "hidden",
            "years hidden",
          );
          assert.deepEqual(
            nodes(win).map((id) => position(win, id!)),
            all,
          );
          if (text !== "1.00")
            assert.isAbove(
              heights[text] / heights["1.00"],
              1.05,
              "the years follow the text size, as far as twelve rings let them",
            );
        });

      it("keeps the headings clear of each other and of the menus, also in a narrow pane and in fullscreen", async function () {
        await relations();
        const win = await openBoth();
        const surface = win.document.querySelector<HTMLElement>(
          "#citation-center-map .map-surface",
        )!;
        const box = (selector: string) =>
          surface.querySelector(selector)!.getBoundingClientRect();
        const clear = (label: string) => {
          const left = box('[data-map-side="references"]'),
            right = box('[data-map-side="citing"]'),
            corner = box(".map-corner"),
            frame = surface.getBoundingClientRect();
          assert.isAbove(left.width, 0, label);
          assert.isAtMost(left.right, right.left, label);
          assert.isAtLeast(left.left, frame.left, label);
          assert.isAtMost(right.right, frame.right, label);
          assert.isAtLeast(right.top, corner.bottom, label);
          assert.isTrue(
            left.top >= corner.bottom || left.right <= corner.left,
            label,
          );
        };
        const size = () =>
          parseFloat(
            win.getComputedStyle(
              surface.querySelector('[data-map-side="citing"] > *')!,
            )!.fontSize,
          );
        clear("wide");
        const wide = size();
        surface.style.maxWidth = "300px";
        clear("narrow");
        assert.isBelow(size(), wide, "they shrink");
        surface.style.maxWidth = "";
        win.document
          .querySelector<HTMLElement>("[data-map-fullscreen]")!
          .click();
        clear("fullscreen");
        assert.equal(
          win.getComputedStyle(heading(win, "citing"))!.pointerEvents,
          "none",
        );
      });
    });

    describe("Map layout", function () {
      const preference = "extensions.zotero.citationtracker.mapLayout";
      let savedLayout: string | undefined;

      beforeEach(function () {
        savedLayout = Services.prefs.prefHasUserValue(preference)
          ? Services.prefs.getStringPref(preference)
          : undefined;
        Services.prefs.clearUserPref(preference);
      });

      afterEach(function () {
        if (savedLayout === undefined) Services.prefs.clearUserPref(preference);
        else Services.prefs.setStringPref(preference, savedLayout);
      });
      const layout = (win: Window) =>
        win.document.querySelector<CenterDropdown>("[data-map-layout]")!;
      const guides = (win: Window) =>
        svg(win)?.querySelectorAll("[data-map-ring], .map-ring-label").length ??
        0;
      const position = (win: Window, id: string) =>
        node(win, id)!.getAttribute("transform")!.split(" scale(")[0];
      const shows = (win: Window, value: "rings" | "free") => {
        const control = layout(win);
        assert.equal(control.value, value);
        assert.equal(
          control.getAttribute("label"),
          getString(`map-layout-${value}`),
        );
        assert.equal(
          control.getAttribute("tooltiptext"),
          getString(`map-layout-${value}-note`),
        );
        const image = control
          .querySelector(`menuitem[value="${value}"]`)!
          .getAttribute("image");
        assert.isOk(image, "a symbol of its own");
        assert.equal(control.getAttribute("image"), image);
        if (value === "free") assert.equal(guides(win), 0);
        else assert.isAbove(guides(win), 0);
      };
      const switchLayout = async (win: Window, value: "rings" | "free") => {
        pick(win, "[data-map-layout]", value);
        await until(
          () =>
            layout(win).value === value &&
            guides(win) > 0 === (value === "rings"),
          `${value} layout drawn`,
        );
        shows(win, value);
        assert.equal(Services.prefs.getStringPref(preference), value);
      };

      it("switches both Maps between Orbits and Clusters, first in the corner, and remembers the choice", async function () {
        Services.prefs.setStringPref(preference, "unrecognized-layout");
        await fixture();
        let win = await openMap();
        const corner = win.document.querySelector(".map-corner")!;
        assert.deepEqual(
          [...corner.children].map((control) =>
            [
              "data-map-layout",
              "data-map-lines-choice",
              "data-map-years-choice",
              "data-map-fit",
              "data-map-fullscreen",
            ].find((name) => control.hasAttribute(name)),
          ),
          [
            "data-map-layout",
            "data-map-lines-choice",
            "data-map-years-choice",
            "data-map-fit",
            "data-map-fullscreen",
          ],
        );
        assert.isAbove(layout(win).getBoundingClientRect().width, 0);
        const entries = [...layout(win).querySelectorAll("menuitem")];
        assert.deepEqual(
          entries.map((item) => [
            item.getAttribute("label"),
            item.getAttribute("tooltiptext"),
          ]),
          [
            [getString("map-layout-rings"), getString("map-layout-rings-note")],
            [getString("map-layout-free"), getString("map-layout-free-note")],
          ],
        );
        const images = entries.map((item) => item.getAttribute("image"));
        assert.notEqual(images[0], images[1]);
        for (const image of images)
          assert.include(await (await fetch(image!)).text(), "<svg");
        shows(win, "rings");
        const year = new Date().getFullYear();
        const dated = () => {
          assert.include(
            node(win, "W2")!.getAttribute("aria-label"),
            String(year),
          );
          assert.include(
            node(win, "W5")!.getAttribute("aria-label"),
            String(year - 8),
          );
        };
        dated();
        const lines = svg(win).querySelectorAll("path.map-edge").length;
        assert.isAbove(lines, 0);
        await switchLayout(win, "free");
        assert.sameMembers(nodes(win), ["W1", "W2", "W3", "W4", "W5"]);
        assert.lengthOf(svg(win).querySelectorAll("path.map-edge"), lines);
        dated();
        const referencesSvg = svg(win);
        pick(win, "[data-center-view]", "citations-map");
        await until(
          () =>
            Boolean(svg(win)) &&
            svg(win) !== referencesSvg &&
            nodes(win).length === 5 &&
            entry(win, "all").getAttribute("label") ===
              named("all", 4, "citations"),
          "Citations Map",
        );
        shows(win, "free");
        pick(win, "[data-center-view]", "references");
        await until(
          () => layout(win).getBoundingClientRect().width === 0,
          "the layout menu hidden outside the Maps",
        );
        win.close();
        await until(() => live.size === 0, "first Center unloaded");
        win = await openMap("citations-map");
        await until(() => guides(win) === 0, "reopened Map drawn in Free");
        shows(win, "free");
        await switchLayout(win, "rings");
        pick(win, "[data-center-view]", "references-map");
        await until(
          () =>
            entry(win, "all").getAttribute("label") ===
              named("all", 4, "references") && guides(win) > 0,
          "References Map in the rings",
        );
        shows(win, "rings");
      });

      it("works by the keyboard and keeps the focus on the menu", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(
          () => win.document.hasFocus() && !win.document.hidden,
          "active Map window",
        );
        const control = layout(win);
        const popup = control.querySelector<XULMenuPopupElement>("menupopup")!;
        const active = () =>
          popup
            .querySelector('menuitem[_moz-menuactive="true"]')
            ?.getAttribute("value");
        const press = keyboard(win);
        control.focus();
        assert.strictEqual(win.document.activeElement, control);
        press(" ", win.KeyEvent.DOM_VK_SPACE);
        await until(() => popup.state === "open", "the menu opens");
        await until(() => active() === "rings", "at the present layout");
        press("ArrowDown", win.KeyEvent.DOM_VK_DOWN);
        await until(() => active() === "free", "Clusters is reached");
        shows(win, "rings");
        press("Enter", win.KeyEvent.DOM_VK_RETURN);
        await until(
          () => popup.state === "closed" && guides(win) === 0,
          "Clusters is drawn and the menu closed",
        );
        shows(win, "free");
        assert.equal(Services.prefs.getStringPref(preference), "free");
        assert.strictEqual(
          win.document.activeElement,
          control,
          "the focus is on the menu",
        );
      });

      const labelOf = (control: CenterDropdown) =>
        (
          control as unknown as { openOrClosedShadowRoot: ShadowRoot }
        ).openOrClosedShadowRoot.querySelector('[part="label"]')!;
      /** How wide the text is in the font of the label, laid out by itself. */
      const textWidth = (win: Window, text: string, label: Element) => {
        const ruler = win.document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "span",
        ) as HTMLElement;
        const { fontWeight, fontSize, fontFamily } =
          win.getComputedStyle(label)!;
        Object.assign(ruler.style, {
          position: "absolute",
          whiteSpace: "pre",
          fontWeight,
          fontSize,
          fontFamily,
        });
        ruler.textContent = text;
        win.document.getElementById("citation-center-host")!.append(ruler);
        const { width } = ruler.getBoundingClientRect();
        ruler.remove();
        return width;
      };
      /** Every menu of the button row has room for its label in this Map while
       * the longest entries of all are chosen, or the longest beside All Years.
       * The menus give way before the row overflows: only their labels show the
       * lack. */
      const wholeLabels = (
        win: Window,
        direction: "citations" | "references",
        count: number,
        allYears: boolean,
      ) => {
        const works = (["all", "unread", "local", "absent"] as const).map(
          (value) => [value, entry(win, value).getAttribute("label")!] as const,
        );
        const shown = menu(win) as WindowDropdown;
        for (const [value] of works)
          shown.setOptionLabel(`map-${value}`, named(value, count, direction));
        const menus = [
          ...win.document.querySelectorAll<CenterDropdown>(
            ".cc-detail-toolbar menulist",
          ),
        ]
          .filter((control) => control.getBoundingClientRect().width > 0)
          .map((control) => {
            const label = labelOf(control);
            const [longest] = [...control.querySelectorAll("menuitem")]
              .filter((item) => item.getAttribute("hidden") !== "true")
              .sort(
                (a, b) =>
                  textWidth(win, b.getAttribute("label")!, label) -
                  textWidth(win, a.getAttribute("label")!, label),
              );
            const { value } = control;
            // View names the Map that is shown.
            if (
              !control.hasAttribute("data-center-view") &&
              !(allYears && control.hasAttribute("data-map-year"))
            )
              control.value = longest!.getAttribute("value")!;
            return { control, label, value };
          });
        assert.lengthOf(menus, 4, "View, the shown works, Year and Level");
        for (const { control, label } of menus) {
          const text = control.getAttribute("label")!;
          assert.isAtLeast(
            label.getBoundingClientRect().width,
            textWidth(win, text, label) - 0.5,
            `${direction}: "${text}" is cut`,
          );
        }
        for (const { control, value } of menus) control.value = value;
        for (const [value, label] of works)
          shown.setOptionLabel(`map-${value}`, label);
      };

      // The room is that of our layout, the width of a text that of the
      // platform's font. Zotero's font size, which scales the whole window,
      // gives "Unread Citations (12,345)" the same width everywhere: that of
      // Windows, or that of the Linux of the remote checks, 16 % more.
      for (const [font, letters, count, allYears] of [
        ["the font of Windows", 144.9, 12345, false],
        ["a font 16 % wider, with All Years", 168.3, 1234, true],
      ] as const)
        it(`keeps the button row whole at 1300px, and the corner clear of the works, the years and the scale also in a narrow Map: ${font}`, async function () {
          await fixture();
          const fontSize = "extensions.zotero.fontSize";
          const saved = Services.prefs.prefHasUserValue(fontSize)
            ? Services.prefs.getStringPref(fontSize)
            : undefined;
          const text = "Unread Citations (12,345)";
          let win = await openMap("citations-map");
          const natural = textWidth(win, text, labelOf(menu(win)));
          win.close();
          await until(() => live.size === 0, "the Center that was measured");
          Services.prefs.setStringPref(
            fontSize,
            String(((Number(saved) || 1) * letters) / natural),
          );
          const box = (element: Element) => element.getBoundingClientRect();
          try {
            win = await openMap("citations-map");
            // A font need not scale exactly.
            assert.closeTo(
              textWidth(win, text, labelOf(menu(win))),
              letters,
              4,
            );
            for (const width of [1300, 900]) {
              win.resizeTo(width, 700);
              await until(() => win.outerWidth === width, `${width}px wide`);
              await new Promise<void>((resolve) =>
                win.setTimeout(resolve, 200),
              );
              if (width === 1300) {
                const row = win.document.querySelector(".cc-detail-toolbar")!;
                const last = win.document.querySelector(
                  "[data-center-refresh]",
                )!;
                assert.isAtMost(row.scrollWidth, row.clientWidth);
                assert.isAtMost(box(last).right, box(row).right);
                for (const direction of ["citations", "references"] as const) {
                  pick(win, "[data-center-view]", `${direction}-map`);
                  await until(
                    () =>
                      entry(win, "all").getAttribute("label") ===
                      named("all", baseCount, direction),
                    `the ${direction} Map`,
                  );
                  wholeLabels(win, direction, count, allYears);
                }
                pick(win, "[data-center-view]", "citations-map");
                await until(
                  () =>
                    entry(win, "all").getAttribute("label") ===
                    named("all", baseCount, "citations"),
                  "the Citations Map again",
                );
              }
              win.document
                .querySelector<HTMLButtonElement>("[data-map-fit]")!
                .click();
              const corner = box(win.document.querySelector(".map-corner")!);
              const surface = box(win.document.querySelector(".map-surface")!);
              assert.isAtLeast(corner.left, surface.left);
              const marks = [
                ...svg(win).querySelectorAll("[data-map-node], text"),
                ...win.document.querySelectorAll(".map-scale, .map-flow-note"),
              ].filter((mark) => box(mark).width > 0);
              assert.isAbove(marks.length, 5);
              for (const mark of marks) {
                const { left, right, top, bottom } = box(mark);
                assert.isTrue(
                  right <= corner.left ||
                    left >= corner.right ||
                    bottom <= corner.top ||
                    top >= corner.bottom,
                  `${width}px: the corner covers ${mark.textContent}`,
                );
              }
            }
          } finally {
            if (saved === undefined) Services.prefs.clearUserPref(fontSize);
            else Services.prefs.setStringPref(fontSize, saved);
          }
        });

      it("keeps selection, keyboard focus and the Year filter over a switch, and no shown work moves in Free", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(
          () => win.document.hasFocus() && !win.document.hidden,
          "active Map window",
        );
        pick(win, "[data-map-year]", "3");
        await until(() => !node(win, "W5"), "older work hidden by Year");
        node(win, "W2")!.dispatchEvent(
          new win.MouseEvent("click", { bubbles: true }),
        );
        await until(
          () => Boolean(node(win, "W2")?.classList.contains("map-selected")),
          "W2 selected",
        );
        (node(win, "W2") as unknown as SVGElement).focus();
        const kept = (value: string) => {
          assert.isTrue(
            node(win, "W2")!.classList.contains("map-selected"),
            `${value}: selection`,
          );
          assert.strictEqual(
            win.document.activeElement,
            node(win, "W2"),
            `${value}: keyboard focus`,
          );
          assert.equal(
            win.document.querySelector<CenterDropdown>("[data-map-year]")!
              .value,
            "3",
            `${value}: Year`,
          );
          assert.sameMembers(nodes(win), ["W1", "W2", "W3", "W4"], value);
        };
        kept("rings");
        await switchLayout(win, "free");
        kept("free");
        // Year, scope and filter show other works; none of them moves.
        const shown = ["W1", "W2", "W3", "W4"];
        const places = shown.map((id) => position(win, id));
        pick(win, "[data-map-year]", "all");
        await until(() => Boolean(node(win, "W5")), "all years");
        assert.deepEqual(
          shown.map((id) => position(win, id)),
          places,
        );
        const older = position(win, "W5");
        await switchScope(win, "library", ["W1", "W2", "W5"]);
        assert.deepEqual(
          ["W1", "W2", "W5"].map((id) => position(win, id)),
          [places[0], places[1], older],
        );
        await switchScope(win, "all", ["W1", "W2", "W3", "W4", "W5"]);
        pick(win, "[data-center-filter]", "map-absent");
        await until(
          () => nodes(win).sort().join() === "W1,W3",
          "Not in Library filter applied",
        );
        assert.deepEqual(
          ["W1", "W3"].map((id) => position(win, id)),
          [places[0], places[2]],
        );
        pick(win, "[data-center-filter]", "map-all");
        pick(win, "[data-map-year]", "3");
        await until(
          () => nodes(win).sort().join() === shown.join(),
          "the first view again",
        );
        assert.deepEqual(
          shown.map((id) => position(win, id)),
          places,
        );
        (node(win, "W2") as unknown as SVGElement).focus();
        await switchLayout(win, "rings");
        kept("rings again");
      });

      it("keeps a camera for each layout and scope and fits a layout at its first entry", async function () {
        const ids = [
          "W2",
          ...Array.from({ length: 10 }, (_, i) => `W${i + 10}`),
        ];
        await fixture(ids, ["W2"]);
        const win = await openMap();
        const camera = () =>
          svg(win).getAttribute("viewBox")!.split(" ").map(Number);
        const fit = () =>
          win.document
            .querySelector<HTMLButtonElement>("[data-map-fit]")!
            .click();
        const zoom = () => {
          const bounds = svg(win).getBoundingClientRect();
          svg(win).dispatchEvent(
            new win.WheelEvent("wheel", {
              deltaY: 100,
              clientX: bounds.left + bounds.width / 3,
              clientY: bounds.top + bounds.height / 3,
              cancelable: true,
            }),
          );
        };
        const fitted = (label: string) => {
          const entered = camera();
          fit();
          assert.deepEqual(camera(), entered, `${label} is fitted at entry`);
          return entered;
        };
        fit();
        zoom();
        const ringsAll = camera();
        await switchLayout(win, "free");
        assert.notDeepEqual(camera(), ringsAll);
        const freeAllFit = fitted("Free");
        zoom();
        zoom();
        const freeAll = camera();
        assert.notDeepEqual(freeAll, freeAllFit);
        await switchScope(win, "library", ["W1", "W2"]);
        assert.notDeepEqual(camera(), freeAll);
        const freeLibraryFit = fitted("In Library in Free");
        zoom();
        const freeLibrary = camera();
        await switchLayout(win, "rings");
        assert.notDeepEqual(camera(), freeLibrary);
        fitted("In Library in the Rings");
        await switchScope(win, "all", ["W1", ...ids]);
        assert.deepEqual(camera(), ringsAll, "the Rings' camera under All");
        await switchLayout(win, "free");
        assert.deepEqual(camera(), freeAll, "Free's camera under All");
        await switchScope(win, "library", ["W1", "W2"]);
        assert.deepEqual(camera(), freeLibrary, "Free's camera in In Library");
        fit();
        assert.deepEqual(camera(), freeLibraryFit);
      });

      for (const zoomed of [false, true])
        it(`${zoomed ? "leaves a view the reader zoomed as it is" : "fits the view in Free"} when the first read ends`, async function () {
          Services.prefs.setStringPref(preference, "free");
          // A Citations Map whose first page brings three works and whose
          // second, held here, brings forty more.
          const year = new Date().getFullYear();
          const citing = (from: number, count: number) =>
            Array.from({ length: count }, (_, i) => ({
              ...work(`W${from + i}`, ["W1", `W${from + ((i + 1) % count)}`]),
              publication_date: `${year}-01-01`,
            }));
          let release!: () => void;
          let secondStarted = false;
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          read = async (query) => {
            if (query.kind === "work") return work(query.target.value);
            if (query.kind !== "citing")
              return { results: query.ids.map((id) => work(id)) };
            if (query.cursor === "*")
              return {
                results: citing(2, 3),
                meta: { count: 43, next_cursor: "second" },
              };
            secondStarted = true;
            await held;
            return {
              results: citing(10, 40),
              meta: { count: 43, next_cursor: null },
            };
          };
          try {
            openWorkView({ id: "W1", title: "Fixture W1" }, "citations-map");
            await until(
              () =>
                secondStarted &&
                centers().length === 1 &&
                Boolean(svg(centers()[0])) &&
                nodes(centers()[0]).length === 4,
              "the first page drawn while the read runs",
            );
            const win = centers()[0];
            const camera = () => svg(win).getAttribute("viewBox")!;
            const fit = () =>
              win.document
                .querySelector<HTMLButtonElement>("[data-map-fit]")!
                .click();
            assert.equal(layout(win).value, "free");
            const early = camera();
            fit();
            assert.equal(camera(), early, "the first works were fitted");
            if (zoomed) {
              const bounds = svg(win).getBoundingClientRect();
              svg(win).dispatchEvent(
                new win.WheelEvent("wheel", {
                  deltaY: 100,
                  clientX: bounds.left + bounds.width / 3,
                  clientY: bounds.top + bounds.height / 3,
                  cancelable: true,
                }),
              );
              assert.notEqual(camera(), early);
            } else {
              // While the read runs, the rings' own view survives a look at Free.
              await switchLayout(win, "rings");
              fit();
              svg(win).dispatchEvent(
                new win.WheelEvent("wheel", { deltaY: 100, cancelable: true }),
              );
              const rings = camera();
              await switchLayout(win, "free");
              assert.equal(camera(), early, "Free is fitted again");
              await switchLayout(win, "rings");
              assert.equal(camera(), rings, "the reader's view of the rings");
              await switchLayout(win, "free");
            }
            const during = camera();
            release();
            await until(
              () =>
                nodes(win).length === 44 &&
                !(
                  win.document.getElementById(
                    "citation-center-refresh-selected",
                  ) as HTMLButtonElement
                ).disabled &&
                Boolean(
                  win.document.querySelector<HTMLButtonElement>(
                    "#citation-center-map-footer .cc-pane-progress button",
                  )?.hidden,
                ),
              "the first read ended",
            );
            if (zoomed) {
              // Past the drawing that ends the read.
              await new Promise((resolve) => win.setTimeout(resolve, 200));
              assert.equal(camera(), during, "the reader's view stays");
              fit();
              assert.notEqual(camera(), during, "Fit View still fits");
            } else {
              await until(
                () => camera() !== during,
                "the end of the first read fits the view",
              );
              const ended = camera();
              fit();
              assert.equal(camera(), ended, "to the whole graph");
            }
          } finally {
            release();
          }
        });
    });

    // Names relied on: the corner's menu `[data-map-years-choice]` with the one
    // group "years" and its entries "show" (default) and "hide", and the
    // preference `mapYears`.
    describe("Map years", function () {
      const prefix = "extensions.zotero.citationtracker.";
      const preference = `${prefix}mapYears`;
      const changed = [preference, `${prefix}mapLayout`];
      let saved: (string | undefined)[];

      beforeEach(function () {
        saved = changed.map((name) =>
          Services.prefs.prefHasUserValue(name)
            ? Services.prefs.getStringPref(name)
            : undefined,
        );
        for (const name of changed) Services.prefs.clearUserPref(name);
      });

      afterEach(function () {
        for (const [n, name] of changed.entries())
          if (saved[n] === undefined) Services.prefs.clearUserPref(name);
          else Services.prefs.setStringPref(name, saved[n]!);
      });

      type YearsButton = HTMLElement & {
        readonly firstElementChild: XULMenuPopupElement;
      };
      type Years = "show" | "hide";
      const years = (win: Window) => {
        const control = win.document.querySelector<YearsButton>(
          "[data-map-years-choice]",
        );
        assert.exists(control, "the menu Years");
        return control!;
      };
      const rings = (win: Window) => [
        ...svg(win).querySelectorAll("[data-map-ring]"),
      ];
      const texts = (win: Window) => [
        ...svg(win).querySelectorAll(".map-ring-label"),
      ];
      const seen = (win: Window, element: Element) => {
        const style = win.getComputedStyle(element)!;
        return style.visibility === "visible" && style.display !== "none";
      };
      const seenTexts = (win: Window) =>
        texts(win)
          .filter((text) => seen(win, text))
          .map((text) => text.textContent);
      const checked = (win: Window) =>
        [...years(win).querySelectorAll('menuitem[checked="true"]')].map(
          (item) => item.getAttribute("value"),
        );
      const choose = (win: Window, value: Years) =>
        years(win)
          .querySelector<XULMenuItemElement>(`menuitem[value="${value}"]`)!
          .doCommand();
      /** The rings are drawn, with their years or without. */
      const follows = (win: Window, value: Years, what: string) => {
        assert.deepEqual(checked(win), [value], what);
        assert.isAbove(rings(win).length, 0, what);
        assert.isTrue(
          rings(win).every((ring) => seen(win, ring)),
          `${what}: the rings stay`,
        );
        if (value === "show")
          assert.lengthOf(seenTexts(win), rings(win).length, what);
        else assert.deepEqual(seenTexts(win), [], what);
      };
      const toLayout = async (win: Window, value: "rings" | "free") => {
        pick(win, "[data-map-layout]", value);
        await until(
          () => rings(win).length > 0 === (value === "rings"),
          `${value} drawn`,
        );
      };

      it("has a menu of its own after Lines that always reads Years and says the present state, by the keyboard too", async function () {
        await fixture();
        const win = await openMap();
        win.focus();
        await until(
          () => win.document.hasFocus() && !win.document.hidden,
          "active Map window",
        );
        const control = years(win);
        const lines = win.document.querySelector("[data-map-lines-choice]")!;
        assert.strictEqual(control.previousElementSibling, lines);
        assert.isTrue(control.nextElementSibling!.hasAttribute("data-map-fit"));
        const look = (element: Element) => {
          const { height, color, opacity, fontSize, backgroundColor } =
            win.getComputedStyle(element)!;
          return { height, color, opacity, fontSize, backgroundColor };
        };
        assert.deepEqual(look(control), look(lines), "the look of Lines");
        assert.deepEqual(
          [...control.querySelectorAll('menuitem[type="radio"]')].map(
            (item) => [item.getAttribute("value"), item.getAttribute("label")],
          ),
          [
            ["show", getString("map-years-show")],
            ["hide", getString("map-years-hide")],
          ],
        );
        const says = (value: Years) => {
          assert.deepEqual(checked(win), [value]);
          assert.equal(
            control.getAttribute("label"),
            getString("map-years-label"),
          );
          const state = getString("map-years-state", {
            args: { state: getString(`map-years-${value}`) },
          });
          assert.equal(control.getAttribute("aria-label"), state);
          assert.equal(control.getAttribute("tooltiptext"), state);
        };
        says("show");
        const popup = control.firstElementChild;
        const active = () =>
          popup
            .querySelector('menuitem[_moz-menuactive="true"]')
            ?.getAttribute("value");
        const press = keyboard(win);
        control.focus();
        assert.strictEqual(win.document.activeElement, control);
        press("Enter", win.KeyEvent.DOM_VK_RETURN);
        await until(() => popup.state === "open", "the menu opens");
        for (let n = 0; n < 3 && active() !== "hide"; n++) {
          const before = active();
          press("ArrowDown", win.KeyEvent.DOM_VK_DOWN);
          await until(() => active() !== before, "the next entry");
        }
        assert.equal(active(), "hide");
        press("Enter", win.KeyEvent.DOM_VK_RETURN);
        await until(() => checked(win).join() === "hide", "Hide is chosen");
        says("hide");
        assert.equal(popup.state, "open", "like Lines it stays open");
        press("Escape", win.KeyEvent.DOM_VK_ESCAPE);
        await until(() => popup.state === "closed", "Escape closes it");
        assert.strictEqual(win.document.activeElement, control);
      });

      it("hides the years on the rings alone, at once and without a new layout", async function () {
        await fixture();
        const win = await openMap();
        follows(win, "show", "at first");
        const year = String(new Date().getFullYear());
        assert.include(seenTexts(win), year);
        const bounds = svg(win).getBoundingClientRect();
        svg(win).dispatchEvent(
          new win.WheelEvent("wheel", {
            deltaY: 100,
            clientX: bounds.left + bounds.width / 3,
            clientY: bounds.top + bounds.height / 3,
            cancelable: true,
          }),
        );
        const drawing = () => ({
          camera: svg(win).getAttribute("viewBox"),
          works: nodes(win).map((id) => [
            id,
            node(win, id!)!.getAttribute("transform"),
          ]),
          radii: rings(win).map((ring) => ring.getAttribute("r")),
        });
        const before = drawing();
        const elements = [...rings(win), node(win, "W2")];
        for (const value of ["hide", "show", "hide"] as const) {
          choose(win, value);
          // No wait: the drawing that stands takes the choice.
          follows(win, value, `${value} chosen`);
        }
        // Past any drawing the choice could have asked for.
        await new Promise((resolve) => win.setTimeout(resolve, 200));
        follows(win, "hide", "later");
        assert.deepEqual(drawing(), before);
        assert.deepEqual(
          [...rings(win), node(win, "W2")].map((e, n) => e === elements[n]),
          elements.map(() => true),
          "the same drawing",
        );
        assert.include(node(win, "W2")!.getAttribute("aria-label"), year);
        assert.include(
          node(win, "W2")!.querySelector("title")!.textContent,
          year,
        );
        await openCard(win, "W2");
        assert.include(card(win).textContent!, year);
      });

      it("keeps the choice for both Maps and the next window, and reads an unknown one as Show", async function () {
        const stored = () => Services.prefs.getStringPref(preference);
        assert.equal(stored(), "show", "the default");
        Services.prefs.setStringPref(preference, "unrecognized-years");
        await fixture();
        let win = await openMap();
        follows(win, "show", "an unknown value");
        choose(win, "hide");
        assert.equal(stored(), "hide");
        const references = svg(win);
        pick(win, "[data-center-view]", "citations-map");
        await until(
          () => svg(win) !== references && nodes(win).length === 5,
          "Citations Map",
        );
        follows(win, "hide", "the other Map");
        win.close();
        await until(() => live.size === 0, "first Center unloaded");
        win = await openMap("citations-map");
        follows(win, "hide", "the next window");
        choose(win, "show");
        assert.equal(stored(), "show");
        follows(win, "show", "shown again");
      });

      it("greys the menu in Clusters, says why, and keeps the choice for Orbits", async function () {
        await fixture();
        const win = await openMap();
        const control = years(win);
        const place = () => {
          const { left, width } = control.getBoundingClientRect();
          const fit = win.document
            .querySelector("[data-map-fit]")!
            .getBoundingClientRect();
          return [Math.round(fit.left - left), Math.round(width)];
        };
        const at = place();
        const bright = Number(win.getComputedStyle(control)!.opacity);
        const state = () =>
          getString("map-years-state", {
            args: { state: getString("map-years-hide") },
          });
        choose(win, "hide");
        for (let n = 0; n < 2; n++) {
          await toLayout(win, "free");
          assert.equal(control.getAttribute("disabled"), "true");
          assert.isBelow(
            Number(win.getComputedStyle(control)!.opacity),
            bright,
            "greyed",
          );
          assert.deepEqual(place(), at, "it keeps its place");
          assert.equal(
            control.getAttribute("tooltiptext"),
            getString("map-years-rings-only"),
          );
          assert.deepEqual(checked(win), ["hide"]);
          assert.equal(Services.prefs.getStringPref(preference), "hide");
          await toLayout(win, "rings");
          assert.isFalse(control.hasAttribute("disabled"));
          assert.equal(control.getAttribute("tooltiptext"), state());
          follows(win, "hide", "Orbits again");
        }
        win.close();
        await until(() => live.size === 0, "first Center unloaded");
        Services.prefs.setStringPref(`${prefix}mapLayout`, "free");
        const next = await openMap();
        assert.equal(years(next).getAttribute("disabled"), "true", "reopened");
        await toLayout(next, "rings");
        follows(next, "hide", "Orbits after a window that opened in Clusters");
      });

      it("follows the choice in every new drawing, and no year flashes up", async function () {
        Services.prefs.setStringPref(preference, "hide");
        let drawn = 0;
        const flashes: string[] = [];
        const observers: MutationObserver[] = [];
        // A change is looked at before the window can paint it.
        prepareMapWindow = (win) => {
          const observer = new win.MutationObserver(() => {
            for (const text of win.document.querySelectorAll(
              ".map-ring-label",
            )) {
              drawn++;
              if (seen(win, text)) flashes.push(text.textContent!);
            }
          });
          observer.observe(win.document, {
            attributes: true,
            childList: true,
            subtree: true,
          });
          observers.push(observer);
        };
        try {
          await fixture();
          let win = await openMap();
          follows(win, "hide", "the first drawing");
          pick(win, "[data-map-level]", "2");
          await until(() => Boolean(node(win, "W6")), "Level 2");
          follows(win, "hide", "Level");
          pick(win, "[data-map-year]", "3");
          await until(() => !node(win, "W5"), "Year");
          follows(win, "hide", "Year");
          pick(win, "[data-map-year]", "all");
          await until(() => Boolean(node(win, "W5")), "All Years");
          await toLayout(win, "free");
          await toLayout(win, "rings");
          follows(win, "hide", "layout");
          const references = svg(win);
          pick(win, "[data-center-view]", "citations-map");
          await until(
            () => svg(win) !== references && nodes(win).length === 5,
            "Citations Map",
          );
          follows(win, "hide", "View");
          await openCard(win, "W3");
          card(win)
            .querySelector<HTMLButtonElement>(
              '[data-map-detail-action="position-main"]',
            )!
            .click();
          await until(
            () =>
              svg(win)
                .querySelector('[data-map-node="W3"]')
                ?.classList.contains("map-root") === true &&
              rings(win).length > 0,
            "another star",
          );
          follows(win, "hide", "another star");
          win.close();
          await until(() => live.size === 0, "first Center unloaded");
          win = await openMap();
          follows(win, "hide", "reopened");
          assert.isAbove(drawn, 0, "the drawings were watched");
          assert.deepEqual(flashes, []);
        } finally {
          for (const observer of observers) observer.disconnect();
        }
      });
    });
  });

  it("invalidates both Map directions when a local DOI changes or disappears", async function () {
    const parent = await collection();
    const item = await article(parent, "Identity fixture", "10.1000/first");
    read = async (query) =>
      query.kind === "work"
        ? work(
            query.target.value === "10.1000/first"
              ? "W1"
              : query.target.value === "10.1000/second"
                ? "W7"
                : query.target.value,
            ["W2"],
          )
        : query.kind === "citing"
          ? { results: [], meta: { count: 0, next_cursor: null } }
          : { results: query.ids.map((id) => work(id)) };
    await showCitationCenter({ focusedItem: item, view: "references-map" });
    await until(
      () =>
        centers().length === 1 &&
        Boolean(centers()[0].document.querySelector('[data-map-node="W1"]')),
      "first identity",
    );
    const center = centers()[0];
    const view = center.document.querySelector(
      "[data-center-view]",
    ) as CenterDropdown;
    const pick = async (value: string, root: string) => {
      view.value = value;
      change(center, view, "command");
      await until(
        () =>
          Boolean(
            center.document.querySelector(
              `#citation-center-map [data-map-node="${root}"]`,
            ),
          ),
        `Map root ${root}`,
      );
    };
    await pick("citations-map", "W1");
    const before = requests.filter(
      (q) => q.kind === "work" && q.target.kind === "doi",
    ).length;
    item.setField("DOI", "https://doi.org/10.1000/FIRST");
    await item.saveTx();
    notifyCitationUiChanged({ kind: "library-scope" });
    await pick("references-map", "W1");
    assert.equal(
      requests.filter((q) => q.kind === "work" && q.target.kind === "doi")
        .length,
      before,
      "equivalent normalized DOI keeps both sessions",
    );
    item.setField("DOI", "10.1000/second");
    await item.saveTx();
    (
      center.document.getElementById(
        "citation-center-refresh-selected",
      ) as HTMLButtonElement
    ).click();
    notifyCitationUiChanged({ kind: "library-scope" });
    await until(
      () =>
        Boolean(
          center.document.querySelector(
            '#citation-center-map [data-map-node="W7"]',
          ),
        ),
      "changed identity automatically replaces current graph",
    );
    await pick("citations-map", "W7");
    assert.isNull(
      center.document.querySelector(
        '#citation-center-map [data-map-node="W1"]',
      ),
    );
    item.setField("DOI", "");
    await item.saveTx();
    notifyCitationUiChanged({ kind: "library-scope" });
    await until(
      () =>
        !center.document.querySelector("#citation-center-map [data-map-node]"),
      "removed identity clears graph",
    );
    view.value = "references-map";
    change(center, view, "command");
    assert.isNull(
      center.document.querySelector("#citation-center-map [data-map-node]"),
    );
    item.setField("DOI", "10.1000/first");
    await item.saveTx();
    notifyCitationUiChanged({ kind: "library-scope" });
    await until(
      () =>
        Boolean(
          center.document.querySelector(
            '#citation-center-map [data-map-node="W1"]',
          ),
        ),
      "adding an identity back restores the visible graph",
    );
  });

  it("suspends References on leaving for either Map and requires Continue on return", async function () {
    let release!: () => void,
      batches = 0;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    read = async (query) => {
      if (query.kind === "work") return work("W1", ["W2"]);
      if (query.kind === "batch") {
        if (++batches === 1) await held;
        return { results: query.ids.map((id) => work(id)) };
      }
      return { results: [], meta: { count: 0, next_cursor: null } };
    };
    try {
      openWorkView({ id: "W1", title: "Fixture W1" }, "references");
      await until(
        () => batches === 1 && centers().length === 1,
        "held References read",
      );
      const center = centers()[0],
        doc = center.document;
      const view = doc.querySelector("[data-center-view]") as CenterDropdown;
      const refresh = doc.getElementById(
        "citation-center-refresh-selected",
      ) as HTMLButtonElement;
      for (const choice of ["citations-map", "references-map"] as const) {
        view.value = choice;
        change(center, view, "command");
      }
      release();
      view.value = "references";
      change(center, view, "command");
      await until(
        () => refresh.dataset.referenceRead === "continue" && !refresh.disabled,
        "References stays paused on return",
      );
      assert.notInclude(
        doc.getElementById("citation-center-references")!.textContent!,
        "Fixture W2",
        "late hidden read cannot hydrate the stopped list",
      );
      refresh.click();
      await until(
        () =>
          Boolean(
            doc
              .getElementById("citation-center-references")!
              .textContent?.includes("Fixture W2"),
          ),
        "Continue hydrates retained membership",
      );
    } finally {
      release();
    }
  });

  it("pauses Map base and planet reads while retaining accepted facts and explicit continuation", async function () {
    let release!: () => void,
      releaseBranch: (() => void) | undefined,
      batches = 0;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    read = async (query) => {
      if (query.kind === "work") return work("W1", ["W2"]);
      if (query.kind === "batch") {
        if (++batches === 1) await held;
        return {
          results: query.ids.map((id) => work(id, id === "W2" ? ["W3"] : [])),
        };
      }
      return { results: [], meta: { count: 0, next_cursor: null } };
    };
    try {
      openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
      await until(
        () => batches === 1 && centers().length === 1,
        "held Map base",
      );
      const center = centers()[0],
        doc = center.document;
      const pause = doc.querySelector<HTMLButtonElement>(
        "#citation-center-map-footer .cc-pane-progress button",
      )!;
      await until(() => !pause.hidden, "Map Pause is visible");
      assert.equal(pause.textContent, getString("reference-center-pause"));
      pause.click();
      release();
      const view = doc.querySelector("[data-center-view]") as CenterDropdown;
      view.value = "references";
      change(center, view, "command");
      view.value = "references-map";
      change(center, view, "command");
      const proceed = () =>
        doc.querySelector<HTMLButtonElement>(
          '[data-pane-status="map-level"] button',
        );
      await until(
        () => proceed()?.textContent === getString("reference-center-continue"),
        "explicit pause remains resumable",
      );
      assert.notInclude(
        doc.querySelector('#citation-center-map [data-map-node="W2"]')!
          .textContent!,
        "Fixture W2",
        "pending placeholder remains without accepting late metadata",
      );
      proceed()!.click();
      await until(
        () =>
          Boolean(
            doc
              .querySelector('#citation-center-map [data-map-node="W2"]')
              ?.textContent?.includes("Fixture W2"),
          ),
        "Continue completes paused base",
      );
      let branchStarted = false;
      const branchHeld = new Promise<void>((resolve) => {
        releaseBranch = resolve;
      });
      read = async (query) => {
        if (query.kind === "batch" && query.ids.includes("W3")) {
          branchStarted = true;
          await branchHeld;
        }
        if (query.kind === "work")
          return work(
            query.target.value,
            query.target.value === "W2" ? ["W3"] : [],
          );
        if (query.kind === "batch")
          return { results: query.ids.map((id) => work(id)) };
        return { results: [], meta: { count: 0, next_cursor: null } };
      };
      doc
        .querySelector('#citation-center-map [data-map-node="W2"]')!
        .dispatchEvent(new center.MouseEvent("contextmenu", { bubbles: true }));
      const promote = () =>
        doc.querySelector<HTMLButtonElement>(
          '#citation-center-map [data-map-detail-action="position-sub"]',
        );
      await until(() => Boolean(promote()), "the card of W2");
      promote()!.click();
      await until(
        () => branchStarted && !pause.hidden,
        "held expansion shows Pause",
      );
      const progressRow = doc.querySelector<HTMLElement>(
        "#citation-center-map-footer .cc-pane-progress",
      )!;
      assert.equal(progressRow.querySelector("progress")!.value, 0);
      assert.equal(progressRow.querySelector("progress")!.max, 1);
      assert.include(progressRow.textContent!, "0/1");
      const fullscreen = doc.querySelector<HTMLButtonElement>(
        "#citation-center-map [data-map-fullscreen]",
      )!;
      fullscreen.click();
      assert.equal(
        doc
          .getElementById("citation-center-layout")!
          .getAttribute("data-map-fullscreen"),
        "true",
      );
      const pauseBounds = pause.getBoundingClientRect();
      assert.isAbove(
        pauseBounds.width,
        0,
        "Pause remains rendered in fullscreen",
      );
      assert.isAtMost(
        pauseBounds.right,
        center.innerWidth,
        "Pause remains inside the fullscreen window",
      );
      assert.isAtMost(pauseBounds.bottom, center.innerHeight);
      pause.click();
      releaseBranch!();
      const resume = () =>
        doc.querySelector<HTMLButtonElement>(
          '#citation-center-map [data-map-focus-action="continue-core"]',
        );
      await until(
        () =>
          resume()?.textContent === getString("reference-center-continue") &&
          !resume()!.disabled,
        "paused planet is explicitly resumable",
      );
      assert.include(
        doc.querySelector('#citation-center-map [data-map-node="W2"]')!
          .textContent!,
        "Fixture W2",
        "base metadata survives branch pause",
      );
      resume()!.click();
      await until(
        () =>
          Boolean(
            doc
              .querySelector('#citation-center-map [data-map-node="W3"]')
              ?.textContent?.includes("Fixture W3"),
          ),
        "Continue completes paused expansion",
      );
      await until(
        () => progressRow.style.display === "none",
        "completed read of the planet hides the progress bar",
      );
    } finally {
      release();
      releaseBranch?.();
    }
  });

  it("continues a Map interrupted by a list switch when returning to the native graph view", async function () {
    let release!: () => void,
      batches = 0;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    read = async (query) => {
      if (query.kind === "work") return work("W1", ["W2"]);
      if (query.kind === "batch") {
        if (++batches === 1) await held;
        return { results: query.ids.map((id) => work(id)) };
      }
      return { results: [], meta: { count: 0, next_cursor: null } };
    };
    try {
      openWorkView({ id: "W1", title: "Fixture W1" }, "references-map");
      await until(
        () => batches === 1 && centers().length === 1,
        "held Map metadata read",
      );
      const center = centers()[0];
      const view = center.document.querySelector(
        "[data-center-view]",
      ) as CenterDropdown;
      view.value = "references";
      change(center, view, "command");
      release();
      await until(
        () =>
          Boolean(
            center.document.querySelector(
              '#citation-center-references [data-citation-result-entry-id="W2"]',
            ),
          ),
        "list read after switching away",
      );
      view.value = "references-map";
      change(center, view, "command");
      await until(
        () =>
          Boolean(
            center.document
              .querySelector('#citation-center-map [data-map-node="W2"]')
              ?.textContent?.includes("Fixture W2"),
          ),
        "return automatically completes retained Map metadata",
      );
    } finally {
      release();
    }
  });

  it("removes the Map Escape listener and rejects callbacks after disposal with a live document", async function () {
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    await until(() => centers().length === 1, "fixture document");
    const center = centers()[0],
      document = center.document;
    let relayouts = 0;
    const callbacks: (() => void)[] = [];
    const owner = new CenterMapView(
      {
        window: {
          document,
          queueMicrotask: (callback: () => void) => callbacks.push(callback),
        } as unknown as Window,
        document,
        closed: false,
        index: () => undefined,
        currentView: () => "citations-map",
        selectedPaper: () => ({
          key: "fixture",
          remote: { id: "W8", doi: "" },
        }),
        setCurrentPaper() {},
        toolbarChanged() {},
        relayout: () => relayouts++,
      },
      service,
      {
        after: document.getElementById("citation-center-detail") as HTMLElement,
        footerAfter: document.getElementById(
          "citation-center-references-footer",
        ) as HTMLElement,
      },
    );
    owner.setFullscreen(true);
    owner.show("citations-map");
    owner.dispose();
    document.dispatchEvent(
      new center.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    callbacks.splice(0).forEach((callback) => callback());
    owner.show("citations-map");
    owner.refreshShown();
    owner.setFullscreen(false);
    assert.equal(
      relayouts,
      2,
      "disposal restores fullscreen once; later listeners and methods cannot relayout",
    );
    assert.isUndefined(owner.toolbar);
    assert.isFalse(owner.fullscreen);
    assert.isTrue(owner.main.hidden);
  });

  it("keeps the References viewing history across Center windows, newest on top", async function () {
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    await until(
      () =>
        centers().length === 1 &&
        Boolean(
          centers()[0].document.querySelector(
            '[data-citation-center-paper-key="remote:id:W1"]',
          ),
        ),
      "first window",
    );
    assert.include(
      String(getPref("centerRecentPapers")),
      "remote:id:W1",
      "opening records the paper",
    );
    disposeCitationCenter();
    await until(() => centers().length === 0, "first window closed");
    openWorkView({ id: "W2", title: "Fixture W2" }, "references");
    await until(
      () =>
        centers().length === 1 &&
        centers()[0].document.querySelectorAll(
          "[data-citation-center-paper-key]",
        ).length === 2,
      "history restored beside the new paper",
    );
    const center = centers()[0];
    const rows = [
      ...center.document.querySelectorAll<HTMLButtonElement>(
        "[data-citation-center-paper-key]",
      ),
    ];
    assert.deepEqual(
      rows.map((row) => row.dataset.citationCenterPaperKey),
      ["remote:id:W2", "remote:id:W1"],
    );
    assert.equal(rows[0].getAttribute("aria-current"), "true");
    // The selection marks and the read-state de-emphasis the window writes
    // onto each row, pinned before they move into a sidebar of their own
    // (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 4). The opacity rule is stated
    // twice — `citationCenterSidebarPaperOpacity` and this loop — and only
    // the helper had a test.
    assert.equal(rows[0].dataset.citationCenterSelected, "true");
    assert.equal(rows[0].style.opacity, "1", "the selected row is not dimmed");
    assert.equal(rows[1].getAttribute("aria-current"), "false");
    assert.equal(
      rows[1].style.opacity,
      // The rule writes ".68"; the style property reads it back as "0.68".
      rows[1].dataset.citationCenterReadState === "unread" ? "1" : "0.68",
      "an unselected row is dimmed unless it has unread citations",
    );
    const recent = center.document.getElementById(
      "citation-center-filter-recent",
    )!;
    assert.equal(recent.getAttribute("aria-pressed"), "true");
    assert.equal(
      recent.textContent,
      getString("result-filter-count", {
        args: { label: getString("result-filter-recent"), count: 2 },
      }),
    );
  });

  it("keeps a References List filter across a switch to the References Map and back", async function () {
    // This test owns its reads rather than inheriting the previous one's.
    // W3 carries a citation count so the graph has a scale to show; W2
    // carries none and takes no colour from it.
    read = async (query) =>
      query.kind === "work"
        ? work("W1", ["W2", "W3"])
        : query.kind === "citing"
          ? { results: [], meta: { count: 0, next_cursor: null } }
          : {
              results: query.ids.map((id) =>
                id === "W3" ? work(id, [], 40) : work(id),
              ),
            };
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    const cardW2 = () =>
      centers()[0]?.document.querySelector(
        '#citation-center-references [data-citation-result-entry-id="W2"]',
      );
    await until(
      () => centers().length === 1 && Boolean(cardW2()),
      "reference cards",
    );
    const center = centers()[0];
    const filter = center.document.querySelector(
      "[data-center-filter]",
    ) as CenterDropdown;
    filter.value = "ref-local";
    change(center, filter, "command");
    await until(() => !cardW2(), "filtered reference");
    const view = center.document.querySelector(
      "[data-center-view]",
    ) as CenterDropdown;
    view.value = "references-map";
    change(center, view, "command");
    await until(
      () =>
        Boolean(
          center.document.querySelector(
            '#citation-center-map [data-map-node="W2"]',
          ),
        ),
      "the References Map draws in the Center",
    );
    assert.equal(filter.value, "map-all", "the graph has its own filter");
    // The count is the references, not the core paper (user review
    // 2026-09-24: the List said 4 while the Map said 5).
    const drawn = center.document.querySelectorAll(
      "#citation-center-map [data-map-node]",
    ).length;
    assert.isAbove(drawn, 1);
    assert.equal(
      filter.getAttribute("label"),
      getString("result-filter-count", {
        args: {
          label: getString("reference-center-filter-all-references"),
          count: drawn - 1,
        },
      }),
    );
    assert.equal(
      filter.getAttribute("data-filter-active"),
      "false",
      "All is not a narrowing choice",
    );
    // Unread Citations is offered in the Citations Map only (user decision
    // 2026-09-24); the References Map hides it.
    const unreadChoice = center.document.querySelector(
      'menulist[data-center-filter="true"] menuitem[value="map-unread"]',
    ) as (Element & { hidden: boolean }) | null;
    assert.exists(unreadChoice);
    assert.isTrue(unreadChoice!.hidden, "hidden in the References Map");
    assert.isNull(
      center.document.querySelector("#citation-center-map [data-map-legend]"),
      "no drawn key over the graph",
    );
    // The colour bar says what the nodes' colour and size both mean, and
    // names this graph's own top count (user question 2026-09-24). These
    // fixture works carry no citation count, so there is no scale to show
    // and the bar stays away rather than claiming a range.
    const scale = center.document.querySelector<HTMLElement>(
      "#citation-center-map [data-map-scale]",
    );
    assert.exists(scale);
    assert.include(scale!.textContent, getString("map-scale-cited-by"));
    const bar = scale!.querySelector<HTMLElement>(".map-scale-bar");
    assert.exists(bar);
    // The bar samples the same scale the bodies do. Built from the ramp's
    // raw stops it would open on a black no body can take, so its first
    // stop has to be the colour a work at the bottom of this graph gets.
    assert.include(
      bar!.style.backgroundImage,
      graphCitationColor(0, 40),
      "the bar opens where the least cited body does",
    );
    assert.isFalse(
      scale!.hidden,
      "W3's count gives this graph a scale to show",
    );
    assert.equal(
      scale!.querySelector("[data-map-scale-max]")?.textContent,
      getString("map-scale-max", { args: { count: 40 } }),
      "the bar names this graph's own top count, not a fixed 1000",
    );
    assert.isNull(
      center.document.querySelector(
        '#citation-center-map [data-map-node="W2"] circle.map-node-tint',
      ),
      "a work with no known count takes no colour from the scale",
    );
    view.value = "references";
    change(center, view, "command");
    await until(
      () => filter.value === "ref-local",
      "the list keeps its own filter",
    );
    assert.isNull(cardW2(), "the filtered card stays hidden");
    filter.value = "ref-all";
    change(center, filter, "command");
    await until(() => Boolean(cardW2()), "the card returns under All");
  });

  it("keeps the focus in the References View on the same action, also over the visit of another paper", async function () {
    const parent = await collection();
    const doi = "10.1000/reference-focus";
    read = async (query) =>
      query.kind === "work"
        ? work(query.target.value, ["W2", "W3"])
        : query.kind === "citing"
          ? { results: [], meta: { count: 0, next_cursor: null } }
          : {
              results: query.ids.map((id) => ({
                ...work(id),
                ...(id === "W2" ? { doi: "https://doi.org/" + doi } : {}),
              })),
            };
    openWorkView({ id: "W9", title: "Fixture W9" }, "references");
    await until(() => centers().length === 1, "the window");
    const { document } = centers()[0];
    document.hasFocus = () => true;
    const card = (id: string) =>
      document.querySelector(
        `#citation-center-references [data-citation-result-entry-id="${id}"]`,
      );
    const action = (id: string, name: string) =>
      card(id)?.querySelector<HTMLButtonElement>(
        `[data-card-action="${name}"]`,
      ) ?? null;
    const row = (id: string) =>
      document.querySelector<HTMLElement>(
        `[data-citation-center-paper-key="remote:id:${id}"]`,
      );
    await until(() => Boolean(card("W2")), "the references of W9");
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    await until(
      () =>
        row("W1")?.getAttribute("aria-current") === "true" &&
        Boolean(action("W2", "add") && card("W3")),
      "the references of W1",
    );
    const old = action("W2", "openalex")!;
    old.focus();
    assert.strictEqual(document.activeElement, old);
    await article(parent, "Fixture W2", doi);
    notifyCitationUiChanged({ kind: "library-scope" });
    await until(() => Boolean(action("W2", "show")), "W2 is in the library");
    assert.isFalse(old.isConnected, "the card is painted anew");
    assert.strictEqual(document.activeElement, action("W2", "openalex"));

    // The other paper lists the same work: the focus does not go there.
    row("W9")!.click();
    await until(
      () =>
        row("W9")!.getAttribute("aria-current") === "true" &&
        Boolean(card("W2")),
      "W9 again",
    );
    assert.isNull(document.activeElement!.closest("[data-card-action]"));
    row("W1")!.click();
    await until(
      () =>
        row("W1")!.getAttribute("aria-current") === "true" &&
        document.activeElement === action("W2", "openalex"),
      "the focus is back with W1",
    );
  });

  it("gives the focus in the References View back once its window is in front again", async function () {
    const parent = await collection();
    const doi = "10.1000/reference-behind";
    read = async (query) =>
      query.kind === "work"
        ? work(query.target.value, ["W2", "W3"])
        : query.kind === "citing"
          ? { results: [], meta: { count: 0, next_cursor: null } }
          : {
              results: query.ids.map((id) => ({
                ...work(id),
                ...(id === "W2" ? { doi: "https://doi.org/" + doi } : {}),
              })),
            };
    openWorkView({ id: "W1", title: "Fixture W1" }, "references");
    const action = (id: string, name: string) =>
      centers()[0]?.document.querySelector<HTMLButtonElement>(
        `#citation-center-references [data-citation-result-entry-id="${id}"] [data-card-action="${name}"]`,
      ) ?? null;
    await until(
      () => Boolean(action("W2", "add") && action("W3", "openalex")),
      "the references",
    );
    const [win] = centers();
    const main = Zotero.getMainWindow();
    const goTo = async (window: Window) => {
      window.focus();
      await until(() => window.document.hasFocus(), "the window in front");
    };
    await goTo(win);
    const old = action("W2", "openalex")!;
    old.focus();
    await goTo(main);
    await article(parent, "Fixture W2", doi);
    notifyCitationUiChanged({ kind: "library-scope" });
    await until(() => Boolean(action("W2", "show")), "W2 is in the library");
    assert.isFalse(old.isConnected, "the card is painted anew");
    assert.isTrue(main.document.hasFocus(), "the other window stays in front");
    await goTo(win);
    assert.strictEqual(win.document.activeElement, action("W2", "openalex"));
    // The list is complete, so the pane stands in for a work that is gone.
    await goTo(main);
    const filter = win.document.querySelector(
      "[data-center-filter]",
    ) as CenterDropdown;
    filter.value = "ref-absent";
    change(win, filter, "command");
    await until(() => !action("W2", "openalex"), "W2 is filtered out");
    await goTo(win);
    assert.equal(win.document.activeElement?.id, "citation-center-references");
  });

  it("does not reuse a native window closed before its document finished opening", async function () {
    openWorkView({ id: "W1" }, "references");
    const abandonedCenter = windows.at(-1)!;
    abandonedCenter.close();
    await until(() => abandonedCenter.closed, "abandoned Center close");
    openWorkView({ id: "W1" }, "references");
    await until(
      () =>
        centers().length === 1 &&
        Boolean(
          centers()[0].document.querySelector(
            '#citation-center-references [data-citation-result-entry-id="W2"]',
          ),
        ),
      "reopened Center",
    );
    assert.notStrictEqual(centers()[0], abandonedCenter);
  });

  it("preserves retained Map camera scale and centre across hidden resize, direction return and fullscreen", async function () {
    let captured: MapPane | undefined;
    const capture = (pane: MapPane) => {
      captured = pane;
    };
    const originalShow = MapPane.prototype.show;
    MapPane.prototype.show = function (session, reveal) {
      capture(this);
      return originalShow.call(this, session, reveal);
    };
    const wait = async () =>
      new Promise<void>((resolve) =>
        Zotero.getMainWindow().setTimeout(resolve, 200),
      );
    try {
      openWorkView({ id: "W1" }, "references-map");
      await until(
        () =>
          Boolean(
            captured &&
            centers()[0]?.document.querySelector('[data-map-node="W2"]'),
          ),
        "camera fixture ready",
      );
      const center = centers()[0],
        doc = center.document;
      center.focus();
      await wait();
      const pane = captured as unknown as {
        surface: HTMLElement;
        session: unknown;
        views: Map<
          unknown,
          {
            surfaceSize?: { width: number; height: number };
            renderer: {
              camera: { x: number; y: number; width: number; height: number };
              scale(): number;
              viewBox(): void;
            };
          }
        >;
        reconcileSurfaceSize(): void;
      };
      const dropdown = doc.querySelector(
        "[data-center-view]",
      ) as CenterDropdown;
      const switchTo = async (value: string) => {
        dropdown.value = value;
        change(center, dropdown, "command");
        await wait();
      };
      const snapshot = (
        view: NonNullable<ReturnType<typeof pane.views.get>>,
      ) => ({
        scale: view.renderer.scale(),
        x: view.renderer.camera.x + view.renderer.camera.width / 2,
        y: view.renderer.camera.y + view.renderer.camera.height / 2,
      });
      const first = pane.views.get(pane.session)!;
      // Give the camera a deliberate pan and zoom, beyond initial Fit.
      first.renderer.camera = { x: 70, y: -30, width: 600, height: 450 };
      first.renderer.viewBox();
      const before = snapshot(first);
      const initialSize = { ...first.surfaceSize! };
      await switchTo("references");
      const baseline = { ...first.surfaceSize! };
      pane.reconcileSurfaceSize();
      assert.deepEqual(
        first.surfaceSize,
        initialSize,
        "hidden zero sizes keep the last valid baseline",
      );
      assert.equal(pane.surface.clientWidth, 0);
      center.resizeTo(center.outerWidth + 180, center.outerHeight + 100);
      await wait();
      await switchTo("references-map");
      await until(
        () =>
          first.surfaceSize?.width === pane.surface.clientWidth &&
          first.surfaceSize?.height === pane.surface.clientHeight,
        "returned camera size reconciled",
      );
      const returned = snapshot(first);
      assert.closeTo(returned.scale, before.scale, 0.001);
      assert.closeTo(returned.x, before.x, 0.001);
      assert.closeTo(returned.y, before.y, 0.001);
      assert.isAbove(first.surfaceSize!.width, baseline.width);
      const camera = { ...first.renderer.camera };
      for (let i = 0; i < 4; i++) pane.reconcileSurfaceSize();
      assert.deepEqual(
        first.renderer.camera,
        camera,
        "same-size notifications never drift zoom",
      );
      await switchTo("citations-map");
      await until(
        () => Boolean(doc.querySelector('[data-map-node="W3"]')),
        "second direction ready",
      );
      const second = pane.views.get(pane.session)!;
      const secondBefore = snapshot(second);
      await switchTo("references-map");
      center.resizeTo(center.outerWidth + 130, center.outerHeight + 90);
      await wait();
      await switchTo("citations-map");
      const secondAfter = snapshot(second);
      assert.closeTo(secondAfter.scale, secondBefore.scale, 0.001);
      assert.closeTo(secondAfter.x, secondBefore.x, 0.001);
      assert.closeTo(secondAfter.y, secondBefore.y, 0.001);
      const fullscreen = doc.querySelector(
        "button[data-map-fullscreen]",
      ) as HTMLButtonElement;
      fullscreen.click();
      await wait();
      pane.reconcileSurfaceSize();
      assert.closeTo(snapshot(second).scale, secondBefore.scale, 0.001);
      fullscreen.click();
      await wait();
      pane.reconcileSurfaceSize();
      assert.closeTo(snapshot(second).scale, secondBefore.scale, 0.001);
      await switchTo("references-map");
      const fit = doc.querySelector("[data-map-fit]") as HTMLButtonElement;
      fit.click();
      const fitted = { ...first.renderer.camera };
      await switchTo("references");
      await switchTo("references-map");
      assert.deepEqual(
        first.renderer.camera,
        fitted,
        "explicit Fit stays intact on same-size return",
      );
    } finally {
      MapPane.prototype.show = originalShow;
    }
  });

  it("preserves Map card action focus by session, node and direction without stealing outside or background focus", async function () {
    let captured: MapPane | undefined;
    const capture = (pane: MapPane) => {
      captured = pane;
    };
    const originalShow = MapPane.prototype.show;
    MapPane.prototype.show = function (session, reveal) {
      capture(this);
      return originalShow.call(this, session, reveal);
    };
    const wait = async () =>
      new Promise<void>((resolve) =>
        Zotero.getMainWindow().setTimeout(resolve, 100),
      );
    try {
      openWorkView({ id: "W1" }, "references-map");
      await until(
        () =>
          Boolean(
            captured &&
            centers()[0]?.document.querySelector('[data-map-node="W2"]'),
          ),
        "focus fixture ready",
      );
      const center = centers()[0],
        doc = center.document;
      center.focus();
      await wait();
      const pane = captured as unknown as {
        session: unknown;
        views: Map<unknown, { selected?: string; cardOpen?: boolean }>;
        render(): void;
      };
      const view = pane.views.get(pane.session)!;
      view.selected = "W2";
      view.cardOpen = true;
      pane.render();
      const card = doc.querySelector('[data-map-card="node"]') as HTMLElement;
      card.style.maxHeight = "120px";
      card.style.overflowY = "auto";
      card.scrollTop = 50;
      assert.isAbove(card.scrollTop, 0, "card fixture can scroll");
      const retainedScroll = card.scrollTop;
      pane.render();
      assert.equal(
        card.scrollTop,
        retainedScroll,
        "live redraw retains card scroll",
      );
      card.style.removeProperty("max-height");
      card.style.removeProperty("overflow-y");
      const action = (key: string) =>
        card.querySelector<HTMLButtonElement>(
          '[data-map-focus-action="' + key + '"]',
        )!;
      for (const key of [
        "close",
        "openalex",
        "position-main",
        "position-sub",
        "position-none",
      ]) {
        const old = action(key);
        old.focus();
        assert.strictEqual(doc.activeElement, old);
        pane.render();
        assert.strictEqual(doc.activeElement, action(key));
        assert.isFalse(old.isConnected);
      }
      card.focus();
      pane.render();
      assert.strictEqual(doc.activeElement, card, "container focus survives");
      const outside = doc.querySelector("[data-map-fit]") as HTMLButtonElement;
      outside.focus();
      pane.render();
      assert.strictEqual(doc.activeElement, outside, "outside focus survives");
      action("position-sub").focus();
      action("position-sub").click();
      pane.render();
      assert.equal(action("position-sub").getAttribute("aria-pressed"), "true");
      assert.isUndefined(
        action("position-sub").dataset.mapDetailAction,
        "the position that was taken is not offered again",
      );
      assert.lengthOf(
        doc.querySelectorAll(
          '#citation-center-map [data-map-core-marker="W2"] line.map-reticle',
        ),
        2,
      );
      assert.strictEqual(
        doc.activeElement,
        action("position-sub"),
        "the part that was pressed keeps the focus",
      );
      action("openalex").focus();
      const main = Zotero.getMainWindow();
      main.focus();
      await wait();
      assert.isFalse(doc.hasFocus(), "fixture window is in the background");
      const activeMain = main.document.activeElement;
      pane.render();
      assert.isFalse(
        doc.hasFocus(),
        "background redraw does not reactivate the Center",
      );
      assert.strictEqual(main.document.activeElement, activeMain);
      center.focus();
      await wait();
      view.cardOpen = false;
      pane.render();
      assert.isTrue(card.hidden);
    } finally {
      MapPane.prototype.show = originalShow;
    }
  });
});
