import { assert } from "chai";
import {
  missingOf,
  type PdfFile,
  type ReadingBody,
  type ReadingPort,
  type Source,
} from "../src/modules/paperData/contract";
import {
  A,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  logText,
  open,
  putDatabase,
  resultEntry,
} from "./paperDataFixtures";
import {
  absent,
  current,
  duration,
  energy,
  held,
  input,
  laser,
  medium,
  mode,
  power,
  save,
  setup,
  taken,
  target,
} from "./paperC1Fixtures";

const supplement = { ...PDF2, version: "published" } satisfies Source;
const original = { ...PDF, version: "preprint" } satisfies Source;
const source = (file: Source): PdfFile => ({ key: file.key, md5: file.md5 });
const fresh = (file = supplement, seen = [PDF, source(file)]) =>
  input("", {
    run: "new PDF",
    points: [laser("38", "New reading")],
    sources: [file],
    seen,
  });

/** Author-made pages and inventory stand in for the service's live look. */
function inventory(pdfs: PdfFile[], sources = pdfs) {
  const now = current();
  return {
    ...now,
    pdfs,
    pages: sources.map(({ key, md5 }) => ({
      ...now.pages[0],
      pdf: { key, md5 },
    })),
  };
}

async function status(port: ReadingPort, dataset: string, pdfs: PdfFile[]) {
  const papers = await port.papers(dataset, new Map([[A, pdfs]]));
  return papers.find(({ paper }) => paper === A)!;
}

async function firstReading(
  f: Awaited<ReturnType<typeof setup>>,
  sources: Source[] = [original],
  pdfs = [PDF],
) {
  return taken(
    await f.port.submit(
      input(f.dataset, { points: [laser()], sources, seen: pdfs }),
      inventory(pdfs, sources),
    ),
  ).readings[0];
}

async function readingBodies(f: Awaited<ReturnType<typeof setup>>) {
  return (await acts(f.env))
    .at(-1)!
    .entries.filter(({ kind }) => kind === "reading")
    .map(({ body }) => body as ReadingBody);
}

function newPoint(name = "New reading") {
  const point = laser("38", name);
  for (const value of Object.values(point.values))
    if (value.place) value.place.pdf = PDF2;
  return point;
}

describe("Paper items: inventory and whole readings", function () {
  this.timeout(35_000);

  afterEach(cleanup);

  for (const scenario of ["arrived", "disappeared", "changed"] as const)
    it(`refuses stale inventory when a file ${scenario} between list and submit`, async function () {
      const f = await setup();
      const seen = scenario === "disappeared" ? [PDF, PDF2] : [PDF];
      const pdfs =
        scenario === "arrived"
          ? [PDF, PDF2]
          : scenario === "changed"
            ? [{ ...PDF, md5: PDF2.md5 }]
            : [PDF];
      assert.equal((await status(f.port, f.dataset, seen)).state, "to-read");
      const before = await logText(f.env);
      const answer = await f.port.submit(
        input(f.dataset, { seen, points: [laser("999")] }),
        inventory(pdfs, [PDF]),
      );
      assert.deepEqual(answer, {
        kind: "refused",
        faults: [{ point: null, field: null, reason: "other-pdfs" }],
      });
      assert.equal(await logText(f.env), before);
    });

  it("records both PDFs before the first reading, even if only the published version is a source", async function () {
    const f = await setup();
    const seen = [PDF, PDF2];
    assert.equal((await status(f.port, f.dataset, [])).state, "no-pdf");
    assert.equal((await status(f.port, f.dataset, seen)).state, "to-read");
    await firstReading(f, [{ ...PDF, version: "published" }], seen);
    assert.deepInclude((await readingBodies(f))[0], {
      seen,
      sources: [{ ...PDF, version: "published" }],
    });
    const alias = { ...PDF2, key: "NEWKEY22" };
    for (const local of [seen, [PDF], [PDF, alias]])
      assert.equal((await status(f.port, f.dataset, local)).state, "read");
    assert.equal((await status(f.port, f.dataset, [])).state, "no-pdf");
    assert.equal(
      (await status(f.port, f.dataset, [PDF, { ...PDF2, md5: "c".repeat(32) }]))
        .state,
      "to-read",
    );
    await close(f.store);
    await putDatabase(f.env);
    const remote = (await open(f.env)).readings("Codex");
    assert.equal((await status(remote, f.dataset, [PDF])).state, "read");
    assert.equal((await status(remote, f.dataset, [PDF, alias])).state, "read");
  });

  it("asks once again for a legacy reading that never recorded an inventory", async function () {
    const f = await setup();
    const body: ReadingBody = {
      paper: A,
      snapshot: SNAPSHOT,
      point: laser(),
      doubts: [],
      enters: true,
      run: "old reading",
      guide: "1",
    };
    const legacy = {
      ...resultEntry(body),
      kind: "reading",
      by: { kind: "client", client: "Claude" },
    };
    const number = (await acts(f.env)).at(-1)!.number + 1;
    await close(f.store);
    await append(f.env, { number, entries: [legacy] });
    const store = await open(f.env);
    const port = store.readings("Claude");
    const before = await status(port, f.dataset, [PDF]);
    assert.equal(before.state, "to-read");
    assert.equal(before.rows[0].entry, legacy.id);
    const request = input(f.dataset, {
      run: "first inventory",
      points: [laser("38")],
    });
    assert.isFalse(taken(await port.submit(request, current())).waits);
    assert.deepEqual((await readingBodies(f))[0].replaces, [legacy.id]);
    assert.equal((await status(port, f.dataset, [PDF])).state, "read");
  });

  it("treats a source-less answer for an unreadable file as seen and doubtful", async function () {
    const f = await setup();
    const answer = taken(
      await f.port.submit(
        input(f.dataset, { sources: [] }),
        inventory([PDF], []),
      ),
    );
    assert.deepEqual(answer.readings[0].doubts, [
      { field: null, reason: "unread-pages" },
    ]);
    assert.deepInclude((await readingBodies(f))[0], {
      seen: [PDF],
      sources: [],
    });
    assert.equal((await status(f.port, f.dataset, [PDF])).state, "doubtful");
  });

  it("refuses invalid sources before writing or crediting the inventory", async function () {
    const f = await setup();
    const seen = [PDF, PDF2];
    const foreign = {
      key: "FOREIGN1",
      md5: "f".repeat(32),
      version: "published",
    } as const;
    const before = await logText(f.env);
    const stale = { ...PDF, md5: "a".repeat(32) };
    const staleReading = laser();
    for (const value of Object.values(staleReading.values))
      if (value.place) value.place.pdf = stale;
    const staleSource = await f.port.submit(
      input(f.dataset, {
        points: [staleReading],
        sources: [{ ...stale, version: "published" }],
        seen,
      }),
      inventory(seen, [PDF]),
    );
    if (staleSource.kind !== "refused")
      assert.fail("Expected the stale source to be refused");
    assert.include(
      staleSource.faults.map(({ reason }) => reason),
      "other-pdfs",
    );
    assert.equal(await logText(f.env), before);
    for (const sources of [
      [supplement],
      [],
      [foreign],
      [{ ...original, version: "proof" } as unknown as Source],
    ]) {
      const answer = await f.port.submit(
        input(f.dataset, { points: [laser()], sources, seen }),
        inventory(seen, [PDF]),
      );
      assert.equal(answer.kind, "refused");
      assert.equal(await logText(f.env), before);
      assert.equal((await status(f.port, f.dataset, seen)).state, "to-read");
    }
    assert.equal((await firstReading(f, [original], seen)).doubts.length, 0);
  });

  for (const [oldCount, newCount] of [
    [2, 1],
    [1, 2],
  ] as const)
    it(`replaces ${oldCount} results with ${newCount} after a new PDF, across datasets and rebuild`, async function () {
      const f = await setup();
      const b = await f.store.saveDataset(null, {
        ...DATASET,
        name: "Other data",
        extract: [power, energy],
      });
      await f.store.setMembers(b, [{ of: A, body: { state: "in" } }]);
      const old = taken(
        await f.port.submit(
          input(f.dataset, {
            points: Array.from({ length: oldCount }, (_, i) =>
              laser(i ? "38" : "102", `Old ${i}`),
            ),
          }),
          current(),
        ),
      ).readings;
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        extract: [power, duration],
      });
      const addition = taken(
        await f.port.submit(
          input(f.dataset, {
            run: "add duration",
            additions: [
              {
                result: old[0].object,
                values: { [duration]: held("8", "ns") },
              },
            ],
          }),
          current(),
        ),
      ).additions[0].entry;
      await f.store.saveDataset(f.dataset, DATASET);
      const before = (await f.store.paper(A)).rows;
      assert.include(before[0].added, duration);
      const pdfs = [PDF, PDF2];
      assert.equal((await status(f.port, f.dataset, pdfs)).state, "to-read");
      assert.deepEqual((await status(f.port, f.dataset, pdfs)).rows, before);
      const request = {
        ...fresh(),
        dataset: f.dataset,
        points: Array.from({ length: newCount }, (_, i) =>
          newPoint(`New ${i}`),
        ),
      };
      const now = inventory(pdfs, [PDF2]);
      const answer = taken(await f.port.submit(request, now));
      assert.isFalse(answer.waits);
      const bodies = await readingBodies(f);
      assert.isTrue(bodies.every(({ enters }) => enters));
      assert.sameMembers(
        [...new Set(bodies.flatMap(({ replaces }) => replaces ?? []))],
        old.map(({ entry }) => entry),
      );
      const check = async (store: typeof f.store) => {
        const client = store.readings("Codex");
        const rowsA = (await status(client, f.dataset, pdfs)).rows;
        const shownB = await status(client, b, pdfs);
        assert.sameMembers(
          rowsA.map(({ object }) => object),
          answer.readings.map(({ object }) => object),
        );
        assert.deepEqual(shownB.rows, rowsA);
        assert.equal(shownB.state, "to-complete");
        assert.isTrue(
          rowsA.every((row) => !Object.hasOwn(row.known, duration)),
        );
        assert.deepEqual(missingOf(shownB.rows[0], [energy]), [energy]);
        const log = await logText(f.env);
        assert.include(log, addition);
        assert.deepEqual(
          await store.readings("Claude").submit(request, now),
          answer,
        );
        assert.equal(await logText(f.env), log);
      };
      await check(f.store);
      await close(f.store);
      await putDatabase(f.env);
      await check(await open(f.env));
    });

  for (const withSource of [true, false])
    it(`keeps prior results and a waiting no-laser answer ${withSource ? "with" : "without"} a source through rebuild`, async function () {
      const f = await setup();
      const old = await firstReading(f);
      const priorRows = (await f.store.paper(A)).rows;
      const pdfs = [PDF, PDF2];
      const answer = taken(
        await f.port.submit(
          input(f.dataset, {
            run: "no laser result",
            sources: withSource ? [supplement] : [],
            seen: pdfs,
          }),
          inventory(pdfs, withSource ? [PDF2] : []),
        ),
      );
      assert.isTrue(answer.waits);
      const view = await f.store.paper(A);
      assert.deepEqual(
        view.rows.map(({ entry }) => entry),
        [old.entry],
      );
      assert.deepEqual(view.rows, priorRows);
      assert.deepEqual(
        view.waiting.map(({ entry }) => entry),
        [answer.readings[0].entry],
      );
      assert.isNull(view.nothing);
      assert.isEmpty((await readingBodies(f))[0].replaces ?? []);
      if (!withSource) {
        assert.deepEqual(answer.readings[0].doubts, [
          { field: null, reason: "unread-pages" },
        ]);
      }
      assert.notEqual((await status(f.port, f.dataset, pdfs)).state, "to-read");
      await close(f.store);
      await putDatabase(f.env);
      const rebuilt = await open(f.env);
      const replay = await rebuilt.paper(A);
      assert.deepEqual(replay.rows, priorRows);
      assert.deepEqual(replay.waiting, view.waiting);
      assert.isNull(replay.nothing);
      assert.notEqual(
        (await status(rebuilt.readings("Claude"), f.dataset, pdfs)).state,
        "to-read",
      );
    });

  it("serializes clients answering the same new PDF and rejects additions before and after replacement", async function () {
    const f = await setup();
    const old = await firstReading(f);
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      extract: [power, duration],
    });
    const pdfs = [PDF, PDF2];
    const now = inventory(pdfs, [PDF2]);
    const point = newPoint();
    point.values[duration] = absent;
    const whole = { ...fresh(), dataset: f.dataset, points: [point] };
    const add = {
      ...whole,
      run: "add against previous",
      additions: [
        { result: old.object, values: { [duration]: held("8", "ns", PDF2) } },
      ],
    };
    const before = await logText(f.env);
    for (const points of [[], [point]]) {
      const answer = await f.port.submit({ ...add, points }, now);
      assert.equal(answer.kind, "refused");
      if (answer.kind === "refused")
        assert.include(
          answer.faults.map(({ reason }) => reason),
          "read-again",
        );
    }
    assert.equal(await logText(f.env), before);
    const answers = await Promise.all(
      [f.port, f.store.readings("Codex")].map(async (port) =>
        taken(await port.submit(whole, now)),
      ),
    );
    assert.sameMembers(
      answers.map(({ waits }) => waits),
      [false, true],
    );
    const visible = (await f.store.paper(A)).rows;
    assert.deepEqual(
      visible.map(({ entry }) => entry),
      [answers.find(({ waits }) => !waits)!.readings[0].entry],
    );
    const log = await logText(f.env);
    const stale = await f.port.submit({ ...add, points: [] }, now);
    assert.deepEqual(stale, {
      kind: "refused",
      faults: [
        { point: null, addition: 0, field: null, reason: "no-such-result" },
      ],
    });
    assert.equal(await logText(f.env), log);
  });

  for (const protection of [
    "checked",
    "corrected",
    "emptied",
    "typed",
    "taken",
    "removed",
    "dismissed reading",
    "dismissed addition",
    "excluded",
  ] as const)
    it(`keeps ${protection} work when the item is read again`, async function () {
      const f = await setup();
      const old = await firstReading(f);
      const { view, row } = await target(f.store, old.object);
      if (protection === "checked")
        assert.equal(
          (
            await f.store.check({
              paper: A,
              object: old.object,
              state: view.state,
            })
          ).kind,
          "saved",
        );
      if (protection === "corrected")
        assert.equal(
          (
            await save(f.store, row, {
              ...row.point,
              values: { ...row.point.values, [power]: held("41", "mW") },
            })
          ).kind,
          "saved",
        );
      if (protection === "emptied") {
        const values = { ...row.point.values };
        delete values[power];
        assert.equal(
          (await save(f.store, row, { ...row.point, values })).kind,
          "saved",
        );
      }
      if (protection === "typed") {
        const point = laser("71", "By hand");
        for (const value of Object.values(point.values)) value.place = null;
        assert.equal(
          (
            await f.store.saveResult({
              paper: A,
              object: null,
              point,
              snapshot: SNAPSHOT,
              state: view.state,
            })
          ).kind,
          "saved",
        );
      }
      if (protection === "taken") {
        const point = laser("73", "Earlier waiting reading");
        const waiting = taken(
          await f.port.submit(
            input(f.dataset, { run: "waits", points: [point] }),
            current(),
          ),
        );
        assert.isTrue(waiting.waits);
        assert.equal(
          (
            await f.store.saveResult({
              paper: A,
              object: waiting.readings[0].object,
              point,
              snapshot: SNAPSHOT,
              state: (await f.store.paper(A)).state,
            })
          ).kind,
          "saved",
        );
      }
      if (protection === "removed")
        assert.equal((await save(f.store, row, "removed")).kind, "saved");
      if (protection === "dismissed reading")
        await f.store.dismiss([old.entry]);
      if (protection === "dismissed addition") {
        await f.store.saveDataset(f.dataset, {
          ...DATASET,
          extract: [power, duration],
        });
        const result = taken(
          await f.port.submit(
            input(f.dataset, {
              run: "duration",
              additions: [
                { result: old.object, values: { [duration]: held("8", "ns") } },
              ],
            }),
            current(),
          ),
        );
        await f.store.dismiss([result.additions[0].entry]);
        await f.store.saveDataset(f.dataset, DATASET);
      }
      if (protection === "excluded")
        await f.store.setMembers(f.dataset, [
          { of: old.object, body: { state: "out" } },
        ]);
      const before = async () =>
        JSON.stringify({
          rows: (await f.store.paper(A)).rows,
          shown: (await f.store.rows(f.dataset)).rows,
          out: (await f.store.membership(f.dataset)).out,
          history: await f.store.history(old.object),
        });
      const recorded = await before();
      const pdfs = [PDF, PDF2];
      const result = taken(
        await f.port.submit(
          { ...fresh(), dataset: f.dataset, points: [newPoint()] },
          inventory(pdfs, [PDF2]),
        ),
      );
      assert.isTrue(result.waits);
      assert.equal(await before(), recorded);
      assert.isUndefined((await readingBodies(f))[0].replaces);
      assert.notEqual((await status(f.port, f.dataset, pdfs)).state, "to-read");
      await f.store.dismiss(result.readings.map(({ entry }) => entry));
      assert.equal(await before(), recorded);
      assert.notEqual((await status(f.port, f.dataset, pdfs)).state, "to-read");
    });

  it("labels values from their own source and keeps the preprint label through a correction", async function () {
    const f = await setup([power, duration]);
    const point = laser();
    point.values[duration] = held("8", "ns", PDF2);
    const seen = [PDF, PDF2];
    const answer = taken(
      await f.port.submit(
        input(f.dataset, {
          points: [point],
          sources: [original, supplement],
          seen,
        }),
        inventory(seen),
      ),
    );
    const object = answer.readings[0].object;
    const { row } = await target(f.store, object);
    const versions = {
      [power]: "preprint",
      [mode]: "preprint",
      [medium]: "preprint",
      [duration]: "published",
    } as const;
    assert.deepEqual(row.versions, versions);
    assert.equal(
      (
        await save(f.store, row, {
          ...point,
          values: { ...point.values, [power]: held("40", "mW") },
        })
      ).kind,
      "saved",
    );
    assert.deepEqual((await target(f.store, object)).row.versions, versions);
  });
});
