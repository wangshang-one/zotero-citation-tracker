// S4 and S5: whose rows a caller reaches, and what the server refuses.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  assertRows,
  clone,
  FUNCTIONS,
  refused,
  root,
  sample,
  size,
  summarize,
  User,
  validateBatch,
} from "./client.mjs";
import probeCases from "./probe-cases.mjs";

const values = JSON.parse(
  await readFile(join(root, "test/fixtures/syncValueCases.json"), "utf8"),
);

/** The valid batch with one place changed, as the case says. */
function changed({ at, value, absent }) {
  const batch = clone(values.valid);
  const keys = at.split("/");
  const last = keys.pop();
  if (!keys.length && !last) return value;
  const parent = keys.reduce((part, key) => part[key], batch);
  if (absent) delete parent[last];
  else parent[last] = value;
  return batch;
}

/**
 * Every right that the API roles, or everyone, hold on a table, column, sequence
 * or function that belongs to `postgres`.
 */
const rights = (admin) =>
  admin.json(`
    with things(name, acl) as (
      select c.relname::text, coalesce(c.relacl,
        acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner))
      from pg_class c
      where c.relowner = 'postgres'::regrole and c.relkind in ('r','p','v','m','f','S')
      union all
      select c.relname || '.' || a.attname, a.attacl
      from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relowner = 'postgres'::regrole and a.attacl is not null
      union all
      select p.proname || '()', coalesce(p.proacl, acldefault('f', p.proowner))
      from pg_proc p where p.proowner = 'postgres'::regrole
    )
    select coalesce(json_agg(line order by line collate "C"), '[]') from (
      select coalesce(r.rolname, 'everyone') || ' ' || a.privilege_type || ' ' || t.name as line
      from things t cross join aclexplode(t.acl) a left join pg_roles r on r.oid = a.grantee
      where a.grantee = 0 or r.rolname in ('anon', 'authenticated')) s`);

const EXPECTED_RIGHTS = [
  ...FUNCTIONS.map((short) => `EXECUTE zotero_craft_sync_${short}()`),
  "SELECT zotero_craft_sync_accounts",
]
  .map((right) => `authenticated ${right}`)
  .sort();

/** Everything of the database that was there before the file, as it is now. */
const existing = (admin) =>
  admin.json(`select json_build_object(
    'functions', (select json_agg(p order by p.oid) from pg_proc p
      where p.pronamespace::regnamespace::text in ('public', 'auth', 'extensions')
        and p.proname not like 'zotero\\_craft\\_sync\\_%'),
    'tables', (select json_agg(json_build_array(c.relname, c.relacl::text, c.relrowsecurity,
        c.relreplident, (select json_agg(json_build_array(a.attname, a.atttypid, a.attnotnull,
          a.attacl::text) order by a.attnum) from pg_attribute a where a.attrelid = c.oid))
        order by c.oid) from pg_class c
      where c.relnamespace::regnamespace::text in ('public', 'auth')
        and c.relname not like 'zotero\\_craft\\_sync\\_%'),
    'policies', (select json_agg(p order by p.policyname) from pg_policies p
      where p.tablename not like 'zotero\\_craft\\_sync\\_%'),
    'defaults', (select json_agg(d order by d.oid) from pg_default_acl d),
    'notices', (select json_agg(t order by t.tablename) from pg_publication_tables t
      where t.tablename not like 'zotero\\_craft\\_sync\\_%'))`);

export default [
  [
    "S4: the only rights are the four functions and reading `accounts`",
    async ({ admin }) => {
      assert.deepEqual(await rights(admin), EXPECTED_RIGHTS);
      const of = (query) =>
        admin.json(`select json_agg(x order by x) from (${query}) s(x)`);
      assert.equal(
        await of(
          "select relname from pg_class where relowner = 'postgres'::regrole and relkind in ('r', 'p') and not relrowsecurity",
        ),
        null,
        "row level security is on everywhere",
      );
      assert.deepEqual(await of("select distinct tablename from pg_policies"), [
        "zotero_craft_sync_accounts",
      ]);
      assert.deepEqual(
        await of(
          "select tablename from pg_publication_tables where pubname = 'supabase_realtime'",
        ),
        ["zotero_craft_sync_accounts"],
      );
      assert.deepEqual(
        await of(
          `select proname from pg_proc where proowner = 'postgres'::regrole
           and prosecdef and proconfig @> array['search_path=""']
           and proname in (${FUNCTIONS.map((short) => `'zotero_craft_sync_${short}'`).join(", ")})`,
        ),
        FUNCTIONS.map((short) => `zotero_craft_sync_${short}`).sort(),
        "security definer, with an empty search path",
      );
      // A volatile `pull` that waits before its first statement can still give a
      // whole answer in the snapshot case, so the declaration is held as well.
      assert.deepEqual(
        await admin.json(
          `select json_object_agg(proname, provolatile) from pg_proc
           where proname in (${FUNCTIONS.map((short) => `'zotero_craft_sync_${short}'`).join(", ")})`,
        ),
        {
          zotero_craft_sync_join: "v",
          zotero_craft_sync_push: "v",
          zotero_craft_sync_pull: "s",
          zotero_craft_sync_summary: "s",
        },
        "the reading functions are stable, the writing ones volatile",
      );
      // Only the comparison may take longer than the role's limit; that PostgREST
      // applies this is shown in the group `probe` of `test:sync`.
      assert.deepEqual(
        await of(
          `select proname || ': ' || setting
           from pg_proc, unnest(proconfig) as setting
           where setting like 'statement\\_timeout=%'
           and proname like 'zotero\\_craft\\_sync\\_%'`,
        ),
        ["zotero_craft_sync_summary: statement_timeout=60s"],
        "a limit of its own",
      );
    },
  ],
  [
    "S4: the same rights in a project with tables of its own and without default rights, and these as they were",
    async ({ cluster, file }) => {
      const name = "beside_others";
      await cluster.createDatabase(name);
      const owner = await cluster.connect(name, "postgres");
      await owner.run(`
        create table public.notes (
          id integer generated always as identity primary key,
          user_id uuid not null references auth.users(id) on delete cascade,
          note text
        );
        alter table public.notes enable row level security;
        create policy notes_select_own on public.notes
          for select to authenticated using ((select auth.uid()) = user_id);
        alter publication supabase_realtime add table public.notes;
        create function public.notes_count() returns bigint
          language sql stable as 'select count(*) from public.notes'`);
      await owner.close();
      const admin = await cluster.connect(name);
      for (const kind of ["tables", "functions", "sequences"])
        await admin.run(
          `alter default privileges for role postgres in schema public
           revoke all on ${kind} from anon, authenticated, service_role`,
        );
      const [before, had] = [await existing(admin), await rights(admin)];
      await cluster.applyFile(name, file);
      assert.deepEqual(await existing(admin), before);
      assert.deepEqual(
        await rights(admin),
        [...had, ...EXPECTED_RIGHTS].sort(),
      );
      await admin.close();
    },
  ],
  [
    "S4: two users with the same paths, works, device and writers stay apart",
    async (server) => {
      const [one, two] = [await server.user(), await server.user()];
      assert.notEqual(one.document, two.document);
      const first = sample(1);
      // Newer in part and older in part, and another seed for the same path.
      const second = sample(1, { sequence: 6, flag: false, title: "Theirs" });
      second.papers[0].seed = "W1";
      second.collections = sample(1, { sequence: 4, flag: false }).collections;
      await one.push(first);
      await two.push(second);
      for (const [user, rows] of [
        [one, first],
        [two, second],
      ]) {
        assertRows((await user.rows()).rows, rows, "its own rows only");
        const { revision, ...summary } = await user.summary();
        assert.deepEqual(summary, summarize(rows));
        await user.become();
        assert.deepEqual(
          await user.session.json(
            "select json_agg(json_build_array(user_id, document_id, revision)) from public.zotero_craft_sync_accounts",
          ),
          [[user.id, user.document, revision]],
        );
      }
      const state = await server.state();
      const { document } = one;
      for (const [name, action] of Object.entries({
        push: () => two.push(sample(2), { document }),
        pull: () => two.pull(0, 1, document),
        summary: () => two.summary(document),
      }))
        await refused(action(), "CT002", `${name} with another's document`);
      assert.deepEqual(await server.state(), state);

      await server.admin.run(`delete from auth.users where id = '${two.id}'`);
      assert.equal(
        await server.admin.json(
          `select count(*) from public.zotero_craft_sync_accounts where user_id = '${two.id}'`,
        ),
        0,
      );
      assertRows((await one.rows()).rows, first, "after the other has gone");
    },
  ],
  [
    "S4: no table but `accounts` answers, none is written, and nobody else calls",
    async (server) => {
      const user = await server.user();
      await user.push(sample(1));
      const state = await server.state();
      const anonymous = new User(server.first, null, "anon");
      for (const caller of [user, anonymous]) {
        await caller.become();
        for (const table of await server.tables()) {
          const readable =
            caller === user && table === "zotero_craft_sync_accounts";
          for (const statement of [
            ...(readable ? [] : [`select 1 from public.${table}`]),
            `insert into public.${table} default values`,
            `delete from public.${table}`,
            `truncate public.${table} cascade`,
          ])
            await refused(
              server.first.run(statement),
              "42501",
              `${caller.role}: ${statement}`,
            );
        }
      }
      const nobody = new User(server.first, null);
      for (const [caller, code] of [
        [anonymous, "42501"],
        [nobody, "28000"],
      ]) {
        caller.document = user.document;
        for (const [name, action] of Object.entries({
          join: () => caller.join(),
          push: () => caller.push(sample(2)),
          pull: () => caller.pull(),
          summary: () => caller.summary(),
        }))
          await refused(action(), code, `${caller.role}, no user: ${name}`);
      }
      assert.deepEqual(await server.state(), state);
    },
  ],
  [
    `S5: ${values.cases.length} values are taken or refused as in validation.ts, more strictly where the server says so`,
    async (server) => {
      const user = await server.user();
      const state = await server.state();
      const wrong = [];
      const attempt = async (row, action) => {
        try {
          await action();
        } catch (error) {
          wrong.push(`${row.name}: ${error.message}`);
        }
      };
      for (const row of values.cases.filter((c) => c.accepted !== "both"))
        await attempt(row, async () => {
          const batch = changed(row);
          if (row.accepted === "store") validateBatch(batch);
          // PostgreSQL itself refuses what jsonb cannot hold, before the call.
          const held = !/U\+0000|surrogate/.test(row.name);
          await refused(
            user.push(batch),
            held ? "22023" : ["22023", "22P02", "22P05"],
            "the push",
          );
        });
      assert.deepEqual(await server.state(), state, "nothing was written");
      for (const row of values.cases.filter((c) => c.accepted === "both"))
        await attempt(row, async () => {
          const taker = await server.user();
          await taker.push(changed(row));
          assertRows((await taker.rows()).rows, changed(row), "the rows");
        });
      assert.deepEqual(wrong, []);
    },
  ],
  [
    "S5: 5,000 rows and 4 MB are the limits of a push, 1 and 5,000 rows of a page",
    async (server) => {
      const user = await server.user();
      const batchOf = (count) => {
        const all = Array.from({ length: Math.ceil(count / 4) }, (_, i) =>
          sample(i + 1),
        );
        const batch = Object.fromEntries(
          Object.keys(all[0]).map((kind) => [
            kind,
            all.flatMap((rows) => rows[kind]),
          ]),
        );
        while (size(batch) > count) batch.works.pop();
        return batch;
      };
      // Titles of 100,000 bytes each, well on one side of 4 MB, because the
      // specification does not say how it is counted to the byte.
      const titles = (count, letter) => ({
        works: Array.from({ length: count }, (_, i) => ({
          id: `W${i + 1}`,
          facts: sample(1, {
            title: letter.repeat(100_000 / Buffer.byteLength(letter)),
          }).works[0].facts,
        })),
      });
      const state = await server.state();
      await refused(user.push(batchOf(5001)), "22023", "5,001 rows");
      await refused(user.push(titles(43, "x")), "22023", "4.3 MB");
      await refused(
        user.push(titles(43, "\u00e9")),
        "22023",
        "4.3 MB, 2.15 million characters",
      );
      assert.deepEqual(await server.state(), state, "nothing was written");
      await user.push(titles(38, "x"));
      const full = await server.user();
      await full.push(batchOf(5000));
      const page = await full.pull(0, 5000);
      assertRows(page.batch, batchOf(5000), "a page of 5,000");
      assert.equal(size((await full.pull(0, 1)).batch), 1);
      for (const limit of [0, -1, 5001])
        await refused(full.pull(0, limit), "22023", `a page of ${limit}`);
    },
  ],
  [
    "S5: wrong document, cursor, isolation and missing arguments",
    async (server) => {
      const user = await server.user();
      const revision = await user.push(sample(1));
      const stranger = await server.newUser();
      const state = await server.state();
      for (const [caller, document] of [
        [user, randomUUID()],
        [stranger, user.document],
      ]) {
        await refused(caller.push(sample(2), { document }), "CT002", "push");
        await refused(caller.pull(0, 1, document), "CT002", "pull");
        await refused(caller.summary(document), "CT002", "summary");
      }
      await refused(user.pull(revision + 1), "CT002", "a cursor above");
      await refused(user.pull(-1), "22023", "a cursor below nothing");
      const end = await user.pull(revision);
      assert.deepEqual([end.next, size(end.batch)], [revision, 0]);

      for (const level of ["repeatable read", "serializable"]) {
        await user.session.run(`begin isolation level ${level}`);
        await refused(user.push(sample(2)), "40001", level);
        await user.session.run("rollback");
      }

      const push = {
        p_device: randomUUID(),
        p_document: user.document,
        p_batch: JSON.stringify(sample(2)),
      };
      const pull = { p_document: user.document, p_after: 0, p_limit: 10 };
      for (const [name, args, missing] of [
        ...Object.keys(push).map((key) => ["push", push, key]),
        ...Object.keys(pull).map((key) => ["pull", pull, key]),
        ["summary", { p_document: user.document }, "p_document"],
      ])
        await refused(
          user.call(name, { ...args, [missing]: null }),
          missing === "p_document" ? ["22023", "CT002"] : "22023",
          `${name} without ${missing}`,
        );
      assert.deepEqual(await server.state(), state, "nothing was written");
    },
  ],
  ...probeCases,
];
