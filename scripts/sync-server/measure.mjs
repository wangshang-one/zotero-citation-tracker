// S8: sizes and times of the synchronization server; reported, no limits.
//   npm run measure:server [-- <relationships, 640000 when left out>]
// Synthetic rows on a throwaway cluster with PostgreSQL's own settings. Times
// include psql and the local connection, not a network.
import { Buffer } from "node:buffer";
import console from "node:console";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { gzipSync } from "node:zlib";
import { root, sample, Server, WRITERS } from "./client.mjs";
import { withCluster } from "./cluster.mjs";

const PAPERS = 5000;
const PUSH = 5000;
const total = Number(process.argv[2] ?? 640_000);
if (!Number.isSafeInteger(total) || total < PAPERS)
  throw new Error(`Give a number of relationships from ${PAPERS} on.`);
// As in stage 0: 0.74 works for each relationship.
const works = Math.ceil(total * 0.74);

// Titles of about 90 letters from 4,096 words, so that they compress like text.
const words = Array.from({ length: 4096 }, (_, i) =>
  ((i * 2_654_435_761) % 2 ** 32).toString(36).slice(0, 3 + (i % 9)),
);
const text = (n, count) =>
  Array.from(
    { length: count },
    (_, i) => words[(n * 31 + i * i * 977 + i * n) % words.length],
  ).join(" ");
const paper = (n) => `users/7/items/${String(n).padStart(8, "P")}`;
const workId = (n) => `W${2_000_000_000 + n * 11}`;
const time = (n) => new Date(1_780_000_000_000 + n * 1000).toISOString();
const stamped = (value, n) => ({
  value,
  stamp: { sequence: 1_780_000_000_000 + n, writer: WRITERS[n % 3] },
});
const relationship = (n) => ({
  paper: paper(n % PAPERS),
  work: workId((n * 7919) % works),
  firstSeen: time(n % 100_000),
  alert: n % 5 === 0,
});
const work = (n) => ({
  id: workId(n),
  ...(n % 5 ? {} : { mark: stamped(n % 2 === 0, n) }),
  facts: stamped(
    {
      title: text(n, 13),
      firstAuthor: text(n, 2),
      publicationDate: `20${10 + (n % 17)}-0${1 + (n % 9)}-15`,
      sourceId: `S${4_000_000_000 + (n % PAPERS)}`,
      sourceName: text(n % PAPERS, 3),
      doi: `10.1364/${n.toString(16).padStart(14, "a")}`,
    },
    n,
  ),
});

function* pushes() {
  yield {
    papers: Array.from({ length: PAPERS }, (_, n) => ({
      ...sample(1).papers[0],
      path: paper(n),
      seed: workId(works + n),
    })),
  };
  const rows = total + works;
  for (let from = 0; from < rows; from += PUSH) {
    const to = Math.min(from + PUSH, rows);
    const [first, last] = [from, to].map((n) => Math.floor((n * total) / rows));
    const part = (start, end, make) =>
      Array.from({ length: end - start }, (_, i) => make(start + i));
    yield {
      relationships: part(first, last, relationship),
      works: part(from - first, to - last, work),
    };
  }
}

const spread = (times) => {
  const sorted = times.toSorted((a, b) => a - b);
  const at = (share) =>
    Math.round(sorted[Math.floor(share * (sorted.length - 1))]);
  return { count: times.length, median: at(0.5), p95: at(0.95), max: at(1) };
};
async function timed(times, action) {
  const start = performance.now();
  const result = await action();
  times.push(performance.now() - start);
  return result;
}

await withCluster({ durable: true }, async (cluster) => {
  await cluster.createDatabase("sync");
  await cluster.applyFile(
    "sync",
    join(root, "supabase/sync/citation_tracker_sync.sql"),
  );
  const server = await new Server(cluster, "sync").open();
  const user = await server.user();
  const { admin } = server;
  const bytes = () => admin.json("select pg_database_size('sync')");
  const [empty, push, page, summary, again, mark] = [
    await bytes(),
    ...Array.from({ length: 5 }, () => []),
  ];

  let last;
  for (const batch of pushes()) {
    await timed(push, () => user.push(batch));
    last = batch;
    if (push.length % 20 === 0) console.log(`${push.length} pushes`);
  }
  const loaded = await bytes();
  for (let i = 0; i < 5; i++) {
    await timed(again, () => user.push(last));
    await timed(mark, () =>
      user.push({
        works: [{ id: workId(i), mark: stamped(true, 9_000_000_000_000 + i) }],
      }),
    );
    await timed(summary, () => user.summary());
  }

  let [cursor, revision, raw, gzip] = [0, -1, 0, 0];
  while (cursor !== revision) {
    const answer = await timed(page, () =>
      user.read("pull", {
        p_document: user.document,
        p_after: cursor,
        p_limit: 5000,
      }),
    );
    // As PostgREST sends it, but for the spaces that jsonb writes.
    const body = Buffer.from(JSON.stringify(answer));
    raw += body.length;
    gzip += gzipSync(body).length;
    ({ next: cursor, revision } = answer);
  }
  const report = {
    version: await admin.run("show server_version"),
    relationships: total,
    works,
    milliseconds: {
      pushOf5000: spread(push),
      samePushAgain: spread(again),
      pushOfOneMark: spread(mark),
      pageOf5000: spread(page),
      summary: spread(summary),
    },
    bytes: {
      emptyDatabase: empty,
      loadedDatabase: loaded,
      tables: await admin.json(
        `select json_object_agg(relname, pg_total_relation_size(oid) order by relname)
         from pg_class where relkind = 'r' and relname like 'citation\\_tracker\\_sync\\_%'`,
      ),
      fullPull: { raw, gzip },
    },
  };
  console.log(JSON.stringify(report, null, 2));
}).catch((error) => {
  console.error(error.stderr || error.message);
  process.exitCode = 1;
});
