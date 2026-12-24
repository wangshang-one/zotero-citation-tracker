import type { CitationTrackerSyncDocumentV2 } from "./syncDocumentV2";

// Counts from validated manifest metadata only; never expand citation works.
export function syncDocumentScale(document: CitationTrackerSyncDocumentV2) {
  const manifests = Object.values(document.citationManifests);
  return {
    citationPaperCount: manifests.length,
    citationRecordCount: manifests.reduce((n, m) => n + m.knownWorkCount, 0),
    chunkReferenceCount: manifests.reduce((n, m) => n + m.chunks.length, 0),
    targetRecordCount: Object.keys(document.targets).length,
  };
}

// Keep diagnostic fields structural: never pass credentials, paths or payloads.
export type SyncDiagnosticFields = Record<string, number | string | boolean>;
let nextRun = 0;
const processId = Date.now().toString(36);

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

export class SyncDiagnosticTrace {
  readonly run = `${processId}-${++nextRun}`;
  attempt = 0;
  private readonly started: number;

  constructor(
    private readonly sink = writeSyncDiagnostic,
    private readonly now = syncDiagnosticNow,
  ) {
    this.started = now();
  }

  event(phase: string, fields: SyncDiagnosticFields = {}): void {
    try {
      this.sink({
        ...fields,
        run: this.run,
        attempt: this.attempt,
        phase,
        elapsedMs: Math.round(this.now() - this.started),
      });
    } catch {
      // A failed diagnostic sink must never fail synchronization.
    }
  }

  sample(phase: string, fields: () => SyncDiagnosticFields): void {
    try {
      this.event(phase, fields());
    } catch {
      // Optional measurement cannot affect the transaction.
    }
  }

  measureSync<T>(phase: string, operation: () => T): T {
    const started = this.now();
    this.event(`${phase}-start`);
    let succeeded = false;
    try {
      const result = operation();
      succeeded = true;
      return result;
    } finally {
      this.event(`${phase}-end`, {
        durationMs: Math.round(this.now() - started),
        succeeded,
      });
    }
  }

  async measure<T>(phase: string, operation: () => Promise<T>): Promise<T> {
    const started = this.now();
    this.event(`${phase}-start`);
    let succeeded = false;
    try {
      const result = await operation();
      succeeded = true;
      return result;
    } finally {
      this.event(`${phase}-end`, {
        durationMs: Math.round(this.now() - started),
        succeeded,
      });
    }
  }
}
