// Citation counts per paper in one local-state profile, as aggregates only.
// Read-only: prints counts, never a title, path, key or work ID.
// Usage: node distribution.mjs "<profile>/citation-tracker/local-state-v1"
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";

const root = process.argv[2];
if (!root) throw new Error("Pass the local-state-v1 directory.");
const { currentGenerationId } = JSON.parse(
  await readFile(join(root, "current.json"), "utf8"),
);
const file = join(
  root,
  "generations",
  currentGenerationId,
  "sync-canonical-state.json",
);
const bundle = JSON.parse(await readFile(file, "utf8"));
const { document, chunks } = bundle;

const quantiles = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const sum = sorted.reduce((total, value) => total + value, 0);
  const top = Math.ceil(sorted.length / 10);
  return {
    papers: sorted.length,
    relationships: sum,
    mean: +(sum / sorted.length).toFixed(1),
    p10: at(0.1),
    p25: at(0.25),
    median: at(0.5),
    p75: at(0.75),
    p90: at(0.9),
    p95: at(0.95),
    p99: at(0.99),
    max: sorted.at(-1),
    zero: sorted.filter((value) => value === 0).length,
    over1000: sorted.filter((value) => value > 1000).length,
    shareOfTopTenth: +(
      sorted.slice(-top).reduce((total, value) => total + value, 0) / sum
    ).toFixed(3),
  };
};

const manifests = Object.values(document.citationManifests);
const known = manifests.map((entry) => entry.knownWorkCount);
const logs = known.filter((value) => value > 0).map(Math.log);
const mu = logs.reduce((total, value) => total + value, 0) / logs.length;
const sigma = Math.sqrt(
  logs.reduce((total, value) => total + (value - mu) ** 2, 0) / logs.length,
);
// How far the mean of so skewed a sample can be trusted: resampled means.
const means = Array.from({ length: 5000 }, () => {
  let total = 0;
  for (let i = 0; i < known.length; i++)
    total += known[Math.floor(Math.random() * known.length)];
  return total / known.length;
}).sort((a, b) => a - b);
const works = Object.values(chunks).flatMap((chunk) =>
  Object.values(chunk.works),
);
const perWork = new Map();
for (const chunk of Object.values(chunks))
  for (const id of Object.keys(chunk.works))
    perWork.set(id, (perWork.get(id) ?? 0) + 1);

console.log(
  JSON.stringify(
    {
      fileBytes: (await stat(file)).size,
      known: quantiles(known),
      reportedBySource: quantiles(manifests.map((entry) => entry.totalCount)),
      meanInterval95: [+means[125].toFixed(1), +means[4874].toFixed(1)],
      lognormal: { mu: +mu.toFixed(3), sigma: +sigma.toFixed(3) },
      readShare: +(
        works.filter((work) => work.read.value).length / works.length
      ).toFixed(3),
      distinctCitingWorks: perWork.size,
      targets: Object.keys(document.targets).length,
      coverageRecords: Object.keys(document.coverageRecords).length,
      stampDevices: new Set(works.map((work) => work.read.stamp.deviceId)).size,
    },
    null,
    2,
  ),
);
