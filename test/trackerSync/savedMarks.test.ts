/**
 * The mark that the program sets for a work in the library travels like any other, and
 * loses against every mark of the user, whichever comes first. Two computers and the
 * real server.
 */
import { assert } from "chai";
import type {
  CitationView,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import {
  assertCounts,
  AUTOMATIC,
  JOURNAL,
  PAPER_A,
  PREPRINT,
  SAVED,
} from "../trackerStoreFixtures";
import { Account, assertSynced, cleanUpSync, Computer } from "./fixtures";

const FOUND = [
  { id: "W4", facts: { ...PREPRINT, doi: "10.1000/preprint" } },
  { id: "W5", facts: JOURNAL },
];
const [preprint, journal] = FOUND.map(({ id, facts }) => ({
  work: id,
  doi: facts.doi!,
}));
type Mark = NonNullable<RecordBatch["works"]>[number]["mark"];
type Shown = [unread: boolean, setAside: CitationView["setAside"]];

describe("the automatic mark and the user's", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Computer;
  let b: Computer;

  /** Both computers hold a baseline and the two versions of a work found after it. */
  beforeEach(async function () {
    account = await Account.create();
    a = await Computer.linked("A", account);
    await a.check(PAPER_A, ["W1"]);
    await a.check(PAPER_A, ["W1", ...FOUND]);
    await a.cycle();
    b = await Computer.linked("B", account);
    await assertShown([a, b], [true, null], "found");
  });

  afterEach(cleanUpSync);

  /** Everybody holds the account's rows and shows both versions like this. */
  async function assertShown(
    computers: Computer[],
    shown: Shown,
    what: string,
  ): Promise<void> {
    await assertSynced(account, computers, what);
    for (const { name, store } of computers) {
      const cards = await store.citations(PAPER_A);
      for (const { work } of [preprint, journal]) {
        const card = cards.find((each) => each.work === work)!;
        assert.deepEqual(
          [card.unread, card.setAside],
          shown,
          `${what}: ${work} on ${name}`,
        );
      }
      await assertCounts(store);
    }
  }

  const markIn = async (
    place: Pick<Computer, "records">,
    work: WorkId,
  ): Promise<Mark> =>
    (await place.records()).works?.find(({ id }) => id === work)?.mark;

  /** The server and both computers hold this mark, value and stamp. */
  async function assertMark(
    work: WorkId,
    mark: Mark,
    what: string,
  ): Promise<void> {
    for (const [name, place] of [
      ["the server", account],
      ["A", a],
      ["B", b],
    ] as const)
      assert.deepEqual(
        await markIn(place, work),
        mark,
        `${what}: ${work} on ${name}`,
      );
  }

  /** In this order, and then once more, until nothing is on its way. */
  async function cycles(...computers: Computer[]): Promise<void> {
    for (const computer of [...computers, ...computers]) await computer.cycle();
  }

  for (const [value, shown] of [
    ["Unread", [true, null]],
    ["Read", [false, null]],
  ] as [string, Shown][])
    for (const automaticFirst of [true, false])
      it(`leaves the user's ${value} of another computer, ${automaticFirst ? "which comes after it" : "which came before it"}`, async function () {
        await a.runtime.markSaved([journal]);
        await b.mark(PAPER_A, journal.work);
        if (value === "Unread") await b.mark(PAPER_A, journal.work, false);
        // As the click left it, before anything is synchronized.
        const mark = await markIn(b, journal.work);
        assert.equal(mark?.value, value === "Read");
        assert.notDeepEqual(mark?.stamp, AUTOMATIC);
        await cycles(...(automaticFirst ? [a, b] : [b, a]));
        await assertMark(journal.work, mark, value);
        await assertShown([a, b], shown, value);
        // A match on either computer changes nothing any more.
        for (const { runtime } of [a, b]) await runtime.markSaved([journal]);
        await cycles(a, b);
        await assertMark(journal.work, mark, `${value}, matched again`);
        await assertShown([a, b], shown, `${value}, matched again`);
      });

  it("reaches the other computer, is the same from both, and lets the user take it back", async function () {
    for (const { runtime } of [a, b]) await runtime.markSaved([preprint]);
    await cycles(a, b);
    await assertMark(preprint.work, SAVED, "saved");
    // The journal edition by the rule for versions.
    await assertShown([a, b], [false, "saved"], "saved");
    await b.mark(PAPER_A, journal.work, false);
    const mark = await markIn(b, journal.work);
    await cycles(b, a);
    await assertMark(journal.work, mark, "the user's Unread");
    await assertMark(preprint.work, SAVED, "the user's Unread");
    await assertShown([a, b], [true, null], "the user's Unread");
  });

  for (const automaticFirst of [true, false])
    it(`gives way to Unread under the same lowest stamp on another version, which comes ${automaticFirst ? "after" : "before"} it, also on a computer that begins anew`, async function () {
      const unread = { value: false, stamp: AUTOMATIC };
      const save = () => a.runtime.markSaved([preprint]);
      if (automaticFirst) await save();
      await account.push({ works: [{ id: journal.work, mark: unread }] });
      await cycles(a, b);
      if (!automaticFirst) await save();
      await cycles(a, b);
      const assertBoth = async (what: string) => {
        await assertMark(preprint.work, SAVED, what);
        await assertMark(journal.work, unread, what);
      };
      await assertBoth("both under one stamp");
      await assertShown([a, b], [true, null], "both under one stamp");
      await b.restart();
      await assertShown([a, b], [true, null], "after a restart");
      await b.leave();
      b = await Computer.linked("B anew", account);
      await assertBoth("from the server alone");
      await assertShown([a, b], [true, null], "from the server alone");
    });
});
