/**
 * The two pure functions of the import: what `convertLegacyState` makes of an old
 * state, and whether `compareWithLegacyState` finds every loss. The contract is
 * `src/modules/trackerStore/legacyImportContract.ts`.
 */
import { assert } from "chai";
import type {
  PaperRecord,
  RecordBatch,
  RelationshipRecord,
} from "../src/modules/trackerStore/contract";
import { compareWithLegacyState } from "../src/modules/trackerStore/legacyComparison";
import { convertLegacyState } from "../src/modules/trackerStore/legacyConversion";
import {
  LegacyStateError,
  type ImportRefusal,
  type LeftOut,
  type LegacyState,
  type StoredState,
} from "../src/modules/trackerStore/legacyImportContract";
import {
  BOTH,
  COVERED_PAPER,
  DIFFERENT,
  EMPTY,
  ERASED_BUT_SYNCHRONIZED,
  GONE_COLLECTION,
  GONE_PAPER,
  GROUP_COLLECTION,
  GROUP_PAPER,
  LARGE_COUNT,
  LEFT_OUT_CASES,
  LOCAL_ONLY,
  NAMED_BY_DOCUMENT,
  NEW_PAPER,
  NUMBER_REUSED,
  OTHER_WORK,
  SETTING_BACKUPS,
  TITLE,
  TWO_ENTRIES,
  TWO_WORKS,
  WITH_LEFT_OUT,
  ZOTERO_TITLES,
  backupsOf,
  beforeUpgrade,
  dated,
  day,
  kept,
  largeExample,
  leftOutOf,
  notFound,
  onePathForTwo,
  pendingRecovery,
  rowsOf,
  storedOf,
  untitled,
  withoutLocalHistories,
  type Example,
} from "./legacyImportFixtures";
import {
  COLLECTION_B,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  assertSame,
  normalized,
} from "./trackerStoreFixtures";

/** `BOTH` with one component changed after it was validated. */
const damaged = (
  component: keyof LegacyState["payload"],
  change: (text: string) => string,
): LegacyState => {
  const payload = { ...BOTH.state.payload };
  payload[component] = change(payload[component]);
  assert.notEqual(payload[component], BOTH.state.payload[component]);
  return { ...BOTH.state, payload };
};

/** The first backup of `SETTING_BACKUPS`: its path and its text. */
const [BACKUP_PATH, BACKUP] = Object.entries(
  SETTING_BACKUPS.state.settingBackups!,
)[0];
const withBackups = (
  settingBackups: LegacyState["settingBackups"],
): LegacyState => ({ ...SETTING_BACKUPS.state, settingBackups });
/** One backup with this text, in the folder that it belongs in. */
const withBackup = (text: string) => withBackups(backupsOf(text));

/** Old states that must not be imported, each with one thing wrong in it. */
const REFUSED: Record<ImportRefusal, Record<string, () => LegacyState>> = {
  "invalid-state": {
    "a cut component": () => damaged("citationState", (text) => text.slice(1)),
    "a canonical chunk that lost an unread state": () =>
      damaged("syncCanonicalState", (text) =>
        text.replace('"value": false', '"value": true'),
      ),
    "two histories of one item, and another component that is cut": () => ({
      ...TWO_ENTRIES.state,
      payload: {
        ...TWO_ENTRIES.state.payload,
        citationCoverageState:
          TWO_ENTRIES.state.payload.citationCoverageState.slice(1),
      },
    }),
    "two histories of one item, one of them damaged": () => ({
      ...TWO_ENTRIES.state,
      payload: {
        ...TWO_ENTRIES.state.payload,
        citationState: TWO_ENTRIES.state.payload.citationState.replace(
          /"initializedAt":"[^"]*"/,
          '"initializedAt":"yesterday"',
        ),
      },
    }),
    "a backup of the older setting that is cut": () => withBackup("{"),
    "a backup of something else": () => withBackup("{}"),
    // Only the name of its folder shows that another paper was meant.
    "a backup with another item key": () =>
      withBackups({
        [BACKUP_PATH]: BACKUP.replaceAll("RRRR6666", "RRRR6667"),
      }),
    "a whole backup in the folder of another one": () =>
      withBackups({
        [Object.keys(backupsOf("something else"))[0]]: BACKUP,
      }),
  },
  "recovery-pending": {
    "a pending recovery": pendingRecovery,
    "histories in the first format beside a canonical state": beforeUpgrade,
    "no local histories beside a canonical state": withoutLocalHistories,
    "two histories of one item beside a canonical state": () => ({
      ...BOTH.state,
      payload: {
        ...BOTH.state.payload,
        citationState: TWO_ENTRIES.state.payload.citationState,
      },
    }),
  },
  "unknown-library": {
    "no library at all": () => ({ ...BOTH.state, libraries: {} }),
    "no library of the user": () => ({
      ...BOTH.state,
      libraries: { "5": "groups/42" },
    }),
    "no library of the user, and nothing to import": () => ({
      ...EMPTY.state,
      libraries: { "5": "groups/42" },
    }),
    "with the path of another one": onePathForTwo,
  },
};

type Rows = Required<RecordBatch>;

const REASONS = [
  "not-found",
  "not-confirmed",
  "no-item",
  "other-work",
] as const;

const paperIn = (rows: Rows, path: string): PaperRecord =>
  rows.papers.find((row) => row.path === path)!;
const relationshipIn = (
  rows: Rows,
  paper: string,
  work: string,
): RelationshipRecord =>
  rows.relationships.find((row) => row.paper === paper && row.work === work)!;
const cardsIn = (stored: StoredState, path: string) =>
  stored.cards.find((row) => row.paper === path)!;

/**
 * Stores that differ from `BOTH`, or from another example, in one thing, and the
 * object that the difference has to name. `rows` changes the rows, and what the
 * store shows follows from them; `views` changes only what it shows or counts.
 */
const DIFFERENCES: {
  name: string;
  names: RegExp;
  of?: Example;
  rows?: (rows: Rows) => void;
  views?: (stored: StoredState) => void;
}[] = [
  {
    name: "a missing quiet relationship",
    names: /AAAA1111|W1\b/,
    rows: (rows) => {
      const lost = relationshipIn(rows, PAPER_A, "W1");
      rows.relationships = rows.relationships.filter((row) => row !== lost);
    },
  },
  {
    name: "a missing paper of the canonical state alone",
    names: /MMMM3333/,
    rows: (rows) => {
      rows.papers = rows.papers.filter((row) => row.path !== GONE_PAPER);
      rows.relationships = rows.relationships.filter(
        (row) => row.paper !== GONE_PAPER,
      );
    },
  },
  // Each of the two sources alone holds a paper that is only monitored, and one
  // that only has a coverage.
  ...[BOTH, DIFFERENT].flatMap((of, index) =>
    [NEW_PAPER, COVERED_PAPER].map((path) => ({
      name: `a missing paper without a history, ${path} in example ${index + 1}`,
      names: new RegExp(path.slice(-8)),
      of,
      rows: (rows: Rows) => {
        rows.papers = rows.papers.filter((row) => row.path !== path);
      },
    })),
  ),
  {
    name: "an added relationship",
    names: /AAAA1111|W5\b/,
    rows: (rows) => {
      rows.relationships.push({
        paper: PAPER_A,
        work: "W5",
        firstSeen: day(1),
        alert: false,
      });
    },
  },
  {
    name: "a lost unread card",
    names: /AAAA1111|W3\b/,
    rows: (rows) => {
      relationshipIn(rows, PAPER_A, "W3").alert = false;
    },
  },
  {
    name: "an added unread card",
    names: /MMMM3333|W3\b/,
    rows: (rows) => {
      relationshipIn(rows, GONE_PAPER, "W3").alert = true;
    },
  },
  {
    name: "a changed first seen",
    names: /GGGG7777|W1\b/,
    rows: (rows) => {
      relationshipIn(rows, GROUP_PAPER, "W1").firstSeen = day(2);
    },
  },
  {
    name: "a changed seed",
    names: /GGGG7777/,
    rows: (rows) => {
      paperIn(rows, GROUP_PAPER).seed = "W9006";
    },
  },
  {
    name: "a changed start",
    names: /GGGG7777/,
    rows: (rows) => {
      paperIn(rows, GROUP_PAPER).startedAt = day(4);
    },
  },
  {
    name: "a changed check",
    names: /GGGG7777/,
    rows: (rows) => {
      paperIn(rows, GROUP_PAPER).lastCheck!.value.at = day(9);
    },
  },
  {
    name: "a lost check",
    names: /GGGG7777/,
    rows: (rows) => {
      delete paperIn(rows, GROUP_PAPER).lastCheck;
    },
  },
  {
    name: "a changed count",
    names: /AAAA1111/,
    rows: (rows) => {
      paperIn(rows, PAPER_A).lastCheck!.value.totalCount = 3;
    },
  },
  {
    name: "a changed coverage",
    names: /MMMM3333/,
    rows: (rows) => {
      paperIn(rows, GONE_PAPER).coverage!.value = notFound(
        "10.1000/gone",
        day(6),
        day(27),
      );
    },
  },
  {
    name: "a lost coverage",
    names: /GGGG7777/,
    rows: (rows) => {
      delete paperIn(rows, GROUP_PAPER).coverage;
    },
  },
  {
    name: "a changed flag of a paper",
    names: /GGGG7777/,
    rows: (rows) => {
      paperIn(rows, GROUP_PAPER).monitored!.value = false;
    },
  },
  {
    name: "a lost false flag of a paper",
    names: /MMMM3333/,
    rows: (rows) => {
      delete paperIn(rows, GONE_PAPER).monitored;
    },
  },
  {
    name: "a changed flag of a collection",
    names: /NNNN4444/,
    rows: (rows) => {
      const changed = rows.collections.find(
        (row) => row.path === GONE_COLLECTION,
      );
      changed!.monitored.value = true;
    },
  },
  {
    name: "a lost collection",
    names: /KKKK2222/,
    rows: (rows) => {
      rows.collections = rows.collections.filter(
        (row) => row.path !== GROUP_COLLECTION,
      );
    },
  },
  {
    name: "an added collection",
    names: /DDDD4444/,
    rows: (rows) => {
      rows.collections.push({
        path: COLLECTION_B,
        monitored: { value: true, stamp: kept(1) },
      });
    },
  },
  {
    name: "a card that is not listed",
    names: /AAAA1111|W2\b/,
    rows: (rows) => {
      paperIn(rows, PAPER_A).lastCheck!.value.missing = ["W2"];
    },
  },
  {
    name: "a mark",
    names: /W1\b/,
    rows: (rows) => {
      rows.works.push({ id: "W1", mark: { value: true, stamp: kept(1) } });
    },
  },
  {
    name: "facts",
    names: /W1\b/,
    rows: (rows) => {
      rows.works.push({ id: "W1", facts: { value: PREPRINT, stamp: kept(1) } });
    },
  },
  {
    name: "a wrong stored unread count",
    names: /AAAA1111/,
    views: (stored) => {
      stored.unreadCounts[PAPER_A] = 0;
    },
  },
  {
    name: "an unread card that the list does not show",
    names: /GGGG7777|W5\b/,
    views: (stored) => {
      stored.cards = stored.cards.filter((row) => row.paper !== GROUP_PAPER);
    },
  },
  {
    name: "another unread card in place of the right one",
    names: /AAAA1111|W[13]\b/,
    views: (stored) => {
      cardsIn(stored, PAPER_A).unread = ["W1"];
    },
  },
  {
    name: "one unread card too many",
    names: /AAAA1111|W1\b/,
    views: (stored) => {
      cardsIn(stored, PAPER_A).unread = ["W1", "W3"];
    },
  },
  {
    name: "a card that only the list leaves out",
    names: /AAAA1111|W2\b/,
    views: (stored) => {
      cardsIn(stored, PAPER_A).unlisted = ["W2"];
    },
  },
];

/** What the store holds and shows after the import of `BOTH`, by hand. */
const rightStore = (): StoredState => ({
  records: structuredClone(BOTH.rows),
  cards: [
    { paper: PAPER_A, unread: ["W3"], unlisted: [] },
    { paper: GROUP_PAPER, unread: ["W5"], unlisted: [] },
    { paper: GONE_PAPER, unread: ["W4"], unlisted: [] },
  ],
  unreadCounts: {
    [PAPER_A]: 1,
    [GROUP_PAPER]: 1,
    [GONE_PAPER]: 1,
    [NEW_PAPER]: 0,
    [COVERED_PAPER]: 0,
  },
});

/** What the store would hold of the paper A in `TWO_WORKS`, by these two. */
const HERE = { seed: "W9001", check: day(9), known: ["W1"], unread: "W2" };
const THERE = {
  seed: "W9011",
  check: day(10),
  known: ["W1"],
  unread: "W5",
};
const tookOver = (...histories: (typeof HERE)[]): Partial<Rows> => {
  const last = histories.at(-1)!;
  const known = new Set(histories.flatMap((history) => history.known));
  const unread = histories.map((history) => history.unread);
  return {
    papers: TWO_WORKS.rows.papers.map((row) =>
      row.path === PAPER_A
        ? {
            ...row,
            seed: last.seed,
            startedAt: day(1),
            lastCheck: {
              value: {
                at: last.check,
                totalCount: 2,
                missing: [],
              },
              stamp: dated(last.check),
            },
          }
        : row,
    ),
    relationships: [
      ...TWO_WORKS.rows.relationships,
      ...[...known, ...unread].map((work) => ({
        paper: PAPER_A,
        work,
        firstSeen: day(1),
        alert: unread.includes(work),
      })),
    ],
  };
};
const covered = (path: string): Partial<Rows> => ({
  papers: TWO_WORKS.rows.papers.map((row) =>
    row.path === path
      ? {
          ...row,
          coverage: {
            value: notFound("10.1000/b", day(9), day(29)),
            stamp: kept(1),
          },
        }
      : row,
  ),
});
/** Which entries a list has no more that tells of the taken history. */
const but = (work: string) =>
  untitled(TWO_WORKS.leftOut).filter((entry) => entry.work !== work);

/** Stores that have something of a paper with two works, or lack its monitoring: what
 * the difference names, and the works whose entries a list may hide. */
const WRONG_STORES = [
  ["the history of this computer", /AAAA1111/, tookOver(HERE), ["W9001"]],
  ["the synchronized history", /AAAA1111/, tookOver(THERE), ["W9011"]],
  ["the union of both", /AAAA1111/, tookOver(HERE, THERE), ["W9001", "W9011"]],
  ["a coverage", /BBBB2222/, covered(PAPER_B), []],
  [
    "nothing of its monitoring",
    /BBBB2222/,
    {
      papers: TWO_WORKS.rows.papers.filter((row) => row.path !== PAPER_B),
    },
    [],
  ],
] as [string, RegExp, Partial<Rows>, string[]][];

describe("old state in the new form", function () {
  this.timeout(30_000);

  describe("conversion", function () {
    it("keeps every paper, collection, unread work and false flag of both sources, also what only the canonical state holds", function () {
      assertSame(
        rowsOf(convertLegacyState(BOTH.state)),
        normalized(BOTH.rows),
        "rows",
      );
    });

    it("takes everything from the local components when there was no sync, in a library without an account", function () {
      assertSame(
        rowsOf(convertLegacyState(LOCAL_ONLY.state)),
        normalized(LOCAL_ONLY.rows),
        "rows",
      );
    });

    it("loses no unread work, no monitoring and no newer value where the sources differ", function () {
      assertSame(
        rowsOf(convertLegacyState(DIFFERENT.state)),
        normalized(DIFFERENT.rows),
        "rows",
      );
    });

    it("keeps a history and a coverage that name different works, which is no conflict", function () {
      assertSame(
        rowsOf(convertLegacyState(OTHER_WORK.state)),
        normalized(OTHER_WORK.rows),
        "rows",
      );
    });

    // Faults: a record that is dropped without an entry; one of two histories, or the
    // union of both, that is taken over; a coverage that names one of the two works; a
    // monitoring that is lost with them; a history that gets a guessed paper.
    for (const [name, example] of LEFT_OUT_CASES)
      it(`takes over all that is certain, and lists the rest: ${name}`, function () {
        const batches = [...convertLegacyState(example.state)];
        assertSame(rowsOf(batches), normalized(example.rows), "rows");
        assert.deepEqual(leftOutOf(batches), untitled(example.leftOut));
      });

    // Faults: a record that is given up because Zotero does not have the item, although
    // the document says which group it is; a key that is looked for in one part of it.
    it("lists nothing of a group that the synchronized document names, also where Zotero does not have the item", function () {
      for (const { state, rows } of [
        ERASED_BUT_SYNCHRONIZED,
        NAMED_BY_DOCUMENT,
      ]) {
        const batches = [...convertLegacyState(state)];
        assertSame(rowsOf(batches), normalized(rows), "rows");
        assert.isEmpty(leftOutOf(batches));
      }
    });

    it("lists nothing in the ordinary case", function () {
      for (const { state } of [
        BOTH,
        DIFFERENT,
        LOCAL_ONLY,
        OTHER_WORK,
        EMPTY,
        largeExample(),
      ])
        assert.isEmpty(leftOutOf(convertLegacyState(state)));
    });

    it("gives the same batches for the same state, and leaves the state alone", function () {
      for (const { state } of [BOTH, ...Object.values(WITH_LEFT_OUT)]) {
        const before = structuredClone(state);
        const first = [...convertLegacyState(state)];
        const second = [...convertLegacyState(structuredClone(state))];
        assertSame(second, first, "batches");
        assert.deepEqual(state, before);
      }
    });

    it("loses no work of a history that spans batches, and names its paper first", function () {
      const { state, rows } = largeExample();
      const batches: RecordBatch[] = [...convertLegacyState(state)];
      assertSame(rowsOf(batches), normalized(rows), "rows");

      const started = new Set<string>();
      for (const batch of batches) {
        assert.isBelow(
          Object.values(batch).reduce((sum, part) => sum + part.length, 0),
          LARGE_COUNT,
          "no batch holds the whole history",
        );
        for (const row of batch.papers ?? [])
          if (row.seed && row.startedAt) started.add(row.path);
        for (const row of batch.relationships ?? [])
          assert.isTrue(started.has(row.paper), "seed and start came before");
      }
    });

    it("refuses every old state that it would have to guess about, with the reason", function () {
      for (const [reason, states] of Object.entries(REFUSED))
        for (const [kind, make] of Object.entries(states)) {
          const name = `${reason}: ${kind}`;
          const state = make();
          let failure: unknown;
          try {
            // The error may come with the call or with any batch.
            rowsOf(convertLegacyState(state));
          } catch (error) {
            failure = error;
          }
          assert.instanceOf(failure, LegacyStateError, name);
          assert.equal((failure as LegacyStateError).reason, reason, name);
        }
    });
  });

  describe("comparison", function () {
    it("finds nothing in the right store", function () {
      assert.deepEqual(
        compareWithLegacyState(BOTH.state, rightStore(), []),
        [],
      );
      for (const { state, rows } of [
        BOTH,
        DIFFERENT,
        LOCAL_ONLY,
        OTHER_WORK,
        ERASED_BUT_SYNCHRONIZED,
        NAMED_BY_DOCUMENT,
      ])
        assert.deepEqual(compareWithLegacyState(state, storedOf(rows), []), []);

      // A paper without an unread or unlisted card may be there, or left out.
      const stored = storedOf(DIFFERENT.rows);
      const cards = stored.cards.filter((row) => row.unread.length);
      assert.isBelow(cards.length, stored.cards.length);
      assert.deepEqual(
        compareWithLegacyState(DIFFERENT.state, { ...stored, cards }, []),
        [],
      );
    });

    it("names every single loss, addition and change", function () {
      const unnamed: string[] = [];
      for (const { name, names, of = BOTH, rows, views } of DIFFERENCES) {
        const changed: Rows = { ...structuredClone(of.rows), works: [] };
        rows?.(changed);
        const stored = storedOf(changed);
        views?.(stored);
        const found: string[] = compareWithLegacyState(of.state, stored, []);
        if (!found.some((text) => names.test(text)))
          unnamed.push(`${name}: ${JSON.stringify(found)}`);
        assert.notInclude(found.join("\n"), TITLE, "no title");
      }
      assert.deepEqual(unnamed, []);
    });

    it("finds an empty store, and names the first 20 differences", function () {
      const found = compareWithLegacyState(
        largeExample().state,
        { records: {}, cards: [], unreadCounts: {} },
        [],
      );
      assert.lengthOf(found, 20);
    });

    /** The Zotero key in an entry's key, or the work. */
    const objectOf = (entry: LeftOut) => /[^:/]+$/.exec(entry.key)![0];
    /** What the comparison says of the right store with this list. */
    const withList = ({ state, rows }: Example, list: LeftOut[]) =>
      compareWithLegacyState(state, storedOf(rows), list);

    for (const [name, example] of LEFT_OUT_CASES) {
      it(`finds nothing in the right list, in any order: ${name}`, function () {
        const list = untitled(example.leftOut);
        assert.deepEqual(withList(example, list), []);
        assert.deepEqual(withList(example, [...list].reverse()), []);
      });

      // Faults: a comparison that believes the list, or that only counts it.
      it(`finds each entry that is missing, wrong or there twice: ${name}`, function () {
        const list = untitled(example.leftOut);
        const unnamed: string[] = [];
        for (const [index, entry] of list.entries()) {
          const instead = (...entries: LeftOut[]) => [
            ...list.slice(0, index),
            ...entries,
            ...list.slice(index + 1),
          ];
          const changes: Record<string, LeftOut[]> = {
            missing: instead(),
            twice: instead(entry, entry),
            ...Object.fromEntries(
              REASONS.filter((reason) => reason !== entry.reason).map(
                (reason) => [`with ${reason}`, instead({ ...entry, reason })],
              ),
            ),
            "another source": instead({ ...entry, source: "syncDocumentId" }),
            "another kind": instead({
              ...entry,
              record: entry.record === "history" ? "coverage" : "history",
            }),
            "another work": instead({ ...entry, work: "W9099" }),
          };
          for (const [change, changed] of Object.entries(changes)) {
            const found = withList(example, changed);
            if (!found.some((text) => text.includes(objectOf(entry))))
              unnamed.push(`${objectOf(entry)} ${change}: ${String(found)}`);
          }
          const moved = { ...entry, key: entry.key.replace(/.$/, "Z") };
          if (!withList(example, instead(moved)).length)
            unnamed.push(`${objectOf(entry)}: another key`);
        }
        assert.deepEqual(unnamed, []);
      });

      // The history of the item A is in most of them, with a row.
      it(`finds an entry for a record that has no reason to be left out: ${name}`, function () {
        const list = untitled(example.leftOut);
        for (const path of ["1:CCCC2222", "users/7/items/CCCC2222"])
          for (const reason of REASONS) {
            const extra: LeftOut = {
              source: path.startsWith("1:")
                ? "citationState"
                : "syncCanonicalState",
              record: "history",
              key: path,
              work: "W9001",
              reason,
            };
            const found = withList(example, [...list, extra]);
            assert.isTrue(
              found.some((text) => text.includes("CCCC2222")),
              `${path}, ${reason}: ${String(found)}`,
            );
          }
      });
    }

    it("finds an entry for a record that the ordinary state has, and names no title", function () {
      const extra: LeftOut = {
        source: "citationState",
        record: "history",
        key: "1:AAAA1111",
        work: "W9001",
        reason: "other-work",
      };
      assert.match(withList(BOTH, [extra]).join(), /AAAA1111/);
      for (const example of Object.values(WITH_LEFT_OUT)) {
        const text = withList(example, []).join();
        for (const title of [TITLE, ...Object.values(ZOTERO_TITLES)])
          assert.notInclude(text, title);
      }
    });

    // Fault: a list that says more than is true, of a decision that was taken over.
    it("finds a decision of a backup that is listed although the store has it", function () {
      const [, second] = Object.keys(SETTING_BACKUPS.state.settingBackups!);
      const list = untitled(SETTING_BACKUPS.leftOut);
      for (const [source, record, key] of [
        [BACKUP_PATH, "paper", "1:BBBB2222"],
        [BACKUP_PATH, "paper", "1:HHHH8888"],
        [BACKUP_PATH, "paper", "5:PPPP4444"],
        [BACKUP_PATH, "collection", "1:CCCC3333"],
        [BACKUP_PATH, "collection", "5:MMMM3333"],
        [second, "paper", "1:AAAA1111"],
      ] as const)
        assert.include(
          withList(SETTING_BACKUPS, [
            ...list,
            { source, record, key, reason: "not-confirmed" },
          ]).join(),
          key.slice(2),
          key,
        );
    });

    // Fault: the number is enough, and the records of the old group are those of the new
    // one; the comparison makes the same mistake, or the list hides it.
    it("finds a record of the group that had the number before, under the path of the new one", function () {
      const { state, rows, leftOut } = NUMBER_REUSED;
      const list = untitled(leftOut);
      const wrong: [string, Partial<Rows>][] = [
        [
          "GGGG7777",
          {
            papers: [
              ...rows.papers,
              {
                path: "groups/43/items/GGGG7777",
                monitored: { value: true, stamp: dated(day(3)) },
              },
            ],
          },
        ],
        [
          "KKKK2222",
          {
            collections: [
              ...rows.collections,
              {
                path: "groups/43/collections/KKKK2222",
                monitored: { value: true, stamp: dated(day(4)) },
              },
            ],
          },
        ],
      ];
      for (const [key, changed] of wrong)
        for (const told of [
          list,
          list.filter((entry) => !entry.key.endsWith(key)),
        ])
          assert.include(
            compareWithLegacyState(
              state,
              storedOf({ ...rows, ...changed }),
              told,
            ).join(),
            key,
          );
    });

    for (const [name, names, rows, lists] of WRONG_STORES)
      // The list may tell the truth about it, or hide it.
      it(`of a paper with two works, the store has ${name}: a difference`, function () {
        const stored = storedOf({ ...TWO_WORKS.rows, ...rows });
        for (const list of [untitled(TWO_WORKS.leftOut), ...lists.map(but)])
          assert.match(
            compareWithLegacyState(TWO_WORKS.state, stored, list).join(),
            names,
          );
      });

    it("finds a history without an item that got a paper", function () {
      const { state, rows, leftOut } =
        WITH_LEFT_OUT["histories without an item"];
      const guessed: Example["rows"] = {
        ...rows,
        papers: [
          ...rows.papers,
          { ...rows.papers[0], path: PAPER_B, seed: "W9006" },
        ],
      };
      for (const list of [
        untitled(leftOut),
        untitled(leftOut).filter((entry) => entry.work !== "W9006"),
      ])
        assert.match(
          compareWithLegacyState(state, storedOf(guessed), list).join(),
          /BBBB2222/,
        );
    });

    it("finds a record of a library that is gone, under any path", function () {
      const { state, rows, leftOut } = WITH_LEFT_OUT["a library that is gone"];
      for (const library of ["undefined", "groups/42", "users/7"]) {
        const added: Example["rows"] = {
          ...rows,
          papers: [
            ...rows.papers,
            {
              path: `${library}/items/GGGG7777`,
              monitored: { value: true, stamp: kept(1) },
            },
          ],
        };
        assert.match(
          compareWithLegacyState(
            state,
            storedOf(added),
            untitled(leftOut),
          ).join(),
          /GGGG7777/,
          library,
        );
      }
    });
  });
});
