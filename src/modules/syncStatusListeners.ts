/** UI observers must never prevent engine cleanup, catch-up or reconnect. */
export function notifySyncStatusListeners(
  listeners: ReadonlySet<() => void>,
): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      try {
        Zotero.logError(error as Error);
      } catch {
        // Logging may itself be unavailable during teardown.
      }
    }
  }
}
