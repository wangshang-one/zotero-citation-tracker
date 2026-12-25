import { registerPreferenceMCPController } from "./preferenceMCPController";
import {
  getAutomaticCheckRecoverySummary,
  restartAutomaticCitationChecks,
  runAutomaticCitationCheck,
  scheduleAutomaticCheckAfterConfigurationChange,
} from "./automaticCheck";
import { getPref, setPref } from "../utils/prefs";
import { getString, joinSentences } from "../utils/locale";
import { registerPreferenceDeveloperToolsController } from "./preferenceDeveloperToolsController";
import { registerPreferenceHostedSyncController } from "./preferenceHostedSyncController";
import { showOpenAlexPreferenceStatus } from "./preferenceOpenAlexPresentation";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import { runAsyncUiAction, windowUiActionErrorReporter } from "./asyncUiAction";
import { openAlexErrorMessage, OpenAlexRequestError } from "./openalex";
import {
  clearOpenAlexConnectionState,
  type OpenAlexConnectionState,
} from "./openAlexConnectionState";
import {
  getOpenAlexApiKey,
  setOpenAlexApiKey,
} from "./openAlexCredentialStore";
import {
  currentOpenAlexHealth,
  refreshOpenAlexHealth,
  restartOpenAlexHealthMonitoring,
  subscribeOpenAlexHealth,
} from "./openAlexHealth";

function element<T extends Element>(doc: Document, id: string): T | null {
  return doc.querySelector<T>(`#${id}`);
}

function updateLastCheck(doc: Document): void {
  const value = element<HTMLElement>(doc, "citationtracker-last-check-value");
  if (!value) return;
  const lastCheckAt = getPref("autoCheckLastRun");
  value.removeAttribute("data-l10n-id");
  value.textContent = lastCheckAt
    ? new Date(lastCheckAt).toLocaleString()
    : getString("pref-not-checked");
  const recoveryStatus = element<HTMLElement>(
    doc,
    "citationtracker-check-recovery-status",
  );
  if (!recoveryStatus) return;
  const recovery = getAutomaticCheckRecoverySummary();
  const messages: string[] = [];
  if (recovery.actionRequired) {
    const messageId = recovery.actionFailureKinds.includes("authentication")
      ? "pref-check-recovery-authentication"
      : "pref-check-recovery-action-required";
    messages.push(
      getString(messageId, { args: { count: recovery.actionRequired } }),
    );
  }
  if (recovery.retryPending && recovery.nextRetryAt) {
    messages.push(
      getString("pref-check-recovery-retry", {
        args: {
          count: recovery.retryPending,
          time: new Date(recovery.nextRetryAt).toLocaleString(),
        },
      }),
    );
  }
  recoveryStatus.textContent = messages.length ? joinSentences(messages) : "";
  recoveryStatus.hidden = messages.length === 0;
}

function updateEnabledState(doc: Document): void {
  const automaticEnabled = getPref("checkMode") === "automatic";
  const checkMode = element<XULRadioGroupElement>(
    doc,
    "citationtracker-check-mode",
  );
  const interval = element<XULMenuListElement>(
    doc,
    "citationtracker-check-interval",
  );
  const manualOptions = element<XULElement>(
    doc,
    "citationtracker-manual-check-options",
  );
  const automaticOptions = element<XULElement>(
    doc,
    "citationtracker-automatic-check-options",
  );
  if (checkMode) checkMode.value = automaticEnabled ? "automatic" : "manual";
  if (manualOptions) manualOptions.hidden = automaticEnabled;
  if (automaticOptions) automaticOptions.hidden = !automaticEnabled;
  if (interval) interval.disabled = !automaticEnabled;
}

export function registerPrefsScripts(window: Window): void {
  registerPreferenceMCPController(window);
  const doc = window.document;
  // A settings failure belongs to the settings window, not the main window.
  const reportPreferenceError = windowUiActionErrorReporter(window);
  const checkMode = element<XULRadioGroupElement>(
    doc,
    "citationtracker-check-mode",
  );
  const interval = element<XULMenuListElement>(
    doc,
    "citationtracker-check-interval",
  );
  const runNow = element<XULButtonElement>(doc, "citationtracker-run-now");
  const apiKey = element<HTMLInputElement>(doc, "citationtracker-api-key");
  const checkOpenAlex = element<XULButtonElement>(
    doc,
    "citationtracker-check-openalex-connection",
  );
  let openAlexChecksInFlight = 0;
  if (trackerStoreEnabled()) {
    // Under the tracker store switch hosted v2 sync and the v2 import and
    // export are not offered: their controllers are not registered, and the
    // synchronization of the store has the group of the connection.
    for (const group of ["sync-storage", "sync-tools"]) {
      const title = doc.getElementById(`citationtracker-${group}-title`);
      const box =
        doc.querySelector(
          `[aria-labelledby="citationtracker-${group}-title"]`,
        ) ?? title?.parentElement;
      box?.setAttribute("hidden", "true");
    }
    // Tested inline, so that a build without the store, which only the tests of
    // the old state use, does not hold the new page.
    if (typeof __trackerStore__ !== "boolean" || __trackerStore__)
      void import("./preferenceTrackerSyncController")
        .then(({ registerTrackerSyncSettings }) => {
          if (!window.closed) registerTrackerSyncSettings(window);
        })
        .catch(reportPreferenceError);
  } else {
    const developerTools = registerPreferenceDeveloperToolsController(window);
    registerPreferenceHostedSyncController(window, {
      onCanonicalStateChanged: () => {
        developerTools.clearPendingImport();
        restartAutomaticCitationChecks();
      },
    });
  }

  updateEnabledState(doc);
  if (interval) interval.value = String(getPref("autoCheckIntervalHours"));
  if (apiKey) apiKey.value = getOpenAlexApiKey();

  const updateOpenAlexUnverifiedState = (
    status: "not-configured" | "not-checked",
  ) => {
    showOpenAlexPreferenceStatus(doc, {
      connection: getString(
        status === "not-configured"
          ? "pref-openalex-status-not-configured"
          : "pref-openalex-status-not-checked",
      ),
    });
    if (checkOpenAlex) {
      checkOpenAlex.disabled =
        openAlexChecksInFlight > 0 || !apiKey?.value.trim();
    }
  };

  const showOpenAlexConnectionState = (state: OpenAlexConnectionState) => {
    const connection =
      state.outcome === "connected"
        ? getString("pref-openalex-status-ready")
        : openAlexErrorMessage(
            new OpenAlexRequestError(state.errorKind, state.errorStatus),
          );
    showOpenAlexPreferenceStatus(doc, {
      connection,
      credits:
        state.outcome === "connected" &&
        state.limit !== undefined &&
        state.remaining !== undefined
          ? getString("pref-openalex-credits-value", {
              args: {
                limit: state.limit,
                remaining: state.remaining,
              },
            })
          : undefined,
      lastChecked: new Date(state.checkedAt).toLocaleString(),
      nextRetry:
        state.outcome === "failed" && state.nextCheckAt
          ? new Date(state.nextCheckAt).toLocaleString()
          : undefined,
    });
  };

  const storeApiKey = async (): Promise<string> => {
    if (!apiKey) return "";
    apiKey.value = apiKey.value.trim();
    const previous = getOpenAlexApiKey();
    if (previous !== apiKey.value) {
      await setOpenAlexApiKey(apiKey.value);
      clearOpenAlexConnectionState();
      scheduleAutomaticCheckAfterConfigurationChange();
      restartOpenAlexHealthMonitoring();
      updateLastCheck(doc);
    }
    return apiKey.value;
  };

  const checkOpenAlexNow = async (value: string): Promise<void> => {
    if (!value) {
      updateOpenAlexUnverifiedState("not-configured");
      return;
    }

    openAlexChecksInFlight += 1;
    if (checkOpenAlex) checkOpenAlex.disabled = true;
    showOpenAlexPreferenceStatus(doc, {
      connection: getString("pref-openalex-status-checking"),
    });
    try {
      await refreshOpenAlexHealth(true);
    } finally {
      openAlexChecksInFlight -= 1;
      if (checkOpenAlex) {
        checkOpenAlex.disabled =
          openAlexChecksInFlight > 0 || !apiKey?.value.trim();
      }
    }
  };

  const initialApiKey = getOpenAlexApiKey();
  const savedOpenAlexState = currentOpenAlexHealth();
  if (savedOpenAlexState) {
    showOpenAlexConnectionState(savedOpenAlexState);
  } else {
    updateOpenAlexUnverifiedState(
      initialApiKey ? "not-checked" : "not-configured",
    );
  }
  const unsubscribeOpenAlexHealth = subscribeOpenAlexHealth((state) => {
    if (state) showOpenAlexConnectionState(state);
    else updateOpenAlexUnverifiedState("not-configured");
  });
  window.addEventListener("unload", unsubscribeOpenAlexHealth, { once: true });

  checkMode?.addEventListener("command", () => {
    setPref(
      "checkMode",
      checkMode.value === "automatic" ? "automatic" : "manual",
    );
    updateEnabledState(doc);
    restartAutomaticCitationChecks();
  });
  interval?.addEventListener("command", () => {
    setPref("autoCheckIntervalHours", Number(interval.value));
    restartAutomaticCitationChecks();
  });
  apiKey?.addEventListener("input", () => {
    updateOpenAlexUnverifiedState(
      apiKey.value.trim() ? "not-checked" : "not-configured",
    );
  });
  apiKey?.addEventListener("change", () => {
    void runAsyncUiAction(async () => {
      const previous = getOpenAlexApiKey();
      const value = await storeApiKey();
      if (previous !== value) {
        updateOpenAlexUnverifiedState(value ? "not-checked" : "not-configured");
      }
    }, reportPreferenceError);
  });
  checkOpenAlex?.addEventListener("command", () => {
    void runAsyncUiAction(async () => {
      const value = await storeApiKey();
      if (!value || openAlexChecksInFlight > 0) {
        if (!value) updateOpenAlexUnverifiedState("not-configured");
        return;
      }
      await checkOpenAlexNow(value);
    }, reportPreferenceError);
  });
  // A check-wide failure reads as it does in the Center and in the menu.
  const reportCheckError = (error: unknown) =>
    reportPreferenceError(
      error instanceof OpenAlexRequestError
        ? new Error(openAlexErrorMessage(error))
        : error,
    );
  runNow?.addEventListener("command", () => {
    void runAsyncUiAction(async () => {
      runNow.disabled = true;
      try {
        // Under the tracker store switch the click is a direct user check:
        // it bypasses the automatic pause and reports its failure.
        await runAutomaticCitationCheck(true, undefined, {
          manual: trackerStoreEnabled(),
          // What waits for the libraries to load ends later, and reports its
          // end the same way.
          waited: (run) =>
            void runAsyncUiAction(async () => {
              await run;
              updateLastCheck(doc);
            }, reportCheckError),
        });
        updateLastCheck(doc);
      } finally {
        runNow.disabled = false;
      }
    }, reportCheckError);
  });
  updateLastCheck(doc);
  updateEnabledState(doc);
}
