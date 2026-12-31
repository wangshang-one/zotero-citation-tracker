import { assert } from "chai";
import {
  ENTRY_FORMAT,
  PaperInputError,
  PaperStoreStopped,
  type SaveResult,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  environment,
  logText,
  now,
  num,
  open,
  point,
  prepared,
  rejection,
  resultEntry,
  submission,
  submit,
  uuid,
} from "./paperDataFixtures";
import { power, resultHistory, seedEqualConflict } from "./paperDeskFixtures";
import { gate } from "./paperServiceFixtures";

function choose(change: SaveResult, entry: string): SaveResult {
  return { ...change, chosen: entry };
}

describe("Paper store: view confirmation regressions", function () {
  this.timeout(60_000);

  afterEach(cleanup);

  for (const state of ["checked", "doubtful"] as const) {
    it(
      "keeps only the " +
        state +
        " conflict head and its readings when the points are equal",
      async function () {
        const env = await environment();
        const { store } = await prepared(env);
        const object = await seedEqualConflict(env, store);
        const opened = await open(env);
        const drawn = await opened.paper(A);
        const [conflict] = drawn.conflicts;
        assert.lengthOf(conflict.results, 2);
        assert.deepEqual(conflict.results[0].point, conflict.results[1].point);
        const selected = conflict.results.find(
          (result) => result.state === state,
        )!;
        const history = await resultHistory(opened, object);
        const source = history.find(({ id }) => id === selected.entry)!;
        assert.lengthOf(source.body.readings, 1);
        assert.isEmpty(drawn.waiting);
        const change = choose(
          {
            paper: A,
            state: drawn.state,
            object,
            point: selected.point,
            snapshot: selected.snapshot,
          },
          selected.entry,
        );
        assert.equal((await opened.saveResult(change)).kind, "saved");
        assert.deepEqual(
          (await resultHistory(opened, object)).at(-1)!.body.readings,
          source.body.readings,
        );
        assert.isEmpty((await opened.paper(A)).waiting);
        await close(opened);
        const recovered = await open(env);
        const view = await recovered.paper(A);
        assert.isEmpty(view.conflicts);
        assert.isEmpty(view.waiting);
        assert.deepEqual(
          (await resultHistory(recovered, object)).at(-1)!.body.readings,
          source.body.readings,
        );
        assert.lengthOf(view.rows, 1);
        assert.deepInclude(view.rows[0], {
          object,
          point: selected.point,
          state,
          doubts: selected.doubts,
        });
      },
    );
  }

  for (const invalid of ["unrelated entry", "different point"] as const) {
    it("refuses a chosen conflict head with " + invalid, async function () {
      const env = await environment();
      const { store } = await prepared(env);
      const object = await seedEqualConflict(env, store);
      const opened = await open(env);
      const drawn = await opened.paper(A);
      const selected = drawn.conflicts[0].results[0];
      const before = await logText(env);
      const change = choose(
        {
          paper: A,
          state: drawn.state,
          object,
          snapshot: selected.snapshot,
          point:
            invalid === "different point"
              ? { ...selected.point, name: "Not the chosen point" }
              : selected.point,
        },
        invalid === "unrelated entry" ? uuid() : selected.entry,
      );
      assert.instanceOf(
        await rejection(() => opened.saveResult(change)),
        PaperInputError,
      );
      assert.equal(await logText(env), before);
      assert.deepEqual(await opened.paper(A), drawn);
    });
  }

  it("marks a queued act that never began as such after a write failure", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const before = await logText(env);
    const pause = gate();
    let writes = 0;
    env.onStep = async (step) => {
      if (step !== "before-log") return;
      writes++;
      await pause.hold();
      throw new DOMException("Fixture quota", "QuotaExceededError");
    };
    const first = rejection(() =>
      store.saveDataset(null, { ...DATASET, name: "First press" }),
    );
    let second: Promise<unknown> | undefined;
    try {
      await pause.entered();
      second = rejection(() =>
        store.saveDataset(null, { ...DATASET, name: "Queued press" }),
      );
    } finally {
      pause.release();
      await Promise.allSettled([first, second]);
      delete env.onStep;
    }
    const failed = await first;
    const refused = await second;
    assert.instanceOf(failed, PaperStoreStopped);
    assert.instanceOf(refused, PaperStoreStopped);
    if (
      !(failed instanceof PaperStoreStopped) ||
      !(refused instanceof PaperStoreStopped)
    )
      throw new Error("Expected a store failure and a stopped queue");
    assert.equal(writes, 1);
    assert.equal(await logText(env), before);
    assert.deepEqual(
      [failed, refused].map((error) => error.begun),
      [true, false],
    );
  });

  for (const newer of ["waiting reading", "counted result"] as const) {
    it("takes the snapshot from the newer " + newer, async function () {
      const { store } = await prepared(await environment());
      const base = (await submit(store)).readings[0];
      const newerSnapshot = { ...SNAPSHOT, title: "The newest title" };
      const waitingSnapshot =
        newer === "waiting reading"
          ? newerSnapshot
          : { ...SNAPSHOT, title: "Older waiting title" };
      const resultSnapshot =
        newer === "counted result"
          ? newerSnapshot
          : { ...SNAPSHOT, title: "Older counted title" };
      const send = () =>
        submit(store, submission([point("38")], "waiting"), {
          ...now(),
          snapshot: waitingSnapshot,
        });
      const save = async () => {
        const seen = await store.paper(A);
        assert.equal(
          (
            await store.saveResult({
              paper: A,
              state: seen.state,
              object: base.object,
              snapshot: resultSnapshot,
              point: seen.rows[0].point,
            })
          ).kind,
          "saved",
        );
      };
      if (newer === "waiting reading") {
        await save();
        await send();
      } else {
        await send();
        await save();
      }
      const view = await store.paper(A);
      assert.deepEqual(view.rows[0].snapshot, resultSnapshot);
      assert.deepEqual(view.waiting[0].body.snapshot, waitingSnapshot);
      assert.deepEqual(view.snapshot, newerSnapshot);
    });
  }

  it("locks both papers without projecting a foreign result through the member", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [reading] = (await submit(store)).readings;
    const { state } = await store.paper(A);
    assert.equal(
      (await store.check({ paper: A, object: reading.object, state })).kind,
      "saved",
    );
    await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    const last = (await acts(env)).at(-1)!;
    const row = (await store.paper(A)).rows[0];
    await close(store);
    const future = resultEntry(
      {
        paper: B,
        snapshot: row.snapshot,
        point: row.point,
        checked: true,
        doubts: [],
        readings: [],
      },
      row.object,
      [row.entry],
    );
    await append(env, {
      number: last.number + 1,
      entries: [{ ...future, format: ENTRY_FORMAT + 1 }],
    });
    const opened = await open(env);
    const port = opened.readings("Claude");
    assert.deepEqual(
      port.members(dataset).map(({ paper }) => paper),
      [B],
    );
    const view = await opened.paper(B);
    assert.isEmpty(view.rows);
    assert.isEmpty(view.waiting);
    assert.isEmpty(view.conflicts);
    assert.isNull(view.snapshot);
    assert.isEmpty((await opened.rows(dataset)).rows);
    assert.isEmpty(await opened.runs(dataset));
    const listed = await port.papers(dataset);
    assert.deepEqual(
      listed.map(({ paper, rows }) => ({ paper, rows })),
      [{ paper: B, rows: [] }],
    );
    assert.deepEqual(view.locked, [row.object]);
    assert.deepEqual((await opened.paper(A)).locked, [row.object]);
  });

  it("keeps the stored earlier-place mark on an unchanged field until explicitly confirmed", async function () {
    const { store } = await prepared(await environment());
    const [reading] = (await submit(store)).readings;
    const save = async (
      draft: ReturnType<typeof point>,
      confirmed?: string[],
    ) => {
      const { state } = await store.paper(A);
      assert.equal(
        (
          await store.saveResult({
            paper: A,
            state,
            object: reading.object,
            snapshot: SNAPSHOT,
            point: draft,
            confirmed,
          })
        ).kind,
        "saved",
      );
      return (await store.paper(A)).rows[0].point.values[power];
    };
    const corrected = point();
    corrected.values[power].value = num("121", "mW");
    const marked = {
      ...corrected.values[power],
      placeOfEarlier: true as const,
    };
    assert.deepEqual(await save(corrected), marked);
    assert.deepEqual(
      await save(corrected),
      marked,
      "omitting the mark is not confirmation",
    );
    assert.deepEqual(await save(corrected, [power]), corrected.values[power]);
    assert.deepEqual(
      await save({
        ...corrected,
        values: {
          [power]: { ...corrected.values[power], placeOfEarlier: true },
        },
      }),
      corrected.values[power],
      "including a mark does not reintroduce it",
    );
  });
});
