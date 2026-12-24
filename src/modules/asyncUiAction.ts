import { getString } from "../utils/locale";
import { errorMessage } from "../utils/errors";

export function uiActionErrorMessage(error: unknown): string {
  return errorMessage(error) ?? getString("action-failed");
}

/**
 * The fallback for an action with no window of its own. It reports on the main
 * window, through the same native prompt service every other prompt in this
 * plugin uses rather than a bare DOM alert.
 */
export function reportUiActionError(error: unknown): void {
  windowUiActionErrorReporter(Zotero.getMainWindow())(error);
}

/**
 * Reports a failure in the window that started the action, so the alert is
 * parented to that window instead of interrupting whatever is in front of the
 * main one and hiding which window actually failed.
 */
export function windowUiActionErrorReporter(
  window: Window | null | undefined,
): (error: unknown) => void {
  return (error: unknown) => {
    Zotero.logError(error as Error);
    try {
      if (!window || window.closed) return;
      Services.prompt.alert(
        window as unknown as mozIDOMWindowProxy,
        addon.data.config.addonName,
        uiActionErrorMessage(error),
      );
    } catch (reportError) {
      Zotero.logError(reportError as Error);
    }
  };
}

export async function runAsyncUiAction(
  task: () => Promise<unknown>,
  report: (error: unknown) => void = reportUiActionError,
): Promise<void> {
  try {
    await task();
  } catch (error) {
    report(error);
  }
}
