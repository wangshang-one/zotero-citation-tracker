/**
 * A paper with a list of this computer and one of the account, of different works, after a
 * sign-in to Zotero: what the synchronization makes of it, with the real server functions,
 * also after a recovery from a copy that is older than the pull of the account's list. The
 * move itself is in trackerStoreTwoLists.test.ts, the message in
 * trackerStore/runtimeTwoLists.test.ts.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import type {
  ObjectPath,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import { day, EMPTY, killedNow, oldState } from "../legacyImportFixtures";
import type { ImportTest } from "../legacyImportFixtures";
import { pluginInstance } from "../pluginInstance";
import { Prompts } from "../trackerStore/prompts";
import {
  assertCounts,
  assertSame,
  COLLECTION_A,
  editLog,
  HIGH_WRITER,
  iso,
  LOCAL_LIBRARY,
  normalized,
  PAPER_A,
  PAPER_B,
  pathOf,
  readLog,
  START,
  walOf,
} from "../trackerStoreFixtures";
import {
  Account,
  assertSynced,
  cleanUpSync,
  Computer,
  factsOf,
} from "./fixtures";

const MOVE = { from: LOCAL_LIBRARY, to: "users/7" };
const HERE: ObjectPath = PAPER_A.replace(MOVE.to, MOVE.from);
const LOCAL_WORK = "W5001";
const ACCOUNT_WORK = "W6001";
const TOLD = `${config.prefsPrefix}.trackerTwoListsTold`;

/** The list that the account has, from another computer. */
const theirs = (works: WorkId[]): RecordBatch => {
  const stamp = { sequence: START, writer: HIGH_WRITER };
  return {
    papers: [
      {
        path: PAPER_A,
        seed: ACCOUNT_WORK,
        startedAt: iso(START),
        lastCheck: {
          value: { at: iso(START), totalCount: works.length, missing: [] },
          stamp,
        },
      },
    ],
    relationships: works.map((work) => ({
      paper: PAPER_A,
      work,
      firstSeen: iso(START),
      alert: true,
    })),
    works: works.map((id) => ({
      id,
      facts: { value: factsOf(`Theirs ${id}`), stamp },
    })),
  };
};

const { getLocalUserKey } = Zotero.Users;
const { getLibraryPath } = Zotero.URI;

describe("two lists of one paper after a sign-in, synchronized", function () {
  this.timeout(180_000);
  let account: Account;
  let prompts: Prompts;
  /** Whether Zotero knows its user. The synchronization has an account of its own. */
  let signedIn: boolean;
  const globals = globalThis as unknown as Record<string, unknown>;
  let addonBefore: unknown;

  beforeEach(async function () {
    addonBefore = globals.addon;
    globals.addon = pluginInstance();
    prompts = new Prompts(() => assert.fail("Unexpected question"));
    Zotero.Prefs.clear(TOLD, true);
    signedIn = false;
    Zotero.Users.getLocalUserKey = (() =>
      MOVE.from.split("/")[2]) as typeof getLocalUserKey;
    Zotero.URI.getLibraryPath = ((libraryID: number) =>
      libraryID === Zotero.Libraries.userLibraryID
        ? signedIn
          ? MOVE.to
          : MOVE.from
        : getLibraryPath.call(Zotero.URI, libraryID)) as typeof getLibraryPath;
    account = await Account.create();
  });

  afterEach(async function () {
    prompts.end();
    try {
      await cleanUpSync();
    } finally {
      Zotero.Prefs.clear(TOLD, true);
      Object.assign(Zotero.Users, { getLocalUserKey });
      Object.assign(Zotero.URI, { getLibraryPath });
      globals.addon = addonBefore;
    }
  });

  const told = (): number => prompts.alerts.splice(0).length;

  /** No request had a row of the local path, and the account has none. */
  const assertNothingLocalSent = async (computer: Computer) => {
    for (const { name, body } of computer.calls)
      assert.notInclude(JSON.stringify(body), "users/local", name);
    assert.notInclude(JSON.stringify(await account.records()), "users/local");
  };

  /** The user's own list, a mark in it, and decisions about this paper and others. */
  const workHere = async (computer: Computer) => {
    const own = { seed: LOCAL_WORK };
    await computer.monitor(HERE);
    await computer.check(HERE, [], own);
    await computer.check(HERE, ["W1", "W2"], own);
    await computer.mark(HERE, "W1");
    await computer.monitor(COLLECTION_A.replace(MOVE.to, MOVE.from));
    await computer.check(PAPER_B.replace(MOVE.to, MOVE.from), ["W3"], {
      seed: "W9002",
    });
  };

  /** After the sign-in: the account's list on both sides, the local one here alone. */
  const assertOneList = async (computer: Computer, works: WorkId[]) => {
    assert.deepEqual([...computer.sync.status.conflicts], [], "no conflict");
    assert.deepEqual(await computer.list(PAPER_A), works);
    assert.deepEqual(await computer.list(HERE), ["W1", "W2"]);
    assert.equal((await computer.store.paper(PAPER_A))!.seed, ACCOUNT_WORK);
    assert.equal((await computer.store.paper(HERE))!.seed, LOCAL_WORK);
    await assertSynced(account, [computer], "the account");
    await assertNothingLocalSent(computer);
    await assertCounts(computer.store);
  };

  for (const [what, linkedBefore] of [
    ["a pull before the sign-in", true],
    ["the import, linked after the sign-in", false],
  ] as const)
    // Faults: the paper set apart although both sides have the same work; the local list,
    // or its work, sent as the account's; a decision made here that never arrives.
    it(`the account's list from ${what}: no conflict, and nothing local is sent`, async function () {
      await account.push(theirs(["W11", "W12"]));
      const { state: empty } = EMPTY;
      if (!linkedBefore)
        // The old synchronized document had it already.
        EMPTY.state = oldState({
          libraries: { "1": MOVE.from },
          canonical: {
            histories: {
              [PAPER_A]: {
                seed: ACCOUNT_WORK,
                start: day(1),
                check: day(2),
                count: 1,
                read: [],
                unread: ["W11"],
              },
            },
          },
        });
      let a: Computer;
      try {
        a = await Computer.create("A", account);
      } finally {
        EMPTY.state = empty;
      }
      await workHere(a);
      if (linkedBefore) {
        await a.link();
        await a.mark(PAPER_A, "W11");
      }
      assert.equal((await a.store.paper(PAPER_A))!.seed, ACCOUNT_WORK);
      assert.equal(told(), 0);

      signedIn = true;
      await a.restart();
      assert.equal(told(), 1, "one message");
      assert.isTrue((await a.store.paper(PAPER_A))!.monitored);
      if (linkedBefore) await a.cycle();
      else await a.link();
      await assertOneList(a, ["W11", "W12"]);
      const { papers, collections } = await account.records();
      assert.isTrue(
        papers!.find(({ path }) => path === PAPER_A)!.monitored?.value,
        "the decision that was made here",
      );
      assert.exists(papers!.find(({ path }) => path === PAPER_B)?.seed);
      assert.deepEqual(
        collections!.map(({ path }) => path),
        [COLLECTION_A],
      );

      // A later check goes to the account's list, and to the server.
      await a.check(PAPER_A, ["W11", "W12", "W13"], { seed: ACCOUNT_WORK });
      await a.restart();
      assert.equal(told(), 0, "told once");
      await a.cycle();
      await assertOneList(a, ["W11", "W12", "W13"]);
    });

  /**
   * The state of the recovery cases: the copy has the local list alone; a pull has brought
   * the account's; the move is committed, and Zotero stopped before the new copy. The move
   * is called in the running session, because a start makes a copy just before its own.
   */
  const stoppedBeforeCopy = async (): Promise<[Computer, ImportTest]> => {
    const a = await Computer.linked("A", account);
    await workHere(a);
    await a.cycle();
    await a.runtime.renewCopy();
    await account.push(theirs(["W11", "W12"]));
    await a.cycle();
    assert.deepEqual(await a.list(PAPER_A), ["W11", "W12"]);
    // Decisions after the copy.
    await a.mark(HERE, "W2");
    await a.monitor(PAPER_B.replace(MOVE.to, MOVE.from));
    signedIn = true;
    let left: ImportTest | undefined;
    a.files.onStep = async (step) => {
      if (step === "before-copy") left = await killedNow(a.files);
    };
    await a.runtime.moveLibrary(MOVE);
    a.files.onStep = undefined;
    assert.exists(left);
    return [a, left!];
  };

  /** Zotero ends, and starts on these files. */
  const startOn = async (computer: Computer, files: ImportTest) => {
    await computer.end();
    computer.notices = [];
    computer.files = files;
    await computer.start();
  };

  const withoutDatabase = async (files: ImportTest): Promise<ImportTest> => {
    await IOUtils.remove(pathOf(files, "database"));
    await IOUtils.remove(walOf(files), { ignoreAbsent: true });
    return files;
  };

  const marksOf = ({ works = [] }: RecordBatch) =>
    normalized({ works: works.map(({ id, mark }) => ({ id, mark })) }).works;

  // Faults: a replay that moves the local list, because the copy does not know the
  // account's, and then stops at the check of that one; a later decision that is lost; a
  // paper set apart although both sides have the same work.
  it("recovered from the older copy after a check of the account's list: the whole log, then a pull, and no conflict", async function () {
    const [a, left] = await stoppedBeforeCopy();
    const old = await killedNow(left);
    await startOn(a, left);
    assert.isEmpty(a.notices, "nothing was lost yet");
    assert.equal(told(), 1);
    await a.check(PAPER_A, ["W11", "W12", "W13"], { seed: ACCOUNT_WORK });
    await a.mark(PAPER_A, "W13");
    await a.monitor(PAPER_A, false);
    const last = await a.records();
    assert.lengthOf((await readLog(left)).entries, 3);
    const lines = (await IOUtils.readUTF8(pathOf(left, "log"))).split("\n");

    // Made up: each opening makes a new copy and a new log, so that no start leaves the
    // older copy together with these entries.
    const lost = await withoutDatabase(old);
    await editLog(lost, (first) => [...first, ...lines.slice(1, -1)]);
    lost.time = a.files.time;
    await startOn(a, lost);
    assert.deepEqual(a.notices, [{ kind: "recovered" }]);
    assert.equal(told(), 0, "told already, with the same works");
    assert.deepEqual(await a.list(HERE), ["W1", "W2"], "the local list");
    assertSame(marksOf(await a.records()), marksOf(last), "every mark");
    await a.cycle();
    await assertOneList(a, ["W11", "W12", "W13"]);
    assertSame(await a.records(), last, "as without the loss");
  });

  // Faults: as before; a mark or a decision that is lost with the account's list. That the
  // paper shows the local list then is a known limit of the design.
  it("recovered from the older copy without such a check: the start moves the local list, and the pull sets the paper apart", async function () {
    const [a, left] = await stoppedBeforeCopy();
    const before = await a.records();
    await startOn(a, await withoutDatabase(left));
    assert.deepEqual(a.notices, [{ kind: "recovered" }]);
    assert.equal(told(), 0, "one list");
    assert.deepEqual(await a.list(PAPER_A), ["W1", "W2"]);
    assert.deepEqual(await a.list(HERE), []);
    await a.cycle();

    assert.deepEqual([...a.sync.status.conflicts], [PAPER_A], "it is named");
    assert.deepEqual(await a.list(PAPER_A), ["W1", "W2"], "the local list");
    const server = await account.records();
    const listThere = server
      .relationships!.filter(({ paper }) => paper === PAPER_A)
      .map(({ work }) => work);
    assert.sameMembers(listThere, ["W11", "W12"], "the account's list");
    for (const [side, records] of [
      ["here", await a.records()],
      ["on the server", server],
    ] as const) {
      assertSame(marksOf(records), marksOf(before), `every mark ${side}`);
      for (const path of [PAPER_A, PAPER_B]) {
        const decision = (batch: RecordBatch) =>
          batch.papers!.find((row) => row.path === path)?.monitored;
        assert.isTrue(decision(records)?.value, `${path} ${side}`);
        assertSame(decision(records), decision(before), `${path} ${side}`);
      }
      assertSame(records.collections, before.collections, side);
    }
    assert.isEmpty(await a.waiting());
    await assertNothingLocalSent(a);
    await assertCounts(a.store);
  });
});
