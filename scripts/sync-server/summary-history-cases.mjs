// S6 and S7: what two sides compare, and what a push keeps of the old values.
import assert from "node:assert/strict";
import {
  canonicalJson,
  clone,
  collectionPath,
  DEVICES,
  mergeAll,
  paperPath,
  sample,
  summarize,
  WRITERS,
} from "./client.mjs";

const TIME = "2026-12-20T12:00:00.000Z";
const EARLIER = "2026-12-19T12:00:00.000Z";
// The third paper has no relationship, so it can also be missing or without a seed.
const base = mergeAll([sample(1), sample(2), { papers: sample(3).papers }]);

/** Each makes one side differ in one thing. */
const DIFFERENCES = {
  "a collection is missing": (b) => b.collections.pop(),
  "a paper is missing": (b) => b.papers.pop(),
  "a relationship is missing": (b) => b.relationships.pop(),
  "a work is missing": (b) => b.works.pop(),
  "the sequence of a collection": (b) =>
    b.collections[0].monitored.stamp.sequence++,
  "the sequence of a monitored paper": (b) =>
    b.papers[0].monitored.stamp.sequence++,
  "the sequence of a check": (b) => b.papers[0].lastCheck.stamp.sequence++,
  "the sequence of a coverage": (b) => b.papers[0].coverage.stamp.sequence++,
  "the sequence of a mark": (b) => b.works[0].mark.stamp.sequence++,
  "the sequence of facts": (b) => b.works[0].facts.stamp.sequence++,
  "a start by 1 ms": (b) =>
    (b.papers[0].startedAt = "2026-12-20T12:00:00.001Z"),
  "a first seen by 1 ms": (b) =>
    (b.relationships[0].firstSeen = "2026-12-20T12:00:00.001Z"),
  "the flag of a collection": (b) => (b.collections[0].monitored.value = false),
  "the flag of a paper": (b) => (b.papers[0].monitored.value = false),
  "an alert": (b) => (b.relationships[0].alert = false),
  "a mark": (b) => (b.works[0].mark.value = false),
  "a seed": (b) => delete b.papers.at(-1).seed,
};

const stamped = (value, sequence = 9) => ({
  value,
  stamp: { sequence, writer: WRITERS[0] },
});
const paper = (fields) => ({ papers: [{ path: paperPath(1), ...fields }] });
const relationship = (firstSeen, alert) => ({
  ...paper({ seed: "W9001" }),
  relationships: [{ paper: paperPath(1), work: "W1", firstSeen, alert }],
});
const check = (missing) => ({
  lastCheck: stamped({ at: TIME, totalCount: 5, missing }),
});
const known = sample(1);

const changed = sample(1, { sequence: 9, title: "Another title" });
const quiet = mergeAll([sample(1, { alert: false })]);
const bare = {
  ...paper({ seed: "W9001" }),
  works: [{ id: "W1", facts: known.works[0].facts }],
};

const of = {
  collection: { path: collectionPath(1) },
  paper: { paper: paperPath(1) },
  work: { work: "W1" },
  relationship: { paper: paperPath(1), work: "W1" },
};
/** What was there, what is pushed, and the one row that the history gets. */
const REPLACED = [
  [
    known,
    { collections: [{ path: collectionPath(1), monitored: stamped(false) }] },
    { kind: "collection_monitored", old: true, ...of.collection },
  ],
  [
    known,
    paper({ monitored: stamped(false) }),
    { kind: "paper_monitored", old: true, ...of.paper },
  ],
  [
    known,
    { works: [{ id: "W1", mark: stamped(false) }] },
    { kind: "mark", old: true, ...of.work },
  ],
  [
    known,
    paper({ startedAt: EARLIER }),
    { kind: "started_at", old: TIME, ...of.paper },
  ],
  [known, paper(check([])), { kind: "missing", old: ["W1"], ...of.paper }],
  [
    known,
    relationship(EARLIER, true),
    { kind: "first_seen", old: TIME, ...of.relationship },
  ],
  [
    quiet,
    relationship(TIME, true),
    { kind: "alert", old: false, ...of.relationship },
  ],
  [
    bare,
    { works: [{ id: "W1", mark: stamped(true) }] },
    { kind: "mark", old: null, ...of.work },
  ],
  [
    bare,
    paper({ monitored: stamped(true) }),
    { kind: "paper_monitored", old: null, ...of.paper },
  ],
  [
    bare,
    paper({ startedAt: TIME }),
    { kind: "started_at", old: null, ...of.paper },
  ],
  // A first decision counts as one also where its row did not exist before.
  [
    {},
    { works: [{ id: "W1", mark: stamped(true) }] },
    { kind: "mark", old: null, ...of.work },
  ],
  [
    {},
    paper({ monitored: stamped(true) }),
    { kind: "paper_monitored", old: null, ...of.paper },
  ],
  [
    {},
    { collections: [{ path: collectionPath(1), monitored: stamped(true) }] },
    { kind: "collection_monitored", old: null, ...of.collection },
  ],
];

/** What was there, and a push that adds nothing to the history. */
const NOT_KEPT = {
  "the same rows": [known, known],
  "older values": [known, sample(1, { sequence: 4, flag: false, time: TIME })],
  "the same decisions under a newer stamp": [
    known,
    {
      collections: [{ path: collectionPath(1), monitored: stamped(true) }],
      ...paper({ monitored: stamped(true) }),
      works: [{ id: "W1", mark: stamped(true) }],
    },
  ],
  "a check with the same missing works": [known, paper(check(["W1"]))],
  "the first complete check of a known paper": [bare, paper(check(["W1"]))],
  "the first complete check of a new paper": [{}, paper(check(["W1"]))],
  "the start of a new paper": [{}, paper({ startedAt: TIME })],
  "other facts and another coverage": [
    known,
    {
      ...paper({ coverage: changed.papers[0].coverage }),
      works: [{ id: "W1", facts: changed.works[0].facts }],
    },
  ],
  "a relationship that is new": [
    known,
    {
      relationships: [
        { paper: paperPath(1), work: "W3", firstSeen: TIME, alert: true },
      ],
    },
  ],
};

const history = (server, user) =>
  server.admin.json(
    `select coalesce(json_agg(json_build_object('kind', h.kind, 'old', h.old, 'path', h.path,
       'paper', p.path, 'work', 'W' || h.work, 'device', b.device) order by h.kind), '[]')
     from public.citation_tracker_sync_history h
     join public.citation_tracker_sync_batches b on b.id = h.batch and b.account = h.account
     join public.citation_tracker_sync_accounts a on a.id = h.account
     left join public.citation_tracker_sync_papers p on p.id = h.paper
     where a.user_id = '${user.id}'`,
  );

export default [
  [
    `S6: the summary is the one of the rows, and ${Object.keys(DIFFERENCES).length} differences change it`,
    async (server) => {
      const summaryOf = async (batch) => {
        const user = await server.user();
        const revision = await user.push(batch);
        const answer = await user.summary();
        assert.equal(answer.revision, revision);
        delete answer.revision;
        return answer;
      };
      assert.deepEqual(await summaryOf({}), summarize({}));
      const equal = await summaryOf(base);
      assert.deepEqual(equal, summarize(base));
      for (const [name, change] of Object.entries(DIFFERENCES)) {
        const other = clone(base);
        change(other);
        const summary = await summaryOf(other);
        assert.deepEqual(summary, summarize(other), name);
        assert.notEqual(canonicalJson(summary), canonicalJson(equal), name);
      }
    },
  ],
  [
    "S6: a local library and mere placeholders do not count",
    async (server) => {
      // The work of this relationship is known by it alone.
      const { relationships } = sample(3);
      const pushed = mergeAll([base, { relationships }]);
      const held = mergeAll([
        pushed,
        { papers: [{ path: paperPath(5) }], works: [{ id: "W3" }] },
        JSON.parse(
          JSON.stringify({ ...sample(4), works: [] }).replaceAll(
            "users/7/",
            "users/local/ab12CD34/",
          ),
        ),
      ]);
      const user = await server.user();
      await user.push(pushed);
      const { revision, ...summary } = await user.summary();
      assert.equal(revision, (await user.rows()).cursor);
      assert.deepEqual(summary, summarize(held));
      assert.equal(summary.papers.rows, 3);
      assert.equal(summary.works.rows, 2);
    },
  ],
  [
    `S7: ${REPLACED.length} replaced or first values are kept as they were, with the device`,
    async (server) => {
      for (const [before, push, { kind, old, ...key }] of REPLACED) {
        const user = await server.user();
        await user.push(before);
        const first = await history(server, user);
        await user.push(push, { device: DEVICES[1] });
        const rows = await history(server, user);
        assert.deepEqual(
          rows.filter((row) => row.device === DEVICES[1]),
          [
            {
              ...{ kind, old, path: null, paper: null, work: null },
              ...{ device: DEVICES[1], ...key },
            },
          ],
          `${kind}, old value ${JSON.stringify(old)}`,
        );
        assert.equal(rows.length, first.length + 1);
      }
    },
  ],
  [
    `S7: ${Object.keys(NOT_KEPT).length} pushes without a changed decision leave no history`,
    async (server) => {
      const loaded = await server.user();
      await loaded.push({
        ...paper({ seed: "W9001" }),
        relationships: known.relationships,
        works: bare.works,
      });
      assert.deepEqual(await history(server, loaded), []);
      for (const [name, [before, push]] of Object.entries(NOT_KEPT)) {
        const user = await server.user();
        await user.push(before);
        const first = await history(server, user);
        await user.push(push, { device: DEVICES[1] });
        assert.deepEqual(await history(server, user), first, name);
      }
    },
  ],
  [
    "S7: a relationship names the batch that brought it, also after a change",
    async (server) => {
      const user = await server.user();
      await user.push(relationship(TIME, false));
      await user.push(mergeAll([relationship(EARLIER, true), sample(2)]), {
        device: DEVICES[1],
      });
      assert.deepEqual(
        await server.admin.json(
          `select json_object_agg('W' || r.work, b.device)
           from public.citation_tracker_sync_relationships r
           join public.citation_tracker_sync_batches b on b.id = r.batch and b.account = r.account
           join public.citation_tracker_sync_accounts a on a.id = r.account
           where a.user_id = '${user.id}'`,
        ),
        { W1: DEVICES[0], W2: DEVICES[1] },
      );
    },
  ],
];
