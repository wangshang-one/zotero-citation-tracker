import { assert } from "chai";
import {
  ENTRY_FORMAT,
  type PdfFile,
  type ReadingBody,
} from "../src/modules/paperData/contract";
import {
  current,
  duration,
  energy,
  held,
  input,
  laser,
  power,
  save,
  setup,
  taken,
} from "./paperC1Fixtures";
import {
  A,
  ACT_STEPS,
  B,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  acts,
  append,
  capture,
  cleanup,
  close,
  logText,
  open,
  putDatabase,
  resultEntry,
} from "./paperDataFixtures";

const third = { key: "THIRDPDF", md5: "c".repeat(32) };

function reading(
  dataset: string,
  pdf: PdfFile,
  seen: PdfFile[],
  run: string,
  numbers = ["38"],
) {
  const points = numbers.map((number, index) => {
    const point = laser(number, `${run} ${index + 1}`);
    for (const value of Object.values(point.values))
      if (value.place) value.place.pdf = pdf;
    return point;
  });
  const submission = input(dataset, {
    run,
    points,
    seen,
    sources: [{ ...pdf, version: "published" }],
  });
  const now = current();
  now.pdfs = seen;
  now.pages[0].pdf = pdf;
  return { submission, now };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

async function submit(
  f: Fixture,
  pdf: PdfFile,
  seen: PdfFile[],
  run: string,
  numbers?: string[],
) {
  const { submission, now } = reading(f.dataset, pdf, seen, run, numbers);
  return taken(await f.port.submit(submission, now));
}

async function replacements(env: Fixture["env"]) {
  const act = (await acts(env)).at(-1)!;
  return [
    ...new Set(
      act.entries.flatMap((entry) =>
        entry.kind === "reading"
          ? ((entry.body as ReadingBody).replaces ?? [])
          : [],
      ),
    ),
  ];
}

async function rebuild(f: Fixture) {
  await close(f.store);
  await putDatabase(f.env);
  return open(f.env);
}

describe("Paper items: named replacement and recovery", function () {
  this.timeout(35_000);

  afterEach(cleanup);

  it("leaves an unnamed reading waiting through replacement and rebuild, and lets the user take it", async function () {
    const f = await setup();
    const prior = await submit(f, PDF, [PDF], "original", ["102"]);
    const later = await submit(f, PDF, [PDF], "waiting experiment", ["51"]);
    assert.isTrue(later.waits);
    const [waiting] = (await f.store.paper(A)).waiting;
    assert.equal(waiting.entry, later.readings[0].entry);

    const next = await submit(f, PDF2, [PDF, PDF2], "new PDF");
    assert.isFalse(next.waits);
    assert.deepEqual(await replacements(f.env), [prior.readings[0].entry]);
    assert.deepEqual((await f.store.paper(A)).waiting, [waiting]);

    const reopened = await rebuild(f);
    const view = await reopened.paper(A);
    assert.deepEqual(view.waiting, [waiting]);
    assert.deepEqual(
      view.rows.map(({ entry }) => entry),
      [next.readings[0].entry],
    );
    assert.equal(
      (
        await reopened.saveResult({
          paper: A,
          object: waiting.object,
          state: view.state,
          snapshot: SNAPSHOT,
          point: waiting.body.point!,
        })
      ).kind,
      "saved",
    );
    const takenView = await reopened.paper(A);
    assert.isEmpty(takenView.waiting);
    assert.sameMembers(
      takenView.rows.map(({ object }) => object),
      [next.readings[0].object, waiting.object],
    );
  });

  it("replays an authored replacement edge and leaves an unnamed entered reading in the chart", async function () {
    const f = await setup();
    const initial = await submit(f, PDF, [PDF], "original batch", [
      "102",
      "52",
    ]);
    const [named, untouched] = initial.readings;
    const old = (await f.store.paper(A)).rows.find(
      ({ entry }) => entry === untouched.entry,
    )!;
    const { submission } = reading(
      f.dataset,
      PDF2,
      [PDF, PDF2],
      "authored partial replacement",
    );
    // Author-made synchronized log: deliberately name only one entered reading.
    const body: ReadingBody = {
      paper: A,
      snapshot: SNAPSHOT,
      point: submission.points[0],
      doubts: [],
      enters: true,
      run: submission.run,
      guide: submission.guide,
      sources: submission.sources,
      seen: submission.seen,
      asked: ["operation-mode", "gain-medium", power],
      replaces: [named.entry],
    };
    const entry = {
      ...resultEntry(body),
      kind: "reading",
      dataset: f.dataset,
      by: { kind: "client", client: "Claude" },
    };
    const number = (await acts(f.env)).at(-1)!.number + 1;
    await close(f.store);
    await append(f.env, { number, entries: [entry] });
    const verify = async (store: Fixture["store"]) => {
      const { rows } = await store.rows(f.dataset);
      assert.sameMembers(
        rows.map(({ entry }) => entry),
        [entry.id, untouched.entry],
      );
      assert.deepEqual(
        rows.find(({ entry }) => entry === untouched.entry),
        old,
      );
    };
    const reopened = await open(f.env);
    await verify(reopened);
    await close(reopened);
    await putDatabase(f.env);
    await verify(await open(f.env));
  });

  for (const problem of ["newer format", "two bodies"] as const)
    it(`keeps the chart and queues a reread when the log's ${problem} could encode a user decision`, async function () {
      const f = await setup();
      await submit(f, PDF, [PDF], "charted reading", ["102"]);
      const chartRows = (await f.store.rows(f.dataset)).rows;
      assert.lengthOf(chartRows, 1);
      const last = (await acts(f.env)).at(-1)!.number;
      const body = {
        paper: A,
        snapshot: SNAPSHOT,
        point: laser("51", "Unclear user decision"),
        checked: true,
        doubts: [],
        readings: [],
      };
      // Author-made log: the uncertain act concerns a separate object from the chart row.
      const original = resultEntry({ ...body, paper: B });
      const unclear =
        problem === "newer format"
          ? { ...resultEntry(body), format: ENTRY_FORMAT + 1 }
          : { ...original, body };
      await close(f.store);
      if (problem === "two bodies")
        await append(f.env, { number: last + 1, entries: [original] });
      await append(f.env, {
        number: last + (problem === "two bodies" ? 2 : 1),
        entries: [unclear],
      });

      const store = await open(f.env);
      const { submission, now } = reading(
        f.dataset,
        PDF2,
        [PDF, PDF2],
        "new PDF of an unclear paper",
      );
      const receipt = taken(
        await store.readings("Claude").submit(submission, now),
      );
      assert.isTrue(receipt.waits);
      assert.deepEqual(await replacements(f.env), []);
      const verify = async (current: Fixture["store"]) => {
        const view = await current.paper(A);
        assert.include(view.locked, unclear.object);
        assert.deepEqual(
          view.waiting.map(({ entry }) => entry),
          [receipt.readings[0].entry],
        );
        assert.include(await current.toLookAt(f.dataset), A);
        assert.deepEqual((await current.rows(f.dataset)).rows, chartRows);
      };
      await verify(store);
      await close(store);
      await putDatabase(f.env);
      await verify(await open(f.env));
    });

  for (const byRun of [false, true])
    it(`restores the replaced reading and its surviving additions after dismissal ${byRun ? "by run" : "by entry"}`, async function () {
      const f = await setup();
      const [prior] = (await submit(f, PDF, [PDF], "original", ["102"]))
        .readings;
      const additions = [];
      for (const [field, value] of [
        [duration, held("8", "ns")],
        [energy, held("7", "nJ")],
      ] as const) {
        await f.store.saveDataset(f.dataset, {
          ...DATASET,
          extract: [power, field],
        });
        const answer = taken(
          await f.port.submit(
            input(f.dataset, {
              run: field,
              additions: [{ result: prior.object, values: { [field]: value } }],
            }),
            current(),
          ),
        );
        additions.push(answer.additions[0].entry);
      }
      await f.store.saveDataset(f.dataset, DATASET);
      const newRun = "replacement run";
      const answer = await submit(
        f,
        PDF2,
        [PDF, PDF2],
        newRun,
        byRun ? ["38", "66"] : ["38"],
      );
      assert.isFalse(answer.waits);
      assert.sameMembers(
        (await f.store.paper(A)).rows.map(({ entry }) => entry),
        answer.readings.map(({ entry }) => entry),
      );
      assert.deepEqual(await replacements(f.env), [prior.entry]);
      await f.store.dismiss([additions[1]]);
      if (byRun) {
        const run = (await f.store.runs(f.dataset)).find(
          ({ run }) => run === newRun,
        )!;
        assert.sameMembers(
          run.readings,
          answer.readings.map(({ entry }) => entry),
        );
        await f.store.dismiss(run.readings);
      } else await f.store.dismiss([answer.readings[0].entry]);
      const verify = async (store: Fixture["store"]) => {
        const shown = await store.paper(A);
        assert.deepEqual(
          shown.rows.map(({ entry }) => entry),
          [prior.entry],
        );
        assert.deepEqual(shown.rows[0].added, [duration]);
        assert.deepEqual(shown.rows[0].point.values[duration], held("8", "ns"));
        assert.notProperty(shown.rows[0].point.values, energy);
        const [listed] = await store
          .readings("Codex")
          .papers(f.dataset, new Map([[A, [PDF, PDF2]]]));
        assert.equal(listed.state, "read");
      };
      await verify(f.store);
      await verify(await rebuild(f));
    });

  it("follows A's replacement edge through its dismissal until B is also dismissed", async function () {
    const f = await setup();
    const [p] = (await submit(f, PDF, [PDF], "P")).readings;
    const [a] = (await submit(f, PDF2, [PDF, PDF2], "A")).readings;
    assert.deepEqual(await replacements(f.env), [p.entry]);
    const [b] = (await submit(f, third, [PDF, PDF2, third], "B")).readings;
    assert.deepEqual(await replacements(f.env), [a.entry]);
    const visible = async (store: Fixture["store"]) =>
      (await store.paper(A)).rows.map(({ entry }) => entry);
    await f.store.dismiss([a.entry]);
    assert.deepEqual(await visible(f.store), [b.entry]);
    const reopened = await rebuild(f);
    assert.deepEqual(await visible(reopened), [b.entry]);
    await reopened.dismiss([b.entry]);
    assert.deepEqual(await visible(reopened), [p.entry]);
    await close(reopened);
    await putDatabase(f.env);
    assert.deepEqual(await visible(await open(f.env)), [p.entry]);
  });

  it("keeps the predecessor replaced until every reading in the replacement act is dismissed", async function () {
    const f = await setup();
    const [prior] = (await submit(f, PDF, [PDF], "original", ["102"])).readings;
    const batch = await submit(f, PDF2, [PDF, PDF2], "replacement batch", [
      "38",
      "66",
    ]);
    assert.isFalse(batch.waits);
    assert.deepEqual(await replacements(f.env), [prior.entry]);
    const [first, second] = batch.readings;
    const visible = async (store: Fixture["store"]) =>
      (await store.paper(A)).rows.map(({ entry }) => entry);

    assert.sameMembers(await visible(f.store), [first.entry, second.entry]);
    await f.store.dismiss([first.entry]);
    assert.deepEqual(await visible(f.store), [second.entry]);
    const reopened = await rebuild(f);
    assert.deepEqual(await visible(reopened), [second.entry]);

    await reopened.dismiss([second.entry]);
    assert.deepEqual(await visible(reopened), [prior.entry]);
    await close(reopened);
    await putDatabase(f.env);
    assert.deepEqual(await visible(await open(f.env)), [prior.entry]);
  });

  for (const action of ["check", "correct"] as const)
    for (const scope of ["reading", "run"] as const)
      it(`keeps a replacement after saving a ${action === "check" ? "check" : "correction"} followed by stale ${scope} dismissal`, async function () {
        const f = await setup();
        const [prior] = (await submit(f, PDF, [PDF], "original", ["102"]))
          .readings;
        const batch = await submit(
          f,
          PDF2,
          [PDF, PDF2],
          "replacement",
          scope === "run" ? ["38", "66"] : ["38"],
        );
        assert.isFalse(batch.waits);
        assert.deepEqual(await replacements(f.env), [prior.entry]);
        const [replacement, ...others] = batch.readings;
        const shown = await f.store.paper(A);
        assert.sameMembers(
          shown.rows.map(({ entry }) => entry),
          batch.readings.map(({ entry }) => entry),
        );
        const row = shown.rows.find(
          ({ entry }) => entry === replacement.entry,
        )!;
        const run = (await f.store.runs(f.dataset)).find(
          ({ run }) => run === "replacement",
        )!;
        assert.sameMembers(
          run.readings,
          batch.readings.map(({ entry }) => entry),
        );
        const shownDismissal = scope === "run" ? run.readings : [row.entry];

        const saved =
          action === "check"
            ? await f.store.check({
                paper: A,
                object: row.object,
                state: shown.state,
              })
            : await save(
                f.store,
                row,
                {
                  ...row.point,
                  values: {
                    ...row.point.values,
                    [power]: { ...held("39", "mW"), place: null },
                  },
                },
                shown.state,
              );
        assert.equal(saved.kind, "saved");
        const protectedRow = saved.view.rows.find(
          ({ object }) => object === row.object,
        )!;
        assert.notEqual(protectedRow.entry, replacement.entry);
        if (action === "check") assert.equal(protectedRow.state, "checked");
        else
          assert.deepEqual(
            protectedRow.point.values[power].value,
            held("39", "mW").value,
          );
        const before = (await acts(f.env)).length;
        await f.store.dismiss(shownDismissal);
        const dismissed = (await acts(f.env))
          .slice(before)
          .flatMap(({ entries }) =>
            entries.flatMap((entry) =>
              entry.kind === "dismiss"
                ? (entry.body as { readings: string[] }).readings
                : [],
            ),
          );
        const liveRows = (await f.store.paper(A)).rows;
        const rebuiltRows = (await (await rebuild(f)).paper(A)).rows;
        const outcome = (rows: typeof liveRows) => ({
          visible: rows.map(({ entry }) => entry),
          saved: rows.find(({ object }) => object === row.object),
        });
        const expected = { visible: [protectedRow.entry], saved: protectedRow };
        assert.deepEqual(
          {
            dismissed,
            live: outcome(liveRows),
            rebuilt: outcome(rebuiltRows),
          },
          {
            dismissed: others.map(({ entry }) => entry),
            live: expected,
            rebuilt: expected,
          },
          "stale dismissal must spare the saved replacement and keep its predecessor hidden",
        );
      });

  it("keeps the predecessor replaced when the user removes the replacement result", async function () {
    const f = await setup();
    const seen = [PDF, PDF2];
    const [prior] = (await submit(f, PDF, [PDF], "original", ["102"])).readings;
    const batch = await submit(f, PDF2, seen, "replacement");
    assert.isFalse(batch.waits);
    assert.deepEqual(await replacements(f.env), [prior.entry]);
    const {
      rows: [row],
      state,
    } = await f.store.paper(A);
    assert.equal(row.entry, batch.readings[0].entry);
    assert.equal((await save(f.store, row, "removed", state)).kind, "saved");

    const verify = async (store: Fixture["store"]) => {
      const [listed] = await store
        .readings("Claude")
        .papers(f.dataset, new Map([[A, seen]]));
      assert.notEqual(listed.state, "to-read");
      const view = await store.paper(A);
      assert.isEmpty(view.rows);
      assert.isEmpty(view.waiting);
    };
    await verify(f.store);
    const reopened = await rebuild(f);
    await verify(reopened);
    const { submission, now } = reading(
      f.dataset,
      PDF2,
      seen,
      "unsolicited later reading",
      ["66"],
    );
    const later = taken(
      await reopened.readings("Claude").submit(submission, now),
    );
    assert.isTrue(later.waits);
    const after = await reopened.paper(A);
    assert.isEmpty(after.rows);
    assert.deepEqual(
      after.waiting.map(({ entry }) => entry),
      [later.readings[0].entry],
    );
  });

  for (const hasResults of [false, true])
    it(`replaces an earlier no-laser answer with ${hasResults ? "new results" : "another sourced no-laser answer"}`, async function () {
      const f = await setup();
      const first = await submit(f, PDF, [PDF], "original empty", []);
      assert.isFalse(first.waits);
      assert.equal(
        (await f.store.paper(A)).nothing?.entry,
        first.readings[0].entry,
      );
      const next = await submit(
        f,
        PDF2,
        [PDF, PDF2],
        "new file",
        hasResults ? ["38"] : [],
      );
      assert.isFalse(next.waits);
      assert.deepEqual(await replacements(f.env), [first.readings[0].entry]);
      const view = await (await rebuild(f)).paper(A);
      if (hasResults) {
        assert.isNull(view.nothing);
        assert.deepEqual(
          view.rows.map(({ entry }) => entry),
          [next.readings[0].entry],
        );
      } else {
        assert.isEmpty(view.rows);
        assert.equal(view.nothing?.entry, next.readings[0].entry);
      }
    });

  it("credits a new unreadable PDF without replacing the earlier no-laser answer", async function () {
    const f = await setup();
    const prior = await submit(f, PDF, [PDF], "sourced no laser", []);
    assert.isFalse(prior.waits);
    const { nothing } = await f.store.paper(A);
    assert.equal(nothing?.entry, prior.readings[0].entry);
    const seen = [PDF, PDF2];
    const inventory = new Map([[A, seen]]);
    assert.equal(
      (await f.port.papers(f.dataset, inventory))[0].state,
      "to-read",
    );

    const answer = taken(
      await f.port.submit(
        input(f.dataset, { run: "unreadable new PDF", seen, sources: [] }),
        { ...current(), pdfs: seen, pages: [] },
      ),
    );
    assert.isTrue(answer.waits);
    assert.deepEqual(await replacements(f.env), []);
    const entry = (await acts(f.env)).at(-1)!.entries[0].body as ReadingBody;
    assert.deepEqual(entry.seen, seen);
    assert.deepEqual(entry.sources, []);
    assert.deepEqual(answer.readings[0].doubts, [
      { field: null, reason: "unread-pages" },
    ]);
    const view = await f.store.paper(A);
    assert.deepEqual(view.nothing, nothing);
    assert.deepEqual(
      view.waiting.map(({ entry }) => entry),
      [answer.readings[0].entry],
    );
    assert.notEqual(
      (await f.port.papers(f.dataset, inventory))[0].state,
      "to-read",
    );
  });

  it("leaves a reread waiting when the result is excluded only from another dataset", async function () {
    const f = await setup();
    const [prior] = (await submit(f, PDF, [PDF], "original")).readings;
    const other = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Other dataset",
    });
    await f.store.setMembers(other, [
      { of: A, body: { state: "in" } },
      { of: prior.object, body: { state: "out" } },
    ]);
    const exclusion = (await f.store.membership(other)).out;
    assert.deepEqual(
      exclusion.points.map(({ object }) => object),
      [prior.object],
    );
    const ret = await submit(f, PDF2, [PDF, PDF2], "new file");
    assert.isTrue(ret.waits);
    assert.isEmpty(await replacements(f.env));
    assert.deepEqual(
      (await f.store.rows(f.dataset)).rows.map(({ entry }) => entry),
      [prior.entry],
    );
    assert.isEmpty((await f.store.rows(other)).rows);
    assert.deepEqual((await f.store.membership(other)).out, exclusion);
  });

  for (const boundary of ACT_STEPS)
    it(`recovers a replacement and its exact predecessors after interruption at ${boundary}`, async function () {
      const f = await setup();
      const [prior] = (await submit(f, PDF, [PDF], "original", ["102"]))
        .readings;
      const [waiting] = (await submit(f, PDF, [PDF], "waiting", ["62"]))
        .readings;
      const before = await logText(f.env);
      const { submission, now } = reading(
        f.dataset,
        PDF2,
        [PDF, PDF2],
        "new file",
      );
      let receipt: Awaited<ReturnType<typeof submit>> | undefined;
      const interrupted = await capture(f.env, boundary, async () => {
        receipt = taken(await f.port.submit(submission, now));
        assert.isFalse(receipt.waits);
        assert.deepEqual(await replacements(f.env), [prior.entry]);
      });
      const logged = boundary !== "before-log";
      const expected = logged ? await logText(f.env) : before;
      assert.equal(await logText(interrupted), expected);
      const recovered = await open(interrupted);
      const visible = await recovered.paper(A);
      assert.deepEqual(
        visible.rows.map(({ entry }) => entry),
        [logged ? receipt!.readings[0].entry : prior.entry],
      );
      assert.deepEqual(
        visible.waiting.map(({ entry }) => entry),
        [waiting.entry],
      );
      if (logged) {
        assert.deepEqual(
          await recovered.readings("Claude").submit(submission, now),
          receipt,
        );
        assert.equal(await logText(interrupted), expected);
      }
    });
});
