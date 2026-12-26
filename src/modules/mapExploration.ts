import {
  expansionParents,
  projectCitationGraph,
  type GraphProjection,
  type GraphState,
} from "./citationGraph";
import type { PaperMapSession, PaperMapState } from "./paperMapSession";

export type MapYearRange = "all" | 3 | 5 | 10;
export type MapLevel = 1 | 2 | 3;

/** What one run may send to OpenAlex: as many requests as the Map can draw
 * works, so that a usual Level 2 ends in one run. */
export const MAP_RUN_REQUESTS = 200;

/** What OpenAlex says it does not have (`unavailable`) is an answer: asking again
 * is left to Refresh. */
type SourceStatus = "complete" | "failed" | "unavailable" | "pending";

/** The Level and the sub-cores of one Map are view state. It decides what is
 * read, in which order and when a run stops; the reads, one source at a time,
 * belong to PaperMapSession. */
export class MapExploration {
  level: MapLevel = 1;
  year: MapYearRange = "all";
  private readonly chosen = new Set<string>();
  /** How many sub-cores the replacements of the present run have lost. */
  lost = 0;
  /** A run begins with a user's act and ends when nothing is left to read, at
   * its last allowed request, at a failure of the Map itself or at a Pause. */
  private open = true;
  private left = MAP_RUN_REQUESTS;
  /** The Map is on the screen. */
  private enabled = false;
  private manualPaused = false;
  private refreshDue = false;
  /** Counts the acts that change what is read next. */
  private revision = 0;
  /** The revision that the present reads follow. */
  private followed?: number;
  private operation?: Promise<void>;
  /** The work whose card asked to go on, and the failed reads to repeat. */
  private asked?: string;
  private again = new Set<string>();

  constructor(
    readonly session: PaperMapSession,
    private readonly changed: () => void,
    private readonly report: (error: unknown) => void,
  ) {
    session.admit = () => {
      if (this.left <= 0 || (this.followed ?? this.revision) !== this.revision)
        return false;
      this.left--;
      return true;
    };
  }

  /** In the order of choice. */
  get subCores(): ReadonlySet<string> {
    return this.chosen;
  }

  /** Whether a run goes on: what is pending will be read without an act. */
  get reading(): boolean {
    return this.open;
  }

  /** Goes on with the present run; it never begins one. */
  start(): Promise<void> {
    this.reconcile();
    this.enabled = true;
    return this.queue();
  }

  /** The Map leaves the screen; its run waits. */
  pause(): void {
    this.enabled = false;
    this.revision++;
    this.session.cancel();
  }

  pauseByUser(): void {
    this.manualPaused = true;
    this.open = false;
    this.pause();
    this.changed();
  }

  /** Goes on where the reading stopped and repeats once what failed or stopped
   * short; from a card this source comes first and alone is repeated. */
  continueByUser(source?: string): Promise<void> {
    this.manualPaused = false;
    this.asked = source;
    const status = this.statusOf(this.session.state);
    this.again = new Set(
      source
        ? [source]
        : ["base", ...this.requiredSources()].filter(
            (id) => status(id) === "failed",
          ),
    );
    this.act(true);
    return this.start();
  }

  /** Reads the base and the required sources anew, in a run of its own. */
  refresh(): Promise<void> {
    this.pause();
    this.manualPaused = false;
    this.asked = undefined;
    this.again.clear();
    this.open = false;
    this.refreshDue = true;
    this.begin();
    return this.start();
  }

  setLevel(level: MapLevel): void {
    if (this.level === level) return;
    const higher = level > this.level;
    this.level = level;
    this.act(higher);
  }

  setYear(year: MapYearRange): void {
    if (this.year === year) return;
    this.year = year;
    this.changed();
  }

  /** Any other OpenAlex work of the accepted graph can be a sub-core. */
  addSubCore(id: string): boolean {
    const graph = this.session.state.graph;
    if (
      graph?.scope.kind !== "paper" ||
      id === graph.scope.root ||
      id.startsWith("local:") ||
      this.chosen.has(id) ||
      !projectCitationGraph(graph).nodes.some((node) => node.id === id)
    )
      return false;
    this.chosen.add(id);
    this.act(true);
    return true;
  }

  removeSubCore(id: string): void {
    if (!this.chosen.delete(id)) return;
    if (this.asked === id) this.asked = undefined;
    this.act(false);
  }

  /** The works of the Level, and for each sub-core its direct neighbourhood and
   * the way to it. What was read beyond them stays cached. */
  visibleIds(
    graph: GraphState,
    projection: GraphProjection = projectCitationGraph(graph),
  ): ReadonlySet<string> {
    const { nodes } = projection;
    const visible = new Set(
      nodes.filter((n) => n.depth <= this.level).map((n) => n.id),
    );
    if (!this.chosen.size) return visible;
    const parents = expansionParents(graph, nodes);
    for (const source of this.chosen) {
      for (let id: string | undefined = source; id; id = parents.get(id))
        visible.add(id);
      const key = `expand:${source}:${this.session.direction}`;
      for (const id of graph.neighborhoods.find((n) => n.key === key)?.ids ??
        [])
        visible.add(id);
    }
    return visible;
  }

  /** A complete layer is a property of source reads, never of node count.
   * Before the first answer the base is what is left to read. */
  progress(
    state: PaperMapState,
    projection = state.graph && projectCitationGraph(state.graph),
  ): {
    completeLevel: number;
    pending: number;
    failed: number;
  } {
    const status = this.statusOf(state);
    const statuses = this.statuses(state, projection);
    let completeLevel: number = status("base") === "complete" ? this.level : 0;
    for (const { id, depth } of projection?.nodes ?? [])
      if (
        depth > 0 &&
        depth < completeLevel &&
        !id.startsWith("local:") &&
        status(id) !== "complete"
      )
        completeLevel = depth;
    return {
      completeLevel,
      pending: statuses.filter((value) => value === "pending").length,
      failed: statuses.filter(
        (value) => value === "failed" || value === "unavailable",
      ).length,
    };
  }

  /** Whether a read has stopped that Continue can bring further. It depends on
   * the reads alone, never on what is drawn. */
  canContinue(state: PaperMapState, projection?: GraphProjection): boolean {
    return (
      !this.reading &&
      this.statuses(state, projection).some(
        (value) => value === "pending" || value === "failed",
      )
    );
  }

  /** The sources to read, in their order: the sub-cores as they were chosen,
   * then each layer, first the works with the most lines. */
  requiredSources(
    state = this.session.state,
    projection = state.graph && projectCitationGraph(state.graph),
  ): ReadonlySet<string> {
    return projection
      ? this.sources(projection.nodes, projection.edges)
      : this.chosen;
  }

  private statuses(
    state: PaperMapState,
    projection?: GraphProjection,
  ): SourceStatus[] {
    return ["base", ...this.requiredSources(state, projection)].map(
      this.statusOf(state),
    );
  }

  private sources(
    nodes: GraphProjection["nodes"],
    edges: GraphProjection["edges"],
  ): Set<string> {
    const lines = new Map<string, number>();
    for (const edge of edges)
      for (const id of [edge.citing, edge.referenced])
        lines.set(id, (lines.get(id) ?? 0) + 1);
    return new Set([
      ...this.chosen,
      ...nodes
        .filter(
          (node) =>
            node.depth > 0 &&
            node.depth < this.level &&
            !node.id.startsWith("local:"),
        )
        .sort(
          (a, b) =>
            a.depth - b.depth ||
            (lines.get(b.id) ?? 0) - (lines.get(a.id) ?? 0) ||
            a.id.localeCompare(b.id),
        )
        .map((node) => node.id),
    ]);
  }

  /** How far the read of a source, or of the base (`"base"`), has come. */
  private statusOf(state: PaperMapState): (source: string) => SourceStatus {
    const complete = new Set(
      state.graph?.neighborhoods
        .filter((neighborhood) => neighborhood.status === "complete")
        .map((neighborhood) => neighborhood.key),
    );
    const phases = new Map(
      state.expansions
        .filter((branch) => branch.direction === this.session.direction)
        .map((branch) => [branch.source, branch.phase]),
    );
    if (state.basePhase) phases.set("base", state.basePhase);
    return (source) => {
      const phase = phases.get(source);
      const key =
        source === "base"
          ? source
          : `expand:${source}:${this.session.direction}`;
      if (phase === "ready" && complete.has(key)) return "complete";
      if (phase === "unavailable") return phase;
      return phase === "error" || phase === "partial" ? "failed" : "pending";
    };
  }

  /** A sub-core that no accepted relation reaches any more loses its role. */
  private reconcile(): void {
    const graph = this.session.state.graph;
    if (!graph || !this.chosen.size) return;
    const found = new Set(projectCitationGraph(graph).nodes.map((n) => n.id));
    const lost = [...this.chosen].filter((id) => !found.has(id));
    if (!lost.length) return;
    for (const id of lost) this.chosen.delete(id);
    this.lost += lost.length;
    this.changed();
  }

  /** A user's act: the request that runs is finished, then what is read next
   * is decided anew. */
  private act(begins: boolean): void {
    if (begins) this.begin();
    this.revision++;
    this.changed();
    void this.queue();
  }

  private begin(): void {
    if (this.open || this.manualPaused) return;
    this.open = true;
    this.left = MAP_RUN_REQUESTS;
    this.lost = 0;
  }

  private end(): void {
    this.open = false;
    this.changed();
  }

  private queue(): Promise<void> {
    if (!this.enabled || !this.open) return Promise.resolve();
    this.operation ??= this.pump((this.followed = this.revision)).finally(
      () => {
        this.operation = this.followed = undefined;
        return this.queue();
      },
    );
    return this.operation;
  }

  private async pump(revision: number): Promise<void> {
    const current = () =>
      this.enabled && this.open && revision === this.revision;
    try {
      while (current()) {
        this.reconcile();
        const read = this.nextRead();
        if (!read) return this.end();
        await read;
        const { phase, error } = this.session.state;
        if (current() && phase === "paused" && (error || this.left <= 0))
          return this.end();
        // Give the native window and other queue clients a turn per source.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    } catch (error) {
      this.end();
      this.report(error);
    }
  }

  /** Starts the next read, or none when nothing is left. */
  private nextRead(): Promise<void> | undefined {
    const { session } = this;
    if (this.refreshDue) {
      this.refreshDue = false;
      const required = this.requiredSources();
      return session.refreshBase((source) => required.has(source));
    }
    const { state } = session;
    if (state.phase === "idle" || state.phase === "loading")
      return session.load();
    if (this.again.delete("base") || state.basePhase === "paused")
      return session.resumeBase();
    const { graph } = state;
    if (
      !graph?.neighborhoods.some(
        (n) => n.key === "base" && n.status === "complete",
      )
    )
      return undefined;
    const { nodes, edges } = projectCitationGraph(graph);
    const status = this.statusOf(state);
    const asked = nodes.filter((node) => node.id === this.asked);
    const source = [
      ...asked.map((node) => node.id),
      ...this.sources(nodes, edges),
    ].find(
      (id) =>
        status(id) === "pending" ||
        (status(id) !== "complete" && this.again.has(id)),
    );
    if (!source) return undefined;
    this.again.delete(source);
    return session.expand(source, session.direction);
  }
}
