// S1: push and pull give the rows that `mergeRecords` gives.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  assertRows,
  collectionPath,
  DEVICES,
  KINDS,
  lines,
  mergeAll,
  paperPath,
  refused,
  root,
  size,
  summarize,
  WRITERS,
} from "./client.mjs";

const SEED = 20261223;
const ROUNDS = 80;

export const casesFile = join(root, "test/fixtures/syncMergeCases.json");
export const shared = JSON.parse(await readFile(casesFile, "utf8"));

/** Each about an object of its own, so that one push holds them all. */
const choices = shared.choices.map(({ name, place, wins, loses }, i) => {
  const text = JSON.stringify(shared.places[place])
    .replace("users/7/", `users/${i + 1}/`)
    .replace('"id":"W1"', `"id":"W${i + 1}"`);
  const holding = (value) =>
    JSON.parse(text.replace('"$"', () => JSON.stringify(value)));
  return { name, wins: holding(wins), loses: holding(loses) };
});

/** The generator of the store tests (mulberry32). */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random values from few possibilities, so that ties and repeats are common. */
function generator(seed) {
  const random = seededRandom(seed);
  const below = (n) => Math.floor(random() * n);
  const one = (list) => list[below(list.length)];
  const maybe = (key, value) => (random() < 0.5 ? { [key]: value() } : {});
  const letters = [
    ...'"\\/aBz09 $é\uff5e\u{1f600}\n\t\u0001\u001f\u007f\u2028',
  ];
  const text = () =>
    Array.from({ length: below(4) }, () => one(letters)).join("");
  const time = () => `2026-12-20T12:00:0${below(3)}.00${below(3)}Z`;
  const stamped = (value) => ({
    value,
    stamp: { sequence: 1 + below(3), writer: one(WRITERS) },
  });
  const unknownOr = (value) => (random() < 0.2 ? null : value());
  const facts = () => ({
    title: unknownOr(text),
    firstAuthor: unknownOr(text),
    publicationDate: unknownOr(() => one(["2026-12-01", "2026-12-02"])),
    sourceId: unknownOr(() => one(["S1", "S10"])),
    sourceName: unknownOr(text),
    doi: unknownOr(text),
  });
  const coverage = () => ({
    source: "openalex",
    identifier: unknownOr(text),
    status: one(["supported", "temporarily-unavailable", "unsupported"]),
    assessedAt: time(),
    ...maybe("reason", () => one(["missing-doi", "invalid-doi"])),
    ...maybe("nextRecheckAt", time),
    ...maybe("seedOpenAlexId", () => one(["W9", "W10"])),
  });
  const check = () => ({
    at: time(),
    totalCount: one([1, 2, 9, 10, 100]),
    missing: ["W1", "W10", "W2", "W3"].filter(() => random() < 0.4),
  });
  const rows = {
    collections: (n) => ({
      path: collectionPath(n),
      monitored: stamped(random() < 0.5),
    }),
    papers: (n) => ({
      path: paperPath(n),
      ...maybe("monitored", () => stamped(random() < 0.5)),
      ...maybe("seed", () => `W${9000 + n}`),
      ...maybe("startedAt", time),
      ...maybe("lastCheck", () => stamped(check())),
      ...maybe("coverage", () => stamped(coverage())),
    }),
    relationships: (n) => ({
      paper: paperPath(n),
      work: `W${1 + below(3)}`,
      firstSeen: time(),
      alert: random() < 0.5,
    }),
    works: (n) => ({
      id: `W${n}`,
      ...maybe("mark", () => stamped(random() < 0.5)),
      ...maybe("facts", () => stamped(facts())),
    }),
  };
  return {
    below,
    one,
    facts,
    coverage,
    check,
    /** One to five rows, and the seed of every paper with a relationship;
     * `mergeRecords` folds a key drawn twice. */
    batch: () =>
      mergeAll(
        Array.from({ length: 1 + below(5) }, () => {
          const kind = one(KINDS);
          const n = 1 + below(3);
          return {
            [kind]: [rows[kind](n)],
            ...(kind === "relationships" && {
              papers: [{ path: paperPath(n), seed: `W${9000 + n}` }],
            }),
          };
        }),
      ),
    shuffled: (list) =>
      list
        .map((value) => [random(), value])
        .sort(([a], [b]) => a - b)
        .map(([, value]) => value),
  };
}

/** Every row by itself, a relationship with the seed of its paper. */
const singles = (batch) =>
  KINDS.flatMap((kind) =>
    (batch[kind] ?? []).map((row) => ({
      ...(kind === "relationships" && {
        papers: batch.papers
          .filter(({ path }) => path === row.paper)
          .map(({ path, seed }) => ({ path, seed })),
      }),
      [kind]: [row],
    })),
  );

/** Without this the server refuses the push, whatever the failure is about. */
const bound = ({ papers = [], relationships = [] }) =>
  relationships.every((row) =>
    papers.some(({ path, seed }) => path === row.paper && seed),
  );

/**
 * Sends the pushes in turn from three devices while a client follows them, and
 * holds what the client, a full pull and the summary say against
 * `mergeRecords`. Resolves to the failure, if there is one.
 */
async function failureOf(server, pushes) {
  try {
    const user = await server.user();
    let following = { rows: {}, cursor: 0 };
    for (const [i, batch] of pushes.entries()) {
      await user.push(batch, { device: DEVICES[i % DEVICES.length] });
      following = await user.rows({
        after: following.cursor,
        held: following.rows,
        limit: 1 + (i % 4),
      });
    }
    const expected = mergeAll(pushes);
    assertRows((await user.rows()).rows, expected, "a full pull");
    assertRows(following.rows, expected, "a client that followed");
    const { revision, ...summary } = await user.summary();
    assert.equal(revision, following.cursor);
    assert.deepEqual(summary, summarize(expected));
  } catch (error) {
    return error;
  }
}

/** Leaves out pushes, rows and fields as long as the failure stays. */
async function smallest(server, pushes) {
  const optional = new Set([
    ...["monitored", "seed", "startedAt", "lastCheck", "coverage"],
    ...["mark", "facts"],
  ]);
  function* smaller(list) {
    for (const i of list.keys()) yield list.toSpliced(i, 1);
    for (const [i, batch] of list.entries())
      for (const kind of KINDS)
        for (const [j, row] of (batch[kind] ?? []).entries()) {
          const put = (rows) => list.with(i, { ...batch, [kind]: rows });
          yield put(batch[kind].toSpliced(j, 1));
          if (kind === "collections") continue;
          for (const key of Object.keys(row).filter((k) => optional.has(k))) {
            const rest = { ...row };
            delete rest[key];
            yield put(batch[kind].with(j, rest));
          }
        }
  }
  let budget = 400;
  for (let found = true; found;) {
    found = false;
    for (const candidate of smaller(pushes)) {
      if (!candidate.every(bound)) continue;
      if (!budget--) return pushes;
      if (!(await failureOf(server, candidate))) continue;
      pushes = candidate.filter((batch) => size(batch));
      found = true;
      break;
    }
  }
  return pushes;
}

export default [
  ...[true, false].map((winnerFirst) => [
    `S1: ${choices.length} choices as in TypeScript, the winner ${winnerFirst ? "first" : "last"}`,
    async (server) => {
      const user = await server.user();
      const [wins, loses] = ["wins", "loses"].map((side) =>
        mergeAll(choices.map((row) => row[side])),
      );
      assertRows(mergeAll([wins, loses]), wins, "the case file");
      await user.push(winnerFirst ? wins : loses);
      await user.push(winnerFirst ? loses : wins);
      const { rows } = await user.rows();
      const held = new Set(lines(rows));
      assert.deepEqual(
        choices
          .filter((row) => !held.has(lines(row.wins)[0]))
          .map((row) => row.name),
        [],
        "these chose the other value",
      );
      assertRows(rows, wins, "all choices");
    },
  ]),
  ...shared.batches.map(({ name, a, b, result }) => [
    `S1: ${name}`,
    async (server) => {
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        const user = await server.user();
        await user.push(first);
        if (result === "seed conflict") {
          const before = await server.state();
          const error = await refused(user.push(second), "CT003", name);
          const both = new Set(b.papers.map((row) => row.path));
          assert.equal(
            error.detail,
            a.papers.find((r) => both.has(r.path)).path,
          );
          assert.deepEqual(await server.state(), before, "nothing was written");
          continue;
        }
        const expected = result === "a" ? a : result;
        assertRows(mergeAll([first, second]), expected, "the case file");
        await user.push(second);
        assertRows((await user.rows()).rows, expected, "the server");
      }
    },
  ]),
  [
    `S1: 3,000 random values under one stamp (seed ${SEED})`,
    async (server) => {
      const draw = generator(SEED);
      const stamped = (value) => ({
        value,
        stamp: { sequence: 5, writer: WRITERS[0] },
      });
      const side = () => ({
        papers: Array.from({ length: 1000 }, (_, i) => ({
          path: paperPath(i),
          lastCheck: stamped(draw.check()),
          coverage: stamped(draw.coverage()),
        })),
        works: Array.from({ length: 1000 }, (_, i) => ({
          id: `W${i + 1}`,
          facts: stamped(draw.facts()),
        })),
      });
      const first = side();
      const second = side();
      // Half of the pairs differ in one key only, so that every key decides.
      for (const [kind, field] of [
        ["papers", "coverage"],
        ["papers", "lastCheck"],
        ["works", "facts"],
      ])
        for (const [i, row] of second[kind].entries()) {
          if (i % 2) continue;
          const other = first[kind][i][field].value;
          const key = draw.one(Object.keys(other));
          const value = { ...other };
          if (row[field].value[key] === undefined) delete value[key];
          else value[key] = row[field].value[key];
          row[field] = stamped(value);
        }
      for (const order of [
        [first, second],
        [second, first],
      ]) {
        const user = await server.user();
        for (const batch of order) await user.push(batch);
        assertRows((await user.rows()).rows, mergeAll(order), "full ties");
      }
    },
  ],
  [
    `S1, S6: ${ROUNDS} random histories in any order, split, combined and repeated (seed ${SEED})`,
    async (server) => {
      const draw = generator(SEED + 1);
      for (let round = 0; round < ROUNDS; round++) {
        const batches = Array.from({ length: 2 + draw.below(6) }, draw.batch);
        const half = 1 + draw.below(batches.length - 1);
        const plans = {
          "as they came": batches,
          "in another order, some twice": draw.shuffled([
            ...batches,
            ...batches.slice(half),
          ]),
          "row by row": draw.shuffled(batches.flatMap(singles)),
          "in two pushes": [
            mergeAll(batches.slice(half)),
            mergeAll(batches.slice(0, half)),
          ],
        };
        for (const [plan, pushes] of Object.entries(plans)) {
          assertRows(mergeAll(pushes), mergeAll(batches), "mergeRecords");
          if (!(await failureOf(server, pushes))) continue;
          const small = await smallest(server, pushes);
          const failure = await failureOf(server, small);
          throw new Error(
            `seed ${SEED}, round ${round}, ${plan}: ${failure?.message ?? "does not fail again"}\nthe smallest pushes found, in their order:\n${small.map((batch) => `  ${JSON.stringify(batch)}`).join("\n")}`,
          );
        }
      }
    },
  ],
];
