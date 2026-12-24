import { getString } from "../utils/locale";
import { restartAutomaticCitationChecks } from "./automaticCheck";
import { SyncApplyError, zoteroSyncApplyResolver } from "./syncApply";
import {
  buildSyncApplyPlanV2,
  currentSyncApplyPreferencesV2,
  type SyncApplyPlanV2,
} from "./syncApplyV2";
import { applyDeveloperSyncImport } from "./syncDeveloperImport";
import { exportCurrentSyncDataV2 } from "./syncExportV2";
import { previewCurrentSyncImportV2 } from "./syncImportV2";
import {
  importErrorMessage,
  showConversionDiagnostics,
  showSyncApplySuccess,
  showSyncSizeStatus,
} from "./preferenceSyncPresentation";

export interface PreferenceDeveloperToolsController {
  clearPendingImport(): void;
}

function element<T extends Element>(doc: Document, id: string): T | null {
  return doc.querySelector<T>(`#${id}`);
}

export function registerPreferenceDeveloperToolsController(
  window: Window,
): PreferenceDeveloperToolsController {
  const doc = window.document;
  const exportSyncData = element<XULButtonElement>(
    doc,
    "citationtracker-export-sync-data",
  );
  const exportSyncStatus = element<HTMLElement>(
    doc,
    "citationtracker-export-sync-status",
  );
  const importSyncData = element<XULButtonElement>(
    doc,
    "citationtracker-import-sync-data",
  );
  const importSyncStatus = element<HTMLElement>(
    doc,
    "citationtracker-import-sync-status",
  );
  const applySyncImport = element<XULButtonElement>(
    doc,
    "citationtracker-apply-sync-import",
  );
  let pendingSyncApplyPlan: SyncApplyPlanV2 | undefined;

  function clearPendingImport(): void {
    pendingSyncApplyPlan = undefined;
    if (applySyncImport) applySyncImport.disabled = true;
  }

  exportSyncData?.addEventListener("command", () => {
    void (async () => {
      exportSyncData.disabled = true;
      if (exportSyncStatus) {
        exportSyncStatus.textContent = getString("sync-export-working");
      }
      showConversionDiagnostics(
        doc,
        "citationtracker-export-sync-diagnostics",
        [],
      );
      try {
        const result = await exportCurrentSyncDataV2(window);
        if (!result) {
          if (exportSyncStatus) exportSyncStatus.textContent = "";
          return;
        }

        const message = result.diagnostics.length
          ? getString("sync-export-success-skipped", {
              args: { count: result.diagnostics.length },
            })
          : getString("sync-export-success", {
              args: result.converted,
            });
        if (exportSyncStatus) exportSyncStatus.textContent = message;
        showSyncSizeStatus(doc, result.metrics);
        showConversionDiagnostics(
          doc,
          "citationtracker-export-sync-diagnostics",
          result.diagnostics,
        );
      } catch (error) {
        Zotero.logError(error as Error);
        if (exportSyncStatus) {
          exportSyncStatus.textContent = getString("sync-export-failed");
        }
      } finally {
        exportSyncData.disabled = false;
      }
    })();
  });

  importSyncData?.addEventListener("command", () => {
    void (async () => {
      importSyncData.disabled = true;
      clearPendingImport();
      if (importSyncStatus) {
        importSyncStatus.textContent = getString("sync-import-working");
      }
      showConversionDiagnostics(
        doc,
        "citationtracker-import-sync-diagnostics",
        [],
        "citationtracker-import-sync-diagnostics-heading",
      );
      try {
        const result = await previewCurrentSyncImportV2(window);
        if (!result) {
          if (importSyncStatus) importSyncStatus.textContent = "";
          return;
        }

        if (importSyncStatus) {
          importSyncStatus.textContent = getString("sync-import-success", {
            args: { ...result.mergedSummary },
          });
        }
        showConversionDiagnostics(
          doc,
          "citationtracker-import-sync-diagnostics",
          result.localDiagnostics,
          "citationtracker-import-sync-diagnostics-heading",
        );
        try {
          pendingSyncApplyPlan = buildSyncApplyPlanV2(
            result,
            currentSyncApplyPreferencesV2(),
            zoteroSyncApplyResolver,
          );
          if (applySyncImport) applySyncImport.disabled = false;
        } catch (error) {
          Zotero.logError(error as Error);
          clearPendingImport();
          if (importSyncStatus) {
            importSyncStatus.textContent += ` ${getString(
              error instanceof SyncApplyError
                ? "sync-import-apply-unavailable"
                : "sync-import-apply-plan-failed",
            )}`;
          }
        }
      } catch (error) {
        Zotero.logError(error as Error);
        if (importSyncStatus) {
          importSyncStatus.textContent = importErrorMessage(error);
        }
      } finally {
        importSyncData.disabled = false;
      }
    })();
  });

  applySyncImport?.addEventListener("command", () => {
    void (async () => {
      const plan = pendingSyncApplyPlan;
      if (!plan) return;
      if (
        !Services.prompt.confirm(
          window as unknown as mozIDOMWindowProxy,
          addon.data.config.addonName,
          getString("sync-import-apply-confirm"),
        )
      ) {
        return;
      }

      applySyncImport.disabled = true;
      if (importSyncData) importSyncData.disabled = true;
      if (importSyncStatus) {
        importSyncStatus.textContent = getString("sync-import-applying");
      }
      try {
        await applyDeveloperSyncImport(plan);
        clearPendingImport();
        restartAutomaticCitationChecks();
        if (importSyncStatus) {
          showSyncApplySuccess(doc, importSyncStatus, plan);
        }
      } catch (error) {
        Zotero.logError(error as Error);
        if (importSyncStatus) {
          importSyncStatus.textContent = getString("sync-import-apply-failed");
        }
        applySyncImport.disabled = false;
      } finally {
        if (importSyncData) importSyncData.disabled = false;
      }
    })();
  });

  return { clearPendingImport };
}
