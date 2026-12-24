import { applySyncImportPreviewV2, type SyncApplyPlanV2 } from "./syncApplyV2";
import { notifyLocalSyncStateChanged } from "./syncInvalidation";

type ApplySyncPlan = (plan: SyncApplyPlanV2) => Promise<void>;

export async function applyDeveloperSyncImport(
  plan: SyncApplyPlanV2,
  apply: ApplySyncPlan = applySyncImportPreviewV2,
): Promise<void> {
  await apply(plan);
  notifyLocalSyncStateChanged();
}
