import { look, LookFailure, lookWindowsAttributes } from "./look";
import {
  type OpenOptions,
  type StoreEnvironment,
  type StopReason,
  type StoreOpening,
  StoreStoppedError,
} from "./contract";
import { logFor, pathOf, readLog, type ParsedLog } from "./changeLog";
import { claimKey } from "./claimKey";
import {
  configure,
  connect,
  InvalidDatabaseError,
  scalar,
  SCHEMA_VERSION,
  Sqlite,
  validateDatabase,
  type Connection,
} from "./database";
import { LocalTrackerStore } from "./localTrackerStore";
import { ensureVersionRule } from "./readStore";
import {
  discard,
  emptyScratch,
  placeRebuilt,
  preview,
  replay,
  scratchCopy,
  type Scratch,
} from "./recovery";

import { aside, companions, removeScratch, renewCopy, tidy } from "./storeCopy";
import {
  DatabaseLockTimeout,
  DatabaseStatementError,
  FOREIGN_LOCK_WAIT_MS,
  NativeCloseError,
} from "./boundedConnection";

type Problem = Extract<StoreOpening, { kind: "choice" }>["problem"];
class GateStop extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

function stopReason(error: unknown): StopReason | undefined {
  if (error instanceof LookFailure)
    return stopReason(error.original) ?? "io-error";
  if (error instanceof GateStop) return error.reason;
  if (error instanceof DatabaseLockTimeout) return "locked";
  if (error instanceof DatabaseStatementError) {
    if (error.sqliteCode === 5 || error.sqliteCode === 6) return "locked";
    if (error.sqliteCode === 13) return "disk-full";
    if ([3, 8, 14].includes(error.sqliteCode)) return "no-access";
    return undefined;
  }
  if ((error as { result?: number })?.result === Cr.NS_ERROR_STORAGE_IOERR)
    return undefined;
  const message = String(error).toLowerCase();
  if (
    /no space|disk.full|database or disk is full|no_device_space|sqlite_full|quotaexceedederror/.test(
      message,
    )
  )
    return "disk-full";
  if (
    /locked|sqlite_busy|storage_busy|sqlite_locked|database is busy|sharing violation/.test(
      message,
    )
  )
    return "locked";
  if (
    /permission|access(?: is)? denied|access_denied|notallowederror|nomodificationallowederror|read.only|readonly|sqlite_cantopen|unable to open database/.test(
      message,
    )
  )
    return "no-access";
  return undefined;
}

function damaged(error: unknown): boolean {
  if (error instanceof InvalidDatabaseError) return true;
  if ((error as { result?: number })?.result === Cr.NS_ERROR_STORAGE_IOERR)
    return false;
  if (error instanceof DatabaseStatementError)
    return (
      [11, 26].includes(error.sqliteCode) ||
      (error.sqliteCode === 1 &&
        /no such (table|column)|malformed|schema|not a database/i.test(
          error.message,
        ))
    );
  return /file_corrupted|storage_corrupt|not a database|database disk image is malformed/i.test(
    String(error),
  );
}

type Examined<T> =
  { kind: "valid"; value: T } | { kind: "absent" | "damaged" | "unreadable" };

async function examine<T>(
  path: string,
  read: () => Promise<T>,
): Promise<Examined<T>> {
  const stat = await look(path);
  if (!stat) return { kind: "absent" };
  if (
    stat.type !== "regular" ||
    (stat.permissions !== undefined && !(stat.permissions & 0o222)) ||
    (Zotero.isWin && (await lookWindowsAttributes(path)).readOnly)
  )
    throw new GateStop("no-access");
  try {
    return { kind: "valid", value: await read() };
  } catch (error) {
    if (error instanceof NativeCloseError || stopReason(error)) throw error;
    // The question or the message about it names no cause.
    Zotero.logError(error as Error);
    return { kind: damaged(error) ? "damaged" : "unreadable" };
  }
}

interface Probe {
  db: Connection;
  reader?: Connection;
}

async function closeProbe({ db, reader }: Probe): Promise<void> {
  try {
    await db.close();
  } finally {
    await reader?.close();
  }
}

/** Keep the read-only connection until the probing writer is closed: otherwise
 * closing the writer could checkpoint the original WAL before the user decides.
 */
async function probeWrite(path: string): Promise<Probe> {
  const reader = (await look(path + "-wal"))
    ? await connect(path, true)
    : undefined;
  let writer: Connection | undefined;
  try {
    if (reader) {
      await reader.execute("BEGIN", [], FOREIGN_LOCK_WAIT_MS);
      await reader.execute(
        "SELECT count(*) FROM meta",
        [],
        FOREIGN_LOCK_WAIT_MS,
      );
    }
    writer = await connect(path);
    await writer.execute("BEGIN IMMEDIATE", [], FOREIGN_LOCK_WAIT_MS);
    await writer.execute("ROLLBACK", [], FOREIGN_LOCK_WAIT_MS);
    return { db: writer, reader };
  } catch (error) {
    try {
      await writer?.close();
    } finally {
      await reader?.close();
    }
    throw error;
  }
}

async function inspectDatabase(
  env: StoreEnvironment,
  path: string,
  keepProbe: boolean,
): Promise<Examined<{ scratch: Scratch; probe?: Probe }>> {
  return examine(path, async () => {
    const temporary = await scratchCopy(env, path);
    let db: Connection | undefined;
    try {
      db = await connect(temporary);
      const version = await scalar<number>(db, "PRAGMA user_version");
      if (version > SCHEMA_VERSION) throw new GateStop("newer-schema");
      const info = await validateDatabase(db);
      const probe = await probeWrite(path);
      if (!keepProbe) await closeProbe(probe);
      return {
        scratch: { path: temporary, db, info },
        probe: keepProbe ? probe : undefined,
      };
    } catch (error) {
      try {
        await db?.close();
      } finally {
        await removeScratch(temporary);
      }
      throw error;
    }
  });
}

type ExaminedDatabase = Awaited<ReturnType<typeof inspectDatabase>>;

function valid<T>(file: Examined<T>): T | undefined {
  return file.kind === "valid" ? file.value : undefined;
}

function chooseSource(
  database: ExaminedDatabase,
  copy: ExaminedDatabase,
  logFile: Examined<ParsedLog>,
  orphan: boolean,
  options: OpenOptions,
) {
  const db = valid(database)?.scratch;
  const previous = valid(copy)?.scratch;
  const log: ParsedLog = valid(logFile) ?? {
    lines: [],
    intact: false,
    lastNumber: 0,
  };
  const unreadable = [database, copy, logFile].some(
    (file) => file.kind === "unreadable",
  );
  const older =
    !!db &&
    !!previous &&
    (db.info.store !== previous.info.store ||
      db.info.counter < previous.info.counter);
  const rebuild = !db || older;
  const base = rebuild ? previous : db;
  const selection = base
    ? logFor(log, base.info.store, base.info.counter)
    : {
        entries: log.lines
          .map(({ entry }) => entry)
          .filter((entry) => entry !== undefined)
          .sort((a, b) => a.n - b.n),
        complete: false,
      };
  if (unreadable && !rebuild) selection.complete = false;
  const first =
    !options.expectExisting &&
    logFile.kind === "absent" &&
    ((database.kind === "absent" && copy.kind === "absent" && !orphan) ||
      (!!db &&
        db.info.empty &&
        db.info.counter === 0 &&
        (copy.kind === "absent" ||
          (!!previous &&
            previous.info.empty &&
            previous.info.counter === 0 &&
            previous.info.store === db.info.store))));
  const problem: Problem | undefined = unreadable
    ? "unreadable"
    : first
      ? undefined
      : !db || older
        ? db
          ? "older"
          : database.kind === "damaged"
            ? "damaged"
            : "missing"
        : selection.complete
          ? undefined
          : log.header?.store === db?.info.store &&
              log.header!.base > db!.info.counter
            ? "older"
            : "incomplete-log";
  return { base, rebuild, selection, first, problem, log };
}

const claims = ((
  Zotero as unknown as { zoteroCraftStoreClaims?: Set<string> }
).zoteroCraftStoreClaims ??= new Set<string>());

export function storeClaimed(key: string): boolean {
  const former = (
    Zotero as unknown as { citationTrackerStoreClaims?: Set<string> }
  ).citationTrackerStoreClaims;
  return claims.has(key) || !!former?.has(key);
}

export async function gate(
  env: StoreEnvironment,
  options: OpenOptions = {},
): Promise<StoreOpening> {
  const key = claimKey(env.directory);
  if (storeClaimed(key)) return { kind: "stopped", reason: "already-open" };
  claims.add(key);
  let released = false;
  const release = () => {
    if (!released) claims.delete(key);
    released = true;
  };
  const scratch = new Set<Scratch>();
  let probe: Probe | undefined;
  let live: Connection | undefined;
  let started = false;
  const dispose = async () => {
    const tasks = [...scratch].map(discard);
    scratch.clear();
    if (probe) {
      tasks.push(closeProbe(probe));
      probe = undefined;
    }
    const results = await Promise.allSettled(tasks);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  };
  // Until handoff, a close may already have failed inside a probe or rebuild.
  const finish = async (cause?: unknown) => {
    const results = await Promise.allSettled([dispose(), live?.close()]);
    if (cause instanceof NativeCloseError) throw cause;
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
    release();
  };
  const fail = async (error: unknown): Promise<never> => {
    await finish(error);
    throw new StoreStoppedError("Tracker store opening failed", {
      cause: error,
    });
  };
  const finalize = async (
    preserveCopy: boolean,
    preserveLog: boolean,
    recovered?: Extract<StoreOpening, { kind: "open" }>["recovered"],
  ): Promise<StoreOpening> => {
    await ensureVersionRule(live!);
    await renewCopy(live!, env, { preserveCopy, preserveLog });
    await dispose();
    await tidy(env).catch(() => {});
    const store = new LocalTrackerStore(live!, env, release);
    live = undefined;
    return { kind: "open", store, ...(recovered ? { recovered } : {}) };
  };
  const place = async (candidate: Scratch, recovery: boolean) => {
    if (probe) {
      await closeProbe(probe);
      probe = undefined;
    }
    scratch.delete(candidate);
    try {
      live = await placeRebuilt(env, candidate, recovery);
    } finally {
      await removeScratch(candidate.path);
    }
  };
  const take = async () => {
    const current = probe!;
    probe = undefined;
    live = current.db;
    await current.reader?.close();
    await configure(live);
  };

  try {
    // A refused look must stop before SQLite or a scratch copy changes the directory.
    for (const file of ["database", "copy", "log"] as const)
      for (const path of companions(pathOf(env, file))) await look(path);
    await IOUtils.makeDirectory(env.directory, {
      createAncestors: true,
      ignoreExisting: true,
    });
    const database = await inspectDatabase(env, pathOf(env, "database"), true);
    const db = valid(database);
    if (db) {
      scratch.add(db.scratch);
      probe = db.probe;
    }
    const copy = await inspectDatabase(env, pathOf(env, "copy"), false);
    const previous = valid(copy);
    if (previous) scratch.add(previous.scratch);
    const logFile = await examine(pathOf(env, "log"), () => readLog(env));
    const orphan = Boolean(
      database.kind === "absent" &&
      ((await look(pathOf(env, "database") + "-wal")) ||
        (await look(pathOf(env, "database") + "-journal"))),
    );
    const decision = chooseSource(database, copy, logFile, orphan, options);
    const { base, rebuild, selection, first, log } = decision;
    let problem = decision.problem;
    if (first) {
      started = true;
      if (db) await take();
      else await place(await emptyScratch(env), false);
      return await finalize(false, false);
    }

    const candidate = base
      ? rebuild || problem || selection.entries.length
        ? base
        : undefined
      : selection.entries.length
        ? await emptyScratch(env, log.header?.store)
        : undefined;
    if (candidate) scratch.add(candidate);
    const examined = candidate
      ? await preview(candidate, selection.entries, selection.complete, !base)
      : undefined;
    if (examined) {
      selection.entries = examined.applied;
      selection.complete = examined.restorable.complete;
      if (!problem && !selection.complete) problem = "incomplete-log";
    }
    const preserveCopy = copy.kind === "damaged" || copy.kind === "unreadable";
    const preserveLog = !selection.complete || !log.intact;
    const restoreSource = async (): Promise<StoreOpening> => {
      started = true;
      if (rebuild) await place(candidate!, true);
      else {
        await take();
        await replay(live!, selection.entries);
      }
      return finalize(
        preserveCopy,
        preserveLog,
        rebuild ? examined?.restorable : undefined,
      );
    };

    if (
      !problem ||
      (problem !== "unreadable" &&
        rebuild &&
        previous &&
        examined?.restorable.complete &&
        examined.linked)
    )
      return await restoreSource();
    if (problem === "unreadable" && !examined) {
      await finish();
      return { kind: "stopped", reason: "io-error" };
    }

    let decided = false;
    const decide = () => {
      if (decided) throw new Error("Tracker store choice already resolved");
      decided = true;
      Sqlite.shutdown.removeBlocker(cancel);
    };
    const cancel = async () => {
      if (decided) return;
      decide();
      await finish();
    };
    Sqlite.shutdown.addBlocker("Zotero Craft pending recovery", cancel);
    return {
      kind: "choice",
      problem,
      ...(examined
        ? {
            restorable: examined.restorable,
            restore: async () => {
              decide();
              try {
                return await restoreSource();
              } catch (error) {
                return fail(error);
              }
            },
          }
        : {}),
      startEmpty: async () => {
        decide();
        try {
          started = true;
          await dispose();
          await aside(env, [
            ...companions(pathOf(env, "database")),
            ...companions(pathOf(env, "copy")),
            pathOf(env, "log"),
          ]);
          await place(await emptyScratch(env), false);
          return await finalize(false, false);
        } catch (error) {
          return fail(error);
        }
      },
      cancel,
    };
  } catch (error) {
    const reason = !started ? stopReason(error) : undefined;
    if (reason) {
      await finish(error).catch((closeError: unknown) =>
        Zotero.logError(closeError as Error),
      );
      return { kind: "stopped", reason, error };
    }
    return fail(error);
  }
}
