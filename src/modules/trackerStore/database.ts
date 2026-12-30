import { isSyncUuid } from "../syncUuid";
import { canonicalUtcTimestamp } from "../syncPrimitives";
import {
  StoreStoppedError,
  type StoreEnvironment,
  type StoreStep,
} from "./contract";
import { VERSION_RULE } from "./workVersions";
import {
  DatabaseStatementError,
  discardNative,
  ENDLESS_WAIT_MS,
  guardedConnection,
  openInterruptible,
} from "./boundedConnection";

type Parameter = string | number | null;
export type Parameters = Parameter[] | Record<string, Parameter>;
export interface Row {
  getResultByIndex(index: number): unknown;
}
export interface Connection {
  execute(sql: string, params?: Parameters, wait?: number): Promise<Row[]>;
  executeTransaction<T>(action: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
interface SQLiteModule {
  wrapStorageConnection(options: {
    connection: mozIStorageAsyncConnection;
  }): Promise<Pick<Connection, "execute" | "close">>;
  shutdown: {
    addBlocker(name: string, callback: () => Promise<void>): void;
    removeBlocker(callback: () => Promise<void>): void;
  };
}
export const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
) as unknown as { Sqlite: SQLiteModule };

export const SCHEMA_VERSION = 1;
export async function scalar<T>(
  db: Connection,
  sql: string,
  params?: Parameter[],
): Promise<T> {
  return (await db.execute(sql, params))[0]?.getResultByIndex(0) as T;
}

export const getMeta = (db: Connection, key: string) =>
  scalar<string | null>(db, "SELECT value FROM meta WHERE key=?", [key]);

export async function setMeta(
  db: Connection,
  key: string,
  value: string,
): Promise<void> {
  await db.execute(
    "INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [key, value],
  );
}

export const yieldThread = () => Zotero.Promise.delay(0);
export const BATCH_SIZE = 1000;

export async function step(
  env: StoreEnvironment,
  point: StoreStep,
): Promise<void> {
  try {
    await env.step?.(point);
  } catch (cause) {
    throw new StoreStoppedError("Tracker store failed at " + point, { cause });
  }
}

export async function connect(
  path: string,
  readOnly = false,
): Promise<Connection> {
  const native = await openInterruptible(path, readOnly);
  try {
    return guardedConnection(
      native,
      await Sqlite.wrapStorageConnection({ connection: native }),
    );
  } catch (error) {
    await discardNative(native);
    throw error;
  }
}

export async function configure(db: Connection): Promise<void> {
  await db.execute("PRAGMA journal_mode=WAL", [], ENDLESS_WAIT_MS);
  await db.execute("PRAGMA synchronous=FULL");
  await db.execute("PRAGMA foreign_keys=ON");
}

const stamped = (name: string) => `${name} TEXT CHECK (${name} IS NULL OR
  (json_valid(${name}) AND json_type(${name}, '$.stamp.sequence') IS 'integer'
   AND json_extract(${name}, '$.stamp.sequence') BETWEEN 1 AND 9007199254740991
   AND json_type(${name}, '$.stamp.writer') IS 'integer'
   AND json_type(${name}, '$.value') IS NOT NULL))`;
const writerReference = (name: string) =>
  `${name}_writer INTEGER GENERATED ALWAYS AS (json_extract(${name}, '$.stamp.writer')) VIRTUAL REFERENCES writers(id)`;

const uuidCheck =
  "length(uuid)=36 AND uuid=lower(uuid) AND uuid NOT GLOB '*[^0-9a-f-]*' AND " +
  "substr(uuid,9,1)='-' AND substr(uuid,14,1)='-' AND substr(uuid,19,1)='-' AND substr(uuid,24,1)='-' AND " +
  "length(replace(uuid,'-',''))=32 AND substr(uuid,15,1) GLOB '[1-5]' AND substr(uuid,20,1) GLOB '[89ab]'";
const workCheck = "name GLOB 'W[0-9]*' AND substr(name, 2) NOT GLOB '*[^0-9]*'";
const boolCheck = (name: string) =>
  `CHECK (${name} IS NULL OR json_type(${name}, '$.value') IN ('true','false'))`;
const objectCheck = (name: string) =>
  `CHECK (${name} IS NULL OR json_type(${name}, '$.value') IS 'object')`;
const pathCheck = (kind: "items" | "collections") =>
  `CHECK (length(path)>length('/${kind}/')+8 AND
    substr(path,-${kind.length + 10},${kind.length + 2})='/${kind}/' AND
    substr(path,-8) NOT GLOB '*[^A-Z0-9]*' AND
    (path GLOB 'users/*' OR path GLOB 'groups/*'))`;
const timestampCheck = (name: string) =>
  `CHECK (${name} IS NULL OR (${name} GLOB '*T??:??:??.???Z' AND length(${name}) IN (24,27)))`;
const value = (name: string) =>
  `CASE WHEN ${name} IS NOT NULL THEN json_set(${name}, '$.stamp.writer', (SELECT uuid FROM writers WHERE id=json_extract(${name}, '$.stamp.writer'))) END`;
const field = (name: string) => `'${name}', json(${value(name)})`;

/** SQL: rows of a library without a Zotero account never leave this computer. */
export const leaves = (path: string) => `${path} NOT GLOB 'users/local/*'`;
/** SQL: more is known of the row than its path or its ID. */
export const knownPaper =
  "(seed IS NOT NULL OR startedAt IS NOT NULL OR monitored IS NOT NULL OR lastCheck IS NOT NULL OR coverage IS NOT NULL)";
export const knownWork = "(mark IS NOT NULL OR facts IS NOT NULL)";

const schema = [
  "CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID",
  `CREATE TABLE writers(id INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE CHECK (${uuidCheck})) STRICT`,
  `CREATE TABLE collections(path TEXT PRIMARY KEY ${pathCheck("collections")}, ${stamped("monitored")} NOT NULL ${boolCheck("monitored")}, ${writerReference("monitored")}) STRICT, WITHOUT ROWID`,
  `CREATE TABLE papers(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE ${pathCheck("items")},
    ${stamped("monitored")} ${boolCheck("monitored")},
    seed TEXT CHECK(seed IS NULL OR (seed GLOB 'W[0-9]*' AND substr(seed,2) NOT GLOB '*[^0-9]*')),
    startedAt TEXT ${timestampCheck("startedAt")}, ${stamped("lastCheck")} ${objectCheck("lastCheck")}, ${stamped("coverage")} ${objectCheck("coverage")},
    ${writerReference("monitored")},${writerReference("lastCheck")},${writerReference("coverage")},
    unread INTEGER NOT NULL DEFAULT 0 CHECK (unread >= 0),
    known INTEGER NOT NULL DEFAULT 0 CHECK (known >= 0)) STRICT`,
  `CREATE TABLE works(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE CHECK (${workCheck}),
    ${stamped("mark")} ${boolCheck("mark")}, ${stamped("facts")} ${objectCheck("facts")}, title_key TEXT,
    ${writerReference("mark")},${writerReference("facts")}) STRICT`,
  "CREATE INDEX work_titles ON works(title_key) WHERE title_key IS NOT NULL",
  `CREATE TABLE relationships(paper INTEGER NOT NULL REFERENCES papers(id),
    work INTEGER NOT NULL REFERENCES works(id), firstSeen TEXT NOT NULL ${timestampCheck("firstSeen")},
    alert INTEGER NOT NULL CHECK (alert IN (0,1)), PRIMARY KEY(paper,work)) STRICT, WITHOUT ROWID`,
  "CREATE INDEX relationships_work ON relationships(work,paper)",
  "CREATE INDEX relationships_alert ON relationships(paper,work) WHERE alert=1",
  "CREATE INDEX relationships_seen ON relationships(paper,firstSeen,work) WHERE alert=0",
  `CREATE TABLE outbox(id INTEGER PRIMARY KEY, op TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL CHECK (json_valid(payload))) STRICT`,
  `CREATE VIEW collection_records AS SELECT path AS key, json_object('path',path,${field("monitored")}) AS record FROM collections`,
  `CREATE VIEW paper_records AS SELECT path AS key, json_object('path',path,'seed',seed,'startedAt',startedAt,
    ${field("monitored")},${field("lastCheck")},${field("coverage")}) AS record FROM papers
    WHERE ${knownPaper}`,
  `CREATE VIEW work_records AS SELECT name AS key, json_object('id',name,${field("mark")},${field("facts")}) AS record
    FROM works WHERE ${knownWork}`,
  `CREATE VIEW relationship_records AS SELECT p.path AS key, w.name AS subkey,
    json_object('paper',p.path,'work',w.name,'firstSeen',r.firstSeen,'alert',json(CASE r.alert WHEN 1 THEN 'true' ELSE 'false' END)) AS record
    FROM papers p CROSS JOIN relationships r ON r.paper=p.id CROSS JOIN works w ON w.id=r.work`,
];

export async function initialize(
  path: string,
  store: string,
  date: string,
): Promise<Connection> {
  const db = await connect(path);
  try {
    await configure(db);
    await db.executeTransaction(async () => {
      for (const statement of schema) await db.execute(statement);
      for (const [key, value] of Object.entries({
        store,
        date,
        counter: "0",
        clock: "0",
        account: "null",
        cursor: "null",
        versionRule: VERSION_RULE,
      })) {
        await setMeta(db, key, value);
      }
      await db.execute(`PRAGMA user_version=${SCHEMA_VERSION}`);
    });
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export interface DatabaseInfo {
  store: string;
  counter: number;
  date: string;
  empty: boolean;
}

export class InvalidDatabaseError extends Error {}

// Preserve the original exception for callers and the log. If rollback
// failed, even a corruption diagnostic cannot justify replacing a file.
const incompleteChecks = new WeakSet<object>();
export function rollbackFailed(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && incompleteChecks.has(error)
  );
}

// With views present, SQLite in Zotero 11 skips the free list and unowned
// pages. Only examined copies and rebuilt files enter this transaction.
async function checkPages(db: Connection): Promise<void> {
  try {
    // A cancelled BEGIN may already have acquired the transaction.
    await db.execute("BEGIN IMMEDIATE");
    const views = await db.execute(
      "SELECT name FROM main.sqlite_schema WHERE type='view'",
    );
    for (const row of views) {
      const name = String(row.getResultByIndex(0)).replaceAll('"', '""');
      await db.execute('DROP VIEW main."' + name + '"');
    }
    await checkIntegrity(db);
  } catch (error) {
    await rollbackCheck(db, error);
    throw error;
  }
  await rollbackCheck(db);
}

async function rollbackCheck(db: Connection, first?: unknown): Promise<void> {
  try {
    await db.execute("ROLLBACK");
  } catch (rollback) {
    const failure = first ?? rollback;
    if (typeof failure === "object" && failure !== null)
      incompleteChecks.add(failure);
    throw failure;
  }
}

async function checkIntegrity(db: Connection): Promise<void> {
  const integrity = await scalar<string>(db, "PRAGMA integrity_check(1)");
  const pageError = /error code\s*[=:]\s*(\d+)/i.exec(integrity);
  if (
    /disk I\/O error|SQLITE_IOERR/i.test(integrity) ||
    (pageError && (Number(pageError[1]) & 0xff) === 10)
  )
    throw new DatabaseStatementError(integrity, 10);
  if (integrity !== "ok")
    throw new InvalidDatabaseError("Invalid tracker database");
}

export async function validateDatabase(db: Connection): Promise<DatabaseInfo> {
  await checkPages(db);
  if (
    (await db.execute("PRAGMA foreign_key_check")).length ||
    (await scalar(db, "PRAGMA user_version")) !== SCHEMA_VERSION
  )
    throw new InvalidDatabaseError("Invalid tracker database");
  const store = await getMeta(db, "store");
  const counterText = await getMeta(db, "counter");
  const clockText = await getMeta(db, "clock");
  const counter = Number(counterText);
  const clock = Number(clockText);
  const date = await getMeta(db, "date");
  const accountText = await getMeta(db, "account");
  const cursorText = await getMeta(db, "cursor");
  let account, cursor;
  try {
    account = JSON.parse(accountText ?? "invalid");
    cursor = JSON.parse(cursorText ?? "invalid");
  } catch {
    throw new InvalidDatabaseError("Invalid tracker metadata");
  }
  if (
    !store ||
    !isSyncUuid(store) ||
    store !== store.toLowerCase() ||
    counterText !== String(counter) ||
    clockText !== String(clock) ||
    !Number.isSafeInteger(counter) ||
    counter < 0 ||
    !Number.isSafeInteger(clock) ||
    clock < 0 ||
    !date ||
    !canonicalUtcTimestamp(date) ||
    (account !== null &&
      (typeof account.id !== "string" ||
        typeof account.documentId !== "string")) ||
    (cursor !== null && typeof cursor !== "string")
  )
    throw new InvalidDatabaseError("Invalid tracker metadata");
  const highestStamp = await scalar<number>(
    db,
    `SELECT coalesce(max(sequence),0) FROM (
    SELECT max(json_extract(monitored,'$.stamp.sequence')) AS sequence FROM collections
    UNION ALL SELECT max(json_extract(monitored,'$.stamp.sequence')) FROM papers
    UNION ALL SELECT max(json_extract(lastCheck,'$.stamp.sequence')) FROM papers
    UNION ALL SELECT max(json_extract(coverage,'$.stamp.sequence')) FROM papers
    UNION ALL SELECT max(json_extract(mark,'$.stamp.sequence')) FROM works
    UNION ALL SELECT max(json_extract(facts,'$.stamp.sequence')) FROM works)`,
  );
  if (clock < highestStamp)
    throw new InvalidDatabaseError("Tracker clock is older than its stamps");
  // A store of schema 1 without the maintained relationship count (left by a
  // development build before it) fails here with 'no such column', which the
  // startup gate classes as damaged: it never opens and fails later.
  await db.execute("SELECT known FROM papers LIMIT 1");
  // Preparing these views also checks that the tables needed by the reader exist.
  for (const view of [
    "paper_records",
    "work_records",
    "collection_records",
    "relationship_records",
  ])
    await db.execute(`SELECT record FROM ${view} LIMIT 1`);
  const empty = !(await scalar(
    db,
    "SELECT EXISTS(SELECT 1 FROM papers UNION ALL SELECT 1 FROM collections UNION ALL SELECT 1 FROM works UNION ALL SELECT 1 FROM outbox)",
  ));
  return { store, counter, date, empty };
}
