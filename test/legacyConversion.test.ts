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
  type LegacyState,
  type StoredState,
} from "../src/modules/trackerStore/legacyImportContract";
import {
  BOTH,
  COVERED_PAPER,
  DIFFERENT,
  GONE_COLLECTION,
  GONE_PAPER,
  GROUP_COLLECTION,
  GROUP_PAPER,
  LARGE_COUNT,
  LOCAL_ONLY,
  NEW_PAPER,
  OTHER_WORK,
  TITLE,
  beforeUpgrade,
  day,
  kept,
  largeExample,
  notFound,
  oldState,
  onePathForTwo,
  pendingRecovery,
  rowsOf,
  storedOf,
  supported,
  withoutLocalHistories,
  type Example,
} from "./legacyImportFixtures";
import {
  COLLECTION_B,
  PAPER_A,
  PREPRINT,
  assertSame,
  normalized,
} from "./trackerStoreFixtures";

/** A history of item A in the local components. */
const HISTORY = {
  libraryID: 1,
  key: "AAAA1111",
  seed: "W9001",
  start: day(1),
  check: day(9),
  read: ["W1"],
  unread: ["W2"],
};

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

/** Old states that must not be imported, each with one thing wrong in it. */
const REFUSED: Record<ImportRefusal, Record<string, () => LegacyState>> = {
  "invalid-state": {
    "a cut component": () => damaged("citationState", (text) => text.slice(1)),
    "a canonical chunk that lost an unread state": () =>
      damaged("syncCanonicalState", (text) =>
        text.replace('"value": false', '"value": true'),
      ),
  },
  "recovery-pending": {
    "a pending recovery": pendingRecovery,
    "histories in the first format beside a canonical state": beforeUpgrade,
    "no local histories beside a canonical state": withoutLocalHistories,
  },
  "unbound-history": {
    "a history without an item": () =>
      oldState({ histories: [HISTORY], unbound: { W9002: HISTORY } }),
    "one in the first format": () =>
      oldState({
        firstFormat: true,
        histories: [HISTORY],
        unbound: { W9002: HISTORY },
      }),
  },
  "unknown-library": {
    "of a history": () => oldState({ histories: [HISTORY], libraries: {} }),
    "of a monitored paper": () =>
      oldState({
        papers: [{ libraryID: 8, key: "AAAA1111", addedAt: day(1) }],
      }),
    "of a monitored collection": () =>
      oldState({
        collections: [{ libraryID: 8, key: "CCCC3333", addedAt: day(1) }],
      }),
    "of a coverage": () =>
      oldState({
        coverage: [
          {
            libraryID: 8,
            key: "AAAA1111",
            ...supported("10.1000/a", "W9001", day(1)),
          },
        ],
      }),
    "with the path of another one": onePathForTwo,
  },
  "seed-conflict": {
    "two works for one item": () =>
      oldState({
        histories: [HISTORY],
        canonical: {
          histories: { [PAPER_A]: { ...HISTORY, seed: "W9009", count: 2 } },
        },
      }),
  },
};

type Rows = Required<RecordBatch>;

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

    it("gives the same batches for the same state, and leaves the state alone", function () {
      const before = structuredClone(BOTH.state);
      const first = [...convertLegacyState(BOTH.state)];
      const second = [...convertLegacyState(structuredClone(BOTH.state))];
      assertSame(second, first, "batches");
      assert.deepEqual(BOTH.state, before);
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
      assert.deepEqual(compareWithLegacyState(BOTH.state, rightStore()), []);
      for (const { state, rows } of [BOTH, DIFFERENT, LOCAL_ONLY, OTHER_WORK])
        assert.deepEqual(compareWithLegacyState(state, storedOf(rows)), []);

      // A paper without an unread or unlisted card may be there, or left out.
      const stored = storedOf(DIFFERENT.rows);
      const cards = stored.cards.filter((row) => row.unread.length);
      assert.isBelow(cards.length, stored.cards.length);
      assert.deepEqual(
        compareWithLegacyState(DIFFERENT.state, { ...stored, cards }),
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
        const found: string[] = compareWithLegacyState(of.state, stored);
        if (!found.some((text) => names.test(text)))
          unnamed.push(`${name}: ${JSON.stringify(found)}`);
        assert.notInclude(found.join("\n"), TITLE, "no title");
      }
      assert.deepEqual(unnamed, []);
    });

    it("finds an empty store, and names the first 20 differences", function () {
      const found = compareWithLegacyState(largeExample().state, {
        records: {},
        cards: [],
        unreadCounts: {},
      });
      assert.lengthOf(found, 20);
    });
  });
});
