import { parseItemCitationState } from "./itemCitationState";
import {
  runSerializedLocalStateMutation,
  transactLocalState,
  localStateRuntimeEpoch,
} from "./localStateAccess";
import { notifyCitationUiChanged } from "./citationUiInvalidation";
import type { SyncOperationGuard } from "./syncOperation";

/** Called only after the complete guarded manual transaction has succeeded. */
export async function finishCitationHistoryRecovery(
  guard?: SyncOperationGuard,
  expectedEpoch = localStateRuntimeEpoch(),
): Promise<boolean> {
  let released = false;
  await runSerializedLocalStateMutation(async () => {
    await transactLocalState((current) => {
      guard?.throwIfCancelled();
      if (localStateRuntimeEpoch() !== expectedEpoch) {
        throw new Error(
          "The local state runtime changed during citation recovery.",
        );
      }
      const state = parseItemCitationState(current.payload.citationState);
      if (!state.recoveryPending) return current.payload;
      state.recoveryPending = false;
      released = true;
      return { ...current.payload, citationState: JSON.stringify(state) };
    });
  });
  if (released) notifyCitationUiChanged({ kind: "hosted-state" });
  return released;
}
