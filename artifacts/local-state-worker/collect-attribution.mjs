import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import console from "node:console";

const directory = import.meta.dirname;
const scopes = [
  "outer",
  "local",
  "canonical",
  "full",
  "payload-local",
  "payload-canonical",
  "payload-full",
];
const reports = await Promise.all(
  scopes.map(async (scope) =>
    JSON.parse(
      await readFile(
        resolve(directory, `attribution-${scope}-146.json`),
        "utf8",
      ),
    ),
  ),
);
for (const [index, report] of reports.entries()) {
  if (
    report.memoryAttribution?.scope !== scopes[index] ||
    report.nativeDigest !== true ||
    !/^[0-9a-f]{64}$/.test(report.workerSourceHash || "") ||
    report.zotero !== reports[0].zotero ||
    report.gecko !== reports[0].gecko
  ) {
    throw new Error(`Invalid attribution report for ${scopes[index]}`);
  }
}
for (const group of [reports.slice(0, 4), reports.slice(4)]) {
  if (
    group.some(
      (report) => report.workerSourceHash !== group[0].workerSourceHash,
    )
  ) {
    throw new Error("An attribution group mixes worker builds");
  }
}

const mib = (bytes) => bytes / 2 ** 20;
const summary = {
  generatedAt: new Date().toISOString(),
  zotero: reports[0].zotero,
  gecko: reports[0].gecko,
  papers: 146,
  works: 146_000,
  groups: {
    envelope: reports[0].workerSourceHash,
    rawPayload: reports[4].workerSourceHash,
  },
  scenarios: reports.map((report) => {
    const value = report.memoryAttribution;
    return {
      scope: value.scope,
      elapsedMs: value.elapsedMs,
      heapBaselineMiB: mib(value.baselineHeapAllocated),
      heapPeakMiB: mib(value.peakHeapAllocated),
      heapIncreaseMiB: mib(
        value.peakHeapAllocated - value.baselineHeapAllocated,
      ),
      heapAfterMiB: mib(value.afterHeapAllocated),
      residentPeakMiB: mib(value.peakResident),
      residentUniquePeakMiB: mib(value.peakResidentUnique),
      gcHeapPeakMiB: mib(value.peakGcHeap),
    };
  }),
  interpretation: {
    benchmark: false,
    minimizedBeforeMeasurement: true,
    conclusion:
      "The double-encoded envelope dominates transient heap; raw component validation does not.",
  },
};
await writeFile(
  resolve(directory, "attribution-summary.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
);
console.log(JSON.stringify(summary, null, 2));
