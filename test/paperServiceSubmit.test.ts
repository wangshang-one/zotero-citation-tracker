import { assert } from "chai";
import type { Doubt } from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  TakenAnswer,
  ToolFault,
} from "../src/modules/paperData/serviceContract";
import { PAGES_AT_ONCE } from "../src/modules/paperData/serviceContract";
import {
  A,
  B,
  PDF,
  PDF2,
  DATASET,
  acts,
  logText,
  savePoint,
} from "./paperDataFixtures";
import {
  call,
  cleanupService,
  draft,
  draftAt,
  nameOf,
  pageRequest,
  serviceFixture,
  tool,
  unavailable,
} from "./paperServiceFixtures";

describe("Paper MCP: submissions and previously released text", function () {
  this.timeout(90_000);

  afterEach(cleanupService);

  it("replays a labeled receipt after the replacement PDF is released", async function () {
    const replacement = { ...PDF, md5: "c".repeat(32) };
    let file = PDF;
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        async md5(path, key) {
          return (await text.md5(path, key)) && file.md5;
        },
        async read(path, key) {
          const extracted = await text.read(path, key);
          return (
            extracted && {
              md5: file.md5,
              pages: extracted.pages.map(
                (page) => page && { ...page, label: "folio v" },
              ),
            }
          );
        },
      };
    });
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const request = call("submit_readings", draft(guide));
    const first = tool<TakenAnswer>(await f.send(request));
    assert.lengthOf(first.taken, 1);
    const [row] = (await f.store.paper(A)).rows;
    assert.equal(row.point.values["output-power"].place?.label, "folio v");
    file = replacement;
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    assert.deepEqual(
      tool<PagesAnswer>(await f.send(pageRequest())).pdf,
      replacement,
    );
    const before = await logText(f.env);
    assert.deepEqual(tool<TakenAnswer>(await f.send(request)), first);
    assert.equal(await logText(f.env), before);
  });

  it("refuses an ambiguous bare name while honoring a scoped group name", async function () {
    const second = "users/local/ZXYZ2345/items/" + nameOf(A);
    const group = "groups/8/items/" + nameOf(A);
    const f = await serviceFixture(({ papers }) => {
      papers.set(second, { ...papers.get(A)! });
      papers.set(group, { ...papers.get(A)! });
    });
    await f.store.setMembers(
      f.dataset,
      [second, group].map((of) => ({
        of,
        body: { state: "in" },
      })),
    );
    const canonical = unavailable(await f.send(pageRequest("UNKNOWN1")));
    assert.equal(unavailable(await f.send(pageRequest())), canonical);
    assert.equal(
      tool<PagesAnswer>(await f.send(pageRequest(group))).pages[0].state,
      "text",
    );
    await f.store.setMembers(f.dataset, [
      { of: second, body: { state: "out" } },
    ]);
    assert.equal(
      tool<PagesAnswer>(await f.send(pageRequest())).pages[0].state,
      "text",
    );
  });

  it("preserves an unreadable page between two pages with text", async function () {
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        ...text,
        async read(paper, pdf) {
          const result = await text.read(paper, pdf);
          return (
            result && {
              ...result,
              pages: [result.pages[0], null, result.pages[0]],
            }
          );
        },
      };
    });
    const { pages, count } = tool<PagesAnswer>(
      await f.send(pageRequest(nameOf(A), PDF.key, [1, 2, 3])),
    );
    assert.equal(count, 3);
    assert.deepEqual(
      pages.map(({ page, state }) => [page, state]),
      [
        [1, "text"],
        [2, "unreadable"],
        [3, "text"],
      ],
    );
    assert.isEmpty(pages[1].blocks);
    assert.isNotEmpty(pages[0].blocks);
    assert.isNotEmpty(pages[2].blocks);
  });

  it("uses one-based pages, returning up to twenty with labels, and rejects a mixed out-of-range request", async function () {
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        ...text,
        async read() {
          return {
            md5: PDF.md5,
            pages: Array.from({ length: PAGES_AT_ONCE + 1 }, (_, index) => ({
              label: "P" + (index + 1),
              blocks: [
                { type: "paragraph", text: "Optical power Δ " + (index + 1) },
              ],
            })),
          };
        },
      };
    });
    const pages = Array.from(
      { length: PAGES_AT_ONCE + 1 },
      (_, index) => index + 1,
    );
    const answer = tool<PagesAnswer>(
      await f.send(pageRequest(nameOf(A), PDF.key, pages.slice(0, -1))),
    );
    assert.equal(answer.count, PAGES_AT_ONCE + 1);
    assert.deepEqual(
      answer.pages.map(({ page }) => page),
      pages.slice(0, -1),
    );
    assert.deepEqual(answer.pages[0], {
      page: 1,
      label: "P1",
      state: "text",
      blocks: [{ type: "paragraph", text: "Optical power Δ 1" }],
    });
    assert.equal(
      JSON.parse((await f.send(pageRequest(nameOf(A), PDF.key, pages))).body)
        .error.code,
      -32602,
    );
    const invalid = await f.send(
      pageRequest(nameOf(A), PDF.key, [1, PAGES_AT_ONCE + 2]),
    );
    assert.deepEqual(tool(invalid, true), { refused: "not-available" });
    assert.notInclude(invalid.body, "Optical power");
  });

  it("decides same-DOI submissions in the act and replays an earlier receipt before checking for a twin", async function () {
    const f = await serviceFixture(({ papers }) => {
      papers.get(A)!.sameDoi = [B];
      papers.get(B)!.sameDoi = [A];
    });
    const version = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const requests = [A, B].map((path) =>
      call("submit_readings", draft(version, { paper: nameOf(path) })),
    );
    const responses = await Promise.all(
      requests.map((request) => f.send(request)),
    );
    const rejected = responses.map(({ body }) =>
      Boolean(JSON.parse(body).result?.isError),
    );
    assert.sameMembers(rejected, [true, false]);
    const winner = rejected.indexOf(false);
    const loser = 1 - winner;
    const paths = [A, B];
    const first = tool<TakenAnswer>(responses[winner]);
    assert.isFalse(first.waits);
    assert.lengthOf(first.taken, 1);
    const refuse = tool<{ refused: string; faults: ToolFault[] }>(
      responses[loser],
      true,
    );
    assert.equal(refuse.refused, "faults");
    assert.deepInclude(refuse.faults, {
      point: null,
      field: null,
      reason: "duplicate",
    });
    const list = async () =>
      tool<PapersAnswer>(
        await f.send(call("list_papers", { dataset: f.dataset })),
      ).papers;
    const twin = (await list()).find(
      ({ paper }) => paper === nameOf(paths[loser]),
    )!;
    assert.equal(twin.state, "duplicate");
    assert.deepEqual(twin.sameAs, [nameOf(paths[winner])]);
    assert.equal(
      tool<PagesAnswer>(await f.send(pageRequest(twin.paper))).pages[0].state,
      "text",
    );

    await f.store.dismiss(first.taken.map(({ id }) => id));
    const other = tool<TakenAnswer>(await f.send(requests[loser]));
    assert.isFalse(other.waits);
    const before = await logText(f.env);
    assert.deepEqual(tool<TakenAnswer>(await f.send(requests[winner])), first);
    assert.equal(await logText(f.env), before);

    await savePoint(f.store, undefined, paths[winner]);
    for (const paper of await list()) {
      assert.notEqual(paper.state, "duplicate");
      assert.isNotEmpty(paper.results);
      assert.deepEqual(paper.sameAs, [
        nameOf(paper.paper === nameOf(A) ? B : A),
      ]);
    }
    const later = tool<TakenAnswer>(
      await f.send(
        call("submit_readings", {
          ...draftAt(version, nameOf(paths[winner]), PDF, "38"),
          run: "second operating point",
        }),
      ),
    );
    assert.isTrue(later.waits);
    assert.lengthOf((await f.store.rows(f.dataset)).rows, 2);
  });

  it("returns one receipt for repeated submissions and refuses every point of an act with faults", async function () {
    const f = await serviceFixture();
    const version = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const good = draft(version);
    const value = good.points[0].values["output-power"];
    const faulty = {
      ...good,
      points: [
        ...good.points,
        {
          ...good.points[0],
          name: "Broken",
          values: {
            ...good.points[0].values,
            "missing-field": value,
            "output-power": {
              ...value,
              value: { kind: "number", number: "102", unit: "nm" },
            },
          },
        },
      ],
    };
    const before = await logText(f.env);
    const fault = tool<{ faults: ToolFault[] }>(
      await f.send(call("submit_readings", faulty)),
      true,
    );
    assert.sameDeepMembers(
      fault.faults.map(({ point, field }) => [point, field]),
      [
        [1, "missing-field"],
        [1, "output-power"],
      ],
    );
    assert.equal(await logText(f.env), before);
    const request = call("submit_readings", good);
    const pair = await Promise.all([f.send(request), f.send(request)]);
    const first = tool<TakenAnswer>(pair[0]);
    assert.deepEqual(tool<TakenAnswer>(pair[1]), first);
    assert.isFalse(first.waits);
    assert.lengthOf(
      (await acts(f.env))
        .flatMap(({ entries }) => entries)
        .filter(({ kind }) => kind === "reading"),
      1,
    );
    assert.lengthOf((await f.store.rows(f.dataset)).rows, 1);
  });

  for (const second of ["replaced", "missing", "as named"] as const) {
    it(
      "checks only sources for no laser result when the other file is " +
        second,
      async function () {
        const hash =
          second === "missing"
            ? null
            : second === "replaced"
              ? "c".repeat(32)
              : PDF2.md5;
        const f = await serviceFixture(({ parts, papers, text }) => {
          papers.get(A)!.pdfs.push({
            key: PDF2.key,
            name: "Second PDF",
            added: "2027-01-01",
          });
          parts.text = {
            async md5(path, key) {
              if (path === A && key === PDF2.key) return hash;
              return text.md5(path, key);
            },
            async read(path, key) {
              if (path !== A || key !== PDF2.key) return text.read(path, key);
              if (hash === null) return null;
              const original = await text.read(A, PDF.key);
              return original && { md5: hash, pages: original.pages };
            },
          };
        });
        await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
        for (const file of second === "as named" ? [PDF, PDF2] : [PDF]) {
          const read = tool<PagesAnswer>(
            await f.send(pageRequest(nameOf(A), file.key)),
          );
          assert.deepEqual(read.pdf, file);
          assert.equal(read.count, 1);
          assert.lengthOf(read.pages, 1);
          assert.deepInclude(read.pages[0], { page: 1, state: "text" });
        }
        const version = tool<GuideAnswer>(
          await f.send(call("get_guide")),
        ).version;
        const receipt = tool<TakenAnswer>(
          await f.send(
            call(
              "submit_readings",
              draft(version, {
                points: [],
                noLaserResult: true,
                seen: hash ? [PDF, { key: PDF2.key, md5: hash }] : [PDF],
                sources: [{ ...PDF, version: "published" }],
              }),
            ),
          ),
        );
        assert.isFalse(receipt.waits);
        assert.lengthOf(receipt.taken, 1);
        const doubts: Doubt[] = [];
        assert.deepEqual(receipt.taken[0].doubts, doubts);
        assert.deepEqual((await f.store.paper(A)).nothing, {
          entry: receipt.taken[0].id,
          doubts,
        });
      },
    );
  }

  it("does not share a page receipt across libraries, named files or replacement hashes", async function () {
    // Exact attachment-key collision across libraries, with byte-identical files.
    // A seam creates the collision without relying on Zotero's key generator.
    const group = "groups/8/items/AAAA1111";
    const newHash = "e".repeat(32);
    let hash = PDF.md5;
    const f = await serviceFixture(({ parts, papers, text }) => {
      papers.set(group, { ...papers.get(A)!, sameDoi: [] });
      parts.text = {
        async md5(path, pdf) {
          const present = await text.md5(path, pdf);
          return present && path === A ? hash : present;
        },
        async read(path, pdf) {
          const result = await text.read(path, pdf);
          return result && path === A ? { ...result, md5: hash } : result;
        },
      };
    });
    const second = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Group dataset",
    });
    await f.store.setMembers(second, [{ of: group, body: { state: "in" } }]);
    const version = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const none = async (paper: string, run: string) =>
      tool<TakenAnswer>(
        await f.send(
          call(
            "submit_readings",
            draft(version, {
              dataset: paper === group ? second : f.dataset,
              paper,
              run,
              points: [],
              noLaserResult: true,
              seen: [
                { key: PDF.key, md5: paper === nameOf(A) ? hash : PDF.md5 },
              ],
              sources: [
                {
                  key: PDF.key,
                  md5: paper === nameOf(A) ? hash : PDF.md5,
                  version: "published",
                },
              ],
            }),
          ),
        ),
      );
    const unread = [{ field: null, reason: "unread-pages" }];
    assert.equal(
      tool<PagesAnswer>(await f.send(pageRequest())).pages[0].state,
      "text",
    );
    assert.deepEqual(
      (await none(group, "same attachment in group")).taken[0].doubts,
      unread,
    );
    assert.deepEqual(
      (await none(nameOf(B), "other personal item")).taken[0].doubts,
      unread,
    );
    hash = newHash;
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    assert.deepEqual(
      (await none(nameOf(A), "newly released file")).taken[0].doubts,
      unread,
    );
    assert.equal(
      tool<PagesAnswer>(await f.send(pageRequest())).pdf.md5,
      newHash,
    );
    assert.deepEqual(
      (await none(nameOf(A), "received new file")).taken[0].doubts,
      [],
    );
  });
});
