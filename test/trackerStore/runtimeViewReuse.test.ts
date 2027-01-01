import { assert } from "chai";
import { config } from "../../package.json";
import { getString } from "../../src/utils/locale";
import {
  clearCitationCheckDiagnostic,
  getCitationCheckDiagnostic,
  recordCitationCheckAttempt,
  recordCitationCheckCompletion,
} from "../../src/modules/citationCheckDiagnostics";
import { formatCitationStatusTooltip } from "../../src/modules/citationPresentation";
import {
  openAlexErrorMessage,
  OpenAlexRequestError,
} from "../../src/modules/openalex";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import {
  automaticCheckTargetId,
  recordAutomaticCheckFailure,
  serializeAutomaticCheckRecoveryState,
} from "../../src/modules/automaticCheckRecovery";
import {
  scheduleAutomaticHealthProbe,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import {
  CenterSidebar,
  type SidebarPaper,
} from "../../src/modules/centerSidebar";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import {
  getCitationAvailability,
  recordCitationCoverageSuccess,
  recordCitationCoverageUnavailable,
} from "../../src/modules/citationCoverageState";
import {
  citationStateItemIdentity,
  getCitationStateItemIndex,
} from "../../src/modules/citationState";
import {
  citationUiRefreshPlan,
  subscribeToReliableCitationUiChanges,
} from "../../src/modules/citationUiInvalidation";
import { refreshCitationFromView } from "../../src/modules/citationViewChecks";
import { getPaperUnreadCitationAction } from "../../src/modules/citationUnreadActions";
import { askAvailability } from "../../src/modules/availabilityQuestion";
import {
  fetchItemCitationCheck,
  recheckItemCitationAvailability,
} from "../../src/modules/doi";
import { isPaperEffectivelyMonitored } from "../../src/modules/effectiveMonitoring";
import {
  initializeCollectionMonitoringObserver,
  disposeCollectionMonitoringObserver,
} from "../../src/modules/collectionMonitoringObserver";
import {
  startMonitoringProjection,
  stopMonitoringProjection,
} from "../../src/modules/monitoringProjection";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  setUnreadPublicationBatchHook,
  subscribeTrackerAvailability,
  trackerSummaryState,
  trackerCollectionPath,
  trackerItemPath,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import {
  citationStatusData,
  refreshTrackingColumn,
  refreshTrackingColumnTargets,
  registerTrackingColumn,
  unregisterTrackingColumn,
} from "../../src/modules/trackingColumn";
import { check, LOW_WRITER } from "../trackerStoreFixtures";
import { pluginInstance } from "../pluginInstance";
import { assertRejects } from "../assertRejects";
import {
  assertFresh,
  assertView,
  citingWork,
  cleanupRuntime,
  deferred,
  emptyFixture,
  fakeCitingService,
  openCenter,
  pause,
  running,
  settledValue,
  until,
} from "./fixtures";
import { dated, day, supported } from "./records";

const rowSelector = "[data-citation-center-paper-key]";
const titleSelector = "[data-citation-center-paper-title]";
const identity = (item: Zotero.Item) =>
  citationStateItemIdentity(item.libraryID, item.key);
const path = (item: Zotero.Item) => trackerItemPath(item.libraryID, item.key)!;
const doi = (item: Zotero.Item) => String(item.getField("DOI"));
const unreadLabel = (count: number) =>
  getString("result-unread", { args: { count } });

function sidebarList(win: Window) {
  return win.document.getElementById("citation-center-paper-list")!;
}

function paperRow(win: Window, item: Zotero.Item) {
  return sidebarList(win).querySelector(
    `[data-citation-center-paper-key="${identity(item)}"]`,
  );
}

const paperInfoButton = (win: Window) =>
  win.document.getElementById(
    "citation-center-paper-info-button",
  ) as HTMLButtonElement;

/** What Paper Info, already open, says and where its two links lead. */
async function cardSays(
  win: Window,
  what: string,
  expected: { cited?: string; dates?: number; links: (string | undefined)[] },
): Promise<void> {
  const card = win.document.getElementById(
    "citation-center-paper-info",
  ) as HTMLElement;
  const cited = () =>
    [...card.querySelectorAll(".map-figure")].find(
      (figure) =>
        figure.lastElementChild!.textContent ===
        getString("map-figure-cited-by"),
    )?.firstElementChild!.textContent;
  const launch = Zotero.launchURL;
  const links = () =>
    ["official", "openalex"].map((name) => {
      let url: string | undefined;
      Zotero.launchURL = (one: string) => void (url = one);
      try {
        card
          .querySelector<HTMLElement>(`[data-map-focus-action="${name}"]`)
          ?.click();
      } finally {
        Zotero.launchURL = launch;
      }
      return url;
    });
  const said = () => ({
    open: !card.hidden,
    cited: cited(),
    ...(expected.dates === undefined
      ? {}
      : { dates: card.querySelectorAll(".map-card-date").length }),
    links: links(),
  });
  const wanted = { open: true, ...expected };
  await until(
    () => JSON.stringify(said()) === JSON.stringify(wanted),
    "",
  ).catch(() => assert.deepEqual<object>(said(), wanted, what));
}

describe("tracker store view reuse", function () {
  this.timeout(45000);
  const items: Zotero.Item[] = [];
  const collections: Zotero.Collection[] = [];
  const globals = globalThis as unknown as Record<string, unknown>;
  const pref = (key: string) => config.prefsPrefix + "." + key;
  let restore: () => void;

  beforeEach(function () {
    const previousAddon = globals.addon;
    const previousToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
    const preferences = [
      "checkMode",
      "autoCheckIntervalHours",
      "autoCheckRecoveryState",
      "autoCheckPause",
    ];
    const previous = preferences.map((key) =>
      Services.prefs.prefHasUserValue(pref(key))
        ? Zotero.Prefs.get(pref(key), true)
        : undefined,
    );
    Zotero.Prefs.set(pref("checkMode"), "manual", true);
    const request = Zotero.HTTP.request;
    Zotero.HTTP.request = (async () => {
      throw new Error("Unexpected network request in view reuse tests");
    }) as typeof request;
    restore = () => {
      Zotero.HTTP.request = request;
      preferences.forEach((key, index) => {
        const value = previous[index];
        if (value === undefined) Zotero.Prefs.clear(pref(key), true);
        else Zotero.Prefs.set(pref(key), value, true);
      });
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
    };
  });

  afterEach(async function () {
    try {
      disposeCitationCenter();
      stopMonitoringProjection();
      await disposeCollectionMonitoringObserver();
      disposeLocalCitationLibraryIndex();
      await cleanupRuntime();
    } finally {
      try {
        for (const collection of collections.splice(0))
          await collection.eraseTx();
        for (const item of items.splice(0)) await item.eraseTx();
      } finally {
        restore();
      }
    }
  });

  async function paper(title: string) {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = Zotero.Libraries.userLibraryID;
    item.setField("title", title);
    item.setField("DOI", `10.1000/reuse-${items.length}`);
    await item.saveTx();
    items.push(item);
    return item;
  }

  async function newCollection(name: string) {
    const collection = new Zotero.Collection({
      libraryID: Zotero.Libraries.userLibraryID,
      name,
    });
    await collection.saveTx();
    collections.push(collection);
    return collection;
  }

  it("keeps unchanged sidebar rows in place through supersession, removal, a marker and middle insertion", async function () {
    const win = Zotero.getMainWindow();
    const doc = win.document;
    const html = "http://www.w3.org/1999/xhtml";
    const container = doc.createElementNS(html, "div");
    const list = doc.createElementNS(html, "div");
    list.id = "citation-center-paper-list";
    container.append(list);
    for (const filter of ["all", "unread"]) {
      const button = doc.createElementNS(html, "button");
      button.id = "citation-center-filter-" + filter;
      container.append(button);
    }
    const papers: SidebarPaper[] = [];
    for (let i = 0; i < 105; i++) {
      const item = await paper("Sidebar paper " + i);
      papers.push({
        key: identity(item),
        title: item.getDisplayTitle(),
        item,
        monitored: true,
        unreadCount: 0,
      });
    }
    const newcomer = await paper("Middle insertion");
    let availability: "current" | "updating" = "current";
    const sidebar = new CenterSidebar(
      {
        document: doc,
        closed: false,
        papers: () => papers,
        selectedKey: () => papers[1].key,
        openWork: () => ({ paper: papers[1] }),
        monitoredCount: () => papers.length,
        select() {},
        openInNewWindow() {},
        openDestination() {},
        nameOpenWork() {},
        refreshActionsChanged() {},
        ensureFits() {},
        unreadAvailability: () => availability,
      },
      "monitored",
    );
    const rows = () => [...list.querySelectorAll(rowSelector)];
    const rowKey = (row: Element) =>
      row.getAttribute("data-citation-center-paper-key")!;
    const order = () => rows().map(rowKey);
    const expectedOrder = () => papers.map(({ key }) => key);
    const settled = () => whenUnreadViewSettled(win, "center-sidebar");
    const original = new Map<string, Element>();
    const moved = new Set<Node>();
    const duplicates = new Set<string>();
    const inspectDuplicates = () => {
      const seen = new Set<string>();
      for (const key of order()) {
        if (seen.has(key)) duplicates.add(key);
        seen.add(key);
      }
    };
    const takeMutations = (records: MutationRecord[]) => {
      for (const record of records)
        for (const node of [...record.removedNodes, ...record.addedNodes])
          if (node) moved.add(node);
      inspectDuplicates();
    };
    const observer = new win.MutationObserver(takeMutations);
    const assertUnchanged = (except: ReadonlySet<string>) => {
      takeMutations(observer.takeRecords());
      const current = new Map(rows().map((row) => [rowKey(row), row]));
      for (const [key, node] of original) {
        if (except.has(key)) continue;
        assert.strictEqual(
          current.get(key),
          node,
          `${key} retains its element`,
        );
        assert.isFalse(
          moved.has(node),
          `${key} was never removed or reinserted`,
        );
      }
      moved.clear();
    };
    const oldBatch = deferred();
    const newBatch = deferred();
    try {
      doc.documentElement!.append(container);
      sidebar.render();
      await settled();
      assert.deepEqual(order(), expectedOrder(), "the original list order");
      for (const row of rows()) original.set(rowKey(row), row);
      observer.observe(list, { childList: true });

      let held = 0;
      setUnreadPublicationBatchHook(async ({ view }) => {
        if (view === "center-sidebar" && held++ === 0) await oldBatch.promise;
      });
      const firstKey = papers[0].key;
      papers[0] = { ...papers[0], unreadCount: 1 };
      sidebar.render();
      await until(
        () => held === 1,
        "the first changed row reached a batch yield",
      );
      inspectDuplicates();
      assert.isTrue(
        rows()[0].getAttribute("aria-label")!.includes(unreadLabel(1)),
        "the changed first row has painted before supersession",
      );

      let replacementHeld = 0;
      setUnreadPublicationBatchHook(async ({ view }) => {
        if (view === "center-sidebar" && replacementHeld++ === 0)
          await newBatch.promise;
      });
      papers[0] = { ...papers[0], unreadCount: 2 };
      sidebar.render();
      await until(
        () => replacementHeld === 1,
        "the newer repaint reached a batch yield",
      );
      inspectDuplicates();
      oldBatch.resolve();
      newBatch.resolve();
      await settled();
      assert.isEmpty(
        [...duplicates],
        "no duplicate paper at either yield or after supersession",
      );
      assert.deepEqual(
        order(),
        expectedOrder(),
        "supersession restores the list order",
      );
      assert.include(rows()[0].getAttribute("aria-label"), unreadLabel(2));
      const changed = new Set([firstKey]);
      assertUnchanged(changed);

      setUnreadPublicationBatchHook(undefined);
      changed.add(papers.splice(2, 1)[0].key);
      sidebar.render();
      await settled();
      assert.deepEqual(
        order(),
        expectedOrder(),
        "removal preserves the list order",
      );
      assertUnchanged(changed);

      availability = "updating";
      sidebar.render();
      assert.isTrue(list.firstElementChild!.hasAttribute("data-unread-marker"));
      assertUnchanged(changed);
      availability = "current";
      sidebar.render();
      await settled();
      assert.isNull(list.querySelector("[data-unread-marker]"));
      assert.deepEqual(
        order(),
        expectedOrder(),
        "clearing the marker preserves the list order",
      );
      assertUnchanged(changed);

      papers.splice(52, 0, {
        key: identity(newcomer),
        title: newcomer.getDisplayTitle(),
        item: newcomer,
        monitored: true,
        unreadCount: 0,
      });
      sidebar.render();
      await settled();
      assert.deepEqual(
        order(),
        expectedOrder(),
        "the newcomer goes between its neighbors",
      );
      assertUnchanged(changed);
    } finally {
      oldBatch.resolve();
      newBatch.resolve();
      setUnreadPublicationBatchHook(undefined);
      observer.disconnect();
      sidebar.dispose();
      container.remove();
      await settled();
    }
  });

  it("updates the monitored paper list in the same open Center after item and store changes", async function () {
    const focused = await paper("Selected monitored paper");
    const edited = await paper("Original monitored title");
    const uncovered = await paper("Awaiting coverage");
    const newcomer = await paper("Awaiting monitoring");
    const f = await emptyFixture();
    const runtime = await running(f);
    await runtime.write({
      papers: [
        { path: path(focused), monitored: true },
        { path: path(edited), monitored: true },
        { path: path(uncovered), monitored: true },
      ],
    });
    await recordCitationCoverageSuccess(focused, "W9001");
    await recordCitationCoverageSuccess(edited, "W9002");
    await recordCitationCoverageSuccess(newcomer, "W9004");
    await runtime.recordCheck(
      check(f.files, path(edited), [], {
        seed: "W9002",
        at: day(2),
      }),
    );
    initializeCollectionMonitoringObserver();
    startMonitoringProjection();
    initializeLocalCitationLibraryIndex();
    const win = await openCenter(focused, showCitationCenter);
    const visibleRow = async (item: Zotero.Item, title: string | null) => {
      await whenUnreadViewSettled(win, "center-sidebar");
      await until(
        () => {
          const row = paperRow(win, item);
          return title === null
            ? row === null
            : row?.querySelector(titleSelector)?.textContent === title;
        },
        `the same Center shows ${title ?? "no row for " + item.key}`,
      );
      assert.isFalse(win.closed);
    };
    await visibleRow(edited, "Original monitored title");
    assert.isNull(paperRow(win, uncovered));
    assert.isNull(paperRow(win, newcomer));

    edited.setField("title", "Updated monitored title");
    await edited.saveTx();
    await visibleRow(edited, "Updated monitored title");
    const oldDoi = doi(edited);
    edited.setField("DOI", "");
    await edited.saveTx();
    await visibleRow(edited, null);
    edited.setField("DOI", oldDoi);
    await edited.saveTx();
    await visibleRow(edited, "Updated monitored title");

    await recordCitationCoverageSuccess(uncovered, "W9003");
    await visibleRow(uncovered, "Awaiting coverage");
    await runtime.write({
      papers: [{ path: path(newcomer), monitored: true }],
    });
    await visibleRow(newcomer, "Awaiting monitoring");
    await runtime.write({
      papers: [{ path: path(newcomer), monitored: false }],
    });
    await visibleRow(newcomer, null);

    assert.equal(
      paperRow(win, edited)?.getAttribute("data-citation-center-read-state"),
      "read",
    );
    await runtime.recordCheck(
      check(f.files, path(edited), ["W21", "W22"], {
        seed: "W9002",
        at: day(3),
      }),
    );
    await whenUnreadViewSettled(win, "center-sidebar");
    await until(
      () =>
        paperRow(win, edited)
          ?.getAttribute("aria-label")
          ?.includes(unreadLabel(2)) === true,
      "the previously read paper now has two unread citations",
    );
  });

  it("updates the title of an unmonitored open paper at the head of the list", async function () {
    const focused = await paper("Original unmonitored title");
    await running(await emptyFixture());
    initializeCollectionMonitoringObserver();
    startMonitoringProjection();
    initializeLocalCitationLibraryIndex();
    assert.isFalse(isPaperEffectivelyMonitored(focused));
    const win = await openCenter(focused, (options) =>
      showCitationCenter({
        focusedItem: options?.focusedItem,
        view: "citations-map",
      }),
    );
    const showsTitle = (title: string) =>
      !paperRow(win, focused) &&
      win.document
        .querySelector("#citation-center-paper-list .cc-open-work")
        ?.textContent?.includes(title) === true;
    await whenUnreadViewSettled(win, "center-sidebar");
    await until(
      () => showsTitle("Original unmonitored title"),
      "the list names the open paper",
    );
    focused.setField("title", "Updated unmonitored title");
    await focused.saveTx();
    await whenUnreadViewSettled(win, "center-sidebar");
    await until(
      () => showsTitle("Updated unmonitored title"),
      "the list shows the saved title in the same window",
    );
    assert.isFalse(win.closed);
    assert.isFalse(isPaperEffectivelyMonitored(focused));
  });

  for (const way of ["the window opened on", "picked in the list"] as const)
    it(`counts the papers it lists, and says why one without confirmed citations has no row: ${way}`, async function () {
      const open = await paper("Paper whose DOI changes");
      const other = await paper("Another monitored paper");
      const f = await emptyFixture();
      const runtime = await running(f);
      await runtime.write({
        papers: [open, other].map((item) => ({
          path: path(item),
          monitored: true,
        })),
      });
      for (const [works, at] of [
        [[], day(2)],
        [["W31"], day(3)],
      ] as const) {
        await runtime.recordCheck(
          check(f.files, path(open), [...works], {
            seed: "W9001",
            at,
            totalCount: 12,
          }),
        );
        await runtime.recordCheck(
          check(f.files, path(other), [], { seed: "W9002", at }),
        );
      }
      await recordCitationCoverageSuccess(open, "W9001");
      await recordCitationCoverageSuccess(other, "W9002");
      initializeCollectionMonitoringObserver();
      startMonitoringProjection();
      initializeLocalCitationLibraryIndex();
      const picked = way === "picked in the list";
      const win = await openCenter(picked ? other : open, showCitationCenter);
      if (picked) {
        await until(() => !!paperRow(win, open), "the paper has a row");
        (paperRow(win, open) as HTMLElement).click();
        await until(
          () =>
            win.document.documentElement?.getAttribute(
              "data-citation-selected-key",
            ) === identity(open),
          "the picked paper is open",
        );
      }
      /** What each part counts and lists, and what the footer says there. */
      const parts = () =>
        (["all", "unread"] as const).map((part) => {
          const button = win.document.getElementById(
            `citation-center-filter-${part}`,
          ) as HTMLButtonElement;
          button.click();
          return [
            Number(/\d+$/.exec(button.textContent!)?.[0]),
            sidebarList(win).querySelectorAll(rowSelector).length,
            win.document.querySelector(
              '[data-pane-status="open-work"] > * > :last-child',
            )?.textContent ?? "",
          ];
        });
      const shows = async (
        what: string,
        all: number,
        unread: number,
        reasons: [string, string],
      ) => {
        const expected = [
          [all, all, reasons[0]],
          [unread, unread, reasons[1]],
        ];
        await whenUnreadViewSettled(win, "center-sidebar");
        await until(
          () => JSON.stringify(parts()) === JSON.stringify(expected),
          "",
        ).catch(() => assert.deepEqual(parts(), expected, what));
      };
      const said = (reason: string): [string, string] => [reason, reason];
      /** The content says the same as the footer of the list, and what to do:
       * once, without an earlier reason, and as long as it holds. */
      const explains = async (
        message?: Parameters<typeof getString>[0],
        branch?: string,
      ) => {
        const lines = () =>
          [
            ...win.document.querySelectorAll(
              "#citation-center-citations-footer :is(.cc-pane-status, .cc-pane-message)",
            ),
          ].map((line) => line.textContent);
        const expected = message
          ? [branch ? getString(message, branch) : getString(message)]
          : [];
        await until(
          () => JSON.stringify(lines()) === JSON.stringify(expected),
          "",
        ).catch(() =>
          assert.deepEqual(lines(), expected, `the content: ${message}`),
        );
      };
      /** What the column and the menu of Zotero announce for the paper. */
      const announces = (
        kind: string,
        text: string,
        unread: number,
        latest: boolean,
      ) => {
        const cell = citationStatusData(open);
        const action = getPaperUnreadCitationAction(open)!;
        assert.deepEqual(
          [cell.kind, cell.tooltip, action.unreadCount, !!action.latest],
          [kind, text, unread, latest],
        );
      };
      await shows("both have a row", 2, 1, ["", ""]);
      await new Promise<void>((arrived) =>
        getPaperUnreadCitationAction(open, arrived),
      );
      announces("unread", "1 unread citation", 1, true);
      paperInfoButton(win).click();
      const confirmed = {
        cited: "12",
        dates: 2,
        links: [`https://doi.org/${doi(open)}`, "https://openalex.org/W9001"],
      };
      await cardSays(win, "of the confirmed work", confirmed);
      // The notice of the changed item comes by itself, later than the others. A
      // lookup comes long after it: no late notice helps the content then.
      let heard = false;
      const stop = subscribeToReliableCitationUiChanges(({ kind }) => {
        heard ||= kind === "library-items";
      });
      open.setField("DOI", "10.1000/reuse-changed");
      await open.saveTx();
      await until(() => heard, "the notice of the changed item").finally(stop);
      const changed = getString("citation-center-open-doi-changed");
      await shows("another DOI", 1, 0, said(changed));
      await explains("citation-coverage-doi-changed");
      announces(
        "not-checked",
        getString("citation-coverage-doi-changed"),
        0,
        false,
      );
      // The parts of the list were pressed since: that closes no open card.
      const unconfirmed = {
        cited: undefined,
        dates: 0,
        links: ["https://doi.org/10.1000/reuse-changed", undefined],
      };
      await cardSays(win, "of the work of the new DOI", unconfirmed);
      // Nothing unread is not the reason then.
      await runtime.mark({ paper: path(open), work: "W31", read: true });
      await shows("another DOI, all read", 1, 0, said(changed));
      await recordCitationCoverageUnavailable(open, "openalex-not-found");
      await shows(
        "the lookup of the DOI found nothing",
        1,
        0,
        said(getString("citation-center-open-not-confirmed")),
      );
      await explains("citation-coverage-openalex-not-found");
      await cardSays(win, "after a lookup without a work", unconfirmed);
      await recordCitationCoverageSuccess(open, "W9003");
      const mismatch =
        "This DOI names a different work from the saved citation list.";
      await shows("the DOI names another work", 1, 0, said(mismatch));
      await explains("citation-coverage-doi-changed", "other-work");
      announces("not-checked", mismatch, 0, false);
      await cardSays(win, "after the lookup found another work", unconfirmed);
      await recordCitationCoverageSuccess(open, "W9001");
      await shows("confirmed again", 2, 0, [
        "",
        getString("citation-center-open-not-unread"),
      ]);
      await explains();
      await cardSays(win, "confirmed again", {
        ...confirmed,
        links: ["https://doi.org/10.1000/reuse-changed", confirmed.links[1]],
      });
      open.deleted = true;
      await open.saveTx();
      const gone = said(getString("citation-center-open-not-monitored"));
      await shows("in the bin", 1, 0, gone);
      await explains("citation-navigation-unavailable");
      await open.eraseTx();
      items.splice(items.indexOf(open), 1);
      await shows("erased", 1, 0, gone);
    });

  // Faults: the number of stored relationships under the name of OpenAlex's count; what
  // a check of the old work recorded beside the present DOI, after a merge has brought
  // that check to the computer that looked up the present one.
  it("says how often the open work is cited by the last check, and nothing without one or of another work", async function () {
    const checked = await paper("Checked");
    const synchronized = await paper("Known without a check");
    const corrected = await paper("Checked before its DOI was corrected");
    const f = await emptyFixture();
    const runtime = await running(f);
    await recordCitationCoverageSuccess(checked, "W9001");
    await recordCitationCoverageSuccess(synchronized, "W9002");
    await recordCitationCoverageSuccess(corrected, "W9009");
    const stamp = { sequence: 1000, writer: LOW_WRITER };
    await runtime.apply({
      papers: [checked, synchronized, corrected].map((item, n) => ({
        path: path(item),
        monitored: { value: true, stamp },
        seed: `W900${n + 1}`,
        startedAt: day(1),
      })),
      works: ["W31", "W32"].map((id) => ({ id })),
      relationships: ["W31", "W32"].map((work) => ({
        paper: path(synchronized),
        work,
        firstSeen: day(1),
        alert: false,
      })),
    });
    await runtime.recordCheck(
      check(f.files, path(checked), ["W31"], {
        seed: "W9001",
        at: day(2),
        totalCount: 12,
      }),
    );
    await runtime.recordCheck(
      check(f.files, path(corrected), ["W31"], {
        seed: "W9003",
        at: day(2),
        totalCount: 7,
      }),
    );
    initializeCollectionMonitoringObserver();
    startMonitoringProjection();
    initializeLocalCitationLibraryIndex();
    const summary = trackerSummaryState(synchronized);
    assert.equal(summary.summary?.knownCount, 2);
    for (const [item, cited, seed] of [
      [checked, "12", "W9001"],
      [synchronized, undefined, "W9002"],
      [corrected, undefined, undefined],
    ] as const) {
      const win = await openCenter(item, showCitationCenter);
      await whenUnreadViewSettled(win, "center-detail");
      paperInfoButton(win).click();
      await cardSays(win, item.getDisplayTitle(), {
        cited,
        links: [
          `https://doi.org/${doi(item)}`,
          seed && `https://openalex.org/${seed}`,
        ],
      });
      disposeCitationCenter();
      await until(() => win.closed, "the window closes");
    }
  });

  it("indexes newly published statuses and empties the index when a summary read fails", async function () {
    const item = await paper("Indexed paper");
    const f = await emptyFixture();
    let failSummaries = false;
    f.environment.onStoreOpened = (store) => {
      const summaries = store.summaries.bind(store);
      store.summaries = async () => {
        if (failSummaries) throw new Error("injected summary read failure");
        return summaries();
      };
    };
    const runtime = await running(f);
    await runtime.write({ papers: [{ path: path(item), monitored: true }] });
    const commit = (at: string, works: string[]) =>
      runtime.recordCheck(
        check(f.files, path(item), works, { seed: "W9001", at }),
      );
    await commit(day(2), []);
    const status = () =>
      getCitationStateItemIndex().get(identity(item))?.status;
    assert.include(status()!, {
      unreadCount: 0,
      totalCount: 0,
      lastCheckedAt: day(2),
    });
    await commit(day(3), ["W31", "W32"]);
    assert.include(status()!, {
      unreadCount: 2,
      totalCount: 2,
      lastCheckedAt: day(3),
    });

    failSummaries = true;
    await Promise.allSettled([
      runtime.mark({ paper: path(item), work: "W31", read: true }),
    ]);
    assert.equal(runtime.projection.summaries().kind, "failed");
    assert.equal(
      getCitationStateItemIndex().size,
      0,
      "unknown summaries cannot expose previous counts",
    );
  });

  it("treats a saved replacement DOI as unverified until coverage of that DOI is recorded", async function () {
    const item = await paper("Paper with an edited DOI");
    await running(await emptyFixture());
    const previous = doi(item);
    await recordCitationCoverageSuccess(item, "W9001");
    assert.deepEqual(getCitationAvailability(item), {
      kind: "available",
      doi: previous,
      seedOpenAlexId: "W9001",
    });
    const next = "10.1000/reuse-replacement";
    item.setField("DOI", next);
    await item.saveTx();
    assert.deepEqual(getCitationAvailability(item), {
      kind: "unverified",
      doi: next,
    });
    await recordCitationCoverageSuccess(item, "W9002");
    assert.deepEqual(getCitationAvailability(item), {
      kind: "available",
      doi: next,
      seedOpenAlexId: "W9002",
    });
  });

  it("late history hides another work's list until the original DOI is confirmed again", async function () {
    const item = await paper(
      "Paper with history arriving from another computer",
    );
    const f = await emptyFixture();
    const runtime = await running(f);
    const target = path(item);
    const original = doi(item);
    const replacement = "10.1000/replacement";
    await runtime.write({ papers: [{ path: target, monitored: true }] });
    item.setField("DOI", replacement);
    await item.saveTx();
    await recordCitationCoverageSuccess(item, "W9002");
    assert.propertyVal(getCitationAvailability(item), "kind", "available");
    await runtime.apply({
      papers: [{ path: target, seed: "W9001", startedAt: day(1) }],
      relationships: [
        { paper: target, work: "W31", firstSeen: day(1), alert: false },
        { paper: target, work: "W32", firstSeen: day(2), alert: true },
      ],
    });
    assert.propertyVal(getCitationAvailability(item), "kind", "other-work");
    const before = settledValue(runtime.projection.summary(target))!;
    const asked: string[] = [];
    const end = await fakeCitingService(
      f,
      (work) => {
        asked.push(work);
        return [];
      },
      (value) => {
        asked.push(value);
        return value === replacement ? "W9002" : "W9001";
      },
    );
    const plugin = pluginInstance()!.data;
    const locale = plugin.locale;
    try {
      await assertRejects(() => fetchItemCitationCheck(item));
      assert.isEmpty(asked);
      for (const [language, text] of [
        ["en-US", "choose Duplicate Item in Zotero and monitor the copy."],
        ["zh-CN", "在 Zotero 中选择“创建条目副本”，并监测该副本。"],
      ]) {
        plugin.locale = {
          current: new Localization(
            [`${config.addonRef}-addon.ftl`],
            true,
            undefined,
            [language],
          ),
        };
        const messages: string[] = [];
        await askAvailability(item, {
          running: () => true,
          tell: (message) => void messages.push(message),
          ask: () => assert.fail("must not offer to check a different work"),
          check: async () => assert.fail("must not check a different work"),
        });
        assert.lengthOf(messages, 1);
        assert.include(messages[0], text);
      }
      const controller = new AbortController();
      const error = await assertRejects(() =>
        refreshCitationFromView(item, () => {}, controller.signal),
      );
      assert.propertyVal(error, "reason", "other-work");
      assert.deepEqual(asked, [replacement, replacement, replacement]);
      assert.deepEqual(
        settledValue(runtime.projection.summary(target)),
        before,
      );
      item.setField("DOI", original);
      await item.saveTx();
      assert.propertyVal(getCitationAvailability(item), "kind", "unverified");
      await recheckItemCitationAvailability(item);
      assert.propertyVal(getCitationAvailability(item), "kind", "available");
      assert.deepEqual(asked, [
        replacement,
        replacement,
        replacement,
        original,
      ]);
      const { coverage: _coverage, ...list } = before;
      const { coverage: _restored, ...restored } = settledValue(
        runtime.projection.summary(target),
      )!;
      assert.deepEqual(restored, list);
      await assertView(runtime, target, 1, ["W32"], ["W31", "W32"]);
      assert.equal(citationStatusData(item).kind, "unread");
      await assertFresh(f, runtime);
    } finally {
      plugin.locale = locale;
      end();
    }
  });

  it("discarding a stale DOI answer preserves the list and its previous coverage", async function () {
    const item = await paper("Paper whose DOI changes during lookup");
    const f = await emptyFixture();
    const runtime = await running(f);
    const target = path(item);
    await recordCitationCoverageSuccess(item, "W9001");
    await runtime.recordCheck(
      check(f.files, target, ["W31"], { seed: "W9001", at: day(2) }),
    );
    const before = settledValue(runtime.projection.summary(target));
    item.setField("DOI", "10.1000/temporary");
    await item.saveTx();
    const error = await assertRejects(() =>
      recheckItemCitationAvailability(item, async () => {
        item.setField("DOI", "10.1000/later");
        await item.saveTx();
        return { id: "W9002", cited_by_count: 0 };
      }),
    );
    assert.include(String(error), "changed while it was looked up");
    assert.deepEqual(settledValue(runtime.projection.summary(target)), before);
    await assertFresh(f, runtime);
  });

  for (const change of [
    "a DOI edit",
    "a DOI edit after a miss",
    "confirmed coverage from sync",
  ] as const)
    it(`rechecks the lookup at write admission after ${change}`, async function () {
      const item = await paper("Coverage waiting for its turn");
      const f = await emptyFixture();
      const runtime = await running(f);
      const target = path(item);
      const previous = doi(item);
      const confirmed = change === "confirmed coverage from sync";
      const page = confirmed
        ? {
            papers: [
              {
                path: target,
                seed: "W9001",
                startedAt: day(1),
                coverage: {
                  value: supported(previous, "W9001", day(2)),
                  stamp: dated(day(2)),
                },
              },
            ],
          }
        : {};
      const gate = pause(f, "before-commit");
      const sync = runtime.apply(page);
      const submitted = deferred();
      const { write } = runtime;
      runtime.write = (...args) => {
        const queued = write.apply(runtime, args);
        submitted.resolve();
        return queued;
      };
      let outcome: Promise<unknown> | undefined;
      try {
        await Promise.race([
          gate.entered,
          sync.then(() => assert.fail("sync did not pause before committing")),
        ]);
        outcome = recheckItemCitationAvailability(item, async () => {
          if (change === "a DOI edit after a miss")
            throw new OpenAlexRequestError("not-found", 404);
          return { id: "W9002", cited_by_count: 0 };
        }).then(
          () => null,
          (error: unknown) => error,
        );
        await Promise.race([
          submitted.promise,
          outcome.then(() =>
            assert.fail("lookup settled before queuing its write"),
          ),
        ]);
        if (!confirmed) {
          item.setField("DOI", "10.1000/edited-while-queued");
          await item.saveTx();
        }
        gate.release();
        const error = await outcome;
        await sync;
        const summary = settledValue(runtime.projection.summary(target));
        if (confirmed) {
          assert.deepEqual(
            summary?.coverage,
            supported(previous, "W9001", day(2)),
          );
          assert.equal(getCitationAvailability(item).kind, "available");
          assert.propertyVal(error, "name", "OpenAlexWorkRecordChangedError");
        } else {
          assert.notExists(summary?.coverage, "no stale coverage was recorded");
          assert.include(String(error), "changed while");
        }
        await assertFresh(f, runtime);
      } finally {
        runtime.write = write;
        gate.release();
        await Promise.allSettled([sync, outcome]);
        clearCitationCheckDiagnostic(item);
      }
    });

  it("refuses a fetched list when sync publishes mismatched coverage ahead of its write", async function () {
    const item = await paper("Check overtaken by synchronized coverage");
    const f = await emptyFixture();
    const runtime = await running(f);
    const target = path(item);
    await runtime.recordCheck(
      check(f.files, target, ["W31"], { seed: "W9001", at: day(1) }),
    );
    await recordCitationCoverageSuccess(item, "W9001", day(1));
    const before = settledValue(runtime.projection.summary(target))!;
    const end = await fakeCitingService(f, () => [
      citingWork("W31"),
      citingWork("W32"),
    ]);
    const requested = deferred();
    const reply = deferred();
    const request = Zotero.HTTP.request;
    Zotero.HTTP.request = (async (...args) => {
      requested.resolve();
      await reply.promise;
      return request(...args);
    }) as typeof request;
    const outcome = fetchItemCitationCheck(item).then(
      () => null,
      (error: unknown) => error,
    );
    let sync: Promise<void> | undefined;
    let gate: ReturnType<typeof pause> | undefined;
    const submitted = deferred();
    const { recordCheck } = runtime;
    runtime.recordCheck = (...args) => {
      const queued = recordCheck.apply(runtime, args);
      submitted.resolve();
      return queued;
    };
    try {
      await Promise.race([
        requested.promise,
        outcome.then(() => assert.fail("no request for W9001")),
      ]);
      gate = pause(f, "before-commit");
      const coverage = supported(doi(item), "W9002", new Date().toISOString());
      sync = runtime.apply({
        papers: [
          {
            path: target,
            coverage: {
              value: coverage,
              stamp: dated(new Date(Date.now() + 60_000).toISOString()),
            },
          },
        ],
      });
      await Promise.race([
        gate.entered,
        sync.then(() => assert.fail("sync did not pause before committing")),
      ]);
      reply.resolve();
      await Promise.race([
        submitted.promise,
        outcome.then(() => assert.fail("no queued check")),
      ]);
      gate.release();
      const error = await outcome;
      await sync;
      assert.deepEqual(settledValue(runtime.projection.summary(target)), {
        ...before,
        coverage,
      });
      await assertView(runtime, target, 0, [], ["W31"]);
      assert.propertyVal(error, "reason", "other-work");
      await assertFresh(f, runtime);
    } finally {
      runtime.recordCheck = recordCheck;
      reply.resolve();
      gate?.release();
      await Promise.allSettled([sync, outcome]);
      Zotero.HTTP.request = request;
      end();
      clearCitationCheckDiagnostic(item);
    }
  });

  for (const entry of ["citing-work 404", "manual recheck"] as const)
    it(`keeps a confirmed list visible when OpenAlex gives the same DOI a different record after a ${entry}`, async function () {
      const item = await paper("Paper whose OpenAlex record was replaced");
      const f = await emptyFixture();
      const runtime = await running(f);
      const target = path(item);
      await runtime.write({ papers: [{ path: target, monitored: true }] });
      await recordCitationCoverageSuccess(item, "W9001", day(1));
      await runtime.recordCheck(
        check(f.files, target, ["W31"], { seed: "W9001", at: day(1) }),
      );
      await runtime.recordCheck(
        check(f.files, target, ["W31", "W32"], { seed: "W9001", at: day(2) }),
      );
      const before = settledValue(runtime.projection.summary(target));
      const asked: string[] = [];
      const end = await fakeCitingService(
        f,
        (work) => {
          asked.push(work);
          throw new OpenAlexRequestError("not-found", 404);
        },
        (value) => {
          asked.push(value);
          return "W9002";
        },
      );
      const plugin = pluginInstance()!.data;
      const locale = plugin.locale;
      try {
        const outcome = await (
          entry === "citing-work 404"
            ? fetchItemCitationCheck(item)
            : recheckItemCitationAvailability(item)
        ).then(
          (result) => ({ result }),
          (error: unknown) => ({ error }),
        );
        assert.deepEqual(
          settledValue(runtime.projection.summary(target)),
          before,
          "the old coverage and list stay in the store",
        );
        assert.deepEqual(getCitationAvailability(item), {
          kind: "available",
          doi: doi(item),
          seedOpenAlexId: "W9001",
        });
        assert.deepEqual(
          asked,
          entry === "citing-work 404" ? ["W9001", doi(item)] : [doi(item)],
        );
        assert.propertyVal(
          getCitationCheckDiagnostic(item),
          "lastStatus",
          "failed",
        );
        if (!("error" in outcome)) assert.fail("the check must reject");
        for (const [language, message] of [
          [
            "en-US",
            "OpenAlex now gives this DOI a different record. The citation list is kept as it is.",
          ],
          [
            "zh-CN",
            "OpenAlex 现在为此 DOI 返回了另一条记录。原有的引用列表保持不变。",
          ],
        ]) {
          plugin.locale = {
            current: new Localization(
              [`${config.addonRef}-addon.ftl`],
              true,
              undefined,
              [language],
            ),
          };
          assert.equal(openAlexErrorMessage(outcome.error), message);
        }
        await assertView(runtime, target, 1, ["W32"], ["W31", "W32"]);
        await assertFresh(f, runtime);
      } finally {
        clearCitationCheckDiagnostic(item);
        plugin.locale = locale;
        end();
      }
    });

  it("Zotero's Duplicate Item gives the same DOI an independent citation list", async function () {
    const item = await paper("Original item");
    const f = await emptyFixture();
    const runtime = await running(f);
    const target = path(item);
    const original = doi(item);
    await recordCitationCoverageSuccess(item, "W9001");
    await runtime.recordCheck(
      check(f.files, target, ["W31"], { seed: "W9001", at: day(2) }),
    );
    const before = settledValue(runtime.projection.summary(target));
    item.setField("DOI", "10.1000/published");
    await item.saveTx();
    const pane = Zotero.getActiveZoteroPane();
    if (!pane) throw new Error("The isolated Zotero pane is unavailable.");
    const copy = await pane.duplicateSelectedItem.call({
      canEdit: () => true,
      getSelectedItems: () => [item],
      getCollectionTreeRows: () => [],
      selectItems: async () => {},
    });
    items.push(copy);
    assert.equal(doi(copy), doi(item));
    assert.notEqual(path(copy), target);
    await runtime.write({ papers: [{ path: path(copy), monitored: true }] });
    const end = await fakeCitingService(
      f,
      (work) => {
        assert.equal(work, "W9002");
        return [citingWork("W32")];
      },
      () => "W9002",
    );
    try {
      assert.isTrue(
        (await fetchItemCitationCheck(copy))!.citationCheck.baselineCreated,
      );
      await assertView(runtime, path(copy), 0, [], ["W32"]);
      assert.deepEqual(
        settledValue(runtime.projection.summary(target)),
        before,
      );
      item.setField("DOI", `https://doi.org/${original.toUpperCase()}`);
      assert.propertyVal(getCitationAvailability(item), "kind", "available");
      item.setField("DOI", "10.1000/alias");
      const result = await recheckItemCitationAvailability(item, async () => ({
        id: "https://openalex.org/W9001",
        cited_by_count: 0,
      }));
      assert.propertyVal(result, "kind", "available");
      assert.propertyVal(getCitationAvailability(item), "kind", "available");
      await assertView(runtime, target, 0, [], ["W31"]);
    } finally {
      end();
    }
  });

  it("F3 the native sort provider does not localize and the renderer preserves every status", async function () {
    const unchecked = await paper("Not checked");
    const checking = await paper("Checking");
    const failed = await paper("Failed");
    const unavailable = await paper("Unavailable");
    const unread = await paper("Unread");
    const current = await paper("Current");
    const hidden = await paper("Hidden");
    const f = await emptyFixture();
    const runtime = await running(f);
    await runtime.write({
      papers: [unchecked, checking, failed, unavailable, unread, current].map(
        (item) => ({ path: path(item), monitored: true }),
      ),
    });
    await recordCitationCoverageUnavailable(unavailable, "openalex-not-found");
    await recordCitationCoverageSuccess(unread, "W9001");
    await recordCitationCoverageSuccess(current, "W9002");
    await runtime.recordCheck(
      check(f.files, path(unread), [], { seed: "W9001", at: day(2) }),
    );
    await runtime.recordCheck(
      check(f.files, path(unread), ["W2"], { seed: "W9001", at: day(3) }),
    );
    await runtime.recordCheck(
      check(f.files, path(current), [], { seed: "W9002", at: day(2) }),
    );
    const manager = Zotero.ItemTreeManager;
    const { registerColumn, unregisterColumn } = manager;
    let options: Parameters<typeof registerColumn>[0] | undefined;
    manager.registerColumn = (registered) => {
      options = registered;
      return "tracker-sort-localization-fixture";
    };
    manager.unregisterColumn = () => true;
    const doc = Zotero.getMainWindow().document;
    const locale = pluginInstance()!.data.locale!.current;
    const format = locale.formatMessagesSync;
    let localizations = 0;
    let write: Promise<boolean> | undefined;
    let gate: ReturnType<typeof pause> | undefined;
    try {
      recordCitationCheckAttempt(checking);
      recordCitationCheckCompletion(
        failed,
        "failed",
        new OpenAlexRequestError("network"),
      );
      assert.isTrue(registerTrackingColumn());
      const { dataProvider, renderCell, dataKey } = options!;
      assert.isFunction(dataProvider);
      assert.isFunction(renderCell);
      const column = { ...options!, className: "sort-fixture" };
      const calls: number[] = [];
      const provide = (item: Zotero.Item) => {
        const before = localizations;
        const value = dataProvider!(item, dataKey);
        calls.push(localizations - before);
        return value;
      };
      const paint = (value: string) =>
        renderCell!(0, value, column, false, doc);
      const expected = [
        {
          item: unread,
          kind: "unread",
          count: "1",
          text: "1 unread citation",
        },
        {
          item: checking,
          kind: "checking",
          count: "",
          text: getString("tracking-status-checking"),
        },
        {
          item: failed,
          kind: "failed",
          count: "",
          text: getString("tracking-status-failed-network"),
        },
        {
          item: unavailable,
          kind: "unavailable",
          count: "",
          text: getString("citation-coverage-openalex-not-found"),
        },
        {
          item: unchecked,
          kind: "not-checked",
          count: "",
          text: getString("tracking-status-not-checked-action"),
        },
        {
          item: current,
          kind: "current",
          count: "",
          text: getString("tracking-tooltip-current", {
            args: {
              time: new Date(day(2)).toLocaleString(Zotero.locale, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            },
          }),
        },
        { item: hidden, kind: undefined, count: "", text: "" },
      ];
      const failures = [
        ["authentication", getString("tracking-status-failed-authentication")],
        ["rate-limit", getString("tracking-status-failed-rate-limit")],
        ["server", getString("tracking-status-failed-action")],
      ] as const;
      const unavailableText = getString("unread-state-unavailable");
      locale.formatMessagesSync = (requests: { id: string }[]) => {
        localizations += requests.length;
        return format.call(locale, requests);
      };
      const painted = expected.map((row) => ({
        ...row,
        value: provide(row.item),
      }));
      const ascending = [...painted]
        .reverse()
        .sort((a, b) => a.value.localeCompare(b.value));
      assert.deepEqual(
        ascending.map(({ item }) => item.id),
        expected.map(({ item }) => item.id),
      );
      const assertCell = (
        cell: HTMLElement,
        kind: string | undefined,
        count: string,
        text: string,
      ) => {
        assert.equal(cell.dataset.citationStatus, kind);
        assert.equal(cell.textContent, count);
        assert.equal(cell.getAttribute("aria-label"), text);
        assert.equal(cell.title, formatCitationStatusTooltip(text));
      };
      for (const { value, kind, count, text } of painted)
        assertCell(paint(value), kind, count, text);
      for (const [kind, text] of failures) {
        recordCitationCheckCompletion(
          failed,
          "failed",
          new OpenAlexRequestError(kind),
        );
        assertCell(paint(provide(failed)), "failed", "", text);
      }

      gate = pause(f, "after-commit");
      write = runtime.mark({
        paper: path(unread),
        work: "W2",
        read: true,
      });
      await Promise.race([
        gate.entered,
        write.then(() => assert.fail("mark skipped the commit gate")),
      ]);
      const retained = paint(provide(unread));
      assertCell(retained, "unread", "1", expected[0].text);
      assert.isNull(
        retained.querySelector("[data-unread-marker]"),
        "a count retained during a write carries no mark",
      );
      gate.release();
      await write;
      await stopTrackerRuntime();
      assert.equal(trackerSummaryState(unread).availability, "unavailable");
      assertCell(
        paint(provide(unread)),
        "store-unavailable",
        "",
        unavailableText,
      );
      assert.deepEqual(
        calls,
        calls.map(() => 0),
        "sorting all status values formats zero localized texts",
      );
    } finally {
      gate?.release();
      await write?.catch(() => undefined);
      locale.formatMessagesSync = format;
      clearCitationCheckDiagnostic(checking);
      clearCitationCheckDiagnostic(failed);
      unregisterTrackingColumn();
      manager.registerColumn = registerColumn;
      manager.unregisterColumn = unregisterColumn;
    }
  });

  /** Shows the papers in the native item list, with this bundle's live column
   * alongside that of the installed add-on, whose store is in a separate module
   * scope. */
  async function nativeStatusColumn(papers: Zotero.Item[]) {
    const collection = await newCollection("Citation Status fixture");
    for (const item of papers) {
      item.addToCollection(collection.id);
      await item.saveTx();
    }
    const win = Zotero.getMainWindow();
    const pane = win.ZoteroPane;
    const collections = pane.collectionsView;
    const view = pane.itemsView;
    if (!collections || !view) throw new Error("Native item tree is missing");
    await collections.selectByID("C" + collection.id);
    await view.waitForLoad();
    return {
      pane,
      view,
      register(): string {
        const manager = Zotero.ItemTreeManager;
        const register = manager.registerColumn;
        let key: string | false = false;
        manager.registerColumn = (options) =>
          (key = register.call(manager, {
            ...options,
            dataKey: "citation-status-reuse-test",
            hidden: false,
            zoteroPersist: [],
          }));
        try {
          assert.isTrue(registerTrackingColumn());
        } finally {
          manager.registerColumn = register;
        }
        if (!key)
          throw new Error("Native Citation Status column was not registered");
        return key;
      },
      cell(item: Zotero.Item, key: string): HTMLElement | null {
        const index = view.getRowIndexByID(String(item.id));
        if (index === false) return null;
        return (
          view.tree
            .getRowElement(index)
            ?.querySelector(
              `[data-zotero-craft-column="true"].${win.CSS.escape(key)}`,
            ) ?? null
        );
      },
    };
  }

  it("refreshes native Citation Status cells and user sorting through the item notifier, with a rebuild on failure", async function () {
    const a = await paper("Column paper A");
    const b = await paper("Column paper B");
    const manager = Zotero.ItemTreeManager;
    const refresh = manager.refreshColumns;
    const trigger = Zotero.Notifier.trigger;
    let unsubscribe: (() => void) | undefined;
    let rebuilds = 0;
    try {
      const column = await nativeStatusColumn([a, b]);
      const { pane, view } = column;

      const f = await emptyFixture();
      const runtime = await running(f);
      await runtime.write({
        papers: [a, b].map((item) => ({ path: path(item), monitored: true })),
      });
      await recordCitationCoverageSuccess(a, "W9001");
      await recordCitationCoverageSuccess(b, "W9002");
      const commit = (
        item: Zotero.Item,
        seed: string,
        at: string,
        works: string[],
      ) => runtime.recordCheck(check(f.files, path(item), works, { seed, at }));
      await commit(a, "W9001", day(2), []);
      await commit(b, "W9002", day(2), []);
      await commit(a, "W9001", day(3), ["W41"]);
      await whenUnreadViewSettled(undefined, "column");

      const key = column.register();
      const cell = (item: Zotero.Item) => column.cell(item, key);
      const state = (item: Zotero.Item) => cell(item)?.dataset.citationStatus;
      await until(
        () =>
          state(a) === "unread" &&
          cell(a)?.textContent === "1" &&
          state(b) === "current",
        "the native rows initially show A with one unread citation and B current",
      );
      const sortByStatus = async () => {
        // The table's column toggle is the same action its header invokes.
        const columns = view.tree._columns as {
          getAsArray(): { dataKey: string }[];
          toggleSort(index: number): Promise<void> | void;
        };
        const index = columns
          .getAsArray()
          .findIndex((column) => column.dataKey === key);
        assert.isAtLeast(index, 0, "Citation Status is a native sort column");
        await columns.toggleSort(index);
        assert.equal(pane.getSortField(), key);
        const direction = pane.getSortDirection();
        assert.isTrue(
          direction === 1 || direction === -1,
          "native sort direction",
        );
        // Normalize direction so the expected order is always ascending.
        const order = pane
          .getSortedItems(true)
          .filter((id) => id === a.id || id === b.id);
        return direction === 1 ? order : order.reverse();
      };
      assert.deepEqual(
        await sortByStatus(),
        [a.id, b.id],
        "one unread sorts ahead of current",
      );

      manager.refreshColumns = () => {
        rebuilds++;
        return refresh.call(manager);
      };
      unsubscribe = subscribeTrackerAvailability(refreshTrackingColumn);
      const gate = pause(f, "before-commit");
      const update = commit(b, "W9002", day(3), ["W42", "W43"]);
      try {
        await Promise.race([
          gate.entered,
          update.then(() => assert.fail("The check skipped the commit gate")),
        ]);
        assert.equal(state(b), "current");
        assert.isNull(cell(b)!.querySelector("[data-unread-marker]"));
        assert.equal(
          rebuilds,
          0,
          "the pending state does not rebuild native columns",
        );
      } finally {
        gate.release();
        await update;
      }
      await until(
        () => state(b) === "unread" && cell(b)?.textContent === "2",
        "B's visible cell changes without user sorting or a column rebuild",
      );
      assert.equal(
        rebuilds,
        0,
        "unread publication does not rebuild native columns",
      );
      assert.deepEqual(
        await sortByStatus(),
        [b.id, a.id],
        "two unread sorts ahead of one",
      );

      await recordCitationCoverageUnavailable(a, "openalex-not-found");
      await until(
        () => state(a) === "unavailable",
        "A's visible cell reflects the coverage change",
      );
      assert.equal(
        rebuilds,
        0,
        "availability publication does not rebuild native columns",
      );
      unsubscribe();
      unsubscribe = undefined;

      // Observe the fallback without scheduling a native rebuild.
      manager.refreshColumns = () => {
        rebuilds++;
      };
      let failures = 0;
      Zotero.Notifier.trigger = (async (
        ...args: Parameters<typeof trigger>
      ) => {
        if (args[0] === "refresh" && args[1] === "item") {
          failures++;
          throw new Error("injected native item refresh failure");
        }
        return trigger.apply(Zotero.Notifier, args);
      }) as typeof trigger;
      refreshTrackingColumn();
      await until(
        () => rebuilds > 0,
        "a failed item notification falls back to a column rebuild",
      );
      assert.equal(failures, 1);
      assert.equal(rebuilds, 1);
    } finally {
      unsubscribe?.();
      Zotero.Notifier.trigger = trigger;
      manager.refreshColumns = refresh;
      unregisterTrackingColumn();
    }
  });

  for (const overlapped of [false, true]) {
    it(`while one paper is checked only its cell changes: the arrow alone, then the final number${overlapped ? ", also when another write follows at once" : ""}`, async function () {
      const checked = await paper("The paper being checked");
      const unread = await paper("Another paper with unread citations");
      const current = await paper("Another paper without");
      const f = await emptyFixture();
      const runtime = await running(f);
      const papers = [checked, unread, current];
      await runtime.write({
        papers: papers.map((item) => ({ path: path(item), monitored: true })),
      });
      const seeds = ["W9001", "W9002", "W9003"];
      const before = [["W41"], ["W42", "W43"], []];
      for (const [index, item] of papers.entries()) {
        await recordCitationCoverageSuccess(item, seeds[index]);
        for (const [n, works] of [[], before[index]].entries())
          await runtime.recordCheck(
            check(f.files, path(item), works, {
              seed: seeds[index],
              at: day(2 + n),
            }),
          );
      }
      await whenUnreadViewSettled(undefined, "column");

      const asked = deferred();
      const answer = deferred();
      const stopService = await fakeCitingService(f, () =>
        ["W41", "W44", "W45"].map((work) => citingWork(work)),
      );
      const request = Zotero.HTTP.request;
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        asked.resolve();
        await answer.promise;
        return request(...args);
      }) as typeof request;
      let unsubscribe: (() => void) | undefined;
      let observer: MutationObserver | undefined;
      let gate: ReturnType<typeof pause> | undefined;
      try {
        const column = await nativeStatusColumn(papers);
        const key = column.register();
        /** What a cell shows: its state, its number, any other mark. */
        const shown = (item: Zotero.Item) => {
          const cell = column.cell(item, key);
          return (
            cell &&
            [
              cell.dataset.citationStatus,
              cell.textContent,
              cell.querySelectorAll("svg").length > 1 ? "and a mark" : "",
            ]
              .filter(Boolean)
              .join(" ")
          );
        };
        const old = ["unread 1", "unread 2", "current"];
        await until(
          () => papers.every((item, index) => shown(item) === old[index]),
          "the list shows the values before the check",
        );
        // Every drawing of the rows, and what each cell showed in turn.
        const history = old.map((value) => [value]);
        const look = () =>
          papers.forEach((item, index) => {
            const now = shown(item);
            if (now && now !== history[index].at(-1)) history[index].push(now);
          });
        const win = Zotero.getMainWindow();
        const drawn = new win.MutationObserver(look);
        observer = drawn;
        drawn.observe(win.document.querySelector("#zotero-items-tree")!, {
          childList: true,
          subtree: true,
        });
        // As `hooks.ts` delivers the notices to the column.
        unsubscribe = subscribeToReliableCitationUiChanges(async (change) => {
          const { trackingColumn } = citationUiRefreshPlan(change);
          if (trackingColumn === "all") refreshTrackingColumn();
          else if (trackingColumn === "targets")
            await refreshTrackingColumnTargets(change.targets!);
        });

        const ended = fetchItemCitationCheck(checked);
        ended.catch(() => undefined);
        await asked.promise;
        const arrow = "checking";
        await until(
          () => shown(checked) === arrow,
          "the paper being checked shows the arrow alone",
        );
        gate = pause(f, "after-commit");
        answer.resolve();
        await Promise.race([
          gate.entered,
          ended.then(() => assert.fail("The check skipped the commit gate")),
        ]);
        // Every notice of the write has been delivered and drawn.
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.deepEqual(
          papers.map(shown),
          [arrow, old[1], old[2]],
          "while the store writes, the others keep their values without a mark",
        );
        const later =
          overlapped &&
          runtime.mark({ paper: path(unread), work: "W42", read: true });
        gate.release();
        await ended;
        await later;
        const after = overlapped ? "unread 1" : old[1];
        await until(
          () =>
            shown(checked) === "unread 3" &&
            shown(unread) === after &&
            shown(current) === old[2],
          "the list shows the values after the check",
        );
        look();
        // Between two writes that overlap no value is known, but the check of
        // the first paper is: its arrow stays.
        const known = history.map((values, paper) =>
          values
            .filter(
              (value) => !overlapped || !paper || value !== "store-unavailable",
            )
            .filter((value, index, all) => value !== all[index - 1]),
        );
        assert.deepEqual(known, [
          [old[0], arrow, "unread 3"],
          overlapped ? [old[1], after] : [old[1]],
          [old[2]],
        ]);
      } finally {
        gate?.release();
        answer.resolve();
        observer?.disconnect();
        unsubscribe?.();
        unregisterTrackingColumn();
        stopService();
      }
    });
  }

  for (const input of [
    "check",
    "coverage",
    "DOI",
    "monitoring",
    "retry",
    "interval",
  ] as const) {
    it(`recomputes the automatic wake after a change in ${input} alone`, async function () {
      const now = Date.parse("2026-12-22T00:00:00Z");
      const hour = 60 * 60 * 1000;
      const ordinaryWake = now + 20 * hour;
      const iso = (value: number) => new Date(value).toISOString();
      const item = await paper("Automatic wake paper");
      const other =
        input === "monitoring" ? await paper("New monitor") : undefined;
      const collection = other
        ? await newCollection("Wake monitor")
        : undefined;
      const f = await emptyFixture();
      const runtime = await running(f);
      f.files.time = now;
      await runtime.write({ papers: [{ path: path(item), monitored: true }] });
      if (collection)
        await runtime.write({
          collections: [
            {
              path: trackerCollectionPath(
                collection.libraryID,
                collection.key,
              )!,
              monitored: true,
            },
          ],
        });
      await recordCitationCoverageSuccess(
        item,
        "W9001",
        iso(now - 25 * 24 * hour),
      );
      const commit = (at: number) =>
        runtime.recordCheck(
          check(f.files, path(item), [], { seed: "W9001", at: iso(at) }),
        );
      await commit(now - 4 * hour);
      // Keep targeted checks out of the comparison so item changes affect
      // only the normal due-paper decision.
      initializeCollectionMonitoringObserver();
      Zotero.Prefs.set(pref("checkMode"), "automatic", true);
      Zotero.Prefs.set(pref("autoCheckIntervalHours"), 24, true);
      Zotero.Prefs.set(pref("autoCheckRecoveryState"), "", true);
      Zotero.Prefs.set(pref("autoCheckPause"), "", true);
      const originalNow = Date.now;
      const timeout = globalThis.setTimeout;
      const clearTimeout = globalThis.clearTimeout;
      const timers = new Map<ReturnType<typeof setTimeout>, number>();
      Date.now = () => now;
      globalThis.setTimeout = ((callback: () => void, delay = 0) => {
        if (delay < 1000) return timeout(callback, delay);
        const id = timeout(() => {}, 2147483647);
        timers.set(id, now + delay);
        return id;
      }) as typeof setTimeout;
      globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
        timers.delete(id);
        clearTimeout(id);
      }) as typeof clearTimeout;
      const probeAt = now + 14 * 24 * hour;
      const decide = (expected: number, description: string) => {
        // Ask again via a real rearm entry point. The same late health wake
        // makes the absence of any earlier paper wake observable.
        scheduleAutomaticHealthProbe(probeAt, () =>
          assert.fail("Future probe ran"),
        );
        assert.deepEqual([...timers.values()], [expected], description);
      };
      try {
        startAutomaticCitationChecks();
        decide(ordinaryWake, "ordinary wake is armed before the input changes");
        switch (input) {
          case "check":
            await commit(now - hour);
            decide(
              now + 23 * hour,
              "a newer committed check advances its next due time",
            );
            break;
          case "coverage": {
            const record = await recordCitationCoverageUnavailable(
              item,
              "openalex-not-found",
              iso(now - 23 * 24 * hour),
            );
            const recheck = Date.parse(record.nextRecheckAt!);
            assert.isAbove(recheck, ordinaryWake);
            assert.isBelow(recheck, probeAt);
            decide(
              recheck,
              "the coverage recheck replaces the earlier due time",
            );
            break;
          }
          case "DOI":
            item.setField("DOI", "");
            await item.saveTx();
            decide(probeAt, "a paper without a DOI contributes no wake");
            break;
          case "monitoring":
            // A collection membership edit changes the effective monitored
            // set while leaving the store's paper summaries alone.
            other!.addToCollection(collection!.id);
            await other!.saveTx();
            decide(
              now + 15000,
              "an unchecked new monitor can be checked at startup",
            );
            other!.removeFromCollection(collection!.id);
            await other!.saveTx();
            decide(
              ordinaryWake,
              "removing the monitor restores the original wake",
            );
            break;
          case "retry": {
            const id = automaticCheckTargetId(item.libraryID, item.key);
            const recovery = recordAutomaticCheckFailure(
              { version: 1, pending: {} },
              id,
              "server",
              now,
            );
            Zotero.Prefs.set(
              pref("autoCheckRecoveryState"),
              serializeAutomaticCheckRecoveryState(recovery),
              true,
            );
            decide(
              now + 5 * 60000,
              "a pending retry replaces the paper's ordinary wake",
            );
            Zotero.Prefs.set(pref("autoCheckRecoveryState"), "", true);
            decide(
              ordinaryWake,
              "clearing the retry restores the ordinary wake",
            );
            break;
          }
          case "interval":
            Zotero.Prefs.set(pref("autoCheckIntervalHours"), 48, true);
            decide(
              now + 44 * hour,
              "the new interval applies to the same last check",
            );
            break;
        }
      } finally {
        scheduleAutomaticHealthProbe(undefined, () => {});
        await stopAutomaticCitationChecks();
        for (const id of timers.keys()) clearTimeout(id);
        Date.now = originalNow;
        globalThis.setTimeout = timeout;
        globalThis.clearTimeout = clearTimeout;
      }
    });
  }
});
