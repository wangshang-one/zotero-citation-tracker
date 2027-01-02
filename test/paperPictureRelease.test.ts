import { assert } from "chai";
import type {
  GuideAnswer,
  PagesAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPictures } from "../src/modules/paperData/zoteroPictures";
import { absent, medium, mode, power } from "./paperC1Fixtures";
import { DATASET } from "./paperDataFixtures";
import {
  brokenPdf,
  colors,
  drawn,
  faultyPdf,
  markedPdf,
  md5,
  pictureFixtures,
  pictureReply,
  pixels,
  sameTimeExchange,
  twoTextPagesPdf,
} from "./paperPictureFixtures";
import {
  call,
  draft,
  gate,
  pageRequest,
  tool,
  unavailable,
} from "./paperServiceFixtures";

const fixtures = pictureFixtures();

describe("Page pictures: authority at the wire", function () {
  this.timeout(20_000);

  afterEach(fixtures.cleanup);

  it("gives the exact same refusal for an unknown paper, PDF or page or a missing file", async function () {
    const file = await fixtures.item(markedPdf());
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    const send = (changes: object) =>
      f.send(call("see_page", { ...file.args, ...changes }));
    const canonical = unavailable(await send({ paper: "UNKNOWN1" }));
    assert.equal(unavailable(await send({ pdf: "UNKNOWN2" })), canonical);
    assert.equal(unavailable(await send({ page: 2 })), canonical);
    const { answer, picture } = pictureReply(await send({}));
    assert.equal(answer.count, 1);
    assert.equal(answer.page, 1);
    (await pixels(picture))(0.2, 0.2, colors.red);
    await IOUtils.remove(file.filePath);
    assert.equal(unavailable(await send({})), canonical);
  });

  it("handles wrong argument shapes like read_paper, before calling Zotero to draw", async function () {
    const file = await fixtures.item(markedPdf());
    let draws = 0;
    const f = await fixtures.service(
      {
        // Stands for Zotero drawing, which malformed calls must never reach.
        async draw() {
          draws++;
          throw new Error("Unexpected draw");
        },
        stop() {},
      },
      [file.path],
    );
    const { page: _page, ...base } = file.args;
    const malformedText = await f.send(
      call("read_paper", { ...base, pages: [0] }),
    );
    assert.equal(JSON.parse(malformedText.body).error.code, -32602);
    for (const args of [
      {},
      ...Object.keys(file.args).map((missing) =>
        Object.fromEntries(
          Object.entries(file.args).filter(([key]) => key !== missing),
        ),
      ),
      { ...base, page: 0 },
      { ...base, page: 1.5 },
      { ...base, page: "1" },
      { ...file.args, pages: [1] },
    ]) {
      const answer = await f.send(call("see_page", args));
      assert.equal(answer.status, malformedText.status);
      const reply = JSON.parse(answer.body);
      assert.equal(reply.error.code, -32602);
      assert.notProperty(reply, "result");
    }
    assert.equal(draws, 0);
  });

  const outcomes = [
    { label: "picture", make: markedPdf, refusal: null },
    { label: "unreadable-pdf", make: brokenPdf, refusal: "unreadable-pdf" },
    {
      label: "not-drawn",
      make: () => faultyPdf("garbage content"),
      refusal: "not-drawn",
    },
  ] as const;
  for (const { label, make, refusal } of outcomes) {
    const changes = refusal
      ? ["membership"]
      : [
          "key",
          "membership",
          "item trashed",
          "kind",
          "PDF moved",
          "PDF trashed",
        ];
    for (const stage of ["final file hash", "draw"]) {
      for (const change of changes) {
        it(
          "checks " + change + " again after the " + stage + " for " + label,
          async function () {
            const file = await fixtures.item(
              refusal === "unreadable-pdf" ? markedPdf() : make(),
            );
            if (refusal === "unreadable-pdf")
              await IOUtils.write(file.filePath, make());
            const other =
              change === "PDF moved"
                ? await fixtures.item(markedPdf(), "DESTINATION")
                : null;
            const pause = gate();
            const pictures = fixtures.track(zoteroPictures());
            let armed = false;
            let drew = false;
            let draws = 0;
            const f = await fixtures.service(
              {
                stop: () => pictures.stop(),
                async draw(...args) {
                  draws++;
                  const result = await pictures.draw(...args);
                  drew = true;
                  if (armed && stage === "draw") {
                    armed = false;
                    await pause.hold();
                  }
                  return result;
                },
              },
              [file.path],
              (parts) => {
                const text = parts.text;
                parts.text = {
                  ...text,
                  async md5(...args) {
                    const captured = await text.md5(...args);
                    if (
                      armed &&
                      stage === "final file hash" &&
                      drew &&
                      args[0] === file.path
                    ) {
                      armed = false;
                      await pause.hold();
                    }
                    return captured;
                  },
                };
              },
            );
            const canonical = unavailable(
              await f.send(
                call("see_page", { ...file.args, paper: "UNKNOWN1" }),
              ),
            );
            const send = (key = f.key) => f.send(file.request(), key);
            const assertAllowed = async (key = f.key) => {
              const response = await send(key);
              if (refusal)
                assert.deepEqual(tool(response, true), { refused: refusal });
              else
                (await pixels(pictureReply(response).picture))(
                  0.2,
                  0.2,
                  colors.red,
                );
            };
            await assertAllowed();
            const setMembership = (state: "in" | "out") =>
              f.store.setMembers(f.dataset, [
                { of: file.path, body: { state } },
              ]);
            const setKind = async (kind: string) => {
              file.parent.setType(Number(Zotero.ItemTypes.getID(kind)));
              await file.parent.saveTx();
            };
            const trash = async (item: Zotero.Item, deleted: boolean) => {
              item.deleted = deleted;
              await item.saveTx();
            };
            const move = async (parent: Zotero.Item) => {
              file.attachment.parentItemID = parent.id;
              await file.attachment.saveTx();
            };
            let restoredKey = f.key;
            const changesByName: Record<
              string,
              [() => unknown, () => unknown]
            > = {
              key: [
                () => f.keys.revoke("Claude"),
                async () => {
                  restoredKey = await f.keys.create("Claude");
                },
              ],
              membership: [
                () => setMembership("out"),
                () => setMembership("in"),
              ],
              "item trashed": [
                () => trash(file.parent, true),
                () => trash(file.parent, false),
              ],
              kind: [() => setKind("thesis"), () => setKind("journalArticle")],
              "PDF moved": [() => move(other!.parent), () => move(file.parent)],
              "PDF trashed": [
                () => trash(file.attachment, true),
                () => trash(file.attachment, false),
              ],
            };
            const [withdraw, restore] = changesByName[change];
            drew = false;
            armed = true;
            const pending = send();
            void pending.catch(() => {});
            try {
              await pause.entered();
              await withdraw();
            } finally {
              pause.release();
              await Promise.allSettled([pending]);
            }
            const assertDenied = (answer: Awaited<typeof pending>) => {
              if (change === "key") {
                assert.equal(answer.status, 401);
                assert.equal(answer.bodyBytes, "");
              } else {
                assert.equal(unavailable(answer), canonical);
              }
            };
            assertDenied(await pending);
            const calls = draws;
            assertDenied(await send());
            assert.equal(
              draws,
              calls,
              "authority is also checked before drawing",
            );
            await restore();
            await assertAllowed(restoredKey);
          },
        );
      }
    }
  }

  for (const stage of [
    "before draw begins",
    "during drawing",
    "before release",
  ] as const) {
    const beforeRead = stage === "before draw begins";
    it(
      (beforeRead ? "shows" : "withholds") +
        " a same-size, same-time exchange " +
        stage,
      async function () {
        const file = await fixtures.item(markedPdf("red"));
        await IOUtils.setModificationTime(file.filePath, Date.UTC(2026, 0, 1));
        const replace = await sameTimeExchange(
          file.filePath,
          markedPdf("blue"),
        );
        const pictures = fixtures.track(zoteroPictures());
        const pause = gate();
        let armed = true;
        let drew = false;
        const f = await fixtures.service(
          {
            stop: () => pictures.stop(),
            async draw(...args) {
              if (armed && stage === "before draw begins") await pause.hold();
              const read = IOUtils.read;
              if (armed && stage === "during drawing") {
                IOUtils.read = async (path, options) => {
                  const bytes = await read.call(IOUtils, path, options);
                  if (armed && path === file.filePath) await pause.hold();
                  return bytes;
                };
              }
              try {
                const result = await pictures.draw(...args);
                drew = true;
                return result;
              } finally {
                IOUtils.read = read;
              }
            },
          },
          [file.path],
          (parts) => {
            const text = parts.text;
            parts.text = {
              ...text,
              async md5(...args) {
                if (
                  armed &&
                  stage === "before release" &&
                  drew &&
                  args[0] === file.path
                )
                  await pause.hold();
                return text.md5(...args);
              },
            };
          },
        );
        const canonical = unavailable(
          await f.send(call("see_page", { ...file.args, paper: "UNKNOWN1" })),
        );
        const pending = f.send(file.request());
        void pending.catch(() => {});
        try {
          await pause.entered();
          await replace();
        } finally {
          armed = false;
          pause.release();
          await Promise.allSettled([pending]);
        }
        if (!beforeRead) assert.equal(unavailable(await pending), canonical);
        const { answer, picture } = pictureReply(
          beforeRead ? await pending : await f.send(file.request()),
        );
        assert.equal(answer.pdf.md5, md5(markedPdf("blue")));
        const at = await pixels(picture);
        at(0.2, 0.2, colors.white);
        at(0.8, 0.8, colors.blue);
      },
    );
  }

  for (const [failure, refusal] of [
    ["file", "unreadable-pdf"],
    ["page", "not-drawn"],
  ] as const) {
    it(
      "withholds " + refusal + " after its file is exchanged before release",
      async function () {
        const broken =
          failure === "file" ? brokenPdf() : faultyPdf("broken JPEG");
        const good = markedPdf("blue");
        const size = Math.max(broken.length, good.length);
        const pad = (bytes: Uint8Array) => {
          const padded = new Uint8Array(size).fill(32);
          padded.set(bytes);
          return padded;
        };
        const original = pad(broken);
        const replacement = pad(good);
        const file = await fixtures.item(replacement);
        await IOUtils.write(file.filePath, original);
        await IOUtils.setModificationTime(file.filePath, Date.UTC(2026, 0, 1));
        const replace = await sameTimeExchange(file.filePath, replacement);
        const pictures = fixtures.track(zoteroPictures());
        const pause = gate();
        let armed = false;
        const f = await fixtures.service(
          {
            stop: () => pictures.stop(),
            async draw(...args) {
              const result = await pictures.draw(...args);
              if (armed) {
                assert.deepEqual(result, {
                  failed: failure,
                  md5: md5(original),
                });
                await pause.hold();
              }
              return result;
            },
          },
          [file.path],
        );
        const canonical = unavailable(
          await f.send(call("see_page", { ...file.args, paper: "UNKNOWN1" })),
        );
        assert.deepEqual(tool(await f.send(file.request()), true), {
          refused: refusal,
        });
        armed = true;
        const pending = f.send(file.request());
        void pending.catch(() => {});
        try {
          await pause.entered();
          await replace();
        } finally {
          armed = false;
          pause.release();
          await Promise.allSettled([pending]);
        }
        assert.equal(unavailable(await pending), canonical);
        const { answer, picture } = pictureReply(await f.send(file.request()));
        assert.equal(answer.pdf.md5, md5(replacement));
        (await pixels(picture))(0.8, 0.8, colors.blue);
      },
    );
  }

  it("hashes the bytes drawn after an exchange immediately before the file read", async function () {
    const file = await fixtures.item(markedPdf("red"));
    const replacement = markedPdf("blue");
    await IOUtils.setModificationTime(file.filePath, Date.UTC(2026, 0, 1));
    const replace = await sameTimeExchange(file.filePath, replacement);
    const pictures = fixtures.track(zoteroPictures());
    const read = IOUtils.read;
    let reads = 0;
    IOUtils.read = async (path, options) => {
      if (path === file.filePath && ++reads === 1) await replace();
      return read.call(IOUtils, path, options);
    };
    try {
      const picture = drawn(await pictures.draw(file.path, file.key, 1));
      assert.equal(reads, 1);
      assert.equal(picture.md5, md5(replacement));
      const at = await pixels(picture);
      at(0.2, 0.2, colors.white);
      at(0.8, 0.8, colors.blue);
    } finally {
      IOUtils.read = read;
    }
  });

  it("hashes the captured bytes after an exchange immediately after the read and delays a queued read", async function () {
    const original = markedPdf("red");
    const replacement = markedPdf("blue");
    const first = await fixtures.item(original, "FIRST_PAGE");
    const second = await fixtures.item(original, "QUEUED_PAGE");
    for (const file of [first, second])
      await IOUtils.setModificationTime(file.filePath, Date.UTC(2026, 0, 1));
    const replaceFirst = await sameTimeExchange(first.filePath, replacement);
    const replaceSecond = await sameTimeExchange(second.filePath, replacement);
    const pictures = fixtures.track(zoteroPictures());
    const pause = gate();
    const read = IOUtils.read;
    const reads: string[] = [];
    // Hold the actual file read after its bytes were captured.
    IOUtils.read = async (path, options) => {
      const bytes = await read.call(IOUtils, path, options);
      if (path === first.filePath || path === second.filePath) {
        reads.push(path);
        if (path === first.filePath && reads.length === 1) await pause.hold();
      }
      return bytes;
    };
    const drawing = pictures.draw(first.path, first.key, 1);
    void drawing.catch(() => {});
    let queued: typeof drawing | undefined;
    try {
      await pause.entered();
      queued = pictures.draw(second.path, second.key, 1);
      await Promise.all([replaceFirst(), replaceSecond()]);
      assert.deepEqual(reads, [first.filePath]);
    } finally {
      pause.release();
      await Promise.allSettled([drawing, queued]);
      IOUtils.read = read;
    }
    assert.deepEqual(reads, [first.filePath, second.filePath]);
    const firstPage = drawn(await drawing);
    assert.equal(firstPage.md5, md5(original));
    (await pixels(firstPage))(0.2, 0.2, colors.red);
    const secondPage = drawn(await queued!);
    assert.equal(secondPage.md5, md5(replacement));
    (await pixels(secondPage))(0.8, 0.8, colors.blue);
  });

  it("keeps unread-pages after a picture of a page with readable text, which read_paper clears", async function () {
    const file = await fixtures.item(markedPdf("red", "Fig. 1"));
    const control = await fixtures.item(
      markedPdf("red", "Fig. 1"),
      "COVERAGE_CONTROL",
    );
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
      control.path,
    ]);
    const { answer, picture } = pictureReply(await f.send(file.request()));
    assert.equal(answer.count, 1);
    (await pixels(picture))(0.2, 0.2, colors.red);
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const submit = async (paper: string, pdf: typeof answer.pdf) => {
      const form = draft(guide, {
        dataset: DATASET.name,
        paper,
        seen: [pdf],
        sources: [{ ...pdf, version: "published" }],
      });
      form.points[0].values = {
        [power]: absent,
        [mode]: absent,
        [medium]: absent,
      };
      return tool<TakenAnswer>(await f.send(call("submit_readings", form)))
        .taken[0].doubts;
    };
    assert.deepEqual(await submit(file.parent.key, answer.pdf), [
      { field: null, reason: "unread-pages" },
    ]);
    const text = tool<PagesAnswer>(
      await f.send(pageRequest(control.parent.key, control.key)),
    );
    assert.equal(text.pages[0].state, "text");
    assert.deepEqual(await submit(control.parent.key, text.pdf), []);
  });

  it("keeps page two unread after seeing and reading page one until page two is read", async function () {
    const file = await fixtures.item(twoTextPagesPdf());
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    const { answer } = pictureReply(await f.send(file.request(1)));
    assert.equal(answer.count, 2);
    assert.equal(answer.page, 1);
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const read = async (page: number) => {
      const { pages } = tool<PagesAnswer>(
        await f.send(pageRequest(file.parent.key, file.key, [page])),
      );
      assert.lengthOf(pages, 1);
      assert.deepInclude(pages[0], { page, state: "text" });
    };
    const doubts = async (run: string) => {
      const form = draft(guide, {
        run,
        paper: file.parent.key,
        seen: [answer.pdf],
        sources: [{ ...answer.pdf, version: "published" }],
        points: [],
        noLaserResult: true,
      });
      return tool<TakenAnswer>(await f.send(call("submit_readings", form)))
        .taken[0].doubts;
    };
    await read(1);
    assert.deepEqual(await doubts("Only first page read"), [
      { field: null, reason: "unread-pages" },
    ]);
    await read(2);
    assert.deepEqual(await doubts("Both pages read"), []);
  });

  it("preserves the figure and no-text doubts after seeing a page without text", async function () {
    const file = await fixtures.item(markedPdf());
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    const { answer } = pictureReply(await f.send(file.request()));
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const form = draft(guide, {
      paper: file.parent.key,
      seen: [answer.pdf],
      sources: [{ ...answer.pdf, version: "published" }],
    });
    for (const field of [power, medium, mode]) {
      form.points[0].values[field].place = {
        pdf: answer.pdf,
        page: 1,
        source: field === power ? "figure" : "text",
      };
    }
    const result = tool<TakenAnswer>(
      await f.send(call("submit_readings", form)),
    );
    assert.sameDeepMembers(result.taken[0].doubts, [
      { field: power, reason: "from-figure" },
      { field: medium, reason: "page-without-text" },
      { field: mode, reason: "page-without-text" },
    ]);
  });
});
