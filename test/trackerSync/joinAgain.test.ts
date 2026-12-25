/** C5: the two sides find together again, and never without an end. */
import { assert } from "chai";
import type { SupabaseSyncError } from "../../src/modules/supabaseSyncTypes";
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import type {
  SyncMemory,
  SyncProblem,
} from "../../src/modules/trackerStore/syncContract";
import {
  COLLECTION_A,
  MINUTE,
  PAPER_A,
  PAPER_B,
  pathOf,
  withConnection,
} from "../trackerStoreFixtures";
import {
  Account,
  answered,
  assertNothingSkipped,
  assertSynced,
  cancelled,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  foreignWork,
  hold,
  lostConnection,
  manyRows,
  sql,
  when,
  type Call,
} from "./fixtures";

const HOUR = 60 * MINUTE;
const WEEK = 7 * 24 * HOUR;

/** Another document in place of the account's: everything in the old is gone. */
const replaceDocument = (account: Account) =>
  sql(
    `update public.citation_tracker_sync_accounts set document_id = gen_random_uuid() where user_id = '${account.id}'`,
  );

/** The server's data as they were at an earlier revision. */
const setBack = (account: Account, revision: number) =>
  sql(
    `${["collections", "papers", "relationships", "works"]
      .map(
        (name) =>
          `delete from public.citation_tracker_sync_${name} where account = ${account.row} and revision > ${revision};`,
      )
      .join(" ")}
     update public.citation_tracker_sync_accounts set revision = ${revision} where user_id = '${account.id}'`,
  );

/**
 * Made up: a row that the server counts and never sends. No sequence of pushes makes
 * one; it stands for a difference that joining again does not mend.
 */
const lastingDifference = (account: Account) =>
  sql(
    `insert into public.citation_tracker_sync_relationships(work, revision, first_seen, paper, account, batch, alert)
     select 123, 0, now(), id, account, 1, false from public.citation_tracker_sync_papers where account = ${account.row} limit 1`,
  );

/** Every summary that this computer asks for from now on ends like this, from the `nth`
 * one on, until the function it returns is called. */
function failSummaries(
  computer: Computer,
  fail: () => Promise<unknown>,
  nth = 1,
): () => void {
  let count = 0;
  computer.onPoint = async ({ name, when: moment }) => {
    if (name === "request.summary" && moment === "before" && ++count >= nth)
      await fail();
  };
  return () => (computer.onPoint = undefined);
}

/** What the computer remembers of its comparisons. */
const compared = ({ memory }: Computer) =>
  (JSON.parse(memory ?? "null") as SyncMemory | null)?.comparison ?? null;

const rejoins = ({ events }: Computer) =>
  events.filter((name) => name === "store.rejoin").length;

/** Takes a folder out of the database below the plugin, as a fault in it would. */
async function loseFolder(computer: Computer, path: string): Promise<void> {
  await computer.end();
  await withConnection(
    pathOf(computer.files, "database"),
    async (connection) => {
      await connection.execute("DELETE FROM collections WHERE path = ?", [
        path,
      ]);
      const [row] = await connection.execute("SELECT changes()");
      assert.equal(row.getResultByIndex(0), 1, "the row was there");
    },
  );
  await computer.start();
  const { collections = [] } = await computer.records();
  assert.notInclude(
    collections.map((row) => row.path),
    path,
    "the start alone does not bring it back",
  );
}

describe("C5 joining again", function () {
  // A client that joins again without an end fails after this.
  this.timeout(60_000);

  let account: Account;
  let a: Computer;

  beforeEach(async function () {
    account = await Account.create();
    a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.monitor(COLLECTION_A);
    await a.cycle();
  });

  afterEach(cleanUpSync);

  it("sends nothing to another document of the same user and keeps the link and the outbox until the user links", async function () {
    const old = account.linked;
    await a.mark(PAPER_A, "W2");
    const waiting = await a.waiting();
    await replaceDocument(account);
    const digest = await account.digest();
    for (const what of ["at once", "at the next attempt"]) {
      const names = await a.requestsOf(() => a.sync.syncNow());
      assert.notInclude(names, "join", what);
      assert.deepInclude(
        a.sync.status,
        { linked: true, problem: "other-document", pending: true },
        what,
      );
      assert.deepEqual(await account.digest(), digest, what);
      assert.deepEqual(await a.store.account(), old, what);
      assert.deepEqual(await a.waiting(), waiting, what);
    }
    await account.join();
    await a.link();
    assert.deepEqual(await a.store.account(), account.linked);
    // The rows of the old document count as well: only its name was changed.
    await assertSynced(account, [a], "linked again", everything([a]));
  });

  it("sends nothing when the account does not exist any more", async function () {
    await a.mark(PAPER_A, "W2");
    const waiting = await a.waiting();
    await sql(
      `delete from public.citation_tracker_sync_accounts where user_id = '${account.id}'`,
    );
    await a.sync.syncNow();
    assert.equal(a.sync.status.problem, "other-document");
    assert.deepEqual(await a.waiting(), waiting);
    assert.equal(
      await sql(
        `select count(*) from public.citation_tracker_sync_accounts where user_id = '${account.id}'`,
      ),
      0,
      "the client makes no account by itself",
    );
    await account.join();
    await a.link();
    await assertSynced(account, [a], "linked again", everything([a]));
  });

  it("gives an account that was set back everything again, with what still waits", async function () {
    const other = foreign(1);
    const { previous } = await account.push(other);
    await a.cycle();
    for (const pending of [false, true]) {
      if (pending) await a.mark(PAPER_A, "W2");
      const what = pending ? "with a waiting click" : "with nothing waiting";
      await setBack(account, previous);
      const names = await a.cycle();
      assert.notInclude(names, "join", what);
      await assertSynced(account, [a], what, everything([a], [other]));
    }
  });

  it("gives an account that was set back everything also when another computer has gone on there", async function () {
    const first = foreign(1);
    const { previous } = await account.push(first);
    await a.cycle();
    await setBack(account, previous);
    await a.mark(PAPER_A, "W2");
    // Its revision is below the cursor of this store still.
    const later: RecordBatch[] = [];
    when(a, "store.rejoin", "after", async () => {
      later.push(foreign(2));
      await account.push(foreign(2));
    });
    await a.cycle();
    await assertSynced(
      account,
      [a],
      "after both",
      everything([a], [first, ...later]),
    );
  });

  it("brings back a row that was lost below the cursor, found by the weekly comparison", async function () {
    const all = await account.records();
    await loseFolder(a, COLLECTION_A);
    a.files.time += WEEK / 2;
    await a.cycle();
    a.files.time += WEEK;
    await a.cycle();
    await assertSynced(account, [a], "a week later", all);
    // The comparison is made again only after another week.
    assert.notInclude(await a.cycle(), "summary");
  });

  it("finds a row that was lost while everything was fetched for the first time", async function () {
    const other = manyRows(PAPER_A, 50, 1000);
    await account.push(other);
    const b = await Computer.create("B", account);
    // Made up: the page loses a work on its way, as no server answers.
    b.onPoint = ({ name, when: moment, call }) => {
      if (name !== "request.pull" || moment !== "after") return;
      b.onPoint = undefined;
      const { batch } = call!.answer as { batch: { works: unknown[] } };
      batch.works.pop();
    };
    await b.link();
    await assertSynced(account, [b], "after linking", await account.records());
  });

  it("joins only once more for a difference that stays, tells of it and goes on with the work", async function () {
    await lastingDifference(account);
    a.files.time += 2 * WEEK;
    const from = a.calls.length;
    await a.cycle();
    assert.isTrue(a.sync.status.differs);
    assert.equal(
      a.calls
        .slice(from)
        .filter(({ name, body }) => name === "pull" && !body.p_after).length,
      1,
      "everything is fetched once more",
    );
    for (const what of ["the same Zotero", "after a restart"]) {
      if (what !== "the same Zotero") await a.restart();
      a.files.time += 2 * WEEK;
      const later = a.calls.length;
      await a.monitor(COLLECTION_A, what === "the same Zotero");
      await a.cycle();
      await a.cycle();
      const calls = a.calls.slice(later);
      assert.notInclude(
        calls.map(({ name }) => name),
        "summary",
        what,
      );
      assert.isEmpty(
        calls.filter(({ name, body }) => name === "pull" && !body.p_after),
        `${what}: nothing is fetched from the beginning`,
      );
      assert.isTrue(a.sync.status.differs, what);
      assert.lengthOf(await a.waiting(), 0, what);
    }

    // The user's link permits a comparison again, and this time it is well.
    await sql(
      `delete from public.citation_tracker_sync_relationships where account = ${account.row} and revision = 0`,
    );
    await a.link();
    assert.isFalse(a.sync.status.differs);
    await assertSynced(account, [a], "linked again", everything([a]));
  });

  it("does not join a second time when Zotero ends between the comparison and its repetition", async function () {
    await lastingDifference(account);
    a.files.time += 2 * WEEK;
    let rejoined = 0;
    const count = () => {
      rejoined += a.events.filter((name) => name === "store.rejoin").length;
      a.events = [];
    };
    a.events = [];
    const held = hold(a, "store.rejoin", "after");
    void a.sync.syncNow();
    await held.reached;
    await a.kill();
    count();
    for (let n = 0; n < 3; n++) {
      a.files.time += 2 * WEEK;
      await a.cycle();
      count();
    }
    assert.equal(rejoined, 1);
    assert.isTrue(a.sync.status.differs);
  });

  // Faults: only the kept preference ends the joining again, so without it one cycle
  // fetches and sends everything for ever; each reason to join again has its own limit.
  for (const [what, prepare] of [
    [
      "when the preference keeps nothing",
      // Made up: a preference that cannot be written.
      async () =>
        Object.defineProperty(a, "memory", { get: () => null, set: () => {} }),
    ],
    [
      "when the account was set back and differs as well",
      async () => {
        const { previous } = await account.push(foreign(1));
        await a.cycle();
        await setBack(account, previous);
      },
    ],
  ] as const)
    it(`joins once in a cycle ${what}`, async function () {
      await prepare();
      await lastingDifference(account);
      let rejoined = 0;
      a.onPoint = ({ name, when: moment }) => {
        if (name !== "store.rejoin" || moment !== "before") return;
        // Without a limit the cycle does not end by itself.
        if (++rejoined === 3) a.sync.stop();
      };
      await a.sync.syncNow();
      assert.equal(rejoined, 1);
      assert.deepInclude(a.sync.status, {
        problem: null,
        differs: true,
        running: false,
      });
      assert.lengthOf(await a.waiting(), 0);
    });

  it("does not compare while something waits or another computer has gone on", async function () {
    a.files.time += 2 * WEEK;
    const other = foreign(3);
    // Between the last page and the sums of the server.
    when(a, "request.summary", "before", async () => {
      await account.push(other);
    });
    a.events = [];
    await a.cycle();
    assert.notInclude(a.events, "store.rejoin", "this is no difference");
    assert.isFalse(a.sync.status.differs);
    await a.cycle();
    await assertSynced(account, [a], "afterwards", everything([a], [other]));
  });

  /* ---- a comparison that the server cancels ---- */

  // Faults: a problem although everything has arrived; a cancelled comparison that is
  // taken for an equal one or for a difference; one that nobody can read of anywhere.
  it("ends the first cycle well when the server cancels the comparison, which stays due", async function () {
    const other = foreign(1);
    await account.push(other);
    const b = await Computer.create("B", account);
    const { logError } = Zotero;
    const logged: unknown[] = [];
    Zotero.logError = ((error: unknown) =>
      void logged.push(error)) as typeof logError;
    try {
      failSummaries(b, cancelled);
      const names = await b.requestsOf(() => b.link());
      assert.lengthOf(
        names.filter((name) => name === "summary"),
        1,
      );
    } finally {
      Zotero.logError = logError;
    }
    assert.deepInclude(b.sync.status, {
      linked: true,
      problem: null,
      differs: false,
      pending: false,
      lastSuccess: b.files.time,
    });
    assert.isNull(compared(b), "the comparison is still due");
    assert.equal(rejoins(b), 0);
    // Zotero itself logs the failed request, without the client's reading of it.
    assert.include(
      logged.map((error) => (error as SupabaseSyncError)?.databaseCode),
      "57014",
      "the log says so",
    );
    await assertSynced(account, [b], "linked", everything([a], [other]));
  });

  // Faults: asked again at every cycle, or never again; the hour counted once only.
  it("asks for a cancelled comparison again after an hour, and finds the row that was lost", async function () {
    const all = await account.records();
    const b = await Computer.create("B", account);
    const recover = failSummaries(b, cancelled);
    await b.link();
    await loseFolder(b, COLLECTION_A);
    // The start of Zotero has permitted one.
    assert.include(await b.cycle(), "summary");
    for (const what of ["after the first", "after the second"]) {
      for (const ms of [0, HOUR - 2 * MINUTE]) {
        b.files.time += ms;
        assert.notInclude(await b.cycle(), "summary", what);
        assert.equal(b.sync.status.lastSuccess, b.files.time, what);
      }
      b.files.time += 3 * MINUTE;
      if (what === "after the second") recover();
      assert.include(await b.cycle(), "summary", what);
    }
    assert.equal(compared(b)?.result, "equal");
    await assertSynced(account, [b], "compared", all);
  });

  // Faults: a wait that outlives the client which has it; a link that keeps it.
  it("asks for a cancelled comparison at once after a restart and after a new link", async function () {
    const all = await account.records();
    const b = await Computer.create("B", account);
    failSummaries(b, cancelled);
    await b.link();
    // It ends Zotero and starts it again.
    await loseFolder(b, COLLECTION_A);
    b.onPoint = undefined;
    assert.include(await b.cycle(), "summary", "after the restart");
    await assertSynced(account, [b], "after the restart", all);

    const recover = failSummaries(b, cancelled);
    await b.link();
    recover();
    assert.notInclude(await b.cycle(), "summary");
    assert.include(await b.requestsOf(() => b.link()), "summary", "a new link");
    assert.equal(compared(b)?.result, "equal");
  });

  for (const again of ["after an hour", "after a restart"]) {
    const wait = async () => {
      if (again === "after a restart") return a.restart();
      a.files.time += HOUR + MINUTE;
    };

    // Fault: a cancelled weekly comparison that waits for another week.
    it(`makes a weekly comparison that was cancelled ${again}, and finds the row that was lost`, async function () {
      const all = await account.records();
      await loseFolder(a, COLLECTION_A);
      const last = compared(a);
      assert.equal(last?.result, "equal");
      a.files.time += 2 * WEEK;
      const recover = failSummaries(a, cancelled);
      assert.include(await a.cycle(), "summary");
      assert.deepEqual(compared(a), last, "nothing was compared");
      recover();
      assert.notInclude(await a.cycle(), "summary");
      await wait();
      assert.include(await a.cycle(), "summary");
      await assertSynced(account, [a], again, all);
      assert.isAbove(compared(a)!.at, last!.at);
    });

    // Faults: the memory of the joining again lost with the cancelled comparison, so
    // that it joins again a second time; the difference never told.
    it(`tells a difference that stays when the comparison after joining again was cancelled, ${again}`, async function () {
      await lastingDifference(account);
      a.files.time += 2 * WEEK;
      a.events = [];
      const recover = failSummaries(a, cancelled, 2);
      await a.cycle();
      assert.equal(rejoins(a), 1);
      assert.equal(compared(a)?.result, "rejoined");
      assert.isFalse(a.sync.status.differs, "nobody knows yet");
      recover();
      assert.notInclude(await a.cycle(), "summary");
      await wait();
      assert.include(await a.cycle(), "summary");
      assert.equal(compared(a)?.result, "differs");
      assert.isTrue(a.sync.status.differs);
      assert.equal(rejoins(a), 1, "it joins again only once");
    });
  }

  // Faults: a failure of another kind at the comparison that is passed over like a
  // cancelled one, or that puts the comparison off for an hour as well.
  for (const [what, problem, fail] of [
    ["no connection", "offline", lostConnection],
    // Made up: the status alone, as a gateway answers.
    ["a refused token", "signed-out", () => answered(401)],
    ["a server that is away", "server", () => answered(503)],
    ["a failure without a state", "server", () => answered(500)],
    ["another document", "other-document", () => replaceDocument(account)],
  ] as [string, SyncProblem, () => Promise<unknown>][])
    it(`tells the problem when this meets the comparison, and compares at the next cycle: ${what}`, async function () {
      const { document } = account;
      const { lastSuccess } = a.sync.status;
      const last = compared(a);
      a.files.time += 2 * WEEK;
      a.events = [];
      const recover = failSummaries(a, fail);
      const names = await a.requestsOf(() => a.sync.syncNow());
      assert.include(names, "summary");
      assert.deepInclude(a.sync.status, {
        ...{ linked: true, problem, lastSuccess, differs: false },
      });
      assert.deepEqual(compared(a), last);
      assert.equal(rejoins(a), 0);
      recover();
      await sql(
        `update public.citation_tracker_sync_accounts set document_id = '${document}' where user_id = '${account.id}'`,
      );
      assert.include(await a.cycle(), "summary");
      assert.equal(a.sync.status.lastSuccess, a.files.time);
      await assertSynced(account, [a], "afterwards", everything([a]));
    });

  /*
   * A page that was asked for before joining again. Inside one client the only way
   * is the joining again in the same cycle: its pages start from nothing. A page
   * can also come late to a client that was stopped while another one, of the next
   * start of the runtime, links or joins again.
   */
  it("asks for everything from the beginning after joining again, not from where it was", async function () {
    await account.push(foreign(1));
    await a.cycle();
    const all = await account.records();
    await setBack(account, 1);
    const from = a.calls.length;
    await a.cycle();
    const calls = a.calls.slice(from);
    const refused = calls.findIndex(({ status }) => status === 400);
    assert.isAtLeast(refused, 0, "the server refused the old cursor");
    const pulls = calls
      .slice(refused + 1)
      .filter(({ name }) => name === "pull");
    if (pulls.length) assert.equal(pulls[0].body.p_after, 0);
    await assertSynced(account, [a], "after joining again", all);
  });

  it("loses no other computer's click when the account is set back between two pages", async function () {
    // Three pages; a push takes 5,000 rows.
    for (const from of [100_000, 200_000, 300_000])
      await account.push(manyRows(PAPER_A, 2400, from));
    const other = foreign(1);
    const b = await Computer.create("B", account);
    // A client may ask for the third page before it has the second. The account is
    // set back when the second is on its way, so the third is refused, and such a
    // client joins again first and gets the second page only afterwards.
    let isBack!: () => void;
    const back = new Promise<void>((resolve) => (isBack = resolve));
    let isJoined!: () => void;
    const joined = new Promise<void>((resolve) => (isJoined = resolve));
    const pulls: (Call | undefined)[] = [];
    b.onPoint = async ({ name, when: moment, call }) => {
      if (name === "store.rejoin" && moment === "after") isJoined();
      if (name !== "request.pull") return;
      if (moment === "before") {
        if (pulls.push(call) === 3) await back;
      } else if (call === pulls[1]) {
        await setBack(account, 1);
        // It takes revisions that the page on its way has as well.
        await account.push(other);
        isBack();
        await Promise.race([joined, Zotero.Promise.delay(1000)]);
      }
    };
    await b.link();
    // Twice means that the comparison has mended what the cursor passed.
    assert.lengthOf(
      b.events.filter((name) => name === "store.rejoin"),
      1,
    );
    await b.cycle();
    await assertNothingSkipped(account, b, "afterwards");
    await assertSynced(account, [b], "afterwards");
    assert.include(await b.list(PAPER_B), foreignWork(1));
  });

  it("lets no page in that was asked for before the store was linked anew", async function () {
    await account.push(foreign(1));
    const held = hold(a, "request.pull", "after");
    const old = a.sync.syncNow();
    await held.reached;
    a.sync.stop();
    a.newClient();
    const other = await Account.create();
    a.user = other;
    await a.link();
    const cursor = await a.store.cursor();
    const records = await a.records();
    a.events = [];
    held.release();
    await old;
    await Zotero.Promise.delay(300);
    assert.deepEqual(a.events, [], "the late page touches nothing");
    assert.equal(await a.store.cursor(), cursor);
    assert.deepEqual(await a.records(), records);
  });
});
