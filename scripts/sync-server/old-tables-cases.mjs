// What the script that removes the tables of the old synchronization must do. The old rows
// come from the old functions, called as the old client called them; the new ones from
// the import and the push of the new client. Where a case sets a time or takes a row
// away as the owner of the tables, it says so.
import assert from "node:assert/strict";
import console from "node:console";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import accessCases from "./access-cases.mjs";
import {
  assertRows,
  clone,
  collectionPath,
  FUNCTIONS,
  paperPath,
  refused,
  root,
  Server,
} from "./client.mjs";
import { waitsBehind, withCluster } from "./cluster.mjs";
import mergeCases from "./merge-cases.mjs";
import {
  assertPrivate,
  assertSame,
  BOUND,
  COLUMNS,
  Computer,
  GRANTEES,
  HOUR,
  isOld,
  KEPT,
  lastTable,
  MAKE_SUPABASE_ROLES,
  nameOf,
  ONE,
  PRODUCT,
  Projects,
  RETIRED,
  TWO,
  WAYS,
  WITHOUT_NEW,
  withoutKept,
  withoutOld,
  WRITTEN,
} from "./old-tables.mjs";
import pushPullCases from "./push-pull-cases.mjs";
import summaryHistoryCases from "./summary-history-cases.mjs";

const [EDITOR, PSQL] = WAYS;
const OLD_TABLES = ["accounts", "devices", "citation_chunks", "snapshots"].map(
  (name) => `citation_tracker_${name}`,
);

// What the script answers -------------------------------------------------------------

const GIVEN_UP = "known citations of an upload that was given up";
/** For these the program may have no way through, and the text says so in these words. */
const FOR_GOOD = new RegExp(
  `^(missing chunks|incomplete manifests|unreadable records|${GIVEN_UP}): `,
  "m",
);
const STAY = /the old tables stay/i;
/** The key of an item or a collection. Only a path in the expected form has one: another
 * one can hold any text, also the number of a library, so nothing of it is shown. */
const keyOf = (path) => path.split("/").at(-1);
const shownKey = (path) =>
  /^(users|groups)\/[1-9]\d{0,15}\/(items|collections)\/([A-Z0-9]{8})$/.exec(
    path,
  )?.[3] ?? "no item key";

/** psql goes on after the error, so the last statement can still show its table. */
const assertNotRemoved = (shown) =>
  assert.doesNotMatch(
    shown.replaceAll(/nothing was removed/gi, ""),
    /\bremoved\b/i,
    "nothing shown says that something was removed",
  );

/**
 * The script has refused, with a text for the user. `missing` has `[number, paths]` for
 * each kind that the text names, and it names no other one; `also` lists kinds that it may
 * name too, because they follow from the others, and a list of numbers leaves the choice
 * for the same reason. A refusal for another reason is given as a pattern.
 */
function assertRefused({ state, message, left, shown }, missing) {
  assert.equal(state, "P0001", `refused: ${message}`);
  assert.match(message, /^Nothing was removed/);
  assertPrivate(`${message} ${shown}`);
  assertNotRemoved(shown);
  assert.notEqual(left, "idle in transaction", "no transaction stays open");
  if (FOR_GOOD.test(message)) assert.match(message, STAY);
  if (missing instanceof RegExp) return assert.match(message, missing);
  const { also = [], ...expected } = missing;
  const named = {};
  for (const line of message.split("\n")) {
    const [, kind, number, keys] =
      /^([\w ]+): (\d+) \((.*)\)$/.exec(line) ?? [];
    if (!kind || (also.includes(kind) && !(kind in expected))) continue;
    assert(!(kind in named), `one line for ${kind}: ${message}`);
    named[kind] = [Number(number), keys];
  }
  const lineOf = ([kind, [number, paths]]) => [
    kind,
    [
      [number].flat().find((n) => n === named[kind]?.[0]) ?? number,
      [...new Set(paths.map(shownKey))].sort().join(", "),
    ],
  ];
  assert.deepEqual(
    named,
    Object.fromEntries(Object.entries(expected).map(lineOf)),
    message,
  );
}

/** The script refuses, and everything stays as it was. psql goes on after the error, so
 * a second transaction of the script would show. */
async function refuses(scripts, project, missing, ways = WAYS) {
  const before = await project.picture();
  for (const way of ways) {
    assertRefused(await project.run(scripts.removal, way), missing);
    assertSame(await project.picture(), before, `${way}: nothing is changed`);
  }
}

/** Holds a run that ended against `before`, which `Project.before` gave. `compared` are
 * numbers that the table shows. */
async function assertRemoved(scripts, project, before, result, compared = {}) {
  assert.equal(result.state, "00000", `the removal: ${result.message}`);
  assert.equal(result.left, "idle", "no transaction stays open");
  assertSame(
    withoutKept(await project.picture()),
    withoutOld(before.picture),
    "the old side is gone, and nothing else is changed",
  );
  assert.deepEqual(
    await project.kept(),
    before.decisions,
    "every decision is kept as it was",
  );
  assert.deepEqual(
    await project.left(scripts.oldNames),
    [],
    "nothing of the old side is left in pg_class and pg_proc",
  );
  const table = lastTable(result.shown);
  const shown = table.map(({ item, value }) => `${item} ${value}`).join("\n");
  assertPrivate(result.shown);
  for (const name of [...OLD_TABLES, "citation_tracker_sync_accounts"])
    assert(shown.includes(name), `the table says ${name}: ${shown}`);
  assert(
    table.some(
      ({ item, value }) =>
        /\bleft\b/i.test(`${item} ${value}`) &&
        `${item} ${value}`.includes(KEPT),
    ),
    `the table says that ${KEPT} is left: ${shown}`,
  );
  for (const [name, number] of Object.entries(compared))
    assert(
      table.some(
        ({ item, value }) =>
          item.toLowerCase().includes(name) && value === String(number),
      ),
      `${number} ${name} in the table: ${shown}`,
    );
}

async function removes(scripts, project, { way, compared } = {}) {
  const before = await project.before();
  const result = await project.run(scripts.removal, way);
  await assertRemoved(scripts, project, before, result, compared);
}

// What the old computers hold ---------------------------------------------------------

const [P1, P2, P3, P4, P5] = [1, 2, 3, 4, 5].map(paperPath);
const [C1, C2] = [1, 2].map(collectionPath);
/** In another library, with the key of `P1`. */
const GROUP = P1.replace("users/7", "groups/9");

/** Every kind of record. `P3` is monitored through a collection, `P4` was never checked.
 * `W101` and `W102` are read under one paper and unread under another. */
const BASE = {
  targets: {
    ...{ [C1]: [true, 10], [C2]: [false, 11], [GROUP]: [true, 12] },
    ...{ [P1]: [true, 30], [P2]: [false, 31], [P4]: [true, 32] },
  },
  papers: {
    [P1]: { seed: "W9001", works: { W101: [true, 5], W102: [false, 6] } },
    [P2]: {
      seed: "W9002",
      works: { W101: [false, 8], W201: [true, 7], W202: [false, 7] },
    },
    [P3]: { seed: "W9003", works: { W301: [true, 5], W302: [false, 5] } },
    [GROUP]: { seed: "W9004", works: { W102: [true, 9] } },
  },
};
/** The citations of an upload that was given up. */
const W501 = { W501: [false, 9] };
const ONLY_W501 = {
  targets: {},
  papers: { [P5]: { seed: "W9005", works: W501 } },
};
const COMPARED = {
  ...{ accounts: 1, snapshots: 3, papers: 5, collections: 2, citations: 8 },
};
const edited = (change, state = BASE) => {
  const copy = clone(state);
  change(copy);
  return copy;
};
/** The same papers and works with the opposite of everything. */
const OPPOSITE = edited(({ targets, papers }) => {
  for (const value of Object.values(targets)) value[0] = !value[0];
  for (const [n, paper] of Object.values(papers).entries()) {
    paper.seed = `W950${n}`;
    for (const value of Object.values(paper.works)) value[0] = !value[0];
  }
});
/** A computer that was away since then. */
const EARLIER = edited(({ targets, papers }) => {
  targets[P1] = [false, 3];
  targets[C2] = [true, 4];
  delete papers[P2];
  papers[P1].works = { W101: [false, 2] };
});

/** Two computers and a retired one have uploaded, and the new store has it all. */
async function complete(project) {
  await project.uploads(RETIRED, EARLIER, { at: -HOUR });
  await project.uploads(ONE, BASE);
  await project.retires(RETIRED);
  await project.uploads(TWO, BASE);
  await project.imports(BASE);
}

/** One record of each kind beside `BASE`: what changes in the state, or in what is
 * uploaded of it, what the owner does then, and what the script says. */
const EXTRAS = {
  "a monitored paper": {
    state: ({ targets }) => (targets[P3] = [true, 50]),
    missing: { monitoring: [1, [P3]] },
  },
  "a paper that is off": {
    state: ({ targets }) => (targets[P1] = [false, 50]),
    missing: { monitoring: [1, [P1]] },
  },
  "a monitored collection": {
    state: ({ targets }) => (targets[C2] = [true, 50]),
    missing: { monitoring: [1, [C2]] },
  },
  "an OpenAlex work": {
    state: ({ papers }) => (papers[P1].seed = "W9999"),
    missing: { "OpenAlex work": [1, [P1]] },
  },
  // The new store knows the same work under another paper.
  "a known citation": {
    state: ({ papers }) => (papers[P1].works.W201 = [true, 9]),
    missing: { "known citations": [1, [P1]] },
  },
  "a chunk that is gone": {
    state: ({ papers }) => (papers[P3].works.W301 = [true, 61]),
    sql: "delete from public.citation_tracker_citation_chunks",
    missing: { "missing chunks": [1, [P3]], also: ["incomplete manifests"] },
  },
  "a manifest with more works than its chunks": {
    change: ({ citationManifests }) => citationManifests[P1].knownWorkCount++,
    missing: { "incomplete manifests": [1, [P1]] },
  },
  "a record in another form": {
    change: ({ targets }) => (targets[P1].monitored = "true"),
    missing: { "unreadable records": [1, [P1]] },
  },
};
/** The owner does this to the chunk that only the state with the extra record names. */
const toItsChunk = (project, sql, user = project.user) =>
  project.owner.run(
    `${sql} where user_id = '${user.id}' and payload_text ~ '"sequence": 61\\M'`,
  );

/** Whose snapshot alone holds it, the older one or the newer one. The first account has it
 * in both stores, under newer stamps, when only the second one lacks it in the new one. */
const PLACES = {
  "a computer": async (project, state, options) => {
    await project.uploads(TWO, BASE);
    await project.uploads(ONE, state, { ...options, at: -HOUR });
    await project.imports(BASE);
  },
  "a retired device": async (project, state, options) => {
    await project.uploads(RETIRED, state, options);
    await project.retires(RETIRED);
    await project.uploads(ONE, BASE, { at: -HOUR });
    await project.imports(BASE);
  },
  "the second account": async (project, state, options) => {
    const newer = edited(({ targets }) => {
      for (const value of Object.values(targets)) value[1] += 100;
    }, state);
    await project.uploads(ONE, newer);
    await project.imports(newer);
    const user = project.other;
    await project.uploads(ONE, state, { ...options, user });
    await project.imports(BASE, { user });
  },
};

const oneMissing = Object.entries(PLACES).flatMap(([place, make]) =>
  Object.entries(EXTRAS).map(([name, { state, change, sql, missing }]) => [
    `only ${place} has ${name}`,
    async (project) => {
      const user =
        place === "the second account" ? project.other : project.user;
      await make(project, state ? edited(state) : BASE, { change });
      if (sql) await toItsChunk(project, sql, user);
    },
    missing,
  ]),
);

// Which decision counts ---------------------------------------------------------------

/**
 * Rows of one database, each about a paper and a collection with its number in the key.
 * `one`, `retired` and `two` are what the snapshots of these computers say, the last one
 * written two hours later; `now` is what was imported, `one` if it is left out; `added`
 * the time of an entry in the computer's own list; `decided` a later decision and its
 * time. Times are milliseconds after the first snapshot. `missing` rows are named.
 */
const [ON, OFF, missing] = [true, false, true];
const MONITORING = [
  { one: [ON, 50] },
  { one: [OFF, 50] },
  // An older stamp, whatever it says.
  { one: [ON, 50], now: [ON, 30], missing },
  { one: [OFF, 50], now: [OFF, 30], missing },
  { one: [OFF, 50], now: [ON, 30], missing },
  { one: [ON, 50], now: null, missing },
  // A newer stamp of the old kind, whatever it says.
  { one: [ON, 30], now: [OFF, 50] },
  { one: [OFF, 30], now: [ON, 50] },
  { one: [ON, 50], now: [OFF, 10 ** 12 - 1] },
  // The same sequence: the device decides.
  { one: [ON, 50], now: [OFF, 50], missing },
  { one: [OFF, 50], now: [ON, 50], missing },
  { one: [ON, 50, ONE], now: [OFF, 50, TWO] },
  { one: [ON, 50, TWO], now: [ON, 50, ONE], missing },
  // An entry of the computer's own list, imported with its time.
  { one: [OFF, 50], added: 1 },
  { one: [OFF, 50], added: 0, missing },
  { one: [OFF, 50], added: -1, missing },
  { one: [ON, 50], now: null, added: -1 },
  // A decision in the new version.
  { one: [ON, 50], decided: [OFF, 1] },
  { one: [ON, 50], decided: [OFF, 0], missing },
  { one: [ON, 50], decided: [OFF, -1], missing },
  { one: [OFF, 50], decided: [ON, -1], missing },
  { one: [ON, 50], decided: [ON, -1] },
  { one: [ON, 50], now: [OFF, 10 ** 12], missing },
  // Later than the first snapshot that has the record.
  { one: [ON, 50], two: [ON, 50], decided: [OFF, HOUR] },
  { retired: [ON, 50], two: [ON, 50], now: [ON, 50], decided: [OFF, HOUR] },
  { one: [OFF, 40], two: [ON, 50], decided: [OFF, HOUR], missing },
  { one: [ON, 40], two: [OFF, 50], decided: [ON, HOUR], missing },
  // Snapshots that differ.
  { one: [ON, 50], two: [OFF, 40] },
  { one: [ON, 50, ONE], two: [OFF, 50, TWO], now: [OFF, 50, TWO] },
  { one: [ON, 50, ONE], two: [OFF, 50, ONE], missing },
  // Such a conflict is over with a decision that has the one value and is later than the
  // other. The first value is as old as the first snapshot, the second as the second.
  { one: [ON, 50, ONE], two: [OFF, 50, ONE], decided: [ON, 3 * HOUR] },
  { one: [ON, 50, ONE], two: [OFF, 50, ONE], decided: [ON, HOUR], missing },
  { one: [OFF, 50, ONE], two: [ON, 50, ONE], decided: [OFF, HOUR], missing },
  { one: [ON, 50, ONE], two: [OFF, 50, ONE], decided: [OFF, HOUR] },
  { one: [OFF, 50, ONE], two: [ON, 50, ONE], decided: [ON, HOUR] },
  { one: [OFF, 50], two: [OFF, 50], now: [OFF, 30], missing },
];

const target = (state, n, value) => {
  state.targets[paperPath(n)] = value;
  state.targets[collectionPath(n)] = value;
};
const decideTarget = (n, value) => ({
  targets: { [paperPath(n)]: value, [collectionPath(n)]: value },
});

/** Uploads and imports the rows. */
async function monitoringMade(project) {
  const all = (valueOf) => {
    const state = { targets: {}, papers: {} };
    for (const [n, row] of MONITORING.entries()) {
      const value = valueOf(row);
      if (value) target(state, n + 21, value);
    }
    return state;
  };
  // Another account has the same in both stores since long before.
  const [first, user] = [all((row) => row.one ?? row.two), project.other];
  await project.uploads(ONE, first, { user, at: -9 * HOUR });
  await project.imports(first, { user });
  await project.uploads(
    ONE,
    all((row) => row.one),
  );
  await project.uploads(
    RETIRED,
    all((row) => row.retired),
  );
  await project.uploads(
    TWO,
    all((row) => row.two),
    { at: 2 * HOUR },
  );
  await project.retires(RETIRED);
  const added = {};
  for (const [n, row] of MONITORING.entries())
    if ("added" in row)
      for (const path of [paperPath(n + 21), collectionPath(n + 21)])
        added[path] = row.added;
  await project.imports(
    all((row) => (row.now === undefined ? row.one : row.now)),
    { added },
  );
  for (const [n, { decided }] of MONITORING.entries())
    if (decided)
      await project.decides(decided[1], decideTarget(n + 21, decided[0]));
}
const NOT_HELD = [...MONITORING.entries()]
  .filter(([, row]) => row.missing)
  .map(([n]) => n + 21);

// Read and unread, which are kept and not compared -------------------------------------

const [READ, UNREAD] = [true, false];
const citation = (state, n, value) =>
  (state.papers[paperPath(n)] = {
    seed: `W${9000 + n}`,
    works: { [`W${3000 + n}`]: value },
  });
/** The newest read states of `P3`, the other way round than in `BASE`. */
const REVERSED = edited(({ papers }) => {
  papers[P3].works = { W301: [UNREAD, 60], W302: [READ, 60] };
});
/** What an old function takes for the read state of a work and no old client writes. */
const OTHER_READS = [
  (work) => delete work.read,
  (work) => (work.read = "read"),
  ({ read }) => (read.value = "true"),
  ({ read }) => delete read.value,
  ({ read }) => delete read.stamp,
  ({ read }) => (read.stamp.sequence = 10 ** 12),
  ({ read }) => (read.stamp.sequence = 2 ** 70),
  ({ read }) =>
    Object.assign(read, { stamp: { deviceId: "me" }, more: [null] }),
];
const inOtherForms = (document, chunks) => {
  const works = chunks.flatMap((chunk) => Object.values(chunk.works));
  assert.equal(works.length, OTHER_READS.length, "one work for each form");
  for (const [n, change] of OTHER_READS.entries()) change(works[n]);
};

// Cases -------------------------------------------------------------------------------

/** What no old client writes, but the old functions take, each with what the script
 * names. `P1` has a chunk for each work, and the other computer has all in order. */
const chunkOf = (chunks, work) =>
  chunks.find(({ paperPath, works }) => paperPath === P1 && work in works);
const inTarget = (label, change, path = P1) => [
  label,
  ({ targets }) => change(targets[P1], targets),
  { "unreadable records": [1, [path]] },
];
const inManifest = (label, change, kind = "unreadable records") => [
  label,
  ({ citationManifests }) => change(citationManifests[P1]),
  { [kind]: [1, [P1]] },
];
const withoutLetter = (works) => {
  works[101] = works.W101;
  delete works.W101;
};
const OTHER_FORMS = [
  ...["users/12345678", "users/7/items/PPPPPP9", "users/7/items/pppppp99"]
    .concat("users/0/items/PPPPPPP9", "users/7/PPPPPPP9")
    .concat("my/users/7/items/PPPPPPP9", "users/7/collections/P/PPPPPPP9")
    .concat("somebody@example.invalid", "users/7/items/A title of a paper")
    .map((path) =>
      inTarget(path, (value, targets) => (targets[path] = value), path),
    ),
  ...[0, -1, 1.5, "50", 10 ** 12, 2 ** 53, null].map((sequence) =>
    inTarget(
      `the sequence ${JSON.stringify(sequence)}`,
      ({ stamp }) => (stamp.sequence = sequence),
    ),
  ),
  inTarget("a kind of another path", (value) => (value.kind = "collection")),
  inTarget("no value", (value) => delete value.monitored),
  inTarget("a null as value", (value) => (value.monitored = null)),
  inTarget("no stamp", (value) => delete value.stamp),
  inTarget("a device that is no id", ({ stamp }) => (stamp.deviceId = "me")),
  ...[
    ["no targets", (document) => delete document.targets],
    ["targets in a list", (document) => (document.targets = [])],
  ].map((form) => [...form, /^unreadable records: [1-9]/m]),
  inManifest("no OpenAlex work", (value) => delete value.seedOpenAlexId),
  inManifest("9001", (value) => (value.seedOpenAlexId = "9001")),
  inManifest(
    "fewer works than its chunks",
    (value) => value.knownWorkCount--,
    "incomplete manifests",
  ),
  [
    "no number of its works",
    ({ citationManifests }) => delete citationManifests[P1].knownWorkCount,
    /^(incomplete manifests|unreadable records): 1 \(PPPPPPP1\)$/m,
  ],
  [
    "one work in two chunks",
    (document, chunks) => {
      const [first, second] = ["W101", "W102"].map((id) => chunkOf(chunks, id));
      const { firstSeenAt } = second.works.W102;
      const again = firstSeenAt.replace("2026", "2025");
      second.works = { W101: { ...first.works.W101, firstSeenAt: again } };
    },
    { "incomplete manifests": [1, [P1]] },
  ],
  [
    "a citation without its letter",
    (document, chunks) => withoutLetter(chunkOf(chunks, "W101").works),
    { "unreadable records": [1, [P1]], also: ["incomplete manifests"] },
  ],
];

const manyPapers = Array.from({ length: 60 }, (_, n) => paperPath(n + 100));

/**
 * Each case makes what both stores hold. Without the third part the script then removes
 * the old side; with it it refuses and names that. The fourth part goes on from there,
 * and after it the old side is removed.
 */
const CASES = [
  // Everything is there.
  ["all that the snapshots of three computers hold is there", complete],
  [
    "the new store has decided everything anew",
    async (project) => {
      await complete(project);
      await project.decides(3 * HOUR, {
        targets: Object.fromEntries(
          Object.entries(BASE.targets).map(([path, [value]]) => [path, !value]),
        ),
        marks: { W101: true, W102: true, W201: false, W301: false, W302: true },
      });
    },
  ],
  [
    "two accounts have decided the opposite about the same papers",
    async (project) => {
      await complete(project);
      const user = project.other;
      await project.uploads(ONE, OPPOSITE, { user });
      await project.imports(OPPOSITE, { user });
    },
  ],
  [
    "an account without a snapshot, which the new store does not know",
    async (project) => {
      await complete(project);
      await new Computer(project.other, ONE).register();
    },
  ],
  ["nobody has ever used the old side", async () => {}],
  [
    "a snapshot from before the coverage of papers was synchronized",
    async (project) => {
      await complete(project);
      const change = (document) => delete document.coverageRecords;
      await project.uploads(TWO, BASE, { change });
    },
  ],

  // Read and unread are kept and not compared.
  [
    "the new store has the read states of a retired device and of the second account the other way round",
    async (project) => {
      await project.uploads(RETIRED, REVERSED);
      await project.retires(RETIRED);
      await project.uploads(ONE, BASE, { at: -HOUR });
      await project.imports(BASE);
      const user = project.other;
      await project.uploads(ONE, REVERSED, { user });
      await project.imports(BASE, { user });
    },
  ],
  ...Object.entries({
    "a computer": {},
    "an upload that was given up": { givenUp: true },
  }).map(([who, options]) => [
    `${who} has ${OTHER_READS.length} read states in another form`,
    async (project) => {
      await complete(project);
      await project.uploads(ONE, BASE, {
        ...{ change: inOtherForms, limit: 1, ...options },
      });
    },
  ]),

  // Something is missing.
  ...oneMissing,
  [
    "the new store does not know the second account, with a paper of a key twice and many others",
    async (project) => {
      await complete(project);
      const state = edited(({ papers }) => {
        for (const [n, path] of manyPapers.entries())
          papers[path] = { seed: `W${9100 + n}`, works: { W101: [true, 5] } };
      });
      for (const id of [ONE, TWO])
        await project.uploads(id, state, { user: project.other });
    },
    {
      monitoring: [6, Object.keys(BASE.targets)],
      "OpenAlex work": [64, [P1, P2, P3, GROUP, ...manyPapers]],
      "known citations": [68, [P1, P2, P3, GROUP, ...manyPapers]],
    },
  ],
  // `GROUP` has the item key of `P1`, which the new store has.
  [
    "a paper is there only in another library, under the same key",
    async (project) => {
      await project.uploads(
        ONE,
        edited(({ papers }) => (papers[GROUP].seed = "W9001")),
      );
      await project.imports(
        edited(({ targets, papers }) => {
          delete targets[GROUP];
          delete papers[GROUP];
        }),
      );
    },
    {
      monitoring: [1, [GROUP]],
      "OpenAlex work": [1, [GROUP]],
      "known citations": [1, [GROUP]],
    },
  ],
  [
    "one run names every kind, and no read state",
    async (project) => {
      await complete(project);
      const names = ["a paper that is off", "a monitored collection"].concat(
        "a known citation",
      );
      const state = edited((copy) => {
        for (const name of names) EXTRAS[name].state(copy);
        copy.papers[P2].seed = "W9999";
        copy.papers[GROUP].works.W102 = [true, 61];
      }, REVERSED);
      await project.uploads(TWO, state, {
        change({ targets, citationManifests }) {
          targets[P4].stamp.sequence = 0;
          citationManifests[P1].knownWorkCount++;
        },
      });
      await toItsChunk(project, EXTRAS["a chunk that is gone"].sql);
      await project.uploads(
        ONE,
        edited(({ papers }) => (papers[P5] = { seed: "W1", works: W501 })),
        { givenUp: true },
      );
    },
    {
      monitoring: [2, [C2, P1]],
      "OpenAlex work": [1, [P2]],
      "known citations": [1, [P1]],
      [GIVEN_UP]: [1, [P5]],
      "missing chunks": [1, [GROUP]],
      "incomplete manifests": [[1, 2], [P1]],
      "unreadable records": [1, [P4]],
    },
  ],
  ...Object.entries({
    "paper of the same key": `paper_path = '${P3.replace("users/7", "groups/9")}'`,
    document: "document_id = gen_random_uuid()",
    account: "user_id = 'a0000000-0000-4000-8000-000000000002'",
  }).map(([part, set]) => [
    `a chunk that is there for another ${part}`,
    async (project) => {
      await complete(project);
      await new Computer(project.other, TWO).register();
      await project.uploads(TWO, edited(EXTRAS["a chunk that is gone"].state));
      await toItsChunk(
        project,
        `update public.citation_tracker_citation_chunks set ${set}`,
      );
    },
    {
      ...EXTRAS["a chunk that is gone"].missing,
      also: ["incomplete manifests", "unreadable records", GIVEN_UP],
    },
  ]),

  // The old functions take manifests only in an object, so the owner changes them.
  ...Object.entries({
    no: "payload #- '{document,citationManifests}'",
    "a list of": "jsonb_set(payload, '{document,citationManifests}', '[]')",
  }).map(([what, payload]) => [
    `a snapshot has ${what} manifests`,
    async (project) => {
      await complete(project);
      await project.owner.run(
        `update public.citation_tracker_snapshots set payload = ${payload}
         where device_id = '${ONE}'`,
      );
    },
    /^unreadable records: 1 \(/m,
  ]),

  // Which decision counts.
  [
    `${MONITORING.length} orders of decisions on a paper and a collection`,
    monitoringMade,
    {
      monitoring: [
        2 * NOT_HELD.length,
        NOT_HELD.flatMap((n) => [paperPath(n), collectionPath(n)]),
      ],
    },
    async (scripts, project) => {
      for (const n of NOT_HELD)
        await project.decides(3 * HOUR, decideTarget(n, n % 2 > 0));
    },
  ],
  [
    "on(30) is imported, on(50) only stored, and an off(40) is imported afterwards",
    async (project) => {
      await project.uploads(
        ONE,
        edited(({ targets }) => (targets[P1] = [true, 50])),
      );
      await project.imports(BASE);
    },
    { monitoring: [1, [P1]] },
    async (scripts, project) => {
      await project.imports(
        edited(({ targets }) => (targets[P1] = [false, 40, TWO])),
      );
      await refuses(scripts, project, { monitoring: [1, [P1]] }, [EDITOR]);
      await project.imports(
        edited(({ targets }) => (targets[P1] = [true, 50])),
      );
    },
  ],

  // Uploads that were given up. The new store knows the work under another paper, and all
  // of the second account's in the first one.
  [
    "an upload that was given up has a citation without its letter",
    async (project) => {
      await complete(project);
      await project.uploads(ONE, REVERSED, {
        change: (document, chunks) =>
          withoutLetter(chunks.find(({ works }) => works.W101).works),
        givenUp: true,
      });
    },
    /^unreadable records: 1 \(/m,
  ],
  ...Object.entries({
    "of a computer": async (project, state) => {
      await complete(project);
      await project.uploads(ONE, state, { givenUp: true });
      return project.user;
    },
    "of an account without a snapshot": async (project, state) => {
      const user = project.other;
      await complete(project);
      await project.imports(state);
      await project.uploads(ONE, state, { user, givenUp: true });
      await project.imports(BASE, { user });
      return user;
    },
  }).map(([whose, make]) => {
    const state = edited(({ papers }) => {
      papers[P1].works.W201 = [true, 9];
      papers[P5] = { seed: "W9005", works: W501 };
    });
    return [
      `an upload ${whose} that was given up has citations that the new store does not know`,
      async (project) => (project.gave = await make(project, state)),
      { [GIVEN_UP]: [2, [P1, P5]] },
      (scripts, project) => project.imports(state, { user: project.gave }),
    ];
  }),
  [
    "an upload that was given up has a chunk without works, by the owner",
    async (project) => {
      await complete(project);
      await project.uploads(ONE, edited(EXTRAS["a chunk that is gone"].state), {
        givenUp: true,
      });
      await toItsChunk(
        project,
        "update public.citation_tracker_citation_chunks set payload = payload - 'works'",
      );
    },
    { "unreadable records": [1, [P3]] },
  ],
  [
    "a snapshot and an upload that was given up have a citation that the new store does not know",
    async (project) => {
      await complete(project);
      const state = (sequence) =>
        edited(({ papers }) => (papers[P1].works.W201 = [true, sequence]));
      await project.uploads(ONE, state(9));
      await project.uploads(ONE, state(90), { givenUp: true });
    },
    { "known citations": [1, [P1]], [GIVEN_UP]: [1, [P1]] },
  ],
  [
    "an account that the new store does not know has only an upload that was given up",
    async (project) => {
      await complete(project);
      await project.uploads(ONE, ONLY_W501, {
        user: project.other,
        givenUp: true,
      });
    },
    { [GIVEN_UP]: [1, [P5]] },
    (scripts, project) => project.imports(ONLY_W501, { user: project.other }),
  ],
];

const caseOf = ([name, make, missing, goOn]) => [
  `Old tables: ${name}: ${missing ? `refused${goOn ? ", then removed" : ""}` : "removed"}`,
  async (scripts, project) => {
    await make(project);
    if (missing) {
      await refuses(scripts, project, missing);
      if (!goOn) return;
      await goOn(scripts, project);
    }
    await removes(scripts, project, {
      compared: make === complete ? COMPARED : {},
    });
  },
];

const PROC = "from pg_proc where proname ~ '^citation_tracker_(?!sync_)'";
/** The functions that the baseline has today and that a project of that time got from
 * the migrations. */
const FROM_MIGRATIONS = [
  ...["maintain_storage(uuid)", "storage_summary(uuid)", "check_contract()"],
];
/** What a project of that time has, by the number of its migrations. */
const AGES = {
  "without a migration": [0, 5],
  "with the migrations 001 to 003": [3, 8, "storage_summary()"],
  "with all migrations": [7, 8, "storage_summary(p_device_id uuid)"],
};
async function aged({ admin, owner, cluster, name }, [count, functions, one]) {
  for (const signature of FROM_MIGRATIONS)
    await owner.run(`drop function public.citation_tracker_${signature}`);
  const folder = join(root, "supabase/migrations");
  const files = (await readdir(folder)).sort();
  assert.equal(files.length, 7);
  for (const file of files.slice(0, count))
    await cluster.applyFile(name, join(folder, file));
  const there = await admin.json(
    `select json_agg(proname || '(' || pg_get_function_identity_arguments(oid) || ')') ${PROC}`,
  );
  assert.equal(there.length, functions, `${there}`);
  assert(!one || there.includes(`citation_tracker_${one}`), `${there}`);
}

/**
 * What the program shows after a removal otherwise than an old computer had decided it
 * last. Each row is about one citation of a paper of its own: `one` and `two` are its read
 * states in the snapshots of these computers, `chunk` that in an upload of the first one
 * that was given up, and `now` what was imported, `one` if it is left out. `decided` is a
 * mark before the removal, `after` one that arrives later, both of the citation or, with
 * `other`, of another version of the work. `shows` is what the new store has of the
 * citation, and `kept` what the query of the guide finds, `[value, counter, computer,
 * whether a snapshot names it]`.
 */
const KEPT_ALONE = {
  "unread, and the new store has it as quiet": {
    ...{ one: [UNREAD, 40], now: [READ, 5], shows: READ },
    kept: [[UNREAD, 40, ONE, true]],
  },
  "read, and the new store has it as an alert": {
    ...{ one: [READ, 40], now: [UNREAD, 5], shows: UNREAD },
    kept: [[READ, 40, ONE, true]],
  },
  // Under one counter the computer that decided is the later one, not the uploader.
  "read by the computer that counts more, under one counter": {
    ...{ one: [READ, 40, TWO], two: [UNREAD, 40, ONE], shows: READ },
    kept: [
      [READ, 40, ONE, true],
      [UNREAD, 40, TWO, true],
    ],
    first: TWO,
  },
  "nothing in an upload that was given up": {
    ...{ one: [READ, 40], chunk: [UNREAD, 90], none: true, shows: READ },
    kept: [
      [READ, 40, ONE, true],
      [null, null, ONE, false],
    ],
  },
  "read in an upload that was given up": {
    ...{ one: [UNREAD, 40], chunk: [READ, 90], shows: UNREAD },
    kept: [
      [READ, 90, ONE, false],
      [UNREAD, 40, ONE, true],
    ],
  },
  // The client alone knows the versions of a work: it shows the citation as read.
  "unread after another version was marked read": {
    ...{
      one: [UNREAD, 40],
      decided: [READ, -HOUR],
      other: true,
      shows: UNREAD,
    },
    kept: [[UNREAD, 40, ONE, true]],
  },
  "unread before an earlier mark arrives": {
    ...{ one: [UNREAD, 40], after: [READ, -HOUR], shows: READ },
    kept: [[UNREAD, 40, ONE, true]],
  },
  "unread, and a clock that runs ahead marks read": {
    ...{ one: [UNREAD, 40, TWO], decided: [READ, 1], shows: READ },
    kept: [[UNREAD, 40, ONE, true]],
  },
  "read and unread under one stamp": {
    ...{
      one: [READ, 40],
      two: [UNREAD, 40],
      shows: READ,
    },
    kept: [
      [READ, 40, ONE, true],
      [UNREAD, 40, TWO, true],
    ],
  },
};

/** Ways to a role `trouble` that could delete the kept decisions, without any right on
 * the table itself. */
const CAN_DELETE = {
  "with a login":
    "create role trouble login bypassrls in role pg_write_all_data",
  "without a login": "create role trouble bypassrls in role pg_write_all_data",
  "by another role":
    "create role writers in role pg_write_all_data; create role trouble bypassrls in role writers",
  "a member of the owner that neither inherits from it nor can act as it":
    "create role trouble bypassrls in role pg_write_all_data; grant postgres to trouble with inherit false, set false",
  "the first of two by name":
    "create role zealous bypassrls in role pg_write_all_data; create role trouble bypassrls in role pg_write_all_data",
};
/** Roles that could not, or that count as the owner; they are there all the time. */
const CANNOT_DELETE = {
  "a superuser":
    "create role chief superuser bypassrls in role pg_write_all_data",
  "inherits from the owner, by another role":
    "create role team in role postgres; create role heir bypassrls in role pg_write_all_data; grant team to heir with inherit true, set false",
  "can act as the owner":
    "create role actor bypassrls in role pg_write_all_data; grant postgres to actor with inherit false, set true",
  "can act as the owner over another role":
    "create role crew; grant postgres to crew with inherit false, set true; create role mate bypassrls in role pg_write_all_data; grant crew to mate with inherit false, set true",
  "may write every table, but row level security binds it":
    "create role writer login in role pg_write_all_data",
  // As itself it has no right, and as the other role no BYPASSRLS.
  "can only act as the role that may write every table":
    "create role outsider bypassrls noinherit in role pg_write_all_data",
};

/** Objects that somebody has made on the old side. */
const FOREIGN = [
  ...OLD_TABLES.map(
    (table) => `view probe.v as select count(*) from public.${table}`,
  ),
  "table probe.t (id uuid references public.citation_tracker_accounts)",
  "table probe.t (row public.citation_tracker_devices)",
  "view probe.v as select public.citation_tracker_register_device(null, null, null, null)",
  "function probe.f(public.citation_tracker_snapshots) returns int language sql as 'select 1'",
];

const NEW_TABLES = `select json_agg(relname order by relname) from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r'
    and relname ~ '^citation_tracker_sync_'`;

const productCases = [
  // First, because it takes as long as all others together.
  [
    "Old tables: the new synchronization passes its own tests on this database before and after the removal",
    async (scripts, project) => {
      await complete(project);
      const names = await passing(project, { beside: true });
      await removes(scripts, project);
      assert.deepEqual(
        (await passing(project)).filter((name) => name !== ALONE),
        names,
        "the same tests",
      );
    },
  ],
  ...CASES.map(caseOf),
  [
    `Old tables: ${OTHER_FORMS.length} uploads in another form, one after the other: refused, then removed`,
    async (scripts, project) => {
      await complete(project);
      const upload = async (options) => {
        await project.uploads(ONE, BASE, { ...options, limit: 1 });
        await new Computer(project.user, ONE).maintain();
      };
      for (const [label, change, missing] of OTHER_FORMS)
        try {
          await upload({ change });
          await refuses(scripts, project, missing, [EDITOR]);
        } catch (error) {
          error.message = `${label}: ${error.message}`;
          throw error;
        }
      await upload();
      await removes(scripts, project);
    },
  ],
  ...Object.entries(AGES).map(([name, age]) => [
    `Old tables: a project ${name}: removed`,
    async (scripts, project) => {
      await aged(project, age);
      await complete(project);
      await removes(scripts, project);
    },
  ]),
  [
    "Old tables: all overloads of the old functions go",
    async (scripts, project) => {
      // The summary of migration 003 beside that of 005, and one nobody knows.
      await project.cluster.applyFile(
        project.name,
        join(root, "supabase/migrations/202608310003_add_storage_summary.sql"),
      );
      await project.owner.run(
        `create function public.citation_tracker_put_snapshot(p_device_id uuid)
         returns public.citation_tracker_snapshots language sql
         as 'select null::public.citation_tracker_snapshots'`,
      );
      assert.equal(await project.admin.run(`select count(*) ${PROC}`), "10");
      await complete(project);
      await removes(scripts, project);
    },
  ],
  [
    "Old tables: the new synchronization was never set up: refused",
    async (scripts, project) => {
      assert.equal(await project.admin.json(NEW_TABLES), null);
      await project.uploads(ONE, BASE);
      await refuses(scripts, project, /new synchronization/i);
    },
    WITHOUT_NEW,
  ],
  [
    "Old tables: any one table of the new synchronization is missing: refused",
    async (scripts, project) => {
      await complete(project);
      const tables = await project.admin.json(NEW_TABLES);
      assert.equal(tables.length, 7);
      for (const table of tables) {
        await project.owner.run(`alter table public.${table} rename to away`);
        await refuses(scripts, project, /new synchronization/i, [EDITOR]);
        await project.owner.run(`alter table public.away rename to ${table}`);
      }
      await removes(scripts, project);
    },
  ],
  [
    "Old tables: psql does the same, a second run refuses, and the old version finds nothing",
    async (scripts, project) => {
      await complete(project);
      const { user } = project;
      const joined = await user.join();
      const { rows } = await user.rows();
      await removes(scripts, project, { way: PSQL, compared: COMPARED });
      await refuses(scripts, project, /\bold\b/i);
      const old = new Computer(user, ONE);
      await refused(old.pass(BASE), "42883", "an old upload");
      await refused(
        project.first.run("select 1 from public.citation_tracker_snapshots"),
        "42P01",
        "an old reading",
      );
      assert.deepEqual(await user.join(), joined, "the same document");
      assertRows((await user.rows()).rows, rows, "the rows of the new store");

      // The setup SQL does not run over itself, but beside the kept decisions.
      const kept = await project.kept();
      await project.owner.run(
        `do $$ declare name text; begin
           foreach name in array array(
             select 'table if exists ' || oid::regclass from pg_class
             where relname ~ '^citation_tracker_sync_' and relkind = 'r'
             union all select 'function if exists ' || oid::regprocedure from pg_proc
             where proname ~ '^citation_tracker_sync_')
           loop execute 'drop ' || name || ' cascade'; end loop;
         end $$`,
      );
      await project.cluster.applyFile(project.name, PRODUCT);
      assert.deepEqual(await project.kept(), kept, "set up anew");
      await user.join();
    },
  ],
  [
    "Old tables: the query of the guide finds the decisions that the program does not show after the removal",
    async (scripts, project) => {
      const rows = Object.entries(KEPT_ALONE).map(([name, row], at) => {
        const n = at + 21;
        return {
          name,
          n,
          version: `W${4000 + n}`,
          work: `W${3000 + n}`,
          ...row,
        };
      });
      const state = (...sources) => {
        const made = { targets: {}, papers: {} };
        for (const row of rows) {
          const source = sources.find((name) => row[name]);
          if (source) citation(made, row.n, row[source]);
        }
        // Monitored, and one work read under one paper and unread under another.
        for (const path of [P1, C1]) made.targets[path] = [ON, 50, TWO];
        for (const path of [P1, P2])
          made.papers[path] = {
            seed: path === P1 ? "W9001" : "W9002",
            works: { W101: [path === P1, 60 + (path === P1 ? 1 : 0)] },
          };
        return made;
      };
      await project.uploads(TWO, state("two"));
      await project.uploads(ONE, state("one"));
      await project.uploads(ONE, state("chunk", "one"), {
        change(document, chunks) {
          for (const { none, work } of rows)
            for (const { works } of none ? chunks : [])
              if (work in works) delete works[work].read;
        },
        givenUp: true,
      });
      await project.imports(state("now", "one"));
      // Another account has the same papers and works.
      const user = project.other;
      await project.uploads(ONE, state("one"), { user });
      await project.imports(state("one"), { user });
      const mark = async (source) => {
        for (const row of rows.filter((one) => one[source])) {
          const [value, at] = row[source];
          const work = row.other ? row.version : row.work;
          await project.decides(at, { marks: { [work]: value } });
        }
      };
      await mark("decided");
      await project.decides(1, { targets: { [P1]: OFF, [C1]: OFF } });
      await removes(scripts, project);
      await mark("after");

      const { rows: now } = await project.user.rows();
      const markOf = (id) => now.works.find((row) => row.id === id)?.mark;
      const found = async (path) => {
        const answer = (await project.lookUp(keyOf(path))).filter(
          (row) => row.path === path,
        );
        const users = answer.map((row) => row.user_id);
        assert.deepEqual(
          users.filter((id, at) => id !== users[at - 1]).sort(),
          [project.user.id, user.id].sort(),
          `${path}: the lines of each account stand together`,
        );
        return answer.filter((row) => row.user_id === project.user.id);
      };
      for (const { name, n, work, version, other, ...row } of rows) {
        const { shows, kept, first } = row;
        const path = paperPath(n);
        const { alert } = now.relationships.find((row) => row.paper === path);
        assert.equal(markOf(work)?.value ?? !alert, shows, `${name}: shown`);
        if (other) assert.equal(markOf(version).value, READ, name);
        const answer = await found(path);
        assert.deepEqual(
          answer
            .map((row) => [
              ...[row.decision, row.counter, row.device_name],
              row.named_at && Date.parse(row.named_at),
            ])
            // Under one stamp the query leaves the order open.
            .sort((a, b) => b[1] - a[1] || b[0] - a[0]),
          kept.map(([value, counter, id, named]) => [
            ...[value, counter, nameOf(id), named ? WRITTEN : null],
          ]),
          name,
        );
        assert.equal(answer[0].counter, kept[0][1], "the latest is the first");
        if (first) assert.equal(answer[0].decided_by, first, name);
        for (const row of answer) {
          assert.equal(row.work, work, name);
          assert(row.written_at, name);
        }
      }
      for (const path of [P1, C1]) {
        const { monitored } = [...now.papers, ...now.collections].find(
          (row) => row.path === path,
        );
        assert.equal(monitored.value, OFF);
        const answer = (await found(path)).filter((row) => row.work === null);
        assert.deepEqual(
          answer
            .map((row) => [row.decision, row.counter, row.device_name])
            .sort(),
          [ONE, TWO].map((id) => [ON, 50, nameOf(id)]),
          path,
        );
        for (const row of answer)
          assert.equal(Date.parse(row.written_at), WRITTEN, path);
      }
      for (const [path, value, counter] of [
        [P1, READ, 61],
        [P2, UNREAD, 60],
      ])
        assert.deepEqual(
          (await found(path))
            .filter((row) => row.work === "W101")
            .map((row) => [row.decision, row.counter]),
          [[value, counter]],
          "one work under two papers",
        );
    },
  ],
  [
    "Old tables: nobody but the owner has a right on the kept decisions, and they stay when their account is deleted",
    async (scripts, project) => {
      await complete(project);
      await project.uploads(ONE, BASE, { user: project.other });
      await project.imports(BASE, { user: project.other });
      // Supabase gives rights on a new table to the three roles, and somebody to all, to
      // a role of its own, and to one that may pass its right on, in every schema.
      const [keeper, reader] = GRANTEES;
      for (const grant of [
        "in schema public grant all on tables to public",
        `in schema public grant truncate on tables to ${keeper}`,
        `grant select on tables to ${reader} with grant option`,
      ])
        await project.owner.run(
          `alter default privileges for role postgres ${grant}`,
        );
      await removes(scripts, project);
      const table = `'public.${KEPT}'::regclass`;
      assert.deepEqual(
        await project.admin.json(
          `select json_build_object(
             'columns', (select json_agg(attname order by attnum) from pg_attribute
               where attrelid = ${table} and attnum > 0 and not attisdropped),
             'security', (select relrowsecurity from pg_class where oid = ${table}),
             'rights', (select json_agg(role || ' ' || kind)
               from unnest('{anon,authenticated,service_role}'::text[]) role,
                 unnest('{select,insert,update,delete,truncate,references,trigger,maintain}'::text[]) kind
               where has_table_privilege(role, ${table}, kind)
                 or kind in ('select', 'insert', 'update', 'references')
                   and has_any_column_privilege(role, ${table}, kind)),
             'others', (select json_agg(
                 coalesce(rolname, 'public') || ' ' || privilege_type
                 order by rolname, privilege_type)
               from pg_class c cross join aclexplode(c.relacl)
                 left join pg_roles r on r.oid = grantee
               where c.oid = ${table} and grantee <> relowner),
             'published', (select json_agg(prpubid) from pg_publication_rel
               where prrelid = ${table}))`,
        ),
        {
          ...{ columns: COLUMNS, security: true, rights: null, others: null },
          published: null,
        },
      );
      // Somebody without a right on the table may delete accounts.
      const kept = await project.kept();
      const { admin, user } = project;
      assert(kept.some((row) => row.user_id === user.id));
      await admin.run("grant select, delete on auth.users to service_role");
      const server = await project.connect();
      await server.run("set role service_role");
      await refused(server.run(`delete from public.${KEPT}`), "42501", "it");
      const account = `from auth.users where id = '${user.id}'`;
      await server.run(`delete ${account}`);
      assert.equal(await admin.run(`select count(*) ${account}`), "0");
      assert.deepEqual(await project.kept(), kept, "every decision stays");
    },
  ],
  [
    `Old tables: ${Object.keys(CAN_DELETE).length} times a role could delete the kept decisions: refused; ${Object.keys(CANNOT_DELETE).length} that could not or count as the owner, and those of Supabase: removed`,
    (scripts) =>
      // Every script in a cluster sees its roles, so these have one of their own.
      withCluster({}, async (cluster) => {
        const projects = new Projects(cluster);
        await projects.prepare();
        await projects.with(async (project) => {
          const { admin } = project;
          const make = (roles) => admin.run(`do $$ begin ${roles}; end $$`);
          await complete(project);
          await make(MAKE_SUPABASE_ROLES);
          await make(Object.values(CANNOT_DELETE).join(";"));
          for (const [label, roles] of Object.entries(CAN_DELETE))
            try {
              await make(roles);
              await refuses(
                scripts,
                project,
                /^Nothing was removed: the role trouble could delete the kept decisions\. Take away its right to write every table, or leave the old tables\.$/,
              );
            } catch (error) {
              error.message = `${label}: ${error.message}`;
              throw error;
            } finally {
              await admin.run("drop role if exists trouble, writers, zealous");
            }
          await removes(scripts, project);

          // What the roles can really do.
          const kept = await project.kept();
          const tries = async (role, ...statements) => {
            await admin.run(`set session authorization ${role}`);
            try {
              for (const statement of statements) await admin.run(statement);
            } finally {
              await admin.run("reset session authorization");
            }
          };
          const table = `public.${KEPT}`;
          const deletes = `delete from ${table}`;
          await tries("writer", deletes);
          await tries("writer", `update ${table} set decisions = null`);
          for (const [role, statement] of [
            ["writer", `truncate ${table}`],
            ["outsider", deletes],
            ["outsider", `truncate ${table}`],
          ])
            await refused(tries(role, statement), "42501", role);
          await tries("outsider", "set role pg_write_all_data", deletes);
          assert.deepEqual(await project.kept(), kept, "nothing is deleted");
          await make(CAN_DELETE["without a login"]);
          await tries("trouble", deletes);
          assert.deepEqual(await project.kept(), [], "and this one could");
        });
      }),
  ],
  [
    "Old tables: a table with the name of the new one is there: an error, then removed",
    async (scripts, project) => {
      await complete(project);
      await project.owner.run(
        `create table public.${KEPT} as select 'mine' as decisions`,
      );
      const before = await project.picture();
      for (const way of WAYS) {
        const result = await project.run(scripts.removal, way);
        assert(["P0001", "42P07"].includes(result.state), result.state);
        assert(result.message.includes(KEPT), result.message);
        assertNotRemoved(result.shown);
        assert.notEqual(result.left, "idle in transaction");
        assertSame(await project.picture(), before, way);
      }
      await project.owner.run(`drop table public.${KEPT}`);
      await removes(scripts, project);
    },
  ],
  [
    "Old tables: a second run in the same psql session does not show the report of the first",
    async (scripts, project) => {
      await complete(project);
      const { removal } = scripts;
      const result = await project.run(`${removal}\n${removal}`, PSQL);
      const shown = lastTable(result.shown)
        .map(({ item, value }) => `${item} ${value}`)
        .join("\n");
      assertRefused({ ...result, shown }, /\bold\b/i);
    },
  ],
  [
    "Old tables: a transaction at REPEATABLE READ or SERIALIZABLE: refused, then removed",
    async (scripts, project) => {
      await complete(project);
      const setting = `alter database ${project.name}`;
      for (const level of ["repeatable read", "serializable"]) {
        await project.owner.run(
          `${setting} set default_transaction_isolation = '${level}'`,
        );
        await refuses(scripts, project, /isolation/i);
      }
      await project.owner.run(`${setting} reset default_transaction_isolation`);
      await removes(scripts, project);
    },
  ],
  [
    "Old tables: a role that sees no row for the policies, and could drop the tables, gets an error",
    async (scripts, project) => {
      await project.uploads(ONE, BASE);
      for (const table of OLD_TABLES)
        await project.owner.run(
          `alter table public.${table} force row level security`,
        );
      const session = await project.connect(BOUND);
      assert.equal(
        await session.run(
          "select count(*) from public.citation_tracker_snapshots",
        ),
        "0",
      );
      const before = await project.picture();
      for (const way of WAYS) {
        const result = await project.run(scripts.removal, way, BOUND);
        assert.equal(result.state, "42501", result.message);
        assertNotRemoved(result.shown);
        assertSame(await project.picture(), before, way);
      }
    },
  ],
  ...[
    ["has a decision of its own: refused", "commit", { monitoring: [1, [P4]] }],
    ["has a read state of its own, which is kept: removed", "commit"],
    ["is rolled back: removed", "rollback"],
  ].flatMap(([name, end, missing]) =>
    WAYS.map((way) => [
      `Old tables: ${way} waits for an open write, which ${name}`,
      async (scripts, project) => {
        await complete(project);
        const before = await project.before();
        await project.first.run("begin");
        const held = end === "commit" && !missing;
        await new Computer(project.user, ONE).pass(
          edited(({ targets, papers }) => {
            // In a chunk of its own.
            if (held) papers[P3].works.W301 = [UNREAD, 90];
            else targets[P4] = [false, 90];
          }),
        );
        if (held) {
          const { decisions } = await project.before(project.first);
          assert.equal(decisions.length, before.decisions.length + 1);
          before.decisions = decisions;
        }
        const { pid, ended } = await project.start(scripts.removal, way);
        const holder = await project.first.pid();
        assert(await waitsBehind(project.admin, pid, holder, ended), "waits");
        await project.first.run(end);
        const result = await ended;
        if (!missing)
          return assertRemoved(scripts, project, before, result, COMPARED);
        assertRefused(result, missing);
        assert.equal(
          await project.admin.run(
            `select generation from public.citation_tracker_snapshots where device_id = '${ONE}'`,
          ),
          "2",
          "the upload is there",
        );
        assertSame(
          withoutOld(await project.picture()),
          withoutOld(before.picture),
          "the new side is as before",
        );
      },
    ]),
  ),
  [
    "Old tables: an upload that comes while the script waits fails at its computer, or the script does",
    async (scripts, project) => {
      await complete(project);
      const before = await project.before();
      // A reader holds the last thing that an upload writes.
      const reader = await project.connect("postgres");
      await reader.run("begin");
      await reader.run(
        "select count(*) from public.citation_tracker_snapshots",
      );
      const { pid, ended } = await project.start(scripts.removal);
      assert(
        await waitsBehind(project.admin, pid, await reader.pid(), ended),
        "the script waits for the reader",
      );
      const acting = await project.second.pid();
      const upload = new Computer(project.user.on(project.second), ONE)
        .pass(edited(({ targets }) => (targets[P4] = [false, 90])))
        .then(
          () => undefined,
          (error) => error,
        );
      const waited = await waitsBehind(project.admin, acting, pid, upload);
      await reader.run("commit");
      const [result, error] = [await ended, await upload];
      assert(waited || !error, "the upload waits, or it was before the lock");
      if (result.state === "00000") {
        assert(error, "an upload that is lost has failed at its computer");
        await assertRemoved(scripts, project, before, result);
      } else {
        // 40P01: each waited for the other, and PostgreSQL ended the script.
        if (result.state !== "40P01")
          assertRefused(result, { monitoring: [1, [P4]] });
        assert.equal(error, undefined, "the upload is there");
      }
      assertSame(
        withoutOld(await project.picture()),
        withoutOld(before.picture),
        "the new side is as before",
      );
    },
  ],
  [
    "Old tables: an object that somebody made on the old side stops the script, and stays",
    async (scripts, project) => {
      await complete(project);
      await project.owner.run("create schema probe");
      for (const object of FOREIGN) {
        await project.owner.run(`create ${object}`);
        const before = await project.picture();
        for (const way of WAYS) {
          const { state, left, shown } = await project.run(
            scripts.removal,
            way,
          );
          assertNotRemoved(shown);
          assert(["P0001", "2BP01"].includes(state), `${object}: ${state}`);
          assert.notEqual(left, "idle in transaction");
          assertSame(await project.picture(), before, `${object}, ${way}`);
        }
        const [, name] = /^(\w+ probe\.\w+)/.exec(object);
        await project.owner.run(`drop ${name}`);
      }
      await removes(scripts, project);
    },
  ],
  [
    "Old tables: 400 papers with 100,000 citations in three snapshots: removed",
    async (scripts, project) => {
      const large = (sequence) => {
        const state = { targets: {}, papers: {} };
        for (let n = 1; n <= 400; n++) {
          target(state, n, [n % 5 > 0, sequence]);
          const works = {};
          for (let work = 0; work < 250; work++)
            works[`W${n * 200 + work}`] = [work % 3 > 0, sequence];
          state.papers[paperPath(n)] = { seed: `W${900000 + n}`, works };
        }
        return state;
      };
      await project.uploads(RETIRED, large(5));
      await project.uploads(ONE, large(7));
      await project.uploads(TWO, large(7));
      await project.imports(large(7));
      const before = await project.before();
      const size = (tables) =>
        project.admin.run(
          `select pg_size_pretty(sum(pg_total_relation_size('public.' || t)))
           from unnest('{${tables.join(",")}}'::text[]) t`,
        );
      const old = await size(OLD_TABLES);
      const { removal } = scripts;
      const started = Date.now();
      const result = await project.run(removal);
      console.log(`      the large account took ${Date.now() - started} ms`);
      await assertRemoved(scripts, project, before, result, {
        ...{ papers: 400, collections: 400, citations: 100_000 },
      });
      console.log(`      ${old} of old tables, ${await size([KEPT])} kept`);
    },
  ],
];

/** Counts every right of the project, so it holds only without the old side. */
const ALONE =
  "S4: the only rights are the four functions and reading `accounts`";

/** Runs the cases of `npm run test:server` on this database, but for those that make a
 * database of their own; answers their names. */
async function passing(project, { beside = false } = {}) {
  class OwnDatabase extends Error {}
  const server = new Server(
    {
      connect: (database, login) => project.connect(login),
      createDatabase() {
        throw new OwnDatabase();
      },
    },
    project.name,
  );
  server.file = PRODUCT;
  await server.open();
  const passed = [];
  for (const [name, action] of [
    ...mergeCases,
    ...pushPullCases,
    ...accessCases,
    ...summaryHistoryCases,
  ]) {
    if (beside && name === ALONE) continue;
    try {
      await action(server);
      passed.push(name);
    } catch (error) {
      if (error instanceof OwnDatabase) continue;
      throw new Error(
        `${beside ? "before" : "after"} the removal, ${name}: ${error.message}`,
        { cause: error },
      );
    }
  }
  assert(beside || passed.includes(ALONE), "the case of the rights has run");
  assert(passed.length > 30, `${passed.length} cases have run`);
  return passed;
}

// Without the script ----------------------------------------------------------------

/** What another hand could do to the new side or to `auth`, and a picture must show. */
const TOUCHED = [
  "revoke select on public.citation_tracker_sync_accounts from authenticated",
  "grant execute on function public.citation_tracker_sync_join() to anon",
  "alter function public.citation_tracker_sync_pull volatile",
  "drop policy citation_tracker_sync_accounts_select_own on public.citation_tracker_sync_accounts",
  "alter table public.citation_tracker_sync_works disable row level security",
  "alter publication supabase_realtime drop table public.citation_tracker_sync_accounts",
  "drop index public.citation_tracker_sync_works_revision",
  "alter table public.citation_tracker_sync_works drop constraint citation_tracker_sync_works_account_fkey",
  "alter table public.citation_tracker_sync_works alter column title set not null",
  "delete from public.citation_tracker_sync_history",
  "update public.citation_tracker_sync_works set mark = not mark where work = 5",
  "select nextval('public.citation_tracker_sync_batches_id_seq')",
  "drop function public.citation_tracker_sync_summary",
  "create or replace function auth.uid() returns uuid language sql stable as 'select null::uuid'",
  "update auth.users set email = null",
  "alter default privileges for role postgres in schema public revoke all on tables from anon",
  "revoke usage on schema extensions from anon",
  "drop extension pgcrypto",
  "drop publication supabase_realtime",
];

const harnessCases = [
  [
    "Harness: the old functions take a state, and its import and later decisions make these rows",
    async (scripts, project) => {
      await complete(project);
      await project.imports(
        edited(({ targets }) => (targets[C2] = [false, 11])),
        { added: { [C2]: 5 } },
      );
      await project.decides(HOUR, {
        targets: { [P1]: false },
        marks: { W101: true },
      });
      const { rows } = await project.user.rows();
      const short = (row, { value, stamp }) => [
        (row.path ?? row.id).split("/").at(-1),
        value,
        stamp.sequence > 1e12 ? "time" : stamp.sequence,
      ];
      const time = "time";
      assert.deepEqual(
        [...rows.collections, ...rows.papers.filter((row) => row.monitored)]
          .map((row) => short(row, row.monitored))
          .sort(),
        [
          ...[
            ["CCCCCCC1", true, 10],
            ["CCCCCCC2", true, time],
          ],
          ...[
            ["PPPPPPP1", false, time],
            ["PPPPPPP1", true, 12],
          ],
          ...[
            ["PPPPPPP2", false, 31],
            ["PPPPPPP4", true, 32],
          ],
        ],
      );
      assert.deepEqual(
        rows.papers.map(({ path, seed }) => [path, seed]).sort(),
        [
          ...[
            [GROUP, "W9004"],
            [P1, "W9001"],
            [P2, "W9002"],
          ],
          ...[
            [P3, "W9003"],
            [P4, undefined],
          ],
        ],
      );
      assert.deepEqual(
        rows.relationships
          .map(({ paper, work, alert }) => [paper, work, alert])
          .sort(),
        [
          ...[
            [GROUP, "W102", false],
            [P1, "W101", false],
            [P1, "W102", true],
          ],
          ...[
            [P2, "W101", true],
            [P2, "W201", false],
            [P2, "W202", true],
          ],
          ...[
            [P3, "W301", false],
            [P3, "W302", true],
          ],
        ],
      );
      assert.deepEqual(
        rows.works.map((row) => short(row, row.mark)),
        [["W101", true, time]],
      );
      assert.deepEqual(
        await project.admin.json(
          `select json_agg(json_build_array(left(device_id::text, 1),
             (select count(*) from jsonb_object_keys(payload #> '{document,targets}')),
             (select sum((value ->> 'knownWorkCount')::int)
              from jsonb_each(payload #> '{document,citationManifests}')))
             order by updated_at, device_id)
           from public.citation_tracker_snapshots`,
        ),
        [
          ["3", 6, 4],
          ["1", 6, 8],
          ["2", 6, 8],
        ],
      );
    },
  ],
  [
    "Harness: both ways show the last table, the error and an open transaction",
    async (scripts, project) => {
      const table = "select 'a' as item, E'b|c\\nd' as value";
      for (const way of WAYS) {
        const good = await project.run(
          `begin; select 1 as other; commit;\n-- it's a comment;\n${table};\n`,
          way,
        );
        assert.deepEqual([good.state, good.left], ["00000", "idle"], way);
        assert.deepEqual(lastTable(good.shown), [
          { item: "a", value: "b|c\nd" },
        ]);
        const bad = await project.run(
          `begin; create table public.t (); do $$ begin raise exception E'why: %\\nPlace: here', 1; end $$; commit; ${table};`,
          way,
        );
        assert.deepEqual(
          [bad.state, bad.message],
          ["P0001", "why: 1\nPlace: here"],
          way,
        );
        const open = await project.run(`begin; ${table};`, way);
        assert.equal(open.left, "idle in transaction", way);
      }
      const last = await project.run(`begin; ${table}; commit;`);
      assert.throws(() => lastTable(last.shown), /gives no table/);
      assert.equal(
        await project.admin.run("select to_regclass('public.t') is null"),
        "t",
      );
      // Only psql goes on after an error.
      for (const way of WAYS) {
        await project.run(
          "select 1 / 0; create table if not exists t2 ()",
          way,
        );
        assert.equal(
          await project.admin.run("select to_regclass('public.t2') is null"),
          way === EDITOR ? "t" : "f",
        );
      }
    },
  ],
  [
    `Harness: a picture shows ${TOUCHED.length} changes of the new side and of \`auth\`, and the old names come from the catalog`,
    async (scripts, project) => {
      await complete(project);
      let before = withoutOld(await project.picture());
      assertSame(withoutOld(await project.picture()), before, "it stands");
      for (const change of TOUCHED) {
        await project.admin.run(change);
        const after = withoutOld(await project.picture());
        assert.throws(() => assertSame(after, before), change);
        before = after;
      }
      for (const table of OLD_TABLES)
        assert(scripts.oldNames.includes(table), table);
      assert.equal(
        scripts.oldNames.filter((name) => !isOld(name)).length,
        0,
        "the old form is that of every old name",
      );
      assert(
        FUNCTIONS.every(
          (name) => !isOld(`function public.citation_tracker_sync_${name}()`),
        ),
      );
      assert((await project.left(scripts.oldNames)).length > 12);
    },
  ],
];

export { harnessCases, productCases };
