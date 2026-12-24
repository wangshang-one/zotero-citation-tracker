/** What the queue needs from the window that owns it. */
export interface CenterRequestQueueHost {
  readonly closed: boolean;
  /** The window's navigation revision. */
  revision(): number;
  /** Claims the next revision for work about to be queued. */
  nextRevision(): number;
  report(error: unknown): void;
}

/**
 * The order the Citation Tracker window answers open requests in.
 *
 * Requests arrive from entries, from the notification and from other
 * windows, and they can arrive faster than a paper loads. Two rules keep
 * that from queueing work nobody is waiting for any more: one request per
 * intent is queued at a time, and a queued one runs only if the window has
 * not navigated since — the revision it claimed has to still be the
 * window's when its turn comes.
 *
 * Extracted from `openCitationCenterDialog` as the queue half of step 5 of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. What a request then *does* stays in the
 * window: it reaches the selection and the detail pane, which move later,
 * and an interface for it now would be written twice.
 */
export class CenterRequestQueue {
  private readonly queued = new Map<string, number>();
  private readonly seed: number;
  private chain: Promise<void> = Promise.resolve();
  private disposed = false;

  /**
   * `seedIntent` is an intent the window is already answering as it opens,
   * so a request repeating it while the opening task runs is dropped.
   */
  constructor(
    private readonly host: CenterRequestQueueHost,
    seedIntent?: string,
  ) {
    this.seed = host.revision();
    if (seedIntent) this.queued.set(seedIntent, this.seed);
  }

  /** The opening task, which everything queued afterwards waits behind. */
  start(work: () => Promise<void>, seedIntent?: string): void {
    if (this.disposed || this.host.closed) return;
    this.chain = this.chain
      .then(async () => {
        if (this.disposed || this.host.closed) return;
        await work();
      })
      .catch((error: unknown) => {
        if (!this.disposed && !this.host.closed) this.host.report(error);
      })
      .finally(() => {
        // Only if the window has not navigated since it opened: a later
        // request of the same intent owns the slot then, not this one.
        if (seedIntent && this.queued.get(seedIntent) === this.seed)
          this.queued.delete(seedIntent);
      });
  }

  /** Queues work for an intent, unless that intent is already waiting. */
  add(intent: string, work: () => Promise<void>): void {
    if (this.disposed || this.host.closed) return;
    if (this.queued.get(intent) === this.host.revision()) return;
    const revision = this.host.nextRevision();
    this.queued.set(intent, revision);
    this.chain = this.chain
      .then(() => {
        if (
          !this.disposed &&
          !this.host.closed &&
          revision === this.host.revision()
        )
          return work();
      })
      .catch((error: unknown) => {
        if (!this.disposed && !this.host.closed) this.host.report(error);
      })
      .finally(() => {
        if (this.queued.get(intent) === revision) this.queued.delete(intent);
      });
  }

  /** Active work is cancelled by the window's load controllers; pending work
   * and late error reporting are disabled here without waiting for that work. */
  dispose(): void {
    this.disposed = true;
    this.queued.clear();
  }
}
