/**
 * Which works a paper reminds of: the user's marks before all, then the mark that the
 * program sets for a work in the library, then the age of the work. The expected
 * answers are written out, or come from the words of the rule. `assertCounts` holds the
 * card, the count of the paper and a full recount against the definition each time.
 */
import { assert } from "chai";
import {
  AUTOMATIC_WRITER,
  type RecordBatch,
  type RelationshipRecord,
  type Stamp,
  type Stamped,
  type TrackerStore,
  type WorkFacts,
  type WorkId,
  type WorkRecord,
} from "../src/modules/trackerStore/contract";
import {
  AUTOMATIC,
  HIGH_WRITER,
  JOURNAL,
  LOW_WRITER,
  MINUTE,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  SAVED,
  START,
  UNRELATED,
  assertCounts,
  assertLasts,
  assertSame,
  check,
  cleanUp,
  copyOf,
  environment,
  expectChoice,
  expectOpen,
  iso,
  linkAcknowledged,
  open,
  openStore,
  pathOf,
  pendingOf,
  readLog,
  recordsOf,
  restore,
  stateOf,
  unreadOf,
  withConnection,
  writeFiles,
  type TestEnvironment,
} from "./trackerStoreFixtures";
import { published } from "./trackerStore/publishedStore";

type Reason = "saved" | "old" | null;

const DAWN = "T00:00:00.000Z";
const DUSK = "T23:59:59.999Z";
const by = (sequence: number, writer = LOW_WRITER): Stamp => ({
  sequence,
  writer,
});
const mark = (id: WorkId, value: boolean, stamp: Stamp): RecordBatch => ({
  works: [{ id, mark: { value, stamp } }],
});
const facts = (
  id: WorkId,
  publicationDate: string | null,
  sequence = 5,
  base: WorkFacts = JOURNAL,
): RecordBatch => ({
  works: [
    { id, facts: { value: { ...base, publicationDate }, stamp: by(sequence) } },
  ],
});
/** A paper that is watched since `startedAt`. */
const watched = (startedAt: string, path = PAPER_A): RecordBatch => ({
  papers: [{ path, seed: path === PAPER_A ? "W9001" : "W9002", startedAt }],
});
const found = (
  work: WorkId,
  firstSeen: string,
  changes: Partial<RelationshipRecord> = {},
): RecordBatch => ({
  relationships: [
    { paper: PAPER_A, work, firstSeen, alert: false, ...changes },
  ],
});

function permutations<T>(values: T[]): T[][] {
  if (values.length < 2) return [values];
  return values.flatMap((value, at) =>
    permutations(values.toSpliced(at, 1)).map((rest) => [value, ...rest]),
  );
}

/** What the paper shows of each work, and that the count and the Unread list say it. */
async function assertShown(
  store: TrackerStore,
  expected: Record<WorkId, [unread: boolean, setAside: Reason]>,
  what = "",
  paper = PAPER_A,
): Promise<void> {
  const cards = await store.citations(paper);
  assertSame(
    Object.fromEntries(
      cards.map((card) => [card.work, [card.unread, card.setAside]]),
    ),
    expected,
    `${what}: the cards`,
  );
  const unread = Object.keys(expected).filter((work) => expected[work][0]);
  assertSame(await unreadOf(store, paper), unread.sort(), `${what}: Unread`);
  assert.equal(
    (await store.paper(paper))!.unreadCount,
    unread.length,
    `${what}: the count`,
  );
  await assertCounts(store);
}

/** Every order in which the rows can arrive gives the same cards and counts. */
async function inEveryOrder(
  paper: RecordBatch,
  rows: RecordBatch[],
  expected: Record<WorkId, [unread: boolean, setAside: Reason]>,
): Promise<void> {
  for (const order of permutations(rows)) {
    const store = await openStore(await environment());
    await store.apply(paper);
    for (const batch of order) {
      await store.apply(batch);
      await assertCounts(store);
    }
    await assertShown(
      store,
      expected,
      order.map((batch) => rows.indexOf(batch) + 1).join(", "),
    );
    await store.close();
  }
}

/** `W1`, found a month after the start, with this date and a DOI. */
async function oneFound(
  store: TrackerStore,
  env: TestEnvironment,
  publicationDate: string | null,
  paper = PAPER_A,
): Promise<void> {
  await store.recordCheck(check(env, paper, []));
  env.time += 30 * 24 * 60 * MINUTE;
  await store.recordCheck(
    check(env, paper, [{ id: "W1", facts: { ...JOURNAL, publicationDate } }]),
  );
  env.time += MINUTE;
}
const match = { work: "W1", doi: JOURNAL.doi! };
const OLD = "2019-05-05";
const RECENT = "2026-11-01";

/** `W1` of a paper that is watched since 2019. */
const ARRIVALS: [what: string, rows: RecordBatch[], unread: boolean][] = [
  [
    "a date that comes after the relationship makes it old",
    [found("W1", iso(START)), facts("W1", OLD)],
    false,
  ],
  [
    "a date that comes after the relationship leaves it news",
    [found("W1", iso(START)), facts("W1", RECENT)],
    true,
  ],
  [
    "a date is corrected to an old one",
    [found("W1", iso(START)), facts("W1", RECENT, 5), facts("W1", OLD, 6)],
    false,
  ],
  [
    "a date is corrected to a recent one",
    [found("W1", iso(START)), facts("W1", OLD, 5), facts("W1", RECENT, 6)],
    true,
  ],
  [
    "another computer found it when it was no year old",
    [
      found("W1", iso(START)),
      found("W1", `2020-02-01${DAWN}`),
      facts("W1", OLD),
    ],
    true,
  ],
];

/** Each beside the automatic mark. */
const USER_MARKS: [
  what: string,
  rows: RecordBatch[],
  shown: [boolean, Reason],
][] = [
  [
    "unread by the user, with the lowest sequence",
    [mark("W1", false, by(1))],
    [true, null],
  ],
  [
    "unread by the user, later",
    [mark("W1", false, by(9, HIGH_WRITER))],
    [true, null],
  ],
  [
    "read by the user, with the lowest sequence",
    [mark("W1", true, by(1))],
    [false, null],
  ],
  ["read by the user, later", [mark("W1", true, by(9))], [false, null]],
  ["nothing by the user", [], [false, "saved"]],
];

const preprint = (date: string) => facts("W1", date, 5, PREPRINT);
const journal = (date: string) => facts("W2", date, 5, JOURNAL);
const bothFound: RecordBatch = {
  relationships: ["W1", "W2"].map(
    (work) => found(work, iso(START)).relationships![0],
  ),
};

/** An old preprint `W1` and a journal edition `W2` of this year, both found. */
const VERSIONS: [
  what: string,
  rows: RecordBatch[],
  shown: Record<WorkId, [boolean, Reason]>,
][] = [
  [
    "the preprint is saved, the journal edition found",
    [mark("W1", true, AUTOMATIC)],
    { W1: [false, "saved"], W2: [false, "saved"] },
  ],
  // The date is the work's own: the age of a version says nothing.
  [
    "neither has a mark, the preprint is old",
    [],
    { W1: [false, "old"], W2: [true, null] },
  ],
  [
    "the preprint is read",
    [mark("W1", true, by(7))],
    { W1: [false, null], W2: [false, null] },
  ],
  [
    "the journal edition is read",
    [mark("W2", true, by(7))],
    { W1: [false, null], W2: [false, null] },
  ],
  [
    "the journal edition is saved",
    [mark("W2", true, AUTOMATIC)],
    { W1: [false, "saved"], W2: [false, "saved"] },
  ],
  // The old one has no mark of its own: the correction for versions adds one.
  [
    "the journal edition is marked unread",
    [mark("W2", false, by(7))],
    { W1: [true, null], W2: [true, null] },
  ],
  [
    "the old preprint is marked unread",
    [mark("W1", false, by(7))],
    { W1: [true, null], W2: [true, null] },
  ],
  [
    "the preprint is saved, the journal edition marked unread",
    [mark("W1", true, AUTOMATIC), mark("W2", false, by(1))],
    { W1: [true, null], W2: [true, null] },
  ],
];

const AGES = [
  ["an old", OLD],
  ["a recent", RECENT],
];

describe("tracker store reminders", function () {
  this.timeout(120_000);

  afterEach(cleanUp);

  /* ------------------------------------------------------------ the age --- */

  // What the user reported: the bell for a paper of 2020 found in 2026.
  it("reminds of a work unless it was published more than a calendar year before it was found", async function () {
    const cases: [
      what: string,
      startedAt: string,
      publicationDate: string | null | undefined,
      firstSeen: string,
      unread: boolean,
    ][] = [
      [
        "of the month before the start",
        "2026-01-10",
        "2025-12-15",
        `2026-02-01${DAWN}`,
        true,
      ],
      [
        "of 2020, monitored since 2019",
        "2019-01-10",
        "2020-03-03",
        `2026-02-01${DAWN}`,
        false,
      ],
      [
        "exactly one year, at the end of the day",
        "2026-01-10",
        "2025-06-15",
        `2026-06-15${DUSK}`,
        true,
      ],
      [
        "one year and a day",
        "2026-01-10",
        "2025-06-15",
        `2026-06-16${DAWN}`,
        false,
      ],
      [
        "29 February, on 1 March",
        "2024-12-10",
        "2024-02-29",
        `2025-03-01${DUSK}`,
        true,
      ],
      [
        "29 February, on 2 March",
        "2024-12-10",
        "2024-02-29",
        `2025-03-02${DAWN}`,
        false,
      ],
      [
        "28 February, on 28 February",
        "2024-01-10",
        "2023-02-28",
        `2024-02-28${DUSK}`,
        true,
      ],
      [
        "28 February, on 29 February",
        "2024-01-10",
        "2023-02-28",
        `2024-02-29${DAWN}`,
        false,
      ],
      // OpenAlex writes 1 January when it knows the year only.
      [
        "1 January, at the end of the next year",
        "2026-01-10",
        "2025-01-01",
        `2026-12-31${DUSK}`,
        true,
      ],
      [
        "1 January, after the end of the next year",
        "2026-01-10",
        "2025-01-01",
        `2027-01-01${DAWN}`,
        false,
      ],
      [
        "2 January, exactly one year",
        "2025-12-10",
        "2025-01-02",
        `2026-01-02${DUSK}`,
        true,
      ],
      [
        "2 January, one year and a day",
        "2025-12-10",
        "2025-01-02",
        `2026-01-03${DAWN}`,
        false,
      ],
      [
        "published after it was found",
        "2026-01-10",
        "2027-05-01",
        `2026-06-15${DAWN}`,
        true,
      ],
      ["without facts", "2019-01-10", undefined, `2026-02-01${DAWN}`, true],
      ["without a date", "2019-01-10", null, `2026-02-01${DAWN}`, true],
      ["an empty date", "2019-01-10", "", `2026-02-01${DAWN}`, true],
      // SQLite reads a lone number as a Julian day.
      ["a year alone", "2019-01-10", "2015", `2026-02-01${DAWN}`, true],
      ["a month alone", "2019-01-10", "2015-06", `2026-02-01${DAWN}`, true],
      [
        "a thirteenth month",
        "2019-01-10",
        "2015-13-01",
        `2026-02-01${DAWN}`,
        true,
      ],
      // SQLite counts on from the end of February.
      ["30 February", "2019-01-10", "2015-02-30", `2026-02-01${DAWN}`, true],
      ["words", "2019-01-10", "now", `2026-02-01${DAWN}`, true],
      [
        "a time beside the day",
        "2019-01-10",
        `2015-06-01${DAWN}`,
        `2026-02-01${DAWN}`,
        true,
      ],
    ];
    const store = await openStore(await environment());
    const path = (at: number) =>
      `users/7/items/AGE${String(at).padStart(5, "0")}`;
    await store.apply({
      papers: cases.map(([, startedAt], at) => ({
        path: path(at),
        seed: `W${9100 + at}`,
        startedAt: startedAt + DAWN,
      })),
      relationships: cases.map(([, , , firstSeen], at) => ({
        paper: path(at),
        work: `W${100 + at}`,
        firstSeen,
        alert: false,
      })),
      works: cases.flatMap(([, , publicationDate], at) =>
        publicationDate === undefined
          ? []
          : facts(`W${100 + at}`, publicationDate).works!,
      ),
    });
    for (const [at, [what, , , , unread]] of cases.entries())
      await assertShown(
        store,
        { [`W${100 + at}`]: [unread, unread ? null : "old"] },
        what,
        path(at),
      );
  });

  // Fails when the age is kept as a decision of the moment at which a row came.
  for (const [what, rows, unread] of ARRIVALS)
    it(`shows the same in every order of arrival: ${what}`, async function () {
      await inEveryOrder(watched(`2019-01-10${DAWN}`), rows, {
        W1: [unread, unread ? null : "old"],
      });
    });

  it("measures the import's alerts from the start of monitoring and leaves the baseline quiet", async function () {
    const startedAt = `2026-08-01${DAWN}`;
    await inEveryOrder(
      watched(startedAt),
      [
        {
          relationships: ["W1", "W2", "W3", "W4"].map((work, at) => ({
            paper: PAPER_A,
            work,
            firstSeen: startedAt,
            alert: at < 2,
          })),
        },
        {
          works: [
            ...facts("W1", OLD).works!,
            ...facts("W2", "2026-07-01").works!,
            ...facts("W3", OLD).works!,
            ...facts("W4", "2026-07-01").works!,
          ],
        },
      ],
      {
        W1: [false, "old"],
        W2: [true, null],
        W3: [false, null],
        W4: [false, null],
      },
    );
  });

  it("measures one work from its first find by each paper", async function () {
    const store = await openStore(await environment());
    await store.apply({
      papers: [PAPER_A, PAPER_B].flatMap(
        (path) => watched(`2025-01-10${DAWN}`, path).papers!,
      ),
    });
    await store.apply(facts("W1", "2025-03-01"));
    await store.apply(found("W1", `2025-04-01${DAWN}`));
    await store.apply(found("W1", `2026-04-01${DAWN}`, { paper: PAPER_B }));
    await assertShown(store, { W1: [true, null] }, "found soon");
    await assertShown(store, { W1: [false, "old"] }, "found late", PAPER_B);
  });

  /* ------------------------------------------------- marks of the user --- */

  // The core: the program's mark never outweighs one of the user.
  for (const [what, rows, expected] of USER_MARKS)
    for (const [age, publicationDate] of AGES)
      it(`takes the user's mark before the automatic one in every order: ${what}, ${age} work`, async function () {
        await inEveryOrder(
          watched(`2019-01-10${DAWN}`),
          [
            {
              ...found("W1", iso(START)),
              ...facts("W1", publicationDate),
            },
            { works: [{ id: "W1", mark: SAVED }] },
            ...rows,
          ],
          { W1: expected },
        );
      });

  it("reminds under the lowest stamp when one version says read and the other unread, also after a recovery", async function () {
    const old = { ...PREPRINT, publicationDate: "2024-06-01" };
    const works: WorkRecord[] = [
      { id: "W1", facts: { value: old, stamp: by(5) }, mark: SAVED },
      {
        id: "W2",
        facts: {
          value: { ...JOURNAL, publicationDate: RECENT },
          stamp: by(5),
        },
        mark: { value: false, stamp: AUTOMATIC },
      },
    ];
    const paper = {
      ...watched(`2026-01-10${DAWN}`),
      relationships: ["W1", "W2"].map(
        (work) => found(work, iso(START)).relationships![0],
      ),
    };
    const both: Record<WorkId, [boolean, Reason]> = {
      W1: [true, null],
      W2: [true, null],
    };
    await inEveryOrder(
      paper,
      works.map((work) => ({ works: [work] })),
      both,
    );
    // What a pull brought is in no log, a copy holds it.
    const env = await environment();
    const store = await openStore(env);
    await linkAcknowledged(store);
    await store.apply({ ...paper, works });
    await store.renewCopy();
    await assertLasts(env, store);
    await assertShown(await openStore(env), both, "recovered");
  });

  it("lets the user bring an old and a saved work back, and keeps the user's Read", async function () {
    for (const saved of [false, true]) {
      const env = await environment();
      const store = await openStore(env);
      await oneFound(store, env, OLD);
      if (saved) await store.markSaved([match]);
      const reason = saved ? "saved" : "old";
      await assertShown(store, { W1: [false, reason] }, `${reason}, set aside`);
      const before = await recordsOf(store);
      const read = { paper: PAPER_A, work: "W1", read: true };
      assert.isFalse(await store.mark(read), "it counts as read already");
      assert.deepEqual(await recordsOf(store), before);
      assert.isTrue(await store.mark({ ...read, read: false }));
      await assertShown(store, { W1: [true, null] }, `${reason}, brought back`);
      await store.markSaved([match]);
      await assertShown(
        store,
        { W1: [true, null] },
        `${reason}, matched again`,
      );
      assert.isTrue(await store.mark(read));
      await store.markSaved([match]);
      await assertShown(store, { W1: [false, null] }, "read by the user");
      await store.close();
    }
  });

  /* ---------------------------------------------------------- versions --- */

  for (const [what, rows, expected] of VERSIONS)
    it(`goes by the newest mark among the versions: ${what}`, async function () {
      await inEveryOrder(
        watched(`2026-01-10${DAWN}`),
        [bothFound, preprint("2024-06-01"), journal(RECENT), ...rows],
        expected,
      );
    });

  // One that is no longer listed has no card of its own that could say its DOI.
  it("names the DOIs of a saved work's versions, also of one that is no longer listed or was found for another paper", async function () {
    const env = await environment();
    const store = await openStore(env);
    const works = [
      { ...PREPRINT, doi: "10.1000/preprint" },
      { ...JOURNAL, doi: "10.1000/b" },
      { ...JOURNAL, sourceId: "S103", doi: "10.1000/a" },
      { ...JOURNAL, sourceId: "S104", doi: null },
      { ...UNRELATED, doi: "10.1000/c" },
    ].map((value, at) => ({ id: `W${at + 1}`, facts: value }));
    const assertDois = async (what: string, expected: object) => {
      const cards = await store.citations(PAPER_A);
      assertSame(
        Object.fromEntries(
          cards.map(({ work, listed, versionDois }) => [
            work,
            [listed, versionDois ?? null],
          ]),
        ),
        expected,
        what,
      );
      for (const card of cards)
        if ("versionDois" in card) assert.isNotEmpty(card.versionDois);
      await assertCounts(store);
    };
    const elsewhere = { ...JOURNAL, sourceId: "S105", doi: "10.1000/d" };
    await store.recordCheck(check(env, PAPER_A, []));
    await store.recordCheck(check(env, PAPER_B, []));
    env.time += MINUTE;
    await store.recordCheck(check(env, PAPER_A, works));
    await store.recordCheck(
      check(env, PAPER_B, [{ id: "W6", facts: elsewhere }]),
    );
    const none = [true, null];
    const [W4, W5] = [none, none];
    await assertDois("no mark", { W1: none, W2: none, W3: none, W4, W5 });
    await store.markSaved([
      { work: "W1", doi: "10.1000/preprint" },
      { work: "W5", doi: "10.1000/c" },
    ]);
    env.time += MINUTE;
    await store.recordCheck(
      check(
        env,
        PAPER_A,
        works.filter(({ id }) => id !== "W2"),
      ),
    );
    // All versions are set aside by the one mark, W6 of the other paper too.
    // W5 is another work.
    await assertDois("W2 is no longer listed", {
      W1: [true, ["10.1000/a", "10.1000/b", "10.1000/d"]],
      W2: [false, ["10.1000/a", "10.1000/d", "10.1000/preprint"]],
      W3: [true, ["10.1000/b", "10.1000/d", "10.1000/preprint"]],
      W4: [true, ["10.1000/a", "10.1000/b", "10.1000/d", "10.1000/preprint"]],
      W5,
    });
  });

  /* ------------------------------------------------- the automatic mark --- */

  it("writes the automatic mark below every stamp of the user, as a logged change that is pushed", async function () {
    assert.equal(AUTOMATIC_WRITER, AUTOMATIC.writer);
    const env = await environment();
    const store = await openStore(env);
    await linkAcknowledged(store);
    await oneFound(store, env, RECENT);
    await assertShown(store, { W1: [true, null] }, "before");
    const before = await recordsOf(store);
    const waiting = await pendingOf(store);
    env.steps = [];

    await store.markSaved([match]);
    const row = { id: "W1", mark: SAVED };
    assert.deepEqual(env.steps, [
      "before-log",
      "before-commit",
      "after-commit",
    ]);
    assert.deepEqual(await recordsOf(store), {
      ...before,
      works: [{ ...before.works![0], ...row }],
    });
    await assertShown(store, { W1: [false, "saved"] }, "after");
    const entry = (await readLog(env)).entries.at(-1)!;
    const pushed = (await pendingOf(store)).slice(waiting.length);
    assert.deepEqual(entry.batch?.works, [row]);
    assert.lengthOf(pushed, 1);
    assert.equal(pushed[0].operationId, entry.operationId);
    assert.deepEqual(pushed[0].batch?.works, [row]);

    // Nothing is written the second time, and no stamp or ID is used.
    const state = await stateOf(store);
    const log = await readLog(env);
    env.steps = [];
    await store.markSaved([match]);
    await store.markSaved([]);
    assert.deepEqual(await stateOf(store), state);
    assert.deepEqual(await readLog(env), log);
    assert.notInclude(env.steps, "before-commit");

    // Of another opening, whose writer is a new one.
    await store.close();
    const last = await assertLasts(env, await openStore(env));
    assert.deepEqual(last.records.works, [{ ...before.works![0], ...row }]);
    await assertShown(await openStore(env), { W1: [false, "saved"] }, "again");
  });

  // Between two copies the log alone holds it.
  for (const linked of [true, false])
    it(`brings the automatic mark back from the log when the database is lost, ${linked ? "with" : "without"} an account`, async function () {
      const env = await environment();
      const store = await openStore(env);
      if (linked) await linkAcknowledged(store);
      const works = ["W1", "W2", "W3"].map((id) => ({
        id,
        facts: {
          ...JOURNAL,
          title: `${JOURNAL.title} in part ${id}`,
          publicationDate: id === "W3" ? OLD : RECENT,
          doi: `10.1000/${id}`,
        },
      }));
      await store.recordCheck(check(env, PAPER_A, []));
      env.time += 30 * 24 * 60 * MINUTE;
      await store.recordCheck(check(env, PAPER_A, works));
      await store.renewCopy();
      const waiting = (await stateOf(store)).operationIds;
      await store.markSaved(
        ["W1", "W2", "W3"].map((id) => ({ work: id, doi: `10.1000/${id}` })),
      );
      await store.mark({ paper: PAPER_A, work: "W2", read: false });
      const { entries } = await readLog(env);
      assert.deepEqual(
        entries.map(({ batch }) => batch?.works?.map(({ id }) => id)),
        [["W1", "W2", "W3"], ["W2"]],
        "since the copy",
      );
      const last = await stateOf(store);
      if (linked)
        assert.deepEqual(
          last.operationIds.slice(waiting.length),
          entries.map(({ operationId }) => operationId),
        );

      const lost = await copyOf(env);
      await store.close();
      for (const suffix of ["", "-wal", "-shm"])
        await IOUtils.remove(pathOf(lost, "database") + suffix, {
          ignoreAbsent: true,
        });
      const opening = await open(lost, { expectExisting: true });
      const opened = linked
        ? expectOpen(opening)
        : await restore(expectChoice(opening, "missing"));
      assert.include(opened.recovered, { changes: 2, complete: true });
      const recovered = await stateOf(opened.store);
      assertSame(recovered, last, "without the database");
      const marks = Object.fromEntries(
        recovered.records.works!.map(({ id, mark }) => [id, mark]),
      );
      assert.deepEqual([marks.W1, marks.W3], [SAVED, SAVED]);
      assert.isFalse(marks.W2!.value);
      await assertShown(
        opened.store,
        { W1: [false, "saved"], W2: [true, null], W3: [false, "saved"] },
        "recovered",
      );
      await opened.store.close();
    });

  it("marks what is still as it was matched, and nothing else of the same call", async function () {
    const env = await environment();
    const store = await openStore(env);
    const works = ["W1", "W2", "W3", "W4", "W5", "W6"].map((id, at) => ({
      id,
      facts: {
        ...JOURNAL,
        title: `${JOURNAL.title} in part ${id}`,
        publicationDate: RECENT,
        doi: at === 5 ? null : `10.1000/${id}`,
      },
    }));
    await store.recordCheck(check(env, PAPER_A, []));
    env.time += MINUTE;
    await store.recordCheck(check(env, PAPER_A, works));
    const matched = works.map(({ id }) => ({ work: id, doi: `10.1000/${id}` }));
    // As after the match and before the transaction: nobody waits in between.
    const click = { paper: PAPER_A, work: "W2" };
    const marks = [
      store.mark({ ...click, read: true }),
      store.mark({ ...click, read: false }),
      store.mark({ ...click, work: "W3", read: true }),
    ];
    const corrected = store.apply({
      works: [
        {
          id: "W4",
          facts: {
            value: { ...works[3].facts, doi: "10.1000/corrected" },
            stamp: by(Number.MAX_SAFE_INTEGER - 1000),
          },
        },
      ],
    });
    const saved = store.markSaved([
      ...matched,
      { work: "W77", doi: "10.1000/W77" },
    ]);
    assert.deepEqual(await Promise.all(marks), [true, true, true]);
    await Promise.all([corrected, saved]);
    await assertShown(
      store,
      {
        W1: [false, "saved"],
        W2: [true, null],
        W3: [false, null],
        W4: [true, null],
        W5: [false, "saved"],
        W6: [true, null],
      },
      "after the match",
    );
    const records = await recordsOf(store);
    assert.notInclude(
      records.works!.map(({ id }) => id),
      "W77",
    );
    const { entries } = await readLog(env);
    assert.deepEqual(
      entries.at(-1)!.batch?.works,
      ["W1", "W5"].map((id) => ({ id, mark: SAVED })),
      "one change for all",
    );
  });

  it("names the works that have a DOI and no mark, also those that no paper lists", async function () {
    const store = await openStore(await environment());
    const doi = (value: string | null): Stamped<WorkFacts> => ({
      value: { ...JOURNAL, doi: value },
      stamp: by(5),
    });
    await store.apply({
      ...watched(iso(START)),
      ...found("W7", iso(START + MINUTE)),
      works: [
        { id: "W1", facts: doi("10.1000/ABC.One") },
        { id: "W2", facts: doi("10.1000/two") },
        { id: "W3", facts: doi(null) },
        { id: "W4", facts: doi("10.1000/four"), mark: SAVED },
        {
          id: "W5",
          facts: doi("10.1000/five"),
          mark: { value: false, stamp: by(1) },
        },
        { id: "W6", mark: { value: true, stamp: by(1) } },
      ],
    });
    const works = await store.unmarkedWorks();
    assertSame(
      works.toSorted((a, b) => (a.work < b.work ? -1 : 1)),
      [
        { work: "W1", doi: "10.1000/ABC.One" },
        { work: "W2", doi: "10.1000/two" },
      ],
      "to be matched",
    );
    await store.markSaved(works);
    assert.deepEqual(await store.unmarkedWorks(), []);
  });

  // More than one batch of 1,000 rows. What does not fit any more stands in the last one.
  it("matches and marks more than a thousand works at once, and none for an invalid list", async function () {
    const env = await environment();
    const store = await openStore(env);
    await linkAcknowledged(store);
    const ids = Array.from({ length: 1100 }, (_, at) => `W${10_000 + at}`);
    const doiOf = (id: string) => `10.1000/${id}`;
    await store.apply({
      ...watched(iso(START)),
      works: ids.map((id) => ({
        id,
        facts: { value: { ...JOURNAL, doi: doiOf(id) }, stamp: by(5) },
      })),
    });
    const works = await store.unmarkedWorks();
    assertSame(
      works.map(({ work }) => work).toSorted(),
      ids,
      "each once to be matched",
    );
    const before = await stateOf(store);
    const log = (await readLog(env)).entries.length;
    for (const wrong of [
      { work: ids[0], doi: "" },
      { work: "no work", doi: doiOf(ids[0]) },
    ]) {
      let refused = false;
      await store.markSaved([...works, wrong]).catch(() => (refused = true));
      assert.isTrue(refused, JSON.stringify(wrong));
      assertSame(await stateOf(store), before, "nothing is written");
      assert.lengthOf((await readLog(env)).entries, log, "nor into the log");
    }
    const [read, corrected] = [works[1050].work, works[1060].work];
    await store.apply({
      works: [
        { id: read, mark: { value: false, stamp: by(1) } },
        {
          id: corrected,
          facts: {
            value: { ...JOURNAL, doi: "10.1000/corrected" },
            stamp: by(6),
          },
        },
      ],
    });
    await store.markSaved(works);
    const marks = new Map(
      (await recordsOf(store)).works!.map(({ id, mark }) => [id, mark]),
    );
    for (const id of ids)
      assert.deepEqual(
        marks.get(id),
        id === read
          ? { value: false, stamp: by(1) }
          : id === corrected
            ? undefined
            : SAVED,
        id,
      );
  });

  it("never writes as the automatic writer itself", async function () {
    for (const parity of [0, 1]) {
      const env = await environment();
      const store = await openStore(env);
      await oneFound(store, env, RECENT);
      await store.close();
      const again = await openStore(env);
      // A substitute for chance: every other ID that is drawn is that one.
      const { randomId } = env;
      let drawn = 0;
      env.randomId = () =>
        drawn++ % 2 === parity ? AUTOMATIC.writer : randomId();
      await again.mark({ paper: PAPER_A, work: "W1", read: true });
      const { stamp } = (await recordsOf(again)).works![0].mark!;
      assert.notEqual(stamp.writer, AUTOMATIC.writer);
      await assertShown(again, { W1: [false, null] }, "read by the user");
      env.randomId = randomId;
    }
  });

  /* --------------------------------------------------- all combinations --- */

  // Expected is what the sentences of the rule say, written here a second time and
  // without a look at the store.
  it("shows, counts and recounts every combination alike, whatever came first, after a restart and after the update", async function () {
    const startedAt = `2026-06-01${DAWN}`;
    const firstSeen = `2026-12-10${DAWN}`;
    const MARKS = {
      none: undefined,
      automatic: SAVED,
      read: { value: true, stamp: by(20) },
      unread: { value: false, stamp: by(20) },
    };
    type Mark = keyof typeof MARKS;
    const marks = Object.keys(MARKS) as Mark[];
    const DATES = { old: "2025-05-02", recent: "2026-05-02", missing: null };
    interface Combination {
      alert: "none" | "flag" | "later";
      listed: boolean;
      own: Mark;
      version: Mark | "absent";
      versionCited: boolean;
      versionIsNewer: boolean;
      age: keyof typeof DATES;
    }
    const combinations: Combination[] = [];
    for (const alert of ["none", "flag", "later"] as const)
      for (const listed of [true, false])
        for (const own of marks)
          for (const version of ["absent", ...marks] as const)
            for (const versionCited of [false, true])
              for (const versionIsNewer of [false, true])
                for (const age of ["old", "recent", "missing"] as const)
                  if (version !== "absent" || !(versionCited || versionIsNewer))
                    combinations.push({
                      ...{ alert, listed, own, version },
                      ...{ versionCited, versionIsNewer, age },
                    });
    assert.lengthOf(combinations, 3 * 2 * 4 * (1 + 4 * 2 * 2) * 3);

    const ofUser = (value: Mark | "absent") =>
      value === "read" || value === "unread";
    /** The rule: does it count as unread, and why not. */
    const decided = (one: Combination): [unread: boolean, reason: Reason] => {
      // Without a date nobody can tell that two works are versions of each other.
      const version = one.age === "missing" ? "none" : one.version;
      const newest =
        ofUser(version) && (one.versionIsNewer || !ofUser(one.own))
          ? version
          : ofUser(one.own)
            ? one.own
            : one.own === "automatic" || version === "automatic"
              ? "automatic"
              : undefined;
      if (one.alert === "none") return [false, null];
      if (newest) {
        const reason = newest === "automatic" ? "saved" : null;
        return [one.listed && newest === "unread", reason];
      }
      return one.age === "old" ? [false, "old"] : [one.listed, null];
    };

    const records = combinations.map((one, at) => {
      const paper = `users/7/items/M${String(at).padStart(7, "0")}`;
      const [work, other] = [`W${10_000 + at}`, `W${20_000 + at}`];
      const seenAt = one.alert === "later" ? firstSeen : startedAt;
      const value = {
        ...PREPRINT,
        title: `${PREPRINT.title} number ${at}`,
        publicationDate: DATES[one.age],
      };
      const newer = (key: Mark, later: boolean) => {
        const set = MARKS[key];
        return set && ofUser(key) && later ? { ...set, stamp: by(21) } : set;
      };
      return {
        paper,
        work,
        papers: [
          {
            path: paper,
            seed: `W${30_000 + at}`,
            startedAt,
            lastCheck: {
              value: {
                at: firstSeen,
                totalCount: 1,
                missing: one.listed ? [] : [work],
              },
              stamp: by(5),
            },
          },
        ],
        relationships: [
          { paper, work, firstSeen: seenAt, alert: one.alert === "flag" },
          ...(one.versionCited
            ? [{ paper, work: other, firstSeen: startedAt, alert: false }]
            : []),
        ],
        facts: [
          { id: work, facts: { value, stamp: by(5) } },
          ...(one.version === "absent"
            ? []
            : [
                {
                  id: other,
                  facts: {
                    value: {
                      ...value,
                      publicationDate: "2025-09-01",
                      ...{ sourceId: "S102", sourceName: "Optica" },
                    },
                    stamp: by(5),
                  },
                },
              ]),
        ],
        marks: [
          { id: work, mark: newer(one.own, !one.versionIsNewer) },
          ...(one.version === "absent"
            ? []
            : [{ id: other, mark: newer(one.version, one.versionIsNewer) }]),
        ].filter((row) => row.mark),
      };
    });
    const all = <T>(of: (row: (typeof records)[number]) => T[]): T[] =>
      records.flatMap(of);
    const pieces: RecordBatch[] = [
      { papers: all((row) => row.papers) },
      {
        // A relationship arrives with the seed of its paper or after it.
        papers: all((row) => row.papers).map(({ path, seed }) => ({
          path,
          seed,
        })),
        relationships: all((row) => row.relationships),
      },
      { works: all((row) => row.facts) },
      { works: all((row) => row.marks) },
    ];

    const assertAll = async (store: TrackerStore, what: string) => {
      const wrong: string[] = [];
      for (const [at, one] of combinations.entries()) {
        const { paper, work } = records[at];
        const [unread, setAside] = decided(one);
        const cards = await store.citations(paper);
        const card = cards.find((each) => each.work === work)!;
        const { unreadCount } = (await store.paper(paper))!;
        const is = [card.unread, card.setAside, unreadCount];
        const should = [unread, setAside, Number(unread)];
        if (JSON.stringify(is) !== JSON.stringify(should))
          wrong.push(`${JSON.stringify(one)}: ${is} instead of ${should}`);
      }
      assert.isEmpty(
        wrong,
        `${what}: ${wrong.length} wrong, ${wrong.slice(0, 5).join("; ")}`,
      );
      assert.deepEqual(await store.recountUnread(), [], `${what}: recount`);
    };

    for (const [what, order] of [
      ["the marks first", [3, 2, 1, 0]],
      ["the marks last", [0, 1, 2, 3]],
      ["the facts last", [3, 0, 1, 2]],
    ] as [string, number[]][]) {
      const env = await environment();
      let store = await openStore(env);
      for (const at of order) await store.apply(pieces[at]);
      await assertAll(store, what);
      await store.close();
      store = await openStore(env);
      await assertAll(store, `${what}, after a restart`);
      await store.close();
    }

    // As 0.26.0 left it: every alert without a read mark was counted.
    const env = await environment();
    let store = await openStore(env);
    for (const batch of pieces) await store.apply(batch);
    await store.close();
    await withConnection(pathOf(env, "database"), async (connection) => {
      for (const [at, one] of combinations.entries()) {
        const [, reason] = decided(one);
        const [unread] = decided({ ...one, age: "recent" });
        if (reason === "old")
          await connection.execute("UPDATE papers SET unread=? WHERE path=?", [
            Number(unread),
            records[at].paper,
          ]);
      }
      await connection.execute(
        "UPDATE meta SET value='1' WHERE key='versionRule'",
      );
    });
    store = await openStore(env);
    await assertAll(store, "after the update");
  });

  it("counts a store of 0.26.0 again at its update, and changes no record of it", async function () {
    const { files, expected } = await published();
    const env = await environment();
    await writeFiles(env.directory, files);
    env.time = expected.time + MINUTE;
    // Its one unread work had no facts. It gets those of the other work, of 2020.
    await withConnection(pathOf(env, "database"), async (connection) => {
      const [row] = await connection.execute(
        "SELECT unread FROM papers WHERE path=?",
        [PAPER_B],
      );
      assert.equal(row.getResultByIndex(0), 1, "as 0.26.0 counted");
      await connection.execute(
        `UPDATE works SET facts=(SELECT json_set(facts,'$.value.publicationDate','2020-03-01')
          FROM works WHERE name='W700001') WHERE name='W5'`,
      );
    });
    const store = await openStore(env);
    const card = (await store.citations(PAPER_B)).find(
      ({ work }) => work === "W5",
    )!;
    assert.deepEqual([card.unread, card.setAside], [false, "old"]);
    assert.equal((await store.paper(PAPER_B))!.unreadCount, 0);
    await assertCounts(store);
    const { works, ...others } = await recordsOf(store);
    const { works: before, ...othersBefore } = expected.records;
    assertSame(others, othersBefore, "the other records");
    assertSame(
      works!.filter(({ id }) => id !== "W5"),
      before,
      "the marks and facts",
    );
  });
});
