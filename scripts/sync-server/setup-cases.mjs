// The setup that "Copy Setup SQL" gives, run in a project: what it makes, and that it
// changes nothing where one of its tables is there or where it is broken off. Each case has
// databases of its own.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";
import { promisify } from "node:util";
import { assertRows, mergeAll, root, sample, Server } from "./client.mjs";

const execute = promisify(execFile);
/** What `dump` gives after the setup of 0.26.0. A change of the setup writes it again, with
 * `--record-catalogue`, and shows there. */
const CATALOGUE = join(root, "test/fixtures/setupCatalogue.sql");
const PREFIX = "zotero_craft_sync_";
/** In the order in which the setup makes them. */
const TABLES = [
  "accounts",
  "batches",
  "collections",
  "papers",
  "relationships",
  "works",
  "history",
];
let databases = 0;

/** A new database, with these files applied as a user of Supabase applies them. */
async function project(cluster, ...files) {
  const name = `setup_${++databases}`;
  await cluster.createDatabase(name);
  for (const file of files) await cluster.applyFile(name, file);
  return name;
}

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
  // Newer versions frame a dump with a random word, and each names itself.
  return stdout
    .replaceAll("\r\n", "\n")
    .replace(/^(\\(un)?restrict |-- Dumped (from|by) ).*\n/gm, "");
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

/** Runs the setup in a project that has this table already: PostgreSQL itself refuses to
 * make it. */
async function assertRefused(cluster, database, file, table) {
  const wrapper = join(cluster.folder, `${database}.sql`);
  await writeFile(
    wrapper,
    `\\set VERBOSITY verbose\n\\i '${file.replaceAll("\\", "/")}'\n`,
  );
  const said = await cluster.applyFile(database, wrapper).then(
    () => assert.fail("the setup went through"),
    (error) => error.stderr ?? error.message,
  );
  assert.equal(
    /ERROR: {2}(.*)/.exec(said)?.[1].trim() ?? said,
    `42P07: relation "${PREFIX}${table}" already exists`,
  );
}

const closeAll = async (server) => {
  for (const name of ["holder", "first", "second", "third", "admin"])
    await server[name].close();
};

/** Stops the setup at one of its commands that change the catalogue. An event trigger of
 * the superuser counts them; a sequence keeps its number when the transaction is undone. */
const STOPS = `
  create schema probe;
  grant usage on schema probe to public;
  create sequence probe.commands;
  create table probe.plan (stop integer);
  create function probe.at_command() returns event_trigger
  language plpgsql security definer set search_path = '' as $function$
  begin
    if nextval('probe.commands') = (select stop from probe.plan) then
      perform pg_terminate_backend(pg_backend_pid());
    end if;
  end $function$;
  create event trigger probe_command on ddl_command_end
    execute function probe.at_command()`;

export default [
  [
    "Setup: an empty project gets the catalogue that the setup of 0.26.0 made, and PostgREST is asked to read it",
    async ({ cluster, file, recordCatalogue }) => {
      const database = await project(cluster);
      const admin = await cluster.connect(database);
      await admin.run("listen pgrst");
      await cluster.applyFile(database, file);
      const heard =
        (await admin.run("select 1")) + (await admin.run("select 1"));
      // psql says it in the language of the computer.
      assert.match(heard, /(?=.*"pgrst").*"reload schema"/);
      await admin.close();
      const catalogue = await dump(cluster, database);
      for (const table of TABLES)
        assert(catalogue.includes(`CREATE TABLE public.${PREFIX}${table} (`));
      if (recordCatalogue) await writeFile(CATALOGUE, catalogue);
      assertSame(catalogue, await readFile(CATALOGUE, "utf8"), "the catalogue");
    },
  ],
  [
    "Setup: a second run in a project with rows is refused, changes nothing, and the client goes on",
    async ({ cluster, file }) => {
      const database = await project(cluster, file);
      const server = await new Server(cluster, database).open();
      const user = await server.user();
      const batch = mergeAll([sample(1), sample(2)]);
      await user.push(batch);
      const before = await dump(cluster, database, { rows: true });
      for (let run = 2; run <= 3; run++) {
        await assertRefused(cluster, database, file, "accounts");
        assertSame(
          await dump(cluster, database, { rows: true }),
          before,
          `nothing is changed by run ${run}`,
        );
      }
      assertRows((await user.rows()).rows, batch, "what the client sent");
      await user.push(sample(3));
      assertRows((await user.rows()).rows, mergeAll([batch, sample(3)]));
      await closeAll(server);
    },
  ],
  [
    "Setup: a project with any of the seven tables is refused at the first of them, and nothing is changed",
    async ({ cluster, file }) => {
      const states = [
        ["all seven", TABLES],
        ...TABLES.flatMap((table) => [
          [`only ${table}`, [table]],
          [`all but ${table}`, TABLES.filter((other) => other !== table)],
        ]),
      ];
      const text = await readFile(file, "utf8");
      const wrong = [];
      const attempt = async ([name, there]) => {
        const database = await project(cluster, file);
        const server = await new Server(cluster, database).open();
        const { admin } = server;
        await (await server.user()).push(mergeAll([sample(1), sample(2)]));
        const gone = TABLES.filter((table) => !there.includes(table));
        if (gone.length)
          await admin.run(
            `drop table ${gone.map((table) => `public.${PREFIX}${table}`).join(", ")} cascade`,
          );
        const before = await dump(cluster, database, { rows: true });
        try {
          for (const table of there) {
            const [from, to] = [`COPY public.${PREFIX}${table} (`, "\n\\."];
            const at = before.indexOf(from);
            const rows = before.slice(at, before.indexOf(to, at)).split("\n");
            assert(at >= 0 && rows.length > 1, `${table} has rows`);
          }
          await assertRefused(cluster, database, file, there[0]);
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
            "nothing is changed by what follows the refusal",
          );
        } catch (error) {
          wrong.push(`${name}: ${error.message}`);
        }
        await closeAll(server);
      };
      const left = states.values();
      await Promise.all(
        Array.from({ length: 5 }, async () => {
          for (const state of left) await attempt(state);
        }),
      );
      assert.deepEqual(wrong, []);
    },
  ],
  [
    "Setup: stopped at each of its commands that change the catalogue it leaves the project as it was, and the next run does all of it",
    async ({ cluster, file }) => {
      const count = await project(cluster);
      const counter = await cluster.connect(count);
      await counter.run(STOPS);
      await cluster.applyFile(count, file);
      const commands = await counter.json(
        "select last_value from probe.commands",
      );
      await counter.close();
      assert(commands > 30, `${commands} commands`);

      const left = Array.from({ length: commands }, (_, n) => n + 1).values();
      const wrong = [];
      const stopAtEach = async () => {
        const database = await project(cluster);
        const admin = await cluster.connect(database);
        await admin.run(STOPS);
        const before = await dump(cluster, database, { rows: true });
        for (const command of left)
          try {
            const what = `ended at command ${command} of ${commands}`;
            await admin.run(
              `delete from probe.plan; insert into probe.plan values (${command});
               select setval('probe.commands', 1, false)`,
            );
            await assert.rejects(
              cluster.applyFile(database, file),
              /terminating connection|connection to server was lost|server closed the connection/,
              what,
            );
            const after = await dump(cluster, database, { rows: true });
            assertSame(after, before, what);
          } catch (error) {
            wrong.push(error.message);
          }
        await admin.run(
          "drop event trigger probe_command; drop schema probe cascade",
        );
        await admin.close();
        await cluster.applyFile(database, file);
        assertSame(
          await dump(cluster, database),
          await readFile(CATALOGUE, "utf8"),
          "the next run",
        );
      };
      await Promise.all(Array.from({ length: 5 }, stopAtEach));
      assert.deepEqual(wrong, []);
    },
  ],
];
