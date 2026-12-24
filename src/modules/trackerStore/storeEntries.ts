import {
  type CursorAdvance,
  type LibraryMove,
  type LogEntry,
  type OutboxEntry,
  type RecordBatch,
  type StoreAccount,
} from "./contract";
import {
  BATCH_SIZE,
  getMeta,
  leaves,
  scalar,
  setMeta,
  yieldThread,
  type Connection,
} from "./database";
import { mergeBatch } from "./sqlMerge";
import { decode, KINDS, recordPages } from "./readStore";
import { libraryMove } from "./validation";

export async function account(db: Connection): Promise<StoreAccount | null> {
  return JSON.parse((await getMeta(db, "account"))!);
}

export async function cursor(db: Connection): Promise<string | null> {
  return JSON.parse((await getMeta(db, "cursor"))!);
}

async function enqueue(
  db: Connection,
  operationId: string,
  batch: RecordBatch,
): Promise<void> {
  // SQL assembles the entry, so that a large one is no single text on the main
  // thread.
  await db.execute(
    "CREATE TEMP TABLE IF NOT EXISTS outgoing(kind TEXT NOT NULL,record TEXT NOT NULL) STRICT",
  );
  await db.execute("DELETE FROM outgoing");
  for (const kind of KINDS) {
    const rows = batch[kind] ?? [];
    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      await db.execute(
        "INSERT INTO outgoing SELECT ?,j.value FROM json_each(?) j",
        [kind, JSON.stringify(rows.slice(offset, offset + BATCH_SIZE))],
      );
      await yieldThread();
    }
  }
  const paths = {
    collections: "$.path",
    papers: "$.path",
    relationships: "$.paper",
    works: undefined,
  };
  const rows = KINDS.map((kind) => {
    const path = paths[kind];
    const filter = path
      ? ` AND ${leaves(`json_extract(record,'${path}')`)}`
      : "";
    return `'${kind}',json((SELECT json_group_array(json(record)) FROM outgoing WHERE kind='${kind}'${filter}))`;
  });
  await db.execute(
    `INSERT OR IGNORE INTO outbox(op,payload) SELECT :op,payload FROM
    (SELECT json_object(${rows.join(",")}) AS payload)
    WHERE EXISTS(SELECT 1 FROM json_each(payload) j WHERE json_array_length(j.value)>0)`,
    { op: operationId },
  );
}

/** The oldest entries that hold at most `rows` rows together, and at least one.
 * SQL adds up their rows and stops at the first entry that is too much. */
export async function outbox(
  db: Connection,
  rows: number,
): Promise<OutboxEntry[]> {
  const size = KINDS.map(
    (kind) => `coalesce(json_array_length(o.payload,'$.${kind}'),0)`,
  ).join("+");
  const found = await db.execute(
    `WITH RECURSIVE taken(id,total) AS (
      SELECT * FROM (SELECT o.id,${size} FROM outbox o ORDER BY o.id LIMIT 1)
      UNION ALL SELECT o.id,total+${size} FROM taken JOIN outbox o
        ON o.id=(SELECT min(n.id) FROM outbox n WHERE n.id>taken.id)
        WHERE total+${size}<=:rows)
    SELECT o.op,o.payload FROM taken JOIN outbox o ON o.id=taken.id ORDER BY o.id`,
    { rows },
  );
  const entries: OutboxEntry[] = [];
  for (const row of found) {
    const operationId = row.getResultByIndex(0) as string;
    const payload = JSON.parse(row.getResultByIndex(1) as string);
    entries.push(
      payload.whole
        ? { operationId, whole: true }
        : { operationId, batch: payload },
    );
    if (entries.length % 100 === 0) await yieldThread();
  }
  return entries;
}

/** Runs in one transaction, so that the entries go and the cursor moves together
 * or not at all. */
export async function acknowledge(
  db: Connection,
  operationIds: string[],
  advance?: CursorAdvance,
): Promise<void> {
  const ids = [...new Set(operationIds)];
  const named = "op IN (SELECT j.value FROM json_each(?) j)";
  const parameters = [JSON.stringify(ids)];
  const found = await scalar<number>(
    db,
    `SELECT count(*) FROM outbox WHERE ${named}`,
    parameters,
  );
  await db.execute(`DELETE FROM outbox WHERE ${named}`, parameters);
  // An entry that is gone was sent before a new link or a `rejoin`: its answer
  // says nothing about the cursor that began then.
  if (
    advance &&
    ids.length &&
    found === ids.length &&
    ((await cursor(db)) ?? "0") === advance.from
  )
    await setMeta(db, "cursor", JSON.stringify(advance.to));
}

function renamed(batch: RecordBatch, move: LibraryMove): RecordBatch {
  const path = (old: string) => move.to + old.slice(move.from.length);
  return {
    collections: batch.collections?.map((row) => ({
      ...row,
      path: path(row.path),
    })),
    papers: batch.papers?.map((row) => ({ ...row, path: path(row.path) })),
    relationships: batch.relationships?.map((row) => ({
      ...row,
      paper: path(row.paper),
    })),
  };
}

export async function movedBatch(
  db: Connection,
  move: LibraryMove,
): Promise<RecordBatch> {
  libraryMove(move);
  const result: RecordBatch = {};
  for await (const page of recordPages(db, move.from)) {
    const moved = renamed(page, move);
    for (const kind of ["collections", "papers", "relationships"] as const) {
      if (moved[kind])
        ((result[kind] ??= []) as unknown[]).push(...moved[kind]!);
    }
  }
  // A replay also needs facts and marks of moved relationships.
  let after = "";
  while (true) {
    const rows = await db.execute(
      `SELECT record,key FROM work_records
      WHERE key>? AND EXISTS(SELECT 1 FROM works w JOIN relationships r ON r.work=w.id
      JOIN papers p ON p.id=r.paper WHERE w.name=key AND substr(p.path,1,length(?)+1)=?||'/')
      ORDER BY key LIMIT 1000`,
      [after, move.from, move.from],
    );
    if (!rows.length) break;
    for (const row of rows)
      (result.works ??= []).push(decode(row.getResultByIndex(0)));
    after = rows[rows.length - 1].getResultByIndex(1) as string;
    await yieldThread();
  }
  return result;
}

export async function applyMove(
  db: Connection,
  move: LibraryMove,
): Promise<void> {
  libraryMove(move);
  for await (const page of recordPages(db, move.from))
    await mergeBatch(db, renamed(page, move));
  await db.execute(
    "DELETE FROM relationships WHERE paper IN (SELECT id FROM papers WHERE substr(path,1,length(?)+1)=?||'/')",
    [move.from, move.from],
  );
  for (const table of ["papers", "collections"])
    await db.execute(
      `DELETE FROM ${table} WHERE substr(path,1,length(?)+1)=?||'/'`,
      [move.from, move.from],
    );
}

/** Replay never draws a new stamp or operation ID. */
export async function applyEntry(
  db: Connection,
  entry: LogEntry,
): Promise<void> {
  if (entry.move) await applyMove(db, entry.move);
  if (entry.batch) await mergeBatch(db, entry.batch);
  if ("account" in entry) {
    await db.execute("DELETE FROM outbox");
    await setMeta(db, "cursor", "null");
    await setMeta(db, "account", JSON.stringify(entry.account));
    if (entry.account)
      await db.execute(
        `INSERT INTO outbox(op,payload) VALUES(?,'{"whole":true}')`,
        [entry.operationId],
      );
  } else if (entry.batch && (await account(db))) {
    await enqueue(db, entry.operationId, entry.batch);
  }
  const counter = Number(await getMeta(db, "counter"));
  if (entry.n > counter) await setMeta(db, "counter", String(entry.n));
  await setMeta(db, "date", entry.at);
}
