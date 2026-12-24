import { installStorageStatistics } from "./preferenceStorageStatistics";
import packageJson from "../../package.json";
import { getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { citationHistoryRecoveryPending } from "./citationState";
import { finishCitationHistoryRecovery } from "./citationRecovery";
import { localStateRuntimeEpoch } from "./localStateAccess";
import { restartAutomaticCitationChecks } from "./automaticCheck";
import type { FluentMessageId } from "../../typings/i10n";
import { runSupabaseSyncTransactionWithMetricsV2 } from "./supabaseSyncTransactionV2";
import {
  clearAutomaticSyncRecovery,
  getAutomaticSyncHealth,
  restartAutomaticStateSync,
  subscribeAutomaticSyncStatus,
} from "./syncAutomatic";
import { classifySyncFailure, type SyncFailureKind } from "./syncRecovery";
import {
  configureAndSignInHostedSync,
  captureHostedSyncSessionGuard,
  getHostedSyncSessionState,
  hostedSyncIsConfigured,
  hostedSyncIsSignedIn,
  signOutHostedSync,
  subscribeHostedSyncSessionState,
  type HostedSyncSessionState,
} from "./supabaseRuntime";
import {
  getRealtimeSyncStatus,
  getRealtimeSyncFailure,
  startRealtimeStateSync,
  stopRealtimeStateSync,
  subscribeRealtimeSyncStatus,
} from "./syncRealtime";
import { normalizeSyncDeviceId } from "./syncIdentity";
import {
  showHostedSyncStoragePlaceholder,
  showHostedSyncStorageSummary,
  type SyncPreferenceLocalizer,
} from "./preferenceSyncPresentation";
import {
  listHostedSyncDevices,
  renameHostedSyncDevice,
  retireHostedSyncDevice,
} from "./syncDeviceManagement";
import { renderHostedSyncDevices } from "./preferenceDevicePresentation";
import {
  SupabaseSyncError,
  type SupabaseSyncContractStatus,
  type SupabaseSyncDevice,
  type SupabaseSyncMaintenanceResult,
  type SupabaseSyncStorageSummary,
} from "./supabaseSyncClient";
import { checkHostedSyncConfiguration } from "./syncConfigurationCheck";
import { getHostedSyncStorageSummary } from "./syncStorage";
import { SyncOperationBusyError } from "./syncOperation";
import {
  runSyncStorageMaintenance,
  SyncStorageMaintenanceError,
} from "./syncStorageMaintenance";
import { runAsyncUiAction, windowUiActionErrorReporter } from "./asyncUiAction";

/*
 * Storage details are an optional diagnostic capability. Keep their failures
 * separate from the normal synchronization status so an older hosted project
 * does not look as though its guarded v2 transaction stopped working.
 */
function hostedStorageFailureMessage(error: unknown): string {
  if (!(error instanceof SupabaseSyncError)) {
    return getString("pref-sync-storage-hosted-failed");
  }
  if (error.databaseCode === "PGRST202" || error.databaseCode === "PGRST205") {
    return getString("pref-sync-storage-hosted-migration");
  }
  if (error.kind === "authentication" || error.kind === "authorization") {
    return getString("pref-sync-storage-hosted-auth");
  }
  if (error.kind === "network" || error.kind === "server") {
    return getString("pref-sync-storage-hosted-unavailable");
  }
  return getString("pref-sync-storage-hosted-failed");
}

const syncRecoveryReasonIds: Record<SyncFailureKind, FluentMessageId> = {
  configuration: "sync-recovery-reason-configuration",
  "invalid-document": "sync-recovery-reason-invalid-document",
  "unsupported-schema": "sync-recovery-reason-unsupported-schema",
  "future-clock": "sync-recovery-reason-future-clock",
  "hosted-data-invalid": "sync-recovery-reason-hosted-data-invalid",
  "hosted-request-rejected": "sync-recovery-reason-hosted-request-rejected",
  "hosted-write-unverified": "sync-recovery-reason-hosted-write-unverified",
  "hosted-response-verification":
    "sync-recovery-reason-hosted-response-verification",
  "verification-failed": "sync-recovery-reason-verification-failed",
  authentication: "sync-recovery-reason-authentication",
  authorization: "sync-recovery-reason-authorization",
  network: "sync-recovery-reason-network",
  server: "sync-recovery-reason-server",
  conflict: "sync-recovery-reason-conflict",
  unknown: "sync-recovery-reason-unknown",
};

export function syncStorageMaintenanceFailureMessage(
  error: unknown,
  localize: SyncPreferenceLocalizer = getString,
): string {
  if (!(error instanceof SyncStorageMaintenanceError)) {
    return localize("pref-sync-maintenance-failed");
  }
  const cause = error.cause;
  if (error.stage === "sync") {
    const reason = localize(
      cause instanceof SyncOperationBusyError
        ? "pref-sync-maintenance-sync-busy"
        : syncRecoveryReasonIds[classifySyncFailure(cause)],
    );
    return localize("pref-sync-maintenance-sync-failed", { args: { reason } });
  }
  // PGRST202 identifies the requested RPC missing from PostgREST's schema cache.
  if (cause instanceof SupabaseSyncError && cause.databaseCode === "PGRST202") {
    return localize("pref-sync-maintenance-rpc-missing");
  }
  const reason = localize(syncRecoveryReasonIds[classifySyncFailure(cause)]);
  return localize("pref-sync-maintenance-rpc-failed", { args: { reason } });
}

export function syncStorageMaintenanceSuccessMessage(
  result: SupabaseSyncMaintenanceResult,
  localize: SyncPreferenceLocalizer = getString,
): string {
  return localize("pref-sync-maintenance-success", {
    args: {
      snapshots: result.retiredSnapshotsDeleted,
      retained: result.retiredSnapshotsRetained,
      chunks: result.citationChunksDeleted,
    },
  });
}

export const SYNC_DEVICE_LIST_AUTO_REFRESH_MS = 60_000;

export function hostedSignInButtonState(
  sessionState: HostedSyncSessionState,
  signingIn: boolean,
): {
  labelId: "pref-supabase-sign-in" | "pref-supabase-sign-in-complete";
  disabled: boolean;
} {
  const signedIn = sessionState === "signed-in";
  return {
    labelId: signedIn
      ? "pref-supabase-sign-in-complete"
      : "pref-supabase-sign-in",
    disabled: signedIn || signingIn || sessionState === "restoring",
  };
}

export function syncDeviceListRefreshIsDue(
  lastAttemptAt: number | undefined,
  now = Date.now(),
): boolean {
  return (
    lastAttemptAt === undefined ||
    now < lastAttemptAt ||
    now - lastAttemptAt >= SYNC_DEVICE_LIST_AUTO_REFRESH_MS
  );
}

function element<T extends Element>(doc: Document, id: string): T | null {
  return doc.querySelector<T>(`#${id}`);
}

export interface PreferenceHostedSyncControllerOptions {
  onCanonicalStateChanged(): void;
}

export function registerPreferenceHostedSyncController(
  window: Window,
  options: PreferenceHostedSyncControllerOptions,
): void {
  const doc = window.document;
  // A settings failure belongs to the settings window, not the main window.
  const reportPreferenceError = windowUiActionErrorReporter(window);
  const supabaseProjectUrl = element<HTMLInputElement>(
    doc,
    "citationtracker-supabase-project-url",
  );
  const supabasePublishableKey = element<HTMLInputElement>(
    doc,
    "citationtracker-supabase-publishable-key",
  );
  const supabaseEmail = element<HTMLInputElement>(
    doc,
    "citationtracker-supabase-email",
  );
  const supabasePassword = element<HTMLInputElement>(
    doc,
    "citationtracker-supabase-password",
  );
  const supabaseSignIn = element<XULButtonElement>(
    doc,
    "citationtracker-supabase-sign-in",
  );
  const supabaseSignOut = element<XULButtonElement>(
    doc,
    "citationtracker-supabase-sign-out",
  );
  const checkSyncConfiguration = element<XULButtonElement>(
    doc,
    "citationtracker-check-sync-configuration",
  );
  const syncConfigurationStatus = element<HTMLElement>(
    doc,
    "citationtracker-sync-configuration-status",
  );
  const syncNow = element<XULButtonElement>(doc, "citationtracker-sync-now");
  const manualSyncStatus = element<HTMLElement>(
    doc,
    "citationtracker-manual-sync-status",
  );
  const refreshSyncDevices = element<XULButtonElement>(
    doc,
    "citationtracker-refresh-sync-devices",
  );
  const maintainSyncStorage = element<XULButtonElement>(
    doc,
    "citationtracker-maintain-sync-storage",
  );
  const refreshHostedStorage = element<XULButtonElement>(
    doc,
    "citationtracker-refresh-hosted-storage",
  );
  const syncStorageActions = element<XULElement>(
    doc,
    "citationtracker-sync-storage-actions",
  );
  const hostedStorageStatus = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-hosted-status",
  );
  const storageMaintenanceStatus = element<HTMLElement>(
    doc,
    "citationtracker-sync-storage-maintenance-status",
  );
  const syncDevicesStatus = element<HTMLElement>(
    doc,
    "citationtracker-sync-devices-status",
  );
  const syncDevicesList = element<HTMLElement>(
    doc,
    "citationtracker-sync-devices-list",
  );
  const syncMode = element<XULRadioGroupElement>(
    doc,
    "citationtracker-sync-mode",
  );
  const automaticSyncFrequency = element<XULMenuListElement>(
    doc,
    "citationtracker-automatic-sync-frequency",
  );
  const manualSyncOptions = element<XULElement>(
    doc,
    "citationtracker-manual-sync-options",
  );
  const automaticSyncOptions = element<XULElement>(
    doc,
    "citationtracker-automatic-sync-options",
  );
  let loadingSyncDevices = false;
  let loadingHostedStorage = false;
  let storageRequest = 0;
  let storageGuard:
    ReturnType<typeof captureHostedSyncSessionGuard> | undefined;
  let maintainingSyncStorage = false;
  let checkingSyncConfiguration = false;
  let signingIn = false;
  let hostedSyncDevices: SupabaseSyncDevice[] = [];
  let hostedStorageSummary: SupabaseSyncStorageSummary | undefined;
  let lastDeviceListRefreshAttemptAt: number | undefined;
  let disposed = false;

  function updateSyncStorageActions(): void {
    if (!syncStorageActions) return;
    syncStorageActions.hidden = Boolean(
      refreshHostedStorage?.hidden && maintainSyncStorage?.hidden,
    );
  }

  function setSyncMode(mode: "manual" | "automatic"): void {
    setPref("syncMode", mode);
  }

  function currentDeviceConnectionStatus(): string {
    const automaticEnabled = getPref("syncMode") === "automatic";
    if (!automaticEnabled) {
      return getString("pref-sync-device-connection-manual");
    }

    const health = getAutomaticSyncHealth();
    if (health.syncing) return getString("sync-recovery-syncing");
    if (health.status === "retry-pending" && health.nextAttemptAt) {
      return getString("sync-recovery-retry", {
        args: {
          attempts: health.attemptCount || 1,
          time: new Date(health.nextAttemptAt).toLocaleString(),
        },
      });
    }
    if (health.status === "action-required" && health.failureKind) {
      return getString("sync-recovery-action-required", {
        args: {
          reason: getString(syncRecoveryReasonIds[health.failureKind]),
        },
      });
    }
    if (getPref("automaticSyncIntervalMinutes") !== 0) {
      return getString("pref-sync-device-connection-scheduled");
    }

    const realtimeStatus = getRealtimeSyncStatus();
    if (realtimeStatus === "disabled") {
      return getString("sync-realtime-disconnected");
    }
    const failure = getRealtimeSyncFailure();
    return getString(
      realtimeStatus === "error" && failure
        ? `sync-realtime-error-${failure}`
        : `sync-realtime-${realtimeStatus}`,
    );
  }

  function renderSyncDevices(): void {
    if (!syncDevicesList) return;
    const lastSuccessAt = getPref("syncLastSuccessAt");
    renderHostedSyncDevices(
      doc,
      syncDevicesList,
      hostedSyncDevices,
      {
        currentDeviceId: normalizeSyncDeviceId(getPref("syncDeviceId")),
        currentAppVersion: packageJson.version,
        currentConnectionStatus: currentDeviceConnectionStatus(),
        currentLastSync: lastSuccessAt
          ? new Date(lastSuccessAt).toLocaleString()
          : getString("sync-last-never"),
      },
      {
        rename: (device) => void renameSyncDevice(device),
        retire: (device) => void retireSyncDevice(device),
      },
    );
  }

  function updateHostedSyncState(): void {
    if (disposed) return;
    const automaticEnabled = getPref("syncMode") === "automatic";
    const recoveryPending = citationHistoryRecoveryPending();
    const manualEnabled = !automaticEnabled || recoveryPending;
    const sessionState = getHostedSyncSessionState();
    const signedIn = sessionState === "signed-in";
    if (syncMode) syncMode.value = automaticEnabled ? "automatic" : "manual";
    if (manualSyncOptions) manualSyncOptions.hidden = !manualEnabled;
    if (automaticSyncOptions) {
      automaticSyncOptions.hidden = !automaticEnabled;
    }
    if (automaticSyncFrequency) {
      automaticSyncFrequency.value = String(
        getPref("automaticSyncIntervalMinutes"),
      );
      automaticSyncFrequency.disabled = !automaticEnabled;
    }
    if (syncNow) {
      syncNow.disabled = !signedIn || !manualEnabled || maintainingSyncStorage;
    }
    if (recoveryPending && manualSyncStatus)
      manualSyncStatus.textContent = getString(
        "citation-history-recovery-required",
      );
    if (supabaseSignIn) {
      const { labelId, disabled } = hostedSignInButtonState(
        sessionState,
        signingIn,
      );
      supabaseSignIn.setAttribute("data-l10n-id", labelId);
      supabaseSignIn.setAttribute("label", getString(labelId, "label"));
      supabaseSignIn.disabled = disabled;
    }
    if (supabaseSignOut) supabaseSignOut.disabled = !signedIn;
    if (checkSyncConfiguration) {
      checkSyncConfiguration.disabled = !signedIn || checkingSyncConfiguration;
    }
    if (supabaseProjectUrl) supabaseProjectUrl.disabled = signedIn;
    if (supabasePublishableKey) supabasePublishableKey.disabled = signedIn;
    if (supabaseEmail) supabaseEmail.disabled = signedIn;
    if (supabasePassword) {
      supabasePassword.disabled = signedIn;
      if (signedIn) {
        supabasePassword.value = "";
        supabasePassword.placeholder = getString(
          "pref-supabase-password-session-active",
        );
      } else {
        supabasePassword.placeholder = "";
      }
    }
    if (refreshSyncDevices) {
      refreshSyncDevices.disabled =
        !signedIn || loadingSyncDevices || maintainingSyncStorage;
    }
    if (maintainSyncStorage) {
      maintainSyncStorage.hidden =
        !signedIn || !hostedStorageSummary?.eligibleRetiredSnapshots;
      maintainSyncStorage.disabled =
        !signedIn || maintainingSyncStorage || loadingHostedStorage;
    }
    if (refreshHostedStorage) {
      refreshHostedStorage.disabled =
        !signedIn || loadingHostedStorage || maintainingSyncStorage;
    }
    updateSyncStorageActions();
    renderSyncDevices();
  }

  function incompleteConfigurationParts(
    status: SupabaseSyncContractStatus,
  ): string[] {
    const parts: string[] = [];
    if (!status.schemaReady) {
      parts.push(getString("pref-sync-configuration-part-schema"));
    }
    if (!status.rlsReady) {
      parts.push(getString("pref-sync-configuration-part-rls"));
    }
    if (!status.guardedWritesReady) {
      parts.push(getString("pref-sync-configuration-part-writes"));
    }
    if (!status.realtimeReady) {
      parts.push(getString("pref-sync-configuration-part-realtime"));
    }
    if (!status.deviceManagementReady) {
      parts.push(getString("pref-sync-configuration-part-devices"));
    }
    return parts;
  }

  function optionalConfigurationParts(
    status: SupabaseSyncContractStatus,
  ): string[] {
    const parts: string[] = [];
    if (!status.storageMaintenanceReady) {
      parts.push(getString("pref-sync-configuration-part-maintenance"));
    }
    if (!status.storageSummaryReady) {
      parts.push(getString("pref-sync-configuration-part-storage-summary"));
    }
    return parts;
  }

  async function checkSyncConfigurationNow(): Promise<void> {
    if (!syncConfigurationStatus || checkingSyncConfiguration) return;
    checkingSyncConfiguration = true;
    updateHostedSyncState();
    syncConfigurationStatus.textContent = getString(
      "pref-sync-configuration-checking",
    );
    try {
      const status = await checkHostedSyncConfiguration();
      const optionalParts = optionalConfigurationParts(status);
      syncConfigurationStatus.textContent = !status.ready
        ? getString("pref-sync-configuration-incomplete", {
            args: { items: incompleteConfigurationParts(status).join(", ") },
          })
        : optionalParts.length
          ? getString("pref-sync-configuration-ready-optional", {
              args: { items: optionalParts.join(", ") },
            })
          : getString("pref-sync-configuration-ready");
    } catch (error) {
      Zotero.logError(error as Error);
      syncConfigurationStatus.textContent = getString(
        "pref-sync-configuration-failed",
      );
    } finally {
      checkingSyncConfiguration = false;
      updateHostedSyncState();
    }
  }

  async function loadSyncDevices(): Promise<void> {
    if (disposed) return;
    if (!syncDevicesList || !syncDevicesStatus) return;
    if (!hostedSyncIsSignedIn()) {
      hostedStorageSummary = undefined;
      hostedSyncDevices = [];
      syncDevicesList.replaceChildren();
      syncDevicesStatus.textContent = getString(
        "pref-sync-devices-sign-in-required",
      );
      return;
    }
    lastDeviceListRefreshAttemptAt = Date.now();
    loadingSyncDevices = true;
    updateHostedSyncState();
    syncDevicesStatus.textContent = getString("pref-sync-devices-loading");
    try {
      hostedSyncDevices = await listHostedSyncDevices();
      renderSyncDevices();
      syncDevicesStatus.textContent = hostedSyncDevices.length
        ? ""
        : getString("pref-sync-devices-empty");
    } catch (error) {
      Zotero.logError(error as Error);
      syncDevicesStatus.textContent = getString("pref-sync-devices-failed");
    } finally {
      loadingSyncDevices = false;
      updateHostedSyncState();
    }
  }

  function refreshSyncDevicesIfStale(): void {
    if (
      loadingSyncDevices ||
      !hostedSyncIsSignedIn() ||
      !syncDeviceListRefreshIsDue(lastDeviceListRefreshAttemptAt)
    ) {
      return;
    }
    void loadSyncDevices();
  }

  async function loadHostedStorageSummary(): Promise<void> {
    if (disposed) return;
    if (!hostedStorageStatus) return;
    try {
      storageGuard?.throwIfCancelled();
    } catch {
      storageRequest++;
      loadingHostedStorage = false;
      hostedStorageSummary = undefined;
      storageGuard = undefined;
      showHostedSyncStoragePlaceholder(
        doc,
        hostedSyncIsSignedIn() ? "loading" : "sign-in",
      );
    }
    if (loadingHostedStorage) return;
    if (!hostedSyncIsSignedIn()) {
      hostedStorageSummary = undefined;
      showHostedSyncStoragePlaceholder(doc, "sign-in");
      if (refreshHostedStorage) refreshHostedStorage.hidden = true;
      updateSyncStorageActions();
      hostedStorageStatus.textContent = "";
      return;
    }

    try {
      storageGuard?.throwIfCancelled();
    } catch {
      hostedStorageSummary = undefined;
    }
    const request = ++storageRequest;
    const guard = captureHostedSyncSessionGuard();
    const current = () => {
      if (disposed || request !== storageRequest) return false;
      try {
        guard.throwIfCancelled();
        return true;
      } catch {
        return false;
      }
    };
    storageGuard = guard;
    loadingHostedStorage = true;
    updateHostedSyncState();
    if (refreshHostedStorage) refreshHostedStorage.hidden = true;
    updateSyncStorageActions();
    if (!hostedStorageSummary) showHostedSyncStoragePlaceholder(doc, "loading");
    hostedStorageStatus.textContent = "";
    try {
      const summary = await getHostedSyncStorageSummary();
      if (!current()) return;
      if (!summary) {
        hostedStorageSummary = undefined;
        showHostedSyncStoragePlaceholder(doc, "sign-in");
        hostedStorageStatus.textContent = "";
        return;
      }
      hostedStorageSummary = summary;
      showHostedSyncStorageSummary(doc, summary);
      if (refreshHostedStorage) refreshHostedStorage.hidden = true;
      updateSyncStorageActions();
      hostedStorageStatus.textContent = "";
    } catch (error) {
      Zotero.logError(error as Error);
      if (!current()) return;
      if (!hostedStorageSummary)
        showHostedSyncStoragePlaceholder(doc, "unavailable");
      if (refreshHostedStorage) refreshHostedStorage.hidden = false;
      updateSyncStorageActions();
      hostedStorageStatus.textContent =
        (hostedStorageSummary ? getString("pref-storage-stale") + " " : "") +
        hostedStorageFailureMessage(error);
    } finally {
      if (!disposed && request === storageRequest) {
        if (!current()) {
          hostedStorageSummary = undefined;
          showHostedSyncStoragePlaceholder(
            doc,
            hostedSyncIsSignedIn() ? "unavailable" : "sign-in",
          );
        }
        loadingHostedStorage = false;
        updateHostedSyncState();
      }
    }
  }

  async function renameSyncDevice(device: SupabaseSyncDevice): Promise<void> {
    const value = { value: device.displayName };
    if (
      !Services.prompt.prompt(
        window as unknown as mozIDOMWindowProxy,
        addon.data.config.addonName,
        getString("pref-sync-device-rename-prompt"),
        value,
        "",
        { value: false },
      ) ||
      !value.value.trim() ||
      value.value.trim() === device.displayName
    ) {
      return;
    }
    loadingSyncDevices = true;
    updateHostedSyncState();
    try {
      await renameHostedSyncDevice(device.deviceId, value.value);
      await loadSyncDevices();
    } catch (error) {
      Zotero.logError(error as Error);
      if (syncDevicesStatus) {
        syncDevicesStatus.textContent = getString(
          "pref-sync-device-rename-failed",
        );
      }
    } finally {
      loadingSyncDevices = false;
      updateHostedSyncState();
    }
  }

  async function retireSyncDevice(device: SupabaseSyncDevice): Promise<void> {
    if (
      !Services.prompt.confirm(
        window as unknown as mozIDOMWindowProxy,
        addon.data.config.addonName,
        getString("pref-sync-device-retire-confirm", {
          args: { name: device.displayName },
        }),
      )
    ) {
      return;
    }
    loadingSyncDevices = true;
    updateHostedSyncState();
    try {
      await retireHostedSyncDevice(device.deviceId);
      await loadSyncDevices();
    } catch (error) {
      Zotero.logError(error as Error);
      if (syncDevicesStatus) {
        syncDevicesStatus.textContent = getString(
          "pref-sync-device-retire-failed",
        );
      }
    } finally {
      loadingSyncDevices = false;
      updateHostedSyncState();
    }
  }

  async function maintainSyncStorageNow(): Promise<void> {
    if (
      !Services.prompt.confirm(
        window as unknown as mozIDOMWindowProxy,
        addon.data.config.addonName,
        getString("pref-sync-maintenance-confirm"),
      )
    ) {
      return;
    }
    maintainingSyncStorage = true;
    updateHostedSyncState();
    if (storageMaintenanceStatus) {
      storageMaintenanceStatus.textContent = getString(
        "pref-sync-maintenance-working",
      );
    }
    try {
      const result = await runSyncStorageMaintenance();
      await loadSyncDevices();
      await loadHostedStorageSummary();
      if (storageMaintenanceStatus) {
        storageMaintenanceStatus.textContent =
          syncStorageMaintenanceSuccessMessage(result.maintenance);
      }
    } catch (error) {
      const cause =
        error instanceof SyncStorageMaintenanceError ? error.cause : error;
      Zotero.logError(cause as Error);
      if (storageMaintenanceStatus) {
        storageMaintenanceStatus.textContent =
          syncStorageMaintenanceFailureMessage(error);
      }
    } finally {
      maintainingSyncStorage = false;
      updateHostedSyncState();
    }
  }

  if (supabaseProjectUrl) {
    supabaseProjectUrl.value = getPref("supabaseProjectUrl");
  }
  if (supabasePublishableKey) {
    supabasePublishableKey.value = getPref("supabasePublishableKey");
  }
  if (supabaseEmail) supabaseEmail.value = getPref("supabaseEmail");

  supabaseSignIn?.addEventListener("command", () => {
    void (async () => {
      if (
        !supabaseProjectUrl ||
        !supabasePublishableKey ||
        !supabaseEmail ||
        !supabasePassword
      ) {
        return;
      }
      signingIn = true;
      updateHostedSyncState();
      if (manualSyncStatus) {
        manualSyncStatus.textContent = getString("pref-supabase-signing-in");
      }
      try {
        await configureAndSignInHostedSync(
          supabaseProjectUrl.value,
          supabasePublishableKey.value,
          supabaseEmail.value,
          supabasePassword.value,
        );
        supabasePassword.value = "";
        clearAutomaticSyncRecovery();
        if (manualSyncStatus) {
          manualSyncStatus.textContent = getString(
            "pref-supabase-sign-in-success",
          );
        }
        restartAutomaticStateSync(getPref("syncMode") === "automatic");
        startRealtimeStateSync();
        await loadSyncDevices();
        await checkSyncConfigurationNow();
        await loadHostedStorageSummary();
      } catch (error) {
        Zotero.logError(error as Error);
        if (manualSyncStatus) {
          manualSyncStatus.textContent = getString(
            "pref-supabase-sign-in-failed",
          );
        }
      } finally {
        signingIn = false;
        updateHostedSyncState();
      }
    })();
  });

  supabaseSignOut?.addEventListener("command", () => {
    void runAsyncUiAction(async () => {
      supabaseSignOut.disabled = true;
      try {
        stopRealtimeStateSync();
        await signOutHostedSync();
        setSyncMode("manual");
        restartAutomaticStateSync();
        if (manualSyncStatus) {
          manualSyncStatus.textContent = getString(
            "pref-supabase-sign-out-success",
          );
        }
        await loadSyncDevices();
        await loadHostedStorageSummary();
        if (syncConfigurationStatus) syncConfigurationStatus.textContent = "";
      } finally {
        updateHostedSyncState();
      }
    }, reportPreferenceError);
  });

  checkSyncConfiguration?.addEventListener("command", () => {
    void checkSyncConfigurationNow();
  });

  refreshSyncDevices?.addEventListener("command", () => {
    void loadSyncDevices();
  });

  const deviceListRefreshTimer = setInterval(
    refreshSyncDevicesIfStale,
    SYNC_DEVICE_LIST_AUTO_REFRESH_MS,
  );
  const handleWindowFocus = () => refreshSyncDevicesIfStale();
  window.addEventListener("focus", handleWindowFocus);
  window.addEventListener(
    "unload",
    () => {
      disposed = true;
      clearInterval(deviceListRefreshTimer);
      window.removeEventListener("focus", handleWindowFocus);
    },
    { once: true },
  );

  refreshHostedStorage?.addEventListener("command", () => {
    void loadHostedStorageSummary();
  });

  maintainSyncStorage?.addEventListener("command", () => {
    void maintainSyncStorageNow();
  });

  syncNow?.addEventListener("command", () => {
    void (async () => {
      if (!hostedSyncIsConfigured() || !hostedSyncIsSignedIn()) return;
      syncNow.disabled = true;
      if (manualSyncStatus) {
        manualSyncStatus.textContent = getString("sync-now-working");
      }
      try {
        const recoveryGuard = captureHostedSyncSessionGuard();
        const recoveryEpoch = localStateRuntimeEpoch();
        const result = await runSupabaseSyncTransactionWithMetricsV2();
        const released = await finishCitationHistoryRecovery(
          recoveryGuard,
          recoveryEpoch,
        );
        if (released) restartAutomaticCitationChecks();
        setPref("syncLastSuccessAt", new Date().toISOString());
        clearAutomaticSyncRecovery();
        restartAutomaticStateSync();
        if (
          getPref("syncMode") === "automatic" &&
          getPref("automaticSyncIntervalMinutes") === 0 &&
          getRealtimeSyncStatus() !== "connected"
        ) {
          startRealtimeStateSync();
        }
        if (manualSyncStatus) {
          manualSyncStatus.textContent = getString("sync-now-success", {
            args: {
              attempts: result.attempts,
              papersAdded: result.changes.papers.added,
              papersRemoved: result.changes.papers.removed,
              papersUnchanged: result.changes.papers.unchanged,
              collectionsAdded: result.changes.collections.added,
              collectionsRemoved: result.changes.collections.removed,
              collectionsUnchanged: result.changes.collections.unchanged,
              citationsUpdated: result.changes.citations.updated,
              citationsUnchanged: result.changes.citations.unchanged,
              snapshots: result.deviceSnapshotsIncluded,
              missingTargets: result.retainedMissing.targets,
              missingCitations: result.retainedMissing.citations,
              written: result.written ? "yes" : "no",
            },
          });
        }
        options.onCanonicalStateChanged();
        await loadSyncDevices();
        await loadHostedStorageSummary();
      } catch (error) {
        Zotero.logError(error as Error);
        if (manualSyncStatus) {
          const failureKind = classifySyncFailure(error);
          manualSyncStatus.textContent = getString(
            "sync-now-failed-with-reason",
            {
              args: {
                reason: getString(syncRecoveryReasonIds[failureKind]),
              },
            },
          );
        }
        // Do not turn one failed sync into a second blocking network request.
        // The device list has its own explicit and focus-based refresh paths.
      } finally {
        updateHostedSyncState();
      }
    })();
  });

  syncMode?.addEventListener("command", () => {
    const nextMode = syncMode.value === "automatic" ? "automatic" : "manual";
    if (nextMode === "automatic" && !hostedSyncIsSignedIn()) {
      setSyncMode("manual");
      if (manualSyncStatus) {
        manualSyncStatus.textContent = getString(
          "pref-supabase-sign-in-required",
        );
      }
      updateHostedSyncState();
      return;
    }
    setSyncMode(nextMode);
    restartAutomaticStateSync(nextMode === "automatic");
    if (nextMode === "automatic") startRealtimeStateSync();
    else stopRealtimeStateSync();
    updateHostedSyncState();
  });

  automaticSyncFrequency?.addEventListener("command", () => {
    setPref(
      "automaticSyncIntervalMinutes",
      Number(automaticSyncFrequency.value),
    );
    restartAutomaticStateSync();
    startRealtimeStateSync();
    updateHostedSyncState();
  });

  const unsubscribeAutomaticSyncStatus = subscribeAutomaticSyncStatus(() => {
    updateHostedSyncState();
  });
  window.addEventListener("unload", () => unsubscribeAutomaticSyncStatus(), {
    once: true,
  });
  const unsubscribeRealtimeSyncStatus = subscribeRealtimeSyncStatus(() => {
    updateHostedSyncState();
  });
  window.addEventListener("unload", () => unsubscribeRealtimeSyncStatus(), {
    once: true,
  });
  const unsubscribeHostedSessionState = subscribeHostedSyncSessionState(
    (state) => {
      if (disposed) return;
      storageRequest++;
      loadingHostedStorage = false;
      try {
        storageGuard?.throwIfCancelled();
      } catch {
        hostedStorageSummary = undefined;
        showHostedSyncStoragePlaceholder(doc, "sign-in");
      }
      updateHostedSyncState();
      if (state === "signed-in") {
        void loadSyncDevices();
        void loadHostedStorageSummary();
      } else if (state !== "restoring") {
        hostedSyncDevices = [];
        hostedStorageSummary = undefined;
        showHostedSyncStoragePlaceholder(doc, "sign-in");
        renderSyncDevices();
      }
    },
  );
  window.addEventListener("unload", () => unsubscribeHostedSessionState(), {
    once: true,
  });

  updateHostedSyncState();
  installStorageStatistics(doc, window, loadHostedStorageSummary);
  if (getHostedSyncSessionState() === "signed-in") {
    void loadSyncDevices();
    void loadHostedStorageSummary();
  } else {
    showHostedSyncStoragePlaceholder(doc, "sign-in");
  }
}
