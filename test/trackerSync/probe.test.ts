/**
 * The measurements on a Supabase project (probe.ts): npm run test:sync -- probe. It
 * belongs to no other run. SYNC_TEST_RELATIONSHIPS=640000 gives the size of the real run.
 *
 * Here every question is put to the test's own server, and to one that is broken in the
 * way that the question is about, as far as it can be broken here. For `npm run
 * measure:hosted` (scripts/measure-hosted.mjs) the same file measures the project that
 * the user names.
 */
import { assert } from "chai";
import { answered, lostConnection, sql, whileLocked, zipped } from "./fixtures";
import { Probe, type ProbeOptions, Sockets } from "./probe";
import { LocalProject } from "./probeProject";
import { CASES, type CaseName, cleaner, type Entry } from "./probeReport";
import { KEEP, ProbeWindow, testWindow } from "./probeWindow";

const env = (name: string) => Services.env.get(name);
/** "hosted", or "rehearsal": the same against the test's own server. */
const MEASURED = env("PROBE_MODE");
const MINUTES = 60_000;

const record = env("TEST_RECORD").replace(/\.jsonl$/, "");
const told: string[] = [];
let writing = Promise.resolve();
/** The runner shows these lines (scripts/test-parallel/run.mjs). */
function tell(line: string): void {
  told.push(line);
  writing = writing.then(async () => {
    await IOUtils.writeUTF8(`${record}.txt`, `${line}\n`, {
      mode: "appendOrCreate",
    });
  });
}

/** The one case of `npm run measure:hosted`. */
async function measureProject(): Promise<void> {
  (testWindow.document.getElementById("mocha") as HTMLElement).hidden = true;
  const window = new ProbeWindow();
  const quit = () => {
    // The stores are open still, and Zotero would wait for them for a minute. Its
    // profile goes with the run.
    Services.prefs.setIntPref("toolkit.asyncshutdown.crash_timeout", 3000);
    Zotero.Utilities.Internal.quit();
  };
  testWindow.addEventListener("unload", quit);
  // The connections belong to Zotero's main window.
  const main = Zotero.getMainWindow() as unknown as Window;
  const stay = (event: Event) => {
    event.preventDefault();
    window.show("Zotero's other window stays open, too, until this is over.");
  };
  main.addEventListener("close", stay);
  // Else the computer sleeps while nothing happens for an hour.
  const awake = Cc["@mozilla.org/power/powermanagerservice;1"]
    .getService(Ci.nsIPowerManagerService)
    .newWakeLock("screen", testWindow as unknown as mozIDOMWindow);
  const local =
    MEASURED === "rehearsal" ? await LocalProject.create() : undefined;
  try {
    const begun = window.ask((project) =>
      Probe.open({
        project,
        ...(local && { send: local.send }),
        relationships: Number(env("SYNC_TEST_RELATIONSHIPS") || 640_000),
        marks: 50,
        idleMs: local ? 0 : 65 * MINUTES,
        reuseMs: 15_000,
        patienceMs: 30_000,
        // A loop has three joins in it: after 5 s, 15 s and 60 s.
        watchMs: 3 * MINUTES,
        connectMs: 2 * MINUTES,
        retryMs: 5000,
        tell,
        show: (line) => window.show(`${line}\n\n${KEEP}`),
        save: async (report) =>
          void (await IOUtils.writeUTF8(env("PROBE_REPORT"), report)),
      }),
    );
    if (local) window.fill(local.fields);
    await (await begun).run();
    window.show("Finished. Both windows close by themselves.");
    await writing;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  } finally {
    awake.unlock();
    local?.leave();
    testWindow.removeEventListener("unload", quit);
    main.removeEventListener("close", stay);
  }
}

describe("Probe", function () {
  this.timeout(MEASURED ? 0 : 60 * MINUTES);
  if (MEASURED) {
    it("measures the project", measureProject);
    return;
  }

  let project: LocalProject;
  let reports: string[];

  const options = (changes: Partial<ProbeOptions> = {}): ProbeOptions => ({
    project: project.fields,
    send: project.send,
    relationships: 10_000,
    marks: 5,
    idleMs: 0,
    reuseMs: 15_000,
    patienceMs: 3000,
    watchMs: 3000,
    connectMs: 60_000,
    retryMs: 10,
    tell,
    save: async (report) => void reports.push(report),
    ...changes,
  });
  /** A push of the filling, and not the same text for another document. */
  const isPart = (name: string, { body = "" }: { body?: string }) => {
    if (name !== "push" || !body.includes('"relationships"')) return false;
    const sent = JSON.parse(body) as { p_device: string; p_document: string };
    return sent.p_device === sent.p_document;
  };
  /** Holds the row of the account until the function it gives is called: a push waits. */
  const holdAccount = () =>
    new Promise<() => Promise<void>>((held) => {
      const locked = whileLocked(
        `select 1 from public.citation_tracker_sync_accounts where user_id = '${project.account.id}' for update`,
        () =>
          new Promise((release) =>
            held(() => {
              release();
              return locked;
            }),
          ),
      );
    });
  const wait = (ms: number) =>
    new Promise<void>((resolve) => void setTimeout(resolve, ms));

  /** The entries of these cases as they stand in the report. */
  async function measure(
    names: readonly CaseName[],
    changes?: Partial<ProbeOptions>,
    between?: () => void,
  ): Promise<Record<string, Entry>> {
    const probe = await Probe.open(options(changes));
    between?.();
    await probe.run(names);
    const { finished, cases } = JSON.parse(reports.at(-1)!) as {
      finished: boolean;
      cases: Entry[];
    };
    assert.isTrue(finished);
    assert.deepEqual(
      cases.map((entry) => entry.case),
      CASES.filter((name) => names.includes(name)),
      "one case that fails does not end the run",
    );
    return Object.fromEntries(cases.map((entry) => [entry.case, entry]));
  }

  // As in a project of its own. With what the last case has left, PostgreSQL's
  // statistics know other accounts only, and the pushes to a new one get slow.
  beforeEach(async function () {
    await sql("truncate public.citation_tracker_sync_accounts cascade");
    await sql(
      `delete from pg_statistic where starelid in (
         select oid from pg_class where relname like 'citation_tracker_sync_%')`,
    );
    reports = [];
    project = await LocalProject.create();
  });

  afterEach(async function () {
    project.leave();
    await writing;
  });

  it("answers every question on a server that is in order", async function () {
    const relationships = Number(env("SYNC_TEST_RELATIONSHIPS") || 20_000);
    const report = await measure(CASES, {
      relationships,
      marks: 50,
      patienceMs: 30_000,
    });
    await IOUtils.writeUTF8(`${record}-report.json`, reports.at(-1)!);
    const has = (name: CaseName, entry: Entry) =>
      assert.deepInclude(report[name], { result: "ok", ...entry }, name);
    for (const name of CASES) has(name, {});

    has("setup", { limit: 8000 });
    assert.isAtLeast(report.setup.version as number, 170_000);
    const calls = (name: CaseName) =>
      (report[name].calls as Entry[]).map(({ call, status, code }) =>
        [call, status, code].join(" ").trim(),
      );
    assert.deepEqual(calls("setup"), [
      "join 200",
      "push 200",
      "pull 200",
      "summary 200",
    ]);
    assert.deepEqual(calls("without sign-in"), [
      "join 401 42501",
      "push 401 42501",
      "pull 401 42501",
      "summary 401 42501",
      "accounts 401 42501",
    ]);
    has("filling", { relationships, limit: 8000 });
    const sizes = report.filling.sizes as Entry[];
    assert.isAtLeast(sizes.length, 4);
    assert.equal(
      sizes.reduce((sum, { count }) => sum + (count as number), 0),
      report.filling.count,
    );
    assert.isAbove(report.filling.megabytes as number, 5);
    has("time limit", { status: 500, code: "57014", kind: "server" });
    assert.isAtLeast(report["time limit"].ms as number, 8000);
    has("fetching", { relationships, compressed: false });
    assert.isAbove(report.fetching.bytes as number, 100_000);
    assert.equal(report.fetching.bytes, report.fetching.transferred);
    assert.isAbove(report["one mark"].ms as number, 0);
    assert.isAbove(report.summary.ms as number, 0);
    has("notices", { count: 50, lost: 0, unusable: 0, connections: 1 });
    has("notices", { joins: 1, channel: "connected", timeouts: 0 });
    assert.isAbove(report.notices.median as number, 0);
    assert.deepEqual(
      (report["after subscribing"].gaps as Entry[]).map(({ seconds, lost }) => [
        seconds,
        lost,
      ]),
      [
        [0, 0],
        [1, 0],
        [3, 0],
        [10, 0],
      ],
    );
    has("idle", { lost: 0, connections: 0, joins: 0 });
    has("cut", { lost: 0, connections: 1, joins: 1 });
    has("equal", { differences: 0, count: 0 });
    assert.isAbove(report.equal.rows as number, relationships * 1.7);
    has("wrong password", {
      status: 400,
      code: "invalid_credentials",
      kind: "authentication",
    });
    assert.deepEqual(
      (report["used token"].tokens as Entry[]).map(
        ({ token, status, code, kind }) => [token, status, code, kind],
      ),
      [
        ["parent", 200, undefined, undefined],
        ["older", 400, "refresh_token_already_used", "authentication"],
      ],
    );
    has("expired token", { status: 401, kind: "authentication" });
    has("sign-out everywhere", {
      status: 400,
      code: "refresh_token_not_found",
      problem: "signed-out",
    });
  });

  it("tells a push that the time limit has cancelled, and goes on", async function () {
    let parts = 0;
    let release: (() => Promise<void>) | undefined;
    // The first part of the second step waits for the row of the account until the server ends it.
    project.onRequest = async (name, sent) => {
      if (name === "probe") await release?.();
      if (isPart(name, sent) && ++parts === 3) release = await holdAccount();
    };
    const report = await measure([
      "setup",
      "filling",
      "fetching",
      "one mark",
      "equal",
    ]);
    const { filling } = report;
    assert.deepInclude(filling, {
      result: "change",
      status: 500,
      code: "57014",
      relationships: 5000,
    });
    assert.include(told, "filling: change 57014");
    for (const name of ["fetching", "one mark", "equal"])
      assert.equal(report[name].result, "ok", name);
    assert.equal(report.fetching.relationships, 5000);
  });

  it("waits for what passes, and the filling goes on", async function () {
    let parts = 0;
    let anonymous = 0;
    const times: number[] = [];
    project.onRequest = async (name, sent) => {
      if (!sent.headers.Authorization && name === "join" && ++anonymous < 3)
        await answered(502);
      if (!isPart(name, sent)) return;
      times.push(performance.now());
      parts++;
      if (parts === 1) await answered(429, 1);
      if (parts === 2) await answered(503);
      if (parts === 3) await answered(504);
      if (parts === 5) await lostConnection();
      // Those of a gateway, and one that names no state of PostgreSQL.
      if (parts === 6) await answered(500);
      if (parts === 7) await answered(520);
      if (parts === 8) await answered(544);
    };
    const report = await measure(["setup", "without sign-in", "filling"], {
      relationships: 5000,
    });
    assert.deepInclude(report.filling, {
      result: "ok",
      relationships: 5000,
      count: 2,
      retries: 7,
    });
    assert.isAtLeast(times[1] - times[0], 1000, "as Retry-After says");
    assert.equal(report["without sign-in"].result, "ok");
    assert.equal(
      (report["without sign-in"].calls as Entry[])[0].retries,
      2,
      "the answer that passes is not the one that is judged",
    );
  });

  it("keeps the times of a filling that ends early, and says why", async function () {
    const names = ["setup", "filling", "fetching"] as const;
    const filled = async (
      hook: LocalProject["onRequest"],
      between = () => {},
    ) => {
      let parts = 0;
      project.onRequest = async (name, sent) => {
        if (isPart(name, sent) && ++parts === 3) between();
        await hook?.(name, sent);
      };
      const { filling, fetching } = await measure(names, {
        tell: (line) => {
          tell(line);
          if (/^filling: [a-z]/.test(line)) project.auth = undefined;
        },
      });
      assert.isAbove((filling.sizes as Entry[])[0].median as number, 0);
      assert.equal(fetching.result, "ok");
      return filling;
    };

    // A refusal that stays.
    let refuses = false;
    assert.deepInclude(
      await filled(
        async (name, sent) => {
          if (refuses && isPart(name, sent)) await answered(403);
        },
        () => (refuses = true),
      ),
      {
        ...{ result: "change", step: "push", count: 2 },
        ...{ status: 403, kind: "authorization" },
      },
    );

    // The gateway stays away.
    project = await LocalProject.create();
    let away = false;
    assert.deepInclude(
      await filled(
        async (name, sent) => {
          if (away && isPart(name, sent)) await answered(503);
        },
        () => (away = true),
      ),
      {
        ...{ result: "not measured", step: "push", count: 2 },
        ...{ status: 503, retries: 5 },
      },
    );

    // The token cannot be renewed, so the size of the database is not to be had either.
    project = await LocalProject.create();
    project.auth = (sent) =>
      "refresh_token" in sent
        ? { status: 503, body: { code: 503 } }
        : undefined;
    let ways = 0;
    const filling = await filled(async (name, sent) => {
      // A token lives for 65 s here, and the client renews it in its last 60.
      const { body = "" } = sent;
      if (name === "push" && body.includes("facts") && !isPart(name, sent))
        if (++ways === 1) await wait(6000);
    });
    assert.deepInclude(filling, {
      result: "not measured",
      step: "renewal",
      count: 1,
      status: 503,
      kind: "server",
    });
    assert.notProperty(filling, "megabytes");
  });

  it("takes the shortest way, and tells it", async function () {
    let [foreign, parts] = [0, 0];
    project.onRequest = async (name, sent) => {
      // One way that takes long would hide the work of the push after it.
      if (sent.body?.includes('"relationships"') && !isPart(name, sent))
        if (++foreign === 1) await wait(3000);
      if (isPart(name, sent) && ++parts === 1) await wait(2500);
    };
    const { filling } = await measure(["setup", "filling"], {
      relationships: 5000,
    });
    assert.isAtLeast(foreign, 3);
    assert.deepInclude(filling, { result: "change", slow: 1 });
    assert.isBelow(filling.way as number, 1500);
    const [size] = filling.sizes as Entry[];
    assert.equal(size.way, filling.way);
  });

  it("tells that the project has been used", async function () {
    await measure(["setup", "filling"], { relationships: 5000 });
    const report = await measure(["setup", "filling", "fetching"], {
      relationships: 5000,
    });
    assert.deepInclude(report.setup, { result: "ok", relationships: 5000 });
    assert.deepInclude(report.filling, {
      result: "not measured",
      used: true,
      count: 0,
      relationships: 5000,
    });
    assert.equal(report.fetching.result, "ok");
    assert.include(told, "filling: the project has 5000 relationships already");
  });

  it("tells a mark that the other computer cannot fetch", async function () {
    let marks = false;
    let pushed = false;
    project.onRequest = async (name) => {
      if (marks && name === "push") pushed = true;
      if (pushed && name === "pull") await answered(403);
    };
    const report = await measure(["setup", "filling", "fetching", "one mark"], {
      relationships: 5000,
      tell: (line) => {
        tell(line);
        if (line.startsWith("fetching")) marks = true;
      },
    });
    assert.deepInclude(report["one mark"], {
      ...{ result: "change", problem: "server", status: 403 },
    });
    assert.isAbove(report["one mark"].ms as number, 0, "A has sent it");
  });

  it("tells a mark that is refused or cancelled from one without an answer", async function () {
    const marked = async (push: () => Promise<unknown>) => {
      let marks = false;
      project.onRequest = async (name) => {
        if (marks && name === "push") await push();
      };
      const report = await measure(
        ["setup", "filling", "fetching", "one mark", "notices"],
        {
          relationships: 5000,
          tell: (line) => {
            tell(line);
            if (line.startsWith("fetching")) marks = true;
            if (line.startsWith("one mark")) marks = false;
          },
        },
      );
      assert.equal(report.notices.result, "ok");
      return report["one mark"];
    };
    assert.deepInclude(await marked(() => answered(403)), {
      ...{ result: "change", problem: "server", status: 403 },
    });

    project.leave();
    project = await LocalProject.create();
    assert.deepInclude(await marked(() => answered(503)), {
      ...{ result: "not measured", problem: "server", status: 503 },
    });

    project.leave();
    project = await LocalProject.create();
    let release: (() => void) | undefined;
    const cancelled = await marked(async () => {
      release ??= await holdAccount();
      // Longer than the server lets the push wait.
      setTimeout(release, 9000);
    });
    assert.deepInclude(cancelled, {
      ...{ result: "change", problem: "server", status: 500, code: "57014" },
    });
  });

  it("waits for the two computers' first answers, too", async function () {
    let [tokens, joins] = [0, 0];
    const lost = async (name: string) => {
      if (name === "token" && ++tokens === 1) await lostConnection();
      // After the two of the probe itself: each computer's first one.
      if (name === "join" && [3, 5].includes(++joins)) await lostConnection();
    };
    const report = await measure(
      ["setup", "filling", "fetching", "notices", "equal"],
      { relationships: 5000 },
      () => (project.onRequest = lost),
    );
    assert.isAtLeast(tokens, 2);
    assert.equal(joins, 6);
    for (const [name, { result }] of Object.entries(report))
      assert.equal(result, "ok", name);
  });

  it("does not judge what a computer without an account cannot measure", async function () {
    const names = [
      ...["setup", "filling", "fetching", "one mark", "notices"],
      ...["after subscribing", "idle", "cut", "equal"],
    ] as CaseName[];
    const unmeasured = (report: Record<string, Entry>) => {
      for (const name of names.slice(2))
        assert.equal(report[name].result, "not measured", name);
    };
    let away = false;
    project.onRequest = async (name) => {
      if (away && name === "join") await answered(503);
    };
    const unlinked = await measure(names, {
      relationships: 5000,
      tell: (line) => {
        tell(line);
        if (line === "filling: ok") away = true;
      },
    });
    unmeasured(unlinked);
    assert.deepInclude(unlinked.fetching, { status: 503, problem: "server" });

    project.leave();
    project = await LocalProject.create();
    const unsigned = await measure(
      names,
      { relationships: 5000 },
      () => (project.auth = () => ({ status: 503, body: { code: 503 } })),
    );
    assert.deepInclude(unsigned.setup, {
      ...{ result: "not measured", step: "sign-in", status: 503 },
    });
    unmeasured(unsigned);
  });

  it("does not take a server that is away for one that anybody can use", async function () {
    project.onRequest = async (name, { headers }) => {
      // The signing in has no token either.
      if (name !== "token" && !headers.Authorization) await answered(500);
    };
    const report = await measure(["setup", "without sign-in"]);
    const entry = report["without sign-in"];
    assert.equal(entry.result, "not measured");
    assert.equal((entry.calls as Entry[])[0].status, 500);
  });

  it("tells a subscription that is refused from one that gets no answer", async function () {
    const names = ["setup", "filling", "fetching", "notices"] as const;
    project.realtime.refuses = "Too many connections";
    const { notices: refused } = await measure(names, {
      relationships: 5000,
      connectMs: 7000,
    });
    assert.deepInclude(refused, {
      result: "change",
      channel: "subscription-rejected",
      refusal: "limit",
      timeouts: 0,
      count: 0,
    });
    // At once, by the library after a second, and by the product after five.
    assert.isAtLeast(refused.joins as number, 2);
    assert.isAtLeast(refused.rejections as number, 2);

    project.realtime.refuses = undefined;
    project.realtime.holdJoins = true;
    const { notices: silent } = await measure(names, {
      relationships: 5000,
      connectMs: 27_000,
    });
    assert.deepInclude(silent, {
      result: "change",
      channel: "connection-timeout",
      timeouts: 1,
      rejections: 0,
    });
  });

  it("tells a loop after the cut", async function () {
    const report = await measure(
      ["setup", "filling", "fetching", "notices", "cut"],
      {
        relationships: 5000,
        // The product connects again after 5, 15 and 60 s.
        watchMs: 85_000,
        tell: (line) => {
          tell(line);
          if (line.startsWith("notices")) project.realtime.drops = "connection";
        },
      },
    );
    assert.equal(report.notices.result, "ok");
    assert.equal(report.cut.result, "change");
    assert.isAtLeast(report.cut.joins as number, 3);
  });

  it("tells joins that open no connection", async function () {
    const report = await measure(
      ["setup", "filling", "fetching", "notices", "idle"],
      {
        relationships: 5000,
        idleMs: 145_000,
        tell: (line) => {
          tell(line);
          // A connection that has lasted for a minute is not given up: the library
          // joins again on it.
          if (line.startsWith("notices"))
            setTimeout(() => {
              project.realtime.drops = "channel";
              project.realtime.last.failChannel();
            }, 62_000);
        },
      },
    );
    assert.equal(report.idle.result, "change");
    assert.isAtLeast(report.idle.joins as number, 3);
    assert.isBelow(
      report.idle.connections as number,
      report.idle.joins as number,
    );
  });

  it("counts the joins on a real socket too", async function () {
    const sockets = new Sockets();
    try {
      const { WebSocket: Present } = Zotero.getMainWindow() as unknown as {
        WebSocket: typeof WebSocket;
      };
      // Nobody listens there.
      const socket = new Present("ws://127.0.0.1:1/");
      assert.throws(() => socket.send('["1","1","a","phx_join",{}]'));
      assert.equal(sockets.joins, 1);
      socket.close();
    } finally {
      sockets.restore();
    }
  });

  it("tells why a subscription was refused, as the service words it", async function () {
    const sockets = new Sockets();
    try {
      const { WebSocket: Present } = Zotero.getMainWindow() as unknown as {
        WebSocket: typeof WebSocket;
      };
      const words: unknown[] = [];
      for (const reason of [
        "PostgresChangesSubscribeTimeout: the wait ran out",
        "The join has timed out",
        "RealtimeDisabledForConfiguration: the table is not enabled for Realtime",
        "ConnectionRateLimitReached: Too many connected users",
        "InvalidJWTToken: Token has expired",
      ]) {
        project.realtime.refuses = reason;
        const socket = new Present("wss://project.test/");
        sockets.refusal = undefined;
        socket.send('["1","1","a","phx_join",{}]');
        await wait(50);
        words.push(sockets.refusal);
      }
      assert.deepEqual(words, [
        "timeout",
        "timeout",
        "other",
        "limit",
        "token",
      ]);
    } finally {
      sockets.restore();
    }
  });

  it("tells how far the answers are compressed", async function () {
    const { send } = project;
    const report = await measure(["setup", "filling", "fetching"], {
      relationships: 5000,
      send: (async (...values: Parameters<typeof send>) => {
        const answer = await send(...values);
        return String(values[1]).endsWith("_pull") ? zipped(answer) : answer;
      }) as typeof send,
    });
    const { bytes, transferred } = report.fetching as Record<string, number>;
    assert.deepInclude(report.fetching, {
      result: "ok",
      compressed: true,
      relationships: 5000,
    });
    assert.isAbove(transferred, 1000);
    assert.isAbove(bytes, 3 * transferred);
  });

  it("tells lost notices, also right after connecting", async function () {
    const names = ["setup", "filling", "fetching"] as const;
    // The parts of the filling go first, then five marks and one for each gap.
    let marks = 0;
    let [began, after] = [false, 0];
    project.onRequest = (name) => {
      if (name === "push" && began) marks++;
    };
    project.loses = () => began && (marks === 2 || marks === after);
    const report = await measure([...names, "notices", "after subscribing"], {
      tell: (line) => {
        tell(line);
        if (line.startsWith("fetching")) began = true;
        if (line.startsWith("notices")) after = marks + 1;
      },
    });
    assert.deepInclude(report.notices, {
      result: "change",
      count: 5,
      lost: 1,
    });
    assert.equal(report["after subscribing"].result, "change");
    assert.deepEqual(
      (report["after subscribing"].gaps as Entry[]).map(({ lost }) => lost),
      [1, 0, 0, 0],
    );
  });

  it("tells rows that anybody can read", async function () {
    const accounts = "public.citation_tracker_sync_accounts";
    await sql(`grant select on ${accounts} to anon`);
    try {
      const report = await measure(["setup", "without sign-in"]);
      const entry = report["without sign-in"];
      assert.equal(entry.result, "change");
      assert.deepInclude((entry.calls as Entry[]).at(-1), {
        call: "accounts",
        status: 200,
      });
    } finally {
      await sql(`revoke select on ${accounts} from anon`);
    }
  });

  it("tells a session that the service refuses", async function () {
    const report = await measure(
      ["setup", "filling", "fetching", "equal", "wrong password"],
      {
        tell: (line) => {
          tell(line);
          if (line.startsWith("filling: ok")) project.signOutEverywhere();
        },
        // Over the time after which the client renews every token.
        relationships: 20_000,
      },
    );
    assert.equal(report.filling.result, "ok");
    assert.notEqual(report.equal.result, "ok");
    assert.equal(report.equal.problem, "signed-out");
    assert.equal(report["wrong password"].result, "ok");
  });

  it("tells a sign-in that a wrong password opens, and not a service that is away", async function () {
    const answers = (status: number, body: object) => {
      project.auth = (sent) =>
        sent.password?.endsWith("-") ? { status, body } : undefined;
    };
    const names = ["setup", "wrong password"] as const;
    answers(200, {
      access_token: "a",
      refresh_token: "b",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: project.account.id },
    });
    assert.deepInclude((await measure(names))["wrong password"], {
      result: "change",
      status: 200,
    });
    answers(500, { code: 500, error_code: "unexpected_failure" });
    assert.deepInclude((await measure(names))["wrong password"], {
      result: "not measured",
      status: 500,
      code: "unexpected_failure",
      kind: "server",
    });
  });

  it("lets none of the typed values into the report or the terminal", async function () {
    const { url, key, email, password } = project.fields;
    const secrets = [url, key, email, password, "project.test"];
    const plant = secrets.join(" ");
    // One value that looks like a code, as the sign-in service writes them.
    project.fields.password = "correct_horse";
    const from = told.length;
    let planted = 0;
    const { send } = project;
    const report = await measure(
      ["setup", "without sign-in", "filling", "summary", "wrong password"],
      {
        send: (async (...values: Parameters<typeof send>) => {
          const { headers = {}, body } = values[2] as {
            headers: Record<string, string>;
            body?: string;
          };
          const name = String(values[1]).split("_").at(-1);
          const spoilt =
            name === "summary" ||
            (name === "push" && !headers.Authorization) ||
            body?.includes("correct_horse-");
          if (!spoilt) return send(...values);
          planted++;
          const code = name === "summary" ? plant : "correct_horse";
          const answer = {
            code: name === "summary" ? plant : 400,
            ...(name !== "summary" && { error_code: code }),
            message: plant,
            details: plant,
            hint: plant,
          };
          throw Object.assign(new Error(plant), {
            name: "correcthorse",
            url: `${url}/${plant}`,
            xmlhttp: {
              status: 400,
              response: answer,
              responseURL: `${url}/${plant}`,
              getResponseHeader: () => plant,
              getAllResponseHeaders: () => plant,
              channel: { QueryInterface: () => ({ decodedBodySize: plant }) },
            },
          });
        }) as typeof send,
      },
    );
    assert.isAtLeast(planted, 3);
    assert.equal(report["wrong password"].status, 400);
    const text = [...reports, ...told.slice(from)].join("\n").toLowerCase();
    for (const secret of [...secrets, "correct_horse"])
      assert.notInclude(text, secret.toLowerCase());
  });

  it("keeps fields that it does not know, and values of another form, out of the report", function () {
    const clean = cleaner(["https://abcdef.supabase.co/", "k", "e", "57014"]);
    assert.deepEqual(
      clean({
        case: "filling",
        result: "change",
        message: "a text",
        status: 500,
        code: "57014",
        ms: 1.25,
        relationships: 157014,
        error: "Error: with a text",
        sizes: [{ count: 1, address: "https://x" }],
      }),
      {
        case: "filling",
        result: "change",
        status: 500,
        ms: 1.3,
        sizes: [{ count: 1 }],
      },
    );
    for (const code of ["abcdef_ghi", "ABCDEF"])
      assert.deepEqual(clean({ code }), {});
  });

  it("asks until the project is the scratch project, and never writes to another", async function () {
    const window = new ProbeWindow();
    try {
      let probe: Probe | undefined;
      void window
        .ask((typed) => Probe.open(options({ project: typed })))
        .then((opened) => (probe = opened));
      const requests: string[] = [];
      project.onRequest = (name) => void requests.push(name);
      const wrong = async (fields: object, says: string) => {
        window.fill({ ...project.fields, ...fields });
        while (!window.waiting)
          await new Promise((resolve) => setTimeout(resolve, 20));
        assert.include(window.text, says);
      };
      await wrong({ url: "project" }, "address or the key");
      await wrong({ key: "sb_secret_0123456789abcdef" }, "address or the key");
      await wrong({ password: "wrong" }, "refuses the e-mail");
      project.host = "bare";
      await wrong({}, "does not have the pasted SQL");
      project.host = "sync";
      project.auth = () => ({ status: 500, body: {} });
      await wrong({}, "answers with an error");
      project.auth = undefined;
      project.onRequest = () => lostConnection();
      await wrong({}, "does not answer");
      project.onRequest = undefined;
      assert.deepEqual(
        requests.filter((name) => !["token", "probe"].includes(name)),
        [],
      );
      window.fill({
        ...project.fields,
        url: "https://project.test/rest/v1/",
      });
      while (!probe) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.include(window.text, "It runs");
      await probe.run([]);
    } finally {
      window.remove();
    }
  });
});
