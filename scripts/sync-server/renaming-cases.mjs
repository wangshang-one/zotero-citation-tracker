// The setup script over a project that still has the names of before 0.26.0
// (doc/design/NEW_NAMES_DESIGN.md, "On the server"). Each case has databases of its own;
// test/fixtures/setup-0.25.0.sql is the setup that 0.25.0 gave, unchanged.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";
import { promisify } from "node:util";
import {
  assertRows,
  DEVICES,
  mergeAll,
  root,
  sample,
  Server,
  User,
  WRITERS,
} from "./client.mjs";
import { waitsBehind } from "./cluster.mjs";

const execute = promisify(execFile);
const FORMER_FILE = join(root, "test/fixtures/setup-0.25.0.sql");
const FORMER = "citation_tracker_sync_";
const NOW = "zotero_craft_sync_";
const TABLES = [
  "accounts",
  "batches",
  "collections",
  "history",
  "papers",
  "relationships",
  "works",
];
let databases = 0;

/** A new database, with these files applied as a user of Supabase applies them. */
async function project(cluster, ...files) {
  const name = `renaming_${++databases}`;
  await cluster.createDatabase(name);
  for (const file of files) await cluster.applyFile(name, file);
  return name;
}

/** The same connection for a client of 0.25.0: `User` then calls the former functions. */
const former = (session) => ({
  run: (sql) => session.run(sql.replaceAll(NOW, FORMER)),
  json: (sql) => session.json(sql.replaceAll(NOW, FORMER)),
  pid: () => session.pid(),
});

/** What `pg_dump` writes of a database: objects, owners, rights, policies, publications,
 * and with `rows` also the rows and the numbers of the sequences. `probe` holds what a
 * case adds for itself. */
async function dump(cluster, database, { rows = false } = {}) {
  const { stdout } = await execute(
    join(process.env.ZOTERO_CRAFT_PG_BIN, "pg_dump"),
    [
      ...["-h", "127.0.0.1", "-p", String(cluster.port)],
      ...["-U", "supabase_admin", "-N", "probe"],
      ...(rows ? [] : ["--schema-only"]),
      database,
    ],
    {
      env: {
        ...process.env,
        PGPASSWORD: new URL(cluster.uri(database)).password,
        PGCLIENTENCODING: "UTF8",
      },
      maxBuffer: 1 << 28,
      windowsHide: true,
    },
  );
  // Newer versions frame a dump with a random word.
  return stdout.replace(/^\\(un)?restrict .*$/gm, "").replaceAll("\r\n", "\n");
}

/** Fails with the first lines that differ: a dump is too long to be shown. */
function assertSame(actual, expected, message) {
  if (actual === expected) return;
  const [is, should] = [actual.split("\n"), expected.split("\n")];
  const at = is.findIndex((line, n) => line !== should[n]);
  assert.fail(
    `${message}, from line ${at + 1} on:\n  got      ${is.slice(at, at + 4).join("\n           ")}\n  expected ${should.slice(at, at + 4).join("\n           ")}`,
  );
}

/** Every row of the seven tables with every column, in an order of its own. */
const rowsOf = (admin, prefix, tables = TABLES) =>
  admin.json(
    `select json_build_object(${tables
      .map(
        (table) =>
          `'${table}', (select coalesce(json_agg(line order by line collate "C"), '[]') from (select to_jsonb(t)::text as line from public.${prefix}${table} t) s)`,
      )
      .join(", ")})`,
  );

const NUMBERED = ["accounts", "batches", "papers"];
/** The last number of each sequence, and whether it was given. */
const numbers = (admin, prefix) =>
  admin.json(
    `select json_agg(json_build_array(last_value, is_called) order by n) from (${NUMBERED.map(
      (table, n) =>
        `select ${n} as n, last_value, is_called from public.${prefix}${table}_id_seq`,
    ).join(" union all ")}) s`,
  );

/** Whatever of the database still has a former name, or a text with one. */
const formerNames = (admin) =>
  admin.json(`
    select coalesce(json_agg(name order by name), '[]') from (
      select relname::text from pg_class where relname ~ 'citation_?tracker'
      union all
      select typname::text from pg_type where typname ~ 'citation_?tracker'
      union all
      select conname::text from pg_constraint where conname ~ 'citation_?tracker'
      union all
      select polname::text from pg_policy where polname ~ 'citation_?tracker'
      union all
      select proname::text from pg_proc
      where proname ~ 'citation_?tracker' or prosrc ~ 'citation_?tracker'
      union all
      select description from pg_description where description ~ 'citation_?tracker'
    ) s(name)`);

/** What the script says when it ends. A mistake in it (class 42), a transaction that
 * failed before (25) or an answer that never came is no message of the script. */
async function refusal(cluster, database, file) {
  const wrapper = join(cluster.folder, `${database}.sql`);
  await writeFile(
    wrapper,
    `\\set VERBOSITY verbose\n\\i '${file.replaceAll("\\", "/")}'\n`,
  );
  let said;
  try {
    await cluster.applyFile(database, wrapper);
  } catch (error) {
    said = error.stderr ?? error.message;
  }
  assert(said, "the script ends with a message");
  const [, state, message] = /ERROR: {2}(\w{5}): (.*)/.exec(said) ?? [];
  assert(message, `the message is one of the server: ${said}`);
  assert(
    !/^(23|25|40|42|55|57)/.test(state),
    `the script refuses the state itself: ${state} ${message}`,
  );
  return message;
}

/** Fails unless the message says of each set that is there how many of its seven tables
 * are. It names a set by the beginning of its tables' names, once, and the numbers stand
 * in the order of the names: "1 of the 7 tables citation_tracker_sync_*". A set of which
 * nothing is there may be left out. */
function assertTells(message, there) {
  const sets =
    message.match(/citation_tracker_sync_|zotero_craft_sync_/g) ?? [];
  const numbers = message
    .replace(/\bof (the )?(7|seven)\b/gi, "")
    .match(/\d+/g);
  assert.equal(
    sets.length,
    numbers?.length,
    `a number for each set: ${message}`,
  );
  const told = Object.fromEntries(sets.map((set, n) => [set, +numbers[n]]));
  assert.equal(Object.keys(told).length, sets.length, `each once: ${message}`);
  assert.deepEqual({ [FORMER]: 0, [NOW]: 0, ...told }, there, message);
}

/** The former setup as clients of 0.25.0 filled it: two users with the same paths, several
 * batches, values that a later batch replaced, and numbers of a user who has gone. */
async function filled(cluster, prepare) {
  const database = await project(cluster, FORMER_FILE);
  const server = await new Server(cluster, database).open();
  const { admin } = server;
  await prepare?.(admin);
  const session = former(server.first);
  const newUser = async () => {
    const user = new User(session, randomUUID());
    await admin.run(`insert into auth.users(id) values ('${user.id}')`);
    await user.join();
    return user;
  };
  const [one, gone, two] = [await newUser(), await newUser(), await newUser()];
  await gone.push(mergeAll([sample(1), sample(2)]));
  const batches = [
    mergeAll([sample(1), sample(2), sample(3)]),
    sample(2, { sequence: 6, flag: false, title: "Later" }),
    sample(4, { sequence: 7, writer: WRITERS[1] }),
  ];
  for (const [n, batch] of batches.entries())
    await one.push(batch, { device: DEVICES[n % 2] });
  const theirs = sample(1, { sequence: 6, flag: false, title: "Theirs" });
  await two.push(theirs);
  await admin.run(`delete from auth.users where id = '${gone.id}'`);
  return {
    ...{ admin, database, server, one, two, theirs, batches },
    ones: mergeAll(batches),
    close: async () => {
      for (const name of ["holder", "first", "second", "third", "admin"])
        await server[name].close();
    },
  };
}

/** The same user with the names of now, still linked to the same document. */
const now = (user, server) => user.on(server.first);

/** The catalogue of a project that never had another name. */
async function newSetup(cluster, file, prepare) {
  const database = await project(cluster, file);
  if (prepare) {
    const admin = await cluster.connect(database);
    await prepare(admin);
    await admin.close();
  }
  return dump(cluster, database);
}

/** Makes the table of the old decisions as the script of 0.21.0 that removed the old
 * tables left it. */
const decisions = (name) => async (admin) => {
  await admin.run(`set role postgres;
    create table public.${name} (
      user_id uuid, document_id uuid, device_id uuid, device_name text, path text,
      written_at timestamptz, named_at timestamptz, decisions jsonb);
    alter table public.${name} enable row level security;
    revoke all on public.${name} from anon, authenticated, service_role;
    insert into public.${name}
    select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'A computer ' || n,
      'users/7/items/PPPPPPP' || n, now(), null, jsonb_build_object('W' || n, true)
    from generate_series(1, 3) n;
    reset role`);
};
const decisionsIn = (admin, name) =>
  admin.json(
    `select json_agg(to_jsonb(t) order by device_name) from public.${name} t`,
  );

/** Stops the script, or lets it wait, at one of its commands that change the catalogue.
 * An event trigger of the superuser counts them; a sequence keeps its number when the
 * transaction is undone. */
const STOPS = `
  create schema probe;
  grant usage on schema probe to public;
  create sequence probe.commands;
  create table probe.plan (stop integer, wait integer);
  create function probe.at_command() returns event_trigger
  language plpgsql security definer set search_path = '' as $function$
  declare v_command bigint := nextval('probe.commands');
  begin
    if v_command = (select stop from probe.plan) then
      perform pg_terminate_backend(pg_backend_pid());
    elsif v_command = (select wait from probe.plan) then
      perform pg_advisory_xact_lock(26);
    end if;
  end $function$;
  create event trigger probe_command on ddl_command_end
    execute function probe.at_command()`;
const stopAt = (admin, column, command) =>
  admin.run(
    `delete from probe.plan; insert into probe.plan(${column}) values (${command});
     select setval('probe.commands', 1, false)`,
  );

export default [
  [
    "renaming: the former setup with its rows becomes a new setup with the same rows",
    async ({ cluster, file }) => {
      const at = await filled(cluster);
      const { admin, database } = at;
      const before = await rowsOf(admin, FORMER);
      for (const table of TABLES)
        assert(before[table].length > 0, `${table} has rows before`);
      const next = await numbers(admin, FORMER);

      await admin.run("listen pgrst");
      await cluster.applyFile(database, file);
      const heard =
        (await admin.run("select 1")) + (await admin.run("select 1"));
      assert.deepEqual(await formerNames(admin), [], "no former name is left");
      assert.deepEqual(await rowsOf(admin, NOW), before, "every row as before");
      assert.deepEqual(
        await numbers(admin, NOW),
        next,
        "the next numbers go on",
      );
      assertSame(
        await dump(cluster, database),
        await newSetup(cluster, file),
        "the catalogue is that of a new setup",
      );
      // psql says it in the language of the computer.
      assert.match(
        heard,
        /(?=.*"pgrst").*"reload schema"/,
        "PostgREST is asked to read the schema again",
      );
      await at.close();
    },
  ],
  [
    "renaming: a client that was linked before goes on, and a batch sent again counts once",
    async ({ cluster, file }) => {
      const at = await filled(cluster);
      const { admin, database, server, batches, ones, theirs } = at;
      const last = batches.at(-1);
      const held = await at.one.rows();
      assertRows(held.rows, ones, "the former functions gave its rows");
      const highest = (prefix) =>
        admin.json(
          `select json_build_array((select max(id) from public.${prefix}batches),
            (select max(id) from public.${prefix}papers), (select max(id) from public.${prefix}accounts))`,
        );
      const ids = await highest(FORMER);
      await cluster.applyFile(database, file);
      const [one, two] = [now(at.one, server), now(at.two, server)];

      const { document, revision } = await one.call("join");
      assert.deepEqual(
        [document, revision],
        [one.document, held.cursor],
        "the same document at the same revision",
      );
      const before = await rowsOf(admin, NOW);
      assert.equal(await one.push(last), revision, "sent again");
      assert.deepEqual(await rowsOf(admin, NOW), before, "it counted once");

      // Only what is new comes to the computer that had the rows before.
      const more = sample(9, { sequence: 9 });
      assert((await one.push(more, { device: DEVICES[1] })) > revision);
      const page = await one.pull(held.cursor);
      assertRows(page.batch, more, "the page after the cursor of before");
      const all = await one.rows({ after: held.cursor, held: held.rows });
      assertRows(all.rows, mergeAll([ones, more]), "with the rows of before");
      assertRows(
        (await one.rows()).rows,
        all.rows,
        "a computer from the start",
      );
      const summary = await one.summary();
      delete summary.revision;
      const other = await new Server(
        cluster,
        await project(cluster, file),
      ).open();
      const fresh = await other.user();
      await fresh.push(all.rows);
      const expected = await fresh.summary();
      delete expected.revision;
      assert.deepEqual(summary, expected, "the summary counts all of it");
      for (const name of ["holder", "first", "second", "third", "admin"])
        await other[name].close();

      // Someone who had never joined gets rows of the next number.
      const third = await server.user();
      const after = await highest(NOW);
      for (const [n, id] of after.entries())
        assert(id > ids[n], `a new number: ${after} after ${ids}`);

      assertRows((await two.rows()).rows, theirs, "another user's own rows");
      assertRows((await third.rows()).rows, {}, "nothing for a new user");
      for (const document of [one.document, two.document])
        await assert.rejects(third.pull(0, 1, document), { state: "CT002" });
      for (const user of [one, two, third]) {
        await user.become();
        assert.deepEqual(
          await user.session.json(
            `select json_agg(user_id) from public.${NOW}accounts`,
          ),
          [user.id],
          "a policy for each user's own account",
        );
      }

      // The keys between the tables stand: with an account all its rows go.
      await admin.run(`delete from auth.users where id = '${one.id}'`);
      const { accounts, ...left } = await rowsOf(admin, NOW);
      assert.equal(accounts.length, 2);
      const { id } = JSON.parse(
        accounts.find((row) => row.includes(two.id)) ?? "{}",
      );
      for (const row of Object.values(left).flat())
        assert.equal(JSON.parse(row).account, id, `whose row is it: ${row}`);
      assertRows((await two.rows()).rows, theirs, "after the other has gone");
      await at.close();
    },
  ],
  [
    "renaming: the old decisions come along with their rows, for their owner alone, and nothing else changes",
    async ({ cluster, file }) => {
      // Of somebody else, with a name that begins like a former one.
      const others = async (admin) => {
        await admin.run(`set role postgres;
          create table public.citation_tracker_notes (id integer primary key, note text);
          create function public.citation_tracker_notes_count() returns bigint
            language sql stable as 'select count(*) from public.citation_tracker_notes';
          alter publication supabase_realtime add table public.citation_tracker_notes;
          insert into public.citation_tracker_notes values (1, 'kept');
          reset role`);
      };
      const at = await filled(cluster, async (admin) => {
        await decisions("citation_tracker_old_decisions")(admin);
        await others(admin);
      });
      const { admin, database } = at;
      const before = await decisionsIn(admin, "citation_tracker_old_decisions");
      assert.equal(before.length, 3);
      await cluster.applyFile(database, file);
      assert.deepEqual(
        await decisionsIn(admin, "zotero_craft_old_decisions"),
        before,
      );
      assert.deepEqual(
        await admin.json(`select coalesce(json_agg(r.rolname || ' ' || p), '[]')
          from pg_roles r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
          where r.rolname in ('anon', 'authenticated', 'service_role')
            and has_table_privilege(r.oid, 'public.zotero_craft_old_decisions', p)`),
        [],
        "without rights for anybody else",
      );
      assertSame(
        await dump(cluster, database),
        await newSetup(cluster, file, async (fresh) => {
          await decisions("zotero_craft_old_decisions")(fresh);
          await others(fresh);
        }),
        "beside the decisions the catalogue is that of a new setup",
      );
      assert.equal(
        await admin.run("select note from public.citation_tracker_notes"),
        "kept",
      );
      await at.close();

      const without = await filled(cluster);
      await cluster.applyFile(without.database, file);
      assert.equal(
        await without.admin.json(
          "select to_json(to_regclass('public.zotero_craft_old_decisions'))",
        ),
        null,
        "no such table where there was none",
      );
      await without.close();
    },
  ],
  [
    "renaming: a project with the old decisions and no tables of the synchronization keeps them with their rows and gets a new setup",
    async ({ cluster, file }) => {
      const database = await project(cluster);
      const server = new Server(cluster, database);
      const admin = await cluster.connect(database);
      await decisions("citation_tracker_old_decisions")(admin);
      const before = await decisionsIn(admin, "citation_tracker_old_decisions");
      assert.equal(before.length, 3);
      await cluster.applyFile(database, file);
      assert.deepEqual(
        await decisionsIn(admin, "zotero_craft_old_decisions"),
        before,
        "every row as before",
      );
      assert.deepEqual(await formerNames(admin), [], "no former name is left");
      assertSame(
        await dump(cluster, database),
        await newSetup(cluster, file, decisions("zotero_craft_old_decisions")),
        "beside the decisions the catalogue is that of a new setup",
      );
      await admin.close();

      // The new tables work, and a second run is refused as in any other project.
      await server.open();
      const user = await server.user();
      const batch = mergeAll([sample(1), sample(2)]);
      await user.push(batch);
      assertRows((await user.rows()).rows, batch, "what a client sent");
      const now = await dump(cluster, database, { rows: true });
      await refusal(cluster, database, file);
      assertSame(
        await dump(cluster, database, { rows: true }),
        now,
        "nothing is changed by a second run",
      );
      for (const name of ["holder", "first", "second", "third", "admin"])
        await server[name].close();
    },
  ],
  [
    "renaming: any other state ends with a message that says what is there, and nothing is changed",
    async ({ cluster, file }) => {
      const only = (kept) => (prefix) => async (admin) => {
        const drop = TABLES.filter((table) => !kept.includes(table));
        await admin.run(
          `drop table ${drop.map((table) => `public.${prefix}${table}`).join(", ")} cascade`,
        );
      };
      const nothing = () => async () => {};
      /** The sets that are made, and what is taken away again of each. The new one comes
       * first: over the former one the script would rename. */
      const states = [
        ["a second run", [NOW, nothing]],
        ["both sets", [NOW, nothing], [FORMER, nothing]],
        ...[
          [FORMER, "former"],
          [NOW, "new"],
        ].flatMap(([prefix, name]) =>
          TABLES.flatMap((table) => [
            [`one ${name} table, ${table}`, [prefix, only([table])]],
            [
              `six ${name} tables, no ${table}`,
              [prefix, only(TABLES.filter((other) => other !== table))],
            ],
          ]),
        ),
        [
          "all former tables and a new one",
          [NOW, only(["works"])],
          [FORMER, nothing],
        ],
        [
          "a former table and all new ones",
          [NOW, nothing],
          [FORMER, only(["works"])],
        ],
      ];
      const text = await readFile(file, "utf8");
      const wrong = [];
      const attempt = async ([name, ...sets]) => {
        const database = await project(cluster);
        const admin = await cluster.connect(database);
        await admin.run(
          "insert into auth.users(id) values ('00000000-0000-4000-8000-000000000026')",
        );
        for (const [prefix, take] of sets) {
          await cluster.applyFile(
            database,
            prefix === FORMER ? FORMER_FILE : file,
          );
          await admin.run(
            `insert into public.${prefix}accounts(user_id) values ('00000000-0000-4000-8000-000000000026')`,
          );
          await take(prefix)(admin);
        }
        const before = await dump(cluster, database, { rows: true });
        const count = (prefix) =>
          `(select count(*) from pg_class where relkind = 'r'
             and relnamespace = 'public'::regnamespace and starts_with(relname, '${prefix}'))`;
        try {
          assertTells(
            await refusal(cluster, database, file),
            await admin.json(
              `select json_build_object('${FORMER}', ${count(FORMER)}, '${NOW}', ${count(NOW)})`,
            ),
          );
          assertSame(
            await dump(cluster, database, { rows: true }),
            before,
            "nothing is changed",
          );
          // A program that goes on after an error runs the rest of the text too.
          const user = await cluster.connect(database, "postgres");
          await user.run(text).catch(() => {});
          await user.run("rollback");
          await user.close();
          assertSame(
            await dump(cluster, database, { rows: true }),
            before,
            "nothing is changed by what follows the message",
          );
        } catch (error) {
          wrong.push(`${name}: ${error.message}`);
        }
        await admin.close();
      };
      const left = states.values();
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          for (const state of left) await attempt(state);
        }),
      );
      assert.deepEqual(wrong, []);
    },
  ],
  [
    "renaming: stopped at any of its commands the project is as before, and the next run does it",
    async ({ cluster, file }) => {
      for (const [name, start, prefix] of [
        ["the former setup", () => filled(cluster), FORMER],
        [
          "a project without a setup",
          async () => {
            const database = await project(cluster);
            const admin = await cluster.connect(database);
            return { database, admin, close: () => admin.close() };
          },
        ],
      ]) {
        const at = await start();
        const { admin, database } = at;
        const count = await project(cluster, ...(prefix ? [FORMER_FILE] : []));
        const counter = await cluster.connect(count);
        await counter.run(STOPS);
        await cluster.applyFile(count, file);
        const commands = await counter.json(
          "select last_value from probe.commands",
        );
        await counter.close();
        assert(commands > 30, `${name}: ${commands} commands`);

        await admin.run(STOPS);
        const before = await dump(cluster, database, { rows: true });
        const steps = 8;
        for (let step = 0; step <= steps; step++) {
          const command = 1 + Math.round(((commands - 1) * step) / steps);
          await stopAt(admin, "stop", command);
          await assert.rejects(
            cluster.applyFile(database, file),
            /terminating connection|connection to server was lost|server closed the connection/,
            `${name}: ended at command ${command} of ${commands}`,
          );
          assertSame(
            await dump(cluster, database, { rows: true }),
            before,
            `${name}: ended at command ${command} of ${commands}`,
          );
        }
        const rows = prefix && (await rowsOf(admin, prefix));
        await admin.run(
          "drop event trigger probe_command; drop schema probe cascade",
        );
        await cluster.applyFile(database, file);
        if (rows) assert.deepEqual(await rowsOf(admin, NOW), rows, name);
        assertSame(
          await dump(cluster, database),
          await newSetup(cluster, file),
          `${name}: the next run`,
        );
        await at.close();
      }
    },
  ],
  [
    "renaming: a push under way is there with all its rows, or refused with none",
    async ({ cluster, file }) => {
      const batch = mergeAll([
        sample(8, { sequence: 8 }),
        sample(2, { sequence: 8, title: "Later still" }),
      ]);
      const text = await readFile(file, "utf8");

      /** Every row of the seven tables without the time of the last batch. */
      const comparable = ({ batches, ...rows }, last) => ({
        ...rows,
        batches: batches
          .map((line) => {
            const row = JSON.parse(line);
            if (row.id === last) delete row.pushed_at;
            return JSON.stringify(row);
          })
          .sort(),
      });
      const lastBatch = ({ batches }) =>
        Math.max(...batches.map((line) => JSON.parse(line).id));
      /** What the tables hold after this push with nothing beside it: it is made and
       * undone again, with the numbers that it took. */
      const pushedAlone = async ({ one, server }) => {
        const session = await server.connect("supabase_admin");
        const before = await rowsOf(session, FORMER);
        const next = await numbers(session, FORMER);
        await session.run("begin");
        await one.on(former(session)).push(batch);
        await session.run("reset role");
        const after = await rowsOf(session, FORMER);
        await session.run("rollback");
        for (const [n, [value, called]] of next.entries())
          await session.run(
            `select setval('public.${FORMER}${NUMBERED[n]}_id_seq', ${value}, ${called})`,
          );
        await session.close();
        assert.equal(after.batches.length, before.batches.length + 1);
        assert(
          after.history.length > before.history.length,
          "it has a history",
        );
        return { before, after };
      };
      /** The project has its new names, and all rows of the push or none of them. */
      const assertWhole = async (at, { before, after }, taken, label) => {
        const { admin, ones, one, server } = at;
        assert.deepEqual(
          await formerNames(admin),
          [],
          `${label}: it is through`,
        );
        const rows = await rowsOf(admin, NOW);
        const last = taken ? lastBatch(after) : undefined;
        assert.deepEqual(
          comparable(rows, last),
          comparable(taken ? after : before, last),
          `${label}: every table, ${taken ? "with" : "without"} the push`,
        );
        // The client goes on under the new names, and sends again what had no answer.
        const client = now(one, server);
        const all = mergeAll([ones, batch]);
        assertRows((await client.rows()).rows, taken ? all : ones, label);
        const { revision } = await client.call("join");
        const again = await client.push(batch);
        assert.equal(again === revision, taken, `${label}: sent again`);
        assertRows((await client.rows()).rows, all, `${label}: sent again`);
        if (taken) assert.deepEqual(await rowsOf(admin, NOW), rows, label);
      };

      // The push came first: the script waits for it and takes its rows along.
      const first = await filled(cluster);
      const expected = await pushedAlone(first);
      const script = await first.server.connect("postgres");
      const { waited } = await first.server.overlap({
        holder: first.server.first,
        acting: script,
        hold: () => first.one.push(batch),
        act: () => script.run(text),
      });
      assert(waited, "the script waits for the push");
      await assertWhole(first, expected, true, "the push came first");
      await script.close();
      await first.close();

      // The script came first and stands at one of its commands until the push has ended
      // or waits for it: so both are under way at the same time, whatever comes of it.
      const trial = await project(cluster, FORMER_FILE);
      const counter = await cluster.connect(trial);
      await counter.run(STOPS);
      await cluster.applyFile(trial, file);
      const commands = await counter.json(
        "select last_value from probe.commands",
      );
      await counter.close();
      const waits = [];
      for (const part of [0, 0.1, 0.25, 0.5, 1]) {
        const at = await filled(cluster);
        const { admin, one, server } = at;
        const { holder } = server;
        const expected = await pushedAlone(at);
        await admin.run(STOPS);
        const command = 1 + Math.round((commands - 1) * part);
        const label = `the script at command ${command} of ${commands}`;
        await stopAt(admin, "wait", command);
        const script = await server.connect("postgres");
        const [standing, holding, pushing] = [
          await script.pid(),
          await holder.pid(),
          await one.session.pid(),
        ];
        await holder.run("begin; select pg_advisory_xact_lock(26)");
        const applied = script.run(text);
        // A failure is looked at when the script goes on.
        applied.catch(() => {});
        const stands = (ended) => waitsBehind(admin, standing, holding, ended);
        assert(await stands(applied), `${label}: it stands`);
        const push = one.push(batch).then(
          () => true,
          (error) => {
            // Not the answer after which a client joins again.
            if (!error.state || /^CT/.test(error.state)) throw error;
            return false;
          },
        );
        const waited = await waitsBehind(admin, pushing, standing, push);
        waits.push(waited);
        assert(await stands(applied), `${label}: it stood all the time`);
        if (!waited)
          assert(await push, `${label}: nothing was changed yet for a push`);
        await holder.run("commit");
        await applied;
        await assertWhole(at, expected, await push, label);
        await script.close();
        await at.close();
      }
      assert(waits.includes(true), "a push waited for the script");
    },
  ],
];
