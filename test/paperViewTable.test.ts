import { assert } from "chai";
import { chartOf } from "../src/modules/paperData/chartModel";
import type { PaperNotices, Value } from "../src/modules/paperData/contract";
import type { DeskView } from "../src/modules/paperData/viewContract";
import {
  A,
  B,
  DATASET,
  SNAPSHOT,
  now,
  num,
  point,
  savePoint,
  submission,
  submit,
} from "./paperDataFixtures";
import {
  C,
  D,
  deskFixture,
  hidden,
  libraryPaper,
  power,
  sourcePlace,
} from "./paperDeskFixtures";
import {
  OPEN,
  byHand,
  cleanupViews,
  emptyDesk,
  endWindow,
  openView,
  staged,
  startWindow,
  until,
  type Page,
} from "./paperViewFixture";

const E = "users/7/items/HHHH8888";
/** A year as it can stand in a snapshot, and what counts. */
const YEARS: [number | null, number | null][] = [
  [2011, 2011],
  [null, null],
  [0, null],
  [-44, null],
  [2011.5, null],
  [1, 1],
  [9999, 9999],
  [10000, null],
  [2 ** 60, null],
];
const text = (words: string): Value => ({ kind: "text", text: words });

/** Datasets, table and footer (decisions 17, 18 and 20). */
describe("The view of the data: datasets and table", function () {
  this.timeout(60_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  /** The first dataset with these columns, and only paper A in it. */
  async function tableOf(fields: string[]) {
    const f = await deskFixture();
    await f.store.saveDataset(f.dataset, { ...DATASET, fields });
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
    return f;
  }

  it("lists the datasets with their counts, and opens one by mouse and by keys", async function () {
    const f = await deskFixture();
    f.papers.set(C, libraryPaper("Paper in both datasets", []));
    const other = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Fibres",
      fields: [hidden],
      // Its axis would be no column.
      chart: null,
    });
    const into = [{ of: C, body: { state: "in" as const, pdfs: [] } }];
    await f.store.setMembers(other, into);
    await f.store.setMembers(f.dataset, into);
    await submit(
      f.store,
      submission([point("333", "doubtful"), point("102", "clear")]),
    );
    const page = await openView(f.desk);
    const option = (object: string) =>
      page.datasets.find(({ dataset }) => dataset.dataset === object)!;
    const open = () =>
      page.datasets
        .filter((one) => one.getAttribute("aria-selected") === "true")
        .map(({ dataset }) => dataset.dataset);
    assert.deepEqual(
      page.datasets.map(({ dataset }) => dataset.dataset),
      f.desk.shown().datasets.map(({ object }) => object),
    );
    assert.include(page.words(option(f.dataset)), DATASET.name);
    assert.include(page.words(option(other)), "Fibres");
    assert.includeMembers(
      page.words(option(f.dataset)).match(/\d+/g)!.map(Number),
      [3, 2, 1],
      "papers, results, to be looked at",
    );
    assert.deepEqual(open(), [f.dataset]);

    page.press(option(other));
    await until(() => open()[0] === other, "the other one is open");
    await until(
      () => page.rows.length === 1 && page.rows[0].dataset.paper === C,
      "its papers are in the table",
    );
    const stop = [page.one('[role="listbox"]'), ...page.datasets].find(
      ({ tabIndex }) => tabIndex === 0,
    );
    assert.exists(stop, "the list can be reached with Tab");
    const up =
      page.datasets.indexOf(option(other)) >
      page.datasets.indexOf(option(f.dataset));
    page.key(up ? "ArrowUp" : "ArrowDown", stop!);
    page.key("Enter");
    await until(() => open()[0] === f.dataset, "the first one again, by keys");
    await until(() => page.objects.length === 2, "with its results");
    assert.lengthOf(open(), 1);
  });

  it("begins the first dataset with a name and the fields of the design", async function () {
    const desk = await emptyDesk();
    const page = await openView(desk);
    assert.isEmpty(page.datasets);
    const named = async (answer: "accept" | "cancel", name: string) => {
      page.press(page.act("new-dataset"));
      const input = await until(() => {
        const { activeElement } = page.document;
        return (
          activeElement?.matches('[data-input="dataset-name"]') && activeElement
        );
      }, "the name is asked for");
      page.type(input as HTMLElement, name);
      page.press(page.act(answer));
      await until(() => !page.acts(answer).length, "it is not asked any more");
      await page.drawn();
    };
    await named("cancel", "Not wanted");
    assert.isEmpty(desk.shown().datasets);
    await named("accept", "Waveguide lasers");
    await until(() => page.datasets.length === 1, "it is in the list");
    assert.include(page.words(page.datasets[0]), "Waveguide lasers");
    const [{ body }] = desk.shown().datasets;
    assert.equal(body.name, "Waveguide lasers");
    assert.deepEqual(body.fields, [
      "gain-medium",
      "operation-mode",
      "wavelength",
      "output-power",
      "slope-efficiency-incident",
      "slope-efficiency-absorbed",
      "slope-efficiency",
      "pulse-duration",
      "repetition-rate",
    ]);
  });

  it("draws the fields of the dataset that have a value, and names the others in the menu", async function () {
    const f = await tableOf([hidden, power, "wavelength"]);
    const first = await byHand(f.store, "one", { [power]: num("38", "mW") });
    const page = await openView(f.desk);
    assert.deepEqual(page.heads, [power]);
    assert.include(page.words(page.cell(first, power)), "38 mW");
    assert.isEmpty(page.all("[data-empty]"));
    page.press(page.act("columns"));
    const empty = await until(() => {
      const found = page.all("[data-empty]");
      return found.length > 0 && found;
    }, "the menu");
    assert.lengthOf(empty, 2);
    for (const [n, field] of [hidden, "wavelength"].entries())
      assert.include(
        page.told(empty[n]),
        f.desk.shown().fields[field].name,
        "in the order of the fields",
      );
    assert.deepEqual(page.heads, [power]);
    await byHand(f.store, "two", { [hidden]: text("Nd:YAG") });
    await until(() => page.heads.length === 2, "it has a value now");
    assert.deepEqual(page.heads, [hidden, power], "in the order of the fields");
  });

  it("shows author and year of a paper as Zotero gives them now, and its mark stands at that year", async function () {
    const f = await tableOf([power]);
    const object = await byHand(f.store, "one", { [power]: num("38", "mW") });
    const page = await openView(f.desk);
    /** What the chart says of the same rows and papers that the table shows. */
    const placed = () => {
      const { rows, papers } = f.displayed();
      const { fields } = f.desk.shown();
      const stored = rows.map(({ row }) => row);
      assert.deepEqual(
        stored.map((row) => [row.object, row.snapshot.year]),
        [[object, SNAPSHOT.year]],
        "the result keeps the year in which it was stored",
      );
      const chart = { ...DATASET.chart, x: "year" };
      const { marks, notDrawn } = chartOf(stored, chart, fields, papers);
      return [
        ...marks.map(({ x: { extent } }) =>
          extent.kind === "point" ? extent.at : extent.kind,
        ),
        ...notDrawn.map(({ reason }) => reason),
      ];
    };
    const said = () => page.words(page.row(object));
    assert.include(said(), SNAPSHOT.firstAuthor);
    assert.include(said(), String(SNAPSHOT.year));
    assert.deepEqual(placed(), [SNAPSHOT.year]);

    // Zotero is asked again when a membership has changed.
    for (const [firstAuthor, year, added] of [
      ["Corrected", 2011, C],
      ["Undated", null, D],
    ] as const) {
      const paper = libraryPaper("Live title A");
      const snapshot = { ...paper.snapshot, firstAuthor, year };
      f.papers.set(A, { ...paper, snapshot });
      await f.store.setMembers(f.dataset, [
        { of: added, body: { state: "in" } },
      ]);
      await until(() => said().includes(firstAuthor), "the author of now");
      await page.drawn();
      assert.notInclude(said(), SNAPSHOT.firstAuthor);
      assert.notInclude(said(), String(SNAPSHOT.year));
      if (year !== null) assert.include(said(), String(year));
      else assert.notMatch(said(), /\b(?:19|20)\d\d\b/, "no year at all");
      assert.deepEqual(placed(), [year ?? "no-year"]);
    }
  });

  it("writes every kind of year as one list says, and places the mark by the same list", async function () {
    // The year of the result, that of Zotero (undefined: it has not answered), what counts.
    const cases: [number | null, number | null | undefined, number | null][] = [
      ...YEARS.map(([year, counts]): (typeof cases)[number] => [
        2008,
        year,
        counts,
      ]),
      ...YEARS.map(([year, counts]): (typeof cases)[number] => [
        year,
        undefined,
        counts,
      ]),
    ];
    const f = await tableOf([power]);
    const unavailable = new Set<string>();
    const metadata = f.partsForDesk.library.paper;
    f.partsForDesk.library.paper = (path) =>
      unavailable.has(path) ? Promise.resolve(null) : metadata(path);
    const drawn: { object: string; counts: number | null; label: string }[] =
      [];
    for (const [index, [stored, live, counts]] of cases.entries()) {
      const paper =
        "users/7/items/YEAR22" + "23456789"[index >> 3] + (2 + (index & 7));
      const known = libraryPaper("Paper " + index);
      const snapshot = { ...known.snapshot, firstAuthor: "Smith" };
      f.papers.set(paper, {
        ...known,
        snapshot: { ...snapshot, year: live ?? null },
      });
      if (live === undefined) unavailable.add(paper);
      const before = await f.store.paper(paper);
      const answer = await f.store.saveResult({
        paper,
        state: before.state,
        snapshot: { ...snapshot, year: stored },
        object: null,
        point: {
          name: "one",
          why: "other",
          values: { [power]: { value: num("38", "mW"), place: null } },
        },
      });
      assert.equal(answer.kind, "saved");
      const { rows } = await f.store.paper(paper);
      await f.store.setMembers(f.dataset, [
        { of: paper, body: { state: "in" } },
      ]);
      drawn.push({
        object: rows[0].object,
        counts,
        label: `result ${stored}, Zotero ${live}`,
      });
    }
    const page = await openView(f.desk);
    await f.desk.settled();
    await page.drawn();
    const { rows, papers } = f.displayed();
    const view = chartOf(
      rows.map(({ row }) => row),
      { ...DATASET.chart, x: "year" },
      f.desk.shown().fields,
      papers,
    );
    for (const { object, counts, label } of drawn) {
      const [, cell] = (page.row(object) as HTMLTableRowElement).cells;
      assert.equal(
        cell.firstChild!.textContent,
        counts === null ? "Smith" : "Smith " + counts,
        "table: " + label,
      );
      const mark = view.marks.find((one) => one.object === object);
      assert.deepEqual(
        mark?.x.extent ??
          view.notDrawn.find((one) => one.object === object)?.reason,
        counts === null
          ? "no-year"
          : { kind: "point", at: counts, about: false },
        "chart: " + label,
      );
    }
  });

  it("sorts first upwards, then downwards, numbers in the base unit, texts by their letters, what has none last", async function () {
    const f = await tableOf([power, hidden]);
    // Neither the bare numbers nor the order of entry give this order or its reverse.
    const middle = await byHand(f.store, "a", {
      [power]: num("0.1", "W"),
      [hidden]: text("Yb:YAG"),
    });
    const least = await byHand(f.store, "b", {
      [power]: num("90000", "uW"),
      [hidden]: text("Nd:YAG"),
    });
    const most = await byHand(f.store, "c", {
      [power]: num("150", "mW"),
      [hidden]: text("Er:glass"),
    });
    const without = await byHand(f.store, "d", { wavelength: num("1", "um") });
    const page = await openView(f.desk);
    for (const [field, by, order] of [
      [power, "mouse", [least, middle, most]],
      [power, "keys", [most, middle, least]],
      [hidden, "keys", [most, least, middle]],
      [hidden, "mouse", [middle, least, most]],
    ] as const) {
      const before = page.objects.join();
      page.use(page.head(field), by);
      await until(() => page.objects.join() !== before, "another order");
      assert.deepEqual(page.objects, [...order, without], `${field} by ${by}`);
    }
  });

  it("gives every state and every doubtful value a sign and a word", async function () {
    const f = await tableOf([power, hidden]);
    const page = await openView(f.desk);
    const [doubtful, clear, checked] = (
      await submit(
        f.store,
        submission([
          {
            ...point("333", "doubtful"),
            values: {
              ...point("333").values,
              [hidden]: { value: text("Nd:YAG"), place: sourcePlace },
            },
          },
          point("102", "clear"),
          point("38", "checked"),
        ]),
      )
    ).readings.map(({ object }) => object);
    assert.deepEqual(await f.desk.check(await f.openCard(checked)), {
      kind: "saved",
    });
    f.desk.openCard(null);
    await until(
      () => page.objects.length === 3 && page.stateOf(page.row(checked)),
      "the results are drawn",
    );
    await page.drawn();
    const states = [doubtful, clear, checked].map((object) => {
      const row = page.row(object) as HTMLTableRowElement;
      return {
        state: page.stateOf(row),
        word: page.words(row.cells[0]),
        sign: page.signs(row.cells[0]),
      };
    });
    assert.deepEqual(
      states.map(({ state }) => state),
      ["doubtful", "not-checked", "checked"],
    );
    for (const name of ["word", "sign"] as const) {
      const found = states.map((one) => one[name]);
      assert.notInclude(found, "", name);
      assert.lengthOf([...new Set(found)], 3, `${name}: ${found.join(" | ")}`);
    }
    // The doubt is about the power; the other value of the row has none.
    const inDoubt = page.cell(doubtful, power);
    assert.notEqual(page.signs(inDoubt), page.signs(page.cell(clear, power)));
    assert.equal(
      page.signs(page.cell(doubtful, hidden)),
      page.signs(page.cell(clear, power)),
    );
    assert.match(
      page.told(inDoubt).replace("333 mW", ""),
      /\p{L}{3}/u,
      "a word for the sign",
    );
  });

  it("hides a gone paper and distinguishes papers to read, without a result and with a duplicate", async function () {
    const f = await deskFixture();
    // One title and one author, so that what differs is said of the state.
    const same = () => libraryPaper(SNAPSHOT.title);
    for (const paper of [A, B, C, D, E]) f.papers.set(paper, same());
    await f.store.setMembers(
      f.dataset,
      [C, D, E].map((of) => ({ of, body: { state: "in" } })),
    );
    await submit(f.store);
    for (const paper of [C, D])
      await submit(f.store, submission([], "none", paper), {
        ...now(),
        pages: [],
      });
    const page = await openView(f.desk);
    const say = (paper: string) => page.told(page.paperRow(paper));
    assert.lengthOf(page.objects, 1);
    assert.lengthOf(page.rows, 5);
    assert.deepEqual(
      [B, C, D, E].map((paper) => page.stateOf(page.paperRow(paper))),
      ["to-read", "nothing", "nothing", "to-read"],
    );
    assert.equal(say(D), say(C));
    assert.equal(say(E), say(B));
    assert.notEqual(say(B), say(C), "to be read, and without a result");

    f.papers.delete(D);
    f.papers.set(E, { ...same(), sameDoi: [A] });
    const added = "users/7/items/JJJJ9999";
    f.papers.set(added, same());
    // Zotero is asked again when a membership has changed.
    await f.store.setMembers(f.dataset, [{ of: added, body: { state: "in" } }]);
    await until(
      () => page.rows.some((row) => row.dataset.paper === added),
      "the new paper",
    );
    await page.drawn();
    assert.isFalse(
      page.rows.some((row) => row.dataset.paper === D),
      "gone from Zotero",
    );
    assert.notEqual(say(E), say(B), "a duplicate");
    assert.include(
      page.words(page.paperRow(E)),
      "These items have the same DOI. Merge them in Zotero, do not delete any. The items listed below hold data.",
    );

    const nothing = f.displayed().toLookAt.find(({ paper }) => paper === C)!;
    await f.desk.dismiss([nothing.nothing!.entry]);
    await until(
      () => page.stateOf(page.paperRow(C)) === "none-left",
      "nothing is left of it",
    );
    assert.notEqual(say(C), say(B), "read before, and not to be read");

    assert.isEmpty(page.acts("other-paper", page.paperRow(B)));
    page.press(page.act("other-paper", page.paperRow(E)));
    await until(
      () =>
        page.card?.dataset.paper === A &&
        page.card.dataset.object === page.objects[0],
      "the other paper's first result",
    );
    page.key("Escape");
    await until(() => !page.card, "the result card closes");
    await f.store.setMembers(f.dataset, [{ of: A, body: { state: "out" } }]);
    await page.drawn();
    assert.isEmpty(page.acts("other-paper", page.paperRow(E)));
  });

  it("says at the row that something of a paper is locked", async function () {
    const lockedRowsOfA = (page: Page) =>
      page.rows.filter(
        (row) =>
          row.dataset.paper === A &&
          (row.dataset.state === "locked" ||
            row.querySelector('[data-state="locked"]')),
      );
    const open = await deskFixture();
    await savePoint(open.store);
    assert.isEmpty(lockedRowsOfA(await openView(open.desk)));
    const locked = await deskFixture({ locked: true });
    const page = await openView(locked.desk);
    const lockedRows = lockedRowsOfA(page);
    assert.isNotEmpty(lockedRows);
    assert.match(page.words(lockedRows[0]), /\p{L}/u);
  });

  it("focuses the other paper's row when it has no result", async function () {
    const f = await deskFixture();
    const stage = staged(f.desk);
    stage.show((view) =>
      view.open
        ? {
            ...view,
            open: {
              ...view.open,
              papers: view.open.papers.map((paper) =>
                paper.paper === A
                  ? { ...paper, twins: { papers: [B], duplicate: true } }
                  : paper,
              ),
            },
          }
        : view,
    );
    const page = await openView(stage.desk);
    page.key("Enter", page.act("other-paper", page.paperRow(A)));
    assert.strictEqual(page.document.activeElement, page.paperRow(B));
    assert.isNull(page.card);
  });

  it("counts the results by state at the foot, and says what the service does and what the opening had to do", async function () {
    const f = await deskFixture();
    await byHand(f.store, "checked", { [power]: num("38", "mW") }, B);
    await submit(
      f.store,
      submission([
        ...["333", "444", "555"].map((number) => point(number, number)),
        ...["102", "38"].map((number) => point(number, number)),
      ]),
    );
    // A desk of the test: neither a port in use nor a repaired store belongs here.
    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    const foot = () => page.words(page.one(OPEN.footer, page.view.element));
    assert.includeMembers(
      foot().match(/\d+/g)!.map(Number),
      [1, 2, 3],
      "checked, not checked, doubtful",
    );
    type Running = Extract<DeskView["part"], { state: "running" }>;
    const say = async (change: Partial<Running>) => {
      stage.show((view) => ({
        ...view,
        part: { ...(view.part as Running), ...change },
      }));
      await page.drawn();
      return foot();
    };
    const { notices } = f.desk.shown().part as Running;
    const had = (change: Partial<PaperNotices>) =>
      say({ notices: { ...notices, ...change } });
    const said = [
      await say({}),
      await say({ service: { state: "running", port: 23127 } }),
      await say({ service: { state: "stopped", reason: "port-in-use" } }),
      await say({ service: { state: "stopped", reason: "failed" } }),
      await had({ actsWrittenAgain: 7 }),
      await had({ databaseSetAside: "papers-1.sqlite" }),
      await had({ lastAct: "unfinished" }),
      await had({ lastAct: "may-be-lost" }),
      await had({ notUnderstood: 8 }),
    ];
    assert.lengthOf([...new Set(said)], said.length, said.join("\n"));
  });
});
