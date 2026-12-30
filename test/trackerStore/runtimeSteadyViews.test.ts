import { windowAddress } from "../../src/modules/windowAddress";
import { assert } from "chai";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import { OpenAlexRelationshipReader } from "../../src/modules/openAlexRelationships";
import { RelationshipService } from "../../src/modules/relationshipService";
import * as access from "../../src/modules/trackerStoreAccess";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";
import { deferred, until, visible } from "./fixtures";
import { steadyLibrary, type Paper, type SteadyLibrary } from "./steadyFixture";

/** An open Zotero Craft window, its list and its Map, while single items
 * of the library change: what has nothing to do with them stays, looked at
 * after each change of the page. */
describe("the list and the Map stay while single items change", function () {
  this.timeout(60000);
  const globals = globalThis as unknown as Record<string, unknown>;
  let library: SteadyLibrary;
  let relationships: RelationshipService | undefined;
  let undo: (() => void)[];

  const doiOf = (work: string) => `10.1000/${work.toLowerCase()}`;
  const works = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const id = "W" + (index + 2);
      return { id, doi: doiOf(id) };
    });

  beforeEach(async function () {
    undo = [];
    library = await steadyLibrary();
  });

  afterEach(async function () {
    for (const step of undo.reverse()) step();
    access.setUnreadPublicationBatchHook(undefined);
    disposeCitationCenter();
    await relationships?.dispose();
    relationships = undefined;
    await library?.dispose();
  });

  /** Opens the window at a paper that these works cite. */
  async function open(
    view: "citations" | "citations-map",
    cited: readonly { id: string; doi: string }[],
    { item, doi }: Paper = library.papers.one,
  ): Promise<Window> {
    const work = (id: string) => ({
      id,
      title: "Work " + id,
      doi: id === "W9001" ? doi : cited.find((one) => one.id === id)?.doi,
      referenced_works: id === "W9001" ? [] : ["W9001"],
      cited_by_count: id === "W9001" ? cited.length : 0,
    });
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) =>
        query.kind === "work"
          ? work(query.target.kind === "id" ? query.target.value : "W9001")
          : query.kind === "citing"
            ? {
                results: cited.map(({ id }) => work(id)),
                meta: { count: cited.length, next_cursor: null },
              }
            : { results: query.ids.map(work) },
      ),
    );
    relationships = service;
    const instance = pluginInstance()!;
    globals.addon = {
      ...instance,
      data: { ...instance.data, relationships: service },
    };
    const loaded = deferred();
    let opened: Window | undefined;
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const candidate = subject as Window;
        candidate.addEventListener(
          "load",
          () => {
            if (
              candidate.document.documentURI !== windowAddress("citationCenter")
            )
              return;
            opened = candidate;
            loaded.resolve();
          },
          { once: true },
        );
      },
    };
    Services.ww.registerNotification(observer);
    try {
      await showCitationCenter({ focusedItem: item, view });
      await loaded.promise;
    } finally {
      Services.ww.unregisterNotification(observer);
    }
    await rest(opened!);
    return opened!;
  }

  async function rest(win: Window) {
    for (let round = 0; round < 3; round++) {
      await access.whenUnreadViewSettled(win, "center-detail");
      await access.whenUnreadViewSettled(win, "map");
      // The notice of changed items comes some 150 ms after them.
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  const cards = (win: Window) =>
    new Map(
      [
        ...win.document.querySelectorAll<HTMLElement>(
          "[data-citation-result-entry-id]",
        ),
      ].map((card) => [
        card.dataset.citationResultEntryId!.split("/").at(-1)!,
        card,
      ]),
    );
  const nodes = (win: Window) =>
    new Map(
      [...win.document.querySelectorAll("g[data-map-node]")].map((node) => [
        node.getAttribute("data-map-node")!.split("/").at(-1)!,
        ["map-monitored", "map-unread", "map-local"]
          .filter((mark) => node.classList.contains(mark))
          .join(" "),
      ]),
    );

  /** Runs a change and calls `look` with each change of the page. */
  async function watched(
    win: Window,
    area: string,
    look: () => void,
    change: () => unknown,
  ) {
    const observer = new win.MutationObserver(look);
    observer.observe(win.document.getElementById(area)!, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    const stop = access.subscribeTrackerAvailability(look);
    try {
      look();
      await change();
      await rest(win);
      look();
    } finally {
      stop();
      observer.disconnect();
    }
  }

  /** The cards and actions of all works but `changed` stay, also between two
   * batches of a paint; those of `changed` are there once at each look, as
   * they were or as they will be; and the list is never withdrawn. */
  async function listStays(
    win: Window,
    what: string,
    change: () => unknown,
    changed: readonly string[] = [],
  ) {
    const before = cards(win);
    const said = new Map(
      [...before].map(([id, card]) => [id, card.outerHTML] as const),
    );
    assert.isNotEmpty([...before], "the list has cards");
    const wrong = new Set<string>();
    const seen = new Map(changed.map((id) => [id, new Set<string>()] as const));
    const look = () => {
      const now = cards(win);
      const ids = [
        ...win.document.querySelectorAll<HTMLElement>(
          "[data-citation-result-entry-id]",
        ),
      ].map((card) => card.dataset.citationResultEntryId!.split("/").at(-1)!);
      for (const id of ids)
        if (ids.indexOf(id) !== ids.lastIndexOf(id))
          wrong.add(`${id} is there twice`);
      for (const [id, contents] of seen)
        if (now.has(id)) contents.add(now.get(id)!.outerHTML);
      const detail = win.document.getElementById(
        "citation-center-paper-detail",
      );
      const state = detail?.getAttribute("data-unread-availability");
      if (state !== "current") wrong.add(`the list is ${state}`);
      if (
        win.document.querySelector(
          "#citation-center-detail [data-unread-marker]",
        )
      )
        wrong.add("the list carries a marker");
      if (
        win.document.documentElement!.textContent!.includes(
          getString("reference-center-checking-library"),
        )
      )
        wrong.add("the window says that it checks the library");
      for (const [id, card] of before) {
        if (!now.has(id)) wrong.add(`${id} is gone`);
        else if (changed.includes(id)) continue;
        else if (now.get(id) !== card) wrong.add(`${id} is another card`);
        else if (card.outerHTML !== said.get(id)) wrong.add(`${id} changed`);
      }
    };
    let steps = 0;
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (view !== "center-detail") return;
      steps++;
      look();
    });
    await watched(win, "citation-center-detail", look, change);
    access.setUnreadPublicationBatchHook(undefined);
    for (const [id, contents] of seen) {
      const last = cards(win).get(id)?.outerHTML;
      for (const content of contents)
        if (content !== said.get(id) && content !== last)
          wrong.add(`${id} was neither as before nor as after`);
    }
    assert.isEmpty([...wrong], `${what}: ${[...wrong].join("; ")}`);
    if (changed.length && before.size > 20)
      assert.isAbove(steps, 0, `${what}: painted in batches`);
  }

  const inLibrary = (win: Window, id: string) =>
    Boolean(
      cards(win).get(id)?.querySelector('[data-reference-membership="local"]'),
    );

  async function setDoi({ item }: Paper, doi: string) {
    item.setField("DOI", doi);
    await item.saveTx();
  }

  for (const [length, count] of [
    ["short", 4],
    ["painted in batches", 60],
  ] as const)
    it(`a list that is ${length} keeps every card, mark and action`, async function () {
      const { papers, paper, rows, history } = library;
      await history(papers.one, works(count));
      const win = await open("citations", works(count));
      assert.lengthOf([...cards(win)], Math.min(count, 50));
      let reads = 0;
      const { citations } = library.runtime;
      library.runtime.citations = (...args) => {
        reads++;
        return citations.apply(library.runtime, args);
      };
      undo.push(() => (library.runtime.citations = citations));
      let made!: Paper;
      await listStays(win, "an item without a DOI", () =>
        paper("", [rows.second]),
      );
      await listStays(win, "an item whose DOI no shown work has", async () => {
        made = await paper("10.1000/elsewhere", [rows.second]);
      });
      await listStays(
        win,
        "an item with the DOI of W3",
        () => setDoi(made, doiOf("W3")),
        ["W3"],
      );
      assert.isTrue(inLibrary(win, "W3"));
      assert.isFalse(inLibrary(win, "W2"));
      await listStays(
        win,
        "it goes to another collection",
        async () => {
          made.item.setCollections([rows.other.id]);
          await made.item.saveTx();
        },
        ["W3"],
      );
      assert.include(cards(win).get("W3")!.textContent, rows.other.name);
      await listStays(
        win,
        "it goes into the bin",
        () => Zotero.Items.trashTx([made.item.id]),
        ["W3"],
      );
      assert.isFalse(inLibrary(win, "W3"));
      assert.equal(reads, 0, "the store is not read again");
    });

  it("a card painted anew in a long list keeps the focus between two batches", async function () {
    const { papers, paper, history } = library;
    await history(papers.one, works(60));
    const win = await open("citations", works(60));
    win.document.hasFocus = () => true;
    const focused = () =>
      win.document.activeElement
        ?.closest("[data-citation-result-entry-id]")
        ?.getAttribute("data-citation-result-entry-id")
        ?.split("/")
        .at(-1);
    cards(win).get("W3")!.querySelector("button")!.focus();
    assert.equal(focused(), "W3");
    const seen: (string | undefined)[] = [];
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (view === "center-detail") seen.push(focused());
    });
    await paper(doiOf("W3"));
    await rest(win);
    assert.isAbove(seen.length, 1, "painted in batches");
    assert.deepEqual([...new Set(seen)], ["W3"]);
    assert.equal(focused(), "W3");
  });

  it("a list that is only read keeps its cards and follows the library", async function () {
    const { paper, rows } = library;
    // The paper is not monitored, so its list comes from OpenAlex.
    const plain = await paper("10.1000/not-monitored", [rows.empty]);
    const win = await open("citations", works(3), plain);
    const before = cards(win);
    assert.lengthOf([...before], 3);
    await paper(doiOf("W3"));
    // Before the notice of the changed items comes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.isTrue(inLibrary(win, "W3"));
    await rest(win);
    assert.isTrue(inLibrary(win, "W3"));
    for (const id of ["W2", "W4"])
      assert.strictEqual(cards(win).get(id), before.get(id), id);
  });

  it("a read of the list under way still arrives, with the item that came meanwhile", async function () {
    const { papers, paper, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations", works(4));
    const { citations } = runtime;
    const entered = deferred();
    const release = deferred();
    let reads = 0;
    runtime.citations = async (...args) => {
      const read = await citations.apply(runtime, args);
      reads++;
      entered.resolve();
      await release.promise;
      return read;
    };
    undo.push(() => {
      runtime.citations = citations;
      release.resolve();
    });
    await runtime.mark({ paper: papers.one.path, work: "W2", read: true });
    await entered.promise;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const taken = reads;
    await paper();
    await paper(doiOf("W3"));
    release.resolve();
    await rest(win);
    assert.equal(reads, taken, "the read is not taken again");
    assert.isTrue(inLibrary(win, "W3"));
    assert.isFalse(inLibrary(win, "W4"));
    const detail = win.document.getElementById("citation-center-paper-detail");
    assert.equal(detail?.getAttribute("data-unread-availability"), "current");
  });

  it("an item that comes at any yield of a long list is in it at the end", async function () {
    const { papers, paper, history, runtime, unread } = library;
    // Above the size of a slice of the model, so that also these yield.
    const cited = works(520);
    await history(papers.one, cited);
    const win = await open("citations", cited);
    const made = await paper();
    const shown = [...cards(win).keys()][30];
    let yields = 0;
    let at = -1;
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (view === "center-detail" && yields++ === at)
        await setDoi(made, made.item.getField("DOI") ? "" : doiOf(shown));
    });
    let read = false;
    const again = async () => {
      yields = 0;
      read = !read;
      await runtime.mark({ paper: papers.one.path, work: "W2", read });
      await rest(win);
    };
    await again();
    const count = yields;
    assert.isAbove(count, 4, "the model and the cards were made in slices");
    for (at = 0; at < count; at++) {
      await again();
      const what = `at yield ${at} of ${count}`;
      assert.equal(
        inLibrary(win, shown),
        Boolean(made.item.getField("DOI")),
        what,
      );
      assert.lengthOf([...cards(win)], 50, what);
      assert.equal(
        win.document
          .getElementById("citation-center-paper-detail")
          ?.getAttribute("data-unread-availability"),
        "current",
        what,
      );
    }
    unread.set(papers.one.path, 519);
  });

  const resultFilter = (win: Window) =>
    win.document.querySelector<XULMenuListElement>("[data-center-filter]")!;

  it("publishes Unread requested during a slice over the saved All filter", async function () {
    const { papers, history } = library;
    await history(papers.one, works(520));
    const win = await open("citations", works(520));
    const filter = resultFilter(win);
    filter.value = "all";
    const event = win.document.createEvent("Event");
    event.initEvent("command", true, true);
    filter.dispatchEvent(event);
    await access.whenUnreadViewSettled(win, "center-detail");
    assert.equal(filter.value, "all");
    await showCitationCenter({ focusedItem: papers.two.item });
    await until(() => cards(win).has("W4"), "the other paper");
    await access.whenUnreadViewSettled(win, "center-detail");
    const release = deferred();
    undo.push(release.resolve);
    // Preparing the works and their cards yields twice in the store read.
    // Stop on the next yield, inside the result list model before publication.
    let slices = 0;
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (view !== "center-detail" || ++slices !== 3) return;
      await release.promise;
    });
    const back = showCitationCenter({ focusedItem: papers.one.item });
    await until(() => slices === 3, "first slice of the result model");
    assert.isEmpty([...cards(win)], "still building the model");
    await showCitationCenter({ focusedItem: papers.one.item, unread: true });
    await until(
      () =>
        win.document
          .getElementById("citation-center-filter-unread")
          ?.getAttribute("aria-pressed") === "true",
      "Unread reached the sidebar",
    );
    release.resolve();
    await back;
    await access.whenUnreadViewSettled(win, "center-detail");
    await until(() => cards(win).size === 50, "the list was published");
    assert.equal(resultFilter(win).value, "new");
    assert.isFalse(cards(win).has("W1"));
  });

  it("repeated Unread keeps the page, retained work and scroll", async function () {
    const { papers, history, runtime } = library;
    await history(papers.one, works(100));
    const win = await open("citations", works(100));
    const again = () =>
      showCitationCenter({ focusedItem: papers.one.item, unread: true });
    await again();
    await until(
      () => resultFilter(win).value === "new" && cards(win).size === 50,
      "Unread",
    );
    win.document
      .querySelector<HTMLButtonElement>("#citation-paper-results-more")!
      .click();
    await until(() => cards(win).size === 100, "second page");
    await runtime.mark({ paper: papers.one.path, work: "W2", read: true });
    await access.whenUnreadViewSettled(win, "center-detail");
    await until(
      () => cards(win).get("W2") && cards(win).size === 100,
      "the read work stays",
    );
    const list = win.document.getElementById("citation-center-detail")!;
    list.scrollTop = 300;
    await until(() => list.scrollTop > 0, "the reading place");
    const before = list.scrollTop;
    const row = cards(win).get("W2");
    await again();
    await access.whenUnreadViewSettled(win, "center-detail");
    assert.equal(list.scrollTop, before);
    assert.equal(cards(win).size, 100);
    assert.strictEqual(cards(win).get("W2"), row);
  });

  // Faults: the next slices are made for a window that has ended; a change of the
  // store meanwhile makes it read the list again.
  for (const changed of [false, true])
    it(`a list that is being read when its window ends goes no further${changed ? ", also after a change of the store" : ""}`, async function () {
      const { papers, history, runtime } = library;
      // Above the size of a slice of the model.
      await history(papers.one, works(520));
      const win = await open("citations", works(520));
      const { citations } = runtime;
      let reads = 0;
      runtime.citations = (...args) => {
        reads++;
        return citations.apply(runtime, args);
      };
      undo.push(() => (runtime.citations = citations));
      const entered = deferred();
      const release = deferred();
      undo.push(release.resolve);
      let slices = 0;
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-detail") return;
        slices++;
        entered.resolve();
        await release.promise;
      });
      await runtime.mark({ paper: papers.one.path, work: "W2", read: true });
      await entered.promise;
      const before = { reads, slices };
      assert.deepEqual(before, { reads: 1, slices: 1 });
      disposeCitationCenter();
      if (changed)
        await runtime.mark({ paper: papers.one.path, work: "W3", read: true });
      release.resolve();
      await until(() => win.closed, "the window is gone");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.deepEqual({ reads, slices }, before);
    });

  it("ends a registered opening before layout and opens again after restart", async function () {
    const { papers } = library;
    const opened: Window[] = [];
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    const instance = pluginInstance()!;
    globals.addon = { ...instance, data: { ...instance.data } };
    Services.ww.registerNotification(observer);
    undo.push(() => Services.ww.unregisterNotification(observer));
    const ready = () =>
      opened.filter(
        (win) =>
          !win.closed && win.document.getElementById("citation-center-layout"),
      );
    const calls = [
      showCitationCenter({ focusedItem: papers.one.item }),
      showCitationCenter({ focusedItem: papers.two.item }),
    ];
    assert.lengthOf(opened, 1, "the entries share an opening");
    calls.push(
      showCitationCenter({ focusedItem: papers.two.item, newWindow: true }),
    );
    assert.lengthOf(opened, 2, "an independent opening");
    assert.isEmpty(ready(), "construction is pending");
    let built = false;
    for (const first of opened)
      first.addEventListener("load", () => {
        built ||= Boolean(
          first.document.getElementById("citation-center-layout"),
        );
      });
    disposeCitationCenter();
    await Promise.all(calls);
    await until(() => opened.every((win) => win.closed), "shutdown finished");
    await showCitationCenter({ focusedItem: papers.two.item });
    await until(() => ready().length === 1, "a fresh window");
    assert.isFalse(built, "the old opening never finished");
    assert.lengthOf(opened, 3);
    assert.strictEqual(ready()[0], opened[2]);
  });

  /** The marks of all works but `changed` stay at each look. */
  async function mapStays(
    win: Window,
    what: string,
    change: () => unknown,
    changed: readonly string[] = [],
  ) {
    const before = nodes(win);
    assert.isNotEmpty([...before], "the Map has works");
    const wrong = new Set<string>();
    const look = () => {
      const now = nodes(win);
      for (const [id, marks] of before)
        if (!now.has(id)) wrong.add(`${id} is gone`);
        else if (
          changed.includes(id)
            ? marks.includes("unread") !== now.get(id)!.includes("unread")
            : now.get(id) !== marks
        )
          wrong.add(`${id} is "${now.get(id)}", it was "${marks}"`);
    };
    await watched(win, "citation-center-map", look, change);
    assert.isEmpty([...wrong], `${what}: ${[...wrong].join("; ")}`);
    assert.isNull(
      win.document.querySelector("#citation-center-map [data-unread-marker]"),
      `${what}: at rest nothing is being updated`,
    );
  }

  it("the Map keeps the mark of every work, also when another becomes local", async function () {
    const { papers, paper, rows, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations-map", works(5));
    const marks = nodes(win);
    assert.equal(marks.get("W2"), "map-unread");
    assert.equal(marks.get("W6"), "", "a work without an alert has no mark");
    assert.include(marks.get("W9001"), "map-monitored");
    const { citations } = runtime;
    let reads = 0;
    let hold = Promise.resolve();
    runtime.citations = async (...args) => {
      reads++;
      const read = await citations.apply(runtime, args);
      await hold;
      return read;
    };
    undo.push(() => (runtime.citations = citations));
    let made!: Paper;
    await mapStays(win, "an item without a DOI", () => paper());
    await mapStays(win, "an item whose DOI no work has", async () => {
      made = await paper("10.1000/elsewhere");
    });
    await mapStays(
      win,
      "an item with the DOI of W3",
      () => setDoi(made, doiOf("W3")),
      ["W3"],
    );
    assert.include(nodes(win).get("W3"), "map-local");
    assert.equal(reads, 0, "no paper is read again");
    // W4 becomes a monitored paper, whose own unread works are read first.
    const release = deferred();
    hold = release.promise;
    undo.push(release.resolve);
    await mapStays(
      win,
      "a monitored paper with the DOI of W4",
      async () => {
        await paper(doiOf("W4"), [rows.first]);
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(reads, 1, "its unread works are being read");
        release.resolve();
      },
      ["W4"],
    );
    assert.include(nodes(win).get("W4"), "map-monitored");
    assert.equal(reads, 1);
  });

  it("a failed first read of a new local paper takes no mark from the others", async function () {
    const { papers, paper, rows, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations-map", works(5));
    const { citations } = runtime;
    let failing = "";
    let failures = 0;
    runtime.citations = async (path) => {
      if (path !== failing) return citations.call(runtime, path);
      failures++;
      return { kind: "failed", error: new Error("The read failed") };
    };
    undo.push(() => (runtime.citations = citations));
    const map = win.document.getElementById("citation-center-map")!;
    const unavailable = getString("map-unread-unavailable", {
      args: { label: getString("result-filter-new-citations") },
    });
    const unknown = () =>
      win.document
        .getElementById("citation-center-map-footer")!
        .textContent!.includes(unavailable + ": Work W4");
    const named = () =>
      win.document
        .querySelector('g[data-map-node$="W4"]')!
        .textContent!.includes(unavailable);
    let made!: Paper;
    // Longer than the pause after which a failed read is taken again.
    await mapStays(
      win,
      "a monitored paper that cannot be read",
      async () => {
        made = await paper("", [rows.first]);
        failing = made.path;
        await setDoi(made, doiOf("W4"));
        await new Promise((resolve) => setTimeout(resolve, 2600));
      },
      ["W4"],
    );
    assert.isAbove(failures, 1, "the read was taken again and failed again");
    assert.include(nodes(win).get("W4"), "map-monitored");
    assert.isTrue(unknown(), "the window says whose state is not known");
    assert.isTrue(named(), "so does the work");
    const badge = () =>
      map.querySelector('.map-popup [data-map-state="unknown"]')?.textContent;
    map
      .querySelector('g[data-map-node$="W4"]')!
      .dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true }));
    await rest(win);
    assert.exists(
      map.querySelector(".map-popup:not([hidden])"),
      "the card is open",
    );
    assert.equal(badge(), unavailable, "so does its card");
    assert.equal(map.getAttribute("data-unread-availability"), "current");
    // All papers are read again after a write; the one still fails.
    await runtime.mark({ paper: papers.one.path, work: "W2", read: true });
    await rest(win);
    assert.notInclude(nodes(win).get("W2"), "map-unread");
    assert.include(nodes(win).get("W5"), "map-unread");
    assert.isTrue(unknown());
    failing = "";
    await mapStays(
      win,
      "it can be read again",
      () => new Promise((resolve) => setTimeout(resolve, 2600)),
      ["W4"],
    );
    assert.isFalse(unknown());
    assert.isFalse(named());
    assert.exists(
      map.querySelector(".map-popup:not([hidden])"),
      "the card is still open",
    );
    assert.isUndefined(badge());
    assert.equal(map.getAttribute("data-unread-availability"), "current");
  });

  it("the Map forgets what it read of a paper that left the graph", async function () {
    const { papers, paper, rows, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations-map", works(5));
    const made = await paper("", [rows.first]);
    const { citations } = runtime;
    let reads = 0;
    runtime.citations = (path) => {
      if (path === made.path) reads++;
      return citations.call(runtime, path);
    };
    undo.push(() => (runtime.citations = citations));
    for (const expected of [1, 2]) {
      await mapStays(win, "it comes", () => setDoi(made, doiOf("W4")), ["W4"]);
      assert.equal(reads, expected);
      await mapStays(win, "it leaves", () => setDoi(made, ""), ["W4"]);
    }
  });

  it("the Map keeps its marks while writes overlap; its line shows after a second and is not announced", async function () {
    const { papers, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations-map", works(4));
    const host = win.document.getElementById("citation-center-map")!;
    const line = () => host.querySelector<HTMLElement>("[data-unread-marker]");
    const state = () => host.getAttribute("data-unread-availability");
    const { citations } = runtime;
    const release = deferred();
    runtime.citations = async (...args) => {
      const read = await citations.apply(runtime, args);
      await release.promise;
      return read;
    };
    undo.push(() => {
      runtime.citations = citations;
      release.resolve();
    });
    const wrong = new Set<string>();
    const observer = new win.MutationObserver(() => {
      if (state() === "unavailable") wrong.add("the Map is unavailable");
      if (nodes(win).get("W3") !== "map-unread") wrong.add("W3 has no mark");
    });
    observer.observe(host, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    const began = Date.now();
    const mark = (work: string) =>
      runtime.mark({ paper: papers.one.path, work, read: true });
    await Promise.all([mark("W2"), mark("W4"), mark("W5")]);
    await until(() => state() === "updating", "the Map says its state");
    const first = line()!;
    assert.equal(first.textContent, getString("unread-state-updating"));
    let shown: number | undefined;
    while (shown === undefined && Date.now() - began < 5000) {
      await new Promise((resolve) => win.requestAnimationFrame(resolve));
      if (visible(win, line())) shown = Date.now() - began;
    }
    assert.isAtLeast(shown ?? 0, 950, "the line shows after a second");
    assert.strictEqual(line(), first, "the same line");
    assert.isFalse(first.hasAttribute("role"), "the line is not announced");
    assert.isNull(first.closest("[aria-live], [role=status]"));
    release.resolve();
    await until(() => state() === "current", "the reads arrive");
    await rest(win);
    observer.disconnect();
    assert.isEmpty([...wrong]);
    assert.isNull(line());
    const marks = nodes(win);
    for (const work of ["W2", "W4", "W5"])
      assert.notInclude(marks.get(work), "map-unread", work);
    assert.equal(marks.get("W3"), "map-unread");
  });

  it("a read of the Map under way still arrives", async function () {
    const { papers, paper, history, runtime } = library;
    await history(papers.one, works(4));
    const win = await open("citations-map", works(4));
    const { citations } = runtime;
    const entered = deferred();
    const release = deferred();
    let reads = 0;
    runtime.citations = async (...args) => {
      const read = await citations.apply(runtime, args);
      reads++;
      entered.resolve();
      await release.promise;
      return read;
    };
    undo.push(() => {
      runtime.citations = citations;
      release.resolve();
    });
    await runtime.mark({ paper: papers.one.path, work: "W2", read: true });
    await entered.promise;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const taken = reads;
    await paper();
    await paper(doiOf("W3"));
    release.resolve();
    await rest(win);
    assert.equal(reads, taken, "the read is not taken again");
    const marks = nodes(win);
    assert.notInclude(marks.get("W2"), "map-unread");
    assert.equal(marks.get("W3"), "map-unread map-local");
    assert.equal(marks.get("W4"), "map-unread");
  });

  for (const view of ["citations", "citations-map"] as const)
    it(`${view}: a scan that finds the same local items leaves it current`, async function () {
      const { papers, history, rows, scans } = library;
      await history(papers.one, works(4));
      const win = await open(view, works(4));
      const before = scans();
      const list = view === "citations";
      const said = list
        ? [...cards(win)].map(([id, card]) => [id, card.outerHTML])
        : [...nodes(win)];
      assert.isNotEmpty(said);
      rows.first.name = "First, renamed";
      await rows.first.saveTx();
      await library.settled();
      await rest(win);
      assert.isAbove(scans(), before, "the libraries were scanned");
      assert.deepEqual(
        list
          ? [...cards(win)].map(([id, card]) => [id, card.outerHTML])
          : [...nodes(win)],
        said,
      );
      const area = list ? "citation-center-detail" : "citation-center-map";
      assert.isNull(
        win.document.querySelector(`#${area} [data-unread-marker]`),
        "nothing is unavailable any more",
      );
    });
});
