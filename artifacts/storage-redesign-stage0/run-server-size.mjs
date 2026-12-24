// Server-side sizes on a throwaway local PostgreSQL 17; synthetic rows only.
// Usage: node run-server-size.mjs "<postgresql bin directory>"
// Creates and removes its own cluster in the system temp folder.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { promisify } from "node:util";
import { createContext, runInContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { setTimeout } from "node:timers";
import process from "node:process";
import console from "node:console";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = process.argv[2];
if (!bin) throw new Error("Pass the PostgreSQL bin directory.");
const run = promisify(execFile);
const root = join(tmpdir(), `ct-stage0-pg-${Date.now()}`);
const cluster = join(root, "cluster");
await mkdir(root);
const password = randomBytes(16).toString("hex");
await writeFile(join(root, "pw"), password);
const env = { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" };

// The generator of the Zotero probe, so both stores measure the same rows.
const generator = {};
const replies = [];
generator.self = { postMessage: (message) => replies.push(message) };
createContext(generator);
runInContext(
  await readFile(join(here, "helper", "generator.js"), "utf8"),
  generator,
);
const generate = (message) => {
  generator.self.onmessage({ data: message });
  return replies.pop();
};

const server = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
await new Promise((resolve) => server.close(resolve));

const psqlArgs = (database) => [
  "-X",
  "-q",
  "-A",
  "-t",
  "-v",
  "ON_ERROR_STOP=1",
  "-h",
  "127.0.0.1",
  "-p",
  String(port),
  "-U",
  "postgres",
  "-d",
  database,
];
const query = async (database, sql) => {
  const { stdout } = await run(
    join(bin, "psql.exe"),
    [...psqlArgs(database), "-c", sql],
    { env, maxBuffer: 1 << 28 },
  );
  return stdout.trim();
};
const script = (database, statements) =>
  new Promise((resolve, reject) => {
    const child = spawn(join(bin, "psql.exe"), psqlArgs(database), {
      env,
      stdio: ["pipe", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (data) => (errors += data));
    child.on("error", reject);
    child.on("exit", (code) =>
      code ? reject(new Error(errors.slice(0, 2000))) : resolve(),
    );
    void (async () => {
      for (const statement of statements)
        if (!child.stdin.write(`${statement}\n`))
          await new Promise((drained) => child.stdin.once("drain", drained));
      child.stdin.end();
    })().catch(reject);
    child.stdin.on("error", () => {});
  });

const sizes = async (database) =>
  JSON.parse(
    await query(
      database,
      `select json_build_object('database', pg_database_size(current_database()),
        'tables', (select json_object_agg(name, json_build_object('heap', heap,
          'indexes', indexes, 'total', total)) from sizes where total > 100000))`,
    ),
  );
function* batches(total, size, skip = true) {
  for (let offset = 0; offset < total; offset += size)
    yield `select apply('${generate({ type: "batch", offset, size }).payload}', ${skip});`;
}
const papersSql = `insert into papers select i, 2000000000 + i, now(), 1, i, i, 1,
  true, 'users/0/items/' || lpad(to_hex(i), 8, '0'),
  '{"source":"openalex","identifier":"10.1000/synthetic.0000","status":"supported"}'
  from generate_series(1, 5000) i;`;

async function create(name) {
  await query("postgres", `create database ${name}`);
  await run(
    join(bin, "psql.exe"),
    [...psqlArgs(name), "-f", join(here, "server-size.sql")],
    { env },
  );
}

const results = { scales: [] };
const started = [];
try {
  await run(
    join(bin, "initdb.exe"),
    [
      ...["-D", cluster, "-U", "postgres", "-E", "UTF8", "--locale=C"],
      ...["-A", "scram-sha-256", "--pwfile", join(root, "pw")],
    ],
    { env },
  );
  await writeFile(
    join(cluster, "postgresql.auto.conf"),
    [
      `port = ${port}`,
      "listen_addresses = '127.0.0.1'",
      "autovacuum = off",
      "fsync = off",
      "max_wal_size = 4GB",
    ].join("\n"),
  );
  const postgres = spawn(join(bin, "postgres.exe"), ["-D", cluster], {
    env,
    stdio: "ignore",
  });
  started.push(postgres);
  for (let attempt = 0; ; attempt++) {
    try {
      results.version = await query("postgres", "select version()");
      break;
    } catch (error) {
      if (attempt > 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  for (const [total, random] of [
    [415000, false],
    [640000, false],
    [1500000, false],
    [1500000, true],
  ]) {
    const name = `s${total}${random ? "r" : ""}`;
    await create(name);
    const entry = { total, pushOrder: random ? "random" : "by paper" };
    entry.empty = (await sizes(name)).database;
    generate({ type: "generate", seed: 20261219, papers: 5000, total });
    if (random) generate({ type: "shuffle" });
    await script(name, [papersSql, ...batches(total, 5000), "analyze;"]);
    entry.rows = Number(await query(name, "select count(*) from citations"));
    entry.loaded = await sizes(name);

    if (!random) {
      const works = Math.ceil(total * 0.74);
      await script(name, [
        `insert into relationships select 1000000000 + n % ${works}, revision,
           first_seen, 1, paper, batch, seq, dev, not read, true
         from (select *, row_number() over (order by paper, work) n from citations) c
         order by paper, work;`,
        `insert into works select 1000000000 + i, i,
           hashtextextended(i::text, 0), 4000000000 + i % 5000, 1,
           date '2000-01-01' + i % 9000, i, i, 1, 1, true
         from generate_series(0, ${works - 1}) i;`,
        `insert into works_text select *, rpad(md5(work::text) || md5(revision::text), 91, md5(source::text)),
           left(md5(work::text), 12), '10.1364/' || left(md5(work::text), 14) from works;`,
      ]);
      const { tables } = await sizes(name);
      entry.byWork = {
        works,
        relationships: tables.relationships.total,
        compactWorks: tables.works.total,
        worksWithText: tables.works_text.total,
      };
      await script(name, ["truncate relationships, works, works_text;"]);

      // A second computer pushes the same state again.
      const before = await query(name, "select revision from accounts");
      await script(name, [...batches(total, 5000)]);
      entry.samePushedAgain = {
        database: (await sizes(name)).database,
        rowsRewritten: Number(
          await query(
            name,
            `select count(*) from citations where revision > ${before}`,
          ),
        ),
        historyRows: Number(await query(name, "select count(*) from history")),
      };

      // What travels in a full catch-up, as JSON arrays and as JSON objects.
      const wire = {};
      for (const objects of [false, true]) {
        let raw = 0;
        let gzip = 0;
        for (let offset = 0; offset < total; offset += 5000) {
          const { payload } = generate({
            type: "batch",
            offset,
            size: 5000,
            objects,
          });
          const text = Buffer.from(objects ? JSON.stringify(payload) : payload);
          raw += text.length;
          gzip += gzipSync(text).length;
        }
        wire[objects ? "objects" : "arrays"] = { raw, gzip };
      }
      entry.catchUpBytes = wire;

      // Half a year, deliberately heavy: every paper checked daily, 500 read
      // changes and 300 new citations a day, in batches of 50.
      await script(
        name,
        Array.from({ length: 180 }, (_, day) => [
          `update papers set last_checked = now(), revision = revision + 5000;`,
          ...Array.from(
            { length: 10 },
            (
              _,
              i,
            ) => `select apply((select jsonb_agg(jsonb_build_array(paper, work,
              (extract(epoch from first_seen) * 1000)::bigint, 1 - read::int,
              ${100000 + day * 10 + i}, 1)) from (select * from citations
              where account = 1 and paper >= (select (random() * 4000)::int)
              order by account, paper, work limit 50) s), true);`,
          ),
          ...Array.from(
            { length: 6 },
            (_, i) => `select apply((select jsonb_agg(jsonb_build_array(
              1 + (random() * 4999)::int, ${9_000_000_000 + (day * 6 + i) * 50} + g,
              1797000000000, 0, ${100000 + day}, 1)) from generate_series(1, 50) g), true);`,
          ),
          "select pg_stat_force_next_flush();",
          ...["papers", "citations"].map(
            (table) =>
              `select 'vacuum ${table}' where vacuum_due('${table}') \\gexec`,
          ),
        ]).flat(),
      );
      entry.afterHalfYear = await sizes(name);
      entry.historyRows = Number(
        await query(name, "select count(*) from history"),
      );

      // Marking everything read at once: the largest single change there is.
      await script(name, [
        `select format('select apply((select jsonb_agg(jsonb_build_array(paper, work,
           (extract(epoch from first_seen) * 1000)::bigint, 1, 900000, 2))
           from citations where account = 1 and paper = %s), true)', p)
         from generate_series(1, 5000) p
         where exists (select 1 from citations where account = 1 and paper = p) \\gexec`,
      ]);
      entry.afterEverythingRewritten = await sizes(name);

      if (total !== 640000) {
        await script(name, [
          `insert into citations_plain select a.user_id, p.path, 'W' || c.work,
             c.first_seen, c.read, c.seq, d.device_id, c.revision, c.batch, false
           from citations c join accounts a on a.id = c.account
           join papers p on p.account = c.account and p.id = c.paper
           join devices d on d.account = c.account and d.id = c.dev
           order by p.path, c.work;`,
        ]);
        entry.plain = {
          rows: Number(
            await query(name, "select count(*) from citations_plain"),
          ),
          ...(await sizes(name)).tables.citations_plain,
        };
      }
    }
    results.scales.push(entry);
    console.log(JSON.stringify(entry, null, 1));
    await query("postgres", `drop database ${name}`);
  }
  await writeFile(
    join(here, "results-server-size.json"),
    `${JSON.stringify(results, null, 2)}\n`,
  );
} finally {
  if (started.length) {
    await run(join(bin, "pg_ctl.exe"), ["-D", cluster, "-m", "fast", "stop"], {
      env,
    }).catch((error) => console.error(`Stop failed: ${error.message}`));
  }
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
  console.log("Temporary cluster removed.");
}
