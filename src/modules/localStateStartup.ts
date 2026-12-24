export type LocalStateStartupDecision = "retry" | "restore-previous" | "cancel";

export async function startLocalStateWithRetry(
  start: (allowPreviousRecovery: boolean) => Promise<void>,
  decide: (error: unknown) => LocalStateStartupDecision,
  checkActive: () => void = () => undefined,
): Promise<void> {
  let allowPreviousRecovery = false;
  while (true) {
    checkActive();
    try {
      await start(allowPreviousRecovery);
      return;
    } catch (error) {
      // Shutdown must not open a recovery prompt or begin another attempt.
      checkActive();
      const decision = decide(error);
      if (decision === "cancel") throw error;
      allowPreviousRecovery = decision === "restore-previous";
    }
  }
}
