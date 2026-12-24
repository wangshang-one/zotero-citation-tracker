/** C6: local data goes to an account only after the user linked this store to it. */
import { assert } from "chai";
import type { SyncProblem } from "../../src/modules/trackerStore/syncContract";
import {
  COLLECTION_B,
  PAPER_A,
  pathOf,
  withConnection,
} from "../trackerStoreFixtures";
import {
  Account,
  assertSynced,
  atPoint,
  cleanUpSync,
  Computer,
  everything,
  factsOf,
  foreign,
  hold,
  lostConnection,
  pointsOf,
  sql,
  when,
} from "./fixtures";

const WEEK = 7 * 24 * 60 * 60_000;

describe("C6 accounts", function () {
  this.timeout(180_000);

  let account: Account;
  let other: Account;
  let a: Computer;

  beforeEach(async function () {
    account = await Account.create();
    other = await Account.create();
    await other.push(foreign(66));
    a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();
  });

  afterEach(cleanUpSync);

  /** Every request so far carried the token of this user. */
  const assertOnlyBy = (user: Account, from: number, what: string) =>
    assert.deepEqual(
      [...new Set(a.calls.slice(from).map((call) => call.user))].filter(
        (id) => id !== user.id,
      ),
      [],
      what,
    );

  it("sends nothing of this store while another user is signed in, and everything when the first one is back", async function () {
    await a.mark(PAPER_A, "W2");
    const waiting = await a.waiting();
    const [cursor, digest] = [await a.store.cursor(), await other.digest()];
    a.user = other;
    for (const restarted of [false, true]) {
      if (restarted) await a.restart();
      assert.deepEqual(await a.requestsOf(() => a.sync.syncNow()), []);
      assert.deepInclude(a.sync.status, {
        linked: true,
        problem: "other-account",
        pending: true,
      });
    }
    assert.deepEqual(await a.waiting(), waiting);
    assert.equal(await a.store.cursor(), cursor);
    assert.deepEqual(await other.digest(), digest);
    a.user = account;
    await a.cycle();
    await assertSynced(account, [a], "the first user again", everything([a]));
  });

  it("gives nothing to another user who signs in before any request of a cycle, and takes nothing of theirs", async function () {
    const digest = await other.digest();
    let n = 0;
    // Two parts, a pull and the weekly comparison.
    const prepare = async () => {
      n++;
      await a.check(
        `users/7/items/MANY${String(n).padStart(4, "0")}`,
        Array.from({ length: 2600 }, (_, i) => ({
          id: `W${n}${10_000 + i}`,
          facts: factsOf(`Work ${i}`),
        })),
        { seed: "W8810" },
      );
      await account.push(foreign(n));
      a.files.time += 2 * WEEK;
    };
    await prepare();
    const points = await pointsOf(a, () => a.cycle());
    const asked = points.flatMap(({ name, when }, index) =>
      name === "connection" && when === "before" ? [index] : [],
    );
    assert.isAtLeast(asked.length, 4, "it is asked before every request");
    for (const index of asked) {
      const what = `before request ${asked.indexOf(index) + 1}`;
      await prepare();
      const from = a.calls.length;
      atPoint(a, index, () => {
        a.user = other;
      });
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "other-account", what);
      assertOnlyBy(account, from, what);
      assert.deepEqual(await other.digest(), digest, what);
      assert.deepEqual(await a.store.account(), account.linked, what);
      a.onPoint = undefined;
      a.user = account;
      await a.cycle();
      await assertSynced(
        account,
        [a],
        what,
        everything(
          [a],
          Array.from({ length: n }, (_, i) => foreign(i + 1)),
        ),
      );
    }
  });

  it("does not take the document of another user for its own when they sign in before a refusal is handled", async function () {
    await a.mark(PAPER_A, "W2");
    const waiting = await a.waiting();
    await sql(
      `update public.citation_tracker_sync_accounts set document_id = gen_random_uuid() where user_id = '${account.id}'`,
    );
    const digest = await other.digest();
    const held = hold(a, "request.push", "after");
    const from = a.calls.length;
    const cycle = a.sync.syncNow();
    await held.reached;
    a.user = other;
    held.release();
    await cycle;
    assert.equal(a.sync.status.problem, "other-account");
    assertOnlyBy(account, from, "after the refusal");
    assert.deepEqual(await other.digest(), digest);
    assert.deepEqual(await a.store.account(), account.linked);
    assert.deepEqual(await a.waiting(), waiting);
  });

  /** `click` during an operation that has not ended; `other` signs in before it has.
   * It fails, so that what waits still waits when the joining has its turn. */
  const duringAnOperation = async (
    clicking: Account | null,
    click: () => Promise<unknown>,
  ) => {
    a.user = account;
    const running = hold(a, "request.push", "before");
    const cycle = a.sync.syncNow();
    await running.reached;
    a.user = clicking;
    const linking = click();
    await Zotero.Promise.delay(100);
    a.user = other;
    running.release(lostConnection);
    await cycle;
    await linking;
  };

  /** Each lets the user change after the click of `by`; `other` is there then. */
  const CHANGES: {
    what: string;
    problem: SyncProblem;
    /** The requests that `by` makes, where their number is certain. */
    joins?: number;
    during(click: () => Promise<unknown>, by: Account): Promise<void>;
  }[] = [
    {
      what: "another one signs in while an earlier operation still runs",
      problem: "other-account",
      joins: 0,
      during: (click, by) => duringAnOperation(by, click),
    },
    {
      what: "another one is there when a refused sign-in is renewed",
      problem: "other-account",
      joins: 1,
      during: async (click, by) => {
        const exp = Math.floor(Date.now() / 1000) - 3600;
        a.token = () => a.user!.token(a.user === by ? { exp } : {});
        when(a, "request.join", "after", async () => {
          a.user = other;
        });
        await click();
      },
    },
    {
      what: "another one signs in while the answer is on its way",
      problem: "other-account",
      joins: 1,
      during: async (click) => {
        when(a, "request.join", "after", async () => {
          a.user = other;
        });
        await click();
      },
    },
    {
      what: "the user signs out while the answer is on its way",
      problem: "signed-out",
      joins: 1,
      during: async (click) => {
        when(a, "request.join", "after", async () => {
          a.user = null;
        });
        await click();
      },
    },
    {
      what: "nobody is signed in at the click, and another one before its turn",
      problem: "signed-out",
      joins: 0,
      during: (click) => duringAnOperation(null, click),
    },
    {
      what: "another one signs in while the token is looked up",
      problem: "other-account",
      during: async (click, by) => {
        a.token = () => {
          a.token = undefined;
          a.user = other;
          return by.token();
        };
        await click();
      },
    },
  ];
  for (const { what, problem, joins, during } of CHANGES)
    it(`links nobody but the user of the click, and leaves everything as it was: ${what}`, async function () {
      await a.mark(PAPER_A, "W2");
      const held = async () => ({
        account: await a.store.account(),
        waiting: await a.waiting(),
        cursor: await a.store.cursor(),
        records: await a.records(),
        other: await other.digest(),
      });
      const before = await held();
      assert.isNotNull(before.cursor);
      assert.lengthOf(before.waiting, 1);
      // With the linked account a joining again would drop cursor and outbox.
      for (const by of [account, await Account.create({ joined: false })]) {
        const who = by === account ? "the linked user" : "a new user";
        let from = 0;
        let outcome: unknown;
        a.user = by;
        await during(() => {
          from = a.calls.length;
          return a.sync.link().then(
            () => (outcome = "it resolved"),
            (error: unknown) => (outcome = error),
          );
        }, by);
        a.onPoint = undefined;
        a.token = undefined;
        assertOnlyBy(by, from, who);
        assert.instanceOf(outcome, Error, `${who}: linking rejects`);
        assert.equal(a.sync.status.problem, problem, who);
        if (joins !== undefined)
          assert.deepEqual(
            a.calls.slice(from).map(({ name }) => name),
            Array(joins).fill("join"),
            who,
          );
        assert.deepEqual(await held(), before, who);
      }
      a.user = account;
      await a.cycle();
      await assertSynced(account, [a], "the first user again", everything([a]));
    });

  describe("tells what the store holds when it fails while the link changes", function () {
    const ACTIONS = [
      { name: "link", linksOther: true },
      { name: "unlink", linksOther: false },
    ] as const;

    const outcomeOf = (action: "link" | "unlink") =>
      a.sync[action]().then(
        () => null,
        (error: unknown) => error,
      );
    const inDatabase = (statement: string) =>
      withConnection(pathOf(a.files, "database"), async (connection) => {
        await connection.execute(statement);
      });
    /**
     * A real failure of SQLite: the runtime reads its lists again after every
     * change, and this time their table has another name. It has its own again when
     * the client calls anything after that, or with the answer of this function.
     */
    const failRereading = () => {
      const repair = async () => {
        a.onPoint = undefined;
        await inDatabase("ALTER TABLE elsewhere RENAME TO collections");
      };
      a.files.onStep = async (step) => {
        if (step !== "after-commit") return;
        a.files.onStep = undefined;
        await inDatabase("ALTER TABLE collections RENAME TO elsewhere");
        a.onPoint = repair;
      };
      return async () => {
        if (a.onPoint) await repair();
      };
    };

    for (const { name, linksOther } of ACTIONS)
      it(`takes effect when only the reading after the commit fails: ${name}`, async function () {
        a.user = other;
        failRereading();
        assert.isNull(await outcomeOf(name), "it resolves");
        assert.isUndefined(a.files.onStep, "the failure was there");
        assert.deepEqual(
          await a.store.account(),
          linksOther ? other.linked : null,
        );
        assert.deepInclude(a.sync.status, {
          linked: linksOther,
          problem: null,
          pending: false,
          running: false,
        });
        if (linksOther)
          await assertSynced(
            other,
            [a],
            "the cycle ran",
            everything([a], [foreign(66)]),
          );
      });

    it("may be asked again when joining the linked account again fails", async function () {
      const repair = failRereading();
      assert.instanceOf(await outcomeOf("link"), Error);
      assert.deepInclude(a.sync.status, { linked: true, problem: "store" });
      assert.deepEqual(await a.store.account(), account.linked);
      await repair();
      await a.link();
      await assertSynced(account, [a], "asked again", everything([a]));
    });

    for (const { name } of ACTIONS)
      it(`leaves the earlier link when SQLite refuses the change before its log entry: ${name}`, async function () {
        await a.mark(PAPER_A, "W2");
        const held = async () => ({
          account: await a.store.account(),
          waiting: await a.waiting(),
          cursor: await a.store.cursor(),
        });
        const before = await held();
        a.user = other;
        await inDatabase(
          `CREATE TRIGGER refused BEFORE DELETE ON outbox
           BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`,
        );
        assert.instanceOf(await outcomeOf(name), Error);
        assert.deepInclude(a.sync.status, { linked: true, problem: "store" });
        assert.deepEqual(await held(), before);
        await a.end();
        await inDatabase("DROP TRIGGER refused");
        await a.start();
        assert.deepEqual(await held(), before, "after opening again");
        a.user = account;
        await a.cycle();
        await assertSynced(account, [a], "goes on", everything([a]));
      });

    for (const { name, linksOther } of ACTIONS)
      it(`says that nobody can say when the store fails between log and commit: ${name}`, async function () {
        a.user = other;
        // Made up: no commit can be made to fail here at will.
        a.files.onStep = async (step) => {
          if (step === "before-commit") throw new Error("The disk is full.");
        };
        assert.instanceOf(await outcomeOf(name), Error);
        assert.equal(a.sync.status.problem, "store");
        a.files.onStep = undefined;
        await a.restart();
        assert.deepEqual(
          await a.store.account(),
          linksOther ? other.linked : null,
          "the log has the new link",
        );
        await a.cycle();
        if (linksOther)
          await assertSynced(
            other,
            [a],
            "after opening again",
            everything([a], [foreign(66)]),
          );
      });
  });

  it("brings the whole state to the account the user links on purpose, and leaves the old one as it is", async function () {
    await a.mark(PAPER_A, "W2");
    const digest = await account.digest();
    a.user = other;
    await a.link();
    assert.deepEqual(await a.store.account(), other.linked);
    assert.isFalse(a.sync.status.pending);
    await assertSynced(
      other,
      [a],
      "in the new account",
      everything([a], [foreign(66)]),
    );
    assert.deepEqual(await account.digest(), digest, "the old account");

    // And back: the first account gets what was found meanwhile.
    a.user = account;
    await a.link();
    await assertSynced(
      account,
      [a],
      "back again",
      everything([a], [foreign(66)]),
    );
  });

  it("keeps the link and all changes while nobody is signed in", async function () {
    a.user = null;
    await a.mark(PAPER_A, "W2");
    const waiting = await a.waiting();
    assert.deepEqual(await a.requestsOf(() => a.sync.syncNow()), []);
    assert.deepInclude(a.sync.status, {
      linked: true,
      problem: "signed-out",
      pending: true,
    });
    assert.deepEqual(await a.waiting(), waiting);
    a.user = account;
    await a.cycle();
    await assertSynced(account, [a], "signed in again", everything([a]));
  });

  it("sends nothing any more after unlinking, and everything after linking again", async function () {
    await a.sync.unlink();
    assert.deepInclude(a.sync.status, {
      linked: false,
      problem: null,
      pending: false,
    });
    assert.isNull(await a.store.account());
    const digest = await account.digest();
    await a.monitor(COLLECTION_B);
    await a.mark(PAPER_A, "W2");
    assert.deepEqual(await a.requestsOf(() => a.sync.syncNow()), []);
    assert.deepEqual(await account.digest(), digest);
    await a.link();
    await assertSynced(account, [a], "linked again", everything([a]));
  });
});
