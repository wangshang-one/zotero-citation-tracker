import { assert } from "chai";
import {
  StoreSeedConflictError,
  type Coverage,
  type PaperRecord,
  type RecordBatch,
  type Stamp,
  type Stamped,
  type WorkFacts,
} from "../src/modules/trackerStore/contract";
import { mergeRecords } from "../src/modules/trackerStore/mergeRecords";
import { areVersions } from "../src/modules/trackerStore/workVersions";
import {
  COLLECTION_A,
  COLLECTION_B,
  HIGH_WRITER,
  JOURNAL,
  LOW_WRITER,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  iso,
  normalized,
  seededRandom,
  START,
} from "./trackerStoreFixtures";

const DAY = 86_400_000;
const EARLY = iso(START - DAY);
const LATE = iso(START);

const stamped = <T>(
  value: T,
  sequence = 5,
  writer = LOW_WRITER,
): Stamped<T> => ({ value, stamp: { sequence, writer } });

/** Merges in both orders, which must agree, and leaves the inputs alone. */
function mergeBothWays(first: RecordBatch, second: RecordBatch): RecordBatch {
  const before = JSON.stringify([first, second]);
  const merged = normalized(mergeRecords(first, second));
  assert.deepEqual(
    normalized(mergeRecords(second, first)),
    merged,
    "the order of the arguments does not matter",
  );
  assert.equal(JSON.stringify([first, second]), before, "inputs unchanged");
  return merged;
}

const coverage = (changes: Partial<Coverage> = {}): Coverage => ({
  source: "openalex",
  identifier: "10.1000/a",
  status: "supported",
  assessedAt: EARLY,
  ...changes,
});

const complete = (totalCount: number, missing: string[], at = EARLY) => ({
  at,
  totalCount,
  missing,
});

const paper = (fields: Partial<PaperRecord>): RecordBatch => ({
  papers: [{ path: PAPER_A, ...fields }],
});
const work = (value: {
  mark?: Stamped<boolean>;
  facts?: Stamped<WorkFacts>;
}): RecordBatch => ({ works: [{ id: "W1", ...value }] });
const collection = (monitored: Stamped<boolean>): RecordBatch => ({
  collections: [{ path: COLLECTION_A, monitored }],
});

// UTF-8 puts the first of these titles below the second one, UTF-16 above.
const BELOW_IN_UTF8 = { ...PREPRINT, title: "\uff5e" };
const ABOVE_IN_UTF8 = { ...PREPRINT, title: "\u{1f600}" };

/** What wins, with the winner first and the loser second. */
const MERGE_CASES: [string, RecordBatch, RecordBatch][] = [
  [
    "monitored wins for a collection",
    collection(stamped(true)),
    collection(stamped(false)),
  ],
  [
    "monitored wins for a paper",
    paper({ monitored: stamped(true) }),
    paper({ monitored: stamped(false) }),
  ],
  [
    "unread wins for a mark",
    work({ mark: stamped(false) }),
    work({ mark: stamped(true) }),
  ],
  [
    "the larger canonical JSON wins for facts",
    work({ facts: stamped({ ...PREPRINT, title: "b" }) }),
    work({ facts: stamped({ ...PREPRINT, title: "a" }) }),
  ],
  [
    "canonical JSON is compared by its UTF-8 bytes",
    work({ facts: stamped(ABOVE_IN_UTF8) }),
    work({ facts: stamped(BELOW_IN_UTF8) }),
  ],
  [
    "canonical JSON sorts its keys before the comparison",
    // By sorted keys `doi` decides first, in the written order `title`.
    work({ facts: stamped({ ...PREPRINT, title: "a", doi: "10.1/b" }) }),
    work({ facts: stamped({ ...PREPRINT, title: "b", doi: "10.1/a" }) }),
  ],
  [
    "the larger canonical JSON wins for coverage",
    paper({ coverage: stamped(coverage({ status: "unsupported" })) }),
    paper({ coverage: stamped(coverage({ status: "supported" })) }),
  ],
  [
    "the shorter list of missing works wins for a complete check",
    paper({ lastCheck: stamped(complete(1, ["W1"], EARLY)) }),
    paper({ lastCheck: stamped(complete(9, ["W2", "W3"], LATE)) }),
  ],
  [
    "with equally long lists the larger canonical JSON wins",
    paper({ lastCheck: stamped(complete(1, ["W1"], LATE)) }),
    paper({ lastCheck: stamped(complete(9, ["W2"], EARLY)) }),
  ],
  [
    "the larger sequence beats every value and writer",
    work({ mark: stamped(true, 10, LOW_WRITER) }),
    work({ mark: stamped(false, 9, HIGH_WRITER) }),
  ],
  [
    "the larger sequence beats a monitored value",
    collection(stamped(false, 10, LOW_WRITER)),
    collection(stamped(true, 9, HIGH_WRITER)),
  ],
  [
    "with equal sequences the larger writer wins",
    work({ mark: stamped(true, 9, HIGH_WRITER) }),
    work({ mark: stamped(false, 9, LOW_WRITER) }),
  ],
  [
    "a newer complete check wins as a whole",
    paper({ lastCheck: stamped(complete(1, ["W1", "W2"], EARLY), 6) }),
    paper({ lastCheck: stamped(complete(9, [], LATE), 5) }),
  ],
];

/**
 * For every stamped value: the one that wins a full tie, and the one that loses
 * it. A larger stamp has to turn that around.
 */
const STAMPED_FIELDS: [
  field: string,
  winsTie: (sequence: number, writer: string) => RecordBatch,
  losesTie: (sequence: number, writer: string) => RecordBatch,
][] = [
  [
    "a monitored collection",
    (...stamp) => collection(stamped(true, ...stamp)),
    (...stamp) => collection(stamped(false, ...stamp)),
  ],
  [
    "a monitored paper",
    (...stamp) => paper({ monitored: stamped(true, ...stamp) }),
    (...stamp) => paper({ monitored: stamped(false, ...stamp) }),
  ],
  [
    "a mark",
    (...stamp) => work({ mark: stamped(false, ...stamp) }),
    (...stamp) => work({ mark: stamped(true, ...stamp) }),
  ],
  [
    "facts",
    (...stamp) =>
      work({ facts: stamped({ ...PREPRINT, title: "b" }, ...stamp) }),
    (...stamp) =>
      work({ facts: stamped({ ...PREPRINT, title: "a" }, ...stamp) }),
  ],
  [
    "coverage",
    (...stamp) =>
      paper({
        coverage: stamped(coverage({ status: "unsupported" }), ...stamp),
      }),
    (...stamp) =>
      paper({ coverage: stamped(coverage({ status: "supported" }), ...stamp) }),
  ],
  [
    "the last complete check",
    (...stamp) =>
      paper({ lastCheck: stamped(complete(9, [], LATE), ...stamp) }),
    (...stamp) =>
      paper({ lastCheck: stamped(complete(1, ["W1"], EARLY), ...stamp) }),
  ],
];

type Change = Partial<WorkFacts>;

/** The preprint and the journal paper, each with its own changes. */
const pair = (first: Change, second: Change): [WorkFacts, WorkFacts] => [
  { ...PREPRINT, ...first },
  { ...JOURNAL, ...second },
];
const titles = (first: string | null, second = first) =>
  pair({ title: first }, { title: second });
const authors = (first: string | null, second: string | null) =>
  pair({ firstAuthor: first }, { firstAuthor: second });
const dates = (first: string | null, second: string | null) =>
  pair({ publicationDate: first }, { publicationDate: second });
const sources = (
  [firstId, firstName]: [string | null, string | null],
  [secondId, secondName]: [string | null, string | null],
  sameYear = true,
) =>
  pair(
    {
      sourceId: firstId,
      sourceName: firstName,
      publicationDate: "2020-03-01",
    },
    {
      sourceId: secondId,
      sourceName: secondName,
      publicationDate: sameYear ? "2020-09-01" : "2021-01-01",
    },
  );

const VERSION_CASES = Object.entries<
  [string, boolean, [WorkFacts, WorkFacts]][]
>({
  "titles are compared without markup, case, accents and punctuation": [
    ["a preprint and its journal paper", true, pair({}, {})],
    [
      "other case and punctuation",
      true,
      titles(
        "Broadband squeezed light: silicon-nitride waveguides",
        "BROADBAND SQUEEZED LIGHT (Silicon Nitride Waveguides).",
      ),
    ],
    [
      "markup tags",
      true,
      titles(
        "<i>Broadband</i> detection of H<sub>2</sub>O vapour",
        "Broadband detection of H2O vapour",
      ),
    ],
    [
      "entities",
      true,
      titles(
        "Strongly coupled light &amp; matter",
        "Strongly coupled light & matter",
      ),
    ],
    [
      "composed, decomposed and absent accents",
      true,
      titles(
        "Schr\u00f6dinger cat states of light",
        "Schro\u0308dinger cat states of light",
      ),
    ],
    [
      "an accent against none",
      true,
      titles(
        "Schr\u00f6dinger cat states of light",
        "Schrodinger cat states of light",
      ),
    ],
    [
      "a compatibility form (the ligature fi)",
      true,
      titles("Optical \ufb01ber laser noise", "Optical fiber laser noise"),
    ],
    [
      "other words",
      false,
      titles(
        "Broadband squeezed light in silicon nitride waveguides",
        "Broadband squeezed light in silicon nitride resonators",
      ),
    ],
    [
      "a part number",
      false,
      titles("Theory of optical noise I", "Theory of optical noise II"),
    ],
  ],
  "a generic title makes no pair": [
    ["three words with 15 letters", true, titles("Laser noise model")],
    ["three words with 14 letters", false, titles("Laser noise mode")],
    ["two long words", false, titles("Electromagnetically transparent")],
    ["digits are no letters", false, titles("Laser noise 2024 123456789")],
    ["eight Han characters", true, titles("量子光学的新进展")],
    ["seven Han characters", false, titles("量子光学的进展")],
    ["Japanese without spaces", true, titles("シリコン導波路の非線形光学")],
    ["Thai without spaces", true, titles("การศึกษาเลเซอร์แบบโหมดล็อก")],
    ["nothing but markup", false, titles("<i></i>")],
  ],
  "first authors need one family name and given names that agree": [
    ["equal names", true, authors("Jane Smith", "Jane Smith")],
    ["an initial", true, authors("J. Smith", "Jane Smith")],
    ["the family name first", true, authors("Smith, Jane", "Jane Smith")],
    ["two initials", true, authors("J. A. Smith", "Jane Alice Smith")],
    ["an initial of two", true, authors("Jane A. Smith", "Jane Alice Smith")],
    [
      "a single initial against two names",
      true,
      authors("J. Smith", "Jane Alice Smith"),
    ],
    ["accents", true, authors("Jos\u00e9 Garc\u00eda", "Jose Garcia")],
    [
      "hyphenated initials",
      true,
      authors("J.-P. Dupont", "Jean-Pierre Dupont"),
    ],
    [
      "a full name against two names",
      false,
      authors("Jane Smith", "Jane Alice Smith"),
    ],
    ["another given name", false, authors("John Smith", "Jane Smith")],
    ["another initial", false, authors("K. Smith", "Jane Smith")],
    [
      "another second name",
      false,
      authors("Jane Alice Smith", "Jane Beth Smith"),
    ],
    [
      "a beginning that is no initial",
      false,
      authors("Ja Smith", "Jane Smith"),
    ],
    ["another family name", false, authors("Jane Smith", "Jane Miller")],
    ["no given names", false, authors("Smith", "Smith")],
    ["one given name missing", false, authors("Smith", "Jane Smith")],
  ],
  "dates are known and at most three years apart": [
    ["exactly three years", true, dates("2018-05-10", "2021-05-10")],
    ["three years and a day", false, dates("2018-05-10", "2021-05-11")],
    [
      "three years and a day over a year's end",
      false,
      dates("2017-12-31", "2021-01-01"),
    ],
    ["three years after a leap day", true, dates("2020-02-29", "2023-02-28")],
    ["more after a leap day", false, dates("2020-02-29", "2023-03-02")],
    ["the same day", true, dates("2020-03-01", "2020-03-01")],
    ["a year alone", false, dates("2020", "2021-02-01")],
    ["a month alone", false, dates("2020-03", "2021-02-01")],
    ["a day that does not exist", false, dates("2021-02-30", "2021-06-01")],
  ],
  "works that look like a series are no pair": [
    [
      "one source in one year",
      false,
      sources(["S1", "Optica"], ["S1", "Optica"]),
    ],
    [
      "one source in two years",
      true,
      sources(["S1", "Optica"], ["S1", "Optica"], false),
    ],
    [
      "two IDs decide against equal names",
      true,
      sources(["S1", "Optica"], ["S2", "Optica"]),
    ],
    [
      "two IDs decide against unequal names",
      false,
      sources(["S1", "Optica"], ["S1", "OPTICA Publishing"]),
    ],
    [
      "without an ID the equal names decide",
      false,
      sources([null, "Optics Letters"], ["S1", "OPTICS  LETTERS."]),
    ],
    [
      "without an ID the unequal names decide",
      true,
      sources([null, "arXiv"], ["S1", "Optics Letters"]),
    ],
    ["one source missing", false, sources([null, null], ["S1", "Optica"])],
    ["both sources missing", false, sources([null, null], [null, null])],
    [
      "an ID and a name cannot be compared",
      false,
      sources(["S1", null], [null, "Optica"]),
    ],
    [
      "a missing source in another year",
      true,
      sources([null, null], ["S1", "Optica"], false),
    ],
  ],
  "a missing title, author or date means no pair": [
    ["one title", false, titles(null, PREPRINT.title)],
    ["both titles", false, titles(null, null)],
    ["one author", false, authors(null, "Jane Smith")],
    ["both authors", false, authors(null, null)],
    ["one date", false, dates(null, "2021-02-01")],
    ["both dates", false, dates(null, null)],
  ],
});

describe("tracker store rules", function () {
  describe("merging records", function () {
    describe("a full tie and the larger stamp", function () {
      for (const [title, winner, loser] of MERGE_CASES)
        it(title, function () {
          assert.deepEqual(mergeBothWays(winner, loser), normalized(winner));
        });
    });

    for (const [field, winsTie, losesTie] of STAMPED_FIELDS)
      it(`${field}: the larger stamp wins, whichever value it holds`, function () {
        const cases: [what: string, winner: RecordBatch, loser: RecordBatch][] =
          [
            [
              "a larger sequence against the preferred value and writer",
              losesTie(10, LOW_WRITER),
              winsTie(9, HIGH_WRITER),
            ],
            [
              "a larger sequence with the preferred value",
              winsTie(10, LOW_WRITER),
              losesTie(9, HIGH_WRITER),
            ],
            [
              "a larger writer against the preferred value",
              losesTie(9, HIGH_WRITER),
              winsTie(9, LOW_WRITER),
            ],
            [
              "a larger writer with the preferred value",
              winsTie(9, HIGH_WRITER),
              losesTie(9, LOW_WRITER),
            ],
            ["a full tie", winsTie(9, LOW_WRITER), losesTie(9, LOW_WRITER)],
          ];
        for (const [what, winner, loser] of cases)
          assert.deepEqual(
            mergeBothWays(winner, loser),
            normalized(winner),
            what,
          );
      });

    it("merges a mark and facts of one work separately", function () {
      const merged = mergeBothWays(
        {
          works: [
            { id: "W1", mark: stamped(true, 9), facts: stamped(PREPRINT, 1) },
          ],
        },
        {
          works: [
            { id: "W1", mark: stamped(false, 8), facts: stamped(JOURNAL, 2) },
          ],
        },
      );
      assert.deepEqual(
        merged,
        normalized({
          works: [
            { id: "W1", mark: stamped(true, 9), facts: stamped(JOURNAL, 2) },
          ],
        }),
      );
    });

    it("keeps the earliest first seen and an alert of either side", function () {
      const row = { paper: PAPER_A, work: "W1" };
      assert.deepEqual(
        mergeBothWays(
          { relationships: [{ ...row, firstSeen: EARLY, alert: false }] },
          { relationships: [{ ...row, firstSeen: LATE, alert: true }] },
        ).relationships,
        [{ ...row, firstSeen: EARLY, alert: true }],
      );
      assert.deepEqual(
        mergeBothWays(
          { relationships: [{ ...row, firstSeen: EARLY, alert: true }] },
          { relationships: [{ ...row, firstSeen: LATE, alert: false }] },
        ).relationships,
        [{ ...row, firstSeen: EARLY, alert: true }],
        "the flag on the earlier side",
      );
      assert.deepEqual(
        mergeBothWays(
          { relationships: [{ ...row, firstSeen: EARLY, alert: false }] },
          { relationships: [{ ...row, firstSeen: EARLY, alert: true }] },
        ).relationships,
        [{ ...row, firstSeen: EARLY, alert: true }],
        "one time",
      );
    });

    it("keeps the earliest start of monitoring and every field of a paper", function () {
      const merged = mergeBothWays(
        {
          papers: [{ path: PAPER_A, seed: "W9", startedAt: LATE }],
        },
        {
          papers: [
            { path: PAPER_A, startedAt: EARLY, monitored: stamped(false) },
          ],
        },
      );
      assert.deepEqual(
        merged,
        normalized({
          papers: [
            {
              path: PAPER_A,
              seed: "W9",
              startedAt: EARLY,
              monitored: stamped(false),
            },
          ],
        }),
      );
    });

    it("unites rows that only one side has, also without their paper", function () {
      const first: RecordBatch = {
        collections: [{ path: COLLECTION_A, monitored: stamped(true) }],
        relationships: [
          { paper: PAPER_A, work: "W1", firstSeen: EARLY, alert: true },
        ],
      };
      const second: RecordBatch = {
        papers: [{ path: PAPER_B, seed: "W9" }],
        works: [{ id: "W2", mark: stamped(true) }],
      };
      assert.deepEqual(
        mergeBothWays(first, second),
        normalized({ ...first, ...second }),
      );
    });

    it("refuses two different seeds for one paper, in either order", function () {
      const first: RecordBatch = { papers: [{ path: PAPER_A, seed: "W1" }] };
      const second: RecordBatch = { papers: [{ path: PAPER_A, seed: "W2" }] };
      for (const [one, other] of [
        [first, second],
        [second, first],
      ]) {
        let failure: unknown;
        try {
          mergeRecords(one, other);
        } catch (error) {
          failure = error;
        }
        assert.instanceOf(failure, StoreSeedConflictError);
        assert.equal((failure as StoreSeedConflictError).paper, PAPER_A);
      }
    });

    it("is commutative, associative and idempotent for random records with many full ties", function () {
      this.timeout(60_000);
      const seed = 20261220;
      const random = seededRandom(seed);
      const pick = <T>(values: readonly T[]): T =>
        values[Math.floor(random() * values.length)];
      const maybe = <T>(value: () => T): T | undefined =>
        random() < 0.6 ? value() : undefined;
      // Two sequences and two writers: equal stamps with unequal values are common.
      const stamp = (): Stamp => ({
        sequence: pick([1, 2]),
        writer: pick([LOW_WRITER, HIGH_WRITER]),
      });
      const value = <T>(values: readonly T[]) => ({
        value: pick(values),
        stamp: stamp(),
      });
      const times = [EARLY, iso(START - 1), LATE];
      const batch = (): RecordBatch =>
        normalized({
          collections: [COLLECTION_A, COLLECTION_B].flatMap((path) =>
            random() < 0.6 ? [{ path, monitored: value([true, false]) }] : [],
          ),
          papers: [PAPER_A, PAPER_B].flatMap((path) =>
            random() < 0.7
              ? [
                  {
                    path,
                    seed: maybe(() => (path === PAPER_A ? "W9001" : "W9002")),
                    startedAt: maybe(() => pick(times)),
                    monitored: maybe(() => value([true, false])),
                    lastCheck: maybe(() =>
                      value([
                        complete(1, [], EARLY),
                        complete(2, [], EARLY),
                        complete(2, ["W1"], LATE),
                        complete(2, ["W2"], LATE),
                        complete(3, ["W1", "W2"], LATE),
                      ]),
                    ),
                    coverage: maybe(() =>
                      value([
                        coverage(),
                        coverage({ status: "unsupported" }),
                        coverage({ identifier: null, reason: "missing-doi" }),
                      ]),
                    ),
                  },
                ]
              : [],
          ),
          relationships: [PAPER_A, PAPER_B].flatMap((paper) =>
            ["W1", "W2", "W3"].flatMap((work) =>
              random() < 0.5
                ? [
                    {
                      paper,
                      work,
                      firstSeen: pick(times),
                      alert: random() < 0.5,
                    },
                  ]
                : [],
            ),
          ),
          works: ["W1", "W2", "W3"].flatMap((id) =>
            random() < 0.8
              ? [
                  {
                    id,
                    mark: maybe(() => value([true, false])),
                    facts: maybe(() =>
                      value([
                        PREPRINT,
                        JOURNAL,
                        { ...PREPRINT, title: "\uff5e" },
                        { ...PREPRINT, title: "\u{1f600}" },
                      ]),
                    ),
                  },
                ]
              : [],
          ),
        });
      const merge = (first: RecordBatch, second: RecordBatch) =>
        normalized(mergeRecords(first, second));

      for (let round = 0; round < 1500; round++) {
        const label = `seed ${seed}, round ${round}`;
        const [a, b, c] = [batch(), batch(), batch()];
        const ab = merge(a, b);
        assert.deepEqual(merge(b, a), ab, `commutative, ${label}`);
        assert.deepEqual(
          merge(ab, c),
          merge(a, merge(b, c)),
          `associative, ${label}`,
        );
        assert.deepEqual(merge(a, a), a, `idempotent, ${label}`);
        assert.deepEqual(merge(ab, b), ab, `absorbs a repetition, ${label}`);
        assert.deepEqual(merge(a, {}), a, `nothing to merge, ${label}`);
      }
    });
  });

  describe("versions of one work", function () {
    for (const [title, rows] of VERSION_CASES)
      it(title, function () {
        for (const [name, expected, [first, second]] of rows) {
          assert.strictEqual(areVersions(first, second), expected, name);
          assert.strictEqual(
            areVersions(second, first),
            expected,
            `${name}, the other way round`,
          );
        }
      });
  });
});
