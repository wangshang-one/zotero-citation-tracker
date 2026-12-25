import { assert } from "chai";
import { recordCitationChecks } from "../../src/modules/citationState";
import { StoreInputError } from "../../src/modules/trackerStore/contract";
import { assertRejects } from "../assertRejects";
import { oldState } from "../legacyImportFixtures";
import { check, MINUTE, PAPER_A } from "../trackerStoreFixtures";
import {
  a,
  b,
  assertFresh,
  assertView,
  cleanupRuntime,
  emptyFixture,
  fakeLibrary,
  fixture,
  pause,
  running,
  settledValue,
} from "./fixtures";
import { PAPER_B } from "../trackerStoreFixtures";

describe("store-backed check completion", function () {
  this.timeout(120_000); // It only ends a case that hangs (runtimePass.test.ts).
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
      oldState({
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
});
