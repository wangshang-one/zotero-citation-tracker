import { assert } from "chai";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import {
  A,
  B,
  ACT_STEPS,
  DATASET,
  acts,
  capture,
  cleanup,
  close,
  file,
  logText,
  open,
  putDatabase,
  explicitMembers,
} from "./paperDataFixtures";
import {
  current,
  duration,
  held,
  input,
  laser,
  medium,
  mode,
  power,
  setup,
  taken,
  target,
} from "./paperC1Fixtures";

describe("C1 interruption and replay", function () {
  this.timeout(40_000);

  afterEach(cleanup);

  for (const boundary of ACT_STEPS) {
    it(
      "restores a mixed point and addition act from " + boundary,
      async function () {
        const f = await setup();
        const first = taken(
          await f.port.submit(
            input(f.dataset, { points: [laser()] }),
            current(),
          ),
        );
        const [saved] = first.readings;
        await f.store.saveDataset(f.dataset, {
          ...DATASET,
          extract: [power, duration],
        });
        const point = laser("38", "Second experiment");
        point.values[duration] = held("8", "ns");
        const draft = input(f.dataset, {
          run: "mixed",
          points: [point],
          additions: [
            { result: saved.object, values: { [duration]: held("8", "ns") } },
          ],
        });
        const before = await logText(f.env);
        const beforeRows = await f.store.rows(f.dataset);
        const commit = () => f.port.submit(draft, current());
        let answer: Awaited<ReturnType<typeof commit>> | undefined;
        // Copy the real files while suspended at a declared interruption point, like the
        // earlier durability tests. Opening the copy never gets the original process's memory.
        const interrupted = await capture(f.env, boundary, async () => {
          answer = await commit();
          taken(answer);
        });
        const expected = await logText(f.env);
        const expectedRows = await f.store.rows(f.dataset);
        const wasLogged = boundary !== "before-log";
        assert.equal(await logText(interrupted), wasLogged ? expected : before);
        const recovered = await open(interrupted);
        assert.deepEqual(
          await recovered.rows(f.dataset),
          wasLogged ? expectedRows : beforeRows,
        );
        const restored = await target(recovered, saved.object);
        if (wasLogged) {
          assert.deepEqual(restored.row.added, [duration]);
          assert.lengthOf(restored.view.waiting, 1);
          assert.deepEqual(
            await recovered.readings("Claude").submit(draft, current()),
            answer,
          );
          assert.equal(await logText(interrupted), expected);
        } else {
          assert.notProperty(restored.row.point.values, duration);
          assert.isEmpty(restored.view.waiting);
        }
        await close(recovered);
        if (wasLogged) {
          await putDatabase(interrupted);
          const rebuilt = await open(interrupted);
          assert.deepEqual(await rebuilt.rows(f.dataset), expectedRows);
          assert.deepEqual(
            (await rebuilt.paper(A)).waiting,
            restored.view.waiting,
          );
          assert.deepEqual(
            await rebuilt.readings("Claude").submit(draft, current()),
            answer,
          );
          assert.equal(await logText(interrupted), expected);
        }
      },
    );

    it(
      "restores rule, extraction and membership together from " + boundary,
      async function () {
        const initialExtract = [mode, medium, power];
        const f = await setup(initialExtract);
        const before = await logText(f.env);
        const beforeCount = (await acts(f.env)).length;
        const port = f.store.readings("Claude");
        assert.isFunction(port.ruleOf, "ruleOf not built");
        assert.deepEqual(port.ruleOf!(f.dataset), DEFAULT_RULE);
        assert.isNull(port.ruleOf!("no-such-dataset"));
        const rule = { kinds: ["thesis"], withDoi: true };
        const extract = [...initialExtract, duration];
        const asks = { reads: rule, extract };
        const interrupted = await capture(f.env, boundary, async () => {
          assert.equal(
            await f.store.setMembers(
              f.dataset,
              [
                { of: A, body: { state: "out" } },
                { of: B, body: { state: "in", always: true } },
              ],
              (await f.store.membership(f.dataset)).state,
              asks,
            ),
            "saved",
          );
        });
        const after = await logText(f.env);
        const written = await acts(f.env);
        assert.lengthOf(written, beforeCount + 1);
        assert.lengthOf(after.slice(before.length).trimEnd().split("\n"), 1);
        const last = written.at(-1)!;
        assert.deepInclude(
          last.entries.find(({ kind }) => kind === "dataset")?.body,
          asks,
        );
        assert.sameMembers(
          last.entries.map(({ kind }) => kind),
          ["dataset", "member", "member"],
        );
        const wasLogged = boundary !== "before-log";
        assert.equal(await logText(interrupted), wasLogged ? after : before);
        if (boundary === "after-log") {
          // Simulate the same interrupted database with the preceding complete log.
          // A premature SQLite commit could otherwise hide behind successful replay.
          await IOUtils.writeUTF8(file(interrupted, "log"), before);
          const dbOnly = await open(interrupted);
          assert.deepEqual(
            dbOnly.readings("Claude").ruleOf!(f.dataset),
            DEFAULT_RULE,
          );
          assert.deepEqual(
            explicitMembers(dbOnly.readings("Claude").members(f.dataset)),
            [{ paper: A, always: false }],
          );
          assert.deepEqual(
            (await dbOnly.datasets())[0].body.extract,
            initialExtract,
          );
          await close(dbOnly);
          await IOUtils.writeUTF8(file(interrupted, "log"), after);
        }
        const recovered = await open(interrupted);
        const remote = recovered.readings("Claude");
        assert.deepEqual(
          remote.ruleOf!(f.dataset),
          wasLogged ? rule : DEFAULT_RULE,
        );
        assert.deepEqual(explicitMembers(remote.members(f.dataset)), [
          wasLogged ? { paper: B, always: true } : { paper: A, always: false },
        ]);
        assert.deepEqual(
          (await recovered.datasets())[0].body.extract,
          wasLogged ? extract : initialExtract,
        );
      },
    );
  }
});
