import { AUTOMATIC_WRITER } from "./contract";
import type {
  CitationView,
  PaperRecord,
  PaperSummary,
  RecordBatch,
  RecordPage,
  Stamp,
  Stamped,
  StoreSummary,
  WorkFacts,
} from "./contract";
import {
  BATCH_SIZE,
  knownPaper,
  knownWork,
  leaves,
  scalar,
  getMeta,
  setMeta,
  yieldThread,
  type Connection,
} from "./database";
import { compareStamp } from "./mergeRecords";
import { areVersions, titleKey, VERSION_RULE } from "./workVersions";
import { beginAffected } from "./sqlMerge";

const views = {
  collections: "collection_records",
  papers: "paper_records",
  relationships: "relationship_records",
  works: "work_records",
} as const;
type Kind = keyof typeof views;
/** Papers before relationships, for the pages of the whole state. */
export const KINDS = Object.keys(views) as Kind[];

export function decode<T>(text: unknown): T {
  const record = JSON.parse(text as string);
  // A SQL view represents absent optional fields as null. Values inside stamped
  // objects may themselves contain nulls, which must be preserved.
  for (const key of Object.keys(record))
    if (record[key] === null) delete record[key];
  return record as T;
}

/** The key of a row; only a relationship has a second part. */
type Key = [key: string, subkey: string];
const START: Key = ["", ""];

/** The next rows of one kind behind a key, in the order of the keys. */
async function rowsAfter(
  db: Connection,
  kind: Kind,
  [key, subkey]: Key,
  limit: number,
  filter = "true",
  params: string[] = [],
): Promise<{ record: unknown; key: Key }[]> {
  const relationship = kind === "relationships";
  const columns = relationship ? "key,subkey" : "key";
  const after = relationship ? "key>=? AND (key>? OR subkey>?)" : "key>?";
  const rows = await db.execute(
    `SELECT record,${columns} FROM ${views[kind]}
    WHERE ${after} AND ${filter} ORDER BY ${columns} LIMIT ${limit}`,
    [...(relationship ? [key, key, subkey] : [key]), ...params],
  );
  return rows.map((row) => ({
    record: decode(row.getResultByIndex(0)),
    key: [
      row.getResultByIndex(1) as string,
      relationship ? (row.getResultByIndex(2) as string) : "",
    ],
  }));
}

export async function* recordPages(
  db: Connection,
  library?: string,
): AsyncGenerator<RecordBatch> {
  const filter = library ? "substr(key,1,length(?)+1)=?||'/'" : undefined;
  const params = library ? [library, library] : [];
  for (const kind of KINDS) {
    if (library && kind === "works") continue;
    let key = START;
    while (true) {
      const rows = await rowsAfter(db, kind, key, BATCH_SIZE, filter, params);
      if (!rows.length) break;
      yield { [kind]: rows.map((row) => row.record) };
      key = rows[rows.length - 1].key;
      await yieldThread();
    }
  }
}

/** One page of the rows that may leave this computer. `after` names the kind and
 * the key of the last row before the page. The papers of its relationships come on
 * top, so that whoever takes these also learns the seeds. */
export async function page(
  db: Connection,
  after: string | null,
  limit: number,
): Promise<RecordPage> {
  const batch: RecordBatch = {};
  let [kind, key]: [number, Key] = after ? JSON.parse(after) : [0, START];
  let left = limit;
  const papers = new Set<string>();
  for (; kind < KINDS.length; kind++, key = START) {
    const name = KINDS[kind];
    const filter = name === "works" ? undefined : leaves("key");
    while (true) {
      // One row more than the page still takes shows that something follows.
      const size = Math.min(left + 1, BATCH_SIZE);
      const rows = await rowsAfter(db, name, key, size, filter);
      const taken = rows.slice(0, left);
      if (taken.length) {
        ((batch[name] ??= []) as unknown[]).push(
          ...taken.map((row) => row.record),
        );
        key = taken[taken.length - 1].key;
        left -= taken.length;
        if (name === "relationships") {
          const paths = new Set(taken.map((row) => row.key[0]));
          const added = await db.execute(
            `SELECT record FROM paper_records
            WHERE key IN (SELECT j.value FROM json_each(?) j)`,
            [JSON.stringify([...paths].filter((path) => !papers.has(path)))],
          );
          (batch.papers ??= []).push(
            ...added.map((row) => decode<PaperRecord>(row.getResultByIndex(0))),
          );
        }
        if (name === "papers" || name === "relationships")
          for (const row of taken) papers.add(row.key[0]);
      }
      if (rows.length > taken.length)
        return { batch, next: JSON.stringify([kind, key]) };
      if (rows.length < size) break;
      await yieldThread();
    }
  }
  return { batch, next: null };
}

/** SQL: a sum as the server forms it, each value reduced by itself. */
const sum = (value: string) => `coalesce(sum((${value})%2147483647),0)`;
const sequence = (field: string) =>
  sum(`json_extract(${field},'$.stamp.sequence')`);
const flagged = (field: string) =>
  `count(*) FILTER (WHERE json_extract(${field},'$.value'))`;
const number = (id: string) => sum(`CAST(substr(${id},2) AS INTEGER)`);
// The milliseconds are the last three digits before the Z.
const time = (at: string) => sum(`unixepoch(${at})*1000+substr(${at},-4,3)`);

export async function summary(db: Connection): Promise<StoreSummary> {
  return JSON.parse(
    await scalar<string>(
      db,
      `SELECT json_object(
      'collections',(SELECT json_object('rows',count(*),
        'monitored',${flagged("monitored")},
        'monitoredSequence',${sequence("monitored")})
        FROM collections WHERE ${leaves("path")}),
      'papers',(SELECT json_object('rows',count(*),
        'monitored',${flagged("monitored")},
        'monitoredSequence',${sequence("monitored")},
        'lastCheckSequence',${sequence("lastCheck")},
        'coverageSequence',${sequence("coverage")},
        'seed',${number("seed")},'startedAt',${time("startedAt")})
        FROM papers WHERE ${leaves("path")} AND ${knownPaper}),
      'relationships',(SELECT json_object('rows',count(*),
        'alerts',count(*) FILTER (WHERE r.alert),
        'firstSeen',${time("r.firstSeen")},'work',${number("w.name")})
        FROM ${joins} WHERE ${leaves("p.path")}),
      'works',(SELECT json_object('rows',count(*),
        'read',${flagged("mark")},'markSequence',${sequence("mark")},
        'factsSequence',${sequence("facts")},'work',${number("name")})
        FROM works WHERE ${knownWork}),
      'cursor',json((SELECT value FROM meta WHERE key='cursor')),
      'pending',(SELECT count(*) FROM outbox))`,
    ),
  );
}

export async function records(
  db: Connection,
  library?: string,
): Promise<RecordBatch> {
  const result: RecordBatch = {};
  for await (const page of recordPages(db, library)) {
    for (const kind of Object.keys(page) as (keyof RecordBatch)[]) {
      // Each page contains just one record kind.
      const target = (result[kind] ??= []) as unknown[];
      target.push(...page[kind]!);
    }
  }
  return result;
}

export async function paperRecord(
  db: Connection,
  path: string,
): Promise<PaperRecord | undefined> {
  const text = await scalar<string | undefined>(
    db,
    "SELECT record FROM paper_records WHERE key=?",
    [path],
  );
  return text ? decode(text) : undefined;
}

const alert = "(r.alert=1 OR r.firstSeen>p.startedAt)";
const listed =
  "NOT EXISTS(SELECT 1 FROM json_each(p.lastCheck,'$.value.missing') j WHERE j.value=w.name)";
// A bare number can be a Julian day. Round-trip through a day calculation
// as well, since SQLite accepts dates such as February 30 and normalizes them.
// January 1 can stand for a whole year. Adding a year rolls Feb 29 to March 1.
const published = "json_extract(w.facts,'$.value.publicationDate')";
const old = `coalesce(${published} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  AND substr(${published},1,4)<>'0000'
  AND date(${published},'+0 days')=${published}
  AND date(CASE WHEN substr(${published},6)='01-01'
    THEN substr(${published},1,4)||'-12-31' ELSE ${published} END,'+1 year')<substr(r.firstSeen,1,10),0)`;
const ownRead = `coalesce(json_extract(w.mark,'$.value'),${old})=1`;
const joins =
  "relationships r JOIN papers p ON p.id=r.paper JOIN works w ON w.id=r.work";
const mark = (alias: string) => `CASE WHEN ${alias}.mark IS NOT NULL THEN
  json_set(${alias}.mark, '$.stamp.writer', (SELECT uuid FROM writers WHERE id=json_extract(${alias}.mark,'$.stamp.writer'))) END`;
const facts = (alias: string) => `json_extract(${alias}.facts,'$.value')`;

interface VersionMark {
  facts: WorkFacts;
  mark: Stamped<boolean> | null;
}
interface Candidate extends VersionMark {
  work: string;
  listed: boolean;
}
interface CardRow {
  old: boolean;
  work: string;
  firstSeen: string;
  facts: WorkFacts | null;
  mark: Stamped<boolean> | null;
  alert: boolean;
  listed: boolean;
  candidates: Candidate[];
}

function candidateJson(onlyMarked: boolean): string {
  const candidateListed = `EXISTS(SELECT 1 FROM relationships vr WHERE vr.paper=p.id AND vr.work=v.id)
    AND NOT EXISTS(SELECT 1 FROM json_each(p.lastCheck,'$.value.missing') j WHERE j.value=v.name)`;
  const listing = onlyMarked
    ? ""
    : `,'work',v.name,'listed',json(CASE WHEN ${candidateListed} THEN 'true' ELSE 'false' END)`;
  return `(SELECT json_group_array(json_object('facts',json(${facts("v")}),
    'mark',json(${mark("v")})${listing}))
    FROM works v WHERE v.title_key=w.title_key AND v.id<>w.id ${onlyMarked ? "AND v.mark IS NOT NULL" : ""})`;
}

const cardJson = () => `json_object('work',w.name,
  'firstSeen',r.firstSeen,'facts',json(${facts("w")}), 'mark',json(${mark("w")}),
  'old',json(CASE WHEN ${old} THEN 'true' ELSE 'false' END),
  'alert',json(CASE WHEN ${alert} THEN 'true' ELSE 'false' END),
  'listed',json(CASE WHEN ${listed} THEN 'true' ELSE 'false' END),
  'candidates',json(${candidateJson(false)}))`;

function newestMark<T extends VersionMark>(
  facts: WorkFacts | null,
  newest: Stamped<boolean> | null,
  candidates: T[],
  matched?: (candidate: T) => void,
): Stamped<boolean> | null {
  for (const candidate of candidates) {
    if (!facts || !areVersions(facts, candidate.facts)) continue;
    matched?.(candidate);
    if (candidate.mark && (!newest || newer(candidate.mark, newest)))
      newest = candidate.mark;
  }
  return newest;
}

function cardView(row: CardRow): CitationView {
  const versions: string[] = [];
  const versionDois: string[] = [];
  const newest = newestMark(
    row.facts,
    row.mark,
    row.candidates,
    (candidate) => {
      if (candidate.listed) versions.push(candidate.work);
      if (candidate.facts.doi) versionDois.push(candidate.facts.doi);
    },
  );
  const saved =
    newest?.value &&
    newest.stamp.sequence === 1 &&
    newest.stamp.writer === AUTOMATIC_WRITER;
  return {
    work: row.work,
    firstSeen: row.firstSeen,
    facts: row.facts,
    alert: row.alert,
    listed: row.listed,
    unread: row.alert && row.listed && !(newest?.value ?? row.old),
    setAside: !row.alert
      ? null
      : saved
        ? "saved"
        : !newest && row.old
          ? "old"
          : null,
    versions: versions.sort(),
    ...(saved && row.alert && versionDois.length
      ? { versionDois: versionDois.sort() }
      : {}),
  };
}

function newer(
  a: { stamp: Stamp; value: boolean },
  b: { stamp: Stamp; value: boolean },
): boolean {
  const compared = compareStamp(a.stamp, b.stamp);
  return compared > 0 || (compared === 0 && !a.value && b.value);
}

export async function citations(
  db: Connection,
  path: string,
): Promise<CitationView[]> {
  const result: CitationView[] = [];
  let after = 0;
  while (true) {
    const rows = await db.execute(
      `SELECT ${cardJson()},r.work FROM ${joins}
      WHERE p.path=? AND r.work>? ORDER BY r.work LIMIT ${BATCH_SIZE}`,
      [path, after],
    );
    if (!rows.length) return result;
    for (const row of rows)
      result.push(cardView(JSON.parse(row.getResultByIndex(0) as string)));
    after = rows[rows.length - 1].getResultByIndex(1) as number;
    await yieldThread();
  }
}

export async function citation(
  db: Connection,
  path: string,
  work: string,
): Promise<CitationView | undefined> {
  const text = await scalar<string | undefined>(
    db,
    `SELECT ${cardJson()} FROM ${joins} WHERE p.path=? AND w.name=?`,
    [path, work],
  );
  return text ? cardView(JSON.parse(text)) : undefined;
}

export async function summaries(
  db: Connection,
  path?: string,
): Promise<PaperSummary[]> {
  const result: PaperSummary[] = [];
  let after = "";
  while (true) {
    const rows = await db.execute(
      `SELECT json_object('path',p.path,'monitored',json(CASE json_extract(p.monitored,'$.value') WHEN 1 THEN 'true' ELSE 'false' END),
      'seed',p.seed,'startedAt',p.startedAt,'lastCheck',json(CASE WHEN p.lastCheck IS NOT NULL THEN
      json_object('at',json_extract(p.lastCheck,'$.value.at'),'totalCount',json_extract(p.lastCheck,'$.value.totalCount')) END),
      'coverage',json(json_extract(p.coverage,'$.value')),'knownCount',p.known,'unreadCount',p.unread),p.path
      FROM papers p WHERE p.path>? ${path !== undefined ? "AND p.path=?" : ""} ORDER BY p.path LIMIT ${BATCH_SIZE}`,
      path !== undefined ? [after, path] : [after],
    );
    if (!rows.length) return result;
    for (const row of rows)
      result.push(JSON.parse(row.getResultByIndex(0) as string));
    after = rows[rows.length - 1].getResultByIndex(1) as string;
    await yieldThread();
  }
}

export async function collections(
  db: Connection,
): Promise<{ path: string; monitored: boolean }[]> {
  const result: { path: string; monitored: boolean }[] = [];
  let after = "";
  while (true) {
    const rows = await db.execute(
      `SELECT path,json_extract(monitored,'$.value') FROM collections
      WHERE path>? ORDER BY path LIMIT ${BATCH_SIZE}`,
      [after],
    );
    if (!rows.length) return result;
    for (const row of rows)
      result.push({
        path: row.getResultByIndex(0) as string,
        monitored: !!row.getResultByIndex(1),
      });
    after = rows[rows.length - 1].getResultByIndex(0) as string;
    await yieldThread();
  }
}

/** Count own marks in SQL, then adjust only cards with a marked title candidate.
 * The same recount keeps each paper's relationship count (`known`), so that
 * `summaries()` reads one row per paper and counts nothing.
 * Pairing is deliberately evaluated from the current facts, including candidates
 * that have no relationship with this paper.
 */
export async function recount(db: Connection, all = false): Promise<string[]> {
  if (all)
    await db.execute(
      "INSERT OR IGNORE INTO affected_papers SELECT id FROM papers",
    );
  await db.execute(
    "CREATE TEMP TABLE IF NOT EXISTS new_counts(id INTEGER PRIMARY KEY, count INTEGER NOT NULL, known INTEGER NOT NULL DEFAULT 0) STRICT",
  );
  await db.execute("DELETE FROM new_counts");
  await db.execute(`INSERT INTO new_counts(id,count,known) SELECT p.id,
    (SELECT count(*) FROM relationships r JOIN works w ON w.id=r.work
     WHERE r.paper=p.id AND r.alert=1 AND ${listed} AND NOT (${ownRead})) +
    (SELECT count(*) FROM relationships r JOIN works w ON w.id=r.work
     WHERE r.paper=p.id AND r.alert=0 AND r.firstSeen>p.startedAt AND ${listed} AND NOT (${ownRead})),
    (SELECT count(*) FROM relationships r WHERE r.paper=p.id)
    FROM affected_papers a JOIN papers p ON p.id=a.id`);
  let paperId = 0;
  let workId = 0;
  while (true) {
    const rows = await db.execute(
      `SELECT r.paper,r.work,json_object('facts',json(${facts("w")}),
      'mark',json(${mark("w")}), 'ownRead',${ownRead}, 'candidates',json(${candidateJson(true)}))
      FROM affected_papers a
      CROSS JOIN papers p ON p.id=a.id
      CROSS JOIN relationships r ON r.paper=p.id
      CROSS JOIN works w ON w.id=r.work
      WHERE (r.paper,r.work)>(?,?) AND ${alert} AND ${listed}
      AND EXISTS(SELECT 1 FROM works v WHERE v.title_key=w.title_key AND v.id<>w.id AND v.mark IS NOT NULL)
      ORDER BY r.paper,r.work LIMIT ${BATCH_SIZE}`,
      [paperId, workId],
    );
    if (!rows.length) break;
    const adjustments = new Map<number, number>();
    for (const row of rows) {
      const card: {
        facts: WorkFacts | null;
        mark: Stamped<boolean> | null;
        ownRead: number;
        candidates: VersionMark[];
      } = JSON.parse(row.getResultByIndex(2) as string);
      paperId = row.getResultByIndex(0) as number;
      workId = row.getResultByIndex(1) as number;
      const newest = newestMark(card.facts, card.mark, card.candidates);
      const correction = newest ? card.ownRead - Number(newest.value) : 0;
      if (correction)
        adjustments.set(paperId, (adjustments.get(paperId) ?? 0) + correction);
    }
    await db.execute(
      `UPDATE new_counts SET count=count+json_extract(j.value,'$[1]')
      FROM json_each(?) j WHERE new_counts.id=json_extract(j.value,'$[0]')`,
      [JSON.stringify([...adjustments])],
    );
    await yieldThread();
  }
  const wrong = all
    ? (
        await db.execute(
          `SELECT p.path FROM papers p JOIN new_counts n ON p.id=n.id WHERE p.unread<>n.count OR p.known<>n.known ORDER BY p.path`,
        )
      ).map((row) => row.getResultByIndex(0) as string)
    : [];
  await db.execute(
    "UPDATE papers SET unread=n.count,known=n.known FROM new_counts n WHERE papers.id=n.id AND (papers.unread<>n.count OR papers.known<>n.known)",
  );
  return wrong;
}

export async function ensureVersionRule(db: Connection): Promise<void> {
  if ((await getMeta(db, "versionRule")) === VERSION_RULE) return;
  await db.executeTransaction(async () => {
    let after = 0;
    while (true) {
      const rows = await db.execute(
        `SELECT id,json_extract(facts,'$.value') FROM works WHERE id>? ORDER BY id LIMIT ${BATCH_SIZE}`,
        [after],
      );
      if (!rows.length) break;
      const keys = rows.map((row) => {
        after = row.getResultByIndex(0) as number;
        const raw = row.getResultByIndex(1) as string | null;
        return [after, raw ? titleKey(JSON.parse(raw)) : null];
      });
      await db.execute(
        `UPDATE works SET title_key=json_extract(j.value,'$[1]')
        FROM json_each(?) j WHERE works.id=json_extract(j.value,'$[0]')`,
        [JSON.stringify(keys)],
      );
      await yieldThread();
    }
    await beginAffected(db);
    await recount(db, true);
    await setMeta(db, "versionRule", VERSION_RULE);
  });
}
