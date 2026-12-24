import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import os from "node:os";
import console from "node:console";
const root = resolve(import.meta.dirname, "../..");
const report = JSON.parse(
  await readFile(
    resolve(root, ".scaffold/local-state-stage-a-evidence.json"),
    "utf8",
  ),
);
const shutdown = JSON.parse(
  await readFile(
    resolve(
      root,
      ".scaffold/test/profile/citationtracker-stage-a/shutdown-proof.json",
    ),
    "utf8",
  ),
);
if (!shutdown.completed || shutdown.runId !== report.shutdownRunId) {
  throw new Error(
    "Missing matching shutdown proof; do not report the exit probe as passed.",
  );
}
const fields = [
  "serializeMs",
  "javascriptHashMs",
  "validateMs",
  "synchronousTickDelayMs",
  "backupMs",
  "writeFlushMs",
  "readVerifyMs",
  "totalMs",
  "nativeHashMs",
  "reloadValidateMs",
];
const summary = {
  machine: {
    cpu: os.cpus()[0]?.model,
    logicalProcessors: os.cpus().length,
    ramGiB: os.totalmem() / 2 ** 30,
    osRelease: os.release(),
    architecture: os.arch(),
  },
  shutdown,
  scenarios: report.scenarios.map((s) => ({
    targetMiB: s.targetMiB,
    actualMiB: s.bytes / 2 ** 20,
    works: s.works,
    phases: Object.fromEntries(
      fields.map((field) => {
        const values = s.samples
          .map((sample) => sample[field])
          .sort((a, b) => a - b);
        return [
          field,
          {
            p50: values[Math.ceil(values.length * 0.5) - 1],
            p95: values[Math.ceil(values.length * 0.95) - 1],
          },
        ];
      }),
    ),
    maximumSampledResidentMiB:
      Math.max(
        ...s.samples
          .flatMap((sample) => [
            sample.residentBefore,
            sample.residentAfterValidation,
            sample.residentAfterReload,
          ])
          .filter((v) => v !== null),
      ) /
      2 ** 20,
  })),
};
await writeFile(
  resolve(import.meta.dirname, "native-evidence.json"),
  JSON.stringify(report, null, 2) + "\n",
);
await writeFile(
  resolve(import.meta.dirname, "summary.json"),
  JSON.stringify(summary, null, 2) + "\n",
);
console.log(JSON.stringify(summary, null, 2));
