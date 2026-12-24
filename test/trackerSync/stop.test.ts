/** C10: Zotero closes at any moment of the synchronization. */
import { assert } from "chai";
import { PAPER_A } from "../trackerStoreFixtures";
import {
  Account,
  assertSynced,
  atPoint,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  hold,
  pointsOf,
} from "./fixtures";

const WEEK = 7 * 24 * 60 * 60_000;

/** `promise`, which has to settle although a request or a call is held. */
async function settled(
  promise: Promise<unknown>,
  what: string,
): Promise<"resolved" | "rejected"> {
  const outcome = await Promise.race([
    promise.then(
      () => "resolved" as const,
      () => "rejected" as const,
    ),
    Zotero.Promise.delay(5000).then(() => null),
  ]);
  if (!outcome) assert.fail(`${what} still waits`);
  return outcome;
}

describe("C10 stop", function () {
  this.timeout(180_000);

  let account: Account;

  beforeEach(async function () {
    account = await Account.create();
  });

  afterEach(cleanUpSync);

  /**
   * Stops the client at every point of `begin`, closes the runtime, and lets the
   * point go on only then. The next start has to bring everything over.
   */
  const stopEverywhere = async (
    prepare: () => Promise<Computer>,
    begin: (computer: Computer) => Promise<void>,
    ends: "resolved" | "rejected",
    finish: (computer: Computer) => Promise<void>,
  ) => {
    const first = await prepare();
    const points = await pointsOf(first, () => begin(first));
    first.assertWell("the whole way");
    for (const [index, { name, when }] of points.entries()) {
      const what = `stopped ${when} ${name} (${index})`;
      const computer = await prepare();
      let reach!: () => void;
      const reached = new Promise<void>((resolve) => (reach = resolve));
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      atPoint(computer, index, () => {
        reach();
        return released;
      });
      const running = begin(computer);
      running.catch(() => {});
      const waiting = computer.sync.syncNow();
      await reached;
      computer.sync.stop();
      computer.events = [];
      assert.equal(await settled(running, what), ends, what);
      assert.equal(await settled(waiting, `${what}, syncNow`), "resolved");
      // As the plugin's shutdown does; no request is waited for.
      assert.equal(
        await settled(computer.end(), `${what}, closing`),
        "resolved",
      );
      release();
      await Zotero.Promise.delay(50);
      assert.deepEqual(
        computer.events.filter((event) => event !== "connection"),
        [],
        `${what}: nothing is called afterwards`,
      );
      computer.onPoint = undefined;
      await computer.start();
      await finish(computer);
      await assertSynced(
        account,
        [computer],
        what,
        everything([computer], others),
      );
    }
  };
  const others: ReturnType<typeof foreign>[] = [];

  it("loses nothing and writes nothing afterwards when Zotero closes at any moment of a cycle", async function () {
    others.length = 0;
    const a = await Computer.linked("A", account);
    let n = 0;
    await stopEverywhere(
      async () => {
        n++;
        // A push, a page and the weekly comparison.
        await a.check(
          PAPER_A,
          Array.from({ length: n }, (_, i) => `W${i + 1}`),
        );
        others.push(foreign(n));
        await account.push(others.at(-1)!);
        a.files.time += 2 * WEEK;
        return a;
      },
      (computer) => computer.sync.syncNow(),
      "resolved",
      async (computer) => void (await computer.cycle()),
    );
  });

  it("loses nothing when Zotero closes at any moment of linking", async function () {
    others.length = 0;
    others.push(foreign(1));
    await account.push(others[0]);
    const a = await Computer.create("A", account);
    await a.check(PAPER_A, ["W1"]);
    await stopEverywhere(
      async () => {
        await a.sync.unlink();
        a.memory = null;
        return a;
      },
      (computer) => computer.sync.link(),
      "rejected",
      async (computer) => {
        if (await computer.store.account()) await computer.cycle();
        else await computer.link();
      },
    );
  });

  it("leaves the store linked or not, and nothing between, when Zotero closes while the user unlinks", async function () {
    others.length = 0;
    const a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await stopEverywhere(
      async () => {
        if (!(await a.store.account())) await a.link();
        return a;
      },
      (computer) => computer.sync.unlink(),
      "rejected",
      async (computer) => {
        const waiting = await computer.waiting();
        if (await computer.store.account()) await computer.cycle();
        else {
          assert.deepEqual(waiting, []);
          await computer.link();
        }
      },
    );
  });

  it("ends what waits behind a request that never answers", async function () {
    const a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    const held = hold(a, "request.push", "before");
    const running = a.sync.syncNow();
    await held.reached;
    const [link, unlink] = [a.sync.link(), a.sync.unlink()];
    link.catch(() => {});
    unlink.catch(() => {});
    const later = [a.sync.syncNow(), a.sync.syncNow(5)];
    a.sync.stop();
    a.events = [];
    assert.equal(await settled(running, "the cycle"), "resolved");
    assert.equal(await settled(link, "link"), "rejected");
    assert.equal(await settled(unlink, "unlink"), "rejected");
    for (const call of later)
      assert.equal(await settled(call, "syncNow"), "resolved");
    // Every later call does the same.
    assert.equal(await settled(a.sync.syncNow(), "syncNow"), "resolved");
    assert.equal(await settled(a.sync.link(), "link"), "rejected");
    assert.equal(await settled(a.sync.unlink(), "unlink"), "rejected");
    a.sync.stop();
    held.release();
    await Zotero.Promise.delay(300);
    assert.deepEqual(a.events, []);
    a.newClient();
    await a.cycle();
    await assertSynced(account, [a], "the next client", everything([a]));
  });
});
