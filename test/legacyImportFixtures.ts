/**
 * Old states, and the surroundings of one import, for the tests of
 * `src/modules/trackerStore/legacyImportContract.ts`.
 *
 * The old states are built with the serializers of the old format and pass its
 * own validation. The rows expected of them are written out by hand from the
 * contract; nothing here converts anything.
 */
import { assert } from "chai";
import { serializeCitationCoverageState } from "../src/modules/citationCoverageState";
import { prepareItemCitationUpgrade } from "../src/modules/itemCitationUpgrade";
import type { LocalStatePayload } from "../src/modules/localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  LOCAL_STATE_GENERATIONS_DIRECTORY,
} from "../src/modules/localStateGenerationStore";
import { validateLocalStatePayload } from "../src/modules/localStatePayloadValidation";
import type { LocalCitationSeedValue } from "../src/modules/localStateValidation";
import { LocalStateWorkerClient } from "../src/modules/localStateWorkerClient";
import {
  chunkSyncCitationsV2,
  serializeSyncBundleV2,
  SYNC_CANONICAL_BUNDLE_V2_FORMAT,
  type SyncMaterializedCitationV2,
} from "../src/modules/syncBundleV2";
import { serializeObservedSyncLogicalClock } from "../src/modules/syncLogicalClock";
import type {
  Coverage,
  ObjectPath,
  RecordBatch,
  Stamp,
  WorkId,
} from "../src/modules/trackerStore/contract";
import { compareWithLegacyState } from "../src/modules/trackerStore/legacyComparison";
import { convertLegacyState } from "../src/modules/trackerStore/legacyConversion";
import { importLegacyState } from "../src/modules/trackerStore/legacyImport";
import {
  IMPORT_FOLDER_SUFFIX,
  IMPORT_RECORD_FILE,
  IMPORT_WRITER,
  type ImportEnvironment,
  type ImportStep,
  type LegacyState,
  type StoredState,
} from "../src/modules/trackerStore/legacyImportContract";
import {
  COLLECTION_A,
  LOCAL_COLLECTION,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  PAPER_A,
  PAPER_B,
  assertCounts,
  assertSame,
  assertSound,
  assertUnchanged,
  environment,
  filesOf,
  iso,
  normalized,
  openStore,
  pendingOf,
  recordsOf,
  viewsByDefinition,
  writeFiles,
  type TestEnvironment,
} from "./trackerStoreFixtures";

export const DOCUMENT = "11111111-1111-4111-8111-111111111111";
export const DEVICE = "22222222-2222-4222-8222-222222222222";
/** Wrote some of the stamps, but not the canonical document (`updatedBy`). */
export const OTHER_DEVICE = "44444444-4444-4444-8444-444444444444";
const GENERATION = "33333333-3333-4333-8333-333333333333";
/** Of every item in the old state. The import never shows or stores it. */
export const TITLE = "A title that stays in Zotero";

export const PAPER_C = "users/7/items/HHHH8888";
export const GROUP_PAPER = "groups/42/items/GGGG7777";
export const GROUP_COLLECTION = "groups/42/collections/KKKK2222";
/** In a group that this computer no longer has: only the canonical state knows
 * it, by its path, and `libraries` does not name it. */
export const GONE_PAPER = "groups/99/items/MMMM3333";
export const GONE_COLLECTION = "groups/99/collections/NNNN4444";
/** Monitored, and not checked yet: it has no citation history. */
export const NEW_PAPER = "users/7/items/QQQQ5555";
/** Nothing but a coverage is known of it. */
export const COVERED_PAPER = "users/7/items/RRRR6666";

/** Library IDs of this computer. */
const LIBRARIES = { "1": "users/7", "5": "groups/42" };

export const day = (number: number): string =>
  `2026-09-${String(number).padStart(2, "0")}T08:00:00.000Z`;
/** A value of the canonical state keeps its stamp. */
export const kept = (sequence: number, writer = DEVICE): Stamp => ({
  sequence,
  writer,
});
/** Any other value has its own time and the fixed writer. */
export const dated = (time: string): Stamp => ({
  sequence: Date.parse(time),
  writer: IMPORT_WRITER,
});

/* ---------------------------------------------------------- old states --- */

interface LocalRef {
  libraryID: number;
  key: string;
}
interface LocalHistory extends LocalRef {
  seed: WorkId;
  start: string;
  check: string;
  count?: number;
  read: WorkId[];
  unread?: WorkId[];
}
interface CanonicalHistory {
  seed: WorkId;
  start: string;
  check: string;
  count: number;
  read: WorkId[];
  unread: WorkId[];
}

interface CanonicalStamp {
  sequence: number;
  /** `DEVICE` without it. */
  device?: string;
}

export interface OldParts {
  libraries?: Record<string, string>;
  papers?: (LocalRef & { addedAt: string })[];
  collections?: (LocalRef & { addedAt: string })[];
  histories?: LocalHistory[];
  /** Writes `histories` in the first format, by seed and not by item. */
  firstFormat?: boolean;
  unbound?: Record<WorkId, Omit<LocalHistory, "libraryID" | "key" | "seed">>;
  coverage?: (LocalRef & Coverage)[];
  /** Without it there was no hosted sync yet. */
  canonical?: {
    targets?: Record<ObjectPath, { monitored: boolean } & CanonicalStamp>;
    coverage?: Record<ObjectPath, { value: Coverage } & CanonicalStamp>;
    histories?: Record<ObjectPath, CanonicalHistory>;
  };
}

function localSeed(
  history: Omit<LocalHistory, "libraryID" | "key" | "seed">,
): LocalCitationSeedValue {
  return {
    seenWorkIds: [...history.read, ...(history.unread ?? [])].sort(),
    ...(history.unread ? { unreadWorkIds: history.unread } : {}),
    initializedAt: history.start,
    lastCheckedAt: history.check,
    ...(history.count === undefined ? {} : { totalCount: history.count }),
  };
}

function citationState(parts: OldParts): string {
  const histories = (parts.histories ?? []).map((history) => ({
    ...history,
    record: {
      ...localSeed(history),
      zoteroItem: {
        libraryID: history.libraryID,
        key: history.key,
        title: TITLE,
        doi: "10.1000/item",
      },
    },
  }));
  if (parts.firstFormat)
    return JSON.stringify({
      version: 1,
      seeds: Object.fromEntries([
        ...histories.map(({ seed, record }) => [seed, record]),
        ...Object.entries(parts.unbound ?? {}).map(([seed, history]) => [
          seed,
          localSeed(history),
        ]),
      ]),
    });
  return JSON.stringify({
    version: 2,
    items: Object.fromEntries(
      histories.map(({ libraryID, key, seed, record }) => [
        `${libraryID}:${key}`,
        { ...record, seedOpenAlexId: seed },
      ]),
    ),
    unboundLegacySeeds: Object.fromEntries(
      Object.entries(parts.unbound ?? {}).map(([seed, history]) => [
        seed,
        localSeed(history),
      ]),
    ),
    recoveryPending: false,
  });
}

/** Above every sequence of these states. */
const LAST_SEQUENCE = 1000;

function canonicalState({
  targets = {},
  coverage = {},
  histories = {},
}: NonNullable<OldParts["canonical"]>): string {
  const stampOf = ({ sequence, device }: CanonicalStamp) => ({
    sequence,
    deviceId: device ?? DEVICE,
  });
  const citations: Record<string, SyncMaterializedCitationV2> = {};
  for (const [path, history] of Object.entries(histories)) {
    const unread = new Set(history.unread);
    citations[path] = {
      seedOpenAlexId: history.seed,
      initializedAt: history.start,
      lastCheckedAt: history.check,
      totalCount: history.count,
      works: Object.fromEntries(
        [...history.read, ...history.unread].map((work) => [
          work,
          {
            firstSeenAt: history.start,
            read: { value: !unread.has(work), stamp: stampOf({ sequence: 7 }) },
          },
        ]),
      ),
    };
  }
  const { citationManifests, chunks } = chunkSyncCitationsV2(
    DOCUMENT,
    citations,
  );
  return serializeSyncBundleV2({
    format: SYNC_CANONICAL_BUNDLE_V2_FORMAT,
    schemaVersion: 2,
    document: {
      format: "citation-tracker-sync",
      schemaVersion: 2,
      documentId: DOCUMENT,
      updatedAt: day(20),
      updatedBy: DEVICE,
      maxSequence: LAST_SEQUENCE,
      targets: Object.fromEntries(
        Object.entries(targets).map(([path, { monitored, ...stamp }]) => [
          path,
          {
            kind: path.includes("/collections/") ? "collection" : "paper",
            monitored,
            stamp: stampOf(stamp),
          },
        ]),
      ),
      coverageRecords: Object.fromEntries(
        Object.entries(coverage).map(([path, { value, ...stamp }]) => [
          path,
          { ...value, stamp: stampOf(stamp) },
        ]),
      ),
      citationManifests,
    },
    chunks,
  });
}

/** An old state that passes the validation of the old format. */
export function oldState(parts: OldParts): LegacyState {
  const payload: LocalStatePayload = {
    monitoredPapers: JSON.stringify({
      papers: (parts.papers ?? []).map((row) => ({ ...row, title: TITLE })),
    }),
    monitoredCollections: JSON.stringify({
      collections: (parts.collections ?? []).map((row) => ({
        ...row,
        name: TITLE,
      })),
    }),
    citationState: citationState(parts),
    citationCoverageState: serializeCitationCoverageState(parts.coverage ?? []),
    syncCanonicalState: parts.canonical ? canonicalState(parts.canonical) : "",
    syncDocumentId: parts.canonical ? DOCUMENT : "",
    syncLogicalClockState: parts.canonical
      ? serializeObservedSyncLogicalClock(LAST_SEQUENCE, "")
      : "",
  };
  validateLocalStatePayload(payload);
  return {
    payload,
    generationId: GENERATION,
    revision: 17,
    libraries: parts.libraries ?? LIBRARIES,
  };
}

export const supported = (
  identifier: string,
  seedOpenAlexId: WorkId,
  assessedAt: string,
): Coverage => ({
  source: "openalex",
  identifier,
  status: "supported",
  assessedAt,
  seedOpenAlexId,
});
export const notFound = (
  identifier: string,
  assessedAt: string,
  nextRecheckAt: string,
): Coverage => ({
  source: "openalex",
  identifier,
  status: "temporarily-unavailable",
  reason: "openalex-not-found",
  assessedAt,
  nextRecheckAt,
});

/**
 * Local histories in the first format beside a canonical state: what is on disk
 * before the old plugin has upgraded it, and marked the recovery as pending.
 */
export function beforeUpgrade(): LegacyState {
  const history = {
    seed: "W9001",
    start: day(1),
    check: day(9),
    count: 2,
    read: ["W1"],
    unread: ["W2"],
  };
  return oldState({
    firstFormat: true,
    histories: [{ libraryID: 1, key: "AAAA1111", ...history }],
    canonical: { histories: { [PAPER_A]: history } },
  });
}

/** The same without any local histories: the component is empty. */
export function withoutLocalHistories(): LegacyState {
  const state = beforeUpgrade();
  const payload = { ...state.payload, citationState: "" };
  validateLocalStatePayload(payload);
  return { ...state, payload };
}

/**
 * A canonical history whose local components are still to be confirmed by a manual
 * sync: the old plugin itself makes this state, when it changes the first format
 * into the second one. All that is wrong in it is that the recovery is pending.
 */
export function pendingRecovery(): LegacyState {
  const state = beforeUpgrade();
  const payload = prepareItemCitationUpgrade(state.payload, { "users/7": 1 });
  validateLocalStatePayload(payload);
  assert.isTrue(JSON.parse(payload.citationState).recoveryPending);
  return { ...state, payload };
}

/** Two libraries with one path. Each has a history of the item A, and an unread work
 * that the other has not: one of them would be lost. */
export function onePathForTwo(): LegacyState {
  const history = {
    key: "AAAA1111",
    seed: "W9001",
    start: day(1),
    check: day(9),
    read: ["W1"],
  };
  return oldState({
    libraries: { "1": "users/7", "5": "users/7" },
    histories: [
      { libraryID: 1, ...history, unread: ["W2"] },
      { libraryID: 5, ...history, unread: ["W3"] },
    ],
  });
}

/** An old state and, by hand, every row the store must hold after its import. */
export interface Example {
  state: LegacyState;
  rows: Required<Omit<RecordBatch, "works">>;
}

/**
 * Both sources name A and one collection. The canonical state alone holds the
 * paper and the collection of a group that is gone, both with a false flag; the
 * local components alone hold those of the group 42. W3 is unread for A and read
 * for the paper that is gone. Two papers have no history: one is only monitored,
 * by the local components, and of one the canonical state knows the coverage.
 */
export const BOTH: Example = {
  state: oldState({
    papers: [
      { libraryID: 1, key: "AAAA1111", addedAt: day(1) },
      { libraryID: 5, key: "GGGG7777", addedAt: day(3) },
      { libraryID: 1, key: "QQQQ5555", addedAt: day(10) },
    ],
    collections: [
      { libraryID: 1, key: "CCCC3333", addedAt: day(2) },
      { libraryID: 5, key: "KKKK2222", addedAt: day(4) },
    ],
    histories: [
      {
        libraryID: 1,
        key: "AAAA1111",
        seed: "W9001",
        start: day(1),
        check: day(9),
        count: 7,
        read: ["W1", "W2"],
        unread: ["W3"],
      },
      {
        libraryID: 5,
        key: "GGGG7777",
        seed: "W9005",
        start: day(3),
        check: day(8),
        count: 5,
        read: ["W1"],
        unread: ["W5"],
      },
    ],
    coverage: [
      {
        libraryID: 1,
        key: "AAAA1111",
        ...supported("10.1000/a", "W9001", day(9)),
      },
      {
        libraryID: 5,
        key: "GGGG7777",
        ...supported("10.1000/g", "W9005", day(8)),
      },
    ],
    canonical: {
      targets: {
        [PAPER_A]: { monitored: true, sequence: 11, device: OTHER_DEVICE },
        [COLLECTION_A]: { monitored: true, sequence: 12 },
        [GONE_PAPER]: { monitored: false, sequence: 13 },
        [GONE_COLLECTION]: { monitored: false, sequence: 14 },
      },
      coverage: {
        [PAPER_A]: {
          value: supported("10.1000/a", "W9001", day(9)),
          sequence: 15,
        },
        [GONE_PAPER]: {
          value: notFound("10.1000/gone", day(6), day(28)),
          sequence: 16,
          device: OTHER_DEVICE,
        },
        [COVERED_PAPER]: {
          value: notFound("10.1000/r", day(4), day(24)),
          sequence: 17,
        },
      },
      histories: {
        [PAPER_A]: {
          seed: "W9001",
          start: day(1),
          check: day(9),
          count: 7,
          read: ["W1", "W2"],
          unread: ["W3"],
        },
        [GONE_PAPER]: {
          seed: "W9002",
          start: day(2),
          check: day(7),
          count: 2,
          read: ["W3"],
          unread: ["W4"],
        },
      },
    },
  }),
  rows: {
    collections: [
      { path: COLLECTION_A, monitored: { value: true, stamp: kept(12) } },
      {
        path: GROUP_COLLECTION,
        monitored: { value: true, stamp: dated(day(4)) },
      },
      { path: GONE_COLLECTION, monitored: { value: false, stamp: kept(14) } },
    ],
    papers: [
      {
        path: PAPER_A,
        monitored: { value: true, stamp: kept(11, OTHER_DEVICE) },
        seed: "W9001",
        startedAt: day(1),
        lastCheck: {
          value: { at: day(9), totalCount: 7, missing: [] },
          stamp: dated(day(9)),
        },
        coverage: {
          value: supported("10.1000/a", "W9001", day(9)),
          stamp: kept(15),
        },
      },
      {
        path: GROUP_PAPER,
        monitored: { value: true, stamp: dated(day(3)) },
        seed: "W9005",
        startedAt: day(3),
        lastCheck: {
          value: { at: day(8), totalCount: 5, missing: [] },
          stamp: dated(day(8)),
        },
        coverage: {
          value: supported("10.1000/g", "W9005", day(8)),
          stamp: dated(day(8)),
        },
      },
      {
        path: GONE_PAPER,
        monitored: { value: false, stamp: kept(13) },
        seed: "W9002",
        startedAt: day(2),
        lastCheck: {
          value: { at: day(7), totalCount: 2, missing: [] },
          stamp: dated(day(7)),
        },
        coverage: {
          value: notFound("10.1000/gone", day(6), day(28)),
          stamp: kept(16, OTHER_DEVICE),
        },
      },
      { path: NEW_PAPER, monitored: { value: true, stamp: dated(day(10)) } },
      {
        path: COVERED_PAPER,
        coverage: {
          value: notFound("10.1000/r", day(4), day(24)),
          stamp: kept(17),
        },
      },
    ],
    relationships: [
      { paper: PAPER_A, work: "W1", firstSeen: day(1), alert: false },
      { paper: PAPER_A, work: "W2", firstSeen: day(1), alert: false },
      { paper: PAPER_A, work: "W3", firstSeen: day(1), alert: true },
      { paper: GROUP_PAPER, work: "W1", firstSeen: day(3), alert: false },
      { paper: GROUP_PAPER, work: "W5", firstSeen: day(3), alert: true },
      { paper: GONE_PAPER, work: "W3", firstSeen: day(2), alert: false },
      { paper: GONE_PAPER, work: "W4", firstSeen: day(2), alert: true },
    ],
  },
};

/**
 * The sources disagree about every value for which the contract has a rule. The two
 * papers without a history come from the other source than in `BOTH`.
 */
export const DIFFERENT: Example = {
  state: oldState({
    papers: [
      { libraryID: 1, key: "AAAA1111", addedAt: day(3) },
      { libraryID: 1, key: "HHHH8888", addedAt: day(3) },
    ],
    collections: [{ libraryID: 1, key: "CCCC3333", addedAt: day(2) }],
    histories: [
      {
        libraryID: 1,
        key: "AAAA1111",
        seed: "W9001",
        start: day(1),
        check: day(9),
        count: 40,
        read: ["W1", "W4"],
        unread: ["W2"],
      },
      {
        libraryID: 1,
        key: "BBBB2222",
        seed: "W9002",
        start: day(4),
        check: day(6),
        read: ["W1"],
        unread: [],
      },
      {
        libraryID: 1,
        key: "HHHH8888",
        seed: "W9003",
        start: day(1),
        check: day(5),
        count: 8,
        read: ["W6"],
        unread: [],
      },
      {
        libraryID: 5,
        key: "GGGG7777",
        seed: "W9005",
        start: day(3),
        check: day(8),
        read: ["W7", "W8"],
        unread: ["W1"],
      },
    ],
    coverage: [
      {
        libraryID: 1,
        key: "AAAA1111",
        ...supported("10.1000/a", "W9001", day(9)),
      },
      {
        libraryID: 1,
        key: "BBBB2222",
        ...notFound("10.1000/b", day(5), day(25)),
      },
      {
        libraryID: 1,
        key: "HHHH8888",
        ...supported("10.1000/old", "W9003", day(5)),
      },
      {
        libraryID: 1,
        key: "RRRR6666",
        ...notFound("10.1000/r", day(4), day(24)),
      },
    ],
    canonical: {
      targets: {
        [PAPER_A]: { monitored: false, sequence: 21 },
        [PAPER_B]: { monitored: true, sequence: 23 },
        [PAPER_C]: { monitored: true, sequence: 25 },
        [COLLECTION_A]: { monitored: false, sequence: 27 },
        [NEW_PAPER]: { monitored: true, sequence: 28 },
      },
      coverage: {
        [PAPER_A]: {
          value: notFound("10.1000/a", day(8), day(28)),
          sequence: 22,
        },
        [PAPER_B]: {
          value: supported("10.1000/b", "W9002", day(7)),
          sequence: 24,
        },
        [PAPER_C]: {
          value: supported("10.1000/new", "W9003", day(5)),
          sequence: 26,
        },
      },
      histories: {
        [PAPER_A]: {
          seed: "W9001",
          start: day(2),
          check: day(8),
          count: 30,
          read: ["W1", "W2", "W5"],
          unread: ["W3"],
        },
        [PAPER_B]: {
          seed: "W9002",
          start: day(2),
          check: day(7),
          count: 12,
          read: [],
          unread: ["W1"],
        },
        [PAPER_C]: {
          seed: "W9003",
          start: day(1),
          check: day(5),
          count: 9,
          read: ["W6"],
          unread: [],
        },
        [GROUP_PAPER]: {
          seed: "W9005",
          start: day(3),
          check: day(7),
          count: 50,
          read: ["W9"],
          unread: [],
        },
      },
    },
  }),
  rows: {
    collections: [
      {
        path: COLLECTION_A,
        monitored: { value: true, stamp: dated(day(2)) },
      },
    ],
    papers: [
      {
        // The earlier start, the later check and the later coverage are local.
        path: PAPER_A,
        monitored: { value: true, stamp: dated(day(3)) },
        seed: "W9001",
        startedAt: day(1),
        lastCheck: {
          value: { at: day(9), totalCount: 40, missing: [] },
          stamp: dated(day(9)),
        },
        coverage: {
          value: supported("10.1000/a", "W9001", day(9)),
          stamp: dated(day(9)),
        },
      },
      {
        // Here all three are canonical, and only there it is monitored.
        path: PAPER_B,
        monitored: { value: true, stamp: kept(23) },
        seed: "W9002",
        startedAt: day(2),
        lastCheck: {
          value: { at: day(7), totalCount: 12, missing: [] },
          stamp: dated(day(7)),
        },
        coverage: {
          value: supported("10.1000/b", "W9002", day(7)),
          stamp: kept(24),
        },
      },
      {
        // Equal times: the canonical count and coverage.
        path: PAPER_C,
        monitored: { value: true, stamp: kept(25) },
        seed: "W9003",
        startedAt: day(1),
        lastCheck: {
          value: { at: day(5), totalCount: 9, missing: [] },
          stamp: dated(day(5)),
        },
        coverage: {
          value: supported("10.1000/new", "W9003", day(5)),
          stamp: kept(26),
        },
      },
      {
        // The later check is local and has no count: three works are known there,
        // one in the canonical state, four after the union.
        path: GROUP_PAPER,
        seed: "W9005",
        startedAt: day(3),
        lastCheck: {
          value: { at: day(8), totalCount: 4, missing: [] },
          stamp: dated(day(8)),
        },
      },
      { path: NEW_PAPER, monitored: { value: true, stamp: kept(28) } },
      {
        path: COVERED_PAPER,
        coverage: {
          value: notFound("10.1000/r", day(4), day(24)),
          stamp: dated(day(4)),
        },
      },
    ],
    relationships: [
      { paper: PAPER_A, work: "W1", firstSeen: day(1), alert: false },
      // Unread in the local components only, then in the canonical state only.
      { paper: PAPER_A, work: "W2", firstSeen: day(1), alert: true },
      { paper: PAPER_A, work: "W3", firstSeen: day(1), alert: true },
      { paper: PAPER_A, work: "W4", firstSeen: day(1), alert: false },
      { paper: PAPER_A, work: "W5", firstSeen: day(1), alert: false },
      { paper: PAPER_B, work: "W1", firstSeen: day(2), alert: true },
      { paper: PAPER_C, work: "W6", firstSeen: day(1), alert: false },
      { paper: GROUP_PAPER, work: "W1", firstSeen: day(3), alert: true },
      { paper: GROUP_PAPER, work: "W7", firstSeen: day(3), alert: false },
      { paper: GROUP_PAPER, work: "W8", firstSeen: day(3), alert: false },
      { paper: GROUP_PAPER, work: "W9", firstSeen: day(3), alert: false },
    ],
  },
};

/** No hosted sync and no Zotero account: local components alone, with the
 * citation history still in its first format. */
export const LOCAL_ONLY: Example = {
  state: oldState({
    libraries: { "1": LOCAL_LIBRARY },
    firstFormat: true,
    papers: [{ libraryID: 1, key: "EEEE5555", addedAt: day(1) }],
    collections: [{ libraryID: 1, key: "FFFF6666", addedAt: day(2) }],
    histories: [
      {
        libraryID: 1,
        key: "EEEE5555",
        seed: "W9003",
        start: day(1),
        check: day(9),
        count: 4,
        read: ["W1"],
        unread: ["W2"],
      },
    ],
    coverage: [
      {
        libraryID: 1,
        key: "EEEE5555",
        ...supported("10.1000/e", "W9003", day(9)),
      },
    ],
  }),
  rows: {
    collections: [
      {
        path: LOCAL_COLLECTION,
        monitored: { value: true, stamp: dated(day(2)) },
      },
    ],
    papers: [
      {
        path: LOCAL_PAPER,
        monitored: { value: true, stamp: dated(day(1)) },
        seed: "W9003",
        startedAt: day(1),
        lastCheck: {
          value: { at: day(9), totalCount: 4, missing: [] },
          stamp: dated(day(9)),
        },
        coverage: {
          value: supported("10.1000/e", "W9003", day(9)),
          stamp: dated(day(9)),
        },
      },
    ],
    relationships: [
      { paper: LOCAL_PAPER, work: "W1", firstSeen: day(1), alert: false },
      { paper: LOCAL_PAPER, work: "W2", firstSeen: day(1), alert: true },
    ],
  },
};

/** The coverage names another work than the history of the same paper. Both are
 * kept; the check of the paper reports it later. */
export const OTHER_WORK: Example = {
  state: oldState({
    histories: [
      {
        libraryID: 1,
        key: "AAAA1111",
        seed: "W9001",
        start: day(1),
        check: day(9),
        count: 2,
        read: ["W1"],
        unread: ["W2"],
      },
    ],
    coverage: [
      {
        libraryID: 1,
        key: "AAAA1111",
        ...supported("10.1000/a", "W9008", day(8)),
      },
    ],
  }),
  rows: {
    collections: [],
    papers: [
      {
        path: PAPER_A,
        seed: "W9001",
        startedAt: day(1),
        lastCheck: {
          value: { at: day(9), totalCount: 2, missing: [] },
          stamp: dated(day(9)),
        },
        coverage: {
          value: supported("10.1000/a", "W9008", day(8)),
          stamp: dated(day(8)),
        },
      },
    ],
    relationships: [
      { paper: PAPER_A, work: "W1", firstSeen: day(1), alert: false },
      { paper: PAPER_A, work: "W2", firstSeen: day(1), alert: true },
    ],
  },
};

/** Nothing was ever monitored or synchronized. */
export const EMPTY: Example = {
  state: oldState({}),
  rows: { collections: [], papers: [], relationships: [] },
};

/** One history that does not fit into one batch; every thousandth work is
 * unread. Both sources hold it. */
export const LARGE_COUNT = 12_001;
export function largeExample(): Example {
  const works = Array.from({ length: LARGE_COUNT }, (_, index) => index + 1);
  const isUnread = (number: number) => number % 1000 === 0;
  const history = {
    seed: "W90001",
    start: day(1),
    check: day(9),
    count: LARGE_COUNT,
    read: works
      .filter((number) => !isUnread(number))
      .map((number) => `W${number}`),
    unread: works.filter(isUnread).map((number) => `W${number}`),
  };
  return {
    state: oldState({
      histories: [{ libraryID: 1, key: "AAAA1111", ...history }],
      canonical: { histories: { [PAPER_A]: history } },
    }),
    rows: {
      collections: [],
      papers: [
        {
          path: PAPER_A,
          seed: "W90001",
          startedAt: day(1),
          lastCheck: {
            value: { at: day(9), totalCount: LARGE_COUNT, missing: [] },
            stamp: dated(day(9)),
          },
        },
      ],
      relationships: works.map((number) => ({
        paper: PAPER_A,
        work: `W${number}`,
        firstSeen: day(1),
        alert: isUnread(number),
      })),
    },
  };
}

/* ---------------------------------------------------------------- rows --- */

/**
 * The rows of all batches in one form for comparisons. They are not merged, so
 * a row that came twice or in parts stays visible.
 */
export function rowsOf(batches: Iterable<RecordBatch>): RecordBatch {
  const all = [...batches];
  return normalized({
    collections: all.flatMap((batch) => batch.collections ?? []),
    papers: all.flatMap((batch) => batch.papers ?? []),
    relationships: all.flatMap((batch) => batch.relationships ?? []),
    works: all.flatMap((batch) => batch.works ?? []),
  });
}

/** What a store with these records shows, by the definitions of the plan. */
export function storedOf(records: RecordBatch): StoredState {
  const views = [...viewsByDefinition(records)];
  return {
    records,
    cards: views.map(([paper, { cards }]) => ({
      paper,
      unread: cards.filter((card) => card.unread).map((card) => card.work),
      unlisted: cards.filter((card) => !card.listed).map((card) => card.work),
    })),
    unreadCounts: Object.fromEntries(
      views.map(([paper, { summary }]) => [paper, summary.unreadCount]),
    ),
  };
}

/* -------------------------------------------------------- surroundings --- */

/** The two pure functions, called without a worker between. */
export const DIRECT: ImportEnvironment["worker"] = {
  async *convert(state) {
    yield* convertLegacyState(state);
  },
  compare: async (state, stored) => compareWithLegacyState(state, stored),
};

/*
 * The scaffold bundles every test file separately, and all of them run in one
 * window. Two test files that use this one therefore hold two loads of the import,
 * as two loads of the plugin do.
 */
type Importer = typeof importLegacyState;
const loads: Importer[] = ((
  globalThis as unknown as { legacyImportTestLoads?: Importer[] }
).legacyImportTestLoads ??= []);
loads.push(importLegacyState);

/** `importLegacyState` of another load, when another test file is loaded. */
export function importerOfAnotherLoad(): Importer {
  const importer = loads.find((one) => one !== importLegacyState);
  // Without a second load the promise is not tested, and that is a failure.
  if (!importer)
    throw new Error(
      "No other load of the import: run legacyConversion.test.ts in this window.",
    );
  return importer;
}

/** The old files, under the generation that every old state here names. Their
 * content does not matter to the import. */
const OLD_FILES = new Map(
  [
    LOCAL_STATE_CURRENT_FILE,
    `${LOCAL_STATE_GENERATIONS_DIRECTORY}/${GENERATION}/manifest.json`,
    `${LOCAL_STATE_GENERATIONS_DIRECTORY}/${GENERATION}/citation-state.json`,
  ].map((name) => [name, new TextEncoder().encode(`the old ${name}`)]),
);

export interface ImportTest extends TestEnvironment, ImportEnvironment {
  /** Holds everything an import may touch. */
  root: string;
  /** Folder of the old generations and of the receipt. */
  old: string;
  onImportStep?: (step: ImportStep) => Promise<void>;
}

/** With `files` in the root in place of the old files. */
export async function importTest(
  files?: Map<string, Uint8Array>,
): Promise<ImportTest> {
  const base = await environment();
  const root = PathUtils.parent(base.directory)!;
  const old = PathUtils.join(root, "old-state");
  if (files) await writeFiles(root, files);
  else await writeFiles(old, OLD_FILES);
  // The same object: its clock and its steps read their fields from it.
  const env: ImportTest = Object.assign(base, {
    root,
    old,
    receipt: PathUtils.join(old, "imported.json"),
    worker: DIRECT,
    importStep: async (step: ImportStep) => {
      await env.onImportStep?.(step);
    },
  });
  return env;
}

/** Exactly what a process that is killed now leaves, in a root of its own. */
export async function killedNow(env: ImportTest): Promise<ImportTest> {
  const copy = await importTest(await filesOf(env.root));
  copy.time = env.time;
  return copy;
}

export const importingFolder = (env: ImportTest): string =>
  env.directory + IMPORT_FOLDER_SUFFIX;
export const recordIn = (folder: string): string =>
  PathUtils.join(folder, IMPORT_RECORD_FILE);

/** The old files are only read. */
export async function assertOldFiles(
  env: ImportTest,
  what = "afterwards",
): Promise<void> {
  const now = await filesOf(env.old);
  now.delete(PathUtils.filename(env.receipt));
  assertSame(
    [...now].sort().map(([name, bytes]) => [name, [...bytes]]),
    [...OLD_FILES].sort().map(([name, bytes]) => [name, [...bytes]]),
    `the old files ${what}`,
  );
}

/** No store counts as imported. */
export async function assertNothingInPlace(
  env: ImportTest,
  what: string,
): Promise<void> {
  assert.isFalse(
    await IOUtils.exists(env.directory),
    `${what}: nothing is in the final place`,
  );
  assert.isFalse(await IOUtils.exists(env.receipt), `${what}: no receipt`);
  await assertOldFiles(env, what);
}

/** The record or the receipt says which old state was imported, and when. */
export async function assertRecord(
  env: ImportTest,
  path: string,
  { state }: Example,
): Promise<void> {
  assert.deepEqual(JSON.parse(await IOUtils.readUTF8(path)), {
    format: "citation-tracker-import",
    version: 1,
    generationId: state.generationId,
    revision: state.revision,
    importedAt: iso(env.time),
  });
}

/**
 * The store is in its final place with exactly the expected rows, also in its
 * copy; both records are there and nothing of the import is left. The store opens
 * as after a start of Zotero, without a question.
 */
export async function assertImported(
  env: ImportTest,
  example: Example,
): Promise<void> {
  await assertRecord(env, recordIn(env.directory), example);
  await assertRecord(env, env.receipt, example);
  assert.isFalse(
    await IOUtils.exists(importingFolder(env)),
    "the temporary folder is gone",
  );
  await assertOldFiles(env);
  await assertSound(env);

  const store = await openStore(env, { expectExisting: true });
  assertSame(await recordsOf(store), normalized(example.rows), "the store");
  assert.isNull(await store.account(), "no account");
  assert.isEmpty(await pendingOf(store), "nothing waits for a push");
  await assertCounts(store);
  await store.close();
}

/** `action` changes no file below the root, and creates none. */
export async function assertWritesNothing(
  env: ImportTest,
  action: () => Promise<void>,
): Promise<void> {
  const before = await filesOf(env.root);
  const folders = await IOUtils.getChildren(env.root);
  await action();
  await assertUnchanged(env.root, before);
  assert.sameMembers(await IOUtils.getChildren(env.root), folders);
}

/* -------------------------------------------------------- real worker --- */

/** The worker of the build, reachable for a test as in localStateWorker.test.ts. */
export async function realWorker(): Promise<LocalStateWorkerClient> {
  const win = Zotero.getMainWindow() as any;
  const base = Services.dirsvc.get("ProfD", Ci.nsIFile).parent!.parent!.path;
  const name = "local-state-worker.js";
  await IOUtils.writeUTF8(
    PathUtils.join(base, "test", "resource", "content", name),
    await IOUtils.readUTF8(
      PathUtils.join(base, "build", "addon", "content", "scripts", name),
    ),
  );
  return new LocalStateWorkerClient(
    win,
    `chrome://zotero-plugin-scaffold-test-runner/content/${name}`,
  );
}
