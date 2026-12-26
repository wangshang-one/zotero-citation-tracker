import { assert } from "chai";
import { config } from "../../package.json";
// Enter the Center/Map module cycle through the Center, as the app does.
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "../../src/modules/citationLibrary";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import * as access from "../../src/modules/trackerStoreAccess";
import type {
  CitationView,
  RecordBatch,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { day, supported } from "../legacyImportFixtures";
import { pluginInstance } from "../pluginInstance";
import { JOURNAL, LOW_WRITER } from "../trackerStoreFixtures";
import {
  a,
  cleanupRuntime,
  deferred,
  emptyFixture,
  fakeItem,
  fakeLibrary,
  openCenter,
  pause as pauseStep,
  reminderBadges,
  running,
  settledValue,
  until,
  visible,
} from "./fixtures";

/** The size of the user's store on 2026-12-26. */
export const PAPERS = 290;
export const UNREAD_PAPERS = 161;
/** Each paper lists this many works, 23,200 in all. */
const LISTED = 80;
/** So many of them are unread in a paper that has unread ones. */
export const UNREAD_WORKS = 6;

const keyOf = (paper: number) => "QM" + String(paper).padStart(6, "0");
const doiOf = (paper: number) => "10.1000/" + keyOf(paper).toLowerCase();
export const pathOf = (paper: number) => "users/7/items/" + keyOf(paper);
/** The works of a paper, newest first; the first ones are the unread ones. */
export const workOf = (paper: number, index: number) =>
  "W" + (100000 + paper * LISTED + index);
/** A mark of another computer, newer than all marks made here. */
const later = (sequence: number) => ({ sequence, writer: LOW_WRITER });

type Read = "citations" | "summaries";
type Rest<F> = F extends (first: never, ...rest: infer R) => unknown
  ? R
  : never;

/**
 * A store as large as the user's behind the real Citations Center: 290 monitored
 * papers, 161 of them with unread works, and the list of the first one open.
 */
export async function quietCenter() {
  const globals = globalThis as unknown as Record<string, unknown>;
  const previous = [globals.addon, globals.ztoolkit];
  const instance = pluginInstance()!;
  globals.addon = instance;
  globals.ztoolkit = instance.data.ztoolkit;
  const library = fakeLibrary();
  library.prefs.set(config.prefsPrefix + ".recentPapersLimit", 0);
  library.items.splice(0);
  for (let paper = 0; paper < PAPERS; paper++) {
    const key = keyOf(paper);
    const item = fakeItem({
      ...a,
      key,
      title: "Paper " + key,
      doi: doiOf(paper),
    });
    Object.defineProperty(item, "id", { value: 1000 + paper });
    library.items.push(item);
  }
  initializeLocalCitationLibraryIndex();

  const f = await emptyFixture();
  let store!: TrackerStore;
  /** What the store does with a read of these kinds before it answers. */
  const reads: Partial<Record<Read, () => Promise<void>>> = {};
  /** The answers of the store to the marks, in their order. */
  const marks: (boolean | Error)[] = [];
  let failMark: Error | undefined;
  f.environment.onStoreOpened = (opened) => {
    store = opened;
    const { citations, summaries, mark } = opened;
    opened.citations = async (path) => {
      const cards = await citations.call(opened, path);
      await reads.citations?.();
      return cards;
    };
    opened.summaries = async () => {
      const all = await summaries.call(opened);
      await reads.summaries?.();
      return all;
    };
    opened.mark = async (request) => {
      try {
        if (failMark) throw failMark;
        const changed = await mark.call(opened, request);
        marks.push(changed);
        return changed;
      } catch (error) {
        marks.push(error as Error);
        throw error;
      }
    };
  };
  let runtime = await running(f);
  await runtime.apply(history());
  invalidateEffectiveMonitoringIndex();
  const win = await openCenter(library.items[0], showCitationCenter);
  const { document } = win;

  function history(): RecordBatch {
    const stamp = later(10);
    const batch: Required<RecordBatch> = {
      collections: [],
      papers: [],
      works: [],
      relationships: [],
    };
    for (let paper = 0; paper < PAPERS; paper++) {
      const seed = "W" + (9000 + paper);
      batch.papers.push({
        path: pathOf(paper),
        monitored: { value: true, stamp },
        seed,
        startedAt: day(1),
        lastCheck: {
          value: { at: day(2), totalCount: LISTED, missing: [] },
          stamp,
        },
        coverage: {
          value: supported(doiOf(paper), seed, day(2)),
          stamp,
        },
      });
      for (let index = 0; index < LISTED; index++) {
        const id = workOf(paper, index);
        batch.works.push({
          id,
          facts: {
            value: {
              ...JOURNAL,
              title: "Work " + id,
              doi: null,
              publicationDate: `${2020 - Math.floor(index / 12)}-${String(12 - (index % 12)).padStart(2, "0")}-01`,
            },
            stamp,
          },
        });
        batch.relationships.push({
          paper: pathOf(paper),
          work: id,
          firstSeen: day(1),
          alert: paper < UNREAD_PAPERS && index < UNREAD_WORKS,
        });
      }
    }
    return batch;
  }

  const settled = async () => {
    for (const view of ["center-detail", "center-sidebar", "center-detail"])
      await access.whenUnreadViewSettled(win, view);
  };
  const detail = () => document.getElementById("citation-center-paper-detail");
  const list = () => document.getElementById("citation-center-paper-list")!;
  const card = (work: string) =>
    document.querySelector<HTMLElement>(
      `[data-citation-result-entry-id$="/${work}"]`,
    );
  const button = (work: string) =>
    card(work)?.querySelector<HTMLButtonElement>("[data-citation-read-action]");
  const cards = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        "[data-citation-result-entry-id]",
      ),
    ].map((one) => ({
      work: one.dataset.citationResultEntryId!.split("/").at(-1)!,
      badge: reminderBadges(win, one)[0],
      action: button(
        one.dataset.citationResultEntryId!.split("/").at(-1)!,
      )?.getAttribute("data-citation-read-action"),
    }));
  const row = (paper: number) =>
    list().querySelector<HTMLElement>(
      `[data-citation-center-paper-key$="${keyOf(paper)}"]`,
    );
  const rows = () => [
    ...list().querySelectorAll<HTMLElement>("[data-citation-center-paper-key]"),
  ];
  const filterButton = (filter: "recent" | "all" | "unread") =>
    document.getElementById(
      "citation-center-filter-" + filter,
    ) as HTMLButtonElement;
  const unreadChoice = () =>
    document.querySelector('[data-center-filter] menuitem[value="new"]')!;
  const chooseCards = (value: string) => {
    const control = document.querySelector<XULMenuListElement>(
      "[data-center-filter]",
    )!;
    control.value = value;
    const event = document.createEvent("Event");
    event.initEvent("command", true, true);
    control.dispatchEvent(event);
  };
  const state = (element: Element | null) =>
    element?.getAttribute("data-unread-availability");
  const errors = () =>
    [...document.querySelectorAll<HTMLElement>(".cc-pane-message[role=alert]")]
      .filter((message) => visible(win, message))
      .map((message) => message.textContent ?? "");
  const frame = () =>
    new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));

  /** What the store holds of a paper, read past the runtime. */
  const stored = (paper = 0): Promise<CitationView[]> =>
    store.citations(pathOf(paper));

  /** All cards, the counts and the rows say what the store holds. */
  async function equalsStore(what: string) {
    await settled();
    assert.equal(state(detail()), "current", `${what}: the list is current`);
    assert.equal(state(list()), "current", `${what}: the papers are current`);
    const truth = new Map(
      (await stored()).map(({ work, unread }) => [work, unread]),
    );
    assert.isNotEmpty(cards(), what);
    for (const { work, badge, action } of cards()) {
      const unread = truth.get(work)!;
      assert.equal(badge, unread ? "unread" : "read", `${what}: ${work}`);
      if (action) assert.equal(action, unread ? "read" : "unread", what);
      assert.isFalse(Boolean(button(work)?.disabled), `${what}: ${work} is on`);
      assert.isNull(button(work)?.getAttribute("aria-busy") ?? null, what);
    }
    const summaries = await store.summaries();
    const unread = summaries.filter(({ unreadCount }) => unreadCount).length;
    assert.include(
      filterButton("unread").textContent,
      String(unread),
      `${what}: the number of papers`,
    );
    assert.include(
      unreadChoice().getAttribute("label"),
      String([...truth.values()].filter(Boolean).length),
      `${what}: the number of works`,
    );
  }

  /** What a test holds; a failed one does not hold the end up. */
  const releases: (() => void)[] = [];
  const pause = (...args: Rest<typeof pauseStep>) => {
    const held = pauseStep(f, ...args);
    releases.push(held.release);
    return held;
  };
  /** Holds the next reads of this kind until `release`. */
  function hold(read: Read) {
    const entered = deferred();
    const released = deferred();
    reads[read] = () => {
      entered.resolve();
      return released.promise;
    };
    const release = () => {
      delete reads[read];
      released.resolve();
    };
    releases.push(release);
    return { entered: entered.promise, release };
  }

  /** Marks of another computer that a page brings; no list has them all. */
  let sequence = 1000;
  const page = (works: readonly string[], read: boolean) =>
    runtime.apply({
      works: works.map((id) => ({
        id,
        mark: { value: read, stamp: later(sequence++) },
      })),
    });
  /** A page with new facts of a work. With a DOI its card has other buttons:
   * Add to Library and the official page come before OpenAlex. */
  const doiPage = (work: string, doi: string | null) =>
    runtime.apply({
      works: [
        {
          id: work,
          facts: {
            value: {
              ...JOURNAL,
              title: "Work " + work,
              doi,
              publicationDate: "2020-12-01",
            },
            stamp: later(sequence++),
          },
        },
      ],
    });

  async function dispose() {
    access.setUnreadPublicationBatchHook(undefined);
    for (const release of releases) release();
    f.files.onStep = undefined;
    try {
      disposeCitationCenter();
      disposeLocalCitationLibraryIndex();
      await cleanupRuntime();
    } finally {
      [globals.addon, globals.ztoolkit] = previous;
      library.restore();
    }
  }

  try {
    await settled();
    chooseCards("all");
    await until(() => cards().length === 50, "the first page of the list");
    await settled();
  } catch (error) {
    const seen = `${cards().length} cards, ${rows().length} rows, ${state(detail())}, ${state(list())}, ${errors().join()}, ${document.getElementById("citation-center-detail")?.textContent?.slice(0, 600)}`;
    await dispose();
    throw new Error(`${error}: ${seen}`, { cause: error });
  }
  return {
    ...{ f, win, library, marks, reads, settled, detail, list, card, button },
    ...{ cards, row, rows, filterButton, unreadChoice, chooseCards, state },
    ...{ errors, frame, stored, equalsStore, hold, pause, page, doiPage },
    dispose,
    get runtime(): TrackerRuntime {
      return runtime;
    },
    get store() {
      return store;
    },
    failMarks(error?: Error) {
      failMark = error;
    },
    async reopen() {
      runtime = await running(f);
    },
    summary: (paper: number) =>
      settledValue(runtime.projection.summary(pathOf(paper))),
  };
}

export type QuietCenter = Awaited<ReturnType<typeof quietCenter>>;

/**
 * Everything of the window that may be seen, looked at after each change of the page and
 * in each frame. `mine` are the elements that may change: the clicked card, the row of
 * its paper and the places of the numbers. Nothing else is replaced, moves, or changes an
 * attribute or a word.
 */
export function watchWindow(win: Window, mine: string) {
  const { document } = win;
  const root = document.getElementById("citation-center-layout")!;
  const own = (node: Node) => {
    const element =
      node.nodeType === 1 ? (node as Element) : node.parentElement;
    return Boolean(element?.closest(mine));
  };
  const place = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height].map((value) => value.toFixed(2)).join(" ");
  };
  const say = (node: Node) => {
    const element =
      node.nodeType === 1 ? (node as Element) : node.parentElement;
    return `${element?.localName}#${element?.id}.${element?.className}`;
  };
  // An element that holds one of `mine` shares its words and its size.
  const others = [...root.querySelectorAll("*")].filter((one) => !own(one));
  const places = new Map(others.map((one) => [one, place(one)]));
  const looks = new Map(
    others.map((one) => [one, win.getComputedStyle(one)!.opacity]),
  );
  const words = new Map(others.map((one) => [one, one.textContent]));
  const wrong = new Map<string, number>();
  const states = new Set<string>();
  const started = Date.now();
  let frames = 0;
  const fault = (what: string) => {
    if (!wrong.has(what)) wrong.set(what, Date.now() - started);
  };
  /** The line has waited a second, by its own clock: a busy computer may take
   * longer for a mark, and then the line is right to show. */
  const waited = (line: Element) =>
    line
      .getAnimations()
      .some(({ currentTime }) => Number(currentTime ?? 0) >= 1000);
  /** The state and its line, which shows after a second only. */
  const isState = (name: string | null) =>
    name === "data-unread-availability" || name === "aria-busy";
  const isLine = (node: Node) =>
    node.nodeType === 1 &&
    (node as Element).matches('[data-unread-marker="updating"]');
  const look = (records: MutationRecord[]) => {
    const attributes = new Map<Element, Map<string, string | null>>();
    for (const record of records) {
      const target = record.target as Element;
      if (own(target) || isLine(target)) continue;
      if (record.type === "attributes") {
        const name = record.attributeName!;
        const seen = attributes.get(target) ?? new Map<string, string | null>();
        attributes.set(target, seen);
        if (!seen.has(name)) seen.set(name, record.oldValue);
        continue;
      }
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (!node || own(node) || isLine(node) || node.nodeType !== 1) continue;
        // A removed card has no place in the page any more: its own words say it.
        if ((node as Element).matches(mine)) continue;
        if (node.isConnected !== places.has(node as Element))
          fault(
            `${node.isConnected ? "another" : "no more"} ${say(node)} in ${say(target)}`,
          );
      }
      const element =
        target.nodeType === 1
          ? target
          : (record.target!.parentElement as Element);
      const text = words.get(element);
      if (
        text !== undefined &&
        !element.querySelector(mine) &&
        !element.querySelector("[data-unread-marker]") &&
        element.textContent !== text
      )
        fault(`other words in ${say(element)}`);
    }
    for (const [element, names] of attributes)
      for (const [name, old] of names)
        if (!isState(name) && element.getAttribute(name) !== old)
          fault(
            `${name} of ${say(element)}: ${old} -> ${element.getAttribute(name)}`,
          );
  };
  const observer = new win.MutationObserver(look);
  observer.observe(document.documentElement!, {
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  let running = true;
  const eachFrame = () => {
    if (!running) return;
    frames++;
    for (const host of document.querySelectorAll("[data-unread-availability]"))
      states.add(host.getAttribute("data-unread-availability")!);
    for (const [element, at] of places) {
      if (!element.isConnected) fault(`${say(element)} is gone`);
      else if (place(element) !== at)
        fault(`${say(element)} moved: ${at} -> ${place(element)}`);
      else if (win.getComputedStyle(element)!.opacity !== looks.get(element))
        fault(`${say(element)} has another opacity`);
    }
    for (const line of document.querySelectorAll("[data-unread-marker]"))
      if (visible(win, line) && !waited(line))
        fault(
          `a line shows: ${line.textContent} in ${say(line.parentElement!)}`,
        );
    win.requestAnimationFrame(eachFrame);
  };
  win.requestAnimationFrame(eachFrame);
  return {
    async end(what: string) {
      await new Promise<void>((resolve) =>
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => resolve()),
        ),
      );
      look(observer.takeRecords());
      observer.disconnect();
      running = false;
      assert.isAbove(frames, 1, `${what}: frames were looked at`);
      assert.include([...states], "updating", `${what}: the state was seen`);
      assert.isEmpty(
        [...wrong],
        `${what}, ${frames} frames: ${[...wrong]
          .slice(0, 12)
          .map(([fact, at]) => `${at} ms: ${fact}`)
          .join("; ")} (${wrong.size} in all)`,
      );
    },
  };
}
