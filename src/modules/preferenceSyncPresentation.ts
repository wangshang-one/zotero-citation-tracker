import type { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import { type LocalStateDiskUsage } from "./localStateDiskUsage";
import type {
  SyncConversionV2Diagnostic,
  SyncConversionV2DiagnosticCode,
} from "./syncConversionV2";
import type { SyncApplyPlanV2 } from "./syncApplyV2";
import { SyncBundleV2ValidationError } from "./syncBundleV2";
import {
  SyncDocumentV2ConflictError,
  type SyncDocumentV2ConflictKind,
} from "./syncMergeV2";
import type { SyncSizePressure } from "./syncMetrics";
import { type SyncStorageOverviewV2 } from "./syncMetricsV2";
import { SyncImportV2ClockSkewError } from "./syncImportV2";
import type { SupabaseSyncStorageSummary } from "./supabaseSyncClient";

const diagnosticReasonIds: Record<
  SyncConversionV2DiagnosticCode,
  | "sync-export-reason-missing-object"
  | "sync-export-reason-non-portable-path"
  | "sync-export-reason-invalid-record"
  | "sync-export-reason-duplicate-citation"
> = {
  "missing-object": "sync-export-reason-missing-object",
  "non-portable-path": "sync-export-reason-non-portable-path",
  "invalid-record": "sync-export-reason-invalid-record",
  "duplicate-citation": "sync-export-reason-duplicate-citation",
};

const importConflictMessageIds: Record<
  SyncDocumentV2ConflictKind,
  | "sync-import-conflict-document"
  | "sync-import-conflict-seed"
  | "sync-import-conflict-mutation"
> = {
  "document-id": "sync-import-conflict-document",
  "seed-openalex-id": "sync-import-conflict-seed",
  "duplicate-mutation": "sync-import-conflict-mutation",
};

function element<T extends Element>(doc: Document, id: string): T | null {
  return doc.querySelector<T>(`#${id}`);
}

export function formatSyncBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  const digits = value >= 10 || unit === "B" ? 0 : 1;
  return `${value.toFixed(digits)} ${unit}`;
}

export type SyncPreferenceLocalizer = (
  id: FluentMessageId,
  options?: { args?: Record<string, unknown> },
) => string;

const defaultLocalizer: SyncPreferenceLocalizer = (id, options) =>
  options ? getString(id, options) : getString(id);

function syncPressureLabel(
  pressure: SyncSizePressure,
  localize: SyncPreferenceLocalizer,
): string {
  return localize(`pref-sync-size-${pressure}` as FluentMessageId);
}

function formatSyncPercent(ratio: number): string {
  const rounded = Math.min(999, Math.floor(ratio * 100));
  return ratio > 0 && rounded === 0 ? "<1" : String(rounded);
}

function setDisplayedValue(element: HTMLElement, value: string): void {
  element.removeAttribute("data-l10n-id");
  element.textContent = value;
}

export function showSyncSizeStatus(
  doc: Document,
  metrics: SyncStorageOverviewV2,
  localize: SyncPreferenceLocalizer = defaultLocalizer,
): void {
  const container = element<XULElement>(
    doc,
    "citationtracker-sync-storage-metrics",
  );
  const knownWorksValue = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-known-works-value",
  );
  const nextSnapshotValue = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-next-snapshot-value",
  );
  const snapshotStatusValue = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-snapshot-status-value",
  );
  if (
    !container ||
    !knownWorksValue ||
    !nextSnapshotValue ||
    !snapshotStatusValue
  ) {
    return;
  }

  setDisplayedValue(knownWorksValue, metrics.works.toLocaleString());
  setDisplayedValue(
    nextSnapshotValue,
    localize("pref-sync-storage-next-snapshot-value", {
      args: {
        size: formatSyncBytes(metrics.envelope.bytes),
        limit: formatSyncBytes(metrics.envelope.maxBytes),
        percent: formatSyncPercent(metrics.envelope.ratio),
      },
    }),
  );
  setDisplayedValue(
    snapshotStatusValue,
    syncPressureLabel(metrics.envelope.pressure, localize),
  );
  container.hidden = false;
}

export function showLocalStateDiskUsage(
  doc: Document,
  usage: LocalStateDiskUsage,
  localize: SyncPreferenceLocalizer = defaultLocalizer,
): void {
  const stored = element<HTMLElement>(
    doc,
    "citationtracker-local-state-stored-value",
  );
  const available = element<HTMLElement>(
    doc,
    "citationtracker-local-state-available-value",
  );
  if (!stored || !available) return;
  setDisplayedValue(stored, formatSyncBytes(usage.storedBytes));
  setDisplayedValue(
    available,
    usage.availableBytes === undefined
      ? localize("pref-sync-storage-local-unavailable")
      : formatSyncBytes(usage.availableBytes),
  );
}

export function showHostedSyncStorageSummary(
  doc: Document,
  summary: SupabaseSyncStorageSummary,
  localize: SyncPreferenceLocalizer = defaultLocalizer,
): void {
  const container = element<XULElement>(
    doc,
    "citationtracker-sync-storage-hosted-metrics",
  );
  const total = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-hosted-total-value",
  );
  const snapshots = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-hosted-snapshots-value",
  );
  const cleanupValue = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-hosted-cleanup-value",
  );
  if (!container || !total || !snapshots || !cleanupValue) return;
  setDisplayedValue(
    total,
    localize("pref-sync-storage-hosted-total-value", {
      args: { size: formatSyncBytes(summary.totalPayloadBytes) },
    }),
  );
  setDisplayedValue(
    snapshots,
    localize("pref-sync-storage-hosted-snapshots-value", {
      args: {
        active: summary.activeDeviceSnapshots,
        retired: summary.retiredDeviceSnapshots,
      },
    }),
  );
  setDisplayedValue(
    cleanupValue,
    summary.eligibleRetiredSnapshots === 0
      ? localize("pref-sync-storage-hosted-cleanup-none")
      : localize("pref-sync-storage-hosted-cleanup-value", {
          args: {
            snapshots: summary.eligibleRetiredSnapshots,
            size: formatSyncBytes(summary.eligibleRetiredSnapshotPayloadBytes),
          },
        }),
  );
  for (const [id, value] of Object.entries({
    "statistics-cloud-time": new Date().toLocaleString(),
  })) {
    const node = element<HTMLElement>(doc, `citationtracker-${id}`);
    if (node) setDisplayedValue(node, value);
  }
  container.hidden = false;
}

export type HostedSyncStoragePlaceholder =
  "sign-in" | "loading" | "unavailable";

export function showHostedSyncStoragePlaceholder(
  doc: Document,
  state: HostedSyncStoragePlaceholder,
  localize: SyncPreferenceLocalizer = defaultLocalizer,
): void {
  const container = element<XULElement>(
    doc,
    "citationtracker-sync-storage-hosted-metrics",
  );
  const values = [
    element<HTMLElement>(
      doc,
      "citationtracker-sync-storage-hosted-total-value",
    ),
    element<HTMLElement>(
      doc,
      "citationtracker-sync-storage-hosted-snapshots-value",
    ),
    element<HTMLElement>(
      doc,
      "citationtracker-sync-storage-hosted-cleanup-value",
    ),
  ];
  if (!container || values.some((value) => !value)) return;
  const message = localize(
    `pref-sync-storage-hosted-${state}-value` as FluentMessageId,
  );
  for (const value of values) {
    setDisplayedValue(value!, message);
  }
  for (const id of ["cloud-time"]) {
    const node = element<HTMLElement>(doc, `citationtracker-statistics-${id}`);
    if (node) setDisplayedValue(node, message);
  }
  container.hidden = false;
}

function diagnosticSource(
  source: SyncConversionV2Diagnostic["source"],
): string {
  switch (source) {
    case "paper":
      return getString("sync-export-diagnostic-paper");
    case "collection":
      return getString("sync-export-diagnostic-collection");
    default:
      return getString("sync-export-diagnostic-citation");
  }
}

export function showConversionDiagnostics(
  doc: Document,
  elementId: string,
  diagnostics: SyncConversionV2Diagnostic[],
  headingId?: string,
): void {
  const list = element<HTMLUListElement>(doc, elementId);
  if (!list) return;
  const heading = headingId ? element<HTMLElement>(doc, headingId) : null;

  list.replaceChildren();
  list.hidden = diagnostics.length === 0;
  if (heading) heading.hidden = diagnostics.length === 0;
  for (const diagnostic of diagnostics) {
    const item = doc.createElementNS("http://www.w3.org/1999/xhtml", "li");
    item.textContent = getString("sync-export-diagnostic-entry", {
      args: {
        source: diagnosticSource(diagnostic.source),
        reference: diagnostic.reference,
        reason: getString(diagnosticReasonIds[diagnostic.code]),
      },
    });
    list.append(item);
  }
}

export function showSyncApplySuccess(
  doc: Document,
  status: HTMLElement,
  plan: SyncApplyPlanV2,
): void {
  const namespace = "http://www.w3.org/1999/xhtml";
  const title = doc.createElementNS(namespace, "strong");
  title.textContent = getString("sync-import-apply-success");

  const list = doc.createElementNS(namespace, "ul");
  list.className = "citationtracker-sync-result-list";
  const rows: Array<[FluentMessageId, number]> = [
    ["sync-import-result-paper-targets", plan.applied.papers],
    ["sync-import-result-collection-targets", plan.applied.collections],
    ["sync-import-result-citations", plan.applied.citations],
    ["sync-import-result-missing-targets", plan.retainedMissing.targets],
    ["sync-import-result-missing-citations", plan.retainedMissing.citations],
  ];
  for (const [labelId, value] of rows) {
    const item = doc.createElementNS(namespace, "li");
    item.textContent = `${getString(labelId)}: ${value}`;
    list.append(item);
  }

  status.replaceChildren(title, list);
}

export function importErrorMessage(error: unknown): string {
  if (error instanceof SyncImportV2ClockSkewError) {
    return getString("sync-import-clock-warning");
  }
  if (error instanceof SyncDocumentV2ConflictError) {
    return getString(importConflictMessageIds[error.kind]);
  }
  if (error instanceof SyncBundleV2ValidationError) {
    return getString("sync-import-invalid");
  }
  return getString("sync-import-failed");
}
