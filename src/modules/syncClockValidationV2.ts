import {
  materializeSyncCitationsV2,
  type CitationTrackerSyncBundleV2,
} from "./syncBundleV2";

const MAX_FUTURE_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

export class SyncImportV2ClockSkewError extends Error {
  constructor(
    public readonly path: string,
    public readonly timestamp: string,
  ) {
    super(`Citation Tracker v2 timestamp is too far in the future at ${path}.`);
    this.name = "SyncImportV2ClockSkewError";
  }
}

function assertTimestamp(
  timestamp: string,
  path: string,
  latestAllowed: number,
): void {
  if (Date.parse(timestamp) > latestAllowed) {
    throw new SyncImportV2ClockSkewError(path, timestamp);
  }
}

export function assertSyncImportClockIsSafeV2(
  bundle: CitationTrackerSyncBundleV2,
  now = Date.now(),
): void {
  const latestAllowed = now + MAX_FUTURE_CLOCK_SKEW_MS;
  assertTimestamp(bundle.document.updatedAt, "updatedAt", latestAllowed);
  for (const [paperPath, citation] of Object.entries(
    materializeSyncCitationsV2(bundle),
  )) {
    const path = `citations.${paperPath}`;
    assertTimestamp(
      citation.initializedAt,
      `${path}.initializedAt`,
      latestAllowed,
    );
    assertTimestamp(
      citation.lastCheckedAt,
      `${path}.lastCheckedAt`,
      latestAllowed,
    );
    for (const [workId, work] of Object.entries(citation.works)) {
      assertTimestamp(
        work.firstSeenAt,
        `${path}.works.${workId}.firstSeenAt`,
        latestAllowed,
      );
    }
  }
}
