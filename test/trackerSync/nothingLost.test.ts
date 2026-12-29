/** C2: a local change waits until the server has it, whatever breaks on the way. */
import { assert } from "chai";
import type {
  RecordBatch,
  StoreStep,
} from "../../src/modules/trackerStore/contract";
import {
  installation,
  killedNow,
  writeReceipt,
} from "../trackerStore/installation";
import { published } from "../trackerStore/publishedStore";
import {
  assertSame,
  closeIntoOneFile,
  COLLECTION_A,
  contentOf,
  damagePages,
  filesOf,
  mergedBatches,
  normalized,
  PAPER_A,
  PAPER_B,
  pathOf,
  pushable,
  putDatabaseBack,
  readLog,
  writeFiles,
} from "../trackerStoreFixtures";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  atPoint,
  cleanUpSync,
  Computer,
  everything,
  foreign,
  hold,
  lostConnection,
  pointsOf,
  when,
} from "./fixtures";

const WEEK = 7 * 24 * 60 * 60_000;

/** Zotero ends, the database becomes unreadable, and Zotero starts again. */
async function damaged(computer: Computer): Promise<void> {
  await computer.end();
  await closeIntoOneFile(computer.files, computer.store);
  await damagePages(pathOf(computer.files, "database"));
  computer.notices = [];
  await computer.start();
  assert.deepEqual(computer.notices, [{ kind: "recovered" }]);
}

/** One cycle sends exactly these changes, no row of them twice, and the one after the next
 * start sends nothing. */
async function assertSentOnce(
  account: Account,
  computer: Computer,
  changes: RecordBatch[],
): Promise<void> {
  const from = computer.calls.length;
  await computer.cycle();
  const batches = computer.calls
    .slice(from)
    .flatMap(({ body }) => (body.p_batch ? [body.p_batch] : []));
  const sent = pushable(mergedBatches(changes));
  assertSame(mergedBatches(batches), sent, "what was sent");
  const size = (batch: RecordBatch) =>
    Object.values(normalized(batch)).flat().length;
  assert.equal(
    batches.reduce((sum, batch) => sum + size(batch), 0),
    size(sent),
    "each row was sent once",
  );
  const digest = await account.digest();
  await computer.restart();
  assert.notInclude(await computer.cycle(), "push", "nothing is sent again");
  assert.deepEqual(await account.digest(), digest);
}

/** Every way in which a cycle can break off at one of its points. */
const BREAKS: [string, (computer: Computer) => Promise<void>][] = [
  ["Zotero is killed", (computer) => computer.kill()],
  ["Zotero closes", (computer) => computer.restart()],
];

describe("C2 nothing lost", function () {
  this.timeout(180_000);

  let account: Account;

  beforeEach(async function () {
    account = await Account.create();
  });

  afterEach(cleanUpSync);

  it("sends every change again under its old number after the database was damaged, and fetches all rows again", async function () {
    const a = await Computer.linked("A", account);
    await a.restart();
    const copied = Number((await a.store.cursor()) ?? 0);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();
    await account.push(foreign(1));
    await a.cycle();
    const sent = [...a.made.keys()];
    await a.mark(PAPER_A, "W2");
    const all = [...a.made.keys()];
    assert.isAbove(all.length, sent.length);

    await damaged(a);
    assert.deepEqual(await a.waiting(), all, "the same numbers in their order");
    assert.isAtMost(Number((await a.store.cursor()) ?? 0), copied);
    await assertNothingSkipped(account, a, "rebuilt");
    await a.cycle();
    await assertSynced(account, [a], "rebuilt", everything([a], [foreign(1)]));
  });

  it("sends the changes that stand only in the log, each once and under its own number", async function () {
    const a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", "W2"]);
    await a.cycle();

    // The database of the moment in which the log is new, and then the changes. Zotero is
    // killed when the log has them and the database does not.
    await a.restart();
    const earlier = await filesOf(a.files.directory);
    await a.mark(PAPER_A, "W2");
    await a.monitor(COLLECTION_A);
    await a.check(PAPER_A, ["W1", "W2", "W3"]);
    const records = await a.records();
    const left = await killedNow(a.files);
    await a.end();
    a.files = left;
    await putDatabaseBack(left, earlier);
    const { entries } = await readLog(left);
    assert.lengthOf(entries, 3);
    const { outbox } = await contentOf(await filesOf(left.directory));
    assert.deepEqual(outbox, [], "the database knows of nothing that waits");

    await a.start();
    assert.deepEqual(a.notices, [], "nothing to tell the user");
    assertSame(await a.records(), records, "all is there again");
    assert.deepEqual(
      await a.waiting(),
      entries.map(({ operationId }) => operationId),
    );
    await assertSentOnce(
      account,
      a,
      entries.map(({ batch }) => batch!),
    );
    await assertSynced(account, [a], "from the log", everything([a]));
  });

  for (const [what, recovered] of [
    ["sends what the published 0.26.0 left waiting", false],
    ["sends what stands only in the copy and the log of 0.26.0", true],
  ] as const)
    it(`${what}, each change once, and nothing that it had sent`, async function () {
      const { files, expected } = await published();
      const known = await Account.known(expected.account);
      for (const { batch } of expected.sent) await known.push(batch);
      assert.equal(await known.revision(), expected.revision);
      const left = await installation(new Map());
      await writeFiles(left.directory, files);
      await writeReceipt(left);
      left.time = expected.time;
      if (recovered) {
        await IOUtils.remove(pathOf(left, "database"));
        await IOUtils.remove(pathOf(left, "database") + "-wal");
        // The premise: the copy knows of the first change alone, and the lines that 0.26.0
        // wrote to its log are all that is left of the others.
        const copy = await IOUtils.read(pathOf(left, "copy"));
        const { outbox } = await contentOf(new Map([["state.sqlite", copy]]));
        assert.lengthOf(outbox, 1);
        assert.deepEqual(
          (await readLog(left)).entries.map(({ operationId }) => operationId),
          expected.waiting.slice(1).map(({ operationId }) => operationId),
        );
      }

      const a = await Computer.create("A", known, left);
      assert.deepEqual(a.notices, recovered ? [{ kind: "recovered" }] : []);
      assert.deepEqual(await a.store.account(), expected.account);
      const waiting = await a.store.outbox(1_000_000);
      assert.deepEqual(
        waiting.map(({ operationId }) => operationId),
        expected.waiting.map(({ operationId }) => operationId),
      );
      for (const [index, { batch }] of expected.waiting.entries())
        assertSame(waiting[index].batch, batch, `change ${index + 1}`);
      assertSame(await a.records(), normalized(expected.records), "every row");
      const changes = expected.waiting.map(({ batch }) => batch);
      await assertSentOnce(known, a, changes);
      assert.notInclude(
        a.calls.map(({ name }) => name),
        "join",
        "no new link",
      );
      const all = [...expected.sent.map(({ batch }) => batch), ...changes];
      await assertSynced(known, [a], "of 0.26.0", pushable(mergedBatches(all)));
    });

  it("counts a batch once that the server took and whose answer was lost", async function () {
    const a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1", "W2"]);
    when(a, "request.push", "after", lostConnection);
    await a.sync.syncNow();
    assert.equal(a.sync.status.problem, "offline");
    assert.isNotEmpty(await a.waiting(), "nobody knows of it here");
    assert.isAbove(await account.revision(), 0, "the server has it");
    const digest = await account.digest();
    await a.cycle();
    assert.deepEqual(await account.digest(), digest, "nothing written again");
    await assertSynced(account, [a], "sent again", everything([a]));
  });

  it("sends the whole state again after the database was damaged since linking", async function () {
    const a = await Computer.create("A", account);
    // Part of the state is only in the copy, and in no change of the log.
    await a.store.apply(foreign(2));
    await a.runtime.renewCopy();
    await a.check(PAPER_B, ["W1"]);
    await a.link();
    await account.push(foreign(1));
    await a.cycle();
    await a.monitor(COLLECTION_A);
    await damaged(a);
    const [first, ...others] = await a.store.outbox(100_000);
    assert.isTrue(first.whole, "the whole state is the oldest entry");
    assert.lengthOf(others, 1);
    await a.cycle();
    await assertSynced(
      account,
      [a],
      "rebuilt",
      everything([a], [foreign(1), foreign(2)]),
    );
  });

  for (const [what, breakOff] of BREAKS)
    it(`loses no change and no other computer's click when ${what} at any moment of a cycle`, async function () {
      const a = await Computer.linked("A", account);
      const others: ReturnType<typeof foreign>[] = [];
      const prepare = async () => {
        const n = others.length + 1;
        await a.check(
          PAPER_A,
          Array.from({ length: n }, (_, i) => `W${i + 1}`),
        );
        if (n > 1) await a.mark(PAPER_A, `W${n}`);
        others.push(foreign(n));
        await account.push(others.at(-1)!);
        // The weekly comparison as well.
        a.files.time += 2 * WEEK;
      };
      await prepare();
      await a.cycle();
      await prepare();
      const points = await pointsOf(a, () => a.cycle());
      assert.includeMembers(
        points.map(({ name }) => name),
        [
          "request.push",
          "store.acknowledge",
          "request.pull",
          "store.apply",
          "request.summary",
        ],
      );
      for (const [index, { name, when }] of points.entries()) {
        const at = `${when} ${name} (${index})`;
        await prepare();
        let broken: Promise<void> | undefined;
        atPoint(a, index, () => {
          a.onPoint = undefined;
          broken = breakOff(a);
          return broken;
        });
        await a.sync.syncNow();
        assert.isDefined(broken, `${at} is reached`);
        await broken;
        await assertNothingSkipped(account, a, at);
        await a.cycle();
        await assertSynced(account, [a], at, everything([a], others));
      }
    });

  it("keeps a change waiting that is made while an earlier one is on its way", async function () {
    const a = await Computer.linked("A", account);
    await a.monitor(COLLECTION_A);
    const earlier = await a.waiting();
    const first = hold(a, "request.push", "after");
    const second = hold(a, "request.push", "before", 2);
    const cycle = a.sync.syncNow();
    await first.reached;
    await a.check(PAPER_A, ["W1"]);
    const later = (await a.waiting()).filter((id) => !earlier.includes(id));
    assert.lengthOf(later, 1);
    first.release();
    // A cycle that sends nothing more ends without a second push.
    await Promise.race([second.reached, cycle]);
    assert.deepEqual(await a.waiting(), later, "only the sent one is gone");
    second.release();
    await cycle;
    await assertSynced(account, [a], "both are sent", everything([a]));
  });

  it("loses nothing when the store fails while it takes a page", async function () {
    const a = await Computer.linked("A", account);
    const others = [];
    for (const [n, failing] of (
      ["before-commit", "after-commit"] as StoreStep[]
    ).entries()) {
      others.push(foreign(n + 1));
      await account.push(others[n]);
      a.files.onStep = async (step) => {
        if (step === failing) throw new Error("The disk is full.");
      };
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "store", failing);
      a.files.onStep = undefined;
      await a.restart();
      await assertNothingSkipped(account, a, failing);
      await a.cycle();
      await assertSynced(account, [a], failing, everything([a], others));
    }
  });

  it("loses nothing when the connection breaks at any request, before and after the server did its work", async function () {
    const a = await Computer.linked("A", account);
    const others: ReturnType<typeof foreign>[] = [];
    const prepare = async () => {
      others.push(foreign(others.length + 1));
      await account.push(others.at(-1)!);
      await a.monitor(COLLECTION_A, others.length % 2 === 1);
      a.files.time += 2 * WEEK;
    };
    await prepare();
    await a.cycle();
    await prepare();
    const points = await pointsOf(a, () => a.cycle());
    for (const [index, { name, when }] of points.entries()) {
      if (!name.startsWith("request.")) continue;
      const at = `${when} ${name}`;
      await prepare();
      atPoint(a, index, lostConnection);
      await a.sync.syncNow();
      assert.equal(a.sync.status.problem, "offline", at);
      a.onPoint = undefined;
      await assertNothingSkipped(account, a, at);
      await a.cycle();
      await assertSynced(account, [a], at, everything([a], others));
    }
  });
});
