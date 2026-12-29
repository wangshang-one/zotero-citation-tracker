// The SQL that the user pastes before `npm run measure:hosted` (probe-setup.mjs).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setupSql } from "./probe-setup.mjs";

let count = 0;
/** A new project in which this text is run, with a user or without. */
async function project({ cluster }, text, { user = true } = {}) {
  const name = `pasted_${++count}`;
  await cluster.createDatabase(name);
  const admin = await cluster.connect(name);
  const run = async () => {
    const file = join(cluster.folder, `${name}.sql`);
    await writeFile(file, text);
    const failure = await cluster
      .applyFile(name, file)
      .then(() => "")
      .catch((error) => error.stderr);
    return /ERROR: {2}(.*)/.exec(failure)?.[1] ?? failure;
  };
  const add = () =>
    admin.run(`insert into auth.users(id) values ('${randomUUID()}')`);
  if (user) await add();
  return { admin, run, add };
}

const made = (admin) =>
  admin.json(`select coalesce(json_agg(proname), '[]') from pg_proc
    where proname in ('zotero_craft_probe', 'zotero_craft_sync_push')`);

/** The setup with something between the product's file and the check of the rights. */
const broken = (sql) => {
  const text = setupSql();
  const at = text.indexOf("begin;\ndo $rights$");
  assert(at > 0);
  return `${text.slice(0, at)}${sql};\n${text.slice(at)}`;
};

export default [
  [
    "Probe: the pasted SQL names the missing user, and goes on once there is one",
    async (server) => {
      const { admin, run, add } = await project(server, setupSql(), {
        user: false,
      });
      assert.match(await run(), /no user yet\. Add one under Authentication/);
      assert.deepEqual(await made(admin), [], "nothing is made");
      await add();
      assert.equal(await run(), "");
      assert.equal((await made(admin)).length, 2);
      assert.equal(
        await admin.json(
          "select count(*) from public.zotero_craft_sync_accounts",
        ),
        0,
        "the check leaves no account",
      );
      assert.deepEqual(
        await admin.json(`select json_object_agg(proname, json_build_array(
          has_function_privilege('authenticated', oid, 'execute'),
          has_function_privilege('anon', oid, 'execute')))
          from pg_proc where proname like 'zotero_craft_probe%'`),
        {
          zotero_craft_probe: [true, false],
          zotero_craft_probe_long: [true, false],
        },
      );
      await admin.close();
    },
  ],
  [
    "Probe: the pasted SQL refuses a project with any table in its schema public before anything is made",
    async (server) => {
      for (const table of ["notes", "zotero_craft_sync_works"]) {
        const { admin, run } = await project(server, setupSql());
        await admin.run(`set role postgres;
          create table public.${table} (note text);
          insert into public.${table} values ('kept');
          reset role`);
        assert.match(await run(), /nothing was changed.*new, empty project/);
        assert.deepEqual(await made(admin), []);
        assert.deepEqual(
          await admin.json(`select json_agg(relname) from pg_class
            where relnamespace = 'public'::regnamespace`),
          [table],
          "nothing is made beside it",
        );
        assert.equal(
          await admin.run(`select note from public.${table}`),
          "kept",
        );
        await admin.close();
      }
    },
  ],
  ...Object.entries({
    "another user sees the account": [
      "alter table public.zotero_craft_sync_accounts disable row level security",
      /another user sees 1 account/,
    ],
    "another user can call for the document": [
      `create or replace function public.zotero_craft_sync_account(p_document uuid)
       returns public.zotero_craft_sync_accounts language sql stable as
       $$ select * from public.zotero_craft_sync_accounts
          where document_id = p_document $$`,
      /another user gets "no error" from pull/,
    ],
    "nobody may call": [
      "revoke execute on function public.zotero_craft_sync_summary from authenticated",
      /another user gets "42501" from summary/,
    ],
    "the owner sees nothing": [
      "drop policy zotero_craft_sync_accounts_select_own on public.zotero_craft_sync_accounts",
      /the owner sees 0 account/,
    ],
  }).map(([what, [sql, says]]) => [
    `Probe: the pasted SQL fails when ${what}, and the measurement cannot start`,
    async (server) => {
      const { admin, run } = await project(server, broken(sql));
      assert.match(await run(), says);
      assert.deepEqual(await made(admin), ["zotero_craft_sync_push"]);
      await admin.close();
    },
  ]),
];
