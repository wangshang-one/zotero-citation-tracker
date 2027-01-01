import { assert } from "chai";
import { current, input, laser } from "./paperC1Fixtures";
import {
  A,
  ACT_STEPS,
  acts,
  capture,
  cleanup,
  close,
  file,
  logText,
  open,
  putDatabase,
} from "./paperDataFixtures";
import { expectOneAct, look, root, setupLinks } from "./paperLinksFixtures";

describe("D31 recovery of linked acts", function () {
  this.timeout(12_000);

  afterEach(cleanup);

  for (const step of ACT_STEPS) {
    for (const action of ["first reading", "link and take out"] as const) {
      it(`recovers the whole ${action} or none after interruption at ${step}`, async function () {
        const f = await setupLinks();
        const shown = (await f.store.papersOf(f.dataset, look()))[0].shown;
        if (action === "link and take out")
          await f.store.setMembers(
            f.dataset,
            [],
            undefined,
            { collections: [] },
            () => look(),
          );
        const before = await logText(f.env);
        const count = (await acts(f.env)).length;
        const interrupted = await capture(f.env, step, async () => {
          if (action === "first reading") {
            assert.equal(
              (
                await f.port.submit(input(f.dataset, { points: [laser()] }), {
                  ...current(),
                  look: () => look(),
                })
              ).kind,
              "taken",
            );
          } else {
            assert.equal(
              await f.store.setMembers(
                f.dataset,
                [{ of: A, body: { state: "out" }, shown }],
                undefined,
                { collections: [root], extract: [] },
                () => look(),
              ),
              "saved",
            );
          }
        });
        const after = await logText(f.env);
        if (action === "first reading")
          await expectOneAct(f.env, count, f.dataset, [A], ["reading"]);
        else {
          const records = (await acts(f.env)).slice(count);
          assert.lengthOf(records, 1);
          assert.sameMembers(
            records[0].entries.map(({ kind }) => kind),
            ["dataset", "member"],
          );
        }
        const observe = async (written: boolean) => {
          const store = await open(interrupted);
          try {
            const port = store.readings("Claude");
            const drawn = await store.membership(f.dataset, look());
            const noCollection = await store.membership(f.dataset, look([]));
            if (action === "first reading") {
              assert.deepEqual(port.links(f.dataset), [root]);
              assert.deepInclude(drawn.papers[0], {
                paper: A,
                by: written ? "itself" : "link",
              });
              assert.lengthOf(noCollection.papers, written ? 1 : 0);
              assert.lengthOf(
                (await store.paper(A, look([]))).rows,
                written ? 1 : 0,
              );
            } else {
              assert.deepEqual(port.links(f.dataset), written ? [root] : []);
              assert.deepEqual(drawn.out.papers, written ? [A] : []);
              assert.isEmpty(
                drawn.papers,
                "a recovered link must not briefly release the unticked item",
              );
              const [{ body }] = await store.datasets();
              assert.deepEqual(body.extract, written ? [] : ["output-power"]);
            }
          } finally {
            await close(store);
          }
        };
        if (step === "after-log") {
          // The copied database alone must have the old act. Log replay would hide a premature commit.
          await IOUtils.writeUTF8(file(interrupted, "log"), before);
          await observe(false);
          await IOUtils.writeUTF8(file(interrupted, "log"), after);
        }
        const expected = step !== "before-log";
        assert.equal(await logText(interrupted), expected ? after : before);
        await observe(expected);
        await putDatabase(interrupted);
        await observe(expected);
      });
    }
  }
});
