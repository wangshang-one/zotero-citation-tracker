/**
 * The cases that the synchronization server and this computer share. The other
 * half is `npm run test:server` (scripts/sync-server/merge-cases.mjs and
 * access-cases.mjs), which sends the same two files to PostgreSQL.
 */
import { assert } from "chai";
import {
  StoreInputError,
  StoreSeedConflictError,
  type RecordBatch,
} from "../src/modules/trackerStore/contract";
import { validateBatch } from "../src/modules/trackerStore/validation";
import { assertRejects } from "./assertRejects";
import mergeCases from "./fixtures/syncMergeCases.json";
import valueCases from "./fixtures/syncValueCases.json";
import {
  assertBound,
  cleanUp,
  environment,
  mergedBatches,
  normalized,
  openStore,
  recordsOf,
} from "./trackerStoreFixtures";

interface BatchCase {
  name: string;
  a: RecordBatch;
  b: RecordBatch;
  result: RecordBatch | "a" | "seed conflict";
}

const places = mergeCases.places as Record<string, unknown>;

/**
 * The choices, each about an object of its own, because opening a store for each
 * of them would take minutes.
 */
const CHOICES = mergeCases.choices.map(({ name, place, wins, loses }, i) => {
  const text = JSON.stringify(places[place])
    .replace("users/7/", `users/${i + 1}/`)
    .replace('"id":"W1"', `"id":"W${i + 1}"`);
  const holding = (value: unknown): RecordBatch =>
    JSON.parse(text.replace('"$"', () => JSON.stringify(value)));
  return { name, wins: holding(wins), loses: holding(loses) };
});
const BATCHES = mergeCases.batches as unknown as BatchCase[];

/** The valid batch with one place changed, as the case says. */
function changed(row: {
  at: string;
  value?: unknown;
  absent?: boolean;
}): RecordBatch {
  const batch = JSON.parse(JSON.stringify(valueCases.valid));
  const keys = row.at.split("/");
  const last = keys.pop()!;
  if (!keys.length && !last) return row.value as RecordBatch;
  const parent = keys.reduce((value, key) => value[key], batch);
  if (row.absent) delete parent[last];
  else parent[last] = row.value;
  return batch;
}

describe("tracker store cases shared with the synchronization server", function () {
  this.timeout(120_000);

  afterEach(cleanUp);

  for (const winnerFirst of [true, false])
    it(`chooses the same value in SQLite and TypeScript, the winner ${winnerFirst ? "first" : "last"}`, async function () {
      const wins = mergedBatches(CHOICES.map((row) => row.wins));
      const loses = mergedBatches(CHOICES.map((row) => row.loses));
      const order = winnerFirst ? [wins, loses] : [loses, wins];
      const store = await openStore(await environment());
      for (const batch of order) await store.apply(batch);
      for (const rows of [await recordsOf(store), mergedBatches(order)]) {
        const held = JSON.stringify(rows);
        assert.deepEqual(
          CHOICES.filter((row) =>
            Object.values(normalized(row.wins)).some(
              ([only]) => only && !held.includes(JSON.stringify(only)),
            ),
          ).map((row) => row.name),
          [],
          "these chose the other value",
        );
        assert.deepEqual(rows, wins);
      }
    });

  for (const { name, a, b, result } of BATCHES)
    it(`merges in SQLite and TypeScript: ${name}`, async function () {
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        const store = await openStore(await environment());
        await store.apply(first);
        if (result === "seed conflict") {
          assert.instanceOf(
            await assertRejects(() => store.apply(second)),
            StoreSeedConflictError,
          );
          assert.throws(
            () => mergedBatches([first, second]),
            StoreSeedConflictError,
          );
          assert.deepEqual(await recordsOf(store), normalized(first));
        } else {
          const expected = normalized(result === "a" ? a : result);
          await store.apply(second);
          assert.deepEqual(await recordsOf(store), expected);
          assert.deepEqual(mergedBatches([first, second]), expected);
        }
      }
    });

  it("accepts and refuses the shared values", function () {
    const wrong = valueCases.cases.flatMap((row) => {
      let error: unknown;
      try {
        validateBatch(changed(row));
      } catch (caught) {
        error = caught;
      }
      const as =
        row.accepted === "neither"
          ? error instanceof StoreInputError
          : error === undefined;
      return as ? [] : [`${row.name}: ${String(error ?? "accepted")}`];
    });
    assert.deepEqual(wrong, []);
  });

  it("takes pages recorded from the server and gives them back", async function () {
    // `npm run test:server -- --record` fills this in; until then that command
    // fails and this test is pending.
    const recorded = mergeCases.recorded as unknown as RecordBatch[] | null;
    if (!recorded) return this.skip();
    const store = await openStore(await environment());
    for (const [i, page] of recorded.entries()) {
      validateBatch(page);
      assertBound(page, `page ${i + 1}`);
      await store.apply(page);
    }
    const everything = BATCHES.find(({ name }) =>
      name.startsWith("every form of a row"),
    )!;
    assert.deepEqual(await recordsOf(store), normalized(everything.a));
  });
});
