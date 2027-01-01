import { assert } from "chai";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  acts,
  cleanup,
  logText,
} from "./paperDataFixtures";
import {
  absent,
  duration,
  held,
  input,
  laser,
  power,
  setup,
  taken,
} from "./paperC1Fixtures";
import {
  corrected,
  merged,
  pages,
  pair,
  saveAt,
  withPdf,
} from "./paperC1bFixtures";

const C = "users/7/items/EEEE5555";
const newPdf = { key: "DDDD5555", md5: "c".repeat(32) };
const addresses = () => merged;

describe("C1b PDF coverage and submissions over merged addresses", function () {
  this.timeout(12_000);

  afterEach(cleanup);

  it("refuses both exact results dismissed or removed under the merged predecessor without writing", async function () {
    const f = await setup([power], [A, B]);
    const points = [
      laser("102", "Dismissed point"),
      laser("119", "Removed point"),
    ];
    const accepted = taken(
      await f.port.submit(
        input(f.dataset, {
          paper: B,
          points: points.map((point) => withPdf(point, PDF2)),
          seen: [PDF2],
          sources: [{ ...PDF2, version: "published" }],
        }),
        pages(PDF2),
      ),
    );
    assert.isFalse(accepted.waits);
    assert.lengthOf(accepted.readings, 2);
    const [dismissed, removed] = accepted.readings;
    await f.store.dismiss([dismissed.entry]);
    const old = await f.store.paper(B);
    assert.deepEqual(
      old.rows.map(({ object }) => object),
      [removed.object],
    );
    assert.equal(
      (await saveAt(f.store, B, old.rows[0], old.state, "removed")).kind,
      "saved",
    );

    const before = await logText(f.env);
    const replay = input(f.dataset, {
      run: "same values on the survivor",
      points,
    });
    const answer = await f.port.submit(replay, {
      ...pages(PDF),
      places: addresses,
    });
    assert.deepEqual(answer, {
      kind: "refused",
      faults: [
        { point: 0, field: null, reason: "refused-by-user" },
        { point: 1, field: null, reason: "refused-by-user" },
      ],
    });
    assert.equal(await logText(f.env), before);
  });

  for (const oldAct of ["dismissed", "removed"] as const) {
    it(`keeps a similar submission waiting after a result was ${oldAct} under the merged predecessor`, async function () {
      const f = await setup([power], [A, B]);
      const accepted = taken(
        await f.port.submit(
          input(f.dataset, {
            paper: B,
            points: [withPdf(laser("102"), PDF2)],
            seen: [PDF2],
            sources: [{ ...PDF2, version: "published" }],
          }),
          pages(PDF2),
        ),
      );
      assert.isFalse(accepted.waits);
      const old = await f.store.paper(B);
      const [row] = old.rows;
      if (oldAct === "dismissed") await f.store.dismiss([row.entry]);
      else
        assert.equal(
          (await saveAt(f.store, B, row, old.state, "removed")).kind,
          "saved",
        );
      // A similar value is deliberately unequal. D12's exact-match refusal is a separate rule.
      const draft = input(f.dataset, {
        run: "similar result",
        points: [laser("103")],
      });
      const answer = taken(
        await f.port.submit(draft, { ...pages(PDF), places: addresses }),
      );
      assert.isTrue(answer.waits);
      const view = await f.store.paper(A, merged);
      assert.isEmpty(view.rows);
      assert.deepEqual(
        view.waiting.map(({ object }) => object),
        [answer.readings[0].object],
      );
      assert.isEmpty((await f.store.rows(f.dataset, merged)).rows);
    });
  }

  it("recognizes seen bytes of either address under another key", async function () {
    const f = await pair({ b: laser("83", "Other experiment") });
    const rekeyed = { ...PDF2, key: newPdf.key };
    const before = await logText(f.env);
    const [entry] = await f.port.papers(
      f.dataset,
      new Map([[A, [PDF, rekeyed]]]),
      merged,
    );
    assert.equal(entry.paper, A);
    assert.notEqual(entry.state, "to-read");
    assert.lengthOf(entry.rows, 2);
    assert.equal(await logText(f.env), before);
  });

  it("reads same text with new bytes once, replacing only named old readings while merged", async function () {
    const f = await pair({ b: laser("83", "Other experiment") });
    const pdfs = [PDF, PDF2, newPdf];
    const inventory = new Map([[A, pdfs]]);
    const now = { ...pages(...pdfs), places: addresses };
    const before = await logText(f.env);
    assert.lengthOf(
      (await f.store.paper(A, merged)).rows,
      2,
      "merge alone replaces nothing",
    );
    assert.equal(await logText(f.env), before);
    assert.equal(
      (await f.port.papers(f.dataset, inventory, merged))[0].state,
      "to-read",
    );
    const draft = input(f.dataset, {
      run: "new-bytes",
      seen: pdfs,
      sources: [{ ...newPdf, version: "published" }],
      points: [withPdf(laser("102", "Published"), newPdf)],
    });
    const accepted = taken(await f.port.submit(draft, now));
    assert.isFalse(accepted.waits);
    const written = (await acts(f.env)).at(-1)!.entries;
    assert.lengthOf(written, 1);
    assert.sameMembers((written[0].body as { replaces: string[] }).replaces, [
      f.a.entry,
      f.b.entry,
    ]);
    assert.deepEqual(
      (await f.store.paper(A, merged)).rows.map(({ object }) => object),
      [accepted.readings[0].object],
    );
    assert.notEqual(
      (await f.port.papers(f.dataset, inventory, merged))[0].state,
      "to-read",
    );
    const after = await logText(f.env);
    assert.deepEqual(await f.port.submit(draft, now), accepted);
    assert.equal(await logText(f.env), after);
    const reread = taken(
      await f.port.submit({ ...draft, run: "same bytes on another run" }, now),
    );
    assert.isTrue(reread.waits);
    assert.deepEqual(
      (await f.store.paper(A, merged)).rows.map(({ object }) => object),
      [accepted.readings[0].object],
    );
    assert.deepEqual((await f.store.paper(B)).rows, [f.b]);
    assert.isNotEmpty((await f.store.paper(A)).rows);
    await f.store.dismiss([written[0].id]);
    assert.sameMembers(
      (await f.store.paper(A, merged)).rows.map(({ object }) => object),
      [f.a.object, f.b.object],
    );
  });

  it("does not treat an arrival during a reading as seen, or a negative reading as a replacement for results", async function () {
    const f = await pair({ b: laser("83", "Other experiment") });
    const now = { ...pages(PDF, PDF2, newPdf), places: addresses };
    const before = await logText(f.env);
    const stale = await f.port.submit(
      input(f.dataset, { points: [laser()], seen: [PDF, PDF2] }),
      now,
    );
    assert.equal(stale.kind, "refused");
    if (stale.kind === "refused")
      assert.include(
        stale.faults.map(({ reason }) => reason),
        "other-pdfs",
      );
    assert.equal(await logText(f.env), before);
    const negative = taken(
      await f.port.submit(
        input(f.dataset, {
          run: "negative",
          seen: now.pdfs,
          sources: [{ ...newPdf, version: "published" }],
        }),
        now,
      ),
    );
    assert.isTrue(negative.waits);
    assert.sameMembers(
      (await f.store.paper(A, merged)).rows.map(({ object }) => object),
      [f.a.object, f.b.object],
    );
  });

  for (const paper of [A, B]) {
    for (const intervention of [
      "corrected",
      "checked",
      "emptied",
      "removed",
      "dismissed",
      "excluded",
    ] as const) {
      it(`keeps a reading anew waiting for ${intervention} data at ${paper}`, async function () {
        const f = await pair({ b: laser("83", "Other experiment") });
        const row = paper === A ? f.a : f.b;
        const view = await f.store.paper(paper);
        if (intervention === "checked") {
          assert.equal(
            (
              await f.store.check({
                paper,
                state: view.state,
                object: row.object,
              })
            ).kind,
            "saved",
          );
        } else if (intervention === "dismissed") {
          await f.store.dismiss([row.entry]);
        } else if (intervention === "excluded") {
          assert.equal(
            await f.store.setMembers(f.dataset, [
              { of: row.object, body: { state: "out" } },
            ]),
            "saved",
          );
        } else {
          const point = corrected(row, "112");
          if (intervention === "emptied") delete point.values[power];
          assert.equal(
            (
              await saveAt(
                f.store,
                paper,
                row,
                view.state,
                intervention === "removed" ? "removed" : point,
              )
            ).kind,
            "saved",
          );
        }
        const visible = (await f.store.paper(A, merged)).rows;
        assert.lengthOf(
          visible,
          intervention === "removed" || intervention === "dismissed" ? 1 : 2,
        );
        const now = { ...pages(PDF, PDF2, newPdf), places: addresses };
        const answer = taken(
          await f.port.submit(
            input(f.dataset, {
              run: "new despite user state",
              seen: now.pdfs,
              sources: [{ ...newPdf, version: "published" }],
              points: [withPdf(laser("38"), newPdf)],
            }),
            now,
          ),
        );
        assert.isTrue(answer.waits);
        assert.deepEqual((await f.store.paper(A, merged)).rows, visible);
      });
    }
  }

  it("adds a missing field at the original address and refuses an emptied or checked field", async function () {
    const f = await pair({ b: laser("83", "Other experiment") });
    const original = await f.store.paper(B);
    assert.equal(
      (
        await f.store.check({
          paper: B,
          state: original.state,
          object: f.b.object,
        })
      ).kind,
      "saved",
    );
    const checked = await f.store.paper(B);
    const emptied = structuredClone(checked.rows[0].point);
    delete emptied.values[power];
    assert.equal(
      (await saveAt(f.store, B, checked.rows[0], checked.state, emptied)).kind,
      "saved",
    );
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      extract: [power, duration],
    });
    const now = { ...pages(PDF, PDF2), places: addresses };
    const makeAddition = (
      field: string,
      value: typeof absent | ReturnType<typeof held>,
    ) =>
      input(f.dataset, {
        run: "add " + field,
        seen: now.pdfs,
        sources: [{ ...PDF2, version: "published" }],
        additions: [{ result: f.b.object, values: { [field]: value } }],
      });
    const before = await logText(f.env);
    for (const field of [power, "operation-mode"]) {
      const refused = await f.port.submit(makeAddition(field, absent), now);
      assert.equal(refused.kind, "refused");
      if (refused.kind === "refused")
        assert.include(
          refused.faults.map(({ reason }) => reason),
          "already-there",
        );
      assert.equal(await logText(f.env), before);
    }
    const mergedRow = (await f.store.paper(A, merged)).rows.find(
      ({ object }) => object === f.b.object,
    )!;
    assert.equal(mergedRow.known[power], "empty");
    assert.notProperty(
      mergedRow.known,
      duration,
      "not looked for is not reported",
    );
    const value = held("8", "ns", PDF2);
    taken(await f.port.submit(makeAddition(duration, value), now));
    const restored = (await f.store.paper(B)).rows[0];
    assert.deepEqual(restored.point.values[duration], value);
    assert.deepEqual(
      restored.added,
      [duration],
      "a filled value has not been checked",
    );
    assert.isTrue(restored.checkedBefore);
    assert.equal(restored.known[power], "empty");
    assert.notProperty(restored.point.values, power);
    assert.notProperty((await f.store.paper(A)).rows[0].point.values, duration);
  });

  it("decides DOI ownership over all addresses", async function () {
    const f = await setup([power], [A, B, C]);
    taken(
      await f.port.submit(
        input(f.dataset, { paper: B, points: [laser()] }),
        pages(PDF),
      ),
    );
    const before = await logText(f.env);
    assert.isFalse(await f.port.isDuplicate(A, [C], merged));
    assert.isTrue(await f.port.isDuplicate(C, [A], merged));
    const duplicate = await f.port.submit(
      input(f.dataset, { paper: C, points: [laser()] }),
      {
        ...pages(PDF),
        places: addresses,
        twins: [A],
      },
    );
    assert.equal(duplicate.kind, "refused");
    if (duplicate.kind === "refused")
      assert.include(
        duplicate.faults.map(({ reason }) => reason),
        "duplicate",
      );
    assert.equal(await logText(f.env), before);
  });

  it("does not count a submission to the survivor as first when the old address was read", async function () {
    const f = await setup([power], [A, B]);
    taken(
      await f.port.submit(
        input(f.dataset, { paper: B, points: [laser()] }),
        pages(PDF),
      ),
    );
    const later = taken(
      await f.port.submit(
        input(f.dataset, { run: "later on survivor", points: [laser("38")] }),
        {
          ...pages(PDF),
          places: addresses,
        },
      ),
    );
    assert.isTrue(later.waits);
    const view = await f.store.paper(A, merged);
    assert.lengthOf(view.rows, 1);
    assert.lengthOf(view.waiting, 1);
    assert.equal(view.waiting[0].body.paper, A);
  });
});
