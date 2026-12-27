import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  allGroups,
  chosenGroups,
  hasRoom,
  sideBySide,
  verdict,
  youngCopies,
} from "./plan.mjs";

const suites = {
  default: [
    ...["a", "b", "c", "d"],
    ...["trackerStoreGate", "trackerStoreSyncCases", "trackerStoreRecovery"],
  ],
  store: [
    "e",
    "runtime",
    "runtimeReadAPI",
    "runtimeScale",
    "runtimeSync",
    "runtimeUi",
  ],
};

test("each file is in one group, or in all parts of one", () => {
  const seen = new Map();
  for (const { suite, files, part, parts } of allGroups(suites))
    for (const file of files) {
      const places = seen.get(`${suite} ${file}`) ?? [];
      places.push(`${part}/${parts}`);
      seen.set(`${suite} ${file}`, places);
    }
  for (const [suite, files] of Object.entries(suites))
    for (const file of files) {
      const places = seen.get(`${suite} ${file}`);
      const parts = places.length;
      assert.deepEqual(
        places.sort(),
        Array.from({ length: parts }, (_, part) => `${part}/${parts}`),
        file,
      );
    }
  assert.equal(seen.size, suites.default.length + suites.store.length);
});

test("a named file runs alone, with the file it needs", () => {
  const files = (...names) =>
    chosenGroups(suites, names).map((group) => group.files.join("+"));
  assert.deepEqual(files("a", "b", "a"), ["a", "b"]);
  assert.deepEqual(
    files("trackerStoreRecovery"),
    Array(4).fill("trackerStoreSyncCases+trackerStoreRecovery"),
  );
  assert.deepEqual(files("trackerStoreSyncCases+trackerStoreRecovery-4of4"), [
    "trackerStoreSyncCases+trackerStoreRecovery",
  ]);
  assert.deepEqual(files("runtime"), ["runtimeReadAPI+runtime"]);
  assert.equal(files("runtimeUi").length, 3);
  assert.deepEqual(files("runtimeUi-2of3"), ["runtimeUi"]);
  assert.throws(() => files("missing"), /missing/);
  const same = { default: ["a"], store: ["a"] };
  assert.throws(() => chosenGroups(same, []), /Two test files/);
});

test("only a file that needs a real window is not run headless", () => {
  const named = { default: ["citationGraphSvg", "mainWindowFocusRetention"] };
  for (const groups of [allGroups, (all) => chosenGroups(all, [])]) {
    const shown = groups({ ...named, store: ["e"] })
      .filter((group) => group.window)
      .flatMap((group) => group.files);
    assert.deepEqual(shown, ["mainWindowFocusRetention"]);
  }
});

test("a named suite runs all its files and no others, and never none", () => {
  const every = allGroups(suites).filter(({ suite }) => suite === "store");
  assert.deepEqual(chosenGroups(suites, ["store"]), every);
  assert.throws(() => chosenGroups({ default: ["a"], store: [] }, ["store"]));
});

test("a file with the name of a suite never runs in its place", () => {
  for (const same of [
    { default: ["a"], store: ["b", "store"] },
    { default: ["a", "store"], store: ["b"] },
  ])
    assert.throws(() => chosenGroups(same, ["store"]), /store is a suite and/);
});

const lines = (...entries) =>
  entries.map((entry) => JSON.stringify(entry) + "\n").join("");
const plan = { planned: ["has loaded every test file", "one", "two"] };
const result = (index, state = "passed") => ({
  state,
  index,
  name: plan.planned[index] ?? "a hook",
});
const all = [plan, result(0), result(1), result(2)];

test("a group passes when each case has a result and the run has ended", () => {
  const { ok, passed } = verdict(lines(...all, { end: true }), 0);
  assert.deepEqual([ok, passed], [true, 3]);
});

for (const [name, record, exitCode, reason] of [
  ["no test began", "", 0, /no test ran/],
  ["no case but the first", lines(plan, result(0)), 0, /no test ran/],
  [
    "a case did not run",
    lines(plan, result(0), result(1), { end: true }),
    0,
    /1 of 3 cases did not run, the first: two/,
  ],
  ["the last result is cut off", lines(...all).slice(0, -1), 0, /1 of 3/],
  ["Zotero ended before the end", lines(...all), 0, /ended before/],
  ["the scaffold failed", lines(...all, { end: true }), 1, /exit code 1/],
  ["Zotero hung", lines(...all, { end: true }), "hung", /hung/],
])
  test(`a group fails: ${name}`, () => {
    const { ok, problems } = verdict(record, exitCode);
    assert.equal(ok, false);
    assert.match(problems.join("\n"), reason);
  });

test("a group fails with a failed case or hook", () => {
  for (const index of [2, -1]) {
    const failed = result(index, "failed");
    const { ok, failures } = verdict(lines(...all, failed, { end: true }), 0);
    assert.deepEqual([ok, failures], [false, [failed]]);
  }
});

const GB = 2 ** 30;
const calm = { running: 3, young: 0, free: 40 * GB, total: 64 * GB, busy: 0.1 };
for (const [name, state, room] of [
  ["a calm computer has room for one more Zotero", {}, true],
  [
    "the first group starts on a full computer too",
    { running: 0, free: 0, busy: 1 },
    true,
  ],
  ["an eighth of the memory stays free", { free: 9 * GB }, true],
  ["and nothing starts that would take from it", { free: 9 * GB - 1 }, false],
  [
    "Zoteros that just began count with the memory they will take",
    { young: 31 },
    true,
  ],
  ["and hold the next one back", { young: 32 }, false],
  ["nothing starts while half of the processors work", { busy: 0.5 }, false],
])
  test(name, () => assert.equal(hasRoom({ ...calm, ...state }), room));

/** Groups that take 40 ms, and what is seen of them. */
async function ran(count, options = {}) {
  const seen = { began: 0, ended: 0, now: 0 };
  const most = await sideBySide(Array.from({ length: count }), {
    jobs: 3,
    look: 1,
    room: () => true,
    stopped: () => false,
    ...options,
    async one() {
      seen.began++;
      seen.now++;
      await sleep(40);
      seen.now--;
      seen.ended++;
    },
  });
  return { ...seen, most };
}

test("all groups run, never more than the limit at a time", async () => {
  const all = { began: 7, ended: 7, now: 0 };
  assert.deepEqual(await ran(7), { ...all, most: 3 });
  const room = (running) => running < 2;
  assert.deepEqual(await ran(7, { room }), { ...all, most: 2 });
});

test("after a stop no group begins, and those that began come to their end", async () => {
  let looks = 0;
  const stopped = () => ++looks > 2;
  assert.deepEqual(await ran(7, { stopped }), {
    ...{ began: 2, ended: 2, now: 0 },
    most: 2,
  });
});

test("the Zoteros that other runs have just started count too", async () => {
  const folder = mkdtempSync(join(tmpdir(), "plan-test-"));
  try {
    for (const path of ["run-1/1", "run-1/snapshot", "run-2/1", "other/1"])
      mkdirSync(join(folder, path), { recursive: true });
    assert.equal(youngCopies(folder, "run-", 60_000), 2);
    await sleep(300);
    mkdirSync(join(folder, "run-2/2"));
    assert.equal(youngCopies(folder, "run-", 200), 1);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
