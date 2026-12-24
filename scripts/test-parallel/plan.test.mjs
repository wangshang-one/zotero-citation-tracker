import assert from "node:assert/strict";
import test from "node:test";
import { allGroups, chosenGroups, verdict } from "./plan.mjs";

const suites = {
  default: [
    ...["a", "b", "c", "d", "legacyConversion", "legacyImport"],
    ...["trackerStoreGate", "trackerStoreRecovery"],
  ],
  store: ["e", "runtimeScale", "runtimeSync", "runtimeUi"],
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
  assert.deepEqual(files("legacyImport"), ["legacyConversion+legacyImport"]);
  assert.equal(files("runtimeUi").length, 3);
  assert.deepEqual(files("runtimeUi-2of3"), ["runtimeUi"]);
  assert.throws(() => files("missing"), /missing/);
  const same = { default: ["a"], store: ["a"] };
  assert.throws(() => chosenGroups(same, []), /Two test files/);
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
