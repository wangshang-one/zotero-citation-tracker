import { assert } from "chai";
import {
  DEFAULT_RULE,
  ENTRY_FORMAT,
  PaperInputError,
  type MemberBody,
} from "../src/modules/paperData/contract";
import { isAsks } from "../src/modules/paperData/shapes";
import { into, here } from "./paperC1bFixtures";
import {
  A,
  B,
  DATASET,
  acts,
  append,
  cleanup,
  close,
  logText,
  open,
  rejection,
  uuid,
} from "./paperDataFixtures";
import { look, otherRoot, root, setupLinks } from "./paperLinksFixtures";

const C = "users/7/items/CCCC5555";

describe("D31 linked membership and stale acts", function () {
  this.timeout(10_000);

  afterEach(cleanup);

  it("accepts distinct canonical links and refuses malformed or repeated links in reading choices and datasets", async function () {
    const f = await setupLinks();
    assert.isTrue(isAsks({ collections: [] }));
    assert.isTrue(isAsks({ collections: [root, otherRoot] }));
    const before = await logText(f.env);
    for (const collections of [[A], [root, root]]) {
      assert.isFalse(isAsks({ collections }));
      assert.instanceOf(
        await rejection(() =>
          f.store.setMembers(f.dataset, [], undefined, { collections }),
        ),
        PaperInputError,
      );
      assert.instanceOf(
        await rejection(() =>
          f.store.saveDataset(f.dataset, { ...DATASET, collections }),
        ),
        PaperInputError,
      );
    }
    assert.equal(await logText(f.env), before);
    assert.deepEqual(f.port.links(f.dataset), [root]);
  });

  it("projects replacement links like saved links without writing or changing live membership", async function () {
    const f = await setupLinks();
    const given = {
      ...look([A, B]),
      linked: new Map([
        [root, [A]],
        [otherRoot, [B]],
      ]),
    };
    const before = await logText(f.env);
    const recorded = await f.store.membership(f.dataset, given);
    assert.deepInclude(recorded.papers[0], { paper: A, by: "link" });
    const projected = await f.store.membership(f.dataset, given, [otherRoot]);
    assert.deepInclude(projected.papers[0], { paper: B, by: "link" });
    assert.isEmpty((await f.store.membership(f.dataset, given, [])).papers);
    assert.deepEqual(await f.store.membership(f.dataset, given), recorded);
    assert.deepEqual(f.port.links(f.dataset), [root]);
    assert.equal(await logText(f.env), before);

    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [],
        recorded.state,
        { collections: [otherRoot] },
        () => given,
      ),
      "saved",
    );
    const saved = await f.store.membership(f.dataset, given);
    assert.deepEqual(
      saved.papers,
      projected.papers,
      "same shown tokens and origins",
    );
    assert.deepEqual(saved.out, projected.out);
    assert.notEqual(saved.state, recorded.state);
  });

  it("lists explicit entries first, then new linked items in look order without changing state", async function () {
    const f = await setupLinks();
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    const before = await f.store.membership(f.dataset, look([]));
    const log = await logText(f.env);
    const after = await f.store.membership(f.dataset, look([C, A, B]));
    assert.deepEqual(
      after.papers.map(({ paper, by }) => [paper, by]),
      [
        [A, "itself"],
        [C, "link"],
        [B, "link"],
      ],
    );
    assert.equal(after.state, before.state);
    assert.equal(after.papers[0].shown, before.papers[0].shown);
    assert.isNotEmpty(after.papers[1].shown);
    assert.equal(await logText(f.env), log);
  });

  it("deduplicates two links and keeps their paper when one is unlinked", async function () {
    const f = await setupLinks();
    const both = {
      ...look(),
      linked: new Map([
        [root, [A]],
        [otherRoot, [A]],
      ]),
    };
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [],
        undefined,
        {
          collections: [root, otherRoot],
        },
        () => both,
      ),
      "saved",
    );
    const before = await f.store.membership(f.dataset, both);
    assert.deepEqual(
      before.papers.map(({ paper }) => paper),
      [A],
    );
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [],
        before.state,
        {
          collections: [otherRoot],
        },
        () => both,
      ),
      "saved",
    );
    const after = await f.store.membership(f.dataset, both);
    assert.deepEqual(
      after.papers.map(({ paper, by }) => [paper, by]),
      [[A, "link"]],
    );
    assert.notEqual(after.state, before.state);
    assert.deepEqual(f.port.links(), [otherRoot]);
  });

  it("honors out across relinking and puts the paper back by itself", async function () {
    const f = await setupLinks();
    const seen = await f.store.membership(f.dataset, look());
    const [{ shown }] = seen.papers;
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [{ of: A, body: { state: "out" }, shown }],
        seen.state,
        undefined,
        () => look(),
      ),
      "saved",
    );
    for (const collections of [[root], [], [root]]) {
      assert.equal(
        await f.store.setMembers(
          f.dataset,
          [],
          undefined,
          { collections },
          () => look(),
        ),
        "saved",
      );
      const view = await f.store.membership(f.dataset, look());
      assert.isEmpty(view.papers);
      assert.deepEqual(view.out.papers, [A]);
    }
    const view = await f.store.membership(f.dataset, look());
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [{ of: A, body: { state: "in" } }],
        view.state,
        undefined,
        () => look(),
      ),
      "saved",
    );
    assert.deepInclude((await f.store.papersOf(f.dataset, look([])))[0], {
      paper: A,
      by: "itself",
    });
    assert.isEmpty((await f.store.membership(f.dataset, look())).out.papers);
  });

  for (const out of [A, B]) {
    it(`excludes a merged link with out at ${out} until another address is explicitly in`, async function () {
      const f = await setupLinks();
      await f.store.setMembers(f.dataset, [
        { of: out, body: { state: "out" } },
      ]);
      const merged = look(
        [A],
        new Map([
          [A, here],
          [B, into(A)],
        ]),
      );
      const excluded = await f.store.membership(f.dataset, merged);
      assert.isEmpty(excluded.papers);
      assert.deepEqual(excluded.out.papers, [A]);
      const inAddress = out === A ? B : A;
      await f.store.setMembers(f.dataset, [
        { of: inAddress, body: { state: "in" } },
      ]);
      assert.deepInclude((await f.store.papersOf(f.dataset, merged))[0], {
        paper: A,
        by: "itself",
      });
    });
  }

  it("takes every merged linked address out so undo cannot restore either", async function () {
    const f = await setupLinks();
    const merged = look(
      [A],
      new Map([
        [A, here],
        [B, into(A)],
      ]),
    );
    const view = await f.store.membership(f.dataset, merged);
    assert.deepInclude(view.papers[0], { paper: A, by: "link" });
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [
          {
            of: A,
            body: { state: "out" },
            shown: view.papers[0].shown,
          },
        ],
        view.state,
        undefined,
        () => merged,
      ),
      "saved",
    );
    const undone = await f.store.membership(f.dataset, look([A, B]));
    assert.isEmpty(undone.papers);
    assert.sameMembers(undone.out.papers, [A, B]);
  });

  it("treats undecided as neutral but refuses a contradictory or later membership even with a link", async function () {
    const f = await setupLinks();
    const members = (of: string, body: MemberBody, format = ENTRY_FORMAT) => ({
      id: uuid(),
      kind: "member",
      object: f.dataset + " " + of,
      previous: [],
      at: new Date(f.env.now()).toISOString(),
      by: { kind: "user" } as const,
      format,
      body,
    });
    const log = await acts(f.env);
    await close(f.store);
    // Construct concurrent heads and a later-format entry using the real log format.
    await append(f.env, {
      number: log.at(-1)!.number + 1,
      entries: [
        members(A, { state: "undecided" }),
        members(B, { state: "in" }),
        members(B, { state: "out" }),
        members(C, { state: "in" }, ENTRY_FORMAT + 1),
      ],
    });
    const store = await open(f.env);
    const before = await logText(f.env);
    const given = look([A, B, C]);
    assert.deepEqual(
      (await store.papersOf(f.dataset, given)).map(({ paper }) => paper),
      [A],
    );
    assert.deepEqual(
      store
        .readings("Claude")
        .members(f.dataset, given)
        .map(({ paper }) => paper),
      [A],
    );
    assert.equal(await logText(f.env), before);
  });

  for (const change of ["left", "merged"] as const) {
    for (const mode of ["existing link", "link in this act"] as const) {
      it(`rejects an act on a paper that ${change} since it was shown with a ${mode}`, async function () {
        const f = await setupLinks();
        const initial = look();
        const shown = (await f.store.papersOf(f.dataset, initial))[0].shown;
        assert.isNotEmpty(shown);
        const linking = mode === "link in this act";
        if (linking)
          await f.store.setMembers(
            f.dataset,
            [],
            undefined,
            { collections: [] },
            () => initial,
          );
        const seen = await f.store.membership(f.dataset, initial);
        const before = await logText(f.env);
        const live =
          change === "left"
            ? look([])
            : look(
                [B],
                new Map([
                  [A, into(B)],
                  [B, here],
                ]),
              );
        assert.equal(
          await f.store.setMembers(
            f.dataset,
            [{ of: A, body: { state: "out" }, shown }],
            seen.state,
            linking
              ? {
                  collections: [root],
                  reads: { ...DEFAULT_RULE, withDoi: true },
                  extract: [],
                }
              : undefined,
            () => live,
          ),
          "changed",
        );
        assert.equal(await logText(f.env), before);
      });
    }
  }

  it("saves links, rule, extraction and explicit ticks together and keeps them on column saves", async function () {
    const f = await setupLinks();
    const reads = { kinds: ["thesis"], withDoi: true };
    const before = (await acts(f.env)).length;
    assert.equal(
      await f.store.setMembers(
        f.dataset,
        [{ of: B, body: { state: "in" } }],
        undefined,
        { reads, extract: ["pulse-duration"], collections: [otherRoot] },
        () => look([]),
      ),
      "saved",
    );
    const log = (await acts(f.env)).slice(before);
    assert.lengthOf(log, 1);
    assert.sameMembers(
      log[0].entries.map(({ kind }) => kind),
      ["dataset", "member"],
    );
    await f.store.setMembers(f.dataset, [], undefined, {
      extract: ["pulse-energy"],
    });
    await f.store.saveDataset(
      f.dataset,
      { ...DATASET, fields: [...DATASET.fields, "pulse-energy"] },
      true,
    );
    const [{ body }] = await f.store.datasets();
    assert.deepInclude(body, {
      reads,
      extract: ["pulse-energy"],
      collections: [otherRoot],
      fields: [...DATASET.fields, "pulse-energy"],
    });
    assert.deepEqual(f.port.links(f.dataset), [otherRoot]);
  });
});
