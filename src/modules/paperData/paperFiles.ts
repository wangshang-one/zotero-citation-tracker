import {
  PAPER_FILES,
  PaperStoreStopped,
  type Act,
  type PaperEnvironment,
  type PaperNotices,
  type PaperStep,
  type PaperStopReason,
} from "./contract";
import { sha256Hex } from "../syncHash";
import { claimKey } from "../trackerStore/claimKey";
import { FOREIGN_LOCK_WAIT_MS } from "../trackerStore/boundedConnection";
import {
  configure,
  connect,
  InvalidDatabaseError,
  scalar,
  type Connection,
} from "../trackerStore/database";
import { look, lookWindowsAttributes } from "../trackerStore/look";
import { claims, damaged, stopReason } from "../trackerStore/startupGate";
import { isStoredEntry, same } from "./shapes";

/**
 * The two homes of every act, `papers.log` and `papers.sqlite`, and how each is made whole
 * from the other (`doc/design/PAPER_DATA_DESIGN.md`, decision 18).
 */
const SCHEMA_VERSION = 1;
const SIDECARS = ["", "-wal", "-journal"] as const;
/** Stands behind what a line that was cut short has left, so that it never becomes an act. */
const CUT = " (cut)";

const pathOf = (env: PaperEnvironment, file: keyof typeof PAPER_FILES) =>
  PathUtils.join(env.directory, PAPER_FILES[file]);

/** Any failure of an opening, or with `begun` of an act, as the contract tells it; the cause goes along for the log. */
export function stoppedBy(error: unknown, begun = false): PaperStoreStopped {
  if (error instanceof PaperStoreStopped)
    // One that was made without a look at the act keeps its reason.
    return begun && !error.begun
      ? Object.assign(
          new PaperStoreStopped(error.reason, error.message, begun),
          { cause: error },
        )
      : error;
  const known = stopReason(error);
  const reason: PaperStopReason =
    known === "locked" || known === "disk-full" ? known : "no-access";
  return Object.assign(
    new PaperStoreStopped(
      reason,
      `The data of papers stopped: ${reason}`,
      begun,
    ),
    { cause: error },
  );
}

/* -------------------------------------------------------------- the log --- */

const lineOf = (act: Act) => {
  const json = JSON.stringify(act);
  return `${sha256Hex(json)} ${json}\n`;
};

function actOf(line: Uint8Array): Act | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(line);
    if (!/^[0-9a-f]{64} /.test(text)) return null;
    const json = text.slice(65);
    if (sha256Hex(json) !== text.slice(0, 64)) return null;
    const act = JSON.parse(json) as Act;
    return Number.isSafeInteger(act?.number) &&
      act.number > 0 &&
      Array.isArray(act.entries) &&
      act.entries.length > 0 &&
      act.entries.every(isStoredEntry)
      ? act
      : null;
  } catch {
    return null;
  }
}

interface Log {
  acts: Acts;
  /** Behind the last line feed. */
  tail: Uint8Array;
  /** The last complete line cannot be read, or there is no line at all. */
  endUnknown: boolean;
  /** Complete lines behind the act with the highest number that cannot be read. */
  unreadBehind: number;
}
type Acts = Map<number, Act>;

/** Two acts under one number: the files are not those of one store. */
function put(acts: Acts, act: Act): void {
  const other = acts.get(act.number);
  if (other && !same(other, act)) throw new PaperStoreStopped("damaged");
  acts.set(act.number, act);
}
const highest = (acts: Acts) => Math.max(0, ...acts.keys());

/** All acts of both homes; stops when one is in neither, or when the end is not known. */
function together(stored: Acts | "damaged" | null, log: Log | null) {
  const inDatabase: Acts = stored instanceof Map ? stored : new Map();
  const inLog: Acts = log?.acts ?? new Map();
  const all: Acts = new Map(inLog);
  for (const act of inDatabase.values()) put(all, act);
  const alone = stored === "damaged" || (stored === null && log !== null);
  if (
    all.size !== highest(all) ||
    (alone && (!log || log.endUnknown || log.tail.length > 0))
  )
    throw new PaperStoreStopped("damaged");
  const acts = [...all.values()].sort((a, b) => a.number - b.number);
  return { acts, inDatabase, inLog };
}

async function readLog(env: PaperEnvironment): Promise<Log | null> {
  const path = pathOf(env, "log");
  if (!(await look(path))) return null;
  const bytes = await IOUtils.read(path);
  const acts: Acts = new Map();
  const cut = new TextEncoder().encode(CUT);
  let endUnknown = true;
  let unreadBehind = 0;
  let start = 0;
  for (
    let end = bytes.indexOf(10);
    end >= 0;
    start = end + 1, end = bytes.indexOf(10, start)
  ) {
    const line = bytes.subarray(start, end);
    const act = actOf(line);
    const closed = cut.every(
      (byte, index) => line[line.length - cut.length + index] === byte,
    );
    if (act) {
      if (act.number > highest(acts)) unreadBehind = 0;
      put(acts, act);
    } else if (!closed) unreadBehind++;
    // What was closed off was looked at by an earlier opening, and is no act.
    if (act || !closed) endUnknown = !act;
  }
  return { acts, tail: bytes.slice(start), endUnknown, unreadBehind };
}

/** In one call: Gecko flushes only the bytes that go with the flush. */
const appendLog = (env: PaperEnvironment, text: string) =>
  IOUtils.write(pathOf(env, "log"), new TextEncoder().encode(text), {
    mode: "appendOrCreate",
    flush: true,
  });

/* --------------------------------------------------------- the database --- */

const SCHEMA = `CREATE TABLE entries(
  act INTEGER NOT NULL CHECK (act > 0),
  place INTEGER NOT NULL CHECK (place >= 0),
  entry TEXT NOT NULL CHECK (json_valid(entry)),
  PRIMARY KEY (act, place)) STRICT, WITHOUT ROWID`;

async function insert(db: Connection, act: Act): Promise<void> {
  for (const [place, entry] of act.entries.entries())
    await db.execute("INSERT INTO entries VALUES (?, ?, ?)", [
      act.number,
      place,
      JSON.stringify(entry),
    ]);
}

async function readActs(db: Connection): Promise<Acts> {
  const acts: Acts = new Map();
  const rows = await db.execute(
    "SELECT act, place, entry FROM entries ORDER BY act, place",
  );
  for (const row of rows) {
    const number = row.getResultByIndex(0) as number;
    const entry: unknown = JSON.parse(row.getResultByIndex(2) as string);
    const act = acts.get(number) ?? { number, entries: [] };
    if (!isStoredEntry(entry) || row.getResultByIndex(1) !== act.entries.length)
      throw new InvalidDatabaseError("Invalid entry of the data of papers");
    act.entries.push(entry);
    acts.set(number, act);
  }
  return acts;
}

async function refuseReadOnly(path: string): Promise<void> {
  const stat = await look(path);
  if (
    stat &&
    (stat.type !== "regular" ||
      (stat.permissions !== undefined && !(stat.permissions & 0o222)) ||
      (Zotero.isWin && (await lookWindowsAttributes(path)).readOnly))
  )
    throw new PaperStoreStopped("no-access");
}

const temporary = (env: PaperEnvironment, use: "check" | "new") =>
  `${pathOf(env, "database")}.${env.randomId()}.${use}`;
async function removeDatabase(path: string): Promise<void> {
  for (const suffix of [...SIDECARS, "-shm"])
    await IOUtils.remove(path + suffix, { ignoreAbsent: true });
}
/** What an opening that was ended in the middle has left; only by names of our own. */
async function removeTemporary(env: PaperEnvironment): Promise<void> {
  const name = PAPER_FILES.database.replaceAll(".", "\\.");
  const own = new RegExp(
    `^${name}\\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.(?:check|new)(?:-wal|-shm|-journal)?$`,
  );
  for (const path of await IOUtils.getChildren(env.directory))
    if (own.test(PathUtils.filename(path)))
      await IOUtils.remove(path, { ignoreAbsent: true });
}

/**
 * Looks at a copy, because SQLite changes a file that it opens, and a damaged one is kept
 * as it was found. null: there is none; "damaged": it cannot be read.
 */
async function readDatabase(
  env: PaperEnvironment,
): Promise<Acts | "damaged" | null> {
  const path = pathOf(env, "database");
  await refuseReadOnly(path);
  const there = [];
  for (const suffix of SIDECARS)
    if (await look(path + suffix)) there.push(suffix);
  if (!there.length) return null;
  const copy = temporary(env, "check");
  try {
    for (const suffix of there)
      await IOUtils.copy(path + suffix, copy + suffix);
    const db = await connect(copy);
    try {
      const version = await scalar<number>(db, "PRAGMA user_version");
      if (version > SCHEMA_VERSION) throw new PaperStoreStopped("newer");
      const integrity = await scalar<string>(db, "PRAGMA integrity_check(1)");
      if (integrity !== "ok" || version !== SCHEMA_VERSION)
        throw new InvalidDatabaseError(
          "Invalid database of the data of papers",
        );
      return await readActs(db);
    } finally {
      await db.close();
    }
  } catch (error) {
    if (!damaged(error)) throw error;
    Zotero.logError(error as Error);
    return "damaged";
  } finally {
    await removeDatabase(copy);
  }
}

/** Makes the database anew from the acts and puts the damaged one, if any, aside. */
async function rebuild(
  env: PaperEnvironment,
  acts: Act[],
  step: (step: PaperStep) => Promise<void>,
): Promise<string | null> {
  const path = pathOf(env, "database");
  const made = temporary(env, "new");
  await step("before-repair");
  try {
    const db = await connect(made);
    try {
      await db.execute("PRAGMA synchronous=FULL");
      await db.executeTransaction(async () => {
        await db.execute(SCHEMA);
        for (const act of acts) await insert(db, act);
        await db.execute(`PRAGMA user_version=${SCHEMA_VERSION}`);
        await step("in-repair");
      });
    } finally {
      await db.close();
    }
    let kept: string | null = null;
    for (const suffix of SIDECARS) {
      if (!(await look(path + suffix))) continue;
      if (!kept) {
        await step("before-set-aside");
        const at = new Date(env.now()).toISOString().replace(/[:.]/g, "-");
        kept = `papers-${at}-${env.randomId()}.sqlite`;
        await IOUtils.makeDirectory(pathOf(env, "aside"), {
          ignoreExisting: true,
        });
      }
      await IOUtils.move(
        path + suffix,
        PathUtils.join(pathOf(env, "aside"), kept + suffix),
        { noOverwrite: true },
      );
    }
    if (kept) await step("after-set-aside");
    await IOUtils.move(made, path, { noOverwrite: true });
    await step("after-repair");
    return kept;
  } finally {
    await removeDatabase(made);
  }
}

/** The database in use. It is held until it is closed, also against another program. */
async function openDatabase(path: string): Promise<Connection> {
  const db = await connect(path);
  try {
    await db.execute("PRAGMA locking_mode=EXCLUSIVE");
    await db.execute("BEGIN IMMEDIATE", [], FOREIGN_LOCK_WAIT_MS);
    await db.execute("ROLLBACK");
    await configure(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

/* ------------------------------------------------------------- together --- */

export interface PaperFiles {
  acts: Act[];
  notices: Omit<PaperNotices, "notUnderstood">;
  /** The log, flushed, then the database; only then the act has succeeded. */
  write(act: Act): Promise<void>;
  close(): Promise<void>;
}

export async function openPaperFiles(
  env: PaperEnvironment,
): Promise<PaperFiles> {
  const key = claimKey(pathOf(env, "database"));
  if (claims.has(key)) throw new PaperStoreStopped("locked");
  claims.add(key);
  try {
    return await openClaimed(env, () => claims.delete(key));
  } catch (error) {
    claims.delete(key);
    throw stoppedBy(error);
  }
}

async function openClaimed(
  env: PaperEnvironment,
  release: () => void,
): Promise<PaperFiles> {
  const step = async (at: PaperStep) => env.step?.(at);
  await IOUtils.makeDirectory(env.directory, {
    createAncestors: true,
    ignoreExisting: true,
  });
  await removeTemporary(env);
  await refuseReadOnly(pathOf(env, "log"));

  // First whether it can be made whole: nothing has been changed until here.
  const stored = await readDatabase(env);
  const found = together(stored, await readLog(env));
  let databaseSetAside: string | null = null;
  if (!(stored instanceof Map))
    databaseSetAside = await rebuild(
      env,
      found.acts,
      found.acts.length || stored ? step : async () => {},
    );
  const db = await openDatabase(pathOf(env, "database"));
  try {
    // Now nobody else can write, and only what the files hold now counts.
    const log = await readLog(env);
    const { acts, inDatabase, inLog } = together(await readActs(db), log);
    const missingIn = (home: Acts) =>
      acts.filter(({ number }) => !home.has(number));

    // The log first: what only the database has stands there before the database changes.
    const again = missingIn(inLog);
    const tail = log?.tail ?? new Uint8Array();
    let lastAct: PaperNotices["lastAct"] = "whole";
    if (tail.length) {
      const before = highest(inLog) + log!.unreadBehind;
      if (highest(inDatabase) <= before)
        lastAct =
          missingIn(inDatabase).length || highest(inDatabase) < before
            ? "may-be-lost"
            : "unfinished";
    }
    if (tail.length || again.length) {
      await step("before-repair");
      const text = (tail.length ? CUT + "\n" : "") + again.map(lineOf).join("");
      await appendLog(env, text);
      await step("after-repair");
    }

    const missing = missingIn(inDatabase);
    if (missing.length) {
      await step("before-repair");
      await db.executeTransaction(async () => {
        for (const act of missing) await insert(db, act);
        await step("in-repair");
      });
      await step("after-repair");
    }
    return {
      acts,
      notices: { actsWrittenAgain: again.length, databaseSetAside, lastAct },
      async write(act) {
        await step("before-log");
        await appendLog(env, lineOf(act));
        await step("after-log");
        await db.executeTransaction(() => insert(db, act));
        await step("after-commit");
      },
      async close() {
        // A database that did not close may still write: then the claim stays.
        await db.close();
        release();
      },
    };
  } catch (error) {
    await db.close();
    throw error;
  }
}
