import { assert } from "chai";
import {
  A,
  B,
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
import { corrected, merged, pair, saveAt } from "./paperC1bFixtures";

describe("C1b multi-address act recovery", function () {
  this.timeout(10_000);

  afterEach(cleanup);

  for (const step of ACT_STEPS) {
    for (const action of ["correct", "remove", "take out"] as const) {
      it(`recovers ${action} of both addresses after interruption at ${step}`, async function () {
        const f = await pair();
        const view = await f.store.paper(A, merged);
        assert.lengthOf(view.rows, 1, "equal pair is shown once");
        const [shown] = view.rows;
        const membership = await f.store.membership(f.dataset, merged);
        const before = await logText(f.env);
        const observe = async (store: typeof f.store) => ({
          results: await Promise.all(
            [A, B].map(async (paper) => (await store.paper(paper)).rows),
          ),
          members: await store.papersOf(f.dataset),
        });
        const old = await observe(f.store);
        const interrupted = await capture(f.env, step, async () => {
          if (action === "take out") {
            assert.equal(
              await f.store.setMembers(
                f.dataset,
                [
                  {
                    of: A,
                    body: { state: "out" },
                    shown: membership.papers[0].shown,
                  },
                ],
                membership.state,
                undefined,
                () => merged,
              ),
              "saved",
            );
          } else {
            const point =
              action === "remove" ? "removed" : corrected(shown, "116");
            assert.equal(
              (await saveAt(f.store, A, shown, view.state, point, () => merged))
                .kind,
              "saved",
            );
          }
        });
        const after = await logText(f.env);
        assert.lengthOf(
          after.slice(before.length).trimEnd().split("\n"),
          1,
          "one log line",
        );
        const entries = (await acts(f.env)).at(-1)!.entries;
        assert.lengthOf(entries, 2);
        if (action === "take out") {
          assert.isEmpty((await observe(f.store)).members);
        } else {
          assert.sameMembers(
            entries.map(({ object }) => object),
            [f.a.object, f.b.object],
          );
        }
        const expected = step === "before-log" ? old : await observe(f.store);
        const expectedLog = step === "before-log" ? before : after;
        assert.equal(await logText(interrupted), expectedLog);
        if (step === "after-log") {
          // Replay would hide a premature commit. The preceding log plus the
          // interrupted database must still describe the preceding state.
          await IOUtils.writeUTF8(file(interrupted, "log"), before);
          const databaseOnly = await open(interrupted);
          assert.deepEqual(await observe(databaseOnly), old);
          await close(databaseOnly);
          await IOUtils.writeUTF8(file(interrupted, "log"), after);
        }
        const reopened = await open(interrupted);
        assert.deepEqual(await observe(reopened), expected);
        await close(reopened);
        await putDatabase(interrupted);
        const rebuilt = await open(interrupted);
        assert.deepEqual(await observe(rebuilt), expected);
        assert.equal(await logText(interrupted), expectedLog);
      });
    }
  }
});
