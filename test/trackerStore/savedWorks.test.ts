/**
 * The program marks a work that the user has in the own library, and only then. Items,
 * groups, trash and the store are the real ones. Held are the reading of the own library
 * and the writing of the marks; looked at are the marks, the log, the outbox and
 * the end of the public wait. What the matching has to do with the notice, an item that
 * was there among it: newsNotice.test.ts.
 */
import { assert } from "chai";
import {
  disposeSavedWorks,
  initializeSavedWorks,
  matchSavedWorks,
} from "../../src/modules/savedWorks";
import type {
  RecordBatch,
  TrackerStore,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { trackerLibraryIndex } from "../../src/modules/trackerStoreAccess";
import {
  JOURNAL,
  LOW_WRITER,
  MINUTE,
  PAPER_A,
  SAVED,
  START,
  assertCounts,
  check,
  iso,
  linkAcknowledged,
  pendingOf,
  readLog,
  recordsOf,
} from "../trackerStoreFixtures";
import {
  cleanupRuntime,
  deferred,
  emptyFixture,
  running,
  until,
  type Fixture,
} from "./fixtures";
import {
  brokenGroup,
  countReadings,
  endReadings,
  holdReading,
  markGate,
  newGroup,
  readingsGive,
  savedMarks,
} from "./savedFixture";

const doiOf = (work: WorkId) => `10.1000/saved.${work.toLowerCase()}`;
const stamp = { sequence: 5, writer: LOW_WRITER };

/** Works with these DOIs that the paper found after its start. */
const foundWorks = (dois: Record<WorkId, string | null>): RecordBatch => ({
  papers: [{ path: PAPER_A, seed: "W9001", startedAt: iso(START) }],
  relationships: Object.keys(dois).map((work) => ({
    ...{ paper: PAPER_A, work, alert: false },
    firstSeen: iso(START + MINUTE),
  })),
  works: Object.entries(dois).map(([id, doi]) => ({
    id,
    facts: { value: { ...JOURNAL, title: `Work ${id}`, doi }, stamp },
  })),
});

describe("works in the user's library", function () {
  this.timeout(60_000);
  let f: Fixture;
  let store: TrackerStore;
  let runtime: TrackerRuntime;
  let items: Zotero.Item[] = [];
  let groups: Zotero.Group[] = [];

  beforeEach(async function () {
    f = await emptyFixture();
    f.environment.onStoreOpened = (opened) => {
      store = opened;
    };
    runtime = await running(f);
  });

  afterEach(async function () {
    disposeSavedWorks();
    endReadings();
    for (const item of items)
      if (Zotero.Items.exists(item.id)) await item.eraseTx();
    for (const group of groups) await group.eraseTx();
    items = [];
    groups = [];
    await cleanupRuntime();
  });

  function newItem(DOI: string, libraryID = Zotero.Libraries.userLibraryID) {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = libraryID;
    item.setField("title", `Saved ${DOI}`);
    if (DOI) item.setField("DOI", DOI);
    items.push(item);
    return item;
  }

  async function save(DOI: string, libraryID?: number): Promise<Zotero.Item> {
    const item = newItem(DOI, libraryID);
    await item.saveTx();
    return item;
  }

  async function assertMarked(works: WorkId[], what: string): Promise<void> {
    assert.deepEqual(await savedMarks(store), [...works].sort(), what);
    await assertCounts(store);
  }

  /** Waits for what a run does that nobody asked for here. */
  async function untilMarked(works: WorkId[], what: string): Promise<void> {
    const end = Date.now() + 10_000;
    while ((await savedMarks(store)).length < works.length && Date.now() < end)
      await Zotero.Promise.delay(20);
    await assertMarked(works, what);
  }

  it("marks what the user's own library holds, before the check or after it, in any spelling of the DOI", async function () {
    await save("https://doi.org/10.1000/SAVED.w1");
    await save("");
    await runtime.apply(
      foundWorks({
        W1: "10.1000/Saved.W1",
        W2: doiOf("W2"),
        W3: null,
        W4: doiOf("W4"),
      }),
    );
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W1"], "saved before");
    await save(`doi:${doiOf("W2").toUpperCase()}`);
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W1", "W2"], "saved afterwards");
  });

  it("does not take a group or the trash for the user's own library", async function () {
    const group = await newGroup();
    groups.push(group);
    await save(doiOf("W1"), group.libraryID);
    await save(doiOf("W3"));
    const trashed = await save(doiOf("W2"));
    trashed.deleted = true;
    await trashed.saveTx();
    await runtime.apply(
      foundWorks({ W1: doiOf("W1"), W2: doiOf("W2"), W3: doiOf("W3") }),
    );
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W3"], "only in a group, only in the trash");
    trashed.deleted = false;
    await trashed.saveTx();
    await save(doiOf("W1"));
    assert.isTrue(await matchSavedWorks());
    await assertMarked(
      ["W1", "W2", "W3"],
      "restored, and saved beside the group",
    );
  });

  it("keeps the mark when the item is changed, removed or restored, and writes nothing again", async function () {
    const changed = await save(doiOf("W1"));
    const binned = await save(doiOf("W2"));
    const removed = await save(doiOf("W3"));
    const works = ["W1", "W2", "W3"];
    await runtime.apply(
      foundWorks(Object.fromEntries(works.map((id) => [id, doiOf(id)]))),
    );
    await linkAcknowledged(store);
    initializeSavedWorks();
    await matchSavedWorks();
    await assertMarked(works, "matched");
    const written = async () => [
      (await readLog(f.files)).entries.length,
      (await pendingOf(store)).length,
    ];
    const before = await written();

    changed.setField("DOI", "10.1000/another");
    await changed.saveTx();
    binned.deleted = true;
    await binned.saveTx();
    await removed.eraseTx();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(works, "gone");
    binned.deleted = false;
    await binned.saveTx();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(works, "restored");
    // A correction by OpenAlex after the match changes nothing either.
    await store.apply({
      works: [
        {
          id: "W1",
          facts: {
            value: { ...JOURNAL, doi: "10.1000/corrected" },
            stamp: { ...stamp, sequence: 6 },
          },
        },
      ],
    });
    assert.isTrue(await matchSavedWorks());
    await assertMarked(works, "another DOI in the store");
    assert.deepEqual(await written(), before);
    // The next work is written.
    await runtime.apply(foundWorks({ W4: doiOf("W2") }));
    assert.isTrue(await matchSavedWorks());
    await assertMarked([...works, "W4"], "another work");
    assert.deepEqual(
      await written(),
      before.map((count) => count + 1),
    );
  });

  it("leaves out what the user marked and what got another DOI between the match and the writing", async function () {
    const works = ["W1", "W2", "W3", "W4"];
    for (const work of works) await save(doiOf(work));
    await runtime.apply(
      foundWorks(Object.fromEntries(works.map((id) => [id, doiOf(id)]))),
    );
    await linkAcknowledged(store);
    const gate = markGate(runtime);
    try {
      gate.shut();
      initializeSavedWorks();
      await gate.reached();
      const click = { paper: PAPER_A, work: "W1" };
      await runtime.mark({ ...click, read: true });
      await runtime.mark({ ...click, read: false });
      await runtime.mark({ ...click, work: "W4", read: true });
      await runtime.apply({
        works: [
          {
            id: "W2",
            facts: {
              value: { ...JOURNAL, doi: "10.1000/corrected" },
              stamp: { ...stamp, sequence: 6 },
            },
          },
        ],
      });
      const before = (await recordsOf(store)).works!;
      assert.deepEqual(
        before.map(({ mark }) => mark?.value),
        [false, undefined, undefined, true],
      );
      const { entries } = await readLog(f.files);
      const waiting = await pendingOf(store);
      gate.open();
      assert.isTrue(await matchSavedWorks());
      // The marks of the user with their stamps, and one new mark.
      const row = { id: "W3", mark: SAVED };
      assert.deepEqual(
        (await recordsOf(store)).works,
        before.map((one) => (one.id === "W3" ? { ...one, ...row } : one)),
      );
      for (const written of [
        (await readLog(f.files)).entries.slice(entries.length),
        (await pendingOf(store)).slice(waiting.length),
      ])
        assert.deepEqual(
          written.map(({ batch }) => batch?.works),
          [[row]],
        );
      await assertCounts(store);
    } finally {
      gate.end();
    }
  });

  it("marks many items of one import", async function () {
    const works = Array.from({ length: 120 }, (_, at) => `W${1000 + at}`);
    await runtime.apply(
      foundWorks(Object.fromEntries(works.map((id) => [id, doiOf(id)]))),
    );
    initializeSavedWorks();
    await Zotero.DB.executeTransaction(async () => {
      for (const work of works.slice(1)) await newItem(doiOf(work)).save();
    });
    await untilMarked(works.slice(1), "the whole import");
  });

  // The same with changes of the library, and what a notice makes of it: newsNotice.test.ts.
  it("is not at rest before what a synchronization brings meanwhile is matched too", async function () {
    for (const work of ["W1", "W2", "W3"]) await save(doiOf(work));
    await runtime.apply(foundWorks({ W1: doiOf("W1") }));
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W1"], "matched before");
    const gate = markGate(runtime);
    try {
      gate.shut();
      await runtime.apply(foundWorks({ W2: doiOf("W2") }));
      let ended = false;
      const rest = matchSavedWorks().finally(() => (ended = true));
      await gate.reached();
      await runtime.apply(foundWorks({ W3: doiOf("W3"), W4: doiOf("W4") }));
      const reading = holdReading();
      gate.open();
      await reading.entered;
      await Zotero.Promise.delay(500);
      assert.isFalse(ended, "while the library is read");
      reading.resolve();
      assert.isTrue(await rest);
      await assertMarked(["W1", "W2", "W3"], "at rest");
    } finally {
      gate.end();
    }
  });

  // The library is asked when the work is there, not when the matching is asked for.
  for (const [what, change] of [
    ["is removed", (item) => item.eraseTx()],
    [
      "gets another DOI",
      (item) => {
        item.setField("DOI", "10.1000/another");
        return item.saveTx();
      },
    ],
  ] as [string, (item: Zotero.Item) => Promise<unknown>][])
    it(`does not mark a work that arrives when its item is gone: the item ${what} after the matching was asked for`, async function () {
      const item = await save(doiOf("W1"));
      await save(doiOf("W2"));
      initializeSavedWorks();
      assert.isTrue(await matchSavedWorks());
      const { apply } = store;
      const release = deferred();
      store.apply = async (...page) => {
        await release.promise;
        return apply.apply(store, page);
      };
      try {
        const arrival = runtime.apply(
          foundWorks({ W1: doiOf("W1"), W2: doiOf("W2") }),
        );
        const rest = matchSavedWorks();
        await change(item);
        release.resolve();
        await arrival;
        assert.isTrue(await rest);
        assert.isTrue(await matchSavedWorks());
        await assertMarked(["W2"], "the other one alone");
      } finally {
        store.apply = apply;
        release.resolve();
      }
    });

  it("marks nothing when the library cannot be read, and goes on with the next change of it", async function () {
    await save(doiOf("W1"));
    await runtime.apply(foundWorks({ W1: doiOf("W1") }));
    const { logError } = Zotero;
    const failure = new Error("The library cannot be read (made up)");
    const logged: unknown[] = [];
    Zotero.logError = ((error: unknown) => {
      logged.push(error);
    }) as typeof logError;
    try {
      readingsGive(failure);
      initializeSavedWorks();
      assert.isFalse(await matchSavedWorks());
      assert.include(logged, failure);
    } finally {
      Zotero.logError = logError;
    }
    await assertMarked([], "not read");
    endReadings();
    await save("10.1000/another");
    await untilMarked(["W1"], "read again");
  });

  it("marks nothing any more when the plugin has ended before the library answers", async function () {
    await save(doiOf("W1"));
    await runtime.apply(foundWorks({ W1: doiOf("W1") }));
    const reading = holdReading();
    initializeSavedWorks();
    const rest = matchSavedWorks();
    await reading.entered;
    disposeSavedWorks();
    reading.resolve();
    assert.isFalse(await rest);
    await assertMarked([], "after the end");
  });

  it("reads the library no more when the plugin has ended while an import kept it waiting", async function () {
    await save(doiOf("W1"));
    await runtime.apply(foundWorks({ W1: doiOf("W1") }));
    const begun = deferred();
    const release = deferred();
    const taken = Zotero.DB.executeTransaction(async () => {
      begun.resolve();
      await release.promise;
    });
    await begun.promise;
    const readings = countReadings();
    initializeSavedWorks();
    const rest = matchSavedWorks();
    await Zotero.Promise.delay(300);
    disposeSavedWorks();
    release.resolve();
    await taken;
    assert.isFalse(await rest);
    assert.equal(readings.count, 0);
    await assertMarked([], "after the end");
  });

  // Nobody asks for the matching here: Zotero tells the change.
  it("marks by itself when an item gets the DOI, comes back from the trash or cannot be told", async function () {
    const item = await save("10.1000/another");
    const trashed = await save(doiOf("W2"));
    trashed.deleted = true;
    await trashed.saveTx();
    await runtime.apply(foundWorks({ W1: doiOf("W1"), W2: doiOf("W2") }));
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked([], "neither is there");
    item.setField("DOI", doiOf("W1"));
    await item.saveTx();
    await untilMarked(["W1"], "it has the DOI");
    trashed.deleted = false;
    await trashed.saveTx();
    await untilMarked(["W1", "W2"], "restored");

    disposeSavedWorks();
    await save(doiOf("W3"));
    await runtime.apply(foundWorks({ W3: doiOf("W3") }));
    const { logError } = Zotero;
    Zotero.logError = (() => undefined) as typeof logError;
    try {
      readingsGive(new Error("The library cannot be read (made up)"));
      initializeSavedWorks();
      assert.isFalse(await matchSavedWorks());
    } finally {
      Zotero.logError = logError;
      endReadings();
    }
    await assertMarked(["W1", "W2"], "not read");
    const unknown = 2_000_000_000;
    assert.isNotOk(Zotero.Items.getLibraryAndKeyFromID(unknown));
    await Zotero.Notifier.trigger("modify", "item", [unknown], {}, true);
    await untilMarked(["W1", "W2", "W3"], "an item that is gone already");
  });

  it("does not take two DOIs that say nothing for the same", async function () {
    await save("https://doi.org/");
    await save(doiOf("W2"));
    await runtime.apply(foundWorks({ W1: "doi:", W2: doiOf("W2") }));
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W2"], "the real one alone");
  });

  // Its mark would silence works that were never saved, and for good.
  it("does not mark what Zotero takes back: an import that fails while the matching is asked for", async function () {
    await save(doiOf("W2"));
    await runtime.apply(foundWorks({ W1: doiOf("W1"), W2: doiOf("W2") }));
    const written = deferred();
    const release = deferred();
    const failure = new Error("The import fails (made up)");
    const taken = Zotero.DB.executeTransaction(async () => {
      const item = new Zotero.Item("journalArticle");
      item.setField("DOI", doiOf("W1"));
      await item.save();
      written.resolve();
      await release.promise;
      throw failure;
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    await written.promise;
    initializeSavedWorks();
    const rest = matchSavedWorks();
    await Zotero.Promise.delay(300);
    release.resolve();
    assert.equal(await taken, failure);
    assert.isTrue(await rest);
    await assertMarked(["W2"], "the saved one alone");
  });

  // What is in no group is no matter of a group.
  it("marks what the user's own library holds while Zotero cannot load a group", async function () {
    await save(doiOf("W1"));
    groups.push(await brokenGroup());
    await runtime.apply(
      foundWorks({ W1: doiOf("W1"), W2: doiOf("W2"), W3: doiOf("W3") }),
    );
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W1"], "saved before");
    await save(doiOf("W2"));
    await untilMarked(["W1", "W2"], "saved meanwhile");
    assert.equal(trackerLibraryIndex().kind, "pending", "the case is met");
  });

  it("does not read the library without a work to match, nor for a change of a group", async function () {
    const group = await newGroup();
    groups.push(group);
    await runtime.apply(foundWorks({ W1: null }));
    const readings = countReadings();
    initializeSavedWorks();
    assert.isTrue(await matchSavedWorks());
    await save(doiOf("W2"));
    assert.isTrue(await matchSavedWorks());
    assert.equal(readings.count, 0, "nothing to match");
    await runtime.apply(foundWorks({ W2: doiOf("W2"), W3: doiOf("W3") }));
    assert.isTrue(await matchSavedWorks());
    await assertMarked(["W2"], "matched");
    const { count } = readings;
    assert.isAbove(count, 0);
    await save(doiOf("W3"), group.libraryID);
    await Zotero.Promise.delay(300);
    assert.equal(readings.count, count, "a group");
    await save(doiOf("W3"));
    await untilMarked(["W2", "W3"], "the own library");
  });

  it("runs by itself after the start, a check, a synchronization and a change of the library", async function () {
    for (const work of ["W1", "W2", "W3"]) await save(doiOf(work));
    const all = { W1: doiOf("W1"), W3: doiOf("W3"), W4: doiOf("W4") };
    await runtime.apply(foundWorks({ W1: all.W1 }));
    initializeSavedWorks();
    await untilMarked(["W1"], "the start");
    f.files.time = START + 2 * MINUTE;
    await runtime.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        { id: "W2", facts: { ...JOURNAL, doi: doiOf("W2") } },
      ]),
    );
    await untilMarked(["W1", "W2"], "a check");
    await runtime.apply(foundWorks(all));
    await untilMarked(["W1", "W2", "W3"], "a synchronization");
    await save(doiOf("W4"));
    await untilMarked(["W1", "W2", "W3", "W4"], "the library");

    assert.isTrue(await matchSavedWorks(), "it comes to rest");

    disposeSavedWorks();
    await save(doiOf("W5"));
    await runtime.apply(foundWorks({ W5: doiOf("W5") }));
    await Zotero.Promise.delay(300);
    await assertMarked(["W1", "W2", "W3", "W4"], "nothing after its end");
    initializeSavedWorks();
    await untilMarked(["W1", "W2", "W3", "W4", "W5"], "started again");
  });

  it("tells the synchronization of its marks like of any change made here", async function () {
    await save(doiOf("W1"));
    await runtime.apply(foundWorks({ W1: doiOf("W1") }));
    let told = 0;
    const end = runtime.onLocalChange(() => told++);
    initializeSavedWorks();
    await matchSavedWorks();
    await until(() => told > 0, "the mark was announced");
    end();
    await assertMarked(["W1"], "matched");
  });

  it("answers without a mark when no store is open", async function () {
    await save(doiOf("W1"));
    initializeSavedWorks();
    await cleanupRuntime();
    assert.isFalse(await matchSavedWorks());
  });
});
