import { assert } from "chai";
import type {
  GuideAnswer,
  PagesAnswer,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroDesk } from "../src/modules/paperData/zoteroDesk";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { DATASET, environment, logText, rejection } from "./paperDataFixtures";
import { absent, duration, medium, mode, power } from "./paperC1Fixtures";
import { realDelay } from "./testClock";
import {
  call,
  cleanupService,
  draft,
  draftAt,
  gate,
  nameOf,
  pageRequest,
  serviceFixture,
  tool,
  unavailable,
} from "./paperServiceFixtures";

// ASCII PDF with xref offsets, based on mcp-trial/run.py. An empty stream is a
// real PDF page without words, so both cases go through Zotero's own extraction.
function pdf(...pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" +
      pages.map((_, i) => 4 + i * 2 + " 0 R").join(" ") +
      "] /Count " +
      pages.length +
      " >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [i, words] of pages.entries()) {
    const stream = words
      ? "BT /F1 14 Tf 48 700 Td (" + words + ") Tj ET\n"
      : "";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
        (5 + i * 2) +
        " 0 R >>",
      "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    );
  }
  let content = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [i, object] of objects.entries()) {
    offsets.push(String(content.length).padStart(10, "0") + " 00000 n \n");
    content += i + 1 + " 0 obj\n" + object + "\nendobj\n";
  }
  return (
    content +
    "xref\n0 " +
    offsets.length +
    "\n" +
    offsets.join("") +
    "trailer\n<< /Size " +
    offsets.length +
    " /Root 1 0 R >>\nstartxref\n" +
    content.length +
    "\n%%EOF\n"
  );
}

const released = "Output power 102 mW";
const changed = "PRIVATE_REPLACEMENT_917";
const pathOf = ({ libraryID, key }: Zotero.Item) =>
  Zotero.URI.getLibraryPath(libraryID) + "/items/" + key;

describe("Paper MCP: Zotero 11 items and file identity", function () {
  this.timeout(120_000);
  const remove: (() => Promise<unknown>)[] = [];

  afterEach(async function () {
    const results: PromiseSettledResult<unknown>[] = await Promise.allSettled([
      cleanupService(),
    ]);
    for (const erase of remove.splice(0).reverse())
      results.push(...(await Promise.allSettled([erase()])));
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (failures.length)
      throw new AggregateError(failures, "Zotero fixture cleanup");
  });

  async function item(
    title: string,
    doi: string,
    libraryID = Zotero.Libraries.userLibraryID,
  ) {
    const result = new Zotero.Item("journalArticle");
    result.libraryID = libraryID;
    result.setField("title", title);
    result.setField("DOI", doi);
    await result.saveTx();
    remove.push(() => result.eraseTx());
    return result;
  }

  async function attachment(parent: Zotero.Item, ...pages: string[]) {
    const env = await environment();
    const file = PathUtils.join(env.directory, "specimen.pdf");
    await IOUtils.writeUTF8(file, pdf(...pages));
    const attachment = await Zotero.Attachments.importFromFile({
      parentItemID: parent.id,
      file,
    });
    remove.push(() => attachment.eraseTx());
    const filePath = await attachment.getFilePathAsync();
    assert.isString(filePath);
    return { attachment, key: attachment.key, filePath: filePath as string };
  }

  const unread = [{ field: null, reason: "unread-pages" }];
  async function negativeReport(
    f: Awaited<ReturnType<typeof serviceFixture>>,
    path: string,
    seen: { key: string; md5: string }[],
    sources = seen,
    doubts = unread,
  ) {
    const paper = nameOf(path);
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const form = draft(guide, {
      paper,
      seen,
      sources: sources.map((pdf) => ({ ...pdf, version: "published" })),
    });
    form.points[0].values = Object.fromEntries(
      [power, medium, mode, duration].map((field) => [field, absent]),
    );
    const answer = tool<TakenAnswer>(
      await f.send(call("submit_readings", form)),
    );
    assert.deepEqual(answer.taken[0].doubts, doubts);
    const view = await f.store.paper(path);
    const object = view.rows[0].object;
    const list = async () =>
      tool<PapersAnswer>(
        await f.send(call("list_papers", { dataset: f.dataset })),
      ).papers.find((entry) => entry.paper === paper)!;
    const retry = async () => {
      const before = await logText(f.env);
      const result = await f.send(
        call("submit_readings", {
          ...form,
          run: "retry negative",
          points: [],
          additions: [{ result: object, values: { [duration]: absent } }],
        }),
      );
      assert.deepEqual(tool(result, true), {
        refused: "faults",
        faults: [
          {
            point: null,
            addition: 0,
            field: duration,
            reason: "already-there",
          },
        ],
      });
      assert.equal(await logText(f.env), before);
    };
    return { view, object, list, retry };
  }

  for (const scenario of [
    "last blank",
    "first blank",
    "all blank",
    "null page",
    "unasked page",
    "stopped blank",
  ] as const)
    it(`accounts for released page answers with ${scenario}`, async function () {
      const paper = await item("Coverage specimen", "");
      const path = pathOf(paper);
      const first = ["first blank", "all blank"].includes(scenario)
        ? ""
        : released;
      const second = scenario === "first blank" ? released : "";
      const file = await attachment(paper, first, second);
      const text = zoteroText();
      const pdf = { key: file.key, md5: (await text.md5(path, file.key))! };
      const pause = gate();
      let stopping = false;
      const library = zoteroPapers();
      const f = await serviceFixture(({ parts }) => {
        parts.library = library;
        parts.text = {
          ...text,
          async read(of, key) {
            const read = await text.read(of, key);
            if (stopping) await pause.hold();
            if (read && scenario === "null page")
              return { ...read, pages: [read.pages[0], null] };
            return read;
          },
        };
      });
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        extract: [power, duration],
      });
      const grant = () =>
        f.store.setMembers(f.dataset, [{ of: path, body: { state: "in" } }]);
      await grant();
      const read = (pages: number[]) =>
        f.send(pageRequest(nameOf(path), pdf.key, pages));
      if (scenario === "stopped blank") {
        const { pages } = tool<PagesAnswer>(await read([1]));
        assert.equal(pages[0].state, "text");
        stopping = true;
        const response = read([2]);
        void response.catch(() => {});
        try {
          await pause.entered();
          await f.store.setMembers(f.dataset, [
            { of: path, body: { state: "out" } },
          ]);
        } finally {
          pause.release();
          await Promise.allSettled([response]);
        }
        unavailable(await response);
        stopping = false;
        await grant();
      } else {
        const { pages } = tool<PagesAnswer>(
          await read(scenario === "unasked page" ? [1] : [1, 2]),
        );
        assert.deepEqual(
          pages.map(({ state }) => state),
          {
            "last blank": ["text", "no-text"],
            "first blank": ["no-text", "text"],
            "all blank": ["no-text", "no-text"],
            "null page": ["text", "unreadable"],
            "unasked page": ["text"],
          }[scenario],
        );
      }
      const { view, list, retry } = await negativeReport(f, path, [pdf]);
      assert.equal(view.rows[0].known[duration], "not-reported");
      const shown = await list();
      assert.equal(shown.state, "doubtful");
      assert.deepEqual(shown.results[0].missing, []);
      await retry();
    });

  for (const finish of ["check", "disappearance"] as const)
    it(`preserves the known negative answer beside an unreadable PDF through ${finish}`, async function () {
      const paper = await item("Unreadable coverage specimen", "");
      const path = pathOf(paper);
      const good = await attachment(paper, released);
      const broken = await attachment(paper, released);
      await IOUtils.writeUTF8(broken.filePath, "These bytes are not a PDF");
      const text = zoteroText();
      const pdfs = await Promise.all(
        [good, broken].map(async ({ key }) => ({
          key,
          md5: (await text.md5(path, key))!,
        })),
      );
      const f = await serviceFixture(({ parts }) => {
        parts.library = zoteroPapers();
        parts.text = text;
      });
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        extract: [power, duration],
      });
      await f.store.setMembers(f.dataset, [
        { of: path, body: { state: "in" } },
      ]);
      assert.equal(
        tool<PagesAnswer>(await f.send(pageRequest(nameOf(path), good.key)))
          .pages[0].state,
        "text",
      );
      assert.deepEqual(
        tool(await f.send(pageRequest(nameOf(path), broken.key)), true),
        { refused: "unreadable-pdf" },
      );
      const { view, object, list, retry } = await negativeReport(
        f,
        path,
        pdfs,
        [pdfs[0]],
        [],
      );
      assert.equal(view.rows[0].known[duration], "not-reported");
      assert.equal(view.rows[0].state, "not-checked");
      assert.equal((await list()).state, "read");
      assert.deepEqual((await list()).results[0].missing, []);
      await retry();
      if (finish === "check")
        assert.equal(
          (await f.store.check({ paper: path, object, state: view.state }))
            .kind,
          "saved",
        );
      else await IOUtils.remove(broken.filePath);
      const shown = await list();
      assert.deepEqual(shown.results[0].missing, []);
      assert.equal(shown.state, finish === "check" ? "checked" : "read");
    });

  it("loads a cold group for each asynchronous paper lookup and keeps the synchronous check immediate", async function () {
    let groupID = 2100000000;
    while (Zotero.Groups.exists(groupID)) groupID--;
    const group = new Zotero.Group({
      groupID,
      name: "Cold paper fixture library",
      description: "",
      version: 1,
    });
    group.editable = group.filesEditable = true;
    await group.saveTx();
    remove.push(() => group.eraseTx());
    const { libraryID } = group;
    const collection = new Zotero.Collection({
      libraryID,
      name: "Cold papers",
    });
    await collection.saveTx();
    const paper = await item("Cold paper", "", libraryID);
    paper.addToCollection(collection.id);
    await paper.saveTx();
    const selected = await attachment(paper, released);
    const path = pathOf(paper);
    const target = { libraryID, key: collection.key };
    const { key } = selected;
    const library = zoteroPapers();
    const text = zoteroText();
    const { papersIn, openPdf } = zoteroDesk();
    const { Zotero_Tabs: tabs } = Zotero.getMainWindow();
    const tabFor = () => tabs.getTabIDByItemID(selected.attachment.id);
    remove.push(async () => {
      const tab = tabFor();
      if (tab) tabs.close(tab);
    });
    const cold = group as typeof group & {
      _dataLoaded: { item?: boolean };
      _dataLoadedDeferreds: { item?: unknown };
    };
    const unload = Zotero.Items.unload as unknown as (...ids: number[]) => void;
    const operations = [
      async () => assert.deepEqual(await papersIn(target), [path]),
      async () =>
        assert.equal((await library.paper(path))?.snapshot.title, "Cold paper"),
      async () => assert.match((await text.md5(path, key))!, /^[0-9a-f]{32}$/),
      async () => assert.lengthOf((await text.read(path, key))!.pages, 1),
      async () => {
        await openPdf(path, key, null);
        const tab = tabFor();
        assert.isString(tab);
        await Zotero.Reader.getByTabID(tab)!._initPromise;
      },
    ];
    for (const ask of operations) {
      unload.call(Zotero.Items, paper.id, selected.attachment.id);
      await Zotero.Items.init();
      delete cold._dataLoaded.item;
      delete cold._dataLoadedDeferreds.item;
      try {
        assert.throws(() =>
          Zotero.Items.getByLibraryAndKey(libraryID, paper.key),
        );
        assert.isFalse(library.still(path, [key]));
        assert.isFalse(Boolean(group.getDataLoaded("item")));
        await ask();
        assert.isTrue(library.still(path, [key]));
      } finally {
        await group.waitForDataLoad("item");
      }
    }
  });

  it("lists only regular papers directly in a live collection", async function () {
    const parent = new Zotero.Collection({ name: "Desk fixture" });
    await parent.saveTx();
    remove.push(() => parent.eraseTx());
    const child = new Zotero.Collection({
      name: "Child",
      parentID: parent.id,
    });
    await child.saveTx();
    const eraseChild = () => child.eraseTx();
    remove.push(eraseChild);
    const direct = await item("Direct paper", "");
    const nested = await item("Nested paper", "");
    const trashed = await item("Trashed paper", "");
    const note = new Zotero.Item("note");
    note.setNote("Fixture note");
    await note.saveTx();
    remove.push(() => note.eraseTx());
    const env = await environment();
    const file = PathUtils.join(env.directory, "standalone.pdf");
    await IOUtils.writeUTF8(file, pdf("Standalone"));
    const standalone = await Zotero.Attachments.importFromFile({
      file,
      collections: [parent.id],
    });
    remove.push(() => standalone.eraseTx());
    for (const member of [direct, nested, trashed, note]) {
      member.addToCollection(member === nested ? child.id : parent.id);
      await member.saveTx();
    }
    trashed.deleted = true;
    await trashed.saveTx();
    const { papersIn } = zoteroDesk();
    assert.deepEqual(await papersIn(parent), [pathOf(direct)]);
    assert.deepEqual(await papersIn(child), [pathOf(nested)]);
    const gone = { libraryID: child.libraryID, key: child.key };
    await eraseChild();
    remove.splice(remove.indexOf(eraseChild), 1);
    assert.deepEqual(await papersIn(gone), []);
  });

  it("opens a paper's PDF at a page, reuses its tab, and refuses other or missing files", async function () {
    const paper = await item("Reader paper", "");
    const other = await item("Another paper", "");
    const selected = await attachment(
      paper,
      "Page 1",
      "Page 2",
      "Page 3",
      "Page 4",
    );
    const missing = await attachment(paper, "File to remove");
    const foreign = await attachment(other, "Another paper");
    const { openPdf } = zoteroDesk();
    const path = pathOf(paper);
    const mainWindow = Zotero.getMainWindow();
    const { Zotero_Tabs: tabs } = mainWindow;
    const tabFor = () =>
      tabs.getTabIDByItemID(selected.attachment.id) as string;
    remove.push(async () => {
      const tab = tabFor();
      if (tab) tabs.close(tab);
    });
    await openPdf(path, selected.key, 2);
    const tab = tabFor();
    assert.isString(tab);
    const reader = Zotero.Reader.getByTabID(
      tab,
    )! as _ZoteroTypes.ReaderInstance & {
      getPrimaryViewState(): { pageIndex: number } | undefined;
    };
    await reader._initPromise;
    async function pageIs(page: number) {
      for (let tries = 0; tries < 200; tries++) {
        if (reader.getPrimaryViewState()?.pageIndex === page) return;
        await realDelay(25);
      }
      assert.equal(reader.getPrimaryViewState()?.pageIndex, page);
    }
    await pageIs(2);
    await openPdf(path, selected.key, 0);
    assert.equal(tabs.selectedID, tab);
    assert.strictEqual(Zotero.Reader.getByTabID(tab), reader);
    await pageIs(0);
    const focus = mainWindow.focus;
    const open = Zotero.Reader.open;
    let readerReady = false;
    let focusedAfterOpen = false;
    try {
      Zotero.Reader.open = async (...args) => {
        const result = await open.apply(Zotero.Reader, args);
        readerReady = true;
        return result;
      };
      mainWindow.focus = () => {
        focusedAfterOpen ||= readerReady;
      };
      await openPdf(path, selected.key, null);
      assert.isTrue(
        focusedAfterOpen,
        "the main window is focused after the reader opens",
      );
    } finally {
      mainWindow.focus = focus;
      Zotero.Reader.open = open;
    }
    await pageIs(0);
    await IOUtils.remove(missing.filePath);
    for (const key of [foreign.key, missing.key, paper.key])
      assert.instanceOf(await rejection(() => openPdf(path, key, 0)), Error);
    assert.isUndefined(tabs.getTabIDByItemID(foreign.attachment.id));
    assert.isUndefined(tabs.getTabIDByItemID(missing.attachment.id));
  });

  it("gives the year of a date, and none for a date without one", async function () {
    const library = zoteroPapers();
    const paper = await item("Dated", "");
    for (const [date, year] of [
      ["2011-03-08", 2011],
      ["in press", null],
      ["March 1994", 1994],
      ["", null],
    ] as const) {
      paper.setField("date", date);
      await paper.saveTx();
      const found = await library.paper(pathOf(paper));
      assert.strictEqual(found?.snapshot.year, year, date);
    }
  });

  it("releases both PDFs of a member and refuses trash, moved or foreign attachments, collection additions and missing files", async function () {
    const library = zoteroPapers();
    const text = zoteroText();
    const paper = await item("Fixture released", "10.1234/zotero-craft-test-a");
    paper.setCreators([
      { lastName: "Optics Group", fieldMode: 1, creatorType: "author" },
    ]);
    await paper.saveTx();
    const twin = await item(
      "PRIVATE_TWIN_868",
      "https://doi.org/10.1234/ZOTERO-CRAFT-TEST-A",
    );
    const other = await item("PRIVATE_OTHER_381", "");
    const eraseOther = remove.at(-1)!;
    const collection = new Zotero.Collection({ name: "Paper MCP fixture" });
    await collection.saveTx();
    remove.push(() => collection.eraseTx());
    paper.addToCollection(collection.id);
    await paper.saveTx();
    const selected = await attachment(paper, released);
    const extra = await attachment(paper, "PRIVATE_EXTRA_871");
    const unattachedToMember = await attachment(twin, "PRIVATE_TWIN_TEXT_871");
    const path = pathOf(paper);
    assert.isTrue(library.still(path, [selected.key]));
    const hash = await text.md5(path, selected.key);
    assert.match(hash!, /^[0-9a-f]{32}$/);
    const f = await serviceFixture(({ parts }) => {
      parts.library = library;
      parts.text = text;
    });
    const dataset = await f.store.saveDataset(null, {
      ...DATASET,
      name: "One-time collection import",
    });
    await f.store.setMembers(dataset, [
      {
        of: path,
        body: { state: "in" },
      },
    ]);
    other.addToCollection(collection.id);
    await other.saveTx();
    assert.sameMembers(
      collection.getChildItems().map(({ key }) => key),
      [paper.key, other.key],
    );
    const baseline = unavailable(
      await f.send(pageRequest("UNKNOWN1", selected.key, [1], dataset)),
    );
    const listed = tool<PapersAnswer>(
      await f.send(call("list_papers", { dataset })),
    );
    assert.deepEqual(
      listed.papers.map(({ paper }) => paper),
      [nameOf(path)],
    );
    assert.deepInclude(listed.papers[0], {
      title: "Fixture released",
      authors: ["Optics Group"],
    });
    const extraHash = await text.md5(path, extra.key);
    assert.match(extraHash!, /^[0-9a-f]{32}$/);
    assert.sameDeepMembers(
      listed.papers[0].pdfs.map(({ key, md5 }) => ({ key, md5 })),
      [
        { key: selected.key, md5: hash! },
        { key: extra.key, md5: extraHash! },
      ],
    );
    assert.notInclude(listed.papers[0].sameAs ?? [], nameOf(pathOf(twin)));
    const read = () =>
      f.send(pageRequest(paper.key, selected.key, [1], dataset));
    assert.include(JSON.stringify(tool<PagesAnswer>(await read())), released);
    const second = tool<PagesAnswer>(
      await f.send(pageRequest(paper.key, extra.key, [1], dataset)),
    );
    assert.deepEqual(second.pdf, { key: extra.key, md5: extraHash! });
    assert.include(JSON.stringify(second.pages), "PRIVATE_EXTRA_871");
    const guide = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const input = draftAt(
      guide,
      nameOf(path),
      { key: selected.key, md5: hash! },
      "102",
    );
    input.dataset = dataset;
    input.seen = listed.papers[0].pdfs.map(({ key, md5 }) => ({ key, md5 }));
    assert.lengthOf(
      tool<TakenAnswer>(await f.send(call("submit_readings", input))).taken,
      1,
    );
    const withReading = tool<PapersAnswer>(
      await f.send(call("list_papers", { dataset })),
    );
    assert.deepInclude(withReading.papers[0], { state: "read" });
    assert.lengthOf(withReading.papers[0].results, 1);
    assert.deepInclude(withReading.papers[0].results[0], {
      name: input.points[0].name,
      state: "not-checked",
    });
    for (const request of [
      pageRequest(twin.key, unattachedToMember.key, [1], dataset),
      pageRequest(other.key, selected.key, [1], dataset),
      pageRequest(paper.key, unattachedToMember.key, [1], dataset),
      pageRequest(paper.key, unattachedToMember.key, [2], dataset),
    ]) {
      const response = await f.send(request);
      assert.equal(unavailable(response), baseline);
      assert.notInclude(response.raw, "PRIVATE_");
    }
    const past = tool<PagesAnswer>(
      await f.send(pageRequest(paper.key, selected.key, [2], dataset)),
    );
    assert.equal(past.count, 1);
    assert.isEmpty(past.pages);
    paper.deleted = true;
    await paper.saveTx();
    assert.isFalse(library.still(path, []));
    assert.isFalse(library.still(path, [selected.key]));
    assert.equal(unavailable(await read()), baseline);
    paper.deleted = false;
    await paper.saveTx();
    selected.attachment.deleted = true;
    await selected.attachment.saveTx();
    assert.isTrue(library.still(path, []));
    assert.isFalse(library.still(path, [selected.key]));
    assert.equal(unavailable(await read()), baseline);
    selected.attachment.deleted = false;
    selected.attachment.parentItemID = other.id;
    await selected.attachment.saveTx();
    assert.isFalse(library.still(path, [selected.key]));
    const otherPath = pathOf(other);
    assert.isTrue(library.still(otherPath, [selected.key]));
    assert.equal(unavailable(await read()), baseline);
    assert.equal(
      unavailable(
        await f.send(pageRequest(other.key, selected.key, [1], dataset)),
      ),
      baseline,
    );
    selected.attachment.parentItemID = paper.id;
    await selected.attachment.saveTx();
    assert.isTrue(library.still(path, [selected.key]));
    assert.include(JSON.stringify(tool<PagesAnswer>(await read())), released);
    await IOUtils.remove(selected.filePath);
    assert.equal(unavailable(await read()), baseline);
    assert.isTrue(library.still(otherPath, []));
    await eraseOther();
    remove.splice(remove.indexOf(eraseOther), 1);
    assert.isFalse(library.still(otherPath, []));
  });

  it("reads an empty page and refuses stale inventory or a replacement during extraction", async function () {
    const library = zoteroPapers();
    const text = zoteroText();
    const paper = await item("Fixture pages", "");
    const specimen = await attachment(paper, released, "");
    const path = pathOf(paper);
    const md5 = await text.md5(path, specimen.key);
    assert.match(md5!, /^[0-9a-f]{32}$/);
    const original = await IOUtils.read(specimen.filePath);
    const afterExtraction = gate();
    let wait = false;
    const f = await serviceFixture(({ parts }) => {
      parts.library = library;
      parts.text = {
        ...text,
        async read(of, key) {
          const result = await text.read(of, key);
          if (wait && of === path) await afterExtraction.hold();
          return result;
        },
      };
    });
    await f.store.setMembers(f.dataset, [
      {
        of: path,
        body: { state: "in" },
      },
    ]);
    const read = (pages = [1, 2]) =>
      f.send(pageRequest(nameOf(path), specimen.key, pages));
    const replace = () =>
      IOUtils.writeUTF8(
        specimen.filePath,
        pdf("Output power 773 mW. " + changed, ""),
      );
    await replace();
    const refusal = unavailable(
      await f.send(pageRequest("UNKNOWN1", specimen.key)),
    );
    const version = tool<GuideAnswer>(await f.send(call("get_guide"))).version;
    const before = await logText(f.env);
    for (const value of ["773", "774"]) {
      const rejected = await f.send(
        call(
          "submit_readings",
          draftAt(
            version,
            nameOf(path),
            { key: specimen.key, md5: md5! },
            value,
          ),
        ),
      );
      assert.deepEqual(tool(rejected, true), {
        refused: "faults",
        faults: [{ point: null, field: null, reason: "other-pdfs" }],
      });
      assert.notInclude(rejected.raw, changed);
    }
    assert.equal(await logText(f.env), before);
    // A new call may read the current attachment without changing membership.
    const newHash = await text.md5(path, specimen.key);
    assert.match(newHash!, /^[0-9a-f]{32}$/);
    assert.notEqual(newHash, md5);
    await f.store.setMembers(f.dataset, [
      {
        of: path,
        body: { state: "in" },
      },
    ]);
    assert.include(JSON.stringify(tool<PagesAnswer>(await read([1]))), changed);
    await IOUtils.write(specimen.filePath, original);
    const restored = tool<PagesAnswer>(await read());
    assert.equal(restored.pdf.md5, md5);
    assert.notInclude(JSON.stringify(restored), changed);
    wait = true;
    const pending = read();
    void pending.catch(() => {});
    try {
      await afterExtraction.entered();
      await replace();
    } finally {
      wait = false;
      afterExtraction.release();
      await Promise.allSettled([pending]);
    }
    assert.equal(
      unavailable(await pending),
      refusal,
      "changed while the extraction call is in progress",
    );
    await IOUtils.write(specimen.filePath, original);
    const pages = tool<PagesAnswer>(await read());
    assert.equal(pages.count, 2);
    assert.deepInclude(pages.pages[1], {
      page: 2,
      state: "no-text",
      blocks: [],
    });
    assert.include(JSON.stringify(pages.pages[0].blocks), released);
    assert.notInclude(JSON.stringify(pages), changed);
    const answer = tool<TakenAnswer>(
      await f.send(
        call(
          "submit_readings",
          draft(version, {
            paper: nameOf(path),
            seen: [pages.pdf],
            sources: [{ ...pages.pdf, version: "published" }],
            points: [],
            noLaserResult: true,
          }),
        ),
      ),
    );
    assert.deepEqual(answer.taken[0].doubts, [
      { field: null, reason: "unread-pages" },
    ]);
    await IOUtils.writeUTF8(specimen.filePath, "These bytes are not a PDF");
    const invalidHash = await text.md5(path, specimen.key);
    assert.match(invalidHash!, /^[0-9a-f]{32}$/);
    await f.store.setMembers(f.dataset, [
      {
        of: path,
        body: { state: "in" },
      },
    ]);
    assert.deepEqual(tool(await read([1]), true), {
      refused: "unreadable-pdf",
    });
  });

  for (const scenario of [
    "before listing",
    "before reading",
    "before submitting",
    "after extracting a page for read_paper",
    "while extracting text for submit_readings",
  ] as const) {
    it(
      "detects an equal-size, equal-time replacement " + scenario,
      async function () {
        const replacementText = "Output power 773 mW. " + changed;
        const originalText = released.padEnd(replacementText.length);
        const originalPDF = pdf(originalText);
        const replacementPDF = pdf(replacementText);
        const paper = await item("Same-size PDF fixture", "");
        const specimen = await attachment(paper, originalText);
        const { filePath, key } = specimen;
        const path = pathOf(paper);
        // Start with a timestamp that can be restored exactly on the test filesystem.
        await IOUtils.setModificationTime(filePath, Date.UTC(2026, 0, 1));
        const original = await IOUtils.stat(filePath);
        assert.equal(
          original.size,
          new TextEncoder().encode(replacementPDF).length,
        );
        assert.equal(await IOUtils.readUTF8(filePath), originalPDF);
        assert.isNumber(original.lastModified);

        const writeVersion = async (contents: string) => {
          await IOUtils.writeUTF8(filePath, contents);
          await IOUtils.setModificationTime(filePath, original.lastModified!);
          const current = await IOUtils.stat(filePath);
          assert.equal(
            current.size,
            original.size,
            "both PDFs have the same size on disk",
          );
          assert.equal(
            current.lastModified,
            original.lastModified,
            "the original modification time was restored",
          );
          assert.equal(await IOUtils.readUTF8(filePath), contents);
        };
        const text = zoteroText();
        const md5 = await text.md5(path, key);
        assert.match(md5!, /^[0-9a-f]{32}$/);
        const consent = { key, md5: md5! };
        const afterExtraction = gate();
        let armed = false;
        let swapsInsideRead = 0;
        const f = await serviceFixture(({ parts }) => {
          parts.library = zoteroPapers();
          parts.text = {
            ...text,
            async read(of, attachmentKey) {
              const captured = await text.read(of, attachmentKey);
              if (!armed || of !== path || attachmentKey !== key)
                return captured;
              if (scenario === "after extracting a page for read_paper") {
                await afterExtraction.hold();
              } else if (
                scenario === "while extracting text for submit_readings"
              ) {
                // Model SDT handing back its old blocks and source hash after the
                // file changes. Only a fresh digest after extraction can catch it.
                assert.equal(captured?.md5, consent.md5);
                await writeVersion(replacementPDF);
                swapsInsideRead++;
              }
              return captured;
            },
          };
        });
        await f.store.setMembers(f.dataset, [
          { of: path, body: { state: "in" } },
        ]);
        const listRequest = call("list_papers", { dataset: f.dataset });
        const readRequest = pageRequest(nameOf(path), key);
        const listed = (response: Awaited<ReturnType<typeof f.send>>) =>
          tool<PapersAnswer>(response).papers.find(
            ({ paper }) => paper === nameOf(path),
          )!;
        assert.deepInclude(
          listed(await f.send(listRequest)).pdfs.map(({ key, md5 }) => ({
            key,
            md5,
          })),
          consent,
        );
        assert.include(
          JSON.stringify(tool<PagesAnswer>(await f.send(readRequest))),
          released,
        );
        const guide = tool<GuideAnswer>(
          await f.send(call("get_guide")),
        ).version;
        const canonical = unavailable(
          await f.send(pageRequest("UNKNOWN1", key)),
        );
        const before = await logText(f.env);
        const diagnostics: unknown[] = [];
        const { debug, logError } = Zotero;
        Zotero.debug = (...args) => {
          diagnostics.push(...args, ...args.map(String));
        };
        Zotero.logError = (error) => {
          diagnostics.push(
            String(error),
            error instanceof Error ? error.stack : undefined,
          );
        };
        const replies: Awaited<ReturnType<typeof f.send>>[] = [];
        try {
          armed = true;
          if (
            scenario === "before listing" ||
            scenario === "before reading" ||
            scenario === "before submitting"
          ) {
            await writeVersion(replacementPDF);
          }
          if (scenario === "before listing") {
            const answer = await f.send(listRequest);
            replies.push(answer);
            const current = listed(answer).pdfs;
            assert.lengthOf(current, 1);
            assert.equal(current[0].key, key);
            assert.notEqual(current[0].md5, consent.md5);
          } else if (scenario === "before reading") {
            const current = await f.send(readRequest);
            if (JSON.parse(current.body).result?.isError)
              assert.equal(unavailable(current), canonical);
            else {
              const extracted = tool<PagesAnswer>(current);
              assert.notEqual(extracted.pdf.md5, consent.md5);
              assert.include(JSON.stringify(extracted.pages), changed);
            }
          } else if (scenario === "after extracting a page for read_paper") {
            const pending = f.send(readRequest);
            void pending.catch(() => {});
            try {
              await afterExtraction.entered();
              await writeVersion(replacementPDF);
            } finally {
              afterExtraction.release();
              await Promise.allSettled([pending]);
            }
            replies.push(await pending);
          } else {
            for (const number of ["773", "774"]) {
              if (scenario === "while extracting text for submit_readings")
                await writeVersion(originalPDF);
              replies.push(
                await f.send(
                  call(
                    "submit_readings",
                    draftAt(guide, nameOf(path), consent, number),
                  ),
                ),
              );
            }
            if (scenario === "while extracting text for submit_readings")
              assert.equal(swapsInsideRead, 2);
          }
          const log = await logText(f.env);
          for (const evidence of [
            ...replies.map(({ raw }) => raw),
            JSON.stringify(f.notes),
            JSON.stringify(diagnostics),
            log,
          ])
            assert.notInclude(evidence, changed);
          assert.equal(log, before);
          if (
            scenario === "before submitting" ||
            scenario === "while extracting text for submit_readings"
          ) {
            for (const reply of replies)
              assert.deepEqual(tool(reply, true), {
                refused: "faults",
                faults: [{ point: null, field: null, reason: "other-pdfs" }],
              });
          }
          if (scenario === "after extracting a page for read_paper")
            for (const reply of replies)
              assert.equal(unavailable(reply), canonical);
        } finally {
          Zotero.debug = debug;
          Zotero.logError = logError;
        }
      },
    );
  }

  it("recognizes normalized DOI twins in one library and keeps another library out", async function () {
    let groupID = 2100000000;
    while (Zotero.Groups.exists(groupID)) groupID--;
    const group = new Zotero.Group({
      groupID,
      name: "Paper fixture library",
      description: "",
      version: 1,
    });
    group.editable = group.filesEditable = true;
    await group.saveTx();
    remove.push(() => group.eraseTx());
    const a = await item("Fixture A", "10.1234/zotero-craft-normalize");
    const b = await item(
      "Fixture B",
      "https://doi.org/10.1234/ZOTERO-CRAFT-NORMALIZE",
    );
    const foreign = await item(
      "PRIVATE_GROUP_962",
      "10.1234/zotero-craft-normalize",
      group.libraryID,
    );
    const library = zoteroPapers();
    const text = zoteroText();
    const pdf = await attachment(foreign, "PRIVATE_GROUP_TEXT_965");
    const found = await library.paper(pathOf(a));
    assert.deepEqual(found?.sameDoi, [pathOf(b)]);
    assert.deepEqual((await library.paper(pathOf(foreign)))?.sameDoi, []);
    const f = await serviceFixture(({ parts }) => {
      parts.library = library;
      parts.text = text;
    });
    const response = await f.send(pageRequest(pathOf(foreign), pdf.key));
    assert.equal(
      unavailable(response),
      unavailable(await f.send(pageRequest("UNKNOWN1", pdf.key))),
    );
    assert.notInclude(response.raw, "PRIVATE_GROUP");
    b.deleted = true;
    await b.saveTx();
    assert.deepEqual((await library.paper(pathOf(a)))?.sameDoi, []);
  });
});
