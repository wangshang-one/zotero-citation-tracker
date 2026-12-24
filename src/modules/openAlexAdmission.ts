/** Shared per-key cooldown, not a second retry loop. Only key fingerprints enter it. */
export class OpenAlexAdmission {
  private readonly blockedUntil = new Map<string, number>();
  private readonly revisions = new Map<string, number>();
  private revision = 0;
  constructor(private readonly now: () => number = Date.now) {}

  remaining(key: string): number {
    const remaining = Math.max(
      0,
      (this.blockedUntil.get(key) ?? 0) - this.now(),
    );
    if (!remaining) {
      this.blockedUntil.delete(key);
      this.revisions.delete(key);
    }
    return remaining;
  }

  defer(key: string, milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return;
    for (const [entry, until] of this.blockedUntil)
      if (until <= this.now()) {
        this.blockedUntil.delete(entry);
        this.revisions.delete(entry);
      }
    if (!this.blockedUntil.has(key) && this.blockedUntil.size >= 8)
      this.clear(this.blockedUntil.keys().next().value!);
    this.blockedUntil.set(
      key,
      Math.max(this.blockedUntil.get(key) ?? 0, this.now() + milliseconds),
    );
    this.revisions.set(key, ++this.revision);
  }

  version(key: string): number {
    return this.revisions.get(key) ?? 0;
  }

  clear(key?: string, expectedVersion?: number): void {
    if (key === undefined) {
      this.blockedUntil.clear();
      this.revisions.clear();
    } else if (
      expectedVersion === undefined ||
      expectedVersion === this.version(key)
    ) {
      this.blockedUntil.delete(key);
      this.revisions.delete(key);
    }
  }
}
