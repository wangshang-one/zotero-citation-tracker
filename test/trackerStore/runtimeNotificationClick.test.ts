import { windowAddress } from "../../src/modules/windowAddress";
import { shownView } from "../centerToolbar";
import { assert } from "chai";
import {
  disposeCitationNotifications,
  initializeCitationNotifications,
  notifyAutomaticNewCitations,
} from "../../src/modules/citationNotifications";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import {
  disposeSavedWorks,
  initializeSavedWorks,
} from "../../src/modules/savedWorks";
import { whenUnreadViewSettled } from "../../src/modules/trackerStoreAccess";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { createNotification } from "../../src/utils/notification";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";
import { realDelay } from "../testClock";
import { check } from "../trackerStoreFixtures";
import {
  a,
  b,
  cleanupRuntime,
  clickNotice,
  deferred,
  fakeItem,
  fakeLibrary,
  fixture,
  running,
  settledValue,
  until,
  visible,
  type Fixture,
} from "./fixtures";
import { registerFixtureItemMenu, whenLatestMenuSettled } from "./menuFixture";
import { dated, day, records, supported } from "./records";

const c = { libraryID: 1, key: "CCCC3333", title: "C", doi: "10.1000/c" };
const papers = [a, b, c];
const path = ({ key }: typeof a) => `users/7/items/${key}`;
const identity = ({ libraryID, key }: typeof a) => `${libraryID}:${key}`;
/** What the automatic check reports: `W2`, found in each of these papers. */
const found = (...of: (typeof a)[]) =>
  of.map(({ libraryID, key }) => ({ libraryID, key, workIds: ["W2"] }));

const PRIMARY = 0;
const SECONDARY = 2;

describe("a click on the notice of new citations", function () {
  this.timeout(60_000);
  const globals = globalThis as { addon?: unknown; ztoolkit?: unknown };
  let previous: typeof globals;
  let library: ReturnType<typeof fakeLibrary>;
  let f: Fixture;
  let runtime: TrackerRuntime;
  let opened: Window[];
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic === "domwindowopened") opened.push(subject as Window);
    },
  };

  /** The windows of one document that are open, the oldest first. */
  const windowsOf = (page: string) =>
    opened.filter(
      (window) =>
        !window.closed &&
        (page === "citationCenter.xhtml"
          ? window.document.documentURI === windowAddress("citationCenter")
          : window.document.documentURI.endsWith(`/${page}`)),
    );
  const centers = () => windowsOf("citationCenter.xhtml");
  const line = (notice?: Window) =>
    notice?.document.querySelector(".zotero-progress-item-hbox");

  async function notice(show: () => void): Promise<Window> {
    const before = windowsOf("progressWindow.xhtml");
    const added = () =>
      windowsOf("progressWindow.xhtml").find((one) => !before.includes(one));
    show();
    await until(() => Boolean(line(added())), "the notice shows");
    return added()!;
  }
  const noticeOf = (...of: (typeof a)[]) =>
    notice(() => notifyAutomaticNewCitations(found(...of)));

  /** The one window that has opened, once it shows its paper. */
  async function center(at = 0): Promise<Window> {
    await until(
      () =>
        Boolean(
          centers()[at]?.document.getElementById("citation-center-layout"),
        ),
      "the Zotero Craft window opens",
    );
    const window = centers()[at];
    await whenUnreadViewSettled(window, "center-detail");
    return window;
  }

  const selected = (window: Window) =>
    window.document.documentElement!.getAttribute("data-citation-selected-key");
  const listed = (window: Window) =>
    [
      ...window.document.querySelectorAll("[data-citation-center-paper-key]"),
    ].map((row) => row.getAttribute("data-citation-center-paper-key"));
  const listFilter = (window: Window) =>
    window.document.querySelector('.cc-sidebar-filters [aria-pressed="true"]')
      ?.id;
  const citationFilter = (window: Window) =>
    window.document.querySelector<HTMLElement & { value: string }>(
      "[data-center-filter]",
    )?.value;

  const view = (window: Window) => shownView(window.document);

  async function assertShowsUnread(window: Window, paper: typeof a) {
    await until(() => selected(window) === identity(paper), "its paper");
    await until(() => citationFilter(window) === "new", "its unread citations");
    assert.equal(listFilter(window), "citation-center-filter-unread");
    assert.equal(view(window), "citations");
    await until(
      () =>
        visible(
          window,
          window.document.querySelector('[data-citation-read-action="read"]'),
        ),
      "the unread citation shows",
    );
  }

  beforeEach(async function () {
    previous = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    const instance = pluginInstance()!;
    Object.assign(globals, {
      addon: instance,
      ztoolkit: instance.data.ztoolkit,
    });
    library = fakeLibrary();
    library.items.push(Object.assign(fakeItem(c), { id: 103 }));
    opened = [];
    Services.ww.registerNotification(observer);
    f = await fixture(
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
    runtime = await running(f);
    await runtime.write({
      papers: papers.map((paper, index) => ({
        path: path(paper),
        coverage: supported(paper.doi, `W900${index + 1}`, day(2)),
      })),
    });
    // As the start of the plugin does it.
    initializeSavedWorks();
    initializeCitationNotifications();
  });

  afterEach(async function () {
    try {
      Services.ww.unregisterNotification(observer);
      disposeCitationNotifications();
      disposeSavedWorks();
      Zotero.ProgressWindowSet.closeAll();
      disposeCitationCenter();
      await cleanupRuntime();
    } finally {
      library.restore();
      Object.assign(globals, previous);
    }
  });

  it("opens the paper on its unread citations and marks nothing as read", async function () {
    const shown = await noticeOf(b);
    assert.isEmpty(centers(), "nothing opens without a click");
    clickNotice(shown);
    const window = await center();
    await until(() => shown.closed, "the notice closes");
    await assertShowsUnread(window, b);
    await until(
      () =>
        Boolean(
          window.document.querySelector('[data-citation-read-action="read"]'),
        ),
      "the new citation is there, still unread",
    );
    for (const paper of papers)
      assert.equal(
        settledValue(runtime.projection.summary(path(paper)))?.unreadCount,
        1,
        `${paper.title} is as unread as before`,
      );
    assert.lengthOf(centers(), 1);
  });

  it("opens the first of three papers and lists the others", async function () {
    clickNotice(await noticeOf(b, c, a));
    const window = await center();
    await assertShowsUnread(window, b);
    assert.sameMembers(listed(window), papers.map(identity));
    assert.lengthOf(centers(), 1);
  });

  it("leaves out a paper whose DOI gets mismatched coverage while the notice reads its cards", async function () {
    const { citations } = runtime;
    const entered = deferred();
    const release = deferred();
    let held = false;
    runtime.citations = async (paper) => {
      const cards = await citations.call(runtime, paper);
      if (!held && paper === path(b)) {
        held = true;
        entered.resolve();
        await release.promise;
      }
      return cards;
    };
    const showing = noticeOf(a, b);
    try {
      await Promise.race([
        entered.promise,
        showing.then(() => assert.fail("the notice skipped the held read")),
      ]);
      const at = new Date(Date.now() + 60_000).toISOString();
      await runtime.apply({
        papers: [
          {
            path: path(a),
            coverage: {
              value: supported(a.doi, "W9999", at),
              stamp: dated(at),
            },
          },
        ],
      });
      release.resolve();
      const shown = await showing;
      const message = line(shown)!;
      const plain = (text: string) =>
        text.replace(/[\u2068\u2069]/g, "").trim();
      assert.equal(
        plain(message.getAttribute("value") || message.textContent!),
        plain(
          getString("notification-new-citations-summary", {
            args: { citations: 1, papers: 1 },
          }),
        ),
      );
      clickNotice(shown);
      await assertShowsUnread(await center(), b);
    } finally {
      release.resolve();
      runtime.citations = citations;
      await Promise.allSettled([showing]);
    }
  });

  it("passes over a paper that is deleted or in the trash", async function () {
    const shown = await noticeOf(a, b, c);
    library.items.splice(0, 1);
    library.items[0].deleted = true;
    clickNotice(shown);
    await assertShowsUnread(await center(), c);
    assert.lengthOf(centers(), 1);
  });

  it("opens the list of unread papers when none of its papers is there", async function () {
    const shown = await noticeOf(a, b);
    library.items.splice(0, 2);
    clickNotice(shown);
    const window = await center();
    assert.equal(listFilter(window), "citation-center-filter-unread");
    await until(() => listed(window).includes(identity(c)), "the papers");
    assert.sameMembers(listed(window), [identity(c)]);
  });

  /** All known citations are read. */
  const readAll = () =>
    runtime.mark({ paper: path(a), work: "W2", read: true });

  it("chooses a paper with unread citations in the list of unread papers", async function () {
    await readAll();
    for (const [paper, seed] of [
      [b, "W9002"],
      [c, "W9003"],
    ] as const)
      await runtime.recordCheck(
        check(f.files, path(paper), ["W1", "W2", "W3"], { seed, at: day(3) }),
      );
    // Only what is still unread is announced.
    const shown = await notice(() =>
      notifyAutomaticNewCitations([{ ...found(b)[0], workIds: ["W3"] }]),
    );
    library.items.splice(1, 1);
    clickNotice(shown);
    const window = await center();
    await assertShowsUnread(window, c);
    assert.sameMembers(listed(window), [identity(c)]);
  });

  it("chooses no paper when none has unread citations", async function () {
    const shown = await noticeOf(b);
    await readAll();
    library.items.splice(1, 1);
    clickNotice(shown);
    const window = await center();
    await until(
      () => Boolean(window.document.querySelector(".cc-empty-detail")),
      "no paper is shown",
    );
    assert.isNull(selected(window));
    assert.equal(listFilter(window), "citation-center-filter-unread");
    assert.isEmpty(listed(window));
  });

  it("brings the open window of the paper to the front", async function () {
    const shown = await noticeOf(a);
    await showCitationCenter({ focusedItem: library.items[0] });
    const window = await center();
    // The user looks at all citations and at all monitored papers there.
    const control = window.document.querySelector<
      HTMLElement & { value: string }
    >("[data-center-filter]")!;
    control.value = "all";
    control.dispatchEvent(new window.Event("command", { bubbles: true }));
    (
      window.document.getElementById(
        "citation-center-filter-all",
      ) as HTMLButtonElement
    ).click();
    await until(() => citationFilter(window) === "all", "all citations");
    assert.equal(listFilter(window), "citation-center-filter-all");
    let focused = 0;
    const { focus } = window;
    window.focus = () => {
      focused++;
      focus.call(window);
    };
    clickNotice(shown);
    await assertShowsUnread(window, a);
    assert.equal(focused, 1);
    assert.lengthOf(centers(), 1, "no second window");
  });

  const callers = {
    "the notice": async () => {
      const shown = await noticeOf(a);
      return { act: () => clickNotice(shown), dispose: () => {} };
    },
    "the item menu": async () => {
      const menu = await registerFixtureItemMenu();
      menu.select(library.items[0]);
      return {
        act: async () => {
          const opening = menu.open();
          await whenLatestMenuSettled();
          opening.count.command();
        },
        dispose: () => menu.dispose(),
      };
    },
  };
  for (const name of ["the notice", "the item menu"] as const)
    for (const from of ["references", "citations-map"] as const)
      for (const seen of [false, true])
        it(`${name} leaves the ${from} of the open window for its unread citations${seen ? ", also when it has shown its citations" : ""}`, async function () {
          const { act, dispose } = await callers[name]();
          try {
            const focusedItem = library.items[0];
            if (seen) {
              await showCitationCenter({ focusedItem });
              await center();
            }
            await showCitationCenter({ focusedItem, view: from });
            const window = await center();
            await until(() => view(window) === from, "the other view");
            await act();
            await assertShowsUnread(window, a);
            assert.lengthOf(centers(), 1, "no second window");
          } finally {
            dispose();
          }
        });

  it("shows its paper in the window that is open on another one", async function () {
    const shown = await noticeOf(b);
    await showCitationCenter({ focusedItem: library.items[0] });
    const window = await center();
    assert.equal(selected(window), identity(a));
    clickNotice(shown);
    await assertShowsUnread(window, b);
    assert.lengthOf(centers(), 1);
  });

  it("only closes with another button, or by itself after its time", async function () {
    const byItself = await noticeOf(a);
    const began = Date.now();
    const dismissed = await noticeOf(b);
    clickNotice(dismissed, SECONDARY);
    await until(() => dismissed.closed, "the secondary button closes it");
    assert.isFalse(byItself.closed, "the other notice stays");
    while (!byItself.closed && Date.now() - began < 20_000) await realDelay(50);
    assert.isTrue(byItself.closed, "it goes by itself");
    assert.isAbove(Date.now() - began, 6000, "after its time");
    await realDelay(500);
    assert.isEmpty(centers());
  });

  it("opens once with a double click", async function () {
    const shown = await noticeOf(a, b);
    const release = () =>
      line(shown)!.dispatchEvent(
        new shown.MouseEvent("mouseup", { bubbles: true, button: PRIMARY }),
      );
    release();
    // A second answer would now open the next paper.
    library.items[0].deleted = true;
    release();
    library.items[0].deleted = false;
    await assertShowsUnread(await center(), a);
    await realDelay(500);
    assert.lengthOf(centers(), 1);
  });

  it("logs an opening that fails, and nothing else", async function () {
    const shown = await noticeOf(a);
    const failure = new Error("No window can be opened (made up)");
    const main = Zotero.getMainWindow();
    const { openDialog } = main;
    const { logError } = Zotero;
    const { prompt } = Services;
    const logged: unknown[] = [];
    const alerts: unknown[] = [];
    main.openDialog = (() => {
      throw failure;
    }) as typeof openDialog;
    Zotero.logError = ((error: unknown) => {
      logged.push(error);
    }) as typeof logError;
    Object.defineProperty(Services, "prompt", {
      configurable: true,
      value: { alert: (...values: unknown[]) => alerts.push(values) },
    });
    try {
      clickNotice(shown);
      await until(() => logged.includes(failure), "the error is logged");
      await until(() => shown.closed, "the notice closes all the same");
      await realDelay(200);
      assert.deepEqual(logged, [failure]);
      assert.isEmpty(alerts);
    } finally {
      main.openDialog = openDialog;
      Zotero.logError = logError;
      Object.defineProperty(Services, "prompt", {
        configurable: true,
        value: prompt,
      });
    }
    assert.isEmpty(centers());
  });

  it("opens nothing from another notice of the plugin", async function () {
    const shown = await notice(() =>
      createNotification("Other", 8000)
        .createLine({ text: "A check is running" })
        .show(),
    );
    clickNotice(shown);
    await until(() => shown.closed, "a click closes it");
    await realDelay(500);
    assert.isEmpty(centers());
  });
});
