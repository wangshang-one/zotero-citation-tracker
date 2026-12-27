import { look } from "./look";
import {
  StoreInputError,
  StoreSeedConflictError,
  type LogEntry,
  type Restorable,
  type StoreEnvironment,
} from "./contract";
import { account, applyEntry } from "./storeEntries";
import { beginAffected, finishAffected } from "./sqlMerge";
import { recount } from "./readStore";
import {
  configure,
  connect,
  getMeta,
  initialize,
  scalar,
  validateDatabase,
  step,
  type Connection,
  type DatabaseInfo,
} from "./database";
import { aside, companions, flushSQLite, removeScratch } from "./storeCopy";
import { pathOf } from "./changeLog";

export interface Scratch {
  path: string;
  db: Connection;
  info: DatabaseInfo;
}

export async function scratchCopy(
  env: StoreEnvironment,
  source: string,
): Promise<string> {
  const path = PathUtils.join(
    env.directory,
    "examine-" + env.randomId() + ".sqlite",
  );
  try {
    await IOUtils.copy(source, path);
    if (await look(source + "-wal"))
      await IOUtils.copy(source + "-wal", path + "-wal");
    if (await look(source + "-journal"))
      await IOUtils.copy(source + "-journal", path + "-journal");
    return path;
  } catch (error) {
    await removeScratch(path);
    throw error;
  }
}

export async function emptyScratch(
  env: StoreEnvironment,
  store?: string,
): Promise<Scratch> {
  const path = PathUtils.join(
    env.directory,
    "rebuild-" + env.randomId() + ".sqlite",
  );
  const db = await initialize(
    path,
    store ?? env.randomId(),
    new Date(env.now()).toISOString(),
  ).catch(async (error) => {
    await removeScratch(path);
    throw error;
  });
  try {
    return { path, db, info: await validateDatabase(db) };
  } catch (error) {
    try {
      await db.close();
    } finally {
      await removeScratch(path);
    }
    throw error;
  }
}

export async function discard(scratch: Scratch): Promise<void> {
  try {
    await scratch.db.close();
  } finally {
    await removeScratch(scratch.path);
  }
}

export async function replay(
  db: Connection,
  entries: LogEntry[],
  previewOnly = false,
  skipInvalid = false,
): Promise<LogEntry[]> {
  return db.executeTransaction(async () => {
    await beginAffected(db);
    const applied: LogEntry[] = [];
    let counter = Number(await getMeta(db, "counter"));
    for (const entry of entries) {
      if (entry.n <= counter) continue;
      if (!previewOnly) {
        await applyEntry(db, entry);
        applied.push(entry);
        counter = entry.n;
        continue;
      }
      await db.execute("SAVEPOINT log_entry");
      try {
        await applyEntry(db, entry);
        await db.execute("RELEASE log_entry");
        applied.push(entry);
        counter = entry.n;
      } catch (error) {
        await db.execute("ROLLBACK TO log_entry");
        await db.execute("RELEASE log_entry");
        if (!(
          error instanceof StoreInputError ||
          error instanceof StoreSeedConflictError
        ))
          throw error;
        if (!skipInvalid) break;
      }
    }
    await finishAffected(db);
    await recount(db);
    return applied;
  });
}

export async function preview(
  scratch: Scratch,
  entries: LogEntry[],
  complete: boolean,
  skipInvalid = false,
): Promise<{ restorable: Restorable; linked: boolean; applied: LogEntry[] }> {
  await configure(scratch.db);
  const applied = await replay(scratch.db, entries, true, skipInvalid);
  const restoredAccount = await account(scratch.db);
  return {
    restorable: {
      date: applied.at(-1)?.at ?? scratch.info.date,
      changes: applied.length,
      papers: await scalar<number>(
        scratch.db,
        "SELECT count(*) FROM paper_records",
      ),
      complete: complete && entries.length === applied.length,
      account: restoredAccount,
    },
    linked: !!restoredAccount,
    applied,
  };
}

/** A rebuilt file is self-contained and checked before the original is moved. */
export async function placeRebuilt(
  env: StoreEnvironment,
  scratch: Scratch,
  recovery = true,
): Promise<Connection> {
  try {
    await validateDatabase(scratch.db);
    if (
      (await scalar<number>(scratch.db, "PRAGMA wal_checkpoint(TRUNCATE)")) !==
      0
    )
      throw new Error("Rebuilt database could not be checkpointed");
  } finally {
    await scratch.db.close();
  }
  await flushSQLite(scratch.path);
  const destination = pathOf(env, "database");
  if (recovery) {
    await step(env, "before-set-aside");
    await aside(env, companions(destination));
    await step(env, "before-rebuilt-placed");
  }
  await IOUtils.move(scratch.path, destination, { noOverwrite: true });
  if (recovery) await step(env, "after-rebuilt-placed");
  const db = await connect(destination);
  try {
    await configure(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
