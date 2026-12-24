import {
  DeferredStateTask,
  deferredStateTaskHost,
  type DeferredStateTaskHost,
} from "./deferredStateTask";
import type { CitationUiChange } from "./citationUiInvalidation";

function combine(a: CitationUiChange, b: CitationUiChange): CitationUiChange {
  if (!a.targets?.length || !b.targets?.length) return { kind: b.kind };
  const targets = new Map(
    [...a.targets, ...b.targets].map((t) => [`${t.libraryID}:${t.key}`, t]),
  );
  return targets.size > 1024
    ? { kind: b.kind }
    : { kind: b.kind, targets: [...targets.values()] };
}

/** Per-consumer delivery. Successful windows are never replayed for another window. */
export class CitationUiConsumer {
  private pending = new Map<CitationUiChange["kind"], CitationUiChange>();
  private closed = false;
  private readonly task: DeferredStateTask;
  get health() {
    return this.task.health;
  }

  constructor(
    private readonly listener: (
      change: CitationUiChange,
    ) => void | Promise<void>,
    host: DeferredStateTaskHost = deferredStateTaskHost,
  ) {
    this.task = new DeferredStateTask(() => this.deliver(), host);
  }

  notify(change: CitationUiChange): void {
    if (this.closed) return;
    const old = this.pending.get(change.kind);
    this.pending.set(change.kind, old ? combine(old, change) : change);
    this.task.request(true);
  }

  close(): void {
    this.closed = true;
    this.task.close();
    this.pending.clear();
  }

  retry(): void {
    this.task.retry();
  }

  private async deliver(): Promise<void> {
    for (const [kind, change] of [...this.pending]) {
      if (this.closed) return;
      if (this.pending.get(kind) !== change) continue;
      this.pending.delete(kind);
      try {
        await this.listener(change);
      } catch (error) {
        if (!this.closed) {
          const newer = this.pending.get(kind);
          this.pending.set(kind, newer ? combine(change, newer) : change);
        }
        throw error;
      }
    }
  }
}
