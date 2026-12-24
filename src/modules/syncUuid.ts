const SYNC_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSyncUuid(value: string): boolean {
  return SYNC_UUID_PATTERN.test(value);
}

export function normalizeSyncUuid(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  return isSyncUuid(normalized) ? normalized : undefined;
}

export function createSyncUuid(): string {
  const generated = Services.uuid
    .generateUUID()
    .toString()
    .replace(/[{}]/g, "")
    .toLowerCase();
  if (!isSyncUuid(generated)) {
    throw new Error("Zotero generated an invalid synchronization UUID.");
  }
  return generated;
}
