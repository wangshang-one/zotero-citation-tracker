// Keep diagnostic fields structural: never pass credentials, paths or payloads.
type SyncDiagnosticFields = Record<string, number | string | boolean>;

export function syncDiagnosticNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function writeSyncDiagnostic(fields: SyncDiagnosticFields): void {
  try {
    Zotero.debug(`[Citation Tracker sync] ${JSON.stringify(fields)}`, 3);
  } catch {
    // Diagnostics cannot affect a transaction, including during shutdown.
  }
}
