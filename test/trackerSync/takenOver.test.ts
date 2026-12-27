/**
 * Three computers whose stores have what 0.22.0 to 0.25.0 took over from the versions
 * before, linked for the first time in every order. The rows are the ones that the import
 * made of three states of the former synchronization: the decisions keep the count and the
 * computer of that synchronization, and the last checks have one time and one writer on
 * all three, with other counts, so that only the rule for a full tie decides between them.
 */
import { assert } from "chai";
import type {
  ObjectPath,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import { installed } from "../trackerStore/installation";
import { day, type LocalHistory, records } from "../trackerStore/records";
import {
  assertCounts,
  assertSame,
  COLLECTION_A,
  mergedBatches,
  PAPER_A,
  PAPER_B,
  unreadOf,
} from "../trackerStoreFixtures";
import { Account, assertSynced, cleanUpSync, Computer } from "./fixtures";

const PAPER_C = "users/7/items/HHHH8888";

/** A decision of the former synchronization: its count there, made on this computer. */
const decided = (value: boolean, sequence: number, computer: number) => ({
  value,
  stamp: {
    sequence,
    writer: `0000000${computer}-0000-4000-8000-000000000000`,
  },
});

/** The list of a paper on one computer; all were checked at the same time. */
const list = (
  path: ObjectPath,
  seed: WorkId,
  read: WorkId[],
  unread: WorkId[],
): LocalHistory => ({
  ...{ libraryID: 1, key: path.split("/")[3] },
  ...{ seed, read, unread, start: day(1), check: day(9) },
});

/** These lists with these decisions, of which one can be about a paper of the lists. */
function takenOver(
  histories: LocalHistory[],
  papers: RecordBatch["papers"],
  collections: RecordBatch["collections"],
): RecordBatch {
  const rows = records({ histories });
  return {
    ...rows,
    collections,
    papers: rows.papers!.map((row) => ({
      ...row,
      ...papers!.find(({ path }) => path === row.path),
    })),
  };
}

const STORES = [
  takenOver(
    [
      list(PAPER_A, "W9001", ["W1"], ["W2", "W3"]),
      list(PAPER_B, "W9002", ["W1"], ["W4"]),
    ],
    [
      { path: PAPER_A, monitored: decided(true, 11, 1) },
      { path: PAPER_B, monitored: decided(true, 12, 1) },
    ],
    [{ path: COLLECTION_A, monitored: decided(true, 13, 1) }],
  ),
  takenOver(
    [
      list(PAPER_A, "W9001", ["W1", "W2"], ["W5"]),
      list(PAPER_C, "W9003", [], ["W6"]),
    ],
    [
      { path: PAPER_A, monitored: decided(false, 15, 2) },
      { path: PAPER_C, monitored: decided(true, 14, 2) },
    ],
    [],
  ),
  takenOver(
    [
      list(PAPER_A, "W9001", [], ["W1", "W7"]),
      list(PAPER_C, "W9003", ["W6"], ["W8"]),
    ],
    [{ path: PAPER_A, monitored: decided(true, 10, 3) }],
    [{ path: COLLECTION_A, monitored: decided(false, 16, 3) }],
  ),
];

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

describe("three stores from the import, linked in every order", function () {
  this.timeout(300_000);

  afterEach(cleanUpSync);

  /** What the user sees of these papers and of the collection. */
  const shownOn = async (computer: Computer) => {
    const { papers = [], collections = [] } = await computer.records();
    const shown: Record<ObjectPath, unknown> = {};
    for (const { path, monitored } of collections)
      shown[path] = monitored.value;
    for (const { path, monitored, lastCheck } of papers)
      shown[path] = {
        monitored: monitored?.value,
        count: lastCheck?.value.totalCount,
        list: await computer.list(path),
        unread: await unreadOf(computer.store, path),
      };
    return shown;
  };

  // Faults: a merge in which the last computer, or the first one, wins; a check that each
  // computer keeps as its own, because both have the same stamp; a citation that is lost,
  // or that counts as read because one of the computers had it read.
  it("have the same rows on all three and in the account: the latest decisions and every citation", async function () {
    for (const order of ORDERS) {
      const what = `the order ${order}`;
      const account = await Account.create({ joined: false });
      const computers: Computer[] = [];
      for (const n of order) {
        const files = await installed(STORES[n]);
        const name = `computer ${n + 1}`;
        const computer = await Computer.create(name, account, files);
        computers.push(computer);
        assertSame(
          await computer.records(),
          mergedBatches([STORES[n]]),
          `${what}: ${name} before`,
        );
        await computer.link();
      }
      for (const computer of computers) await computer.cycle();
      await assertSynced(account, computers, what, mergedBatches(STORES));
      for (const computer of computers) {
        assert.deepEqual(
          await shownOn(computer),
          {
            [COLLECTION_A]: false,
            [PAPER_A]: {
              monitored: false,
              count: 3,
              list: ["W1", "W2", "W3", "W5", "W7"],
              unread: ["W1", "W2", "W3", "W5", "W7"],
            },
            [PAPER_B]: {
              monitored: true,
              count: 2,
              list: ["W1", "W4"],
              unread: ["W4"],
            },
            [PAPER_C]: {
              monitored: true,
              count: 2,
              list: ["W6", "W8"],
              unread: ["W6", "W8"],
            },
          },
          `${what}: ${computer.name}`,
        );
        await assertCounts(computer.store);
        await computer.leave();
      }
    }
  });
});
