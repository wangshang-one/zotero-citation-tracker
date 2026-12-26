import {
  relationshipIds,
  relationshipWorkId,
  type RelationshipSnapshot,
  type RelationshipWork,
} from "./relationshipData";

export type GraphDirection = "references" | "citing";
export type GraphScope =
  | {
      readonly kind: "paper";
      readonly root: string;
      readonly direction: GraphDirection;
    }
  | { readonly kind: "collection"; readonly seeds: readonly string[] };

/** Local placeholders are identities, never live Zotero items or fabricated edges.
 *
 * No path builds one today: a graph's nodes all come from OpenAlex work IDs,
 * so the `local:` guards in `mapPane` and `paperMapSession` never fire. The
 * builder and its guards are kept together — a placeholder that arrives
 * without them would be treated as a work and queried. */
export function graphLocalId(libraryID: number, itemKey: string): string {
  if (!Number.isSafeInteger(libraryID) || libraryID < 1 || !itemKey.trim())
    throw new Error("Invalid local graph identity.");
  return `local:${libraryID}:${encodeURIComponent(itemKey)}`;
}

function nodeId(value: string): string {
  if (/^local:[1-9]\d*:.+$/.test(value)) return value;
  return relationshipWorkId(value);
}

export interface GraphObservation {
  readonly ids: readonly string[];
  readonly revision: number;
  readonly retrievedAt: number;
}

export interface GraphNeighborhood {
  readonly key: string;
  readonly source: string;
  readonly direction: GraphDirection;
  readonly status: "partial" | "complete" | "unavailable";
  readonly ids: readonly string[];
  /** Page times stay separate; a cursor walk is not an atomic provider snapshot. */
  readonly observations: readonly GraphObservation[];
}

export interface GraphState {
  readonly scope: GraphScope;
  readonly neighborhoods: readonly GraphNeighborhood[];
  /** Accepted relationship facts survive collapse when their source remains in scope. */
  readonly relations: readonly GraphNeighborhood[];
  readonly works: readonly RelationshipSnapshot<RelationshipWork>[];
  readonly references: readonly RelationshipSnapshot<RelationshipWork>[];
}

export interface GraphEvidence {
  readonly kind: GraphDirection;
  readonly source: string;
  readonly revision: number;
  readonly retrievedAt: number;
}
export interface GraphEdge {
  readonly citing: string;
  readonly referenced: string;
  readonly evidence: readonly GraphEvidence[];
  /** Accepted independent complete lists disagree; do not present this as fresh agreement. */
  readonly disputed: boolean;
}
export interface GraphNode {
  readonly id: string;
  readonly depth: number;
  readonly metadata: RelationshipWork | null;
}
export interface GraphProjection {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly contextRoot: string | null;
  readonly scopeCount: number;
}

const frozen = <T>(values: readonly T[]): readonly T[] =>
  Object.freeze([...values]);
const expansionKey = (source: string, direction: GraphDirection) =>
  `expand:${source}:${direction}`;

function scopeCopy(scope: GraphScope): GraphScope {
  return Object.freeze(
    scope.kind === "paper"
      ? { ...scope, root: relationshipWorkId(scope.root) }
      : { ...scope, seeds: frozen([...new Set(scope.seeds.map(nodeId))]) },
  );
}

function stateCopy(state: GraphState): GraphState {
  return Object.freeze({
    scope: state.scope,
    neighborhoods: frozen(state.neighborhoods),
    relations: frozen(state.relations),
    works: frozen(state.works),
    references: frozen(state.references),
  });
}

/** Only exploration provenance determines levels, never citation cross-links. */
function depths(state: GraphState): Map<string, number> {
  const result = new Map<string, number>();
  if (state.scope.kind === "paper") {
    result.set(state.scope.root, 0);
    for (const id of state.neighborhoods.find((n) => n.key === "base")?.ids ??
      [])
      if (!result.has(id)) result.set(id, 1);
  } else {
    for (const id of state.scope.seeds) result.set(id, 0);
  }
  const outgoing = new Map<string, GraphNeighborhood[]>();
  for (const n of state.neighborhoods) {
    if (n.key === "base") continue;
    const list = outgoing.get(n.source) ?? [];
    list.push(n);
    outgoing.set(n.source, list);
  }
  const queue = [...result.keys()];
  for (let offset = 0; offset < queue.length; offset++) {
    const source = queue[offset],
      next = result.get(source)! + 1;
    for (const n of outgoing.get(source) ?? []) {
      for (const id of n.ids) {
        if (result.has(id) && result.get(id)! <= next) continue;
        result.set(id, next);
        queue.push(id);
      }
    }
  }
  return result;
}

function trimScope(state: GraphState): GraphState {
  const members = depths(state);
  return stateCopy({
    ...state,
    neighborhoods: state.neighborhoods.filter(
      (n) => n.key === "base" || members.has(n.source),
    ),
    relations: state.relations.filter((n) => members.has(n.source)),
    works: state.works.filter((s) => members.has(s.value.id)),
    references: state.references.filter((s) => members.has(s.value.id)),
  });
}

function stamp(snapshot: { revision: number; retrievedAt: number }): void {
  if (
    !Number.isSafeInteger(snapshot.revision) ||
    snapshot.revision < 1 ||
    !Number.isFinite(snapshot.retrievedAt) ||
    snapshot.retrievedAt < 0
  )
    throw new Error("Invalid graph fact stamp.");
}

function workCopy(
  snapshot: RelationshipSnapshot<RelationshipWork>,
): RelationshipSnapshot<RelationshipWork> {
  stamp(snapshot);
  const work = snapshot.value;
  return Object.freeze({
    revision: snapshot.revision,
    retrievedAt: snapshot.retrievedAt,
    value: Object.freeze({
      ...work,
      id: relationshipWorkId(work.id),
      authors: frozen(work.authors),
      references: Object.freeze(
        work.references.status === "complete"
          ? {
              status: "complete" as const,
              ids: frozen(relationshipIds(work.references.ids)),
            }
          : { status: work.references.status },
      ),
    }),
  });
}

function replaceWork(
  values: readonly RelationshipSnapshot<RelationshipWork>[],
  snapshot: RelationshipSnapshot<RelationshipWork>,
): readonly RelationshipSnapshot<RelationshipWork>[] {
  const previous = values.find((s) => s.value.id === snapshot.value.id);
  if (previous && previous.revision >= snapshot.revision) return values;
  return frozen([
    ...values.filter((s) => s.value.id !== snapshot.value.id),
    snapshot,
  ]);
}

/** A token is checked by identity, so another model/history generation cannot use it. */
export interface GraphOperation {
  readonly key: string;
  readonly source: string;
  readonly direction: GraphDirection;
}
interface Pending {
  token: GraphOperation;
  draft: GraphNeighborhood | undefined;
  replacing: boolean;
  paused: boolean;
}

/** Pure, window-independent scope owner. Network/cursor/error UI stays in the session. */
export class CitationGraphModel {
  private state: GraphState;
  private pending = new Map<string, Pending>();
  private readGeneration: object = Object.freeze({});

  constructor(scope: GraphScope) {
    this.state = stateCopy({
      scope: scopeCopy(scope),
      neighborhoods: [],
      relations: [],
      works: [],
      references: [],
    });
  }

  snapshot(): GraphState {
    return this.state;
  }

  /** Replace local seeds without inventing a root or losing reachable branch ownership. */
  rebaseCollection(base: GraphState): void {
    if (
      this.state.scope.kind !== "collection" ||
      base.scope.kind !== "collection"
    )
      throw new Error("Collection rebasing requires collection scopes.");
    this.state = trimScope({ ...this.state, scope: scopeCopy(base.scope) });
    this.prunePending();
    this.acceptWorks(this.hydrationToken(), base.works);
    this.acceptWorks(this.hydrationToken(), base.references);
  }

  /** Prepare an isolated next state before a session admits its retained size. */
  fork(): CitationGraphModel {
    const next = new CitationGraphModel(this.state.scope);
    next.state = this.state;
    for (const [key, pending] of this.pending)
      next.pending.set(key, {
        ...pending,
        token: Object.freeze({ ...pending.token }),
      });
    return next;
  }

  retained(): unknown {
    return {
      graph: this.state,
      staging: [...this.pending.values()].map((p) => p.draft),
    };
  }

  /** Restore retained facts themselves, never rebuild history from a live cache. */
  restore(snapshot: GraphState): void {
    const restored = stateCopy({
      scope: scopeCopy(snapshot.scope),
      neighborhoods: snapshot.neighborhoods.map((n) =>
        Object.freeze({
          ...n,
          ids: frozen(n.ids),
          observations: frozen(
            n.observations.map((s) =>
              Object.freeze({ ...s, ids: frozen(s.ids) }),
            ),
          ),
        }),
      ),
      relations: snapshot.relations.map((n) =>
        Object.freeze({
          ...n,
          ids: frozen(n.ids),
          observations: frozen(
            n.observations.map((s) =>
              Object.freeze({ ...s, ids: frozen(s.ids) }),
            ),
          ),
        }),
      ),
      works: snapshot.works.map(workCopy),
      references: snapshot.references.map(workCopy),
    });
    this.pending.clear();
    this.readGeneration = Object.freeze({});
    this.state = restored;
  }

  hydrationToken(): object {
    return this.readGeneration;
  }

  beginBase(refresh = false): GraphOperation | undefined {
    const scope = this.state.scope;
    if (scope.kind !== "paper") return;
    return this.begin("base", scope.root, scope.direction, refresh);
  }

  beginExpansion(
    source: string,
    direction: GraphDirection,
    refresh = false,
  ): GraphOperation | undefined {
    source = relationshipWorkId(source);
    if (!depths(this.state).has(source)) return;
    const scope = this.state.scope;
    if (
      scope.kind === "paper" &&
      scope.root === source &&
      scope.direction === direction
    )
      return this.beginBase(refresh);
    return this.begin(
      expansionKey(source, direction),
      source,
      direction,
      refresh,
    );
  }

  private begin(
    key: string,
    source: string,
    direction: GraphDirection,
    refresh: boolean,
  ): GraphOperation | undefined {
    const active = this.pending.get(key);
    if (active) {
      if (active.paused) {
        active.token = Object.freeze({ key, source, direction });
        active.paused = false;
      }
      return active.token;
    }
    let prior = this.state.neighborhoods.find((n) => n.key === key);
    if (!prior) {
      const retained = this.state.relations.find(
        (n) =>
          n.source === source &&
          n.direction === direction &&
          n.status === "complete",
      );
      if (retained) {
        prior = Object.freeze({ ...retained, key });
        this.state = trimScope({
          ...this.state,
          neighborhoods: [...this.state.neighborhoods, prior],
        });
      }
    }
    if (prior?.status === "complete" && !refresh) return;
    const token = Object.freeze({ key, source, direction });
    this.pending.set(key, {
      token,
      draft: refresh ? undefined : prior,
      replacing: refresh && !!prior,
      paused: false,
    });
    return token;
  }

  staged(token: GraphOperation): GraphNeighborhood | undefined {
    const pending = this.pending.get(token.key);
    return pending?.token === token ? pending.draft : undefined;
  }

  /** Each call supplies one accepted page; references supply one complete ID list. */
  acceptNeighborhood(
    token: GraphOperation,
    snapshot: RelationshipSnapshot<{
      readonly ids: readonly string[];
      readonly status: GraphNeighborhood["status"];
    }>,
  ): boolean {
    const pending = this.pending.get(token.key);
    if (!pending || pending.paused || pending.token !== token) return false;
    stamp(snapshot);
    const ids = frozen(relationshipIds(snapshot.value.ids));
    const status = snapshot.value.status;
    if (
      (status === "unavailable" && ids.length) ||
      (token.direction === "references" && status === "partial")
    )
      throw new Error("Invalid graph neighborhood completeness.");
    const observation = Object.freeze({
      ids,
      revision: snapshot.revision,
      retrievedAt: snapshot.retrievedAt,
    });
    const priorObservations = pending.draft?.observations ?? [];
    if (priorObservations.some((s) => s.revision >= snapshot.revision))
      return false;
    if (
      pending.replacing &&
      this.state.neighborhoods
        .find((n) => n.key === token.key)
        ?.observations.some((s) => s.revision >= snapshot.revision)
    )
      return false;
    const draft: GraphNeighborhood = Object.freeze({
      ...token,
      status,
      ids: frozen([...new Set([...(pending.draft?.ids ?? []), ...ids])]),
      observations: frozen([...priorObservations, observation]),
    });
    // Unavailable is not proof of deletion. Keep any readable previous membership.
    if (
      status === "unavailable" &&
      (pending.draft ||
        this.state.neighborhoods.some((n) => n.key === token.key))
    ) {
      this.pending.delete(token.key);
      return true;
    }
    pending.draft = draft;
    if (!pending.replacing || status === "complete") {
      this.state = trimScope({
        ...this.state,
        neighborhoods: [
          ...this.state.neighborhoods.filter((n) => n.key !== token.key),
          draft,
        ],
        relations: [
          ...this.state.relations.filter(
            (n) => n.source !== token.source || n.direction !== token.direction,
          ),
          draft,
        ],
      });
      this.prunePending();
    }
    if (status !== "partial") this.pending.delete(token.key);
    return true;
  }

  /** Pause keeps the staging revision for Continue and rejects the old in-flight reply. */
  cancel(token: GraphOperation): void {
    const pending = this.pending.get(token.key);
    if (pending?.token === token) pending.paused = true;
  }

  /** Complete metadata/reference reads never add nodes or alter expansion ownership. */
  acceptWorks(
    token: object,
    snapshots: readonly RelationshipSnapshot<RelationshipWork>[],
  ): boolean {
    if (token !== this.readGeneration) return false;
    const members = depths(this.state);
    const copies = snapshots.map(workCopy); // Validate before committing any part.
    let works = this.state.works,
      references = this.state.references;
    for (const snapshot of copies) {
      if (!members.has(snapshot.value.id)) continue;
      works = replaceWork(works, snapshot);
      // Missing fields/failed lookups do not erase earlier positive evidence.
      if (snapshot.value.references.status === "complete")
        references = replaceWork(references, snapshot);
    }
    this.state = stateCopy({ ...this.state, works, references });
    return true;
  }

  collapse(source: string, direction: GraphDirection): void {
    const key = expansionKey(relationshipWorkId(source), direction);
    this.pending.delete(key);
    this.state = trimScope({
      ...this.state,
      neighborhoods: this.state.neighborhoods.filter((n) => n.key !== key),
    });
    this.prunePending();
  }

  resetToBase(): void {
    for (const key of this.pending.keys())
      if (key !== "base") this.pending.delete(key);
    this.state = trimScope({
      ...this.state,
      neighborhoods: this.state.neighborhoods.filter((n) => n.key === "base"),
    });
  }

  private prunePending(): void {
    const members = depths(this.state);
    for (const [key, pending] of this.pending)
      if (!members.has(pending.token.source)) this.pending.delete(key);
  }
}

/** Which source, one level up, admitted each work: the first by ID. The works
 * of the base have none. */
export function expansionParents(
  state: GraphState,
  nodes: readonly GraphNode[],
): Map<string, string> {
  const parents = new Map<string, string>();
  const depthOf = new Map(nodes.map((node) => [node.id, node.depth]));
  for (const neighborhood of [...state.neighborhoods].sort(
    (a, b) => a.source.localeCompare(b.source) || a.key.localeCompare(b.key),
  )) {
    if (neighborhood.key === "base") continue;
    const sourceDepth = depthOf.get(neighborhood.source);
    if (sourceDepth === undefined) continue;
    for (const id of neighborhood.ids)
      if (!parents.has(id) && depthOf.get(id) === sourceDepth + 1)
        parents.set(id, neighborhood.source);
  }
  return parents;
}

/** Same eligibility projection for canvas and list. The paper root stays as context. */
export function projectCitationGraph(
  state: GraphState,
  eligible: (node: GraphNode) => boolean = () => true,
): GraphProjection {
  const levels = depths(state);
  const metadata = new Map(state.works.map((s) => [s.value.id, s.value]));
  const root = state.scope.kind === "paper" ? state.scope.root : null;
  let contextRoot: string | null = null;
  const nodes: GraphNode[] = [];
  for (const [id, depth] of levels) {
    const node = Object.freeze({
      id,
      depth,
      metadata: metadata.get(id) ?? null,
    });
    if (!eligible(node)) {
      if (id !== root) continue;
      contextRoot = id;
    }
    nodes.push(node);
  }
  const visible = new Set(nodes.map((n) => n.id));
  const edges = new Map<
    string,
    { citing: string; referenced: string; evidence: GraphEvidence[] }
  >();
  function add(citing: string, referenced: string, evidence: GraphEvidence) {
    if (!visible.has(citing) || !visible.has(referenced)) return;
    const key = `${citing}>${referenced}`;
    const edge = edges.get(key) ?? { citing, referenced, evidence: [] };
    if (
      !edge.evidence.some(
        (e) =>
          e.kind === evidence.kind &&
          e.source === evidence.source &&
          e.revision === evidence.revision,
      )
    )
      edge.evidence.push(Object.freeze(evidence));
    edges.set(key, edge);
  }
  // One outgoing reference source has one current revision. A hydration read and
  // a neighborhood read of that same list are not independent supporting facts.
  const outgoing = new Map<string, GraphObservation>();
  const completeIncoming = new Map<string, ReadonlySet<string>>();
  for (const snapshot of state.references) {
    if (snapshot.value.references.status !== "complete") continue;
    outgoing.set(snapshot.value.id, {
      ids: snapshot.value.references.ids,
      revision: snapshot.revision,
      retrievedAt: snapshot.retrievedAt,
    });
  }
  for (const n of state.relations) {
    if (n.direction === "citing" && n.status === "complete")
      completeIncoming.set(n.source, new Set(n.ids));
    for (const observation of n.observations) {
      if (n.status === "unavailable") continue;
      if (n.direction === "references") {
        if (
          !outgoing.has(n.source) ||
          outgoing.get(n.source)!.revision < observation.revision
        )
          outgoing.set(n.source, observation);
      } else {
        for (const id of observation.ids)
          add(id, n.source, {
            kind: "citing",
            source: n.source,
            revision: observation.revision,
            retrievedAt: observation.retrievedAt,
          });
      }
    }
  }
  for (const [source, observation] of outgoing)
    for (const id of observation.ids)
      add(source, id, {
        kind: "references",
        source,
        revision: observation.revision,
        retrievedAt: observation.retrievedAt,
      });
  return Object.freeze({
    nodes: frozen(nodes),
    edges: frozen(
      [...edges.values()].map((edge) =>
        Object.freeze({
          ...edge,
          evidence: frozen(edge.evidence),
          disputed:
            (outgoing.has(edge.citing) &&
              !outgoing.get(edge.citing)!.ids.includes(edge.referenced)) ||
            (completeIncoming.has(edge.referenced) &&
              !completeIncoming.get(edge.referenced)!.has(edge.citing)),
        }),
      ),
    ),
    contextRoot,
    scopeCount: levels.size,
  });
}
