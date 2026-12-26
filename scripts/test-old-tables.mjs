// Critical tests of the script with which a user removes the tables of the old
// synchronization, on a throwaway PostgreSQL 17 with the old and the new schema in one
// database:
//   npm run test:old-tables [-- <part of a case's name>]
// CITATION_TRACKER_PG_BIN names the bin folder of PostgreSQL 17. `npm run test:sync`
// runs this too.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import console from "node:console";
import process from "node:process";
import { root } from "./sync-server/client.mjs";
import { withCluster } from "./sync-server/cluster.mjs";
import { harnessCases, productCases } from "./sync-server/old-tables-cases.mjs";
import { Projects } from "./sync-server/old-tables.mjs";

const FILE = "supabase/sync/old-tables-remove.sql";
const MISSING = `${FILE} is missing`;
const names = process.argv.slice(2);
const chosen = (cases) =>
  cases.filter(([name]) =>
    names.every((part) => name.toLowerCase().includes(part.toLowerCase())),
  );
/** Each case has a database of its own, so some can run at a time. */
const AT_A_TIME = 8;

let failed = 0;
let passed = 0;
async function runAll(cases, projects, scripts) {
  const run = async ([name, action, from]) => {
    const started = Date.now();
    try {
      await projects.with((project) => action(scripts, project), from);
      passed++;
      console.log(`ok    ${name} (${Date.now() - started} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n      ${error.message}`);
      if (!error.message.endsWith(MISSING) && error.name !== "ServerError")
        console.log(error.stack);
    }
  };
  const waiting = cases.values();
  const next = async () => {
    for (const one of waiting) await run(one);
  };
  await Promise.all(Array.from({ length: AT_A_TIME }, next));
}

try {
  await withCluster({}, async (cluster) => {
    const projects = new Projects(cluster);
    await projects.prepare();
    const scripts = {
      oldNames: projects.oldNames,
      // A case asks for it when both stores hold what it needs.
      get removal() {
        if (!existsSync(join(root, FILE))) throw new Error(MISSING);
        return readFileSync(join(root, FILE), "utf8");
      },
    };
    await runAll(chosen(harnessCases), projects, scripts);
    await runAll(chosen(productCases), projects, scripts);
  });
} catch (error) {
  failed++;
  console.error(error.stderr || error.stack);
}
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed || !passed ? 1 : 0;
