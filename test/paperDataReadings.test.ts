import { assert } from "chai";
import {
  LABEL_LENGTH,
  PaperInputError,
  type PaperEnvironment,
  type PaperStore,
} from "../src/modules/paperData/contract";
import {
  A,
  rejection,
  B,
  PDF2,
  SNAPSHOT,
  acts,
  capture,
  cleanup,
  close,
  environment,
  logText,
  now,
  open,
  point,
  prepared,
  savePoint,
  submission,
  submit,
  askFor,
  readingPoint,
} from "./paperDataFixtures";

describe("Paper data: readings and decisions", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("takes the first batch atomically, then waits even for a new submission of the same run", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const port = store.readings("Claude");
    const before = await logText(env);
    const invalid = point("38", "Invalid");
    invalid.values["unknown-field"] = point("3").values["output-power"];
    const rejected = await port.submit(
      {
        ...submission([point(), invalid]),
        dataset,
      },
      now(),
    );
    assert.equal(rejected.kind, "refused");
    assert.equal(await logText(env), before);
    assert.isEmpty((await store.paper(A)).rows);
    const points = [readingPoint(point()), readingPoint(point("38", "Second"))];
    const first = await submit(store, submission(points));
    assert.isFalse(first.waits);
    assert.lengthOf(first.readings, 2);
    for (const [index, reading] of first.readings.entries()) {
      const history = await store.history(reading.object);
      const entry = history.find(
        (entry) => "id" in entry && entry.id === reading.entry,
      );
      if (!entry || !("kind" in entry) || entry.kind !== "reading")
        assert.fail("Expected the submitted reading in history");
      const {
        asked: _asked,
        seen: _seen,
        sources: _sources,
        replaces: _replaces,
        ...body
      } = entry.body;
      assert.deepEqual(body, {
        paper: A,
        snapshot: SNAPSHOT,
        point: points[index],
        doubts: reading.doubts,
        run: "first",
        guide: "1",
        enters: true,
      });
    }
    assert.lengthOf((await acts(env)).at(-1)!.entries, 2);
    const visible = (await store.rows(dataset)).rows;
    assert.sameDeepMembers(
      visible.map(({ point }) => point),
      points,
    );
    assert.sameMembers(
      visible.map(({ state }) => state),
      ["not-checked", "not-checked"],
    );
    for (const [client, value] of [
      ["Claude", "41"],
      ["Codex", "42"],
    ]) {
      const received = await submit(
        store,
        submission([point(value)]),
        now(),
        client,
      );
      assert.isTrue(received.waits);
      assert.deepEqual((await store.rows(dataset)).rows, visible);
      assert.deepEqual(await store.toLookAt(dataset), [A]);
    }
    assert.lengthOf((await store.paper(A)).waiting, 2);
  });

  it("serializes simultaneous first submissions and repeats the saved answer after an interrupted reply", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const incoming = submission([point(), point("38", "Second")]);
    const other = submission([point("38", "Other client")]);
    const interrupted = await capture(env, "after-commit", async () => {
      const a = submit(store, incoming, now(), "Claude");
      const b = submit(store, other, now(), "Codex");
      const results = await Promise.allSettled([a, b]);
      for (const answer of results)
        if (answer.status === "rejected") throw answer.reason;
      if (
        results[0].status !== "fulfilled" ||
        results[1].status !== "fulfilled"
      )
        assert.fail("both submissions settle");
      const first = results[0].value;
      const second = results[1].value;
      assert.notEqual(first.waits, second.waits);
      const winner = first.waits ? second : first;
      assert.sameMembers(
        (await store.rows(dataset)).rows.map(({ entry }) => entry),
        winner.readings.map(({ entry }) => entry),
      );
    });
    const restart = await open(interrupted);
    const entries = (await acts(interrupted)).at(-1)!.entries;
    const withClaude = entries.every(
      ({ by }) => (by as { client: string }).client === "Claude",
    );
    const frozen = await logText(interrupted);
    const replay = await submit(
      restart,
      withClaude ? incoming : other,
      now(),
      withClaude ? "Claude" : "Codex",
    );
    assert.isFalse(replay.waits);
    assert.sameMembers(
      replay.readings.map(({ entry }) => entry),
      entries.map(({ id }) => id),
    );
    assert.equal(await logText(interrupted), frozen);
    await close(restart);
    const log = await logText(env);
    const original = await submit(store, incoming);
    await close(store);
    assert.deepEqual(await submit(await open(env), incoming), original);
    assert.equal(await logText(env), log);
  });

  it("protects a corrected unchecked row, retains untouched doubts and imports doubts when using a waiting value", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    await askFor(store, dataset, ["output-power", "wavelength"]);
    const original = readingPoint(point());
    original.values.wavelength = {
      ...point("1100").values["output-power"],
      value: { kind: "number", number: "1100", unit: "nm", sign: "=" },
    };
    await submit(store, submission([original]));
    const seen = await store.paper(A);
    const [row] = seen.rows;
    const changed = {
      ...original,
      values: {
        ...original.values,
        "output-power": {
          ...original.values["output-power"],
          value: {
            kind: "number",
            number: "101",
            unit: "mW",
            sign: "=",
          } as const,
        },
      },
    };
    const corrected = await store.saveResult({
      paper: A,
      state: seen.state,
      object: row.object,
      snapshot: SNAPSHOT,
      point: changed,
    });
    assert.equal(corrected.kind, "saved");
    const [protectedRow] = corrected.view.rows;
    assert.equal(protectedRow.state, "doubtful");
    assert.deepInclude(protectedRow.doubts, {
      field: "wavelength",
      reason: "not-on-page",
    });
    assert.deepEqual(protectedRow.point.values["output-power"], {
      ...changed.values["output-power"],
      placeOfEarlier: true,
    });
    assert.deepEqual(protectedRow.by, { kind: "user" });
    for (const [draft, run] of [
      [changed, "equal"],
      [point("38"), "different"],
    ] as const) {
      assert.isTrue((await submit(store, submission([draft], run))).waits);
      assert.deepEqual((await store.rows(dataset)).rows, [protectedRow]);
    }
    assert.deepEqual(await store.toLookAt(dataset), [A]);
    const displayed = await store.paper(A);
    const checked = await store.check({
      paper: A,
      object: row.object,
      state: displayed.state,
    });
    assert.equal(checked.kind, "saved");
    assert.equal(checked.view.rows[0].state, "checked");
    assert.isEmpty(checked.view.rows[0].doubts);
    const incoming = await submit(
      store,
      submission([point("93")], "waiting-doubt"),
    );
    const beforeUse = await store.paper(A);
    const waiting = beforeUse.waiting.find(
      ({ entry }) => entry === incoming.readings[0].entry,
    )!;
    const used = await store.saveResult({
      paper: A,
      state: beforeUse.state,
      snapshot: SNAPSHOT,
      object: row.object,
      uses: waiting.entry,
      taken: ["output-power"],
      point: {
        ...checked.view.rows[0].point,
        values: {
          ...checked.view.rows[0].point.values,
          "output-power": waiting.body.point!.values["output-power"],
        },
      },
    });
    assert.equal(used.kind, "saved");
    assert.equal(used.view.rows[0].state, "doubtful");
    assert.deepInclude(used.view.rows[0].doubts, {
      field: "output-power",
      reason: "not-on-page",
    });
    assert.notInclude(
      used.view.waiting.map(({ entry }) => entry),
      waiting.entry,
    );
  });

  it("a sound correction is unchecked until an explicit check, and checking never loses the correction", async function () {
    const { store } = await prepared(await environment());
    await submit(store);
    const before = await store.paper(A);
    const object = before.rows[0].object;
    const corrected = await store.saveResult({
      paper: A,
      state: before.state,
      object,
      snapshot: SNAPSHOT,
      point: readingPoint(point("101")),
    });
    assert.equal(corrected.kind, "saved");
    assert.equal(corrected.view.rows[0].state, "not-checked");
    const answer = await store.check({
      paper: A,
      object,
      state: corrected.view.state,
    });
    assert.equal(answer.kind, "saved");
    assert.equal(answer.view.rows[0].state, "checked");
    assert.deepEqual(answer.view.rows[0].point, corrected.view.rows[0].point);
  });

  it("clears a contradiction from the untouched value after the other value is corrected", async function () {
    const { store, dataset } = await prepared(await environment());
    await askFor(store, dataset, ["output-power", "absorbed-pump-power"]);
    const draft = point();
    const place = draft.values["output-power"].place;
    draft.values["absorbed-pump-power"] = {
      ...point("38").values["output-power"],
      place,
    };
    const current = now();
    current.pages[0].pages[0]!.blocks[2].text = "Absorbed pump power: 38 mW.";
    await submit(store, submission([draft]), current);
    const view = await store.paper(A);
    const [row] = view.rows;
    assert.deepInclude(row.doubts, {
      field: "output-power",
      reason: "contradiction",
    });
    const corrected = {
      ...row.point,
      values: {
        ...row.point.values,
        "absorbed-pump-power": {
          ...point("210").values["output-power"],
          place,
        },
      },
    };
    const reply = await store.saveResult({
      paper: A,
      object: row.object,
      state: view.state,
      snapshot: SNAPSHOT,
      point: corrected,
    });
    assert.equal(reply.kind, "saved");
    const [after] = reply.view.rows;
    assert.equal(after.state, "not-checked");
    assert.deepEqual(after.doubts, []);
    assert.deepEqual(
      after.point.values["output-power"],
      row.point.values["output-power"],
    );
  });

  it("allows the user to confirm the unchanged place of a corrected value", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    await submit(store);
    const view = await store.paper(A);
    const object = view.rows[0].object;
    const base = { paper: A, object, snapshot: SNAPSHOT };
    const pointAtOldPlace = readingPoint(point("101"));
    const corrected = await store.saveResult({
      ...base,
      state: view.state,
      point: pointAtOldPlace,
    });
    assert.equal(corrected.kind, "saved");
    assert.isTrue(
      corrected.view.rows[0].point.values["output-power"].placeOfEarlier,
    );
    const confirmed = await store.saveResult({
      ...base,
      state: corrected.view.state,
      point: pointAtOldPlace,
      confirmed: ["output-power"],
    });
    assert.equal(confirmed.kind, "saved");
    assert.deepEqual(confirmed.view.rows[0].point, pointAtOldPlace);
    assert.equal(confirmed.view.rows[0].state, "not-checked");
    await close(store);
    assert.deepEqual(
      (await (await open(env)).paper(A)).rows[0].point,
      pointAtOldPlace,
    );
  });

  it("keeps a checked result checked when the user corrects it without using a reading", async function () {
    const { store } = await prepared(await environment());
    await submit(store);
    const displayed = await store.paper(A);
    const object = displayed.rows[0].object;
    const checked = await store.check({
      paper: A,
      object,
      state: displayed.state,
    });
    assert.equal(checked.kind, "saved");
    await submit(store, submission([point("38")], "waiting"));
    const seen = await store.paper(A);
    const reply = await store.saveResult({
      paper: A,
      object,
      snapshot: SNAPSHOT,
      state: seen.state,
      point: readingPoint(point("101")),
    });
    assert.equal(reply.kind, "saved");
    const [row] = reply.view.rows;
    assert.equal(row.state, "checked");
    assert.deepEqual(
      row.point.values["output-power"].value,
      point("101").values["output-power"].value,
    );
    assert.deepEqual(reply.view.waiting, seen.waiting);
  });

  it("dismisses the exact displayed run entries, preserves a checked result and refuses a dismissed value in equivalent units", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const first = await submit(
      store,
      submission([point(), point("38", "Second")]),
    );
    const seen = await store.paper(A);
    const object = first.readings[0].object;
    const checked = await store.check({ paper: A, state: seen.state, object });
    const late = await submit(store, submission([point("91", "Late")]));
    await store.dismiss(first.readings.map(({ entry }) => entry));
    const after = await store.paper(A);
    assert.deepEqual(
      after.rows,
      checked.view.rows.filter((row) => row.object === object),
    );
    assert.deepEqual(
      after.waiting.map(({ entry }) => entry),
      late.readings.map(({ entry }) => entry),
    );
    await assertRefusedEquivalent(env, store, dataset, "0.038", "Second");
    assert.deepEqual((await store.rows(dataset)).rows, after.rows);
  });

  it("refuses an equivalent removed result whose original reading was never dismissed", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    await submit(store);
    const seen = await store.paper(A);
    const object = seen.rows[0].object;
    const checked = await store.check({ paper: A, object, state: seen.state });
    assert.equal(checked.kind, "saved");
    const removed = await store.saveResult({
      paper: A,
      object,
      state: checked.view.state,
      snapshot: SNAPSHOT,
      point: "removed",
    });
    assert.equal(removed.kind, "saved");
    assert.isEmpty((await store.rows(dataset)).rows);
    assert.isFalse(
      (await acts(env)).some((act) =>
        act.entries.some(({ kind }) => kind === "dismiss"),
      ),
    );
    await assertRefusedEquivalent(env, store, dataset, "0.102", "CW");
    assert.isTrue(
      (
        await submit(
          store,
          submission([point("103", "New name")], "almost same"),
        )
      ).waits,
    );
    assert.isEmpty((await store.rows(dataset)).rows);
  });

  it("returns the original answer for a dismissed submission but refuses its exact resend out of the dataset", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const draft = { ...submission(), dataset };
    const original = await submit(store, draft);
    await store.dismiss(original.readings.map(({ entry }) => entry));
    const dismissed = await logText(env);
    assert.deepEqual(await submit(store, draft), original);
    assert.equal(await logText(env), dismissed);
    await close(store);
    const reopened = await open(env);
    assert.deepEqual(await submit(reopened, draft), original);
    assert.equal(await logText(env), dismissed);
    assert.isEmpty((await reopened.paper(A)).rows);
    await reopened.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    const frozen = await logText(env);
    const port = reopened.readings("Claude");
    const refused = await port.submit(draft, now());
    assert.equal(refused.kind, "refused");
    const nonMember = await port.submit(
      { ...draft, paper: "users/7/items/EEEE5555" },
      now(),
    );
    assert.deepEqual(refused, nonMember);
    assert.equal(await logText(env), frozen);
  });

  it("keeps the first no-result doubt when a complete second no-result submission waits", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const partial = now();
    partial.pages[0].given[0] = false;
    const first = await submit(store, submission([], "incomplete"), partial);
    const second = await submit(store, submission([], "complete"));
    assert.isTrue(second.waits);
    assert.isEmpty(second.readings[0].doubts);
    const view = await store.paper(A);
    assert.deepEqual(view.nothing, {
      entry: first.readings[0].entry,
      doubts: [{ field: null, reason: "unread-pages" }],
    });
    assert.deepEqual(
      view.waiting.map(({ entry, body }) => [entry, body.point]),
      [[second.readings[0].entry, null]],
    );
    assert.include(await store.toLookAt(dataset), A);
    const log = await logText(env);
    assert.instanceOf(
      await rejection(() =>
        store.saveResult({
          paper: A,
          object: null,
          state: view.state,
          snapshot: SNAPSHOT,
          point: point("17", "Manual", "output-power", null),
          uses: second.readings[0].entry,
        }),
      ),
      PaperInputError,
    );
    assert.instanceOf(
      await rejection(() =>
        store.saveResult({
          paper: A,
          object: second.readings[0].object,
          state: view.state,
          snapshot: SNAPSHOT,
          point: point("17", "Manual", "output-power", null),
        }),
      ),
      PaperInputError,
    );
    assert.equal(await logText(env), log);
    await store.dismiss([second.readings[0].entry]);
    const after = await store.paper(A);
    assert.isEmpty(after.waiting);
    assert.deepEqual(after.nothing, view.nothing);
  });

  it("puts a later no-result submission in To look at even when the first is complete", async function () {
    const { store, dataset } = await prepared(await environment());
    const first = await submit(store, submission([], "first complete"));
    assert.isEmpty(await store.toLookAt(dataset));
    const later = await submit(store, submission([], "later complete"));
    assert.include(await store.toLookAt(dataset), A);
    assert.deepEqual((await store.paper(A)).nothing, {
      entry: first.readings[0].entry,
      doubts: [],
    });
    await store.dismiss([later.readings[0].entry]);
    assert.isEmpty(await store.toLookAt(dataset));
  });

  it("refuses run and guide labels over LABEL_LENGTH without writing", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const port = store.readings("Claude");
    const prefix = await logText(env);
    const tooLong = "x".repeat(LABEL_LENGTH + 1);
    for (const key of ["run", "guide"] as const) {
      assert.deepEqual(
        await port.submit({ ...submission(), dataset, [key]: tooLong }, now()),
        {
          kind: "refused",
          faults: [{ point: null, field: null, reason: "too-long" }],
        },
        key,
      );
      assert.equal(await logText(env), prefix);
    }
    assert.isFalse(
      (
        await submit(store, {
          ...submission(),
          run: "r".repeat(LABEL_LENGTH),
          guide: "g".repeat(LABEL_LENGTH),
        })
      ).waits,
    );
  });

  it("takes a waiting reading as a distinct, unchecked point of its own", async function () {
    const { store, dataset } = await prepared(await environment());
    const initial = (await savePoint(store)).rows[0];
    const draft = readingPoint(point("102", "Waiting"));
    const result = await submit(store, submission([draft]));
    const [waiting] = result.readings;
    const view = await store.paper(A);
    assert.isTrue(result.waits);
    const adopted = await store.saveResult({
      paper: A,
      object: waiting.object,
      state: view.state,
      snapshot: SNAPSHOT,
      point: draft,
    });
    assert.equal(adopted.kind, "saved");
    assert.isEmpty(adopted.view.waiting);
    const rows = (await store.rows(dataset)).rows;
    assert.deepInclude(rows, initial);
    const added = rows.find(({ object }) => object === waiting.object)!;
    assert.equal(added.state, "not-checked");
    assert.deepEqual(added.point, draft);
    assert.lengthOf(rows, 2);
  });

  it("waits after a manual result and never lets a no-result submission end existing points", async function () {
    const { store, dataset } = await prepared(await environment());
    const manual = await savePoint(store);
    assert.equal(manual.rows[0].state, "checked");
    assert.isTrue(
      (await submit(store, submission([point()], "after manual"))).waits,
    );
    await submit(store, submission([], "no results"));
    assert.deepEqual((await store.rows(dataset)).rows, manual.rows);
    const emptyFirst = await submit(
      store,
      submission([], "no results first", B),
    );
    assert.deepEqual(emptyFirst.readings[0].doubts, []);
    const later = await submit(store, submission([point()], "after empty", B));
    assert.isTrue(later.waits);
    assert.isEmpty((await store.paper(B)).rows);
    assert.equal(
      (await savePoint(store, undefined, B)).rows[0].state,
      "checked",
    );
  });

  for (const missing of [
    "empty text",
    "unreadable",
    "never requested",
    "second PDF unread",
    "none named",
  ] as const) {
    it(
      "marks a no-result submission doubtful when " + missing,
      async function () {
        const env = await environment();
        const { store, dataset } = await prepared(env);
        const current = now();
        if (missing === "empty text") current.pages[0].pages[0]!.blocks = [];
        if (missing === "unreadable") current.pages[0].pages[0] = null;
        if (missing === "never requested") current.pages[0].given[0] = false;
        if (missing === "second PDF unread") {
          await store.setMembers(dataset, [{ of: A, body: { state: "in" } }]);
          current.pdfs.push(PDF2);
          current.pages.push({
            ...current.pages[0],
            pdf: PDF2,
            given: [false],
          });
        }
        if (missing === "none named") {
          await store.setMembers(dataset, [{ of: A, body: { state: "in" } }]);
          current.pages = [];
          current.pdfs = [];
        }
        const answer = await submit(store, submission([]), current);
        assert.deepEqual(answer.readings[0].doubts, [
          { field: null, reason: "unread-pages" },
        ]);
        const [reading] = (await acts(env)).at(-1)!.entries;
        assert.deepInclude(reading.body, {
          seen: current.pdfs,
        });
        assert.deepEqual(
          (await store.paper(A)).nothing?.doubts,
          answer.readings[0].doubts,
        );
        assert.isEmpty((await store.rows(dataset)).rows);
        assert.deepEqual(await store.toLookAt(dataset), [A]);
      },
    );
  }
});

async function assertRefusedEquivalent(
  env: PaperEnvironment,
  store: PaperStore,
  dataset: string,
  number: string,
  name: string,
) {
  const draft = point(number, name);
  const value = draft.values["output-power"].value;
  if (value.kind === "number") value.unit = "W";
  const frozen = await logText(env);
  const retry = await store
    .readings("Codex")
    .submit({ ...submission([draft], "New run"), dataset }, now());
  assert.equal(retry.kind, "refused");
  if (retry.kind === "refused")
    assert.include(
      retry.faults.map(({ reason }) => reason),
      "refused-by-user",
    );
  assert.equal(await logText(env), frozen);
}
