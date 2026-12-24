import { performance } from "node:perf_hooks";
import { fixture } from "../local-state-stage-a/fixture";
import {
  chunkSyncCitationsV2,
  materializeSyncCitationsV2,
  parseSyncBundleV2,
} from "../../src/modules/syncBundleV2";
import {
  computeHostedMergeV2,
  type HostedMergeInputV2,
} from "../../src/modules/syncHostedMergeV2";

// Pure-computation scaling experiment. No Zotero profile, credentials or HTTP.
export function benchmark() {
  const results = [];
  for (const [papers, worksPerPaper] of [
    [10, 100],
    [100, 100],
    [10, 1000],
    [100, 1000],
  ]) {
    const base = parseSyncBundleV2(fixture(papers).syncCanonicalState);
    const citations = materializeSyncCitationsV2(base);
    for (const citation of Object.values(citations)) {
      citation.works = Object.fromEntries(
        Object.entries(citation.works).slice(0, worksPerPaper),
      );
      citation.totalCount = worksPerPaper;
    }
    const chunked = chunkSyncCitationsV2(base.document.documentId, citations);
    base.document.citationManifests = chunked.citationManifests;
    base.chunks = chunked.chunks;
    const remote = {
      format: "citation-tracker-device-snapshot" as const,
      schemaVersion: 2 as const,
      deviceId: base.document.updatedBy,
      generation: 1,
      writtenAt: base.document.updatedAt,
      document: base.document,
    };
    for (const mode of ["idle", "monitor-change"]) {
      const local = structuredClone(base);
      if (mode === "monitor-change") {
        local.document.maxSequence++;
        local.document.targets["users/1/items/NEWMON01"] = {
          kind: "paper",
          monitored: true,
          stamp: {
            sequence: local.document.maxSequence,
            deviceId: local.document.updatedBy,
          },
        };
      }
      const input: HostedMergeInputV2 = {
        local,
        lineage: base.document.documentId,
        snapshots: [remote],
        chunks: Object.entries(base.chunks),
        deviceId: remote.deviceId,
        now: Date.parse("2026-09-14T00:00:00.000Z"),
      };
      // Warm-up excluded. Keep all three measured samples, not only the best.
      computeHostedMergeV2(input);
      const samples = [];
      for (let sample = 0; sample < 3; sample++) {
        const started = performance.now();
        computeHostedMergeV2(input);
        samples.push(Math.round(performance.now() - started));
      }
      results.push({
        papers,
        worksPerPaper,
        relationships: papers * worksPerPaper,
        chunks: Object.keys(base.chunks).length,
        snapshots: 1,
        mode,
        samplesMs: samples,
      });
    }
  }
  return results;
}
