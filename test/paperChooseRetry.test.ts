import { assert } from "chai";
import { DEFAULT_RULE } from "../src/modules/paperData/contract";
import { pathOf } from "./paperC1LiveFixtures";
import {
  chooseFixtures,
  closeMenu,
  collection,
  collectionId,
  collectionPath,
  command,
  entry,
  hasPaper,
  menu,
  paperRow,
  search,
  tick,
  tickOf,
  pressAdd,
} from "./paperChooseFixture";
import { logText } from "./paperDataFixtures";
import { gate } from "./paperServiceFixtures";
import { staged, until } from "./paperViewFixture";

const fx = chooseFixtures();
const changed = /changed|变化|变更|更改/i;
const conference = /conference paper|会议论文/i;
const duration = /pulse duration|脉冲宽度|脉冲时长/i;

describe("C2 Add retries", function () {
  this.timeout(25_000);

  before(fx.before);

  afterEach(fx.afterEach);

  after(fx.after);

  it("rebases a stale Add with only local edits, including the same link and an explicit untick", async function () {
    const id = Zotero.Libraries.userLibraryID;
    const starting = await fx.live.collection("Original retained link", id);
    const shared = await fx.live.collection("Link both windows selected", id);
    const remote = await fx.live.collection("Other window's new link", id);
    const removed = await fx.live.withPdf(
      "journalArticle",
      "C2 reference at the old link",
    );
    const excluded = await fx.live.withPdf(
      "journalArticle",
      "C2 excluded here",
    );
    const oldException = await fx.live.item("thesis", "C2 old exception");
    const added = await fx.live.withPdf("journalArticle", "C2 added here");
    const R = await fx.addTo(removed, starting);
    const E = await fx.addTo(excluded, starting);
    const U = pathOf(oldException);
    const L = pathOf(added);
    await fx.live.pdf(oldException);
    const f = await fx.setup({
      reads: { kinds: [...DEFAULT_RULE.kinds, "patent"], withDoi: false },
      extract: ["output-power", "pulse-energy"],
      collections: [collectionPath(starting)],
    });
    await f.store.setMembers(f.dataset, [
      { of: U, body: { state: "in", always: true } },
    ]);
    const stage = staged(f.desk);
    const send = gate();
    const answers: string[] = [];
    stage.acts.add = async (proposal) => {
      if (!answers.length) await send.hold();
      const answer = await f.desk.add(proposal);
      answers.push(answer.kind);
      return answer;
    };
    const { page, answer } = await f.choose({ desk: stage.desk });
    await until(
      () => hasPaper(page, E) && hasPaper(page, L),
      "initial paper rows",
    );
    assert.equal(tickOf(paperRow(page, E)), "true", "initial linked tick");
    assert.isNotOk(
      hasPaper(page, U),
      "a thesis is not listed, also one with an exception",
    );
    tick(page, paperRow(page, E));
    tick(page, paperRow(page, L));
    await until(
      () => page.all(`[data-collection="${collectionId(shared)}"]`)[0],
      "shared link row",
    );
    tick(page, collection(page, shared));
    await until(
      () =>
        tickOf(collection(page, shared)) === "true" &&
        tickOf(paperRow(page, E)) === "false",
      "local intent has been drawn",
    );

    const rule = await menu(page, "rule");
    await command(entry(rule, conference));
    await closeMenu(page, rule);
    const data = await menu(page, "data");
    await command(entry(data, duration));
    await closeMenu(page, data);
    const other = f.makeDesk();
    let remoteLog: string;
    await pressAdd(page);
    try {
      await send.entered();
      assert.equal(
        (await other.takeOut(await f.current(other), R)).kind,
        "saved",
      );
      assert.equal(
        (await other.always(await f.current(other), U, false)).kind,
        "saved",
      );
      assert.equal(
        (
          await other.setAsks(await f.current(other), {
            reads: { ...DEFAULT_RULE, withDoi: true },
            extract: ["output-power", "repetition-rate"],
            collections: [starting, shared, remote].map(collectionPath),
          })
        ).kind,
        "saved",
      );
      remoteLog = await logText(f.env);
    } finally {
      send.release();
    }
    await until(
      () =>
        answers[0] === "changed" &&
        page.readOut().some((line) => changed.test(line)),
      "the stale Add explicitly waits for another Add",
    );
    assert.equal(await logText(f.env), remoteLog);
    assert.deepEqual(answers, ["changed"], "no automatic Add");
    assert.equal(
      tickOf(collection(page, shared)),
      "true",
      "the same link stays on",
    );
    assert.equal(
      tickOf(collection(page, remote)),
      "true",
      "untouched remote link stays on",
    );
    assert.equal(
      tickOf(paperRow(page, E)),
      "false",
      "explicit untick survives the redraw",
    );
    assert.equal(tickOf(paperRow(page, R)), "false", "remote take-out remains");
    assert.match(
      page.told(paperRow(page, R)),
      /changed|taken out|removed|变化|移出|移除/i,
    );
    assert.isNotOk(hasPaper(page, U), "nor after its exception is gone");
    assert.equal(tickOf(paperRow(page, L)), "true", "the local tick stays");
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    const after = await f.current();
    assert.deepEqual(
      after.reads,
      { kinds: ["journalArticle", "preprint"], withDoi: false },
      "a DOI filter that no control shows does not stay",
    );
    assert.includeMembers(after.extract, [
      "output-power",
      "pulse-duration",
      "repetition-rate",
    ]);
    assert.notInclude(after.extract, "pulse-energy");
    assert.sameMembers(
      after.collections!,
      [starting, shared, remote].map(collectionPath),
    );
    const membership = await f.members();
    assert.sameMembers(membership.out.papers, [E, R]);
    assert.sameDeepMembers(
      membership.papers.map(({ paper, always }) => [paper, always]),
      [
        [U, false],
        [L, false],
      ],
    );
    assert.deepEqual(answers, ["changed", "saved"]);
  });

  it("refreshes a kind-only change and accepts Add without asking again", async function () {
    const paper = await fx.live.item("journalArticle", "C2 kind changes alone");
    const P = pathOf(paper);
    await fx.live.pdf(paper);
    const f = await fx.setup();
    const stage = staged(f.desk);
    const attempted: string[] = [];
    stage.acts.add = async (proposal) => {
      const answer = await f.desk.add(proposal);
      attempted.push(answer.kind);
      return answer;
    };
    const { page, answer } = await f.choose({ desk: stage.desk });
    await until(() => hasPaper(page, P), "initial row");
    tick(page, paperRow(page, P));
    paper.setType(Number(Zotero.ItemTypes.getID("conferencePaper")));
    await paper.saveTx();
    await until(
      () => conference.test(page.words(paperRow(page, P))),
      "only the paper kind refreshed",
    );
    assert.equal(tickOf(paperRow(page, P)), "true");
    assert.isFalse(page.readOut().some((line) => changed.test(line)));
    await pressAdd(page);
    assert.deepEqual(await answer, { kind: "saved" });
    assert.deepEqual(attempted, ["saved"]);
    assert.deepEqual(
      (await f.members()).papers.map(({ paper }) => paper),
      [P],
    );
    assert.equal((await f.current()).papers[0].read, "read");
  });

  it("retains an explicit choice and reports failed proposal lookup without writing", async function () {
    const root = await fx.live.collection(
      "Unavailable proposal source",
      Zotero.Libraries.userLibraryID,
    );
    const independent = await fx.live.withPdf(
      "journalArticle",
      "Independent tick before lookup fails",
    );
    const P = pathOf(independent);
    const f = await fx.setup();
    const stage = staged(f.desk);
    let failed = false;
    stage.acts.propose = async (seen, source) => {
      if (source.collections?.includes(collectionPath(root))) {
        failed = true;
        return null;
      }
      return f.desk.propose(seen, source);
    };
    const before = await logText(f.env);
    const { page, answer } = await f.choose({ desk: stage.desk });
    await until(() => hasPaper(page, P), "independent row");
    tick(page, paperRow(page, P));
    tick(page, collection(page, root));
    await until(
      () =>
        failed &&
        page
          .readOut()
          .some((line) =>
            /unavailable|could not|cannot|无法|不可用/i.test(line),
          ),
      "the failed proposal is reported",
    );
    assert.equal(tickOf(paperRow(page, P)), "true");
    assert.isTrue(page.usable(search(page)));
    assert.equal(await logText(f.env), before);
    page.press(page.act("cancel"));
    assert.isNull(await answer);
  });
});
