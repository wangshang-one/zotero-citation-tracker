import {
  getLocalCitationLibraryIndex,
  type LocalCitationLibraryIndex,
} from "./citationLibrary";

/** What the index needs from the window that holds it. */
export interface CenterLibraryIndexHost {
  readonly closed: boolean;
  /**
   * A scan has started and the old locations are no longer advertised. The
   * window states that where it states such things, and redraws what was
   * showing them.
   */
  beginning(): void;
  /** A scan has finished, whether it found an index or failed. */
  settled(): void;
}

/**
 * Which local items hold a work, for every view of one Citation Tracker
 * window.
 *
 * It was a field of the References host, and the Map read it through a getter
 * onto that host, which made a view depend on another view for a fact that
 * belongs to neither (doc/plans/CENTER_DECOMPOSITION_PLAN.md, step 2a). Both views
 * read it here now.
 *
 * A scan clears the index before it starts, so nothing advertises a location
 * that may have moved, and a scan that is overtaken by a newer one writes
 * nothing: the generation it took at the start no longer matches.
 */
export class CenterLibraryIndex {
  private index: LocalCitationLibraryIndex | undefined;
  private error = false;
  private scanning = false;
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly host: CenterLibraryIndexHost,
    private readonly scan: () => Promise<LocalCitationLibraryIndex> = getLocalCitationLibraryIndex,
  ) {}

  /** The current index, or nothing while a scan has not produced one. */
  get current(): LocalCitationLibraryIndex | undefined {
    return this.index;
  }

  /** Whether the last scan that was allowed to write ended in a failure. */
  get failed(): boolean {
    return this.error;
  }

  /** Whether a scan is running, which is what "not checked yet" reports. */
  get loading(): boolean {
    return this.scanning;
  }

  /** Rebuilds the index. Rejects the way the scan failed, as callers expect. */
  async refresh(): Promise<void> {
    if (this.disposed || this.host.closed) return;
    const generation = ++this.generation;
    this.index = undefined;
    this.scanning = true;
    try {
      this.host.beginning();
      const index = await this.scan();
      if (this.disposed || this.host.closed || generation !== this.generation)
        return;
      this.error = false;
      this.index = index;
    } catch (error) {
      if (this.disposed || this.host.closed || generation !== this.generation)
        return;
      this.error = true;
      throw error;
    } finally {
      if (
        !this.disposed &&
        !this.host.closed &&
        generation === this.generation
      ) {
        this.scanning = false;
        this.host.settled();
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.index = undefined;
    this.scanning = false;
    this.error = false;
  }
}
