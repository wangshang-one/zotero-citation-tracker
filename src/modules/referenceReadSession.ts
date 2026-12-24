import { isOpenAlexRequestCancelled } from "./openalex";
import { createZoteroAbortController } from "./zoteroRuntime";
import {
  relationshipDoi,
  relationshipWorkId,
  type RelationshipIdentity,
} from "./relationshipData";
import type { WorkSnapshot } from "./relationshipCache";
import { RelationshipCapacityError } from "./relationshipQueue";
import { RelationshipService } from "./relationshipService";

export interface ReferenceTarget {
  readonly key: string;
  readonly identityRevision: string;
  readonly identity: RelationshipIdentity;
}
export interface ReferenceViewState {
  readonly search: string;
  readonly filter: "all" | "local" | "absent" | "unknown";
  readonly sort: "year" | "title";
  readonly readingAnchor: string | null;
}
export interface ReferenceReadState {
  readonly target: ReferenceTarget;
  readonly replacementTarget?: ReferenceTarget;
  readonly source?: WorkSnapshot;
  readonly works: readonly WorkSnapshot[];
  readonly pendingIds: readonly string[];
  readonly missingIds: readonly string[];
  readonly phase:
    | "idle"
    | "loading"
    | "refreshing"
    | "ready"
    | "partial"
    | "unavailable"
    | "paused"
    | "error"
    | "stale"
    | "disposed";
  readonly view: ReferenceViewState;
  readonly error?: unknown;
  readonly reloadPending?: boolean;
  readonly evicted?: boolean;
}

function capture(target: ReferenceTarget): ReferenceTarget {
  return Object.freeze({
    key: target.key,
    identityRevision: target.identityRevision,
    identity: Object.freeze({
      kind: target.identity.kind,
      value:
        target.identity.kind === "id"
          ? relationshipWorkId(target.identity.value)
          : relationshipDoi(target.identity.value),
    }),
  });
}

/** One retained paper per session. A window owns its sessions and cancels its old
 * selected session; no background fetch is implied by retaining another target. */
export class ReferenceReadSession {
  private current: ReferenceReadState;
  private generation = 0;
  private controller?: AbortController;
  private operation?: Promise<void>;
  private disposed = false;
  private active = true;
  private readonly unregister: () => void;

  constructor(
    private readonly service: RelationshipService,
    target: ReferenceTarget,
    private readonly onChange: (state: ReferenceReadState) => void = () =>
      undefined,
    private readonly batchBudget = 4,
  ) {
    if (!Number.isSafeInteger(batchBudget) || batchBudget < 1)
      throw new Error("Invalid reference load budget.");
    this.current = Object.freeze({
      target: capture(target),
      works: Object.freeze([]),
      pendingIds: Object.freeze([]),
      missingIds: Object.freeze([]),
      phase: "idle",
      view: Object.freeze({
        search: "",
        filter: "all",
        sort: "year",
        readingAnchor: null,
      }),
    });
    this.unregister = service.register(
      this,
      () => this.dispose(),
      () => this.evictInactive(),
    );
    try {
      service.reserve(this, this.current);
    } catch (error) {
      this.unregister();
      throw error;
    }
  }

  get state(): ReferenceReadState {
    return this.current;
  }

  load(): Promise<void> {
    this.activate();
    if (this.operation) return this.operation;
    return this.current.phase === "idle" ? this.run(false) : Promise.resolve();
  }

  refresh(): Promise<void> {
    this.activate();
    return this.run(true);
  }

  resume(): Promise<void> {
    this.activate();
    if (this.operation) return this.operation;
    if (
      !["paused", "error", "partial"].includes(this.current.phase) ||
      (this.current.replacementTarget && !this.current.reloadPending)
    )
      return Promise.resolve();
    return this.run(Boolean(this.current.reloadPending));
  }

  suspend(): void {
    this.cancel();
    this.active = false;
  }

  private activate(): void {
    this.active = true;
    this.service.touch(this);
  }

  private evictInactive(): void {
    if (this.active || this.disposed || !this.current.source) return;
    this.commit({
      ...this.current,
      source: undefined,
      works: Object.freeze([]),
      pendingIds: Object.freeze([]),
      missingIds: Object.freeze([]),
      phase: this.current.replacementTarget ? "stale" : "idle",
      error: undefined,
      evicted: true,
    });
  }

  setView(view: Partial<ReferenceViewState>): void {
    if (this.disposed) return;
    this.commit({
      ...this.current,
      view: Object.freeze({ ...this.current.view, ...view }),
    });
  }

  invalidateIdentity(target: ReferenceTarget): void {
    if (this.disposed) return;
    if (target.key !== this.current.target.key)
      throw new Error("Cannot replace another reference target.");
    const replacementTarget = capture(target);
    this.cancel();
    this.commit({
      ...this.current,
      replacementTarget,
      phase: "stale",
      error: undefined,
    });
  }

  cancel(): void {
    this.generation++;
    this.controller?.abort();
    this.controller = undefined;
    this.operation = undefined;
    if (
      !this.disposed &&
      ["loading", "refreshing"].includes(this.current.phase)
    )
      this.commit({ ...this.current, phase: "paused", error: undefined });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.unregister();
    this.current = Object.freeze({
      ...this.current,
      source: undefined,
      works: Object.freeze([]),
      pendingIds: Object.freeze([]),
      missingIds: Object.freeze([]),
      phase: "disposed",
    });
  }

  private run(refresh: boolean): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancel();
    const generation = this.generation,
      controller = createZoteroAbortController();
    this.controller = controller;
    const target = this.current.replacementTarget ?? this.current.target;
    this.commit({
      ...this.current,
      phase: refresh && this.current.source ? "refreshing" : "loading",
      error: undefined,
      reloadPending: refresh,
    });
    const isCurrent = () =>
      !this.disposed &&
      generation === this.generation &&
      !controller.signal.aborted;
    const operation = this.perform(
      target,
      refresh,
      controller.signal,
      isCurrent,
    )
      .catch((error) => {
        if (!isCurrent()) return;
        this.commit({
          ...this.current,
          phase:
            isOpenAlexRequestCancelled(error) ||
            error instanceof RelationshipCapacityError
              ? "paused"
              : "error",
          error,
        });
      })
      .finally(() => {
        if (generation === this.generation) {
          this.operation = undefined;
          this.controller = undefined;
        }
      });
    this.operation = operation;
    return operation;
  }

  private async perform(
    target: ReferenceTarget,
    refresh: boolean,
    signal: AbortSignal,
    isCurrent: () => boolean,
  ): Promise<void> {
    if (!this.current.source || refresh) {
      const source = await this.service.getWork(
        target.identity,
        "references",
        signal,
        refresh,
      );
      if (!isCurrent()) return;
      if (source.value.references.status !== "complete") {
        if (this.current.source)
          throw new Error(
            "The replacement reference list is unavailable; prior results are retained.",
          );
        this.commit({
          ...this.current,
          target,
          source,
          replacementTarget: undefined,
          phase: "unavailable",
          reloadPending: false,
          evicted: false,
        });
        return;
      }
      const ids = source.value.references.ids;
      const accepted = new Set(ids);
      const works = this.current.works.filter((work) =>
        accepted.has(work.value.id),
      );
      const loaded = new Set(works.map((work) => work.value.id));
      // Commit membership as one complete snapshot, before independent metadata hydration.
      this.commit({
        ...this.current,
        target,
        source,
        replacementTarget: undefined,
        works: Object.freeze(works),
        pendingIds: Object.freeze(ids.filter((id) => !loaded.has(id))),
        missingIds: Object.freeze([]),
        phase: "loading",
        reloadPending: false,
        evicted: false,
      });
    } else if (this.current.missingIds.length) {
      this.commit({
        ...this.current,
        pendingIds: Object.freeze([
          ...new Set([...this.current.pendingIds, ...this.current.missingIds]),
        ]),
        missingIds: Object.freeze([]),
      });
    }
    let batches = 0;
    while (this.current.pendingIds.length && batches < this.batchBudget) {
      if (!isCurrent()) return;
      const requested = this.current.pendingIds.slice(0, 100);
      const batch = await this.service.getMetadata(requested, signal);
      if (!isCurrent()) return;
      this.commit({
        ...this.current,
        works: Object.freeze([...this.current.works, ...batch.works]),
        pendingIds: Object.freeze(
          this.current.pendingIds.slice(requested.length),
        ),
        missingIds: Object.freeze([
          ...this.current.missingIds,
          ...batch.missingIds,
        ]),
      });
      batches++;
    }
    if (isCurrent())
      this.commit({
        ...this.current,
        phase: this.current.pendingIds.length
          ? "paused"
          : this.current.missingIds.length
            ? "partial"
            : "ready",
      });
  }

  private commit(state: ReferenceReadState): void {
    // Count retained facts and reading state across all sessions, not only the canvas.
    this.service.reserve(this, {
      target: state.target,
      replacementTarget: state.replacementTarget,
      source: state.source,
      works: state.works,
      pendingIds: state.pendingIds,
      missingIds: state.missingIds,
      view: state.view,
    });
    this.current = Object.freeze(state);
    // Observers see committed state and cannot re-enter a half-initialized operation.
    const snapshot = this.current;
    void Promise.resolve().then(() => {
      if (this.disposed || snapshot !== this.current) return;
      try {
        this.onChange(snapshot);
      } catch (error) {
        Zotero.logError(error as Error);
      }
    });
  }
}
