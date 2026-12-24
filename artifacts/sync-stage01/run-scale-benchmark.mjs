import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

const outfile = ".scaffold/sync-scale-benchmark.mjs";
await build({
  entryPoints: ["artifacts/sync-stage01/scale-benchmark.ts"],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
});
const { benchmark } = await import(pathToFileURL(resolve(outfile)).href);
const results = {
  engine: process.version,
  scope: "Node pure merge; excludes network, worker messaging, storage and UI",
  results: benchmark(),
};
await writeFile(
  ".scaffold/sync-scale-results.json",
  JSON.stringify(results, null, 2),
);
