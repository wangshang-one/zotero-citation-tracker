// The synchronization server for the tests inside Zotero: a throwaway PostgreSQL
// with PostgREST in front of it, the component that a Supabase project itself
// answers with, and one more HTTP service through which a test looks into the
// tables and changes them. Everything listens on 127.0.0.1 only.
import { execFile, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createProbe } from "node:net";
import { basename, join } from "node:path";
import process from "node:process";
import { Buffer } from "node:buffer";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, URL } from "node:url";
import { promisify } from "node:util";
import { Cluster } from "./cluster.mjs";

const run = promisify(execFile);
const file = fileURLToPath(
  new URL("../../supabase/sync/citation_tracker_sync.sql", import.meta.url),
);
/** Sessions of the administrator that the tests share. */
const SESSIONS = 6;

/** What the tests can call: the databases, each behind a PostgREST of its own. */
const DATABASES = {
  /** The product's file as it is. */
  sync: [file],
  /** A project in which nobody has installed the file. */
  bare: [],
  /** The product's push in a transaction it refuses with 40001. */
  isolated: [
    file,
    `alter function public.citation_tracker_sync_push(uuid, uuid, jsonb)
     set default_transaction_isolation = 'serializable'`,
  ],
};

/** Ends what a killed runner left in the folder of its test run: the PostgreSQL and
 * the PostgRESTs that have something in it as their argument. The name of the
 * folder is random, and Windows has two spellings of the path before it. */
export async function stopLeftServices(testRun) {
  if (!existsSync(join(testRun, "services"))) return;
  const folder = join(basename(testRun), "services");
  if (process.platform !== "win32") {
    await run("pkill", ["-9", "-f", "--", `postgres.*/${folder}/`]).catch(
      () => {}, // None is running.
    );
    return;
  }
  await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='postgrest.exe' OR Name='postgres.exe'" |
        Where-Object { $_.CommandLine.Contains($env:SERVICES_FOLDER + '\\') } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`,
    ],
    {
      windowsHide: true,
      env: { ...process.env, SERVICES_FOLDER: folder },
    },
  );
}

async function freePort() {
  const probe = createProbe();
  await new Promise((resolve, reject) => {
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const base64url = (value) => Buffer.from(value).toString("base64url");

export class Services {
  #cluster;
  #postgrests = [];
  #control;
  #free = [];
  #waiting = [];
  #own = new Map();
  #secret = randomBytes(32).toString("hex");
  #key = randomBytes(16).toString("hex");

  /** Resolves to the variable that the tests read. */
  async start(folder) {
    const { CITATION_TRACKER_PG_BIN: bin, CITATION_TRACKER_POSTGREST: rest } =
      process.env;
    if (!existsSync(rest ?? ""))
      throw new Error(
        "Set CITATION_TRACKER_POSTGREST to PostgREST's executable.",
      );
    this.#cluster = await Cluster.start({ parent: folder });
    const hosts = {};
    for (const [name, steps] of Object.entries(DATABASES)) {
      await this.#cluster.createDatabase(name);
      const admin = await this.#cluster.connect(name);
      for (const step of steps)
        if (step === file) await this.#cluster.applyFile(name, step);
        else await admin.run(step);
      await admin.close();
      hosts[name] = await this.#postgrest(
        folder,
        name,
        this.#cluster.uri(name),
        { bin, rest },
      );
    }
    // Two ways to be out of order: nobody listens, and no database behind it.
    hosts.closed = await freePort();
    hosts.down = await this.#postgrest(
      folder,
      "down",
      `postgresql://authenticator:none@127.0.0.1:${hosts.closed}/none`,
      { bin, rest },
    );
    for (let n = 0; n < SESSIONS; n++)
      this.#free.push(await this.#cluster.connect("sync"));
    const control = await this.#listen();
    return {
      SYNC_TEST_SERVICES: JSON.stringify({ hosts, control, key: this.#key }),
    };
  }

  async #postgrest(folder, name, uri, { bin, rest }) {
    const [port, admin] = [await freePort(), await freePort()];
    const config = join(folder, `${name}.conf`);
    await writeFile(
      config,
      Object.entries({
        "db-uri": uri,
        "db-schemas": "public",
        "db-anon-role": "anon",
        "db-pool": 20,
        "jwt-secret": this.#secret,
        "server-host": "127.0.0.1",
        "server-port": port,
        "admin-server-port": admin,
      })
        .map(([key, value]) => `${key} = ${JSON.stringify(value)}\n`)
        .join(""),
    );
    const log = join(folder, `${name}.log`);
    const output = openSync(log, "w");
    const child = spawn(rest, [config], {
      // Its libraries lie beside PostgreSQL.
      env: {
        ...process.env,
        PATH: `${bin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
      },
      stdio: ["ignore", output, output],
      windowsHide: true,
    });
    closeSync(output);
    const ended = new Promise((resolve) => {
      child.on("error", resolve);
      child.on("exit", resolve);
    });
    this.#postgrests.push({ child, ended });
    let over = false;
    void ended.then(() => (over = true));
    const path = name === "down" ? "live" : "ready";
    for (let attempt = 0; ; attempt++) {
      const answer = await globalThis
        .fetch(`http://127.0.0.1:${admin}/${path}`)
        .catch(() => undefined);
      if (answer?.ok) return port;
      if (over || attempt > 300)
        throw new Error(
          `PostgREST did not start: ${await readFile(log, "utf8")}`,
        );
      await sleep(100);
    }
  }

  /** The service of the tests: POST a JSON object, get `{ value }` or `{ error }`. */
  async #listen() {
    this.#control = createServer((request, response) => {
      if (request.headers["x-key"] !== this.#key) {
        response.writeHead(403).end();
        return;
      }
      const parts = [];
      request.on("data", (part) => parts.push(part));
      request.on("end", async () => {
        let answer;
        try {
          const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
          answer = { value: (await this.#answer(body)) ?? null };
        } catch (error) {
          answer = { error: error.message };
        }
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(answer));
      });
    });
    const port = await freePort();
    await new Promise((resolve) =>
      this.#control.listen(port, "127.0.0.1", resolve),
    );
    return port;
  }

  async #answer({ sql, connection, open, close, claims }) {
    if (claims) return this.#token(claims);
    if (open) {
      this.#own.set(open, await this.#cluster.connect("sync"));
      return null;
    }
    if (close) {
      await this.#own.get(close)?.close();
      this.#own.delete(close);
      return null;
    }
    if (connection) return this.#own.get(connection).json(sql);
    const session =
      this.#free.pop() ??
      (await new Promise((resolve) => this.#waiting.push(resolve)));
    try {
      return await session.json(sql);
    } finally {
      const next = this.#waiting.shift();
      if (next) next(session);
      else this.#free.push(session);
    }
  }

  /** A token as Supabase's sign-in service makes it. */
  #token(claims) {
    const body = [{ alg: "HS256", typ: "JWT" }, claims]
      .map((part) => base64url(JSON.stringify(part)))
      .join(".");
    const signature = createHmac("sha256", this.#secret)
      .update(body)
      .digest("base64url");
    return `${body}.${signature}`;
  }

  async stop() {
    this.#control?.closeAllConnections();
    this.#control?.close();
    for (const { child, ended } of this.#postgrests) {
      child.kill();
      await ended;
    }
    await this.#cluster?.stop();
  }
}
