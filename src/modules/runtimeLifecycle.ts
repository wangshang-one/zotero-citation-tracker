export type RuntimePhase =
  "created" | "starting" | "running" | "stopping" | "stopped";

export type RuntimeCleanup = () => void | Promise<void>;
export type AbortControllerFactory = () => AbortController;

export class RuntimeLifecycleInactiveError extends Error {
  constructor() {
    super("The Citation Tracker runtime is no longer active.");
    this.name = "RuntimeLifecycleInactiveError";
  }
}

/**
 * Process-lifetime guard for asynchronous Zotero plugin work. Every start gets
 * a fresh generation and AbortSignal, so work begun by an older plugin
 * instance cannot attach UI or restart services after shutdown.
 */
export class RuntimeLifecycle {
  private currentPhase: RuntimePhase = "created";
  private generation = 0;
  private controller: AbortController | undefined;
  private cleanups: RuntimeCleanup[] = [];
  private tasks = new Set<Promise<void>>();
  private stopPromise: Promise<void> | undefined;

  constructor(private readonly createAbortController: AbortControllerFactory) {}

  get phase(): RuntimePhase {
    return this.currentPhase;
  }

  beginStart(): number {
    if (this.currentPhase === "starting" || this.currentPhase === "running") {
      return this.generation;
    }
    if (this.currentPhase === "stopping") {
      throw new Error("Cannot restart Citation Tracker while it is stopping.");
    }
    this.generation += 1;
    this.controller = this.createAbortController();
    this.cleanups = [];
    this.tasks = new Set();
    this.stopPromise = undefined;
    this.currentPhase = "starting";
    return this.generation;
  }

  markRunning(generation: number): boolean {
    if (!this.isCurrent(generation)) return false;
    this.currentPhase = "running";
    return true;
  }

  isCurrent(generation: number): boolean {
    return (
      generation === this.generation &&
      !this.controller?.signal.aborted &&
      (this.currentPhase === "starting" || this.currentPhase === "running")
    );
  }

  signalFor(generation: number): AbortSignal {
    if (!this.isCurrent(generation) || !this.controller) {
      throw new RuntimeLifecycleInactiveError();
    }
    return this.controller.signal;
  }

  checkpoint(generation: number): void {
    this.signalFor(generation);
  }

  addCleanup(cleanup: RuntimeCleanup): void {
    if (this.currentPhase === "created" || this.currentPhase === "stopped") {
      throw new Error("Cannot register cleanup outside an active runtime.");
    }
    this.cleanups.push(cleanup);
  }

  run(
    generation: number,
    task: (signal: AbortSignal) => void | Promise<void>,
    reportError: (error: unknown) => void,
  ): void {
    const pending = Promise.resolve()
      .then(() => {
        if (!this.isCurrent(generation)) return;
        const signal = this.controller?.signal;
        if (!signal) return;
        return task(signal);
      })
      .catch((error: unknown) => {
        if (this.isCurrent(generation)) reportError(error);
      })
      .finally(() => {
        this.tasks.delete(pending);
      });
    this.tasks.add(pending);
  }

  async stop(
    reportError: (error: unknown) => void = () => undefined,
  ): Promise<void> {
    if (this.currentPhase === "stopped") return;
    if (this.stopPromise) return this.stopPromise;
    this.currentPhase = "stopping";
    this.generation += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.stopPromise = (async () => {
      while (this.cleanups.length) {
        const cleanup = this.cleanups.pop()!;
        try {
          await cleanup();
        } catch (error) {
          reportError(error);
        }
      }
      if (this.tasks.size) {
        await Promise.allSettled([...this.tasks]);
      }
      this.currentPhase = "stopped";
    })();
    return this.stopPromise;
  }
}
