import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import console from "node:console";

const directory = import.meta.dirname;
const papers = [6, 30, 146];
const budgets = [
  {
    saveMs: 500,
    loadMs: 500,
    timerDelayMs: 100,
    heapIncreaseMiB: 64,
    residentUniqueIncreaseMiB: 128,
  },
  {
    saveMs: 1_500,
    loadMs: 1_000,
    timerDelayMs: 100,
    heapIncreaseMiB: 128,
    residentUniqueIncreaseMiB: 256,
  },
  {
    saveMs: 5_000,
    loadMs: 5_000,
    timerDelayMs: 100,
    heapIncreaseMiB: 320,
    residentUniqueIncreaseMiB: 512,
  },
];
const reports = await Promise.all(
  papers.map(async (count) =>
    JSON.parse(
      await readFile(
        resolve(directory, `generation-layout-${count}.json`),
        "utf8",
      ),
    ),
  ),
);
if (
  reports.some(
    (report, index) =>
      report.generationLayout?.papers !== papers[index] ||
      report.generationLayout?.loadedRevision !== 1 ||
      report.nativeDigest !== true ||
      !/^[0-9a-f]{64}$/.test(report.workerSourceHash || "") ||
      report.workerSourceHash !== reports[0].workerSourceHash ||
      report.zotero !== reports[0].zotero ||
      report.gecko !== reports[0].gecko,
  )
) {
  throw new Error("Generation-layout runs do not share one valid build");
}

const mib = (bytes) => bytes / 2 ** 20;
const scenarios = reports.map((report, index) => {
  const value = report.generationLayout;
  const measured = {
    papers: value.papers,
    works: value.works,
    payloadMiB: mib(value.payloadBytes),
    prepareMs: value.prepareComponentsMs,
    diskCommitMs: value.commitMs,
    totalSaveMs: value.totalSaveMs,
    saveMaximumTimerDelayMs: value.saveMaximumTimerDelayMs,
    loadMs: value.loadMs,
    loadMaximumTimerDelayMs: value.maximumTimerDelayMs,
    heapBaselineMiB: mib(value.baselineHeapAllocated),
    heapPeakMiB: mib(value.peakHeapAllocated),
    heapIncreaseMiB: mib(value.peakHeapAllocated - value.baselineHeapAllocated),
    residentUniqueBaselineMiB: mib(value.baselineResidentUnique),
    residentUniquePeakMiB: mib(value.peakResidentUnique),
    residentUniqueIncreaseMiB: mib(
      value.peakResidentUnique - value.baselineResidentUnique,
    ),
  };
  const budget = budgets[index];
  return {
    ...measured,
    budget,
    withinExploratoryBudget:
      measured.totalSaveMs <= budget.saveMs &&
      measured.loadMs <= budget.loadMs &&
      measured.saveMaximumTimerDelayMs <= budget.timerDelayMs &&
      measured.loadMaximumTimerDelayMs <= budget.timerDelayMs &&
      measured.heapIncreaseMiB <= budget.heapIncreaseMiB &&
      measured.residentUniqueIncreaseMiB <= budget.residentUniqueIncreaseMiB,
  };
});
const summary = {
  generatedAt: new Date().toISOString(),
  zotero: reports[0].zotero,
  gecko: reports[0].gecko,
  workerSourceHash: reports[0].workerSourceHash,
  sampleType: "one isolated process per size; exploratory, not p95",
  scenarios,
  allExploratoryBudgetsMet: scenarios.every(
    (scenario) => scenario.withinExploratoryBudget,
  ),
  productionIntegrationApproved: false,
  remaining:
    "Repeat samples, full fault matrix, lifecycle queue, importer and runtime integration.",
};
await writeFile(
  resolve(directory, "generation-layout-summary.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
);
console.log(JSON.stringify(summary, null, 2));
