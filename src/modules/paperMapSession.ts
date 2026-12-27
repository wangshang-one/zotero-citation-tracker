import { createZoteroAbortController } from "./zoteroRuntime";
import {
  CitationGraphModel,
  projectCitationGraph,
  type GraphDirection,
  type GraphState,
} from "./citationGraph";
import {
  relationshipDoi,
  relationshipWorkId,
  type RelationshipIdentity,
} from "./relationshipData";
import type { WorkSnapshot } from "./relationshipCache";
import {
  RelationshipService,
  type RequestAdmission,
} from "./relationshipService";
import { RelationshipCapacityError } from "./relationshipQueue";
import { isOpenAlexRequestCancelled } from "./openalex";

/** What a paper Map shows: the works that cite the star, those it cites, or
 * both. The graph itself has two directions only: with "both" the references
 * are the base and the citing works an expansion of the star. */
export type MapKind = GraphDirection | "both";

/** The read of one list of a Map of both. */
export interface MapSide {
  readonly phase: PaperMapState["phase"];
  /** The star has been looked up. */
  readonly found: boolean;
  /** Something of the list can be shown: details of the first references, or
   * the first page of citing works. */
  readonly begun: boolean;
  /** What is shown of the list belongs to an earlier read, which a Refresh has
   * not replaced yet. */
  readonly previous: boolean;
  /** How many works OpenAlex has for the list, once it has said so. */
  readonly total?: number;
  readonly error?: unknown;
}

export interface PaperMapState {
  readonly graph?: GraphState;
  readonly source?: WorkSnapshot;
  readonly phase:
    | "idle"
    | "loading"
    | "ready"
    | "partial"
    | "paused"
    | "error"
    | "unavailable"
    | "disposed";
  readonly refreshing: boolean;
  readonly total?: number;
  /** Progress of the current network stage, not a percentage of the
   * potentially growing multi-hop graph. Present only while reading. */
  readonly readProgress?: {
    readonly stage: "source" | "neighborhood" | "metadata";
    readonly completed: number;
    readonly total?: number;
  };
  readonly pending: readonly string[];
  readonly missing: readonly string[];
  readonly unavailable: readonly string[];
  readonly error?: unknown;
  readonly active?: {
    readonly source: string;
    readonly direction: GraphDirection;
  };
  readonly basePhase?: PaperMapState["phase"];
  readonly expansions: readonly {
    readonly source: string;
    readonly direction: GraphDirection;
    readonly phase: PaperMapState["phase"];
  }[];
  /** Only in a Map of both. */
  readonly sides?: Readonly<Record<GraphDirection, MapSide>>;
}

interface Progress {
  identity?: RelationshipIdentity;
  direction: GraphDirection;
  phase: PaperMapState["phase"];
  source?: WorkSnapshot;
  needsSource: boolean;
  done: boolean;
  cursor: string;
  seen: readonly string[];
  stagedWorks: readonly WorkSnapshot[];
  hydrate: readonly string[];
  missing: readonly string[];
  unavailable: readonly string[];
  refresh: boolean;
  /** This read replaces a list that was there when it began. */
  replaces?: boolean;
  bypassHydration: boolean;
  total?: number;
  received: number;
  hydrationTotal: number;
  error?: unknown;
}
const fresh = (
  refresh: boolean,
  identity: RelationshipIdentity | undefined,
  direction: GraphDirection,
): Progress => ({
  identity,
  direction,
  phase: "idle",
  needsSource: true,
  done: false,
  cursor: "*",
  seen: [],
  stagedWorks: [],
  hydrate: [],
  missing: [],
  unavailable: [],
  refresh,
  bypassHydration: refresh,
  received: 0,
  hydrationTotal: 0,
});
const sideOf = (p: Progress, found: boolean): MapSide =>
  Object.freeze({
    phase: p.phase,
    found,
    begun:
      !p.needsSource &&
      (p.direction === "references"
        ? !p.hydrate.length || p.hydrate.length < p.hydrationTotal
        : p.done || p.received > 0),
    previous: Boolean(p.replaces) && (!p.done || p.phase === "unavailable"),
    total: p.total,
    error: p.error,
  });

/** Map reads own no monitoring DTOs or writes. A collection can supply an external
 * base with no paper identity and reuse this engine for branch paging/ownership. */
export class PaperMapSession {
  private current: PaperMapState = Object.freeze({
    phase: "idle",
    refreshing: false,
    pending: [],
    missing: [],
    unavailable: [],
    expansions: [],
  });
  private progress: Progress;
  private jobs = new Map<string, Progress>();
  private activeKey = "base";
  private refreshQueue: string[] = [];
  private model?: CitationGraphModel;
  private generation = 0;
  private controller?: AbortController;
  private operation?: Promise<void>;
  private disposed = false;
  private readonly unregister: () => void;
  private evict?: () => void;
  /** Asked for each request that leaves the computer. A refusal pauses the read
   * at its place, without an error; the owner counts and interrupts with it. */
  admit: RequestAdmission = () => true;
  private refused = false;
  private readonly ask: RequestAdmission = () => {
    const admitted = this.admit();
    this.refused ||= !admitted;
    return admitted;
  };
  readonly identity?: RelationshipIdentity;
  /** The direction of the base and, except in a Map of both, of every
   * expansion that the Map reads. */
  readonly direction: GraphDirection;

  constructor(
    private readonly service: RelationshipService,
    identity: RelationshipIdentity | GraphState,
    readonly kind: MapKind,
    private readonly changed: () => void = () => undefined,
    private readonly requestBudget = 4,
    private readonly retainedView: () => unknown = () => undefined,
  ) {
    if (!Number.isSafeInteger(requestBudget) || requestBudget < 1)
      throw new Error("Invalid Map request budget.");
    this.identity =
      "scope" in identity
        ? undefined
        : Object.freeze({
            kind: identity.kind,
            value:
              identity.kind === "id"
                ? relationshipWorkId(identity.value)
                : relationshipDoi(identity.value),
          });
    this.direction = kind === "both" ? "references" : kind;
    this.progress = fresh(false, this.identity, this.direction);
    if ("scope" in identity) {
      if (identity.scope.kind !== "collection")
        throw new Error("Expected a collection base.");
      this.model = new CitationGraphModel(identity.scope);
      this.model.restore(identity);
      this.progress = {
        ...this.progress,
        done: true,
        needsSource: false,
        phase: "ready",
      };
    }
    this.jobs.set("base", this.progress);
    this.current = Object.freeze({ ...this.current, sides: this.sides() });
    this.unregister = service.register(
      this,
      () => this.dispose(),
      () => this.evict?.(),
    );
    try {
      service.reserve(
        this,
        this.model ? this.retained(this.model, this.jobs) : this.current,
      );
      if (this.model) this.status("ready");
    } catch (error) {
      this.unregister();
      throw error;
    }
  }

  get state(): PaperMapState {
    return this.current;
  }
  /** Only window-owned inactive views may opt into eviction. */
  setEvictable(evict?: () => void): void {
    this.evict = evict;
  }
  reserveView(): void {
    this.service.reserve(this, this.retained(this.model, this.jobs));
  }

  /** The collection owner admits its base before this engine publishes the matching graph. */
  replaceCollectionBase(base: GraphState, accept: () => void): void {
    if (this.disposed || this.identity || !this.model)
      throw new Error("No collection graph owner.");
    const trial = this.model.fork();
    trial.rebaseCollection(base);
    const members = new Set(
      projectCitationGraph(trial.snapshot()).nodes.map((n) => n.id),
    );
    const jobs = new Map(
      [...this.jobs].filter(
        ([key, p]) => key === "base" || members.has(p.identity!.value),
      ),
    );
    this.service.reserve(this, this.retained(trial, jobs));
    try {
      accept();
    } catch (error) {
      this.service.reserve(this, this.retained(this.model, this.jobs));
      throw error;
    }
    const removedActive = !jobs.has(this.activeKey);
    if (removedActive) this.cancel();
    this.model = trial;
    this.jobs = jobs;
    this.refreshQueue = this.refreshQueue.filter((key) => jobs.has(key));
    if (removedActive) {
      this.activeKey = "base";
      this.progress = jobs.get("base")!;
    }
    this.status(this.progress.phase);
  }

  /** Base reconciliation is owned by CollectionMapSession. Zero budget queues, never reads. */
  refreshCollectionBranches(budget: number): Promise<void> {
    if (this.disposed || this.identity) return Promise.resolve();
    this.cancel();
    if (this.model) {
      const reset = new CitationGraphModel(this.model.snapshot().scope);
      reset.restore(this.model.snapshot());
      this.model = reset;
    }
    this.refreshQueue = [...this.jobs.keys()].filter((key) => key !== "base");
    for (const key of this.refreshQueue) {
      const p = this.jobs.get(key)!;
      this.jobs.set(key, fresh(true, p.identity, p.direction));
    }
    const next = this.refreshQueue.shift();
    this.activeKey = next ?? "base";
    this.progress = this.jobs.get(this.activeKey)!;
    this.status(next ? "paused" : "ready");
    return next && budget > 0 ? this.run(false, budget) : Promise.resolve();
  }
  private retained(
    model: CitationGraphModel | undefined,
    jobs: Map<string, Progress>,
  ): unknown {
    return {
      ...(model?.retained() as object),
      jobs: [...jobs.values()],
      view: this.retainedView(),
    };
  }
  load(budget = this.requestBudget): Promise<void> {
    return this.current.phase === "idle"
      ? this.run(false, budget)
      : (this.operation ?? Promise.resolve());
  }
  resume(budget = this.requestBudget): Promise<void> {
    return ["paused", "partial", "error"].includes(this.current.phase)
      ? this.run(false, budget)
      : (this.operation ?? Promise.resolve());
  }
  refresh(
    includeExpansion: (
      source: string,
      direction: GraphDirection,
    ) => boolean = () => true,
  ): Promise<void> {
    if (!this.identity)
      return this.refreshCollectionBranches(this.requestBudget);
    return this.run(true, this.requestBudget, includeExpansion);
  }

  /** Like refresh, but reads the base only: the branches wait to be read anew
   * in the order of the caller. */
  refreshBase(
    includeExpansion: (source: string) => boolean,
    budget = this.requestBudget,
  ): Promise<void> {
    const reading = this.run(true, budget, includeExpansion);
    this.refreshQueue = [];
    return reading;
  }

  expand(
    source: string,
    direction: GraphDirection,
    budget = this.requestBudget,
  ): Promise<void> {
    source = relationshipWorkId(source);
    if (
      this.disposed ||
      !this.model ||
      !projectCitationGraph(this.model.snapshot()).nodes.some(
        (n) => n.id === source,
      )
    )
      return Promise.resolve();
    const scope = this.model.snapshot().scope;
    if (
      scope.kind === "paper" &&
      scope.root === source &&
      scope.direction === direction
    )
      return this.resumeBase(budget);
    const key = `expand:${source}:${direction}`;
    if (this.operation && this.activeKey === key) return this.operation;
    let progress =
      this.jobs.get(key) ??
      fresh(false, { kind: "id", value: source }, direction);
    if (progress.phase === "unavailable")
      progress = fresh(true, progress.identity, direction);
    const base = this.jobs.get("base")!;
    if (this.kind === "both" && progress.needsSource && base.source)
      // The star has been looked up for its other list.
      progress = { ...progress, source: base.source, needsSource: false };
    const jobs = new Map(this.jobs).set(key, progress);
    // Admit operation bookkeeping before stopping the previously active read.
    this.service.reserve(this, this.retained(this.model, jobs));
    this.cancel();
    this.refreshQueue = [];
    this.activeKey = key;
    this.progress = progress;
    this.jobs.set(key, this.progress);
    if (this.progress.phase === "ready") {
      this.status("ready");
      return Promise.resolve();
    }
    return this.run(false, budget);
  }

  resumeBase(budget = this.requestBudget): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.operation && this.activeKey === "base") return this.operation;
    this.cancel();
    this.refreshQueue = [];
    this.activeKey = "base";
    this.progress = this.jobs.get("base")!;
    if (this.progress.phase === "unavailable") {
      // Asked for again, as by `expand`.
      this.progress = fresh(true, this.identity, this.direction);
      return this.run(false, budget);
    }
    this.status(this.progress.phase);
    return this.resume(budget);
  }

  collapse(source: string, direction: GraphDirection): void {
    if (this.disposed || !this.model) return;
    const key = `expand:${relationshipWorkId(source)}:${direction}`;
    const trial = this.model.fork();
    trial.collapse(source, direction);
    const members = new Set(
      projectCitationGraph(trial.snapshot()).nodes.map((n) => n.id),
    );
    const removed = new Set(
      [...this.jobs]
        .filter(
          ([k, p]) =>
            k === key || (k !== "base" && !members.has(p.identity!.value)),
        )
        .map(([k]) => k),
    );
    // Abort only a removed operation; unrelated base/branch loading can continue.
    if (removed.has(this.activeKey)) this.cancel();
    for (const k of removed) this.jobs.delete(k);
    this.refreshQueue = this.refreshQueue.filter((k) => !removed.has(k));
    if (removed.has(this.activeKey)) {
      // Remaining queued branches stay explicitly resumable in the branch strip.
      this.refreshQueue = [];
      this.activeKey = "base";
      this.progress = this.jobs.get("base")!;
    }
    this.commit(trial, this.progress, this.progress.phase);
  }

  cancel(): void {
    this.generation++;
    this.controller?.abort();
    this.controller = undefined;
    this.operation = undefined;
    if (this.current.phase === "loading") this.status("paused");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.evict = undefined;
    this.cancel();
    this.unregister();
    this.model = undefined;
    this.progress = fresh(false, this.identity, this.direction);
    this.jobs.clear();
    this.refreshQueue = [];
    this.current = Object.freeze({
      phase: "disposed",
      refreshing: false,
      pending: [],
      missing: [],
      unavailable: [],
      expansions: [],
    });
  }

  private run(
    refresh: boolean,
    budget = this.requestBudget,
    includeExpansion: (
      source: string,
      direction: GraphDirection,
    ) => boolean = () => true,
  ): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.identity && this.activeKey === "base") return Promise.resolve();
    if (this.operation) return this.operation;
    this.service.touch(this);
    if (refresh) {
      // A new explicit refresh discards old staging, never the displayed graph.
      if (this.model) {
        const reset = new CitationGraphModel(this.model.snapshot().scope);
        reset.restore(this.model.snapshot());
        this.model = reset;
      }
      this.refreshQueue = [...this.jobs]
        .filter(
          ([key, progress]) =>
            key !== "base" &&
            includeExpansion(progress.identity!.value, progress.direction),
        )
        .map(([key]) => key);
      for (const key of ["base", ...this.refreshQueue]) {
        const p = this.jobs.get(key)!;
        this.jobs.set(key, {
          ...fresh(true, p.identity, p.direction),
          replaces: this.model
            ?.snapshot()
            .neighborhoods.some((n) => n.key === key),
        });
      }
      this.activeKey = "base";
      this.progress = this.jobs.get("base")!;
    } else if (this.progress.done && !this.progress.hydrate.length) {
      const hydrate = [
        ...new Set([...this.progress.missing, ...this.progress.unavailable]),
      ];
      this.progress = {
        ...this.progress,
        hydrate,
        hydrationTotal: hydrate.length,
        missing: [],
        unavailable: [],
        bypassHydration: true,
      };
    }
    const generation = ++this.generation;
    const controller = createZoteroAbortController();
    this.controller = controller;
    this.refused = false;
    const valid = () =>
      !this.disposed &&
      generation === this.generation &&
      !controller.signal.aborted;
    this.status("loading");
    const operation = this.performQueue(controller.signal, valid, budget)
      .catch((error) => {
        if (!valid()) return;
        if (this.refused) return this.status("paused");
        this.status(
          error instanceof RelationshipCapacityError ||
            isOpenAlexRequestCancelled(error)
            ? "paused"
            : "error",
          error,
        );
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

  private async performQueue(
    signal: AbortSignal,
    valid: () => boolean,
    budget: number,
  ): Promise<void> {
    let requests = 0;
    do {
      requests = await this.perform(signal, valid, requests, budget);
      if (
        !valid() ||
        !this.progress.done ||
        this.progress.hydrate.length ||
        this.current.phase === "unavailable"
      )
        return;
      const next = this.refreshQueue.shift();
      if (!next) return;
      this.activeKey = next;
      this.progress = this.jobs.get(next)!;
      this.status(requests < budget ? "loading" : "paused");
    } while (requests < budget);
  }

  private begin(model: CitationGraphModel, refresh: boolean) {
    return this.activeKey === "base"
      ? model.beginBase(refresh)
      : model.beginExpansion(
          this.progress.identity!.value,
          this.progress.direction,
          refresh,
        );
  }

  private async perform(
    signal: AbortSignal,
    valid: () => boolean,
    requests: number,
    budget: number,
  ): Promise<number> {
    if (
      this.activeKey !== "base" &&
      this.progress.needsSource &&
      !this.progress.refresh &&
      this.model
    ) {
      const trial = this.model.fork();
      const token = this.begin(trial, false);
      const retained = trial
        .snapshot()
        .neighborhoods.find((n) => n.key === this.activeKey);
      if (!token && retained?.status === "complete") {
        const nodes = projectCitationGraph(trial.snapshot()).nodes;
        const hydrate = nodes
          .filter((n) => !n.metadata && !n.id.startsWith("local:"))
          .map((n) => n.id);
        this.commit(trial, {
          ...this.progress,
          needsSource: false,
          done: true,
          hydrate,
          hydrationTotal: hydrate.length,
          total: retained.ids.length,
        });
      }
    }
    if (this.progress.needsSource) {
      const source = await this.service.getWork(
        this.progress.identity!,
        "references",
        signal,
        this.progress.refresh,
        this.ask,
      );
      if (!valid()) return requests;
      requests++;
      if (
        this.activeKey !== "base" &&
        source.value.id !== this.progress.identity!.value
      )
        throw new Error("Map expansion source identity changed.");
      const oldScope = this.model?.snapshot().scope;
      if (
        this.activeKey === "base" &&
        oldScope?.kind === "paper" &&
        oldScope.root !== source.value.id
      )
        throw new Error(
          "Map source identity changed; open the changed work in a new Map.",
        );
      const trial =
        this.model?.fork() ??
        new CitationGraphModel({
          kind: "paper",
          root: source.value.id,
          direction: this.direction,
        });
      const next = { ...this.progress, source, needsSource: false };
      if (this.progress.direction === "references") {
        const references = source.value.references;
        if (references.status !== "complete") {
          // A Map of both reads on: its other list does not depend on this one.
          if (
            this.kind !== "both" &&
            this.current.graph?.neighborhoods.some(
              (n) => n.key === this.activeKey,
            )
          )
            throw new Error(
              "Replacement reference list unavailable; previous graph retained.",
            );
          trial.acceptWorks(trial.hydrationToken(), [source]);
          this.commit(trial, { ...next, done: true }, "unavailable");
          return requests;
        }
        const token = this.begin(trial, next.refresh);
        if (token)
          trial.acceptNeighborhood(token, {
            ...source,
            value: { ids: references.ids, status: "complete" },
          });
        trial.acceptWorks(trial.hydrationToken(), [source]);
        next.done = true;
        next.total = references.ids.length;
        next.hydrate = references.ids.filter((id) => id !== source.value.id);
        next.hydrationTotal = next.hydrate.length;
      } else if (!next.refresh) {
        trial.acceptWorks(trial.hydrationToken(), [source]);
      }
      this.commit(trial, next);
    }
    while (!this.progress.done && requests < budget) {
      const p = this.progress,
        cursor = p.cursor;
      const result = await this.service.getCitingPage(
        p.source!.value.id,
        cursor,
        "references",
        signal,
        this.ask,
      );
      if (!valid()) return requests;
      requests++;
      if (
        result.value.nextCursor &&
        [...p.seen, cursor].includes(result.value.nextCursor)
      )
        throw new Error(
          "Repeated Map citation cursor; previous progress retained.",
        );
      const trial = this.model!.fork();
      const token = this.begin(trial, p.refresh);
      if (!token)
        throw new Error("Map neighborhood operation is no longer active.");
      const done = result.value.nextCursor === null;
      if (
        !trial.acceptNeighborhood(token, {
          ...result,
          value: {
            ids: result.value.works.map((w) => w.id),
            status: done ? "complete" : "partial",
          },
        })
      )
        throw new Error("Map rejected a stale neighborhood page.");
      const pageWorks = result.value.works.map((value) =>
        Object.freeze({
          value,
          revision: result.revision,
          retrievedAt: result.retrievedAt,
        }),
      );
      const stagedWorks =
        p.refresh && !done ? [...p.stagedWorks, ...pageWorks] : [];
      if (!p.refresh || done)
        trial.acceptWorks(trial.hydrationToken(), [
          p.source!,
          ...p.stagedWorks,
          ...pageWorks,
        ]);
      // Each list of a Map of both asks for the details of its own works.
      const own =
        this.kind === "both" &&
        new Set(
          trial.snapshot().neighborhoods.find((n) => n.key === this.activeKey)
            ?.ids,
        );
      const nodes = projectCitationGraph(trial.snapshot()).nodes.filter(
        (n) => !own || own.has(n.id),
      );
      const hydrate = done
        ? nodes
            .filter((n) => !n.metadata && !n.id.startsWith("local:"))
            .map((n) => n.id)
        : [];
      const unavailable = done
        ? nodes
            .filter(
              (n) => n.metadata && n.metadata.references.status !== "complete",
            )
            .map((n) => n.id)
        : [];
      this.commit(trial, {
        ...p,
        done,
        cursor: result.value.nextCursor ?? cursor,
        seen: [...p.seen, cursor],
        stagedWorks,
        hydrate,
        hydrationTotal: done ? hydrate.length : p.hydrationTotal,
        received: p.received + pageWorks.length,
        unavailable,
        total: result.value.total,
      });
    }
    while (
      this.progress.done &&
      this.progress.hydrate.length &&
      requests < budget
    ) {
      const p = this.progress,
        requested = p.hydrate.slice(0, 100);
      // Retry/refresh bypass unavailable cached fields; metadata-only cache never proves edges.
      const batch = await this.service.getWorks(
        requested,
        "references",
        signal,
        p.bypassHydration,
        this.ask,
      );
      if (!valid()) return requests;
      requests++;
      const trial = this.model!.fork();
      trial.acceptWorks(trial.hydrationToken(), batch.works);
      this.commit(trial, {
        ...p,
        hydrate: p.hydrate.slice(requested.length),
        missing: [...p.missing, ...batch.missingIds],
        unavailable: [
          ...p.unavailable,
          ...batch.works
            .filter((s) => s.value.references.status !== "complete")
            .map((s) => s.value.id),
        ],
      });
    }
    if (valid())
      this.status(
        !this.progress.done || this.progress.hydrate.length
          ? "paused"
          : this.progress.missing.length || this.progress.unavailable.length
            ? "partial"
            : "ready",
      );
    return requests;
  }

  private commit(
    model: CitationGraphModel,
    progress: Progress,
    phase: PaperMapState["phase"] = "loading",
  ): void {
    const members = new Set(
      projectCitationGraph(model.snapshot()).nodes.map((n) => n.id),
    );
    const jobs = new Map(
      [...this.jobs].filter(
        ([key, p]) => key === "base" || members.has(p.identity!.value),
      ),
    );
    jobs.set(this.activeKey, progress);
    this.service.reserve(this, this.retained(model, jobs));
    this.jobs = jobs;
    this.refreshQueue = this.refreshQueue.filter((k) => jobs.has(k));
    this.model = model;
    this.progress = progress;
    this.status(phase);
  }

  private sides(): PaperMapState["sides"] {
    if (this.kind !== "both") return undefined;
    const base = this.jobs.get("base")!;
    const found = !base.needsSource;
    // Without the star neither list can be read.
    const citing = found
      ? ([...this.jobs.values()].find((job) => job.direction === "citing") ??
        fresh(false, this.identity, "citing"))
      : base;
    return Object.freeze({
      references: sideOf(base, found),
      citing: sideOf(citing, found),
    });
  }

  private status(phase: PaperMapState["phase"], error?: unknown): void {
    const p = this.progress;
    p.phase = phase;
    p.error = error;
    this.jobs.set(this.activeKey, p);
    const base = this.jobs.get("base")!;
    // Keep the old source time during staged incoming replacement.
    const source =
      base.refresh && !base.done ? this.current.source : base.source;
    this.current = Object.freeze({
      graph: this.model?.snapshot(),
      source,
      phase,
      error,
      refreshing: p.refresh && !p.done,
      total: base.total,
      readProgress:
        phase === "loading"
          ? Object.freeze({
              stage: p.needsSource
                ? ("source" as const)
                : p.done
                  ? ("metadata" as const)
                  : ("neighborhood" as const),
              completed: p.needsSource
                ? 0
                : p.done
                  ? p.hydrationTotal - p.hydrate.length
                  : p.received,
              total: p.needsSource
                ? undefined
                : p.done
                  ? p.hydrationTotal
                  : p.total,
            })
          : undefined,
      pending: Object.freeze([...p.hydrate]),
      missing: Object.freeze([...p.missing]),
      unavailable: Object.freeze([...p.unavailable]),
      active:
        this.activeKey === "base"
          ? undefined
          : Object.freeze({
              source: p.identity!.value,
              direction: p.direction,
            }),
      basePhase: base.phase,
      expansions: Object.freeze(
        [...this.jobs]
          .filter(([key]) => key !== "base")
          .map(([, p]) =>
            Object.freeze({
              source: p.identity!.value,
              direction: p.direction,
              phase: p.phase,
            }),
          ),
      ),
      sides: this.sides(),
    });
    const current = this.current;
    void Promise.resolve().then(() => {
      if (!this.disposed && this.current === current) {
        try {
          this.changed();
        } catch (error) {
          Zotero.logError(error as Error);
        }
      }
    });
  }
}
