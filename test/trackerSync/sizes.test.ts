/** C9: what is too much for one request, and characters that the server refuses. */
import { assert } from "chai";
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import { COLLECTION_A, PAPER_A } from "../trackerStoreFixtures";
import {
  Account,
  assertSynced,
  cleanUpSync,
  Computer,
  everything,
  factsOf,
  type Call,
} from "./fixtures";

const MIB = 1024 * 1024;
const rowsIn = (batch: RecordBatch = {}): number =>
  Object.values(batch).flat().length;

describe("C9 sizes", function () {
  this.timeout(180_000);

  let account: Account;
  let a: Computer;

  beforeEach(async function () {
    account = await Account.create();
    a = await Computer.linked("A", account);
  });

  afterEach(cleanUpSync);

  /** One cycle that brings everything over; its pushes. */
  const pushes = async (what: string): Promise<Call[]> => {
    const from = a.calls.length;
    await a.cycle();
    await assertSynced(account, [a], what, everything([a]));
    const calls = a.calls.slice(from).filter(({ name }) => name === "push");
    for (const { body, bytes } of calls) {
      assert.isAtMost(rowsIn(body.p_batch), 5000, `${what}: rows of a part`);
      assert.isAtMost(bytes, 2 * MIB, `${what}: bytes of a part`);
    }
    return calls;
  };
  /** `count` works whose titles have `length` characters. */
  const titled = (count: number, length: number, character: string) =>
    Array.from({ length: count }, (_, n) => ({
      id: `W${10_000 + n}`,
      facts: factsOf(`${n} ${character.repeat(length)}`),
    }));

  it("brings over a check of exactly 5,000 rows and one of 5,001", async function () {
    // A paper, its citations and their works.
    const works = (count: number, from: number) =>
      Array.from({ length: count }, (_, n) => ({
        id: `W${from + n}`,
        facts: factsOf(`Work ${n}`),
      }));
    await a.check(PAPER_A, works(2499, 10_000));
    await a.monitor(COLLECTION_A);
    assert.lengthOf(await pushes("5,000 rows"), 1);
    await a.check("users/7/items/MANY5001", works(2500, 20_000), {
      seed: "W8000",
    });
    assert.lengthOf(await pushes("5,001 rows"), 2);
  });

  it("brings over long titles just below and above 2 MB", async function () {
    await a.check(PAPER_A, titled(500, 3500, "a"));
    const below = await pushes("below");
    assert.lengthOf(below, 1);
    assert.isAbove(below[0].bytes, 1_750_000);
    assert.isBelow(below[0].bytes, 2_000_000);
    await a.check(PAPER_A, titled(500, 4300, "b"));
    assert.isAtLeast((await pushes("above")).length, 2);
  });

  it("brings over titles whose characters are three and four bytes long", async function () {
    // 1.6 million characters, 4.8 MB: as characters they would fit into one part.
    await a.check(PAPER_A, titled(800, 2000, "\u5149"));
    assert.isAtLeast((await pushes("three bytes")).length, 3);
    await a.check(PAPER_A, titled(400, 1000, "\u{1D6FC}"));
    await pushes("four bytes");
  });

  it("brings over a title and an identifier with characters that the server refuses", async function () {
    const ugly = "A\u0000 title\ud800 with\udc00 \u{1D6FC} them";
    const clean = "A title with \u{1D6FC} them";
    await a.check(PAPER_A, [{ id: "W1", facts: factsOf(ugly) }]);
    await a.write({
      papers: [
        {
          path: PAPER_A,
          coverage: {
            source: "openalex",
            identifier: ugly,
            status: "supported",
            assessedAt: "2026-12-20T12:00:00.000Z",
          },
        },
      ],
    });
    // As an import brings them.
    await a.store.apply({
      works: [
        {
          id: "W2",
          facts: {
            value: factsOf(ugly),
            stamp: {
              sequence: 5,
              writer: "00000000-0000-4000-8000-000000000001",
            },
          },
        },
      ],
    });
    await a.link();
    await assertSynced(account, [a], "afterwards");
    const { papers, works } = await account.records();
    assert.deepEqual(
      works?.map((row) => row.facts?.value.title),
      [clean, clean],
    );
    assert.equal(papers?.[0].coverage?.value.identifier, clean);
  });
});
