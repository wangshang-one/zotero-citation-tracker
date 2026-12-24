import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import console from "node:console";
import process from "node:process";
const root = resolve(import.meta.dirname, "../..");
let report = JSON.parse(
  await readFile(
    resolve(root, ".scaffold/local-state-worker-evidence.json"),
    "utf8",
  ),
);
if (process.argv.includes("--isolated")) {
  const runs = await Promise.all(
    [6, 30, 146].map(async (papers) =>
      JSON.parse(
        await readFile(
          resolve(import.meta.dirname, `native-evidence-${papers}.json`),
          "utf8",
        ),
      ),
    ),
  );
  if (
    runs.some(
      (run, i) =>
        run.scenarios.length !== 1 ||
        run.scenarios[0].papers !== [6, 30, 146][i] ||
        run.verificationMode !== "known-generation-byte-digest" ||
        run.generationChecks?.length !== 9 ||
        run.generationChecks.some((check) => check.rejected !== true) ||
        run.equivalence.length !== 7 ||
        run.equivalence.some((check) => check.matched !== true) ||
        run.nativeDigest !== true ||
        run.parserAllocation !== "consume-private-chunks" ||
        !/^[0-9a-f]{64}$/.test(run.workerSourceHash || "") ||
        run.workerSourceHash !== runs[0].workerSourceHash ||
        run.zotero !== runs[0].zotero ||
        run.gecko !== runs[0].gecko,
    )
  )
    throw new Error("Mismatched isolated runs");
  report = {
    ...runs[0],
    isolatedRuns: runs.map((run) => ({
      generatedAt: run.generatedAt,
      zotero: run.zotero,
      gecko: run.gecko,
      nativeDigest: run.nativeDigest,
      workerSourceHash: run.workerSourceHash,
      parserAllocation: run.parserAllocation,
    })),
    scenarios: runs.flatMap((run) => run.scenarios),
  };
}
if (
  report.scenarios.length !== 3 ||
  report.scenarios.some((s) => s.samples.length !== 20)
)
  throw new Error("Incomplete worker measurement");
const summary = {
  generatedAt: report.generatedAt,
  zotero: report.zotero,
  cases: report.equivalence,
  generationChecks: report.generationChecks,
  verificationMode: report.verificationMode,
  nativeDigest: report.nativeDigest,
  workerSourceHash: report.workerSourceHash,
  parserAllocation: report.parserAllocation,
  isolatedRuns: report.isolatedRuns,
  scenarios: report.scenarios.map((s) => ({
    works: s.works,
    payloadMiB: s.payloadBytes / 2 ** 20,
    baselineResidentMiB: s.baselineResident / 2 ** 20,
    peakResidentMiB: s.peakResident / 2 ** 20,
    sampledIncreaseMiB: (s.peakResident - s.baselineResident) / 2 ** 20,
    baselineResidentUniqueMiB: s.baselineResidentUnique / 2 ** 20,
    peakResidentUniqueMiB: s.peakResidentUnique / 2 ** 20,
    baselineHeapAllocatedMiB: s.baselineHeapAllocated / 2 ** 20,
    peakHeapAllocatedMiB: s.peakHeapAllocated / 2 ** 20,
    baselineGcHeapMiB: s.baselineGcHeap / 2 ** 20,
    peakGcHeapMiB: s.peakGcHeap / 2 ** 20,
    phasePeaksMiB: s.phasePeaks
      ? Object.fromEntries(
          Object.entries(s.phasePeaks).map(([phase, bytes]) => [
            phase,
            Number(bytes) / 2 ** 20,
          ]),
        )
      : undefined,
    phaseHeapPeaksMiB: s.phaseHeapPeaks
      ? Object.fromEntries(
          Object.entries(s.phaseHeapPeaks).map(([phase, bytes]) => [
            phase,
            Number(bytes) / 2 ** 20,
          ]),
        )
      : undefined,
    metrics: Object.fromEntries(
      ["prepareMs", "totalMs", "reloadMs", "maximumTimerDelayMs"].map(
        (field) => {
          const sorted = s.samples
            .map((row) => row[field])
            .sort((a, b) => a - b);
          return [field, { p50: sorted[9], p95: sorted[18], max: sorted[19] }];
        },
      ),
    ),
  })),
  caveats: report.caveats,
};
summary.performanceAssessment = {
  timerProxyLimitMs: 100,
  timerProxyViolations: report.scenarios.flatMap((scenario) =>
    scenario.samples.flatMap((sample, i) =>
      sample.maximumTimerDelayMs > 100
        ? [
            {
              papers: scenario.papers,
              sample: i + 1,
              delayMs: sample.maximumTimerDelayMs,
            },
          ]
        : [],
    ),
  ),
  actualMainThreadTaskGate: "not measured by this timer probe",
  memoryGate: "budget not frozen; large-state RSS remains unresolved",
  productionIntegrationApproved: false,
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
