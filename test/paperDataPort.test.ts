import { assert } from "chai";
import type {
  PdfFile,
  Place,
  ReadingPort,
  Submission,
} from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  acts,
  cleanup,
  environment,
  logText,
  now,
  point,
  prepared,
  savePoint,
  submission,
  submit,
  uuid,
} from "./paperDataFixtures";

function includesFile(port: ReadingPort, paper: string, pdf: PdfFile) {
  return port
    .members()
    .some(
      (member) =>
        member.paper === paper &&
        member.pdfs.some(({ key, md5 }) => key === pdf.key && md5 === pdf.md5),
    );
}

describe("Paper data: the ReadingPort authority boundary", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("replays submissions across printed labels while retaining every client-supplied detail", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const port = store.readings("Claude");
    const current = now();
    current.pages[0].pages.push(current.pages[0].pages[0]);
    const place: Place = {
      pdf: PDF,
      page: 0,
      label: "folio v",
      source: "text",
    };
    current.pages[0].pages[0]!.label = place.label;
    const input = (location: Place, value = "102") =>
      submission([point(value, "CW", "output-power", location)]);
    const first = await port.submit(input(place), current);
    assert.equal(first.kind, "taken");
    const written = await logText(env);
    for (const label of ["folio vi", null]) {
      current.pages[0].pages[0]!.label = label;
      assert.deepEqual(
        await port.submit(input({ ...place, label }), current),
        first,
      );
      assert.equal(await logText(env), written);
    }
    current.pages[0].pages[0]!.label = place.label;
    for (const changed of [
      input({ ...place, page: 1 }),
      input({ ...place, part: "Table 1" }),
      input({ ...place, source: "table" }),
      input(place, "38"),
    ]) {
      const before = await logText(env);
      const next = await port.submit(changed, current);
      assert.equal(next.kind, "taken");
      assert.notDeepEqual(next, first);
      assert.notEqual(await logText(env), before);
    }
  });

  it("returns memberships and PDF consent for the requested dataset only", async function () {
    const { store, dataset } = await prepared(await environment());
    const other = await store.saveDataset(null, {
      ...DATASET,
      name: "Another dataset",
    });
    await store.setMembers(other, [
      { of: A, body: { state: "in", pdfs: [PDF2] } },
    ]);
    const port = store.readings("Claude");
    assert.sameDeepMembers(port.members(dataset), [
      { paper: A, pdfs: [PDF] },
      { paper: B, pdfs: [PDF] },
    ]);
    assert.deepEqual(port.members(other), [{ paper: A, pdfs: [PDF2] }]);
    assert.deepEqual(port.members(uuid()), []);
    await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    assert.deepEqual(port.members(dataset), [{ paper: B, pdfs: [PDF] }]);
    assert.deepEqual(port.members(other), [{ paper: A, pdfs: [PDF2] }]);
  });

  it("exposes only reading operations and cannot forge user entries or checked rows", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const draft = await submit(
      store,
      submission([point(), point("38", "Dismiss me")]),
    );
    await store.dismiss([draft.readings[1].entry]);
    await savePoint(store, undefined, B);
    const checked = (await store.paper(B)).rows[0];
    const port = store.readings("Codex");
    const prefix = await logText(env);
    const initialEntries = (await acts(env)).flatMap(({ entries }) => entries);
    const entries = initialEntries.filter(({ kind }) => kind !== "reading");
    const objects = [...new Set(entries.map(({ object }) => object))];
    const userHistory = async () =>
      JSON.stringify(
        await Promise.all(objects.map((object) => store.history(object))),
      );
    const frozen = await userHistory();
    const foreign = draft.readings[0];

    assert.isNotEmpty(Object.keys(await port.fields()));
    assert.deepInclude(await port.datasets(), {
      object: dataset,
      body: DATASET,
    });
    assert.sameMembers(
      (await port.papers(dataset)).map(({ paper }) => paper),
      [A, B],
    );
    assert.isTrue(includesFile(port, A, PDF));
    assert.equal(
      await logText(env),
      prefix,
      "ReadingPort queries never append",
    );
    for (const name of [
      "saveField",
      "saveDataset",
      "setMembers",
      "saveResult",
      "check",
      "dismiss",
      "close",
      "history",
      "readings",
    ]) {
      assert.isFalse(name in port, name);
    }

    const malformed: unknown[] = [
      null,
      48,
      [],
      {},
      { ...submission(), points: "not an array" },
      { ...submission(), points: [null] },
      { ...submission(), paper: { id: A } },
      { ...submission(), run: ["first"] },
      { ...submission(), guide: 42 },
      submission([{ ...point(), name: "x".repeat(300_000) }]),
    ];
    const forgedChain = {
      ...submission(),
      client: "Claude",
      id: foreign.entry,
      previous: [foreign.entry],
    };
    const foreignResult = {
      ...submission(),
      paper: B,
      object: foreign.object,
      id: foreign.entry,
    };
    const mustRefuse = [...malformed, forgedChain, foreignResult];
    const attempts = [
      ...mustRefuse,
      {
        ...submission(),
        kind: "result",
        checked: true,
        enters: true,
        snapshot: { title: "forged title" },
      },
      submission([
        {
          ...point(),
          object: checked.object,
          id: checked.entry,
          previous: [checked.entry],
          checked: true,
        } as ReturnType<typeof point>,
      ]),
    ];
    for (const input of attempts) {
      const before = await logText(env);
      // Malformed JSON shapes have no specified response envelope. Either a rejection
      // or a structured refusal must leave no trace. Unknown keys may be rejected or ignored.
      const attempted = await port.submit(input as Submission, now()).then(
        (answer) => answer,
        () => null,
      );
      if (mustRefuse.includes(input)) {
        assert.notEqual(
          attempted?.kind,
          "taken",
          "invalid shape or forged author/entry chain",
        );
      }
      if (attempted?.kind !== "taken") assert.equal(await logText(env), before);
      else assert.isTrue(attempted.waits);
      assert.equal(await userHistory(), frozen);
      assert.deepEqual((await store.paper(B)).rows, [checked]);
      assert.isFalse(
        (await store.paper(A)).rows.some(({ state }) => state === "checked"),
      );
    }

    // A run name is scoped by client and paper. It is not an entry id or authority.
    const legitimate = await submit(
      store,
      submission([point("107")]),
      now(),
      "Codex",
    );
    assert.isTrue(legitimate.waits);
    const log = await logText(env);
    assert.isTrue(log.startsWith(prefix));
    const all = (await acts(env)).flatMap(({ entries }) => entries);
    assert.deepEqual(
      all.filter(({ kind }) => kind !== "reading"),
      entries,
    );
    const newEntries = all.slice(initialEntries.length);
    assert.isNotEmpty(newEntries);
    for (const entry of newEntries) {
      assert.equal(entry.kind, "reading");
      assert.deepEqual(entry.by, { kind: "client", client: "Codex" });
      assert.notInclude([checked.entry, foreign.entry], entry.id);
      assert.notInclude(entry.previous, checked.entry);
      assert.notInclude(entry.previous, foreign.entry);
      assert.deepInclude(entry.body, { snapshot: SNAPSHOT, enters: false });
      assert.notInclude(JSON.stringify(entry), "forged title");
    }
  });

  it("rechecks current membership and named PDF hashes on an already-issued port", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    await store.setMembers(dataset, [
      { of: B, body: { state: "in", pdfs: [PDF2] } },
    ]);
    const port = store.readings("Claude");
    await submit(store);
    assert.deepInclude(
      (await port.papers(dataset)).map(({ paper, state }) => ({
        paper,
        state,
      })),
      { paper: A, state: "read" },
    );
    assert.isTrue(includesFile(port, A, PDF));
    const outside = "users/7/items/EEEE5555";
    const otherLibrary = "groups/7/items/AAAA1111";
    const newFile = { ...PDF, md5: "a".repeat(32) };
    const refusal = async (paper: string, pdf: typeof PDF, finalPage = 0) => {
      const draft = point("102", "CW", "output-power", {
        pdf,
        page: finalPage,
        label: "1",
        source: "text",
      });
      const current = now();
      current.pages[0].pdf = pdf;
      current.snapshot.title = "TITLE THAT MUST NOT LEAVE";
      const before = await logText(env);
      const answer = await port.submit(
        submission([draft], "forbidden", paper),
        current,
      );
      assert.equal(answer.kind, "refused");
      assert.notInclude(JSON.stringify(answer), current.snapshot.title);
      assert.notInclude(
        JSON.stringify(answer),
        current.pages[0].pages[0]!.blocks[0].text,
      );
      assert.equal(await logText(env), before);
      return answer;
    };
    for (const [paper, pdf] of [
      [outside, PDF],
      [otherLibrary, PDF],
      [A, PDF2],
      [A, newFile],
    ] as const) {
      assert.isFalse(includesFile(port, paper, pdf));
    }
    const unknown = await refusal(outside, PDF);
    assert.deepEqual(await refusal(otherLibrary, PDF), unknown);
    await refusal(A, PDF2);
    await refusal(A, newFile);
    await refusal(A, PDF, 4);
    await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    assert.isFalse(includesFile(port, A, PDF));
    assert.deepEqual(await refusal(A, PDF), unknown);
    const papers = await port.papers(dataset);
    assert.deepEqual(
      papers.map(({ paper }) => paper),
      [B],
    );
    const afterRemoval = await logText(env);
    assert.deepEqual(await port.papers("unknown dataset"), []);
    assert.equal(await logText(env), afterRemoval);
    await store.setMembers(dataset, [
      { of: A, body: { state: "in", pdfs: [newFile] } },
    ]);
    assert.isFalse(includesFile(port, A, PDF));
    assert.isTrue(includesFile(port, A, newFile));
    await refusal(A, PDF);
  });

  it("keeps consent from either dataset and withdraws each PDF as its last membership disappears", async function () {
    const env = await environment();
    const { store, dataset } = await prepared(env);
    const other = await store.saveDataset(null, {
      ...DATASET,
      name: "Second dataset",
    });
    await store.setMembers(other, [
      { of: A, body: { state: "in", pdfs: [PDF2] } },
    ]);
    const port = store.readings("Claude");
    assert.isTrue(includesFile(port, A, PDF));
    assert.isTrue(includesFile(port, A, PDF2));
    await store.setMembers(dataset, [{ of: A, body: { state: "out" } }]);
    assert.isFalse(includesFile(port, A, PDF));
    assert.isTrue(includesFile(port, A, PDF2));
    const answer = await port.submit(submission(), now());
    assert.equal(answer.kind, "refused");
    if (answer.kind === "refused")
      assert.deepInclude(answer.faults, {
        point: 0,
        field: "output-power",
        reason: "other-pdf",
      });
    await store.setMembers(other, [{ of: A, body: { state: "out" } }]);
    assert.isFalse(includesFile(port, A, PDF2));
    assert.deepEqual(await port.submit(submission(), now()), {
      kind: "refused",
      faults: [{ point: null, field: null, reason: "not-a-member" }],
    });
  });
});
