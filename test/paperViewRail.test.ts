import { assert } from "chai";
import { config } from "../package.json";
import { CenterRail } from "../src/modules/centerRail";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import {
  paperDesk,
  watchPaperDesk,
  startPapers,
  stopPapers,
} from "../src/modules/paperData/paperPlugin";
import type { PaperPart } from "../src/modules/paperData/serviceContract";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import type { TrackerRuntime } from "../src/modules/trackerStore/runtimeContract";
import { getString } from "../src/utils/locale";
import { environment, addressLook } from "./paperDataFixtures";
import { cleanupDesk, deskFixture } from "./paperDeskFixtures";
import {
  fixturePlaces,
  keyStorage,
  noPictures,
  stopPaperOpening,
} from "./paperServiceFixtures";
import { until } from "./paperViewFixture";
import { pluginInstance } from "./pluginInstance";
import {
  a,
  b,
  checkSettled,
  cleanupRuntime,
  fakeLibrary,
  fixture,
  openCenter,
  recordHistory,
  running,
  unreadWorks,
  visible,
} from "./trackerStore/fixtures";
import { day, records, supported } from "./trackerStore/records";

/**
 * The rail and the two parts of the real window (decision 16), with the real part and desk
 * of the plugin over a store of the test; the citations have a real store too. V6: whatever
 * is the matter with the data, the citations open, are read and are written.
 */
describe("The view of the data: the rail and the citations", function () {
  this.timeout(60_000);
  const globals = globalThis as unknown as Record<string, unknown>;
  const path = ({ key }: typeof a) => `users/7/items/${key}`;
  let previous: Record<string, unknown>;
  let library: ReturnType<typeof fakeLibrary>;
  let runtime: TrackerRuntime;
  let win: Window;
  let extra: (() => Promise<unknown>)[];

  beforeEach(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    const plugin = pluginInstance()!;
    Object.assign(globals, { addon: plugin, ztoolkit: plugin.data.ztoolkit });
    extra = [];
    library = fakeLibrary();
    // The settings of this test; those of the profile are not touched.
    library.prefs.set(`${config.prefsPrefix}.paperData.enabled`, true);
    const papers = [a, b];
    const store = await fixture(
      records({
        papers: papers.map(({ libraryID, key }) => ({
          libraryID,
          key,
          addedAt: day(1),
        })),
        histories: papers.map(({ libraryID, key }, index) => ({
          libraryID,
          key,
          seed: `W900${index + 1}`,
          start: day(1),
          check: day(2),
          read: ["W1"],
          unread: ["W2"],
        })),
      }),
    );
    runtime = await running(store);
    await runtime.write({
      papers: papers.map((paper, index) => ({
        path: path(paper),
        coverage: supported(paper.doi, `W900${index + 1}`, day(2)),
      })),
    });
  });

  afterEach(async function () {
    try {
      disposeCitationCenter();
      await stopPapers();
      for (const end of extra.reverse()) await end();
      await cleanupDesk();
      await cleanupRuntime();
    } finally {
      library.restore();
      Object.assign(globals, previous);
    }
  });

  const open = async () => {
    win = await openCenter(library.items[0], showCitationCenter);
  };
  const entry = (name: "citations" | "data") =>
    win.document.getElementById(
      `citation-center-rail-${name}`,
    ) as HTMLButtonElement;
  const layout = () => win.document.getElementById("citation-center-layout")!;
  const all = (selector: string) =>
    [
      ...win.document.querySelectorAll<HTMLElement>(
        `#citation-center-host ${selector}`,
      ),
    ].filter((one) => visible(win, one));
  const datasets = () => all('[role="listbox"] [data-dataset]');
  const again = (): HTMLElement | undefined =>
    all('[data-act="open-again"]')[0];
  const card = () =>
    win.document.querySelector<HTMLElement>(
      '#citation-center-detail [data-citation-read-action="read"]',
    );
  const current = () =>
    (["citations", "data"] as const).filter(
      (name) => entry(name).getAttribute("aria-current") === "page",
    );
  const unread = () => visible(win, card());

  it("tells a watcher after desk changes until it unsubscribes", async function () {
    const f = await deskFixture();
    const seen: ReturnType<typeof paperDesk>[] = [];
    const end = watchPaperDesk(() => seen.push(paperDesk()));
    extra.push(async () => end());
    startPapers(() => f.part);
    const started = paperDesk();
    assert.isNotNull(started);
    await f.part.apply();
    assert.deepEqual(seen, [started], "opening the same desk adds no notice");
    f.settings.enabled = false;
    await f.part.apply();
    assert.deepEqual(seen, [started, null]);
    end();
    f.settings.enabled = true;
    await f.part.apply();
    assert.isNotNull(paperDesk());
    assert.notStrictEqual(paperDesk(), started);
    assert.deepEqual(seen, [started, null]);
  });

  /** The unread citation of the paper shows, and a press marks it in the store. */
  async function assertCitationsWork() {
    await until(unread, "the unread citation shows");
    assert.isTrue(visible(win, layout()));
    assert.isEmpty(datasets(), "the data are not in their place");
    assert.deepEqual(await unreadWorks(runtime, a), ["W2"], "it is read");
    card()!.click();
    await until(
      () =>
        checkSettled(
          runtime.projection.summary(path(a)),
          (summary) => summary?.unreadCount === 0,
        ) === true,
      "it is written",
    );
    assert.isEmpty(await unreadWorks(runtime, a));
  }

  it("tells who listens of each choice, and of none while the data are not allowed", async function () {
    await open();
    const rail = new CenterRail(win.document);
    const chosen: unknown[] = [];
    rail.choose((part) => void chosen.push(part));
    const [citations, data] = ["citations", "data"].map((name) =>
      rail.element.querySelector<HTMLButtonElement>(
        `#citation-center-rail-${name}`,
      )!,
    );
    const later = () =>
      data.getAttribute("aria-disabled") === "true" &&
      data.getAttribute("aria-describedby") ===
        rail.element.querySelector("[role=tooltip]")?.id;
    assert.isTrue(later());
    data.click();
    assert.isEmpty(chosen);
    rail.allowData(true);
    assert.notEqual(data.getAttribute("aria-disabled"), "true");
    assert.isNull(data.getAttribute("aria-describedby"), "not later any more");
    for (const one of [data, citations, data]) one.click();
    assert.deepEqual(chosen, ["data", "citations", "data"]);
    citations.click();
    rail.allowData(false);
    assert.isTrue(later());
    chosen.length = 0;
    data.click();
    assert.isEmpty(chosen);
  });

  it("opens with the citations, changes to the data, and no redraw takes that choice back", async function () {
    const f = await deskFixture();
    startPapers(() => f.part);
    await open();
    await until(unread, "the citations are there");
    assert.isTrue(visible(win, layout()));
    assert.deepEqual(current(), ["citations"]);
    assert.isNull(
      win.document.querySelector("[data-dataset]"),
      "nothing is drawn of the data before they are asked for",
    );

    entry("data").click();
    const first = await until(() => datasets()[0], "the data");
    assert.isFalse(visible(win, layout()));
    assert.deepEqual(current(), ["data"]);
    first.click();
    const selected = () =>
      datasets().map((one) => one.getAttribute("aria-selected"));
    await until(() => selected()[0] === "true", "the dataset is open");

    // The citations have something new, and the part of the data is opened again.
    await recordHistory(runtime, a, {
      seed: "W9001",
      read: ["W1", "W2"],
      unread: ["W3"],
      start: day(3),
      at: day(4),
    });
    await paperDesk()!.reopen();
    await Zotero.Promise.delay(300);
    assert.isFalse(visible(win, layout()), "the data stay");
    assert.isNotEmpty(datasets());
    assert.deepEqual(current(), ["data"]);
    assert.equal(selected()[0], "true");
  });

  it("gives the citations back as they were left", async function () {
    const f = await deskFixture();
    startPapers(() => f.part);
    await open();
    await until(unread, "the citations are there");
    // It stands for a long list, so that there is a place to keep.
    const long = win.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    long.style.cssText = "height: 4000px; flex: none";
    win.document.getElementById("citation-center-detail")!.append(long);
    let scroller: Element = long;
    while (
      !/auto|scroll/.test(win.getComputedStyle(scroller)!.overflowY) &&
      scroller !== layout()
    )
      scroller = scroller.parentElement!;
    scroller.scrollTop = 700;
    assert.equal(scroller.scrollTop, 700);
    const mine = card();
    entry("data").click();
    await until(() => datasets()[0], "the data");
    entry("citations").click();
    await until(() => visible(win, layout()), "the citations again");
    assert.isEmpty(datasets());
    assert.deepEqual(current(), ["citations"]);
    assert.equal(scroller.scrollTop, 700, "the place in the list");
    assert.strictEqual(card(), mine, "the same card, not a new list");
    entry("data").click();
    await until(() => datasets()[0], "and the data");
    entry("citations").click();
    await assertCitationsWork();
  });

  it("leaves the citations alone while the part is off, and says that the data come later", async function () {
    const f = await deskFixture();
    f.settings.enabled = false;
    library.prefs.set(`${config.prefsPrefix}.paperData.enabled`, false);
    await f.part.apply();
    startPapers(() => f.part);
    await open();
    assert.equal(entry("data").getAttribute("aria-disabled"), "true");
    const hint = entry("data").getAttribute("aria-describedby")!;
    assert.equal(
      win.document.getElementById(hint)?.textContent,
      getString("center-rail-data-later"),
    );
    entry("data").click();
    await assertCitationsWork();
  });

  it("gives the citations back when the part is switched off while its data are shown, and the data when it is on again", async function () {
    const f = await deskFixture();
    startPapers(() => f.part);
    const put = async (on: boolean) => {
      f.settings.enabled = on;
      // The settings of the test tell nobody, so the part is told here.
      library.prefs.set(`${config.prefsPrefix}.paperData.enabled`, on);
      await f.part.apply();
    };
    await open();
    entry("data").click();
    await until(() => datasets()[0], "the data");
    await put(false);
    await until(() => visible(win, layout()), "the citations come back");
    assert.deepEqual(current(), ["citations"]);
    assert.equal(entry("data").getAttribute("aria-disabled"), "true");
    entry("data").click();
    await assertCitationsWork();
    await put(true);
    await until(
      () => entry("data").getAttribute("aria-disabled") !== "true",
      "the data can be chosen again",
    );
    assert.isTrue(visible(win, layout()), "nothing changes by itself");
    entry("data").click();
    await until(() => datasets()[0], "the data of the new desk");
  });

  it("changes to the citations when Zotero asks for those of a paper", async function () {
    const f = await deskFixture();
    startPapers(() => f.part);
    await open();
    await until(unread, "the citations are there");
    const shown = () =>
      win.document.documentElement!.getAttribute("data-citation-selected-key");
    const [first, second] = [a, b].map(
      ({ libraryID, key }) => `${libraryID}:${key}`,
    );
    assert.equal(shown(), first);
    // Another paper, and then the one that is there already.
    for (const [index, paper] of [
      [1, second],
      [1, second],
      [0, first],
    ] as const) {
      entry("data").click();
      await until(() => datasets()[0], "the data");
      await showCitationCenter({
        focusedItem: library.items[index],
        view: "citations",
      });
      await until(() => visible(win, layout()), "the citations");
      assert.isEmpty(datasets());
      assert.deepEqual(current(), ["citations"]);
      await until(() => shown() === paper, "those of the paper");
    }
    await assertCitationsWork();
  });

  it("leaves the citations alone while the store of the data has stopped, and opens it again on request", async function () {
    const env = await environment();
    const release = await stopPaperOpening(env, "locked");
    let released = false;
    const free = async () => {
      if (!released) await release();
      released = true;
    };
    const part: PaperPart = createPaperPart({
      environment: env,
      settings: { enabled: () => true, service: () => false, port: () => 0 },
      keys: createPaperKeys(keyStorage()),
      library: {
        paper: async () => null,
        still: () => false,
        look: (paths) => addressLook(fixturePlaces(paths, () => false)),
      },
      text: { md5: async () => null, read: async () => null },
      pictures: noPictures,
      startService: async () => {
        throw new Error("No service belongs to this case");
      },
    });
    extra.push(() => part.close(), free);
    startPapers(() => part);
    await part.apply();
    assert.equal(part.state().state, "stopped");
    await open();
    entry("data").click();
    await until(again, "the way back");
    entry("citations").click();
    await assertCitationsWork();
    entry("data").click();
    await free();
    (await until(again, "the way back stands")).click();
    await until(() => datasets()[0], "the data are there");
    assert.isUndefined(again());
  });

  it("leaves the citations alone when the data cannot be drawn, and draws them on request", async function () {
    const f = await deskFixture();
    startPapers(() => f.part);
    const desk = paperDesk()!;
    const { shown } = desk;
    // No state of the real desk makes the drawing fail, so what it draws from fails.
    desk.shown = () => {
      throw new Error("Drawing fails on purpose");
    };
    await open();
    entry("data").click();
    await until(again, "the way back");
    entry("citations").click();
    await assertCitationsWork();
    entry("data").click();
    // What the change of the part draws has failed too before the cause is gone.
    await Zotero.Promise.delay(200);
    desk.shown = shown;
    (await until(again, "the way back stands")).click();
    await until(() => datasets()[0], "the data are there");
  });
});
