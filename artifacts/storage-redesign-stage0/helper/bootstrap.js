// Isolated stage 0 probe. The runner prepends `const probeConfig`. Never
// packaged into Citation Tracker and never run in a daily profile.
/* global probeConfig */
const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
);
let chromeHandle;
let openDatabase;

function install() {}
function uninstall() {}
function shutdown() {
  chromeHandle?.destruct();
}
function startup({ rootURI }, reason) {
  if (
    PathUtils.normalize(PathUtils.profileDir) !==
    PathUtils.normalize(probeConfig.profile)
  )
    return;
  chromeHandle = Cc["@mozilla.org/addons/addon-manager-startup;1"]
    .getService(Ci.amIAddonManagerStartup)
    .registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
      ["content", "ct-stage0", rootURI],
    ]);
  void main(reason);
}

const SCHEMA = [
  `CREATE TABLE devices(id INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE)`,
  `CREATE TABLE papers(
     id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE,
     monitored INTEGER NOT NULL, seq INTEGER NOT NULL, dev INTEGER NOT NULL,
     seed INTEGER, coverage TEXT, last_checked INTEGER,
     known INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE citations(
     paper INTEGER NOT NULL, work INTEGER NOT NULL,
     first_seen INTEGER NOT NULL, read INTEGER NOT NULL,
     seq INTEGER NOT NULL, dev INTEGER NOT NULL,
     PRIMARY KEY(paper, work)) WITHOUT ROWID`,
  `CREATE TABLE outbox(
     id INTEGER PRIMARY KEY, op TEXT NOT NULL UNIQUE, payload TEXT NOT NULL)`,
  `CREATE TABLE meta(key TEXT PRIMARY KEY, value) WITHOUT ROWID`,
  `CREATE TRIGGER citation_added AFTER INSERT ON citations BEGIN
     UPDATE papers SET known = known + 1, unread = unread + (NEW.read = 0)
     WHERE id = NEW.paper; END`,
  `CREATE TRIGGER citation_read AFTER UPDATE OF read ON citations
     WHEN OLD.read <> NEW.read BEGIN
     UPDATE papers SET unread = unread + OLD.read - NEW.read
     WHERE id = NEW.paper; END`,
];

const NEWER = `(excluded.seq > seq OR (excluded.seq = seq AND (
  (SELECT uuid FROM devices WHERE id = excluded.dev) >
    (SELECT uuid FROM devices WHERE id = citations.dev)
  OR (excluded.dev = dev AND excluded.read > read))))`;
const CONFLICT = `ON CONFLICT(paper, work) DO UPDATE SET
  first_seen = min(first_seen, excluded.first_seen),
  read = CASE WHEN ${NEWER} THEN excluded.read ELSE read END,
  dev = CASE WHEN ${NEWER} THEN excluded.dev ELSE dev END,
  seq = max(seq, excluded.seq)`;
const MERGE_JSON = `INSERT INTO citations(paper, work, first_seen, read, seq, dev)
  SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4,
    value ->> 5 FROM json_each(:json) WHERE true ${CONFLICT}`;
const MERGE_ROW = `INSERT INTO citations(paper, work, first_seen, read, seq, dev)
  VALUES(:paper, :work, :seen, :read, :seq, :dev) ${CONFLICT}`;

const pause = (ms) => Zotero.Promise.delay(ms);
const round = (value) => Math.round(value * 10) / 10;
const uuid = () => Services.uuid.generateUUID().toString().slice(1, -1);

// The largest interval between main-thread timer ticks while an action runs.
// nsITimer is not throttled in a background window. The idle value is the floor.
async function stalls(action) {
  const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
  const gaps = [];
  const started = Cu.now();
  let last = started;
  const tick = () => {
    const now = Cu.now();
    gaps.push(now - last);
    last = now;
  };
  timer.initWithCallback(
    { notify: tick },
    2,
    Ci.nsITimer.TYPE_REPEATING_PRECISE,
  );
  let value;
  try {
    value = await action();
  } finally {
    tick();
    timer.cancel();
  }
  return {
    ms: round(Cu.now() - started),
    maxGapMs: round(Math.max(...gaps)),
    gapsOver50: gaps.filter((gap) => gap > 50).length,
    gapsOver100: gaps.filter((gap) => gap > 100).length,
    ...(value === undefined ? {} : { value }),
  };
}

async function repeated(times, action) {
  const samples = [];
  const observed = await stalls(async () => {
    for (let i = 0; i < times; i++) {
      const started = Cu.now();
      await action(i);
      samples.push(Cu.now() - started);
    }
  });
  samples.sort((a, b) => a - b);
  return {
    times,
    medianMs: round(samples[Math.floor(times / 2)]),
    p95Ms: round(samples[Math.min(times - 1, Math.floor(times * 0.95))]),
    maxMs: round(samples.at(-1)),
    maxGapMs: observed.maxGapMs,
  };
}

const memoryMiB = () =>
  round(
    Cc["@mozilla.org/memory-reporter-manager;1"].getService(
      Ci.nsIMemoryReporterManager,
    ).residentUnique / 1048576,
  );

async function open(path, synchronous = "NORMAL") {
  const connection = await Sqlite.openConnection({ path });
  const mode = await connection.execute("PRAGMA journal_mode=WAL");
  await connection.execute(`PRAGMA synchronous=${synchronous}`);
  return { connection, mode: mode[0].getResultByIndex(0) };
}
const scalar = async (connection, sql, params) =>
  (await connection.execute(sql, params))[0]?.getResultByIndex(0);

async function create(path) {
  const { connection, mode } = await open(path);
  await connection.executeTransaction(async () => {
    for (const statement of SCHEMA) await connection.execute(statement);
    for (let i = 1; i <= 3; i++)
      await connection.execute("INSERT INTO devices VALUES(?, ?)", [i, uuid()]);
  });
  return { connection, mode };
}
const insertPapers = (connection, count) =>
  connection.execute(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO papers(id, path, monitored, seq, dev, seed, coverage, last_checked)
     SELECT i, 'users/0/items/' || printf('%08X', i), 1, i, 1 + i % 3,
       2000000000 + i, '{"status":"supported"}', 1790000000000 FROM n`,
    [count],
  );

class Generator {
  constructor() {
    const window = Zotero.getMainWindow();
    this.worker = new window.ChromeWorker(
      "chrome://ct-stage0/content/generator.js",
    );
  }
  call(message) {
    return new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }) => resolve(data);
      this.worker.onerror = (event) => reject(new Error(event.message));
      this.worker.postMessage(message);
    });
  }
  async feed(connection, { total, size, objects = false, after }) {
    let walPeak = 0;
    for (let offset = 0; offset < total; offset += size) {
      const batch = await this.call({ type: "batch", offset, size, objects });
      await connection.executeTransaction(async () => {
        if (objects) await connection.executeCached(MERGE_ROW, batch.payload);
        else
          await connection.executeCached(MERGE_JSON, { json: batch.payload });
        await connection.executeCached(
          "INSERT OR REPLACE INTO meta VALUES('cursor', ?)",
          [offset + batch.count],
        );
      });
      if (after) walPeak = Math.max(walPeak, await after());
    }
    return walPeak;
  }
}

const fileSize = async (path) =>
  (await IOUtils.exists(path)) ? (await IOUtils.stat(path)).size : 0;
const remove = async (path) => {
  for (const suffix of ["", "-wal", "-shm", "-journal"])
    await IOUtils.remove(path + suffix, { ignoreAbsent: true });
};

async function environment(report, directory) {
  const path = PathUtils.join(directory, "thread.sqlite");
  const { connection, mode } = await open(path);
  const options = (await connection.execute("PRAGMA compile_options")).map(
    (row) => row.getResultByIndex(0),
  );
  report.environment = {
    zotero: Zotero.version,
    platform: Services.appinfo.platformVersion,
    sqlite: await scalar(connection, "SELECT sqlite_version()"),
    journalMode: mode,
    pageSize: await scalar(connection, "PRAGMA page_size"),
    compileOptions: options.filter((option) =>
      /THREADSAFE|SYNCHRONOUS|JSON|DBSTAT|AUTOCHECKPOINT|DEFAULT_PAGE/.test(
        option,
      ),
    ),
    idle: await stalls(() => pause(5000)),
    // A long query: a small largest gap shows that it runs off the main thread.
    offMainThread: await stalls(() =>
      scalar(
        connection,
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n
         WHERE i < 8000000) SELECT sum(i) FROM n`,
      ),
    ),
    filesWhileOpen: (await IOUtils.getChildren(directory)).map((child) =>
      PathUtils.filename(child),
    ),
  };
  try {
    const second = await Sqlite.openConnection({ path });
    await second.execute("SELECT count(*) FROM sqlite_master");
    await second.close();
    report.environment.secondConnection = "allowed";
  } catch (error) {
    report.environment.secondConnection = `refused: ${error.message || error}`;
  }
  await connection.close();
  await remove(path);
}

async function scenario(directory, { name, papers, total, compare }) {
  const result = { name, papers, total, memoryBeforeMiB: memoryMiB() };
  const generator = new Generator();
  const { counts } = await generator.call({
    type: "generate",
    seed: 20261219,
    papers,
    total,
  });
  const sorted = [...counts].sort((a, b) => a - b);
  const largest = sorted.at(-1);
  result.largestPaper = largest;
  await pause(3000);

  if (compare) {
    // How rows reach SQLite decides what the main thread pays.
    result.methods = [];
    for (const [objects, size] of [
      [true, 1000],
      [true, 5000],
      [false, 1000],
      [false, 5000],
      [false, 20000],
    ]) {
      const path = PathUtils.join(directory, "method.sqlite");
      const { connection } = await create(path);
      await insertPapers(connection, papers);
      const measured = await stalls(() =>
        generator.feed(connection, { total: 100000, size, objects }),
      );
      delete measured.value;
      result.methods.push({
        method: objects ? "bound rows" : "one JSON text",
        batch: size,
        rows: 100000,
        ...measured,
      });
      await connection.close();
      await remove(path);
    }
  }

  const path = PathUtils.join(directory, `${name}.sqlite`);
  const { connection } = await create(path);
  const size = 5000;
  result.import = await stalls(async () => {
    await insertPapers(connection, papers);
    return {
      walPeakBytes: await generator.feed(connection, {
        total,
        size,
        after: () => fileSize(`${path}-wal`),
      }),
    };
  });
  result.memoryAfterImportMiB = memoryMiB();
  result.rows = await scalar(connection, "SELECT count(*) FROM citations");
  result.summaryMatches = !(await scalar(
    connection,
    `SELECT count(*) FROM papers p WHERE known <>
       (SELECT count(*) FROM citations WHERE paper = p.id) OR unread <>
       (SELECT count(*) FROM citations WHERE paper = p.id AND read = 0)`,
  ));
  await connection.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  result.databaseBytes = await fileSize(path);

  // A pull into a full database in random row order (every row already there),
  // and a catch-up into an empty one: the worst orders for a B-tree.
  await generator.call({ type: "shuffle" });
  await pause(3000);
  result.pullAlreadyPresent = await stalls(() =>
    generator.feed(connection, { total: Math.min(total, 100000), size }),
  );
  const catchUpPath = PathUtils.join(directory, "catchup.sqlite");
  const catchUp = await create(catchUpPath);
  await insertPapers(catchUp.connection, papers);
  result.catchUpRandomOrder = await stalls(() =>
    generator.feed(catchUp.connection, { total, size }),
  );
  await catchUp.connection.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  result.catchUpBytes = await fileSize(catchUpPath);
  await catchUp.connection.close();
  await remove(catchUpPath);

  const typical = counts.findIndex((count) => count >= 75 && count <= 95) + 1;
  const big = counts.indexOf(largest) + 1;
  const works = (
    await connection.execute(
      "SELECT paper, work FROM citations ORDER BY work LIMIT 400",
    )
  ).map((row) => [row.getResultByIndex(0), row.getResultByIndex(1)]);
  const toggle = (i) =>
    connection.executeTransaction(async () => {
      await connection.executeCached(
        `UPDATE citations SET read = 1 - read, seq = seq + 60000, dev = 1
         WHERE paper = ? AND work = ?`,
        works[i],
      );
      await connection.executeCached(
        "INSERT INTO outbox(op, payload) VALUES(?, ?)",
        [uuid(), JSON.stringify(works[i])],
      );
    });
  result.actions = {
    markOneRead: await repeated(200, toggle),
    checkWithFiveNew: await repeated(100, (i) =>
      connection.executeTransaction(async () => {
        const fresh = Array.from({ length: 5 }, (_, j) => [
          typical,
          8_000_000_000 + i * 5 + j,
          1_797_000_000_000,
          0,
          70000,
          1,
        ]);
        await connection.executeCached(MERGE_JSON, {
          json: JSON.stringify(fresh),
        });
        await connection.executeCached(
          "UPDATE papers SET last_checked = ? WHERE id = ?",
          [1_797_000_000_000 + i, typical],
        );
        await connection.executeCached(
          "INSERT INTO outbox(op, payload) VALUES(?, ?)",
          [uuid(), JSON.stringify(fresh)],
        );
      }),
    ),
    markLargestPaperRead: await repeated(1, () =>
      connection.executeTransaction(() =>
        connection.execute(
          "UPDATE citations SET read = 1, seq = 80000, dev = 1 WHERE paper = ?",
          [big],
        ),
      ),
    ),
    readTypicalPaper: await repeated(50, () =>
      connection.executeCached("SELECT * FROM citations WHERE paper = ?", [
        typical,
      ]),
    ),
    readLargestPaper: await repeated(5, () =>
      connection.executeCached("SELECT * FROM citations WHERE paper = ?", [
        big,
      ]),
    ),
    readAllSummaries: await repeated(10, async () => {
      const rows = await connection.executeCached(
        "SELECT path, unread FROM papers",
      );
      return new Map(
        rows.map((row) => [row.getResultByIndex(0), row.getResultByIndex(1)]),
      );
    }),
    // For the import verification and the digest: every row as page texts.
    readEverythingAsText: await repeated(1, async () => {
      let paper = 0;
      let work = 0;
      while (true) {
        const [row] = await connection.executeCached(
          `SELECT json_group_array(json_array(paper, work, first_seen, read, seq, dev)),
             max(paper), count(*) FROM (SELECT * FROM citations
             WHERE (paper, work) > (?, ?) ORDER BY paper, work LIMIT 20000)`,
          [paper, work],
        );
        if (!row.getResultByIndex(2)) return;
        paper = row.getResultByIndex(1);
        work = await scalar(connection, `SELECT json_extract(?, '$[#-1][1]')`, [
          row.getResultByIndex(0),
        ]);
      }
    }),
  };
  await connection.execute("PRAGMA synchronous=FULL");
  result.actions.markOneReadFullSync = await repeated(200, (i) =>
    toggle(i + 200),
  );
  await connection.execute("PRAGMA synchronous=NORMAL");
  await connection.close();

  const reopened = await stalls(async () => {
    openDatabase = (await open(path)).connection;
    await openDatabase.execute("SELECT count(*) FROM papers");
  });
  result.reopen = reopened;
  result.quickCheck = await stalls(() =>
    scalar(openDatabase, "PRAGMA quick_check(1)"),
  );
  result.integrityCheck = await stalls(() =>
    scalar(openDatabase, "PRAGMA integrity_check(1)"),
  );
  await openDatabase.close();
  result.memoryAfterMiB = memoryMiB();
  generator.worker.terminate();
  if (name !== probeConfig.keep) await remove(path);
  return result;
}

// Two rows per transaction and one acknowledgement outside the database, so a
// later start can tell lost and partial transactions apart.
async function writeLoop(connection, state, acknowledge) {
  let n = (await scalar(connection, "SELECT max(id) FROM outbox")) ?? 0;
  while (!state.stop) {
    n += 1;
    await connection.executeTransaction(async () => {
      await connection.executeCached(
        "INSERT INTO outbox(id, op, payload) VALUES(?, ?, 'loop')",
        [n, uuid()],
      );
      await connection.executeCached(
        "INSERT INTO citations VALUES(1, ?, 0, 0, 1, 1)",
        [9_000_000_000 + n],
      );
    });
    state.committed = n;
    await acknowledge(n);
  }
}

async function verify(connection) {
  const ack = PathUtils.join(probeConfig.root, "ack.txt");
  return {
    acknowledged: (await IOUtils.exists(ack))
      ? Number((await IOUtils.readUTF8(ack)).trim().split("\n").at(-1))
      : null,
    committed: await scalar(
      connection,
      "SELECT max(id) FROM outbox WHERE payload = 'loop'",
    ),
    partial: await scalar(
      connection,
      `SELECT count(*) FROM outbox o WHERE payload = 'loop' AND NOT EXISTS
       (SELECT 1 FROM citations WHERE paper = 1 AND work = 9000000000 + o.id)`,
    ),
    orphans: await scalar(
      connection,
      `SELECT count(*) FROM citations WHERE work > 9000000000 AND NOT EXISTS
       (SELECT 1 FROM outbox WHERE id = work - 9000000000)`,
    ),
    integrity: await scalar(connection, "PRAGMA integrity_check(1)"),
  };
}

async function main(reason) {
  const report = { processID: Services.appinfo.processID };
  // Zotero.Plugins listens for installations before it starts the add-ons it
  // finds, so one installed in between starts twice. Only the first measures.
  const first = !Services.env.get("CT_STAGE0_STARTED");
  Services.env.set("CT_STAGE0_STARTED", "1");
  await IOUtils.writeUTF8(
    PathUtils.join(probeConfig.root, "startups.txt"),
    `${report.processID} reason=${reason} first=${first}\n`,
    { mode: "appendOrCreate" },
  );
  if (!first) return;
  const { phase } = await IOUtils.readJSON(
    PathUtils.join(probeConfig.root, "phase.json"),
  );
  const save = () =>
    IOUtils.writeJSON(
      PathUtils.join(probeConfig.root, `${phase}.json`),
      report,
      {
        tmpPath: PathUtils.join(probeConfig.root, `${phase}.tmp`),
      },
    );
  await IOUtils.writeJSON(
    PathUtils.join(probeConfig.root, `${phase}.pid.json`),
    { processID: report.processID },
  );
  const quit = () => Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
  try {
    await Zotero.initializationPromise;
    await Zotero.uiReadyPromise;
    if (
      PathUtils.normalize(Zotero.DataDirectory.dir) !==
      PathUtils.normalize(probeConfig.data)
    )
      throw new Error("The data directory is not the isolated one.");
    const directory = PathUtils.join(
      Zotero.DataDirectory.dir,
      "citation-tracker",
    );
    const markerDirectory = PathUtils.join(
      Services.dirsvc.get("LocalAppData", Ci.nsIFile).path,
      probeConfig.markerName,
    );
    const marker = PathUtils.join(markerDirectory, "device.json");
    const path = PathUtils.join(directory, "loop.sqlite");
    report.subfolderSurvived = await IOUtils.exists(directory);
    await IOUtils.makeDirectory(directory, { ignoreExisting: true });

    if (phase.startsWith("measure")) {
      await pause(10000);
      if (phase === "measure-415k") await environment(report, directory);
      report.scenario = await scenario(
        directory,
        phase === "measure-415k"
          ? { name: "rows415k", papers: 5000, total: 415000, compare: true }
          : { name: "rows1500k", papers: 5000, total: 1500000 },
      );
      report.ok = true;
      await save();
      quit();
    } else if (phase === "clean-quit") {
      await IOUtils.makeDirectory(markerDirectory, { ignoreExisting: true });
      await IOUtils.writeJSON(marker, { deviceId: uuid() });
      const { connection } = await create(path);
      await insertPapers(connection, 10);
      const state = { stop: false };
      let loop;
      // What production would register: stop, finish the open transaction, close.
      Sqlite.shutdown.addBlocker("Citation Tracker stage 0 probe", async () => {
        state.stop = true;
        await loop;
        await connection.close();
        await IOUtils.writeUTF8(
          PathUtils.join(probeConfig.root, "closed.txt"),
          `${state.committed}`,
        );
      });
      loop = writeLoop(connection, state, (n) =>
        IOUtils.writeUTF8(
          PathUtils.join(probeConfig.root, "ack.txt"),
          `${n}\n`,
          {
            mode: "appendOrCreate",
          },
        ),
      );
      await pause(3000);
      report.ok = true;
      report.committedAtQuit = state.committed;
      await save();
      quit();
    } else if (phase.startsWith("kill")) {
      report.marker = (await IOUtils.readJSON(marker)).deviceId.length === 36;
      report.closedByBlocker = await IOUtils.exists(
        PathUtils.join(probeConfig.root, "closed.txt"),
      );
      report.bytesAtStart = {
        database: await fileSize(path),
        wal: await fileSize(`${path}-wal`),
      };
      const { connection } = await open(path);
      report.previous = await verify(connection);
      report.ok = true;
      await save();
      await writeLoop(connection, { stop: false }, (n) =>
        IOUtils.writeUTF8(
          PathUtils.join(probeConfig.root, "ack.txt"),
          `${n}\n`,
          {
            mode: "appendOrCreate",
          },
        ),
      );
    } else if (phase === "final") {
      const { connection } = await open(path);
      report.previous = await verify(connection);
      await connection.close();
      // The function Zotero's own data directory move uses, between two
      // temporary folders. Its full move always targets the default directory,
      // which is the user's real one, so it is never triggered here.
      const source = PathUtils.join(probeConfig.root, "source");
      const moved = PathUtils.join(probeConfig.root, "moved");
      await IOUtils.makeDirectory(source);
      await IOUtils.makeDirectory(moved);
      await IOUtils.copy(
        directory,
        PathUtils.join(source, "citation-tracker"),
        {
          recursive: true,
        },
      );
      const errors = await Zotero.File.moveDirectory(source, moved, {
        allowExistingTarget: true,
        noOverwrite: () => true,
      });
      const target = PathUtils.join(moved, "citation-tracker", "loop.sqlite");
      report.move = {
        errors: errors.length,
        databaseMoved: await IOUtils.exists(target),
      };
      const after = await open(target);
      report.move.afterMove = await verify(after.connection);
      await after.connection.close();
      await IOUtils.remove(markerDirectory, { recursive: true });
      report.markerRemoved = !(await IOUtils.exists(markerDirectory));
      report.ok = true;
      await save();
      quit();
    }
  } catch (error) {
    report.ok = false;
    report.error = `${error}\n${error.stack ?? ""}`;
    await save();
    quit();
  }
}
