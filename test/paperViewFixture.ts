/**
 * The view "Data" in the real main window, over the real desk and the real store of
 * `paperDeskFixtures.ts`. A test finds what is drawn by the roles and attributes of
 * `doc/design/PAPER_DATA_VIEW_DESIGN.md` ("Order and interface of part b") and works it
 * with the mouse and with real keys. What the design leaves open stands in `OPEN`.
 *
 * A suite takes `before(startWindow)`, `afterEach(cleanupViews)` and `after(endWindow)`.
 */
import { assert } from "chai";
import type {
  PaperPath,
  PaperStore,
  Value,
} from "../src/modules/paperData/contract";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import { createDataView } from "../src/modules/paperData/dataView";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import type {
  PaperLibrary,
  PaperPart,
} from "../src/modules/paperData/serviceContract";
import type {
  DataDesk,
  DeskView,
  FigureOutput,
} from "../src/modules/paperData/viewContract";
import type { PaperSources } from "../src/modules/paperData/zoteroDesk";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { windowAddress } from "../src/modules/windowAddress";
import { keyboard } from "./keyboard";
import { A, environment, savePoint, addressLook } from "./paperDataFixtures";
import { cleanupDesk } from "./paperDeskFixtures";
import { fixturePlaces, keyStorage, within } from "./paperServiceFixtures";
import { pluginInstance } from "./pluginInstance";
import { forgetWindowSize } from "./settingsPage";
import { cleanupRuntime, startEmptyStore } from "./trackerStore/fixtures";

/** Names that the design does not give; the tests take them from here alone. */
export const OPEN = {
  /** The foot of the view. */
  footer: "footer",
} as const;

export type By = "mouse" | "keys";
export const WAYS: By[] = ["mouse", "keys"];
type View = ReturnType<typeof createDataView>;
type Chrome = Window & typeof globalThis;

const KEYS = {
  Enter: 13,
  Escape: 27,
  " ": 32,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
} as const;

/** Attributes that say something themselves. */
const SAYING = [
  "aria-label",
  "aria-description",
  "title",
  "placeholder",
  "alt",
];
/** Attributes that let a screen reader say what stands in another element. */
const REFERENCES = [
  "aria-labelledby",
  "aria-describedby",
  "aria-details",
  "aria-activedescendant",
];

/** Waits until there is something to give. */
export async function until<T>(
  read: () => T | null | undefined | false | Promise<T | null | false>,
  what: string,
): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const found = (await read()) as T | null | undefined | false;
    if (found) return found;
    assert.isBelow(Date.now(), deadline, what);
    await Zotero.Promise.delay(20);
  }
}

/** A result that the user has entered: checked, and without a place. Gives its object. */
export async function byHand(
  store: PaperStore,
  name: string,
  values: Record<string, Value>,
  paper: PaperPath = A,
): Promise<string> {
  const view = await savePoint(
    store,
    {
      name,
      why: "other",
      values: Object.fromEntries(
        Object.entries(values).map(([field, value]) => [
          field,
          { value, place: null },
        ]),
      ),
    },
    paper,
  );
  return view.rows.find(({ point }) => point.name === name)!.object;
}

/**
 * A desk of the test over the real one, for a state or an answer that the real one cannot be
 * brought to here; the test says which. `calls` names all that the view asks of it.
 */
export function staged(real: DataDesk) {
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const acts: Partial<DataDesk> = {};
  let change = (view: DeskView) => view;
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const own: Partial<DataDesk> = {
    shown: () => change(real.shown()),
    watch(listener) {
      listeners.add(listener);
      const end = real.watch(listener);
      return () => {
        listeners.delete(listener);
        end();
      };
    },
  };
  const desk = new Proxy(real, {
    get(target, name: keyof DataDesk) {
      return (...given: unknown[]) => {
        calls.push(name);
        const work = acts[name] ?? own[name] ?? target[name];
        return (work as unknown as (...given: unknown[]) => unknown)(...given);
      };
    },
  });
  return {
    desk,
    acts,
    calls,
    listeners,
    tell,
    show(next: (view: DeskView) => DeskView) {
      change = next;
      tell();
    },
  };
}

/** One view that is drawn in the window. */
export class Page {
  private readonly strike: ReturnType<typeof keyboard>;
  readonly document: Document;

  constructor(
    readonly win: Chrome,
    readonly view: View,
    private readonly desk: DataDesk,
  ) {
    this.document = win.document;
    this.strike = keyboard(win);
  }

  /* ------------------------------------------------------------ time --- */

  async frames(count = 3): Promise<void> {
    for (let n = 0; n < count; n++)
      await new Promise<void>((resolve) =>
        this.win.requestAnimationFrame(() => resolve()),
      );
  }
  /** What the desk knows by now is drawn. */
  async drawn(): Promise<void> {
    await within(this.desk.settled(), "the desk has settled");
    await this.frames();
  }

  /* ------------------------------------------------------ what is seen --- */

  css = (element: Element, pseudo?: string) =>
    this.win.getComputedStyle(element, pseudo)!;
  seen(element: Element): boolean {
    return (
      element.getClientRects().length > 0 &&
      this.css(element).visibility === "visible"
    );
  }
  all(
    selector: string,
    root: Document | Element = this.document,
  ): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>(selector)].filter((one) =>
      this.seen(one),
    );
  }
  one(selector: string, root?: Document | Element): HTMLElement {
    const found = this.all(selector, root);
    assert.lengthOf(found, 1, selector);
    return found[0];
  }
  /** The texts that are seen, each as it stands, and what is typed. */
  pieces(root: Element = this.view.element): string[] {
    return [root, ...root.querySelectorAll("*")]
      .filter((one) => this.seen(one))
      .flatMap((one) => [
        ...[...one.childNodes]
          .filter((node) => node?.nodeType === 3)
          .map((node) => node!.nodeValue ?? ""),
        // The entry of a menu.
        one.getAttribute("label") ?? "",
        one.matches("input:not([type=checkbox]):not([type=radio]), textarea")
          ? (one as HTMLInputElement).value
          : "",
      ])
      .map(plain)
      .filter(Boolean);
  }
  words = (root?: Element) => this.pieces(root).join(" ");
  /** The elements to which attributes of an element lead, seen or not. */
  referred(element: Element, names: string[] = REFERENCES): Element[] {
    return names
      .flatMap((name) => element.getAttribute(name)?.split(/\s+/) ?? [])
      .flatMap((id) => (id && this.document.getElementById(id)) || []);
  }
  /** The words, and what a screen reader or the pointer gets besides, also from elsewhere. */
  told(root: Element = this.view.element): string {
    const said = (one: Element) =>
      SAYING.map((name) => plain(one.getAttribute(name) ?? ""));
    const all: Element[] = [root, ...root.querySelectorAll("*")];
    const names = all
      .filter((one) => this.seen(one))
      .flatMap((one) => [
        ...said(one),
        ...this.referred(one).flatMap((other) => [
          plain(other.textContent ?? ""),
          ...[other, ...other.querySelectorAll("*")].flatMap(said),
        ]),
      ]);
    return [this.words(root), ...names.filter(Boolean)].join(" ");
  }
  /** What an element says to a screen reader by what stands in it, without what is kept from it. */
  spokenText(root: Element): string {
    // One that is hidden itself is still read where another element leads to it.
    const seen = this.seen(root);
    const read = (one: Element): string => {
      if (one !== root) {
        if (one.getAttribute("aria-hidden") === "true") return "";
        const { display, visibility } = this.css(one);
        if (seen && (display === "none" || visibility !== "visible")) return "";
      }
      const label = one.getAttribute("aria-label") || one.getAttribute("alt");
      if (label?.trim()) return label;
      const made = (pseudo: string) =>
        /^"(.*)"$/.exec(this.css(one, pseudo).content)?.[1] ?? "";
      const within = [...one.childNodes].map((node) =>
        node?.nodeType === 1
          ? read(node as Element)
          : node?.nodeType === 3
            ? (node.nodeValue ?? "")
            : "",
      );
      return [made("::before"), ...within, made("::after")].join(" ");
    };
    return plain(read(root));
  }
  /** What the elements say to which this attribute of an element leads. */
  private saidBy = (element: Element, name: string) =>
    plain(
      this.referred(element, [name])
        .map((one) => this.spokenText(one))
        .join(" "),
    );
  /** The texts that stand in parts which are read out by themselves when they change. */
  readOut(root: Document | Element = this.view.element): string[] {
    const live =
      '[aria-live]:not([aria-live="off"]), [role=status], [role=alert], [role=log]';
    return this.all(live, root)
      .filter((one) => !one.closest('[aria-hidden="true"]'))
      .map((one) => this.spokenText(one))
      .filter(Boolean);
  }
  /** What is read out by itself, anywhere in the window, because of some work. */
  async heard(work: () => Promise<unknown>): Promise<string[]> {
    const said: string[] = [];
    let before = this.readOut(this.document);
    const listen = () => {
      const now = this.readOut(this.document);
      said.push(...now.filter((text) => !before.includes(text)));
      before = now;
    };
    const observer = new this.win.MutationObserver(listen);
    observer.observe(this.document.documentElement!, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    try {
      await work();
    } finally {
      observer.disconnect();
    }
    listen();
    return said;
  }
  /** The name of a part for a screen reader: `aria-labelledby` comes before `aria-label`. */
  nameOf(element: Element): string {
    return (
      this.saidBy(element, "aria-labelledby") ||
      plain(
        element.getAttribute("aria-label") ||
          (element.querySelector("caption")?.textContent ?? ""),
      )
    );
  }
  /** Its description, `aria-describedby` first, and the details to which it leads. */
  descriptionOf(element: Element): string[] {
    return [
      this.saidBy(element, "aria-describedby") ||
        plain(
          element.getAttribute("aria-description") ||
            element.getAttribute("title") ||
            "",
        ),
      this.saidBy(element, "aria-details"),
    ];
  }
  /** What is drawn there and is neither a letter nor a digit nor a mere colour. */
  signs(root: Element): string {
    return [root, ...root.querySelectorAll("*")]
      .filter((one) => this.seen(one))
      .flatMap((one) => [
        ...(one.localName === "svg" ? [one.outerHTML] : []),
        ...[...one.childNodes]
          .filter((node) => node?.nodeType === 3)
          .map((node) => plain(node!.nodeValue ?? "")),
        ...[undefined, "::before", "::after"].flatMap((pseudo) => {
          const style = this.css(one, pseudo);
          return [
            ...["background-image", "mask-image"].map((name) =>
              style.getPropertyValue(name),
            ),
            pseudo ? style.content.replace(/^"|"$/g, "") : "",
          ].filter((value) => !["none", "normal"].includes(value));
        }),
      ])
      .filter(
        (text) =>
          text &&
          (/^url|gradient|^<svg/.test(text) || !/[\p{L}\p{N}]/u.test(text)),
      )
      .join(" ")
      .trim();
  }
  /** `data-state`, on the element itself or in it. */
  stateOf(element: Element): string | null {
    return (
      element.getAttribute("data-state") ??
      element.querySelector("[data-state]")?.getAttribute("data-state") ??
      null
    );
  }

  /* ----------------------------------------------------- mouse and keys --- */

  usable(element: Element): boolean {
    return (
      !(element as HTMLButtonElement).disabled &&
      element.getAttribute("aria-disabled") !== "true" &&
      !element.closest("[inert]")
    );
  }
  /** The mouse at the middle of what is seen; nothing may lie over it. */
  press(element: Element): void {
    const what = this.told(element) || String(element.outerHTML).slice(0, 200);
    assert.isTrue(this.usable(element), `it can be pressed: ${what}`);
    const middle = () => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return [left + width / 2, top + height / 2] as const;
    };
    const free = () =>
      element.contains(this.document.elementFromPoint(...middle()));
    for (const block of ["nearest", "center"] as const)
      if (!free())
        element.scrollIntoView({
          block,
          inline: "nearest",
          behavior: "instant",
        });
    assert.isTrue(free(), `nothing lies over it: ${what}`);
    this.pressAt(...middle());
  }
  pressAt(clientX: number, clientY: number): void {
    const target = this.document.elementFromPoint(clientX, clientY)!;
    const { MouseEvent, PointerEvent } = this.win;
    const at = { bubbles: true, cancelable: true, view: this.win };
    const send = (type: string) => {
      const given = { ...at, detail: 1, clientX, clientY };
      return target.dispatchEvent(
        type.startsWith("pointer")
          ? new PointerEvent(type, given)
          : new MouseEvent(type, given),
      );
    };
    send("pointerdown");
    // The platform gives the focus with the press.
    if (send("mousedown")) {
      const taking = target.closest(
        "button, input, select, textarea, [tabindex]",
      ) as HTMLElement | null;
      taking?.focus();
    }
    for (const type of ["pointerup", "mouseup", "click"]) send(type);
  }
  /** A real key, on this element or on what has the focus. */
  key(key: keyof typeof KEYS, on?: HTMLElement): void {
    if (on) {
      on.focus();
      assert.strictEqual(
        this.document.activeElement,
        on,
        `it takes the focus: ${this.told(on)}`,
      );
    }
    this.strike(key, KEYS[key]);
  }
  use(element: HTMLElement, by: By = "mouse"): void {
    if (by === "mouse") return this.press(element);
    assert.isTrue(this.usable(element), this.told(element));
    this.key("Enter", element);
  }
  /** Mouse and key on something that may be out of use: nothing is to come of it. */
  tryBoth(element: HTMLElement): void {
    element.click();
    element.focus();
    // A button that is `disabled` does not take the focus; the key would go elsewhere.
    if (this.document.activeElement === element)
      this.strike("Enter", KEYS.Enter);
  }
  /** Types a text in place of what stands there. */
  type(input: HTMLElement, text: string): void {
    input.focus();
    (input as HTMLInputElement).value = text;
    input.dispatchEvent(new this.win.InputEvent("input", { bubbles: true }));
  }

  /* --------------------------------------------------------- the parts --- */

  acts = (name: string, root?: Document | Element) =>
    this.all(`[data-act="${name}"]`, root);
  act = (name: string, root?: Document | Element) =>
    this.one(`[data-act="${name}"]`, root);
  /** The buttons of this name in what shows a result, a reading or a paper. */
  actsOf = (name: string, of: "object" | "paper", what: string) =>
    this.acts(name).filter(
      (button) =>
        button.closest(`[data-${of}]`)?.getAttribute(`data-${of}`) === what,
    );
  /** The button of one entry under "To look at". */
  actOf(name: string, of: "object" | "paper", what: string): HTMLElement {
    const found = this.actsOf(name, of, what);
    assert.lengthOf(found, 1, `${name} of ${what}`);
    return found[0];
  }
  answers = (root: Element = this.document.documentElement!) =>
    this.all("[data-answer]", root).map((line) => line.dataset.answer!);

  get datasets() {
    return this.all('[role="listbox"] [data-dataset]');
  }
  get table(): HTMLElement {
    const found = this.all("table").filter(
      (table) => !table.closest('[role="dialog"]'),
    );
    assert.lengthOf(found, 1, "the table");
    return found[0];
  }
  get heads() {
    return this.all("th[data-field]", this.table).map(
      (head) => head.dataset.field!,
    );
  }
  head = (field: string) =>
    this.one(`th[data-field="${field}"] button`, this.table);
  get rows() {
    return this.all("tr[data-paper]", this.table);
  }
  /** The results in the order that is drawn. */
  get objects() {
    return this.rows.flatMap(({ dataset }) => dataset.object || []);
  }
  row = (object: string) => this.one(`tr[data-object="${object}"]`, this.table);
  /** The row of a paper that has no result. */
  paperRow(paper: PaperPath): HTMLElement {
    const found = this.rows.filter(
      ({ dataset }) => dataset.paper === paper && !dataset.object,
    );
    assert.lengthOf(found, 1, `the row of ${paper}`);
    return found[0];
  }
  cell = (object: string, field: string) =>
    this.one(`[data-field="${field}"]`, this.row(object));
  marked = (row: Element) => row.getAttribute("aria-selected") === "true";

  /** The card; null: none is open. */
  get card(): HTMLElement | null {
    const found = this.all('[role="dialog"][data-paper]');
    assert.isAtMost(found.length, 1, "one card at most");
    return found[0] ?? null;
  }
  /** Opens the card of a row, on its first cell. */
  async openCard(object: string, by: By = "mouse"): Promise<HTMLElement> {
    const row = this.row(object) as HTMLTableRowElement;
    if (by === "mouse") this.press(row.cells[0]);
    else this.key("Enter", row);
    return this.cardOf(object);
  }
  cardOf = (object: string) =>
    until(
      () => this.card?.dataset.object === object && this.card,
      "the card of the result",
    );
  /** A field of the card, not the one of a reading that waits, which has a tick. */
  field(id: string): HTMLElement {
    const found = this.all(`[data-field="${id}"]`, this.card!).filter(
      (one) =>
        !one.matches('input[type="checkbox"]') &&
        !one.querySelector('input[type="checkbox"]') &&
        !one.parentElement!.closest(`[data-field="${id}"]`),
    );
    assert.lengthOf(found, 1, `the field ${id} of the card`);
    return found[0];
  }
  input = (id: string) =>
    this.one(
      "input:not([type=checkbox]):not([type=radio]), textarea",
      this.field(id),
    ) as HTMLInputElement;
  /** `by-hand` was pressed: a card of the paper without a result. Gives its empty name. */
  async newPoint(paper: PaperPath): Promise<HTMLInputElement> {
    const card = await until(() => this.card, "a card without a result");
    assert.equal(card.dataset.paper, paper);
    assert.isNotOk(card.dataset.object, "it has no result");
    const name = this.one(
      '[data-input="point-name"]',
      card,
    ) as HTMLInputElement;
    assert.equal(name.value, "");
    return name;
  }
  /** "Correct": the values of the card become fields to type in. */
  async correct(by?: By): Promise<void> {
    this.use(this.act("correct", this.card!), by);
    await until(
      () =>
        this.all("[data-field] :is(input, select, textarea)", this.card!)[0],
      "editable fields",
    );
    await this.frames();
  }
  question = () =>
    until(() => this.all('[role="alertdialog"]')[0], "the question");
  /** What shows a result, a reading or a paper beside the table and the card. */
  beside(selector: string): HTMLElement[] {
    return this.all(selector).filter(
      (one) => !one.closest('table, [role="dialog"][data-paper]'),
    );
  }

  /** The papers in the list of papers: their entries have the ticks. */
  get listed(): string[] {
    return this.all("[data-paper]")
      .filter((one) => this.ticks(one).length > 0)
      .map(({ dataset }) => dataset.paper!);
  }
  proposed(paper: PaperPath): HTMLElement {
    const found = this.all(`[data-paper="${paper}"]`).filter(
      (one) => this.ticks(one).length > 0,
    );
    assert.lengthOf(found, 1, `${paper} in the list of papers`);
    return found[0];
  }
  ticks = (root: Element) =>
    this.all('input[type="checkbox"]', root) as HTMLInputElement[];
  /** What scrolls an element. */
  scrollerOf(element: Element): Element {
    for (
      let one: Element | null = element;
      one && this.document.documentElement !== one;
      one = one.parentElement
    )
      if (
        /auto|scroll/.test(this.css(one).overflowY) &&
        one.scrollHeight > one.clientHeight + 200
      )
        return one;
    return assert.fail("it can be scrolled") as never;
  }

  /* --------------------------------------------------------- the chart --- */

  /** "Chart" in the toolbar was pressed; what the desk knows by now is drawn in it. */
  async toChart(by?: By): Promise<void> {
    this.use(this.act("view-chart"), by);
    await until(() => this.all(".data-chart-bar")[0], "the bar of the chart");
    await this.drawn();
  }
  get chart(): HTMLElement {
    return this.one(".data-chart");
  }
  /** The figure in the chart, not what lies over it; null: there is none. */
  get figure(): SVGSVGElement | null {
    const found: SVGSVGElement[] = [
      ...this.view.element.querySelectorAll(".data-chart svg"),
    ].filter(
      (one) =>
        !one.closest(".data-chart-over") &&
        !one.parentElement?.closest("svg") &&
        this.seen(one),
    );
    assert.isAtMost(found.length, 1, "one figure at most");
    return found[0] ?? null;
  }
  /** Where a place of the figure, in units of its viewBox, is in the window. */
  inWindow({ x, y }: { x: number; y: number }): [number, number] {
    const { a, b, c, d, e, f } = this.figure!.getScreenCTM()!;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  /** The mouse comes to a place of the figure, and nothing is pressed. */
  async pointAt(place: { x: number; y: number }): Promise<void> {
    const [clientX, clientY] = this.inWindow(place);
    const target = this.document.elementFromPoint(clientX, clientY);
    assert.exists(target, "the place is seen");
    const { MouseEvent, PointerEvent } = this.win;
    const given = {
      bubbles: true,
      cancelable: true,
      view: this.win,
      clientX,
      clientY,
    };
    for (const type of ["pointerover", "pointermove"])
      target!.dispatchEvent(new PointerEvent(type, given));
    for (const type of ["mouseover", "mousemove"])
      target!.dispatchEvent(new MouseEvent(type, given));
    await this.frames();
  }
  /** The mouse comes there and presses at once; nothing may lie over the chart. */
  pressAtPlace(place: { x: number; y: number }): void {
    const at = this.inWindow(place);
    assert.isTrue(
      this.chart.contains(this.document.elementFromPoint(...at)),
      "nothing lies over the chart there",
    );
    void this.pointAt(place);
    this.pressAt(...at);
  }
  /** The mark that is pointed at or has the focus: its result and its text; null: none. */
  get pointed(): { object: string; text: string; told: string } | null {
    const texts = this.all(".data-chart-text");
    const rings = this.view.element.querySelectorAll(".data-chart-ring");
    assert.equal(rings.length, texts.length, "ring and text come together");
    if (!texts.length) return null;
    assert.lengthOf(texts, 1, "one text at the pointer");
    const [text] = texts;
    assert.exists(text.closest(".data-chart-over"), "over the figure");
    const { object } = text.dataset;
    assert.exists(object, "the text has the result of its mark");
    return {
      object: object!,
      text: this.words(text),
      told: this.told(text),
    };
  }
  select = (name: string) =>
    this.one(`[data-input="chart-${name}"]`) as HTMLSelectElement;
  options = (name: string): HTMLOptionElement[] => [
    ...this.select(name).querySelectorAll<HTMLOptionElement>("option"),
  ];
  /** A choice of the user in the bar of the chart. */
  choose(name: string, value: string): void {
    const select = this.select(name);
    assert.include(
      this.options(name).map((option) => option.value),
      value,
      name,
    );
    select.focus();
    select.value = value;
    for (const type of ["input", "change"])
      select.dispatchEvent(new this.win.Event(type, { bubbles: true }));
  }
  get foot(): string {
    return this.words(this.one(OPEN.footer, this.view.element));
  }
}

/** Without the signs that isolate a text of Fluent, and with one space each. */
export const plain = (text: string) =>
  text
    .replace(/[\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const globals = globalThis as unknown as Record<string, unknown>;
const views = new Set<View>();
const parts = new Set<PaperPart>();
let previous: Record<string, unknown>;
let win: Chrome | undefined;

export async function startWindow(): Promise<void> {
  previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
  const plugin = pluginInstance()!;
  Object.assign(globals, { addon: plugin, ztoolkit: plugin.data.ztoolkit });
  await startEmptyStore();
}

export async function endWindow(): Promise<void> {
  disposeCitationCenter();
  await cleanupRuntime();
  Object.assign(globals, previous);
}

function closeViews(): void {
  for (const view of views) {
    view.close();
    view.element.remove();
  }
  views.clear();
}

export async function cleanupViews(): Promise<void> {
  closeViews();
  for (const part of parts) assert.equal(await part.close(), "closed");
  parts.clear();
  await cleanupDesk();
}

/** A new main window; the one before is closed. */
export async function openWindow(): Promise<Chrome> {
  closeViews();
  disposeCitationCenter();
  forgetWindowSize();
  const type = "zoterocraft:citation-center";
  const known = new Set([...Services.wm.getEnumerator(type)]);
  await showCitationCenter();
  const opened = await until(
    () =>
      ([...Services.wm.getEnumerator(type)] as unknown as Chrome[]).find(
        (one) =>
          !known.has(one as never) &&
          one.document.documentURI === windowAddress("citationCenter") &&
          one.document.querySelector("[data-center-refresh]"),
      ),
    "the main window opens",
  );
  opened.resizeTo(1500, 900);
  await until(() => opened.innerWidth > 1300, "a wide window");
  win = opened;
  return opened;
}

/**
 * Draws the desk in the main window, in place of the view before; the first case opens the
 * window. The citations give their place, as the rail does it (paperViewRail.test.ts).
 */
export async function openView(
  desk: DataDesk,
  sources?: PaperSources,
  output?: FigureOutput,
): Promise<Page> {
  closeViews();
  const shown = win && !win.closed ? win : await openWindow();
  const { document } = shown;
  const part = (name: string) =>
    document.getElementById(`citation-center-${name}`) as HTMLElement;
  part("layout").style.display = "none";
  const view = createDataView(document, desk, sources, output);
  views.add(view);
  part("host").append(view.element);
  view.show();
  const page = new Page(shown, view, desk);
  await page.drawn();
  return page;
}

/** A desk whose store has no dataset yet. */
export async function emptyDesk(): Promise<DataDesk> {
  const library: PaperLibrary = {
    paper: async () => null,
    still: () => false,
    look: (paths) => addressLook(fixturePlaces(paths, () => false)),
  };
  const text = { md5: async () => null, read: async () => null };
  const part = createPaperPart({
    environment: await environment(),
    settings: { enabled: () => true, service: () => false, port: () => 0 },
    keys: createPaperKeys(keyStorage()),
    library,
    text,
    startService: async () => {
      throw new Error("No service belongs to these cases");
    },
  });
  parts.add(part);
  await part.apply();
  return createDataDesk({
    part,
    library,
    text,
    papersIn: async () => [],
    openPdf: async () => {},
  });
}
