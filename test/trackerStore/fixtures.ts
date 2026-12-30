import { windowAddress } from "../../src/modules/windowAddress";
import { assert } from "chai";
import { getString } from "../../src/utils/locale";
import type { showCitationCenter } from "../../src/modules/resultsDialog";
import { runExclusiveCitationChecks } from "../../src/modules/citationCheckCoordinator";
import {
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type {
  Failed,
  RuntimeEnvironment,
  RuntimeNotice,
  RuntimeStart,
  TrackerRead,
  TrackerRuntime,
} from "../../src/modules/trackerStore/runtimeContract";
import type {
  CitationView,
  RecordBatch,
  StoreStep,
  WorkFacts,
} from "../../src/modules/trackerStore/contract";
import {
  initializeOpenAlexCredential,
  clearOpenAlexCredentialCache,
} from "../../src/modules/openAlexCredentialStore";
import { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
import {
  check,
  cleanUp,
  LOCAL_LIBRARY,
  openStore,
  PAPER_A,
  PAPER_B,
} from "../trackerStoreFixtures";
import {
  assertOldFiles,
  type Installation,
  installed,
  killedNow,
  startOn,
} from "./installation";
import { day, initialParts, records } from "./records";

/** Two papers that are monitored, each with W1 read and W2 unread. */
export const initialRows = () => records(initialParts());

export interface Fixture {
  files: Installation;
  environment: RuntimeEnvironment;
  notices: RuntimeNotice[];
}

export function settledValue<T>(read: TrackerRead<T>): T {
  if (read?.kind === "value") return read.value;
  throw new Error(`Expected tracker read kind "value", got "${read?.kind}"`);
}

export function pendingPrevious<T>(read: TrackerRead<T>): T | undefined {
  if (read?.kind !== "pending")
    throw new Error(
      `Expected tracker read kind "pending", got "${read?.kind}"`,
    );
  assert.property(
    read,
    "previous",
    "the pending read retains its previous value",
  );
  return read.previous;
}

export type PollResult = boolean | "pending" | "failed";

export function checkSettled<T>(
  read: TrackerRead<T>,
  check: (value: T) => boolean,
): PollResult {
  return read.kind === "value" ? check(read.value) : read.kind;
}

export function mapCitationValue(
  result: TrackerRead<CitationView[]>,
  change: (cards: readonly CitationView[]) => CitationView[],
): TrackerRead<CitationView[]> {
  return result.kind === "value"
    ? { ...result, value: change(result.value) }
    : result;
}

export function failCitationValue(error: Error): Failed {
  return { kind: "failed", error };
}

type TicketComponent =
  | "request"
  | "opening"
  | "store"
  | "index"
  | "selection"
  | "lifetime"
  | "credential";
type ReleaseOrder = "before" | "after";

type Effect = {
  suite: "matrix" | "ui" | "wake";
  components: readonly TicketComponent[];
  orders: readonly ReleaseOrder[];
  failures: readonly boolean[];
};

const resolution = [false] as const;
const settlement = [false, true] as const;
const bothOrders = ["before", "after"] as const;

// Serialized reloads can release only before the covering reload. Timers and
// animation callbacks have no rejection continuation. An API request has its
// own response, so a different request at the same revision doesn't retire it.
export const publicationEffects = {
  reload: {
    suite: "matrix",
    components: ["store"],
    orders: ["before"],
    failures: settlement,
  },
  collectionIndex: {
    suite: "matrix",
    components: ["index"],
    orders: bothOrders,
    failures: settlement,
  },
  detailRead: {
    suite: "matrix",
    components: [
      "request",
      "selection",
      "index",
      "store",
      "lifetime",
      "opening",
    ],
    orders: bothOrders,
    failures: settlement,
  },
  mapRead: {
    suite: "matrix",
    components: ["selection", "index", "store", "lifetime", "opening"],
    orders: bothOrders,
    failures: settlement,
  },
  menuRead: {
    suite: "matrix",
    components: ["request", "store", "opening"],
    orders: bothOrders,
    failures: settlement,
  },
  readApi: {
    suite: "matrix",
    components: ["store", "lifetime", "opening"],
    orders: bothOrders,
    failures: settlement,
  },
  mapRetry: {
    suite: "ui",
    components: ["store", "selection", "index", "lifetime", "opening"],
    orders: bothOrders,
    failures: resolution,
  },
  sidebarBatch: {
    suite: "ui",
    components: ["request", "selection", "store", "lifetime", "opening"],
    orders: bothOrders,
    failures: settlement,
  },
  detailBatch: {
    suite: "ui",
    components: [
      "request",
      "selection",
      "index",
      "store",
      "lifetime",
      "opening",
    ],
    orders: bothOrders,
    failures: settlement,
  },
  markRelease: {
    suite: "ui",
    components: [
      "request",
      "selection",
      "index",
      "store",
      "lifetime",
      "opening",
    ],
    orders: bothOrders,
    failures: settlement,
  },
  sidebarDeparture: {
    suite: "ui",
    components: ["request", "selection", "store", "lifetime", "opening"],
    orders: bothOrders,
    failures: resolution,
  },
  healthProbe: {
    suite: "wake",
    components: ["credential"],
    orders: bothOrders,
    failures: settlement,
  },
  healthWake: {
    suite: "wake",
    components: ["request", "credential"],
    orders: bothOrders,
    failures: resolution,
  },
  citationRequest: {
    suite: "wake",
    components: ["credential"],
    orders: bothOrders,
    failures: settlement,
  },
} as const satisfies Record<string, Effect>;

type Effects = typeof publicationEffects;
type EffectName = keyof Effects;
type NamesFor<S extends Effect["suite"]> = {
  [K in EffectName]: Effects[K]["suite"] extends S ? K : never;
}[EffectName];
type EffectCase<K extends EffectName> = {
  component: Effects[K]["components"][number];
  order: Effects[K]["orders"][number];
  failure: Effects[K]["failures"][number];
};
type EffectDriver<K extends EffectName> = (
  test: EffectCase<K>,
) => Promise<void>;

export type PublicationDrivers<S extends Effect["suite"]> = {
  [K in NamesFor<S>]: EffectDriver<K>;
};

export function publicationCases<S extends Effect["suite"]>(suite: S) {
  const cases: {
    title: string;
    run(drivers: PublicationDrivers<S>): Promise<void>;
  }[] = [];
  for (const name of Object.keys(publicationEffects) as EffectName[]) {
    const effect = publicationEffects[name];
    if (effect.suite !== suite) continue;
    for (const component of effect.components)
      for (const order of effect.orders)
        for (const failure of effect.failures)
          cases.push({
            title: `T3 ${name}: ${component}, ${failure ? "failure" : "completion"} ${order} replacement`,
            run(drivers) {
              const driver = (
                drivers as Partial<Record<EffectName, EffectDriver<EffectName>>>
              )[name];
              assert.isFunction(
                driver,
                "T3 " + name + " requires a production driver",
              );
              return driver!({ component, order, failure });
            },
          });
  }
  return cases;
}
/** The runtime of a computer whose store has these rows; with `files`, of these files as
 * they are. */
export async function fixture(
  rows: RecordBatch = initialRows(),
  files?: Installation,
): Promise<Fixture> {
  const env = files ?? (await installed(rows));
  const notices: RuntimeNotice[] = [];
  return {
    files: env,
    notices,
    environment: {
      ...startOn(env),
      async choose() {
        assert.fail("Unexpected recovery choice");
        return "cancel";
      },
      notify(notice) {
        notices.push(notice);
      },
    },
  };
}

export async function running(f: Fixture): Promise<TrackerRuntime> {
  const result: RuntimeStart = await startTrackerRuntime(f.environment);
  if (result.kind !== "running")
    throw new Error("Expected running: " + result.reason);
  assert.strictEqual(
    trackerRuntime(),
    result.runtime,
    "trackerRuntime() must be identical to result.runtime",
  );
  assert.isTrue(
    result.runtime.projection.ready,
    "result.runtime.projection.ready must be true",
  );
  return result.runtime;
}

export async function stageSignedInLibraryMove(
  f: Fixture,
  runtime: TrackerRuntime,
) {
  const move = { from: LOCAL_LIBRARY, to: "users/7" };
  const localPapers = [a, b].map(({ key }) => `${move.from}/items/${key}`);
  const localCollection = `${move.from}/collections/CCCC3333`;
  // Zotero already resolves the signed-in path. Keep signed-in history visible
  // and stage the local rows after startup so the test can fault the same move
  // through the running gateway with the consumers mounted.
  await runtime.recordCheck(check(f.files, PAPER_B, ["W1"], { at: day(3) }));
  await runtime.write({
    collections: [{ path: localCollection, monitored: true }],
    papers: localPapers.map((path) => ({ path, monitored: true })),
  });
  for (const [index, paper] of localPapers.entries()) {
    const seed = `W900${index + 1}`;
    await runtime.recordCheck(
      check(f.files, paper, ["W1", "W2"], { seed, at: day(1) }),
    );
    await runtime.recordCheck(
      check(
        f.files,
        paper,
        [
          "W1",
          "W2",
          {
            id: "W3",
            facts: {
              title: "Moved citation",
              firstAuthor: null,
              publicationDate: "2026-12-21",
              sourceId: null,
              sourceName: null,
              doi: null,
            },
          },
        ],
        { seed, at: day(4) },
      ),
    );
  }
  return { move, localPapers, localCollection };
}

export async function inert(f: Fixture): Promise<void> {
  const result: RuntimeStart = await startTrackerRuntime(f.environment);
  assert.equal(result.kind, "inert", 'result.kind must equal "inert"');
  assert.isFalse(
    Boolean(trackerRuntime()?.projection.ready),
    "Boolean(trackerRuntime()?.projection.ready) must be false",
  );
}

export function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export function holdCoordinatorTurn(item: Zotero.Item) {
  const release = deferred();
  const queued = deferred();
  const id = `${item.libraryID}:${item.key}`;
  const observedTails: Map<string, Promise<void>>[] = [];
  const set = Map.prototype.set;
  // Observe the actual reservation before mutating membership. The caller
  // waits in the production coordinator behind this real reservation.
  Map.prototype.set = function (key: unknown, value: unknown) {
    if (key === id && value instanceof Promise) observedTails.push(this);
    return set.call(this, key, value);
  };
  let blocker: Promise<void>;
  try {
    blocker = runExclusiveCitationChecks([item], () => release.promise);
  } finally {
    Map.prototype.set = set;
  }
  assert.lengthOf(
    observedTails,
    1,
    "the blocker reserved the paper's coordinator turn",
  );
  const [reservations] = observedTails;
  reservations.set = function (key, value) {
    if (key === id) queued.resolve();
    return set.call(this, key, value);
  };
  return {
    queued: queued.promise,
    async unlock() {
      release.resolve();
      await blocker;
    },
    async dispose() {
      Reflect.deleteProperty(reservations, "set");
      release.resolve();
      await blocker;
    },
  };
}

export function pause(f: Fixture, step: StoreStep, failure?: Error) {
  const entered = deferred();
  const release = deferred();
  f.files.onStep = async (at) => {
    if (at !== step) return;
    entered.resolve();
    await release.promise;
    if (failure) throw failure;
  };
  return {
    entered: entered.promise,
    release: () => {
      f.files.onStep = undefined;
      release.resolve();
    },
  };
}

export const sortedCards = (cards: CitationView[]) =>
  [...cards].sort((a, b) => a.work.localeCompare(b.work));

export async function until(
  predicate: () => PollResult,
  description: string,
  advance?: () => Promise<void>,
) {
  const end = Date.now() + 5000;
  while (predicate() !== true && Date.now() < end) {
    if (advance) await advance();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  const result = predicate();
  assert.isTrue(
    result,
    typeof result === "string"
      ? `${description} (tracker read: ${result})`
      : description,
  );
}

export async function openCenter(
  item: Zotero.Item,
  show: typeof showCitationCenter,
): Promise<Window> {
  let opened: Window | undefined;
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic !== "domwindowopened") return;
      const window = subject as Window;
      const loaded = () => {
        if (window.document.documentURI === windowAddress("citationCenter")) {
          opened = window;
          window.removeEventListener("load", loaded);
        }
      };
      window.addEventListener("load", loaded);
      loaded();
    },
  };
  Services.ww.registerNotification(observer);
  try {
    await show({
      focusedItem: item,
      sidebarFilter: "monitored",
      view: "citations",
    });
    await until(
      () => Boolean(opened?.document.getElementById("citation-center-layout")),
      "real center loaded",
    );
    return opened!;
  } finally {
    Services.ww.unregisterNotification(observer);
  }
}

/** A press and a release of the mouse on a notice, the way they come from the platform. */
export function clickNotice(target: Window, button = 0) {
  const line = target.document.querySelector(".zotero-progress-item-hbox")!;
  const { left, top, width, height } = line.getBoundingClientRect();
  for (const type of [
    "mousedown",
    "mouseup",
    ...(button === 0 ? ["click"] : []),
  ])
    line.dispatchEvent(
      new (target as Window & typeof globalThis).MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: target,
        button,
        buttons: type === "mousedown" ? (button === 0 ? 1 : 2) : 0,
        clientX: left + width / 2,
        clientY: top + height / 2,
        detail: 1,
      }),
    );
}

export function visible(win: Window, element: Element | null | undefined) {
  return Boolean(
    element?.getClientRects().length &&
    win.getComputedStyle(element)?.visibility === "visible",
  );
}

export function reminderBadges(win: Window, root: Element | null | undefined) {
  const read = getString("result-read-label");
  const unread = getString("result-unread-label");
  return [...(root?.querySelectorAll(".cc-state") ?? [])]
    .filter((badge) => visible(win, badge))
    .flatMap((badge) => {
      const label = badge.textContent?.replace(/[\u2068\u2069]/g, "").trim();
      return label === read
        ? ["read" as const]
        : label === unread
          ? ["unread" as const]
          : /^Published \d{4}, first found \d{4}$/.test(label ?? "")
            ? ["old" as const]
            : [];
    });
}

/** Compare the visible read state and version relationships of every listed card. */
export function assertCurrentCenterCards(win: Window, fresh: CitationView[]) {
  const detail = win.document.getElementById("citation-center-paper-detail");
  assert.equal(detail?.getAttribute("data-unread-availability"), "current");
  assert.isFalse(
    detail!.matches("[data-unread-marker]") ||
      [...detail!.querySelectorAll("[data-unread-marker]")].some((marker) =>
        visible(win, marker),
      ),
    "current cards have no unavailable or updating marker",
  );
  const cards = [
    ...detail!.querySelectorAll(".cc-card, [data-citation-result-entry-id]"),
  ].filter((card) => visible(win, card));
  assert.deepEqual(
    cards
      .map((card) => ({
        work:
          card
            .getAttribute("data-citation-result-entry-id")
            ?.split("/")
            .pop() ?? "",
        badges: reminderBadges(win, card),
        versions: [...card.querySelectorAll("[data-citation-version-work]")]
          .filter((label) => visible(win, label))
          .map((label) => {
            assert.isNotEmpty(
              label.textContent?.trim(),
              "visible version labels have text",
            );
            return label.getAttribute("data-citation-version-work")!;
          })
          .sort(),
      }))
      .sort((a, b) => a.work.localeCompare(b.work)),
    sortedCards(fresh)
      .filter((card) => card.listed)
      .map((card) => ({
        work: card.work,
        badges: [
          card.unread ? "unread" : card.setAside === "old" ? "old" : "read",
        ],
        versions: card.versions,
      })),
    "open cards match fresh citations",
  );
  assert.lengthOf(
    reminderBadges(win, detail),
    cards.length,
    "all reminder badges belong to the listed cards",
  );
}

export async function assertView(
  runtime: TrackerRuntime,
  path: string,
  count: number,
  unread: string[],
  listed?: string[],
) {
  assert.equal(
    settledValue(runtime.projection.summary(path))?.unreadCount,
    count,
    path,
  );
  const cards = sortedCards(settledValue(await runtime.citations(path)));
  assert.deepEqual(
    cards.filter((c) => c.unread).map((c) => c.work),
    unread,
    path,
  );
  if (listed)
    assert.deepEqual(
      cards.filter((c) => c.listed).map((c) => c.work),
      listed,
      path,
    );
}

/** Snapshot the idle files as a kill would leave them. Read through a separate
 * opening, so a broken projection cannot serve as its own count oracle. */
export async function assertFresh(f: Fixture, runtime: TrackerRuntime) {
  const copy = await killedNow(f.files);
  const store = await openStore(copy, { expectExisting: true });
  try {
    const summaries = await store.summaries();
    assert.deepEqual(
      [...settledValue(runtime.projection.summaries())].sort((a, b) =>
        a.path.localeCompare(b.path),
      ),
      summaries.sort((a, b) => a.path.localeCompare(b.path)),
      "[...runtime.projection.summaries()].sort((a, b) => a.path.localeCompare(b.path), ) must match summaries.sort((a, b) => a.path.localeCompare(b.path))",
    );
    assert.deepEqual(
      settledValue(runtime.projection.collections()),
      await store.collections(),
      "runtime.projection.collections() must match await store.collections()",
    );
    for (const paper of summaries) {
      assert.deepEqual(
        sortedCards(settledValue(await runtime.citations(paper.path))),
        sortedCards(await store.citations(paper.path)),
        "sortedCards(await runtime.citations(paper.path)) must match sortedCards(await store.citations(paper.path))",
      );
    }
    assert.deepEqual(
      await store.recountUnread(),
      [],
      "await store.recountUnread() must match []",
    );
  } finally {
    await store.close();
  }
  await assertOldFiles(f.files);
}

export async function cleanupRuntime() {
  try {
    await stopTrackerRuntime();
  } finally {
    await cleanUp();
  }
}

export const emptyFixture = () => fixture({});

/** Starts a store without a row, for the cases that need no more of the runtime than
 * that the plugin's functions work on it. `cleanupRuntime` ends it. */
export const startEmptyStore = async () => running(await emptyFixture());

/** The library path that the store files an object of Zotero under. */
export const itemPath = ({
  libraryID,
  key,
}: {
  libraryID: number;
  key: string;
}) => `${Zotero.URI.getLibraryPath(libraryID)}/items/${key}`;

/** Checks a paper as two passes would: `read` is there at the start of monitoring,
 * `unread` is what the check at `at` finds beside it. */
export async function recordHistory(
  runtime: TrackerRuntime,
  item: { libraryID: number; key: string },
  history: {
    seed: string;
    read: readonly string[];
    unread?: readonly string[];
    start: string;
    at: string;
    totalCount?: number;
  },
): Promise<void> {
  const { seed, read, unread = [], start, at } = history;
  const paper = itemPath(item);
  const complete = (
    when: string,
    works: readonly string[],
    totalCount?: number,
  ) =>
    runtime.recordCheck({
      ...{ paper, seed, at: when, complete: true },
      totalCount: totalCount ?? works.length,
      works: works.map((id) => ({ id })),
    });
  await complete(start, read);
  await complete(at, [...read, ...unread], history.totalCount);
}

/** The works on the cards of a paper that are unread, sorted. */
export async function unreadWorks(
  runtime: TrackerRuntime,
  item: { libraryID: number; key: string },
): Promise<string[]> {
  const cards = settledValue(await runtime.citations(itemPath(item)));
  return sortedCards(cards)
    .filter((card) => card.unread)
    .map((card) => card.work);
}

export const a = {
  libraryID: 1,
  key: "AAAA1111",
  title: "A",
  doi: "10.1000/a",
};
export const b = {
  libraryID: 1,
  key: "BBBB2222",
  title: "B",
  doi: "10.1000/b",
};

export function fakeItem(data: typeof a): Zotero.Item {
  return {
    libraryID: data.libraryID,
    key: data.key,
    deleted: false,
    id: data.key === a.key ? 101 : 102,
    isTopLevelItem: () => true,
    getField: (name: string) => (name === "DOI" ? data.doi : data.title),
    getDisplayTitle: () => data.title,
    isRegularItem: () => true,
    getCollections: () => [],
    getCreators: () => [],
    itemTypeID: Zotero.ItemTypes.getID("journalArticle"),
  } as unknown as Zotero.Item;
}

export function fakeLibrary() {
  // Zotero always has these two; the sizes of its windows follow from them.
  const prefs = new Map<string, string | number | boolean>([
    ["fontSize", "1.00"],
    ["uiDensity", "comfortable"],
  ]);
  const oldRequest = Zotero.HTTP.request;
  Zotero.HTTP.request = (async () => {
    throw new Error("Unexpected network request in store tests");
  }) as typeof oldRequest;
  const oldGet = Zotero.Prefs.get;
  const oldSet = Zotero.Prefs.set;
  const oldClear = Zotero.Prefs.clear;
  const oldLibraries = Zotero.Libraries.getAll;
  Zotero.Prefs.get = ((name: string) => prefs.get(name)) as typeof oldGet;
  Zotero.Prefs.set = ((name: string, value: string | number | boolean) => {
    prefs.set(name, value);
  }) as typeof oldSet;
  Zotero.Prefs.clear = ((name: string) => {
    prefs.delete(name);
  }) as typeof oldClear;
  Zotero.Libraries.getAll = (() => [
    { libraryID: 1, libraryType: "user" },
  ]) as unknown as typeof oldLibraries;
  const oldPath = Zotero.URI.getLibraryPath;
  const oldPathLibrary = Zotero.URI.getPathLibrary;
  Zotero.URI.getPathLibrary = ((path: string) =>
    path === "users/7"
      ? { libraryID: 1, libraryType: "user" }
      : false) as typeof oldPathLibrary;
  const oldItem = Zotero.Items.getByLibraryAndKey;
  const oldGetAll = Zotero.Items.getAll;
  Zotero.Items.getAll = (async () => []) as typeof oldGetAll;
  const items = [fakeItem(a), fakeItem(b)];
  Zotero.URI.getLibraryPath = (() => "users/7") as typeof oldPath;
  Zotero.Items.getByLibraryAndKey = ((libraryID: number, key: string) =>
    items.find((item) => item.libraryID === libraryID && item.key === key) ||
    false) as typeof oldItem;
  return {
    items,
    prefs,
    restore() {
      Zotero.HTTP.request = oldRequest;
      Zotero.Prefs.get = oldGet;
      Zotero.Prefs.set = oldSet;
      Zotero.Prefs.clear = oldClear;
      Zotero.Libraries.getAll = oldLibraries;
      Zotero.URI.getLibraryPath = oldPath;
      Zotero.URI.getPathLibrary = oldPathLibrary;
      Zotero.Items.getByLibraryAndKey = oldItem;
      Zotero.Items.getAll = oldGetAll;
    },
  };
}

export async function assertInitial(runtime: TrackerRuntime) {
  await assertView(runtime, PAPER_A, 1, ["W2"], ["W1", "W2"]);
  await assertView(runtime, PAPER_B, 1, ["W2"], ["W1", "W2"]);
}

type Starter = (env: RuntimeEnvironment) => Promise<RuntimeStart>;
const starts: Starter[] = ((
  globalThis as unknown as { trackerRuntimeTestStarts?: Starter[] }
).trackerRuntimeTestStarts ??= []);
starts.push(startTrackerRuntime);

export function otherStart(): Starter {
  const other = starts.find((start) => start !== startTrackerRuntime);
  if (!other)
    throw new Error(
      "Independent second-load test needs runtime.test.ts and another trackerStore entry importing fixtures.ts in the same Zotero run; a single-file run cannot exercise two runtime bundles",
    );
  return other;
}

// Works that the tests make up, for cases that the service cannot be asked for. A recorded
// reply: test/fixtures/openalex-citing-W103451013.json.
export function citingWork(id: string, facts?: WorkFacts) {
  return {
    id: "https://openalex.org/" + id,
    title: facts?.title ?? id,
    publication_date: facts?.publicationDate ?? null,
    doi: facts?.doi ? "https://doi.org/" + facts.doi : null,
    authorships: facts?.firstAuthor
      ? [{ author: { display_name: facts.firstAuthor } }]
      : [],
    primary_location: facts?.sourceId
      ? {
          landing_page_url: null,
          pdf_url: null,
          source: {
            id: "https://openalex.org/" + facts.sourceId,
            display_name: facts.sourceName,
          },
        }
      : null,
    best_oa_location: null,
  };
}

export async function fakeCitingService(
  f: Fixture,
  /** The works that cite, or a whole reply. */
  response: (
    seed: string,
    url: string,
  ) => ReturnType<typeof citingWork>[] | { meta: object; results: object[] },
  /** The work of a DOI. Without it, no test expects such a lookup. */
  workOf?: (doi: string) => string,
) {
  const oldRequest = Zotero.HTTP.request;
  const oldJoin = PathUtils.join;
  PathUtils.join = ((...parts: string[]) =>
    parts.at(-1) === "openalex-results-v1"
      ? oldJoin(f.files.root, "display-cache")
      : oldJoin(...parts)) as typeof oldJoin;
  await initializeOpenAlexCredential(
    {
      load: async () => "test-only",
      save: async () => undefined,
      remove: async () => undefined,
    },
    "",
  );
  clearOpenAlexRequestAdmission();
  Zotero.HTTP.request = (async (_method, url) => {
    const doi = decodeURIComponent(url).match(/\/works\/doi:([^?]+)\?/)?.[1];
    if (doi && workOf)
      return {
        response: {
          id: "https://openalex.org/" + workOf(doi),
          title: doi,
          cited_by_count: 0,
        },
      } as unknown as XMLHttpRequest;
    const seed = decodeURIComponent(url).match(/filter=cites:(W\d+)/)?.[1];
    if (!seed) throw new Error("Unexpected request: " + url);
    const reply = response(seed, decodeURIComponent(url));
    return {
      response: Array.isArray(reply)
        ? { meta: { count: reply.length, next_cursor: null }, results: reply }
        : reply,
    } as XMLHttpRequest;
  }) as typeof oldRequest;
  return () => {
    Zotero.HTTP.request = oldRequest;
    PathUtils.join = oldJoin;
    clearOpenAlexCredentialCache();
    clearOpenAlexRequestAdmission();
  };
}
