// What the cases need of a client: the repository's own TypeScript, the four
// calls as a signed-in user, and the comparison of rows.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { fileURLToPath, URL } from "node:url";
import { build } from "esbuild";
import { quoted, waitsBehind } from "./cluster.mjs";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/** What these lines export from the repository's own TypeScript. */
export async function fromSource(contents) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: root, loader: "ts" },
    bundle: true,
    format: "esm",
    write: false,
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
  );
}

export const {
  canonicalJson,
  KINDS,
  mergeRecords,
  placeholder,
  summarize,
  validateBatch,
} =
  await fromSource(`export { canonicalJson, mergeRecords } from "./src/modules/trackerStore/mergeRecords";
export { validateBatch } from "./src/modules/trackerStore/validation";
export { KINDS, placeholder, summarize } from "./scripts/sync-server/summarize";`);

/** The rows of a batch as sorted lines of canonical JSON, placeholders left out. */
export const lines = (batch) =>
  KINDS.flatMap((kind) =>
    (batch[kind] ?? [])
      .filter((row) => !placeholder(kind, row))
      .map((row) => `${kind} ${canonicalJson(row)}`),
  ).sort();

/** Fails with the rows that differ, at most three of each side. */
export function assertRows(actual, expected, message) {
  const [is, should] = [lines(actual), lines(expected)];
  const [a, b] = [new Set(is), new Set(should)];
  const extra = is.filter((line) => !b.has(line)).slice(0, 3);
  const missing = should.filter((line) => !a.has(line)).slice(0, 3);
  assert(
    !extra.length && !missing.length && is.length === should.length,
    `${message}\n  got      ${extra.join("\n           ") || `${is.length} rows`}\n  expected ${missing.join("\n           ") || `${should.length} rows`}`,
  );
}

export const clone = (value) => JSON.parse(JSON.stringify(value));
export const mergeAll = (batches) => batches.reduce(mergeRecords, {});
export const size = (batch) =>
  KINDS.reduce((sum, kind) => sum + (batch[kind]?.length ?? 0), 0);

/** Holds a page against the rule that whoever gets a relationship knows the seed of
 * its paper; answers these papers. */
export function assertBound(batch, message = "a page") {
  const papers = new Map((batch.papers ?? []).map((row) => [row.path, row]));
  assert.equal(
    papers.size,
    batch.papers?.length ?? 0,
    `${message}: a paper once`,
  );
  const named = new Set((batch.relationships ?? []).map((row) => row.paper));
  assert.deepEqual(
    [...named].filter((path) => !papers.get(path)?.seed),
    [],
    `${message}: every paper with relationships comes with its seed`,
  );
  return named;
}

/** Fails unless `action` is refused with one of the SQLSTATEs. */
export async function refused(action, states, message) {
  let error;
  try {
    await action;
  } catch (caught) {
    error = caught;
  }
  if (error && !error.state) throw error;
  assert(
    error && [states].flat().includes(error.state),
    `${message}: expected ${[states].flat().join(" or ")}, got ${error?.message ?? "an answer"}`,
  );
  return error;
}

/** Fixed IDs, so that two users can hold exactly the same ones. */
export const DEVICES = [1, 2, 3].map(
  (n) => `de000000-0000-4000-8000-00000000000${n}`,
);
export const WRITERS = [
  "00000000-0000-4000-8000-000000000001",
  "9fffffff-ffff-4fff-bfff-ffffffffffff",
  "a0000000-0000-4000-8000-000000000002",
];
export const collectionPath = (n) =>
  `users/7/collections/${String(n).padStart(8, "C")}`;
export const paperPath = (n) => `users/7/items/${String(n).padStart(8, "P")}`;

/** One row of every kind about object `n`, with every field that merges. */
export function sample(
  n,
  {
    sequence = 5,
    writer = WRITERS[0],
    flag = true,
    alert = flag,
    time = "2026-12-20T12:00:00.000Z",
    missing = [`W${n}`],
    title = "A title",
  } = {},
) {
  const stamped = (value) => ({ value, stamp: { sequence, writer } });
  return {
    collections: [{ path: collectionPath(n), monitored: stamped(flag) }],
    papers: [
      {
        path: paperPath(n),
        monitored: stamped(flag),
        seed: `W${9000 + n}`,
        startedAt: time,
        lastCheck: stamped({ at: time, totalCount: n, missing }),
        coverage: stamped({
          source: "openalex",
          identifier: title,
          status: "supported",
          assessedAt: time,
        }),
      },
    ],
    relationships: [
      { paper: paperPath(n), work: `W${n}`, firstSeen: time, alert },
    ],
    works: [
      {
        id: `W${n}`,
        mark: stamped(flag),
        facts: stamped({
          title,
          firstAuthor: null,
          publicationDate: "2026-12-01",
          sourceId: null,
          sourceName: null,
          doi: null,
        }),
      },
    ],
  };
}

export const FUNCTIONS = ["join", "push", "pull", "summary"];
const nameOf = (short) => `public.citation_tracker_sync_${short}`;

/** One user on one connection. `on` gives the same user on another one. */
export class User {
  constructor(session, id, role = "authenticated") {
    this.session = session;
    this.id = id;
    this.role = role;
  }

  on(session) {
    const other = new User(session, this.id, this.role);
    other.document = this.document;
    return other;
  }

  /** The connection acts as this user from here on, as PostgREST sets it up. */
  async become() {
    await this.session.run(`set role ${this.role}`);
    const claims = JSON.stringify({ sub: this.id, role: this.role });
    await this.session.run(
      `select set_config('request.jwt.claims', ${quoted(claims)}, false)`,
    );
  }

  /** Arguments by name, as PostgREST passes them; `null` stays null. */
  async call(short, args = {}) {
    await this.become();
    const list = Object.entries(args).map(
      ([name, value]) =>
        `${name} => ${value === null ? "null" : typeof value === "number" ? value : quoted(value)}`,
    );
    return this.session.json(`select ${nameOf(short)}(${list.join(", ")})`);
  }

  /** PostgREST runs a function that is `stable` in a read-only transaction. */
  async read(short, args) {
    await this.session.run("begin read only");
    try {
      return await this.call(short, args);
    } finally {
      await this.session.run("rollback");
    }
  }

  async join() {
    const answer = await this.call("join");
    assert.deepEqual(Object.keys(answer).sort(), ["document", "revision"]);
    this.document = answer.document;
    return answer;
  }

  async push(batch, options) {
    return (await this.pushed(batch, options)).revision;
  }

  /** The whole answer of a push; a case of S2 holds its `previous`. `batch` may
   * be JSON text that `JSON.stringify` would not write. */
  async pushed(batch, { device = DEVICES[0], document = this.document } = {}) {
    const answer = await this.call("push", {
      p_device: device,
      p_document: document,
      p_batch: typeof batch === "string" ? batch : JSON.stringify(batch),
    });
    const others = Object.keys(answer).filter((key) => key !== "previous");
    assert.deepEqual(others, ["revision"]);
    assert(Number.isSafeInteger(answer.revision));
    return answer;
  }

  /** One page, held against everything the specification says of every page. */
  async pull(after = 0, limit = 5000, document = this.document) {
    const page = await this.read("pull", {
      p_document: document,
      p_after: after,
      p_limit: limit,
    });
    assert.deepEqual(Object.keys(page).sort(), ["batch", "next", "revision"]);
    validateBatch(page.batch);
    const named = assertBound(page.batch);
    // Which of these papers are beyond the limit only the tables tell; a case of S3
    // compares with them.
    assert(
      size(page.batch) - named.size <= limit,
      "a page is not larger than its limit and the papers of its relationships",
    );
    assert(
      after <= page.next && page.next <= page.revision,
      "next is in range",
    );
    assert(
      page.next > after || page.next === page.revision,
      "the cursor moves until nothing is left",
    );
    return page;
  }

  /** What a client holds that pulls from `after` until nothing is left. */
  async rows({ after = 0, limit = 5000, held = {} } = {}) {
    let cursor = after;
    let rows = held;
    for (;;) {
      const page = await this.pull(cursor, limit);
      rows = mergeRecords(rows, page.batch);
      cursor = page.next;
      if (cursor === page.revision) return { rows, cursor };
    }
  }

  summary(document = this.document) {
    return this.read("summary", { p_document: document });
  }
}

/** The database under test, seen by its superuser. */
export class Server {
  constructor(cluster, database) {
    this.cluster = cluster;
    this.database = database;
  }

  async open() {
    this.admin = await this.connect("supabase_admin");
    this.holder = await this.connect("supabase_admin");
    this.first = await this.connect();
    this.second = await this.connect();
    this.third = await this.connect();
    return this;
  }

  /** Leaves nothing of a failed case that would fail the next one. */
  async reset() {
    const { admin, holder, first, second, third } = this;
    for (const session of [holder, first, second, third]) {
      await session.run("rollback");
      await session.run("reset role");
    }
    await admin.run("drop schema if exists probe cascade");
  }

  connect(login = "authenticator") {
    return this.cluster.connect(this.database, login);
  }

  /** A new user in `auth.users`. */
  async newUser() {
    const user = new User(this.first, randomUUID());
    await this.admin.run(`insert into auth.users(id) values ('${user.id}')`);
    return user;
  }

  async user() {
    const user = await this.newUser();
    await user.join();
    return user;
  }

  async tables() {
    this.names ??= await this.admin.json(
      `select json_agg(relname order by relname) from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r'
         and relname like 'citation\\_tracker\\_sync\\_%'`,
    );
    assert(this.names, "the file has made its tables");
    return this.names;
  }

  /** A digest of the rows of each table, to show that nothing was written. */
  async state() {
    const digests = (await this.tables()).map(
      (name) =>
        `'${name}', (select md5(coalesce(string_agg(t::text, ',' order by t::text collate "C"), '')) from public.${name} t)`,
    );
    return this.admin.json(`select json_build_object(${digests.join(", ")})`);
  }

  /**
   * `hold` runs in an open transaction on the connection `holder`. `act`, on the
   * connection `acting`, starts then; `between` once it waits for a lock of the
   * other; after that the transaction is committed.
   */
  async overlap({ holder, acting, hold, act, between }) {
    const [holding, waiting] = [await holder.pid(), await acting.pid()];
    await holder.run("begin");
    try {
      const held = await hold();
      const action = act();
      const waited = await waitsBehind(this.admin, waiting, holding, action);
      if (waited) await between?.();
      await holder.run("commit");
      return { held, acted: await action, waited };
    } finally {
      await holder.run("rollback");
    }
  }

  /**
   * What `read` answers when `change` is committed while it stands in the middle
   * of its work: at its first use of `table`, which the change holds.
   */
  async readDuring(table, change, read) {
    await this.holder.run("reset role");
    const { acted, waited } = await this.overlap({
      holder: this.holder,
      acting: this.second,
      hold: async () => {
        await this.holder.run(`lock table ${table} in access exclusive mode`);
        await change(this.holder);
      },
      act: () => read(this.second),
    });
    assert(waited, `the reading has to wait for ${table}`);
    return acted;
  }

  count(table) {
    return this.admin.json(
      `select count(*) from public.citation_tracker_sync_${table}`,
    );
  }
}
