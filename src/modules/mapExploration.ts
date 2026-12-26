import {
  projectCitationGraph,
  type GraphProjection,
  type GraphState,
} from "./citationGraph";
import type { PaperMapSession, PaperMapState } from "./paperMapSession";

export type MapYearRange = "all" | 3 | 5 | 10;
export type MapLevel = 1 | 2 | 3 | 4 | 5;

/** The depth target and the explicitly promoted A -> B -> C chain are view
 * state. Reads remain owned by PaperMapSession, one source at a time. */
export class MapExploration {
  level: MapLevel = 1;
  year: MapYearRange = "all";
  readonly cores: string[] = [];
  private running = false;
  private enabled = false;
  private revision = 0;
  private activeSource?: string;
  private manualPaused = false;

  constructor(
    readonly session: PaperMapSession,
    private readonly changed: () => void,
    private readonly report: (error: unknown) => void,
  ) {}

  start(): Promise<void> {
    if (this.manualPaused) return Promise.resolve();
    this.enabled = true;
    return this.queue();
  }

  pauseByUser(): void {
    this.manualPaused = true;
    this.pause();
    this.session.cancel();
  }

  continueByUser(): Promise<void> {
    this.manualPaused = false;
    return this.start();
  }

  /** Refresh is a new user request; a later Pause during it still takes effect. */
  beginRefresh(): void {
    this.pause();
    this.manualPaused = false;
  }

  pause(): void {
    this.enabled = false;
    this.revision++;
    if (this.activeSource) this.session.cancel();
  }

  setLevel(level: MapLevel): void {
    if (this.level === level) return;
    this.level = level;
    this.revision++;
    if (this.activeSource && !this.requiresSource(this.activeSource))
      this.session.cancel();
    this.changed();
    this.queue();
  }

  setYear(year: MapYearRange): void {
    if (this.year === year) return;
    this.year = year;
    this.changed();
  }

  reset(): void {
    this.revision++;
    if (this.activeSource) this.session.cancel();
    this.level = 1;
    this.year = "all";
    this.cores.splice(0);
    this.manualPaused = false;
    this.changed();
  }

  /** A refreshed parent can no longer support a promoted child. */
  reconcileCores(): void {
    const graph = this.session.state.graph;
    if (!graph || graph.scope.kind !== "paper") return;
    let source = graph.scope.root;
    for (let index = 0; index < this.cores.length; index++) {
      const key =
        index === 0 ? "base" : `expand:${source}:${this.session.direction}`;
      const id = this.cores[index];
      if (
        !graph.neighborhoods.some((n) => n.key === key && n.ids.includes(id))
      ) {
        this.cores.splice(index);
        this.revision++;
        this.changed();
        break;
      }
      source = id;
    }
  }

  /** The next core must have been admitted directly by the preceding core. The
   * root is the First Core already, also when a core cites it back. */
  canPromote(id: string): boolean {
    const graph = this.session.state.graph;
    if (
      !graph ||
      graph.scope.kind !== "paper" ||
      this.cores.length >= 2 ||
      this.cores.includes(id)
    )
      return false;
    if (id === graph.scope.root) return false;
    const source = this.cores.at(-1) ?? graph.scope.root;
    const key =
      source === graph.scope.root
        ? "base"
        : `expand:${source}:${this.session.direction}`;
    return graph.neighborhoods.some((n) => n.key === key && n.ids.includes(id));
  }

  promote(id: string): boolean {
    if (!this.canPromote(id)) return false;
    this.cores.push(id);
    this.changed();
    this.queue();
    return true;
  }

  removeCore(id: string): void {
    const at = this.cores.indexOf(id);
    if (at < 0) return;
    this.cores.splice(at);
    this.revision++;
    if (this.activeSource && !this.requiresSource(this.activeSource))
      this.session.cancel();
    this.changed();
    this.queue();
  }

  /** Nodes from a reduced Level remain cached but leave the projection.
   * Each promoted core admits its own one-hop local lobe. */
  visibleIds(
    graph: GraphState,
    projection: GraphProjection = projectCitationGraph(graph),
  ): ReadonlySet<string> {
    const nodes = projection.nodes;
    const visible = new Set(
      nodes.filter((n) => n.depth <= this.level).map((n) => n.id),
    );
    for (const source of this.cores) {
      visible.add(source);
      const key = `expand:${source}:${this.session.direction}`;
      for (const id of graph.neighborhoods.find((n) => n.key === key)?.ids ??
        [])
        visible.add(id);
    }
    return visible;
  }

  /** A complete frontier is a property of source reads, never of node count. */
  progress(
    state: PaperMapState,
    projection?: GraphProjection,
  ): {
    completeLevel: number;
    pending: number;
    failed: number;
  } {
    let completeLevel = 0;
    let pending = 0;
    let failed = 0;
    if (!state.graph) return { completeLevel, pending, failed };
    const base = state.graph.neighborhoods.find((n) => n.key === "base");
    if (base?.status !== "complete" || state.basePhase !== "ready")
      return {
        completeLevel,
        pending: 1,
        failed:
          state.basePhase === "error" ||
          state.basePhase === "unavailable" ||
          state.basePhase === "partial"
            ? 1
            : 0,
      };
    completeLevel = 1;
    const nodes = (projection ?? projectCitationGraph(state.graph)).nodes;
    const neighborhoods = new Map(
      state.graph.neighborhoods.map((neighborhood) => [
        neighborhood.key,
        neighborhood,
      ]),
    );
    const branches = new Map(
      state.expansions
        .filter((branch) => branch.direction === this.session.direction)
        .map((branch) => [branch.source, branch]),
    );
    const counted = new Set<string>();
    const sourceStatus = (id: string) => {
      const key = `expand:${id}:${this.session.direction}`;
      const neighborhood = neighborhoods.get(key);
      const branch = branches.get(id);
      if (neighborhood?.status === "complete" && branch?.phase === "ready")
        return "complete";
      if (
        branch?.phase === "error" ||
        branch?.phase === "unavailable" ||
        branch?.phase === "partial"
      )
        return "failed";
      return "pending";
    };
    for (let depth = 1; depth < this.level; depth++) {
      const frontier = nodes.filter(
        (n) => n.depth === depth && !n.id.startsWith("local:"),
      );
      let full = true;
      for (const node of frontier) {
        counted.add(node.id);
        const status = sourceStatus(node.id);
        if (status === "complete") continue;
        full = false;
        if (status === "failed") failed++;
        else pending++;
      }
      if (full) completeLevel = depth + 1;
      else break;
    }
    // Promoted cores can require a read outside the requested global Level.
    // Count them once so Level 1 does not claim zero pending during that read.
    for (const id of this.cores) {
      if (counted.has(id)) continue;
      const status = sourceStatus(id);
      if (status === "failed") failed++;
      else if (status === "pending") pending++;
    }
    return { completeLevel, pending, failed };
  }

  requiresSource(id: string): boolean {
    return this.requiredSources().has(id);
  }

  /** Snapshot the current frontier once when a refresh tests many branches. */
  requiredSources(): ReadonlySet<string> {
    const required = new Set(this.cores);
    const graph = this.session.state.graph;
    if (graph)
      for (const node of projectCitationGraph(graph).nodes)
        if (node.depth > 0 && node.depth < this.level) required.add(node.id);
    return required;
  }

  private operation?: Promise<void>;

  private queue(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (this.running) return this.operation ?? Promise.resolve();
    this.running = true;
    const revision = this.revision;
    this.operation = this.pump(revision).finally(() => {
      this.running = false;
      this.activeSource = undefined;
      if (this.enabled && revision !== this.revision) this.queue();
    });
    return this.operation;
  }

  private async pump(revision: number): Promise<void> {
    try {
      while (this.enabled && revision === this.revision) {
        const state = this.session.state;
        const graph = state.graph;
        if (!graph || graph.scope.kind !== "paper") return;
        if (state.phase === "loading") return;
        this.reconcileCores();
        if (revision !== this.revision) return;
        const neighborhoods = new Map(
          graph.neighborhoods.map((neighborhood) => [
            neighborhood.key,
            neighborhood.status,
          ]),
        );
        if (
          neighborhoods.get("base") !== "complete" ||
          state.basePhase === "paused"
        ) {
          if (
            (this.level > 1 || this.cores.length > 0) &&
            state.basePhase === "paused" &&
            !state.error
          ) {
            await this.session.resumeBase();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            continue;
          }
          return;
        }
        const candidates = [
          ...this.cores,
          ...projectCitationGraph(graph)
            .nodes.filter((n) => n.depth > 0 && n.depth < this.level)
            .sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id))
            .map((n) => n.id),
        ];
        const branches = new Map(
          state.expansions
            .filter((branch) => branch.direction === this.session.direction)
            .map((branch) => [branch.source, branch.phase]),
        );
        const source = [...new Set(candidates)].find((id) => {
          if (id.startsWith("local:")) return false;
          const key = `expand:${id}:${this.session.direction}`;
          const phase = branches.get(id);
          if (
            neighborhoods.get(key) === "complete" &&
            (phase === "ready" || phase === "partial")
          )
            return false;
          return (
            phase !== "error" && phase !== "unavailable" && phase !== "partial"
          );
        });
        if (!source) return;
        this.activeSource = source;
        await this.session.expand(source, this.session.direction);
        this.activeSource = undefined;
        if (this.session.state.phase === "paused" && this.session.state.error)
          return;
        // Give the native window and other queue clients a turn per source.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    } catch (error) {
      this.report(error);
    }
  }
}
