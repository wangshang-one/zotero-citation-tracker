// The pure parts of npm run test:parallel: which files share a Zotero, and
// whether a group has passed.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Files whose cases are divided among several Zoteros, the longest first. */
const PARTS = {
  trackerStoreGate: 6,
  trackerStoreRecovery: 4,
  runtimeGenerationMatrix: 4,
  runtimeUi: 3,
  trackerStore: 2,
  trackerStoreDurability: 3,
  runtimeMonitoredSet: 2,
};
/**
 * Files that share a Zotero. The first one is there whenever one of the others
 * runs: the import, the recovery and the runtime need a second load of the store
 * in their window, and runtimeScale alone has no case that is switched on.
 */
const TOGETHER = [
  ["legacyConversion", "legacyImport", "trackerStoreRecovery"],
  ["runtimeReadAPI", "runtime"],
  ["runtimeSync", "runtimeScale"],
];
/** Files that fail without a visible window, because they look at the focus. */
const WINDOWS = ["citationGraphSvg", "mainWindowFocusRetention"];
/** The case that zotero-plugin.config.ts adds to every run. */
const LOADED = "has loaded every test file";
/** All other files of the default suite share this many Zoteros. */
const SHARED = 3;

function groupsOf(suite, files, label) {
  const parts = Math.max(...files.map((file) => PARTS[file] ?? 1));
  const window = files.some((file) => WINDOWS.includes(file));
  return Array.from({ length: parts }, (_, index) => ({
    label: parts > 1 ? `${label}-${index + 1}of${parts}` : label,
    suite,
    files,
    part: index,
    parts,
    window,
  }));
}

/** @param suites the names of the test files: `{ default: [], store: [] }` */
export function allGroups(suites) {
  const sharing = new Map();
  for (const [suite, files] of Object.entries(suites))
    for (const file of files) {
      const together = TOGETHER.find((names) => names.includes(file));
      let label = file;
      if (together)
        label = together.filter((name) => files.includes(name)).join("+");
      else if (suite === "default" && !(file in PARTS))
        label = WINDOWS.includes(file) ? "default-windows" : "default";
      const group = sharing.get(label) ?? { suite, files: [], label };
      group.files.push(file);
      sharing.set(label, group);
    }
  const order = Object.keys(PARTS);
  const rank = ({ files, label }) =>
    Math.min(
      ...files.map((file) => order.indexOf(file)).filter((n) => n >= 0),
      order.length + (label.startsWith("default-") ? 0 : 1),
    );
  return [...sharing.values()]
    .flatMap(({ suite, files, label }) =>
      label === "default"
        ? Array.from({ length: SHARED }, (_, n) => ({
            files: files.filter((_, index) => index % SHARED === n),
            label: `default-${n + 1}`,
          }))
            .filter((share) => share.files.length)
            .flatMap((share) => groupsOf(suite, share.files, share.label))
        : groupsOf(suite, files, label),
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** The groups that are named, by the label of a group, the name of a file or that of a
 * suite with all its files. A name that is a suite and also one of the others throws. */
export function chosenGroups(suites, names) {
  const twice = suites.store.find((file) => suites.default.includes(file));
  if (twice) throw new Error(`Two test files have the name ${twice}`);
  if (!names.length) return allGroups(suites);
  const chosen = names.flatMap((name) => {
    const labelled = allGroups(suites).filter(({ label }) => label === name);
    const named = Object.values(suites).some((files) => files.includes(name));
    if (Object.hasOwn(suites, name)) {
      if (labelled.length || named)
        throw new Error(`${name} is a suite and also a test file or group`);
      labelled.push(...allGroups({ [name]: suites[name] }));
    }
    if (labelled.length) return labelled;
    const groups = Object.entries(suites)
      .filter(([, files]) => files.includes(name))
      .flatMap(([suite]) => {
        const first = TOGETHER.find((files) => files.includes(name))?.[0];
        const files = [...new Set([first ?? name, name])];
        return groupsOf(suite, files, files.join("+"));
      });
    if (!groups.length) throw new Error(`No such test file or group: ${name}`);
    return groups;
  });
  return [...new Map(chosen.map((group) => [group.label, group])).values()];
}

/** What a Zotero with a group needs in the end, in bytes: almost 1 GB. */
const ZOTERO = 2 ** 30;

/**
 * Whether the computer has room for one more Zotero now. It asks for the state of the
 * whole computer, so other programs and other test runs count by themselves.
 *
 * `running` are the groups of this run; `young` those of all runs that have not taken
 * their memory yet, so that nothing else shows them. `free` and `total` are bytes, `busy`
 * is the share of the processors in use.
 * An eighth of the memory stays free for the other programs; half of the processors,
 * because the tests have time limits.
 */
export function hasRoom({ running, young, free, total, busy }) {
  if (!running) return true; // A run always goes on.
  return free - (young + 1) * ZOTERO >= total / 8 && busy < 1 / 2;
}

/**
 * How many Zoteros of all test runs of this computer began less than `age` milliseconds
 * ago: each has a copy of the tree, a folder with a number, in the folder of its run.
 */
export function youngCopies(folder, prefix, age) {
  const list = (path) => {
    try {
      return readdirSync(path);
    } catch {
      return []; // Its run has ended just now.
    }
  };
  const isYoung = (path) => {
    try {
      return Date.now() - statSync(path).birthtimeMs < age;
    } catch {
      return false; // It has ended just now.
    }
  };
  return list(folder)
    .filter((run) => run.startsWith(prefix))
    .flatMap((run) =>
      list(join(folder, run))
        .filter((name) => /^\d+$/.test(name))
        .map((name) => join(folder, run, name)),
    )
    .filter(isYoung).length;
}

/**
 * Runs `one` for each of the groups, at most `jobs` at a time, and asks `room` before
 * each start, every `look` milliseconds. Once `stopped` says so no other begins. Answers
 * how many ran at a time at most, and not before all that began have ended.
 */
export async function sideBySide(groups, { jobs, look, room, one, stopped }) {
  const waiting = [...groups];
  const active = new Set();
  let most = 0;
  while (waiting.length && !stopped()) {
    if (room(active.size) && active.size < jobs) {
      const work = one(waiting.shift()).finally(() => active.delete(work));
      active.add(work);
      most = Math.max(most, active.size);
    }
    await Promise.race([...active, sleep(look)]);
  }
  await Promise.all(active);
  return most;
}

/**
 * What the record of a group says (recorder.js writes one JSON value per line).
 * A group passes only if each of its cases has a result and the run has ended.
 */
export function verdict(record, exitCode) {
  const entries = record
    .split("\n")
    .slice(0, -1) // a line without its end was cut off
    .map((line) => JSON.parse(line));
  const planned = entries.find((entry) => entry.planned)?.planned;
  const results = entries.filter((entry) => entry.state);
  const count = (state) =>
    results.filter((entry) => entry.state === state).length;
  const done = new Set(results.map((entry) => entry.index));
  const missing = (planned ?? []).filter((_, index) => !done.has(index));
  const problems = [];
  if (!planned) problems.push("no test ran");
  else {
    if (
      !results.some(({ name, state }) => name !== LOADED && state !== "pending")
    )
      problems.push("no test ran");
    if (missing.length)
      problems.push(
        `${missing.length} of ${planned.length} cases did not run, the first: ${missing[0]}`,
      );
    if (!entries.some((entry) => entry.end))
      problems.push("Zotero ended before the tests did");
  }
  const failures = results.filter((entry) => entry.state === "failed");
  if (exitCode === "hung") problems.push("Zotero hung and was stopped");
  else if (exitCode !== 0 && !failures.length)
    problems.push(`exit code ${exitCode}`);
  return {
    passed: count("passed"),
    failed: failures.length,
    pending: count("pending"),
    failures,
    problems,
    results,
    ok: !problems.length && !failures.length,
  };
}
