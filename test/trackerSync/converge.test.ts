/**
 * C1: whatever three computers do and whatever is cut off, they end with the same
 * rows, and these are the merge of everything that was ever changed.
 *
 * The order of the actions and the place of every cut come from the seed. Cycles of
 * different computers run at the same time, so the server's order of their requests
 * is not repeated exactly.
 */
import {
  assertCounts,
  LOCAL_COLLECTION,
  LOCAL_PAPER,
  seededRandom,
} from "../trackerStoreFixtures";
import type { ObjectPath } from "../../src/modules/trackerStore/contract";
import {
  Account,
  assertNothingSkipped,
  assertSynced,
  atPoint,
  cleanUpSync,
  Computer,
  everything,
  factsOf,
  lostConnection,
} from "./fixtures";

const given = Services.env.get("SYNC_TEST_SEED");
const SEEDS = given ? [Number(given)] : [20261223, 7, 1912, 640, 58, 31337];
const STEPS = 112;

const PAPERS = [1, 2, 3, 4].map((n) => `users/7/items/PAPER00${n}`);
const COLLECTIONS = [1, 2, 3].map((n) => `users/7/collections/FOLDER0${n}`);

async function run(seed: number): Promise<void> {
  const random = seededRandom(seed);
  const under = (n: number) => Math.floor(random() * n);
  const one = <T>(values: T[]): T => values[under(values.length)];

  const account = await Account.create();
  const computers: Computer[] = [];
  for (const name of ["A", "B", "C"])
    computers.push(await Computer.create(name, account));

  const linked = new Set<Computer>();
  const cycles = new Map<Computer, Promise<void>>();
  const settle = async (computer: Computer) => {
    await cycles.get(computer);
    cycles.delete(computer);
    computer.onPoint = undefined;
  };

  const change = async (computer: Computer) => {
    const path: ObjectPath = random() < 0.1 ? LOCAL_PAPER : one(PAPERS);
    const at = new Date(computer.files.time).toISOString();
    switch (under(5)) {
      case 0:
        return computer.monitor(
          random() < 0.1 ? LOCAL_COLLECTION : one(COLLECTIONS),
          random() < 0.6,
        );
      case 1:
        return computer.monitor(path, random() < 0.6);
      case 2:
        computer.files.time += 1000;
        return computer.write({
          papers: [
            {
              path,
              coverage: {
                source: "openalex",
                identifier: `10.1000/${under(3)}`,
                status: one(["supported", "unsupported"] as const),
                assessedAt: at,
              },
            },
          ],
        });
      case 3: {
        const works = Array.from({ length: 12 }, (_, n) => n)
          .filter(() => random() < 0.5)
          .map((n) => ({
            id: `W${100 + n}`,
            facts: factsOf(`Work ${n}, title ${under(2)}`),
          }));
        return computer.check(path, works, {
          seed: `W800${path.at(-1)!.charCodeAt(0)}`,
        });
      }
      default: {
        const cards = (await computer.store.citations(path)).filter(
          (card) => card.alert && card.listed,
        );
        if (!cards.length) return;
        // Both directions, each on a card that is in the other state.
        const { work, unread } = one(
          cards.sort((first, second) => (first.work < second.work ? -1 : 1)),
        );
        // A page can bring another computer's click on it at this very moment.
        computer.files.time += 1000;
        await computer.runtime.mark({ paper: path, work, read: unread });
        return computer.collect();
      }
    }
  };

  /** A cycle that goes on beside the next steps, cut off in one of three cases. */
  const cycle = async (computer: Computer) => {
    if (cycles.has(computer) && random() < 0.5) await settle(computer);
    if (cycles.has(computer)) {
      cycles.set(
        computer,
        Promise.all([cycles.get(computer), computer.sync.syncNow()]).then(
          () => {},
        ),
      );
      return;
    }
    const cut = under(6);
    if (cut === 0) {
      let requests = 0;
      const [at, when] = [under(4), one(["before", "after"] as const)];
      computer.onPoint = async (point) => {
        if (point.name.startsWith("request.") && point.when === when)
          if (requests++ === at) await lostConnection();
      };
    }
    if (cut === 1) {
      let killed = Promise.resolve();
      atPoint(computer, under(24), () => {
        killed = computer.kill();
        return killed;
      });
      await computer.sync.syncNow();
      await killed;
      computer.onPoint = undefined;
      return;
    }
    cycles.set(computer, computer.sync.syncNow());
  };

  for (let step = 1; step <= STEPS; step++) {
    const computer = one(computers);
    const kind = random();
    if (!linked.has(computer) && (kind < 0.1 || step > STEPS / 2)) {
      await settle(computer);
      await computer.link();
      linked.add(computer);
    } else if (kind < 0.62) await change(computer);
    else if (kind < 0.95) await cycle(computer);
    else {
      await settle(computer);
      await computer.restart();
    }
    if (step % 14 === 0) {
      for (const each of computers) await settle(each);
      for (const each of linked)
        await assertNothingSkipped(account, each, `after step ${step}`);
    }
  }

  for (const computer of computers) {
    await settle(computer);
    if (!linked.has(computer)) await computer.link();
  }
  for (let round = 0; round < 2; round++)
    for (const computer of computers) await computer.cycle();
  await assertSynced(account, computers, "at the end", everything(computers));
  for (const { store } of computers) await assertCounts(store);
}

describe("C1 three computers", function () {
  this.timeout(180_000);

  afterEach(cleanUpSync);

  for (const seed of SEEDS)
    it(`lose no change of any of them in random use with cut connections and killed Zoteros, seed ${seed}`, async function () {
      try {
        await run(seed);
      } catch (error) {
        const again = `npm run test:sync -- --seed ${seed} converge`;
        (error as Error).message += ` [again: ${again}]`;
        throw error;
      }
    });
});
