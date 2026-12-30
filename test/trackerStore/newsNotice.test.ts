import { windowAddress } from "../../src/modules/windowAddress";
/**
 * What the notice says after an automatic check: only what this check found first and
 * what is still unread when the notice comes. Which works it speaks of shows in the paper
 * that a click on it opens, and in whether an open window covers it. Store, library,
 * matching and the windows are the real ones. Substituted are time from 250 ms up, a reading
 * of the library and the writing of the marks that are held or fail, and the answers of
 * OpenAlex, one of which is recorded.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import {
  restartAutomaticCitationChecks,
  runAutomaticCitationCheck,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import {
  disposeCitationNotifications,
  handleCitationNotificationStateChange,
  initializeCitationNotifications,
  notifyAutomaticNewCitations,
} from "../../src/modules/citationNotifications";
import { recordCitationCoverageSuccess } from "../../src/modules/citationCoverageState";
import { subscribeToCitationUiChanges } from "../../src/modules/citationUiInvalidation";
import { getPaperUnreadCitationAction } from "../../src/modules/citationUnreadActions";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import { setPapersMonitored } from "../../src/modules/monitoringState";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  disposeSavedWorks,
  initializeSavedWorks,
  matchSavedWorks,
  matchSavedWorksForNotice,
} from "../../src/modules/savedWorks";
import type {
  RecordBatch,
  TrackerStore,
  WorkFacts,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { trackerLibraryIndex } from "../../src/modules/trackerStoreAccess";
import recorded from "../fixtures/openalex-citing-W103451013.json";
import { pluginInstance } from "../pluginInstance";
import { Clock, realDelay } from "../testClock";
import {
  JOURNAL,
  LOW_WRITER,
  MINUTE,
  PAPER_A,
  PAPER_B,
  SAVED,
  assertCounts,
  iso,
  recordsOf,
  unreadOf,
  writeFiles,
} from "../trackerStoreFixtures";
import {
  a,
  b,
  citingWork,
  cleanupRuntime,
  clickNotice,
  deferred,
  emptyFixture,
  fakeCitingService,
  fakeItem,
  fakeLibrary,
  fixture,
  itemPath,
  openCenter,
  running,
  visible,
  type Fixture,
} from "./fixtures";
import { published } from "./publishedStore";
import { records, supported } from "./records";
import {
  brokenGroup,
  countReadings,
  endReadings,
  holdReading,
  markGate,
  readingsGive,
  savedMarks,
} from "./savedFixture";

const RECENT = "2026-11-01";
const OLD = "2019-05-05";
const doiOf = (work: WorkId) => `10.1000/news.${work.toLowerCase()}`;
const work = (id: WorkId, publicationDate = RECENT) => ({
  id,
  facts: {
    ...JOURNAL,
    title: `News ${id}`,
    publicationDate,
    doi: doiOf(id),
  } as WorkFacts,
});

const SEEDS = ["W9001", "W9002", "W9003"];
const ONE = "1 newly found citing work for 1 paper. Click to view.";

const globals = globalThis as { addon?: unknown; ztoolkit?: unknown };
let previous: typeof globals;
let stopHearing: (() => void) | undefined;
/** Every window that has opened in the present case. */
let opened: Window[] = [];
const observer = {
  observe(subject: unknown, topic: string) {
    if (topic === "domwindowopened") opened.push(subject as Window);
  },
};

function beginNotices() {
  previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
  const instance = pluginInstance()!;
  Object.assign(globals, { addon: instance, ztoolkit: instance.data.ztoolkit });
  opened = [];
  Services.ww.registerNotification(observer);
}

/** With the store open, as the start of the plugin does it. */
function startNotices() {
  initializeSavedWorks();
  initializeCitationNotifications();
  stopHearing = subscribeToCitationUiChanges(
    handleCitationNotificationStateChange,
  );
}

function endNotices() {
  Services.ww.unregisterNotification(observer);
  stopHearing?.();
  stopHearing = undefined;
  disposeCitationNotifications();
  disposeSavedWorks();
  Zotero.ProgressWindowSet.closeAll();
  Object.assign(globals, previous);
}

const LINE = ".zotero-progress-item-hbox";
/** The lines of all notices, as they are read. */
const notices = (selector = LINE) =>
  opened.flatMap((window) =>
    [...(window.document?.querySelectorAll(selector) ?? [])].map((line) =>
      (line.getAttribute("value") || line.textContent!)
        .replace(/[\u2068\u2069]/g, "")
        .trim(),
    ),
  );

async function eventually(
  look: () => boolean | Promise<boolean>,
  what: string,
): Promise<void> {
  for (let tries = 0; tries < 500; tries++) {
    if (await look()) return;
    await realDelay(20);
  }
  assert.fail(what);
}

async function assertNotice(...lines: string[]): Promise<void> {
  if (lines.length)
    await eventually(() => notices().length >= lines.length, "a notice comes");
  // Time for one that should not come: longer than a window takes to open.
  await realDelay(500);
  assert.deepEqual(notices(), lines);
}

/** The paper that a click on a notice opens: the first that its works cite. */
async function opensOn(at: number): Promise<string> {
  clickNotice(
    opened.filter((window) => window.document?.querySelector(LINE))[at],
  );
  let key: string | null | undefined;
  await eventually(() => {
    for (const window of opened)
      if (
        !window.closed &&
        window.document.documentURI === windowAddress("citationCenter")
      )
        // A window that is still loading has no element yet.
        key ??= window.document.documentElement?.getAttribute(
          "data-citation-selected-key",
        );
    return Boolean(key);
  }, "the click opens a paper");
  disposeCitationCenter();
  return key!;
}

describe("the notice of newly found citing works", function () {
  this.timeout(120_000);

  describe("beside a real library", function () {
    let f: Fixture;
    let store: TrackerStore;
    let runtime: TrackerRuntime;
    let items: Zotero.Item[] = [];
    let papers: Zotero.Item[] = [];
    let gate: ReturnType<typeof markGate>;
    let request: typeof Zotero.HTTP.request;
    /** How many notices have been clicked. */
    let clicked = 0;
    const clock = new Clock();

    async function save(DOI: string, title = `Saved ${DOI}`) {
      const item = new Zotero.Item("journalArticle");
      item.setField("title", title);
      item.setField("DOI", DOI);
      items.push(item);
      await item.saveTx();
      return item;
    }

    beforeEach(async function () {
      beginNotices();
      ({ request } = Zotero.HTTP);
      Zotero.HTTP.request = (async () => {
        throw new Error("No network in these cases");
      }) as typeof request;
      papers = [];
      clicked = 0;
      f = await emptyFixture();
      f.environment.onStoreOpened = (opening) => {
        store = opening;
      };
      runtime = await running(f);
      gate = markGate(runtime);
      for (const seed of SEEDS)
        papers.push(await save(`10.1000/paper.${seed}`, `Paper ${seed}`));
      for (const at of papers.keys()) await finds(at);
      f.files.time += MINUTE;
      await eventually(
        () => trackerLibraryIndex().kind === "value",
        "an index",
      );
      startNotices();
      assert.isTrue(await matchSavedWorks());
      clock.time = Date.now();
      clock.install(250);
    });

    afterEach(async function () {
      clock.restore();
      endReadings();
      gate.end();
      disposeCitationCenter();
      endNotices();
      Zotero.HTTP.request = request;
      for (const item of items)
        if (Zotero.Items.exists(item.id)) await item.eraseTx();
      items = [];
      await cleanupRuntime();
    });

    /** A check of a paper, and what it has found first. */
    async function finds(at: number, ...works: ReturnType<typeof work>[]) {
      const { libraryID, key } = papers[at];
      const { newWorks } = await runtime.recordCheck({
        ...{ paper: itemPath(papers[at]), seed: SEEDS[at], works },
        ...{ at: iso(f.files.time), totalCount: works.length, complete: true },
      });
      return { libraryID, key, workIds: newWorks };
    }

    /** As the end of an automatic check: its finds in all papers at once. */
    async function automaticCheck(...works: ReturnType<typeof work>[][]) {
      const targets = [];
      for (const [at, found] of works.entries())
        targets.push(await finds(at, ...found));
      notifyAutomaticNewCitations(
        targets.filter((each) => each.workIds.length),
      );
    }

    /** The 300 ms go by in which the finds are collected. The matching begins. */
    const collected = () => clock.pass(300);

    /** A notice, and the papers that its works cite, by their places in `papers`. */
    type Said = [line: string, ...papers: number[]];
    const FIRST: Said = [ONE, 0];
    const SECOND: Said = [ONE, 1];
    const THIRD: Said = [ONE, 2];

    /** These notices have come. A click on each opens a paper of its works: a case that
     * leaves works out has them in papers of their own. */
    async function assertSaid(...said: Said[]) {
      await assertNotice(...said.map(([line]) => line));
      for (; clicked < said.length; clicked++) {
        const [, ...of] = said[clicked];
        const keys = of.map(
          (at) => `${papers[at].libraryID}:${papers[at].key}`,
        );
        assert.include(keys, await opensOn(clicked), "of these papers");
      }
    }

    /** Silence proves nothing by itself: what a check finds next is announced, alone. */
    async function assertSpeaks(...before: Said[]) {
      f.files.time += MINUTE;
      notifyAutomaticNewCitations([await finds(2, work("W9"))]);
      await collected();
      await assertSaid(...before, THIRD);
      assert.deepEqual(await unread(2), ["W9"]);
    }

    /** As a page of the synchronization brings it. */
    const arrives = (batch: RecordBatch) => runtime.apply(batch);
    const later = (sequence: number) => ({ sequence, writer: LOW_WRITER });
    const corrected = (id: WorkId, date: string): RecordBatch => ({
      works: [
        {
          id,
          facts: {
            value: work(id, date).facts,
            stamp: later(Number.MAX_SAFE_INTEGER - 1),
          },
        },
      ],
    });
    /** What the hooks and the window hand on, for a paper and for all. */
    function toldOf(at: number) {
      const { libraryID, key } = papers[at];
      for (const targets of [[{ libraryID, key }], undefined])
        for (const kind of ["citations", "hosted-state"] as const)
          handleCitationNotificationStateChange({ kind, targets });
    }

    const mark = (item: Zotero.Item, id: WorkId, read: boolean) =>
      runtime.mark({ paper: itemPath(item), work: id, read });
    const unread = (at: number) => unreadOf(store, itemPath(papers[at]));
    /** For each paper. */
    const allUnread = () => Promise.all([0, 1].map(unread));

    it("counts what is news once, leaves out what is old or saved, and says how many papers it cites", async function () {
      await save(doiOf("W4"));
      await automaticCheck(
        [work("W1"), work("W2"), work("W3", OLD), work("W4")],
        [work("W1"), work("W5")],
        [work("W3", OLD), work("W4")],
      );
      await clock.pass(299);
      assert.isTrue(await matchSavedWorks());
      await assertNotice();
      await clock.pass(1);
      await assertSaid([
        "3 newly found citing works for 2 papers. Click to view.",
        ...[0, 1],
      ]);
      const title = notices("#zotero-progress-text-headline *").join(" ");
      assert.match(title, /newly found/i);
      assert.notMatch(title, /new citation/i);
      // The bell and the notice speak of the same works.
      assert.deepEqual(await unread(0), ["W1", "W2"]);
      assert.deepEqual(await unread(1), ["W1", "W5"]);
      assert.deepEqual(await unread(2), []);
    });

    it("says one work for one paper, and nothing when nothing is news", async function () {
      await save(doiOf("W3"));
      for (const found of [
        [work("W1", OLD)],
        [work("W1", OLD), work("W3")],
        [work("W1", OLD), work("W3"), work("W4", OLD)],
      ]) {
        await automaticCheck(found);
        await collected();
        assert.isTrue(await matchSavedWorks());
        await assertNotice();
        f.files.time += MINUTE;
      }
      await automaticCheck(
        [work("W1", OLD), work("W3"), work("W4", OLD), work("W5", OLD)],
        [work("W2")],
      );
      await collected();
      await assertSaid(SECOND);
    });

    it("measures the age by each paper when both found the work", async function () {
      // Its anniversary is 31 December: it counts by the first check, not by the second.
      const both = work("W1", "2025-01-01");
      f.files.time = Date.parse("2026-12-31T23:00:00.000Z");
      const first = await finds(0, both);
      f.files.time = Date.parse("2027-01-01T01:00:00.000Z");
      const second = await finds(1, both);
      notifyAutomaticNewCitations([second, first]);
      await collected();
      await assertSaid(FIRST);
      assert.deepEqual(await unread(1), []);
    });

    it("waits for a late reading of the library and leaves out what it shows to be saved", async function () {
      await save(doiOf("W1"));
      const scan = holdReading();
      await automaticCheck([work("W1")], [work("W2")]);
      await collected();
      await clock.pass(29_000);
      await assertNotice();
      scan.resolve();
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
    });

    // The works arrive when Zotero has told the change.
    for (const [what, change, found, marks] of [
      ["was removed", (item) => item.eraseTx(), ["W1"], []],
      [
        "was put into the trash",
        (item) => {
          item.deleted = true;
          return item.saveTx();
        },
        ["W1"],
        [],
      ],
      [
        "got another DOI",
        (item) => {
          item.setField("DOI", doiOf("W2"));
          return item.saveTx();
        },
        ["W1", "W2"],
        ["W2"],
      ],
      [
        "stays, and another is added",
        () => save(doiOf("W2")),
        ["W2", "W3"],
        ["W2"],
      ],
    ] as [
      string,
      (item: Zotero.Item) => Promise<unknown>,
      WorkId[],
      WorkId[],
    ][])
      it(`goes by the library as it is, not as it was: the item ${what}`, async function () {
        const item = await save(doiOf("W1"));
        assert.isTrue(await matchSavedWorks());
        await change(item);
        await automaticCheck(...found.map((id) => [work(id)]));
        await collected();
        assert.isTrue(await matchSavedWorks());
        const news = marks.includes(found[0]) ? SECOND : FIRST;
        await assertSaid(news);
        assert.deepEqual(await savedMarks(store), marks);
        assert.deepEqual(
          (await allUnread()).flat(),
          found.filter((id) => !marks.includes(id)),
        );
        await assertSpeaks(news);
      });

    // A limit would only lose reminders: what the notice says is decided at its end.
    for (const seconds of [29, 31, 600])
      it(`comes when the library is read after ${seconds} s, and leaves out what the user saved and read meanwhile`, async function () {
        const scan = holdReading();
        await automaticCheck(
          [work("W1"), work("W2")],
          [work("W3"), work("W4")],
        );
        await collected();
        await clock.pass((seconds - 1) * 1000);
        await save(doiOf("W1"));
        assert.isTrue(await mark(papers[0], "W2", true));
        assert.isTrue(await mark(papers[1], "W3", true));
        await clock.pass(1000);
        await assertNotice();
        scan.resolve();
        assert.isTrue(await matchSavedWorks());
        await assertSaid(SECOND);
        assert.deepEqual(await allUnread(), [[], ["W4"]]);
        await assertSpeaks(SECOND);
      });

    for (const seconds of [1, 60])
      it(`does not come when the library cannot be read, also not when it can be again after ${seconds} s, and the bell stays`, async function () {
        const failure = new Error("The library cannot be read (made up)");
        // Whoever tries again fails too.
        readingsGive(failure);
        const scan = holdReading();
        await automaticCheck([work("W1")]);
        await collected();
        scan.reject(failure);
        await clock.pass(seconds * 1000);
        await assertNotice();
        endReadings();
        assert.isTrue(await matchSavedWorks());
        await realDelay(500);
        await assertNotice();
        assert.deepEqual(await unread(0), ["W1"]);
        await assertSpeaks();
      });

    it("does not come when the first of two readings of one wait fails; what the second finds is marked", async function () {
      const { logError } = Zotero;
      Zotero.logError = (() => undefined) as typeof logError;
      try {
        const reading = holdReading();
        await automaticCheck([work("W1")], [work("W2")]);
        await collected();
        await reading.entered;
        await save(doiOf("W1"));
        const rest = matchSavedWorks();
        reading.reject(new Error("The library cannot be read (made up)"));
        assert.isFalse(await rest);
        await clock.pass(60_000);
        await assertNotice();
        assert.deepEqual(await savedMarks(store), ["W1"]);
        assert.deepEqual(await allUnread(), [[], ["W2"]]);
      } finally {
        Zotero.logError = logError;
      }
      await assertSpeaks();
    });

    // The index of all libraries, which the views use, stays unknown then.
    it("comes while Zotero cannot load a group, and leaves out what the user's own library holds", async function () {
      const { logError } = Zotero;
      Zotero.logError = (() => undefined) as typeof logError;
      const group = await brokenGroup();
      try {
        await save(doiOf("W1"));
        await automaticCheck([work("W1")], [work("W2")]);
        await collected();
        await assertNotice(ONE);
        assert.equal(trackerLibraryIndex().kind, "pending", "the case is met");
        assert.deepEqual(await allUnread(), [[], ["W2"]]);
      } finally {
        await group.eraseTx();
        Zotero.logError = logError;
      }
      await assertSaid(SECOND);
      await assertSpeaks(SECOND);
    });

    it("does not come when the matching fails, and the bell stays", async function () {
      const failure = new Error("The marks cannot be written (made up)");
      const { logError } = Zotero;
      const logged: unknown[] = [];
      Zotero.logError = ((error: unknown) => {
        logged.push(error);
      }) as typeof logError;
      const { markSaved } = runtime;
      try {
        await save(doiOf("W1"));
        runtime.markSaved = async () => {
          throw failure;
        };
        await automaticCheck([work("W1")], [work("W2")]);
        await collected();
        await eventually(() => logged.includes(failure), "the error is logged");
        await clock.pass(60_000);
        await assertNotice();
        assert.deepEqual(await allUnread(), [["W1"], ["W2"]]);
        runtime.markSaved = markSaved;
        await assertSpeaks();
      } finally {
        Zotero.logError = logError;
        runtime.markSaved = markSaved;
      }
    });

    for (const [when, matching] of [
      ["while the finds are collected", false],
      ["while they are matched", true],
    ] as const)
      for (const [what, read, said] of [
        ["leaves out what the user reads", ["W1"], [SECOND]],
        ["does not come when the user reads everything", ["W1", "W2"], []],
      ] as [string, WorkId[], Said[]][])
        it(`${what} ${when}`, async function () {
          const scan = holdReading();
          await automaticCheck([work("W1")], [work("W2")]);
          if (matching) await collected();
          else await clock.pass(290);
          for (const [at, id] of read.entries())
            await mark(papers[at], id, true);
          if (!matching) await clock.pass(10);
          scan.resolve();
          assert.isTrue(await matchSavedWorks());
          await assertSaid(...said);
          assert.deepEqual(
            (await allUnread()).flat(),
            ["W1", "W2"].filter((id) => !read.includes(id)),
          );
          await assertSpeaks(...said);
        });

    it("speaks of a saved work that the user sets to unread meanwhile, whose mark stays", async function () {
      const saved = [work("W1"), work("W2")];
      for (const { id } of saved) await save(doiOf(id));
      await automaticCheck(...saved.map((each) => [each]));
      assert.isTrue(await matchSavedWorks());
      assert.deepEqual(await savedMarks(store), ["W1", "W2"]);
      // A work that is not saved keeps the matching at its reading.
      await finds(2, work("W8"));
      const scan = holdReading();
      await collected();
      await assertNotice();
      await mark(papers[1], "W2", false);
      const { works } = await recordsOf(store);
      const marks = works!.map((each) => each.mark);
      assert.deepEqual(
        marks.map((each) => each?.value),
        [true, false, undefined],
      );
      scan.resolve();
      assert.isTrue(await matchSavedWorks());
      await assertSaid(SECOND);
      assert.deepEqual(
        (await recordsOf(store)).works!.map((each) => each.mark),
        marks,
      );
      assert.deepEqual(await unread(1), ["W2"]);
      await assertCounts(store);
      await assertSpeaks(SECOND);
    });

    /** W1 and W2 are found, and the matching comes to rest: the finds are looked up. */
    async function findsAtRest() {
      const scan = holdReading();
      await automaticCheck([work("W1")], [work("W2")]);
      await collected();
      const rest = matchSavedWorks();
      scan.resolve();
      assert.isTrue(await rest);
    }

    it("comes once when other things are written while the finds are looked up", async function () {
      await save(doiOf("W1"));
      await finds(2, work("W8"));
      await findsAtRest();
      // Each lands when the matching has come to rest, the last ones for the case that a
      // change has the matching and the look begin anew.
      for (const write of [
        () => mark(papers[2], "W8", true),
        () =>
          arrives({
            works: [
              { id: "W7", facts: { value: work("W7").facts, stamp: later(5) } },
            ],
          }),
        () => finds(2, work("W8")),
      ]) {
        const written = write();
        assert.isTrue(await matchSavedWorks());
        await written;
      }
      await clock.pass(1000);
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      await assertSpeaks(SECOND);
    });

    it("comes once when the library changes while the finds are looked up", async function () {
      await save(doiOf("W1"));
      await findsAtRest();
      const scan = holdReading();
      await save("10.1000/another");
      await scan.entered;
      await clock.pass(60_000);
      scan.resolve();
      assert.isTrue(await matchSavedWorks());
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      await assertSpeaks(SECOND);
    });

    // The library is read and at rest again when the finds arrive; the mark is not written.
    it("leaves out what the user saves while the finds are looked up, and comes once for the other", async function () {
      await automaticCheck([work("W1")], [work("W2")]);
      const look = runtime.citations.bind(runtime);
      const read = deferred();
      const handed = deferred();
      let looks = 0;
      runtime.citations = async (path) => {
        const cards = await look(path);
        if (!looks++) {
          read.resolve();
          await handed.promise;
        }
        return cards;
      };
      try {
        await collected();
        await read.promise;
        gate.shut();
        await save(doiOf("W1"));
        await gate.reached();
        handed.resolve();
        await clock.pass(1000);
        await assertNotice();
        gate.open();
        await assertSaid(SECOND);
      } finally {
        handed.resolve();
        runtime.citations = look;
      }
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      await assertSpeaks(SECOND);
    });

    // Who waits for the rest goes on one after the other: the save is told between them. So this
    // waits for what the notice waits for, and was there before it.
    it("leaves out what the user saves in the moment in which the matching comes to rest, and comes once for the other", async function () {
      await automaticCheck([work("W1")], [work("W2")]);
      const reading = holdReading();
      const saved = matchSavedWorksForNotice().then((rest) => {
        gate.shut();
        readingsGive(() => [doiOf("W1")]);
        void matchSavedWorks();
        return rest;
      });
      await reading.entered;
      await collected();
      reading.resolve();
      assert.isNumber(await saved);
      await gate.reached();
      await clock.pass(1000);
      await assertNotice();
      gate.open();
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      endReadings();
      await assertSpeaks(SECOND);
    });

    // Nothing is written by it, and it is over when the cards come: the bell alone shows them.
    it("does not come when a matching has failed while the finds were looked up", async function () {
      await automaticCheck([work("W1")]);
      const look = runtime.citations.bind(runtime);
      const read = deferred();
      const handed = deferred();
      let looks = 0;
      runtime.citations = async (path) => {
        const cards = await look(path);
        if (!looks++) {
          read.resolve();
          await handed.promise;
        }
        return cards;
      };
      const { logError } = Zotero;
      Zotero.logError = (() => undefined) as typeof logError;
      try {
        await collected();
        await read.promise;
        readingsGive(new Error("The library cannot be read (made up)"));
        await save(doiOf("W1"));
        assert.isFalse(await matchSavedWorks());
        handed.resolve();
        await clock.pass(1000);
        await assertNotice();
      } finally {
        handed.resolve();
        runtime.citations = look;
        Zotero.logError = logError;
        endReadings();
      }
      assert.isTrue(await matchSavedWorks());
      assert.deepEqual(await unread(0), []);
      await assertSpeaks();
    });

    it("comes for the unsaved work when a matching has failed while the finds were looked up and the next one succeeds", async function () {
      await automaticCheck([work("W1")], [work("W2")]);
      const look = runtime.citations.bind(runtime);
      const read = deferred();
      const handed = deferred();
      let looks = 0;
      runtime.citations = async (path) => {
        const cards = await look(path);
        if (!looks++) {
          read.resolve();
          await handed.promise;
        }
        return cards;
      };
      const { logError } = Zotero;
      Zotero.logError = (() => undefined) as typeof logError;
      try {
        await collected();
        await read.promise;
        readingsGive(new Error("The library cannot be read (made up)"));
        await save(doiOf("W1"));
        assert.isFalse(await matchSavedWorks());
        endReadings();
        handed.resolve();
        await clock.pass(1000);
        await assertSaid(SECOND);
      } finally {
        handed.resolve();
        runtime.citations = look;
        Zotero.logError = logError;
        endReadings();
      }
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      await assertSpeaks(SECOND);
    });

    it("leaves out what the user reads while the finds are looked up, and comes once for the other", async function () {
      await findsAtRest();
      assert.isTrue(await mark(papers[0], "W1", true));
      await clock.pass(1000);
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      await assertSpeaks(SECOND);
    });

    // Both in one paper, whose list is open. The window covers a notice of what it shows.
    for (const [what, filter, shown, said] of [
      ["comes when the open window shows the saved work", "in", "W1", [FIRST]],
      ["does not come when it shows the unsaved work", "not-in", "W2", []],
    ] as [string, string, WorkId, Said[]][])
      it(`${what} alone`, async function () {
        await save(doiOf("W1"));
        gate.shut();
        await automaticCheck([work("W1"), work("W2")]);
        await setPapersMonitored([papers[0]], true);
        await recordCitationCoverageSuccess(papers[0], SEEDS[0]);
        const window = await openCenter(papers[0], showCitationCenter);
        window.document.hasFocus = () => true;
        const control = window.document.querySelector<
          HTMLElement & { value: string }
        >("[data-center-filter]")!;
        control.value = `${filter}-library`;
        control.dispatchEvent(new window.Event("command", { bubbles: true }));
        const shows = () =>
          [
            ...window.document.querySelectorAll(
              "[data-citation-result-entry-id]",
            ),
          ]
            .filter((card) => visible(window, card))
            .map((card) =>
              card
                .getAttribute("data-citation-result-entry-id")!
                .split("/")
                .pop(),
            )
            .join();
        await eventually(() => shows() === shown, `it shows ${shown} alone`);
        await collected();
        await assertNotice();
        gate.open();
        assert.isTrue(await matchSavedWorks());
        await assertNotice(...said.map(([line]) => line));
        assert.equal(shows(), shown);
        disposeCitationCenter();
        await assertSpeaks(...said);
      });

    // The end of the 300 ms does not overtake the matching of what was just saved.
    it("leaves out what the user saves 10 ms before the finds are collected, however long its matching takes", async function () {
      gate.shut();
      await automaticCheck([work("W1")], [work("W2")]);
      await clock.pass(290);
      await save(doiOf("W1"));
      await gate.reached();
      await clock.pass(10);
      await clock.pass(20_000);
      await assertNotice();
      gate.open();
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
    });

    // W1 is matched before. The user saves W3 while W2 is matched, and W4 while W3 is. Each
    // time the marks are written, the library is being read again: the matching is not at
    // rest, and whoever waits for that waits on.
    for (const seconds of [9, 200])
      it(`leaves out what the user saves while the finds are matched, and again meanwhile; the unsaved one is announced once when all is matched, each time after ${seconds} s`, async function () {
        await save(doiOf("W1"));
        await automaticCheck(
          ["W1", "W2", "W3", "W4"].map((id) => work(id)),
          [work("W5")],
        );
        assert.isTrue(await matchSavedWorks());
        assert.deepEqual(await savedMarks(store), ["W1"], "matched before");
        gate.shut();
        await save(doiOf("W2"));
        await gate.reached();
        await collected();
        const rests: Promise<boolean>[] = [];
        let ended = 0;
        const wait = () =>
          rests.push(matchSavedWorks().finally(() => void ended++));
        wait();
        for (const id of ["W3", "W4"]) {
          const scan = holdReading();
          await save(doiOf(id));
          wait();
          await clock.pass(seconds * 1000);
          gate.open();
          await scan.entered;
          await assertNotice();
          assert.equal(ended, 0, `${id} is not matched yet`);
          gate.shut();
          scan.resolve();
          await gate.reached();
        }
        await clock.pass(seconds * 1000);
        await assertNotice();
        assert.equal(ended, 0, "the last marks are not written yet");
        gate.open();
        for (const rest of rests) assert.isTrue(await rest);
        await assertSaid(SECOND);
        assert.deepEqual(await savedMarks(store), ["W1", "W2", "W3", "W4"]);
        assert.deepEqual(await allUnread(), [[], ["W5"]]);
        await assertSpeaks(SECOND);
      });

    it("says what another check has found before the matching is at rest, and the library that changed meanwhile", async function () {
      const scan = holdReading();
      await automaticCheck([work("W1"), work("W2")]);
      await collected();
      f.files.time += MINUTE;
      await automaticCheck([work("W1"), work("W2")], [work("W3"), work("W4")]);
      // The reading under way does not hold it: Zotero's notice asks for the next one.
      await save(doiOf("W4"));
      await collected();
      await assertNotice();
      scan.resolve();
      await assertSaid([
        "3 newly found citing works for 2 papers. Click to view.",
        ...[0, 1],
      ]);
      assert.deepEqual(await unread(0), ["W1", "W2"]);
      assert.deepEqual(await unread(1), ["W3"]);
    });

    it("says once what another check finds while the matching ends", async function () {
      const scan = holdReading();
      await automaticCheck([work("W1"), work("W2")]);
      await collected();
      f.files.time += MINUTE;
      await automaticCheck([work("W1"), work("W2")], [work("W3")]);
      await clock.pass(200);
      scan.resolve();
      await eventually(() => notices().length > 0, "a notice comes");
      await clock.pass(300);
      // Not collected yet at that rest, it may come with these or after them.
      if (notices()[0].startsWith("3 "))
        await assertSaid([
          "3 newly found citing works for 2 papers. Click to view.",
          ...[0, 1],
        ]);
      else
        await assertSaid(
          ["2 newly found citing works for 1 paper. Click to view.", 0],
          SECOND,
        );
    });

    it("says nothing of what a synchronization brings while the program runs", async function () {
      const path = itemPath(papers[0]);
      await save(doiOf("W3"));
      for (const [at, id] of ["W1", "W2", "W3"].entries()) {
        await arrives({
          relationships: [
            {
              ...{ paper: path, work: id, alert: at === 1 },
              firstSeen: iso(f.files.time + at),
            },
          ],
          works: [
            { id, facts: { value: work(id).facts, stamp: later(5 + at) } },
          ],
        });
        toldOf(0);
      }
      assert.isTrue(await matchSavedWorks());
      assert.deepEqual(await unread(0), ["W1", "W2"], "the bell says it");
      toldOf(0);
      await clock.pass(60_000);
      await assertNotice();
      // Nor does it come with the next notice.
      await assertSpeaks();
    });

    // A date that is corrected, or an earlier first find, changes the bell quietly.
    it("says nothing when a date is corrected or an earlier first find arrives", async function () {
      const almost = "2025-10-01";
      await automaticCheck([work("W1", OLD), work("W3", almost)], [work("W2")]);
      await collected();
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W2"]]);
      for (const [batch, expected] of [
        [corrected("W1", RECENT), [["W1"], ["W2"]]],
        [corrected("W2", OLD), [["W1"], []]],
        [
          {
            relationships: [
              {
                ...{ paper: itemPath(papers[0]), work: "W3", alert: true },
                firstSeen: "2026-03-01T00:00:00.000Z",
              },
            ],
          },
          [["W1", "W3"], []],
        ],
      ] as [RecordBatch, WorkId[][]][]) {
        await arrives(batch);
        for (const at of [0, 1]) toldOf(at);
        assert.deepEqual(await allUnread(), expected);
        assert.isTrue(await matchSavedWorks());
        await clock.pass(60_000);
        await assertSaid(SECOND);
      }
      await assertCounts(store);
      await assertSpeaks(SECOND);
    });

    it("goes by the date as it is when the notice comes", async function () {
      const scan = holdReading();
      await automaticCheck([work("W1", OLD), work("W2")], [work("W3")]);
      await clock.pass(290);
      await arrives(corrected("W2", OLD));
      await clock.pass(10);
      scan.resolve();
      await assertSaid(SECOND);
      assert.deepEqual(await allUnread(), [[], ["W3"]]);
    });

    // What the comparison of snapshots did beside the notice, which stays.
    it("drops the latest unread citation of the item menu when the hosted state has changed", async function () {
      await automaticCheck([work("W1")]);
      await recordCitationCoverageSuccess(papers[0], SEEDS[0]);
      const latest = () => getPaperUnreadCitationAction(papers[0]);
      let arrived = false;
      getPaperUnreadCitationAction(papers[0], () => (arrived = true));
      await eventually(() => arrived, "the menu has read it");
      handleCitationNotificationStateChange({ kind: "citations" });
      assert.equal(latest()?.latestAvailability, "current");
      handleCitationNotificationStateChange({ kind: "hosted-state" });
      assert.equal(latest()?.latestAvailability, "unavailable");
      assert.equal(latest()?.unreadCount, 1);
    });

    it("does not come after the end of the plugin", async function () {
      const scan = holdReading();
      await automaticCheck([work("W1")]);
      await collected();
      disposeCitationNotifications();
      scan.resolve();
      assert.isTrue(await matchSavedWorks());
      await clock.pass(60_000);
      await assertNotice();
      initializeCitationNotifications();
      await assertSpeaks();
    });

    // A pass that is under way hands on its finds when it has been stopped.
    it("does not come when finds are handed over after the end of the plugin", async function () {
      const found = await finds(0, work("W1"));
      disposeCitationNotifications();
      notifyAutomaticNewCitations([found]);
      await clock.pass(60_000);
      await assertNotice();
      initializeCitationNotifications();
      await assertSpeaks();
    });

    it("does not come when the plugin ends before what was written is published", async function () {
      await automaticCheck([work("W1")]);
      const { projection } = runtime;
      const { summaries } = projection;
      let asked = 0;
      projection.summaries = () => {
        asked++;
        return { kind: "pending" };
      };
      try {
        await collected();
        await eventually(() => asked > 0, "it is asked for");
        await clock.pass(1000);
        disposeCitationNotifications();
      } finally {
        projection.summaries = summaries;
      }
      await finds(1, work("W2"));
      await clock.pass(60_000);
      await assertNotice();
      initializeCitationNotifications();
      await assertSpeaks();
    });

    it("leaves the library alone after the end of the plugin, also when the reading under way fails and another was asked for", async function () {
      const { logError } = Zotero;
      Zotero.logError = (() => undefined) as typeof logError;
      try {
        const reading = holdReading();
        await automaticCheck([work("W1")]);
        await collected();
        await reading.entered;
        await save(doiOf("W1"));
        const readings = countReadings();
        disposeCitationNotifications();
        disposeSavedWorks();
        reading.reject(new Error("The library cannot be read (made up)"));
        await clock.pass(60_000);
        await save(doiOf("W2"));
        await assertNotice();
        assert.equal(readings.count, 0, "nobody reads it again");
        assert.deepEqual(await savedMarks(store), []);
      } finally {
        Zotero.logError = logError;
      }
    });
  });

  // The whole way from the answer of OpenAlex.
  describe("after passes of the automatic check", function () {
    const DAY = 86_400_000;
    const PAPER_DOI = "10.1177/016146811011200307";
    const SEED = "W103451013";
    let library: ReturnType<typeof fakeLibrary>;
    let getAsync: typeof Zotero.Items.getAsync;
    let endService: (() => void) | undefined;
    let store: TrackerStore;
    let f: Fixture;
    let answer: Parameters<typeof fakeCitingService>[1];
    const clock = new Clock();
    const ago = (days: number) =>
      new Date(clock.time - days * DAY).toISOString();

    beforeEach(function () {
      beginNotices();
      library = fakeLibrary();
      ({ getAsync } = Zotero.Items);
    });

    afterEach(async function () {
      clock.restore();
      await stopAutomaticCitationChecks();
      endService?.();
      endService = undefined;
      endNotices();
      await cleanupRuntime();
      endReadings();
      Zotero.Items.getAsync = getAsync;
      library.restore();
    });

    /** A substitute for the library. */
    function libraryHolds(...items: Zotero.Item[]) {
      library.items.splice(0, library.items.length, ...items);
      Zotero.Items.getAll = (async () =>
        items.map(({ id }) => id)) as unknown as typeof Zotero.Items.getAll;
      Zotero.Items.getAsync = (async (ids: number[]) =>
        items.filter(({ id }) =>
          ids.includes(id),
        )) as typeof Zotero.Items.getAsync;
      endReadings();
      readingsGive(() => items.map((item) => String(item.getField("DOI"))));
    }

    /** The program at a time, with a paper whose citations have been checked before. */
    async function start(
      time: number,
      paper: { doi: string; seed: WorkId; since: number; read: WorkId[] },
      saved: string[],
      /** B is watched too. */
      both = false,
    ) {
      clock.time = time;
      const ref = { libraryID: 1, key: a.key };
      const other = { libraryID: 1, key: b.key };
      f = await fixture(
        records({
          papers: [
            { ...ref, addedAt: ago(paper.since) },
            ...(both ? [{ ...other, addedAt: ago(paper.since) }] : []),
          ],
          histories: [
            {
              ...{ ...ref, seed: paper.seed, read: paper.read, unread: [] },
              ...{ start: ago(paper.since), check: ago(3) },
            },
            ...(both
              ? [
                  {
                    ...{ ...other, seed: "W9002", read: [], unread: [] },
                    ...{ start: ago(paper.since), check: ago(3) },
                  },
                ]
              : []),
          ],
          coverage: [
            { ...ref, ...supported(paper.doi, paper.seed, ago(3)) },
            ...(both
              ? [{ ...other, ...supported(b.doi, "W9002", ago(3)) }]
              : []),
          ],
        }),
      );
      // The paper, and the works that are saved.
      libraryHolds(
        fakeItem({ ...a, doi: paper.doi }),
        ...(both ? [fakeItem(b)] : []),
        ...saved.map((doi, at) =>
          Object.assign(
            fakeItem({ ...a, key: `SAVED${111 * (at + 1)}`, doi }),
            { id: 201 + at },
          ),
        ),
      );
      library.prefs.set(`${config.prefsPrefix}.checkMode`, "automatic");
      endService = await fakeCitingService(f, (...asked) => answer(...asked));
      f.files.time = time;
      f.environment.onStoreOpened = (opening) => {
        store = opening;
      };
      const runtime = await running(f);
      startNotices();
      invalidateEffectiveMonitoringIndex();
      clock.install(250);
      return runtime;
    }

    /** A pass of the check, and the time in which its finds are collected. */
    async function pass(
      before?: () => Promise<unknown>,
      ends = { checked: 1, failures: 0 },
    ) {
      let summary: unknown;
      const run = runAutomaticCitationCheck(true).then(
        (value) => (summary = value),
      );
      for (let tries = 0; !summary && tries < 200; tries++)
        await clock.pass(250);
      assert.include(await run, ends);
      await before?.();
      await clock.pass(300);
      assert.isTrue(await matchSavedWorks());
    }

    const outcomes = async () =>
      Object.fromEntries(
        (await store.citations(PAPER_A)).map((card) => [
          card.work,
          card.setAside ?? card.unread,
        ]),
      );

    // Stand-ins for the service: it cannot be asked to find a work only at the next
    // pass, to lose one and find it again, or to know one that is 30 days old today.
    it("speaks of a first find alone: not of what is old, saved or comes back", async function () {
      const paper = { doi: a.doi, seed: "W9001", since: 900, read: ["W1"] };
      await start(Date.now(), paper, [doiOf("W4"), doiOf("W6")]);
      const old = ["W3", "W7", "W9"];
      const news = "1 newly found citing work for 1 paper. Click to view.";
      const expected: string[] = [];
      for (const [found, speaks] of [
        [["W1", "W2", "W3", "W4"], true],
        [["W1"], false],
        [["W1", "W2", "W3", "W4"], false],
        // New finds that are all saved, all old, or both.
        [["W1", "W2", "W3", "W4", "W6"], false],
        [["W1", "W2", "W3", "W4", "W6", "W7"], false],
        [["W1", "W2", "W3", "W4", "W6", "W7", "W8", "W9"], true],
      ] as [WorkId[], boolean][]) {
        const facts = found.map((id) =>
          work(id, ago(old.includes(id) ? 800 : 30).slice(0, 10)),
        );
        answer = () => facts.map((each) => citingWork(each.id, each.facts));
        f.files.time = clock.time;
        await pass();
        if (speaks) expected.push(news);
        await assertNotice(...expected);
        clock.time += DAY;
      }
      assert.deepEqual(await outcomes(), {
        ...{ W1: false, W2: true, W3: "old", W4: "saved" },
        ...{ W6: "saved", W7: "old", W8: true, W9: "old" },
      });
    });

    // W4 and W6 are in the library and have their marks before this paper finds them. The
    // user sets W4 to unread when the check has just stored it.
    it("speaks of a saved work that the user sets to unread before the finds are collected, from the check on", async function () {
      const paper = { doi: a.doi, seed: "W9001", since: 900, read: ["W1"] };
      const runtime = await start(Date.now(), paper, [
        doiOf("W4"),
        doiOf("W6"),
      ]);
      await runtime.apply({
        papers: [{ path: PAPER_B, seed: "W9002", startedAt: ago(100) }],
        relationships: ["W4", "W6"].map((id) => ({
          ...{ paper: PAPER_B, work: id, alert: false, firstSeen: ago(100) },
        })),
        works: ["W4", "W6"].map((id) => ({
          id,
          facts: {
            value: work(id, ago(30).slice(0, 10)).facts,
            stamp: { sequence: 5, writer: LOW_WRITER },
          },
        })),
      });
      assert.isTrue(await matchSavedWorks());
      assert.deepEqual(
        (await recordsOf(store))
          .works!.filter(({ id }) => id === "W4" || id === "W6")
          .map(({ mark }) => mark),
        [SAVED, SAVED],
      );
      answer = () =>
        ["W1", "W4", "W6"].map((id) =>
          citingWork(id, work(id, ago(30).slice(0, 10)).facts),
        );
      f.files.time = clock.time;
      await pass(async () => {
        assert.deepEqual(await outcomes(), {
          ...{ W1: false, W4: "saved", W6: "saved" },
        });
        const click = { paper: PAPER_A, work: "W4", read: false };
        assert.isTrue(await runtime.mark(click));
      });
      await assertNotice(ONE);
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W4"]);
    });

    // The user changes the interval while the pass waits for the time of its next request.
    it("comes when the check begins anew after it has found something", async function () {
      const paper = { doi: a.doi, seed: "W9001", since: 900, read: ["W1"] };
      await start(Date.now(), paper, []);
      answer = () =>
        ["W1", "W2"].map((id) =>
          citingWork(id, work(id, ago(30).slice(0, 10)).facts),
        );
      f.files.time = clock.time;
      let ended = false;
      const run = runAutomaticCitationCheck(true).finally(
        () => void (ended = true),
      );
      for (let tries = 0; !(await outcomes()).W2 && tries < 200; tries++)
        await clock.pass(10);
      assert.isFalse(ended, "the case is met: the pass is under way");
      restartAutomaticCitationChecks();
      for (let tries = 0; !ended && tries < 200; tries++) await clock.pass(10);
      await run;
      await clock.pass(300);
      assert.isTrue(await matchSavedWorks());
      await assertNotice(ONE);
      assert.deepEqual(await unreadOf(store, PAPER_A), ["W2"]);
    });

    it("shows the warning of a pass beside finds of which none is news", async function () {
      const paper = { doi: a.doi, seed: "W9001", since: 900, read: ["W1"] };
      await start(Date.now(), paper, [], true);
      answer = (seed) => {
        if (seed === "W9002")
          throw Object.assign(new Error("Not found (made up)"), {
            status: 404,
          });
        return [
          citingWork("W1", work("W1", ago(30).slice(0, 10)).facts),
          citingWork("W3", work("W3", ago(800).slice(0, 10)).facts),
        ];
      };
      f.files.time = clock.time;
      await pass(undefined, { checked: 1, failures: 1 });
      await assertNotice(
        "Automatic check complete · 1 checked · 0 new citations · 1 failed",
      );
      assert.deepEqual(await outcomes(), { W1: false, W3: "old" });
    });

    // The files of the published 0.26.0, with a citation that it has announced already.
    it("says nothing at the update, and afterwards what is found first", async function () {
      const { files, expected } = await published();
      f = await emptyFixture();
      await writeFiles(f.files.directory, files);
      clock.time = f.files.time = expected.time + MINUTE;
      f.environment.onStoreOpened = (opening) => {
        store = opening;
      };
      libraryHolds(fakeItem(a), fakeItem(b));
      clock.install(250);
      const runtime = await running(f);
      startNotices();
      invalidateEffectiveMonitoringIndex();
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W5"], "of 0.26.0");
      const ref = { libraryID: b.libraryID, key: b.key };
      const tell = () => {
        for (const targets of [[ref], undefined])
          for (const kind of ["citations", "hosted-state"] as const)
            handleCitationNotificationStateChange({ kind, targets });
      };
      assert.isTrue(await matchSavedWorks());
      tell();
      await clock.pass(300);
      assert.isTrue(await matchSavedWorks());
      tell();
      await clock.pass(60_000);
      await assertNotice();
      f.files.time = clock.time;
      const { newWorks } = await runtime.recordCheck({
        ...{ paper: PAPER_B, seed: "W9002", at: iso(clock.time) },
        ...{ totalCount: 3, complete: true },
        works: [{ id: "W1" }, { id: "W5" }, work("W8")],
      });
      assert.deepEqual(newWorks, ["W8"]);
      notifyAutomaticNewCitations([{ ...ref, workIds: newWorks }]);
      await clock.pass(300);
      await assertNotice(ONE);
      assert.deepEqual(await unreadOf(store, PAPER_B), ["W5", "W8"]);
    });

    // The reply of OpenAlex on 2026-12-29 to the plugin's own request for the works
    // that cite W103451013 (10.1177/016146811011200307), as it came but for its
    // `meta.notice`: 58 works on one page, 26 dated 1 January, 25 without a DOI, one
    // without a date. The day of the check is chosen, so that the ages differ.
    const CHAPTERS = [
      ...["W4317372043", "W4317372063", "W4317372071", "W4317372079"],
      ...["W4317372081", "W4317372086", "W4317372247", "W4317372267"],
      "W4317372276",
    ];
    const SAVED_WORK = "W4401175166"; // 2024-07-31
    for (const [today, unread, old] of [
      [
        // One day before the year of a work of "2022-01-01" is over.
        "2023-12-30",
        [
          ...["W2106420480", "W4390941184", "W4403260482", "W7206178138"],
          ...CHAPTERS,
        ],
        ["W4293054404"],
      ],
      [
        "2024-10-20",
        ["W2106420480", "W4403260482"],
        ["W4293054404", "W4390941184", "W7206178138", ...CHAPTERS],
      ],
      [
        "2026-12-29", // the undated one alone
        ["W2106420480"],
        [
          ...["W4293054404", "W4390941184", "W4403260482", "W7206178138"],
          ...CHAPTERS,
        ],
      ],
    ] as [string, WorkId[], WorkId[]][])
      it(`takes a recorded reply of OpenAlex the whole way on ${today}`, async function () {
        const works = recorded.results.map((each) => ({
          id: each.id.replace("https://openalex.org/", "") as WorkId,
          date: each.publication_date,
          doi: each.doi?.replace("https://doi.org/", "") ?? null,
        }));
        const known = works.filter(({ date }) => date && date < "2022");
        assert.lengthOf(works, 58);
        assert.lengthOf(known, 43);
        const paper = { doi: PAPER_DOI, seed: SEED, since: 200 };
        await start(
          Date.parse(`${today}T10:00:00.000Z`),
          { ...paper, read: known.map(({ id }) => id) },
          [works.find(({ id }) => id === SAVED_WORK)!.doi!],
        );
        answer = () => recorded;
        await pass();
        const count = unread.length;
        await assertNotice(
          `${count} newly found citing ${count === 1 ? "work" : "works"} for 1 paper. Click to view.`,
        );
        assert.deepEqual(await outcomes(), {
          ...Object.fromEntries(known.map(({ id }) => [id, false])),
          ...Object.fromEntries(unread.map((id) => [id, true])),
          ...Object.fromEntries(old.map((id) => [id, "old"])),
          [SAVED_WORK]: "saved",
        });
        await assertCounts(store);
        const byId = (first: { id: string }, second: { id: string }) =>
          first.id < second.id ? -1 : 1;
        assert.deepEqual(
          (await store.citations(PAPER_A))
            .map(({ work, facts }) => ({
              id: work,
              date: facts?.publicationDate ?? null,
              doi: facts?.doi ?? null,
            }))
            .sort(byId),
          works.sort(byId),
        );
        // The same reply again brings nothing.
        await pass();
        assert.lengthOf(notices(), 1);
      });
  });
});
