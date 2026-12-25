/** C7: what a failure leaves behind, what the status says, and the next attempt. */
import { assert } from "chai";
import type {
  SyncProblem,
  SyncStatus,
} from "../../src/modules/trackerStore/syncContract";
import { PAPER_A } from "../trackerStoreFixtures";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  cancelled,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  foreignWork,
  sql,
  whileLocked,
  type Host,
} from "./fixtures";

const past = Math.floor(Date.now() / 1000) - 3600;

interface Failure {
  problem: SyncProblem;
  /** Makes the server or the way there fail as long as `use` runs. */
  during(
    computer: Computer,
    account: Account,
    use: () => Promise<void>,
  ): Promise<void>;
  /** The error that PostgREST names, where it names one. */
  code?: string;
  /** The account is not concerned, so linking works. */
  onlyPush?: boolean;
}

const at = (host: Host, problem: SyncProblem, code?: string): Failure => ({
  problem,
  code,
  during: async (computer, _account, use) => {
    computer.host = host;
    await use();
    computer.host = "sync";
  },
});
const withToken = (claims: object, code: string): Failure => ({
  problem: "signed-out",
  code,
  during: async (computer, account, use) => {
    computer.token = () => account.token(claims);
    await use();
    computer.token = undefined;
  },
});
/**
 * Made up: the text of the request is changed on its way, because the store lets
 * nothing of this kind in. The refusal is the server's own.
 */
const withBody = (change: (text: string) => string, code: string): Failure => ({
  problem: "refused-input",
  code,
  onlyPush: true,
  during: async (computer, _account, use) => {
    computer.onBody = ({ name }, text) =>
      name === "push" ? change(text) : text;
    await use();
    computer.onBody = undefined;
  },
});
const inTitle = (characters: string) => (text: string) =>
  text.replace("A title", `A title${characters}`);

const FAILURES = Object.entries<Failure>({
  "nobody listens at the address": at("closed", "offline"),
  "the server does not answer in time": {
    problem: "offline",
    onlyPush: true,
    during: async (computer, account, use) => {
      computer.limit = 1500;
      await whileLocked(
        `update public.citation_tracker_sync_accounts set revision = revision where user_id = '${account.id}'`,
        use,
      );
      computer.limit = undefined;
    },
  },
  // PostgREST without its database. What the hosted service answers for a paused
  // project is not known here.
  "the database behind the address is away": at("down", "server", "PGRST002"),
  "the server gives up a transaction": {
    ...at("isolated", "server", "40001"),
    onlyPush: true,
  },
  "the server does not have the functions": at(
    "bare",
    "no-functions",
    "PGRST202",
  ),
  "a sign-in that has expired for good": withToken({ exp: past }, "PGRST303"),
  "a token without a user": withToken({ sub: undefined }, "28000"),
  "a field the server does not know": withBody(
    (text) => text.replace('"facts":', '"fact":'),
    "22023",
  ),
  "the character U+0000": withBody(inTitle("\\u0000"), "22P05"),
  "half a pair of surrogates": withBody(inTitle("\\ud800"), "PGRST102"),
});
/** Those that linking meets as well. */
const AT_JOINING = FAILURES.filter(([, failure]) => !failure.onlyPush);

describe("C7 refusals", function () {
  // Zotero.HTTP repeats a 503 that names a waiting time for ever by itself.
  this.timeout(30_000);

  let account: Account;

  beforeEach(async function () {
    account = await Account.create();
  });

  afterEach(cleanUpSync);

  const found = [
    {
      id: "W2",
      facts: {
        title: "A title",
        firstAuthor: null,
        publicationDate: null,
        sourceId: null,
        sourceName: null,
        doi: null,
      },
    },
  ];

  for (const [what, failure] of FAILURES)
    it(`keeps every change and the link through this and goes on afterwards: ${what}`, async function () {
      const a = await Computer.linked("A", account);
      await a.check(PAPER_A, []);
      await a.cycle();
      const success = a.sync.status.lastSuccess;
      await a.check(PAPER_A, found);
      await a.mark(PAPER_A, "W2");
      await account.push(foreign(1));
      const [waiting, cursor] = [await a.waiting(), await a.store.cursor()];
      const digest = await account.digest();
      await failure.during(a, account, async () => {
        for (const attempt of ["first", "second"]) {
          const from = a.calls.length;
          await a.sync.syncNow();
          assert.deepInclude(
            a.sync.status,
            {
              linked: true,
              running: false,
              problem: failure.problem,
              pending: true,
              lastSuccess: success,
            },
            attempt,
          );
          const { answer } = a.calls[from];
          if (failure.code)
            assert.equal((answer as { code?: string })?.code, failure.code);
          assert.deepEqual(await a.waiting(), waiting, attempt);
          assert.equal(await a.store.cursor(), cursor, attempt);
        }
        // A request without an answer in time may still do its work later.
        assert.deepEqual(await account.digest(), digest, "nothing arrived");
      });
      a.files.time += 5000;
      await a.cycle();
      assert.equal(a.sync.status.lastSuccess, a.files.time);
      await assertSynced(
        account,
        [a],
        "afterwards",
        everything([a], [foreign(1)]),
      );
    });

  for (const [what, failure] of AT_JOINING)
    it(`says that linking did not work, keeps everything here and links later: ${what}`, async function () {
      const a = await Computer.create("A", account);
      await a.check(PAPER_A, ["W1"]);
      await failure.during(a, account, async () => {
        const error = await a.sync.link().then(
          () => null,
          (reason: unknown) => reason,
        );
        assert.isNotNull(error, "linking rejects");
        assert.equal(a.sync.status.problem, failure.problem);
        assert.isNull(await a.store.account());
      });
      await a.link();
      await assertSynced(account, [a], "linked later", everything([a]));
    });

  it("renews an expired sign-in by itself, once in a cycle", async function () {
    const a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await account.push(foreign(1));
    const renewed: boolean[] = [];
    let valid = false;
    a.token = (renew) => {
      if (renew) {
        renewed.push(renew);
        valid = true;
      }
      return account.token(valid ? {} : { exp: past });
    };
    await a.cycle();
    assert.lengthOf(renewed, 1);
    await assertSynced(account, [a], "renewed", everything([a], [foreign(1)]));

    // A new one that is refused as well is not renewed again and again.
    a.token = (renew) => {
      if (renew) renewed.push(renew);
      return account.token({ exp: past });
    };
    await a.monitor(PAPER_A);
    await a.sync.syncNow();
    assert.equal(a.sync.status.problem, "signed-out");
    assert.lengthOf(renewed, 2);
  });

  // Fault: a cancelled push or page that is passed over, so that nobody is told and
  // nothing asks again.
  for (const name of ["push", "pull"])
    it(`tells of a ${name} that the server has cancelled, and keeps what waits and the cursor`, async function () {
      const a = await Computer.linked("A", account);
      await account.push(foreign(1));
      await a.cycle();
      await account.push(foreign(2));
      if (name === "push") await a.monitor(PAPER_A);
      const { lastSuccess } = a.sync.status;
      const [waiting, cursor] = [await a.waiting(), await a.store.cursor()];
      a.files.time += 60_000;
      a.onPoint = async (point) => {
        if (point.name === `request.${name}` && point.when === "before")
          await cancelled();
      };
      for (const attempt of ["first", "second"]) {
        const names = await a.requestsOf(() => a.sync.syncNow());
        assert.deepEqual(names, [name], attempt);
        assert.deepInclude(
          a.sync.status,
          { problem: "server", pending: name === "push", lastSuccess },
          attempt,
        );
        assert.deepEqual(await a.waiting(), waiting, attempt);
        assert.equal(await a.store.cursor(), cursor, attempt);
      }
      a.onPoint = undefined;
      await a.cycle();
      await assertSynced(
        account,
        [a],
        "afterwards",
        everything([a], [foreign(1), foreign(2)]),
      );
    });

  it("loses no click behind a page that the store refuses", async function () {
    const a = await Computer.linked("A", account);
    await account.push(foreign(1));
    await a.cycle();
    const cursor = await a.store.cursor();
    await account.push(foreign(2));
    // Made by hand: a time that the store takes from nobody, and neither does the
    // server's push.
    const date = (time: string) =>
      sql(
        `update public.citation_tracker_sync_relationships set first_seen = '${time}' where account = ${account.row} and work = 700002`,
      );
    await date("12026-12-20T12:00:00Z");
    for (let n = 0; n < 2; n++) {
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "refused-page");
      assert.equal(await a.store.cursor(), cursor);
      await assertNothingSkipped(account, a, "refused");
    }
    // What is changed here still goes out.
    await a.monitor(PAPER_A);
    await a.sync.syncNow();
    assert.deepEqual(await a.waiting(), []);
    await date("2026-12-20T12:00:00Z");
    await a.cycle();
    assert.include(await a.list("users/7/items/BBBB2222"), foreignWork(2));
    await assertSynced(account, [a], "with a page that it takes");
  });

  it("lets a notice of what it has already hide no failure and count as no success", async function () {
    const a = await Computer.linked("A", account);
    await account.push(foreign(1));
    await a.cycle();
    const cursor = Number(await a.store.cursor());
    const told = () => {
      const { problem, lastSuccess } = a.sync.status;
      return { problem, lastSuccess };
    };
    const notice = async (what: string) => {
      a.files.time += 60_000;
      const before = told();
      const names = await a.requestsOf(() => a.sync.syncNow(cursor));
      assert.deepEqual(names, [], what);
      assert.deepEqual(told(), before, what);
      assert.isFalse(a.sync.status.running, what);
    };
    const { lastSuccess } = a.sync.status;
    assert.isNotNull(lastSuccess);
    a.host = "closed";
    await a.sync.syncNow();
    assert.deepEqual(told(), { problem: "offline", lastSuccess });
    a.host = "sync";
    await notice("after a failure");

    // A cycle that fails before its first request tells of it.
    a.user = null;
    assert.deepEqual(await a.requestsOf(() => a.sync.syncNow()), []);
    assert.deepEqual(told(), { problem: "signed-out", lastSuccess });
    a.user = account;
    await a.cycle();
    assert.equal(a.sync.status.lastSuccess, a.files.time);
    await notice("after a success");
  });

  it("asks no second time for a page that neither ends nor goes on", async function () {
    const a = await Computer.linked("A", account);
    await account.push(foreign(1));
    await a.cycle();
    const cursor = Number(await a.store.cursor());
    await account.push(foreign(2));
    for (const next of [cursor, cursor - 1]) {
      let pulls = 0;
      // Made up: the server's own `next` is always above the cursor or the
      // revision. Only the first page is changed, so that a client that asks
      // again comes to an end.
      a.onPoint = ({ name, when: moment, call }) => {
        if (name !== "request.pull" || moment !== "after" || pulls++) return;
        const answer = call!.answer as { next: number; batch: object };
        answer.next = next;
        answer.batch = {};
      };
      const names = await a.requestsOf(() => a.sync.syncNow());
      assert.deepEqual(names, ["pull"], `next ${next}`);
      assert.equal(a.sync.status.problem, "server", `next ${next}`);
      assert.equal(await a.store.cursor(), String(cursor), `next ${next}`);
    }
    a.onPoint = undefined;
    await a.cycle();
    await assertSynced(account, [a], "with the server's own pages");
  });

  it("tells whoever listens of every change of the status, so that no failure stays unseen", async function () {
    const a = await Computer.create("A", account);
    assert.isNull(a.sync.status.linked, "before the first look");
    const seen: SyncStatus[] = [];
    const end = a.sync.subscribe((status) => {
      assert.strictEqual(status, a.sync.status);
      seen.push(status);
    });
    await a.sync.syncNow();
    assert.isFalse(a.sync.status.linked);
    await a.link();
    a.host = "closed";
    await a.sync.syncNow();
    a.host = "sync";
    await a.cycle();
    assert.includeMembers(
      seen.map(({ running, problem }) => `${running} ${problem}`),
      ["true null", "false null", "false offline"],
    );
    assert.equal(new Set(seen).size, seen.length, "a new value each time");
    end();
    const { length } = seen;
    await a.cycle();
    assert.lengthOf(seen, length);
  });

  it("tells of a store that takes no writes any more, and the next start brings everything", async function () {
    const a = await Computer.linked("A", account);
    await account.push(foreign(1));
    a.files.onStep = async (step) => {
      if (step === "before-commit") throw new Error("The disk is full.");
    };
    await a.sync.syncNow();
    assert.equal(a.sync.status.problem, "store");
    a.files.onStep = undefined;
    await a.restart();
    await a.cycle();
    await assertSynced(account, [a], "after the next start", foreign(1));
  });
});
