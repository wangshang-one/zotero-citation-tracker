import { assert } from "chai";
import {
  DEFAULT_RULE,
  extractOf,
  type DatasetBody,
} from "../src/modules/paperData/contract";
import type { PagesAnswer } from "../src/modules/paperData/serviceContract";
import type {
  DataDesk,
  DatasetView,
  PaperSources,
} from "../src/modules/paperData/viewContract";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { zoteroDesk, zoteroSources } from "../src/modules/paperData/zoteroDesk";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import {
  DATASET,
  acts,
  append,
  close as closeStore,
  environment,
  logText,
  open,
  resultEntry,
  savePoint,
  requireProposal,
} from "./paperDataFixtures";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import {
  noPictures,
  keyStorage,
  start,
  tool,
  unavailable,
  wire,
  call,
} from "./paperServiceFixtures";
import { deskFixture, runningStore } from "./paperDeskFixtures";
import {
  current,
  duration,
  energy,
  held,
  input,
  laser,
  medium,
  mode,
  power,
  taken,
} from "./paperC1Fixtures";
import {
  cleanupViews,
  endWindow,
  openView,
  startWindow,
} from "./paperViewFixture";

const live = liveFixtures();

describe("C1 desk and ticked file identity", function () {
  this.timeout(35_000);
  const close: (() => Promise<unknown>)[] = [];

  afterEach(async function () {
    const errors: unknown[] = [];
    for (const stop of close.splice(0)) {
      try {
        await stop();
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      await live.cleanup();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors);
  });

  async function makeDesk(
    beforeHash?: (paper: string, key: string) => Promise<void>,
    legacy?: DatasetBody,
  ) {
    const env = await environment();
    // A format-1 dataset body written before extraction was a separate choice.
    const old = legacy && { ...resultEntry(legacy), kind: "dataset" };
    if (old) {
      const seed = await open(env);
      try {
        await seed.saveDataset(null, DATASET);
      } finally {
        await closeStore(seed);
      }
      const number = (await acts(env)).at(-1)!.number + 1;
      await append(env, { number, entries: [old] });
    }
    const library = zoteroPapers();
    const text = zoteroText();
    const keys = createPaperKeys(keyStorage());
    const key = await keys.create("Claude");
    const part = createPaperPart({
      environment: env,
      settings: { enabled: () => true, service: () => false, port: () => 0 },
      keys,
      library,
      text,
      pictures: noPictures,
      startService: start,
    });
    close.push(() => part.close());
    await part.apply();
    const store = runningStore(part);
    const dataset = old?.object ?? (await store.saveDataset(null, DATASET));
    const hashes: [string, string][] = [];
    const desk: DataDesk = createDataDesk({
      part,
      library,
      ...zoteroDesk(),
      text: {
        async md5(paper, key) {
          hashes.push([paper, key]);
          await beforeHash?.(paper, key);
          return text.md5(paper, key);
        },
      },
    });
    const seen = async (): Promise<DatasetView> => {
      await desk.settled();
      const shown = desk.shown().open;
      assert.isNotNull(shown);
      return shown!;
    };
    desk.openDataset(dataset);
    await seen();
    const read = async (paper: string, pdf: string, from = dataset) => {
      const service = await start({
        port: 0,
        keys,
        readings: (client) => store.readings(client),
        library,
        text,
        pictures: noPictures,
        note() {},
      });
      try {
        return await wire(
          service.port,
          key,
          call("read_paper", { dataset: from, paper, pdf, pages: [1] }),
        );
      } finally {
        await service.close();
      }
    };
    return { env, store, dataset, desk, seen, hashes, read };
  }

  it("tree has direct collection membership, one paper per library list, true unfiled, and refreshes on changes", async function () {
    const group = await live.group();
    const personal = Zotero.Libraries.userLibraryID;
    const root = await live.collection("C1 root", personal);
    const child = await live.collection("C1 child", personal, root);
    const article = await live.item(
      "journalArticle",
      "In both",
      "10.9999/tree",
    );
    const included = await live.item("conferencePaper", "Child only");
    const unfiled = await live.item("thesis", "Unfiled");
    const trashed = await live.item("patent", "Trashed");
    const album = await live.collection("C1 group root", group.libraryID);
    const patent = await live.item(
      "patent",
      "Group patent",
      undefined,
      group.libraryID,
    );
    article.addToCollection(root.id);
    article.addToCollection(child.id);
    included.addToCollection(child.id);
    trashed.addToCollection(root.id);
    trashed.deleted = true;
    patent.addToCollection(album.id);
    for (const row of [article, included, trashed, patent]) await row.saveTx();
    const pdf = await live.pdf(article);
    const note = new Zotero.Item("note");
    note.setNote("Not a regular item");
    await note.saveTx();
    close.push(() => note.eraseTx());
    const sources = zoteroSources() as ReturnType<typeof zoteroSources> &
      Partial<PaperSources>;
    assert.isFunction(sources.tree, "tree not built");
    const tree = await sources.tree!();
    const main = tree.find(({ libraryID }) => libraryID === personal)!;
    const other = tree.find(({ libraryID }) => libraryID === group.libraryID)!;
    assert.isBelow(tree.indexOf(main), tree.indexOf(other));
    assert.deepEqual(
      main.collections.filter(
        ({ key }) => key === root.key || key === child.key,
      ),
      [
        { key: root.key, name: root.name, depth: 0, papers: [pathOf(article)] },
        {
          key: child.key,
          name: child.name,
          depth: 1,
          papers: [pathOf(article), pathOf(included)],
        },
      ],
    );
    assert.deepInclude(other.collections, {
      key: album.key,
      name: album.name,
      depth: 0,
      papers: [pathOf(patent)],
    });
    assert.lengthOf(
      main.papers.filter(({ paper }) => paper === pathOf(article)),
      1,
    );
    assert.deepInclude(
      main.papers.find(({ paper }) => paper === pathOf(article)),
      {
        title: "In both",
        kind: "journalArticle",
        doi: "10.9999/tree",
      },
    );
    assert.include(
      main.papers
        .find(({ paper }) => paper === pathOf(article))!
        .pdfs.map(({ key }) => key),
      pdf.key,
    );
    assert.include(main.unfiled, pathOf(unfiled));
    assert.notInclude(main.unfiled, pathOf(article));
    assert.notInclude(
      main.papers.map(({ paper }) => paper),
      pathOf(trashed),
    );
    assert.notInclude(
      main.papers.map(({ paper }) => paper),
      pathOf(note),
    );
    assert.notInclude(
      main.papers.map(({ paper }) => paper),
      pathOf(patent),
    );
    assert.deepInclude(
      other.papers.find(({ paper }) => paper === pathOf(patent)),
      { kind: "patent" },
    );
    assert.isFunction(sources.watch);
    let changed = false;
    const stop = sources.watch!(() => {
      changed = true;
    });
    try {
      unfiled.addToCollection(root.id);
      await unfiled.saveTx();
      assert.isTrue(changed);
      const updated = (await sources.tree!()).find(
        ({ libraryID }) => libraryID === personal,
      )!;
      assert.include(
        updated.collections.find(({ key }) => key === root.key)!.papers,
        pathOf(unfiled),
      );
      assert.notInclude(updated.unfiled, pathOf(unfiled));
    } finally {
      stop();
    }
  });

  it("adds ticked items at once with the rule and extraction, without taking fingerprints", async function () {
    const f = await makeDesk();
    const article = await live.item("journalArticle", "Two PDFs");
    const first = await live.pdf(article, "First attachment");
    const excluded = await live.item("thesis", "Outside the rule");
    const unshared = await live.pdf(excluded, "Private thesis");
    const noPdf = await live.item("journalArticle", "No PDF");
    const paper = pathOf(article);
    const paths = [paper, pathOf(excluded), pathOf(noPdf)];
    const before = (await acts(f.env)).length;
    const proposal = requireProposal(
      await f.desk.propose(await f.seen(), { papers: paths }),
    );
    assert.deepEqual(
      proposal.papers.map(({ pdfs }) => pdfs),
      [1, 1, 0],
    );
    assert.deepEqual(proposal.reads, DEFAULT_RULE);
    const later = await live.pdf(article, "Second attachment");
    for (const item of proposal.papers) item.ticked = true;
    proposal.extract = [duration];
    proposal.reads = { kinds: ["journalArticle"], withDoi: false };
    assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
    assert.isEmpty(f.hashes);
    const written = await acts(f.env);
    assert.lengthOf(written, before + 1);
    const entries = written.at(-1)!.entries;
    assert.sameMembers(
      entries.map(({ kind }) => kind),
      ["dataset", "member", "member", "member"],
    );
    for (const entry of entries.filter(({ kind }) => kind === "member"))
      assert.deepEqual(entry.body, { state: "in" });
    assert.deepInclude(entries.find(({ kind }) => kind === "dataset")?.body, {
      reads: proposal.reads,
      extract: proposal.extract,
    });
    assert.deepEqual(
      (await f.store.papersOf(f.dataset)).map(({ paper }) => paper),
      paths,
    );
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await f.read(article.key, first.key))),
      "First attachment",
    );
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await f.read(article.key, later.key))),
      "Second attachment",
    );
    unavailable(await f.read(excluded.key, unshared.key));
  });

  it("keeps checked rows and drafts through desk rule and exception changes; a failed Add publishes neither change", async function () {
    const f = await makeDesk();
    const article = await live.item("journalArticle", "Existing paper");
    const incoming = await live.item("thesis", "Failed addition");
    await f.store.setMembers(f.dataset, [
      { of: pathOf(article), body: { state: "in" } },
    ]);
    const {
      rows: [row],
    } = await savePoint(f.store, undefined, pathOf(article));
    f.desk.openCard({ object: row.object, paper: row.paper });
    await f.seen();
    f.desk.typeName(f.desk.shown().card!, "My unsaved draft");
    const frozen = (await logText(f.env))
      .split("\n")
      .filter((line) => line.includes('"kind":"result"'))
      .join("\n");
    const assertStable = async () => {
      assert.deepEqual((await f.store.rows(f.dataset)).rows, [row]);
      assert.equal(f.desk.shown().drafts[0]?.name, "My unsaved draft");
      assert.equal(
        (await logText(f.env))
          .split("\n")
          .filter((line) => line.includes('"kind":"result"'))
          .join("\n"),
        frozen,
      );
    };
    assert.isFunction(f.desk.setAsks, "setAsks not built");
    assert.isFunction(f.desk.always, "always not built");
    const thesis = { kinds: ["thesis"], withDoi: false };
    assert.deepEqual(await f.desk.setAsks!(await f.seen(), { reads: thesis }), {
      kind: "saved",
    });
    assert.equal((await f.seen()).papers[0].read, "left-out");
    await assertStable();
    assert.deepEqual(await f.desk.always!(await f.seen(), row.paper, true), {
      kind: "saved",
    });
    assert.equal((await f.seen()).papers[0].read, "always");
    await assertStable();
    assert.deepEqual(await f.desk.always!(await f.seen(), row.paper, false), {
      kind: "saved",
    });
    assert.equal((await f.seen()).papers[0].read, "left-out");
    await assertStable();
    const proposal = requireProposal(
      await f.desk.propose(await f.seen(), {
        papers: [pathOf(incoming)],
      }),
    );
    proposal.papers[0].ticked = true;
    proposal.reads = DEFAULT_RULE;
    proposal.extract = [mode, medium, duration];
    const before = await logText(f.env);
    f.env.onStep = async (step) => {
      if (step === "before-log")
        throw new DOMException("C1 injected refusal", "QuotaExceededError");
    };
    try {
      assert.deepEqual(await f.desk.add(proposal), {
        kind: "failed",
        reason: "disk-full",
      });
    } finally {
      delete f.env.onStep;
    }
    assert.equal(await logText(f.env), before);
    await f.desk.reopen();
    assert.deepEqual((await f.seen()).reads, thesis);
    assert.deepEqual((await f.seen()).extract, [mode, medium, power]);
    assert.deepEqual(
      (await f.seen()).papers.map(({ paper }) => paper),
      [row.paper],
    );
    assert.equal(f.desk.shown().drafts[0]?.name, "My unsaved draft");
  });

  it("freezes a legacy dataset's extraction when changing its columns without reopening reading work", async function () {
    const { extract: _extract, ...defaults } = DATASET;
    const legacy = {
      ...defaults,
      name: "Legacy columns",
    };
    const f = await makeDesk(undefined, legacy);
    const { dataset } = f;
    const item = await live.item("journalArticle", "Already read");
    const paper = pathOf(item);
    const { key, md5 } = await live.pdf(item);
    const pdf = { key, md5 };
    await f.store.setMembers(dataset, [{ of: paper, body: { state: "in" } }]);
    const now = current();
    now.pdfs = [pdf];
    now.pages[0].pdf = pdf;
    const point = laser();
    for (const held of Object.values(point.values))
      if (held.place) held.place.pdf = pdf;
    const port = f.store.readings("Claude");
    taken(
      await port.submit(
        input(dataset, {
          paper,
          points: [point],
          seen: [pdf],
          sources: [{ ...pdf, version: "published" }],
        }),
        now,
      ),
    );
    const before = (await f.store.datasets()).find(
      ({ object }) => object === dataset,
    )!;
    assert.isUndefined(before.body.extract);
    const asked = extractOf(before.body);
    assert.deepEqual(asked, [mode, medium, power]);
    assert.deepEqual(
      (await port.papers(dataset)).map(({ state }) => state),
      ["read"],
    );

    const fields = [power, duration];
    const save = await f.desk.saveDataset(dataset, { ...before.body, fields });
    assert.equal(save.kind, "saved");
    const after = await f.seen();
    assert.deepEqual(after.body.fields, fields);
    assert.deepEqual(after.extract, asked);
    assert.deepEqual(
      (await port.papers(dataset)).map(({ state }) => state),
      ["read"],
    );
    const last = (await acts(f.env)).at(-1)!;
    assert.deepInclude(last.entries[0], {
      kind: "dataset",
      object: dataset,
      body: { ...before.body, fields, extract: asked },
    });
  });

  it("creates datasets through the desk with explicit or default reading choices", async function () {
    const f = await makeDesk();
    const { extract: _extract, ...defaults } = DATASET;
    const reads = { kinds: ["thesis"], withDoi: true };
    const extract = [duration];
    for (const [body, expectedRule, expectedFields] of [
      [
        { ...defaults, name: "Explicit choices", reads, extract },
        reads,
        [mode, medium, duration],
      ],
      [
        { ...defaults, name: "Default choices" },
        DEFAULT_RULE,
        [mode, medium, power],
      ],
    ] as const) {
      const result = await f.desk.saveDataset(null, body);
      assert.equal(result.kind, "saved");
      assert.isString(result.object);
      f.desk.openDataset(result.object!);
      const shown = await f.seen();
      assert.equal(shown.object, result.object);
      assert.equal(shown.body.name, body.name);
      assert.deepEqual(shown.reads, expectedRule);
      assert.deepEqual(shown.extract, [...expectedFields]);
      const stored = (await f.store.datasets()).find(
        ({ object }) => object === result.object,
      )!.body;
      assert.deepEqual(stored.reads ?? DEFAULT_RULE, expectedRule);
      assert.deepEqual(extractOf(stored), [...expectedFields]);
    }
  });

  it("keeps the reading rule and requested fields when the desk saves columns, chart or name", async function () {
    const f = await makeDesk();
    const reads = { kinds: ["conferencePaper"], withDoi: true };
    const extract = [duration];
    await f.store.setMembers(f.dataset, [], undefined, { reads, extract });
    const changes: Pick<DatasetBody, "name" | "fields" | "chart"> = {
      name: "Retitled extraction fixture",
      fields: [power, energy],
      chart: null,
    };
    for (const field of ["fields", "chart", "name"] as const) {
      const {
        reads: savedRule,
        extract: savedExtract,
        ...editable
      } = (await f.seen()).body;
      const updated = { ...editable, [field]: changes[field] };
      assert.deepInclude(await f.desk.saveDataset(f.dataset, updated), {
        kind: "saved",
      });
      const after = await f.seen();
      assert.deepEqual(after.body, {
        ...updated,
        reads: savedRule,
        extract: savedExtract,
      });
      assert.deepEqual(after.reads, reads);
      assert.deepEqual(after.extract, [mode, medium, duration]);
    }
  });

  it("saves a dataset name from a stale view without restoring its reading rule or requested fields", async function () {
    const f = await makeDesk();
    const earlierRule = { kinds: ["journalArticle", "thesis"], withDoi: false };
    const earlierExtract = [power];
    assert.isFunction(f.desk.setAsks);
    assert.deepEqual(
      await f.desk.setAsks!(await f.seen(), {
        reads: earlierRule,
        extract: earlierExtract,
      }),
      { kind: "saved" },
    );
    const before = await f.seen();
    const draft = { ...before.body, name: "Name typed in the old view" };
    assert.deepEqual(draft.reads, earlierRule);
    assert.deepEqual(extractOf(draft), [mode, medium, power]);

    const reads = { kinds: ["journalArticle"], withDoi: true };
    const extract = [duration];
    assert.deepEqual(await f.desk.setAsks!(before, { reads, extract }), {
      kind: "saved",
    });
    const current = await f.seen();
    assert.deepEqual(current.reads, reads);
    assert.deepEqual(current.extract, [mode, medium, duration]);

    assert.equal((await f.desk.saveDataset(f.dataset, draft)).kind, "saved");
    const after = await f.seen();
    assert.equal(after.body.name, draft.name);
    assert.deepEqual(after.reads, reads);
    assert.deepEqual(after.extract, [mode, medium, duration]);
    const [entry] = (await acts(f.env)).at(-1)!.entries;
    assert.deepInclude(entry, {
      kind: "dataset",
      object: f.dataset,
      body: { ...current.body, name: draft.name },
    });
  });

  it("keeps omitted asks and refuses stale settings and Add after either kind of change", async function () {
    const f = await makeDesk();
    const incoming = await live.item("thesis", "Stale proposal candidate");
    const paper = pathOf(incoming);
    assert.isFunction(f.desk.setAsks, "setAsks not built");
    const narrow = { kinds: ["journalArticle"], withDoi: true };
    const beforeRule = await f.seen();
    const wide = requireProposal(
      await f.desk.propose(beforeRule, { papers: [paper] }),
    );
    wide.papers[0].ticked = true;
    assert.deepEqual(wide.reads, DEFAULT_RULE);
    assert.deepEqual(wide.extract, [mode, medium, power]);
    const token = async () => (await f.store.membership(f.dataset)).state;
    assert.equal(beforeRule.membership, await token());
    assert.deepEqual(await f.desk.setAsks!(beforeRule, { reads: narrow }), {
      kind: "saved",
    });
    const changedRule = await f.seen();
    assert.notEqual(changedRule.membership, beforeRule.membership);
    assert.equal(changedRule.membership, await token());
    assert.deepEqual(changedRule.extract, wide.extract);
    assert.deepEqual(changedRule.reads, narrow);
    const noWrite = async (proposal: typeof wide, stale: DatasetView) => {
      const before = await logText(f.env);
      assert.equal(
        await f.store.setMembers(
          f.dataset,
          [{ of: paper, body: { state: "in" } }],
          stale.membership,
          { reads: DEFAULT_RULE },
        ),
        "changed",
      );
      assert.deepEqual(await f.desk.setAsks!(stale, { reads: DEFAULT_RULE }), {
        kind: "changed",
      });
      assert.deepEqual(await f.desk.add(proposal), { kind: "changed" });
      assert.equal(await logText(f.env), before);
      assert.deepEqual((await f.seen()).reads, narrow);
      assert.isEmpty(await f.store.papersOf(f.dataset));
    };
    await noWrite(wide, beforeRule);

    const beforeExtract = await f.seen();
    const oldExtract = requireProposal(
      await f.desk.propose(beforeExtract, {
        papers: [paper],
      }),
    );
    oldExtract.papers[0].ticked = true;
    assert.deepEqual(oldExtract.extract, [mode, medium, power]);
    assert.deepEqual(
      await f.desk.setAsks!(beforeExtract, { extract: [duration] }),
      { kind: "saved" },
    );
    const changedExtract = await f.seen();
    assert.notEqual(changedExtract.membership, beforeExtract.membership);
    assert.equal(changedExtract.membership, await token());
    assert.deepEqual(changedExtract.reads, narrow);
    assert.deepEqual(changedExtract.extract, [mode, medium, duration]);
    await noWrite(oldExtract, beforeExtract);
    assert.deepEqual((await f.seen()).extract, [mode, medium, duration]);
  });

  it("the card keeps a checked field and leaves the added field and its calculation unchecked", async function () {
    try {
      await startWindow();
      const f = await deskFixture();
      const rate = "repetition-rate";
      const manual = laser("38", "Checked pulse result");
      manual.values[mode].value = { kind: "choice", choice: "Q-switched" };
      for (const value of Object.values(manual.values)) value.place = null;
      const {
        rows: [initial],
      } = await savePoint(f.store, manual);
      taken(
        await f.store
          .readings("Claude")
          .submit(
            input(f.dataset, { run: "initial PDF inventory" }),
            current(),
          ),
      );
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        fields: [power, rate, energy],
        extract: [rate],
      });
      const paper = current();
      paper.pages[0].pages[0]!.blocks.push({
        type: "paragraph",
        text: "Repetition rate: 2 MHz.",
      });
      const answer = taken(
        await f.store.readings("Claude").submit(
          input(f.dataset, {
            run: "add repetition rate",
            additions: [
              { result: initial.object, values: { [rate]: held("2", "MHz") } },
            ],
          }),
          paper,
        ),
      );
      assert.deepEqual(answer.additions?.[0].doubts, []);
      await f.settled();
      const page = await openView(f.desk);
      await page.openCard(initial.object);
      assert.equal(page.stateOf(page.field(power)), "checked");
      assert.equal(page.stateOf(page.field(rate)), "not-checked");
      const computed = page.one(".data-computed", page.field(energy));
      assert.equal(page.stateOf(computed), "not-checked");
      assert.include(page.words(computed), f.desk.shown().fields[rate].name);
    } finally {
      try {
        await cleanupViews();
      } finally {
        await endWindow();
      }
    }
  });

  it("distinguishes duplicates, removed items and items with no PDF", async function () {
    const f = await makeDesk();
    const owner = await live.item(
      "journalArticle",
      "Existing DOI owner",
      "10.9999/duplicate",
    );
    const removed = await live.item("journalArticle", "Removed from dataset");
    const duplicate = await live.item(
      "journalArticle",
      "Duplicate",
      "10.9999/duplicate",
    );
    const empty = await live.item("journalArticle", "No PDF");
    await savePoint(f.store, undefined, pathOf(owner));
    await f.store.setMembers(f.dataset, [
      { of: pathOf(removed), body: { state: "out" } },
    ]);
    const paths = [removed, duplicate, empty].map(pathOf);
    const proposal = requireProposal(
      await f.desk.propose(await f.seen(), { papers: paths }),
    );
    assert.deepInclude(proposal.papers[0], { now: "out", ticked: false });
    assert.deepEqual(proposal.papers[1].duplicateOf, [pathOf(owner)]);
    assert.equal(proposal.papers[2].pdfs, 0);
    for (const item of proposal.papers) item.ticked = true;
    assert.deepEqual(await f.desk.add(proposal), { kind: "saved" });
    assert.isEmpty(f.hashes);
    assert.deepEqual(
      (await f.store.papersOf(f.dataset)).map(({ paper }) => paper),
      paths,
    );
    assert.isTrue(
      (await f.seen()).papers.find(({ paper }) => paper === paths[1])?.twins
        ?.duplicate,
    );
  });
});
