import {
  chunkSyncCitationsV2,
  type SyncMaterializedCitationV2,
} from "../../src/modules/syncBundleV2";
import type { SyncApplyPreferencesV2 } from "../../src/modules/syncApplyV2";

const DOCUMENT = "11111111-1111-4111-8111-111111111111";
const DEVICE = "22222222-2222-4222-8222-222222222222";
const WHEN = "2026-09-06T00:00:00.000Z";

export function fixture(papers: number): SyncApplyPreferencesV2 {
  const citations: Record<string, SyncMaterializedCitationV2> = {};
  const seeds: Record<string, unknown> = {};
  const targets: Record<string, unknown> = {};
  const monitored = [];
  for (let i = 0; i < papers; i++) {
    const key = `P${i.toString(36).toUpperCase().padStart(7, "0")}`;
    const works: SyncMaterializedCitationV2["works"] = {};
    for (let j = 0; j < 1000; j++) {
      const ordinal = i * 1000 + j + 1;
      works[`W${ordinal}`] = {
        firstSeenAt: WHEN,
        read: {
          value: ordinal % 3 === 0,
          stamp: { sequence: ordinal + papers, deviceId: DEVICE },
        },
      };
    }
    const seed = `W${10000000 + i}`;
    citations[`users/1/items/${key}`] = {
      seedOpenAlexId: seed,
      initializedAt: WHEN,
      lastCheckedAt: WHEN,
      totalCount: 1000,
      works,
    };
    seeds[seed] = {
      seenWorkIds: Object.keys(works),
      unreadWorkIds: Object.keys(works).filter((id) => !works[id].read.value),
      initializedAt: WHEN,
      lastCheckedAt: WHEN,
      totalCount: 1000,
      zoteroItem: {
        libraryID: 1,
        key,
        title: "Synthetic 引用",
        doi: "10.1000/test",
      },
    };
    targets[`users/1/items/${key}`] = {
      kind: "paper",
      monitored: true,
      stamp: { sequence: i + 1, deviceId: DEVICE },
    };
    monitored.push({
      libraryID: 1,
      key,
      title: "Synthetic 引用",
      addedAt: WHEN,
    });
  }
  const chunked = chunkSyncCitationsV2(DOCUMENT, citations);
  return {
    monitoredPapers: JSON.stringify({ papers: monitored }),
    monitoredCollections: '{"collections":[]}',
    citationState: JSON.stringify({ version: 1, seeds }),
    citationCoverageState: '{"version":1,"entries":{}}',
    syncDocumentId: DOCUMENT,
    syncLogicalClockState: JSON.stringify({
      version: 1,
      observedSequence: papers * 1001,
    }),
    syncCanonicalState: JSON.stringify({
      format: "citation-tracker-canonical-bundle",
      schemaVersion: 2,
      document: {
        format: "citation-tracker-sync",
        schemaVersion: 2,
        documentId: DOCUMENT,
        updatedAt: WHEN,
        updatedBy: DEVICE,
        maxSequence: papers * 1001,
        targets,
        coverageRecords: {},
        citationManifests: chunked.citationManifests,
      },
      chunks: chunked.chunks,
    }),
  };
}
