import { assert } from "chai";
import { chunkSyncCitationsV2 } from "../src/modules/syncBundleV2";
import type { SyncSizePressure } from "../src/modules/syncMetrics";
import { measureSyncBundleV2 } from "../src/modules/syncMetricsV2";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";
const MEASURED_AT = "2026-08-31T00:00:00.000Z";

interface GrowthScenario {
  name: string;
  papers: number;
  worksPerPaper: number;
  expected: {
    envelopeBytes: number;
    documentBytes: number;
    chunkBytes: number;
    chunkPressure: SyncSizePressure;
  };
}

export const SCENARIOS: GrowthScenario[] = [
  {
    name: "personal",
    papers: 50,
    worksPerPaper: 25,
    expected: {
      envelopeBytes: 31_731,
      documentBytes: 29_403,
      chunkBytes: 303_029,
      chunkPressure: "normal",
    },
  },
  {
    name: "active",
    papers: 250,
    worksPerPaper: 100,
    expected: {
      envelopeBytes: 157_433,
      documentBytes: 146_705,
      chunkBytes: 5_991_563,
      chunkPressure: "normal",
    },
  },
  {
    name: "high-growth",
    papers: 500,
    worksPerPaper: 250,
    expected: {
      envelopeBytes: 314_434,
      documentBytes: 293_206,
      chunkBytes: 29_955_732,
      chunkPressure: "blocked",
    },
  },
];

function paperPath(index: number): string {
  return `users/1/items/P${index.toString(36).toUpperCase().padStart(7, "0")}`;
}

export function growthFixture({ papers, worksPerPaper }: GrowthScenario) {
  const citations = Object.fromEntries(
    Array.from({ length: papers }, (_, paperIndex) => {
      const works = Object.fromEntries(
        Array.from({ length: worksPerPaper }, (_, workIndex) => {
          const ordinal = paperIndex * worksPerPaper + workIndex + 1;
          return [
            `W${ordinal}`,
            {
              firstSeenAt: MEASURED_AT,
              read: {
                value: ordinal % 3 === 0,
                stamp: {
                  sequence: papers + ordinal,
                  deviceId: DEVICE_ID,
                },
              },
            },
          ];
        }),
      );
      return [
        paperPath(paperIndex),
        {
          seedOpenAlexId: `W${1_000_000 + paperIndex}`,
          initializedAt: MEASURED_AT,
          lastCheckedAt: MEASURED_AT,
          totalCount: worksPerPaper,
          works,
        },
      ];
    }),
  );
  const chunked = chunkSyncCitationsV2(DOCUMENT_ID, citations);
  const targets = Object.fromEntries(
    Array.from({ length: papers }, (_, paperIndex) => [
      paperPath(paperIndex),
      {
        kind: "paper" as const,
        monitored: true,
        stamp: { sequence: paperIndex + 1, deviceId: DEVICE_ID },
      },
    ]),
  );
  const document = {
    format: "citation-tracker-sync" as const,
    schemaVersion: 2 as const,
    documentId: DOCUMENT_ID,
    updatedAt: MEASURED_AT,
    updatedBy: DEVICE_ID,
    maxSequence: papers + papers * worksPerPaper,
    targets,
    coverageRecords: {},
    citationManifests: chunked.citationManifests,
  };
  return {
    bundle: {
      format: "citation-tracker-canonical-bundle" as const,
      schemaVersion: 2 as const,
      document,
      chunks: chunked.chunks,
    },
    snapshot: {
      format: "citation-tracker-device-snapshot" as const,
      schemaVersion: 2 as const,
      deviceId: DEVICE_ID,
      generation: 1,
      writtenAt: MEASURED_AT,
      document,
    },
  };
}

export function assertGrowthScenario(scenario: GrowthScenario): void {
  const { bundle, snapshot } = growthFixture(scenario);
  const metrics = measureSyncBundleV2(bundle, snapshot);

  assert.equal(metrics.papers, scenario.papers);
  assert.equal(metrics.targets, scenario.papers);
  assert.equal(metrics.works, scenario.papers * scenario.worksPerPaper);
  assert.equal(metrics.chunkCount, scenario.papers);
  assert.equal(metrics.largestPapers[0].works, scenario.worksPerPaper);
  assert.equal(metrics.envelope.bytes, scenario.expected.envelopeBytes);
  assert.equal(metrics.document.bytes, scenario.expected.documentBytes);
  assert.equal(metrics.chunks.bytes, scenario.expected.chunkBytes);
  assert.equal(metrics.chunks.pressure, scenario.expected.chunkPressure);
}
