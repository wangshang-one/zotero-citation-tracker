import { shownView } from "../centerToolbar";
import { assert } from "chai";
import {
  pathOf,
  quietCenter,
  UNREAD_PAPERS,
  UNREAD_WORKS,
  watchWindow,
  workOf,
  type QuietCenter,
} from "./quietFixture";
import * as access from "../../src/modules/trackerStoreAccess";
import { stopTrackerRuntime } from "../../src/modules/trackerStore/runtime";
import { getString } from "../../src/utils/locale";
import { check } from "../trackerStoreFixtures";
import { deferred, until, visible } from "./fixtures";
import { day } from "./records";

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
// The strings are there once the plugin runs, not while this file loads.
const updating = () => getString("unread-state-updating");
const unavailable = () => getString("unread-state-unavailable");

/** The work of the focus tests. */
const clicked = workOf(0, 2);

/** A mark of a work as read or unread in the real Citations Center, on a store as large
 * as the user's: nothing but the clicked card and what follows from it changes. */
describe("marking a work read or unread disturbs nothing else", function () {
  this.timeout(60000);
  let center: QuietCenter;

  beforeEach(async function () {
    center = await quietCenter();
  });

  afterEach(async function () {
    await center?.dispose();
  });

  const line = (host: Element | null) =>
    host?.querySelector<HTMLElement>(":scope > [data-unread-marker]") ?? null;
  /** The list had its cards, and was not unavailable, whenever the page changed. */
  function watchCards(least = 50) {
    const { win, cards, state, detail } = center;
    const wrong = new Set<string>();
    const look = () => {
      const count = win.document.querySelectorAll(
        "[data-citation-result-entry-id]",
      ).length;
      if (count < least) wrong.add(`only ${count} cards`);
      if (state(detail()) === "unavailable")
        wrong.add("the list is unavailable");
    };
    look();
    const observer = new win.MutationObserver(look);
    observer.observe(win.document.getElementById("citation-center-detail")!, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    return (what: string) => {
      look();
      observer.disconnect();
      assert.isEmpty([...wrong], what);
      assert.isAtLeast(cards().length, least, what);
    };
  }

  // Case 1.
  for (const read of [true, false])
    for (const papers of ["unread", "all"] as const)
      it(`one mark as ${read ? "read" : "unread"} changes its card and the numbers alone, the papers on ${papers}`, async function () {
        const { win, button, card, filterButton, settled } = center;
        filterButton(papers).click();
        await settled();
        const work = workOf(0, 2);
        if (!read) {
          button(work)!.click();
          await center.equalsStore("the mark before");
        }
        const scroller = win.document.getElementById("citation-center-detail")!;
        scroller.scrollTop = 150;
        await center.frame();
        await center.frame();
        const top = scroller.scrollTop;
        assert.isAbove(top, 0, "the list is scrolled");
        win.document.hasFocus = () => true;
        const old = button(work)!;
        assert.equal(
          old.getAttribute("data-citation-read-action"),
          read ? "read" : "unread",
        );
        old.focus();
        const own = card(work)!;
        const place = own.getBoundingClientRect().top;
        const watch = watchWindow(
          win,
          [
            `[data-citation-result-entry-id$="/${work}"]`,
            '[data-citation-center-paper-key$="QM000000"]',
            "#citation-center-filter-unread",
            "[data-center-filter]",
          ].join(", "),
        );
        old.click();
        await until(
          () =>
            button(work)?.getAttribute("data-citation-read-action") ===
            (read ? "unread" : "read"),
          "the card shows the mark",
        );
        await settled();
        await watch.end("one mark");
        await center.equalsStore("the mark");
        assert.equal(scroller.scrollTop, top, "the reading position stays");
        assert.strictEqual(card(work), own, "the row itself stays");
        assert.strictEqual(button(work), old, "and its button");
        assert.equal(own.getBoundingClientRect().top, place);
        assert.strictEqual(
          win.document.activeElement,
          old,
          "the clicked button has the focus",
        );
      });

  // Decision 4: the focus, with a list that is painted in batches.
  for (const overtaken of [true, false])
    for (const elsewhere of [undefined, "the papers", "another card"] as const)
      it(`the focus after a mark, ${overtaken ? "its paint overtaken by a page of the synchronization" : "its paint not overtaken"}${elsewhere ? `, the user having gone to ${elsewhere}` : ""}`, async function () {
        const { win, button, filterButton, state, detail } = center;
        const { document } = win;
        document.hasFocus = () => true;
        const work = workOf(0, 2);
        const other = workOf(0, 5);
        const action = () =>
          button(work)?.getAttribute("data-citation-read-action");
        const batch = deferred();
        const release = deferred();
        let held = false;
        // The first batch is painted, with the marked card, and others are left.
        access.setUnreadPublicationBatchHook(async ({ view }) => {
          if (view !== "center-detail" || held || action() !== "unread") return;
          held = true;
          batch.resolve();
          await release.promise;
        });
        const old = button(work)!;
        old.focus();
        assert.strictEqual(document.activeElement, old);
        old.click();
        let page: Promise<unknown> | undefined;
        try {
          await until(() => held, "the first batch is painted");
          await batch.promise;
          assert.strictEqual(button(work), old, "the clicked card stays");
          if (overtaken) page = center.page([workOf(0, 1)], true);
          assert.equal(state(detail()), "updating");
          if (elsewhere)
            (elsewhere === "the papers"
              ? filterButton("all")
              : button(other)!
            ).focus();
        } finally {
          release.resolve();
        }
        await page;
        await center.equalsStore("the mark");
        if (overtaken)
          assert.equal(
            button(workOf(0, 1))!.getAttribute("data-citation-read-action"),
            "unread",
            "the page is shown",
          );
        assert.strictEqual(
          document.activeElement,
          elsewhere === "the papers"
            ? filterButton("all")
            : button(elsewhere ? other : work),
          elsewhere
            ? "the focus stays where the user put it"
            : "the button in the place of the clicked one has the focus",
        );
      });

  // Decision 4: the focus is on the same action of the same work, or on nothing
  // that acts.
  const wanted = (work: string) =>
    `the read button of ${work}, not ${say(center.win.document.activeElement)}`;
  const say = (element: Element | null) =>
    `${element?.localName} "${element?.localName === "button" ? element.textContent : ""}" in ${element?.closest("[data-citation-result-entry-id]")?.getAttribute("data-citation-result-entry-id")}`;
  /** Waits for the first batch with the new card of the clicked one, and
   * holds the paint there. */
  function holdBatch() {
    const release = deferred();
    let held = false;
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (
        view !== "center-detail" ||
        held ||
        center.button(clicked)?.getAttribute("data-citation-read-action") !==
          "unread"
      )
        return;
      held = true;
      await release.promise;
    });
    return {
      entered: () => until(() => held, "the first batch is painted"),
      release: () => release.resolve(),
    };
  }
  /** The focus is on an element that does nothing, and Tab goes on in the
   * list. */
  function restsIn(host: Element | null) {
    const { win } = center;
    const active = win.document.activeElement!;
    assert.strictEqual(active, host, say(active));
    assert.isFalse(active.matches("button, a, input"), say(active));
    const next = Services.focus.moveFocus(
      win as unknown as mozIDOMWindowProxy,
      active,
      Services.focus.MOVEFOCUS_FORWARD!,
      0,
    );
    assert.isTrue(host!.contains(next), "Tab goes on there: " + say(next));
  }
  const pane = () =>
    center.win.document.getElementById("citation-center-detail");

  for (const how of [
    "that overtakes the paint",
    "that comes with the mark",
    "without a click",
  ] as const)
    it(`a page ${how} gives the card more buttons: the focus is on the read button`, async function () {
      const { win, button, card, doiPage } = center;
      win.document.hasFocus = () => true;
      const buttons = () => card(clicked)!.querySelectorAll("button").length;
      const before = buttons();
      const batch = holdBatch();
      button(clicked)!.focus();
      let page: Promise<unknown>;
      try {
        if (how === "without a click") page = doiPage(clicked, "10.1000/new");
        else {
          button(clicked)!.click();
          if (how === "that overtakes the paint") await batch.entered();
          page = doiPage(clicked, "10.1000/new");
        }
      } finally {
        batch.release();
      }
      await page;
      await center.equalsStore(how);
      assert.isAbove(buttons(), before, "the card has more buttons");
      assert.strictEqual(
        win.document.activeElement,
        button(clicked),
        wanted(clicked),
      );
    });

  for (const overtaken of [true, false])
    it(`the clicked work leaves the list${overtaken ? " while it is painted" : ""}: the focus is on no button`, async function () {
      const { f, win, button, card, runtime } = center;
      win.document.hasFocus = () => true;
      const listed = (await center.stored())
        .map((one) => one.work)
        .filter((id) => id !== clicked);
      const leaves = () =>
        runtime.recordCheck(
          check(f.files, pathOf(0), listed, { seed: "W9000", at: day(3) }),
        );
      const batch = holdBatch();
      button(clicked)!.focus();
      button(clicked)!.click();
      let left: Promise<unknown>;
      try {
        if (overtaken) await batch.entered();
        left = leaves();
      } finally {
        batch.release();
      }
      await left;
      await center.equalsStore("the check");
      assert.isNull(card(clicked), "the card is gone");
      restsIn(pane());
    });

  for (const gone of [false, true])
    it(`the return to a paper whose card has other buttons now: the focus is on ${gone ? "the card, as its action is gone" : "the same action"}`, async function () {
      const { win, button, card, row, doiPage } = center;
      win.document.hasFocus = () => true;
      const add = () =>
        card(clicked)!.querySelector<HTMLButtonElement>(
          '[data-card-action="add"]',
        );
      if (gone) {
        await doiPage(clicked, "10.1000/new");
        await center.settled();
        add()!.focus();
        assert.strictEqual(win.document.activeElement, add()!);
      } else button(clicked)!.focus();
      row(1)!.click();
      await until(
        () => Boolean(button(workOf(1, 0))),
        "the list of the other paper",
      );
      await center.settled();
      await doiPage(clicked, gone ? null : "10.1000/new");
      row(0)!.click();
      await until(() => Boolean(card(clicked)), "the list is back");
      await center.equalsStore("the return");
      if (gone) {
        assert.isNull(add(), "a work without a DOI cannot be added");
        restsIn(card(clicked));
      } else {
        assert.exists(add(), "the card has more buttons");
        assert.strictEqual(
          win.document.activeElement,
          button(clicked),
          wanted(clicked),
        );
      }
    });

  it("a click is over once the user has gone elsewhere, also when that is left again before the next paint", async function () {
    const { win, button, filterButton } = center;
    win.document.hasFocus = () => true;
    const batch = holdBatch();
    button(clicked)!.focus();
    button(clicked)!.click();
    let page: Promise<unknown>;
    try {
      await batch.entered();
      filterButton("all").focus();
      filterButton("all").blur();
      page = center.page([workOf(0, 1)], true);
    } finally {
      batch.release();
    }
    await page;
    await center.equalsStore("the mark");
    assert.isFalse(
      pane()!.contains(win.document.activeElement),
      say(win.document.activeElement),
    );
  });

  it("the user goes to another card that the new list leaves out: the focus is on no button", async function () {
    const { f, win, button, card, runtime } = center;
    win.document.hasFocus = () => true;
    const other = workOf(0, 5);
    const listed = (await center.stored())
      .map((one) => one.work)
      .filter((id) => id !== other);
    await center.page([clicked], true);
    await center.settled();
    const batch = holdBatch();
    button(clicked)!.focus();
    const left = runtime.recordCheck(
      check(f.files, pathOf(0), listed, { seed: "W9000", at: day(3) }),
    );
    try {
      await batch.entered();
      assert.exists(card(other), "the old card is there until the end");
      assert.strictEqual(win.document.activeElement, button(clicked)!);
      button(other)!.focus();
      assert.strictEqual(win.document.activeElement, button(other)!);
    } finally {
      batch.release();
    }
    await left;
    await center.equalsStore("the check");
    assert.isNull(card(other), "the card is gone");
    restsIn(pane());
  });

  it("the user leaves a button for nothing: a page that paints its card anew does not bring the focus back", async function () {
    const { win, button, doiPage } = center;
    win.document.hasFocus = () => true;
    const old = button(clicked)!;
    old.focus();
    old.blur();
    // A row that is only marked keeps its elements: this page adds a button.
    await doiPage(clicked, "10.1000/new");
    await center.equalsStore("the page");
    assert.isFalse(old.isConnected, "the card is painted anew");
    assert.isFalse(
      pane()!.contains(win.document.activeElement),
      say(win.document.activeElement),
    );
  });

  it("the store stops while the focus is on a read button: the focus is on its card, as the button is off", async function () {
    const { win, button, card } = center;
    win.document.hasFocus = () => true;
    const commit = center.pause(
      "before-commit",
      new Error("the disk failed on purpose"),
    );
    button(clicked)!.focus();
    button(clicked)!.click();
    await commit.entered;
    commit.release();
    await until(() => center.runtime.stopped, "the store stopped");
    await until(() => center.errors().length > 0, "the error is said");
    await center.settled();
    assert.isTrue(button(clicked)!.disabled, "no mark is offered");
    restsIn(card(clicked));
  });

  it("the return to a work below the first batch: the focus is on it once it is painted", async function () {
    const { win, card, row } = center;
    win.document.hasFocus = () => true;
    const work = workOf(0, 30);
    // Its official page is greyed: it has no DOI.
    const button = () =>
      card(work)?.querySelector<HTMLButtonElement>("button:enabled") ?? null;
    button()!.focus();
    assert.strictEqual(win.document.activeElement, button());
    row(1)!.click();
    await until(
      () => Boolean(center.button(workOf(1, 0))),
      "the list of the other paper",
    );
    await center.settled();
    row(0)!.click();
    await until(() => Boolean(card(work)), "the list is back");
    await center.equalsStore("the return");
    assert.strictEqual(
      win.document.activeElement,
      button(),
      say(win.document.activeElement),
    );
  });

  // Two windows of the headless Zotero take turns as the active one, so these
  // cases use the window's own `hasFocus`.
  const inFront = (window: Window) =>
    (Services.focus.activeWindow as unknown) === window &&
    window.document.hasFocus();
  async function goTo(window: Window) {
    window.focus();
    await until(() => inFront(window), "the window is in front");
  }

  for (const [what, back] of [
    ["its card is painted anew", "the button in its place"],
    ["its card is marked", "its button"],
    ["its button is on again", "the button"],
    ["its work leaves the list", "the pane"],
  ] as const)
    it(`the user is in another window while ${what}: back in the window the focus is on ${back}`, async function () {
      const { f, win, button, card, runtime, doiPage } = center;
      const main = Zotero.getMainWindow();
      const listed = (await center.stored())
        .map((one) => one.work)
        .filter((id) => id !== clicked);
      const { mark } = runtime;
      const written = deferred();
      runtime.mark = async (...args) => {
        await written.promise;
        return back === "the button" ? false : mark.apply(runtime, args);
      };
      const old = button(clicked)!;
      try {
        await goTo(win);
        old.focus();
        old.click();
        await until(
          () => win.document.activeElement !== old,
          "the button that is off has lost the focus",
        );
        await goTo(main);
        if (back === "the pane")
          await runtime.recordCheck(
            check(f.files, pathOf(0), listed, { seed: "W9000", at: day(3) }),
          );
        // A row that is only marked keeps its elements: this page adds a button.
        if (back === "the button in its place")
          await doiPage(clicked, "10.1000/new");
        written.resolve();
        await until(
          () =>
            back === "the button"
              ? !old.disabled
              : button(clicked)?.getAttribute("data-citation-read-action") !==
                "read",
          what,
        );
      } finally {
        written.resolve();
        runtime.mark = mark;
      }
      await center.equalsStore(what);
      assert.equal(
        old.isConnected,
        back === "the button" || back === "its button",
      );
      assert.isTrue(inFront(main), "the other window stays in front");
      assert.isFalse(win.document.hasFocus());
      await goTo(win);
      if (back === "the pane") {
        assert.isNull(card(clicked));
        restsIn(pane());
      } else
        assert.strictEqual(
          win.document.activeElement,
          button(clicked),
          wanted(clicked),
        );
    });

  it("the user comes back to the window while its list is painted: the focus waits for the work", async function () {
    const { win, card, row } = center;
    const work = workOf(0, 30);
    // Its official page is greyed: it has no DOI.
    const button = () =>
      card(work)?.querySelector<HTMLButtonElement>("button:enabled") ?? null;
    await goTo(win);
    button()!.focus();
    row(1)!.click();
    await until(
      () => Boolean(center.button(workOf(1, 0))),
      "the list of the other paper",
    );
    await center.settled();
    await goTo(Zotero.getMainWindow());
    const release = deferred();
    let held = false;
    access.setUnreadPublicationBatchHook(async ({ view }) => {
      if (view !== "center-detail" || held || !card(clicked)) return;
      held = true;
      await release.promise;
    });
    try {
      row(0)!.click();
      await until(() => held, "the first batch is painted");
      assert.isNull(card(work), "the work is not painted yet");
      await goTo(win);
      await center.frame();
      const { activeElement } = win.document;
      assert.isFalse(pane()!.contains(activeElement), say(activeElement));
    } finally {
      release.resolve();
    }
    await center.equalsStore("the return");
    assert.strictEqual(
      win.document.activeElement,
      button(),
      say(win.document.activeElement),
    );
  });

  // Case 2.
  for (const clicks of [2, 4])
    for (const pauseMs of [0, 15])
      it(`${clicks} clicks ${pauseMs ? pauseMs + " ms apart" : "at once"} are all carried out and no card goes`, async function () {
        const { f, button, marks, runtime } = center;
        const stop = watchCards();
        // Each write lasts long enough that the next one waits at its settlement.
        f.files.onStep = async () => wait(20);
        const others = new Set<HTMLElement>();
        const works = Array.from({ length: clicks }, (_, index) =>
          workOf(0, index),
        );
        for (const work of works) {
          const control = button(work)!;
          assert.isFalse(control.disabled, `${work} can be clicked`);
          others.add(control);
          control.click();
          assert.isTrue(control.disabled, "the clicked button is off");
          assert.equal(control.getAttribute("aria-busy"), "true");
          if (pauseMs) await wait(pauseMs);
        }
        for (const control of others)
          if (control.isConnected)
            assert.equal(
              control.getAttribute("aria-busy"),
              "true",
              "a button is busy until its card is new",
            );
        await until(() => marks.length === clicks, "all marks are written");
        await center.settled();
        f.files.onStep = undefined;
        await center.equalsStore("after the clicks");
        stop("while the marks were written");
        assert.deepEqual(marks, Array(clicks).fill(true));
        const stored = await center.stored();
        for (const work of works)
          assert.isFalse(stored.find((one) => one.work === work)!.unread, work);
        assert.strictEqual(center.runtime, runtime);
      });

  // Case 3.
  for (const order of [
    "the page first",
    "the mark first",
    "the page while the mark is read again",
    "the mark while the page is read again",
  ] as const)
    it(`a mark and a page of the synchronization overlap, ${order}: the cards stay`, async function () {
      const { button, state, detail } = center;
      const stop = watchCards();
      const mine = workOf(0, 0);
      const theirs = [workOf(0, 1), workOf(0, 3), workOf(1, 0)];
      const states = new Set<string>();
      const mark = async () => {
        const control = button(mine)!;
        assert.isFalse(control.disabled, "the mark is offered");
        control.click();
      };
      const page = async () => void center.page(theirs, true);
      const [first, second] = order.startsWith("the page")
        ? order.endsWith("again")
          ? [mark, page]
          : [page, mark]
        : order.endsWith("again")
          ? [page, mark]
          : [mark, page];
      const note = () => states.add(state(detail())!);
      if (order.endsWith("again")) {
        const reread = center.hold("summaries");
        await first();
        await reread.entered;
        note();
        await second();
        await wait(20);
        note();
        reread.release();
      } else {
        const commit = center.pause("after-commit");
        await first();
        await commit.entered;
        note();
        await second();
        // The first write settles while the second waits.
        const next = center.hold("summaries");
        commit.release();
        await next.entered;
        await wait(20);
        note();
        next.release();
      }
      await until(
        () =>
          center.marks.length === 1 &&
          state(detail()) === "current" &&
          button(mine)?.getAttribute("data-citation-read-action") === "unread",
        "the new cards",
      );
      await center.equalsStore(order);
      stop(order);
      assert.deepEqual([...states], ["updating"], "the state says it");
      const stored = await center.stored();
      for (const work of [mine, theirs[0], theirs[1]])
        assert.isFalse(stored.find((one) => one.work === work)!.unread, work);
    });

  // Case 4.
  for (const overlapped of [false, true])
    it(`a long read shows one line after a second, which moves nothing${overlapped ? ", also when writes overlap meanwhile" : ""}`, async function () {
      const { win, button, detail, list, rows, state } = center;
      const scroller = win.document.getElementById("citation-center-detail")!;
      const places = () =>
        [
          ...win.document.querySelectorAll(
            "#citation-center-layout button, .cc-card",
          ),
        ].map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return [x, y, width, height].join(" ");
        });
      assert.isNotEmpty(rows());
      scroller.scrollTop = 200;
      await center.frame();
      await center.frame();
      const before = places();
      const reread = center.hold("summaries");
      const hosts = () => [detail()!, list()];
      const began = Date.now();
      button(workOf(0, 0))!.click();
      await until(
        () => hosts().every((host) => state(host) === "updating"),
        "the state is said at once",
      );
      const lines = hosts().map(line);
      assert.isTrue(
        lines.every((one) => one?.textContent === updating()),
        "the lines are there",
      );
      for (const host of hosts())
        assert.equal(host.getAttribute("aria-busy"), "true");
      let shown: number | undefined;
      let next = 250;
      while (shown === undefined && Date.now() - began < 5000) {
        await center.frame();
        const now = Date.now() - began;
        if (hosts().some((host) => visible(win, line(host)))) shown = now;
        else if (overlapped && now > next && next < 900) {
          next += 300;
          button(workOf(0, next < 600 ? 1 : 2))?.click();
        }
        assert.deepEqual(places(), before, "nothing moves");
      }
      assert.isDefined(shown, "the line shows");
      assert.isAtLeast(shown!, 950, "not before a second");
      if (overlapped) assert.isAtLeast(next, 850, "writes were submitted");
      await until(
        () => hosts().every((host) => visible(win, line(host))),
        "both lines show",
      );
      // The state went on, so the second was counted from its beginning.
      assert.deepEqual(hosts().map(line), lines, "the same lines");
      for (const one of lines) {
        const delays = one!
          .getAnimations()
          .map((animation) => animation.effect!.getComputedTiming().delay);
        assert.deepEqual(delays, [1000], "a delay of the stylesheet");
        assert.isFalse(one!.hasAttribute("role"), "the line is not announced");
        assert.isNull(one!.closest("[aria-live], [role=status]"));
      }
      const at = lines[0]!.getBoundingClientRect();
      const pane = scroller.getBoundingClientRect();
      assert.isTrue(
        at.top >= pane.top - 1 && at.bottom <= pane.bottom && at.height > 0,
        "the line stands in the pane, also when the list is scrolled",
      );
      assert.deepEqual(places(), before, "nothing moved");
      reread.release();
      await center.equalsStore("the read arrived");
      assert.deepEqual(hosts().map(line), [null, null], "the lines are gone");
      for (const host of hosts())
        assert.isFalse(host.hasAttribute("aria-busy"));
    });

  // Case 5.
  it("a mark that fails gives its button back and says the error", async function () {
    const { button, errors, marks } = center;
    const stop = watchCards();
    const work = workOf(0, 0);
    center.failMarks(new Error("the mark failed on purpose"));
    const old = button(work)!;
    old.click();
    assert.isTrue(old.disabled);
    await until(() => errors().length > 0, "the error is said");
    assert.include(errors().join(), "the mark failed on purpose");
    center.failMarks();
    assert.instanceOf(marks[0], Error);
    await center.equalsStore("nothing is marked");
    assert.equal(
      button(work)!.getAttribute("data-citation-read-action"),
      "read",
    );
    button(work)!.click();
    await until(() => marks.length === 2, "the button works again");
    await center.equalsStore("the second try");
    stop("a failed mark");
  });

  it("a read that fails is said at once, without cards, until one succeeds", async function () {
    const { win, button, cards, detail, reads, state } = center;
    reads.citations = async () => {
      throw new Error("the read failed on purpose");
    };
    button(workOf(0, 0))!.click();
    await until(() => state(detail()) === "unavailable", "it is said");
    assert.isEmpty(cards(), "the cards are gone");
    const said = line(detail())!;
    assert.isTrue(visible(win, said), "without a delay");
    assert.equal(said.textContent, unavailable());
    assert.equal(said.getAttribute("role"), "status", "and announced");
    assert.isFalse(detail()!.hasAttribute("aria-busy"));
    delete reads.citations;
    await center.runtime.write({});
    await center.equalsStore("the next read");
    assert.isNull(line(detail()));
  });

  // Case 6.
  it("nothing read under an earlier runtime is kept or current under a later one", async function () {
    const { store } = access.unreadReadStamp({});
    const stamp = { store };
    const said = () => access.unreadAvailability(stamp);
    assert.equal(said(), "current");
    await center.runtime.write({});
    assert.equal(said(), "updating", "kept until a later read replaces it");
    await center.runtime.write({});
    await center.runtime.write({});
    assert.equal(said(), "updating", "whatever number of writes");
    const last = access.unreadReadStamp({});
    await stopTrackerRuntime();
    assert.equal(said(), "unavailable", "the stop ends what is not current");
    assert.equal(
      access.unreadAvailability(last),
      "current",
      "what is current stays at a stop alone",
    );
    await center.reopen();
    const opened = access.unreadReadStamp({});
    for (const old of [stamp, last])
      assert.equal(access.unreadAvailability(old), "unavailable");
    const write = center.runtime.write({});
    for (const old of [stamp, last])
      assert.equal(access.unreadAvailability(old), "unavailable");
    assert.equal(access.unreadAvailability(opened), "updating");
    await write;
    assert.equal(access.unreadAvailability(last), "unavailable");
  });

  it("a read of the runtime before does not come back after the next opening", async function () {
    const { button, cards, detail, state } = center;
    const reread = center.hold("citations");
    const work = workOf(0, 0);
    button(work)!.click();
    await reread.entered;
    const stopped = stopTrackerRuntime();
    reread.release();
    await stopped;
    assert.notEqual(state(detail()), "updating", "no read is under way");
    assert.isEmpty(cards(), "a stopped store shows no list");
    const next = center.hold("citations");
    await center.reopen();
    await next.entered;
    assert.equal(state(detail()), "unavailable", "nothing is kept");
    assert.isEmpty(cards());
    next.release();
    await until(() => state(detail()) === "current", "the new read");
    await center.equalsStore("under the next runtime");
  });

  it("another paper is chosen while a mark is read again: its list shows nothing of the first", async function () {
    const { win, button, row, detail, state } = center;
    const reread = center.hold("summaries");
    button(workOf(0, 0))!.click();
    await reread.entered;
    const foreign = new Set<string>();
    const look = () => {
      for (const card of win.document.querySelectorAll<HTMLElement>(
        "[data-citation-result-entry-id]",
      )) {
        const work = card.dataset.citationResultEntryId!.split("/").at(-1)!;
        if (Number(work.slice(1)) < Number(workOf(1, 0).slice(1)))
          foreign.add(work);
      }
    };
    row(1)!.click();
    assert.equal(state(detail()), "unavailable", "its list is not read yet");
    const observer = new win.MutationObserver(look);
    observer.observe(win.document.getElementById("citation-center-detail")!, {
      childList: true,
      subtree: true,
    });
    look();
    reread.release();
    await until(() => state(detail()) === "current", "the list of the other");
    await center.settled();
    look();
    observer.disconnect();
    assert.isEmpty([...foreign], "no card of the first paper");
    assert.exists(button(workOf(1, 0)), "the cards of the other");
  });

  // Case 7.
  for (const settles of [false, true])
    it(`a choice of papers while they are updating is carried out at once${settles ? ", also when the write settles meanwhile" : ""}`, async function () {
      const { win, button, filterButton, list, rows, state } = center;
      const keys = () => rows().filter((row) => visible(win, row)).length;
      const pressed = () =>
        (["all", "unread"] as const).filter(
          (filter) =>
            filterButton(filter).getAttribute("aria-pressed") === "true",
        );
      const painted = async () =>
        access.whenUnreadViewSettled(win, "center-sidebar");
      const agree = (filter: "all" | "unread", count: number, what: string) => {
        assert.deepEqual(pressed(), [filter], what);
        assert.equal(state(list()), "updating", what);
        assert.equal(keys(), count, what);
        if (filter === "unread")
          assert.isTrue(
            rows().every(
              (row) =>
                row.getAttribute("data-citation-center-read-state") ===
                "unread",
            ),
            what,
          );
      };
      const reread = center.hold("summaries");
      const commit = settles ? center.pause("after-commit") : undefined;
      button(workOf(0, 0))!.click();
      await (commit?.entered ?? reread.entered);
      await until(() => state(list()) === "updating", "the papers update");
      let batches = 0;
      access.setUnreadPublicationBatchHook(async ({ view }) => {
        if (view !== "center-sidebar" || batches++) return;
        // The write settles between two batches of the chosen rows.
        commit?.release();
        if (commit) await reread.entered;
      });
      assert.isFalse(filterButton("unread").disabled, "Unread can be chosen");
      filterButton("unread").click();
      await until(() => keys() === UNREAD_PAPERS, "the unread papers");
      agree("unread", UNREAD_PAPERS, "Unread");
      assert.isAbove(batches, 1, "a long list is painted in batches");
      access.setUnreadPublicationBatchHook(undefined);
      filterButton("all").click();
      await until(() => keys() === center.library.items.length, "all papers");
      agree("all", center.library.items.length, "All");
      filterButton("unread").click();
      await until(() => keys() === UNREAD_PAPERS, "the unread papers again");
      reread.release();
      await painted();
      await center.equalsStore("the next read");
      assert.deepEqual(pressed(), ["unread"]);
      assert.equal(keys(), UNREAD_PAPERS);
    });

  it("a choice of cards while they are updating is carried out at once", async function () {
    const { win, button, cards, chooseCards, detail, state, unreadChoice } =
      center;
    const reread = center.hold("summaries");
    button(workOf(0, 0))!.click();
    await reread.entered;
    assert.equal(state(detail()), "updating");
    assert.isFalse(
      unreadChoice().hasAttribute("disabled"),
      "Unread Citations can be chosen",
    );
    chooseCards("new");
    await until(() => cards().length === UNREAD_WORKS, "the unread works");
    assert.isTrue(cards().every(({ badge }) => badge === "unread"));
    assert.equal(state(detail()), "updating", "they are the kept ones");
    chooseCards("all");
    await until(() => cards().length === 50, "the first page again");
    chooseCards("new");
    reread.release();
    await center.equalsStore("the next read");
    assert.equal(
      win.document.querySelector<XULMenuListElement>("[data-center-filter]")!
        .value,
      "new",
    );
    assert.equal(cards().length, UNREAD_WORKS, "the read one stays in view");
  });

  it("a store that stops while a mark waits: the errors are said, all actions are off, nothing is busy", async function () {
    const { win, button, errors } = center;
    const commit = center.pause(
      "before-commit",
      new Error("the disk failed on purpose"),
    );
    button(workOf(0, 0))!.click();
    await commit.entered;
    button(workOf(0, 1))!.click();
    commit.release();
    await until(() => center.runtime.stopped, "the store stopped");
    await until(() => errors().length > 0, "the error is said");
    await center.settled();
    const actions = [
      ...win.document.querySelectorAll<HTMLButtonElement>(
        "[data-citation-read-action]",
      ),
    ];
    assert.lengthOf(actions, UNREAD_WORKS, "the cards are read from the store");
    assert.isTrue(
      actions.every(({ disabled }) => disabled),
      "no mark is offered",
    );
    assert.isEmpty(
      actions.filter((action) => action.hasAttribute("aria-busy")),
      "nothing is busy",
    );
  });

  it("the last unread work of a paper: its row stays while it is selected and leaves then", async function () {
    const { filterButton, row, rows, button, summary } = center;
    // All but one of the works of the paper are read already.
    await center.page(
      Array.from({ length: UNREAD_WORKS - 1 }, (_, index) =>
        workOf(0, index + 1),
      ),
      true,
    );
    filterButton("unread").click();
    await center.settled();
    assert.equal(rows().length, UNREAD_PAPERS);
    const stop = watchCards();
    button(workOf(0, 0))!.click();
    await until(
      () =>
        button(workOf(0, 0))?.getAttribute("data-citation-read-action") ===
        "unread",
      "the mark",
    );
    await center.equalsStore("no unread work is left");
    stop("the last mark");
    assert.equal(summary(0)?.unreadCount, 0);
    assert.exists(row(0), "the row stays while it is selected");
    assert.include(
      filterButton("unread").textContent,
      String(UNREAD_PAPERS - 1),
    );
    row(1)!.click();
    await until(() => !row(0), "the row leaves");
    assert.equal(rows().length, UNREAD_PAPERS - 1);
  });

  // The list on the left (doc/design/MAIN_WINDOW_DESIGN.md, rule 8).
  it("a mark made elsewhere changes the number of its row in place: the row, the scroll and the focus stay", async function () {
    const { win, row, rows, list, filterButton, settled, frame } = center;
    win.document.hasFocus = () => true;
    filterButton("all").click();
    await settled();
    const before = rows();
    const own = row(120)!;
    const scroller = list().querySelector(".cc-paper-rows")!;
    own.scrollIntoView({ block: "center" });
    own.focus();
    await frame();
    const top = scroller.scrollTop;
    assert.isAbove(top, 0, "the list is scrolled");
    const place = own.getBoundingClientRect().top;
    const number = own.querySelector<HTMLElement>(".cc-paper-unread")!;
    const title = own.querySelector(".cc-paper-title")!;
    const says = (count: number) => {
      assert.equal(number.textContent, count ? String(count) : "");
      assert.equal(visible(win, number), count > 0);
      assert.equal(
        win.getComputedStyle(title)!.fontWeight,
        count ? "600" : "400",
      );
      // The name of the row says it, once.
      const name = own.getAttribute("aria-label")!;
      const told = getString("result-unread", { args: { count } });
      assert.equal(name.split(told).length - 1, count ? 1 : 0, name);
      assert.isNotNull(number.closest('[aria-hidden="true"]'));
    };
    says(UNREAD_WORKS);
    for (const [marked, left] of [
      [1, UNREAD_WORKS - 1],
      [UNREAD_WORKS, 0],
    ] as const) {
      await center.page(
        Array.from({ length: marked }, (_, index) => workOf(120, index)),
        true,
      );
      await settled();
      await until(
        () => number.textContent === (left ? String(left) : ""),
        "the number",
      );
      says(left);
      await frame();
      assert.deepEqual(rows(), before, "no row is built anew");
      assert.equal(scroller.scrollTop, top);
      assert.closeTo(own.getBoundingClientRect().top, place, 0.5);
      assert.strictEqual(win.document.activeElement, own);
    }
  });

  // Faults: rows that take their real height only after they were painted with a guess,
  // so that what the reader has jumped to slides.
  for (const [what, size, width] of [
    ["titles of one line", "1.00", ""],
    ["titles of two lines", "1.00", "90px"],
    ["larger type", "1.50", ""],
    ["larger type and two lines", "1.50", "90px"],
  ] as const)
    it(`a jump in the list shows each row where it stays, from the first painted frame: ${what}`, async function () {
      const { win, row, list, filterButton, settled, frame, library } = center;
      const PREF = "extensions.zotero.fontSize";
      const type = () =>
        parseFloat(
          win.getComputedStyle(row(0)!.querySelector(".cc-paper-title")!)!
            .fontSize,
        );
      const usual = type();
      const top = (one: Element) => one.getBoundingClientRect().top;
      // Zotero reads it through the preferences of the tests.
      library.prefs.set("fontSize", size);
      Services.prefs.setStringPref(PREF, size);
      const style = win.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "style",
      );
      if (width) style.textContent = `.cc-paper-title { max-width: ${width}; }`;
      win.document.getElementById("citation-center-host")!.append(style);
      try {
        filterButton("all").click();
        await settled();
        for (let n = 0; n < 12; n++) await frame();
        assert.closeTo(type(), usual * Number(size), 0.1, "the size of type");
        const scroller = list().querySelector(".cc-paper-rows")!;
        for (const [paper, block] of [
          [120, "center"],
          [280, "end"],
          [200, "start"],
          [40, "center"],
        ] as const) {
          const own = row(paper)!;
          own.scrollIntoView({ block });
          // The callbacks of a frame run right before it is painted.
          await frame();
          const at = { place: top(own), scroll: scroller.scrollTop };
          const box = scroller.getBoundingClientRect();
          assert.isAtLeast(at.place, box.top - 0.5, `${paper} is in view`);
          assert.isBelow(at.place, box.bottom, `${paper} is in view`);
          const places = [];
          for (let n = 0; n < 12; n++) {
            await frame();
            places.push(top(own));
          }
          for (const place of places)
            assert.closeTo(place, at.place, 0.5, `${paper}: ${places}`);
        }
      } finally {
        style.remove();
        Services.prefs.clearUserPref(PREF);
      }
    });

  // Faults: a head that gives a line back when a number gets shorter, which moves every
  // row at a mark; one that is measured only after the last batch of the rows.
  it("a mark that makes the number of unread papers shorter leaves a head of two lines and the rows where they are", async function () {
    const { win, row, filterButton, settled, frame } = center;
    const { document } = win;
    filterButton("all").click();
    await settled();
    const head = document.querySelector<HTMLElement>(".cc-sidebar-header")!;
    const height = () => head.getBoundingClientRect().height;
    const splitter = document.getElementById("citation-center-splitter")!;
    // Where the head breaks depends on the font of the system, so it is searched.
    const line = height();
    for (let space = 12; height() === line && space < 200; space += 2) {
      head.style.paddingInlineEnd = `${space}px`;
      win.dispatchEvent(new win.Event("resize"));
      splitter.dispatchEvent(
        new win.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
    }
    assert.isAbove(height(), line, "the head has just needed a second line");
    const full = height();
    const place = () => row(3)!.getBoundingClientRect().top;
    const before = place();
    const unread = filterButton("unread");
    assert.include(unread.textContent, String(UNREAD_PAPERS));
    const marked = UNREAD_PAPERS - 99;
    const seen = new Set<number>();
    const observer = new win.MutationObserver(() => seen.add(height()));
    observer.observe(document.getElementById("citation-center-layout")!, {
      childList: true,
      subtree: true,
    });
    await center.page(
      Array.from({ length: marked * UNREAD_WORKS }, (_, index) =>
        workOf(
          UNREAD_PAPERS - 1 - Math.floor(index / UNREAD_WORKS),
          index % UNREAD_WORKS,
        ),
      ),
      true,
    );
    await settled();
    await until(() => /\b99$/.test(unread.textContent!), "two figures");
    await frame();
    observer.disconnect();
    assert.deepEqual([...seen], [full], "the head at each change of the page");
    assert.closeTo(place(), before, 0.5);
  });

  it("an open paper without unread works has no row under Unread: the footer names it until it has a row or another opens", async function () {
    const { win, row, filterButton, settled } = center;
    const { document } = win;
    const footer = () =>
      document.querySelector(
        '#citation-center-sidebar-footer [data-pane-status="open-work"]',
      )?.textContent ?? null;
    const selected = () =>
      document.documentElement!.getAttribute("data-citation-selected-key");
    const choose = async (part: "all" | "unread") => {
      filterButton(part).click();
      await settled();
    };
    const read = UNREAD_PAPERS + 3;
    const title = center.library.items[read]!.getDisplayTitle();
    await choose("all");
    row(read)!.click();
    await settled();
    assert.isNull(footer(), "it has a row");
    const key = selected();
    await choose("unread");
    assert.isNull(row(read));
    assert.equal(selected(), key, "it stays open");
    assert.include(footer(), title);
    assert.include(footer(), getString("citation-center-open-not-unread"));
    await choose("all");
    assert.exists(row(read));
    assert.isNull(footer(), "it has its row again");
    await choose("unread");
    assert.isNotNull(footer());
    // A row opens its paper in the present view.
    const view = shownView(document);
    row(1)!.click();
    await settled();
    assert.isNull(footer(), "another paper is open");
    assert.notEqual(selected(), key);
    assert.equal(shownView(document), view);
  });

  // Case 8.
  it("a work that got the mark elsewhere before the click arrives: nothing is written and the card shows it", async function () {
    const { button, marks } = center;
    const stop = watchCards();
    const work = workOf(0, 0);
    const commit = center.pause("after-commit");
    const page = center.page([work], true);
    await commit.entered;
    const old = button(work)!;
    assert.isFalse(old.disabled, "the mark is still offered");
    old.click();
    commit.release();
    await page;
    await until(() => marks.length === 1, "the click arrives");
    assert.deepEqual(marks, [false], "nothing is written");
    await center.equalsStore("the mark of elsewhere");
    assert.equal(
      button(work)!.getAttribute("data-citation-read-action"),
      "unread",
    );
    stop("a mark that came too late");
  });

  it("a work that the paper lists no more before the click arrives: nothing is written and its card goes", async function () {
    const { f, button, card, marks, runtime } = center;
    const work = workOf(0, 0);
    const listed = (await center.stored())
      .map((one) => one.work)
      .filter((id) => id !== work);
    const commit = center.pause("after-commit");
    const checked = runtime.recordCheck(
      check(f.files, pathOf(0), listed, { seed: "W9000", at: day(3) }),
    );
    await commit.entered;
    button(work)!.click();
    commit.release();
    await checked;
    await until(() => marks.length === 1, "the click arrives");
    assert.deepEqual(marks, [false], "nothing is written");
    await center.equalsStore("the list of the check");
    assert.isNull(card(work), "the card is gone");
  });

  it("a mark that changed nothing gives its button back", async function () {
    const { runtime, button } = center;
    const work = workOf(0, 0);
    const mark = runtime.mark;
    // The store answers so when the card already is what the click asks for,
    // although the list was read after that.
    runtime.mark = async () => false;
    try {
      const old = button(work)!;
      old.click();
      assert.isTrue(old.disabled);
      await until(
        () => !old.disabled && !old.hasAttribute("aria-busy"),
        "the button is back",
      );
    } finally {
      runtime.mark = mark;
    }
    await center.equalsStore("a mark without a change");
  });

  // Decision 4.
  it("new dates of the paper change its open card alone; the rows stay", async function () {
    const { win, f, card, runtime, detail } = center;
    // Rule 9: the dates stand in the card of the open work.
    win.document
      .querySelector<HTMLElement>("#citation-center-paper-info-button")!
      .click();
    const dates = () =>
      win.document.querySelector(
        '#citation-center-paper-info [data-map-action-row="monitoring"]',
      )!.textContent;
    const scroller = win.document.getElementById("citation-center-detail")!;
    scroller.scrollTop = 400;
    await center.frame();
    const place = card(workOf(0, 5))!.getBoundingClientRect().top;
    const before = new Map(
      [
        ...win.document.querySelectorAll<HTMLElement>(
          "[data-citation-result-entry-id]",
        ),
      ].map((one) => [one.dataset.citationResultEntryId!, one]),
    );
    const said = dates();
    const shown = detail();
    const works = (await center.stored()).map((one) => one.work);
    await runtime.recordCheck(
      check(f.files, pathOf(0), works, { seed: "W9000", at: day(3) }),
    );
    await center.equalsStore("the check");
    assert.notEqual(dates(), said, "the card has the new date");
    assert.strictEqual(detail(), shown, "the list is not built again");
    for (const [id, one] of before) assert.isTrue(one.isConnected, id);
    assert.approximately(
      card(workOf(0, 5))!.getBoundingClientRect().top,
      place,
      1,
      "the reading position stays",
    );
  });
});
