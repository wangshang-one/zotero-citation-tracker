/** One process-owned, bounded retry lane. Never await it from a file transaction. */
export interface DeferredStateTaskHost {
  setTimeout(
    callback: () => void,
    delay: number,
  ): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
  report(error: unknown): void;
  changed?(): void;
}

export class DeferredStateTask {
  private requested = 0;
  private completed = 0;
  private failures = 0;
  private running = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private error: unknown;

  constructor(
    private readonly action: () => void | Promise<void>,
    private readonly host: DeferredStateTaskHost,
  ) {}

  get health() {
    return { pending: this.requested !== this.completed, error: this.error };
  }

  request(immediate = false): void {
    if (this.closed) return;
    this.requested++;
    // New input does not reset a failing lane's retry budget or deadline.
    if (!this.running && this.timer === undefined && this.failures <= 3)
      if (immediate) void this.run();
      else this.schedule(0);
  }

  retry(): void {
    if (this.closed) return;
    this.failures = 0;
    if (this.timer !== undefined) this.host.clearTimeout(this.timer);
    this.timer = undefined;
    this.request();
  }

  close(): void {
    this.closed = true;
    if (this.timer !== undefined) this.host.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number): void {
    this.timer = this.host.setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, delay);
  }

  private async run(): Promise<void> {
    if (this.closed || this.running) return;
    this.running = true;
    const version = this.requested;
    let succeeded = false;
    try {
      await this.action();
      if (this.closed) return;
      this.completed = version;
      this.failures = 0;
      this.error = undefined;
      succeeded = true;
    } catch (error) {
      if (this.closed) return;
      this.error = error;
      this.failures++;
      try {
        this.host.report(error);
      } catch {
        /* Diagnostics cannot stop recovery. */
      }
    } finally {
      if (!this.closed) {
        try {
          this.host.changed?.();
        } catch {
          /* Observer isolation. */
        }
      }
      this.running = false;
      if (!this.closed && this.requested !== this.completed) {
        const delay = succeeded ? 0 : [1000, 5000, 30000][this.failures - 1];
        if (delay !== undefined) this.schedule(delay);
      }
    }
  }
}

export const deferredStateTaskHost: DeferredStateTaskHost = {
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (timer) => clearTimeout(timer),
  report: (error) => Zotero.logError(error as Error),
};
