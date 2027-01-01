import { assert } from "chai";
import {
  ENTRY_FORMAT,
  PaperInputError,
  type Doubt,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  acts,
  append,
  cleanup,
  close,
  environment,
  logText,
  now,
  num,
  open,
  point,
  prepared,
  rejection,
  resultEntry,
  savePoint,
  submission,
  submit,
  askFor,
  handwrittenReading,
  readingPoint,
  explicitMembers,
} from "./paperDataFixtures";
import { gate } from "./paperServiceFixtures";

const power = "output-power";

describe("Paper store: view contract", function () {
  this.timeout(60_000);

  afterEach(cleanup);

  it("includes a paper in To look at on the strength of a lock alone", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [row] = (await savePoint(store)).rows;
    assert.isEmpty(await store.toLookAt(dataset));
    const latest = (await acts(env)).at(-1)!;
    await close(store);
    const future = resultEntry(
      {
        paper: A,
        snapshot: row.snapshot,
        point: row.point,
        checked: true,
        doubts: [],
        readings: [],
      },
      row.object,
      [row.entry],
    );
    await append(env, {
      number: latest.number + 1,
      entries: [{ ...future, format: ENTRY_FORMAT + 1 }],
    });
    const reopened = await open(env);
    const view = await reopened.paper(A);
    assert.deepEqual(view.locked, [row.object]);
    assert.isEmpty(view.waiting);
    assert.isEmpty(view.conflicts);
    assert.isNull(view.nothing);
    assert.isFalse(view.rows.some(({ state }) => state === "doubtful"));
    assert.deepEqual(await reopened.toLookAt(dataset), [A]);
  });

  it("takes one before-or-after membership look and refuses a queued batch with the same old view", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const old = await store.membership(dataset);
    const count = (await acts(env)).length;
    const pause = gate();
    env.onStep = async (where) => {
      if (where === "before-log") await pause.hold();
    };
    const updating = store.setMembers(
      dataset,
      [
        { of: A, body: { state: "out" } },
        { of: B, body: { state: "in" } },
      ],
      old.state,
    );
    let reading: ReturnType<typeof store.membership> | undefined;
    let competing: ReturnType<typeof store.setMembers> | undefined;
    try {
      await pause.entered();
      reading = store.membership(dataset);
      competing = store.setMembers(
        dataset,
        [{ of: B, body: { state: "out" } }],
        old.state,
      );
    } finally {
      pause.release();
      await Promise.allSettled([updating, reading, competing]);
      delete env.onStep;
    }
    assert.equal(await updating, "saved");
    assert.equal(await competing, "changed");
    const after = await store.membership(dataset);
    assert.notEqual(after.state, old.state);
    assert.deepEqual(explicitMembers(after.papers), [
      { paper: B, always: false },
    ]);
    assert.deepEqual(after.out, { papers: [A], points: [] });
    const observed = await reading;
    assert.deepEqual(observed, observed?.state === old.state ? old : after);
    assert.lengthOf(await acts(env), count + 1);
  });

  it("versions the whole membership, compares seen inside the act, and never partially applies a batch", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const second = await store.saveDataset(null, { ...DATASET, name: "Other" });
    const secondState = (await store.membership(second)).state;
    const initial = await store.membership(dataset);
    const row = (await savePoint(store)).rows[0];
    const [reading] = (await submit(store, submission([point()], "client")))
      .readings;
    await store.dismiss([reading.entry]);
    await store.saveDataset(dataset, { ...DATASET, name: "Renamed" });
    assert.deepEqual(await store.membership(dataset), initial);

    const versions = [initial.state];
    const excluded = { of: row.object, body: { state: "out" } } as const;
    assert.equal(
      await store.setMembers(dataset, [excluded], initial.state),
      "saved",
    );
    const pointOut = await store.membership(dataset);
    versions.push(pointOut.state);
    assert.deepEqual(pointOut.out, { papers: [], points: [row] });
    assert.deepEqual(pointOut.papers, initial.papers);

    const before = await logText(env);
    assert.equal(
      await store.setMembers(
        dataset,
        [
          { of: A, body: { state: "out" } },
          { of: B, body: { state: "in" } },
        ],
        initial.state,
      ),
      "changed",
    );
    assert.equal(await logText(env), before);
    assert.deepEqual(await store.membership(dataset), pointOut);
    const writes = (await acts(env)).length;
    assert.equal(
      await store.setMembers(
        dataset,
        [
          { of: A, body: { state: "out" } },
          { of: B, body: { state: "in" } },
        ],
        pointOut.state,
      ),
      "saved",
    );
    const paperOut = await store.membership(dataset);
    versions.push(paperOut.state);
    assert.lengthOf(await acts(env), writes + 1);
    assert.deepEqual(paperOut.out, { papers: [A], points: [] });
    assert.deepEqual(explicitMembers(paperOut.papers), [
      { paper: B, always: false },
    ]);
    assert.deepEqual(
      store.readings("Claude").members(dataset),
      paperOut.papers,
    );

    assert.equal(
      await store.setMembers(
        dataset,
        [{ of: A, body: { state: "in" } }],
        paperOut.state,
      ),
      "saved",
    );
    const restored = await store.membership(dataset);
    versions.push(restored.state);
    assert.deepEqual(restored.out.points, [row]);
    assert.isEmpty(restored.out.papers);
    assert.equal(
      await store.setMembers(
        dataset,
        [{ of: row.object, body: { state: "undecided" } }],
        restored.state,
      ),
      "saved",
    );
    const pointBack = await store.membership(dataset);
    versions.push(pointBack.state);
    assert.isEmpty(pointBack.out.points);
    assert.equal(new Set(versions).size, versions.length);
    assert.equal((await store.membership(second)).state, secondState);
    assert.deepEqual(
      store.readings("Codex").members(dataset),
      pointBack.papers,
    );
    for (const change of ["correct", "check", "remove"] as const) {
      const seen = {
        paper: A,
        state: (await store.paper(A)).state,
        object: row.object,
      };
      const outcome =
        change === "check"
          ? await store.check(seen)
          : await store.saveResult({
              ...seen,
              snapshot: SNAPSHOT,
              point:
                change === "remove"
                  ? "removed"
                  : point("79", "Corrected", power, null),
            });
      assert.equal(outcome.kind, "saved");
      assert.deepEqual(await store.membership(dataset), pointBack);
    }
  });

  it("runs separates clients and excludes out, dismissed, used and user-owned readings; holdings remembers emptied", async function () {
    const { store, dataset } = await prepared(await environment());
    assert.deepEqual(await store.holdings([A, B]), {
      [A]: "untouched",
      [B]: "untouched",
    });
    const first = (
      await submit(store, submission([point(), point("38")], "run"))
    ).readings;
    const next = (
      await submit(
        store,
        submission([point("44"), point("48")], "run"),
        now(),
        "Codex",
      )
    ).readings;
    const [empty] = (
      await submit(store, submission([], "run", B), { ...now(), pages: [] })
    ).readings;
    assert.deepEqual(await store.holdings([A, B]), {
      [A]: "data",
      [B]: "data",
    });
    assert.deepEqual(await store.runs(dataset), [
      {
        client: "Claude",
        run: "run",
        readings: [...first.map(({ entry }) => entry), empty.entry],
      },
      { client: "Codex", run: "run", readings: next.map(({ entry }) => entry) },
    ]);
    const old = await store.paper(A);
    const firstPoint = old.rows.find(
      ({ object }) => object === first[0].object,
    )!;
    const waiting = old.waiting.find(({ entry }) => entry === next[0].entry)!;
    const merged = {
      ...firstPoint.point,
      values: { ...waiting.body.point!.values },
    };
    assert.equal(
      (
        await store.saveResult({
          paper: A,
          state: old.state,
          snapshot: SNAPSHOT,
          object: firstPoint.object,
          point: merged,
          uses: waiting.entry,
          taken: [power],
        })
      ).kind,
      "saved",
    );
    await store.setMembers(dataset, [
      { of: first[1].object, body: { state: "out" } },
    ]);
    await store.dismiss([empty.entry]);
    assert.deepEqual(await store.holdings([A, B]), {
      [A]: "data",
      [B]: "emptied",
    });
    assert.deepEqual(await store.runs(dataset), [
      { client: "Codex", run: "run", readings: [next[1].entry] },
    ]);
    assert.equal(
      (
        await store.saveResult({
          paper: A,
          state: (await store.paper(A)).state,
          snapshot: SNAPSHOT,
          object: firstPoint.object,
          point: "removed",
        })
      ).kind,
      "saved",
    );
    await store.dismiss([first[1].entry, next[1].entry]);
    assert.deepEqual(await store.holdings([A, B]), {
      [A]: "data",
      [B]: "emptied",
    });
    assert.isEmpty(await store.runs(dataset));
  });

  it("notifies healthy and failed acts before their caller receives the answer, even when another listener throws", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const port = store.readings("Claude");
    const calls: unknown[] = [];
    const offThrow = store.watch(() => {
      throw new Error("private path");
    });
    const off = store.watch(() =>
      calls.push({
        failed: store.failed(),
        members: explicitMembers(port.members(dataset)),
      }),
    );
    try {
      assert.equal(
        await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]),
        "saved",
      );
      assert.deepEqual(calls, [
        { failed: null, members: [{ paper: B, always: false }] },
      ]);
      await submit(store, submission([point()], "healthy client", B));
      assert.lengthOf(calls, 2);
      assert.deepEqual(calls[1], calls[0]);
      const frozen = await logText(env);
      env.onStep = async () => {
        throw new DOMException("private path", "QuotaExceededError");
      };
      const error = await rejection(() =>
        store.setMembers(dataset, [{ of: B, body: { state: "out" } }]),
      );
      assert.deepInclude(error as object, { reason: "disk-full" });
      assert.equal(store.failed(), "disk-full");
      assert.deepEqual(calls, [
        { failed: null, members: [{ paper: B, always: false }] },
        { failed: null, members: [{ paper: B, always: false }] },
        {
          failed: "disk-full",
          members: [{ paper: B, always: false }],
        },
      ]);
      assert.equal(await logText(env), frozen);
      await rejection(() => store.saveDataset(null, DATASET));
      assert.lengthOf(calls, 3);
      delete env.onStep;
      await close(store);
      const recovered = await open(env);
      assert.isNull(recovered.failed());
      assert.deepEqual((await recovered.membership(dataset)).out.papers, [A]);
    } finally {
      off();
      offThrow();
    }
  });

  it("honours taken explicitly and rejects a field that does not match its source", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const [first] = (await submit(store)).readings;
    assert.equal(
      (
        await store.check({
          paper: A,
          state: (await store.paper(A)).state,
          object: first.object,
        })
      ).kind,
      "saved",
    );
    const missing = now();
    missing.pages[0].pages[0]!.blocks = [
      { type: "paragraph", text: "No number here" },
    ];
    const [waiting] = (
      await submit(store, submission([point()], "same"), missing)
    ).readings;
    const view = await store.paper(A);
    const before = await logText(env);
    const seen = {
      paper: A,
      state: view.state,
      snapshot: SNAPSHOT,
      object: first.object,
      uses: waiting.entry,
      taken: [power],
    };
    for (const unmatched of [
      point("38"),
      point("102", "CW", power, {
        ...point().values[power].place!,
        part: "Another location",
      }),
    ])
      assert.instanceOf(
        await rejection(() => store.saveResult({ ...seen, point: unmatched })),
        PaperInputError,
      );
    assert.equal(await logText(env), before);
    assert.isNull(store.failed());
    const adopted = readingPoint(point());
    assert.equal(
      (await store.saveResult({ ...seen, point: adopted })).kind,
      "saved",
    );
    const after = await store.paper(A);
    assert.isEmpty(after.waiting);
    assert.deepInclude(after.rows[0], {
      point: adopted,
      doubts: waiting.doubts,
      state: "doubtful",
    });
  });

  it("does not guess the provenance of an equal field omitted from taken, and confirms only the named place", async function () {
    const { store, dataset } = await prepared(await environment());
    await askFor(store, dataset, [power, "wavelength"]);
    const field = "wavelength";
    const firstPoint = readingPoint(point());
    firstPoint.values[field] = {
      value: num("99", "nm"),
      place: point().values[power].place,
    };
    const [first] = (await submit(store, submission([firstPoint]))).readings;
    const alternate = structuredClone(firstPoint);
    alternate.values[field].value = num("98", "nm");
    const missing = now();
    missing.pages[0].pages[0]!.blocks = [
      { type: "paragraph", text: "No number here" },
    ];
    const [waiting] = (
      await submit(store, submission([alternate], "adopt wavelength"), missing)
    ).readings;
    const save = async (
      extra: Partial<Parameters<typeof store.saveResult>[0]>,
    ) =>
      store.saveResult({
        paper: A,
        state: (await store.paper(A)).state,
        snapshot: SNAPSHOT,
        object: first.object,
        point: alternate,
        ...extra,
      });
    assert.equal(
      (await save({ uses: waiting.entry, taken: [field] })).kind,
      "saved",
    );
    let row = (await store.paper(A)).rows[0];
    assert.deepEqual(
      row.doubts,
      waiting.doubts.filter((doubt) => doubt.field === field),
    );
    const corrected = structuredClone(row.point);
    corrected.values[power].value = num("110", "mW");
    assert.equal((await save({ point: corrected })).kind, "saved");
    row = (await store.paper(A)).rows[0];
    assert.isTrue(row.point.values[power].placeOfEarlier);
    assert.equal(
      (await save({ point: row.point, confirmed: [power] })).kind,
      "saved",
    );
    const last = (await store.history(first.object)).at(-1)!;
    if (!("kind" in last) || last.kind !== "result")
      throw new Error("Expected a result history entry");
    assert.deepEqual(last.body.point.values[power], corrected.values[power]);
    assert.deepInclude(last.body, { doubts: row.doubts });
  });

  it("refuses every value a removal replaced, also after reopening and under a new client and run", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const [row] = (
      await savePoint(store, handwrittenReading(point("38", "By hand")))
    ).rows;
    const base = { paper: A, snapshot: SNAPSHOT, readings: [] };
    const end = (await acts(env)).at(-1)!.number;
    await close(store);
    const one = resultEntry(
      { ...base, removed: true, point: row.point },
      row.object,
      [row.entry],
    );
    const two = resultEntry(
      {
        ...base,
        checked: true,
        doubts: [],
        point: handwrittenReading(point("53", "Conflict")),
      },
      row.object,
      [row.entry],
    );
    await append(env, { number: end + 1, entries: [one] });
    await append(env, { number: end + 2, entries: [two] });
    const conflicted = await open(env);
    const drawn = await conflicted.paper(A);
    assert.isTrue(drawn.conflicts[0].removed);
    assert.deepEqual(
      drawn.conflicts[0].results.map(({ entry }) => entry),
      [two.id],
    );
    assert.equal(
      (
        await conflicted.saveResult({
          paper: A,
          state: drawn.state,
          object: row.object,
          snapshot: SNAPSHOT,
          point: "removed",
        })
      ).kind,
      "saved",
    );
    await close(conflicted);
    const recovered = await open(env);
    const last = (await recovered.history(row.object)).at(-1)!;
    if (!("kind" in last) || last.kind !== "result")
      throw new Error("Expected a removal");
    assert.sameMembers(last.previous, [one.id, two.id]);
    const frozen = await logText(env);
    for (const number of ["38", "53"]) {
      const answer = await recovered
        .readings("Codex")
        .submit(
          { ...submission([point(number)], "return " + number), dataset },
          now(),
        );
      if (answer.kind !== "refused") assert.fail("A replaced value returned");
      assert.include(
        answer.faults.map(({ reason }) => reason),
        "refused-by-user",
      );
    }
    assert.equal(await logText(env), frozen);
    assert.isEmpty((await recovered.paper(A)).rows);
    assert.isEmpty((await recovered.paper(A)).waiting);
  });

  for (const action of ["confirm", "remove place"] as const) {
    it("keeps the doubt of a value when told to " + action, async function () {
      const env = await environment();
      const { store } = await prepared(env);
      const [row] = (await savePoint(store)).rows;
      const last = (await acts(env)).at(-1)!.number;
      await close(store);
      // Seed a persisted unconfirmed place and an independent finding on the same value.
      const preserved = point("333");
      preserved.values[power].placeOfEarlier = true;
      const doubts: Doubt[] = [{ field: power, reason: "not-on-page" }];
      await append(env, {
        number: last + 1,
        entries: [
          resultEntry(
            {
              paper: A,
              snapshot: SNAPSHOT,
              point: preserved,
              checked: false,
              doubts,
              readings: [],
            },
            row.object,
            [row.entry],
          ),
        ],
      });
      const opened = await open(env);
      const seen = await opened.paper(A);
      assert.deepEqual(seen.rows[0].doubts, doubts);
      const draft = structuredClone(preserved);
      if (action === "remove place") {
        draft.values[power].place = null;
        delete draft.values[power].placeOfEarlier;
      }
      assert.equal(
        (
          await opened.saveResult({
            paper: A,
            state: seen.state,
            snapshot: SNAPSHOT,
            object: row.object,
            point: draft,
            ...(action === "confirm" ? { confirmed: [power] } : {}),
          })
        ).kind,
        "saved",
      );
      const current = (await opened.paper(A)).rows[0];
      assert.deepEqual(current.point.values[power], {
        value: preserved.values[power].value,
        place: action === "confirm" ? preserved.values[power].place : null,
      });
      assert.deepEqual(current.doubts, doubts);
      assert.equal(current.state, "doubtful");
    });
  }
});
