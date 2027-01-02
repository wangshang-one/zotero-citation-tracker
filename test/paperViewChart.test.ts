import { assert } from "chai";
import { config } from "../package.json";
import {
  drawFigure as figureOf,
  figureFile as fileOfFigure,
} from "../src/modules/paperData/chartFigure";
import {
  chartOf,
  firstChart,
  valueOf,
} from "../src/modules/paperData/chartModel";
import type {
  DatasetBody,
  Doubt,
  Value,
} from "../src/modules/paperData/contract";
import {
  choiceText,
  fieldName,
  words as messageOf,
} from "../src/modules/paperData/dataViewDom";
import type { ZoteroPaper } from "../src/modules/paperData/serviceContract";
import {
  showComputed as textOfComputed,
  showValue,
} from "../src/modules/paperData/typedValue";
import { unitsOf as unitsOfQuantity } from "../src/modules/paperData/values";
import type {
  Chart,
  ChartView,
  DataDesk,
  DeskAnswer,
  DeskView,
  DrawFigure,
  Figure,
  FigureFile,
  FigureOutput,
  FigurePicture,
  ShowComputed,
  UnitsOf,
} from "../src/modules/paperData/viewContract";
import { figurePicture as pictureOfFigure } from "../src/modules/paperData/zoteroFigure";
import {
  checkPicture,
  choice,
  pixelsOf,
  treeOf,
  type Spot,
} from "./paperChartFixtures";
import {
  A,
  B,
  DATASET,
  PDF,
  PDF2,
  SNAPSHOT,
  now,
  num,
  point,
  submission,
  submit,
} from "./paperDataFixtures";
import {
  C,
  deskFixture,
  hidden as medium,
  libraryPaper,
  power,
  sourcePlace,
} from "./paperDeskFixtures";
import {
  OPEN,
  byHand,
  cleanupViews,
  endWindow,
  openView,
  plain,
  staged,
  startWindow,
  until,
  type Page,
} from "./paperViewFixture";

import { checkSurfaceContrast } from "./surfaceContrast";
import {
  checkPaint,
  gutter,
  hasMaterial,
  stableTransmission,
} from "./surfacePixels";

const drawFigure: DrawFigure = figureOf;
const figureFile: FigureFile = fileOfFigure;
const figurePicture: FigurePicture = pictureOfFigure;
const showComputed: ShowComputed = textOfComputed;
const unitsOf: UnitsOf = unitsOfQuantity;

const energy = "pulse-energy";
const rate = "repetition-rate";
const wavelength = "wavelength";
const efficiency = "slope-efficiency-incident";
const mode = "operation-mode";
const absorbed = "absorbed-pump-power";
const optical = "optical-efficiency-absorbed";
const STATES = ["checked", "not-checked", "doubtful"] as const;

type Desk = Awaited<ReturnType<typeof deskFixture>>;
type Values = Record<string, Value>;
const text = (said: string): Value => ({ kind: "text", text: said });
const chartWith = (more: Partial<Chart> = {}): Chart => ({
  ...{ x: "year", y: power, unit: "W", group: null },
  scale: "linear",
  ...more,
});
/** Wavelength from 1000 to 2000 nm, efficiency from 0 to 100%: the ends that BOUNDS gives. */
const PLANE = chartWith({ x: wavelength, y: efficiency, unit: "%" });
const spot = (nm: number, percent: number): Values => ({
  [wavelength]: num(String(nm), "nm"),
  [efficiency]: num(String(percent), "%"),
});
const BOUNDS: [string, Values][] = [
  ["low", spot(1050, 5)],
  ["high", spot(1950, 95)],
];
/** Where these numbers lie on such axes, by the frame of the design. */
const place = (nm: number, percent: number): Spot => ({
  x: 86 + (nm - 1000) * 0.872,
  y: 634 - percent * 6.14,
});

const LANGUAGES = ["en-US", "zh-CN"] as const;
/** Some work while the window speaks this language, whatever Zotero speaks. */
async function inLanguage(
  language: (typeof LANGUAGES)[number],
  work: () => Promise<void>,
) {
  const { data } = (
    globalThis as unknown as {
      addon: { data: { locale?: { current: Localization } } };
    }
  ).addon;
  const { locale } = data;
  data.locale = {
    current: new Localization(
      [`${config.addonRef}-addon.ftl`],
      true,
      undefined,
      [language],
    ),
  };
  try {
    await work();
  } finally {
    data.locale = locale;
  }
}

/** The dataset with paper A alone and these results, which are checked, in this order. */
async function chartDesk(
  points: [string, Values][],
  more: Partial<DatasetBody> = {},
) {
  const f = await deskFixture();
  const body: DatasetBody = { ...DATASET, ...more };
  await f.store.saveDataset(f.dataset, body);
  await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
  const objects: Record<string, string> = {};
  for (const [name, values] of points)
    objects[name] = await byHand(f.store, name, values);
  return { ...f, body, objects };
}
const onPlane = (points: [string, Values][]) =>
  chartDesk([...BOUNDS, ...points], {
    fields: [wavelength, efficiency],
    chart: PLANE,
  });
async function openChart(desk: DataDesk, output?: FigureOutput) {
  const page = await openView(desk, undefined, output);
  await page.toChart();
  return page;
}
/**
 * A result whose efficiency is computed: 102 mW stands on the first page of one PDF of the paper,
 * 210 mW on the second page of the other. `current`: the pages of both.
 */
async function sourcesInTwoPdfs() {
  const f = await deskFixture();
  f.papers.set(A, libraryPaper("Live title A", [PDF.key, PDF2.key]));
  f.hashes.set(PDF2.key, PDF2.md5);
  await f.store.saveDataset(f.dataset, {
    ...DATASET,
    fields: [optical],
    extract: [power, absorbed],
    chart: null,
  });
  await f.store.setMembers(f.dataset, [{ of: A, body: { state: "in" } }]);
  const current = now();
  current.pdfs.push(PDF2);
  const paragraph = (said: string) => ({
    type: "paragraph" as const,
    text: said,
  });
  current.pages.push({
    pdf: PDF2,
    pages: [
      { label: "S1", blocks: [paragraph("Supplement.")] },
      { label: "S2", blocks: [paragraph("Absorbed pump power: 210 mW.")] },
    ],
    given: [true, true],
  });
  const draft = point("102", "one");
  draft.values[absorbed] = {
    value: num("210", "mW"),
    place: { pdf: PDF2, page: 1, label: "S2", source: "text" },
  };
  const { readings } = await submit(f.store, submission([draft]), current);
  await f.settled();
  return { f, object: readings[0].object, current };
}
/** Other values for a result, or its removal, as the user would save it; a new entry. */
async function change(f: Desk, object: string, values: Values | "removed") {
  const view = await f.store.paper(A);
  const { point: before } = view.rows.find((row) => row.object === object)!;
  const answer = await f.store.saveResult({
    paper: A,
    state: view.state,
    snapshot: SNAPSHOT,
    object,
    point:
      values === "removed"
        ? values
        : {
            ...before,
            values: {
              ...before.values,
              ...Object.fromEntries(
                Object.entries(values).map(([field, value]) => [
                  field,
                  { value, place: null },
                ]),
              ),
            },
          },
  });
  assert.equal(answer.kind, "saved");
}
type Snapshot = Partial<ZoteroPaper["snapshot"]>;
/** Zotero says this of paper A from now on, and the desk has asked it; no result has changed. */
async function zoteroSays(f: Desk, snapshot: Snapshot) {
  const entries = () => f.displayed().rows.map(({ row }) => row.entry);
  const before = entries();
  const live = libraryPaper("Live title A");
  f.papers.set(A, { ...live, snapshot: { ...live.snapshot, ...snapshot } });
  // The desk asks for every paper again when one has come into the dataset or left it.
  const inside = f.displayed().papers.some(({ paper }) => paper === C);
  await f.store.setMembers(f.dataset, [
    {
      of: C,
      body: inside ? { state: "out" as const } : { state: "in" as const },
    },
  ]);
  await f.desk.settled();
  const shown = f.displayed().papers.find(({ paper }) => paper === A)!;
  assert.include(shown.snapshot!, snapshot, "the desk has the answer");
  assert.deepEqual(entries(), before);
}
/** What Zotero says one after the other, and whether author or year are others than before. */
const ANSWERS: [Snapshot, boolean][] = [
  [{ year: 2019 }, true],
  [{ year: 2019 }, false],
  [{ year: null }, true],
  [{ year: null }, false],
  [{ year: null, firstAuthor: "Corrected" }, true],
  [{ year: null, firstAuthor: "Corrected" }, false],
];

/** What the chart has to say of what a desk shows. */
function chartNow(view: DeskView): ChartView {
  const { body, rows, papers } = view.open!;
  return chartOf(
    rows.map(({ row }) => row),
    body.chart ?? firstChart(body, view.fields)!,
    view.fields,
    papers,
  );
}
const figureNow = (page: Page, desk: DataDesk): Figure =>
  drawFigure(page.document, chartNow(desk.shown()), desk.shown().fields);
/** Where each result lies; `paperChartFigure.test.ts` shows that these places are right. */
const placesNow = (page: Page, desk: DataDesk) =>
  new Map(figureNow(page, desk).marks.map(({ object, at }) => [object, at]));
function checkFigure(page: Page, desk: DataDesk, label = "the figure") {
  assert.isNotNull(page.figure, label);
  assert.deepEqual(
    treeOf(page.figure!),
    treeOf(figureNow(page, desk).svg),
    label,
  );
}

const bare = (said: string) => plain(said).replace(/\s+/g, "");
const message = (key: string, args?: Record<string, string | number>) =>
  plain(messageOf(key, args));
/** A text says something, however it is divided into elements. */
const says = (said: string, part: string, label?: string) =>
  assert.include(bare(said), bare(part), label);
const saysNot = (said: string, part: string, label?: string) =>
  assert.notInclude(bare(said), bare(part), label);
/** A message stands in a part as a whole, and not as a piece of a longer one. */
const tells = (page: Page, root: Element, key: string): boolean =>
  page.pieces(root).includes(message(key)) ||
  [...root.querySelectorAll("*")].some(
    (one) => page.seen(one) && plain(one.textContent ?? "") === message(key),
  );
const footTells = (page: Page, key: string) =>
  tells(page, page.one(OPEN.footer, page.view.element), key);
const times = (said: string, part: string) =>
  bare(said).split(bare(part)).length - 1;
/** Neither a word nor a sign of the state of a result. */
function noState(page: Page, said: string) {
  for (const state of STATES)
    assert.notInclude(
      said.toLowerCase(),
      message(`state-${state}`).toLowerCase(),
    );
  assert.notMatch(said, /[✓○⚠◇]/u);
  assert.notMatch(page.chart.outerHTML, /doubtful|not-checked|data-state/);
}
/** The computed value of a result as table, card and pointer have to write it. */
function computedText(desk: DataDesk, object: string, field: string) {
  const { fields, open } = desk.shown();
  const { row } = open!.rows.find((one) => one.row.object === object)!;
  const { computed } = valueOf(row, field, fields);
  assert.isNotNull(computed);
  return showComputed(computed!, fields[field]);
}

/** The one stop of the Tab key in the chart. */
function stopOf(page: Page): HTMLElement {
  const found = [
    page.chart,
    ...page.chart.querySelectorAll<HTMLElement>("*"),
  ].filter((one) => one.tabIndex >= 0);
  assert.lengthOf(found, 1, "one stop of the Tab key");
  return found[0];
}
/**
 * What a screen reader gets of the mark that has the focus, from the option to which the chart
 * leads it and from the chart itself: its name (or else what stands in it), all texts, and what
 * other attributes say, as `aria-invalid` would. The ids in them can change with every drawing.
 */
function spokenOf(page: Page) {
  const { chart } = page;
  assert.strictEqual(stopOf(page), chart);
  assert.strictEqual(page.document.activeElement, chart, "it has the focus");
  assert.equal(chart.getAttribute("role"), "listbox");
  const [text, ...more] = page.referred(chart, ["aria-activedescendant"]);
  assert.strictEqual(text, page.one(".data-chart-text"), "it leads there");
  assert.isEmpty(more);
  assert.equal(text.getAttribute("role"), "option");
  assert.isTrue(chart.contains(text), "the option is one of the list");
  assert.isNull(text.closest('[aria-hidden="true"], [inert]'), "it is told");
  const name = page.nameOf(text) || page.spokenText(text);
  const attributes = [text, chart].map((one) =>
    Array.from(one.attributes)
      .filter(
        ({ name }) =>
          /^aria-/.test(name) &&
          !/-(?:labelledby|describedby|details|activedescendant|controls|owns)$/.test(
            name,
          ),
      )
      .map(({ name, value }) => `${name}=${plain(value)}`)
      .sort(),
  );
  return {
    name,
    texts: [
      name,
      ...page.descriptionOf(text),
      page.nameOf(chart),
      ...page.descriptionOf(chart),
    ],
    attributes,
  };
}
const listed = (page: Page) =>
  page.all('.data-chart-choice [data-act="open-mark"]');
const objectsOf = (buttons: HTMLElement[]) =>
  buttons.map(({ dataset }) => dataset.object!);
async function closeCard(page: Page) {
  page.key("Escape");
  await until(() => !page.card, "the card closes");
  await page.frames();
}
/** The sheet of the notes; it may be open. */
async function openNotes(page: Page): Promise<HTMLElement> {
  if (!page.all(".data-chart-notes").length)
    page.press(page.act("chart-notes"));
  return until(() => page.all(".data-chart-notes")[0], "the notes");
}
/** The reasons in the notes, each with the results to which it leads. */
const reasonsIn = (page: Page, notes: HTMLElement) =>
  page
    .all("[data-reason]", notes)
    .map((section) => [
      section.dataset.reason,
      ...objectsOf(page.acts("open-result", section)),
    ]);
/** The numbers in the notes: about x, about y, computed x, computed y; 0 where none stands. */
const countsIn = (page: Page) =>
  ["about-x", "about-y", "computed-x", "computed-y"].map((name) => {
    const [found] = page.all(`[data-count="${name}"]`);
    return found ? Number(/\d+/.exec(page.words(found))![0]) : 0;
  });
/** From the contradictions in the notes to where they are settled, those of paper A. */
async function toLook(page: Page, notes: HTMLElement) {
  const section = page.one('[data-reason="conflict"]', notes);
  assert.match(page.words(section), /\b1\b/);
  page.press(page.act("show-look", section));
  await until(() => !page.all(".data-chart-bar").length, "not the chart");
  await page.drawn();
  assert.equal(page.act("show-look").getAttribute("aria-pressed"), "true");
  assert.isEmpty(page.all(".data-chart-notes"));
  assert.isNotEmpty(
    page.beside(`[data-paper="${A}"]`),
    "the paper with the contradiction",
  );
}

const BY = ["a press", "Enter", "the list"] as const;
/**
 * A way to the card of the result "one", by default at 1500 nm and 50%, up to the last step and
 * that step alone. For the list another one lies at its place; for the keys it is the second in
 * the chart.
 */
function wayTo(
  page: Page,
  one: string,
  by: (typeof BY)[number],
  at = place(1500, 50),
) {
  return {
    async reach() {
      if (by === "Enter") {
        page.key("Home", stopOf(page));
        await page.frames();
        page.key("ArrowRight");
      } else if (by === "the list") {
        page.pressAtPlace(at);
        await until(() => listed(page).length === 2, "the list");
      }
      await page.frames();
    },
    open() {
      if (by === "Enter") page.key("Enter");
      else if (by === "a press") page.pressAtPlace(at);
      else
        page.press(listed(page).find(({ dataset }) => dataset.object === one)!);
    },
  };
}
const oneAndBeside = (by: (typeof BY)[number]): [string, Values][] => [
  ["one", spot(1500, 50)],
  ["beside", by === "the list" ? spot(1500, 50) : spot(1700, 50)],
];

function hold() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
/** Lets a desk of the test say nothing of its changes as long as `quiet` is set. */
function hush(f: Desk, stage: ReturnType<typeof staged>) {
  const said = { quiet: false };
  stage.acts.watch = (listener) =>
    f.desk.watch(() => {
      if (!said.quiet) listener();
    });
  return said;
}
/** A desk that opens a card only when the test lets it, as one that has to read first. */
function slowDesk(f: Desk) {
  const stage = staged(f.desk);
  const said = hush(f, stage);
  let opening = hold();
  let released = false;
  let target: Parameters<DataDesk["openCard"]>[0] = null;
  stage.acts.openCard = (asked) => {
    target = asked;
    if (released || !asked) f.desk.openCard(asked);
  };
  stage.acts.settled = async () => {
    if (target) await opening.promise;
    await f.desk.settled();
  };
  return {
    desk: stage.desk,
    said,
    asked: () => target?.object ?? null,
    async release() {
      released = true;
      if (target) f.desk.openCard(target);
      opening.release();
      await f.desk.settled();
    },
    /** The next card waits again. */
    again() {
      opening = hold();
      released = false;
      target = null;
    },
  };
}
/** A desk that says nothing of its changes as long as `quiet` is set. */
function quietDesk(f: Desk) {
  const stage = staged(f.desk);
  return { ...stage, said: hush(f, stage) };
}
/**
 * Every card that is there, from now on, when the work that changed the page has ended, and so
 * every one that the window can have painted. One that is taken out in the same work is not seen
 * here, by the user neither. `which`: only those of which this holds.
 */
function cardsDrawn(
  page: Page,
  which: (card: HTMLElement) => boolean = () => true,
) {
  const seen: (string | undefined)[] = [];
  const observer = new page.win.MutationObserver(() => {
    const { card } = page;
    if (card && which(card)) seen.push(card.dataset.object);
  });
  observer.observe(page.view.element, {
    childList: true,
    subtree: true,
    // Also one that was there and is only let be seen.
    attributes: true,
  });
  return { seen, end: () => observer.disconnect() };
}

type Kept = { name: string | null; kind: string; bytes: Uint8Array };
/** What `save` answers; null: the user has chosen no place. */
type Saved = Awaited<ReturnType<FigureOutput["save"]>>;
const SAVED: NonNullable<Saved> = {
  name: "Yb lasers.svg",
  asChosen: true,
  whole: true,
};
/** The way out of the window as the test has it; `answer` says how it ends. */
function outputOf() {
  const out = {
    kept: [] as Kept[],
    answer: async (): Promise<Saved> => SAVED,
    save(name: string, kind: "svg" | "png", bytes: Uint8Array) {
      out.kept.push({ name, kind, bytes: bytes.slice() });
      return out.answer();
    },
    async copy(png: Uint8Array) {
      out.kept.push({ name: null, kind: "copy", bytes: png.slice() });
      await out.answer();
    },
  };
  return out;
}
const KINDS = ["svg", "png", "copy"] as const;
/** Each way out, and when the desk gets something newer: just before the press or just after it. */
const PRESSES = KINDS.flatMap((kind) =>
  (["after", "before"] as const).map((moment) => [kind, moment] as const),
);
/** The button for one way out; the sheet may be open from the one before. */
function exportButton(page: Page, kind: (typeof KINDS)[number]) {
  if (!page.acts(`export-${kind}`).length) page.press(page.act("export"));
  return until(() => page.acts(`export-${kind}`)[0], kind);
}
const pressExport = async (page: Page, kind: (typeof KINDS)[number]) =>
  page.press(await exportButton(page, kind));
type Ending = "succeeds" | "fails" | "is cancelled" | NonNullable<Saved>;
/** Starts an export that has gone out and ends when, and as, the test says. */
async function startExport(
  page: Page,
  out: ReturnType<typeof outputOf>,
  kind: (typeof KINDS)[number],
) {
  let end!: (how: Ending) => void;
  const ended = new Promise<Saved>((resolve, reject) => {
    end = (how) => {
      if (how === "fails") reject(new Error("no room on the disk"));
      else if (how === "succeeds") resolve(SAVED);
      else resolve(how === "is cancelled" ? null : how);
    };
  });
  out.answer = () => ended;
  const count = out.kept.length;
  await pressExport(page, kind);
  await until(() => out.kept.length > count, `${kind} goes out`);
  await page.frames();
  return end;
}
/**
 * What the footer says of exports, read from its text from the beginning to the end: every end in
 * the order in which it stands there, and as often, with the name of the file that it gives.
 */
function endsTold(page: Page): string[] {
  // The text of an unfinished file begins as that of one that is not saved: the longer one first.
  const known = [
    ...["unfinished", "not-saved", "saved-as", "saved"],
    ...["not-copied", "copied"],
  ].map((end) => {
    const text = message(`figure-${end}`, { file: "FILE" })
      .replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
      .replace("FILE", "(.+?)");
    return { end, text: new RegExp(`^${text}`, "u") };
  });
  const told: string[] = [];
  let rest = page.foot;
  while (rest) {
    let length = 1;
    for (const { end, text } of known) {
      const found = text.exec(rest);
      if (!found) continue;
      told.push(found[1] ? `${end} ${found[1]}` : end);
      length = found[0].length;
      break;
    }
    rest = rest.slice(length);
  }
  return told;
}
/**
 * All that only waits for promises that are kept has run; the window has drawn nothing, because
 * between such turns it cannot. So one export has ended for the view before the next one does.
 */
async function noFrame() {
  for (let n = 0; n < 50; n++) await Promise.resolve();
}
/** The footer comes to say these ends, in this order and no other, and goes on saying them. */
async function untilTold(page: Page, ends: string[], label: string) {
  const said = () => endsTold(page).join(" | ");
  const expected = ends.join(" | ");
  await until(() => said() === expected, `${label}: the foot says ${expected}`);
  await page.frames();
  assert.equal(said(), expected, label);
}
interface Scene {
  f: Awaited<ReturnType<typeof onPlane>>;
  stage: ReturnType<typeof staged>;
  page: Page;
}
/** Opens the card of "one", which lies alone at 1500 nm and 50%. */
async function cardOfOne({ f, page }: Scene) {
  page.pressAtPlace(place(1500, 50));
  const card = await page.cardOf(f.objects.one);
  await page.drawn();
  return card;
}
/** "Check" on the card of "one"; the desk answers when the test lets it. */
const checked =
  (answer: () => Promise<DeskAnswer>) =>
  async (scene: Scene): Promise<() => void> => {
    const asked = hold();
    scene.stage.acts.check = async () => {
      await asked.promise;
      return answer();
    };
    await cardOfOne(scene);
    scene.page.press(scene.page.act("check", scene.page.card!));
    await scene.page.frames();
    return asked.release;
  };
/** The window goes on seeing the desk as it is now, whatever happens. Gives the way back. */
function freeze({ f, stage }: Scene): () => void {
  const now = f.desk.shown();
  stage.show(() => now);
  return () => stage.show((view) => view);
}
async function removeOne({ f, page }: Scene) {
  await change(f, f.objects.one, "removed");
  await f.desk.settled();
  await page.frames();
}
/**
 * What else the footer can say, its message, and the way to it. All that the user has to do for it
 * and that can take ends away, as the opening of a card, is done before the end of the export
 * comes. What it gives brings the message at once: nothing is waited for but kept promises and the
 * next drawing.
 */
const OTHERS: [string, string, (scene: Scene) => Promise<() => void>][] = [
  [
    "an act that was done",
    "answer-saved",
    checked(async () => ({ kind: "saved" })),
  ],
  [
    "an act that was refused",
    "answer-changed",
    checked(async () => ({ kind: "changed" })),
  ],
  [
    "an act that failed",
    "action-unavailable",
    checked(async () => {
      throw new Error("The desk of the test fails");
    }),
  ],
  [
    "a mark that is gone at the press",
    "chart-gone",
    async (scene) => {
      const goOn = freeze(scene);
      await removeOne(scene);
      return () => {
        // The desk knows it, and the window has not drawn it yet. No card opens.
        goOn();
        scene.page.pressAtPlace(place(1500, 50));
      };
    },
  ],
  [
    "a mark that is gone while its card opens",
    "chart-gone",
    async (scene) => {
      const goOn = freeze(scene);
      scene.page.pressAtPlace(place(1500, 50));
      await removeOne(scene);
      assert.isNull(scene.page.card, "it has not come yet");
      return goOn;
    },
  ],
  [
    "a notice of the card",
    "take-fields-unavailable",
    async (scene) => {
      const { f, stage, page } = scene;
      const later = submission([point("38", "Another run")], "later");
      assert.isTrue((await submit(f.store, later)).waits);
      await f.settled();
      stage.acts.takeFields = () => false;
      await cardOfOne(scene);
      return () => page.press(page.act("take-fields", page.card!));
    },
  ],
];

/**
 * What takes ends away that were shown. `ready`: all that has to be there before; `act`: the act
 * alone, without a wait; `there`: it has had its effect.
 */
interface Taking {
  ready(page: Page): Promise<unknown>;
  act(page: Page): void;
  there(page: Page): Promise<unknown>;
}
const noSheet = (page: Page) =>
  until(() => !page.all(".data-sheet").length, "no sheet");
const aSheet = (page: Page) =>
  until(() => page.all(".data-sheet")[0], "the sheet");
const aCard = (page: Page) => until(() => page.card, "a card");
const nothing = async () => {};
/** On a chart with "one" alone at its place, two at 1300 nm and 30%, and one that is not drawn. */
const TAKINGS: [string, Taking][] = [
  [
    "the press of another export",
    {
      ready: (page) => exportButton(page, "png"),
      act: (page) => page.press(page.act("export-png")),
      there: noSheet,
    },
  ],
  [
    "a card opened at its mark",
    {
      ready: nothing,
      act: (page) => page.pressAtPlace(place(1500, 50)),
      there: aCard,
    },
  ],
  [
    "a card opened from the list",
    {
      async ready(page) {
        page.pressAtPlace(place(1300, 30));
        await until(() => listed(page).length === 2, "the list");
      },
      act: (page) => page.press(listed(page)[0]),
      there: aCard,
    },
  ],
  [
    "a card opened from the notes",
    {
      ready: openNotes,
      act: (page) => page.press(page.acts("open-result")[0]),
      there: aCard,
    },
  ],
  [
    "the next card",
    {
      async ready(page) {
        page.pressAtPlace(place(1500, 50));
        await aCard(page);
      },
      act: (page) => page.press(page.act("next", page.card!)),
      // It is the last one.
      there: (page) =>
        until(
          () => page.card && !page.usable(page.act("next", page.card)),
          "the next card",
        ),
    },
  ],
  [
    'the sheet "What the AI may read"',
    {
      ready: nothing,
      act: (page) => page.press(page.act("allowed")),
      there: aSheet,
    },
  ],
  [
    "the sheet for a new dataset",
    {
      ready: nothing,
      act: (page) => page.press(page.act("new-dataset")),
      there: aSheet,
    },
  ],
  [
    "the sheet of the columns beside the table",
    {
      async ready(page) {
        page.press(page.act("view-table"));
        await until(() => page.all("table")[0], "the table");
      },
      act: (page) => page.press(page.act("columns")),
      there: aSheet,
    },
  ],
];
const forTakings = () =>
  onPlane([
    ["one", spot(1500, 50)],
    ["two", spot(1300, 30)],
    ["three", spot(1300, 30)],
    ["none", { [power]: num("5", "W") }],
  ]);
/** Closes the sheet or the card that is open, if one is. */
async function closeAll(page: Page) {
  if (page.card || page.all(".data-sheet").length) page.key("Escape");
  await until(
    () => !page.card && !page.all(".data-sheet").length,
    "nothing is open",
  );
  await page.frames();
}
const treeInFile = (page: Page, file: string) =>
  treeOf(
    new page.win.DOMParser().parseFromString(file, "image/svg+xml")
      .documentElement!,
  );
/** In how many bytes two pictures of one size are not the same. */
async function unlikePictures(page: Page, a: Uint8Array, b: Uint8Array) {
  const one = await pixelsOf(page.win, a);
  const other = await pixelsOf(page.win, b);
  assert.deepEqual([one.width, one.height], [other.width, other.height]);
  let count = 0;
  for (let n = 0; n < one.data.length; n++)
    if (one.data[n] !== other.data[n]) count++;
  return count;
}

/** The chart of a dataset in the window (decisions 15 to 19 of its design). */
describe("The view of the data: the chart", function () {
  this.timeout(90_000);

  before(startWindow);

  afterEach(cleanupViews);

  after(endWindow);

  /* ---------------------------------------------- what is drawn --- */

  it("keeps table or chart for each dataset, without filter and columns, and counts the results without their states", async function () {
    const f = await chartDesk([
      ["one", { [power]: num("38", "mW") }],
      ["two", { [power]: num("5", "W") }],
      ["none", { [wavelength]: num("1064", "nm") }],
    ]);
    const other = await f.store.saveDataset(null, {
      ...DATASET,
      name: "Fibres",
    });
    const page = await openView(f.desk);
    assert.lengthOf(page.acts("show-all"), 1);
    await page.toChart();
    const option = (object: string) =>
      page.datasets.find(({ dataset }) => dataset.dataset === object)!;
    const inChart = () => {
      assert.isEmpty(page.all("table"), "no table beside the chart");
      for (const act of ["show-all", "show-look", "columns"])
        assert.isEmpty(page.acts(act), act);
      assert.deepEqual(page.foot.match(/\d+/g), ["3"], page.foot);
      for (const state of STATES)
        assert.notInclude(
          page.foot.toLowerCase(),
          message(`state-${state}`).toLowerCase(),
        );
    };
    inChart();
    page.press(option(other));
    await until(() => page.all("table")[0], "the other one has its table");
    assert.isEmpty(page.all(".data-chart-bar"));
    page.press(option(f.dataset));
    await until(() => page.all(".data-chart-bar")[0], "its chart again");
    await page.drawn();
    inChart();
    page.press(page.act("view-table"));
    await until(() => page.all("table")[0], "the table again");
    assert.lengthOf(page.rows, 3);
    assert.lengthOf(page.acts("columns"), 1);
  });

  it("draws exactly the figure of the rows, with the year that Zotero gives now", async function () {
    const f = await chartDesk(
      [
        ["one", { [power]: num("38", "mW"), [medium]: text("Nd:YAG") }],
        ["range", { [power]: num("1", "W", "=", "3") }],
        ["bound", { [power]: num("0.5", "W", "<") }],
      ],
      { chart: chartWith({ scale: "log", group: medium }) },
    );
    const live = libraryPaper("Live title A");
    f.papers.set(A, { ...live, snapshot: { ...live.snapshot, year: 2019 } });
    const desk = f.newDesk();
    desk.openDataset(f.dataset);
    const page = await openChart(desk);
    const { marks } = chartNow(desk.shown());
    assert.lengthOf(marks, 3);
    for (const { x } of marks)
      assert.deepEqual(x.extent, { kind: "point", at: 2019, about: false });
    checkFigure(page, desk);
    // What the figure looks like stands in it and does not come from the window.
    for (const element of page.figure!.querySelectorAll("[fill], [stroke]"))
      for (const name of ["fill", "stroke"]) {
        const own = element.getAttribute(name);
        if (!own) continue;
        const probe = page.document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path",
        );
        probe.setAttribute(name, own);
        const alone = page.document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        alone.append(probe);
        page.document.documentElement!.append(alone);
        const expected = page.css(probe).getPropertyValue(name);
        alone.remove();
        assert.equal(page.css(element).getPropertyValue(name), expected, own);
      }
  });

  it("never changes a figure that was drawn, by a pointer or by newer data", async function () {
    const f = await onPlane([["one", spot(1500, 50)]]);
    const page = await openChart(f.desk);
    const drawn = page.figure!;
    const before = treeOf(drawn);
    await page.pointAt(place(1500, 50));
    assert.equal(page.pointed?.object, f.objects.one);
    assert.deepEqual(treeOf(drawn), before);
    assert.deepEqual(treeOf(page.figure!), before, "no ring in it");
    await change(f, f.objects.one, spot(1500, 20));
    await until(() => page.figure && page.figure !== drawn, "a new figure");
    await page.drawn();
    assert.deepEqual(treeOf(drawn), before, "the old one is what it was");
    assert.notDeepEqual(treeOf(page.figure!), before);
    checkFigure(page, f.desk);
  });

  it("says so when a chart cannot be drawn, and begins with the table when it is opened again", async function () {
    const f = await onPlane([["one", spot(1500, 50)]]);
    const stage = staged(f.desk);
    const page = await openChart(stage.desk);
    const failed = () => tells(page, page.view.element, "drawing-failed");
    const again = async () => {
      page.press(page.act("open-again"));
      await until(() => page.all("table")[0], "the table");
      await page.frames();
      assert.lengthOf(page.rows, 3);
      assert.isFalse(failed());
      assert.isEmpty(page.all(".data-chart-bar"));
    };
    assert.isFalse(failed());
    // The store refuses such a chart, so the real desk cannot show one.
    stage.show((view) => ({
      ...view,
      open: view.open && {
        ...view.open,
        body: { ...view.open.body, chart: { ...PLANE, y: "no-such-field" } },
      },
    }));
    await until(failed, "the view says that it cannot be shown");
    assert.isNull(page.figure);
    // It is as broken as before; the table can be drawn all the same.
    await again();
    page.press(page.act("view-chart"));
    await until(failed, "it fails again");
    await again();
    // Whole again, it is there when it is asked for.
    stage.show((view) => view);
    await page.toChart();
    checkFigure(page, f.desk);
  });

  /* ---------------------------------------------------- the bar --- */

  it("offers the fields that fit, and saves each choice into the dataset that was drawn", async function () {
    const fields = [medium, power, wavelength, energy, mode];
    const f = await chartDesk(
      [
        [
          "one",
          {
            ...{ [power]: num("38", "mW"), [wavelength]: num("1064", "nm") },
            ...{ [energy]: num("5", "µJ"), [medium]: text("Nd:YAG") },
          },
        ],
        ["two", { [power]: num("5", "W"), [wavelength]: num("1030", "nm") }],
      ],
      { fields, chart: null, instructions: "Only waveguides" },
    );
    const stage = staged(f.desk);
    const given: { object: string | null; body: DatasetBody }[] = [];
    stage.acts.saveDataset = (object, body) => {
      given.push(structuredClone({ object, body }));
      return f.desk.saveDataset(object, body);
    };
    const page = await openChart(stage.desk);
    const values = (name: string) =>
      page.options(name).map((option) => option.value);
    const chosen = () =>
      Object.fromEntries(
        ["y", "unit", "scale", "x", "group"].map((name) => [
          name,
          page.select(name).value,
        ]),
      );
    const numbers = [power, wavelength, energy];
    assert.sameMembers(values("y"), numbers);
    assert.sameMembers(values("x"), ["year", ...numbers]);
    assert.sameMembers(values("scale"), ["linear", "log"]);
    assert.deepEqual(values("unit"), unitsOf("power"));
    assert.sameMembers(
      values("group"),
      [
        "",
        ...Object.entries(f.desk.shown().fields)
          .filter(([, { type }]) => type.kind !== "number")
          .map(([id]) => id),
      ],
      "every choice and text field, a column or not",
    );
    for (const option of page.options("y"))
      assert.equal(
        plain(option.textContent ?? ""),
        plain(fieldName(f.desk.shown().fields, option.value)),
      );
    const first = { y: power, unit: "W", scale: "log", x: "year", group: "" };
    assert.deepEqual(chosen(), first);
    checkFigure(page, f.desk, "the first chart");
    assert.isEmpty(given, "nothing is saved without a choice");
    assert.isNull(f.displayed().body.chart);

    let expected: Chart = chartWith({ scale: "log" });
    for (const [name, value, changed] of [
      ["unit", "mW", { unit: "mW" }],
      ["scale", "linear", { scale: "linear" }],
      ["group", medium, { group: medium }],
      ["x", wavelength, { x: wavelength }],
      // A new field begins with its usual unit, linear, and logarithmic for a power.
      ["y", energy, { y: energy, unit: "J", scale: "linear" }],
      ["scale", "log", { scale: "log" }],
      ["y", wavelength, { y: wavelength, unit: "nm", scale: "linear" }],
      ["y", power, { y: power, unit: "W", scale: "log" }],
      ["group", "", { group: null }],
      ["x", "year", { x: "year" }],
    ] as [string, string, Partial<Chart>][]) {
      expected = { ...expected, ...changed };
      const count = given.length;
      page.choose(name, value);
      const label = `${name}: ${value}`;
      await until(() => given.length > count, "it is saved");
      // The store answers later than it is asked, and the desk shows what it has stored.
      await until(
        () =>
          f.displayed().body.chart?.[name as keyof Chart] === (value || null),
        `it is shown: ${label}`,
      );
      await page.drawn();
      assert.lengthOf(given, count + 1, label);
      assert.deepEqual(
        given[count],
        { object: f.dataset, body: { ...f.body, chart: expected } },
        label,
      );
      assert.deepEqual(f.displayed().body, { ...f.body, chart: expected });
      assert.deepEqual(
        chosen(),
        { ...expected, unit: expected.unit!, group: expected.group ?? "" },
        label,
      );
      const unitOfY = f.desk.shown().fields[expected.y].type;
      if (unitOfY.kind === "number")
        assert.deepEqual(values("unit"), unitsOf(unitOfY.quantity), label);
      checkFigure(page, f.desk, label);
    }
  });

  it("shows what is stored when a choice could not be saved", async function () {
    const f = await chartDesk(
      [
        ["one", { [power]: num("38", "mW") }],
        ["two", { [power]: num("5", "W") }],
      ],
      { chart: chartWith() },
    );
    const stage = staged(f.desk);
    const page = await openChart(stage.desk);
    const before = treeOf(page.figure!);
    for (const kind of ["changed", "not-now", "refused"] as const)
      for (const [name, value, stored] of [
        ["unit", "mW", "W"],
        ["scale", "log", "linear"],
        ["group", medium, ""],
      ]) {
        const answer = hold();
        stage.acts.saveDataset = async () => {
          await answer.promise;
          return { kind };
        };
        page.choose(name, value);
        answer.release();
        await until(
          () => page.select(name).value === stored,
          `${name} is again ${stored} after ${kind}`,
        );
        await page.drawn();
        assert.equal(page.select(name).value, stored);
        assert.deepEqual(treeOf(page.figure!), before);
      }
  });

  /* ------------------------------------------------- at a mark --- */

  it("shows a result of every state alike, says nothing of the state at the chart, and says it in the card", async function () {
    const f = await deskFixture();
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      chart: chartWith({ unit: "mW" }),
    });
    const [doubtful, clear, checked] = (
      await submit(
        f.store,
        submission([
          point("333", "one"),
          point("102", "two"),
          point("38", "three"),
        ]),
      )
    ).readings.map(({ object }) => object);
    const answer = await f.desk.check(await f.openCard(checked));
    assert.equal(answer.kind, "saved");
    f.desk.openCard(null);
    await f.settled();
    const page = await openChart(f.desk);
    checkFigure(page, f.desk);
    const view = chartNow(f.desk.shown());
    assert.sameMembers(
      view.marks.map(({ state }) => state),
      [...STATES],
    );
    const alike = {
      ...view,
      marks: view.marks.map((mark) => ({ ...mark, state: "checked" as const })),
    };
    assert.deepEqual(
      treeOf(page.figure!),
      treeOf(drawFigure(page.document, alike, f.desk.shown().fields).svg),
    );
    const places = placesNow(page, f.desk);
    noState(page, page.told(page.chart));
    for (const [object, state] of [
      [doubtful, "doubtful"],
      [clear, "not-checked"],
      [checked, "checked"],
    ] as const) {
      await page.pointAt(places.get(object)!);
      assert.equal(page.pointed?.object, object);
      noState(page, page.told(page.chart));
      assert.notMatch(page.signs(page.one(".data-chart-text")), /[✓○⚠]/u);
      page.pressAtPlace(places.get(object)!);
      const card = await page.cardOf(object);
      assert.equal(page.stateOf(card), state);
      says(page.words(card), message(`state-${state}`));
      await closeCard(page);
    }
  });

  it("says at the pointer what the paper writes, or what is computed with that word, and of which result", async function () {
    const f = await chartDesk(
      [
        [
          "sample 1",
          {
            [wavelength]: num("1.03", "µm"),
            [energy]: num("1.20e3", "nJ", "~"),
            [medium]: text("Nd:YAG"),
          },
        ],
        [
          "sample 2",
          {
            [wavelength]: num("1000", "nm", "=", "1020"),
            [power]: num("7", "W"),
            [rate]: num("3", "MHz"),
            [medium]: text("Yb:YAG"),
          },
        ],
        [
          "sample 3",
          {
            [wavelength]: num("1064", "nm", "<"),
            [energy]: num("9", "µJ", ">"),
            // Beside the reported one; the reported one counts.
            ...{ [power]: num("1", "W"), [rate]: num("1", "MHz") },
          },
        ],
      ],
      {
        fields: [wavelength, energy, power, rate],
        chart: chartWith({
          ...{ x: wavelength, y: energy, unit: "µJ", group: medium },
        }),
      },
    );
    const page = await openChart(f.desk);
    const places = placesNow(page, f.desk);
    const said = async (name: string) => {
      await page.pointAt(places.get(f.objects[name])!);
      assert.equal(page.pointed?.object, f.objects[name], name);
      const { text } = page.pointed!;
      for (const part of [name, SNAPSHOT.firstAuthor, String(SNAPSHOT.year)])
        says(text, part, name);
      return text;
    };
    const written = (...of: Parameters<typeof num>) => showValue(num(...of));
    const one = await said("sample 1");
    says(one, written("1.20e3", "nJ", "~"));
    says(one, written("1.03", "µm"), "x in the unit of the paper too");
    says(one, "Nd:YAG");
    assert.equal(times(one, message("computed")), 0);
    const two = await said("sample 2");
    says(two, computedText(f.desk, f.objects["sample 2"], energy));
    says(two, written("1000", "nm", "=", "1020"));
    says(two, "Yb:YAG");
    saysNot(two, "Nd:YAG");
    assert.equal(times(two, message("computed")), 1, two);
    const three = await said("sample 3");
    says(three, written("9", "µJ", ">"));
    says(three, written("1064", "nm", "<"));
    assert.equal(times(three, message("computed")), 0, three);

    // On x too; the year is said once, with the author.
    await f.store.saveDataset(f.dataset, {
      ...f.body,
      chart: chartWith({ x: energy, y: rate, unit: "MHz" }),
    });
    await page.drawn();
    const turned = placesNow(page, f.desk);
    await page.pointAt(turned.get(f.objects["sample 2"])!);
    const across = page.pointed!.text;
    says(across, computedText(f.desk, f.objects["sample 2"], energy));
    says(across, written("3", "MHz"));
    assert.equal(times(across, message("computed")), 1, across);
    await f.store.saveDataset(f.dataset, {
      ...f.body,
      chart: chartWith({ y: rate, unit: "MHz" }),
    });
    await page.drawn();
    await page.pointAt(placesNow(page, f.desk).get(f.objects["sample 2"])!);
    assert.equal(times(page.pointed!.text, String(SNAPSHOT.year)), 1);
  });

  for (const language of LANGUAGES)
    it(`says a group at the pointer in the words of the table, once, and has it in legend and file as it is stored: ${language}`, async function () {
      await inLanguage(language, async () => {
        const locked = choiceText(mode, "mode-locked");
        assert.equal(locked, language === "zh-CN" ? "锁模" : "Mode-locked");
        /** The name of a result, its group as it is stored, and whether the group is said too. */
        const results: [string, string, boolean][] = [
          ["sample", "mode-locked", true],
          ["mode-locked", "mode-locked", false],
          [locked, "mode-locked", false],
          ["CW", "CW", false],
          // Other names, although a group stands in them.
          ["CW laser", "CW", true],
          ["gain-switched", "Q-switched", true],
          ["Nd:YAG", "CW", true],
        ];
        const nm = (n: number) => 1150 + 100 * n;
        const f = await chartDesk(
          [
            ...BOUNDS,
            ...results.map(([name, stored], n): [string, Values] => [
              name,
              {
                ...spot(nm(n), 50),
                ...{ [mode]: choice(stored), [medium]: text("Nd:YAG") },
              },
            ]),
          ],
          {
            fields: [wavelength, efficiency, mode],
            chart: { ...PLANE, group: mode },
          },
        );
        const out = outputOf();
        const page = await openChart(f.desk, out);
        const saidOf = async (name: string) => {
          const n = results.findIndex(([one]) => one === name);
          await page.pointAt(place(nm(n), 50));
          assert.equal(page.pointed?.object, f.objects[name], name);
          return page.pointed!.text;
        };
        for (const [name, stored, both] of results) {
          const said = await saidOf(name);
          const about = `${name}, ${stored}: ${said}`;
          const word = choiceText(mode, stored);
          // What stands in the name itself is not the group.
          const more = (part: string) => times(said, part) - times(name, part);
          says(said, name, about);
          assert.equal(more(word), both ? 1 : 0, about);
          if (word !== stored) assert.equal(more(stored), 0, about);
        }

        const inFigure = (tree: string[], where: string) => {
          const written = tree.join("\n");
          for (const stored of ["mode-locked", "CW", "Q-switched"]) {
            assert.include(written, stored, where);
            const word = choiceText(mode, stored);
            if (word !== stored) assert.notInclude(written, word, where);
          }
          assert.notMatch(written, /\p{Script=Han}/u, where);
        };
        inFigure(treeOf(page.figure!), "the legend");

        // A text is said once in the same way.
        await f.store.saveDataset(f.dataset, {
          ...f.body,
          chart: { ...PLANE, group: medium },
        });
        await page.drawn();
        for (const name of ["Nd:YAG", "sample"])
          assert.equal(times(await saidOf(name), "Nd:YAG"), 1, name);

        // Last, because the sheet of the export may stay over the chart.
        await f.store.saveDataset(f.dataset, f.body);
        await page.drawn();
        await pressExport(page, "svg");
        const { bytes } = await until(() => out.kept[0], "it goes out");
        const file = new TextDecoder().decode(bytes);
        inFigure(treeInFile(page, file), "the file");
      });
    });

  it("takes the text at the pointer from the view of which the mark was drawn", async function () {
    const f = await onPlane([["one", spot(1500, 50)]]);
    const stage = staged(f.desk);
    const page = await openChart(stage.desk);
    const drawn = page.figure!;
    // The desk has something newer and has not said so yet.
    stage.acts.shown = () => {
      const view = f.desk.shown();
      for (const { row } of view.open!.rows)
        if (row.object === f.objects.one) {
          row.point.name = "newer";
          row.point.values[efficiency].value = num("51", "%");
        }
      return view;
    };
    await page.pointAt(place(1500, 50));
    const { text } = page.pointed!;
    const old = page.figure === drawn;
    says(text, old ? "50 %" : "51 %", "as the figure that stands there");
    if (old) saysNot(text, "newer");
    else says(text, "newer");
  });

  it("opens the result under the pointer, asks where several lie, and nothing beside, in two sizes of the window", async function () {
    const f = await onPlane([
      ["left", spot(1500, 50)],
      // 4.4 units beside it.
      ["right", spot(1505, 50)],
      // 8.7 units from each other.
      ["one", spot(1200, 30)],
      ["other", spot(1210, 30)],
      [
        "long",
        {
          [wavelength]: num("1300", "nm", "=", "1700"),
          [efficiency]: num("70", "%"),
        },
      ],
      [
        "upright",
        {
          [wavelength]: num("1600", "nm"),
          [efficiency]: num("40", "%", "=", "90"),
        },
      ],
    ]);
    const page = await openChart(f.desk);
    const { win } = page;
    const [wide, high] = [win.outerWidth, win.outerHeight];
    const beside = ({ x, y }: Spot, right: number, down = 0): Spot => ({
      x: x + right,
      y: y + down,
    });
    const scaleNow = () => page.figure!.getScreenCTM()!.a;
    const first = scaleNow();
    // A smaller window, or a larger one where it is small already.
    const [other, height] = wide > 1200 ? [1100, 760] : [1400, 950];
    try {
      for (const width of [wide, other]) {
        if (width === other) {
          win.resizeTo(other, height);
          await until(
            () => Math.abs(win.innerWidth - other) < 50,
            "another size of the window",
          );
          await page.drawn();
          assert.isAbove(
            Math.abs(scaleNow() / first - 1),
            0.02,
            "another size of the figure",
          );
        }
        for (const [where, names, pointed] of [
          [place(1500, 50), ["left", "right"], "left"],
          [beside(place(1500, 50), -9), ["left"], "left"],
          [beside(place(1505, 50), 9), ["right"], "right"],
          [place(1200, 30), ["one"], "one"],
          [place(1210, 30), ["other"], "other"],
          [place(1205, 30), ["one", "other"], null],
          // The whole length of a bar counts, not only its middle.
          [place(1340, 70), ["long"], "long"],
          [beside(place(1420, 70), 0, 10), ["long"], "long"],
          [place(1600, 45), ["upright"], "upright"],
          [beside(place(1600, 85), 10), ["upright"], "upright"],
          [place(1600, 70), ["long", "upright"], null],
          [beside(place(1420, 70), 0, 20), [], null],
          [place(1300, 10), [], null],
        ] as [Spot, string[], string | null][]) {
          const label = `${names.join(" and ")} at ${JSON.stringify(where)}, ${width}`;
          page.pressAtPlace(where);
          await page.drawn();
          if (names.length === 1) {
            await page.cardOf(f.objects[names[0]]);
            assert.isEmpty(listed(page), label);
            await closeCard(page);
          } else if (!names.length) {
            assert.isNull(page.card, label);
            assert.isEmpty(listed(page), label);
          } else {
            assert.isNull(page.card, label);
            const buttons = listed(page);
            assert.sameMembers(
              objectsOf(buttons),
              names.map((name) => f.objects[name]),
              label,
            );
            for (const name of names) {
              const button = buttons.find(
                ({ dataset }) => dataset.object === f.objects[name],
              )!;
              says(page.told(button), name, label);
              says(page.told(button), SNAPSHOT.firstAuthor, label);
            }
            const last = f.objects[names.at(-1)!];
            page.press(buttons.find(({ dataset }) => dataset.object === last)!);
            await page.cardOf(last);
            assert.isEmpty(listed(page), "the list is gone");
            await closeCard(page);
          }
          if (pointed) {
            await page.pointAt(where);
            assert.equal(page.pointed?.object, f.objects[pointed], label);
          }
        }
      }
    } finally {
      win.resizeTo(wide, high);
      await until(() => win.outerWidth === wide, "the window as before");
    }
  });

  it("points at the nearest mark within 14 units, and at none further away", async function () {
    const f = await onPlane([["one", spot(1500, 50)]]);
    const page = await openChart(f.desk);
    assert.isEmpty(page.all(".data-chart-text"), "no pointer is there");
    const { x, y } = place(1500, 50);
    await page.pointAt({ x: x + 11, y });
    assert.equal(page.pointed?.object, f.objects.one);
    const ring = page.one(".data-chart-ring").getBoundingClientRect();
    const [left, top] = page.inWindow({ x, y });
    assert.closeTo(
      ring.left + ring.width / 2,
      left,
      2,
      "the ring at its place",
    );
    assert.closeTo(ring.top + ring.height / 2, top, 2);
    await page.pointAt({ x: x + 17, y });
    assert.isNull(page.pointed);
  });

  it("opens by Enter what is shown and told, whether the keys or the pointer came to it last", async function () {
    const f = await onPlane([
      ["sample A", spot(1200, 30)],
      ["sample B", spot(1500, 50)],
    ]);
    const page = await openChart(f.desk);
    const [a, b] = [place(1200, 30), place(1500, 50)];
    const nowhere = place(1800, 20);
    const shows = (name: string, label: string) => {
      assert.equal(page.pointed?.object, f.objects[name], label);
      says(page.pointed!.text, name, label);
      const { name: told } = spokenOf(page);
      says(told, name, `${label}: told`);
      saysNot(told, name === "sample A" ? "sample B" : "sample A", label);
    };
    const enter = async (name: string, label: string) => {
      page.key("Enter");
      const card = await until(() => page.card, "a card");
      assert.equal(card.dataset.object, f.objects[name], label);
      await closeCard(page);
      shows(name, `${label}, and back from its card`);
    };
    const keysToA = async () => {
      page.key("Home", stopOf(page));
      await page.frames();
      page.key("ArrowRight");
      await page.frames();
      shows("sample A", "by the keys");
    };

    // The focus is elsewhere: the pointer shows a mark as long as it is there, and no longer.
    const elsewhere = async () => {
      page.act("export").focus();
      assert.isFalse(page.chart.contains(page.document.activeElement));
      await page.pointAt(b);
      assert.equal(page.pointed?.object, f.objects["sample B"]);
      assert.isFalse(page.chart.contains(page.document.activeElement));
      await page.pointAt(nowhere);
      assert.isNull(page.pointed, "nothing is shown");
    };
    await elsewhere();

    await keysToA();
    await page.pointAt(b);
    shows("sample B", "the pointer over it");
    await enter("sample B", "the pointer over it");

    await keysToA();
    await page.pointAt(b);
    await page.pointAt(nowhere);
    shows("sample B", "the pointer has left it");
    await enter("sample B", "the pointer has left it");

    // The keys go on from the mark of the pointer, also while it is still over that one.
    await page.pointAt(a);
    shows("sample A", "the pointer over the first");
    page.key("ArrowRight");
    await page.frames();
    shows("sample B", "a key after the pointer");
    await enter("sample B", "a key after the pointer");
    await elsewhere();
  });

  it("goes through the marks by keys in their order, each once also at one place, and the card goes on in it", async function () {
    const f = await onPlane([
      ["sample b", spot(1500, 50)],
      ["higher", spot(1500, 60)],
      ["sample a", spot(1500, 50)],
      ["sample c", spot(1500, 50)],
      ["before", spot(1400, 80)],
    ]);
    const page = await openChart(f.desk);
    // By x, then y, and what lies at one place as the rows are.
    const three = ["b", "a", "c"].map((name) => f.objects["sample " + name]);
    const order = [
      ...["low", "before"].map((name) => f.objects[name]),
      ...f
        .displayed()
        .rows.map(({ row }) => row.object)
        .filter((object) => three.includes(object)),
      ...["higher", "high"].map((name) => f.objects[name]),
    ];
    const middle = order[3];
    const stop = stopOf(page);
    const passed = async (key: "ArrowRight" | "ArrowLeft" | "Home" | "End") => {
      page.key(key);
      await page.frames();
      return page.pointed!.object;
    };
    page.key("End", stop);
    await page.frames();
    assert.equal(page.pointed?.object, order.at(-1));
    assert.equal(await passed("Home"), order[0]);
    const seen = [order[0]];
    while (seen.length < order.length) seen.push(await passed("ArrowRight"));
    assert.deepEqual(seen, order);
    const back = [order.at(-1)!];
    while (back.length < order.length) back.push(await passed("ArrowLeft"));
    assert.deepEqual(back, [...order].reverse(), "back through each of them");
    for (let n = 0; n < 3; n++) await passed("ArrowRight");
    assert.equal(page.pointed?.object, middle);
    const name = Object.keys(f.objects).find(
      (one) => f.objects[one] === middle,
    )!;
    for (const said of [page.pointed!.text, spokenOf(page).name])
      for (const part of ["50 %", SNAPSHOT.firstAuthor, name]) says(said, part);

    // Three lie there; Enter opens the one that has the focus, without a list.
    page.key("Enter");
    await page.cardOf(middle);
    assert.isEmpty(listed(page));
    const go = async (act: "next" | "previous", object: string) => {
      page.press(page.act(act, page.card!));
      await page.cardOf(object);
    };
    for (const object of order.slice(4)) await go("next", object);
    assert.isFalse(page.usable(page.act("next", page.card!)), "the last one");
    for (const object of order.slice(0, -1).reverse())
      await go("previous", object);
    assert.isFalse(page.usable(page.act("previous", page.card!)), "the first");
    await go("next", order[1]);
    await closeCard(page);
    assert.isTrue(page.chart.contains(page.document.activeElement));
    assert.equal(page.pointed?.object, order[1], "the focus is on its mark");

    // Its mark is gone while the card is open: the focus is on the chart.
    page.key("Enter");
    await page.cardOf(order[1]);
    await change(f, order[1], "removed");
    await page.drawn();
    if (page.card) await closeCard(page);
    assert.isTrue(page.chart.contains(page.document.activeElement));
  });

  /* ------------------------------ between the drawing and the card --- */

  it("says in the card that the result has changed since the chart was drawn, until it goes on or closes", async function () {
    const f = await onPlane([["one", spot(1500, 50)]]);
    const slow = slowDesk(f);
    const page = await openChart(slow.desk);
    const changed = () => tells(page, page.card!, "chart-changed");
    page.pressAtPlace(place(1500, 50));
    await until(() => slow.asked() === f.objects.one, "the card is asked for");
    await change(f, f.objects.one, { [efficiency]: num("20", "%") });
    await f.desk.settled();
    await page.frames();
    await slow.release();
    await page.cardOf(f.objects.one);
    await page.frames();
    assert.isTrue(changed(), "corrected while the card was opening");
    says(page.words(page.field(efficiency)), "20 %");
    page.press(page.act("next", page.card!));
    await page.cardOf(f.objects.high);
    assert.isFalse(changed(), "the next one has not changed");
    page.press(page.act("previous", page.card!));
    await page.cardOf(f.objects.one);
    assert.isFalse(changed(), "it is drawn anew by now");
    await closeCard(page);
    page.pressAtPlace(place(1500, 20));
    await page.cardOf(f.objects.one);
    assert.isFalse(changed());
  });

  for (const moment of ["before", "after"] as const)
    it(`never says of the card that is still there that the next one has changed, when it did so ${moment} the press`, async function () {
      const f = await onPlane([["one", spot(1500, 50)]]);
      const { low, one, high } = f.objects;
      const slow = slowDesk(f);
      const page = await openChart(slow.desk);
      const changed = () => tells(page, page.card!, "chart-changed");
      page.pressAtPlace(place(1500, 50));
      await until(() => slow.asked() === one, "its card is asked for");
      await slow.release();
      await page.cardOf(one);
      await page.frames();
      assert.isFalse(changed(), "this one has not changed");

      slow.again();
      const wrong = cardsDrawn(
        page,
        (card) =>
          card.dataset.object === one && tells(page, card, "chart-changed"),
      );
      const change90 = async () => {
        await change(f, high, { [efficiency]: num("90", "%") });
        await f.desk.settled();
        await page.frames();
      };
      if (moment === "before") {
        // The desk has it at the press, and the window has not heard of it.
        slow.said.quiet = true;
        await change90();
        slow.said.quiet = false;
      }
      page.press(page.act("next", page.card!));
      await until(() => slow.asked() === high, "the next one is asked for");
      if (moment === "after") await change90();
      await page.frames();
      // The desk tells of a third result meanwhile, so the window draws the old card once more,
      // with all that it knows by now of the mark that was pressed.
      const before = page.card;
      assert.exists(before, "the old card is there until the next one comes");
      await change(f, low, { [efficiency]: num("6", "%") });
      const again = await until(
        () => page.card !== before && page.card,
        "the old card is drawn again",
      );
      await page.frames();
      assert.equal(slow.asked(), high, "the next one is still awaited");
      assert.equal(
        f.desk.shown().card?.object,
        one,
        "the desk has the old one",
      );
      assert.equal(again.dataset.object, one);
      assert.equal(page.card?.dataset.object, one);
      assert.isFalse(changed(), "it is not this one");
      await slow.release();
      await page.cardOf(high);
      await page.frames();
      wrong.end();
      assert.isEmpty(wrong.seen, "at no moment");
      assert.isTrue(changed(), "the next one has");
    });

  for (const by of BY)
    it(`compares the mark that was drawn with what the desk shows at ${by}`, async function () {
      const f = await onPlane(oneAndBeside(by));
      const { desk, said } = quietDesk(f);
      const page = await openChart(desk);
      const { reach, open } = wayTo(page, f.objects.one, by);
      await reach();
      said.quiet = true;
      await change(f, f.objects.one, { [medium]: text("Nd:YAG") });
      await f.desk.settled();
      await page.frames();
      said.quiet = false;
      open();
      const card = await page.cardOf(f.objects.one);
      await page.frames();
      assert.isTrue(tells(page, card, "chart-changed"));
      await closeCard(page);

      await page.drawn();
      await reach();
      said.quiet = true;
      await change(f, f.objects.one, "removed");
      await f.desk.settled();
      await page.frames();
      const cards = cardsDrawn(page);
      said.quiet = false;
      open();
      await until(
        () => footTells(page, "chart-gone"),
        "the foot says that it is gone",
      );
      await page.drawn();
      cards.end();
      assert.isEmpty(cards.seen, "no card at all");
      assert.isNull(f.desk.shown().card);
    });

  for (const by of BY) {
    it(`says that it has changed when Zotero names another year, none or another author before ${by}`, async function () {
      const f = await onPlane(oneAndBeside(by));
      const { desk, said } = quietDesk(f);
      const page = await openChart(desk);
      const { reach, open } = wayTo(page, f.objects.one, by);
      for (const [snapshot, changed] of ANSWERS) {
        const about = `${JSON.stringify(snapshot)}, changed: ${changed}`;
        await reach();
        said.quiet = true;
        await zoteroSays(f, snapshot);
        await page.frames();
        said.quiet = false;
        open();
        const card = await page.cardOf(f.objects.one);
        await page.frames();
        assert.equal(tells(page, card, "chart-changed"), changed, about);
        await closeCard(page);
        await page.drawn();
      }
    });

    it(`says so too when that answer comes after ${by} and before the card is there`, async function () {
      const f = await onPlane(oneAndBeside(by));
      const slow = slowDesk(f);
      const page = await openChart(slow.desk);
      const { reach, open } = wayTo(page, f.objects.one, by);
      for (const [snapshot, changed] of ANSWERS) {
        const about = `${JSON.stringify(snapshot)}, changed: ${changed}`;
        await reach();
        open();
        await until(() => slow.asked() === f.objects.one, "it is asked for");
        await zoteroSays(f, snapshot);
        await page.frames();
        assert.isNull(page.card, "the desk has not opened it yet");
        await slow.release();
        const card = await page.cardOf(f.objects.one);
        await page.frames();
        assert.equal(tells(page, card, "chart-changed"), changed, about);
        await closeCard(page);
        slow.again();
        await page.drawn();
      }
    });

    it(`says so too when the mark itself is gone, because its year is, after ${by} and before the card is there`, async function () {
      const f = await chartDesk(
        [
          ["lower", { [power]: num("1", "W") }],
          ["one", { [power]: num("5", "W") }],
          ["beside", { [power]: num(by === "the list" ? "5" : "9", "W") }],
        ],
        { chart: chartWith() },
      );
      const { one } = f.objects;
      const slow = slowDesk(f);
      const page = await openChart(slow.desk);
      const at = placesNow(page, f.desk).get(one)!;
      const { reach, open } = wayTo(page, one, by, at);
      await reach();
      open();
      await until(() => slow.asked() === one, "it is asked for");
      // Its entry and its place in the dataset stay; only the axis has no place for it.
      await zoteroSays(f, { year: null });
      await until(() => !page.figure, "the mark is gone from the figure");
      assert.isEmpty(chartNow(f.desk.shown()).marks);
      assert.isNull(page.card, "the desk has not opened it yet");
      await slow.release();
      const card = await page.cardOf(one);
      await page.frames();
      assert.isTrue(tells(page, card, "chart-changed"));
    });
  }

  it("opens the card of a mark whose year has changed or is gone by now, and says that it has changed", async function () {
    const f = await chartDesk(
      [
        ["one", { [power]: num("5", "W") }],
        ["other", { [power]: num("1", "W") }],
      ],
      { chart: chartWith() },
    );
    const { one } = f.objects;
    const { desk, said } = quietDesk(f);
    const page = await openChart(desk);
    for (const year of [2019, null]) {
      const drawn = placesNow(page, f.desk).get(one)!;
      said.quiet = true;
      await zoteroSays(f, { year });
      await page.frames();
      said.quiet = false;
      page.pressAtPlace(drawn);
      const card = await page.cardOf(one);
      await page.frames();
      assert.isTrue(tells(page, card, "chart-changed"), String(year));
      await closeCard(page);
      await page.drawn();
      if (year === null) {
        // Not one result of the paper has a place on this axis now.
        assert.isNull(page.figure);
        says(page.words(), message("chart-empty"));
      } else {
        checkFigure(page, f.desk);
        page.pressAtPlace(placesNow(page, f.desk).get(one)!);
        const again = await page.cardOf(one);
        await page.frames();
        saysNot(page.words(again), message("chart-changed"));
        await closeCard(page);
      }
    }
  });

  for (const [name, leave] of [
    [
      "was removed",
      (f: Awaited<ReturnType<typeof onPlane>>) =>
        change(f, f.objects.one, "removed"),
    ],
    [
      "was taken out of the dataset",
      (f: Awaited<ReturnType<typeof onPlane>>) =>
        f.store.setMembers(f.dataset, [
          { of: f.objects.one, body: { state: "out" } },
        ]),
    ],
    [
      "is in a dataset that is not open any more",
      async (f: Awaited<ReturnType<typeof onPlane>>, page: Page) => {
        const other = f.desk
          .shown()
          .datasets.find(({ object }) => object !== f.dataset)!;
        page.press(
          page.datasets.find(
            ({ dataset }) => dataset.dataset === other.object,
          )!,
        );
        await until(
          () => f.desk.shown().open?.object === other.object,
          "the other dataset is open",
        );
      },
    ],
  ] as [
    string,
    (f: Awaited<ReturnType<typeof onPlane>>, page: Page) => Promise<unknown>,
  ][])
    it(`shows no card, not for a moment, of a result that ${name} while it was opening`, async function () {
      const f = await onPlane([["one", spot(1500, 50)]]);
      await f.store.saveDataset(null, { ...DATASET, name: "Fibres" });
      await f.desk.settled();
      const slow = slowDesk(f);
      const page = await openChart(slow.desk);
      const cards = cardsDrawn(page);
      page.pressAtPlace(place(1500, 50));
      await until(() => slow.asked() === f.objects.one, "it is asked for");
      await leave(f, page);
      await f.desk.settled();
      await page.frames();
      await slow.release();
      await until(() => footTells(page, "chart-gone"), "the foot says so");
      await f.desk.settled();
      await page.frames(6);
      cards.end();
      assert.isEmpty(cards.seen);
      assert.isNull(f.desk.shown().card, "the desk has closed it too");
    });

  it("exposes Mica in the choice, export and notes sheets over the white figure", async function () {
    const f = await onPlane([
      ["one", spot(1500, 50)],
      ["two", spot(1500, 50)],
      ["unplotted", { [wavelength]: num("1560", "nm") }],
    ]);
    const page = await openChart(f.desk);
    const dark = page.win.matchMedia("(prefers-color-scheme: dark)")!.matches;
    const cut = hasMaterial(page.win);
    for (const [name, open] of [
      ["choice", () => page.pressAtPlace(place(1500, 50))],
      ["export", () => page.press(page.act("export"))],
      ["notes", () => page.press(page.act("chart-notes"))],
    ] as const) {
      open();
      await aSheet(page);
      await page.frames(1);
      // Opening the sheet redraws the chart, including its SVG. Read both
      // rectangles from the same drawing before picking the sample points.
      const panel = page.one(".data-sheet");
      const figure = page.figure;
      assert.exists(figure, `the white figure is painted under ${name}`);
      const points = await checkPaint(
        page.win,
        panel,
        cut,
        () => {
          const bounds = figure!.getBoundingClientRect();
          const overlap = gutter(panel.getBoundingClientRect()).filter(
            ([x, y]) =>
              x > bounds.left + 2 &&
              x < bounds.right - 2 &&
              y > bounds.top + 2 &&
              y < bounds.bottom - 2,
          );
          assert.isNotEmpty(overlap, `${name} overlaps the figure`);
          return overlap;
        },
        [figure!],
      );
      checkSurfaceContrast(panel, dark);
      page.press(page.act("cancel", panel));
      await noSheet(page);
      await page.frames(1);
      const revealed = page.figure;
      assert.exists(revealed, `the figure is drawn after ${name} closes`);
      const { samples: exposed } = await stableTransmission(
        page.win,
        [page.chart, revealed!],
        () => points,
      );
      for (const sample of exposed)
        assert.closeTo(
          sample,
          0,
          0.025,
          `the white figure is back after ${name}`,
        );
    }
  });

  it("lets the list follow the dataset, and closes it when nothing is left in it", async function () {
    const f = await onPlane([
      ["one", spot(1500, 50)],
      ["two", spot(1500, 50)],
      ["three", spot(1500, 50)],
    ]);
    const page = await openChart(f.desk);
    page.pressAtPlace(place(1500, 50));
    const { one, two, three } = f.objects;
    await until(() => listed(page).length === 3, "three lie there");
    assert.sameMembers(objectsOf(listed(page)), [one, two, three]);
    await change(f, two, "removed");
    await until(() => listed(page).length === 2, "one has left it");
    assert.sameMembers(objectsOf(listed(page)), [one, three]);
    await f.store.setMembers(
      f.dataset,
      [one, three].map((of) => ({ of, body: { state: "out" as const } })),
    );
    await until(() => !page.all(".data-chart-choice").length, "it closes");
    assert.isNull(page.card);
  });

  it("draws the list anew with the present text and entry, so that what is opened from it has not changed", async function () {
    const f = await onPlane([
      ["one", spot(1500, 50)],
      ["two", spot(1500, 50)],
    ]);
    const page = await openChart(f.desk);
    page.pressAtPlace(place(1500, 50));
    await until(() => listed(page).length === 2, "two lie there");
    const buttonOf = (object: string) =>
      listed(page).find(({ dataset }) => dataset.object === object)!;
    const { one, two } = f.objects;
    says(page.told(buttonOf(one)), "50 %");
    // Another entry at the same place, as the paper writes it.
    await change(f, one, { [efficiency]: num("50.0", "%") });
    await until(() => {
      const button = buttonOf(one);
      return button && page.told(button).includes("50.0");
    }, "the list has the present text");
    assert.lengthOf(listed(page), 2);
    says(page.told(buttonOf(two)), "50 %");
    await page.drawn();
    page.press(buttonOf(one));
    const card = await page.cardOf(one);
    await page.frames();
    says(page.words(page.field(efficiency)), "50.0 %");
    saysNot(page.words(card), message("chart-changed"));
  });

  /* ------------------------------------- doubt, table and card --- */

  it("tells a doubt at a source in table and card, while the chart and what is told of the mark stay the same", async function () {
    const f = await deskFixture();
    await f.store.saveDataset(f.dataset, {
      ...DATASET,
      fields: [power, absorbed, optical],
      extract: [power, absorbed, wavelength],
      chart: chartWith({ y: optical, unit: "%" }),
    });
    await f.store.setMembers(f.dataset, [{ of: B, body: { state: "out" } }]);
    // 102 mW and 210 mW stand on the page, the wavelength does not.
    const draft = point("102", "sample one");
    draft.values[absorbed] = { value: num("210", "mW"), place: sourcePlace };
    draft.values[wavelength] = { value: num("1064", "nm"), place: sourcePlace };
    const [{ object }] = (await submit(f.store, submission([draft]))).readings;
    await f.settled();
    const [{ row }] = f.displayed().rows;
    assert.equal(row.state, "doubtful");
    assert.deepEqual(
      row.doubts.map(({ field }) => field),
      [wavelength],
    );

    const stage = staged(f.desk);
    const page = await openView(stage.desk);
    const look = async () => {
      const cell = page.cell(object, optical);
      const signs = page.signs(cell);
      says(page.words(cell), computedText(f.desk, object, optical));
      says(page.words(cell), message("computed"));
      const ofSource = page.signs(page.cell(object, power));
      await page.openCard(object);
      const line = page.words(page.one(".data-computed", page.field(optical)));
      await closeCard(page);
      await page.toChart();
      const [{ at }] = figureNow(page, f.desk).marks;
      await page.pointAt(at);
      const chart = {
        tree: treeOf(page.figure!),
        ...page.pointed!,
        chart: page.told(page.chart),
      };
      noState(page, chart.chart);
      // The pointer leaves the mark, so that what is said then comes from the focus alone.
      await page.pointAt({ x: at.x + 60, y: at.y });
      assert.isEmpty(page.all(".data-chart-text"));
      const heard = await page.heard(async () => {
        page.key("Home", stopOf(page));
        await page.frames();
      });
      assert.equal(page.pointed?.object, object);
      const spoken = { ...spokenOf(page), heard, standing: page.readOut() };
      for (const part of [
        computedText(f.desk, object, optical),
        message("computed"),
        SNAPSHOT.firstAuthor,
        "sample one",
      ])
        says(spoken.name, part);
      for (const said of [...spoken.texts, ...heard, ...spoken.standing])
        noState(page, said);
      noState(page, page.told(page.chart));
      page.press(page.act("view-table"));
      await until(() => page.all("table")[0], "the table");
      assert.lengthOf(page.objects, 1);
      await page.drawn();
      return { signs, ofSource, line, chart, spoken };
    };
    const before = await look();
    assert.notInclude(before.signs, "⚠", "the doubt is of another field");
    says(before.line, message("state-not-checked"));

    const doubts: Doubt[] = [{ field: power, reason: "not-on-page" }];
    stage.show((view) => ({
      ...view,
      open: view.open && {
        ...view.open,
        rows: view.open.rows.map((one) => ({
          ...one,
          row: { ...one.row, doubts },
        })),
      },
      card: view.card && {
        ...view.card,
        fields: view.card.fields.map((field) => ({
          ...field,
          doubts: field.field === power ? doubts : [],
        })),
      },
    }));
    await page.drawn();
    const after = await look();
    assert.include(after.ofSource, "⚠");
    assert.include(after.signs, "⚠", "the sign that a reported one has");
    says(after.line, message("state-doubtful"));
    assert.deepEqual(after.chart, before.chart);
    assert.deepEqual(after.spoken, before.spoken, "word for word");
  });

  it("shows a computed value in the table where none is reported, in italics with its word, and sorts by it", async function () {
    const f = await chartDesk(
      [
        ["reported", { [energy]: num("5", "µJ") }],
        ["computed", { [power]: num("2", "W"), [rate]: num("1", "MHz") }],
        [
          "both",
          {
            ...{ [power]: num("9", "W"), [rate]: num("1", "MHz") },
            [energy]: num("1000", "nJ"),
          },
        ],
        ["neither", { [power]: num("1", "W") }],
        [
          "said",
          {
            ...{ [power]: num("3", "W"), [rate]: num("1", "MHz") },
            [energy]: { kind: "not-reported" },
          },
        ],
      ],
      { fields: [energy], chart: null },
    );
    const page = await openView(f.desk);
    const { reported, computed, both, neither, said } = f.objects;
    assert.deepEqual(page.heads, [energy]);
    for (const object of [computed, said]) {
      const cell = page.cell(object, energy);
      const [part] = page.all(".data-computed", cell);
      assert.exists(part, "a computed value");
      says(page.words(part), computedText(f.desk, object, energy));
      says(page.words(part), message("computed"));
      assert.equal(page.css(part).fontStyle, "italic");
      assert.notInclude(page.signs(cell), "⚠", "no sign without a doubt");
    }
    for (const [object, value] of [
      [reported, "5 µJ"],
      [both, "1000 nJ"],
    ]) {
      const cell = page.cell(object, energy);
      assert.equal(page.words(cell), value, "the reported one alone");
      assert.isEmpty(page.all(".data-computed", cell));
      assert.equal(page.css(cell).fontStyle, "normal");
    }
    assert.isEmpty(page.all(".data-computed", page.row(neither)));

    // 1000 nJ, 2 µJ, 3 µJ, 5 µJ: neither the order of entry nor that of the bare numbers.
    for (const order of [
      [both, computed, said, reported, neither],
      [reported, said, computed, both, neither],
    ]) {
      const before = page.objects.join();
      page.press(page.head(energy));
      await until(() => page.objects.join() !== before, "another order");
      assert.deepEqual(page.objects, order);
    }

    // A column is filled by a computed value alone, and by "not reported".
    for (const object of [reported, both, said])
      await change(f, object, "removed");
    await until(() => page.objects.length === 2, "two are left");
    assert.deepEqual(page.heads, [energy]);
    await change(f, computed, { [energy]: { kind: "not-reported" } });
    await change(f, computed, { [rate]: { kind: "not-reported" } });
    await page.drawn();
    assert.deepEqual(page.heads, [energy]);
    assert.isEmpty(page.all(".data-computed", page.table));
  });

  it("shows a computed value in the card with its sources and state, where none is reported or where it differs", async function () {
    const f = await chartDesk(
      [
        ["none", { [power]: num("2", "W"), [rate]: num("1", "MHz") }],
        [
          "differs",
          {
            ...{ [power]: num("2", "W"), [rate]: num("1", "MHz") },
            [energy]: num("5", "µJ"),
          },
        ],
        [
          "agrees",
          {
            ...{ [power]: num("2", "W"), [rate]: num("1", "MHz") },
            [energy]: num("2.1", "µJ"),
          },
        ],
      ],
      { fields: [energy, power, rate] },
    );
    const page = await openView(f.desk);
    const { fields } = f.desk.shown();
    for (const [name, differs] of [
      ["none", false],
      ["differs", true],
      ["agrees", null],
    ] as const) {
      const object = f.objects[name];
      const card = await page.openCard(object);
      if (differs === null) {
        assert.isEmpty(page.all(".data-computed", card), name);
      } else {
        const line = page.one(".data-computed", card);
        assert.isTrue(page.field(energy).contains(line), "under its field");
        const said = page.words(line);
        says(said, computedText(f.desk, object, energy), name);
        says(said, message("computed"), name);
        says(said, message("state-checked"), name);
        for (const source of [power, rate]) {
          says(said, fieldName(fields, source), name);
          assert.exists(page.field(source), "it stands on the same card");
        }
        const other = message("computed-differs");
        if (differs) says(said, other, name);
        else saysNot(said, other, name);
        saysNot(said, message("computed-saved"), name);
        if (differs) says(page.words(page.field(energy)), "5 µJ");
      }
      await closeCard(page);
    }
  });

  it("leads from each source of a computed value to its own page, in two PDFs of the paper", async function () {
    const { f, object } = await sourcesInTwoPdfs();
    const page = await openView(f.desk);
    await page.openCard(object);
    page.one(".data-computed", page.field(optical));
    for (const [n, [source, key, number]] of (
      [
        [power, PDF.key, 0],
        [absorbed, PDF2.key, 1],
      ] as const
    ).entries()) {
      page.press(page.act("open-place", page.field(source)));
      await until(() => f.opened.length === n + 1, "a page opens");
      assert.deepEqual(f.opened[n], { paper: A, key, page: number }, source);
    }
  });

  for (const does of [
    "takes the source from another page",
    "takes its place away",
  ] as const)
    it(`still leads from a computed value to the saved page of its source while a draft ${does}`, async function () {
      const { f, object, current } = await sourcesInTwoPdfs();
      if (does === "takes the source from another page") {
        // The same pump power as the first page of the other PDF has it.
        const later = point("38", "Another run");
        later.values[absorbed] = {
          value: num("210", "mW"),
          place: sourcePlace,
        };
        const waiting = submission([later], "later");
        assert.isTrue((await submit(f.store, waiting, current)).waits);
        await f.settled();
      }
      const saved = { paper: A, key: PDF2.key, page: 1 };
      const page = await openView(f.desk);
      await page.openCard(object);
      const line = () => page.words(page.one(".data-computed", page.card!));
      const computed = computedText(f.desk, object, optical);
      says(line(), computed);
      saysNot(line(), message("computed-saved"));
      const ways = () => page.acts("open-place", page.field(absorbed));
      assert.lengthOf(ways(), 1, "one way before the draft");

      if (does === "takes its place away") {
        await page.correct();
        page.type(page.input(absorbed), "220 mW");
        await page.drawn();
        page.press(page.act("remove-place", page.field(absorbed)));
        await until(
          () => page.acts("undo-place", page.field(absorbed))[0],
          "the place is taken away",
        );
      } else {
        const take = page.act("take-fields", page.card!);
        const [tick] = page
          .all('input[type="checkbox"]', page.card!)
          .filter(
            (one) =>
              one.closest("[data-field]")?.getAttribute("data-field") ===
              absorbed,
          );
        assert.exists(tick, "a tick for the field");
        page.press(tick);
        page.press(take);
        await until(() => f.currentCard().uses, "it is taken");
      }
      await page.drawn();
      assert.isTrue(f.currentCard().draft);
      says(line(), computed, "from the saved values");
      says(line(), message("computed-saved"));
      says(line(), fieldName(f.desk.shown().fields, absorbed));

      // Every way at the source: that of the draft, where it has one, and that of the saved value.
      for (let n = 0; n < ways().length; n++) {
        page.press(ways()[n]);
        await until(() => f.opened.length === n + 1, "a page opens");
        await page.drawn();
      }
      const drafted = { paper: A, key: PDF.key, page: 0 };
      assert.sameDeepMembers(
        f.opened,
        does === "takes its place away" ? [saved] : [drafted, saved],
      );
    });

  it("computes in the card from the saved values while something is typed, says so, and saves nothing computed", async function () {
    const f = await chartDesk(
      [["one", { [power]: num("2", "W"), [rate]: num("1", "MHz") }]],
      { fields: [energy, power, rate] },
    );
    const { one } = f.objects;
    const page = await openView(f.desk);
    await page.openCard(one);
    const line = () => page.words(page.one(".data-computed", page.card!));
    const saved = computedText(f.desk, one, energy);
    says(line(), saved);
    await page.correct();
    assert.isEmpty(
      page.all(
        "input, select, textarea",
        page.one(".data-computed", page.card!),
      ),
      "it cannot be edited",
    );
    assert.equal(page.input(energy).value, "", "nor is it in the field");
    page.type(page.input(power), "4 W");
    await until(
      () => bare(line()).includes(bare(message("computed-saved"))),
      "it says of which values it is",
    );
    says(line(), saved);
    page.press(page.act("save", page.card!));
    await until(async () => {
      const [row] = (await f.store.paper(A)).rows;
      const held = row.point.values[power].value;
      return held.kind === "number" && held.number === "4";
    }, "it is saved");
    const [row] = (await f.store.paper(A)).rows;
    assert.sameMembers(Object.keys(row.point.values), [power, rate]);
    await page.drawn();
    const now = computedText(f.desk, one, energy);
    assert.notEqual(now, saved);
    says(line(), now);
    saysNot(line(), message("computed-saved"));
  });

  it("names a card by what Zotero says of the paper now, and saves what the result had", async function () {
    const f = await deskFixture();
    const live = libraryPaper("Live title A");
    const snapshot = { ...live.snapshot, firstAuthor: "Corrected", year: 2011 };
    f.papers.set(A, { ...live, snapshot });
    const [{ object }] = (await submit(f.store)).readings;
    const desk = f.newDesk();
    desk.openDataset(f.dataset);
    const page = await openView(desk);
    const card = await page.openCard(object);
    says(page.nameOf(card), "Corrected 2011");
    says(page.words(card), "Corrected 2011");
    says(page.words(card), "Live title A");
    saysNot(page.words(card), SNAPSHOT.firstAuthor);
    saysNot(page.words(card), SNAPSHOT.title);
    page.press(page.act("check", card));
    await until(
      async () => (await f.store.paper(A)).rows[0].state === "checked",
      "it is checked",
    );
    assert.deepEqual((await f.store.paper(A)).rows[0].snapshot, SNAPSHOT);
  });

  /* -------------------------------------------------- the notes --- */

  it("counts what is not in the chart by its reason, and what a caption has to say of the rest", async function () {
    const computed = (nm: string, sign: "=" | "~"): Values => ({
      [wavelength]: num(nm, "nm"),
      [power]: num("2", "W", sign),
      [rate]: num("1", "MHz"),
    });
    const f = await chartDesk(
      [
        [
          "about x",
          { [wavelength]: num("1064", "nm", "~"), [energy]: num("5", "µJ") },
        ],
        [
          "about y",
          { [wavelength]: num("1030", "nm"), [energy]: num("7", "µJ", "~") },
        ],
        ["computed", computed("1000", "=")],
        ["both", computed("1010", "~")],
        ["no x", { [energy]: num("5", "µJ") }],
        ["no y", { [wavelength]: num("1064", "nm") }],
        ["zero", { [wavelength]: num("1064", "nm"), [energy]: num("0", "µJ") }],
      ],
      {
        fields: [wavelength, energy],
        chart: chartWith({
          ...{ x: wavelength, y: energy, unit: "µJ" },
          scale: "log",
        }),
      },
    );
    // What waits is in neither.
    const later = submission([point("38", "Later")], "later");
    assert.isTrue((await submit(f.store, later)).waits);
    const page = await openChart(f.desk);
    assert.lengthOf(chartNow(f.desk.shown()).marks, 4);
    const button = () => page.act("chart-notes");
    assert.equal(page.words(button()), message("not-shown", { count: 3 }));
    const notes = await openNotes(page);
    assert.sameDeepMembers(reasonsIn(page, notes), [
      ["no-x", f.objects["no x"]],
      ["no-y", f.objects["no y"]],
      ["not-on-log", f.objects.zero],
    ]);
    assert.deepEqual(countsIn(page), [1, 2, 0, 2]);
    page.press(
      page.act("open-result", page.one('[data-reason="no-y"]', notes)),
    );
    const card = await page.cardOf(f.objects["no y"]);
    says(page.words(card), "no y");
    await closeCard(page);

    // Of the year there is nothing to say; the zero is drawn on a linear axis.
    await f.store.saveDataset(f.dataset, {
      ...f.body,
      chart: chartWith({ y: energy, unit: "µJ" }),
    });
    await page.drawn();
    assert.equal(page.words(button()), message("not-shown", { count: 1 }));
    await openNotes(page);
    assert.deepEqual(countsIn(page), [0, 2, 0, 2]);
  });

  it("has notes about the points when a computed value alone is to be told", async function () {
    const f = await chartDesk(
      [
        ["reported", { [energy]: num("5", "µJ") }],
        ["computed", { [power]: num("2", "W"), [rate]: num("1", "MHz") }],
      ],
      {
        fields: [energy, power, rate],
        chart: chartWith({ y: energy, unit: "µJ" }),
      },
    );
    const page = await openChart(f.desk);
    assert.equal(page.words(page.act("chart-notes")), message("about-points"));
    const notes = await openNotes(page);
    assert.isEmpty(reasonsIn(page, notes));
    assert.deepEqual(countsIn(page), [0, 0, 0, 1]);
  });

  it("has notes about the points when nothing is left out, and none when there is nothing to say", async function () {
    const f = await chartDesk(
      [
        ["one", { [power]: num("5", "W", "~") }],
        ["two", { [power]: num("7", "W") }],
      ],
      { chart: chartWith() },
    );
    const page = await openChart(f.desk);
    assert.equal(page.words(page.act("chart-notes")), message("about-points"));
    page.press(page.act("chart-notes"));
    const notes = await until(() => page.all(".data-chart-notes")[0], "notes");
    assert.isEmpty(page.all("[data-reason]", notes));
    assert.match(
      page.words(page.one('[data-count="about-y"]', notes)),
      /\b1\b/,
    );
    page.key("Escape");
    await until(() => !page.all(".data-chart-notes").length, "closed");
    await change(f, f.objects.one, { [power]: num("5", "W") });
    await page.drawn();
    assert.isEmpty(page.acts("chart-notes"));
  });

  it("draws what can be drawn beside a result without a value, a contradiction and a reading that waits, and leads to each that is counted", async function () {
    const f = await deskFixture({ conflict: true });
    const drawn = await byHand(
      f.store,
      "drawn",
      { [power]: num("20", "mW") },
      B,
    );
    const none = await byHand(
      f.store,
      "without a value",
      { [medium]: text("Nd:YAG") },
      B,
    );
    const later = submission([point("38", "Later")], "later", B);
    assert.isTrue((await submit(f.store, later)).waits);
    await f.settled();
    const page = await openChart(f.desk);
    const { marks, notDrawn } = chartNow(f.desk.shown());
    assert.deepEqual(
      marks.map(({ object }) => object),
      [drawn],
    );
    assert.deepEqual(notDrawn, [{ reason: "no-y", object: none }]);

    // One mark, in the figure and for the pointer and the keys.
    checkFigure(page, f.desk);
    const [{ at }] = figureNow(page, f.desk).marks;
    await page.pointAt(at);
    assert.equal(page.pointed?.object, drawn);
    for (const key of ["Home", "ArrowRight", "End", "ArrowLeft"] as const) {
      page.key(key, stopOf(page));
      await page.frames();
      assert.equal(page.pointed?.object, drawn, key);
    }

    const button = () => page.act("chart-notes");
    assert.equal(page.words(button()), message("not-shown", { count: 2 }));
    let notes = await openNotes(page);
    assert.sameDeepMembers(reasonsIn(page, notes), [
      ["no-y", none],
      ["conflict"],
    ]);
    assert.deepEqual(countsIn(page), [0, 0, 0, 0]);
    saysNot(page.words(notes), "Later", "what waits is in neither");
    page.press(
      page.act("open-result", page.one('[data-reason="no-y"]', notes)),
    );
    const card = await page.cardOf(none);
    says(page.words(card), "without a value");
    await closeCard(page);
    notes = await openNotes(page);
    await toLook(page, notes);
  });

  it("has no figure but the way to the contradiction when there is nothing else", async function () {
    const f = await deskFixture({ conflict: true });
    const page = await openChart(f.desk);
    assert.isNull(page.figure);
    says(page.words(), message("chart-empty"));
    assert.isFalse(page.usable(page.act("export")));
    assert.equal(
      page.words(page.act("chart-notes")),
      message("not-shown", { count: 1 }),
    );
    const notes = await openNotes(page);
    assert.deepEqual(reasonsIn(page, notes), [["conflict"]]);
    await toLook(page, notes);
  });

  it("says why there is no figure, turns the export off, and keeps the notes", async function () {
    const f = await chartDesk([], { fields: [medium], chart: null });
    const page = await openChart(f.desk);
    const nothing = (key: string) => {
      assert.isNull(page.figure, key);
      says(page.words(), message(key));
      assert.isFalse(page.usable(page.act("export")), key);
    };
    nothing("chart-no-field");
    await f.store.saveDataset(f.dataset, { ...f.body, fields: [power] });
    await page.drawn();
    nothing("chart-empty");
    assert.isEmpty(page.acts("chart-notes"));
    const none = await byHand(f.store, "none", { [medium]: text("Nd:YAG") });
    await page.drawn();
    nothing("chart-empty");
    assert.equal(
      page.words(page.act("chart-notes")),
      message("not-shown", { count: 1 }),
    );
    page.press(page.act("chart-notes"));
    const result = await until(() => page.acts("open-result")[0], "the result");
    assert.equal(result.dataset.object, none);
    page.key("Escape");
    await byHand(f.store, "some", { [power]: num("5", "W") });
    await page.drawn();
    checkFigure(page, f.desk);
    assert.isTrue(page.usable(page.act("export")));
  });

  /* ------------------------------------------------- the export --- */

  for (const [kind, moment] of PRESSES)
    it(`gives out the figure and the name on the screen at the press, when the desk has newer ones ${moment} it: ${kind}`, async function () {
      const f = await onPlane([["one", spot(1500, 50)]]);
      const newer = (body: DatasetBody) => ({ ...body, name: "Newer name" });
      const out = outputOf();
      const ending = hold();
      out.answer = async () => {
        await ending.promise;
        return SAVED;
      };
      const stage = staged(f.desk);
      const page = await openChart(stage.desk, out);
      const seen = treeOf(page.figure!);
      const old = figureNow(page, f.desk);
      const [oldFile, oldPicture] = [figureFile(old), await figurePicture(old)];
      // A mark is pointed at: its ring is of the window alone.
      await page.pointAt(place(1500, 50));
      assert.isNotNull(page.pointed);
      const button = await exportButton(page, kind);
      const goAhead = () =>
        stage.show((view) => ({
          ...view,
          datasets: view.datasets.map((one) =>
            one.object === f.dataset ? { ...one, body: newer(one.body) } : one,
          ),
          open: view.open && {
            ...view.open,
            body: newer(view.open.body),
            rows: view.open.rows.map((one) => {
              if (one.row.object !== f.objects.one) return one;
              const row = structuredClone(one.row);
              row.entry = "newer-entry";
              row.point.values[wavelength].value = num("1300", "nm");
              row.point.values[efficiency].value = num("20", "%");
              return { ...one, row };
            }),
          },
        }));
      if (moment === "before") {
        // The window has heard of it and draws it with the next frame: until then the user sees
        // the old figure and the old name. Nothing is waited for from here to the press.
        goAhead();
        assert.equal(stage.desk.shown().open!.body.name, "Newer name");
        assert.deepEqual(treeOf(page.figure!), seen, "the figure of before");
        says(page.told(), DATASET.name, "its name too");
        saysNot(page.told(), "Newer name", "the window has not drawn it yet");
      }
      page.press(button);
      // Or in the very turn of the press: whoever waits before the figure and the name are taken,
      // if only for a promise that is kept, gets these.
      if (moment === "after") goAhead();
      await page.frames();
      assert.notDeepEqual(treeOf(page.figure!), seen, "it is another one now");
      says(page.told(), "Newer name", "and another name");
      checkFigure(page, stage.desk);
      const kept = await until(() => out.kept[0], "it goes out");
      ending.release();
      await until(
        () =>
          footTells(page, kind === "copy" ? "figure-copied" : "figure-saved"),
        "the foot says how it ended",
      );
      assert.lengthOf(out.kept, 1);
      assert.equal(kept.kind, kind);
      if (kind !== "copy")
        assert.equal(kept.name!.replace(/\.(?:svg|png)$/, ""), DATASET.name);
      if (kind === "svg") {
        const file = new TextDecoder("utf-8", { fatal: true }).decode(
          kept.bytes,
        );
        assert.deepEqual(treeInFile(page, file), seen);
        assert.equal(file, oldFile);
      } else {
        // What goes out holds the picture alone, also when it was made again on its way.
        checkPicture(kept.bytes);
        assert.equal(await unlikePictures(page, kept.bytes, oldPicture), 0);
        const later = await figurePicture(figureNow(page, stage.desk));
        assert.isAbove(
          await unlikePictures(page, kept.bytes, later),
          100,
          "the test sees the difference",
        );
      }
    });

  it("takes away at the press what was told of the export before, also when no place is chosen then", async function () {
    const f = await onPlane([]);
    const out = outputOf();
    const page = await openChart(f.desk, out);
    const before = page.foot;
    for (const [first, end, second] of [
      ["svg", "saved", "svg"],
      ["png", "saved", "svg"],
      ["copy", "copied", "png"],
    ] as const) {
      const label = `${second} after ${first}`;
      out.answer = async () => SAVED;
      await pressExport(page, first);
      await until(() => endsTold(page).join() === end, label);
      // The dialog is open, until the user closes it without a place.
      const dialog = hold();
      out.answer = async () => {
        await dialog.promise;
        return null;
      };
      const count = out.kept.length;
      await pressExport(page, second);
      await until(() => out.kept.length > count, "a place is asked for");
      await page.frames();
      assert.isEmpty(endsTold(page), `${label}: while the dialog is open`);
      dialog.release();
      await page.drawn();
      await page.frames();
      assert.isEmpty(endsTold(page), label);
      assert.equal(page.foot, before, label);
    }
  });

  for (const how of ["fails", "succeeds"] as const)
    for (const later of ["was cancelled", "is still open"] as const)
      it(`tells that an export ${how} when it ends after another one was pressed, which ${later}`, async function () {
        const f = await onPlane([]);
        const out = outputOf();
        const page = await openChart(f.desk, out);
        for (const [kind, other, ends] of [
          ["copy", "svg", { fails: "not-copied", succeeds: "copied" }],
          ["svg", "png", { fails: "not-saved", succeeds: "saved" }],
        ] as const) {
          // One that has ended before: what is told of it goes at the next press.
          const endEarliest = await startExport(page, out, "png");
          endEarliest("succeeds");
          await until(() => endsTold(page).join() === "saved", "the earliest");

          const endFirst = await startExport(page, out, kind);
          assert.isEmpty(endsTold(page), `${kind}: gone at the press`);
          const endOther = await startExport(page, out, other);
          if (later === "was cancelled") {
            endOther("is cancelled");
            await page.drawn();
          }
          assert.isEmpty(endsTold(page), `${kind}: none has an end to tell`);

          endFirst(how);
          await until(
            () => endsTold(page).join() === ends[how],
            `${kind}: the foot says ${ends[how]}, whatever was pressed after it`,
          );
          if (later === "is still open") {
            endOther("is cancelled");
            await page.drawn();
            assert.deepEqual(
              endsTold(page),
              [ends[how]],
              `${kind}: a dialog without a place says nothing and takes nothing away`,
            );
          }
        }
      });

  for (const order of ["first", "last"] as const)
    for (const drawn of ["after each end", "only after both"] as const)
      it(`tells the ends of two exports one after the other as they come, the one pressed first ending ${order}, when the window is drawn ${drawn}`, async function () {
        const f = await onPlane([]);
        const out = outputOf();
        const page = await openChart(f.desk, out);
        for (const [howCopy, copied, howFile, saved] of [
          ["fails", "not-copied", "succeeds", "saved"],
          ["succeeds", "copied", "fails", "not-saved"],
        ] as const) {
          const endCopy = await startExport(page, out, "copy");
          assert.isEmpty(endsTold(page), "the press takes both away");
          const endFile = await startExport(page, out, "svg");
          assert.isEmpty(endsTold(page));
          const ends = [
            { end: endCopy, how: howCopy, told: copied },
            { end: endFile, how: howFile, told: saved },
          ];
          if (order === "last") ends.reverse();
          const come: string[] = [];
          for (const { end, how, told } of ends) {
            end(how);
            come.push(told);
            if (drawn === "after each end")
              await untilTold(page, come, `${told} has come`);
            else await noFrame();
          }
          await untilTold(page, come, "both have come");
        }
        // Also when nothing is told of the next one.
        const endNext = await startExport(page, out, "png");
        assert.isEmpty(endsTold(page), "the next press takes both away");
        endNext("is cancelled");
        await page.drawn();
        assert.isEmpty(endsTold(page));
      });

  for (const drawn of ["after each end", "only after both"] as const)
    it(`tells two ends of the same kind both, when the window is drawn ${drawn}`, async function () {
      const f = await onPlane([]);
      const out = outputOf();
      const page = await openChart(f.desk, out);
      const other = (name: string, whole = true) => ({
        ...{ name, whole },
        asChosen: false,
      });
      for (const pair of [
        [
          ["succeeds", "saved"],
          ["succeeds", "saved"],
        ],
        [
          ["fails", "not-saved"],
          ["fails", "not-saved"],
        ],
        [
          [other("Yb lasers (3).png"), "saved-as Yb lasers (3).png"],
          [other("Yb lasers (2).svg"), "saved-as Yb lasers (2).svg"],
        ],
        [
          [other("Yb lasers (2).png", false), "unfinished Yb lasers (2).png"],
          ["fails", "not-saved"],
        ],
      ] as [Ending, string][][]) {
        const endSvg = await startExport(page, out, "svg");
        assert.isEmpty(endsTold(page), "the press takes both away");
        const endPng = await startExport(page, out, "png");
        const come: string[] = [];
        // The one that was pressed last ends first.
        for (const [n, end] of [endPng, endSvg].entries()) {
          const [how, told] = pair[n];
          end(how);
          come.push(told);
          if (drawn === "after each end")
            await untilTold(page, come, `${told} has come`);
          else await noFrame();
        }
        await untilTold(page, come, "both have come");
      }
    });

  for (const [other, key, prepare] of OTHERS)
    for (const first of ["the end", "the other"] as const)
      for (const drawn of ["after each", "only after both"] as const)
        it(`tells the end of an export beside ${other}: ${first} comes first, the window is drawn ${drawn}`, async function () {
          const f = await onPlane([["one", spot(1500, 50)]]);
          const stage = staged(f.desk);
          const out = outputOf();
          const page = await openChart(stage.desk, out);
          const end = await startExport(page, out, "svg");
          const come = await prepare({ f, stage, page });
          assert.isEmpty(endsTold(page));
          assert.isFalse(footTells(page, key), "neither has come");
          const both = [
            {
              come: () => end("fails"),
              told: () => endsTold(page).join() === "not-saved",
            },
            { come, told: () => footTells(page, key) },
          ];
          if (first === "the other") both.reverse();
          for (const one of both) {
            one.come();
            if (drawn === "after each") await until(one.told, "it is told");
            else await noFrame();
          }
          await page.drawn();
          await page.frames();
          assert.deepEqual(endsTold(page), ["not-saved"], "the end");
          assert.isTrue(
            footTells(page, "figure-not-saved"),
            "a line of its own",
          );
          assert.isTrue(footTells(page, key), "the other");
        });

  for (const [name, { ready, act, there }] of TAKINGS) {
    it(`takes away an end that was shown: ${name}`, async function () {
      const f = await forTakings();
      const out = outputOf();
      const page = await openChart(f.desk, out);
      const end = await startExport(page, out, "svg");
      out.answer = async () => null;
      // What has to be open for it is so before the end comes, and the end is told beside it.
      await ready(page);
      await page.frames();
      end("succeeds");
      await untilTold(page, ["saved"], "it is shown");
      act(page);
      await there(page);
      await page.drawn();
      assert.isEmpty(endsTold(page));
    });

    it(`keeps an end that was never drawn, and takes it away the next time: ${name}`, async function () {
      const f = await forTakings();
      const out = outputOf();
      const page = await openChart(f.desk, out);
      const end = await startExport(page, out, "svg");
      out.answer = async () => null;
      await ready(page);
      await page.frames();
      end("succeeds");
      await noFrame();
      assert.isEmpty(endsTold(page), "the window has not drawn it");
      act(page);
      await there(page);
      await untilTold(page, ["saved"], "the next drawing shows it");
      await closeAll(page);
      assert.deepEqual(endsTold(page), ["saved"], "closing takes nothing away");
      await ready(page);
      await page.frames();
      act(page);
      await there(page);
      await page.drawn();
      assert.isEmpty(endsTold(page), "now it was shown");
    });
  }

  it("keeps the ends that were shown while a card closes, a sheet of the chart opens, a choice is made in its bar, the data change and the table comes", async function () {
    const f = await forTakings();
    const out = outputOf();
    const page = await openChart(f.desk, out);
    const end = await startExport(page, out, "svg");
    page.pressAtPlace(place(1500, 50));
    await page.cardOf(f.objects.one);
    end("succeeds");
    await untilTold(page, ["saved"], "beside the card");
    const still = async (label: string) => {
      await page.drawn();
      assert.deepEqual(endsTold(page), ["saved"], label);
    };
    await closeCard(page);
    await still("the card is closed");

    for (const [label, open] of [
      ["the sheet of the export", () => exportButton(page, "svg")],
      ["the notes", () => openNotes(page)],
      [
        "the list of marks",
        () => {
          page.pressAtPlace(place(1300, 30));
          return until(() => listed(page).length === 2, "the list");
        },
      ],
    ] as [string, () => Promise<unknown>][]) {
      await open();
      await still(label);
      await closeAll(page);
      await still(`${label} is closed`);
    }

    const drawn = page.figure;
    await change(f, f.objects.one, spot(1500, 20));
    await until(() => page.figure && page.figure !== drawn, "a new figure");
    await still("the data have changed");

    page.choose("scale", "log");
    await until(
      () => f.displayed().body.chart?.scale === "log",
      "the choice is saved",
    );
    await still("a choice in the bar");

    page.press(page.act("view-table"));
    await until(() => page.all("table")[0], "the table");
    await still("the table");
  });

  for (const shown of [true, false])
    for (const second of [
      "before the card is drawn",
      "beside the card",
    ] as const)
      it(`tells the second of two exports that ends ${second}, and the first ${shown ? "no more, which was shown" : "too, which was not shown"} when the card was opened`, async function () {
        const f = await onPlane([["one", spot(1500, 50)]]);
        const out = outputOf();
        const page = await openChart(f.desk, out);
        const endFirst = await startExport(page, out, "svg");
        const endSecond = await startExport(page, out, "copy");
        endFirst("succeeds");
        if (shown) await untilTold(page, ["saved"], "the first");
        else await noFrame();
        page.pressAtPlace(place(1500, 50));
        if (second === "beside the card") {
          await page.cardOf(f.objects.one);
          await untilTold(page, shown ? [] : ["saved"], "beside the card");
        }
        endSecond("fails");
        await page.cardOf(f.objects.one);
        await untilTold(
          page,
          shown ? ["not-copied"] : ["saved", "not-copied"],
          "the second has come",
        );
      });

  it("tells nothing of exports that end after the window has closed", async function () {
    const f = await onPlane([]);
    const out = outputOf();
    const page = await openChart(f.desk, out);
    const endCopy = await startExport(page, out, "copy");
    const endFile = await startExport(page, out, "svg");
    page.view.close();
    const { element } = page.view;
    const before = element.textContent;
    endCopy("fails");
    endFile("succeeds");
    await page.frames();
    assert.equal(element.textContent, before, "nothing is drawn any more");
    for (const root of [element, page.document.documentElement!])
      for (const end of ["not-copied", "saved"])
        saysNot(root.textContent ?? "", message(`figure-${end}`), end);
  });

  it("tells how an export has ended, and nothing when no place was chosen", async function () {
    const f = await onPlane([]);
    const out = outputOf();
    const page = await openChart(f.desk, out);
    const told = () => endsTold(page);
    const before = page.foot;
    for (const kind of ["svg", "png"] as const) {
      out.answer = async () => null;
      const count = out.kept.length;
      await pressExport(page, kind);
      await until(() => out.kept.length > count, "a place is asked for");
      await page.drawn();
      await page.frames();
      assert.isEmpty(told(), kind);
      assert.equal(page.foot, before);
    }
    const failing = async (): Promise<Saved> => {
      throw new Error("no room on the disk");
    };
    for (const [kind, answer, end] of [
      ["svg", failing, "not-saved"],
      ["svg", async () => SAVED, "saved"],
      ["png", failing, "not-saved"],
      ["png", async () => SAVED, "saved"],
      ["copy", failing, "not-copied"],
      ["copy", async () => SAVED, "copied"],
    ] as const) {
      out.answer = answer;
      await pressExport(page, kind);
      await until(() => told().join() === end, `${kind}: ${end}`);
    }
  });

  it("names the file that got another name than the user chose, and the one that is unfinished", async function () {
    const f = await onPlane([]);
    const out = outputOf();
    const page = await openChart(f.desk, out);
    for (const [kind, name, asChosen, whole, told] of [
      ["svg", "Yb lasers 1.5 um (2).svg", false, true, "saved-as"],
      ["svg", "Yb lasers.svg", true, false, "unfinished"],
      ["png", "波导 (3).png", false, true, "saved-as"],
      ["png", "波导 (4).png", false, false, "unfinished"],
      // As the user chose it: the name is not told.
      ["png", "Yb lasers.png", true, true, "saved"],
    ] as const) {
      const end = await startExport(page, out, kind);
      assert.isEmpty(endsTold(page), `${name}: gone at the press`);
      end({ name, asChosen, whole });
      await untilTold(
        page,
        [told === "saved" ? told : `${told} ${name}`],
        `${name}, and that alone`,
      );
      if (told === "saved") saysNot(page.foot, name);
    }
  });

  it("gives a file the name of the dataset without what Windows forbids", async function () {
    const f = await onPlane([]);
    const out = outputOf();
    const page = await openChart(f.desk, out);
    for (const [name, expected] of [
      ['Yb:YAG <1 W> / "thin" \\ a|b?*', /^[^<>:"/\\|?*]*$/],
      ["波导 lasers, 2026", /^波导 lasers, 2026$/],
      ["Waveguides. ", /^Waveguides$/],
      ["???", /^Chart$/],
      ["NUL", /^Chart$/],
      ["com1", /^Chart$/],
    ] as [string, RegExp][]) {
      await f.store.saveDataset(f.dataset, { ...f.body, name });
      await f.desk.settled();
      await page.drawn();
      const count = out.kept.length;
      await pressExport(page, "svg");
      const kept = await until(() => out.kept[count], "it goes out");
      const given = kept.name!.replace(/\.svg$/, "");
      assert.match(given, expected, name);
      assert.notMatch(given, /^\s|[\s.]$/, name);
      // Every letter and digit of it is still there, in its order.
      if (!/Chart/.test(given))
        assert.equal(
          given.replace(/[^\p{L}\p{N}]/gu, ""),
          name.replace(/[^\p{L}\p{N}]/gu, ""),
        );
      await until(() => footTells(page, "figure-saved"), "saved");
    }
  });
});
