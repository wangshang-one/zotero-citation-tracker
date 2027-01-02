import { assert } from "chai";
import type {
  DatasetsAnswer,
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  Refusal,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import type { PaperNow, SubmitAnswer } from "../src/modules/paperData/contract";
import {
  A,
  B,
  DATASET,
  PDF,
  logText,
  point,
  savePoint,
} from "./paperDataFixtures";
import {
  call,
  cleanupService,
  draft,
  draftAt,
  gate,
  latch,
  nameOf,
  pageRequest,
  serviceFixture,
  tool,
  unavailable,
  within,
} from "./paperServiceFixtures";

describe("Paper MCP: revocation at the release and in the act", function () {
  this.timeout(120_000);

  afterEach(cleanupService);

  for (const stage of ["paper", "read", "last hash"] as const) {
    for (const change of [
      "member",
      "unchanged membership",
      "item",
      "PDF",
      "key",
      "service",
    ] as const) {
      it(
        "rechecks " + change + " after the " + stage + " answer was captured",
        async function () {
          const pause = gate();
          let armed = false;
          let read = false;
          const f = await serviceFixture(({ parts, library, text }) => {
            parts.library = {
              ...library,
              async paper(path) {
                const paper = await library.paper(path);
                const captured = paper && { ...paper, pdfs: [...paper.pdfs] };
                if (armed && stage === "paper" && path === A)
                  await pause.hold();
                return captured;
              },
            };
            parts.text = {
              async read(path, key) {
                const captured = await text.read(path, key);
                read = true;
                if (armed && stage === "read") await pause.hold();
                return captured;
              },
              async md5(path, key) {
                const captured = await text.md5(path, key);
                if (armed && stage === "last hash" && read && path === A)
                  await pause.hold();
                return captured;
              },
            };
          });
          const canonical = unavailable(await f.send(pageRequest("UNKNOWN1")));
          const released =
            change === "unchanged membership"
              ? await f.send(pageRequest())
              : undefined;
          if (released)
            assert.equal(tool<PagesAnswer>(released).pages[0].state, "text");
          const before = await logText(f.env);
          read = false;
          armed = true;
          const pending = f.send(pageRequest());
          void pending.catch(() => {});
          let closing: Promise<unknown> | undefined;
          try {
            await pause.entered();
            switch (change) {
              case "member":
                await f.store.setMembers(f.dataset, [
                  { of: A, body: { state: "out" } },
                ]);
                break;
              case "unchanged membership":
                await f.store.setMembers(f.dataset, [
                  {
                    of: A,
                    body: {
                      state: "in",
                    },
                  },
                ]);
                break;
              case "item":
                f.papers.delete(A);
                break;
              case "PDF":
                f.papers.get(A)!.pdfs.length = 0;
                break;
              case "key":
                f.keys.revoke("Claude");
                break;
              case "service":
                closing = f.service.close();
                break;
            }
          } finally {
            pause.release();
            await Promise.allSettled([pending, closing]);
          }
          const answer = await pending;
          if (released) {
            assert.equal(answer.status, released.status);
            assert.equal(answer.bodyBytes, released.bodyBytes);
            return;
          }
          if (change === "key" || change === "service") {
            assert.equal(answer.status, change === "key" ? 401 : 503);
            assert.equal(answer.body, "");
          } else assert.equal(unavailable(answer), canonical);
          assert.notInclude(answer.raw, "Output power");
          if (change !== "member") assert.equal(await logText(f.env), before);
        },
      );
    }
  }

  for (const what of ["guide", "datasets", "list"] as const) {
    for (const revoked of [false, true]) {
      it(
        "releases " +
          what +
          " against current authority, revoked key = " +
          revoked,
        async function () {
          const pause = gate();
          let armed = false;
          const f = await serviceFixture(({ parts, text }) => {
            const original = parts.readings;
            parts.readings = (client) => {
              const port = original(client);
              return {
                ...port,
                async fields() {
                  const captured = await port.fields();
                  if (armed && what === "guide") await pause.hold();
                  return captured;
                },
                async datasets() {
                  const captured = await port.datasets();
                  if (armed && what === "datasets") await pause.hold();
                  return captured;
                },
              };
            };
            parts.text = {
              ...text,
              async md5(path, pdf) {
                const captured = await text.md5(path, pdf);
                if (armed && what === "list" && path === A) await pause.hold();
                return captured;
              },
            };
          });
          f.papers.get(B)!.sameDoi = [A];
          await f.store.saveDataset(f.dataset, {
            ...DATASET,
            instructions: "Old instructions",
          });
          const request =
            what === "guide"
              ? call("get_guide", { dataset: f.dataset })
              : call(
                  "list_papers",
                  what === "list" ? { dataset: f.dataset } : {},
                );
          // Keep the guide race about the key. The contract defines no dataset deletion
          // operation and does not require a snapshot of instructions to track a later edit.
          if (what === "guide" && !revoked) {
            assert.deepInclude(
              tool<GuideAnswer>(await f.send(request)).dataset,
              { instructions: "Old instructions" },
            );
            return;
          }
          armed = true;
          const pending = f.send(request);
          void pending.catch(() => {});
          try {
            await pause.entered();
            if (revoked) f.keys.revoke("Claude");
            else
              await f.store.setMembers(f.dataset, [
                { of: A, body: { state: "out" } },
              ]);
          } finally {
            pause.release();
            await Promise.allSettled([pending]);
          }
          const answer = await pending;
          if (revoked) {
            assert.equal(answer.status, 401);
            assert.equal(answer.body, "");
          } else if (what === "list") {
            const { papers } = tool<PapersAnswer>(answer);
            assert.deepEqual(
              papers.map(({ paper }) => paper),
              [nameOf(B)],
            );
            assert.notInclude(papers[0].sameAs ?? [], nameOf(A));
          } else {
            const { datasets } = tool<DatasetsAnswer>(answer);
            assert.deepInclude(datasets, {
              id: f.dataset,
              name: DATASET.name,
              papers: 1,
            });
          }
        },
      );
    }
  }

  it("drops a paper trashed during the final PDF hash from the dataset list and its twins", async function () {
    const pause = gate();
    let armed = false;
    const f = await serviceFixture(({ parts, text, papers }) => {
      papers.get(B)!.sameDoi = [A];
      parts.text = {
        ...text,
        async md5(path, pdf) {
          const captured = await text.md5(path, pdf);
          if (armed && path === B) await pause.hold();
          return captured;
        },
      };
    });
    // Only B has a named PDF, so its final hash leaves A's cached
    // title and results to be checked at release.
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    const title = f.papers.get(A)!.snapshot.title;
    const result = "Trashed paper measurement";
    await savePoint(f.store, point("38", result, "output-power", null));
    const members = await f.store.papersOf(f.dataset);
    const request = call("list_papers", { dataset: f.dataset });
    const { papers: listed } = tool<PapersAnswer>(await f.send(request));
    const initiallyVisible = listed.find(({ paper }) => paper === nameOf(A))!;
    assert.equal(initiallyVisible.title, title);
    assert.include(
      initiallyVisible.results.map(({ name }) => name),
      result,
    );
    assert.include(
      listed.find(({ paper }) => paper === nameOf(B))?.sameAs ?? [],
      nameOf(A),
    );

    armed = true;
    const pending = f.send(request);
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.isTrue(f.papers.delete(A));
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    const response = await pending;
    const { papers } = tool<PapersAnswer>(response);
    assert.deepEqual(
      papers.map(({ paper }) => paper),
      [nameOf(B)],
    );
    assert.notInclude(papers[0].sameAs ?? [], nameOf(A));
    assert.notInclude(response.body, title);
    assert.notInclude(response.body, result);
    assert.deepEqual(await f.store.papersOf(f.dataset), members);
  });

  it("counts a paper added while the dataset inventory is being assembled", async function () {
    const pause = gate();
    const f = await serviceFixture(({ parts }) => {
      const original = parts.readings;
      parts.readings = (client) => {
        const port = original(client);
        return {
          ...port,
          async datasets() {
            const datasets = await port.datasets();
            await pause.hold();
            return datasets;
          },
        };
      };
    });
    const target = f.dataset;
    await f.store.setMembers(target, [{ of: B, body: { state: "out" } }]);
    assert.deepEqual(
      (await f.store.papersOf(target)).map(({ paper }) => paper),
      [A],
    );

    const pending = f.send(call("list_papers"));
    void pending.catch(() => {});
    try {
      await pause.entered();
      await f.store.setMembers(target, [{ of: B, body: { state: "in" } }]);
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.deepEqual(tool<DatasetsAnswer>(await pending).datasets, [
      { id: target, name: DATASET.name, papers: 2 },
    ]);
  });

  it("excludes a paper trashed during the final store read from the dataset count", async function () {
    const pause = gate();
    let armed = false;
    const f = await serviceFixture(({ parts }) => {
      const original = parts.readings;
      parts.readings = (client) => {
        const port = original(client);
        return {
          ...port,
          async datasets() {
            const captured = await port.datasets();
            if (armed) await pause.hold();
            return captured;
          },
        };
      };
    });
    const request = call("list_papers");
    const members = await f.store.papersOf(f.dataset);
    const counted = (answer: DatasetsAnswer) =>
      answer.datasets.find(({ id }) => id === f.dataset)?.papers;
    assert.equal(counted(tool<DatasetsAnswer>(await f.send(request))), 2);

    armed = true;
    const pending = f.send(request);
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.isTrue(f.papers.delete(A));
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.equal(counted(tool<DatasetsAnswer>(await pending)), 1);
    assert.deepEqual(await f.store.papersOf(f.dataset), members);
  });

  it("withholds a committed submission receipt if the paper is trashed before release", async function () {
    const pause = gate();
    const f = await serviceFixture(({ parts }) => {
      const original = parts.readings;
      parts.readings = (client) => {
        const port = original(client);
        return {
          ...port,
          async submit(input, current) {
            const captured = await port.submit(input, current);
            await pause.hold();
            return captured;
          },
        };
      };
    });
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const canonical = unavailable(await f.send(pageRequest("UNKNOWN1")));
    const members = await f.store.papersOf(f.dataset);
    const pending = f.send(call("submit_readings", draft(guide)));
    void pending.catch(() => {});
    const committed = async () => ({
      log: await logText(f.env),
      rows: (await f.store.paper(A)).rows,
    });
    let written: Awaited<ReturnType<typeof committed>>;
    try {
      await pause.entered();
      written = await committed();
      assert.lengthOf(written.rows, 1);
      assert.isTrue(f.papers.delete(A));
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    assert.equal(unavailable(await pending), canonical);
    assert.deepEqual(await committed(), written);
    assert.deepEqual(await f.store.papersOf(f.dataset), members);
  });

  for (const list of ["papers", "counts"] as const) {
    it(
      "releases " + list + " using membership in each specific dataset",
      async function () {
        const pause = gate();
        const f = await serviceFixture(({ parts }) => {
          const original = parts.readings;
          parts.readings = (client) => {
            const port = original(client);
            return {
              ...port,
              async datasets() {
                const captured = await port.datasets();
                if (list === "counts") await pause.hold();
                return captured;
              },
              async papers(dataset) {
                const captured = await port.papers(dataset);
                if (list === "papers" && dataset === target) await pause.hold();
                return captured;
              },
            };
          };
        });
        const other = await f.store.saveDataset(null, {
          ...DATASET,
          name: "Second dataset",
        });
        await f.store.setMembers(other, [{ of: A, body: { state: "in" } }]);
        const papersIn = (dataset: string) => call("list_papers", { dataset });
        const request =
          list === "papers" ? papersIn(f.dataset) : call("list_papers");
        const target = f.dataset;
        const pending = f.send(request);
        void pending.catch(() => {});
        try {
          await pause.entered();
          await f.store.setMembers(f.dataset, [
            { of: A, body: { state: "out" } },
          ]);
        } finally {
          pause.release();
          await Promise.allSettled([pending]);
        }
        if (list === "papers") {
          assert.deepEqual(
            tool<PapersAnswer>(await pending).papers.map(({ paper }) => paper),
            [nameOf(B)],
          );
        } else {
          const { datasets } = tool<DatasetsAnswer>(await pending);
          assert.sameDeepMembers(
            datasets.map(({ id, papers }) => [id, papers]),
            [
              [f.dataset, 1],
              [other, 1],
            ],
          );
        }
        assert.deepEqual(
          tool<PapersAnswer>(await f.send(papersIn(other))).papers.map(
            ({ paper }) => paper,
          ),
          [nameOf(A)],
        );
      },
    );
  }

  for (const change of [
    "membership removed",
    "unchanged membership",
    "trash",
    "file bytes",
  ] as const) {
    for (const expected of ["taken", "refused"] as const) {
      it(
        "releases a pending " +
          expected +
          " submission against current authority: " +
          change,
        async function () {
          const pause = gate();
          let captured: SubmitAnswer | undefined;
          let replaced = false;
          const f = await serviceFixture(({ parts, text }) => {
            parts.text = {
              async md5(path, key) {
                const hash = await text.md5(path, key);
                return replaced && path === A && hash ? "c".repeat(32) : hash;
              },
              async read(path, key) {
                const file = await text.read(path, key);
                return replaced && path === A && file
                  ? { ...file, md5: "c".repeat(32) }
                  : file;
              },
            };
            const original = parts.readings;
            parts.readings = (client) => {
              const port = original(client);
              return {
                ...port,
                async submit(input, current) {
                  captured = await port.submit(input, current);
                  await pause.hold();
                  return captured;
                },
              };
            };
          });
          const guide = tool<GuideAnswer>(
            await f.send(call("get_guide")),
          ).version;
          const canonical = unavailable(await f.send(pageRequest("UNKNOWN1")));
          const input = draft(guide);
          if (expected === "refused")
            input.points[0].values["output-power"].place!.page = 2;
          const pending = f.send(call("submit_readings", input));
          void pending.catch(() => {});
          const rows = async () => (await f.store.paper(A)).rows;
          let committed: Awaited<ReturnType<typeof rows>>;
          try {
            await pause.entered();
            assert.equal(captured?.kind, expected);
            if (captured?.kind === "refused")
              assert.deepInclude(captured.faults, {
                point: 0,
                field: "output-power",
                reason: "no-such-page",
              });
            committed = await rows();
            assert.lengthOf(committed, expected === "taken" ? 1 : 0);
            if (
              change === "membership removed" ||
              change === "unchanged membership"
            )
              await f.store.setMembers(f.dataset, [
                {
                  of: A,
                  body: {
                    state: change === "membership removed" ? "out" : "in",
                  },
                },
              ]);
            else if (change === "trash") f.papers.get(A)!.pdfs.length = 0;
            else replaced = true;
          } finally {
            pause.release();
            await Promise.allSettled([pending]);
          }
          const response = await pending;
          if (change === "membership removed" || change === "trash")
            assert.equal(unavailable(response), canonical);
          else if (captured?.kind === "taken") {
            assert.deepEqual(
              { additions: [], ...tool<TakenAnswer>(response) },
              {
                additions: [],
                taken: captured.readings.map(
                  ({ entry: id, object: result, doubts }) => ({
                    id,
                    result,
                    doubts,
                  }),
                ),
                waits: captured.waits,
              },
            );
          } else if (captured?.kind === "refused") {
            assert.deepEqual(tool<Refusal>(response, true), {
              refused: "faults",
              faults: captured.faults,
            });
          } else assert.fail("Expected a store answer before release");
          assert.deepEqual(await rows(), committed);
          assert.equal(
            (await f.store.papersOf(f.dataset)).some(
              ({ paper }) => paper === A,
            ),
            change !== "membership removed",
          );
        },
      );
    }
  }

  for (const change of ["member", "item", "key", "service"] as const) {
    it(
      "does not write after " +
        change +
        " is withdrawn from a submission waiting in the real store",
      async function () {
        const enqueued = latch();
        const busy = gate();
        const f = await serviceFixture(({ parts }) => {
          const original = parts.readings;
          parts.readings = (client) => {
            const port = original(client);
            return {
              ...port,
              submit(input, current) {
                const queued = port.submit(input, current);
                enqueued.release();
                return queued;
              },
            };
          };
        });
        const version = tool<GuideAnswer>(
          await f.send(call("get_guide")),
        ).version;
        const canonical = unavailable(await f.send(pageRequest("UNKNOWN1")));
        const before = await logText(f.env);
        f.env.onStep = async (step) => {
          if (step === "before-log") await busy.hold();
        };
        const blocker =
          change === "member"
            ? f.store.setMembers(f.dataset, [{ of: A, body: { state: "out" } }])
            : f.store.saveDataset(f.dataset, {
                ...DATASET,
                instructions: "Unrelated act",
              });
        void blocker.catch(() => {});
        const pending = f.send(call("submit_readings", draft(version)));
        void pending.catch(() => {});
        let closing: Promise<unknown> | undefined;
        try {
          await busy.entered();
          await within(enqueued.pending, "submission reached the busy store");
          if (change === "key") f.keys.revoke("Claude");
          if (change === "item") f.papers.delete(A);
          if (change === "service") closing = f.service.close();
        } finally {
          busy.release();
          await Promise.allSettled([blocker, pending, closing]);
          delete f.env.onStep;
        }
        await blocker;
        const answer = await pending;
        if (change === "key" || change === "service") {
          assert.equal(answer.status, change === "key" ? 401 : 503);
          assert.equal(answer.body, "");
        } else assert.equal(unavailable(answer), canonical);
        const log = await logText(f.env);
        assert.isTrue(log.startsWith(before));
        assert.lengthOf(
          log.slice(before.length).trim().split("\n"),
          1,
          "only the blocking act is written",
        );
        const view = await f.store.paper(A);
        assert.isEmpty(view.rows);
        assert.isEmpty(view.waiting);
      },
    );
  }

  for (const failure of ["missing", "throws"]) {
    it("rechecks the key after the last lookup " + failure, async function () {
      const pause = gate();
      const f = await serviceFixture(({ parts, library }) => {
        parts.library = {
          ...library,
          async paper(path) {
            if (path !== A) return library.paper(path);
            await pause.hold();
            if (failure === "throws") throw new Error("PRIVATE_LATE_ERROR_817");
            return null;
          },
        };
      });
      const pending = f.send(pageRequest());
      void pending.catch(() => {});
      try {
        await pause.entered();
        f.keys.revoke("Claude");
      } finally {
        pause.release();
        await Promise.allSettled([pending]);
      }
      const response = await pending;
      assert.equal(response.status, 401);
      assert.equal(response.body, "");
      assert.notInclude(JSON.stringify(f.notes), "PRIVATE_LATE_ERROR_817");
    });
  }

  it("ends an act already written to the log but keeps its receipt from a revoked key", async function () {
    const pause = gate();
    const f = await serviceFixture();
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    f.env.onStep = async (step) => {
      if (step === "after-log") await pause.hold();
    };
    const pending = f.send(call("submit_readings", draft(guide)));
    void pending.catch(() => {});
    try {
      await pause.entered();
      f.keys.revoke("Claude");
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
      delete f.env.onStep;
    }
    assert.equal((await pending).status, 401);
    assert.equal((await pending).body, "");
    assert.lengthOf((await f.store.paper(A)).rows, 1);
  });

  it("checks the extracted file's hash even when both lookup hashes match consent", async function () {
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        ...text,
        async read() {
          return {
            md5: "c".repeat(32),
            pages: [
              {
                label: "1",
                blocks: [
                  { type: "paragraph", text: "PRIVATE_IN_FLIGHT_TEXT_312" },
                ],
              },
            ],
          };
        },
      };
    });
    const answer = await f.send(pageRequest());
    assert.equal(
      unavailable(answer),
      unavailable(await f.send(pageRequest("UNKNOWN1"))),
    );
    assert.notInclude(answer.raw, "PRIVATE_IN_FLIGHT_TEXT_312");
  });

  for (const problem of [
    "lookup hash",
    "extracted hash",
    "missing",
    "unreadable",
  ] as const) {
    it(
      "keeps an unavailable PDF out of submission inspection: " + problem,
      async function () {
        const marker = "PRIVATE_SUBMISSION_PAGE_741";
        const replacement = "c".repeat(32);
        const currentPages: PaperNow["pages"][] = [];
        let changed = false;
        const f = await serviceFixture(({ parts, text }) => {
          const original = parts.readings;
          parts.readings = (client) => {
            const port = original(client);
            return {
              ...port,
              submit(input, current) {
                currentPages.push(structuredClone(current.pages));
                return port.submit(input, current);
              },
            };
          };
          parts.text = {
            async md5(path, key) {
              if (changed && problem === "lookup hash") return replacement;
              if (changed && problem === "missing") return null;
              return text.md5(path, key);
            },
            async read(path, key) {
              if (!changed) return text.read(path, key);
              if (problem === "unreadable") return null;
              // Even if the extractor still has the original blocks, an
              // incorrect or absent lookup hash independently bars their use.
              if (problem !== "extracted hash") return text.read(path, key);
              return {
                md5: replacement,
                pages: [
                  {
                    label: marker,
                    blocks: [
                      {
                        type: "paragraph",
                        text: "Output power 773 mW. " + marker,
                      },
                    ],
                  },
                ],
              };
            },
          };
        });
        const diagnostics: unknown[] = [];
        const { debug, logError } = Zotero;
        Zotero.debug = (...args) => {
          diagnostics.push(...args, ...args.map(String));
        };
        Zotero.logError = (error) => {
          diagnostics.push(String(error));
        };
        try {
          const guide = tool<GuideAnswer>(
            await f.send(call("get_guide")),
          ).version;
          const input = (value: string) =>
            call("submit_readings", draftAt(guide, nameOf(A), PDF, value));
          assert.equal(
            tool<PagesAnswer>(await f.send(pageRequest())).pages[0].state,
            "text",
          );
          const first = tool<TakenAnswer>(await f.send(input("102")));
          assert.lengthOf(first.taken, 1);
          currentPages.length = 0;
          const logBeforeRefusals = await logText(f.env);
          changed = true;
          const requests = [input("773"), input("774")];
          const replies: Awaited<ReturnType<typeof f.send>>[] = [];
          const notesBeforeRefusals = f.notes.length;
          for (const request of requests) replies.push(await f.send(request));
          for (const reply of replies) {
            const answer = tool<Refusal>(reply, true);
            if (problem === "lookup hash" || problem === "missing")
              assert.deepEqual(answer, {
                refused: "faults",
                faults: [{ point: null, field: null, reason: "other-pdfs" }],
              });
            else if (problem === "unreadable")
              assert.deepEqual(answer, { refused: "unreadable-pdf" });
            else {
              if (answer.refused !== "faults")
                assert.fail("Expected the extracted hash fault");
              assert.include(
                answer.faults.map(({ reason }) => reason),
                "other-pdfs",
              );
            }
          }
          assert.isTrue(
            replies.every(
              ({ bodyBytes }) => bodyBytes === replies[0].bodyBytes,
            ),
          );
          assert.equal(await logText(f.env), logBeforeRefusals);
          const refusedNotes = f.notes.slice(notesBeforeRefusals);
          assert.lengthOf(refusedNotes, requests.length);
          for (const note of refusedNotes) {
            assert.hasAllKeys(note, ["at", "client", "what", "outcome"]);
            assert.deepInclude(note, {
              client: "Claude",
              what: "submit_readings",
              outcome: "refused",
            });
          }
          if (problem === "lookup hash" || problem === "missing") {
            assert.deepEqual(
              tool<TakenAnswer>(await f.send(input("102"))),
              first,
            );
            assert.equal(await logText(f.env), logBeforeRefusals);
          }
          for (const evidence of [
            ...replies.map(({ raw }) => raw),
            JSON.stringify(currentPages),
            JSON.stringify(f.notes),
            JSON.stringify(diagnostics),
            await logText(f.env),
          ])
            assert.notInclude(evidence, marker);
        } finally {
          Zotero.debug = debug;
          Zotero.logError = logError;
        }
      },
    );
  }

  it("reports other-pdfs for a stale list before inspecting places", async function () {
    const replacement = { ...PDF, md5: "c".repeat(32) };
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        md5: async () => replacement.md5,
        async read(path, key) {
          const extracted = await text.read(path, key);
          return (
            extracted && {
              ...extracted,
              md5: replacement.md5,
              pages: extracted.pages.map(
                (page) => page && { ...page, label: "folio v" },
              ),
            }
          );
        },
      };
    });
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const before = await logText(f.env);
    const fault = tool<Refusal>(
      await f.send(
        call("submit_readings", draftAt(guide, nameOf(A), PDF, "102")),
      ),
      true,
    );
    assert.deepEqual(fault, {
      refused: "faults",
      faults: [{ point: null, field: null, reason: "other-pdfs" }],
    });
    assert.equal(await logText(f.env), before);
    assert.lengthOf(
      tool<TakenAnswer>(
        await f.send(
          call(
            "submit_readings",
            draftAt(guide, nameOf(A), replacement, "102"),
          ),
        ),
      ).taken,
      1,
    );
    const [row] = (await f.store.paper(A)).rows;
    assert.deepEqual(row.point.values["output-power"].place, {
      pdf: replacement,
      page: 0,
      label: "folio v",
      source: "text",
    });
  });

  it("stops a stale text extraction and counts only text that left for the same client", async function () {
    let changed = false;
    const pause = gate();
    const f = await serviceFixture(({ parts, text }) => {
      parts.text = {
        ...text,
        async md5(path, pdf) {
          return changed ? "1".repeat(32) : text.md5(path, pdf);
        },
        async read(path, pdf) {
          const captured = await text.read(path, pdf);
          await pause.hold();
          return captured;
        },
      };
    });
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const pending = f.send(pageRequest());
    void pending.catch(() => {});
    try {
      await pause.entered();
      changed = true;
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
    }
    unavailable(await pending);
    changed = false;
    const noResult = (run: string) =>
      call(
        "submit_readings",
        draft(guide, { run, points: [], noLaserResult: true }),
      );
    const unread = [{ field: null, reason: "unread-pages" }];
    assert.deepEqual(
      tool<TakenAnswer>(await f.send(noResult("stopped"))).taken[0].doubts,
      unread,
    );
    const success = tool<PagesAnswer>(await f.send(pageRequest()));
    assert.deepInclude(success.pages[0], {
      page: 1,
      label: "1",
      state: "text",
    });
    assert.deepEqual(
      tool<TakenAnswer>(await f.send(noResult("other client"), f.otherKey))
        .taken[0].doubts,
      unread,
    );
    assert.deepEqual(
      tool<TakenAnswer>(await f.send(noResult("received text"))).taken[0]
        .doubts,
      [],
    );
    f.keys.revoke("Claude");
    const renewed = await f.keys.create("Claude");
    assert.deepEqual(
      tool<TakenAnswer>(
        await f.send(noResult("same client with renewed key"), renewed),
      ).taken[0].doubts,
      [],
    );
  });
});
