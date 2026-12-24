import type { SyncOperationGuard } from "./syncOperation";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import {
  readLocalStateComponent,
  runSerializedLocalStateMutation,
  transactLocalState,
} from "./localStateAccess";
import {
  buildSyncApplyStatePlan,
  SyncApplyError,
  SyncApplyLocalStateChangedError,
  type SyncApplyChangeSummary,
  type SyncApplyPlan,
  type SyncApplyPreferenceKey,
  type SyncApplyPreferences,
  type SyncApplyResolver,
} from "./syncApply";
import {
  materializeSyncCitationsV2,
  serializeSyncBundleV2,
} from "./syncBundleV2";
import type { SyncImportPreviewV2 } from "./syncImportV2";
import { serializeObservedSyncLogicalClock } from "./syncLogicalClock";
import { requestMonitoringProjection } from "./monitoringProjection";
import {
  parseCitationCoverageState,
  serializeCitationCoverageState,
  type CitationCoverageRecord,
} from "./citationCoverageState";

export type SyncApplyPreferenceKeyV2 =
  SyncApplyPreferenceKey | "citationCoverageState" | "syncLogicalClockState";

export type SyncApplyPreferencesV2 = Record<SyncApplyPreferenceKeyV2, string>;

export interface SyncApplyPlanV2 extends Omit<SyncApplyPlan, "preferences"> {
  baseStateToken: string;
  preferences: SyncApplyPreferencesV2;
  changes: SyncApplyChangeSummary;
}

export interface SyncApplyStoreV2 {
  read(key: SyncApplyPreferenceKeyV2): string;
  write(key: SyncApplyPreferenceKeyV2, value: string): void;
  refresh(
    previous: SyncApplyPreferencesV2,
    next: SyncApplyPreferencesV2,
    guard?: SyncOperationGuard,
  ): Promise<void>;
  log(error: Error): void;
}

type RuntimeSyncApplyStoreV2 = Pick<
  SyncApplyStoreV2,
  "read" | "refresh" | "log"
>;

const preferenceWriteOrderV2: SyncApplyPreferenceKeyV2[] = [
  "syncCanonicalState",
  "syncDocumentId",
  "monitoredPapers",
  "monitoredCollections",
  "citationState",
  "citationCoverageState",
  "syncLogicalClockState",
];

function stateTokenFromPreferences(
  preferences: SyncApplyPreferencesV2,
): string {
  return JSON.stringify(
    preferenceWriteOrderV2.map((key) => [key, preferences[key]]),
  );
}

export function currentSyncApplyStateTokenV2(
  store: Pick<SyncApplyStoreV2, "read"> = defaultStoreV2,
): string {
  return JSON.stringify(
    preferenceWriteOrderV2.map((key) => [key, store.read(key)]),
  );
}

const defaultStoreV2: RuntimeSyncApplyStoreV2 = {
  read: readLocalStateComponent,
  async refresh(_previous, _next, _guard) {
    requestMonitoringProjection(false, true);
  },
  log(error) {
    Zotero.logError(error);
  },
};

export function currentSyncApplyPreferencesV2(
  store: Pick<SyncApplyStoreV2, "read"> = defaultStoreV2,
): SyncApplyPreferencesV2 {
  return Object.fromEntries(
    preferenceWriteOrderV2.map((key) => [key, store.read(key)]),
  ) as SyncApplyPreferencesV2;
}

export function buildSyncApplyPlanV2(
  preview: Pick<SyncImportPreviewV2, "merged">,
  current: SyncApplyPreferencesV2,
  resolver: SyncApplyResolver,
): SyncApplyPlanV2 {
  const bundle = preview.merged;
  const base = buildSyncApplyStatePlan(
    {
      canonicalContent: serializeSyncBundleV2(bundle),
      documentId: bundle.document.documentId,
      targets: Object.fromEntries(
        Object.entries(bundle.document.targets).map(([path, target]) => [
          path,
          {
            kind: target.kind,
            monitored: target.monitored,
            // Logical mutation order is intentionally not converted back into
            // a wall clock. This timestamp is only local display metadata.
            addedAt: bundle.document.updatedAt,
          },
        ]),
      ),
      citations: materializeSyncCitationsV2(bundle),
    },
    current as SyncApplyPreferences,
    resolver,
  );
  return {
    ...base,
    baseStateToken: stateTokenFromPreferences(current),
    preferences: {
      ...base.preferences,
      citationCoverageState: serializeCitationCoverageState(
        mergeLocalCoverageRecords(
          bundle.document.coverageRecords,
          current.citationCoverageState,
          resolver,
        ),
      ),
      syncLogicalClockState: serializeObservedSyncLogicalClock(
        bundle.document.maxSequence,
        current.syncLogicalClockState,
      ),
    },
  };
}

function mergeLocalCoverageRecords(
  records: SyncImportPreviewV2["merged"]["document"]["coverageRecords"],
  currentContent: string,
  resolver: SyncApplyResolver,
): CitationCoverageRecord[] {
  const local = new Map(
    Object.values(parseCitationCoverageState(currentContent).entries).map(
      (record) => [`${record.libraryID}:${record.key}`, record],
    ),
  );
  for (const [path, record] of Object.entries(records)) {
    const paper = resolver.paper(path);
    if (!paper) continue;
    local.set(`${paper.libraryID}:${paper.key}`, {
      libraryID: paper.libraryID,
      key: paper.key,
      source: record.source,
      identifier: record.identifier,
      status: record.status,
      ...(record.reason ? { reason: record.reason } : {}),
      assessedAt: record.assessedAt,
      ...(record.nextRecheckAt ? { nextRecheckAt: record.nextRecheckAt } : {}),
      ...(record.seedOpenAlexId
        ? { seedOpenAlexId: record.seedOpenAlexId }
        : {}),
    });
  }
  return [...local.values()];
}

export async function applySyncImportPreviewV2(
  plan: SyncApplyPlanV2,
  guard?: SyncOperationGuard,
): Promise<void> {
  // Hosted v2 sync and its import are not offered under the tracker store
  // switch: the JSON state they read and write is not the plugin's state.
  if (trackerStoreEnabled())
    throw new Error("The v2 import is not available with the tracker store.");
  guard?.throwIfCancelled();
  guard?.trace?.event("apply-queued");
  return runSerializedLocalStateMutation(() => {
    guard?.throwIfCancelled();
    guard?.trace?.event("apply-dequeued");
    return applySyncImportPreviewV2ToRuntime(plan, guard);
  });
}

async function applySyncImportPreviewV2ToRuntime(
  plan: SyncApplyPlanV2,
  guard?: SyncOperationGuard,
): Promise<void> {
  const previous = currentSyncApplyPreferencesV2();
  if (stateTokenFromPreferences(previous) !== plan.baseStateToken) {
    throw new SyncApplyLocalStateChangedError();
  }
  const runtimeCommit = transactLocalState((current) => {
    // Admission is the non-cancellable boundary. Storage preparation and
    // atomic publication finish safely once this synchronous mutator starts.
    guard?.throwIfCancelled();
    guard?.trace?.event("apply-storage-start", { revision: current.revision });
    for (const key of preferenceWriteOrderV2) {
      if (current.payload[key] !== previous[key]) {
        throw new SyncApplyLocalStateChangedError();
      }
    }
    return {
      ...current.payload,
      ...plan.preferences,
    };
  });
  if (!runtimeCommit) {
    throw new SyncApplyError("The local state runtime is unavailable.");
  }
  const committed = await runtimeCommit;
  guard?.trace?.event("apply-storage-end", {
    revision: committed.snapshot.revision,
    changed: committed.changed,
  });
  requestMonitoringProjection(false, true, guard);
}

export async function applySyncImportPreviewV2ToStoreForTest(
  plan: SyncApplyPlanV2,
  store: SyncApplyStoreV2,
): Promise<void> {
  const previous = currentSyncApplyPreferencesV2(store);
  try {
    for (const key of preferenceWriteOrderV2) {
      store.write(key, plan.preferences[key]);
      if (store.read(key) !== plan.preferences[key]) {
        throw new SyncApplyError(`Could not verify local preference ${key}.`);
      }
    }
    await store.refresh(previous, plan.preferences);
  } catch (error) {
    let rollbackFailed = false;
    for (const key of [...preferenceWriteOrderV2].reverse()) {
      try {
        store.write(key, previous[key]);
        if (store.read(key) !== previous[key]) {
          throw new SyncApplyError(
            `Could not verify rolled-back local preference ${key}.`,
          );
        }
      } catch (rollbackError) {
        rollbackFailed = true;
        store.log(rollbackError as Error);
      }
    }
    try {
      await store.refresh(plan.preferences, previous);
    } catch (refreshError) {
      store.log(refreshError as Error);
    }
    if (rollbackFailed) {
      throw new SyncApplyError(
        "Could not fully roll back Citation Tracker synchronized state.",
        { cause: error },
      );
    }
    throw error;
  }
}
