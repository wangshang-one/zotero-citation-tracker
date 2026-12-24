import type { TrackerReadMonitoringSnapshot } from "./trackerReadFacade";
/** A private, copied projection, never a Zotero item or mutable business index. */
export class PassiveTrackerMonitoring<F = string> {
  private revision = 0;
  private fingerprint: F | undefined;
  constructor(
    private readonly same: (
      a: F | undefined,
      b: F | undefined,
    ) => boolean = Object.is,
  ) {}
  private value: TrackerReadMonitoringSnapshot = Object.freeze({
    revision: 0,
    complete: false,
    entries: Object.freeze([]),
  });
  invalidate(): void {
    this.revision++;
    this.fingerprint = undefined;
    this.value = Object.freeze({
      revision: this.revision,
      complete: false,
      entries: Object.freeze([]),
    });
  }
  publish(
    fingerprint: F,
    entries: TrackerReadMonitoringSnapshot["entries"],
  ): void {
    this.fingerprint = fingerprint;
    this.value = Object.freeze({
      revision: ++this.revision,
      complete: true,
      entries: Object.freeze(
        entries.map((entry) =>
          Object.freeze({
            item: Object.freeze({ ...entry.item }),
            source: entry.source,
          }),
        ),
      ),
    });
  }
  peek(fingerprint: F | undefined): TrackerReadMonitoringSnapshot {
    if (!this.same(fingerprint, this.fingerprint) && this.value.complete)
      this.invalidate();
    return this.value;
  }
}
