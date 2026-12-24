import { getPref, setPref } from "../utils/prefs";
import type { LocalStateGenerationIo } from "./localStateGenerationStore";
import type { LocalStateRuntime } from "./localStateRuntime";
import {
  parseLocalMonitoringPreference,
  type LocalMonitoredCollectionEntry,
  type LocalMonitoredPaperEntry,
} from "./localStateValidation";
import { sha256Hex } from "./syncHash";

const INVALID_SYNCED_SETTING = "citationTrackerMonitoring";
const LEGACY_SYNCED_SETTINGS_MIGRATION_VERSION = 1;
const SUPPLEMENT_DIRECTORY = "legacy-synced-monitoring";
const SUPPLEMENT_SOURCE_FILE = "source.json";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

interface LegacyMonitoringRecord {
  key: string;
  title?: string;
  name?: string;
  monitored: boolean;
  modifiedAt: string;
}

interface LegacyMonitoringState {
  version: 1;
  papers: Record<string, LegacyMonitoringRecord>;
  collections: Record<string, LegacyMonitoringRecord>;
}

export interface LegacySyncedMonitoringSource {
  libraryID: number;
  value: unknown;
}

export interface LegacySyncedMonitoringAdapter {
  completed(): boolean;
  capture(): LegacySyncedMonitoringSource[];
  clear(libraryID: number): Promise<void>;
  markCompleted(): boolean;
  log(error: Error): void;
}

function normalizedLegacyState(value: unknown): LegacyMonitoringState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { version: 1, papers: {}, collections: {} };
  }
  const candidate = value as Partial<LegacyMonitoringState>;
  if (candidate.version !== 1) {
    return { version: 1, papers: {}, collections: {} };
  }
  return {
    version: 1,
    papers:
      candidate.papers && typeof candidate.papers === "object"
        ? candidate.papers
        : {},
    collections:
      candidate.collections && typeof candidate.collections === "object"
        ? candidate.collections
        : {},
  };
}

function stableSource(source: readonly LegacySyncedMonitoringSource[]): string {
  return `${JSON.stringify({
    format: "citation-tracker-legacy-synced-monitoring",
    version: 1,
    libraries: [...source]
      .sort((left, right) => left.libraryID - right.libraryID)
      .map(({ libraryID, value }) => ({ libraryID, value })),
  })}\n`;
}

async function writeVerifiedSourceBackup(
  root: string,
  io: LocalStateGenerationIo,
  content: string,
): Promise<void> {
  const hash = sha256Hex(content);
  const directory = io.join(root, "migration", SUPPLEMENT_DIRECTORY, hash);
  const path = io.join(directory, SUPPLEMENT_SOURCE_FILE);
  await io.makeDirectory(directory);
  if (!(await io.exists(path))) {
    await io.write(path, encoder.encode(content), {
      tmpPath: `${path}.tmp`,
      flush: true,
    });
  }
  if (decoder.decode(await io.read(path)) !== content) {
    throw new Error(
      "The legacy synchronized monitoring backup could not be verified.",
    );
  }
}

function later<T extends { modifiedAt: string }>(
  first: T | undefined,
  second: T,
): T {
  return first && first.modifiedAt >= second.modifiedAt ? first : second;
}

function mergeLegacyMonitoring(
  papersContent: string,
  collectionsContent: string,
  source: readonly LegacySyncedMonitoringSource[],
): { monitoredPapers: string; monitoredCollections: string } {
  const papers = new Map<
    string,
    LocalMonitoredPaperEntry & { monitored: true }
  >();
  const collections = new Map<
    string,
    LocalMonitoredCollectionEntry & { monitored: true }
  >();
  for (const paper of parseLocalMonitoringPreference(papersContent, "papers")) {
    papers.set(`${paper.libraryID}:${paper.key}`, {
      ...paper,
      monitored: true,
    });
  }
  for (const collection of parseLocalMonitoringPreference(
    collectionsContent,
    "collections",
  )) {
    collections.set(`${collection.libraryID}:${collection.key}`, {
      ...collection,
      monitored: true,
    });
  }

  const paperStates = new Map<
    string,
    LegacyMonitoringRecord & { libraryID: number }
  >();
  const collectionStates = new Map<
    string,
    LegacyMonitoringRecord & { libraryID: number }
  >();
  for (const paper of papers.values()) {
    paperStates.set(`${paper.libraryID}:${paper.key}`, {
      libraryID: paper.libraryID,
      key: paper.key,
      title: paper.title,
      monitored: true,
      modifiedAt: paper.addedAt,
    });
  }
  for (const collection of collections.values()) {
    collectionStates.set(`${collection.libraryID}:${collection.key}`, {
      libraryID: collection.libraryID,
      key: collection.key,
      name: collection.name,
      monitored: true,
      modifiedAt: collection.addedAt,
    });
  }
  for (const { libraryID, value } of source) {
    const state = normalizedLegacyState(value);
    for (const [key, record] of Object.entries(state.papers)) {
      const identity = `${libraryID}:${key}`;
      paperStates.set(
        identity,
        later(paperStates.get(identity), { ...record, key, libraryID }),
      );
    }
    for (const [key, record] of Object.entries(state.collections)) {
      const identity = `${libraryID}:${key}`;
      collectionStates.set(
        identity,
        later(collectionStates.get(identity), { ...record, key, libraryID }),
      );
    }
  }

  return {
    monitoredPapers: JSON.stringify({
      papers: [...paperStates.values()]
        .filter((record) => record.monitored)
        .map((record) => ({
          libraryID: record.libraryID,
          key: record.key,
          title: record.title || "",
          addedAt: record.modifiedAt,
        })),
    }),
    monitoredCollections: JSON.stringify({
      collections: [...collectionStates.values()]
        .filter((record) => record.monitored)
        .map((record) => ({
          libraryID: record.libraryID,
          key: record.key,
          name: record.name || "",
          addedAt: record.modifiedAt,
        })),
    }),
  };
}

export async function migrateLegacySyncedMonitoringState(
  runtime: LocalStateRuntime,
  root: string,
  io: LocalStateGenerationIo,
  adapter: LegacySyncedMonitoringAdapter,
): Promise<void> {
  if (adapter.completed()) return;
  const source = adapter.capture();
  if (!source.length) {
    if (!adapter.markCompleted()) {
      throw new Error(
        "The legacy synchronized monitoring migration marker could not be verified.",
      );
    }
    return;
  }

  const sourceContent = stableSource(source);
  await writeVerifiedSourceBackup(root, io, sourceContent);
  if (stableSource(adapter.capture()) !== sourceContent) {
    throw new Error(
      "Legacy synchronized monitoring state changed during migration.",
    );
  }

  await runtime.transact((current) => ({
    ...current.payload,
    ...mergeLegacyMonitoring(
      current.payload.monitoredPapers,
      current.payload.monitoredCollections,
      source,
    ),
  }));

  let retained = false;
  const currentByLibrary = new Map(
    adapter.capture().map((entry) => [entry.libraryID, stableSource([entry])]),
  );
  for (const entry of source) {
    if (currentByLibrary.get(entry.libraryID) !== stableSource([entry])) {
      retained = true;
      continue;
    }
    try {
      await adapter.clear(entry.libraryID);
    } catch (error) {
      retained = true;
      adapter.log(error as Error);
    }
  }
  if (!retained && !adapter.markCompleted()) {
    throw new Error(
      "The legacy synchronized monitoring migration marker could not be verified.",
    );
  }
}

export function zoteroLegacySyncedMonitoringAdapter(): LegacySyncedMonitoringAdapter {
  return {
    completed: () =>
      getPref("monitoringMigrationVersion") >=
      LEGACY_SYNCED_SETTINGS_MIGRATION_VERSION,
    capture: () => {
      const source: LegacySyncedMonitoringSource[] = [];
      for (const library of Zotero.Libraries.getAll()) {
        if (library.libraryType === "feed") continue;
        const value = Zotero.SyncedSettings.get(
          library.libraryID,
          INVALID_SYNCED_SETTING,
        );
        if (value !== null && value !== undefined) {
          source.push({ libraryID: library.libraryID, value });
        }
      }
      return source;
    },
    clear: async (libraryID) => {
      await Zotero.SyncedSettings.clear(libraryID, INVALID_SYNCED_SETTING, {
        skipDeleteLog: true,
      });
      const retained = Zotero.SyncedSettings.get(
        libraryID,
        INVALID_SYNCED_SETTING,
      );
      if (retained !== null && retained !== undefined) {
        throw new Error(
          `Could not verify clearing legacy synchronized monitoring state for library ${libraryID}.`,
        );
      }
    },
    markCompleted: () => {
      setPref(
        "monitoringMigrationVersion",
        LEGACY_SYNCED_SETTINGS_MIGRATION_VERSION,
      );
      return (
        getPref("monitoringMigrationVersion") ===
        LEGACY_SYNCED_SETTINGS_MIGRATION_VERSION
      );
    },
    log: (error) => Zotero.logError(error),
  };
}
