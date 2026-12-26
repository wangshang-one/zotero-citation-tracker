/**
 * The update from 0.21.0, in one step and at any time later: the files are those that the
 * published 0.21.0 wrote (fixtures/state-0.21.0/README.md), and the start is the one of
 * the plugin, with its loader, its worker, its import and its question. There is no server
 * and no answer to any request. What must be there afterwards is written out by hand from
 * the steps in that README; nothing here is computed from the files.
 */
import { assert } from "chai";
import { config } from "../package.json";
// First, for the import cycle of the Citation Center and its map.
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../src/modules/resultsDialog";
import { getCitationAvailability } from "../src/modules/citationCoverageState";
import { resolveItemOpenAlexIdentity } from "../src/modules/doi";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  parseLocalStateManifest,
  serializeLocalStateManifest,
} from "../src/modules/localStateFiles";
import { sha256Hex } from "../src/modules/syncHash";
import type {
  CollectionRecord,
  PaperRecord,
  RecordBatch,
  Stamp,
} from "../src/modules/trackerStore/contract";
import type {
  ImportStep,
  LeftOut,
  LeftOutReason,
} from "../src/modules/trackerStore/legacyImportContract";
import {
  loadTrackerLegacyState,
  productionRuntimeEnvironment,
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../src/modules/trackerStore/runtime";
import type {
  RuntimeEnvironment,
  TrackerRuntime,
} from "../src/modules/trackerStore/runtimeContract";
import { getLocaleID, getString } from "../src/utils/locale";
import type { FluentMessageId } from "../typings/i10n";
import { whenUnreadViewSettled } from "../src/modules/trackerStoreAccess";
import {
  oldState,
  sortedEntries,
  supported,
  whileUnreadable,
} from "./legacyImportFixtures";
import { assertRejects } from "./assertRejects";
import { pluginInstance } from "./pluginInstance";
import { watchForSecrets } from "./settingsPage";
import { openCenter, until } from "./trackerStore/fixtures";
import { OldGeneration } from "./trackerStore/oldGeneration";
import { Prompts } from "./trackerStore/prompts";
import {
  assertCounts,
  assertSame,
  assertSound,
  assertUnchanged,
  cleanUp,
  environment,
  filesOf,
  iso,
  normalized,
  openStore,
  pendingOf,
  recordsOf,
  sameBytes,
  writeFiles,
  type TestEnvironment,
} from "./trackerStoreFixtures";

/* ------------------------------------------------- what 0.21.0 was told --- */

const SIGNED_IN = "users/990000001";
const SIGNED_OUT = "users/local/MADEUPAA";
const GROUP = "groups/980000001";
/** A group that only the second computer had. */
const OTHER_GROUP = "groups/980000002";
/** The two computers that synchronized. */
const FIRST = "0a000000-0000-4000-8000-000000000001";
const SECOND = "0b000000-0000-4000-8000-000000000002";
/** The writer of every value that has no stamp in the old files (IMPORT_WRITER). */
const IMPORT = "00000000-0000-4000-8000-00000000c17e";

/** Days of December 2026 count from 1. All of it happened at eight. */
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 8)).toISOString();
/** The days of November are the ones before. */
const november = (n: number) => n - 30;
const W = (n: number) => `W${9_000_000_000 + n}`;
/** A change of a synchronized state: its count and its computer. */
const by = (writer: string, sequence: number): Stamp => ({ sequence, writer });
/** A value that only this computer had: the day it was made. */
const on = (n: number): Stamp => ({
  sequence: Date.parse(day(n)),
  writer: IMPORT,
});

interface Paper {
  path: string;
  monitored?: [value: boolean, stamp: Stamp];
  /** OpenAlex knows the paper as `seed`: found on this day. */
  found?: [doi: string, seed: number, day: number, stamp?: Stamp];
  /** OpenAlex does not have the paper, and is asked again on the day `next`. */
  missing?: [doi: string, day: number, next: number, stamp?: Stamp];
  /** Another answer about it, written out. */
  coverage?: PaperRecord["coverage"];
  /** The days of the first and the last check, with the count of the last one. */
  checks?: [first: number, last: number, count: number];
  /** The work that these checks were about, where `found` does not say it. */
  checked?: number;
  /** Citations of the baseline, and those that were read. */
  known?: number[];
  unread?: number[];
}
interface Decisions {
  collections: [path: string, value: boolean, stamp: Stamp][];
  papers: Paper[];
}

/** The rows of the new store that hold these decisions. */
function rowsOf({ collections, papers }: Decisions): RecordBatch {
  const coverageOf = (paper: Paper): PaperRecord["coverage"] => {
    const { found, missing } = paper;
    if (found)
      return {
        value: {
          source: "openalex",
          identifier: `10.5555/made-up.${found[0]}`,
          status: "supported",
          assessedAt: day(found[2]),
          seedOpenAlexId: W(found[1]),
        },
        stamp: found[3] ?? on(found[2]),
      };
    if (missing)
      return {
        value: {
          source: "openalex",
          identifier: `10.5555/made-up.${missing[0]}`,
          status: "temporarily-unavailable",
          reason: "openalex-not-found",
          assessedAt: day(missing[1]),
          nextRecheckAt: day(missing[2]),
        },
        stamp: missing[3] ?? on(missing[1]),
      };
    return paper.coverage;
  };
  return {
    collections: collections.map(([path, value, stamp]): CollectionRecord => ({
      path,
      monitored: { value, stamp },
    })),
    papers: papers.map((paper) => ({
      path: paper.path,
      ...(paper.monitored && {
        monitored: { value: paper.monitored[0], stamp: paper.monitored[1] },
      }),
      coverage: coverageOf(paper),
      ...(paper.checks && {
        seed: W(paper.checked ?? paper.found![1]),
        startedAt: day(paper.checks[0]),
        lastCheck: {
          value: {
            at: day(paper.checks[1]),
            totalCount: paper.checks[2],
            missing: [],
          },
          stamp: on(paper.checks[1]),
        },
      }),
    })),
    relationships: papers.flatMap((paper) =>
      [paper.known ?? [], paper.unread ?? []].flatMap((works, index) =>
        works.map((work) => ({
          paper: paper.path,
          work: W(work),
          firstSeen: day(paper.checks![0]),
          alert: index === 1,
        })),
      ),
    ),
  };
}

/** Never signed in, neither to Zotero nor to a synchronization. */
const local = (personal: string): Decisions => ({
  collections: [
    // SHELFBB3 was turned off: such a state holds only what is on.
    [`${personal}/collections/SHELFAA2`, true, on(1)],
    [`${GROUP}/collections/SHELFCC4`, true, on(2)],
  ],
  papers: [
    {
      path: `${personal}/items/PAPERAA2`,
      monitored: [true, on(1)],
      found: ["a", 1, 3],
      checks: [3, 9, 5],
      // 103 was read here before paper B got it, and 104 in both.
      known: [101, 102, 103, 104],
      unread: [105],
    },
    {
      path: `${personal}/items/PAPERBB3`,
      monitored: [true, on(1)],
      found: ["b", 2, 3],
      checks: [3, 8, 3],
      // 202 was unread, and then OpenAlex listed it no longer.
      known: [201, 202, 104],
      unread: [103],
    },
    {
      // Turned off: its history stays, and it is not monitored.
      path: `${personal}/items/PAPERCC4`,
      found: ["c", 3, 3],
      checks: [3, 5, 2],
      known: [301],
      unread: [302],
    },
    {
      path: `${personal}/items/PAPERDD5`,
      monitored: [true, on(1)],
      missing: ["d", 3, 3 + 30],
    },
    { path: `${personal}/items/PAPEREE6`, monitored: [true, on(1)] },
    {
      // Checked, and nobody cites it.
      path: `${personal}/items/PAPERZZ2`,
      monitored: [true, on(1)],
      found: ["z", 26, 3],
      checks: [3, 3, 0],
    },
    {
      // Its DOI led to work 28 and leads to 29 now; that check was refused.
      path: `${personal}/items/PAPERRR2`,
      monitored: [true, on(1)],
      found: ["r", 29, 8],
      checked: 28,
      checks: [3, 3, 1],
      known: [2801],
    },
    {
      // Found, and then its citations could not be had.
      path: `${personal}/items/PAPERSS2`,
      monitored: [true, on(1)],
      found: ["s", 30, 3],
    },
    {
      // The same work as paper A, with a baseline of its own.
      path: `${GROUP}/items/GRPPAPA2`,
      monitored: [true, on(2)],
      found: ["a", 1, 6],
      checks: [6, 8, 5],
      known: [101, 102, 103, 104],
      unread: [105],
    },
    {
      path: `${GROUP}/items/GRPPAPB3`,
      monitored: [true, on(2)],
      found: ["g", 7, 3],
      checks: [3, 8, 1],
      // Read, and then marked as unread again.
      unread: [701],
    },
  ],
});

/** Two computers synchronized; these are the files of the first one. */
const SYNCED: Decisions = {
  collections: [
    [`${SIGNED_IN}/collections/SHELFAA2`, true, by(FIRST, 1)],
    [`${SIGNED_IN}/collections/SHELFBB3`, false, by(SECOND, 2)],
    // Off in the bundle and on again after it; and one that never was in it.
    [`${SIGNED_IN}/collections/SHELFDD5`, true, on(19)],
    [`${SIGNED_IN}/collections/SHELFEE6`, true, on(19)],
    [`${GROUP}/collections/SHELFCC4`, true, by(FIRST, 1)],
  ],
  papers: [
    {
      path: `${SIGNED_IN}/items/PAPERAA2`,
      monitored: [true, by(FIRST, 1)],
      found: ["a", 1, 10, by(FIRST, 1)],
      checks: [10, 17, 5],
      known: [101, 102, 103],
      unread: [104, 105],
    },
    {
      // The conflict: on here and off there, both at count 3. The old merge took "off".
      path: `${SIGNED_IN}/items/PAPERBB3`,
      monitored: [false, by(SECOND, 3)],
      found: ["b", 2, 10, by(FIRST, 1)],
      checks: [10, 17, 3],
      known: [201],
      unread: [103, 202],
    },
    {
      // Off in the bundle, and turned on again after the last synchronization. 302 was
      // read after it too, and is unread in the bundle: one of the two is enough.
      path: `${SIGNED_IN}/items/PAPERCC4`,
      monitored: [true, on(19)],
      found: ["c", 3, 10, by(FIRST, 1)],
      checks: [10, 19, 3],
      known: [301],
      unread: [302, 303],
    },
    {
      path: `${SIGNED_IN}/items/PAPERDD5`,
      monitored: [true, by(FIRST, 1)],
      missing: ["d", 10, 10 + 30, by(FIRST, 1)],
    },
    // These two never were in the bundle: Zotero was not signed in.
    { path: `${SIGNED_IN}/items/PAPEREE6`, monitored: [true, on(19)] },
    {
      path: `${SIGNED_IN}/items/PAPERFF7`,
      monitored: [true, on(14)],
      found: ["f", 6, 14],
      checks: [14, 15, 3],
      known: [601, 602],
      unread: [603],
    },
    {
      // It came into this Zotero later, and its first check here (802, 804, 806) was a
      // baseline of its own. Only the bundle holds 801, 803, which was read there, and
      // 805, which is unread; 804 is unread there and known here.
      path: `${SIGNED_IN}/items/PAPERHH8`,
      monitored: [true, by(SECOND, 6)],
      found: ["h", 8, 19],
      checks: [12, 19, 3],
      known: [801, 802, 803, 806],
      unread: [804, 805],
    },
    // The next four and the last one are not in this Zotero, two of them no longer.
    {
      // 1203 was read there and is unread here; only the bundle holds 1204.
      path: `${SIGNED_IN}/items/PAPERLL2`,
      monitored: [true, by(FIRST, 1)],
      found: ["l", 12, 10, by(FIRST, 1)],
      checks: [10, 12, 4],
      known: [1201, 1202],
      unread: [1203, 1204],
    },
    {
      // The other computer asked OpenAlex again, later than this one.
      path: `${SIGNED_IN}/items/PAPERMM2`,
      monitored: [true, by(FIRST, 1)],
      missing: ["m", 12, 12 + 30, by(SECOND, 21)],
    },
    {
      path: `${SIGNED_IN}/items/PAPERZZ2`,
      monitored: [true, by(FIRST, 1)],
      found: ["z", 26, 10, by(FIRST, 1)],
      checks: [10, 10, 0],
    },
    {
      path: `${SIGNED_IN}/items/PAPERJJ9`,
      monitored: [false, by(SECOND, 18)],
      found: ["j", 9, 12, by(SECOND, 11)],
      checks: [12, 12, 1],
      known: [901],
    },
    {
      path: `${GROUP}/items/GRPPAPA2`,
      monitored: [true, by(FIRST, 1)],
      found: ["a", 1, 11, by(FIRST, 1)],
      checks: [11, 17, 5],
      known: [101, 102, 103, 104],
      unread: [105],
    },
    {
      // 702 was read here and marked as unread there, later by count.
      path: `${GROUP}/items/GRPPAPB3`,
      monitored: [true, by(FIRST, 1)],
      found: ["g", 7, 10, by(FIRST, 1)],
      checks: [10, 11, 2],
      unread: [701, 702],
    },
    {
      path: `${OTHER_GROUP}/items/GRPPAPK4`,
      monitored: [true, by(SECOND, 8)],
      found: ["k", 10, 12, by(SECOND, 13)],
      checks: [12, 12, 2],
      known: [1001],
      unread: [1002],
    },
  ],
};

/** Answers that only versions before 0.21.0 wrote, and that it kept. */
const uncovered = (stamp: Stamp): Paper[] =>
  (
    [
      ["PAPERNN2", "temporarily-unavailable", "missing-doi", null],
      ["PAPERPP2", "unsupported", "source-excludes-item-type", null],
      ["PAPERVV2", "temporarily-unavailable", "invalid-doi", "made-up ü 1"],
    ] as const
  ).map(([key, status, reason, identifier]) => ({
    path: `${SIGNED_IN}/items/${key}`,
    coverage: {
      value: {
        source: "openalex",
        identifier,
        status,
        reason,
        assessedAt: day(november(3)),
      },
      stamp,
    },
  }));

/** From the preferences of an earlier version; its checks have no count and no answer. */
const OLDER: Decisions = {
  collections: [],
  papers: [
    {
      path: `${SIGNED_IN}/items/PAPERAA2`,
      monitored: [true, on(november(1))],
      checked: 1,
      checks: [november(1), november(4), 3],
      known: [101, 102],
      unread: [103],
    },
    {
      path: `${SIGNED_IN}/items/PAPERBB3`,
      checked: 2,
      checks: [november(2), november(2), 1],
      known: [201],
    },
    ...uncovered(on(november(3))),
  ],
};

/** The preferences and the setting of 0.11.0 together, as 0.21.0 merged them. */
const MERGED: Decisions = {
  collections: [[`${SIGNED_IN}/collections/SHELFAA2`, true, on(november(2))]],
  papers: [
    {
      path: `${SIGNED_IN}/items/PAPERBB3`,
      monitored: [true, on(november(2))],
    },
    {
      // On in the preferences, and off in the setting a day later.
      path: `${SIGNED_IN}/items/PAPERAA2`,
      checked: 1,
      checks: [november(1), november(4), 3],
      known: [101, 102],
      unread: [103],
    },
    { path: `${GROUP}/items/GRPPAPB3`, monitored: [true, on(november(2))] },
  ],
};

/** The first generation of that computer, from the preferences alone. */
const NOT_MERGED: Decisions = {
  collections: [],
  papers: [
    {
      path: `${SIGNED_IN}/items/PAPERAA2`,
      monitored: [true, on(november(1))],
      checked: 1,
      checks: [november(1), november(4), 3],
      known: [101, 102],
      unread: [103],
    },
  ],
};

/** One paper with more citations than one part of the bundle takes (1,000). */
const LARGE: Decisions = {
  collections: [],
  papers: [
    {
      path: `${SIGNED_IN}/items/PAPERXX2`,
      monitored: [true, by(SECOND, 1)],
      found: ["x", 24, 26, by(SECOND, 1)],
      checks: [26, 27, 1003],
      // The baseline is 24001 to 25001; 25002 was read.
      known: Array.from({ length: 1002 }, (_, index) => 24_001 + index),
      unread: [25_003],
    },
    ...uncovered(by(SECOND, 1)),
  ],
};

/* ---------------------------------------------- what cannot be taken over --- */

/** What Zotero calls an item of these tests: not what the old files call it. */
const inZotero = (key: string) => `${key} as Zotero has it`;
const Q = "PAPERQQ2";
const Y = [2, 3, 4, 5, 6, 7, 8].map((n) => ({ n, key: `PAPERY${n}${n}` }));
/** 0.21.0 names these files by a checksum over them. */
const backupIn = (hash: string) =>
  `migration/legacy-synced-monitoring/${hash}/source.json`;
const OF_TWO_LIBRARIES = backupIn(
  "435fc21376920797eb142e46cb943c393a31ecefed05123423ebb34a4cbe212e",
);
const OF_LEFT_GROUP = backupIn(
  "8ba059f418ee0b4f87d6ed2fbc5ff2463e0c55be22bfa249ecd8c58d42310b92",
);

/** A paper that is monitored and has nothing else: its next check is its first. */
const anew = (key: string, stamp: Stamp): Paper => ({
  path: `${SIGNED_IN}/items/${key}`,
  monitored: [true, stamp],
});
/** Paper A with the history of a version before, as in several states. */
const A_BEFORE: Paper = {
  path: `${SIGNED_IN}/items/PAPERAA2`,
  checked: 1,
  checks: [november(1), november(4), 2],
  known: [101],
  unread: [102],
};

/** Both histories of a paper, and its coverage records, by their works. */
const twoWorks = (
  key: string,
  here: number,
  there: number,
  { titled = true, coveredHere = true } = {},
): LeftOut[] => {
  const rest = {
    ...(titled && { title: inZotero(key) }),
    reason: "other-work",
  } as const;
  const path = `${SIGNED_IN}/items/${key}`;
  return [
    {
      source: "citationState",
      record: "history",
      key: `1:${key}`,
      work: W(here),
      ...rest,
    },
    {
      source: "syncCanonicalState",
      record: "history",
      key: path,
      work: W(there),
      ...rest,
    },
    {
      source: "citationCoverageState",
      record: "coverage",
      key: `1:${key}`,
      ...(coveredHere && { work: W(here) }),
      ...rest,
    },
    {
      source: "syncCanonicalState",
      record: "coverage",
      key: path,
      work: W(there),
      ...rest,
    },
  ];
};
const withoutItem = (work: number): LeftOut => ({
  source: "citationState",
  record: "history",
  key: W(work),
  work: W(work),
  reason: "no-item",
});
/** A record that is not certain to be of the group that has the number now; a work only
 * where the record has one. */
const notFound = (
  source: string,
  record: LeftOut["record"],
  key: string,
  work?: number,
): LeftOut => ({
  source,
  record,
  key,
  ...(work && { work: W(work) }),
  reason: "not-found",
});
/** A decision that only a backup has; the title is of an item that Zotero has. */
const notConfirmed = (
  source: string,
  record: LeftOut["record"],
  key: string,
  titled = false,
): LeftOut => ({
  source,
  record,
  key,
  ...(titled && { title: inZotero(key.split(":")[1]) }),
  reason: "not-confirmed",
});

/** A group of this Zotero, with what it has. */
interface Group {
  id: number;
  items?: string[];
  collections?: string[];
}
/** The papers and the collection of `GROUP` in the states, whose number is 2. */
const GROUP_HAS: Group = {
  id: 980000001,
  items: ["GRPPAPA2", "GRPPAPB3"],
  collections: ["SHELFCC4"],
};

interface Incomplete {
  name: string;
  what: string;
  expected: Decisions;
  leftOut: LeftOut[];
  /** The reasons that the message names, each with its numbers of papers and collections. */
  said: [reason: LeftOutReason, papers: number, collections?: number][];
  /** The items that the personal library has. */
  items?: string[];
  /** The groups that this Zotero has besides `GROUP`, by their numbers. */
  groups?: Record<number, Group>;
  /** What was erased from `GROUP`. */
  erased?: string[];
  /** Whether Zotero knows its user. */
  user?: false;
  /** Changes the files of the state, by hand. */
  edit?: (files: Files) => Files | Promise<Files>;
  /** The preference monitoringMigrationVersion, where it is not 1. */
  settingDone?: null;
  /** The libraries that Zotero has, where they are not both. */
  libraries?: number[];
}

/** The group of `setting-gone`. */
const OF_SETTING: Group = {
  id: 980000006,
  items: ["GRPPAPM5", "GRPPAPN6"],
  collections: ["SHELFGG7"],
};
/** All that its backup says; N6 is off. */
const OF_BACKUP = [
  [OF_LEFT_GROUP, "paper", "7:GRPPAPM5"],
  [OF_LEFT_GROUP, "paper", "7:GRPPAPN6"],
  [OF_LEFT_GROUP, "collection", "7:SHELFGG7"],
] as [string, LeftOut["record"], string][];
/** A group that no old file knows. */
const STRANGER: Group = { id: 980000009, items: ["GRPPAPR4"] };
/** The group that got the number 8 after the one of D2, E3 and H2. */
const NEXT: Group = {
  id: 980000008,
  items: ["GRPPAPF4"],
  collections: ["SHELFJJ3"],
};
const NUMBER_REUSED: Pick<Incomplete, "expected" | "leftOut" | "said"> = {
  expected: {
    collections: [[`groups/${NEXT.id}/collections/SHELFJJ3`, true, on(38)]],
    papers: [
      {
        path: `${SIGNED_IN}/items/PAPERAA2`,
        monitored: [true, on(36)],
        found: ["a", 1, 36],
        checks: [36, 36, 2],
        known: [101, 102],
      },
      {
        path: `groups/${NEXT.id}/items/GRPPAPF4`,
        monitored: [true, on(38)],
        found: ["f4", 73, 38],
        checks: [38, 39, 2],
        known: [7301],
        unread: [7302],
      },
    ],
  },
  leftOut: [
    notFound("monitoredPapers", "paper", "8:GRPPAPD2"),
    notFound("monitoredCollections", "collection", "8:SHELFHH2"),
    notFound("citationState", "history", "8:GRPPAPD2", 71),
    notFound("citationState", "history", "8:GRPPAPE3", 72),
    notFound("citationCoverageState", "coverage", "8:GRPPAPD2", 71),
    notFound("citationCoverageState", "coverage", "8:GRPPAPE3", 72),
  ],
  said: [["not-found", 2, 1]],
};

type Files = Map<string, Uint8Array>;
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
/** The name of a file of the current generation. */
const current = (files: Files, file: string) => {
  const { currentGenerationId } = JSON.parse(
    textOf(files.get("current.json")!),
  ) as { currentGenerationId: string };
  return `generations/${currentGenerationId}/${file}`;
};
/** Files whose list has these papers of library 7 too, on since day 40: a whole
 * generation with its checksums, in the form of 0.21.0. */
const withPapers = (files: Files, ...keys: string[]): Files => {
  const changed = new Map(files);
  const list = current(files, "monitored-papers.json");
  const { papers } = JSON.parse(textOf(files.get(list)!)) as {
    papers: object[];
  };
  const added = keys.map((key) => ({
    libraryID: 7,
    key,
    title: `Made-up paper ${key}`,
    addedAt: day(40),
  }));
  const text = JSON.stringify({ papers: [...papers, ...added] });
  const name = current(files, "manifest.json");
  const { checksum: _, ...manifest } = parseLocalStateManifest(
    textOf(files.get(name)!),
  );
  manifest.components.monitoredPapers = {
    ...manifest.components.monitoredPapers,
    bytes: text.length,
    sha256: sha256Hex(text),
  };
  const encoder = new TextEncoder();
  return changed
    .set(list, encoder.encode(text))
    .set(name, encoder.encode(serializeLocalStateManifest(manifest)));
};

const LEFT_GROUP: Incomplete = {
  name: "left-group",
  what: "a group that is no longer there",
  expected: {
    collections: [],
    papers: [
      {
        path: `${SIGNED_IN}/items/PAPERAA2`,
        monitored: [true, on(24)],
        found: ["a", 1, 24],
        checks: [24, 24, 2],
        known: [101, 102],
      },
    ],
  },
  leftOut: [
    notFound("monitoredPapers", "paper", "4:GRPPAPT2"),
    notFound("monitoredCollections", "collection", "4:SHELFTT2"),
    notFound("citationState", "history", "4:GRPPAPT2", 20),
    notFound("citationCoverageState", "coverage", "4:GRPPAPT2", 20),
  ],
  said: [["not-found", 1, 1]],
};

const INCOMPLETE: Incomplete[] = [
  LEFT_GROUP,
  {
    name: "left-history",
    what: "only a history in a group that is no longer there",
    expected: { collections: [], papers: [A_BEFORE] },
    leftOut: [notFound("citationState", "history", "5:GRPPAPU3", 21)],
    said: [["not-found", 1, 0]],
    items: ["PAPERAA2"],
  },
  {
    name: "unbound",
    what: "a history without its paper",
    expected: { collections: [], papers: [A_BEFORE] },
    leftOut: [withoutItem(40)],
    said: [["no-item", 1]],
    items: ["PAPERAA2"],
  },
  {
    // Nothing else is known of the paper, so that it has no row.
    name: "two-histories",
    what: "two histories of one paper, with which 0.21.0 no longer started",
    expected: { collections: [], papers: [] },
    leftOut: [1, 41].map((work) => ({
      source: "citationState",
      record: "history",
      key: "1:PAPERAA2",
      work: W(work),
      title: inZotero("PAPERAA2"),
      reason: "other-work",
    })),
    said: [["other-work", 1]],
    items: ["PAPERAA2"],
  },
  {
    name: "conflict",
    what: "a paper that is another work here than in the bundle",
    expected: { collections: [], papers: [anew(Q, by(SECOND, 1))] },
    leftOut: twoWorks(Q, 18, 17),
    said: [["other-work", 1]],
    items: [Q],
  },
  {
    // All of it together. Y8 is no longer in this Zotero, and OpenAlex does not have the
    // corrected DOI of Y5. V is in the bundle too, without what this computer saw later.
    name: "many",
    what: "three reasons at once, and more papers than the message names",
    expected: {
      collections: [],
      papers: [
        A_BEFORE,
        {
          path: "groups/980000005/items/GRPPAPV2",
          monitored: [true, by(SECOND, 1)],
          found: ["v", 31, 32, by(SECOND, 1)],
          checks: [32, 32, 1],
          known: [3101],
        },
        ...[2, 3, 4, 5].map((n) => anew(`PAPERY${n}${n}`, by(SECOND, 1))),
        anew("PAPERY66", on(34)),
      ],
    },
    leftOut: [
      notFound("monitoredPapers", "paper", "6:GRPPAPV2"),
      notFound("monitoredPapers", "paper", "6:GRPPAPW3"),
      notFound("monitoredCollections", "collection", "6:SHELFVV2"),
      notFound("monitoredCollections", "collection", "6:SHELFWW3"),
      notFound("citationState", "history", "6:GRPPAPV2", 31),
      notFound("citationState", "history", "6:GRPPAPX4", 33),
      notFound("citationCoverageState", "coverage", "6:GRPPAPV2", 31),
      notFound("citationCoverageState", "coverage", "6:GRPPAPX4", 33),
      ...[60, 61, 62, 63].map(withoutItem),
      ...Y.flatMap(({ n, key }) =>
        twoWorks(key, 50 + n, 40 + n, {
          titled: n !== 8,
          coveredHere: n !== 5,
        }),
      ),
    ],
    said: [
      ["not-found", 3, 2],
      ["no-item", 4],
      ["other-work", 7],
    ],
    items: Y.filter(({ n }) => n !== 8).map(({ key }) => key),
  },
  {
    name: "setting-gone",
    what: "the setting of 0.11.0 of a group that is gone, not taken over yet",
    expected: NOT_MERGED,
    leftOut: [
      notConfirmed(OF_LEFT_GROUP, "paper", "7:GRPPAPM5"),
      notConfirmed(OF_LEFT_GROUP, "paper", "7:GRPPAPN6"),
      notConfirmed(OF_LEFT_GROUP, "collection", "7:SHELFGG7"),
    ],
    said: [["not-confirmed", 2, 1]],
    settingDone: null,
  },
  {
    // The files are those of 0.21.0; that the group is gone is put together by hand. "Off"
    // of A is only missing in the lists, as in the case after this one.
    name: "setting-merged",
    what: "a group that went after its setting was taken over, before 0.21.0 noted it",
    expected: {
      ...MERGED,
      papers: MERGED.papers.filter(({ path }) => !path.startsWith(GROUP)),
    },
    leftOut: [
      notFound("monitoredPapers", "paper", "2:GRPPAPB3"),
      notConfirmed(OF_TWO_LIBRARIES, "paper", "2:GRPPAPB3"),
      notConfirmed(OF_TWO_LIBRARIES, "paper", "1:PAPERAA2", true),
    ],
    items: ["PAPERAA2"],
    said: [
      ["not-found", 1, 0],
      ["not-confirmed", 2, 0],
    ],
    settingDone: null,
    libraries: [1],
  },
  {
    // 0.21.0 was killed before it noted that. Without a synchronization it keeps "off"
    // only as missing in the list, and nothing tells that from a paper nobody decided on.
    name: "setting-merged",
    what: "the setting taken over, and an off that no list confirms",
    expected: MERGED,
    leftOut: [notConfirmed(OF_TWO_LIBRARIES, "paper", "1:PAPERAA2")],
    said: [["not-confirmed", 1, 0]],
    settingDone: null,
  },
  {
    // Zotero gives the number of a group that was left to another one. The record of that
    // one is put together by hand; the decisions stay those of the backup.
    name: "setting-gone",
    what: "the setting of a group whose number another group has, with a paper of its own",
    expected: {
      ...NOT_MERGED,
      papers: [
        ...NOT_MERGED.papers,
        {
          path: `groups/${STRANGER.id}/items/GRPPAPR4`,
          monitored: [true, on(40)],
        },
      ],
    },
    leftOut: OF_BACKUP.map((entry) => notConfirmed(...entry)),
    said: [["not-confirmed", 2, 1]],
    settingDone: null,
    groups: { 7: STRANGER },
    edit: (files) => withPapers(files, "GRPPAPR4"),
  },
  {
    name: "setting-gone",
    what: "the setting of a group that was joined again and has the same number",
    expected: NOT_MERGED,
    leftOut: OF_BACKUP.map(([source, record, key]) =>
      notConfirmed(source, record, key, record === "paper"),
    ),
    said: [["not-confirmed", 2, 1]],
    settingDone: null,
    groups: { 7: OF_SETTING },
  },
  {
    // The lists, put together by hand, have M5 on as the backup has it, and N6 on too.
    name: "setting-gone",
    what: "the setting of a group, of which one decision was taken over and one is another now",
    expected: {
      ...NOT_MERGED,
      papers: [
        ...NOT_MERGED.papers,
        ...["GRPPAPM5", "GRPPAPN6"].map((key): Paper => ({
          path: `groups/${OF_SETTING.id}/items/${key}`,
          monitored: [true, on(40)],
        })),
      ],
    },
    leftOut: [
      notConfirmed(OF_LEFT_GROUP, "paper", "7:GRPPAPN6", true),
      notConfirmed(OF_LEFT_GROUP, "collection", "7:SHELFGG7"),
    ],
    said: [["not-confirmed", 1, 1]],
    settingDone: null,
    groups: { 7: OF_SETTING },
    edit: (files) => withPapers(files, "GRPPAPM5", "GRPPAPN6"),
  },
  {
    name: "setting-gone",
    what: "the setting of a group that was joined again and has a new number",
    expected: NOT_MERGED,
    leftOut: OF_BACKUP.map((entry) => notConfirmed(...entry)),
    said: [["not-confirmed", 2, 1]],
    settingDone: null,
    groups: { 9: OF_SETTING },
  },
  {
    ...LEFT_GROUP,
    what: "a group that is gone, and its number has another one without a record",
    groups: { 4: STRANGER },
  },
  {
    // 0.21.0 itself has written both groups under the number 8.
    name: "number-reused",
    what: "a group that is gone, and its number has another one with records of its own",
    ...NUMBER_REUSED,
    groups: { 8: NEXT },
  },
  {
    name: "number-reused",
    what: "the same, and the group was joined again under a new number",
    ...NUMBER_REUSED,
    groups: {
      8: NEXT,
      9: {
        id: 980000007,
        items: ["GRPPAPD2", "GRPPAPE3"],
        collections: ["SHELFHH2"],
      },
    },
  },
  {
    // The two cannot be told apart: an item that was erased, and one of a group that had
    // the number before.
    name: "local",
    what: "an item and a collection that were erased from their group",
    expected: {
      collections: local(SIGNED_OUT).collections.filter(
        ([path]) => !path.startsWith(GROUP),
      ),
      papers: local(SIGNED_OUT).papers.filter(
        ({ path }) => path !== `${GROUP}/items/GRPPAPB3`,
      ),
    },
    leftOut: [
      notFound("monitoredPapers", "paper", "2:GRPPAPB3"),
      notFound("monitoredCollections", "collection", "2:SHELFCC4"),
      notFound("citationState", "history", "2:GRPPAPB3", 7),
      notFound("citationCoverageState", "coverage", "2:GRPPAPB3", 7),
    ],
    said: [["not-found", 1, 1]],
    erased: ["GRPPAPB3", "SHELFCC4"],
    user: false,
  },
];

const CONFLICT = INCOMPLETE.find(({ name }) => name === "conflict")!;
const MANY = INCOMPLETE.find(({ name }) => name === "many")!;
/** The group that was joined again, with a paper that no old file knows. */
const JOINED_AGAIN: Group = {
  ...OF_SETTING,
  items: [...OF_SETTING.items!, "GRPPAPR4"],
};
const WITH_TITLES: Incomplete = {
  ...INCOMPLETE.find(
    ({ leftOut, groups }) => groups?.[7] === OF_SETTING && leftOut.length > 2,
  )!,
  groups: { 7: JOINED_AGAIN },
};
// The backup of another state is put beside it by hand: all the reasons in one message.
INCOMPLETE.push({
  ...MANY,
  what: "every reason at once",
  leftOut: [
    ...MANY.leftOut,
    ...OF_BACKUP.map((entry) => notConfirmed(...entry)),
  ],
  said: [
    ["not-found", 3, 2],
    ["not-confirmed", 2, 1],
    ["no-item", 4],
    ["other-work", 7],
  ],
  settingDone: null,
  edit: async (files) =>
    new Map(files).set(
      OF_LEFT_GROUP,
      (await stateOf("setting-gone")).get(OF_LEFT_GROUP)!,
    ),
});

const EVERY = INCOMPLETE.at(-1)!;

/** The whole message, as the design has it: not read from the files of the plugin. */
const WORDS = {
  "en-US": {
    rest: "Zotero Citation Tracker has taken over the current data of its earlier version, except for records that it could not assign with certainty.",
    "not-found": (papers: number, collections = 0) =>
      `Left out because Zotero does not have them under the old number of their group: records of this computer on papers ${papers}, on collections ${collections}. Synchronized data does not count here. If you left the group and joined it again, look at what is monitored there.`,
    "not-confirmed": (papers: number, collections = 0) =>
      `Left out because the data taken over does not confirm them: decisions that a backup from an even older version has on papers ${papers}, on collections ${collections}. Look at what is monitored there.`,
    "no-item": (papers: number) =>
      `Left out because they name no Zotero item: citation histories ${papers}.`,
    "other-work": (papers: number) =>
      `Left out because they belong to different works at OpenAlex: the citation histories of papers ${papers}. Whether these papers are monitored was taken over.`,
    anew: "The lists of these papers begin anew at the first check that succeeds. Their old reminders are gone from the plugin, what that check finds counts as known and does not remind you, and earlier citations that it does not find are only in the old files.",
    titles: "Among them: ",
    kept: (path: string) =>
      `The old files are unchanged and keep these records. Each of them is listed in ${path}`,
    unknown: (path: string) =>
      `Zotero Citation Tracker cannot read its record of what it took over from its earlier version. Some records may have been left out then. The old files are unchanged and keep them: ${path}`,
  },
  "zh-CN": {
    rest: "Zotero Citation Tracker 已接收旧版本的当前数据，只有一些无法确定归属的记录没有接收。",
    "not-found": (papers: number, collections = 0) =>
      `因在所属群组的原编号下找不到对应的条目而未接收：这台电脑上关于 ${papers} 篇文献、${collections} 个分类的记录。这里不包括同步数据。如果你退出后又重新加入了该群组，请查看其中哪些内容仍在监控。`,
    "not-confirmed": (papers: number, collections = 0) =>
      `因无法从已接收的数据中得到确认而未接收：更早版本的备份中关于 ${papers} 篇文献、${collections} 个分类的决定。请查看其中哪些内容仍在监控。`,
    "no-item": (papers: number) =>
      `因没有写明对应的 Zotero 条目而未接收：${papers} 份引用记录。`,
    "other-work": (papers: number) =>
      `因对应 OpenAlex 中不同的文献而未接收：${papers} 篇文献的引用记录。这些文献是否监控的设置已接收。`,
    anew: "这些文献的列表会在首次检查成功时重新开始：插件中不再有它们以前的提醒；那次检查找到的引用都算已知，不会提醒；那次检查找不到的旧引用只保留在旧文件中。",
    titles: "其中包括：",
    kept: (path: string) =>
      `旧文件没有改变，仍保留这些记录。完整清单在 ${path}`,
    unknown: (path: string) =>
      `Zotero Citation Tracker 读不出从旧版本接收数据时的记录。当时可能有一些内容没有接收。旧文件没有改变，仍保留这些内容：${path}`,
  },
};
type Language = keyof typeof WORDS;

/* ------------------------------ imported before Zotero was signed in --- */

/** Taken over while Zotero had no user: the lists of this computer are under the local
 * path, and those of the synchronized document under the one of its user. */
interface SignedOut {
  name: string;
  /** The papers with one list at each path, by their keys. */
  two: string[];
  imported: Decisions;
  leftOut: LeftOut[];
  said: Incomplete["said"];
  items: string[];
}
const under = (library: string, paper: Paper): Paper => ({
  ...paper,
  path: paper.path.replace(SIGNED_IN, library),
});
const Q_THERE: Paper = {
  ...anew(Q, by(SECOND, 1)),
  found: ["q", 17, 29, by(SECOND, 1)],
  checks: [29, 29, 1],
  known: [1701],
};
const Q_FOUND_HERE: Paper = {
  path: `${SIGNED_OUT}/items/${Q}`,
  found: ["q-corrected", 18, 30],
};
const Q_HERE: Paper = { ...Q_FOUND_HERE, checks: [30, 30, 1], known: [1801] };
const Y_THERE = Y.map(({ n, key }): Paper => ({
  path: `${SIGNED_IN}/items/${key}`,
  ...(n <= 5 && { monitored: [true, by(SECOND, 1)] }),
  found: [`y${n}`, 40 + n, 32, by(SECOND, 1)],
  checks: [32, 32, 1],
  known: [4001 + 100 * n],
}));
const Y_HERE = Y.map(({ n, key }): Paper => ({
  path: `${SIGNED_OUT}/items/${key}`,
  ...(n === 6 && { monitored: [true, on(34)] }),
  ...(n === 5
    ? { missing: ["y5-corrected", 35, 35 + 30], checked: 55 }
    : { found: [`y${n}-corrected`, 50 + n, 34] }),
  checks: [34, 34, 1],
  known: [5001 + 100 * n],
}));
const BEFORE_SIGN_IN: SignedOut[] = [
  {
    name: "conflict",
    two: [Q],
    imported: { collections: [], papers: [Q_THERE, Q_HERE] },
    leftOut: [],
    said: [],
    items: [Q],
  },
  {
    name: "many",
    two: Y.map(({ key }) => key),
    imported: {
      collections: [],
      papers: [
        A_BEFORE,
        under(SIGNED_OUT, A_BEFORE),
        MANY.expected.papers.find(({ path }) => path.startsWith("groups/"))!,
        ...Y_THERE,
        ...Y_HERE,
      ],
    },
    leftOut: MANY.leftOut.filter(({ reason }) => reason !== "other-work"),
    said: MANY.said.filter(([reason]) => reason !== "other-work"),
    items: MANY.items!,
  },
];

/** The message about these papers, as the design has it. */
const TWO_LISTS = {
  "en-US": {
    rest: (papers: number) =>
      `Zotero is now signed in to your account. For ${papers} of your papers there were two citation lists, of different works at OpenAlex: one of this computer and one of your account. Zotero Citation Tracker now uses that of your account.`,
    kept: "The list that was stored on this computer before Zotero was signed in, with its reminders, is kept in the plugin's data but not shown.",
    titles: "These are: ",
  },
  "zh-CN": {
    rest: (papers: number) =>
      `Zotero 现在已登录你的账户。有 ${papers} 篇文献存在两份引用列表，对应 OpenAlex 中不同的文献：一份来自这台电脑，一份来自你的账户。Zotero Citation Tracker 现在使用账户中的那份。`,
    kept: "Zotero 登录之前存储在这台电脑上的那份列表及其提醒仍保留在插件的数据中，但不显示。",
    titles: "这些文献是：",
  },
};

/* --------------------------------------------------------------- tests --- */

/** The test profile is .scaffold/test/profile of the repository. */
const fixtures = () => {
  let root = PathUtils.profileDir;
  for (let up = 0; up < 3; up++) root = PathUtils.parent(root)!;
  return PathUtils.join(root, "test", "fixtures", "state-0.21.0");
};

/** What Zotero itself holds of the old versions: the file zotero.json of a state, and
 * whether 0.21.0 has been through with the setting (then it never reads it again). */
interface InZotero {
  /** The preference monitoringMigrationVersion; null while it has no value. */
  settingDone: number | null;
  preferences: Record<string, string>;
  syncedSettings: { libraryID: number; value: unknown }[];
}
const SETTING = "citationTrackerMonitoring";
const settings = Zotero.SyncedSettings as unknown as {
  get(libraryID: number, setting: string): unknown;
  set(
    libraryID: number,
    setting: string,
    value: unknown,
    version: number,
    synced: boolean,
  ): Promise<boolean>;
  clear(
    libraryID: number,
    setting: string,
    options?: { skipDeleteLog?: boolean },
  ): Promise<boolean>;
};
const preference = (key: string) => `${config.prefsPrefix}.${key}`;

const DONE = preference("monitoringMigrationVersion");
/** The papers with two lists that the user was told of. */
const TOLD = preference("trackerTwoListsTold");

const zoteroHolds = (): InZotero => ({
  settingDone: Services.prefs.prefHasUserValue(DONE)
    ? Number(Zotero.Prefs.get(DONE, true))
    : null,
  preferences: Object.fromEntries(
    LOCAL_STATE_COMPONENT_KEYS.filter((key) =>
      Services.prefs.prefHasUserValue(preference(key)),
    ).map((key) => [key, String(Zotero.Prefs.get(preference(key), true))]),
  ),
  syncedSettings: [1, 2].flatMap((libraryID) => {
    const value = settings.get(libraryID, SETTING);
    return value === null ? [] : [{ libraryID, value }];
  }),
});

async function giveZotero(held: InZotero): Promise<void> {
  if (held.settingDone === null) Zotero.Prefs.clear(DONE, true);
  else Zotero.Prefs.set(DONE, held.settingDone, true);
  for (const [key, value] of Object.entries(held.preferences))
    Zotero.Prefs.set(preference(key), value, true);
  // Zotero of today takes such a name only as one that came from its server.
  for (const { libraryID, value } of held.syncedSettings)
    await settings.set(libraryID, SETTING, value, 0, true);
  assert.deepEqual(zoteroHolds(), held, "Zotero has what the old version left");
}

async function clearZotero(): Promise<void> {
  Zotero.Prefs.clear(DONE, true);
  Zotero.Prefs.clear(TOLD, true);
  for (const key of LOCAL_STATE_COMPONENT_KEYS)
    Zotero.Prefs.clear(preference(key), true);
  for (const libraryID of [1, 2])
    await settings.clear(libraryID, SETTING, { skipDeleteLog: true });
}

/** Answers each question with Cancel, so that no window waits for a user. */
let prompts: Prompts;

/** One computer with old files, which starts the plugin of today. */
class Computer {
  private constructor(
    readonly env: TestEnvironment,
    /** Holds everything that the plugin may touch here. */
    readonly root: string,
    private old: Files,
  ) {}
  /** How often a start has read the old state. */
  loads = 0;
  /** Why the plugin asked, once for each question. */
  readonly reasons: string[] = [];
  onImportStep?: (step: ImportStep) => Promise<void>;
  /** The messages that the user has read; without it, a message fails the case. */
  messages?: string[];

  static async with(old: Files): Promise<Computer> {
    const env = await environment();
    const computer = new Computer(env, PathUtils.parent(env.directory)!, old);
    await writeFiles(computer.folder, old);
    return computer;
  }

  /** The folder that is citation-tracker/local-state-v1 in a profile. */
  get folder(): string {
    return PathUtils.join(this.root, "local-state-v1");
  }
  get receipt(): string {
    return PathUtils.join(this.folder, "imported.json");
  }

  /** What a computer has on its disk whose Zotero is killed now. */
  async killedNow(): Promise<Computer> {
    const env = await environment();
    env.time = this.env.time;
    const copy = new Computer(env, PathUtils.parent(env.directory)!, this.old);
    await writeFiles(copy.root, await filesOf(this.root));
    return copy;
  }

  /** Puts the files of before in place of the damaged ones. */
  async mend(old: Files): Promise<void> {
    this.old = old;
    await writeFiles(this.folder, old);
  }

  /** The environment of the plugin, with the folders of this computer. */
  private production() {
    const { join } = PathUtils;
    PathUtils.join = ((...parts: string[]) =>
      parts[1] === "citation-tracker" && parts[2] === "local-state-v1"
        ? join(this.folder, ...parts.slice(3))
        : join(...parts)) as typeof join;
    try {
      const { environment: made, dispose } = productionRuntimeEnvironment();
      assert.equal(made.importer.receipt, this.receipt, "the plugin's own");
      const plugin: RuntimeEnvironment = {
        ...made,
        store: this.env,
        importer: {
          ...made.importer,
          ...this.env,
          importStep: async (step) => this.onImportStep?.(step),
        },
        loadLegacyState: () => {
          this.loads++;
          return made.loadLegacyState();
        },
        chooseImport: (question) => {
          this.reasons.push(
            question.kind === "refused"
              ? question.reason
              : question.kind === "unreadable"
                ? (question.error as Error).message
                : question.kind,
          );
          return made.chooseImport!(question);
        },
      };
      return { plugin, dispose };
    } finally {
      PathUtils.join = join;
    }
  }

  /** One start and one end of the plugin. */
  async start(running?: (runtime: TrackerRuntime) => Promise<unknown>) {
    const { plugin, dispose } = this.production();
    try {
      const result = await startTrackerRuntime(plugin);
      if (result.kind === "running") await running?.(result.runtime);
      await stopTrackerRuntime();
      return result.kind === "running" ? "running" : result.reason;
    } finally {
      dispose();
      const read = prompts.alerts.splice(0);
      if (this.messages) this.messages.push(...read);
      else assert.isEmpty(read, "no message");
    }
  }

  /** The old files are there byte for byte, and nothing but the receipt beside them. */
  async assertOldFiles(): Promise<void> {
    const now = await filesOf(this.folder);
    now.delete(PathUtils.filename(this.receipt));
    assert.sameMembers([...now.keys()], [...this.old.keys()]);
    for (const [name, bytes] of this.old)
      assert.isTrue(sameBytes(now.get(name)!, bytes), `${name} is unchanged`);
  }

  /** One complete import: these decisions, no other row, both records with exactly this
   * list, no remains; and whether the receipt notes that the user was told. */
  async assertImported(
    expected: Decisions,
    leftOut: LeftOut[] = [],
    told = leftOut.length > 0,
  ): Promise<void> {
    await this.assertOldFiles();
    const pointer = JSON.parse(
      new TextDecoder().decode(this.old.get("current.json")),
    ) as { currentGenerationId: string; currentRevision: number };
    for (const path of [
      this.receipt,
      PathUtils.join(this.env.directory, "import.json"),
    ]) {
      const { leftOut: listed, ...record } = JSON.parse(
        await IOUtils.readUTF8(path),
      ) as { leftOut: LeftOut[] };
      assert.deepEqual(record as unknown, {
        format: "citation-tracker-import",
        version: 2,
        generationId: pointer.currentGenerationId,
        revision: pointer.currentRevision,
        importedAt: iso(this.env.time),
        ...(told && path === this.receipt && { shownAt: iso(this.env.time) }),
      });
      assert.deepEqual(sortedEntries(listed), sortedEntries(leftOut), path);
    }
    assert.isFalse(await IOUtils.exists(`${this.env.directory}.importing`));
    const store = await openStore(this.env, { expectExisting: true });
    try {
      assertSame(
        await recordsOf(store),
        normalized(rowsOf(expected)),
        "the decisions",
      );
      assert.isNull(await store.account(), "no account");
      assert.isEmpty(await pendingOf(store), "nothing waits for a server");
      await assertCounts(store);
    } finally {
      await store.close();
    }
  }

  /** Nothing below the root is new, gone or changed, and nothing in Zotero. */
  async assertWritesNothing(action: () => Promise<unknown>): Promise<void> {
    const before = await filesOf(this.root);
    const children = await IOUtils.getChildren(this.root);
    const held = zoteroHolds();
    await action();
    assert.deepEqual(zoteroHolds(), held, "the preferences and the setting");
    await assertUnchanged(this.root, before);
    assert.sameMembers(await IOUtils.getChildren(this.root), children);
  }
}

const STATES = [
  {
    name: "local",
    what: "a computer that never signed in",
    user: false,
    expected: local(SIGNED_OUT),
  },
  {
    name: "synced",
    what: "a computer that synchronized before",
    user: true,
    expected: SYNCED,
  },
  {
    name: "empty",
    what: "a computer that never tracked anything",
    user: true,
    expected: { collections: [], papers: [] } as Decisions,
  },
  {
    name: "older",
    what: "a computer with the preferences of an earlier version",
    user: true,
    expected: OLDER,
  },
  {
    name: "large",
    what: "a paper with more than 1,000 citations",
    user: true,
    expected: LARGE,
  },
  {
    name: "setting-merged",
    what: "a computer whose setting of 0.11.0 was taken over",
    user: true,
    expected: MERGED,
  },
];

/** The files that 0.21.0 left in this state. */
const stateOf = async (name: string): Promise<Files> => {
  const files = await filesOf(PathUtils.join(fixtures(), name));
  assert.isNotEmpty([...files], `the files of ${name}`);
  files.delete("zotero.json"); // It is not in the folder: `heldWith`.
  return files;
};

/** The state as a start of 0.21.0 leaves it that is killed before its last write. */
const oneBefore = (files: Files): Files =>
  new Map(files).set("current.json", files.get("current.previous.json")!);

const { request } = Zotero.HTTP;
const { getAll } = Zotero.Libraries;
/** Gives the numbers of new objects in Zotero's database. */
const ids = (Zotero as unknown as { ID: { get(table: string): number } }).ID;
/** What the store's code opens its databases with (legacyImport.test.ts). */
const { Sqlite } = ChromeUtils.importESModule(
  "resource://gre/modules/Sqlite.sys.mjs",
) as unknown as {
  Sqlite: { wrapStorageConnection(options: object): Promise<unknown> };
};
const { wrapStorageConnection } = Sqlite;
const { getLibraryPath, getPathLibrary } = Zotero.URI;
const { getLocalUserKey } = Zotero.Users;
const { get } = settings;

describe("the update from 0.21.0", function () {
  this.timeout(120_000); // It only ends a case that hangs.
  const globals = globalThis as unknown as Record<string, unknown>;
  let globalsBefore: { addon: unknown; ztoolkit: unknown };
  let requests: string[];
  /** The libraries of this Zotero, by their numbers. */
  let libraries: number[];
  /** What a case has put into Zotero, in this order. */
  let made: { eraseTx(): Promise<unknown> }[];
  /** How many databases the store's code has opened. */
  let opened: number;
  let locale: unknown;
  let trackerStore: boolean | undefined;
  /** The label of the button that answers. */
  let answer: string;
  /** The setting of the group cannot be read. */
  let settingFails: boolean;
  let heldBefore: InZotero;
  /** Whether Zotero knows its user, as after a sign-in to zotero.org. */
  let signedIn: boolean;

  /** A real group, which gets this number in this Zotero. */
  const makeGroup = async (libraryID: number, group: Group) => {
    const value = new (Zotero.Group as unknown as new () => Zotero.Group)();
    Object.assign(value, {
      id: group.id,
      name: `Group ${group.id}`,
      description: "",
      editable: true,
      filesEditable: true,
      version: 1,
    });
    const { get: next } = ids;
    ids.get = (table) =>
      table === "libraries" ? libraryID : next.call(ids, table);
    const real = value as unknown as {
      saveTx(): Promise<void>;
      eraseTx(): Promise<void>;
    };
    try {
      await real.saveTx();
    } finally {
      ids.get = next;
    }
    assert.equal(value.libraryID, libraryID, "the number of the group");
    await makeObjects(libraryID, group);
    return real;
  };

  /** The real items and collections of a library that are not there yet. */
  const makeObjects = async (
    libraryID: number,
    { items = [], collections = [] }: Omit<Group, "id">,
  ) => {
    const now = [];
    for (const [Kind, objects, keys] of [
      [Zotero.Item, Zotero.Items, items],
      [Zotero.Collection, Zotero.Collections, collections],
    ] as const)
      for (const key of keys) {
        if (objects.getIDFromLibraryAndKey(libraryID, key)) continue;
        const object = (
          Kind === Zotero.Item
            ? new Zotero.Item("journalArticle")
            : new Zotero.Collection()
        ) as Zotero.Item;
        Object.assign(object, { libraryID, key });
        await object.loadPrimaryData(false, false);
        if (Kind === Zotero.Item) object.setField("title", inZotero(key));
        else Object.assign(object, { name: inZotero(key) });
        await object.saveTx();
        now.push(object);
      }
    return now;
  };

  let group: Awaited<ReturnType<typeof makeGroup>> | undefined;

  before(async function () {
    group = await makeGroup(2, GROUP_HAS);
  });

  after(async function () {
    await group?.eraseTx();
  });

  beforeEach(async function () {
    globalsBefore = { addon: globals.addon, ztoolkit: globals.ztoolkit };
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()!.data.ztoolkit;
    requests = [];
    signedIn = true;
    settingFails = false;
    libraries = [1, 2];
    made = [];
    opened = 0;
    Sqlite.wrapStorageConnection = (options) => {
      opened++;
      return wrapStorageConnection.call(Sqlite, options);
    };
    ({ locale, trackerStore } = pluginInstance()!.data);
    // This suite runs beside a build of the old state (utils/trackerStoreSwitch.ts), and
    // the update brings one with the store.
    Object.assign(pluginInstance()!.data, { trackerStore: true });
    const cancel = getString("action-cancel");
    answer = cancel;
    // By its label: which number a button has is the matter of `askUser`.
    // A question that comes back again and again ends with Cancel.
    prompts = new Prompts(({ buttons }, number) =>
      buttons.indexOf(number > 10 ? cancel : answer),
    );
    Zotero.HTTP.request = (async (...call: Parameters<typeof request>) => {
      const url = String(call[1]);
      // The test tools report their results through this function.
      if (/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url))
        return request.apply(Zotero.HTTP, call);
      // Zotero asks for its list of retractions by itself, and gets no answer either.
      if (!/^https:\/\/([\w-]+\.)*zotero\.org\//.test(url)) requests.push(url);
      throw new Error("There is no server.");
    }) as typeof request;
    Zotero.Libraries.getAll = (() =>
      getAll
        .call(Zotero.Libraries)
        .filter(({ libraryID }) =>
          libraries.includes(libraryID),
        )) as typeof getAll;
    Zotero.URI.getPathLibrary = ((path: string) =>
      Zotero.Libraries.getAll().find(
        ({ libraryID }) => Zotero.URI.getLibraryPath(libraryID) === path,
      ) ?? false) as typeof getPathLibrary;
    Zotero.URI.getLibraryPath = ((libraryID: number) =>
      libraryID === 1
        ? signedIn
          ? SIGNED_IN
          : SIGNED_OUT
        : getLibraryPath.call(Zotero.URI, libraryID)) as typeof getLibraryPath;
    Zotero.Users.getLocalUserKey = (() =>
      SIGNED_OUT.split("/")[2]) as typeof getLocalUserKey;
    settings.get = (libraryID, name) => {
      if (libraryID === 2 && settingFails)
        throw new Error("The settings are not loaded.");
      return get.call(settings, libraryID, name);
    };
    // Other tests leave preferences of the old state; they get them back.
    heldBefore = zoteroHolds();
    await clearZotero();
    // As each start of 0.21.0 leaves it that came past the setting: so in every state
    // without a file zotero.json.
    Zotero.Prefs.set(DONE, 1, true);
    // A case may have erased something of it.
    await makeObjects(2, GROUP_HAS);
  });

  afterEach(async function () {
    prompts.end();
    try {
      await stopTrackerRuntime();
      await cleanUp();
      for (const one of made.reverse()) await one.eraseTx();
    } finally {
      settingFails = false;
      await clearZotero();
      await giveZotero(heldBefore);
      settings.get = get;
      Sqlite.wrapStorageConnection = wrapStorageConnection;
      Object.assign(pluginInstance()!.data, { locale, trackerStore });
      Zotero.HTTP.request = request;
      Zotero.Libraries.getAll = getAll;
      Object.assign(Zotero.URI, { getLibraryPath, getPathLibrary });
      Zotero.Users.getLocalUserKey = getLocalUserKey;
      Object.assign(globals, globalsBefore);
    }
    assert.isEmpty(requests, "no server is asked");
  });

  /** The states with this file are of starts that did not come past the setting. */
  const heldWith = async (name: string): Promise<InZotero> => ({
    settingDone: null,
    ...(JSON.parse(
      await IOUtils.readUTF8(PathUtils.join(fixtures(), name, "zotero.json")),
    ) as Omit<InZotero, "settingDone">),
  });

  for (const { name, what, user, expected } of STATES) {
    // Faults: a lost "off" or unread; one read state for a work in all its papers; a
    // citation that only the bundle holds; old files that are cleared or written to.
    it(`${what}: every decision and every known citation`, async function () {
      signedIn = user;
      const computer = await Computer.with(await stateOf(name));
      const shown = await computer.start(async (runtime) => {
        const read = runtime.projection.summaries();
        assert.equal(read.kind, "value");
        if (read.kind !== "value") return;
        assert.deepEqual(
          Object.fromEntries(
            read.value.map((row) => [
              row.path,
              [row.monitored, row.knownCount, row.unreadCount],
            ]),
          ),
          Object.fromEntries(
            expected.papers.map(({ path, monitored, known, unread }) => [
              path,
              [
                monitored?.[0] ?? false,
                (known?.length ?? 0) + (unread?.length ?? 0),
                unread?.length ?? 0,
              ],
            ]),
          ),
          "what the plugin shows",
        );
      });
      assert.equal(shown, "running");
      assert.equal(computer.loads, 1);
      await computer.assertImported(expected);
      await assertSound(computer.env);
    });

    // Fault: an old state that comes back over what the user has done since.
    it(`${what}: a second start imports nothing again`, async function () {
      signedIn = user;
      const computer = await Computer.with(await stateOf(name));
      const changed = expected.papers[0] ?? {
        path: `${SIGNED_IN}/items/PAPERAA2`,
        monitored: [false],
      };
      const { path } = changed;
      const value = !changed.monitored![0];
      await computer.start((runtime) =>
        runtime.write({ papers: [{ path, monitored: value }] }),
      );
      const receipt = await IOUtils.readUTF8(computer.receipt);
      computer.env.time += 1000;
      let monitored: boolean | undefined;
      await computer.start(async (runtime) => {
        const read = runtime.projection.summary(path);
        if (read.kind === "value") monitored = read.value?.monitored;
      });
      assert.equal(monitored, value, "what was changed after the import stays");
      assert.equal(computer.loads, 1, "the old state is read once");
      assert.equal(await IOUtils.readUTF8(computer.receipt), receipt);
      await computer.assertOldFiles();
    });

    for (const [step, when, loads] of [
      ["before-rename", "before the store is put in place", 1],
      ["before-receipt", "after the store is put in place", 0],
    ] as const)
      // Faults: a half import that counts as one; a second one beside the first.
      it(`${what}: killed ${when}, the next start has one complete import`, async function () {
        signedIn = user;
        const computer = await Computer.with(await stateOf(name));
        let killed: Computer | undefined;
        computer.onImportStep = async (at) => {
          if (at === step) killed = await computer.killedNow();
        };
        await computer.start();
        assert.exists(killed, "the import passes this step");
        assert.isFalse(await IOUtils.exists(killed!.receipt));
        assert.equal(await IOUtils.exists(killed!.env.directory), !loads);
        assert.equal(await killed!.start(), "running");
        assert.equal(killed!.loads, loads);
        await killed!.assertImported(expected);
        assert.equal(await killed!.start(), "running");
        assert.equal(killed!.loads, loads, "and nothing is imported again");
      });
  }

  // Fault: decisions that stay under the path of the time without a user.
  it("a computer that never signed in, and does so after the update", async function () {
    signedIn = false;
    const computer = await Computer.with(await stateOf("local"));
    await computer.start();
    signedIn = true;
    assert.equal(await computer.start(), "running");
    await computer.assertOldFiles();
    const store = await openStore(computer.env, { expectExisting: true });
    assertSame(
      await recordsOf(store),
      normalized(rowsOf(local(SIGNED_IN))),
      "the same decisions under the user's path",
    );
    await store.close();
  });

  // The first generation is in the first format, without a paper for each history.
  it("0.21.0 was killed while it took over an earlier version: the same decisions", async function () {
    const files = oneBefore(await stateOf("older"));
    const computer = await Computer.with(files);
    const state = JSON.parse(
      new TextDecoder().decode(
        files.get(current(files, "citation-state.json")),
      ),
    ) as { version: number };
    assert.equal(state.version, 1, "the format of the histories");
    assert.equal(await computer.start(), "running");
    await computer.assertImported(OLDER);
  });

  /** Two starts that ask for this reason, and whose question is answered with Cancel. */
  /** Without a reason: how the failure is named is left open. */
  const cancelTwice = async (computer: Computer, reason?: string) => {
    for (const start of [1, 2]) {
      await computer.assertWritesNothing(async () =>
        assert.equal(await computer.start(), "cancelled"),
      );
      assert.lengthOf(prompts.questions, start, "asked once at every start");
    }
    if (reason) assert.deepEqual(computer.reasons, [reason, reason]);
    assert.equal(computer.loads, 2);
    await computer.assertOldFiles();
    for (const { text, buttons, usual } of prompts.questions) {
      assert.include(text, computer.folder, "where the old files stay");
      assert.equal(buttons[usual], getString("action-cancel"), "Enter cancels");
      assert.sameMembers(
        buttons.filter((label) => label !== null),
        [
          getString("action-cancel"),
          getString("tracker-store-import-without"),
          // A second try cannot help a recovery that is not finished.
          ...(reason === "recovery-pending"
            ? []
            : [getString("tracker-store-import-retry")]),
        ],
      );
    }
  };

  // Faults: a history that is taken over in part; a cancel that gives it up.
  for (const { name, what, reason, started } of [
    {
      name: "recovery",
      what: "a recovery that was left unfinished",
      reason: "recovery-pending",
    },
    {
      name: "recovery",
      what: "a recovery that was killed before it began",
      reason: "recovery-pending",
      started: true,
    },
  ])
    it(`${what}: asks, and Cancel changes nothing`, async function () {
      const files = await stateOf(name);
      const computer = await Computer.with(started ? oneBefore(files) : files);
      await cancelTwice(computer, reason);
    });

  /** A computer with this state, and Zotero as the state says. */
  const incomplete = async (state: Incomplete): Promise<Computer> => {
    const files = await stateOf(state.name);
    const computer = await Computer.with((await state.edit?.(files)) ?? files);
    computer.messages = [];
    signedIn = state.user ?? true;
    made.push(...(await makeObjects(1, { items: state.items })));
    for (const [number, group] of Object.entries(state.groups ?? {}))
      made.push(await makeGroup(Number(number), group));
    libraries = [
      ...(state.libraries ?? [1, 2]),
      ...Object.keys(state.groups ?? {}).map(Number),
    ];
    for (const key of state.erased ?? []) {
      const objects = key.startsWith("SHELF")
        ? Zotero.Collections
        : Zotero.Items;
      const object = objects.getByLibraryAndKey(2, key) as Zotero.Item;
      await object.eraseTx();
    }
    if (state.settingDone === null) Zotero.Prefs.clear(DONE, true);
    return computer;
  };

  /** Zotero in this language, by the plugin's own texts of the build. */
  const speak = async (language: Language) => {
    if (language === "en-US") {
      Object.assign(pluginInstance()!.data, { locale });
      return;
    }
    const { FluentBundle, FluentResource } =
      Zotero.getMainWindow() as unknown as {
        FluentBundle: new (locale: string) => {
          addResource(resource: unknown): void;
          getMessage(id: string): { value: unknown } | undefined;
          formatPattern(pattern: unknown, args?: object): string;
        };
        FluentResource: new (text: string) => unknown;
      };
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
    const bundle = new FluentBundle(language);
    const file = PathUtils.join(
      profile.parent!.parent!.path,
      ...["build", "addon", "locale", language],
      `${config.addonRef}-addon.ftl`,
    );
    bundle.addResource(new FluentResource(await IOUtils.readUTF8(file)));
    const current = {
      formatMessagesSync: (keys: { id: string; args?: object }[]) =>
        keys.map(({ id, args }) => {
          const message = bundle.getMessage(id);
          return (
            message && {
              value: bundle.formatPattern(message.value, args),
              attributes: null,
            }
          );
        }),
    };
    Object.assign(pluginInstance()!.data, { locale: { current } });
  };

  /** The plugin's own texts, of which Zotero does not find this one: it is asked for a
   * message that no file has, so that the answer is the real one. */
  const loseLine = (name: string, message = "left-out") => {
    const text = `tracker-store-${message}-${name}` as FluentMessageId;
    const id = getLocaleID(text);
    const { current } = locale as {
      current: { formatMessagesSync(keys: { id: string }[]): unknown[] };
    };
    const formatMessagesSync = (keys: { id: string }[]) =>
      current.formatMessagesSync(
        keys.map((key) => (key.id === id ? { ...key, id: `${id}-lost` } : key)),
      );
    Object.assign(pluginInstance()!.data, {
      locale: { current: { formatMessagesSync } },
    });
    assert.equal(
      getString(text),
      id,
      "what the plugin gets for a text that is not there",
    );
  };

  /** A start that ends because the user could not be told: nothing runs, no store was
   * opened, and nobody has seen a message. */
  const assertNotShown = async (computer: Computer, what: string) => {
    const before = opened;
    let ran = false;
    const result = await computer.start(async () => void (ran = true));
    assert.equal(result, "left-out-not-shown", what);
    assert.isFalse(ran, what);
    assert.isUndefined(trackerRuntime(), what);
    assert.equal(opened, before, `${what}: no store is opened`);
    assert.isEmpty(computer.messages!, `${what}: no message`);
    assert.isEmpty(prompts.questions, `${what}: no question`);
  };

  /** One message, and its whole text. Only which five titles it names, and in which
   * order, is not fixed. */
  const assertTold = (
    computer: Computer,
    { leftOut, said }: Pick<Incomplete, "leftOut" | "said">,
    language: Language = "en-US",
    path = computer.receipt,
  ): void => {
    assert.lengthOf(computer.messages!, 1, "one message");
    // Fluent puts these two marks around each value.
    const lines = computer
      .messages![0].replace(/[\u2068\u2069]/g, "")
      .split("\n\n");
    computer.messages = [];
    const words = WORDS[language];

    const titles = new Set(leftOut.flatMap(({ title }) => title ?? []));
    if (titles.size) {
      const at = lines.length - 2;
      assert.isTrue(lines[at]?.startsWith(words.titles), lines[at]);
      const named = lines[at].slice(words.titles.length).split("; ");
      assert.lengthOf(new Set(named), Math.min(5, titles.size));
      assert.lengthOf(named, Math.min(5, titles.size));
      assert.includeMembers([...titles], named);
      lines.splice(at, 1);
    }
    assert.deepEqual(lines, [
      words.rest,
      ...said.map(([reason, papers, collections]) =>
        words[reason](papers, collections),
      ),
      ...(said.some(([reason]) => reason === "other-work") ? [words.anew] : []),
      words.kept(path),
    ]);
  };

  for (const state of INCOMPLETE) {
    const { what, expected, leftOut } = state;

    // Faults: a whole import that one record stops; a record that is dropped without a
    // word; one of two histories, or both in one; a list in one file only; a question; a
    // message at every start; old files, preferences or a setting that are changed.
    it(`${what}: the rest is there, and the user is told once what is not`, async function () {
      const computer = await incomplete(state);
      const held = zoteroHolds();
      assert.equal(await computer.start(), "running");
      assert.isEmpty(prompts.questions, "no question");
      assert.equal(computer.loads, 1);
      await computer.assertImported(expected, leftOut);
      await assertSound(computer.env);
      assertTold(computer, state);

      const receipt = await IOUtils.readUTF8(computer.receipt);
      computer.env.time += 1000;
      assert.equal(await computer.start(), "running");
      assert.isEmpty(computer.messages!, "not told again");
      assert.equal(computer.loads, 1);
      assert.equal(await IOUtils.readUTF8(computer.receipt), receipt);
      await computer.assertOldFiles();
      assert.deepEqual(zoteroHolds(), held, "nothing is changed in Zotero");
    });

    // Faults: a message that a kill takes away, or that comes again after its note; a
    // second import; a text that says something else in the other language.
    it(`${what}: killed before the rename, the receipt or the note, one import and the message`, async function () {
      const computer = await incomplete(state);
      const shots = new Map<ImportStep, Computer>();
      computer.onImportStep = async (step) => {
        shots.set(step, await computer.killedNow());
      };
      await computer.start();
      for (const [step, loads] of [
        ["before-rename", 1],
        ["before-receipt", 0],
        ["before-note", 0],
      ] as const) {
        const killed = shots.get(step);
        assert.exists(killed, `the start passes the step ${step}`);
        killed!.messages = [];
        // One of the three starts is of a Zotero in Chinese.
        const language = step === "before-receipt" ? "zh-CN" : "en-US";
        await speak(language);
        assert.equal(await killed!.start(), "running", step);
        assert.equal(killed!.loads, loads, step);
        assertTold(killed!, state, language);
        await killed!.assertImported(expected, leftOut);
        assert.equal(await killed!.start(), "running", step);
        assert.isEmpty(killed!.messages!, `${step}: not told again`);
        assert.equal(killed!.loads, loads, step);
      }
    });
  }

  // Faults: a message that comes when reminders and checks are there already, or before
  // the import is safe; a start that does not wait for the user.
  it("the message comes before anything else of the plugin", async function () {
    const computer = await incomplete(MANY);
    let imported: number | undefined;
    let seen: unknown;
    let started = false;
    computer.onImportStep = async (step) => {
      if (step === "before-receipt") imported = opened;
    };
    prompts.onAlert = () => {
      const receipt = Cc["@mozilla.org/file/local;1"].createInstance(
        Ci.nsIFile,
      );
      receipt.initWithPath(computer.receipt);
      seen = { receipt: receipt.exists(), opened, started };
    };
    await computer.start(async () => void (started = true));
    assert.isTrue(started);
    assert.isAbove(imported!, 0, "the import has opened its store");
    assert.isAbove(opened, imported!, "and the plugin opens it afterwards");
    assert.deepEqual(seen, {
      receipt: true,
      opened: imported,
      started: false,
    });
    assertTold(computer, MANY);
  });

  // Faults: a message that counts as read although nobody saw it; a plugin that runs and
  // checks, so that the old reminders are gone before anybody was told.
  it("a message that cannot be shown ends the start, and the next one shows it", async function () {
    const computer = await incomplete(MANY);
    let imported: number | undefined;
    let tries = 0;
    computer.onImportStep = async (step) => {
      assert.notEqual(step, "before-note", "nobody has read it");
      if (step === "before-receipt") imported = opened;
    };
    prompts.onAlert = () => {
      tries++;
      throw new Error("There is no window.");
    };
    const start = async () => {
      let ran = false;
      const result = await computer.start(async () => void (ran = true));
      assert.isFalse(ran);
      assert.isUndefined(trackerRuntime(), "nothing runs");
      assert.equal(result, "left-out-not-shown");
    };
    await start();
    assert.equal(opened, imported, "the store is not opened");
    await computer.assertWritesNothing(start);
    assert.equal(opened, imported, "nor at the next start");
    assert.equal(tries, 2, "one try at each");
    assert.isEmpty(prompts.questions);
    await computer.assertImported(MANY.expected, MANY.leftOut, false);

    prompts.onAlert = undefined;
    computer.onImportStep = undefined;
    assert.equal(await computer.start(), "running");
    assertTold(computer, MANY);
    assert.equal(computer.loads, 1);
    await computer.assertImported(MANY.expected, MANY.leftOut);
  });

  // Faults: the name of a text in place of the text, which counts as read; a look at the
  // first line only.
  it("a line of the message that Zotero does not find ends the start, and the next one shows all of it", async function () {
    const computer = await incomplete(EVERY);
    let killed: Computer | undefined;
    computer.onImportStep = async (step) => {
      if (step === "before-receipt") killed = await computer.killedNow();
    };
    await computer.start();
    killed!.messages = [];
    let tries = 0;
    prompts.onAlert = () => void tries++;
    for (const name of [
      "rest",
      "not-found",
      "not-confirmed",
      "no-item",
      "other-work",
      "new-beginning",
      "titles",
      "kept",
    ]) {
      loseLine(name);
      await assertNotShown(killed!, name);
      await killed!.assertWritesNothing(() => assertNotShown(killed!, name));
    }
    assert.equal(tries, 0, "no window opens");
    await killed!.assertImported(EVERY.expected, EVERY.leftOut, false);

    await speak("en-US");
    assert.equal(await killed!.start(), "running");
    assertTold(killed!, EVERY);
    assert.equal(killed!.loads, 0);
    await killed!.assertImported(EVERY.expected, EVERY.leftOut);
  });

  // Fault: a note that fails and takes the plugin with it, although the user was told.
  it("a note that cannot be made: the plugin runs, and the message comes once more", async function () {
    const computer = await incomplete(CONFLICT);
    computer.onImportStep = async (step) => {
      if (step === "before-note") throw new Error("The disk is full.");
    };
    assert.equal(await computer.start(), "running");
    assertTold(computer, CONFLICT);
    await computer.assertImported(CONFLICT.expected, CONFLICT.leftOut, false);
    computer.onImportStep = undefined;
    assert.equal(await computer.start(), "running");
    assertTold(computer, CONFLICT);
    await computer.assertImported(CONFLICT.expected, CONFLICT.leftOut);
  });

  // Faults: a list that nobody hears of, because the receipt that has it is damaged; a
  // second import; a message that names a file which cannot be read.
  it("a receipt that is cut before the user was told: the message, with the file in the store's folder", async function () {
    const computer = await incomplete(MANY);
    let killed: Computer | undefined;
    computer.onImportStep = async (step) => {
      if (step === "before-note") killed = await computer.killedNow();
    };
    await computer.start();
    killed!.messages = [];
    const receipt = await IOUtils.readUTF8(killed!.receipt);
    await IOUtils.writeUTF8(killed!.receipt, receipt.slice(0, -9));
    assert.equal(await killed!.start(), "running");
    assert.equal(killed!.loads, 0);
    const inStore = PathUtils.join(killed!.env.directory, "import.json");
    assertTold(killed!, MANY, "en-US", inStore);
    await killed!.assertImported(MANY.expected, MANY.leftOut);
    assert.equal(await killed!.start(), "running");
    assert.isEmpty(killed!.messages, "not told again");
  });

  // Faults: a plugin that runs and checks without a word, although the user may not have
  // been told; a line that is shown when the store is open already; a line that is noted, so
  // that the list is never told; the name of the text in place of it.
  for (const [recordIs, language] of [
    ["is missing", "en-US"],
    ["is cut", "zh-CN"],
    ["cannot be read, nor can the receipt", "en-US"],
  ] as const)
    it(`a receipt that is cut before the user was told, and the record in the store's folder ${recordIs}: one line at each start, until a record can be read`, async function () {
      const first = await incomplete(MANY);
      let killed: Computer | undefined;
      first.onImportStep = async (step) => {
        if (step === "before-note") killed = await first.killedNow();
      };
      await first.start();
      const computer = killed!;
      computer.messages = [];
      const record = PathUtils.join(computer.env.directory, "import.json");
      const whole = await IOUtils.readUTF8(computer.receipt);
      const reads = recordIs === "cannot be read, nor can the receipt";
      if (!reads) await IOUtils.writeUTF8(computer.receipt, whole.slice(0, -9));
      if (recordIs === "is missing") await IOUtils.remove(record);
      if (recordIs === "is cut")
        await IOUtils.writeUTF8(record, whole.slice(0, -9));
      const unread = <T>(action: () => Promise<T>): Promise<T> =>
        reads
          ? whileUnreadable(record, () =>
              whileUnreadable(computer.receipt, action),
            )
          : action();

      prompts.onAlert = () => {
        throw new Error("There is no window.");
      };
      await computer.assertWritesNothing(() =>
        unread(() => assertNotShown(computer, "no window")),
      );
      let tries = 0;
      prompts.onAlert = () => void tries++;
      loseLine("unknown");
      await computer.assertWritesNothing(() =>
        unread(() => assertNotShown(computer, "no text")),
      );
      assert.equal(tries, 0, "no window opens");

      await speak(language);
      const recordsNow = async () => [
        await IOUtils.readUTF8(computer.receipt),
        (await IOUtils.exists(record)) && (await IOUtils.readUTF8(record)),
      ];
      const records = await recordsNow();
      for (const start of ["this start", "the next one"]) {
        const before = opened;
        let atMessage: number | undefined;
        prompts.onAlert = () => void (atMessage = opened);
        assert.equal(await unread(() => computer.start()), "running", start);
        assert.equal(atMessage, before, `${start}: before the store is opened`);
        assert.isAbove(opened, before, `${start}: the store is opened then`);
        assert.deepEqual(
          computer.messages!.map((text) => text.replace(/[\u2068\u2069]/g, "")),
          [WORDS[language].unknown(computer.folder)],
          start,
        );
        computer.messages = [];
        assert.deepEqual(await recordsNow(), records, `${start}: no note`);
      }
      assert.equal(computer.loads, 0, "no second import");
      assert.isEmpty(prompts.questions);
      await computer.assertOldFiles();

      await IOUtils.writeUTF8(computer.receipt, whole);
      assert.equal(await computer.start(), "running");
      assertTold(computer, MANY, language);
      await IOUtils.writeUTF8(record, whole);
      await computer.assertImported(MANY.expected, MANY.leftOut);
      assert.equal(await computer.start(), "running");
      assert.isEmpty(computer.messages, "not told again");
    });

  it("a receipt that is cut where nothing was left out: no message, and no second import", async function () {
    const computer = await Computer.with(await stateOf("synced"));
    await computer.start();
    await IOUtils.writeUTF8(computer.receipt, "{");
    assert.equal(await computer.start(), "running");
    assert.equal(computer.loads, 1);
    assert.isEmpty(prompts.questions);
    assert.equal(await IOUtils.readUTF8(computer.receipt), "{");
  });

  it("Zotero ends during the import: the message comes at the next start", async function () {
    const computer = await incomplete(MANY);
    computer.onImportStep = async (step) => {
      // Not awaited: the end waits for this start.
      if (step === "before-receipt") void stopTrackerRuntime();
    };
    assert.equal(await computer.start(), "stopping");
    assert.isEmpty(computer.messages!);
    await computer.assertImported(MANY.expected, MANY.leftOut, false);
    computer.onImportStep = undefined;
    assert.equal(await computer.start(), "running");
    assertTold(computer, MANY);
  });

  // With the lookup of the DOI: trackerStore/runtimeLeftOut.test.ts.
  it("the next check of a paper with two works is its first, and reminds of nothing", async function () {
    const computer = await incomplete(CONFLICT);
    const paper = `${SIGNED_IN}/items/${Q}`;
    const shown = await computer.start(async (runtime) => {
      const check = (...works: number[]) => {
        computer.env.time += 1000;
        return runtime.recordCheck({
          paper,
          seed: W(18),
          at: iso(computer.env.time),
          totalCount: works.length,
          complete: true,
          works: works.map((work) => ({ id: W(work) })),
        });
      };
      const unread = () => {
        const read = runtime.projection.summary(paper);
        return read.kind === "value" ? read.value?.unreadCount : read.kind;
      };
      assert.isTrue((await check(1801, 1802)).baselineCreated);
      assert.equal(unread(), 0);
      assert.deepEqual((await check(1801, 1802, 1803)).newWorks, [W(1803)]);
      assert.equal(unread(), 1);
    });
    assert.equal(shown, "running");
  });

  /** One message about these papers, with its whole text. Which five titles it names is not
   * fixed. */
  const assertToldOfTwoLists = (
    computer: Computer,
    { two, items }: Pick<SignedOut, "two" | "items">,
    language: Language = "en-US",
  ): void => {
    assert.lengthOf(computer.messages!, 1, "one message");
    const [rest, kept, titles, ...others] = computer
      .messages![0].replace(/[\u2068\u2069]/g, "")
      .split("\n\n");
    computer.messages = [];
    const words = TWO_LISTS[language];
    assert.equal(rest, words.rest(two.length));
    assert.equal(kept, words.kept);
    assert.isTrue(titles?.startsWith(words.titles), titles);
    const named = titles.slice(words.titles.length).split("; ");
    assert.lengthOf(named, Math.min(5, items.length));
    assert.lengthOf(new Set(named), named.length);
    assert.includeMembers(items.map(inZotero), named);
    assert.isEmpty(others);
  };

  const heldBy = async ({ env }: Computer): Promise<RecordBatch> => {
    const store = await openStore(env, { expectExisting: true });
    try {
      await assertCounts(store);
      return await recordsOf(store);
    } finally {
      await store.close();
    }
  };

  /** The rows of before, when `two` have two lists: these stay, and the monitoring of the
   * local one, where it is the newer one, holds for the account's list too. Whatever else
   * is under the local path is there already, or is the same under the other one. */
  const signedInAfter = (
    { papers, relationships, ...rest }: RecordBatch,
    two: string[],
  ): RecordBatch => {
    const [here, there] = [SIGNED_OUT, SIGNED_IN].map((library) =>
      two.map((key) => `${library}/items/${key}`),
    );
    const stays = (path: string) =>
      !path.startsWith(SIGNED_OUT) || here.includes(path);
    return normalized({
      ...rest,
      papers: papers!
        .filter(({ path }) => stays(path))
        .map((row) => {
          const local = papers!.find(
            ({ path }) => path === here[there.indexOf(row.path)],
          )?.monitored;
          const newer =
            local &&
            local.stamp.sequence > (row.monitored?.stamp.sequence ?? 0);
          return newer ? { ...row, monitored: local } : row;
        }),
      relationships: relationships!.filter(({ paper }) => stays(paper)),
    });
  };

  /** The items get these DOIs in Zotero, by their keys. */
  const giveDois = async (dois: [key: string, doi: string][]) => {
    for (const [key, doi] of dois) {
      const item = Zotero.Items.getByLibraryAndKey(1, key);
      if (!item) continue;
      item.setField("DOI", `10.5555/made-up.${doi}`);
      await item.saveTx();
    }
  };

  /** What the plugin has as the list of a paper of the user's library, and what the
   * Citation Center goes by to list it: nothing for a paper that has no item. */
  const shownOf = async (runtime: TrackerRuntime, key: string) => {
    const path = `${SIGNED_IN}/items/${key}`;
    const item = Zotero.Items.getByLibraryAndKey(1, key);
    const summary = runtime.projection.summary(path);
    const cards = await runtime.citations(path);
    assert.equal(summary.kind, "value");
    assert.equal(cards.kind, "value");
    if (summary.kind !== "value" || cards.kind !== "value") return undefined;
    return {
      monitored: summary.value?.monitored,
      seed: summary.value?.seed,
      works: cards.value.map(({ work }) => work).sort(),
      center: item ? getCitationAvailability(item) : undefined,
    };
  };

  for (const state of BEFORE_SIGN_IN) {
    const { name, two, imported, leftOut, said, items } = state;
    for (const language of ["en-US", "zh-CN"] as const)
      // Faults: a start that ends at this sign-in, as in 0.22.0 and 0.23.0; a list or a
      // decision that is dropped; a list under the other paper; a paper beside them that
      // is not as before; a message at each start, or in no language that the user reads.
      it(`two lists, "${name}" taken over before the sign-in: it runs with the account's lists, and tells it once (${language})`, async function () {
        const computer = await incomplete({
          name,
          what: "",
          expected: imported,
          leftOut,
          said,
          items,
          user: false,
        });
        assert.equal(await computer.start(), "running");
        if (said.length) assertTold(computer, state);
        else assert.isEmpty(computer.messages!);
        await computer.assertImported(imported, leftOut);
        const before = await heldBy(computer);

        // As each paper has it whose DOI in Zotero is the one of the account's list.
        const there = name === "many" ? Y_THERE : [Q_THERE];
        await giveDois(
          there.map(({ path, found }) => [path.split("/").at(-1)!, found![0]]),
        );
        signedIn = true;
        await speak(language);
        const log = watchForSecrets();
        const lists: Record<string, unknown> = {};
        const read = async (runtime: TrackerRuntime) => {
          for (const key of two) lists[key] = await shownOf(runtime, key);
        };
        try {
          assert.equal(await computer.start(read), "running");
          assertToldOfTwoLists(computer, state, language);
          const lines = log.errors();
          for (const key of two) {
            const works = imported.papers
              .filter(({ path }) => path.endsWith(key))
              .map(({ found, checked }) => W(checked ?? found![1]));
            assert.lengthOf(works, 2);
            const named = lines.some(
              (line) =>
                line.includes(`${SIGNED_IN}/items/${key}`) &&
                works.every((work) => line.includes(work)) &&
                two.every((one) => one === key || !line.includes(one)),
            );
            assert.isTrue(named, `${key}: the console`);
          }
        } finally {
          log.end();
        }
        const expected = Object.fromEntries(
          there.map((paper) => {
            const key = paper.path.split("/").at(-1)!;
            const monitored = !!paper.monitored || key === "PAPERY66";
            const [doi, work] = paper.found!;
            return [
              key,
              {
                monitored,
                seed: W(work),
                works: paper.known!.map(W),
                center: items.includes(key)
                  ? {
                      kind: "available",
                      doi: `10.5555/made-up.${doi}`,
                      seedOpenAlexId: W(work),
                    }
                  : undefined,
              },
            ];
          }),
        );
        assert.deepEqual(lists, expected, "what the plugin shows");
        const after = signedInAfter(before, two);
        assertSame(await heldBy(computer), after, "every row");

        assert.equal(await computer.start(read), "running", "the next start");
        assert.isEmpty(computer.messages!, "told once");
        assert.deepEqual(lists, expected, "and what it shows");
        assertSame(await heldBy(computer), after, "every row after it");
        await computer.assertOldFiles();
      });
  }

  // The DOI of Q was corrected in the Zotero of this computer, which found the work 18 for
  // it. A Zotero that has the DOI of the account's list is the other case.
  for (const [what, doi, listed] of [
    ["the corrected DOI of the local list", "q-corrected", false],
    ["the DOI of the account's list", "q", true],
  ] as const)
    // Faults: citations of the one work that are shown or recorded for the other; a list
    // that goes because the paper cannot be shown; a paper that the window lacks although
    // nothing speaks against it.
    it(`two lists, and the item has ${what}: the Citation Center ${listed ? "lists the paper with the account's citations" : "does not list it, and a check with the other work is refused"}`, async function () {
      const computer = await incomplete({ ...CONFLICT, user: false });
      await giveDois([[Q, doi]]);
      const item = Zotero.Items.getByLibraryAndKey(1, Q) as Zotero.Item;
      await computer.start();
      const before = await heldBy(computer);
      signedIn = true;
      const after = signedInAfter(before, [Q]);
      const full = `10.5555/made-up.${doi}`;
      for (const start of ["the start", "the next start"]) {
        const result = await computer.start(async (runtime) => {
          assert.deepEqual(
            await shownOf(runtime, Q),
            {
              monitored: true,
              seed: W(17),
              works: [W(1701)],
              center: listed
                ? { kind: "available", doi: full, seedOpenAlexId: W(17) }
                : { kind: "unverified", doi: full },
            },
            start,
          );

          const asked: string[] = [];
          const check = () =>
            resolveItemOpenAlexIdentity(item, {
              lookup: async (value) => {
                asked.push(value);
                return { id: W(18), cited_by_count: 1 };
              },
            });
          if (listed)
            assert.deepEqual(await check(), {
              doi: full,
              seedOpenAlexId: W(17),
            });
          else
            assert.include(
              String(await assertRejects(check)),
              "Citation item binding changed",
            );
          assert.deepEqual(asked, listed ? [] : [full], start);

          const window = await openCenter(item, showCitationCenter);
          try {
            const { document } = window;
            const has = (selector: string) =>
              document.querySelector(selector) !== null;
            const row = `#citation-center-paper-list [data-citation-center-paper-key="1:${Q}"]`;
            const card = (work: number) =>
              `[data-citation-result-entry-id$="/${W(work)}"]`;
            if (listed)
              await until(
                () => has(row) && has(card(1701)),
                "the paper and its citation",
              );
            else
              await until(
                () => has("#citation-center-paper-list"),
                "the list of papers",
              );
            await whenUnreadViewSettled(window, "center-sidebar");
            await whenUnreadViewSettled(window, "center-detail");
            assert.equal(has(row), listed, `${start}: the paper`);
            assert.equal(has(card(1701)), listed, `${start}: its citation`);
            assert.isFalse(has(card(1801)), `${start}: of the other work`);
          } finally {
            disposeCitationCenter();
          }
        });
        assert.equal(result, "running", start);
        assertSame(await heldBy(computer), after, `${start}: every row`);
      }
      assertToldOfTwoLists(computer, { two: [Q], items: [Q] });
    });

  // Fault: a rule of the import alone: here the second list comes after it, with a check on
  // this computer. The files are those before the last write of 0.21.0, which had found the
  // paper and not its citations yet.
  it("two lists, one of a check after the import and before the sign-in: it runs, and nothing is dropped", async function () {
    const computer = await incomplete({
      ...CONFLICT,
      user: false,
      edit: oneBefore,
    });
    await giveDois([[Q, "q"]]);
    assert.equal(await computer.start(), "running");
    const imported = { collections: [], papers: [Q_THERE, Q_FOUND_HERE] };
    await computer.assertImported(imported);
    const path = `${SIGNED_OUT}/items/${Q}`;
    computer.env.time = Date.parse(day(31));
    await computer.start(async (runtime) => {
      await runtime.write({ papers: [{ path, monitored: true }] });
      for (const works of [[1801], [1801, 1802]]) {
        computer.env.time += 60_000;
        await runtime.recordCheck({
          paper: path,
          seed: W(18),
          at: iso(computer.env.time),
          totalCount: works.length,
          complete: true,
          works: works.map((work) => ({ id: W(work) })),
        });
      }
    });
    assert.isEmpty(computer.messages!);
    const before = await heldBy(computer);
    const local = before.papers!.find((row) => row.path === path)!;
    assert.equal(local.seed, W(18), "the second list");

    signedIn = true;
    let shown: Awaited<ReturnType<typeof shownOf>>;
    for (const again of [false, true]) {
      const result = await computer.start(async (runtime) => {
        shown = await shownOf(runtime, Q);
      });
      assert.equal(result, "running");
      assert.deepEqual(shown, {
        monitored: true,
        seed: W(17),
        works: [W(1701)],
        center: {
          kind: "available",
          doi: "10.5555/made-up.q",
          seedOpenAlexId: W(17),
        },
      });
      if (again) assert.isEmpty(computer.messages!, "told once");
      else assertToldOfTwoLists(computer, { two: [Q], items: [Q] });
      const held = await heldBy(computer);
      assertSame(held, signedInAfter(before, [Q]), "every row");
      const there = held.papers!.find((row) => row.path.startsWith(SIGNED_IN))!;
      assertSame(there.monitored, local.monitored, "the decision made here");
    }
  });

  for (const name of ["rest", "kept", "titles"])
    // Faults: the name of a text in place of the text, which counts as read; a start that
    // ends because of it, although nothing is lost; one that says nothing of it, so that
    // nobody can find out why there was no message.
    it(`two lists, and Zotero does not find the line "${name}" of the message: it is logged, the plugin runs, and the next start tells all of it`, async function () {
      const computer = await incomplete({ ...CONFLICT, user: false });
      await computer.start();
      signedIn = true;
      let tries = 0;
      prompts.onAlert = () => void tries++;
      const log = watchForSecrets();
      try {
        for (const start of ["the first start", "the second one"]) {
          loseLine(name, "two-lists");
          log.errors();
          assert.equal(await computer.start(), "running", start);
          assert.isTrue(
            log
              .errors()
              .some((line) => line.includes(`tracker-store-two-lists-${name}`)),
            `${start}: the error console`,
          );
          assert.isEmpty(computer.messages!, start);
          assert.isFalse(
            Services.prefs.prefHasUserValue(TOLD),
            `${start}: nothing is noted`,
          );
        }
      } finally {
        log.end();
      }
      assert.equal(tries, 0, "no window opens");
      await speak("en-US");
      assert.equal(await computer.start(), "running");
      assertToldOfTwoLists(computer, BEFORE_SIGN_IN[0]);
      assert.equal(await computer.start(), "running");
      assert.isEmpty(computer.messages!, "told once");
    });

  // Fault: a paper that is given up because its item was erased, although the document
  // names the group. In the personal library no case here has the item of a record.
  it("everything of a group was erased, and the synchronized document has it: the same decisions, no message", async function () {
    const computer = await incomplete({
      name: "synced",
      erased: [...GROUP_HAS.items!, ...GROUP_HAS.collections!],
    } as unknown as Incomplete);
    computer.messages = undefined;
    assert.equal(await computer.start(), "running");
    await computer.assertImported(SYNCED);
  });

  // Each key stands in one place only, because the states of 0.21.0 have most papers in
  // two or three. Faults: a place that is not looked at; an item in the trash that counts
  // as gone; a paper that is taken for there because a collection has its key; a look for
  // what the import does not ask about.
  for (const firstFormat of [false, true])
    it(`the keys that Zotero does not have in a group are read from each place${firstFormat ? ", with histories in the first format" : ""}`, async function () {
      const [trashed] = await makeObjects(2, { items: ["GRPPTRS2"] });
      made.push(trashed);
      trashed.deleted = true;
      await trashed.saveTx();
      const seen = { start: day(1), check: day(2), read: ["W1"], unread: [] };
      const at = { libraryID: 2, addedAt: day(1) };
      const history = (libraryID: number, key: string, seed: string) => ({
        ...{ libraryID, key, seed, ...seen },
        count: 1,
      });
      const old = await OldGeneration.create(
        oldState({
          firstFormat,
          papers: [
            { ...at, key: "GRPPAPA2" },
            { ...at, key: "GRPPTRS2" },
            { ...at, key: "GRPPLST2" },
            { ...at, key: "GRPPTWC2" },
            { ...at, key: "SHELFCC4" },
            { ...at, libraryID: 1, key: "PAPERZZ9" },
            { ...at, libraryID: 9, key: "GRPPZZZ9" },
          ],
          collections: [
            { ...at, key: "SHELFCC4" },
            { ...at, key: "SHELFLS2" },
            { ...at, key: "GRPPAPA2" },
            { ...at, libraryID: 1, key: "SHELFZZ9" },
          ],
          histories: [
            history(2, "GRPPAPB3", "W1001"),
            history(2, "GRPPHST2", "W1002"),
            history(2, "GRPPTWC2", "W1003"),
            history(1, "PAPERYY9", "W1004"),
          ],
          coverage: [
            ["GRPPAPB3", "W1001"],
            ["GRPPCVR2", "W1005"],
          ].map(([key, work]) => ({
            libraryID: 2,
            key,
            ...supported(`10.5555/${key}`, work, day(2)),
          })),
        }),
      );
      try {
        const { notInZotero } = await loadTrackerLegacyState(
          old.root,
          old.worker,
        );
        assert.sameMembers(notInZotero.items, [
          "2:GRPPLST2",
          "2:GRPPTWC2",
          "2:SHELFCC4",
          "2:GRPPHST2",
          "2:GRPPCVR2",
        ]);
        assert.sameMembers(notInZotero.collections, [
          "2:SHELFLS2",
          "2:GRPPAPA2",
        ]);
      } finally {
        old.end();
      }
    });

  /** As Zotero starts, it knows the keys of all items and has the collections of all
   * groups, and loads the items of a group later. */
  const notLoadedYet = async (libraryID: number, { items = [] }: Group) => {
    const library = Zotero.Libraries.get(libraryID) as Zotero.Library;
    const loads = library as unknown as Record<
      "_dataLoaded" | "_dataLoadedDeferreds",
      Record<string, unknown>
    >;
    const { unload } = Zotero.Items as unknown as { unload(id: number): void };
    const idOf = (key: string) =>
      Zotero.Items.getIDFromLibraryAndKey(libraryID, key) as number;
    for (const key of items) unload.call(Zotero.Items, idOf(key));
    await Zotero.Items.init();
    delete loads._dataLoaded.item;
    delete loads._dataLoadedDeferreds.item;
    /** The items that are loaded now, and whether Zotero has loaded the whole library. */
    return () => {
      const ids = new Set(Zotero.Items.getLoaded().map(({ id }) => id));
      return {
        library: Boolean(library.getDataLoaded("item")),
        items: items.filter((key) => ids.has(idOf(key))),
      };
    };
  };

  // Faults: an item that is asked for in a way that throws before that load; a load of the
  // whole group at the start of the plugin.
  it("a group whose items Zotero has not loaded yet, as after its own start: nothing of it is left out", async function () {
    const state: Incomplete = {
      name: "number-reused",
      what: "a group whose items are not loaded",
      ...NUMBER_REUSED,
      groups: { 8: NEXT },
    };
    const computer = await incomplete(state);
    const loadedOf = await notLoadedYet(8, NEXT);
    let loaded: unknown;
    computer.onImportStep = async (step) => {
      if (step === "before-compare") loaded = loadedOf();
    };
    assert.equal(await computer.start(), "running");
    assert.deepEqual(
      loaded,
      { library: false, items: [] },
      "the import loads nothing for its look",
    );
    assertTold(computer, state);
    await computer.assertImported(state.expected, state.leftOut);
  });

  // Faults: an item that is asked for before it is loaded, and has no title then; a load
  // of the whole group for the titles of two papers.
  it("the titles of papers that Zotero has not loaded yet, as after its own start: all are there, and only these papers are loaded", async function () {
    const computer = await incomplete(WITH_TITLES);
    const loadedOf = await notLoadedYet(7, JOINED_AGAIN);
    assert.deepEqual(loadedOf(), { library: false, items: [] });
    let loaded: unknown;
    computer.onImportStep = async (step) => {
      if (step === "before-rename") loaded = loadedOf();
    };
    assert.equal(await computer.start(), "running");
    await computer.assertImported(WITH_TITLES.expected, WITH_TITLES.leftOut);
    assertTold(computer, WITH_TITLES);
    assert.deepEqual(loaded, { library: false, items: OF_SETTING.items });
  });

  // The failure is made by hand: no file or database gives it here at will. That the paper
  // is loaded through `Zotero.Items.getAsync`, as `getByLibraryAndKeyAsync` does, is a
  // constraint of this test and not of the design: other code needs another failure here.
  // Faults: an import that ends with it; the other title, which is lost with this one.
  it("a paper that Zotero cannot load: its entry has no title, and all else is there", async function () {
    const computer = await incomplete(WITH_TITLES);
    await notLoadedYet(7, JOINED_AGAIN);
    const failing = Zotero.Items.getIDFromLibraryAndKey(7, "GRPPAPM5");
    const items = Zotero.Items as unknown as {
      getAsync(ids: number | number[], options?: object): Promise<unknown>;
    };
    const { getAsync } = items;
    let failed = 0;
    items.getAsync = async (ids, options) => {
      if ([ids].flat().includes(failing as number)) {
        failed++;
        throw new Error("The item cannot be loaded.");
      }
      return getAsync.call(Zotero.Items, ids, options);
    };
    try {
      assert.equal(await computer.start(), "running");
    } finally {
      items.getAsync = getAsync;
    }
    assert.isAbove(failed, 0, "the import asks for the paper");
    const state = {
      ...WITH_TITLES,
      leftOut: WITH_TITLES.leftOut.map(({ title, ...entry }) =>
        title && !entry.key.endsWith("GRPPAPM5") ? { ...entry, title } : entry,
      ),
    };
    assert.isEmpty(prompts.questions, "no question");
    await computer.assertImported(state.expected, state.leftOut);
    assertTold(computer, state);
  });

  // Fault: a look at the items that fails, and all of a group counts as gone.
  it("Zotero cannot say what a group has: asks, and Cancel changes nothing", async function () {
    const computer = await Computer.with(await stateOf("local"));
    const { getIDFromLibraryAndKey: look } = Zotero.Items;
    Zotero.Items.getIDFromLibraryAndKey = (libraryID, key) => {
      if (libraryID === 2) throw new Error("The items are not loaded.");
      return look.call(Zotero.Items, libraryID, key);
    };
    try {
      await cancelTwice(computer, "The items are not loaded.");
    } finally {
      Zotero.Items.getIDFromLibraryAndKey = look;
    }
  });

  it("a backup of a group that is gone, after 0.21.0 was through with the setting: no message", async function () {
    const computer = await Computer.with(await stateOf("setting-gone"));
    assert.equal(await computer.start(), "running");
    await computer.assertImported(NOT_MERGED);
  });

  // Fault: what the setting of the personal library says is lost, because the group's
  // part can be listed.
  it("the setting of 0.11.0 of a group that is gone and of a library that is there: asks for the old version", async function () {
    const computer = await Computer.with(await stateOf("setting-gone"));
    const { syncedSettings } = await heldWith("setting-left");
    await giveZotero({
      settingDone: null,
      preferences: {},
      syncedSettings: syncedSettings.filter(({ libraryID }) => libraryID === 1),
    });
    await cancelTwice(computer, "recovery-pending");
  });

  // Fault: decisions that nobody can read any more go without a word.
  it("a damaged backup of the setting of 0.11.0: asks, and Cancel changes nothing", async function () {
    const files = await stateOf("setting-gone");
    files.set(OF_LEFT_GROUP, files.get(OF_LEFT_GROUP)!.slice(0, -9));
    const computer = await Computer.with(files);
    Zotero.Prefs.clear(DONE, true);
    await cancelTwice(computer, "invalid-state");
  });

  // Fault: a backup that cannot be read, passed over like one that was never written.
  it("a backup of the setting of 0.11.0 that is no text: asks, and Cancel changes nothing", async function () {
    const files = await stateOf("setting-gone");
    files.set(OF_LEFT_GROUP, new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]));
    const computer = await Computer.with(files);
    Zotero.Prefs.clear(DONE, true);
    await cancelTwice(computer);
  });

  // The files are put together by hand from those of a start that was killed a moment
  // later. Faults: a folder without its file that ends the import; a rest of a file that
  // is read; a whole backup that is passed over with the other one.
  for (const [what, rest] of [
    ["an empty folder", undefined],
    ["only an unfinished file", "source.json.tmp"],
  ] as const) {
    const unfinished = async (name: string, path: string) => {
      const files = await stateOf(name);
      const text = files.get(path)!;
      files.delete(path);
      if (rest)
        files.set(
          path.replace(/source\.json$/, rest),
          text.slice(0, text.length / 2),
        );
      return files;
    };
    const makeFolder = (computer: Computer, path: string) =>
      IOUtils.makeDirectory(
        PathUtils.join(computer.folder, ...path.split("/").slice(0, -1)),
        { createAncestors: true },
      );

    it(`0.21.0 was killed before its backup of the setting was there (${what}): imported as without it`, async function () {
      const computer = await Computer.with(
        await unfinished("setting-gone", OF_LEFT_GROUP),
      );
      await makeFolder(computer, OF_LEFT_GROUP);
      Zotero.Prefs.clear(DONE, true);
      assert.equal(await computer.start(), "running");
      await computer.assertImported(NOT_MERGED);
    });

    it(`the same beside a whole backup (${what}): the decisions of that one are listed`, async function () {
      const files = await unfinished("setting-left", OF_TWO_LIBRARIES);
      const whole = await stateOf("setting-gone");
      files.set(OF_LEFT_GROUP, whole.get(OF_LEFT_GROUP)!);
      const state = {
        said: [["not-confirmed", 2, 1]],
        leftOut: OF_BACKUP.map((entry) => notConfirmed(...entry)),
      } satisfies Pick<Incomplete, "said" | "leftOut">;
      const computer = await Computer.with(files);
      await makeFolder(computer, OF_TWO_LIBRARIES);
      computer.messages = [];
      Zotero.Prefs.clear(DONE, true);
      assert.equal(await computer.start(), "running");
      assertTold(computer, state);
      await computer.assertImported(NOT_MERGED, state.leftOut);
    });

    it(`the same while the libraries still have the setting (${what}): asks for the old version`, async function () {
      const computer = await Computer.with(
        await unfinished("setting-left", OF_TWO_LIBRARIES),
      );
      await makeFolder(computer, OF_TWO_LIBRARIES);
      await giveZotero(await heldWith("setting-left"));
      await cancelTwice(computer, "recovery-pending");
    });
  }

  // Fault: a backup that is read as it stands, and says something else than 0.21.0 wrote.
  it("a backup of the setting of 0.11.0 with one key changed, whole otherwise: asks, and Cancel changes nothing", async function () {
    const files = await stateOf("setting-gone");
    const text = textOf(files.get(OF_LEFT_GROUP)!);
    const changed = text.replaceAll("GRPPAPM5", "GRPPAPM6");
    assert.notEqual(changed, text);
    files.set(OF_LEFT_GROUP, new TextEncoder().encode(changed));
    const computer = await Computer.with(files);
    Zotero.Prefs.clear(DONE, true);
    await cancelTwice(computer, "invalid-state");
  });

  // Fault: a Zotero that has not loaded its libraries, and all counts as gone.
  for (const [what, there] of [
    ["only a group", [2]],
    ["no library", []],
  ] as const)
    it(`Zotero names ${what}: asks, and Cancel changes nothing`, async function () {
      libraries = [...there];
      const computer = await Computer.with(await stateOf("synced"));
      await cancelTwice(computer, "unknown-library");
    });

  // Faults: a computer that counts as new; preferences that are cleared, or that are
  // taken over without the user knowing what became of the old version's start.
  for (const [name, what] of [
    [
      "no-folder",
      "preferences whose first start was refused before the folder",
    ],
    [
      "no-pointer",
      "a first start that was killed after its copy of the preferences",
    ],
  ] as const)
    it(`${what}: asks, and Cancel changes nothing`, async function () {
      const files = await stateOf(name);
      const computer = await Computer.with(files);
      await giveZotero(await heldWith(name));
      assert.equal(await IOUtils.exists(computer.folder), files.size > 0);
      await cancelTwice(computer, "The local state pointer is missing.");
      assert.equal(await IOUtils.exists(computer.folder), files.size > 0);
    });

  // Fault: decisions that only the setting of 0.11.0 holds are missing without a word,
  // because 0.21.0 was killed after it had copied the setting and before it merged it.
  for (const [what, libraries] of [
    ["the setting of 0.11.0", [1, 2]],
    ["the setting of 0.11.0 in a group only", [2]],
  ] as const)
    it(`${what}, not taken over yet: asks, and Cancel changes nothing`, async function () {
      const computer = await Computer.with(await stateOf("setting-left"));
      const held = await heldWith("setting-left");
      held.syncedSettings = held.syncedSettings.filter(({ libraryID }) =>
        (libraries as readonly number[]).includes(libraryID),
      );
      assert.lengthOf(held.syncedSettings, libraries.length);
      await giveZotero(held);
      await cancelTwice(computer, "recovery-pending");
    });

  // Fault: the missing folder is found first, and "Try Again" is offered, which cannot
  // help: only the old version takes the setting over.
  for (const name of ["no-folder", "no-pointer"])
    it(`the setting of 0.11.0 beside a state without a pointer (${name}): asks for the old version`, async function () {
      const computer = await Computer.with(await stateOf(name));
      const { syncedSettings } = await heldWith("setting-left");
      await giveZotero({ ...(await heldWith(name)), syncedSettings });
      await cancelTwice(computer, "recovery-pending");
    });

  // Zotero never sends this setting to its server, so an old version was on this computer.
  it("only the setting of 0.11.0, without a folder or a preference: asks, and Start Without ends it", async function () {
    const computer = await Computer.with(new Map());
    await giveZotero({ ...(await heldWith("setting-left")), preferences: {} });
    await cancelTwice(computer, "recovery-pending");
    answer = getString("tracker-store-import-without");
    assert.equal(await computer.start(), "running");
    const asked = prompts.questions.length;
    assert.equal(asked, 4, "the question, and whether it is meant");
    assert.equal(await computer.start(), "running");
    assert.lengthOf(prompts.questions, asked, "not asked again");
    await assertEmptyStore(computer);
  });

  // Fault: a question to everybody who installs the plugin for the first time.
  it("a new installation without anything old: no question", async function () {
    const computer = await Computer.with(new Map());
    const held = { settingDone: null, preferences: {}, syncedSettings: [] };
    await giveZotero(held);
    for (const _ of [1, 2]) assert.equal(await computer.start(), "running");
    assert.isEmpty(prompts.questions);
    assert.deepEqual(zoteroHolds(), held, "nothing is set in Zotero");
    await assertEmptyStore(computer);
  });

  const assertEmptyStore = async ({ env }: Computer) => {
    const store = await openStore(env, { expectExisting: true });
    assertSame(
      await recordsOf(store),
      normalized(rowsOf({ collections: [], papers: [] })),
      "an empty store",
    );
    await store.close();
  };

  // Fault: a refusal that no start of 0.21.0 can end, because it is through with the
  // setting and ignores one that is there later.
  it("a setting of 0.11.0 that 0.21.0 would ignore too: the rest is imported", async function () {
    const computer = await Computer.with(await stateOf("setting-left"));
    const held = { ...(await heldWith("setting-left")), settingDone: 1 };
    await giveZotero(held);
    assert.equal(await computer.start(), "running");
    assert.isEmpty(prompts.questions);
    assert.deepEqual(zoteroHolds(), held, "the setting stays");
    await computer.assertImported(NOT_MERGED);
  });

  // Fault: a setting that cannot be read counts as one that is not there.
  it("the setting of 0.11.0 cannot be read in one library: the user is told", async function () {
    const computer = await Computer.with(await stateOf("setting-left"));
    await giveZotero({
      settingDone: null,
      preferences: {},
      syncedSettings: [],
    });
    computer.messages = [];
    settingFails = true;
    await computer.start();
    assert.isNotEmpty(
      [...computer.messages, ...prompts.questions],
      "a question or a message",
    );
  });

  for (const { what, file, damage, reason } of [
    {
      what: "a file that was cut",
      file: "citation-state.json",
      damage: (bytes: Uint8Array) => bytes.slice(0, -7),
      reason:
        "Local state component 'citationState' has the wrong byte length.",
    },
    {
      // Another paper is monitored then, and all of it is valid: only the checksum
      // shows the change.
      what: "one changed byte",
      file: "monitored-papers.json",
      damage: (bytes: Uint8Array) => {
        const key = '"key":"PAPERAA2"';
        const at = new TextDecoder().decode(bytes).indexOf(key);
        assert.isAtLeast(at, 0, "the place in the file");
        const changed = bytes.slice();
        changed[at + key.length - 2]++;
        return changed;
      },
      reason:
        "Local state component 'monitoredPapers' failed SHA-256 verification.",
    },
  ])
    // Faults: a damaged state that is imported in part, or replaced by the one before.
    it(`${what}: asks, Cancel changes nothing, and the good file is imported later`, async function () {
      const files = await stateOf("synced");
      const name = current(files, file);
      const damaged = new Map(files).set(name, damage(files.get(name)!));
      const computer = await Computer.with(damaged);
      await cancelTwice(computer, reason);
      await computer.mend(files);
      assert.equal(await computer.start(), "running");
      await computer.assertImported(SYNCED);
    });
});
