import { windowAddress } from "../src/modules/windowAddress";
import { config } from "../package.json";
import { paneFooterFor } from "../src/modules/paneFooter";
import { assert } from "chai";
import {
  markCitationRead,
  getCitationStateItemIndex,
} from "../src/modules/citationState";
import { persistCitationResultCacheWrites } from "../src/modules/citationResultCache";
import { CitationViewChecks } from "../src/modules/citationViewChecks";
import { OpenAlexRequestCancelledError } from "../src/modules/openalex";
import { notifyCitationUiChanged } from "../src/modules/citationUiInvalidation";
import {
  showCitationCenter,
  disposeCitationCenter,
  isCitationNotificationCovered,
} from "../src/modules/resultsDialog";
import {
  citationCenterSidebarWidthFromRatio,
  defaultCitationCenterSidebarWidth,
  CITATION_CENTER_MIN_WIDTH,
  CITATION_CENTER_SIDEBAR_MIN_WIDTH,
} from "../src/modules/citationCenterModel";
import { getPref, setPref, clearPref } from "../src/utils/prefs";
import { getString } from "../src/utils/locale";
import { CenterSidebar, type SidebarPaper } from "../src/modules/centerSidebar";
import { CenterCleanup } from "../src/modules/centerCleanup";
import {
  cleanupRuntime,
  itemPath,
  recordHistory,
  startEmptyStore,
  unreadWorks,
} from "./trackerStore/fixtures";
import { forgetWindowSize } from "./settingsPage";
import type { TrackerRuntime } from "../src/modules/trackerStore/runtimeContract";
import {
  rebuildTrackerLibraryIndex,
  whenUnreadViewSettled,
} from "../src/modules/trackerStoreAccess";

/** The result filter is a native menulist (windowDropdown.ts): fixtures set
 * its value and commit with "command", as the Map fixtures do. */
type FilterDropdown = XULMenuListElement;
function resultFilterControl(window: Window): FilterDropdown {
  return window.document.querySelector(
    "[data-center-filter]",
  ) as FilterDropdown;
}
function pickResultFilter(window: Window, value: string): void {
  const control = resultFilterControl(window);
  control.value = value;
  const event = window.document.createEvent("Event");
  event.initEvent("command", true, true);
  control.dispatchEvent(event);
}
function currentResultFilter(window: Window): string {
  return resultFilterControl(window).value;
}
import { recordCitationCoverageSuccess } from "../src/modules/citationCoverageState";
import { setPapersMonitored } from "../src/modules/monitoringState";
import {
  bindCitationResultList,
  type CitationResultPlace,
  CitationResultListModel,
} from "../src/modules/citationResultList";

/** The box in the left list that holds the rows and scrolls. */
function paperRows(document: Document): Element {
  const rows = document.querySelector(
    "#citation-center-paper-list > .cc-paper-rows",
  );
  assert.exists(rows, "the rows have a box of their own");
  return rows!;
}

async function frame(window: Window): Promise<void> {
  // Native test windows may be occluded, which suspends animation frames.
  // Let native resize events settle without depending on document visibility.
  await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
  // Occluded test windows may defer resize events; exercise the controller
  // explicitly after native sizing. The minimum-size assertion runs before this.
  const event = window.document.createEvent("Event");
  event.initEvent("resize", false, false);
  window.dispatchEvent(event);
  await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
}

/** On a busy computer a new window shows its list later than `frame` waits. */
async function resultFilterIs(
  window: Window,
  filter: string,
  card?: () => Element | null,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (
    (currentResultFilter(window) !== filter || (card && !card())) &&
    Date.now() < deadline
  )
    await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
  assert.equal(currentResultFilter(window), filter);
  if (card) assert.exists(card(), "the filtered card is present");
}

async function openCenter(focusedItem?: Zotero.Item): Promise<Window> {
  const opened: Window[] = [];
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic === "domwindowopened") opened.push(subject as Window);
    },
  };
  Services.ww.registerNotification(observer);
  try {
    await showCitationCenter({ focusedItem }).catch((cause) => {
      assert.equal(String(cause), "Citation Center opens successfully");
    });
    // Its page can come later than one frame when the computer is busy.
    const deadline = Date.now() + 5000;
    for (;;) {
      const center = opened.find(
        (window) =>
          !window.closed &&
          window.document.getElementById("citation-center-layout"),
      );
      if (center) {
        await frame(center);
        return center;
      }
      assert.isBelow(Date.now(), deadline, "the Citation Center has its page");
      await Zotero.Promise.delay(10);
    }
  } finally {
    Services.ww.unregisterNotification(observer);
  }
}

function splitterPointerFixture(window: Window) {
  const splitter = window.document.getElementById(
    "citation-center-splitter",
  ) as HTMLElement;
  const captured = new Set<number>();
  let failCapture = false;
  let frameSeed = 0;
  const frames = new Map<number, FrameRequestCallback>();
  Object.defineProperties(window, {
    requestAnimationFrame: {
      value: (callback: FrameRequestCallback) => {
        const id = ++frameSeed;
        frames.set(id, callback);
        return id;
      },
    },
    cancelAnimationFrame: { value: (id: number) => frames.delete(id) },
  });
  const flush = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  };
  // Synthetic pointer events cannot acquire OS capture. Stub that boundary;
  // actual controller listeners and native window layout remain in use.
  Object.defineProperties(splitter, {
    setPointerCapture: {
      value: (id: number) => {
        if (failCapture) throw new Error("Injected pointer capture failure");
        captured.add(id);
      },
    },
    hasPointerCapture: { value: (id: number) => captured.has(id) },
    releasePointerCapture: { value: (id: number) => captured.delete(id) },
  });
  const send = (
    type: string,
    overrides: Record<string, unknown> = {},
    flushFrame = true,
  ) => {
    const event = window.document.createEvent("Event");
    event.initEvent(type, true, true);
    for (const [key, value] of Object.entries({
      pointerId: 1,
      button: 0,
      buttons: 1,
      clientX:
        type === "pointerdown" ? splitter.getBoundingClientRect().left : 0,
      ...overrides,
    }))
      Object.defineProperty(event, key, { value });
    splitter.dispatchEvent(event);
    if (flushFrame) flush();
  };
  return {
    splitter,
    captured,
    send,
    flush,
    frames,
    rejectCapture: () => {
      failCapture = true;
    },
  };
}

describe("Citation Center native resize", function () {
  this.timeout(15000);
  const globals = globalThis as typeof globalThis & {
    addon?: unknown;
    ztoolkit?: unknown;
  };
  let previousAddon: unknown;
  let previousToolkit: unknown;
  const keys = [
    "citationCenterSidebarRatio",
    "citationCenterSidebarWidth",
  ] as const;
  let saved: unknown[];
  let runtime: TrackerRuntime;

  beforeEach(forgetWindowSize);

  afterEach(function () {
    disposeCitationCenter();
  });

  before(async function () {
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    const addon = (
      Zotero as unknown as { ZoteroCraft: { data: { ztoolkit: unknown } } }
    ).ZoteroCraft;
    globals.addon = addon;
    globals.ztoolkit = addon.data.ztoolkit;
    saved = keys.map((key) => getPref(key));
    runtime = await startEmptyStore();
  });

  after(async function () {
    disposeCitationCenter();
    await cleanupRuntime();
    keys.forEach((key, index) => {
      const value = saved[index];
      if (value === undefined) clearPref(key);
      else setPref(key, value as never);
    });
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
    if (previousToolkit === undefined) delete globals.ztoolkit;
    else globals.ztoolkit = previousToolkit;
  });

  it("releases acquired resources when initialization fails before the ready bridge", async function () {
    this.timeout(30000);
    const register = CenterCleanup.prototype.register;
    const slots = [
      "sidebar",
      "index",
      "references",
      "map",
      "referenceIndexSubscription",
      "projection",
      "status",
      "layout",
      "ui",
      "requests",
    ] as const;
    for (const failedSlot of slots) {
      const acquired: string[] = [],
        released: string[] = [];
      CenterCleanup.prototype.register = function (slot, action) {
        acquired.push(slot);
        register.call(this, slot, () => {
          action();
          released.push(slot);
        });
        if (slot === failedSlot)
          throw new Error(`Injected initialization failure: ${slot}`);
      };
      try {
        await showCitationCenter();
        const deadline = Date.now() + 3000;
        while (
          (!acquired.includes(failedSlot) ||
            released.length !== acquired.length) &&
          Date.now() < deadline
        )
          await new Promise<void>((resolve) =>
            Zotero.getMainWindow().setTimeout(resolve, 20),
          );
        assert.include(
          acquired,
          failedSlot,
          "the injected acquisition was reached",
        );
        assert.sameMembers(
          released,
          acquired,
          `all resources released after ${failedSlot}`,
        );
        assert.lengthOf(
          released,
          new Set(released).size,
          "teardown is idempotent",
        );
      } finally {
        CenterCleanup.prototype.register = register;
        disposeCitationCenter();
      }
    }
    const window = await openCenter();
    assert.isFalse(
      window.closed,
      "a fresh window still initializes after failures",
    );
    window.close();
  });

  it("guards retained sidebar popup commands on closure and disposal", async function () {
    const window = await openCenter();
    let closed = false,
      opened = 0,
      locations = 0;
    const item = new Zotero.Item("journalArticle");
    item.libraryID = Zotero.Libraries.userLibraryID;
    item.setField("title", "Sidebar command fixture");
    await item.saveTx();
    const collection = new Zotero.Collection({
      libraryID: item.libraryID,
      name: "Sidebar command collection",
    });
    await collection.saveTx();
    const sidebar = new CenterSidebar<SidebarPaper>(
      {
        document: window.document,
        get closed() {
          return closed;
        },
        papers: () => [],
        selectedKey: () => "",
        openWork: () => undefined,
        monitoredCount: () => 0,
        select() {},
        openInNewWindow() {
          opened++;
        },
        openDestination() {
          locations++;
        },
        nameOpenWork() {},
        refreshActionsChanged() {},
        ensureFits() {},
      },
      "monitored",
    );
    const retained: Element[] = [];
    const invoke = (commands: Element[]) => {
      for (const command of commands) {
        const event = window.document.createEvent("Event");
        event.initEvent("command", true, true);
        command.dispatchEvent(event);
      }
    };
    const capture = (paper: SidebarPaper) => {
      const event = window.document.createEvent("MouseEvent");
      event.initMouseEvent(
        "contextmenu",
        true,
        true,
        window,
        0,
        0,
        0,
        0,
        0,
        false,
        false,
        false,
        false,
        2,
        null,
      );
      (
        sidebar as unknown as {
          openContextMenu(event: MouseEvent, paper: SidebarPaper): void;
        }
      ).openContextMenu(event, paper);
      const commands = [
        ...window.document.getElementById("zotero-craft-location-popup")!
          .children,
      ].filter((node) => node.getAttribute("disabled") !== "true");
      retained.push(...commands);
      // Retain actual native entry listeners independently of popup visibility
      // and native command bubbling, as an already queued command would be.
      for (const command of commands) command.remove();
      invoke(commands);
      return commands.length;
    };
    try {
      const local = {
        key: String(item.id),
        title: "Local",
        item,
        monitored: false,
        unreadCount: 0,
      };
      assert.equal(capture(local), 2, "direct library and new-window commands");
      item.setCollections([collection.id]);
      await item.saveTx();
      assert.isAtLeast(
        capture(local),
        2,
        "mapped collection destination commands",
      );
      assert.equal(opened, 2);
      assert.isAtLeast(locations, 2);
      const before = { opened, locations };
      closed = true;
      invoke(retained);
      assert.deepEqual({ opened, locations }, before);
      closed = false;
      sidebar.dispose();
      assert.notExists(
        window.document.getElementById("zotero-craft-location-popup"),
      );
      invoke(retained);
      assert.deepEqual(
        { opened, locations },
        before,
        "removed menu nodes cannot call a disposed owner",
      );
    } finally {
      sidebar.dispose();
      await item.eraseTx();
      await collection.eraseTx();
      window.close();
    }
  });

  it("follows live native text size without replacing controls or the user's split", async function () {
    const previous = Zotero.Prefs.get("fontSize")!;
    setPref("citationCenterSidebarRatio", "0.4");
    Zotero.Prefs.set("fontSize", "1.00");
    const window = await openCenter();
    try {
      const document = window.document;
      const control = document.getElementById("citation-center-filter-all")!;
      const sidebar = document.querySelector(".cc-sidebar")!;
      const layout = document.getElementById("citation-center-layout")!;
      (control as HTMLElement).focus();
      const active = document.activeElement;
      const size = parseFloat(window.getComputedStyle(control)!.fontSize);
      Zotero.Prefs.set("fontSize", "1.50");
      // No synthetic resize: the typography event must trigger its own update.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
      assert.strictEqual(
        document.getElementById("citation-center-filter-all"),
        control,
      );
      assert.strictEqual(document.activeElement, active);
      assert.closeTo(
        parseFloat(window.getComputedStyle(control)!.fontSize),
        size * 1.5,
        0.1,
      );
      // The rail grows with its labels; the split is a share of the rest.
      assert.closeTo(
        sidebar.getBoundingClientRect().width,
        citationCenterSidebarWidthFromRatio(0.4, layout.clientWidth),
        1,
      );
      assert.equal(getPref("citationCenterSidebarRatio"), "0.4");
    } finally {
      window.close();
      Zotero.Prefs.set("fontSize", previous);
    }
  });

  it("decides once when counts arrive unless the user or another request chose meanwhile", async function () {
    const window = await openCenter();
    let paper: SidebarPaper = {
      key: "remote:id:W1",
      title: "Paper with new citations",
      monitored: true,
      unreadCount: 2,
      remote: { id: "W1", doi: "" },
    };
    let availability: "current" | "updating" | "unavailable" = "unavailable";
    const sidebar = new CenterSidebar<SidebarPaper>(
      {
        document: window.document,
        closed: false,
        papers: () => [paper],
        selectedKey: () => paper.key,
        openWork: () => ({ paper }),
        monitoredCount: () => 1,
        select() {},
        openInNewWindow() {},
        openDestination() {},
        nameOpenWork() {},
        refreshActionsChanged() {},
        ensureFits() {},
        unreadAvailability: () => availability,
      },
      "unread",
    );
    try {
      for (const state of ["unavailable", "updating"] as const) {
        for (const next of ["wait", "choose", "open"] as const) {
          availability = state;
          sidebar.openPaper(paper, true);
          sidebar.render();
          assert.equal(
            sidebar.filter,
            "monitored",
            "All while the count is unknown",
          );
          if (next === "choose") sidebar.chooseFilter("monitored");
          if (next === "open") {
            sidebar.cancelOpening();
            sidebar.openPaper(paper, false);
          }
          availability = "current";
          sidebar.render();
          assert.equal(
            sidebar.filter,
            next === "wait" ? "unread" : "monitored",
            next,
          );
          paper = { ...paper, unreadCount: 0 };
          sidebar.render();
          assert.equal(
            sidebar.filter,
            next === "wait" ? "unread" : "monitored",
            "only once",
          );
          paper = { ...paper, unreadCount: 2 };
        }
      }
    } finally {
      sidebar.dispose();
      window.close();
    }
  });

  it("clears a partial batch when the same unmonitored work reopens", async function () {
    const window = await openCenter();
    const paper: SidebarPaper = {
      key: "remote:id:W1",
      title: "Outside the list",
      monitored: false,
      unreadCount: 0,
      remote: { id: "W1", doi: "" },
    };
    const papers = Array.from({ length: 51 }, (_, index) => ({
      ...paper,
      key: "remote:id:W" + (index + 2),
      monitored: true,
    }));
    const sidebar = new CenterSidebar<SidebarPaper>(
      {
        document: window.document,
        closed: false,
        papers: () => papers,
        selectedKey: () => paper.key,
        openWork: () => ({ paper }),
        monitoredCount: () => papers.length,
        select() {},
        openInNewWindow() {},
        openDestination() {},
        nameOpenWork() {},
        refreshActionsChanged() {},
        ensureFits() {},
      },
      "monitored",
    );
    try {
      const list = window.document.getElementById(
        "citation-center-paper-list",
      )!;
      sidebar.openPaper(paper, true);
      sidebar.render();
      sidebar.chooseFilter("monitored");
      assert.lengthOf(list.querySelectorAll(".cc-paper-row"), 50);
      sidebar.openPaper(paper, true);
      sidebar.render();
      await whenUnreadViewSettled(window, "center-sidebar");
      assert.isNull(
        list.querySelector(".cc-paper-row"),
        "No interrupted batch row remains",
      );
      assert.lengthOf(list.querySelectorAll(".cc-open-work"), 1);
    } finally {
      sidebar.dispose();
    }
  });

  it("fits empty sidebar headers and ignores later calls after owner disposal", async function () {
    const window = await openCenter();
    let fits = 0,
      actions = 0;
    const sidebar = new CenterSidebar<SidebarPaper>(
      {
        document: window.document,
        closed: false,
        papers: () => [],
        selectedKey: () => "",
        openWork: () => undefined,
        monitoredCount: () => 260,
        select() {},
        openInNewWindow() {},
        openDestination() {},
        nameOpenWork() {},
        refreshActionsChanged: () => actions++,
        ensureFits: () => fits++,
      },
      "monitored",
    );
    sidebar.render();
    sidebar.chooseFilter("unread");
    assert.equal(
      fits,
      2,
      "an empty All and Unread both fit the updated header",
    );
    assert.equal(
      window.document.getElementById("citation-center-filter-all")!.textContent,
      `${getString("center-filter-all")} 0`,
      "it counts what it lists, not the 260 without confirmed citations",
    );
    sidebar.dispose();
    sidebar.render();
    sidebar.chooseFilter("monitored");
    assert.equal(fits, 2);
    assert.equal(actions, 2);
    assert.equal(sidebar.filter, "unread");
    window.close();
  });

  it("clears divider highlighting after pointer leave despite retained focus", async function () {
    const window = await openCenter();
    const { splitter, send } = splitterPointerFixture(window);
    const line = window.document.getElementById(
      "citation-center-splitter-line",
    ) as HTMLElement;
    const idleColor = window.getComputedStyle(line)!.backgroundColor;
    const highlighted = () => line.getAttribute("data-emphasized") === "true";
    send("pointerenter");
    assert.isTrue(highlighted());
    assert.notEqual(window.getComputedStyle(line)!.backgroundColor, idleColor);
    // Focus may survive a mouse gesture. It must not latch the line's active
    // colour; keyboard focus is represented independently by :focus-visible.
    splitter.focus();
    send("pointerdown");
    send("pointerleave");
    assert.isTrue(highlighted(), "capture keeps the drag highlighted");
    send("pointerup");
    assert.equal(window.document.activeElement, splitter);
    assert.isFalse(highlighted());
    assert.equal(window.getComputedStyle(line)!.backgroundColor, idleColor);
    assert.equal(window.getComputedStyle(line)!.width, "1px");
    if (splitter.matches(":focus-visible")) {
      assert.equal(window.getComputedStyle(splitter)!.outlineStyle, "solid");
    }
    send("pointerenter");
    assert.isTrue(
      highlighted(),
      "hover still highlights without another focus",
    );
    send("pointerleave");
    assert.isFalse(highlighted());
    send("pointerdown");
    send("pointercancel");
    assert.isFalse(
      highlighted(),
      "cancellation also clears the drag highlight",
    );
    window.close();
  });

  it("stands both heads on one line of 48 and the rows flush below it", async function () {
    const window = await openCenter();
    const doc = window.document;
    const box = (selector: string) =>
      doc.querySelector(selector)!.getBoundingClientRect();
    const list = doc.getElementById("citation-center-paper-list")!;
    const detail = doc.getElementById("citation-center-detail")!;
    // Isolated layout probes use the real classes and native scrollers.
    const row = doc.createElementNS("http://www.w3.org/1999/xhtml", "button");
    row.className = "cc-paper-row";
    row.textContent = "Layout probe";
    list.replaceChildren(row);
    const card = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    card.className = "cc-card";
    detail.replaceChildren(card);
    // Rule 3 is on a toolbar of one line: with all its groups it may need two.
    for (const group of doc.querySelectorAll<HTMLElement>(
      '[data-toolbar-group="relations"], [data-toolbar-group="filters"]',
    ))
      group.hidden = true;
    const [sidebar, head] = [box(".cc-sidebar"), box(".cc-sidebar-header")];
    assert.closeTo(head.height, 48, 0.5);
    assert.closeTo(box(".cc-detail-toolbar").bottom, head.bottom, 0.5);
    for (const control of doc.querySelectorAll(".cc-sidebar-header > *"))
      assert.closeTo(control.getBoundingClientRect().height, 28, 0.5);
    assert.closeTo(
      box(".cc-sidebar-filters").left - sidebar.left,
      12,
      0.5,
      "the head has the 12 px ends of the list",
    );
    assert.closeTo(
      sidebar.right - box("#citation-center-refresh-all").right,
      12,
      0.5,
    );
    assert.closeTo(row.getBoundingClientRect().top, head.bottom, 0.5);
    const checkEdges = () => {
      assert.closeTo(row.getBoundingClientRect().left, sidebar.left, 0.5);
      assert.closeTo(
        row.getBoundingClientRect().right,
        list.getBoundingClientRect().left + list.clientWidth,
        0.5,
        "a row reaches from edge to edge",
      );
      const grip = box("#citation-center-splitter");
      assert.closeTo(
        list.getBoundingClientRect().right,
        box("#citation-center-splitter-line").left,
        0.5,
        "the list ends at the line",
      );
      assert.closeTo(grip.width, 8, 0.5);
      for (const at of [1, 7])
        assert.equal(
          doc.elementFromPoint(grip.left + at, grip.top + 200)?.id,
          "citation-center-splitter",
        );
    };
    checkEdges();
    const spacer = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    spacer.setAttribute("style", `height: ${list.clientHeight * 2}px`);
    list.append(spacer);
    assert.isAbove(list.scrollHeight, list.clientHeight);
    checkEdges();
    spacer.remove();
    const detailSpacer = spacer.cloneNode(true);
    detail.insertBefore(detailSpacer, card);
    detail.scrollTop = detail.scrollHeight;
    assert.closeTo(
      detail.getBoundingClientRect().bottom -
        card.getBoundingClientRect().bottom,
      113,
      1,
      "nothing but the constant room of a footer follows the last row",
    );
  });

  it("keeps the user's ratio across shrinking, growing and resetting", async function () {
    setPref("citationCenterSidebarRatio", "0.4");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    const splitter = window.document.getElementById(
      "citation-center-splitter",
    )!;
    const host = window.document.getElementById(
      "citation-center-host",
    ) as HTMLElement;
    window.resizeTo(500, window.outerHeight);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
    // No window minimum (2026-09-23): the window shrinks and the host
    // scrolls sideways to the layout's pane minima instead.
    assert.isBelow(
      window.innerWidth,
      CITATION_CENTER_MIN_WIDTH,
      JSON.stringify({
        state: window.windowState,
        normal: window.STATE_NORMAL,
        inner: window.innerWidth,
        outer: window.outerWidth,
      }),
    );
    assert.isAtLeast(host.scrollWidth, CITATION_CENTER_MIN_WIDTH);
    assert.isAtLeast(layout.clientWidth, CITATION_CENTER_MIN_WIDTH);
    await frame(window);
    assert.equal(
      Number(splitter.getAttribute("aria-valuenow")),
      citationCenterSidebarWidthFromRatio(0.4, layout.clientWidth),
    );
    assert.equal(getPref("citationCenterSidebarRatio"), "0.4");
    window.resizeTo(
      Math.min(1400, window.screen.availWidth),
      window.outerHeight,
    );
    await frame(window);
    assert.equal(
      Number(splitter.getAttribute("aria-valuenow")),
      citationCenterSidebarWidthFromRatio(0.4, layout.clientWidth),
    );
    assert.equal(getPref("citationCenterSidebarRatio"), "0.4");
    const event = window.document.createEvent("Event");
    event.initEvent("dblclick", true, true);
    splitter.dispatchEvent(event);
    assert.equal(getPref("citationCenterSidebarRatio"), "");
    disposeCitationCenter();
  });

  it("shrinks a widened sidebar and resets its actual width to the adaptive default", async function () {
    // Wider than the default, with room for a step to its greatest width.
    setPref("citationCenterSidebarRatio", "0.4");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    // As wide as the screen of CI allows, so that it is the same everywhere.
    window.resizeTo(1256, window.outerHeight);
    await frame(window);
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    const splitter = window.document.getElementById(
      "citation-center-splitter",
    ) as HTMLElement;
    const width = () => Number(splitter.getAttribute("aria-valuenow"));
    const minimum = () => Number(splitter.getAttribute("aria-valuemin"));
    const initialWidth = width();
    const initialMinimum = minimum();
    assert.isBelow(initialMinimum, initialWidth - 48);
    assert.isAtLeast(
      Number(splitter.getAttribute("aria-valuemax")),
      initialWidth + 48,
    );
    splitter.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        shiftKey: true,
      }),
    );
    assert.isAbove(width(), initialWidth);
    assert.equal(
      minimum(),
      initialMinimum,
      "spare space is not header content",
    );
    splitter.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true }),
    );
    assert.equal(width(), initialWidth);
    splitter.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true }),
    );
    assert.isBelow(width(), initialWidth);
    splitter.dispatchEvent(
      new window.MouseEvent("dblclick", { bubbles: true }),
    );
    await frame(window);
    assert.equal(getPref("citationCenterSidebarRatio"), "");
    assert.isAtLeast(
      width(),
      defaultCitationCenterSidebarWidth(layout.clientWidth),
    );
    const filters = window.document.querySelector<HTMLElement>(
      ".cc-sidebar-filters",
    )!;
    assert.isAtMost(filters.scrollWidth, filters.clientWidth + 1);
    assert.isBelow(width(), initialWidth);
    assert.closeTo(
      window.document
        .querySelector<HTMLElement>(".cc-sidebar")!
        .getBoundingClientRect().width,
      width(),
      1,
    );
  });

  it("stops at the floor by every way and shows the sign of Check All alone there", async function () {
    clearPref("citationCenterSidebarRatio");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    window.resizeTo(
      Math.min(1600, window.screen.availWidth),
      window.outerHeight,
    );
    await frame(window);
    const { splitter, send } = splitterPointerFixture(window);
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    const sidebar = window.document.querySelector<HTMLElement>(".cc-sidebar")!;
    const header = window.document.querySelector(".cc-sidebar-header")!;
    const all = window.document.getElementById("citation-center-filter-all")!;
    const checkAll = window.document.getElementById(
      "citation-center-refresh-all",
    ) as HTMLButtonElement;
    const words = checkAll.querySelector(".cc-words")!;
    const width = () => Number(splitter.getAttribute("aria-valuenow"));
    const floor = CITATION_CENTER_SIDEBAR_MIN_WIDTH;
    const key = (name: string) =>
      splitter.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: name, bubbles: true }),
      );
    const moveTo = (width: number) =>
      send("pointermove", {
        clientX: layout.getBoundingClientRect().left + width,
      });
    // A count that no longer fits beside the words in the floor; how long it
    // is depends on the font of the system.
    all.textContent = "All ";
    key("Home");
    do {
      all.textContent += "8";
      window.dispatchEvent(new window.Event("resize"));
    } while (
      words.getBoundingClientRect().width &&
      all.textContent.length < 60
    );
    splitter.dispatchEvent(new window.MouseEvent("dblclick"));
    const fitted = width();
    assert.isAbove(fitted, floor, "the default fits every word of the head");
    assert.isAbove(words.getBoundingClientRect().width, 0);
    const atFloor = (way: string) => {
      assert.equal(width(), floor, way);
      assert.closeTo(sidebar.getBoundingClientRect().width, floor, 1, way);
      assert.equal(words.getBoundingClientRect().width, 0, way);
      assert.closeTo(checkAll.getBoundingClientRect().width, 28, 0.5, way);
      assert.isAtMost(header.scrollWidth, header.clientWidth, way);
      assert.equal(
        checkAll.getAttribute("aria-label"),
        getString("citation-center-refresh-all"),
      );
      assert.equal(checkAll.title, getString("citation-center-refresh-all"));
    };
    assert.equal(splitter.getAttribute("aria-valuemin"), String(floor));
    for (const at of [120, 36, -200]) {
      send("pointerdown");
      moveTo(at);
      atFloor(`dragged to ${at}`);
      send("pointerup", { buttons: 0 });
      atFloor(`released at ${at}`);
    }
    key("End");
    assert.equal(width(), Number(splitter.getAttribute("aria-valuemax")));
    assert.isAbove(words.getBoundingClientRect().width, 0, "room for the word");
    key("Home");
    atFloor("Home");
    key("ArrowLeft");
    atFloor("Left at the floor");
    key("ArrowRight");
    assert.equal(width(), floor + 16);
    key("ArrowLeft");
    atFloor("Left to the floor");
    // A width of the user from before the floor.
    disposeCitationCenter();
    setPref("citationCenterSidebarRatio", "0.05");
    const second = await openCenter();
    assert.equal(
      second.document
        .getElementById("citation-center-splitter")!
        .getAttribute("aria-valuenow"),
      String(floor),
    );
    assert.equal(getPref("citationCenterSidebarRatio"), "0.05");
    assert.isFalse(
      Boolean(second.document.getElementById("citation-center-sidebar-toggle")),
      "the list has no way to fold",
    );
  });

  it("puts Check All on a second line of the head where its sign has no room beside the parts", async function () {
    const window = await openCenter();
    const { document } = window;
    const { splitter } = splitterPointerFixture(window);
    const box = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect();
    const numbers = ["all", "unread"].map((part) => {
      const button = document.getElementById(`citation-center-filter-${part}`)!;
      return (count: number) =>
        (button.textContent = "Unread " + "8".repeat(count));
    });
    const holds = (what: string) => {
      const head = box(".cc-sidebar-header");
      for (const id of [
        "citation-center-filter-all",
        "citation-center-filter-unread",
        "citation-center-refresh-all",
      ]) {
        const { left, right, top, bottom, width } = box("#" + id);
        assert.isAtLeast(left, head.left, `${what}, ${id}`);
        assert.isAtMost(right, head.right, `${what}, ${id}`);
        assert.isAtLeast(top, head.top, `${what}, ${id}`);
        assert.isAtMost(bottom, head.bottom, `${what}, ${id}`);
        assert.isAtLeast(width, 28 - 4, `${what}, ${id}`);
        assert.exists(
          document
            .elementFromPoint((left + right) / 2, (top + bottom) / 2)
            ?.closest("#" + id),
          `${what}, ${id} can be pressed`,
        );
      }
      assert.closeTo(box("#citation-center-paper-list").top, head.bottom, 0.5);
      // Rule 9: the first line of the toolbar stays level with the head.
      assert.isAtLeast(box(".cc-detail-toolbar").height, 48 - 0.5);
      assert.closeTo(
        box('[data-toolbar-group="displays"]').top - box(".cc-detail-pane").top,
        box(".cc-sidebar-filters").top - head.top,
        0.5,
      );
      return head.height;
    };
    const set = (count: number) => {
      for (const number of numbers) number(count);
      window.dispatchEvent(new window.Event("resize"));
      splitter.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
    };
    set(1);
    assert.closeTo(holds("short"), 48, 0.5);
    const seen = new Set<string>();
    for (let count = 2; count < 24; count++) {
      set(count);
      const height = holds(`${count} figures`);
      const beside =
        box("#citation-center-refresh-all").top <
        box(".cc-sidebar-filters").bottom;
      const oneRow =
        box("#citation-center-filter-all").top ===
        box("#citation-center-filter-unread").top;
      seen.add(`${beside} ${oneRow}`);
      if (beside) assert.closeTo(height, 48, 0.5);
      else assert.isAtLeast(height, 84 - 0.5);
    }
    assert.deepEqual(
      [...seen],
      ["true true", "false true", "false false"],
      "one line, then Check All below, then a part below the other",
    );
    set(1);
    assert.closeTo(holds("short again"), 48, 0.5);
  });

  // Faults: a last row that cannot be scrolled out from under the open work; a
  // list that jumps, or gets another length, when a footer comes or goes.
  it("lets the last row clear the open work at the foot, which comes and goes without a move", async function () {
    this.timeout(60_000);
    const FONT_SIZE = "extensions.zotero.fontSize";
    setPref("citationCenterSidebarRatio", "0.05");
    const window = await openCenter();
    const { document } = window;
    const list = paperRows(document);
    const footer = paneFooterFor(
      document.querySelector('[data-feedback-scope="sidebar"]')!,
    )!;
    const html = (name: string, className: string, text = "") => {
      const element = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        name,
      ) as HTMLElement;
      element.className = className;
      element.textContent = text;
      return element;
    };
    const rows = Array.from({ length: 30 }, (_, index) =>
      html("button", "cc-paper-row", `Paper ${index}`),
    );
    list.replaceChildren(...rows);
    const place = () => [list.scrollTop, list.scrollHeight];
    const words = (language: string) => {
      const texts = new Localization(
        [`${config.addonRef}-addon.ftl`],
        true,
        undefined,
        [language],
      );
      return [
        "not-monitored",
        "not-unread",
        "doi-changed",
        "not-confirmed",
      ].map((reason) =>
        texts.formatValueSync(
          `${config.addonRef}-citation-center-open-${reason}`,
        )!,
      );
    };
    const heights = new Set<number>();
    try {
      for (const scale of ["1.00", "1.50"]) {
        Services.prefs.setStringPref(FONT_SIZE, scale);
        await Zotero.Promise.delay(100);
        for (const language of ["en-US", "zh-CN"])
          for (const reason of words(language)) {
            const what = `${language} ${scale} ${reason}`;
            assert.isNotEmpty(reason);
            const work = html("span", "cc-open-work");
            work.append(
              html("span", "cc-open-work-title", "A long title ".repeat(30)),
              html("span", "", reason),
            );
            for (const end of [true, false]) {
              list.scrollTop = end ? list.scrollHeight : 100;
              await frame(window);
              const was = place();
              const same = async (step: string) => {
                await frame(window);
                assert.deepEqual(place(), was, `${what}, ${step}`);
              };
              footer.setStatus("open-work", [work]);
              await same("the open work");
              const { top, height } = footer.element.getBoundingClientRect();
              assert.isAbove(height, 0);
              heights.add(height);
              if (end)
                assert.isAtMost(
                  rows.at(-1)!.getBoundingClientRect().bottom,
                  top + 0.6,
                  what,
                );
              footer.setProgress({
                text: "Checking 1/30",
                value: 1,
                max: 30,
                control: { label: "Cancel", action() {} },
              });
              await same("with the progress of Check All");
              footer.setProgress(null);
              footer.setStatus("open-work", null);
              await same("no footer again");
            }
          }
      }
      assert.isAbove(heights.size, 1, "it grows with the type");
    } finally {
      Services.prefs.clearUserPref(FONT_SIZE);
    }
  });

  it("goes back to the fitted width by a double click, and by Escape to the width before a drag", async function () {
    setPref("citationCenterSidebarRatio", "0.45");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    window.resizeTo(
      Math.min(1600, window.screen.availWidth),
      window.outerHeight,
    );
    await frame(window);
    const { splitter, send } = splitterPointerFixture(window);
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    const width = () => Number(splitter.getAttribute("aria-valuenow"));
    const before = width();
    send("pointerdown");
    send("pointermove", {
      clientX: layout.getBoundingClientRect().left + 20,
    });
    assert.equal(width(), CITATION_CENTER_SIDEBAR_MIN_WIDTH);
    window.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(width(), before);
    assert.equal(getPref("citationCenterSidebarRatio"), "0.45");
    splitter.dispatchEvent(
      new window.MouseEvent("dblclick", { bubbles: true }),
    );
    await frame(window);
    assert.equal(getPref("citationCenterSidebarRatio"), "");
    const header = window.document.querySelector(".cc-sidebar-header")!;
    assert.isAtMost(header.scrollWidth, header.clientWidth);
    assert.isFalse(header.hasAttribute("data-narrow"));
  });

  it("keeps the grab offset, batches pointer moves per frame and flushes the last move on release", async function () {
    setPref("citationCenterSidebarRatio", "0.4");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    window.resizeTo(
      Math.min(1600, window.screen.availWidth),
      window.outerHeight,
    );
    await frame(window);
    const { splitter, send, frames, flush } = splitterPointerFixture(window);
    const width = () => Number(splitter.getAttribute("aria-valuenow"));
    const initial = width();
    const ratio = getPref("citationCenterSidebarRatio");
    const start = splitter.getBoundingClientRect().left + 3;
    send("pointerdown", { clientX: start });
    send("pointermove", { clientX: start }, false);
    assert.equal(frames.size, 0);
    assert.equal(width(), initial, "pressing off-centre does not jump");
    const mutations = new window.MutationObserver(() => {});
    mutations.observe(splitter, {
      attributes: true,
      attributeFilter: ["aria-valuenow"],
    });
    send("pointermove", { clientX: start + 20 }, false);
    send("pointermove", { clientX: start + 40 }, false);
    assert.equal(frames.size, 1);
    assert.equal(width(), initial);
    assert.equal(getPref("citationCenterSidebarRatio"), ratio);
    flush();
    assert.equal(width(), initial + 40);
    assert.equal(
      mutations.takeRecords().length,
      1,
      "one width update for a pointer burst",
    );
    send("pointermove", { clientX: start + 55 }, false);
    send("pointerup", { buttons: 0 });
    assert.equal(frames.size, 0);
    assert.equal(width(), initial + 55);
    assert.notEqual(getPref("citationCenterSidebarRatio"), ratio);
    mutations.disconnect();
  });

  it("ends splitter gestures on lost capture, missing buttons, cancellation and disposal", async function () {
    setPref("citationCenterSidebarRatio", "0.45");
    setPref("citationCenterSidebarWidth", 0);
    const window = await openCenter();
    window.resizeTo(
      Math.min(1600, window.screen.availWidth),
      window.outerHeight,
    );
    await frame(window);
    const { splitter, send, captured, rejectCapture } =
      splitterPointerFixture(window);
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    layout.style.userSelect = "text";
    const width = () => Number(splitter.getAttribute("aria-valuenow"));
    const moveTo = (value: number, buttons = 1) =>
      send("pointermove", {
        clientX: layout.getBoundingClientRect().left + value,
        buttons,
      });
    for (const interruption of ["lostpointercapture", "missing-buttons"]) {
      send("pointerdown");
      moveTo(400);
      assert.equal(layout.style.userSelect, "none");
      if (interruption === "lostpointercapture") {
        captured.clear();
        send(interruption);
      } else moveTo(600, 0);
      assert.equal(layout.style.userSelect, "text", interruption);
      assert.isFalse(captured.has(1));
      assert.equal(width(), 400);
      moveTo(650);
      assert.equal(width(), 400, "hover after interruption cannot resize");
    }
    const ratio = getPref("citationCenterSidebarRatio");
    send("pointerdown");
    moveTo(500);
    send("pointercancel", { buttons: 0 });
    assert.equal(getPref("citationCenterSidebarRatio"), ratio);
    assert.equal(width(), 400);
    assert.equal(layout.style.userSelect, "text", "cancellation");
    rejectCapture();
    send("pointerdown");
    moveTo(550);
    assert.equal(width(), 400);
    assert.equal(layout.style.userSelect, "text", "capture failure");
    assert.isFalse(captured.has(1));
    // A new window gives the disposal path a successful capture boundary.
    disposeCitationCenter();
    const second = await openCenter();
    const secondFixture = splitterPointerFixture(second);
    const secondLayout = second.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    secondLayout.style.userSelect = "text";
    secondFixture.send("pointerdown");
    disposeCitationCenter();
    await new Promise<void>((resolve) =>
      Zotero.getMainWindow().setTimeout(resolve, 50),
    );
    assert.equal(secondLayout.style.userSelect, "text", "disposal");
    assert.isFalse(secondFixture.captured.has(1));
    assert.equal(getPref("citationCenterSidebarRatio"), ratio);
  });

  it("keeps loaded cards and a surviving reading anchor when a visible citation disappears", async function () {
    const window = await openCenter();
    const document = window.document;
    const scroller = document.getElementById(
      "citation-center-detail",
    ) as HTMLElement;
    scroller.replaceChildren();
    const container = document.createElement("div");
    container.id = "fixture-items";
    const status = document.createElement("span");
    status.id = "fixture-status";
    const more = document.createElement("button");
    more.id = "fixture-more";
    scroller.append(container, status, more);
    const entries = Array.from({ length: 140 }, (_, i) => ({
      id: `W${i}`,
      value: i,
      temporalStatus: "known" as const,
      libraryStatus: "not-in-library" as const,
    }));
    const model = new CitationResultListModel(entries);
    const render = bindCitationResultList(
      document,
      "fixture",
      model,
      (entry) => ({
        tag: "article",
        namespace: "html",
        properties: { textContent: entry.id },
        styles: { height: "100px" },
      }),
    );
    more.click();
    assert.equal(container.children.length, 100);
    const mutations = new window.MutationObserver(() => {});
    mutations.observe(container, { childList: true, subtree: true });
    render();
    assert.isEmpty(
      mutations.takeRecords(),
      "unchanged cards are not moved or rebuilt",
    );
    mutations.disconnect();
    const survivor = container.children[66] as HTMLElement;
    scroller.scrollTop =
      (container.children[65] as HTMLElement).getBoundingClientRect().top -
      scroller.getBoundingClientRect().top;
    const before =
      survivor.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top;
    model.replaceEntries(entries.filter((entry) => entry.id !== "W65"));
    render();
    assert.equal(container.children.length, 100);
    assert.strictEqual(
      container.querySelector('[data-citation-result-entry-id="W66"]'),
      survivor,
    );
    assert.closeTo(
      survivor.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top,
      before,
      1,
    );
    assert.isAbove(scroller.scrollTop, 5000);
    const retainedTop = scroller.scrollTop;
    more.click();
    assert.closeTo(
      scroller.scrollTop,
      retainedTop,
      1,
      "Load More preserves reading",
    );
    for (const filter of ["not-in-library", "all", "all"] as const) {
      scroller.scrollTop = 1600;
      assert.isAbove(scroller.scrollTop, 1000, "fixture overflows");
      model.setFilter(filter);
      render({ resetReadingPosition: true });
      assert.equal(scroller.scrollTop, 0, "explicit filter starts at top");
      assert.equal(container.children.length, 50, "filter resets loaded batch");
    }
    model.loadNext();
    const reversed = [...entries].reverse();
    model.replaceEntries(reversed);
    render();
    assert.deepEqual(
      [...container.children].map((card) =>
        card.getAttribute("data-citation-result-entry-id"),
      ),
      reversed.slice(0, 100).map((entry) => entry.id),
      "changed order still moves the cards",
    );
  });

  for (const [what, wanted, act, top] of [
    ["a place beyond the first rows", 4000, "nothing", 4000],
    ["it also over a passive render", 4000, "render", 4000],
    ["the top for a filter that a passive render overtakes", 0, "filter", 0],
    ["the top under the line that counts more than 50", 0, "more", 0],
    ["the row that is read under new ones", 0, "new rows", 3200],
  ] as const)
    it(`keeps ${what} while a long list is painted in parts`, async function () {
      const window = await openCenter();
      const document = window.document;
      const scroller = document.getElementById(
        "citation-center-detail",
      ) as HTMLElement;
      scroller.replaceChildren();
      const container = document.createElement("div");
      container.id = "parts-items";
      const status = document.createElement("div");
      status.id = "parts-status";
      const more = document.createElement("button");
      more.id = "parts-more";
      scroller.append(status, container, more);
      const entries = (name: string, length: number) =>
        Array.from({ length }, (_, i) => ({
          id: `${name}${i}`,
          value: i,
          temporalStatus: "known" as const,
          libraryStatus: "not-in-library" as const,
        }));
      const model = new CitationResultListModel(entries("W", 50));
      const waiting: (() => void)[] = [];
      const works: Promise<void>[] = [];
      const done = async () => {
        while (works.length) {
          const work = works.shift()!;
          let ended = false;
          void work.then(() => (ended = true));
          while (!ended) {
            waiting.splice(0).forEach((go) => go());
            await Promise.resolve();
          }
        }
      };
      const place: CitationResultPlace = {
        wanted: { scrollTop: wanted, anchors: [] },
      };
      const render = bindCitationResultList(
        document,
        "parts",
        model,
        (entry) => ({
          tag: "article",
          namespace: "html",
          properties: { textContent: entry.id },
          styles: { height: "100px" },
        }),
        undefined,
        {
          size: 20,
          ticket: () => [],
          yield: () => new Promise((resolve) => waiting.push(resolve)),
          publishable: () => true,
          track: (work) => void works.push(work),
        },
        undefined,
        place,
      );
      assert.equal(container.children.length, 20, "a first part");
      if (act === "filter") {
        await done();
        scroller.scrollTop = 1600;
        model.setFilter("not-in-library");
        render({ resetReadingPosition: true });
      }
      if (act === "new rows") {
        await done();
        scroller.scrollTop = 2000;
        model.replaceEntries([...entries("N", 10), ...entries("W", 50)]);
        render();
        const read = container.querySelector(
          '[data-citation-result-entry-id="W20"]',
        )!;
        assert.closeTo(
          read.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top,
          0,
          1,
          "a first part holds the row that is read",
        );
        // The reader goes on between two parts.
        scroller.scrollTop += 200;
      }
      if (act === "more") {
        await done();
        model.replaceEntries(entries("W", 60));
        model.setFilter("all");
        render({ resetReadingPosition: true });
        await done();
        assert.isAbove(status.getBoundingClientRect().height, 0, "the line");
      } else if (act !== "nothing") render();
      if (wanted)
        assert.isDefined(place.wanted, "the place is still to be reached");
      await done();
      assert.equal(container.children.length, 50);
      // The line that counts stands above the rows now.
      const line =
        act === "new rows" ? status.getBoundingClientRect().height : 0;
      assert.closeTo(scroller.scrollTop, top + line, 1);
      assert.isUndefined(place.wanted);
    });

  it("reuses unchanged sidebar rows with current actions, updates changed rows and follows new ordering", async function () {
    const window = await openCenter();
    type Paper = SidebarPaper & { revision: number };
    let papers: Paper[] = Array.from({ length: 260 }, (_, index) => ({
      key: `remote:id:W${index + 1}`,
      title: `Synthetic paper ${index + 1}`,
      remote: { id: `W${index + 1}`, doi: "" },
      monitored: true,
      unreadCount: 0,
      revision: 1,
    }));
    let selected = papers[0].key;
    let clicked: Paper | undefined;
    const sidebar = new CenterSidebar<Paper>(
      {
        document: window.document,
        closed: false,
        papers: () => papers,
        selectedKey: () => selected,
        openWork: () => undefined,
        monitoredCount: () => papers.length,
        select: (paper) => {
          clicked = paper;
        },
        openInNewWindow: () => {},
        openDestination: () => {},
        nameOpenWork: () => {},
        refreshActionsChanged: () => {},
        ensureFits: () => {},
      },
      "monitored",
    );
    const list = paperRows(window.document);
    /** A long list is painted in batches. */
    const render = () => {
      sidebar.render();
      return whenUnreadViewSettled(window, "center-sidebar");
    };
    const timer = window.performance;
    if (!timer) throw new Error("Native sidebar performance timer unavailable");
    const start = timer.now();
    await render();
    list.getBoundingClientRect();
    const firstRenderMs = Number((timer.now() - start).toFixed(2));
    const originalRows = [...list.children];
    list.scrollTop = 1200;
    const readingPosition = list.scrollTop;
    assert.isAbove(readingPosition, 0);
    await render();
    assert.closeTo(
      list.scrollTop,
      readingPosition,
      0.5,
      "passive redraw does not reveal an offscreen selection",
    );
    sidebar.revealSelectedAtTop();
    await render();
    assert.closeTo(
      list.scrollTop,
      0,
      0.5,
      "explicit navigation still reveals the first selected card with its row",
    );
    const idleStyle = window.getComputedStyle(originalRows[1])!;
    const selectedStyle = window.getComputedStyle(originalRows[0])!;
    assert.equal(
      idleStyle.backgroundImage,
      "none",
      "native button fill is cleared",
    );
    assert.equal(idleStyle.backgroundColor, "rgba(0, 0, 0, 0)");
    assert.equal(selectedStyle.backgroundImage, "none");
    assert.notEqual(
      selectedStyle.backgroundColor,
      idleStyle.backgroundColor,
      "selection fill is visible above the native button theme",
    );
    const originalTitle =
      originalRows[0].querySelector(".cc-paper-title")!.firstChild;
    const mutations = new window.MutationObserver(() => {});
    mutations.observe(list, { childList: true, subtree: true });
    const reusedMs: number[] = [];
    try {
      for (let i = 0; i < 5; i++) {
        papers = papers.map((paper) => ({ ...paper, revision: i + 2 }));
        selected = papers[i + 1].key;
        const start = timer.now();
        await render();
        list.getBoundingClientRect();
        reusedMs.push(Number((timer.now() - start).toFixed(2)));
        assert.isEmpty(
          mutations.takeRecords(),
          "unchanged rows and title children stay in place",
        );
        assert.strictEqual(
          originalRows[0].querySelector(".cc-paper-title")!.firstChild,
          originalTitle,
        );
      }
      assert.equal(originalRows[5].getAttribute("aria-current"), "true");
      (originalRows[0] as HTMLButtonElement).click();
      assert.strictEqual(
        clicked,
        papers[0],
        "the reused listener sees the current paper object",
      );
      papers[0] = {
        ...papers[0],
        title: "<i>Updated fixture</i>",
        unreadCount: 1,
      };
      await render();
      assert.notStrictEqual(list.children[0], originalRows[0]);
      assert.strictEqual(list.children[1], originalRows[1]);
      assert.exists(list.children[0].querySelector("i"));
      assert.equal(
        list.children[0]
          .querySelector(".cc-paper-title")!
          .getAttribute("title"),
        "Updated fixture",
      );
      const label = list.children[0].getAttribute("aria-label")!;
      assert.include(label, "Updated fixture");
      assert.notInclude(label, "<i>");
      assert.include(label, getString("result-unread", { args: { count: 1 } }));
      assert.equal(
        list.children[0].getAttribute("data-citation-center-read-state"),
        "unread",
      );
      papers = [...papers].reverse().slice(0, 258);
      await render();
      assert.deepEqual(
        [...list.children].map((row) =>
          row.getAttribute("data-citation-center-paper-key"),
        ),
        papers.map((paper) => paper.key),
      );
      this.test!.title += ` metrics=${JSON.stringify({ rows: 260, firstRenderMs, reusedMs })}`;
    } finally {
      mutations.disconnect();
      sidebar.dispose();
    }
  });

  it("folds a read row in the middle while keeping rows above still", async function () {
    const window = await openCenter();
    const papers: SidebarPaper[] = ["Above", "Read", "Below"].map(
      (title, index) => ({
        key: `remote:id:W${index + 1}`,
        title,
        remote: { id: `W${index + 1}`, doi: "" },
        monitored: true,
        unreadCount: 1,
      }),
    );
    let selected = papers[1].key;
    const sidebar = new CenterSidebar<SidebarPaper>(
      {
        document: window.document,
        closed: false,
        papers: () => papers,
        selectedKey: () => selected,
        openWork: () => undefined,
        monitoredCount: () => papers.length,
        select: () => {},
        openInNewWindow: () => {},
        openDestination: () => {},
        nameOpenWork: () => {},
        refreshActionsChanged: () => {},
        ensureFits: () => {},
      },
      "unread",
    );
    try {
      const list = window.document.getElementById(
        "citation-center-paper-list",
      )!;
      const row = (key: string) =>
        [...list.querySelectorAll<HTMLElement>(".cc-paper-row")].find(
          (candidate) =>
            candidate.getAttribute("data-citation-center-paper-key") === key,
        );
      sidebar.render();
      papers[1] = { ...papers[1], unreadCount: 0 };
      sidebar.render();
      const above = row(papers[0].key)!;
      const read = row(papers[1].key)!;
      const below = row(papers[2].key)!;
      const aboveTop = above.getBoundingClientRect().top;
      const belowTop = below.getBoundingClientRect().top;
      selected = papers[2].key;
      sidebar.releaseRetained();
      sidebar.render();
      assert.strictEqual(row(papers[0].key), above);
      assert.strictEqual(row(papers[1].key), read);
      assert.strictEqual(row(papers[2].key), below);
      assert.equal(below.getAttribute("aria-current"), "true");
      assert.equal(read.getAttribute("data-citation-center-leaving"), "true");
      assert.equal(
        list.getAttribute("data-citation-center-collapsing"),
        "true",
      );
      const rows = paperRows(window.document);
      const wrapper = read.parentElement as HTMLElement;
      assert.include(wrapper.className, "cc-paper-departure");
      assert.strictEqual(wrapper.parentElement, rows);
      assert.equal(wrapper.style.height, "0px");
      assert.equal(read.style.height, "", "the card keeps its own layout");
      assert.equal(
        window.getComputedStyle(wrapper)?.transitionProperty,
        "height",
      );
      assert.isNotEmpty(read.querySelector(".cc-paper-title")?.textContent);
      assert.notEqual(window.getComputedStyle(read)!.opacity, "0");
      if (!window.matchMedia("(prefers-reduced-motion: reduce)")?.matches)
        assert.include(
          window.getComputedStyle(wrapper)!.transitionDuration,
          "0.3s",
        );
      sidebar.render();
      assert.strictEqual(
        read.parentElement,
        wrapper,
        "a rerender keeps the fold",
      );
      assert.closeTo(above.getBoundingClientRect().top, aboveTop, 1);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 600));
      assert.isUndefined(row(papers[1].key));
      assert.closeTo(above.getBoundingClientRect().top, aboveTop, 1);
      assert.isBelow(below.getBoundingClientRect().top, belowTop - 20);
      assert.isNull(list.getAttribute("data-citation-center-collapsing"));

      // A child opacity transition may bubble before the wrapper's height
      // transition. Only the latter is allowed to finish the departure.
      selected = papers[0].key;
      sidebar.render();
      papers[0] = { ...papers[0], unreadCount: 0 };
      sidebar.render();
      selected = papers[2].key;
      sidebar.releaseRetained();
      sidebar.render();
      const departing = row(papers[0].key)!;
      const secondWrapper = departing.parentElement!;
      const end = (target: Element, propertyName: string) => {
        const event = window.document.createEvent("Event");
        event.initEvent("transitionend", true, true);
        Object.defineProperty(event, "propertyName", { value: propertyName });
        target.dispatchEvent(event);
      };
      end(departing, "opacity");
      assert.strictEqual(departing.parentElement, secondWrapper);
      end(secondWrapper, "height");
      assert.isUndefined(row(papers[0].key));
      assert.isNull(list.getAttribute("data-citation-center-collapsing"));
    } finally {
      sidebar.dispose();
    }
  });

  it("migrates a saved pixel width once after the actual window loads", async function () {
    setPref("citationCenterSidebarRatio", "");
    // Above the header row's floor, so the migrated ratio is the width's.
    setPref("citationCenterSidebarWidth", 600);
    const window = await openCenter();
    const layout = window.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement;
    const splitter = window.document.getElementById(
      "citation-center-splitter",
    )!;
    const width = Number(splitter.getAttribute("aria-valuenow"));
    assert.closeTo(
      Number(getPref("citationCenterSidebarRatio")),
      width / (layout.clientWidth - 8),
      0.001,
    );
    assert.equal(getPref("citationCenterSidebarWidth"), 0);
    disposeCitationCenter();
  });

  it("keeps a just-read card under Unread across a library index rebuild", async function () {
    const item = new Zotero.Item("journalArticle");
    try {
      item.setField("title", "Index rebuild fixture");
      item.setField("DOI", "10.1000/index-rebuild");
      await item.saveTx();
      await recordCitationCoverageSuccess(item, "W123");
      await setPapersMonitored([item], true);
      await recordHistory(runtime, item, {
        seed: "W123",
        read: [],
        unread: ["W790"],
        start: "2026-09-01T00:00:00.000Z",
        at: "2026-09-02T00:00:00.000Z",
      });
      await persistCitationResultCacheWrites([
        {
          checkedAt: getCitationStateItemIndex().get(
            `${item.libraryID}:${item.key}`,
          )!.status.lastCheckedAt,
          seedOpenAlexId: "W123",
          totalCount: 1,
          libraryID: item.libraryID,
          itemKey: item.key,
          itemTitle: item.getDisplayTitle(),
          doi: "10.1000/index-rebuild",
          works: [
            {
              id: "https://openalex.org/W790",
              title: "A work kept under Unread",
              doi: null,
              publication_date: "2026-09-01",
              primary_location: null,
              best_oa_location: null,
            },
          ],
        },
      ]);
      const win = await openCenter(item);
      await whenUnreadViewSettled(win, "center-detail");
      pickResultFilter(win, "new");
      const card = () =>
        win.document.querySelector(
          '[data-citation-result-entry-id="https://openalex.org/W790"]',
        );
      await resultFilterIs(win, "new", card);
      assert.include(card()?.textContent ?? "", getString("action-mark-read"));
      await markCitationRead("W123", "W790", {
        libraryID: item.libraryID,
        key: item.key,
      });
      await whenUnreadViewSettled(win, "center-detail");
      await frame(win);
      assert.include(
        card()?.textContent ?? "",
        getString("action-mark-unread"),
      );
      await rebuildTrackerLibraryIndex();
      await whenUnreadViewSettled(win, "center-detail");
      await frame(win);
      assert.include(
        card()?.textContent ?? "",
        getString("action-mark-unread"),
        "an index rebuild preserves the read card",
      );
    } finally {
      disposeCitationCenter();
      if (item.id) {
        await setPapersMonitored([item], false);
        await item.eraseTx();
      }
    }
  });

  it("keeps three windows independent, two on items of the same DOI, across sidebar navigation and reopen", async function () {
    const a = new Zotero.Item("journalArticle");
    const c = new Zotero.Item("journalArticle");
    const windows: Window[] = [];
    const ownedWindows = new Set<Window>();
    const classifiers = new Map<Window, () => void>();
    // Native progress windows also emit domwindowopened. Count only this
    // feature's loaded document, retaining identities after window closure.
    const classify = (window: Window) => {
      if (
        !window.closed &&
        window.document.documentURI === windowAddress("citationCenter")
      ) {
        ownedWindows.add(window);
        const listener = classifiers.get(window);
        if (listener) window.removeEventListener("load", listener);
        classifiers.delete(window);
      }
    };
    const centerWindows = () => {
      for (const window of windows) classify(window);
      return windows.filter((window) => ownedWindows.has(window));
    };
    let notification: Zotero.ProgressWindow | undefined;
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const window = subject as Window;
        windows.push(window);
        const loaded = () => classify(window);
        classifiers.set(window, loaded);
        window.addEventListener("load", loaded);
        classify(window);
      },
    };
    Services.ww.registerNotification(observer);
    const windowLog = () =>
      JSON.stringify(
        windows.map((window, index) => ({
          index,
          closed: window.closed,
          url: window.closed ? "closed" : window.document.documentURI,
          title: window.closed ? "closed" : window.document.title,
          paper: window.closed
            ? "closed"
            : window.document.documentElement?.getAttribute(
                "data-citation-selected-key",
              ),
        })),
      );
    try {
      for (const [item, title] of [
        [a, "Window fixture A"],
        [c, "Window fixture C"],
      ] as const) {
        item.setField("title", title);
        item.setField("DOI", "10.1000/window-fixture");
        await item.saveTx();
        await recordCitationCoverageSuccess(item, "W123");
      }
      await setPapersMonitored([a, c], true);
      for (const [item, unread] of [
        [a, ["W789"]],
        [c, ["W789", "W900"]],
      ] as const)
        await recordHistory(runtime, item, {
          seed: "W123",
          read: ["W456"],
          unread,
          start: "2026-09-01T00:00:00.000Z",
          at: "2026-09-02T00:00:00.000Z",
        });
      await persistCitationResultCacheWrites(
        [a, c].map((item) => ({
          checkedAt: getCitationStateItemIndex().get(
            `${item.libraryID}:${item.key}`,
          )!.status.lastCheckedAt,
          seedOpenAlexId: "W123",
          totalCount: item === c ? 3 : 2,
          libraryID: item.libraryID,
          itemKey: item.key,
          itemTitle: item.getDisplayTitle(),
          doi: "10.1000/window-fixture",
          // Of W789 nothing is known but that it cites A.
          works: (item === c ? ["W456", "W789", "W900"] : ["W456"]).map(
            (id) => ({
              id: `https://openalex.org/${id}`,
              title: id,
              doi: null,
              publication_date: "2026-09-01",
              primary_location: null,
              best_oa_location: null,
            }),
          ),
        })),
      );
      // Each in a window of its own, as Open in New Window gives it.
      const opened: Window[] = [];
      for (const options of [
        {},
        {
          focusedItem: a,
          newWindow: true,
          sidebarFilter: "monitored" as const,
        },
        { focusedItem: c, unread: true, newWindow: true },
      ]) {
        await showCitationCenter(options);
        opened.push(centerWindows().at(-1)!);
        await frame(opened.at(-1)!);
      }
      const [overview, wa, wc] = opened;
      assert.lengthOf(new Set(opened), 3);
      assert.lengthOf(centerWindows(), 3, windowLog());
      /** An entry goes to the window that was used last. */
      const use = async (window: Window) => {
        window.focus();
        for (let n = 0; n < 100 && !window.document.hasFocus(); n++)
          await frame(window);
        assert.isTrue(window.document.hasFocus(), "the window is in front");
      };
      assert.equal(
        wc.document
          .getElementById("citation-center-filter-unread")
          ?.getAttribute("aria-pressed"),
        "true",
        "a paper-specific unread entry opens the left Unread list",
      );
      assert.equal(
        wa.document
          .getElementById("citation-center-filter-all")
          ?.getAttribute("aria-pressed"),
        "true",
        "Open in New Window keeps All even for a paper with unread citations",
      );
      await resultFilterIs(wc, "new");
      assert.equal(overview.document.title, getString("citation-center-title"));
      assert.equal(wa.document.title, getString("citation-center-title"));
      assert.equal(
        overview.getComputedStyle(
          overview.document.getElementById("citation-center-filter-all")!,
        )?.borderRadius,
        "4px",
        "shared stylesheet applied to the chrome-hosted window",
      );
      assert.exists(
        overview.document.getElementById("citation-center-refresh-all"),
      );
      // Refresh All is offered in paper windows too since 2026-09-23.
      assert.exists(wa.document.getElementById("citation-center-refresh-all"));
      assert.exists(wc.document.getElementById("citation-center-refresh-all"));
      assert.isFalse(
        isCitationNotificationCovered({
          libraryID: a.libraryID,
          key: a.key,
          workIds: ["W999"],
        }),
      );
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${a.libraryID}:${a.key}`,
      );
      assert.equal(
        wc.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${c.libraryID}:${c.key}`,
      );
      assert.notEqual(
        (wa.document.querySelector("aside") as HTMLElement).style.display,
        "none",
      );
      assert.isFalse(
        (wa.document.getElementById("citation-center-splitter") as HTMLElement)
          .hidden,
      );
      const stableRow = wa.document.querySelector(
        `[data-citation-center-paper-key="${a.libraryID}:${a.key}"]`,
      );
      const checkAll = wa.document.getElementById(
        "citation-center-refresh-all",
      )!;
      checkAll.setAttribute("aria-label", "fixture stale action");
      notifyCitationUiChanged({
        kind: "check-status",
        targets: [{ libraryID: a.libraryID, key: a.key }],
      });
      await frame(wa);
      assert.equal(
        checkAll.getAttribute("aria-label"),
        getString("citation-center-refresh-all"),
      );
      assert.strictEqual(
        wa.document.querySelector(
          `[data-citation-center-paper-key="${a.libraryID}:${a.key}"]`,
        ),
        stableRow,
        "check-status updates actions without rebuilding unchanged sidebar rows",
      );
      const countBeforeSidebarClick = centerWindows().length;
      const rawCountBeforeProgress = windows.length;
      notification = new Zotero.ProgressWindow({
        window: overview,
        closeOnClick: true,
      });
      notification.changeHeadline("Multi-window counting fixture");
      notification.show();
      const progressDeadline = Date.now() + 3000;
      while (
        !windows.some(
          (window) =>
            !window.closed &&
            window.document.documentURI ===
              "chrome://zotero/content/progressWindow.xhtml",
        ) &&
        Date.now() < progressDeadline
      )
        await frame(wa);
      assert.isAbove(
        windows.length,
        rawCountBeforeProgress,
        "a real unrelated progress window is observed",
      );
      assert.equal(
        centerWindows().length,
        countBeforeSidebarClick,
        "progress windows do not count as Zotero Craft windows",
      );
      // The right pane's button row stays fixed above the scrolling detail
      // (doc/archive/CENTER_MERGE_PLAN.md, "Right pane"); Mark All as Read is gone.
      const toolbar = wa.document.getElementById(
        "citation-center-detail-toolbar",
      )!;
      const detailMain = wa.document.getElementById("citation-center-detail")!;
      assert.isAtMost(
        toolbar.getBoundingClientRect().bottom,
        detailMain.getBoundingClientRect().top + 1,
        "the button row sits above the scrolling detail",
      );
      // Rule 9: the switches lead the toolbar.
      assert.exists(
        toolbar.querySelector(
          ".cc-detail-toolbar > [data-toolbar-group]:first-child [data-center-display]",
        ),
      );
      const choice = resultFilterControl(
        wa,
      ) as import("../src/modules/windowDropdown").WindowDropdown;
      assert.exists(choice);
      const popup = choice.querySelector("menupopup")!;
      const year = toolbar.querySelector(
        'menulist[data-map-year="true"]',
      ) as XULMenuListElement;
      assert.exists(year, "year trial uses a native menulist");
      assert.equal(
        year.namespaceURI,
        "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul",
      );
      const previousYear = year.value;
      try {
        year.value = "5";
        assert.equal(year.selectedItem?.getAttribute("value"), "5");
        assert.equal(
          year.label,
          getString("map-year-recent", { args: { count: 5 } }),
        );
        year.value = "all";
        assert.equal(year.label, getString("map-year-all"));
      } finally {
        year.value = previousYear;
      }

      const original = choice.value;
      const alternate = Array.from(popup.children).find(
        (item) => item.getAttribute("value") !== original,
      )!;
      const value = alternate.getAttribute("value")!;
      const label = alternate.getAttribute("label")!;
      try {
        choice.value = value;
        assert.strictEqual(choice.selectedItem, alternate);
        choice.setOptionLabel(value, "Renamed view (12)");
        assert.equal(choice.label, "Renamed view (12)");
        choice.value = value;
        assert.strictEqual(choice.selectedItem, alternate);
        choice.setOptionHidden(original, true);
        assert.equal(
          popup
            .querySelector('[value="' + original + '"]')!
            .getAttribute("hidden"),
          "true",
        );
      } finally {
        choice.setOptionHidden(original, false);
        choice.setOptionLabel(value, label);
        choice.value = original;
      }
      assert.isNull(toolbar.querySelector("[data-center-map]"));
      assert.exists(toolbar.querySelector("#citation-center-refresh-selected"));
      assert.isNull(
        wa.document.getElementById("citation-center-mark-all-read"),
      );
      assert.isNull(
        wa.document.querySelector(".cc-detail-info"),
        "no block of the open work over the list (rule 9)",
      );
      pickResultFilter(wa, "all");
      assert.equal(
        resultFilterControl(wa).getAttribute("data-filter-active"),
        "false",
        "All Citations is not a narrowing choice",
      );
      pickResultFilter(wa, "new");
      const cardA = () =>
        wa.document.querySelector(
          '[data-citation-result-entry-id="https://openalex.org/W789"]',
        );
      await resultFilterIs(wa, "new", cardA);
      const cardPage = () =>
        [...cardA()!.querySelectorAll("button")].find(
          (button) => button.dataset.cardAction === "openalex",
        )!;
      assert.equal(
        cardA()?.querySelector(".cc-card-meta > :last-child")?.textContent,
        "W789",
      );
      assert.include(
        cardA()?.textContent || "",
        getString("result-untitled-work"),
        "an alert of which only the work is known has a card",
      );
      // Under Unread, marking the selected paper's last unread citation
      // read keeps its row in place, reading as read, until the user
      // navigates (user decision 2026-09-24); the chip count updates.
      const unreadChip = wa.document.getElementById(
        "citation-center-filter-unread",
      ) as HTMLButtonElement;
      unreadChip.click();
      await frame(wa);
      const rowA = () =>
        wa.document.querySelector(
          `[data-citation-center-paper-key="${a.libraryID}:${a.key}"]`,
        );
      assert.exists(rowA(), "A is listed under Unread while unread");
      const markReadButton = [
        ...wa.document.querySelectorAll(".cc-card-actions button"),
      ].find((button) =>
        button.textContent?.includes(getString("action-mark-read")),
      );
      assert.equal(
        markReadButton?.textContent,
        getString("action-mark-read"),
        "the action has a stable label without a changing count",
      );
      assert.equal(
        markReadButton?.getAttribute("title"),
        getString("action-mark-read-scope"),
        "the tooltip explains the action's cross-paper scope",
      );
      const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
      for (const [locale, parts] of Object.entries({
        "en-US": ["for every paper it cites", "your other computers"],
        "zh-CN": ["对它引用的每篇文献都有效", "您的其他电脑"],
      })) {
        const text = await IOUtils.readUTF8(
          PathUtils.join(
            profile.parent!.parent!.path,
            ...["build", "addon", "locale", locale],
            `${config.addonRef}-addon.ftl`,
          ),
        );
        for (const id of ["action-mark-read-scope", "action-mark-unread-scope"])
          for (const part of parts)
            assert.include(
              new RegExp(`${id} =(.*(?:\\n .*)*)`).exec(text)?.[1],
              part,
              "the mark holds for every cited paper and is synchronized",
            );
      }
      assert.equal(
        markReadButton?.getAttribute("data-citation-read-action"),
        "read",
      );
      assert.equal(
        wa.getComputedStyle(markReadButton!)?.backgroundColor,
        wa.getComputedStyle(cardPage())?.backgroundColor,
        "Mark as Read is as quiet as the button beside it",
      );
      assert.equal(
        cardA()!.querySelector(".cc-card-status .cc-state")?.textContent,
        getString("result-unread-label"),
      );
      await markCitationRead("W123", "W789", {
        libraryID: a.libraryID,
        key: a.key,
      });
      await frame(wa);
      assert.exists(
        cardA(),
        "the acknowledged card without facts stays until navigation",
      );
      assert.notInclude(cardA()!.textContent!, getString("action-mark-read"));
      assert.include(cardA()!.textContent!, getString("action-mark-unread"));
      assert.equal(
        cardA()!.querySelector(".cc-card-status .cc-state")?.textContent,
        getString("result-read-label"),
      );
      assert.include(resultFilterControl(wa).textContent!, "(0)");
      const markUnreadButton = [...cardA()!.querySelectorAll("button")].find(
        (button) => button.textContent === getString("action-mark-unread"),
      ) as HTMLButtonElement;
      assert.equal(
        markUnreadButton.getAttribute("data-citation-read-action"),
        "unread",
      );
      assert.equal(
        wa.getComputedStyle(markUnreadButton)?.backgroundColor,
        wa.getComputedStyle(cardPage())?.backgroundColor,
      );
      markUnreadButton.click();
      for (let attempt = 0; attempt < 20; attempt++) {
        if (
          getCitationStateItemIndex().get(`${a.libraryID}:${a.key}`)?.status
            .unreadCount === 1
        )
          break;
        await frame(wa);
      }
      await frame(wa);
      assert.include(cardA()!.textContent!, getString("action-mark-read"));
      assert.notInclude(cardA()!.textContent!, getString("action-mark-unread"));
      assert.include(resultFilterControl(wa).textContent!, "(1)");
      assert.equal(
        rowA()?.getAttribute("data-citation-center-read-state"),
        "unread",
      );
      await markCitationRead("W123", "W789", {
        libraryID: a.libraryID,
        key: a.key,
      });
      await frame(wa);
      // A changed header rebuilds the detail model; transient retention must
      // survive this rerender, but must not survive navigation to another paper.
      a.setField("title", "Renamed window fixture A");
      await a.saveTx();
      notifyCitationUiChanged({ kind: "library-items" });
      await frame(wa);
      assert.include(
        wa.document
          .querySelector(".cc-detail-toolbar")!
          .getAttribute("aria-label")!,
        "Renamed window fixture A",
      );
      assert.exists(cardA(), "a detail rebuild preserves the read card");
      assert.equal(
        rowA()?.getAttribute("data-citation-center-read-state"),
        "read",
        "the marked paper stays listed under Unread, reading as read",
      );
      assert.equal(
        unreadChip.textContent,
        `${getString("result-filter-new")} 1`,
        "only C's unrelated unread citation remains",
      );
      assert.equal(
        getCitationStateItemIndex().get(`${c.libraryID}:${c.key}`)?.status
          .unreadCount,
        1,
      );
      assert.deepEqual(await unreadWorks(runtime, c), ["W900"]);
      const rowC = wa.document.querySelector(
        `[data-citation-center-paper-key="${c.libraryID}:${c.key}"]`,
      ) as HTMLButtonElement;
      rowC.click();
      assert.isNull(
        wa.document.querySelector(
          "#citation-center-detail :is([data-citation-result-entry-id], [data-citation-read-action])",
        ),
        "old writable detail must leave before the new paper's async render",
      );
      assert.equal(rowC.getAttribute("aria-current"), "true");
      assert.equal(rowA()?.getAttribute("aria-current"), "false");
      assert.equal(
        rowA()?.getAttribute("data-citation-center-leaving"),
        "true",
        "the read row closes after the next row is selected",
      );
      await new Promise<void>((resolve) => wa.setTimeout(resolve, 600));
      assert.isNull(rowA(), "navigating away finishes removing the read row");
      assert.equal(
        centerWindows().length,
        countBeforeSidebarClick,
        windowLog(),
      );
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${c.libraryID}:${c.key}`,
      );
      // Sidebar navigation must not retitle the window: the native title bar
      // shows the fixed product name, not the selected paper.
      assert.equal(wa.document.title, getString("citation-center-title"));
      const pressedSidebarFilter = (window: Window) =>
        window.document.querySelector(
          '.cc-sidebar-filters [aria-pressed="true"]',
        )?.id;
      const sourceSidebarFilter = pressedSidebarFilter(wa);
      assert.isString(sourceSidebarFilter);
      const row = wa.document.querySelector(
        `[data-citation-center-paper-key="${c.libraryID}:${c.key}"]`,
      )!;
      row.dispatchEvent(new wa.MouseEvent("contextmenu", { bubbles: true }));
      const openNew = wa.document.getElementById(
        "zotero-craft-location-popup",
      )?.firstElementChild;
      assert.exists(openNew);
      openNew!.dispatchEvent(new wa.Event("command"));
      await frame(wa);
      const independent = centerWindows().at(-1)!;
      await frame(independent);
      assert.equal(
        centerWindows().length,
        countBeforeSidebarClick + 1,
        windowLog(),
      );
      assert.notEqual(independent, wa);
      assert.notEqual(independent, wc);
      assert.equal(
        pressedSidebarFilter(independent),
        sourceSidebarFilter,
        "the new window opens with the source window's sidebar filter",
      );
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${c.libraryID}:${c.key}`,
      );
      independent.close();
      // A newer sidebar action wins over an unread request made just before.
      await use(wa);
      const pendingUnread = showCitationCenter({
        focusedItem: a,
        unread: true,
      });
      (
        wa.document.querySelector(
          `[data-citation-center-paper-key="${c.libraryID}:${c.key}"]`,
        ) as HTMLButtonElement
      ).click();
      await pendingUnread;
      await frame(wa);
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${c.libraryID}:${c.key}`,
        "queued unread cannot replace a later sidebar selection",
      );
      await showCitationCenter({ focusedItem: a, unread: true });
      await frame(wa);
      assert.equal(
        pressedSidebarFilter(wa),
        "citation-center-filter-unread",
        "reusing a window for unread also switches the left list",
      );
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${a.libraryID}:${a.key}`,
      );
      // Explicit unread overrides A's saved All filter after switching back.
      await resultFilterIs(wa, "new");
      assert.equal(
        resultFilterControl(wa).getAttribute("data-filter-active"),
        "true",
        "a narrowing filter shows as pressed",
      );

      // Delay cancelled consumers to exercise cleanup after a newer refresh starts.
      const originalRun = CitationViewChecks.prototype.run;
      const pendingLoads: Array<{
        fail: (error: Error) => void;
        progress: (value: {
          page: number;
          loaded: number;
          total: number;
        }) => void;
      }> = [];
      CitationViewChecks.prototype.run = function (_key, _execute, progress) {
        return new Promise((_resolve, reject) =>
          pendingLoads.push({ fail: reject, progress }),
        );
      };
      try {
        (
          wa.document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLButtonElement
        ).click();
        assert.lengthOf(pendingLoads, 1);
        (
          wa.document.querySelector(
            `[data-citation-center-paper-key="${c.libraryID}:${c.key}"]`,
          ) as HTMLButtonElement
        ).click();
        await frame(wa);
        (
          wa.document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLButtonElement
        ).click();
        assert.lengthOf(pendingLoads, 2);
        pendingLoads[1].progress({ page: 2, loaded: 123, total: 456 });
        pendingLoads[0].fail(new OpenAlexRequestCancelledError());
        pendingLoads[0].progress({
          page: 9,
          loaded: 999,
          total: 999,
        });
        await frame(wa);
        assert.equal(
          (
            wa.document.getElementById(
              "citation-center-detail-progress",
            ) as HTMLElement
          ).style.display,
          "grid",
          "old cleanup must not hide C's progress",
        );
        assert.include(
          wa.document.getElementById("citation-center-detail-progress-text")!
            .textContent,
          "123",
          "C's paging numbers are shown",
        );
        assert.notInclude(
          wa.document.getElementById("citation-center-detail-progress-text")!
            .textContent,
          "999",
        );
        await showCitationCenter({ focusedItem: c, newWindow: true });
        const closing = windows[windows.length - 1];
        await frame(closing);
        (
          closing.document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLButtonElement
        ).click();
        assert.lengthOf(pendingLoads, 3);
        const closingDocument = closing.document;
        closing.close();
        // Native close schedules normal teardown; measure only callbacks arriving
        // after that lifecycle has finished, not the teardown's own DOM cleanup.
        await frame(wa);
        assert.isTrue(closing.closed);
        const originalGetElement = closingDocument.getElementById;
        let queriesAfterClose = 0;
        closingDocument.getElementById = function (id) {
          queriesAfterClose++;
          return originalGetElement.call(this, id);
        };
        try {
          pendingLoads[2].progress({
            page: 1,
            loaded: 1,
            total: 2,
          });
          pendingLoads[2].fail(new OpenAlexRequestCancelledError());
          await frame(wa);
          assert.equal(
            queriesAfterClose,
            0,
            "late callbacks must not touch a closed document",
          );
          assert.equal(
            (
              wa.document.getElementById(
                "citation-center-detail-progress",
              ) as HTMLElement
            ).style.display,
            "grid",
            "closing another window cannot clear this refresh",
          );
        } finally {
          closingDocument.getElementById = originalGetElement;
        }
        pendingLoads[1].fail(new OpenAlexRequestCancelledError());
        await frame(wa);
        assert.equal(
          (
            wa.document.getElementById(
              "citation-center-detail-progress",
            ) as HTMLElement
          ).style.display,
          "none",
        );
      } finally {
        pendingLoads.forEach((pending) =>
          pending.fail(new OpenAlexRequestCancelledError()),
        );
        CitationViewChecks.prototype.run = originalRun;
      }
      const select = async (item: Zotero.Item) => {
        (
          overview.document.querySelector(
            `[data-citation-center-paper-key="${item.libraryID}:${item.key}"]`,
          ) as HTMLButtonElement
        ).click();
        await frame(overview);
      };
      await select(a);
      await select(c);
      await select(a);
      assert.equal(
        overview.document.documentElement?.getAttribute(
          "data-citation-selected-key",
        ),
        `${a.libraryID}:${a.key}`,
      );
      for (const window of [overview, wa, wc]) {
        assert.isNull(
          window.document.getElementById("citation-center-navigation"),
        );
        assert.isNull(window.document.getElementById("citation-center-back"));
        assert.isNull(
          window.document.getElementById("citation-center-forward"),
        );
        assert.isNull(
          window.document.getElementById("citation-center-open-separate"),
        );
        const layout = window.document.getElementById(
          "citation-center-layout",
        )!;
        const sidebar = layout.querySelector("aside")!;
        assert.closeTo(
          sidebar.getBoundingClientRect().top,
          layout.getBoundingClientRect().top,
          1,
        );
        assert.exists(
          window.document.getElementById("citation-center-projection-status"),
        );
      }
      const status = overview.document.getElementById(
        "citation-center-projection-status",
      )! as HTMLElement;
      const originalTitle = a.getDisplayTitle;
      const waitFor = async (predicate: () => boolean, what: string) => {
        const deadline = Date.now() + 3000;
        while (!predicate() && Date.now() < deadline)
          await new Promise<void>((resolve) =>
            overview.setTimeout(resolve, 20),
          );
        assert.isTrue(predicate(), what);
      };
      try {
        a.getDisplayTitle = () => {
          throw new Error("Injected sidebar rendering failure");
        };
        // The list is built anew only for another state: here a further check.
        await runtime.recordCheck({
          ...{ paper: itemPath(c), seed: "W123" },
          ...{ at: "2026-09-03T00:00:00.000Z", complete: true, totalCount: 3 },
          works: [{ id: "W456" }, { id: "W789" }, { id: "W900" }],
        });
        await waitFor(
          () => status.style.display === "block",
          "the failure of the list is shown",
        );
        assert.isAbove(status.getBoundingClientRect().height, 0);
        assert.isAtLeast(
          overview.document.querySelector("aside")!.getBoundingClientRect().top,
          status.getBoundingClientRect().bottom - 1,
        );
      } finally {
        a.getDisplayTitle = originalTitle;
      }
      (status.querySelector("button") as HTMLButtonElement).click();
      await waitFor(
        () => status.style.display === "none",
        "Retry takes the failure away",
      );
      assert.closeTo(
        overview.document.querySelector("aside")!.getBoundingClientRect().top,
        overview.document
          .getElementById("citation-center-layout")!
          .getBoundingClientRect().top,
        1,
      );

      const openWindows = () =>
        centerWindows().filter((window) => !window.closed);
      await use(overview);
      await use(wa);
      await showCitationCenter({ focusedItem: a });
      await frame(wa);
      assert.equal(
        wa.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${a.libraryID}:${a.key}`,
      );
      assert.sameMembers(openWindows(), [overview, wa, wc], windowLog());
      await select(c);
      wa.close();
      await showCitationCenter({ focusedItem: a });
      await waitFor(
        () =>
          overview.document.documentElement?.getAttribute(
            "data-citation-selected-key",
          ) === `${a.libraryID}:${a.key}`,
        "the window used before shows the paper",
      );
      assert.sameMembers(openWindows(), [overview, wc], windowLog());
      assert.equal(
        wc.document.documentElement?.getAttribute("data-citation-selected-key"),
        `${c.libraryID}:${c.key}`,
      );

      // A new window gives the list the share that the user has set in another one.
      overview.restore();
      overview.resizeTo(1100, 780);
      await frame(overview);
      const splitter = overview.document.getElementById(
        "citation-center-splitter",
      )!;
      splitter.dispatchEvent(
        new overview.KeyboardEvent("keydown", { key: "ArrowRight" }),
      );
      await showCitationCenter({ focusedItem: a, newWindow: true });
      const paper = centerWindows().at(-1)!;
      await frame(paper);
      const share = (window: Window) =>
        Number(
          window.document
            .getElementById("citation-center-splitter")!
            .getAttribute("aria-valuenow"),
        ) /
        window.document.getElementById("citation-center-layout")!.clientWidth;
      assert.approximately(share(paper), share(overview), 0.01);
      // Every window is alike: that of a comparison window counts for the next one.
      const divider = paper.document.getElementById(
        "citation-center-splitter",
      )!;
      for (let step = 0; step < 8; step++)
        divider.dispatchEvent(
          new paper.KeyboardEvent("keydown", { key: "ArrowRight" }),
        );
      // On a small screen the widest list ends it before the eighth step.
      assert.isAbove(share(paper), share(overview) + 0.02, "another share");
      await showCitationCenter({ focusedItem: a, newWindow: true });
      const next = centerWindows().at(-1)!;
      await frame(next);
      assert.approximately(share(next), share(paper), 0.01);
      next.close();
      paper.close();
      await frame(overview);
      assert.sameMembers(openWindows(), [overview, wc], windowLog());
    } finally {
      notification?.close();
      Services.ww.unregisterNotification(observer);
      for (const [window, listener] of classifiers)
        if (!window.closed) window.removeEventListener("load", listener);
      classifiers.clear();
      disposeCitationCenter();
      await setPapersMonitored(
        [a, c].filter((item) => Boolean(item.id)),
        false,
      );
      for (const item of [a, c]) if (item.id) await item.eraseTx();
    }
  });
});
