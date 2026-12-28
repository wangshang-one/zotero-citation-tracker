export interface MainWindowUiAdapter<TWindow> {
  attach(window: TWindow, signal: AbortSignal): Promise<void>;
  detach(window: TWindow): void | Promise<void>;
  reportError(error: unknown): void;
}

type AbortControllerFactory = () => AbortController;

/** Owns queued, asynchronous, per-main-window UI attachment. */
export class MainWindowUiLifecycle<TWindow> {
  private active = false;
  private generation = 0;
  private windows = new Set<TWindow>();
  private pending = new Map<TWindow, Promise<void>>();
  private attached = new Set<TWindow>();
  private controllers = new Map<TWindow, AbortController>();

  constructor(
    private readonly adapter: MainWindowUiAdapter<TWindow>,
    private readonly createAbortController: AbortControllerFactory,
  ) {}

  start(windows: readonly TWindow[]): void {
    if (!this.active) {
      this.active = true;
      this.generation += 1;
    }
    for (const window of windows) this.windows.add(window);
    for (const window of this.windows) this.register(window);
  }

  register(window: TWindow): void {
    this.windows.add(window);
    if (!this.active || this.pending.has(window) || this.attached.has(window)) {
      return;
    }
    const generation = this.generation;
    const controller = this.createAbortController();
    this.controllers.set(window, controller);
    const pending = this.adapter
      .attach(window, controller.signal)
      .then(() => {
        if (
          !this.active ||
          generation !== this.generation ||
          controller.signal.aborted ||
          !this.windows.has(window)
        ) {
          return;
        }
        this.attached.add(window);
      })
      .catch(async (error: unknown) => {
        if (controller.signal.aborted) return;
        try {
          await this.adapter.detach(window);
        } catch (detachError) {
          this.adapter.reportError(detachError);
        }
        if (this.pending.get(window) === pending) this.pending.delete(window);
        if (this.controllers.get(window) === controller) {
          this.controllers.delete(window);
        }
        this.adapter.reportError(error);
      })
      .finally(() => {
        if (this.pending.get(window) === pending) this.pending.delete(window);
        if (this.controllers.get(window) === controller) {
          this.controllers.delete(window);
        }
      });
    this.pending.set(window, pending);
  }

  async unregister(window: TWindow): Promise<void> {
    this.windows.delete(window);
    this.controllers.get(window)?.abort();
    this.controllers.delete(window);
    this.attached.delete(window);
    await this.adapter.detach(window);
  }

  async stop(): Promise<void> {
    if (!this.active && !this.windows.size) return;
    this.active = false;
    this.generation += 1;
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.pending.clear();
    const windows = [...this.windows];
    this.windows.clear();
    for (const window of windows) {
      this.attached.delete(window);
      try {
        await this.adapter.detach(window);
      } catch (error) {
        // The other windows are left clean all the same.
        this.adapter.reportError(error);
      }
    }
  }
}
