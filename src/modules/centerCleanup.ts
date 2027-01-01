/** Teardown remains reachable even before the window's ready bridge exists. */
const subscriptionOrder = ["ui", "projection", "status"] as const;
const ownerOrder = [
  "rail",
  "layout",
  "columns",
  "sidebarGround",
  "detailGround",
  "sidebar",
  "referenceIndexSubscription",
  "references",
  "cardImports",
  "paperInfo",
  "map",
  "index",
  "requests",
] as const;
type CleanupSlot =
  (typeof subscriptionOrder)[number] | (typeof ownerOrder)[number];

export class CenterCleanup {
  private readonly actions = new Map<CleanupSlot, () => void>();
  private readonly finished = new Set<CleanupSlot>();

  constructor(private readonly report: (error: unknown) => void) {}

  register(slot: CleanupSlot, action: () => void): void {
    if (this.finished.has(slot)) this.run(action);
    else this.actions.set(slot, action);
  }

  stopSubscriptions(): void {
    this.release(subscriptionOrder);
  }

  dispose(): void {
    this.release(ownerOrder);
  }

  private release(slots: readonly CleanupSlot[]): void {
    for (const slot of slots) {
      this.finished.add(slot);
      const action = this.actions.get(slot);
      this.actions.delete(slot);
      if (action) this.run(action);
    }
  }

  private run(action: () => void): void {
    try {
      action();
    } catch (error) {
      // One failed teardown must not strand later resources or mask the
      // initialization error that caused this cleanup.
      try {
        this.report(error);
      } catch {
        /* Logging failure cannot prevent the remaining cleanup. */
      }
    }
  }
}
