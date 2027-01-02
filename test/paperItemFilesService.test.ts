import { assert } from "chai";
import type {
  PagesAnswer,
  PapersAnswer,
  Refusal,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import {
  DATASET,
  acts,
  append,
  close,
  environment,
  logText,
  open,
  resultEntry,
} from "./paperDataFixtures";
import { pathOf, specimen } from "./paperC1LiveFixtures";
import { duration, medium, mode, power } from "./paperC1Fixtures";
import {
  noPictures,
  call,
  gate,
  keyStorage,
  start,
  tool,
  unavailable,
  wire,
} from "./paperServiceFixtures";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { memberOf } from "../src/modules/paperData/paperModel";

import {
  live,
  point,
  scenario,
  shape,
  textOf,
} from "./paperItemFilesWireFixtures";

describe("Paper items over HTTP: inventory, sources and release", function () {
  this.timeout(45_000);

  afterEach(live.cleanup);

  it("lists no PDF, then all present files, and refuses an inventory that missed the second file", async function () {
    const f = await scenario();
    assert.deepInclude(await f.list(), { state: "no-pdf", pdfs: [] });
    const old = await live.pdf(f.item, textOf("102") + " Author preprint.");
    const before = await f.list();
    assert.equal(before.state, "to-read");
    assert.deepInclude(before.pdfs[0], shape(old));
    assert.match(before.pdfs[0].added, /^\d{4}-\d{2}-\d{2}/);
    assert.equal(
      tool<PagesAnswer>(await f.read(old.key)).pages[0].state,
      "text",
    );
    const published = await live.pdf(
      f.item,
      textOf("38") + " Publisher's version. PRIVATE_NEW_PDF",
    );
    for (const [file, date] of [
      [old, "2026-12-29 12:00:00"],
      [published, "2026-12-30 12:00:00"],
    ] as const) {
      const attachment = Zotero.Items.getByLibraryAndKey(
        f.item.libraryID,
        file.key,
      );
      if (!attachment) assert.fail("The fixture PDF is in the library");
      attachment.dateAdded = date;
      await attachment.saveTx();
    }
    const log = await logText(f.env);
    const oldForm = f.form(
      before.pdfs,
      [{ ...old, version: "preprint" }],
      [point(old)],
    );
    const refused = await f.send("submit_readings", oldForm);
    assert.deepEqual(tool<Refusal>(refused, true), {
      refused: "faults",
      faults: [{ point: null, field: null, reason: "other-pdfs" }],
    });
    assert.notInclude(refused.raw, "PRIVATE_NEW_PDF");
    assert.equal(await logText(f.env), log);
    const present = await f.list();
    assert.deepEqual(present.pdfs.map(shape), [shape(published), shape(old)]);
    assert.include(
      JSON.stringify(tool<PagesAnswer>(await f.read(published.key))),
      "PRIVATE_NEW_PDF",
    );
    const answer = tool<TakenAnswer>(
      await f.send(
        "submit_readings",
        f.form(
          present.pdfs,
          [{ ...published, version: "published" }],
          [point(published, "38")],
        ),
      ),
    );
    assert.isFalse(answer.waits);
    assert.notProperty((await f.list()).results[0], "preprint");
    assert.deepInclude((await acts(f.env)).at(-1)!.entries[0].body, {
      seen: present.pdfs.map(shape),
      sources: [{ ...shape(published), version: "published" }],
    });
  });

  for (const change of [
    "a PDF arrives",
    "a PDF goes",
    "the item goes",
  ] as const)
    it(`refuses a submission without writing when ${change} during source extraction`, async function () {
      const extracting = gate();
      const text = zoteroText();
      const f = await scenario(undefined, {
        ...text,
        async read(of, key) {
          const captured = await text.read(of, key);
          await extracting.hold();
          return captured;
        },
      });
      const source = await live.pdf(f.item, textOf("102"));
      const departing =
        change === "a PDF goes"
          ? await live.pdf(f.item, "PRIVATE_DEPARTING_PDF")
          : undefined;
      const listed = await f.list();
      assert.equal(listed.state, "to-read");
      const canonical = unavailable(await f.read("UNKNOWN1"));
      const log = await logText(f.env);
      const pending = f.send(
        "submit_readings",
        f.form(
          listed.pdfs,
          [{ ...source, version: "published" }],
          [point(source)],
        ),
      );
      void pending.catch(() => {});
      try {
        await extracting.entered();
        if (change === "a PDF arrives")
          await live.pdf(f.item, "PRIVATE_NEW_PDF");
        if (departing) {
          const attachment = Zotero.Items.getByLibraryAndKey(
            f.item.libraryID,
            departing.key,
          );
          if (!attachment) assert.fail("The departing PDF is in the library");
          attachment.deleted = true;
          await attachment.saveTx();
        }
        if (change === "the item goes") {
          f.item.deleted = true;
          await f.item.saveTx();
        }
      } finally {
        extracting.release();
        await Promise.allSettled([pending]);
      }
      const response = await pending;
      if (change === "the item goes") {
        assert.equal(unavailable(response), canonical);
        f.item.deleted = false;
        await f.item.saveTx();
      } else
        assert.deepEqual(tool<Refusal>(response, true), {
          refused: "faults",
          faults: [{ point: null, field: null, reason: "other-pdfs" }],
        });
      for (const secret of [
        "PRIVATE_NEW_PDF",
        "PRIVATE_DEPARTING_PDF",
        "102 mW",
      ])
        assert.notInclude(response.raw, secret);
      const after = await f.list();
      assert.equal(after.state, "to-read");
      assert.isEmpty(after.results);
      assert.equal(await logText(f.env), log);
    });

  for (const request of ["read_paper", "list_papers"] as const)
    it(`withholds the old PDF from ${request} when its bytes change before release`, async function () {
      const inspected = gate();
      const text = zoteroText();
      let armed = false;
      let extracted = false;
      const f = await scenario(undefined, {
        async read(of, key) {
          const captured = await text.read(of, key);
          extracted = true;
          return captured;
        },
        async md5(of, key) {
          const captured = await text.md5(of, key);
          if (armed && (request === "list_papers" || extracted)) {
            armed = false;
            await inspected.hold();
          }
          return captured;
        },
      });
      const old = "PRIVATE_OLD_PDF";
      const file = await live.pdf(f.item, old);
      const list = () => f.send("list_papers", { dataset: f.dataset });
      const canonical = unavailable(await f.read("UNKNOWN1"));
      if (request === "read_paper") {
        const before = await f.read(file.key);
        assert.deepEqual(tool<PagesAnswer>(before).pdf, shape(file));
        assert.include(before.raw, old);
      } else assert.deepEqual((await f.list()).pdfs.map(shape), [shape(file)]);

      extracted = false;
      armed = true;
      const pending = request === "read_paper" ? f.read(file.key) : list();
      void pending.catch(() => {});
      const replacement = "PUBLIC_REPLACEMENT_PDF";
      let newHash: string | null;
      try {
        await inspected.entered();
        await IOUtils.writeUTF8(file.filePath, specimen(replacement));
        newHash = await text.md5(f.of, file.key);
        assert.match(newHash!, /^[a-f0-9]{32}$/);
        assert.notEqual(newHash, file.md5);
      } finally {
        inspected.release();
        await Promise.allSettled([pending]);
      }
      const answer = await pending;
      if (request === "read_paper")
        assert.equal(unavailable(answer), canonical);
      else {
        const { papers } = tool<PapersAnswer>(answer);
        assert.deepInclude(
          papers.find(({ paper }) => paper === f.item.key),
          {
            state: "no-pdf",
            pdfs: [],
          },
        );
      }
      assert.notInclude(answer.raw, old);
      assert.notInclude(answer.raw, file.md5);
      assert.deepEqual((await f.list()).pdfs.map(shape), [
        { key: file.key, md5: newHash },
      ]);
    });

  it("keeps the row while a later PDF is new, ignores an alias and a missing file, and reads changed bytes", async function () {
    const f = await scenario();
    const first = await live.pdf(f.item, textOf("102"));
    const listed = await f.list();
    tool<PagesAnswer>(await f.read(first.key));
    const initial = f.form(
      listed.pdfs,
      [{ ...first, version: "preprint" }],
      [point(first)],
    );
    const a = tool<TakenAnswer>(await f.send("submit_readings", initial));
    assert.isFalse(a.waits);
    const before = await f.list();
    assert.isTrue(before.results[0].preprint);
    const alias = await live.pdf(f.item, textOf("102"));
    assert.equal(alias.md5, first.md5);
    assert.equal((await f.list()).state, "read");
    await IOUtils.writeUTF8(alias.filePath, specimen(textOf("38")));
    const changed = await f.list();
    assert.equal(changed.state, "to-read");
    assert.deepEqual(changed.results, before.results);
    assert.isTrue(changed.results[0].preprint);
    const newAlias = changed.pdfs.find(({ key }) => key === alias.key)!;
    assert.notEqual(newAlias.md5, alias.md5);
    tool<PagesAnswer>(await f.read(alias.key));
    const next = f.form(
      changed.pdfs,
      [{ ...newAlias, version: "published" }],
      [point(newAlias, "38")],
      "new bytes",
    );
    const b = tool<TakenAnswer>(await f.send("submit_readings", next, f.other));
    assert.isFalse(b.waits);
    const after = await f.list();
    assert.deepEqual(
      after.results.map(({ id }) => id),
      [(await f.store.paper(f.of)).rows[0].object],
    );
    assert.notProperty(after.results[0], "preprint");
    assert.notDeepEqual(b, a);
    await IOUtils.remove(alias.filePath);
    assert.deepEqual((await f.list()).pdfs.map(shape), [shape(first)]);
    assert.equal((await f.list()).state, "read");
    await IOUtils.remove(first.filePath);
    assert.deepInclude(await f.list(), { state: "no-pdf", pdfs: [] });
  });

  it("reports an unreadable PDF once as source-less and doubtful", async function () {
    const f = await scenario();
    const file = await live.pdf(f.item);
    await IOUtils.writeUTF8(file.filePath, "Not a PDF");
    const listed = await f.list();
    assert.equal(listed.state, "to-read");
    assert.deepEqual(tool(await f.read(file.key), true), {
      refused: "unreadable-pdf",
    });
    const form = {
      ...f.form(listed.pdfs, [], []),
      noLaserResult: true as const,
    };
    const receipt = tool<TakenAnswer>(await f.send("submit_readings", form));
    assert.deepEqual(receipt.taken[0].doubts, [
      { field: null, reason: "unread-pages" },
    ]);
    assert.deepInclude((await acts(f.env)).at(-1)!.entries[0].body, {
      seen: listed.pdfs.map(shape),
      sources: [],
    });
    assert.equal((await f.list()).state, "doubtful");
    const before = await logText(f.env);
    assert.deepEqual(tool(await f.send("submit_readings", form)), receipt);
    assert.equal(await logText(f.env), before);
  });

  it("keeps each field's source version across a selective take and a third-PDF addition", async function () {
    const f = await scenario();
    const published = await live.pdf(
      f.item,
      textOf("102") + " Publisher copy.",
    );
    const manuscript = await live.pdf(
      f.item,
      textOf("38") + " Author manuscript.",
    );
    const supplement = await live.pdf(f.item, "Pulse duration 8 ns.");
    const inventory = [published, manuscript, supplement];
    const sources = [
      { ...published, version: "published" },
      { ...manuscript, version: "preprint" },
    ] as const;
    const mixed = { ...point(published), name: "Mixed sources" };
    mixed.values[medium] = point(manuscript, "38").values[medium];
    const control = { ...point(published), name: "Published only" };
    const submit = async (form: ReturnType<typeof f.form>) =>
      tool<TakenAnswer>(await f.send("submit_readings", form));
    const first = await submit(
      f.form(inventory, [...sources], [mixed, control]),
    );
    assert.isFalse(first.waits);
    const initial = (await f.store.paper(f.of)).rows.find(
      ({ point }) => point.name === mixed.name,
    )!;
    assert.deepEqual(initial.versions, {
      [power]: "published",
      [mode]: "published",
      [medium]: "preprint",
    });

    // The second client classifies the manuscript differently and cites the
    // publisher's PDF for the gain medium. Only its mode is taken below.
    const later = { ...point(published), name: "Second client" };
    later.values[mode] = point(manuscript, "38").values[mode];
    const waiting = tool<TakenAnswer>(
      await f.send(
        "submit_readings",
        f.form(
          inventory,
          [sources[0], { ...manuscript, version: "accepted" }],
          [later],
          "second reading",
        ),
        f.other,
      ),
    );
    assert.isTrue(waiting.waits);
    await f.store.setMembers(f.dataset, [], undefined, {
      extract: [power, duration],
    });
    const addition = await submit({
      ...f.form(
        inventory,
        [{ ...supplement, version: "supplement" }],
        [],
        "duration",
      ),
      additions: [
        {
          result: initial.object,
          values: {
            [duration]: {
              value: { kind: "number", number: "8", unit: "ns" },
              place: point(supplement).values[power].place,
            },
          },
        },
      ],
    });
    assert.lengthOf(addition.additions!, 1);
    const view = await f.store.paper(f.of);
    const row = view.rows.find(({ object }) => object === initial.object)!;
    const newer = view.waiting.find(
      ({ entry }) => entry === waiting.taken[0].id,
    )!;
    const saved = await f.store.saveResult({
      paper: f.of,
      object: row.object,
      state: view.state,
      snapshot: row.snapshot,
      uses: newer.entry,
      taken: [mode],
      point: {
        ...row.point,
        values: { ...row.point.values, [mode]: newer.body.point!.values[mode] },
      },
    });
    assert.equal(saved.kind, "saved");
    const after = (await f.store.paper(f.of)).rows.find(
      ({ object }) => object === initial.object,
    )!;
    assert.deepEqual(after.versions, {
      [power]: "published",
      [mode]: "accepted",
      [medium]: "preprint",
      [duration]: "supplement",
    });
    const listed = (await f.list()).results;
    assert.lengthOf(listed, 2);
    assert.isTrue(listed.find(({ id }) => id === initial.object)?.preprint);
    assert.notProperty(
      listed.find(({ name }) => name === control.name)!,
      "preprint",
    );
  });

  for (const [earlier, later] of [
    [2, 1],
    [1, 2],
    [1, 0],
    [2, -1],
  ] as const)
    it(`projects ${earlier} prior results after ${later < 0 ? "a source-less reread" : later === 0 ? "a sourced no-laser reread" : `${later} replacement results`}`, async function () {
      const f = await scenario();
      const first = await live.pdf(f.item, textOf("102"));
      const secondDataset = await f.store.saveDataset(null, {
        ...DATASET,
        name: "More fields",
        extract: [power, duration],
      });
      await f.store.setMembers(secondDataset, [
        { of: f.of, body: { state: "in" } },
      ]);
      const batch = (file: typeof first, count: number, number: string) =>
        Array.from({ length: count }, (_, i) => ({
          ...point(file, number),
          name: `Experiment ${i + 1}`,
        }));
      tool<PagesAnswer>(await f.read(first.key));
      const firstForm = f.form(
        (await f.list()).pdfs,
        [{ ...first, version: "preprint" }],
        batch(first, earlier, "102"),
      );
      assert.isFalse(
        tool<TakenAnswer>(await f.send("submit_readings", firstForm)).waits,
      );
      const prior = (await f.list()).results;
      const replacement = await live.pdf(f.item, textOf("38"));
      if (later < 0)
        await IOUtils.writeUTF8(replacement.filePath, "Unreadable replacement");
      else tool<PagesAnswer>(await f.read(replacement.key, f.other));
      const next = await f.list();
      assert.equal(next.state, "to-read");
      const form = f.form(
        next.pdfs,
        later < 0 ? [] : [{ ...replacement, version: "published" }],
        batch(replacement, Math.max(0, later), "38"),
        "read again",
      );
      if (later <= 0) form.noLaserResult = true;
      const receipt = tool<TakenAnswer>(
        await f.send("submit_readings", form, f.other),
      );
      assert.equal(receipt.waits, later <= 0);
      if (later === 0) assert.deepEqual(receipt.taken[0].doubts, []);
      const after = await f.list();
      assert.notEqual(after.state, "to-read");
      if (later <= 0) assert.deepEqual(after.results, prior);
      else {
        assert.lengthOf(after.results, later);
        assert.isFalse(
          after.results.some(({ id }) =>
            prior.some((result) => result.id === id),
          ),
        );
      }
      const other = tool<PapersAnswer>(
        await f.send("list_papers", { dataset: secondDataset }),
      ).papers[0];
      assert.deepEqual(
        other.results.map(({ id }) => id),
        after.results.map(({ id }) => id),
      );
      if (later > 0) {
        assert.equal(other.state, "to-complete");
        assert.isTrue(
          other.results.every(({ missing }) => missing.includes(duration)),
        );
      }
    });

  it("rejects an out-of-source place, an empty source list, a foreign PDF, and an unknown version", async function () {
    const f = await scenario();
    const a = await live.pdf(f.item, textOf("102"));
    const b = await live.pdf(f.item, textOf("38"));
    const unrelated = await live.item("journalArticle", "Another paper");
    const other = await live.pdf(unrelated, "PRIVATE_FOREIGN_SOURCE");
    const { pdfs } = await f.list();
    const valid = f.form(pdfs, [{ ...a, version: "published" }], [point(a)]);
    const before = await logText(f.env);
    const stale = { key: a.key, md5: "a".repeat(32) };
    const staleReply = tool<Refusal>(
      await f.send(
        "submit_readings",
        f.form(pdfs, [{ ...stale, version: "published" }], [point(stale)]),
      ),
      true,
    );
    if (staleReply.refused !== "faults")
      assert.fail("Expected the stale source fault");
    assert.include(
      staleReply.faults.map(({ reason }) => reason),
      "other-pdfs",
    );
    assert.equal(await logText(f.env), before);
    for (const form of [
      { ...valid, points: [point(b, "38")] },
      { ...valid, sources: [] },
    ]) {
      const reply = await f.send("submit_readings", form);
      assert.property(tool<Refusal>(reply, true), "refused");
      assert.notInclude(reply.raw, "PRIVATE_FOREIGN_SOURCE");
      assert.equal(await logText(f.env), before);
    }
    const foreign = await f.send("submit_readings", {
      ...valid,
      sources: [{ ...shape(other), version: "published" }],
    });
    unavailable(foreign);
    assert.notInclude(foreign.raw, "PRIVATE_FOREIGN_SOURCE");
    const unknownVersion = tool<Refusal>(
      await f.send("submit_readings", {
        ...valid,
        sources: [{ ...shape(a), version: "proof" }],
      }),
      true,
    );
    if (unknownVersion.refused !== "faults")
      assert.fail("Expected a malformed source version fault");
    assert.include(
      unknownVersion.faults.map(({ reason }) => reason),
      "bad-form",
    );
    assert.equal(await logText(f.env), before);
    assert.isFalse(
      tool<TakenAnswer>(await f.send("submit_readings", valid)).waits,
    );
  });

  for (const move of [false, true])
    it(`rechecks ownership when an attachment is ${move ? "moved" : "trashed"} during extraction`, async function () {
      const paper = await live.item("journalArticle", "Released paper");
      const other = await live.item("journalArticle", "Unreleased paper");
      const pdf = await live.pdf(paper, "PRIVATE_MOVED_PDF");
      const attachment = Zotero.Items.getByLibraryAndKey(
        paper.libraryID,
        pdf.key,
      );
      if (!attachment) assert.fail("The fixture PDF is in the library");
      const text = zoteroText();
      const gateAtRead = gate();
      const f = await live.service(zoteroPapers(), {
        ...text,
        async read(of, key) {
          const result = await text.read(of, key);
          await gateAtRead.hold();
          return result;
        },
      });
      await f.store.setMembers(f.dataset, [
        { of: pathOf(paper), body: { state: "in" } },
      ]);
      const read = (item: Zotero.Item, key: string) =>
        f.send("read_paper", {
          dataset: f.dataset,
          paper: item.key,
          pdf: key,
          pages: [1],
        });
      const baseline = unavailable(await read(paper, "UNKNOWN1"));
      const pending = read(paper, pdf.key);
      void pending.catch(() => {});
      try {
        await gateAtRead.entered();
        if (move) attachment.parentID = other.id;
        else attachment.deleted = true;
        await attachment.saveTx();
      } finally {
        gateAtRead.release();
        await Promise.allSettled([pending]);
      }
      assert.deepEqual(unavailable(await pending), baseline);
      assert.deepEqual(unavailable(await read(paper, pdf.key)), baseline);
      assert.deepEqual(unavailable(await read(other, pdf.key)), baseline);
      if (!move) {
        const listed = await f.send("list_papers", { dataset: f.dataset });
        const row = tool<PapersAnswer>(listed).papers.find(
          ({ paper: key }) => key === paper.key,
        )!;
        assert.equal(row.state, "no-pdf");
        assert.isEmpty(row.pdfs);
        assert.notInclude(listed.raw, pdf.key);
        assert.notInclude(listed.raw, pdf.md5);
      }
    });

  it("ignores a legacy file grant, serves a later PDF, and omits links, notes and snapshots", async function () {
    const item = await live.item("journalArticle", "Old member record");
    const of = pathOf(item);
    const old = await live.pdf(item, textOf("102"));
    const later = await live.pdf(item, textOf("38"));
    const link = await Zotero.Attachments.linkFromURL({
      url: "https://example.invalid/private",
      title: "PRIVATE_LINK",
      parentItemID: item.id,
    });
    const note = new Zotero.Item("note");
    note.parentID = item.id;
    note.setNote("PRIVATE_NOTE");
    await note.saveTx();
    const snapshot = await Zotero.Attachments.importFromSnapshotContent({
      url: "https://example.invalid/saved.html",
      title: "PRIVATE_SNAPSHOT_TITLE",
      snapshotContent:
        "<!doctype html><html><body>PRIVATE_SNAPSHOT_TEXT</body></html>",
      parentItemID: item.id,
    });
    try {
      assert.equal(
        snapshot.attachmentLinkMode,
        Zotero.Attachments.LINK_MODE_IMPORTED_URL,
      );
      assert.equal(snapshot.attachmentContentType, "text/html");
      assert.include(
        await IOUtils.readUTF8((await snapshot.getFilePathAsync()) as string),
        "PRIVATE_SNAPSHOT_TEXT",
      );
      const env = await environment();
      const filename = PathUtils.join(env.directory, "private-attachment.txt");
      await IOUtils.writeUTF8(filename, "PRIVATE_TEXT_ATTACHMENT");
      const other = await Zotero.Attachments.importFromFile({
        parentItemID: item.id,
        file: filename,
      });
      const seed = await open(env);
      const dataset = await seed.saveDataset(null, DATASET);
      await close(seed);
      const legacy = {
        ...resultEntry(
          { state: "in", pdfs: [shape(old)] },
          memberOf(dataset, of),
        ),
        kind: "member",
      };
      const number = (await acts(env)).at(-1)!.number + 1;
      await append(env, { number, entries: [legacy] });
      const store = await open(env);
      const keys = createPaperKeys(keyStorage());
      const token = await keys.create("Claude");
      const service = await start({
        port: 0,
        keys,
        readings: (client) => store.readings(client),
        library: zoteroPapers(),
        text: zoteroText(),
        pictures: noPictures,
        note() {},
      });
      try {
        const send = (name: string, args: unknown) =>
          wire(service.port, token, call(name, args));
        const response = await send("list_papers", { dataset });
        assert.notMatch(
          response.raw,
          /PRIVATE_LINK|PRIVATE_NOTE|PRIVATE_SNAPSHOT|private-attachment/u,
        );
        const list = tool<PapersAnswer>(response);
        assert.sameDeepMembers(list.papers[0].pdfs.map(shape), [
          shape(old),
          shape(later),
        ]);
        const read = (pdf: string) =>
          send("read_paper", { dataset, paper: item.key, pdf, pages: [1] });
        const baseline = unavailable(await read("UNKNOWN1"));
        for (const key of [link.key, note.key, other.key, snapshot.key])
          assert.deepEqual(unavailable(await read(key)), baseline);
        assert.include(
          JSON.stringify(tool<PagesAnswer>(await read(later.key))),
          "38 mW",
        );
      } finally {
        await service.close();
        await other.eraseTx();
      }
    } finally {
      await snapshot.eraseTx();
      await note.eraseTx();
      await link.eraseTx();
    }
  });
});
