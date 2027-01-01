import { assert } from "chai";
import {
  type Act,
  type PaperStore,
  type PaperStep,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  PDF,
  SNAPSHOT,
  ACT_STEPS,
  DATASET,
  acts,
  capture,
  cleanup,
  close,
  environment,
  file,
  logText,
  observable,
  open,
  copyDirectory,
  point,
  prepared,
  putDatabase,
  rejection,
  savePoint,
  submission,
  submit,
} from "./paperDataFixtures";

type Change = (store: PaperStore, dataset: string) => Promise<unknown>;

const operations: [string, Change][] = [
  [
    "saveField",
    (store) =>
      store.saveField(null, {
        name: "Sample",
        meaning: "Specimen",
        type: { kind: "text" },
      }),
  ],
  [
    "saveDataset",
    (store, dataset) =>
      store.saveDataset(dataset, { ...DATASET, name: "Renamed" }),
  ],
  [
    "setMembers",
    (store, dataset) =>
      store.setMembers(dataset, [
        { of: A, body: { state: "out" } },
        { of: B, body: { state: "in" } },
      ]),
  ],
  [
    "submit",
    (store) =>
      submit(
        store,
        submission([point("102"), point("38", "Sample 2")], "second"),
      ),
  ],
  [
    "saveResult",
    (store) =>
      savePoint(store, point("21", "New manual point", "output-power", null)),
  ],
  [
    "correct",
    async (store) => {
      const {
        state,
        rows: [row],
      } = await store.paper(A);
      return store.saveResult({
        paper: A,
        state,
        object: row.object,
        snapshot: SNAPSHOT,
        point: { ...row.point, name: "Corrected" },
      });
    },
  ],
  [
    "remove",
    async (store) => {
      const {
        state,
        rows: [row],
      } = await store.paper(A);
      return store.saveResult({
        paper: A,
        state,
        object: row.object,
        snapshot: SNAPSHOT,
        point: "removed",
      });
    },
  ],
  [
    "check",
    async (store) => {
      const {
        state,
        rows: [row],
      } = await store.paper(A);
      return store.check({ paper: A, state, object: row.object });
    },
  ],
  [
    "dismiss",
    async (store) => {
      const { rows } = await store.paper(A);
      return store.dismiss(rows.map(({ entry }) => entry));
    },
  ],
];

async function baseline() {
  const env = await environment();
  const { store, dataset } = await prepared(env);
  await submit(store, submission([point(), point("38", "Sample 2")]));
  await savePoint(store, undefined, B);
  return { env, store, dataset };
}

describe("Paper data: act durability", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  for (const [name, change] of operations) {
    it(
      name + " is whole at each interruption and commits only after the log",
      async function () {
        for (const step of ACT_STEPS) {
          const { env, store, dataset } = await baseline();
          const prefix = await logText(env);
          const oldState = await observable(store, dataset, await acts(env));
          const before = await acts(env);
          const shot = await capture(env, step, () => change(store, dataset));
          const after = await acts(env);
          assert.lengthOf(after, before.length + 1, name + " writes one act");
          assert.isTrue((await logText(env)).startsWith(prefix), "append only");
          const full = await observable(store, dataset, after);
          const shotLog = await logText(shot);
          if (step === "before-log") assert.equal(shotLog, prefix);
          if (step === "after-log" || step === "after-commit") {
            assert.deepEqual(
              await acts(shot),
              after,
              step + " has the whole line",
            );
          }

          // A separate copy opened with only SQLite sees exactly what had committed.
          // In particular this catches a commit that preceded the log flush.
          const databaseProbe = await environment();
          await copyDirectory(shot.directory, databaseProbe.directory);
          await IOUtils.remove(file(databaseProbe, "log"));
          const dbOnly = await open(databaseProbe);
          const committed = step === "after-commit" ? after : before;
          assert.deepEqual(
            await acts(databaseProbe),
            committed,
            step + " database commit boundary",
          );
          assert.deepEqual(
            await observable(dbOnly, dataset, committed),
            step === "after-commit" ? full : oldState,
          );
          await close(dbOnly);
          const recovered = await open(shot);
          const actual = await acts(shot);
          if (step === "before-log") {
            assert.deepEqual(actual, before);
            const old = await observable(recovered, dataset, before);
            assert.deepEqual(old, oldState);
            for (const entry of after.at(-1)!.entries) {
              const history = await recovered.history(entry.object);
              assert.isFalse(
                history.some((item) => "id" in item && item.id === entry.id),
              );
            }
          } else {
            assert.deepEqual(actual, after);
            assert.deepEqual(await observable(recovered, dataset, after), full);
          }
          await close(recovered);
          await close(store);
        }
      },
    );
  }

  for (const [step, errorName] of [
    ["before-log", "NoModificationAllowedError"],
    ["after-log", "QuotaExceededError"],
    ["after-commit", "UnknownError"],
  ] as const) {
    it(
      "rejects the failed act at " + step + " and refuses later writes",
      async function () {
        const { env, store, dataset } = await baseline();
        const before = await acts(env);
        let reached = false;
        env.onStep = async (seen) => {
          if (seen === step) {
            reached = true;
            throw new DOMException("Injected store I/O failure", errorName);
          }
        };
        const run = submission(
          [point("38", "Another point"), point("102", "Another condition")],
          "failed",
        );
        await rejection(() =>
          store.readings("Claude").submit(
            { ...run, dataset },
            {
              kind: "journalArticle",
              snapshot: SNAPSHOT,
              twins: [],
              pdfs: [PDF],
              admitted: () => true,
              pages: [
                {
                  pdf: PDF,
                  pages: [{ label: "1", blocks: [] }],
                  given: [false],
                },
              ],
            },
          ),
        );
        assert.isTrue(reached);
        delete env.onStep;
        assert.isNotEmpty((await store.paper(A)).rows, "reads still work");
        const frozen = await logText(env);
        await rejection(() =>
          store.saveDataset(dataset, { ...DATASET, name: "Must not write" }),
        );
        assert.equal(await logText(env), frozen);
        await close(store);
        const recovered = await open(env);
        const after = await acts(env);
        assert.deepEqual(after.slice(0, before.length), before);
        const added = after.slice(before.length);
        assert.isAtMost(added.length, 1);
        if (step === "before-log") assert.isEmpty(added);
        if (step === "after-log" || step === "after-commit")
          assert.lengthOf(added, 1);
        const waiting = (await recovered.paper(A)).waiting;
        assert.lengthOf(waiting, added.length * 2);
        if (added.length)
          assert.sameDeepMembers(
            waiting.map(({ body }) => body.point),
            run.points,
          );
      },
    );
  }

  it("keeps every acknowledged act whole across seeded orders, interruption and damage to either file", async function () {
    let seed = 0x20261231;
    const pick = (count: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * count);
    };
    for (let round = 0; round < 16; round++) {
      const { env, store, dataset } = await baseline();
      const order = operations.filter(([name]) =>
        ["saveField", "saveDataset", "setMembers", "saveResult"].includes(name),
      );
      for (let index = order.length - 1; index > 0; index--) {
        const other = pick(index + 1);
        [order[index], order[other]] = [order[other], order[index]];
      }
      const next = order.pop()!;
      for (const [, change] of order) await change(store, dataset);
      const acknowledged = await acts(env);
      const oldState = await observable(store, dataset, acknowledged);
      const cut: PaperStep = ACT_STEPS[pick(ACT_STEPS.length)];
      const loseDatabase = pick(2) === 0;
      const shot = await capture(env, cut, () => next[1](store, dataset));
      const full = await acts(env);
      const newState = await observable(store, dataset, full);
      await close(store);
      if (loseDatabase) {
        await putDatabase(shot);
      } else {
        // Damage a previously acknowledged line, leaving the database and log tail.
        const text = await logText(shot);
        const victim = acknowledged[pick(acknowledged.length - 1)].number;
        const lines = text.split("\n");
        const damaged = lines.findIndex(
          (item) =>
            item.length > 65 &&
            (JSON.parse(item.slice(65)) as Act).number === victim,
        );
        assert.isAtLeast(damaged, 0);
        lines[damaged] = "?" + lines[damaged].slice(1);
        await IOUtils.writeUTF8(file(shot, "log"), lines.join("\n"), {
          flush: true,
        });
      }
      const label = "seed 0x20261231, round " + round + ", " + cut;
      for (let opening = 0; opening < 2; opening++) {
        const recovered = await open(shot);
        const actual = await acts(shot);
        assert.deepEqual(
          actual.slice(0, acknowledged.length),
          acknowledged,
          label,
        );
        if (cut === "after-log" || cut === "after-commit")
          assert.deepEqual(actual, full, label);
        if (actual.length === acknowledged.length) {
          assert.deepEqual(
            await observable(recovered, dataset, acknowledged),
            oldState,
            label,
          );
        } else {
          assert.deepEqual(actual, full, label);
          assert.deepEqual(
            await observable(recovered, dataset, full),
            newState,
            label,
          );
        }
        await close(recovered);
      }
    }
  });
});
