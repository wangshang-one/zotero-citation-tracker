// Critical tests of the synchronization server on a throwaway PostgreSQL 17:
//   npm run test:server [-- <part of a case's name>] [-- --record | --record-catalogue]
// ZOTERO_CRAFT_PG_BIN names the bin folder of PostgreSQL 17. `--record`
// writes the pages for the store tests into test/fixtures/syncMergeCases.json,
// `--record-catalogue` what a new setup makes into test/fixtures/setupCatalogue.sql.
import { existsSync } from "node:fs";
import { join } from "node:path";
import console from "node:console";
import process from "node:process";
import accessCases from "./sync-server/access-cases.mjs";
import { root, Server } from "./sync-server/client.mjs";
import { withCluster } from "./sync-server/cluster.mjs";
import harnessCases from "./sync-server/harness-cases.mjs";
import mergeCases from "./sync-server/merge-cases.mjs";
import pushPullCases from "./sync-server/push-pull-cases.mjs";
import setupCases from "./sync-server/setup-cases.mjs";
import summaryHistoryCases from "./sync-server/summary-history-cases.mjs";

const file = join(root, "supabase/sync/zotero_craft_sync.sql");
const names = process.argv.slice(2).filter((name) => !name.startsWith("--"));
const chosen = (cases) =>
  cases.filter(([name]) =>
    names.every((part) => name.toLowerCase().includes(part.toLowerCase())),
  );
const serverCases = chosen([
  ...mergeCases,
  ...pushPullCases,
  ...accessCases,
  ...summaryHistoryCases,
  ...setupCases,
]);

let failed = 0;
let passed = 0;
async function runAll(cases, server, reason) {
  for (const [name, action] of cases) {
    const started = Date.now();
    try {
      if (reason) throw new Error(reason);
      await action(server);
      passed++;
      console.log(`ok    ${name} (${Date.now() - started} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n      ${error.message}`);
      if (!reason && error.name !== "ServerError" && !error.code)
        console.log(error.stack);
      // A case that failed may have left a transaction or a role behind.
      if (!reason) await server.reset();
    }
  }
}

try {
  await withCluster({}, async (cluster) => {
    await cluster.createDatabase("harness");
    await runAll(
      chosen(harnessCases),
      await new Server(cluster, "harness").open(),
    );
    await cluster.createDatabase("sync");
    let reason;
    if (!existsSync(file))
      reason = "supabase/sync/zotero_craft_sync.sql is missing";
    else
      try {
        await cluster.applyFile("sync", file);
      } catch (error) {
        reason = `the file does not apply: ${error.stderr ?? error.message}`;
      }
    const server = reason ? undefined : new Server(cluster, "sync");
    if (server) {
      server.file = file;
      server.record = process.argv.includes("--record");
      server.recordCatalogue = process.argv.includes("--record-catalogue");
      await server.open();
    }
    await runAll(serverCases, server, reason);
  });
} catch (error) {
  failed++;
  console.error(error.stderr || error.message);
}
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed || !passed ? 1 : 0;
