import { getPref, setPref } from "../utils/prefs";
import { createSyncUuid, normalizeSyncUuid } from "./syncUuid";

export function normalizeSyncDeviceId(value: string): string | undefined {
  return normalizeSyncUuid(value);
}

export function createSyncDeviceId(): string {
  return createSyncUuid();
}

export function currentSyncDeviceId(): string {
  const stored = getPref("syncDeviceId");
  const current = normalizeSyncDeviceId(stored);
  if (current) {
    if (stored !== current) setPref("syncDeviceId", current);
    return current;
  }

  const generated = createSyncDeviceId();
  setPref("syncDeviceId", generated);
  return generated;
}
