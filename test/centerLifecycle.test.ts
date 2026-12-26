import { assert } from "chai";
import { CenterCleanup } from "../src/modules/centerCleanup";
import { CenterRequestQueue } from "../src/modules/centerRequestQueue";
import { CenterLibraryIndex } from "../src/modules/centerLibraryIndex";
import type { LocalCitationLibraryIndex } from "../src/modules/citationLibrary";
import { CenterMapView } from "../src/modules/centerMapView";
import { MapExploration } from "../src/modules/mapExploration";
import { CenterReferenceView } from "../src/modules/centerReferenceView";
import type { MapPaneHost, MapToolbarState } from "../src/modules/mapPane";
import type {
  ReferencePaneHost,
  ReferenceToolbarState,
} from "../src/modules/referencePane";
import {
  remoteReferenceSource,
  type ReferenceCenterModel,
} from "../src/modules/referenceCenterModel";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import type {
  PaperMapSession,
  PaperMapState,
} from "../src/modules/paperMapSession";
import { RelationshipService } from "../src/modules/relationshipService";
import type { PaneFooter } from "../src/modules/paneFooter";

function mapFixture(
  relayout: () => void = () => {},
  ResizeObserver?: typeof globalThis.ResizeObserver,
) {
  const document = Zotero.getMainWindow().document;
  const root = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  const after = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "div",
  ) as HTMLElement;
  root.append(after);
  let selected = "W1",
    navigation = 0,
    toolbars = 0;
  const owner = new CenterMapView(
    {
      window: {
        document,
        ResizeObserver,
        queueMicrotask() {},
      } as unknown as Window,
      document,
      closed: false,
      index: () => undefined,
      currentView: () => "citations-map",
      selectedPaper: () => ({
        key: selected,
        remote: { id: selected, doi: "" },
      }),
      setCurrentPaper: () => navigation++,
      toolbarChanged: () => toolbars++,
      relayout,
    },
    {} as RelationshipService,
    { after, footerAfter: after },
  );
  const internal = owner as unknown as {
    sessions: Map<string, PaperMapSession>;
    explorations: WeakMap<PaperMapSession, MapExploration>;
    pane: {
      host: MapPaneHost;
      footer: PaneFooter;
      session?: PaperMapSession;
      surface: HTMLElement;
      applyNotices(notices: readonly string[], progress?: string): void;
      show(session: PaperMapSession): void;
      forget(session: PaperMapSession): void;
      button(label: string, action: () => unknown): HTMLButtonElement;
    };
  };
  // Isolate read orchestration from renderer creation; DOM buttons stay real.
  internal.pane.show = () => {};
  return {
    owner,
    internal,
    retain: (key: string, phase?: PaperMapState["phase"]) => {
      const retained = retainedSession(key.split(":")[0], phase);
      const exploration = new MapExploration(
        retained.session,
        () => undefined,
        (error) => assert.fail(String(error)),
      );
      internal.sessions.set(key, retained.session);
      internal.explorations.set(retained.session, exploration);
      return { ...retained, exploration };
    },
    select: (id: string) => {
      selected = id;
    },
    actions: () => ({ navigation, toolbars }),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** A session whose read goes on until it is cancelled. */
function retainedSession(
  id: string,
  initial: PaperMapState["phase"] = "loading",
) {
  let phase = initial,
    resumed = 0,
    refreshed = 0,
    disposed = 0;
  let reading = deferred<void>();
  const read = () => {
    phase = "loading";
    reading = deferred<void>();
    return reading.promise;
  };
  const session = {
    identity: { kind: "id", value: id },
    get state() {
      return { phase, basePhase: phase, expansions: [] };
    },
    cancel() {
      if (phase === "loading") phase = "paused";
      reading.resolve();
    },
    load: () => reading.promise,
    resumeBase() {
      resumed++;
      return read();
    },
    refreshBase() {
      refreshed++;
      return read();
    },
    setEvictable() {},
    dispose() {
      disposed++;
      phase = "disposed";
    },
  } as unknown as PaperMapSession;
  return {
    session,
    counts: () => ({ resumed, refreshed, disposed }),
    phase: () => phase,
  };
}

/** Lets the reads of a Map go on, which take turns with the window. */
const turns = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("Center owner lifecycle", function () {
  const globals = globalThis as typeof globalThis & {
    addon?: typeof addon;
    ztoolkit?: typeof ztoolkit;
  };
  let previousAddon: typeof addon | undefined;
  let previousToolkit: typeof ztoolkit | undefined;

  beforeEach(function () {
    previousAddon = globals.addon;
    previousToolkit = globals.ztoolkit;
    globals.addon = (
      Zotero as unknown as { CitationTracker: typeof addon }
    ).CitationTracker;
    globals.ztoolkit = globals.addon!.data.ztoolkit;
  });

  afterEach(function () {
    globals.addon = previousAddon;
    globals.ztoolkit = previousToolkit;
  });

  it("keeps References reset through queued renders and late replies, retaining manual continuation", async function () {
    let release!: () => void, started!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    let batches = 0;
    const service = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        if (query.kind === "work")
          return {
            id: "W1",
            title: "Retained reset source",
            referenced_works: ["W2"],
          };
        if (query.kind !== "batch") return { results: [] };
        if (++batches === 1) {
          started();
          await held;
        }
        return { results: [{ id: "W2", title: "Continued reset reference" }] };
      }),
    );
    const document = Zotero.getMainWindow().document;
    const footer = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    const callbacks: (() => void)[] = [];
    const source = remoteReferenceSource({ id: "W1" })!;
    const owner = new CenterReferenceView(
      {
        window: {
          document,
          queueMicrotask: (callback: () => void) => callbacks.push(callback),
        } as unknown as Window,
        document,
        windowKey: "reset-regression",
        closed: false,
        index: () => undefined,
        indexFailed: () => false,
        refreshIndex: async () => {},
        showing: () => true,
        selectedKey: () => source.key,
        openSource: () => {},
        toolbarChanged: () => {},
        paperBlock: () => undefined,
      },
      footer,
      service,
    );
    const model = (
      owner as unknown as { paneHost: { model: ReferenceCenterModel } }
    ).paneHost.model;
    const drain = () => {
      while (callbacks.length) callbacks.shift()!();
    };
    try {
      owner.open(source);
      const session = model.selected!.session!;
      await reading;
      const pendingRead = session.load();
      drain();
      assert.isDefined(owner.toolbar);
      owner.scheduleRender();
      owner.reset();
      drain();
      assert.isUndefined(owner.loadedKey);
      assert.isUndefined(owner.toolbar);
      assert.isUndefined(model.selected);
      assert.isEmpty(owner.main.textContent);
      assert.equal(session.state.phase, "paused");
      assert.isDefined(session.state.source);
      assert.lengthOf(session.state.pendingIds, 1);
      release();
      await pendingRead;
      await settle();
      drain();
      assert.isEmpty(
        owner.main.textContent,
        "late transport/render cannot restore the old list",
      );
      owner.open(source);
      await session.load();
      drain();
      assert.strictEqual(model.selected!.session, session);
      assert.equal(owner.loadedKey, source.key);
      assert.equal(
        session.state.phase,
        "paused",
        "reopening requires Continue",
      );
      assert.equal(batches, 1);
      await model.resume();
      drain();
      assert.equal(session.state.phase, "ready");
      assert.equal(batches, 2);
      assert.include(owner.main.textContent!, "Continued reset reference");
    } finally {
      release();
      owner.dispose();
      await service.dispose();
    }
  });

  it("pauses the current Map read and ignores stale, hidden and disposed progress controls", async function () {
    const f = mapFixture(),
      first = f.retain("W1:citing"),
      second = f.retain("W2:citing");
    const pane = f.internal.pane;
    try {
      f.owner.show("citations-map");
      pane.session = first.session;
      pane.applyNotices([], "loading");
      const pause =
        pane.footer.progressRow.querySelector<HTMLButtonElement>("button")!;
      assert.isFalse(pause.hidden);
      pause.click();
      assert.equal(first.phase(), "paused");
      f.owner.hide();
      f.owner.show("citations-map");
      await turns();
      assert.equal(
        first.counts().resumed,
        0,
        "explicit pause stays paused on return",
      );
      const stale = (pane.footer as unknown as { controlAction: () => void })
        .controlAction;
      f.select("W2");
      f.owner.show("citations-map");
      pane.session = second.session;
      stale();
      assert.equal(second.phase(), "loading");
      pane.applyNotices([], "loading");
      const hidden = (pane.footer as unknown as { controlAction: () => void })
        .controlAction;
      f.owner.hide();
      hidden();
      f.owner.show("citations-map");
      await turns();
      assert.equal(
        second.counts().resumed,
        1,
        "hidden control did not remove navigation resumption",
      );
      f.owner.dispose();
      hidden();
      assert.equal(second.phase(), "disposed");
    } finally {
      f.owner.dispose();
    }
  });

  it("cancels the recent-year wake-up as soon as the Map is hidden", function () {
    const f = mapFixture();
    const session = retainedSession("W1");
    f.internal.sessions.set("W1:citing", session.session);
    const pane = f.internal.pane as typeof f.internal.pane & {
      yearTimer?: number;
    };
    const cancelled: number[] = [];
    (pane.host.window as Window).clearTimeout = (id) => {
      if (id !== undefined) cancelled.push(id);
    };
    try {
      f.owner.show("citations-map");
      pane.yearTimer = 42;
      f.owner.hide();
      assert.deepEqual(cancelled, [42]);
      assert.isUndefined(pane.yearTimer);
    } finally {
      f.owner.dispose();
    }
  });

  it("disconnects MapPane's observer and removes its local key handler before late callbacks", function () {
    let callback!: () => void,
      disconnected = 0,
      removed = 0,
      geometryReads = 0;
    class Observer {
      constructor(action: () => void) {
        callback = action;
      }
      observe() {}
      disconnect() {
        disconnected++;
      }
    }
    const f = mapFixture(
      () => {},
      Observer as unknown as typeof ResizeObserver,
    );
    const surface = f.internal.pane.surface;
    Object.defineProperty(surface, "clientWidth", {
      get: () => {
        geometryReads++;
        return 100;
      },
    });
    Object.defineProperty(surface, "clientHeight", {
      get: () => {
        geometryReads++;
        return 100;
      },
    });
    const originalRemove = f.owner.main.removeEventListener.bind(f.owner.main);
    f.owner.main.removeEventListener = (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: EventListenerOptions | boolean,
    ) => {
      if (type === "keydown") removed++;
      originalRemove(type, listener, options);
    };
    callback();
    assert.equal(geometryReads, 2);
    f.owner.dispose();
    callback();
    f.owner.dispose();
    assert.equal(disconnected, 1);
    assert.equal(removed, 1);
    assert.equal(geometryReads, 2, "late observer callback does not read DOM");
  });

  it("shows the Map of both relations from a session of its own, and releases it with the paper's identity", function () {
    const f = mapFixture(),
      both = f.retain("W1:both", "ready"),
      other = f.retain("W2:both", "ready");
    f.retain("W1:references", "ready");
    let identified = true;
    (
      f.internal as unknown as { host: { selectedPaper(): unknown } }
    ).host.selectedPaper = () => ({
      key: "W1",
      remote: { id: identified ? "W1" : "", doi: "" },
    });
    try {
      const shown = () => (f.owner as unknown as { shown?: object }).shown;
      f.owner.show("both-map");
      assert.strictEqual(shown(), both.session);
      identified = false;
      f.owner.show("both-map");
      assert.isUndefined(shown());
      assert.deepEqual([...f.internal.sessions.keys()], ["W2:both"]);
      assert.strictEqual(f.internal.sessions.get("W2:both"), other.session);
    } finally {
      f.owner.dispose();
    }
  });

  it("resumes navigation-paused Map reads across papers, directions and repeated view returns", async function () {
    const f = mapFixture(),
      first = f.retain("W1:citing");
    f.retain("W2:citing");
    f.retain("W1:references");
    try {
      f.owner.show("citations-map");
      f.select("W2");
      f.owner.show("citations-map");
      assert.equal(first.phase(), "paused");
      f.select("W1");
      f.owner.show("citations-map");
      await turns();
      assert.equal(first.counts().resumed, 1);
      f.owner.show("references-map");
      f.owner.show("citations-map");
      await turns();
      assert.equal(first.counts().resumed, 2);
      f.owner.hide();
      f.owner.show("citations-map");
      await turns();
      f.owner.hide();
      f.owner.show("citations-map");
      await turns();
      assert.equal(first.counts().resumed, 4);
    } finally {
      f.owner.dispose();
    }
  });

  it("does not automatically restart an explicitly paused or a finished Map read", async function () {
    for (const phase of ["loading", "partial", "error", "ready"] as const) {
      const f = mapFixture(),
        retained = f.retain("W1:citing", phase);
      try {
        f.owner.show("citations-map");
        if (phase === "loading") retained.exploration.pauseByUser();
        f.owner.hide();
        f.owner.show("citations-map");
        await turns();
        assert.equal(retained.counts().resumed, 0, phase);
      } finally {
        f.owner.dispose();
      }
    }
  });

  it("does not restart a refreshed Map after navigation cancels it", async function () {
    const f = mapFixture();
    const retained = f.retain("W1:citing", "ready");
    try {
      f.owner.show("citations-map");
      await turns();
      f.owner.refreshShown();
      await turns();
      assert.equal(retained.counts().refreshed, 1);
      f.owner.hide();
      await turns();
      assert.equal(
        retained.counts().resumed,
        0,
        "a hidden refresh cannot restart reads",
      );
      f.owner.show("citations-map");
      await turns();
      assert.equal(retained.counts().refreshed, 1);
      assert.equal(
        retained.counts().resumed,
        1,
        "returning to this Map resumes it",
      );
    } finally {
      f.owner.dispose();
    }
  });

  it("releases every Map session and renderer despite fullscreen and session cleanup failures", function () {
    let failLayout = false,
      layouts = 0,
      forgotten = 0;
    const f = mapFixture(() => {
      layouts++;
      if (failLayout) throw new Error("layout failure");
    });
    const first = retainedSession("W1"),
      second = retainedSession("W2");
    f.internal.sessions.set("W1:citing", first.session);
    f.internal.sessions.set("W2:citing", second.session);
    first.session.dispose = () => {
      throw new Error("session failure");
    };
    const forget = f.internal.pane.forget.bind(f.internal.pane);
    f.internal.pane.forget = (session) => {
      forgotten++;
      forget(session);
      if (session === first.session) throw new Error("renderer failure");
    };
    const originalLog = Zotero.logError,
      errors: unknown[] = [];
    const document = f.internal.pane.host.window.document;
    const originalRemove = document.removeEventListener;
    let removedListeners = 0;
    document.removeEventListener = (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: EventListenerOptions | boolean,
    ) => {
      if (type === "keydown") removedListeners++;
      originalRemove.call(document, type, listener, options);
    };
    Zotero.logError = (error) => {
      errors.push(error);
    };
    try {
      f.owner.setFullscreen(true);
      failLayout = true;
      f.owner.dispose();
      f.owner.dispose();
      assert.equal(layouts, 2);
      assert.equal(errors.length, 3);
      assert.equal(second.counts().disposed, 1);
      assert.equal(forgotten, 2);
      assert.equal(f.internal.sessions.size, 0);
      assert.equal(removedListeners, 1);
      assert.isFalse(f.owner.fullscreen);
      assert.isTrue(f.owner.main.hidden);
      f.owner.setFullscreen(true);
      assert.equal(layouts, 2);
    } finally {
      document.removeEventListener = originalRemove;
      Zotero.logError = originalLog;
      f.owner.dispose();
    }
  });

  it("keeps the planets, Level and Year of a Map whose star is made the star again", function () {
    const f = mapFixture(),
      host = f.internal.pane.host,
      { session, exploration } = f.retain("W1:citing", "ready");
    Object.assign(session, { direction: "citing" });
    Object.defineProperty(session, "state", {
      value: {
        phase: "ready",
        basePhase: "ready",
        expansions: [],
        graph: {
          scope: { kind: "paper", root: "W1", direction: "citing" },
          neighborhoods: [
            {
              key: "base",
              source: "W1",
              direction: "citing",
              ids: ["W2"],
              status: "complete",
              observations: [],
            },
          ],
          relations: [],
          works: [],
          references: [],
        },
      },
    });
    try {
      assert.isTrue(exploration.addSubCore("W2"));
      exploration.setLevel(2);
      exploration.setYear(3);
      const before = [
        [...exploration.subCores],
        exploration.level,
        exploration.year,
      ];
      host.setCurrentPaper({ id: "W3" });
      host.setCurrentPaper({ id: "W1" });
      assert.equal(f.actions().navigation, 2);
      assert.deepEqual(
        [[...exploration.subCores], exploration.level, exploration.year],
        before,
      );
      assert.deepEqual(before, [["W2"], 2, 3]);
    } finally {
      f.owner.dispose();
    }
  });

  it("blocks retained Map buttons and direct nested callbacks after disposal", async function () {
    const f = mapFixture(),
      host = f.internal.pane.host;
    const retained = f.internal.pane.button("retained", () =>
      host.setCurrentPaper({ id: "W2" }),
    );
    f.owner.setVisible(true);
    f.owner.dispose();
    retained.click();
    host.setCurrentPaper({ id: "W2" });
    host.toolbar({} as MapToolbarState);
    await settle();
    assert.isTrue(host.closed);
    assert.deepEqual(f.actions(), { navigation: 0, toolbars: 0 });
    assert.isUndefined(f.owner.toolbar);
  });

  it("hides References and blocks retained buttons, navigation, scan and toolbar callbacks after disposal", async function () {
    const document = Zotero.getMainWindow().document;
    const footer = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    let opened = 0,
      scanned = 0,
      toolbars = 0;
    const owner = new CenterReferenceView(
      {
        window: { document, queueMicrotask() {} } as unknown as Window,
        document,
        windowKey: "lifecycle",
        closed: false,
        index: () => undefined,
        indexFailed: () => false,
        refreshIndex: async () => {
          scanned++;
        },
        showing: () => true,
        selectedKey: () => "W1",
        openSource: () => opened++,
        toolbarChanged: () => toolbars++,
        paperBlock: () => undefined,
      },
      footer,
      undefined,
    );
    const pane = (
      owner as unknown as {
        pane: {
          host: ReferencePaneHost;
          button(label: string, action: () => unknown): HTMLButtonElement;
        };
      }
    ).pane;
    const source = remoteReferenceSource({ id: "W2" })!;
    const retained = pane.button("retained", () =>
      pane.host.openSource(source),
    );
    owner.setVisible(true);
    owner.dispose();
    retained.click();
    pane.host.openSource(source);
    await pane.host.refreshLocal();
    pane.host.toolbar({} as ReferenceToolbarState);
    await settle();
    assert.isTrue(pane.host.closed);
    assert.isTrue(owner.main.hidden);
    assert.isTrue(footer.hidden);
    assert.equal(opened + scanned + toolbars, 0);
    assert.isUndefined(owner.toolbar);
    owner.dispose();
  });

  it("cleans every acquired prefix before readiness and keeps normal teardown order", function () {
    const acquisition = [
      "sidebar",
      "index",
      "references",
      "map",
      "referenceIndexSubscription",
      "projection",
      "status",
      "layout",
      "ui",
      "requests",
    ] as const;
    const release = [
      "ui",
      "projection",
      "status",
      "layout",
      "sidebar",
      "referenceIndexSubscription",
      "references",
      "map",
      "index",
      "requests",
    ];
    for (let count = 1; count <= acquisition.length; count++) {
      const calls: string[] = [];
      const cleanup = new CenterCleanup(() =>
        assert.fail("unexpected cleanup failure"),
      );
      const acquired = acquisition.slice(0, count);
      acquired.forEach((slot) =>
        cleanup.register(slot, () => calls.push(slot)),
      );
      cleanup.stopSubscriptions();
      cleanup.dispose();
      cleanup.stopSubscriptions();
      cleanup.dispose();
      assert.deepEqual(
        calls,
        release.filter((slot) =>
          acquired.includes(slot as (typeof acquired)[number]),
        ),
      );
    }
  });

  it("continues cleanup after a release failure and immediately releases late registration", function () {
    const calls: string[] = [],
      errors: unknown[] = [];
    const cleanup = new CenterCleanup((error) => errors.push(error));
    cleanup.register("sidebar", () => {
      throw new Error("release failed");
    });
    cleanup.register("map", () => calls.push("map"));
    cleanup.dispose();
    cleanup.register("layout", () => calls.push("late layout"));
    assert.deepEqual(calls, ["map", "late layout"]);
    assert.lengthOf(errors, 1);
  });

  it("coalesces duplicate request intents and drops superseded revisions", async function () {
    let revision = 0;
    const calls: string[] = [];
    const queue = new CenterRequestQueue(
      {
        closed: false,
        revision: () => revision,
        nextRevision: () => ++revision,
        report: () => assert.fail("unexpected queue failure"),
      },
      "refresh",
    );
    const gate = deferred<void>();
    queue.start(() => gate.promise, "refresh");
    queue.add("refresh", async () => {
      calls.push("duplicate seed");
    });
    queue.add("unread", async () => {
      calls.push("superseded");
    });
    queue.add("refresh", async () => {
      calls.push("latest");
    });
    queue.add("refresh", async () => {
      calls.push("duplicate latest");
    });
    gate.resolve();
    await settle();
    assert.deepEqual(calls, ["latest"]);
    queue.dispose();
  });

  it("disposal suppresses pending requests and late rejection even while its host stays open", async function () {
    let revision = 0,
      ran = 0,
      reports = 0;
    const gate = deferred<void>();
    const queue = new CenterRequestQueue({
      closed: false,
      revision: () => revision,
      nextRevision: () => ++revision,
      report: () => reports++,
    });
    queue.start(() => gate.promise);
    await Promise.resolve();
    queue.add("refresh", async () => {
      ran++;
    });
    queue.dispose();
    queue.add("unread", async () => {
      ran++;
    });
    gate.reject(new Error("late rejection"));
    await settle();
    assert.equal(ran, 0);
    assert.equal(reports, 0);
    assert.equal(revision, 1);
  });

  it("a superseded scan cannot replace the newest library index", async function () {
    const first = deferred<LocalCitationLibraryIndex>();
    const second = deferred<LocalCitationLibraryIndex>();
    let calls = 0,
      settled = 0;
    const index = new CenterLibraryIndex(
      { closed: false, beginning() {}, settled: () => settled++ },
      () => (++calls === 1 ? first.promise : second.promise),
    );
    const a = index.refresh(),
      b = index.refresh();
    const latest = new Map() as LocalCitationLibraryIndex;
    second.resolve(latest);
    await b;
    first.resolve(new Map());
    await a;
    assert.strictEqual(index.current, latest);
    assert.equal(settled, 1);
    index.dispose();
  });

  it("disposal prevents late scan settlement and further scans", async function () {
    const gate = deferred<LocalCitationLibraryIndex>();
    let scans = 0,
      settled = 0;
    const index = new CenterLibraryIndex(
      { closed: false, beginning() {}, settled: () => settled++ },
      () => {
        scans++;
        return gate.promise;
      },
    );
    const pending = index.refresh();
    index.dispose();
    gate.reject(new Error("late scan failure"));
    await pending;
    await index.refresh();
    assert.isUndefined(index.current);
    assert.isFalse(index.loading);
    assert.equal(settled, 0);
    assert.equal(scans, 1);
  });

  it("settles loading if the scan-start callback fails", async function () {
    let settled = 0;
    const failure = new Error("start callback failed");
    const index = new CenterLibraryIndex({
      closed: false,
      beginning: () => {
        throw failure;
      },
      settled: () => settled++,
    });
    let caught: unknown;
    try {
      await index.refresh();
    } catch (error) {
      caught = error;
    }
    assert.strictEqual(caught, failure);
    assert.isFalse(index.loading);
    assert.isTrue(index.failed);
    assert.equal(settled, 1);
  });
});
