// S2 and S3: what is pushed is there, once, and every reader gets all of it.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { format } from "prettier";
import {
  assertBound,
  assertRows,
  canonicalJson,
  KINDS,
  lines,
  mergeAll,
  paperPath,
  refused,
  sample,
  Server,
  size,
} from "./client.mjs";
import { casesFile, shared } from "./merge-cases.mjs";

const EARLIER = "2026-12-19T12:00:00.000Z";
const LATER = "2026-12-21T12:00:00.000Z";

/** Differs from `sample(n)` in every field that merges, and wins every one. */
const newer = (n, sequence = 9) =>
  sample(n, {
    sequence,
    flag: false,
    alert: true,
    time: EARLIER,
    missing: [],
    title: "A newer title",
  });

const both = (one, two) => mergeAll([one, two]);

/** An answer of `pull` or `summary` in one form, whatever the order of its rows. */
const comparable = ({ batch, ...rest }) =>
  canonicalJson({ ...rest, rows: batch && lines(batch) });

const samples = (from, count) =>
  mergeAll(Array.from({ length: count }, (_, i) => sample(from + i)));

/** How many stored rows of each kind this call reads. It leaves nothing. */
async function rowsRead({ first }, call) {
  const counts = () =>
    first.json(
      `select json_object_agg(relname, seq_tup_read + coalesce(idx_tup_fetch, 0))
       from pg_stat_xact_user_tables where schemaname = 'public'`,
    );
  // The view also holds what this connection has not reported yet of its
  // earlier transactions, so the count before the call is taken off.
  await first.run("begin");
  const before = await counts();
  await call();
  const after = await counts();
  await first.run("rollback");
  return KINDS.map((kind) => {
    const table = `citation_tracker_sync_${kind}`;
    return [kind, after[table] - before[table]];
  });
}

/** The keys of the rows of a batch. */
const keysOf = (batch) =>
  KINDS.flatMap((kind) =>
    (batch[kind] ?? []).map(
      ({ path, paper, work, id }) => path ?? id ?? `${paper} ${work}`,
    ),
  );

/** The keys of all rows of a user, from the tables, in the order of the revisions. */
const keysByRevision = (server, user) =>
  server.admin.json(
    `select coalesce(json_agg(json_build_array(t.revision, key) order by t.revision), '[]') from (
       select account, revision, path as key from public.citation_tracker_sync_collections
       union all select account, revision, path from public.citation_tracker_sync_papers
       union all select account, revision, 'W' || work from public.citation_tracker_sync_works
       union all select r.account, r.revision, p.path || ' W' || r.work
         from public.citation_tracker_sync_relationships r
         join public.citation_tracker_sync_papers p on p.id = r.paper
     ) t join public.citation_tracker_sync_accounts a on a.id = t.account
     where a.user_id = '${user.id}'`,
  );

export default [
  [
    "S2: a repeated push changes nothing, a partly known one only what is new",
    async (server) => {
      const user = await server.user();
      const known = both(sample(1), sample(2));
      const revision = await user.push(known);
      const [state, batches] = [
        await server.state(),
        await server.count("batches"),
      ];
      assert.equal(await user.push(known), revision);
      assert.deepEqual(await server.state(), state);

      const { works } = newer(1);
      const next = await user.push(both(known, { works }));
      assert(next > revision, "a change moves the revision");
      assert.equal(await server.count("batches"), batches + 1);
      const page = await user.pull(revision);
      assertRows(page.batch, { works }, "only the changed row is new");
    },
  ],
  [
    "S2: a push that fails in its last step leaves nothing",
    async (server) => {
      const user = await server.user();
      await user.push(sample(1));
      const state = await server.state();
      const { admin } = server;
      await admin.run("create schema probe");
      await admin.run(
        `create function probe.fail() returns trigger language plpgsql as
         $$ begin raise exception 'forced' using errcode = 'CT999'; end $$`,
      );
      // Whichever kind is the last: each of them fails once.
      for (const kind of KINDS) {
        const table = `public.citation_tracker_sync_${kind}`;
        await admin.run(
          `create trigger forced before insert or update on ${table}
           for each row execute function probe.fail()`,
        );
        await refused(user.push(both(newer(1), sample(2))), "CT999", kind);
        await admin.run(`drop trigger forced on ${table}`);
        assert.deepEqual(await server.state(), state, kind);
      }
      await admin.run("drop schema probe cascade");
    },
  ],
  [
    "S2, S3: two pushes at once are both there, in the order of their commits, and no pull passes over one",
    async (server) => {
      const user = await server.user();
      await user.push(sample(1));
      const reader = user.on(server.third);
      const start = await reader.rows();
      const { held, acted, waited } = await server.overlap({
        holder: server.first,
        acting: server.second,
        hold: () => user.push(both(sample(2), { works: newer(1).works })),
        act: () => user.on(server.second).push(sample(3)),
        between: async () => {
          const page = await reader.pull(start.cursor);
          assert.equal(page.next, start.cursor, "an open push is not seen");
          assert.equal(size(page.batch), 0);
        },
      });
      assert(waited, "the second push waits for the first");
      assert(start.cursor < held && held < acted);
      const following = await reader.rows({
        after: start.cursor,
        held: start.rows,
        limit: 1,
      });
      const expected = mergeAll([
        ...[sample(1), sample(2), sample(3)],
        { works: newer(1).works },
      ]);
      assertRows(following.rows, expected, "a client that followed");
      const second = await reader.pull(held);
      assertRows(second.batch, sample(3), "the second push comes after");
    },
  ],
  [
    "S2, S3: revisions follow the commits, also when the push that commits first began last",
    async (server) => {
      const user = await server.user();
      const [began, committed] = [sample(1), sample(2)];
      await server.holder.run("reset role");
      let revision;
      const { waited } = await server.overlap({
        holder: server.holder,
        acting: server.second,
        hold: () =>
          server.holder.run(
            `select from public.citation_tracker_sync_accounts
             where user_id = '${user.id}' for update`,
          ),
        act: () => user.on(server.second).push(began),
        between: async () => {
          revision = await user.on(server.holder).push(committed);
        },
      });
      assert(waited, "a push waits for the lock of the account row");
      // A client that pulled between the two commits stands at this revision.
      const page = await user.pull(revision);
      assertRows(page.batch, began, "after the cursor of the first commit");
      assertRows((await user.rows()).rows, both(began, committed), "all rows");
    },
  ],
  [
    "S2: a push names the revision that it found under the lock",
    async (server) => {
      const user = await server.user();
      const first = await user.pushed(sample(1));
      assert.deepEqual(Object.keys(first).sort(), ["previous", "revision"]);
      assert.equal(first.previous, 0, "a new account");
      const again = { previous: first.revision, revision: first.revision };
      assert.deepEqual(await user.pushed(sample(1)), again, "a repeated push");
      const { held, acted, waited } = await server.overlap({
        holder: server.first,
        acting: server.second,
        hold: () => user.pushed(sample(2)),
        act: () => user.on(server.second).pushed(sample(3)),
      });
      assert(waited, "the second push waits for the first");
      assert.equal(held.previous, first.revision, "the first of two at once");
      assert.equal(acted.previous, held.revision, "the second of two at once");
      assert(held.revision < acted.revision);
    },
  ],
  [
    "S2: a push of known rows reads as many stored rows as it brings, not all",
    async (server) => {
      const user = await server.user();
      const [stored, pushed] = [2500, 10];
      // Every push on one connection, which keeps the plans of the first ones,
      // when the tables were small.
      for (let from = 1; from <= stored; from += 1250)
        await user.push(samples(from, 1250));
      const known = samples(1, pushed);
      const tooMany = [];
      for (const statistics of ["as they are", "fresh"]) {
        if (statistics === "fresh") await server.admin.run("analyze");
        for (const [kind, rows] of await rowsRead(server, () =>
          user.push(known),
        )) {
          // Several statements of a push may look up the same row.
          if (!(rows >= pushed && rows <= 10 * pushed))
            tooMany.push(`${kind}: ${rows} rows, statistics ${statistics}`);
        }
      }
      assert.deepEqual(
        tooMany,
        [],
        `for ${pushed} pushed rows of each kind among ${stored} stored ones, 10 to ${10 * pushed} are expected; read were\n      ${tooMany.join("\n      ")}`,
      );
    },
  ],
  [
    "S2, S3: a push and a page of a new account read as few rows as those of a known one",
    async ({ cluster, file }) => {
      // In a database of its own, where only this case renews the statistics.
      await cluster.createDatabase("accounts");
      await cluster.applyFile("accounts", file);
      const server = await new Server(cluster, "accounts").open();
      const { admin } = server;
      for (const kind of KINDS)
        await admin.run(
          `alter table public.citation_tracker_sync_${kind} set (autovacuum_enabled = false)`,
        );
      const [stored, asked] = [1250, 10];
      const tooMany = [];
      const reads = async (user, when) => {
        const middle = Math.floor((await user.push({})) / 2);
        const calls = {
          "a push of known rows": () => user.push(samples(1, asked)),
          "a push of new rows": () => user.push(samples(stored + 1, asked)),
          "a page": () =>
            user.call("pull", {
              p_document: user.document,
              p_after: middle,
              p_limit: asked,
            }),
        };
        for (const [name, call] of Object.entries(calls)) {
          const read = await rowsRead(server, call);
          assert.ok(
            read.some(([, rows]) => rows >= asked),
            `${name}, ${when}: nothing was counted`,
          );
          for (const [kind, rows] of read)
            if (rows > 10 * asked)
              tooMany.push(`${name}, ${when}: ${rows} ${kind}`);
        }
      };

      const known = await server.user();
      for (const from of [1, 1251]) await known.push(samples(from, 1250));
      await admin.run("analyze");
      const user = await server.user();
      await user.push(samples(1, stored));
      await reads(user, "statistics from before the account");

      await admin.run("analyze");
      await admin.run(
        `delete from public.citation_tracker_sync_accounts where user_id = '${user.id}'`,
      );
      await user.join();
      await user.push(samples(1, stored));
      await reads(user, "the account deleted and made again");

      const small = await server.user();
      await small.push(samples(1, 1));
      await admin.run("analyze");
      await small.push(samples(1, stored));
      await reads(small, "statistics from when the account had one row");
      for (const session of ["admin", "holder", "first", "second", "third"])
        await server[session].close();
      assert.deepEqual(
        tooMany,
        [],
        `for ${asked} rows of each kind at most ${10 * asked} are expected; read were\n      ${tooMany.join("\n      ")}`,
      );
    },
  ],
  [
    "S2: a newer value that commits while an older push waits stands",
    async (server) => {
      const user = await server.user();
      await user.push(sample(1));
      // Row 1 is there before both, row 2 comes with the newer push.
      const winning = both(newer(1), newer(2));
      const older = both(
        sample(1, { sequence: 7, time: LATER, title: "In between" }),
        sample(2, { sequence: 7, time: LATER, title: "In between" }),
      );
      older.relationships.forEach((row) => (row.alert = false));
      const { waited } = await server.overlap({
        holder: server.first,
        acting: server.second,
        hold: () => user.push(winning),
        act: () => user.on(server.second).push(older),
      });
      assert(waited, "the older push waits for the newer");
      assertRows((await user.rows()).rows, winning, "after both");
      const state = await server.state();
      await user.push(older);
      assert.deepEqual(await server.state(), state, "the older one again");
    },
  ],
  [
    "S2: two first calls of `join` at once give one document",
    async (server) => {
      const user = await server.newUser();
      const { held, acted } = await server.overlap({
        holder: server.first,
        acting: server.second,
        hold: () => user.join(),
        act: () => user.on(server.second).join(),
      });
      assert.deepEqual(acted, held);
      assert.deepEqual(await user.join(), held);
      assert.equal(held.revision, 0);
    },
  ],
  [
    "S3: pages of every size have the rows up to their end once, and with every relationship its paper",
    async (server) => {
      const user = await server.user();
      const later = { paper: paperPath(2), work: "W9", alert: true };
      const pushes = [
        both(sample(1), sample(2)),
        sample(3),
        newer(1),
        { works: newer(2).works },
        // A paper that lies before its relationship, and one far behind it.
        { relationships: [{ ...later, firstSeen: EARLIER }] },
        sample(4),
        { papers: newer(3).papers },
      ];
      for (const batch of pushes) await user.push(batch);
      const expected = mergeAll(pushes);
      const known = new Set(lines(expected));
      const all = await keysByRevision(server, user);
      assert.equal(all.length, size(expected));
      const places = new Set();
      for (let limit = 1; limit <= all.length + 1; limit++) {
        let after = 0;
        for (let from = 0; from < all.length; from += limit) {
          const what = `limit ${limit}, after ${after}`;
          const page = await user.pull(after, limit);
          const own = all.slice(from, from + limit);
          assert.equal(page.next, own.at(-1)[0], what);
          const keys = own.map(([, key]) => key);
          const added = [
            ...new Set(page.batch.relationships.map((row) => row.paper)),
          ].filter((path) => !keys.includes(path));
          assert.deepEqual(
            keysOf(page.batch).sort(),
            [...keys, ...added].sort(),
            what,
          );
          assert.deepEqual(
            lines(page.batch).filter((line) => !known.has(line)),
            [],
            `${what}: each row as it is now`,
          );
          for (const path of added)
            places.add(
              all.findIndex(([, key]) => key === path) < from
                ? "before"
                : "behind",
            );
          after = page.next;
        }
      }
      assert.deepEqual([...places].sort(), ["before", "behind"]);
    },
  ],
  [
    "S3: a relationship is taken only when its paper has a seed, from the same push or an earlier one",
    async (server) => {
      const user = await server.user();
      const { papers, relationships } = sample(1);
      const { path, seed, monitored } = papers[0];
      const revision = await user.push(sample(2));
      const refusals = async (when) => {
        const state = await server.state();
        for (const [what, batch] of Object.entries({
          "no row of the paper": { relationships },
          "a row without a seed": {
            papers: [{ path, monitored }],
            relationships,
          },
          "one of two papers": both(sample(2, { sequence: 9 }), {
            relationships,
          }),
        })) {
          await refused(user.push(batch), "22023", `${when}, ${what}`);
          assert.deepEqual(await server.state(), state, `${when}, ${what}`);
        }
      };
      await refusals("an unknown paper");
      await user.push({ papers: [{ path, monitored }] });
      await refusals("a known paper without a seed");
      await user.push({ papers: [{ path, seed }] });
      const { previous } = await user.pushed({ relationships });
      const page = await user.pull(previous);
      assertRows(
        page.batch,
        { papers: [{ path, seed, monitored }], relationships },
        "the relationship and its paper",
      );
      assertRows(
        (await user.rows({ after: revision })).rows,
        { papers: [{ path, seed, monitored }], relationships },
        "all that came",
      );
    },
  ],
  [
    "S3: a row that changes between two pages arrives, delivered before or not",
    async (server) => {
      const user = await server.user();
      const before = both(sample(1), sample(2));
      const after = both(newer(1), newer(2));
      await user.push(before);
      const page = await user.pull(0, 3);
      assert(page.next < page.revision);
      await user.push(after);
      const { rows } = await user.rows({
        after: page.next,
        held: page.batch,
        limit: 3,
      });
      assertRows(rows, after, "the client in the end");
    },
  ],
  ...["pull", "summary"].map((name) => [
    `S3, S6: \`${name}\` answers from one snapshot while a push commits`,
    async (server) => {
      const read = (user, session) =>
        name === "pull" ? user.on(session).pull(0) : user.on(session).summary();
      for (const kind of KINDS) {
        const user = await server.user();
        await user.push(both(sample(1), sample(2)));
        const before = await read(user, server.first);
        const during = await server.readDuring(
          `public.citation_tracker_sync_${kind}`,
          (holder) => user.on(holder).push(both(newer(1), sample(3))),
          (session) => read(user, session),
        );
        const after = await read(user, server.first);
        assert.notEqual(comparable(before), comparable(after));
        assert(
          [before, after].map(comparable).includes(comparable(during)),
          `a mixture, stopped at ${kind}: ${comparable(during)}`,
        );
      }
    },
  ]),
  [
    "S3: the pages recorded for the store tests are the ones the server gives",
    async (server) => {
      const { a } = shared.batches.find(({ name }) =>
        name.startsWith("every form of a row"),
      );
      const user = await server.user();
      await user.push(a);
      const pages = [];
      for (let after = 0; ; after = pages.at(-1).next) {
        pages.push(await user.pull(after, 3));
        if (pages.at(-1).next === pages.at(-1).revision) break;
      }
      const batches = pages.map((page) => page.batch);
      if (server.record) {
        const text = JSON.stringify({ ...shared, recorded: batches }).replace(
          /[^\x20-\x7e]/g,
          (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
        );
        await writeFile(casesFile, await format(text, { parser: "json" }));
        shared.recorded = batches;
      }
      assert(
        shared.recorded,
        "no pages are recorded yet: npm run test:server -- --record, then npm run test:selected -- trackerStoreSyncCases",
      );
      for (const [i, batch] of shared.recorded.entries())
        assertBound(batch, `recorded page ${i + 1}`);
      assertRows(mergeAll(shared.recorded), mergeAll(batches), "recorded");
    },
  ],
];
