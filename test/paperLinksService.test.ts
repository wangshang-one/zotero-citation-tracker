import { assert } from "chai";
import type {
  DatasetsAnswer,
  GuideAnswer,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { A, B, acts } from "./paperDataFixtures";
import { draftAt, nameOf, tool, unavailable } from "./paperServiceFixtures";
import { live, pdf, title, wireLinks, words } from "./paperLinksWireFixtures";
import { keptEntries, look, otherRoot, root } from "./paperLinksFixtures";

describe("D31 linked membership over HTTP", function () {
  this.timeout(12_000);

  afterEach(live.cleanup);

  for (const initial of ["one link", "no links"] as const) {
    it(`uses a new link without a service restart after first answering with ${initial}`, async function () {
      const links = initial === "one link" ? [root] : [];
      const f = await wireLinks(undefined, links);
      const list = async () =>
        tool<PapersAnswer>(await f.send("list_papers")).papers.map(
          ({ paper }) => paper,
        );
      const before = initial === "one link" ? [nameOf(A)] : [];
      assert.deepEqual(await list(), before);
      unavailable(await f.read(nameOf(B)));

      assert.equal(
        await f.store.setMembers(f.dataset, [], undefined, {
          collections: [...links, otherRoot],
        }),
        "saved",
      );
      assert.deepEqual(await list(), [...before, nameOf(B)]);
      assert.include((await f.read(nameOf(B))).body, words);
      const draft = draftAt(await f.guide(), nameOf(B), pdf, "102");
      assert.lengthOf(
        tool<TakenAnswer>(await f.send("submit_readings", draft)).taken,
        1,
      );
    });
  }

  it("serves all four tools for a paper arriving later without another grant or a list write", async function () {
    const f = await wireLinks();
    f.state.members = [];
    const before = await f.log();
    const request = draftAt(await f.guide(), nameOf(A), pdf, "102");
    const absent = unavailable(await f.read("UNKNOWN1"));
    assert.deepEqual(unavailable(await f.read()), absent);
    assert.deepEqual(
      unavailable(await f.send("submit_readings", request)),
      absent,
    );
    assert.deepEqual(
      tool<PapersAnswer>(await f.send("list_papers")).papers,
      [],
    );
    assert.isEmpty(f.accesses.read);
    assert.isEmpty(f.accesses.hash);

    f.state.members.push(A);
    const guide = await f.send("get_guide");
    assert.equal(tool<GuideAnswer>(guide).dataset?.id, f.dataset);
    assert.notInclude(guide.body, title);
    assert.notInclude(guide.body, root);
    const list = tool<PapersAnswer>(await f.send("list_papers"));
    assert.deepEqual(
      list.papers.map(({ paper, state }) => [paper, state]),
      [[nameOf(A), "to-read"]],
    );
    assert.deepInclude(tool<DatasetsAnswer>(await liveCounts(f)).datasets, {
      id: f.dataset,
      name: "Waveguides",
      papers: 1,
    });
    assert.include((await f.read()).body, words);
    assert.equal(
      await f.log(),
      before,
      "guide, list and read never keep an item",
    );
    f.calls.length = 0;
    const answer = tool<TakenAnswer>(await f.send("submit_readings", request));
    assert.lengthOf(answer.taken, 1);
    const submissionLooks = f.calls.filter(({ collections }) =>
      collections.includes(root),
    );
    assert.isAtLeast(
      submissionLooks.length,
      3,
      "request, store act and release",
    );
    for (const { only } of submissionLooks) assert.deepEqual(only, [A]);
    const written = await f.log();
    assert.deepEqual(
      tool<TakenAnswer>(await f.send("submit_readings", request)),
      answer,
    );
    assert.equal(await f.log(), written);
    assert.notEqual(
      tool<PapersAnswer>(await f.send("list_papers")).papers[0].state,
      "to-read",
    );
    f.state.members = [];
    assert.include(
      (await f.read()).body,
      words,
      "after a reading its membership is kept",
    );
    assert.lengthOf(await keptEntries(f.env), 1);
  });

  for (const answer of ["unknown", "deleted"] as const) {
    it(`returns no list metadata or PDF and takes no submission when the collection is ${answer}`, async function () {
      const f = await wireLinks();
      const request = draftAt(await f.guide(), nameOf(A), pdf, "102");
      assert.lengthOf(
        tool<PapersAnswer>(await f.send("list_papers")).papers,
        1,
      );
      const absent = unavailable(await f.read("UNKNOWN1"));
      f.state.members = answer === "unknown" ? null : [];
      const before = await f.log();
      const list = await f.send("list_papers");
      const guide = await f.send("get_guide");
      assert.equal(tool<GuideAnswer>(guide).dataset?.id, f.dataset);
      assert.deepEqual(tool<PapersAnswer>(list), { leftOut: 0, papers: [] });
      assert.deepInclude(tool<DatasetsAnswer>(await liveCounts(f)).datasets, {
        id: f.dataset,
        name: "Waveguides",
        papers: 0,
      });
      assert.deepEqual(unavailable(await f.read()), absent);
      assert.deepEqual(
        unavailable(await f.send("submit_readings", request)),
        absent,
      );
      assert.notInclude(list.body, title);
      assert.equal(await f.log(), before);
    });
  }

  it("refuses submission after a listed paper moves out, even when explicitly in another dataset", async function () {
    const f = await wireLinks();
    const { object: other } = (await f.store.datasets()).find(
      ({ object }) => object !== f.dataset,
    )!;
    await f.store.setMembers(other, [{ of: A, body: { state: "in" } }]);
    const request = draftAt(await f.guide(), nameOf(A), pdf, "102");
    assert.lengthOf(tool<PapersAnswer>(await f.send("list_papers")).papers, 1);
    f.state.members = [B];
    const before = await f.log();
    const absent = unavailable(await f.read("UNKNOWN1"));
    assert.deepEqual(
      unavailable(await f.send("submit_readings", request)),
      absent,
    );
    assert.deepEqual(unavailable(await f.read()), absent);
    assert.equal(await f.log(), before);
  });

  it("filters a linked paper until its kind fits and reports no PDF without reading it", async function () {
    const f = await wireLinks();
    const item = f.inventory.get(A)!;
    item.kind = "thesis";
    const request = draftAt(await f.guide(), nameOf(A), pdf, "102");
    const absent = unavailable(await f.read("UNKNOWN1"));
    const before = await f.log();
    assert.deepEqual(tool<PapersAnswer>(await f.send("list_papers")), {
      leftOut: 1,
      papers: [],
    });
    assert.deepEqual(unavailable(await f.read()), absent);
    assert.deepEqual(
      unavailable(await f.send("submit_readings", request)),
      absent,
    );
    item.kind = "journalArticle";
    const original = item.pdfs;
    item.pdfs = [];
    assert.deepInclude(
      tool<PapersAnswer>(await f.send("list_papers")).papers[0],
      { state: "no-pdf", pdfs: [] },
    );
    assert.deepEqual(unavailable(await f.read()), absent);
    item.pdfs = original;
    assert.deepInclude(
      tool<PapersAnswer>(await f.send("list_papers")).papers[0],
      { state: "to-read" },
    );
    assert.include((await f.read()).body, words);
    assert.equal(await f.log(), before);
  });

  it("Read anyway gives a linked paper an explicit in entry without kept", async function () {
    const f = await wireLinks();
    f.inventory.get(A)!.kind = "thesis";
    const view = await f.store.membership(f.dataset, look());
    const before = (await acts(f.env)).length;
    await f.store.setMembers(
      f.dataset,
      [
        {
          of: A,
          body: { state: "in", always: true },
          shown: view.papers[0].shown,
        },
      ],
      view.state,
      undefined,
      () => look(),
    );
    f.state.members = [];
    assert.include((await f.read()).body, words);
    assert.deepInclude((await f.store.papersOf(f.dataset, look([])))[0], {
      paper: A,
      always: true,
      by: "itself",
    });
    assert.isEmpty(await keptEntries(f.env, before));
  });
});

function liveCounts(f: Awaited<ReturnType<typeof wireLinks>>) {
  // The fixture's send() names the linked dataset; this is the unscoped list.
  return f.sendUnscoped("list_papers");
}
