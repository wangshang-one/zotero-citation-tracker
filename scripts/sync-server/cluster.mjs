// A throwaway PostgreSQL 17 cluster and connections to it through `psql`
// processes that stay open. Knows nothing of the synchronization.
import { execFile, spawn } from "node:child_process";
import console from "node:console";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, URL } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const run = (program, args, options) =>
  execute(program, args, { windowsHide: true, ...options });
const parts = fileURLToPath(new URL("supabase-parts.sql", import.meta.url));

/** A refused statement. `state` is its SQLSTATE. */
export class ServerError extends Error {
  constructor(state, message, detail) {
    super(`${state}: ${message}`);
    this.name = "ServerError";
    this.state = state;
    this.detail = detail;
  }
}

/** Text as an SQL literal. */
export const quoted = (text) => `'${String(text).replaceAll("'", "''")}'`;

/** One connection: one psql process that answers statement by statement. */
class Session {
  #child;
  #out = "";
  #errors = "";
  #waiting;
  #last = Promise.resolve();
  #count = 0;
  /** What psql wrote on its error stream during the last `run`: errors after which it
   * went on, and notices. */
  said = "";

  constructor(psql, args, env) {
    this.#child = spawn(psql, args, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.#child.stdout.setEncoding("utf8");
    this.#child.stderr.setEncoding("utf8");
    this.#child.stdout.on("data", (text) => this.#read(text, ""));
    this.#child.stderr.on("data", (text) => this.#read("", text));
    this.#child.stdin.on("error", () => {});
    const ended = new Promise((resolve) => {
      this.#child.on("error", resolve);
      this.#child.on("close", () => resolve(new Error("psql has ended")));
    });
    this.ended = ended.then((error) => {
      this.closed = true;
      this.#waiting?.reject(
        new Error(`${error.message}: ${this.#errors.trim()}`),
      );
      this.#waiting = undefined;
    });
  }

  #read(out, errors) {
    this.#out += out;
    this.#errors += errors;
    const waiting = this.#waiting;
    if (!waiting) return;
    // The mark ends both streams, so that an error is never read as the next one's.
    const end = this.#out.lastIndexOf(waiting.mark);
    if (end < 0 || !this.#errors.includes(waiting.mark)) return;
    const state = /^ (\w{5})\r?\n/.exec(
      this.#out.slice(end + waiting.mark.length),
    );
    if (!state) return;
    const text = this.#out.slice(0, end).replaceAll("\r\n", "\n").trimEnd();
    const errorText = this.#errors.replaceAll("\r\n", "\n");
    this.said = errorText.slice(0, errorText.lastIndexOf(waiting.mark));
    this.#out = "";
    this.#errors = "";
    this.#waiting = undefined;
    if (state[1] === "00000") waiting.resolve(text);
    else
      waiting.reject(
        new ServerError(
          state[1],
          /ERROR: {2}(.*)/.exec(errorText)?.[1] ?? errorText.slice(0, 500),
          /^DETAIL: {2}(.*)$/m.exec(errorText)?.[1],
        ),
      );
  }

  /** Runs one statement after those before it; resolves to its output. */
  run(sql) {
    const answer = this.#last.then(
      () =>
        new Promise((resolve, reject) => {
          if (this.closed) {
            reject(new Error("psql has ended"));
            return;
          }
          const mark = `--- end ${++this.#count} ---`;
          this.#waiting = { mark, resolve, reject };
          this.#child.stdin.write(
            `${sql}\n;\n\\echo '${mark}' :SQLSTATE\n\\warn '${mark}'\n`,
          );
        }),
    );
    this.#last = answer.catch(() => {});
    return answer;
  }

  async json(sql) {
    const text = await this.run(sql);
    return text === "" ? null : JSON.parse(text);
  }

  async pid() {
    return Number(await this.run("select pg_backend_pid()"));
  }

  async close() {
    if (!this.closed) this.#child.stdin.end("\\q\n");
    await this.ended;
  }
}

export class Cluster {
  #bin;
  #root;
  #env;
  #server;
  #sessions = new Set();

  /**
   * `durable` keeps PostgreSQL's own settings for writing to the disk: for
   * measurements. Without it the cluster is only fast. `parent` is the folder for
   * the cluster's own one.
   */
  static async start({ durable = false, parent = tmpdir() } = {}) {
    const bin = process.env.CITATION_TRACKER_PG_BIN;
    if (!bin)
      throw new Error(
        "Set CITATION_TRACKER_PG_BIN to the bin folder of PostgreSQL 17.",
      );
    const cluster = new Cluster();
    cluster.#bin = (name) => join(bin, name);
    cluster.#root = await mkdtemp(join(parent, "ct-sync-server-"));
    try {
      await cluster.#start(durable);
    } catch (error) {
      await cluster.stop();
      throw error;
    }
    return cluster;
  }

  get folder() {
    return this.#root;
  }

  /** For a program that connects as Supabase's API does. */
  uri(database) {
    return `postgresql://authenticator:${this.#env.PGPASSWORD}@127.0.0.1:${this.port}/${database}`;
  }

  async #start(durable) {
    const password = randomBytes(16).toString("hex");
    const data = join(this.#root, "data");
    await writeFile(join(this.#root, "password"), password);
    this.#env = {
      ...process.env,
      PGPASSWORD: password,
      PGCLIENTENCODING: "UTF8",
      PGCONNECT_TIMEOUT: "10",
    };
    // Recreated: Supabase's databases sort by ICU en_US, not by bytes, so a
    // comparison that forgets `collate "C"` gives another order here too.
    await run(
      this.#bin("initdb"),
      [
        ...["-D", data, "-U", "supabase_admin", "-E", "UTF8", "--locale=C"],
        ...["--locale-provider=icu", "--icu-locale=en-US"],
        ...["-A", "scram-sha-256", "--pwfile", join(this.#root, "password")],
      ],
      { env: this.#env },
    );
    const probe = createServer();
    await new Promise((resolve, reject) => {
      probe.on("error", reject);
      probe.listen(0, "127.0.0.1", resolve);
    });
    this.port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    await writeFile(
      join(data, "postgresql.auto.conf"),
      [
        `port = ${this.port}`,
        "listen_addresses = '127.0.0.1'",
        "unix_socket_directories = ''",
        "wal_level = logical",
        // Not Supabase's UTC: a time that is written with the time zone of the
        // session shows.
        "timezone = '<+09>-9'",
        ...(durable
          ? []
          : [
              "fsync = off",
              "synchronous_commit = off",
              "statement_timeout = '60s'",
            ]),
      ].join("\n"),
    );
    const log = await open(join(this.#root, "server.log"), "w");
    this.#server = spawn(this.#bin("postgres"), ["-D", data], {
      env: this.#env,
      stdio: ["ignore", log.fd, log.fd],
      windowsHide: true,
    });
    let failure;
    this.#server.on("error", (error) => (failure = error));
    this.serverEnded = new Promise((resolve) =>
      this.#server.on("exit", resolve),
    );
    await log.close();
    for (let attempt = 0; ; attempt++) {
      try {
        await this.#psql("template1", ["-c", "select 1"]);
        break;
      } catch (error) {
        if (failure || this.#server.exitCode !== null || attempt > 120)
          throw new Error(
            `PostgreSQL did not start: ${failure?.message ?? error.message}\n${await readFile(join(this.#root, "server.log"), "utf8")}`,
            { cause: error },
          );
        await sleep(100);
      }
    }
    await this.applyFile("template1", parts, "supabase_admin");
    await this.#psql("template1", [
      "-c",
      `alter role postgres password '${password}'`,
      "-c",
      `alter role authenticator password '${password}'`,
    ]);
  }

  #args(database, user) {
    return [
      ...["-X", "-q", "-A", "-t", "-h", "127.0.0.1", "-p", String(this.port)],
      ...["-U", user, "-d", database],
    ];
  }

  async #psql(database, args, user = "supabase_admin") {
    const { stdout } = await run(
      this.#bin("psql"),
      [...this.#args(database, user), "-v", "ON_ERROR_STOP=1", ...args],
      { env: this.#env, maxBuffer: 1 << 28 },
    );
    return stdout.trim();
  }

  /** A new database with Supabase's parts, owned by `postgres`. */
  async createDatabase(name) {
    await this.#psql("postgres", [
      "-c",
      `create database ${name} template template1 owner postgres`,
    ]);
  }

  applyFile(database, file, user = "postgres") {
    return this.#psql(database, ["-f", file], user);
  }

  async connect(database, user = "supabase_admin") {
    const session = new Session(
      this.#bin("psql"),
      this.#args(database, user),
      this.#env,
    );
    this.#sessions.add(session);
    await session.run("select 1");
    return session;
  }

  /** Stops the server and removes its folder; resolves when both are done. */
  async stop() {
    await Promise.all([...this.#sessions].map((session) => session.close()));
    this.#sessions.clear();
    if (this.#server?.pid && this.#server.exitCode === null) {
      await run(
        this.#bin("pg_ctl"),
        ["-D", join(this.#root, "data"), "-m", "immediate", "-w", "stop"],
        { env: this.#env },
      ).catch(() => this.#server.kill());
      await this.serverEnded;
    }
    await rm(this.#root, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 250,
    });
    if (existsSync(this.#root)) throw new Error(`Not removed: ${this.#root}`);
  }
}

/** Runs `use` with a new cluster, which is gone afterwards in every case. */
export async function withCluster(options, use) {
  const cluster = await Cluster.start(options);
  const interrupted = () => {
    void cluster.stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  try {
    return await use(cluster);
  } finally {
    process.off("SIGINT", interrupted);
    process.off("SIGTERM", interrupted);
    await cluster.stop();
    console.log(`Cluster stopped, ${cluster.folder} removed.`);
  }
}

/**
 * Resolves when the backend `waiting` stands behind the backend `holder` in
 * PostgreSQL's own list of locks; `false` when `ended` settles before that.
 */
export async function waitsBehind(admin, waiting, holder, ended) {
  let over = false;
  const end = () => (over = true);
  ended.then(end, end);
  for (let attempt = 0; attempt < 2000; attempt++) {
    const behind = await admin.run(
      `select ${holder} = any(pg_blocking_pids(${waiting}))`,
    );
    if (behind === "t") return true;
    if (over) return false;
    await sleep(5);
  }
  throw new Error("Neither waiting for the lock nor finished after 10 s");
}
