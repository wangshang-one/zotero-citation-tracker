import { assert } from "chai";
import { recordCitationChecks } from "../../src/modules/citationState";
import { fetchItemCitationCheck } from "../../src/modules/doi";
import { StoreInputError } from "../../src/modules/trackerStore/contract";
import { assertRejects } from "../assertRejects";
import { check, MINUTE, PAPER_A } from "../trackerStoreFixtures";
import {
  a,
  b,
  assertFresh,
  assertView,
  citingWork,
  cleanupRuntime,
  emptyFixture,
  fakeCitingService,
  fakeLibrary,
  fixture,
  pause,
  running,
  settledValue,
} from "./fixtures";
import { PAPER_B } from "../trackerStoreFixtures";
import { day, records } from "./records";

/** The first page of 100 results, all that 0.16.25 and earlier stored of a paper. */
const FIRST_PAGE = Array.from(
  { length: 100 },
  (_, index) => "W" + (index + 100),
);
/** The start of the monitoring, before and at the day from which every page was read. */
const PAGING_CASES = [
  {
    since: "the last moment before 2026-08-17",
    start: "2026-08-16T23:59:59.999Z",
    unread: ["W301", "W302"],
  },
  {
    since: "2026-08-17",
    start: "2026-08-17T00:00:00.000Z",
    unread: ["W300", "W301", "W302"],
  },
];

describe("store-backed check completion", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
  let library: ReturnType<typeof fakeLibrary>;
  let endService: (() => void) | undefined;

  beforeEach(function () {
    library = fakeLibrary();
  });

  afterEach(async function () {
    try {
      await cleanupRuntime();
    } finally {
      endService?.();
      endService = undefined;
      library.restore();
    }
  });

  // The import of 0.22.0 to 0.25.0 left a paper so whose old lists were of two works.
  // Faults: a check without the work of the DOI; citations that remind although they were
  // there before the first check; a paper that never reminds again.
  it("a monitored paper of which the store has nothing else: its first check looks the DOI up and reminds of nothing, and a later one of what is new", async function () {
    const f = await fixture(
      records({ papers: [{ libraryID: 1, key: a.key, addedAt: day(1) }] }),
    );
    const runtime = await running(f);
    const before = settledValue(runtime.projection.summary(PAPER_A))!;
    assert.isTrue(before.monitored);
    assert.deepEqual(
      [before.seed, before.lastCheck, before.coverage],
      [null, null, null],
      "nothing else is known",
    );
    await assertView(runtime, PAPER_A, 0, [], []);

    const asked: string[] = [];
    const citing = ["W1", "W2", "W5"];
    endService = await fakeCitingService(
      f,
      (seed) => {
        asked.push(seed);
        return citing.map((work) => citingWork(work));
      },
      (doi) => {
        asked.push(doi);
        return "W9021";
      },
    );
    const [item] = library.items;
    const first = await fetchItemCitationCheck(item);
    assert.deepEqual(asked, [a.doi, "W9021"]);
    assert.isTrue(first!.citationCheck.baselineCreated);
    assert.isEmpty(first!.citationCheck.newWorkIds, "nothing reminds");
    await assertView(runtime, PAPER_A, 0, [], ["W1", "W2", "W5"]);
    assert.equal(
      settledValue(runtime.projection.summary(PAPER_A))!.seed,
      "W9021",
    );

    citing.push("W7");
    const second = await fetchItemCitationCheck(item);
    assert.deepEqual(second!.citationCheck.newWorkIds, ["W7"]);
    await assertView(runtime, PAPER_A, 1, ["W7"], ["W1", "W2", "W5", "W7"]);
    await assertFresh(f, runtime);
  });

  it("a partial first check cannot create a completed baseline that conceals later alerts", async function () {
    const f = await emptyFixture();
    const runtime = await running(f);
    await runtime.write({ papers: [{ path: PAPER_A, monitored: true }] });
    assert.instanceOf(
      await assertRejects(() =>
        runtime.recordCheck(
          check(f.files, PAPER_A, ["W1"], { complete: false, totalCount: 2 }),
        ),
      ),
      StoreInputError,
    );
    assert.isNull(settledValue(runtime.projection.summary(PAPER_A))?.lastCheck);
    await assertView(runtime, PAPER_A, 0, [], []);
    f.files.time += MINUTE;
    const result = await runtime.recordCheck(
      check(f.files, PAPER_A, ["W1", "W2"]),
    );
    assert.isTrue(result.baselineCreated);
    await assertView(runtime, PAPER_A, 0, [], ["W1", "W2"]);
    await assertFresh(f, runtime);
  });

  it("a partial later check adds discoveries without hiding an unseen unread card or advancing completion", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const previous = settledValue(
      runtime.projection.summary(PAPER_A),
    )?.lastCheck;
    await runtime.recordCheck(
      check(f.files, PAPER_A, ["W3"], { complete: false, totalCount: 3 }),
    );
    assert.deepEqual(
      settledValue(runtime.projection.summary(PAPER_A))?.lastCheck,
      previous,
    );
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"], ["W1", "W2", "W3"]);
    f.files.time += MINUTE;
    await runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W3"]));
    await assertView(runtime, PAPER_A, 1, ["W3"], ["W1", "W3"]);
    f.files.time += MINUTE;
    const result = await runtime.recordCheck(
      check(f.files, PAPER_A, ["W1", "W2", "W3"]),
    );
    assert.deepEqual(result.newWorks, []);
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"], ["W1", "W2", "W3"]);
    await assertFresh(f, runtime);
  });

  it("the routed caller cannot turn a truncated response into a complete check", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const before = settledValue(runtime.projection.summary(PAPER_A))?.lastCheck;
    await recordCitationChecks(
      [
        {
          item: a,
          seedOpenAlexId: "W9001",
          citingOpenAlexIds: ["W3"],
          totalCount: 3,
        },
      ],
      false,
    );
    assert.deepEqual(
      settledValue(runtime.projection.summary(PAPER_A))?.lastCheck,
      before,
    );
    await assertView(runtime, PAPER_A, 2, ["W2", "W3"], ["W1", "W2", "W3"]);
    await assertFresh(f, runtime);
  });

  it("the routed caller rejects a fetched result for a DOI that changed and a stale seed", async function () {
    const f = await fixture();
    const runtime = await running(f);
    const previous = settledValue(runtime.projection.summary(PAPER_A));
    const update = {
      item: a,
      seedOpenAlexId: "W9001",
      citingOpenAlexIds: ["W3"],
      totalCount: 1,
      expectedDoi: "10.1000/old",
    };
    await assertRejects(() => recordCitationChecks([update], false));
    await assertRejects(() =>
      recordCitationChecks(
        [{ ...update, expectedDoi: a.doi, seedOpenAlexId: "W9009" }],
        false,
      ),
    );
    assert.deepEqual(
      settledValue(runtime.projection.summary(PAPER_A)),
      previous,
    );
    await assertView(runtime, PAPER_A, 1, ["W2"], ["W1", "W2"]);
    await assertFresh(f, runtime);
  });

  it("rechecks the second paper's DOI after yielding to the first batch write", async function () {
    const f = await emptyFixture();
    const runtime = await running(f);
    await runtime.write({
      papers: [PAPER_A, PAPER_B].map((path) => ({ path, monitored: true })),
    });
    const gate = pause(f, "before-commit");
    const updates = [a, b].map((item, index) => ({
      item,
      expectedDoi: item.doi,
      seedOpenAlexId: `W900${index + 1}`,
      citingOpenAlexIds: ["W1"],
      totalCount: 1,
    }));
    const recording = recordCitationChecks(updates, false);
    const settled = recording.then(
      () => undefined,
      (error: unknown) => error,
    );
    const original = library.items[1].getField;
    try {
      await Promise.race([
        gate.entered,
        settled.then(() => {
          throw new Error("Batch ended before first transaction");
        }),
      ]);
      library.items[1].getField = ((name: string) =>
        name === "DOI"
          ? "10.1000/replacement"
          : original.call(library.items[1], name)) as typeof original;
      gate.release();
      await settled;
      assert.exists(
        settledValue(runtime.projection.summary(PAPER_A))?.lastCheck,
      );
      assert.isNull(
        settledValue(runtime.projection.summary(PAPER_B))?.lastCheck,
        "old DOI must not create a baseline for B",
      );
      await assertView(runtime, PAPER_B, 0, [], []);
      await assertFresh(f, runtime);
    } finally {
      gate.release();
      await settled;
      library.items[1].getField = original;
    }
  });

  it("the routed caller treats omitted old paging results as quiet but keeps a later work unread", async function () {
    const baseline = Array.from(
      { length: 100 },
      (_, index) => "W" + (index + 100),
    );
    const start = "2026-08-15T00:00:00.000Z";
    const f = await fixture(
      records({
        histories: [
          {
            libraryID: 1,
            key: a.key,
            seed: "W9001",
            start,
            check: start,
            count: 102,
            read: baseline,
            unread: [],
          },
        ],
      }),
    );
    const runtime = await running(f);
    await recordCitationChecks(
      [
        {
          item: a,
          seedOpenAlexId: "W9001",
          citingOpenAlexIds: [...baseline, "W300", "W301"],
          totalCount: 102,
          citingWorks: [
            { id: "W300", publicationDate: "2025-01-01" },
            { id: "W301", publicationDate: "2026-08-17" },
          ],
        },
      ],
      false,
    );
    await assertView(runtime, PAPER_A, 1, ["W301"]);
    const old = settledValue(await runtime.citations(PAPER_A)).find(
      (card) => card.work === "W300",
    );
    assert.equal(old?.firstSeen, start);
    assert.isFalse(old?.alert);
    await assertFresh(f, runtime);
  });

  /** A store with the first page of a paper, and then a check that finds more. */
  async function checkedAfterFirstPage(
    start: string,
    unread: string[],
    found: { id: string; publicationDate: string | null }[],
  ) {
    const works = [
      ...new Set([...FIRST_PAGE, ...unread, ...found.map(({ id }) => id)]),
    ];
    const f = await fixture(
      records({
        histories: [
          {
            ...{ libraryID: 1, key: a.key, seed: "W9001" },
            ...{ start, check: start, count: works.length },
            ...{ read: FIRST_PAGE, unread },
          },
        ],
      }),
    );
    const runtime = await running(f);
    const [result] = await recordCitationChecks(
      [
        {
          item: a,
          seedOpenAlexId: "W9001",
          citingOpenAlexIds: works,
          totalCount: works.length,
          citingWorks: found,
        },
      ],
      false,
    );
    return { f, runtime, result };
  }

  // Fault: the unread works are counted into the first page, which has 101 works then.
  it("the routed caller keeps omitted old paging results quiet when a later work was already found, which stays unread", async function () {
    const { f, runtime, result } = await checkedAfterFirstPage(
      "2026-08-15T05:27:01.000Z",
      ["W301"],
      [
        { id: "W300", publicationDate: "1985-12-01" },
        { id: "W301", publicationDate: "2026-08-17" },
        { id: "W302", publicationDate: "2026-08-18" },
      ],
    );
    assert.deepEqual(result.newWorkIds, ["W302"]);
    await assertView(runtime, PAPER_A, 2, ["W301", "W302"]);
    await assertFresh(f, runtime);
  });

  // Faults: another day, or none, and old works of a complete baseline never remind.
  for (const { since, start, unread } of PAGING_CASES)
    it(`the routed caller, for a paper with 100 works since ${since}, reminds of ${unread} when more are found`, async function () {
      const { f, runtime, result } = await checkedAfterFirstPage(
        start,
        [],
        [
          { id: "W300", publicationDate: "1985-12-01" },
          { id: "W301", publicationDate: "2026-08-18" },
          { id: "W302", publicationDate: null },
        ],
      );
      assert.sameMembers(result.newWorkIds, unread);
      await assertView(runtime, PAPER_A, unread.length, unread);
      await assertFresh(f, runtime);
    });
});
