import { assert } from "chai";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import type {
  PapersAnswer,
  TakenAnswer,
  GuideAnswer,
} from "../src/modules/paperData/serviceContract";
import {
  DATASET,
  acts,
  close,
  environment,
  logText,
  open,
  savePoint,
  point,
  explicitMembers,
} from "./paperDataFixtures";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import {
  draftAt,
  gate,
  latch,
  tool,
  unavailable,
  within,
} from "./paperServiceFixtures";
import { gone, here, into } from "./paperC1bFixtures";

const live = liveFixtures();
const title = "C1b absorbed paper";
const replaces = "dc:replaces" as const;

async function nativeMerge(survivor: Zotero.Item, loser: Zotero.Item) {
  const uri = Zotero.URI.getItemURI(loser);
  await Zotero.Items.merge(survivor, [loser]);
  const trashed = Zotero.Items.get(loser.id);
  assert.isTrue(
    trashed !== false && trashed.deleted,
    "native merge trashes the loser",
  );
  assert.include(survivor.getRelationsByPredicate(replaces), uri);
}

const item = (name: string) => live.item("journalArticle", name);

async function claimAlso(loser: Zotero.Item, rival: Zotero.Item) {
  // Deliberately anomalous input made through the native relation API.
  rival.addRelation(replaces, Zotero.URI.getItemURI(loser));
  await rival.saveTx();
  assert.include(
    rival.getRelationsByPredicate(replaces),
    Zotero.URI.getItemURI(loser),
  );
}

async function restoreLoser(survivor: Zotero.Item, loser: Zotero.Item) {
  loser.deleted = false;
  await loser.saveTx();
  assert.isFalse(loser.deleted);
  assert.notInclude(
    survivor.getRelationsByPredicate(replaces),
    Zotero.URI.getItemURI(loser),
  );
}

async function recordPair(survivor: Zotero.Item, loser: Zotero.Item) {
  const from = pathOf(loser);
  const to = pathOf(survivor);
  const env = await environment();
  const store = await open(env);
  const dataset = await store.saveDataset(null, DATASET);
  await store.setMembers(
    dataset,
    [from, to].map((of) => ({ of, body: { state: "in" } })),
  );
  const [old] = (await savePoint(store, undefined, from)).rows;
  const [other] = (
    await savePoint(store, point("83", "Survivor point", undefined, null), to)
  ).rows;
  return { from, to, env, store, dataset, old, other };
}

describe("C1b Zotero 11 merge addresses", function () {
  this.timeout(15_000);

  afterEach(live.cleanup);

  for (const transition of [
    "undo",
    "second claimant",
    "merge",
    "unchanged",
  ] as const) {
    it(`lists only stable address groups when the last PDF check sees ${transition}`, async function () {
      const library = zoteroPapers();
      const text = zoteroText();
      const release = gate();
      let requested = false;
      let assembled = false;
      const f = await live.service(
        library,
        {
          ...text,
          async md5(paper, key) {
            const md5 = await text.md5(paper, key);
            if (assembled) {
              assembled = false;
              await release.hold();
            }
            return md5;
          },
        },
        (port) => ({
          ...port,
          async papers(...args) {
            const answer = await port.papers(...args);
            if (requested) {
              requested = false;
              assembled = true;
            }
            return answer;
          },
        }),
      );
      const survivor = await item("Stable-address survivor");
      const loser = await item("Stable-address predecessor");
      const rival = await item("Stable-address rival");
      await live.pdf(survivor, "Output power 102 mW.");
      const paths = [pathOf(survivor), pathOf(loser)];
      await f.store.setMembers(
        f.dataset,
        paths.map((of) => ({ of, body: { state: "in" } })),
      );
      const [first] = (
        await savePoint(
          f.store,
          point("102", "Survivor result", undefined, null),
          paths[0],
        )
      ).rows;
      const [second] = (
        await savePoint(
          f.store,
          point("93", "Predecessor result", undefined, null),
          paths[1],
        )
      ).rows;
      if (transition !== "merge") await nativeMerge(survivor, loser);
      const args = { dataset: f.dataset };
      const control = tool<PapersAnswer>(await f.send("list_papers", args));
      assert.equal(control.leftOut, 0);
      assert.lengthOf(control.papers, transition === "merge" ? 2 : 1);
      assert.sameMembers(
        control.papers.flatMap(({ results }) => results.map(({ id }) => id)),
        [first.object, second.object],
      );
      const before = await logText(f.env);
      requested = true;
      const pending = f.send("list_papers", args);
      void pending.catch(() => {});
      try {
        await release.entered();
        if (transition === "undo") await restoreLoser(survivor, loser);
        if (transition === "second claimant") await claimAlso(loser, rival);
        if (transition === "merge") await nativeMerge(survivor, loser);
      } finally {
        release.release();
        const answer = tool<PapersAnswer>(await pending);
        // Only the previously assembled survivor is still a member and can count
        // as left out. A predecessor newly restored during release wasn't assembled.
        assert.deepEqual(
          answer,
          transition === "unchanged" ? control : { papers: [], leftOut: 1 },
        );
      }
      assert.equal(await logText(f.env), before);
    });
  }

  it("follows a native merge using the survivor's actual attachments and refuses the old address", async function () {
    const f = await live.service();
    const survivor = await item("C1b survivor");
    const loser = await item(title);
    const source = await live.pdf(
      loser,
      "Output power 102 mW. C1b old source.",
    );
    const pdf = { key: source.key, md5: source.md5 };
    const from = pathOf(loser);
    const to = pathOf(survivor);
    await f.store.setMembers(f.dataset, [{ of: from, body: { state: "in" } }]);
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    ).version;
    const submitted = draftAt(guide, loser.key, pdf, "102");
    submitted.dataset = f.dataset;
    assert.isFalse(
      tool<TakenAnswer>(await f.send("submit_readings", submitted)).waits,
    );
    const before = await logText(f.env);
    await nativeMerge(survivor, loser);
    assert.deepEqual(
      Zotero.Items.get(survivor.getAttachments()).map(({ key }) => key),
      [pdf.key],
      "native merge moves the unmatched PDF with its original key",
    );
    assert.isEmpty(loser.getAttachments());
    const z = zoteroPapers();
    assert.deepEqual(
      z.look([to], []).places.get(from),
      into(to),
      "a survivor lookup expands its predecessors",
    );
    const listing = tool<PapersAnswer>(
      await f.send("list_papers", { dataset: f.dataset }),
    );
    assert.deepEqual(
      listing.papers.map(({ paper }) => paper),
      [survivor.key],
    );
    assert.lengthOf(listing.papers[0].results, 1);
    assert.notEqual(listing.papers[0].state, "to-read");
    const [present] = listing.papers[0].pdfs;
    assert.equal(present.md5, pdf.md5);
    const args = { dataset: f.dataset, pdf: present.key, pages: [1] };
    assert.include(
      (await f.send("read_paper", { ...args, paper: survivor.key })).body,
      "C1b old source",
    );
    const absent = unavailable(
      await f.send("read_paper", { ...args, paper: "UNKNOWN1" }),
    );
    assert.deepEqual(
      unavailable(await f.send("read_paper", { ...args, paper: loser.key })),
      absent,
    );
    assert.deepEqual(
      unavailable(await f.send("submit_readings", submitted)),
      absent,
    );
    assert.equal(await logText(f.env), before);
  });

  for (const timing of ["before start", "after start"] as const) {
    it(`follows synchronized merge data visible ${timing}`, async function () {
      const survivor = await item("Receiving survivor");
      const loser = await item(title);
      const env = await environment();
      const initial = await open(env);
      const dataset = await initial.saveDataset(null, DATASET);
      const from = pathOf(loser);
      const to = pathOf(survivor);
      await initial.setMembers(dataset, [{ of: from, body: { state: "in" } }]);
      const [row] = (await savePoint(initial, undefined, from)).rows;
      const before = await logText(env);
      await close(initial);
      // Stand-in for delivery by sync. The item flags and relations are native merge
      // output in this library. No server or replay of invented URI records is involved.
      if (timing === "before start") await nativeMerge(survivor, loser);
      const store = await open(env);
      if (timing === "after start") {
        assert.deepEqual((await store.rows(dataset)).rows, [row]);
        await nativeMerge(survivor, loser);
      }
      const z = zoteroPapers();
      const places = z.look([from], []);
      assert.deepEqual(places.places.get(from), into(to));
      assert.deepEqual(places.places.get(to), here);
      assert.deepEqual(explicitMembers(await store.papersOf(dataset, places)), [
        { paper: to, always: false },
      ]);
      assert.deepEqual(
        (await store.paper(to, places)).rows.map(({ object }) => object),
        [row.object],
      );
      assert.equal(await logText(env), before);
    });
  }

  it("follows a three-item native merge chain", async function () {
    const a = await item("Chain A");
    const b = await item("Chain B");
    const c = await item("Chain C");
    const f = await live.service();
    const from = [a, b, c].map(pathOf);
    await f.store.setMembers(
      f.dataset,
      from.map((of) => ({ of, body: { state: "in" } })),
    );
    for (const [index, paper] of from.entries())
      await savePoint(
        f.store,
        point(String(101 + index), "Chain " + index, undefined, null),
        paper,
      );
    const before = await logText(f.env);
    await nativeMerge(b, a);
    await nativeMerge(c, b);
    assert.include(
      c.getRelationsByPredicate(replaces),
      Zotero.URI.getItemURI(a),
    );
    assert.notInclude(
      b.getRelationsByPredicate(replaces),
      Zotero.URI.getItemURI(a),
    );
    const z = zoteroPapers();
    for (const requested of [from[0], from[2]]) {
      const locations = z.look([requested], []);
      assert.deepEqual(locations.places.get(from[0]), into(from[2]));
      assert.deepEqual(locations.places.get(from[1]), into(from[2]));
      assert.deepEqual(locations.places.get(from[2]), here);
      assert.lengthOf((await f.store.paper(from[2], locations)).rows, 3);
    }
    assert.equal(await logText(f.env), before);
  });

  for (const contenders of ["none", "two living", "another library"] as const) {
    it(`treats a trashed address with ${contenders} replacement candidates as gone`, async function () {
      const loser = await item(title);
      const from = pathOf(loser);
      let candidate: Zotero.Item | undefined;
      if (contenders === "two living") {
        candidate = await item("Native survivor");
        await nativeMerge(candidate, loser);
        const rival = await item("Competing survivor");
        await claimAlso(loser, rival);
      } else {
        loser.deleted = true;
        await loser.saveTx();
        if (contenders === "another library") {
          const group = await live.group();
          candidate = await live.item(
            "journalArticle",
            "Cross-library claimant",
            undefined,
            group.libraryID,
          );
          // Deliberate anomalous relation across libraries.
          await claimAlso(loser, candidate);
        }
      }
      const z = zoteroPapers();
      assert.deepEqual(z.look([from], []).places.get(from), gone);
      if (candidate) {
        if (contenders === "two living")
          assert.deepEqual(
            z.look([pathOf(candidate)], []).places.get(from),
            gone,
          );
        const places = z.look([from, pathOf(candidate)], []);
        assert.deepEqual(places.places.get(from), gone);
        assert.deepEqual(places.places.get(pathOf(candidate)), here);
      }
    });
  }

  it("restores both addresses and their own rows after Zotero removes the replacement relation", async function () {
    const survivor = await item("Restoring survivor");
    const loser = await item(title);
    const f = await recordPair(survivor, loser);
    const before = await logText(f.env);
    await nativeMerge(survivor, loser);
    await restoreLoser(survivor, loser);
    const z = zoteroPapers();
    const places = z.look([f.from, f.to], []);
    assert.deepEqual(places.places.get(f.from), here);
    assert.deepEqual(places.places.get(f.to), here);
    assert.deepEqual((await f.store.paper(f.from, places)).rows, [f.old]);
    assert.deepEqual((await f.store.paper(f.to, places)).rows, [f.other]);
    assert.equal(await logText(f.env), before);
  });

  it("keeps a restored address here even if a replacement claim is written back", async function () {
    const survivor = await item("Stale claimant");
    const loser = await item(title);
    await nativeMerge(survivor, loser);
    await restoreLoser(survivor, loser);
    await claimAlso(loser, survivor);
    const z = zoteroPapers();
    const places = z.look([pathOf(survivor)], []);
    assert.deepEqual(places.places.get(pathOf(loser)), here);
    assert.deepEqual(places.places.get(pathOf(survivor)), here);
  });

  it("keeps both results on the survivor after the merge loser's trash is emptied", async function () {
    const group = await live.group();
    const survivor = await live.item(
      "journalArticle",
      "Survivor after erase",
      undefined,
      group.libraryID,
    );
    // Own this item's cleanup because emptyTrash may already have erased it.
    const loser = new Zotero.Item("journalArticle");
    loser.libraryID = group.libraryID;
    loser.setField("title", title);
    await loser.saveTx();
    const id = loser.id;
    try {
      const f = await recordPair(survivor, loser);
      const before = await logText(f.env);
      const uri = Zotero.URI.getItemURI(loser);
      await nativeMerge(survivor, loser);
      assert.equal(await Zotero.Items.emptyTrash(group.libraryID), 1);
      assert.isFalse(Zotero.Items.get(id));
      assert.include(survivor.getRelationsByPredicate(replaces), uri);
      const z = zoteroPapers();
      const places = z.look([f.from], []);
      assert.deepEqual(places.places.get(f.from), into(f.to));
      assert.deepEqual(places.places.get(f.to), here);
      assert.sameMembers(
        (await f.store.rows(f.dataset, places)).rows.map(
          ({ object }) => object,
        ),
        [f.old.object, f.other.object],
      );
      assert.deepEqual(
        explicitMembers(await f.store.papersOf(f.dataset, places)),
        [{ paper: f.to, always: false }],
      );
      assert.equal(await logText(f.env), before);
    } finally {
      if (Zotero.Items.get(id)) await loser.eraseTx();
    }
  });

  it("hides every merged address while the survivor is trashed and restores all results", async function () {
    const survivor = await item("Trashed survivor");
    const loser = await item(title);
    const f = await recordPair(survivor, loser);
    const before = await logText(f.env);
    const uri = Zotero.URI.getItemURI(loser);
    await nativeMerge(survivor, loser);
    survivor.deleted = true;
    await survivor.saveTx();
    try {
      assert.isTrue(survivor.deleted);
      assert.isTrue(loser.deleted);
      assert.include(survivor.getRelationsByPredicate(replaces), uri);
      const z = zoteroPapers();
      const places = z.look([f.from, f.to], []);
      assert.deepEqual(places.places.get(f.from), gone);
      assert.deepEqual(places.places.get(f.to), gone);
      assert.isEmpty(await f.store.papersOf(f.dataset, places));
      assert.isEmpty((await f.store.rows(f.dataset, places)).rows);
    } finally {
      survivor.deleted = false;
      await survivor.saveTx();
      assert.isFalse(survivor.deleted);
      assert.isTrue(loser.deleted);
      assert.include(survivor.getRelationsByPredicate(replaces), uri);
    }
    const z = zoteroPapers();
    const restored = z.look([f.from], []);
    assert.deepEqual(restored.places.get(f.from), into(f.to));
    assert.sameMembers(
      (await f.store.rows(f.dataset, restored)).rows.map(
        ({ object }) => object,
      ),
      [f.old.object, f.other.object],
    );
    assert.equal(await logText(f.env), before);
  });

  it("has no reading due after merging items whose byte-identical PDFs were both read", async function () {
    const f = await live.service();
    const survivor = await item("Already read survivor");
    const loser = await item(title);
    const words = "Output power 102 mW. Identical on both items.";
    const kept = await live.pdf(survivor, words);
    const duplicate = await live.pdf(loser, words);
    assert.notEqual(kept.key, duplicate.key);
    assert.deepEqual(
      await IOUtils.read(kept.filePath),
      await IOUtils.read(duplicate.filePath),
    );
    await f.store.setMembers(
      f.dataset,
      [survivor, loser].map((paper) => ({
        of: pathOf(paper),
        body: { state: "in" },
      })),
    );
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    ).version;
    const papers = [
      [survivor, kept],
      [loser, duplicate],
    ] as const;
    for (const [paper, { key, md5 }] of papers) {
      const draft = draftAt(guide, paper.key, { key, md5 }, "102");
      draft.dataset = f.dataset;
      draft.points[0].name = paper.key;
      assert.isFalse(
        tool<TakenAnswer>(await f.send("submit_readings", draft)).waits,
      );
    }
    const before = await logText(f.env);
    await nativeMerge(survivor, loser);
    assert.deepEqual(
      Zotero.Items.get(survivor.getAttachments()).map(({ key }) => key),
      [kept.key],
    );
    const removedPdf = Zotero.Items.getByLibraryAndKey(
      loser.libraryID,
      duplicate.key,
    );
    assert.isTrue(Boolean(removedPdf && removedPdf.deleted));

    const listing = tool<PapersAnswer>(
      await f.send("list_papers", { dataset: f.dataset }),
    );
    assert.deepEqual(
      listing.papers.map(({ paper }) => paper),
      [survivor.key],
    );
    const [paper] = listing.papers;
    assert.deepEqual(
      paper.pdfs.map(({ key, md5 }) => ({ key, md5 })),
      [{ key: kept.key, md5: kept.md5 }],
    );
    assert.lengthOf(paper.results, 2);
    assert.notInclude(["to-read", "no-pdf"], paper.state);
    assert.equal(await logText(f.env), before);
  });

  for (const change of [
    "take out, then undo",
    "undo during release",
    "move PDF during release",
    "second claim during release",
  ] as const) {
    it(`withdraws release on ${change}`, async function () {
      const library = zoteroPapers();
      const text = zoteroText();
      const pause = gate();
      const f = await live.service(library, {
        ...text,
        async read(path, key) {
          const result = await text.read(path, key);
          await pause.hold();
          return result;
        },
      });
      const survivor = await item("Live release target");
      const loser = await item(title);
      const rival =
        change === "second claim during release"
          ? await item("Late claimant")
          : null;
      const to = pathOf(survivor);
      const from = pathOf(loser);
      await live.pdf(
        loser,
        "Output power 102 mW. Withheld after the last look.",
      );
      const members = change === "take out, then undo" ? [from, to] : [from];
      await f.store.setMembers(
        f.dataset,
        members.map((of) => ({ of, body: { state: "in" } })),
      );
      await nativeMerge(survivor, loser);
      const listed = tool<PapersAnswer>(
        await f.send("list_papers", { dataset: f.dataset }),
      );
      const [paper] = listed.papers;
      assert.equal(paper.paper, survivor.key);
      const [pdf] = paper.pdfs;
      const args = { dataset: f.dataset, pdf: pdf.key, pages: [1] };
      const absent = unavailable(
        await f.send("read_paper", { ...args, paper: "UNKNOWN1" }),
      );
      const before = await logText(f.env);
      const pending = f.send("read_paper", { ...args, paper: survivor.key });
      void pending.catch(() => {});
      try {
        await pause.entered();
        if (change === "take out, then undo") {
          const places = library.look([from, to], []);
          const seen = await f.store.membership(f.dataset, places);
          assert.equal(
            await f.store.setMembers(
              f.dataset,
              [{ of: to, body: { state: "out" }, shown: seen.papers[0].shown }],
              seen.state,
              undefined,
              () => places,
            ),
            "saved",
          );
          await restoreLoser(survivor, loser);
        } else if (change === "move PDF during release") {
          const attachment = Zotero.Items.getByLibraryAndKey(
            survivor.libraryID,
            pdf.key,
          );
          assert.isOk(attachment);
          if (!attachment) throw new Error("Native attachment missing");
          const unrelated = await item("Unreleased attachment owner");
          attachment.parentID = unrelated.id;
          await attachment.saveTx();
        } else if (rival) {
          await claimAlso(loser, rival);
        } else {
          await restoreLoser(survivor, loser);
        }
      } finally {
        pause.release();
        assert.deepEqual(unavailable(await pending), absent);
      }
      if (change === "take out, then undo") {
        const after = await logText(f.env);
        assert.lengthOf(after.slice(before.length).trimEnd().split("\n"), 1);
        const listed = tool<PapersAnswer>(
          await f.send("list_papers", { dataset: f.dataset }),
        );
        assert.isEmpty(listed.papers);
        assert.equal(await logText(f.env), after);
      } else {
        assert.equal(await logText(f.env), before);
      }
    });
  }

  it("refuses a queued submission when a second live claimant takes away the survivor's grant", async function () {
    const library = zoteroPapers();
    const arrived = latch();
    const pause = gate();
    const f = await live.service(library, zoteroText(), (port) => ({
      ...port,
      submit(submission, now) {
        const answer = port.submit(submission, now);
        arrived.release();
        return answer;
      },
    }));
    const survivor = await item("Queued submission survivor");
    const loser = await item(title);
    const rival = await item("Queued submission rival");
    const from = pathOf(loser);
    await live.pdf(
      loser,
      "Output power 102 mW. Claimed while the store waits.",
    );
    // The survivor has no independent membership.
    await f.store.setMembers(f.dataset, [{ of: from, body: { state: "in" } }]);
    await nativeMerge(survivor, loser);

    const listed = tool<PapersAnswer>(
      await f.send("list_papers", { dataset: f.dataset }),
    );
    assert.deepEqual(
      listed.papers.map(({ paper }) => paper),
      [survivor.key],
    );
    const [pdf] = listed.papers[0].pdfs;
    const guide = tool<GuideAnswer>(
      await f.send("get_guide", { dataset: f.dataset }),
    ).version;
    const draft = draftAt(
      guide,
      survivor.key,
      { key: pdf.key, md5: pdf.md5 },
      "102",
    );
    draft.dataset = f.dataset;
    const absent = unavailable(
      await f.send("read_paper", {
        dataset: f.dataset,
        paper: "UNKNOWN1",
        pdf: pdf.key,
        pages: [1],
      }),
    );
    const before = await logText(f.env);
    const priorActs = (await acts(f.env)).length;
    f.env.onStep = async (step) => {
      if (step !== "before-log") return;
      delete f.env.onStep;
      await pause.hold();
    };
    const blocker = f.store.saveDataset(null, {
      ...DATASET,
      name: "Merge queue holder",
    });
    let pending: ReturnType<typeof f.send> | undefined;
    try {
      await pause.entered();
      pending = f.send("submit_readings", draft);
      void pending.catch(() => {});
      await within(
        arrived.pending,
        "submission enqueued with its original grant",
      );
      await claimAlso(loser, rival);
    } finally {
      pause.release();
      await blocker;
      if (pending) assert.deepEqual(unavailable(await pending), absent);
    }
    const appended = (await acts(f.env))
      .slice(priorActs)
      .flatMap(({ entries }) => entries);
    assert.deepEqual(
      appended.map(({ kind }) => kind),
      ["dataset"],
    );
    assert.lengthOf(
      (await logText(f.env)).slice(before.length).trimEnd().split("\n"),
      1,
    );
    assert.isEmpty((await f.store.paper(pathOf(survivor))).rows);
  });
});
