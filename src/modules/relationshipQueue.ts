import { OpenAlexRequestCancelledError } from "./openalex";
import { createZoteroAbortController } from "./zoteroRuntime";

export class RelationshipCapacityError extends Error {
  constructor() {
    super("Relationship browsing capacity reached.");
    this.name = "RelationshipCapacityError";
  }
}

interface PendingRead {
  start(): Promise<void>;
  cancel(): void;
}

/** FIFO page/batch admission. Cancellation never releases a still-running HTTP slot. */
export class RelationshipReadQueue {
  private readonly pending: PendingRead[] = [];
  private active: PendingRead | undefined;
  private running: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(private readonly maxPending = 64) {}

  run<T>(
    read: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.disposed || signal?.aborted)
      return Promise.reject(new OpenAlexRequestCancelledError());
    if (this.pending.length >= this.maxPending)
      return Promise.reject(new RelationshipCapacityError());
    return new Promise<T>((resolve, reject) => {
      const controller = createZoteroAbortController();
      const cleanup = () => signal?.removeEventListener("abort", cancel);
      const cancel = () => {
        controller.abort();
        const index = this.pending.indexOf(entry);
        if (index >= 0) this.pending.splice(index, 1);
        cleanup();
        reject(new OpenAlexRequestCancelledError());
      };
      const entry: PendingRead = {
        cancel,
        start: async () => {
          try {
            const result = await read(controller.signal);
            if (controller.signal.aborted)
              throw new OpenAlexRequestCancelledError();
            resolve(result);
          } catch (error) {
            reject(error);
          } finally {
            cleanup();
          }
        },
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.pending.push(entry);
      this.pump();
    });
  }

  dispose(): Promise<void> {
    this.disposed = true;
    for (const entry of [...this.pending]) entry.cancel();
    this.active?.cancel();
    return this.running;
  }

  private pump(): void {
    if (this.active || this.disposed) return;
    const entry = this.pending.shift();
    if (!entry) return;
    this.active = entry;
    this.running = entry.start().finally(() => {
      this.active = undefined;
      this.pump();
    });
  }
}
