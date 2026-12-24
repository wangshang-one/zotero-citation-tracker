/**
 * C6.8: three computers of the old synchronization, each linked with the button of its
 * page, in every order. The old merge itself says what they have to hold after a last
 * old synchronization.
 */
import { assert } from "chai";
import type { LocalStatePayload } from "../../src/modules/localStateFiles";
import { validateLocalStatePayload } from "../../src/modules/localStatePayloadValidation";
import { registerPreferenceTrackerSyncController } from "../../src/modules/preferenceTrackerSyncController";
import {
  buildSyncApplyPlanV2,
  type SyncApplyPreferencesV2,
} from "../../src/modules/syncApplyV2";
import {
  chunkSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
  materializeSyncCitationsV2,
  parseSyncBundleV2,
  serializeSyncBundleV2,
} from "../../src/modules/syncBundleV2";
import { mergeSyncBundlesV2 } from "../../src/modules/syncMergeV2";
import type {
  ObjectPath,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type { LegacyState } from "../../src/modules/trackerStore/legacyImportContract";
import type { TrackerSync } from "../../src/modules/trackerStore/scheduleContract";
import {
  assertOldFiles,
  day,
  EMPTY,
  oldState,
  PAPER_C,
} from "../legacyImportFixtures";
import { KeptPrefs, SettingsPage } from "../settingsPage";
import {
  assertSame,
  COLLECTION_A,
  PAPER_A,
  PAPER_B,
  unreadOf,
} from "../trackerStoreFixtures";
import { until } from "../trackerStore/fixtures";
import { Account, assertSynced, cleanUpSync, Computer } from "./fixtures";

const SEEDS: Record<ObjectPath, WorkId> = {
  [PAPER_A]: "W9001",
  [PAPER_B]: "W9002",
  [PAPER_C]: "W9003",
};
/** An answer of the user on one computer, with the place in the old order. */
type Said = [value: boolean, sequence: number];

interface Old {
  device: string;
  /** Monitored or not. */
  targets: Record<ObjectPath, Said>;
  /** Of each citation in the list of a paper: read or not. */
  reads: Record<ObjectPath, Record<WorkId, Said>>;
}

const refOf = (path: ObjectPath) => ({ libraryID: 1, key: path.split("/")[3] });

/** What the plugin of before holds on such a computer. */
function stateOf({ device, targets, reads }: Old): LegacyState {
  const monitored = (part: string) =>
    Object.entries(targets)
      .filter(([path, [on]]) => on && path.includes(part))
      .map(([path]) => ({ ...refOf(path), addedAt: day(1) }));
  const histories = Object.entries(reads).map(([path, works]) => {
    const ids = (read: boolean) =>
      Object.keys(works).filter((work) => works[work][0] === read);
    return {
      path,
      ...{ seed: SEEDS[path], start: day(1), check: day(9) },
      ...{ count: Object.keys(works).length },
      ...{ read: ids(true), unread: ids(false) },
    };
  });
  const state = oldState({
    papers: monitored("/items/"),
    collections: monitored("/collections/"),
    histories: histories.map(({ path, ...rest }) => ({
      ...refOf(path),
      ...rest,
    })),
    canonical: {
      targets: Object.fromEntries(
        Object.entries(targets).map(([path, [on, sequence]]) => [
          path,
          { monitored: on, sequence, device },
        ]),
      ),
      histories: Object.fromEntries(
        histories.map(({ path, ...rest }) => [path, rest]),
      ),
    },
  });
  // `oldState` gives every read the same stamp; here they decide.
  const bundle = parseSyncBundleV2(state.payload.syncCanonicalState);
  const citations = materializeSyncCitationsV2(bundle);
  for (const [path, works] of Object.entries(reads))
    for (const [work, [, sequence]] of Object.entries(works))
      citations[path].works[work].read.stamp = { sequence, deviceId: device };
  const { chunks, citationManifests } = chunkSyncCitationsV2(
    bundle.document.documentId,
    citations,
  );
  return withPayload(state, {
    syncCanonicalState: serializeSyncBundleV2({
      ...bundle,
      document: { ...bundle.document, updatedBy: device, citationManifests },
      chunks,
    }),
  });
}

function withPayload(
  state: LegacyState,
  change: Partial<LocalStatePayload>,
): LegacyState {
  const payload = { ...state.payload, ...change };
  validateLocalStatePayload(payload);
  return { ...state, payload };
}

const device = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const OLD: Old[] = [
  {
    device: device(1),
    targets: {
      [PAPER_A]: [true, 11],
      [PAPER_B]: [true, 12],
      [COLLECTION_A]: [true, 13],
    },
    reads: {
      [PAPER_A]: { W1: [true, 20], W2: [false, 20], W3: [false, 20] },
      [PAPER_B]: { W1: [true, 20], W4: [false, 20] },
    },
  },
  {
    device: device(2),
    targets: { [PAPER_A]: [false, 15], [PAPER_C]: [true, 14] },
    reads: {
      [PAPER_A]: { W1: [true, 25], W2: [true, 25], W5: [false, 25] },
      [PAPER_C]: { W6: [false, 25] },
    },
  },
  {
    device: device(3),
    targets: { [PAPER_A]: [true, 10], [COLLECTION_A]: [false, 16] },
    reads: {
      [PAPER_A]: { W1: [false, 5], W7: [false, 30] },
      [PAPER_C]: { W6: [true, 30], W8: [false, 30] },
    },
  },
];

const bundleOf = ({ payload }: LegacyState) =>
  parseSyncBundleV2(payload.syncCanonicalState);

/** What the old plugin leaves on a computer after a synchronization that brought it
 * this result of the merge. */
function afterOldSync(
  state: LegacyState,
  merged: CitationTrackerSyncBundleV2,
): LegacyState {
  const plan = buildSyncApplyPlanV2(
    { merged },
    state.payload as unknown as SyncApplyPreferencesV2,
    {
      paper: (path) => ({ ...refOf(path), title: "P", doi: "10.1000/item" }),
      collection: (path) => ({ ...refOf(path), name: "C" }),
    },
  );
  return withPayload(state, plan.preferences);
}

/** What the user sees: the monitoring, the lists, and what is unread. */
interface Shown {
  monitored: Record<ObjectPath, boolean>;
  lists: Record<ObjectPath, WorkId[]>;
  unread: Record<ObjectPath, WorkId[]>;
}

function shownBy(bundle: CitationTrackerSyncBundleV2): Shown {
  const citations = Object.entries(materializeSyncCitationsV2(bundle));
  const lists = (of: (read: boolean) => boolean) =>
    Object.fromEntries(
      citations.map(([path, { works }]) => [
        path,
        Object.keys(works)
          .filter((work) => of(works[work].read.value))
          .sort(),
      ]),
    );
  return {
    monitored: Object.fromEntries(
      Object.entries(bundle.document.targets).map(([path, target]) => [
        path,
        target.monitored,
      ]),
    ),
    lists: lists(() => true),
    unread: lists((read) => !read),
  };
}

async function shownOn(computer: Computer): Promise<Shown> {
  const { papers = [], collections = [] } = await computer.records();
  const shown: Shown = { monitored: {}, lists: {}, unread: {} };
  for (const { path, monitored } of [...papers, ...collections])
    if (monitored) shown.monitored[path] = monitored.value;
  for (const path of Object.keys(SEEDS)) {
    shown.lists[path] = await computer.list(path);
    shown.unread[path] = await unreadOf(computer.store, path);
  }
  return shown;
}

/** A computer that starts for the first time after the update. */
async function updated(
  name: string,
  account: Account,
  state: LegacyState,
): Promise<Computer> {
  // `Computer` always imports this one.
  const { state: empty } = EMPTY;
  EMPTY.state = state;
  try {
    return await Computer.create(name, account);
  } finally {
    EMPTY.state = empty;
  }
}

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

describe("C6.8 old states linked in every order", function () {
  this.timeout(300_000);
  let prefs: KeptPrefs;

  beforeEach(function () {
    prefs = new KeptPrefs({ syncMode: "manual", trackerSyncAccount: "" });
  });

  afterEach(async function () {
    prefs.restore();
    await cleanUpSync();
  });

  /** The user opens the settings of this computer, where he is signed in, and links. */
  async function link(computer: Computer, account: Account): Promise<void> {
    prefs.set("syncMode", "manual");
    const { sync } = computer;
    const tracker = {
      sync,
      schedule: { syncNow: () => sync.syncNow() },
      restoreSession: async () => {},
      stop: () => {},
    } as unknown as TrackerSync;
    const page = await SettingsPage.open((window) =>
      registerPreferenceTrackerSyncController(window, {
        sync: () => tracker,
        account: () => computer.runtime.account(),
        session: {
          getHostedSyncSessionState: () => "signed-in",
          subscribeHostedSyncSessionState: () => () => {},
          configureAndSignInHostedSync: () => assert.fail("signed in already"),
          signOutHostedSync: () => assert.fail("nobody signs out"),
          hostedSyncUser: () => ({ id: account.id, email: "x@example.com" }),
        },
        confirm: () => assert.fail("nothing to ask"),
        setupSql: async () => "",
        copy: () => {},
      }),
    );
    try {
      await until(() => page.action === "link", "the page offers to link");
      page.click("action");
      await until(
        () => sync.status.lastSuccess !== null && !sync.status.running,
        "the first cycle ends",
      );
      assert.equal(prefs.get("syncMode"), "automatic");
    } finally {
      page.leave();
    }
  }

  /** Links three computers with these states in this order. */
  async function linked(states: LegacyState[], order: number[]) {
    const account = await Account.create({ joined: false });
    const computers: Computer[] = [];
    for (const n of order) {
      const computer = await updated(`computer ${n + 1}`, account, states[n]);
      computers.push(computer);
      await link(computer, account);
    }
    if (!account.document) await account.join();
    for (const computer of computers) await computer.cycle();
    await assertSynced(account, computers, String(order));
    for (const { files } of computers) await assertOldFiles(files);
    const shown = await shownOn(computers[0]);
    for (const computer of computers) {
      assert.deepEqual(await shownOn(computer), shown, computer.name);
      await computer.leave();
    }
    return { rows: await account.records(), shown };
  }

  // Faults: a merge in which the last computer, or the first one, wins; an act of the
  // page that replaces one side by the other.
  it("gives all of them the same, whatever the order is", async function () {
    const states = OLD.map(stateOf);
    let first: { rows: RecordBatch; shown: Shown } | undefined;
    for (const order of ORDERS) {
      const result = await linked(states, order);
      first ??= result;
      assertSame(result.rows, first.rows, `the account after ${order}`);
      assert.deepEqual(result.shown, first.shown);
    }
    const { lists } = first!.shown;
    assert.sameMembers(lists[PAPER_A], ["W1", "W2", "W3", "W5", "W7"]);
    assert.sameMembers(lists[PAPER_B], ["W1", "W4"]);
    assert.sameMembers(lists[PAPER_C], ["W6", "W8"]);
  });

  // Faults: a read of the old synchronization that comes back as unread; a paper that is
  // monitored again although it was taken off elsewhere.
  it("gives what the old merge gives after a last old synchronization", async function () {
    const states = OLD.map(stateOf);
    const merged = states.map(bundleOf).reduce(mergeSyncBundlesV2);
    const expected = shownBy(merged);
    assert.deepEqual(expected.monitored, {
      [PAPER_A]: false,
      [PAPER_B]: true,
      [PAPER_C]: true,
      [COLLECTION_A]: false,
    });
    assert.deepEqual(expected.unread, {
      [PAPER_A]: ["W3", "W5", "W7"],
      [PAPER_B]: ["W4"],
      [PAPER_C]: ["W8"],
    });
    const synchronized = states.map((state) => afterOldSync(state, merged));
    for (const order of ORDERS) {
      const { shown } = await linked(synchronized, order);
      assert.deepEqual(shown, expected, `the order ${order}`);
    }
  });
});
