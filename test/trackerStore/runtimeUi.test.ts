import { chooseView } from "../centerToolbar";
import { assert } from "chai";
import * as access from "../../src/modules/trackerStoreAccess";
import { getLocaleID, getString } from "../../src/utils/locale";
import {
  showCitationCenter,
  openCitationCenterReferences,
  disposeCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  initializeLocalCitationLibraryIndex,
  disposeLocalCitationLibraryIndex,
  getLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import { RelationshipService } from "../../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../../src/modules/openAlexRelationships";
import { OpenAlexRequestError } from "../../src/modules/openalex";
import { resolveItemOpenAlexIdentity } from "../../src/modules/doi";
import { notifyCitationUiChanged } from "../../src/modules/citationUiInvalidation";
import { CitationResultListModel } from "../../src/modules/citationResultList";
import { CitationResultCacheStore } from "../../src/modules/citationResultCache";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import { getCitationCheckDiagnostic } from "../../src/modules/citationCheckDiagnostics";
import { citationStatusData } from "../../src/modules/trackingColumn";
import {
  productionRuntimeEnvironment,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type {
  CitationView,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import {
  check,
  JOURNAL,
  HIGH_WRITER,
  MINUTE,
  PAPER_A,
  PAPER_B,
  PREPRINT,
} from "../trackerStoreFixtures";
import { pluginInstance } from "../pluginInstance";
import {
  a,
  b,
  assertCurrentCenterCards,
  assertView,
  assertFresh,
  cleanupRuntime,
  deferred,
  emptyFixture,
  fakeCitingService,
  fakeLibrary,
  fakeItem,
  failCitationValue,
  citingWork,
  fixture,
  mapCitationValue,
  openCenter as openFixtureCenter,
  pause,
  publicationCases,
  type PublicationDrivers,
  reminderBadges,
  running,
  until,
  visible,
  settledValue,
  checkSettled,
  pendingPrevious,
} from "./fixtures";
import { registerFixtureItemMenu, whenLatestMenuSettled } from "./menuFixture";
import { day, supported } from "./records";

const effectCases = publicationCases("ui");
// The transformation tests need multiple model slices while showing one page.
const MODEL_FIXTURE_WORKS = 1100;

async function waitForGate(
  entered: Promise<void>,
  description = "the real command reached its store transaction",
) {
  let reached = false;
  void entered.then(() => {
    reached = true;
  });
  await until(() => reached, description);
}

const openCenter = (item: Zotero.Item) =>
  openFixtureCenter(item, showCitationCenter);

function action(
  win: Window,
  kind: "read" | "unread",
): HTMLButtonElement | null {
  return win.document.querySelector(
    '[data-citation-read-action="' + kind + '"]',
  );
}

function cardWithTitle(win: Window, title: string): HTMLElement | undefined {
  return Array.from<HTMLElement>(win.document.querySelectorAll(".cc-card"))
    .filter((card) => visible(win, card))
    .find((card) => card.querySelector("h3")?.textContent?.trim() === title);
}

function reminderState(
  win: Window,
  title: string,
): ReturnType<typeof reminderBadges>[number] | undefined {
  const states = reminderBadges(win, cardWithTitle(win, title));
  return states.length === 1 ? states[0] : undefined;
}

async function settled(win: Window, view: string) {
  const wait = (
    access as unknown as {
      whenUnreadViewSettled: (window: Window, view: string) => Promise<void>;
    }
  ).whenUnreadViewSettled;
  assert.isFunction(wait, "production completion observation for " + view);
  await wait(win, view);
}

function assertUnavailableDetail(win: Window) {
  const detail = win.document.getElementById("citation-center-paper-detail");
  assert.exists(detail, "selected detail remains mounted");
  assert.equal(
    detail!.getAttribute("data-unread-availability"),
    "unavailable",
    "failed detail is explicitly unavailable",
  );
  assert.isTrue(
    [
      ...(detail!.matches("[data-unread-marker]") ? [detail!] : []),
      ...detail!.querySelectorAll("[data-unread-marker]"),
    ].some(
      (marker) =>
        visible(win, marker) &&
        Boolean(
          marker.textContent?.trim() || marker.getAttribute("aria-label"),
        ),
    ),
    "selected detail has its own visible unavailable marker",
  );
  assert.isFalse(
    [
      ...detail!.querySelectorAll(".cc-card, [data-citation-result-entry-id]"),
    ].some((card) => visible(win, card)),
    "failed detail withdraws all stale citation cards",
  );
  assert.isFalse(
    [
      ...detail!.querySelectorAll<HTMLButtonElement>(
        "[data-citation-read-action]",
      ),
    ].some((button) => visible(win, button) && !button.disabled),
    "failed detail disables every dependent read and unread action",
  );
}

async function showAll(win: Window) {
  await until(
    () =>
      Boolean(win.document.querySelector("[data-center-filter]")) &&
      Boolean(win.document.getElementById("citation-center-paper-detail")),
    "filter available",
  );
  chooseFilter(win, "all");
}

function chooseFilter(win: Window, value: string) {
  const filter = win.document.querySelector<XULMenuListElement>(
    "[data-center-filter]",
  )!;
  filter.value = value;
  const event = win.document.createEvent("Event");
  event.initEvent("command", true, true);
  filter.dispatchEvent(event);
}

function selectSidebarPaper(win: Window, key: string) {
  const row = win.document.querySelector<HTMLButtonElement>(
    `[data-citation-center-paper-key$="${key}"]`,
  );
  assert.exists(row, "the sidebar offers " + key);
  row!.click();
}

function sidebarFilter(win: Window, filter: "monitored" | "unread") {
  const button = win.document.querySelector<HTMLButtonElement>(
    "#citation-center-filter-" + (filter === "monitored" ? "all" : filter),
  );
  assert.exists(button, "the sidebar offers " + filter);
  button!.click();
}

function switchView(win: Window, value: "citations" | "citations-map") {
  chooseView(win.document, value);
}

const detailRow = "[data-citation-result-entry-id]";
const readAction = "[data-citation-read-action]";

function visibleDetailRows(win: Window) {
  return [...win.document.querySelectorAll(detailRow)].filter((row) =>
    visible(win, row),
  );
}

function visibleDetailWork(win: Window, work: string) {
  return visibleDetailRows(win).find((row) =>
    row.getAttribute("data-citation-result-entry-id")?.endsWith("/" + work),
  );
}

function rowHasEnabledAction(win: Window, row: Element) {
  return [...row.querySelectorAll<HTMLButtonElement>(readAction)].some(
    (button) => visible(win, button) && !button.disabled,
  );
}

/** "Unavailable" is visible at once; the line of "updating" shows after a second. */
function unreadQualification(win: Window, element: Element): boolean {
  const host = element.closest("[data-unread-availability]");
  const state = host?.getAttribute("data-unread-availability");
  return (
    (state === "updating" || state === "unavailable") &&
    [host!, ...host!.querySelectorAll("[data-unread-marker]")].some(
      (marker) =>
        marker.hasAttribute("data-unread-marker") &&
        (state === "updating" || visible(win, marker)) &&
        Boolean(
          marker.textContent?.trim() || marker.getAttribute("aria-label"),
        ),
    )
  );
}

describe("real tracker-store user actions", function () {
  this.timeout(30000);
  let library: ReturnType<typeof fakeLibrary>;
  const globals = globalThis as unknown as Record<string, unknown>;
  let previousAddon: unknown;
  let previousToolkit: unknown;

  beforeEach(function () {
    library = fakeLibrary();
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    const instance = pluginInstance();
    assert.exists(instance, "installed scaffold plugin");
    globals.addon = instance;
    globals.ztoolkit = instance!.data.ztoolkit;
    initializeLocalCitationLibraryIndex();
  });

  afterEach(async function () {
    try {
      disposeCitationCenter();
      disposeLocalCitationLibraryIndex();
      await cleanupRuntime();
    } finally {
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
      library.restore();
    }
  });

  async function readyFixture(f?: Awaited<ReturnType<typeof fixture>>) {
    f ??= await fixture();
    const runtime = await running(f);
    await runtime.write({
      papers: [
        { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
        { path: PAPER_B, coverage: supported(b.doi, "W9002", day(2)) },
      ],
    });
    invalidateEffectiveMonitoringIndex();
    return { f, runtime };
  }

  async function seedLongDetail(
    f: Awaited<ReturnType<typeof fixture>>,
    sparseDoi = false,
    numberedWorkCount = 79,
  ) {
    const { runtime } = await readyFixture(f);
    const numberedWorks = Array.from(
      { length: numberedWorkCount },
      (_, index) => "W" + (10000 + index),
    );
    const works = ["W2", ...numberedWorks];
    await runtime.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        ...works.map((id) =>
          sparseDoi && id === "W2"
            ? {
                id,
                facts: {
                  ...PREPRINT,
                  doi: "10.1000/outside-fixture",
                  title: "W2",
                },
              }
            : id,
        ),
      ]),
    );
    const gateway = runtime as typeof runtime & Pick<TrackerStore, "apply">;
    const markAll = (read: boolean) =>
      gateway.apply({
        works: works.map((id) => ({
          id,
          mark: {
            value: read,
            stamp: { sequence: read ? 10000 : 10001, writer: HIGH_WRITER },
          },
        })),
      });
    return { runtime, markAll, numberedWorks };
  }

  async function longDetail(
    f?: Awaited<ReturnType<typeof fixture>>,
    sparseDoi = false,
    numberedWorkCount?: number,
  ) {
    const seeded = await seedLongDetail(
      f ?? (await fixture()),
      sparseDoi,
      numberedWorkCount,
    );
    const win = await openCenter(library.items[0]);
    await showAll(win);
    const more = () =>
      win.document.querySelector<HTMLButtonElement>(
        "#citation-paper-results-more",
      );
    await until(
      () => visible(win, more()) && visibleDetailRows(win).length === 50,
      "the selected paper has 50 visible results and at least one more page",
    );
    await settled(win, "center-detail");
    return { win, ...seeded, more };
  }

  async function addSidebarPapers(
    runtime: Awaited<ReturnType<typeof running>>,
    count: number,
  ) {
    const papers = Array.from({ length: count }, (_, index) => {
      const key = String(10000000 + index);
      const doi = "10.1000/" + key;
      const item = fakeItem({ ...a, key, title: "Paper " + index, doi });
      Object.defineProperty(item, "id", { value: 1000 + index });
      library.items.push(item);
      return {
        path: "users/7/items/" + key,
        monitored: true,
        coverage: supported(doi, "W" + (20000 + index), day(2)),
      };
    });
    await runtime.write({ papers });
    return papers.map(({ path, coverage }) => ({
      path,
      seed: coverage.seedOpenAlexId!,
    }));
  }

  // Supply only the graph's external metadata and the local item lookup.
  // The real Center, MapPane, dropdown, store and publication path run.
  async function mapFixture(
    includeSecondMonitoredNode = false,
    readOnlyDetail = false,
  ) {
    const originalGet = Zotero.Items.get;
    const originalGetAll = Zotero.Items.getAll;
    const originalGetAsync = Zotero.Items.getAsync;
    const originalAddon = globals.addon;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        const work = (id: string) => ({
          id,
          title: id,
          doi:
            id === "W9001"
              ? `https://doi.org/${a.doi}`
              : id === "W9002"
                ? readOnlyDetail
                  ? b.doi
                  : `https://doi.org/${b.doi}`
                : null,
          referenced_works: ["W1", "W2", "W3"].includes(id)
            ? ["W9001", "W9002"]
            : id === "W9002" && includeSecondMonitoredNode
              ? ["W9001"]
              : [],
          cited_by_count:
            id === "W9001" || id === "W9002"
              ? includeSecondMonitoredNode && id === "W9001"
                ? 4
                : 2
              : 0,
        });
        if (query.kind === "work") {
          const id =
            query.target.kind === "id"
              ? query.target.value
              : query.target.value === a.doi
                ? "W9001"
                : "W9002";
          return work(id);
        }
        if (query.kind === "citing") {
          const ids =
            includeSecondMonitoredNode && query.id === "W9001"
              ? ["W1", "W2", "W3", "W9002"]
              : ["W1", "W2"];
          return {
            results: ids.map(work),
            meta: { count: ids.length, next_cursor: null },
          };
        }
        return { results: query.ids.map(work) };
      }),
    );
    globals.addon = {
      ...pluginInstance()!,
      data: { ...pluginInstance()!.data, relationships: service },
    };
    Zotero.Items.get = ((id: number) =>
      library.items.find((item) => item.id === id) ||
      false) as typeof originalGet;
    Zotero.Items.getAll = (async (
      _libraryID,
      _onlyTopLevel,
      _includeDeleted,
      asIDs,
    ) =>
      asIDs
        ? library.items.map((item) => item.id)
        : library.items) as typeof originalGetAll;
    Zotero.Items.getAsync = (async (ids: number | number[]) =>
      Array.isArray(ids)
        ? library.items.filter((item) => ids.includes(item.id))
        : library.items.find((item) => item.id === ids) ||
          false) as typeof originalGetAsync;
    const restore = async () => {
      disposeCitationCenter();
      await service.dispose();
      Zotero.Items.get = originalGet;
      Zotero.Items.getAll = originalGetAll;
      Zotero.Items.getAsync = originalGetAsync;
      globals.addon = originalAddon;
      if (access.activeTrackerRuntime(true))
        await access.rebuildTrackerLibraryIndex();
    };
    try {
      disposeLocalCitationLibraryIndex();
      initializeLocalCitationLibraryIndex();
      const index = await getLocalCitationLibraryIndex();
      assert.isTrue(index.has(a.doi), "index.has(a.doi) must be true");
      // The fixture swapped the library without a Zotero notice. An open
      // runtime needs that change published explicitly; leave cold startup
      // for the W-11 test (or the runtime that this fixture's caller starts).
      if (access.activeTrackerRuntime(true))
        await access.rebuildTrackerLibraryIndex();
      return restore;
    } catch (error) {
      await restore();
      throw error;
    }
  }

  it("W-11 a Center opening scans a cold or failed index once and reuses a current index twice", async function () {
    const restore = await mapFixture();
    const getAll = Zotero.Items.getAll;
    let scans = 0;
    let fail = false;
    const count = async () => {
      const win = await openCenter(library.items[0]);
      await settled(win, "center-detail");
      disposeCitationCenter();
      await until(
        () => win.closed,
        "the preceding Center closes before reopening",
      );
      return scans;
    };
    try {
      assert.equal(
        access.trackerLibraryIndex().kind,
        "pending",
        "this suite has not built the shared index",
      );
      Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
        if (args[3]) {
          scans++;
          if (fail) throw new Error("W-11 failed native enumeration");
        }
        return getAll.apply(Zotero.Items, args);
      }) as typeof getAll;
      assert.equal(await count(), 1, "guard: the first opening builds once");
      fail = true;
      await Promise.allSettled([access.rebuildTrackerLibraryIndex()]);
      assert.equal(access.trackerLibraryIndex().kind, "failed");
      fail = false;
      assert.equal(
        await count(),
        3,
        "guard: an opening retries a failed index once",
      );
      await running(await emptyFixture());
      await access.whenUnreadViewSettled(undefined, "column");
      assert.equal(access.trackerLibraryIndex().kind, "value");
      const before = scans;
      assert.deepEqual(
        [await count(), await count()],
        [before, before],
        "two more openings reuse the current index",
      );
    } finally {
      Zotero.Items.getAll = getAll;
      await restore();
    }
  });

  for (const scanState of ["pending", "failed"] as const) {
    it(`A-1 the real map qualifies unread fields during its ${scanState} Center library scan`, async function () {
      const { runtime } = await readyFixture();
      const restore = await mapFixture();
      const getAll = Zotero.Items.getAll;
      const entered = deferred();
      const release = deferred();
      const scanError = new Error("Center library scan failed");
      let failingScan = true;
      let scanRejected = false;
      try {
        const win = await openCenter(library.items[0]);
        await showAll(win);
        await until(() => Boolean(action(win, "read")), "initial Center list");
        switchView(win, "citations-map");
        const map = win.document.getElementById("citation-center-map")!;
        const highlight = () =>
          map.querySelector('[data-map-node="W2"].map-unread');
        const unread = () =>
          win.document.querySelector(
            '[data-center-filter] menuitem[value="map-unread"]',
          )!;
        const countLabel = (count: number) =>
          getString("result-filter-count", {
            args: { label: getString("result-filter-new-citations"), count },
          });
        const geometry = () =>
          [...map.querySelectorAll("[data-map-node]")]
            .map((node) => {
              const position = (node as unknown as SVGGElement).transform
                .baseVal[0]?.matrix;
              return [
                node.getAttribute("data-map-node"),
                position?.e,
                position?.f,
              ];
            })
            .sort((left, right) =>
              String(left[0]).localeCompare(String(right[0])),
            );
        await until(
          () =>
            Boolean(highlight()) &&
            unread().getAttribute("label") === countLabel(1),
          "the map has its initial graph and one confirmed unread citation",
        );
        const before = geometry();
        assert.isAbove(
          before.length,
          1,
          "the displayed graph includes citing works",
        );
        const citations = runtime.citations.bind(runtime);
        let reads = 0;
        runtime.citations = async (path) => {
          if (path === PAPER_A) reads++;
          return citations(path);
        };
        // Expire the same cached library scan that the native library-scope
        // signal invalidates. Opening the map or rebuilding the gateway's
        // membership index alone would leave this input ready.
        disposeLocalCitationLibraryIndex();
        initializeLocalCitationLibraryIndex();
        Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
          if (failingScan) {
            entered.resolve();
            await release.promise;
            if (scanState === "failed") {
              scanRejected = true;
              throw scanError;
            }
          }
          return getAll(...args);
        }) as typeof getAll;
        notifyCitationUiChanged({ kind: "library-scope" });
        await waitForGate(entered.promise, "the Center began its library scan");
        if (scanState === "failed") {
          release.resolve();
          await until(
            () => scanRejected,
            "the actual Center library scan rejected",
          );
        } else {
          // Paint the already shown All filter while the scan is held.
          const filter = win.document.querySelector<XULMenuListElement>(
            "[data-center-filter]",
          )!;
          filter.value = "map-all";
          const event = win.document.createEvent("Event");
          event.initEvent("command", true, true);
          filter.dispatchEvent(event);
        }
        const unavailable = () =>
          map.getAttribute("data-unread-availability") === "unavailable" &&
          unreadQualification(win, map);
        await until(
          () =>
            unavailable() || unread().getAttribute("label") === countLabel(0),
          "the map repaints after a Center membership change",
        );
        assert.isTrue(
          unavailable(),
          `the ${scanState} Center membership scan visibly makes the map's unread fields unavailable`,
        );
        assert.notEqual(
          unread().getAttribute("label"),
          countLabel(0),
          "unknown membership never yields a confirmed zero",
        );
        assert.isTrue(
          unread().hasAttribute("disabled"),
          "the unread filter is off without membership",
        );
        assert.isFalse(
          rowHasEnabledAction(win, map),
          "the graph offers no enabled unread action",
        );
        assert.notExists(
          highlight(),
          "a graph with unknown membership displays no confirmed highlight",
        );
        assert.deepEqual(
          geometry(),
          before,
          "node positions and membership survive unavailable unread state",
        );

        const beforeRecovery = reads;
        failingScan = false;
        release.resolve();
        if (scanState === "failed")
          notifyCitationUiChanged({ kind: "library-scope" });
        await until(
          () =>
            reads > beforeRecovery &&
            Boolean(highlight()) &&
            !unread().hasAttribute("disabled") &&
            unread().getAttribute("label") === countLabel(1) &&
            !unreadQualification(win, map),
          "a successful Center scan causes a fresh card read and restores authoritative unread state",
        );
        assert.deepEqual(geometry(), before, "recovery preserves the graph");
      } finally {
        failingScan = false;
        release.resolve();
        await restore();
      }
    });
  }

  for (const outcome of ["success", "not-found"] as const) {
    it(`A-4 the ${outcome} response for a former DOI supplies no coverage for the new DOI`, async function () {
      const f = await emptyFixture();
      let raw!: TrackerStore;
      f.environment.onStoreOpened = (store) => {
        raw = store;
      };
      await running(f);
      const metadata = { ...a };
      const replacementDoi = "10.1000/replacement";
      const item = fakeItem(metadata);
      library.items[0] = item;
      const entered = deferred();
      const release = deferred();
      const requests: string[] = [];
      const lookup = async (doi: string) => {
        requests.push(doi);
        if (doi === a.doi) {
          entered.resolve();
          await release.promise;
          if (outcome === "not-found")
            throw new OpenAlexRequestError("not-found", 404);
          return { id: "https://openalex.org/W9001", cited_by_count: 1 };
        }
        return { id: "https://openalex.org/W9002", cited_by_count: 2 };
      };
      const old = Promise.allSettled([
        resolveItemOpenAlexIdentity(item, { lookup }),
      ]);
      try {
        await waitForGate(
          entered.promise,
          "the resolver began looking up the original DOI",
        );
        metadata.doi = replacementDoi;
        release.resolve();
        await old;
        const staleCoverage = (await raw.paper(PAPER_A))?.coverage ?? undefined;
        // Use the ordinary resolver with its cache enabled: a stale positive
        // answer would bypass the lookup, and a stale 404 would suppress it.
        const [fresh] = await Promise.allSettled([
          resolveItemOpenAlexIdentity(item, { lookup }),
        ]);
        assert.deepEqual(
          {
            staleCoverage,
            requests,
            resolved: fresh.status === "fulfilled" ? fresh.value : undefined,
            storedSeed: (await raw.paper(PAPER_A))?.coverage?.seedOpenAlexId,
          },
          {
            staleCoverage: undefined,
            requests: [a.doi, replacementDoi],
            resolved: { doi: replacementDoi, seedOpenAlexId: "W9002" },
            storedSeed: "W9002",
          },
          "only the new DOI's own lookup may establish coverage for it",
        );
      } finally {
        release.resolve();
        await old;
      }
    });
  }

  it("T1 the real map toolbar and populated graph visibly distinguish a partial unread count", async function () {
    const { f, runtime } = await readyFixture();
    await runtime.recordCheck(check(f.files, PAPER_B, ["W1", "W2", "W3"]));
    const restore = await mapFixture(true);
    const release = deferred();
    try {
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(() => Boolean(action(win, "read")), "initial list");
      const citations = runtime.citations.bind(runtime);
      let aReturned = false;
      let bEntered = false;
      runtime.citations = async (path) => {
        const cards = await citations(path);
        if (path === PAPER_A) aReturned = true;
        if (path === PAPER_B) {
          bEntered = true;
          await release.promise;
        }
        return cards;
      };
      const label = () =>
        win.document
          .querySelector('[data-center-filter] menuitem[value="map-unread"]')
          ?.getAttribute("label");
      const confirmed = (count: number) =>
        getString("result-filter-count", {
          args: { label: getString("result-filter-new-citations"), count },
        });
      switchView(win, "citations-map");
      await until(
        () =>
          aReturned &&
          bEntered &&
          Boolean(
            win.document.querySelector(
              '#citation-center-map [data-map-node="W3"]',
            ),
          ),
        "A's cards returned while the visible monitored B's cards are held",
      );
      assert.isNotEmpty(label() ?? "", 'label() ?? "" must be nonempty');
      assert.notInclude(
        [confirmed(0), confirmed(1), confirmed(2), confirmed(3), confirmed(4)],
        label(),
        "a partial map cannot present a confirmed unread count",
      );
      const unavailableMarker = () =>
        Array.from<Element>(
          win.document.querySelectorAll(
            '[data-unread-availability="unavailable"]',
          ),
        ).some(
          (marker) =>
            visible(win, marker) &&
            Boolean(
              marker.textContent?.trim() || marker.getAttribute("aria-label"),
            ),
        );
      await until(
        unavailableMarker,
        "the populated map under All visibly indicates unknown unread state",
      );
      const filter = win.document.querySelector<XULMenuListElement>(
        "[data-center-filter]",
      )!;
      filter.value = "map-unread";
      const event = win.document.createEvent("Event");
      event.initEvent("command", true, true);
      filter.dispatchEvent(event);
      await until(
        unavailableMarker,
        "the Unread filter also displays the marker",
      );
      filter.value = "map-all";
      filter.dispatchEvent(event);
      release.resolve();
      await until(
        () =>
          label() === confirmed(2) &&
          Boolean(
            win.document.querySelector(
              '#citation-center-map [data-map-node="W2"].map-unread',
            ),
          ) &&
          Boolean(
            win.document.querySelector(
              '#citation-center-map [data-map-node="W3"].map-unread',
            ),
          ),
        "both monitored papers' authoritative cards confirm the two unread nodes",
      );
    } finally {
      release.resolve();
      await restore();
    }
  });

  type CheckAllEnd = "completes" | "cancel" | "failed record" | "store stops";
  for (const end of [
    "completes",
    "cancel",
    "failed record",
    "store stops",
  ] as CheckAllEnd[]) {
    it(`Check All records each paper before it asks for the next: ${end}`, async function () {
      const { f, runtime } = await readyFixture();
      const papers = new Map([
        ["W9001", { data: a, item: library.items[0], path: PAPER_A }],
        ["W9002", { data: b, item: library.items[1], path: PAPER_B }],
      ]);
      const asked: string[] = [];
      const answers = new Map(
        [...papers.keys()].map((seed) => [seed, deferred()]),
      );
      const restore = await fakeCitingService(f, () =>
        ["W1", "W2", "W3", "W4"].map((work) => citingWork(work)),
      );
      const request = Zotero.HTTP.request;
      Zotero.HTTP.request = (async (...args: Parameters<typeof request>) => {
        const seed = /cites:(W\d+)/.exec(decodeURIComponent(args[1]))![1];
        asked.push(seed);
        await answers.get(seed)!.promise;
        return request(...args);
      }) as typeof request;
      const recordCheck = runtime.recordCheck.bind(runtime);
      try {
        const win = await openCenter(library.items[0]);
        const button = win.document.getElementById(
          "citation-center-refresh-all",
        ) as HTMLButtonElement;
        const idle = () =>
          button.getAttribute("aria-label") ===
          getString("citation-center-refresh-all");
        const shown = (seed: string) => {
          const { kind, label } = citationStatusData(papers.get(seed)!.item);
          return (kind + " " + label).trim();
        };
        const inList = (seed: string, unread: number) =>
          win.document
            .querySelector(
              `[data-citation-center-paper-key$="${papers.get(seed)!.data.key}"]`,
            )
            ?.getAttribute("aria-label")
            ?.includes(getString("result-unread", { args: { count: unread } }));
        const messages = () =>
          [
            ...win.document.querySelectorAll(
              '[data-feedback-scope="sidebar"] .cc-pane-message',
            ),
          ].map((message) => message.textContent!.replace(/✕$/, ""));
        await until(() => !button.disabled, "Check All is offered");
        /** The word that is seen, and what turns beside it. */
        const looks = () => [
          [...button.querySelectorAll("[data-word]")]
            .filter((word) => visible(win, word))
            .map((word) => word.textContent)
            .join(),
          win.getComputedStyle(button.querySelector(".cc-sign")!)!
            .animationName,
        ];
        const checkAll = getString("citation-center-refresh-all");
        assert.deepEqual(looks(), [checkAll, "none"]);
        button.click();
        await until(() => asked.length === 1, "the first paper is asked for");
        const checking = getString("citation-center-checking");
        const reducedMotion = "ui.prefersReducedMotion";
        try {
          for (const [reduced, turns] of [
            [0, "cc-turn"],
            [1, "none"],
          ] as const) {
            Services.prefs.setIntPref(reducedMotion, reduced);
            await until(
              () => looks().join() === [checking, turns].join(),
              `the word and what turns, reduced motion ${reduced}`,
            );
          }
        } finally {
          Services.prefs.clearUserPref(reducedMotion);
        }
        const [first] = asked;
        const second = first === "W9001" ? "W9002" : "W9001";
        assert.deepEqual(
          [shown(first), shown(second)],
          ["checking", "unread 1"],
        );
        if (end === "failed record")
          runtime.recordCheck = (check, step) =>
            check.paper === papers.get(first)!.path
              ? Promise.reject(new Error("injected failure of the record"))
              : recordCheck(check, step);
        if (end === "store stops")
          f.files.onStep = async (step) => {
            if (step === "after-commit")
              throw new Error("the store stops after the commit");
          };
        answers.get(first)!.resolve();

        if (end === "store stops") {
          await until(idle, "Check All ends with the store");
          assert.isTrue(runtime.stopped);
          assert.deepEqual(asked, [first], "no other paper is asked for");
          assert.notInclude(
            messages(),
            getString("citation-center-refresh-all-failed", {
              args: { failed: 1, total: 2 },
            }),
            "the store's failure is not counted as the paper's",
          );
          assert.lengthOf(messages(), 1);
          return;
        }

        await until(() => asked.length === 2, "the second paper is asked for");
        const ended = end === "failed record" ? "failed" : "unread 3";
        assert.deepEqual(
          [shown(first), shown(second)],
          [ended, "checking"],
          "only the paper being checked has the arrow",
        );
        await until(
          () => inList(first, end === "failed record" ? 1 : 3) === true,
          "the list of the Center has the number while the second is asked for",
        );
        assert.isTrue(inList(second, 1));
        if (end === "cancel") button.click();
        answers.get(second)!.resolve();
        await until(idle, "Check All ends");
        const last = end === "cancel" ? 1 : 3;
        await until(
          () => inList(second, last) === true,
          "the list has the last number",
        );
        assert.deepEqual(
          [shown(first), shown(second)],
          [ended, "unread " + last],
        );
        assert.deepEqual(
          messages(),
          end === "failed record"
            ? [
                getString("citation-center-refresh-all-failed", {
                  args: { failed: 1, total: 2 },
                }),
              ]
            : [],
        );
      } finally {
        f.files.onStep = undefined;
        runtime.recordCheck = recordCheck;
        for (const answer of answers.values()) answer.resolve();
        restore();
      }
    });
  }

  for (const mapDuringSecondBatch of [false, true]) {
    it(
      mapDuringSecondBatch
        ? "T2 Refresh All on the map invalidates hidden citation detail before returning to the list"
        : "T2 Refresh All renders store reminder states and version matches on each batch",
      async function () {
        const { f, runtime } = await readyFixture();
        const preprint = { ...PREPRINT, title: PREPRINT.title + "." };
        const journal = { ...JOURNAL, title: JOURNAL.title + "!" };
        let split = false;
        let requests = 0;
        const restore = await fakeCitingService(f, () => {
          requests++;
          return [
            citingWork("W1"),
            citingWork("W2", preprint),
            citingWork(
              "W3",
              split ? { ...journal, firstAuthor: "Alice Jones" } : journal,
            ),
          ];
        });
        let restoreMap: (() => Promise<void>) | undefined;
        try {
          if (mapDuringSecondBatch) restoreMap = await mapFixture();
          const win = await openCenter(library.items[0]);
          await showAll(win);
          await until(() => Boolean(action(win, "read")), "initial list");
          const refresh = win.document.getElementById(
            "citation-center-refresh-all",
          ) as HTMLButtonElement;
          const versions = () =>
            visible(
              win,
              cardWithTitle(win, preprint.title)?.querySelector(
                '[data-citation-version-work="W3"]',
              ),
            );
          refresh.click();
          await until(
            () =>
              requests >= 2 &&
              Boolean(cardWithTitle(win, journal.title)) &&
              refresh.getAttribute("aria-label") ===
                getString("citation-center-refresh-all"),
            "first batch completes",
          );
          assert.equal(
            reminderState(win, preprint.title),
            "unread",
            'reminderState(win, preprint.title) must equal "unread"',
          );
          assert.equal(
            reminderState(win, journal.title),
            "unread",
            'reminderState(win, journal.title) must equal "unread"',
          );
          assert.deepEqual(
            [...cardWithTitle(win, preprint.title)!.children].map(
              (line) => line.classList[0],
            ),
            [
              "cc-result-head",
              "cc-card-meta",
              "cc-card-versions",
              "cc-card-status",
              "cc-card-actions",
            ],
            "the versions with the details, the actions last",
          );
          assert.isTrue(
            versions(),
            "batch must render counterpart label from the store",
          );
          await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
          await until(
            () => reminderState(win, journal.title) === "read",
            "both versions become read",
          );
          split = true;
          if (mapDuringSecondBatch) {
            switchView(win, "citations-map");
            await until(
              () =>
                Boolean(
                  win.document.querySelector(
                    '#citation-center-map [data-map-node="W9001"]',
                  ),
                ),
              "the map is drawn before the second batch",
            );
          }
          refresh.click();
          await until(
            () =>
              requests >= 4 &&
              refresh.getAttribute("aria-label") ===
                getString("citation-center-refresh-all"),
            "second batch completes",
          );
          if (mapDuringSecondBatch) {
            assert.equal(
              settledValue(runtime.projection.summary(PAPER_A))?.unreadCount,
              1,
              "the hidden batch committed the split",
            );
            const hiddenDetail = win.document.getElementById(
              "citation-center-paper-detail",
            );
            assert.exists(
              hiddenDetail,
              "hidden detail has observable validity before switching views",
            );
            const state = hiddenDetail!.getAttribute(
              "data-unread-availability",
            );
            if (state === "current") {
              assert.isFalse(
                Boolean(
                  hiddenDetail!.querySelector(
                    '[data-citation-version-work="W3"]',
                  ),
                ),
                "a current hidden detail already reflects the committed split",
              );
              const badges = [...hiddenDetail!.querySelectorAll(".cc-card")]
                .find(
                  (card) =>
                    card.querySelector("h3")?.textContent?.trim() ===
                    journal.title,
                )
                ?.querySelectorAll(".cc-state");
              assert.include(
                [...(badges ?? [])].map((badge) => badge.textContent?.trim()),
                getString("result-unread-label"),
                '[...(badges ?? [])].map((badge) => badge.textContent?.trim()) must include getString("result-unread-label")',
              );
            } else {
              // Which of the two depends on whether the newer read has arrived
              // before its repaint. The old cards may stay, with their actions,
              // when the pane says that they are updating.
              assert.include(
                ["unavailable", "updating"],
                state,
                "hidden old detail is not current before a later signal",
              );
              assert.equal(
                hiddenDetail!
                  .querySelector(":scope > [data-unread-marker]")
                  ?.getAttribute("data-unread-marker"),
                state,
                "the hidden old detail has the line that says so",
              );
              if (state === "unavailable")
                assert.isFalse(
                  [
                    ...hiddenDetail!.querySelectorAll<HTMLButtonElement>(
                      "[data-citation-read-action]",
                    ),
                  ].some((button) => !button.disabled),
                  "an unavailable hidden detail offers no action",
                );
            }
            switchView(win, "citations");
            await showAll(win);
            await until(
              () =>
                reminderState(win, preprint.title) === "read" &&
                reminderState(win, journal.title) === "unread" &&
                !versions(),
              "returning reveals the current split and unread state",
            );
          }
          assert.equal(
            reminderState(win, preprint.title),
            "read",
            'reminderState(win, preprint.title) must equal "read"',
          );
          assert.equal(
            reminderState(win, journal.title),
            "unread",
            'reminderState(win, journal.title) must equal "unread"',
          );
          assert.isFalse(versions(), "versions() must be false");
          await assertFresh(f, runtime);
        } finally {
          try {
            await restoreMap?.();
          } finally {
            restore();
          }
        }
      },
    );
  }

  it("T2 a committed selected-paper check survives rejection of the real caller's unread accounting", async function () {
    const f = await fixture();
    let committed = false;
    let injectFailure = true;
    let attempts = 0;
    let readCommitted: TrackerStore["citations"];
    f.environment.onStoreOpened = (store) => {
      const read = store.citations.bind(store);
      readCommitted = read;
      store.citations = async (path) => {
        const cards = await read(path);
        if (
          injectFailure &&
          path === PAPER_A &&
          cards.some((card) => card.work === "W3")
        ) {
          committed = true;
          attempts++;
          throw new Error(
            "injected post-commit selected-paper card read failure",
          );
        }
        return cards;
      };
    };
    const { runtime } = await readyFixture(f);
    await runtime.recordCheck(
      check(f.files, PAPER_A, ["W1", { id: "W2", facts: PREPRINT }]),
    );
    const restore = await fakeCitingService(f, () => [
      citingWork("W1"),
      citingWork("W2", PREPRINT),
      citingWork("W3"),
    ]);
    try {
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(
        () => reminderState(win, PREPRINT.title!) === "unread",
        "initial reminder",
      );

      const refresh = win.document.getElementById(
        "citation-center-refresh-selected",
      ) as HTMLButtonElement;
      refresh.click();
      await until(
        () => attempts > 0 && committed,
        "committed check reached the failed card read",
      );
      await until(() => {
        const detail = win.document.getElementById(
          "citation-center-paper-detail",
        );
        return (
          detail?.getAttribute("data-unread-availability") === "unavailable" &&
          reminderState(win, PREPRINT.title!) === undefined &&
          (!visible(win, action(win, "read")) ||
            Boolean(action(win, "read")?.disabled))
        );
      }, "gateway-owned settlement suspends stale reminders without a caller notice");
      assert.isFalse(
        visible(win, action(win, "unread")) && !action(win, "unread")?.disabled,
        'visible(win, action(win, "unread")) && !action(win, "unread")?.disabled must be false',
      );
      await until(
        () =>
          checkSettled(
            runtime.projection.summary(PAPER_A),
            (summary) => summary?.unreadCount === 2,
          ),
        "check itself committed",
      );
      await until(
        () => getCitationCheckDiagnostic(a)?.lastStatus === "failed",
        "the actual caller reports its failed post-commit accounting",
      );
      assert.isTrue(
        (await readCommitted!(PAPER_A)).some(
          (card) => card.work === "W3" && card.unread,
        ),
        "committed reminder exists before recovery",
      );
      // Recovery via reopening reads the committed W3; the failed accounting
      // must not lose its reminder or claim the refresh was acknowledged.
      disposeCitationCenter();
      injectFailure = false;
      f.files.onStep = undefined;
      await stopTrackerRuntime();
      await running(f);
      invalidateEffectiveMonitoringIndex();
      const reopened = await openCenter(library.items[0]);
      await showAll(reopened);
      await until(
        () => reminderState(reopened, "W3") === "unread",
        "reopened detail has committed reminder",
      );
    } finally {
      restore();
    }
  });

  it("T2 an open list loses stale cards when only its independent card reread fails", async function () {
    const f = await fixture();
    let readCommitted: TrackerStore["citations"];
    let failed = 0;
    let fail = false;
    f.environment.onStoreOpened = (store) => {
      readCommitted = store.citations.bind(store);
      store.citations = async (path) => {
        if (fail && path === PAPER_A) {
          failed++;
          throw new Error("selected card reread failed");
        }
        return readCommitted(path);
      };
    };
    const { runtime } = await readyFixture(f);
    const win = await openCenter(library.items[0]);
    await showAll(win);
    await until(
      () => Boolean(action(win, "read")),
      "initial list has an unread action",
    );
    fail = true;
    try {
      await runtime
        .mark({ paper: PAPER_B, work: "W2", read: true })
        .catch(() => undefined);
      await until(() => failed > 0, "the real open list requested a new read");
      assert.isTrue(runtime.projection.ready, "summary reads still succeed");
      assert.equal(
        settledValue(runtime.projection.summary(PAPER_A))?.unreadCount,
        0,
        "runtime.projection.summary(PAPER_A)?.unreadCount must equal 0",
      );
      assert.isFalse(
        (await readCommitted!(PAPER_A)).some((card) => card.unread),
        "committed mark exists before recovery",
      );
      await until(
        () =>
          win.document
            .getElementById("citation-center-paper-detail")
            ?.getAttribute("data-unread-availability") === "unavailable",
        "the selected list is unavailable",
      );
      assert.isFalse(
        [...win.document.querySelectorAll(".cc-card")].some((card) =>
          visible(win, card),
        ),
        "no stale cards survive",
      );
      assert.isFalse(
        visible(win, action(win, "read")) && !action(win, "read")?.disabled,
        'visible(win, action(win, "read")) && !action(win, "read")?.disabled must be false',
      );
      assert.isFalse(
        visible(win, action(win, "unread")) && !action(win, "unread")?.disabled,
        'visible(win, action(win, "unread")) && !action(win, "unread")?.disabled must be false',
      );
    } finally {
      fail = false;
    }
  });
  for (const stopped of [false, true]) {
    it(`T2 actual Center withdraws old reminders after ${stopped ? "stopped-store reload" : "summary reread"} fails`, async function () {
      const f = await fixture();
      let fail = false;
      let raw: TrackerStore;
      let summaries: TrackerStore["summaries"];
      let rereads = 0;
      f.environment.onStoreOpened = (store) => {
        raw = store;
        summaries = store.summaries.bind(store);
        store.summaries = async () => {
          if (fail) {
            rereads++;
            throw new Error("failed summary reread");
          }
          return summaries();
        };
      };
      const { runtime } = await readyFixture(f);
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(() => Boolean(action(win, "read")), "initial unread action");
      fail = true;
      if (stopped)
        f.files.onStep = async (step) => {
          if (step === "after-commit") throw new Error("stopped after commit");
        };
      try {
        await runtime
          .mark({ paper: PAPER_A, work: "W2", read: true })
          .catch(() => undefined);
        await until(() => rereads > 0, "actual summary read failed");
        assert.equal(
          (await summaries!()).find((paper) => paper.path === PAPER_A)
            ?.unreadCount,
          0,
          "mark committed before recovery",
        );
        assert.isFalse(
          (await raw!.citations(PAPER_A)).some((card) => card.unread),
          "(await raw!.citations(PAPER_A)).some((card) => card.unread) must be false",
        );
        if (stopped)
          assert.isTrue(runtime.stopped, "runtime.stopped must be true");
        await settled(win, "center-detail");
        assertUnavailableDetail(win);
      } finally {
        f.files.onStep = undefined;
        fail = false;
      }
    });
  }

  it("A-3 Load More cannot revive stale cards, counts or actions after a failed reread", async function () {
    const f = await fixture();
    let fail = false;
    let failures = 0;
    f.environment.onStoreOpened = (store) => {
      const citations = store.citations.bind(store);
      store.citations = async (path) => {
        if (fail && path === PAPER_A) {
          failures++;
          throw new Error("selected result reread failed");
        }
        return citations(path);
      };
    };
    const { win, runtime, more } = await longDetail(f);
    const unreadLabel = () =>
      win.document
        .querySelector('[data-center-filter] menuitem[value="new"]')
        ?.getAttribute("label");
    const status = () =>
      win.document.getElementById("citation-paper-results-status");
    const oldLabel = getString("result-filter-count", {
      args: { label: getString("result-filter-new-citations"), count: 80 },
    });
    assert.equal(unreadLabel(), oldLabel, "the initial count is confirmed");
    fail = true;
    try {
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      await settled(win, "center-detail");
      assert.isAbove(failures, 0, "the open detail actually failed to reread");
      assertUnavailableDetail(win);
      more()?.click();
      await settled(win, "center-detail");
      assert.deepEqual(
        {
          visibleRows: visibleDetailRows(win).length,
          enabledAction: visibleDetailRows(win).some((row) =>
            rowHasEnabledAction(win, row),
          ),
          oldUnreadLabel: unreadLabel() === oldLabel,
          paginationCount:
            visible(win, status()) && Boolean(status()?.textContent?.trim()),
        },
        {
          visibleRows: 0,
          enabledAction: false,
          oldUnreadLabel: false,
          paginationCount: false,
        },
        "Load More leaves every failed-read field unavailable",
      );
      assertUnavailableDetail(win);
    } finally {
      fail = false;
    }
  });

  it("A-3 rows retain their qualification and their actions throughout a detail repaint", async function () {
    const { win, markAll } = await longDetail();
    const staleRows: string[] = [];
    let yields = 0;
    try {
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-detail") return;
        yields++;
        for (const row of visibleDetailRows(win)) {
          if (
            !reminderBadges(win, row).includes("read") &&
            (!unreadQualification(win, row) || !rowHasEnabledAction(win, row))
          )
            staleRows.push(row.getAttribute("data-citation-result-entry-id")!);
        }
      });
      await markAll(true);
      await settled(win, "center-detail");
      assert.isAbove(yields, 0, "the large detail yielded during publication");
      assert.isEmpty(
        staleRows,
        "unrepainted rows stay qualified and can be marked at every yield",
      );
      assert.lengthOf(
        visibleDetailRows(win),
        50,
        "the completed publication keeps the first page",
      );
      assert.isTrue(
        visibleDetailRows(win).every(
          (row) => reminderBadges(win, row)[0] === "read",
        ),
        "every visible row now shows the committed marks",
      );
      assert.isTrue(
        visibleDetailRows(win).some((row) => rowHasEnabledAction(win, row)),
        "completed rows offer actions again",
      );
    } finally {
      access.setUnreadPublicationBatchHook(undefined);
    }
  });

  it("W-1 a title-only notice and Load More cannot publish the preceding detail read", async function () {
    const restore = await mapFixture();
    try {
      await checkRenamedPaper();
    } finally {
      await restore();
    }

    async function checkRenamedPaper() {
      const { win, markAll, more, runtime } = await longDetail();
      // A title change on the other, unmonitored paper leaves the selected
      // paper's membership, DOI and store revision alone.
      await runtime.write({ papers: [{ path: PAPER_B, monitored: false }] });
      await settled(win, "center-detail");
      const entered = deferred();
      const repainted = deferred();
      const paginated = deferred();
      const release = deferred();
      let holding = false;
      let clickedMore = false;
      let noPage: ReturnType<typeof setTimeout> | undefined;
      let marking: Promise<unknown> | undefined;
      const detail = () =>
        win.document.getElementById("citation-center-paper-detail");
      const pageStatusId = "citation-paper-results-status";
      const initialPage =
        win.document.getElementById(pageStatusId)?.textContent;
      assert.isNotEmpty(initialPage, "the old list has another page");
      const oldRows = () =>
        visibleDetailRows(win).filter((row) =>
          reminderBadges(win, row).includes("unread"),
        );
      const badPaints: string[] = [];
      const sample = (stage: string) => {
        const old = oldRows();
        if (
          old.length &&
          detail()?.getAttribute("data-unread-availability") === "current"
        )
          badPaints.push(stage + ": obsolete cards look current");
        if (old.length > 50)
          badPaints.push(stage + ": another old page was appended");
      };
      const renamed = library.items[1];
      const title = renamed.getDisplayTitle;
      const cache = CitationResultCacheStore.prototype.read;
      const changedTitle = "W-1 renamed paper";
      const observer = new win.MutationObserver((records: MutationRecord[]) => {
        sample("detail repaint");
        // The list rewrites its pagination status at the end of a paint,
        // even when its cards and the status text itself were reused.
        for (const { type, target } of records) {
          if (
            !target ||
            type !== "childList" ||
            (target as Element).id !== pageStatusId
          )
            continue;
          if (clickedMore) paginated.resolve();
          else if (target.textContent === initialPage) repainted.resolve();
        }
      });
      try {
        CitationResultCacheStore.prototype.read = async function (seed, item) {
          if (item.key === a.key && !holding) {
            holding = true;
            entered.resolve();
            await release.promise;
          }
          return cache.call(this, seed, item);
        };
        marking = markAll(true);
        await waitForGate(
          entered.promise,
          "new cards reached cache enrichment",
        );
        observer.observe(
          win.document.getElementById("citation-center-detail")!,
          {
            childList: true,
            attributes: true,
            subtree: true,
          },
        );
        renamed.getDisplayTitle = () => changedTitle;
        await Zotero.Notifier.trigger("modify", "item", [renamed.id]);
        await waitForGate(
          repainted.promise,
          "the Center finishes the title-only repaint while enrichment is held",
        );
        sample("title notice");
        clickedMore = true;
        more()?.click();
        // A blocked click has no repaint to wait for. Give an accepted click
        // the observed 1.5 s window to finish its asynchronous page paint.
        await Promise.race([
          paginated.promise,
          new Promise<void>((resolve) => {
            noPage = setTimeout(resolve, 1500);
          }),
        ]);
        sample("Load More");
        observer.disconnect();
        release.resolve();
        await marking;
        await settled(win, "center-detail");
        assert.isEmpty(badPaints, badPaints.join("\n"));
        assert.isEmpty(oldRows(), "the replacement shows the new read flags");
        assert.equal(
          detail()?.getAttribute("data-unread-availability"),
          "current",
        );
        assert.isTrue(
          visibleDetailRows(win).some((row) => rowHasEnabledAction(win, row)),
        );
      } finally {
        if (noPage !== undefined) clearTimeout(noPage);
        observer.disconnect();
        renamed.getDisplayTitle = title;
        CitationResultCacheStore.prototype.read = cache;
        release.resolve();
        await Promise.allSettled([marking]);
      }
    }
  });

  it("W-2 a complete check removes an unlisted alert and restores it unread on reappearance", async function () {
    const { f, runtime } = await readyFixture();
    const list = (ids: string[], at: string) =>
      runtime.recordCheck(check(f.files, PAPER_A, ids, { at }));
    await list(["W1", "W2", "W3"], day(3));
    const win = await openCenter(library.items[0]);
    await showAll(win);
    chooseFilter(win, "new");
    await settled(win, "center-detail");
    const pictured = () =>
      visibleDetailRows(win).map((row) => [
        row.getAttribute("data-citation-result-entry-id")?.split("/").pop(),
        reminderBadges(win, row)[0],
      ]);
    const count = (number: number) =>
      getString("result-filter-count", {
        args: {
          label: getString("result-filter-new-citations"),
          count: number,
        },
      });
    assert.sameDeepMembers(pictured(), [
      ["W2", "unread"],
      ["W3", "unread"],
    ]);
    let falselyRead = false;
    const sample = () => {
      falselyRead ||= pictured().some(
        ([id, mark]) => id === "W2" && mark === "read",
      );
    };
    const observer = new win.MutationObserver(sample);
    try {
      observer.observe(win.document.getElementById("citation-center-detail")!, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      await list(["W1", "W3"], day(4));
      await settled(win, "center-detail");
      sample();
    } finally {
      observer.disconnect();
    }
    const omitted = pictured();
    const omittedCount = win.document
      .querySelector('[data-center-filter] menuitem[value="new"]')
      ?.getAttribute("label");
    await list(["W1", "W2", "W3"], day(5));
    await settled(win, "center-detail");
    assert.sameDeepMembers(pictured(), [
      ["W2", "unread"],
      ["W3", "unread"],
    ]);
    assert.deepEqual(
      omitted,
      [["W3", "unread"]],
      "the omitted citation is absent, including as read",
    );
    assert.isFalse(
      falselyRead,
      "the removed reminder was never repainted as Read",
    );
    assert.equal(omittedCount, count(1));
  });

  it("W-2 guard keeps a user-acknowledged citation until Unread is chosen again", async function () {
    const { f, runtime } = await readyFixture();
    await runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W2"]));
    const win = await openCenter(library.items[0]);
    await showAll(win);
    chooseFilter(win, "new");
    await settled(win, "center-detail");
    const row = () => visibleDetailWork(win, "W2");
    assert.deepEqual(reminderBadges(win, row()), ["unread"]);
    const command = row()?.querySelector(
      '[data-citation-read-action="read"]',
    ) as HTMLButtonElement | null;
    assert.exists(command);
    command!.click();
    await settled(win, "center-detail");
    await until(
      () => reminderBadges(win, row()).includes("read"),
      "the user-acknowledged card stays visible as Read",
    );
    chooseFilter(win, "new");
    await settled(win, "center-detail");
    assert.notExists(row());
  });

  for (const size of [500, 2000]) {
    it(`W-7 retention work is linear for ${size} visible unread cards`, async function () {
      this.timeout(120000);
      const { win, more, runtime } = await longDetail(
        undefined,
        false,
        size - 1,
      );
      assert.include(
        settledValue(await runtime.citations(PAPER_A)).find(
          ({ work }) => work === "W2",
        ),
        { listed: true, unread: true },
        "W2 starts as a listed unread store card",
      );
      chooseFilter(win, "new");
      await settled(win, "center-detail");
      while (visible(win, more())) {
        const before = visibleDetailRows(win).length;
        more()!.click();
        await settled(win, "center-detail");
        assert.isAbove(
          visibleDetailRows(win).length,
          before,
          "pagination adds cards",
        );
      }
      assert.lengthOf(visibleDetailRows(win), size);
      const row = () => visibleDetailWork(win, "W2");
      assert.deepEqual(reminderBadges(win, row()), ["unread"]);
      const original = CitationResultListModel.prototype.readRetention;
      let indexedReads = 0;
      CitationResultListModel.prototype.readRetention = function () {
        return new Proxy(original.call(this), {
          get(ids, key, receiver) {
            if (typeof key === "string" && /^\d+$/.test(key)) indexedReads++;
            return Reflect.get(ids, key, receiver);
          },
        });
      };
      try {
        await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
        await settled(win, "center-detail");
        assert.lengthOf(
          visibleDetailRows(win),
          size,
          "the user's acknowledgement retains the displayed card",
        );
        assert.deepEqual(
          reminderBadges(win, row()),
          ["read"],
          "the retained row is W2 and shows the committed acknowledgement",
        );
        assert.isAtMost(
          indexedReads,
          size * 12,
          "retention may traverse IDs a bounded number of times",
        );
      } finally {
        CitationResultListModel.prototype.readRetention = original;
      }
    });
  }

  it("B-1 a short filter repaint cannot make the obsolete detail model current", async function () {
    const { win, markAll } = await longDetail(
      undefined,
      true,
      MODEL_FIXTURE_WORKS,
    );
    const entered = deferred();
    const release = deferred();
    let painting: Promise<unknown> | undefined;
    let held = false;
    chooseFilter(win, "not-in-library");
    await settled(win, "center-detail");
    assert.lengthOf(visibleDetailRows(win), 1, "the filter has one old card");
    assert.equal(reminderState(win, "W2"), "unread");
    assert.isTrue(rowHasEnabledAction(win, visibleDetailRows(win)[0]));
    chooseFilter(win, "all");
    await settled(win, "center-detail");
    try {
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-detail" || held) return;
        held = true;
        entered.resolve();
        await release.promise;
      });
      painting = markAll(true);
      await waitForGate(
        entered.promise,
        "the replacement detail is transforming",
      );
      chooseFilter(win, "not-in-library");
      const kept = {
        works: visibleDetailRows(win).map((row) =>
          row.getAttribute("data-citation-result-entry-id")!.split("/").pop(),
        ),
        state: win.document
          .getElementById("citation-center-paper-detail")!
          .getAttribute("data-unread-availability"),
      };
      release.resolve();
      await painting;
      await settled(win, "center-detail");
      assert.deepEqual(
        kept,
        { works: ["W2"], state: "updating" },
        "the filter acts on the kept cards, which stay updating until the current model finishes",
      );
      assert.lengthOf(
        visibleDetailRows(win),
        1,
        "the new model uses the chosen filter",
      );
      assert.equal(
        reminderState(win, "W2"),
        "read",
        "the card shows the committed mark",
      );
      assert.isTrue(
        rowHasEnabledAction(win, visibleDetailRows(win)[0]),
        "the current model restores the card's action after repaint",
      );
    } finally {
      access.setUnreadPublicationBatchHook(undefined);
      release.resolve();
      await Promise.allSettled([painting]);
    }
  });

  for (const error of [false, true]) {
    it(`T3/B-1 each A detail batch leaves B's completed paint and actions intact on ${error ? "rejection" : "resolution"}`, async function () {
      const { win, more, runtime } = await longDetail();
      const select = (key: string) => {
        const row = win.document.querySelector<HTMLButtonElement>(
          `[data-citation-center-paper-key$="${key}"]`,
        );
        assert.exists(row, "sidebar can select " + key);
        row!.click();
      };
      const detail = () =>
        win.document.getElementById("citation-center-paper-detail")!;
      const rows = () =>
        visibleDetailRows(win).map((row) => ({
          id: row.getAttribute("data-citation-result-entry-id"),
          marks: reminderBadges(win, row),
          action: rowHasEnabledAction(win, row),
        }));
      const snapshot = () => ({
        rows: rows(),
        availability: detail().getAttribute("data-unread-availability"),
      });
      const readyB = () =>
        rows().length === 2 &&
        rows().some(
          ({ id, marks, action }) =>
            id?.endsWith("/W2") &&
            marks.length === 1 &&
            marks[0] === "unread" &&
            action,
        ) &&
        detail().getAttribute("data-unread-availability") === "current" &&
        !unreadQualification(win, detail());
      const prepareFirstPageA = async () => {
        // The store read can settle before the selected list finishes its
        // transformation. Reset pagination on the mounted model after it
        // restores A's saved page limit.
        await until(
          () =>
            win.document.documentElement
              ?.getAttribute("data-citation-selected-key")
              ?.endsWith(a.key) === true &&
            detail()?.getAttribute("data-unread-availability") === "current",
          "A's selected detail finishes painting before resetting its filter",
        );
        chooseFilter(win, "all");
        await settled(win, "center-detail");
        await until(
          () => visible(win, more()) && rows().length === 50,
          "A repaints its first page",
        );
      };
      assert.isTrue(
        settledValue(await runtime.citations(PAPER_B)).some(
          ({ work, unread }) => work === "W2" && unread,
        ),
      );
      let batchCount = 0;
      try {
        await prepareFirstPageA();
        access.setUnreadPublicationBatchHook(async ({ view }) => {
          if (view === "center-detail") batchCount++;
        });
        more()!.click();
        await settled(win, "center-detail");
        assert.isAbove(
          batchCount,
          0,
          "the uninterrupted production repaint yields",
        );
        access.setUnreadPublicationBatchHook(undefined);
        // B initially opens on Unread. Save All for its replacement renders
        // so both of its cards are present, even without cached work titles.
        select(b.key);
        await settled(win, "center-detail");
        chooseFilter(win, "all");
        await settled(win, "center-detail");
        assert.isTrue(readyB(), "B starts with its unread badge and action");
        for (let at = 1; at <= batchCount; at++) {
          select(a.key);
          await prepareFirstPageA();
          const entered = deferred();
          const release = deferred();
          let batches = 0;
          let observer: MutationObserver | undefined;
          try {
            access.setUnreadPublicationBatchHook(async ({ view }) => {
              if (view !== "center-detail" || ++batches !== at) return;
              entered.resolve();
              await release.promise;
              if (error) throw new Error("obsolete A batch rejected");
            });
            more()!.click();
            await waitForGate(entered.promise, "held A batch " + at);
            select(b.key);
            await until(
              readyB,
              "B's replacement render completes while A is held",
            );
            const expected = snapshot();
            const departures: unknown[] = [];
            const watch = new win.MutationObserver(() => {
              if (!readyB()) departures.push(snapshot());
            });
            observer = watch;
            watch.observe(detail(), {
              attributes: true,
              childList: true,
              subtree: true,
            });
            release.resolve();
            await settled(win, "center-detail");
            assert.deepEqual(
              snapshot(),
              expected,
              "B-1: obsolete A batch " +
                at +
                " cannot replace B's painted model or disable its actions",
            );
            assert.isEmpty(
              departures,
              "B-1: B retains its unread badge and action throughout obsolete settlement",
            );
          } finally {
            observer?.disconnect();
            access.setUnreadPublicationBatchHook(undefined);
            release.resolve();
            await settled(win, "center-detail");
          }
        }
      } finally {
        access.setUnreadPublicationBatchHook(undefined);
      }
    });
  }

  it("A-3 a library-index generation change stops the running Load More batches", async function () {
    const { win, more } = await longDetail();
    const entered = deferred();
    const releaseBatch = deferred();
    const releaseIndex = deferred();
    const getAll = Zotero.Items.getAll;
    let rebuilding: Promise<void> | undefined;
    let held = false;
    const rows = () =>
      visibleDetailRows(win).map((row) =>
        row.getAttribute("data-citation-result-entry-id")!,
      );
    try {
      access.setUnreadPublicationBatchHook(async ({ view, remaining }) => {
        // Let the first batches get close to the former page boundary so
        // the next obsolete batch would insert cards beyond that boundary.
        if (view !== "center-detail" || held || remaining > 30) return;
        held = true;
        entered.resolve();
        await releaseBatch.promise;
      });
      more()!.click();
      await waitForGate(
        entered.promise,
        "Load More yielded with more rows still to paint",
      );
      Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
        await releaseIndex.promise;
        return getAll(...args);
      }) as typeof getAll;
      rebuilding = access.rebuildTrackerLibraryIndex();
      const before = new Set(rows());
      releaseBatch.resolve();
      // Resume the held paint, including the next synchronous set of rows,
      // while the replacement index is still gated.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.isEmpty(
        rows().filter((id) => !before.has(id)),
        "no additional row from the obsolete page may paint under a newer index generation",
      );
      releaseIndex.resolve();
      await rebuilding;
      await settled(win, "center-detail");
    } finally {
      access.setUnreadPublicationBatchHook(undefined);
      releaseBatch.resolve();
      releaseIndex.resolve();
      await rebuilding?.catch(() => undefined);
      Zotero.Items.getAll = getAll;
    }
  });

  it("A-6 a write during the selected-list transformation prevents its obsolete paint", async function () {
    const f = await fixture();
    const { win, markAll } = await longDetail(f, false, MODEL_FIXTURE_WORKS);
    const entered = deferred();
    const release = deferred();
    const workID = (row: Element) =>
      row.getAttribute("data-citation-result-entry-id")!;
    const baseline = new Set(
      visibleDetailRows(win)
        .filter((row) => reminderBadges(win, row).includes("read"))
        .map(workID),
    );
    const newlyRead = () =>
      visibleDetailRows(win)
        .filter(
          (row) =>
            !baseline.has(workID(row)) &&
            reminderBadges(win, row).includes("read"),
        )
        .map(workID);
    let held = false;
    let obsolete: Promise<unknown> | undefined;
    let current: Promise<unknown> | undefined;
    let commit: ReturnType<typeof pause> | undefined;
    try {
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-detail" || held) return;
        held = true;
        entered.resolve();
        await release.promise;
      });
      obsolete = markAll(true);
      await waitForGate(
        entered.promise,
        "the selected list reached its first yield",
      );
      const beforeWrite = newlyRead();
      commit = pause(f, "after-commit");
      current = markAll(false);
      release.resolve();
      await waitForGate(commit.entered);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(
        { atFirstYield: beforeWrite, afterInvalidation: newlyRead() },
        { atFirstYield: [], afterInvalidation: [] },
        "the transformation yields before painting, and an overtaking write stops that paint",
      );
      commit.release();
      await Promise.all([obsolete, current]);
      await settled(win, "center-detail");
      assert.isEmpty(
        newlyRead(),
        "only the latest marks reach the finished list",
      );
      assert.isTrue(
        visibleDetailRows(win).some((row) => rowHasEnabledAction(win, row)),
        "the current publication enables its actions",
      );
    } finally {
      commit?.release();
      release.resolve();
      access.setUnreadPublicationBatchHook(undefined);
      await Promise.allSettled([obsolete, current]);
    }
  });

  it("F5 the live sidebar marker keeps row positions and remains visible when scrolled", async function () {
    const f = await fixture();
    let fail = false;
    f.environment.onStoreOpened = (store) => {
      const read = store.summaries.bind(store);
      store.summaries = async () => {
        if (fail) throw new Error("F5 failed reread");
        return read();
      };
    };
    const { runtime } = await readyFixture(f);
    await addSidebarPapers(runtime, 14);
    const win = await openCenter(library.items[0]);
    await settled(win, "center-sidebar");
    const scope = win.document.querySelector<HTMLElement>(
      '[data-feedback-scope="sidebar"]',
    )!;
    const rows = () => [
      ...scope.querySelectorAll<HTMLElement>(
        "[data-citation-center-paper-key]",
      ),
    ];
    assert.lengthOf(rows(), 16);
    let scroller = rows()[0].parentElement!;
    while (
      scroller !== scope &&
      !(
        ["auto", "scroll"].includes(
          win.getComputedStyle(scroller)!.overflowY,
        ) && scroller.scrollHeight > scroller.clientHeight
      )
    )
      scroller = scroller.parentElement!;
    assert.isAbove(
      scroller.scrollHeight,
      scroller.clientHeight,
      "there are offscreen rows",
    );
    const button = win.document.querySelector<HTMLButtonElement>(
      "#citation-center-filter-unread",
    )!;
    const marker = () =>
      scope.querySelector<HTMLElement>(
        "#citation-center-paper-list > [data-unread-marker]",
      );
    const position = () => ({
      scroll: scroller.scrollTop,
      rows: rows().map((row) => {
        const rect = row.getBoundingClientRect();
        return [row.dataset.citationCenterPaperKey, rect.x, rect.y];
      }),
    });
    const shows = (state: "updating" | "unavailable") => {
      const text = getString(
        state === "updating"
          ? "unread-state-updating"
          : "unread-state-unavailable",
      );
      assert.equal(
        marker()?.textContent,
        text,
        "the line says the qualification",
      );
      assert.equal(
        marker()?.getAttribute("role"),
        state === "unavailable" ? "status" : null,
        "only unavailable is announced",
      );
      assert.equal(
        button.disabled,
        state === "unavailable",
        "Unread is gated while the list is unavailable",
      );
      const status = marker()!;
      const rect = status.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      const sidebar = scope.getBoundingClientRect();
      const y = (rect.top + rect.bottom) / 2;
      const visibleInSidebar = sidebar.top < y && y < sidebar.bottom;
      const visibleInScrollArea =
        !scroller.contains(status) || (viewport.top < y && y < viewport.bottom);
      return (
        visible(win, status) &&
        rect.height > 0 &&
        visibleInSidebar &&
        visibleInScrollArea &&
        rows().every((row) => {
          const box = row.getBoundingClientRect();
          return (
            Math.min(rect.right, box.right, viewport.right) <=
              Math.max(rect.left, box.left, viewport.left) ||
            Math.min(rect.bottom, box.bottom, viewport.bottom) <=
              Math.max(rect.top, box.top, viewport.top)
          );
        })
      );
    };
    const layOutViewport = () =>
      new Promise<void>((resolve) =>
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => resolve()),
        ),
      );
    // Warm each viewport so content-visibility remembers the real heights.
    // A small overflowing list needs only a few refreshes in an occluded window.
    scroller.scrollTop = 0;
    await layOutViewport();
    for (const row of rows()) {
      const box = row.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      if (box.top >= viewport.top && box.bottom <= viewport.bottom) continue;
      row.scrollIntoView({ block: "start" });
      await layOutViewport();
    }
    scroller.scrollTop = 0;
    const normalTop = position();
    scroller.scrollTop = Math.round(
      (scroller.scrollHeight - scroller.clientHeight) / 2,
    );
    const normalScrolled = position();
    assert.isAbove(normalScrolled.scroll, 0);
    const gate = pause(f, "after-commit");
    const write = runtime
      .recordCheck(
        check(f.files, PAPER_B, ["W1", "W2"], { seed: "W9002", at: day(3) }),
      )
      .then(
        () => ({ ok: true }),
        (error: unknown) => ({ error }),
      );
    let updatingTop: ReturnType<typeof position>;
    let updatingScrolled: ReturnType<typeof position>;
    let updatingVisible: boolean;
    try {
      await Promise.race([
        gate.entered,
        write.then(() => assert.fail("write skipped the commit gate")),
      ]);
      await until(
        () => marker()?.textContent === getString("unread-state-updating"),
        "sidebar announces updating",
      );
      await until(
        () => visible(win, marker()),
        "the line of updating shows after a second",
      );
      updatingScrolled = position();
      updatingVisible = shows("updating");
      scroller.scrollTop = 0;
      updatingTop = position();
      fail = true;
      gate.release();
      assert.property(await write, "error");
    } finally {
      gate.release();
      await write;
      fail = false;
    }
    await settled(win, "center-sidebar");
    const unavailableTop = position();
    scroller.scrollTop = normalScrolled.scroll;
    const unavailableScrolled = position();
    const unavailableVisible = shows("unavailable");
    await runtime.write({});
    await settled(win, "center-sidebar");
    const recoveredScrolled = position();
    scroller.scrollTop = 0;
    assert.deepEqual(
      { updatingTop, unavailableTop, recoveredTop: position() },
      {
        updatingTop: normalTop,
        unavailableTop: normalTop,
        recoveredTop: normalTop,
      },
      "showing, replacing and clearing the marker leave the unscrolled rows at the same positions",
    );
    assert.deepEqual(
      { updatingScrolled, unavailableScrolled, recoveredScrolled },
      {
        updatingScrolled: normalScrolled,
        unavailableScrolled: normalScrolled,
        recoveredScrolled: normalScrolled,
      },
      "the scrolled rows keep their positions and scroll offset",
    );
    assert.isTrue(
      updatingVisible,
      "updating is visible and does not cover a scrolled row",
    );
    assert.isTrue(
      unavailableVisible,
      "unavailable is visible and does not cover a scrolled row",
    );
    assert.isNull(marker());
    assert.isFalse(
      button.disabled,
      "a current list restores the Unread action",
    );
  });

  for (const overtake of [false, true]) {
    it(`F7 ${overtake ? "discards" : "batches"} preparation of thousands of versioned cards`, async function () {
      this.timeout(90000);
      const size = 2400;
      const f = await fixture();
      const oldTitle = "Obsolete versioned citation";
      const newTitle = "Current versioned citation";
      let prefix: string | undefined;
      const entered = deferred();
      const release = deferred();
      const freshRead = deferred();
      const releaseFresh = deferred();
      const prepared = new Set<string>();
      const labelled = new Set<string>();
      const slices: { prepared: number; labelled: number }[] = [];
      let totalLabels = 0;
      let held = false;
      const sample = () => {
        slices.push({ prepared: prepared.size, labelled: labelled.size });
        prepared.clear();
        labelled.clear();
      };
      const firstWork = 100_000;
      const works = Array.from(
        { length: size },
        (_, index) => "W" + (firstWork + index),
      );
      const pairTitle = (title: string, index: number) =>
        title + " " + Math.floor(index / 2);
      const expectedPairs = works.map((work, index) => [
        work,
        works[index ^ 1],
      ]);
      f.environment.onStoreOpened = (store) => {
        const read = store.citations.bind(store);
        store.citations = async (path) => {
          const title = prefix;
          const cards = await read(path);
          if (path !== PAPER_A || !title) return cards;
          if (overtake && title === newTitle) {
            freshRead.resolve();
            await releaseFresh.promise;
          }
          const listed = cards.filter(({ listed }) => listed);
          assert.deepEqual(
            listed.map(({ work, versions }) => [work, ...versions]),
            expectedPairs,
            "the store itself found every reciprocal version pair",
          );
          return cards.map((card): CitationView => {
            if (!card.listed) return card;
            return {
              ...card,
              get facts() {
                if (title === oldTitle) prepared.add(card.work);
                return card.facts;
              },
            };
          });
        };
      };
      const { runtime } = await readyFixture(f);
      const win = await openCenter(library.items[0]);
      await settled(win, "center-detail");
      const detail = () =>
        win.document.getElementById("citation-center-paper-detail")!;
      const detailHost = win.document.getElementById("citation-center-detail")!;
      const locale = pluginInstance()!.data.locale!.current;
      const format = locale.formatMessagesSync;
      const published: string[] = [];
      const fixtureRow = '[data-citation-result-entry-id*="/W10"]';
      let replacementReleased = false;
      const observe = (records: MutationRecord[]) => {
        const availability = new Map<Node, string | null>();
        for (const record of [...records].reverse()) {
          if (
            !replacementReleased &&
            record.attributeName === "data-unread-availability" &&
            (record.target as Element).id === "citation-center-paper-detail"
          ) {
            const target = record.target as Element;
            const next = availability.has(target)
              ? availability.get(target)
              : target.getAttribute("data-unread-availability");
            if (next === "current")
              published.push("obsolete availability became current");
            availability.set(target, record.oldValue);
          }
          for (const node of record.addedNodes) {
            if (node?.textContent?.includes(oldTitle))
              published.push(node.textContent);
            if (!replacementReleased && node?.nodeType === 1) {
              const element = node as Element;
              if (
                element.matches(fixtureRow) ||
                element.querySelector(fixtureRow)
              )
                published.push("obsolete card inserted");
            }
          }
          if (
            record.type === "characterData" &&
            record.target?.textContent?.includes(oldTitle)
          )
            published.push(record.target.textContent);
        }
      };
      const observer = new win.MutationObserver(observe);
      const writes: Promise<unknown>[] = [];
      try {
        locale.formatMessagesSync = (
          requests: { id: string; args?: Record<string, unknown> }[],
        ) => {
          for (const request of requests) {
            if (
              typeof request === "string" ||
              request.id !== getLocaleID("result-version-label")
            )
              continue;
            const label = String(request.args?.work);
            if (!label.startsWith(oldTitle)) continue;
            labelled.add(label);
            totalLabels++;
          }
          return format.call(locale, requests);
        };
        access.setUnreadPublicationBatchHook(async ({ view }) => {
          if (view === "center-sidebar") return;
          sample();
          if (!overtake || held || totalLabels === 0) return;
          held = true;
          entered.resolve();
          await release.promise;
        });
        prefix = oldTitle;
        const update = (title: string, at: string) =>
          runtime.recordCheck(
            check(
              f.files,
              PAPER_A,
              works.map((id, index) => ({
                id,
                facts: {
                  ...(index % 2 ? JOURNAL : PREPRINT),
                  title: pairTitle(title, index),
                },
              })),
              { at },
            ),
          );
        if (overtake) {
          observer.observe(detailHost, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
            attributeOldValue: true,
            attributeFilter: ["data-unread-availability"],
          });
        }
        writes.push(update(oldTitle, day(3)));
        if (overtake) {
          await waitForGate(
            entered.promise,
            "version labelling reaches a detail batch",
          );
          const labelsBefore = totalLabels;
          prefix = newTitle;
          writes.push(update(newTitle, day(4)));
          release.resolve();
          await waitForGate(freshRead.promise, "replacement card read is held");
          observe(observer.takeRecords());
          assert.isAbove(labelsBefore, 0);
          assert.isBelow(
            labelsBefore,
            size,
            "invalidation lands between version-conversion batches",
          );
          assert.equal(
            totalLabels,
            labelsBefore,
            "overtaken conversion performs no more version labelling",
          );
          assert.isEmpty(
            published,
            "the obsolete conversion never reaches the mounted list",
          );
          assert.notInclude(detail().textContent, oldTitle);
          replacementReleased = true;
          releaseFresh.resolve();
        }
        await Promise.all(writes);
        await settled(win, "center-detail");
        sample();
        if (!overtake) {
          assert.equal(totalLabels, size, "each version label was prepared");
          assert.equal(
            slices.reduce((count, slice) => count + slice.prepared, 0),
            size,
          );
          assert.isBelow(
            Math.max(...slices.map(({ prepared }) => prepared)),
            size,
            "card preparation spans multiple yields",
          );
          assert.isBelow(
            Math.max(...slices.map(({ labelled }) => labelled)),
            size,
            "version labelling spans multiple yields",
          );
        }
        const title = overtake ? newTitle : oldTitle;
        const labels = [
          ...detail().querySelectorAll("[data-citation-version-work]"),
        ];
        assert.isNotEmpty(labels, "the current page renders version labels");
        for (const label of labels) {
          assert.isTrue(visible(win, label));
          const work = label.getAttribute("data-citation-version-work")!;
          assert.include(
            label.textContent,
            pairTitle(title, works.indexOf(work)),
          );
          assert.include(label.textContent, work);
        }
        if (overtake) {
          observe(observer.takeRecords());
          assert.isEmpty(published, "only the replacement is ever rendered");
        }
      } finally {
        release.resolve();
        releaseFresh.resolve();
        observer.disconnect();
        access.setUnreadPublicationBatchHook(undefined);
        locale.formatMessagesSync = format;
        await Promise.allSettled(writes);
        await settled(win, "center-detail");
      }
    });
  }

  it("B-2 detail construction and ordering yield and discard an overtaken repaint", async function () {
    const f = await fixture();
    const { win, markAll, numberedWorks } = await longDetail(
      f,
      false,
      MODEL_FIXTURE_WORKS,
    );
    const entered = deferred();
    const release = deferred();
    const split = String.prototype.split;
    const compare = String.prototype.localeCompare;
    const constructed = new Set<string>();
    const ordered = new Set<string>();
    const workURLs = new Set(
      numberedWorks.map((id) => `https://openalex.org/${id}`),
    );
    const wholeFixture = workURLs.size;
    let largestSlice = { constructed: 0, ordered: 0 };
    let obsolete: Promise<unknown> | undefined;
    let current: Promise<unknown> | undefined;
    let commit: ReturnType<typeof pause> | undefined;
    let held = false;
    const sample = () => {
      largestSlice = {
        constructed: Math.max(largestSlice.constructed, constructed.size),
        ordered: Math.max(largestSlice.ordered, ordered.size),
      };
      constructed.clear();
      ordered.clear();
    };
    const newlyRead = () =>
      visibleDetailRows(win).filter(
        (row) =>
          workURLs.has(row.getAttribute("data-citation-result-entry-id")!) &&
          reminderBadges(win, row).includes("read"),
      );
    try {
      assert.isEmpty(newlyRead(), "the fixture's numbered works start unread");
      // Observe only the numbered fixture work URLs. Their ID normalization
      // identifies list construction and their equal dates force ID ordering.
      // A classification yield after a whole sort cannot satisfy this check.
      String.prototype.split = new Proxy(split, {
        apply(target, work: unknown, args: unknown[]) {
          if (typeof work === "string" && args[0] === "/" && workURLs.has(work))
            constructed.add(work);
          return Reflect.apply(target, work, args);
        },
      });
      String.prototype.localeCompare = function (
        this: string,
        ...args: Parameters<typeof compare>
      ) {
        for (const id of [String(this), args[0]])
          if (workURLs.has(id)) ordered.add(id);
        return compare.apply(this, args);
      };
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-detail") return;
        sample();
        if (held) return;
        held = true;
        entered.resolve();
        await release.promise;
      });
      obsolete = markAll(true);
      await waitForGate(
        entered.promise,
        "the large transformation yields to the event loop",
      );
      const atFirstYield = newlyRead().length;
      commit = pause(f, "after-commit");
      current = markAll(false);
      release.resolve();
      await waitForGate(commit.entered);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const afterInvalidation = newlyRead().length;
      const workAfterInvalidation = constructed.size + ordered.size;
      commit.release();
      await Promise.all([obsolete, current]);
      await settled(win, "center-detail");
      sample();
      assert.deepEqual(
        { atFirstYield, afterInvalidation, workAfterInvalidation },
        { atFirstYield: 0, afterInvalidation: 0, workAfterInvalidation: 0 },
        "the overtaken transformation stops its work and never paints its marks",
      );
      assert.isBelow(
        Math.max(largestSlice.constructed, largestSlice.ordered),
        wholeFixture,
        `a construction or sort slice must yield before visiting all ${wholeFixture} numbered works (construction ${largestSlice.constructed}, sort ${largestSlice.ordered})`,
      );
      assert.isEmpty(
        newlyRead(),
        "only the overtaking marks reach the finished list",
      );
      assert.isTrue(
        visibleDetailRows(win).some((row) => rowHasEnabledAction(win, row)),
      );
    } finally {
      String.prototype.split = split;
      String.prototype.localeCompare = compare;
      access.setUnreadPublicationBatchHook(undefined);
      commit?.release();
      release.resolve();
      await Promise.allSettled([obsolete, current]);
    }
  });

  it("T1/T3 real map keeps graph facts when card reads fail and navigation supersedes them", async function () {
    const { runtime } = await readyFixture();
    const restore = await mapFixture();
    const release = deferred();
    const rejected = deferred();
    const releaseRetry = deferred();
    const retryReturned = deferred();
    const releaseReplacement = deferred();
    let observer: MutationObserver | undefined;
    try {
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(() => Boolean(action(win, "read")), "initial cards");
      const citations = runtime.citations.bind(runtime);
      let readsOfA = 0;
      runtime.citations = async (path) => {
        if (path === PAPER_A) {
          const read = ++readsOfA;
          if (read === 1) {
            await release.promise;
            rejected.resolve();
            throw new Error("failed map card read");
          }
          if (read === 2) {
            const cards = await citations(path);
            await releaseRetry.promise;
            retryReturned.resolve();
            return mapCitationValue(cards, (value) =>
              value.map((card) => ({ ...card, unread: card.work === "W1" })),
            );
          }
          await releaseReplacement.promise;
        }
        return citations(path);
      };
      switchView(win, "citations-map");
      await until(
        () =>
          readsOfA > 0 &&
          Boolean(win.document.querySelector('[data-map-node="W9001"]')),
        "graph exists while cards are pending",
      );
      const marker = () =>
        [
          ...win.document.querySelectorAll(
            "#citation-center-map[data-unread-marker], #citation-center-map [data-unread-marker]",
          ),
        ].some(
          (element) =>
            element
              .closest("[data-unread-availability]")
              ?.getAttribute("data-unread-availability") === "unavailable" &&
            visible(win, element) &&
            Boolean(
              element.textContent?.trim() || element.getAttribute("aria-label"),
            ),
        );
      await until(marker, "pending map marks unread unavailable");
      release.resolve();
      await waitForGate(rejected.promise);
      await settled(win, "map");
      assert.isTrue(marker(), "settled failed map marks unread unavailable");
      const map = win.document.getElementById("citation-center-map")!;
      assert.exists(map, "real map remains mounted after failed read");
      assert.isFalse(
        [...map.querySelectorAll(".map-unread")].some((node) =>
          visible(win, node),
        ),
        "failed map has no authoritative unread highlight",
      );
      assert.isFalse(
        [
          ...map.querySelectorAll<HTMLButtonElement>(
            "[data-citation-read-action]",
          ),
        ].some((button) => visible(win, button) && !button.disabled),
        "failed map has no enabled unread action",
      );
      assert.exists(
        win.document.querySelector('[data-map-node="W9001"]'),
        "bibliographic graph remains",
      );
      const select = (key: string) => {
        const row = win.document.querySelector<HTMLButtonElement>(
          `[data-citation-center-paper-key$="${key}"]`,
        );
        assert.exists(row, "sidebar can select " + key + " in this window");
        row!.click();
      };
      const hasCore = (id: string) =>
        Boolean(map.querySelector(`[data-map-core-marker="${id}"]`));
      const hasHighlight = (id: string) =>
        Boolean(map.querySelector(`[data-map-node="${id}"].map-unread`));
      await until(() => readsOfA === 2, "A's retry is in flight");
      select(b.key);
      await until(
        () => hasCore("W9002") && hasHighlight("W2"),
        "navigation shows B's graph and current unread work",
      );
      assert.isFalse(
        hasHighlight("W9001"),
        "B's graph has no unread highlight from the former seed",
      );

      select(a.key);
      await until(
        () => readsOfA >= 3 && hasCore("W9001") && marker(),
        "returning to A leaves its graph visible during a fresh card read",
      );
      let obsoleteHighlight = false;
      const watch = new win.MutationObserver(() => {
        obsoleteHighlight ||= hasHighlight("W1");
      });
      observer = watch;
      watch.observe(map, {
        attributes: true,
        childList: true,
        subtree: true,
      });
      releaseRetry.resolve();
      await retryReturned.promise;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.isTrue(marker(), "A's obsolete retry cannot qualify the new read");
      assert.isTrue(hasCore("W9001"), "A's graph remains mounted");
      assert.isFalse(
        hasHighlight("W1"),
        "the obsolete retry cannot highlight W1",
      );
      releaseReplacement.resolve();
      await settled(win, "map");
      await until(
        () => hasCore("W9001") && hasHighlight("W2") && !marker(),
        "only A's current read supplies the unread highlight",
      );
      assert.isFalse(
        obsoleteHighlight,
        "the obsolete unread highlight never publishes",
      );
    } finally {
      observer?.disconnect();
      release.resolve();
      releaseRetry.resolve();
      releaseReplacement.resolve();
      await restore();
    }
  });

  async function driveMapRetry({
    component,
    order,
  }: {
    component: string;
    order: "before" | "after";
  }) {
    const { f, runtime } = await readyFixture();
    const restore = await mapFixture(component === "store");
    const retryScheduled = deferred();
    const failInitial = deferred();
    const release = deferred();
    const pending = new Set<string>();
    const citations = runtime.citations.bind(runtime);
    let restoreControls = () => {};
    let reads = 0;
    let replacing = false;
    const openMap = () =>
      openFixtureCenter(library.items[0], (options) =>
        showCitationCenter({
          ...options,
          view: "citations-map",
          newWindow: true,
        }),
      );
    try {
      const standby =
        component === "lifetime"
          ? await independentCenter(library.items[1])
          : undefined;
      if (standby) await settled(standby, "center-detail");
      const holdReplacement = async (path: string) => {
        pending.add(access.trackerStoreRevision() + " " + path);
        await release.promise;
      };
      runtime.citations = async (path) => {
        if (path !== PAPER_A && !replacing) return citations(path);
        const attempt = ++reads;
        if (attempt === 1) {
          await citations(path);
          await failInitial.promise;
          return failCitationValue(new Error("initial map card read failed"));
        }
        // A write can trigger separate reads at submission and settlement.
        // Hold both so an intermediate read cannot consume the only gate.
        await holdReplacement(path);
        return citations(path);
      };
      const win = await openMap();
      const timeout = win.setTimeout;
      const clear = win.clearTimeout;
      const retries: { id: number; callback: () => void }[] = [];
      win.setTimeout = ((...args: Parameters<typeof timeout>) => {
        const [callback, delay] = args;
        // Capture the map's card-retry deadline. Short rendering yields
        // and unrelated timers retain the native implementation.
        if (delay !== 2000 || typeof callback !== "function")
          return timeout.apply(win, args);
        const id = timeout.call(win, () => {}, 2147483647);
        retries.push({ id, callback: () => callback() });
        retryScheduled.resolve();
        return id;
      }) as typeof timeout;
      restoreControls = () => {
        if (!win.closed) {
          for (const { id } of retries) clear.call(win, id);
          win.setTimeout = timeout;
        }
      };
      failInitial.resolve();
      await waitForGate(
        retryScheduled.promise,
        "failed A read scheduled a real retry",
      );
      const current = standby ?? win;
      const map = current.document.getElementById("citation-center-map")!;
      const paint = () => ({
        marker: unreadQualification(current, map),
        unread: [...map.querySelectorAll("[data-map-node].map-unread")]
          .map((node) => node.getAttribute("data-map-node"))
          .sort(),
        reads,
        retries: retries.length,
      });
      assert.isTrue(
        unreadQualification(
          win,
          win.document.getElementById("citation-center-map")!,
        ),
        "the failed read qualifies unread state",
      );
      replacing = true;
      const paper = component === "selection" || standby ? PAPER_B : PAPER_A;
      let active = runtime;
      if (standby) {
        win.close();
        await until(() => win.closed, "the original map closed");
      }
      if (standby) switchView(standby, "citations-map");
      else if (paper === PAPER_B) {
        selectSidebarPaper(current, b.key);
      } else if (component === "index")
        await access.rebuildTrackerLibraryIndex();
      else if (component === "opening") {
        await stopTrackerRuntime();
        active = await running(f);
        const read = active.citations.bind(active);
        active.citations = async (path) => {
          reads++;
          await holdReplacement(path);
          return read(path);
        };
        await active.write({});
      } else
        await runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"]));
      await until(
        () => pending.has(access.trackerStoreRevision() + " " + paper),
        "the settled store generation started its own held card read",
      );
      if (order === "after") {
        release.resolve();
        await settled(current, "map");
      } else {
        assert.isTrue(
          paint().marker,
          "the held replacement qualifies unread state",
        );
      }
      const before = paint();
      if (!win.closed) clear.call(win, retries[0].id);
      retries[0].callback();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(
        paint(),
        before,
        "the old retry neither withdraws paint nor schedules another read",
      );
      release.resolve();
      await settled(current, "map");
      const done = paint();
      const unread = settledValue(await active.citations(paper))
        .filter(({ unread }) => unread)
        .map(({ work }) => work);
      assert.includeMembers(
        done.unread,
        unread,
        "the current map highlights every unread work",
      );
      assert.isFalse(done.marker);
    } finally {
      failInitial.resolve();
      release.resolve();
      runtime.citations = citations;
      restoreControls();
      await restore();
    }
  }

  for (const view of ["center-detail", "map"] as const) {
    it(`B-6 ${view} uses the gateway's availability and membership`, async function () {
      const { f, runtime } = await readyFixture();
      const restore = await mapFixture(true);
      const getAll = Zotero.Items.getAll;
      const entered = deferred();
      const release = deferred();
      const failure = new Error("injected gateway index failure");
      let failedBuild: Promise<unknown> | undefined;
      try {
        await access.rebuildTrackerLibraryIndex();
        await runtime.recordCheck(
          check(f.files, PAPER_A, [
            "W1",
            "W2",
            { id: "W9002", facts: { ...PREPRINT, doi: b.doi, title: "W9002" } },
          ]),
        );
        const win = await openCenter(library.items[0]);
        await showAll(win);
        if (view === "map") switchView(win, "citations-map");
        const hostId =
          view === "map"
            ? "citation-center-map"
            : "citation-center-paper-detail";
        const membership = () => {
          const node = win.document.querySelector('[data-map-node="W9002"]');
          if (view === "map") {
            if (!node) return undefined;
            const lines =
              node.querySelector("title")?.textContent?.split("\n") ?? [];
            return (["local", "absent"] as const).find((kind) =>
              lines.includes(getString(`reference-center-filter-${kind}`)),
            );
          }
          const card = win.document
            .getElementById(hostId)
            ?.querySelector(
              '[data-citation-result-entry-id="https://openalex.org/W9002"]',
            );
          if (!visible(win, card)) return undefined;
          const badge = card?.querySelector("[data-reference-membership]");
          if (!visible(win, badge)) return undefined;
          const kind = badge?.getAttribute("data-reference-membership");
          return kind === "local" || kind === "absent" ? kind : undefined;
        };
        const observe = () => {
          const host = win.document.getElementById(hostId);
          const graphNode = host?.querySelector('[data-map-node="W9002"]');
          return {
            membership: membership(),
            unavailable:
              host?.getAttribute("data-unread-availability") ===
                "unavailable" && unreadQualification(win, host),
            graphNodePresent: view === "map" ? Boolean(graphNode) : undefined,
            localMark:
              view === "map"
                ? Boolean(graphNode?.classList.contains("map-local"))
                : undefined,
            enabledUnreadAction: [
              ...(host?.querySelectorAll<HTMLButtonElement>(readAction) ?? []),
            ].some((button) => visible(win, button) && !button.disabled),
          };
        };
        await until(
          () => membership() === "local",
          "both fixture papers start in the index",
        );
        await settled(win, view);

        // Only the requested gateway build gets the held scan. An older
        // independently cached index still has B and would advertise it here.
        Zotero.Items.getAll = async () => {
          Zotero.Items.getAll = getAll;
          entered.resolve();
          await release.promise;
          throw failure;
        };
        failedBuild = access
          .rebuildTrackerLibraryIndex()
          .catch((error: unknown) => error);
        await waitForGate(entered.promise, "gateway scan is pending");
        if (view === "map") {
          // Force a render while the scan is held to test the membership
          // used by the Map, beyond the graph it had already drawn.
          chooseFilter(win, "map-all");
          await until(
            () => observe().unavailable,
            "Map qualifies unread state during the pending gateway scan",
          );
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const pending = observe();
        release.resolve();
        assert.strictEqual(
          await failedBuild,
          failure,
          "the gateway scan failed",
        );
        await settled(win, view);
        const failed = observe();

        // Remove B from the new scan only. Its Zotero item and graph work
        // still resolve, so another index or direct lookup can disagree.
        Zotero.Items.getAll = (async (
          _libraryID,
          _onlyTopLevel,
          _includeDeleted,
          asIDs,
        ) => {
          Zotero.Items.getAll = getAll;
          return asIDs ? [library.items[0].id] : [library.items[0]];
        }) as typeof getAll;
        await access.rebuildTrackerLibraryIndex();
        await settled(win, view);
        const recovered = observe();
        const unavailable = {
          membership: undefined,
          unavailable: true,
          graphNodePresent: view === "map" ? true : undefined,
          localMark: view === "map" ? false : undefined,
          enabledUnreadAction: false,
        };
        assert.deepEqual(
          {
            pending,
            failed,
            recovered: [
              recovered.membership,
              recovered.unavailable,
              recovered.localMark,
            ],
          },
          {
            pending:
              view === "map"
                ? { ...unavailable, membership: "local", localMark: true }
                : unavailable,
            failed: unavailable,
            recovered: ["absent", false, unavailable.localMark],
          },
          "the Map retains membership during a pending scan; failure withdraws it and recovery classifies B",
        );
      } finally {
        release.resolve();
        await failedBuild;
        Zotero.Items.getAll = getAll;
        await restore();
      }
    });
  }

  it("T1/P5/B-6 read-only Center detail classifies through the gateway when the Center index disagrees", async function () {
    await readyFixture();
    const restore = await mapFixture(true, true);
    const getAll = Zotero.Items.getAll;
    try {
      const renderRemoteCard = async () => {
        const win = await openFixtureCenter(library.items[0], () =>
          openCitationCenterReferences({
            remote: { id: "W9001", title: "Remote test source" },
            view: "citations",
            independent: true,
          }),
        );
        await showAll(win);
        const card = () =>
          win.document.querySelector(
            '[data-citation-result-entry-id="https://openalex.org/W9002"]',
          );
        await until(
          () => visible(win, card()),
          "the remote read-only citation actually rendered",
        );
        assert.isFalse(
          rowHasEnabledAction(win, card()!),
          "remote detail has no mutation action",
        );
        const membership = card()?.querySelector("[data-reference-membership]");
        assert.isTrue(
          visible(win, membership),
          "the read-only card has a visible membership label",
        );
        return { win, membership: membership?.textContent?.trim() };
      };
      const legacy = await getLocalCitationLibraryIndex();
      assert.isTrue(
        legacy.has(b.doi),
        "the separately cached library index knows B",
      );
      await access.rebuildTrackerLibraryIndex();
      assert.isTrue(
        settledValue(access.trackerLibraryIndex()).dois.has(b.doi),
        "both indexes agree that B is local before introducing disagreement",
      );
      const local = await renderRemoteCard();
      assert.equal(
        local.membership,
        getString("citation-status-in-library"),
        "the ready gateway initially includes B",
      );
      local.win.close();
      Zotero.Items.getAll = (async (
        _libraryID,
        _onlyTopLevel,
        _includeDeleted,
        asIDs,
      ) =>
        asIDs ? [library.items[0].id] : [library.items[0]]) as typeof getAll;
      await access.rebuildTrackerLibraryIndex();
      assert.isFalse(
        settledValue(access.trackerLibraryIndex()).dois.has(b.doi),
        "the gateway scan excludes B",
      );
      assert.isTrue(legacy.has(b.doi), "the old index still disagrees");
      assert.equal(
        (await renderRemoteCard()).membership,
        getString("citation-status-not-in-library"),
        "the gateway's known absence wins",
      );
    } finally {
      Zotero.Items.getAll = getAll;
      await restore();
    }
  });

  for (const rejects of [false, true]) {
    it(`W-9 an unmonitored local paper loads when the ${rejects ? "retried" : "held"} index is ready`, async function () {
      const restore = await mapFixture();
      const runtime = await running(await emptyFixture());
      const item = library.items[1];
      const getAll = Zotero.Items.getAll;
      const entered = deferred();
      const release = deferred();
      const failure = new Error("test library index failed");
      let hold = true;
      let build: Promise<void> | undefined;
      try {
        assert.isUndefined(settledValue(runtime.projection.summary(PAPER_B)));
        await access.rebuildTrackerLibraryIndex();
        Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
          if (hold && args[3]) {
            entered.resolve();
            await release.promise;
            if (rejects) throw failure;
          }
          return getAll.apply(Zotero.Items, args);
        }) as typeof getAll;
        build = access.rebuildTrackerLibraryIndex();
        void build.catch(() => undefined);
        await waitForGate(entered.promise);
        const win = await openCenter(item);
        await until(
          () =>
            win.document.documentElement
              ?.getAttribute("data-citation-selected-key")
              ?.endsWith(b.key) === true,
          "the real window selects a local paper without history",
        );
        assert.isEmpty(
          visibleDetailRows(win),
          "selection first occurs during the held scan",
        );
        release.resolve();
        if (rejects) {
          await Promise.allSettled([build]);
          await settled(win, "center-detail");
          assert.equal(access.trackerLibraryIndex().kind, "failed");
          hold = false;
          await access.rebuildTrackerLibraryIndex();
        } else await build;
        await settled(win, "center-detail");
        assert.sameMembers(
          visibleDetailRows(win).map((row) =>
            row.getAttribute("data-citation-result-entry-id")?.split("/").pop(),
          ),
          ["W1", "W2"],
          "this opening loads its read-only citation list without another selection",
        );
        assert.isFalse(
          visibleDetailRows(win).some((row) => rowHasEnabledAction(win, row)),
        );
      } finally {
        release.resolve();
        await Promise.allSettled([build]);
        Zotero.Items.getAll = getAll;
        await restore();
      }
    });
  }

  for (const state of ["pending", "failed"] as const) {
    it(`T1/P5/B-6 read-only Center detail leaves membership unclassified when the gateway index is ${state}`, async function () {
      await readyFixture();
      const restore = await mapFixture(true, true);
      const getAll = Zotero.Items.getAll;
      const entered = deferred();
      const release = deferred();
      let build: Promise<unknown> | undefined;
      try {
        assert.isTrue((await getLocalCitationLibraryIndex()).has(b.doi));
        Zotero.Items.getAll = (async () => {
          entered.resolve();
          await release.promise;
          throw new Error("injected read-only detail membership failure");
        }) as typeof getAll;
        build = access
          .rebuildTrackerLibraryIndex()
          .catch((error: unknown) => error);
        await waitForGate(entered.promise, "pending gateway membership lookup");
        if (state === "failed") {
          release.resolve();
          assert.instanceOf(await build, Error);
        }
        const win = await openFixtureCenter(library.items[0], () =>
          openCitationCenterReferences({
            remote: { id: "W9001", title: "Remote test source" },
            view: "citations",
            independent: true,
          }),
        );
        const card = () =>
          win.document.querySelector(
            '[data-citation-result-entry-id="https://openalex.org/W9002"]',
          );
        const detail = () =>
          win.document.getElementById("citation-center-detail");
        await until(
          () =>
            visible(win, card()) ||
            Boolean(detail() && unreadQualification(win, detail()!)),
          "the read-only renderer has painted a citation or its qualification",
        );
        const label = card()?.querySelector("[data-reference-membership]");
        if (visible(win, label)) {
          assert.notInclude(
            [
              getString("citation-status-in-library"),
              getString("citation-status-not-in-library"),
            ],
            label!.textContent?.trim(),
            "unknown gateway membership cannot be classified by the legacy index",
          );
        }
        const host = card()?.closest("[data-unread-availability]") ?? detail();
        assert.isTrue(
          Boolean(host && unreadQualification(win, host)),
          "read-only detail visibly qualifies unknown membership",
        );
      } finally {
        release.resolve();
        await build;
        Zotero.Items.getAll = getAll;
        await restore();
      }
    });
  }

  for (const error of [false, true]) {
    it(`T3 each sidebar batch leaves the current Unread filter intact on ${error ? "rejection" : "resolution"}`, async function () {
      const { runtime } = await readyFixture();
      await addSidebarPapers(runtime, 210);
      invalidateEffectiveMonitoringIndex();
      const win = await openCenter(library.items[0]);
      const button = (filter: "all" | "unread") =>
        win.document.getElementById(
          "citation-center-filter-" + filter,
        ) as HTMLButtonElement;
      const list = win.document.getElementById("citation-center-paper-list")!;
      const paint = () => ({
        qualification: unreadQualification(win, list),
        unreadFilterEnabled: !button("unread").disabled,
        rows: [...list.querySelectorAll("[data-citation-center-paper-key]")]
          .filter((row) => visible(win, row))
          .map((row) => [
            row.getAttribute("data-citation-center-paper-key"),
            row.getAttribute("data-citation-center-read-state"),
          ]),
      });
      const ready = () => {
        const current = paint();
        return (
          !current.qualification &&
          current.unreadFilterEnabled &&
          current.rows.length === 2 &&
          current.rows.some(
            ([key, state]) => key?.endsWith(a.key) && state === "unread",
          ) &&
          current.rows.some(
            ([key, state]) => key?.endsWith(b.key) && state === "unread",
          )
        );
      };
      await settled(win, "center-sidebar");
      button("unread").click();
      await until(ready, "the native Unread filter paints A and B");
      const expected = paint();
      const unread = settledValue(await runtime.citations(PAPER_B)).filter(
        ({ unread }) => unread,
      );
      assert.isNotEmpty(unread, "B has unread work in the store");
      try {
        let batches = 0;
        access.setUnreadPublicationBatchHook(async ({ view }) => {
          if (view === "center-sidebar") batches++;
        });
        button("all").click();
        await settled(win, "center-sidebar");
        assert.isAbove(
          batches,
          1,
          "the monitoring list has multiple production batches",
        );
        for (let at = 1; at <= batches; at++) {
          access.setUnreadPublicationBatchHook(undefined);
          button("unread").click();
          await until(ready, "the Unread filter is current");
          const entered = deferred();
          const release = deferred();
          let seen = 0;
          try {
            access.setUnreadPublicationBatchHook(async ({ view }) => {
              if (view !== "center-sidebar" || ++seen !== at) return;
              entered.resolve();
              await release.promise;
              if (error) throw new Error("obsolete sidebar batch rejected");
            });
            button("all").click();
            await waitForGate(entered.promise, "held sidebar batch " + at);
            button("unread").click();
            await until(ready, "the replacement filter paints during the hold");
            release.resolve();
            await settled(win, "center-sidebar");
            assert.deepEqual(
              paint(),
              expected,
              "obsolete sidebar batch " +
                at +
                " cannot change rows, qualification or the filter action",
            );
          } finally {
            release.resolve();
            access.setUnreadPublicationBatchHook(undefined);
            await settled(win, "center-sidebar");
          }
        }
      } finally {
        access.setUnreadPublicationBatchHook(undefined);
      }
    });
  }

  for (const surface of ["center-sidebar", "center-detail"] as const) {
    it(`T3 batched ${surface} publication stops when the next write makes it behind`, async function () {
      const f = await fixture();
      const replacementEntered = deferred();
      const releaseReplacement = deferred();
      let holdReplacement = false;
      f.environment.onStoreOpened = (store) => {
        const summaries = store.summaries.bind(store);
        const citations = store.citations.bind(store);
        const hold = async () => {
          if (holdReplacement) {
            replacementEntered.resolve();
            await releaseReplacement.promise;
          }
        };
        store.summaries = async () => {
          const value = await summaries();
          if (surface === "center-sidebar") await hold();
          return value;
        };
        store.citations = async (path) => {
          const value = await citations(path);
          if (surface === "center-detail" && path === PAPER_A) await hold();
          return value;
        };
      };
      const { runtime } = await readyFixture(f);
      const gateway = runtime as typeof runtime & Pick<TrackerStore, "apply">;
      assert.isFunction(
        gateway.apply,
        "gateway admits the contract batch writer",
      );
      const works = [
        "W2",
        ...Array.from({ length: 500 }, (_, index) => "W" + (10000 + index)),
      ];
      if (surface === "center-sidebar") {
        const papers = await addSidebarPapers(runtime, 500);
        await gateway.apply({
          papers,
          relationships: papers.map(({ path }) => ({
            paper: path,
            work: "W2",
            firstSeen: day(3),
            alert: true,
          })),
        });
        invalidateEffectiveMonitoringIndex();
      }
      await runtime.recordCheck(check(f.files, PAPER_A, ["W1", ...works]));
      const changeAll = (read: boolean) =>
        gateway.apply({
          works: works.map((id) => ({
            id,
            mark: {
              value: read,
              stamp: { sequence: read ? 10000 : 10001, writer: HIGH_WRITER },
            },
          })),
        });
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(
        () => Boolean(action(win, "read")),
        "large selected list is ready",
      );
      await settled(win, surface);
      // The real renderer yields at batch boundaries. A promise hook at that
      // boundary is needed to deterministically submit a write before paint
      // resumes; a DOM mutation observer cannot hold a particular yield.
      type Batch = {
        view: "center-sidebar" | "center-detail";
        remaining: number;
      };
      const setHook = (
        access as unknown as {
          setUnreadPublicationBatchHook: (
            hook: ((batch: Batch) => Promise<void>) | undefined,
          ) => void;
        }
      ).setUnreadPublicationBatchHook;
      assert.isFunction(setHook, "actual renderer batch boundary");
      const entered = deferred();
      const release = deferred();
      let obsoleteBatches = 0;
      let behind = false;
      let held = false;
      let first: Promise<unknown> | undefined;
      let second: Promise<unknown> | undefined;
      const hostId =
        surface === "center-detail"
          ? "citation-center-paper-detail"
          : "citation-center-paper-list";
      const rowSelector =
        surface === "center-detail"
          ? "[data-citation-result-entry-id]"
          : "[data-citation-center-paper-key]";
      const host = () => win.document.getElementById(hostId)!;
      const rows = (): Element[] => [...host().querySelectorAll(rowSelector)];
      const rowState = (row: Element) =>
        row
          .closest("[data-unread-availability]")
          ?.getAttribute("data-unread-availability");
      const marked = (row: Element) => {
        const state = row.closest("[data-unread-availability]");
        return Boolean(
          state &&
          ["updating", "unavailable"].includes(rowState(row) ?? "") &&
          [
            ...(state.matches("[data-unread-marker]") ? [state] : []),
            ...state.querySelectorAll("[data-unread-marker]"),
          ].some(
            (marker) =>
              // The line of "updating" shows after a second.
              (rowState(row) === "updating" || visible(win, marker)) &&
              (!marker.closest(rowSelector) ||
                marker.closest(rowSelector) === row) &&
              Boolean(
                marker.textContent?.trim() || marker.getAttribute("aria-label"),
              ),
          ),
        );
      };
      const readPaintsBefore = new Set<string>();
      const rowId = (row: Element) =>
        row.getAttribute(rowSelector.slice(1, -1))!;
      const rowIsRead = (row: Element) =>
        surface === "center-sidebar"
          ? row.getAttribute("data-citation-center-read-state") === "read"
          : [...row.querySelectorAll(".cc-state")].some(
              (badge) =>
                badge.textContent?.trim() === getString("result-read-label"),
            );
      const paints: string[] = [];
      const checkRows = () => {
        for (const row of rows()) {
          if (!visible(win, row)) continue;
          if (rowIsRead(row) && !readPaintsBefore.has(rowId(row)))
            paints.push("new obsolete read value: " + rowId(row));
          if (behind && !marked(row))
            paints.push(
              "row lacks its updating/unavailable marker: " +
                row.getAttribute(rowSelector.slice(1, -1)),
            );
          if (
            behind &&
            rowState(row) === "unavailable" &&
            [
              ...row.querySelectorAll<HTMLButtonElement>(
                "[data-citation-read-action]",
              ),
            ].some((button) => visible(win, button) && !button.disabled)
          )
            paints.push("row exposes a dependent action");
        }
      };
      const inspect = (records: MutationRecord[]) => {
        for (const record of records) {
          if (!record.target) continue;
          const target =
            record.target.nodeType === 1
              ? (record.target as Element)
              : record.target.parentElement;
          const row = target?.closest(rowSelector);
          if (
            row &&
            !readPaintsBefore.has(rowId(row)) &&
            ((record.attributeName === "data-citation-center-read-state" &&
              record.oldValue === "read") ||
              (record.type === "characterData" &&
                record.oldValue?.trim() === getString("result-read-label")))
          )
            paints.push("transient obsolete read value: " + rowId(row));
          if (
            behind &&
            record.type === "attributes" &&
            record.attributeName === "data-unread-availability" &&
            (record.oldValue === "current" ||
              (record.target as Element).getAttribute(
                "data-unread-availability",
              ) === "current")
          )
            paints.push("obsolete publication became current");
          if (
            row &&
            !readPaintsBefore.has(rowId(row)) &&
            surface === "center-detail"
          ) {
            for (const node of [...record.addedNodes, ...record.removedNodes]) {
              if (
                node?.nodeType === 1 &&
                (node as Element).matches(".cc-state") &&
                node.textContent?.trim() === getString("result-read-label")
              )
                paints.push("transient obsolete read badge: " + rowId(row));
            }
          }
          for (const node of Array.from(record.addedNodes)) {
            if (!node || node.nodeType !== 1) continue;
            const element = node as Element;
            for (const row of [
              ...(element.matches(rowSelector) ? [element] : []),
              ...element.querySelectorAll(rowSelector),
            ])
              if (
                (behind && rowState(row) === "current") ||
                (rowIsRead(row) && !readPaintsBefore.has(rowId(row)))
              )
                paints.push("obsolete row inserted: " + rowId(row));
          }
        }
        checkRows();
      };
      const observer = new win.MutationObserver(inspect);
      for (const row of rows())
        if (rowIsRead(row)) readPaintsBefore.add(rowId(row));
      try {
        // Install commit gate only on the overtaking write.
        f.files.onStep = undefined;
        setHook(async (batch) => {
          if (batch.view !== surface) return;
          if (behind) obsoleteBatches++;
          if (!held && batch.remaining > 0) {
            held = true;
            entered.resolve();
            await release.promise;
          }
        });
        first = changeAll(true);
        await waitForGate(entered.promise);
        const commit = pause(f, "after-commit");
        try {
          second = changeAll(false);
          // Let invalidation paint its updating state, then watch the actual
          // DOM continuously before letting the obsolete batch resume.
          await until(
            () => rows().every((row) => !visible(win, row) || marked(row)),
            "remaining rows are visibly updating or unavailable after invalidation",
          );
          for (const row of rows())
            if (rowIsRead(row)) readPaintsBefore.add(rowId(row));
          assert.isTrue(
            rows().some((row) => !rowIsRead(row)),
            "held publication still has unread rows whose obsolete read values would be distinguishable",
          );
          behind = true;
          observer.observe(host(), {
            subtree: true,
            childList: true,
            attributes: true,
            attributeOldValue: true,
            characterData: true,
            characterDataOldValue: true,
            attributeFilter: [
              "data-unread-availability",
              "aria-label",
              "data-citation-center-read-state",
              "class",
              "disabled",
            ],
          });
          release.resolve();
          await waitForGate(commit.entered);
          assert.equal(
            obsoleteBatches,
            0,
            "obsolete publication painted no further batches",
          );
          // Drain mutation records, including the last paint without a yield.
          inspect(observer.takeRecords());
          checkRows();
          assert.isEmpty(
            paints,
            "obsolete rows never become authoritative after invalidation",
          );
          const detail = host();
          assert.include(
            ["updating", "unavailable"],
            detail.getAttribute("data-unread-availability"),
            '["updating", "unavailable"] must include detail.getAttribute("data-unread-availability")',
          );
          if (detail.getAttribute("data-unread-availability") === "unavailable")
            assert.isFalse(
              [
                ...detail.querySelectorAll<HTMLButtonElement>(
                  "[data-citation-read-action]",
                ),
              ].some((button) => !button.disabled && visible(win, button)),
              "withdrawn rows cannot offer stale actions",
            );
        } finally {
          // Hold the actual replacement read, not an arbitrary time delay.
          // Observe until that read has entered, including a final obsolete
          // batch which paints without invoking the batch hook again.
          holdReplacement = true;
          commit.release();
        }
        await waitForGate(replacementEntered.promise);
        inspect(observer.takeRecords());
        checkRows();
        assert.isEmpty(
          paints,
          "no obsolete final paint before replacement read",
        );
        assert.equal(obsoleteBatches, 0, "no obsolete batch resumes");
        behind = false;
        releaseReplacement.resolve();
        await Promise.all([first, second]);
        await settled(win, surface);
        inspect(observer.takeRecords());
        assert.isEmpty(
          paints,
          "no newly painted obsolete read values throughout the replacement publication",
        );
        // All test works are unread again. Rows already painted by the first
        // publication before invalidation must also be corrected.
        const affectedRows = rows().filter((row) =>
          surface === "center-sidebar"
            ? library.items.some((item) => rowId(row).endsWith(item.key))
            : works.some(
                (work) =>
                  rowId(row).endsWith("/" + work) || rowId(row) === work,
              ),
        );
        assert.isNotEmpty(
          affectedRows,
          "fresh publication contains affected rows",
        );
        assert.isFalse(
          affectedRows.some(rowIsRead),
          "fresh publication contains no obsolete read value",
        );
        await until(
          () => Boolean(action(win, "read")) && !action(win, "read")?.disabled,
          "fresh batches finish",
        );
      } finally {
        observer.disconnect();
        release.resolve();
        releaseReplacement.resolve();
        setHook(undefined);
        await Promise.allSettled([first, second]);
      }
    });
  }

  it("T2 projection suspension offers a working Retry or gives an unconditional restart instruction", async function () {
    const f = await fixture();
    let fail = false;
    f.environment.onStoreOpened = (store) => {
      const paper = store.paper.bind(store);
      store.paper = async (path) => {
        if (fail) throw new Error("injected projection reread failure");
        return paper(path);
      };
      const summaries = store.summaries.bind(store);
      store.summaries = async () => {
        if (fail) throw new Error("injected projection reread failure");
        return summaries();
      };
    };
    // Use the production notice callback only; all actual file operations
    // remain in the isolated fixture. Observe and dismiss the actual native
    // alert after it has rendered its localized message.
    const production = productionRuntimeEnvironment();
    const messages: string[] = [];
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const window = subject as Window;
        window.addEventListener(
          "load",
          () => {
            if (
              window.document.documentURI !==
              "chrome://global/content/commonDialog.xhtml"
            )
              return;
            const dialog = window.document.getElementById("commonDialog");
            if (dialog?.getAttribute("windowtype") !== "prompt:alert") return;
            messages.push(
              window.document.getElementById("infoBody")?.textContent ?? "",
            );
            (dialog as Element & { acceptDialog(): void }).acceptDialog();
          },
          { once: true },
        );
      },
    };
    f.environment.notify = production.environment.notify;
    try {
      const { runtime } = await readyFixture(f);
      const win = await openCenter(library.items[0]);
      await showAll(win);
      await until(() => Boolean(action(win, "read")), "initial detail");
      fail = true;
      Services.ww.registerNotification(observer);
      try {
        await runtime
          .mark({ paper: PAPER_A, work: "W2", read: true })
          .catch(() => undefined);
        await until(
          () => !runtime.projection.ready,
          "failed settlement reread makes the projection unavailable",
        );
      } finally {
        Services.ww.unregisterNotification(observer);
      }
      assert.isFalse(
        runtime.projection.ready,
        "runtime.projection.ready must be false",
      );
      fail = false;
      const retry = () =>
        [...win.document.querySelectorAll<HTMLButtonElement>("button")].find(
          (button) =>
            visible(win, button) &&
            !button.disabled &&
            [
              getString("citation-center-retry"),
              getString("projection-retry"),
            ].includes(button.textContent?.trim() ?? ""),
        );
      await until(
        () =>
          runtime.projection.ready ||
          Boolean(retry()) ||
          !visible(win, action(win, "read")) ||
          Boolean(action(win, "read")?.disabled),
        "the Center reacts to projection suspension",
      );
      // A restart-only recovery is expressly permitted. If the UI offers a
      // Retry, it has to actually make the projection authoritative again.
      if (!runtime.projection.ready && retry()) {
        retry()!.click();
        await until(
          () => runtime.projection.ready,
          "Retry restores the projection when storage is readable again",
        );
      }
      if (runtime.projection.ready) {
        await until(
          () =>
            Boolean(action(win, "unread")) &&
            visible(win, action(win, "unread")) &&
            !action(win, "unread")?.disabled,
          "successful in-session recovery displays the committed mark",
        );
      } else {
        assert.isNotEmpty(messages, "messages must be nonempty");
        const text = messages.join("\n");
        assert.include(
          text,
          "injected projection reread failure",
          'text must include "injected projection reread failure"',
        );
        assert.match(
          text,
          /restart\s+Zotero|重启\s*Zotero/i,
          "Expected match for text, /restart\\s+Zotero|重启\\s*Zotero/i",
        );
        assert.notMatch(
          text,
          /if this persists|如果问题持续/i,
          "restart-only recovery must not imply an in-session retry will eventually succeed",
        );
        for (const id of [
          "citation-center-refresh-selected",
          "citation-center-refresh-all",
        ]) {
          const button = win.document.getElementById(
            id,
          ) as HTMLButtonElement | null;
          assert.isFalse(
            visible(win, button) && !button?.disabled,
            "restart-only recovery must not offer a check action that cannot run",
          );
        }
      }
    } finally {
      production.dispose();
    }
  });

  it("the monitoring menu reports an unresolved target without claiming a successful write", async function () {
    const { runtime } = await readyFixture();
    const hooks = await import("../../src/hooks");
    const register = Zotero.MenuManager.registerMenu;
    const unregister = Zotero.MenuManager.unregisterMenu;
    const path = Zotero.URI.getLibraryPath;
    const main = Zotero.getMainWindow;
    const log = Zotero.logError;
    const toolkit = globals.ztoolkit;
    const notices: string[] = [];
    const successNotices: string[] = [];
    const errors: unknown[] = [];
    const menus: Parameters<typeof register>[0][] = [];
    const replacement = Object.create(toolkit as object);
    Object.defineProperty(replacement, "ProgressWindow", {
      value: class {
        private text = "";
        private type = "";
        createLine(line: { text: string; type?: string }) {
          this.text = line.text;
          this.type = line.type ?? "";
          return this;
        }
        show() {
          notices.push(this.text);
          if (this.type === "success") successNotices.push(this.text);
        }
      },
    });
    globals.ztoolkit = replacement;
    Zotero.MenuManager.registerMenu = ((
      menu: Parameters<typeof register>[0],
    ) => {
      menus.push(menu);
      return "test-menu-" + menus.length;
    }) as typeof register;
    Zotero.MenuManager.unregisterMenu = (() => true) as typeof unregister;
    const unresolved = fakeItem({
      ...a,
      libraryID: 99,
      key: "CCCC3333",
      title: "Unresolved",
    });
    Zotero.URI.getLibraryPath = ((id: number) => {
      if (id === 99) throw new Error("No library path");
      return path(id);
    }) as typeof path;
    Zotero.logError = ((error: unknown) => {
      errors.push(error);
    }) as typeof log;
    try {
      hooks.registerMenus();
      type Menu = {
        menus?: Menu[];
        onShowing?: (event: unknown, context: unknown) => void;
        onCommand?: (event: Event, context: unknown) => void;
      };
      const menu = (menus[0] as unknown as Menu).menus![0].menus!;
      const elem = main.call(Zotero).document.createElement("span");
      const context = {
        items: [unresolved],
        collectionTreeRows: [],
        menuElem: elem,
        setVisible() {},
        setEnabled() {},
      };
      const start = menu.find((entry) => {
        elem.removeAttribute("label");
        entry.onShowing?.({}, context);
        return elem.getAttribute("label") === getString("menu-monitor-paper");
      });
      assert.exists(start?.onCommand, "start?.onCommand must exist");
      Zotero.getMainWindow = (() => ({
        closed: true,
      })) as unknown as typeof main;
      errors.length = 0;
      notices.length = 0;
      successNotices.length = 0;
      start!.onCommand!(
        new elem.ownerDocument!.defaultView!.Event("command", {
          bubbles: true,
        }),
        context,
      );
      await until(
        () => notices.length > 0 || errors.length > 0,
        "command reports its outcome",
      );
      assert.notInclude(
        notices,
        getString("monitor-status-paper-started", {
          args: { title: "Unresolved" },
        }),
        'Expected notInclude for notices, getString("monitor-status-paper-started", { args: { title: "Unresolved" }, })',
      );
      assert.isEmpty(successNotices, "no target was acknowledged");
      assert.isTrue(
        errors.length > 0 || notices.length > 0,
        "unresolved target is reported",
      );
      assert.lengthOf(
        settledValue(runtime.projection.summaries()),
        2,
        "Expected lengthOf for runtime.projection.summaries(), 2",
      );
    } finally {
      hooks.unregisterMenus();
      globals.ztoolkit = toolkit;
      Zotero.MenuManager.registerMenu = register;
      Zotero.MenuManager.unregisterMenu = unregister;
      Zotero.URI.getLibraryPath = path;
      Zotero.getMainWindow = main;
      Zotero.logError = log;
    }
  });

  it("the latest-unread menu opens the newest unread store card and follows marks", async function () {
    const { f, runtime } = await readyFixture();
    await runtime.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        { id: "W2", facts: PREPRINT },
        {
          id: "W3",
          facts: {
            ...JOURNAL,
            title: "Unrelated earlier publication discovered later",
            publicationDate: "2026-01-19",
          },
        },
      ]),
    );
    const menu = await registerFixtureItemMenu();
    menu.select(library.items[0]);
    try {
      const launchLatest = async () => {
        const { latest, children } = menu.open();
        await whenLatestMenuSettled();
        assert.isTrue(latest.visible);
        assert.isTrue(latest.enabled);
        assert.equal(
          latest.label,
          getString("menu-most-recent-unread-citation"),
        );
        const open = children.find((entry) => {
          entry.show();
          return entry.label === getString("menu-open-in-openalex");
        });
        assert.isTrue(
          open?.visible && open.enabled,
          "OpenAlex command is enabled",
        );
        open!.command();
      };
      await launchLatest();
      assert.deepEqual(menu.launched, ["https://openalex.org/W2"]);
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      await launchLatest();
      assert.deepEqual(menu.launched, [
        "https://openalex.org/W2",
        "https://openalex.org/W3",
      ]);
      await runtime.mark({ paper: PAPER_A, work: "W3", read: true });
      const { latest } = menu.open();
      await whenLatestMenuSettled();
      assert.isFalse(latest.visible, "no latest-unread entry remains");
    } finally {
      menu.dispose();
    }
  });

  it("an invalidated delayed read card cannot hide the new reminder, and the list offers Unread after restart", async function () {
    const { f, runtime } = await readyFixture();
    const win = await openCenter(library.items[1]);
    await showAll(win);
    await until(
      () => Boolean(action(win, "read")),
      "the real list initially displays B's unread card",
    );
    const entered = deferred(),
      release = deferred(),
      returned = deferred();
    void entered.promise.catch(() => undefined);
    const citations = runtime.citations.bind(runtime);
    let reads = 0;
    runtime.citations = async (path) => {
      const snapshot = await citations(path);
      if (path === PAPER_B && ++reads === 1) {
        // The first invalidation reads a card that has just been marked read.
        try {
          assert.isFalse(
            settledValue(snapshot).find((card) => card.work === "W2")?.unread,
            'snapshot.find((card) => card.work === "W2")?.unread must be false',
          );
        } catch (error) {
          // The gateway also turns rejected citation reads into failed envelopes.
          entered.reject(error);
          throw error;
        }
        entered.resolve();
        await release.promise;
        returned.resolve();
      }
      return snapshot;
    };
    let observer: MutationObserver | undefined;
    try {
      assert.isTrue(
        await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
        'await runtime.mark({ paper: PAPER_A, work: "W2", read: true }) must be true',
      );
      await Promise.race([
        entered.promise,
        until(
          () => reads > 0,
          "the open list reads after the first invalidation",
        ),
      ]);
      assert.isTrue(
        await runtime.mark({ paper: PAPER_A, work: "W2", read: false }),
        'await runtime.mark({ paper: PAPER_A, work: "W2", read: false }) must be true',
      );
      const stale: Element[] = [];
      const watch = new win.MutationObserver(() => {
        const button = action(win, "unread");
        if (button) stale.push(button);
      });
      observer = watch;
      watch.observe(win.document.documentElement!, {
        childList: true,
        subtree: true,
      });
      release.resolve();
      await returned.promise;
      await until(
        () => reads > 1 && Boolean(action(win, "read")),
        "B must reread after the later invalidation",
      );
      // Let the list consumer and DOM mutation observer finish the released read.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.isNull(
        action(win, "unread"),
        'action(win, "unread") must be null',
      );
      assert.isEmpty(
        stale,
        "the old read response must never hide the restored reminder",
      );
      watch.disconnect();
      assert.isTrue(
        await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
        'await runtime.mark({ paper: PAPER_A, work: "W2", read: true }) must be true',
      );
      await until(
        () => Boolean(action(win, "unread")),
        "open B list reflects a read action in A",
      );
      assert.isNull(action(win, "read"), 'action(win, "read") must be null');
      disposeCitationCenter();
      await stopTrackerRuntime();
      const restarted = await running(f);
      invalidateEffectiveMonitoringIndex();
      const reopened = await openCenter(library.items[1]);
      await showAll(reopened);
      await until(
        () => Boolean(action(reopened, "unread")),
        "read alert has an Unread control after restart",
      );
      assert.isFalse(
        action(reopened, "unread")!.disabled,
        'action(reopened, "unread")!.disabled must be false',
      );
      action(reopened, "unread")!.click();
      await until(
        () =>
          checkSettled(
            restarted.projection.summary(PAPER_B),
            (summary) =>
              summary?.unreadCount === 1 && Boolean(action(reopened, "read")),
          ),
        "actual Mark as Unread control restores the reminder",
      );
      await assertView(restarted, PAPER_A, 1, ["W2"], ["W1", "W2"]);
      await assertView(restarted, PAPER_B, 1, ["W2"], ["W1", "W2"]);
      await assertFresh(f, restarted);
    } finally {
      release.resolve();
      observer?.disconnect();
    }
  });

  for (const command of ["read", "unread"] as const) {
    for (const reject of [false, true]) {
      it(`the visible Mark as ${command} keeps the reminder pending until ${reject ? "a rejected commit is reported" : "acknowledgement"}`, async function () {
        const f = await fixture();
        let readCards: TrackerStore["citations"] | undefined;
        f.environment.onStoreOpened = (store) => {
          readCards = store.citations.bind(store);
        };
        const { runtime } = await readyFixture(f);
        const title = PREPRINT.title!;
        await runtime.recordCheck(
          check(f.files, PAPER_A, ["W1", { id: "W2", facts: PREPRINT }]),
        );
        const previous = command === "read" ? "unread" : "read";
        if (command === "unread") {
          assert.isTrue(
            await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
            'await runtime.mark({ paper: PAPER_A, work: "W2", read: true }) must be true',
          );
        }
        const win = await openCenter(library.items[0]);
        await showAll(win);
        const control = (kind: "read" | "unread") =>
          cardWithTitle(win, title)?.querySelector<HTMLButtonElement>(
            `[data-citation-read-action="${kind}"]`,
          ) ?? null;
        await until(
          () =>
            reminderState(win, title) === previous &&
            visible(win, control(command)),
          "the open Center displays the initial reminder and its action",
        );
        const button = control(command)!;
        assert.isFalse(button.disabled, "button.disabled must be false");
        assert.isTrue(
          visible(win, button),
          "visible(win, button) must be true",
        );
        assert.isNull(
          win.document.querySelector(".cc-pane-message[role=alert]"),
          'win.document.querySelector(".cc-pane-message[role=alert]") must be null',
        );

        // Observe actual rendered state during the write, including a
        // premature change that a later repaint might otherwise conceal.
        const premature: ReturnType<typeof reminderBadges>[] = [];
        const observer = new win.MutationObserver(() => {
          const badges = reminderBadges(win, cardWithTitle(win, title));
          if (badges.length !== 1 || badges[0] !== previous)
            premature.push(badges);
        });
        const verifyPending = () => {
          assert.equal(
            reminderState(win, title),
            previous,
            "the original reminder stays visible",
          );
          assert.isNull(
            control(previous),
            "the opposite action must not appear as completed",
          );
          const pending = control(command);
          assert.isTrue(
            visible(win, pending),
            "visible(win, pending) must be true",
          );
          assert.isTrue(
            Boolean(
              pending?.disabled ||
              pending?.getAttribute("aria-disabled") === "true" ||
              pending?.getAttribute("aria-busy") === "true",
            ),
            "the mark control indicates a pending write",
          );
          assert.isEmpty(
            premature,
            "no optimistic change of the visible reminder",
          );
          assert.equal(
            pendingPrevious(runtime.projection.summary(PAPER_A))?.unreadCount,
            previous === "unread" ? 1 : 0,
            'runtime.projection.summary(PAPER_A)?.unreadCount must equal previous === "unread" ? 1 : 0',
          );
        };

        const commit = pause(
          f,
          "before-commit",
          reject ? new Error("injected mark commit failure") : undefined,
        );
        let acknowledgement: ReturnType<typeof pause> | undefined;
        try {
          observer.observe(win.document.documentElement!, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
          });
          button.click();
          await waitForGate(commit.entered);
          verifyPending();
          commit.release();
          if (reject) {
            await until(
              () =>
                runtime.stopped &&
                f.notices.some((notice) => notice.kind === "writes-stopped"),
              "the rejected commit stops writes",
            );
            await until(
              () =>
                visible(
                  win,
                  win.document.querySelector(".cc-pane-message[role=alert]"),
                ),
              "the actual mark command displays its failure",
            );
            await settled(win, "center-detail");
            const fresh = await readCards!(PAPER_A);
            assert.exists(
              fresh.find((card) => card.work === "W2" && card.listed),
              "the rejected commit preserves the stored card",
            );
            const detail = win.document.getElementById(
              "citation-center-paper-detail",
            );
            if (
              detail?.getAttribute("data-unread-availability") === "unavailable"
            ) {
              assertUnavailableDetail(win);
              assert.isEmpty(
                reminderBadges(win, detail),
                "unavailable detail has no read or unread badges",
              );
            } else {
              assertCurrentCenterCards(win, fresh);
              assert.isFalse(
                [
                  ...win.document.querySelectorAll<HTMLButtonElement>(
                    "[data-citation-read-action]",
                  ),
                ].some((button) => visible(win, button) && !button.disabled),
                "stopped storage disables writes while the fresh reminder remains visible",
              );
            }
            assert.isNull(control(previous), "control(previous) must be null");
            await assertView(
              runtime,
              PAPER_A,
              previous === "unread" ? 1 : 0,
              previous === "unread" ? ["W2"] : [],
              ["W1", "W2"],
            );
            assert.isFalse(
              premature.some((badges) => badges.includes(command)),
              "the rejected mark never displays its requested reminder state",
            );
            // The rejected entry was already flushed. Reopening a copy can
            // replay it, so compare the still-open store, not a recovery.
          } else {
            // The commit itself is durable here, but the write has not
            // returned. Its visible acknowledgement must still wait.
            acknowledgement = pause(f, "after-commit");
            await waitForGate(acknowledgement.entered);
            verifyPending();
            observer.disconnect();
            acknowledgement.release();
            await until(
              () =>
                reminderState(win, title) === command &&
                visible(win, control(previous)),
              "the acknowledged mark changes the visible reminder and offers its inverse",
            );
            assert.isFalse(
              control(previous)!.disabled,
              "control(previous)!.disabled must be false",
            );
            assert.isNull(control(command), "control(command) must be null");
            await assertView(
              runtime,
              PAPER_A,
              command === "unread" ? 1 : 0,
              command === "unread" ? ["W2"] : [],
              ["W1", "W2"],
            );
            await assertFresh(f, runtime);
          }
        } finally {
          observer.disconnect();
          commit.release();
          acknowledgement?.release();
        }
      });
    }
  }

  it("an open list removes both visible version labels after an equal-count correction on another paper", async function () {
    const { f, runtime } = await readyFixture();
    // Use titles that differ visibly but normalize to the same title. A's
    // summary and ordinary displayed facts stay unchanged during B's check.
    const preprint = { ...PREPRINT, title: PREPRINT.title + "." };
    const journal = { ...JOURNAL, title: JOURNAL.title + "!" };
    await runtime.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        { id: "W2", facts: preprint },
        { id: "W3", facts: journal },
      ]),
    );
    await runtime.recordCheck(
      check(f.files, PAPER_B, ["W1", { id: "W3", facts: journal }]),
    );
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"], ["W1", "W2", "W3"]);
    await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W3"]);
    const versions = async () =>
      Object.fromEntries(
        settledValue(await runtime.citations(PAPER_A)).map((card) => [
          card.work,
          card.versions,
        ]),
      );
    assert.deepEqual(
      await versions(),
      { W1: [], W2: ["W3"], W3: ["W2"] },
      'await versions() must match { W1: [], W2: ["W3"], W3: ["W2"] }',
    );
    const win = await openCenter(library.items[0]);
    await showAll(win);
    // A stable, locale-independent selector on the actual visible version
    // label, with the other work's short ID. The label must render some text
    // that identifies that counterpart; a hidden marker does not count.
    const versionLabel = (title: string, other: string) =>
      cardWithTitle(win, title)?.querySelector(
        `[data-citation-version-work="${other}"]`,
      );
    await until(
      () =>
        visible(win, versionLabel(preprint.title, "W3")) &&
        visible(win, versionLabel(journal.title, "W2")),
      "both initial cards visibly label the other version",
    );
    for (const [title, other, facts] of [
      [preprint.title, "W3", journal],
      [journal.title, "W2", preprint],
    ] as const) {
      const text = versionLabel(title, other)?.textContent?.trim() ?? "";
      assert.isNotEmpty(text, "version label is visible text");
      assert.isTrue(
        [other, facts.title, facts.sourceName, facts.publicationDate].some(
          (value) => Boolean(value && text.includes(value)),
        ),
        "the label identifies the other version",
      );
    }
    const prior = structuredClone(
      settledValue(runtime.projection.summary(PAPER_A)),
    );
    // Only the matching fact changes, and only B is checked. A has no new
    // mark, new citation, changed count, or last-check date to refresh it.
    f.files.time += MINUTE;
    await runtime.recordCheck(
      check(f.files, PAPER_B, [
        "W1",
        { id: "W3", facts: { ...journal, firstAuthor: "Alice Jones" } },
      ]),
    );
    assert.deepEqual(
      settledValue(runtime.projection.summary(PAPER_A)),
      prior,
      "runtime.projection.summary(PAPER_A) must match prior",
    );
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"], ["W1", "W2", "W3"]);
    await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W3"]);
    assert.deepEqual(
      await versions(),
      { W1: [], W2: [], W3: [] },
      "await versions() must match { W1: [], W2: [], W3: [] }",
    );
    await until(
      () =>
        reminderState(win, preprint.title) === "unread" &&
        reminderState(win, journal.title) === "unread" &&
        !visible(win, versionLabel(preprint.title, "W3")) &&
        !visible(win, versionLabel(journal.title, "W2")),
      "the list already on screen removes the obsolete version labels without losing either unread card",
    );
    await assertFresh(f, runtime);
  });

  // These three outcomes cover both the pre-commit failure and the committed
  // but rejected result. The real Refresh command controls the pending UI.
  for (const failure of [undefined, "before-log", "after-commit"] as const) {
    it(
      "the visible check command " +
        (failure ?? "acknowledges only after commit"),
      async function () {
        const { f, runtime } = await readyFixture();
        const restore = await fakeCitingService(f, () =>
          ["W1", "W2", "W3"].map((id) => citingWork(id)),
        );
        const win = await openCenter(library.items[0]);
        try {
          await until(
            () => Boolean(action(win, "read")),
            "initial unread card",
          );
          const refresh = win.document.getElementById(
            "citation-center-refresh-selected",
          ) as HTMLButtonElement;
          assert.isFalse(refresh.disabled, "refresh.disabled must be false");
          const gate = pause(
            f,
            failure ?? "before-commit",
            failure ? new Error("injected check failure") : undefined,
          );
          try {
            refresh.click();
            await waitForGate(gate.entered);
            assert.isTrue(
              refresh.disabled,
              "check stays pending while commit is unresolved",
            );
            assert.isNotNull(
              win.document.querySelector(".cc-pane-progress-text"),
              'Expected isNotNull for win.document.querySelector(".cc-pane-progress-text")',
            );
            const progress = win.document.querySelector(
              "#citation-center-detail-footer .cc-pane-progress",
            ) as HTMLElement;
            assert.exists(progress, "progress must exist");
            assert.notEqual(
              progress.style.display,
              "none",
              "visible pending progress",
            );
            assert.isBelow(
              win.document.querySelectorAll(
                '[data-citation-read-action="read"]',
              ).length,
              2,
              "new reminder is not displayed as complete",
            );
          } finally {
            gate.release();
          }
          if (failure) {
            await until(
              () =>
                runtime.stopped &&
                f.notices.some((notice) => notice.kind === "writes-stopped"),
              "failed check reports stopped storage",
            );
            await until(
              () => getCitationCheckDiagnostic(a)?.lastStatus === "failed",
              "caller reports failed completion",
            );
            await until(
              () =>
                Boolean(
                  win.document.querySelector(
                    ".cc-detail-message, .cc-pane-message[role=alert]",
                  ),
                ),
              "visible failed check",
            );
            await assertView(
              runtime,
              PAPER_A,
              failure === "after-commit" ? 2 : 1,
              failure === "after-commit" ? ["W2", "W3"] : ["W2"],
            );
          } else {
            await until(
              () =>
                !refresh.disabled &&
                win.document.querySelectorAll(
                  '[data-citation-read-action="read"]',
                ).length === 2,
              "complete result is displayed only after acknowledgement",
            );
            await assertView(runtime, PAPER_A, 2, ["W2", "W3"]);
          }
          await assertFresh(f, runtime);
        } finally {
          restore();
        }
      },
    );
  }

  for (const failure of [undefined, "before-log", "after-commit"] as const) {
    it(
      "the monitoring menu " +
        (failure ?? "announces success only after commit"),
      async function () {
        const { f, runtime } = await readyFixture();
        // Expose the existing private registration functions for this test:
        // their normal menu definitions/callbacks must run without startup of
        // unrelated services. No duplicated monitoring command in the test.
        const hooks = (await import("../../src/hooks")) as unknown as {
          registerMenus(): void;
          unregisterMenus(): void;
        };
        const register = Zotero.MenuManager.registerMenu;
        const unregister = Zotero.MenuManager.unregisterMenu;
        const main = Zotero.getMainWindow;
        const log = Zotero.logError;
        const errors: unknown[] = [];
        const notices: string[] = [];
        const registered: unknown[] = [];
        const toolkit = globals.ztoolkit;
        const replacement = Object.create(toolkit as object);
        Object.defineProperty(replacement, "ProgressWindow", {
          value: class {
            private text = "";
            createLine(line: { text: string }) {
              this.text = line.text;
              return this;
            }
            show() {
              notices.push(this.text);
            }
          },
        });
        globals.ztoolkit = replacement;
        Zotero.MenuManager.registerMenu = ((options: unknown) => {
          registered.push(options);
          return "test-menu-" + registered.length;
        }) as typeof register;
        Zotero.MenuManager.unregisterMenu = (() => true) as typeof unregister;
        Zotero.logError = ((error: unknown) => {
          errors.push(error);
        }) as typeof log;
        try {
          assert.isFunction(
            hooks.registerMenus,
            "Expose the existing menu registration entry",
          );
          hooks.registerMenus();
          type Menu = {
            menus?: Menu[];
            onShowing?: (event: unknown, context: unknown) => void;
            onCommand?: (event: Event, context: unknown) => void;
          };
          const menu = (registered[0] as Menu).menus![0].menus!;
          const elem = main.call(Zotero).document.createElement("span");
          const context = {
            items: [library.items[0]],
            collectionTreeRows: [],
            menuElem: elem,
            setVisible() {},
            setEnabled() {},
          };
          const stop = menu.find((entry) => {
            elem.removeAttribute("label");
            entry.onShowing?.({}, context);
            return (
              elem.getAttribute("label") ===
              getString("menu-stop-monitor-paper")
            );
          });
          assert.exists(stop?.onCommand, "actual stop-monitoring menu command");
          const gate = pause(
            f,
            failure ?? "before-commit",
            failure ? new Error("injected monitoring failure") : undefined,
          );
          try {
            errors.length = 0;
            stop!.onCommand!(
              new elem.ownerDocument!.defaultView!.Event("command", {
                bubbles: true,
              }),
              context,
            );
            await waitForGate(gate.entered);
            assert.isEmpty(notices, "no optimistic success notification");
            if (!failure)
              assert.isTrue(
                pendingPrevious(runtime.projection.summary(PAPER_A))?.monitored,
                "runtime.projection.summary(PAPER_A)?.monitored must be true",
              );
            // Error reporter logs and omits its native modal prompt when its
            // parent window is closed; the completion path itself is unmodified.
            if (failure)
              Zotero.getMainWindow = (() => ({
                closed: true,
              })) as unknown as typeof main;
          } finally {
            gate.release();
          }
          if (failure) {
            await until(
              () => runtime.stopped && errors.length > 0,
              "failed menu action reaches its real error reporter",
            );
            assert.isEmpty(
              notices,
              "rejected transaction cannot report success",
            );
            assert.equal(
              settledValue(runtime.projection.summary(PAPER_A))?.monitored,
              failure !== "after-commit",
              'runtime.projection.summary(PAPER_A)?.monitored must equal failure !== "after-commit"',
            );
          } else {
            await until(
              () => notices.length === 1,
              "real command announces completion",
            );
            assert.equal(
              notices[0],
              getString("monitor-status-paper-stopped", {
                args: { title: a.title },
              }),
              'notices[0] must equal getString("monitor-status-paper-stopped", { args: { title: a.title }, })',
            );
            assert.isFalse(
              settledValue(runtime.projection.summary(PAPER_A))?.monitored,
              "runtime.projection.summary(PAPER_A)?.monitored must be false",
            );
          }
          Zotero.getMainWindow = main;
          await assertFresh(f, runtime);
          if (failure) assert.isEmpty(notices, "notices must be empty");
        } finally {
          hooks.unregisterMenus?.();
          globals.ztoolkit = toolkit;
          Zotero.MenuManager.registerMenu = register;
          Zotero.MenuManager.unregisterMenu = unregister;
          Zotero.getMainWindow = main;
          Zotero.logError = log;
        }
      },
    );
  }
  type UiEffectCase = {
    component: string;
    failure: boolean;
    order: "before" | "after";
  };

  const nextPaint = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));
  const independentCenter = (item: Zotero.Item) =>
    openFixtureCenter(item, (options) =>
      showCitationCenter({ ...options, newWindow: true }),
    );

  async function driveMarkRelease({ component, order, failure }: UiEffectCase) {
    const { f, runtime } = await readyFixture();
    const win = await openCenter(library.items[0]);
    const standby =
      component === "lifetime"
        ? await independentCenter(library.items[1])
        : undefined;
    const current = standby ?? win;
    await showAll(win);
    if (standby) await showAll(standby);
    await settled(win, "center-detail");
    if (standby) await settled(standby, "center-detail");
    const first = deferred();
    const second = deferred();
    const releaseFirst = deferred();
    const releaseSecond = deferred();
    const firstReturned = deferred();
    const write = runtime.mark.bind(runtime);
    let calls = 0;
    const mark: typeof write = async () => {
      if (++calls === 1) {
        first.resolve();
        await releaseFirst.promise;
        firstReturned.resolve();
        if (failure) throw new Error("obsolete Mark as Read rejected");
      } else {
        second.resolve();
        await releaseSecond.promise;
      }
      // The real command releases its button and rereads on a stale click.
      return false;
    };
    runtime.mark = mark;
    const publications: unknown[] = [];
    const unsubscribe = access.subscribeTrackerStore((paths) =>
      publications.push(paths),
    );
    const buttonState = (button: HTMLButtonElement) => ({
      busy: button.getAttribute("aria-busy"),
      disabled: button.disabled,
    });
    try {
      await until(
        () => Boolean(action(win, "read")),
        "the first mark control painted",
      );
      const oldButton = action(win, "read")!;
      oldButton.click();
      await waitForGate(
        first.promise,
        "the real Mark as Read action submitted",
      );
      assert.deepEqual(
        buttonState(oldButton),
        { busy: "true", disabled: true },
        "the old action is held",
      );

      if (standby) {
        win.close();
        await until(() => win.closed, "the originating detail closed");
      } else if (component === "selection") selectSidebarPaper(win, b.key);
      else if (component === "store") {
        // Give the same unread work new content so the keyed renderer can
        // paint a distinct control while the first command is still held.
        await runtime.recordCheck(
          check(f.files, PAPER_A, ["W1", { id: "W2", facts: PREPRINT }]),
        );
      } else if (component === "index")
        await access.rebuildTrackerLibraryIndex();
      else if (component === "opening") {
        await stopTrackerRuntime();
        const replacementRuntime = await running(f);
        replacementRuntime.mark = mark;
      } else {
        chooseFilter(win, "in-library");
        await until(
          () => !visible(win, oldButton),
          "the same-selection repaint removes the old action",
        );
        chooseFilter(win, "all");
      }

      const ready = () => {
        const button = action(current, "read");
        return Boolean(
          button &&
          button !== oldButton &&
          visible(current, button) &&
          !button.disabled,
        );
      };
      await until(
        ready,
        "the replacement detail paints a distinct actionable button",
      );
      const newButton = action(current, "read")!;
      newButton.click();
      await waitForGate(
        second.promise,
        "the replacement mark is held independently",
      );
      const markPublications = publications.length;
      const finishCurrent = async () => {
        releaseSecond.resolve();
        await until(
          () => publications.length > markPublications,
          "a current no-op mark requests its production reread",
        );
        await settled(current, "center-detail");
      };
      if (order === "after") await finishCurrent();
      const paint = () => ({
        events: [...publications],
        former: win.closed ? undefined : buttonState(oldButton),
        current:
          action(current, "read") && buttonState(action(current, "read")!),
        alerts: [
          ...current.document.querySelectorAll(".cc-pane-message[role=alert]"),
        ].map((alert) => alert.textContent),
      });
      const before = paint();
      releaseFirst.resolve();
      await firstReturned.promise;
      await nextPaint();
      assert.deepEqual(
        paint(),
        before,
        "obsolete mark settlement cannot release a button, report a current error, or reread",
      );
      if (order === "before") await finishCurrent();
      await until(
        ready,
        "the reminder and its action converge after the current reread",
      );
    } finally {
      releaseFirst.resolve();
      releaseSecond.resolve();
      await nextPaint();
      runtime.mark = write;
      unsubscribe();
    }
  }

  async function driveSidebarDeparture({ component, order }: UiEffectCase) {
    const { f, runtime } = await readyFixture();
    // Marking A's W2 also changes B. Give B and a spare selection different
    // unread works so navigation can still take place inside Unread.
    const batchReplacement =
      order === "before" &&
      (component === "request" ||
        component === "selection" ||
        component === "lifetime");
    const [third, ...otherPapers] = await addSidebarPapers(
      runtime,
      batchReplacement ? 105 : 1,
    );
    if (batchReplacement && component === "selection")
      await runtime.apply({
        papers: otherPapers,
        relationships: otherPapers.map(({ path }) => ({
          paper: path,
          work: "W5",
          firstSeen: day(3),
          alert: true,
        })),
      });
    const thirdKey = third.path.split("/").pop()!;
    await runtime.recordCheck(check(f.files, PAPER_B, ["W1", "W2", "W3"]));
    await runtime.recordCheck(
      check(f.files, third.path, ["W1"], { seed: "W20000", at: day(2) }),
    );
    await runtime.recordCheck(
      check(f.files, third.path, ["W1", "W4"], { seed: "W20000", at: day(3) }),
    );
    invalidateEffectiveMonitoringIndex();
    const win = await openCenter(library.items[0]);
    const standby =
      component === "lifetime"
        ? await independentCenter(library.items[1])
        : undefined;
    const current = standby ?? win;
    await settled(win, "center-sidebar");
    if (standby) {
      await settled(standby, "center-sidebar");
      sidebarFilter(standby, "unread");
      await settled(standby, "center-sidebar");
    }
    sidebarFilter(win, "unread");
    await settled(win, "center-sidebar");
    const list = (window: Window) =>
      window.document.getElementById("citation-center-paper-list")!;
    const timer = win.setTimeout;
    const clear = win.clearTimeout;
    const media = win.matchMedia;
    const scheduled = deferred();
    let obsolete: (() => void) | undefined;
    let departure: HTMLElement | null = null;
    const timers: number[] = [];
    win.matchMedia = ((query: string) =>
      query === "(prefers-reduced-motion: reduce)"
        ? { matches: false }
        : media.call(win, query)) as typeof media;
    win.setTimeout = ((...args: Parameters<typeof timer>) => {
      const [callback, delay] = args;
      if (delay !== 500 || typeof callback !== "function")
        return timer.apply(win, args);
      const id = timer.call(win, () => {}, 2147483647);
      timers.push(id);
      const wrapper = list(win).querySelector<HTMLElement>(
        ".cc-paper-departure",
      );
      if (wrapper) wrapper.style.transition = "none";
      if (!obsolete) {
        obsolete = () => callback();
        departure = wrapper;
        scheduled.resolve();
      }
      return id;
    }) as typeof timer;
    const finish = deferred();
    const replacementEntered = deferred();
    let change: Promise<unknown> | undefined;
    try {
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      await settled(win, "center-sidebar");
      assert.exists(
        list(win).querySelector(`[data-citation-center-paper-key$="${a.key}"]`),
        "Unread retains selected A after its mark",
      );
      selectSidebarPaper(win, b.key);
      await waitForGate(
        scheduled.promise,
        "the real departure armed its fallback timer",
      );
      assert.exists(
        departure,
        "the departing row is wrapped for its height transition",
      );
      const formerRow = (departure as HTMLElement | null)?.firstElementChild;
      assert.isTrue(
        formerRow?.hasAttribute("data-citation-center-leaving"),
        "A is in the departure animation",
      );

      if (batchReplacement)
        access.setUnreadPublicationBatchHook(async ({ view }) => {
          if (view !== "center-sidebar") return;
          replacementEntered.resolve();
          await finish.promise;
        });

      if (standby) {
        win.close();
        await until(() => win.closed, "the originating sidebar closed");
        sidebarFilter(standby, "monitored");
      } else if (component === "selection") {
        selectSidebarPaper(win, thirdKey);
      } else if (component === "store") {
        const submitted = deferred();
        f.files.onStep = async (step) => {
          if (step !== "before-commit") return;
          submitted.resolve();
          await finish.promise;
        };
        change = runtime.mark({ paper: PAPER_B, work: "W3", read: true });
        await waitForGate(
          submitted.promise,
          "a new store generation is submitted",
        );
      } else if (component === "opening") {
        await stopTrackerRuntime();
        if (order === "before")
          f.environment.onStoreOpened = (store) => {
            const summaries = store.summaries.bind(store);
            store.summaries = async () => {
              replacementEntered.resolve();
              await finish.promise;
              return summaries();
            };
          };
        change = running(f);
        if (order === "before")
          await waitForGate(
            replacementEntered.promise,
            "the replacement opening is reading its summaries",
          );
      } else sidebarFilter(win, "monitored");

      if (batchReplacement)
        await waitForGate(
          replacementEntered.promise,
          "the replacement sidebar batch is held",
        );

      const settleReplacement = async () => {
        finish.resolve();
        await change;
        await settled(current, "center-sidebar");
      };
      if (order === "after") await settleReplacement();
      const paint = () => ({
        rows: [
          ...list(current).querySelectorAll("[data-citation-center-paper-key]"),
        ].map((row) => [
          row.getAttribute("data-citation-center-paper-key"),
          row.getAttribute("data-citation-center-read-state"),
          row.getAttribute("aria-hidden"),
        ]),
        collapsing: list(current).getAttribute(
          "data-citation-center-collapsing",
        ),
        qualified: unreadQualification(current, list(current)),
        oldWrapper: win.closed
          ? undefined
          : formerRow?.parentElement?.className,
      });
      const before = paint();
      obsolete!();
      assert.deepEqual(
        paint(),
        before,
        "obsolete sidebar timeout cannot finish or clear a newer render",
      );
      if (!win.closed && departure) {
        const transition = win.document.createEvent("Event");
        transition.initEvent("transitionend", false, false);
        Object.defineProperty(transition, "propertyName", { value: "height" });
        (departure as HTMLElement).dispatchEvent(transition);
        assert.deepEqual(
          paint(),
          before,
          "obsolete height transition cannot change sidebar state",
        );
      }
      if (order === "before") await settleReplacement();
    } finally {
      finish.resolve();
      f.files.onStep = undefined;
      await Promise.allSettled([change]);
      access.setUnreadPublicationBatchHook(undefined);
      if (!win.closed) {
        for (const id of timers) clear.call(win, id);
        win.setTimeout = timer;
        win.matchMedia = media;
      }
    }
  }
  async function driveBatch(
    surface: "center-detail" | "center-sidebar",
    test: UiEffectCase,
  ) {
    const f = await fixture();
    const detail = surface === "center-detail";
    const holdStoreReload =
      !detail && test.component === "store" && test.order === "before";
    let sidebarStore: TrackerStore | undefined;
    if (holdStoreReload) {
      f.environment.onStoreOpened = (store) => {
        sidebarStore = store;
      };
    }
    const { runtime } = await (detail ? seedLongDetail(f) : readyFixture(f));
    let listedCount = 0;
    if (detail) {
      const cards = settledValue(await runtime.citations(PAPER_A));
      assert.isArray(cards, "batch discovery needs a successful citation read");
      listedCount = cards.filter(({ listed }) => listed).length;
    }
    const sidebarPapers = 210;
    if (!detail) {
      await addSidebarPapers(runtime, sidebarPapers);
      invalidateEffectiveMonitoringIndex();
    }
    const more = (win: Window) =>
      win.document.querySelector<HTMLButtonElement>(
        "#citation-paper-results-more",
      );
    const prepare = async (win: Window) => {
      await settled(win, surface);
      if (detail) {
        const pane = () =>
          win.document.getElementById("citation-center-paper-detail");
        const filter = () =>
          win.document.querySelector<XULMenuListElement>(
            "[data-center-filter]",
          );
        const isCurrent = () =>
          pane()?.getAttribute("data-unread-availability") === "current";
        // The initial citation read can settle before it installs the model.
        await until(isCurrent, "the selected detail installs its first model");
        await showAll(win);
        await settled(win, surface);
        await until(
          () =>
            isCurrent() &&
            filter()?.value === "all" &&
            visible(win, more(win)) &&
            visibleDetailRows(win).length === 50,
          "the old detail starts with the first All page and Load More",
        );
      } else {
        sidebarFilter(win, "unread");
        await settled(win, surface);
      }
    };
    const publishOld = (win: Window) => {
      if (detail) more(win)!.click();
      else sidebarFilter(win, "monitored");
    };
    const discovery = await openCenter(library.items[0]);
    const boundaries: number[] = [];
    try {
      await prepare(discovery);
      access.setUnreadPublicationBatchHook(async ({ view, remaining }) => {
        if (view === surface) boundaries.push(remaining);
      });
      publishOld(discovery);
      await settled(discovery, surface);
      if (detail)
        assert.lengthOf(
          visibleDetailRows(discovery),
          listedCount,
          "the measured Load More paint includes every listed card",
        );
      assert.isAbove(
        boundaries.length,
        1,
        "the old render has multiple production batches",
      );
    } finally {
      access.setUnreadPublicationBatchHook(undefined);
      disposeCitationCenter();
    }
    const problems: string[] = [];
    for (const [index, remaining] of boundaries.entries()) {
      const win = await openCenter(library.items[0]);
      try {
        await prepare(win);
        await checkBatch(win, index + 1, remaining);
      } catch (error) {
        problems.push("batch " + (index + 1) + ": " + String(error));
      } finally {
        disposeCitationCenter();
      }
    }
    assert.isEmpty(problems, problems.join("\n"));

    async function checkBatch(
      win: Window,
      at: number,
      expectedRemaining: number,
    ) {
      const runtime = access.requireTrackerRuntime();
      const { component, order, failure } = test;
      const standby =
        component === "lifetime"
          ? await independentCenter(library.items[0])
          : undefined;
      const current = standby ?? win;
      await settled(win, surface);
      if (standby) await prepare(standby);
      const oldEntered = deferred();
      const releaseOld = deferred();
      const oldReturned = deferred();
      const replacementEntered = deferred();
      const releaseReplacement = deferred();
      const replacementReturned = deferred();
      const changedWork =
        detail && component === "request"
          ? visibleDetailRows(win)
              .find((row) => reminderBadges(win, row).includes("unread"))
              ?.getAttribute("data-citation-result-entry-id")
              ?.split("/")
              .pop()
          : undefined;
      if (detail && component === "request")
        assert.exists(
          changedWork,
          "the initial page has a visible unread card to distinguish the replacement",
        );
      let replacing = false;
      let oldBatches = 0;
      let heldRemaining: number | undefined;
      let replacementBatchReached = false;
      let replacement: Promise<unknown> | undefined;
      const openedStore = f.environment.onStoreOpened;
      const restores: (() => void)[] = [];
      function holdSummaries(store: TrackerStore) {
        const summaries = store.summaries;
        store.summaries = async () => {
          replacementEntered.resolve();
          await releaseReplacement.promise;
          return summaries.call(store);
        };
        restores.push(() => {
          store.summaries = summaries;
        });
      }
      function observeCitations(source: typeof runtime) {
        const read = source.citations.bind(source);
        source.citations = async (path) => {
          replacementEntered.resolve();
          if (order === "before") await releaseReplacement.promise;
          const cards = await read(path);
          replacementReturned.resolve();
          return changedWork
            ? mapCitationValue(cards, (value) =>
                value.map((card) =>
                  card.work === changedWork ? { ...card, unread: false } : card,
                ),
              )
            : cards;
        };
        restores.push(() => {
          source.citations = read;
        });
      }
      const capture = () => {
        const host = current.document.getElementById(
          detail
            ? "citation-center-paper-detail"
            : "citation-center-paper-list",
        );
        const rows = detail
          ? visibleDetailRows(current)
          : [
              ...(host?.querySelectorAll("[data-citation-center-paper-key]") ??
                []),
            ];
        return {
          selected: current.document.documentElement?.getAttribute(
            "data-citation-selected-key",
          ),
          marker: Boolean(host && unreadQualification(current, host)),
          availability: host?.getAttribute("data-unread-availability"),
          filterDisabled: current.document.querySelector<HTMLButtonElement>(
            "#citation-center-filter-unread",
          )?.disabled,
          rows: rows.map((row) => ({
            id:
              row.getAttribute("data-citation-result-entry-id") ??
              row.getAttribute("data-citation-center-paper-key"),
            marks: detail
              ? reminderBadges(current, row)
              : row.getAttribute("data-citation-center-read-state"),
            action: detail && rowHasEnabledAction(current, row),
          })),
        };
      };
      try {
        access.setUnreadPublicationBatchHook(async ({ view, remaining }) => {
          if (view !== surface) return;
          if (!replacing && ++oldBatches === at) {
            heldRemaining = remaining;
            oldEntered.resolve();
            await releaseOld.promise;
            oldReturned.resolve();
            if (failure) throw new Error("obsolete publication batch rejected");
          } else if (replacing && !detail && !replacementBatchReached) {
            replacementBatchReached = true;
            if (holdStoreReload) return;
            replacementEntered.resolve();
            if (order === "before") await releaseReplacement.promise;
          }
        });
        publishOld(win);
        await waitForGate(
          oldEntered.promise,
          "production batch " + at + " is held",
        );
        assert.equal(
          heldRemaining,
          expectedRemaining,
          "the held batch is the measured yield",
        );
        if (detail) observeCitations(runtime);
        replacing = true;
        if (standby) {
          win.close();
          await until(() => win.closed, "the originating renderer closed");
          if (detail) selectSidebarPaper(current, b.key);
          else sidebarFilter(current, "monitored");
        } else if (component === "selection") selectSidebarPaper(win, b.key);
        else if (component === "index")
          await access.rebuildTrackerLibraryIndex();
        else if (component === "store") {
          if (holdStoreReload) {
            // Both notification paths can start a sidebar paint once the
            // summaries publish. Hold the reload before either can do so.
            assert.exists(sidebarStore, "the fixture opened the sidebar store");
            holdSummaries(sidebarStore!);
            replacement = runtime.write({});
          } else await runtime.write({});
        } else if (component === "opening") {
          await stopTrackerRuntime();
          if (!detail && order === "before") {
            // Reopening can start multiple sidebar paints. Hold their common
            // input before any of them can move the comparison snapshot.
            f.environment.onStoreOpened = (store) => {
              openedStore?.(store);
              holdSummaries(store);
            };
            replacement = running(f);
          } else {
            const replacementRuntime = await running(f);
            if (detail) {
              observeCitations(replacementRuntime);
              // A new selection also covers reads started during opening. A
              // click on the paper that is open selects nothing.
              selectSidebarPaper(current, b.key);
              selectSidebarPaper(current, a.key);
            }
          }
        } else if (detail) {
          notifyCitationUiChanged({ kind: "citation-results", targets: [a] });
        } else sidebarFilter(win, "monitored");
        void replacement?.catch(() => undefined);

        if (order === "before") {
          await waitForGate(
            replacementEntered.promise,
            holdStoreReload
              ? "the replacement reload reached its held summaries read"
              : "a distinct replacement render is still held",
          );
          if (holdStoreReload)
            await until(() => {
              const state = capture();
              return (
                (state.availability === "updating" ||
                  state.availability === "unavailable") &&
                state.filterDisabled === (state.availability === "unavailable")
              );
            }, "the sidebar reflects the store invalidation before the comparison");
        } else {
          // The idle observer includes the deliberately held obsolete render.
          // Wait on the current DOM instead, so this establishes reverse order.
          await waitForGate(
            detail ? replacementReturned.promise : replacementEntered.promise,
            "the replacement reached its own production read or batch",
          );
          await until(() => {
            const state = capture();
            return (
              !state.marker &&
              state.availability === "current" &&
              state.rows.length > 0 &&
              (!changedWork ||
                state.rows.some(
                  ({ id, marks }) =>
                    id?.endsWith("/" + changedWork) &&
                    marks?.includes("read") &&
                    !marks.includes("unread"),
                )) &&
              (detail
                ? state.rows.some(({ action }) => action)
                : state.rows.length === sidebarPapers + 2 &&
                  !state.filterDisabled)
            );
          }, "the replacement publishes its current rows and controls");
        }
        const before = capture();
        releaseOld.resolve();
        await oldReturned.promise;
        await nextPaint();
        if (order === "after") await settled(current, surface);
        assert.deepEqual(
          capture(),
          before,
          "obsolete batch cannot publish rows, qualification, or action state",
        );
        if (holdStoreReload)
          assert.isFalse(
            replacementBatchReached,
            "no replacement batch ran while the summaries were held",
          );
        releaseReplacement.resolve();
        await replacement;
        await settled(current, surface);
        if (detail && component === "opening" && order === "before") {
          // Sidebar selection tracks its citation read, but the subsequent
          // render also yields while building entries before it starts painting.
          await until(() => {
            const state = capture();
            return !state.marker && state.availability === "current";
          }, "the replacement finishes as current");
        }
        const done = capture();
        assert.isFalse(done.marker, "the replacement finishes as current");
        assert.isNotEmpty(
          done.rows,
          "the replacement publishes its paper or citation rows",
        );
        if (!detail && (component === "opening" || component === "store")) {
          if (component === "store") {
            assert.isTrue(
              replacementBatchReached,
              "the reloaded sidebar reaches a production batch",
            );
            assert.equal(
              done.availability,
              "current",
              "the reloaded sidebar finishes with current summaries",
            );
          }
          assert.lengthOf(
            done.rows,
            sidebarPapers + 2,
            "the replacement list is complete",
          );
          assert.isFalse(
            done.filterDisabled,
            "the replacement Unread filter is usable",
          );
        }
      } finally {
        releaseOld.resolve();
        releaseReplacement.resolve();
        await Promise.allSettled([replacement]);
        f.environment.onStoreOpened = openedStore;
        access.setUnreadPublicationBatchHook(undefined);
        for (const restore of restores.reverse()) restore();
        await settled(current, surface);
      }
    }
  }

  const drivers = {
    mapRetry: driveMapRetry,
    sidebarBatch: (test) => driveBatch("center-sidebar", test),
    detailBatch: (test) => driveBatch("center-detail", test),
    markRelease: driveMarkRelease,
    sidebarDeparture: driveSidebarDeparture,
  } satisfies PublicationDrivers<"ui">;
  for (const { title, run } of effectCases)
    it(title, function () {
      return run(drivers);
    });
});
