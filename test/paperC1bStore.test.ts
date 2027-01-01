import { assert } from "chai";
import { chartOf } from "../src/modules/paperData/chartModel";
import type { PaperLook, PaperLooks } from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  acts,
  cleanup,
  logText,
  num,
  addressLook,
  explicitMembers,
} from "./paperDataFixtures";
import { duration, held, laser, power } from "./paperC1Fixtures";
import {
  corrected,
  gone,
  here,
  into,
  merged,
  pair,
  saveAt,
  unknown,
} from "./paperC1bFixtures";

describe("C1b projections and user acts", function () {
  this.timeout(12_000);

  afterEach(cleanup);

  it("hides a gone address from rows, chart, look-at, membership and runs without touching the log", async function () {
    const f = await pair({
      a: laser("913", "Doubtful old address"),
      b: laser("102", "Living address"),
    });
    const before = await logText(f.env);
    assert.include(await f.store.toLookAt(f.dataset), A, "fixture doubt");
    const places = addressLook(new Map([[A, gone]]));
    const visible = await f.store.rows(f.dataset, places);
    assert.deepEqual(visible.rows, [f.b], "gone row excluded");
    const chart = chartOf(
      visible.rows,
      DATASET.chart,
      await f.store.fields(),
      [],
    );
    assert.deepEqual(
      chart.marks.map(({ object }) => object),
      [f.b.object],
    );
    assert.notInclude(await f.store.toLookAt(f.dataset, places), A);
    assert.deepEqual(
      explicitMembers(await f.store.papersOf(f.dataset, places)),
      [{ paper: B, always: false }],
    );
    assert.notInclude(
      JSON.stringify(await f.store.membership(f.dataset, places)),
      A,
    );
    assert.notInclude(
      JSON.stringify(await f.store.runs(f.dataset, places)),
      f.a.entry,
    );
    assert.deepEqual((await f.store.paper(A, places)).rows, []);
    assert.sameDeepMembers((await f.store.rows(f.dataset)).rows, [f.a, f.b]);
    assert.equal(await logText(f.env), before);
  });

  it("keeps rows during an unknown answer and grants no AI membership", async function () {
    const f = await pair();
    const before = await logText(f.env);
    const places = addressLook(new Map([[A, unknown]]));
    assert.deepEqual(
      await f.store.rows(f.dataset, places),
      await f.store.rows(f.dataset),
    );
    assert.deepEqual(explicitMembers(f.port.members(f.dataset, places)), [
      { paper: B, always: false },
    ]);
    assert.deepEqual(
      (await f.port.papers(f.dataset, undefined, places)).map(
        ({ paper }) => paper,
      ),
      [B],
    );
    assert.equal(await logText(f.env), before);
  });

  it("keeps both addresses' unequal results on the survivor", async function () {
    const f = await pair({ b: laser("83", "Other experiment"), members: [A] });
    const before = await logText(f.env);
    const view = await f.store.paper(A, merged);
    assert.sameMembers(
      view.rows.map(({ object }) => object),
      [f.a.object, f.b.object],
    );
    assert.sameDeepMembers(
      view.rows.map(({ point }) => point),
      [f.a.point, f.b.point],
    );
    assert.deepEqual(await f.store.toLookAt(f.dataset, merged), [A]);
    assert.lengthOf(await f.store.papersOf(f.dataset, merged), 1);
    assert.equal(await logText(f.env), before);
  });

  it("keeps equal values with different names as two results", async function () {
    const f = await pair({ b: laser("102", "Other sample"), members: [A] });
    assert.sameMembers(
      (await f.store.paper(A, merged)).rows.map(({ object }) => object),
      [f.a.object, f.b.object],
    );
  });

  it("chooses corrected before read, then checked before corrected for one equal point", async function () {
    const f = await pair({ b: laser("0.102", "Before correction") });
    const other = structuredClone(f.b.point);
    other.name = f.a.point.name;
    other.values[power].value = num("0.102", "W");
    assert.equal(
      (await saveAt(f.store, B, f.b, (await f.store.paper(B)).state, other))
        .kind,
      "saved",
    );
    const correctedView = await f.store.paper(A, merged);
    assert.deepEqual(
      correctedView.rows.map(({ object }) => object),
      [f.b.object],
    );
    const unmerged = await f.store.paper(A);
    assert.equal(
      (
        await f.store.check({
          paper: A,
          state: unmerged.state,
          object: f.a.object,
        })
      ).kind,
      "saved",
    );
    const checkedView = await f.store.paper(A, merged);
    assert.deepEqual(
      checkedView.rows.map(({ object, state }) => ({ object, state })),
      [{ object: f.a.object, state: "checked" }],
    );
  });

  for (const action of ["correct", "remove", "check"] as const) {
    it(`${action}s a shown equal pair and keeps its original point identities after undo`, async function () {
      const first = laser();
      const second = laser();
      const measurement = held("8", "ns");
      first.values[duration] = measurement;
      second.values[duration] = {
        ...measurement,
        place: { ...measurement.place!, source: "figure" },
      };
      const f = await pair({ a: first, b: second, extract: [power, duration] });
      // A is the preferred corrected row. B retains its separate unchecked source.
      const a = await f.store.paper(A);
      const temporarily = corrected(f.a, "111");
      assert.equal(
        (await saveAt(f.store, A, f.a, a.state, temporarily)).kind,
        "saved",
      );
      const updated = await f.store.paper(A);
      assert.equal(
        (await saveAt(f.store, A, updated.rows[0], updated.state, f.a.point))
          .kind,
        "saved",
      );
      if (action === "correct") {
        const check = await f.store.paper(A);
        assert.equal(
          (
            await f.store.check({
              paper: A,
              state: check.state,
              object: f.a.object,
            })
          ).kind,
          "saved",
        );
      }
      // In the check case the preferred row was made at the address that went
      // away. A check confined to the survivor's own data cannot pass this case.
      const survivor = action === "check" ? B : A;
      const places =
        action === "check"
          ? addressLook(
              new Map([
                [B, here],
                [A, into(B)],
              ]),
            )
          : merged;
      const view = await f.store.paper(survivor, places);
      assert.deepEqual(
        view.rows.map(({ object }) => object),
        [f.a.object],
      );
      const shown = view.rows[0];
      const oldB = (await f.store.paper(B)).rows[0];
      assert.deepInclude(oldB.doubts, {
        field: duration,
        reason: "from-figure",
      });
      const before = (await acts(f.env)).length;
      const answer =
        action === "check"
          ? await f.store.check(
              { paper: survivor, object: shown.object, state: view.state },
              () => places,
            )
          : await saveAt(
              f.store,
              A,
              shown,
              view.state,
              action === "remove" ? "removed" : corrected(shown, "116"),
              () => merged,
            );
      assert.equal(answer.kind, "saved");
      const log = await acts(f.env);
      assert.lengthOf(log, before + 1);
      assert.sameMembers(
        log.at(-1)!.entries.map(({ object }) => object),
        action === "check" ? [f.a.object] : [f.a.object, f.b.object],
      );
      const undone = await Promise.all([f.store.paper(A), f.store.paper(B)]);
      if (action === "remove") {
        assert.isEmpty(
          answer.view.rows,
          "a hidden equal row cannot replace the removed row",
        );
        for (const paper of undone) assert.isEmpty(paper.rows);
        return;
      }
      for (const [index, prior] of [shown, oldB].entries()) {
        const [row] = undone[index].rows;
        assert.equal(row.paper, prior.paper);
        assert.equal(row.object, prior.object);
        assert.deepEqual(row.doubts, prior.doubts);
        assert.equal(
          row.state,
          action === "check" && index === 0 ? "checked" : prior.state,
        );
        for (const field of Object.keys(prior.point.values)) {
          const original = prior.point.values[field];
          assert.deepEqual(row.point.values[field].place, original.place);
          assert.deepEqual(
            row.point.values[field].value,
            action === "correct" && field === power
              ? num("116", "mW")
              : original.value,
          );
        }
      }
    });
  }

  for (const [label, members] of [
    ["in and in", [A, B]],
    ["in and out", [B]],
    ["out and out", []],
  ] as const) {
    it(`projects membership ${label}`, async function () {
      const f = await pair({ members: [...members] });
      const before = await logText(f.env);
      const expected = members.length ? [{ paper: A, always: false }] : [];
      assert.deepEqual(
        explicitMembers(await f.store.papersOf(f.dataset, merged)),
        expected,
      );
      assert.deepEqual(
        explicitMembers(f.port.members(f.dataset, merged)),
        expected,
      );
      assert.equal(await logText(f.env), before);
    });
  }

  it("excludes a checked equal result before choosing the dataset representative", async function () {
    const f = await pair();
    const view = await f.store.paper(A);
    assert.equal(
      (await f.store.check({ paper: A, state: view.state, object: f.a.object }))
        .kind,
      "saved",
    );
    await f.store.setMembers(f.dataset, [
      { of: f.a.object, body: { state: "out" } },
    ]);
    const before = await logText(f.env);
    const paper = await f.store.paper(A, merged);
    assert.deepEqual(
      paper.rows.map(({ object, state }) => ({ object, state })),
      [{ object: f.a.object, state: "checked" }],
    );
    const dataset = await f.store.rows(f.dataset, merged);
    assert.deepEqual(
      dataset.rows.map(({ object }) => object),
      [f.b.object],
    );
    const [listed] = await f.port.papers(
      f.dataset,
      new Map([[A, [PDF, PDF2]]]),
      merged,
    );
    assert.deepEqual(
      listed.rows.map(({ object }) => object),
      [f.b.object],
    );
    assert.deepEqual(
      (await f.store.membership(f.dataset, merged)).out.points.map(
        ({ object }) => object,
      ),
      [f.a.object],
    );
    const separate = addressLook(
      new Map([
        [A, here],
        [B, here],
      ]),
    );
    assert.deepEqual(
      (await f.store.rows(f.dataset, separate)).rows.map(
        ({ object, paper }) => ({ object, paper }),
      ),
      [{ object: f.b.object, paper: B }],
    );
    assert.deepEqual(
      (await f.store.membership(f.dataset, separate)).out.points.map(
        ({ object, paper }) => ({ object, paper }),
      ),
      [{ object: f.a.object, paper: A }],
    );
    assert.equal(await logText(f.env), before);
  });

  it("records merged take-out for every address without changing another dataset", async function () {
    const f = await pair();
    const third = "users/7/items/EEEE5555";
    const other = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Other dataset",
    });
    await f.store.setMembers(other, [{ of: third, body: { state: "in" } }]);
    await f.store.setMembers(f.dataset, [
      { of: B, body: { state: "undecided" } },
    ]);
    const membersPlaces = new Map(merged.places);
    membersPlaces.set(third, into(A));
    const places = addressLook(membersPlaces);
    const seen = await f.store.membership(f.dataset, places);
    assert.deepEqual(explicitMembers(seen.papers), [
      { paper: A, always: false },
    ]);
    const before = (await acts(f.env)).length;
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [{ of: A, body: { state: "out" }, shown: seen.papers[0].shown }],
        seen.state,
        undefined,
        () => places,
      ),
      "saved",
    );
    const appended = (await acts(f.env)).slice(before);
    assert.lengthOf(appended, 1);
    assert.sameDeepMembers(
      appended[0].entries.map(({ kind, object, body }) => ({
        kind,
        object,
        body,
      })),
      [
        { kind: "member", object: `${f.dataset} ${A}`, body: { state: "out" } },
        { kind: "member", object: `${f.dataset} ${B}`, body: { state: "out" } },
        {
          kind: "member",
          object: `${f.dataset} ${third}`,
          body: { state: "out" },
        },
      ],
    );
    assert.isEmpty(await f.store.papersOf(f.dataset));
    assert.deepEqual(explicitMembers(await f.store.papersOf(other)), [
      { paper: third, always: false },
    ]);
  });

  it("keeps a result excluded from its dataset after merge, take-out and undo", async function () {
    const f = await pair({ b: laser("83", "Other experiment") });
    await f.store.setMembers(f.dataset, [
      { of: f.b.object, body: { state: "out" } },
    ]);
    const membership = await f.store.membership(f.dataset, merged);
    assert.deepEqual(
      membership.out.points.map(({ object }) => object),
      [f.b.object],
    );
    assert.deepEqual(
      (await f.store.rows(f.dataset, merged)).rows.map(({ object }) => object),
      [f.a.object],
    );
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [{ of: A, body: { state: "out" }, shown: membership.papers[0].shown }],
        membership.state,
        undefined,
        () => merged,
      ),
      "saved",
    );
    assert.isEmpty(
      await f.store.papersOf(f.dataset),
      "undo cannot resurrect either membership",
    );
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "in" } }]);
    assert.isEmpty((await f.store.rows(f.dataset)).rows);
    assert.deepEqual(
      (await f.store.membership(f.dataset)).out.points.map(
        ({ object }) => object,
      ),
      [f.b.object],
    );
  });

  for (const change of ["merge", "undo", "trash"] as const) {
    it(`rejects a save drawn before ${change} without writing`, async function () {
      const f = await pair({ b: laser("83", "Other experiment") });
      const seen = await f.store.paper(
        A,
        change === "undo" ? merged : undefined,
      );
      const before = await logText(f.env);
      const after: PaperLook =
        change === "merge"
          ? merged
          : change === "trash"
            ? addressLook(new Map([[A, gone]]))
            : addressLook(new Map());
      const row = seen.rows.find(({ object }) => object === f.a.object)!;
      const reply = await saveAt(
        f.store,
        A,
        row,
        seen.state,
        corrected(row, "116"),
        () => after,
      );
      assert.equal(reply.kind, "changed");
      assert.equal(await logText(f.env), before);
    });
  }

  for (const action of ["saveResult", "check", "setMembers"] as const) {
    for (const shownAs of ["merged", "unmerged"] as const) {
      it(`${action} of an ${shownAs} view ${shownAs === "merged" ? "returns changed" : "saves"} when the act gets no answer`, async function () {
        const f = await pair({ b: laser("83", "Other experiment") });
        const places =
          shownAs === "merged"
            ? merged
            : addressLook(
                new Map([
                  [A, here],
                  [B, here],
                ]),
              );
        const paper = await f.store.paper(A, places);
        const members = await f.store.membership(f.dataset, places);
        const row = paper.rows.find(({ object }) => object === f.a.object)!;
        const before = await logText(f.env);
        const priorActs = (await acts(f.env)).length;
        let looked = false;
        const noAnswer: PaperLooks = (addresses) => {
          looked = true;
          return addressLook(new Map(addresses.map((path) => [path, unknown])));
        };
        const answer =
          action === "setMembers"
            ? await f.store.setMembers(
                f.dataset,
                [
                  {
                    of: A,
                    body: { state: "out" },
                    shown: members.papers[0].shown,
                  },
                ],
                members.state,
                undefined,
                noAnswer,
              )
            : action === "check"
              ? (
                  await f.store.check(
                    { paper: A, object: row.object, state: paper.state },
                    noAnswer,
                  )
                ).kind
              : (
                  await saveAt(
                    f.store,
                    A,
                    row,
                    paper.state,
                    corrected(row, "116"),
                    noAnswer,
                  )
                ).kind;
        assert.equal(answer, shownAs === "merged" ? "changed" : "saved");
        assert.isTrue(looked);
        if (shownAs === "merged") {
          assert.equal(await logText(f.env), before);
        } else {
          const committed = (await acts(f.env)).slice(priorActs);
          assert.lengthOf(committed, 1);
          assert.deepEqual(
            committed[0].entries.map(({ object }) => object),
            [action === "setMembers" ? `${f.dataset} ${A}` : row.object],
          );
          if (action === "setMembers") {
            assert.deepEqual((await f.store.membership(f.dataset)).out.papers, [
              A,
            ]);
          } else {
            const [updated] = (await f.store.paper(A)).rows;
            if (action === "check") assert.equal(updated.state, "checked");
            else
              assert.deepEqual(
                updated.point.values[power].value,
                num("116", "mW"),
              );
          }
        }
      });
    }
  }
});
