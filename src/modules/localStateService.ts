import { config } from "../../package.json";
import { clearPref, getPref } from "../utils/prefs";
import {
  installLocalStateRuntime,
  stopAcceptingLocalStateMutations,
  uninstallLocalStateRuntime,
} from "./localStateAccess";
import { type LocalStateComponentKey } from "./localStateFiles";
import {
  defaultLocalStateRootPath,
  zoteroLocalStateGenerationIo,
} from "./localStateGenerationIo";
import {
  migrateLegacySyncedMonitoringState,
  zoteroLegacySyncedMonitoringAdapter,
} from "./legacySyncedMonitoringMigration";
import {
  openLocalStateRuntime,
  type LocalStateRuntime,
} from "./localStateRuntime";
import {
  LocalStateWorkerClient,
  type LocalStateWorkerWindow,
} from "./localStateWorkerClient";
import { createSyncUuid } from "./syncUuid";
import { upgradeItemCitationStorage } from "./itemCitationMigration";

let runtime: LocalStateRuntime | undefined;
let stopping: Promise<void> | undefined;
let shutdownBlockerRegistered = false;

const shutdownBlocker = async (): Promise<void> => {
  await stopLocalStateService();
};

/**
 * Gecko's profile-before-change barrier: shutdown waits for every blocker
 * added to it. `zotero-types` declares the property as `any`, so the shape
 * this module relies on is stated here instead of being cast away at each
 * use; an older host without the barrier still leaves it undefined.
 */
interface ProfileShutdownBarrier {
  addBlocker(name: string, blocker: () => Promise<void>): void;
  removeBlocker?(blocker: () => Promise<void>): void;
}

function profileShutdownBarrier(): ProfileShutdownBarrier | undefined {
  return IOUtils.profileBeforeChange as ProfileShutdownBarrier | undefined;
}

function registerShutdownBlocker(): void {
  if (shutdownBlockerRegistered) return;
  const barrier = profileShutdownBarrier();
  if (!barrier?.addBlocker) {
    throw new Error("The Zotero profile shutdown barrier is unavailable.");
  }
  barrier.addBlocker(
    "Citation Tracker local state transactions",
    shutdownBlocker,
  );
  shutdownBlockerRegistered = true;
}

function unregisterShutdownBlocker(): void {
  if (!shutdownBlockerRegistered) return;
  profileShutdownBarrier()?.removeBlocker?.(shutdownBlocker);
  shutdownBlockerRegistered = false;
}

function hasUserValue(key: LocalStateComponentKey): boolean {
  return Services.prefs.prefHasUserValue(`${config.prefsPrefix}.${key}`);
}

export async function startLocalStateService(
  allowPreviousRecovery = false,
): Promise<void> {
  if (stopping) await stopping;
  if (runtime) return;
  const window = Zotero.getMainWindow();
  if (!window) throw new Error("The Zotero main window is unavailable.");
  const worker = new LocalStateWorkerClient(
    window as unknown as LocalStateWorkerWindow,
  );
  const opened = await openLocalStateRuntime({
    root: defaultLocalStateRootPath(),
    io: zoteroLocalStateGenerationIo,
    legacy: {
      read: (key) => String(getPref(key) ?? ""),
      hasUserValue,
      clear: clearPref,
    },
    worker,
    createGenerationId: createSyncUuid,
    now: () => new Date().toISOString(),
    allowPreviousRecovery,
    log: (error) => Zotero.logError(error),
  });
  runtime = opened;
  try {
    installLocalStateRuntime(opened);
    registerShutdownBlocker();
    await migrateLegacySyncedMonitoringState(
      opened,
      defaultLocalStateRootPath(),
      zoteroLocalStateGenerationIo,
      zoteroLegacySyncedMonitoringAdapter(),
    );
    await opened.transact((current) => ({
      ...current.payload,
      syncDocumentId: current.payload.syncDocumentId || createSyncUuid(),
      syncLogicalClockState:
        current.payload.syncLogicalClockState ||
        '{"version":1,"observedSequence":0}',
    }));
    const libraries: Record<string, number> = {};
    for (const library of Zotero.Libraries.getAll()) {
      if (library.libraryType !== "feed")
        libraries[Zotero.URI.getLibraryPath(library.libraryID)] =
          library.libraryID;
    }
    await upgradeItemCitationStorage(
      opened,
      worker,
      defaultLocalStateRootPath(),
      zoteroLocalStateGenerationIo,
      libraries,
    );
  } catch (error) {
    unregisterShutdownBlocker();
    uninstallLocalStateRuntime(opened);
    runtime = undefined;
    try {
      await opened.close();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Citation Tracker could not start local state or finish cleaning up the failed attempt.",
        { cause: cleanupError },
      );
    }
    throw error;
  }
}

export async function stopLocalStateService(): Promise<void> {
  if (stopping) return stopping;
  const current = runtime;
  if (!current) return;
  stopping = (async () => {
    unregisterShutdownBlocker();
    await stopAcceptingLocalStateMutations();
    uninstallLocalStateRuntime(current);
    await current.close();
    runtime = undefined;
  })();
  try {
    await stopping;
  } finally {
    runtime = undefined;
    stopping = undefined;
  }
}
