import {
  StoreInputError,
  StoreSeedConflictError,
  type Coverage,
  type RecordBatch,
  type Stamped,
  type WorkFacts,
} from "./contract";
import {
  BATCH_SIZE,
  getMeta,
  scalar,
  setMeta,
  yieldThread,
  type Connection,
} from "./database";
import { canonicalJson } from "./mergeRecords";
import {
  batchShape,
  cleaned,
  COVERAGE_FIELDS,
  FACTS_FIELDS,
  validateBatch,
} from "./validation";
import { titleKey } from "./workVersions";

const fields = ["monitored", "lastCheck", "coverage", "mark", "facts"] as const;
type Field = (typeof fields)[number];
const seq = (value: string) => `json_extract(${value}, '$.stamp.sequence')`;
const writer = (value: string) =>
  `(SELECT uuid FROM writers WHERE id=json_extract(${value}, '$.stamp.writer'))`;
const content = (value: string) => `json_extract(${value}, '$.value')`;

function incoming(field: Field): string {
  const value = `json_extract(record, '$.${field}')`;
  return `CASE WHEN ${value} IS NOT NULL THEN json_set(${value}, '$.stamp.writer',
    (SELECT id FROM writers WHERE uuid=json_extract(${value}, '$.stamp.writer'))) END`;
}

/** SQL: the value `next` of a field replaces the value `old`. */
export function wins(
  field: Field,
  old: string = field,
  next = "excluded." + field,
): string {
  let tie = `${content(next)} > ${content(old)} COLLATE BINARY`;
  if (field === "mark") tie = `${content(next)} < ${content(old)}`;
  if (field === "lastCheck") {
    const size = (value: string) =>
      `json_array_length(${value}, '$.value.missing')`;
    tie = `(${size(next)} < ${size(old)} OR (${size(next)} = ${size(old)} AND ${tie}))`;
  }
  return `(${next} IS NOT NULL AND (${old} IS NULL OR
    (${seq(next)}, ${writer(next)}) > (${seq(old)}, ${writer(old)}) OR
    ((${seq(next)}, ${writer(next)}) = (${seq(old)}, ${writer(old)}) AND ${tie})))`;
}
const assignment = (field: Field) =>
  `${field}=CASE WHEN ${wins(field)} THEN excluded.${field} ELSE ${field} END`;

export async function beginAffected(db: Connection): Promise<void> {
  for (const table of ["affected_papers", "affected_works"]) {
    await db.execute(
      `CREATE TEMP TABLE IF NOT EXISTS ${table}(id INTEGER PRIMARY KEY) STRICT`,
    );
    await db.execute(`DELETE FROM ${table}`);
  }
  await db.execute(
    "CREATE TEMP TABLE IF NOT EXISTS incoming(record TEXT NOT NULL) STRICT",
  );
}

async function stage(db: Connection, rows: unknown[]): Promise<void> {
  await db.execute("DELETE FROM incoming");
  await db.execute("INSERT INTO incoming SELECT j.value FROM json_each(?) j", [
    canonicalJson(rows),
  ]);
  await registerStamps(db);
}

async function registerStamps(db: Connection): Promise<void> {
  for (const field of fields) {
    await db.execute(`INSERT OR IGNORE INTO writers(uuid)
      SELECT DISTINCT json_extract(record, '$.${field}.stamp.writer') FROM incoming
      WHERE json_type(record, '$.${field}')='object'`);
  }
  const highest = await scalar<number>(
    db,
    `SELECT coalesce(max(highest),0) FROM
    (SELECT max(${fields.map((field) => `coalesce(json_extract(record, '$.${field}.stamp.sequence'),0)`).join(",")}) AS highest FROM incoming)`,
  );
  const clock = Number(await getMeta(db, "clock"));
  if (highest > clock) await setMeta(db, "clock", String(highest));
}

async function affectWorkTitles(db: Connection): Promise<void> {
  await db.execute(`INSERT OR IGNORE INTO affected_works
    SELECT id FROM works WHERE name IN (SELECT json_extract(record,'$.id') FROM incoming)
    UNION SELECT candidate.id FROM incoming i JOIN works own ON own.name=json_extract(i.record,'$.id')
    JOIN works candidate ON candidate.title_key=own.title_key`);
}

async function mergePart(
  db: Connection,
  kind: keyof RecordBatch,
): Promise<boolean> {
  const path = "json_extract(record,'$.path')";
  if (kind === "collections") {
    await db.execute(`INSERT INTO collections(path,monitored) SELECT ${path},${incoming("monitored")}
      FROM incoming WHERE true ON CONFLICT(path) DO UPDATE SET ${assignment("monitored")} WHERE ${wins("monitored")}`);
  } else if (kind === "papers") {
    const conflict = await scalar<string>(
      db,
      `SELECT path FROM (
      SELECT ${path} AS path,json_extract(record,'$.seed') AS seed FROM incoming
      UNION ALL SELECT p.path,p.seed FROM papers p JOIN incoming i ON p.path=json_extract(i.record,'$.path'))
      WHERE seed IS NOT NULL GROUP BY path HAVING count(DISTINCT seed)>1 LIMIT 1`,
    );
    if (conflict) throw new StoreSeedConflictError(conflict);
    await db.execute(`INSERT INTO papers(path,seed,startedAt,monitored,lastCheck,coverage)
      SELECT ${path},json_extract(record,'$.seed'),json_extract(record,'$.startedAt'),
      ${incoming("monitored")},${incoming("lastCheck")},${incoming("coverage")} FROM incoming WHERE true
      ON CONFLICT(path) DO UPDATE SET seed=coalesce(seed,excluded.seed),
      startedAt=coalesce(min(startedAt,excluded.startedAt),startedAt,excluded.startedAt),
      ${assignment("monitored")},${assignment("lastCheck")},${assignment("coverage")}
      WHERE (seed IS NULL AND excluded.seed IS NOT NULL) OR
      (excluded.startedAt IS NOT NULL AND (startedAt IS NULL OR excluded.startedAt<startedAt))
      OR ${wins("monitored")} OR ${wins("lastCheck")} OR ${wins("coverage")}`);
  } else if (kind === "works") {
    await affectWorkTitles(db);
    await db.execute(`INSERT INTO works(name,mark,facts,title_key)
      SELECT json_extract(record,'$.id'),${incoming("mark")},${incoming("facts")},json_extract(record,'$.titleKey')
      FROM incoming WHERE true ON CONFLICT(name) DO UPDATE SET
      ${assignment("mark")}, ${assignment("facts")},
      title_key=CASE WHEN ${wins("facts")} THEN excluded.title_key ELSE title_key END
      WHERE ${wins("mark")} OR ${wins("facts")}`);
  } else {
    const unbound = await scalar<string>(
      db,
      `SELECT json_extract(record,'$.paper') FROM incoming WHERE NOT EXISTS
      (SELECT 1 FROM papers WHERE path=json_extract(record,'$.paper') AND seed IS NOT NULL)
      LIMIT 1`,
    );
    if (unbound)
      throw new StoreInputError(
        "Relationship of a paper without a seed: " + unbound,
      );
    await db.execute(
      "INSERT OR IGNORE INTO works(name) SELECT DISTINCT json_extract(record,'$.work') FROM incoming",
    );
    await db.execute(`INSERT INTO relationships(paper,work,firstSeen,alert)
      SELECT p.id,w.id,json_extract(record,'$.firstSeen'),json_extract(record,'$.alert')
      FROM incoming JOIN papers p ON p.path=json_extract(record,'$.paper')
      JOIN works w ON w.name=json_extract(record,'$.work') WHERE true
      ON CONFLICT(paper,work) DO UPDATE SET firstSeen=min(firstSeen,excluded.firstSeen),alert=max(alert,excluded.alert)
      WHERE excluded.firstSeen<firstSeen OR excluded.alert>alert`);
  }
  const changed = !!(await scalar(db, "SELECT changes()"));
  if (kind === "works") await affectWorkTitles(db);
  if (kind === "papers" || kind === "relationships") {
    const key = kind === "papers" ? "path" : "paper";
    await db.execute(`INSERT OR IGNORE INTO affected_papers SELECT id FROM papers
      WHERE path IN (SELECT json_extract(record,'$.${key}') FROM incoming)`);
  }
  return changed;
}

const cleanedField = <T extends Coverage | WorkFacts>(
  field: Stamped<T> | undefined,
  fields: readonly (keyof T)[],
) => field && { ...field, value: cleaned(field.value, fields) };

/** The valid rows with clean texts, and works with the key of their title. */
function prepared(batch: RecordBatch): unknown[] {
  if (batch.papers)
    return batch.papers.map((row) => ({
      ...row,
      coverage: cleanedField(row.coverage, COVERAGE_FIELDS),
    }));
  if (batch.works)
    return batch.works.map((row) => {
      const facts = cleanedField(row.facts, FACTS_FIELDS);
      return { ...row, facts, titleKey: facts ? titleKey(facts.value) : null };
    });
  return batch.collections ?? batch.relationships ?? [];
}

/** Both ordinary writes and replay use this merge inside their transaction. */
export async function mergeBatch(
  db: Connection,
  batch: RecordBatch,
): Promise<boolean> {
  batchShape(batch);
  let changed = false;
  for (const kind of [
    "collections",
    "papers",
    "relationships",
    "works",
  ] as const) {
    const rows = batch[kind] ?? [];
    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      const chunk = { [kind]: rows.slice(offset, offset + BATCH_SIZE) };
      validateBatch(chunk);
      await stage(db, prepared(chunk));
      changed = (await mergePart(db, kind)) || changed;
      await yieldThread();
    }
  }
  return changed;
}

export async function finishAffected(db: Connection): Promise<void> {
  await db.execute(`INSERT OR IGNORE INTO affected_papers SELECT DISTINCT r.paper FROM affected_works a
    JOIN relationships r ON r.work=a.id`);
}
