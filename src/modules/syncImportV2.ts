import {
  materializeSyncCitationsV2,
  parseSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "./syncBundleV2";
import type {
  LocalSyncPreviewV2,
  SyncConversionV2Diagnostic,
} from "./syncConversionV2";
import { createCurrentSyncExportPreviewV2 } from "./syncExportV2";
import { mergeSyncBundlesV2 } from "./syncMergeV2";
import { getString } from "../utils/locale";

const MAX_SYNC_BUNDLE_EXPORT_BYTES = 256 * 1024 * 1024;

export {
  SyncImportV2ClockSkewError,
  assertSyncImportClockIsSafeV2,
} from "./syncClockValidationV2";
import { assertSyncImportClockIsSafeV2 } from "./syncClockValidationV2";

export interface SyncDocumentSummaryV2 {
  monitoredPapers: number;
  monitoredCollections: number;
  tombstones: number;
  citationRecords: number;
  knownWorks: number;
  unreadWorks: number;
}

export interface SyncImportPreviewV2 {
  imported: CitationTrackerSyncBundleV2;
  local: CitationTrackerSyncBundleV2;
  merged: CitationTrackerSyncBundleV2;
  localDiagnostics: SyncConversionV2Diagnostic[];
  importedSummary: SyncDocumentSummaryV2;
  mergedSummary: SyncDocumentSummaryV2;
}

export function summarizeSyncBundleV2(
  bundle: CitationTrackerSyncBundleV2,
): SyncDocumentSummaryV2 {
  const summary: SyncDocumentSummaryV2 = {
    monitoredPapers: 0,
    monitoredCollections: 0,
    tombstones: 0,
    citationRecords: Object.keys(bundle.document.citationManifests).length,
    knownWorks: 0,
    unreadWorks: 0,
  };
  for (const target of Object.values(bundle.document.targets)) {
    if (!target.monitored) summary.tombstones += 1;
    else if (target.kind === "paper") summary.monitoredPapers += 1;
    else summary.monitoredCollections += 1;
  }
  for (const citation of Object.values(materializeSyncCitationsV2(bundle))) {
    const works = Object.values(citation.works);
    summary.knownWorks += works.length;
    summary.unreadWorks += works.filter((work) => !work.read.value).length;
  }
  return summary;
}

export function previewSyncImportBundleV2(
  imported: CitationTrackerSyncBundleV2,
  localPreview: LocalSyncPreviewV2,
  now = Date.now(),
): SyncImportPreviewV2 {
  assertSyncImportClockIsSafeV2(imported, now);
  const merged = mergeSyncBundlesV2(localPreview.bundle, imported);
  return {
    imported,
    local: localPreview.bundle,
    merged,
    localDiagnostics: localPreview.diagnostics,
    importedSummary: summarizeSyncBundleV2(imported),
    mergedSummary: summarizeSyncBundleV2(merged),
  };
}

export function previewCurrentSyncImportContentV2(
  content: string,
  now = new Date(),
): SyncImportPreviewV2 {
  return previewSyncImportBundleV2(
    parseSyncBundleV2(content),
    createCurrentSyncExportPreviewV2(now.toISOString()),
    now.getTime(),
  );
}

export async function previewCurrentSyncImportV2(window: Window) {
  const path = await new ztoolkit.FilePicker(
    getString("sync-import-picker-title"),
    "open",
    [[getString("sync-export-file-filter"), "*.json"]],
    "citation-tracker.snapshot.v2.json",
    window,
  ).open();
  if (!path) return undefined;
  const fileInfo = await IOUtils.stat(path);
  if (
    typeof fileInfo.size === "number" &&
    fileInfo.size > MAX_SYNC_BUNDLE_EXPORT_BYTES
  ) {
    throw new Error("The v2 sync bundle exceeds the 256 MiB export limit.");
  }
  return {
    path,
    ...previewCurrentSyncImportContentV2(await IOUtils.readUTF8(path)),
  };
}
