import { assert } from "chai";
import type {
  PaperStore,
  Place,
  Values,
} from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  PapersAnswer,
  SubmitInput,
  TakenAnswer,
  ToolFault,
} from "../src/modules/paperData/serviceContract";
import { A, PDF, PDF2, askFor, logText, num } from "./paperDataFixtures";
import { held, power, save, target } from "./paperC1Fixtures";
import {
  call,
  cleanupService,
  draft,
  nameOf,
  serviceFixture,
  tool,
  unavailable,
} from "./paperServiceFixtures";
import {
  acrossPages,
  answerFaults,
  differentOpenValues,
  matchingOpenValues,
  openAnswerVersions,
  openDoubts,
  openValue,
  pump,
  replayOpenValue,
  reopened,
  sourcePages,
} from "./paperOpenValueFixtures";

function wirePlace(place: Place) {
  const { label: _label, ...rest } = place;
  return { ...rest, page: place.page + 1 };
}

type WireValues = SubmitInput["points"][number]["values"];

function wireValues(values: Values): WireValues {
  return Object.fromEntries(
    Object.entries(values).map(([field, { value, place }]) => [
      field,
      {
        place: place && wirePlace(place),
        value:
          value.kind === "open"
            ? {
                kind: "open",
                answers: value.answers.map((answer) => ({
                  ...answer,
                  place: wirePlace(answer.place),
                })),
                ...(value.against && { against: value.against.map(wirePlace) }),
              }
            : value,
      },
    ]),
  );
}

async function scenario(
  addition: boolean,
  unreadablePage?: () => Place | undefined,
) {
  let active: PaperStore | undefined;
  const f = await serviceFixture(({ papers, parts }) => {
    papers
      .get(A)!
      .pdfs.push({ key: PDF2.key, name: "Second PDF", added: "2027-01-02" });
    const { md5, read } = parts.text;
    const readingPort = parts.readings;
    parts.readings = (client) =>
      active?.readings(client) ?? readingPort(client);
    parts.text = {
      md5: (paper, key) =>
        paper === A && key === PDF2.key
          ? Promise.resolve(PDF2.md5)
          : md5(paper, key),
      read: (paper, key) => {
        const source =
          paper === A && sourcePages().find(({ pdf }) => pdf.key === key);
        const unreadable = unreadablePage?.();
        if (source && unreadable?.pdf.key === key)
          source.pages[unreadable.page] = null;
        return source
          ? Promise.resolve({ md5: source.pdf.md5, pages: source.pages })
          : read(paper, key);
      },
    };
  });
  active = f.store;
  const store = () => active!;
  const checkpoint = async (verify?: () => Promise<void>) => {
    active = await reopened(
      f.env,
      store(),
      f.dataset,
      undefined,
      verify &&
        (async (next) => {
          active = next;
          await verify();
        }),
    );
  };
  const guide = tool<GuideAnswer>(
    await f.send(call("get_guide", { dataset: f.dataset })),
  ).version;
  const baseDraft = draft(guide, { dataset: f.dataset, seen: [PDF, PDF2] });
  const newPoint = (values: WireValues) => ({
    ...baseDraft.points[0],
    values: { ...baseDraft.points[0].values, ...values },
  });
  const submit = (request: SubmitInput) =>
    f.send(call("submit_readings", request));
  const accepted = async (request: SubmitInput) => {
    const answer = tool<TakenAnswer>(await submit(request));
    await checkpoint();
    return answer;
  };
  let object = "";
  if (addition) {
    const first = await accepted(baseDraft);
    assert.isFalse(first.waits);
    object = first.taken[0].result;
  }
  await askFor(store(), f.dataset, [power, pump]);
  const request = (values: WireValues, run = "open"): SubmitInput => ({
    ...baseDraft,
    run,
    points: addition ? [] : [newPoint(values)],
    additions: addition ? [{ result: object, values }] : [],
  });
  const listed = async () => {
    const answer = tool<PapersAnswer>(
      await f.send(call("list_papers", { dataset: f.dataset })),
    );
    const paper = answer.papers.find(({ paper }) => paper === nameOf(A));
    assert.isDefined(paper);
    return paper!;
  };
  const refused = async (draft: SubmitInput) => {
    const before = await store().paper(A);
    const log = await logText(f.env);
    const reply = tool<{ refused: string; faults: ToolFault[] }>(
      await submit(draft),
      true,
    );
    assert.equal(reply.refused, "faults");
    assert.equal(await logText(f.env), log);
    assert.deepEqual(await store().paper(A), before);
    return reply.faults;
  };
  const receive = async (
    draft = request(wireValues({ [pump]: openValue() })),
  ) => {
    const receipt = await accepted(draft);
    const entries = addition ? receipt.additions! : receipt.taken;
    assert.lengthOf(entries, 1);
    return entries[0];
  };
  const dismiss = async (id: string) => {
    await store().dismiss([id]);
    await checkpoint();
  };
  return {
    ...f,
    get store() {
      return store();
    },
    newPoint,
    request,
    submit,
    accepted,
    listed,
    refused,
    receive,
    dismiss,
    checkpoint,
  };
}

const location = (addition: boolean) =>
  addition ? { point: null, addition: 0 } : { point: 0 };

describe("Open values over HTTP", function () {
  this.timeout(30_000);

  afterEach(cleanupService);

  for (const addition of [false, true]) {
    const form = addition ? "addition" : "point";

    for (const version of ["preprint", "published"] as const) {
      it(`O7 lists an open ${form} with ${version} and supplement answers`, async function () {
        const f = await scenario(addition);
        const request = {
          ...f.request(wireValues({ [pump]: acrossPages() })),
          sources: [
            { ...PDF, version },
            { ...PDF2, version: "supplement" as const },
          ],
        };
        for (const point of request.points)
          for (const held of Object.values(point.values))
            if (held.place) held.place = { ...held.place, pdf: PDF2 };
        const entry = await f.receive(request);
        const { row } = await target(f.store, entry.result);
        assert.notProperty(row.versions, pump);
        assert.notInclude(Object.values(row.versions), "preprint");
        const listed = (await f.listed()).results.find(
          ({ id }) => id === entry.result,
        )!;
        if (version === "preprint") assert.isTrue(listed.preprint);
        else assert.notProperty(listed, "preprint");
        assert.deepEqual(openAnswerVersions(row), {
          [pump]: [version, "supplement"],
        });
      });
    }

    for (const where of ["answer", "evidence"] as const) {
      it(`O9 replays an open ${form} over HTTP after its ${where} page becomes unreadable`, async function () {
        const original = replayOpenValue(where, "none");
        let readable = true;
        const f = await scenario(addition, () =>
          readable ? undefined : original.place,
        );
        const sources = [
          { ...PDF, version: "published" as const },
          { ...PDF2, version: "supplement" as const },
        ];
        const request = {
          ...f.request(wireValues({ [pump]: original.held })),
          sources,
        };
        const receipt = tool<TakenAnswer>(await f.submit(request));
        const entry = (addition ? receipt.additions! : receipt.taken)[0];
        assert.deepEqual(
          (await target(f.store, entry.result)).row.point.values[pump],
          original.held,
        );
        readable = false;
        const log = await logText(f.env);
        const verify = async () => {
          assert.deepEqual(tool<TakenAnswer>(await f.submit(request)), receipt);
          assert.equal(await logText(f.env), log);
        };
        await verify();
        await f.checkpoint(verify);
        const changed = {
          ...f.request(
            wireValues({ [pump]: replayOpenValue(where, "page").held }),
          ),
          sources,
        };
        if (addition) {
          assert.deepEqual(await f.refused(changed), [
            { point: null, addition: 0, field: pump, reason: "already-there" },
          ]);
        } else {
          assert.notEqual((await f.accepted(changed)).taken[0].id, entry.id);
          assert.notEqual(await logText(f.env), log);
        }
      });
    }

    it(`O1/O4/O7 replays an open ${form} with distinct pages and labels, lists its evidence and coverage`, async function () {
      const f = await scenario(addition);
      const expected = acrossPages();
      const [first, second] = expected.value.answers;
      const values: WireValues = {
        [pump]: {
          place: null,
          value: {
            kind: "open",
            answers: [
              {
                value: { kind: "number", number: "2", unit: "W" },
                place: wirePlace(first.place),
              },
              { ...second, place: wirePlace(second.place) },
            ],
            against: expected.value.against!.map(wirePlace),
          },
        },
      };
      const draft = {
        ...f.request(values),
        sources: [
          { ...PDF, version: "published" as const },
          { ...PDF2, version: "supplement" as const },
        ],
      };
      const receipt = await f.accepted(draft);
      const entry = (addition ? receipt.additions! : receipt.taken)[0];
      assert.isNotEmpty(entry.id);
      assert.sameDeepMembers(entry.doubts, openDoubts);
      const { row } = await target(f.store, entry.result);
      assert.deepEqual(
        row.point.values[pump],
        expected,
        "zero-based pages, printed labels and default sign",
      );
      const listed = await f.listed();
      assert.equal(listed.state, "doubtful");
      assert.lengthOf(listed.results, 1);
      assert.equal(listed.results[0].id, entry.result);
      assert.equal(
        listed.results[0].values[pump],
        "open: 2 W; 3 W; conflicting evidence",
      );
      assert.isEmpty(listed.results[0].missing);
      const log = await logText(f.env);
      assert.deepEqual(tool<TakenAnswer>(await f.submit(draft)), receipt);
      assert.equal(await logText(f.env), log);
      const faults = await f.refused({
        ...draft,
        run: "fill open field",
        points: [],
        additions: [
          {
            result: entry.result,
            values: wireValues({ [pump]: held("2", "W") }),
          },
        ],
      });
      assert.deepEqual(faults, [
        { point: null, addition: 0, field: pump, reason: "already-there" },
      ]);
    });

    for (const [name, reason, answer] of answerFaults) {
      it(`O2 faults on ${name} in a submitted ${form}`, async function () {
        const f = await scenario(addition);
        const field = reason === "unknown-field" ? "unknown-open-field" : pump;
        assert.deepEqual(await f.refused(f.request(wireValues(answer()))), [
          {
            ...location(addition),
            field,
            reason,
          },
        ]);
      });
    }

    it(`O2 applies the paper's PDF boundary to nested places in a ${form}`, async function () {
      const f = await scenario(addition);
      const [first, second] = openValue().value.answers;
      const outside = { ...second.place, pdf: { ...PDF2, key: "EEEE5555" } };
      const before = await f.store.paper(A);
      const log = await logText(f.env);
      for (const value of [
        openValue([first, { ...second, place: outside }]),
        openValue(undefined, [outside]),
      ]) {
        unavailable(await f.submit(f.request(wireValues({ [pump]: value }))));
        assert.equal(await logText(f.env), log);
        assert.deepEqual(await f.store.paper(A), before);
      }
    });

    it(`O1/O2 rejects malformed wire answers and evidence in a ${form} and accepts lists of length one and eight`, async function () {
      const f = await scenario(addition);
      const [first] = openValue().value.answers;
      const place = wirePlace(first.place);
      const answer = { value: first.value, place };
      const valid = { kind: "open", answers: [answer] };
      const malformed = {
        "absent answers": { kind: "open" },
        "empty list": { ...valid, answers: [] },
        "nine answers": {
          ...valid,
          answers: Array.from({ length: 9 }, () => answer),
        },
        "missing place": { ...valid, answers: [{ value: answer.value }] },
        "null place": { ...valid, answers: [{ ...answer, place: null }] },
        "printed label": {
          ...valid,
          answers: [{ ...answer, place: { ...place, label: "1" } }],
        },
        "page zero": {
          ...valid,
          answers: [{ ...answer, place: { ...place, page: 0 } }],
        },
        "old answer shape": { ...valid, answers: [{ ...answer, field: pump }] },
        "nested open": { ...valid, answers: [{ ...answer, value: valid }] },
        "not reported answer": {
          ...valid,
          answers: [{ ...answer, value: { kind: "not-reported" } }],
        },
        "nine evidence places": {
          ...valid,
          against: Array.from({ length: 9 }, () => place),
        },
        "evidence label": { ...valid, against: [{ ...place, label: "1" }] },
        "evidence page zero": { ...valid, against: [{ ...place, page: 0 }] },
      };
      for (const [name, value] of Object.entries(malformed)) {
        const faults = await f.refused(
          f.request({ [pump]: { value, place: null } }, name),
        );
        assert.isNotEmpty(faults, name);
        for (const fault of faults) {
          assert.include(
            fault,
            { ...location(addition), field: pump, reason: "bad-form" },
            name,
          );
          assert.isString(fault.at, name);
        }
      }
      for (const count of [1, 8]) {
        const answers = Array.from({ length: count }, (_, i) => ({
          ...first,
          value: num(String(i + 2), "W"),
        }));
        const against = Array.from({ length: count }, (_, i) => ({
          ...first.place,
          part: "Fig. " + (i + 1),
        }));
        const expected = openValue(answers, against);
        const entry = await f.receive(
          f.request(wireValues({ [pump]: expected }), "count " + count),
        );
        const view = await f.store.paper(A);
        const point =
          view.rows.find(({ object }) => object === entry.result)?.point ??
          view.waiting.find(({ object }) => object === entry.result)?.body
            .point;
        assert.deepEqual(point?.values[pump], expected);
        if (addition) await f.dismiss(entry.id);
      }
    });

    it(`O1/O7 accepts empty evidence in a ${form} and lists the answers alone`, async function () {
      const f = await scenario(addition);
      const { result } = await f.receive(
        f.request(wireValues({ [pump]: openValue(undefined, []) })),
      );
      const listed = (await f.listed()).results.find(({ id }) => id === result);
      assert.equal(listed?.values[pump], "open: 2 W; 3 W");
    });

    it(`O5 refuses equivalent answers of a dismissed ${form} over HTTP`, async function () {
      const f = await scenario(addition);
      const original = await f.receive();
      await f.dismiss(original.id);
      for (const [variant, values] of matchingOpenValues())
        assert.deepEqual(
          await f.refused(f.request(wireValues(values), variant)),
          [
            {
              ...location(addition),
              field: addition ? pump : null,
              reason: "refused-by-user",
            },
          ],
          variant,
        );
      for (const [variant, values] of differentOpenValues()) {
        const accepted = await f.receive(
          f.request(wireValues(values), variant),
        );
        assert.notEqual(accepted.id, original.id);
        if (addition) await f.dismiss(accepted.id);
      }
    });

    it(`O5 refuses HTTP resubmissions after removing a row with an open ${form}`, async function () {
      const f = await scenario(addition);
      const { result } = await f.receive();
      const { row } = await target(f.store, result);
      assert.equal((await save(f.store, row, "removed")).kind, "saved");
      await f.checkpoint();
      for (const [variant, values] of matchingOpenValues()) {
        const wire = wireValues(values);
        const request = f.request(wire, variant);
        assert.deepEqual(
          await f.refused({
            ...request,
            additions: [],
            points: [f.newPoint(wire)],
          }),
          [
            {
              point: 0,
              field: null,
              reason: "refused-by-user",
            },
          ],
          variant,
        );
        if (addition)
          assert.deepEqual(
            await f.refused(request),
            [
              {
                point: null,
                addition: 0,
                field: null,
                reason: "no-such-result",
              },
            ],
            variant,
          );
      }
      for (const [variant, values] of differentOpenValues()) {
        const wire = wireValues(values);
        const receipt = await f.accepted({
          ...f.request(wire, variant),
          additions: [],
          points: [f.newPoint(wire)],
        });
        assert.isTrue(receipt.waits);
        assert.lengthOf(receipt.taken, 1);
      }
    });
  }

  it("O4/O7 lists an open addition without evidence, then lists the field missing after dismissal", async function () {
    const f = await scenario(true);
    const { id, result } = await f.receive();
    const { row } = await target(f.store, result);
    assert.equal(
      (await save(f.store, row, { ...row.point, name: "User name" })).kind,
      "saved",
    );
    await f.checkpoint();
    const [before] = (await f.listed()).results;
    assert.equal(before.values[pump], "open: 2 W; 3 W");
    assert.isEmpty(before.missing);
    await f.dismiss(id);
    const [after] = (await f.listed()).results;
    assert.equal(after.name, "User name");
    assert.deepEqual(after.missing, [pump]);
    assert.notProperty(after.values, pump);
  });
});
