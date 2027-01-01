/**
 * The start after a sign-in to Zotero, when a paper has a list of this computer and one of
 * the account, of different works: the start goes on, and the user is told once. The rows
 * are in trackerStoreTwoLists.test.ts.
 */
import { assert } from "chai";
import { config } from "../../package.json";
// First, for the import cycle of the Citation Center and its map.
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import { getCitationAvailability } from "../../src/modules/citationCoverageState";
import {
  getCitationStateItemIndex,
  getCitationUnreadStateIndex,
} from "../../src/modules/citationState";
import {
  fetchItemCitationCheck,
  recheckItemCitationAvailability,
} from "../../src/modules/doi";
import { runAutomaticCitationCheck } from "../../src/modules/automaticCheck";
import { automaticCheckTargetId } from "../../src/modules/automaticCheckRecovery";
import { getMonitoredPaperRefs } from "../../src/modules/monitoringState";
import {
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type {
  ObjectPath,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import { whenUnreadViewSettled } from "../../src/modules/trackerStoreAccess";
import { getLocaleID, getString } from "../../src/utils/locale";
import type { FluentMessageId } from "../../typings/i10n";
import { assertRejects } from "../assertRejects";
import { pluginInstance } from "../pluginInstance";
import { watchForSecrets } from "../settingsPage";
import {
  HIGH_WRITER,
  LOCAL_LIBRARY,
  PAPER_A,
  PAPER_B,
  START,
} from "../trackerStoreFixtures";
import {
  a,
  assertFresh,
  assertView,
  b,
  citingWork,
  cleanupRuntime,
  fakeCitingService,
  fakeItem,
  fakeLibrary,
  fixture,
  inert,
  openCenter,
  running,
  settledValue,
  type Fixture,
  until,
} from "./fixtures";
import { Prompts } from "./prompts";
import {
  dated,
  day,
  initialParts,
  type Parts,
  records,
  supported,
} from "./records";

const TOLD = `${config.prefsPrefix}.trackerTwoListsTold`;
const local = (path: ObjectPath): ObjectPath =>
  path.replace("users/7", LOCAL_LIBRARY);

/** The account's list of a paper: W4 is new, and W2 was there before. */
const ofAccount = (path: ObjectPath, seed: WorkId): RecordBatch => ({
  papers: [
    {
      path,
      seed,
      startedAt: day(1),
      lastCheck: {
        value: { at: day(4), totalCount: 2, missing: [] },
        stamp: { sequence: START, writer: HIGH_WRITER },
      },
    },
  ],
  relationships: [
    { paper: path, work: "W2", firstSeen: day(1), alert: false },
    { paper: path, work: "W4", firstSeen: day(4), alert: true },
  ],
});
const together = (...batches: RecordBatch[]): RecordBatch => ({
  papers: batches.flatMap(({ papers = [] }) => papers),
  relationships: batches.flatMap(({ relationships = [] }) => relationships),
});

/** The DOI of the account's list, and the one that was corrected on this computer, which
 * found another work for it. */
const [SYNCHRONIZED, CORRECTED] = [a.doi, `${a.doi}-corrected`];
/**
 * Both lists of the paper A as 0.22.0 to 0.25.0 took them over while Zotero had no user:
 * the one of the former synchronization under the path of its user, with the count and the
 * computer of its decisions, and the one of this computer, which found another work.
 */
const TAKEN_OVER: RecordBatch = {
  papers: [
    {
      path: PAPER_A,
      monitored: { value: true, stamp: { sequence: 1, writer: HIGH_WRITER } },
      coverage: {
        value: supported(SYNCHRONIZED, "W9101", day(9)),
        stamp: { sequence: 1, writer: HIGH_WRITER },
      },
      seed: "W9101",
      startedAt: day(9),
      lastCheck: {
        value: { at: day(9), totalCount: 1, missing: [] },
        stamp: dated(day(9)),
      },
    },
    {
      path: local(PAPER_A),
      coverage: {
        value: supported(CORRECTED, "W9001", day(10)),
        stamp: dated(day(10)),
      },
      seed: "W9001",
      startedAt: day(10),
      lastCheck: {
        value: { at: day(10), totalCount: 1, missing: [] },
        stamp: dated(day(10)),
      },
    },
  ],
  relationships: [
    { paper: PAPER_A, work: "W4", firstSeen: day(9), alert: false },
    { paper: local(PAPER_A), work: "W1", firstSeen: day(10), alert: false },
  ],
};

const words = (papers: number, ...titles: string[]): string =>
  [
    `Zotero is now signed in to your account. For ${papers} of your papers there were two citation lists, of different works at OpenAlex: one of this computer and one of your account. Zotero Craft now uses that of your account.`,
    "The list that was stored on this computer before Zotero was signed in, with its reminders, is kept in the plugin's data but not shown.",
    ...(titles.length ? [`These are: ${titles.join("; ")}`] : []),
  ].join("\n\n");

/** Each paper has a line of its own with both its works, and no other paper in it. */
function assertNames(
  lines: string[],
  pairs: [path: ObjectPath, here: string, account: string][],
): void {
  const missing = pairs.filter(
    ([path, ...works]) =>
      !lines.some(
        (line) =>
          works.every((work) => new RegExp(`\\b${work}\\b`).test(line)) &&
          [...new Set(line.match(/users\/7\/items\/\w+/g))].join() === path,
      ),
  );
  assert.isEmpty(missing, "papers that the console does not name");
}

const { getLocalUserKey } = Zotero.Users;
const { getByLibraryAndKeyAsync } = Zotero.Items;

describe("the start after a sign-in with two lists of one paper", function () {
  this.timeout(120_000); // It only ends a case that hangs.
  let library: ReturnType<typeof fakeLibrary>;
  let prompts: Prompts;
  /** Whether Zotero knows its user. */
  let signedIn: boolean;
  let endService: (() => void) | undefined;
  let log: ReturnType<typeof watchForSecrets>;
  const globals = globalThis as unknown as Record<string, unknown>;
  let globalsBefore: { addon: unknown; ztoolkit: unknown };
  let locale: ReturnType<typeof plugin>["locale"];
  const plugin = () => pluginInstance()!.data;

  beforeEach(function () {
    globalsBefore = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    globals.addon = pluginInstance();
    ({ locale, ztoolkit: globals.ztoolkit } = plugin());
    signedIn = false;
    prompts = new Prompts(() => assert.fail("Unexpected question"));
    log = watchForSecrets();
    library = fakeLibrary();
    Zotero.Users.getLocalUserKey = (() =>
      LOCAL_LIBRARY.split("/")[2]) as typeof getLocalUserKey;
    Zotero.URI.getLibraryPath = (() =>
      signedIn ? "users/7" : LOCAL_LIBRARY) as typeof Zotero.URI.getLibraryPath;
    Zotero.Items.getByLibraryAndKeyAsync = (async (
      _library: number,
      key: string,
    ) => {
      const item = library.items.find((one) => one.key === key);
      return item && Object.assign(item, { loadDataType: async () => {} });
    }) as unknown as typeof getByLibraryAndKeyAsync;
  });

  afterEach(async function () {
    prompts.end();
    try {
      await cleanupRuntime();
    } finally {
      endService?.();
      endService = undefined;
      Object.assign(Zotero.Items, { getByLibraryAndKeyAsync });
      Object.assign(Zotero.Users, { getLocalUserKey });
      library.restore();
      log.end();
      plugin().locale = locale;
      Object.assign(globals, globalsBefore);
    }
  });

  /** Takes the messages that the user has read. */
  const read = (): string[] =>
    prompts.alerts.splice(0).map((text) => text.replace(/[\u2068\u2069]/g, ""));

  /** The papers A and B were checked before Zotero was signed in, with lists of
   * W9001 and W9002, and later these rows. Now it is signed in. */
  const signInWith = async (
    rows: RecordBatch,
    parts: Parts = initialParts(),
  ): Promise<Fixture> =>
    signIn(records({ ...parts, libraries: { "1": LOCAL_LIBRARY } }), rows);

  /** The plugin ran with this store, and got these rows. Now Zotero is signed in. */
  const signIn = async (
    store: RecordBatch,
    rows: RecordBatch = {},
  ): Promise<Fixture> => {
    signedIn = false;
    const f = await fixture(store);
    const runtime = await running(f);
    await runtime.apply(rows);
    await stopTrackerRuntime();
    assert.isEmpty(read(), "nothing is told before the sign-in");
    signedIn = true;
    return f;
  };

  // Faults: a start that ends; the local list shown, or W3 and W2 of it in the account's; a
  // message at each start; one without its papers.
  it("the plugin runs with the account's list, and the user is told once", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    const runtime = await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    assert.isEmpty(f.notices);
    await assertView(runtime, PAPER_A, 1, ["W4"], ["W2", "W4"]);
    await assertView(runtime, local(PAPER_A), 1, ["W2"], ["W1", "W2"]);
    await assertView(runtime, PAPER_B, 1, ["W2"], ["W1", "W2"]);
    const summary = (path: string) =>
      settledValue(runtime.projection.summary(path));
    assert.equal(summary(PAPER_A)!.seed, "W9101");
    assert.isTrue(summary(PAPER_A)!.monitored, "what was decided here");
    assert.equal(summary(PAPER_B)!.seed, "W9002");
    assert.isUndefined(summary(local(PAPER_B)));
    // What the views and the automatic checks read has each paper once.
    assert.sameMembers(
      getMonitoredPaperRefs().map(({ key }) => key),
      [PAPER_A, PAPER_B].map((path) => path.split("/").pop()!),
    );
    const views = [getCitationStateItemIndex(), getCitationUnreadStateIndex()];
    for (const view of views)
      assert.sameMembers(
        [...view.values()].map(
          (one) => ("snapshot" in one ? one.snapshot : one).seedOpenAlexId,
        ),
        ["W9101", "W9002"],
      );
    await assertFresh(f, runtime);

    for (const again of [1, 2]) {
      await stopTrackerRuntime();
      const next = await running(f);
      assert.isEmpty(read(), `start ${again} after it`);
      await assertView(next, PAPER_A, 1, ["W4"], ["W2", "W4"]);
    }
    assert.isEmpty(f.notices);
  });

  // Faults: a message that comes while checks run already, or after them; one that waits
  // for the user while the other parts of the plugin have the runtime, or while it
  // synchronizes.
  it("the message comes before the plugin runs, and the console names the paper with both works", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    let started = false;
    let synchronized = 0;
    let asked = 0;
    f.environment.synchronize = () => {
      synchronized++;
      return { stop() {} };
    };
    const { request } = Zotero.HTTP;
    Zotero.HTTP.request = ((...call: Parameters<typeof request>) => {
      asked++;
      return request.apply(Zotero.HTTP, call);
    }) as typeof request;
    prompts.onAlert = () => {
      assert.deepEqual([started, synchronized, asked], [false, 0, 0]);
      assert.isUndefined(trackerRuntime());
    };
    await running(f);
    started = true;
    assert.lengthOf(read(), 1, "shown while nothing was running or asked");
    assert.equal(synchronized, 1);
    assertNames(log.errors(), [[PAPER_A, "W9001", "W9101"]]);
  });

  // Fault: a note before the message, which nobody has read then.
  it("Zotero stops before it was noted: the next start shows it again", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    let left: typeof library.prefs | undefined;
    prompts.onAlert = () => (left = new Map(library.prefs));
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    await stopTrackerRuntime();
    // What Zotero has on the disk that was stopped while the message was open.
    library.prefs.clear();
    for (const [name, value] of left!) library.prefs.set(name, value);
    prompts.onAlert = undefined;
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    await stopTrackerRuntime();
    await running(f);
    assert.isEmpty(read());
  });

  // Faults: one note for all papers, so that nobody hears of a later one; a message that
  // counts the earlier ones again.
  it("a pair that comes later gets a message of its own", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    const runtime = await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    await runtime.apply(
      together(
        ofAccount(local(PAPER_A).replace(a.key, "CCCC3333"), "W9003"),
        ofAccount(PAPER_A.replace(a.key, "CCCC3333"), "W9103"),
      ),
    );
    assert.isEmpty(read(), "not while the plugin runs");
    await stopTrackerRuntime();
    // The item has no title, or is not in this Zotero.
    await running(f);
    assert.deepEqual(read(), [words(1)]);
    await stopTrackerRuntime();
    await running(f);
    assert.isEmpty(read());
  });

  // Fault: a note by the path alone, which hides the next pair of the same paper.
  it("other works under the same path are told again, on either side", async function () {
    for (const [account, here] of [
      ["W9101", "W9001"],
      ["W9102", "W9001"],
      ["W9102", "W9011"],
    ]) {
      // Another folder of the plugin in the same profile, as after a restored backup.
      const parts = initialParts();
      parts.histories![0].seed = here;
      const f = await signInWith(ofAccount(PAPER_A, account), parts);
      for (const messages of [[words(1, a.title)], []]) {
        await running(f);
        assert.deepEqual(read(), messages, `${here} and ${account}`);
        await stopTrackerRuntime();
      }
    }
  });

  for (const [what, rows] of [
    ["the account has nothing", () => ({})],
    [
      "the account has the same work",
      () => together(ofAccount(PAPER_A, "W9001"), ofAccount(PAPER_B, "W9002")),
    ],
    [
      "the account has only the monitoring",
      () => ({
        papers: [
          {
            path: PAPER_A,
            monitored: {
              value: true,
              stamp: { sequence: START, writer: HIGH_WRITER },
            },
          },
        ],
      }),
    ],
  ] as [string, () => RecordBatch][])
    // Fault: a message about every paper that was moved.
    it(`${what}: no message`, async function () {
      const f = await signInWith(rows());
      const runtime = await running(f);
      assert.isEmpty(read());
      const paths = settledValue(runtime.projection.summaries()).map(
        ({ path }) => path,
      );
      assert.sameMembers(paths, [PAPER_A, PAPER_B]);
    });

  // Fault: a message about a sign-in that has not happened, or that is noted then.
  it("while Zotero is not signed in there is no message, and the sign-in brings it", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    signedIn = false;
    const runtime = await running(f);
    assert.isEmpty(read());
    await assertView(runtime, local(PAPER_A), 1, ["W2"], ["W1", "W2"]);
    await stopTrackerRuntime();
    signedIn = true;
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    // Signed out again: the lists stay as they are, and nothing is told.
    await stopTrackerRuntime();
    signedIn = false;
    await running(f);
    assert.isEmpty(read());
  });

  // Faults: a message that fails and takes the plugin with it, although nothing is lost;
  // one that counts as read.
  it("a message that cannot be shown is logged, the plugin runs, and the next start shows it", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    const reason = "There is no window for a message.";
    prompts.onAlert = () => {
      throw new Error(reason);
    };
    for (const start of ["the first start", "the second one"]) {
      log.errors();
      const runtime = await running(f);
      assert.isEmpty(read(), start);
      const lines = log.errors();
      assert.isTrue(
        lines.some((line) => line.includes(reason)),
        `${start}: the error console`,
      );
      assert.isFalse(library.prefs.has(TOLD), `${start}: nothing is noted`);
      await assertView(runtime, PAPER_A, 1, ["W4"], ["W2", "W4"]);
      await stopTrackerRuntime();
    }
    assert.isEmpty(f.notices, "the plugin has no other complaint");
    prompts.onAlert = undefined;
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
  });

  for (const [what, disturb] of [
    [
      "the item of a title cannot be loaded",
      () => {
        const { getByLibraryAndKeyAsync: before } = Zotero.Items;
        Zotero.Items.getByLibraryAndKeyAsync = (async () => {
          throw new Error("The item cannot be read.");
        }) as typeof before;
        return () =>
          Object.assign(Zotero.Items, { getByLibraryAndKeyAsync: before });
      },
    ],
    [
      "the note about the papers told cannot be read",
      () => {
        library.prefs.set(TOLD, '{"');
        return () => library.prefs.delete(TOLD);
      },
    ],
    [
      "the note about the papers told cannot be written",
      () => {
        const { set } = Zotero.Prefs;
        Zotero.Prefs.set = ((...values: Parameters<typeof set>) => {
          if (values[0] === TOLD) throw new Error("The note is not taken.");
          return set.apply(Zotero.Prefs, values);
        }) as typeof set;
        return () => (Zotero.Prefs.set = set);
      },
    ],
  ] as [string, () => () => unknown][])
    // Fault: a start that ends because of the message about something that is not lost.
    it(`${what}: the plugin runs, and the user is told by the next start at the latest`, async function () {
      const f = await signInWith(ofAccount(PAPER_A, "W9101"));
      const restore = disturb();
      try {
        const runtime = await running(f);
        await assertView(runtime, PAPER_A, 1, ["W4"], ["W2", "W4"]);
        await stopTrackerRuntime();
      } finally {
        restore();
      }
      await running(f);
      const messages = read();
      assert.isNotEmpty(messages);
      for (const message of messages)
        assert.isTrue(message.startsWith(words(1)), message);
      assert.isEmpty(f.notices);
    });

  // Fault: a start that ends because of a read that only the message needs.
  it("the lists cannot be read for the message: that is logged, the plugin runs, and the next start shows it", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    const reason = "The lists cannot be read now.";
    let reads = 0;
    let failing: number | undefined;
    f.environment.onStoreOpened = (store) => {
      reads = 0;
      const { summaries } = store;
      store.summaries = async () => {
        if (++reads === failing) throw new Error(reason);
        return summaries.call(store);
      };
    };
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
    await stopTrackerRuntime();
    // From now on each start reads the same, and the read for the message is the last one.
    await running(f);
    assert.isEmpty(read());
    failing = reads;
    await stopTrackerRuntime();
    library.prefs.delete(TOLD);
    log.errors();
    const runtime = await running(f);
    assert.equal(reads, failing, "it was the last read");
    assert.isEmpty(read());
    assert.isTrue(
      log.errors().some((line) => line.includes(reason)),
      "the error console",
    );
    assert.isFalse(library.prefs.has(TOLD), "nothing is noted");
    assert.isEmpty(f.notices);
    await assertView(runtime, PAPER_A, 1, ["W4"], ["W2", "W4"]);
    await stopTrackerRuntime();
    failing = undefined;
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
  });

  // Faults: a long title that fills the window; one that is cut although it fits.
  it("a title of more than 100 characters is cut, one of 100 is not", async function () {
    // The last letter that stays is one of two code units.
    const start = "L".repeat(98) + "\u{20BB7}";
    const [fits, long] = ["F".repeat(99) + "\u{20BB7}", start + "LL"];
    library.items.splice(
      0,
      library.items.length,
      fakeItem({ ...a, title: fits }),
      fakeItem({ ...b, title: long }),
    );
    const f = await signInWith(
      together(ofAccount(PAPER_A, "W9101"), ofAccount(PAPER_B, "W9102")),
    );
    await running(f);
    assert.deepEqual(read(), [words(2, fits, start + "\u2026")]);
  });

  // Faults: a text that only the English file has, or that names no number or no paper.
  it("the message is in Chinese when Zotero is", async function () {
    const f = await signIn(TAKEN_OVER);
    const file = `${config.addonRef}-addon.ftl`;
    plugin().locale = {
      current: new Localization([file], true, undefined, ["zh-CN"]),
    };
    await running(f);
    assert.deepEqual(read(), [
      [
        "Zotero 现在已登录你的账户。有 1 篇文献存在两份引用列表，对应 OpenAlex 中不同的文献：一份来自这台电脑，一份来自你的账户。Zotero Craft 现在使用账户中的那份。",
        "Zotero 登录之前存储在这台电脑上的那份列表及其提醒仍保留在插件的数据中，但不显示。",
        `这些文献是：${a.title}`,
      ].join("\n\n"),
    ]);
  });

  /** Zotero does not find this text of the plugin: it is asked for one that no file has,
   * so that the answer is the real one. */
  const loseText = (text: FluentMessageId) => {
    const id = getLocaleID(text);
    const { current } = locale!;
    const formatMessagesSync = (keys: { id: string }[]) =>
      current.formatMessagesSync(
        keys.map((key) => (key.id === id ? { ...key, id: `${id}-lost` } : key)),
      );
    plugin().locale = { current: { formatMessagesSync } } as typeof locale;
    assert.equal(getString(text), id, "what the plugin gets for it");
  };

  for (const name of ["rest", "kept", "titles"] as const)
    // Faults: the name of a text in place of the text, or a message without it, which
    // counts as read; a start that ends because of it; one that says nothing of it.
    it(`Zotero does not find the line "${name}" of the message: that is logged, the plugin runs, and the next start tells all of it`, async function () {
      const f = await signIn(TAKEN_OVER);
      const text = `tracker-store-two-lists-${name}` as const;
      let tries = 0;
      prompts.onAlert = () => void tries++;
      loseText(text);
      for (const start of ["the first start", "the second one"]) {
        log.errors();
        const runtime = await running(f);
        assert.isTrue(
          log.errors().some((line) => line.includes(text)),
          `${start}: the error console`,
        );
        assert.equal(tries, 0, `${start}: no window opens`);
        assert.isFalse(library.prefs.has(TOLD), `${start}: nothing is noted`);
        await assertView(runtime, PAPER_A, 0, [], ["W4"]);
        await stopTrackerRuntime();
      }
      assert.isEmpty(f.notices, "the plugin has no other complaint");
      plugin().locale = locale;
      await running(f);
      assert.deepEqual(read(), [words(1, a.title)]);
    });

  for (const [what, doi, listed] of [
    ["the DOI of the account's list", SYNCHRONIZED, true],
    ["the corrected DOI of the local list", CORRECTED, false],
  ] as const)
    // Faults: citations of the one work that are shown or recorded for the other; a list
    // that goes because the paper cannot be shown; a paper that the window lacks although
    // nothing speaks against it.
    it(`the item has ${what}: the Citation Center ${listed ? "lists the paper with the account's citations" : "hides the list once the lookup records that the DOI names the local work"}`, async function () {
      const item = fakeItem({ ...a, doi });
      library.items.splice(0, 1, item);
      const f = await signIn(TAKEN_OVER);
      const runtime = await running(f);
      assert.deepEqual(read(), [words(1, a.title)]);
      assert.deepEqual(
        getCitationAvailability(item),
        listed
          ? { kind: "available", doi, seedOpenAlexId: "W9101" }
          : { kind: "unverified", doi },
      );
      if (!listed) {
        const before = settledValue(runtime.projection.summary(PAPER_A))!;
        const asked: string[] = [];
        endService = await fakeCitingService(
          f,
          (work) => {
            asked.push(work);
            return [citingWork("W1")];
          },
          (value) => {
            asked.push(value);
            return "W9001";
          },
        );
        const since = Date.now();
        await assertRejects(() => fetchItemCitationCheck(item));
        const { coverage, ...list } = settledValue(
          runtime.projection.summary(PAPER_A),
        )!;
        assert.deepInclude(
          coverage!,
          supported(CORRECTED, "W9001", coverage!.assessedAt),
        );
        assert.isAtLeast(Date.parse(coverage!.assessedAt), since);
        const { coverage: _oldCoverage, ...oldList } = before;
        assert.deepEqual(list, oldList, "only coverage changes");
        assert.propertyVal(getCitationAvailability(item), "kind", "other-work");
        await assertRejects(() => fetchItemCitationCheck(item));
        assert.deepEqual(
          asked,
          [CORRECTED],
          "no repeat lookup or citation request",
        );
        assert.deepInclude(await recheckItemCitationAvailability(item), {
          kind: "unavailable",
          reason: "other-work",
        });
        assert.deepEqual(
          asked,
          [CORRECTED, CORRECTED],
          "explicit recheck looks up once",
        );
      }

      const window = await openCenter(item, showCitationCenter);
      try {
        const has = (selector: string) =>
          window.document.querySelector(selector) !== null;
        const papers = "#citation-center-paper-list";
        const row = `${papers} [data-citation-center-paper-key="1:${a.key}"]`;
        const card = (work: WorkId) =>
          `[data-citation-result-entry-id$="/${work}"]`;
        await until(
          () => has(papers) && (!listed || (has(row) && has(card("W4")))),
          listed ? "the paper and its citation" : "the list of papers",
        );
        await whenUnreadViewSettled(window, "center-sidebar");
        await whenUnreadViewSettled(window, "center-detail");
        assert.equal(has(row), listed, "the paper");
        assert.equal(has(card("W4")), listed, "its citation");
        assert.isFalse(has(card("W1")), "the one of the other work");
      } finally {
        disposeCitationCenter();
      }
      await assertView(runtime, PAPER_A, 0, [], ["W4"]);
      await assertView(runtime, local(PAPER_A), 0, [], ["W1"]);
      await assertFresh(f, runtime);
    });

  // Fault: a failing start of another cause that is noted or told as this one.
  it("a start whose store cannot be read tells of nothing but that", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"));
    f.environment.onStoreOpened = (store) => {
      store.summaries = async () => {
        throw new Error("The store cannot be read.");
      };
    };
    await inert(f);
    assert.isEmpty(read());
    f.environment.onStoreOpened = undefined;
    await running(f);
    assert.deepEqual(read(), [words(1, a.title)]);
  });

  // Faults: a number into which Zotero's language puts a separator; a console that names
  // only the papers of the message.
  it("more than a thousand papers: plain digits, five titles, and all of them in the console", async function () {
    const keys = Array.from({ length: 1234 }, (_, n) =>
      `MANY${2000 + n}`.replace(/[01]/g, (digit) => "XY"[Number(digit)]),
    );
    const f = await signInWith(
      together(
        ...keys.flatMap((key, n) => [
          ofAccount(`${LOCAL_LIBRARY}/items/${key}`, `W${1_000_000 + n}`),
          ofAccount(`users/7/items/${key}`, `W${2_000_000 + n}`),
        ]),
      ),
    );
    library.items.push(
      ...keys
        .slice(100, 107)
        .map((key) => fakeItem({ ...a, key, title: `Title ${key}` })),
    );
    await running(f);
    const [text, ...more] = read();
    assert.isEmpty(more);
    const [rest, kept, titles, ...others] = text.split("\n\n");
    assert.isEmpty(others);
    assert.equal(`${rest}\n\n${kept}`, words(1234));
    const named = titles.replace("These are: ", "").split("; ");
    assert.lengthOf(new Set(named), 5);
    assert.includeMembers(
      keys.slice(100, 107).map((key) => `Title ${key}`),
      named,
    );
    assertNames(
      log.errors(),
      keys.map((key, n) => [
        `users/7/items/${key}`,
        `W${1_000_000 + n}`,
        `W${2_000_000 + n}`,
      ]),
    );
  });

  // Faults: a check that puts the citations of the account's work into the local list, or
  // asks for the local work.
  it("the next check is of the account's list, and the local one stays as it is", async function () {
    const rows = ofAccount(PAPER_A, "W9101");
    rows.papers![0].coverage = {
      value: supported(a.doi, "W9101", day(4)),
      stamp: { sequence: START, writer: HIGH_WRITER },
    };
    const f = await signInWith(rows);
    const runtime = await running(f);
    const asked: string[] = [];
    endService = await fakeCitingService(f, (seed) => {
      asked.push(seed);
      return ["W2", "W4", "W5"].map((work) => citingWork(work));
    });
    const result = await fetchItemCitationCheck(fakeItem(a));
    assert.deepEqual(asked, ["W9101"]);
    assert.deepEqual(result!.citationCheck.newWorkIds, ["W5"]);
    await assertView(runtime, PAPER_A, 2, ["W4", "W5"], ["W2", "W4", "W5"]);
    await assertView(runtime, local(PAPER_A), 1, ["W2"], ["W1", "W2"]);
    await assertFresh(f, runtime);
  });

  it("sign-in keeps mismatched local coverage so the account's work is never checked under that DOI", async function () {
    const f = await signInWith(ofAccount(PAPER_A, "W9101"), {
      papers: [{ libraryID: 1, key: a.key, addedAt: day(1) }],
      coverage: [
        { libraryID: 1, key: a.key, ...supported(a.doi, "W9001", day(9)) },
      ],
    });
    const runtime = await running(f);
    assert.isEmpty(read(), "there is one list");
    const { seed, coverage } = settledValue(
      runtime.projection.summary(PAPER_A),
    )!;
    assert.deepEqual([seed, coverage?.seedOpenAlexId], ["W9101", "W9001"]);
    const asked: string[] = [];
    endService = await fakeCitingService(
      f,
      (work) => {
        asked.push(work);
        return ["W2", "W4", "W5"].map((one) => citingWork(one));
      },
      (doi) => {
        asked.push(doi);
        return "W9001";
      },
    );
    const item = library.items[0];
    assert.propertyVal(getCitationAvailability(item), "kind", "other-work");
    await assertRejects(() => fetchItemCitationCheck(item));
    const pass = await runAutomaticCitationCheck(true, [
      automaticCheckTargetId(1, a.key),
    ]);
    assert.deepInclude(pass!, {
      checked: 0,
      skippedUnavailable: 1,
      failures: 0,
    });
    assert.isEmpty(
      asked,
      "ordinary checks and the automatic pass make no requests",
    );
    await assertView(runtime, PAPER_A, 1, ["W4"], ["W2", "W4"]);
  });
});
