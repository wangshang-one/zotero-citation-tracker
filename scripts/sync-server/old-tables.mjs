// The means of the tests that remove the tables of the old synchronization: what an old
// computer holds, uploads and imports, a project with both synchronizations, the two
// ways in which a user runs a script, and a picture of a whole database.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fromSource, mergeAll, root, sample, User } from "./client.mjs";
import { quoted } from "./cluster.mjs";

// Modules beside the import and the batches look at these parts of Zotero when they are
// loaded. What is taken from them here uses none.
globalThis.IOUtils ??= {};
globalThis.ChromeUtils ??= { importESModule: () => ({}) };
const {
  chunkSyncCitationsV2,
  convertLegacyState,
  folded,
  parts,
  serializeObservedSyncLogicalClock,
  serializeSyncBundleV2,
  sortedJson,
} =
  await fromSource(`export { chunkSyncCitationsV2, serializeSyncBundleV2 } from "./src/modules/syncBundleV2";
export { serializeObservedSyncLogicalClock } from "./src/modules/syncLogicalClock";
export { sortedJson } from "./src/modules/syncPrimitives";
export { convertLegacyState } from "./src/modules/trackerStore/legacyConversion";
export { folded, parts } from "./src/modules/trackerStore/syncBatches";`);

export const BASELINE = join(
  root,
  "supabase/baselines/citation_tracker_sync_v2.sql",
);
export const PRODUCT = join(root, "supabase/sync/citation_tracker_sync.sql");

/** Old devices, in the order of their ids, which decides between equal sequences. */
export const [ONE, TWO, RETIRED] = ["1f1f1f1f", "2e2e2e2e", "3d3d3d3d"].map(
  (part) => `${part}-0000-4000-8000-000000000000`,
);
const [ACCOUNT, OTHER_ACCOUNT, FILLER] = [1, 2, 3].map(
  (n) => `a0000000-0000-4000-8000-00000000000${n}`,
);
/** What is nobody's business outside the project: the script may not show it. */
const PRIVATE = {
  title: "Secret title",
  doi: "10.1000/secret",
  email: "somebody@example.invalid",
  computer: "Somebody's computer",
  library: /(?:users|groups)\//,
  work: /\bW\d{3,}\b/,
};
export function assertPrivate(text) {
  for (const [name, value] of Object.entries(PRIVATE))
    assert(
      typeof value === "string" ? !text.includes(value) : !value.test(text),
      `the script shows no ${name}: ${text.slice(0, 500)}`,
    );
}

// What an old computer holds ------------------------------------------------------

/** When a snapshot was last written, if a case says nothing else. All times of a case
 * are milliseconds after it. */
export const WRITTEN = Date.parse("2026-12-24T10:00:00.000Z");
export const HOUR = 3_600_000;
const time = (offset) => new Date(WRITTEN + offset).toISOString();
const START = -240 * HOUR;

/**
 * The state of an old computer in short:
 * - `targets`: by path `[monitored, sequence, device]`
 * - `papers`: by path `{ seed, works }`, `works` by id `[read, sequence, device]`
 * The device is `ONE` when it is left out.
 */
const stamped = ([, sequence, deviceId = ONE]) => ({ sequence, deviceId });

/** The state in the old format, by the old code, which validates it. `limit` is the
 * most works of one chunk. */
function bundleOf(state, { documentId, deviceId, limit }) {
  const checked = time(START + HOUR);
  const citations = Object.entries(state.papers).map(
    ([path, { seed, works }]) => [
      path,
      {
        seedOpenAlexId: seed,
        initializedAt: time(START),
        lastCheckedAt: checked,
        totalCount: Object.keys(works).length,
        works: Object.fromEntries(
          Object.entries(works).map(([work, read]) => [
            work,
            {
              firstSeenAt: checked,
              read: { value: read[0], stamp: stamped(read) },
            },
          ]),
        ),
      },
    ],
  );
  const { citationManifests, chunks } = chunkSyncCitationsV2(
    documentId,
    Object.fromEntries(citations),
    limit,
  );
  return serializeSyncBundleV2({
    format: "citation-tracker-canonical-bundle",
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId,
      updatedAt: checked,
      updatedBy: deviceId,
      maxSequence: Number.MAX_SAFE_INTEGER,
      targets: Object.fromEntries(
        Object.entries(state.targets).map(([path, value]) => [
          path,
          {
            kind: path.includes("/items/") ? "paper" : "collection",
            monitored: value[0],
            stamp: stamped(value),
          },
        ]),
      ),
      // It names another work than the history, which is no conflict and not compared.
      coverageRecords: Object.fromEntries(
        Object.keys(state.papers).map((path) => [
          path,
          {
            source: "openalex",
            identifier: PRIVATE.doi,
            status: "supported",
            assessedAt: checked,
            seedOpenAlexId: "W8888",
            stamp: { sequence: 1, deviceId: ONE },
          },
        ]),
      ),
      citationManifests,
    },
    chunks,
  });
}

/** What the old version uploads. `change` gets the document and its chunks and makes
 * of them what the old client never writes, but the old functions take. */
function uploadOf(state, { change, generation, ...options }) {
  const bundle = JSON.parse(bundleOf(state, options));
  change?.(bundle.document, Object.values(bundle.chunks));
  const encoded = (value) => {
    const text = `${JSON.stringify(sortedJson(value), null, 2)}\n`;
    return { text, hash: createHash("sha256").update(text).digest("hex") };
  };
  const chunks = Object.fromEntries(
    Object.entries(bundle.chunks).map(([hash, chunk]) => [
      hash,
      {
        ...encoded(chunk),
        paper: chunk.paperPath,
        workCount: Object.keys(chunk.works).length,
      },
    ]),
  );
  for (const { chunks: references } of Object.values(
    bundle.document.citationManifests,
  ))
    for (const reference of references) {
      const { hash, workCount } = chunks[reference.hash];
      Object.assign(reference, { hash, workCount });
    }
  // Another time than that of the server, which alone counts.
  const writtenAt = time(START);
  const snapshot = {
    format: "citation-tracker-device-snapshot",
    schemaVersion: 2,
    deviceId: options.deviceId,
    generation,
    writtenAt,
    document: bundle.document,
  };
  return { ...encoded(snapshot), writtenAt, chunks: Object.values(chunks) };
}

/** The local files of the computer. `added` are papers and collections that it has in
 * its own lists since then, whatever the synchronized state says. */
function filesOf(state, added) {
  const LIBRARIES = { 1: "users/7", 5: "groups/9" };
  const ref = (path) => {
    const [, library, key] = /^(.*)\/\w+\/(\w+)$/.exec(path);
    const libraryID = library === LIBRARIES[1] ? 1 : 5;
    assert.equal(LIBRARIES[libraryID], library);
    return { libraryID, key };
  };
  const { title } = PRIVATE;
  const list = (kind, name) =>
    Object.entries({
      ...Object.fromEntries(
        Object.entries(state.targets)
          .filter(([, [monitored]]) => monitored)
          .map(([path]) => [path, START]),
      ),
      ...added,
    })
      .filter(([path]) => path.includes(`/${kind}/`))
      .map(([path, at]) => ({
        ...ref(path),
        [name]: title,
        addedAt: time(at),
      }));
  const items = Object.entries(state.papers).map(([path, { seed, works }]) => {
    const { libraryID, key } = ref(path);
    return [
      `${libraryID}:${key}`,
      {
        seedOpenAlexId: seed,
        seenWorkIds: Object.keys(works),
        unreadWorkIds: Object.keys(works).filter((work) => !works[work][0]),
        initializedAt: time(START),
        lastCheckedAt: time(START + HOUR),
        totalCount: Object.keys(works).length,
        zoteroItem: { libraryID, key, title, doi: PRIVATE.doi },
      },
    ];
  });
  const documentId = randomUUID();
  return {
    payload: {
      monitoredPapers: JSON.stringify({ papers: list("items", "title") }),
      monitoredCollections: JSON.stringify({
        collections: list("collections", "name"),
      }),
      citationState: JSON.stringify({
        version: 2,
        items: Object.fromEntries(items),
        unboundLegacySeeds: {},
        recoveryPending: false,
      }),
      citationCoverageState: "",
      syncCanonicalState: bundleOf(state, { documentId, deviceId: ONE }),
      syncDocumentId: documentId,
      syncLogicalClockState: serializeObservedSyncLogicalClock(
        Number.MAX_SAFE_INTEGER,
        "",
      ),
    },
    generationId: null,
    revision: 1,
    libraries: LIBRARIES,
    notInZotero: { items: [], collections: [] },
  };
}

/** What the old list of computers calls one. */
export const nameOf = (id) => `${PRIVATE.computer} ${id[0]}`;

/** A computer with the old version: the calls of supabaseSyncTransactionV2.ts, in their
 * order. What it uploads is what the test says; it merges nothing. */
export class Computer {
  constructor(user, id) {
    Object.assign(this, { user, id });
  }

  async #call(name, args) {
    await this.user.become();
    const list = Object.entries(args).map(
      ([key, value]) =>
        `p_${key} => ${typeof value === "number" ? value : quoted(value)}`,
    );
    return this.user.session.json(
      `select to_jsonb(r) from public.citation_tracker_${name}(${list.join(", ")}) r`,
    );
  }

  register() {
    return this.#call("register_device", {
      device_id: this.id,
      display_name: nameOf(this.id),
      platform: "WINNT",
      app_version: "0.21.0",
    });
  }

  retire(id) {
    return this.#call("retire_device", {
      retiring_device_id: this.id,
      device_id: id,
    });
  }

  /** Takes away the chunks that no snapshot names, and retired snapshots. */
  maintain() {
    return this.#call("maintain_storage", { device_id: this.id });
  }

  /** One pass; it is `givenUp` after the chunks. */
  async pass(state, { change, limit, givenUp } = {}) {
    await this.register();
    const rows = (columns, table) =>
      this.user.session.json(
        `select coalesce(jsonb_agg(to_jsonb(t)), '[]')
         from (select ${columns} from public.citation_tracker_${table}) t`,
      );
    const [{ document_id }] = await rows("document_id", "accounts");
    const own = (
      await rows("device_id, generation, revision", "snapshots")
    ).find((row) => row.device_id === this.id);
    const there = new Set(
      (await rows("chunk_hash", "citation_chunks")).map(
        (row) => row.chunk_hash,
      ),
    );
    const documentId = document_id ?? randomUUID();
    const generation = (own?.generation ?? 0) + 1;
    const deviceId = this.id;
    const upload = uploadOf(state, {
      ...{ change, limit, documentId, deviceId, generation },
    });
    for (const chunk of upload.chunks.filter(({ hash }) => !there.has(hash)))
      await this.#call("put_citation_chunk", {
        device_id: deviceId,
        document_id: documentId,
        paper_path: chunk.paper,
        work_count: chunk.workCount,
        payload_text: chunk.text,
        chunk_hash: chunk.hash,
      });
    if (!givenUp)
      await this.#call("put_snapshot", {
        device_id: deviceId,
        expected_revision: own?.revision ?? 0,
        document_id: documentId,
        generation,
        app_version: "0.21.0",
        written_at: upload.writtenAt,
        payload_text: upload.text,
        payload_hash: upload.hash,
      });
  }
}

const [FIELD, RECORD] = ["\u001F", "\u001E"];

/** The SQL editor of Supabase sends the whole text at once and shows the last result only.
 * Here `\gexec` stands in for it, as an assumption, until the script has run once in the
 * editor of a real project. psql takes a file statement by statement and, called plainly,
 * goes on after an error. */
export const WAYS = ["the SQL editor", "psql"];

/** One database that a case has for itself. */
export class Project {
  #sessions = [];

  constructor(cluster, name) {
    Object.assign(this, { cluster, name });
  }

  async connect(login = "authenticator") {
    const session = await this.cluster.connect(this.name, login);
    this.#sessions.push(session);
    return session;
  }

  async open() {
    this.admin = await this.connect("supabase_admin");
    /** `postgres`, to whom both synchronizations belong. */
    this.owner = await this.connect("postgres");
    this.first = await this.connect();
    this.second = await this.connect();
    this.user = new User(this.first, ACCOUNT);
    this.other = new User(this.first, OTHER_ACCOUNT);
    return this;
  }

  async close() {
    await Promise.all(this.#sessions.map((session) => session.close()));
  }

  /** An old computer uploads. The functions can only write the present, so the owner
   * of the tables sets the time of the snapshot afterwards. */
  async uploads(id, state, { user = this.user, at = 0, ...options } = {}) {
    await new Computer(user, id).pass(state, options);
    await this.owner.run(
      `update public.citation_tracker_snapshots set updated_at = '${time(at)}'
       where device_id = '${id}' and user_id = '${user.id}'`,
    );
  }

  async retires(id, user = this.user) {
    const computer = new Computer(user, ONE);
    await computer.register();
    await computer.retire(id);
  }

  /** An updated computer imports its old state and links itself. */
  async imports(state, { user = this.user, added } = {}) {
    await user.join();
    const batches = [...convertLegacyState(filesOf(state, added))];
    assert.deepEqual(
      batches.flatMap(({ leftOut = [] }) => leftOut),
      [],
    );
    const rows = folded(batches);
    for (const part of parts(rows)) await user.push(part);
  }

  /** Decisions in the new version at that time: `[monitored]` by path, `[read]` by work. */
  async decides(at, { targets = {}, marks = {} }, user = this.user) {
    const stamp = { sequence: WRITTEN + at, writer: randomUUID() };
    const rows = (kind) =>
      Object.entries(targets)
        .filter(([path]) => path.includes(`/${kind}/`))
        .map(([path, value]) => ({ path, monitored: { value, stamp } }));
    await user.join();
    await user.push({
      collections: rows("collections"),
      papers: rows("items"),
      works: Object.entries(marks).map(([id, value]) => ({
        id,
        mark: { value, stamp },
      })),
    });
  }

  /**
   * Starts a script as the user does, on a new connection of `postgres`. `ended` gives
   * the SQLSTATE and the whole message of its first error (00000 when it had none), what
   * it showed, and what it left the connection in.
   */
  async start(text, way = WAYS[0], login = "postgres") {
    const session = await this.cluster.connect(this.name, login);
    const pid = await session.pid();
    await session.run(
      [
        "\\pset fieldsep '\\037'",
        "\\pset recordsep '\\036'",
        "\\pset footer off",
        "\\pset tuples_only off",
        "\\set VERBOSITY verbose",
      ].join("\n"),
    );
    let command;
    if (way === WAYS[0])
      command = `\\set SHOW_ALL_RESULTS off\nselect ${quoted(text)} \\gexec`;
    else {
      const file = join(this.cluster.folder, `${randomUUID()}.sql`);
      await writeFile(file, text);
      command = `\\i ${quoted(file.replaceAll("\\", "/"))}`;
    }
    const run = async () => {
      // After an open transaction or one that failed, `run` itself still answers.
      const shown = await session.run(command);
      const [, state, message] =
        /ERROR: {2}(\w{5}): (.*?)\n(?:[A-Z]+: {2}|psql:|$)/s.exec(
          session.said,
        ) ?? [];
      const left = await this.admin.run(
        `select state from pg_stat_activity where pid = ${pid}`,
      );
      await session.close();
      return { state: state ?? "00000", message, left, shown };
    };
    return { pid, ended: run() };
  }

  async run(text, way, login) {
    return (await this.start(text, way, login)).ended;
  }

  /** Everything of the database but the system's own objects, by name: catalog rows
   * without the statistics, and a digest of the rows of every table. */
  async picture() {
    const tables = await this.admin.json(
      `select coalesce(json_agg(json_build_array(n.nspname, c.relname, c.relkind)), '[]')
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'S') and ${OWN}`,
    );
    const contents = tables.map(([schema, name, kind]) => {
      const table = `"${schema}"."${name}"`;
      return `select ${quoted(`rows ${schema}.${name}`)}, to_jsonb(${
        kind === "S"
          ? `(select last_value || ' ' || is_called from ${table})`
          : `(select md5(coalesce(string_agg(t::text, E'\\n' order by t::text collate "C"), ''))
              || ' ' || count(*) from ${table} t)`
      })`;
    });
    return this.admin.json(
      `select json_object_agg(key, value order by key collate "C")
       from (${[PICTURE, ...contents].join("\nunion all\n")}) s(key, value)`,
    );
  }

  /** What a removal is held against: the picture, and the decisions of the old tables as
   * the new table has to keep them. `session` sees what stands in its open transaction. */
  async before(session = this.admin) {
    return {
      picture: await this.picture(),
      decisions: await session.json(rowsText(OLD_DECISIONS)),
    };
  }

  kept() {
    return this.admin.json(
      rowsText(`select ${COLUMNS.join(", ")} from public.${KEPT}`),
    );
  }

  /** What the query of the guide shows its reader for the key of a paper or collection. */
  async lookUp(key) {
    const guide = await readFile(
      join(root, "doc/guides/SUPABASE_SYNC_SETUP.md"),
      "utf8",
    );
    const queries = [...guide.matchAll(/^```sql\r?\n(.*?)^```/gms)]
      .map(([, text]) => text)
      .filter((text) => text.includes(KEPT));
    assert.equal(queries.length, 1, "the guide has one query");
    const [before, after, ...more] = queries[0].split("ABCD2345");
    assert(after && !more.length, "one place in it is for the key");
    const query = `${before}${key}${after}`.trim().replace(/;$/, "");
    return this.owner.json(
      `select coalesce(json_agg(q), '[]') from (${query}) q`,
    );
  }

  /** The tables, indexes and functions of these names or of the old form that are
   * there, but for the new table of the decisions. */
  left(names) {
    return this.admin.json(
      `select coalesce(json_agg(name order by name), '[]') from (
         select relname::text from pg_class union all select proname::text from pg_proc
       ) s(name)
       where name = any(${quoted(`{${names.join(",")}}`)}::text[])
         or name ~ '^_?citation_tracker_(?!sync_|old_decisions)'`,
    );
  }
}

/** The table that keeps the decisions of the old ones. */
export const KEPT = "citation_tracker_old_decisions";
export const COLUMNS = [
  "user_id",
  "document_id",
  "device_id",
  "device_name",
].concat(...["path", "written_at", "named_at", "decisions"]);
/** What it has to hold, read from the old tables: a row for each snapshot and for each
 * chunk. */
const OLD_DECISIONS = `
  select s.user_id, s.document_id, s.device_id, d.display_name as device_name,
    null as path, s.updated_at as written_at, null::timestamptz as named_at,
    s.payload #> '{document,targets}' as decisions
  from public.citation_tracker_snapshots s
  join public.citation_tracker_devices d using (user_id, device_id)
  union all
  select c.user_id, c.document_id, d.device_id, d.display_name, c.paper_path,
    c.created_at,
    (select min(s.updated_at) from public.citation_tracker_snapshots s
     where s.user_id = c.user_id and s.document_id = c.document_id
       and s.payload #> array['document', 'citationManifests', c.paper_path, 'chunks']
         @> jsonb_build_array(jsonb_build_object('hash', c.chunk_hash))),
    (select jsonb_object_agg(key, value -> 'read')
     from jsonb_each(c.payload -> 'works'))
  from public.citation_tracker_citation_chunks c
  join public.citation_tracker_devices d
    on (d.user_id, d.device_id) = (c.user_id, c.uploaded_by_device_id)`;
/** The rows of a query in an order of their own. Of the decisions, which can be long,
 * the beginning and a digest of the whole text that PostgreSQL gives a jsonb. */
const rowsText = (query) => `
  select coalesce(json_agg(r order by r::text collate "C"), '[]') from (
    select ${COLUMNS.slice(0, -1).join(", ")}, pg_typeof(decisions) as type,
      left(decisions::text, 300) as decisions, md5(decisions::text) as digest
    from (${query}) q) r`;

/** What is left of a picture without the new table of the decisions. */
export const withoutKept = (picture) =>
  Object.fromEntries(
    Object.entries(picture).filter(([key]) => !key.includes(KEPT)),
  );

/** Schemas that are not PostgreSQL's own. */
const OWN = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";
const named = (kind, name) => `'${kind} ' || n.nspname || '.' || ${name}`;
/** The keys name the table or function to which an entry belongs. */
const PICTURE = `
  select 'schema ' || n.nspname, to_jsonb(n) from pg_namespace n where ${OWN}
  union all
  select ${named("relation", "c.relname")},
    to_jsonb(c) - '{relpages,reltuples,relallvisible,relfrozenxid,relminmxid}'::text[]
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("column", "c.relname || '.' || a.attnum")}, to_jsonb(a)
  from pg_attribute a join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("default", "c.relname || '.' || d.adnum")}, to_jsonb(d)
  from pg_attrdef d join pg_class c on c.oid = d.adrelid
  join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("index", "c.relname")}, to_jsonb(i)
  from pg_index i join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("constraint", "coalesce(c.relname, t.typname) || '.' || k.conname")},
    to_jsonb(k)
  from pg_constraint k join pg_namespace n on n.oid = k.connamespace
  left join pg_class c on c.oid = k.conrelid
  left join pg_type t on t.oid = k.contypid where ${OWN}
  union all
  -- A foreign key has triggers on the other table too, auth.users for one.
  select ${named("trigger", "c.relname || coalesce(' for ' || k.conname, '') || ' ' || g.tgname")},
    to_jsonb(g)
  from pg_trigger g join pg_class c on c.oid = g.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_constraint k on k.oid = g.tgconstraint where ${OWN}
  union all
  select ${named("policy", "c.relname || '.' || p.polname")}, to_jsonb(p)
  from pg_policy p join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("rule", "c.relname || '.' || r.rulename")}, to_jsonb(r)
  from pg_rewrite r join pg_class c on c.oid = r.ev_class
  join pg_namespace n on n.oid = c.relnamespace where ${OWN}
  union all
  select ${named("function", "p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'")},
    to_jsonb(p)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${OWN}
  union all
  select ${named("type", "t.typname")}, to_jsonb(t)
  from pg_type t join pg_namespace n on n.oid = t.typnamespace where ${OWN}
  union all
  select 'publication ' || p.pubname, to_jsonb(p) from pg_publication p
  union all
  select ${named("published", "c.relname || ' by ' || p.pubname")}, to_jsonb(r)
  from pg_publication_rel r join pg_publication p on p.oid = r.prpubid
  join pg_class c on c.oid = r.prrelid
  join pg_namespace n on n.oid = c.relnamespace
  union all
  select 'extension ' || extname, to_jsonb(e) from pg_extension e
  union all
  select 'default rights ' || oid, to_jsonb(d) from pg_default_acl d
  union all
  select 'role ' || rolname, to_jsonb(r) from pg_roles r where rolname !~ '^pg_'
  union all
  select 'member ' || member::regrole || ' of ' || roleid::regrole || ' by '
    || grantor::regrole, to_jsonb(m) from pg_auth_members m
  union all
  select 'event trigger ' || evtname, to_jsonb(e) from pg_event_trigger e
  union all
  select 'comment ' || coalesce(pg_describe_object(classoid, objoid, objsubid), ''),
    to_jsonb(description) from pg_description where objoid >= 16384`;

/** Whether an entry of a picture belongs to the old synchronization. */
export const isOld = (key) =>
  /(?<![a-z])_?citation_tracker_(?!sync_)/.test(key);

/** What is left of a picture without the old synchronization. */
export const withoutOld = (picture) =>
  Object.fromEntries(Object.entries(picture).filter(([key]) => !isOld(key)));

/** Fails with the names of what differs, not with two whole databases. */
export function assertSame(actual, expected, message) {
  const names = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  const text = (value) => JSON.stringify(value);
  assert.deepEqual(
    [...names]
      .filter((name) => text(actual[name]) !== text(expected[name]))
      .map((name) =>
        !(name in actual)
          ? `gone: ${name}`
          : !(name in expected)
            ? `new: ${name}`
            : `changed: ${name}`,
      ),
    [],
    message,
  );
}

/** The new synchronization was never set up in this project. */
export const WITHOUT_NEW = "project_without_new";

/** A member of `postgres`, so it owns the tables, but the policies bind it where they
 * bind an owner. Its password is that of `postgres`. */
export const BOUND = "bound";

/** Two names, as SQL has them, of roles to whom the project can give rights on new tables. */
export const GRANTEES = ["keeper", '"The ""reader"""'];

/**
 * The roles that Supabase itself makes, with what decides whether one could delete the kept
 * decisions, as its public image has them: the attributes from
 * nix/tests/expected/roles.out and the memberships from z_17_roles.out beside it, in
 * https://github.com/supabase/postgres at b097f868123dd2673b2de1b434cf2064ebbad5a8, seen on
 * 2026-12-26. `is` has what differs from a plain role, `of` the memberships, `admin`
 * those with the admin option. The lists do not show INHERIT and SET of a membership; here
 * a grant gives them as it does by itself, INHERIT as the member has it, and SET.
 */
const SUPABASE_ROLES = {
  anon: {},
  authenticated: {},
  authenticator: { is: "noinherit", of: "anon, authenticated, service_role" },
  dashboard_user: {},
  pgbouncer: {},
  pgsodium_keyholder: { of: "pgsodium_keyiduser" },
  pgsodium_keyiduser: {},
  pgsodium_keymaker: { of: "pgsodium_keyholder, pgsodium_keyiduser" },
  pgtle_admin: {},
  postgres: {
    is: "bypassrls",
    of: "pgtle_admin, supabase_privileged_role",
    admin:
      "anon, authenticated, authenticator, pg_create_subscription, pg_monitor, pg_read_all_data, pg_signal_backend, service_role",
  },
  service_role: { is: "bypassrls" },
  supabase_admin: { is: "superuser bypassrls" },
  supabase_auth_admin: { is: "noinherit" },
  supabase_etl_admin: {
    is: "bypassrls",
    of: "pg_monitor, pg_read_all_data, supabase_privileged_role",
  },
  supabase_functions_admin: { is: "noinherit" },
  supabase_privileged_role: {},
  supabase_read_only_user: {
    is: "bypassrls",
    of: "pg_monitor, pg_read_all_data",
  },
  supabase_replication_admin: {},
  supabase_storage_admin: { is: "noinherit", of: "authenticator" },
};
/** Makes them, those that the cluster has already included. */
export const MAKE_SUPABASE_ROLES = [
  ...Object.entries(SUPABASE_ROLES).map(
    ([name, { is = "" }]) =>
      `if to_regrole('${name}') is null then create role ${name}; end if;
       alter role ${name} ${is.includes("noinherit") ? "" : "inherit"} ${is}`,
  ),
  ...Object.entries(SUPABASE_ROLES).flatMap(([name, { of, admin }]) => [
    ...(of ? [`grant ${of} to ${name}`] : []),
    ...(admin ? [`grant ${admin} to ${name} with admin option`] : []),
  ]),
].join(";\n");

/** What the script is tried on: `use` gets a database of its own, with the old and the
 * new schema. In the new one an account that the old one does not know has rows with the
 * paths and works of the cases. */
export class Projects {
  #count = 0;

  constructor(cluster) {
    this.cluster = cluster;
  }

  async prepare() {
    const { cluster } = this;
    await cluster.createDatabase("project");
    const names = (session) =>
      session.json(
        `select coalesce(json_agg(name), '[]') from (
           select relname::text from pg_class where relnamespace = 'public'::regnamespace
           union select proname::text from pg_proc
           where pronamespace = 'public'::regnamespace) s(name)`,
      );
    const admin = await cluster.connect("project");
    assert.deepEqual(await names(admin), [], "nothing was in `public`");
    await cluster.applyFile("project", BASELINE);
    /** Every name that the old synchronization has made, from the catalog. */
    this.oldNames = await names(admin);
    await admin.run(
      `insert into auth.users(id, email)
       select id, '${PRIVATE.email}' from unnest(${quoted(
         `{${ACCOUNT},${OTHER_ACCOUNT},${FILLER}}`,
       )}::uuid[]) id`,
    );
    await admin.run(
      `do $$ begin
         execute format('create role ${BOUND} login in role postgres password %L',
           (select rolpassword from pg_authid where rolname = 'postgres'));
         ${GRANTEES.map((name) => `create role ${name};`).join(" ")}
       end $$`,
    );
    await admin.close();
    await this.#copy(WITHOUT_NEW, "project");
    await cluster.applyFile("project", PRODUCT);
    const session = await cluster.connect("project", "authenticator");
    const user = new User(session, FILLER);
    await user.join();
    // Twice, so that the history has rows too.
    for (const sequence of [5, 9])
      await user.push(
        mergeAll(
          Array.from({ length: 20 }, (_, n) =>
            sample(n + 1, { sequence, title: PRIVATE.title, flag: n % 2 > 0 }),
          ),
        ),
      );
    await session.close();
  }

  async #copy(name, from) {
    const maker = await this.cluster.connect("postgres");
    await maker.run(`create database ${name} template ${from} owner postgres`);
    await maker.close();
  }

  async with(use, from = "project") {
    const name = `project_${++this.#count}`;
    await this.#copy(name, from);
    const project = await new Project(this.cluster, name).open();
    try {
      return await use(project);
    } finally {
      await project.close();
    }
  }
}

/** The table that a script showed last, in either way. */
export function lastTable(shown) {
  const records = shown.split(RECORD);
  // In psql the output of earlier statements stands before it.
  const heading = records.findLastIndex(
    (record) => record.split("\n").at(-1) === `item${FIELD}value`,
  );
  assert(
    heading >= 0,
    `the last statement gives no table \`item\`, \`value\`: ${shown.slice(0, 200) || "nothing was shown"}`,
  );
  return records.slice(heading + 1).map((record) => {
    const fields = record.split(FIELD);
    assert.equal(fields.length, 2, `two columns: ${record}`);
    return { item: fields[0], value: fields[1] };
  });
}
