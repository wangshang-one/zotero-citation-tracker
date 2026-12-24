// The harness shows that its own means work. No case here touches the product.
import assert from "node:assert/strict";
import { refused, User } from "./client.mjs";
import { quoted } from "./cluster.mjs";

export default [
  [
    "Harness: roles, claims and refusals arrive as on Supabase",
    async (server) => {
      const id = "a0000000-0000-4000-8000-000000000001";
      await new User(server.first, id).become();
      assert.deepEqual(
        await server.first.json(
          "select json_build_array(current_user, session_user, auth.uid(), current_setting('transaction_isolation'))",
        ),
        ["authenticated", "authenticator", id, "read committed"],
      );
      const text = `'"\\\n\r\t\u0001\u2028\u{1f600}é :SQLSTATE $1 ;`;
      assert.deepEqual(
        await server.first.json(
          `select ${quoted(JSON.stringify([text]))}::jsonb`,
        ),
        [text],
      );
      const error = await refused(
        server.first.run(
          "do $$ begin raise exception 'why' using errcode = 'CT003', detail = 'where'; end $$",
        ),
        "CT003",
        "a refusal with a state of its own",
      );
      assert.equal(error.detail, "where");
      assert.equal(await server.first.run("select 1"), "1");
    },
  ],
  [
    "Harness: what `postgres` creates in `public` is open until it is revoked",
    async (server) => {
      assert.equal(
        await server.admin.run(
          "select rolsuper from pg_roles where rolname = 'postgres'",
        ),
        "f",
      );
      const owner = await server.connect("postgres");
      await owner.run("begin");
      await owner.run(
        "create table public.probe(id int generated always as identity)",
      );
      await owner.run(
        "create function public.probe() returns int language sql as 'select 1'",
      );
      assert.deepEqual(
        await owner.json(
          `select json_agg(has_table_privilege(r, 'public.probe', 'insert')
             and has_sequence_privilege(r, 'public.probe_id_seq', 'usage')
             and has_function_privilege(r, 'public.probe()', 'execute'))
           from unnest(array['anon', 'authenticated']) r`,
        ),
        [true, true],
      );
      await owner.run("rollback");
      await owner.close();
    },
  ],
  [
    "Harness: a reading in two snapshots shows, one in a single snapshot passes",
    async (server) => {
      const { admin } = server;
      await admin.run("create schema probe");
      await admin.run("grant usage on schema probe to authenticator");
      for (const table of ["one", "two"])
        await admin.run(`create table probe.${table} as select 0 as n`);
      for (const volatility of ["volatile", "stable"])
        await admin.run(
          `create function probe.${volatility}() returns json language plpgsql
           ${volatility} security definer as $$
           declare a int; b int;
           begin
             select n into a from probe.one;
             select n into b from probe.two;
             return json_build_array(a, b);
           end $$`,
        );
      const during = (volatility) =>
        server.readDuring(
          "probe.two",
          async (holder) => {
            await holder.run("update probe.one set n = n + 1");
            await holder.run("update probe.two set n = n + 1");
          },
          (session) => session.json(`select probe.${volatility}()`),
        );
      assert.deepEqual(await during("volatile"), [0, 1]);
      assert.deepEqual(await during("stable"), [1, 1]);
      await admin.run("drop schema probe cascade");
    },
  ],
];
