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
import { sha256Hex } from "../src/modules/syncHash";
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
  type ImportBatch,
  type ImportStep,
  type LeftOut,
  type LegacyState,
  type NotInZotero,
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
  settingBackups?: LegacyState["settingBackups"];
  /** Every record is of something that Zotero has, without it. */
  notInZotero?: Partial<NotInZotero>;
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
    ...(parts.settingBackups && { settingBackups: parts.settingBackups }),
    notInZotero: { items: [], collections: [], ...parts.notInZotero },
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
  /** Every record without a row, as the import record has it. Nothing without it. */
  leftOut?: LeftOut[];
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

/* ------------------------------------------- states with records left out --- */

/** What Zotero calls the item A in these tests. It does not have the item B. */
export const ZOTERO_TITLES: Record<ObjectPath, string> = {
  [PAPER_A]: "The title of A in Zotero",
};
const titleOfA = { title: ZOTERO_TITLES[PAPER_A] };

/** `BOTH` after its user has left the group: the canonical state never held it, and the
 * number is free. */
export const GONE_LIBRARY: Example = {
  state: { ...BOTH.state, libraries: { "1": "users/7" } },
  rows: {
    collections: BOTH.rows.collections.filter(
      (row) => row.path !== GROUP_COLLECTION,
    ),
    papers: BOTH.rows.papers.filter((row) => row.path !== GROUP_PAPER),
    relationships: BOTH.rows.relationships.filter(
      (row) => row.paper !== GROUP_PAPER,
    ),
  },
  leftOut: [
    {
      source: "monitoredPapers",
      record: "paper",
      key: "5:GGGG7777",
      reason: "not-found",
    },
    {
      source: "monitoredCollections",
      record: "collection",
      key: "5:KKKK2222",
      reason: "not-found",
    },
    {
      source: "citationState",
      record: "history",
      key: "5:GGGG7777",
      work: "W9005",
      reason: "not-found",
    },
    {
      source: "citationCoverageState",
      record: "coverage",
      key: "5:GGGG7777",
      work: "W9005",
      reason: "not-found",
    },
  ],
};

/** `DIFFERENT` after the same: here the canonical state has a history of the group's
 * paper too, with another citation and an earlier check, and it alone is taken over. */
export const GONE_BUT_SYNCHRONIZED: Example = {
  state: { ...DIFFERENT.state, libraries: { "1": "users/7" } },
  rows: {
    collections: DIFFERENT.rows.collections,
    papers: [
      ...DIFFERENT.rows.papers.filter((row) => row.path !== GROUP_PAPER),
      {
        path: GROUP_PAPER,
        seed: "W9005",
        startedAt: day(3),
        lastCheck: {
          value: { at: day(7), totalCount: 50, missing: [] },
          stamp: dated(day(7)),
        },
      },
    ],
    relationships: [
      ...DIFFERENT.rows.relationships.filter(
        (row) => row.paper !== GROUP_PAPER,
      ),
      { paper: GROUP_PAPER, work: "W9", firstSeen: day(3), alert: false },
    ],
  },
  leftOut: [
    {
      source: "citationState",
      record: "history",
      key: "5:GGGG7777",
      work: "W9005",
      reason: "not-found",
    },
  ],
};

const OF_GROUP: NotInZotero = {
  items: ["5:GGGG7777"],
  collections: ["5:KKKK2222"],
};

/** The same records when the number has a library, and that one does not have them: they
 * were erased there, or the number is one of another group by now. */
export const NOT_IN_GROUP: Example = {
  ...GONE_LIBRARY,
  state: { ...BOTH.state, notInZotero: OF_GROUP },
};

/** And when the synchronized document has the paper under the path that the number stands
 * for: it is that group, and nothing is left out. */
export const ERASED_BUT_SYNCHRONIZED: Example = {
  ...DIFFERENT,
  state: { ...DIFFERENT.state, notInZotero: { ...OF_GROUP, collections: [] } },
};

/**
 * Whatever the document has of a paper or a collection names it: only a target, also one
 * against it, or only a coverage record. Everything is placed, though Zotero has none.
 */
export const NAMED_BY_DOCUMENT: Example = {
  state: oldState({
    papers: [{ libraryID: 5, key: "GGGG7777", addedAt: day(3) }],
    collections: [{ libraryID: 5, key: "KKKK2222", addedAt: day(4) }],
    histories: [
      {
        libraryID: 5,
        key: "GGGG7777",
        seed: "W9005",
        start: day(3),
        check: day(8),
        count: 2,
        read: ["W1"],
        unread: ["W5"],
      },
    ],
    coverage: [
      {
        libraryID: 5,
        key: "MMMM3333",
        ...supported("10.1000/m", "W9006", day(8)),
      },
    ],
    canonical: {
      targets: {
        [GROUP_PAPER]: { monitored: false, sequence: 41 },
        [GROUP_COLLECTION]: { monitored: false, sequence: 42 },
      },
      coverage: {
        "groups/42/items/MMMM3333": {
          value: notFound("10.1000/m", day(6), day(26)),
          sequence: 43,
        },
      },
    },
    notInZotero: {
      items: ["5:GGGG7777", "5:MMMM3333"],
      collections: ["5:KKKK2222"],
    },
  }),
  rows: {
    collections: [
      {
        path: GROUP_COLLECTION,
        monitored: { value: true, stamp: dated(day(4)) },
      },
    ],
    papers: [
      {
        path: GROUP_PAPER,
        monitored: { value: true, stamp: dated(day(3)) },
        seed: "W9005",
        startedAt: day(3),
        lastCheck: {
          value: { at: day(8), totalCount: 2, missing: [] },
          stamp: dated(day(8)),
        },
      },
      {
        path: "groups/42/items/MMMM3333",
        coverage: {
          value: supported("10.1000/m", "W9006", day(8)),
          stamp: dated(day(8)),
        },
      },
    ],
    relationships: [
      { paper: GROUP_PAPER, work: "W1", firstSeen: day(3), alert: false },
      { paper: GROUP_PAPER, work: "W5", firstSeen: day(3), alert: true },
    ],
  },
};

/**
 * The number 5 was the group 42 and is the group 43 now, which has records of its own; the
 * group 42 was joined again and has the number 6. The records of the old group G, M, K are
 * listed, each by its own key: M has only a history. A collection of the new group has the
 * key of the paper M. The document has G under its old path, which takes nothing over from
 * here, and no path of the new group.
 */
export const NUMBER_REUSED: Example = {
  state: oldState({
    libraries: { "1": "users/7", "5": "groups/43", "6": "groups/42" },
    papers: [
      { libraryID: 5, key: "GGGG7777", addedAt: day(3) },
      { libraryID: 5, key: "PPPP4444", addedAt: day(12) },
    ],
    collections: [
      { libraryID: 5, key: "KKKK2222", addedAt: day(4) },
      { libraryID: 5, key: "MMMM3333", addedAt: day(12) },
    ],
    histories: [
      {
        libraryID: 5,
        key: "GGGG7777",
        seed: "W9005",
        start: day(3),
        check: day(8),
        read: ["W1"],
        unread: ["W5"],
      },
      {
        libraryID: 5,
        key: "MMMM3333",
        seed: "W9006",
        start: day(3),
        check: day(8),
        read: ["W2"],
        unread: [],
      },
      {
        libraryID: 5,
        key: "PPPP4444",
        seed: "W9008",
        start: day(12),
        check: day(13),
        count: 2,
        read: ["W1"],
        unread: ["W8"],
      },
    ],
    coverage: [
      {
        libraryID: 5,
        key: "GGGG7777",
        ...supported("10.1000/g", "W9005", day(8)),
      },
      {
        libraryID: 5,
        key: "PPPP4444",
        ...supported("10.1000/p", "W9008", day(12)),
      },
    ],
    canonical: {
      targets: { [GROUP_PAPER]: { monitored: true, sequence: 51 } },
      histories: {
        [GROUP_PAPER]: {
          seed: "W9005",
          start: day(3),
          check: day(7),
          count: 1,
          read: ["W1"],
          unread: [],
        },
      },
    },
    notInZotero: {
      items: ["5:GGGG7777", "5:MMMM3333"],
      collections: ["5:KKKK2222"],
    },
  }),
  rows: {
    collections: [
      {
        path: "groups/43/collections/MMMM3333",
        monitored: { value: true, stamp: dated(day(12)) },
      },
    ],
    papers: [
      {
        path: GROUP_PAPER,
        monitored: { value: true, stamp: kept(51) },
        seed: "W9005",
        startedAt: day(3),
        lastCheck: {
          value: { at: day(7), totalCount: 1, missing: [] },
          stamp: dated(day(7)),
        },
      },
      {
        path: "groups/43/items/PPPP4444",
        monitored: { value: true, stamp: dated(day(12)) },
        seed: "W9008",
        startedAt: day(12),
        lastCheck: {
          value: { at: day(13), totalCount: 2, missing: [] },
          stamp: dated(day(13)),
        },
        coverage: {
          value: supported("10.1000/p", "W9008", day(12)),
          stamp: dated(day(12)),
        },
      },
    ],
    relationships: [
      { paper: GROUP_PAPER, work: "W1", firstSeen: day(3), alert: false },
      {
        paper: "groups/43/items/PPPP4444",
        work: "W1",
        firstSeen: day(12),
        alert: false,
      },
      {
        paper: "groups/43/items/PPPP4444",
        work: "W8",
        firstSeen: day(12),
        alert: true,
      },
    ],
  },
  leftOut: (
    [
      ["monitoredPapers", "paper", "5:GGGG7777", undefined],
      ["monitoredCollections", "collection", "5:KKKK2222", undefined],
      ["citationState", "history", "5:GGGG7777", "W9005"],
      ["citationState", "history", "5:MMMM3333", "W9006"],
      ["citationCoverageState", "coverage", "5:GGGG7777", "W9005"],
    ] as const
  ).map(([source, record, key, work]) => ({
    source,
    record,
    key,
    ...(work && { work }),
    reason: "not-found",
  })),
};

/** A history of the item A, and its row. */
const OF_A = {
  libraryID: 1,
  key: "AAAA1111",
  seed: "W9001",
  start: day(1),
  check: day(9),
  count: 2,
  read: ["W1"],
  unread: ["W2"],
};
const ROWS_OF_A: Example["rows"] = {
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
    },
  ],
  relationships: [
    { paper: PAPER_A, work: "W1", firstSeen: day(1), alert: false },
    { paper: PAPER_A, work: "W2", firstSeen: day(1), alert: true },
  ],
};

/** Two histories that name no item, beside one that does. */
const noItem = (firstFormat: boolean): Example => ({
  state: oldState({
    firstFormat,
    histories: [OF_A],
    unbound: {
      W9006: { start: day(1), check: day(2), read: ["W1"], unread: ["W5"] },
      W9007: { start: day(1), check: day(2), read: ["W6"] },
    },
  }),
  rows: ROWS_OF_A,
  leftOut: ["W9006", "W9007"].map((work) => ({
    source: "citationState",
    record: "history",
    key: work,
    work,
    reason: "no-item",
  })),
});
export const NO_ITEM = noItem(false);
export const NO_ITEM_FIRST_FORMAT = noItem(true);

/**
 * Three papers have another work here than in the canonical state: A is monitored here
 * and has a coverage in both; B is monitored there, and its coverage here names no work;
 * the third is monitored nowhere, so nothing of it has a row. The paper C has the same
 * work in both, and stays whole. Zotero does not have the last two of the three.
 */
export const TWO_WORKS: Example = {
  state: oldState({
    papers: [{ libraryID: 1, key: "AAAA1111", addedAt: day(1) }],
    histories: [
      OF_A,
      { ...OF_A, key: "BBBB2222", seed: "W9002", read: ["W3"], unread: ["W4"] },
      { ...OF_A, key: "RRRR6666", seed: "W9004", read: [], unread: ["W7"] },
      { ...OF_A, key: "HHHH8888", seed: "W9003" },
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
        ...notFound("10.1000/b", day(9), day(29)),
      },
    ],
    canonical: {
      targets: { [PAPER_B]: { monitored: true, sequence: 31 } },
      coverage: {
        [PAPER_A]: {
          value: supported("10.1000/old-a", "W9011", day(8)),
          sequence: 32,
        },
      },
      histories: {
        // The later check does not tell which one is right.
        [PAPER_A]: {
          seed: "W9011",
          start: day(1),
          check: day(10),
          count: 2,
          read: ["W1"],
          unread: ["W5"],
        },
        [PAPER_B]: {
          seed: "W9012",
          start: day(2),
          check: day(3),
          count: 1,
          read: ["W6"],
          unread: [],
        },
        [COVERED_PAPER]: {
          seed: "W9014",
          start: day(2),
          check: day(3),
          count: 1,
          read: ["W7"],
          unread: [],
        },
        [PAPER_C]: {
          seed: "W9003",
          start: day(1),
          check: day(9),
          count: 2,
          read: ["W1"],
          unread: ["W2"],
        },
      },
    },
  }),
  rows: {
    collections: [],
    papers: [
      { path: PAPER_A, monitored: { value: true, stamp: dated(day(1)) } },
      { path: PAPER_B, monitored: { value: true, stamp: kept(31) } },
      { ...ROWS_OF_A.papers[0], path: PAPER_C, seed: "W9003" },
    ],
    relationships: ROWS_OF_A.relationships.map((row) => ({
      ...row,
      paper: PAPER_C,
    })),
  },
  leftOut: (
    [
      ["citationState", "history", "1:AAAA1111", "W9001", titleOfA],
      ["syncCanonicalState", "history", PAPER_A, "W9011", titleOfA],
      ["citationCoverageState", "coverage", "1:AAAA1111", "W9001", titleOfA],
      ["syncCanonicalState", "coverage", PAPER_A, "W9011", titleOfA],
      ["citationState", "history", "1:BBBB2222", "W9002", {}],
      ["syncCanonicalState", "history", PAPER_B, "W9012", {}],
      ["citationCoverageState", "coverage", "1:BBBB2222", undefined, {}],
      ["citationState", "history", "1:RRRR6666", "W9004", {}],
      ["syncCanonicalState", "history", COVERED_PAPER, "W9014", {}],
    ] as const
  ).map(([source, record, key, work, title]) => ({
    source,
    record,
    key,
    ...(work && { work }),
    ...title,
    reason: "other-work",
  })),
};

/**
 * The first format keeps the histories by work, so that the old validation accepts two of
 * one item, which the old upgrade then refuses to join. Here are two of the item A, one of
 * B, one without an item, and two of one item of a group that is not certain, which is the
 * reason that comes first: in a library that is gone, and in one that does not have it.
 */
export const TWO_ENTRIES: Example = {
  state: oldState({
    firstFormat: true,
    papers: [{ libraryID: 1, key: "AAAA1111", addedAt: day(1) }],
    histories: [
      OF_A,
      { ...OF_A, seed: "W9011", start: day(10), check: day(11), unread: [] },
      { ...OF_A, key: "BBBB2222", seed: "W9002" },
      { ...OF_A, libraryID: 8, key: "MMMM3333", seed: "W9004" },
      { ...OF_A, libraryID: 8, key: "MMMM3333", seed: "W9014" },
      { ...OF_A, libraryID: 5, key: "GGGG7777", seed: "W9005" },
      { ...OF_A, libraryID: 5, key: "GGGG7777", seed: "W9015" },
    ],
    notInZotero: { items: ["5:GGGG7777"] },
    unbound: { W9006: { start: day(1), check: day(2), read: ["W1"] } },
    coverage: [
      {
        libraryID: 1,
        key: "AAAA1111",
        ...supported("10.1000/a", "W9011", day(11)),
      },
    ],
  }),
  rows: {
    collections: [],
    papers: [
      { path: PAPER_A, monitored: { value: true, stamp: dated(day(1)) } },
      { ...ROWS_OF_A.papers[0], path: PAPER_B, seed: "W9002" },
    ],
    relationships: ROWS_OF_A.relationships.map((row) => ({
      ...row,
      paper: PAPER_B,
    })),
  },
  leftOut: (
    [
      ["citationState", "history", "1:AAAA1111", "W9001", "other-work"],
      ["citationState", "history", "1:AAAA1111", "W9011", "other-work"],
      [
        "citationCoverageState",
        "coverage",
        "1:AAAA1111",
        "W9011",
        "other-work",
      ],
      ["citationState", "history", "8:MMMM3333", "W9004", "not-found"],
      ["citationState", "history", "8:MMMM3333", "W9014", "not-found"],
      ["citationState", "history", "5:GGGG7777", "W9005", "not-found"],
      ["citationState", "history", "5:GGGG7777", "W9015", "not-found"],
      ["citationState", "history", "W9006", "W9006", "no-item"],
    ] as const
  ).map(([source, record, key, work, reason]) => ({
    source,
    record,
    key,
    work,
    ...(reason === "other-work" && titleOfA),
    reason,
  })),
};

/** Backups of the setting of the versions before the local folder, as 0.21.0 writes them:
 * each in a folder with the checksum of its text for a name. */
export const backupsOf = (...texts: string[]): Record<string, string> =>
  Object.fromEntries(
    texts.map((text) => [
      `migration/legacy-synced-monitoring/${sha256Hex(text)}/source.json`,
      text,
    ]),
  );
const backup = (libraries: Record<number, unknown>) =>
  `${JSON.stringify({
    format: "citation-tracker-legacy-synced-monitoring",
    version: 1,
    libraries: Object.entries(libraries).map(([libraryID, value]) => ({
      libraryID: Number(libraryID),
      value,
    })),
  })}\n`;
/** The decisions of one library: the keys with a sign, for or against. */
const decided = (papers: string, collections = "", version = 1) => {
  const rows = (keys: string) =>
    Object.fromEntries(
      keys
        .split(" ")
        .filter(Boolean)
        .map((text) => [
          text.slice(1),
          {
            key: text.slice(1),
            monitored: text.startsWith("+"),
            modifiedAt: day(2),
            title: TITLE,
            name: TITLE,
          },
        ]),
    );
  return {
    version,
    papers: rows(papers),
    ...(collections && { collections: rows(collections) }),
  };
};
const BACKUPS = [
  backup({
    1: decided(
      "-AAAA1111 +BBBB2222 -HHHH8888 -QQQQ5555 +RRRR6666",
      "+CCCC3333",
    ),
    5: decided("+GGGG7777 +PPPP4444", "+KKKK2222 -MMMM3333"),
    9: decided("+MMMM3333 -QQQQ5555", "+MMMM3333"),
  }),
  backup({
    1: decided("+AAAA1111 -BBBB2222"),
    9: decided("-MMMM3333"),
    10: decided("+RRRR6666", "", 2),
  }),
];

/**
 * Two backups beside a state that has the same value for some of their decisions: A, B and
 * P are monitored, H and the collection M of the group are expressly not, the collection C
 * is. Nothing says "off" of Q, "on" of R is a synchronized "off", and G and K were not
 * taken over themselves. Library 9 is gone. 0.21.0 takes a value of another version for
 * empty.
 */
export const SETTING_BACKUPS: Example = {
  state: oldState({
    papers: [
      { libraryID: 1, key: "AAAA1111", addedAt: day(3) },
      { libraryID: 1, key: "BBBB2222", addedAt: day(3) },
      { libraryID: 5, key: "GGGG7777", addedAt: day(3) },
      { libraryID: 5, key: "PPPP4444", addedAt: day(3) },
    ],
    collections: [{ libraryID: 5, key: "KKKK2222", addedAt: day(3) }],
    canonical: {
      targets: {
        [PAPER_C]: { monitored: false, sequence: 61 },
        [COVERED_PAPER]: { monitored: false, sequence: 62 },
        [COLLECTION_A]: { monitored: true, sequence: 63 },
        "groups/42/collections/MMMM3333": { monitored: false, sequence: 64 },
      },
    },
    notInZotero: OF_GROUP,
    settingBackups: backupsOf(...BACKUPS),
  }),
  rows: {
    collections: [
      { path: COLLECTION_A, monitored: { value: true, stamp: kept(63) } },
      {
        path: "groups/42/collections/MMMM3333",
        monitored: { value: false, stamp: kept(64) },
      },
    ],
    papers: [
      ...[PAPER_A, PAPER_B, "groups/42/items/PPPP4444"].map((path) => ({
        path,
        monitored: { value: true, stamp: dated(day(3)) },
      })),
      { path: PAPER_C, monitored: { value: false, stamp: kept(61) } },
      { path: COVERED_PAPER, monitored: { value: false, stamp: kept(62) } },
    ],
    relationships: [],
  },
  leftOut: [
    ...OF_GROUP.items.map((key) => ({
      source: "monitoredPapers",
      record: "paper" as const,
      key,
      reason: "not-found" as const,
    })),
    ...OF_GROUP.collections.map((key) => ({
      source: "monitoredCollections",
      record: "collection" as const,
      key,
      reason: "not-found" as const,
    })),
    ...(
      [
        [0, "paper", "1:AAAA1111", titleOfA],
        [0, "paper", "1:QQQQ5555", {}],
        [0, "paper", "1:RRRR6666", {}],
        [0, "paper", "5:GGGG7777", {}],
        [0, "collection", "5:KKKK2222", {}],
        [0, "paper", "9:MMMM3333", {}],
        [0, "paper", "9:QQQQ5555", {}],
        [0, "collection", "9:MMMM3333", {}],
        [1, "paper", "1:BBBB2222", {}],
        [1, "paper", "9:MMMM3333", {}],
      ] as const
    ).map(([index, record, key, title]) => ({
      source: Object.keys(backupsOf(BACKUPS[index]))[0],
      record,
      key,
      ...title,
      reason: "not-confirmed" as const,
    })),
  ],
};

/** Each state of which something is left out. */
export const WITH_LEFT_OUT: Record<string, Example> = {
  "a library that is gone": GONE_LIBRARY,
  "a library that is gone here and synchronized": GONE_BUT_SYNCHRONIZED,
  "records that Zotero does not have in their group": NOT_IN_GROUP,
  "a number that another group has now": NUMBER_REUSED,
  "histories without an item": NO_ITEM,
  "histories without an item in the first format": NO_ITEM_FIRST_FORMAT,
  "papers with another work here than synchronized": TWO_WORKS,
  "papers with two histories in the first format": TWO_ENTRIES,
  "backups of the setting before the folder": SETTING_BACKUPS,
};

/** The same with their names, for one test each. */
export const LEFT_OUT_CASES = Object.entries(WITH_LEFT_OUT);

/** Entries in one order; one that is there twice stays twice. */
export const sortedEntries = (entries: readonly LeftOut[]): LeftOut[] => {
  const name = ({ source, record, key, work, reason }: LeftOut) =>
    [source, record, key, work, reason].join(" ");
  return [...entries].sort((x, y) => (name(x) < name(y) ? -1 : 1));
};
/** What the worker gives and compares: Zotero's titles come later. */
export const untitled = (entries: readonly LeftOut[] = []): LeftOut[] =>
  sortedEntries(entries).map(({ title: _, ...entry }) => entry);
export const leftOutOf = (batches: Iterable<ImportBatch>): LeftOut[] =>
  sortedEntries([...batches].flatMap((batch) => batch.leftOut ?? []));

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
  compare: async (state, stored, leftOut) =>
    compareWithLegacyState(state, stored, leftOut),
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
    titleOf: async (path: ObjectPath) => ZOTERO_TITLES[path],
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

/** The record or the receipt says which old state was imported, when, and all of it that
 * was left out; a receipt also when the user was told. */
export async function assertRecord(
  env: ImportTest,
  path: string,
  { state, leftOut = [] }: Example,
  shownAt?: number,
): Promise<void> {
  const { leftOut: listed, ...record } = JSON.parse(
    await IOUtils.readUTF8(path),
  ) as { leftOut?: LeftOut[] };
  assert.deepEqual(record as unknown, {
    format: "citation-tracker-import",
    version: 2,
    generationId: state.generationId,
    revision: state.revision,
    importedAt: iso(env.time),
    ...(shownAt !== undefined && { shownAt: iso(shownAt) }),
  });
  assert.isArray(listed, "the list");
  assert.deepEqual(sortedEntries(listed!), sortedEntries(leftOut));
}

/**
 * The store is in its final place with exactly the expected rows, also in its
 * copy; both records are there and nothing of the import is left. The store opens
 * as after a start of Zotero, without a question.
 */
export async function assertImported(
  env: ImportTest,
  example: Example,
  shownAt?: number,
): Promise<void> {
  await assertRecord(env, recordIn(env.directory), example);
  await assertRecord(env, env.receipt, example, shownAt);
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

/** Reads of this file fail as while another program holds it. */
export async function whileUnreadable<T>(
  file: string,
  action: () => Promise<T>,
): Promise<T> {
  const own = Object.getOwnPropertyDescriptor(globalThis, "IOUtils");
  const io = IOUtils;
  Object.defineProperty(globalThis, "IOUtils", {
    configurable: true,
    value: new Proxy({} as typeof io, {
      get: (_, name) => {
        const value: unknown = Reflect.get(io, name, io);
        if (typeof value !== "function") return value;
        return (...values: unknown[]) =>
          String(name).startsWith("read") && values[0] === file
            ? Promise.reject(new Error("The file is in use."))
            : (value as (...values: unknown[]) => unknown).apply(io, values);
      },
    }),
  });
  try {
    return await action();
  } finally {
    if (own) Object.defineProperty(globalThis, "IOUtils", own);
    else Reflect.deleteProperty(globalThis, "IOUtils");
  }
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
