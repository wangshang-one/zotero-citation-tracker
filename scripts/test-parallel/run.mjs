// Runs groups of test files (plan.mjs) in many Zoteros at a time. Each group has
// a copy of the working tree in the system's temp folder, so its own build,
// profile and data folder. For npm run test:parallel and npm run test:sync.
import { execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { availableParallelism, cpus, freemem, tmpdir, totalmem } from "node:os";
import { join, relative } from "node:path";
import console from "node:console";
import process from "node:process";
import { clearInterval, setInterval } from "node:timers";
import { stopLeftServices } from "../sync-server/services.mjs";
import { hasRoom, sideBySide, verdict, youngCopies } from "./plan.mjs";

const MINUTE = 60_000;
/** Between two looks at the computer, and so between two starts. */
const LOOK = 1000;
/** After this time a Zotero has the memory it needs. */
const GROWN = MINUTE / 2;
/** Zotero can hang before it takes the add-ons (it is started once more), or when
 * it quits after the last test. */
const EDGE_LIMIT = 2 * MINUTE;
const PREFIX = "citation-tracker-tests-";
/** The npm script whose test entries and build a suite of plan.mjs has. */
const SCRIPTS = {
  default: "test:selected",
  store: "test:tracker-store",
  sync: "test:sync",
};

const root = join(import.meta.dirname, "..", "..");
// At the loading, so that a command finds its own variables too.
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

export function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The most Zoteros at a time: the option `--jobs`, or the number beyond which more save
 * no time. Below it the room that the computer has decides (`hasRoom`). */
export function jobsFrom(option, most = availableParallelism() / 2) {
  const jobs = Number(option ?? Math.max(1, Math.floor(most)));
  if (!Number.isInteger(jobs) || jobs < 1) fail("--jobs needs a number from 1");
  return jobs;
}

/** Gives the memory, in bytes, that programs can still have. Windows refuses memory when
 * all that programs asked for reaches its limit, used or not, and that comes well before
 * the free memory is gone (measured: 7 GB left of the one, 19 GB of the other). Only its
 * own tools know that number, so one of them tells it again and again until `stop`. */
function memory() {
  if (process.platform !== "win32") return { free: freemem, stop() {} };
  let left = 0; // Until the first answer only one group runs.
  const teller = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      // It ends with this run, also when nobody stops it.
      `while (Get-Process -Id ${process.pid} -ErrorAction Ignore) { (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).FreeVirtualMemory; Start-Sleep 1 }`,
    ],
    { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
  );
  let stopping = false;
  teller.on("error", () => {});
  teller.on("close", () => {
    left = 0;
    if (!stopping)
      console.log("The free memory is not known: one group runs at a time.");
  });
  teller.stdout.on("data", (text) => {
    const kilobytes = Number(String(text).trim().split(/\s+/).at(-1));
    if (kilobytes) left = kilobytes * 1024;
  });
  return {
    free: () => Math.min(left, freemem()),
    stop() {
      stopping = true;
      teller.kill();
    },
  };
}

/** Gives the share of the processors that was in use since the last call. */
function processors() {
  const read = () =>
    cpus().reduce(
      (sum, { times }) => ({
        idle: sum.idle + times.idle,
        all: sum.all + Object.values(times).reduce((a, b) => a + b),
      }),
      { idle: 0, all: 0 },
    );
  let last = read();
  return () => {
    const now = read();
    const busy = 1 - (now.idle - last.idle) / (now.all - last.all || 1);
    last = now;
    return busy;
  };
}

/** Stops the Zoteros whose profile is in this folder of a run, no others. */
function stopZotero(folder) {
  const profile = folder.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  if (process.platform !== "win32") {
    try {
      execFileSync("pkill", ["-9", "-f", "--", `-profile ${profile}/`]);
    } catch {
      // None is running.
    }
    return;
  }
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='zotero.exe'" |
        Where-Object { $_.CommandLine -match $env:TEST_PROFILE } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`,
    ],
    {
      windowsHide: true,
      env: { ...process.env, TEST_PROFILE: `-profile "?${profile}\\\\` },
    },
  );
}

/** Removes a copy; its link to node_modules goes first, and as a link. */
function removeCopy(folder) {
  const link = join(folder, "node_modules");
  if (lstatSync(link, { throwIfNoEntry: false })) unlinkSync(link);
  // Windows keeps the files of an ended process locked for a moment.
  rmSync(folder, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 100,
  });
}

function removeRun(folder) {
  stopZotero(folder);
  for (const name of readdirSync(folder)) removeCopy(join(folder, name));
  removeCopy(folder);
}

const LEFT_OUT = [
  ...[".git", ".env", ".scaffold", ".claude", "node_modules"],
  ...["assets", "build", "doc"],
];

/** The tests have begun and not ended (recorder.js). */
function testing(record) {
  const written = readFileSync(record, "utf8");
  return written !== "" && !written.endsWith('{"end":true}\n');
}

/**
 * Runs the groups that `choose` gives and sets the exit code. `choose` gets a
 * function that lists the test files of a folder of the copied tree.
 *
 * `services`, if there are any, run beside the Zoteros: `start(folder)` begins them
 * with their files in that folder and gives the variables the tests need, `stop()`
 * ends them, also after a failure or an abort. `caseLimit` is longer than any case
 * may take, in milliseconds.
 *
 * A `secret` run knows something that must not stay or be seen (measure-hosted.mjs):
 * its results go with the copy, the terminal shows of a failure the name only, and
 * otherwise what the tests write for it into `<record>.txt`.
 */
export async function runTests({
  command,
  jobs,
  choose,
  services,
  caseLimit = 15 * MINUTE,
  secret = false,
}) {
  if (!existsSync(process.env.ZOTERO_PLUGIN_ZOTERO_BIN_PATH ?? ""))
    fail("Set ZOTERO_PLUGIN_ZOTERO_BIN_PATH to the Zotero executable.");

  // A run that was killed could not clean up after itself.
  for (const name of readdirSync(tmpdir()).filter((n) =>
    n.startsWith(PREFIX),
  )) {
    try {
      process.kill(Number(name.slice(PREFIX.length).split("-")[0]), 0);
    } catch (error) {
      if (error.code !== "ESRCH") continue;
      await stopLeftServices(join(tmpdir(), name));
      removeRun(join(tmpdir(), name));
    }
  }

  const base = mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
  const running = new Set();
  /** The services' start and all groups; after an abort they end early. */
  let working = Promise.resolve();
  let cleaning;
  const cleanUp = () =>
    (cleaning ??= (async () => {
      for (const child of running) child.kill();
      stopZotero(base);
      await working.catch(() => {});
      try {
        await services?.stop();
      } finally {
        removeRun(base);
      }
    })());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"])
    process.on(signal, () => {
      if (cleaning) return;
      console.log("Stopped: the test run is incomplete.");
      cleanUp()
        .catch((error) => console.error(error.message))
        .finally(() => process.exit(1));
    });

  const snapshot = join(base, "snapshot");
  const testFiles = (folder) =>
    readdirSync(join(snapshot, folder)).flatMap(
      (file) => file.match(/^(.+)\.test\.ts$/)?.[1] ?? [],
    );
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const results = secret
    ? join(base, "results")
    : join(root, ".scaffold", "logs", `${command.replace(":", "-")}-${stamp}`);
  let variables = {};

  /** One Zotero from its start to its end. Answers the exit code or "hung". */
  function start(group, folder, record, log) {
    if (cleaning) return "stopped";
    const output = openSync(log, "a");
    // What the tests leave there goes with the copy.
    const temp = join(folder, "temp");
    const child = spawn(
      process.execPath,
      [
        "node_modules/zotero-plugin-scaffold/bin/zotero-plugin.mjs",
        "test",
        "--exit-on-finish",
      ],
      {
        cwd: folder,
        stdio: ["ignore", output, output],
        windowsHide: true,
        env: {
          ...process.env,
          ...variables,
          npm_lifecycle_event: SCRIPTS[group.suite],
          SELECTED_TESTS: group.files.join(","),
          ...{ TEMP: temp, TMP: temp, TMPDIR: temp },
          TEST_RECORD: record,
          TEST_PART: `${group.part}/${group.parts}`,
          ...(!group.window && { MOZ_HEADLESS: "1" }),
        },
      },
    );
    closeSync(output);
    running.add(child);
    return new Promise((done) => {
      let size = 0;
      let since = Date.now();
      let hung = false;
      const told = record.replace(/jsonl$/, "txt");
      let shown = 0;
      const show = () => {
        if (!secret || !existsSync(told)) return;
        const lines = readFileSync(told, "utf8").split("\n").slice(0, -1);
        for (const line of lines.slice(shown)) console.log(line);
        shown = lines.length;
      };
      const timer = setInterval(() => {
        show();
        const now = statSync(record).size;
        if (now !== size) since = Date.now();
        size = now;
        const waited = Date.now() - since;
        if (waited < EDGE_LIMIT || (waited < caseLimit && testing(record)))
          return;
        hung = true;
        child.kill();
      }, 1000);
      child.on("close", (code) => {
        clearInterval(timer);
        show();
        running.delete(child);
        done(hung ? "hung" : code);
      });
    });
  }

  let copies = 0;
  async function run(group) {
    const began = Date.now();
    const folder = join(base, String(++copies)); // short: SQLite limits a path
    const record = join(results, `${group.label}.jsonl`);
    const log = join(results, `${group.label}.log`);
    writeFileSync(record, "");
    mkdirSync(folder); // at once, because the other starts look at it
    await cp(snapshot, folder, { recursive: true });
    mkdirSync(join(folder, "temp"));
    symlinkSync(
      join(root, "node_modules"),
      join(folder, "node_modules"),
      "junction",
    );
    let exit = await start(group, folder, record, log);
    stopZotero(folder);
    let note = "";
    // No test has begun, so this is no second try of a test.
    if (exit === "hung" && !statSync(record).size) {
      note = " (Zotero hung at its start and was started again)";
      exit = await start(group, folder, record, log);
      stopZotero(folder);
    }
    removeCopy(folder);
    const result = verdict(readFileSync(record, "utf8"), exit);
    const seconds = Math.round((Date.now() - began) / 1000);
    const { passed, failed, pending } = result;
    console.log(
      `${result.ok ? "ok  " : "FAIL"} ${group.label}: ${passed} passed, ${failed} failed, ${pending} pending, ${seconds} s${note}`,
    );
    for (const problem of result.problems) console.log(`     ${problem}`);
    // Then the scaffold or the build says why.
    if (!statSync(record).size) console.log(readFileSync(log, "utf8"));
    for (const failure of result.failures) {
      const { name, reason, expected, actual, causes = [] } = failure;
      console.log(`     ${name}`);
      if (secret) continue;
      console.log(`       ${reason}`);
      for (const cause of causes)
        console.log(`       Cause: ${cause.split("\n")[0]}`);
      if (expected !== actual)
        console.log(`       Expected: ${expected}\n       Actual:   ${actual}`);
    }
    return { ...result, label: group.label };
  }

  /** As many groups at a time as the computer has room for, at most `jobs`. Those with
   * windows follow one after the other, when this run is calm: their focus comes too
   * late under load. */
  async function runAll(groups) {
    const done = [];
    const one = async (group) =>
      done.push(
        await run(group).catch((error) => {
          console.log(`FAIL ${group.label}: ${error.stack}`);
          return { ...verdict("", 1), label: group.label };
        }),
      );
    const busy = processors();
    const { free, stop } = memory();
    const most = await sideBySide(
      groups.filter((group) => !group.window),
      {
        jobs,
        look: LOOK,
        room: (running) =>
          hasRoom({
            running,
            young: youngCopies(tmpdir(), PREFIX, GROWN),
            free: free(),
            total: totalmem(),
            busy: busy(),
          }),
        one,
        stopped: () => cleaning,
      },
    ).finally(stop);
    if (most > 1) console.log(`At most ${most} groups ran at a time`);
    for (const group of groups.filter(({ window }) => window))
      if (!cleaning) await one(group);
    return done;
  }

  try {
    const began = Date.now();
    cpSync(root, snapshot, {
      recursive: true,
      filter: (source) => !LEFT_OUT.includes(relative(root, source)),
    });
    // The scaffold downloads this file if it is not there.
    const chai = join(".scaffold", "cache", "chai.js");
    if (existsSync(join(root, chai)))
      cpSync(join(root, chai), join(snapshot, chai));
    const groups = choose(testFiles);
    mkdirSync(results, { recursive: true });
    const work = async () => {
      if (services) {
        const folder = join(base, "services");
        mkdirSync(folder);
        variables = await services.start(folder);
      }
      return runAll(groups);
    };
    const done = await (working = work());
    if (cleaning) return;
    const failed = done.filter((group) => !group.ok);
    const sum = (key) => done.reduce((total, group) => total + group[key], 0);
    writeFileSync(
      join(results, "results.txt"),
      done
        .flatMap((group) =>
          group.results.map(({ state, name }) => `${state} | ${name}\n`),
        )
        .sort()
        .join(""),
    );
    console.log(
      `${sum("passed")} passed, ${sum("failed")} failed, ${sum("pending")} pending in ${done.length} groups, ${Math.round((Date.now() - began) / 1000)} s`,
    );
    if (!secret) console.log(`Logs: ${relative(process.cwd(), results)}`);
    if (failed.length && !secret)
      console.log(
        `FAILED: ${failed.map((group) => group.label).join(", ")}. Run one again alone: npm run ${command} -- ${failed[0].label}`,
      );
    process.exitCode = failed.length ? 1 : 0;
  } catch (error) {
    if (!cleaning) console.error(error.stderr || error.message);
    process.exitCode = 1;
  } finally {
    await cleanUp();
  }
}
