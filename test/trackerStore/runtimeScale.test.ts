import { assert } from "chai";
import { config } from "../../package.json";
import hooks, { startRuntime } from "../../src/hooks";
import { runAutomaticCitationCheck } from "../../src/modules/automaticCheck";
import { refreshCollectionTreeCitationBadges } from "../../src/modules/collectionTreeCitationBadges";
import { ZoteroOpenAlexCredentialStore } from "../../src/modules/openAlexCredentialStore";
import { showCitationCenter } from "../../src/modules/resultsDialog";
import type {
  RecordBatch,
  RecordPage,
  TrackerStore,
  WorkFacts,
} from "../../src/modules/trackerStore/contract";
import { importLegacyState } from "../../src/modules/trackerStore/legacyImport";
import {
  trackerRuntime,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import {
  rebuildTrackerLibraryIndex,
  setUnreadPublicationBatchHook,
  trackerLibraryIndex,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import { parseCitationStatusCell } from "../../src/modules/trackingColumn";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";
import {
  ACCOUNT,
  JOURNAL,
  LOW_WRITER,
  PREPRINT,
  iso,
  openStore,
} from "../trackerStoreFixtures";
import {
  citingWork,
  cleanupRuntime,
  emptyFixture,
  openCenter,
  running,
  settledValue,
} from "./fixtures";

// Enable only when this probe is the sole test in the disposable checkout.
const RUN_SCALE = false;
// Edit these three constants in the disposable copy.
const RELATIONSHIPS: number = 640_000; // 23_000 | 640_000 | 1_500_000
const GROUP = "views" as "views" | "move" | "sync";
const OUTPUT_FILE = PathUtils.join(
  PathUtils.profileDir,
  "tracker-runtime-scale.txt",
);

const PAPERS = 5000;
const ITEMS = 3000;
const LARGE = 4900;
const DUE_PAPERS = 20;
const TRIALS = 3;
const BATCH = 5000;
const MINUTE = 60_000;
const SEED = "W9001";
const LOCAL_MOVE_SOURCE = "users/local/SCALE234";

type Fixture = Awaited<ReturnType<typeof emptyFixture>>;
type Runtime = NonNullable<ReturnType<typeof trackerRuntime>>;
type Gap = { ms: number; phase: string; synchronous?: string };

const report = new Map<string, Gap[]>();
let active:
  | {
      phase: string;
      synchronous: { name: string; ms: number }[];
    }
  | undefined;

function phase(name: string) {
  if (active) active.phase = name;
}

function synchronous<T>(name: string, action: () => T): T {
  const start = performance.now();
  try {
    return action();
  } finally {
    active?.synchronous.push({ name, ms: performance.now() - start });
  }
}

async function line(value: string) {
  await IOUtils.writeUTF8(OUTPUT_FILE, value + "\n", { mode: "append" });
}

function residentPeak() {
  try {
    const memory = Cc["@mozilla.org/memory-reporter-manager;1"].getService(
      Ci.nsIMemoryReporterManager,
    );
    return (Number(memory.residentPeak) / (1024 * 1024)).toFixed(1) + " MiB";
  } catch {
    return "unavailable";
  }
}

async function measured<T>(
  name: string,
  trial: number,
  action: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  let last = start;
  const sample = {
    phase: name,
    synchronous: [] as { name: string; ms: number }[],
  };
  active = sample;
  let max: Gap = { ms: 0, phase: name };
  const long: Gap[] = [];
  const tick = () => {
    const now = performance.now();
    const ms = now - last;
    last = now;
    if (ms <= 50 && ms <= max.ms) {
      sample.synchronous.length = 0;
      return;
    }
    const longest = sample.synchronous.reduce<
      { name: string; ms: number } | undefined
    >((best, span) => (!best || span.ms > best.ms ? span : best), undefined);
    const gap = {
      ms,
      phase: sample.phase,
      synchronous:
        longest && longest.ms > 50
          ? longest.name + " (" + longest.ms.toFixed(1) + " ms)"
          : undefined,
    };
    sample.synchronous.length = 0;
    if (ms > max.ms) max = gap;
    if (ms > 50) long.push(gap);
  };
  const timer = setInterval(tick, 4);
  let outcome = "ok";
  try {
    return await action();
  } catch (error) {
    outcome = "failed " + String(error);
    throw error;
  } finally {
    const duration = performance.now() - start;
    tick();
    clearInterval(timer);
    active = undefined;
    const values = report.get(name) ?? [];
    values.push(max);
    report.set(name, values);
    await line(
      name +
        " #" +
        trial +
        " | duration " +
        duration.toFixed(1) +
        " ms | maximum timer interval " +
        max.ms.toFixed(1) +
        " ms | process RSS high-water " +
        residentPeak() +
        " | " +
        outcome,
    );
    for (const gap of long) {
      await line(
        "  " +
          gap.ms.toFixed(1) +
          " ms" +
          (gap.ms >= 100 ? " [>=100 ms]" : "") +
          (name === "library move" && gap.ms >= 1000 ? " [>=1 s]" : "") +
          " | phase " +
          gap.phase +
          " | " +
          (gap.synchronous ?? "synchronous cause not isolated"),
      );
    }
  }
}

const yieldMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function waitFor(test: () => boolean, description: string) {
  const end = performance.now() + 60_000;
  while (!test()) {
    assert.isBelow(performance.now(), end, description);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

function element<T extends Element>(doc: Document, selector: string): T {
  const match = doc.querySelector<T>(selector);
  assert.exists(match, selector);
  return match!;
}

function click(doc: Document, selector: string) {
  const button = element<HTMLButtonElement>(doc, selector);
  assert.isFalse(button.disabled, selector);
  synchronous(selector + " click handler", () => button.click());
}

function command(doc: Document, selector: string, value: string) {
  const control = element<XULMenuListElement>(doc, selector);
  assert.isFalse(control.disabled, selector);
  control.value = value;
  const event = doc.createEvent("Event");
  event.initEvent("command", true, true);
  synchronous(selector + " command handler", () =>
    control.dispatchEvent(event),
  );
}

function facts(index: number): WorkFacts {
  const paired = index % 10 === 1;
  const own = paired ? index - 1 : index;
  return {
    ...(paired ? JOURNAL : PREPRINT),
    // The newest works, which the map draws, hold unread ones: the alerts are
    // on every fifth work, never on a journal version.
    ...(index % 50 === 5 ? { publicationDate: "2024-03-01" } : {}),
    title: PREPRINT.title + " number " + own + " of a synthetic series",
    doi: paired ? "10.1000/scale-version-" + own : null,
  };
}

function workID(index: number) {
  return "W" + (1_000_000 + index);
}

const syntheticKey = (index: number) =>
  "ZZ" + index.toString(36).toUpperCase().padStart(6, "0");

async function createItems() {
  const libraryID = Zotero.Libraries.userLibraryID;
  const collection = new Zotero.Collection({
    libraryID,
    name: "Tracker runtime scale",
  });
  await collection.saveTx();
  const items: Zotero.Item[] = [];
  for (let from = 0; from < ITEMS; from += 100) {
    await Zotero.DB.executeTransaction(async () => {
      for (let n = from; n < Math.min(from + 100, ITEMS); n++) {
        const item = new Zotero.Item("journalArticle");
        item.libraryID = libraryID;
        item.setField("title", "Scale paper " + String(n).padStart(4, "0"));
        item.setField("DOI", "10.1000/scale-paper-" + n);
        item.addToCollection(collection.id);
        await item.save();
        items.push(item);
      }
    });
    await yieldMain();
  }
  return { items, collection };
}

async function seed(
  f: Fixture,
  prefix: string,
  items: Zotero.Item[],
  collection?: Zotero.Collection,
) {
  const imported = await importLegacyState(f.files, () =>
    f.environment.loadLegacyState(),
  );
  assert.equal(imported.kind, "imported", "empty synthetic import receipt");
  const store = await openStore(f.files, { expectExisting: true });
  const workCount = Math.round(RELATIONSHIPS * 0.74);
  const stamp = { sequence: 10, writer: LOW_WRITER };
  const at = iso(f.files.time - MINUTE);
  const startedAt = iso(f.files.time - 7 * 24 * 60 * MINUTE);
  const paths = Array.from(
    { length: PAPERS },
    (_, n) => prefix + "/items/" + (items[n]?.key ?? syntheticKey(n)),
  );
  assert.equal(new Set(paths).size, PAPERS, "distinct paper paths");
  const largeWorks: number[] = [];
  const dueWorks = Array.from({ length: DUE_PAPERS - 1 }, () => [] as number[]);
  let batch: Required<RecordBatch> = {
    collections: [],
    papers: [],
    works: [],
    relationships: [],
  };
  const flush = async () => {
    await store.apply(batch);
    batch = { collections: [], papers: [], works: [], relationships: [] };
  };
  try {
    if (!items.length) await store.setAccount(ACCOUNT);
    for (let w = 0; w < workCount; w++) {
      batch.works.push({
        id: workID(w),
        facts: { value: facts(w), stamp },
        ...(w % 10 === 0 ? { mark: { value: w % 20 === 0, stamp } } : {}),
      });
      if (batch.works.length === BATCH) await flush();
    }
    if (collection) {
      batch.collections.push({
        path: prefix + "/collections/" + collection.key,
        monitored: { value: true, stamp },
      });
    }
    let next = 0;
    const perPaper = Math.floor((RELATIONSHIPS - LARGE) / (PAPERS - 1));
    const extra = (RELATIONSHIPS - LARGE) % (PAPERS - 1);
    for (const [p, path] of paths.entries()) {
      const count = p === 0 ? LARGE : perPaper + Number(p <= extra);
      const seed = p === 0 ? SEED : "W" + (10_000 + p);
      batch.papers.push({
        path,
        monitored: { value: p < items.length, stamp },
        seed,
        startedAt,
        lastCheck: { value: { at, totalCount: count, missing: [] }, stamp },
        ...(items[p]
          ? {
              coverage: {
                value: {
                  source: "openalex",
                  status: "supported",
                  seedOpenAlexId: seed,
                  identifier: String(items[p].getField("DOI")),
                  assessedAt: at,
                },
                stamp,
              },
            }
          : {}),
      });
      const seen = new Set<number>();
      for (let i = 0; i < count; i++) {
        let w = (next++ * 7 + 13 * p) % workCount;
        while (seen.has(w)) w = (w + 1) % workCount;
        seen.add(w);
        if (p === 0) largeWorks.push(w);
        if (p > 0 && p < DUE_PAPERS) dueWorks[p - 1].push(w);
        batch.relationships.push({
          paper: path,
          work: workID(w),
          firstSeen: iso(Date.parse(startedAt) - LARGE + i),
          alert: i % 5 === 0,
        });
        if (batch.relationships.length === BATCH) await flush();
      }
    }
    await flush();
    assert.equal(next, RELATIONSHIPS, "seeded relationships");
    await store.renewCopy();
  } finally {
    await store.close();
  }
  return { paths, largeWorks, dueWorks };
}

function network(
  largeWorks: number[],
  items: Zotero.Item[],
  dueResponses: Map<string, ReturnType<typeof citingWork>[]>,
) {
  const responses = new Map(
    largeWorks.map((index) => [
      workID(index),
      { ...citingWork(workID(index), facts(index)), cited_by_count: 1 },
    ]),
  );
  const large = [...responses.values()].sort(
    (a, b) =>
      (b.publication_date ?? "").localeCompare(a.publication_date ?? "") ||
      a.id.localeCompare(b.id),
  );
  const seeds = new Map(
    items.map((item, i) => [
      String(item.getField("DOI")),
      i === 0 ? SEED : "W" + (10_000 + i),
    ]),
  );
  const root = (id: string, doi?: string) => ({
    ...citingWork(id),
    title: "Scale seed " + id,
    doi: doi ? "https://doi.org/" + doi : null,
    publication_date: "2018-01-01",
    cited_by_count: id === SEED ? LARGE : 0,
    referenced_works: [],
  });
  Zotero.HTTP.request = (async (_method, url) => {
    const parsed = new URL(url);
    assert.equal(
      parsed.hostname,
      "api.openalex.org",
      "only synthetic HTTP responses",
    );
    const filter = parsed.searchParams.get("filter");
    let response: unknown;
    if (parsed.pathname === "/rate-limit") {
      response = {
        rate_limit: { credits_limit: 100000, credits_remaining: 100000 },
      };
    } else if (filter?.startsWith("cites:")) {
      const all =
        filter === "cites:" + SEED
          ? large
          : (dueResponses.get(filter.slice("cites:".length)) ?? []);
      const cursor = parsed.searchParams.get("cursor");
      const offset = cursor === "*" ? 0 : Number(cursor);
      response = {
        meta: {
          count: all.length,
          next_cursor: offset + 100 < all.length ? String(offset + 100) : null,
        },
        results: all.slice(offset, offset + 100),
      };
    } else if (filter?.startsWith("openalex_id:")) {
      response = {
        results: filter
          .slice("openalex_id:".length)
          .split("|")
          .map((id) => responses.get(id) ?? root(id)),
      };
    } else {
      const target = decodeURIComponent(parsed.pathname.split("/").pop()!);
      const doi = decodeURIComponent(
        parsed.pathname.slice("/works/doi:".length),
      );
      if (parsed.pathname.startsWith("/works/doi:")) {
        const id = seeds.get(doi);
        assert.exists(id, "known synthetic DOI " + doi);
        response = root(id!, doi);
      } else {
        assert.match(target, /^W\d+$/, "known synthetic work request");
        response = responses.get(target) ?? root(target);
      }
    }
    return {
      response,
      getResponseHeader: () => null,
    } as unknown as XMLHttpRequest;
  }) as typeof Zotero.HTTP.request;
}

function observeStore(store: TrackerStore) {
  const reads = {
    summaries: 0,
    cards: 0,
    checks: 0,
    checkSize: 0,
    complete: false,
  };
  const summaries = store.summaries.bind(store);
  const citations = store.citations.bind(store);
  const recordCheck = store.recordCheck.bind(store);
  store.summaries = () => {
    reads.summaries++;
    phase("store summary reread followed by projection publication");
    return synchronous("store summaries invocation", summaries);
  };
  store.citations = (path) => {
    reads.cards++;
    phase("store card reread followed by view publication");
    return synchronous("store citations invocation", () => citations(path));
  };
  store.recordCheck = (check) => {
    reads.checks++;
    reads.checkSize = check.works.length;
    reads.complete = check.complete;
    phase(
      check.works.length === LARGE
        ? "largest recordCheck transaction and committed card read"
        : "recordCheck transaction and committed card read",
    );
    return synchronous("recordCheck invocation", () => recordCheck(check));
  };
  return reads;
}

const ROW = "[data-citation-result-entry-id]";
const PAPER_ROW = "[data-citation-center-paper-key]";
const DETAIL = "#citation-center-paper-detail";
const BADGE = "[data-citation-tracker-collection-badge]";

function cards(win: Window) {
  return [...win.document.querySelectorAll<HTMLElement>(DETAIL + " " + ROW)];
}

async function settle(win: Window) {
  await whenUnreadViewSettled(win, "center-detail");
  await whenUnreadViewSettled(win, "center-sidebar");
  await whenUnreadViewSettled(win, "map");
}

async function selectPaper(win: Window, item: Zotero.Item) {
  phase("sidebar selection and full detail preparation");
  click(
    win.document,
    PAPER_ROW + '[data-citation-center-paper-key$="' + item.key + '"]',
  );
  await waitFor(
    () =>
      Boolean(
        win.document.documentElement
          ?.getAttribute("data-citation-selected-key")
          ?.endsWith(item.key),
      ),
    "selected paper " + item.key,
  );
  await settle(win);
  assert.isNotEmpty(cards(win), "selected paper has citation cards");
}

function known(runtime: Runtime, path: string) {
  const summary = settledValue(runtime.projection.summary(path));
  assert.exists(summary, "known paper " + path);
  return summary!;
}

let sequence = Date.now() * 100;
const freshStamp = () => {
  // Leave room for the stamps issued by real commands between setup writes.
  sequence += 100;
  return { writer: LOW_WRITER, sequence };
};

async function measureViews(
  f: Fixture,
  prefix: string,
  setup: Awaited<ReturnType<typeof createItems>>,
) {
  const { items, collection } = setup;
  const { paths, largeWorks, dueWorks } = await seed(
    f,
    prefix,
    items,
    collection,
  );
  const largePath = paths[0];
  const dueResponses = new Map<string, ReturnType<typeof citingWork>[]>();
  network(largeWorks, items, dueResponses);
  const main = Zotero.getMainWindow();
  const mainDocument: Document = main.document;
  const pane = main.ZoteroPane;
  const tree = pane.collectionsView;
  const itemTree = pane.itemsView;
  assert.isOk(tree && itemTree, "native Zotero trees");
  if (!tree || !itemTree) throw new Error("Zotero trees are unavailable");
  await tree.waitForLoad();
  await tree.selectByID("C" + collection.id);
  await itemTree.waitForLoad();

  const mainBadge = (): Element | null | undefined =>
    [...mainDocument.querySelectorAll('[id^="collection-tree-row-"]')]
      .find(
        (row) =>
          tree.getRow(Number(row.id.split("-").at(-1)))?.id ===
          "C" + collection.id,
      )
      ?.querySelector(BADGE);
  const manager = Zotero.ItemTreeManager as typeof Zotero.ItemTreeManager & {
    getCustomColumns(): _ZoteroTypes.ItemTreeManager.ItemTreeCustomColumnOptions[];
  };
  const column = () =>
    manager
      .getCustomColumns()
      .find((entry) => entry.pluginID === config.addonID);
  const pref = (name: string, value: string | number) =>
    Zotero.Prefs.set(config.prefsPrefix + "." + name, value);
  pref("autoCheckIntervalHours", 48);
  pref("recentPapersLimit", 0);
  let reads!: ReturnType<typeof observeStore>;
  f.environment.onStoreOpened = (store) => {
    reads = observeStore(store);
  };
  setUnreadPublicationBatchHook(async ({ view, remaining }) => {
    phase(
      view + " batched rendering (" + remaining + " remaining at last yield)",
    );
  });
  const originalAlerts = new Set<string>();
  let confirmedAlerts = false;
  for (let trial = 1; trial <= TRIALS; trial++) {
    pref("checkMode", "manual");
    const runtime = await measured(
      "startup through existing store and available lists",
      trial,
      async () => {
        phase("existing import receipt, store gate and copy renewal");
        await startRuntime(f.environment);
        assert.isTrue(
          addon.data.initialized,
          "production plugin startup completed",
        );
        const runtime = trackerRuntime();
        assert.exists(runtime, "started store runtime");
        assert.lengthOf(settledValue(runtime!.projection.summaries()), PAPERS);
        phase("native tree and badge readiness");
        await waitFor(
          () =>
            Boolean(
              column() &&
              mainBadge()?.getAttribute("data-citation-tracker-state") ===
                "unread",
            ),
          "column and collection badge published",
        );
        await itemTree.waitForLoad();
        assert.lengthOf(
          itemTree.getSortedItems(),
          ITEMS,
          "native item list is populated",
        );
        phase("first Center list from the reopened store");
        const first = await openCenter(items[0], showCitationCenter);
        try {
          await settle(first);
          assert.isNotEmpty(cards(first), "large paper's first list is ready");
        } finally {
          first.close();
        }
        return runtime!;
      },
    );
    try {
      const before = known(runtime, largePath).unreadCount;
      assert.isAbove(before, 1, "large list starts with unread alerts");
      // Make precisely this paper due again. This setup write is outside the
      // sample, so the production pass can keep real clocks and due selection.
      const old = iso(Date.now() - 72 * 60 * MINUTE);
      await runtime.apply({
        papers: [
          {
            path: largePath,
            lastCheck: {
              value: { at: old, totalCount: LARGE, missing: [] },
              stamp: freshStamp(),
            },
          },
        ],
      });
      assert.equal(known(runtime, largePath).lastCheck?.at, old);
      const checks = reads.checks;
      const pass = await measured(
        "due automatic pass with largest recordCheck",
        trial,
        async () => {
          phase("due selection, cursor requests and response mapping");
          pref("checkMode", "automatic");
          try {
            return await runAutomaticCitationCheck();
          } finally {
            pref("checkMode", "manual");
          }
        },
      );
      assert.equal(pass?.checked, 1, "one paper due");
      assert.equal(pass?.failures, 0);
      assert.equal(reads.checks, checks + 1);
      assert.equal(reads.checkSize, LARGE);
      assert.isTrue(reads.complete);
      assert.equal(known(runtime, largePath).lastCheck?.totalCount, LARGE);
      assert.notEqual(known(runtime, largePath).lastCheck?.at, old);

      const due = paths.slice(0, DUE_PAPERS);
      const checksBeforeDuePass = reads.checks;
      await runtime.apply({
        papers: due.map((path) => ({
          path,
          lastCheck: {
            value: {
              at: old,
              totalCount: known(runtime, path).knownCount,
              missing: [],
            },
            stamp: freshStamp(),
          },
        })),
      });
      for (const [i, works] of dueWorks.entries()) {
        dueResponses.set(
          "W" + (10_001 + i),
          works.map((work) => citingWork(workID(work), facts(work))),
        );
      }
      try {
        const duePass = await measured(
          "due automatic pass with 20 papers",
          trial,
          async () => {
            phase("due selection, cursor requests and response mapping");
            pref("checkMode", "automatic");
            try {
              return await runAutomaticCitationCheck();
            } finally {
              pref("checkMode", "manual");
            }
          },
        );
        assert.equal(duePass?.checked, DUE_PAPERS);
        assert.equal(duePass?.failures, 0);
        assert.equal(reads.checks, checksBeforeDuePass + DUE_PAPERS);
        for (const path of due)
          assert.notEqual(known(runtime, path).lastCheck?.at, old);
      } finally {
        dueResponses.clear();
      }

      const win = await measured(
        "open Center on small paper",
        trial,
        async () => {
          phase("native chrome window and starting selection");
          const center = await openCenter(items[1], (options) =>
            showCitationCenter({ ...options, focusedItem: undefined }),
          );
          await settle(center);
          await selectPaper(center, items[1]);
          assert.isNotEmpty(cards(center), "the small paper produced cards");
          return center;
        },
      );
      const doc = win.document;
      try {
        const expected = settledValue(await runtime.citations(largePath))
          // The list opens on Unread while the paper has unread cards.
          .filter((card) => card.listed && card.unread)
          .sort(
            (a, b) =>
              (b.facts?.publicationDate ?? "").localeCompare(
                a.facts?.publicationDate ?? "",
              ) || a.work.localeCompare(b.work),
          );
        assert.isAbove(expected.length, 100);
        await measured(
          "show large paper with production date sort",
          trial,
          () => selectPaper(win, items[0]),
        );
        assert.isTrue(
          cards(win)[0].dataset.citationResultEntryId?.endsWith(
            expected[0].work,
          ),
          "Center orders by newest date and then work ID",
        );
        const firstPage = cards(win).length;
        await measured("Load More", trial, async () => {
          phase("next page render");
          click(doc, DETAIL + " .cc-load-more");
          await settle(win);
          assert.isAbove(cards(win).length, firstPage);
        });
        await measured("filter to unread", trial, async () => {
          phase("filter and list repaint");
          command(doc, "[data-center-filter]", "new");
          await settle(win);
          assert.isNotEmpty(cards(win));
          assert.isTrue(
            cards(win).every((row) =>
              Boolean(row.querySelector('[data-citation-read-action="read"]')),
            ),
            "every displayed card is unread",
          );
        });

        const candidates = settledValue(
          await runtime.citations(largePath),
        ).filter((card) => card.unread);
        if (!confirmedAlerts) {
          for (const { work } of candidates) originalAlerts.add(work);
          confirmedAlerts = true;
        }
        const marked = cards(win)[0].dataset.citationResultEntryId!;
        await measured("mark one through Center card", trial, async () => {
          phase("mark command and its settled UI");
          click(doc, DETAIL + ' [data-citation-read-action="read"]');
          await settle(win);
          assert.isBelow(known(runtime, largePath).unreadCount, before);
          assert.isFalse(
            cards(win).some(
              (card) =>
                card.dataset.citationResultEntryId === marked &&
                Boolean(
                  card.querySelector('[data-citation-read-action="read"]'),
                ),
            ),
          );
        });
        await measured("switch papers", trial, () =>
          selectPaper(win, items[1]),
        );
        await selectPaper(win, items[0]);
        command(doc, "[data-center-filter]", "all");
        await settle(win);

        await measured("open map on large paper", trial, async () => {
          phase("relationship fetch, graph construction and draw");
          command(doc, "[data-center-view]", "citations-map");
          await waitFor(
            () =>
              Boolean(doc.querySelector('[data-map-node="' + SEED + '"]')) &&
              doc.querySelectorAll("[data-map-node]").length > 1 &&
              Boolean(doc.querySelector(".map-unread[data-map-node]")),
            "large paper map drew the root, citing works and unread state",
          );
          await settle(win);
        });
        // Keep one Map and one Center list mounted for the write burst.
        const list = await measured(
          "open simultaneous Center list",
          trial,
          async () => {
            const opened = await openCenter(items[0], showCitationCenter);
            assert.notEqual(opened, win, "separate list window");
            await settle(opened);
            return opened;
          },
        );
        try {
          const burst = settledValue(await runtime.citations(largePath))
            .filter((card) => card.unread && card.versions.length === 0)
            .slice(0, 8);
          assert.lengthOf(burst, 8);
          const beforeReads = { ...reads };
          const beforeBurst = known(runtime, largePath).unreadCount;
          await measured(
            "queued writes and coalesced view rereads",
            trial,
            async () => {
              phase("eight queued gateway mark commands");
              const changed = await Promise.all(
                burst.map(({ work }) =>
                  runtime.mark({ paper: largePath, work, read: true }),
                ),
              );
              assert.isTrue(changed.every(Boolean));
              await Promise.all([settle(list), settle(win)]);
              assert.equal(
                known(runtime, largePath).unreadCount,
                beforeBurst - burst.length,
              );
            },
          );
          await line(
            "  summaries rereads " +
              (reads.summaries - beforeReads.summaries) +
              " | card rereads " +
              (reads.cards - beforeReads.cards),
          );
          assert.equal(
            reads.summaries - beforeReads.summaries,
            1,
            "one summary reread covers the queued writes",
          );
          assert.isAbove(
            reads.cards - beforeReads.cards,
            0,
            "open views reread the changed paper",
          );

          // The product has single-card marks only. Measure the real runtime's
          // bulk submission and repaint with the remaining unread works.
          const remaining = settledValue(
            await runtime.citations(largePath),
          ).filter((card) => card.unread);
          assert.isNotEmpty(remaining);
          await measured(
            "bulk mark all via runtime apply (no UI command)",
            trial,
            async () => {
              phase(
                "bulk mark submission and repaint of the open list and map",
              );
              const stamp = freshStamp();
              await runtime.apply({
                works: synchronous("build bulk mark input", () =>
                  remaining.map(({ work }) => ({
                    id: work,
                    mark: { value: true, stamp },
                  })),
                ),
              });
              await Promise.all([settle(list), settle(win)]);
              assert.equal(known(runtime, largePath).unreadCount, 0);
              assert.isNull(
                list.document.querySelector(
                  DETAIL + ' [data-citation-read-action="read"]',
                ),
              );
              assert.isNull(doc.querySelector(".map-unread[data-map-node]"));
            },
          );

          await measured("library index rebuild", trial, async () => {
            phase("enumerate Zotero items, collections and DOI batches");
            await rebuildTrackerLibraryIndex();
            const result = settledValue(trackerLibraryIndex());
            assert.equal(result.collections.get(collection.id)?.size, ITEMS);
            assert.isTrue(result.dois.has(String(items[0].getField("DOI"))));
            phase("views settle against replacement index");
            await Promise.all([settle(list), settle(win)]);
          });

          // Restore fixture alerts before measuring the non-zero badge and
          // sidebar. Shared marks can also change counts on other papers.
          await runtime.apply({
            works: [...originalAlerts].map((id) => ({
              id,
              mark: { value: false, stamp: freshStamp() },
            })),
          });
          await Promise.all([settle(list), settle(win)]);
          assert.isAbove(known(runtime, largePath).unreadCount, 1);
          const unread = paths
            .slice(0, ITEMS)
            .reduce((sum, path) => sum + known(runtime, path).unreadCount, 0);
          const aria = getString("collection-tree-monitored-unread", {
            args: { unread, papers: ITEMS },
          });
          await measured(
            "collection badges on thousands of papers",
            trial,
            async () => {
              phase("native collection tree aggregate and badge repaint");
              // Remove this display node to witness a fresh production repaint.
              mainBadge()?.remove();
              synchronous("collection badge refresh request", () =>
                refreshCollectionTreeCitationBadges(),
              );
              await whenUnreadViewSettled(main, "collection-badges");
              await waitFor(
                () => mainBadge()?.getAttribute("aria-label") === aria,
                "native badge repainted with full aggregate",
              );
            },
          );
          const { statusKey, columnIndex } = await measured(
            "native Citation Status column on thousands of papers",
            trial,
            async () => {
              phase("main items tree refresh and registered column data");
              const statusColumn = column();
              assert.exists(statusColumn);
              manager.refreshColumns();
              await itemTree.waitForLoad();
              const picker = mainDocument.createXULElement("menupopup");
              const menuItem = () =>
                [...picker.querySelectorAll("menuitem[colindex]")].find(
                  (item) => item.getAttribute("label") === statusColumn!.label,
                );
              await waitFor(() => {
                picker.replaceChildren();
                itemTree.buildColumnPickerMenu(picker);
                return Boolean(menuItem());
              }, "Citation Status appears in the native column picker");
              const toggle = menuItem()!;
              if (toggle.getAttribute("checked") !== "true") {
                const event = mainDocument.createEvent("Event");
                event.initEvent("command", true, true);
                synchronous("native column picker command", () =>
                  toggle.dispatchEvent(event),
                );
              }
              await waitFor(
                () =>
                  Boolean(
                    mainDocument.querySelector(
                      "[data-citation-tracker-column][data-citation-status]",
                    ),
                  ),
                "native Citation Status cells painted",
              );
              const rows = itemTree.getSortedItems() as Zotero.Item[];
              assert.lengthOf(rows, ITEMS);
              return {
                statusKey: statusColumn!.dataKey,
                columnIndex: Number(toggle.getAttribute("colindex")),
              };
            },
          );
          const largestCell = parseCitationStatusCell(
            manager.getCustomCellData(items[0], statusKey),
          );
          assert.equal(largestCell.kind, "unread");
          assert.equal(largestCell.label, "99+");
          const priorOrder = itemTree.getSortedItems(true) as number[];
          await measured("native Citation Status sort", trial, async () => {
            phase("native Citation Status sort of the actual item tree");
            // Zotero 10.0.11's header invokes this native column action.
            await synchronous("native column sort invocation", () =>
              itemTree.tree._columns.toggleSort(columnIndex),
            );
          });
          const sorted = itemTree.getSortedItems(true) as number[];
          assert.lengthOf(sorted, ITEMS);
          assert.isTrue(
            sorted.some((id, n) => id !== priorOrder[n]),
            "native sort reordered the rows",
          );
          const titleIndex = itemTree.tree._columns
            .getAsArray()
            .findIndex(
              (column: { dataKey: string }) => column.dataKey === "title",
            );
          assert.isAtLeast(titleIndex, 0, "native title sort column");
          await measured("native title sort", trial, async () => {
            phase("native title sort of the same item tree");
            await synchronous("native title sort invocation", () =>
              itemTree.tree._columns.toggleSort(titleIndex),
            );
          });
          assert.equal(pane.getSortField(), "title");
          assert.sameMembers(itemTree.getSortedItems(true) as number[], sorted);
          click(doc, "#citation-center-filter-unread");
          await settle(win);
          await measured("sidebar shows monitored papers", trial, async () => {
            phase("Center sidebar location lookup and batched DOM");
            click(doc, "#citation-center-filter-all");
            await settle(win);
            assert.lengthOf(doc.querySelectorAll(PAPER_ROW), ITEMS);
          });
        } finally {
          list.close();
        }
      } finally {
        win.close();
      }
    } finally {
      await hooks.onShutdown();
      // The probe repeats the plugin lifecycle in one Zotero test process.
      addon.data.alive = true;
      (Zotero as unknown as Record<string, unknown>)[config.addonInstance] =
        addon;
    }
  }
}

/** A running copy of the seeded store. Copying and opening it lie outside the
 * samples; the caller stops the runtime and removes the copy. */
async function runningCopy(f: Fixture) {
  const clone = await emptyFixture();
  clone.files.time = f.files.time;
  await IOUtils.copy(f.files.directory, clone.files.directory, {
    recursive: true,
  });
  // The seeding opens the store without the start gate that writes it.
  if (await IOUtils.exists(f.files.deviceMarker))
    await IOUtils.copy(f.files.deviceMarker, clone.files.deviceMarker);
  return { clone, runtime: await running(clone) };
}

async function measureMoves(f: Fixture) {
  const { paths } = await seed(f, LOCAL_MOVE_SOURCE, []);
  const destination = "users/234567";
  const moved = destination + paths[0].slice(LOCAL_MOVE_SOURCE.length);
  for (let trial = 1; trial <= TRIALS; trial++) {
    const { clone, runtime } = await runningCopy(f);
    clone.files.onStep = async (step) => {
      phase("store move: " + step);
    };
    try {
      assert.equal(known(runtime, paths[0]).knownCount, LARGE);
      await measured("library move", trial, async () => {
        phase("moveLibrary materialize rows, log and commit");
        await runtime.moveLibrary({ from: LOCAL_MOVE_SOURCE, to: destination });
      });
      const summaries = settledValue(runtime.projection.summaries());
      assert.lengthOf(summaries, PAPERS);
      assert.isTrue(
        summaries.every(({ path }) => path.startsWith(destination + "/items/")),
      );
      assert.equal(
        summaries.reduce((sum, paper) => sum + paper.knownCount, 0),
        RELATIONSHIPS,
      );
      assert.equal(known(runtime, moved).knownCount, LARGE);
      assert.lengthOf(settledValue(await runtime.citations(moved)), LARGE);
    } finally {
      await stopTrackerRuntime();
      await IOUtils.remove(clone.files.root, { recursive: true });
    }
  }
}

/** The whole state as the synchronization sends it: linking, every page, joining
 * again and the comparison. The seeding linked an account; linking another one
 * would also make a new copy, so it is left first. */
async function measureSync(f: Fixture) {
  await seed(f, "users/234567", []);
  for (let trial = 1; trial <= TRIALS; trial++) {
    const { clone, runtime } = await runningCopy(f);
    try {
      await runtime.setAccount(null);
      clone.files.onStep = async (step) => {
        phase("store: " + step);
      };
      await measured("linking a full store", trial, () =>
        runtime.setAccount(ACCOUNT),
      );
      const [whole, ...others] = await measured(
        "first outbox read",
        trial,
        () => runtime.outbox(BATCH),
      );
      assert.isTrue(whole.whole);
      assert.isEmpty(others);
      let relationships = 0;
      await measured("all pages of the whole state", trial, async () => {
        let after: string | null = null;
        do {
          const page: RecordPage = await runtime.page(after, BATCH);
          relationships += page.batch.relationships?.length ?? 0;
          after = page.next;
        } while (after !== null);
      });
      assert.equal(relationships, RELATIONSHIPS);
      const sums = await measured("summary of the store", trial, () =>
        runtime.summary(),
      );
      assert.equal(sums.relationships.rows, RELATIONSHIPS);
      await measured("acknowledging the whole state", trial, () =>
        runtime.acknowledge([whole.operationId], { from: "0", to: "1" }),
      );
      await measured("joining again", trial, () => runtime.rejoin());
    } finally {
      await stopTrackerRuntime();
      await IOUtils.remove(clone.files.root, { recursive: true });
    }
  }
}

const describeScale = RUN_SCALE ? describe : describe.skip;
describeScale("tracker store full runtime scale", function () {
  this.timeout(RELATIONSHIPS === 1_500_000 ? 30 * MINUTE : 14 * MINUTE);

  it("records native Zotero timing samples", async function () {
    const start = performance.now();
    report.clear();
    assert.include([23_000, 640_000, 1_500_000], RELATIONSHIPS);
    assert.include(["views", "move", "sync"], GROUP);
    const installed = pluginInstance();
    assert.isTrue(
      installed?.data.trackerStore,
      "run in the store-enabled Zotero test configuration",
    );
    const profile = Zotero.URI.getLibraryPath(Zotero.Libraries.userLibraryID);
    assert.isTrue(
      profile.startsWith("users/local/"),
      "use a disposable, signed-out Zotero profile",
    );
    assert.notEqual(profile, LOCAL_MOVE_SOURCE);
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = {
      addon: globals.addon,
      ztoolkit: globals.ztoolkit,
      rootURI: globals.rootURI,
      __env__: globals.__env__,
    };
    const installedSlot = Zotero as unknown as Record<string, unknown>;
    const request = Zotero.HTTP.request;
    const load = ZoteroOpenAlexCredentialStore.prototype.load;
    const safeToolkit = installed!.data.ztoolkit;
    await IOUtils.writeUTF8(
      OUTPUT_FILE,
      "Zotero " +
        Zotero.version +
        " | " +
        GROUP +
        " | relationships " +
        RELATIONSHIPS +
        " | papers " +
        PAPERS +
        " | real items " +
        (GROUP === "views" ? ITEMS : 0) +
        " | interval 4 ms | " +
        new Date().toISOString() +
        "\n",
    );
    let failure: unknown;
    try {
      Zotero.HTTP.request = (async () => {
        throw new Error(
          "Unexpected HTTP request before the scale transport was installed",
        );
      }) as typeof request;
      ZoteroOpenAlexCredentialStore.prototype.load = async () =>
        "scale-fixture-only";
      await installed!.hooks.onShutdown();
      globals.addon = installed;
      globals.ztoolkit = safeToolkit;
      globals.rootURI ??= "chrome://citationtracker/";
      globals.__env__ ??= "test";
      installed!.data.alive = true;
      installedSlot[config.addonInstance] = installed;
      for (const name of [
        "autoCheckRecoveryState",
        "centerRecentPapers",
        "centerView",
        "openAlexApiKey",
      ]) {
        Zotero.Prefs.clear(config.prefsPrefix + "." + name);
      }
      const f = await emptyFixture();
      f.files.time = Date.now();
      if (GROUP === "views") {
        const seededAt = performance.now();
        const setup = await createItems();
        await line(
          "created native Zotero items in " +
            (performance.now() - seededAt).toFixed(1) +
            " ms",
        );
        await measureViews(f, profile, setup);
      } else if (GROUP === "move") {
        await measureMoves(f);
      } else {
        await measureSync(f);
      }
    } catch (error) {
      failure = error;
      await line("FAILED | " + String(error));
      throw error;
    } finally {
      try {
        for (const [name, values] of report) {
          await line(
            name +
              " | maximum of " +
              values.length +
              " samples " +
              Math.max(...values.map(({ ms }) => ms)).toFixed(1) +
              " ms",
          );
        }
        await line(
          "elapsed " +
            (performance.now() - start).toFixed(1) +
            " ms before teardown",
        );
        if (!failure)
          assert.isTrue(
            [...report.values()].every((values) => values.length === TRIALS),
          );
      } finally {
        setUnreadPublicationBatchHook(undefined);
        try {
          await hooks.onShutdown();
          await cleanupRuntime();
        } finally {
          Zotero.HTTP.request = request;
          ZoteroOpenAlexCredentialStore.prototype.load = load;
          Object.assign(globals, previous);
          delete installedSlot[config.addonInstance];
        }
      }
    }
  });
});
