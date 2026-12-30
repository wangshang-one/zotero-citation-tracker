import { assert } from "chai";
import {
  ENTRY_FORMAT,
  type Act,
  type PaperEnvironment,
} from "../src/modules/paperData/contract";
import {
  DatabaseLockTimeout,
  DatabaseStatementError,
} from "../src/modules/trackerStore/boundedConnection";
import { connect } from "../src/modules/trackerStore/database";
import {
  A,
  B,
  DATASET,
  REPAIR_STEPS,
  append,
  acts,
  capture,
  cleanup,
  close,
  copyDirectory,
  databaseImage,
  putDatabase,
  environment,
  file,
  logText,
  hash,
  observable,
  open,
  prepared,
  point,
  submission,
  uuid,
  rejection,
  savePoint,
  stopped,
  submit,
} from "./paperDataFixtures";

const garbage = new Uint8Array([0x81, 0xff, 0, 5]);
const damageDatabase = (env: PaperEnvironment) =>
  putDatabase(env, { "": garbage });

async function example(shortLastAct = false) {
  const env = await environment();
  const { store, dataset } = await prepared(env);
  const first = await submit(
    store,
    shortLastAct ? submission([point(), point("38", "Second")]) : undefined,
  );
  await savePoint(store);
  const earlier = shortLastAct
    ? await observable(store, dataset, await acts(env))
    : undefined;
  await close(store);
  const earlierDb = await databaseImage(env);
  assert.equal(
    new TextDecoder().decode(earlierDb[""]!.slice(0, 16)),
    "SQLite format 3\0",
  );
  const earlierLog = await IOUtils.read(file(env, "log"));
  const live = await open(env);
  if (shortLastAct) {
    // One small entry still changes two points atomically. The recovery and
    // durability matrices separately exercise damage and interruption of multi-entry acts.
    await live.dismiss(first.readings.map(({ entry }) => entry));
  } else {
    await live.setMembers(dataset, [
      { of: A, body: { state: "out" } },
      { of: B, body: { state: "in", pdfs: [] } },
    ]);
  }
  const complete = await acts(env);
  const expected = await observable(live, dataset, complete);
  await close(live);
  return { env, dataset, earlierDb, earlierLog, complete, expected, earlier };
}

async function verify(
  env: PaperEnvironment,
  dataset: string,
  expected: Awaited<ReturnType<typeof example>>["expected"],
  complete: Awaited<ReturnType<typeof acts>>,
) {
  const store = await open(env);
  assert.deepEqual(await acts(env), complete);
  assert.deepEqual(await observable(store, dataset, complete), expected);
  return store;
}

async function corruptMiddle(env: PaperEnvironment) {
  const lines = (await logText(env)).split("\n");
  lines[1] = "?" + lines[1].slice(1);
  const broken = lines.join("\n");
  await IOUtils.writeUTF8(file(env, "log"), broken, { flush: true });
  return broken;
}

describe("Paper data: recovery of the two homes", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  for (const problem of [
    "missing database",
    "older database",
    "damaged database",
    "missing log",
    "older log",
    "middle line",
    "both recoverable",
  ] as const) {
    it(
      "recovers " + problem + " and stays repaired on the next opening",
      async function () {
        const { env, dataset, earlierDb, earlierLog, complete, expected } =
          await example();
        let brokenLog: string | undefined;
        if (problem === "missing database") await putDatabase(env);
        if (problem === "older database") await putDatabase(env, earlierDb);
        if (problem === "damaged database") await damageDatabase(env);
        if (problem === "missing log") await IOUtils.remove(file(env, "log"));
        if (problem === "older log")
          await IOUtils.write(file(env, "log"), earlierLog);
        if (problem === "middle line") brokenLog = await corruptMiddle(env);
        if (problem === "both recoverable") {
          await putDatabase(env, earlierDb);
          brokenLog = await corruptMiddle(env);
        }
        const first = await verify(env, dataset, expected, complete);
        if (brokenLog !== undefined)
          assert.isTrue((await logText(env)).startsWith(brokenLog));
        if (
          problem === "middle line" ||
          problem === "both recoverable" ||
          problem === "older log"
        ) {
          assert.equal(first.notices.actsWrittenAgain, 1);
        }
        let aside: string | undefined;
        if (problem === "damaged database") {
          const name = first.notices.databaseSetAside;
          assert.isString(name);
          aside = PathUtils.join(file(env, "aside"), name!);
          assert.deepEqual(await IOUtils.read(aside), garbage);
        }
        await close(first);
        const repaired = await logText(env);
        const second = await verify(env, dataset, expected, complete);
        assert.equal(second.notices.actsWrittenAgain, 0);
        assert.equal(await logText(env), repaired);
        if (aside) assert.deepEqual(await IOUtils.read(aside), garbage);
      },
    );
  }

  for (const backupContainsLast of [true, false]) {
    it(
      "recovers after every byte cut in the final line, database " +
        (backupContainsLast ? "has" : "lacks") +
        " the last act",
      async function () {
        this.timeout(600_000);
        const {
          env,
          dataset,
          earlierDb,
          earlierLog,
          expected,
          complete,
          earlier,
        } = await example(true);
        const database = backupContainsLast
          ? await databaseImage(env)
          : earlierDb;
        const log = await IOUtils.read(file(env, "log"));
        const recoveredActs = backupContainsLast
          ? complete
          : complete.slice(0, -1);
        const retained = await environment();
        const firstByte = earlierLog.length;
        for (let end = firstByte; end < log.length; end++) {
          const label = "cut at byte " + (end - firstByte);
          await putDatabase(retained, database);
          await IOUtils.write(file(retained, "log"), log.slice(0, end));
          const store = await open(retained);
          assert.deepEqual(await acts(retained), recoveredActs, label);
          if (!backupContainsLast && end > firstByte) {
            assert.equal(store.notices.lastAct, "unfinished", label);
          }
          assert.deepEqual(
            await observable(store, dataset, recoveredActs),
            backupContainsLast ? expected : earlier,
            label,
          );
          const priorBytes = await IOUtils.read(file(retained, "log"));
          assert.deepEqual(
            priorBytes.slice(0, end),
            log.slice(0, end),
            label + " damaged bytes kept",
          );
          // Even if the cut dropped only LF, the old bytes must remain an invalid line.
          const assertSealed = async () => {
            if (end === firstByte) return;
            const tail = new TextDecoder().decode(
              (await IOUtils.read(file(retained, "log"))).slice(firstByte),
            );
            const newline = tail.indexOf("\n");
            assert.isAtLeast(
              newline,
              end - firstByte,
              label + " fragment closed",
            );
            const sealed = tail.slice(0, newline);
            assert.isFalse(
              /^[0-9a-f]{64} /.test(sealed) &&
                hash(sealed.slice(65)) === sealed.slice(0, 64),
              label + " fragment never becomes a valid line",
            );
          };
          await assertSealed();
          const renamed = { ...DATASET, name: label };
          await store.saveDataset(dataset, renamed);
          const after = await acts(retained);
          assert.deepEqual(after.slice(0, -1), recoveredActs, label);
          assert.lengthOf(after, recoveredActs.length + 1, label);
          await close(store);
          const again = await open(retained);
          await assertSealed();
          assert.deepEqual(await acts(retained), after, label);
          assert.deepInclude(await again.datasets(), {
            object: dataset,
            body: renamed,
          });
          assert.equal(again.notices.lastAct, "whole", label);
          await close(again);
        }
      },
    );
  }

  it("warns that the last act may be lost when a partial tail follows acts missing from SQLite", async function () {
    const { env, earlierDb, complete } = await example();
    await putDatabase(env, earlierDb);
    await IOUtils.writeUTF8(file(env, "log"), "partial tail", {
      mode: "append",
      flush: true,
    });
    const first = await open(env);
    assert.equal(first.notices.lastAct, "may-be-lost");
    assert.deepEqual(await acts(env), complete);
    await close(first);
    assert.equal((await open(env)).notices.lastAct, "whole");
  });

  for (const loss of [
    "gap",
    "unreadable tail",
    "bad final checksum",
  ] as const) {
    it(
      "stops with unchanged evidence when both homes leave " + loss,
      async function () {
        const { env } = await example();
        await damageDatabase(env);
        if (loss === "gap") {
          await corruptMiddle(env);
        } else if (loss === "unreadable tail") {
          const log = await IOUtils.read(file(env, "log"));
          await IOUtils.write(file(env, "log"), log.slice(0, -10));
        } else {
          const log = (await logText(env)).split("\n");
          log[log.length - 2] = "?" + log[log.length - 2].slice(1);
          await IOUtils.writeUTF8(file(env, "log"), log.join("\n"), {
            flush: true,
          });
        }
        const broken = await IOUtils.read(file(env, "log"));
        for (let attempt = 0; attempt < 2; attempt++) {
          await stopped(() => open(env), "damaged");
          assert.deepEqual(await IOUtils.read(file(env, "log")), broken);
          assert.deepEqual(await IOUtils.read(file(env, "database")), garbage);
          assert.isFalse(await IOUtils.exists(file(env, "aside")));
        }
      },
    );
  }

  for (const repair of ["rewrite log", "rebuild database"] as const) {
    const steps =
      repair === "rewrite log"
        ? (["before-repair", "after-repair"] as const)
        : ([...REPAIR_STEPS, "before-set-aside", "after-set-aside"] as const);
    for (const step of steps) {
      it(
        repair + " survives interruption and I/O refusal at " + step,
        async function () {
          const { env, dataset, expected, complete } = await example();
          if (repair === "rewrite log") await corruptMiddle(env);
          else await damageDatabase(env);
          const failure = await environment();
          await copyDirectory(env.directory, failure.directory);
          const shot = await capture(env, step, async () => {
            await close(await verify(env, dataset, expected, complete));
          });
          let reached = false;
          failure.onStep = async (seen) => {
            if (seen !== step) return;
            reached = true;
            throw new DOMException(
              "Injected repair failure",
              "QuotaExceededError",
            );
          };
          if (repair === "rewrite log" && step === "before-repair")
            await stopped(() => open(failure), "disk-full");
          else await rejection(() => open(failure));
          assert.isTrue(reached);
          delete failure.onStep;
          for (const recovered of [shot, failure]) {
            for (let opening = 0; opening < 2; opening++) {
              await close(await verify(recovered, dataset, expected, complete));
            }
            if (repair === "rebuild database") {
              const retained = await IOUtils.getChildren(
                file(recovered, "aside"),
              );
              const bytes = await Promise.all(
                retained.map((path) => IOUtils.read(path)),
              );
              assert.deepInclude(bytes, garbage);
            }
          }
        },
      );
    }
  }

  it("removes only its interrupted .check and .new database files and sidecars", async function () {
    const { env, dataset, expected, complete } = await example();
    const stem = "papers.sqlite." + uuid();
    const disposable = [
      stem + ".check",
      stem + ".check-wal",
      stem + ".new",
      stem + ".new-journal",
      stem + ".new-shm",
    ];
    const other = [
      stem + ".backup",
      stem + ".new.txt",
      "previous.sqlite." + uuid() + ".new",
      "papers.sqlite." + "-".repeat(36) + ".new",
    ];
    for (const name of [...disposable, ...other])
      await IOUtils.write(PathUtils.join(env.directory, name), garbage);
    const reopened = await verify(env, dataset, expected, complete);
    for (const name of disposable)
      assert.isFalse(
        await IOUtils.exists(PathUtils.join(env.directory, name)),
        name,
      );
    for (const name of other)
      assert.deepEqual(
        await IOUtils.read(PathUtils.join(env.directory, name)),
        garbage,
        name,
      );
    await close(reopened);
  });

  it("re-reads both homes under the lock after another program commits during preflight", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    await close(store);
    const previous = (await acts(env))
      .flatMap(({ entries }) => entries)
      .find(({ object }) => object === dataset)!;
    const number = (await acts(env)).at(-1)!.number + 1;
    const foreignBody = { ...DATASET, name: "Committed by the other program" };
    const next: Act = {
      number,
      entries: [
        {
          id: uuid(),
          object: dataset,
          kind: "dataset",
          body: foreignBody,
          previous: [previous.id],
          by: { kind: "user" },
          at: new Date(env.now()).toISOString(),
          format: ENTRY_FORMAT,
        },
      ],
    };
    const log = file(env, "log");
    const read = IOUtils.read;
    let committed = false;
    IOUtils.read = async (path, options) => {
      const bytes = await read(path, options);
      if (path === log && !committed) {
        // Hold the read result at N while a genuine second SQLite connection
        // performs the same log-first commit as a different program.
        const other = await connect(file(env, "database"));
        try {
          await other.executeTransaction(async () => {
            await append(env, next);
            await other.execute(
              "INSERT INTO entries (act, place, entry) VALUES (?, ?, ?)",
              [number, 0, JSON.stringify(next.entries[0])],
            );
          });
        } finally {
          await other.close();
        }
        committed = true;
      }
      return bytes;
    };
    let reopened;
    try {
      reopened = await open(env);
    } finally {
      IOUtils.read = read;
    }
    assert.isTrue(
      committed,
      "the competing transaction committed during preflight",
    );
    assert.deepInclude(await reopened.datasets(), {
      object: dataset,
      body: foreignBody,
    });
    await reopened.saveDataset(dataset, { ...DATASET, name: "Next local act" });
    const saved = await acts(env);
    assert.deepEqual(
      saved.slice(-2).map((act) => act.number),
      [number, number + 1],
    );
    await close(reopened);
    const again = await open(env);
    const history = await again.history(dataset);
    assert.deepEqual(
      history.map((entry) => ("id" in entry ? entry.id : entry.stored.id)),
      saved.flatMap(({ entries }) =>
        entries.filter(({ object }) => object === dataset).map(({ id }) => id),
      ),
    );
  });

  it("holds the database against an independent SQLite connection until close", async function () {
    const { env, dataset, expected, complete } = await example();
    const live = await verify(env, dataset, expected, complete);
    let foreignOpened = false;
    const transaction = async () => {
      const foreign = await connect(file(env, "database"));
      foreignOpened = true;
      try {
        await foreign.execute("BEGIN IMMEDIATE", [], 500);
        await foreign.execute("ROLLBACK");
      } finally {
        await foreign.close();
      }
    };
    const locked = await rejection(transaction);
    assert.isTrue(
      locked instanceof DatabaseLockTimeout ||
        (locked instanceof DatabaseStatementError &&
          [5, 6].includes(locked.sqliteCode)) ||
        (!foreignOpened &&
          (locked as { result?: number } | null)?.result ===
            Cr.NS_ERROR_STORAGE_BUSY),
      String(locked),
    );
    await close(live);
    await transaction();
    await close(await verify(env, dataset, expected, complete));
  });

  it("leaves log recovery to the holder of the database lock", async function () {
    const { env, dataset, earlierLog, complete, expected } = await example();
    await IOUtils.write(file(env, "log"), earlierLog);
    const foreign = await connect(file(env, "database"));
    try {
      await foreign.execute("BEGIN IMMEDIATE", [], 1500);
      await stopped(() => open(env), "locked");
      assert.deepEqual(await IOUtils.read(file(env, "log")), earlierLog);
    } finally {
      await foreign.close();
    }
    await close(await verify(env, dataset, expected, complete));
  });

  it("reports no-access when the database is read-only and keeps both homes", async function () {
    const { env, dataset, expected, complete } = await example();
    const path = file(env, "database");
    const before = await databaseImage(env);
    const log = await logText(env);
    await IOUtils.setPermissions(path, 0o444);
    try {
      await stopped(() => open(env), "no-access");
      assert.deepEqual(await databaseImage(env), before);
      assert.equal(await logText(env), log);
    } finally {
      await IOUtils.setPermissions(path, 0o644);
    }
    await close(await verify(env, dataset, expected, complete));
  });

  it("stops for a database with a future SQLite user_version even with a usable log", async function () {
    const { env } = await example();
    type Connection = {
      execute(sql: string): Promise<unknown>;
      close(): Promise<void>;
    };
    const { Sqlite } = ChromeUtils.importESModule(
      "resource://gre/modules/Sqlite.sys.mjs",
    ) as unknown as {
      Sqlite: {
        openConnection(options: { path: string }): Promise<Connection>;
      };
    };
    const connection = await Sqlite.openConnection({
      path: file(env, "database"),
    });
    try {
      await connection.execute("PRAGMA user_version = 1000000");
    } finally {
      await connection.close();
    }
    const before = await databaseImage(env);
    const log = await logText(env);
    await stopped(() => open(env), "newer");
    assert.deepEqual(await databaseImage(env), before);
    assert.equal(await logText(env), log);
    assert.isFalse(await IOUtils.exists(file(env, "aside")));
  });

  it("holds the claim and leaves other files byte-identical through writes and repair", async function () {
    const env = await environment();
    const sentinels = [
      "state.sqlite",
      "changes.log",
      "previous.sqlite",
      "unrelated.tmp",
    ];
    for (const name of sentinels)
      await IOUtils.write(PathUtils.join(env.directory, name), garbage);
    const { store } = await prepared(env);
    await stopped(() => open(env), "locked");
    await submit(store);
    await close(store);
    await damageDatabase(env);
    await close(await open(env));
    for (const name of sentinels)
      assert.deepEqual(
        await IOUtils.read(PathUtils.join(env.directory, name)),
        garbage,
      );
  });
});
