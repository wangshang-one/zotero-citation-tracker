import { SyncDiagnosticTrace, syncDocumentScale } from "./syncDiagnostics";
import { getEffectiveMonitoringSnapshot } from "./effectiveMonitoring";
import {
  readReferencedCitationChunksV2,
  SupabaseChunkReadIncompleteError,
} from "./supabaseChunkReadV2";
import { readLocalStateSnapshot } from "./localStateAccess";
import { mergeHostedInDedicatedWorker } from "./syncMergeWorkerClient";
import {
  computeHostedMergeV2,
  type HostedMergeInputV2,
  type HostedMergeResultV2,
} from "./syncHostedMergeV2";
import packageJson from "../../package.json";
import {
  applySyncImportPreviewV2,
  buildSyncApplyPlanV2,
  currentSyncApplyPreferencesV2,
  currentSyncApplyStateTokenV2,
  type SyncApplyPlanV2,
} from "./syncApplyV2";
import {
  SyncApplyLocalStateChangedError,
  zoteroSyncApplyResolver,
} from "./syncApply";
import {
  type CitationTrackerSyncBundleV2,
  validateSyncBundleV2,
} from "./syncBundleV2";
import type { LocalSyncPreviewV2 } from "./syncConversionV2";
import {
  serializeSyncDeviceSnapshotV2,
  type CitationTrackerDeviceSnapshotV2,
} from "./syncDeviceSnapshotV2";
import { serializeSyncDocumentV2 } from "./syncDocumentV2";
import { createCurrentSyncExportPreviewV2 } from "./syncExportV2";
import { currentSyncDeviceId } from "./syncIdentity";
import {
  addMissingCoverageToCanonicalV2,
  completeSyncCoverageBootstrapV2,
  currentSyncCoverageBootstrapV2,
  type SyncCoverageBootstrapV2,
} from "./syncCoverageBootstrapV2";
import { type SyncImportPreviewV2 } from "./syncImportV2";
import {
  measureSyncStorageOverviewV2,
  type SyncStorageOverviewV2,
} from "./syncMetricsV2";
import {
  runExclusiveSyncOperation,
  type SyncOperationGuard,
} from "./syncOperation";
import { sha256Hex } from "./syncHash";
import {
  hostedSyncConnection,
  captureHostedSyncSessionGuard,
} from "./supabaseRuntime";
import {
  SupabaseSyncError,
  type SupabaseSyncClient,
  type SupabaseSyncOperation,
  type SupabaseSyncSnapshotV2,
  withSupabaseSyncOperation,
} from "./supabaseSyncClient";

const MAX_HOSTED_DEVICE_SNAPSHOTS = 256;
const MAX_CONFLICT_ATTEMPTS = 3;
const MAX_LOCAL_STATE_CHANGE_ATTEMPTS = 3;
const COMPARISON_DEVICE_ID = "00000000-0000-4000-8000-000000000000";
const COMPARISON_TIME = "1970-01-01T00:00:00.000Z";

export class SupabaseHostedSyncV2InvariantError extends Error {
  constructor(
    message: string,
    readonly failureKind:
      | "invalid-document"
      | "verification-failed"
      | "hosted-response-verification" = "invalid-document",
  ) {
    super(message);
    this.name = "SupabaseHostedSyncV2InvariantError";
  }
}

export class SupabaseSyncLocalStateChangedError extends Error {
  constructor() {
    super(
      "Citation Tracker state kept changing while synchronization was in progress.",
    );
    this.name = "SupabaseSyncLocalStateChangedError";
  }
}

export interface SupabaseSyncTransactionResultV2 {
  written: boolean;
  generation: number;
  revision: number;
  deviceSnapshotsIncluded: number;
  attempts: number;
  applied: SyncApplyPlanV2["applied"];
  changes: SyncApplyPlanV2["changes"];
  retainedMissing: SyncApplyPlanV2["retainedMissing"];
  snapshotMetrics?: SyncStorageOverviewV2;
}

export type SupabaseSyncTransactionResultWithMetricsV2 =
  SupabaseSyncTransactionResultV2 & {
    snapshotMetrics: SyncStorageOverviewV2;
  };

export interface SupabaseSyncTransactionOptionsV2 {
  includeStorageMetrics?: boolean;
  trigger?: "automatic" | "manual-or-maintenance";
}

export type SupabaseSyncPreviewV2 = Pick<
  SyncImportPreviewV2,
  "local" | "merged" | "localDiagnostics"
>;

export interface SupabaseSyncTransactionWorkflowV2 {
  monitoredPaperCount?(): number;
  sessionGuard?(): SyncOperationGuard;
  connect(forceRefresh?: boolean): Promise<{
    client: Pick<
      SupabaseSyncClient,
      | "registerDevice"
      | "listDevices"
      | "getAccountV2"
      | "listCitationChunksV2"
      | "putCitationChunkV2"
      | "listSnapshotsV2"
      | "putSnapshotV2"
    >;
    accessToken: string;
  }>;
  mergeHosted?(
    input: HostedMergeInputV2,
    trace?: SyncDiagnosticTrace,
  ): Promise<HostedMergeResultV2>;
  local(now: Date): LocalSyncPreviewV2;
  localStateToken(): string;
  coverageBootstrap(): SyncCoverageBootstrapV2;
  completeCoverageBootstrap(): void;
  deviceId(): string;
  plan(preview: SupabaseSyncPreviewV2): SyncApplyPlanV2;
  apply(plan: SyncApplyPlanV2, guard?: SyncOperationGuard): Promise<void>;
  device(): { displayName: string; platform: string; appVersion: string };
}

export const defaultSupabaseSyncTransactionWorkflowV2: SupabaseSyncTransactionWorkflowV2 =
  {
    monitoredPaperCount: () => {
      const monitoring = getEffectiveMonitoringSnapshot();
      return monitoring.pending ? -1 : monitoring.items.length;
    },
    sessionGuard: captureHostedSyncSessionGuard,
    connect: hostedSyncConnection,
    mergeHosted: mergeHostedInDedicatedWorker,
    local(now) {
      return createCurrentSyncExportPreviewV2(now.toISOString());
    },
    localStateToken: currentSyncApplyStateTokenV2,
    coverageBootstrap: currentSyncCoverageBootstrapV2,
    completeCoverageBootstrap: completeSyncCoverageBootstrapV2,
    deviceId: currentSyncDeviceId,
    plan(preview) {
      return buildSyncApplyPlanV2(
        preview,
        currentSyncApplyPreferencesV2(),
        zoteroSyncApplyResolver,
      );
    },
    apply: applySyncImportPreviewV2,
    device() {
      const platform = Services.appinfo.OS;
      return {
        displayName: `Zotero (${platform})`,
        platform,
        appVersion: packageJson.version,
      };
    },
  };

function verifiedLineage(
  rows: SupabaseSyncSnapshotV2[],
  accountDocumentId: string | null,
): string | undefined {
  if (rows.length > MAX_HOSTED_DEVICE_SNAPSHOTS) {
    throw new SupabaseHostedSyncV2InvariantError(
      "The hosted account contains too many device snapshots.",
    );
  }
  const lineages = new Set(rows.map((row) => row.documentId));
  if (lineages.size > 1) {
    throw new SupabaseHostedSyncV2InvariantError(
      "The hosted account contains more than one sync lineage.",
    );
  }
  const snapshotLineage = lineages.values().next().value as string | undefined;
  if (
    accountDocumentId &&
    snapshotLineage &&
    accountDocumentId !== snapshotLineage
  ) {
    throw new SupabaseHostedSyncV2InvariantError(
      "The hosted account lineage does not match its snapshots.",
    );
  }
  return accountDocumentId || snapshotLineage;
}

function transactionPreview(
  local: LocalSyncPreviewV2,
  localBundle: CitationTrackerSyncBundleV2,
  merged: CitationTrackerSyncBundleV2,
): SupabaseSyncPreviewV2 {
  return {
    local: localBundle,
    merged,
    localDiagnostics: local.diagnostics,
  };
}

function comparableDocument(bundle: CitationTrackerSyncBundleV2): string {
  return serializeSyncDocumentV2({
    ...bundle.document,
    updatedAt: COMPARISON_TIME,
    updatedBy: COMPARISON_DEVICE_ID,
  });
}

function outboundBundle(
  merged: CitationTrackerSyncBundleV2,
  deviceId: string,
  writtenAt: string,
): CitationTrackerSyncBundleV2 {
  return validateSyncBundleV2({
    ...merged,
    document: {
      ...merged.document,
      updatedAt: writtenAt,
      updatedBy: deviceId,
    },
  });
}

async function atHostedOperation<T>(
  operation: SupabaseSyncOperation,
  guard: SyncOperationGuard,
  action: () => Promise<T>,
): Promise<T> {
  guard.throwIfCancelled();
  try {
    const result = await (guard.trace
      ? guard.trace.measure(operation, action)
      : action());
    guard.throwIfCancelled();
    return result;
  } catch (error) {
    guard.throwIfCancelled();
    throw withSupabaseSyncOperation(error, operation);
  }
}

function snapshotMatchesExpectedWrite(
  row: SupabaseSyncSnapshotV2,
  expected: CitationTrackerDeviceSnapshotV2,
  expectedRevision: number,
  expectedAppVersion: string,
): boolean {
  const payloadText = serializeSyncDeviceSnapshotV2(expected);
  return (
    row.deviceId === expected.deviceId &&
    row.documentId === expected.document.documentId &&
    row.generation === expected.generation &&
    row.revision === expectedRevision + 1 &&
    row.appVersion === expectedAppVersion &&
    row.payloadEncoding === "canonical-v2" &&
    row.writtenAt === expected.writtenAt &&
    row.payloadText === payloadText &&
    row.payloadHash === sha256Hex(payloadText)
  );
}

async function putAndConfirmSnapshot(
  client: Pick<SupabaseSyncClient, "listSnapshotsV2" | "putSnapshotV2">,
  accessToken: string,
  snapshot: CitationTrackerDeviceSnapshotV2,
  expectedRevision: number,
  appVersion: string,
  guard: SyncOperationGuard,
): Promise<SupabaseSyncSnapshotV2> {
  try {
    const saved = await atHostedOperation("put-snapshot-response", guard, () =>
      client.putSnapshotV2(accessToken, snapshot, expectedRevision, appVersion),
    );
    if (
      snapshotMatchesExpectedWrite(
        saved,
        snapshot,
        expectedRevision,
        appVersion,
      )
    ) {
      return saved;
    }
    throw new SupabaseSyncError(
      "response",
      "The hosted snapshot write returned an unverifiable row.",
      undefined,
      undefined,
      "put-snapshot-response",
    );
  } catch (error) {
    if (
      !(error instanceof SupabaseSyncError) ||
      error.kind !== "response" ||
      error.status !== undefined
    ) {
      throw error;
    }
    const rows = await atHostedOperation("confirm-snapshot-write", guard, () =>
      client.listSnapshotsV2(accessToken),
    );
    const saved = rows.find((row) => row.deviceId === snapshot.deviceId);
    if (
      saved &&
      snapshotMatchesExpectedWrite(
        saved,
        snapshot,
        expectedRevision,
        appVersion,
      )
    ) {
      return saved;
    }
    throw new SupabaseSyncError(
      "response",
      "The hosted snapshot write could not be confirmed after an invalid response.",
      undefined,
      undefined,
      "confirm-snapshot-write",
    );
  }
}

async function runAttemptV2(
  now: Date,
  workflow: SupabaseSyncTransactionWorkflowV2,
  attempt: number,
  forceRefresh: boolean,
  options: SupabaseSyncTransactionOptionsV2,
  guard: SyncOperationGuard,
): Promise<SupabaseSyncTransactionResultV2> {
  const trace = guard.trace!;
  trace.event("attempt-start");
  const { client, accessToken } = await atHostedOperation(
    "connect",
    guard,
    () => workflow.connect(forceRefresh),
  );
  const deviceId = workflow.deviceId();
  const device = workflow.device();
  const devices = await atHostedOperation("list-devices", guard, () =>
    client.listDevices(accessToken),
  );
  const registeredDevice = devices.find(
    (candidate) => candidate.deviceId === deviceId,
  );
  await atHostedOperation("register-device", guard, () =>
    client.registerDevice(accessToken, {
      deviceId,
      ...device,
      displayName: registeredDevice?.displayName || device.displayName,
    }),
  );

  const [account, rows] = await Promise.all([
    atHostedOperation("get-account", guard, () =>
      client.getAccountV2(accessToken),
    ),
    atHostedOperation("list-snapshots", guard, () =>
      client.listSnapshotsV2(accessToken),
    ),
  ]);
  for (const row of rows) {
    trace.event("snapshot-observed", {
      hash: row.payloadHash,
      generation: row.generation,
      revision: row.revision,
    });
  }
  const lineage = verifiedLineage(rows, account.documentId);
  const local = trace.measureSync("local-export", () => workflow.local(now));
  const coverageBootstrap = workflow.coverageBootstrap();
  const localStateToken = trace.measureSync("local-token-capture", () =>
    workflow.localStateToken(),
  );
  trace.event("local-captured", {
    revision: readLocalStateSnapshot()?.revision ?? -1,
  });
  trace.sample("local-scale", () => ({
    ...syncDocumentScale(local.bundle.document),
    monitoredPaperCount: workflow.monitoredPaperCount?.() ?? -1,
  }));
  const activeLineage = lineage || local.bundle.document.documentId;
  let chunkReadBatches = 0;
  const chunkRows = await readReferencedCitationChunksV2(
    activeLineage,
    account.userId,
    rows,
    (hashes) =>
      atHostedOperation("list-citation-chunks", guard, () => {
        if (hashes.length) chunkReadBatches += 1;
        return client.listCitationChunksV2(accessToken, activeLineage, hashes);
      }),
  );
  trace.event("remote-read", {
    snapshotCount: rows.length,
    chunkCount: chunkRows.length,
    referencedChunkCount: chunkRows.length,
    chunkReadBatches,
    payloadCodeUnits: [...rows, ...chunkRows].reduce(
      (n, row) => n + row.payloadText.length,
      0,
    ),
  });
  const chunks = new Map(chunkRows.map((row) => [row.chunkHash, row.payload]));
  const input: HostedMergeInputV2 = {
    local: local.bundle,
    lineage,
    snapshots: rows.map((row) => row.payload),
    chunks: [...chunks],
    deviceId,
    now: now.getTime(),
  };
  trace.event("before-merge");
  const computed = workflow.mergeHosted
    ? await workflow.mergeHosted(input, trace)
    : computeHostedMergeV2(input);
  guard.throwIfCancelled();
  if (
    trace.measureSync("local-token-after-merge", () =>
      workflow.localStateToken(),
    ) !== localStateToken
  ) {
    throw new SupabaseSyncLocalStateChangedError();
  }
  trace.event("after-merge");
  const { localBundle, ownBundle } = computed;
  let { merged } = computed;

  merged = trace.measureSync(
    "coverage-bootstrap",
    () =>
      addMissingCoverageToCanonicalV2(merged, coverageBootstrap, deviceId)
        .bundle,
  );

  const own = rows.find((row) => row.deviceId === deviceId);
  const written = trace.measureSync(
    "outbound-compare",
    () =>
      !ownBundle ||
      own?.payloadEncoding === "v2-pre-coverage-records" ||
      comparableDocument(ownBundle) !== comparableDocument(merged),
  );
  const finalBundle = trace.measureSync("outbound-prepare", () =>
    written ? outboundBundle(merged, deviceId, now.toISOString()) : merged,
  );
  if (
    trace.measureSync("local-token-before-plan", () =>
      workflow.localStateToken(),
    ) !== localStateToken
  ) {
    throw new SupabaseSyncLocalStateChangedError();
  }
  guard.throwIfCancelled();
  const plan = trace.measureSync("apply-plan", () =>
    workflow.plan(transactionPreview(local, localBundle, finalBundle)),
  );
  trace.event("after-plan");
  await workflow.apply(plan, guard);
  trace.event("local-applied", {
    revision: readLocalStateSnapshot()?.revision ?? -1,
  });
  trace.event("after-apply");
  guard.throwIfCancelled();

  const generation = (own?.generation ?? 0) + 1;
  if (written && !Number.isSafeInteger(generation)) {
    throw new SupabaseHostedSyncV2InvariantError(
      "The hosted snapshot generation cannot be advanced safely.",
    );
  }
  const snapshotForMetrics: CitationTrackerDeviceSnapshotV2 = written
    ? {
        format: "citation-tracker-device-snapshot",
        schemaVersion: 2,
        deviceId,
        generation,
        writtenAt: now.toISOString(),
        document: finalBundle.document,
      }
    : own!.payload;

  // Both endings report the same attempt: what the plan did, how many
  // device snapshots it read, and — when asked — the size of the bundle
  // this ending stands for. One builder so a new field cannot reach only
  // one of them.
  const attemptResult = (
    outcome: { written: boolean; generation: number; revision: number },
    measured: CitationTrackerSyncBundleV2,
  ) => ({
    ...outcome,
    deviceSnapshotsIncluded: rows.length,
    attempts: attempt,
    applied: plan.applied,
    changes: plan.changes,
    retainedMissing: plan.retainedMissing,
    ...(options.includeStorageMetrics
      ? {
          snapshotMetrics: measureSyncStorageOverviewV2(
            measured,
            snapshotForMetrics,
          ),
        }
      : {}),
  });

  if (!written) {
    if (coverageBootstrap.pending) workflow.completeCoverageBootstrap();
    return attemptResult(
      {
        written: false,
        generation: own!.generation,
        revision: own!.revision,
      },
      ownBundle!,
    );
  }

  for (const [hash, chunk] of Object.entries(finalBundle.chunks)) {
    if (chunks.has(hash)) continue;
    const savedChunk = await atHostedOperation(
      "put-citation-chunk",
      guard,
      () => client.putCitationChunkV2(accessToken, deviceId, chunk),
    );
    if (savedChunk.chunkHash !== hash) {
      throw new SupabaseHostedSyncV2InvariantError(
        "A hosted citation chunk could not be verified after writing.",
        "hosted-response-verification",
      );
    }
  }

  const saved = await putAndConfirmSnapshot(
    client,
    accessToken,
    snapshotForMetrics,
    own?.revision ?? 0,
    device.appVersion,
    guard,
  );
  trace.event("after-upload", {
    hash: saved.payloadHash,
    generation: saved.generation,
    revision: saved.revision,
  });
  if (coverageBootstrap.pending) workflow.completeCoverageBootstrap();
  return attemptResult(
    { written: true, generation: saved.generation, revision: saved.revision },
    finalBundle,
  );
}

export async function runSupabaseSyncTransactionV2(
  now = new Date(),
  workflow: SupabaseSyncTransactionWorkflowV2 = defaultSupabaseSyncTransactionWorkflowV2,
  options: SupabaseSyncTransactionOptionsV2 = {},
): Promise<SupabaseSyncTransactionResultV2> {
  return runExclusiveSyncOperation(async (runtimeGuard) => {
    const sessionGuard = workflow.sessionGuard?.();
    const guard: SyncOperationGuard = {
      throwIfCancelled() {
        runtimeGuard.throwIfCancelled();
        sessionGuard?.throwIfCancelled();
      },
    };
    const trace = new SyncDiagnosticTrace();
    guard.trace = trace;
    trace.event("run-start", {
      trigger: options.trigger ?? "manual-or-maintenance",
    });
    let attempt = 0;
    let conflictCount = 0;
    let localStateChangeCount = 0;
    let incompleteReadRetried = false;
    let authenticationRefreshed = false;
    let forceRefresh = false;
    while (true) {
      guard.throwIfCancelled();
      attempt += 1;
      trace.attempt = attempt;
      try {
        const result = await runAttemptV2(
          new Date(now.getTime()),
          workflow,
          attempt,
          forceRefresh,
          options,
          guard,
        );
        trace.event("run-complete", { written: result.written });
        return result;
      } catch (error) {
        try {
          guard.throwIfCancelled();
        } catch (cancelled) {
          trace.event("run-cancelled");
          throw cancelled;
        }
        trace.event("attempt-failed", {
          kind: error instanceof Error ? error.name : "unknown",
          revision: readLocalStateSnapshot()?.revision ?? -1,
        });
        // Maintenance may remove chunks after the snapshot read. Re-read the
        // whole baseline once; never merge a partial response or use stale data.
        if (
          error instanceof SupabaseChunkReadIncompleteError &&
          !incompleteReadRetried
        ) {
          incompleteReadRetried = true;
          forceRefresh = false;
          trace.event("retry-incomplete-chunks");
          continue;
        }
        if (
          (error instanceof SupabaseSyncLocalStateChangedError ||
            error instanceof SyncApplyLocalStateChangedError) &&
          localStateChangeCount < MAX_LOCAL_STATE_CHANGE_ATTEMPTS - 1
        ) {
          trace.event("retry-local-change");
          localStateChangeCount += 1;
          forceRefresh = false;
          continue;
        }
        if (error instanceof SupabaseSyncError) {
          if (error.kind === "authentication" && !authenticationRefreshed) {
            authenticationRefreshed = true;
            forceRefresh = true;
            continue;
          }
          if (
            error.kind === "conflict" &&
            conflictCount < MAX_CONFLICT_ATTEMPTS - 1
          ) {
            conflictCount += 1;
            forceRefresh = false;
            continue;
          }
        }
        throw error;
      }
    }
  });
}

export async function runSupabaseSyncTransactionWithMetricsV2(
  now = new Date(),
  workflow: SupabaseSyncTransactionWorkflowV2 = defaultSupabaseSyncTransactionWorkflowV2,
): Promise<SupabaseSyncTransactionResultWithMetricsV2> {
  const result = await runSupabaseSyncTransactionV2(now, workflow, {
    includeStorageMetrics: true,
  });
  if (!result.snapshotMetrics) {
    throw new SupabaseHostedSyncV2InvariantError(
      "The requested storage metrics were not produced.",
    );
  }
  return result as SupabaseSyncTransactionResultWithMetricsV2;
}
