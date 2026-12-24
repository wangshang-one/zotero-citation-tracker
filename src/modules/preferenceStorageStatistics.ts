import { subscribeToCitationUiChanges } from "./citationUiInvalidation";
import type { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import { getPref } from "../utils/prefs";
import {
  readLocalStateSnapshot,
  localStateRuntimeEpoch,
  subscribeLocalStateCommits,
  subscribeLocalStateRuntimeChanges,
} from "./localStateAccess";
import {
  LocalStateWorkerClient,
  LocalStateWorkerTransportError,
  LocalStateWorkerClosedError,
} from "./localStateWorkerClient";
import { measureCurrentLocalStateDiskUsage } from "./localStateDiskUsage";
import { getEffectiveMonitoringSnapshot } from "./effectiveMonitoring";
import {
  formatSyncBytes,
  showLocalStateDiskUsage,
  showSyncSizeStatus,
} from "./preferenceSyncPresentation";
import type { StorageStateMetrics } from "./storageStateMetrics";
import type { SyncSizeMeasurement } from "./syncMetrics";

export function storageCapacityText(size: SyncSizeMeasurement): string {
  // Exact bytes remain visible near boundaries; rounded percentages never decide safety.
  return `${formatSyncBytes(size.bytes)} / ${formatSyncBytes(size.maxBytes)} (${size.bytes.toLocaleString()} B)`;
}

export interface StorageStatisticsDependencies {
  localize(id: FluentMessageId): string;
  readSnapshot: typeof readLocalStateSnapshot;
  epoch: typeof localStateRuntimeEpoch;
  subscribe: typeof subscribeLocalStateCommits;
  subscribeRuntime: typeof subscribeLocalStateRuntimeChanges;
  subscribeMonitoring(observer: () => void): () => void;
  /** Undefined while the monitored set is not known. */
  monitoredCount(): number | undefined;
  disk: typeof measureCurrentLocalStateDiskUsage;
  createWorker(): Pick<LocalStateWorkerClient, "measureStorage" | "close">;
}

export function installStorageStatistics(
  doc: Document,
  window: Window,
  refreshCloud: () => Promise<void>,
  overrides: Partial<StorageStatisticsDependencies> = {},
): void {
  const dependencies: StorageStatisticsDependencies = {
    localize: (id) => getString(id),
    readSnapshot: readLocalStateSnapshot,
    epoch: localStateRuntimeEpoch,
    subscribe: subscribeLocalStateCommits,
    subscribeRuntime: subscribeLocalStateRuntimeChanges,
    subscribeMonitoring: (observer) =>
      subscribeToCitationUiChanges((change) => {
        if (change.kind === "monitoring" || change.kind === "hosted-state")
          observer();
      }),
    monitoredCount: () => {
      const monitoring = getEffectiveMonitoringSnapshot();
      return monitoring.pending ? undefined : monitoring.items.length;
    },
    disk: measureCurrentLocalStateDiskUsage,
    createWorker: () =>
      new LocalStateWorkerClient(
        window as unknown as ConstructorParameters<
          typeof LocalStateWorkerClient
        >[0],
      ),
    ...overrides,
  };
  let disposed = false;
  let observedEpoch = dependencies.epoch();
  let monitoringVersion = 0;
  let busy = false;
  let worker:
    Pick<LocalStateWorkerClient, "measureStorage" | "close"> | undefined;
  let measuredSnapshot: ReturnType<typeof readLocalStateSnapshot>;
  let measuredEpoch = -1;
  let cached: StorageStateMetrics | undefined;
  const button = doc.querySelector<XULButtonElement>(
    "#citationtracker-refresh-statistics",
  );
  const set = (id: string, value: string) => {
    const node = doc.getElementById(`citationtracker-${id}`);
    if (!node || disposed) return;
    node.removeAttribute("data-l10n-id");
    node.textContent = value;
  };
  const unavailable = () =>
    dependencies.localize("pref-sync-storage-local-unavailable");
  const stale = () =>
    set("statistics-local-status", dependencies.localize("pref-storage-stale"));
  function invalidateRuntime(): void {
    if (disposed || observedEpoch === dependencies.epoch()) return;
    observedEpoch = dependencies.epoch();
    cached = undefined;
    measuredSnapshot = undefined;
    measuredEpoch = -1;
    worker?.close();
    worker = undefined;
    for (const id of [
      "statistics-monitored",
      "statistics-saved",
      "statistics-pressure",
      "statistics-local-time",
      "local-state-stored-value",
      "local-state-available-value",
      "statistics-disk-time",
      "sync-storage-known-works-value",
      "sync-storage-next-snapshot-value",
      "sync-storage-snapshot-status-value",
    ])
      set(id, unavailable());
    stale();
  }
  const unsubscribeRuntime = dependencies.subscribeRuntime(invalidateRuntime);
  const unsubscribeMonitoring = dependencies.subscribeMonitoring(() => {
    if (disposed) return;
    monitoringVersion++;
    // The shown count is one of the former set, or of a set not known now.
    set("statistics-monitored", unavailable());
    stale();
  });
  const unsubscribe = dependencies.subscribe(() => {
    invalidateRuntime();
    if (
      measuredSnapshot !== dependencies.readSnapshot() ||
      measuredEpoch !== dependencies.epoch()
    )
      stale();
  });
  async function refreshLocal(): Promise<void> {
    if (busy || disposed) return;
    busy = true;
    if (button) button.disabled = true;
    set(
      "statistics-local-status",
      dependencies.localize("pref-storage-loading"),
    );
    const snapshot = dependencies.readSnapshot();
    const epoch = dependencies.epoch();
    const current = () => !disposed && epoch === dependencies.epoch();
    try {
      if (!snapshot?.generationId)
        throw new Error("Local state is not initialized.");
      // The existing shared projection already deduplicates library/item identity.
      const countVersion = monitoringVersion;
      if (!cached || snapshot !== measuredSnapshot || epoch !== measuredEpoch) {
        worker ??= dependencies.createWorker();
        const metrics = await worker.measureStorage({ ...snapshot.payload });
        if (!current()) return;
        cached = metrics;
        measuredSnapshot = snapshot;
        measuredEpoch = epoch;
      }
      const metrics = cached;
      const count =
        countVersion === monitoringVersion
          ? dependencies.monitoredCount()
          : undefined;
      set("statistics-monitored", count?.toLocaleString() ?? unavailable());
      set("statistics-saved", storageCapacityText(metrics.saved));
      set(
        "statistics-pressure",
        dependencies.localize(`pref-sync-size-${metrics.saved.pressure}`),
      );
      if (metrics.overview) showSyncSizeStatus(doc, metrics.overview);
      else {
        for (const id of ["known-works", "next-snapshot", "snapshot-status"])
          set(
            `sync-storage-${id}-value`,
            dependencies.localize("pref-storage-uninitialized"),
          );
      }
      set("statistics-local-time", new Date().toLocaleString());
      set(
        "statistics-local-status",
        snapshot === dependencies.readSnapshot() &&
          countVersion === monitoringVersion
          ? ""
          : dependencies.localize("pref-storage-stale"),
      );
    } catch (error) {
      if (!current()) return;
      if (
        error instanceof LocalStateWorkerTransportError ||
        error instanceof LocalStateWorkerClosedError
      ) {
        worker?.close();
        worker = undefined;
      }
      Zotero.logError(error as Error);
      if (!cached || measuredEpoch !== epoch) {
        for (const id of ["monitored", "saved", "pressure", "local-time"])
          set(`statistics-${id}`, unavailable());
        for (const id of ["known-works", "next-snapshot", "snapshot-status"])
          set(`sync-storage-${id}-value`, unavailable());
      }
      set(
        "statistics-local-status",
        cached && measuredEpoch === epoch
          ? dependencies.localize("pref-storage-stale")
          : snapshot
            ? unavailable()
            : dependencies.localize("pref-storage-uninitialized"),
      );
    } finally {
      if (!disposed) {
        invalidateRuntime();
        busy = false;
        if (button) button.disabled = false;
      }
    }
  }
  let diskBusy = false;
  async function refreshDisk(): Promise<void> {
    if (diskBusy || disposed) return;
    diskBusy = true;
    const epoch = dependencies.epoch();
    const snapshot = dependencies.readSnapshot();
    try {
      const usage = await dependencies.disk();
      if (disposed) return;
      invalidateRuntime();
      if (epoch !== dependencies.epoch()) return;
      if (snapshot !== dependencies.readSnapshot()) {
        set(
          "local-state-stored-value",
          dependencies.localize("pref-storage-stale"),
        );
        set("statistics-disk-time", unavailable());
        return;
      }
      showLocalStateDiskUsage(doc, usage);
      set("statistics-disk-time", new Date().toLocaleString());
    } catch (error) {
      if (disposed) return;
      invalidateRuntime();
      if (epoch !== dependencies.epoch()) return;
      Zotero.logError(error as Error);
      for (const id of [
        "local-state-stored-value",
        "local-state-available-value",
        "statistics-disk-time",
      ])
        set(id, unavailable());
    } finally {
      diskBusy = false;
    }
  }
  button?.addEventListener("command", () => {
    void refreshLocal();
    void refreshDisk();
    void refreshCloud();
  });
  doc
    .getElementById("citationtracker-storage-dashboard")
    ?.addEventListener("command", () => {
      const match = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/i.exec(
        getPref("supabaseProjectUrl").trim(),
      );
      Zotero.launchURL(
        match
          ? `https://supabase.com/dashboard/project/${match[1]}`
          : "https://supabase.com/dashboard",
      );
    });
  window.addEventListener(
    "unload",
    () => {
      disposed = true;
      unsubscribe();
      unsubscribeRuntime();
      unsubscribeMonitoring();
      worker?.close();
      cached = undefined;
      measuredSnapshot = undefined;
    },
    { once: true },
  );
  void refreshLocal();
  void refreshDisk();
}
