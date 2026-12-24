import { getString } from "../utils/locale";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import {
  hasLocalStateRuntime,
  readLocalStateComponent,
} from "./localStateAccess";
import {
  parseSyncBundleV2,
  serializeSyncBundleV2,
  type CitationTrackerSyncBundleV2,
} from "./syncBundleV2";
import {
  createCurrentLocalSyncPreviewV2,
  type LocalSyncPreviewV2,
} from "./syncConversionV2";
import { currentSyncDeviceId } from "./syncIdentity";
import { prepareNextSyncLogicalSequence } from "./syncLogicalClock";
import { createSyncUuid, normalizeSyncUuid } from "./syncUuid";
import { measureSyncBundleV2 } from "./syncMetricsV2";

export interface SyncExportV2IO {
  writeAtomic(path: string, content: string): Promise<void>;
  read(path: string): Promise<string>;
}

const defaultSyncExportV2IO: SyncExportV2IO = {
  async writeAtomic(path, content) {
    await IOUtils.writeUTF8(path, content, {
      tmpPath: `${path}.citation-tracker.tmp`,
      flush: true,
    });
  },
  read(path) {
    return IOUtils.readUTF8(path);
  },
};

export class SyncExportV2VerificationError extends Error {
  constructor() {
    super("The exported v2 sync bundle could not be verified.");
    this.name = "SyncExportV2VerificationError";
  }
}

function storedCanonicalBundleV2(
  content = readLocalStateComponent("syncCanonicalState"),
): CitationTrackerSyncBundleV2 | undefined {
  if (!content) return undefined;
  return parseSyncBundleV2(content);
}

export function currentSyncDocumentIdV2(
  canonicalContent = readLocalStateComponent("syncCanonicalState"),
): string {
  const canonical = storedCanonicalBundleV2(canonicalContent);
  if (canonical) {
    const documentId = canonical.document.documentId;
    return documentId;
  }
  const stored = readLocalStateComponent("syncDocumentId");
  const normalized = normalizeSyncUuid(stored);
  if (normalized) return normalized;
  if (hasLocalStateRuntime()) {
    throw new Error("The local synchronization document ID is unavailable.");
  }
  const generated = createSyncUuid();
  return generated;
}

function countBundle(bundle: CitationTrackerSyncBundleV2) {
  let papers = 0;
  let collections = 0;
  for (const target of Object.values(bundle.document.targets)) {
    if (!target.monitored) continue;
    if (target.kind === "paper") papers += 1;
    else collections += 1;
  }
  return {
    papers,
    collections,
    citations: Object.keys(bundle.document.citationManifests).length,
  };
}

export function createCurrentSyncExportPreviewV2(
  generatedAt = new Date().toISOString(),
): LocalSyncPreviewV2 {
  // Hosted v2 sync and its export are not offered under the tracker store
  // switch: the JSON state they read and write is not the plugin's state.
  if (trackerStoreEnabled())
    throw new Error("The v2 export is not available with the tracker store.");
  const canonical = storedCanonicalBundleV2();
  if (canonical) {
    return {
      bundle: canonical,
      diagnostics: [],
      converted: countBundle(canonical),
    };
  }
  const deviceId = currentSyncDeviceId();
  const preparedClock = prepareNextSyncLogicalSequence(
    readLocalStateComponent("syncLogicalClockState"),
  );
  return createCurrentLocalSyncPreviewV2({
    documentId: currentSyncDocumentIdV2(),
    deviceId,
    generatedAt,
    sequence: preparedClock.sequence,
  });
}

export async function writeValidatedSyncExportV2(
  path: string,
  bundle: CitationTrackerSyncBundleV2,
  io: SyncExportV2IO = defaultSyncExportV2IO,
): Promise<void> {
  const expected = serializeSyncBundleV2(bundle);
  parseSyncBundleV2(expected);
  await io.writeAtomic(path, expected);
  const actual = serializeSyncBundleV2(parseSyncBundleV2(await io.read(path)));
  if (actual !== expected) throw new SyncExportV2VerificationError();
}

export async function exportCurrentSyncDataV2(window: Window) {
  const path = await new ztoolkit.FilePicker(
    getString("sync-export-picker-title"),
    "save",
    [[getString("sync-export-file-filter"), "*.json"]],
    "citation-tracker.snapshot.v2.json",
    window,
  ).open();
  if (!path) return undefined;
  const preview = createCurrentSyncExportPreviewV2();
  await writeValidatedSyncExportV2(path, preview.bundle);
  const snapshot = {
    format: "citation-tracker-device-snapshot" as const,
    schemaVersion: 2 as const,
    deviceId: preview.bundle.document.updatedBy,
    generation: 1,
    writtenAt: preview.bundle.document.updatedAt,
    document: preview.bundle.document,
  };
  return {
    path,
    converted: preview.converted,
    diagnostics: preview.diagnostics,
    metrics: measureSyncBundleV2(preview.bundle, snapshot),
  };
}
