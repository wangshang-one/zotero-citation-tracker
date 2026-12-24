import { syncDiagnosticNow, type SyncDiagnosticTrace } from "./syncDiagnostics";
import type {
  HostedMergeInputV2,
  HostedMergeResultV2,
} from "./syncHostedMergeV2";
import { restoreSyncWorkerError } from "./syncWorkerErrors";
import type { SyncMergeWorkerResponse } from "./syncMergeWorkerProtocol";

export const SYNC_MERGE_WORKER_URL =
  "chrome://citationtracker/content/scripts/sync-merge-worker.js";

export interface SyncMergeWorkerHost {
  ChromeWorker: new (url: string) => ChromeWorker;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
}

// One disposable worker per guarded transaction attempt. It cannot save state.
export class SyncMergeWorkerClient {
  private worker: ChromeWorker | undefined;
  private pending: { reject(error: Error): void; timer: number } | undefined;
  private closed = false;
  private started = false;

  constructor(
    private readonly host: SyncMergeWorkerHost,
    private readonly url = SYNC_MERGE_WORKER_URL,
    private readonly timeoutMs = 60_000,
  ) {}

  mergeHosted(
    input: HostedMergeInputV2,
    trace?: SyncDiagnosticTrace,
  ): Promise<HostedMergeResultV2> {
    if (this.closed || this.started)
      return Promise.reject(
        new Error("The sync merge worker is unavailable or already used."),
      );
    this.started = true;
    return new Promise((resolve, reject) => {
      const timer = this.host.setTimeout(
        () => this.close(new Error("The sync merge worker timed out.")),
        this.timeoutMs,
      );
      this.pending = { reject, timer };
      try {
        const started = syncDiagnosticNow();
        const worker = (this.worker = new this.host.ChromeWorker(this.url));
        trace?.event("worker-created", {
          constructorMs: syncDiagnosticNow() - started,
        });
        worker.onmessage = (event: Event) => {
          if (this.closed || this.worker !== worker) return;
          const response = (event as MessageEvent)
            .data as SyncMergeWorkerResponse;
          if (response.id !== 1) return;
          if (!response.ok) {
            this.close(restoreSyncWorkerError(response.error));
            return;
          }
          if (response.operation !== "mergeHosted") {
            this.close(new Error("Unexpected sync worker response."));
            return;
          }
          trace?.event("worker-returned", {
            roundTripMs: syncDiagnosticNow() - started,
            computeMs: response.computeMs ?? -1,
          });
          this.host.clearTimeout(timer);
          this.pending = undefined;
          this.close();
          resolve(response.result);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          this.close(
            new Error(
              (event as ErrorEvent).message || "The sync merge worker failed.",
            ),
          );
          return true;
        };
        const postStarted = syncDiagnosticNow();
        worker.postMessage({ id: 1, operation: "mergeHosted", input });
        trace?.event("worker-posted", {
          postMessageMs: syncDiagnosticNow() - postStarted,
        });
      } catch (error) {
        this.close(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(error = new Error("The sync merge worker was closed.")): void {
    if (this.closed) return;
    this.closed = true;
    const pending = this.pending;
    this.pending = undefined;
    try {
      this.worker?.terminate();
    } finally {
      this.worker = undefined;
      if (pending) {
        this.host.clearTimeout(pending.timer);
        pending.reject(error);
      }
    }
  }
}

let active: SyncMergeWorkerClient | undefined;
export async function mergeHostedInDedicatedWorker(
  input: HostedMergeInputV2,
  trace?: SyncDiagnosticTrace,
): Promise<HostedMergeResultV2> {
  if (active) throw new Error("A sync merge worker is already active.");
  const client = new SyncMergeWorkerClient(
    Zotero.getMainWindow() as unknown as SyncMergeWorkerHost,
  );
  active = client;
  try {
    return await client.mergeHosted(input, trace);
  } finally {
    client.close();
    if (active === client) active = undefined;
  }
}

export function cancelHostedMergeWorker(error: Error): void {
  active?.close(error);
}
