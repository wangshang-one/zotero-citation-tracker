import { assert } from "chai";
import { DEFAULT_RULE, readBy } from "../src/modules/paperData/contract";
import type {
  DatasetsAnswer,
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  SubmitInput,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import {
  A,
  DATASET,
  close,
  logText,
  open,
  savePoint,
} from "./paperDataFixtures";
import {
  current,
  duration,
  input,
  laser,
  medium,
  mode,
  power,
  setup,
  taken,
} from "./paperC1Fixtures";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import {
  noPictures,
  call,
  gate,
  keyStorage,
  latch,
  start,
  tool,
  unavailable,
  wire,
  within,
} from "./paperServiceFixtures";

function wirePoint(pdf: {
  key: string;
  md5: string;
}): SubmitInput["points"][number] {
  const place = {
    pdf: { key: pdf.key, md5: pdf.md5 },
    page: 1,
    source: "text",
  } as const;
  return {
    name: "Sample CW",
    why: "highest-power",
    values: {
      [power]: { value: { kind: "number", number: "102", unit: "mW" }, place },
      [mode]: { value: { kind: "choice", choice: "CW" }, place },
      [medium]: { value: { kind: "text", text: "Nd:YAG" }, place },
    },
  };
}

const live = liveFixtures();

describe("C1 dataset read rule over HTTP", function () {
  this.timeout(35_000);

  afterEach(live.cleanup);

  it("applies defaults to each real kind, omits excluded metadata, and recognizes only unambiguous dataset names", async function () {
    assert.deepEqual(DEFAULT_RULE, {
      kinds: ["journalArticle", "conferencePaper", "preprint"],
      withDoi: false,
    });
    const lib = zoteroPapers();
    const f = await live.service();
    const kinds = [
      "journalArticle",
      "conferencePaper",
      "preprint", // the user, 2027-01-02
      "thesis",
      "patent",
    ] as const;
    const items = [];
    for (const kind of kinds)
      items.push(await live.item(kind, "C1 distinct " + kind));
    await f.store.setMembers(
      f.dataset,
      items.map((item) => ({
        of: pathOf(item),
        body: { state: "in" },
      })),
    );
    for (const [i, item] of items.entries()) {
      const paper = await lib.paper(pathOf(item));
      const kind = kinds[i];
      assert.equal(paper?.kind, kind);
      const descriptor = { kind: paper!.kind!, doi: paper!.snapshot.doi };
      assert.equal(readBy(DEFAULT_RULE, descriptor, false), i < 3);
      assert.isFalse(
        readBy({ ...DEFAULT_RULE, withDoi: true }, descriptor, false),
      );
      assert.isTrue(readBy(DEFAULT_RULE, descriptor, true));
      assert.equal(lib.still(pathOf(item), [], DEFAULT_RULE), i < 3);
    }
    assert.isFalse(
      readBy(DEFAULT_RULE, { kind: null, doi: "10.9999/c1" }, false),
    );
    const list = async (dataset: string) =>
      tool<PapersAnswer>(await f.send("list_papers", { dataset }));
    for (const name of [f.dataset, "  A · Cafe\u0301 "]) {
      const listed = await list(name);
      assert.sameMembers(
        listed.papers.map(({ paper }) => paper),
        items.slice(0, 3).map(({ key }) => key),
      );
      assert.equal(listed.leftOut, 2);
      assert.notInclude(JSON.stringify(listed), "C1 distinct thesis");
      assert.notInclude(JSON.stringify(listed), "C1 distinct patent");
    }
    const counts = tool<DatasetsAnswer>(await f.send("list_papers"));
    assert.deepInclude(counts.datasets, {
      id: f.dataset,
      name: "A · Café",
      papers: 3,
    });
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    );
    assert.deepEqual(
      guide.fields.map(({ id }) => id),
      [mode, medium, power],
    );
    assert.deepEqual(
      guide.fields.map(({ group }) => group),
      ["output", "material", "output"],
    );
    for (const field of guide.fields) {
      assert.notProperty(field, "wanted");
      assert.notProperty(field.type, "labels");
    }
    const refused = unavailable(
      await f.send("get_guide", { dataset: "a · Café" }),
    );
    await f.store.saveDataset(null, { ...DATASET, name: "A · Café" });
    assert.deepEqual(
      unavailable(await f.send("get_guide", { dataset: "A · Café" })),
      refused,
    );
    await f.store.saveDataset(null, { ...DATASET, name: f.dataset });
    assert.equal(
      tool<GuideAnswer>(await f.send("get_guide", { dataset: f.dataset }))
        .dataset?.id,
      f.dataset,
    );
  });

  it("A refuses B's paper, PDF and replay; rule, live type and DOI changes keep saved results byte for byte", async function () {
    const f = await live.service();
    const item = await live.item(
      "journalArticle",
      "RULE_PRIVATE_C1",
      "10.9999/c1",
    );
    const first = await live.pdf(item);
    const second = await live.pdf(item, "OTHER_DATASET_ONLY");
    const paper = pathOf(item);
    const b = await f.store.saveDataset(null, { ...DATASET, name: "B" });
    const rule = { ...DEFAULT_RULE, withDoi: true };
    const member = (always = false) => ({
      of: paper,
      body: {
        state: "in" as const,
        ...(always && { always: true as const }),
      },
    });
    await f.store.setMembers(f.dataset, [member()], undefined, {
      reads: rule,
    });
    await f.store.setMembers(b, [member()]);
    const confirmed = (await savePoint(f.store, undefined, paper)).rows[0];
    const resultBytes = async () =>
      (await logText(f.env))
        .split("\n")
        .filter((line) => line.includes('"kind":"result"'))
        .join("\n");
    const resultSnapshot = async () =>
      JSON.stringify({
        results: await f.store.rows(f.dataset),
        history: await f.store.history(confirmed.object),
        log: await resultBytes(),
      });
    const frozen = await resultSnapshot();
    const stable = async () => assert.equal(await resultSnapshot(), frozen);
    const listed = () => f.send("list_papers", { dataset: f.dataset });
    const read = (dataset: string, pdf = first.key) =>
      f.send("read_paper", { dataset, paper: item.key, pdf, pages: [1] });
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    ).version;
    const draft: SubmitInput = {
      dataset: f.dataset,
      paper: item.key,
      guide,
      run: "first",
      points: [wirePoint(first)],
      seen: [first, second].map(({ key, md5 }) => ({ key, md5 })),
      sources: [{ key: first.key, md5: first.md5, version: "published" }],
    };
    const submit = (input = draft) => f.send("submit_readings", input);
    const refused = unavailable(
      await f.send("read_paper", {
        dataset: f.dataset,
        paper: "UNKNOWN1",
        pdf: first.key,
        pages: [1],
      }),
    );
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(f.dataset, second.key))),
      "OTHER_DATASET_ONLY",
    );
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(b))),
      "Output power",
    );
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(b, second.key))),
      "OTHER_DATASET_ONLY",
    );
    assert.lengthOf(tool<PapersAnswer>(await listed()).papers, 1);
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(f.dataset))),
      "Output power",
    );
    const accepted = tool<TakenAnswer>(await submit());
    assert.isTrue(accepted.waits);
    const verifyClosed = async () => {
      const before = await logText(f.env);
      const answer = tool<PapersAnswer>(await listed());
      assert.deepEqual(answer, { papers: [], leftOut: 1 });
      assert.deepEqual(unavailable(await read(f.dataset)), refused);
      assert.deepEqual(unavailable(await read(f.dataset, second.key)), refused);
      assert.deepEqual(
        unavailable(await submit()),
        refused,
        "an old submission must not replay across a closed grant",
      );
      assert.deepEqual(
        unavailable(await submit({ ...draft, run: "another" })),
        refused,
      );
      assert.equal(await logText(f.env), before);
      await stable();
    };
    await f.store.setMembers(f.dataset, [], undefined, {
      reads: { kinds: ["conferencePaper"], withDoi: true },
    });
    await verifyClosed();
    await f.store.setMembers(f.dataset, [], undefined, { reads: rule });
    item.setField("DOI", "");
    await item.saveTx();
    await verifyClosed();
    item.setField("DOI", "10.9999/c1");
    item.setType(Number(Zotero.ItemTypes.getID("thesis")));
    await item.saveTx();
    await f.store.setMembers(b, [], undefined, {
      reads: { kinds: ["thesis"], withDoi: false },
    });
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(b, second.key))),
      "OTHER_DATASET_ONLY",
    );
    await verifyClosed();
    await f.store.setMembers(f.dataset, [member(true)]);
    assert.lengthOf(tool<PapersAnswer>(await listed()).papers, 1);
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read(f.dataset))),
      "Output power",
    );
    assert.deepEqual(tool<TakenAnswer>(await submit()), accepted);
    await stable();
    await f.store.setMembers(f.dataset, [member()]);
    await verifyClosed();
    assert.notInclude(JSON.stringify(f.notes), "RULE_PRIVATE_C1");
  });

  it("uses the live kind at the final HTTP look and the current rule and exception in the write act", async function () {
    const readGate = gate();
    const submitGate = gate();
    const text = zoteroText();
    let holdRead = false;
    const f = await live.service(zoteroPapers(), {
      md5: (...args) => text.md5(...args),
      async read(...args) {
        const pages = await text.read(...args);
        if (holdRead) await readGate.hold();
        return pages;
      },
    });
    const item = await live.item(
      "journalArticle",
      "Late-rule title",
      "10.9999/live",
    );
    const pdf = await live.pdf(item);
    const paper = pathOf(item);
    const member = {
      of: paper,
      body: { state: "in" as const, pdfs: [{ key: pdf.key, md5: pdf.md5 }] },
    };
    await f.store.setMembers(f.dataset, [member]);
    const read = (paper = item.key) =>
      f.send("read_paper", {
        dataset: f.dataset,
        paper,
        pdf: pdf.key,
        pages: [1],
      });
    const canonical = unavailable(await read("UNKNOWN1"));
    holdRead = true;
    const pending = read();
    try {
      await readGate.entered();
      item.setType(Number(Zotero.ItemTypes.getID("thesis")));
      await item.saveTx();
    } finally {
      readGate.release();
      holdRead = false;
      const response = await pending;
      assert.deepEqual(unavailable(response), canonical);
    }

    // Direct store admission deliberately says true, so the store must enforce the rule itself.
    await f.store.setMembers(f.dataset, [
      { ...member, body: { ...member.body, always: true } },
    ]);
    const readingPort = f.store.readings("Claude");
    const point = laser();
    for (const held of Object.values(point.values)) {
      if (held.place) held.place.pdf = member.body.pdfs[0];
    }
    const draft = input(f.dataset, { paper, points: [point] });
    const now = { ...current(), kind: "thesis" };
    now.pages[0].pdf = member.body.pdfs[0];
    f.env.onStep = async (point) => {
      if (point === "before-log") {
        delete f.env.onStep;
        await submitGate.hold();
      }
    };
    const removingException = f.store.setMembers(f.dataset, [member]);
    let queued: ReturnType<typeof readingPort.submit> | undefined;
    try {
      await submitGate.entered();
      queued = readingPort.submit(draft, now);
    } finally {
      submitGate.release();
      await removingException;
      if (queued)
        assert.deepEqual(await queued, {
          kind: "refused",
          faults: [{ point: null, field: null, reason: "not-a-member" }],
        });
    }
    assert.isEmpty((await f.store.paper(paper)).rows);
  });

  it("withdraws an exception while an HTTP submission is queued at the store", async function () {
    const pause = gate();
    const arrived = latch();
    const f = await live.service(zoteroPapers(), zoteroText(), (port) => ({
      ...port,
      submit(draft, now) {
        const answer = port.submit(draft, now);
        arrived.release();
        return answer;
      },
    }));
    const item = await live.item("thesis", "REVOKED_EXCEPTION_C1");
    const pdf = await live.pdf(item);
    const paper = pathOf(item);
    const member = {
      of: paper,
      body: { state: "in" as const, pdfs: [{ key: pdf.key, md5: pdf.md5 }] },
    };
    await f.store.setMembers(f.dataset, [
      { ...member, body: { ...member.body, always: true } },
    ]);
    const prefix = (await logText(f.env)).trimEnd().split("\n").length;
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    ).version;
    const canonical = unavailable(
      await f.send("read_paper", {
        dataset: f.dataset,
        paper: "UNKNOWN1",
        pdf: pdf.key,
        pages: [1],
      }),
    );
    f.env.onStep = async (step) => {
      if (step !== "before-log") return;
      delete f.env.onStep;
      await pause.hold();
    };
    const revoking = f.store.setMembers(f.dataset, [member]);
    let pending: ReturnType<typeof f.send> | undefined;
    try {
      await pause.entered();
      pending = f.send("submit_readings", {
        dataset: f.dataset,
        paper: item.key,
        points: [wirePoint(pdf)],
        seen: [{ key: pdf.key, md5: pdf.md5 }],
        sources: [{ key: pdf.key, md5: pdf.md5, version: "published" }],
        guide,
        run: "revoked while waiting",
      });
      void pending.catch(() => {});
      await within(arrived.pending, "submission entered the store queue");
    } finally {
      pause.release();
      await revoking;
      if (pending) assert.deepEqual(unavailable(await pending), canonical);
    }
    assert.lengthOf((await logText(f.env)).trimEnd().split("\n"), prefix + 1);
    assert.isEmpty((await f.store.paper(paper)).rows);
  });

  it("reopens a rule with a kind unknown to Zotero and releases no paper for it", async function () {
    const f = await live.service();
    const item = await live.item(
      "journalArticle",
      "Known kind under an unknown rule",
    );
    const paper = pathOf(item);
    const { key } = await live.pdf(item);
    const reads = { kinds: ["unknownFuturePaperType"], withDoi: false };
    assert.isNotOk(Zotero.ItemTypes.getID(reads.kinds[0]));
    await f.store.setMembers(
      f.dataset,
      [{ of: paper, body: { state: "in" } }],
      undefined,
      { reads },
    );
    await close(f.store);
    const reopened = await open(f.env);
    assert.deepEqual(reopened.readings("Claude").ruleOf(f.dataset), reads);
    const keys = createPaperKeys(keyStorage());
    const token = await keys.create("Claude");
    const service = await start({
      port: 0,
      keys,
      library: zoteroPapers(),
      text: zoteroText(),
      pictures: noPictures,
      readings: (client) => reopened.readings(client),
      note() {},
    });
    try {
      const send = (tool: string, args: unknown) =>
        wire(service.port, token, call(tool, args));
      assert.deepEqual(
        tool<PapersAnswer>(await send("list_papers", { dataset: f.dataset })),
        {
          papers: [],
          leftOut: 1,
        },
      );
      unavailable(
        await send("read_paper", {
          dataset: f.dataset,
          paper: item.key,
          pdf: key,
          pages: [1],
        }),
      );
    } finally {
      await service.close();
    }
  });

  it("the store refuses unknown kind without an exception despite caller admission", async function () {
    const f = await setup();
    const request = input(f.dataset, { points: [laser()] });
    const paper = { ...current(), kind: null };
    assert.isTrue(paper.admitted());
    const before = await logText(f.env);
    assert.deepEqual(await f.port.submit(request, paper), {
      kind: "refused",
      faults: [{ point: null, field: null, reason: "not-a-member" }],
    });
    assert.equal(await logText(f.env), before);
    assert.isEmpty((await f.store.paper(A)).rows);
    await f.store.setMembers(f.dataset, [
      { of: A, body: { state: "in", always: true } },
    ]);
    assert.lengthOf(taken(await f.port.submit(request, paper)).readings, 1);
  });

  it("withdraws access when a required DOI disappears during PDF extraction", async function () {
    const pause = gate();
    let armed = false;
    const text = zoteroText();
    const f = await live.service(zoteroPapers(), {
      md5: (...args) => text.md5(...args),
      async read(...args) {
        const answer = await text.read(...args);
        if (armed) await pause.hold();
        return answer;
      },
    });
    const doi = "10.9999/releases-while-present";
    const item = await live.item("journalArticle", "C1 DOI gate", doi);
    const pdf = await live.pdf(item);
    await f.store.setMembers(
      f.dataset,
      [
        {
          of: pathOf(item),
          body: { state: "in" },
        },
      ],
      undefined,
      { reads: { ...DEFAULT_RULE, withDoi: true } },
    );
    const read = (paper = item.key) =>
      f.send("read_paper", {
        dataset: f.dataset,
        paper,
        pdf: pdf.key,
        pages: [1],
      });
    const canonical = unavailable(await read("UNKNOWN1"));
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read())),
      "Output power",
    );
    armed = true;
    const pending = read();
    void pending.catch(() => {});
    try {
      await pause.entered();
      item.setField("DOI", "");
      await item.saveTx();
    } finally {
      pause.release();
      armed = false;
      assert.deepEqual(unavailable(await pending), canonical);
    }
    assert.deepEqual(unavailable(await read()), canonical);
    item.setField("DOI", doi);
    await item.saveTx();
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await read())),
      "Output power",
    );
  });

  it("lists missing fields before doubtful or checked and takes a supplement once across two clients", async function () {
    const f = await live.service();
    const item = await live.item("journalArticle", "Addition content");
    const pdf = await live.pdf(
      item,
      "Output power 102 mW. Pulse duration 8 ns.",
    );
    const paper = pathOf(item);
    await f.store.setMembers(f.dataset, [
      {
        of: paper,
        body: { state: "in" },
      },
    ]);
    const list = async () =>
      tool<PapersAnswer>(await f.send("list_papers", { dataset: f.dataset }))
        .papers[0];
    const version = () =>
      f
        .send("get_guide", { dataset: f.dataset })
        .then((answer) => tool<GuideAnswer>(answer).version);
    const submit = (input: SubmitInput, key?: string) =>
      f.send("submit_readings", input, key);
    assert.equal((await list()).state, "to-read");
    for (const token of [f.key, f.other])
      assert.lengthOf(
        tool<PagesAnswer>(
          await f.send(
            "read_paper",
            {
              dataset: f.dataset,
              paper: item.key,
              pdf: pdf.key,
              pages: [1],
            },
            token,
          ),
        ).pages,
        1,
      );
    const draft: SubmitInput = {
      dataset: f.dataset,
      paper: item.key,
      run: "initial",
      guide: await version(),
      points: [wirePoint(pdf)],
      seen: [{ key: pdf.key, md5: pdf.md5 }],
      sources: [{ key: pdf.key, md5: pdf.md5, version: "published" }],
    };
    const missingDataset = { ...draft, dataset: undefined };
    const noReadDataset = await f.send("read_paper", {
      paper: item.key,
      pdf: pdf.key,
      pages: [1],
    });
    assert.isDefined(
      JSON.parse(noReadDataset.body).error,
      "read_paper requires a dataset",
    );
    const invalid = await f.send("submit_readings", missingDataset);
    assert.isDefined(
      JSON.parse(invalid.body).error,
      "dataset is required on the wire",
    );
    const initial = tool<TakenAnswer>(await submit(draft));
    const shown = await f.store.paper(paper);
    const object = shown.rows[0].object;
    assert.equal(
      (await f.store.check({ paper, object, state: shown.state })).kind,
      "saved",
    );
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      name: "A · Café",
      extract: [power, duration],
    });
    const incomplete = await list();
    assert.equal(incomplete.state, "to-complete");
    assert.deepInclude(incomplete.results[0], {
      id: object,
      missing: [duration],
    });
    const add: SubmitInput = {
      ...draft,
      run: "fill",
      points: [],
      guide: await version(),
      additions: [
        {
          result: object,
          values: {
            [duration]: {
              value: { kind: "number", number: "8", unit: "ns" },
              place: wirePoint(pdf).values[power].place,
            },
          },
        },
      ],
    };
    const responses = await Promise.all([submit(add), submit(add, f.other)]);
    const isRefusal = responses.map(({ body }) =>
      Boolean(JSON.parse(body).result?.isError),
    );
    assert.sameMembers(isRefusal, [true, false]);
    const winner = isRefusal.indexOf(false);
    const accepted = tool<TakenAnswer>(responses[winner]);
    assert.lengthOf(accepted.additions!, 1);
    assert.deepInclude(accepted.additions![0], { result: object });
    assert.notDeepEqual(accepted, initial);
    const faults = tool<{ faults: unknown[] }>(
      responses[1 - winner],
      true,
    ).faults;
    assert.deepInclude(faults, {
      point: null,
      addition: 0,
      field: duration,
      reason: "already-there",
    });
    assert.deepEqual(
      tool<TakenAnswer>(await submit(add, [f.key, f.other][winner])),
      accepted,
    );
    const completed = await list();
    assert.deepEqual(completed.results[0].missing, []);
    assert.notEqual(completed.state, "checked");
    assert.notEqual(completed.state, "to-complete");
  });

  it("drops a paper of unknown kind and rechecks a rule changed while a list is assembling", async function () {
    const real = zoteroPapers();
    const lookup = gate();
    let pause = false;
    let unknown = false;
    const f = await live.service({
      ...real,
      async paper(path) {
        const answer = await real.paper(path);
        if (pause) await lookup.hold();
        // Author-made failed item-type lookup on a real item.
        return answer && unknown ? { ...answer, kind: null } : answer;
      },
    });
    const item = await live.item("journalArticle", "C1 unknown title");
    const pdf = await live.pdf(item);
    await f.store.setMembers(f.dataset, [
      {
        of: pathOf(item),
        body: { state: "in" },
      },
    ]);
    const list = () => f.send("list_papers", { dataset: f.dataset });
    const read = (paper = item.key) =>
      f.send("read_paper", {
        dataset: f.dataset,
        paper,
        pdf: pdf.key,
        pages: [1],
      });
    const canonical = unavailable(await read("UNKNOWN1"));
    unknown = true;
    assert.deepEqual(tool<PapersAnswer>(await list()), {
      papers: [],
      leftOut: 1,
    });
    assert.deepEqual(unavailable(await read()), canonical);
    unknown = false;
    assert.lengthOf(tool<PapersAnswer>(await list()).papers, 1);
    pause = true;
    const response = list();
    try {
      await lookup.entered();
      await f.store.setMembers(f.dataset, [], undefined, {
        reads: { kinds: ["thesis"], withDoi: false },
      });
    } finally {
      lookup.release();
      pause = false;
      assert.deepEqual(tool<PapersAnswer>(await response), {
        papers: [],
        leftOut: 1,
      });
    }
  });

  it("Read anyway bypasses an unknown kind only while the actual paper and PDF are available", async function () {
    const real = zoteroPapers();
    const f = await live.service({
      ...real,
      async paper(path) {
        const answer = await real.paper(path);
        // Simulate an unavailable type lookup without replacing Zotero's item or PDF checks.
        return answer && { ...answer, kind: null };
      },
      still(path, pdfs, rule) {
        return real.still(path, pdfs) && rule === undefined;
      },
    });
    const item = await live.item(
      "journalArticle",
      "Exception without a known kind",
    );
    const pdf = await live.pdf(item);
    const paper = pathOf(item);
    const unknown = { kind: null, doi: null };
    const rule = { kinds: ["journalArticle"], withDoi: true };
    await f.store.setMembers(
      f.dataset,
      [
        {
          of: paper,
          body: { state: "in" },
        },
      ],
      undefined,
      { reads: rule },
    );
    const read = (key = item.key) =>
      f.send("read_paper", {
        dataset: f.dataset,
        paper: key,
        pdf: pdf.key,
        pages: [1],
      });
    const canonical = unavailable(await read("UNKNOWN1"));
    assert.deepEqual(unavailable(await read()), canonical);
    assert.isFalse(readBy(rule, unknown, false));
    assert.isTrue(readBy(rule, unknown, true));
    await f.store.setMembers(f.dataset, [
      {
        of: paper,
        body: {
          state: "in",
          always: true,
        },
      },
    ]);
    const visible = async () => {
      assert.include(
        JSON.stringify(tool<PagesAnswer>(await read())),
        "Output power",
      );
    };
    await visible();
    const bytes = await IOUtils.read(pdf.filePath);
    await IOUtils.remove(pdf.filePath);
    try {
      assert.deepEqual(
        unavailable(await read()),
        canonical,
        "exception cannot replace the file",
      );
    } finally {
      await IOUtils.write(pdf.filePath, bytes);
    }
    await visible();
    item.deleted = true;
    await item.saveTx();
    assert.deepEqual(
      unavailable(await read()),
      canonical,
      "exception cannot replace the paper",
    );
  });
});
