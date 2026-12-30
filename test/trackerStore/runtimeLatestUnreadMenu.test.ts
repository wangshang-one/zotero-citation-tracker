import { anotherWindow, tabsOf } from "../libraryTabs";
import { stateOf } from "../trackerStoreFixtures";
import { windowAddress } from "../../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../../package.json";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  rebuildUnreadCitationActionIndex,
  getPaperUnreadCitationAction,
} from "../../src/modules/citationUnreadActions";
import {
  disposeCitationNotifications,
  initializeCitationNotifications,
} from "../../src/modules/citationNotifications";
import { runAutomaticCitationCheck } from "../../src/modules/automaticCheck";
import { automaticCheckTargetId } from "../../src/modules/automaticCheckRecovery";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../../src/modules/openAlexCredentialStore";
import { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
import {
  rebuildTrackerLibraryIndex,
  trackerLibraryIndex,
  trackerProjectionAvailability,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import type {
  ObjectPath,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import { citationStateItemIdentity } from "../../src/modules/citationState";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";
import { check, JOURNAL, PAPER_A, PAPER_B } from "../trackerStoreFixtures";
import {
  a,
  b,
  citingWork,
  cleanupRuntime,
  deferred,
  fakeLibrary,
  fixture,
  openCenter,
  pause,
  running,
  settledValue,
  until,
} from "./fixtures";
import { registerFixtureItemMenu, whenLatestMenuSettled } from "./menuFixture";
import { day, supported } from "./records";

type Menu = Awaited<ReturnType<typeof registerFixtureItemMenu>>;
type Opening = ReturnType<Menu["open"]>;

const latestLabel = () => getString("menu-most-recent-unread-citation");
const alex = (work: string) => "https://openalex.org/" + work;

function assertQualified(
  entry: Opening["latest"],
  state: "updating" | "unavailable",
) {
  const mark = entry.element.matches("[data-unread-marker]")
    ? entry.element
    : entry.element.querySelector("[data-unread-marker]");
  const text = mark === entry.element ? entry.label : mark?.textContent;
  assert.isTrue(entry.visible, "the qualified latest-unread entry is visible");
  assert.isFalse(
    entry.enabled,
    "the qualified latest-unread entry is disabled",
  );
  assert.exists(mark, "the entry carries the existing unread marker");
  if (state === "updating") {
    assert.include(
      entry.label ?? "",
      latestLabel(),
      "the updating entry keeps its name",
    );
    assert.include(
      [
        getString("unread-state-updating"),
        getString("map-unread-pending", {
          args: { label: latestLabel() },
        }).trim(),
      ],
      text?.trim(),
      "the existing marker qualifies the entry as updating",
    );
  } else {
    assert.equal(
      text?.trim(),
      getString("map-unread-unavailable", {
        args: { label: latestLabel() },
      }).trim(),
      "the failed read shows the unavailable label",
    );
  }
}

function assertCurrent(opening: Opening) {
  assert.isTrue(opening.latest.visible);
  assert.isTrue(opening.latest.enabled, "the existing entry became enabled");
  assert.equal(opening.latest.label, latestLabel());
  assert.isNull(opening.latest.element.querySelector("[data-unread-marker]"));
  assert.isFalse(opening.latest.element.hasAttribute("data-unread-marker"));
}

function launchShown(opening: Opening) {
  for (const child of opening.children) {
    child.show();
    if (child.visible && child.enabled) child.command();
  }
}

describe("S-9 latest-unread item menu reads on demand", function () {
  this.timeout(30000);
  let library: ReturnType<typeof fakeLibrary>;
  let menu: Menu | undefined;
  let reads: ObjectPath[];
  let publishedReads: ObjectPath[];
  let holds: Map<
    ObjectPath,
    {
      entered: ReturnType<typeof deferred>;
      release: ReturnType<typeof deferred>;
      error?: Error;
    }
  >;
  const globals = globalThis as unknown as Record<string, unknown>;
  let previousAddon: unknown;
  let previousToolkit: unknown;

  beforeEach(function () {
    library = fakeLibrary();
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    globals.addon = instance;
    globals.ztoolkit = instance.data.ztoolkit;
    reads = [];
    publishedReads = [];
    holds = new Map();
  });

  afterEach(async function () {
    try {
      for (const hold of holds.values()) hold.release.resolve();
      disposeCitationCenter();
      disposeCitationNotifications();
      menu?.dispose();
      menu = undefined;
      await cleanupRuntime();
    } finally {
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
      library.restore();
    }
  });

  async function start(observeStore?: (store: TrackerStore) => void) {
    const f = await fixture();
    f.environment.onStoreOpened = (store) => {
      const citations = store.citations.bind(store);
      store.citations = async (path) => {
        reads.push(path);
        if (trackerProjectionAvailability() === "current")
          publishedReads.push(path);
        const cards = await citations(path);
        const hold = holds.get(path);
        if (hold) {
          hold.entered.resolve();
          await hold.release.promise;
          if (hold.error) throw hold.error;
        }
        return cards;
      };
      observeStore?.(store);
    };
    const runtime = await running(f);
    return { f, runtime };
  }

  function hold(path: ObjectPath, error?: Error) {
    const entered = deferred();
    const release = deferred();
    holds.set(path, { entered, release, error });
    return {
      entered: entered.promise,
      release() {
        holds.delete(path);
        release.resolve();
      },
    };
  }

  async function startDistinctPapers(
    observeStore?: (store: TrackerStore) => void,
  ) {
    const { f, runtime } = await start(observeStore);
    await runtime.write({
      papers: [
        { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
        { path: PAPER_B, coverage: supported(b.doi, "W9002", day(2)) },
      ],
    });
    const citation = (id: string, publicationDate: string) => ({
      id,
      facts: {
        ...JOURNAL,
        doi: "10.1000/" + id.toLowerCase(),
        title: "Citation " + id,
        publicationDate,
      },
    });
    await runtime.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        "W2",
        citation("W41", "2096-01-01"),
        citation("W42", "2095-01-01"),
      ]),
    );
    await runtime.recordCheck(
      check(f.files, PAPER_B, ["W1", "W2", citation("W43", "2096-01-01")]),
    );
    await until(
      () =>
        [PAPER_A, PAPER_B].every(
          (path) => runtime.projection.summary(path).kind === "value",
        ),
      "both counts settled",
    );
    const itemMenu = await registerFixtureItemMenu();
    menu = itemMenu;
    itemMenu.select(library.items[0]);
    return { f, runtime, itemMenu };
  }

  for (const staleFirst of [true, false])
    it(
      "reused unread menu delivers B once with " +
        (staleFirst ? "stale A first" : "valid B first"),
      async function () {
        let store!: TrackerStore;
        const { itemMenu } = await startDistinctPapers((opened) => {
          store = opened;
        });
        const before = await stateOf(store);
        const popup = itemMenu.livePopup(true);
        try {
          popup.open();
          await whenLatestMenuSettled();
          popup.openSubmenu();
          await whenLatestMenuSettled();
          popup.close();
          itemMenu.select(library.items[1]);
          const current = popup.open();
          await whenLatestMenuSettled();
          popup.openSubmenu();
          await whenLatestMenuSettled();
          assertMenuEntries(current, "reopened for B", {
            count: (await store.paper(PAPER_B))!.unreadCount,
            latest: true,
          });
          for (const child of current.children)
            child.deliverBoth(library.items[0], staleFirst);
          assert.deepEqual(itemMenu.launched, [
            "https://doi.org/10.1000/w43",
            alex("W43"),
          ]);
          const win = await openCenter(library.items[1], async () =>
            current.count.deliverBoth(library.items[0], staleFirst),
          );
          await whenUnreadViewSettled(win, "center-sidebar");
          assert.equal(
            win.document.documentElement?.getAttribute(
              "data-citation-selected-key",
            ),
            citationStateItemIdentity(
              library.items[1].libraryID,
              library.items[1].key,
            ),
          );
          assert.deepEqual(await stateOf(store), before);
        } finally {
          popup.close();
        }
      },
    );

  it("the count opens unread papers without acknowledging them", async function () {
    const { itemMenu, runtime } = await startDistinctPapers();
    const before = settledValue(
      runtime.projection.summary(PAPER_A),
    )!.unreadCount;
    const beforeB = settledValue(
      runtime.projection.summary(PAPER_B),
    )!.unreadCount;
    assert.isAtLeast(before, 2);
    assert.isAtLeast(beforeB, 1);
    const popup = itemMenu.livePopup(true);
    try {
      const opening = popup.open();
      await whenLatestMenuSettled();
      popup.openSubmenu();
      const win = await openCenter(library.items[0], async () =>
        opening.count.command(),
      );
      await whenUnreadViewSettled(win, "center-sidebar");
      assert.equal(
        win.document
          .querySelector('[data-citation-center-selected="true"]')
          ?.getAttribute("data-citation-center-paper-key"),
        citationStateItemIdentity(
          library.items[0].libraryID,
          library.items[0].key,
        ),
      );
      disposeCitationCenter();
      await whenUnreadViewSettled(undefined, "column");
      assert.equal(
        settledValue(runtime.projection.summary(PAPER_A))!.unreadCount,
        before,
      );
      assert.equal(
        settledValue(runtime.projection.summary(PAPER_B))!.unreadCount,
        beforeB,
      );
    } finally {
      popup.close();
    }
  });

  it("two open menus keep their own papers when A finishes after B", async function () {
    let raw!: TrackerStore;
    const { itemMenu, runtime } = await startDistinctPapers((store) => {
      raw = store;
    });
    const before = await stateOf(raw);
    // Window initialization must see the host's full Library objects.
    library.restore();
    const other = await anotherWindow().finally(() => {
      library = fakeLibrary();
    });
    const bMenu = await registerFixtureItemMenu(
      other as _ZoteroTypes.MainWindow,
      itemMenu.registration,
    );
    assert.strictEqual(bMenu.launched, itemMenu.launched);
    bMenu.select(library.items[1]);
    const main = itemMenu.window;
    assert.notStrictEqual(main.document, other.document);
    assert.isNotEmpty(tabsOf(other).selectedID);
    const aCount = settledValue(
      runtime.projection.summary(PAPER_A),
    )!.unreadCount;
    const bCount = settledValue(
      runtime.projection.summary(PAPER_B),
    )!.unreadCount;
    assert.equal(aCount, bCount + 1);
    const first = itemMenu.livePopup(true);
    const second = bMenu.livePopup(true);
    // The store serializes reads. Hold A's reply after it leaves the queue
    // so B can finish on the real store while A still cannot paint.
    const releaseA = deferred();
    const enteredA = deferred();
    const read = runtime.citations.bind(runtime);
    runtime.citations = async (path) => {
      const result = await read(path);
      if (path === PAPER_A) {
        enteredA.resolve();
        await releaseA.promise;
      }
      return result;
    };
    try {
      main.focus();
      await until(() => Zotero.getMainWindow() === main, "A has native focus");
      const one = first.open();
      assert.strictEqual(one.count.element.ownerDocument, main.document);
      first.openSubmenu();
      await waitForMenuRead(enteredA.promise);
      other.focus();
      await until(() => Zotero.getMainWindow() === other, "B has native focus");
      const two = second.open();
      assert.strictEqual(two.count.element.ownerDocument, other.document);
      second.openSubmenu();
      await until(
        () =>
          two.latest.enabled &&
          two.latest.visible &&
          two.latest.label === latestLabel() &&
          two.children[1].enabled &&
          two.children[1].visible,
        "B paints independently",
      );
      assertMenuEntries(two, "B", { count: bCount, latest: true });
      releaseA.resolve();
      await whenLatestMenuSettled();
      assertMenuEntries(one, "A", { count: aCount, latest: true });
      assertMenuEntries(two, "still B", { count: bCount, latest: true });
      assert.strictEqual<unknown>(Zotero.getMainWindow(), other);
      one.children[1].command();
      assert.deepEqual(
        itemMenu.launched,
        [alex("W41")],
        "A opens its own work even with B active",
      );
      two.children[1].command();

      assert.deepEqual(itemMenu.launched, [alex("W41"), alex("W43")]);
      first.close();
      itemMenu.select(library.items[0]);
      const reopened = first.open();
      first.openSubmenu();
      await whenLatestMenuSettled();
      assertMenuEntries(reopened, "after reopening", {
        count: aCount,
        latest: true,
      });
      assertMenuEntries(two, "B survives another opening of A", {
        count: bCount,
        latest: true,
      });

      await whenUnreadViewSettled(undefined, "column");
      assert.deepEqual(await stateOf(raw), before);
      for (const path of [PAPER_A, PAPER_B])
        assert.equal(
          settledValue(runtime.projection.summary(path))!.unreadCount,
          path === PAPER_A ? aCount : bCount,
        );
    } finally {
      releaseA.resolve();
      runtime.citations = read;
      first.close();
      second.close();
      bMenu.dispose();
      other.close();
    }
  });
  function waitForMenuRead(entered: Promise<void>) {
    return Promise.race([
      entered,
      whenLatestMenuSettled().then(() => {
        throw new Error("The menu settled without reading the selected paper");
      }),
    ]);
  }

  it("W-10 keeps the once-visible latest entry disabled when the cards name nothing", async function () {
    const { runtime } = await start((store) => {
      const read = store.citations.bind(store);
      store.citations = async (path) => {
        const cards = await read(path);
        return path === PAPER_A ? cards.filter((card) => !card.unread) : cards;
      };
    });
    await runtime.write({
      papers: [{ path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) }],
    });
    assert.equal(
      settledValue(runtime.projection.summary(PAPER_A))?.unreadCount,
      1,
    );
    menu = await registerFixtureItemMenu();
    menu.select(library.items[0]);
    const popup = menu.livePopup();
    const cards = hold(PAPER_A);
    try {
      const opening = popup.open();
      await waitForMenuRead(cards.entered);
      assertQualified(opening.latest, "updating");
      cards.release();
      await whenLatestMenuSettled();
      const onceShown = {
        visible: opening.latest.visible,
        enabled: opening.latest.enabled,
      };
      popup.close();
      const fresh = popup.open();
      await whenLatestMenuSettled();
      assert.isFalse(
        fresh.latest.visible,
        "guard: a fresh entry with a known empty answer may stay hidden",
      );
      assert.deepEqual(onceShown, { visible: true, enabled: false });
    } finally {
      cards.release();
      popup.close();
    }
  });

  it("reads no cards at startup, after a write or check, or on an index rebuild", async function () {
    const { f, runtime } = await start();
    const itemMenu = await registerFixtureItemMenu();
    menu = itemMenu;
    itemMenu.select(library.items[0]);
    initializeCitationNotifications();
    const takeReads = async () => {
      await whenLatestMenuSettled();
      return reads.splice(0);
    };
    const startup = await takeReads();
    assert.isTrue(
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
    );
    const write = await takeReads();
    await runtime.recordCheck(check(f.files, PAPER_B, ["W1", "W2", "W43"]));
    const checkRead = await takeReads();
    const before = trackerLibraryIndex();
    await rebuildTrackerLibraryIndex();
    assert.notStrictEqual(
      trackerLibraryIndex(),
      before,
      "a new library index was published",
    );
    assert.equal(trackerLibraryIndex().kind, "value");
    const index = await takeReads();
    await rebuildUnreadCitationActionIndex();
    const explicitRebuild = await takeReads();
    assert.deepEqual(
      { startup, write, check: checkRead, index, explicitRebuild },
      {
        startup: [],
        write: [],
        check: [],
        index: [],
        explicitRebuild: [],
      },
    );
  });

  async function automaticMenuResponse(
    f: Awaited<ReturnType<typeof fixture>>,
    includeOlderCards = false,
  ) {
    const request = Zotero.HTTP.request;
    const join = PathUtils.join;
    await initializeOpenAlexCredential(
      {
        load: async () => "synthetic-menu-test",
        save: async () => undefined,
        remove: async () => undefined,
      },
      "",
    );
    clearOpenAlexRequestAdmission();
    PathUtils.join = ((...parts: string[]) =>
      parts.at(-1) === "openalex-results-v1"
        ? join(f.files.root, "display-cache")
        : join(...parts)) as typeof join;
    library.prefs.set(config.prefsPrefix + ".checkMode", "manual");
    Zotero.HTTP.request = (async (_method, url) => {
      assert.include(decodeURIComponent(url), "filter=cites:W9001");
      return {
        response: {
          meta: { count: includeOlderCards ? 5 : 3, next_cursor: null },
          results: [
            citingWork("W1"),
            citingWork("W2"),
            ...(includeOlderCards
              ? [
                  citingWork("W41", {
                    ...JOURNAL,
                    doi: "10.1000/w41",
                    title: "Citation W41",
                    publicationDate: "2096-01-01",
                  }),
                  citingWork("W42", {
                    ...JOURNAL,
                    doi: "10.1000/w42",
                    title: "Citation W42",
                    publicationDate: "2095-01-01",
                  }),
                ]
              : []),
            citingWork("W44", {
              ...JOURNAL,
              title: "A new citation in the open menu",
              doi: "10.1000/w44",
              publicationDate: "2097-01-01",
            }),
          ],
        },
      } as XMLHttpRequest;
    }) as typeof request;
    return () => {
      Zotero.HTTP.request = request;
      PathUtils.join = join;
      clearOpenAlexCredentialCache();
      clearOpenAlexRequestAdmission();
    };
  }

  const checkSelectedPaper = () =>
    runAutomaticCitationCheck(true, [
      automaticCheckTargetId(a.libraryID, a.key),
    ]);

  function assertMenuEntries(
    opening: Opening,
    stage: string,
    expected:
      | { count: number; latest: boolean }
      | "qualified"
      | "cards-unavailable"
      | "cards-loading",
    publishedCount = 0,
    cardsPreviouslyShown = true,
  ) {
    const countLabel = (count: number) =>
      getString("menu-view-new-citations", { args: { count } });
    const entries = [opening.count, opening.latest, ...opening.children];
    for (const [index, entry] of entries.entries()) {
      // This opening can still omit a card action it has never displayed.
      if (
        (expected === "cards-loading" || !cardsPreviouslyShown) &&
        index > 0 &&
        !entry.visible
      )
        continue;
      const marker = entry.element.hasAttribute("data-unread-marker")
        ? entry.element
        : entry.element.querySelector(":scope > [data-unread-marker]");
      const label = entry.label ?? "";
      const qualified =
        expected === "qualified" ||
        ((expected === "cards-unavailable" || expected === "cards-loading") &&
          index > 0) ||
        (typeof expected === "object" &&
          !expected.latest &&
          index > 0 &&
          marker);
      if (qualified) {
        assert.isTrue(
          entry.visible,
          stage + ": entry " + index + " keeps its place",
        );
        assert.isFalse(
          entry.enabled,
          stage + ": entry " + index + " is disabled",
        );
        assert.exists(marker, stage + ": entry " + index + " is marked");
        for (
          let node: Element | null = marker;
          node;
          node = node.parentElement
        ) {
          const style =
            node.ownerDocument!.defaultView!.getComputedStyle(node)!;
          assert.notEqual(
            style.display,
            "none",
            stage + ": no hidden ancestor",
          );
          assert.equal(style.visibility, "visible", stage + ": visible marker");
          assert.notEqual(
            style.opacity,
            "0",
            stage + ": nontransparent marker",
          );
        }
        assert.isAbove(
          marker!.getClientRects().length,
          0,
          stage + ": marker takes up space",
        );
        const markText = (
          marker === entry.element ? label : marker?.textContent
        )?.trim();
        assert.isNotEmpty(markText ?? "", stage + ": marker has text");
        if (marker === entry.element)
          assert.notInclude(
            [
              latestLabel(),
              countLabel(0),
              countLabel(1),
              countLabel(2),
              getString("action-official-page"),
              getString("menu-open-in-openalex"),
            ],
            markText,
            stage + ": the ordinary label alone does not qualify an entry",
          );
        continue;
      }
      const truth =
        typeof expected === "string"
          ? { count: publishedCount, latest: false }
          : expected;
      assert.isTrue(
        entry.visible,
        stage + ": entry " + index + " keeps its place",
      );
      assert.isNull(marker, stage + ": entry " + index + " is current");
      assert.equal(entry.enabled, index === 0 ? truth.count > 0 : truth.latest);
      if (index === 0) assert.equal(label, countLabel(truth.count));
      if (truth.latest && index > 0)
        assert.equal(
          label,
          [
            latestLabel(),
            getString("action-official-page"),
            getString("menu-open-in-openalex"),
          ][index - 1],
        );
    }
  }

  const deliverMenuNotice = () =>
    new Promise<void>((done) => Services.tm.dispatchToMainThread(done));

  for (const count of [0, 2]) {
    it(`F2 keeps every entry of one open menu truthful from an earlier ${count === 0 ? "zero" : "count"}`, async function () {
      const entered = deferred();
      const release = deferred();
      let holdSummaries = false;
      let store!: TrackerStore;
      const { f, runtime, itemMenu } = await startDistinctPapers((one) => {
        store = one;
        const summaries = one.summaries.bind(one);
        one.summaries = async () => {
          const value = await summaries();
          if (holdSummaries) {
            holdSummaries = false;
            entered.resolve();
            await release.promise;
          }
          return value;
        };
      });
      const popup = itemMenu.livePopup(true);
      const restoreResponse = await automaticMenuResponse(f, true);
      let commit: ReturnType<typeof pause> | undefined;
      let pass: ReturnType<typeof checkSelectedPaper> | undefined;
      const aPath = PAPER_A;
      try {
        for (const work of count ? ["W2"] : ["W2", "W41", "W42"])
          await runtime.mark({ paper: aPath, work, read: true });
        assert.equal((await store.paper(aPath))?.unreadCount, count);
        const opening = popup.open();
        await whenLatestMenuSettled();
        if (count) {
          popup.openSubmenu();
          assertMenuEntries(opening, "earlier published count", {
            count,
            latest: true,
          });
        } else {
          assert.isFalse(
            opening.latest.visible && opening.latest.enabled,
            "zero has no available latest citation",
          );
          if (opening.count.visible) {
            assert.equal(
              opening.count.label,
              getString("menu-view-new-citations", { args: { count: 0 } }),
            );
            assert.isFalse(opening.count.enabled);
          }
        }
        const failedStages: string[] = [];
        const verifyHeld = (stage: string) => {
          try {
            const children = popup.submenuOpened ? opening.children : [];
            assertMenuEntries(
              { ...opening, children },
              stage,
              "qualified",
              0,
              count > 0,
            );
            children.forEach((child) => child.command());
            assert.isEmpty(itemMenu.launched, stage);
          } catch (error) {
            failedStages.push(stage + ": " + String(error));
          }
        };

        const cardReadsAtSubmission = reads.length;
        holdSummaries = true;
        commit = pause(f, "before-commit");
        pass = checkSelectedPaper();
        void pass.catch(() => undefined);
        await Promise.race([
          commit.entered,
          pass.then(() => assert.fail("the check skipped its commit gate")),
        ]);
        await deliverMenuNotice();
        verifyHeld("submitted");
        if (reads.length !== cardReadsAtSubmission)
          failedStages.push(
            "submission requested cards before the summary publication",
          );

        commit.release();
        await Promise.race([
          entered.promise,
          pass.then(() => assert.fail("the check skipped its summary reread")),
        ]);
        assert.equal((await store.paper(aPath))?.unreadCount, count + 1);
        verifyHeld("committed, summaries held");

        release.resolve();
        assert.equal((await pass)?.newCitations, 1);
        await whenLatestMenuSettled();
        assert.isEmpty(failedStages, failedStages.join("\n"));
        if (!count) popup.openSubmenu();
        assertMenuEntries(opening, "publication on the same opening", {
          count: count + 1,
          latest: true,
        });
        opening.children.forEach((child) => child.command());
        assert.deepEqual(itemMenu.launched, [
          "https://doi.org/10.1000/w44",
          alex("W44"),
        ]);
        itemMenu.launched.length = 0;

        opening.children.forEach((child) => child.command());
        assert.isEmpty(itemMenu.launched, "each URL command was consumed");

        popup.close();
        const fresh = popup.open();
        await whenLatestMenuSettled();
        popup.openSubmenu();
        assertMenuEntries(fresh, "fresh opening for A", {
          count: count + 1,
          latest: true,
        });
        itemMenu.select(library.items[1]);
        fresh.children.forEach((child) =>
          child.command(undefined, [library.items[1]]),
        );
        assert.isEmpty(
          itemMenu.launched,
          "a command supplied with a different context is stale",
        );
        fresh.children.forEach((child) => child.command());
        assert.deepEqual(
          itemMenu.launched,
          ["https://doi.org/10.1000/w44", alex("W44")],
          "the captured menu is still actionable",
        );
        itemMenu.launched.length = 0;
        itemMenu.select(library.items[0]);

        const beforeFailure = publishedReads.length;
        const failedCard = hold(aPath, new Error("menu card read failed"));
        try {
          assert.isTrue(
            await runtime.mark({ paper: aPath, work: "W2", read: false }),
          );
          await waitForMenuRead(failedCard.entered);
          failedCard.release();
          await whenLatestMenuSettled();
          assertMenuEntries(
            fresh,
            "published with failed cards",
            "cards-unavailable",
            count + 2,
          );
          fresh.children.forEach((child) => child.command());
          assert.isEmpty(itemMenu.launched);
          await rebuildTrackerLibraryIndex();
          await whenLatestMenuSettled();
          assert.deepEqual(
            publishedReads.slice(beforeFailure),
            [aPath],
            "one failed menu read in this generation",
          );
        } finally {
          failedCard.release();
        }

        const late = hold(aPath);
        const nextCard = hold(PAPER_B);
        try {
          assert.isTrue(
            await runtime.mark({ paper: aPath, work: "W44", read: true }),
          );
          await waitForMenuRead(late.entered);
          popup.close();
          itemMenu.select(library.items[1]);
          const next = popup.open();
          popup.openSubmenu();
          const nextCount = (await store.paper(PAPER_B))!.unreadCount;
          // The new read can be queued behind the old one, even after close.
          late.release();
          await waitForMenuRead(nextCard.entered);
          await deliverMenuNotice();
          assertMenuEntries(
            next,
            "old answer arrives while the next paper is held",
            "cards-loading",
            nextCount,
          );
          next.children.forEach((child) => child.command());
          assert.isEmpty(itemMenu.launched);

          nextCard.release();
          await whenLatestMenuSettled();
          assertMenuEntries(next, "next paper's own publication", {
            count: nextCount,
            latest: true,
          });
          next.children.forEach((child) => child.command());
          assert.deepEqual(itemMenu.launched, [
            "https://doi.org/10.1000/w43",
            alex("W43"),
          ]);
        } finally {
          late.release();
          nextCard.release();
        }
      } finally {
        commit?.release();
        release.resolve();
        await pass?.catch(() => undefined);
        popup.close();
        restoreResponse();
      }
    });
  }

  it("F2 binds count and latest commands to the displayed paper even when the next paper is warm", async function () {
    const { itemMenu, runtime } = await startDistinctPapers();
    const popup = itemMenu.livePopup(true);
    const win = Zotero.getMainWindow();
    const openDialog = win.openDialog;
    const dialogs: Window[] = [];
    const selectedPaperKey = (dialog: Window) =>
      dialog.document
        .querySelector('[data-citation-center-selected="true"]')
        ?.getAttribute("data-citation-center-paper-key");
    win.openDialog = ((...args: Parameters<typeof openDialog>) => {
      const opened = openDialog.apply(win, args) as Window;
      if (String(args[0]) === windowAddress("citationCenter"))
        dialogs.push(opened);
      return opened;
    }) as typeof openDialog;
    try {
      itemMenu.select(library.items[1]);
      const bOpening = popup.open();
      await whenLatestMenuSettled();
      popup.openSubmenu();
      assertMenuEntries(bOpening, "warm B before opening A", {
        count: settledValue(runtime.projection.summary(PAPER_B))!.unreadCount,
        latest: true,
      });
      bOpening.children[1].command();
      assert.deepEqual(itemMenu.launched.splice(0), [alex("W43")]);

      itemMenu.select(library.items[0]);
      const aOpening = popup.open();
      await whenLatestMenuSettled();
      popup.openSubmenu();
      const opened = await openCenter(library.items[0], async () =>
        aOpening.count.command(),
      );
      await whenUnreadViewSettled(opened, "center-sidebar");
      assert.equal(
        selectedPaperKey(opened),
        citationStateItemIdentity(
          library.items[0].libraryID,
          library.items[0].key,
        ),
        "the count opens the displayed paper",
      );
      disposeCitationCenter();
      dialogs.length = 0;

      // Native commands are registered once per opening. This opening's
      // first count activation must follow the selection change.
      const freshOpening = popup.open();
      await whenLatestMenuSettled();
      popup.openSubmenu();
      itemMenu.select(library.items[1]);
      freshOpening.count.command();
      freshOpening.children.forEach((child) => child.command());
      await until(
        () => dialogs.length === 1 && itemMenu.launched.length === 2,
        "both captured links and the original count remain operative",
      );
      assert.deepEqual(itemMenu.launched, [
        "https://doi.org/10.1000/w41",
        alex("W41"),
      ]);
      await deliverMenuNotice();
      for (const dialog of dialogs) {
        await until(
          () => Boolean(selectedPaperKey(dialog)),
          "the command's Center renders its selected paper",
        );
        await whenUnreadViewSettled(dialog, "center-sidebar");
      }
      assert.deepEqual(
        {
          wrongCenterPapers: dialogs
            .map(selectedPaperKey)
            .filter(
              (key) =>
                key !==
                citationStateItemIdentity(
                  library.items[0].libraryID,
                  library.items[0].key,
                ),
            ),
          wrongURLs: itemMenu.launched.filter(
            (url) =>
              !["https://doi.org/10.1000/w41", alex("W41")].includes(url),
          ),
        },
        { wrongCenterPapers: [], wrongURLs: [] },
        "the earlier opening cannot redirect the Center or a citation command to warm B",
      );
    } finally {
      popup.close();
      win.openDialog = openDialog;
      disposeCitationCenter();
    }
  });

  for (const latest of [false, true]) {
    it(`F2 an automatic discovery updates the open ${latest ? "latest-unread entry" : "count without a card read"}`, async function () {
      const { f, runtime } = await start();
      await runtime.write({
        papers: [
          { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
        ],
      });
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      const itemMenu = await registerFixtureItemMenu();
      menu = itemMenu;
      itemMenu.select(library.items[0]);
      const popup = itemMenu.livePopup();
      const restoreResponse = await automaticMenuResponse(f);
      try {
        const opening = popup.open(latest);
        await whenLatestMenuSettled();
        assert.isFalse(
          opening.count.visible,
          "the starting summary is a confirmed zero",
        );
        if (latest) assert.isFalse(opening.latest.visible);
        const before = publishedReads.splice(0);
        const pass = await checkSelectedPaper();
        assert.equal(pass?.checked, 1);
        assert.equal(pass?.newCitations, 1);
        await whenLatestMenuSettled();
        assert.equal(
          settledValue(runtime.projection.summary(PAPER_A))?.unreadCount,
          1,
        );
        const qualified = (entry: Opening["count"]) =>
          entry.visible &&
          !entry.enabled &&
          (entry.element.hasAttribute("data-unread-marker") ||
            entry.element.querySelector("[data-unread-marker]") !== null);
        assert.isTrue(
          opening.count.visible &&
            (opening.count.enabled
              ? opening.count.label ===
                getString("menu-view-new-citations", { args: { count: 1 } })
              : qualified(opening.count) &&
                opening.count.label === getString("unread-state-unavailable")),
          "the same count entry is current or explicitly unavailable",
        );
        if (latest) {
          if (opening.latest.enabled) {
            assertCurrent(opening);
            launchShown(opening);
            assert.deepEqual(itemMenu.launched, [
              "https://doi.org/10.1000/w44",
              alex("W44"),
            ]);
          } else {
            assertQualified(opening.latest, "unavailable");
          }
        }
        assert.deepEqual(
          before,
          [],
          "a confirmed zero does not need card data",
        );
        // The automatic check reads its own receipt while a write is pending.
        // These reads began against a published projection.
        assert.deepEqual(
          publishedReads,
          latest && (opening.latest.enabled || publishedReads.length > 0)
            ? [PAPER_A]
            : [],
          "the count itself never reads cards, and latest reads only its selected paper",
        );
      } finally {
        popup.close();
        restoreResponse();
      }
    });
  }

  it("F2 a late answer cannot paint the reused elements for another paper", async function () {
    const { itemMenu } = await startDistinctPapers();
    const popup = itemMenu.livePopup();
    const first = hold(PAPER_A);
    const second = hold(PAPER_B);
    const opening = popup.open();
    try {
      await waitForMenuRead(first.entered);
      itemMenu.select(library.items[1]);
      const reused = popup.open();
      assert.strictEqual(reused.latest.element, opening.latest.element);
      first.release();
      await waitForMenuRead(second.entered);
      assertQualified(reused.latest, "updating");
      launchShown(reused);
      assert.deepEqual(
        itemMenu.launched,
        [],
        "no command can open the first paper's late result",
      );
      second.release();
      await whenLatestMenuSettled();
      assertCurrent(reused);
      launchShown(reused);
      assert.deepEqual(itemMenu.launched, [
        "https://doi.org/10.1000/w43",
        alex("W43"),
      ]);
      assert.deepEqual(publishedReads, [PAPER_A, PAPER_B]);
    } finally {
      popup.close();
      first.release();
      second.release();
      await whenLatestMenuSettled();
    }
  });

  it("shares one selected-paper read across menu callbacks and paints that opening in place", async function () {
    const { itemMenu } = await startDistinctPapers();
    await whenLatestMenuSettled();
    assert.isEmpty(reads, "registration does not read cards");
    const read = hold(PAPER_A);
    const opening = itemMenu.open();
    opening.latest.show();
    for (const child of opening.children) child.show();
    let settled = false;
    const idle = whenLatestMenuSettled().then(() => {
      settled = true;
    });
    try {
      await waitForMenuRead(read.entered);
      assert.deepEqual(
        reads,
        [PAPER_A],
        "only the selected paper has reached the raw store",
      );
      assert.isFalse(settled, "the view is still waiting for its read");
      assertQualified(opening.latest, "updating");
    } finally {
      read.release();
      await idle;
    }
    assertCurrent(opening);
    launchShown(opening);
    assert.deepEqual(itemMenu.launched, [
      "https://doi.org/10.1000/w41",
      alex("W41"),
    ]);
    await whenLatestMenuSettled();
    assert.deepEqual(
      reads,
      [PAPER_A],
      "no duplicate or unrelated raw card read drained later",
    );
  });

  it("keeps a paper with a current zero summary out of the menu while its cards are cold", async function () {
    const { runtime } = await start();
    const itemMenu = await registerFixtureItemMenu();
    menu = itemMenu;
    assert.isTrue(
      await runtime.mark({ paper: PAPER_B, work: "W2", read: true }),
    );
    assert.equal(
      settledValue(runtime.projection.summary(PAPER_B))?.unreadCount,
      0,
    );
    const read = hold(PAPER_B);
    itemMenu.select(library.items[1]);
    const shown: MutationRecord[] = [];
    const observer: MutationObserver = new itemMenu.window.MutationObserver(
      (records: MutationRecord[]) => shown.push(...records),
    );
    try {
      const { latest } = itemMenu.open();
      assert.isFalse(
        latest.visible,
        "a current zero never flashes an updating or unavailable entry",
      );
      observer.observe(latest.element, {
        attributeFilter: ["hidden"],
        attributeOldValue: true,
      });
      read.release();
      await whenLatestMenuSettled();
      assert.isFalse(
        latest.visible,
        "the same entry stays hidden after settlement",
      );
      assert.isFalse(
        [...shown, ...observer.takeRecords()].some(
          ({ oldValue }) => oldValue === null,
        ),
        "the entry never became visible between paints",
      );
    } finally {
      observer.disconnect();
      read.release();
    }
  });

  it("F2 discards an overtaken read and refreshes the same submenu", async function () {
    const { f, runtime, itemMenu } = await startDistinctPapers();
    const popup = itemMenu.livePopup(true);
    const initial = hold(PAPER_A);
    const opening = popup.open();
    popup.openSubmenu();
    const commit = pause(f, "before-commit");
    let write: Promise<boolean> | undefined;
    try {
      await waitForMenuRead(initial.entered);
      write = runtime.mark({ paper: PAPER_A, work: "W41", read: true });
      // Submission invalidates the card stamp immediately. The queued mark
      // can only reach its commit gate after the old store read is released.
      initial.release();
      await Promise.race([
        commit.entered,
        write.then(() => assert.fail("the mark skipped its commit gate")),
      ]);
      await deliverMenuNotice();
      // This opening never displayed a citation: its first answer was
      // overtaken. No old answer may enable a submenu or a citation command.
      for (const entry of [opening.latest, ...opening.children])
        assert.isFalse(
          entry.visible && entry.enabled,
          "the overtaken answer enabled an entry",
        );
      opening.children.forEach((child) => child.command());
      assert.isEmpty(itemMenu.launched);
      commit.release();
      assert.isTrue(await write);
      await whenLatestMenuSettled();
      assert.deepEqual(
        reads,
        [PAPER_A, PAPER_A],
        "one fresh selected-paper read on the same opening",
      );
      assertMenuEntries(opening, "same submenu after the mark", {
        count: 2,
        latest: true,
      });
      opening.children.forEach((child) => child.command());
      assert.deepEqual(itemMenu.launched, [
        "https://doi.org/10.1000/w42",
        alex("W42"),
      ]);
    } finally {
      initial.release();
      commit.release();
      await write?.catch(() => undefined);
      popup.close();
    }
  });

  it("qualifies a retained value during and after a write and disables it on read failure", async function () {
    const { f, runtime, itemMenu } = await startDistinctPapers();
    const popup = itemMenu.livePopup(true);
    const current = popup.open();
    await whenLatestMenuSettled();
    assertCurrent(current);
    assert.equal(
      getPaperUnreadCitationAction(library.items[0])?.latest?.openAlexUrl,
      alex("W41"),
    );

    const commit = pause(f, "before-commit");
    const write = runtime.mark({ paper: PAPER_A, work: "W41", read: true });
    try {
      await Promise.race([
        commit.entered,
        write.then(() => assert.fail("the mark skipped its commit gate")),
      ]);
      assert.include(getPaperUnreadCitationAction(library.items[0]), {
        latestAvailability: "updating",
      });
      await deliverMenuNotice();
      assertQualified(current.latest, "updating");
    } finally {
      // Close before publication. Only a still-open menu should reread
      // automatically when the new summary arrives.
      popup.close();
      commit.release();
      await write;
      await whenLatestMenuSettled();
    }
    assert.isTrue(await write);
    assert.deepEqual(reads, [PAPER_A], "no reread was requested by the mark");
    const failure = hold(
      PAPER_A,
      new Error("injected latest-unread card read failure"),
    );
    const next = itemMenu.open();
    try {
      await waitForMenuRead(failure.entered);
      assertQualified(next.latest, "updating");
      const retained = getPaperUnreadCitationAction(library.items[0]);
      assert.equal(retained?.latestAvailability, "updating");
      assert.equal(
        retained?.latest?.openAlexUrl,
        alex("W41"),
        "the old card is retained only while updating",
      );
    } finally {
      failure.release();
      await whenLatestMenuSettled();
    }
    assertQualified(next.latest, "unavailable");
    assert.isNull(getPaperUnreadCitationAction(library.items[0])?.latest);
    launchShown(next);
    await whenLatestMenuSettled();
    assert.isEmpty(
      itemMenu.launched,
      "the failed menu offers no enabled command",
    );
    assert.deepEqual(reads, [PAPER_A, PAPER_A]);
  });

  it("keeps an old selection's late card out of both the open menu and its URL commands", async function () {
    const { itemMenu } = await startDistinctPapers();
    const firstRead = hold(PAPER_A);
    const secondRead = hold(PAPER_B);
    const first = itemMenu.open();
    for (const child of first.children) child.show();
    try {
      await waitForMenuRead(firstRead.entered);
      itemMenu.select(library.items[1]);
      const second = itemMenu.open();
      firstRead.release();
      await waitForMenuRead(secondRead.entered);
      assert.isFalse(
        first.latest.visible && first.latest.enabled,
        "the opening for the old selection did not publish",
      );
      assertQualified(second.latest, "updating");
      for (const child of second.children) child.show();
      for (const child of first.children) child.command();
      for (const child of second.children) child.command();
      assert.isEmpty(
        itemMenu.launched,
        "no command can launch A's URL while B is selected",
      );

      secondRead.release();
      await whenLatestMenuSettled();
      assert.isFalse(
        first.latest.visible && first.latest.enabled,
        "settlement did not turn the old selection into a current menu",
      );
      assertCurrent(second);
      launchShown(second);
      assert.deepEqual(itemMenu.launched, [
        "https://doi.org/10.1000/w43",
        alex("W43"),
      ]);
      itemMenu.launched.length = 0;
      for (const child of first.children) child.command();
      assert.notInclude(itemMenu.launched, "https://doi.org/10.1000/w41");
      assert.notInclude(itemMenu.launched, alex("W41"));
      await whenLatestMenuSettled();
      assert.deepEqual(reads, [PAPER_A, PAPER_B]);
    } finally {
      firstRead.release();
      secondRead.release();
      await whenLatestMenuSettled();
    }
  });

  it("lets the real Center read the small selected paper without an unrelated menu sweep", async function () {
    const { runtime } = await startDistinctPapers();
    initializeCitationNotifications();
    await whenLatestMenuSettled();
    reads.length = 0;
    const unrelated = hold(PAPER_A);
    const selected = hold(PAPER_B);
    let center: Promise<Window> | undefined;
    try {
      assert.isTrue(
        await runtime.mark({ paper: PAPER_A, work: "W41", read: true }),
      );
      center = openCenter(library.items[1], showCitationCenter);
      const firstRead = await Promise.race([
        selected.entered.then(() => PAPER_B),
        unrelated.entered.then(() => PAPER_A),
        center.then(async (win) => {
          await whenUnreadViewSettled(win, "center-detail");
          assert.fail("Center settled without reading its selected paper");
        }),
      ]);
      assert.equal(
        firstRead,
        PAPER_B,
        "Center's raw B read starts with unrelated A still gated",
      );
      selected.release();
      const win = await center;
      await whenUnreadViewSettled(win, "center-detail");
      assert.exists(
        win.document.querySelector('[data-citation-read-action="read"]'),
        "Center renders its unread card",
      );
      assert.notInclude(reads, PAPER_A, "the menu did not enqueue unrelated A");
    } finally {
      unrelated.release();
      selected.release();
      const win = await center;
      win?.close();
      await whenLatestMenuSettled();
    }
  });
});
