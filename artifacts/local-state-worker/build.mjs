import { build } from "esbuild";
await build({
  entryPoints: ["artifacts/local-state-worker/worker.ts"],
  outfile: ".scaffold/local-state-worker.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "firefox115",
});
