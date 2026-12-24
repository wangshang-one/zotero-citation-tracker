import { assert } from "chai";
import { fetchItemCitationCheck } from "../../src/modules/doi";
import { oldState, day, supported } from "../legacyImportFixtures";
import { pluginInstance } from "../pluginInstance";
import { showCitationCenter } from "../../src/modules/resultsDialog";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import { getPaperUnreadCitationAction } from "../../src/modules/citationUnreadActions";
import {
  trackerStoreRevision,
  whenUnreadViewSettled,
} from "../../src/modules/trackerStoreAccess";
import {
  StoreStoppedError,
  StoreSeedConflictError,
  type TrackerStore,
} from "../../src/modules/trackerStore/contract";
import {
  getCitationStatusForItem,
  markCitationRead,
  markCitationUnread,
  recordCitationChecks,
} from "../../src/modules/citationState";
import {
  getMonitoredPaperRefs,
  isPaperDirectlyMonitored,
  setPapersMonitored,
} from "../../src/modules/monitoringState";
import { assertRejects } from "../assertRejects";
import {
  check,
  failAt,
  JOURNAL,
  MINUTE,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  UNRELATED,
} from "../trackerStoreFixtures";
import {
  a,
  b,
  assertCurrentCenterCards,
  assertFresh,
  assertInitial,
  assertView,
  cleanupRuntime,
  fakeLibrary,
  fakeCitingService,
  citingWork,
  fixture,
  openCenter,
  pause,
  running,
  sortedCards,
  until,
  settledValue,
  pendingPrevious,
} from "./fixtures";
import { registerFixtureItemMenu, whenLatestMenuSettled } from "./menuFixture";

describe("tracker runtime acknowledged reminders", function () {
  let library: ReturnType<typeof fakeLibrary>;

  beforeEach(function () {
    library = fakeLibrary();
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      library.restore();
    }
  });

  it("a read click cannot report done before the log and commit acknowledge it", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const gate = pause(f, "before-commit");
    let done = false;
    const operation = markCitationRead("W9001", "W2", a).then((value) => {
      done = true;
      return value;
    });
    try {
      await Promise.race([
        gate.entered,
        operation.then(() => {
          throw new Error(
            "Action completed before its transaction reached the gate",
          );
        }),
      ]);
      assert.isFalse(done);
      assert.equal(getCitationStatusForItem(library.items[0])?.unreadCount, 1);
      assert.equal(getCitationStatusForItem(library.items[1])?.unreadCount, 1);
    } finally {
      gate.release();
    }
    assert.isTrue(await operation);
    assert.equal(getCitationStatusForItem(library.items[0])?.unreadCount, 0);
    assert.equal(getCitationStatusForItem(library.items[1])?.unreadCount, 0);
    await assertFresh(f, runtime);
  });

  it("a monitoring removal cannot report success or disappear before commit", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const gate = pause(f, "before-log");
    let done = false;
    const operation = setPapersMonitored([library.items[0]], false).then(
      (value) => {
        done = true;
        return value;
      },
    );
    try {
      await Promise.race([
        gate.entered,
        operation.then(() => {
          throw new Error(
            "Action completed before its transaction reached the gate",
          );
        }),
      ]);
      assert.isFalse(done);
      assert.isTrue(isPaperDirectlyMonitored(library.items[0]));
    } finally {
      gate.release();
    }
    assert.equal(await operation, 1);
    assert.isFalse(isPaperDirectlyMonitored(library.items[0]));
    assert.deepEqual(
      getMonitoredPaperRefs().map((ref) => ref.key),
      [b.key],
    );
    await assertView(runtime, PAPER_A, 1, ["W2"]);
    await assertFresh(f, runtime);
  });

  it("a check cannot announce new reminders or completion before acknowledgement", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const previous = settledValue(runtime.projection.summary(PAPER_A));
    const gate = pause(f, "before-commit");
    let done = false;
    const operation = recordCitationChecks(
      [
        {
          item: a,
          seedOpenAlexId: "W9001",
          citingOpenAlexIds: ["W1", "W2", "W3"],
          totalCount: 3,
        },
      ],
      false,
    ).then((value) => {
      done = true;
      return value;
    });
    try {
      await Promise.race([
        gate.entered,
        operation.then(() => {
          throw new Error(
            "Action completed before its transaction reached the gate",
          );
        }),
      ]);
      assert.isFalse(done);
      assert.deepEqual(
        pendingPrevious(runtime.projection.summary(PAPER_A)),
        previous,
      );
    } finally {
      gate.release();
    }
    assert.deepEqual((await operation)[0].unreadWorkIds.sort(), ["W2", "W3"]);
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"]);
    await assertFresh(f, runtime);
  });

  for (const becomesRead of [true, false]) {
    it(`P3 recordCheck uses the serialized paper for quiet when the hundredth work becomes ${becomesRead ? "read" : "unread"}`, async function () {
      const baseline = Array.from(
        { length: 99 },
        (_, index) => `W${index + 1}`,
      );
      const ids = [...baseline, "W100", "W101"];
      const f = await fixture(
        oldState({
          papers: [{ libraryID: 1, key: a.key, addedAt: day(1) }],
          histories: [
            {
              libraryID: 1,
              key: a.key,
              seed: "W9001",
              start: "2026-08-01T00:00:00.000Z",
              check: "2026-08-02T00:00:00.000Z",
              count: 101,
              read: baseline,
              unread: ["W100"],
            },
          ],
        }),
      );
      const runtime = await running(f);
      // Import W100 as an alert so the store allows marking it unread again.
      if (!becomesRead)
        assert.isTrue(
          await runtime.mark({ paper: PAPER_A, work: "W100", read: true }),
          "W100 starts as an acknowledged alert",
        );
      const hundredth = settledValue(await runtime.citations(PAPER_A)).find(
        ({ work }) => work === "W100",
      );
      assert.include(hundredth!, {
        alert: true,
        listed: true,
        unread: becomesRead,
      });
      const previous = settledValue(runtime.projection.summary(PAPER_A));
      assert.equal(
        previous!.knownCount - previous!.unreadCount,
        becomesRead ? 99 : 100,
      );
      assert.equal(previous?.lastCheck?.totalCount, 101);
      const commit = pause(f, "before-commit");
      const mark = runtime.mark({
        paper: PAPER_A,
        work: "W100",
        read: becomesRead,
      });
      let recording: ReturnType<typeof recordCitationChecks> | undefined;
      try {
        await Promise.race([
          commit.entered,
          mark.then(() =>
            assert.fail("the W100 mark finished without reaching its commit"),
          ),
        ]);
        recording = recordCitationChecks(
          [
            {
              item: a,
              seedOpenAlexId: "W9001",
              citingOpenAlexIds: ids,
              citingWorks: ids.map((id) => ({
                id,
                publicationDate: "2026-07-01",
              })),
              totalCount: ids.length,
            },
          ],
          false,
        );
        void recording.catch(() => undefined);
      } finally {
        commit.release();
        await Promise.allSettled([mark, recording]);
      }
      assert.isTrue(await mark);
      const [result] = (await recording)!;
      const discovered = settledValue(await runtime.citations(PAPER_A)).find(
        ({ work }) => work === "W101",
      );
      assert.exists(discovered);
      assert.deepEqual(
        {
          unread: discovered?.unread,
          reported: result.unreadWorkIds.includes("W101"),
        },
        { unread: !becomesRead, reported: !becomesRead },
        "the current stored count alone determines whether the older new work is quiet",
      );
    });
  }

  it("a failed log write cannot silence a reminder and further writes are refused", async function () {
    const f = await fixture();
    const runtime = await running(f);
    failAt(f.files, "before-log", new Error("log failure"));
    assert.instanceOf(
      await assertRejects(() => markCitationRead("W9001", "W2", a)),
      StoreStoppedError,
    );
    assert.isTrue(runtime.stopped);
    await assertInitial(runtime);
    await assertRejects(() => setPapersMonitored([library.items[0]], false));
    await assertRejects(() =>
      runtime.recordCheck(check(f.files, PAPER_A, ["W1"])),
    );
    assert.deepEqual(f.notices, [{ kind: "writes-stopped" }]);
    await assertFresh(f, runtime);
  });

  it("a rejected mark after commit refreshes all affected reminders without false acknowledgement", async function () {
    const f = await fixture();
    const runtime = await running(f);
    failAt(f.files, "after-commit", new Error("failure after commit"));
    assert.instanceOf(
      await assertRejects(() => markCitationRead("W9001", "W2", a)),
      StoreStoppedError,
    );
    assert.isTrue(runtime.stopped);
    await assertView(runtime, PAPER_A, 0, []);
    await assertView(runtime, PAPER_B, 0, []);
    assert.equal(getCitationStatusForItem(library.items[1])?.unreadCount, 0);
    await assertRejects(() => markCitationUnread("W9001", "W2", a));
    assert.deepEqual(f.notices, [{ kind: "writes-stopped" }]);
    await assertFresh(f, runtime);
  });

  it("an unacknowledged flushed log entry can recover without losing the earlier state", async function () {
    const f = await fixture();
    const runtime = await running(f);
    failAt(f.files, "before-commit", new Error("commit failure"));
    await assertRejects(() =>
      runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
    );
    assert.isTrue(runtime.stopped);
    await stopTrackerRuntime();
    const reopened = await running(f);
    const count = settledValue(
      reopened.projection.summary(PAPER_A),
    )?.unreadCount;
    assert.include([0, 1], count);
    assert.equal(
      settledValue(reopened.projection.summary(PAPER_B))?.unreadCount,
      count,
    );
    await assertFresh(f, reopened);
  });

  it("a seed conflict rejects the check without stopping or altering reminders", async function () {
    const f = await fixture();
    const runtime = await running(f);
    assert.instanceOf(
      await assertRejects(() =>
        runtime.recordCheck(check(f.files, PAPER_A, ["W1"], { seed: "W9999" })),
      ),
      StoreSeedConflictError,
    );
    assert.isFalse(runtime.stopped);
    await assertInitial(runtime);
    await assertFresh(f, runtime);
    assert.isTrue(
      await runtime.mark({ paper: PAPER_A, work: "W2", read: true }),
    );
  });

  it("serialized mark publications cannot bring an older read state back", async function () {
    const f = await fixture();
    const runtime = await running(f);
    type SummaryRead = ReturnType<typeof runtime.projection.summary>;
    const publications: SummaryRead[][] = [];
    const unsubscribe = runtime.projection.subscribe(() => {
      publications.push([
        runtime.projection.summary(PAPER_A),
        runtime.projection.summary(PAPER_B),
      ]);
    });
    try {
      const read = runtime.mark({ paper: PAPER_A, work: "W2", read: true });
      const unread = runtime.mark({ paper: PAPER_B, work: "W2", read: false });
      assert.deepEqual(await Promise.all([read, unread]), [true, true]);
      await assertInitial(runtime);
      await assertFresh(f, runtime);
      assert.deepEqual(
        publications.map((publication) =>
          publication.map((read) => settledValue(read)!.unreadCount),
        ),
        [[1, 1]],
        "overlapping marks publish the final state once, with no older state",
      );
    } finally {
      unsubscribe();
    }
  });

  it("shutdown waits for an in-flight write and an acknowledgement is durable", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const gate = pause(f, "before-commit");
    const write = runtime.mark({ paper: PAPER_A, work: "W2", read: true });
    const outcome = write.then(
      (value) => ({ kind: "fulfilled" as const, value }),
      (error: unknown) => ({ kind: "rejected" as const, error }),
    );
    let closed = false;
    try {
      await Promise.race([
        gate.entered,
        write.then(() => {
          throw new Error(
            "Action completed before its transaction reached the gate",
          );
        }),
      ]);
      const shutdown = stopTrackerRuntime().then(() => {
        closed = true;
      });
      await Promise.resolve();
      assert.isFalse(closed);
      gate.release();
      await shutdown;
    } finally {
      gate.release();
    }
    const result = await outcome;
    const reopened = await running(f);
    const count = settledValue(
      reopened.projection.summary(PAPER_A),
    )?.unreadCount;
    if (result.kind === "fulfilled") {
      assert.isTrue(result.value, "a valid unread card cannot resolve false");
      assert.equal(count, 0);
    } else assert.include([0, 1], count);
    assert.equal(
      settledValue(reopened.projection.summary(PAPER_B))?.unreadCount,
      count,
    );
    for (const paper of [PAPER_A, PAPER_B]) {
      await assertView(reopened, paper, count!, count === 1 ? ["W2"] : [], [
        "W1",
        "W2",
      ]);
      const cards = settledValue(await reopened.citations(paper));
      assert.isTrue(cards.find((card) => card.work === "W2")?.alert);
      assert.isFalse(cards.find((card) => card.work === "W1")?.alert);
    }
    await assertFresh(f, reopened);
  });

  it("read marks cover later discoveries and Mark as Unread works after restart", async function () {
    const f = await fixture();
    const runtime = await running(f);
    assert.isTrue(await markCitationRead("W9001", "W2", a));
    await assertView(runtime, PAPER_B, 0, []);
    await runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"]));
    assert.isTrue(await markCitationRead("W9001", "W3", a));
    f.files.time += MINUTE;
    await runtime.recordCheck(check(f.files, PAPER_B, ["W1", "W2", "W3"]));
    await assertView(runtime, PAPER_B, 0, [], ["W1", "W2", "W3"]);
    await stopTrackerRuntime();
    const reopened = await running(f);
    assert.isTrue(await markCitationUnread("W9002", "W3", b));
    await assertView(reopened, PAPER_A, 1, ["W3"]);
    await assertView(reopened, PAPER_B, 1, ["W3"]);
    assert.isFalse(
      await markCitationUnread("W9001", "W1", a),
      "baseline stays quiet",
    );
    await assertFresh(f, reopened);
  });

  it("a stale click cannot silence a card which disappeared or change a mark twice", async function () {
    const f = await fixture();
    const runtime = await running(f);
    await runtime.recordCheck(check(f.files, PAPER_A, ["W1"]));
    assert.isFalse(await markCitationRead("W9001", "W2", a));
    await assertView(runtime, PAPER_B, 1, ["W2"]);
    f.files.time += MINUTE;
    await runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W2"]));
    assert.isTrue(await markCitationRead("W9001", "W2", a));
    assert.isFalse(await markCitationRead("W9002", "W2", b));
    assert.isTrue(await markCitationUnread("W9002", "W2", b));
    await assertInitial(runtime);
    await assertFresh(f, runtime);
  });

  it("a version split invalidates a counterpart-only paper and restores its reminder through the real check caller", async function () {
    this.timeout(30000);
    const f = await fixture(
      oldState({
        papers: [a, b].map((item) => ({
          libraryID: 1,
          key: item.key,
          addedAt: day(1),
        })),
        histories: [
          {
            libraryID: 1,
            key: a.key,
            seed: "W9001",
            start: day(1),
            check: day(2),
            read: ["W1"],
            unread: ["W2"],
          },
          {
            libraryID: 1,
            key: b.key,
            seed: "W9002",
            start: day(1),
            check: day(2),
            // B lists both versions, but its baseline W2 never adds a reminder.
            read: ["W1", "W2"],
            unread: ["W3"],
          },
        ],
        coverage: [
          { libraryID: 1, key: a.key, ...supported(a.doi, "W9001", day(2)) },
          { libraryID: 1, key: b.key, ...supported(b.doi, "W9002", day(2)) },
        ],
      }),
    );
    let counterpartReads = 0;
    let counterpartSummaryReads = 0;
    let raw!: Pick<TrackerStore, "summaries" | "citations">;
    f.environment.onStoreOpened = (store) => {
      const summaries = store.summaries.bind(store);
      const citations = store.citations.bind(store);
      raw = { summaries, citations };
      store.summaries = async () => {
        const result = await summaries();
        if (result.some(({ path }) => path === PAPER_B))
          counterpartSummaryReads++;
        return result;
      };
      store.citations = (path) => {
        if (path === PAPER_B) counterpartReads++;
        return citations(path);
      };
    };
    const runtime = await running(f);
    let corrected = false;
    const restore = await fakeCitingService(f, (seed, url) => {
      assert.include(
        url,
        "authorships",
        "monitoring must request first-author facts",
      );
      assert.include(
        url,
        "primary_location",
        "monitoring must request source facts",
      );
      return [
        citingWork("W1"),
        citingWork("W2", seed === "W9001" && corrected ? UNRELATED : PREPRINT),
        ...(seed === "W9002" ? [citingWork("W3", JOURNAL)] : []),
      ];
    });
    const counterpartAction = () =>
      getPaperUnreadCitationAction(library.items[1]);
    let menu: Awaited<ReturnType<typeof registerFixtureItemMenu>> | undefined;
    const assertCurrentCounterpart = async () => {
      menu!.select(library.items[1]);
      const { latest } = menu!.open();
      await whenLatestMenuSettled();
      assert.isTrue(
        latest.visible && latest.enabled,
        "B's latest-unread entry is current",
      );
      assert.equal(runtime.projection.revision, trackerStoreRevision());
      assert.include(counterpartAction(), {
        countAvailability: "current",
        latestAvailability: "current",
        unreadCount: 1,
      });
      assert.equal(
        counterpartAction()?.latest?.openAlexUrl,
        "https://openalex.org/W3",
      );
    };
    const globals = globalThis as unknown as Record<string, unknown>;
    const previousAddon = globals.addon;
    const previousToolkit = globals.ztoolkit;
    let win: Window | undefined;
    const assertOpenCounterpart = async (versions: string[]) => {
      await whenUnreadViewSettled(win, "center-detail");
      const cards = await raw.citations(PAPER_B);
      assert.deepEqual(
        cards.find((card) => card.work === "W3")?.versions,
        versions,
      );
      assertCurrentCenterCards(win!, cards);
      assert.deepEqual(
        sortedCards(settledValue(await runtime.citations(PAPER_B))),
        sortedCards(cards),
        "B's published citation data matches fresh citations",
      );
      assert.deepEqual(
        settledValue(runtime.projection.summary(PAPER_B)),
        (await raw.summaries()).find(({ path }) => path === PAPER_B),
        "B's projection matches fresh summaries",
      );
    };
    try {
      await fetchItemCitationCheck(library.items[0]);
      await fetchItemCitationCheck(library.items[1]);
      const first = settledValue(await runtime.citations(PAPER_A)).find(
        (card) => card.work === "W2",
      )?.facts;
      const second = settledValue(await runtime.citations(PAPER_B)).find(
        (card) => card.work === "W3",
      )?.facts;
      assert.include(first, {
        title: PREPRINT.title,
        firstAuthor: "Jane Smith",
        publicationDate: "2020-03-01",
        sourceName: "arXiv",
        doi: null,
      });
      assert.include(second, {
        title: JOURNAL.title,
        firstAuthor: "Jane Smith",
        publicationDate: "2021-02-01",
        sourceName: "Optica",
      });
      // The contract does not choose URL versus short source identifiers,
      // or URL versus bare DOI. Either representation must retain the fact.
      assert.include(["S101", "https://openalex.org/S101"], first?.sourceId);
      assert.include(["S102", "https://openalex.org/S102"], second?.sourceId);
      assert.include(
        ["10.1000/journal", "https://doi.org/10.1000/journal"],
        second?.doi,
      );
      await assertView(runtime, PAPER_A, 1, ["W2"], ["W1", "W2"]);
      await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W2", "W3"]);
      const instance = pluginInstance()!;
      globals.addon = instance;
      globals.ztoolkit = instance.data.ztoolkit;
      menu = await registerFixtureItemMenu();
      await assertCurrentCounterpart();
      initializeLocalCitationLibraryIndex();
      win = await openCenter(library.items[1], showCitationCenter);
      const filter = win.document.querySelector<XULMenuListElement>(
        "[data-center-filter]",
      )!;
      await until(() => !filter.disabled, "B's citation filter is ready");
      filter.value = "all";
      const event = win.document.createEvent("Event");
      event.initEvent("command", true, true);
      filter.dispatchEvent(event);
      await assertOpenCounterpart(["W2"]);
      counterpartReads = counterpartSummaryReads = 0;
      corrected = true;
      await fetchItemCitationCheck(library.items[0]);
      await assertCurrentCounterpart();
      assert.isAbove(
        counterpartSummaryReads,
        0,
        "the counterpart summary is reread at equal count",
      );
      assert.isAbove(
        counterpartReads,
        0,
        "open consumers reread the counterpart's cards at equal count",
      );
      await assertOpenCounterpart([]);
      await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W2", "W3"]);
      corrected = false;
      await fetchItemCitationCheck(library.items[0]);
      assert.isTrue(await markCitationRead("W9001", "W2", a));
      await assertView(runtime, PAPER_B, 0, [], ["W1", "W2", "W3"]);
      corrected = true;
      await fetchItemCitationCheck(library.items[0]);
      await assertCurrentCounterpart();
      await assertView(runtime, PAPER_A, 0, [], ["W1", "W2"]);
      await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W2", "W3"]);
      assert.equal(await setPapersMonitored([library.items[1]], false), 1);
      await assertView(runtime, PAPER_B, 1, ["W3"], ["W1", "W2", "W3"]);
      await assertFresh(f, runtime);
    } finally {
      win?.close();
      disposeLocalCitationLibraryIndex();
      globals.addon = previousAddon;
      globals.ztoolkit = previousToolkit;
      restore();
      menu?.dispose();
    }
  });
});
