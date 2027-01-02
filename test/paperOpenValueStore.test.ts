import { assert } from "chai";
import {
  chartOf,
  fieldState,
  valueOf,
} from "../src/modules/paperData/chartModel";
import {
  missingOf,
  PaperInputError,
  type AdditionBody,
  type AdditionEntry,
  type Doubt,
  type DoubtReason,
  type Fault,
  type OpenAnswer,
  type PaperNow,
  type PaperStore,
  type PaperView,
  type ResultBody,
  type Row,
  type SaveResult,
  type Source,
  type Submission,
  type Values,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  acts,
  append,
  askFor,
  cleanup,
  close,
  environment,
  file,
  logText,
  num,
  open,
  putDatabase,
  rejection,
  resultEntry,
} from "./paperDataFixtures";
import {
  absent,
  current,
  duration,
  energy,
  held,
  input,
  mode,
  power,
  save,
  setup,
  taken,
  target,
} from "./paperC1Fixtures";
import { merged, pages, saveAt, withPdf } from "./paperC1bFixtures";
import {
  acrossPages,
  answerFaults,
  differentOpenValues,
  matchingOpenValues,
  openAnswerVersions,
  openDoubts,
  openValue,
  pointWith,
  pump,
  replayOpenValue,
  reopened,
  sourcePages,
} from "./paperOpenValueFixtures";

async function scenario(
  addition: boolean,
  field = pump,
  sources: Source[] = [{ ...PDF, version: "preprint" }],
) {
  const f = await setup([power, ...(addition ? [] : [field])]);
  let store = f.store;
  const checkpoint = async () => {
    store = await reopened(f.env, store, f.dataset);
  };
  const paper = { ...current(), pdfs: [PDF, PDF2], pages: sourcePages() };
  let object = "";
  if (addition) {
    const initial = taken(
      await store
        .readings("Claude")
        .submit(
          input(f.dataset, { points: [pointWith({})], seen: paper.pdfs }),
          paper,
        ),
    );
    object = initial.readings[0].object;
    await checkpoint();
    await askFor(store, f.dataset, [power, field]);
  }
  const draft = (values: Values, run = "open value", result = object) =>
    input(f.dataset, {
      run,
      points: addition ? [] : [pointWith(values)],
      additions: addition ? [{ result, values }] : [],
      seen: paper.pdfs,
      sources,
    });
  const submit = async (request: Submission, now: PaperNow = paper) => {
    const answer = await store.readings("Claude").submit(request, now);
    if (answer.kind === "taken") await checkpoint();
    return answer;
  };
  const receive = async (values: Values = { [field]: openValue() }) => {
    const receipt = taken(await submit(draft(values)));
    if (addition) {
      assert.isEmpty(receipt.readings);
      assert.lengthOf(receipt.additions, 1);
      return { ...receipt.additions[0], object };
    }
    assert.isEmpty(receipt.additions);
    assert.lengthOf(receipt.readings, 1);
    return receipt.readings[0];
  };
  const dismiss = async (entry: string) => {
    await store.dismiss([entry]);
    await checkpoint();
  };
  const refuses = async (request: Submission, fault: Fault) => {
    const before = await store.paper(A);
    const log = await logText(f.env);
    assert.deepEqual(await submit(request), {
      kind: "refused",
      faults: [fault],
    });
    assert.equal(await logText(f.env), log);
    assert.deepEqual(await store.paper(A), before);
  };
  return {
    ...f,
    get store() {
      return store;
    },
    object,
    draft,
    submit,
    receive,
    dismiss,
    refuses,
    checkpoint,
  };
}

const location = (addition: boolean) =>
  addition ? { point: null, addition: 0 } : { point: 0 };
const checkOf = (state: string, object: string) => ({
  paper: A,
  state,
  object,
});

function loggedAddition(body: AdditionBody): AdditionEntry {
  const seed = resultEntry(body);
  return {
    ...seed,
    body,
    object: seed.id,
    kind: "addition",
    by: { kind: "client", client: "Claude" },
  };
}

async function provenancePair(
  shownPaper: string,
  kind: "open" | "definite" | "missing" | "added" | "open-added",
  shownTwoWatts = false,
) {
  const f = await setup([power, pump], [A, B]);
  let store = f.store;
  const rows = [];
  for (const [paper, pdf, version, source] of [
    [A, PDF, "published", "text"],
    [B, PDF2, "preprint", "figure"],
  ] as const) {
    const twoWatts = paper === (shownTwoWatts ? shownPaper : A);
    const [number, unit] = twoWatts ? ["2", "W"] : ["2000", "mW"];
    const first = {
      value: num(number, unit),
      place: { ...held(number, unit, pdf).place!, source },
    };
    const measurement =
      kind === "open" || kind === "open-added"
        ? openValue(
            [
              first,
              {
                value: num("3", "W"),
                place: { ...first.place, source: "figure", part: "Fig. 3" },
              },
            ],
            [{ ...first.place, source: "caption", part: "Fig. 4" }],
          )
        : first;
    const later =
      kind === "open-added" || (kind === "added" && paper !== shownPaper);
    const missing = kind === "missing" || later;
    await askFor(store, f.dataset, missing ? [power] : [power, pump]);
    const point = withPdf(
      pointWith(missing ? {} : { [pump]: measurement }),
      pdf,
    );
    if (paper === shownPaper && kind !== "added" && kind !== "open-added")
      point.name = "Draft";
    const seen = [pdf];
    const sources = [{ ...pdf, version }];
    const { object, entry } = taken(
      await store.readings("Claude").submit(
        input(f.dataset, {
          paper,
          seen,
          sources,
          points: [point],
        }),
        pages(pdf),
      ),
    ).readings[0];
    store = await reopened(f.env, store, f.dataset);
    let origin = entry;
    if (kind === "added" || kind === "open-added") {
      const { view } = await target(store, object, paper);
      assert.equal(
        (await store.check({ paper, object, state: view.state })).kind,
        "saved",
      );
      store = await reopened(f.env, store, f.dataset);
      if (later) {
        await askFor(store, f.dataset, [power, pump]);
        origin = taken(
          await store.readings("Claude").submit(
            input(f.dataset, {
              paper,
              seen,
              sources,
              additions: [{ result: object, values: { [pump]: measurement } }],
            }),
            pages(pdf),
          ),
        ).additions[0].entry;
        store = await reopened(f.env, store, f.dataset);
      }
    } else if (paper === shownPaper) {
      const { row } = await target(store, object, paper);
      assert.equal(
        (await save(store, row, { ...row.point, name: pointWith({}).name }))
          .kind,
        "saved",
      );
      store = await reopened(f.env, store, f.dataset);
    }
    rows.push({
      paper,
      pdf,
      object,
      origin,
      version,
      first,
      row: (await target(store, object, paper)).row,
    });
  }
  await askFor(store, f.dataset, [power, pump]);
  const shown = rows.find(({ paper }) => paper === shownPaper)!;
  const hidden = rows.find(({ paper }) => paper !== shownPaper)!;
  return { ...f, store, rows, shown, hidden };
}

async function waitingAt(
  f: Awaited<ReturnType<typeof provenancePair>>,
  value: Values[string],
) {
  const { paper, pdf } = f.shown;
  const point = withPdf(
    pointWith({ [pump]: value, [power]: held("38", "mW") }),
    pdf,
  );
  const receipt = taken(
    await f.store.readings("Claude").submit(
      input(f.dataset, {
        paper,
        run: "waiting",
        points: [point],
        seen: [pdf],
        sources: [{ ...pdf, version: "supplement" }],
      }),
      pages(pdf),
    ),
  );
  assert.isTrue(receipt.waits);
  return { point, ...receipt.readings[0] };
}

describe("Open values in the paper store", function () {
  this.timeout(30_000);

  afterEach(cleanup);

  for (const hasTaken of [false, true]) {
    const list = hasTaken ? "with taken" : "without taken";
    it(`O6 refuses a removal that uses a waiting reading ${list}`, async function () {
      const f = await provenancePair(A, "definite");
      const waiting = await waitingAt(f, held("5", "W"));
      const log = await logText(f.env);
      const verify = async (store: PaperStore) => {
        const view = await store.paper(A);
        assert.equal(view.waiting[0].entry, waiting.entry);
        const draft = {
          ...checkOf(view.state, f.shown.object),
          snapshot: SNAPSHOT,
          point: "removed" as const,
          uses: waiting.entry,
          ...(hasTaken && { taken: [power] }),
        };
        assert.instanceOf(
          await rejection(() => store.saveResult(draft)),
          PaperInputError,
        );
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await store.paper(A), view);
      };
      await verify(f.store);
      await reopened(f.env, f.store, f.dataset, undefined, verify);
    });
  }

  it("O6 refuses a place on a point entered by hand", async function () {
    const f = await setup([power, pump]);
    const log = await logText(f.env);
    const verify = async (store: PaperStore) => {
      const before = await store.paper(A);
      const draft = {
        paper: A,
        object: null,
        state: before.state,
        snapshot: SNAPSHOT,
        point: { ...pointWith({}), values: { [pump]: held("5", "W") } },
      };
      assert.instanceOf(
        await rejection(() => store.saveResult(draft)),
        PaperInputError,
      );
      assert.equal(await logText(f.env), log);
      assert.deepEqual(await store.paper(A), before);
    };
    await verify(f.store);
    await reopened(f.env, f.store, f.dataset, undefined, verify);
  });

  for (const source of [
    "waiting answer",
    "conflicting evidence",
    "another field",
  ] as const) {
    for (const checked of [false, true]) {
      for (const combined of [false, true]) {
        const state = checked ? "checked" : "unchecked";
        const scope = combined ? "merged" : "separate";
        it(`O6 refuses a place from ${source} on a ${state} ${scope} result without using a reading`, async function () {
          const evidence = source === "conflicting evidence";
          const shownPaper = source === "another field" ? B : A;
          const f = await provenancePair(
            shownPaper,
            evidence ? (checked ? "open-added" : "open") : "definite",
          );
          let store = f.store;
          if (checked && !evidence) {
            const { view } = await target(store, f.shown.object, shownPaper);
            assert.equal(
              (
                await store.check({
                  paper: shownPaper,
                  state: view.state,
                  object: f.shown.object,
                })
              ).kind,
              "saved",
            );
            store = await reopened(f.env, store, f.dataset);
          }
          const prior = await target(store, f.shown.object, shownPaper);
          assert.equal(
            prior.row.checkedBefore ?? prior.row.state === "checked",
            checked,
          );
          const foreign: OpenAnswer = {
            value: num("5", "W"),
            place: {
              ...f.shown.first.place,
              source: "caption" as const,
              part: "Fig. 5",
            },
          };
          const old = prior.row.point.values[pump];
          if (source === "waiting answer") {
            await waitingAt({ ...f, store }, openValue([foreign]));
          } else if (source === "another field") {
            foreign.place = prior.row.point.values[power].place!;
          } else {
            if (old.value.kind !== "open")
              throw new Error("Expected open evidence");
            foreign.place = old.value.against![0];
          }
          assert.notDeepEqual(foreign.place, old.place);
          const log = await logText(f.env);
          const verify = async (next: PaperStore, useMerge: boolean) => {
            const paper = useMerge ? A : shownPaper;
            const before = await next.paper(
              paper,
              useMerge ? merged : undefined,
            );
            const row = before.rows.find(
              ({ object }) => object === f.shown.object,
            )!;
            assert.isDefined(row);
            if (source === "waiting answer") assert.lengthOf(before.waiting, 1);
            const draft: SaveResult = {
              paper,
              object: row.object,
              state: before.state,
              snapshot: row.snapshot,
              point: {
                ...row.point,
                values: { ...row.point.values, [pump]: foreign },
              },
            };
            assert.instanceOf(
              await rejection(() =>
                next.saveResult(draft, useMerge ? () => merged : undefined),
              ),
              PaperInputError,
            );
            assert.equal(await logText(f.env), log);
            assert.deepEqual(
              await next.paper(paper, useMerge ? merged : undefined),
              before,
            );
          };
          await verify(store, combined);
          await reopened(
            f.env,
            store,
            f.dataset,
            combined ? merged : undefined,
            async (next) => {
              await verify(next, combined);
              if (combined) await verify(next, false);
            },
          );
        });
      }
    }
  }

  for (const kind of ["row", "merged rows", "new point"] as const) {
    it(`O6 requires taken when using a waiting reading for a ${kind}`, async function () {
      const f = await provenancePair(A, "definite");
      const waiting = await waitingAt(f, held("5", "W"));
      const look = kind === "merged rows" ? merged : undefined;
      const lookup = look && (() => look);
      const store = await reopened(f.env, f.store, f.dataset, look);
      const before = await store.paper(A, look);
      const row = before.rows[0];
      assert.equal(row.object, f.shown.object);
      const point =
        kind === "new point"
          ? {
              ...row.point,
              values: Object.fromEntries(
                Object.entries(row.point.values).map(([field, { value }]) => [
                  field,
                  { value, place: null },
                ]),
              ),
            }
          : row.point;
      const change = {
        ...checkOf(before.state, row.object),
        snapshot: SNAPSHOT,
        point,
        uses: waiting.entry,
        object: kind === "new point" ? null : row.object,
      };
      const log = await logText(f.env);
      for (const draft of [change, { ...change, taken: undefined }]) {
        assert.instanceOf(
          await rejection(() => store.saveResult(draft, lookup)),
          PaperInputError,
        );
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await store.paper(A, look), before);
      }
      assert.equal(
        (await store.saveResult({ ...change, taken: [] }, lookup)).kind,
        "saved",
      );
      const after = await store.paper(A, look);
      assert.isEmpty(after.waiting);
      await reopened(f.env, store, f.dataset, look);
    });
  }

  for (const kind of ["missing", "definite"] as const) {
    for (const scope of ["one row", "merged rows"] as const) {
      it(`O6 refuses a waiting answer at a foreign place for a ${kind} field in ${scope}`, async function () {
        const f = await provenancePair(A, kind);
        const answer = {
          value: num("5", "W"),
          place: {
            ...f.shown.first.place,
            source: "caption" as const,
            part: "Fig. 4",
          },
        };
        const waiting = await waitingAt(f, openValue([answer]));
        const look = scope === "merged rows" ? merged : undefined;
        const store = await reopened(f.env, f.store, f.dataset, look);
        const before = await store.paper(A, look);
        const [row] = before.rows;
        assert.equal(row.object, f.shown.object);
        const log = await logText(f.env);
        const change = {
          ...checkOf(before.state, row.object),
          snapshot: SNAPSHOT,
          point: {
            ...row.point,
            values: {
              ...row.point.values,
              [power]: waiting.point.values[power],
              [pump]: answer,
            },
          },
          uses: waiting.entry,
          taken: [power],
        };
        assert.instanceOf(
          await rejection(() => store.saveResult(change, look && (() => look))),
          PaperInputError,
        );
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await store.paper(A, look), before);
        await reopened(f.env, store, f.dataset, look);
      });
    }
  }

  for (const addition of [false, true]) {
    const form = addition ? "addition" : "point";

    it(
      "O7 exposes each source version in a mixed-source open " + form,
      async function () {
        const f = await scenario(addition, pump, [
          { ...PDF, version: "preprint" },
          { ...PDF2, version: "supplement" },
        ]);
        const { object } = await f.receive({ [pump]: acrossPages() });
        const { row } = await target(f.store, object);
        assert.notProperty(row.versions, pump);
        assert.deepEqual(openAnswerVersions(row), {
          [pump]: ["preprint", "supplement"],
        });
      },
    );

    for (const where of ["answer", "evidence"] as const) {
      it(`O9 replays an open ${form} when its ${where} page loses its label, but distinguishes a new page`, async function () {
        const sources: Source[] = [
          { ...PDF, version: "published" },
          { ...PDF2, version: "supplement" },
        ];
        const f = await scenario(addition, pump, sources);
        const now = { ...current(), pdfs: [PDF, PDF2], pages: sourcePages() };
        const original = replayOpenValue(where, "none");
        const draft = f.draft({ [pump]: original.held });
        const request = (change: "label" | "page") =>
          f.draft({ [pump]: replayOpenValue(where, change).held });
        const receipt = taken(
          await f.store.readings("Claude").submit(draft, now),
        );
        const unreadable = { ...now, pages: sourcePages() };
        unreadable.pages.find(
          ({ pdf }) => pdf.key === original.place.pdf.key,
        )!.pages[original.place.page] = null;
        const log = await logText(f.env);
        const verify = async (store: PaperStore) => {
          assert.deepEqual(
            await store.readings("Claude").submit(request("label"), unreadable),
            receipt,
          );
          assert.equal(await logText(f.env), log);
        };
        await verify(f.store);
        const store = await reopened(
          f.env,
          f.store,
          f.dataset,
          undefined,
          verify,
        );
        const changed = await store
          .readings("Claude")
          .submit(request("page"), now);
        if (addition) {
          assert.deepEqual(changed, {
            kind: "refused",
            faults: [
              {
                point: null,
                addition: 0,
                field: pump,
                reason: "already-there",
              },
            ],
          });
          assert.equal(await logText(f.env), log);
        } else {
          assert.notEqual(
            taken(changed).readings[0].entry,
            receipt.readings[0].entry,
          );
          assert.notEqual(await logText(f.env), log);
          await reopened(f.env, store, f.dataset);
        }
      });
    }

    it(`O1/O3 retains separate pages, labels and indexed findings in a ${form}, and replays the receipt`, async function () {
      const f = await scenario(addition, pump, [
        { ...PDF, version: "preprint" },
        { ...PDF2, version: "supplement" },
      ]);
      const expected = acrossPages();
      const request = f.draft({ [pump]: expected });
      const receipt = taken(await f.submit(request));
      const received = (addition ? receipt.additions : receipt.readings)[0];
      const object = addition ? f.object : receipt.readings[0].object;
      const { row } = await target(f.store, object);
      assert.sameDeepMembers(received.doubts, openDoubts);
      assert.deepEqual(row.point.values[pump], expected);
      assert.sameDeepMembers(row.doubts, openDoubts);
      assert.equal(row.state, "doubtful");
      assert.deepEqual(await f.store.toLookAt(f.dataset), [A]);
      const log = await logText(f.env);
      assert.deepEqual(await f.submit(request), receipt);
      assert.equal(await logText(f.env), log);
    });

    for (const [name, reason, answer] of answerFaults) {
      it(`O2 refuses ${name} in a ${form} without writing`, async function () {
        const f = await scenario(addition);
        const field = reason === "unknown-field" ? "unknown-open-field" : pump;
        await f.refuses(f.draft(answer()), {
          ...location(addition),
          field,
          reason,
        });
      });
    }

    it(`O3 applies limits by answer and skips contradictions for a ${form}`, async function () {
      const f = await scenario(addition);
      const field = (await f.store.fields())[pump];
      if (field.type.kind !== "number") throw new Error("Expected pump power");
      await f.store.saveField(pump, {
        ...field,
        type: { ...field.type, limits: { low: 0.06, high: 10 } },
      });
      const [first, second] = openValue().value.answers;
      const { object, doubts } = await f.receive({
        [pump]: openValue([
          { ...first, value: num("50", "mW") },
          { ...second, value: num("75", "mW") },
        ]),
      });
      const expected = [
        ...openDoubts,
        { field: pump, reason: "outside-limits" as const, answer: 0 },
      ];
      assert.sameDeepMembers(doubts, expected);
      assert.sameDeepMembers(
        (await target(f.store, object)).row.doubts,
        expected,
      );
    });

    it(`O4 marks an open ${form}'s field looked for and refuses a fill`, async function () {
      const f = await scenario(addition);
      const { object } = await f.receive();
      const { row } = await target(f.store, object);
      assert.equal(row.known[pump], "open");
      assert.isEmpty(missingOf(row, [pump]));
      await f.refuses(
        input(f.dataset, {
          run: "fill an open field",
          seen: [PDF, PDF2],
          additions: [{ result: object, values: { [pump]: held("2", "W") } }],
        }),
        { point: null, addition: 0, field: pump, reason: "already-there" },
      );
    });

    it(`O5 refuses a dismissed ${form} with equivalent answers but accepts differences`, async function () {
      const f = await scenario(addition);
      const { entry } = await f.receive();
      await f.dismiss(entry);
      for (const [variant, values] of matchingOpenValues())
        await f.refuses(f.draft(values, variant), {
          ...location(addition),
          field: addition ? pump : null,
          reason: "refused-by-user",
        });
      for (const [variant, values] of differentOpenValues()) {
        const receipt = taken(await f.submit(f.draft(values, variant)));
        if (addition) await f.dismiss(receipt.additions[0].entry);
      }
    });

    it(`O5 refuses equivalent points after removing a row with an open ${form}`, async function () {
      const f = await scenario(addition);
      const { object } = await f.receive();
      const { row } = await target(f.store, object);
      assert.equal((await save(f.store, row, "removed")).kind, "saved");
      assert.isEmpty((await f.store.paper(A)).rows);
      await f.checkpoint();
      const pointDraft = (variant: string, values: Values) => ({
        ...f.draft(values, variant),
        additions: [],
        points: [pointWith(values)],
      });
      for (const [variant, values] of matchingOpenValues()) {
        await f.refuses(pointDraft(variant, values), {
          point: 0,
          field: null,
          reason: "refused-by-user",
        });
        if (addition)
          await f.refuses(f.draft(values, variant), {
            point: null,
            addition: 0,
            field: null,
            reason: "no-such-result",
          });
      }
      for (const [variant, values] of differentOpenValues())
        assert.isTrue(taken(await f.submit(pointDraft(variant, values))).waits);
    });
  }

  it("O4/O6 keeps a checked row's open addition beside a rename until dismissal", async function () {
    const f = await scenario(true);
    const prior = await target(f.store, f.object);
    const stale = checkOf(prior.view.state, f.object);
    assert.equal((await f.store.check(stale)).kind, "saved");
    await f.checkpoint();
    const checked = await target(f.store, f.object);
    assert.equal(checked.row.state, "checked");
    const { object, entry } = await f.receive();
    const before = await target(f.store, object);
    const log = await logText(f.env);
    assert.deepEqual(await f.store.check(checkOf(checked.view.state, object)), {
      kind: "changed",
      view: before.view,
    });
    assert.deepEqual(
      await save(f.store, checked.row, checked.row.point, checked.view.state),
      { kind: "changed", view: before.view },
    );
    assert.deepEqual(await f.store.check(checkOf(before.view.state, object)), {
      kind: "open",
      view: before.view,
    });
    assert.equal(await logText(f.env), log);
    assert.deepEqual(await f.store.paper(A), before.view);
    assert.equal(
      (
        await save(f.store, before.row, {
          ...before.row.point,
          name: "User name",
        })
      ).kind,
      "saved",
    );
    const verify = async () => {
      const { row } = await target(f.store, object);
      assert.isTrue(row.checkedBefore);
      assert.deepEqual(row.added, [pump]);
      assert.equal(row.known[pump], "open");
      assert.deepEqual(row.point.values[pump], openValue());
      assert.sameDeepMembers(row.doubts, openDoubts);
      assert.equal(row.state, "doubtful");
      assert.equal(fieldState(row, power), "checked");
      assert.equal(fieldState(row, pump), "doubtful");
    };
    await verify();
    await f.checkpoint();
    await verify();
    await f.dismiss(entry);
    const { row } = await target(f.store, object);
    assert.deepEqual(missingOf(row, [pump]), [pump]);
    assert.notProperty(row.point.values, pump);
    assert.isEmpty(row.doubts);
    assert.equal(row.point.name, "User name");
    assert.equal(row.state, "checked");
  });

  for (const origin of [
    "reading",
    "checked addition",
    "clean answer in a checked addition",
  ] as const) {
    it(`O6 takes an answer directly from a ${origin} with its own findings and check state`, async function () {
      const addition = origin !== "reading";
      const clean = origin === "clean answer in a checked addition";
      const field = clean ? duration : pump;
      const f = await scenario(addition, field, [
        { ...PDF, version: "preprint" },
        { ...PDF2, version: "supplement" },
      ]);
      if (addition) {
        const { view } = await target(f.store, f.object);
        assert.equal(
          (await f.store.check(checkOf(view.state, f.object))).kind,
          "saved",
        );
        await f.checkpoint();
      }
      const [first, second] = acrossPages().value.answers;
      const openHeld = clean
        ? openValue([
            { value: num("8", "ns"), place: first.place },
            { value: num("9", "ns"), place: second.place },
          ])
        : acrossPages();
      const { object, doubts } = await f.receive({ [field]: openHeld });
      const { row, view } = await target(f.store, object);
      if (addition) {
        assert.isTrue(row.checkedBefore);
        assert.equal(fieldState(row, power), "checked");
      }
      const log = await logText(f.env);
      assert.deepEqual(await f.store.check(checkOf(view.state, object)), {
        kind: "open",
        view,
      });
      assert.equal(await logText(f.env), log);
      assert.deepEqual(await f.store.paper(A), view);
      const selected = openHeld.value.answers[clean || !addition ? 0 : 1];
      const expected: Doubt[] = clean
        ? []
        : [{ field, reason: addition ? "from-figure" : "not-on-page" }];
      if (clean)
        assert.sameDeepMembers(doubts, [
          { field, reason: "to-verify" },
          { field, reason: "from-figure", answer: 1 },
        ]);
      assert.equal(
        (
          await save(f.store, row, {
            ...row.point,
            values: { ...row.point.values, [field]: selected },
          })
        ).kind,
        "saved",
      );
      const verify = async () => {
        const { row } = await target(f.store, object);
        assert.deepEqual(row.point.values[field], selected);
        assert.equal(row.known[field], "found");
        assert.equal(
          row.versions[field],
          addition && !clean ? "supplement" : "preprint",
        );
        if (addition) assert.equal(row.versions[power], "published");
        assert.deepEqual(row.doubts, expected);
        assert.equal(row.state, clean ? "not-checked" : "doubtful");
        assert.notProperty(row, "checkedBefore");
        assert.isEmpty(row.added);
        for (const key of Object.keys(row.point.values))
          assert.equal(
            fieldState(row, key),
            !clean && key === field ? "doubtful" : "not-checked",
          );
      };
      await verify();
      await f.checkpoint();
      await verify();
      const fresh = await target(f.store, object);
      assert.equal(
        (await f.store.check(checkOf(fresh.view.state, object))).kind,
        "saved",
      );
      await f.checkpoint();
      assert.equal((await target(f.store, object)).row.state, "checked");
    });
  }

  for (const ending of [
    "typed",
    "not-reported",
    "empty",
    "value at an evidence place",
  ] as const) {
    const name =
      ending === "value at an evidence place"
        ? "O6 refuses to end an open value with a value at an evidence place"
        : `O6 ends an open value when the user saves it as ${ending}`;
    it(name, async function () {
      const f = await scenario(false);
      const [answer] = openValue().value.answers;
      const evidence = { ...answer.place, source: "caption" as const };
      const { object } = await f.receive({
        [pump]: openValue(undefined, [evidence]),
      });
      const { row } = await target(f.store, object);
      const values = { ...row.point.values };
      if (ending === "empty") delete values[pump];
      else
        values[pump] =
          ending === "not-reported"
            ? absent
            : ending === "typed"
              ? { value: num("5", "W"), place: null }
              : { value: answer.value, place: evidence };
      const draft = { ...row.point, values };
      if (ending === "value at an evidence place") {
        const log = await logText(f.env);
        const verify = async (store: PaperStore) => {
          const before = await store.paper(A);
          assert.instanceOf(
            await rejection(() => save(store, row, draft)),
            PaperInputError,
          );
          assert.equal(await logText(f.env), log);
          assert.deepEqual(await store.paper(A), before);
        };
        await verify(f.store);
        await reopened(f.env, f.store, f.dataset, undefined, verify);
        return;
      }
      assert.equal((await save(f.store, row, draft)).kind, "saved");
      const after = (await target(f.store, object)).row;
      assert.deepEqual(after.point.values, values);
      assert.equal(
        after.known[pump],
        ending === "empty" || ending === "not-reported" ? ending : "found",
      );
      assert.isEmpty(
        after.doubts,
        "evidence alone does not carry an answer's finding",
      );
      assert.equal(after.state, "not-checked");
      assert.notProperty(after.versions, pump);
      await f.checkpoint();
    });
  }

  it("O6 keeps a finding when a checked row saves an unchecked addition without its place", async function () {
    const f = await scenario(true);
    const prior = await target(f.store, f.object);
    assert.equal(
      (await f.store.check(checkOf(prior.view.state, f.object))).kind,
      "saved",
    );
    await f.checkpoint();
    const reading = held("2", "W");
    const { doubts } = await f.receive({
      [pump]: {
        ...reading,
        place: { ...reading.place!, source: "figure" },
      },
    });
    assert.deepEqual(doubts, [{ field: pump, reason: "from-figure" }]);
    const { row } = await target(f.store, f.object);
    assert.isTrue(row.checkedBefore);
    assert.deepEqual(row.added, [pump]);
    const withoutPlace = { value: reading.value, place: null };
    assert.equal(
      (
        await save(f.store, row, {
          ...row.point,
          values: { ...row.point.values, [pump]: withoutPlace },
        })
      ).kind,
      "saved",
    );
    const verify = async (store: PaperStore) => {
      const { row } = await target(store, f.object);
      assert.deepEqual(row.point.values[pump], withoutPlace);
      assert.deepEqual(row.doubts, doubts);
      assert.equal(row.state, "doubtful");
      assert.isEmpty(row.added);
      assert.notProperty(row, "checkedBefore");
      assert.notProperty(row.versions, pump);
      const [entry] = (await acts(f.env)).at(-1)!.entries;
      const body = entry.body as Extract<ResultBody, { checked: boolean }>;
      assert.isFalse(body.checked);
      assert.notProperty(body.from, pump);
    };
    await verify(f.store);
    await reopened(f.env, f.store, f.dataset, undefined, verify);
  });

  it("O6 keeps a reading's open value on an unrelated save and refuses any invention or alteration", async function () {
    const f = await scenario(false);
    const [first, second] = openValue().value.answers;
    const against = [{ ...first.place, source: "caption" as const }];
    const original = openValue(undefined, against);
    const { object } = await f.receive({ [pump]: original });
    const { row } = await target(f.store, object);
    const named = { ...row.point, name: "User name" };
    assert.equal((await save(f.store, row, named)).kind, "saved");
    await f.checkpoint();
    const { row: kept, view } = await target(f.store, object);
    assert.deepEqual(kept.point, named);
    assert.sameDeepMembers(kept.doubts, openDoubts);
    assert.equal(kept.state, "doubtful");
    const before = await logText(f.env);
    const rejects = async (
      point: typeof named,
      object: string | null,
      label: string,
    ) => {
      assert.instanceOf(
        await rejection(() =>
          f.store.saveResult({
            paper: A,
            state: view.state,
            snapshot: SNAPSHOT,
            object,
            point,
          }),
        ),
        PaperInputError,
        label,
      );
      assert.equal(await logText(f.env), before, label);
      assert.deepEqual(await f.store.paper(A), view, label);
    };
    // Nothing else of this point may be refused: no value with a place.
    await rejects(
      { ...named, values: { [pump]: original } },
      null,
      "an open value entered by hand",
    );
    const moved: Values = { ...named.values, "incident-pump-power": original };
    delete moved[pump];
    await rejects(
      { ...named, values: moved },
      object,
      "moved to another field",
    );
    for (const [label, replacement] of [
      [
        "changed value",
        openValue([{ ...first, value: num("4", "W") }, second], against),
      ],
      [
        "changed answer place",
        openValue(
          [first, { ...second, place: { ...second.place, part: "Fig. 3" } }],
          against,
        ),
      ],
      ["reordered answers", openValue([second, first], against)],
      ["omitted answer", openValue([first], against)],
      ["omitted evidence", openValue()],
    ] as const)
      await rejects(
        { ...named, values: { ...named.values, [pump]: replacement } },
        object,
        label,
      );
  });

  for (const use of ["promotion", "taken"] as const) {
    it(`O6 keeps an open waiting reading's findings through ${use}`, async function () {
      const f = await scenario(true);
      const { row: base, view: before } = await target(f.store, f.object);
      assert.equal(
        (await f.store.check(checkOf(before.state, f.object))).kind,
        "saved",
      );
      await f.checkpoint();
      const receipt = taken(
        await f.submit({
          ...f.draft({}, "waiting"),
          additions: [],
          points: [pointWith({ [pump]: openValue() })],
        }),
      );
      assert.isTrue(receipt.waits);
      const view = await f.store.paper(A);
      assert.lengthOf(view.waiting, 1);
      const [waiting] = view.waiting;
      assert.equal(waiting.entry, receipt.readings[0].entry);
      const object = use === "promotion" ? waiting.object : base.object;
      const point =
        use === "promotion"
          ? waiting.body.point!
          : {
              ...base.point,
              values: {
                ...base.point.values,
                [pump]: waiting.body.point!.values[pump],
              },
            };
      const change = {
        ...checkOf(view.state, object),
        snapshot: SNAPSHOT,
        point,
        ...(use === "taken" && { uses: waiting.entry, taken: [pump] }),
      };
      const beforeSave = await logText(f.env);
      const changed = {
        ...point,
        values: {
          ...point.values,
          [pump]: openValue(openValue().value.answers.slice(0, 1)),
        },
      };
      assert.instanceOf(
        await rejection(() =>
          f.store.saveResult({ ...change, point: changed }),
        ),
        PaperInputError,
      );
      assert.equal(await logText(f.env), beforeSave);
      assert.deepEqual(await f.store.paper(A), view);
      assert.equal((await f.store.saveResult(change)).kind, "saved");
      await f.checkpoint();
      const after = await target(f.store, object);
      assert.isEmpty(after.view.waiting);
      assert.deepEqual(after.row.point, point);
      assert.equal(after.row.known[pump], "open");
      assert.sameDeepMembers(after.row.doubts, openDoubts);
      assert.equal(after.row.state, "doubtful");
    });
  }

  for (const outcome of [
    "takes an open answer",
    "keeps the open value",
    "keeps the definite value",
  ] as const) {
    it(`O6 ${outcome} with its published version after using only a preprint's output power`, async function () {
      const f = await scenario(false, pump, [{ ...PDF, version: "published" }]);
      const primary = openValue();
      const original =
        outcome === "keeps the definite value" ? held("2", "W") : primary;
      const { object } = await f.receive({ [pump]: original });
      const { row: before } = await target(f.store, object);
      assert.equal(before.versions[pump], "published");

      const other = pointWith({
        [power]: held("38", "mW"),
        [pump]: held("5", "W"),
      });
      const receipt = taken(
        await f.submit({
          ...f.draft({}, "preprint correction"),
          points: [other],
          sources: [{ ...PDF, version: "preprint" }],
        }),
      );
      assert.isTrue(receipt.waits);
      const { view, row } = await target(f.store, object);
      const point = {
        ...row.point,
        values: { ...row.point.values, [power]: other.values[power] },
      };
      const used = await f.store.saveResult({
        ...checkOf(view.state, object),
        snapshot: SNAPSHOT,
        point,
        uses: receipt.readings[0].entry,
        taken: [power],
      });
      assert.equal(used.kind, "saved");
      let expected = original;
      if (outcome === "takes an open answer") {
        await f.checkpoint();
        const retained = (await target(f.store, object)).row;
        assert.deepEqual(retained.point.values[pump], primary);
        expected = primary.value.answers[0];
        assert.equal(
          (
            await save(f.store, retained, {
              ...retained.point,
              values: { ...retained.point.values, [pump]: expected },
            })
          ).kind,
          "saved",
        );
      }

      const verify = async () => {
        const { row, view } = await target(f.store, object);
        assert.isEmpty(view.waiting);
        assert.deepEqual(row.point.values[pump], expected);
        assert.deepEqual(row.point.values[power], other.values[power]);
        assert.equal(row.versions[power], "preprint");
        assert.equal(row.versions[pump], "published");
      };
      await verify();
      await f.checkpoint();
      await verify();
    });
  }

  for (const [outcome, initial, waiting, take, takeAnswer] of [
    [
      "takes an original answer after using output power",
      "open",
      "definite",
      false,
      true,
    ],
    [
      "keeps an open value despite an equal waiting answer",
      "open",
      "definite",
      false,
    ],
    ["keeps an identical open value", "open", "open", false],
    [
      "takes an original answer after keeping an identical open value",
      "open",
      "open",
      false,
      true,
    ],
    ["keeps an identical definite value", "definite", "definite", false],
    ["explicitly takes an identical open value", "open", "open", true],
    [
      "takes an answer after explicitly taking an identical open value",
      "open",
      "open",
      true,
      true,
    ],
    [
      "explicitly takes an identical definite value",
      "definite",
      "definite",
      true,
    ],
    [
      "keeps an identical definite value from a checked-in addition",
      "addition",
      "definite",
      false,
    ],
  ] as const) {
    it(
      "O6 records the chosen source when the user " + outcome,
      async function () {
        const f = await scenario(initial === "addition", pump, [
          { ...PDF, version: "published" },
        ]);
        const open = openValue();
        const [answer] = open.value.answers;
        const original = initial === "open" ? open : answer;
        const { object, entry } = await f.receive({ [pump]: original });
        const markChecked = async () => {
          const { view } = await target(f.store, object);
          assert.equal(
            (await f.store.check(checkOf(view.state, object))).kind,
            "saved",
          );
          await f.checkpoint();
          const { row } = await target(f.store, object);
          assert.equal(row.state, "checked");
          assert.isEmpty(row.added);
        };
        if (initial === "addition") await markChecked();
        const other = pointWith({
          [power]: held("38", "mW"),
          [pump]: waiting === "open" ? open : answer,
        });
        const receipt = taken(
          await f.submit({
            ...f.draft({}, "same evidence from a preprint"),
            additions: [],
            points: [other],
            sources: [{ ...PDF, version: "preprint" }],
          }),
        );
        assert.isTrue(receipt.waits);
        const waitingEntry = receipt.readings[0].entry;
        const { view, row } = await target(f.store, object);
        const changedPoint = {
          ...row.point,
          values: { ...row.point.values, [power]: other.values[power] },
        };
        assert.equal(
          (
            await f.store.saveResult({
              ...checkOf(view.state, object),
              snapshot: SNAPSHOT,
              point: changedPoint,
              uses: waitingEntry,
              taken: take ? [power, pump] : [power],
            })
          ).kind,
          "saved",
        );
        await f.checkpoint();
        if (takeAnswer) {
          const { row } = await target(f.store, object);
          assert.equal(
            (
              await save(f.store, row, {
                ...row.point,
                values: { ...row.point.values, [pump]: answer },
              })
            ).kind,
            "saved",
          );
        }
        const expected = takeAnswer ? answer : original;
        const verify = async () => {
          const { row } = await target(f.store, object);
          assert.deepEqual(row.point.values[pump], expected);
          assert.equal(row.versions[pump], take ? "preprint" : "published");
          const [result] = (await acts(f.env)).at(-1)!.entries;
          const { from } = result.body as { from?: Record<string, string> };
          assert.equal(from?.[pump], take ? waitingEntry : entry);
          if (expected.value.kind !== "open")
            assert.isUndefined(openAnswerVersions(row));
        };
        await verify();
        await f.checkpoint();
        await verify();
        const { row: used } = await target(f.store, object);
        assert.equal(used.versions[power], "preprint");
        if (expected.value.kind !== "open") {
          await markChecked();
          await verify();
          const { row: checked } = await target(f.store, object);
          assert.equal(
            (
              await save(f.store, checked, {
                ...checked.point,
                values: {
                  ...checked.point.values,
                  [power]: { value: num("47", "mW"), place: null },
                },
              })
            ).kind,
            "saved",
          );
          await verify();
          await f.checkpoint();
          await verify();
        }
      },
    );
  }

  for (const [originalKind, waitingKind] of [
    ["definite", "equal definite"],
    ["definite", "open with the answer"],
    ["definite", "different definite"],
    ["open", "equal definite"],
    ["open", "open with the answer"],
    ["open", "equal open"],
    ["open", "different definite"],
  ] as const) {
    for (const action of ["keep", "resolve", "take"] as const) {
      if (action === "resolve" && originalKind === "definite") continue;
      it(`O6 keeps field provenance and findings with explicit taken: ${action} from ${originalKind} with ${waitingKind} waiting`, async function () {
        const f = await scenario(false, pump, [
          { ...PDF, version: "published" },
        ]);
        const unresolved = openValue();
        const [first] = unresolved.value.answers;
        const original = originalKind === "open" ? unresolved : first;
        const waitingValue = {
          "equal definite": first,
          "open with the answer": openValue([first]),
          "equal open": unresolved,
          "different definite": { ...first, value: num("5", "W") },
        }[waitingKind];
        const { object, entry } = await f.receive({ [pump]: original });
        const incoming = pointWith({
          [pump]: waitingValue,
          [power]: held("38", "mW"),
        });
        const unreadable = sourcePages();
        unreadable[0].pages[0] = { ...unreadable[0].pages[0]!, blocks: [] };
        const receipt = taken(
          await f.submit(
            {
              ...f.draft({}, "waiting preprint"),
              points: [incoming],
              sources: [{ ...PDF, version: "preprint" }],
            },
            { ...current(), pdfs: [PDF, PDF2], pages: unreadable },
          ),
        );
        assert.isTrue(receipt.waits);
        const waitingEntry = receipt.readings[0].entry;
        const { row, view } = await target(f.store, object);
        const expected =
          action === "take"
            ? waitingValue
            : action === "resolve"
              ? first
              : original;
        const version = action === "take" ? "preprint" : "published";
        const origin = action === "take" ? waitingEntry : entry;
        const expectedDoubts: Doubt[] =
          action === "take"
            ? expected.value.kind === "open"
              ? [
                  { field: pump, reason: "to-verify" },
                  { field: pump, reason: "page-without-text", answer: 0 },
                  ...(waitingKind === "equal open"
                    ? [
                        {
                          field: pump,
                          reason: "from-figure" as const,
                          answer: 1,
                        },
                      ]
                    : []),
                ]
              : [{ field: pump, reason: "page-without-text" }]
            : expected.value.kind === "open"
              ? openDoubts
              : [{ field: pump, reason: "not-on-page" }];
        const result = await f.store.saveResult({
          ...checkOf(view.state, object),
          snapshot: SNAPSHOT,
          point: {
            ...row.point,
            values: {
              ...row.point.values,
              [pump]: expected,
              [power]: incoming.values[power],
            },
          },
          uses: waitingEntry,
          taken: action === "take" ? [power, pump] : [power],
        });
        assert.equal(result.kind, "saved");
        const verify = async (store: PaperStore, checked: boolean) => {
          const { row, view } = await target(store, object);
          assert.isEmpty(view.waiting);
          assert.deepEqual(row.point.values[pump], expected);
          assert.deepEqual(row.point.values[power], incoming.values[power]);
          assert.equal(row.versions[pump], version);
          assert.equal(row.versions[power], "preprint");
          assert.deepEqual(
            row.answerVersions,
            expected.value.kind === "open"
              ? { [pump]: expected.value.answers.map(() => version) }
              : undefined,
          );
          assert.sameDeepMembers(
            row.doubts.filter(({ field }) => field === pump),
            checked ? [] : expectedDoubts,
          );
          assert.equal(row.state, checked ? "checked" : "doubtful");
          const [saved] = (await acts(f.env)).at(-1)!.entries;
          const body = saved.body as Extract<ResultBody, { checked: boolean }>;
          assert.equal(body.from?.[pump], origin);
          assert.equal(body.from?.[power], waitingEntry);
        };
        await verify(f.store, false);
        let store = await reopened(
          f.env,
          f.store,
          f.dataset,
          undefined,
          (next) => verify(next, false),
        );
        if (expected.value.kind !== "open") {
          const view = await store.paper(A);
          assert.equal(
            (await store.check(checkOf(view.state, object))).kind,
            "saved",
          );
          await verify(store, true);
          store = await reopened(f.env, store, f.dataset, undefined, (next) =>
            verify(next, true),
          );
        }
        await close(store);
      });
    }
  }

  for (const [kind, mapped] of [
    ["open", false],
    ["open", true],
    ["definite", false],
    ["definite", true],
  ] as const) {
    const name = mapped
      ? "O6 does not infer a version for a placed field omitted from a provenance map"
      : "O6 opens a trial result with no recorded provenance and retains its inferred version";
    it(name + ` (${kind} value)`, async function () {
      const f = await scenario(false, pump, [{ ...PDF, version: "published" }]);
      const expected = kind === "open" ? openValue() : held("2", "W");
      const { object } = await f.receive({ [pump]: expected });
      const { row } = await target(f.store, object);
      const before = await logText(f.env);
      assert.equal(
        (await save(f.store, row, { ...row.point, name: "Trial result" })).kind,
        "saved",
      );
      const {
        number,
        entries: [entry],
      } = (await acts(f.env)).at(-1)!;
      const { from, ...body } = entry.body as Extract<
        ResultBody,
        { checked: boolean }
      >;
      const legacy = await environment();
      await IOUtils.writeUTF8(file(legacy, "log"), before);
      await close(await open(legacy));
      // Write the comparison entries directly to the log: one has no map,
      // and the other has a map that omits a field whose place is still present.
      const partial = Object.fromEntries(
        Object.entries(from!).filter(([field]) => field !== pump),
      );
      await append(legacy, {
        number,
        entries: [
          {
            ...entry,
            body: {
              ...body,
              ...(mapped && { from: partial }),
            },
          },
        ],
      });
      const verify = async (store: PaperStore) => {
        const { row, view } = await target(store, object);
        assert.equal(store.notices.notUnderstood, 0);
        assert.isEmpty(view.locked);
        assert.equal(row.entry, entry.id);
        assert.deepEqual(row.point.values[pump], expected);
        assert.equal(row.versions[power], "published");
        if (mapped) {
          assert.notProperty(row.versions, pump);
          assert.isFalse(
            row.answerVersions?.[pump]?.some((version) => version !== null) ??
              false,
          );
        } else {
          assert.equal(row.versions[pump], "published");
          if (kind === "open")
            assert.deepEqual(row.answerVersions?.[pump], [
              "published",
              "published",
            ]);
        }
      };
      const store = await open(legacy);
      await verify(store);
      await reopened(legacy, store, f.dataset, undefined, verify);
    });
  }

  it("O6 records provenance when choosing a legacy conflict head and leaves its addition beside it", async function () {
    const f = await scenario(true, duration, [
      { ...PDF, version: "supplement" },
    ]);
    const initial = await target(f.store, f.object);
    const initialLog = await logText(f.env);
    const initialAct = (await acts(f.env)).at(-1)!.number;
    assert.equal(
      (await f.store.check(checkOf(initial.view.state, f.object))).kind,
      "saved",
    );
    await f.checkpoint();
    const { row: own } = await target(f.store, f.object);
    const added = await f.receive({ [duration]: held("8", "ns") });
    const alternate = pointWith({
      [power]: held("38", "mW"),
      [duration]: held("9", "ns"),
    });
    const receipt = taken(
      await f.submit({
        ...f.draft({}, "other head's reading"),
        additions: [],
        points: [alternate],
        sources: [{ ...PDF, version: "preprint" }],
      }),
    );
    assert.isTrue(receipt.waits);
    const otherReading = receipt.readings[0].entry;
    const fork = resultEntry(
      {
        paper: A,
        snapshot: SNAPSHOT,
        point: alternate,
        checked: false,
        doubts: receipt.readings[0].doubts,
        readings: [otherReading],
        from: Object.fromEntries(
          Object.keys(alternate.values).map((field) => [field, otherReading]),
        ),
      } satisfies ResultBody,
      f.object,
      [initial.row.entry],
    );

    const legacy = await environment();
    await IOUtils.writeUTF8(file(legacy, "log"), initialLog);
    await close(await open(legacy));
    const later = (await acts(f.env)).filter(
      ({ number }) => number > initialAct,
    );
    const [choice, ...following] = later;
    const [head] = choice.entries;
    assert.equal(head.id, own.entry);
    const { from: _from, ...body } = head.body as Extract<
      ResultBody,
      { checked: boolean }
    >;
    await append(legacy, { ...choice, entries: [{ ...head, body }] });
    for (const act of following) await append(legacy, act);
    await append(legacy, { number: later.at(-1)!.number + 1, entries: [fork] });
    let store = await reopened(legacy, await open(legacy), f.dataset);
    const view = await store.paper(A);
    assert.lengthOf(view.conflicts, 1);
    const { results } = view.conflicts[0];
    assert.sameMembers(
      results.map(({ entry }) => entry),
      [head.id, fork.id],
    );
    const shown = results.find(({ entry }) => entry === head.id)!;
    assert.deepEqual(shown.added, [duration]);
    assert.equal(shown.versions[power], "published");
    assert.equal(shown.versions[duration], "supplement");
    assert.equal(
      (
        await store.saveResult({
          ...checkOf(view.state, f.object),
          snapshot: SNAPSHOT,
          point: shown.point,
          chosen: head.id,
        })
      ).kind,
      "saved",
    );

    const verify = async (store: PaperStore) => {
      const [saved] = (await acts(legacy)).at(-1)!.entries;
      const body = saved.body as Extract<ResultBody, { checked: boolean }>;
      assert.deepEqual(
        body.from,
        Object.fromEntries(
          Object.keys(own.point.values).map((field) => [
            field,
            initial.row.entry,
          ]),
        ),
      );
      assert.deepEqual(body.readings, [initial.row.entry]);
      assert.deepEqual(body.beside, [added.entry]);
      assert.deepEqual(body.point, own.point);
      const { row, view } = await target(store, f.object);
      assert.isEmpty(view.conflicts);
      assert.deepEqual(row.point, shown.point);
      assert.deepEqual(row.added, [duration]);
      assert.deepEqual(row.versions, shown.versions);
      assert.isTrue(row.checkedBefore);
    };
    await verify(store);
    store = await reopened(legacy, store, f.dataset, undefined, verify);
    await close(store);
  });

  it("O6 refuses a conflict choice changed only in its open value and keeps the exact choice", async function () {
    const f = await scenario(false);
    const { object } = await f.receive();
    const { row } = await target(f.store, object);
    assert.equal(
      (await save(f.store, row, { ...row.point, name: "Open result" })).kind,
      "saved",
    );
    await f.checkpoint();
    const last = (await acts(f.env)).at(-1)!;
    const [chosen] = last.entries;
    const fork = resultEntry(
      {
        paper: A,
        snapshot: SNAPSHOT,
        point: {
          ...row.point,
          name: "Settled elsewhere",
          values: {
            ...row.point.values,
            [pump]: { value: num("3", "W"), place: null },
          },
        },
        checked: true,
        doubts: [],
        readings: [row.entry],
      },
      object,
      [row.entry],
    );
    await close(f.store);
    await append(f.env, { number: last.number + 1, entries: [fork] });
    let store = await open(f.env);
    store = await reopened(f.env, store, f.dataset);
    const view = await store.paper(A);
    assert.lengthOf(view.conflicts, 1);
    const from = view.conflicts[0].results.find(
      ({ entry }) => entry === chosen.id,
    )!;
    assert.deepEqual(from.point.values[pump], openValue());
    const change = {
      ...checkOf(view.state, object),
      snapshot: SNAPSHOT,
      chosen: chosen.id,
      point: from.point,
    };
    const altered = {
      ...from.point,
      values: {
        ...from.point.values,
        [pump]: openValue(openValue().value.answers.slice().reverse()),
      },
    };
    const log = await logText(f.env);
    assert.instanceOf(
      await rejection(() => store.saveResult({ ...change, point: altered })),
      PaperInputError,
    );
    assert.equal(await logText(f.env), log);
    assert.deepEqual(await store.paper(A), view);
    assert.equal((await store.saveResult(change)).kind, "saved");
    store = await reopened(f.env, store, f.dataset);
    const after = await target(store, object);
    assert.isEmpty(after.view.conflicts);
    assert.deepEqual(after.row.point, from.point);
    assert.sameDeepMembers(after.row.doubts, openDoubts);
    assert.equal(after.row.state, "doubtful");
  });

  for (const [kind, competingField, checks, competing] of [
    ["open", "unasked", [false, true], ""],
    ["definite", "unasked", [false, true], ""],
    [
      "open",
      "found",
      [false],
      " when the other head has a definite value for the field",
    ],
    ["open", "empty", [false], " when the other head has left the field empty"],
  ] as const) {
    for (const checked of checks) {
      const priorState = checked ? "checked" : "unchecked";
      it(`O6 chooses a ${priorState} conflict head with its ${kind} addition${competing}`, async function () {
        const field = kind === "open" ? pump : duration;
        const f = await scenario(true, field);
        const initial = await target(f.store, f.object);
        const choice = checked
          ? await f.store.check(checkOf(initial.view.state, f.object))
          : await save(f.store, initial.row, {
              ...initial.row.point,
              name: "Chosen head",
            });
        assert.equal(choice.kind, "saved");
        await f.checkpoint();
        const own = (await target(f.store, f.object)).row;
        assert.equal(own.state, checked ? "checked" : "not-checked");
        const openHeld = openValue(undefined, [
          { ...openValue().value.answers[0].place, source: "caption" },
        ]);
        const measurement = kind === "open" ? openHeld : held("8", "ns");
        const doubts = kind === "open" ? openDoubts : [];
        const { entry } = await f.receive({ [field]: measurement });
        const otherValue = held("5", "W");
        const fork = resultEntry(
          {
            paper: A,
            snapshot: SNAPSHOT,
            ...(competingField === "empty" && { asked: [field] }),
            point: {
              ...own.point,
              name: "Other head",
              values: {
                ...own.point.values,
                [power]: held("93", "mW"),
                [energy]: held("7", "nJ"),
                ...(competingField === "found" && { [field]: otherValue }),
              },
            },
            checked: !checked,
            doubts: checked ? [{ field: power, reason: "not-on-page" }] : [],
            readings: [initial.row.entry],
          },
          f.object,
          [initial.row.entry],
        );
        const number = (await acts(f.env)).at(-1)!.number + 1;
        await close(f.store);
        await append(f.env, { number, entries: [fork] });
        let store = await reopened(f.env, await open(f.env), f.dataset);
        const view = await store.paper(A);
        assert.lengthOf(view.conflicts, 1);
        const { results } = view.conflicts[0];
        assert.sameMembers(
          results.map(({ entry }) => entry),
          [own.entry, fork.id],
        );
        const shown = results.find(({ entry }) => entry === own.entry)!;
        const other = results.find(({ entry }) => entry === fork.id)!;
        if (competingField === "found")
          assert.deepEqual(other.point.values[field], otherValue);
        else assert.notProperty(other.point.values, field);
        if (competingField !== "unasked")
          assert.equal(other.known[field], competingField);
        assert.deepEqual(shown.point, {
          ...own.point,
          values: { ...own.point.values, [field]: measurement },
        });
        assert.deepEqual(shown.added, [field]);
        assert.equal(shown.checkedBefore, checked ? true : undefined);

        const change = {
          ...checkOf(view.state, f.object),
          snapshot: SNAPSHOT,
          chosen: own.entry,
          point: shown.point,
        };
        const [first, second] = openHeld.value.answers;
        const altered =
          kind === "open"
            ? openValue(
                [
                  first,
                  { ...second, place: { ...second.place, part: "Fig. 3" } },
                ],
                openHeld.value.against,
              )
            : held("9", "ns");
        const log = await logText(f.env);
        assert.instanceOf(
          await rejection(() =>
            store.saveResult({
              ...change,
              point: {
                ...shown.point,
                values: { ...shown.point.values, [field]: altered },
              },
            }),
          ),
          PaperInputError,
        );
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await store.paper(A), view);

        assert.equal((await store.saveResult(change)).kind, "saved");
        const [settled] = (await acts(f.env)).at(-1)!.entries;
        assert.sameMembers(settled.previous, [own.entry, fork.id]);
        assert.deepInclude(settled.body as object, {
          point: own.point,
          checked,
          doubts: own.doubts,
          beside: [entry],
        });
        store = await reopened(f.env, store, f.dataset);
        const saved = await target(store, f.object);
        assert.isEmpty(saved.view.conflicts);
        assert.deepEqual(saved.row.point, shown.point);
        assert.equal(
          saved.row.known[field],
          kind === "open" ? "open" : "found",
        );
        assert.sameDeepMembers(saved.row.doubts, doubts);
        assert.deepEqual(saved.row.added, [field]);
        assert.equal(saved.row.versions[power], own.versions[power]);
        assert.equal(saved.row.versions[field], "preprint");
        assert.equal(
          saved.row.state,
          kind === "open" ? "doubtful" : "not-checked",
        );
        assert.equal(saved.row.checkedBefore, checked ? true : undefined);

        await store.dismiss([entry]);
        store = await reopened(f.env, store, f.dataset);
        const after = (await target(store, f.object)).row;
        assert.deepEqual(after.point, own.point);
        assert.deepEqual(after.doubts, own.doubts);
        assert.deepEqual(missingOf(after, [field]), [field]);
        assert.isEmpty(after.added);
        assert.notProperty(after.versions, field);
        assert.equal(after.state, own.state);
      });
    }
  }

  for (const corrected of [false, true]) {
    const scenarioName = corrected
      ? "a correction alone protects an open result from replacement"
      : "an untouched reading and its open addition return after dismissing their replacement";
    it(`O6 ${scenarioName}`, async function () {
      const f = await scenario(!corrected);
      const { object } = await f.receive();
      const { row } = await target(f.store, object);
      if (corrected) {
        assert.equal(
          (await save(f.store, row, { ...row.point, name: "User correction" }))
            .kind,
          "saved",
        );
        await f.checkpoint();
      }
      const before = (await target(f.store, object)).row;
      const pdf = { key: "EEEE5555", md5: "d".repeat(32) };
      const request = {
        ...f.draft({}, "new PDF"),
        additions: [],
        points: [withPdf(pointWith({ [pump]: held("5", "W") }), pdf)],
        seen: [pdf],
        sources: [{ ...pdf, version: "published" as const }],
      };
      const newer = taken(await f.submit(request, pages(pdf)));
      assert.equal(newer.waits, corrected);
      const view = await f.store.paper(A);
      if (corrected) {
        assert.deepEqual(view.rows, [before]);
        assert.equal(view.waiting[0].entry, newer.readings[0].entry);
      } else {
        assert.deepEqual(
          view.rows.map(({ object }) => object),
          [newer.readings[0].object],
        );
        assert.isEmpty(view.waiting);
        await f.dismiss(newer.readings[0].entry);
        assert.deepEqual((await target(f.store, object)).row, before);
        assert.deepEqual(before.added, [pump]);
        assert.deepEqual(before.point.values[pump], openValue());
        assert.sameDeepMembers(before.doubts, openDoubts);
      }
    });
  }

  for (const shownPaper of [A, B]) {
    const order = shownPaper === A ? "first" : "second";
    for (const action of [
      "keep",
      "take a definite value",
      "take an open value",
      "take own answer",
      "type",
    ] as const) {
      it(`O6 applies ${action} to both merged results with the ${order} one shown`, async function () {
        const f = await provenancePair(
          shownPaper,
          action === "type" ? "definite" : "open",
        );
        const whole =
          action === "take a definite value" || action === "take an open value";
        const first = f.shown.first;
        const waitingValue =
          action === "take an open value"
            ? openValue([first, { ...first, value: num("5", "W") }])
            : first;
        const waiting = await waitingAt(f, waitingValue);
        const store = await reopened(f.env, f.store, f.dataset, merged);
        const before = await store.paper(A, merged);
        assert.deepEqual(
          before.rows.map(({ object }) => object),
          [f.shown.object],
        );
        const [shown] = before.rows;
        const typed = num("4", "W");
        const draftValue = whole
          ? waiting.point.values[pump]
          : action === "take own answer"
            ? first
            : action === "type"
              ? {
                  value: typed,
                  place: first.place,
                  placeOfEarlier: true as const,
                }
              : shown.point.values[pump];
        const actCount = (await acts(f.env)).length;
        const saved = await store.saveResult(
          {
            ...checkOf(before.state, shown.object),
            snapshot: shown.snapshot,
            point: {
              ...shown.point,
              values: {
                ...shown.point.values,
                [pump]: draftValue,
                [power]: waiting.point.values[power],
              },
            },
            uses: waiting.entry,
            taken: whole ? [power, pump] : [power],
          },
          () => merged,
        );
        assert.equal(saved.kind, "saved");
        const log = await acts(f.env);
        assert.lengthOf(log, actCount + 1);
        const [last] = log.slice(-1);
        assert.sameMembers(
          last.entries.map(({ object }) => object),
          f.rows.map(({ object }) => object),
        );
        const verify = async (next: PaperStore) => {
          const stillMerged = await next.paper(A, merged);
          assert.lengthOf(stillMerged.rows, 1);
          assert.isEmpty(stillMerged.waiting);
          for (const prior of f.rows) {
            const { row } = await target(next, prior.object, prior.paper);
            const expected = whole
              ? waiting.point.values[pump]
              : action === "take own answer"
                ? prior.first
                : action === "type"
                  ? {
                      value: typed,
                      place: prior.first.place,
                      placeOfEarlier: true,
                    }
                  : prior.row.point.values[pump];
            const oldDoubts = prior.row.doubts.filter(
              ({ field }) => field === pump,
            );
            const doubts = whole
              ? waiting.doubts.filter(({ field }) => field === pump)
              : action === "type"
                ? []
                : action === "take own answer"
                  ? oldDoubts
                      .filter(({ answer }) => answer === 0)
                      .map(({ field, reason }) => ({ field, reason }))
                  : oldDoubts;
            const version = whole ? "supplement" : prior.version;
            assert.deepEqual(row.point.values[pump], expected);
            assert.equal(row.versions[pump], version);
            assert.deepEqual(
              row.answerVersions,
              expected.value.kind === "open"
                ? { [pump]: expected.value.answers.map(() => version) }
                : undefined,
            );
            assert.sameDeepMembers(row.doubts, doubts);
            assert.equal(row.state, doubts.length ? "doubtful" : "not-checked");
            assert.deepEqual(
              row.point.values[power],
              waiting.point.values[power],
            );
            assert.equal(row.versions[power], "supplement");
            const entry = last.entries.find(
              ({ object }) => object === row.object,
            )!;
            const body = entry.body as Extract<
              ResultBody,
              { checked: boolean }
            >;
            assert.equal(
              body.from?.[pump],
              whole ? waiting.entry : prior.origin,
            );
            assert.equal(body.from?.[power], waiting.entry);
            assert.isFalse(body.checked);
            if (stillMerged.rows[0].object === row.object)
              assert.deepEqual(stillMerged.rows[0], row);
          }
        };
        await verify(store);
        await reopened(f.env, store, f.dataset, merged, verify);
      });
    }
  }

  for (const kind of ["definite", "added"] as const) {
    const origin =
      kind === "added" ? "an unchecked addition" : "the hidden reading";
    for (const shownPaper of [A, B]) {
      const order = shownPaper === A ? "first" : "second";
      for (const decision of ["left alone", "confirmed", "removed"] as const) {
        for (const exact of [true, false]) {
          const outcome = exact
            ? "keeps the exact hidden value"
            : "keeps the hidden place of a changed value";
          it(`O6 ${outcome} from ${origin} when the ${order} result is shown and its place is ${decision}`, async function () {
            const f = await provenancePair(shownPaper, kind, true);
            const view = await f.store.paper(A, merged);
            assert.deepEqual(
              view.rows.map(({ object }) => object),
              [f.shown.object],
            );
            const [row] = view.rows;
            const typed = {
              value: exact ? f.hidden.first.value : num("4", "W"),
              place: decision === "removed" ? null : f.shown.first.place,
              ...(decision !== "removed" && { placeOfEarlier: true as const }),
            };
            const count = (await acts(f.env)).length;
            const saved = await f.store.saveResult(
              {
                ...checkOf(view.state, row.object),
                snapshot: row.snapshot,
                ...(decision === "confirmed" && { confirmed: [pump] }),
                point: {
                  ...row.point,
                  values: { ...row.point.values, [pump]: typed },
                },
              },
              () => merged,
            );
            assert.equal(saved.kind, "saved");
            const log = await acts(f.env);
            assert.lengthOf(log, count + 1);
            const { entries } = log.at(-1)!;
            assert.sameMembers(
              entries.map(({ object }) => object),
              [f.shown.object, f.hidden.object],
            );
            const bodyOf = (object: string) =>
              entries.find((entry) => entry.object === object)!.body as Extract<
                ResultBody,
                { checked: boolean }
              >;
            const verify = async (store: PaperStore) => {
              const { row: shown } = await target(
                store,
                f.shown.object,
                f.shown.paper,
              );
              const { row: hidden } = await target(
                store,
                f.hidden.object,
                f.hidden.paper,
              );
              assert.deepEqual(
                shown.point.values[pump],
                decision === "confirmed"
                  ? { value: typed.value, place: typed.place }
                  : typed,
              );
              assert.equal(
                shown.versions[pump],
                typed.place ? f.shown.version : undefined,
              );
              assert.equal(
                bodyOf(shown.object).from?.[pump],
                typed.place ? f.shown.origin : undefined,
              );
              assert.deepEqual(
                hidden.point.values[pump],
                exact
                  ? f.hidden.first
                  : {
                      value: typed.value,
                      place: f.hidden.first.place,
                      placeOfEarlier: true,
                    },
              );
              assert.equal(hidden.versions[pump], f.hidden.version);
              assert.deepEqual(hidden.doubts, exact ? f.hidden.row.doubts : []);
              const body = bodyOf(hidden.object);
              if (exact) assert.equal(hidden.state, f.hidden.row.state);
              if (exact && kind === "added") {
                assert.deepEqual(hidden.added, [pump]);
                assert.isTrue(hidden.checkedBefore);
                assert.deepEqual(body.beside, [f.hidden.origin]);
                assert.notProperty(body.point.values, pump);
              } else {
                assert.isEmpty(hidden.added);
                assert.equal(body.from?.[pump], f.hidden.origin);
              }
            };
            await verify(f.store);
            await reopened(f.env, f.store, f.dataset, merged, verify);
          });
        }
      }
    }
  }

  for (const fromWaiting of [false, true]) {
    const title = fromWaiting
      ? "O6 takes a waiting reading's field for both equal merged results"
      : "O6 preserves each equal merged result's own open evidence and takes its first equal answer";
    it(title, async function () {
      const f = await setup([power, pump], [A, B]);
      let store = f.store;
      const [first, second] = openValue().value.answers;
      const peerFirst = {
        value: num("2000", "mW"),
        place: { ...second.place, pdf: PDF2 },
      };
      const peerSecond = { ...first, place: { ...first.place, pdf: PDF2 } };
      const original = openValue(undefined, [
        { ...first.place, source: "caption" },
      ]);
      const peer = openValue(
        [
          peerFirst,
          peerSecond,
          { ...second, place: { ...peerSecond.place, source: "table" } },
        ],
        [{ ...peerSecond.place, source: "figure", part: "Fig. 3" }],
      );
      const ids: string[] = [];
      for (const [paper, pdf, value, version] of [
        [A, PDF, original, "published"],
        [B, PDF2, peer, "preprint"],
      ] as const) {
        const point = withPdf(pointWith({ [pump]: value }), pdf);
        if (paper === A) point.name = "First draft";
        const receipt = taken(
          await store.readings("Claude").submit(
            input(f.dataset, {
              paper,
              seen: [pdf],
              sources: [{ ...pdf, version }],
              points: [point],
            }),
            pages(pdf),
          ),
        );
        ids.push(receipt.readings[0].object);
        store = await reopened(f.env, store, f.dataset);
      }
      const [a, b] = ids;
      const beforeB = (await target(store, b, B)).row;
      const beforeA = (await target(store, a)).row;
      assert.deepInclude(beforeB.doubts, {
        field: pump,
        reason: "from-figure",
        answer: 0,
      });
      assert.deepInclude(beforeB.doubts, {
        field: pump,
        reason: "not-on-page",
        answer: 1,
      });
      assert.equal(
        (
          await save(store, beforeA, {
            ...beforeA.point,
            name: beforeB.point.name,
          })
        ).kind,
        "saved",
      );
      store = await reopened(f.env, store, f.dataset, merged);
      const rename = await store.paper(A, merged);
      assert.deepEqual(
        rename.rows.map(({ object }) => object),
        [a],
      );
      const shown = rename.rows[0];
      assert.equal(
        (
          await saveAt(
            store,
            A,
            shown,
            rename.state,
            { ...shown.point, name: "User name" },
            () => merged,
          )
        ).kind,
        "saved",
      );
      store = await reopened(f.env, store, f.dataset, merged);
      for (const [id, paper, previous] of [
        [a, A, beforeA],
        [b, B, beforeB],
      ] as const) {
        const { row } = await target(store, id, paper);
        assert.equal(row.point.name, "User name");
        assert.deepEqual(row.point.values[pump], previous.point.values[pump]);
        assert.deepEqual(row.doubts, previous.doubts);
      }
      let waiting: string | undefined;
      if (fromWaiting) {
        const answer = taken(
          await store.readings("Claude").submit(
            input(f.dataset, {
              run: "waiting with the same answer",
              sources: [{ ...PDF, version: "supplement" }],
              points: [pointWith({ [pump]: first })],
            }),
            pages(PDF),
          ),
        );
        assert.isTrue(answer.waits);
        waiting = answer.readings[0].entry;
        store = await reopened(f.env, store, f.dataset, merged);
      }
      const choosing = await store.paper(A, merged);
      assert.deepEqual(
        choosing.rows.map(({ object }) => object),
        [a],
      );
      const point = choosing.rows[0].point;
      const actsBefore = (await acts(f.env)).length;
      assert.equal(
        (
          await store.saveResult(
            {
              ...checkOf(choosing.state, a),
              snapshot: choosing.rows[0].snapshot,
              point: { ...point, values: { ...point.values, [pump]: first } },
              ...(waiting && { uses: waiting, taken: [pump] }),
            },
            () => merged,
          )
        ).kind,
        "saved",
      );
      const log = await acts(f.env);
      assert.lengthOf(log, actsBefore + 1);
      assert.sameMembers(
        log.at(-1)!.entries.map(({ object }) => object),
        [a, b],
      );
      const verifyRow = (
        row: Row,
        expected: Values[string],
        version: Source["version"],
        reason: DoubtReason,
      ) => {
        assert.deepEqual(row.point.values[pump], expected);
        assert.deepEqual(row.doubts, [{ field: pump, reason }]);
        assert.equal(row.versions[pump], version);
        assert.equal(row.state, "doubtful");
      };
      const verify = async (store: PaperStore) => {
        verifyRow(
          (await target(store, a)).row,
          first,
          fromWaiting ? "supplement" : "published",
          "not-on-page",
        );
        verifyRow(
          (await target(store, b, B)).row,
          fromWaiting ? first : peerFirst,
          fromWaiting ? "supplement" : "preprint",
          fromWaiting ? "not-on-page" : "from-figure",
        );
        if (waiting) assert.isEmpty((await store.paper(A, merged)).waiting);
      };
      await verify(store);
      await reopened(f.env, store, f.dataset, merged, verify);
    });
  }

  it("O7 omits an open chart coordinate and blocks computation from or over one", async function () {
    const rate = "repetition-rate";
    const f = await setup([power, rate, energy]);
    const answersOf = (numbers: string[], unit: string) =>
      numbers.map((number) => ({
        value: num(number, unit),
        place: held(number, unit).place!,
      }));
    const receipt = taken(
      await f.port.submit(
        input(f.dataset, {
          points: [
            pointWith({
              [rate]: held("10", "MHz"),
              [energy]: openValue(answersOf(["7", "8"], "nJ")),
            }),
            pointWith({
              [rate]: openValue(answersOf(["10", "20"], "MHz")),
              [energy]: absent,
            }),
            pointWith({ [rate]: held("10", "MHz"), [energy]: absent }),
          ],
        }),
        current(),
      ),
    );
    const store = await reopened(f.env, f.store, f.dataset);
    const { rows } = await store.rows(f.dataset);
    const [openEnergy, openRate, control] = receipt.readings.map(({ object }) =>
      rows.find((row) => row.object === object)!,
    );
    const fields = await store.fields();
    for (const row of [openEnergy, openRate])
      assert.deepEqual(valueOf(row, energy, fields), {
        reported: null,
        computed: null,
      });
    const chart = chartOf(
      rows,
      { ...DATASET.chart, y: energy, unit: "nJ" },
      fields,
      [],
    );
    assert.deepEqual(
      chart.marks.map(({ object, y }) => [object, y.computed]),
      [[control.object, true]],
    );
    assert.sameDeepMembers(
      chart.notDrawn,
      [openEnergy, openRate].map(({ object }) => ({ object, reason: "no-y" })),
    );
  });

  it("O7 groups a definite coordinate with an open group under unspecified", async function () {
    const f = await setup([power]);
    const choices = ["CW", "Q-switched"].map((choice) => ({
      value: { kind: "choice" as const, choice },
      place: held("2", "W").place!,
    }));
    const receipt = taken(
      await f.port.submit(
        input(f.dataset, {
          points: [pointWith({ [mode]: openValue(choices) }), pointWith({})],
        }),
        current(),
      ),
    );
    const store = await reopened(f.env, f.store, f.dataset);
    const { rows } = await store.rows(f.dataset);
    const chart = chartOf(
      rows,
      { ...DATASET.chart, group: mode },
      await store.fields(),
      [],
    );
    assert.deepEqual(chart.groups, [
      { kind: "value", name: "CW" },
      { kind: "unspecified" },
    ]);
    assert.sameDeepMembers(
      chart.marks.map(({ object, group }) => [object, group]),
      [
        [receipt.readings[0].object, 1],
        [receipt.readings[1].object, 0],
      ],
    );
  });

  it("O1 understands a logged addition with empty evidence", async function () {
    const f = await scenario(true);
    const value = openValue(undefined, []);
    const addition = loggedAddition({
      paper: A,
      result: f.object,
      values: { [pump]: value },
      asked: [pump],
      sources: [{ ...PDF, version: "published" }],
      seen: [PDF, PDF2],
      doubts: openDoubts,
      run: "empty evidence",
      guide: "1",
    });
    const number = (await acts(f.env)).at(-1)!.number + 1;
    await close(f.store);
    await append(f.env, { number, entries: [addition] });
    const store = await reopened(f.env, await open(f.env), f.dataset);
    assert.equal(store.notices.notUnderstood, 0);
    assert.deepEqual(await store.history(addition.object), [addition]);
    const { row, view } = await target(store, f.object);
    assert.isEmpty(view.locked);
    assert.deepEqual(row.added, [pump]);
    assert.deepEqual(row.point.values[pump], value);
  });

  it("O8 suppresses a computed pulse energy only when the checked result is locked", async function () {
    const rate = "repetition-rate";
    const f = await setup([power, rate]);
    const { object } = taken(
      await f.port.submit(
        input(f.dataset, {
          points: [pointWith({ [rate]: held("10", "MHz") })],
        }),
        current(),
      ),
    ).readings[0];
    let store = await reopened(f.env, f.store, f.dataset);
    const { view } = await target(store, object);
    assert.equal(
      (await store.check(checkOf(view.state, object))).kind,
      "saved",
    );
    store = await reopened(f.env, store, f.dataset);
    const original = (await target(store, object)).row;
    assert.equal(original.state, "checked");
    const initial = await logText(f.env);
    const number = (await acts(f.env)).at(-1)!.number + 1;
    await close(store);

    const valid = loggedAddition({
      paper: A,
      result: object,
      values: { [duration]: held("8", "ns") },
      asked: [duration],
      sources: [{ ...PDF, version: "published" }],
      seen: [PDF],
      doubts: [],
      run: "later measurement",
      guide: "1",
    });
    const malformed = {
      ...valid,
      body: {
        ...valid.body,
        values: { [energy]: openValue([]) },
        asked: [energy],
      },
    };
    const control = await environment();
    await IOUtils.writeUTF8(file(control, "log"), initial);
    await close(await open(control));
    await append(control, { number, entries: [valid] });
    await append(f.env, { number, entries: [malformed] });

    const chart = { ...DATASET.chart, y: energy, unit: "nJ" };
    for (const [locked, env] of [
      [false, control],
      [true, f.env],
    ] as const) {
      const log = await logText(env);
      let usualView: PaperView | undefined;
      for (const rebuild of [false, true]) {
        if (rebuild) await putDatabase(env);
        const store = await open(env);
        const { row, view } = await target(store, object);
        if (usualView) assert.deepEqual(view, usualView);
        usualView = view;
        assert.deepEqual(row.point.values[power], original.point.values[power]);
        assert.deepEqual(row.point.values[rate], original.point.values[rate]);
        assert.notProperty(row.point.values, energy);
        const fields = await store.fields();
        const energyOf = valueOf(row, energy, fields);
        assert.isNull(energyOf.reported);
        const drawn = chartOf([row], chart, fields, []);
        if (locked) {
          assert.equal(store.notices.notUnderstood, 1);
          assert.deepEqual(view.locked, [object]);
          assert.isTrue(row.locked);
          assert.isNull(energyOf.computed);
          assert.isEmpty(drawn.marks);
        } else {
          assert.equal(store.notices.notUnderstood, 0);
          assert.isEmpty(view.locked);
          assert.deepEqual(row.added, [duration]);
          assert.isNotNull(energyOf.computed);
          assert.closeTo(energyOf.computed!.value.value, 10.2e-9, 1e-17);
          assert.deepEqual(
            drawn.marks.map(({ object, y }) => [object, y.computed]),
            [[object, true]],
          );
        }
        assert.equal(await logText(env), log);
        await close(store);
      }
    }
  });

  for (const [kind, problem] of [
    ["reading", "a place beside the open value"],
    ["result", "a place beside the open value"],
    ["result", "an earlier-place mark on the open value"],
  ] as const) {
    it(`O1/O8 locks a logged ${kind} with ${problem}`, async function () {
      const f = await scenario(false);
      // `f.store` is another one after `receive`.
      const first = kind === "result" ? await f.receive() : undefined;
      const before = first && (await target(f.store, first.object)).row;
      const initial = await logText(f.env);
      let object: string;
      if (before) {
        object = before.object;
        assert.equal(
          (
            await save(f.store, before, {
              ...before.point,
              name: "Open result",
            })
          ).kind,
          "saved",
        );
        await f.checkpoint();
      } else {
        ({ object } = await f.receive());
      }
      const healthy = (await target(f.store, object)).row;
      assert.deepEqual(healthy.point.values[pump], openValue());
      const {
        number,
        entries: [entry],
      } = (await acts(f.env)).at(-1)!;
      assert.equal(entry.kind, kind);
      const valid = openValue();
      const held =
        problem === "a place beside the open value"
          ? { ...valid, place: valid.value.answers[0].place }
          : { ...valid, placeOfEarlier: true };
      const body = entry.body as { point: Row["point"] };
      const damaged = {
        ...entry,
        body: {
          ...body,
          point: {
            ...body.point,
            values: { ...body.point.values, [pump]: held },
          },
        },
      };

      const env = await environment();
      await IOUtils.writeUTF8(file(env, "log"), initial);
      await close(await open(env));
      await append(env, { number, entries: [damaged] });
      const log = await logText(env);
      for (const rebuild of [false, true]) {
        if (rebuild) await putDatabase(env);
        const store = await open(env);
        assert.equal(store.notices.notUnderstood, 1);
        assert.deepInclude(await store.history(object), {
          unknown: "body",
          stored: damaged,
        });
        const view = await store.paper(A);
        assert.deepEqual(view.locked, [object]);
        if (before) {
          assert.lengthOf(view.rows, 1);
          assert.deepEqual(view.rows[0], { ...before, locked: true });
        } else {
          assert.isEmpty(view.rows);
          assert.isEmpty(view.waiting);
        }
        const change = checkOf(view.state, object);
        assert.instanceOf(
          await rejection(() => store.check(change)),
          PaperInputError,
        );
        assert.instanceOf(
          await rejection(() =>
            store.saveResult({
              ...change,
              snapshot: SNAPSHOT,
              point: "removed",
            }),
          ),
          PaperInputError,
        );
        assert.equal(await logText(env), log);
        await close(store);
      }
    });
  }

  for (const problem of [
    "empty answers",
    "too many answers",
    "missing answer place",
    "open answer",
    "not reported answer",
    "too many evidence places",
    "bad evidence place",
    "a place beside the open value",
  ] as const) {
    it(`O8 locks only the target of an addition with ${problem}, preserving the original log`, async function () {
      const f = await scenario(true);
      const { row } = await target(f.store, f.object);
      const [answer] = openValue().value.answers;
      const valid = openValue(undefined, [
        { ...answer.place, source: "caption" },
      ]);
      const malformed = {
        "empty answers": { answers: [] },
        "too many answers": {
          answers: Array.from({ length: 9 }, () => answer),
        },
        "missing answer place": { answers: [{ value: answer.value }] },
        "open answer": { answers: [{ ...answer, value: openValue().value }] },
        "not reported answer": {
          answers: [{ ...answer, value: absent.value }],
        },
        "too many evidence places": {
          against: Array.from({ length: 9 }, () => answer.place),
        },
        "bad evidence place": { against: [{ ...answer.place, page: -1 }] },
      };
      const body = {
        paper: A,
        result: f.object,
        values: { [pump]: valid },
        asked: [pump],
        sources: [{ ...PDF, version: "published" }],
        seen: [PDF, PDF2],
        doubts: openDoubts,
        run: "replayed addition",
        guide: "1",
      } satisfies AdditionBody;
      const entry = loggedAddition(body);
      const damaged = {
        ...entry,
        body: {
          ...body,
          values: {
            [pump]:
              problem === "a place beside the open value"
                ? { ...valid, place: answer.place }
                : {
                    value: { ...valid.value, ...malformed[problem] },
                    place: null,
                  },
          },
        },
      };
      const initial = await logText(f.env);
      const number = (await acts(f.env)).at(-1)!.number + 1;
      await close(f.store);

      const control = await environment();
      await IOUtils.writeUTF8(file(control, "log"), initial);
      await append(control, { number, entries: [entry] });
      const accepted = await reopened(control, await open(control), f.dataset);
      assert.equal(accepted.notices.notUnderstood, 0);
      assert.deepEqual(await accepted.history(entry.object), [entry]);
      const healthy = await target(accepted, f.object);
      assert.isEmpty(healthy.view.locked);
      assert.deepEqual(healthy.row.added, [pump]);
      assert.deepEqual(healthy.row.point.values[pump], valid);

      await append(f.env, { number, entries: [damaged] });
      const log = await logText(f.env);
      let usualView: PaperView | undefined;
      for (const rebuild of [false, true]) {
        if (rebuild) await putDatabase(f.env);
        const store = await open(f.env);
        assert.equal(store.notices.notUnderstood, 1);
        assert.deepEqual(await store.history(entry.object), [
          { unknown: "body", stored: damaged },
        ]);
        const { row: locked, view } = await target(store, f.object);
        if (usualView) assert.deepEqual(view, usualView);
        usualView = view;
        assert.deepEqual(view.locked, [f.object]);
        assert.isTrue(locked.locked);
        assert.deepEqual(locked.point, row.point);
        assert.isEmpty(locked.added);
        const change = { ...checkOf(view.state, f.object), snapshot: SNAPSHOT };
        for (const act of [
          () => store.check(change),
          () => store.saveResult({ ...change, point: "removed" }),
          () => store.dismiss([entry.id]),
        ])
          assert.instanceOf(await rejection(act), PaperInputError);
        assert.deepEqual(
          await store
            .readings("Claude")
            .submit(f.draft({ [pump]: openValue() }), {
              ...current(),
              pdfs: [PDF, PDF2],
              pages: sourcePages(),
            }),
          {
            kind: "refused",
            faults: [
              {
                point: null,
                addition: 0,
                field: null,
                reason: "no-such-result",
              },
            ],
          },
        );
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await store.paper(A), view);
        await close(store);
      }
    });
  }
});
