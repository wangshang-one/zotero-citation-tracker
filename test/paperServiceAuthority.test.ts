import { assert } from "chai";
import type { PaperPath } from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  TakenAnswer,
  ZoteroPaper,
} from "../src/modules/paperData/serviceContract";
import {
  A,
  B,
  PDF,
  PDF2,
  SNAPSHOT,
  acts,
  logText,
  savePoint,
  submit,
} from "./paperDataFixtures";
import {
  call,
  cleanupService,
  draft,
  nameOf,
  pageRequest,
  rpc,
  serviceFixture,
  tool,
  unavailable,
} from "./paperServiceFixtures";

describe("Paper MCP: release and authority properties", function () {
  this.timeout(120_000);

  afterEach(cleanupService);

  it("never sends or reports unreleased title, author, DOI, PDF name or passage", async function () {
    const marks = [
      "PRIVATE_TITLE_472",
      "PRIVATE_AUTHOR_379",
      "PRIVATE_DOI_324",
      "PRIVATE_PDF_582",
      "PRIVATE_PASSAGE_653",
      "PRIVATE_EXCEPTION_685",
    ];
    const [title, author, doi, pdfName, passage, exception] = marks;
    const outside = "users/7/items/EEEE5555";
    const hiddenTwin = "users/7/items/FFFF6666";
    const group = "groups/8/items/AAAA1111";
    const unknown = "GGGG7777";
    const hidden = new Set([outside, hiddenTwin, group]);
    const privatePaper: ZoteroPaper = {
      kind: "journalArticle",
      snapshot: {
        ...SNAPSHOT,
        title,
        firstAuthor: author,
        doi: "10.1234/" + doi,
      },
      authors: [author],
      pdfs: [{ key: PDF.key, name: pdfName, added: "2027-01-01" }],
      sameDoi: [],
    };
    const lookups: PaperPath[] = [];
    let broken:
      | "get_guide"
      | "list_papers"
      | "read_paper"
      | "submit_readings"
      | undefined;
    const reported: unknown[] = [];
    const { debug, logError } = Zotero;
    Zotero.debug = (...args) => {
      reported.push(args, args.map(String));
    };
    Zotero.logError = (error) => {
      reported.push(
        String(error),
        error instanceof Error ? error.stack : undefined,
      );
    };
    try {
      const f = await serviceFixture(({ parts, library, text, papers }) => {
        for (const path of hidden) papers.set(path, privatePaper);
        const paper = papers.get(A)!;
        paper.sameDoi = [hiddenTwin];
        paper.pdfs.push({ key: PDF2.key, name: pdfName, added: "2027-01-01" });
        parts.library = {
          ...library,
          async paper(path) {
            lookups.push(path);
            if (broken === "list_papers") throw new Error(exception);
            return library.paper(path);
          },
        };
        parts.text = {
          ...text,
          async read(path, key) {
            if (broken === "read_paper") throw new Error(exception);
            if (hidden.has(path) || key === PDF2.key)
              return {
                md5: PDF2.md5,
                pages: [
                  {
                    label: "1",
                    blocks: [{ type: "paragraph", text: passage }],
                  },
                ],
              };
            return text.read(path, key);
          },
        };
        const readings = parts.readings;
        parts.readings = (client) => {
          const port = readings(client);
          return {
            ...port,
            async fields() {
              if (broken === "get_guide" || broken === "submit_readings")
                throw new Error(exception);
              return port.fields();
            },
            async submit(input, current) {
              if (broken === "submit_readings") throw new Error(exception);
              return port.submit(input, current);
            },
          };
        };
      });
      const responses: string[] = [];
      const send = async (message: unknown) => {
        const response = await f.send(message);
        responses.push(response.raw);
        return response;
      };
      const guide = tool<GuideAnswer>(
        await send(call("get_guide", { dataset: f.dataset })),
      );
      assert.isNotEmpty(guide.guide);
      assert.isNotEmpty(guide.version);
      assert.deepInclude(guide.dataset, { id: f.dataset });
      assert.sameMembers(
        guide.fields.map(({ id }) => id),
        ["operation-mode", "gain-medium", "output-power"],
      );
      for (const field of guide.fields) assert.notProperty(field, "wanted");
      const listed = tool<PapersAnswer>(
        await send(call("list_papers", { dataset: f.dataset })),
      );
      assert.sameMembers(
        listed.papers.map(({ paper }) => paper),
        [nameOf(A), nameOf(B)],
      );
      assert.deepEqual(
        listed.papers.find(({ paper }) => paper === nameOf(A))!.pdfs,
        [
          {
            key: PDF.key,
            name: "Released PDF",
            md5: PDF.md5,
            added: "2027-01-01",
          },
        ],
      );
      const canonical = unavailable(await send(pageRequest(unknown)));
      for (const paper of [...hidden].map(nameOf)) {
        assert.equal(unavailable(await send(pageRequest(paper))), canonical);
        assert.equal(
          unavailable(
            await send(
              call("submit_readings", draft(guide.version, { paper })),
            ),
          ),
          canonical,
        );
      }
      for (const message of [
        pageRequest(nameOf(A), PDF2.key),
        pageRequest(nameOf(A), PDF2.key, [2]),
        call("list_papers", { dataset: "missing-dataset" }),
        call("get_guide", { dataset: "missing-dataset" }),
      ])
        assert.equal(unavailable(await send(message)), canonical);
      assert.deepEqual(
        tool<PagesAnswer>(await send(pageRequest(nameOf(A), PDF.key, [2]))),
        {
          pdf: PDF,
          count: 1,
          pages: [],
        },
      );

      // Deterministic argument product: shapes, overlong/outside names and unknown keys.
      for (const name of [
        "get_guide",
        "list_papers",
        "read_paper",
        "submit_readings",
      ]) {
        for (const value of [
          null,
          [],
          42,
          "collection",
          {},
          { paper: {} },
          { paper: nameOf(outside), pdf: PDF.key, pages: [1] },
          {
            dataset: nameOf(hiddenTwin),
            paper: nameOf(group),
            extra: ["search"],
          },
          { paper: unknown.repeat(40), pdf: PDF2.key, pages: [0, -1, 0.5] },
        ])
          await send(call(name, value));
      }
      await send(call(title, { name: passage }));
      await send(rpc(author));
      const failures = [
        ["get_guide", call("get_guide")],
        ["list_papers", call("list_papers", { dataset: f.dataset })],
        ["read_paper", pageRequest()],
        ["submit_readings", call("submit_readings", draft(guide.version))],
      ] as const;
      for (const [name, request] of failures) {
        broken = name;
        assert.deepEqual(JSON.parse((await send(request)).body).error, {
          code: -32603,
          message: "Internal error",
        });
        assert.deepInclude(f.notes.at(-1), {
          what: name,
          client: "Claude",
          outcome: "failed",
        });
      }
      assert.isNotEmpty(lookups);
      assert.isFalse(
        lookups.some((path) => hidden.has(path)),
        "only active member paths are looked up",
      );
      assert.isNotEmpty(f.notes);
      assert.isTrue(f.notes.some(({ what }) => what === "unknown"));
      for (const mark of [...marks, f.key, f.otherKey]) {
        for (const payload of [
          ...responses,
          JSON.stringify(f.notes),
          JSON.stringify(reported),
        ])
          assert.notInclude(payload, mark);
      }
    } finally {
      Zotero.debug = debug;
      Zotero.logError = logError;
    }
  });

  it("only appends client readings for generated requests and refuses a forged chain", async function () {
    const f = await serviceFixture();
    const checked = (await savePoint(f.store, undefined, B)).rows[0];
    const existing = await submit(f.store);
    await f.store.dismiss([existing.readings[0].entry]);
    const prefix = await logText(f.env);
    const initial = (await acts(f.env)).flatMap(({ entries }) => entries);
    const account = async () =>
      JSON.stringify({
        fields: await f.store.fields(),
        datasets: await f.store.datasets(),
        members: await f.store.papersOf(f.dataset),
        checked: (await f.store.paper(B)).rows.filter(
          ({ state }) => state === "checked",
        ),
        user: (await acts(f.env))
          .flatMap(({ entries }) => entries)
          .filter(({ kind }) => kind !== "reading"),
      });
    const frozen = await account();
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const forged = call("submit_readings", {
      ...draft(guide, { paper: nameOf(B) }),
      object: checked.object,
      client: "Codex",
      id: existing.readings[0].entry,
      previous: [checked.entry],
      kind: "result",
      checked: true,
    });
    const forgedResponse = tool<{ refused: string }>(
      await f.send(forged),
      true,
    );
    assert.isString(forgedResponse.refused);
    assert.equal(await logText(f.env), prefix);
    for (const method of [
      "search",
      "list_collections",
      "saveField",
      "saveDataset",
      "setMembers",
      "saveResult",
      "check",
      "dismiss",
      "history",
      "close",
    ]) {
      const bad = await f.send(
        call(method, { ...checked, dataset: f.dataset }),
      );
      assert.equal(JSON.parse(bad.body).error.code, -32602);
      assert.equal(await account(), frozen);
    }
    const old = tool<{ faults: { reason: string }[] }>(
      await f.send(call("submit_readings", draft(guide + "-obsolete"))),
      true,
    );
    assert.isTrue(old.faults.some(({ reason }) => reason === "old-guide"));
    assert.equal(await logText(f.env), prefix);
    for (const paper of [nameOf(A), nameOf(B), "ZZZZ9999"]) {
      for (const field of ["output-power", "destroy-dataset", "__proto__"]) {
        for (const value of [
          null,
          { kind: "number", number: "107", unit: "mW" },
        ]) {
          await f.send(
            call("submit_readings", {
              ...draft(guide, { paper, run: field + String(value) }),
              points: [
                {
                  name: "Trial",
                  why: "other",
                  values: {
                    [field]: {
                      value,
                      place: { pdf: PDF, page: 1, source: "text" },
                    },
                  },
                },
              ],
            }),
          );
          assert.equal(await account(), frozen);
          assert.isFalse(
            (await f.store.paper(A)).rows.some(
              ({ state }) => state === "checked",
            ),
          );
        }
      }
    }
    const accepted = tool<TakenAnswer>(
      await f.send(
        call("submit_readings", {
          ...draft(guide, { paper: nameOf(B), run: "B legitimate" }),
        }),
      ),
    );
    assert.isTrue(accepted.waits);
    assert.lengthOf(accepted.taken, 1);
    assert.equal(await account(), frozen);
    assert.isTrue((await logText(f.env)).startsWith(prefix));
    const added = (await acts(f.env))
      .flatMap(({ entries }) => entries)
      .slice(initial.length);
    assert.isNotEmpty(added);
    for (const entry of added) {
      assert.equal(entry.kind, "reading");
      assert.deepEqual(entry.by, { kind: "client", client: "Claude" });
      assert.notInclude(entry.previous, checked.entry);
    }
    const stored = added.find(({ id }) => id === accepted.taken[0].id);
    assert.deepInclude(stored?.body, {
      snapshot: f.papers.get(B)!.snapshot,
      enters: false,
    });
  });
});
