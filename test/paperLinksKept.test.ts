import { assert } from "chai";
import { corrected, here, into } from "./paperC1bFixtures";
import {
  current,
  duration,
  held,
  input,
  laser,
  power,
  taken,
} from "./paperC1Fixtures";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  acts,
  cleanup,
  handwrittenReading,
  logText,
  savePoint,
} from "./paperDataFixtures";
import {
  expectOneAct,
  keptEntries,
  linkedDataset,
  look,
  setupLinks,
} from "./paperLinksFixtures";

describe("D31 keeps linked papers with their data", function () {
  this.timeout(10_000);

  afterEach(cleanup);

  for (const scenario of ["first reading", "no laser result"] as const) {
    it(`keeps the paper in the reading act for ${scenario} and replays without writing`, async function () {
      const f = await setupLinks();
      const points = scenario === "first reading" ? [laser()] : [];
      const submission = input(f.dataset, { points });
      const now = { ...current(), look: () => look() };
      const before = (await acts(f.env)).length;
      const answer = taken(await f.port.submit(submission, now));
      assert.isFalse(answer.waits);
      await expectOneAct(f.env, before, f.dataset, [A], ["reading"]);
      const prefix = await logText(f.env);
      assert.deepEqual(await f.port.submit(submission, now), answer);
      assert.equal(await logText(f.env), prefix);
      assert.deepInclude((await f.store.papersOf(f.dataset, look([])))[0], {
        paper: A,
        by: "itself",
      });
      assert.lengthOf(
        (await f.store.rows(f.dataset, look([]))).rows,
        points.length,
      );
    });

    it(`writes ${scenario} and replays without kept when the paper was explicit`, async function () {
      const f = await setupLinks();
      await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
      const points = scenario === "first reading" ? [laser()] : [];
      const submission = input(f.dataset, { points });
      const now = { ...current(), look: () => look() };
      const before = (await acts(f.env)).length;
      const answer = taken(await f.port.submit(submission, now));
      await expectOneAct(f.env, before, f.dataset, [], ["reading"]);
      const written = await logText(f.env);
      assert.deepEqual(await f.port.submit(submission, now), answer);
      assert.equal(await logText(f.env), written);
    });
  }

  it("does not keep a paper that moved before the first reading or was refused", async function () {
    const f = await setupLinks();
    const before = await logText(f.env);
    const submission = input(f.dataset, { points: [laser()] });
    const moved = await f.port.submit(submission, {
      ...current(),
      look: () => look([]),
    });
    assert.deepEqual(moved, {
      kind: "refused",
      faults: [{ point: null, field: null, reason: "not-a-member" }],
    });
    const refused = await f.port.submit(submission, {
      ...current(),
      look: () => look(),
      admitted: () => false,
    });
    assert.deepEqual(refused, moved);
    assert.equal(await logText(f.env), before);
    assert.isEmpty(await keptEntries(f.env));
    assert.isEmpty(await f.store.papersOf(f.dataset, look([])));
  });

  it("keeps a link-only paper when a later submission waits in that dataset", async function () {
    const f = await setupLinks();
    const explicit = await linkedDataset(f.store, []);
    await f.store.setMembers(explicit, [{ of: A, body: { state: "in" } }]);
    const now = { ...current(), look: () => look() };
    const first = taken(
      await f.port.submit(input(explicit, { points: [laser()] }), now),
    );
    assert.isFalse(first.waits);
    const before = await f.store.membership(f.dataset, look());
    assert.deepInclude(before.papers[0], { paper: A, by: "link" });
    const count = (await acts(f.env)).length;
    const later = taken(
      await f.port.submit(
        input(f.dataset, {
          run: "later experiment",
          points: [laser("103", "Later experiment")],
        }),
        now,
      ),
    );
    assert.isTrue(later.waits);
    await expectOneAct(f.env, count, f.dataset, [A], ["reading"]);
    const afterMove = look([]);
    assert.deepInclude((await f.store.papersOf(f.dataset, afterMove))[0], {
      paper: A,
      by: "itself",
    });
    const view = await f.store.paper(A, afterMove);
    assert.sameMembers(
      view.waiting.map(({ entry }) => entry),
      [later.readings[0].entry],
    );
    assert.sameMembers(
      view.rows.map(({ object }) => object),
      [first.readings[0].object],
    );
  });

  it("unlinks with an empty array and keeps only the paper with a saved reading", async function () {
    const f = await setupLinks();
    const both = look([A, B]);
    taken(
      await f.port.submit(input(f.dataset, { points: [laser()] }), {
        ...current(),
        look: () => both,
      }),
    );
    const before = await f.store.membership(f.dataset, both);
    assert.deepEqual(
      before.papers.map(({ paper, by }) => [paper, by]),
      [
        [A, "itself"],
        [B, "link"],
      ],
    );
    const data = await f.store.rows(f.dataset, both);
    assert.lengthOf(data.rows, 1);
    const count = (await acts(f.env)).length;
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [],
        before.state,
        { collections: [] },
        () => both,
      ),
      "saved",
    );
    assert.deepEqual(f.port.links(f.dataset), []);
    assert.deepEqual(await f.store.papersOf(f.dataset, both), [
      before.papers[0],
    ]);
    assert.deepEqual(await f.store.rows(f.dataset, both), data);
    const appended = (await acts(f.env)).slice(count);
    assert.lengthOf(appended, 1);
    assert.deepEqual(
      appended[0].entries.map(({ kind }) => kind),
      ["dataset"],
    );
  });

  it("keeps an addition only in the linked dataset that requested it and refuses a replay after out", async function () {
    const f = await setupLinks();
    const explicit = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Explicit",
    });
    await f.store.setMembers(explicit, [{ of: A, body: { state: "in" } }]);
    const both = () => look();
    const first = taken(
      await f.port.submit(input(explicit, { points: [laser()] }), {
        ...current(),
        look: both,
      }),
    );
    assert.isEmpty(
      await keptEntries(f.env),
      "an explicit member needs no kept entry",
    );
    assert.deepInclude((await f.store.papersOf(f.dataset, look()))[0], {
      paper: A,
      by: "link",
    });
    await f.store.setMembers(f.dataset, [], undefined, {
      extract: [power, duration],
    });
    const draft = input(f.dataset, {
      run: "new field",
      additions: [
        {
          result: first.readings[0].object,
          values: { [duration]: held("8", "ns") },
        },
      ],
    });
    const before = (await acts(f.env)).length;
    const answer = taken(
      await f.port.submit(draft, { ...current(), look: both }),
    );
    await expectOneAct(f.env, before, f.dataset, [A], ["addition"]);
    assert.lengthOf(answer.additions, 1);
    const added = await logText(f.env);
    assert.deepEqual(
      await f.port.submit(draft, { ...current(), look: both }),
      answer,
    );
    assert.equal(await logText(f.env), added);
    const view = await f.store.membership(f.dataset, look());
    await f.store.setMembers(
      f.dataset,
      [{ of: A, body: { state: "out" }, shown: view.papers[0].shown }],
      view.state,
      undefined,
      both,
    );
    const out = await logText(f.env);
    assert.deepInclude(
      await f.port.submit(draft, { ...current(), look: both }),
      { kind: "refused" },
    );
    assert.equal(await logText(f.env), out);
    assert.deepInclude((await f.store.papersOf(explicit, look([])))[0], {
      paper: A,
      by: "itself",
    });
  });

  for (const owning of [
    "linked dataset",
    "explicit dataset",
    "no dataset",
  ] as const) {
    it(`records a result by hand in ${owning} and scopes kept to that act`, async function () {
      const f = await setupLinks();
      const explicit = await f.store.saveDataset(null, {
        ...DATASET,
        name: "Explicit",
      });
      await f.store.setMembers(explicit, [{ of: A, body: { state: "in" } }]);
      const dataset =
        owning === "linked dataset"
          ? f.dataset
          : owning === "explicit dataset"
            ? explicit
            : undefined;
      const view = await f.store.paper(A, look());
      const before = (await acts(f.env)).length;
      assert.equal(
        (
          await f.store.saveResult(
            {
              paper: A,
              dataset,
              object: null,
              snapshot: SNAPSHOT,
              state: view.state,
              point: handwrittenReading(laser()),
            },
            () => look(),
          )
        ).kind,
        "saved",
      );
      await expectOneAct(
        f.env,
        before,
        f.dataset,
        owning === "linked dataset" ? [A] : [],
        ["result"],
      );
      assert.lengthOf((await f.store.rows(f.dataset, look())).rows, 1);
      assert.lengthOf(
        await f.store.papersOf(f.dataset, look([])),
        owning === "linked dataset" ? 1 : 0,
      );
    });
  }

  for (const action of ["check", "correct"] as const) {
    it(`can ${action} data brought by another dataset and keeps only the named linked dataset`, async function () {
      const f = await setupLinks();
      const explicit = await f.store.saveDataset(null, {
        ...DATASET,
        name: "Explicit",
      });
      const other = await linkedDataset(f.store);
      await f.store.setMembers(explicit, [{ of: A, body: { state: "in" } }]);
      taken(
        await f.port.submit(input(explicit, { points: [laser()] }), {
          ...current(),
          look: () => look(),
        }),
      );
      const view = await f.store.paper(A, look());
      const [row] = view.rows;
      const before = (await acts(f.env)).length;
      const change = {
        paper: A,
        dataset: f.dataset,
        state: view.state,
        object: row.object,
      };
      const answer =
        action === "check"
          ? await f.store.check(change, () => look())
          : await f.store.saveResult(
              {
                ...change,
                snapshot: row.snapshot,
                point: corrected(row, "116"),
              },
              () => look(),
            );
      assert.equal(answer.kind, "saved");
      await expectOneAct(f.env, before, f.dataset, [A], ["result"]);
      assert.lengthOf((await f.store.rows(f.dataset, look([]))).rows, 1);
      assert.isEmpty(await f.store.papersOf(other, look([])));
    });
  }

  it("corrects both equal merged results and keeps both addresses when the merge is undone", async function () {
    const f = await setupLinks();
    // Equal hand-entered results created without a dataset context predate the link.
    await savePoint(f.store, undefined, A);
    await savePoint(f.store, undefined, B);
    const merged = look(
      [A],
      new Map([
        [A, here],
        [B, into(A)],
      ]),
    );
    const view = await f.store.paper(A, merged);
    assert.lengthOf(view.rows, 1);
    const [row] = view.rows;
    const before = (await acts(f.env)).length;
    assert.equal(
      (
        await f.store.saveResult(
          {
            paper: A,
            dataset: f.dataset,
            state: view.state,
            object: row.object,
            snapshot: row.snapshot,
            point: corrected(row, "116"),
          },
          () => merged,
        )
      ).kind,
      "saved",
    );
    await expectOneAct(f.env, before, f.dataset, [A, B], ["result", "result"]);
    const separate = look(
      [],
      new Map([
        [A, here],
        [B, here],
      ]),
    );
    const { rows } = await f.store.rows(f.dataset, separate);
    assert.sameMembers(
      rows.map(({ paper }) => paper),
      [A, B],
    );
    for (const row of rows)
      assert.deepInclude(row.point.values[power].value, { number: "116" });
  });
});
